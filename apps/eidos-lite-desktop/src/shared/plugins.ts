import type { AgentDatabaseGrant } from "@eidos.space/plugin-sdk"
import type {
  PluginManifest,
  PluginRequest,
  PluginResponse,
  PluginEvent,
  TextChange,
} from "@eidos.space/plugin-runtime/rpc"
import type {
  SettingValue,
  ExplorerState,
  ViewConfiguration,
} from "@eidos.space/plugin-sdk"
import type { OpenEidosFileResult, SpacePathMutationResult } from "./contracts"
import type {
  PluginLanguageData,
  PluginReadme,
} from "@eidos.space/plugin-runtime/i18n"
import { viewResource } from "@eidos.space/plugin-runtime/view"

/** Ephemeral result binding. Never persist this with workspace pins. */
export interface PluginResult {
  hash: string
  tool: string
  json: string
  sessionId?: string
  inline: boolean
}
export function canAssociateEditor(extension: string): boolean {
  return /^\.[a-z0-9]{1,16}$/.test(extension) && extension !== ".eidos"
}

export function* fileOpenViews(manifest: PluginManifest, extension?: string) {
  for (const placement of manifest.placements ?? []) {
    if (placement.location !== "file/open") continue
    const view = manifest.views?.find(({ id }) => id === placement.view)
    if (!view) continue
    const resource = viewResource(view)
    for (const declared of placement.extensions) {
      const ext = declared.toLowerCase()
      if (extension !== undefined && ext !== extension) continue
      if (
        resource === "file" ||
        resource === (ext === ".eidos" ? "eidos" : "document")
      )
        yield { extension: ext, view }
    }
  }
}

export interface BluetoothPickerState {
  id: string
  pluginName: string
  pluginId: string
  services: string[]
  allServices?: boolean
  networkOrigins: string[]
  scanning: boolean
  scanned: boolean
  devices: { id: string; name: string | null }[]
  error?: string
}
export interface PluginBinding {
  hash: string
  enabled: boolean
}
export interface SpaceFileEditorSetting {
  extension: string
  override: string | null
  deviceEditor: string | null
  editors: { key: string; label: string }[]
}
export interface SpaceFileEditorSettings {
  contextId: string
  spaceName: string
  focusExtension?: string
  extensions: SpaceFileEditorSetting[]
}
export interface PluginSpaceConfig {
  plugins: Record<
    string,
    {
      enabled: boolean
      backgroundApproval?: string
      agentApproval?: string
      microphoneApproval?: string
      database?: AgentDatabaseGrant
      sidecarApproval?: { hash: string; identity: string }
    }
  >
  associations: Record<string, string>
  formatters?: Record<string, string>
  explorer?: string
}
export interface PluginListing {
  plugins: {
    manifest: PluginManifest
    sourceManifest?: PluginManifest
    hash: string
    enabled: boolean
    developmentPath?: string
    unavailable?: boolean
    localization?: PluginLanguageData
  }[]
  space: PluginSpaceConfig | null
  associations?: Record<string, string>
  activeThemeId?: string | null
}
export interface MarketplaceScreenshot {
  path: string
  alt: string
}
export interface MarketplacePlugin {
  localization?: PluginLanguageData & {
    name: string
    description?: string
  }
  kind?: "theme"
  id: string
  name: string
  description: string
  repo: string
  version: string
  tag: string
  asset: string
  sha256: string
  preview: boolean
  compatibility: string
  icon?: PluginManifest["icon"]
  screenshots?: MarketplaceScreenshot[]
}
export interface PluginMarketplace {
  plugins: MarketplacePlugin[]
  cached: boolean
  fetchedAt: string
}
export interface PluginEditorChoice {
  key: string
  label: string
  pluginName: string
  icon?: PluginManifest["icon"] | null
}
export interface PluginOpenResult {
  instance: {
    ticket: string
    url: string
    editor: PluginEditorChoice
    microphone?: true
  } | null
  warning?: string
}
export interface PluginRpcResult {
  /** Trusted workbench payload; never forwarded to a plugin guest. */
  resource?: PluginResourceChange
  draftPath?: string
  navigation?: { key: string; route: string; reuse?: boolean }
  agentDraft?: {
    spaceId: string
    sessionId: string
    text: string
    sideSkill?: true
  }
  notification?: string
  openFile?: string
  openFileInSidebar?: string
  response: PluginResponse
  draft?: TextChange | null
}
export type PluginResourceContent =
  | { kind: "file-view"; path: string; plugin: PluginOpenResult }
  | { kind: "text"; text: string; path: string }
  | { kind: "image"; url: string; path: string }
  | {
      kind: "eidos-view"
      opened: OpenEidosFileResult
      tableId: string
      viewId: string
      plugin: PluginOpenResult | null
      configuration?: ViewConfiguration
    }
export interface PluginResourceRect {
  occlusions?: Array<{ x: number; y: number; width: number; height: number }>
  interactive?: boolean
  x: number
  y: number
  width: number
  height: number
  clipTop: number
  clipRight: number
  clipBottom: number
  clipLeft: number
}
export type PluginResourceChange =
  | { kind: "mount"; id: string; content: PluginResourceContent }
  | { kind: "layout"; id: string; rect: PluginResourceRect }
  | { kind: "dispose"; id: string }
export interface PluginInstallProgress {
  id: string
  phase: "downloading" | "installing"
  loaded?: number
  total?: number
  percent?: number
}
export interface PluginPackagePreview {
  token: string
  filename: string
  hash: string
  manifest: PluginManifest
  localization?: PluginLanguageData
  githubRepository?: string
}
export interface PluginInstallIntent {
  id: string
  sequence: number
  package?: PluginPackagePreview
}
export type PluginInstallStatus =
  | "queued"
  | "downloading"
  | "installing"
  | "installed"
  | "cancelled"
  | "failed"
export interface PluginInstallTask {
  id: string
  spaceId?: string
  packageToken?: string
  status: PluginInstallStatus
  percent: number
  error?: string
}
export function isPluginInstallActive(task?: PluginInstallTask): boolean {
  return (
    task !== undefined &&
    ["queued", "downloading", "installing"].includes(task.status)
  )
}
export interface PluginApi {
  onBluetoothPicker(
    listener: (state: BluetoothPickerState | null) => void
  ): () => void
  bluetoothPickerAction(
    id: string,
    action: "scan" | "cancel" | "select",
    deviceId?: string
  ): Promise<void>
  createPluginFile(
    key: string,
    parent: string | null,
    name: string
  ): Promise<SpacePathMutationResult>
  pluginSettings(id: string): Promise<Record<string, SettingValue>>
  setPluginSetting(
    id: string,
    key: string,
    value: SettingValue | null
  ): Promise<void>
  pluginMarketplace(refresh?: boolean): Promise<PluginMarketplace>
  pluginReadme(
    id: string,
    locale?: string,
    packageToken?: string
  ): Promise<PluginReadme | string | null>
  installMarketplacePlugin(id: string): Promise<boolean>
  previewGitHubPlugin(url: string): Promise<boolean>
  cancelGitHubPluginPreview(): Promise<void>
  onPluginInstallProgress(
    listener: (progress: PluginInstallProgress) => void
  ): () => void
  onPluginInstallIntent(listener: () => void): () => void
  getPluginInstallIntent(): Promise<PluginInstallIntent | null>
  acknowledgePluginInstallIntent(sequence: number): Promise<void>
  installPreparedPlugin(token: string): Promise<boolean>
  getPluginPackagePreviews(): Promise<PluginPackagePreview[]>
  getPluginInstallTasks(): Promise<Record<string, PluginInstallTask>>
  onPluginInstallTasks(
    listener: (tasks: Record<string, PluginInstallTask>) => void
  ): () => void
  openPluginTable(
    key: string,
    tableId: string,
    viewId: string
  ): Promise<PluginOpenResult>
  setFormatterContext(path: string | null, version: string): Promise<void>
  setDefaultFormatter(
    extension: string,
    formatter: string | null
  ): Promise<void>
  invokePluginFormatter(
    ticket: string,
    formatter: string,
    path: string,
    draft?: TextChange,
    contextVersion?: string
  ): Promise<{ draft?: TextChange | null; changed?: boolean }>
  setPluginShortcuts(bindings: string[]): Promise<string[]>
  onPluginShortcut(listener: (binding: string) => void): () => void
  openPluginPage(
    key: string,
    route?: string,
    result?: PluginResult
  ): Promise<PluginOpenResult>
  openPluginExplorer(
    key: string,
    state: ExplorerState
  ): Promise<PluginOpenResult>
  setPluginExplorer(key: string | null): Promise<void>
  openPluginExtension(
    id: string,
    table?: { tableId: string; viewId: string }
  ): Promise<PluginOpenResult>
  pluginConnection(
    ticket: string,
    connection: string,
    operation: "status" | "save" | "configure" | "request" | "cancel",
    value?: unknown,
    invocation?: string
  ): Promise<unknown>
  invokePluginAction(
    ticket: string,
    action: string,
    relativePath?: string,
    draft?: TextChange
  ): Promise<{ draft?: TextChange | null }>
  onPluginEvent(
    listener: (event: { ticket: string; event: PluginEvent }) => void
  ): () => void
  onPluginOpenFileInSidebar(
    listener: (spaceId: string, relativePath: string) => void
  ): () => void
  listPlugins(): Promise<PluginListing>
  installPlugin(development?: boolean): Promise<boolean>
  installDroppedPlugin(file: File): Promise<boolean>
  uninstallPlugin(id: string): Promise<boolean>
  setPluginEnabled(id: string, enabled: boolean): Promise<void>
  selectPluginTheme(id: string | null): Promise<void>
  setPluginDefault(extension: string, editor: string | null): Promise<void>
  openSpaceFileEditorSettings(extension: string): Promise<void>
  getSpaceFileEditorSettings(): Promise<SpaceFileEditorSettings | null>
  setSpaceFileEditorDefault(
    contextId: string,
    extension: string,
    editor: string | null
  ): Promise<void>
  resetSpacePluginEditorDefaults(
    spaceId: string,
    pluginId: string
  ): Promise<void>
  pluginEditors(relativePath: string): Promise<PluginEditorChoice[]>
  openPluginEditor(
    relativePath: string,
    explicit?: string,
    draft?: TextChange
  ): Promise<PluginOpenResult>
  pluginRequest(
    ticket: string,
    request: PluginRequest
  ): Promise<PluginRpcResult>
  closePluginEditor(ticket: string): Promise<void>
  revokePluginMicrophone(ticket: string): Promise<void>
  reportFileOpened(spaceId: string, path: string): Promise<void>
}
export const PLUGIN_CHANNELS = {
  fileOpened: "eidos-lite:plugins-file-opened",
  bluetoothPicker: "eidos-lite:bluetooth-picker",
  bluetoothPickerAction: "eidos-lite:bluetooth-picker-action",
  createFile: "eidos-lite:plugins-create-file",
  settings: "eidos-lite:plugins-settings",
  setSetting: "eidos-lite:plugins-set-setting",
  connection: "eidos-lite:plugins-connection",
  marketplace: "eidos-lite:plugins-marketplace",
  readme: "eidos-lite:plugins-readme",
  table: "eidos-lite:plugins-table",
  formatterContext: "eidos-lite:plugins-formatter-context",
  formatter: "eidos-lite:plugins-formatter",
  defaultFormatter: "eidos-lite:plugins-default-formatter",
  shortcuts: "eidos-lite:plugins-shortcuts",
  shortcut: "eidos-lite:plugins-shortcut",
  page: "eidos-lite:plugins-page",
  explorer: "eidos-lite:plugins-explorer",
  selectExplorer: "eidos-lite:plugins-select-explorer",
  extension: "eidos-lite:plugins-extension",
  invoke: "eidos-lite:plugins-invoke",
  event: "eidos-lite:plugins-event",
  list: "eidos-lite:plugins-list",
  install: "eidos-lite:plugins-install",
  installProgress: "eidos-lite:plugins-install-progress",
  installIntent: "eidos-lite:plugins-install-intent",
  getInstallIntent: "eidos-lite:plugins-get-install-intent",
  acknowledgeInstallIntent: "eidos-lite:plugins-acknowledge-install-intent",
  installPrepared: "eidos-lite:plugins-install-prepared",
  previewPackage: "eidos-lite:plugins-preview-package",
  previewGitHubPackage: "eidos-lite:plugins-preview-github-package",
  cancelGitHubPackagePreview:
    "eidos-lite:plugins-cancel-github-package-preview",
  packagePreviews: "eidos-lite:plugins-package-previews",
  installMarketplace: "eidos-lite:plugins-install-marketplace",
  installTasks: "eidos-lite:plugins-install-tasks",
  installTasksChanged: "eidos-lite:plugins-install-tasks-changed",
  uninstall: "eidos-lite:plugins-uninstall",
  enable: "eidos-lite:plugins-enable",
  selectTheme: "eidos-lite:plugins-select-theme",
  associate: "eidos-lite:plugins-associate",
  openSpaceFileEditorSettings:
    "eidos-lite:plugins-open-space-file-editor-settings",
  getSpaceFileEditorSettings:
    "eidos-lite:plugins-get-space-file-editor-settings",
  setSpaceFileEditorDefault: "eidos-lite:plugins-set-space-file-editor-default",
  resetSpaceEditorDefaults: "eidos-lite:plugins-reset-space-editor-defaults",
  editors: "eidos-lite:plugins-editors",
  open: "eidos-lite:plugins-open",
  openFileInSidebar: "eidos-lite:plugins-open-file-in-sidebar",
  request: "eidos-lite:plugins-request",
  close: "eidos-lite:plugins-close",
  revokeMicrophone: "eidos-lite:plugins-revoke-microphone",
} as const

export * from "./plugin-version"
export * from "./plugin-frame-policy"
