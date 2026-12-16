import { open, realpath } from "node:fs/promises"
import type {
  EidosFilesDeclaration,
  EidosFileAttachmentData,
  EidosFileRevision,
} from "@eidos.space/plugin-sdk"
import {
  decodeEidosFileValues,
  eidosFileUriClass,
  type CreateEidosFileFieldInput,
  type EidosFileFieldInfo,
  type EidosFileLogicalValue,
  type EidosFileRowValue,
  type FileEntry,
} from "@eidos.space/eidos-file"
import { PluginError } from "@eidos.space/plugin-runtime/rpc"
import {
  generateRasterThumbnailFromBytes,
  systemFileThumbnail,
} from "../space/file-thumbnails"
import {
  detectRasterMediaType,
  type ResolvedEidosFileAsset,
} from "../space/eidos-file-attachments"
import {
  normalizeMutableRelativePath,
  resolveSpacePath,
} from "../space/space-paths"
import type { SpaceSession } from "../space/space-session"

const BYTES_MAX = 16 * 1024 * 1024
const INLINE_IMAGE_BYTES_MAX = 1024 * 1024
const THUMBNAIL_BYTES_MAX = 128 * 1024
const FIELDS_MAX = 48
const PAGE_LIMIT_MAX = 100
const ATTACHMENTS_MAX = 8
const ATTACHMENTS_PER_VALUE_MAX = 1000
const JSON_BYTES_MAX = 4 * 1024 * 1024
const SIMPLE_FIELD_TYPES = new Set([
  "text",
  "number",
  "integer",
  "checkbox",
  "date",
  "datetime",
  "url",
  "select",
  "multi-select",
  "rating",
  "file",
  "relation",
])

type OpenFile = Awaited<ReturnType<SpaceSession["openEidosFile"]>>
type Check = () => Promise<void>

function invalid(message: string): never {
  throw new PluginError("INVALID_REQUEST", message)
}
function denied(message: string): never {
  throw new PluginError("PERMISSION_DENIED", message)
}
function record(
  value: unknown,
  message = "Expected an object"
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid(message)
  return value as Record<string, unknown>
}
function label(value: unknown, message: string, maximum = 256): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maximum ||
    /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value)
  )
    invalid(message)
  return value
}
function timestamp(value: unknown, message: string): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 256 ||
    /[\x00-\u001f]/.test(value)
  )
    invalid(message)
  return value
}
function revision(value: unknown): EidosFileRevision {
  const input = record(value, "Expected file identity and revision")
  return {
    fileId: timestamp(input.fileId, "Expected a file ID"),
    revision: timestamp(input.revision, "Expected a file revision"),
  }
}
function jsonObject(
  value: unknown,
  message: string,
  maximum = 64 * 1024
): Record<string, unknown> {
  const input = record(value, message)
  let encoded: string
  try {
    encoded = JSON.stringify(input)
  } catch {
    invalid(message)
  }
  if (encoded.length > maximum) invalid(message)
  return JSON.parse(encoded) as Record<string, unknown>
}
function fieldSchema(field: EidosFileFieldInfo) {
  let property: Record<string, unknown> | null = null
  if (field.property) {
    try {
      const encoded = JSON.stringify(field.property)
      if (encoded.length <= 64 * 1024)
        property = JSON.parse(encoded) as Record<string, unknown>
    } catch {
      property = null
    }
  }
  return {
    id: field.id,
    name: field.name,
    type: field.type,
    writable: field.writable === true && !field.isDerived && !field.systemRole,
    property,
  }
}
function snapshotSchema(opened: OpenFile, relativePath: string) {
  const { snapshot } = opened
  return {
    path: relativePath,
    fileId: snapshot.metadata.fileId,
    revision: String(snapshot.metadata.revision),
    tables: snapshot.tables.map((table) => ({
      id: table.table.id,
      name: table.table.name,
      fields: table.fields.map(fieldSchema),
    })),
  }
}
function requireTable(
  opened: OpenFile,
  name: string
): OpenFile["snapshot"]["tables"][number] {
  const matches = opened.snapshot.tables.filter(
    (table) => table.table.name === name
  )
  if (matches.length !== 1) invalid("Check the table name")
  return matches[0]!
}
function requireField(
  table: OpenFile["snapshot"]["tables"][number],
  name: string
): EidosFileFieldInfo {
  const matches = table.fields.filter((field) => field.name === name)
  if (matches.length !== 1) invalid("Check the field name: " + name)
  return matches[0]!
}
function stale(message = "File changed. Read the latest revision."): never {
  throw new PluginError("STALE_REVISION", message)
}
function assertRevision(opened: OpenFile, expected: EidosFileRevision) {
  if (
    opened.snapshot.metadata.fileId !== expected.fileId ||
    String(opened.snapshot.metadata.revision) !== expected.revision
  )
    stale()
}
function mutationGuard(expected: EidosFileRevision) {
  return (currentRevision: string, fileId: string) => {
    if (fileId !== expected.fileId || currentRevision !== expected.revision)
      stale()
  }
}
async function nextRevision(
  session: SpaceSession,
  sessionId: string,
  value: number | bigint | undefined
): Promise<string> {
  if (value !== undefined) return String(value)
  const snapshot = await session.callRuntime(sessionId, "getSnapshot", [])
  return String(snapshot.metadata.revision)
}
async function checkedPath(
  session: SpaceSession,
  value: unknown
): Promise<string> {
  if (typeof value !== "string") invalid("Expected an .eidos path")
  let relativePath: string
  try {
    relativePath = normalizeMutableRelativePath(value)
  } catch {
    invalid("Expected a Space-relative .eidos path")
  }
  if (!relativePath.toLowerCase().endsWith(".eidos"))
    invalid("Expected an .eidos path")
  const absolute = resolveSpacePath(session.canonical.root, relativePath)
  try {
    if ((await realpath(absolute)) !== absolute)
      invalid("Use a local .eidos file without symlinks")
  } catch (error) {
    if (error instanceof PluginError) throw error
    throw new PluginError("IO_ERROR", "The Eidos file is unavailable.")
  }
  return relativePath
}
async function openFile(session: SpaceSession, value: unknown) {
  const relativePath = await checkedPath(session, value)
  const opened = await session.openEidosFile(relativePath)
  return { relativePath, opened }
}
async function openExpected(
  session: SpaceSession,
  pathValue: unknown,
  expectedValue: unknown
) {
  const expected = revision(expectedValue)
  const { relativePath, opened } = await openFile(session, pathValue)
  assertRevision(opened, expected)
  return { relativePath, opened, expected }
}
function stringArray(value: unknown, message: string): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
    invalid(message)
  return value
}
function relationValue(value: EidosFileRowValue | undefined): string[] {
  if (value === undefined || value === null) return []
  if (typeof value !== "string") {
    throw new PluginError(
      "IO_ERROR",
      "Invalid relation value in the Eidos file."
    )
  }
  try {
    const parsed: unknown = JSON.parse(value)
    if (
      Array.isArray(parsed) &&
      parsed.every((item) => typeof item === "string")
    )
      return parsed
  } catch {
    // Fall through to the stable file error below.
  }
  throw new PluginError("IO_ERROR", "Invalid relation value in the Eidos file.")
}
function outputValue(
  field: EidosFileFieldInfo,
  value: EidosFileRowValue | undefined
):
  | string
  | number
  | boolean
  | null
  | string[]
  | Array<{
      id: string
      name: string
      mimeType: string
      size: number
    }> {
  if (value === undefined || value === null) return null
  if (field.type === "file") {
    return decodeEidosFileValues(value).map((entry) => ({
      id: entry.id,
      name: entry.name,
      mimeType: entry.mediaType,
      size: Number(entry.size),
    }))
  }
  if (field.type === "relation") {
    if (typeof value === "string") {
      try {
        const parsed: unknown = JSON.parse(value)
        if (
          Array.isArray(parsed) &&
          parsed.every((item) => typeof item === "string")
        )
          return parsed
      } catch {
        // Fall through to the stable file error below.
      }
      throw new PluginError(
        "IO_ERROR",
        "Invalid relation value in the Eidos file."
      )
    }
    return relationValue(value)
  }
  if (field.type === "multi-select") {
    if (typeof value !== "string") {
      throw new PluginError(
        "IO_ERROR",
        "Invalid multi-select value in the Eidos file."
      )
    }
    try {
      const parsed: unknown = JSON.parse(value)
      if (
        Array.isArray(parsed) &&
        parsed.every((item) => typeof item === "string")
      )
        return parsed
    } catch {
      // Fall through to the stable file error below.
    }
    throw new PluginError(
      "IO_ERROR",
      "Invalid multi-select value in the Eidos file."
    )
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return value
  return String(value)
}
function runtimeField(value: unknown): CreateEidosFileFieldInput {
  const input = record(value, "Expected a field")
  const name = label(input.name, "Expected a field name")
  const type = label(input.type, "Expected a field type", 32)
  if (!SIMPLE_FIELD_TYPES.has(type) || type === "formula" || type === "lookup")
    invalid("Unsupported field type")
  const property =
    input.property === undefined || input.property === null
      ? undefined
      : jsonObject(input.property, "Invalid field property")
  if (type === "relation" && !property)
    invalid("Relation fields require a property")
  if (input.nullable !== undefined && typeof input.nullable !== "boolean")
    invalid("Invalid nullable setting")
  return {
    name,
    type,
    ...(property ? { property } : {}),
    ...(input.nullable !== undefined
      ? { nullable: input.nullable as boolean }
      : {}),
  } as CreateEidosFileFieldInput
}
function base64Bytes(value: unknown): Uint8Array {
  const data = label(
    value,
    "Expected attachment base64 data",
    Math.ceil(BYTES_MAX / 3) * 4
  )
  if (!data.length || data.length % 4)
    invalid("Expected canonical base64 attachment data")
  const bytes = Buffer.from(data, "base64")
  if (
    !bytes.length ||
    bytes.length > BYTES_MAX ||
    bytes.toString("base64") !== data
  )
    invalid("Expected canonical base64 attachment data")
  return bytes
}
async function prepareValues(
  table: OpenFile["snapshot"]["tables"][number],
  value: unknown,
  permissions: EidosFilesDeclaration,
  importAssets: (
    sources: readonly { name: string; data: Uint8Array }[]
  ) => Promise<FileEntry[]>
) {
  const values = record(value, "Expected row values")
  if (Object.keys(values).length > FIELDS_MAX)
    invalid("Too many fields in one row")
  const data: Record<string, EidosFileLogicalValue> = Object.create(null)
  const attachments: Array<{ field: EidosFileFieldInfo; count: number }> = []
  const sources: Array<{ name: string; data: Uint8Array }> = []
  let attachmentBytes = 0
  for (const [name, raw] of Object.entries(values)) {
    const field = requireField(table, name)
    if (
      field.writable !== true ||
      field.isDerived ||
      field.systemRole ||
      !SIMPLE_FIELD_TYPES.has(field.type)
    )
      invalid("Field is not writable: " + name)
    if (field.type === "file") {
      if (!permissions.attachments)
        denied("Eidos attachment writes were not declared")
      const items = Array.isArray(raw)
        ? raw
        : invalid("Expected attachment inputs")
      if (items.length > ATTACHMENTS_MAX)
        invalid("Too many attachments for one field")
      if (!items.length) {
        data[field.id] = []
        continue
      }
      for (const item of items) {
        const attachment = record(item, "Expected an attachment input")
        const attachmentName = label(
          attachment.name,
          "Expected an attachment name"
        )
        const bytes = base64Bytes(attachment.data)
        attachmentBytes += bytes.length
        if (attachmentBytes > BYTES_MAX)
          invalid("Row attachments exceed 16 MiB")
        sources.push({ name: attachmentName, data: bytes })
      }
      attachments.push({ field, count: items.length })
      continue
    }
    if (field.type === "relation" || field.type === "multi-select") {
      if (raw === null) {
        data[field.id] = field.type === "relation" ? [] : null
        continue
      }
      if (!Array.isArray(raw) || raw.length > ATTACHMENTS_PER_VALUE_MAX)
        invalid("Expected a string array for " + name)
      if (!raw.every((item) => typeof item === "string" && item.length <= 1024))
        invalid("Expected a string array for " + name)
      data[field.id] = raw as string[]
      continue
    }
    if (field.type === "checkbox") {
      if (raw !== null && typeof raw !== "boolean")
        invalid("Expected a boolean for " + name)
      data[field.id] = raw
      continue
    }
    if (
      field.type === "number" ||
      field.type === "integer" ||
      field.type === "rating"
    ) {
      if (raw !== null && (typeof raw !== "number" || !Number.isFinite(raw)))
        invalid("Expected a finite number for " + name)
      data[field.id] = raw
      continue
    }
    if (
      field.type === "text" ||
      field.type === "date" ||
      field.type === "datetime" ||
      field.type === "url" ||
      field.type === "select"
    ) {
      if (raw !== null && (typeof raw !== "string" || raw.length > 1024 * 1024))
        invalid("Expected a string or null for " + name)
      data[field.id] = raw
      continue
    }
    invalid("Unsupported field value: " + name)
  }
  if (sources.length) {
    const imported = await importAssets(sources)
    if (imported.length !== sources.length)
      throw new PluginError("IO_ERROR", "Attachment import was incomplete.")
    let cursor = 0
    for (const { field, count } of attachments) {
      data[field.id] = imported.slice(cursor, cursor + count)
      cursor += count
    }
  }
  if (Buffer.byteLength(JSON.stringify(data)) > JSON_BYTES_MAX)
    invalid("Row values are too large")
  return data
}
function parseFieldNames(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > FIELDS_MAX ||
    new Set(value).size !== value.length
  )
    invalid("Select 1–48 unique fields")
  return value.map((name) => label(name, "Invalid field name"))
}
function parseOffset(value: unknown): number {
  if (value === undefined) return 0
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid("Expected a nonnegative row offset")
  return value
}
function parseLimit(value: unknown): number {
  if (value === undefined) return PAGE_LIMIT_MAX
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > PAGE_LIMIT_MAX
  )
    invalid("Expected a row limit between 1 and 100")
  return value
}
async function readBoundedLocalAsset(
  resolved: Extract<ResolvedEidosFileAsset, { kind: "local" }>
): Promise<Uint8Array> {
  const { identity, absolutePath } = resolved
  if (identity.size > BYTES_MAX)
    throw new PluginError("TOO_LARGE", "Attachment exceeds 16 MiB")
  const handle = await open(absolutePath, "r")
  try {
    const opened = await handle.stat()
    if (
      opened.dev !== identity.device ||
      opened.ino !== identity.inode ||
      opened.size !== identity.size ||
      opened.mtimeMs !== identity.modifiedAtMs
    )
      throw new PluginError(
        "IO_ERROR",
        "Attachment changed while it was opened."
      )
    const contents = await handle.readFile()
    const completed = await handle.stat()
    if (
      contents.length > BYTES_MAX ||
      completed.dev !== identity.device ||
      completed.ino !== identity.inode ||
      completed.size !== identity.size ||
      completed.mtimeMs !== identity.modifiedAtMs
    )
      throw new PluginError("IO_ERROR", "Attachment changed while it was read.")
    return new Uint8Array(
      contents.buffer,
      contents.byteOffset,
      contents.byteLength
    )
  } finally {
    await handle.close()
  }
}
function inlineAttachment(entry: FileEntry): {
  bytes: Uint8Array
  mimeType: string
  data: string
} | null {
  if (!entry.uri.startsWith("data:")) return null
  const marker = ";base64,"
  const markerIndex = entry.uri.indexOf(marker, 5)
  if (
    eidosFileUriClass(entry.uri) !== "data" ||
    markerIndex < 5 ||
    entry.uri.slice(5, markerIndex) !== entry.mediaType.toLowerCase()
  )
    throw new PluginError("IO_ERROR", "Invalid inline image attachment.")
  const data = entry.uri.slice(markerIndex + marker.length)
  const bytes = Buffer.from(data, "base64")
  if (
    !bytes.length ||
    bytes.length > INLINE_IMAGE_BYTES_MAX ||
    String(bytes.length) !== entry.size ||
    bytes.toString("base64") !== data
  )
    throw new PluginError("IO_ERROR", "Invalid inline image attachment.")
  return {
    bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    mimeType: detectRasterMediaType(bytes) ?? entry.mediaType,
    data,
  }
}
async function attachmentBytes(
  session: SpaceSession,
  sessionId: string,
  entry: FileEntry,
  variant: "original" | "thumbnail"
): Promise<EidosFileAttachmentData> {
  const inline = inlineAttachment(entry)
  if (inline) {
    if (variant === "original")
      return {
        name: entry.name,
        mimeType: inline.mimeType,
        size: inline.bytes.length,
        data: inline.data,
        variant,
      }
    if (!SAFE_RASTER_MEDIA_TYPES.has(inline.mimeType.toLowerCase()))
      invalid("Thumbnails require a raster image attachment")
    let bytes: Uint8Array
    try {
      bytes = await generateRasterThumbnailFromBytes(inline.bytes, 128)
    } catch {
      throw new PluginError(
        "UNSUPPORTED_API",
        "Thumbnail unavailable for this inline image; read the original attachment."
      )
    }
    if (!bytes.length || bytes.length > THUMBNAIL_BYTES_MAX)
      throw new PluginError("TOO_LARGE", "Thumbnail exceeds 128 KiB")
    const mimeType = detectRasterMediaType(bytes)
    if (!mimeType)
      throw new PluginError(
        "IO_ERROR",
        "Thumbnail is not a supported raster image."
      )
    return {
      name: entry.name,
      mimeType,
      size: bytes.length,
      data: Buffer.from(bytes).toString("base64"),
      variant,
    }
  }
  if (/^https:/iu.test(entry.uri))
    throw new PluginError(
      "UNSUPPORTED_API",
      variant === "thumbnail"
        ? "Thumbnails are unavailable for remote attachments."
        : "Remote attachment content is unavailable through eidosFiles."
    )
  if (variant === "thumbnail") {
    if (!systemFileThumbnail)
      throw new PluginError("UNSUPPORTED_API", "Thumbnails are unavailable.")
    if (!SAFE_RASTER_MEDIA_TYPES.has(entry.mediaType.toLowerCase()))
      invalid("Thumbnails require a raster image attachment")
    const provider = systemFileThumbnail
    const resolved = await session.resolveEidosFileAsset(
      sessionId,
      entry.id,
      "thumbnail",
      async (file, identity) => {
        const handle = await open(file, "r")
        try {
          const header = Buffer.alloc(64)
          const { bytesRead } = await handle.read(header, 0, header.length, 0)
          if (
            detectRasterMediaType(header.subarray(0, bytesRead)) !==
            entry.mediaType.toLowerCase()
          )
            throw new Error("Unexpected attachment type")
        } finally {
          await handle.close()
        }
        return provider(file, identity, 128)
      }
    )
    const bytes = resolved.resolved.bytes
    if (!bytes || bytes.length > THUMBNAIL_BYTES_MAX)
      throw new PluginError("TOO_LARGE", "Thumbnail exceeds 128 KiB")
    const mimeType = detectRasterMediaType(bytes)
    if (!mimeType)
      throw new PluginError(
        "IO_ERROR",
        "Thumbnail is not a supported raster image."
      )
    return {
      name: entry.name,
      mimeType,
      size: bytes.length,
      data: Buffer.from(bytes).toString("base64"),
      variant,
    }
  }
  if (Number(entry.size) > BYTES_MAX)
    throw new PluginError("TOO_LARGE", "Attachment exceeds 16 MiB")
  const resolved = await session.resolveEidosFileAsset(
    sessionId,
    entry.id,
    "preview"
  )
  const asset = resolved.resolved
  let bytes: Uint8Array | undefined = asset.bytes
  if (!bytes) {
    if (asset.kind !== "local")
      invalid("Remote attachment bytes are unavailable")
    bytes = await readBoundedLocalAsset(asset)
  }
  if (bytes.length > BYTES_MAX)
    throw new PluginError("TOO_LARGE", "Attachment exceeds 16 MiB")
  return {
    name: entry.name,
    mimeType:
      asset.kind === "local" && asset.bytesMediaType
        ? asset.bytesMediaType
        : entry.mediaType,
    size: bytes.length,
    data: Buffer.from(bytes).toString("base64"),
    variant,
  }
}

const SAFE_RASTER_MEDIA_TYPES = new Set([
  "image/avif",
  "image/bmp",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/x-icon",
])

export async function eidosFilesRequest(
  session: SpaceSession,
  permissions: EidosFilesDeclaration | undefined,
  method: string,
  params: unknown,
  authorize: Check,
  signal: AbortSignal
) {
  if (!permissions) denied("Eidos file access was not declared")
  const p = record(params)
  await authorize()
  signal.throwIfAborted()
  if (method === "eidosFiles.open") {
    if (!permissions.read) denied("Eidos file reads were not declared")
    const { relativePath, opened } = await openFile(session, p.path)
    await authorize()
    return snapshotSchema(opened, relativePath)
  }
  if (method === "eidosFiles.read") {
    if (!permissions.read) denied("Eidos file reads were not declared")
    const { relativePath, opened } = await openFile(session, p.path)
    const table = requireTable(opened, label(p.table, "Expected a table name"))
    const requested = parseFieldNames(p.fields)
    const fields =
      requested?.map((name) => requireField(table, name)) ??
      (table.fields.length <= FIELDS_MAX
        ? table.fields
        : invalid("Select up to 48 fields explicitly"))
    const offset = parseOffset(p.offset),
      limit = parseLimit(p.limit)
    const before = String(opened.snapshot.metadata.revision)
    const page = await session.callRuntime(opened.sessionId, "getPage", [
      table.table.id,
      offset,
      limit,
      {},
    ])
    const current = await session.callRuntime(
      opened.sessionId,
      "getSnapshot",
      []
    )
    if (String(current.metadata.revision) !== before)
      stale("File changed while reading. Try again.")
    await authorize()
    const rows = page.rows.map((row) => ({
      id: String(row._id),
      values: Object.fromEntries(
        fields.map((field) => [
          field.name,
          outputValue(field, row[field.tableColumnName]),
        ])
      ),
    }))
    if (Buffer.byteLength(JSON.stringify(rows)) > JSON_BYTES_MAX)
      invalid("Read fewer fields or rows")
    return {
      path: relativePath,
      fileId: opened.snapshot.metadata.fileId,
      revision: before,
      table: { id: table.table.id, name: table.table.name },
      fields: fields.map(fieldSchema),
      total: page.total,
      offset,
      limit,
      rows,
    }
  }
  if (method === "eidosFiles.readAttachment") {
    if (!permissions.read || !permissions.attachments)
      denied("Eidos attachment reads were not declared")
    const { opened } = await openFile(session, p.path)
    const table = requireTable(opened, label(p.table, "Expected a table name"))
    const field = requireField(table, label(p.field, "Expected a field name"))
    if (field.type !== "file") invalid("Expected a File field")
    const rowId = label(p.rowId, "Expected a row ID")
    const index = p.index === undefined ? 0 : p.index
    if (
      typeof index !== "number" ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= ATTACHMENTS_MAX
    )
      invalid("Invalid attachment index")
    const variant = p.variant === undefined ? "original" : p.variant
    if (variant !== "original" && variant !== "thumbnail")
      invalid("Expected original or thumbnail attachment")
    const row = await session.callRuntime(opened.sessionId, "getRow", [
      table.table.id,
      rowId,
      {},
    ])
    if (!row) invalid("Check the row ID")
    const entries = decodeEidosFileValues(row[field.tableColumnName])
    const entry = entries[index]
    if (!entry) invalid("Attachment index is unavailable")
    const result = await attachmentBytes(
      session,
      opened.sessionId,
      entry,
      variant
    )
    await authorize()
    return result
  }
  if (!permissions.write) denied("Eidos file writes were not declared")
  if (method === "eidosFiles.createTable") {
    const { relativePath, opened, expected } = await openExpected(
      session,
      p.path,
      p.expected
    )
    const name = label(p.name, "Expected a table name")
    const rawFields = p.fields === undefined ? [] : p.fields
    if (!Array.isArray(rawFields) || rawFields.length > 16)
      invalid("Provide at most 16 fields")
    const fields = rawFields.map(runtimeField)
    await authorize()
    const result = await session.callRuntime(
      opened.sessionId,
      "createTable",
      [{ name, fields }],
      undefined,
      mutationGuard(expected)
    )
    return {
      path: relativePath,
      fileId: result.metadata.fileId,
      revision: String(result.metadata.revision),
      tables: result.tables.map((table) => ({
        id: table.table.id,
        name: table.table.name,
        fields: table.fields.map(fieldSchema),
      })),
    }
  }
  if (method === "eidosFiles.addField") {
    const { relativePath, opened, expected } = await openExpected(
      session,
      p.path,
      p.expected
    )
    const table = requireTable(opened, label(p.table, "Expected a table name"))
    const field = runtimeField(p.field)
    await authorize()
    const result = await session.callRuntime(
      opened.sessionId,
      "addField",
      [table.table.id, field],
      undefined,
      mutationGuard(expected)
    )
    return {
      path: relativePath,
      fileId: result.metadata.fileId,
      revision: String(result.metadata.revision),
      tables: result.tables.map((item) => ({
        id: item.table.id,
        name: item.table.name,
        fields: item.fields.map(fieldSchema),
      })),
    }
  }
  if (method === "eidosFiles.insert") {
    const { opened, expected } = await openExpected(session, p.path, p.expected)
    const table = requireTable(opened, label(p.table, "Expected a table name"))
    await authorize()
    const result = await session.mutateEidosFileWithAssets(
      opened.sessionId,
      "insertRow",
      mutationGuard(expected),
      async (importAssets) => [
        table.table.id,
        await prepareValues(table, p.values, permissions, importAssets),
      ]
    )
    return {
      fileId: expected.fileId,
      revision: await nextRevision(session, opened.sessionId, result.revision),
      rowId: String(result.row._id),
    }
  }
  if (method === "eidosFiles.update") {
    const { opened, expected } = await openExpected(session, p.path, p.expected)
    const table = requireTable(opened, label(p.table, "Expected a table name"))
    const rowId = label(p.rowId, "Expected a row ID")
    await authorize()
    const result = await session.mutateEidosFileWithAssets(
      opened.sessionId,
      "updateRow",
      mutationGuard(expected),
      async (importAssets) => [
        table.table.id,
        rowId,
        await prepareValues(table, p.values, permissions, importAssets),
      ]
    )
    return {
      fileId: expected.fileId,
      revision: await nextRevision(session, opened.sessionId, result.revision),
      rowId: String(result.row._id),
    }
  }
  if (method === "eidosFiles.delete") {
    const { opened, expected } = await openExpected(session, p.path, p.expected)
    const table = requireTable(opened, label(p.table, "Expected a table name"))
    const rowIds = stringArray(p.rowIds, "Expected row IDs")
    if (
      !rowIds.length ||
      rowIds.length > PAGE_LIMIT_MAX ||
      new Set(rowIds).size !== rowIds.length
    )
      invalid("Select 1–100 unique row IDs")
    const ids = rowIds.map((id) => label(id, "Invalid row ID"))
    await authorize()
    const result = await session.callRuntime(
      opened.sessionId,
      "deleteRows",
      [table.table.id, ids],
      undefined,
      mutationGuard(expected)
    )
    return {
      fileId: expected.fileId,
      revision: await nextRevision(session, opened.sessionId, result.revision),
      deletedCount: result.deletedCount,
    }
  }
  invalid("Unsupported Eidos file operation")
}
