export type PluginIconDefinition =
  | string
  | { paths: string[] }
  | { src: string }
  | { file: string }

// Public type-only SDK for Eidos Plugin API 3.25.
export type PluginQuestion = { instructions: string } & (
  | { type: "choice"; criteria: Record<string, string> }
  | { type: "score"; criteria: string[] }
  | { type: "bool"; criteria: { true: string; false: string } }
)
export type PluginAnswer =
  | {
      type: "choice"
      choice: string
      probabilities: Record<string, number>
      confidence: number
    }
  | { type: "score"; score: number; confidence: number }
  | { type: "bool"; probability: number }
export interface PluginTranscribeSegment {
  /** Segment start time in seconds. */
  start: number
  /** Segment end time in seconds. */
  end: number
  text: string
}
export interface PluginTranscribeWord {
  /** Word start time in seconds. */
  start: number
  /** Word end time in seconds. */
  end: number
  text: string
}
export interface PluginTranscribeInput {
  /** Lazy file handle from fs.getFile() (zero-copy on host) or a standard Blob (up to 16 MiB). */
  audio: PluginBlob | Blob
  /** BCP-47 language tag (e.g. "zh-Hans", "en") or "auto". Omit to use the default speech model. */
  language?: string
  /** Optional domain terms or proper nouns to bias recognition (up to 32 phrases). */
  contextPhrases?: string[]
  /** Output granularity; defaults to "segments". */
  granularity?: "text" | "segments" | "words"
  /** Standard Web AbortSignal for cancelling long transcriptions. */
  signal?: AbortSignal
}
export interface PluginTranscribeResult {
  text: string
  language: string
  detectedLanguage?: { language: string; probability: number }
  durationSec: number
  segments?: PluginTranscribeSegment[]
  words?: PluginTranscribeWord[]
}
export interface PluginTranslateInput {
  /** Supported source language code (e.g. "en"). */
  source: string
  /** Supported target language code (e.g. "zh"), distinct from source. */
  target: string
  text: string
  /** Standard Web AbortSignal for cancelling while translation is pending. */
  signal?: AbortSignal
}
export interface PluginTranslateResult {
  text: string
}
export interface PluginTranslationStatusInput {
  source: string
  target: string
}
export interface PluginTranslationStatusResult {
  status: "ready" | "disabled" | "download-required"
}
export interface PluginAI {
  classify(input: {
    state: JsonObject
    questions: Record<string, PluginQuestion>
  }): Promise<{ answers: Record<string, PluginAnswer> }>
  generateImage(input: {
    prompt: string
    /** Up to 4 images, 16 MiB total, sent with separate confirmation each call. */
    references?: Array<{ mimeType: string; data: string }>
  }): Promise<{ images: Array<{ mimeType: string; data: string }> }>
  /** API 3.23. Transcribes audio locally using the host's configured speech model. */
  transcribe(input: PluginTranscribeInput): Promise<PluginTranscribeResult>
  /** API 3.25. Translates text locally using the host's configured translation models. */
  translate(input: PluginTranslateInput): Promise<PluginTranslateResult>
  /** API 3.25. Reports local translation model readiness without downloading. */
  translationStatus(
    input: PluginTranslationStatusInput
  ): Promise<PluginTranslationStatusResult>
}

export type EidosFileSimpleFieldType =
  | "text"
  | "number"
  | "integer"
  | "checkbox"
  | "date"
  | "datetime"
  | "url"
  | "select"
  | "multi-select"
  | "rating"
  | "file"
  | "relation"

export interface EidosFilesDeclaration {
  read?: true
  write?: true
  /** Read linked attachments and, when write is granted, store attachments in File fields. */
  attachments?: true
}
export interface EidosFileRevision {
  fileId: string
  revision: string
}
export interface EidosFileAttachmentInput {
  name: string
  /** Canonical base64 bytes, up to 16 MiB total per row value. */
  data: string
}
export interface EidosFileAttachmentInfo {
  id: string
  name: string
  mimeType: string
  size: number
}
export type EidosFileInputValue =
  | string
  | number
  | boolean
  | null
  | string[]
  | EidosFileAttachmentInput[]
export type EidosFileOutputValue =
  | string
  | number
  | boolean
  | null
  | string[]
  | EidosFileAttachmentInfo[]
export interface EidosFileFieldSchema {
  id: string
  name: string
  type: string
  writable: boolean
  property: JsonObject | null
}
export interface EidosFileFieldInput {
  name: string
  type: EidosFileSimpleFieldType
  property?: JsonObject | null
  nullable?: boolean
}
export interface EidosFileSchemaSnapshot {
  path: string
  fileId: string
  revision: string
  tables: Array<{
    id: string
    name: string
    fields: EidosFileFieldSchema[]
  }>
}
export interface EidosFilePage {
  path: string
  fileId: string
  revision: string
  table: { id: string; name: string }
  fields: EidosFileFieldSchema[]
  total: number
  offset: number
  limit: number
  rows: Array<{ id: string; values: Record<string, EidosFileOutputValue> }>
}
export interface EidosFileMutation {
  fileId: string
  revision: string
  rowId: string
}
export interface EidosFileDeleteResult {
  fileId: string
  revision: string
  deletedCount: number
}
export interface EidosFileAttachmentData {
  name: string
  mimeType: string
  size: number
  /** Base64 local attachment or inline-image bytes; raster thumbnails are at most 128 KiB. */
  data: string
  variant: "original" | "thumbnail"
}
/**
 * Lite Views only. The approved manifest declaration covers Space .eidos
 * files for this plugin revision. Write inputs carry the file identity and
 * revision they were read from. Attachments stay host-mediated and only local
 * managed bytes or canonical inline images are returned; remote https links
 * are not fetched.
 */
export interface EidosFiles {
  open(input: { path: string }): Promise<EidosFileSchemaSnapshot>
  read(input: {
    path: string
    table: string
    fields?: string[]
    offset?: number
    limit?: number
  }): Promise<EidosFilePage>
  createTable(input: {
    path: string
    expected: EidosFileRevision
    name: string
    fields?: EidosFileFieldInput[]
  }): Promise<EidosFileSchemaSnapshot>
  addField(input: {
    path: string
    expected: EidosFileRevision
    table: string
    field: EidosFileFieldInput
  }): Promise<EidosFileSchemaSnapshot>
  insert(input: {
    path: string
    expected: EidosFileRevision
    table: string
    values: Record<string, EidosFileInputValue>
  }): Promise<EidosFileMutation>
  update(input: {
    path: string
    expected: EidosFileRevision
    table: string
    rowId: string
    values: Record<string, EidosFileInputValue>
  }): Promise<EidosFileMutation>
  delete(input: {
    path: string
    expected: EidosFileRevision
    table: string
    rowIds: string[]
  }): Promise<EidosFileDeleteResult>
  /** Reads local managed or canonical inline image bytes. Remote https links are unavailable. */
  readAttachment(input: {
    path: string
    table: string
    rowId: string
    field: string
    index?: number
    variant?: "original" | "thumbnail"
  }): Promise<EidosFileAttachmentData>
}
export interface PluginManifest {
  apiVersion: 1
  /** Omitted for ordinary executable plugins. */
  kind?: "theme"
  id: string
  name: string
  /** Plain-text summary for plugin management; one line, at most 1024 UTF-16 code units. */
  description?: string
  version: string
  /** Local UTF-8 resources bundled by plugin-tools. Requires Plugin API 3.7.0. */
  i18n?: {
    defaultLocale: string
    messages: Record<string, string>
    readme?: Record<string, string>
  }
  /** Minimum plugin API contract (stable major.minor.patch, not the SDK npm version). */
  requires?: { pluginApi: string }
  /**
   * Plugin icon. Can be:
   * - A relative file path (e.g. "./icon.png", "icon.svg")
   * - A data URL string (e.g. "data:image/svg+xml;base64,...")
   * - An object with { paths: string[] } (monochrome SVG paths)
   * - An object with { src: string } (image/svg source or data URL)
   * - An object with { file: string } (relative file path)
   */
  icon?: PluginIconDefinition
  extension?: string
  /** Lite-only local executable, launched after native host approval. Requires API 3.8. */
  sidecar?: {
    command: string
    args?: string[]
    configurable?: boolean
    /** API 3.12: stdout JSONL record limit in UTF-8 bytes, excluding CRLF. Default 1 MiB; maximum 16 MiB. */
    maxOutputFrameBytes?: number
  }
  /** A bundled Worker-style module. Started explicitly by a View or action. */
  background?: {
    entry: string
    /** Public HTTPS/WSS access; networkOrigins optionally narrows this grant. */
    network?: true
    networkOrigins?: string[]
    /** Access to the user-selected device, optionally restricted by service. */
    bluetooth?: true | { services: BluetoothServicePermission[] }
    /** Observe successful file opens in this window and Space; no content access. */
    fileHistory?: true
    /** Start when this Space opens, after the user authorizes this package revision. */
    autoStart?: true
  }
  views?: ViewDeclaration[]
  /** Static UTF-8 templates offered by the host's New File dialog. */
  fileTemplates?: FileTemplateDeclaration[]
  actions?: ActionDeclaration[]
  formatters?: FormatterDeclaration[]
  /** Post-operation plans over the event's document; no ambient filesystem access. */
  hooks?: FileHookDeclaration[]
  /** Host default models. Requires approval in each Space. `translate` grants `translationStatus`. */
  ai?: Array<Exclude<keyof PluginAI, "translationStatus">>
  /** Structured .eidos file access and linked attachments for the approved plugin version in a Space. */
  eidosFiles?: EidosFilesDeclaration
  /** Lite exposes these contributions only in Spaces where the plugin is enabled. */
  agent?: {
    /** API 3.15. Standalone pages may observe local session activity after approval. */
    observe?: true
    /** API 3.20. A declared tool also handles database page and lifecycle events. */
    database?: { handler: string; context?: true; completed?: true }
    /** API 3.16. Opt in to tool identifiers, timing, model and token metrics. */
    metrics?: true
    /** API 3.21. Session titles may include user text. Requires metrics. */
    sessionTitles?: true
    tools?: {
      id: string
      description: string
      entry: string
      ui?: AgentToolUI
      extensions?: string[]
    }[]
    skills?: { id: string; description: string; body: string }[]
  }
  placements?: Placement[]
  settings?: Record<string, SettingDeclaration>
  browser?: {
    workers?: boolean
    network?: true
    networkOrigins?: string[]
    /** API 3.24. Lite-only page view microphone access via standard Web MediaDevices APIs. */
    microphone?: true
  }
  storage?: { maxBytes: number; atomic?: true }
  /** Explicit permission to access files in the current Space. */
  workspace?: {
    files?: boolean | { read?: boolean; write?: boolean }
    /** Allowed extended-attribute namespaces. Writes also require contribution access: write. */
    filemeta?: { namespaces: string[]; write?: boolean }
  }
  connections?: Record<
    string,
    { title: string; url: string; configurable?: boolean }
  >
  /** Standalone Eidos Lite host theme. Theme packages contain no executable contributions. */
  theme?: ThemeDeclaration
}
export interface ThemeDeclaration {
  /** Source path, replaced with validated CSS and embedded fonts when packaged. */
  stylesheet: string
}
export interface FileTemplateDeclaration {
  id: string
  title: string
  extension: string
  view: string
  content: string
}
export type ResourceSource =
  | { kind: "file"; path: string; editor?: string }
  | { kind: "eidos-view"; path: string; tableId: string; viewId: string }
export type ResourceViewInfo =
  | {
      kind: "file"
      editor: string
      name: string
      type: string
    }
  | {
      kind?: "eidos-view"
      tableId: string
      tableName: string
      viewId: string
      name: string
      type: string
    }
export interface ResourceMount extends Disposable {
  refresh(): Promise<void>
}
export interface HostResources {
  /** Paths are relative to the bound file and must remain inside the current Space. */
  listViews(path: string): Promise<ResourceViewInfo[]>
  /** The host renders a read-only surface over this rectangular element. */
  mount(element: HTMLElement, source: ResourceSource): Promise<ResourceMount>
}
export type ViewCapability =
  | "document"
  | "eidos/schema"
  | "eidos/table"
  | "eidos/config"

export interface ViewDeclaration {
  id: string
  title: string
  entry: string
  kind: "page" | "file"
  /** Required data capabilities. Eidos capabilities can be combined. */
  capabilities?: ViewCapability[]
  access?: "read" | "write"
  /** Host-rendered, per-table-view configuration stored in view.properties.plugin. */
  configuration?: ViewConfiguration
  /** Optional icon for this view. When omitted, the host may fall back to the plugin manifest icon. */
  icon?: PluginIconDefinition
}
export interface ViewConfiguration {
  type: "object"
  properties: Record<string, SettingDeclaration & { "x-field"?: true }>
}
export interface ActionDeclaration {
  id: string
  title: string
  context: "workspace" | "file" | "document" | "table"
  access?: "read" | "write"
  extensions?: string[]
  /** Optional icon for this action. When omitted, the host may fall back to the plugin manifest icon. */
  icon?: PluginIconDefinition
}
export interface FormatterDeclaration {
  id: string
  title: string
  extensions: string[]
}

export type FileHookEventType = "document.saved" | "file.renamed"
export interface FileHookDeclaration {
  id: string
  title: string
  event: FileHookEventType
  extensions: string[]
  access?: "read" | "write"
}
export interface FileHookEvent {
  type: FileHookEventType
  operationId: string
  source: "local" | "plugin" | "sync"
  path: string
  previousPath?: string
  previousText?: string
  document: { text: string; version: string }
}
export interface FileHookPlan {
  /** Replacement text for this document, checked against the event version. */
  text?: string
  /** New leaf filename in the same directory, retaining the extension. */
  name?: string
}
export interface FileHookContext {
  readonly event: FileHookEvent
  readonly signal: AbortSignal
  readonly settings: Readonly<Record<string, SettingValue>>
}
export type FileHookHandler = (
  context: FileHookContext
) => FileHookPlan | void | Promise<FileHookPlan | void>
export interface FormatterInput {
  text: string
  path: string
  signal: AbortSignal
}
export interface FormatterProvider {
  format(input: FormatterInput): { text: string } | Promise<{ text: string }>
}
export type Placement =
  | { location: "plugin/settings"; view: string }
  | { location: "navigation"; view: string }
  /** Replaces the complete Lite explorer, including its heading and toolbar. */
  | { location: "sidebar/explorer"; view: string }
  | { location: "file/open"; view: string; extensions: string[] }
  | { location: "table/view"; view: string }
  | { location: "command-palette"; action: string }
  | { location: "file/context"; action: string }
  | { location: "table/context"; action: string }
  | { location: "view/toolbar"; action: string; view: string }
  | {
      location: "keybinding"
      action: string
      key: string
      mac?: string
      linux?: string
    }

export interface Disposable {
  dispose(): void
}
export interface Lifetime {
  readonly signal: AbortSignal
  readonly subscriptions: { add<T extends Disposable>(value: T): T }
}
export interface CommonCapabilities {
  readonly ai?: PluginAI
  readonly sidecar?: PluginSidecar
  readonly background?: PluginBackground
  readonly fs?: PluginFileSystem
  readonly filemeta?: PluginFileMeta
  readonly storage?: PluginStorage
  /** @deprecated Use global fetch. Retained for existing plugins. */
  readonly network?: PluginNetwork
  readonly settings?: Pick<PluginSettings, "get">
  readonly connections?: PluginConnections
  readonly ui: HostUI
}

export type BackgroundMessage =
  | null
  | boolean
  | number
  | string
  | BackgroundMessage[]
  | { [key: string]: BackgroundMessage }
export type SidecarEvent =
  | { type: "message"; data: BackgroundMessage }
  | { type: "stderr"; text: string }
  | { type: "exit"; code: number | null; signal: string | null }
  | { type: "error"; message: string }
export interface SidecarStatus {
  available: boolean
  running: boolean
  command: string
  /** Actual running or pending launch, if any. */
  launch?: SidecarLaunch
}
export interface SidecarLaunch {
  /** Executable name or absolute path; never a shell expression. */
  command: string
  args: string[]
}
export interface PluginSidecar {
  /** Discovery only: never executes or installs a program. */
  status(): Promise<SidecarStatus>
  /** Overrides require sidecar.configurable and renewed exact-launch approval. */
  start(launch?: SidecarLaunch): Promise<void>
  /** Resolves after the owned process exits, so a new launch can follow safely. */
  stop(): Promise<void>
  /** One JSON record on stdin. stdout is strict LF-delimited JSON. */
  send(data: BackgroundMessage): Promise<void>
  /** Subscribing never starts a process. View disposal only unsubscribes. */
  onEvent(listener: (event: SidecarEvent) => void): Promise<Disposable>
}
export interface PluginBackground {
  /** Checks the current run without starting it or requesting permission. */
  isRunning(): Promise<boolean>
  /** Opens the host picker. Confirmation starts a fresh background with this device's grant. */
  requestDevice(): Promise<{ id: string; name?: string }>
  start(): Promise<void>
  stop(): Promise<void>
  postMessage(message: BackgroundMessage): Promise<void>
  /** Background replies with { requestId, data } to { requestId, data }. */
  request(message: BackgroundMessage): Promise<BackgroundMessage>
  onMessage(listener: (message: BackgroundMessage) => void): Promise<Disposable>
}
export interface BluetoothServicePermission {
  uuid: string
  read?: boolean
  write?: boolean
  notify?: boolean
}
/** A successful workbench file open, not a filesystem read or View remount. */
export interface FileOpenedEvent {
  readonly id: string
  readonly path: string
  readonly timestamp: number
}
/** Host events available to a background in its current window and Space. */
export interface PluginEventMap {
  "file.opened": FileOpenedEvent
}
export interface PluginEvents {
  /** Live events only. Requires the event's declared and approved permission. */
  on<K extends keyof PluginEventMap>(
    type: K,
    listener: (event: PluginEventMap[K]) => void
  ): Disposable
}
/** Lite injects this as globalThis.ctx in a background module. */
export interface BackgroundHost {
  readonly spaceId: string
  /** Unique for this background run; useful for independent persistence keys. */
  readonly instanceId: string
  readonly events: PluginEvents
  /** Same device-local, plugin-private store used by Views and actions. */
  readonly storage?: PluginStorage
}
export interface CommonContext extends Lifetime {
  readonly i18n: PluginI18n
  readonly capabilities: CommonCapabilities
}
export interface PluginI18n {
  readonly locale: string
  t(key: string, values?: Record<string, string | number>): string
  onDidChangeLocale(listener: (event: { locale: string }) => void): Disposable
}
export interface FileStat {
  readonly path: string
  readonly name: string
  readonly extension: string
  readonly size: number
  readonly isDirectory: boolean
  readonly modifiedAtMs?: number
}

export interface FileListOptions {
  extensions?: string[]
  /** Defaults to true for compatibility with existing file indexes. */
  recursive?: boolean
  /** Defaults to false. Use with recursive: false for directory trees. */
  includeDirectories?: boolean
}

export interface PluginFileMeta {
  /** Complete JSON object in a declared namespace; missing attributes return {}. */
  read(path: string, namespace: string): Promise<FileMetaValues>
  /** Preserves other keys; null is a value, remove explicitly deletes keys. */
  patch(
    path: string,
    namespace: string,
    patch: FileMetaPatch
  ): Promise<FileMetaValues>
}

/** Lazy read-only binary slice aligned with WHATWG Blob. */
export interface PluginBlob {
  readonly size: number
  readonly type: string
  slice(start?: number, end?: number, contentType?: string): PluginBlob
  stream(): ReadableStream<Uint8Array>
  /** Reads the slice into memory (up to 16 MiB). Use stream() for larger files. */
  bytes(): Promise<Uint8Array>
  /** Reads the slice into an ArrayBuffer (up to 16 MiB). Use stream() for larger files. */
  arrayBuffer(): Promise<ArrayBuffer>
  /** Decodes the slice as UTF-8 text (up to 16 MiB). */
  text(): Promise<string>
}
/** Lazy read-only file handle aligned with WHATWG File. */
export interface PluginFile extends PluginBlob {
  readonly name: string
  readonly lastModified: number
}
/** Atomic writable stream aligned with W3C FileSystemWritableFileStream. */
export interface PluginWritableFileStream extends WritableStream<
  Uint8Array | ArrayBuffer | ArrayBufferView | Blob | string
> {
  write(
    data: Uint8Array | ArrayBuffer | ArrayBufferView | Blob | string
  ): Promise<void>
  close(): Promise<void>
  abort(reason?: unknown): Promise<void>
}
export interface PluginFileSystem {
  /** Reads the text content of a file in the Space (up to 2 MiB). */
  readText(path: string): Promise<string>
  /** Writes text to a file in the Space, creating parent directories if needed. */
  writeText(path: string, content: string): Promise<void>
  /** Reads the binary content of a file in the Space (up to 16 MiB). */
  readBinary(path: string): Promise<Uint8Array>
  /** Writes binary data to a file in the Space (up to 16 MiB). */
  writeBinary(path: string, content: Uint8Array): Promise<void>
  /** API 3.23. Returns a lazy File handle supporting stream() and slice() for large files. */
  getFile(path: string): Promise<PluginFile>
  /** API 3.23. Opens an atomic writable stream; writes to a temporary file and commits on close(). */
  createWritable(
    path: string,
    options?: { keepExistingData?: boolean }
  ): Promise<PluginWritableFileStream>
  /** Deletes a file in the Space. */
  delete(path: string): Promise<void>
  /** Renames or moves a regular file within the Space; rejects existing targets with ALREADY_EXISTS. */
  rename(oldPath: string, newPath: string): Promise<void>
  /**
   * Lists files under a Space folder.
   * In a file-backed view without workspace permission, defaults to companion files in the current directory.
   */
  list(folder?: string, options?: FileListOptions): Promise<FileStat[]>
  /** Returns metadata for a file, or null if the file does not exist. */
  stat(path: string): Promise<FileStat | null>
  /**
   * Returns a streaming URL (eidos-space-media:) for a file.
   * In a media or file-backed view, path is optional and defaults to the current file.
   */
  getUrl(path?: string): Promise<string>
  /** Watches a folder or file for changes. */
  watch(pathOrFolder: string, listener: () => void): Promise<Disposable>
}

export type FileMetaValue =
  | null
  | string
  | number
  | boolean
  | FileMetaValue[]
  | { [key: string]: FileMetaValue }
export type FileMetaValues = Record<string, FileMetaValue>
export interface FileMetaPatch {
  set?: FileMetaValues
  remove?: string[]
}
export interface ExplorerState {
  rootDirectory: string | null
  activePath: string | null
  sort: {
    by: "name" | "modified" | "type"
    direction: "ascending" | "descending"
  }
}
export interface ExplorerContext {
  /** Display metadata only; file authority is checked by the host independently. */
  read(): ExplorerState
  watch(listener: (state: ExplorerState) => void): Disposable
}

export interface FileMetadata {
  readonly path: string
  readonly name: string
  readonly baseName: string
  readonly extension: string
  readonly mimeType?: string
  readonly size: number
}

/** @deprecated Use global fetch. Retained for existing plugins. */
export interface PluginNetwork {
  /** @deprecated Use fetch with a Range header for byte ranges. Check response.status before reading the body. */
  read(request: {
    url: string
    range?: { offset: number; length: number }
  }): Promise<{ data: Uint8Array; status: number; etag?: string }>
}
/** Device-local, plugin-private binary objects. Survives view and app restarts. */
export interface PluginStorage {
  list(prefix?: string): Promise<Array<{ key: string; size: number }>>
  read(key: string): Promise<Uint8Array | null>
  write(key: string, value: Uint8Array): Promise<void>
  delete(key: string): Promise<void>
  /** API 3.11, storage.atomic: true. Snapshot and opaque current-bytes token. */
  readVersioned?(key: string): Promise<StorageSnapshot>
  /** Atomically compare the current token and replace bytes. Conflicts do not write. */
  compareAndWrite?(
    key: string,
    expectedVersion: string | null,
    data: Uint8Array
  ): Promise<StorageWriteResult>
}
export interface StorageSnapshot {
  data: Uint8Array | null
  /** Null means absent; an empty object has a non-null token. Tokens survive restarts. */
  version: string | null
}
export interface StorageWriteResult {
  applied: boolean
  version: string | null
}

/** Display identity only. IDs and paths are never authority for operations. */
export interface FileRef extends Partial<FileMetadata> {
  readonly id: string
}
export type ViewBinding =
  | { kind: "page"; route: string; result?: AgentViewResult }
  | {
      kind: "file"
      file: FileRef
      location?: { kind: "eidos-table"; tableId: string; viewId: string }
    }

/** API 3.17. The invoking tool's own JSON output, never its input. */
export interface AgentViewResult {
  /** API 3.18. Request a host preview. Resolving does not mean accepted or sent. */
  proposeDraft?(text: string): Promise<void>
  tool: string
  value: unknown
  /** Present only for approved activity observers. */
  sessionId?: string
}
export interface AgentToolUI {
  /** Let this result view propose a follow-up for the originating chat. */
  draft?: true
  /** Optional navigation page ID in this package. */
  view?: string
  title: string
  status?: string
  fields: { key: string; label: string }[]
}
export interface AgentStep {
  /** Metrics only. Host receipt time (Unix ms) and elapsed ms for completed live events. */
  timestamp?: number
  duration?: number
  toolName?: string
  /** Model of the main turn. */
  model?: string
  /** Unique within this session timeline. */
  seq: number
  /** Local activity ID, shared between start and finish. */
  call: number
  /** Zero for the main agent, otherwise the parent subagent call. */
  worker: number
  kind: "turn" | "subagent" | "read" | "search" | "write" | "run" | "tool"
  /** Present for recognized web tools. Older hosts omit this hint. */
  web?: true
  status: "running" | "done" | "failed" | "interrupted"
}
/** API 3.19. Reported usage of one completed main-session model request. */
export interface AgentRequestUsage {
  /** USD reported by the provider or estimated from Pi pricing. Absent when unpriced. */
  costUsd?: number
  costSource?: "provider" | "catalog"
  truncated?: boolean
  index: number
  trigger: "first" | "follow" | "tool" | "other"
  model?: string
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  durationMs?: number
  /** Approximate time to first nonempty text, reasoning or tool argument delta, live worker only. */
  ttftMs?: number
  /** Request start in Unix milliseconds. */
  startedAt?: number
}
export interface AgentSessionActivity {
  title?: string
  /** Currently selected main chat. */
  selected?: boolean
  /** In-flight model request, with approximate output tokens. */
  pending?: { startedAt: number; sampledAt: number; output: number }
  /** Last 128 measured requests on this branch. Only available with agent.metrics. */
  requests?: AgentRequestUsage[]
  /** Current branch, all measured main-chat requests. USD covers priced requests only. Requires agent.metrics. */
  cost?: { usd: number; measured: number; priced: number; reported: number }
  id: string
  channel: number
  running: boolean
  steps: AgentStep[]
  context?: {
    tokens: number | null
    contextWindow: number
    compacting: boolean
  }
  /** Session totals sampled at ready, not a per-step charge. */
  usage?: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    total: number
  }
}

export interface AgentDatabaseGrant {
  path: string
  fileId: string
  hash: string
  context: boolean
  completed: boolean
}
export interface AgentDatabase {
  status(): Promise<AgentDatabaseGrant | null>
  connect(options: {
    path: string
    create: boolean
    context: boolean
    completed: boolean
  }): Promise<AgentDatabaseGrant | null>
  disconnect(): Promise<void>
  request(input: string): Promise<unknown>
}
export interface ViewCapabilities extends CommonCapabilities {
  readonly eidosFiles?: EidosFiles
  /** API 3.22. Standalone Eidos file views can propose their own skill in side chat. Never sends. */
  readonly askAgent?: (skillId: string, context: string) => Promise<void>
  readonly agentDatabase?: AgentDatabase
  /** API 3.15. Initial snapshot and subsequent updates for sessions open in this window. */
  readonly agent?: {
    onActivity(
      listener: (sessions: AgentSessionActivity[]) => void
    ): Promise<Disposable>
  }
  /** Present only when mounted at sidebar/explorer. */
  readonly explorer?: ExplorerContext
  readonly document?: TextDocument
  readonly eidos?: EidosCapabilities
}

export interface ViewContext extends CommonContext {
  readonly presentation?: { mode: "standalone" | "embedded" }
  readonly binding: ViewBinding
  readonly capabilities: ViewCapabilities
}
export type TextFileViewContext = ViewContext & {
  readonly binding: Extract<ViewBinding, { kind: "file" }>
  readonly capabilities: ViewCapabilities & { readonly document: TextDocument }
}
export type TableFileViewContext = ViewContext & {
  readonly binding: Extract<ViewBinding, { kind: "file" }>
  readonly capabilities: ViewCapabilities & {
    readonly eidos: EidosCapabilities & { readonly table: EidosTable }
  }
}
export type ActionBinding =
  | { kind: "workspace" }
  | { kind: "file"; file: FileRef }
export interface ActionContext extends CommonContext {
  readonly binding: ActionBinding
  readonly capabilities: CommonCapabilities & {
    readonly document?: TextDocument
    readonly settings: PluginSettings
  }
}
export interface ExtensionContext extends Lifetime {
  readonly i18n: PluginI18n
  readonly capabilities: {
    readonly hooks: {
      register(id: string, handler: FileHookHandler): Disposable
    }
    readonly formatters: {
      register(id: string, provider: FormatterProvider): Disposable
    }
    readonly actions: {
      registerTableProvider(
        id: string,
        provider: TableActionProvider
      ): Disposable
      register(
        id: string,
        handler: (ctx: ActionContext) => void | Promise<void>
      ): Disposable
    }
  }
}
export interface TableActionItem {
  id: string
  title: string
  /** Optional monochrome 24×24 SVG paths; no external resources. */
  icon?: { paths: string[] }
  targets: Array<"row" | "selection" | "view">
}
export interface TableActionRecord {
  id: string
  values: Record<string, LogicalValue>
  readToken: string
}
export interface TableActionContext {
  readonly i18n: PluginI18n
  readonly signal: AbortSignal
  readonly capabilities: TableActionCapabilities
}
export interface TableActionCapabilities {
  readonly ai?: PluginAI
  readonly eidos: {
    readonly table: Pick<EidosTable, "tableId" | "viewId" | "readContext">
    readonly config: Pick<EidosConfig, "read">
  }
  readonly target: {
    count: number
    readRows(options: {
      offset: number
      limit: number
      fields: string[]
    }): Promise<TableActionRecord[]>
    update(input: {
      readToken: string
      values: Record<string, LogicalValue>
    }): Promise<void>
  }
  readonly connections: {
    request(input: {
      connection: string
      body: JsonObject
    }): Promise<JsonObject>
  }
  readonly task: {
    /** Validates output samples and establishes the fields this run may update. */
    declareOutputs(
      rows: Array<{ readToken: string; values: Record<string, LogicalValue> }>
    ): Promise<void>
    report(progress: { completed: number; message?: string }): Promise<void>
  }
}
export interface TableActionProvider {
  getItems(context: {
    readonly i18n: PluginI18n
    readonly signal: AbortSignal
    readonly capabilities: Pick<TableActionCapabilities, "eidos">
  }): Promise<TableActionItem[]> | TableActionItem[]
  run(context: TableActionContext, itemId: string): Promise<void>
}
export type Mount = (
  ctx: ViewContext,
  root: HTMLElement
) => void | Disposable | Promise<void | Disposable>
export type Activate = (
  ctx: ExtensionContext
) => void | Disposable | Promise<void | Disposable>

export interface PluginPackage {
  format: 1 | 2 | 3
  manifest: PluginManifest
  modules: Record<string, string> // entry key -> self-contained ESM JavaScript
  resources?: Record<string, string> // declared localization paths -> UTF-8 content
}

export interface TextSnapshot {
  text: string
  version: string
  encoding: "utf-8" | "utf-16le" | "utf-16be"
  bom: boolean
  dirty: boolean
  conflicted: boolean
}
export interface TextDocument {
  read(): Promise<TextSnapshot>
  observe(
    listener: (state: TextSnapshot) => void,
    onError?: ObserverErrorHandler
  ): Promise<{
    snapshot: TextSnapshot
    subscription: Disposable
  }>
  edit(change: {
    text: string
    expectedVersion: string
    label?: string
    group?: string
  }): Promise<{ status: "applied" | "stale"; snapshot: TextSnapshot }>
  save(): Promise<{ status: "saved" | "conflict"; snapshot: TextSnapshot }>
  undo(): Promise<TextSnapshot>
  redo(): Promise<TextSnapshot>
}

import type {
  LogicalValue,
  JsonObject,
  EidosFileFieldInfo,
  EidosFileRowPage,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
export interface EidosTable {
  readonly tableId: string
  readonly viewId: string
  readContext(): Promise<EidosTableSnapshot>
  readRows(options: {
    offset: number
    limit: number
  }): Promise<EidosFileRowPage>
  aggregate(options: TableAggregateOptions): Promise<TableAggregateResult>
  /** Replaces the saved view's plugin configuration. Merge retained keys before setting. */
  setViewConfig(config: Record<string, unknown>): Promise<void>
  openRecord(rowId: string): Promise<void>
  /** Invalidation notifications only; readContext/readRows supply current values. */
  watch(listener: () => void): Disposable
}
export interface EidosConfigSnapshot {
  value: JsonObject | null
  version: string
}
export interface EidosTableSnapshot {
  fields: EidosFileFieldInfo[]
  view: EidosFileViewInfo
}

/** Capabilities for the current Eidos file and optional table location. */
export interface EidosCapabilities {
  readonly schema?: EidosSchema
  readonly table?: EidosTable
  readonly config?: EidosConfig
}
export interface EidosSchema {
  listTables(): Promise<Array<{ id: string; name: string }>>
  readTable(tableId: string): Promise<{ fields: EidosFileFieldInfo[] }>
}
/** Config is scoped to this plugin; a table binding restricts tableId to that table. */
export interface EidosConfig {
  read(tableId: string): Promise<EidosConfigSnapshot>
  write(
    tableId: string,
    input: { value: JsonObject | null; expectedVersion: string }
  ): Promise<EidosConfigSnapshot>
  /** Invalidation hint; may include unrelated changes. Read again for current values. */
  watch(tableId: string, listener: () => void): Disposable
}
export interface PluginConnections {
  isConfigured(connection: string): Promise<boolean>
  request(input: { connection: string; body: JsonObject }): Promise<JsonObject>
}

export type TableAggregateMetric = "count" | "sum" | "average" | "min" | "max"

export type TableAggregateDateInterval = "exact" | "day" | "month" | "year"

export interface TableAggregateOptions {
  groupBy?: {
    fieldId: string
    dateInterval?: TableAggregateDateInterval
  }
  metric: {
    fieldId?: string
    op: TableAggregateMetric
  }
  sort?: "label" | "value-desc" | "value-asc"
}

export interface TableAggregateItem {
  key: unknown
  label: string
  value: number
}

export interface TableAggregateResult {
  items: TableAggregateItem[]
  totalRecords: number
}

export type SettingValue = boolean | string | number
export type SettingDeclaration = { title: string; description?: string } & (
  | { type: "boolean"; default: boolean }
  | { type: "string"; default: string; enum?: string[] }
  | { type: "number"; default: number; minimum?: number; maximum?: number }
)
export interface PluginSettings {
  get(key: string): Promise<SettingValue>
  set(key: string, value: SettingValue): Promise<void>
  reset(key: string): Promise<void>
}
export interface FileExportRequest {
  /** Suggested base filename, without a directory or path. */
  name: string
  mimeType: string
  /** Generated file content, up to 16 MiB. Does not grant filesystem access. */
  data: Uint8Array
}
export type FileExportResult = {
  /** Browsers can confirm dispatch only, not whether the user saved the file. */
  status: "saved" | "download-started" | "cancelled"
}
export type OpenFileTarget = "main" | "sidebar"
export interface OpenFileOptions {
  /** Defaults to the main editor. Check openFileTargets before requesting a sidebar. */
  target?: OpenFileTarget
}
export interface HostUI {
  /** Optional Lite composition capability; requires workspace.files read access. */
  resources?: HostResources
  notify(message: string): Promise<void>
  /** Optional host-mediated export: Lite save dialog or Serve browser download. */
  exportFile?(request: FileExportRequest): Promise<FileExportResult>
  /** Locations supported by this host and contribution. Older hosts may omit this. */
  readonly openFileTargets?: readonly OpenFileTarget[]
  /** Opens an existing file in the host editor or viewer. */
  openFile?(relativePath: string, options?: OpenFileOptions): Promise<void>
  navigate?(viewId: string, route?: string): Promise<void>
}

export type ObserverErrorHandler = (error: {
  code: string
  message: string
}) => void
