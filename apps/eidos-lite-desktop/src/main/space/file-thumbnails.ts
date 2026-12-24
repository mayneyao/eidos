import fs from "node:fs/promises"
import { readTraceKey, runtimeReadTrace } from "../../runtime/read-trace"
import {
  detectRasterMediaType,
  type EidosFileAssetIdentity,
} from "./eidos-file-attachments"
import type { EidosLiteThumbnailSize } from "../../shared/contracts"

export type FileThumbnailProvider = (
  absolutePath: string,
  identity: EidosFileAssetIdentity,
  size?: EidosLiteThumbnailSize
) => Promise<Uint8Array>

const FAILURE_TTL_MS = 30_000
const REQUEST_TIMEOUT_MS = 15_000

interface CachedThumbnail {
  bytes?: Uint8Array
  failedUntil?: number
}

/** Process-local cache shared by tables, with authorization performed by callers
 * before every lookup. Native work keeps its slot until it really completes. */
export class FileThumbnailCache {
  private readonly cache = new Map<string, CachedThumbnail>()
  private readonly pending = new Map<string, Promise<Uint8Array>>()
  private readonly queue: (() => void)[] = []
  private active = 0
  private cachedBytes = 0

  constructor(
    private readonly generate: (
      absolutePath: string,
      size: EidosLiteThumbnailSize
    ) => Promise<Uint8Array>,
    private readonly options = {
      concurrency: 2,
      queueMax: 64,
      entriesMax: 512,
      bytesMax: 64 * 1024 * 1024,
    }
  ) {}

  readonly get: FileThumbnailProvider = async (
    absolutePath,
    identity,
    size = 128
  ) => {
    const key = JSON.stringify([
      "raster-content-v3",
      absolutePath,
      identity.device,
      identity.inode,
      identity.size,
      identity.modifiedAtMs,
      size,
    ])
    const traceMeta = runtimeReadTrace.enabled
      ? { thumbnailKey: readTraceKey(key), thumbnailSize: size }
      : {}
    const cached = this.cache.get(key)
    if (cached) {
      if (cached.bytes || (cached.failedUntil ?? 0) > Date.now()) {
        this.cache.delete(key)
        this.cache.set(key, cached)
        runtimeReadTrace.point("thumbnail-cache", {
          ...traceMeta,
          cacheState: cached.bytes ? "hit" : "negative-hit",
        })
        if (cached.bytes) return cached.bytes
        throw new Error("System thumbnail is temporarily unavailable")
      }
      this.cache.delete(key)
    }
    let work = this.pending.get(key)
    if (!work) {
      if (this.queue.length >= this.options.queueMax) {
        runtimeReadTrace.point("thumbnail-cache", {
          ...traceMeta,
          cacheState: "queue-full",
        })
        throw new Error("System thumbnail queue is full")
      }
      const queuedAt = Date.now()
      runtimeReadTrace.point("thumbnail-cache", {
        ...traceMeta,
        cacheState: "miss",
        queued: this.queue.length,
        active: this.active,
      })
      work = new Promise<Uint8Array>((resolve, reject) => {
        this.queue.push(
          runtimeReadTrace.bind(() => {
            if (Date.now() - queuedAt >= REQUEST_TIMEOUT_MS) {
              runtimeReadTrace.point("thumbnail-queue-expired", {
                ...traceMeta,
                queueMs: Date.now() - queuedAt,
              })
              this.pending.delete(key)
              reject(new Error("System thumbnail request timed out in queue"))
              return
            }
            this.active += 1
            void runtimeReadTrace
              .span(
                "thumbnail-generate",
                {
                  ...traceMeta,
                  queueMs: Date.now() - queuedAt,
                  queued: this.queue.length,
                  active: this.active,
                },
                async () => this.generate(absolutePath, size)
              )
              .then((bytes) => {
                if (
                  bytes.byteLength === 0 ||
                  bytes.byteLength > this.options.bytesMax
                )
                  throw new Error("System thumbnail exceeds the output limit")
                this.remember(key, { bytes })
                resolve(bytes)
              })
              .catch(() => {
                this.remember(key, { failedUntil: Date.now() + FAILURE_TTL_MS })
                reject(new Error("System thumbnail could not be generated"))
              })
              .finally(() => {
                this.pending.delete(key)
                this.active -= 1
                this.drain()
              })
          })
        )
      })
      this.pending.set(key, work)
      this.drain()
    } else
      runtimeReadTrace.point("thumbnail-cache", {
        ...traceMeta,
        cacheState: "join",
      })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        work,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error("System thumbnail request timed out")),
            REQUEST_TIMEOUT_MS
          )
          timer.unref()
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  private drain(): void {
    while (this.active < this.options.concurrency && this.queue.length > 0)
      this.queue.shift()!()
  }

  private remember(key: string, value: CachedThumbnail): void {
    this.cache.set(key, value)
    this.cachedBytes += value.bytes?.byteLength ?? 0
    while (
      this.cache.size > this.options.entriesMax ||
      this.cachedBytes > this.options.bytesMax
    ) {
      const oldest = this.cache.entries().next().value
      if (!oldest) break
      this.cache.delete(oldest[0])
      this.cachedBytes -= oldest[1].bytes?.byteLength ?? 0
    }
  }
}

// A small compressed file can still expand to hundreds of MB. Only decode
// known, bounded bitmaps synchronously in the main process.
function smallRaster(header: Buffer, maxPixels = 1_048_576): boolean {
  const fits = (width: number, height: number) =>
    width > 0 && height > 0 && width * height <= maxPixels
  const mediaType = detectRasterMediaType(header)
  switch (mediaType) {
    case "image/png":
      return (
        header.length >= 24 &&
        header.toString("ascii", 12, 16) === "IHDR" &&
        fits(header.readUInt32BE(16), header.readUInt32BE(20))
      )
    case "image/jpeg":
      // Skip length-prefixed metadata segments up to the first frame header.
      for (let i = 2; i < header.length; ) {
        if (header[i] !== 0xff) break
        while (i < header.length && header[i] === 0xff) i++
        if (i >= header.length) break
        const marker = header[i++]
        if (marker === 0xda || marker === 0xd9) break
        // Standalone markers (TEM, RST0-RST7, SOI) have no length field.
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
        if (i + 2 > header.length) break
        const length = header.readUInt16BE(i)
        if (length < 2) break
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        )
          return (
            length >= 8 &&
            i + 7 <= header.length &&
            fits(header.readUInt16BE(i + 5), header.readUInt16BE(i + 3))
          )
        i += length
      }
      return false
    case "image/gif":
      return (
        header.length >= 10 &&
        fits(header.readUInt16LE(6), header.readUInt16LE(8))
      )
    case "image/bmp":
      return (
        header.length >= 26 &&
        header.readUInt32LE(14) >= 40 &&
        fits(header.readInt32LE(18), Math.abs(header.readInt32LE(22)))
      )
    case "image/webp": {
      if (header.length < 16) return false
      const chunk = header.toString("ascii", 12, 16)
      if (chunk === "VP8X")
        return (
          header.length >= 30 &&
          fits(header.readUIntLE(24, 3) + 1, header.readUIntLE(27, 3) + 1)
        )
      if (chunk === "VP8 ") {
        if (
          header.length < 30 ||
          header[23] !== 0x9d ||
          header[24] !== 0x01 ||
          header[25] !== 0x2a
        )
          return false
        return fits(
          header.readUInt16LE(26) & 0x3fff,
          header.readUInt16LE(28) & 0x3fff
        )
      }
      if (chunk === "VP8L") {
        if (header.length < 25 || header[20] !== 0x2f) return false
        const bits = header.readUInt32LE(21)
        return fits((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
      }
      return false
    }
  }
  return false
}

interface DecodableNativeImage {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  resize(options: { width?: number; height?: number }): {
    toPNG(): Uint8Array
  }
  toPNG(): Uint8Array
}

function resizedRasterPng(
  raster: DecodableNativeImage,
  targetSize: EidosLiteThumbnailSize
): Uint8Array | null {
  if (raster.isEmpty()) return null
  const size = raster.getSize()
  return Math.max(size.width, size.height) <= targetSize
    ? raster.toPNG()
    : raster
        .resize(
          size.width >= size.height
            ? { width: targetSize }
            : { height: targetSize }
        )
        .toPNG()
}

const REMOTE_THUMBNAIL_MAX_BYTES = 16 * 1024 * 1024
const REMOTE_THUMBNAIL_MAX_PIXELS = 16_777_216
const REMOTE_THUMBNAIL_CACHE_ENTRIES_MAX = 1024
const REMOTE_THUMBNAIL_CACHE_BYTES_MAX = 64 * 1024 * 1024

const remoteThumbnailCache = new Map<string, Uint8Array>()
let remoteThumbnailCachedBytes = 0

function rememberRemoteThumbnail(key: string, bytes: Uint8Array): void {
  const previous = remoteThumbnailCache.get(key)
  if (previous) {
    remoteThumbnailCache.delete(key)
    remoteThumbnailCachedBytes -= previous.byteLength
  }
  if (bytes.byteLength > REMOTE_THUMBNAIL_CACHE_BYTES_MAX) return
  remoteThumbnailCache.set(key, bytes)
  remoteThumbnailCachedBytes += bytes.byteLength
  while (
    remoteThumbnailCache.size > REMOTE_THUMBNAIL_CACHE_ENTRIES_MAX ||
    remoteThumbnailCachedBytes > REMOTE_THUMBNAIL_CACHE_BYTES_MAX
  ) {
    const oldest = remoteThumbnailCache.entries().next().value
    if (!oldest) break
    remoteThumbnailCache.delete(oldest[0])
    remoteThumbnailCachedBytes -= oldest[1].byteLength
  }
}

export async function generateRemoteRasterThumbnailFromBytes(
  bytes: Uint8Array,
  targetSize: EidosLiteThumbnailSize = 128,
  cacheKey?: string
): Promise<Uint8Array | null> {
  const fullKey = cacheKey ? `${targetSize}:${cacheKey}` : null
  if (fullKey) {
    const cached = remoteThumbnailCache.get(fullKey)
    if (cached) {
      remoteThumbnailCache.delete(fullKey)
      remoteThumbnailCache.set(fullKey, cached)
      return cached
    }
  }
  if (!bytes.byteLength || bytes.byteLength > REMOTE_THUMBNAIL_MAX_BYTES) {
    return null
  }
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!smallRaster(buffer, REMOTE_THUMBNAIL_MAX_PIXELS)) {
    return null
  }
  try {
    const { nativeImage } = await import("electron")
    if (typeof nativeImage?.createFromBuffer !== "function") return null
    const raster = nativeImage.createFromBuffer(buffer)
    const png = resizedRasterPng(raster, targetSize)
    if (!png) return null
    if (fullKey) rememberRemoteThumbnail(fullKey, png)
    return png
  } catch {
    return null
  }
}

export async function generateRasterThumbnailFromBytes(
  bytes: Uint8Array,
  targetSize: EidosLiteThumbnailSize = 128
): Promise<Uint8Array> {
  if (!bytes.byteLength || bytes.byteLength > 1024 * 1024)
    throw new Error("Inline raster must be between 1 byte and 1 MiB")
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!smallRaster(buffer))
    throw new Error("Inline raster dimensions exceed the decode limit")
  const { nativeImage } = await import("electron")
  const raster = nativeImage.createFromBuffer(buffer)
  const png = resizedRasterPng(raster, targetSize)
  if (!png) throw new Error("Inline raster could not be decoded")
  return png
}

export async function generateSystemFileThumbnail(
  absolutePath: string,
  targetSize: EidosLiteThumbnailSize
): Promise<Uint8Array> {
  const { nativeImage } = await import("electron")
  // Quick Look can return a file-type icon when an image's extension is wrong.
  // Decode recognized raster bytes first, keeping original reads bounded.
  const handle = await fs.open(absolutePath, "r")
  try {
    const stats = await handle.stat()
    if (stats.isFile() && stats.size <= 1024 * 1024) {
      const header = Buffer.alloc(Math.min(stats.size, 65536))
      const { bytesRead } = await handle.read(header, 0, header.length, 0)
      if (smallRaster(header.subarray(0, bytesRead))) {
        const bytes =
          stats.size === bytesRead ? header : Buffer.alloc(stats.size)
        if (bytes !== header) header.copy(bytes, 0, 0, bytesRead)
        let offset = bytesRead
        while (offset < bytes.length) {
          const result = await handle.read(
            bytes,
            offset,
            bytes.length - offset,
            offset
          )
          if (result.bytesRead === 0)
            throw new Error("Image changed while its thumbnail was read")
          offset += result.bytesRead
        }
        const png = resizedRasterPng(
          nativeImage.createFromBuffer(bytes),
          targetSize
        )
        if (png) return png
      }
    }
  } finally {
    await handle.close()
  }
  const image = await nativeImage.createThumbnailFromPath(absolutePath, {
    width: targetSize,
    height: targetSize,
  })
  if (image.isEmpty()) throw new Error("System returned an empty thumbnail")
  // Electron/macOS assigns the requested square logical size to the NSImage,
  // even when Quick Look's CGImage is rectangular. PNG preserves the actual
  // pixels. Read the dimensions from the encoded output so we don't need
  // another native bitmap when the system already sized the thumbnail.
  const png = image.toPNG()
  if (
    png.length >= 24 &&
    png.readUInt32BE(16) <= targetSize &&
    png.readUInt32BE(20) <= targetSize
  )
    return png
  const bitmap = nativeImage.createFromBuffer(png)
  if (bitmap.isEmpty())
    throw new Error("System thumbnail pixels are unavailable")
  const size = bitmap.getSize()
  if (Math.max(size.width, size.height) <= targetSize) return png
  return bitmap
    .resize(
      size.width >= size.height ? { width: targetSize } : { height: targetSize }
    )
    .toPNG()
}

const systemThumbnails = new FileThumbnailCache(generateSystemFileThumbnail)

export const systemFileThumbnail: FileThumbnailProvider | undefined =
  process.platform === "darwin" || process.platform === "win32"
    ? systemThumbnails.get
    : undefined
