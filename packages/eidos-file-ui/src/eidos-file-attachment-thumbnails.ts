import type { FileEntry } from "@eidos.space/eidos-file"

import type { AssetPresenter, EidosFileUIAssetSession } from "./context"
import {
  assertEidosFileAssetLease,
  eidosFileAssetRequestContext,
  eidosFileAssetResolutionAllowed,
  eidosFileHasThumbnail,
  releaseEidosFileAssetLease,
  resolveEidosFileThumbnail,
} from "./eidos-file-asset-lease"
import { eidosFileCanvasImageSourceDimensions } from "./eidos-file-url-image-source-cache"
import type { EidosFileAttachmentSourceCache } from "./eidos-file-attachment-source-cache"

export interface EidosFileAttachmentThumbnailCell {
  cell: [number, number]
}

interface ThumbnailRecord {
  active: boolean
  cells: Set<string>
  decodedBytes: number
  entry: FileEntry
  lastAccess: number
  lease?: Awaited<
    ReturnType<EidosFileUIAssetSession["services"]["resolveAsset"]>
  >
  loadAttempts: number
  failedAt?: number
  source?: CanvasImageSource
  releaseSharedSource?: () => void
  state: "queued" | "loading" | "ready" | "failed"
}

export interface EidosFileAttachmentThumbnailManagerOptions {
  decodedBytesMax?: number
  entriesMax?: number
}

const DEFAULT_CACHE_ENTRIES_MAX = 1024
const DEFAULT_CACHE_DECODED_BYTES_MAX = 128 * 1024 * 1024
const UNKNOWN_SOURCE_DECODED_BYTES = 4 * 1024 * 1024
const THUMBNAIL_LOAD_ATTEMPTS_MAX = 2

function cellKey(column: number, row: number): string {
  return `${column}:${row}`
}

function cellFromKey(key: string): EidosFileAttachmentThumbnailCell {
  const [column, row] = key.split(":").map(Number)
  return { cell: [column ?? 0, row ?? 0] }
}

function decodedImageBytes(source: CanvasImageSource): number {
  const dimensions = eidosFileCanvasImageSourceDimensions(source)
  if (!dimensions) return UNKNOWN_SOURCE_DECODED_BYTES
  const bytes = Math.ceil(dimensions.width) * Math.ceil(dimensions.height) * 4
  return Number.isSafeInteger(bytes) && bytes > 0
    ? bytes
    : UNKNOWN_SOURCE_DECODED_BYTES
}

function disposeImageSource(source: CanvasImageSource | undefined): void {
  if (!source) return
  const close = (source as unknown as { close?: unknown }).close
  if (typeof close !== "function") return
  try {
    close.call(source)
  } catch {
    // The decoded source is already unavailable.
  }
}

/**
 * Queues Host thumbnail resolution within the negotiated lease budget, then
 * retains the decoded source for visible Grid cells after releasing the lease.
 * Canonical File URIs never enter the Canvas loader directly.
 */
export class EidosFileAttachmentThumbnailManager {
  private accessClock = 0
  private activeLoads = 0
  private readonly cacheDecodedBytesMax: number
  private readonly cacheEntriesMax: number
  private readonly concurrentLoads: number
  private readonly loadQueue: ThumbnailRecord[] = []
  private readonly records = new Map<string, ThumbnailRecord>()
  private readonly cellEntries = new Map<string, Set<string>>()

  constructor(
    private readonly session: EidosFileUIAssetSession | undefined,
    private readonly presenter: AssetPresenter<unknown> | undefined,
    private readonly onCellsReady: (
      cells: EidosFileAttachmentThumbnailCell[]
    ) => void,
    options: EidosFileAttachmentThumbnailManagerOptions = {},
    private readonly sourceCache?: EidosFileAttachmentSourceCache
  ) {
    this.concurrentLoads = Math.max(
      1,
      Math.min(4, session?.state.limits.concurrentAssetLeasesMax ?? 1)
    )
    this.cacheEntriesMax = Math.max(
      0,
      Math.floor(options.entriesMax ?? DEFAULT_CACHE_ENTRIES_MAX)
    )
    this.cacheDecodedBytesMax = Math.max(
      0,
      Math.floor(options.decodedBytesMax ?? DEFAULT_CACHE_DECODED_BYTES_MAX)
    )
  }

  prepare(
    entries: readonly FileEntry[],
    column: number,
    row: number
  ): readonly CanvasImageSource[] {
    const key = cellKey(column, row)
    const eligible = entries.filter(
      (entry) =>
        eidosFileHasThumbnail(entry) &&
        this.presenter?.loadImage !== undefined &&
        eidosFileAssetResolutionAllowed(this.session, entry, "thumbnail")
    )
    const nextIds = new Set(eligible.map((entry) => entry.id))
    this.replaceCellEntries(key, nextIds)

    const sources: CanvasImageSource[] = []
    for (const entry of eligible) {
      let record = this.records.get(entry.id)
      if (
        record &&
        (record.entry.uri !== entry.uri ||
          record.entry.mediaType !== entry.mediaType ||
          record.entry.size !== entry.size ||
          record.entry.name !== entry.name)
      ) {
        this.dispose(record)
        this.records.delete(entry.id)
        record = undefined
      }
      if (
        record?.state === "failed" &&
        Date.now() - (record.failedAt ?? 0) >= 30_000
      ) {
        record.state = "queued"
        record.loadAttempts = 0
        record.failedAt = undefined
        if (this.sourceCache) {
          record.releaseSharedSource?.()
          this.loadSharedSource(record)
        } else this.loadQueue.push(record)
      }
      if (!record) {
        record = {
          active: true,
          cells: new Set([key]),
          decodedBytes: 0,
          entry,
          lastAccess: 0,
          loadAttempts: 0,
          state: "queued",
        }
        this.records.set(entry.id, record)
        if (this.sourceCache) this.loadSharedSource(record)
        else this.loadQueue.push(record)
      }
      record.cells.add(key)
      this.touch(record)
      if (record.source) sources.push(record.source)
    }
    this.drainLoadQueue()
    return sources
  }

  retainVisibleRows(firstRow: number, rowCount: number): void {
    const start = Math.max(0, firstRow - 2)
    const end = firstRow + Math.max(0, rowCount) + 2
    for (const key of [...this.cellEntries.keys()]) {
      const row = Number(key.split(":")[1])
      if (!Number.isFinite(row) || row < start || row >= end) {
        this.replaceCellEntries(key, new Set())
      }
    }
  }

  clear(): void {
    this.cellEntries.clear()
    this.loadQueue.length = 0
    for (const record of this.records.values()) this.dispose(record)
    this.records.clear()
    this.accessClock = 0
  }

  private touch(record: ThumbnailRecord): void {
    this.accessClock += 1
    record.lastAccess = this.accessClock
  }

  private pruneCache(): void {
    const cached = [...this.records.values()]
      .filter(
        (record) =>
          record.cells.size === 0 &&
          (record.state === "ready" || record.state === "failed")
      )
      .sort((left, right) => left.lastAccess - right.lastAccess)
    let entries = cached.length
    let decodedBytes = cached.reduce(
      (total, record) => total + record.decodedBytes,
      0
    )
    for (const record of cached) {
      if (
        entries <= this.cacheEntriesMax &&
        decodedBytes <= this.cacheDecodedBytesMax
      ) {
        break
      }
      entries -= 1
      decodedBytes -= record.decodedBytes
      if (this.records.get(record.entry.id) === record) {
        this.records.delete(record.entry.id)
      }
      this.dispose(record)
    }
  }

  private drainLoadQueue(): void {
    while (
      this.activeLoads < this.concurrentLoads &&
      this.loadQueue.length > 0
    ) {
      const record = this.loadQueue.shift()!
      if (
        !record.active ||
        record.cells.size === 0 ||
        record.state !== "queued"
      ) {
        continue
      }
      record.state = "loading"
      record.loadAttempts += 1
      this.activeLoads += 1
      void this.load(record).finally(() => {
        this.activeLoads -= 1
        this.drainLoadQueue()
      })
    }
  }

  private replaceCellEntries(key: string, nextIds: Set<string>): void {
    const previous = this.cellEntries.get(key) ?? new Set<string>()
    for (const entryId of previous) {
      if (nextIds.has(entryId)) continue
      const record = this.records.get(entryId)
      record?.cells.delete(key)
      if (record && record.cells.size === 0) {
        if (record.state === "ready" || record.state === "failed") {
          this.pruneCache()
        } else if (record.state !== "loading") {
          this.records.delete(entryId)
          this.dispose(record)
        }
      }
    }
    if (nextIds.size > 0) this.cellEntries.set(key, nextIds)
    else this.cellEntries.delete(key)
  }

  private loadSharedSource(record: ThumbnailRecord): void {
    const cache = this.sourceCache
    if (!cache) return
    const update = (notify: boolean) => {
      if (!record.active) return
      const snapshot = cache.snapshot(record.entry)
      record.source = snapshot.source
      record.decodedBytes = snapshot.source
        ? decodedImageBytes(snapshot.source)
        : 0
      record.state =
        snapshot.state === "unavailable" ? "failed" : snapshot.state
      if (record.state === "failed") {
        record.failedAt = Date.now()
        this.pruneCache()
      }
      if (record.state === "ready") {
        this.touch(record)
        if (notify && record.cells.size > 0)
          this.onCellsReady([...record.cells].map(cellFromKey))
        this.pruneCache()
      }
    }
    record.releaseSharedSource = cache.subscribe(record.entry, () =>
      update(true)
    )
    // A remounted Grid can draw an already decoded thumbnail on its first pass.
    update(false)
  }

  private async load(record: ThumbnailRecord): Promise<void> {
    if (!this.session || !this.presenter?.loadImage) return
    let lease: ThumbnailRecord["lease"]
    try {
      lease = await resolveEidosFileThumbnail(
        this.session,
        record.entry.id,
        128,
        eidosFileAssetRequestContext("asset-grid-thumbnail")
      )
      assertEidosFileAssetLease(this.session, record.entry, "thumbnail", lease)
      if (!record.active) {
        await releaseEidosFileAssetLease(this.session, lease)
        return
      }
      record.lease = lease
      const source = await this.presenter.loadImage({
        sessionId: this.session.state.sessionId,
        lease,
        altText: record.entry.name,
      })
      if (!record.active) {
        disposeImageSource(source)
        await releaseEidosFileAssetLease(this.session, lease)
        return
      }
      record.source = source
      record.decodedBytes = decodedImageBytes(source)
      record.state = "ready"
      record.lease = undefined
      await releaseEidosFileAssetLease(this.session, lease)
      this.touch(record)
      this.onCellsReady([...record.cells].map(cellFromKey))
      this.pruneCache()
    } catch {
      if (lease) {
        await releaseEidosFileAssetLease(this.session, lease)
      }
      record.lease = undefined
      record.source = undefined
      record.decodedBytes = 0
      if (
        record.active &&
        record.cells.size > 0 &&
        record.loadAttempts < THUMBNAIL_LOAD_ATTEMPTS_MAX
      ) {
        record.state = "queued"
        this.loadQueue.push(record)
      } else {
        record.state = "failed"
        record.failedAt = Date.now()
        this.pruneCache()
      }
    }
  }

  private dispose(record: ThumbnailRecord): void {
    if (!record.active) return
    record.active = false
    if (record.lease && this.session) {
      void releaseEidosFileAssetLease(this.session, record.lease)
    }
    record.lease = undefined
    record.decodedBytes = 0
    record.releaseSharedSource?.()
    record.releaseSharedSource = undefined
    if (!this.sourceCache) disposeImageSource(record.source)
    record.source = undefined
    record.cells.clear()
  }
}
