import type { PluginResult } from "../shared/plugins"
import { agentContributions, agentTabs } from "./agent/contributions"
import {
  AgentPanel,
  AgentPluginDetails,
  TurnReview,
  SessionPreview,
} from "./agent"
import { Globe } from "lucide-react"
import { WebLinkProvider } from "./web-links"
import { TranslationProvider } from "./translation"
import { SidebarBrowser } from "./sidebar-browser"
import {
  lazy,
  Suspense,
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react"
import { flushSync } from "react-dom"
import { AutomaticMaterializationFence } from "./automatic-materialization"
import { SpaceChanges } from "./space-changes"
import { SpaceActivityMenu } from "./space-activity-menu"
import { historySyncPresentation } from "./version-presentation"
import type { TreeExpansionActions } from "./tree-expansion-menu"
import {
  EIDOS_FILE_CALENDAR_TIME_ZONE_DATA,
  type EidosFileSnapshot,
} from "@eidos.space/eidos-file"
import type { ExplorerCalendarExecution } from "../shared/explorer-calendar"
import type { MarkdownEditorInternalLinkRequest } from "@eidos.space/markdown"
import {
  ArrowLeft,
  ArrowRight,
  Blocks,
  CircleAlert,
  Cloud,
  CloudDownload,
  Copy,
  Database,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  GitMerge,
  LoaderCircle,
  PanelLeft,
  RefreshCw,
  Settings,
  PanelRight,
  Puzzle,
  Plus,
  Files,
  History,
  ListChecks,
  SquareTerminal as DockTerminal,
  File as DockFile,
  SquareTerminal,
  Upload,
  X,
} from "lucide-react"
import { externalChangeAffectsEidosFile } from "./file-metadata-actions"
import { SPACE_FILE_METADATA_PATH } from "../shared/file-metadata"
import { SPARK_ACTIVATION_REQUIRED } from "../shared/spark"
import { WorkspaceHeading, WorkspaceSearchActions } from "./workspace-heading"
import { FileClipboardStatus } from "./file-clipboard-status"
import { SpaceSwitcher } from "./space-switcher"
import appLogo from "../../assets/logo.svg"
import { usePluginExplorer, PluginExplorerPanel } from "./plugin-explorer"
import { EXPLORER_SORT_STORAGE_KEY, readExplorerSort } from "./explorer-sort"
import {
  ALL_EXPLORER_FILES,
  countExplorerFilterRules,
  type ExplorerFileFilter,
} from "./explorer-file-filter"
import { useExplorerFileFilter } from "./use-explorer-file-filter"
import {
  EXPLORER_LAYOUT_STORAGE_KEY,
  readExplorerLayout,
} from "./explorer-layout"
import { SpaceFileGroups } from "./space-file-groups"
import { useExplorerClipboard } from "./use-explorer-clipboard"
import {
  ExplorerEntryContextMenuItems,
  ExplorerRootContextMenu,
} from "./explorer-context-menu"
import { ExplorerLayoutSwitch } from "./explorer-layout-switch"
import { ShortcutButton, ShortcutHints } from "./shortcut-hints"
import {
  EXPLORER_IGNORE_OPTIONS_STORAGE_KEY,
  readExplorerIgnoreOptions,
} from "./explorer-ignore-options"
import { PluginEditor } from "./plugin-editor"
import { fileViewRequest } from "./plugin-file-request"
import {
  PluginWorkspace,
  PluginPage,
  type PluginFileContextAction,
} from "./plugin-workspace"
import { PluginManager } from "./plugin-manager"
import { PublishManagement } from "./publish-management"
import { invalidatePublishCache } from "./publish-management-cache"
import { TerminalPluginDetails } from "./terminal-plugin-details"

import type { PluginOpenResult, PluginInstallIntent } from "../shared/plugins"
import {
  resolveTextSearchTarget,
  type TextSearchHit,
  type TextSearchTarget,
} from "../shared/text-search"

import type {
  EidosFileIssue,
  EidosLiteAppInfo,
  EidosLiteMarkdownEditingMode,
  EidosLiteMarkdownCompatibilityProfile,
  EidosLitePreferences,
  EidosLiteRecordOpenMode,
  EidosLiteTerminalLayout,
  EidosLiteUpdateStatus,
  EidosPublicationBinding,
  EidosSyncMergeStatus,
  EidosSyncQueueStatus,
  RecentSpaceEntry,
  SpacePathMutationResult,
  SpacePathClipboardSources,
  SpaceSnapshot,
  SpaceTreeEntry,
  TextFilePreviewResult,
} from "../shared/contracts"
import { isEidosLiteShortcutEnabled } from "../shared/built-in-plugins"
import {
  DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
  type EidosLiteKeyboardShortcuts,
  type EidosLiteShortcutCommand,
} from "../shared/keyboard-shortcuts"
import {
  DEFAULT_RENDERER_PREFERENCES,
  toggledAppearance,
  type ResolvedAppearance,
} from "./app-appearance"
import { useAppTheme } from "./use-app-theme"
import { FileRecoveryNotice } from "./file-recovery-notice"
import { fileTitlebarPresentation } from "./file-titlebar-presentation"
import { setSpacePathDragData } from "./space-path-drag"
import { isMarkdownTextFile } from "./text-editor-options"
import type { EidosFileWorkbench as EidosFileWorkbenchImplementation } from "./eidos-file-workbench"
import { IpcEidosFileDataSource } from "./ipc-data-source"
import {
  WorkspaceTabs,
  TabActions,
  WorkspaceFiles,
  useWorkspaceTabs,
  type WorkspaceTab,
  type TabDefinition,
} from "./workspace-tabs"

import {
  AddToChat,
  SelectionAction,
  tableReferenceTarget,
} from "./workbench/resources"
import { MessageSquarePlus } from "lucide-react"

import { useEidosLiteI18n } from "./i18n"
import {
  navigateMenu,
  trackMenuPointer,
  useContextMenuPosition,
} from "./menu-navigation"
import {
  canNavigateHistory,
  NAVIGATION_EVENT,
  closeRecordLocation,
  closeCurrentPage,
  initializeNavigationHistory,
  isVersionDiffNavigationLocation,
  pathMatchesPrefix,
  remapFileMetadataLocation,
  pushNavigationLocation,
  readNavigationHistory,
  replaceNavigationLocation,
  type NavigationLocation,
  type NavigationSnapshot,
  type VersionDiffNavigationLocation,
} from "./navigation-history"
import { RecentFilesEmptyState } from "./recent-files-empty-state"
import { textDraftLifecycle } from "./text-draft-lifecycle"
import { PendingEditSaveRegistry } from "./pending-edit-saves"
import { rendererPlatform } from "./renderer-platform"
import {
  missingMarkdownNotePath,
  resolveObsidianSpaceEntry,
} from "./obsidian-vault"
import { PathActionDialog, type PathDialogState } from "./path-action-dialog"
import { QuickOpen, type QuickOpenMode } from "./quick-open"
import {
  AgentProvider,
  useAgentWorkspace,
  useAgentNavigation,
  useSessionEvents,
  useAgentResources,
} from "./agent/provider"
import {
  isPublishableEntry,
  publishMenuAvailability,
  PublishPanel,
  type PublishAccountState,
  type PublishPanelSubmission,
} from "./publish-panel"
import {
  PublishTaskDock,
  updatePublishTaskProgress,
  type PublishTaskState,
} from "./publish-task-dock"
import {
  isSidebarUpdateVisible,
  SidebarUpdateAction,
} from "./sidebar-update-action"
import { findSpaceEntry, resolveSpaceEntry } from "./space-entry-resolution"
import {
  loadRecentFiles,
  rememberRecentFile,
  remapRecentFiles,
  storeRecentFiles,
  type RecentFileEntry,
} from "./recent-files"
import { blocksLocalInteraction } from "./space-operation-availability"
import { MediaFileMetadata, MediaFilePreview } from "./media-file-preview"
import {
  prepareTextFilePreview,
  TextFilePreview,
  type TextFileDraft,
} from "./text-file-preview"
import { SettingsPage } from "./settings-page"
import { useWhatsNew, WhatsNewPage, releaseVersion } from "./whats-new"
import { SidebarHelp } from "./sidebar-help"
import { GETTING_STARTED_ENABLED, useGuide } from "./onboarding/use-guide"
import { MobileGuide } from "./mobile-guide"
import type { VersionInspection } from "./version-change-tree"
import {
  workspaceShortcutAriaKeyShortcuts,
  workspaceShortcutForKeyboardEvent,
  workspaceShortcutLabel,
} from "./workspace-shortcuts"
import { resolveWorkbenchSurfaces } from "./workbench-layout"

const FEEDBACK_URL = "https://eidos.eidos.ink/feedback"
const pluginNameCache = new Map<string, string>()

let eidosFileWorkbenchModule:
  | Promise<{
      EidosFileWorkbench: typeof EidosFileWorkbenchImplementation
    }>
  | undefined

let LoadedEidosFileWorkbench:
  | typeof EidosFileWorkbenchImplementation
  | undefined

async function loadEidosFileWorkbench() {
  eidosFileWorkbenchModule ??= import("./eidos-file-workbench")
  const module = await eidosFileWorkbenchModule
  LoadedEidosFileWorkbench = module.EidosFileWorkbench
  return { default: module.EidosFileWorkbench }
}

const LazyEidosFileWorkbench = lazy(loadEidosFileWorkbench)
const GettingStarted = lazy(() => import("./onboarding/guide"))
const ExplorerFilterBar = lazy(async () => ({
  default: (await import("./explorer-filter-bar")).ExplorerFilterBar,
}))

function EidosFileWorkbench(
  props: ComponentProps<typeof LazyEidosFileWorkbench>
) {
  const Loaded = LoadedEidosFileWorkbench
  return Loaded ? <Loaded {...props} /> : <LazyEidosFileWorkbench {...props} />
}

const SpaceFileTree = lazy(async () => {
  const module = await import("./space-file-tree")
  return { default: module.SpaceFileTree }
})
const SyncPanel = lazy(async () => {
  const module = await import("./sync-entry")
  return { default: module.SyncEntry }
})
const SyncLocalVersionGate = lazy(async () => {
  const module = await import("./sync-panel")
  return { default: module.SyncLocalVersionGate }
})
const VersionPanel = lazy(async () => {
  const module = await import("./version-panel")
  return { default: module.VersionPanel }
})
const VersionDiffPreview = lazy(async () => {
  const module = await import("./version-panel")
  return { default: module.VersionDiffPreview }
})
const SyncMergeWorkbench = lazy(async () => {
  const module = await import("./sync-merge-workspace")
  return { default: module.SyncMergeWorkbench }
})
const TerminalPanel = lazy(async () => {
  const module = await import("./terminal-panel")
  return { default: module.TerminalPanel }
})
const FileSidebar = lazy(async () => {
  const module = await import("./file-sidebar")
  return { default: module.FileSidebar }
})
const FilePropertiesWindow = lazy(async () => {
  const module = await import("./file-properties-window")
  return { default: module.FilePropertiesWindow }
})

interface CachedFile {
  sessionId: string
  relativePath: string
  snapshot: EidosFileSnapshot
  source: IpcEidosFileDataSource
  tableId: string
  refreshToken?: number
}

interface RecentFileState {
  spaceId: string | null
  files: RecentFileEntry[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function navigationLocationForVersionInspection(
  inspection: VersionInspection
): VersionDiffNavigationLocation | null {
  const tableName =
    inspection.type === "table" ? inspection.table.name : undefined
  if (inspection.mode === "changes") {
    return {
      type: "version-diff",
      mode: "changes",
      path: inspection.change.path,
      ...(tableName ? { tableName } : {}),
    }
  }
  if (!inspection.commit) return null
  return {
    type: "version-diff",
    mode: "history",
    path: inspection.change.path,
    ...(tableName ? { tableName } : {}),
    commitId: inspection.commit.id,
    commitParent: inspection.commit.parent,
    comparisonParent: inspection.diff.from,
    ...(inspection.commit.parents
      ? { commitParents: inspection.commit.parents }
      : {}),
  }
}

interface TitlebarNavigationProps {
  collapsed: boolean
  canGoBack: boolean
  canGoForward: boolean
  onToggle(): void
  onBack(): void
  onForward(): void
}

function TitlebarNavigation({
  collapsed,
  canGoBack,
  canGoForward,
  onToggle,
  onBack,
  onForward,
}: TitlebarNavigationProps) {
  const { t } = useEidosLiteI18n()
  const label = collapsed
    ? t("Show Space Explorer")
    : t("Collapse Space Explorer")
  return (
    <nav
      className="titlebar-navigation"
      aria-label={t("Document navigation")}
      data-titlebar-navigation
    >
      <ShortcutButton
        command="toggle-sidebar"
        className="icon-button sidebar-toggle-button"
        data-sidebar-toggle={collapsed ? "open" : "close"}
        onClick={onToggle}
        aria-label={label}
      >
        <PanelLeft />
      </ShortcutButton>
      <button
        type="button"
        className="icon-button"
        data-navigation-action="back"
        onClick={onBack}
        aria-label={t("Go back")}
        title={t("Go back")}
        disabled={!canGoBack}
      >
        <ArrowLeft />
      </button>
      <button
        type="button"
        className="icon-button"
        data-navigation-action="forward"
        onClick={onForward}
        aria-label={t("Go forward")}
        title={t("Go forward")}
        disabled={!canGoForward}
      >
        <ArrowRight />
      </button>
    </nav>
  )
}

const DEFAULT_SIDEBAR_WIDTH = 280
const MIN_SIDEBAR_WIDTH = 208
const SIDEBAR_WIDTH_STORAGE_KEY = "eidos-lite:space-sidebar-width"
const SIDEBAR_COLLAPSED_STORAGE_KEY = "eidos-lite:space-sidebar-collapsed"
const RECORD_OPEN_MODE_STORAGE_KEY = "eidos-lite:record-open-mode"
const MIN_WORKBENCH_CONTENT_WIDTH = 360
const WORKBENCH_SEPARATOR_WIDTH = 12
// Read this legacy key when a user has only resized History or Sync before the
// right sidebar became a shared workbench region.
const UTILITY_PANEL_WIDTH_STORAGE_KEY = "eidos-lite:utility-panel-width"
const DEFAULT_TERMINAL_PANEL_HEIGHT = 256
const MIN_TERMINAL_PANEL_HEIGHT = 128
const MAX_TERMINAL_PANEL_HEIGHT = 640
const DEFAULT_TERMINAL_PANEL_WIDTH = 480
const MIN_TERMINAL_PANEL_WIDTH = 300
const DEFAULT_RIGHT_SIDEBAR_WIDTH = 370
const MIN_RIGHT_SIDEBAR_WIDTH = 288
const MIN_EDITOR_WORK_HEIGHT = 160
const TERMINAL_PANEL_HEIGHT_STORAGE_KEY = "eidos-lite:terminal-panel-height"
// Retain this key so side-split users keep their saved Terminal width.
const TERMINAL_PANEL_WIDTH_STORAGE_KEY = "eidos-lite:terminal-panel-width"
const RIGHT_SIDEBAR_WIDTH_STORAGE_KEY = "eidos-lite:right-sidebar-width"
const TERMINAL_PANEL_PLACEMENT_STORAGE_KEY =
  "eidos-lite:terminal-panel-placement"
const MAX_CACHED_FILES = 3

function clampSidebarWidth(
  width: number,
  maximum = Number.POSITIVE_INFINITY
): number {
  return Math.min(
    Math.max(MIN_SIDEBAR_WIDTH, maximum),
    Math.max(MIN_SIDEBAR_WIDTH, width)
  )
}

function maximumSidebarWidth(
  container: HTMLElement | null,
  rightSidebarVisible: boolean,
  rightSidebarWidth: number,
  terminalSideVisible: boolean,
  terminalPanelWidth: number
): number {
  if (!container) return Number.POSITIVE_INFINITY
  const reservedWidth =
    MIN_WORKBENCH_CONTENT_WIDTH +
    (terminalSideVisible
      ? WORKBENCH_SEPARATOR_WIDTH +
        Math.max(MIN_TERMINAL_PANEL_WIDTH, terminalPanelWidth)
      : 0) +
    (rightSidebarVisible
      ? WORKBENCH_SEPARATOR_WIDTH +
        Math.max(MIN_RIGHT_SIDEBAR_WIDTH, rightSidebarWidth)
      : 0)
  return Math.max(
    MIN_SIDEBAR_WIDTH,
    container.getBoundingClientRect().width - reservedWidth
  )
}

function storedSidebarWidth(): number {
  const stored = Number.parseInt(
    window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY) ?? "",
    10
  )
  return Number.isFinite(stored)
    ? clampSidebarWidth(stored)
    : DEFAULT_SIDEBAR_WIDTH
}

function storedSidebarCollapsed(): boolean {
  return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true"
}

function clampTerminalPanelHeight(
  height: number,
  maximum = MAX_TERMINAL_PANEL_HEIGHT
): number {
  return Math.min(
    Math.max(MIN_TERMINAL_PANEL_HEIGHT, maximum),
    Math.max(MIN_TERMINAL_PANEL_HEIGHT, height)
  )
}

function maximumTerminalPanelHeight(container: HTMLElement | null): number {
  if (!container) return MAX_TERMINAL_PANEL_HEIGHT
  return Math.min(
    MAX_TERMINAL_PANEL_HEIGHT,
    Math.max(
      MIN_TERMINAL_PANEL_HEIGHT,
      container.getBoundingClientRect().height - MIN_EDITOR_WORK_HEIGHT
    )
  )
}

function storedTerminalPanelHeight(): number {
  const stored = Number.parseInt(
    window.localStorage.getItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY) ?? "",
    10
  )
  return Number.isFinite(stored)
    ? clampTerminalPanelHeight(stored)
    : DEFAULT_TERMINAL_PANEL_HEIGHT
}

function clampRightSidebarWidth(
  width: number,
  maximum = Number.POSITIVE_INFINITY
): number {
  return Math.min(
    Math.max(MIN_RIGHT_SIDEBAR_WIDTH, maximum),
    Math.max(MIN_RIGHT_SIDEBAR_WIDTH, width)
  )
}

function clampTerminalPanelWidth(
  width: number,
  maximum = Number.POSITIVE_INFINITY
): number {
  return Math.min(
    Math.max(MIN_TERMINAL_PANEL_WIDTH, maximum),
    Math.max(MIN_TERMINAL_PANEL_WIDTH, width)
  )
}

function visibleSpaceSidebarWidth(container: HTMLElement): number {
  if (container.dataset.sidebarCollapsed === "true") return 0
  return (
    container
      .querySelector<HTMLElement>(".space-sidebar")
      ?.getBoundingClientRect().width ?? 0
  )
}

function maximumTerminalPanelWidth(
  container: HTMLElement | null,
  rightSidebarVisible: boolean,
  rightSidebarWidth: number
): number {
  if (!container) return Number.POSITIVE_INFINITY
  return Math.max(
    MIN_TERMINAL_PANEL_WIDTH,
    container.getBoundingClientRect().width -
      visibleSpaceSidebarWidth(container) -
      MIN_WORKBENCH_CONTENT_WIDTH -
      WORKBENCH_SEPARATOR_WIDTH -
      (rightSidebarVisible
        ? WORKBENCH_SEPARATOR_WIDTH +
          Math.max(MIN_RIGHT_SIDEBAR_WIDTH, rightSidebarWidth)
        : 0)
  )
}

function maximumRightSidebarWidth(
  container: HTMLElement | null,
  terminalSideVisible: boolean,
  terminalPanelWidth: number
): number {
  if (!container) return Number.POSITIVE_INFINITY
  return Math.max(
    MIN_RIGHT_SIDEBAR_WIDTH,
    container.getBoundingClientRect().width -
      visibleSpaceSidebarWidth(container) -
      MIN_WORKBENCH_CONTENT_WIDTH -
      WORKBENCH_SEPARATOR_WIDTH -
      (terminalSideVisible
        ? WORKBENCH_SEPARATOR_WIDTH +
          Math.max(MIN_TERMINAL_PANEL_WIDTH, terminalPanelWidth)
        : 0)
  )
}

function storedTerminalPanelWidth(): number {
  const stored = Number.parseInt(
    window.localStorage.getItem(TERMINAL_PANEL_WIDTH_STORAGE_KEY) ?? "",
    10
  )
  return Number.isFinite(stored)
    ? clampTerminalPanelWidth(stored)
    : DEFAULT_TERMINAL_PANEL_WIDTH
}

function storedRightSidebarWidth(): number {
  for (const key of [
    RIGHT_SIDEBAR_WIDTH_STORAGE_KEY,
    UTILITY_PANEL_WIDTH_STORAGE_KEY,
  ]) {
    const stored = Number.parseInt(window.localStorage.getItem(key) ?? "", 10)
    if (Number.isFinite(stored)) return clampRightSidebarWidth(stored)
  }
  return DEFAULT_RIGHT_SIDEBAR_WIDTH
}

function storedLegacyTerminalLayout(): EidosLiteTerminalLayout | null {
  const stored = window.localStorage.getItem(
    TERMINAL_PANEL_PLACEMENT_STORAGE_KEY
  )
  return stored === "right" ? "side" : stored === "bottom" ? "bottom" : null
}

function nextTerminalLayout(
  current: EidosLiteTerminalLayout
): EidosLiteTerminalLayout {
  return current === "bottom" ? "side" : "bottom"
}

function syncQueueLabel(status: EidosSyncQueueStatus | null): string {
  if (!status || status.state === "idle") return "Eidos Sync"
  if (status.state === "running") return "Syncing…"
  if (status.state === "pending") return "Sync queued"
  if (status.state === "retry-wait") return "Sync retry pending"
  return "Sync paused"
}

function parentPath(entry: SpaceTreeEntry | null): string | null {
  if (!entry) return null
  if (entry.kind === "directory") return entry.relativePath
  const parent = entry.relativePath.split("/").slice(0, -1).join("/")
  return parent || null
}

function hasUnloadedDirectories(entries: readonly SpaceTreeEntry[]): boolean {
  return entries.some(
    (entry) =>
      entry.kind === "directory" &&
      (entry.childrenLoaded === false ||
        hasUnloadedDirectories(entry.children ?? []))
  )
}

function Welcome({
  appInfo,
  opening,
  error,
  recents,
  onNew,
  onOpen,
  onOpenRecent,
  onRemoveRecent,
  onClone,
  onOpenSettings,
  pendingPluginName,
  onCopyDiagnostics,
  diagnosticsCopied,
}: {
  appInfo: EidosLiteAppInfo | null
  opening: boolean
  error: string | null
  recents: RecentSpaceEntry[]
  onNew(): void
  onOpen(): void
  onOpenRecent(id: string): void
  onRemoveRecent(id: string): void
  onClone(): void
  onOpenSettings(): void
  pendingPluginName?: string
  onCopyDiagnostics(): void
  diagnosticsCopied: boolean
}) {
  const { t } = useEidosLiteI18n()
  const platform = appInfo?.platform ?? rendererPlatform()
  return (
    <main
      className="welcome-shell"
      data-platform={platform}
      data-welcome-ready={appInfo ? "true" : "false"}
    >
      <header className="welcome-titlebar">
        <ShortcutHints
          macos={platform === "darwin"}
          shortcuts={DEFAULT_RENDERER_PREFERENCES.keyboardShortcuts}
        >
          <ShortcutButton
            command="settings"
            className="icon-button welcome-settings-button"
            onClick={onOpenSettings}
            aria-label={t("Settings")}
          >
            <Settings />
          </ShortcutButton>
        </ShortcutHints>
      </header>
      <div className="welcome-body">
        <section className="welcome-copy" aria-labelledby="welcome-title">
          <img className="welcome-logo" src={appLogo} alt="" />
          <h1 id="welcome-title">Eidos Lite</h1>
          <p className="welcome-version">
            {appInfo
              ? t("Version {version}", { version: appInfo.version })
              : ""}
          </p>
          <div className="welcome-actions">
            <button
              type="button"
              className="secondary-action"
              onClick={onOpen}
              disabled={opening}
            >
              {opening ? <LoaderCircle className="spin" /> : <FolderOpen />}
              {opening ? t("Opening Space…") : t("Open Space")}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={onClone}
              disabled={opening}
            >
              <CloudDownload /> {t("Open Synced Space")}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={onNew}
              disabled={opening}
            >
              <FolderPlus /> {t("New Space")}
            </button>
          </div>
          {pendingPluginName && (
            <p role="status">
              {t("Open a Space to install {plugin}.", {
                plugin: pendingPluginName,
              })}
            </p>
          )}
          {error ? (
            <p className="welcome-error" role="alert">
              <CircleAlert />
              {error}
            </p>
          ) : null}
        </section>
        <section className="welcome-recents" aria-label={t("Recent Spaces")}>
          <div className="recent-spaces">
            {recents.map((recent) => (
              <div className="recent-space" key={recent.id}>
                <button
                  type="button"
                  className="recent-space-open"
                  disabled={opening || !recent.available}
                  onClick={() => onOpenRecent(recent.id)}
                  title={recent.path}
                >
                  <FolderOpen />
                  <span>
                    <strong>{recent.name}</strong>
                    <small>
                      {recent.available ? recent.path : t("Folder unavailable")}
                    </small>
                  </span>
                </button>
                <button
                  type="button"
                  className="recent-space-remove"
                  onClick={() => onRemoveRecent(recent.id)}
                  aria-label={t("Remove {name} from recent Spaces", {
                    name: recent.name,
                  })}
                  title={t("Remove from recents")}
                >
                  <X />
                </button>
              </div>
            ))}
            {recents.length === 0 && (
              <div className="welcome-empty">
                <strong>{t("No recent Spaces")}</strong>
                <p>{t("Open a folder or create your first Space.")}</p>
              </div>
            )}
          </div>
        </section>
        <footer className="welcome-footer">
          <button
            type="button"
            className="secondary-action welcome-diagnostics"
            data-copy-diagnostics
            onClick={onCopyDiagnostics}
          >
            <Copy />
            {diagnosticsCopied
              ? t("Diagnostics copied")
              : t("Copy diagnostics")}
          </button>
        </footer>
      </div>
    </main>
  )
}

function WorkspaceApp({
  theme,
  onSpaceReplaced,
}: {
  theme: ResolvedAppearance
  onSpaceReplaced(): void
}) {
  const whatsNew = useWhatsNew()
  const { t, locale } = useEidosLiteI18n()
  const [appInfo, setAppInfo] = useState<EidosLiteAppInfo | null>(null)
  const platform = appInfo?.platform ?? rendererPlatform()
  const macos = platform === "darwin"
  const [menuOrders, setMenuOrders] = useState<
    NonNullable<EidosLitePreferences["menuOrders"]>
  >({})
  const saveMenuOrder = async (menu: "grid.cell", order: readonly string[]) => {
    const preferences = await window.eidosLite.updatePreferences({
      menuOrders: { ...menuOrders, [menu]: [...order] },
    })
    setMenuOrders(preferences.menuOrders ?? {})
  }
  const [keyboardShortcuts, setKeyboardShortcuts] =
    useState<EidosLiteKeyboardShortcuts>({
      ...DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
    })
  const [hideSystemFieldsInRecords, setHideSystemFieldsInRecords] =
    useState(false)
  const [experimentalTranslation, setExperimentalTranslation] = useState("")
  const [weekStartsOnMonday, setWeekStartsOnMonday] = useState(
    DEFAULT_RENDERER_PREFERENCES.weekStartsOnMonday
  )
  const [timeZone, setTimeZone] = useState(
    DEFAULT_RENDERER_PREFERENCES.timeZone
  )
  const [markdownFileEditingMode, setMarkdownFileEditingMode] =
    useState<EidosLiteMarkdownEditingMode>(
      DEFAULT_RENDERER_PREFERENCES.markdownFileEditingMode
    )
  const [htmlFileOpenMode, setHtmlFileOpenMode] = useState<
    "preview" | "source"
  >("preview")
  const [textPreviewHtmlMode, setTextPreviewHtmlMode] = useState<
    "preview" | "source"
  >("preview")
  const [markdownCompatibilityProfile, setMarkdownCompatibilityProfile] =
    useState<EidosLiteMarkdownCompatibilityProfile>(
      DEFAULT_RENDERER_PREFERENCES.markdownCompatibilityProfile
    )
  const [recordOpenMode, setRecordOpenMode] = useState<EidosLiteRecordOpenMode>(
    () => {
      try {
        return window.localStorage.getItem(RECORD_OPEN_MODE_STORAGE_KEY) ===
          "page"
          ? "page"
          : "panel"
      } catch {
        return "panel"
      }
    }
  )
  useEffect(() => {
    try {
      window.localStorage.setItem(RECORD_OPEN_MODE_STORAGE_KEY, recordOpenMode)
    } catch {
      // Opening records remains available when local storage is unavailable.
    }
  }, [recordOpenMode])
  const [terminalLayout, setTerminalLayout] = useState<EidosLiteTerminalLayout>(
    () =>
      storedLegacyTerminalLayout() ??
      DEFAULT_RENDERER_PREFERENCES.terminalLayout
  )
  const [loadedPlugins, setBuiltInPlugins] = useState<
    EidosLitePreferences["builtInPlugins"] | null
  >(null)
  const builtInPlugins =
    loadedPlugins ?? DEFAULT_RENDERER_PREFERENCES.builtInPlugins
  const agentPluginEnabled = loadedPlugins?.agent === true
  const [agentFirst, setAgentFirst] = useState(false)
  const [agentBackground, setAgentBackground] =
    useState<EidosLitePreferences["agentBackground"]>("tasks")
  const terminalPluginEnabled = builtInPlugins.terminal
  const dockShortcutLabel = workspaceShortcutLabel(
    "toggle-right-sidebar",
    macos,
    keyboardShortcuts
  )
  const terminalShortcutLabel = workspaceShortcutLabel(
    "toggle-terminal",
    macos,
    keyboardShortcuts
  )
  const terminalLayoutShortcutLabel = workspaceShortcutLabel(
    "toggle-terminal-position",
    macos,
    keyboardShortcuts
  )
  const [space, setSpace] = useState<SpaceSnapshot | null>(null)
  const { setFirstRun, ...guide } = useGuide(space?.id)
  const [initialSpaceOpening, setInitialSpaceOpening] = useState(true)
  const [startupFailure, setStartupFailure] = useState(false)
  const [cachedFiles, setCachedFiles] = useState<CachedFile[]>([])
  const cachedFilesRef = useRef(cachedFiles)
  cachedFilesRef.current = cachedFiles
  const [recentFileState, setRecentFileState] = useState<RecentFileState>({
    spaceId: null,
    files: [],
  })
  const [activeSession, setActiveSession] = useState<string | null>(null)
  const [textPreview, setTextPreview] = useState<TextFilePreviewResult | null>(
    null
  )
  const [textSaveStatusTarget, setTextSaveStatusTarget] =
    useState<HTMLSpanElement | null>(null)
  const textPreviewIdentity = useRef("")
  textPreviewIdentity.current = textPreview
    ? `${textPreview.relativePath}:${textPreview.type === "text" ? textPreview.revision : textPreview.modifiedAtMs}`
    : ""
  const materializedPreviewRequest = useRef(0)
  const [textPreviewEditingMode, setTextPreviewEditingMode] =
    useState<EidosLiteMarkdownEditingMode>(
      DEFAULT_RENDERER_PREFERENCES.markdownFileEditingMode
    )
  const [markdownNavigationTarget, setMarkdownNavigationTarget] = useState<{
    relativePath: string
    requestId: number
    heading?: string
    blockId?: string
    textSearch?: TextSearchTarget
  } | null>(null)
  const [fileSurfaceFocusRequestToken, setFileSurfaceFocusRequestToken] =
    useState(0)
  const [diffSurfaceFocusRequestToken, setDiffSurfaceFocusRequestToken] =
    useState(0)
  const [textFileDrafts, setTextFileDrafts] = useState<
    Record<string, TextFileDraft | undefined>
  >({})
  const [textPreviewReloadToken, setTextPreviewReloadToken] = useState(0)
  const [pluginEditor, setPluginEditor] = useState<
    | (NonNullable<PluginOpenResult["instance"]> & { relativePath: string })
    | null
  >(null)
  const [publishSiteId, setPublishSiteId] = useState<string | null>(null)
  const [workspaceTool, setWorkspaceTool] = useState<
    "plugins" | "publish" | null
  >(null)
  const pluginsVisible = workspaceTool !== null
  const setPluginsVisible = useCallback(
    (visible: boolean) => setWorkspaceTool(visible ? "plugins" : null),
    []
  )
  const [pluginInstallRequest, setPluginInstallRequest] =
    useState<PluginInstallIntent | null>(null)
  const pluginInstallSequence = useRef(0)
  const appliedPluginInstallSequence = useRef(0)
  const [pluginDetailId, setPluginDetailId] = useState<string | null>(null)
  const [pluginDetailName, setPluginDetailName] = useState<string | null>(null)
  const [pluginPage, setPluginPage] = useState<string | null>(null)
  const [sidebarPagesTarget, setSidebarPagesTarget] =
    useState<HTMLDivElement | null>(null)
  const [pluginPageTitle, setPluginPageTitle] = useState<{
    key: string
    label: string
  } | null>(null)
  const [pluginPageRevision, setPluginPageRevision] = useState(0)
  const navigatePluginPage = (key: string, reuse = false) => {
    setPluginsVisible(false)
    setPluginDetailId(null)
    setPluginDetailName(null)
    setPluginEditor(null)
    setPluginPage(key)
    if (!reuse || pluginPage !== key)
      setPluginPageRevision((value) => value + 1)
    recordNavigationLocation({ type: "plugin-page", key }, false)
  }
  useEffect(() => {
    setPluginEditor((current) =>
      current?.relativePath.toLowerCase().endsWith(".eidos") ||
      current?.relativePath === textPreview?.relativePath
        ? current
        : null
    )
  }, [textPreview?.relativePath])
  useEffect(() => {
    setPluginEditor(null)
    setPluginPage(null)
    setPluginPageTitle(null)
    setPluginDetailId(null)
    setPluginDetailName(null)
  }, [space?.id])
  const [openingSpace, setOpeningSpace] = useState(false)
  const [recentSpaces, setRecentSpaces] = useState<RecentSpaceEntry[]>([])
  const [busyFile, setBusyFile] = useState<string | null>(null)
  const [refreshingFiles, setRefreshingFiles] = useState(false)
  const [navigationSnapshot, setNavigationSnapshot] =
    useState<NavigationSnapshot | null>(null)
  const mergeLocation = navigationSnapshot?.location
  const agentRoute =
    typeof mergeLocation === "object" && mergeLocation?.type === "agent"
      ? mergeLocation
      : undefined
  const {
    agentPanel,
    setAgentPanel,
    sessionList,
    setSessionList,
    newSessionButton,
    startingSkill,
    setStartingSkill,
    chatHistory,
    leaveSessions,
    setSideHost,
  } = useAgentWorkspace(space?.id, agentPluginEnabled, agentRoute?.sessionId)
  const unavailableTabs = useMemo(
    () => [
      ...(!agentPluginEnabled ? [agentTabs] : []),
      ...(!terminalPluginEnabled ? [{ kinds: ["terminal"] }] : []),
    ],
    [agentPluginEnabled, terminalPluginEnabled]
  )
  const dock = useWorkspaceTabs(
    space?.id,
    agentRoute
      ? "chat:" + (agentRoute.page ?? agentRoute.sessionId ?? "new")
      : "files",
    unavailableTabs
  )
  const openPluginInSidebar = (
    resource: string,
    title: string,
    resultBinding?: PluginResult
  ) => dock.open({ kind: "plugin", resource, title, resultBinding })
  const changesTab = dock.sharedActive
  const changesOpen = dock.visible && !!changesTab && dock.active === changesTab
  const changesView = changesTab?.entry ?? changesTab?.kind ?? "changes"
  const versionPanelOpen =
    changesOpen && (changesView === "changes" || changesView === "history")
  const [latestTurn, setLatestTurn] = useState<string[]>([])
  const [reviewTurn, setReviewTurn] = useState<{
    ids: string[]
    path?: string
  }>()
  const changeScope = useState(false)
  const hasChangesTab = dock.tabs.some((tab) => tab.kind === "changes")
  useEffect(() => {
    if (!hasChangesTab) setReviewTurn(undefined)
  }, [hasChangesTab])
  useEffect(() => {
    setReviewTurn(undefined)
  }, [space?.id, agentRoute?.sessionId, agentPluginEnabled])
  const [sessionFiles, setSessionFiles] = useState<string[]>([])
  const [fileToolbar, setFileToolbar] = useState<HTMLDivElement | null>(null)
  const [chatSelection, setChatSelection] = useState<{
    path: string
    tableId: string
    rowIds: readonly string[]
  }>()
  const openChanges = useCallback(
    (entry = "changes") => {
      if (entry === "changes") setReviewTurn(undefined)
      const kind = entry === "clone" ? "sync" : entry
      dock.open({ kind, shared: true, entry })
    },
    [dock.open]
  )
  const openHistory = useCallback(() => openChanges("history"), [openChanges])
  const openSync = useCallback(
    (mode: "enable" | "clone" = "enable") =>
      openChanges(mode === "clone" ? "clone" : "sync"),
    [openChanges]
  )
  const reviewOrigin = useRef<typeof agentRoute>(undefined)
  useLayoutEffect(() => {
    reviewOrigin.current = undefined
  }, [space?.id])
  useLayoutEffect(() => {
    if (
      !isVersionDiffNavigationLocation(mergeLocation ?? null) &&
      !(typeof mergeLocation === "object" && mergeLocation?.type === "merge")
    )
      reviewOrigin.current = agentRoute
  }, [mergeLocation, space?.id])
  const sidebarFilePath =
    dock.visible && dock.active?.kind === "file" ? dock.active.resource : null
  const sidebarEditor = dock.active?.editor
  function selectSidebarEditor(editor: WorkspaceTab["editor"]) {
    if (sidebarFilePath && dock.active && editor)
      dock.open({ ...dock.active, editor })
  }
  const openFileProperties = useCallback((path: string) => {
    void window.eidosLite
      .openFileProperties(path)
      .catch((cause) => setError(errorMessage(cause)))
  }, [])
  const openFileInSidebar = useCallback(
    (path: string) => {
      dock.open({ kind: "file", resource: path, title: path.split("/").at(-1) })
    },
    [dock.open]
  )
  const sidebarSpaceId = space?.id
  useEffect(
    () =>
      window.eidosLite.onPluginOpenFileInSidebar?.((spaceId, relativePath) => {
        if (spaceId === sidebarSpaceId) openFileInSidebar(relativePath)
      }),
    [openFileInSidebar, sidebarSpaceId]
  )
  const releaseSidebarEidosFile = useCallback(async (sessionId: string) => {
    if (!cachedFilesRef.current.some((file) => file.sessionId === sessionId))
      await window.eidosLite.closeEidosFile(sessionId)
  }, [])
  const [quickOpen, setQuickOpen] = useState<{
    mode: QuickOpenMode
    initialQuery?: string
  } | null>(null)
  const quickOpenVisible = quickOpen !== null
  const [explorerSearchVisible, setExplorerSearchVisible] = useState(false)
  const [explorerFileFilter, setExplorerFileFilter] =
    useState<ExplorerFileFilter>(ALL_EXPLORER_FILES)
  const [explorerFilterVisible, setExplorerFilterVisible] = useState(false)
  const explorerFilterTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => setExplorerFilterVisible(false), [space?.id])
  useEffect(() => setExplorerFileFilter(ALL_EXPLORER_FILES), [space?.id])
  const [explorerSearchQuery, setExplorerSearchQuery] = useState("")
  useEffect(() => setExplorerSearchQuery(""), [space?.id])
  const [explorerSearchFocusToken, setExplorerSearchFocusToken] = useState(0)
  const searchEntryRef = useRef<HTMLButtonElement>(null)
  const [versionInspection, setVersionInspection] =
    useState<VersionInspection | null>(null)
  const [versionRouteError, setVersionRouteError] = useState<string | null>(
    null
  )
  const [welcomeClone, setWelcomeClone] = useState(false)
  const syncPanelMode =
    changesOpen && !versionPanelOpen
      ? changesView === "clone"
        ? "clone"
        : "enable"
      : null
  const [syncQueueStatus, setSyncQueueStatus] =
    useState<EidosSyncQueueStatus | null>(null)
  const [syncMergeStatus, setSyncMergeStatus] = useState<EidosSyncMergeStatus>({
    state: "none",
  })
  const [versionRefreshKey, setVersionRefreshKey] = useState(0)
  const [fileMaterializationKey, setFileMaterializationKey] = useState(0)
  const [automaticMaterializationLocked, setAutomaticMaterializationLocked] =
    useState(false)
  const [automaticSyncMode, setAutomaticSyncMode] = useState(
    DEFAULT_RENDERER_PREFERENCES.automaticSync
  )
  const [eidosPendingEdits, setEidosPendingEdits] = useState(false)
  const materializationSpaceId = useRef<string | null>(null)
  const automaticMaterializationFence = useMemo(
    () =>
      new AutomaticMaterializationFence((locked) => {
        flushSync(() => setAutomaticMaterializationLocked(locked))
      }),
    []
  )
  // Body-draft flushes registered by pending editors (#457). Editors without
  // a draft save never enter the registry and never gate navigation.
  const pendingEditSaves = useRef(new PendingEditSaveRegistry())
  // No host-level error surface here: the editor that owns the draft already
  // shows its own save failure, and a stale global error must never linger
  // after a later successful retry (#24/#26).
  const flushPendingEditSaves = useCallback(async (): Promise<boolean> => {
    if (!pendingEditSaves.current.hasSaves) return true
    return pendingEditSaves.current.flush()
  }, [])
  const updateEidosPendingEdit = useCallback(
    (
      editorId: string,
      pending: boolean,
      save?: (() => Promise<boolean>) | null
    ) => {
      const edits = automaticMaterializationFence.pending
      if (pending) edits.add(editorId)
      else edits.delete(editorId)
      pendingEditSaves.current.update(editorId, pending, save)
      setEidosPendingEdits(edits.size > 0)
    },
    [automaticMaterializationFence]
  )
  useLayoutEffect(() => {
    automaticMaterializationFence.connect()
    return () => automaticMaterializationFence.dispose()
  }, [automaticMaterializationFence])
  const [externalFileRefreshToken, setExternalFileRefreshToken] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [fileIssue, setFileIssue] = useState<EidosFileIssue | null>(null)
  const [sidebarWidth, setSidebarWidth] = useState(storedSidebarWidth)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    storedSidebarCollapsed
  )
  const [terminalPanelOpen, setTerminalPanelOpen] = useState(false)
  const [terminalPanelInitialized, setTerminalPanelInitialized] =
    useState(false)
  const [terminalPanelHeight, setTerminalPanelHeight] = useState(
    storedTerminalPanelHeight
  )
  const [terminalPanelWidth, setTerminalPanelWidth] = useState(
    storedTerminalPanelWidth
  )
  const [rightSidebarWidth, setRightSidebarWidth] = useState(
    storedRightSidebarWidth
  )
  const terminalPanelVisible =
    terminalPluginEnabled &&
    terminalPanelOpen &&
    !(dock.visible && dock.active?.kind === "terminal")
  const [inspectorHost, setInspectorHost] = useState<HTMLDivElement | null>(
    null
  )
  const [terminalPanelResizing, setTerminalPanelResizing] = useState(false)
  const [rightSidebarResizing, setRightSidebarResizing] = useState(false)
  const workbenchRef = useRef<HTMLDivElement>(null)
  const terminalToggleRef = useRef<HTMLButtonElement>(null)
  const acceptedTerminalPreferencesRef = useRef<Pick<
    EidosLitePreferences,
    "builtInPlugins" | "terminalLayout"
  > | null>(null)
  const [updateStatus, setUpdateStatus] =
    useState<EidosLiteUpdateStatus | null>(null)

  const [selectedEntry, setSelectedEntry] = useState<SpaceTreeEntry | null>(
    null
  )
  const [treeRevealToken, setTreeRevealToken] = useState(0)
  const [explorerLayout, setExplorerLayout] = useState(() =>
    readExplorerLayout(window.localStorage)
  )
  useEffect(() => {
    try {
      window.localStorage.setItem(EXPLORER_LAYOUT_STORAGE_KEY, explorerLayout)
    } catch {
      /* Layout remains usable without storage. */
    }
  }, [explorerLayout])
  const [explorerSort, setExplorerSort] = useState(() =>
    readExplorerSort(window.localStorage)
  )
  const [explorerIgnoreOptions, setExplorerIgnoreOptions] = useState(() =>
    readExplorerIgnoreOptions(window.localStorage)
  )
  useEffect(() => {
    try {
      window.localStorage.setItem(
        EXPLORER_IGNORE_OPTIONS_STORAGE_KEY,
        JSON.stringify(explorerIgnoreOptions)
      )
    } catch {
      /* The current view remains usable without persistent preferences. */
    }
  }, [explorerIgnoreOptions])
  useEffect(() => {
    try {
      window.localStorage.setItem(
        EXPLORER_SORT_STORAGE_KEY,
        JSON.stringify(explorerSort)
      )
    } catch {
      /* Sorting remains available when preferences cannot be saved. */
    }
  }, [explorerSort])
  const [explorerFolder, setExplorerFolder] = useState<{
    spaceId: string
    path: string
  } | null>(null)
  const folderNavigationRef = useRef(0)
  useEffect(() => {
    folderNavigationRef.current += 1
    setExplorerFolder(null)
  }, [space?.id])
  const explorerDirectoryEntry =
    space && explorerFolder?.spaceId === space.id
      ? findSpaceEntry(space.entries, explorerFolder.path)
      : null
  const explorerDirectory =
    explorerDirectoryEntry?.kind === "directory"
      ? explorerDirectoryEntry.relativePath
      : null
  const explorerCalendarExecution = useMemo<ExplorerCalendarExecution>(
    () => ({
      calendarQueryVersion: 2,
      calendarWindowVersion: 1,
      calendar: {
        timeZone:
          timeZone === "system"
            ? Intl.DateTimeFormat().resolvedOptions().timeZone
            : timeZone,
        timeZoneData: EIDOS_FILE_CALENDAR_TIME_ZONE_DATA,
        weekStartsOn: weekStartsOnMonday ? 1 : 0,
      },
    }),
    [timeZone, weekStartsOnMonday]
  )
  const filteredExplorer = useExplorerFileFilter(
    space?.id ?? "",
    explorerDirectory,
    explorerFileFilter,
    explorerDirectory
      ? (explorerDirectoryEntry?.children ?? [])
      : (space?.entries ?? []),
    space?.externalChangePaths ?? space?.materializedPaths ?? undefined,
    explorerSearchVisible && !!explorerSearchQuery.trim(),
    explorerIgnoreOptions.respectGitignore,
    explorerCalendarExecution
  )
  const [titleHovered, setTitleHovered] = useState(false)
  const [titleAltPressed, setTitleAltPressed] = useState(false)
  const titleDragStartedRef = useRef(false)
  useEffect(() => {
    if (!titleHovered) return
    const update = (event: KeyboardEvent) => setTitleAltPressed(event.altKey)
    const reset = () => setTitleAltPressed(false)
    window.addEventListener("keydown", update)
    window.addEventListener("keyup", update)
    window.addEventListener("blur", reset)
    return () => {
      window.removeEventListener("keydown", update)
      window.removeEventListener("keyup", update)
      window.removeEventListener("blur", reset)
    }
  }, [titleHovered])
  const titleActionRef = useRef({ path: "", spaceId: "", sidebarPath: "" })
  const [pluginFileActions, setPluginFileActions] = useState<
    PluginFileContextAction[]
  >([])
  const invokePluginFileActionRef = useRef<
    (key: string, filePath: string) => void
  >(() => {})
  const handlePluginFileActions = useCallback(
    (
      actions: PluginFileContextAction[],
      invoke: (key: string, filePath: string) => void
    ) => {
      setPluginFileActions(actions)
      invokePluginFileActionRef.current = invoke
    },
    []
  )
  useEffect(() => {
    setPluginFileActions([])
    invokePluginFileActionRef.current = () => {}
  }, [space?.id])
  const [contextMenu, setContextMenu] = useState<{
    sidebarTab?: WorkspaceTab
    entry: SpaceTreeEntry
    entries: SpaceTreeEntry[]
    x: number
    y: number
    expansionActions?: TreeExpansionActions
  } | null>(null)
  const [rootClipboardMenu, setRootClipboardMenu] = useState<{
    x: number
    y: number
  } | null>(null)
  const [treeExpansionActions, setTreeExpansionActions] =
    useState<TreeExpansionActions | null>(null)
  const entryContextMenuRef = useRef<HTMLDivElement>(null)
  useContextMenuPosition(entryContextMenuRef, contextMenu)
  const entryMenuReturnFocus = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const menu = entryContextMenuRef.current
    if (!menu) return
    if (!menu.contains(document.activeElement)) {
      entryMenuReturnFocus.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
    }
    menu.focus({ preventScroll: true })
  }, [contextMenu])
  useEffect(() => {
    setContextMenu(null)
    setRootClipboardMenu(null)
  }, [space?.id, explorerDirectory])
  const [publishPanel, setPublishPanel] = useState<{
    entry: SpaceTreeEntry
    siteName?: string
    binding?: EidosPublicationBinding
    x: number
    y: number
  } | null>(null)
  const [publishTask, setPublishTask] = useState<PublishTaskState | null>(null)
  const [publishTaskExpanded, setPublishTaskExpanded] = useState(false)
  const [publicationBindings, setPublicationBindings] = useState<
    EidosPublicationBinding[]
  >([])
  const [publishAccountState, setPublishAccountState] =
    useState<PublishAccountState>("checking")
  const [publishAccountId, setPublishAccountId] = useState<string | null>(null)
  const [pathDialog, setPathDialog] = useState<PathDialogState | null>(null)
  const [pathMutationBusy, setPathMutationBusy] = useState(false)
  const [treeRenameRequest, setTreeRenameRequest] = useState<{
    treePath: string
    nonce: number
  } | null>(null)
  const [diagnosticsCopied, setDiagnosticsCopied] = useState(false)
  const fileOpenInFlight = useRef(false)
  const navigationSnapshotRef = useRef<NavigationSnapshot | null>(null)

  const refreshPublicationBindings = useCallback(async () => {
    if (!space || publishAccountState !== "signed-in") {
      setPublicationBindings([])
      return []
    }
    try {
      const bindings = await window.eidosLite.listPublicationBindings()
      setPublicationBindings(bindings)
      return bindings
    } catch {
      setPublicationBindings([])
      return []
    }
  }, [publishAccountState, space?.id])

  const refreshPublishAccountState = useCallback(async () => {
    try {
      const status = await window.eidosLite.getAccountStatus()
      setPublishAccountId(
        status.state === "signed-in" ? (status.user?.id ?? null) : null
      )
      setPublishAccountState(status.state)
    } catch {
      setPublishAccountState("unavailable")
      setPublishAccountId(null)
    }
  }, [])

  useEffect(() => {
    void refreshPublishAccountState()
    return window.eidosLite.onAccountChanged((status) => {
      setPublishAccountId(
        status.state === "signed-in" ? (status.user?.id ?? null) : null
      )
      setPublishAccountState(status.state)
    })
  }, [refreshPublishAccountState])

  useEffect(() => {
    void refreshPublicationBindings()
  }, [refreshPublicationBindings])

  const collectPublicationBinding = useCallback(
    async (binding: EidosPublicationBinding) => {
      const response = await window.eidosLite.collectPublishedForm({
        requestId: crypto.randomUUID(),
        relativePath: binding.relativePath,
        publicationId: binding.publicationId,
      })
      await refreshPublicationBindings()
      return response
    },
    [refreshPublicationBindings]
  )

  const startPublish = useCallback(
    (
      entry: SpaceTreeEntry,
      anchorX: number,
      anchorY: number,
      options: PublishPanelSubmission
    ) => {
      const requestId = crypto.randomUUID()
      setPublishPanel(null)
      setPublishTaskExpanded(false)
      setPublishTask({
        requestId,
        entry,
        anchorX,
        anchorY,
        slug: options.slug,
        status: "running",
        progress: {
          requestId,
          kind: "stage",
          message: "starting Publish",
        },
      })
      void window.eidosLite
        .publishFile({
          requestId,
          relativePath: entry.relativePath,
          slug: options.slug,
          ...(entry.kind === "directory" ? { site: true } : {}),
          accessMode: options.accessMode,
          branding: options.branding,
          ...(options.pluginView ? { pluginView: options.pluginView } : {}),
          ...(options.formView ? { formView: options.formView } : {}),
          ...(options.formRespondentAccess
            ? { formRespondentAccess: options.formRespondentAccess }
            : {}),
          ...(typeof options.formAllowMultipleResponses === "boolean"
            ? {
                formAllowMultipleResponses: options.formAllowMultipleResponses,
              }
            : {}),
          ...(options.password ? { password: options.password } : {}),
        })
        .then((response) => {
          if (response.ok) {
            void refreshPublicationBindings()
            if (appInfo?.services.publishOrigin && publishAccountId)
              invalidatePublishCache(
                appInfo.services.publishOrigin,
                publishAccountId
              )
          }
          setPublishTask((current) => {
            if (!current || current.requestId !== requestId) return current
            return response.ok
              ? {
                  ...current,
                  status: "succeeded",
                  result: response.result,
                  failure: undefined,
                }
              : {
                  ...current,
                  status: "failed",
                  failure: response.failure,
                  result: undefined,
                }
          })
        })
        .catch((cause: unknown) => {
          setPublishTask((current) =>
            !current || current.requestId !== requestId
              ? current
              : {
                  ...current,
                  status: "failed",
                  failure: {
                    code: "publish-failed",
                    message:
                      cause instanceof Error ? cause.message : String(cause),
                  },
                  result: undefined,
                }
          )
        })
    },
    [
      refreshPublicationBindings,
      appInfo?.services.publishOrigin,
      publishAccountId,
    ]
  )

  useEffect(() => {
    const acceptPreferences = (preferences: EidosLitePreferences) => {
      setAutomaticSyncMode(preferences.automaticSync)
      const previousTerminalPreferences = acceptedTerminalPreferencesRef.current
      const legacyLayout = previousTerminalPreferences
        ? null
        : storedLegacyTerminalLayout()
      const resolvedTerminalLayout =
        legacyLayout && preferences.terminalLayout === "bottom"
          ? legacyLayout
          : preferences.terminalLayout
      acceptedTerminalPreferencesRef.current = {
        builtInPlugins: preferences.builtInPlugins,
        terminalLayout: resolvedTerminalLayout,
      }
      if (legacyLayout) {
        if (resolvedTerminalLayout === preferences.terminalLayout) {
          window.localStorage.removeItem(TERMINAL_PANEL_PLACEMENT_STORAGE_KEY)
        } else {
          void window.eidosLite
            .updatePreferences({ terminalLayout: resolvedTerminalLayout })
            .then(() =>
              window.localStorage.removeItem(
                TERMINAL_PANEL_PLACEMENT_STORAGE_KEY
              )
            )
            .catch((cause) => setError(errorMessage(cause)))
        }
      }
      setKeyboardShortcuts(preferences.keyboardShortcuts)
      setMenuOrders(preferences.menuOrders ?? {})
      setWeekStartsOnMonday(preferences.weekStartsOnMonday)
      setHideSystemFieldsInRecords(
        preferences.hideSystemFieldsInRecords === true
      )
      setExperimentalTranslation(
        preferences.experimentalTranslation
          ? (preferences.translationSource ?? "en") +
              ":" +
              (preferences.translationTarget ?? "zh")
          : ""
      )
      setTimeZone(preferences.timeZone)
      setMarkdownFileEditingMode(preferences.markdownFileEditingMode)
      setHtmlFileOpenMode(preferences.htmlFileOpenMode ?? "preview")
      setMarkdownCompatibilityProfile(preferences.markdownCompatibilityProfile)
      setTerminalLayout(resolvedTerminalLayout)
      setBuiltInPlugins(preferences.builtInPlugins)
      setAgentFirst(preferences.agentFirst === true)
      setAgentBackground(preferences.agentBackground)
      if (!preferences.builtInPlugins.terminal) {
        setTerminalPanelOpen(false)
        setTerminalPanelInitialized(false)
      }
    }
    void window.eidosLite.getPreferences().then(acceptPreferences)
    return window.eidosLite.onPreferencesChanged(acceptPreferences)
  }, [])

  useEffect(
    () =>
      window.eidosLite.onPublishProgress((progress) => {
        setPublishTask((current) =>
          updatePublishTaskProgress(current, progress)
        )
      }),
    []
  )

  useEffect(() => {
    let active = true
    let receivedChange = false
    const unsubscribe = window.eidosLite.onUpdateStatusChanged((status) => {
      receivedChange = true
      if (active) setUpdateStatus(status)
    })
    void window.eidosLite.getUpdateStatus().then(
      (status) => {
        if (active && !receivedChange) setUpdateStatus(status)
      },
      () => undefined
    )
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const recordNavigationLocation = useCallback(
    (location: NavigationLocation, restore = true) => {
      const current = navigationSnapshotRef.current
      const spaceId = space?.id
      if (!current || !spaceId) return
      const next = pushNavigationLocation(current, spaceId, location)
      navigationSnapshotRef.current = next
      setNavigationSnapshot(next)
      window.dispatchEvent(
        new CustomEvent(NAVIGATION_EVENT, { detail: { restore } })
      )
    },
    [space?.id]
  )

  const goToPluginsList = useCallback(() => {
    setPluginInstallRequest(null)
    setPluginsVisible(true)
    setPluginPage(null)
    setPluginDetailId(null)
    setPluginDetailName(null)
    recordNavigationLocation({ type: "plugins" })
  }, [recordNavigationLocation])

  const handleSelectPlugin = useCallback(
    (id: string | null, name?: string | null) => {
      setPluginsVisible(true)
      setPluginPage(null)
      setPluginDetailId(id)
      if (!id) {
        setPluginDetailName(null)
      } else {
        const resolvedName = name ?? pluginNameCache.get(id) ?? null
        setPluginDetailName(resolvedName)
        if (name) {
          pluginNameCache.set(id, name)
        }
      }
      recordNavigationLocation(
        id ? { type: "plugins", pluginId: id } : { type: "plugins" }
      )
    },
    [recordNavigationLocation]
  )

  const handlePluginUninstalled = useCallback(
    (id: string) => {
      const current = navigationSnapshotRef.current
      const location = current?.location
      if (
        !space ||
        !current ||
        typeof location !== "object" ||
        location?.type !== "plugins" ||
        location.pluginId !== id
      )
        return

      setPluginInstallRequest(null)
      setPluginDetailId(null)
      setPluginDetailName(null)
      const next = replaceNavigationLocation(current, space.id, {
        type: "plugins",
      })
      navigationSnapshotRef.current = next
      setNavigationSnapshot(next)
    },
    [space?.id]
  )

  useEffect(() => {
    let active = true
    const receive = () => {
      void window.eidosLite
        .getPluginInstallIntent?.()
        .then((intent) => {
          if (
            !active ||
            !intent ||
            intent.sequence <= pluginInstallSequence.current
          )
            return
          pluginInstallSequence.current = intent.sequence
          setPluginInstallRequest(intent)
          void window.eidosLite
            .acknowledgePluginInstallIntent(intent.sequence)
            .catch(() => {})
        })
        .catch((cause: unknown) => {
          if (active) setError(errorMessage(cause))
        })
    }
    const stop = window.eidosLite.onPluginInstallIntent?.(receive)
    receive()
    return () => {
      active = false
      stop?.()
    }
  }, [])

  const updateRecentFiles = useCallback(
    (update: (files: readonly RecentFileEntry[]) => RecentFileEntry[]) => {
      const spaceId = space?.id
      if (!spaceId) return
      setRecentFileState((current) => {
        const files = update(
          current.spaceId === spaceId
            ? current.files
            : loadRecentFiles(window.localStorage, spaceId)
        )
        storeRecentFiles(window.localStorage, spaceId, files)
        return { spaceId, files }
      })
    },
    [space?.id]
  )

  const rememberOpenedEntry = useCallback(
    (entry: SpaceTreeEntry) => {
      if (entry.kind === "directory") return
      updateRecentFiles((files) => rememberRecentFile(files, entry))
      if (
        space?.id &&
        !entry.relativePath
          .split("/")
          .some((part) => part === ".eidos" || part === ".graft")
      )
        void window.eidosLite
          .reportFileOpened?.(space.id, entry.relativePath)
          .catch(console.error)
    },
    [updateRecentFiles, space?.id]
  )

  const updateRecentFilePaths = useCallback(
    (sourcePath: string, destinationPath: string | null) => {
      updateRecentFiles((files) =>
        remapRecentFiles(files, sourcePath, destinationPath)
      )
      const current = navigationSnapshotRef.current
      if (!current || !space) return
      const location = remapFileMetadataLocation(
        current.location,
        sourcePath,
        destinationPath
      )
      if (location === current.location) return
      const next = replaceNavigationLocation(current, space.id, location)
      navigationSnapshotRef.current = next
      setNavigationSnapshot(next)
    },
    [updateRecentFiles, space?.id]
  )

  const invalidateCachedSessions = useCallback((sessionIds: string[]) => {
    if (sessionIds.length === 0) return
    const invalidated = new Set(sessionIds)
    setCachedFiles((current) =>
      current.filter((file) => !invalidated.has(file.sessionId))
    )
    setActiveSession((current) =>
      current && invalidated.has(current) ? null : current
    )
  }, [])

  const acceptedSnapshotRef = useRef<SpaceSnapshot | null>(null)
  const acceptSpaceSnapshot = useCallback(
    (snapshot: SpaceSnapshot) => {
      const previous = acceptedSnapshotRef.current
      if (
        previous?.id === snapshot.id &&
        previous.sequence !== undefined &&
        snapshot.sequence !== undefined &&
        snapshot.sequence < previous.sequence
      )
        return
      acceptedSnapshotRef.current = snapshot
      if (
        materializationSpaceId.current &&
        materializationSpaceId.current !== snapshot.id
      ) {
        automaticMaterializationFence.dispose()
        automaticMaterializationFence.connect()
        setAutomaticMaterializationLocked(false)
        setEidosPendingEdits(false)
        pendingEditSaves.current.clear()
      }
      materializationSpaceId.current = snapshot.id
      setSpace(snapshot)
      const activeIssue = snapshot.fileIssues?.find(
        (issue) => issue.sessionId === activeSession
      )
      if (activeIssue) setFileIssue(activeIssue)
      invalidateCachedSessions(snapshot.invalidatedSessionIds)
    },
    [activeSession, invalidateCachedSessions, automaticMaterializationFence]
  )

  const refreshCachedEidosFiles = useCallback(
    async (
      snapshot: SpaceSnapshot,
      shouldRefresh: (file: CachedFile) => boolean = () => true
    ) => {
      acceptSpaceSnapshot(snapshot)
      const invalidated = new Set(snapshot.invalidatedSessionIds)
      const candidates = cachedFiles.filter(
        (file) => !invalidated.has(file.sessionId) && shouldRefresh(file)
      )
      const results = await Promise.allSettled(
        candidates.map(async (file) => ({
          sessionId: file.sessionId,
          source: file.source,
          snapshot: await file.source.getSnapshot(),
        }))
      )
      const refreshed = new Map(
        results.flatMap((result) =>
          result.status === "fulfilled"
            ? [[result.value.sessionId, result.value] as const]
            : []
        )
      )
      // An admitted automatic receive started with clean shared editors. If a
      // replacement cannot reopen, retire that cached editor instead of letting
      // it write its stale rows into the newly materialized Runtime.
      if (automaticMaterializationFence.locked) {
        invalidateCachedSessions(
          results.flatMap((result, index) =>
            result.status === "rejected" ? [candidates[index]!.sessionId] : []
          )
        )
      }
      setCachedFiles((current) =>
        current.flatMap((file) => {
          if (invalidated.has(file.sessionId)) return []
          const next = refreshed.get(file.sessionId)
          if (!next || next.source !== file.source) return [file]
          return [
            {
              ...file,
              snapshot: next.snapshot,
              refreshToken: (file.refreshToken ?? 0) + 1,
              tableId: next.snapshot.tables.some(
                (table) => table.table.id === file.tableId
              )
                ? file.tableId
                : (next.snapshot.tables[0]?.table.id ?? file.tableId),
            },
          ]
        })
      )
      const failure = results.find((result) => result.status === "rejected")
      if (failure?.status === "rejected") {
        setError(
          `Space files changed, but an open Eidos File could not refresh. ${errorMessage(failure.reason)}`
        )
      }
      return refreshed.size > 0
    },
    [
      acceptSpaceSnapshot,
      cachedFiles,
      automaticMaterializationFence,
      invalidateCachedSessions,
    ]
  )

  const refreshMaterializedFiles = useCallback(
    async (
      snapshot: SpaceSnapshot,
      materializedPaths: readonly string[] | null = null
    ) => {
      // Sync and merge materialization return an authoritative Space snapshot.
      // Keep the shell's Graft/Sync relationship and open file snapshots in
      // step with the files that were replaced on disk.
      const refreshed = await refreshCachedEidosFiles(
        snapshot,
        (file) =>
          materializedPaths === null ||
          (materializedPaths.length > 0 &&
            externalChangeAffectsEidosFile(
              file.relativePath,
              materializedPaths,
              file.snapshot
            ))
      )
      if (refreshed) setFileMaterializationKey((current) => current + 1)
      const materialized = materializedPaths ? new Set(materializedPaths) : null
      // Input can arrive after a non-interruptible local apply began, including
      // while this preview read is pending. Keep every draft and its original
      // revision so the refreshed editor exposes the existing save conflict.
      if (
        textPreview &&
        (!materialized || materialized.has(textPreview.relativePath))
      ) {
        const request = ++materializedPreviewRequest.current
        const identity = textPreviewIdentity.current
        const stillCurrent = () =>
          request === materializedPreviewRequest.current &&
          identity === textPreviewIdentity.current &&
          titleActionRef.current.spaceId === snapshot.id &&
          titleActionRef.current.path === textPreview.relativePath
        try {
          const preview = await window.eidosLite.previewTextFile(
            textPreview.relativePath
          )
          await prepareTextFilePreview(preview, textPreviewEditingMode)
          if (!stillCurrent()) return
          setTextPreview(preview)
        } catch {
          if (!stillCurrent()) return
          if (textDraftLifecycle.getDraft(textPreview.relativePath)) return
          // Discarding a newly added or renamed file can intentionally remove
          // the path that was being previewed. Return to the Space landing
          // state instead of keeping stale text or surfacing a false error.
          setTextPreview(null)
        }
      }
    },
    [refreshCachedEidosFiles, textPreview, textPreviewEditingMode]
  )

  const refreshExternallyChangedEidosFiles = useCallback(
    async (snapshot: SpaceSnapshot, changedPaths: readonly string[]) => {
      await refreshCachedEidosFiles(snapshot, (file) =>
        externalChangeAffectsEidosFile(
          file.relativePath,
          changedPaths,
          file.snapshot
        )
      )
    },
    [refreshCachedEidosFiles]
  )

  useEffect(() => {
    let active = true
    let receivedSpace = false
    void window.eidosLite
      .getAppInfo()
      .then(setAppInfo, (cause) => setError(errorMessage(cause)))
    const startupSpace = window.eidosLite.getSpace(true)
    void startupSpace.then(
      (snapshot) => {
        if (!active) return
        if (snapshot && !receivedSpace) acceptSpaceSnapshot(snapshot)
        setInitialSpaceOpening(false)
      },
      (cause) => {
        if (active) {
          setError(errorMessage(cause))
          setStartupFailure(true)
          setInitialSpaceOpening(false)
        }
      }
    )
    const recent = window.eidosLite.listRecentSpaces()
    void recent.then(setRecentSpaces, (cause) => setError(errorMessage(cause)))
    // Only a fresh welcome screen should lead into the tour. A restored
    // workspace can arrive before its recent history is available.
    void Promise.all([startupSpace, recent]).then(
      ([initialSpace, entries]) => {
        if (active)
          setFirstRun(
            (initial) => initial ?? (!initialSpace && !entries.length)
          )
      },
      () => {
        if (active) setFirstRun(false)
      }
    )
    const stop = window.eidosLite.onSpaceChanged((snapshot) => {
      receivedSpace = true
      setInitialSpaceOpening(false)
      if (snapshot.materializedPaths !== undefined) {
        void automaticMaterializationFence.trackRefresh(
          refreshMaterializedFiles(snapshot, snapshot.materializedPaths)
        )
        return
      }
      if (snapshot.externalChangePaths !== undefined) {
        void refreshExternallyChangedEidosFiles(
          snapshot,
          snapshot.externalChangePaths
        )
        return
      }
      acceptSpaceSnapshot(snapshot)
    })
    return () => {
      active = false
      stop()
    }
  }, [
    acceptSpaceSnapshot,
    refreshExternallyChangedEidosFiles,
    refreshMaterializedFiles,
    setFirstRun,
  ])

  useEffect(() => {
    if (!space) {
      setSyncQueueStatus(null)
      return
    }
    let active = true
    void window.eidosLite.getSyncQueueStatus().then(
      (status) => {
        if (active) setSyncQueueStatus(status)
      },
      (cause) => {
        if (active) setError(errorMessage(cause))
      }
    )
    const unsubscribe = window.eidosLite.onSyncQueueChanged((status) => {
      if (active && status.spaceId === space.id) setSyncQueueStatus(status)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [space?.id])

  const activeFile =
    cachedFiles.find((file) => file.sessionId === activeSession) ?? null
  const activeDocumentPath =
    activeFile?.relativePath ?? textPreview?.relativePath ?? null
  const activeDocumentEntry = useMemo(
    () =>
      activeDocumentPath && space
        ? findSpaceEntry(space.entries, activeDocumentPath)
        : null,
    [activeDocumentPath, space?.entries]
  )
  useEffect(() => {
    const path =
      activeDocumentPath === SPACE_FILE_METADATA_PATH
        ? null
        : activeDocumentPath
    void window.eidosLite
      .selectFileProperties?.(path)
      .catch((cause) => setError(errorMessage(cause)))
  }, [activeDocumentPath, space?.id])
  useEffect(
    () =>
      window.eidosLite.onFilePropertiesChanged?.(() => {
        setExternalFileRefreshToken((token) => token + 1)
        const cached = cachedFilesRef.current.find(
          (file) => file.relativePath === SPACE_FILE_METADATA_PATH
        )
        if (cached)
          void cached.source
            .getSnapshot()
            .then((snapshot) =>
              setCachedFiles((files) =>
                files.map((file) =>
                  file.sessionId === cached.sessionId
                    ? { ...file, snapshot }
                    : file
                )
              )
            )
            .catch((cause) => setError(errorMessage(cause)))
      }),
    []
  )

  useEffect(() => {
    if (!space || typeof window.eidosLite.getSyncMergeStatus !== "function") {
      setSyncMergeStatus({ state: "none" })
      return
    }
    let active = true
    void window.eidosLite.getSyncMergeStatus().then(
      (response) => {
        if (!active || !response.ok) return
        setSyncMergeStatus(response.value)
        if (response.value.state === "merging") {
          openSync()
        } else {
          const location = navigationSnapshotRef.current?.location
          if (typeof location === "object" && location?.type === "merge") {
            // The repository event can finish a merge before its inspector's
            // IPC callback returns. Reconcile the route from durable status too.
            if (reviewOrigin.current && agentPluginEnabled)
              recordNavigationLocation(reviewOrigin.current)
            else recordNavigationLocation(activeDocumentPath)
            openSync()
            void window.eidosLite.refreshSpace().then(
              (snapshot) => {
                if (active && snapshot) acceptSpaceSnapshot(snapshot)
              },
              () => undefined
            )
          }
        }
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [
    space?.id,
    space?.graft.changeToken,
    activeDocumentPath,
    recordNavigationLocation,
    acceptSpaceSnapshot,
  ])

  useEffect(() => {
    setActiveSession(null)
    setTextPreview(null)
    setTextFileDrafts({})
    textDraftLifecycle.release()
  }, [space?.id])

  useEffect(() => {
    const spaceId = space?.id ?? null
    setRecentFileState({
      spaceId,
      files: spaceId ? loadRecentFiles(window.localStorage, spaceId) : [],
    })
  }, [space?.id])

  useEffect(() => {
    if (!contextMenu && !rootClipboardMenu) return
    const close = () => {
      setContextMenu(null)
      setRootClipboardMenu(null)
    }
    const unsubscribePreviewPointer =
      window.eidosLite.onHtmlPreviewPointerDown(close)
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close()
    }
    window.addEventListener("pointerdown", close)
    window.addEventListener("keydown", closeOnEscape)
    return () => {
      window.removeEventListener("pointerdown", close)
      window.removeEventListener("keydown", closeOnEscape)
      unsubscribePreviewPointer()
    }
  }, [contextMenu, rootClipboardMenu])

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth))
  }, [sidebarWidth])

  useEffect(() => {
    window.localStorage.setItem(
      SIDEBAR_COLLAPSED_STORAGE_KEY,
      String(sidebarCollapsed)
    )
  }, [sidebarCollapsed])

  useEffect(() => {
    window.localStorage.setItem(
      TERMINAL_PANEL_HEIGHT_STORAGE_KEY,
      String(terminalPanelHeight)
    )
  }, [terminalPanelHeight])

  useEffect(() => {
    window.localStorage.setItem(
      TERMINAL_PANEL_WIDTH_STORAGE_KEY,
      String(terminalPanelWidth)
    )
  }, [terminalPanelWidth])

  useEffect(() => {
    window.localStorage.setItem(
      RIGHT_SIDEBAR_WIDTH_STORAGE_KEY,
      String(rightSidebarWidth)
    )
  }, [rightSidebarWidth])

  const recentFiles =
    recentFileState.spaceId === space?.id ? recentFileState.files : []
  const spaceTreeIncomplete = space
    ? hasUnloadedDirectories(space.entries)
    : false
  const pluginExplorerState = {
    rootDirectory: explorerDirectory,
    activePath: activeDocumentPath,
    sort: explorerSort,
  }
  const pluginExplorer = usePluginExplorer(space?.id, pluginExplorerState)
  titleActionRef.current = {
    path: activeDocumentPath ?? "",
    spaceId: space?.id ?? "",
    sidebarPath: sidebarFilePath ?? "",
  }
  const activeDocumentDirty = Boolean(
    activeDocumentPath && textFileDrafts[activeDocumentPath]
  )
  const auxiliaryView = versionPanelOpen
    ? ("history" as const)
    : syncPanelMode
      ? ("sync" as const)
      : dock.visible && dock.active
        ? sidebarFilePath
          ? ("file-preview" as const)
          : ("workspace" as const)
        : null
  const mobileGuideOpen =
    typeof mergeLocation === "object" && mergeLocation?.type === "mobile-guide"
  const helpPageOpen = mobileGuideOpen || whatsNew.open
  const recordLocation =
    typeof mergeLocation === "object" && mergeLocation?.type === "record"
      ? mergeLocation
      : null
  const mergeInitialPath =
    typeof mergeLocation === "object" && mergeLocation?.type === "merge"
      ? mergeLocation.path
      : undefined
  const mergeInitialTable =
    typeof mergeLocation === "object" && mergeLocation?.type === "merge"
      ? mergeLocation.tableName
      : undefined
  const mergeWorkbenchOpen =
    mergeInitialPath !== undefined && syncMergeStatus.state === "merging"
  const versionDiffRouteOpen = isVersionDiffNavigationLocation(
    navigationSnapshot?.location ?? null
  )
  const workbenchSurfaces = resolveWorkbenchSurfaces({
    terminalLayout,
    terminalVisible: terminalPanelVisible,
    auxiliaryView,
    diffOpen: versionDiffRouteOpen,
    mergeOpen: mergeWorkbenchOpen,
  })
  const historyVisible = workbenchSurfaces.right === "history"
  const dockVisible = workbenchSurfaces.right !== null && !mergeWorkbenchOpen
  useEffect(() => {
    function tabShortcut(e: KeyboardEvent) {
      if (
        !space ||
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        pathDialog ||
        quickOpenVisible ||
        mergeWorkbenchOpen ||
        versionDiffRouteOpen ||
        mobileGuideOpen ||
        document.querySelector("dialog[open]")
      )
        return
      if (
        dockVisible &&
        e.ctrlKey &&
        !e.metaKey &&
        e.key === "Tab" &&
        dock.active
      ) {
        e.preventDefault()
        const tabs = dock.tabs
        const index = tabs.indexOf(dock.active)
        dock.open(
          tabs[(index + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length]
        )
      }
    }
    window.addEventListener("keydown", tabShortcut, true)
    return () => window.removeEventListener("keydown", tabShortcut, true)
  }, [
    space,
    macos,
    dock,
    dockVisible,
    pathDialog,
    quickOpenVisible,
    mergeWorkbenchOpen,
    versionDiffRouteOpen,
    mobileGuideOpen,
  ])
  const dockTerminal =
    dockVisible && dock.active?.kind === "terminal" && terminalPluginEnabled
  const rightSidebarVisible = workbenchSurfaces.right !== null
  const editorSurfaceVisible = workbenchSurfaces.content === "file"
  const sessionMode =
    agentPluginEnabled &&
    !!agentRoute &&
    editorSurfaceVisible &&
    !pluginsVisible &&
    !pluginPage &&
    !helpPageOpen
  const terminalSurfaceVisible = workbenchSurfaces.terminal !== null
  const terminalSideVisible = workbenchSurfaces.terminal === "side"

  useEffect(() => {
    if (!rightSidebarVisible) return
    const fitRightSidebar = () => {
      const maximum = maximumRightSidebarWidth(
        workbenchRef.current,
        terminalSideVisible,
        terminalPanelWidth
      )
      setRightSidebarWidth((current) =>
        clampRightSidebarWidth(current, maximum)
      )
    }
    const frame = window.requestAnimationFrame(fitRightSidebar)
    window.addEventListener("resize", fitRightSidebar)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener("resize", fitRightSidebar)
    }
  }, [
    rightSidebarVisible,
    sidebarCollapsed,
    sidebarWidth,
    terminalPanelWidth,
    terminalSideVisible,
  ])

  useEffect(() => {
    if (!terminalSideVisible) return
    const fitTerminalPanel = () => {
      const maximum = maximumTerminalPanelWidth(
        workbenchRef.current,
        rightSidebarVisible,
        rightSidebarWidth
      )
      setTerminalPanelWidth((current) =>
        clampTerminalPanelWidth(current, maximum)
      )
    }
    const frame = window.requestAnimationFrame(fitTerminalPanel)
    window.addEventListener("resize", fitTerminalPanel)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener("resize", fitTerminalPanel)
    }
  }, [
    rightSidebarVisible,
    rightSidebarWidth,
    sidebarCollapsed,
    sidebarWidth,
    terminalSideVisible,
  ])

  const updateTextFileDraft = useCallback(
    (relativePath: string, draft: TextFileDraft | null) => {
      textDraftLifecycle.update(relativePath, draft)
      setTextFileDrafts((current) => {
        if (draft) return { ...current, [relativePath]: draft }
        if (!(relativePath in current)) return current
        const next = { ...current }
        delete next[relativePath]
        return next
      })
    },
    []
  )

  useEffect(() => {
    // Include drafts in background tabs. Tag the report with its Space so a
    // delayed report from a released Space cannot admit a replacement Space.
    window.eidosLite.setSyncDraftState?.(
      space?.id ?? null,
      Object.keys(textFileDrafts).length > 0 || eidosPendingEdits
    )
  }, [space?.id, textFileDrafts, eidosPendingEdits])

  useEffect(() => {
    const api = window.eidosLite
    if (!api.onSyncPrepareMaterialization) return
    const stopPrepare = api.onSyncPrepareMaterialization((token, spaceId) => {
      api.replySyncMaterialization(
        token,
        automaticMaterializationFence.prepare(token, space?.id ?? null, spaceId)
      )
    })
    const stopRelease = api.onSyncReleaseMaterialization((token) => {
      void automaticMaterializationFence.release(token, async () => {
        // A local apply may succeed before the main-process shell snapshot
        // fails. No materialized event then arrives. Refresh explicitly before
        // admitting input; if it still cannot read, retire the clean editors.
        try {
          const snapshot = await api.refreshSpace()
          if (!snapshot || snapshot.id !== space?.id)
            throw new Error("The Space changed while refreshing Sync")
          await refreshMaterializedFiles(snapshot)
        } catch (cause) {
          setCachedFiles([])
          setActiveSession(null)
          setError(
            `Space files changed, but the editor could not refresh. Reopen the file to continue. ${errorMessage(cause)}`
          )
        }
      })
    })
    return () => {
      stopPrepare()
      stopRelease()
    }
  }, [automaticMaterializationFence, space?.id, refreshMaterializedFiles])

  useEffect(() => {
    const api = window.eidosLite
    if (!api.onTextDraftPrepareClose) return
    let preparing = false
    const release = () => {
      textDraftLifecycle.release()
      document.getElementById("root")?.removeAttribute("inert")
    }
    const unsubscribe = api.onTextDraftPrepareClose((token) => {
      if (preparing) return
      preparing = true
      document.getElementById("root")?.setAttribute("inert", "")
      void textDraftLifecycle
        .prepare({
          choose: api.chooseTextDraftClose,
          save: api.saveTextFile,
          saved: (relativePath, result) => {
            if (result.status === "saved") {
              updateTextFileDraft(relativePath, null)
              setTextPreview((current) =>
                current?.relativePath === relativePath ? result.file : current
              )
              setTextPreviewReloadToken((current) => current + 1)
              setPluginEditor(null)
            }
          },
        })
        .then((allowed) => {
          if (!allowed) release()
          api.replyTextDraftClose(token, allowed)
        })
        .catch((cause) => {
          setError(errorMessage(cause))
          release()
          api.replyTextDraftClose(token, false)
        })
        .finally(() => {
          preparing = false
        })
    })
    const unsubscribeRelease = api.onTextDraftReleaseClose(release)
    return () => {
      unsubscribe()
      unsubscribeRelease()
      release()
    }
  }, [updateTextFileDraft])

  const startSidebarResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (sidebarCollapsed || event.button !== 0) return
      event.preventDefault()
      const startX = event.clientX
      const pointerId = event.pointerId
      const resizer = event.currentTarget
      const container = resizer.parentElement
      const maximum = maximumSidebarWidth(
        container,
        rightSidebarVisible,
        rightSidebarWidth,
        terminalSideVisible,
        terminalPanelWidth
      )
      const startWidth = clampSidebarWidth(
        container
          ? resizer.getBoundingClientRect().right -
              container.getBoundingClientRect().left
          : sidebarWidth,
        maximum
      )
      resizer.setPointerCapture(pointerId)
      document.documentElement.classList.add("resizing-space-sidebar")

      let dragWidth = startWidth
      const applyDragWidth = (width: number) => {
        dragWidth = width
        container?.style.setProperty("--space-sidebar-width", `${width}px`)
        container?.style.setProperty(
          "--space-sidebar-track-width",
          `${width}px`
        )
        resizer.setAttribute("aria-valuenow", String(width))
      }
      const move = (pointerEvent: PointerEvent) => {
        applyDragWidth(
          clampSidebarWidth(startWidth + pointerEvent.clientX - startX, maximum)
        )
      }
      const cleanup = () => {
        document.documentElement.classList.remove("resizing-space-sidebar")
        window.removeEventListener("pointermove", move)
        window.removeEventListener("pointerup", stop)
        window.removeEventListener("pointercancel", stop)
        resizer.removeEventListener("lostpointercapture", cleanup)
        setSidebarWidth(dragWidth)
      }
      const stop = () => {
        cleanup()
        if (resizer.hasPointerCapture(pointerId)) {
          resizer.releasePointerCapture(pointerId)
        }
      }
      window.addEventListener("pointermove", move)
      window.addEventListener("pointerup", stop)
      window.addEventListener("pointercancel", stop)
      resizer.addEventListener("lostpointercapture", cleanup)
    },
    [
      rightSidebarVisible,
      rightSidebarWidth,
      sidebarCollapsed,
      sidebarWidth,
      terminalPanelWidth,
      terminalSideVisible,
    ]
  )

  const adjustSidebarWidth = useCallback(
    (delta: number, container: HTMLElement | null) => {
      const maximum = maximumSidebarWidth(
        container,
        rightSidebarVisible,
        rightSidebarWidth,
        terminalSideVisible,
        terminalPanelWidth
      )
      setSidebarWidth((current) =>
        clampSidebarWidth(clampSidebarWidth(current, maximum) + delta, maximum)
      )
    },
    [
      rightSidebarVisible,
      rightSidebarWidth,
      terminalPanelWidth,
      terminalSideVisible,
    ]
  )

  const startTerminalPanelResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      const pointerId = event.pointerId
      const resizer = event.currentTarget
      const container = resizer.parentElement
      const side = terminalLayout === "side"
      const startPosition = side ? event.clientX : event.clientY
      const maximum = side
        ? maximumTerminalPanelWidth(
            container,
            rightSidebarVisible,
            rightSidebarWidth
          )
        : maximumTerminalPanelHeight(container)
      const terminalPanel =
        container?.querySelector<HTMLElement>(".terminal-panel")
      const startSize = side
        ? clampTerminalPanelWidth(
            terminalPanel?.getBoundingClientRect().width ?? terminalPanelWidth,
            maximum
          )
        : clampTerminalPanelHeight(
            terminalPanel?.getBoundingClientRect().height ??
              terminalPanelHeight,
            maximum
          )
      resizer.setPointerCapture(pointerId)
      flushSync(() => setTerminalPanelResizing(true))
      document.documentElement.classList.add("resizing-terminal-panel")

      const move = (pointerEvent: PointerEvent) => {
        if (side) {
          setTerminalPanelWidth(
            clampTerminalPanelWidth(
              startSize + pointerEvent.clientX - startPosition,
              maximum
            )
          )
          return
        }
        setTerminalPanelHeight(
          clampTerminalPanelHeight(
            startSize + startPosition - pointerEvent.clientY,
            maximum
          )
        )
      }
      const cleanup = () => {
        document.documentElement.classList.remove("resizing-terminal-panel")
        window.removeEventListener("pointermove", move)
        window.removeEventListener("pointerup", stop)
        window.removeEventListener("pointercancel", stop)
        resizer.removeEventListener("lostpointercapture", cleanup)
        setTerminalPanelResizing(false)
      }
      const stop = () => {
        cleanup()
        if (resizer.hasPointerCapture(pointerId)) {
          resizer.releasePointerCapture(pointerId)
        }
      }
      window.addEventListener("pointermove", move)
      window.addEventListener("pointerup", stop)
      window.addEventListener("pointercancel", stop)
      resizer.addEventListener("lostpointercapture", cleanup)
    },
    [
      rightSidebarVisible,
      rightSidebarWidth,
      terminalLayout,
      terminalPanelHeight,
      terminalPanelWidth,
    ]
  )

  const adjustTerminalPanelHeight = useCallback(
    (delta: number, container: HTMLElement | null) => {
      const maximum = maximumTerminalPanelHeight(container)
      setTerminalPanelHeight((current) =>
        clampTerminalPanelHeight(current + delta, maximum)
      )
    },
    []
  )

  const adjustTerminalPanelWidth = useCallback(
    (delta: number, container: HTMLElement | null) => {
      const maximum = maximumTerminalPanelWidth(
        container,
        rightSidebarVisible,
        rightSidebarWidth
      )
      setTerminalPanelWidth((current) =>
        clampTerminalPanelWidth(current + delta, maximum)
      )
    },
    [rightSidebarVisible, rightSidebarWidth]
  )

  const startRightSidebarResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      const pointerId = event.pointerId
      const resizer = event.currentTarget
      const container = resizer.parentElement
      const startX = event.clientX
      const maximumWidth = maximumRightSidebarWidth(
        container,
        terminalSideVisible,
        terminalPanelWidth
      )
      const startWidth = clampRightSidebarWidth(
        container
          ? container.getBoundingClientRect().right -
              resizer.getBoundingClientRect().right
          : rightSidebarWidth,
        maximumWidth
      )
      resizer.setPointerCapture(pointerId)
      flushSync(() => setRightSidebarResizing(true))
      document.documentElement.classList.add("resizing-right-sidebar")

      const move = (pointerEvent: PointerEvent) => {
        setRightSidebarWidth(
          clampRightSidebarWidth(
            startWidth + startX - pointerEvent.clientX,
            maximumWidth
          )
        )
      }
      const cleanup = () => {
        document.documentElement.classList.remove("resizing-right-sidebar")
        window.removeEventListener("pointermove", move)
        window.removeEventListener("pointerup", stop)
        window.removeEventListener("pointercancel", stop)
        resizer.removeEventListener("lostpointercapture", cleanup)
        setRightSidebarResizing(false)
      }
      const stop = () => {
        cleanup()
        if (resizer.hasPointerCapture(pointerId)) {
          resizer.releasePointerCapture(pointerId)
        }
      }
      window.addEventListener("pointermove", move)
      window.addEventListener("pointerup", stop)
      window.addEventListener("pointercancel", stop)
      resizer.addEventListener("lostpointercapture", cleanup)
    },
    [rightSidebarWidth, terminalPanelWidth, terminalSideVisible]
  )

  const adjustRightSidebarWidth = useCallback(
    (delta: number, container: HTMLElement | null) => {
      const maximum = maximumRightSidebarWidth(
        container,
        terminalSideVisible,
        terminalPanelWidth
      )
      setRightSidebarWidth((current) =>
        clampRightSidebarWidth(
          clampRightSidebarWidth(current, maximum) + delta,
          maximum
        )
      )
    },
    [terminalPanelWidth, terminalSideVisible]
  )

  const copyDiagnostics = useCallback(async () => {
    try {
      await window.eidosLite.copyDiagnostics()
      setDiagnosticsCopied(true)
      window.setTimeout(() => setDiagnosticsCopied(false), 2_000)
    } catch (cause) {
      setError(`Could not copy diagnostics. ${errorMessage(cause)}`)
    }
  }, [])

  const bindSpace = useCallback(
    async (open: () => Promise<SpaceSnapshot | null>) => {
      setOpeningSpace(true)
      setError(null)
      try {
        const opened = await open()
        if (opened) {
          if (space && opened.id !== space.id) onSpaceReplaced()
          else acceptSpaceSnapshot(opened)
        }
        setRecentSpaces(await window.eidosLite.listRecentSpaces())
      } catch (cause) {
        setError(errorMessage(cause))
      } finally {
        setOpeningSpace(false)
      }
    },
    [acceptSpaceSnapshot, space, onSpaceReplaced]
  )

  const openSpace = useCallback(
    () => bindSpace(() => window.eidosLite.openSpace()),
    [bindSpace]
  )

  const newSpace = useCallback(
    () => bindSpace(() => window.eidosLite.newSpace()),
    [bindSpace]
  )

  const openRecentSpace = useCallback(
    (id: string) => bindSpace(() => window.eidosLite.openRecentSpace(id)),
    [bindSpace]
  )

  const removeRecentSpace = useCallback(async (id: string) => {
    try {
      setRecentSpaces(await window.eidosLite.removeRecentSpace(id))
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }, [])

  const openEntry = useCallback(
    async (
      entry: SpaceTreeEntry,
      options: {
        recordHistory?: boolean
        tableId?: string
        fileOpenMode?: EidosLiteMarkdownEditingMode | "preview"
        formViewId?: string
        pluginEditor?: string
        metadataDirectory?: string
        preview?: TextFilePreviewResult
      } = {}
    ): Promise<boolean> => {
      if (entry.kind === "directory") return false
      if (fileOpenInFlight.current) return false
      // Switching files must flush a pending record body draft first; a
      // failed save keeps the current file/record open (#457).
      if (!(await flushPendingEditSaves())) return false
      // Restoring the underlying editor on launch must preserve the Sessions surface.
      if (options.recordHistory !== false) leaveSessions()
      setPluginsVisible(false)
      setPluginPage(null)
      const resolveTable = (snapshot: EidosFileSnapshot) => {
        return (
          snapshot.tables.find(({ table }) => table.id === options.tableId)
            ?.table.id ??
          snapshot.tables[0]?.table.id ??
          ""
        )
      }
      const restoreFileLocation = (tableId: string) => {
        const current = navigationSnapshotRef.current
        const location = current?.location
        const spaceId = launchSpace.current?.id
        if (
          !current ||
          !spaceId ||
          !options.tableId ||
          tableId === options.tableId ||
          typeof location !== "object" ||
          location?.type !== "record" ||
          location.path !== entry.relativePath ||
          location.tableId !== options.tableId
        )
          return
        // The file survived its table. Drop the old row and view along with it.
        const next = replaceNavigationLocation(
          current,
          spaceId,
          entry.relativePath
        )
        navigationSnapshotRef.current = next
        setNavigationSnapshot(next)
      }
      // History navigation inside an open Eidos File only changes the table
      // or record. Reuse its live session instead of reopening the file.
      const historyFile =
        (options.recordHistory === false ||
          entry.relativePath === SPACE_FILE_METADATA_PATH) &&
        entry.kind === "eidos"
          ? cachedFiles.find((file) => file.relativePath === entry.relativePath)
          : undefined
      if (historyFile) {
        setPluginEditor(null)
        if (options.tableId) {
          const tableId = resolveTable(historyFile.snapshot)
          restoreFileLocation(tableId)
          setCachedFiles((current) =>
            current.map((file) =>
              file.sessionId === historyFile.sessionId
                ? { ...file, tableId }
                : file
            )
          )
        }
        setVersionInspection(null)
        setFileIssue(null)
        setTextPreview(null)
        setActiveSession(historyFile.sessionId)
        if (activeSession !== historyFile.sessionId || textPreview)
          rememberOpenedEntry(entry)
        if (
          entry.relativePath === SPACE_FILE_METADATA_PATH &&
          options.recordHistory !== false
        ) {
          const current = navigationSnapshotRef.current?.location
          recordNavigationLocation(
            {
              type: "record",
              path: SPACE_FILE_METADATA_PATH,
              tableId: historyFile.tableId,
              rowId: null,
              directory: options.metadataDirectory ?? "",
              ...(typeof current === "object" &&
              current?.type === "record" &&
              current.path === SPACE_FILE_METADATA_PATH &&
              current.viewId
                ? { viewId: current.viewId }
                : {}),
            },
            false
          )
        }
        return true
      }
      if (entry.kind !== "eidos") {
        fileOpenInFlight.current = true
        setBusyFile(entry.relativePath)
        setError(null)
        setFileIssue(null)
        try {
          const editingMode =
            options.fileOpenMode === "preview"
              ? markdownFileEditingMode
              : (options.fileOpenMode ?? markdownFileEditingMode)
          const htmlMode =
            options.fileOpenMode === "source"
              ? "source"
              : options.fileOpenMode === "preview"
                ? "preview"
                : htmlFileOpenMode
          const preview =
            options.preview ??
            (await window.eidosLite.previewTextFile(entry.relativePath))
          const draft = textDraftLifecycle.getDraft(entry.relativePath)
          const plugin = window.eidosLite.openPluginEditor
            ? await window.eidosLite.openPluginEditor(
                entry.relativePath,
                options.pluginEditor ??
                  (options.fileOpenMode ? "builtin" : undefined),
                draft
                  ? { text: draft.content, expectedRevision: draft.revision }
                  : undefined
              )
            : { instance: null }
          if (!plugin.instance)
            await prepareTextFilePreview(preview, editingMode)
          setPluginEditor(
            plugin.instance
              ? { ...plugin.instance, relativePath: entry.relativePath }
              : null
          )
          if (plugin.warning) setError(plugin.warning)
          setActiveSession(null)
          setTextPreviewEditingMode(editingMode)
          setTextPreviewHtmlMode(htmlMode)
          setTextPreview(preview)
          rememberOpenedEntry(entry)
          if (options.recordHistory !== false) {
            recordNavigationLocation(
              options.fileOpenMode
                ? {
                    type: "file",
                    path: entry.relativePath,
                    openWith: options.fileOpenMode,
                  }
                : entry.relativePath,
              false
            )
          }
          return true
        } catch (cause) {
          setError(`Could not open ${entry.name}. ${errorMessage(cause)}`)
          return false
        } finally {
          fileOpenInFlight.current = false
          setBusyFile(null)
        }
      }
      fileOpenInFlight.current = true
      setBusyFile(entry.relativePath)
      setError(null)
      setFileIssue(null)
      try {
        for (const stage of ["eviction", "runtime", "workbench", "plugin"]) {
          performance.clearMeasures?.(`lite:file-open:${stage}`)
        }
        const evictionStarted = performance.now()
        let availableCachedFiles = cachedFiles
        const alreadyCached = cachedFiles.some(
          (file) => file.relativePath === entry.relativePath
        )
        if (!alreadyCached && cachedFiles.length >= MAX_CACHED_FILES) {
          const stale = cachedFiles[0]
          if (stale) {
            await window.eidosLite.closeEidosFile(stale.sessionId)
            availableCachedFiles = cachedFiles.slice(1)
            setCachedFiles(availableCachedFiles)
            setActiveSession((current) =>
              current === stale.sessionId ? null : current
            )
          }
        }
        performance.measure?.("lite:file-open:eviction", {
          start: evictionStarted,
        })
        const runtimeStarted = performance.now()
        const opening =
          entry.relativePath === SPACE_FILE_METADATA_PATH
            ? window.eidosLite.openFileMetadata(
                options.metadataDirectory || null
              )
            : window.eidosLite.openEidosFile(entry.relativePath)
        // Loading editor code is independent of opening the native file. Start
        // both together, while still validating the file before plugin routing.
        const workbenchStarted = performance.now()
        const [opened] = await Promise.all([
          opening.then((result) => {
            performance.measure?.("lite:file-open:runtime", {
              start: runtimeStarted,
            })
            return result
          }),
          loadEidosFileWorkbench().then(() => {
            performance.measure?.("lite:file-open:workbench", {
              start: workbenchStarted,
            })
          }),
        ])
        const formTable = options.formViewId
          ? opened.snapshot.tables.find((table) =>
              table.views.some(
                (view) => view.type === "form" && view.id === options.formViewId
              )
            )
          : undefined
        if (options.formViewId && !formTable)
          throw new Error(t("The form view is no longer in this file."))
        const tableId = formTable?.table.id ?? resolveTable(opened.snapshot)
        // The host-owned catalog is opened by openFileMetadata, never by the
        // plugin service, whose private-directory guard also applies to builtin.
        const pluginStarted = performance.now()
        const filePlugin: PluginOpenResult =
          entry.relativePath === SPACE_FILE_METADATA_PATH
            ? { instance: null }
            : await window.eidosLite.openPluginEditor(
                entry.relativePath,
                options.pluginEditor
              )
        performance.measure?.("lite:file-open:plugin", { start: pluginStarted })
        if (!tableId && !filePlugin.instance)
          throw new Error("This Eidos File has no tables")
        if (filePlugin.warning) setError(filePlugin.warning)
        setPluginEditor(
          filePlugin.instance
            ? { ...filePlugin.instance, relativePath: entry.relativePath }
            : null
        )
        const existing = availableCachedFiles.find(
          (file) => file.sessionId === opened.sessionId
        )
        if (existing) {
          // Host open results validate the file without assuming a UI consumer.
          // Refresh through the cached source to retain its query capabilities.
          const snapshot = await existing.source.getSnapshot()
          setCachedFiles((current) => {
            const next = current.find(
              (file) => file.sessionId === opened.sessionId
            )
            if (!next || next.source !== existing.source) return current
            return [
              ...current.filter((file) => file.sessionId !== opened.sessionId),
              {
                ...next,
                snapshot,
                tableId,
              },
            ]
          })
          setTextPreview(null)
          setActiveSession(opened.sessionId)
          rememberOpenedEntry(entry)
          if (options.recordHistory !== false) {
            recordNavigationLocation(
              entry.relativePath === SPACE_FILE_METADATA_PATH
                ? {
                    type: "record",
                    path: SPACE_FILE_METADATA_PATH,
                    tableId,
                    rowId: null,
                    directory: options.metadataDirectory ?? "",
                  }
                : entry.relativePath,
              false
            )
          }
          return true
        }
        opened.snapshot = await window.eidosLite.callRuntime(
          opened.sessionId,
          "getSnapshot",
          [],
          { calendarQueryVersion: 2, calendarWindowVersion: 1 }
        )
        const source = new IpcEidosFileDataSource(
          opened.sessionId,
          opened.snapshot,
          (snapshot) =>
            setCachedFiles((current) =>
              current.map((file) => {
                if (file.sessionId !== opened.sessionId) return file
                const tableId = snapshot.tables.some(
                  (table) => table.table.id === file.tableId
                )
                  ? file.tableId
                  : (snapshot.tables[0]?.table.id ?? file.tableId)
                return { ...file, snapshot, tableId }
              })
            ),
          { calendarQueryVersion: 2, calendarWindowVersion: 1 },
          opened.readOnly
        )
        const file: CachedFile = {
          sessionId: opened.sessionId,
          relativePath: opened.relativePath,
          snapshot: opened.snapshot,
          source,
          tableId,
        }
        setCachedFiles((current) =>
          [
            ...current.filter(
              (cached) =>
                cached.sessionId !== file.sessionId &&
                cached.relativePath !== file.relativePath
            ),
            file,
          ].slice(-MAX_CACHED_FILES)
        )
        setTextPreview(null)
        setActiveSession(opened.sessionId)
        restoreFileLocation(tableId)
        rememberOpenedEntry(entry)
        if (options.recordHistory !== false) {
          recordNavigationLocation(
            entry.relativePath === SPACE_FILE_METADATA_PATH
              ? {
                  type: "record",
                  path: SPACE_FILE_METADATA_PATH,
                  tableId,
                  rowId: null,
                  directory: options.metadataDirectory ?? "",
                }
              : entry.relativePath,
            false
          )
        }
        return true
      } catch (cause) {
        // The managed catalog can be absent until Spark authorizes creation.
        // Preserve that actionable host error instead of offering file recovery.
        if (errorMessage(cause).includes(SPARK_ACTIVATION_REQUIRED)) {
          setError(t(SPARK_ACTIVATION_REQUIRED))
          return false
        }
        const issue = await window.eidosLite
          .inspectEidosFileIssue(entry.relativePath)
          .catch(() => null)
        if (issue) setFileIssue(issue)
        else setError(`Could not open ${entry.name}. ${errorMessage(cause)}`)
        return false
      } finally {
        fileOpenInFlight.current = false
        setBusyFile(null)
      }
    },
    [
      cachedFiles,
      activeSession,
      textPreview,
      flushPendingEditSaves,
      leaveSessions,
      markdownFileEditingMode,
      htmlFileOpenMode,
      recordNavigationLocation,
      rememberOpenedEntry,
      t,
    ]
  )

  const openFileMetadata = useCallback(
    (directory: string | null) =>
      openEntry(
        {
          kind: "eidos",
          relativePath: SPACE_FILE_METADATA_PATH,
          name: "Files",
          size: 0,
          modifiedAtMs: 0,
        },
        { metadataDirectory: directory ?? "", pluginEditor: "builtin" }
      ),
    [openEntry]
  )

  const openMarkdownInternalLink = useCallback(
    async (
      sourceRelativePath: string,
      request: MarkdownEditorInternalLinkRequest
    ) => {
      if (!request.path) return
      const wikiEntry =
        request.syntax === "wikilink"
          ? await resolveObsidianSpaceEntry(
              sourceRelativePath,
              request,
              window.eidosLite.searchSpacePaths
            )
          : null
      const href =
        request.syntax === "wikilink" && wikiEntry
          ? `/${wikiEntry.relativePath.split("/").map(encodeURIComponent).join("/")}`
          : request.target
      const entry =
        request.syntax === "wikilink" && !wikiEntry
          ? null
          : await window.eidosLite.resolveMarkdownLink(sourceRelativePath, href)
      if (!entry) {
        const linkedNotePath = missingMarkdownNotePath(
          sourceRelativePath,
          request
        )
        if (linkedNotePath) {
          setPathDialog({
            action: "create-linked-note",
            entry: null,
            linkedNotePath,
          })
          return
        }
        setError(`Could not find file link target: ${request.path}`)
        return
      }
      const preview =
        entry.kind === "eidos"
          ? undefined
          : await window.eidosLite.previewTextFile(entry.relativePath)
      if (preview?.type === "unavailable") {
        await window.eidosLite.openMarkdownLink(sourceRelativePath, href)
        return
      }
      const requestId = Date.now()
      setMarkdownNavigationTarget({
        relativePath: entry.relativePath,
        requestId,
        ...(request.heading ? { heading: request.heading } : {}),
        ...(request.blockId ? { blockId: request.blockId } : {}),
      })
      const opened = await openEntry(entry, { preview })
      if (!opened) {
        setMarkdownNavigationTarget((current) =>
          current?.requestId === requestId ? null : current
        )
      }
    },
    [openEntry]
  )

  const openTextSearchHit = useCallback(
    async (hit: TextSearchHit, signal?: AbortSignal) => {
      const preview = await window.eidosLite.previewTextFile(hit.relativePath)
      if (signal?.aborted) return
      if (preview.type !== "text" || preview.truncated)
        throw new Error(t("This file is no longer available as editable text."))
      const content =
        textFileDrafts[hit.relativePath]?.content ?? preview.content
      if (
        hit.options?.regex &&
        (textFileDrafts[hit.relativePath] || preview.revision !== hit.revision)
      )
        throw new Error(
          t(
            "Content changed since this regular-expression search. Search again."
          )
        )
      const target = resolveTextSearchTarget(content, {
        requestId: crypto.randomUUID(),
        query: hit.matchedText ?? hit.query,
        options: {
          caseSensitive: hit.options?.caseSensitive,
          wholeWord: hit.options?.wholeWord,
        },
        start: hit.start,
        end: hit.end,
      })
      if (!target)
        throw new Error(
          t(
            "The text has changed and this match no longer exists. Search again."
          )
        )
      const opened = await openEntry(
        {
          name: hit.relativePath.split("/").at(-1)!,
          relativePath: hit.relativePath,
          kind: "file",
          size: preview.size,
          modifiedAtMs: preview.modifiedAtMs,
        },
        { fileOpenMode: "wysiwyg" }
      )
      if (!opened && !signal?.aborted)
        throw new Error(
          t("Could not open {name}. {value2}", {
            name: hit.relativePath,
            value2: t("Try again"),
          })
        )
      if (opened && !signal?.aborted) {
        setMarkdownNavigationTarget({
          relativePath: hit.relativePath,
          requestId: Date.now(),
          textSearch: target,
        })
        if (
          textFileDrafts[hit.relativePath] ||
          preview.revision !== hit.revision
        )
          setError(
            t(
              "Content changed since this search. Located the nearest current match."
            )
          )
      }
    },
    [openEntry, textFileDrafts, t]
  )

  const openRecentFile = useCallback(
    async (recent: RecentFileEntry) => {
      if (!space) return
      setError(null)
      try {
        if (recent.relativePath === SPACE_FILE_METADATA_PATH) {
          await openFileMetadata(null)
          return
        }
        let currentSpace = space
        let directoryPath = ""
        for (const segment of recent.relativePath.split("/").slice(0, -1)) {
          directoryPath = directoryPath
            ? `${directoryPath}/${segment}`
            : segment
          const directory = findSpaceEntry(currentSpace.entries, directoryPath)
          if (directory?.kind !== "directory") break
          if (directory.childrenLoaded) continue
          currentSpace = await window.eidosLite.loadSpaceDirectory(
            directory.relativePath
          )
          acceptSpaceSnapshot(currentSpace)
        }

        const entry = findSpaceEntry(currentSpace.entries, recent.relativePath)
        if (!entry || entry.kind === "directory") {
          updateRecentFilePaths(recent.relativePath, null)
          setError(
            t("{name} is no longer available in this Space.", {
              name: recent.name,
            })
          )
          return
        }
        setSelectedEntry(entry)
        await openEntry(entry)
      } catch (cause) {
        setError(errorMessage(cause))
      }
    },
    [
      acceptSpaceSnapshot,
      openEntry,
      openFileMetadata,
      space,
      t,
      updateRecentFilePaths,
    ]
  )

  const launchSpace = useRef(space)
  const { showSideChat, addToChat, share, delivery } = useAgentResources({
    dock,
    dockVisible,
    spaceId: space?.id,
    launchSpace,
    enabled: agentPluginEnabled,
    blocked: !!(mergeWorkbenchOpen || versionDiffRouteOpen || mobileGuideOpen),
    mainChat: sessionMode && !agentRoute?.page,
  })
  const launchOpenEntry = useRef(openEntry)
  const launchAcceptSpaceSnapshot = useRef(acceptSpaceSnapshot)
  useEffect(() => {
    launchSpace.current = space
    launchOpenEntry.current = openEntry
    launchAcceptSpaceSnapshot.current = acceptSpaceSnapshot
  }, [acceptSpaceSnapshot, openEntry, space])

  useEffect(() => {
    if (!space) return
    let active = true
    let draining = false
    let drainRequested = true
    const drain = async () => {
      drainRequested = true
      if (draining || !active) return
      draining = true
      try {
        while (active && drainRequested) {
          drainRequested = false
          let relativePath = await window.eidosLite.takeLaunchEidosFile()
          while (relativePath && active) {
            const currentSpace = launchSpace.current
            const resolved = currentSpace
              ? await resolveSpaceEntry(
                  currentSpace,
                  relativePath,
                  (directoryPath) =>
                    window.eidosLite.loadSpaceDirectory(directoryPath),
                  () => window.eidosLite.refreshExplorer()
                )
              : null
            if (resolved && resolved.snapshot !== currentSpace) {
              launchSpace.current = resolved.snapshot
              launchAcceptSpaceSnapshot.current(resolved.snapshot)
            }
            const entry = resolved?.entry ?? null
            if (!entry || entry.kind !== "eidos") {
              setError(
                `Could not open ${relativePath}. It is not an Eidos File in this Space.`
              )
            } else {
              while (active && fileOpenInFlight.current) {
                await new Promise((resolve) => window.setTimeout(resolve, 25))
              }
              if (!active) break
              setSelectedEntry(entry)
              await launchOpenEntry.current(entry)
            }
            relativePath = await window.eidosLite.takeLaunchEidosFile()
          }
        }
      } catch (cause) {
        if (active) setError(errorMessage(cause))
      } finally {
        draining = false
      }
    }
    const unsubscribe = window.eidosLite.onLaunchEidosFileAvailable(() => {
      void drain()
    })
    void drain()
    return () => {
      active = false
      unsubscribe()
    }
  }, [space?.id])

  const pendingNavigationLocation = useRef<NavigationLocation | undefined>(
    undefined
  )
  const applyingNavigationLocation = useRef(false)
  const applyNavigationLocation = useCallback(
    (location: NavigationLocation) => {
      pendingNavigationLocation.current = location
      if (applyingNavigationLocation.current) return
      applyingNavigationLocation.current = true

      const drain = async () => {
        try {
          while (pendingNavigationLocation.current !== undefined) {
            const target = pendingNavigationLocation.current
            pendingNavigationLocation.current = undefined
            while (fileOpenInFlight.current) {
              await new Promise((resolve) => window.setTimeout(resolve, 25))
            }

            let currentSpace = launchSpace.current
            if (!currentSpace) continue
            if (typeof target === "object" && target?.type === "agent") {
              setPluginsVisible(false)
              setPluginPage(null)

              setAgentPanel("sessions")
              continue
            }
            if (typeof target === "object" && target?.type === "publish") {
              setPublishSiteId(target.siteId ?? null)
              setWorkspaceTool("publish")
              setPluginPage(null)
              continue
            }
            if (
              typeof target === "object" &&
              target !== null &&
              target.type === "plugins"
            ) {
              setPluginsVisible(true)
              setPluginPage(null)
              setPluginDetailId(target.pluginId ?? null)
              if (!target.pluginId) {
                setPluginDetailName(null)
              } else {
                const cached = pluginNameCache.get(target.pluginId)
                if (cached) setPluginDetailName(cached)
              }
              continue
            }
            setPluginsVisible(false)
            setPluginDetailId(null)
            setPluginDetailName(null)
            if (typeof target === "object" && target?.type === "plugin-page") {
              setPluginPage(target.key)
              setPluginPageRevision((value) => value + 1)
              continue
            }
            setPluginPage(null)
            if (typeof target === "object" && target?.type === "mobile-guide") {
              continue
            }
            if (typeof target === "object" && target?.type === "whats-new")
              continue
            if (typeof target === "object" && target?.type === "merge") {
              openSync()

              continue
            }
            if (target === null) {
              setVersionRouteError(null)
              setVersionInspection(null)
              setFileIssue(null)
              setActiveSession(null)
              setTextPreview(null)
              setSelectedEntry(null)
              continue
            }

            if (isVersionDiffNavigationLocation(target)) {
              setVersionRouteError(null)
              setVersionInspection(null)
              try {
                const { loadVersionInspectionRoute } =
                  await import("./version-panel")
                const inspection = await loadVersionInspectionRoute(target)
                if (pendingNavigationLocation.current === undefined) {
                  setVersionInspection(inspection)
                }
              } catch (cause) {
                if (pendingNavigationLocation.current === undefined) {
                  setVersionInspection(null)
                  setVersionRouteError(errorMessage(cause))
                }
              }
              continue
            }

            setVersionRouteError(null)

            const targetPath = typeof target === "string" ? target : target.path
            let directoryPath = ""
            for (const segment of targetPath.split("/").slice(0, -1)) {
              directoryPath = directoryPath
                ? `${directoryPath}/${segment}`
                : segment
              const directory = findSpaceEntry(
                currentSpace.entries,
                directoryPath
              )
              if (directory?.kind !== "directory") break
              if (directory.childrenLoaded) continue
              currentSpace = await window.eidosLite.loadSpaceDirectory(
                directory.relativePath
              )
              launchSpace.current = currentSpace
              launchAcceptSpaceSnapshot.current(currentSpace)
            }

            const entry =
              targetPath === SPACE_FILE_METADATA_PATH
                ? {
                    kind: "eidos" as const,
                    relativePath: SPACE_FILE_METADATA_PATH,
                    name: "Files",
                    size: 0,
                    modifiedAtMs: 0,
                  }
                : findSpaceEntry(currentSpace.entries, targetPath)
            if (!entry || entry.kind === "directory") {
              setError(`${target} is no longer available in this Space.`)
              const current = navigationSnapshotRef.current
              if (current) {
                const next = replaceNavigationLocation(
                  current,
                  currentSpace.id,
                  null
                )
                navigationSnapshotRef.current = next
                setNavigationSnapshot(next)
              }
              setVersionInspection(null)
              setFileIssue(null)
              setActiveSession(null)
              setTextPreview(null)
              setSelectedEntry(null)
              continue
            }

            setSelectedEntry(entry)
            await launchOpenEntry.current(entry, {
              recordHistory: false,
              ...(typeof target !== "string" && target.type === "record"
                ? {
                    tableId: target.tableId,
                    metadataDirectory: target.directory,
                  }
                : {}),
              ...(typeof target !== "string" && target.type === "file"
                ? { fileOpenMode: target.openWith }
                : {}),
            })
          }
        } catch (cause) {
          setError(`Could not follow browser history. ${errorMessage(cause)}`)
        } finally {
          applyingNavigationLocation.current = false
        }
      }
      void drain()
    },
    []
  )

  useEffect(() => {
    if (!space) {
      navigationSnapshotRef.current = null
      setNavigationSnapshot(null)
      return
    }

    const initial = initializeNavigationHistory(space.id)
    navigationSnapshotRef.current = initial
    setNavigationSnapshot(initial)
    applyNavigationLocation(initial.location)

    const handlePopState = (event: Event) => {
      setChatSelection(undefined)
      const next = readNavigationHistory(space.id)
      navigationSnapshotRef.current = next
      setNavigationSnapshot(next)
      if (!(event instanceof CustomEvent && event.detail?.restore === false)) {
        if (
          typeof next.location !== "object" ||
          next.location?.type !== "agent"
        )
          leaveSessions()
        applyNavigationLocation(next.location)
      }
    }
    window.addEventListener("popstate", handlePopState)
    window.addEventListener(NAVIGATION_EVENT, handlePopState)
    return () => {
      window.removeEventListener("popstate", handlePopState)
      window.removeEventListener(NAVIGATION_EVENT, handlePopState)
    }
  }, [applyNavigationLocation, leaveSessions, space?.id])

  const { navigateAgent, returnToDocument } = useAgentNavigation({
    spaceId: space?.id,
    agentPluginEnabled,
    agentFirst,
    loadedPlugins,
    navigationSnapshot,
    navigationSnapshotRef,
    setNavigationSnapshot,
    recordNavigationLocation,
    leaveSessions,
    bindScope: dock.bindScope,
  })

  useEffect(() => {
    if (
      !space ||
      !navigationSnapshot ||
      !pluginInstallRequest ||
      pluginInstallRequest.sequence <= appliedPluginInstallSequence.current
    )
      return
    appliedPluginInstallSequence.current = pluginInstallRequest.sequence
    handleSelectPlugin(pluginInstallRequest.id)
  }, [space?.id, navigationSnapshot, pluginInstallRequest, handleSelectPlugin])

  const navigateHistory = useCallback(
    (offset: -1 | 1) => {
      if (
        !space ||
        fileOpenInFlight.current ||
        pathMutationBusy ||
        !canNavigateHistory(navigationSnapshotRef.current, offset)
      ) {
        return
      }
      // Flush a pending body draft before leaving via back/forward (#457).
      if (pendingEditSaves.current.hasSaves) {
        void (async () => {
          if (await flushPendingEditSaves()) window.history.go(offset)
        })()
        return
      }
      window.history.go(offset)
    },
    [flushPendingEditSaves, pathMutationBusy, space]
  )

  const closeVersionDiffRoute = useCallback(() => {
    const current = navigationSnapshotRef.current
    if (!current || !isVersionDiffNavigationLocation(current.location)) {
      setVersionInspection(null)
      setVersionRouteError(null)
      return
    }
    if (reviewOrigin.current && agentPluginEnabled)
      recordNavigationLocation(reviewOrigin.current)
    else recordNavigationLocation(activeDocumentPath)
    setVersionInspection(null)
    setVersionRouteError(null)
  }, [activeDocumentPath, recordNavigationLocation, agentPluginEnabled])

  const handleVersionInspectionChange = useCallback(
    (inspection: VersionInspection | null) => {
      if (!inspection) {
        closeVersionDiffRoute()
        return
      }
      const location = navigationLocationForVersionInspection(inspection)
      if (!location) return
      setVersionRouteError(null)
      setVersionInspection(inspection)
      // The panel owns loading this inspection. Only record its route here;
      // restoring it again would clear the preview and duplicate the read.
      recordNavigationLocation(location, false)
    },
    [closeVersionDiffRoute, recordNavigationLocation]
  )

  const reloadVersionDiffRoute = useCallback(() => {
    const location = navigationSnapshotRef.current?.location ?? null
    if (isVersionDiffNavigationLocation(location)) {
      applyNavigationLocation(location)
    }
  }, [applyNavigationLocation])

  const toggleSidebar = useCallback(() => {
    if (!space) return
    setSidebarCollapsed((current) => !current)
  }, [space])

  const toggleTheme = useCallback(() => {
    setError(null)
    void window.eidosLite
      .updatePreferences({ appearance: toggledAppearance(theme) })
      .catch((cause) => setError(errorMessage(cause)))
  }, [theme])

  const showFiles = (layout: typeof explorerLayout) => {
    if (agentPluginEnabled) returnToDocument()
    if (pluginExplorer.selected) void pluginExplorer.select(null)
    setExplorerLayout(layout)
    setExplorerSearchVisible(false)
    setExplorerSearchQuery("")
  }
  const toggleFilesChats = () => {
    if (
      !space ||
      pathDialog ||
      pathMutationBusy ||
      blocksLocalInteraction(space.operation.phase) ||
      mergeWorkbenchOpen ||
      versionDiffRouteOpen ||
      mobileGuideOpen ||
      document.querySelector("dialog[open]")
    )
      return
    if (agentPluginEnabled && !sessionMode) {
      openSessions()
      return
    }
    setSidebarCollapsed(false)
    showFiles(agentPluginEnabled ? explorerLayout : "tree")
  }
  const showSessions = () => openSessions()
  const newSkill =
    space &&
    agentPluginEnabled &&
    !mergeWorkbenchOpen &&
    !versionDiffRouteOpen &&
    !mobileGuideOpen
      ? (name = "pite:skill-creator") => {
          setStartingSkill(name)
          openSessions(null)
        }
      : undefined
  const openSessions = (id?: string | null, entryId?: string) => {
    if (!agentPluginEnabled) return
    if (!space || mergeWorkbenchOpen || versionDiffRouteOpen || mobileGuideOpen)
      return
    if (pluginExplorer.selected) void pluginExplorer.select(null)
    setPluginsVisible(false)
    setPluginPage(null)
    if (whatsNew.open) whatsNew.close()
    setSidebarCollapsed(false)
    setExplorerSearchVisible(false)
    setAgentPanel("sessions")
    navigateAgent(id, false, entryId)
  }
  useSessionEvents(space?.id, agentPluginEnabled, openSessions, loadedPlugins)
  const toggleVersionPanel = useCallback(() => {
    if (!space || mergeWorkbenchOpen) return
    if (versionPanelOpen && changesView === "history") dock.hide()
    else openHistory()
  }, [
    space,
    mergeWorkbenchOpen,
    versionPanelOpen,
    changesView,
    dock.hide,
    openHistory,
  ])
  const toggleSyncPanel = useCallback(() => {
    if (!space || mergeWorkbenchOpen) return
    if (syncPanelMode) dock.hide()
    else openSync()
  }, [space, mergeWorkbenchOpen, syncPanelMode, dock.hide, openSync])
  const toggleTerminalPanel = useCallback(() => {
    if (!space || !terminalPluginEnabled) return
    if (dockTerminal) {
      dock.hide()
      return
    }
    if (terminalPanelOpen) terminalToggleRef.current?.focus()
    setTerminalPanelInitialized(true)
    setTerminalPanelOpen((current) => !current)
  }, [space, terminalPanelOpen, terminalPluginEnabled, dockTerminal, dock.hide])

  const requestFileContentFocus = useCallback(() => {
    if (quickOpenVisible || pathDialog || publishPanel) return
    const hasFocusableContent =
      workbenchSurfaces.content === "diff"
        ? Boolean(versionInspection)
        : Boolean(activeFile || textPreview)
    if (!hasFocusableContent) return
    if (workbenchSurfaces.content === "diff") {
      setDiffSurfaceFocusRequestToken((current) => current + 1)
    } else {
      setFileSurfaceFocusRequestToken((current) => current + 1)
    }
  }, [
    activeFile,
    pathDialog,
    publishPanel,
    quickOpenVisible,
    textPreview,
    versionInspection,
    workbenchSurfaces.content,
  ])

  const cycleTerminalLayout = useCallback(() => {
    if (!space || !terminalPluginEnabled) return
    setTerminalPanelInitialized(true)
    setTerminalPanelOpen(true)
    if (dockTerminal) dock.hide()
    const previousLayout = terminalLayout
    const nextLayout = nextTerminalLayout(previousLayout)
    setTerminalLayout(nextLayout)
    void window.eidosLite
      .updatePreferences({ terminalLayout: nextLayout })
      .catch((cause) => {
        setTerminalLayout(previousLayout)
        setError(errorMessage(cause))
      })
  }, [space, terminalLayout, terminalPluginEnabled, dockTerminal, dock.hide])

  useEffect(() => {
    const handleKeyboardShortcut = (
      workspaceShortcut: EidosLiteShortcutCommand | "close-workspace-tab"
    ) => {
      const tour = document.querySelector("dialog[data-onboarding][open]")
      if (tour) {
        if (workspaceShortcut === "toggle-side-chat")
          tour
            .querySelector<HTMLButtonElement>("[data-tour-side-chat]")
            ?.click()
        return
      }
      if (workspaceShortcut === "close-workspace-tab") {
        if (
          pathDialog ||
          quickOpenVisible ||
          document.querySelector("dialog[open]")
        )
          return
        if (dockVisible && dock.active) dock.close(dock.active)
        else if (macos) window.close()
        return
      }
      if (workspaceShortcut === "new-file" && space) {
        if (pathDialog || quickOpenVisible) return
        if (sessionMode) {
          newSessionButton.current?.click()
          return
        }
        if (
          !pathMutationBusy &&
          !blocksLocalInteraction(space.operation.phase)
        ) {
          setPathDialog({
            action: "create-file",
            entry: explorerDirectory ? explorerDirectoryEntry : null,
          })
        }
        return
      }
      if (
        (workspaceShortcut === "quick-open" ||
          workspaceShortcut === "search-space-text") &&
        space
      ) {
        if (pathDialog || blocksLocalInteraction(space.operation.phase)) return
        const focused = document.activeElement
        setQuickOpen({
          mode: workspaceShortcut === "quick-open" ? "name" : "text",
          initialQuery:
            focused instanceof HTMLInputElement &&
            focused.closest(".workspace-heading-search")
              ? focused.value
              : undefined,
        })
        return
      }
      if (workspaceShortcut === "command-palette") {
        setQuickOpen(null)
        return
      }
      if (workspaceShortcut === "focus-file-content") {
        requestFileContentFocus()
        return
      }
      if (workspaceShortcut === "toggle-markdown-editing-mode") {
        const sidebar = Boolean(
          sidebarFilePath &&
          (dock.max || document.activeElement?.closest(".workspace-tabs"))
        )
        const relativePath = sidebar
          ? sidebarFilePath
          : textPreview?.relativePath
        if (
          relativePath &&
          (sidebar ||
            (!helpPageOpen && !versionInspection && !mergeWorkbenchOpen)) &&
          !pathDialog
        ) {
          window.dispatchEvent(
            new CustomEvent("eidos-lite:toggle-markdown-editing-mode", {
              detail: { relativePath, sidebar },
            })
          )
        }
        return
      }
      if (workspaceShortcut === "toggle-theme") {
        toggleTheme()
        return
      }
      if (!isEidosLiteShortcutEnabled(workspaceShortcut, builtInPlugins)) {
        return
      }
      if (space) {
        if (workspaceShortcut === "toggle-version" && !space.graft.available) {
          return
        }
        if (workspaceShortcut === "new-workspace-tab") {
          if (
            pathDialog ||
            quickOpenVisible ||
            mergeWorkbenchOpen ||
            versionDiffRouteOpen ||
            mobileGuideOpen ||
            document.querySelector('dialog[open],[aria-modal="true"]')
          )
            return
          if (dockVisible && dock.active?.kind === "new") {
            document
              .querySelector<HTMLInputElement>(".workspace-launcher input")
              ?.select()
          } else dock.open({ kind: "new" })
          return
        }
        if (workspaceShortcut === "toggle-sidebar") toggleSidebar()
        else if (workspaceShortcut === "toggle-files-chats") {
          if (!quickOpenVisible) toggleFilesChats()
        } else if (workspaceShortcut === "toggle-right-sidebar") {
          if (
            pathDialog ||
            quickOpenVisible ||
            mergeWorkbenchOpen ||
            versionDiffRouteOpen ||
            mobileGuideOpen ||
            document.querySelector("dialog[open]")
          )
            return
          toggleDock()
        } else if (workspaceShortcut === "toggle-version") toggleVersionPanel()
        else if (workspaceShortcut === "toggle-side-chat") {
          if (mergeWorkbenchOpen || versionDiffRouteOpen || mobileGuideOpen)
            return
          if (dock.visible && dock.active?.kind === "side-chat") dock.hide()
          else showSideChat()
        } else if (workspaceShortcut === "toggle-sync") toggleSyncPanel()
        else if (workspaceShortcut === "toggle-terminal") toggleTerminalPanel()
        else if (workspaceShortcut === "toggle-terminal-position") {
          cycleTerminalLayout()
        }
      }
    }
    const unsubscribeShortcut = window.eidosLite.onWorkspaceShortcutCommand(
      handleKeyboardShortcut
    )
    // Main prevents DOM delivery when it handles a shortcut. Catch Windows
    // keydowns that reach the focused editor without an IPC command.
    const onWindowsKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        !space ||
        quickOpenVisible ||
        pathDialog ||
        workspaceShortcutForKeyboardEvent(event, keyboardShortcuts, false) !==
          "toggle-files-chats"
      )
        return
      event.preventDefault()
      event.stopPropagation()
      handleKeyboardShortcut("toggle-files-chats")
    }
    if (platform === "win32")
      window.addEventListener("keydown", onWindowsKeyDown, true)
    const unsubscribeNavigation = window.eidosLite.onNavigationCommand(
      (direction) => navigateHistory(direction === "back" ? -1 : 1)
    )
    return () => {
      window.removeEventListener("keydown", onWindowsKeyDown, true)
      unsubscribeShortcut()
      unsubscribeNavigation()
    }
  }, [
    platform,
    keyboardShortcuts,
    navigateHistory,
    sessionMode,
    sidebarFilePath,
    dock.max,
    workbenchSurfaces.right,
    quickOpenVisible,
    pathDialog,
    pathMutationBusy,
    requestFileContentFocus,
    textPreview,
    helpPageOpen,
    versionInspection,
    mergeWorkbenchOpen,
    selectedEntry,
    explorerDirectory,
    explorerDirectoryEntry,
    space,
    toggleSidebar,
    toggleFilesChats,
    agentPluginEnabled,
    agentRoute?.page,
    dock.open,
    openChanges,
    toggleSyncPanel,
    showSideChat,
    dockVisible,
    dock.close,
    macos,
    dock.visible,
    dock.active,
    dock.hide,
    versionDiffRouteOpen,
    mobileGuideOpen,
    toggleTerminalPanel,
    cycleTerminalLayout,
    builtInPlugins,
    terminalPluginEnabled,
    toggleTheme,
    toggleVersionPanel,
  ])

  const retryFileIssue = useCallback(async () => {
    if (!fileIssue || !space) return
    if (fileIssue.relativePath === SPACE_FILE_METADATA_PATH) {
      await openFileMetadata(recordLocation?.directory || null)
      return
    }
    const entry = findSpaceEntry(space.entries, fileIssue.relativePath)
    if (!entry || entry.kind !== "eidos") {
      setError("The Eidos File is not currently available at this path.")
      return
    }
    await openEntry(entry)
  }, [fileIssue, openEntry, openFileMetadata, recordLocation?.directory, space])

  const closeFile = useCallback(
    async (sessionId: string) => {
      await window.eidosLite.closeEidosFile(sessionId)
      setCachedFiles((current) =>
        current.filter((file) => file.sessionId !== sessionId)
      )
      if (activeSession === sessionId) {
        setActiveSession(null)
      }
    },
    [activeSession]
  )

  const activeTable = useMemo(
    () =>
      activeFile?.snapshot.tables.find(
        (table) => table.table.id === activeFile.tableId
      ) ?? null,
    [activeFile]
  )

  const applyPathMutation = useCallback(
    async (result: SpacePathMutationResult) => {
      acceptSpaceSnapshot(result.snapshot)
      invalidateCachedSessions(result.invalidatedSessionIds)
      const contentUpdates =
        result.markdownLinks?.updatedPaths.filter((path) =>
          /\.eidos$/iu.test(path)
        ) ?? []
      if (
        contentUpdates.length &&
        result.snapshot.externalChangePaths === undefined
      )
        await refreshExternallyChangedEidosFiles(
          result.snapshot,
          contentUpdates
        )
      if (result.markdownLinks?.skippedPaths.length) {
        setError(
          `The file was moved, but some Markdown references could not be updated: ${result.markdownLinks.skippedPaths.join(", ")}`
        )
      }
      if (
        textPreview &&
        !textFileDrafts[textPreview.relativePath] &&
        result.markdownLinks?.updatedPaths.includes(textPreview.relativePath)
      ) {
        try {
          const refreshed = await window.eidosLite.previewTextFile(
            textPreview.relativePath
          )
          setTextPreview((current) =>
            current?.relativePath === refreshed.relativePath
              ? refreshed
              : current
          )
          setTextPreviewReloadToken((token) => token + 1)
        } catch (cause) {
          setError(
            `The file operation completed, but the active note could not be refreshed. Reopen it before editing. ${errorMessage(cause)}`
          )
          setTextPreview(null)
        }
      }
    },
    [
      acceptSpaceSnapshot,
      invalidateCachedSessions,
      textPreview,
      textFileDrafts,
      refreshExternallyChangedEidosFiles,
    ]
  )

  const closeActiveDocument = useCallback(async () => {
    try {
      if (activeFile) await closeFile(activeFile.sessionId)
      else setTextPreview(null)
      recordNavigationLocation(null)
    } catch (cause) {
      setError(`Could not close the active file. ${errorMessage(cause)}`)
    }
  }, [activeFile, closeFile, recordNavigationLocation])

  const moveTreeEntries = useCallback(
    async (
      relativePaths: string[],
      targetDirectory: string | null,
      completed?: (sources: string[]) => void,
      clipboard?: SpacePathClipboardSources
    ) => {
      if (eidosPendingEdits || Object.values(textFileDrafts).some(Boolean))
        throw new Error(
          "Save or discard open text drafts before moving files so Markdown references can be updated safely."
        )
      setPathMutationBusy(true)
      setError(null)
      let activePathMoved = false
      try {
        const result = await window.eidosLite.movePaths(
          relativePaths,
          targetDirectory,
          clipboard
        )
        completed?.(result.moves.map((move) => move.source))
        await applyPathMutation(result)
        for (const move of result.moves) {
          updateRecentFilePaths(move.source, move.relativePath)
          if (pathMatchesPrefix(activeDocumentPath, move.source))
            activePathMoved = true
        }
        const lastMove = result.moves.at(-1)
        if (lastMove)
          setSelectedEntry(
            findSpaceEntry(result.snapshot.entries, lastMove.relativePath)
          )
        if (result.failure)
          throw new Error(
            `Moved ${result.moves.length} of ${relativePaths.length} items. ${result.failure.message}`
          )
        if (result.refreshError)
          throw new Error(
            `Files were moved, but the folder could not be refreshed. ${result.refreshError}`
          )
      } finally {
        if (activePathMoved) {
          setActiveSession(null)
          setTextPreview(null)
          recordNavigationLocation(null)
        }
        setPathMutationBusy(false)
      }
    },
    [
      activeDocumentPath,
      applyPathMutation,
      recordNavigationLocation,
      updateRecentFilePaths,
      textFileDrafts,
      eidosPendingEdits,
    ]
  )

  const explorerClipboard = useExplorerClipboard({
    spaceId: space?.id,
    entries: space?.entries,
    disabled:
      pathMutationBusy ||
      !space ||
      blocksLocalInteraction(space.operation.phase) ||
      busyFile !== null,
    move: moveTreeEntries,
    prepare: (paths, mode) =>
      window.eidosLite.preparePathClipboard(paths, mode),
    isCurrent: (token) => window.eidosLite.isPathClipboardCurrent(token),
    cancelPrepare: () => window.eidosLite.cancelPathClipboard(),
    copy: async (relativePath, targetDirectory, clipboard) => {
      setPathMutationBusy(true)
      setError(null)
      try {
        const result = await window.eidosLite.copyPath(
          relativePath,
          targetDirectory,
          clipboard
        )
        if (!result.refreshError) await applyPathMutation(result)
        return { refreshError: result.refreshError }
      } finally {
        setPathMutationBusy(false)
      }
    },
    onError: (cause) => setError(errorMessage(cause)),
  })

  const renameTreeEntry = useCallback(
    async (entry: SpaceTreeEntry, name: string) => {
      if (eidosPendingEdits || Object.values(textFileDrafts).some(Boolean))
        throw new Error(
          "Save or discard open text drafts before renaming files so Markdown references can be updated safely."
        )
      setPathMutationBusy(true)
      setError(null)
      const activePathMoved = pathMatchesPrefix(
        activeDocumentPath,
        entry.relativePath
      )
      try {
        const result = await window.eidosLite.renamePath(
          entry.relativePath,
          name
        )
        await applyPathMutation(result)
        if (result.relativePath) {
          updateRecentFilePaths(entry.relativePath, result.relativePath)
          setSelectedEntry(
            findSpaceEntry(result.snapshot.entries, result.relativePath)
          )
        }
        if (activePathMoved) {
          setActiveSession(null)
          setTextPreview(null)
          recordNavigationLocation(null)
        }
      } finally {
        setPathMutationBusy(false)
      }
    },
    [
      activeDocumentPath,
      applyPathMutation,
      recordNavigationLocation,
      updateRecentFilePaths,
      textFileDrafts,
      eidosPendingEdits,
    ]
  )

  const submitPathDialog = useCallback(
    async (
      value: string,
      template?: "eidos" | "files-index" | "text" | `plugin:${string}`,
      contentFieldName?: string
    ) => {
      if (!pathDialog) return
      setPathMutationBusy(true)
      setError(null)
      let deleted = 0
      let activePathDeleted = false
      try {
        if (pathDialog.action === "delete" && pathDialog.entries?.length) {
          for (const entry of pathDialog.entries) {
            const result = await window.eidosLite.deletePath(entry.relativePath)
            await applyPathMutation(result)
            updateRecentFilePaths(entry.relativePath, null)
            if (pathMatchesPrefix(activeDocumentPath, entry.relativePath)) {
              activePathDeleted = true
            }
            deleted += 1
          }
          setPathDialog(null)
          setSelectedEntry(null)
          return
        }
        let result: SpacePathMutationResult
        switch (pathDialog.action) {
          case "create-linked-note": {
            const path = pathDialog.linkedNotePath
            if (!path || value !== path)
              throw new Error(
                "The linked note path changed. Try opening the link again."
              )
            const parts = path.split("/")
            const name = parts.pop()!
            result = await window.eidosLite.createTextFile(
              parts.join("/") || null,
              name
            )
            break
          }
          case "create-file":
            result = template?.startsWith("plugin:")
              ? await window.eidosLite.createPluginFile(
                  template.slice(7),
                  parentPath(pathDialog.entry),
                  value
                )
              : template === "text"
                ? await window.eidosLite.createTextFile(
                    parentPath(pathDialog.entry),
                    value
                  )
                : await window.eidosLite.createEidosFile(
                    parentPath(pathDialog.entry),
                    value,
                    template === "files-index" ? "files-index" : "blank",
                    contentFieldName
                  )
            break
          case "create-folder":
            result = await window.eidosLite.createFolder(
              parentPath(pathDialog.entry),
              value
            )
            break
          case "delete":
            if (!pathDialog.entry) throw new Error("Choose a Space item")
            result = await window.eidosLite.deletePath(
              pathDialog.entry.relativePath
            )
            break
        }
        await applyPathMutation(result)
        if (pathDialog.entry && pathDialog.action === "delete") {
          updateRecentFilePaths(pathDialog.entry.relativePath, null)
        }
        const changedPath = pathDialog.entry?.relativePath
        const activePathChanged =
          changedPath !== undefined &&
          pathMatchesPrefix(activeDocumentPath, changedPath)
        if (activePathChanged) {
          setActiveSession(null)
          setTextPreview(null)
          recordNavigationLocation(null)
        }
        setPathDialog(null)
        setSelectedEntry(
          result.relativePath
            ? findSpaceEntry(result.snapshot.entries, result.relativePath)
            : null
        )
        if (
          (pathDialog.action === "create-file" ||
            pathDialog.action === "create-linked-note") &&
          result.relativePath
        ) {
          const created = findSpaceEntry(
            result.snapshot.entries,
            result.relativePath
          )
          if (created)
            await openEntry(created, { pluginEditor: result.pluginEditor })
        }
      } catch (cause) {
        if (deleted > 0) {
          setPathDialog(null)
          setSelectedEntry(null)
        }
        setError(
          deleted > 0
            ? `Moved ${deleted} of ${pathDialog.entries?.length ?? 0} items to Trash. ${errorMessage(cause)}`
            : errorMessage(cause)
        )
      } finally {
        if (activePathDeleted) {
          setActiveSession(null)
          setTextPreview(null)
          recordNavigationLocation(null)
        }
        setPathMutationBusy(false)
      }
    },
    [
      activeDocumentPath,
      applyPathMutation,
      openEntry,
      pathDialog,
      recordNavigationLocation,
      updateRecentFilePaths,
    ]
  )

  const importFiles = useCallback(
    async (targetDirectory: string | null) => {
      if (space?.readOnly) return
      setPathMutationBusy(true)
      setError(null)
      try {
        const result = await window.eidosLite.importFiles(targetDirectory)
        if (result) applyPathMutation(result)
      } catch (cause) {
        setError(errorMessage(cause))
      } finally {
        setPathMutationBusy(false)
      }
    },
    [applyPathMutation, space?.readOnly]
  )
  const canGoBack = canNavigateHistory(navigationSnapshot, -1)
  const canGoForward = canNavigateHistory(navigationSnapshot, 1)
  const pluginManager = (
    <section className="plugin-management-panel" aria-label={t("Plugins")}>
      <PluginManager
        key={space?.id ?? "device"}
        spaceAvailable={Boolean(space)}
        spaceId={space?.id}
        spaceName={space?.name}
        installRequest={pluginInstallRequest}
        onNewSkill={newSkill}
        builtins={[
          {
            id: "builtin.agent",
            name: t("Pite"),
            description: t(
              "Chat about the current file or work across your Space in sessions."
            ),
            enabled: builtInPlugins.agent,
            details: (
              <AgentPluginDetails
                spaceId={space?.id}
                readOnly={space?.readOnly}
                background={agentBackground}
                onNewSkill={newSkill}
                agentFirst={agentFirst}
                plugins={builtInPlugins}
              />
            ),
          },
          {
            id: "builtin.terminal",
            name: t("Terminal"),
            description: t(
              "Built-in plugin for opening a shell in the current Space. It stays out of the workbench and loads only after you enable it."
            ),
            enabled: builtInPlugins.terminal,
            details: <TerminalPluginDetails />,
          },
        ]}
        onOpenPage={space ? navigatePluginPage : undefined}
        selectedPluginId={pluginDetailId}
        onSelectPlugin={handleSelectPlugin}
        onUninstalled={handlePluginUninstalled}
        onPluginNameChange={(name) => {
          if (name && pluginDetailId) pluginNameCache.set(pluginDetailId, name)
          setPluginDetailName(name)
        }}
      />
    </section>
  )
  if (!space) {
    if (initialSpaceOpening) return null
    if (startupFailure)
      return (
        <main className="editor-empty" role="alert">
          <StartupComplete />
          <h2>{t("Could not open your Space")}</h2>
          <p>{error}</p>
          <button
            type="button"
            className="editor-empty-action"
            disabled={openingSpace}
            onClick={() =>
              void bindSpace(async () => {
                const latest = (await window.eidosLite.listRecentSpaces())[0]
                if (!latest) {
                  setStartupFailure(false)
                  return null
                }
                return window.eidosLite.openRecentSpace(latest.id)
              })
            }
          >
            {t("Retry")}
          </button>
          <button
            type="button"
            className="editor-empty-action"
            disabled={openingSpace}
            onClick={() => void openSpace()}
          >
            {t("Choose another Space")}
          </button>
        </main>
      )
    if (whatsNew.open)
      return (
        <main className="whats-new-welcome">
          <StartupComplete />
          <header className="file-titlebar">
            <strong>RELEASE_NOTES.md</strong>
            <button
              type="button"
              className="icon-button"
              aria-label="Close RELEASE_NOTES.md"
              onClick={whatsNew.close}
            >
              <X />
            </button>
          </header>
          <WhatsNewPage />
        </main>
      )
    return (
      <>
        <StartupComplete />
        <Welcome
          appInfo={appInfo}
          opening={openingSpace}
          error={error}
          recents={recentSpaces}
          onNew={newSpace}
          onOpen={openSpace}
          onOpenRecent={(id) => void openRecentSpace(id)}
          onRemoveRecent={(id) => void removeRecentSpace(id)}
          onClone={() => setWelcomeClone(true)}
          onOpenSettings={() => void window.eidosLite.openSettings()}
          pendingPluginName={
            pluginInstallRequest?.package?.manifest.name ??
            pluginInstallRequest?.id
          }
          onCopyDiagnostics={() => void copyDiagnostics()}
          diagnosticsCopied={diagnosticsCopied}
        />
        {welcomeClone ? (
          <Suspense fallback={null}>
            <SyncPanel
              mode="clone"
              platform={platform}
              cacheKey="welcome"
              hasUncheckpointedChanges={false}
              onClose={() => setWelcomeClone(false)}
              onRequestClone={() => setWelcomeClone(true)}
              onClone={(snapshot) => {
                acceptSpaceSnapshot(snapshot)
                setWelcomeClone(false)
                void window.eidosLite
                  .listRecentSpaces()
                  .then(setRecentSpaces, (cause) =>
                    setError(errorMessage(cause))
                  )
              }}
            />
          </Suspense>
        ) : null}
      </>
    )
  }

  const mergeConflictCount =
    syncMergeStatus.state === "merging" ? syncMergeStatus.unmergedCount : 0
  const syncBadgeCount = mergeConflictCount || space.graft.sync?.ahead || 0
  const hostedSyncQueueStatus = space.graft.sync ? syncQueueStatus : null
  const automaticDraftsWaiting =
    automaticSyncMode !== "off" &&
    Boolean(space.graft.sync) &&
    (eidosPendingEdits || Object.keys(textFileDrafts).length > 0)
  const hostedSyncLabel =
    automaticDraftsWaiting && hostedSyncQueueStatus?.state !== "running"
      ? t("Automatic Sync is waiting for unsubmitted edits")
      : syncQueueLabel(hostedSyncQueueStatus)
  const versionChangeCount =
    syncMergeStatus.state !== "merging" &&
    space.graft.initialized &&
    space.graft.clean === false
      ? Math.max(1, space.graft.changedPaths ?? 1)
      : 0
  const versionChangeLabel =
    versionChangeCount > 99 ? "99+" : String(versionChangeCount)
  const localInteractionBlocked = blocksLocalInteraction(space.operation.phase)
  const publishMenu = publishMenuAvailability(
    publishAccountState,
    localInteractionBlocked
  )
  const titlebarPresentation = fileTitlebarPresentation(
    space.name,
    activeDocumentPath,
    busyFile,
    pluginEditor?.relativePath === activeDocumentPath
      ? {
          documentPath: pluginEditor.relativePath,
          label: pluginEditor.editor.pluginName,
        }
      : textPreview?.type === "text" &&
          textPreview.relativePath === activeDocumentPath &&
          isMarkdownTextFile(textPreview.relativePath)
        ? {
            documentPath: textPreview.relativePath,
            label: t(
              textPreviewEditingMode === "source" ? "Source" : "Rich text"
            ),
          }
        : textPreview?.type === "text" &&
            textPreview.relativePath === activeDocumentPath &&
            textPreview.browserPreview?.kind === "html"
          ? {
              documentPath: textPreview.relativePath,
              label: t(textPreviewHtmlMode === "source" ? "Source" : "Preview"),
            }
          : null
  )
  const titlebarDocumentDraggable =
    !localInteractionBlocked &&
    !titlebarPresentation.pending &&
    activeDocumentEntry !== null &&
    activeDocumentEntry.kind !== "directory"
  const openEntryContextMenu = (
    entry: SpaceTreeEntry,
    x: number,
    y: number,
    entries: SpaceTreeEntry[] = [entry],
    expansionActions?: TreeExpansionActions,
    sidebarTab?: WorkspaceTab
  ) => {
    setRootClipboardMenu(null)
    if (!sidebarTab) setSelectedEntry(entries.length === 1 ? entry : null)
    void refreshPublicationBindings()
    void refreshPublishAccountState()
    setContextMenu({
      sidebarTab,
      entry,
      entries,
      expansionActions,
      x,
      y,
    })
  }
  const openRootContextMenu = (x: number, y: number) => {
    setContextMenu(null)
    setRootClipboardMenu({ x, y })
  }
  const navigateExplorerDirectory = async (path: string | null) => {
    const request = ++folderNavigationRef.current
    if (!path) {
      setExplorerFolder(null)
      setSelectedEntry(null)
      return
    }
    try {
      const resolved = await resolveSpaceEntry(space, path, (directory) =>
        window.eidosLite.loadSpaceDirectory(directory)
      )
      if (request !== folderNavigationRef.current) return
      if (resolved.entry?.kind !== "directory")
        throw new Error(t("Folder is no longer available."))
      const snapshot = resolved.entry.childrenLoaded
        ? resolved.snapshot
        : await window.eidosLite.loadSpaceDirectory(path)
      if (request !== folderNavigationRef.current) return
      acceptSpaceSnapshot(snapshot)
      setExplorerFolder({ spaceId: space.id, path })
      setSelectedEntry(null)
      setExplorerSearchVisible(false)
    } catch (cause) {
      if (request === folderNavigationRef.current) setError(errorMessage(cause))
    }
  }
  const activateDocumentTitle = async (menu?: { x: number; y: number }) => {
    if (!activeDocumentPath || busyFile || localInteractionBlocked) return
    const requested = titleActionRef.current
    try {
      const resolved = await resolveSpaceEntry(
        space,
        activeDocumentPath,
        (directory) => window.eidosLite.loadSpaceDirectory(directory)
      )
      if (
        titleActionRef.current.path !== requested.path ||
        titleActionRef.current.spaceId !== requested.spaceId
      )
        return
      if (!resolved.entry)
        throw new Error(
          `${activeDocumentPath} is no longer available in this Space.`
        )
      acceptSpaceSnapshot(resolved.snapshot)
      setSelectedEntry(resolved.entry)
      if (menu) openEntryContextMenu(resolved.entry, menu.x, menu.y)
      else {
        if (
          explorerDirectory &&
          !activeDocumentPath.startsWith(`${explorerDirectory}/`)
        ) {
          folderNavigationRef.current += 1
          setExplorerFolder(null)
        }
        setSidebarCollapsed(false)
        setExplorerSearchVisible(false)
        setTreeRevealToken((value) => value + 1)
      }
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  const openSidebarTitleContextMenu = async (
    path: string,
    x: number,
    y: number
  ) => {
    if (localInteractionBlocked || pathMutationBusy) return
    const spaceId = space.id
    try {
      const resolved = await resolveSpaceEntry(space, path, (directory) =>
        window.eidosLite.loadSpaceDirectory(directory)
      )
      if (
        titleActionRef.current.spaceId !== spaceId ||
        titleActionRef.current.sidebarPath !== path
      )
        return
      if (!resolved.entry)
        throw new Error(`${path} is no longer available in this Space.`)
      acceptSpaceSnapshot(resolved.snapshot)
      openEntryContextMenu(
        resolved.entry,
        x,
        y,
        [resolved.entry],
        undefined,
        dock.active
      )
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  const syncStatus = mergeConflictCount
    ? t("{count} unresolved conflicts", { count: mergeConflictCount })
    : automaticDraftsWaiting ||
        (hostedSyncQueueStatus && hostedSyncQueueStatus.state !== "idle")
      ? t(hostedSyncLabel)
      : space.graft.sync
        ? historySyncPresentation(space.graft.sync, locale).title
        : t("Sync")
  const versionAction = (
    <SpaceActivityMenu
      name={space.name}
      count={space.graft.changedPaths ?? 0}
      conflict={!!mergeConflictCount}
      status={syncStatus}
      open={openChanges}
      type="button"
      className="icon-button titlebar-tool-button"
      data-titlebar-action="version"
      data-version-change-count={versionChangeCount}
      data-sync-queue-state={hostedSyncQueueStatus?.state ?? "idle"}
      data-sync-drafts-pending={automaticDraftsWaiting || undefined}
      aria-label={t("Space activity")}
      aria-description={syncStatus}
      data-shortcut-hint=""
    >
      {mergeConflictCount ? (
        <GitMerge />
      ) : hostedSyncQueueStatus?.state === "running" ? (
        <LoaderCircle className="spin" />
      ) : (
        <ListChecks />
      )}
      {(versionChangeCount > 0 || syncBadgeCount > 0) && (
        <span className="version-change-badge" aria-hidden="true">
          {mergeConflictCount
            ? "!"
            : versionChangeCount
              ? versionChangeLabel
              : "↑" + syncBadgeCount}
        </span>
      )}
    </SpaceActivityMenu>
  )
  const agent = agentContributions({
    t,
    enabled: agentPluginEnabled,
    sessionMode,
    showTasks: sessionMode && !agentRoute?.page,
    newSession: () => newSessionButton.current?.click(),
    showSessions,
    showSideChat,
    shortcut: workspaceShortcutLabel("new-file", macos, keyboardShortcuts),
  })
  const tabTypes: Record<string, TabDefinition> = {
    plugin: { title: t("Plugins"), icon: Puzzle, menu: false },
    new: { title: t("New tab"), icon: Plus, menu: false },
    ...agent.tabs,
    changes: {
      title: t("Changes"),
      icon: ListChecks,
      count: versionChangeCount || undefined,
    },
    browser: { title: t("Browser"), icon: Globe },
    history: { title: t("History"), icon: History },
    sync: { title: t("Sync settings"), icon: Cloud, menu: false },
    files: { title: t("Files"), icon: Files },
    file: { title: t("File preview"), icon: DockFile, menu: false },
    ...(terminalPluginEnabled
      ? { terminal: { title: t("Terminal"), icon: DockTerminal } }
      : {}),
  }
  function selectTab(tab: WorkspaceTab) {
    if (tab.kind === "browser" && !tab.resource && !tab.preview)
      return dock.open({ ...tab, resource: crypto.randomUUID() })
    const activate = tabTypes[tab.kind]?.activate
    if (activate) return activate()
    if (tab.kind === "terminal") {
      setTerminalPanelInitialized(true)
      setTerminalPanelOpen(false)
    }
    if (tab.kind === "changes" || tab.kind === "history") openChanges(tab.kind)
    else dock.open(tab)
  }
  function toggleDock() {
    if (dockVisible) dock.hide()
    else
      selectTab(
        dock.active && tabTypes[dock.active.kind]
          ? dock.active
          : { kind: "new" }
      )
  }
  const closeChanges = () => changesTab && dock.close(changesTab)
  const syncTab = dock.tabs.find((tab) => tab.kind === "sync")
  const closeSync = () => syncTab && dock.close(syncTab)
  const syncInspector =
    syncTab || mergeWorkbenchOpen ? (
      <Suspense fallback={null}>
        {space.graft.initialized || syncTab?.entry === "clone" ? (
          <SyncPanel
            key={space.id}
            mode={syncTab?.entry === "clone" ? "clone" : "enable"}
            variant="inspector"
            platform={platform}
            cacheKey={space.id}
            onClone={() => {
              onSpaceReplaced()
            }}
            hasUncheckpointedChanges={
              syncMergeStatus.state !== "merging" &&
              space.graft.initialized &&
              space.graft.clean === false
            }
            syncHistory={space.graft.sync}
            hasCloudConnection={space.cloudSyncConnection}
            onClose={closeSync}
            onRequestClone={() => openSync("clone")}
            onReviewLocal={() => {
              openChanges()
            }}
            onMergeStatusChange={(merge) => {
              setSyncMergeStatus(merge)
              if (merge.state === "none" && mergeInitialPath !== undefined) {
                setVersionRefreshKey((current) => current + 1)
                reloadVersionDiffRoute()
                if (reviewOrigin.current && agentPluginEnabled)
                  recordNavigationLocation(reviewOrigin.current)
                else recordNavigationLocation(activeDocumentPath)
                openSync()
              }
            }}
            mergeStatus={syncMergeStatus}
            onReviewMerge={(path, table) => {
              dock.setMax(false)
              recordNavigationLocation({
                type: "merge",
                path: path ?? "",
                tableName: table,
              })
              openSync()
            }}
            onSpaceChange={acceptSpaceSnapshot}
            onFilesMaterialized={refreshMaterializedFiles}
          />
        ) : (
          <SyncLocalVersionGate
            variant="inspector"
            platform={platform}
            onSpaceChange={acceptSpaceSnapshot}
            onClose={closeSync}
            onOpenVersions={() => {
              openHistory()
            }}
          />
        )}
      </Suspense>
    ) : null
  const terminalOwnsTitlebarNavigation =
    sidebarCollapsed && workbenchSurfaces.terminal === "side"
  const navigationControls = sidebarCollapsed ? (
    <TitlebarNavigation
      collapsed
      canGoBack={canGoBack}
      canGoForward={canGoForward}
      onToggle={toggleSidebar}
      onBack={() => navigateHistory(-1)}
      onForward={() => navigateHistory(1)}
    />
  ) : null
  const maximizedDock = dockVisible && dock.max
  const collapsedTitlebarNavigation = maximizedDock ? null : navigationControls
  const closeExplorerSearch = () => {
    flushSync(() => setExplorerSearchVisible(false))
    setExplorerSearchQuery("")
    if (pluginExplorer.selected && !pluginExplorer.error)
      document
        .querySelector<HTMLIFrameElement>("#workspace-files-panel iframe")
        ?.focus({ preventScroll: true })
    else searchEntryRef.current?.focus({ preventScroll: true })
  }
  const spaceSwitcher = (
    <SpaceSwitcher
      name={space.name}
      readOnly={space.readOnly}
      currentId={space.id}
      recents={recentSpaces}
      disabled={openingSpace || localInteractionBlocked}
      onOpen={openSpace}
      onNew={newSpace}
      onRecent={openRecentSpace}
      onClone={() => openSync("clone")}
    />
  )
  const workspaceSearchPanel = (
    <>
      <WorkspaceHeading
        onRootContextMenu={openRootContextMenu}
        sort={explorerSort}
        onSortChange={setExplorerSort}
        fileFilter={explorerFileFilter}
        fileFilterOpen={explorerFilterVisible}
        fileFilterRef={explorerFilterTrigger}
        onToggleFileFilter={
          !pluginExplorer.selected || pluginExplorer.error
            ? () => setExplorerFilterVisible((visible) => !visible)
            : undefined
        }
        name={space.name}
        spaceSwitcher={spaceSwitcher}
        path={space.displayPath}
        directory={explorerDirectory}
        onNavigateDirectory={(path) => void navigateExplorerDirectory(path)}
        onManageFiles={() => void openFileMetadata(explorerDirectory)}
        navigationDisabled={
          pathMutationBusy || localInteractionBlocked || busyFile !== null
        }
        searching={explorerSearchVisible}
        query={explorerSearchQuery}
        onQueryChange={setExplorerSearchQuery}
        focusToken={explorerSearchFocusToken}
        searchRef={searchEntryRef}
        shortcut=""
        onSearch={() => {
          setExplorerLayout("tree")
          setExplorerSearchVisible(true)
          setExplorerSearchFocusToken((current) => current + 1)
        }}
        onBack={closeExplorerSearch}
        actions={[
          {
            label: t("New File"),
            icon: <FilePlus2 />,
            disabled:
              pathMutationBusy || localInteractionBlocked || space.readOnly,
            shortcut: workspaceShortcutLabel(
              "new-file",
              macos,
              keyboardShortcuts
            ),
            ariaShortcut: workspaceShortcutAriaKeyShortcuts(
              "new-file",
              macos,
              keyboardShortcuts
            ),
            run: () =>
              setPathDialog({
                action: "create-file",
                entry: explorerDirectory ? explorerDirectoryEntry : null,
              }),
          },
          {
            label: t("New folder"),
            icon: <FolderPlus />,
            disabled:
              pathMutationBusy || localInteractionBlocked || space.readOnly,
            run: () =>
              setPathDialog({
                action: "create-folder",
                entry: explorerDirectory ? explorerDirectoryEntry : null,
              }),
          },
          {
            label: t("Import files"),
            icon: <Upload />,
            disabled:
              pathMutationBusy || localInteractionBlocked || space.readOnly,
            run: () => {
              void importFiles(explorerDirectory)
            },
          },
        ]}
      />
      {explorerSearchVisible ? (
        <WorkspaceSearchActions
          macos={macos}
          keyboardShortcuts={keyboardShortcuts}
          disabled={localInteractionBlocked || !!pathDialog}
          onOpen={(mode) =>
            setQuickOpen({ mode, initialQuery: explorerSearchQuery })
          }
        />
      ) : null}
    </>
  )
  const workbench = (
    <div
      ref={workbenchRef}
      className="workbench"
      data-tab-max={maximizedDock}
      data-tab-terminal={dockTerminal}
      data-session-mode={sessionMode}
      data-help-page-open={helpPageOpen ? "true" : "false"}
      data-platform={platform}
      data-service-environment={appInfo?.services.name ?? "unknown"}
      data-sidebar-collapsed={sidebarCollapsed ? "true" : "false"}
      data-terminal-open={terminalPanelVisible ? "true" : "false"}
      data-terminal-layout={terminalLayout}
      data-content-surface={workbenchSurfaces.content}
      data-right-sidebar-open={rightSidebarVisible ? "true" : "false"}
      data-right-sidebar-view={workbenchSurfaces.right ?? "none"}
      data-terminal-bottom-open={
        workbenchSurfaces.terminal === "bottom" ? "true" : "false"
      }
      style={
        {
          "--space-sidebar-width": `${sidebarWidth}px`,
          "--space-sidebar-min-width": sidebarCollapsed
            ? "0px"
            : `${MIN_SIDEBAR_WIDTH}px`,
          "--space-sidebar-track-width": sidebarCollapsed
            ? "0px"
            : `${sidebarWidth}px`,
          "--terminal-panel-height": `${terminalPanelHeight}px`,
          "--terminal-panel-width": `${terminalPanelWidth}px`,
          "--right-sidebar-width": `${rightSidebarWidth}px`,
        } as CSSProperties
      }
    >
      <aside
        className="space-sidebar"
        aria-hidden={sidebarCollapsed}
        onKeyDown={(event) => {
          if (
            explorerSearchVisible &&
            event.key === "Escape" &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            event.stopPropagation()
            closeExplorerSearch()
          }
        }}
      >
        <header className="sidebar-header">
          <TitlebarNavigation
            collapsed={false}
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            onToggle={toggleSidebar}
            onBack={() => navigateHistory(-1)}
            onForward={() => navigateHistory(1)}
          />
          <ExplorerLayoutSwitch
            agentFirst={agentFirst}
            value={explorerLayout}
            sessions={sessionMode}
            onSessions={agentPluginEnabled ? showSessions : undefined}
            plugins={pluginExplorer.choices}
            selectedPlugin={
              pluginExplorer.error ? null : pluginExplorer.selected
            }
            onPluginSelect={(key) => {
              returnToDocument()
              void pluginExplorer.select(key)
              setExplorerSearchVisible(false)
              setExplorerSearchQuery("")
            }}
            disabled={localInteractionBlocked || pathMutationBusy}
            onChange={showFiles}
          />
        </header>
        {pluginExplorer.instance && !pluginExplorer.error ? (
          <StartupComplete />
        ) : null}
        <div
          className="pi-session-host"
          ref={setSessionList}
          hidden={!sessionMode}
        />
        <PluginExplorerPanel
          key={space.id}
          explorer={pluginExplorer}
          state={pluginExplorerState}
          onNavigate={navigatePluginPage}
          onOpenFile={(path) => {
            const entry = findSpaceEntry(space.entries, path) ?? {
              name: path.split("/").at(-1)!,
              relativePath: path,
              kind: "file" as const,
              size: 0,
              modifiedAtMs: Date.now(),
            }
            setSelectedEntry(entry)
            void openEntry(entry)
          }}
          overlay={
            pluginExplorer.selected &&
            !pluginExplorer.error &&
            explorerSearchVisible
              ? workspaceSearchPanel
              : null
          }
        >
          {workspaceSearchPanel}
          {!explorerSearchVisible && explorerFilterVisible && (
            <Suspense fallback={null}>
              <ExplorerFilterBar
                key={space.id}
                theme={theme}
                timeZone={timeZone === "system" ? undefined : timeZone}
                weekStartsOnMonday={weekStartsOnMonday}
                filter={explorerFileFilter}
                entries={space.entries}
                open={explorerFilterVisible}
                triggerRef={explorerFilterTrigger}
                onChange={setExplorerFileFilter}
                respectGitignore={explorerIgnoreOptions.respectGitignore}
                onRespectGitignoreChange={(respectGitignore) =>
                  setExplorerIgnoreOptions({ respectGitignore })
                }
                onClose={() => {
                  setExplorerFilterVisible(false)
                }}
              />
            </Suspense>
          )}
          <nav className="explorer" aria-label={`${space.name} files`}>
            <Suspense
              fallback={
                <p className="explorer-busy" role="status">
                  <LoaderCircle className="spin" />{" "}
                  {t("Loading Space Explorer…")}
                </p>
              }
            >
              <StartupComplete />
              <div
                className="explorer-layout-surface"
                data-active={explorerLayout === "tree"}
                aria-hidden={explorerLayout !== "tree"}
                ref={(node) => {
                  if (node) node.inert = explorerLayout !== "tree"
                }}
              >
                <SpaceFileTree
                  clipboard={explorerClipboard}
                  macos={macos}
                  onRootContextMenu={openRootContextMenu}
                  spaceId={space.id}
                  sort={explorerSort}
                  nameQuery={explorerSearchVisible ? explorerSearchQuery : ""}
                  fileFilter={explorerFileFilter}
                  filtering={filteredExplorer.loading}
                  filterError={filteredExplorer.error}
                  onRetryFilter={filteredExplorer.retry}
                  key={`${space.id}:${explorerDirectory ?? ""}`}
                  rootDirectory={explorerDirectory}
                  entries={filteredExplorer.entries}
                  activePath={activeDocumentPath}
                  revealToken={treeRevealToken}
                  disabled={localInteractionBlocked || pathMutationBusy}
                  opening={busyFile !== null}
                  visible={
                    explorerLayout === "tree" &&
                    (!pluginExplorer.selected || Boolean(pluginExplorer.error))
                  }
                  renameRequest={
                    explorerLayout === "tree" ? treeRenameRequest : null
                  }
                  onSelect={setSelectedEntry}
                  onOpen={(entry) => void openEntry(entry)}
                  onLoadDirectory={(relativePath) => {
                    return window.eidosLite
                      .loadSpaceDirectory(relativePath)
                      .then((snapshot) => {
                        if (launchSpace.current?.id === snapshot.id)
                          acceptSpaceSnapshot(snapshot)
                      })
                  }}
                  onMove={moveTreeEntries}
                  onImportFiles={async (files, targetDirectory) => {
                    setPathMutationBusy(true)
                    setError(null)
                    try {
                      applyPathMutation(
                        await window.eidosLite.importDroppedFiles(
                          files,
                          targetDirectory
                        )
                      )
                    } catch (cause) {
                      setError(errorMessage(cause))
                    } finally {
                      setPathMutationBusy(false)
                    }
                  }}
                  onMoveError={(cause) =>
                    setError(
                      `Could not move selected items. ${errorMessage(cause)}`
                    )
                  }
                  onRename={renameTreeEntry}
                  onRenameError={(cause) =>
                    setError(`Could not rename item. ${errorMessage(cause)}`)
                  }
                  onContextMenu={openEntryContextMenu}
                  onExpansionActionsChange={setTreeExpansionActions}
                />
              </div>
              <div
                className="explorer-layout-surface"
                data-active={explorerLayout === "modified"}
                aria-hidden={explorerLayout !== "modified"}
                ref={(node) => {
                  if (node) node.inert = explorerLayout !== "modified"
                }}
              >
                <SpaceFileGroups
                  spaceId={space.id}
                  respectGitignore={explorerIgnoreOptions.respectGitignore}
                  directory={explorerDirectory}
                  fileFilter={explorerFileFilter}
                  calendarExecution={explorerCalendarExecution}
                  changes={
                    space.externalChangePaths ??
                    space.materializedPaths ??
                    undefined
                  }
                  key={`${space.id}:${explorerDirectory ?? ""}`}
                  entries={space.entries}
                  sort={explorerSort}
                  visible={
                    explorerLayout === "modified" &&
                    !explorerSearchVisible &&
                    (!pluginExplorer.selected || Boolean(pluginExplorer.error))
                  }
                  activePath={activeDocumentPath}
                  revealToken={treeRevealToken}
                  disabled={localInteractionBlocked || pathMutationBusy}
                  openingPath={busyFile}
                  loading={filteredExplorer.loading}
                  error={filteredExplorer.error}
                  hasFilter={countExplorerFilterRules(explorerFileFilter) > 0}
                  renameRequest={treeRenameRequest}
                  onRetry={filteredExplorer.retry}
                  onClearFilter={() =>
                    setExplorerFileFilter(ALL_EXPLORER_FILES)
                  }
                  onShowTree={() => setExplorerLayout("tree")}
                  onSelect={setSelectedEntry}
                  onOpen={(entry) => void openEntry(entry)}
                  onRename={renameTreeEntry}
                  onRenameError={(cause) =>
                    setError(`Could not rename item. ${errorMessage(cause)}`)
                  }
                  onContextMenu={openEntryContextMenu}
                />
              </div>
            </Suspense>
          </nav>
        </PluginExplorerPanel>
        <footer className="sidebar-footer">
          <FileClipboardStatus />
          {whatsNew.unread && (
            <div className="whats-new-notice">
              <button type="button" onClick={whatsNew.show}>
                <span>
                  {t("Updated to {version}", { version: releaseVersion })}
                </span>
                <small>{t("See what's new")} →</small>
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={whatsNew.dismiss}
                aria-label={t("Dismiss")}
              >
                <X />
              </button>
            </div>
          )}
          <div className="sidebar-footer-row">
            <ShortcutButton
              command="settings"
              className="sidebar-settings-button"
              data-sidebar-action="settings"
              aria-label={t("Settings")}
              onClick={() => void window.eidosLite.openSettings()}
            >
              <Settings aria-hidden="true" />
            </ShortcutButton>
            <button
              type="button"
              className="sidebar-settings-button"
              data-sidebar-action="plugins"
              aria-label={t("Plugins")}
              disabled={pathMutationBusy || localInteractionBlocked}
              aria-current={workspaceTool === "plugins" ? "page" : undefined}
              onClick={goToPluginsList}
              title={t("Plugins")}
            >
              <Blocks aria-hidden="true" />
            </button>
            <button
              type="button"
              className="sidebar-settings-button"
              aria-label={t("Publish")}
              title={t("Publish")}
              aria-current={workspaceTool === "publish" ? "page" : undefined}
              disabled={!space || pathMutationBusy || localInteractionBlocked}
              onClick={() => {
                setPublishSiteId(null)
                setWorkspaceTool("publish")
                setPluginPage(null)
                recordNavigationLocation({ type: "publish" })
              }}
            >
              <Upload aria-hidden="true" />
            </button>
            <div className="sidebar-pages-target" ref={setSidebarPagesTarget} />
            <SidebarHelp
              onGettingStarted={
                GETTING_STARTED_ENABLED ? guide.show : undefined
              }
              onFeedback={() => {
                void window.eidosLite
                  .openExternalUrl(FEEDBACK_URL)
                  .catch((cause: unknown) => setError(errorMessage(cause)))
              }}
              onReleaseNotes={whatsNew.show}
              updateStatus={updateStatus}
              onCheckForUpdates={async () => {
                setUpdateStatus(await window.eidosLite.checkForUpdates())
              }}
            />
          </div>
          {isSidebarUpdateVisible(updateStatus) ? (
            <SidebarUpdateAction
              status={updateStatus}
              onDownload={() => void window.eidosLite.downloadUpdate()}
              onRestart={() => void window.eidosLite.restartToInstallUpdate()}
            />
          ) : null}
        </footer>
      </aside>

      <div
        className="sidebar-resizer"
        data-sidebar-resizer
        role="separator"
        aria-label={t("Resize Space Explorer")}
        aria-orientation="vertical"
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuenow={sidebarWidth}
        tabIndex={sidebarCollapsed ? -1 : 0}
        onPointerDown={startSidebarResize}
        onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          event.preventDefault()
          const step = event.shiftKey ? 32 : 16
          adjustSidebarWidth(
            event.key === "ArrowLeft" ? -step : step,
            event.currentTarget.parentElement
          )
        }}
      />

      <main
        className="editor-region"
        id="main-content"
        hidden={
          sessionMode ||
          (!editorSurfaceVisible &&
            !helpPageOpen &&
            !pluginPage &&
            !pluginsVisible)
        }
        data-help-page-open={helpPageOpen ? "true" : "false"}
      >
        <header className="file-titlebar">
          {sidebarCollapsed && !terminalOwnsTitlebarNavigation
            ? collapsedTitlebarNavigation
            : null}
          <div className="file-titlebar-identity">
            <div>
              {mobileGuideOpen ? (
                <strong>{t("Open on your phone")}</strong>
              ) : workspaceTool === "publish" ? (
                <strong>{t("Publish")}</strong>
              ) : pluginsVisible ? (
                <div className="file-titlebar-breadcrumbs">
                  {pluginDetailId ? (
                    <>
                      <button
                        type="button"
                        className="file-titlebar-breadcrumb-link"
                        onClick={goToPluginsList}
                      >
                        <strong>{t("Plugins")}</strong>
                      </button>
                      <span
                        className="file-titlebar-breadcrumb-separator"
                        aria-hidden="true"
                      >
                        /
                      </span>
                      <strong className="file-titlebar-breadcrumb-current">
                        {pluginDetailName || pluginDetailId}
                      </strong>
                    </>
                  ) : (
                    <strong className="file-titlebar-breadcrumb-current">
                      {t("Plugins")}
                    </strong>
                  )}
                </div>
              ) : pluginPage ? (
                <strong>
                  {pluginPageTitle?.key === pluginPage
                    ? pluginPageTitle.label
                    : ""}
                </strong>
              ) : whatsNew.open ? (
                <strong>RELEASE_NOTES.md</strong>
              ) : activeDocumentPath === SPACE_FILE_METADATA_PATH &&
                !titlebarPresentation.pending ? (
                <nav
                  className="file-titlebar-breadcrumbs"
                  data-file-metadata-breadcrumbs
                  aria-label={t("File management folder")}
                >
                  {[
                    space.name,
                    ...(recordLocation?.directory ?? "")
                      .split("/")
                      .filter(Boolean),
                  ].map((segment, index, segments) => (
                    <Fragment key={index}>
                      {index > 0 ? (
                        <span
                          className="file-titlebar-breadcrumb-separator"
                          aria-hidden="true"
                        >
                          /
                        </span>
                      ) : null}
                      <button
                        type="button"
                        className="file-titlebar-breadcrumb-link"
                        title={
                          index === 0
                            ? space.displayPath
                            : (recordLocation?.directory ?? "")
                                .split("/")
                                .slice(0, index)
                                .join("/")
                        }
                        disabled={localInteractionBlocked || busyFile !== null}
                        aria-current={
                          index === segments.length - 1 ? "location" : undefined
                        }
                        onClick={() =>
                          void openFileMetadata(
                            (recordLocation?.directory ?? "")
                              .split("/")
                              .slice(0, index)
                              .join("/")
                          )
                        }
                      >
                        <strong>{segment}</strong>
                      </button>
                    </Fragment>
                  ))}
                  <button
                    type="button"
                    className="icon-button"
                    title={t("Rescan files and properties")}
                    aria-label={t("Refresh")}
                    aria-busy={refreshingFiles}
                    disabled={refreshingFiles || localInteractionBlocked}
                    onClick={async () => {
                      setRefreshingFiles(true)
                      try {
                        await window.eidosLite.refreshFileMetadata()
                      } catch (cause) {
                        setError(
                          t("Could not refresh Files. {message}", {
                            message: errorMessage(cause),
                          })
                        )
                      } finally {
                        setRefreshingFiles(false)
                      }
                    }}
                  >
                    <RefreshCw
                      size={14}
                      className={refreshingFiles ? "spin" : undefined}
                    />
                  </button>
                </nav>
              ) : activeDocumentPath && !titlebarPresentation.pending ? (
                <button
                  type="button"
                  className="file-titlebar-document"
                  title={`${activeDocumentPath} — ${t("Reveal in Explorer")}`}
                  aria-label={t("Reveal in Explorer")}
                  disabled={localInteractionBlocked}
                  draggable={titlebarDocumentDraggable}
                  onPointerDown={() => {
                    titleDragStartedRef.current = false
                  }}
                  onDragStart={(event) => {
                    if (!titlebarDocumentDraggable) {
                      event.preventDefault()
                      return
                    }
                    titleDragStartedRef.current = true
                    setSpacePathDragData(
                      event.dataTransfer,
                      activeDocumentPath,
                      [activeDocumentPath],
                      space.id
                    )
                  }}
                  onMouseEnter={(event) => {
                    setTitleHovered(true)
                    setTitleAltPressed(event.altKey)
                  }}
                  onMouseLeave={() => {
                    setTitleHovered(false)
                    setTitleAltPressed(false)
                  }}
                  onClick={(event) => {
                    // A drag must not reveal the file when the pointer lands
                    // back on its title. The next press starts a normal click.
                    if (titleDragStartedRef.current && event.detail > 0) {
                      event.preventDefault()
                      return
                    }
                    void activateDocumentTitle()
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    void activateDocumentTitle({
                      x: event.clientX,
                      y: event.clientY,
                    })
                  }}
                >
                  <strong>{titlebarPresentation.title}</strong>
                  {titlebarPresentation.editorLabel &&
                  !(titleHovered && titleAltPressed) ? (
                    <small className="file-titlebar-editor-label">
                      {titlebarPresentation.editorLabel}
                    </small>
                  ) : null}
                  {textPreview?.type === "media" &&
                  textPreview.relativePath === activeDocumentPath ? (
                    <MediaFileMetadata preview={textPreview} />
                  ) : null}
                  {titleHovered && titleAltPressed ? (
                    <small className="file-titlebar-path">
                      {activeDocumentPath}
                    </small>
                  ) : null}
                </button>
              ) : (
                <strong>{titlebarPresentation.title}</strong>
              )}
              {busyFile === SPACE_FILE_METADATA_PATH && (
                <small role="status">{t("Opening file index…")}</small>
              )}
              <span
                className="text-file-save-slot"
                ref={setTextSaveStatusTarget}
                hidden={
                  Boolean(pluginPage) ||
                  pluginsVisible ||
                  helpPageOpen ||
                  titlebarPresentation.pending ||
                  textPreview?.relativePath !== activeDocumentPath
                }
              />
              {!pluginPage &&
              !pluginsVisible &&
              !helpPageOpen &&
              activeDocumentDirty &&
              !titlebarPresentation.pending ? (
                <span
                  className="file-titlebar-dirty"
                  aria-label={t("Unsaved changes")}
                  title={t("Unsaved changes")}
                />
              ) : null}
            </div>
            {mobileGuideOpen || pluginsVisible || pluginPage ? (
              <button
                type="button"
                className="icon-button active-file-close"
                aria-label={t("Close")}
                onClick={closeCurrentPage}
              >
                <X />
              </button>
            ) : whatsNew.open ? (
              <button
                type="button"
                className="icon-button active-file-close"
                aria-label="Close RELEASE_NOTES.md"
                onClick={whatsNew.close}
              >
                <X />
              </button>
            ) : !pluginPage &&
              !pluginsVisible &&
              activeDocumentPath &&
              !titlebarPresentation.pending ? (
              <button
                type="button"
                className="icon-button active-file-close"
                aria-label={`Close ${activeDocumentPath}`}
                title={`Close ${activeDocumentPath}`}
                onClick={() => void closeActiveDocument()}
              >
                <X />
              </button>
            ) : null}
          </div>
          <div
            className="file-titlebar-actions"
            hidden={mobileGuideOpen || Boolean(pluginPage) || pluginsVisible}
            role="toolbar"
            aria-label={t("Space actions")}
          >
            {terminalPluginEnabled ? (
              <ShortcutButton
                ref={terminalToggleRef}
                command="toggle-terminal"
                className="icon-button titlebar-tool-button"
                data-titlebar-action="terminal"
                aria-pressed={terminalPanelVisible || dockTerminal}
                aria-label={t("Toggle terminal")}
                onClick={toggleTerminalPanel}
              >
                <SquareTerminal />
              </ShortcutButton>
            ) : null}
            {!sessionMode && versionAction}
            {!dockVisible && (
              <ShortcutButton
                command="toggle-right-sidebar"
                className="icon-button titlebar-tool-button"
                data-titlebar-action="workspace"
                aria-label={t("Workspace tabs")}
                disabled={mergeWorkbenchOpen}
                onClick={toggleDock}
              >
                <PanelRight />
              </ShortcutButton>
            )}
          </div>
        </header>

        <div className="open-file-runtime-state" hidden>
          {cachedFiles.map((file) => (
            <span
              key={file.sessionId}
              data-cached-file-path={file.relativePath}
            />
          ))}
        </div>

        {error ? (
          <div className="inline-error" role="alert">
            <CircleAlert />
            <span>
              {error}
              {error.includes(t(SPARK_ACTIVATION_REQUIRED)) && (
                <button
                  className="inline-error-action"
                  type="button"
                  onClick={() =>
                    void window.eidosLite.openSettingsDestination(
                      "account-sync"
                    )
                  }
                >
                  {t("Activate Spark in Account")}
                </button>
              )}
            </span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label={t("Dismiss error")}
            >
              <X />
            </button>
          </div>
        ) : null}

        {fileIssue ? (
          <FileRecoveryNotice
            issue={fileIssue}
            canRetry={Boolean(
              findSpaceEntry(space.entries, fileIssue.relativePath)?.kind ===
              "eidos"
            )}
            canReviewHistory={space.graft.initialized}
            onRetry={() => void retryFileIssue()}
            onReveal={() => {
              void window.eidosLite
                .revealPath(fileIssue.relativePath)
                .catch((cause) => setError(errorMessage(cause)))
            }}
            onReviewHistory={() => {
              setVersionInspection(null)
              openHistory()
            }}
            onDismiss={() => setFileIssue(null)}
          />
        ) : null}

        <div className="editor-work-area">
          <div className="editor-primary-area">
            <PluginWorkspace
              key={space.id}
              onPages={dock.setPages}
              onFileActions={handlePluginFileActions}
              onPageInSidebar={openPluginInSidebar}
              navigationVisible={!!sidebarPagesTarget}
              navigationTarget={sidebarPagesTarget}
              spaceId={space.id}
              activePage={pluginsVisible ? null : pluginPage}
              disabled={
                pathMutationBusy || localInteractionBlocked || !!pathDialog
              }
              commands={[
                {
                  key: "host/quick-open",
                  title: t("Quick Open"),
                  shortcut: workspaceShortcutLabel(
                    "quick-open",
                    macos,
                    keyboardShortcuts
                  ),
                  run: () => {
                    setQuickOpen({ mode: "name" })
                  },
                },
                {
                  key: "host/new-file",
                  title: t("New File"),
                  shortcut: sessionMode
                    ? undefined
                    : workspaceShortcutLabel(
                        "new-file",
                        macos,
                        keyboardShortcuts
                      ),
                  run: () =>
                    setPathDialog({
                      action: "create-file",
                      entry: selectedEntry,
                    }),
                },
                {
                  key: "host/plugins",
                  title: t("Plugins"),
                  run: goToPluginsList,
                },
                {
                  key: "host/theme",
                  title: t("Toggle theme"),
                  shortcut: workspaceShortcutLabel(
                    "toggle-theme",
                    macos,
                    keyboardShortcuts
                  ),
                  run: toggleTheme,
                },
                {
                  key: "host/sidebar",
                  title: t("Toggle Space Explorer"),
                  shortcut: workspaceShortcutLabel(
                    "toggle-sidebar",
                    macos,
                    keyboardShortcuts
                  ),
                  run: toggleSidebar,
                },
                {
                  key: "host/files-chats",
                  title: agentPluginEnabled
                    ? t("Switch between Files and Chats")
                    : t("Folders"),
                  shortcut: workspaceShortcutLabel(
                    "toggle-files-chats",
                    macos,
                    keyboardShortcuts
                  ),
                  run: toggleFilesChats,
                },
                {
                  key: "host/right-sidebar",
                  title: t("Workspace tabs"),
                  shortcut: dockShortcutLabel,
                  run: toggleDock,
                },
                ...agent.commands,
                ...(terminalPluginEnabled
                  ? [
                      {
                        key: "host/terminal",
                        title: t("Toggle terminal"),
                        shortcut: terminalShortcutLabel,
                        run: toggleTerminalPanel,
                      },
                    ]
                  : []),
              ]}
              onPage={(key) => {
                navigatePluginPage(key)
              }}
              document={
                !pluginPage &&
                !pluginsVisible &&
                !helpPageOpen &&
                editorSurfaceVisible &&
                textPreview
                  ? {
                      path: textPreview.relativePath,
                      draft: textFileDrafts[textPreview.relativePath]
                        ? {
                            text: textFileDrafts[textPreview.relativePath]!
                              .content,
                            expectedRevision:
                              textFileDrafts[textPreview.relativePath]!
                                .revision,
                          }
                        : undefined,
                    }
                  : undefined
              }
              onDraft={(path, draft) =>
                updateTextFileDraft(
                  path,
                  draft
                    ? {
                        content: draft.text,
                        revision: draft.expectedRevision,
                      }
                    : null
                )
              }
              onActionComplete={async (path) => {
                const spaceId = space.id
                const preview = await window.eidosLite.previewTextFile(path)
                // Activation and saving can finish after navigation. Refresh
                // only the same file in the same Space.
                if (
                  titleActionRef.current.spaceId !== spaceId ||
                  titleActionRef.current.path !== path
                )
                  return
                setTextPreview(preview)
                setTextPreviewReloadToken((token) => token + 1)
              }}
              onOpenFile={(path) => {
                const entry = findSpaceEntry(space.entries, path) ?? {
                  name: path.split("/").at(-1)!,
                  relativePath: path,
                  kind: "file" as const,
                  size: 0,
                  modifiedAtMs: Date.now(),
                }
                setSelectedEntry(entry)
                void openEntry(entry)
              }}
            />
            {workspaceTool === "plugins" && pluginManager}
            {workspaceTool === "publish" && (
              <PublishManagement
                siteId={publishSiteId}
                setSiteId={(siteId) => {
                  setPublishSiteId(siteId)
                  recordNavigationLocation(
                    siteId ? { type: "publish", siteId } : { type: "publish" }
                  )
                }}
                key={JSON.stringify([
                  appInfo?.services.publishOrigin,
                  publishAccountId,
                  space.id,
                ])}
                accountId={publishAccountId}
                origin={appInfo?.services.publishOrigin}
                bindings={publicationBindings.filter(
                  (binding) => binding.spaceId === space.id
                )}
                onCollect={collectPublicationBinding}
                onOpenResponses={(binding) => {
                  const entry = findSpaceEntry(
                    space.entries,
                    binding.relativePath
                  ) ?? {
                    name: binding.relativePath.split("/").at(-1)!,
                    relativePath: binding.relativePath,
                    kind: "eidos" as const,
                    size: 0,
                    modifiedAtMs: 0,
                  }
                  void openEntry(entry, {
                    formViewId: binding.formViewId ?? undefined,
                    pluginEditor: "builtin",
                  })
                }}
                onUpdate={(binding, site, rect) => {
                  const path = binding.relativePath
                  const entry = findSpaceEntry(space.entries, path) ?? {
                    name: path.split("/").at(-1)!,
                    relativePath: path,
                    kind: site
                      ? "directory"
                      : path.endsWith(".eidos")
                        ? "eidos"
                        : "file",
                    size: 0,
                    modifiedAtMs: 0,
                  }
                  setPublishPanel({
                    entry,
                    x: rect.left,
                    y: rect.bottom,
                    binding,
                    siteName: site
                      ? binding.slug.slice("sites/".length)
                      : undefined,
                  })
                }}
              />
            )}
            <div
              className="editor-work-content"
              hidden={pluginsVisible}
              ref={(element) => {
                element?.toggleAttribute("inert", pathMutationBusy)
              }}
            >
              {pluginPage ? (
                <PluginPage
                  key={`${space.id}/${pluginPage}/${pluginPageRevision}`}
                  pageKey={pluginPage}
                  visible={!pluginsVisible}
                  onNavigate={navigatePluginPage}
                  onClose={closeCurrentPage}
                  onTitleChange={(label) =>
                    setPluginPageTitle({ key: pluginPage, label })
                  }
                  onOpenFile={(path) => {
                    const entry = findSpaceEntry(space.entries, path) ?? {
                      name: path.split("/").at(-1)!,
                      relativePath: path,
                      kind: "file" as const,
                      size: 0,
                      modifiedAtMs: Date.now(),
                    }
                    setSelectedEntry(entry)
                    void openEntry(entry)
                  }}
                />
              ) : textPreview &&
                pluginEditor?.relativePath === textPreview.relativePath ? (
                <PluginEditor
                  key={pluginEditor.ticket}
                  instance={pluginEditor}
                  onNavigate={navigatePluginPage}
                  onOpenFile={(path) => {
                    const entry = findSpaceEntry(space.entries, path) ?? {
                      name: path.split("/").at(-1)!,
                      relativePath: path,
                      kind: path.toLowerCase().endsWith(".eidos")
                        ? ("eidos" as const)
                        : ("file" as const),
                      size: 0,
                      modifiedAtMs: 0,
                    }
                    setSelectedEntry(entry)
                    void openEntry(entry)
                  }}
                  onDraft={(change) =>
                    updateTextFileDraft(
                      pluginEditor.relativePath,
                      change
                        ? {
                            content: change.text,
                            revision: change.expectedRevision,
                          }
                        : null
                    )
                  }
                  onFallback={() => {
                    const entry = findSpaceEntry(
                      space.entries,
                      pluginEditor.relativePath
                    )
                    if (entry)
                      void openEntry(entry, { pluginEditor: "builtin" })
                  }}
                  onRetry={() => {
                    const entry = findSpaceEntry(
                      space.entries,
                      pluginEditor.relativePath
                    )
                    if (entry)
                      void openEntry(entry, {
                        pluginEditor: pluginEditor.editor.key,
                      })
                  }}
                />
              ) : textPreview ? (
                textPreview.type === "media" ? (
                  <MediaFilePreview
                    preview={textPreview}
                    focusRequestToken={fileSurfaceFocusRequestToken}
                  />
                ) : (
                  <TextFilePreview
                    key={`${textPreview.type === "text" ? (textPreview.editorIdentity ?? textPreview.relativePath) : textPreview.relativePath}:${textPreviewReloadToken}`}
                    preview={textPreview}
                    draft={textFileDrafts[textPreview.relativePath]}
                    saveStatusTarget={textSaveStatusTarget}
                    theme={theme}
                    markdownFileEditingMode={textPreviewEditingMode}
                    htmlFileOpenMode={textPreviewHtmlMode}
                    markdownCompatibilityProfile={markdownCompatibilityProfile}
                    navigationTarget={
                      markdownNavigationTarget?.relativePath ===
                      textPreview.relativePath
                        ? markdownNavigationTarget
                        : undefined
                    }
                    onOpenInternalLink={openMarkdownInternalLink}
                    platform={platform}
                    focusRequestToken={fileSurfaceFocusRequestToken}
                    keyboardShortcuts={keyboardShortcuts}
                    onEditingModeChange={(mode) => {
                      setTextPreviewEditingMode(mode)
                      setMarkdownFileEditingMode(mode)
                      void window.eidosLite
                        .updatePreferences({ markdownFileEditingMode: mode })
                        .catch((cause) => setError(errorMessage(cause)))
                    }}
                    onSaved={(file) => {
                      const previousPath = textPreview.relativePath
                      if (file.relativePath !== previousPath) {
                        updateRecentFilePaths(previousPath, file.relativePath)
                        const navigation = navigationSnapshotRef.current
                        const location = navigation?.location
                        if (
                          navigation &&
                          (location === previousPath ||
                            (typeof location === "object" &&
                              location?.type === "file" &&
                              location.path === previousPath))
                        ) {
                          const next = replaceNavigationLocation(
                            navigation,
                            space.id,
                            typeof location === "object" &&
                              location?.type === "file"
                              ? { ...location, path: file.relativePath }
                              : file.relativePath
                          )
                          navigationSnapshotRef.current = next
                          setNavigationSnapshot(next)
                          // The save already owns this editor. Reopening here races
                          // the Space snapshot and discards concurrent typing.
                          window.dispatchEvent(
                            new CustomEvent(NAVIGATION_EVENT, {
                              detail: { restore: false },
                            })
                          )
                        }
                        setSelectedEntry((current) =>
                          current?.relativePath === previousPath
                            ? {
                                ...current,
                                relativePath: file.relativePath,
                                name: file.relativePath.split("/").at(-1)!,
                              }
                            : current
                        )
                      }
                      setTextPreview((current) =>
                        current?.type === "text" &&
                        current.relativePath === previousPath
                          ? {
                              ...file,
                              editorIdentity:
                                current.editorIdentity ?? previousPath,
                            }
                          : current
                      )
                    }}
                    onReload={(preview) =>
                      setTextPreview((current) =>
                        current?.relativePath === preview.relativePath
                          ? preview
                          : current
                      )
                    }
                    onDraftChange={updateTextFileDraft}
                    onReveal={() =>
                      void window.eidosLite
                        .revealPath(textPreview.relativePath)
                        .catch((cause) => setError(errorMessage(cause)))
                    }
                  />
                )
              ) : activeFile &&
                pluginEditor?.relativePath === activeFile.relativePath ? (
                <PluginEditor
                  key={pluginEditor.ticket}
                  instance={pluginEditor}
                  onDraft={() => {}}
                  onAskAgent={(id, text) => {
                    if (!addToChat || space.id !== id) return false
                    addToChat([], text)
                    return true
                  }}
                  tableRevision={activeFile.snapshot}
                  onOpenFile={(path) => {
                    const entry = findSpaceEntry(space.entries, path) ?? {
                      name: path.split("/").at(-1)!,
                      relativePath: path,
                      kind: path.toLowerCase().endsWith(".eidos")
                        ? ("eidos" as const)
                        : ("file" as const),
                      size: 0,
                      modifiedAtMs: 0,
                    }
                    setSelectedEntry(entry)
                    void openEntry(entry)
                  }}
                  onTableRequest={(request) =>
                    fileViewRequest(
                      activeFile.source,
                      pluginEditor.editor.key.split("/")[0]!,
                      request,
                      localInteractionBlocked || activeFile.source.readOnly
                    )
                  }
                  onFallback={() => setPluginEditor(null)}
                  onRetry={() => {
                    void openEntry(
                      {
                        kind: "eidos",
                        relativePath: activeFile.relativePath,
                        name: activeFile.relativePath.split("/").at(-1)!,
                        size: 0,
                        modifiedAtMs: 0,
                      },
                      { pluginEditor: pluginEditor.editor.key }
                    )
                  }}
                />
              ) : activeFile && activeTable ? (
                <section
                  className="file-editor"
                  aria-label={activeFile.relativePath}
                  data-eidos-file-relative-path={activeFile.relativePath}
                  data-eidos-file-row-count={activeTable.rowCount}
                >
                  <Suspense
                    fallback={
                      <div className="editor-empty" role="status">
                        <LoaderCircle className="spin" aria-hidden="true" />
                        <p>{t("Loading Eidos File editor…")}</p>
                      </div>
                    }
                  >
                    <EidosFileWorkbench
                      onOpenMarkdownInternalLink={openMarkdownInternalLink}
                      onPendingEditChange={updateEidosPendingEdit}
                      onOpenFileInSidebar={openFileInSidebar}
                      fileSidebarOpen={
                        workbenchSurfaces.right === "file-preview"
                      }
                      onOpenSpaceFile={async (path) => {
                        const entry = findSpaceEntry(space.entries, path) ?? {
                          name: path.split("/").at(-1)!,
                          relativePath: path,
                          kind: path.toLowerCase().endsWith(".eidos")
                            ? ("eidos" as const)
                            : ("file" as const),
                          size: 0,
                          modifiedAtMs: 0,
                        }
                        setSelectedEntry(entry)
                        await openEntry(entry)
                      }}
                      key={`${activeFile.sessionId}:${fileMaterializationKey}`}
                      relativePath={activeFile.relativePath}
                      metadataDirectory={
                        activeFile.relativePath === SPACE_FILE_METADATA_PATH
                          ? (recordLocation?.directory ?? "")
                          : undefined
                      }
                      recordOpenMode={recordOpenMode}
                      onRecordOpenModeChange={setRecordOpenMode}
                      snapshot={activeFile.snapshot}
                      source={activeFile.source}
                      refreshToken={
                        externalFileRefreshToken +
                        (activeFile.refreshToken ?? 0)
                      }
                      focusRequestToken={fileSurfaceFocusRequestToken}
                      activeTableId={activeFile.tableId}
                      selectedRowIds={
                        chatSelection?.path === activeFile.relativePath &&
                        chatSelection.tableId === activeFile.tableId
                          ? chatSelection.rowIds
                          : undefined
                      }
                      activeViewId={
                        recordLocation?.path === activeFile.relativePath &&
                        recordLocation.tableId === activeFile.tableId
                          ? recordLocation.viewId
                          : undefined
                      }
                      onViewSelect={(viewId) =>
                        recordNavigationLocation({
                          type: "record",
                          path: activeFile.relativePath,
                          tableId: activeFile.tableId,
                          rowId: null,
                          viewId,
                          ...(activeFile.relativePath ===
                          SPACE_FILE_METADATA_PATH
                            ? { directory: recordLocation?.directory ?? "" }
                            : {}),
                        })
                      }
                      onRecordNavigate={(tableId, rowId) =>
                        recordNavigationLocation({
                          type: "record",
                          path: activeFile.relativePath,
                          tableId,
                          rowId,
                          ...(activeFile.relativePath ===
                          SPACE_FILE_METADATA_PATH
                            ? { directory: recordLocation?.directory ?? "" }
                            : {}),
                        })
                      }
                      inspectedRowId={
                        navigationSnapshot?.location &&
                        typeof navigationSnapshot.location === "object" &&
                        navigationSnapshot.location.type === "record" &&
                        navigationSnapshot.location.path ===
                          activeFile.relativePath &&
                        navigationSnapshot.location.tableId ===
                          activeFile.tableId
                          ? navigationSnapshot.location.rowId
                          : null
                      }
                      onInspectedRowChange={(rowId) => {
                        const current = navigationSnapshotRef.current
                        if (!current || !space) return
                        const location = {
                          type: "record" as const,
                          path: activeFile.relativePath,
                          tableId: activeFile.tableId,
                          rowId,
                          ...(recordLocation?.viewId
                            ? { viewId: recordLocation.viewId }
                            : {}),
                          ...(activeFile.relativePath ===
                          SPACE_FILE_METADATA_PATH
                            ? { directory: recordLocation?.directory ?? "" }
                            : {}),
                        }
                        if (rowId === null) {
                          // Go back to the grid bypasses recordNavigation-
                          // Location (history.back / replace), so flush a
                          // pending body draft here first (#457); a failed
                          // save keeps the inspected record open.
                          if (pendingEditSaves.current.hasSaves) {
                            void (async () => {
                              if (await flushPendingEditSaves())
                                closeRecordLocation(space.id, location)
                            })()
                          } else {
                            closeRecordLocation(space.id, location)
                          }
                          return
                        }
                        if (typeof current.location === "string") {
                          const base = replaceNavigationLocation(
                            current,
                            space.id,
                            { ...location, rowId: null }
                          )
                          navigationSnapshotRef.current = base
                          setNavigationSnapshot(base)
                        }
                        recordNavigationLocation(location)
                      }}
                      disabled={
                        localInteractionBlocked ||
                        automaticMaterializationLocked
                      }
                      theme={theme}
                      weekStartsOnMonday={weekStartsOnMonday}
                      hideSystemFieldsInRecords={hideSystemFieldsInRecords}
                      timeZone={timeZone === "system" ? undefined : timeZone}
                      keyboardShortcuts={keyboardShortcuts}
                      menuOrders={menuOrders}
                      onMenuOrderChange={saveMenuOrder}
                      macos={macos}
                      onTableSelect={(tableId) => {
                        setCachedFiles((current) =>
                          current.map((file) =>
                            file.sessionId === activeFile.sessionId
                              ? { ...file, tableId }
                              : file
                          )
                        )
                        // Selection is applied locally. Replaying navigation here
                        // would inspect the previous render's table snapshot when
                        // an import or create has just added this table.
                        recordNavigationLocation(
                          {
                            type: "record",
                            path: activeFile.relativePath,
                            tableId,
                            rowId: null,
                            ...(activeFile.relativePath ===
                            SPACE_FILE_METADATA_PATH
                              ? { directory: recordLocation?.directory ?? "" }
                              : {}),
                          },
                          false
                        )
                      }}
                      onSnapshot={(snapshot) =>
                        setCachedFiles((current) =>
                          current.map((file) =>
                            file.sessionId === activeFile.sessionId
                              ? { ...file, snapshot }
                              : file
                          )
                        )
                      }
                      onError={(cause) => setError(errorMessage(cause))}
                    />
                  </Suspense>
                </section>
              ) : recentFiles.length === 0 &&
                space.eidosFileCount === 0 &&
                !spaceTreeIncomplete ? (
                <section
                  className="editor-empty editor-empty-onboarding"
                  data-empty-space-onboarding
                >
                  <Database aria-hidden="true" />
                  <h2>{t("Create your first Eidos File")}</h2>
                  <p>
                    {t(
                      "Start with a local {extension} file inside this Space. It remains an ordinary file you own and can move or back up.",
                      { extension: ".eidos" }
                    )}
                  </p>
                  <button
                    type="button"
                    className="editor-empty-action"
                    data-create-first-eidos
                    disabled={pathMutationBusy || localInteractionBlocked}
                    onClick={() =>
                      setPathDialog({ action: "create-file", entry: null })
                    }
                  >
                    <FilePlus2 /> {t("New Eidos File")}
                  </button>
                </section>
              ) : (
                <RecentFilesEmptyState
                  files={recentFiles}
                  busyPath={busyFile}
                  onOpen={(file) => void openRecentFile(file)}
                />
              )}
            </div>
          </div>
        </div>
        {whatsNew.open && <WhatsNewPage />}
        {mobileGuideOpen && <MobileGuide key={space.id} space={space} />}
      </main>
      {workbenchSurfaces.content === "diff" ? (
        versionInspection ? (
          <Suspense
            fallback={
              <div
                className="editor-empty workbench-main-loading"
                role="status"
              >
                <LoaderCircle className="spin" aria-hidden="true" />
                <p>{t("Loading change details…")}</p>
              </div>
            }
          >
            <VersionDiffPreview
              inspection={versionInspection}
              theme={theme}
              focusRequestToken={diffSurfaceFocusRequestToken}
              titlebarNavigation={
                sidebarCollapsed && !terminalOwnsTitlebarNavigation
                  ? collapsedTitlebarNavigation
                  : null
              }
              onClose={closeVersionDiffRoute}
              onNavigate={handleVersionInspectionChange}
              onRestoreTextVersion={async (path, revision) => {
                setPathMutationBusy(true)
                await textDraftLifecycle.pause()
                try {
                  const current = await window.eidosLite
                    .previewTextFile(path)
                    .catch((error: unknown) => {
                      if (String(error).includes("ENOENT")) return null
                      throw error
                    })
                  if (current && current.type !== "text")
                    throw new Error("Only text files can be restored here.")
                  const result = await window.eidosLite.restoreTextVersion({
                    path,
                    revision,
                    expectedRevision: current?.revision ?? null,
                    draft: textDraftLifecycle.getDraft(path)?.content,
                  })
                  updateTextFileDraft(path, null)
                  if (textPreview?.relativePath === path) {
                    setTextPreview(await window.eidosLite.previewTextFile(path))
                    setTextPreviewReloadToken((value) => value + 1)
                  }
                  return result.backupPaths
                } finally {
                  textDraftLifecycle.release()
                  setPathMutationBusy(false)
                }
              }}
            />
          </Suspense>
        ) : (
          <div
            className="editor-empty workbench-main-loading"
            role={versionRouteError ? "alert" : "status"}
          >
            {versionRouteError ? (
              <CircleAlert aria-hidden="true" />
            ) : (
              <LoaderCircle className="spin" aria-hidden="true" />
            )}
            <p>
              {versionRouteError
                ? t("Could not load change details. {message}", {
                    message: versionRouteError,
                  })
                : t("Loading change details…")}
            </p>
            {versionRouteError && versionDiffRouteOpen ? (
              <button type="button" onClick={reloadVersionDiffRoute}>
                <RefreshCw aria-hidden="true" />
                {t("Retry")}
              </button>
            ) : null}
          </div>
        )
      ) : null}
      {mergeWorkbenchOpen && syncMergeStatus.state === "merging" ? (
        <Suspense
          fallback={
            <div className="editor-empty workbench-main-loading" role="status">
              <LoaderCircle className="spin" aria-hidden="true" />
              <p>{t("Loading merge conflicts…")}</p>
            </div>
          }
        >
          <SyncMergeWorkbench
            key={`${mergeInitialPath}:${mergeInitialTable ?? ""}`}
            mainOnly
            initialPath={mergeInitialPath}
            initialTable={mergeInitialTable}
            onNavigate={(path, tableName) =>
              recordNavigationLocation({ type: "merge", path, tableName })
            }
            initialStatus={syncMergeStatus}
            theme={theme}
            titlebarNavigation={
              sidebarCollapsed && !terminalOwnsTitlebarNavigation
                ? collapsedTitlebarNavigation
                : null
            }
            onClose={() =>
              recordNavigationLocation(
                agentPluginEnabled && reviewOrigin.current
                  ? reviewOrigin.current
                  : activeDocumentPath
              )
            }
            onStatusChange={(merge) => {
              setSyncMergeStatus(merge)
              if (merge.state === "none") {
                setVersionRefreshKey((current) => current + 1)
                reloadVersionDiffRoute()
                if (reviewOrigin.current && agentPluginEnabled)
                  recordNavigationLocation(reviewOrigin.current)
                else recordNavigationLocation(activeDocumentPath)
                openSync()
              }
            }}
            onFilesMaterialized={refreshMaterializedFiles}
          />
        </Suspense>
      ) : null}
      {addToChat && <SelectionAction key={space.id} add={addToChat} />}
      {agentPluginEnabled && (agentPanel || agentRoute) && (
        <AgentPanel
          key={"agent-panel:" + space.id}
          onOpenPluginPage={(key) => {
            dock.keepSideChatInFiles()
            navigatePluginPage(key)
          }}
          onOpenPluginInSidebar={openPluginInSidebar}
          onViewTurn={
            space.graft.available
              ? (ids, path) => {
                  openChanges()
                  setReviewTurn({ ids, path })
                }
              : undefined
          }
          spaceId={space.id}
          route={agentRoute}
          historyRef={chatHistory}
          newSessionButton={newSessionButton}
          onNewSkill={newSkill}
          startingSkill={startingSkill}
          onSkillStarted={() => setStartingSkill(undefined)}
          entries={space.entries}
          tables={cachedFiles.flatMap((file) =>
            file.snapshot.tables.map((t) => ({
              path: file.relativePath,
              table: t.table.name,
              tableId: t.table.id,
            }))
          )}
          {...delivery}
          sideToolbar={dock.active?.kind === "side-chat" ? fileToolbar : null}
          promoteSide={(id) => {
            if (!agentRoute && activeDocumentPath) {
              dock.open(
                {
                  kind: "file",
                  resource: activeDocumentPath,
                  title: activeDocumentPath.split("/").at(-1),
                  target:
                    recordLocation?.path === activeDocumentPath
                      ? {
                          tableId: recordLocation.tableId,
                          rowId: recordLocation.rowId,
                        }
                      : undefined,
                },
                "chat:" + (id ?? "new")
              )
            }
            openSessions(id)
          }}
          openMainReference={({ path, folder, tableId, rowIds, quote }) => {
            dock.keepSideChatInFiles()
            if (folder) {
              showFiles("tree")
              setSidebarCollapsed(false)
              void navigateExplorerDirectory(path)
              return
            }
            if (tableId) {
              const target = tableReferenceTarget(tableId, rowIds)
              recordNavigationLocation({
                type: "record",
                path,
                tableId,
                rowId: target.rowId,
              })
              if (target.rowIds)
                setChatSelection({ path, tableId, rowIds: target.rowIds })
              return
            }
            recordNavigationLocation(path)
            setMarkdownNavigationTarget(
              quote
                ? {
                    relativePath: path,
                    requestId: Date.now(),
                    textSearch: {
                      requestId: crypto.randomUUID(),
                      query: quote,
                      start: 0,
                      end: quote.length,
                    },
                  }
                : null
            )
          }}
          openReference={(ref) =>
            selectTab(
              ref.folder
                ? { kind: "files", entry: ref.path }
                : {
                    kind: "file",
                    resource: ref.path,
                    title: ref.path.split("/").at(-1),
                    target: ref.tableId
                      ? tableReferenceTarget(ref.tableId, ref.rowIds)
                      : ref.quote
                        ? { quote: ref.quote, requestId: crypto.randomUUID() }
                        : undefined,
                  }
            )
          }
          onNavigate={navigateAgent}
          onSkills={() =>
            recordNavigationLocation({ type: "agent", page: "skills" }, false)
          }
          onReveal={() => setSidebarCollapsed(false)}
          visible={sessionMode}
          sessionHost={sessionMode ? sessionList : null}
          readOnly={space.readOnly}
          dirtyPaths={[
            ...Object.keys(textFileDrafts),
            ...(activeFile && eidosPendingEdits
              ? [activeFile.relativePath]
              : []),
          ]}
          spaceSwitcher={spaceSwitcher}
          navigation={
            sidebarCollapsed && !terminalOwnsTitlebarNavigation
              ? collapsedTitlebarNavigation
              : null
          }
          workspace={{
            onLatestTurn: setLatestTurn,
            onSessionFiles: setSessionFiles,
            open: selectTab,
            toggle: toggleDock,
            host: inspectorHost,
            active: dockVisible ? dock.active : undefined,
          }}
          onClose={returnToDocument}
          source={null}
        />
      )}
      {mergeWorkbenchOpen && syncInspector}
      {(dockVisible ||
        dock.browserPages.length > 0 ||
        dock.pluginPages.length > 0) && (
        <WorkspaceTabs
          hidden={!dockVisible}
          dock={dock}
          fileToolbarRef={setFileToolbar}
          onFileContextMenu={openSidebarTitleContextMenu}
          definitions={tabTypes}
          select={selectTab}
          navigation={maximizedDock ? navigationControls : null}
        >
          {dock.pluginPages.map((page) => {
            const pageVisible =
              dockVisible &&
              dock.active?.kind === "plugin" &&
              dock.active.resource === page.key
            return (
              <div
                key={space.id + "/" + page.key}
                className="workspace-plugin-page"
                hidden={!pageVisible}
              >
                <PluginPage
                  pageKey={page.key}
                  visible={pageVisible}
                  resultBinding={dock.pluginResult(page.key)}
                  onOpenFile={openFileInSidebar}
                  onClose={() =>
                    dock.close({ kind: "plugin", resource: page.key })
                  }
                  onNavigate={(key, reuse) => {
                    const next = dock.pages?.find((p) => p.key === key)
                    if (next) openPluginInSidebar(key, next.title)
                    else navigatePluginPage(key, reuse)
                  }}
                />
              </div>
            )
          })}
          {dock.browserPages.map((page) => (
            <SidebarBrowser
              key={page.resource}
              request={page.entry}
              active={dockVisible && page === dock.active}
              id={page.resource!}
              space={space.id}
              url={page.url}
              update={dock.updateBrowser}
              open={(url) => selectTab({ kind: "browser", url })}
              share={share}
            />
          ))}
          {dockVisible && (
            <>
              {dock.active?.kind === "files" && (
                <WorkspaceFiles
                  key={dock.active.entry}
                  folder={dock.active.entry}
                  spaceId={space.id}
                  entries={space.entries}
                  open={openFileInSidebar}
                  load={async (path) => {
                    const resolved = await resolveSpaceEntry(
                      space,
                      path,
                      (directory) =>
                        window.eidosLite.loadSpaceDirectory(directory)
                    )
                    if (!resolved.entry)
                      throw Error(t("Folder is no longer available."))
                    const next = await window.eidosLite.loadSpaceDirectory(path)
                    if (launchSpace.current?.id === next.id)
                      acceptSpaceSnapshot(next)
                  }}
                />
              )}
              {dock.active?.kind === "session" &&
                dock.active.resource &&
                agentPluginEnabled && (
                  <SessionPreview
                    key={dock.active.resource}
                    id={dock.active.resource}
                    spaceId={space.id}
                    navigate={openSessions}
                    entry={dock.active.entry}
                  />
                )}
              {agentPluginEnabled && dock.active?.kind === "side-chat" && (
                <div className="pi-side-host" ref={setSideHost} />
              )}
              {sessionMode && dock.active?.kind === "tasks" && (
                <div className="workspace-list" ref={setInspectorHost} />
              )}
              {workbenchSurfaces.right === "file-preview" && sidebarFilePath ? (
                <Suspense fallback={null}>
                  <FileSidebar
                    key={sidebarFilePath}
                    toolbarTarget={fileToolbar}
                    target={dock.active?.target}
                    relativePath={sidebarFilePath}
                    theme={theme}
                    platform={platform}
                    disabled={localInteractionBlocked || pathMutationBusy}
                    drafts={textFileDrafts}
                    pluginEditor={
                      typeof sidebarEditor === "object"
                        ? sidebarEditor.plugin
                        : sidebarEditor
                          ? "builtin"
                          : undefined
                    }
                    onSelectEditor={selectSidebarEditor}
                    markdownFileEditingMode={
                      sidebarEditor === "source" || sidebarEditor === "wysiwyg"
                        ? sidebarEditor
                        : markdownFileEditingMode
                    }
                    markdownCompatibilityProfile={markdownCompatibilityProfile}
                    htmlFileOpenMode={
                      sidebarEditor === "source" || sidebarEditor === "preview"
                        ? sidebarEditor
                        : htmlFileOpenMode
                    }
                    keyboardShortcuts={keyboardShortcuts}
                    onDraftChange={updateTextFileDraft}
                    menuOrders={menuOrders}
                    onMenuOrderChange={saveMenuOrder}
                    onOpenFile={openFileInSidebar}
                    onNavigatePlugin={navigatePluginPage}
                    onReleaseEidosFile={releaseSidebarEidosFile}
                    onChanged={() =>
                      setExternalFileRefreshToken((token) => token + 1)
                    }
                    onClose={() => {
                      if (dock.active) dock.close(dock.active)
                      setFileSurfaceFocusRequestToken((token) => token + 1)
                    }}
                  />
                </Suspense>
              ) : null}
              {changesTab && (
                <SpaceChanges
                  key={space.id}
                  visible={changesOpen}
                  view={changesView}
                  sync={syncInspector}
                >
                  {reviewTurn && changesView === "changes" && (
                    <TurnReview
                      key={reviewTurn.ids.join(",")}
                      spaceId={space.id}
                      ids={reviewTurn.ids}
                      target={reviewTurn}
                      theme={theme}
                      latest={
                        sessionMode && !agentRoute?.page
                          ? reviewTurn.ids.join(",") === latestTurn.join(",")
                          : undefined
                      }
                      onExit={(session) => {
                        changeScope[1](session)
                        setReviewTurn(undefined)
                      }}
                    />
                  )}
                  {changesView !== "sync" &&
                  changesView !== "clone" &&
                  !space.graft.available ? (
                    <aside
                      className="version-panel"
                      aria-label="Space version management"
                    >
                      <header>
                        <strong>{t("Version history")}</strong>
                        <button
                          type="button"
                          className="icon-button"
                          onClick={closeChanges}
                          aria-label={t("Close")}
                        >
                          <X />
                        </button>
                      </header>
                      <div className="version-error" role="alert">
                        {space.graft.error ?? t("Version history unavailable")}
                      </div>
                    </aside>
                  ) : (
                    (["changes", "history"] as const).map((mode) => {
                      if (
                        !space.graft.available ||
                        !dock.tabs.some((tab) => tab.kind === mode)
                      )
                        return null
                      const reviewing = mode === "changes" && !!reviewTurn
                      const active =
                        versionPanelOpen && changesView === mode && !reviewing
                      return (
                        <div
                          key={mode}
                          className="workspace-space-pane"
                          data-version-view={mode}
                          hidden={changesView !== mode || reviewing}
                        >
                          <Suspense fallback={null}>
                            <VersionPanel
                              space={space}
                              active={active}
                              reviewTheme={
                                maximizedDock && mode === "changes"
                                  ? theme
                                  : undefined
                              }
                              workspaceMode={mode}
                              scope={changeScope}
                              onLatestTurn={
                                latestTurn.length
                                  ? () => setReviewTurn({ ids: latestTurn })
                                  : undefined
                              }
                              sessionFiles={
                                sessionMode && !agentRoute?.page
                                  ? sessionFiles
                                  : undefined
                              }
                              onSaved={openHistory}
                              onOpenSync={() => openSync()}
                              currentDocumentPath={
                                agentRoute ||
                                (versionDiffRouteOpen && reviewOrigin.current)
                                  ? null
                                  : activeDocumentPath
                              }
                              refreshKey={versionRefreshKey}
                              onClose={closeChanges}
                              onSpaceChange={acceptSpaceSnapshot}
                              onFilesMaterialized={refreshMaterializedFiles}
                              onRefresh={() =>
                                setVersionRefreshKey((current) => current + 1)
                              }
                              onInspectionChange={(inspection) => {
                                if (!active || !historyVisible) return
                                if (inspection) dock.setMax(false)
                                handleVersionInspectionChange(inspection)
                              }}
                            />
                          </Suspense>
                        </div>
                      )
                    })
                  )}
                </SpaceChanges>
              )}
            </>
          )}
        </WorkspaceTabs>
      )}
      <div
        className="right-sidebar-resizer"
        data-right-sidebar-resizer
        data-open={rightSidebarVisible ? "true" : "false"}
        role="separator"
        aria-label={t("Resize right sidebar")}
        aria-orientation="vertical"
        aria-valuemin={MIN_RIGHT_SIDEBAR_WIDTH}
        aria-valuenow={rightSidebarWidth}
        tabIndex={rightSidebarVisible ? 0 : -1}
        onPointerDown={startRightSidebarResize}
        onDoubleClick={(event) =>
          setRightSidebarWidth(
            clampRightSidebarWidth(
              DEFAULT_RIGHT_SIDEBAR_WIDTH,
              maximumRightSidebarWidth(
                event.currentTarget.parentElement,
                terminalSideVisible,
                terminalPanelWidth
              )
            )
          )
        }
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          event.preventDefault()
          const step = event.shiftKey ? 32 : 16
          adjustRightSidebarWidth(
            event.key === "ArrowLeft" ? step : -step,
            event.currentTarget.parentElement
          )
        }}
      />
      {terminalPluginEnabled && terminalPanelInitialized ? (
        <>
          <div
            className="terminal-panel-resizer"
            data-terminal-panel-resizer
            data-open={terminalSurfaceVisible ? "true" : "false"}
            role="separator"
            aria-label={t("Resize terminal")}
            aria-orientation={
              terminalLayout === "side" ? "vertical" : "horizontal"
            }
            aria-valuemin={
              terminalLayout === "side"
                ? MIN_TERMINAL_PANEL_WIDTH
                : MIN_TERMINAL_PANEL_HEIGHT
            }
            aria-valuemax={
              terminalLayout === "side" ? undefined : MAX_TERMINAL_PANEL_HEIGHT
            }
            aria-valuenow={
              terminalLayout === "side"
                ? terminalPanelWidth
                : terminalPanelHeight
            }
            tabIndex={terminalSurfaceVisible ? 0 : -1}
            onPointerDown={startTerminalPanelResize}
            onDoubleClick={(event) => {
              if (terminalLayout === "side") {
                setTerminalPanelWidth(
                  clampTerminalPanelWidth(
                    DEFAULT_TERMINAL_PANEL_WIDTH,
                    maximumTerminalPanelWidth(
                      event.currentTarget.parentElement,
                      rightSidebarVisible,
                      rightSidebarWidth
                    )
                  )
                )
                return
              }
              setTerminalPanelHeight(
                clampTerminalPanelHeight(
                  DEFAULT_TERMINAL_PANEL_HEIGHT,
                  maximumTerminalPanelHeight(event.currentTarget.parentElement)
                )
              )
            }}
            onKeyDown={(event) => {
              if (terminalLayout === "side") {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                  return
                }
                event.preventDefault()
                const step = event.shiftKey ? 32 : 16
                adjustTerminalPanelWidth(
                  event.key === "ArrowLeft" ? -step : step,
                  event.currentTarget.parentElement
                )
                return
              }
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
              event.preventDefault()
              const step = event.shiftKey ? 32 : 16
              adjustTerminalPanelHeight(
                event.key === "ArrowUp" ? step : -step,
                event.currentTarget.parentElement
              )
            }}
          />
          <Suspense
            fallback={
              <section
                className="terminal-panel terminal-panel-loading"
                data-open={terminalSurfaceVisible ? "true" : "false"}
                aria-label={t("Terminal")}
                aria-hidden={!terminalSurfaceVisible}
              >
                <LoaderCircle className="spin" aria-hidden="true" />
                <span>{t("Starting terminal…")}</span>
              </section>
            }
          >
            <TerminalPanel
              key={space.id}
              layout={terminalLayout}
              layoutShortcutLabel={terminalLayoutShortcutLabel}
              open={terminalSurfaceVisible || dockTerminal}
              spaceName={space.name}
              theme={theme}
              titlebarNavigation={
                terminalOwnsTitlebarNavigation
                  ? collapsedTitlebarNavigation
                  : null
              }
              onClose={() => {
                if (dockTerminal && dock.active) return dock.close(dock.active)
                terminalToggleRef.current?.focus()
                setTerminalPanelOpen(false)
              }}
              onCycleLayout={cycleTerminalLayout}
            />
          </Suspense>
        </>
      ) : null}
      {rootClipboardMenu ? (
        <ExplorerRootContextMenu
          position={rootClipboardMenu}
          platform={platform}
          macos={macos}
          disabled={
            pathMutationBusy ||
            localInteractionBlocked ||
            Boolean(space.readOnly)
          }
          navigationDisabled={
            pathMutationBusy || localInteractionBlocked || busyFile !== null
          }
          clipboard={explorerClipboard}
          expansionActions={
            explorerLayout === "tree" &&
            (!pluginExplorer.selected || pluginExplorer.error) &&
            filteredExplorer.entries.some((entry) => entry.kind === "directory")
              ? (treeExpansionActions ?? undefined)
              : undefined
          }
          terminalOpen={terminalPanelVisible || dockTerminal}
          onCreate={(action) => setPathDialog({ action, entry: null })}
          onImport={() => void importFiles(null)}
          onManageFiles={() => void openFileMetadata(null)}
          onToggleTerminal={
            terminalPluginEnabled ? toggleTerminalPanel : undefined
          }
          onReveal={() => {
            void window.eidosLite.revealPath(".")
          }}
          onClose={() => setRootClipboardMenu(null)}
        />
      ) : null}
      {contextMenu ? (
        <div
          ref={entryContextMenuRef}
          data-lite-menu
          className="space-context-menu"
          role="menu"
          tabIndex={-1}
          onPointerMove={trackMenuPointer}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              setContextMenu(null)
              entryMenuReturnFocus.current?.focus({ preventScroll: true })
              return
            }
            navigateMenu(event)
          }}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <ExplorerEntryContextMenuItems
            pluginActions={(() => {
              if (
                contextMenu.entries.length !== 1 ||
                contextMenu.entry.kind === "directory" ||
                contextMenu.entry.kind === "symlink"
              ) {
                return undefined
              }
              const targetPath = contextMenu.entry.relativePath
              const lowerPath = targetPath.toLowerCase()
              const matching = pluginFileActions.filter(
                (action) =>
                  !action.extensions?.length ||
                  action.extensions.some((ext) =>
                    lowerPath.endsWith(ext.toLowerCase())
                  )
              )
              if (!matching.length) return undefined
              return (
                <>
                  {matching.map((action) => (
                    <button
                      key={action.key}
                      role="menuitem"
                      type="button"
                      disabled={localInteractionBlocked || pathMutationBusy}
                      onClick={() => {
                        setContextMenu(null)
                        invokePluginFileActionRef.current(
                          action.key,
                          targetPath
                        )
                      }}
                    >
                      <Puzzle />
                      {action.title}
                    </button>
                  ))}
                </>
              )
            })()}
            chatAction={
              addToChat &&
              contextMenu.entries.every((e) => e.kind !== "symlink") && (
                <button
                  role="menuitem"
                  type="button"
                  disabled={localInteractionBlocked || pathMutationBusy}
                  onClick={() => {
                    setContextMenu(null)
                    addToChat(
                      contextMenu.entries.map((e) => ({
                        path: e.relativePath,
                        folder: e.kind === "directory" || undefined,
                      }))
                    )
                  }}
                >
                  <MessageSquarePlus />
                  {t("Add to chat")}
                </button>
              )
            }
            entry={contextMenu.entry}
            entries={contextMenu.entries}
            platform={platform}
            macos={macos}
            disabled={pathMutationBusy || localInteractionBlocked}
            navigationDisabled={
              pathMutationBusy || localInteractionBlocked || busyFile !== null
            }
            clipboard={explorerClipboard}
            expansionActions={contextMenu.expansionActions}
            selectedEditor={
              contextMenu.sidebarTab
                ? typeof sidebarEditor === "object"
                  ? sidebarEditor.plugin
                  : "builtin"
                : pluginEditor?.relativePath === contextMenu.entry.relativePath
                  ? pluginEditor.editor.key
                  : "builtin"
            }
            editingModeShortcut={workspaceShortcutLabel(
              "toggle-markdown-editing-mode",
              macos,
              keyboardShortcuts
            )}
            publishAction={
              isPublishableEntry(contextMenu.entry) ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={publishMenu.disabled}
                  onClick={() => {
                    if (publishMenu.disabled) return
                    if (publishTask?.status === "running")
                      setPublishTaskExpanded(true)
                    else {
                      setPublishTask(null)
                      setPublishPanel({
                        entry: contextMenu.entry,
                        x: contextMenu.x,
                        y: contextMenu.y,
                      })
                    }
                    setContextMenu(null)
                  }}
                >
                  {publishTask?.status === "running" ? (
                    <LoaderCircle className="spin" />
                  ) : (
                    <Upload />
                  )}{" "}
                  {publishMenu.label
                    ? t(publishMenu.label)
                    : publishTask?.status === "running"
                      ? t("View Publish progress")
                      : publicationBindings.some(
                            (binding) =>
                              binding.relativePath ===
                              contextMenu.entry.relativePath
                          )
                        ? t("Update publication…")
                        : t("Publish…")}
                </button>
              ) : undefined
            }
            actions={{
              open: (fileOpenMode) => {
                if (contextMenu.sidebarTab) {
                  if (contextMenu.sidebarTab === dock.active)
                    selectSidebarEditor(fileOpenMode)
                  return
                }
                void openEntry(contextMenu.entry, { fileOpenMode })
              },
              selectPluginEditor: (editor) => {
                if (contextMenu.sidebarTab) {
                  if (contextMenu.sidebarTab === dock.active)
                    selectSidebarEditor({ plugin: editor })
                  return
                }
                void openEntry(contextMenu.entry, { pluginEditor: editor })
              },
              create: (action) =>
                setPathDialog({ action, entry: contextMenu.entry }),
              rename: () => {
                setTreeRenameRequest({
                  treePath:
                    contextMenu.entry.kind === "directory"
                      ? `${contextMenu.entry.relativePath}/`
                      : contextMenu.entry.relativePath,
                  nonce: Date.now(),
                })
                setSidebarCollapsed(false)
                setExplorerSearchVisible(false)
                if (contextMenu.entry.relativePath === activeDocumentPath)
                  setTreeRevealToken((value) => value + 1)
              },
              showFolder: () => {
                void navigateExplorerDirectory(contextMenu.entry.relativePath)
              },
              manageFiles: () => {
                void openFileMetadata(contextMenu.entry.relativePath)
              },
              properties: () =>
                openFileProperties(contextMenu.entry.relativePath),
              reveal: () => {
                void window.eidosLite.revealPath(contextMenu.entry.relativePath)
              },
              copyPath: (mode) => {
                void window.eidosLite.copyPathText(
                  contextMenu.entry.relativePath,
                  mode
                )
              },
              trash: () =>
                setPathDialog(
                  contextMenu.entries.length > 1
                    ? {
                        action: "delete",
                        entry: contextMenu.entry,
                        entries: contextMenu.entries,
                      }
                    : { action: "delete", entry: contextMenu.entry }
                ),
            }}
            onClose={() => setContextMenu(null)}
          />
          {contextMenu.sidebarTab && (
            <>
              <div className="space-context-menu-separator" role="separator" />
              <TabActions
                dock={dock}
                tab={contextMenu.sidebarTab}
                dismiss={() => setContextMenu(null)}
              />
            </>
          )}
        </div>
      ) : null}
      {publishPanel ? (
        <PublishPanel
          preview={appInfo?.services.name === "staging"}
          key={publishPanel.entry.relativePath}
          initialSiteName={publishPanel.siteName}
          initialBinding={publishPanel.binding}
          entry={publishPanel.entry}
          formViews={
            activeFile?.relativePath === publishPanel.entry.relativePath
              ? activeFile.snapshot.tables.flatMap((table) =>
                  table.views
                    .filter((view) => view.type === "form")
                    .map((view) => ({
                      id: view.id,
                      name: view.name,
                      tableName: table.table.name,
                    }))
                )
              : []
          }
          bindings={publicationBindings.filter(
            (binding) =>
              binding.relativePath === publishPanel.entry.relativePath
          )}
          x={publishPanel.x}
          y={publishPanel.y}
          onPublish={(options) =>
            startPublish(
              publishPanel.entry,
              publishPanel.x,
              publishPanel.y,
              options
            )
          }
          onCollect={collectPublicationBinding}
          onClose={() => setPublishPanel(null)}
        />
      ) : null}
      {publishTask ? (
        <PublishTaskDock
          onManageSite={(siteId) => {
            setPublishSiteId(siteId)
            setWorkspaceTool("publish")
            setPluginPage(null)
            recordNavigationLocation({ type: "publish", siteId })
            setPublishTask(null)
            setPublishTaskExpanded(false)
          }}
          task={publishTask}
          expanded={publishTaskExpanded}
          onExpandedChange={setPublishTaskExpanded}
          onDismiss={() => {
            setPublishTask(null)
            setPublishTaskExpanded(false)
          }}
          onRetry={() => {
            setPublishPanel({
              entry: publishTask.entry,
              x: publishTask.anchorX,
              y: publishTask.anchorY,
            })
            setPublishTask(null)
            setPublishTaskExpanded(false)
          }}
        />
      ) : null}
      {guide.step !== null && space && (
        <Suspense fallback={null}>
          <GettingStarted initialStep={guide.step} onClose={guide.close} />
        </Suspense>
      )}
      {quickOpen && space ? (
        <QuickOpen
          key={"quick-open:" + space.id}
          mode={quickOpen.mode}
          chats={
            agentPluginEnabled &&
            !mergeWorkbenchOpen &&
            !versionDiffRouteOpen &&
            !mobileGuideOpen
              ? {
                  spaceId: space.id,
                  history: chatHistory.current,
                  open: (id, entryId) => {
                    setQuickOpen(null)
                    openSessions(id, entryId)
                  },
                }
              : undefined
          }
          initialQuery={quickOpen.initialQuery}
          onModeChange={(mode) => setQuickOpen({ mode })}
          recentFiles={recentFiles}
          activeTableSource={
            activeFile
              ? {
                  relativePath: activeFile.relativePath,
                  tables: activeFile.snapshot.tables.map((table) => ({
                    tableId: table.table.id,
                    name: table.table.name,
                  })),
                }
              : null
          }
          onClose={() => setQuickOpen(null)}
          onOpenText={openTextSearchHit}
          onOpen={(selection) => {
            setQuickOpen(null)
            if (selection.kind === "directory") {
              setSidebarCollapsed(false)
              setExplorerSearchQuery("")
              setExplorerLayout("tree")
              if (pluginExplorer.selected) void pluginExplorer.select(null)
              void navigateExplorerDirectory(selection.relativePath)
              return
            }
            void openEntry({
              ...selection,
              size: 0,
              modifiedAtMs: 0,
            })
          }}
          onOpenTable={(tableId) => {
            setQuickOpen(null)
            const sessionId = activeFile?.sessionId
            if (!sessionId) return
            setCachedFiles((current) =>
              current.map((file) =>
                file.sessionId === sessionId ? { ...file, tableId } : file
              )
            )
          }}
        />
      ) : null}
      {pathDialog ? (
        <PathActionDialog
          key={`${pathDialog.action}:${pathDialog.linkedNotePath ?? pathDialog.entry?.relativePath ?? "root"}`}
          state={pathDialog}
          busy={pathMutationBusy}
          onCancel={() => setPathDialog(null)}
          onSubmit={(value, template, contentFieldName) =>
            void submitPathDialog(value, template, contentFieldName)
          }
        />
      ) : null}
    </div>
  )
  return (
    <WebLinkProvider key={space.id} open={dock.open}>
      <TranslationProvider value={experimentalTranslation}>
        <ShortcutHints macos={macos} shortcuts={keyboardShortcuts}>
          <AddToChat.Provider value={addToChat}>{workbench}</AddToChat.Provider>
        </ShortcutHints>
      </TranslationProvider>
    </WebLinkProvider>
  )
}

function StartupComplete() {
  useLayoutEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        window.dispatchEvent(new Event("lite-startup-finished"))
        document.getElementById("lite-startup")?.remove()
        document.documentElement.dataset.startupState = "ready"
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  return null
}

export function App() {
  const theme = useAppTheme()
  const [workspaceGeneration, setWorkspaceGeneration] = useState(0)
  const replaceSpace = useCallback(() => {
    window.history.replaceState(null, "", window.location.pathname)
    setWorkspaceGeneration((generation) => generation + 1)
  }, [])
  return window.location.hash === "#/file-properties" ? (
    <Suspense fallback={null}>
      <FilePropertiesWindow theme={theme} />
    </Suspense>
  ) : window.location.hash === "#/release-notes" ? (
    <>
      <StartupComplete />
      <WhatsNewPage standalone />
    </>
  ) : /^#\/settings(?:\/|$)/.test(window.location.hash) ? (
    <SettingsPage />
  ) : (
    <AgentProvider key={workspaceGeneration}>
      <WorkspaceApp theme={theme} onSpaceReplaced={replaceSpace} />
    </AgentProvider>
  )
}
