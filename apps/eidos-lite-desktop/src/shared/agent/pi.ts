import type {
  AgentSessionActivity,
  FileMetaValues,
} from "@eidos.space/plugin-sdk"
import type { XmetaField, XmetaSchema } from "@eidos.space/pite/client"
import type { AgentQuery } from "./pi-eidos"
import type { PluginDraft } from "./agent-plugin"
import { canonicalSkill } from "./agent-skills"
export const skillCommand =
  /^\/(?:skill:)?((?:(?:pite|lite|space|plugin:[a-z0-9.-]+):)?[a-z0-9]+(?:-[a-z0-9]+)*)(?:\s+|$)/
export interface PiPluginRequest {
  type: "plugin-tool"
  id: number
  name: string
  path?: string
  input?: string
}
export function pluginActive(text: string, current?: string) {
  return (
    !/^\/chat(?:\s|$)/.test(text) &&
    canonicalSkill(skillCommand.exec(text)?.[1] ?? current ?? "") ===
      "pite:plugin"
  )
}
export interface PiBuildRequest {
  type: "build-plugin"
  id: number
  draft: PluginDraft
}
export type SpaceAccess = "read" | "write" | "full"
export interface SpaceInventory {
  space: string
  files: string[]
  directories: string[]
}
export interface SpaceGrep {
  pattern: string
  path?: string
  glob?: string
  literal?: boolean
  ignoreCase?: boolean
  limit?: number
}
export const agentImageLimit = 5 * 1024 * 1024
export const isAgentImage = (path: string) =>
  /\.(png|jpe?g|webp|gif)$/i.test(path)
export interface PiImage {
  type: "image"
  mimeType: string
  data: string
}
export const maxChatImages = 4
export const chatImageTypes = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]
export function validChatImages(images: unknown): images is PiImage[] {
  return validImages(images, agentImageLimit)
}
export function validGeneratedImages(images: unknown): images is PiImage[] {
  return validImages(images, 16 * 1024 * 1024) && images.length > 0
}
function validImages(images: unknown, limit: number): images is PiImage[] {
  if (!Array.isArray(images) || images.length > maxChatImages) return false
  let size = 0
  return images.every((image) => {
    if (
      image?.type !== "image" ||
      !chatImageTypes.includes(image.mimeType) ||
      typeof image.data !== "string" ||
      !image.data ||
      image.data.length % 4
    )
      return false
    const data: string = image.data
    size +=
      (data.length / 4) * 3 -
      (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0)
    return size <= limit && /^[a-zA-Z0-9+/]+={0,2}$/.test(data)
  })
}
export interface PiWriteRequest {
  type: "space-write"
  id: number
  path: string
  operation: "create" | "replace" | "save"
  content: string
  before?: string
}
export interface PiOrganizeRequest {
  action?: "move" | "copy" | "rename" | "mkdir" | "trash"
  type: "space-organize"
  id: number
  paths: string[]
  folder: string
}
export interface PiSpaceRequest {
  inspectionOnly?: boolean
  inventory?: boolean
  grep?: SpaceGrep
  offset?: number
  images?: boolean
  options?: AgentQuery
  type: "space-read"
  id: number
  path?: string
  query?: string
  table?: string
}
export interface PiSpaceResponse {
  type: "space-result"
  id: number
  result: string
}
export interface PiXmetaQueryRequest {
  type: "xmeta-query"
  id: number
  path?: string
  inspectionOnly?: boolean
}
export interface PiXmetaMutateRequest {
  type: "xmeta-mutate"
  id: number
  path: string
  set?: FileMetaValues
  remove?: string[]
}
export type PiXmetaRequest = PiXmetaQueryRequest | PiXmetaMutateRequest
export interface PiTranscribeRequest {
  type: "space-transcribe"
  id: number
  path: string
  language?: string
  includeTimestamps?: boolean
  contextPhrases?: string[]
}
export interface PiXmetaResult {
  path: string
  values: FileMetaValues
}
export type PiXmetaField = XmetaField
// Schema-only results carry configured/fields; file results add path/values.
export type PiXmetaQueryResult = XmetaSchema & Partial<PiXmetaResult>
export type PiFileResult =
  | { image: PiImage }
  | {
      space: string
      paths: string[]
      metadata: { size: number; modifiedAtMs: number }[]
      total: number
      nextOffset: number | null
    }
  | {
      attachment: PiAttachment
      tables?: string[]
      schema?: unknown
      preview?: {
        dependencies: string[]
        samples: { rowId: string; value: unknown }[]
      }
      nextOffset?: number | null
    }
export interface PiAttachment {
  tableName?: string
  kind?: "text" | "table" | "metadata" | "image"
  name: string
  content: string
}
export const thinkingLevels = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const
export type PiThinking = (typeof thinkingLevels)[number]
export type PiRowEdit = {
  id: string
  inserted: boolean
  cells: { id: string; name: string; before?: string; after: string }[]
}
export type PiChangeHistory = {
  type: "change-history"
  entries: [string, PiChangeSet][]
}
export interface PiFieldState {
  type: string
  options: { name: string; color: string }[]
}
export interface PiFieldDiff {
  kind: "field"
  id: string
  name: string
  before: PiFieldState
  after: PiFieldState
  baseRevision: string
  revision: string
}
export interface PiChangeSet {
  previousChangeId?: string
  diff?:
    | PiFieldDiff
    | { kind: "text"; before: string; after: string }
    | { kind: "rows"; rows: PiRowEdit[] }
    | { kind: "patch"; patch: string }
  samples?: string[]
  path: string
  tableId?: string
  table?: string
  fields?: string[]
  rowIds?: string[]
  status: "available" | "undone" | "recorded" | "preview"
}
export const webTools = new Set([
  "web_search",
  "source_check",
  "fetch_content",
  "get_search_content",
  "web_enable",
])
export interface PiSaveImageRequest {
  type: "save-image"
  id: number
  image: PiImage
}
export interface PiActivity {
  referencePaths?: string[]
  referencesLoaded?: number
  generated?: { entryId: string; count: number; paths: string[] }
  pluginStatus?: string
  card?: {
    result?: { hash: string; view: string; tool: string; json: string }
    title: string
    plugin: string
    fields: { label: string; value: string }[]
  }
  pluginRevision?: number
  domains?: string[]
  webCount?: number
  changeId?: string
  preview?: boolean
  tableId?: string
  changedPaths?: string[]
  steps?: PiActivity[]
  total?: number
  filePath?: string
  answer?: string
  sessionId?: string
  entryId?: string
  id: string
  name: string
  target: string
  scope?: string
  action: string
  status: "running" | "done" | "failed" | "interrupted"
}
type Routed = { channel?: number }
export type SessionRequest = {
  notify?: boolean
  type: "session-request"
  id: number
  target?: string
  message: string
}
export type Assignment = {
  token: string
  target?: string
  from: string
  message: string
}
export function sessionLink(title: string, id: string, entry?: string) {
  return (
    "@[" +
    title.replace(/[\[\]\r\n]/g, " ").slice(0, 64) +
    "](session:" +
    id +
    (entry ? "/" + entry : "") +
    ")"
  )
}
export const mentionsChannel = Number.MAX_SAFE_INTEGER - 1
export function sessionTitle(text: string) {
  const clean = text
    .replace(/^@\[Session\]\(session:[\w-]+\)\n/, "")
    .replace(/@\[([^\]\n]*)\]\(session:[\w-]+(?:\/[\w-]+)?\)/g, "@$1")
  return clean.split("\n")[0].slice(0, 100)
}
export type PiCommand = Routed &
  (
    | {
        type: "session-image"
        sessionId: string
        entryId: string
        index: number
      }
    | {
        type: "steer"
        id: string
        text: string
        images?: PiImage[]
        attachment?: PiAttachment
      }
    | { type: "drafts"; paths: string[] }
    | { type: "accept"; token: string }
    | { type: "decline"; token: string }
    | { type: "start"; archived?: string[] }
    | { type: "history"; query?: string }
    | { type: "delete-archived"; ids: string[] }
    | { type: "refresh" | "stop" | "dispose" }
    | { type: "open"; id: string | null }
    | {
        type: "send"
        editEntryId?: string
        parentSessionId?: string
        sessionId?: string
        thinking?: PiThinking
        model: string
        text: string
        images?: PiImage[]
        attachment?: PiAttachment
        access?: SpaceAccess
        fullSessionId?: string
        dirtyPaths?: string[]
      }
  )
export interface PiMessage {
  skillBefore?: string
  /** Model serving this user turn, including its provider. */
  turnModel?: string
  fromSession?: string
  /** Local previews while the active turn has no saved entry ID yet. */
  previewImages?: PiImage[]
  entryId?: string
  activity?: PiActivity
  durationMs?: number
  role: "user" | "assistant"
  text: string
  imageCount?: number
  attachment?: string
}
export interface PiUsage {
  pending?: AgentSessionActivity["pending"] | null
  requests?: AgentSessionActivity["requests"]
  cost?: AgentSessionActivity["cost"]
  totals?: AgentSessionActivity["usage"]
  tokens: number | null
  contextWindow: number
  automatic: boolean
  compacting?: boolean
}
export interface PiModelCapabilities {
  contextWindow?: number
  levels?: PiThinking[]
  image: boolean
  reasoning: boolean
}
export type PiHistory = { id: string; title: string; modified?: number }[]
export interface PiChatMatch {
  sessionId: string
  entryId: string
  role: PiMessage["role"]
  snippet: string
}
// Keep disk searches off the channels that execute turns.
export const chatSearchChannel = Number.MAX_SAFE_INTEGER
export interface ToolProgress {
  phase: "writing" | "editing" | "compiling" | "failed" | "built"
  file: string
  name?: string
  chars?: number
  preview?: string
  diagnostic?: string
}
export type PiEvent = Routed &
  (
    | {
        type: "session-image"
        sessionId: string
        entryId: string
        index: number
        image?: PiImage
        blobId?: string
        blobUrl?: string
      }
    | { type: "assignment"; assignment: Assignment }
    | { type: "assignment-end"; token: string }
    | {
        type: "history"
        history: PiHistory
        failed?: boolean
        query?: string
        matches?: PiChatMatch[]
      }
    | {
        type: "ready"
        truncated?: boolean
        access?: SpaceAccess
        usage?: PiUsage
        skill?: string
        artifact?: PluginDraft
        models: string[]
        capabilities?: Record<string, PiModelCapabilities>
        imageConfigured?: boolean
        model?: string
        history: PiHistory
        id: string | null
        messages: PiMessage[]
      }
    | { type: "turn-model"; model: string }
    | { type: "usage"; usage: PiUsage }
    | { type: "extension-reload"; error?: string }
    | { type: "delta"; text: string }
    | {
        type: "steered"
        imageCount?: number
        id: string
        text: string
        attachment?: string
      }
    | { type: "steer-deferred"; id: string }
    | { type: "tool-progress"; progress?: ToolProgress }
    | { type: "tool"; activity: PiActivity }
    | { type: "reading"; path?: string; space?: boolean }
    | { type: "error"; message: string; exited?: boolean }
    | { type: "stopped"; beforeStart?: boolean }
    | { type: "archive-result"; deleted: string[]; failed: boolean }
  )
export function validPiCommand(value: PiCommand): boolean {
  if (
    !value ||
    typeof value !== "object" ||
    (value.channel !== undefined &&
      (!Number.isSafeInteger(value.channel) || value.channel < 0)) ||
    "cwd" in value ||
    "storage" in value
  )
    return false
  switch (value.type) {
    case "session-image":
      return (
        typeof value.sessionId === "string" &&
        typeof value.entryId === "string" &&
        !!value.sessionId &&
        !!value.entryId &&
        Number.isSafeInteger(value.index) &&
        value.index >= 0
      )
    case "accept":
    case "decline":
      return typeof value.token === "string" && value.token.length === 36
    case "delete-archived":
      return (
        Array.isArray(value.ids) &&
        value.ids.length > 0 &&
        value.ids.every(
          (id) => typeof id === "string" && id.length > 0 && id.length <= 128
        ) &&
        new Set(value.ids).size === value.ids.length
      )
    case "drafts":
      return (
        Array.isArray(value.paths) &&
        value.paths.every((p) => typeof p === "string")
      )
    case "start":
      return (
        value.archived === undefined ||
        (Array.isArray(value.archived) &&
          value.archived.every((id) => typeof id === "string"))
      )
    case "history":
      return (
        value.query === undefined ||
        (typeof value.query === "string" &&
          value.query.length > 0 &&
          value.query.length <= 512)
      )
    case "stop":
    case "refresh":
    case "dispose":
      return true
    case "open":
      return value.id === null || typeof value.id === "string"
    case "steer":
      return (
        typeof value.id === "string" &&
        value.id.length > 0 &&
        value.id.length <= 128 &&
        typeof value.text === "string" &&
        !value.text.trimStart().startsWith("/") &&
        validPiCommand({
          type: "send",
          model: "",
          text: value.text,
          images: value.images,
          attachment: value.attachment,
        })
      )
    case "send": {
      const a = value.attachment
      return (
        (value.editEntryId === undefined ||
          (typeof value.editEntryId === "string" &&
            /^[\w-]{1,128}$/.test(value.editEntryId) &&
            !!value.sessionId &&
            !value.images)) &&
        (value.parentSessionId === undefined ||
          (typeof value.parentSessionId === "string" &&
            /^[\w-]{1,128}$/.test(value.parentSessionId))) &&
        (value.sessionId === undefined ||
          (typeof value.sessionId === "string" && !!value.sessionId)) &&
        typeof value.text === "string" &&
        (value.images === undefined || validChatImages(value.images)) &&
        (!!value.text.trim() || !!value.images?.length) &&
        value.text.length <= 16000 &&
        !("generateImage" in value) &&
        typeof value.model === "string" &&
        (value.thinking === undefined ||
          thinkingLevels.includes(value.thinking)) &&
        (value.access === undefined ||
          value.access === "read" ||
          value.access === "write" ||
          (value.access === "full" &&
            typeof value.fullSessionId === "string" &&
            !!value.fullSessionId)) &&
        (value.dirtyPaths === undefined ||
          (Array.isArray(value.dirtyPaths) &&
            value.dirtyPaths.every((p) => typeof p === "string"))) &&
        (!a ||
          (typeof a.content === "string" &&
            a.content.length <= 128000 &&
            typeof a.name === "string" &&
            a.name.length <= 4000))
      )
    }
    default:
      return false
  }
}
