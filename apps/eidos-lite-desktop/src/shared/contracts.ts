import type {
  BrowserClearSiteDataRequest,
  BrowserClearSiteDataResult,
  BrowserCommand,
  BrowserEvent,
  BrowserExternalSourceKind,
  BrowserImportCookiesRequest,
  BrowserImportCookieTextRequest,
  BrowserImportCookiesResult,
  BrowserListProfilesResult,
  BrowserRequestProfileAccessResult,
} from "./sidebar-browser"
import { AGENT_CHANNELS, type AgentBridge } from "./agent/contracts"
import type { TextSearchProgress, TextSearchOptions } from "./text-search"
import type { MarkdownLinkBatchOperation } from "./markdown-link-batch"
import type {
  ContentLinkSnapshot,
  ContentLinkUpdate,
  ContentLinkUpdateResult,
} from "./content-link-updates"
import type { FileMetaPatch } from "@eidos.space/plugin-sdk"
import type { EidosFileEditorDataSource } from "@eidos.space/eidos-file-ui"
import type { EidosLiteMenuOrders } from "./menu-orders"
import type {
  FileHistoryPage,
  RestoreTextVersionRequest,
  RestoreTextVersionResult,
} from "./path-history"
import type {
  AssetLease,
  EidosFileCsvImportOptions,
  EidosFileCsvImportPlan,
  EidosFileCsvImportResult,
  EidosFileDataSource,
  EidosFileSnapshot,
  EidosFileFieldInfo,
  EidosSystemMergeResult,
  EidosSystemMergeDomainConflict,
  EidosSchemaMergePlan,
  EidosSchemaMergeChoice,
  FileEntry,
  SchemaPreflightResult,
  UrlImageLease,
} from "@eidos.space/eidos-file"

import type { EidosLiteServiceEnvironment } from "./service-environment"
import type { SparkStatus } from "./spark"
import type { EidosLiteBuiltInPlugins } from "./built-in-plugins"
import type { PluginApi } from "./plugins"
import type {
  ExplorerCalendarExecution,
  ExplorerFilterFieldsResult,
} from "./explorer-calendar"
import type { ExplorerFileFilter } from "./explorer-file-filter"
import type {
  ExplorerFilesPage,
  ExplorerFilesQuery,
} from "./explorer-file-list"
import type { ExplorerThumbnailRequest } from "./explorer-media"
import type {
  ExplorerEidosSummary,
  ExplorerSummaryRequest,
} from "./explorer-summary"
import type {
  EidosLiteKeyboardShortcuts,
  EidosLiteShortcutCommand,
} from "./keyboard-shortcuts"
import type {
  BrowserTranslationRequest,
  TranslationDownloadProgress,
  TranslationModelsRequest,
  TranslationStatus,
} from "./translation"

export type {
  BrowserTranslationRequest,
  TranslationDownloadProgress,
  TranslationModelsRequest,
  TranslationStatus,
} from "./translation"

export interface FileMetadataSchema {
  namespace: string
  fields: EidosFileFieldInfo[]
}

export interface EidosLiteAssetDataSource {
  name: string
  data: Uint8Array
  source?: "drop" | "paste"
}

export interface EidosLiteMarkdownImageImportRequest {
  relativePath: string
  name: string
  data: Uint8Array
}

export interface EidosLiteMarkdownImageAsset {
  /** Portable document-relative destination written into Markdown. */
  markdownUrl: string
  /** Space-relative path of the stored image. */
  relativePath: string
  mediaType: string
}

export interface EidosLiteMarkdownImageResolution {
  relativePath: string
  mediaType: string
  previewUrl: string
}

export const EIDOS_LITE_CSV_IMPORT_BYTES_MAX = 16 * 1024 * 1024
export const EIDOS_LITE_CSV_FILE_BYTES_MAX = 1024 * 1024 * 1024
export const EIDOS_LITE_CSV_EXPORT_BYTES_MAX = 256 * 1024 * 1024
export const EIDOS_LITE_TEXT_PREVIEW_BYTES_MAX = 2 * 1024 * 1024
export const EIDOS_LITE_VERSION_TEXT_DIFF_BYTES_MAX = 1024 * 1024
export const EIDOS_LITE_MARKDOWN_IMAGE_BYTES_MAX = 64 * 1024 * 1024

export const EIDOS_LITE_SYSTEM_LOCALE_ARGUMENT = "--eidos-lite-system-locale="

export const IPC_CHANNELS = {
  textDraftPrepareClose: "eidos-lite:text-draft-prepare-close",
  textDraftReleaseClose: "eidos-lite:text-draft-release-close",
  textDraftCloseReply: "eidos-lite:text-draft-close-reply",
  textDraftCloseChoice: "eidos-lite:text-draft-close-choice",
  textDraftSaveCopy: "eidos-lite:text-draft-save-copy",
  appInfo: "eidos-lite:app-info",
  preferencesGet: "eidos-lite:preferences-get",
  preferencesUpdate: "eidos-lite:preferences-update",
  preferencesChanged: "eidos-lite:preferences-changed",
  preferencesChooseSpaceLocation:
    "eidos-lite:preferences-choose-space-location",
  updateStatus: "eidos-lite:update-status",
  updateChanged: "eidos-lite:update-changed",
  updateCheck: "eidos-lite:update-check",
  updateDownload: "eidos-lite:update-download",
  updateInstall: "eidos-lite:update-install",
  settingsOpen: "eidos-lite:settings-open",
  whatsNewOpen: "eidos-lite:whats-new-open",
  whatsNewShow: "eidos-lite:whats-new-show",
  whatsNewRelease: "eidos-lite:whats-new-release",
  settingsOpenDestination: "eidos-lite:settings-open-destination",
  filePropertiesOpen: "eidos-lite:file-properties-open",
  filePropertiesSelect: "eidos-lite:file-properties-select",
  filePropertiesTarget: "eidos-lite:file-properties-target",
  filePropertiesChanged: "eidos-lite:file-properties-changed",
  filePropertiesPrepareClose: "eidos-lite:file-properties-prepare-close",
  filePropertiesCloseReply: "eidos-lite:file-properties-close-reply",
  filePropertiesResize: "eidos-lite:file-properties-resize",
  filePropertiesIcon: "eidos-lite:file-properties-icon",
  diagnostics: "eidos-lite:diagnostics-get",
  copyDiagnostics: "eidos-lite:diagnostics-copy",
  clipboardReadText: "eidos-lite:clipboard-read-text",
  clipboardWriteText: "eidos-lite:clipboard-write-text",
  clipboardWriteImage: "eidos-lite:clipboard-write-image",
  openExternalUrl: "eidos-lite:url-open-external",
  openSpace: "eidos-lite:space-open",
  newSpace: "eidos-lite:space-new",
  recentSpaces: "eidos-lite:space-recents",
  openRecentSpace: "eidos-lite:space-recent-open",
  removeRecentSpace: "eidos-lite:space-recent-remove",
  getSpace: "eidos-lite:space-get",
  refreshSpace: "eidos-lite:space-refresh",
  refreshExplorer: "eidos-lite:space-explorer-refresh",
  loadSpaceDirectory: "eidos-lite:space-directory-load",
  searchPaths: "eidos-lite:space-paths-search",
  filterFiles: "eidos-lite:space-files-filter",
  listExplorerFiles: "eidos-lite:space-files-list",
  explorerFileThumbnail: "eidos-lite:space-file-thumbnail",
  explorerFileSummary: "eidos-lite:space-file-summary",
  explorerFilterFields: "eidos-lite:space-filter-fields",
  searchText: "eidos-lite:space-text-search",
  searchTextProgress: "eidos-lite:space-text-search-progress",
  cancelTextSearch: "eidos-lite:space-text-search-cancel",
  searchMarkdownNotes: "eidos-lite:markdown-notes-search",
  spaceChanged: "eidos-lite:space-changed",
  navigationCommand: "eidos-lite:navigation-command",
  workspaceShortcutCommand: "eidos-lite:workspace-shortcut-command",
  terminalStart: "eidos-lite:terminal-start",
  ...AGENT_CHANNELS,
  terminalShells: "eidos-lite:terminal-shells",
  terminalWrite: "eidos-lite:terminal-write",
  terminalWritePath: "eidos-lite:terminal-write-path",
  terminalResize: "eidos-lite:terminal-resize",
  terminalClose: "eidos-lite:terminal-close",
  terminalData: "eidos-lite:terminal-data",
  terminalExit: "eidos-lite:terminal-exit",
  launchFileAvailable: "eidos-lite:launch-file-available",
  takeLaunchFile: "eidos-lite:launch-file-take",
  openFile: "eidos-lite:file-open",
  previewTextFile: "eidos-lite:text-file-preview",
  browserCommand: "eidos-lite:browser-command",
  browserEvent: "eidos-lite:browser-event",
  browserListExternalProfiles: "eidos-lite:browser-list-external-profiles",
  browserRequestProfileAccess: "eidos-lite:browser-request-profile-access",
  browserOpenBrowserPrivacySettings: "eidos-lite:browser-open-privacy-settings",
  browserImportCookies: "eidos-lite:browser-import-cookies",
  browserImportCookieText: "eidos-lite:browser-import-cookie-text",
  browserClearSiteData: "eidos-lite:browser-clear-site-data",
  translationModels: "eidos-lite:translation-models",
  translationProgress: "eidos-lite:translation-progress",
  browserTranslation: "eidos-lite:browser-translation",
  htmlPreviewOpen: "eidos-lite:html-preview-open",
  htmlPreviewPointerDown: "eidos-lite:html-preview-pointer-down",
  htmlPreviewReload: "eidos-lite:html-preview-reload",
  htmlPreviewClose: "eidos-lite:html-preview-close",
  saveTextFile: "eidos-lite:text-file-save",
  importMarkdownImage: "eidos-lite:markdown-image-import",
  importMarkdownFile: "eidos-lite:markdown-file-import",
  resolveMarkdownImage: "eidos-lite:markdown-image-resolve",
  resolveMarkdownLink: "eidos-lite:markdown-link-resolve",
  openMarkdownLink: "eidos-lite:markdown-link-open",
  inspectFileIssue: "eidos-lite:file-issue-inspect",
  closeFile: "eidos-lite:file-close",
  createEidosFile: "eidos-lite:path-create-eidos",
  openFileMetadata: "eidos-lite:file-metadata-open",
  refreshFileMetadata: "eidos-lite:file-metadata-refresh",
  getBasicFileProperties: "eidos-lite:file-properties-basic",
  createTextFile: "eidos-lite:path-create-text",
  createFolder: "eidos-lite:path-create-folder",
  renamePath: "eidos-lite:path-rename",
  movePath: "eidos-lite:path-move",
  movePaths: "eidos-lite:paths-move",
  copyPath: "eidos-lite:path-copy",
  preparePathClipboard: "eidos-lite:path-clipboard-prepare",
  isPathClipboardCurrent: "eidos-lite:path-clipboard-current",
  cancelPathClipboard: "eidos-lite:path-clipboard-cancel",
  fileClipboardStatus: "eidos-lite:file-clipboard-status",
  clipboardCommand: "eidos-lite:clipboard-command",
  textClipboardCommand: "eidos-lite:text-clipboard-command",
  clipboardCommandState: "eidos-lite:clipboard-command-state",
  deletePath: "eidos-lite:path-delete",
  importFiles: "eidos-lite:path-import",
  importDroppedFiles: "eidos-lite:path-import-dropped",
  selectEidosFileAssets: "eidos-lite:eidos-file-assets-select",
  importEidosFileAssets: "eidos-lite:eidos-file-assets-import",
  importEidosFileAssetData: "eidos-lite:eidos-file-assets-import-data",
  acquireRemoteEidosFileAsset: "eidos-lite:eidos-file-remote-asset-acquire",
  resolveEidosFileAsset: "eidos-lite:eidos-file-asset-resolve",
  resolveEidosFileUrlImage: "eidos-lite:eidos-file-url-image-resolve",
  releaseEidosFileAsset: "eidos-lite:eidos-file-asset-release",
  activateEidosFileAsset: "eidos-lite:eidos-file-asset-activate",
  selectCsv: "eidos-lite:csv-select",
  releaseCsv: "eidos-lite:csv-release",
  saveCsv: "eidos-lite:csv-save",
  runtimeCall: "eidos-lite:runtime-call",
  enableVersioning: "eidos-lite:versioning-enable",
  spaceIgnoreRulesGet: "eidos-lite:space-ignore-rules-get",
  spaceIgnoreRulesSave: "eidos-lite:space-ignore-rules-save",
  createCheckpoint: "eidos-lite:checkpoint-create",
  versionChanges: "eidos-lite:version-changes",
  versionHistory: "eidos-lite:version-history",
  fileHistory: "eidos-lite:file-history",
  restoreTextVersion: "eidos-lite:restore-text-version",
  versionDiff: "eidos-lite:version-diff",
  versionPathDiff: "eidos-lite:version-path-diff",
  versionCancel: "eidos-lite:version-cancel",
  trackedIgnoredPaths: "eidos-lite:tracked-ignored-paths",
  untrackIgnoredPaths: "eidos-lite:untrack-ignored-paths",
  versionTextDiff: "eidos-lite:version-text-diff",
  versionWorkingTextDiff: "eidos-lite:version-working-text-diff",
  discardWorkingChanges: "eidos-lite:working-changes-discard",
  restoreCheckpoint: "eidos-lite:checkpoint-restore",
  accountStatus: "eidos-lite:account-status",
  sparkStatus: "eidos-lite:spark-status",
  sparkActivate: "eidos-lite:spark-activate",
  sparkDeactivate: "eidos-lite:spark-deactivate",
  sparkOpen: "eidos-lite:spark-open",
  accountChanged: "eidos-lite:account-changed",
  syncStatus: "eidos-lite:sync-status",
  syncSignIn: "eidos-lite:sync-sign-in",
  syncSignOut: "eidos-lite:sync-sign-out",
  syncPreflight: "eidos-lite:sync-preflight",
  syncEnable: "eidos-lite:sync-enable",
  syncDisconnect: "eidos-lite:sync-disconnect",
  syncUnlock: "eidos-lite:sync-unlock",
  syncForgetUnlock: "eidos-lite:sync-forget-unlock",
  syncPasswordSettings: "eidos-lite:sync-password-settings",
  syncPasswordSave: "eidos-lite:sync-password-save",
  syncPasswordForget: "eidos-lite:sync-password-forget",
  syncRepositories: "eidos-lite:sync-repositories",
  syncManageRepository: "eidos-lite:sync-manage-repository",
  syncCustomServers: "eidos-lite:sync-custom-servers",
  syncCustomServerSave: "eidos-lite:sync-custom-server-save",
  syncCustomServerRemove: "eidos-lite:sync-custom-server-remove",
  syncCustomRepositories: "eidos-lite:sync-custom-repositories",
  syncClone: "eidos-lite:sync-clone",
  syncRun: "eidos-lite:sync-run",
  peerSync: "eidos-lite:peer-sync",
  settingsNavigate: "eidos-lite:settings-navigate",
  settingsSpaceFileEditorsChanged:
    "eidos-lite:settings-space-file-editors-changed",
  syncProgress: "eidos-lite:sync-progress",
  syncQueueStatus: "eidos-lite:sync-queue-status",
  syncQueueChanged: "eidos-lite:sync-queue-changed",
  syncDraftState: "eidos-lite:sync-draft-state",
  syncPrepareMaterialization: "eidos-lite:sync-prepare-materialization",
  syncReleaseMaterialization: "eidos-lite:sync-release-materialization",
  syncMaterializationReply: "eidos-lite:sync-materialization-reply",
  syncRecoverLocal: "eidos-lite:sync-recover-local",
  syncRecoverHosted: "eidos-lite:sync-recover-hosted",
  syncMergeStatus: "eidos-lite:sync-merge-status",
  syncMergePlan: "eidos-lite:sync-merge-plan",
  syncMergeApply: "eidos-lite:sync-merge-apply",
  syncMergePaths: "eidos-lite:sync-merge-paths",
  syncMergeConflicts: "eidos-lite:sync-merge-conflicts",
  syncMergeVersion: "eidos-lite:sync-merge-version",
  syncMergeSqliteDiff: "eidos-lite:sync-merge-sqlite-diff",
  syncMergeSqlitePreview: "eidos-lite:sync-merge-sqlite-preview",
  syncMergeSchemaPlan: "eidos-lite:sync-merge-schema-plan",
  syncMergeResolveSchema: "eidos-lite:sync-merge-resolve-schema",
  syncMergeResolvePath: "eidos-lite:sync-merge-resolve-path",
  syncMergeCombinePath: "eidos-lite:sync-merge-combine-path",
  syncMergeResolveRow: "eidos-lite:sync-merge-resolve-row",
  syncMergeResolveCell: "eidos-lite:sync-merge-resolve-cell",
  syncMergeResolveTable: "eidos-lite:sync-merge-resolve-table",
  syncMergeUnresolvePath: "eidos-lite:sync-merge-unresolve-path",
  syncMergeWriteText: "eidos-lite:sync-merge-write-text",
  syncMergeContinue: "eidos-lite:sync-merge-continue",
  syncMergeAbort: "eidos-lite:sync-merge-abort",
  syncOpenHelp: "eidos-lite:sync-open-help",
  publishRun: "eidos-lite:publish-run",
  publishProgress: "eidos-lite:publish-progress",
  publishCollectRun: "eidos-lite:publish-collect-run",
  publishBindingsList: "eidos-lite:publish-bindings-list",
  publishAccountStatus: "eidos-lite:publish-account-status",
  publishManagement: "eidos-lite:publish-management",
  revealPath: "eidos-lite:path-reveal",
  openPath: "eidos-lite:path-open",
  copyPathText: "eidos-lite:path-copy-text",
} as const

export type SpaceEntryKind = "directory" | "eidos" | "file" | "symlink"
export type EidosLiteNavigationDirection = "back" | "forward"
export type EidosLitePathClipboardMode = "absolute" | "relative"
export type EidosLiteClipboardCommand = "cut" | "copy" | "paste"
export type EidosLiteClipboardCommandState = Record<
  EidosLiteClipboardCommand,
  boolean
> | null
export const EIDOS_LITE_TERMINAL_SESSIONS_PER_WINDOW_MAX = 16

export type EidosPublishAccessMode = "public" | "password" | "private"
export type EidosPublishAccessSelection = "unchanged" | EidosPublishAccessMode
export type EidosPublishBrandingSelection = "unchanged" | "show" | "hide"
export type EidosPublishFormRespondentAccess = "anyone" | "signed_in"

export interface EidosPublishFormPolicy {
  respondentAccess: EidosPublishFormRespondentAccess
  allowMultipleResponses: boolean
  revision: number
}

export interface EidosPublishPluginView {
  hash: string
  viewId: string
}

export interface EidosPublishRequest {
  site?: true
  pluginView?: EidosPublishPluginView
  requestId: string
  relativePath: string
  slug: string
  accessMode: EidosPublishAccessSelection
  branding: EidosPublishBrandingSelection
  formView?: string
  formRespondentAccess?: EidosPublishFormRespondentAccess
  formAllowMultipleResponses?: boolean
  password?: string
}

export type PublishManagementCommand =
  | { action: "purge"; events: string[] }
  | { action: "list" }
  | { action: "claim"; name: string; slug: string }
  | {
      action: "primary"
      name: string
      slug: string
      generation: string
      generated: boolean
    }
  | { action: "release"; name: string; generation: string }
  | { action: "unpublish"; slug: string; version: string }
export interface PublishManagementData {
  accountId?: string
  plan?: "free" | "pro"
  activePublicationLimit?: number | null
  storage?: { usedBytes: string; maxBytes: string }
  runtime?: {
    seconds: number
    secondsLimit: number
    starts: number
    startsLimit: number
    period: string
  }
  trash?: {
    totalBytes: number
    items: Array<{
      publicationId: string
      slug: string
      eventId: string
      unpublishedAt: string
      cleanupAfter: string
      deleting: boolean
      bytes: number
    }>
  }
  skipped?: number
  limit: number
  fileHost: string
  addresses: Array<{
    name: string
    generated?: boolean
    primary?: boolean
    slug?: string | null
    hostname: string
    generation: string
    releasing: boolean
  }>
  publications: Array<{
    publicationId: string
    slug: string
    kind: "file" | "site"
    format?:
      | "eidos"
      | "form"
      | "markdown"
      | "html"
      | "plugin-view"
      | "download"
      | "site"
    url: string
    online: boolean
    version: string | null
    publishedAt: string | null
  }>
}

export type EidosPublishProgress =
  | {
      requestId: string
      kind: "stage"
      message: string
    }
  | {
      requestId: string
      kind: "bytes"
      label: string
      currentBytes: string
      totalBytes: string
      percent: number
    }

export interface EidosPublishAccountStatus {
  fileHost?: string
  siteAddresses?: PublishManagementData["addresses"]
  siteLimit?: number
  siteHostTemplate?: string
  state: "active" | "blocked"
  plan: "free" | "pro"
  privatePublications: boolean
  removeBranding: boolean
  maxStorageBytes: string
  usedStorageBytes: string | null
  activeSlugs: string[] | null
  accountUrl: string
  pricingUrl: string
}

export interface EidosPublishResult {
  htmlPage?: boolean
  pluginView?: EidosPublishPluginView
  published: boolean
  ready: boolean
  versionCreated: boolean
  fingerprintSpec: "eidos.publish/source-bundle@1"
  publishFingerprint: string
  driverId:
    | "org.eidos.driver.eidos"
    | "org.eidos.driver.markdown"
    | "org.eidos.driver.form"
    | "org.eidos.driver.file"
  mediaType:
    | "application/vnd.eidos+sqlite3"
    | "text/markdown"
    | "application/vnd.eidos.form+json"
    | "application/vnd.eidos.file"
  publicationId: string
  publicationSlug: string
  visibility: "public" | "private"
  accessMode: EidosPublishAccessMode
  showBranding: boolean
  formPolicy: EidosPublishFormPolicy | null
  versionId: string
  sourceBytes: string
  sourceSha256: string
  attachmentFiles: number
  attachmentReferences: number
  attachmentPaths: string[]
  attachmentBytes: string
  bundleBytes: string
  deduplicatedBytes: string
  servingTargetSha256: string | null
  url: string
}

export type EidosPublishResponse =
  | { ok: true; result: EidosPublishResult }
  | {
      ok: false
      failure: {
        code: string
        message: string
        status?: number
      }
    }

export interface EidosPublishCollectRequest {
  requestId: string
  relativePath: string
  publicationId: string
}

export interface EidosPublishCollectResult {
  collected: true
  publicationId: string
  collectorId: string
  collectorGeneration: number
  importedSubmissions: number
  replayedSubmissions: number
}

export type EidosPublishCollectResponse =
  | { ok: true; result: EidosPublishCollectResult }
  | Extract<EidosPublishResponse, { ok: false }>

export type EidosPublicationSourceKind =
  | "eidos-file"
  | "markdown"
  | "form"
  | "file"
export type EidosPublicationContentStatus = "current" | "changed" | "unknown"

export interface EidosPublicationCollectorState {
  collectorId: string | null
  collectorGeneration: number | null
  lastAttemptedAt: string | null
  lastSucceededAt: string | null
  lastErrorCode: string | null
  lastErrorMessage: string | null
  importedSubmissions: number
  replayedSubmissions: number
}

export interface EidosPublicationBinding {
  htmlPage?: boolean
  pluginView?: EidosPublishPluginView
  bindingId: string
  serviceOrigin: string
  accountId: string
  spaceId: string
  relativePath: string
  sourceKind: EidosPublicationSourceKind
  formViewId: string | null
  publicationId: string
  slug: string
  driverId: EidosPublishResult["driverId"]
  currentVersionId: string
  url: string
  accessMode: EidosPublishAccessMode
  showBranding: boolean
  formPolicy: EidosPublishFormPolicy | null
  sourceSha256: string
  fingerprintSpec: EidosPublishResult["fingerprintSpec"] | null
  publishFingerprint: string | null
  contentStatus: EidosPublicationContentStatus
  publishedAt: string
  updatedAt: string
  collector: EidosPublicationCollectorState | null
}

export interface EidosPublicationBindingsRequest {
  relativePath?: string
}

export interface SpacePathSearchHit {
  /** Present only when Markdown metadata search matched a YAML alias. */
  matchedAlias?: string
  relativePath: string
  name: string
  kind: SpaceEntryKind
  score: number
}

export interface SpaceTreeEntry {
  ignored?: boolean
  name: string
  relativePath: string
  kind: SpaceEntryKind
  size: number
  createdAtMs?: number
  modifiedAtMs: number
  children?: SpaceTreeEntry[]
  childrenLoaded?: boolean
}

export type TextFileEncoding = "utf-8" | "utf-16le" | "utf-16be"

export type MediaFileKind = "image" | "video" | "audio"

export const EIDOS_SPACE_MEDIA_SCHEME = "eidos-space-media"
export const EIDOS_SPACE_DOCUMENT_SCHEME = "eidos-space-document"

export type TextFileBrowserPreview =
  | { kind: "html"; url: string }
  | { kind: "markdown" }

export interface HtmlPreviewOpenRequest {
  previewId: string
  url: string
}

export type TextFilePreviewResult =
  | {
      type: "text"
      relativePath: string
      /** Renderer identity retained across a hook rename. */
      editorIdentity?: string
      content: string
      encoding: TextFileEncoding
      bom: boolean
      revision: string
      browserPreview?: TextFileBrowserPreview
      size: number
      modifiedAtMs: number
      truncated: boolean
    }
  | {
      type: "media"
      relativePath: string
      mediaKind: MediaFileKind
      mimeType: string
      previewUrl: string
      size: number
      modifiedAtMs: number
    }
  | {
      type: "unavailable"
      relativePath: string
      reason: "binary" | "symlink" | "not-file"
      size: number
      modifiedAtMs: number
    }

export interface TextFileSaveRequest {
  relativePath: string
  content: string
  expectedRevision: string
}

export type TextFileSaveResult =
  | {
      status: "saved"
      file: Extract<TextFilePreviewResult, { type: "text" }>
    }
  | {
      status: "conflict"
      current: TextFilePreviewResult
    }

export type SpaceOperationPhase =
  | "ready"
  | "syncing"
  | "quiescing"
  | "materializing"
  | "validating"
  | "reopening"
  | "failed"
  | "closed"

export interface SpaceOperationState {
  phase: SpaceOperationPhase
  detail?: string
  recoverable: boolean
}

export type SpaceSyncHistoryState =
  | "up_to_date"
  | "ahead"
  | "behind"
  | "diverged"
  | "unknown"

export interface SpaceSyncHistoryStatus {
  state: SpaceSyncHistoryState
  localHead?: string
  remoteHead?: string
  commonAncestor?: string
  ahead: number
  behind: number
  checkedAtMs?: number
}

export interface GraftSpaceStatus {
  available: boolean
  backend: "sdk"
  version?: string
  expectedVersion: string
  initialized: boolean
  clean?: boolean
  changedPaths?: number
  currentHead?: string
  generation?: number
  changeToken?: string
  statusCacheHit?: boolean
  pathDiagnostics?: GraftPathDiagnostic[]
  sync?: SpaceSyncHistoryStatus
  checking?: boolean
  error?: string
}

export interface GraftPathDiagnostic {
  path: string
  status: "skipped" | "corrupt" | "analysis_failed"
  operation: string
  protectedByIndex: boolean
  message: string
}

export interface SpaceVersionPathChange {
  path: string
  previousPath?: string
  change: string
  kind?: string
  storage?: string
}

export interface SpaceVersionRowChange {
  op: string
  key: Record<string, unknown>
  values?: unknown[]
  oldValues?: unknown[]
}

export interface SpaceVersionTableSummary {
  name: string
  inserts: number
  deletes: number
  updates: number
}

export interface SpaceVersionSchemaChange {
  name: string
  entryType: string
  operation: "added" | "deleted" | "modified"
  sql: string
  oldSql?: string
}

export type SpaceVersionColumnChangeKind = "added" | "deleted" | "renamed"

export interface SpaceVersionColumnChange {
  kind: SpaceVersionColumnChangeKind
  before?: string
  after?: string
}

export interface SpaceVersionTableDiff {
  name: string
  columns: string[]
  columnChanges?: Array<SpaceVersionColumnChange | null>
  primaryKeyColumns: string[]
  changes: SpaceVersionRowChange[]
  summary?: SpaceVersionTableSummary
  rowChangesLoaded?: boolean
  hasMore?: boolean
  nextCursor?: string | null
}

export interface SpaceVersionFileDiff extends SpaceVersionPathChange {
  rowDiffAvailable: boolean
  logicalStatus?: string
  limitations: string[]
  schemaChanges?: SpaceVersionSchemaChange[]
  tables: SpaceVersionTableDiff[]
  detailsLoaded?: boolean
}

export interface SpaceVersionDiff {
  currentHead: string | null
  currentBranch: string | null
  changeToken?: string
  from: string | null
  to: string | null
  paths: SpaceVersionPathChange[]
  files: SpaceVersionFileDiff[]
  totalPaths?: number
  hasMore?: boolean
  nextCursor?: string | null
}

export type SpaceWorkingChangeTarget =
  | {
      kind: "all"
    }
  | {
      kind: "file" | "folder"
      path: string
    }

export interface SpaceWorkingChangesDiscardRequest {
  target: SpaceWorkingChangeTarget
  expectedHead: string
  expectedChangeToken: string
}

export interface SpaceWorkingChangesDiscardResult {
  snapshot: SpaceSnapshot
  paths: string[]
  changes: SpaceVersionDiff
}

export interface SpaceVersionCommit {
  id: string
  parent: string | null
  /** All commit parents in Graft order. Merge commits have two or more. */
  parents?: string[]
  message: string
  timestampMs: number
  files: number
  fileCountKnown?: boolean
  changes: SpaceVersionPathChange[]
  tables: SpaceVersionTableSummary[]
  changedTables: number
}

export interface SpaceVersionHistory {
  currentHead: string | null
  currentBranch: string | null
  commits: SpaceVersionCommit[]
  hasMore: boolean
  nextCursor?: string | null
}

export interface GraftTrackedIgnoredPaths {
  paths: string[]
  total: number
  hasMore: boolean
  nextCursor: string | null
}

export type SpaceVersionTextContentState =
  | { state: "absent" }
  | {
      state: "utf8"
      content: string
      size: number
      contentHash?: string
    }
  | {
      state:
        | "too_large"
        | "missing_payload"
        | "invalid_utf8"
        | "unsafe_path"
        | "changed_during_read"
      size: number
      contentHash?: string
    }

export interface SpaceVersionTextContentDiff {
  path: string
  before: SpaceVersionTextContentState
  after: SpaceVersionTextContentState
}

export interface SpaceVersionTextContentRequest {
  commitId: string
  parentId: string | null
  path: string
  previousPath?: string
  maxBytes: number
}

export interface SpaceIgnoreRules {
  graftignore: string
  gitignore: string
}

export interface SpaceSnapshot {
  id: string
  /** Host-enforced read-only access to this Space. */
  readOnly?: boolean
  /** Process-local ordering across events and request responses. */
  sequence?: number
  /** Local connection or enrollment exists, even if the cloud is unavailable. */
  cloudSyncConnection?: boolean
  name: string
  displayPath: string
  entries: SpaceTreeEntry[]
  eidosFileCount: number
  operation: SpaceOperationState
  graft: GraftSpaceStatus
  invalidatedSessionIds: string[]
  fileIssues?: EidosFileIssue[]
  /** Files rewritten outside their resident Runtime before this snapshot was emitted. */
  materializedPaths?: string[] | null
  /** Filesystem paths observed by the Space watcher after an out-of-band write. */
  externalChangePaths?: string[]
}

export interface EidosLiteTerminalSession {
  id: string
  shell: string
}

export interface EidosLiteTerminalShell {
  executable: string
  name: string
  systemDefault: boolean
}

export interface EidosLiteTerminalExit {
  sessionId: string
  exitCode: number
  signal?: number
}

export type EidosFileIssueReason =
  | "missing"
  | "replaced"
  | "unsafe-link"
  | "unsupported"
  | "unreadable"
  | "locked"
  | "corrupt"
  | "empty"
  | "not-eidos-file"
  | "unsupported-version"
  | "open-failed"

export interface EidosFileIssue {
  relativePath: string
  diagnosticCode?: string
  sessionId?: string
  reason: EidosFileIssueReason
  title: string
  message: string
  retryable: boolean
  canReveal: boolean
  canReviewHistory: boolean
  localSafe: true
}

export interface OpenEidosFileResult {
  sessionId: string
  relativePath: string
  snapshot: EidosFileSnapshot
  readOnly: boolean
}

export type RuntimeWorkerOpenResult = Pick<
  OpenEidosFileResult,
  "snapshot" | "readOnly"
>

export interface SpacePathMutationResult {
  /** IO completed, but the tree refresh failed; preserve existing visible contents. */
  refreshError?: string
  /** View selected by the template that created this file. */
  pluginEditor?: string
  /** Best-effort source-local reference maintenance; skipped paths require user review. */
  markdownLinks?: { updatedPaths: string[]; skippedPaths: string[] }
  snapshot: SpaceSnapshot
  relativePath?: string
  invalidatedSessionIds: string[]
}

export interface SpacePathsMutationResult extends SpacePathMutationResult {
  moves: { source: string; relativePath: string }[]
  failure?: { relativePath: string; message: string }
  unattemptedPaths: string[]
}

/** Host-issued source identities; valid only for the owning Space session. */
export interface SpacePathClipboardSources {
  spaceId: string
  sources: { relativePath: string; token: string }[]
  systemClipboardToken?: string
  systemClipboardWarning?: string
}
export interface EidosLiteFileClipboardStatus {
  sequence: number
  phase: "preparing" | "completed" | "failed"
}

export interface EidosLiteAppInfo {
  systemLocale?: string
  name: string
  version: string
  platform: string
  architecture: string
  services: EidosLiteServiceEnvironment
}

export type EidosLiteAppearance = "system" | "light" | "dark"
const EIDOS_LITE_LANGUAGES = [
  "system",
  "en",
  "zh",
  "pt-BR",
  "ja",
  "ko",
] as const
export type EidosLiteLanguage = (typeof EIDOS_LITE_LANGUAGES)[number]

export function isEidosLiteLanguage(
  value: unknown
): value is EidosLiteLanguage {
  return EIDOS_LITE_LANGUAGES.some((language) => language === value)
}
export type EidosLiteAutomaticSync = "off" | "interval" | "on-change"
export type EidosLiteTerminalLayout = "bottom" | "side"
export type EidosLiteMarkdownEditingMode = "source" | "wysiwyg"
export type EidosLiteMarkdownCompatibilityProfile = "eidos" | "obsidian"
/** Runtime-only: how the next record opens from a non-grid view or relation. */
export type EidosLiteRecordOpenMode = "panel" | "page"
/** `system` follows the operating system; every other value is an IANA zone. */
export type EidosLiteTimeZone = string

export interface EidosLitePreferences {
  /** Personal action ordering; never stored in an Eidos File or Space. */
  menuOrders?: EidosLiteMenuOrders
  uiZoom: number
  appearance: EidosLiteAppearance
  language: EidosLiteLanguage
  /** Default editor for ordinary `.md` and `.markdown` files. */
  markdownFileEditingMode: EidosLiteMarkdownEditingMode
  /** Default opening mode for .html and .htm files. */
  htmlFileOpenMode: "preview" | "source"
  /** @deprecated Accepted for old preferences; all values use Eidos Markdown. */
  markdownCompatibilityProfile: EidosLiteMarkdownCompatibilityProfile
  terminalLayout: EidosLiteTerminalLayout
  timeZone: EidosLiteTimeZone
  weekStartsOnMonday: boolean
  /** Missing in older preference files; normalized to false. */
  hideSystemFieldsInRecords?: boolean
  builtInPlugins: EidosLiteBuiltInPlugins
  agentFirst: boolean
  agentBackground: "never" | "tasks" | "always"
  terminalShell: string | null
  keyboardShortcuts: EidosLiteKeyboardShortcuts
  /** Check for updates on startup; downloading always requires a user action. */
  automaticUpdates: boolean
  /** Experimental local translation; missing or false keeps it off. */
  experimentalTranslation?: boolean
  translationSource?: string
  translationTarget?: string
  /** Applies to open, already connected Spaces; transfers wait for idle time. */
  automaticSync: EidosLiteAutomaticSync
  defaultSpaceLocation: string | null
}

export type EidosLiteSettingsDestination =
  | "account-sync"
  | "devices"
  | "files"
  | "documentation"
  | "website"
  | "github"
  | "logs"

export type EidosLiteUpdateState =
  | "unavailable"
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "downloaded"
  | "error"

export interface EidosLiteUpdateStatus {
  state: EidosLiteUpdateState
  currentVersion: string
  version?: string
  progressPercent?: number
  unavailableReason?: "development" | "non-production" | "unsupported-platform"
}

export type EidosLiteLogLevel = "debug" | "info" | "warn" | "error"

export interface EidosLiteDiagnosticLogError {
  name: string
  message: string
  code?: string
  stack?: string
  cause?: EidosLiteDiagnosticLogError
}

export interface EidosLiteDiagnosticLogEntry {
  schemaVersion: 1
  timestamp: string
  sequence: number
  level: EidosLiteLogLevel
  source: "main" | "renderer" | "graft-worker"
  event: string
  message?: string
  context?: Record<string, unknown>
  error?: EidosLiteDiagnosticLogError
}

export interface EidosLiteDiagnostics {
  schemaVersion: 1
  generatedAt: string
  app: {
    name: string
    version: string
    packaged: boolean
    platform: string
    arch: string
    electronVersion: string
  }
  environment: "staging" | "production"
  space:
    | { open: false }
    | {
        open: true
        eidosFileCount: number
        operation: Pick<SpaceOperationState, "phase" | "recoverable">
        graft: Pick<
          GraftSpaceStatus,
          | "available"
          | "backend"
          | "version"
          | "expectedVersion"
          | "initialized"
          | "clean"
        >
        runtime: { residentCount: number; trackedCount: number }
      }
  logs: {
    format: "jsonl"
    retainedFiles: number
    currentBytes: number
    recent: EidosLiteDiagnosticLogEntry[]
  }
  privacy: { excludes: string[] }
}

export interface RecentSpaceEntry {
  id: string
  name: string
  path: string
  lastOpenedAt: string
  available: boolean
}

export interface SyncAccountUser {
  id: string
  email?: string
  name?: string
  avatarUrl?: string
  avatarDataUrl?: string
}

export interface SyncAccountStatus {
  state: "signed-out" | "signed-in"
  user?: SyncAccountUser
}

export interface EidosSyncStatus {
  provider?: "official" | "custom"
  serverId?: string
  serverName?: string
  serverOrigin?: string
  encryption?: {
    state: "locked" | "unlocked"
    remembered?: boolean
    rememberError?: string
  }
  deviceUnlockAvailable?: boolean
  defaultPasswordConfigured?: boolean
  environment: "staging" | "production"
  account: SyncAccountStatus
  device: {
    state: "not-registered" | "active"
  }
  entitlement: {
    state: "not-checked" | "none" | "read-only" | "read-write" | "blocked"
    detail: string
    quotaBytes?: number
    usedBytes?: number
    reservedBytes?: number
    remainingBytes?: number
  }
  remote: {
    state: "not-connected" | "connected"
    url?: string
  }
  canEnable: boolean
  canClone: boolean
  blocker: {
    code:
      | "authentication-required"
      | "access-required"
      | "read-only"
      | "access-blocked"
    message: string
  } | null
}

export type EidosSyncPreflightConcern =
  | "tracked-ignored"
  | "file-too-large"
  | "symlink"
  | "unsupported-entry"

export interface EidosSyncPreflightEntry {
  relativePath: string
  size: number
  concerns: EidosSyncPreflightConcern[]
}

export interface EidosSyncPreflightExclusion {
  relativePath: string
  reason: "graft-metadata" | "graft-ignore" | "os-noise" | "temporary-file"
}

export interface EidosSyncPreflight {
  manifestId: string
  generatedAtMs: number
  fileCount: number
  eidosFileCount: number
  totalBytes: number
  excludedCount: number
  warningCount: number
  blockerCount: number
  excluded: EidosSyncPreflightExclusion[]
  warnings: EidosSyncPreflightEntry[]
  blockers: EidosSyncPreflightEntry[]
}

export interface EidosSyncPreflightApproval {
  manifestId: string
  /** Exact old connection reviewed by the user; main process confirms the switch. */
  switchFrom?: string
  existingRemote?: { remoteUrl: string; uuid: string }
}

export interface EidosSyncEncryption {
  profile: "encrypted-remote-v1"
  version: 1
  suite: 1
  uuid: string
}

export interface EidosSyncPasswordInput {
  password: Uint8Array
  remember?: boolean
}

export interface EidosSyncRepository {
  status?: EidosSyncRepositoryStatus
  encryption?: EidosSyncEncryption
  name: string
  displayName: string
  createdAtMs: number
  updatedAtMs?: number
  remoteUrl: string
}

export interface EidosSyncRepositoryList {
  management?: EidosSyncRepositoryManagement
  namespace: string
  repositories: EidosSyncRepository[]
}

export type EidosSyncRepositoryStatus = "active" | "deleting" | "deleted"
export interface EidosSyncRepositoryManagement {
  rename: boolean
  delete: boolean
}
export interface EidosSyncRepositoryManagementRequest {
  serverId?: string
  name: string
  action: "rename" | "delete" | "status"
  displayName?: string
}

export interface EidosCustomSyncServer {
  id: string
  name: string
  origin: string
  credentialAvailable: boolean
}

export interface EidosCustomSyncServerInput {
  id?: string
  name: string
  origin: string
  token?: string
}

export interface EidosSyncProviderSelection {
  provider: "custom"
  serverId: string
}

export type EidosSyncStatusPreview =
  | { provider: "official" }
  | EidosSyncProviderSelection

export type EidosSyncPhase =
  | "authorization"
  | "fetch"
  | "analyze"
  | "drain"
  | "pull"
  | "validate"
  | "reopen"
  | "push"

export type EidosSyncOperation = "connect" | "sync" | "clone" | "recovery"

export interface EidosSyncTransferProgress {
  direction: "upload" | "download"
  transferredBytes: number
  totalBytes: number | null
  bytesPerSecond: number
  estimatedRemainingMs: number | null
}

export interface EidosSyncProgress {
  nativePhase?:
    | "preparing"
    | "uploading"
    | "downloading"
    | "verifying"
    | "confirming"
    | "compatibility_verification"
    | "applying"
  runId: string
  operation: EidosSyncOperation
  state: "active" | "completed" | "failed"
  phase: EidosSyncPhase
  detail: string
  startedAtMs: number
  phaseStartedAtMs: number
  elapsedMs: number
  transfer?: EidosSyncTransferProgress
}

export interface EidosSyncPhaseTiming {
  phase: EidosSyncPhase
  detail: string
  durationMs: number
}

export interface EidosSyncTelemetry {
  startedAtMs: number
  completedAtMs: number
  durationMs: number
  phases: EidosSyncPhaseTiming[]
}

export type EidosSyncConnectionResponse =
  | {
      ok: true
      status: EidosSyncStatus
      telemetry: EidosSyncTelemetry
    }
  | {
      ok: false
      runId: string
      failure: EidosSyncFailure
      telemetry: EidosSyncTelemetry
    }

export type EidosSyncCloneResponse =
  | {
      ok: true
      snapshot: SpaceSnapshot | null
      telemetry: EidosSyncTelemetry
    }
  | {
      ok: false
      runId: string
      failure: EidosSyncFailure
      telemetry: EidosSyncTelemetry
    }

export type EidosSyncAction = "fetch" | "pull" | "push" | "sync"

export interface EidosSyncOutcome {
  state: "synced" | "conflict" | "read-only" | "checked"
  message: string
  pulled: boolean
  pushed: boolean
  materializedPaths?: string[] | null
  localHead?: string
  remoteHead?: string
  commonAncestor?: string
  ahead: number
  behind: number
  snapshot: SpaceSnapshot
}

export interface EidosSyncRunResult extends EidosSyncOutcome {
  runId: string
  telemetry: EidosSyncTelemetry
}

export type EidosSyncFailureCode =
  | "encryption-locked"
  | "remote-already-configured"
  | "offline"
  | "authentication-required"
  | "device-revoked"
  | "entitlement-inactive"
  | "quota-exceeded"
  | "upload-too-large"
  | "protocol-version-mismatch"
  | "remote-not-found"
  | "remote-conflict"
  | "remote-persistence-failed"
  | "rate-limited"
  | "repository-invalid"
  | "history-data-missing"
  | "sync-process-crashed"
  | "service-unavailable"
  | "local-changes"
  | "unknown"

export type EidosSyncFailureState =
  | "offline"
  | "paused-sign-in"
  | "paused-subscription"
  | "paused-storage-full"
  | "needs-attention"
  | "service-unavailable"

export type EidosSyncFailureAction =
  | "retry-now"
  | "sign-in"
  | "manage-account"
  | "update"
  | "clone-hosted"
  | "review-local"
  | "work-locally"

export interface EidosSyncFailure {
  code: EidosSyncFailureCode
  state: EidosSyncFailureState
  title: string
  message: string
  action: EidosSyncFailureAction
  actionLabel: string
  retryable: boolean
  localSafe: true
  retryAfterMs?: number
  status?: number
}

export type EidosSyncRunResponse =
  | {
      ok: true
      result: EidosSyncRunResult
    }
  | {
      ok: false
      runId: string
      failure: EidosSyncFailure
      telemetry: EidosSyncTelemetry
    }

export type EidosSyncQueueState =
  | "idle"
  | "pending"
  | "running"
  | "retry-wait"
  | "paused"

export type EidosSyncQueueTrigger =
  | "automatic"
  | "local-checkpoint"
  | "manual"
  | "crash-recovery"

export interface EidosSyncQueueStatus {
  spaceId: string
  state: EidosSyncQueueState
  trigger: EidosSyncQueueTrigger | null
  attempt: number
  /** Zero means automatic retries continue with a bounded delay. */
  maxAttempts: number
  queuedAtMs?: number
  nextAttemptAtMs?: number
  lastFailure?: EidosSyncFailure
}

export interface EidosSyncRecoveryResult {
  kind: "local-copy" | "hosted-clone"
  name: string
  displayPath: string
  connected: boolean
}

export type EidosSyncMergePlanKind = "up_to_date" | "fast_forward" | "three_way"

export interface EidosSyncMergePlan {
  kind: EidosSyncMergePlanKind
  expectedHead: string | null
  hostedHead: string
  commonAncestor: string | null
  stagedPaths: string[]
  conflictedPaths: string[]
  planToken: string
  policyToken: string
  policyVersion: number
}

export type EidosSyncMergeStatus =
  | { state: "none" }
  | {
      state: "merging"
      localHead: string
      hostedHead: string
      commonAncestor: string | null
      stagedCount: number
      unmergedCount: number
      stateToken: string
      policyToken: string
      policyVersion: number
    }

export type EidosSyncMergePathFilter = "all" | "unmerged" | "resolved"
export type EidosSyncMergePathKind =
  | "sqlite_database"
  | "text_file"
  | "binary_file"
export type EidosSyncMergePathStorage =
  | "sqlite_snapshot"
  | "inline"
  | "external"

export interface EidosSyncMergePath {
  path: string
  state: "unmerged" | "resolved"
  kind: EidosSyncMergePathKind
  storage: EidosSyncMergePathStorage
  hasBase: boolean
  hasLocal: boolean
  hasHosted: boolean
}

export interface EidosSyncMergePathPage {
  stateToken: string
  items: EidosSyncMergePath[]
  nextCursor: string | null
}

export interface EidosSyncMergeSchemaColumnChange {
  side: string
  operation: string
  from?: string
  to?: string
}

export interface EidosSyncMergeConflict {
  /** Canonical Runtime summaries; keep existence and logical names intact. */
  systemConflict?: EidosSystemMergeDomainConflict
  id: string
  path: string
  pathKind: EidosSyncMergePathKind
  storage: EidosSyncMergePathStorage
  kind: string
  reason: string
  status: "resolved" | "unresolved"
  resolution?: "ours" | "theirs" | "manual" | "edited" | "cells"
  autoResolvable?: boolean
  recommendedResult?: "ours" | "theirs" | "merged"
  recommendedAction?: string
  table?: string
  /** Eidos Runtime physical column order for the full row payloads. */
  rowColumns?: string[]
  columns?: string[]
  rowid?: number
  key?: Record<string, unknown>
  oursRowid?: number
  theirsRowid?: number
  oursKey?: Record<string, unknown>
  theirsKey?: Record<string, unknown>
  semanticKey?: string[]
  semanticKeyCollations?: Array<"binary" | "nocase">
  cells?: EidosSyncMergeCellConflict[]
  name?: string
  entryType?: string
  columnChanges?: EidosSyncMergeSchemaColumnChange[]
  change?: string
  owner?: string
  oursOperation?: string
  theirsOperation?: string
  baseRow?: unknown[]
  oursRow?: unknown[]
  theirsRow?: unknown[]
  message?: string
}

export interface EidosSyncMergeCellConflict {
  column: string
  base: unknown
  local: unknown
  hosted: unknown
  resolution?: EidosSyncMergeChoice
}

export interface EidosSyncMergeConflictPage {
  stateToken: string
  path: string
  items: EidosSyncMergeConflict[]
  nextCursor: string | null
}

export type EidosSyncMergeVersion = "base" | "ours" | "theirs" | "result"
export type EidosSyncMergeContentState =
  | { state: "absent" }
  | { state: "utf8"; content: string; size: number }
  | { state: "too_large"; size: number }
  | { state: "missing_payload"; size: number }
  | { state: "invalid_utf8"; size: number }

export interface EidosSyncMergeContent {
  version: EidosSyncMergeVersion
  revision: string | null
  path: string
  kind: EidosSyncMergePathKind | null
  storage: EidosSyncMergePathStorage | null
  content: EidosSyncMergeContentState
  stateToken: string
}

export type EidosSyncMergeSqliteVersion = "base" | "ours" | "theirs"

export interface EidosSyncMergeSqliteRevision {
  version: EidosSyncMergeSqliteVersion
  revision: string
}

export interface EidosSyncMergeSqliteDiff {
  stateToken: string
  path: string
  from: EidosSyncMergeSqliteRevision
  to: EidosSyncMergeSqliteRevision
  diff: SpaceVersionDiff
}

export interface EidosSyncMergeTablePreview {
  id: string
  name: string
  fields: Array<{ id: string; name: string; type: string }>
  rows: Array<{ id: string; cells: string[] }>
  hasMoreRows: boolean
  hasMoreFields: boolean
}

export interface EidosSyncMergeSqlitePreview {
  stateToken: string
  path: string
  version: EidosSyncMergeSqliteVersion
  present: boolean
  tables: EidosSyncMergeTablePreview[]
}

export interface EidosSyncMergeSqlitePreviewRequest {
  stateToken: string
  path: string
  version: EidosSyncMergeSqliteVersion
  tables: string[]
}

export type EidosSyncMergeChoice = "ours" | "theirs"
export type EidosSyncMergeFailureCode =
  | "stale"
  | "cancelled"
  | "unavailable"
  | "invalid-state"
  | "unknown"

export interface EidosSyncMergeFailure {
  code: EidosSyncMergeFailureCode
  title: string
  message: string
  localSafe: true
  retryable: boolean
}

export type EidosSyncMergeResponse<T> =
  | { ok: true; value: T }
  | { ok: false; failure: EidosSyncMergeFailure }

export interface EidosSyncMergeApplyRequest {
  expectedHead: string | null
  planToken: string
}

export interface EidosSyncMergePathsRequest {
  stateToken: string
  filter?: EidosSyncMergePathFilter
  limit?: number
  after?: string
}

export interface EidosSyncMergeConflictsRequest {
  stateToken: string
  path: string
  limit?: number
  after?: string
}

export interface EidosSyncMergeVersionRequest {
  stateToken: string
  path: string
  version: EidosSyncMergeVersion
}

export type EidosSyncMergeSqliteDiffRequest =
  | {
      stateToken: string
      path: string
      from: EidosSyncMergeSqliteVersion
      to: EidosSyncMergeSqliteVersion
      mode: "summary"
    }
  | {
      stateToken: string
      path: string
      from: EidosSyncMergeSqliteVersion
      to: EidosSyncMergeSqliteVersion
      mode: "rows"
      table: string
      rowLimit?: number
      rowAfter?: string
    }

export interface EidosSyncMergeResolvePathRequest {
  stateToken: string
  path: string
  result: EidosSyncMergeChoice
}

export interface EidosSyncMergeResolveRowRequest extends EidosSyncMergeResolvePathRequest {
  table: string
  identity: number | Record<string, unknown>
}

export interface EidosSyncMergeResolveCellRequest extends EidosSyncMergeResolveRowRequest {
  column: string
}

export interface EidosSyncMergeResolveTableRequest extends EidosSyncMergeResolvePathRequest {
  table: string
}

export interface EidosSyncMergeUnresolvePathRequest {
  stateToken: string
  path: string
}

export interface EidosSyncMergeWriteTextRequest {
  stateToken: string
  path: string
  content: string
}

export interface EidosSyncMergeContinueRequest {
  stateToken: string
  message: string
}

export type EidosSyncHelpDestination = "account" | "download" | "sync-access"

export interface EidosLiteCsvSelection {
  token: string
  fileName: string
  size: number
  modifiedAtMs: number
}

export interface EidosLiteCsvOperationProgress {
  operationId: string
  kind: "plan" | "import"
  status: "running" | "canceling" | "completed" | "canceled" | "failed"
  phase: "analyzing" | "importing" | "finalizing"
  processedBytes: number
  totalBytes: number
  processedRows: number
  totalRows: number | null
  message?: string
  updatedAt: number
}

export type EidosLiteThumbnailSize = 128 | 512 | 1024

export interface EidosLiteAssetResolution {
  lease: AssetLease
  bytes?: Uint8Array
  /** Verified image encoding; the lease retains canonical metadata. */
  bytesMediaType?: string
  mediaUrl?: string
}

export interface EidosLiteUrlImageResolution {
  lease: UrlImageLease
  bytes: Uint8Array
}

interface RuntimeCustomCalls {
  editableFieldIds: { args: [tableId: string]; result: string[] }
  previewFieldUpdate: {
    args: Parameters<EidosFileDataSource["updateField"]>
    result: EidosLiteSchemaImpact
  }
  updateRows: {
    args: Parameters<NonNullable<EidosFileEditorDataSource["updateRows"]>>
    result: Awaited<
      ReturnType<NonNullable<EidosFileEditorDataSource["updateRows"]>>
    >
  }
  pasteRows: {
    args: Parameters<NonNullable<EidosFileEditorDataSource["pasteRows"]>>
    result: Awaited<ReturnType<EidosFileDataSource["insertRow"]>> & {
      createdRowIds?: string[]
    }
  }
  readContentLinkDocuments: {
    args: []
    result: ContentLinkSnapshot
  }
  writeContentLinkDocuments: {
    args: [update: ContentLinkUpdate]
    result: ContentLinkUpdateResult
  }
  getExternalChangeProbe: {
    args: []
    result: EidosLiteExternalChangeProbe
  }
  allocateFileEntry: {
    args: [
      request: {
        name: string
        mediaType: string
        size: string
        uri: string
      },
    ]
    result: FileEntry
  }
  findFileEntry: {
    args: [entryId: string]
    result: FileEntry | null
  }
  reorderTables: {
    args: [tableIds: string[]]
    result: EidosFileSnapshot
  }
  previewCsv: {
    args: [
      fileName: string,
      bytes: ArrayBuffer,
      options?: EidosFileCsvImportOptions,
    ]
    result: EidosFileCsvImportPlan
  }
  importCsv: {
    args: [
      fileName: string,
      bytes: ArrayBuffer,
      options?: EidosFileCsvImportOptions,
    ]
    result: {
      snapshot: EidosFileSnapshot
      result: EidosFileCsvImportResult
    }
  }
  previewCsvFile: {
    args: [
      sourceToken: string,
      options: EidosFileCsvImportOptions,
      operationId: string,
    ]
    result: EidosFileCsvImportPlan
  }
  importCsvFile: {
    args: [
      sourceToken: string,
      options: EidosFileCsvImportOptions,
      operationId: string,
    ]
    result: {
      snapshot: EidosFileSnapshot
      result: EidosFileCsvImportResult
    }
  }
  getCsvOperationProgress: {
    args: [operationId: string]
    result: EidosLiteCsvOperationProgress | null
  }
  cancelCsvOperation: {
    args: [operationId: string]
    result: boolean
  }
}

export const RUNTIME_READ_METHODS = [
  "readContentLinkDocuments",
  "readTablePluginConfig",
  "captureTableActionTarget",
  "readTableActionRows",
  "releaseTableActionUndo",
  "getSnapshot",
  "getExternalChangeProbe",
  "allocateFileEntry",
  "findFileEntry",
  "getPage",
  "getPages",
  "getRow",
  "getRowIndex",
  "getRecordNeighbors",
  "getGroupCounts",
  "calculateColumnStats",
  "aggregateTable",
  "previewFormula",
  "editableFieldIds",
  "previewFieldUpdate",
  "previewCsv",
  "previewCsvFile",
  "getCsvOperationProgress",
  "cancelCsvOperation",
] as const satisfies readonly (
  | keyof EidosFileDataSource
  | keyof RuntimeCustomCalls
)[]

export const RUNTIME_MUTATION_METHODS = [
  "writeContentLinkDocuments",
  "writeTablePluginConfig",
  "writeTableActionRow",
  "undoTableActionRow",
  "insertRow",
  "pasteRows",
  "updateRows",
  "reorderViewRows",
  "updateRow",
  "deleteRowRanges",
  "deleteRows",
  "revertRowMutation",
  "updateField",
  "addField",
  "deleteField",
  "createTable",
  "updateTable",
  "deleteTable",
  "reorderTables",
  "createView",
  "duplicateView",
  "deleteView",
  "reorderViews",
  "updateView",
  "importCsv",
  "importCsvFile",
] as const satisfies readonly (
  | keyof EidosFileDataSource
  | keyof RuntimeCustomCalls
)[]

export const RUNTIME_METHODS = [
  ...RUNTIME_READ_METHODS,
  ...RUNTIME_MUTATION_METHODS,
] as const

export type RuntimeReadMethod = (typeof RUNTIME_READ_METHODS)[number]
export type RuntimeMutationMethod = (typeof RUNTIME_MUTATION_METHODS)[number]
export type RuntimeMethod = (typeof RUNTIME_METHODS)[number]

type RuntimeCall<M extends RuntimeMethod> = M extends keyof RuntimeCustomCalls
  ? RuntimeCustomCalls[M]
  : M extends keyof EidosFileDataSource
    ? NonNullable<EidosFileDataSource[M]> extends (
        ...args: infer Args
      ) => infer Result
      ? { args: Args; result: Awaited<Result> }
      : never
    : never

export type RuntimeCalls = {
  [M in RuntimeMethod]: RuntimeCall<M>
}

export interface EidosLiteExternalChangeProbe {
  /** Changes whenever the utility process opens a new SQLite connection. */
  connectionId: string
  /** SQLite PRAGMA data_version observed by that exact connection. */
  dataVersion: string
}

export type EidosLiteSchemaImpact = Pick<
  SchemaPreflightResult,
  | "classification"
  | "affectedRows"
  | "dependencyCount"
  | "warnings"
  | "warningsTruncated"
  | "valueChanges"
  | "valueChangesTruncated"
>

export interface EidosLiteSchemaImpactRequiredResult {
  __eidosLiteRuntimeSignal: "schema-impact-confirmation-required"
  impact: EidosLiteSchemaImpact
}

function isEidosLiteSchemaImpact(
  value: unknown
): value is EidosLiteSchemaImpact {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }
  const candidate = value as Record<string, unknown>
  return (
    (candidate.classification === "metadata-only" ||
      candidate.classification === "lossless-rewrite" ||
      candidate.classification === "explicit-lossy" ||
      candidate.classification === "forbidden") &&
    typeof candidate.affectedRows === "string" &&
    typeof candidate.dependencyCount === "string" &&
    Array.isArray(candidate.warnings) &&
    typeof candidate.warningsTruncated === "boolean" &&
    Array.isArray(candidate.valueChanges) &&
    typeof candidate.valueChangesTruncated === "boolean"
  )
}

export function eidosLiteSchemaImpactRequiredResult(
  error: unknown
): EidosLiteSchemaImpactRequiredResult | null {
  if (typeof error !== "object" || error === null || Array.isArray(error)) {
    return null
  }
  const candidate = error as Record<string, unknown>
  return candidate.code === "schema-impact-confirmation-required" &&
    isEidosLiteSchemaImpact(candidate.impact)
    ? {
        __eidosLiteRuntimeSignal: "schema-impact-confirmation-required",
        impact: candidate.impact,
      }
    : null
}

export function isEidosLiteSchemaImpactRequiredResult(
  value: unknown
): value is EidosLiteSchemaImpactRequiredResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }
  const candidate = value as Record<string, unknown>
  return (
    candidate.__eidosLiteRuntimeSignal ===
      "schema-impact-confirmation-required" &&
    isEidosLiteSchemaImpact(candidate.impact)
  )
}

export type RuntimeWorkerRequest =
  | {
      type: "markdownLinks"
      requestId: number
      operation: MarkdownLinkBatchOperation
    }
  | {
      type: "copySnapshot"
      requestId: number
      sourcePath: string
      destinationPath: string
    }
  | {
      type: "mergeSchema"
      requestId: number
      options: RuntimeSystemMetadataMergeOptions
      choices: EidosSchemaMergeChoice[] | null
    }
  | {
      type: "explorerSummary"
      requestId: number
      filePath: string
    }
  | {
      type: "scanFilesCatalog"
      requestId: number
      root: string
      paths?: string[]
    }
  | {
      type: "filemeta"
      requestId: number
      root: string
      relativePath: string
      namespace: string
      patch?: FileMetaPatch
    }
  | {
      type: "inspectMergeTables"
      requestId: number
      filePaths: string[]
      includeColumns?: boolean
    }
  | {
      type: "mergeTablePreview"
      requestId: number
      filePath: string
      tables: string[]
    }
  | {
      type: "create"
      requestId: number
      filePath: string
      title: string
      template?: "blank" | "files-index"
      metadataSchema?: FileMetadataSchema
      contentFieldName?: string
    }
  | {
      type: "open"
      requestId: number
      filePath: string
      readOnly?: boolean
    }
  | {
      type: "call"
      requestId: number
      method: RuntimeMethod
      calendarQueryVersion?: 2
      calendarWindowVersion?: 1
      args: unknown[]
    }
  | {
      type: "assertAssetWritable"
      requestId: number
    }
  | {
      type: "mergeSystemMetadata"
      requestId: number
      basePath: string
      oursPath: string
      theirsPath: string
      resultPath: string
      oursKey: string
      theirsKey: string
      operationInstant: string
    }
  | {
      type: "close"
      requestId: number
    }

export type RuntimeWorkerResponse =
  | {
      requestId: number
      ok: true
      result: unknown
    }
  | {
      requestId: number
      ok: false
      error: {
        name: string
        message: string
        code?: string
        stack?: string
      }
    }

export interface RuntimeSystemMetadataMergeOptions {
  basePath: string
  oursPath: string
  theirsPath: string
  resultPath: string
  oursKey: string
  theirsKey: string
  operationInstant: string
}

export type RuntimeSystemMetadataMergeResult = EidosSystemMergeResult

export type EidosSyncMergeSchemaPlan = EidosSchemaMergePlan
export type EidosSyncMergeSchemaChoice = EidosSchemaMergeChoice
export interface EidosSyncMergeSchemaRequest extends EidosSyncMergeUnresolvePathRequest {
  choices: EidosSyncMergeSchemaChoice[]
}

export interface PeerTransferDetail {
  id: string
  name: string
  stage: "receiving" | "merging" | "sending"
  receivedBytes: number
  sentBytes: number
  activeRequests: number
  updatedAt: number
  error?: string
}

export type { AgentActivity } from "./agent/contracts"

export interface EidosLiteApi extends PluginApi, AgentBridge {
  readonly systemLocale?: string
  getSparkStatus(refresh?: boolean): Promise<SparkStatus>
  activateSpark(licenseId: number): Promise<SparkStatus>
  deactivateSpark(): Promise<SparkStatus>
  openSpark(): Promise<void>
  onTextDraftPrepareClose(listener: (token: string) => void): () => void
  onTextDraftReleaseClose(listener: () => void): () => void
  replyTextDraftClose(token: string, allowed: boolean): void
  chooseTextDraftClose(paths: string[]): Promise<"save" | "discard" | "cancel">
  saveTextDraftCopy(relativePath: string, content: string): Promise<boolean>
  getAppInfo(): Promise<EidosLiteAppInfo>
  getPreferences(): Promise<EidosLitePreferences>
  updatePreferences(
    patch: Partial<EidosLitePreferences>
  ): Promise<EidosLitePreferences>
  chooseDefaultSpaceLocation(): Promise<EidosLitePreferences | null>
  onPreferencesChanged(
    listener: (preferences: EidosLitePreferences) => void
  ): () => void
  getUpdateStatus(): Promise<EidosLiteUpdateStatus>
  onUpdateStatusChanged(
    listener: (status: EidosLiteUpdateStatus) => void
  ): () => void
  checkForUpdates(): Promise<EidosLiteUpdateStatus>
  downloadUpdate(): Promise<EidosLiteUpdateStatus>
  restartToInstallUpdate(): Promise<void>
  openSettings(page?: "models" | "experimental"): Promise<void>
  openFileProperties(path: string): Promise<void>
  selectFileProperties(path: string | null): Promise<void>
  getFilePropertiesTarget(): Promise<string | null>
  resizeFileProperties(height: number): Promise<void>
  getFilePropertiesIcon(): Promise<string | null>
  onFilePropertiesChanged(listener: (path: string | null) => void): () => void
  onFilePropertiesPrepareClose(listener: (token: string) => void): () => void
  replyFilePropertiesClose(token: string, allowed: boolean): void
  onSettingsNavigate?(
    listener: (
      page: "devices" | "account-sync" | "files" | "models" | "experimental"
    ) => void
  ): () => void
  onSettingsSpaceFileEditorsChanged(listener: () => void): () => void
  openWhatsNew(): Promise<void>
  openWhatsNewRelease(): Promise<void>
  onWhatsNew(listener: () => void): () => void
  openSettingsDestination(
    destination: EidosLiteSettingsDestination
  ): Promise<void>
  getDiagnostics(): Promise<EidosLiteDiagnostics>
  copyDiagnostics(): Promise<EidosLiteDiagnostics>
  readClipboardText(): Promise<string>
  writeClipboardText(text: string): Promise<void>
  writeClipboardImage(bytes: Uint8Array): Promise<void>
  openExternalUrl(uri: string): Promise<void>
  openSpace(): Promise<SpaceSnapshot | null>
  newSpace(): Promise<SpaceSnapshot | null>
  listRecentSpaces(): Promise<RecentSpaceEntry[]>
  openRecentSpace(id: string): Promise<SpaceSnapshot | null>
  removeRecentSpace(id: string): Promise<RecentSpaceEntry[]>
  getSpace(initial?: boolean): Promise<SpaceSnapshot | null>
  refreshSpace(): Promise<SpaceSnapshot | null>
  refreshExplorer(): Promise<SpaceSnapshot | null>
  loadSpaceDirectory(relativePath: string): Promise<SpaceSnapshot>
  searchSpacePaths(
    query: string,
    limit?: number,
    includeDirectories?: boolean
  ): Promise<SpacePathSearchHit[]>
  filterSpaceFiles(
    filter: ExplorerFileFilter,
    directory: string | null,
    respectGitignore?: boolean,
    calendarExecution?: ExplorerCalendarExecution,
    scope?: "loaded"
  ): Promise<SpaceTreeEntry[]>
  getExplorerFilterFields(): Promise<EidosFileFieldInfo[]>
  getExplorerFilterFields(consumer: {
    calendarQueryVersion: 2
    calendarWindowVersion?: 1
  }): Promise<ExplorerFilterFieldsResult>
  listExplorerFiles(query: ExplorerFilesQuery): Promise<ExplorerFilesPage>
  getExplorerFileThumbnail(
    request: ExplorerThumbnailRequest
  ): Promise<string | null>
  getExplorerEidosSummary(
    request: ExplorerSummaryRequest
  ): Promise<ExplorerEidosSummary | null>
  searchSpaceText(
    requestId: string,
    query: string,
    options?: TextSearchOptions
  ): Promise<TextSearchProgress>
  cancelTextSearch(requestId: string): Promise<void>
  onTextSearchProgress(
    listener: (progress: TextSearchProgress) => void
  ): () => void
  searchMarkdownNotes(
    query: string,
    limit?: number
  ): Promise<SpacePathSearchHit[]>
  onSpaceChanged(listener: (snapshot: SpaceSnapshot) => void): () => void
  onNavigationCommand(
    listener: (direction: EidosLiteNavigationDirection) => void
  ): () => void
  onWorkspaceShortcutCommand(
    listener: (
      command: EidosLiteShortcutCommand | "close-workspace-tab"
    ) => void
  ): () => void
  onClipboardCommand(
    listener: (command: EidosLiteClipboardCommand) => boolean
  ): () => void
  setClipboardCommandState(state: EidosLiteClipboardCommandState): void
  listTerminalShells(): Promise<EidosLiteTerminalShell[]>
  startTerminal(cols: number, rows: number): Promise<EidosLiteTerminalSession>
  writeTerminal(sessionId: string, data: string): void
  writeTerminalPath(sessionId: string, relativePath: string): Promise<void>
  resizeTerminal(sessionId: string, cols: number, rows: number): void
  closeTerminal(sessionId: string): Promise<void>
  onTerminalData(
    listener: (sessionId: string, data: string) => void
  ): () => void
  onTerminalExit(listener: (exit: EidosLiteTerminalExit) => void): () => void
  takeLaunchEidosFile(): Promise<string | null>
  onLaunchEidosFileAvailable(listener: () => void): () => void
  openEidosFile(relativePath: string): Promise<OpenEidosFileResult>
  openFileMetadata(directory: string | null): Promise<OpenEidosFileResult>
  refreshFileMetadata(): Promise<void>
  getBasicFileProperties(relativePath: string): Promise<{
    path: string
    /** Native absolute parent path, shared by the location label and clipboard. */
    locationPath: string
    extension: string
    size: number
    createdAtMs: number
    modifiedAtMs: number
  } | null>
  previewTextFile(relativePath: string): Promise<TextFilePreviewResult>
  browserCommand(command: BrowserCommand): Promise<void>
  onBrowserEvent(handler: (event: BrowserEvent) => void): () => void
  listBrowserExternalProfiles(): Promise<BrowserListProfilesResult>
  requestBrowserProfileAccess(
    source: BrowserExternalSourceKind
  ): Promise<BrowserRequestProfileAccessResult>
  openBrowserPrivacySettings(): Promise<boolean>
  importBrowserCookies(
    request: BrowserImportCookiesRequest
  ): Promise<BrowserImportCookiesResult>
  importBrowserCookieText(
    request: BrowserImportCookieTextRequest
  ): Promise<BrowserImportCookiesResult>
  clearBrowserSiteData(
    request: BrowserClearSiteDataRequest
  ): Promise<BrowserClearSiteDataResult>
  translationModels(
    request: TranslationModelsRequest
  ): Promise<TranslationStatus>
  onTranslationProgress?(
    listener: (progress: TranslationDownloadProgress) => void
  ): () => void
  browserTranslation(
    request: BrowserTranslationRequest
  ): Promise<TranslationStatus>
  openHtmlPreview(request: HtmlPreviewOpenRequest): Promise<string>
  onHtmlPreviewPointerDown(listener: () => void): () => void
  reloadHtmlPreview(previewId: string): Promise<void>
  closeHtmlPreview(previewId: string): Promise<void>
  saveTextFile(request: TextFileSaveRequest): Promise<TextFileSaveResult>
  importMarkdownImage(
    relativePath: string,
    file: File
  ): Promise<EidosLiteMarkdownImageAsset>
  importMarkdownFile(
    relativePath: string,
    file: File
  ): Promise<EidosLiteMarkdownImageAsset>
  resolveMarkdownImage(
    relativePath: string,
    markdownUrl: string
  ): Promise<EidosLiteMarkdownImageResolution | null>
  resolveMarkdownLink(
    owner: string,
    href: string
  ): Promise<SpaceTreeEntry | null>
  openMarkdownLink(owner: string, href: string): Promise<void>
  inspectEidosFileIssue(relativePath: string): Promise<EidosFileIssue | null>
  closeEidosFile(sessionId: string): Promise<void>
  createEidosFile(
    parentRelativePath: string | null,
    name: string,
    template?: "blank" | "files-index",
    contentFieldName?: string
  ): Promise<SpacePathMutationResult>
  createTextFile(
    parentRelativePath: string | null,
    name: string
  ): Promise<SpacePathMutationResult>
  createFolder(
    parentRelativePath: string | null,
    name: string
  ): Promise<SpacePathMutationResult>
  renamePath(
    relativePath: string,
    name: string
  ): Promise<SpacePathMutationResult>
  movePath(
    relativePath: string,
    targetDirectory: string | null
  ): Promise<SpacePathMutationResult>
  movePaths(
    relativePaths: string[],
    targetDirectory: string | null,
    clipboard?: SpacePathClipboardSources
  ): Promise<SpacePathsMutationResult>
  copyPath(
    relativePath: string,
    targetDirectory: string | null,
    clipboard?: SpacePathClipboardSources
  ): Promise<SpacePathMutationResult>
  preparePathClipboard(
    relativePaths: string[],
    mode?: "cut" | "copy"
  ): Promise<SpacePathClipboardSources>
  isPathClipboardCurrent(token: string): Promise<boolean>
  cancelPathClipboard(): void
  onFileClipboardStatus(
    listener: (status: EidosLiteFileClipboardStatus) => void
  ): () => void
  deletePath(relativePath: string): Promise<SpacePathMutationResult>
  importFiles(
    targetDirectory: string | null
  ): Promise<SpacePathMutationResult | null>
  selectEidosFileAssets(sessionId: string): Promise<FileEntry[]>
  importDroppedFiles(
    files: readonly File[],
    targetDirectory: string | null
  ): Promise<SpacePathMutationResult>
  importDroppedEidosFileAssets(
    sessionId: string,
    files: readonly File[],
    source?: "drop" | "paste"
  ): Promise<FileEntry[]>
  acquireRemoteEidosFileAsset(
    sessionId: string,
    uri: string,
    name?: string
  ): Promise<FileEntry>
  resolveEidosFileAsset(
    sessionId: string,
    entryId: string,
    purpose: AssetLease["purpose"],
    thumbnailSize?: EidosLiteThumbnailSize
  ): Promise<EidosLiteAssetResolution>
  resolveEidosFileUrlImage(
    sessionId: string,
    uri: string,
    purpose: UrlImageLease["purpose"]
  ): Promise<EidosLiteUrlImageResolution>
  releaseEidosFileAsset(sessionId: string, leaseId: string): Promise<void>
  activateEidosFileAsset(
    sessionId: string,
    leaseId: string,
    action: "open" | "download"
  ): Promise<void>
  selectCsvFile(): Promise<EidosLiteCsvSelection | null>
  releaseCsvFile(token: string): Promise<void>
  saveCsvFile(suggestedName: string, bytes: Uint8Array): Promise<boolean>
  callRuntime<M extends RuntimeMethod>(
    sessionId: string,
    method: M,
    args: RuntimeCalls[M]["args"],
    consumer?: { calendarQueryVersion?: 2; calendarWindowVersion?: 1 }
  ): Promise<RuntimeCalls[M]["result"]>
  enableVersioning(): Promise<SpaceSnapshot>
  getSpaceIgnoreRules(): Promise<SpaceIgnoreRules>
  saveSpaceIgnoreRules(rules: SpaceIgnoreRules): Promise<SpaceSnapshot>
  createCheckpoint(message?: string, paths?: string[]): Promise<SpaceSnapshot>
  getVersionChanges(limit?: number, after?: string): Promise<SpaceVersionDiff>
  getVersionHistory(
    limit?: number,
    after?: string
  ): Promise<SpaceVersionHistory>
  getFileHistory(path: string, cursor?: string): Promise<FileHistoryPage>
  restoreTextVersion(
    request: RestoreTextVersionRequest
  ): Promise<RestoreTextVersionResult>
  getVersionDiff(
    commitId: string,
    parentId?: string | null,
    limit?: number,
    after?: string
  ): Promise<SpaceVersionDiff>
  getVersionPathDiff(
    relativePath: string,
    commitId?: string | null,
    parentId?: string | null,
    tableName?: string,
    rowAfter?: string
  ): Promise<SpaceVersionDiff>
  cancelVersionReads(): Promise<void>
  getTrackedIgnoredPaths(
    limit?: number,
    after?: string
  ): Promise<GraftTrackedIgnoredPaths>
  untrackIgnoredPaths(expectedHead: string): Promise<SpaceSnapshot>
  getVersionTextDiff(
    commitId: string,
    parentId: string | null,
    path: string,
    previousPath?: string
  ): Promise<SpaceVersionTextContentDiff>
  getWorkingTextDiff(
    expectedHead: string | null,
    path: string,
    previousPath?: string
  ): Promise<SpaceVersionTextContentDiff>
  discardWorkingChanges(
    request: SpaceWorkingChangesDiscardRequest
  ): Promise<SpaceWorkingChangesDiscardResult>
  restoreCheckpoint(
    commitId: string,
    expectedHead: string
  ): Promise<SpaceSnapshot>
  getAccountStatus(): Promise<SyncAccountStatus>
  onAccountChanged(listener: (status: SyncAccountStatus) => void): () => void
  getSyncStatus(
    selection?: string | EidosSyncStatusPreview
  ): Promise<EidosSyncStatus>
  listCustomSyncServers(): Promise<EidosCustomSyncServer[]>
  saveCustomSyncServer(
    input: EidosCustomSyncServerInput
  ): Promise<EidosCustomSyncServer>
  removeCustomSyncServer(serverId: string): Promise<void>
  listCustomSyncRepositories(serverId: string): Promise<EidosSyncRepositoryList>
  beginSyncSignIn(): Promise<EidosSyncStatus>
  signOutSync(): Promise<EidosSyncStatus>
  getSyncPreflight(): Promise<EidosSyncPreflight>
  enableSync(
    approval: EidosSyncPreflightApproval,
    encryption?: EidosSyncPasswordInput,
    selection?: EidosSyncProviderSelection
  ): Promise<EidosSyncConnectionResponse>
  disconnectSync(switchTarget?: string): Promise<SpaceSnapshot | null>
  unlockSync(encryption: EidosSyncPasswordInput): Promise<EidosSyncStatus>
  forgetSyncUnlock(): Promise<EidosSyncStatus>
  getSyncPasswordSettings(): Promise<{
    available: boolean
    configured: boolean
  }>
  saveDefaultSyncPassword(input: EidosSyncPasswordInput): Promise<void>
  forgetDefaultSyncPassword(): Promise<void>
  listSyncRepositories(): Promise<EidosSyncRepositoryList>
  manageSyncRepository(
    request: EidosSyncRepositoryManagementRequest
  ): Promise<EidosSyncRepositoryStatus | null>
  cloneSyncRepository(
    remoteUrl: string,
    displayName?: string,
    encryption?: EidosSyncPasswordInput,
    selection?: EidosSyncProviderSelection
  ): Promise<EidosSyncCloneResponse>
  runSync(
    action?: EidosSyncAction,
    expectedSpaceId?: string
  ): Promise<EidosSyncRunResponse>
  setSyncDraftState(spaceId: string | null, pending: boolean): void
  onSyncPrepareMaterialization(
    listener: (token: string, spaceId: string) => void
  ): () => void
  onSyncReleaseMaterialization(listener: (token: string) => void): () => void
  replySyncMaterialization(token: string, allowed: boolean): void
  peerSync(
    action:
      | "start"
      | "status"
      | "stop"
      | "approve"
      | "reject"
      | "revoke"
      | "devices-start"
      | "devices-status"
      | "devices-stop"
      | "space-invite"
      | "devices-invite"
      | "devices-cancel-invite"
      | "devices-approve"
      | "devices-reject"
      | "devices-revoke"
      | "devices-open-space",
    deviceId?: string
  ): Promise<{
    running: boolean
    invitation?: string
    invitationId?: string
    qr?: string
    pending?: string
    devices: { id: string; name: string; lastSeenAt?: number }[]
    deviceName?: string
    serviceRunning?: boolean
    spaces?: { id: string; name: string }[]
    transfers?: PeerTransferDetail[]
    activity?: {
      device?: string
      state: "syncing" | "completed" | "review" | "failed"
      updatedAt: number
    }
  }>
  onSyncProgress(listener: (progress: EidosSyncProgress) => void): () => void
  getSyncQueueStatus(): Promise<EidosSyncQueueStatus | null>
  onSyncQueueChanged(
    listener: (status: EidosSyncQueueStatus) => void
  ): () => void
  copyLocalRecoverySpace(): Promise<EidosSyncRecoveryResult | null>
  cloneHostedRecoverySpace(
    encryption?: EidosSyncPasswordInput
  ): Promise<EidosSyncRecoveryResult | null>
  getSyncMergeStatus(): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  planSyncMerge(): Promise<EidosSyncMergeResponse<EidosSyncMergePlan>>
  applySyncMerge(
    request: EidosSyncMergeApplyRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  listSyncMergePaths(
    request: EidosSyncMergePathsRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergePathPage>>
  listSyncMergeConflicts(
    request: EidosSyncMergeConflictsRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeConflictPage>>
  readSyncMergeVersion(
    request: EidosSyncMergeVersionRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeContent>>
  diffSyncMergeSqlite(
    request: EidosSyncMergeSqliteDiffRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeSqliteDiff>>
  readSyncMergeSqlitePreview(
    request: EidosSyncMergeSqlitePreviewRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeSqlitePreview>>
  readSyncMergeSchemaPlan(
    request: EidosSyncMergeUnresolvePathRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeSchemaPlan>>
  resolveSyncMergeSchema(
    request: EidosSyncMergeSchemaRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  resolveSyncMergePath(
    request: EidosSyncMergeResolvePathRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  combineSyncMergePath(
    request: EidosSyncMergeUnresolvePathRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  resolveSyncMergeRow(
    request: EidosSyncMergeResolveRowRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  resolveSyncMergeCell(
    request: EidosSyncMergeResolveCellRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  resolveSyncMergeTable(
    request: EidosSyncMergeResolveTableRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  unresolveSyncMergePath(
    request: EidosSyncMergeUnresolvePathRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  writeSyncMergeText(
    request: EidosSyncMergeWriteTextRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  continueSyncMerge(
    request: EidosSyncMergeContinueRequest
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  abortSyncMerge(
    stateToken: string
  ): Promise<EidosSyncMergeResponse<EidosSyncMergeStatus>>
  openSyncHelp(destination: EidosSyncHelpDestination): Promise<void>
  publishFile(request: EidosPublishRequest): Promise<EidosPublishResponse>
  getPublishAccountStatus(): Promise<EidosPublishAccountStatus>
  managePublish(
    command: PublishManagementCommand
  ): Promise<PublishManagementData>
  collectPublishedForm(
    request: EidosPublishCollectRequest
  ): Promise<EidosPublishCollectResponse>
  listPublicationBindings(
    request?: EidosPublicationBindingsRequest
  ): Promise<EidosPublicationBinding[]>
  onPublishProgress(
    listener: (progress: EidosPublishProgress) => void
  ): () => void
  revealPath(relativePath: string): Promise<void>
  openPath(relativePath: string): Promise<void>
  copyPathText(
    relativePath: string,
    mode: EidosLitePathClipboardMode
  ): Promise<void>
}
