import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { Readable } from "node:stream"

import { EIDOS_SPACE_DOCUMENT_SCHEME } from "../../shared/contracts"
import { normalizeRelativePath, resolveSpacePath } from "./space-paths"

interface DocumentPreviewTicket {
  sitePath: string | null
  root: string
  relativePath: string
  directoryPath: string
  identity: string
}

interface DocumentPreviewRequest {
  ticket: DocumentPreviewTicket
  relativePath: string
  entryDocument: boolean
}

const DOCUMENT_PREVIEW_TICKETS_MAX = 64
const documentPreviewTickets = new Map<string, DocumentPreviewTicket>()
const documentPreviewTokensByIdentity = new Map<string, string>()

const PREVIEW_ASSET_EXTENSIONS = new Set([
  ".avif",
  ".bmp",
  ".css",
  ".gif",
  ".ico",
  ".jpeg",
  ".jpg",
  ".js",
  ".json",
  ".mjs",
  ".mp3",
  ".mp4",
  ".ogg",
  ".otf",
  ".png",
  ".svg",
  ".ttf",
  ".wasm",
  ".webm",
  ".webp",
  ".woff",
  ".woff2",
])

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
  ".xml": "application/xml; charset=utf-8",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".otf": "font/otf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
}

const HTML_PREVIEW_CONTENT_SECURITY_POLICY = [
  "default-src 'self' data: blob: https:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https:",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
  "connect-src 'self' https: wss:",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ")

export function isHtmlFile(relativePath: string): boolean {
  const extension = path.extname(relativePath).toLowerCase()
  return extension === ".html" || extension === ".htm"
}

export function isMarkdownFile(relativePath: string): boolean {
  const extension = path.extname(relativePath).toLowerCase()
  return extension === ".md" || extension === ".markdown"
}

function encodePreviewPath(relativePath: string): string {
  return relativePath.split("/").map(encodeURIComponent).join("/")
}

function isSiteDocument(relativePath: string): boolean {
  return [".html", ".htm", ".xml", ".pdf"].includes(
    path.extname(relativePath).toLowerCase()
  )
}

function ticketIdentity(root: string, relativePath: string): string {
  return `${root}\0${relativePath}`
}

function trimPreviewTickets(): void {
  while (documentPreviewTickets.size > DOCUMENT_PREVIEW_TICKETS_MAX) {
    const oldest = documentPreviewTickets.entries().next().value as
      | [string, DocumentPreviewTicket]
      | undefined
    if (!oldest) break
    documentPreviewTickets.delete(oldest[0])
    if (documentPreviewTokensByIdentity.get(oldest[1].identity) === oldest[0]) {
      documentPreviewTokensByIdentity.delete(oldest[1].identity)
    }
  }
}

export function issueHtmlPreviewUrl(
  root: string,
  relativePath: string
): string {
  const normalizedPath = normalizeRelativePath(relativePath)
  const parts = normalizedPath.split("/")
  const dist = parts.slice(0, -1).lastIndexOf("dist")
  const sitePath =
    dist >= 0
      ? parts.slice(0, dist + 1).join("/")
      : path.basename(root) === "dist"
        ? "."
        : null
  const identity = ticketIdentity(root, normalizedPath)
  let token = documentPreviewTokensByIdentity.get(identity)
  if (!token || !documentPreviewTickets.has(token)) {
    token = randomUUID()
    const directoryPath = path.posix.dirname(normalizedPath)
    documentPreviewTickets.set(token, {
      sitePath,
      root,
      relativePath: normalizedPath,
      directoryPath: directoryPath === "." ? "" : directoryPath,
      identity,
    })
    documentPreviewTokensByIdentity.set(identity, token)
    trimPreviewTickets()
  }
  const entry = sitePath
    ? path.posix.relative(sitePath, normalizedPath)
    : normalizedPath
  return `${EIDOS_SPACE_DOCUMENT_SCHEME}://${token}/${encodePreviewPath(entry)}`
}

function parsePreviewUrl(url: string): { token: string; path: string } | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${EIDOS_SPACE_DOCUMENT_SCHEME}:`) return null
  const token = parsed.hostname
  if (!token || parsed.username || parsed.password || parsed.port) return null
  let requestedPath: string
  try {
    requestedPath = parsed.pathname
      .replace(/^\//u, "")
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/")
  } catch {
    return null
  }
  if (
    documentPreviewTickets.get(token)?.sitePath &&
    parsed.pathname.endsWith("/")
  )
    requestedPath += "index.html"
  if (!requestedPath || requestedPath.includes("\\")) return null
  try {
    return { token, path: normalizeRelativePath(requestedPath) }
  } catch {
    return null
  }
}

function resolveDocumentPreviewRequest(
  url: string
): DocumentPreviewRequest | null {
  const parsed = parsePreviewUrl(url)
  if (!parsed) return null
  const ticket = documentPreviewTickets.get(parsed.token)
  if (!ticket) return null
  const relativePath = ticket.sitePath
    ? path.posix.join(ticket.sitePath, parsed.path)
    : parsed.path
  const entryDocument = relativePath === ticket.relativePath
  if (
    ticket.sitePath &&
    parsed.path.split("/").some((part) => part.startsWith("."))
  )
    return null
  if (!entryDocument) {
    const extension = path.extname(parsed.path).toLowerCase()
    if (
      !(ticket.sitePath && isSiteDocument(relativePath)) &&
      !PREVIEW_ASSET_EXTENSIONS.has(extension)
    )
      return null
    const relativeToDirectory = path.posix.relative(
      ticket.sitePath ?? ticket.directoryPath,
      relativePath
    )
    if (
      relativeToDirectory === ".." ||
      relativeToDirectory.startsWith("../") ||
      path.posix.isAbsolute(relativeToDirectory)
    ) {
      return null
    }
  }
  return { ticket, relativePath, entryDocument }
}

export function isSitePreview(url: string): boolean {
  return Boolean(resolveDocumentPreviewRequest(url)?.ticket.sitePath)
}

export function canNavigatePreview(
  entry: string,
  destination: string
): boolean {
  if (entry === destination) return true
  const source = resolveDocumentPreviewRequest(entry)
  const target = resolveDocumentPreviewRequest(destination)
  return Boolean(
    source?.ticket.sitePath &&
    target?.ticket === source.ticket &&
    isSiteDocument(target.relativePath)
  )
}

export function htmlPreviewPartition(url: string): string | null {
  const parsed = parsePreviewUrl(url)
  return parsed && documentPreviewTickets.has(parsed.token)
    ? `eidos-html-preview-${parsed.token}`
    : null
}

export function isHtmlPreviewUrlForRoot(url: string, root: string): boolean {
  const request = resolveDocumentPreviewRequest(url)
  return Boolean(
    request?.entryDocument &&
    isHtmlFile(request.relativePath) &&
    path.resolve(request.ticket.root) === path.resolve(root)
  )
}

async function resolveServicableDocument(request: DocumentPreviewRequest) {
  if (request.entryDocument && !isHtmlFile(request.relativePath)) return null
  const canonicalRoot = await fs.realpath(request.ticket.root).catch(() => null)
  if (!canonicalRoot) return null
  const candidate = resolveSpacePath(canonicalRoot, request.relativePath)
  const stats = await fs.lstat(candidate).catch(() => null)
  if (!stats?.isFile() || stats.isSymbolicLink()) return null
  const resolved = await fs.realpath(candidate).catch(() => null)
  if (resolved !== path.resolve(candidate)) return null
  const handle = await fs.open(candidate, "r").catch(() => null)
  if (!handle) return null
  const opened = await handle.stat().catch(() => null)
  if (
    !opened?.isFile() ||
    opened.dev !== stats.dev ||
    opened.ino !== stats.ino ||
    (await fs.realpath(candidate).catch(() => null)) !== resolved
  ) {
    await handle.close()
    return null
  }
  return { handle, size: opened.size }
}

function responseHeaders(
  contentLength: number,
  relativePath: string,
  entryDocument: boolean
): Record<string, string> {
  const extension = path.extname(relativePath).toLowerCase()
  return {
    "Cache-Control": "no-store",
    "Content-Length": String(contentLength),
    ...(entryDocument
      ? { "Content-Security-Policy": HTML_PREVIEW_CONTENT_SECURITY_POLICY }
      : {}),
    "Content-Type": CONTENT_TYPES[extension] ?? "application/octet-stream",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  }
}

export async function serveDocumentPreview(url: string): Promise<Response> {
  const request = resolveDocumentPreviewRequest(url)
  if (!request) return new Response("Unknown document preview", { status: 404 })
  const candidate = await resolveServicableDocument(request)
  if (!candidate) {
    return new Response("Document is unavailable", { status: 404 })
  }
  const body = Readable.toWeb(
    candidate.handle.createReadStream()
  ) as ReadableStream<Uint8Array>
  return new Response(body, {
    status: 200,
    headers: responseHeaders(
      candidate.size,
      request.relativePath,
      request.entryDocument || Boolean(request.ticket.sitePath)
    ),
  })
}
