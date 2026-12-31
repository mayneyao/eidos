import { installHtmlPreviewGuestGuard } from "./html-preview-view"
import { shouldAllowPluginFrameNavigation } from "./plugins/plugin-permissions"
import type { AgentBackground } from "./agent/agent-background"
import { SystemFileClipboard } from "./system-file-clipboard"
import { ClipboardExportStore } from "./clipboard-export-store"
import { isDevelopmentReadonlyRoot } from "./development-readonly"
import { fileURLToPath } from "node:url"
import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import type { GraftEncryptedInput } from "../shared/graft-sdk-contracts"
import type { FileHookEvent, FileHookPlan } from "@eidos.space/plugin-sdk"
import { installWindowZoom } from "./window-zoom"
import { filePropertiesIconDataUrl } from "./file-properties-icon"
import { FilePropertiesCloseCoordinator } from "./file-properties-close"
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  nativeTheme,
  screen,
  shell,
  type Event,
  type Input,
  type WebContents,
} from "electron"

import {
  EIDOS_LITE_SYSTEM_LOCALE_ARGUMENT,
  IPC_CHANNELS,
  type EidosLiteAppearance,
  type EidosLiteDiagnostics,
  type EidosLiteFileClipboardStatus,
  type EidosLitePathClipboardMode,
  type EidosLitePreferences,
  type EidosLiteSettingsDestination,
  type EidosSyncRecoveryResult,
  type RecentSpaceEntry,
  type SpaceSnapshot,
} from "../shared/contracts"
import { resolveEidosLiteAppearance } from "../shared/appearance"
import type { EidosLiteServiceEnvironment } from "../shared/service-environment"
import type { SparkFeature } from "../shared/spark"
import { customSyncOrigin } from "../shared/sync-encryption"
import { SPACE_FILE_METADATA_PATH } from "../shared/file-metadata"
import { isEidosLiteShortcutEnabled } from "../shared/built-in-plugins"
import type { GraftTransferProgress } from "../shared/graft-sdk-contracts"
import {
  DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
  eidosLiteShortcutCommandForKeyboardEvent,
  isEidosLiteWorkspaceShortcutCommand,
} from "../shared/keyboard-shortcuts"
import {
  PLUGIN_CHANNELS,
  type PluginInstallIntent,
  type PluginPackagePreview,
} from "../shared/plugins"
import {
  availablePluginShortcuts,
  pluginShortcutForEvent,
} from "../shared/plugin-shortcuts"
import {
  isEidosLiteReleaseNotesTitle,
  resolveEidosLiteLocale,
  translateEidosLite,
  type EidosLiteLocale,
} from "../shared/i18n"
import {
  createEidosLiteDiagnostics,
  serializeEidosLiteDiagnostics,
} from "./diagnostics"
import {
  DEFAULT_EIDOS_LITE_PREFERENCES,
  EidosLitePreferencesStore,
} from "./app-preferences"
import { GraftClient } from "./graft/graft-client"
import { GraftUtilityTransport } from "./graft/graft-utility-transport"
import { resolveEidosFileLaunchIntent } from "./launch-intent"
import { LaunchNotificationRetry } from "./launch-notification-retry"
import { eidosLiteLogSummary, logCorrelationKey } from "./logging"
import { RuntimePool } from "./runtime/runtime-pool"
import {
  assertSpaceRootIdentity,
  canonicalizeSpaceRoot,
  flattenSpaceTree,
  listSpaceTree,
  normalizeMutableRelativePath,
  normalizeRelativePath,
  resolveSpacePath,
} from "./space/space-paths"
import type { SpaceSession } from "./space/space-session"
import { RecentSpacesStore } from "./space/recent-spaces"
import { SessionCloseTracker } from "./space/session-close-tracker"
import { localNameForCloudSpace } from "./sync/cloud-space-name"
import {
  SpaceCloneCoordinator,
  type CloneRecoveryResult,
  type CloneProgressReporter,
} from "./sync/space-clone-coordinator"
import {
  applyMacosTrafficLightPosition,
  applyWindowsTitleBarOverlay,
  liteCompactWindowDefaultSize,
  liteWindowChromeOptions,
  macosTrafficLightPosition,
  type LiteWindowKind,
} from "./window-chrome"
import { TextDraftCloseCoordinator } from "./text-draft-close"
import { writeTextDraftCopy } from "./space/text-draft-copy"
import {
  centeredWindowBounds,
  fitWindowBounds,
  type LiteWindowBounds,
  LiteWindowStateStore,
} from "./window-state"
import { getEidosLiteSystemLocale } from "./system-locale"

const SPACE_WINDOW_SIZE = { width: 1320, height: 860 }
const SPACE_WINDOW_MINIMUM = { width: 900, height: 600 }
const absoluteFilePropertiesPath = (root: string, relative: string) =>
  path.join(root, relative)

async function createSpaceSession(
  canonical: Parameters<(typeof SpaceSession)["createCanonical"]>[0],
  userData: string,
  options: Parameters<(typeof SpaceSession)["createCanonical"]>[2],
  warmFirstFile = false
): Promise<SpaceSession> {
  const readOnly = await isDevelopmentReadonlyRoot(
    canonical.root,
    app.isPackaged
  )
  const pool = new RuntimePool(
    canonical.root,
    options.workerPath,
    undefined,
    readOnly
  )
  if (warmFirstFile) pool.warmForFirstOpen()
  try {
    const { SpaceSession } = await import("./space/space-session")
    return await SpaceSession.createCanonical(
      canonical,
      userData,
      {
        ...options,
        readOnly,
      },
      pool
    )
  } catch (error) {
    await pool.destroy()
    throw error
  }
}

export class WindowController {
  background?: AgentBackground
  private sparkFeatureGuard?: (feature: SparkFeature) => Promise<void>
  setSparkFeatureGuard(guard: (feature: SparkFeature) => Promise<void>) {
    this.sparkFeatureGuard = guard
  }
  readonly textDraftClose = new TextDraftCloseCoordinator()
  readonly filePropertiesClose = new FilePropertiesCloseCoordinator()
  private readonly sessionByWebContents = new Map<number, SpaceSession>()
  private readonly propertiesWindows = new Map<
    number,
    {
      window: BrowserWindow
      owner: WebContents
      session: SpaceSession
      path: string | null
      runtimeIds: Set<string>
      deferredRuntimeIds: Set<string>
      presented: boolean
    }
  >()

  showFileProperties(owner: WebContents, relativePath: string): void {
    const session = this.requireSession(owner)
    const path = normalizeMutableRelativePath(relativePath)
    const existing = this.propertiesWindows.get(owner.id)
    if (
      existing &&
      existing.session === session &&
      !existing.window.isDestroyed()
    ) {
      existing.path = path
      if (
        process.platform === "darwin" &&
        existing.window.setRepresentedFilename
      )
        existing.window.setRepresentedFilename(
          absoluteFilePropertiesPath(session.canonical.root, path)
        )
      existing.window.webContents.send(IPC_CHANNELS.filePropertiesChanged, path)
      if (existing.presented) {
        const ownerWindow = BrowserWindow.fromWebContents(owner)
        if (
          ownerWindow &&
          !ownerWindow.isDestroyed() &&
          screen.getDisplayMatching(ownerWindow.getBounds()).id !==
            screen.getDisplayMatching(existing.window.getBounds()).id
        )
          this.presentFileProperties(existing)
        else this.focusWindow(existing.window)
      }
      return
    }
    existing?.window.close()
    // The inspector's first paint is not its ready layout. Present it only
    // after the renderer has measured the loaded form at the persisted zoom.
    const window = this.createWindow(false, "properties")
    if (process.platform === "darwin" && window.setRepresentedFilename)
      window.setRepresentedFilename(
        absoluteFilePropertiesPath(session.canonical.root, path)
      )
    let closeApproved = false
    window.on("close", (event) => {
      if (closeApproved || window.isDestroyed()) return
      event.preventDefault()
      void this.filePropertiesClose
        .prepare(window.webContents)
        .then((allowed) => {
          if (!allowed || window.isDestroyed()) return
          closeApproved = true
          window.close()
        })
    })
    const entry = {
      window,
      owner,
      session,
      path: path as string | null,
      runtimeIds: new Set<string>(),
      deferredRuntimeIds: new Set<string>(),
      presented: false,
    }
    this.propertiesWindows.set(owner.id, entry)
    void this.locale().then((locale) => {
      if (!window.isDestroyed())
        window.setTitle(translateEidosLite(locale, "File properties"))
    })
    const stop = session.onChanged((snapshot) => {
      if (
        !window.isDestroyed() &&
        snapshot.externalChangePaths?.some(
          (changed) =>
            changed === entry.path || changed === SPACE_FILE_METADATA_PATH
        )
      )
        window.webContents.send(IPC_CHANNELS.filePropertiesChanged, entry.path)
    })
    const ownerClosed = () => {
      if (!window.isDestroyed()) window.close()
    }
    owner.once("destroyed", ownerClosed)
    // A renderer that never reports a height (load failure, crash, or an
    // uncaught render error) must not leave a hidden window registered as the
    // inspector. Present the loading shell after a short fallback.
    const presentFallback = setTimeout(() => {
      if (entry.presented || window.isDestroyed()) return
      this.presentFileProperties(entry)
    }, 1_500)
    presentFallback.unref?.()
    window.once("closed", () => {
      clearTimeout(presentFallback)
      stop()
      owner.removeListener("destroyed", ownerClosed)
      if (this.propertiesWindows.get(owner.id) === entry)
        this.propertiesWindows.delete(owner.id)
      for (const runtimeId of entry.deferredRuntimeIds) {
        const stillPinned = [...this.propertiesWindows.values()].some(
          (other) =>
            other !== entry &&
            other.session === entry.session &&
            other.runtimeIds.has(runtimeId)
        )
        if (!stillPinned)
          void entry.session.closeEidosFile(runtimeId).catch(() => undefined)
      }
    })
    window.webContents.once("render-process-gone", () => {
      if (!window.isDestroyed()) window.destroy()
    })
    void this.getPreferences()
      .then(async (preferences) => {
        if (window.isDestroyed()) return
        window.webContents.setZoomFactor(preferences.uiZoom)
        this.updateWindowControls(window, preferences.appearance)
        await this.loadRenderer(window, "/file-properties")
      })
      .catch(() => {
        if (entry.presented || window.isDestroyed()) return
        this.presentFileProperties(entry)
      })
  }

  private presentFileProperties(
    entry: { window: BrowserWindow; owner: WebContents; presented: boolean },
    requested?: LiteWindowBounds
  ): void {
    if (entry.window.isDestroyed()) return
    const bounds = requested ?? entry.window.getBounds()
    const ownerWindow = entry.owner.isDestroyed()
      ? null
      : BrowserWindow.fromWebContents(entry.owner)
    const anchor =
      ownerWindow && !ownerWindow.isDestroyed() ? ownerWindow.getBounds() : null
    // Position the measured inspector before its first show. Its hidden native
    // window may have been allocated on the primary display by the OS.
    const next = fitWindowBounds(
      {
        ...bounds,
        ...(anchor
          ? {
              x: anchor.x + (anchor.width - bounds.width) / 2,
              y: anchor.y + (anchor.height - bounds.height) / 2,
            }
          : {}),
      },
      screen.getDisplayMatching(anchor ?? bounds).workArea,
      { width: 340, height: 120 }
    )
    entry.window.setBounds(next, false)
    entry.presented = true
    this.focusWindow(entry.window)
  }

  selectFileProperties(owner: WebContents, path: string | null): void {
    const entry = this.propertiesWindows.get(owner.id)
    if (!entry || entry.window.isDestroyed()) return
    if (this.sessionFor(owner) !== entry.session) {
      entry.window.close()
      return
    }
    entry.path = path ? normalizeMutableRelativePath(path) : null
    if (process.platform === "darwin" && entry.window.setRepresentedFilename)
      entry.window.setRepresentedFilename(
        entry.path
          ? absoluteFilePropertiesPath(entry.session.canonical.root, entry.path)
          : ""
      )
    entry.window.webContents.send(
      IPC_CHANNELS.filePropertiesChanged,
      entry.path
    )
  }

  filePropertiesTarget(sender: WebContents): string | null {
    for (const entry of this.propertiesWindows.values())
      if (
        entry.window.webContents === sender &&
        this.sessionByWebContents.get(entry.owner.id) === entry.session
      )
        return entry.path
    return null
  }

  replyFilePropertiesClose(
    sender: WebContents,
    token: unknown,
    allowed: unknown
  ): void {
    this.filePropertiesClose.reply(sender.id, token, allowed)
  }

  pinFilePropertiesRuntime(sender: WebContents, sessionId: string): void {
    for (const entry of this.propertiesWindows.values())
      if (entry.window.webContents === sender) entry.runtimeIds.add(sessionId)
  }

  resizeFileProperties(sender: WebContents, height: number): void {
    if (!Number.isFinite(height) || height <= 0) return
    const entry = [...this.propertiesWindows.values()].find(
      (entry) => entry.window.webContents === sender
    )
    if (!entry || entry.window.isDestroyed() || !this.sessionFor(sender)) return
    const window = entry.window
    const bounds = window.getBounds()
    const chromeHeight = bounds.height - window.getContentBounds().height
    const requested = {
      ...bounds,
      height: Math.ceil(height * sender.getZoomFactor()) + chromeHeight,
    }
    if (!entry.presented) {
      this.presentFileProperties(entry, requested)
      return
    }
    const area = screen.getDisplayMatching(bounds).workArea
    const next = fitWindowBounds(requested, area, { width: 340, height: 120 })
    if (Math.abs(next.height - bounds.height) > 1)
      window.setBounds(next, entry.presented)
  }

  async filePropertiesIcon(sender: WebContents): Promise<string | null> {
    const relativePath = this.filePropertiesTarget(sender)
    const session = this.sessionFor(sender)
    if (!relativePath || !session) return null
    const absolutePath = resolveSpacePath(session.canonical.root, relativePath)
    const realPath = await fs.realpath(absolutePath).catch(() => null)
    if (!realPath) return null
    const inside = path.relative(session.canonical.root, realPath)
    if (
      inside === ".." ||
      inside.startsWith(`..${path.sep}`) ||
      path.isAbsolute(inside)
    )
      return null
    return filePropertiesIconDataUrl(realPath)
  }

  filePropertiesRuntimePinned(sender: WebContents, sessionId: string): boolean {
    let pinned = false
    for (const entry of this.propertiesWindows.values()) {
      if (
        entry.session === this.sessionFor(sender) &&
        entry.runtimeIds.has(sessionId)
      ) {
        pinned = true
        entry.deferredRuntimeIds.add(sessionId)
      }
    }
    return pinned
  }

  notifyFilePropertiesChanged(sender: WebContents, sessionId: string): void {
    const session = this.sessionFor(sender)
    const relativePath = session?.relativePathForRuntime(sessionId)
    if (!session || !relativePath) return
    const metadataCatalogChanged = relativePath === SPACE_FILE_METADATA_PATH
    for (const entry of this.propertiesWindows.values()) {
      if (entry.session !== session || entry.window.isDestroyed()) continue
      // The editing inspector already applies its Runtime result. Echoing it
      // back reloads the form during blur/Tab and discards keyboard focus.
      if (
        entry.window.webContents !== sender &&
        (metadataCatalogChanged || entry.path === relativePath)
      )
        entry.window.webContents.send(
          IPC_CHANNELS.filePropertiesChanged,
          entry.path
        )
      if (
        entry.owner.id !== sender.id &&
        !entry.owner.isDestroyed() &&
        metadataCatalogChanged
      )
        entry.owner.send(IPC_CHANNELS.filePropertiesChanged, entry.path)
    }
  }
  private readonly windowBySpaceId = new Map<string, BrowserWindow>()
  private readonly pendingLaunchFilesByWebContents = new Map<number, string[]>()
  private readonly launchNotificationRetriesByWebContents = new Map<
    number,
    LaunchNotificationRetry
  >()
  private readonly sessionCloses = new SessionCloseTracker<SpaceSession>()
  private readonly sharedSessions = new Map<string, SpaceSession>()
  private encryptedCloneGeneration = 0
  private customCloneGeneration = 0
  private readonly encryptedCloneDrains = new Set<Promise<void>>()
  private readonly encryptedCloneAborts = new Set<AbortController>()
  private readonly customCloneDrains = new Set<Promise<void>>()
  private readonly customCloneAborts = new Set<AbortController>()
  private readonly customSyncAdmissions = new Map<string, number>()

  retainCustomSyncAdmission(session: SpaceSession): () => void {
    const id = session.canonical.id
    this.customSyncAdmissions.set(
      id,
      (this.customSyncAdmissions.get(id) ?? 0) + 1
    )
    return () => {
      const remaining = (this.customSyncAdmissions.get(id) ?? 1) - 1
      if (remaining > 0) this.customSyncAdmissions.set(id, remaining)
      else this.customSyncAdmissions.delete(id)
    }
  }

  async customSyncSessions(origin?: string): Promise<SpaceSession[]> {
    const sessions = new Set([
      ...this.sessionByWebContents.values(),
      ...this.sharedSessions.values(),
    ])
    const selected: SpaceSession[] = []
    for (const session of sessions) {
      const remoteOrigin = customSyncOrigin(
        (await session.storedHostedSyncRemoteUrl()) ?? ""
      )
      if (
        !session.isClosed &&
        (origin
          ? remoteOrigin === origin
          : Boolean(remoteOrigin) ||
            this.customSyncAdmissions.has(session.canonical.id))
      )
        selected.push(session)
    }
    return selected
  }

  captureEncryptedCloneTicket(custom = false): number {
    if (this.closing) throw new Error("Eidos Lite is closing")
    return custom
      ? -this.customCloneGeneration - 1
      : this.encryptedCloneGeneration
  }

  private assertEncryptedCloneTicket(ticket: number): void {
    if (
      this.closing ||
      (ticket < 0
        ? ticket !== -this.customCloneGeneration - 1
        : ticket !== this.encryptedCloneGeneration)
    )
      throw Object.assign(
        new Error("Encrypted Space download was interrupted"),
        {
          name: "AbortError",
          code: "GRAFT_SDK_E2EE_LOCKED",
        }
      )
  }

  retainDeviceSync(session: SpaceSession): void {
    this.sharedSessions.set(session.canonical.id, session)
  }

  async lockEncryptedSyncSessions(
    disconnect = false,
    officialOnly = false,
    customOnly = false
  ): Promise<void> {
    if (!customOnly) this.encryptedCloneGeneration += 1
    if (!officialOnly) this.customCloneGeneration += 1
    for (const operation of this.encryptedCloneAborts)
      if (
        (!officialOnly || !this.customCloneAborts.has(operation)) &&
        (!customOnly || this.customCloneAborts.has(operation))
      )
        operation.abort()
    const cloneDrain = this.cloneCoordinatorInstance?.cancelEncryptedClones(
      officialOnly,
      customOnly
    )
    const sessions = new Set([
      ...this.sessionByWebContents.values(),
      ...this.sharedSessions.values(),
    ])
    const outcomes = await Promise.allSettled([
      cloneDrain,
      ...[...this.encryptedCloneDrains].filter(
        (drain) =>
          (!officialOnly || !this.customCloneDrains.has(drain)) &&
          (!customOnly || this.customCloneDrains.has(drain))
      ),
      ...[...sessions]
        .filter((session) => !session.isClosed)
        .map(async (session) => {
          if (
            customOnly &&
            !this.customSyncAdmissions.has(session.canonical.id) &&
            !customSyncOrigin((await session.storedHostedSyncRemoteUrl()) ?? "")
          )
            return
          if (
            officialOnly &&
            this.customSyncAdmissions.has(session.canonical.id)
          )
            return
          if (
            officialOnly &&
            customSyncOrigin((await session.storedHostedSyncRemoteUrl()) ?? "")
          )
            return
          return disconnect
            ? session.clearHostedSyncCredentials()
            : session.lockEncryptedSync()
        }),
    ])
    if (outcomes.some((outcome) => outcome.status === "rejected"))
      throw new Error("Could not drain all encrypted Sync sessions")
  }
  async restoreDeviceSyncSpace(
    root: string,
    id: string
  ): Promise<SpaceSession> {
    if (this.closing) throw new Error("Eidos Lite is closing")
    const canonical = await canonicalizeSpaceRoot(root, app.getPath("userData"))
    this.assertOpenSpaceLocation(canonical.id, canonical.root)
    // A replacement folder at the same path has not been authorized for sharing.
    if (canonical.id !== id)
      throw new Error("Shared Space identity has changed")
    const existing =
      this.sharedSessions.get(id) ??
      [...this.sessionByWebContents.values()].find(
        (session) => session.canonical.id === id
      )
    if (existing) return existing
    const opening = createSpaceSession(canonical, app.getPath("userData"), {
      graft: this.createGraftClient(),
      requireSparkFeature: (feature) =>
        this.sparkFeatureGuard?.(feature) ??
        Promise.reject(new Error("Spark authorization is unavailable")),
      workerPath: this.runtimeWorkerPath(),
    })
    this.openingSessions.add(opening)
    try {
      const session = await opening
      if (this.closing) {
        await this.sessionCloses.close(session)
        throw new Error("Eidos Lite is closing")
      }
      this.retainDeviceSync(session)
      return session
    } finally {
      this.openingSessions.delete(opening)
    }
  }
  async openDeviceSyncSpace(id: string): Promise<void> {
    const session = this.sharedSessions.get(id)
    if (!session)
      throw new Error(
        translateEidosLite(
          await this.locale(),
          "This Space is not shared for LAN sync."
        )
      )
    await this.createSpaceWindow(session.canonical.root)
  }

  async releaseDeviceSync(id: string): Promise<void> {
    const session = this.sharedSessions.get(id)
    this.sharedSessions.delete(id)
    if (session && ![...this.sessionByWebContents.values()].includes(session))
      await this.sessionCloses.close(session)
  }

  private closeEditorSession(session: SpaceSession): Promise<void> {
    return this.sharedSessions.get(session.canonical.id) === session
      ? Promise.resolve()
      : this.sessionCloses.close(session)
  }
  private readonly openingSessions = new Set<Promise<SpaceSession>>()
  private recentSpacesStore: RecentSpacesStore | null = null
  private preferencesStore: EidosLitePreferencesStore | null = null
  private readonly preferencesListeners = new Set<
    (preferences: EidosLitePreferences) => void
  >()
  private cloneCoordinatorInstance: SpaceCloneCoordinator | null = null
  private settingsWindow: BrowserWindow | null = null
  private settingsOwnerWindow: BrowserWindow | null = null
  private settingsFileEditorContext: {
    contextId: string
    owner: WebContents
    session: SpaceSession
    focusExtension?: string
  } | null = null
  private lastWorkbenchWindow: BrowserWindow | null = null
  private readonly pluginInstallIntents = new Map<number, PluginInstallIntent>()
  private pluginInstallSequence = 0
  private pluginInstallWindowOpening: Promise<BrowserWindow> | null = null
  private releaseNotesWindow: BrowserWindow | null = null
  private readonly windowKind = new WeakMap<BrowserWindow, LiteWindowKind>()
  private readonly windowState = new LiteWindowStateStore(
    app.getPath("userData")
  )
  private keyboardShortcuts = DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS
  private builtInPlugins = {
    ...DEFAULT_EIDOS_LITE_PREFERENCES.builtInPlugins,
  }
  private closing = false
  private startupRecoveryError: Error | null = null
  private defaultWindowOpening: Promise<void> | null = null
  private readonly initialSpaceSnapshots = new Map<
    number,
    Promise<SpaceSnapshot | null>
  >()
  private readonly startupResolvers = new Map<
    number,
    (value: SpaceSnapshot | null | PromiseLike<SpaceSnapshot | null>) => void
  >()
  private readonly bindingOwners = new Set<number>()
  private readonly spaceCloseInstalled = new WeakSet<BrowserWindow>()
  private readonly detachSpaceListeners = new Map<number, () => void>()
  onSpaceReleased: (ownerId: number) => void = () => {}
  pluginSpaceOpened?: (ownerId: number, spaceId: string) => Promise<void>
  pluginSpaceClosed?: (ownerId: number) => void
  canLoadPluginFrame?: (ownerId: number, url: string) => boolean
  isWorkbenchWebContents(webContents: WebContents): boolean {
    const window = BrowserWindow.fromWebContents(webContents)
    return (
      !!window &&
      !window.isDestroyed() &&
      window.webContents === webContents &&
      this.windowKind.has(window)
    )
  }
  fileHookRunner?: (
    session: SpaceSession,
    event: FileHookEvent
  ) => Promise<FileHookPlan | null>

  constructor(private readonly services: EidosLiteServiceEnvironment) {
    nativeTheme.on("updated", () => {
      void this.syncWindowControlsFromPreferences()
    })
  }

  createWelcomeWindow(
    beforeLoad?: (window: BrowserWindow) => void
  ): BrowserWindow {
    const window = this.createWindow(beforeLoad === undefined, "welcome")
    beforeLoad?.(window)
    void this.loadRenderer(window)
    return window
  }

  async createStartupWindow(
    beforeLoad?: (window: BrowserWindow) => void
  ): Promise<BrowserWindow> {
    const window = this.createWindow(false, "space")
    beforeLoad?.(window)
    await this.loadStartupWindow(window)
    return window
  }

  private async loadStartupWindow(window: BrowserWindow): Promise<void> {
    const id = window.webContents.id
    const preferences = this.getPreferences()
      .then((value) => {
        if (window.isDestroyed() || this.closing) return
        window.webContents.setZoomFactor(value.uiZoom)
        this.updateWindowControls(window, value.appearance)
      })
      .catch((error: unknown) => {
        console.warn("Could not restore window appearance", error)
      })
    const initial = new Promise<SpaceSnapshot | null>((resolve) => {
      this.startupResolvers.set(id, resolve)
    })
    // Failure is delivered to the renderer; it must not become an unhandled
    // rejection if the window closes before the renderer has subscribed.
    void initial.catch(() => {})
    this.initialSpaceSnapshots.set(id, initial)
    window.once("closed", () => {
      this.startupResolvers.get(id)?.(null)
      this.startupResolvers.delete(id)
      this.initialSpaceSnapshots.delete(id)
    })
    // One document for both the tiny inline logo and the eventual workspace.
    await Promise.all([this.loadRenderer(window, "/opening"), preferences])
    if (!window.isDestroyed() && !this.closing) window.show()
  }

  private settleStartup(
    window: BrowserWindow,
    opening: Promise<SpaceSnapshot | null>
  ): void {
    void opening.catch(() => {})
    if (window.isDestroyed() || this.closing) return
    const id = window.webContents.id
    this.startupResolvers.get(id)?.(opening)
    this.startupResolvers.delete(id)
    this.initialSpaceSnapshots.set(id, opening)
  }

  failStartup(window: BrowserWindow, cause: unknown): void {
    this.startupRecoveryError = new Error(
      `Startup recovery failed. Restart Eidos Lite to retry. ${cause instanceof Error ? cause.message : String(cause)}`
    )
    this.settleStartup(window, Promise.reject(this.startupRecoveryError))
  }

  openDefaultWindow(startupWindow?: BrowserWindow): Promise<void> {
    this.defaultWindowOpening ??= this.openDefaultWindowOnce(
      startupWindow
    ).finally(() => {
      this.defaultWindowOpening = null
    })
    return this.defaultWindowOpening
  }

  private async openDefaultWindowOnce(
    startupWindow?: BrowserWindow
  ): Promise<void> {
    const unavailable = () =>
      this.closing ||
      (startupWindow
        ? startupWindow.isDestroyed()
        : Boolean(this.focusAnyWindow()))
    let recent: RecentSpaceEntry | undefined
    let lookupError: unknown
    try {
      if (unavailable()) return
      recent = (await this.listRecentSpaces(1))[0]
    } catch (error) {
      lookupError = error
      console.warn("Could not read the last Space", error)
    }
    if (unavailable()) return
    const window = startupWindow ?? (await this.createStartupWindow())
    if (window.isDestroyed() || this.closing) return
    if (lookupError || (recent && !recent.available)) {
      this.settleStartup(
        window,
        Promise.reject(
          lookupError ??
            new Error(
              "The last Space is unavailable. Check its folder or choose another Space."
            )
        )
      )
      return
    }
    if (!recent) {
      this.settleStartup(window, Promise.resolve(null))
      return
    }
    const opening = this.bindSpace(window.webContents, recent.path)
    this.settleStartup(window, opening)
    try {
      const snapshot = await opening
      // A null result means another window already owns this Space.
      if (!snapshot && !window.isDestroyed()) window.destroy()
    } catch (error) {
      // Preserve the rejection for getSpace(true), so recovery displays it.
      console.warn("Could not reopen the last Space", error)
    }
  }

  async showPluginInstall(
    id: string,
    preview?: PluginPackagePreview,
    preferred?: BrowserWindow,
    onReady?: (window: BrowserWindow) => void
  ): Promise<BrowserWindow> {
    const eligible = (window: BrowserWindow | null | undefined) =>
      window &&
      !window.isDestroyed() &&
      ["space", "welcome"].includes(this.windowKind.get(window) ?? "")
    const hasSpace = (window: BrowserWindow | null | undefined) =>
      eligible(window) && this.sessionByWebContents.has(window!.webContents.id)
    const focused = BrowserWindow.getFocusedWindow()
    let window =
      (hasSpace(preferred) ? preferred : undefined) ??
      (hasSpace(focused) ? focused : undefined) ??
      (hasSpace(this.lastWorkbenchWindow)
        ? this.lastWorkbenchWindow
        : undefined) ??
      (hasSpace(this.settingsOwnerWindow)
        ? this.settingsOwnerWindow
        : undefined) ??
      BrowserWindow.getAllWindows().filter(hasSpace).at(-1)
    if (!window) {
      this.pluginInstallWindowOpening ??= (async () => {
        const existing =
          (eligible(preferred) ? preferred : undefined) ??
          (eligible(focused) ? focused : undefined) ??
          (eligible(this.lastWorkbenchWindow)
            ? this.lastWorkbenchWindow
            : undefined) ??
          (eligible(this.settingsOwnerWindow)
            ? this.settingsOwnerWindow
            : undefined) ??
          BrowserWindow.getAllWindows().filter(eligible).at(-1)
        const target = existing ?? (await this.createStartupWindow())
        if (existing) await this.loadStartupWindow(target)
        await this.openDefaultWindow(target)
        const resolved = target.isDestroyed()
          ? BrowserWindow.getAllWindows().find(hasSpace)
          : target
        if (!resolved)
          throw new Error(
            "Could not open the last Space for plugin installation"
          )
        return resolved
      })().finally(() => {
        this.pluginInstallWindowOpening = null
      })
      window = await this.pluginInstallWindowOpening
    }
    onReady?.(window)
    this.pluginInstallIntents.set(window.webContents.id, {
      id,
      sequence: ++this.pluginInstallSequence,
      package: preview,
    })
    window.webContents.send(PLUGIN_CHANNELS.installIntent)
    this.focusWindow(window)
    return window
  }

  getPluginInstallIntent(contents: WebContents): PluginInstallIntent | null {
    return this.pluginInstallIntents.get(contents.id) ?? null
  }

  acknowledgePluginInstallIntent(
    contents: WebContents,
    sequence: number
  ): void {
    if (this.pluginInstallIntents.get(contents.id)?.sequence === sequence)
      this.pluginInstallIntents.delete(contents.id)
  }

  isSettingsSender(sender: WebContents) {
    return sender === this.settingsWindow?.webContents
  }
  showSettingsWindow(
    route = "/settings/preferences",
    source?: WebContents,
    focusExtension?: string
  ): BrowserWindow {
    const owner = BrowserWindow.getFocusedWindow()
    if (owner && owner !== this.settingsWindow) this.settingsOwnerWindow = owner
    source ??= owner?.webContents
    if (!source || source !== this.settingsWindow?.webContents)
      this.setSettingsFileEditorContext(source, focusExtension)
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.focusWindow(this.settingsWindow)
      if (
        route === "/settings/models" ||
        route === "/settings/experimental" ||
        route === "/settings/devices" ||
        route === "/settings/account-sync" ||
        route === "/settings/files"
      ) {
        if (this.settingsWindow.webContents.isLoading())
          void this.loadRenderer(this.settingsWindow, route)
        else
          this.settingsWindow.webContents.send(
            IPC_CHANNELS.settingsNavigate,
            route.slice("/settings/".length)
          )
      }
      return this.settingsWindow
    }
    const window = this.createWindow(true, "settings")
    this.settingsWindow = window
    void this.locale().then((locale) =>
      window.setTitle(`${translateEidosLite(locale, "Settings")} — Eidos Lite`)
    )
    window.once("closed", () => {
      if (this.settingsWindow === window) {
        this.settingsWindow = null
        this.settingsFileEditorContext = null
      }
    })
    void this.loadRenderer(window, route)
    return window
  }

  openSpaceFileEditorSettings(owner: WebContents, extension: string): void {
    this.requireSession(owner)
    this.showSettingsWindow("/settings/files", owner, extension)
  }

  getSpaceFileEditorSettingsContext(sender: WebContents) {
    const context = this.settingsFileEditorContext
    if (
      !context ||
      this.settingsWindow?.isDestroyed() ||
      this.settingsWindow?.webContents !== sender ||
      context.owner.isDestroyed() ||
      this.sessionByWebContents.get(context.owner.id) !== context.session
    )
      return null
    return {
      contextId: context.contextId,
      spaceId: context.session.canonical.id,
      spaceName: context.session.canonical.name,
      focusExtension: context.focusExtension,
    }
  }

  private setSettingsFileEditorContext(
    owner?: WebContents,
    focusExtension?: string
  ): void {
    const session = owner ? this.sessionByWebContents.get(owner.id) : undefined
    if (!session && !this.settingsFileEditorContext) return
    this.settingsFileEditorContext =
      session && owner
        ? { contextId: randomUUID(), owner, session, focusExtension }
        : null
    const window = this.settingsWindow
    if (window && !window.isDestroyed() && !window.webContents.isLoading())
      window.webContents.send(IPC_CHANNELS.settingsSpaceFileEditorsChanged)
  }

  showWhatsNew(): void {
    if (this.releaseNotesWindow && !this.releaseNotesWindow.isDestroyed()) {
      if (this.releaseNotesWindow.isVisible())
        this.focusWindow(this.releaseNotesWindow)
      return
    }
    const owner = this.settingsWindow ?? BrowserWindow.getFocusedWindow()
    const window = this.createWindow(false, "release-notes")
    this.releaseNotesWindow = window
    // The static reader sets its document title after its first content paint.
    // Keep the native window hidden until then instead of showing a blank or
    // workspace loading surface. Ignore the bootstrap document's generic title.
    window.on("page-title-updated", (event, title) => {
      event.preventDefault()
      if (!isEidosLiteReleaseNotesTitle(title)) return
      window.setTitle(title)
      if (!window.isVisible()) window.show()
    })
    window.once("closed", () => {
      if (this.releaseNotesWindow === window) this.releaseNotesWindow = null
      if (owner && !owner.isDestroyed()) this.focusWindow(owner)
    })
    void this.getPreferences().then(async (preferences) => {
      if (window.isDestroyed()) return
      window.webContents.setZoomFactor(preferences.uiZoom)
      this.updateWindowControls(window, preferences.appearance)
      await this.loadRenderer(window, "/release-notes")
    })
  }

  async createSpaceWindow(
    root: string,
    beforeLoad?: (window: BrowserWindow) => void,
    initialEidosFile?: string
  ): Promise<BrowserWindow> {
    const window = this.createWindow(false, "space")
    beforeLoad?.(window)
    const rendering = this.loadStartupWindow(window)
    void rendering.catch(() => {})
    const opening = this.bindSpace(window.webContents, root, {
      warmFirstFile: Boolean(initialEidosFile),
    }).then((snapshot) => {
      if (snapshot && initialEidosFile && !window.isDestroyed()) {
        this.queueLaunchFile(window.webContents, initialEidosFile)
      }
      return snapshot
    })
    this.settleStartup(window, opening)
    const snapshot = await opening
    if (!snapshot) {
      if (!window.isDestroyed()) window.destroy()
      const existing = await this.windowForSpaceRoot(root)
      if (!existing)
        throw new Error("The Space is already opening in another window")
      if (initialEidosFile)
        this.queueLaunchFile(existing.webContents, initialEidosFile)
      return existing
    }
    await rendering
    return window
  }

  async openEidosFilePath(filePath: string): Promise<BrowserWindow> {
    const openSpaceRoots = [...new Set(this.sessionByWebContents.values())].map(
      (session) => session.canonical.root
    )
    const recentSpaceRoots = (await this.recentSpaces().list())
      .filter((recent) => recent.available)
      .map((recent) => recent.path)
    const intent = await resolveEidosFileLaunchIntent(
      filePath,
      [...openSpaceRoots, ...recentSpaceRoots],
      app.getPath("userData")
    )
    this.assertOpenSpaceLocation(intent.spaceId, intent.spaceRoot)
    const existing = this.windowBySpaceId.get(intent.spaceId)
    if (existing && !existing.isDestroyed()) {
      this.focusWindow(existing)
      this.queueLaunchFile(existing.webContents, intent.relativePath)
      return existing
    }
    return this.createSpaceWindow(
      intent.spaceRoot,
      undefined,
      intent.relativePath
    )
  }

  takeLaunchEidosFile(webContents: WebContents): string | null {
    const pending = this.pendingLaunchFilesByWebContents.get(webContents.id)
    const relativePath = pending?.shift() ?? null
    if (!pending?.length) {
      this.clearPendingLaunchFiles(webContents.id)
    }
    return relativePath
  }

  focusAnyWindow(): BrowserWindow | null {
    const window =
      BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().at(-1)
    if (window) this.focusWindow(window)
    return window ?? null
  }

  async chooseAndBindSpace(
    webContents: WebContents
  ): Promise<SpaceSnapshot | null> {
    const parent = BrowserWindow.fromWebContents(webContents) ?? undefined
    const locale = await this.locale()
    const t = (message: string) => translateEidosLite(locale, message)
    const options: Electron.OpenDialogOptions = {
      title: t("Open Folder as Space"),
      buttonLabel: t("Open Space"),
      properties: ["openDirectory", "createDirectory"],
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    return this.bindSpace(webContents, result.filePaths[0])
  }

  async newAndBindSpace(
    webContents: WebContents
  ): Promise<SpaceSnapshot | null> {
    const parent = BrowserWindow.fromWebContents(webContents) ?? undefined
    const preferences = await this.preferences().get()
    const locale = resolveEidosLiteLocale(
      preferences.language,
      getEidosLiteSystemLocale()
    )
    const t = (message: string) => translateEidosLite(locale, message)
    const options: Electron.SaveDialogOptions = {
      title: t("Create Space"),
      buttonLabel: t("Create Space"),
      defaultPath: path.join(
        preferences.defaultSpaceLocation ?? app.getPath("documents"),
        t("Untitled Space")
      ),
      nameFieldLabel: t("Space name"),
      properties: ["createDirectory", "showOverwriteConfirmation"],
    }
    const result = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await fs.mkdir(result.filePath)
    try {
      return await this.bindSpace(webContents, result.filePath)
    } catch (error) {
      await fs.rmdir(result.filePath).catch(() => undefined)
      throw error
    }
  }

  async cloneAndBindSpace(
    webContents: WebContents,
    remoteUrl: string,
    accessToken: string,
    displayName?: string,
    reportProgress: CloneProgressReporter = () => undefined,
    reportTransfer: (progress: GraftTransferProgress) => void = () => undefined,
    encryption?: GraftEncryptedInput,
    encryptedTicket = this.captureEncryptedCloneTicket(
      Boolean(customSyncOrigin(remoteUrl))
    )
  ): Promise<SpaceSnapshot | null> {
    const assertAdmission = encryption
      ? () => this.assertEncryptedCloneTicket(encryptedTicket)
      : undefined
    assertAdmission?.()
    const parent = BrowserWindow.fromWebContents(webContents) ?? undefined
    const locale = await this.locale()
    const t = (message: string) => translateEidosLite(locale, message)
    const repositoryNameFallback =
      new URL(remoteUrl).pathname.split("/").filter(Boolean).at(-1) ??
      "Synced Space"
    const repositoryName = localNameForCloudSpace(
      displayName,
      repositoryNameFallback
    )
    const options: Electron.SaveDialogOptions = {
      title: t("Open Synced Space"),
      buttonLabel: t("Save Local Copy"),
      defaultPath: path.join(app.getPath("documents"), repositoryName),
      nameFieldLabel: t("Space name"),
      properties: ["createDirectory", "showOverwriteConfirmation"],
    }
    const result = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    assertAdmission?.()
    let finishDrain = () => {}
    let failDrain = (_error: unknown) => {}
    const operationAbort = encryption ? new AbortController() : undefined
    if (operationAbort) this.encryptedCloneAborts.add(operationAbort)
    if (operationAbort && customSyncOrigin(remoteUrl))
      this.customCloneAborts.add(operationAbort)
    const drained = encryption
      ? new Promise<void>((resolve, reject) => {
          finishDrain = resolve
          failDrain = reject
        })
      : undefined
    if (drained) {
      this.encryptedCloneDrains.add(drained)
      if (customSyncOrigin(remoteUrl)) this.customCloneDrains.add(drained)
      void drained.catch(() => undefined)
    }
    let drainFailure: unknown
    try {
      const target = await this.cloneCoordinator().clone(
        result.filePath,
        remoteUrl,
        accessToken,
        reportProgress,
        reportTransfer,
        encryption
      )
      assertAdmission?.()
      const snapshot = await this.bindSpace(webContents, target, {
        assertAdmission,
      })
      // Draft cancellation or an already-open target leaves the original session
      // attached. Never apply the downloaded repository's key to that session.
      if (!snapshot || !encryption) return snapshot
      const downloaded = this.requireSession(webContents)
      try {
        assertAdmission?.()
        await downloaded.unlockEncryptedSync(
          {
            ...encryption,
            password: Buffer.from(encryption.password),
            stateIdentity: target,
          },
          assertAdmission,
          operationAbort?.signal
        )
        assertAdmission?.()
        return snapshot
      } catch (error) {
        try {
          await downloaded.lockEncryptedSync()
        } catch (lockError) {
          drainFailure = lockError
          throw lockError
        }
        throw error
      }
    } finally {
      if (drainFailure) failDrain(drainFailure)
      else finishDrain()
      if (drained) this.encryptedCloneDrains.delete(drained)
      if (drained) this.customCloneDrains.delete(drained)
      if (operationAbort) this.encryptedCloneAborts.delete(operationAbort)
      if (operationAbort) this.customCloneAborts.delete(operationAbort)
    }
  }

  async copyLocalRecoverySpace(
    webContents: WebContents
  ): Promise<EidosSyncRecoveryResult | null> {
    const session = this.requireSession(webContents)
    const targetPath = await this.chooseRecoveryTarget(
      webContents,
      "Keep Local as Recovery Space",
      "Create Recovery Space",
      `${session.canonical.name} Local Recovery`
    )
    if (!targetPath) return null
    const target = await session.createLocalRecovery((sourceRoot) =>
      this.cloneCoordinator().copyLocalRecovery(sourceRoot, targetPath)
    )
    const canonical = await canonicalizeSpaceRoot(
      target,
      app.getPath("userData")
    )
    await this.createSpaceWindow(target)
    return {
      kind: "local-copy",
      name: canonical.name,
      displayPath: canonical.displayPath,
      connected: false,
    }
  }

  async cloneHostedRecoverySpace(
    webContents: WebContents,
    remoteUrl: string,
    accessToken: string,
    encryption?: GraftEncryptedInput,
    assertCurrent: () => void = () => undefined
  ): Promise<EidosSyncRecoveryResult | null> {
    this.requireSession(webContents)
    const ticket = this.captureEncryptedCloneTicket(
      Boolean(customSyncOrigin(remoteUrl))
    )
    const assertAdmission = () => {
      assertCurrent()
      if (encryption) this.assertEncryptedCloneTicket(ticket)
    }
    assertAdmission()
    const repositoryName =
      new URL(remoteUrl).pathname.split("/").filter(Boolean).at(-1) ??
      "Hosted Space"
    const targetPath = await this.chooseRecoveryTarget(
      webContents,
      "Clone Hosted as Recovery Space",
      "Clone Hosted Space",
      `${repositoryName} Hosted Recovery`
    )
    if (!targetPath) return null
    assertAdmission()
    const target = await this.cloneCoordinator().clone(
      targetPath,
      remoteUrl,
      accessToken,
      undefined,
      undefined,
      encryption
    )
    assertAdmission()
    const canonical = await canonicalizeSpaceRoot(
      target,
      app.getPath("userData")
    )
    await this.createSpaceWindow(target)
    return {
      kind: "hosted-clone",
      name: canonical.name,
      displayPath: canonical.displayPath,
      connected: true,
    }
  }

  async recoverCloneOperations(): Promise<CloneRecoveryResult> {
    const result = await this.cloneCoordinator().recoverInterrupted()
    for (const warning of result.warnings) {
      console.warn("Could not recover an interrupted Space clone", warning)
    }
    return result
  }

  listRecentSpaces(limit = 20) {
    return this.recentSpaces().list(limit)
  }

  spaceSnapshot(
    webContents: WebContents,
    initial = false
  ): Promise<SpaceSnapshot | null> {
    if (initial) {
      const opening = this.initialSpaceSnapshots.get(webContents.id)
      if (opening) return opening
    }
    return this.sessionFor(webContents)?.snapshot() ?? Promise.resolve(null)
  }

  async openRecentSpace(
    webContents: WebContents,
    id: string
  ): Promise<SpaceSnapshot | null> {
    const recentPath = await this.recentSpaces().pathFor(id)
    if (!recentPath) throw new Error("This recent Space is no longer known")
    return this.bindSpace(webContents, recentPath)
  }

  async removeRecentSpace(id: string) {
    const store = this.recentSpaces()
    await store.remove(id)
    return store.list()
  }

  sessionFor(webContents: WebContents): SpaceSession | null {
    const own = this.sessionByWebContents.get(webContents.id)
    if (own) return own
    for (const entry of this.propertiesWindows.values())
      if (
        entry.window.webContents === webContents &&
        this.sessionByWebContents.get(entry.owner.id) === entry.session
      )
        return entry.session
    return null
  }

  requireSession(webContents: WebContents): SpaceSession {
    const session = this.sessionFor(webContents)
    if (!session) throw new Error("Open a Space first")
    return session
  }

  private readonly systemFileClipboard = new SystemFileClipboard(
    path.join(
      app.isPackaged ? process.resourcesPath : app.getAppPath(),
      ...(app.isPackaged ? [] : ["resources"]),
      "file-clipboard",
      "eidos-file-clipboard"
    )
  )
  private readonly clipboardExports = new ClipboardExportStore(
    path.resolve(app.getPath("userData"), "file-clipboard-exports")
  )

  private fileClipboardSequence = 0
  private fileClipboardOwner: WebContents | null = null
  private readonly fileClipboardStatuses = new WeakMap<
    WebContents,
    EidosLiteFileClipboardStatus
  >()
  fileClipboardStatus(
    webContents: WebContents
  ): EidosLiteFileClipboardStatus | null {
    return this.fileClipboardStatuses.get(webContents) ?? null
  }
  private setFileClipboardStatus(
    owner: WebContents,
    phase: EidosLiteFileClipboardStatus["phase"]
  ): void {
    const status = { sequence: ++this.fileClipboardSequence, phase }
    this.fileClipboardStatuses.set(owner, status)
    if (!owner.isDestroyed())
      owner.send(IPC_CHANNELS.fileClipboardStatus, status)
  }
  async initializeFileClipboardExports(): Promise<void> {
    if (this.systemFileClipboard.supported)
      await this.clipboardExports.reclaim(() =>
        this.systemFileClipboard.changeCount()
      )
  }
  async preparePathClipboard(
    webContents: WebContents,
    paths: string[],
    mode?: "cut" | "copy"
  ) {
    const operation = this.capturePathClipboard(webContents, paths, mode)
    const active = this.systemFileClipboard.signal()
    const report = mode === "copy" && this.systemFileClipboard.supported
    if (report) {
      if (
        this.fileClipboardOwner &&
        this.fileClipboardOwner !== webContents &&
        this.fileClipboardStatus(this.fileClipboardOwner)?.phase === "preparing"
      )
        this.setFileClipboardStatus(this.fileClipboardOwner, "failed")
      this.fileClipboardOwner = webContents
      this.setFileClipboardStatus(webContents, "preparing")
    }
    try {
      const result = await operation
      if (report && !active.aborted)
        this.setFileClipboardStatus(
          webContents,
          result.systemClipboardWarning ? "failed" : "completed"
        )
      return result
    } catch (cause) {
      if (report && !active.aborted)
        this.setFileClipboardStatus(webContents, "failed")
      throw cause
    }
  }
  private async capturePathClipboard(
    webContents: WebContents,
    paths: string[],
    mode?: "cut" | "copy"
  ) {
    const session = this.requireSession(webContents)
    const generation = this.systemFileClipboard.reserve()
    const active = this.systemFileClipboard.signal()
    const expected =
      mode && this.systemFileClipboard.supported
        ? await this.systemFileClipboard.changeCount()
        : undefined
    const sources = await session.preparePathClipboard(paths)
    if (!mode || !this.systemFileClipboard.supported) return sources
    const system = await session.withSystemClipboardFiles(
      sources,
      mode,
      async (files, exportFiles) => {
        if (mode === "copy" && files.internalOnly) {
          let ownership = expected!
          const marker = await this.systemFileClipboard.write(
            generation,
            { paths: [] },
            () => active.throwIfAborted(),
            ownership,
            async (count) => {
              ownership = count
            }
          )
          const changed = new AbortController()
          const signal = AbortSignal.any([
            active,
            changed.signal,
            AbortSignal.timeout(30000),
          ])
          let monitoring = true
          let checking = false
          const timer = setInterval(async () => {
            if (checking || !monitoring) return
            checking = true
            try {
              if (
                !(await this.systemFileClipboard.isCurrent(
                  marker.systemClipboardToken
                )) &&
                monitoring
              )
                changed.abort(new Error("The system clipboard changed"))
            } catch {
              if (monitoring)
                changed.abort(new Error("The system clipboard is unavailable"))
            } finally {
              checking = false
            }
          }, 500)
          timer.unref()
          try {
            return await this.clipboardExports.withExport(ownership, (lease) =>
              exportFiles(lease, signal, async (paths) => {
                monitoring = false
                clearInterval(timer)
                return this.systemFileClipboard.write(
                  generation,
                  { paths },
                  () => signal.throwIfAborted(),
                  ownership,
                  (count) => lease.owned(count),
                  () => lease.discard()
                )
              })
            )
          } catch (cause) {
            if (
              active.aborted ||
              changed.signal.aborted ||
              !(await this.systemFileClipboard.isCurrent(
                marker.systemClipboardToken
              ))
            )
              throw new Error("File copy was canceled or the clipboard changed")
            const known = [
              "This selection exceeds the system copy size limit",
              "This selection exceeds the system copy item limit",
              "The file clipboard cache is full",
            ]
            const reason = signal.aborted
              ? "The system copy timed out."
              : cause instanceof Error && known.includes(cause.message)
                ? `${cause.message}.`
                : "The system copy could not be prepared."
            return {
              ...marker,
              systemClipboardWarning: `${reason} Internal copy is still available.`,
            }
          } finally {
            monitoring = false
            clearInterval(timer)
          }
        }
        return this.systemFileClipboard.write(
          generation,
          files,
          // The captured session holds a read lease and validates its sources.
          // Merely switching the visible Space must not cancel a file copy.
          () => undefined,
          expected!
        )
      }
    )
    return { ...sources, ...system }
  }

  isPathClipboardCurrent(token: string): Promise<boolean> {
    return this.systemFileClipboard.isCurrent(token)
  }
  cancelPathClipboard(): void {
    this.systemFileClipboard.reserve()
    const owner = this.fileClipboardOwner
    if (owner && this.fileClipboardStatus(owner)?.phase === "preparing")
      this.setFileClipboardStatus(owner, "failed")
  }

  async diagnostics(webContents: WebContents): Promise<EidosLiteDiagnostics> {
    const session = this.sessionFor(webContents)
    const snapshot = session ? await session.snapshot() : null
    const logs = eidosLiteLogSummary()
    return createEidosLiteDiagnostics({
      app: {
        name: app.getName(),
        version: app.getVersion(),
        packaged: app.isPackaged,
      },
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron ?? "unknown",
      environment: this.services.name,
      logs,
      ...(session && snapshot
        ? {
            space: {
              eidosFileCount: snapshot.eidosFileCount,
              operation: {
                phase: snapshot.operation.phase,
                recoverable: snapshot.operation.recoverable,
              },
              graft: {
                available: snapshot.graft.available,
                backend: snapshot.graft.backend,
                version: snapshot.graft.version,
                expectedVersion: snapshot.graft.expectedVersion,
                initialized: snapshot.graft.initialized,
                clean: snapshot.graft.clean,
              },
              residentRuntimeCount:
                session.runtimePool.residentRelativePaths().length,
              trackedRuntimeCount:
                session.runtimePool.openRelativePaths().length,
            },
          }
        : {}),
    })
  }

  async copyDiagnostics(
    webContents: WebContents
  ): Promise<EidosLiteDiagnostics> {
    const diagnostics = await this.diagnostics(webContents)
    clipboard.writeText(serializeEidosLiteDiagnostics(diagnostics))
    return diagnostics
  }

  async getPreferences(): Promise<EidosLitePreferences> {
    const preferences = await this.preferences().get()
    this.keyboardShortcuts = preferences.keyboardShortcuts
    this.builtInPlugins = preferences.builtInPlugins
    return preferences
  }

  async updatePreferences(
    patch: Partial<EidosLitePreferences>
  ): Promise<EidosLitePreferences> {
    const preferences = await this.preferences().update(patch)
    this.keyboardShortcuts = preferences.keyboardShortcuts
    this.builtInPlugins = preferences.builtInPlugins
    this.broadcastPreferences(preferences)
    for (const listener of this.preferencesListeners) listener(preferences)
    return preferences
  }

  onPreferencesChanged(
    listener: (preferences: EidosLitePreferences) => void
  ): () => void {
    this.preferencesListeners.add(listener)
    return () => this.preferencesListeners.delete(listener)
  }

  private pluginShortcuts = new WeakMap<WebContents, Set<string>>()

  setPluginShortcuts(owner: WebContents, value: unknown): string[] {
    const accepted = availablePluginShortcuts(
      value,
      this.keyboardShortcuts,
      process.platform === "darwin"
    )
    this.pluginShortcuts.set(owner, new Set(accepted))
    return accepted
  }

  handleWorkspaceShortcutInput(
    owner: WebContents,
    event: Event,
    input: Input
  ): void {
    if (input.type !== "keyDown") return
    const ownerWindow = BrowserWindow.fromWebContents(owner)
    if (ownerWindow && this.windowKind.get(ownerWindow) === "settings") return
    // Handle the native Close Window accelerator before the macOS menu does.
    if (
      ownerWindow &&
      this.windowKind.get(ownerWindow) === "space" &&
      (process.platform === "darwin"
        ? input.meta && !input.control
        : input.control && !input.meta) &&
      !input.alt &&
      !input.shift &&
      input.code === "KeyW"
    ) {
      event.preventDefault()
      if (!input.isAutoRepeat && !owner.isDestroyed())
        owner.send(IPC_CHANNELS.workspaceShortcutCommand, "close-workspace-tab")
      return
    }
    const command = eidosLiteShortcutCommandForKeyboardEvent(
      {
        key: input.key,
        code: input.code,
        altKey: input.alt,
        ctrlKey: input.control,
        metaKey: input.meta,
        shiftKey: input.shift,
        repeat: input.isAutoRepeat,
      },
      this.keyboardShortcuts,
      process.platform === "darwin"
    )
    // Editor-scoped shortcuts must reach the renderer DOM. Only global
    // workspace commands are intercepted before Electron dispatches them.
    if (
      (command === "format-document" || command === "new-workspace-tab") &&
      input.isComposing
    )
      return
    if (!command) {
      const match = pluginShortcutForEvent(
        {
          key: input.key,
          code: input.code,
          altKey: input.alt,
          ctrlKey: input.control,
          metaKey: input.meta,
          shiftKey: input.shift,
          repeat: input.isAutoRepeat,
          isComposing: input.isComposing,
        },
        this.pluginShortcuts.get(owner) ?? new Set(),
        process.platform === "darwin"
      )
      if (match && !owner.isDestroyed()) {
        event.preventDefault()
        owner.send(PLUGIN_CHANNELS.shortcut, match)
      }
      return
    }
    if (!isEidosLiteWorkspaceShortcutCommand(command)) return
    if (!isEidosLiteShortcutEnabled(command, this.builtInPlugins)) return
    event.preventDefault()
    if (!owner.isDestroyed()) {
      owner.send(IPC_CHANNELS.workspaceShortcutCommand, command)
    }
  }

  async chooseDefaultSpaceLocation(
    webContents: WebContents
  ): Promise<EidosLitePreferences | null> {
    const parent = BrowserWindow.fromWebContents(webContents) ?? undefined
    const current = await this.preferences().get()
    const locale = resolveEidosLiteLocale(
      current.language,
      getEidosLiteSystemLocale()
    )
    const t = (message: string) => translateEidosLite(locale, message)
    const options: Electron.OpenDialogOptions = {
      title: t("Choose Default Location for New Spaces"),
      buttonLabel: t("Use This Folder"),
      defaultPath: current.defaultSpaceLocation ?? app.getPath("documents"),
      properties: ["openDirectory", "createDirectory"],
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    return this.updatePreferences({ defaultSpaceLocation: result.filePaths[0] })
  }

  async openSettingsDestination(
    destination: EidosLiteSettingsDestination,
    source?: WebContents
  ): Promise<void> {
    if (
      destination === "devices" ||
      destination === "account-sync" ||
      destination === "files"
    ) {
      this.showSettingsWindow(`/settings/${destination}`, source)
      return
    }
    if (destination === "logs") {
      const error = await shell.openPath(app.getPath("logs"))
      if (error) throw new Error(error)
      return
    }
    await shell.openExternal(
      destination === "documentation"
        ? "https://docs.eidos.space"
        : destination === "github"
          ? "https://github.com/mayneyao/eidos"
          : "https://eidos.space"
    )
  }

  async reveal(webContents: WebContents, relativePath: string): Promise<void> {
    shell.showItemInFolder(
      this.requireSession(webContents).resolveUserPath(relativePath)
    )
  }

  async openPath(
    webContents: WebContents,
    relativePath: string
  ): Promise<void> {
    const error = await shell.openPath(
      this.requireSession(webContents).resolveUserPath(relativePath)
    )
    if (error) throw new Error(error)
  }

  copyPathText(
    webContents: WebContents,
    relativePath: string,
    mode: EidosLitePathClipboardMode
  ): void {
    const session = this.requireSession(webContents)
    clipboard.writeText(
      mode === "absolute"
        ? session.resolveUserPath(relativePath)
        : normalizeRelativePath(relativePath)
    )
  }

  deletePath(webContents: WebContents, relativePath: string) {
    return this.requireSession(webContents).deletePath(relativePath, (target) =>
      shell.trashItem(target)
    )
  }

  async chooseFilesToImport(
    webContents: WebContents,
    targetDirectory: string | null
  ) {
    const parent = BrowserWindow.fromWebContents(webContents) ?? undefined
    const locale = await this.locale()
    const t = (message: string) => translateEidosLite(locale, message)
    const options: Electron.OpenDialogOptions = {
      title: t("Import files into Space"),
      buttonLabel: t("Import"),
      properties: ["openFile", "multiSelections"],
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return this.requireSession(webContents).importFiles(
      result.filePaths,
      targetDirectory
    )
  }

  async saveCsvFile(
    webContents: WebContents,
    suggestedName: string,
    bytes: Uint8Array
  ): Promise<boolean> {
    this.requireSession(webContents)
    const parent = BrowserWindow.fromWebContents(webContents) ?? undefined
    const locale = await this.locale()
    const t = (message: string) => translateEidosLite(locale, message)
    const candidate = path
      .basename(suggestedName.replace(/\\/g, "/"))
      .replace(/[\0\r\n]/g, "")
      .trim()
      .slice(0, 200)
    const segment =
      candidate && candidate !== "." && candidate !== ".."
        ? candidate
        : "Eidos File export"
    const fileName = segment.toLowerCase().endsWith(".csv")
      ? segment
      : `${segment}.csv`
    const options: Electron.SaveDialogOptions = {
      title: t("Export Eidos File CSV"),
      buttonLabel: t("Export CSV"),
      defaultPath: path.join(app.getPath("downloads"), fileName),
      filters: [{ name: "CSV", extensions: ["csv"] }],
      properties: ["showOverwriteConfirmation"],
    }
    const result = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return false
    await fs.writeFile(result.filePath, bytes)
    return true
  }

  async closeAll(): Promise<void> {
    this.cancelPathClipboard()
    this.closing = true
    this.encryptedCloneGeneration += 1
    for (const operation of this.encryptedCloneAborts) operation.abort()
    const cloneDrain = Promise.all([
      this.cloneCoordinatorInstance?.cancelEncryptedClones(),
      ...this.encryptedCloneDrains,
    ]).then(
      () => null,
      (error: unknown) => ({ error })
    )
    const opening = await Promise.allSettled([...this.openingSessions])
    for (const result of opening) {
      if (result.status === "fulfilled") {
        this.sessionCloses.close(result.value)
      }
    }
    for (const session of new Set(this.sessionByWebContents.values())) {
      this.sessionCloses.close(session)
    }
    for (const session of this.sharedSessions.values())
      this.sessionCloses.close(session)
    this.sharedSessions.clear()
    this.sessionByWebContents.clear()
    for (const resolve of this.startupResolvers.values()) resolve(null)
    this.startupResolvers.clear()
    this.initialSpaceSnapshots.clear()
    this.windowBySpaceId.clear()
    this.pendingLaunchFilesByWebContents.clear()
    for (const retry of this.launchNotificationRetriesByWebContents.values()) {
      retry.cancel()
    }
    this.launchNotificationRetriesByWebContents.clear()
    await this.sessionCloses.waitForAll()
    const cloneFailure = await cloneDrain
    if (cloneFailure) throw cloneFailure.error
  }

  async prepareTextDraftsForShutdown(): Promise<boolean> {
    const windows = [...this.windowBySpaceId.values()]
    try {
      for (const window of windows) {
        if (
          window.isDestroyed() ||
          !(await this.textDraftClose.prepare(window.webContents))
        ) {
          throw new Error("Draft closure cancelled")
        }
      }
      return true
    } catch {
      for (const candidate of windows) {
        if (!candidate.isDestroyed())
          this.textDraftClose.cancel(candidate.webContents)
      }
      return false
    }
  }

  async chooseTextDraftClose(
    owner: WebContents,
    paths: string[]
  ): Promise<"save" | "discard" | "cancel"> {
    this.requireSession(owner)
    const window = BrowserWindow.fromWebContents(owner)
    if (!window) return "cancel"
    const locale = await this.locale()
    const t = (message: string) => translateEidosLite(locale, message)
    if (!window.isVisible()) this.focusWindow(window)
    const result = await dialog.showMessageBox(window, {
      type: "warning",
      message: t("Save changes before closing?"),
      detail: paths.slice(0, 20).join("\n"),
      buttons: [t("Save all"), t("Discard changes"), t("Cancel")],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    return (["save", "discard", "cancel"] as const)[result.response] ?? "cancel"
  }

  async saveTextDraftCopy(
    owner: WebContents,
    relativePath: string,
    content: string
  ): Promise<boolean> {
    const session = this.requireSession(owner)
    const source = session.resolveUserPath(relativePath)
    const window = BrowserWindow.fromWebContents(owner)
    if (!window) return false
    const extension = path.extname(source)
    const result = await dialog.showSaveDialog(window, {
      title: translateEidosLite(await this.locale(), "Save a copy"),
      defaultPath: `${source.slice(0, source.length - extension.length)}-copy${extension}`,
    })
    if (result.canceled || !result.filePath) return false
    // A copy must never overwrite the original or another existing file.
    const destination = result.filePath
    await session.gate.withMutation(() =>
      writeTextDraftCopy(destination, content)
    )
    return true
  }

  private async bindSpace(
    webContents: WebContents,
    root: string,
    options: { assertAdmission?: () => void; warmFirstFile?: boolean } = {}
  ): Promise<SpaceSnapshot | null> {
    const ownerWindow = BrowserWindow.fromWebContents(webContents)
    if (ownerWindow && this.windowKind.get(ownerWindow) === "properties")
      throw new Error("File properties cannot open a Space")
    if (
      ownerWindow &&
      this.sessionByWebContents.has(webContents.id) &&
      this.background?.busy(ownerWindow)
    ) {
      // A clone must keep its admission and unlock checks on the original owner.
      if (options.assertAdmission)
        throw new Error("Finish Pite tasks before replacing this Space.")
      await this.createSpaceWindow(root)
      return null
    }
    if (this.bindingOwners.has(webContents.id))
      throw new Error("A Space is already opening")
    this.bindingOwners.add(webContents.id)
    try {
      return await this.bindSpaceNow(webContents, root, options)
    } finally {
      this.bindingOwners.delete(webContents.id)
      this.textDraftClose.cancel(webContents)
    }
  }

  private async bindSpaceNow(
    webContents: WebContents,
    root: string,
    {
      assertAdmission,
      warmFirstFile,
    }: { assertAdmission?: () => void; warmFirstFile?: boolean }
  ): Promise<SpaceSnapshot | null> {
    this.initialSpaceSnapshots.delete(webContents.id)
    assertAdmission?.()
    if (this.startupRecoveryError) throw this.startupRecoveryError
    if (this.closing) throw new Error("Eidos Lite is closing")
    const canonical = await canonicalizeSpaceRoot(root, app.getPath("userData"))
    this.assertOpenSpaceLocation(canonical.id, canonical.root)
    assertAdmission?.()
    const existing = this.windowBySpaceId.get(canonical.id)
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore()
      existing.show()
      existing.focus()
      return null
    }
    const window = BrowserWindow.fromWebContents(webContents)
    if (!window) {
      throw new Error("The requesting window no longer exists")
    }
    this.windowBySpaceId.set(canonical.id, window)
    let session: SpaceSession
    const shared = this.sharedSessions.get(canonical.id)
    const opening = shared
      ? Promise.resolve(shared)
      : createSpaceSession(
          canonical,
          app.getPath("userData"),
          {
            graft: this.createGraftClient(),
            requireSparkFeature: (feature) =>
              this.sparkFeatureGuard?.(feature) ??
              Promise.reject(new Error("Spark authorization is unavailable")),
            workerPath: this.runtimeWorkerPath(),
          },
          warmFirstFile
        )
    this.openingSessions.add(opening)
    try {
      session = await opening
    } catch (error) {
      if (this.windowBySpaceId.get(canonical.id) === window) {
        this.windowBySpaceId.delete(canonical.id)
      }
      throw error
    } finally {
      this.openingSessions.delete(opening)
    }
    if (this.closing || window.isDestroyed() || webContents.isDestroyed()) {
      if (this.windowBySpaceId.get(canonical.id) === window) {
        this.windowBySpaceId.delete(canonical.id)
      }
      await this.closeEditorSession(session)
      throw new Error("The requesting window no longer exists")
    }
    let snapshot: SpaceSnapshot
    try {
      if (shared && warmFirstFile) shared.runtimePool.warmForFirstOpen()
      snapshot = await session.snapshot()
      assertAdmission?.()
    } catch (error) {
      this.windowBySpaceId.delete(canonical.id)
      await this.closeEditorSession(session)
      throw error
    }
    const previous = this.sessionByWebContents.get(webContents.id)
    if (previous && !(await this.textDraftClose.prepare(webContents))) {
      this.windowBySpaceId.delete(canonical.id)
      await this.closeEditorSession(session)
      return null
    }
    try {
      assertAdmission?.()
    } catch (error) {
      this.windowBySpaceId.delete(canonical.id)
      await this.closeEditorSession(session)
      throw error
    }
    if (window.isDestroyed() || this.closing) {
      this.windowBySpaceId.delete(canonical.id)
      await this.closeEditorSession(session)
      return null
    }
    if (previous) {
      try {
        if (this.background?.busy(window))
          throw new Error("Finish Pite tasks before replacing this Space.")
        await this.closeEditorSession(previous)
      } catch (error) {
        this.windowBySpaceId.delete(canonical.id)
        await this.closeEditorSession(session)
        throw error
      }
      this.detachSpaceListeners.get(webContents.id)?.()
      this.windowBySpaceId.delete(previous.canonical.id)
      this.clearPendingLaunchFiles(webContents.id)
      this.onSpaceReleased(webContents.id)
      this.pluginSpaceClosed?.(webContents.id)
    }
    this.sessionByWebContents.set(webContents.id, session)
    const notificationSpace = session.canonical
    this.background?.attach(
      window,
      session.canonical.id,
      session.canonical.name,
      async () => {
        if (this.closing || !(await this.getPreferences()).builtInPlugins.agent)
          throw Error("Pite is unavailable")
        await assertSpaceRootIdentity(notificationSpace)
        return this.createSpaceWindow(notificationSpace.root)
      }
    )
    if (this.settingsFileEditorContext?.owner === webContents)
      this.setSettingsFileEditorContext(webContents)
    session.fileHookRunner = (event) =>
      this.fileHookRunner?.(session, event) ?? Promise.resolve(null)
    if (!this.spaceCloseInstalled.has(window)) {
      this.spaceCloseInstalled.add(window)
      let closeApproved = false
      let checkingDrafts = false
      window.on("close", (event) => {
        if (this.closing || closeApproved) return
        event.preventDefault()
        if (this.bindingOwners.has(webContents.id)) return
        if (checkingDrafts) return
        if (this.background?.interceptClose(window)) return
        const wasVisible = window.isVisible()
        const wasBusy = this.background?.busy(window)
        checkingDrafts = true
        void this.textDraftClose.prepare(webContents).then((allowed) => {
          checkingDrafts = false
          if (
            allowed &&
            !window.isDestroyed() &&
            ((!wasVisible && window.isVisible()) ||
              (!wasBusy &&
                this.background?.busy(window) &&
                this.background.interceptClose(window)))
          ) {
            this.textDraftClose.cancel(webContents)
            return
          }
          if (allowed && !window.isDestroyed()) {
            closeApproved = true
            window.close()
          } else {
            this.textDraftClose.cancel(webContents)
          }
        })
      })
      window.once("closed", () => this.textDraftClose.cancel(webContents))
    }
    this.promoteToSpaceWindow(window)
    const unsubscribe = session.onChanged((snapshot) => {
      if (
        !webContents.isDestroyed() &&
        this.sessionByWebContents.get(webContents.id) === session
      ) {
        this.initialSpaceSnapshots.delete(webContents.id)
        webContents.send(IPC_CHANNELS.spaceChanged, snapshot)
      }
    })
    window.setTitle(`${session.canonical.name} — Eidos Lite`)
    const onClosed = () => {
      if (this.sessionByWebContents.get(webContents.id) !== session) return
      this.pluginSpaceClosed?.(webContents.id)
      this.detachSpaceListeners.get(webContents.id)?.()
      this.sessionByWebContents.delete(webContents.id)
      if (this.settingsFileEditorContext?.owner === webContents)
        this.setSettingsFileEditorContext()
      this.clearPendingLaunchFiles(webContents.id)
      if (this.windowBySpaceId.get(session.canonical.id) === window) {
        this.windowBySpaceId.delete(session.canonical.id)
      }
      void this.closeEditorSession(session).catch((error: unknown) => {
        console.error("Failed to close Space session", error)
      })
    }
    window.once("closed", onClosed)
    this.detachSpaceListeners.set(webContents.id, () => {
      unsubscribe()
      window.removeListener("closed", onClosed)
      this.detachSpaceListeners.delete(webContents.id)
    })
    void this.pluginSpaceOpened?.(webContents.id, session.canonical.id).catch(
      (error: unknown) =>
        console.warn("Could not initialize plugin backgrounds", error)
    )
    await this.recentSpaces()
      .record(session.canonical)
      .catch((error) => {
        console.warn("Could not update recent Spaces", error)
      })
    return snapshot
  }

  private recentSpaces(): RecentSpacesStore {
    this.recentSpacesStore ??= new RecentSpacesStore(
      path.join(app.getPath("userData"), "recent-spaces.json")
    )
    return this.recentSpacesStore
  }

  private preferences(): EidosLitePreferencesStore {
    this.preferencesStore ??= new EidosLitePreferencesStore(
      path.join(app.getPath("userData"), "preferences.json")
    )
    return this.preferencesStore
  }

  /** Resolved Settings language, shared with main-process copy and native dialogs. */
  async locale(): Promise<EidosLiteLocale> {
    const preferences = await this.preferences().get()
    return resolveEidosLiteLocale(
      preferences.language,
      getEidosLiteSystemLocale()
    )
  }

  private updateWindowControls(
    window: BrowserWindow,
    appearance: EidosLiteAppearance
  ): void {
    // Native inspector title bars and system date pickers must follow the same
    // preference as the renderer, including an explicit app-only dark theme.
    if (process.platform === "darwin" && nativeTheme.themeSource !== appearance)
      nativeTheme.themeSource = appearance
    if (
      ["properties", "release-notes"].includes(
        this.windowKind.get(window) ?? ""
      )
    )
      return
    applyWindowsTitleBarOverlay(
      window,
      resolveEidosLiteAppearance(appearance, nativeTheme.shouldUseDarkColors)
    )
  }

  private async syncWindowControlsFromPreferences(): Promise<void> {
    if (process.platform !== "win32") return
    const preferences = await this.getPreferences()
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        this.updateWindowControls(window, preferences.appearance)
      }
    }
  }

  private broadcastPreferences(preferences: EidosLitePreferences): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.setZoomFactor(preferences.uiZoom)
        window.webContents.send(IPC_CHANNELS.preferencesChanged, preferences)
        this.updateWindowControls(window, preferences.appearance)
      }
    }
  }

  private async windowForSpaceRoot(
    root: string
  ): Promise<BrowserWindow | null> {
    const canonical = await canonicalizeSpaceRoot(root, app.getPath("userData"))
    this.assertOpenSpaceLocation(canonical.id, canonical.root)
    const existing = this.windowBySpaceId.get(canonical.id)
    if (!existing || existing.isDestroyed()) return null
    this.focusWindow(existing)
    return existing
  }

  private assertOpenSpaceLocation(id: string, root: string): void {
    const session =
      this.sharedSessions.get(id) ??
      [...this.sessionByWebContents.values()].find(
        (entry) => entry.canonical.id === id
      )
    if (session && session.canonical.root !== root)
      throw new Error(
        "This Space folder moved while open. Close its existing window or stop sharing it before reopening its current location."
      )
  }

  private focusWindow(window: BrowserWindow): void {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  private queueLaunchFile(
    webContents: WebContents,
    relativePath: string
  ): void {
    if (webContents.isDestroyed()) return
    const pending =
      this.pendingLaunchFilesByWebContents.get(webContents.id) ?? []
    if (pending.at(-1) !== relativePath) pending.push(relativePath)
    this.pendingLaunchFilesByWebContents.set(webContents.id, pending)
    const retry =
      this.launchNotificationRetriesByWebContents.get(webContents.id) ??
      new LaunchNotificationRetry()
    this.launchNotificationRetriesByWebContents.set(webContents.id, retry)
    retry.notifyUntil(
      () =>
        !webContents.isDestroyed() &&
        Boolean(
          this.pendingLaunchFilesByWebContents.get(webContents.id)?.length
        ),
      () => webContents.send(IPC_CHANNELS.launchFileAvailable)
    )
  }

  private clearPendingLaunchFiles(webContentsId: number): void {
    this.pendingLaunchFilesByWebContents.delete(webContentsId)
    this.launchNotificationRetriesByWebContents.get(webContentsId)?.cancel()
    this.launchNotificationRetriesByWebContents.delete(webContentsId)
  }

  private async chooseRecoveryTarget(
    webContents: WebContents,
    title: string,
    buttonLabel: string,
    defaultName: string
  ): Promise<string | null> {
    const parent = BrowserWindow.fromWebContents(webContents) ?? undefined
    const options: Electron.SaveDialogOptions = {
      title,
      buttonLabel,
      defaultPath: path.join(app.getPath("documents"), defaultName),
      nameFieldLabel: "Space name",
      properties: ["createDirectory", "showOverwriteConfirmation"],
    }
    const result = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    return result.canceled || !result.filePath ? null : result.filePath
  }

  private cloneCoordinator(): SpaceCloneCoordinator {
    this.cloneCoordinatorInstance ??= new SpaceCloneCoordinator({
      stateDirectory: app.getPath("userData"),
      remoteOrigin: this.services.syncRemoteOrigin,
      createGraftClient: () => this.createGraftClient(),
      validateWorktree: async (root) => {
        const entries = flattenSpaceTree(await listSpaceTree(root))
        if (entries.some((entry) => entry.kind === "symlink")) {
          throw new Error("A cloned Space cannot contain symlinks")
        }
        const eidosFiles = entries
          .filter((entry) => entry.kind === "eidos")
          .map((entry) => entry.relativePath)
        if (eidosFiles.length === 0) return
        const runtime = new RuntimePool(root, this.runtimeWorkerPath())
        try {
          await runtime.validatePaths(eidosFiles)
        } finally {
          await runtime.destroy()
        }
      },
    })
    return this.cloneCoordinatorInstance
  }

  private createGraftClient(): GraftClient {
    return new GraftClient({
      syncRemoteOrigin: this.services.syncRemoteOrigin,
      sdkTransport: new GraftUtilityTransport(
        fileURLToPath(new URL("./graft-worker.js", import.meta.url)),
        {
          repositoryKey: (root) => logCorrelationKey(root),
        }
      ),
    })
  }

  private runtimeWorkerPath(): string {
    return fileURLToPath(new URL("./runtime-worker.js", import.meta.url))
  }

  private createWindow(
    showWhenReady = true,
    kind: LiteWindowKind = "space"
  ): BrowserWindow {
    const compact = kind !== "space"
    const bounds =
      kind === "space"
        ? this.resolveSpaceWindowBounds()
        : liteCompactWindowDefaultSize(kind)
    const chrome = liteWindowChromeOptions(process.platform, kind)
    const window = new BrowserWindow({
      ...bounds,
      minWidth: kind === "properties" ? 340 : compact ? 680 : 900,
      minHeight: kind === "properties" ? 120 : compact ? 520 : 600,
      show: false,
      title: "Eidos Lite",
      ...chrome,
      ...(process.platform === "darwin" &&
      kind !== "properties" &&
      kind !== "release-notes"
        ? {
            trafficLightPosition: macosTrafficLightPosition(kind),
            vibrancy: "under-window" as const,
            visualEffectState: "active" as const,
          }
        : {}),
      backgroundColor: process.platform === "darwin" ? "#00000000" : "#f7f7f5",
      webPreferences: {
        preload: fileURLToPath(new URL("./preload.js", import.meta.url)),
        additionalArguments: [
          `${EIDOS_LITE_SYSTEM_LOCALE_ARGUMENT}${getEidosLiteSystemLocale()}`,
        ],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: true,
      },
    })
    this.windowKind.set(window, kind)
    window.on("focus", () => {
      if (["space", "welcome"].includes(this.windowKind.get(window) ?? ""))
        this.lastWorkbenchWindow = window
    })
    const pluginInstallOwner = window.webContents.id
    window.once("closed", () =>
      this.pluginInstallIntents.delete(pluginInstallOwner)
    )
    this.updateWindowControls(window, DEFAULT_EIDOS_LITE_PREFERENCES.appearance)
    installHtmlPreviewGuestGuard(window.webContents)
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    window.webContents.on("will-navigate", (event) => event.preventDefault())
    window.webContents.on("will-frame-navigate", (event) => {
      if (
        !shouldAllowPluginFrameNavigation(
          window.webContents.mainFrame,
          event,
          window.webContents.id,
          this.canLoadPluginFrame
        )
      )
        event.preventDefault()
    })
    window.webContents.on("before-input-event", (event, input) =>
      this.handleWorkspaceShortcutInput(window.webContents, event, input)
    )
    installWindowZoom(window, async () => (await this.getPreferences()).uiZoom)
    window.on("app-command", (_event, command) => {
      if (command === "browser-backward") {
        window.webContents.send(IPC_CHANNELS.navigationCommand, "back")
      } else if (command === "browser-forward") {
        window.webContents.send(IPC_CHANNELS.navigationCommand, "forward")
      }
    })
    this.trackWindowState(window, kind)
    if (showWhenReady)
      window.once("ready-to-show", () => {
        void this.getPreferences().then((preferences) => {
          if (window.isDestroyed()) return
          window.webContents.setZoomFactor(preferences.uiZoom)
          this.updateWindowControls(window, preferences.appearance)
          window.show()
        })
      })
    return window
  }

  private resolveSpaceWindowBounds(
    reference?: LiteWindowBounds
  ): LiteWindowBounds {
    const saved = this.windowState.getSpaceBounds()
    const display = saved
      ? screen.getDisplayMatching(saved)
      : reference
        ? screen.getDisplayMatching(reference)
        : screen.getPrimaryDisplay()
    const workArea = display.workArea
    if (saved) return fitWindowBounds(saved, workArea, SPACE_WINDOW_MINIMUM)
    return centeredWindowBounds(SPACE_WINDOW_SIZE, workArea)
  }

  private promoteToSpaceWindow(window: BrowserWindow): void {
    if (this.windowKind.get(window) === "space") return
    this.windowKind.set(window, "space")
    applyMacosTrafficLightPosition(window, "space")
    window.setMinimumSize(
      SPACE_WINDOW_MINIMUM.width,
      SPACE_WINDOW_MINIMUM.height
    )
    if (!window.isMaximized() && !window.isFullScreen()) {
      window.setBounds(this.resolveSpaceWindowBounds(window.getBounds()), true)
    }
  }

  private trackWindowState(window: BrowserWindow, kind: LiteWindowKind): void {
    this.windowKind.set(window, kind)
    let saveTimer: ReturnType<typeof setTimeout> | null = null
    const save = () => {
      if (this.windowKind.get(window) !== "space" || window.isDestroyed())
        return
      if (window.isMinimized() || window.isMaximized() || window.isFullScreen())
        return
      this.windowState.saveSpaceBounds(window.getNormalBounds())
    }
    const scheduleSave = () => {
      if (this.windowKind.get(window) !== "space") return
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => {
        saveTimer = null
        save()
      }, 250)
    }
    window.on("move", scheduleSave)
    window.on("resize", scheduleSave)
    window.once("close", () => {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      save()
    })
  }

  private async loadRenderer(
    window: BrowserWindow,
    route?: string
  ): Promise<void> {
    const appearance =
      route === "/opening"
        ? await this.getPreferences().then(
            (value) => value.appearance,
            () => "system"
          )
        : undefined
    if (window.isDestroyed()) return
    const document =
      route === "/file-properties" ? "file-properties.html" : "index.html"
    const developmentUrl = process.env.VITE_DEV_SERVER_URL
    if (developmentUrl) {
      const url = new URL(developmentUrl)
      if (document !== "index.html") url.pathname = `/${document}`
      if (route) url.hash = route
      if (appearance) url.searchParams.set("appearance", appearance)
      return window.loadURL(url.toString()).then(() => {
        if (window.isDestroyed()) return
        console.info("[lite:dev] Renderer loaded:", window.webContents.getURL())
      })
    }
    return window.loadFile(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        `../dist/${document}`
      ),
      route
        ? { hash: route, ...(appearance ? { query: { appearance } } : {}) }
        : undefined
    )
  }
}
