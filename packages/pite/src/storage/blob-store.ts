import { createHash, randomUUID } from "node:crypto"
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
} from "node:fs/promises"
import { basename, extname, join, resolve } from "node:path"
import type { MediaRef } from "../protocol/schema"
import {
  detectRasterMimeType,
  getImageDimensions,
  SUPPORTED_IMAGE_MIME_TYPES,
} from "./image-dimensions"

export const DEFAULT_MAX_BLOB_BYTES = 16 * 1024 * 1024
export const DEFAULT_MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024

const BLOB_ID_RE = /^[a-f0-9]{16,64}$/
const BLOB_FILE_RE = /^[a-f0-9]{16,64}\.[a-z0-9]{1,8}$/

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/octet-stream": "bin",
}

const EXT_TO_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
}

export interface BlobRecord {
  blobId: string
  path: string
  mimeType: string
  bytes: number
  sha256: string
  width?: number
  height?: number
  name?: string
}

export interface ModelImagePayload {
  type: "image"
  mimeType: string
  data: string
}

export class BlobStore {
  private readonly dir: string
  private readonly metaPath: string
  private readonly maxBytes: number
  private index = new Map<string, Omit<BlobRecord, "path"> & { file: string }>()
  private loaded = false
  private loadedMtimeMs = -1
  private loadedIno = -1
  private loadedSize = -1
  private queue: Promise<void> = Promise.resolve()

  constructor(homeDir: string, options?: { maxBytes?: number }) {
    this.dir = join(homeDir, "blobs")
    this.metaPath = join(this.dir, "index.json")
    this.maxBytes = options?.maxBytes ?? DEFAULT_MAX_BLOB_BYTES
  }

  get directory(): string {
    return this.dir
  }

  private async syncFromDisk(force = false): Promise<void> {
    let info
    try {
      info = await stat(this.metaPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        if (!this.loaded || force) {
          this.index.clear()
          this.loaded = true
          this.loadedMtimeMs = -1
          this.loadedIno = -1
          this.loadedSize = -1
        }
        return
      }
      throw error
    }
    if (
      this.loaded &&
      !force &&
      info.ino === this.loadedIno &&
      info.mtimeMs === this.loadedMtimeMs &&
      info.size === this.loadedSize
    ) {
      return
    }
    try {
      const raw = await readFile(this.metaPath, "utf8")
      const parsed: unknown = JSON.parse(raw)
      const next = new Map<
        string,
        Omit<BlobRecord, "path"> & { file: string }
      >()
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [id, value] of Object.entries(parsed)) {
          if (
            BLOB_ID_RE.test(id) &&
            value &&
            typeof value === "object" &&
            typeof (value as { file?: unknown }).file === "string" &&
            BLOB_FILE_RE.test((value as { file: string }).file) &&
            typeof (value as { mimeType?: unknown }).mimeType === "string" &&
            typeof (value as { bytes?: unknown }).bytes === "number" &&
            Number.isSafeInteger((value as { bytes: number }).bytes) &&
            (value as { bytes: number }).bytes > 0 &&
            (value as { bytes: number }).bytes <= this.maxBytes &&
            typeof (value as { sha256?: unknown }).sha256 === "string"
          ) {
            const entry = value as Omit<BlobRecord, "path"> & { file: string }
            next.set(id, { ...entry, blobId: id })
          }
        }
      }
      this.index = next
      this.loaded = true
      this.loadedMtimeMs = info.mtimeMs
      this.loadedIno = info.ino
      this.loadedSize = info.size
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error
      }
    }
  }

  private async ensureLoaded(): Promise<void> {
    await this.syncFromDisk()
  }

  private async persistIndex(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const temp = `${this.metaPath}.${randomUUID()}.tmp`
    const payload = JSON.stringify(Object.fromEntries(this.index), null, 2)
    try {
      const fh = await open(temp, "wx", 0o600)
      try {
        await fh.writeFile(payload, "utf8")
      } finally {
        await fh.close()
      }
      await rename(temp, this.metaPath)
      const info = await stat(this.metaPath).catch(() => null)
      if (info) {
        this.loaded = true
        this.loadedMtimeMs = info.mtimeMs
        this.loadedIno = info.ino
        this.loadedSize = info.size
      }
    } finally {
      await rm(temp, { force: true }).catch(() => {})
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn)
    this.queue = task.then(
      () => {},
      () => {}
    )
    return task
  }

  async putBytes(
    bytes: Uint8Array,
    mimeType: string,
    name?: string
  ): Promise<Extract<MediaRef, { kind: "blob" }>> {
    if (bytes.byteLength === 0 || bytes.byteLength > this.maxBytes) {
      throw new Error(`Blob size must be between 1 and ${this.maxBytes} bytes`)
    }
    const detected = detectRasterMimeType(bytes)
    const effectiveMime = detected ?? mimeType
    if (
      (SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType) &&
      detected !== mimeType
    ) {
      throw new Error(`Image bytes do not match declared MIME type ${mimeType}`)
    }

    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const blobId = sha256.slice(0, 32)
    const ext = MIME_TO_EXT[effectiveMime] ?? "bin"
    const file = `${blobId}.${ext}`
    const dimensions = detected
      ? getImageDimensions(bytes, detected)
      : undefined

    return this.enqueue(async () => {
      await this.ensureLoaded()
      const existing = this.index.get(blobId)
      const existingOk =
        existing && BLOB_FILE_RE.test(existing.file)
          ? await lstat(join(this.dir, existing.file))
              .then((s) => s.isFile() && s.size === existing.bytes)
              .catch(() => false)
          : false
      const targetPath = join(this.dir, file)
      if (!existingOk) {
        await mkdir(this.dir, { recursive: true, mode: 0o700 })
        const temp = `${targetPath}.${randomUUID()}.tmp`
        try {
          const fh = await open(temp, "wx", 0o600)
          try {
            await fh.writeFile(bytes)
          } finally {
            await fh.close()
          }
          await rename(temp, targetPath)
        } finally {
          await rm(temp, { force: true }).catch(() => {})
        }
        this.index.set(blobId, {
          blobId,
          file,
          mimeType: effectiveMime,
          bytes: bytes.byteLength,
          sha256,
          width: dimensions?.widthPx,
          height: dimensions?.heightPx,
          name,
        })
        await this.persistIndex()
      }
      const record = this.index.get(blobId)!
      return {
        kind: "blob",
        blobId: record.blobId,
        mimeType: record.mimeType,
        bytes: record.bytes,
        sha256: record.sha256,
        ...(record.width !== undefined ? { width: record.width } : {}),
        ...(record.height !== undefined ? { height: record.height } : {}),
        ...((name ?? record.name) ? { name: name ?? record.name } : {}),
      }
    })
  }

  async registerPath(
    localPath: string,
    mimeType?: string
  ): Promise<Extract<MediaRef, { kind: "blob" }>> {
    const absolute = resolve(localPath)
    const info = await stat(absolute)
    if (!info.isFile()) {
      throw new Error(`Not a regular file: ${localPath}`)
    }
    if (info.size === 0 || info.size > this.maxBytes) {
      throw new Error(`File size must be between 1 and ${this.maxBytes} bytes`)
    }
    const bytes = await readFile(absolute)
    const detected = detectRasterMimeType(bytes)
    const inferredMime =
      mimeType ??
      detected ??
      EXT_TO_MIME[extname(absolute).toLowerCase()] ??
      "application/octet-stream"
    return this.putBytes(bytes, inferredMime, basename(absolute))
  }

  async resolve(blobId: string): Promise<BlobRecord | null> {
    if (!BLOB_ID_RE.test(blobId)) return null
    await this.ensureLoaded()
    const entry = this.index.get(blobId)
    if (!entry || !BLOB_FILE_RE.test(entry.file)) return null
    const targetPath = join(this.dir, entry.file)
    try {
      const info = await lstat(targetPath)
      if (!info.isFile() || info.size !== entry.bytes) return null
      return {
        blobId: entry.blobId,
        path: targetPath,
        mimeType: entry.mimeType,
        bytes: entry.bytes,
        sha256: entry.sha256,
        width: entry.width,
        height: entry.height,
        name: entry.name,
      }
    } catch {
      return null
    }
  }

  /**
   * Internal-only boundary helper: converts a MediaRef to base64 ONLY when
   * sending an image payload to an LLM provider SDK. Never expose over RPC.
   */
  async readForModel(
    ref: MediaRef,
    maxBytes = DEFAULT_MAX_CHAT_IMAGE_BYTES
  ): Promise<ModelImagePayload> {
    let bytes: Buffer
    let mimeType: string
    if (ref.kind === "blob") {
      const record = await this.resolve(ref.blobId)
      if (!record) throw new Error(`Unknown or missing blob: ${ref.blobId}`)
      if (record.bytes > maxBytes) {
        throw new Error(`Image exceeds limit of ${maxBytes} bytes`)
      }
      bytes = await readFile(record.path)
      mimeType = record.mimeType
    } else {
      const absolute = resolve(ref.path)
      const info = await stat(absolute)
      if (!info.isFile() || info.size === 0 || info.size > maxBytes) {
        throw new Error(`Image file unavailable or exceeds ${maxBytes} bytes`)
      }
      bytes = await readFile(absolute)
      if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
        throw new Error(`Image file unavailable or exceeds ${maxBytes} bytes`)
      }
      const detected = detectRasterMimeType(bytes)
      if (!detected) {
        throw new Error(`Unsupported or invalid image file: ${ref.path}`)
      }
      mimeType = ref.mimeType ?? detected
    }
    const verified = detectRasterMimeType(bytes)
    if (!verified || verified !== mimeType) {
      throw new Error(`Invalid image data for ${mimeType}`)
    }
    return {
      type: "image",
      mimeType: verified,
      data: bytes.toString("base64"),
    }
  }

  async remove(blobId: string): Promise<boolean> {
    if (!BLOB_ID_RE.test(blobId)) return false
    return this.enqueue(async () => {
      await this.ensureLoaded()
      const entry = this.index.get(blobId)
      if (!entry) return false
      this.index.delete(blobId)
      if (BLOB_FILE_RE.test(entry.file)) {
        await unlink(join(this.dir, entry.file)).catch(() => {})
      }
      await this.persistIndex()
      return true
    })
  }

  async listIds(): Promise<string[]> {
    await this.ensureLoaded()
    return [...this.index.keys()]
  }

  async pruneOrphans(): Promise<number> {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      const tracked = new Set(
        [...this.index.values()].map((entry) => entry.file)
      )
      tracked.add("index.json")
      let removed = 0
      const entries = await readdir(this.dir, { withFileTypes: true }).catch(
        () => []
      )
      for (const entry of entries) {
        if (entry.isFile() && !tracked.has(entry.name)) {
          await unlink(join(this.dir, entry.name)).catch(() => {})
          removed++
        }
      }
      return removed
    })
  }
}
