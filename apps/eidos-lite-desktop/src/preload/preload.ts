import { agentBridge } from "./agent"
import type { BrowserEvent } from "../shared/sidebar-browser"
import { contextBridge, ipcRenderer, webUtils } from "electron"
import { PLUGIN_CHANNELS, type BluetoothPickerState } from "../shared/plugins"
import type { TextSearchProgress } from "../shared/text-search"

import {
  EIDOS_LITE_MARKDOWN_IMAGE_BYTES_MAX,
  EIDOS_LITE_SYSTEM_LOCALE_ARGUMENT,
  IPC_CHANNELS,
  type EidosLiteApi,
  type EidosLiteClipboardCommand,
  type EidosLiteFileClipboardStatus,
  type EidosLiteAssetDataSource,
  type EidosLiteNavigationDirection,
  type EidosLitePreferences,
  type EidosLiteTerminalExit,
  type EidosLiteUpdateStatus,
  type EidosPublishProgress,
  type SyncAccountStatus,
  type EidosSyncProgress,
  type EidosSyncQueueStatus,
  type RuntimeCalls,
  type RuntimeMethod,
  type SpaceSnapshot,
} from "../shared/contracts"
import type { EidosLiteShortcutCommand } from "../shared/keyboard-shortcuts"
import type { FileEntry } from "@eidos.space/eidos-file"

const clipboardCommandListeners = new Set<
  (command: EidosLiteClipboardCommand) => boolean
>()
ipcRenderer.on(IPC_CHANNELS.clipboardCommand, (_event, command: unknown) => {
  if (command !== "cut" && command !== "copy" && command !== "paste") return
  for (const listener of clipboardCommandListeners)
    if (listener(command)) return
  void ipcRenderer.invoke(IPC_CHANNELS.textClipboardCommand, command)
})

const api: EidosLiteApi = {
  systemLocale: process.argv
    .find((argument) => argument.startsWith(EIDOS_LITE_SYSTEM_LOCALE_ARGUMENT))
    ?.slice(EIDOS_LITE_SYSTEM_LOCALE_ARGUMENT.length),
  setClipboardCommandState: (state) =>
    ipcRenderer.send(IPC_CHANNELS.clipboardCommandState, state),
  onClipboardCommand: (listener) => {
    clipboardCommandListeners.add(listener)
    return () => {
      clipboardCommandListeners.delete(listener)
    }
  },
  onBluetoothPicker: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      state: BluetoothPickerState | null
    ) => listener(state)
    ipcRenderer.on(PLUGIN_CHANNELS.bluetoothPicker, handler)
    return () =>
      ipcRenderer.removeListener(PLUGIN_CHANNELS.bluetoothPicker, handler)
  },
  bluetoothPickerAction: (id, action, deviceId) =>
    ipcRenderer.invoke(
      PLUGIN_CHANNELS.bluetoothPickerAction,
      id,
      action,
      deviceId
    ),
  getSparkStatus: (refresh) =>
    ipcRenderer.invoke(IPC_CHANNELS.sparkStatus, refresh),
  activateSpark: (licenseId) =>
    ipcRenderer.invoke(IPC_CHANNELS.sparkActivate, licenseId),
  deactivateSpark: () => ipcRenderer.invoke(IPC_CHANNELS.sparkDeactivate),
  openSpark: () => ipcRenderer.invoke(IPC_CHANNELS.sparkOpen),
  createPluginFile: (key, parent, name) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.createFile, key, parent, name),
  pluginSettings: (id) => ipcRenderer.invoke(PLUGIN_CHANNELS.settings, id),
  setPluginSetting: (id, key, value) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.setSetting, id, key, value),
  openPluginTable: (key, tableId, viewId) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.table, key, tableId, viewId),
  setFormatterContext: (path, version) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.formatterContext, path, version),
  setDefaultFormatter: (extension, formatter) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.defaultFormatter, extension, formatter),
  invokePluginFormatter: (ticket, formatter, path, draft, version) =>
    ipcRenderer.invoke(
      PLUGIN_CHANNELS.formatter,
      ticket,
      formatter,
      path,
      draft,
      version
    ),
  setPluginShortcuts: (bindings) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.shortcuts, bindings),
  onPluginShortcut: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, binding: string) =>
      listener(binding)
    ipcRenderer.on(PLUGIN_CHANNELS.shortcut, handler)
    return () => ipcRenderer.removeListener(PLUGIN_CHANNELS.shortcut, handler)
  },
  listPlugins: () => ipcRenderer.invoke(PLUGIN_CHANNELS.list),
  openPluginPage: (key, route, result) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.page, key, route, result),
  openPluginExplorer: (key, state) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.explorer, key, state),
  setPluginExplorer: (key) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.selectExplorer, key),
  openPluginExtension: (id, table) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.extension, id, table),
  pluginConnection: (ticket, connection, operation, value, invocation) =>
    ipcRenderer.invoke(
      PLUGIN_CHANNELS.connection,
      ticket,
      connection,
      operation,
      value,
      invocation
    ),
  invokePluginAction: (ticket, action, path, draft) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.invoke, ticket, action, path, draft),
  installPlugin: (development) =>
    development === true
      ? ipcRenderer.invoke(PLUGIN_CHANNELS.install, true)
      : ipcRenderer.invoke(PLUGIN_CHANNELS.previewPackage),
  installDroppedPlugin: (file) => {
    const source = webUtils.getPathForFile(file)
    if (!source) return Promise.reject(new Error("Invalid plugin file"))
    return ipcRenderer.invoke(PLUGIN_CHANNELS.previewPackage, source)
  },
  pluginMarketplace: (refresh) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.marketplace, refresh),
  pluginReadme: (id, locale, packageToken) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.readme, id, locale, packageToken),
  installMarketplacePlugin: (id) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.installMarketplace, id),
  previewGitHubPlugin: (url) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.previewGitHubPackage, url),
  cancelGitHubPluginPreview: () =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.cancelGitHubPackagePreview),
  onPluginInstallProgress: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      value: Parameters<typeof listener>[0]
    ) => listener(value)
    ipcRenderer.on(PLUGIN_CHANNELS.installProgress, handler)
    return () =>
      ipcRenderer.removeListener(PLUGIN_CHANNELS.installProgress, handler)
  },
  onPluginInstallIntent: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(PLUGIN_CHANNELS.installIntent, handler)
    return () =>
      ipcRenderer.removeListener(PLUGIN_CHANNELS.installIntent, handler)
  },
  getPluginInstallIntent: () =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.getInstallIntent),
  acknowledgePluginInstallIntent: (sequence) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.acknowledgeInstallIntent, sequence),
  installPreparedPlugin: (token) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.installPrepared, token),
  getPluginPackagePreviews: () =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.packagePreviews),
  getPluginInstallTasks: () => ipcRenderer.invoke(PLUGIN_CHANNELS.installTasks),
  onPluginInstallTasks: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      tasks: Parameters<typeof listener>[0]
    ) => listener(tasks)
    ipcRenderer.on(PLUGIN_CHANNELS.installTasksChanged, handler)
    return () =>
      ipcRenderer.removeListener(PLUGIN_CHANNELS.installTasksChanged, handler)
  },
  uninstallPlugin: (id) => ipcRenderer.invoke(PLUGIN_CHANNELS.uninstall, id),
  setPluginEnabled: (id, enabled) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.enable, id, enabled),
  selectPluginTheme: (id) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.selectTheme, id),
  setPluginDefault: (extension, editor) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.associate, extension, editor),
  openSpaceFileEditorSettings: (extension) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.openSpaceFileEditorSettings, extension),
  getSpaceFileEditorSettings: () =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.getSpaceFileEditorSettings),
  setSpaceFileEditorDefault: (contextId, extension, editor) =>
    ipcRenderer.invoke(
      PLUGIN_CHANNELS.setSpaceFileEditorDefault,
      contextId,
      extension,
      editor
    ),
  resetSpacePluginEditorDefaults: (spaceId, pluginId) =>
    ipcRenderer.invoke(
      PLUGIN_CHANNELS.resetSpaceEditorDefaults,
      spaceId,
      pluginId
    ),
  pluginEditors: (path) => ipcRenderer.invoke(PLUGIN_CHANNELS.editors, path),
  reportFileOpened: (spaceId, path) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.fileOpened, spaceId, path),
  openPluginEditor: (path, explicit, draft) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.open, path, explicit, draft),
  onPluginEvent: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      value: Parameters<typeof listener>[0]
    ) => listener(value)
    ipcRenderer.on(PLUGIN_CHANNELS.event, handler)
    return () => ipcRenderer.removeListener(PLUGIN_CHANNELS.event, handler)
  },
  onPluginOpenFileInSidebar: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      spaceId: string,
      relativePath: string
    ) => listener(spaceId, relativePath)
    ipcRenderer.on(PLUGIN_CHANNELS.openFileInSidebar, handler)
    return () =>
      ipcRenderer.removeListener(PLUGIN_CHANNELS.openFileInSidebar, handler)
  },
  pluginRequest: (ticket, request) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.request, ticket, request),
  closePluginEditor: (ticket) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.close, ticket),
  revokePluginMicrophone: (ticket) =>
    ipcRenderer.invoke(PLUGIN_CHANNELS.revokeMicrophone, ticket),
  onTextDraftPrepareClose: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, token: string) =>
      listener(token)
    ipcRenderer.on(IPC_CHANNELS.textDraftPrepareClose, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.textDraftPrepareClose, handler)
  },
  onSyncPrepareMaterialization: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      token: string,
      spaceId: string
    ) => listener(token, spaceId)
    ipcRenderer.on(IPC_CHANNELS.syncPrepareMaterialization, handler)
    return () =>
      ipcRenderer.removeListener(
        IPC_CHANNELS.syncPrepareMaterialization,
        handler
      )
  },
  onSyncReleaseMaterialization: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, token: string) =>
      listener(token)
    ipcRenderer.on(IPC_CHANNELS.syncReleaseMaterialization, handler)
    return () =>
      ipcRenderer.removeListener(
        IPC_CHANNELS.syncReleaseMaterialization,
        handler
      )
  },
  replySyncMaterialization: (token, allowed) =>
    ipcRenderer.send(IPC_CHANNELS.syncMaterializationReply, token, allowed),
  onTextDraftReleaseClose: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(IPC_CHANNELS.textDraftReleaseClose, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.textDraftReleaseClose, handler)
  },
  replyTextDraftClose: (token, allowed) =>
    ipcRenderer.send(IPC_CHANNELS.textDraftCloseReply, token, allowed),
  chooseTextDraftClose: (paths) =>
    ipcRenderer.invoke(IPC_CHANNELS.textDraftCloseChoice, paths),
  saveTextDraftCopy: (relativePath, content) =>
    ipcRenderer.invoke(IPC_CHANNELS.textDraftSaveCopy, relativePath, content),
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.appInfo),
  getPreferences: () => ipcRenderer.invoke(IPC_CHANNELS.preferencesGet),
  updatePreferences: (patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.preferencesUpdate, patch),
  chooseDefaultSpaceLocation: () =>
    ipcRenderer.invoke(IPC_CHANNELS.preferencesChooseSpaceLocation),
  onPreferencesChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      preferences: EidosLitePreferences
    ) => listener(preferences)
    ipcRenderer.on(IPC_CHANNELS.preferencesChanged, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.preferencesChanged, handler)
  },
  getUpdateStatus: () => ipcRenderer.invoke(IPC_CHANNELS.updateStatus),
  onUpdateStatusChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      status: EidosLiteUpdateStatus
    ) => listener(status)
    ipcRenderer.on(IPC_CHANNELS.updateChanged, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.updateChanged, handler)
  },
  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.updateCheck),
  downloadUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.updateDownload),
  restartToInstallUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.updateInstall),
  openSettings: (page) => ipcRenderer.invoke(IPC_CHANNELS.settingsOpen, page),
  onSettingsNavigate: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      page: "devices" | "account-sync" | "files" | "models" | "experimental"
    ) => listener(page)
    ipcRenderer.on(IPC_CHANNELS.settingsNavigate, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.settingsNavigate, handler)
  },
  onSettingsSpaceFileEditorsChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(IPC_CHANNELS.settingsSpaceFileEditorsChanged, handler)
    return () =>
      ipcRenderer.removeListener(
        IPC_CHANNELS.settingsSpaceFileEditorsChanged,
        handler
      )
  },
  openWhatsNew: () => ipcRenderer.invoke(IPC_CHANNELS.whatsNewOpen),
  openWhatsNewRelease: () => ipcRenderer.invoke(IPC_CHANNELS.whatsNewRelease),
  onWhatsNew: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(IPC_CHANNELS.whatsNewShow, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.whatsNewShow, handler)
  },
  openSettingsDestination: (destination) =>
    ipcRenderer.invoke(IPC_CHANNELS.settingsOpenDestination, destination),
  openFileProperties: (path) =>
    ipcRenderer.invoke(IPC_CHANNELS.filePropertiesOpen, path),
  getBasicFileProperties: (path) =>
    ipcRenderer.invoke(IPC_CHANNELS.getBasicFileProperties, path),
  selectFileProperties: (path) =>
    ipcRenderer.invoke(IPC_CHANNELS.filePropertiesSelect, path),
  getFilePropertiesTarget: () =>
    ipcRenderer.invoke(IPC_CHANNELS.filePropertiesTarget),
  resizeFileProperties: (height) =>
    ipcRenderer.invoke(IPC_CHANNELS.filePropertiesResize, height),
  getFilePropertiesIcon: () =>
    ipcRenderer.invoke(IPC_CHANNELS.filePropertiesIcon),
  onFilePropertiesChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, path: string | null) =>
      listener(path)
    ipcRenderer.on(IPC_CHANNELS.filePropertiesChanged, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.filePropertiesChanged, handler)
  },
  onFilePropertiesPrepareClose: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, token: string) =>
      listener(token)
    ipcRenderer.on(IPC_CHANNELS.filePropertiesPrepareClose, handler)
    return () =>
      ipcRenderer.removeListener(
        IPC_CHANNELS.filePropertiesPrepareClose,
        handler
      )
  },
  replyFilePropertiesClose: (token, allowed) =>
    ipcRenderer.send(IPC_CHANNELS.filePropertiesCloseReply, token, allowed),
  getDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.diagnostics),
  copyDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.copyDiagnostics),
  readClipboardText: () => ipcRenderer.invoke(IPC_CHANNELS.clipboardReadText),
  writeClipboardText: (text) =>
    ipcRenderer.invoke(IPC_CHANNELS.clipboardWriteText, text),
  writeClipboardImage: (bytes) =>
    ipcRenderer.invoke(IPC_CHANNELS.clipboardWriteImage, bytes),
  openExternalUrl: (uri) =>
    ipcRenderer.invoke(IPC_CHANNELS.openExternalUrl, uri),
  openSpace: () => ipcRenderer.invoke(IPC_CHANNELS.openSpace),
  newSpace: () => ipcRenderer.invoke(IPC_CHANNELS.newSpace),
  listRecentSpaces: () => ipcRenderer.invoke(IPC_CHANNELS.recentSpaces),
  openRecentSpace: (id) => ipcRenderer.invoke(IPC_CHANNELS.openRecentSpace, id),
  removeRecentSpace: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.removeRecentSpace, id),
  getSpace: (initial) => ipcRenderer.invoke(IPC_CHANNELS.getSpace, initial),
  refreshSpace: () => ipcRenderer.invoke(IPC_CHANNELS.refreshSpace),
  refreshExplorer: () => ipcRenderer.invoke(IPC_CHANNELS.refreshExplorer),
  loadSpaceDirectory: (relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.loadSpaceDirectory, relativePath),
  searchSpacePaths: (query, limit, includeDirectories) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.searchPaths,
      query,
      limit,
      includeDirectories
    ),
  filterSpaceFiles: (
    filter,
    directory,
    respectGitignore,
    calendarExecution,
    scope
  ) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.filterFiles,
      filter,
      directory,
      respectGitignore,
      calendarExecution,
      scope
    ),
  getExplorerFilterFields: (consumer?: {
    calendarQueryVersion: 2
    calendarWindowVersion?: 1
  }) => ipcRenderer.invoke(IPC_CHANNELS.explorerFilterFields, consumer),
  listExplorerFiles: (query) =>
    ipcRenderer.invoke(IPC_CHANNELS.listExplorerFiles, query),
  getExplorerFileThumbnail: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.explorerFileThumbnail, request),
  getExplorerEidosSummary: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.explorerFileSummary, request),
  searchSpaceText: (requestId, query, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.searchText, requestId, query, options),
  cancelTextSearch: (requestId) =>
    ipcRenderer.invoke(IPC_CHANNELS.cancelTextSearch, requestId),
  onTextSearchProgress: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      progress: TextSearchProgress
    ) => listener(progress)
    ipcRenderer.on(IPC_CHANNELS.searchTextProgress, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.searchTextProgress, handler)
  },
  searchMarkdownNotes: (query, limit) =>
    ipcRenderer.invoke(IPC_CHANNELS.searchMarkdownNotes, query, limit),
  onSpaceChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: SpaceSnapshot) =>
      listener(value)
    ipcRenderer.on(IPC_CHANNELS.spaceChanged, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.spaceChanged, handler)
  },
  onNavigationCommand: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      direction: EidosLiteNavigationDirection
    ) => listener(direction)
    ipcRenderer.on(IPC_CHANNELS.navigationCommand, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.navigationCommand, handler)
  },
  onWorkspaceShortcutCommand: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      command: EidosLiteShortcutCommand | "close-workspace-tab"
    ) => listener(command)
    ipcRenderer.on(IPC_CHANNELS.workspaceShortcutCommand, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.workspaceShortcutCommand, handler)
  },
  ...agentBridge,
  listTerminalShells: () => ipcRenderer.invoke(IPC_CHANNELS.terminalShells),
  startTerminal: (cols, rows) =>
    ipcRenderer.invoke(IPC_CHANNELS.terminalStart, cols, rows),
  writeTerminal: (sessionId, data) =>
    ipcRenderer.send(IPC_CHANNELS.terminalWrite, sessionId, data),
  writeTerminalPath: (sessionId, relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.terminalWritePath, sessionId, relativePath),
  resizeTerminal: (sessionId, cols, rows) =>
    ipcRenderer.send(IPC_CHANNELS.terminalResize, sessionId, cols, rows),
  closeTerminal: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.terminalClose, sessionId),
  onTerminalData: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      sessionId: string,
      data: string
    ) => listener(sessionId, data)
    ipcRenderer.on(IPC_CHANNELS.terminalData, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.terminalData, handler)
  },
  onTerminalExit: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      exit: EidosLiteTerminalExit
    ) => listener(exit)
    ipcRenderer.on(IPC_CHANNELS.terminalExit, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.terminalExit, handler)
  },
  takeLaunchEidosFile: () => ipcRenderer.invoke(IPC_CHANNELS.takeLaunchFile),
  onLaunchEidosFileAvailable: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(IPC_CHANNELS.launchFileAvailable, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.launchFileAvailable, handler)
  },
  openEidosFile: (relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.openFile, relativePath),
  previewTextFile: (relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.previewTextFile, relativePath),
  browserCommand: (command) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserCommand, command),
  onBrowserEvent: (callback) => {
    const handler = (_: Electron.IpcRendererEvent, event: BrowserEvent) =>
      callback(event)
    ipcRenderer.on(IPC_CHANNELS.browserEvent, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.browserEvent, handler)
    }
  },
  listBrowserExternalProfiles: () =>
    ipcRenderer.invoke(IPC_CHANNELS.browserListExternalProfiles),
  requestBrowserProfileAccess: (source) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserRequestProfileAccess, source),
  openBrowserPrivacySettings: () =>
    ipcRenderer.invoke(IPC_CHANNELS.browserOpenBrowserPrivacySettings),
  importBrowserCookies: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserImportCookies, request),
  importBrowserCookieText: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserImportCookieText, request),
  clearBrowserSiteData: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserClearSiteData, request),
  translationModels: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.translationModels, request),
  onTranslationProgress: (listener) => {
    const handler = (
      _: Electron.IpcRendererEvent,
      progress: Parameters<typeof listener>[0]
    ) => listener(progress)
    ipcRenderer.on(IPC_CHANNELS.translationProgress, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.translationProgress, handler)
    }
  },
  browserTranslation: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserTranslation, request),
  openHtmlPreview: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.htmlPreviewOpen, request),
  onHtmlPreviewPointerDown: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(IPC_CHANNELS.htmlPreviewPointerDown, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.htmlPreviewPointerDown, handler)
  },
  reloadHtmlPreview: (previewId) =>
    ipcRenderer.invoke(IPC_CHANNELS.htmlPreviewReload, previewId),
  closeHtmlPreview: (previewId) =>
    ipcRenderer.invoke(IPC_CHANNELS.htmlPreviewClose, previewId),
  saveTextFile: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveTextFile, request),
  importMarkdownImage: async (relativePath, file) => {
    if (file.size === 0 || file.size > EIDOS_LITE_MARKDOWN_IMAGE_BYTES_MAX) {
      throw new Error("Markdown images must be between 1 byte and 64 MiB")
    }
    return ipcRenderer.invoke(IPC_CHANNELS.importMarkdownImage, {
      relativePath,
      name: file.name,
      data: new Uint8Array(await file.arrayBuffer()),
    })
  },
  importMarkdownFile: async (relativePath, file) => {
    if (file.size === 0 || file.size > EIDOS_LITE_MARKDOWN_IMAGE_BYTES_MAX) {
      throw new Error("Markdown attachments must be between 1 byte and 64 MiB")
    }
    return ipcRenderer.invoke(IPC_CHANNELS.importMarkdownFile, {
      relativePath,
      name: file.name,
      data: new Uint8Array(await file.arrayBuffer()),
    })
  },
  resolveMarkdownImage: (relativePath, markdownUrl) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.resolveMarkdownImage,
      relativePath,
      markdownUrl
    ),
  resolveMarkdownLink: (owner, href) =>
    ipcRenderer.invoke(IPC_CHANNELS.resolveMarkdownLink, owner, href),
  openMarkdownLink: (owner, href) =>
    ipcRenderer.invoke(IPC_CHANNELS.openMarkdownLink, owner, href),
  inspectEidosFileIssue: (relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.inspectFileIssue, relativePath),
  closeEidosFile: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.closeFile, sessionId),
  openFileMetadata: (directory) =>
    ipcRenderer.invoke(IPC_CHANNELS.openFileMetadata, directory),
  refreshFileMetadata: () =>
    ipcRenderer.invoke(IPC_CHANNELS.refreshFileMetadata),
  createEidosFile: (parentRelativePath, name, template, contentFieldName) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.createEidosFile,
      parentRelativePath,
      name,
      template,
      contentFieldName
    ),
  createTextFile: (parentRelativePath, name) =>
    ipcRenderer.invoke(IPC_CHANNELS.createTextFile, parentRelativePath, name),
  createFolder: (parentRelativePath, name) =>
    ipcRenderer.invoke(IPC_CHANNELS.createFolder, parentRelativePath, name),
  renamePath: (relativePath, name) =>
    ipcRenderer.invoke(IPC_CHANNELS.renamePath, relativePath, name),
  movePath: (relativePath, targetDirectory) =>
    ipcRenderer.invoke(IPC_CHANNELS.movePath, relativePath, targetDirectory),
  movePaths: (relativePaths, targetDirectory, clipboard) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.movePaths,
      relativePaths,
      targetDirectory,
      clipboard
    ),
  copyPath: (relativePath, targetDirectory, clipboard) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.copyPath,
      relativePath,
      targetDirectory,
      clipboard
    ),
  preparePathClipboard: (relativePaths, mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.preparePathClipboard, relativePaths, mode),
  isPathClipboardCurrent: (token) =>
    ipcRenderer.invoke(IPC_CHANNELS.isPathClipboardCurrent, token),
  cancelPathClipboard: () => ipcRenderer.send(IPC_CHANNELS.cancelPathClipboard),
  onFileClipboardStatus: (listener) => {
    let active = true
    let sequence = -1
    const receive = (value: EidosLiteFileClipboardStatus | null) => {
      if (active && value && value.sequence > sequence) {
        sequence = value.sequence
        listener(value)
      }
    }
    const handler = (
      _event: Electron.IpcRendererEvent,
      value: EidosLiteFileClipboardStatus
    ) => receive(value)
    ipcRenderer.on(IPC_CHANNELS.fileClipboardStatus, handler)
    void ipcRenderer
      .invoke(IPC_CHANNELS.fileClipboardStatus)
      .then(receive)
      .catch(() => undefined)
    return () => {
      active = false
      ipcRenderer.removeListener(IPC_CHANNELS.fileClipboardStatus, handler)
    }
  },
  deletePath: (relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.deletePath, relativePath),
  importFiles: (targetDirectory) =>
    ipcRenderer.invoke(IPC_CHANNELS.importFiles, targetDirectory),
  importDroppedFiles: (files, targetDirectory) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.importDroppedFiles,
      files.map((file) => webUtils.getPathForFile(file)),
      targetDirectory
    ),
  selectEidosFileAssets: (sessionId) =>
    ipcRenderer.invoke(IPC_CHANNELS.selectEidosFileAssets, sessionId),
  importDroppedEidosFileAssets: async (sessionId, files, source) => {
    if (files.length === 0) return []
    const importedByIndex: (FileEntry | null)[] = files.map(() => null)
    const sourcePaths: string[] = []
    const pathIndexes: number[] = []
    const dataSources: EidosLiteAssetDataSource[] = []
    const dataIndexes: number[] = []
    for (const [index, file] of files.entries()) {
      const sourcePath = webUtils.getPathForFile(file)
      if (sourcePath) {
        pathIndexes.push(index)
        sourcePaths.push(sourcePath)
      } else {
        dataIndexes.push(index)
        dataSources.push({
          name: file.name,
          data: new Uint8Array(await file.arrayBuffer()),
          ...(source ? { source } : {}),
        })
      }
    }
    const [pathEntries, dataEntries] = await Promise.all([
      sourcePaths.length > 0
        ? ipcRenderer.invoke(
            IPC_CHANNELS.importEidosFileAssets,
            sessionId,
            sourcePaths
          )
        : Promise.resolve<FileEntry[]>([]),
      dataSources.length > 0
        ? ipcRenderer.invoke(
            IPC_CHANNELS.importEidosFileAssetData,
            sessionId,
            dataSources
          )
        : Promise.resolve<FileEntry[]>([]),
    ])
    pathIndexes.forEach((fileIndex, position) => {
      importedByIndex[fileIndex] = pathEntries[position] ?? null
    })
    dataIndexes.forEach((fileIndex, position) => {
      importedByIndex[fileIndex] = dataEntries[position] ?? null
    })
    return importedByIndex.filter((entry): entry is FileEntry => entry !== null)
  },
  acquireRemoteEidosFileAsset: (sessionId, uri, name) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.acquireRemoteEidosFileAsset,
      sessionId,
      uri,
      name
    ),
  resolveEidosFileAsset: (sessionId, entryId, purpose, thumbnailSize) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.resolveEidosFileAsset,
      sessionId,
      entryId,
      purpose,
      thumbnailSize
    ),
  resolveEidosFileUrlImage: (sessionId, uri, purpose) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.resolveEidosFileUrlImage,
      sessionId,
      uri,
      purpose
    ),
  releaseEidosFileAsset: (sessionId, leaseId) =>
    ipcRenderer.invoke(IPC_CHANNELS.releaseEidosFileAsset, sessionId, leaseId),
  activateEidosFileAsset: (sessionId, leaseId, action) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.activateEidosFileAsset,
      sessionId,
      leaseId,
      action
    ),
  selectCsvFile: () => ipcRenderer.invoke(IPC_CHANNELS.selectCsv),
  releaseCsvFile: (token) => ipcRenderer.invoke(IPC_CHANNELS.releaseCsv, token),
  saveCsvFile: (suggestedName, bytes) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveCsv, suggestedName, bytes),
  callRuntime: <M extends RuntimeMethod>(
    sessionId: string,
    method: M,
    args: RuntimeCalls[M]["args"],
    consumer?: { calendarQueryVersion?: 2; calendarWindowVersion?: 1 }
  ) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.runtimeCall,
      sessionId,
      method,
      args,
      consumer
    ),
  enableVersioning: () => ipcRenderer.invoke(IPC_CHANNELS.enableVersioning),
  getSpaceIgnoreRules: () =>
    ipcRenderer.invoke(IPC_CHANNELS.spaceIgnoreRulesGet),
  saveSpaceIgnoreRules: (rules) =>
    ipcRenderer.invoke(IPC_CHANNELS.spaceIgnoreRulesSave, rules),
  createCheckpoint: (message, paths) =>
    ipcRenderer.invoke(IPC_CHANNELS.createCheckpoint, message, paths),
  getVersionChanges: (limit, after) =>
    ipcRenderer.invoke(IPC_CHANNELS.versionChanges, limit, after),
  getFileHistory: (path, cursor) =>
    ipcRenderer.invoke(IPC_CHANNELS.fileHistory, path, cursor),
  restoreTextVersion: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.restoreTextVersion, request),
  getVersionHistory: (limit, after) =>
    ipcRenderer.invoke(IPC_CHANNELS.versionHistory, limit, after),
  getVersionDiff: (commitId, parentId, limit, after) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.versionDiff,
      commitId,
      parentId,
      limit,
      after
    ),
  getVersionPathDiff: (relativePath, commitId, parentId, tableName, rowAfter) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.versionPathDiff,
      relativePath,
      commitId,
      parentId,
      tableName,
      rowAfter
    ),
  cancelVersionReads: () => ipcRenderer.invoke(IPC_CHANNELS.versionCancel),
  getTrackedIgnoredPaths: (limit, after) =>
    ipcRenderer.invoke(IPC_CHANNELS.trackedIgnoredPaths, limit, after),
  untrackIgnoredPaths: (expectedHead) =>
    ipcRenderer.invoke(IPC_CHANNELS.untrackIgnoredPaths, expectedHead),
  getVersionTextDiff: (commitId, parentId, relativePath, previousPath) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.versionTextDiff,
      commitId,
      parentId,
      relativePath,
      previousPath
    ),
  getWorkingTextDiff: (expectedHead, relativePath, previousPath) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.versionWorkingTextDiff,
      expectedHead,
      relativePath,
      previousPath
    ),
  discardWorkingChanges: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.discardWorkingChanges, request),
  restoreCheckpoint: (commitId, expectedHead) =>
    ipcRenderer.invoke(IPC_CHANNELS.restoreCheckpoint, commitId, expectedHead),
  getAccountStatus: () => ipcRenderer.invoke(IPC_CHANNELS.accountStatus),
  onAccountChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      status: SyncAccountStatus
    ) => listener(status)
    ipcRenderer.on(IPC_CHANNELS.accountChanged, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.accountChanged, handler)
  },
  getSyncStatus: (selection) =>
    selection === undefined
      ? ipcRenderer.invoke(IPC_CHANNELS.syncStatus)
      : ipcRenderer.invoke(IPC_CHANNELS.syncStatus, selection),
  listCustomSyncServers: () =>
    ipcRenderer.invoke(IPC_CHANNELS.syncCustomServers),
  saveCustomSyncServer: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncCustomServerSave, input),
  removeCustomSyncServer: (serverId) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncCustomServerRemove, serverId),
  listCustomSyncRepositories: (serverId) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncCustomRepositories, serverId),
  beginSyncSignIn: () => ipcRenderer.invoke(IPC_CHANNELS.syncSignIn),
  signOutSync: () => ipcRenderer.invoke(IPC_CHANNELS.syncSignOut),
  getSyncPreflight: () => ipcRenderer.invoke(IPC_CHANNELS.syncPreflight),
  enableSync: (approval, encryption, selection) =>
    selection === undefined
      ? ipcRenderer.invoke(IPC_CHANNELS.syncEnable, approval, encryption)
      : ipcRenderer.invoke(
          IPC_CHANNELS.syncEnable,
          approval,
          encryption,
          selection
        ),
  disconnectSync: (switchTarget) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncDisconnect, switchTarget),
  unlockSync: (encryption) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncUnlock, encryption),
  forgetSyncUnlock: () => ipcRenderer.invoke(IPC_CHANNELS.syncForgetUnlock),
  getSyncPasswordSettings: () =>
    ipcRenderer.invoke(IPC_CHANNELS.syncPasswordSettings),
  saveDefaultSyncPassword: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncPasswordSave, input),
  forgetDefaultSyncPassword: () =>
    ipcRenderer.invoke(IPC_CHANNELS.syncPasswordForget),
  listSyncRepositories: () => ipcRenderer.invoke(IPC_CHANNELS.syncRepositories),
  manageSyncRepository: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncManageRepository, request),
  cloneSyncRepository: (remoteUrl, displayName, encryption, selection) =>
    selection === undefined
      ? ipcRenderer.invoke(
          IPC_CHANNELS.syncClone,
          remoteUrl,
          displayName,
          encryption
        )
      : ipcRenderer.invoke(
          IPC_CHANNELS.syncClone,
          remoteUrl,
          displayName,
          encryption,
          selection
        ),
  runSync: (action = "fetch", expectedSpaceId) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncRun, action, expectedSpaceId),
  peerSync: (action, deviceId) =>
    ipcRenderer.invoke(IPC_CHANNELS.peerSync, action, deviceId),
  onSyncProgress: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      value: EidosSyncProgress
    ) => listener(value)
    ipcRenderer.on(IPC_CHANNELS.syncProgress, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.syncProgress, handler)
  },
  getSyncQueueStatus: () => ipcRenderer.invoke(IPC_CHANNELS.syncQueueStatus),
  setSyncDraftState: (spaceId, pending) =>
    ipcRenderer.send(IPC_CHANNELS.syncDraftState, spaceId, pending),
  onSyncQueueChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      value: EidosSyncQueueStatus
    ) => listener(value)
    ipcRenderer.on(IPC_CHANNELS.syncQueueChanged, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.syncQueueChanged, handler)
  },
  copyLocalRecoverySpace: () =>
    ipcRenderer.invoke(IPC_CHANNELS.syncRecoverLocal),
  cloneHostedRecoverySpace: (encryption) =>
    encryption === undefined
      ? ipcRenderer.invoke(IPC_CHANNELS.syncRecoverHosted)
      : ipcRenderer.invoke(IPC_CHANNELS.syncRecoverHosted, encryption),
  getSyncMergeStatus: () => ipcRenderer.invoke(IPC_CHANNELS.syncMergeStatus),
  planSyncMerge: () => ipcRenderer.invoke(IPC_CHANNELS.syncMergePlan),
  applySyncMerge: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeApply, request),
  listSyncMergePaths: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergePaths, request),
  listSyncMergeConflicts: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeConflicts, request),
  readSyncMergeVersion: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeVersion, request),
  diffSyncMergeSqlite: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeSqliteDiff, request),
  readSyncMergeSqlitePreview: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeSqlitePreview, request),
  resolveSyncMergePath: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeResolvePath, request),
  readSyncMergeSchemaPlan: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeSchemaPlan, request),
  resolveSyncMergeSchema: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeResolveSchema, request),
  combineSyncMergePath: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeCombinePath, request),
  resolveSyncMergeRow: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeResolveRow, request),
  resolveSyncMergeCell: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeResolveCell, request),
  resolveSyncMergeTable: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeResolveTable, request),
  unresolveSyncMergePath: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeUnresolvePath, request),
  writeSyncMergeText: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeWriteText, request),
  continueSyncMerge: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeContinue, request),
  abortSyncMerge: (stateToken) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncMergeAbort, stateToken),
  openSyncHelp: (destination) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncOpenHelp, destination),
  publishFile: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.publishRun, request),
  getPublishAccountStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.publishAccountStatus),
  managePublish: (command) =>
    ipcRenderer.invoke(IPC_CHANNELS.publishManagement, command),
  collectPublishedForm: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.publishCollectRun, request),
  listPublicationBindings: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.publishBindingsList, request),
  onPublishProgress: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      value: EidosPublishProgress
    ) => listener(value)
    ipcRenderer.on(IPC_CHANNELS.publishProgress, handler)
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.publishProgress, handler)
  },
  revealPath: (relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.revealPath, relativePath),
  openPath: (relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.openPath, relativePath),
  copyPathText: (relativePath, mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.copyPathText, relativePath, mode),
}

contextBridge.exposeInMainWorld("eidosLite", Object.freeze(api))
