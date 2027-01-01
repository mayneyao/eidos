import { pluginModels } from "../agent/plugin-ai"
import type { AsrService } from "../agent/asr/asr-service"
import { compileDraft } from "../agent/plugins/agent-plugin"
import { IPC_CHANNELS as LITE_CHANNELS } from "../../shared/contracts"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { assertPluginCompatibility } from "@eidos.space/plugin-runtime/compatibility"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import { watch, type FSWatcher } from "chokidar"
import { SANDBOX_CSP } from "@eidos.space/plugin-runtime/sandbox"
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  safeStorage,
  session,
  type IpcMainInvokeEvent,
  type MessageBoxOptions,
  type Session,
} from "electron"
import {
  decodePackage,
  encodePackage,
  packageHash,
} from "@eidos.space/plugin-runtime/package"
import { PluginError, parseChange } from "@eidos.space/plugin-runtime/rpc"
import {
  PLUGIN_CHANNELS,
  canAssociateEditor,
  type PluginPackagePreview,
} from "../../shared/plugins"
import { PluginInstallQueue } from "./plugin-install-queue"
import { downloadGitHubPlugin } from "./github-plugin-download"
import { parseGitHubPluginLink } from "../../shared/github-plugin-link"
import { isPublishableFileView } from "../../shared/publish-file-view"
import type { WindowController } from "../window-controller"
import { PluginStore, reviewFileEditorDefaults } from "./plugin-store"
import { AgentContributions } from "../agent/plugins/agent-contributions"
import { PluginDecoder } from "./plugin-decoder"
import { PluginBackgroundHost } from "./plugin-background"
import { PluginSidecarHost } from "./plugin-sidecar"
import {
  approveBackgroundExecution,
  approveNativeExecution,
  declaresBrowserMicrophone,
  executionReview,
  grantReviewedExecution,
} from "./plugin-execution-consent"
import { installPluginSessionPermissions } from "./plugin-permissions"
import { PluginBluetoothPicker } from "./plugin-bluetooth"
import { PluginFileHooks } from "./plugin-file-hooks"
import { PluginService } from "./plugin-service"
import { exportPluginFile } from "./plugin-export"
import type { ExplorerState } from "@eidos.space/plugin-sdk"
import { normalizeMutableRelativePath } from "../space/space-paths"
import { PluginConnections } from "./plugin-connections"
import { PluginRegistry } from "./plugin-registry"
import {
  localizedPluginReadme,
  localizePluginManifest,
  pluginLanguageData,
} from "@eidos.space/plugin-runtime/i18n"
import { resolveEidosLiteLocale, translateEidosLite } from "../../shared/i18n"
import { getEidosLiteSystemLocale } from "../system-locale"
import {
  ensureOwnerOnlyDirectory,
  migrateLegacyPluginsDirectory,
  desktopHome,
} from "../eidos-home"

export const PLUGIN_CSP = SANDBOX_CSP

async function compilePluginSource(source: string) {
  const { compilePlugin } = await import("@eidos.space/plugin-runtime/compiler")
  return compilePlugin(source)
}

export function registerPluginIpc(
  controller: WindowController,
  home = desktopHome(app),
  asrService?: AsrService,
  permissionSession?: Pick<
    Session,
    "setPermissionCheckHandler" | "setPermissionRequestHandler"
  >
): {
  publishPackage(hash: string, viewId: string): Promise<Uint8Array>
  close(): void
  verifyPackagedSmoke(): Promise<void>
  openPackage(filePath: string): Promise<boolean>
  agent: AgentContributions
} {
  if (home.legacyPlugins) {
    try {
      const migration = migrateLegacyPluginsDirectory(
        fsSync,
        home.legacyPlugins,
        home.plugins
      )
      if (migration === "migrated")
        console.log(`eidos plugins migrated to ${home.plugins}`)
    } catch (error) {
      console.error(
        "eidos plugin migration failed; keeping the existing store",
        error
      )
    }
  }
  // Isolated dev/smoke profiles own their Electron directory already; only the
  // real Eidos home needs an owner-only permission guarantee.
  if (home.source !== "profile") ensureOwnerOnlyDirectory(fsSync, home.home)
  const decoder = new PluginDecoder()
  const store = new PluginStore(home.plugins, (bytes) => decoder.decode(bytes))
  const preparedPackages = new Map<
    string,
    {
      owner: number
      bytes: Uint8Array
      preview: PluginPackagePreview
      spaceId?: string
    }
  >()
  const githubPreviews = new Map<number, AbortController>()
  const installs = new PluginInstallQueue(() => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.webContents.isDestroyed())
        window.webContents.send(
          PLUGIN_CHANNELS.installTasksChanged,
          installs.snapshot(currentSpace({ sender: window.webContents }))
        )
  })
  const fileHooks = new PluginFileHooks(store)
  controller.fileHookRunner = (session, event) =>
    fileHooks.run(session.canonical.id, event)
  const registry = new PluginRegistry(store.directory)
  const connections = new PluginConnections(
    path.join(store.directory, "credentials"),
    {
      available: () =>
        safeStorage.isEncryptionAvailable() &&
        safeStorage.getSelectedStorageBackend?.() !== "basic_text",
      encrypt: (value) => safeStorage.encryptString(value),
      decrypt: (value) => safeStorage.decryptString(value),
    }
  )
  const connectionRequests = new Map<string, Set<AbortController>>()
  const sandboxBinary = path.join(
    app.isPackaged ? process.resourcesPath : app.getAppPath(),
    app.isPackaged ? "plugin-sandbox" : "resources/plugin-sandbox",
    process.platform === "win32" ? "plugin-sandbox.exe" : "plugin-sandbox"
  )
  const loopbackOrigin = !app.isPackaged
    ? process.env.EIDOS_LITE_DEV_BACKGROUND_ORIGIN
    : undefined
  const bluetoothPicker = new PluginBluetoothPicker((owner, state) => {
    const target = BrowserWindow.getAllWindows().find(
      (w) => w.webContents.id === owner
    )
    if (target && !target.webContents.isDestroyed())
      target.webContents.send(PLUGIN_CHANNELS.bluetoothPicker, state)
  })
  const backgrounds = new PluginBackgroundHost(
    sandboxBinary,
    async (binding, signal) =>
      approveBackgroundExecution(store, binding, signal, async () => {
        const window = BrowserWindow.getAllWindows().find(
          (w) => w.webContents.id === binding.owner
        )
        if (!window || window.isDestroyed()) return false
        const result = await dialog.showMessageBox(window, {
          signal,
          type: "question",
          title: binding.manifest.background?.autoStart
            ? "Allow automatic background startup"
            : "Start plugin background",
          message: `Allow ${binding.manifest.name} to run in the background?${binding.manifest.background?.fileHistory ? "\nIt can observe file paths and opening times in this window and Space." : ""}${binding.manifest.storage ? "\nIt can read and write its device-local private storage." : ""}`,
          detail: `${binding.manifest.background?.autoStart ? "Approval also allows automatic startup whenever this Space opens.\n\n" : ""}Approval is remembered for this Space and plugin revision until disabled or uninstalled. It continues running after its View closes, until stopped, disabled, updated, or this Space closes.\n\nNetwork origins: ${binding.manifest.background?.networkOrigins?.join(", ") || (binding.manifest.background?.network && binding.manifest.background.networkOrigins === undefined ? "All public HTTPS/WSS services" : "None")}\n${loopbackOrigin && binding.manifest.background?.networkOrigins?.includes(loopbackOrigin) ? `Development host grants local WebSocket access to ${loopbackOrigin}.` : "Private networks are not granted."} Bluetooth is not granted.\n\nPlugin: ${binding.manifest.id}`,
          buttons: ["Cancel", "Allow"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })
        return result.response === 1
      }),
    {
      loopbackOrigin,
      chooseDevice: (binding, signal) =>
        bluetoothPicker.choose(binding, signal, sandboxBinary),
    }
  )
  const sidecars = new PluginSidecarHost(async (binding, executable, signal) =>
    approveNativeExecution(store, binding, executable, signal, async () => {
      const window = BrowserWindow.getAllWindows().find(
        (candidate) => candidate.webContents.id === binding.owner
      )
      if (!window || window.isDestroyed()) return false
      const result = await dialog.showMessageBox(window, {
        signal,
        type: "question",
        title: "Start native plugin process",
        message: `Allow ${binding.manifest.name} to start ${binding.manifest.sidecar!.command}?`,
        detail: `This is a native program with your operating system permissions. The plugin's JavaScript sandbox and file/network declarations do not restrict it.\n\nExecutable: ${executable}\nArguments: ${JSON.stringify(binding.manifest.sidecar!.args ?? [])}\nWorking folder: ${binding.cwd}\n\nApproval is remembered for this Space, plugin revision and program identity. Disabling or uninstalling revokes it; a changed program requires renewed approval. It stays running when its View closes. Stopping it, disabling or updating this plugin, or closing the Space ends the process. No program is installed or downloaded.`,
        buttons: ["Cancel", "Allow"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      return result.response === 1
    })
  )
  const agentTools = new AgentContributions(
    store,
    sandboxBinary,
    async (name, grant, create) => {
      const answer = await dialog.showMessageBox({
        type: "question",
        buttons: ["Cancel", "Allow"],
        cancelId: 0,
        defaultId: 0,
        message:
          name + " · " + (create ? "Create " : "Connect ") + grant.path + "?",
        detail: [
          "Allow the plugin page and agent tools to read and edit this database in this Space. Tool results may be sent to your model.",
          grant.context
            ? "Share each new prompt with this plugin and include retrieved data in model requests."
            : "",
          grant.completed
            ? "Allow the plugin to process completed user and assistant text and store data in this file."
            : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      })
      return answer.response === 1
    }
  )
  const service = new PluginService(
    store,
    (owner, ticket) => {
      const target = BrowserWindow.getAllWindows().find(
        (window) => window.webContents.id === owner
      )
      if (target && !target.webContents.isDestroyed())
        target.webContents.send(PLUGIN_CHANNELS.event, {
          ticket,
          event: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            observation: "host.closed",
            value: null,
          },
        })
    },
    exportPluginFile,
    backgrounds,
    (owner, space) => {
      const window = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.id === owner
      )
      return (
        !!window &&
        !window.webContents.isDestroyed() &&
        controller.sessionFor(window.webContents)?.canonical.id === space
      )
    },
    sidecars,
    agentTools,
    pluginModels(
      home,
      async () => (await controller.getPreferences()).builtInPlugins.agent
    ),
    async (owner, plugin, detail) => {
      const window = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.id === owner
      )
      if (
        !window ||
        window.isDestroyed() ||
        !(await controller.getPreferences()).builtInPlugins.agent
      )
        return false
      let name = plugin
      try {
        const installed = await store.installed(plugin)
        if (installed)
          name = (await store.read(installed.hash)).manifest.name || plugin
      } catch {
        // The package is verified again by the plugin service before access.
      }
      const { response } = await dialog.showMessageBox(window, {
        type: "question",
        message: "Allow this reference image request from " + name + "?",
        detail,
        buttons: ["Cancel", "Allow once"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      return response === 1
    },
    asrService,
    async () =>
      (await controller.getPreferences()).experimentalTranslation === true
  )
  const owners = new Set<number>()
  const updatePluginLocale = (preferences: {
    language: Parameters<typeof resolveEidosLiteLocale>[0]
  }) => {
    const locale = resolveEidosLiteLocale(
      preferences.language,
      getEidosLiteSystemLocale()
    )
    service.locale = locale === "zh" ? "zh-CN" : locale
    catalogChanged()
  }
  void controller
    .getPreferences()
    .then(updatePluginLocale)
    .catch(() => {})
  const stopLocale = controller.onPreferencesChanged(updatePluginLocale)
  const watchers = new Map<string, FSWatcher>()
  const pendingReloads = new Map<
    string,
    {
      pluginId: string
      owners: Set<number>
      timer: ReturnType<typeof setTimeout>
    }
  >()
  const targetSession = permissionSession ?? session?.defaultSession
  const uninstallPermissions = targetSession
    ? installPluginSessionPermissions({
        session: targetSession,
        controller,
        authorizeMicrophoneAccess: (owner, requestingUrl, activeSpaceId) =>
          service.authorizeMicrophoneAccess(
            owner,
            requestingUrl,
            activeSpaceId
          ),
        isMicrophoneRemembered: (auth) =>
          store.microphoneApproved(auth.pluginId, auth.spaceId, auth.hash),
        rememberMicrophone: (auth) =>
          store.approveMicrophone(auth.pluginId, auth.spaceId, auth.hash),
      })
    : () => {}
  controller.canLoadPluginFrame = (owner, url) =>
    service.ownsResourceUrl(owner, url)
  protocol.handle("eidos-plugin", (request) => {
    if (request.url === "eidos-plugin://file-hooks/index.html")
      return new Response("<!doctype html><html><body></body></html>", {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy":
            "default-src 'none'; script-src 'unsafe-inline'; frame-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'",
          "permissions-policy":
            "camera=(), microphone=(), display-capture=(), geolocation=(), usb=(), serial=(), bluetooth=()",
          "cache-control": "no-store",
        },
      })
    const html = service.html(request.url)
    const allowMicrophone =
      html !== null && service.allowsMicrophoneUrl(request.url)
    return new Response(html ?? "Plugin instance is closed", {
      status: html === null ? 404 : 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": service.csp(request.url),
        "permissions-policy": allowMicrophone
          ? "camera=(), microphone=(self), display-capture=(), geolocation=(), usb=(), serial=(), bluetooth=()"
          : "camera=(), microphone=(), display-capture=(), geolocation=(), usb=(), serial=(), bluetooth=()",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
    })
  })
  function caller(event: IpcMainInvokeEvent) {
    if (event.senderFrame !== event.sender.mainFrame)
      throw new PluginError(
        "PERMISSION_DENIED",
        "Only the workbench can manage plugins"
      )
    if (!owners.has(event.sender.id)) {
      owners.add(event.sender.id)
      const owner = event.sender.id
      event.sender.once("destroyed", () => {
        bluetoothPicker.cancel(owner)
        githubPreviews.get(owner)?.abort()
        githubPreviews.delete(owner)
        service.closeOwner(owner)
        owners.delete(owner)
        for (const [token, prepared] of preparedPackages)
          if (prepared.owner === owner) preparedPackages.delete(token)
      })
    }
    return event.sender.id
  }
  controller.pluginSpaceOpened = (owner, space) =>
    service.autoStartBackgrounds(owner, space)
  controller.pluginSpaceClosed = (owner) => service.closeOwner(owner)
  ipcMain.handle(
    PLUGIN_CHANNELS.bluetoothPickerAction,
    (event, id: unknown, action: unknown, deviceId: unknown) =>
      bluetoothPicker.action(caller(event), id, action, deviceId)
  )
  function catalogChanged() {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed())
        window.webContents.send(LITE_CHANNELS.piSkillsChanged)
      if (!window.webContents.isDestroyed())
        window.webContents.send(PLUGIN_CHANNELS.event, {
          ticket: "",
          event: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            observation: "host.catalog",
            value: null,
          },
        })
    }
  }
  ipcMain.handle(
    PLUGIN_CHANNELS.fileOpened,
    async (event, spaceId: unknown, filePath: unknown) => {
      const owner = caller(event)
      const session = controller.requireSession(event.sender)
      if (spaceId !== session.canonical.id || typeof filePath !== "string")
        return
      const openedAt = Date.now()
      const relativePath = normalizeMutableRelativePath(filePath)
      const stat = await session.statFile(relativePath)
      if (
        !stat ||
        stat.isDirectory ||
        controller.sessionFor(event.sender) !== session
      )
        return
      await backgrounds.fileOpened(owner, session.canonical.id, {
        id: randomUUID(),
        path: relativePath,
        openedAt,
      })
    }
  )
  function clearReloads(id: string) {
    for (const [hash, pending] of pendingReloads) {
      if (pending.pluginId !== id) continue
      clearTimeout(pending.timer)
      pendingReloads.delete(hash)
    }
  }
  function reloadPlugin(id: string) {
    const instances = [...service.instances].filter(
      ([, instance]) => instance.pluginId === id
    )
    service.revoke(id)
    for (const [ticket, instance] of instances) {
      const window = BrowserWindow.getAllWindows().find(
        (window) => window.webContents.id === instance.owner
      )
      window?.webContents.send(PLUGIN_CHANNELS.event, {
        ticket,
        event: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          observation: "host.reload",
          value: null,
        },
      })
    }
  }
  const currentSpace = (event: Pick<IpcMainInvokeEvent, "sender">) => {
    try {
      return controller.requireSession(event.sender).canonical.id
    } catch {
      return undefined
    }
  }
  ipcMain.handle(PLUGIN_CHANNELS.list, async (event) => {
    caller(event)
    const listing = await store.list(currentSpace(event))
    return {
      ...listing,
      plugins: listing.plugins.map((plugin) =>
        plugin.localization
          ? {
              ...plugin,
              sourceManifest: plugin.manifest,
              manifest: localizePluginManifest(
                plugin.manifest,
                plugin.localization,
                service.locale
              ),
            }
          : plugin
      ),
    }
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.createFile,
    async (event, key: unknown, parent: unknown, name: unknown) => {
      caller(event)
      if (
        typeof key !== "string" ||
        key.split("/").length !== 2 ||
        typeof name !== "string" ||
        (parent !== null && typeof parent !== "string")
      )
        throw new PluginError(
          "INVALID_REQUEST",
          "Invalid file template request"
        )
      const session = controller.requireSession(event.sender)
      const [id, templateId] = key.split("/")
      const binding = id
        ? await store.binding(id, session.canonical.id)
        : undefined
      if (!binding?.enabled)
        throw new PluginError("PERMISSION_DENIED", "Plugin disabled")
      const pkg = await store.read(binding.hash)
      const template = pkg.manifest.fileTemplates?.find(
        (item) => item.id === templateId
      )
      if (!template || !name.toLowerCase().endsWith(template.extension))
        throw new PluginError(
          "INVALID_REQUEST",
          "File name must match the selected template extension"
        )
      const current = await store.binding(id!, session.canonical.id)
      if (!current?.enabled || current.hash !== binding.hash)
        throw new PluginError(
          "PERMISSION_DENIED",
          "Plugin changed while creating the file"
        )
      const result = await session.createTextFile(
        parent,
        name,
        template.content
      )
      return { ...result, pluginEditor: `${id}/${template.view}` }
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.settings, (event, id: unknown) => {
    caller(event)
    const spaceId = currentSpace(event)
    if (!spaceId || typeof id !== "string")
      throw new PluginError(
        "INVALID_REQUEST",
        "Invalid plugin settings request"
      )
    return store.pluginSettings(spaceId, id)
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.setSetting,
    (event, id: unknown, key: unknown, value: unknown) => {
      caller(event)
      const spaceId = currentSpace(event)
      if (
        !spaceId ||
        typeof id !== "string" ||
        typeof key !== "string" ||
        !(
          value === null ||
          ["string", "boolean", "number"].includes(typeof value)
        )
      )
        throw new PluginError("INVALID_REQUEST", "Invalid plugin setting")
      return store.setPluginSetting(
        spaceId,
        id,
        key,
        value as string | boolean | number | null
      )
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.marketplace, (event, refresh: unknown) => {
    caller(event)
    if (refresh !== undefined && typeof refresh !== "boolean")
      throw new Error("Invalid refresh request")
    return registry.list(refresh === true)
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.readme,
    async (event, id: unknown, locale: unknown, packageToken: unknown) => {
      const owner = caller(event)
      if (typeof id !== "string" || !id || id.length > 128)
        throw new PluginError("INVALID_REQUEST", "Invalid plugin")
      if (
        locale !== undefined &&
        (typeof locale !== "string" || locale.length > 64)
      )
        throw new PluginError("INVALID_REQUEST", "Invalid locale")
      if (packageToken !== undefined) {
        const prepared =
          typeof packageToken === "string"
            ? preparedPackages.get(packageToken)
            : undefined
        if (
          !prepared ||
          prepared.owner !== owner ||
          prepared.preview.manifest.id !== id
        )
          throw new PluginError(
            "INVALID_REQUEST",
            "Plugin package preview is no longer available"
          )
        return localizedPluginReadme(
          decodePackage(prepared.bytes),
          typeof locale === "string" ? locale : service.locale
        )
      }
      const installed = await store.installed(id)
      if (installed) {
        const pkg = await store.read(installed.hash)
        const readme = localizedPluginReadme(
          pkg,
          typeof locale === "string" ? locale : service.locale
        )
        if (readme) return readme
        // An installed revision must never display another release's documentation.
        if (pkg.manifest.i18n) return null
        return registry.readme(
          id,
          typeof locale === "string" ? locale : service.locale,
          pkg.manifest.version
        )
      }
      return registry.readme(
        id,
        typeof locale === "string" ? locale : service.locale
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.table,
    (event, key: unknown, tableId: unknown, viewId: unknown) => {
      const owner = caller(event)
      if (
        typeof key !== "string" ||
        typeof tableId !== "string" ||
        typeof viewId !== "string" ||
        !tableId ||
        !viewId ||
        tableId.length > 128 ||
        viewId.length > 128
      )
        throw new PluginError("INVALID_REQUEST", "Invalid table view")
      return service.openPage(
        owner,
        controller.requireSession(event.sender),
        key,
        "",
        { tableId, viewId }
      )
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.shortcuts, (event, bindings: unknown) => {
    caller(event)
    return controller.setPluginShortcuts(event.sender, bindings)
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.page,
    (event, key: unknown, route: unknown, result: unknown) => {
      const owner = caller(event)
      if (
        typeof key !== "string" ||
        (route !== undefined && typeof route !== "string")
      )
        throw new PluginError("INVALID_REQUEST", "Invalid page")
      return service.openPage(
        owner,
        controller.requireSession(event.sender),
        key,
        route,
        undefined,
        undefined,
        false,
        result
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.selectExplorer,
    async (event, key: unknown) => {
      caller(event)
      if (key !== null && typeof key !== "string")
        throw new PluginError("INVALID_REQUEST", "Invalid explorer")
      await store.selectExplorer(
        controller.requireSession(event.sender).canonical.id,
        key
      )
      catalogChanged()
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.explorer,
    (event, key: unknown, value: unknown) => {
      const owner = caller(event)
      if (typeof key !== "string" || !value || typeof value !== "object")
        throw new PluginError("INVALID_REQUEST", "Invalid explorer")
      const state = value as ExplorerState
      for (const target of [state.rootDirectory, state.activePath]) {
        if (target !== null) {
          if (typeof target !== "string")
            throw new PluginError("INVALID_REQUEST", "Invalid explorer path")
          normalizeMutableRelativePath(target)
        }
      }
      if (
        !state.sort ||
        !["name", "modified", "type"].includes(state.sort.by) ||
        !["ascending", "descending"].includes(state.sort.direction)
      )
        throw new PluginError("INVALID_REQUEST", "Invalid explorer sort")
      return service.openPage(
        owner,
        controller.requireSession(event.sender),
        key,
        "",
        undefined,
        state
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.connection,
    async (
      event,
      ticket: string,
      id: string,
      operation: string,
      value: unknown,
      invocation?: string
    ) => {
      const owner = caller(event)
      if (typeof ticket !== "string" || typeof id !== "string")
        throw new Error("Invalid connection")
      if (invocation !== undefined && typeof invocation !== "string")
        throw new Error("Invalid action context")
      const access = await service.connectionAccess(
        owner,
        controller.requireSession(event.sender),
        ticket,
        id,
        operation === "status" ||
          operation === "save" ||
          operation === "configure",
        invocation
      )
      if (operation === "status")
        return access.configurable
          ? connections.configuration(access.scope)
          : connections.configured(access.scope)
      if (operation === "configure") {
        if (!access.configurable)
          throw new Error("Connection is not configurable")
        return connections.configure(access.scope, value)
      }
      if (operation === "save") {
        if (access.configurable) throw new Error("Use connection configuration")
        if (value !== null && typeof value !== "string")
          throw new Error("Invalid credential")
        return connections.save(access.scope, value)
      }
      if (operation === "cancel") {
        for (const pending of connectionRequests.get(ticket) ?? [])
          pending.abort()
        return
      }
      if (
        operation !== "request" ||
        (connectionRequests.get(ticket)?.size ?? 0) >= 2
      )
        throw new Error("Invalid or busy connection request")
      const pending = new AbortController()
      const requests =
        connectionRequests.get(ticket) ?? new Set<AbortController>()
      requests.add(pending)
      connectionRequests.set(ticket, requests)
      try {
        return await connections.request(
          access.scope,
          access.url,
          value,
          AbortSignal.any([access.signal, pending.signal]),
          access.configurable,
          ticket
        )
      } finally {
        requests.delete(pending)
        if (!requests.size) connectionRequests.delete(ticket)
      }
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.extension,
    (event, id: unknown, table?: { tableId: string; viewId: string }) => {
      const owner = caller(event)
      if (typeof id !== "string")
        throw new PluginError("INVALID_REQUEST", "Invalid plugin")
      if (
        table &&
        (typeof table.tableId !== "string" ||
          typeof table.viewId !== "string" ||
          table.tableId.length > 128 ||
          table.viewId.length > 128)
      )
        throw new PluginError("INVALID_REQUEST", "Invalid table binding")
      return service.openExtension(
        owner,
        controller.requireSession(event.sender),
        id,
        table
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.defaultFormatter,
    async (event, extension: unknown, key: unknown) => {
      caller(event)
      if (
        typeof extension !== "string" ||
        (key !== null && typeof key !== "string")
      )
        throw new PluginError("INVALID_REQUEST", "Invalid formatter default")
      await store.setDefaultFormatter(
        extension,
        key,
        controller.requireSession(event.sender).canonical.id
      )
      catalogChanged()
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.formatter,
    (
      event,
      ticket: unknown,
      formatter: unknown,
      file: unknown,
      draft: unknown,
      version: unknown
    ) => {
      const owner = caller(event)
      if (
        typeof ticket !== "string" ||
        typeof formatter !== "string" ||
        typeof file !== "string" ||
        typeof version !== "string" ||
        version.length > 128
      )
        throw new PluginError("INVALID_REQUEST", "Invalid formatter invocation")
      return service.invoke(
        owner,
        controller.requireSession(event.sender),
        ticket,
        formatter,
        file,
        draft === undefined ? undefined : parseChange(draft),
        (value) => {
          if (!event.sender.isDestroyed())
            event.sender.send(PLUGIN_CHANNELS.event, { ticket, event: value })
        },
        true,
        version
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.formatterContext,
    (event, path: unknown, version: unknown) => {
      const owner = caller(event)
      if (
        (path !== null && typeof path !== "string") ||
        typeof version !== "string" ||
        version.length > 128
      )
        throw new PluginError("INVALID_REQUEST", "Invalid formatter context")
      service.setFormatterContext(
        owner,
        controller.requireSession(event.sender),
        path,
        version
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.invoke,
    (
      event,
      ticket: unknown,
      action: unknown,
      file: unknown,
      draft: unknown
    ) => {
      const owner = caller(event)
      if (
        typeof ticket !== "string" ||
        typeof action !== "string" ||
        (file !== undefined && typeof file !== "string")
      )
        throw new PluginError("INVALID_REQUEST", "Invalid action invocation")
      return service.invoke(
        owner,
        controller.requireSession(event.sender),
        ticket,
        action,
        file,
        draft === undefined ? undefined : parseChange(draft),
        (value) => {
          if (!event.sender.isDestroyed())
            event.sender.send(PLUGIN_CHANNELS.event, { ticket, event: value })
        }
      )
    }
  )
  async function installPlugin(
    event: Pick<IpcMainInvokeEvent, "sender">,
    development: unknown,
    marketplaceId: unknown,
    droppedPath: unknown,
    preparedBytes?: Uint8Array,
    targetSpaceId?: string,
    githubRepository?: string,
    activateAfterInstall = false
  ) {
    const spaceId = currentSpace(event)
    if (targetSpaceId !== undefined && spaceId !== targetSpaceId)
      throw new PluginError(
        "INSTANCE_CLOSED",
        "Space changed before installation"
      )
    if (
      droppedPath !== undefined &&
      (typeof droppedPath !== "string" ||
        !path.isAbsolute(droppedPath) ||
        path.extname(droppedPath).toLowerCase() !== ".eidos-plugin" ||
        development ||
        marketplaceId !== undefined)
    )
      throw new PluginError("INVALID_REQUEST", "Invalid dropped plugin file")
    if (development !== undefined && typeof development !== "boolean")
      throw new PluginError("INVALID_REQUEST", "Invalid development mode")
    if (
      marketplaceId !== undefined &&
      (typeof marketplaceId !== "string" ||
        marketplaceId.length > 128 ||
        development)
    )
      throw new PluginError("INVALID_REQUEST", "Invalid marketplace plugin")
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner) throw new PluginError("INSTANCE_CLOSED", "Workbench is closed")
    const marketplaceBytes =
      typeof marketplaceId === "string"
        ? await (async () => {
            const bytes = await registry.download(
              marketplaceId,
              (loaded, total) => {
                installs.progress(
                  {
                    id: marketplaceId,
                    phase: "downloading",
                    percent:
                      total > 0
                        ? Math.min(100, Math.round((loaded / total) * 100))
                        : 0,
                  },
                  targetSpaceId
                )
                if (
                  typeof event.sender.send === "function" &&
                  !event.sender.isDestroyed()
                ) {
                  event.sender.send(PLUGIN_CHANNELS.installProgress, {
                    id: marketplaceId,
                    phase: "downloading",
                    loaded,
                    total,
                    percent:
                      total > 0
                        ? Math.min(100, Math.round((loaded / total) * 100))
                        : 0,
                  })
                }
              }
            )
            installs.progress(
              {
                id: marketplaceId,
                phase: "installing",
                percent: 100,
              },
              targetSpaceId
            )
            if (
              typeof event.sender.send === "function" &&
              !event.sender.isDestroyed()
            ) {
              event.sender.send(PLUGIN_CHANNELS.installProgress, {
                id: marketplaceId,
                phase: "installing",
                percent: 100,
              })
            }
            return bytes
          })()
        : undefined
    const selected =
      marketplaceBytes || preparedBytes
        ? { canceled: false, filePaths: [""] }
        : typeof droppedPath === "string"
          ? { canceled: false, filePaths: [droppedPath] }
          : await dialog.showOpenDialog(owner, {
              title: development
                ? "Load development source (plugin.json or TS/JS)"
                : "Install plugin",
              properties: ["openFile"],
              filters: [
                {
                  name: "Eidos Plugin",
                  extensions: development
                    ? ["json", "ts", "js", "tsx", "jsx"]
                    : ["eidos-plugin"],
                },
              ],
            })
    if (
      selected.canceled ||
      (!marketplaceBytes && !preparedBytes && !selected.filePaths[0])
    )
      return false
    const source =
      path.basename(selected.filePaths[0]) === "plugin.json"
        ? path.dirname(selected.filePaths[0])
        : selected.filePaths[0]
    const compiled = development ? await compilePluginSource(source) : undefined
    const bytes =
      preparedBytes ??
      marketplaceBytes ??
      compiled?.bytes ??
      (await store.readBytes(selected.filePaths[0]))
    const pkg = decodePackage(bytes)
    const display = localizePluginManifest(
      pkg.manifest,
      pluginLanguageData(pkg.manifest, pkg.resources),
      service.locale
    )
    assertPluginCompatibility(pkg.manifest, "eidos-lite")
    if (targetSpaceId !== undefined && currentSpace(event) !== targetSpaceId)
      throw new PluginError(
        "INSTANCE_CLOSED",
        "Space changed before installation"
      )
    const existing = await store.installed(pkg.manifest.id)
    const scope = targetSpaceId
      ? (await store.config()).spaces[targetSpaceId]?.plugins[pkg.manifest.id]
      : undefined
    const reviewRoot = spaceId
      ? controller.requireSession(event.sender).canonical.root
      : undefined
    const execution = await executionReview(
      pkg.manifest,
      packageHash(bytes),
      reviewRoot
    )
    const executionApproved =
      !!spaceId &&
      (!(
        pkg.manifest.agent ||
        pkg.manifest.ai ||
        pkg.manifest.eidosFiles ||
        declaresBrowserMicrophone(pkg.manifest)
      ) ||
        scope?.agentApproval === packageHash(bytes)) &&
      (!execution.background ||
        (await store.backgroundApproved(
          pkg.manifest.id,
          spaceId,
          packageHash(bytes)
        ))) &&
      (!pkg.manifest.sidecar ||
        (!!execution.native &&
          (await store.sidecarApproved(
            pkg.manifest.id,
            spaceId,
            packageHash(bytes),
            execution.native.identity
          ))))
    if (
      targetSpaceId &&
      !development &&
      existing?.hash === packageHash(bytes) &&
      (!scope?.enabled ||
        executionApproved ||
        (!pkg.manifest.background &&
          !pkg.manifest.sidecar &&
          !pkg.manifest.agent &&
          !pkg.manifest.ai &&
          !pkg.manifest.eidosFiles &&
          !declaresBrowserMicrophone(pkg.manifest)))
    ) {
      if (pkg.manifest.theme && activateAfterInstall)
        await store.selectTheme(pkg.manifest.id)
      if (!pkg.manifest.theme && !scope?.enabled)
        return changePluginEnabled(event, pkg.manifest.id, true)
      catalogChanged()
      if (
        pkg.manifest.background?.autoStart &&
        currentSpace(event) === targetSpaceId
      )
        await service.autoStartBackgrounds(
          event.sender.id,
          targetSpaceId,
          pkg.manifest.id
        )
      return true
    }
    let existingVersion: string | undefined
    if (existing) {
      try {
        existingVersion = (await store.read(existing.hash)).manifest.version
      } catch {
        // Ignore if previous package cannot be read
      }
    }
    const isUpdate = !!existing
    const versionLabel =
      existingVersion && existingVersion !== pkg.manifest.version
        ? `${existingVersion} → ${pkg.manifest.version}`
        : pkg.manifest.version

    const themeReview = pkg.manifest.theme
      ? activateAfterInstall
        ? "This theme will apply to all Spaces on this device. It contains no executable plugin code."
        : `This package changes Eidos Lite's colors, typography and supported layout tokens when selected. It contains no executable plugin code. Installed once for this device; choose Apply theme in the plugin manager after installation.`
      : null

    const hookReview = pkg.manifest.hooks?.length
      ? `\nFile hooks run automatically on local ${[
          ...new Set(
            pkg.manifest.hooks.map((hook) =>
              hook.event === "document.saved"
                ? "document saves"
                : "file renames"
            )
          ),
        ].join(" and ")} for ${[
          ...new Set(pkg.manifest.hooks.flatMap((hook) => hook.extensions)),
        ].join(
          ", "
        )} files. ${pkg.manifest.hooks.some((hook) => hook.access === "write") ? "They can change the affected document's text and filename within its existing folder." : "They can read the affected document's text and filename, without changing them."}`
      : ""

    const confirmLabel = isUpdate ? "Update" : "Install"
    const enableInSpace =
      targetSpaceId && (!scope || (activateAfterInstall && !scope.enabled))
    // AppKit places the first button on the right.
    const buttons =
      process.platform === "darwin"
        ? [confirmLabel, "Cancel"]
        : ["Cancel", confirmLabel]
    const confirmId = buttons.indexOf(confirmLabel)
    const cancelId = buttons.indexOf("Cancel")
    const reviewOptions: MessageBoxOptions = {
      type: "question",
      title: isUpdate ? "Update plugin" : "Install plugin",
      message: `${display.name} ${versionLabel}${targetSpaceId && !pkg.manifest.theme ? `\nSpace: ${controller.requireSession(event.sender).canonical.name}` : ""}${
        Object.values(pkg.manifest.connections ?? {}).length
          ? `\nAuthenticated connections: ${Object.values(
              display.connections ?? {}
            )
              .map((c) =>
                c.configurable
                  ? `${c.title}: user-configurable HTTPS endpoint`
                  : c.url
              )
              .join(", ")}`
          : ""
      }${pkg.manifest.browser?.network && pkg.manifest.browser.networkOrigins === undefined ? "\nNetwork access: all public HTTPS services (no private/local networks)." : pkg.manifest.browser?.networkOrigins?.length ? `\nNetwork access: ${pkg.manifest.browser.networkOrigins.join(", ")}` : ""}${pkg.manifest.browser?.workers ? "\nRuns bundled browser workers." : ""}${declaresBrowserMicrophone(pkg.manifest) ? "\nCan request audio-only microphone access (requires separate approval when used)." : ""}${pkg.manifest.storage ? `\nDevice-local plugin storage: up to ${Math.ceil(pkg.manifest.storage.maxBytes / 1024 / 1024)} MiB.` : ""}${pkg.manifest.workspace?.filemeta ? `\nFile properties (${pkg.manifest.workspace.filemeta.write ? "read/write" : "read"}): ${pkg.manifest.workspace.filemeta.namespaces.join(", ")}` : ""}${pkg.manifest.placements?.some((p) => p.location === "sidebar/explorer") ? "\nProvides a sidebar file explorer. Select it from the Space heading." : ""}`,
      detail: themeReview
        ? `${pkg.manifest.id}\n\n${themeReview}`
        : `${pkg.manifest.id}\n\n${isUpdate ? "Updating replaces the installed version on this device." : "Installed once for this device."} ${enableInSpace ? "Will be enabled in this Space after installation." : spaceId ? (isUpdate ? "Remains enabled or disabled as configured for this Space." : "Enable in this Space after installation.") : "Open a Space to enable it."} Updates apply to every Space using this plugin.\n\n${[...(pkg.manifest.views ?? []), ...(pkg.manifest.actions ?? [])].some((item) => item.access === "write") ? "This plugin can read and modify documents opened with its views or selected for its actions." : "This plugin can read documents opened with its views or selected for its actions."}${pkg.manifest.workspace?.files ? (pkg.manifest.workspace.files === true || (typeof pkg.manifest.workspace.files === "object" && pkg.manifest.workspace.files.write) ? "\nThis plugin can read and write files throughout this Space." : "\nThis plugin can read files throughout this Space.") : ""}${pkg.manifest.formatters?.length ? "\nIts formatters receive the selected document text. Eidos applies their results as undoable draft changes without saving." : ""}${hookReview}\nNamed resources are not granted by installation.`,
      buttons,
      defaultId: cancelId,
      cancelId,
      noLink: true,
    }
    if (githubRepository)
      reviewOptions.detail = `GitHub release: ${githubRepository}\n\n${reviewOptions.detail}`
    if (execution.detail) reviewOptions.detail += `\n\n${execution.detail}`
    if (targetSpaceId && !isUpdate && !development) {
      const locale = resolveEidosLiteLocale("system", service.locale)
      const { defaults, ambiguous } = reviewFileEditorDefaults(pkg.manifest)
      const extensions = Object.keys(defaults)
      if (extensions.length) {
        reviewOptions.checkboxLabel = translateEidosLite(
          locale,
          "Open {extensions} files with this plugin by default in this Space",
          { extensions: extensions.join(", ") }
        )
        reviewOptions.checkboxChecked = false
      }
      if (ambiguous.length)
        reviewOptions.detail += `\n\n${translateEidosLite(
          locale,
          "This plugin offers multiple editors for {extensions}. Use Open with to choose an editor for those files.",
          { extensions: ambiguous.join(", ") }
        )}`
    }
    const review = await dialog.showMessageBox(owner, reviewOptions)
    if (review.response !== confirmId) return false
    if (
      owner.isDestroyed() ||
      event.sender.isDestroyed() ||
      currentSpace(event) !== spaceId
    )
      throw new PluginError(
        "INSTANCE_CLOSED",
        "Space changed during installation"
      )
    const key = pkg.manifest.id
    await watchers.get(key)?.close()
    watchers.delete(key)
    clearReloads(key)
    const hash = await store.install(bytes, spaceId)
    if (pkg.manifest.theme && activateAfterInstall)
      await store.selectTheme(pkg.manifest.id)
    if (targetSpaceId && enableInSpace && !pkg.manifest.theme)
      await store.enable(pkg.manifest.id, true, targetSpaceId)
    if (spaceId)
      await grantReviewedExecution(
        store,
        pkg.manifest,
        hash,
        spaceId,
        execution,
        reviewRoot
      )
    reloadPlugin(pkg.manifest.id)
    const useFileDefaults =
      targetSpaceId && reviewOptions.checkboxLabel && review.checkboxChecked
    if (!useFileDefaults) catalogChanged()
    if (
      targetSpaceId &&
      pkg.manifest.background?.autoStart &&
      currentSpace(event) === targetSpaceId
    )
      await service.autoStartBackgrounds(
        event.sender.id,
        targetSpaceId,
        pkg.manifest.id
      )
    if (development && compiled) {
      store.development.set(hash, source)
      const sourceRoot = (await fs.stat(source)).isDirectory()
        ? source
        : path.dirname(source)
      const watcher = watch([sourceRoot, ...compiled.dependencies], {
        ignoreInitial: true,
        ignored: (file) =>
          file
            .split(path.sep)
            .some((part) => part === ".git" || part === "dist"),
      })
      watchers.set(key, watcher)
      let timer: ReturnType<typeof setTimeout> | undefined,
        running = false,
        again = false
      const rebuild = async () => {
        if (watchers.get(key) !== watcher) return
        if (running) {
          again = true
          return
        }
        running = true
        try {
          do {
            again = false
            try {
              const next = await compilePluginSource(source)
              if (watchers.get(key) !== watcher) return
              if (
                JSON.stringify(next.program.manifest) !==
                JSON.stringify(pkg.manifest)
              )
                throw new Error(
                  "Declaration changed. Load the development source again to review its authority."
                )
              const current = await store.installed(pkg.manifest.id)
              if (!current) return
              const updated = await store.install(next.bytes, undefined, false)
              if (watchers.get(key) !== watcher) {
                store.discardTrial(pkg.manifest.id, updated)
                return
              }
              store.development.set(updated, source)
              watcher.add(next.dependencies)
              const reloadOwners = new Set<number>()
              for (const [ticket, instance] of [...service.instances]) {
                if (instance.pluginId !== pkg.manifest.id) continue
                if (
                  (
                    await store.binding(
                      instance.pluginId,
                      instance.session.canonical.id
                    )
                  )?.hash !== updated
                )
                  continue
                const window = BrowserWindow.getAllWindows().find(
                  (window) => window.webContents.id === instance.owner
                )
                reloadOwners.add(instance.owner)
                window?.webContents.send(PLUGIN_CHANNELS.event, {
                  ticket,
                  event: {
                    protocol: "eidos-plugin",
                    apiVersion: 1,
                    observation: "host.reload",
                    value: null,
                  },
                })
              }
              if (reloadOwners.size) {
                const timer = setTimeout(() => {
                  pendingReloads.delete(updated)
                  void (async () => {
                    if (
                      (await store.installed(pkg.manifest.id))?.hash !== updated
                    )
                      return
                    const previous = await store.readBytes(
                      path.join(
                        store.directory,
                        "packages",
                        `${current.hash}.eidos-plugin`
                      )
                    )
                    await store.install(previous, undefined, false)
                    for (const window of BrowserWindow.getAllWindows())
                      if (reloadOwners.has(window.webContents.id))
                        window.webContents.send(PLUGIN_CHANNELS.event, {
                          ticket: "",
                          event: {
                            protocol: "eidos-plugin",
                            apiVersion: 1,
                            observation: "host.rollback",
                            value: pkg.manifest.id,
                          },
                        })
                    for (const [ticket, instance] of service.instances)
                      if (instance.hash === updated) {
                        const window = BrowserWindow.getAllWindows().find(
                          (window) => window.webContents.id === instance.owner
                        )
                        window?.webContents.send(PLUGIN_CHANNELS.event, {
                          ticket,
                          event: {
                            protocol: "eidos-plugin",
                            apiVersion: 1,
                            observation: "host.reload",
                            value: null,
                          },
                        })
                      }
                  })().catch(() => {})
                }, 10000)
                const old = pendingReloads.get(updated)
                if (old) clearTimeout(old.timer)
                pendingReloads.set(updated, {
                  pluginId: pkg.manifest.id,
                  owners: reloadOwners,
                  timer,
                })
              }
            } catch (error) {
              if (!owner.isDestroyed())
                owner.webContents.send(PLUGIN_CHANNELS.event, {
                  ticket: "",
                  event: {
                    protocol: "eidos-plugin",
                    apiVersion: 1,
                    observation: "host.diagnostic",
                    value:
                      error instanceof Error
                        ? error.message
                        : "Source compilation failed",
                  },
                })
            }
          } while (again)
        } finally {
          running = false
        }
      }
      watcher.on("all", () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          void rebuild()
        }, 150)
      })
      watcher.on("error", () => {
        void watcher.close()
        watchers.delete(key)
      })
    }
    if (useFileDefaults) {
      await store.associateReviewedEditors(
        pkg.manifest,
        hash,
        targetSpaceId,
        () =>
          !owner.isDestroyed() &&
          !event.sender.isDestroyed() &&
          currentSpace(event) === targetSpaceId
      )
      catalogChanged()
    }
    return true
  }
  async function previewPackage(
    filePath: string,
    preferred?: BrowserWindow
  ): Promise<boolean> {
    if (
      !path.isAbsolute(filePath) ||
      path.extname(filePath).toLowerCase() !== ".eidos-plugin"
    )
      throw new PluginError("INVALID_REQUEST", "Invalid plugin package path")
    return showPackagePreview(
      await store.readBytes(filePath),
      path.basename(filePath),
      preferred
    )
  }
  async function showPackagePreview(
    bytes: Uint8Array,
    filename: string,
    preferred?: BrowserWindow,
    github?: {
      repository: string
      spaceId: string
      verifyOwner(owner: BrowserWindow): void
    }
  ): Promise<boolean> {
    const pkg = decodePackage(bytes)
    assertPluginCompatibility(pkg.manifest, "eidos-lite")
    const preview: PluginPackagePreview = {
      token: randomUUID(),
      filename,
      hash: packageHash(bytes),
      manifest: pkg.manifest,
      localization: pluginLanguageData(pkg.manifest, pkg.resources),
      ...(github ? { githubRepository: github.repository } : {}),
    }
    await controller.showPluginInstall(
      pkg.manifest.id,
      preview,
      preferred,
      (owner) => {
        github?.verifyOwner(owner)
        if (preparedPackages.size >= 8)
          throw new PluginError(
            "INVALID_REQUEST",
            "Up to 8 packages can await review. Finish reviewing an open package, then try again."
          )
        preparedPackages.set(preview.token, {
          owner: owner.webContents.id,
          bytes,
          preview,
          spaceId: github?.spaceId,
        })
      }
    )
    return true
  }
  ipcMain.handle(
    PLUGIN_CHANNELS.previewGitHubPackage,
    async (event, url: unknown) => {
      const ownerId = caller(event)
      const link = typeof url === "string" ? parseGitHubPluginLink(url) : null
      if (!link)
        throw new PluginError("INVALID_REQUEST", "Invalid GitHub plugin link")
      const owner = BrowserWindow.fromWebContents(event.sender)
      const spaceId = controller.requireSession(event.sender).canonical.id
      if (!owner || owner.isDestroyed())
        throw new PluginError("INSTANCE_CLOSED", "Workbench is closed")
      githubPreviews.get(ownerId)?.abort()
      const request = new AbortController()
      githubPreviews.set(ownerId, request)
      const verifyOwner = (destination: BrowserWindow) => {
        request.signal.throwIfAborted()
        if (
          destination !== owner ||
          owner.isDestroyed() ||
          event.sender.isDestroyed() ||
          currentSpace(event) !== spaceId
        )
          throw new PluginError(
            "INSTANCE_CLOSED",
            "Space changed before review"
          )
      }
      try {
        const { bytes, filename } = await downloadGitHubPlugin(
          link,
          request.signal
        )
        verifyOwner(owner)
        return await showPackagePreview(bytes, filename, owner, {
          repository: link.repository,
          spaceId,
          verifyOwner,
        })
      } catch (error) {
        if (request.signal.aborted) return false
        throw error
      } finally {
        if (githubPreviews.get(ownerId) === request)
          githubPreviews.delete(ownerId)
      }
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.cancelGitHubPackagePreview, (event) => {
    githubPreviews.get(caller(event))?.abort()
  })
  ipcMain.handle(PLUGIN_CHANNELS.getInstallIntent, (event) => {
    caller(event)
    return controller.getPluginInstallIntent(event.sender)
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.acknowledgeInstallIntent,
    (event, sequence: unknown) => {
      caller(event)
      if (typeof sequence !== "number" || !Number.isSafeInteger(sequence))
        throw new PluginError(
          "INVALID_REQUEST",
          "Invalid plugin install request"
        )
      controller.acknowledgePluginInstallIntent(event.sender, sequence)
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.installTasks, (event) => {
    caller(event)
    return installs.snapshot(currentSpace(event))
  })
  ipcMain.handle(PLUGIN_CHANNELS.packagePreviews, (event) => {
    const owner = caller(event)
    return [...preparedPackages.values()]
      .filter((prepared) => prepared.owner === owner)
      .map((prepared) => prepared.preview)
  })
  ipcMain.handle(
    LITE_CHANNELS.piPlugin,
    async (event, spaceId: string, draft: unknown, action: unknown) => {
      caller(event)
      if (!(await controller.getPreferences()).builtInPlugins.agent)
        throw Error("Pite is disabled")
      const owner = BrowserWindow.fromWebContents(event.sender)
      const current = () =>
        controller.requireSession(event.sender).canonical.id === spaceId
      if (
        !owner ||
        !current() ||
        (action !== "review" &&
          action !== "save" &&
          action !== "install" &&
          action !== "matches")
      )
        throw Error("Invalid plugin request")
      const bytes = await compileDraft(draft)
      if (!current()) throw Error("Space changed")
      const id = decodePackage(bytes).manifest.id
      if (action === "matches")
        return (await store.installed(id))?.hash === packageHash(bytes)
      if (action === "install")
        return installs.run(
          id,
          () =>
            installPlugin(
              event,
              false,
              undefined,
              undefined,
              bytes,
              spaceId,
              undefined,
              true
            ),
          spaceId
        )
      const filename = id + ".eidos-plugin"
      if (action === "review") return showPackagePreview(bytes, filename, owner)
      const selected = await dialog.showSaveDialog(owner, {
        defaultPath: filename,
        filters: [{ name: "Eidos Plugin", extensions: ["eidos-plugin"] }],
      })
      if (selected.canceled || !selected.filePath) return false
      if (path.extname(selected.filePath) !== ".eidos-plugin")
        throw Error("Expected .eidos-plugin")
      await fs.writeFile(selected.filePath, bytes)
      return true
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.previewPackage,
    async (event, filePath: unknown) => {
      caller(event)
      const owner = BrowserWindow.fromWebContents(event.sender)
      if (!owner)
        throw new PluginError("INSTANCE_CLOSED", "Workbench is closed")
      if (filePath === undefined) {
        const selected = await dialog.showOpenDialog(owner, {
          title: "Install plugin",
          properties: ["openFile"],
          filters: [{ name: "Eidos Plugin", extensions: ["eidos-plugin"] }],
        })
        if (selected.canceled || !selected.filePaths[0]) return false
        filePath = selected.filePaths[0]
      }
      if (typeof filePath !== "string")
        throw new PluginError("INVALID_REQUEST", "Invalid plugin package path")
      return previewPackage(filePath, owner)
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.installPrepared,
    async (event, token: unknown) => {
      const owner = caller(event)
      const spaceId = controller.requireSession(event.sender).canonical.id
      const prepared =
        typeof token === "string" ? preparedPackages.get(token) : undefined
      if (!prepared || prepared.owner !== owner)
        throw new PluginError(
          "INVALID_REQUEST",
          "Plugin package preview is no longer available"
        )
      if (prepared.spaceId !== undefined && prepared.spaceId !== spaceId)
        throw new PluginError(
          "INSTANCE_CLOSED",
          "Space changed before installation"
        )
      const id = prepared.preview.manifest.id
      return installs.run(
        id,
        async () => {
          installs.progress({ id, phase: "installing", percent: 0 }, spaceId)
          const installed = await installPlugin(
            event,
            false,
            undefined,
            undefined,
            prepared.bytes,
            spaceId,
            prepared.preview.githubRepository
          )
          if (installed) {
            for (const [candidateToken, candidate] of preparedPackages) {
              if (
                candidate.owner === owner &&
                candidate.preview.manifest.id === id &&
                candidate.preview.hash === prepared.preview.hash
              )
                preparedPackages.delete(candidateToken)
            }
          }
          return installed
        },
        spaceId,
        prepared.preview.token
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.installMarketplace,
    async (event, id: unknown) => {
      caller(event)
      const spaceId = controller.requireSession(event.sender).canonical.id
      if (typeof id !== "string" || !/^[a-z][a-z0-9.-]{1,127}$/.test(id))
        throw new PluginError("INVALID_REQUEST", "Invalid marketplace plugin")
      return installs.run(
        id,
        () => installPlugin(event, false, id, undefined, undefined, spaceId),
        spaceId
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.install,
    async (
      event,
      development: unknown,
      marketplaceId: unknown,
      droppedPath: unknown
    ) => {
      caller(event)
      const spaceId = controller.requireSession(event.sender).canonical.id
      return installPlugin(
        event,
        development,
        marketplaceId,
        droppedPath,
        undefined,
        spaceId
      )
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.uninstall, async (event, id: unknown) => {
    caller(event)
    if (typeof id !== "string")
      throw new PluginError("INVALID_REQUEST", "Invalid plugin")
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner) throw new PluginError("INSTANCE_CLOSED", "Workbench is closed")
    const installed = await store.installed(id)
    if (!installed) return false
    const pkg = await store.read(installed.hash)
    const manifest = localizePluginManifest(
      pkg.manifest,
      pluginLanguageData(pkg.manifest, pkg.resources),
      service.locale
    )
    const review = await dialog.showMessageBox(owner, {
      type: "question",
      title: "Uninstall plugin",
      message: `Uninstall ${manifest.name}?`,
      detail: manifest.theme
        ? "This removes the theme from this device. Eidos Lite returns to its default appearance if this theme is active."
        : "This removes the plugin from every Space on this device and revokes its resource grants. Your documents are kept.",
      buttons: ["Cancel", "Uninstall"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    if (review.response !== 1) return false
    if ((await store.installed(id))?.hash !== installed.hash)
      throw new PluginError(
        "STALE_REVISION",
        "Plugin changed while uninstalling; try again"
      )
    await watchers.get(id)?.close()
    watchers.delete(id)
    clearReloads(id)
    service.revoke(id)
    await store.uninstall(id)
    catalogChanged()
    return true
  })
  async function changePluginEnabled(
    event: Pick<IpcMainInvokeEvent, "sender">,
    id: string,
    enabled: boolean
  ) {
    const session = controller.requireSession(event.sender),
      spaceId = session.canonical.id
    const scope = (await store.config()).spaces[spaceId]?.plugins[id]
    if (scope?.enabled === enabled) return true
    const binding = await store.installed(id)
    if (!binding)
      throw new PluginError("INVALID_REQUEST", "Plugin is not installed")
    const manifest = enabled
      ? (await store.read(binding.hash)).manifest
      : undefined
    const execution = manifest
      ? await executionReview(manifest, binding.hash, session.canonical.root)
      : undefined
    if (execution?.detail) {
      const owner = BrowserWindow.fromWebContents(event.sender)
      if (!owner || owner.isDestroyed())
        throw new PluginError("INSTANCE_CLOSED", "Workbench is closed")
      const review = await dialog.showMessageBox(owner, {
        type: "question",
        title: "Enable plugin",
        message: `Enable ${manifest!.name} in ${session.canonical.name}?`,
        detail: execution.detail,
        buttons: ["Cancel", "Enable"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (review.response !== 1) return false
      if (
        owner.isDestroyed() ||
        event.sender.isDestroyed() ||
        currentSpace(event) !== spaceId
      )
        throw new PluginError(
          "INSTANCE_CLOSED",
          "Space changed during approval"
        )
    }
    await store.enable(id, enabled, spaceId, binding.hash)
    if (manifest && execution)
      await grantReviewedExecution(
        store,
        manifest,
        binding.hash,
        spaceId,
        execution,
        session.canonical.root
      )
    service.revoke(id, spaceId)
    catalogChanged()
    if (enabled)
      await service.autoStartBackgrounds(event.sender.id, spaceId, id)
    return true
  }
  ipcMain.handle(
    PLUGIN_CHANNELS.enable,
    async (event, id: unknown, enabled: unknown) => {
      caller(event)
      if (typeof id !== "string" || typeof enabled !== "boolean")
        throw new PluginError("INVALID_REQUEST", "Invalid plugin binding")
      return changePluginEnabled(event, id, enabled)
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.selectTheme, async (event, id: unknown) => {
    caller(event)
    if (id !== null && typeof id !== "string")
      throw new PluginError("INVALID_REQUEST", "Invalid theme selection")
    await store.selectTheme(id)
    catalogChanged()
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.associate,
    async (event, extension: unknown, editor: unknown) => {
      caller(event)
      if (
        typeof extension !== "string" ||
        (editor !== null && typeof editor !== "string")
      )
        throw new PluginError("INVALID_REQUEST", "Invalid association")
      await store.associate(extension, editor)
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.openSpaceFileEditorSettings,
    (event, extension: unknown) => {
      caller(event)
      if (typeof extension !== "string" || !canAssociateEditor(extension))
        throw new PluginError("INVALID_REQUEST", "Invalid file extension")
      controller.openSpaceFileEditorSettings(event.sender, extension)
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.getSpaceFileEditorSettings, async (event) => {
    caller(event)
    const context = controller.getSpaceFileEditorSettingsContext(event.sender)
    if (!context) return null
    const { spaceId, ...target } = context
    const extensions = await store.spaceFileEditors(spaceId, service.locale)
    return controller.getSpaceFileEditorSettingsContext(event.sender)
      ?.contextId === target.contextId
      ? { ...target, extensions }
      : null
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.setSpaceFileEditorDefault,
    async (event, contextId: unknown, extension: unknown, editor: unknown) => {
      caller(event)
      if (
        typeof contextId !== "string" ||
        typeof extension !== "string" ||
        (editor !== null && typeof editor !== "string")
      )
        throw new PluginError("INVALID_REQUEST", "Invalid association")
      const requireContext = () => {
        const context = controller.getSpaceFileEditorSettingsContext(
          event.sender
        )
        if (!context || context.contextId !== contextId)
          throw new PluginError(
            "INSTANCE_CLOSED",
            "Space changed before saving file defaults"
          )
        return context
      }
      await store.associate(
        extension,
        editor,
        requireContext().spaceId,
        requireContext
      )
      catalogChanged()
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.resetSpaceEditorDefaults,
    async (event, spaceId: unknown, pluginId: unknown) => {
      caller(event)
      if (
        typeof pluginId !== "string" ||
        pluginId.length > 128 ||
        !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(pluginId)
      )
        throw new PluginError("INVALID_REQUEST", "Invalid plugin")
      const space = controller.requireSession(event.sender).canonical.id
      if (space !== spaceId)
        throw new PluginError(
          "INSTANCE_CLOSED",
          "Space changed before resetting file defaults"
        )
      await store.clearSpaceEditorDefaults(space, pluginId)
      catalogChanged()
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.editors, (event, file: unknown) => {
    caller(event)
    if (typeof file !== "string")
      throw new PluginError("INVALID_REQUEST", "Invalid path")
    return store.editors(file, currentSpace(event), service.locale)
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.open,
    (event, file: unknown, explicit: unknown, draft: unknown) => {
      const owner = caller(event)
      if (
        typeof file !== "string" ||
        (explicit !== undefined && typeof explicit !== "string")
      )
        throw new PluginError("INVALID_REQUEST", "Invalid editor selection")
      return service.open(
        owner,
        controller.requireSession(event.sender),
        file,
        explicit,
        draft === undefined ? undefined : parseChange(draft)
      )
    }
  )
  ipcMain.handle(
    PLUGIN_CHANNELS.request,
    async (event, ticket: unknown, request: unknown) => {
      const owner = caller(event)
      if (typeof ticket !== "string")
        throw new PluginError("INVALID_REQUEST", "Invalid plugin ticket")
      const session = controller.requireSession(event.sender)
      const spaceId = session.canonical.id
      const { openFileInSidebar, ...result } = await service.request(
        owner,
        session,
        ticket,
        request,
        (value) => {
          if (!event.sender.isDestroyed())
            event.sender.send(PLUGIN_CHANNELS.event, { ticket, event: value })
        }
      )
      if (
        openFileInSidebar &&
        !event.sender.isDestroyed() &&
        controller.sessionFor(event.sender) === session &&
        service.instances.get(ticket)?.session === session
      )
        event.sender.send(
          PLUGIN_CHANNELS.openFileInSidebar,
          spaceId,
          openFileInSidebar
        )
      if (
        request &&
        typeof request === "object" &&
        "method" in request &&
        (request.method === "extension.ready" ||
          (request.method === "view.ready" &&
            !service.instances.get(ticket)?.extension)) &&
        "result" in result.response
      ) {
        const instance = service.instances.get(ticket)
        const pending = instance && pendingReloads.get(instance.hash)
        if (pending) {
          pending.owners.delete(owner)
          if (!pending.owners.size) {
            clearTimeout(pending.timer)
            pendingReloads.delete(instance!.hash)
          }
        }
      }
      return result
    }
  )
  ipcMain.handle(PLUGIN_CHANNELS.close, (event, ticket: unknown) => {
    const owner = caller(event)
    if (typeof ticket === "string") service.close(owner, ticket)
  })
  ipcMain.handle(
    PLUGIN_CHANNELS.revokeMicrophone,
    async (event, ticket: unknown) => {
      const owner = caller(event)
      if (typeof ticket !== "string" || !ticket)
        throw new PluginError("INVALID_REQUEST", "Invalid plugin ticket")
      await service.revokeMicrophone(
        owner,
        controller.requireSession(event.sender),
        ticket
      )
    }
  )
  return {
    agent: agentTools,
    async openPackage(filePath) {
      return previewPackage(filePath)
    },
    async publishPackage(hash: string, viewId: string): Promise<Uint8Array> {
      const pkg = await store.read(hash)
      const view = pkg.manifest.views?.find((view) => view.id === viewId)
      if (!view || !isPublishableFileView(pkg.manifest, view))
        throw new Error(
          "Choose a read-only file View using plugin API 3.0.0 without local workspace, settings, storage, connections, or View capabilities"
        )
      return encodePackage(pkg.manifest, pkg.modules, pkg.resources)
    },
    close() {
      decoder.close()
      for (const request of githubPreviews.values()) request.abort()
      githubPreviews.clear()
      preparedPackages.clear()
      stopLocale()
      controller.pluginSpaceOpened = undefined
      controller.pluginSpaceClosed = undefined
      controller.canLoadPluginFrame = undefined
      uninstallPermissions()
      backgrounds.close()
      sidecars.close()
      fileHooks.close()
      controller.fileHookRunner = undefined
      for (const channel of Object.values(PLUGIN_CHANNELS))
        ipcMain.removeHandler(channel)
      protocol.unhandle("eidos-plugin")
      for (const watcher of watchers.values()) void watcher.close()
      watchers.clear()
      for (const pending of pendingReloads.values()) clearTimeout(pending.timer)
      pendingReloads.clear()
      for (const owner of owners) service.closeOwner(owner)
      service.dispose()
    },
    async verifyPackagedSmoke() {
      // Check both catalog discovery and the packaged execution decoder.
      const bytes = encodePackage(
        {
          apiVersion: 1,
          id: "example.smoke",
          requires: { pluginApi: "3.0.0" },
          name: "Packaged smoke",
          version: "1.0.0",
          views: [
            {
              id: "text",
              title: "Text",
              kind: "file",
              capabilities: ["document"],
              entry: "./view.js",
            },
          ],
          placements: [
            {
              location: "file/open",
              view: "text",
              extensions: [".txt"],
            },
          ],
        },
        { "./view.js": "export default function mount() {}" }
      )
      const hash = await store.install(bytes)
      const restarted = new PluginStore(store.directory, (data) =>
        decoder.decode(data)
      )
      const listing = await restarted.list()
      if (listing.plugins[0]?.manifest.id !== "example.smoke")
        throw new Error("Packaged plugin discovery failed after restart")
      await restarted.read(hash)
    },
  }
}
