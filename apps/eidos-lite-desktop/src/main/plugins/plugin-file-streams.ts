import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { PluginError } from "@eidos.space/plugin-runtime/rpc"
import { resolvePluginFile } from "../space/plugin-file-mutations"

export const MAX_PLUGIN_STREAMS_PER_OWNER = 8
export const MAX_PLUGIN_READ_CHUNK_BYTES = 1024 * 1024
export const MAX_PLUGIN_WRITE_CHUNK_BYTES = 2 * 1024 * 1024
export const MAX_PLUGIN_WRITE_TOTAL_BYTES = 512 * 1024 * 1024
const IDLE_TTL_MS = 60_000
const SWEEP_INTERVAL_MS = 15_000

const MIME_BY_EXT: Record<string, string> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".csv": "text/csv",
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".ts": "text/typescript",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".m4v": "video/x-m4v",
  ".webm": "video/webm",
}

export function guessPluginFileMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  return MIME_BY_EXT[ext] ?? "application/octet-stream"
}

interface ReadStreamEntry {
  kind: "read"
  owner: number
  ticket: string
  handle: fs.FileHandle
  position: number
  end: number
  lastActive: number
  busy: boolean
  closing: boolean
}

interface WriteStreamEntry {
  kind: "write"
  owner: number
  ticket: string
  root: string
  relativePath: string
  targetPath: string
  tempPath: string
  handle: fs.FileHandle
  bytesWritten: number
  lastActive: number
  busy: boolean
  closing: boolean
}

type StreamEntry = ReadStreamEntry | WriteStreamEntry

async function writeFully(
  handle: fs.FileHandle,
  buffer: Buffer,
  position: number
): Promise<number> {
  let written = 0
  while (written < buffer.byteLength) {
    const { bytesWritten } = await handle.write(
      buffer,
      written,
      buffer.byteLength - written,
      position + written
    )
    if (bytesWritten <= 0) {
      throw new PluginError("IO_ERROR", "File write made no progress")
    }
    written += bytesWritten
  }
  return written
}

function isValidBase64(data: string): boolean {
  if (data.length % 4 !== 0) return false
  let padding = 0
  for (let i = data.length - 1; i >= 0 && data[i] === "="; i--) {
    if (++padding > 2) return false
  }
  const end = data.length - padding
  for (let i = 0; i < end; i++) {
    const code = data.charCodeAt(i)
    const valid =
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      code === 43 ||
      code === 47
    if (!valid) return false
  }
  return true
}

export class PluginFileStreams {
  private readonly streams = new Map<string, StreamEntry>()
  private readonly sweepTimer: ReturnType<typeof setInterval>
  private readonly maxStreamsPerOwner: number
  private readonly maxWriteTotalBytes: number
  private readonly idleTtlMs: number

  constructor(options?: {
    maxStreamsPerOwner?: number
    maxWriteTotalBytes?: number
    idleTtlMs?: number
    sweepIntervalMs?: number
  }) {
    this.maxStreamsPerOwner =
      options?.maxStreamsPerOwner ?? MAX_PLUGIN_STREAMS_PER_OWNER
    this.maxWriteTotalBytes =
      options?.maxWriteTotalBytes ?? MAX_PLUGIN_WRITE_TOTAL_BYTES
    this.idleTtlMs = options?.idleTtlMs ?? IDLE_TTL_MS
    this.sweepTimer = setInterval(() => {
      this.sweepIdle()
    }, options?.sweepIntervalMs ?? SWEEP_INTERVAL_MS)
    this.sweepTimer.unref?.()
  }

  private countForOwner(owner: number): number {
    let count = 0
    for (const entry of this.streams.values()) {
      if (entry.owner === owner) count++
    }
    return count
  }

  private assertOwnerCapacity(owner: number): void {
    if (this.countForOwner(owner) >= this.maxStreamsPerOwner) {
      throw new PluginError(
        "BUSY",
        `At most ${this.maxStreamsPerOwner} open file streams are allowed per window`
      )
    }
  }

  private getEntry<K extends StreamEntry["kind"]>(
    kind: K,
    owner: number,
    ticket: string,
    streamId: string
  ): Extract<StreamEntry, { kind: K }> {
    const entry = this.streams.get(streamId)
    if (
      !entry ||
      entry.kind !== kind ||
      entry.owner !== owner ||
      entry.ticket !== ticket
    ) {
      throw new PluginError("INSTANCE_CLOSED", "File stream is closed")
    }
    entry.lastActive = Date.now()
    return entry as Extract<StreamEntry, { kind: K }>
  }

  private claimEntry<K extends StreamEntry["kind"]>(
    kind: K,
    owner: number,
    ticket: string,
    streamId: string
  ): Extract<StreamEntry, { kind: K }> {
    const entry = this.getEntry(kind, owner, ticket, streamId)
    if (entry.closing) {
      throw new PluginError("INSTANCE_CLOSED", "File stream is closed")
    }
    if (entry.busy) {
      throw new PluginError("BUSY", "File stream operation already in progress")
    }
    entry.busy = true
    return entry
  }

  private releaseEntry(entry: StreamEntry): void {
    entry.busy = false
    entry.lastActive = Date.now()
    if (entry.closing) void this.cleanupEntry(entry)
  }

  private closeEntryNow(id: string, entry: StreamEntry): void {
    this.streams.delete(id)
    if (entry.busy) {
      entry.closing = true
    } else {
      void this.cleanupEntry(entry)
    }
  }

  private async cleanupEntry(entry: StreamEntry): Promise<void> {
    await entry.handle.close().catch(() => {})
    if (entry.kind === "write") {
      await fs.unlink(entry.tempPath).catch(() => {})
    }
  }

  private sweepIdle(): void {
    const now = Date.now()
    for (const [id, entry] of this.streams) {
      if (!entry.busy && now - entry.lastActive > this.idleTtlMs) {
        this.streams.delete(id)
        void this.cleanupEntry(entry)
      }
    }
  }

  async statFile(
    root: string,
    relativePath: string
  ): Promise<{
    path: string
    name: string
    size: number
    type: string
    lastModified: number
  }> {
    const { stats } = await resolvePluginFile(root, relativePath)
    if (!stats) {
      throw new PluginError("DOCUMENT_UNAVAILABLE", "File does not exist")
    }
    return {
      path: relativePath,
      name: path.posix.basename(relativePath),
      size: stats.size,
      type: guessPluginFileMimeType(relativePath),
      lastModified: Math.round(stats.mtimeMs),
    }
  }

  async openRead(
    owner: number,
    ticket: string,
    root: string,
    relativePath: string,
    start?: number,
    end?: number
  ): Promise<{ streamId: string; size: number }> {
    this.assertOwnerCapacity(owner)
    const { fullPath, stats } = await resolvePluginFile(root, relativePath)
    if (!stats) {
      throw new PluginError("DOCUMENT_UNAVAILABLE", "File does not exist")
    }
    const handle = await fs.open(
      fullPath,
      constants.O_RDONLY | constants.O_NOFOLLOW
    )
    try {
      const opened = await handle.stat()
      if (
        !opened.isFile() ||
        opened.nlink !== 1 ||
        opened.dev !== stats.dev ||
        opened.ino !== stats.ino
      ) {
        throw new PluginError(
          "PERMISSION_DENIED",
          "File changed during open; symlinks are rejected"
        )
      }
      const totalSize = opened.size
      const safeStart =
        typeof start === "number" && Number.isFinite(start)
          ? Math.max(0, Math.min(Math.trunc(start), totalSize))
          : 0
      const safeEnd =
        typeof end === "number" && Number.isFinite(end)
          ? Math.max(safeStart, Math.min(Math.trunc(end), totalSize))
          : totalSize
      const streamId = randomUUID()
      this.streams.set(streamId, {
        kind: "read",
        owner,
        ticket,
        handle,
        position: safeStart,
        end: safeEnd,
        lastActive: Date.now(),
        busy: false,
        closing: false,
      })
      return { streamId, size: safeEnd - safeStart }
    } catch (error) {
      await handle.close().catch(() => {})
      throw error
    }
  }

  async read(
    owner: number,
    ticket: string,
    streamId: string,
    maxBytes?: number
  ): Promise<{ data: string; done: boolean }> {
    const entry = this.claimEntry("read", owner, ticket, streamId)
    try {
      const remaining = entry.end - entry.position
      if (remaining <= 0) {
        this.streams.delete(streamId)
        await entry.handle.close().catch(() => {})
        return { data: "", done: true }
      }
      const requested =
        typeof maxBytes === "number" &&
        Number.isFinite(maxBytes) &&
        maxBytes > 0
          ? Math.min(Math.trunc(maxBytes), MAX_PLUGIN_READ_CHUNK_BYTES)
          : MAX_PLUGIN_READ_CHUNK_BYTES
      const toRead = Math.min(requested, remaining)
      const buffer = Buffer.allocUnsafe(toRead)
      const { bytesRead } = await entry.handle.read(
        buffer,
        0,
        toRead,
        entry.position
      )
      entry.position += bytesRead
      const done = bytesRead === 0 || entry.position >= entry.end
      if (done) {
        this.streams.delete(streamId)
        await entry.handle.close().catch(() => {})
      }
      return {
        data:
          bytesRead > 0 ? buffer.subarray(0, bytesRead).toString("base64") : "",
        done,
      }
    } finally {
      this.releaseEntry(entry)
    }
  }

  async closeRead(
    owner: number,
    ticket: string,
    streamId: string
  ): Promise<void> {
    const entry = this.streams.get(streamId)
    if (
      !entry ||
      entry.kind !== "read" ||
      entry.owner !== owner ||
      entry.ticket !== ticket
    ) {
      return
    }
    if (entry.busy) {
      entry.closing = true
      this.streams.delete(streamId)
      return
    }
    this.streams.delete(streamId)
    await entry.handle.close().catch(() => {})
  }

  async openWrite(
    owner: number,
    ticket: string,
    root: string,
    relativePath: string,
    options?: { keepExistingData?: boolean }
  ): Promise<{ streamId: string }> {
    this.assertOwnerCapacity(owner)
    const { fullPath, stats } = await resolvePluginFile(root, relativePath)
    const parentDir = path.dirname(fullPath)
    const tempPath = path.join(
      parentDir,
      `.eidos-plugin-write-${randomUUID()}.tmp`
    )
    const handle = await fs.open(
      tempPath,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600
    )
    let bytesWritten = 0
    try {
      if (options?.keepExistingData && stats) {
        if (stats.size > this.maxWriteTotalBytes) {
          throw new PluginError(
            "INVALID_REQUEST",
            "Existing file exceeds writable stream size limit"
          )
        }
        const existingHandle = await fs.open(
          fullPath,
          constants.O_RDONLY | constants.O_NOFOLLOW
        )
        try {
          const copyBuf = Buffer.allocUnsafe(
            Math.min(MAX_PLUGIN_READ_CHUNK_BYTES, Math.max(stats.size, 1))
          )
          let offset = 0
          for (;;) {
            const { bytesRead } = await existingHandle.read(
              copyBuf,
              0,
              copyBuf.length,
              offset
            )
            if (bytesRead === 0) break
            const written = await writeFully(
              handle,
              copyBuf.subarray(0, bytesRead),
              offset
            )
            offset += written
          }
          bytesWritten = offset
        } finally {
          await existingHandle.close().catch(() => {})
        }
      }
      const streamId = randomUUID()
      this.streams.set(streamId, {
        kind: "write",
        owner,
        ticket,
        root,
        relativePath,
        targetPath: fullPath,
        tempPath,
        handle,
        bytesWritten,
        lastActive: Date.now(),
        busy: false,
        closing: false,
      })
      return { streamId }
    } catch (error) {
      await handle.close().catch(() => {})
      await fs.unlink(tempPath).catch(() => {})
      throw error
    }
  }

  async write(
    owner: number,
    ticket: string,
    streamId: string,
    base64Data: string
  ): Promise<void> {
    const entry = this.claimEntry("write", owner, ticket, streamId)
    try {
      const maxEncodedLength = Math.ceil(MAX_PLUGIN_WRITE_CHUNK_BYTES / 3) * 4
      if (base64Data.length > maxEncodedLength) {
        throw new PluginError(
          "INVALID_REQUEST",
          "Stream write chunk exceeds 2 MiB limit"
        )
      }
      if (!isValidBase64(base64Data)) {
        throw new PluginError("INVALID_REQUEST", "Invalid base64 stream data")
      }
      const chunk = Buffer.from(base64Data, "base64")
      if (chunk.byteLength > MAX_PLUGIN_WRITE_CHUNK_BYTES) {
        throw new PluginError(
          "INVALID_REQUEST",
          "Stream write chunk exceeds 2 MiB limit"
        )
      }
      if (entry.bytesWritten + chunk.byteLength > this.maxWriteTotalBytes) {
        throw new PluginError(
          "INVALID_REQUEST",
          "Stream write exceeds 512 MiB limit"
        )
      }
      if (chunk.byteLength > 0) {
        entry.bytesWritten += await writeFully(
          entry.handle,
          chunk,
          entry.bytesWritten
        )
      }
    } finally {
      this.releaseEntry(entry)
    }
  }

  async commitWrite(
    owner: number,
    ticket: string,
    streamId: string
  ): Promise<void> {
    const entry = this.claimEntry("write", owner, ticket, streamId)
    this.streams.delete(streamId)
    try {
      await entry.handle.close()
      const resolved = await resolvePluginFile(entry.root, entry.relativePath)
      if (resolved.fullPath !== entry.targetPath) {
        throw new PluginError(
          "PERMISSION_DENIED",
          "File target changed during write"
        )
      }
      if (resolved.stats && resolved.stats.nlink !== 1) {
        throw new PluginError(
          "PERMISSION_DENIED",
          "File target changed during write"
        )
      }
      await fs.rename(entry.tempPath, resolved.fullPath)
    } catch (error) {
      await fs.unlink(entry.tempPath).catch(() => {})
      throw error
    }
  }

  async abortWrite(
    owner: number,
    ticket: string,
    streamId: string
  ): Promise<void> {
    const entry = this.streams.get(streamId)
    if (
      !entry ||
      entry.kind !== "write" ||
      entry.owner !== owner ||
      entry.ticket !== ticket
    ) {
      return
    }
    if (entry.busy) {
      entry.closing = true
      this.streams.delete(streamId)
      return
    }
    this.streams.delete(streamId)
    await this.cleanupEntry(entry)
  }

  closeTicket(owner: number, ticket: string): void {
    for (const [id, entry] of this.streams) {
      if (entry.owner === owner && entry.ticket === ticket) {
        this.closeEntryNow(id, entry)
      }
    }
  }

  closeOwner(owner: number): void {
    for (const [id, entry] of this.streams) {
      if (entry.owner === owner) {
        this.closeEntryNow(id, entry)
      }
    }
  }

  dispose(): void {
    clearInterval(this.sweepTimer)
    for (const [id, entry] of this.streams) {
      this.closeEntryNow(id, entry)
    }
  }
}
