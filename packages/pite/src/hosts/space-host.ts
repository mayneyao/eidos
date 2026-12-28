import type { EidosSchemaImpact } from "../protocol/approvals"
import type { FileMetaPatch, FileMetaValues } from "@eidos.space/plugin-sdk"
import type {
  AgentChange,
  AgentQuery,
  ChangeSet,
  ImageRecordTarget,
  MediaRef,
  PiFieldDiff,
  PluginTool,
  SkillChange,
  SkillInfo,
  SpaceGrep,
  SpaceGrepHit,
  SpaceInventory,
  SpaceOrganizeInput,
  SpaceOrganizeResult,
} from "../protocol/schema"

export interface SpaceInfo {
  spaceId: string
  name: string
  readOnly: boolean
  hasLocalHistory: boolean
  /** Whether the host can read/write native file metadata in the fixed `space.eidos.meta` namespace. */
  xmeta?: boolean
  /** Whether the host supports local offline audio transcription via TinyASR. */
  asr?: boolean
}

export interface SpaceTranscribeInput {
  path: string
  language?: string
  includeTimestamps?: boolean
  contextPhrases?: string[]
}

export interface SpaceTranscribeSegment {
  start: number
  end: number
  text: string
}

export interface SpaceTranscribeResult {
  path: string
  language: string
  detectedLanguage?: { language: string; probability: number }
  durationSec: number
  text: string
  segments?: SpaceTranscribeSegment[]
  modelPack: string
}

export interface XmetaField {
  name: string
  /** Storage key (`vtabStorageKey ?? physicalName ?? tableColumnName`). */
  key: string
  type: string
  /** Whether the field itself is editable; session write permission is checked separately. */
  writable: boolean
  options?: string[]
  max?: number
  nullable?: boolean
}

export interface XmetaSchema {
  configured: boolean
  fields: XmetaField[]
}

export interface SelectedRecordRef {
  path: string
  table: string
  tableId: string
  rowIds: string[]
}

export interface EidosReadPrecondition {
  path: string
  fileId: string
  tableId: string
  revision: string
  rows?: string[]
  completeSelection?: boolean
}

export interface EidosQueryResult {
  table: string
  tables: string[]
  schema: unknown
  total: number
  columns: string[]
  rows: { rowId: string; values: unknown[] }[]
  preview?: {
    dependencies: string[]
    samples: { rowId: string; value: unknown }[]
  }
  nextOffset: number | null
  readPrecondition: EidosReadPrecondition
}

export interface LossyConversionDetails {
  path: string
  table: string
  field: string
  from: string
  to: string
  impact: EidosSchemaImpact
}

export interface EidosMutateReceipt {
  saved: boolean
  preview?: boolean
  path: string
  action: string
  table?: string
  tableId?: string
  revision?: string
  inserted?: number
  updated?: number
  total?: number
  tables?: string[]
  views?: string[]
  fields?: string[]
  changeId?: string
  fieldDiff?: PiFieldDiff
  details?: Record<string, unknown>
}

export interface PluginToolCallContext {
  toolName: string
  path?: string
  input?: string
  writeAllowed: boolean
  threadId: string
}

export interface SpaceHost {
  getInfo(spaceId: string): Promise<SpaceInfo>
  listInventory(spaceId: string): Promise<SpaceInventory>
  grepText(
    spaceId: string,
    query: SpaceGrep
  ): Promise<{ hits: SpaceGrepHit[]; stopped: boolean }>
  readText(
    spaceId: string,
    path: string
  ): Promise<{ content: string; revision: string; truncated: boolean }>
  readMedia(spaceId: string, path: string): Promise<MediaRef>
  createText(
    spaceId: string,
    path: string,
    content: string
  ): Promise<{ saved: true; changeId?: string; revision?: string }>
  saveText(
    spaceId: string,
    path: string,
    content: string,
    expectedRevision: string,
    dirtyPaths?: readonly string[]
  ): Promise<{ saved: true; revision: string; changeId?: string }>
  organize(
    spaceId: string,
    req: SpaceOrganizeInput
  ): Promise<SpaceOrganizeResult>
  queryEidos(
    spaceId: string,
    query: AgentQuery,
    options?: {
      selectionRefs?: SelectedRecordRef[]
      canEdit?: boolean
    }
  ): Promise<EidosQueryResult>
  mutateEidos(
    spaceId: string,
    change: AgentChange,
    precondition: EidosReadPrecondition | null,
    options?: {
      idempotencyKey?: string
      onLossyConfirm?: (details: LossyConversionDetails) => Promise<boolean>
    }
  ): Promise<EidosMutateReceipt>
  saveGeneratedImage(
    spaceId: string,
    media: MediaRef,
    target?: ImageRecordTarget
  ): Promise<{ path: string }>
  getChangeSet(spaceId: string, changeId: string): Promise<ChangeSet | null>
  undoChangeSet(spaceId: string, changeId: string): Promise<ChangeSet | null>
  listSkills?(spaceId: string): Promise<SkillInfo[]>
  saveSkill?(spaceId: string, change: SkillChange): Promise<SkillInfo[]>
  readFileMeta?(spaceId: string, path: string): Promise<FileMetaValues>
  patchFileMeta?(
    spaceId: string,
    path: string,
    patch: FileMetaPatch
  ): Promise<FileMetaValues>
  getFileMetaSchema?(spaceId: string): Promise<XmetaSchema>
  getPluginCatalog?(
    spaceId: string
  ): Promise<{ tools: PluginTool[]; skills: SkillInfo[] }>
  invokePluginTool?(
    spaceId: string,
    ctx: PluginToolCallContext
  ): Promise<string>
  runPluginLifecycle?(
    spaceId: string,
    event: "context" | "completed",
    payload: Record<string, unknown>
  ): Promise<string>
  transcribeAudio?(
    spaceId: string,
    req: SpaceTranscribeInput
  ): Promise<SpaceTranscribeResult>
}
