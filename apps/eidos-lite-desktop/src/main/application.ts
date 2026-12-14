import fs from "node:fs"
import path from "node:path"
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  webContents,
} from "electron"

import {
  EIDOS_SPACE_DOCUMENT_SCHEME,
  EIDOS_SPACE_MEDIA_SCHEME,
  IPC_CHANNELS,
} from "../shared/contracts"
import {
  resolveEidosLiteServiceEnvironment,
  developmentAccountEnvironment,
  runtimeEnvironmentOverride,
} from "../shared/service-environment"
import { resolveEidosLiteLocale } from "../shared/i18n"
import { getEidosLiteSystemLocale } from "./system-locale"
import { eidosLiteUpdatesEnabledInBuild } from "../shared/update-environment"
import { installElectronLogging } from "./electron-logging"
import { eidosLiteApplicationMenuTemplate } from "./application-menu"
import { registerIpc } from "./ipc"
import { serveMediaPreview } from "./space/media-file-preview"
import { launchFilePathsFromArguments } from "./launch-intent"
import {
  pluginInstallIdsFromArguments,
  registerWindowsPluginInstallProtocol,
} from "./plugin-install-link"
import { initializeEidosLiteLogger } from "./logging"
import { createSyncControlPlane } from "./sync/create-sync-control-plane"
import {
  encryptedStagingSmokeRequest,
  prepareEncryptedStagingSmokeProfile,
} from "./sync/encrypted-staging-smoke-policy"
import { PACKAGED_SYNC_FAILURE_SEQUENCE } from "./sync/sync-failure"
import { EidosLiteUpdater, type EidosLiteAutoUpdater } from "./updater"
import { WindowController } from "./window-controller"
import { AgentBackground } from "./agent/agent-background"
import { labelActivity } from "./agent/activity-stream"

const mainModuleStartedAtMs = Date.now()

protocol.registerSchemesAsPrivileged([
  { scheme: "eidos-plugin", privileges: { standard: true, secure: true } },
  {
    scheme: EIDOS_SPACE_MEDIA_SCHEME,
    privileges: {
      // Chromium needs a standard origin to reuse media byte-range requests
      // (including MP4 metadata stored at the end of the file).
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
  {
    scheme: EIDOS_SPACE_DOCUMENT_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
    },
  },
])
const bootstrapState = (
  globalThis as typeof globalThis & {
    __eidosLiteBootstrapState?: {
      startedAtMs: number
      pendingOpenFiles: string[]
      pendingOpenUrls: string[]
      handleOpenFile: (event: Electron.Event, filePath: string) => void
      handleOpenUrl: (event: Electron.Event, url: string) => void
    }
  }
).__eidosLiteBootstrapState
const bootstrapStartedAtMs =
  bootstrapState?.startedAtMs ?? mainModuleStartedAtMs

app.setName("Eidos Lite")

const services = developmentAccountEnvironment(
  resolveEidosLiteServiceEnvironment(
    runtimeEnvironmentOverride(
      app.isPackaged,
      process.env.EIDOS_LITE_ENVIRONMENT
    )
  ),
  app.isPackaged,
  process.env.EIDOS_LITE_ACCOUNT_ORIGIN
)
declare const __EIDOS_LITE_GRAFT_SOURCE_SNAPSHOT__: boolean | undefined

// Keep plugin development and verification separate from everyday user data.
const developmentUserData = process.env.EIDOS_LITE_DEV_USER_DATA
if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL && developmentUserData) {
  if (!path.isAbsolute(developmentUserData))
    throw new Error("EIDOS_LITE_DEV_USER_DATA must be an absolute path")
  fs.mkdirSync(developmentUserData, { recursive: true })
  app.setPath("userData", developmentUserData)
}

const smokeSpace = process.env.EIDOS_LITE_SMOKE_SPACE
const smokeResult = process.env.EIDOS_LITE_SMOKE_RESULT
const encryptedSmokeResult = encryptedStagingSmokeRequest({
  packaged: app.isPackaged,
  environment: services.name,
  sourceSnapshot:
    typeof __EIDOS_LITE_GRAFT_SOURCE_SNAPSHOT__ === "boolean" &&
    __EIDOS_LITE_GRAFT_SOURCE_SNAPSHOT__,
  variables: process.env,
})
if (encryptedSmokeResult) {
  const directory = prepareEncryptedStagingSmokeProfile(
    encryptedSmokeResult,
    app.getPath("userData"),
    process.env
  )
  app.setPath("userData", directory)
}
const isPackagedSmoke = Boolean(
  smokeSpace || smokeResult || encryptedSmokeResult
)
const smokeLaunchedAtMs = Number(process.env.EIDOS_LITE_SMOKE_LAUNCHED_AT_MS)
let smokeUserData: string | null = null
if (smokeResult) {
  smokeUserData = path.join(path.dirname(smokeResult), "user-data")
  fs.mkdirSync(smokeUserData, { recursive: true })
  app.setPath("userData", smokeUserData)
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  console.info("Eidos Lite launch forwarded to the running instance")
  if (isPackagedSmoke) {
    console.error(
      "Packaged smoke could not acquire the Eidos Lite single-instance lock"
    )
  }
  process.exit(isPackagedSmoke ? 2 : 0)
}

if (encryptedSmokeResult) {
  app.setAppLogsPath(path.join(app.getPath("userData"), "logs"))
} else if (smokeUserData) {
  app.setAppLogsPath(path.join(smokeUserData, "logs"))
} else {
  app.setAppLogsPath()
}
const logger = initializeEidosLiteLogger(app.getPath("logs"))
const stopLogging = installElectronLogging(app, logger)
logger.info("app.started", {
  appVersion: app.getVersion(),
  packaged: app.isPackaged,
  environment: services.name,
  platform: process.platform,
  arch: process.arch,
  electronVersion: process.versions.electron,
})
const controller = new WindowController(services)
const background = new AgentBackground(() => controller.showSettingsWindow())
controller.background = background
ipcMain.on(IPC_CHANNELS.piSessionReady, (event, space) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (win && !shutdownStarted && event.senderFrame === event.sender.mainFrame)
    background.sessionListenerReady(win, space)
})
ipcMain.on(IPC_CHANNELS.piActivity, (event, space, channel, activity) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (win && !shutdownStarted && event.senderFrame === event.sender.mainFrame) {
    background.report(win, space, channel, activity)
    if (
      typeof space === "string" &&
      Number.isSafeInteger(channel) &&
      typeof activity?.session === "string" &&
      typeof activity.title === "string" &&
      typeof activity.selected === "boolean"
    )
      labelActivity(
        event.sender.id,
        space,
        channel,
        activity.session,
        activity.title,
        activity.selected
      )
  }
})
app.on("browser-window-created", (_event, window) => {
  const context = () => ({
    windowId: window.id,
    elapsedMs: Date.now() - bootstrapStartedAtMs,
  })
  logger.info("window.created", context())
  window.once("show", () => logger.info("window.shown", context()))
  window.once("ready-to-show", () =>
    logger.info("window.ready-to-show", context())
  )
})
let shutdownStarted = false
let shutdownPromise: Promise<void> | null = null
let closeIpc = (): Promise<void> => Promise.resolve()
let openPluginPackage: (filePath: string) => Promise<boolean>
const pendingLaunchFiles = launchFilePathsFromArguments(
  process.argv,
  process.cwd()
)
const pendingPluginInstallIds = pluginInstallIdsFromArguments([
  ...process.argv,
  ...(bootstrapState?.pendingOpenUrls ?? []),
])
let launchRoutingReady = false
let launchRoutingInFlight: Promise<void> | null = null
let pluginInstallRoutingInFlight: Promise<void> | null = null

function prepareForShutdown(reason: "quit" | "update-install"): Promise<void> {
  if (shutdownPromise) return shutdownPromise
  shutdownStarted = true
  background.dispose()
  logger.info("app.shutdown.started", { reason })
  launchRoutingReady = false
  pendingLaunchFiles.length = 0
  pendingPluginInstallIds.length = 0
  shutdownPromise = closeIpc()
    .then(() => launchRoutingInFlight)
    .then(() => controller.closeAll())
  return shutdownPromise
}

function failShutdown(error: unknown): void {
  logger.error("app.shutdown.failed", undefined, error)
  console.error("Failed to close Eidos Lite runtimes", error)
  app.exit(1)
}

const updater = new EidosLiteUpdater({
  currentVersion: app.getVersion(),
  platform: process.platform,
  architecture: process.arch,
  packaged: app.isPackaged,
  production: services.name === "production",
  updatesEnabled: eidosLiteUpdatesEnabledInBuild(),
  loadAutoUpdater: async () => {
    const { autoUpdater } = await import("electron-updater")
    return autoUpdater as unknown as EidosLiteAutoUpdater
  },
  // electron-updater closes windows before Electron emits before-quit. Drain
  // runtimes and mark the controller as closing first so a Space close cannot
  // recreate Welcome and cancel the install lifecycle.
  prepareToInstall: async () => {
    if (!background.confirmQuit())
      throw new Error("Update cancelled: Agent tasks are running")
    if (!(await controller.prepareTextDraftsForShutdown())) {
      throw new Error("Update cancelled: text drafts were not closed")
    }
    await prepareForShutdown("update-install").catch((error) => {
      failShutdown(error)
      throw error
    })
  },
  broadcast: (status) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(IPC_CHANNELS.updateChanged, status)
      }
    }
  },
  logger,
})

function enqueueLaunchFiles(paths: readonly string[]): void {
  if (shutdownStarted) return
  for (const filePath of paths) {
    if (!pendingLaunchFiles.includes(filePath))
      pendingLaunchFiles.push(filePath)
  }
  if (launchRoutingReady) void drainLaunchFiles()
}

function enqueuePluginInstallUrls(urls: readonly string[]): void {
  if (shutdownStarted) return
  for (const id of pluginInstallIdsFromArguments(urls)) {
    if (!pendingPluginInstallIds.includes(id)) pendingPluginInstallIds.push(id)
  }
  if (launchRoutingReady) void drainPluginInstalls()
}

function drainPluginInstalls(): Promise<void> {
  if (!launchRoutingReady || shutdownStarted) return Promise.resolve()
  if (pluginInstallRoutingInFlight) return pluginInstallRoutingInFlight
  const work = (async () => {
    let id = pendingPluginInstallIds.shift()
    while (id && !shutdownStarted) {
      try {
        await controller.showPluginInstall(id)
      } catch (cause) {
        logger.error("plugins.install-route.failed", undefined, cause)
        dialog.showErrorBox(
          "Could not open plugin",
          cause instanceof Error ? cause.message : String(cause)
        )
      }
      id = pendingPluginInstallIds.shift()
    }
  })()
  pluginInstallRoutingInFlight = work.finally(() => {
    pluginInstallRoutingInFlight = null
    if (pendingPluginInstallIds.length) void drainPluginInstalls()
  })
  return pluginInstallRoutingInFlight
}

function drainLaunchFiles(): Promise<void> {
  if (!launchRoutingReady) return Promise.resolve()
  if (launchRoutingInFlight) return launchRoutingInFlight
  const work = (async () => {
    let filePath = pendingLaunchFiles.shift()
    while (filePath) {
      try {
        if (path.extname(filePath).toLowerCase() === ".eidos-plugin") {
          await openPluginPackage(filePath)
        } else {
          await controller.openEidosFilePath(filePath)
        }
      } catch (error) {
        console.error("Could not open launched file", error)
        dialog.showErrorBox(
          path.extname(filePath).toLowerCase() === ".eidos-plugin"
            ? "Could not install plugin"
            : "Could not open Eidos File",
          error instanceof Error ? error.message : String(error)
        )
        if (BrowserWindow.getAllWindows().length === 0) {
          controller.createWelcomeWindow()
        }
      }
      filePath = pendingLaunchFiles.shift()
    }
  })()
  launchRoutingInFlight = work.finally(() => {
    launchRoutingInFlight = null
    if (pendingLaunchFiles.length > 0) void drainLaunchFiles()
  })
  return launchRoutingInFlight
}

app.on("second-instance", (_event, commandLine, workingDirectory) => {
  logger.info("app.second-instance", {
    elapsedMs: Date.now() - bootstrapStartedAtMs,
    windowCount: BrowserWindow.getAllWindows().length,
    launchRoutingReady,
  })
  const pluginIds = pluginInstallIdsFromArguments(commandLine)
  if (pluginIds.length > 0) enqueuePluginInstallUrls(commandLine)
  const paths = launchFilePathsFromArguments(commandLine, workingDirectory)
  if (paths.length > 0) {
    enqueueLaunchFiles(paths)
  } else if (
    pluginIds.length === 0 &&
    !controller.focusAnyWindow() &&
    launchRoutingReady
  ) {
    void controller.openDefaultWindow()
  }
})

if (bootstrapState) {
  app.removeListener("open-file", bootstrapState.handleOpenFile)
  app.removeListener("open-url", bootstrapState.handleOpenUrl)
  enqueueLaunchFiles(bootstrapState.pendingOpenFiles)
}
app.on("open-file", (event, filePath) => {
  event.preventDefault()
  enqueueLaunchFiles([filePath])
})
app.on("open-url", (event, url) => {
  event.preventDefault()
  enqueuePluginInstallUrls([url])
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})

app.on("activate", () => {
  if (
    launchRoutingReady &&
    !shutdownStarted &&
    !BrowserWindow.getAllWindows().some((win) => win.isVisible()) &&
    background.restore()
  )
    return
  if (
    launchRoutingReady &&
    !shutdownStarted &&
    app.isReady() &&
    BrowserWindow.getAllWindows().length === 0 &&
    pendingLaunchFiles.length === 0 &&
    pendingPluginInstallIds.length === 0 &&
    !launchRoutingInFlight
  ) {
    void controller.openDefaultWindow()
  }
})

let checkingQuit = false
app.on("before-quit", (event) => {
  if (shutdownStarted) return
  event.preventDefault()
  if (checkingQuit || !background.confirmQuit()) return
  checkingQuit = true
  void controller
    .prepareTextDraftsForShutdown()
    .then(async (allowed) => {
      if (!allowed) {
        checkingQuit = false
        return
      }
      await prepareForShutdown("quit")
      app.quit()
    })
    .catch(failShutdown)
})

async function installApplicationMenu(): Promise<void> {
  const preferences = await controller.getPreferences()
  const locale = resolveEidosLiteLocale(
    preferences.language,
    getEidosLiteSystemLocale()
  )
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      eidosLiteApplicationMenuTemplate(
        process.platform,
        app.getName(),
        {
          openSettings: () => controller.showSettingsWindow(),
          clipboardCommand: (command) => {
            const focused = webContents.getFocusedWebContents()
            const window = BrowserWindow.getFocusedWindow()
            if (!focused) return
            if (window?.webContents === focused)
              focused.send(IPC_CHANNELS.clipboardCommand, command)
            else focused[command]()
          },
          openDocumentation: () => {
            void controller
              .openSettingsDestination("documentation")
              .catch((error) =>
                logger.warn("settings.destination.failed", {
                  destination: "documentation",
                  error: error instanceof Error ? error.message : String(error),
                })
              )
          },
          openWebsite: () => {
            void controller.openSettingsDestination("website").catch((error) =>
              logger.warn("settings.destination.failed", {
                destination: "website",
                error: error instanceof Error ? error.message : String(error),
              })
            )
          },
        },
        locale
      )
    )
  )
}

void app.whenReady().then(async () => {
  if (encryptedSmokeResult) {
    try {
      if (
        services.name !== "staging" ||
        (!process.env.EIDOS_LITE_STAGING_TOKEN_FILE &&
          !process.env.EIDOS_LITE_STAGING_ACCOUNT_STATE)
      )
        throw new Error(
          "Staging smoke requires staging and an owner-only token file"
        )
      const {
        runEncryptedStagingSmoke,
        runRememberedStagingRestore,
        prepareStagingUiProfiles,
      } = await import("./sync/encrypted-staging-smoke")
      const enrollment = process.env.EIDOS_LITE_STAGING_REMEMBER_ENROLLMENT
      if (process.env.EIDOS_LITE_STAGING_UI_PROFILES === "1")
        await prepareStagingUiProfiles(
          encryptedSmokeResult,
          process.env.EIDOS_LITE_STAGING_ACCOUNT_STATE!
        )
      else if (enrollment)
        await runRememberedStagingRestore(
          encryptedSmokeResult,
          enrollment,
          process.env.EIDOS_LITE_STAGING_TOKEN_FILE,
          process.env.EIDOS_LITE_STAGING_ACCOUNT_STATE
        )
      else
        await runEncryptedStagingSmoke(
          encryptedSmokeResult,
          process.env.EIDOS_LITE_STAGING_TOKEN_FILE,
          process.env.EIDOS_LITE_STAGING_ACCOUNT_STATE
        )
      app.exit(0)
    } catch (error) {
      fs.writeFileSync(
        encryptedSmokeResult,
        JSON.stringify({
          status: "failed",
          message:
            error instanceof Error
              ? error.message
              : "Staging validation failed",
        }),
        { mode: 0o600 }
      )
      app.exit(1)
    }
    return
  }
  const appReadyAtMs = Date.now()
  // Workers inherit the backend at launch. Keep it fixed until the next app start.
  process.env.EIDOS_LITE_RUNTIME_BACKEND ??=
    (await controller.getPreferences()).runtimeBackend ?? "rust"
  logger.info("app.ready", {
    startupMs: Math.max(0, appReadyAtMs - bootstrapStartedAtMs),
  })
  protocol.handle(EIDOS_SPACE_MEDIA_SCHEME, (request) =>
    serveMediaPreview(request.url, request.headers)
  )
  const syncControl = createSyncControlPlane(services)
  if (isPackagedSmoke) {
    if (!smokeSpace || !smokeResult) {
      throw new Error(
        "Packaged smoke requires EIDOS_LITE_SMOKE_SPACE and EIDOS_LITE_SMOKE_RESULT"
      )
    }
    try {
      await controller.recoverCloneOperations()
      const registeredIpc = registerIpc(
        controller,
        services,
        syncControl,
        updater,
        { syncFailuresForTesting: PACKAGED_SYNC_FAILURE_SEQUENCE }
      )
      closeIpc = registeredIpc.close
      const ipcReadyAtMs = Date.now()
      if (!Number.isFinite(smokeLaunchedAtMs) || smokeLaunchedAtMs <= 0) {
        throw new Error("Packaged smoke requires its process launch timestamp")
      }
      const { runPackagedStartupSmoke } =
        await import("./packaged-startup-smoke")
      const startup = await runPackagedStartupSmoke(controller, {
        launchedAtMs: smokeLaunchedAtMs,
        bootstrapStartedAtMs,
        mainModuleStartedAtMs,
        appReadyAtMs,
        ipcReadyAtMs,
      })
      // Keep smoke-only package/toolchain verification outside the user startup
      // measurement. The production path does not compile or install a fixture.
      await registeredIpc.verifyPluginPackageForSmoke()
      const { runPackagedSmoke } = await import("./packaged-smoke")
      await runPackagedSmoke(controller, smokeSpace, smokeResult, startup)
      logger.info("app.packaged-smoke.completed")
      app.exit(0)
    } catch (error) {
      logger.error("app.packaged-smoke.failed", undefined, error)
      console.error(error)
      app.exit(1)
    }
    return
  }
  const pluginInstallProtocolRegistered =
    registerWindowsPluginInstallProtocol(app)
  if (pluginInstallProtocolRegistered === false) {
    logger.warn("plugins.install-protocol.registration-failed")
  }
  // Register the bridge before loading the single startup document. Its
  // initial Space request waits on the controller's startup promise.
  const configureBackground = (
    prefs: Awaited<ReturnType<typeof controller.getPreferences>>
  ) =>
    background.configure(
      prefs,
      resolveEidosLiteLocale(prefs.language, getEidosLiteSystemLocale())
    )
  configureBackground(await controller.getPreferences())
  controller.onPreferencesChanged(configureBackground)
  const registeredIpc = registerIpc(controller, services, syncControl, updater)
  closeIpc = registeredIpc.close
  openPluginPackage = registeredIpc.openPluginPackage
  const startupWindow =
    pendingLaunchFiles.length === 0 && pendingPluginInstallIds.length === 0
      ? await controller.createStartupWindow()
      : undefined
  try {
    await controller.recoverCloneOperations()
  } catch (error) {
    const recoveryWindow =
      startupWindow ?? (await controller.createStartupWindow())
    controller.failStartup(recoveryWindow, error)
    logger.error("app.recovery.failed", undefined, error)
    return
  }
  if (shutdownStarted) return
  await installApplicationMenu()
  void controller
    .initializeFileClipboardExports()
    .catch(() => logger.warn("clipboard.cache.cleanup.failed"))
  controller.onPreferencesChanged(() => void installApplicationMenu())
  launchRoutingReady = true
  if (startupWindow) await controller.openDefaultWindow(startupWindow)
  if (shutdownStarted) return
  if (pendingLaunchFiles.length > 0) {
    await drainLaunchFiles()
  } else if (!startupWindow && pendingPluginInstallIds.length === 0) {
    await controller.openDefaultWindow()
  }
  await drainPluginInstalls()
  void registeredIpc.restoreDeviceSync().catch((error: unknown) => {
    logger.error("app.device-sync.restore-failed", undefined, error)
  })
  const preferences = await controller.getPreferences()
  setTimeout(() => {
    void updater.start(preferences.automaticUpdates)
  }, 0)
})

app.once("quit", () => {
  logger.info("app.shutdown.completed")
  stopLogging()
})
