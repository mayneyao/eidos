import { Type, type Static } from "typebox"
import type { AgentSessionActivity, AgentToolUI } from "@eidos.space/plugin-sdk"

export const PITE_PROTOCOL_VERSION = "0.1"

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

export type SpaceAccessMode = "none" | "read" | "write" | "full"
export type ApprovalPolicy = "on-request" | "auto-workspace" | "never"

export interface ThreadPermissions {
  space: SpaceAccessMode
  approvalPolicy: ApprovalPolicy
}

export type MediaRef =
  | {
      kind: "blob"
      blobId: string
      mimeType: string
      bytes: number
      sha256: string
      width?: number
      height?: number
      name?: string
    }
  | {
      kind: "path"
      path: string
      mimeType?: string
      name?: string
    }

export interface SpaceBinding {
  spaceId: string
  name?: string
  readOnly?: boolean
  historyEnabled?: boolean
}

export interface SpaceReference {
  kind: "space"
  path: string
  folder?: boolean
  table?: string
  tableId?: string
  rowIds?: string[]
  quote?: string
  comment?: string
}

export interface ChatQuoteReference {
  kind: "quote"
  chatQuote: string
  skillContext?: true
  web?: { url: string; title: string }
  comment?: string
  source?: { threadId: string; itemId: string }
}

export type ContextReference = SpaceReference | ChatQuoteReference

export interface ThreadUsageSummary {
  tokens: number | null
  contextWindow: number
  automatic: boolean
  compacting?: boolean
  pending?: AgentSessionActivity["pending"] | null
  requests?: AgentSessionActivity["requests"]
  cost?: AgentSessionActivity["cost"]
  totals?: AgentSessionActivity["usage"]
}

export interface ModelCapability {
  contextWindow?: number
  levels?: PiThinking[]
  image: boolean
  reasoning: boolean
}

export interface Thread {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  archived?: boolean
  space?: SpaceBinding
  permissions: ThreadPermissions
  model?: string
  thinking?: PiThinking
  activeSkill?: string
}

export type TurnStatus = "running" | "completed" | "interrupted" | "failed"

export interface Turn {
  id: string
  threadId: string
  status: TurnStatus
  model?: string
  startedAt: number
  completedAt?: number
  durationMs?: number
  error?: string
}

export type ItemStatus = "running" | "done" | "failed" | "interrupted"

export interface ToolResultCard {
  result?: { hash: string; view: string; tool: string; json: string }
  title: string
  plugin: string
  fields: { label: string; value: string }[]
}

export interface PluginDraft {
  id: string
  revision: number
  name: string
  source: string
  kind?: "page" | "file" | "theme"
  extensions?: string[]
  document?: boolean
  ai?: ("generateImage" | "classify")[]
  eidosFiles?: {
    read?: true
    write?: true
    attachments?: true
  }
}

export type Item =
  | {
      id: string
      turnId: string
      type: "userMessage"
      text: string
      references?: ContextReference[]
      media?: MediaRef[]
      skill?: string
    }
  | {
      id: string
      turnId: string
      type: "assistantMessage"
      text: string
      status: ItemStatus
    }
  | {
      id: string
      turnId: string
      type: "spaceToolCall"
      tool: string
      action: string
      target: string
      filePath?: string
      tableId?: string
      changeId?: string
      preview?: boolean
      total?: number
      changedPaths?: string[]
      card?: ToolResultCard
      status: ItemStatus
      error?: string
    }
  | {
      id: string
      turnId: string
      type: "commandExecution"
      scope: "space"
      commandPreview: string
      cwdLabel?: string
      exitCode?: number | null
      status: ItemStatus
      error?: string
    }
  | {
      id: string
      turnId: string
      type: "imageGeneration"
      promptSummary: string
      images: MediaRef[]
      savedPaths?: string[]
      status: ItemStatus
      error?: string
    }
  | {
      id: string
      turnId: string
      type: "pluginBuild"
      phase: "writing" | "editing" | "compiling" | "built" | "failed"
      file: string
      name?: string
      chars?: number
      preview?: string
      diagnostic?: string
      revision?: number
      draft?: Omit<PluginDraft, "source">
      status: ItemStatus
    }
  | {
      id: string
      turnId: string
      type: "delegation"
      targetThreadId?: string
      answer?: string
      steps?: { name: string; target: string; status: ItemStatus }[]
      status: ItemStatus
      error?: string
    }
  | {
      id: string
      turnId: string
      type: "contextCompaction"
      status: ItemStatus
    }

export type ItemDelta =
  | {
      threadId: string
      turnId: string
      itemId: string
      kind: "text"
      delta: string
    }
  | {
      threadId: string
      turnId: string
      itemId: string
      kind: "commandOutput"
      stream: "stdout" | "stderr"
      delta: string
    }
  | {
      threadId: string
      turnId: string
      itemId: string
      kind: "pluginPreview"
      phase: "writing" | "editing" | "compiling"
      chars: number
      preview?: string
    }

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

export interface SpaceGrepHit {
  relativePath: string
  line: number
  snippet: string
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

export interface PiRowEdit {
  id: string
  inserted: boolean
  cells: { id: string; name: string; before?: string; after: string }[]
}

export interface ChangeSet {
  id?: string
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

export interface SpaceOrganizeInput {
  action: "move" | "copy" | "rename" | "mkdir" | "trash"
  paths: string[]
  folder: string
}

export interface SpaceOrganizeResult {
  moves: { source: string; relativePath: string }[]
  remaining: string[]
  copied?: string[]
  trashed?: string[]
  folder?: string
  failedAt?: string
}

export interface ImageRecordTarget {
  sessionId: string
  tableId: string
  fieldId: string
  rowId: string
  revision: string
  fileId: string
}

export interface SkillInfo {
  plugin?: string
  spaceId?: string
  name: string
  description: string
  enabled: boolean
  source?: string
  folder?: string
  linked?: boolean
  shared?: boolean
  invalid?: boolean
}

export type SkillChange = { spaceId?: string } & (
  | { type: "save"; source: string; original?: string; previous?: string }
  | { type: "toggle"; name: string; enabled: boolean }
  | { type: "remove"; name: string; previous?: string }
)

export interface PluginTool {
  databaseHandler?: boolean
  ui?: AgentToolUI
  name: string
  plugin: string
  hash: string
  id: string
  description: string
  extensions?: string[]
}

export interface TurnSkills {
  contextData?: string
  pluginTools?: PluginTool[]
  shared?: boolean
  delegated?: boolean
  enabled: string[]
  body?: string
  folder?: string
}

export type ExtensionAction =
  | { type: "install"; spec: string }
  | { type: "update" | "uninstall"; name: string }
  | { type: "reload" }
  | { type: "developer"; enabled: boolean }
  | { type: "open-folder" }
  | { type: "toggle"; name: string; enabled: boolean }

export interface ExtensionCapabilities {
  tools: string[]
  commands: string[]
}

export interface ExtensionInfo {
  capabilities?: ExtensionCapabilities
  npm?: { name: string; version: string }
  name: string
  enabled: boolean
  unavailable: boolean
}

export interface ExtensionList {
  directory: string
  items: ExtensionInfo[]
  developerMode: boolean
}

export interface ProviderOption {
  id: string
  name: string
  apiKey: boolean
  login?: "browser" | "device"
}

export interface DevicePrompt {
  provider: string
  host: string
  verificationUri: string
  code: string
}

export type ProviderAction =
  | { type: "list" | "refresh" | "open-device" | "cancel" }
  | {
      type: "context"
      provider: string
      model: string
      tokens: number | null
      output?: number | null
      qwenThinking?: boolean
    }
  | { type: "image-model" | "classifier-model"; model: string | null }
  | { type: "login"; provider: string }
  | { type: "save"; provider: string; key: string }
  | { type: "custom"; baseUrl: string; model?: string; key: string }
  | { type: "verify"; provider: string }
  | { type: "test"; provider: string; model: string }
  | {
      type: "discover" | "remove" | "ignore" | "restore"
      provider: string
    }

export interface ProviderSummary {
  id: string
  name: string
  count: number
  models: string[]
  lastChat?: { model: string; at: number }
  local: boolean
  ignored?: boolean
  environment?: string
  source: "pite" | "lite" | "pi" | "config"
  baseUrl?: string
  model?: string
  contexts?: {
    id: string
    automatic: number
    override?: number
    automaticOutput?: number
    output?: number
    qwenThinking?: boolean
  }[]
}

export interface ProviderResult {
  providers: ProviderSummary[]
  catalog?: ProviderOption[]
  imageModels?: string[]
  defaultImageModel?: string
  classifierModels?: string[]
  defaultClassifierModel?: string
  latencyMs?: number
  probe?:
    | "reachable"
    | "unsupported"
    | "auth"
    | "denied"
    | "missing"
    | "limited"
    | "server"
    | "timeout"
    | "network"
    | "rejected"
  error?:
    | "discovery"
    | "invalid"
    | "login"
    | "test"
    | "storage"
    | "busy"
    | "cancelled"
}

export type HostCapabilityName = "space" | "approval" | "auth" | "pluginBuild"

export interface InitializeParams {
  protocolVersion: string
  clientInfo: { name: string; version: string }
  hostCapabilities?: HostCapabilityName[]
  blobMode?: "local-path" | "blob-id"
}

export interface InitializeResult {
  protocolVersion: string
  serverInfo: { name: string; version: string }
  homeDir: string
  blobDir: string
  models: string[]
  capabilities: Record<string, ModelCapability>
  imageConfigured: boolean
}

// ---- Eidos structured tool TypeBox schemas (ported from shared/agent/pi-eidos.ts) ----

const fieldName = Type.String({ minLength: 1, maxLength: 256 })
const eidosTarget = {
  path: Type.String({ minLength: 1, maxLength: 2048 }),
  table: Type.Optional(fieldName),
}
const scalarValue = Type.Union([
  Type.String(),
  Type.Number(),
  Type.Boolean(),
  Type.Null(),
])
const queryConditions = {
  filters: Type.Optional(
    Type.Array(
      Type.Object({
        field: fieldName,
        operator: Type.Union([
          Type.Literal("equals"),
          Type.Literal("not-equals"),
          Type.Literal("contains"),
          Type.Literal("not-contains"),
          Type.Literal("starts-with"),
          Type.Literal("ends-with"),
          Type.Literal("greater-than"),
          Type.Literal("greater-than-or-equal"),
          Type.Literal("less-than"),
          Type.Literal("less-than-or-equal"),
          Type.Literal("is-empty"),
          Type.Literal("is-not-empty"),
          Type.Literal("is-any-of"),
          Type.Literal("is-none-of"),
          Type.Literal("is-all-of"),
          Type.Literal("is-between"),
        ]),
        value: Type.Optional(
          Type.Union([scalarValue, Type.Array(scalarValue)])
        ),
      }),
      { maxItems: 32 }
    )
  ),
  conjunction: Type.Optional(
    Type.Union([Type.Literal("and"), Type.Literal("or")])
  ),
  sorts: Type.Optional(
    Type.Array(
      Type.Object({
        field: fieldName,
        direction: Type.Union([Type.Literal("asc"), Type.Literal("desc")]),
      }),
      { maxItems: 16 }
    )
  ),
  columns: Type.Optional(Type.Array(fieldName, { minItems: 1, maxItems: 150 })),
}
const formulaSchema = Type.String({
  minLength: 1,
  maxLength: 8192,
  description:
    'Eidos expression. Double-quote exact field names even in arithmetic, e.g. "Price" * "Quantity". Single-quote string literals.',
})
const displayTypeSchema = Type.Union([
  Type.Literal("text"),
  Type.Literal("number"),
  Type.Literal("integer"),
  Type.Literal("checkbox"),
  Type.Literal("date"),
  Type.Literal("datetime"),
  Type.Literal("url"),
])

export const queryParameters = Type.Object({
  selection: Type.Optional(Type.Boolean()),
  rowIds: Type.Optional(Type.Array(fieldName, { minItems: 1, maxItems: 100 })),
  path: eidosTarget.path,
  table: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Optional exact table name. Omit on discovery when only the file path is known.",
    })
  ),
  previewFormula: Type.Optional(
    Type.Object({
      formula: formulaSchema,
      displayType: Type.Optional(displayTypeSchema),
    })
  ),
  ...queryConditions,
  view: Type.Optional(fieldName),
  search: Type.Optional(Type.String()),
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
})

export const viewParameters = Type.Object({
  ...eidosTarget,
  ...queryConditions,
  action: Type.Union([
    Type.Literal("create"),
    Type.Literal("update"),
    Type.Literal("duplicate"),
  ]),
  view: Type.Optional(fieldName),
  name: Type.Optional(fieldName),
  layout: Type.Optional(
    Type.Union([
      Type.Literal("grid"),
      Type.Literal("gallery"),
      Type.Literal("kanban"),
      Type.Literal("calendar"),
    ])
  ),
  groupField: Type.Optional(fieldName),
  dateField: Type.Optional(fieldName),
})

const storedTypeSchema = Type.Union([
  Type.Literal("text"),
  Type.Literal("number"),
  Type.Literal("integer"),
  Type.Literal("date"),
  Type.Literal("datetime"),
  Type.Literal("checkbox"),
  Type.Literal("url"),
  Type.Literal("select"),
  Type.Literal("multi-select"),
  Type.Literal("rating"),
])

export const optionColors = [
  "default",
  "gray",
  "brown",
  "pink",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
] as const

const coloredOption = Type.Object({
  name: fieldName,
  color: Type.Enum(optionColors),
})

const fieldSpec = Type.Union([
  Type.Object({
    name: fieldName,
    type: storedTypeSchema,
    options: Type.Optional(
      Type.Array(Type.Union([fieldName, coloredOption]), { maxItems: 100 })
    ),
  }),
  Type.Object({
    name: fieldName,
    type: Type.Literal("formula"),
    formula: formulaSchema,
    displayType: Type.Optional(displayTypeSchema),
  }),
])

export const schemaParameters = Type.Object({
  ...eidosTarget,
  action: Type.Union([
    Type.Literal("create_file"),
    Type.Literal("create_table"),
    Type.Literal("rename_table"),
    Type.Literal("add_field"),
    Type.Literal("rename_field"),
    Type.Literal("update_formula"),
    Type.Literal("convert_field"),
    Type.Literal("set_option_colors"),
  ]),
  name: Type.Optional(fieldName),
  field: Type.Optional(fieldName),
  targetType: Type.Optional(storedTypeSchema),
  options: Type.Optional(Type.Array(coloredOption, { minItems: 1 })),
  preview: Type.Optional(Type.Boolean()),
  formula: Type.Optional(formulaSchema),
  displayType: Type.Optional(displayTypeSchema),
  fields: Type.Optional(
    Type.Array(fieldSpec, {
      minItems: 1,
      maxItems: 64,
      description:
        "Schema definitions for create_table or add_field only. For row data use content.",
    })
  ),
})

const rowActions = Type.Union([
  Type.Literal("insert_row"),
  Type.Literal("update_row"),
  Type.Literal("insert_rows"),
  Type.Literal("update_rows"),
])

const rowParameters = Type.Object({
  ...eidosTarget,
  action: rowActions,
  selection: Type.Optional(Type.Boolean()),
  preview: Type.Optional(Type.Boolean()),
  rowId: Type.Optional(fieldName),
  rowIds: Type.Optional(
    Type.Array(fieldName, { minItems: 1, maxItems: 100, uniqueItems: true })
  ),
  content: Type.String({
    minLength: 2,
    maxLength: 64000,
    description:
      'Required for row actions. JSON text, e.g. update_rows with rowIds uses content = {"Status":"Done"} for all of them.',
  }),
})

export const mutationParameters = Type.Object({
  ...schemaParameters.properties,
  ...viewParameters.properties,
  ...rowParameters.properties,
  action: Type.Union([
    schemaParameters.properties.action,
    viewParameters.properties.action,
    rowActions,
  ]),
  content: Type.Optional(rowParameters.properties.content),
})

export type AgentQuery = Static<typeof queryParameters>
export type AgentView = Static<typeof viewParameters>
export type AgentSchema = Static<typeof schemaParameters>
export type AgentRowChange = Static<typeof rowParameters>
export type AgentChange = AgentView | AgentSchema | AgentRowChange

export function isRowChange(change: AgentChange): change is AgentRowChange {
  return rowActions.anyOf.some((option) => option.const === change.action)
}

export function isPluginDraft(value: unknown): value is PluginDraft {
  const d = value as Partial<PluginDraft> | null
  return (
    !!d &&
    typeof d.id === "string" &&
    /^local\.studio[a-f0-9]{16}$/.test(d.id) &&
    Number.isSafeInteger(d.revision) &&
    Number(d.revision) > 0 &&
    Number(d.revision) < 100000 &&
    typeof d.name === "string" &&
    !!d.name.trim() &&
    d.name.length <= 64 &&
    !/[\x00-\x1f]/.test(d.name) &&
    typeof d.source === "string" &&
    !!d.source.trim() &&
    d.source.length <= 96000 &&
    (d.eidosFiles === undefined ||
      (!!d.eidosFiles &&
        typeof d.eidosFiles === "object" &&
        !Array.isArray(d.eidosFiles) &&
        Object.keys(d.eidosFiles).every((key) =>
          ["read", "write", "attachments"].includes(key)
        ) &&
        ["read", "write", "attachments"].every((key) => {
          const v = (d.eidosFiles as Record<string, unknown>)[key]
          return v === undefined || v === true
        }) &&
        (d.eidosFiles.read === true ||
          d.eidosFiles.write === true ||
          d.eidosFiles.attachments === true) &&
        (!d.eidosFiles.write || d.eidosFiles.read === true) &&
        (!d.eidosFiles.attachments || d.eidosFiles.read === true))) &&
    (d.ai === undefined ||
      (d.kind === "page" &&
        Array.isArray(d.ai) &&
        d.ai.length > 0 &&
        d.ai.length <= 2 &&
        new Set(d.ai).size === d.ai.length &&
        d.ai.every((op) => op === "generateImage" || op === "classify"))) &&
    (d.kind === "file"
      ? (d.document === undefined || typeof d.document === "boolean") &&
        Array.isArray(d.extensions) &&
        d.extensions.length > 0 &&
        new Set(d.extensions).size === d.extensions.length &&
        d.extensions.every(
          (ext) =>
            typeof ext === "string" &&
            /^\.[a-z0-9]{1,16}$/.test(ext) &&
            ext !== ".eidos"
        )
      : (d.kind === undefined || d.kind === "page" || d.kind === "theme") &&
        d.extensions === undefined &&
        d.document === undefined)
  )
}
