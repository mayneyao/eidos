import { randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Readable } from "node:stream"

import { BlobStore } from "@eidos.space/pite/client"
import {
  EIDOS_SPACE_MEDIA_SCHEME,
  type MediaFileKind,
} from "../../shared/contracts"
import { resolveSpacePath } from "./space-paths"
import type { EidosFileAssetIdentity } from "./eidos-file-attachments"

interface MediaFileType {
  mediaKind: MediaFileKind
  mimeType: string
}

const MEDIA_FILE_TYPES: Record<string, MediaFileType> = {
  ".png": { mediaKind: "image", mimeType: "image/png" },
  ".jpg": { mediaKind: "image", mimeType: "image/jpeg" },
  ".jpeg": { mediaKind: "image", mimeType: "image/jpeg" },
  ".gif": { mediaKind: "image", mimeType: "image/gif" },
  ".webp": { mediaKind: "image", mimeType: "image/webp" },
  ".avif": { mediaKind: "image", mimeType: "image/avif" },
  ".bmp": { mediaKind: "image", mimeType: "image/bmp" },
  ".ico": { mediaKind: "image", mimeType: "image/x-icon" },
  ".mp4": { mediaKind: "video", mimeType: "video/mp4" },
  ".m4v": { mediaKind: "video", mimeType: "video/mp4" },
  ".mov": { mediaKind: "video", mimeType: "video/quicktime" },
  ".webm": { mediaKind: "video", mimeType: "video/webm" },
  ".mkv": { mediaKind: "video", mimeType: "video/x-matroska" },
  ".mp3": { mediaKind: "audio", mimeType: "audio/mpeg" },
  ".wav": { mediaKind: "audio", mimeType: "audio/wav" },
  ".ogg": { mediaKind: "audio", mimeType: "audio/ogg" },
  ".m4a": { mediaKind: "audio", mimeType: "audio/mp4" },
  ".flac": { mediaKind: "audio", mimeType: "audio/flac" },
  ".opus": { mediaKind: "audio", mimeType: "audio/ogg" },
  ".weba": { mediaKind: "audio", mimeType: "audio/webm" },
}

export function detectMediaFileType(
  relativePath: string
): MediaFileType | undefined {
  return MEDIA_FILE_TYPES[path.extname(relativePath).toLowerCase()]
}

interface MediaPreviewTicket {
  root: string
  relativePath: string
  mimeType: string
  authorize?: () => boolean
  identity?: EidosFileAssetIdentity
}

const MEDIA_PREVIEW_HOST = "preview"
const MEDIA_PREVIEW_TICKETS_MAX = 256
const MEDIA_PREVIEW_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
} as const
const mediaPreviewTickets = new Map<string, MediaPreviewTicket>()

export function issueMediaPreviewUrl(
  root: string,
  relativePath: string,
  mimeType: string,
  options: Pick<MediaPreviewTicket, "authorize" | "identity"> = {}
): string {
  const token = randomUUID()
  mediaPreviewTickets.set(token, { root, relativePath, mimeType, ...options })
  while (mediaPreviewTickets.size > MEDIA_PREVIEW_TICKETS_MAX) {
    const oldest = mediaPreviewTickets.keys().next().value
    if (oldest === undefined) break
    mediaPreviewTickets.delete(oldest)
  }
  return `${EIDOS_SPACE_MEDIA_SCHEME}://${MEDIA_PREVIEW_HOST}/${token}`
}

function resolveMediaPreviewUrl(url: string): MediaPreviewTicket | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${EIDOS_SPACE_MEDIA_SCHEME}:`) return null
  if (parsed.host !== MEDIA_PREVIEW_HOST) return null
  const token = decodeURIComponent(parsed.pathname.replace(/^\//u, ""))
  if (!token || token.includes("/")) return null
  return mediaPreviewTickets.get(token) ?? null
}

export async function resolveMediaFile(
  root: string,
  relativePath: string
): Promise<string | null> {
  const canonicalRoot = await fs.realpath(root)
  const candidate = resolveSpacePath(canonicalRoot, relativePath)
  const stats = await fs.lstat(candidate).catch(() => null)
  if (!stats?.isFile() || stats.isSymbolicLink()) return null
  const resolved = await fs.realpath(candidate).catch(() => null)
  if (resolved !== path.resolve(candidate)) return null
  return candidate
}

function streamFile(
  candidate: string,
  range?: { start: number; end: number }
): ReadableStream<Uint8Array> {
  const stream = createReadStream(candidate, range)
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>
}

const PITE_BLOB_HOST = "pite-blob"
const PITE_BLOB_ID_RE = /^[a-f0-9]{16,64}$/
let piteBlobStore: BlobStore | null = null

export function configurePiteBlobStore(homeDir: string | null): void {
  piteBlobStore = homeDir ? new BlobStore(homeDir) : null
}

export function piteBlobPreviewUrl(blobId: string): string {
  return `${EIDOS_SPACE_MEDIA_SCHEME}://${PITE_BLOB_HOST}/${encodeURIComponent(blobId)}`
}

async function servePiteBlobPreview(url: string): Promise<Response | null> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (
    parsed.protocol !== `${EIDOS_SPACE_MEDIA_SCHEME}:` ||
    parsed.hostname !== PITE_BLOB_HOST
  ) {
    return null
  }
  const blobId = parsed.pathname.slice(1)
  if (
    !piteBlobStore ||
    parsed.host !== PITE_BLOB_HOST ||
    !blobId ||
    blobId.includes("/") ||
    !PITE_BLOB_ID_RE.test(blobId) ||
    url !== piteBlobPreviewUrl(blobId)
  ) {
    return new Response("Unknown Pite blob", {
      status: 404,
      headers: MEDIA_PREVIEW_CORS_HEADERS,
    })
  }
  const record = await piteBlobStore.resolve(blobId)
  if (!record) {
    return new Response("Pite blob unavailable", {
      status: 404,
      headers: MEDIA_PREVIEW_CORS_HEADERS,
    })
  }
  const stats = await fs.lstat(record.path).catch(() => null)
  if (!stats?.isFile() || stats.isSymbolicLink()) {
    return new Response("Pite blob unavailable", {
      status: 404,
      headers: MEDIA_PREVIEW_CORS_HEADERS,
    })
  }
  return new Response(streamFile(record.path), {
    status: 200,
    headers: {
      ...MEDIA_PREVIEW_CORS_HEADERS,
      "Content-Type": record.mimeType,
      "Content-Length": String(record.bytes),
      "Cache-Control": "private, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

export async function serveMediaPreview(
  url: string,
  headers: Headers
): Promise<Response> {
  const blobResponse = await servePiteBlobPreview(url)
  if (blobResponse) return blobResponse
  const ticket = resolveMediaPreviewUrl(url)
  if (!ticket || (ticket.authorize && !ticket.authorize()))
    return new Response("Unknown media preview", {
      status: 404,
      headers: MEDIA_PREVIEW_CORS_HEADERS,
    })
  const candidate = await resolveMediaFile(ticket.root, ticket.relativePath)
  if (!candidate) {
    return new Response("Media file is unavailable", {
      status: 404,
      headers: MEDIA_PREVIEW_CORS_HEADERS,
    })
  }

  const stats = await fs.stat(candidate)
  if (
    ticket.identity &&
    (stats.dev !== ticket.identity.device ||
      stats.ino !== ticket.identity.inode ||
      stats.size !== ticket.identity.size ||
      stats.mtimeMs !== ticket.identity.modifiedAtMs)
  )
    return new Response("Media file changed", { status: 409 })
  const range = /^bytes=(\d+)-(\d*)$/u.exec(headers.get("range") ?? "")
  if (range) {
    const start = Number(range[1])
    const end = range[2]
      ? Math.min(Number(range[2]), stats.size - 1)
      : stats.size - 1
    if (start >= stats.size || end < start) {
      return new Response(null, {
        status: 416,
        headers: {
          ...MEDIA_PREVIEW_CORS_HEADERS,
          "Content-Range": `bytes */${stats.size}`,
        },
      })
    }
    return new Response(streamFile(candidate, { start, end }), {
      status: 206,
      headers: {
        ...MEDIA_PREVIEW_CORS_HEADERS,
        "Content-Type": ticket.mimeType,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${stats.size}`,
        "Accept-Ranges": "bytes",
      },
    })
  }

  return new Response(streamFile(candidate), {
    status: 200,
    headers: {
      ...MEDIA_PREVIEW_CORS_HEADERS,
      "Content-Type": ticket.mimeType,
      "Content-Length": String(stats.size),
      "Accept-Ranges": "bytes",
    },
  })
}
