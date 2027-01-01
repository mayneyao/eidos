import {
  parseModelCall,
  type ModelCall,
  type ModelResult,
} from "../../shared/agent/plugin-ai"
import type { AgentContributions } from "../agent/plugins/agent-contributions"
import type { SpaceSession } from "../space/space-session"
import { eidosFilesRequest } from "./eidos-files"
import { activityStream } from "../agent/activity-stream"
import { viewResource } from "@eidos.space/plugin-runtime/view"
import { parseFileExport } from "@eidos.space/plugin-runtime/file-export"
import { resourcePath, resourceSource, resourceRect } from "./plugin-resources"
import type { ResourceSource } from "@eidos.space/plugin-sdk"
import type { PluginResourceContent } from "../../shared/plugins"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { PluginStorage } from "./plugin-storage"
import type { PluginBackgroundHost } from "./plugin-background"
import type { PluginSidecarHost, SidecarBinding } from "./plugin-sidecar"
import type { JsonValue } from "@eidos.space/plugin-sandbox"
import { readPluginNetwork } from "./plugin-network"
import { PluginFetch } from "./plugin-fetch"
import { usesWorkerFetch } from "@eidos.space/plugin-runtime/compatibility"
import { fileMetaPatch } from "./filemeta"
import {
  PLUGIN_PROTOCOL,
  PluginError,
  object,
  parseChange,
  parseRequest,
  type TextChange,
  type PluginEvent,
} from "@eidos.space/plugin-runtime/rpc"
import {
  WorkingCopyRegistry,
  type WorkingCopy,
} from "@eidos.space/plugin-runtime/working-copy"
import { Scope } from "@eidos.space/plugin-runtime/lifecycle"
import { viewHtml, sandboxCsp } from "@eidos.space/plugin-runtime/sandbox"
import {
  pluginLanguageData,
  localizePluginManifest,
} from "@eidos.space/plugin-runtime/i18n"
import type {
  PluginPackage,
  TextDocument,
  Disposable,
  ActionDeclaration,
  FormatterDeclaration,
  FileHookDeclaration,
  ViewCapability,
  ExplorerState,
  FileExportRequest,
  FileExportResult,
} from "@eidos.space/plugin-sdk"
import { extensionHtml } from "@eidos.space/plugin-runtime/extension-sandbox"
import type { PluginOpenResult, PluginRpcResult } from "../../shared/plugins"
import { normalizeMutableRelativePath } from "../space/space-paths"
import type { PluginStore } from "./plugin-store"
import { diskSnapshot, type PluginDocumentSession } from "./document-host"
import { PluginFileStreams } from "./plugin-file-streams"
import { declaresBrowserMicrophone } from "./plugin-execution-consent"
import {
  parsePluginInstanceUrl,
  type PluginMicrophoneAuthorization,
} from "./plugin-permissions"
import type { AsrService } from "../agent/asr/asr-service"
import { isTranslationLanguage } from "../../shared/translation"
import {
  MAX_TRANSLATION_TEXT_CHARS,
  prepareTranslationModels,
  translateLocal,
} from "../translation/service"
export type { PluginDocumentSession } from "./document-host"
interface Instance {
  viewId?: string
  standalonePage?: boolean
  microphone?: boolean
  microphoneEligible?: boolean
  microphoneScope?: AbortController
  revokedCsp?: string
  embedded?: boolean
  resources?: Map<
    string,
    {
      source: ResourceSource
      content?: PluginResourceContent
      loading?: boolean
    }
  >
  exporting?: boolean
  capabilities?: ViewCapability[]
  workspaceFiles?: boolean | { read?: boolean; write?: boolean }
  workspaceFileMeta?: { namespaces: string[]; write?: boolean }
  file?: {
    path: string
    name: string
    baseName: string
    extension: string
    mimeType?: string
    size: number
  }
  eidos?: boolean
  media?: boolean
  mediaPreviewUrl?: string
  agentDatabase?: boolean
  agentObserver?: boolean
  eidosFiles?: boolean
  tableModelRuns?: Map<string, Set<AbortController>>
  resultSession?: string
  draftSession?: string
  agentMetrics?: boolean
  sessionTitles?: boolean
  tableWritable?: boolean
  table?: { tableId: string; viewId: string }
  csp?: string
  mounted?: () => void
  extension?: {
    declarations: ActionDeclaration[]
    formatters: FormatterDeclaration[]
    hooks: FileHookDeclaration[]
    registeredFormatters: Set<string>
    registered: Set<string> | null
    ready: Promise<void>
    resolve(): void
    reject(error: Error): void
  }
  invocation?: {
    id: string
    access: "read" | "write"
    context: "workspace" | "document" | "file" | "table"
    contextVersion?: string
    path?: string
    scope: Scope
    copy?: WorkingCopy
    document?: TextDocument
    format?: { version: string; text: string; applying: boolean }
    finish(error?: Error): void
    waitForHostDialog(): () => void
  }
  owner: number
  session: PluginDocumentSession
  path?: string
  html: string
  resource: string
  scope: Scope
  copy?: WorkingCopy
  document?: TextDocument
  pluginId: string
  hash: string
  observations: Map<string, Disposable>
  pending: number
  ids: Set<string>
}
export class PluginService {
  private readonly backgroundGenerations = new Map<number, object>()
  locale = "en"
  private displayManifest(pkg: PluginPackage) {
    return localizePluginManifest(
      pkg.manifest,
      pluginLanguageData(pkg.manifest, pkg.resources),
      this.locale
    )
  }
  private readonly fetches = new PluginFetch()
  private readonly storage = new Map<string, PluginStorage>()
  private formatterContexts = new Map<
    number,
    { session: PluginDocumentSession; path: string | null; version: string }
  >()
  setFormatterContext(
    owner: number,
    session: PluginDocumentSession,
    path: string | null,
    version: string
  ) {
    this.formatterContexts.set(owner, { session, path, version })
    for (const instance of this.instances.values()) {
      const invocation = instance.invocation
      if (
        instance.owner === owner &&
        invocation?.contextVersion &&
        (instance.session !== session ||
          invocation.contextVersion !== version ||
          invocation.path !== path)
      )
        invocation.finish(
          new PluginError(
            "STALE_REVISION",
            "Document context changed during formatting; result discarded"
          )
        )
    }
  }
  readonly instances = new Map<string, Instance>()
  private readonly copies = new WorkingCopyRegistry()
  private readonly sessions = new WeakMap<PluginDocumentSession, string>()
  private readonly fileStreams = new PluginFileStreams()
  constructor(
    readonly store: PluginStore,
    private readonly onClose: (
      owner: number,
      ticket: string
    ) => void = () => {},
    private readonly exportFile?: (
      owner: number,
      input: FileExportRequest,
      authorize: () => Promise<void>
    ) => Promise<FileExportResult>,
    private readonly backgrounds?: PluginBackgroundHost,
    private readonly backgroundOwnerActive: (
      owner: number,
      space: string
    ) => boolean = () => true,
    private readonly sidecars?: PluginSidecarHost,
    private readonly agentTools?: AgentContributions,
    private readonly modelCall?: (
      call: ModelCall,
      signal: AbortSignal
    ) => Promise<ModelResult>,
    private readonly reviewModelImages?: (
      owner: number,
      plugin: string,
      detail: string
    ) => Promise<boolean>,
    private readonly asrService?: AsrService,
    private readonly translationEnabled: () =>
      | boolean
      | Promise<boolean> = () => false
  ) {}
  dispose(): void {
    this.fileStreams.dispose()
  }
  private resolveReadableFilePath(instance: Instance, rawPath: string): string {
    if (!rawPath.trim()) {
      throw new PluginError("INVALID_REQUEST", "Invalid file path")
    }
    const hasWorkspaceFiles =
      instance.workspaceFiles === true ||
      (typeof instance.workspaceFiles === "object" &&
        instance.workspaceFiles.read !== false)
    const activeFilePath = instance.invocation?.path || instance.path
    const isFileView = !!activeFilePath
    if (hasWorkspaceFiles) {
      try {
        return normalizeMutableRelativePath(rawPath)
      } catch {
        throw new PluginError("INVALID_REQUEST", "Invalid file path")
      }
    }
    if (isFileView) {
      const currentDir = path.dirname(activeFilePath)
      const filename = rawPath.startsWith("./") ? rawPath.slice(2) : rawPath
      if (/[\\/\u0000-\u001f]|\.\./.test(filename)) {
        throw new PluginError(
          "PERMISSION_DENIED",
          "Access outside file directory denied"
        )
      }
      return currentDir === "." ? filename : `${currentDir}/${filename}`
    }
    throw new PluginError(
      "PERMISSION_DENIED",
      "Workspace file access was not declared"
    )
  }
  private resolveWritableFilePath(instance: Instance, rawPath: string): string {
    if (!rawPath.trim()) {
      throw new PluginError("INVALID_REQUEST", "Invalid file path")
    }
    const contributionWritable = instance.invocation
      ? instance.invocation.access === "write"
      : instance.tableWritable === true
    const hasWorkspaceWrite =
      contributionWritable &&
      (instance.workspaceFiles === true ||
        (typeof instance.workspaceFiles === "object" &&
          instance.workspaceFiles.write === true))
    const activeFilePath = instance.invocation?.path || instance.path
    const isFileView = !!activeFilePath
    if (hasWorkspaceWrite) {
      try {
        return normalizeMutableRelativePath(rawPath)
      } catch {
        throw new PluginError("INVALID_REQUEST", "Invalid file path")
      }
    }
    if (isFileView && contributionWritable) {
      const currentDir = path.dirname(activeFilePath)
      const filename = rawPath.startsWith("./") ? rawPath.slice(2) : rawPath
      if (/[\\/\u0000-\u001f]|\.\./.test(filename)) {
        throw new PluginError(
          "PERMISSION_DENIED",
          "Access outside file directory denied"
        )
      }
      return currentDir === "." ? filename : `${currentDir}/${filename}`
    }
    throw new PluginError(
      "PERMISSION_DENIED",
      "Workspace write access was not declared"
    )
  }
  private async backgroundBinding(
    owner: number,
    space: string,
    pluginId: string,
    hash: string
  ) {
    const pkg = await this.store.read(hash)
    if (!pkg.manifest.background)
      throw new PluginError("PERMISSION_DENIED", "Background unavailable")
    const authorize = async () => {
      const current = await this.store.binding(pluginId, space)
      if (
        !current?.enabled ||
        current.hash !== hash ||
        !this.backgroundOwnerActive(owner, space)
      )
        throw new PluginError("PERMISSION_DENIED", "Background grant revoked")
    }
    await authorize()
    return {
      owner,
      space: space,
      hash: hash,
      manifest: this.displayManifest(pkg),
      code: pkg.modules[pkg.manifest.background.entry],
      authorize,
      storageRequest: async (
        method: string,
        params: unknown,
        assertActive: () => void
      ) => {
        if (!pkg.manifest.storage)
          throw new PluginError(
            "PERMISSION_DENIED",
            "Plugin storage not granted"
          )
        if (
          ["storage.readVersioned", "storage.compareAndWrite"].includes(
            method
          ) &&
          !pkg.manifest.storage.atomic
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Atomic storage not granted"
          )
        let storage = this.storage.get(pluginId)
        if (!storage) {
          storage = new PluginStorage(
            path.join(this.store.directory, "data", pluginId)
          )
          this.storage.set(pluginId, storage)
        }
        return storage.request(
          method,
          params,
          pkg.manifest.storage.maxBytes,
          assertActive
        )
      },
    }
  }
  async autoStartBackgrounds(owner: number, space: string, pluginId?: string) {
    let generation = this.backgroundGenerations.get(owner)
    if (!generation) {
      generation = {}
      this.backgroundGenerations.set(owner, generation)
    }
    const active = () => this.backgroundGenerations.get(owner) === generation
    const listing = await this.store.list(space)
    for (const plugin of listing.plugins) {
      if (!active()) return
      if (
        !plugin.enabled ||
        !plugin.manifest.background?.autoStart ||
        (pluginId && plugin.manifest.id !== pluginId)
      )
        continue
      try {
        const binding = await this.backgroundBinding(
          owner,
          space,
          plugin.manifest.id,
          plugin.hash
        )
        if (!active()) return
        await this.backgrounds?.start(binding)
      } catch (error) {
        console.warn(
          "Could not auto-start plugin background",
          plugin.manifest.id,
          error
        )
      }
    }
  }
  private armMount(owner: number, ticket: string) {
    const instance = this.instances.get(ticket)!
    const timer = setTimeout(() => this.close(owner, ticket), 10000)
    instance.mounted = () => clearTimeout(timer)
    instance.scope.subscriptions.add({ dispose: instance.mounted })
  }
  async openExtension(
    owner: number,
    session: PluginDocumentSession,
    id: string,
    table?: { tableId: string; viewId: string }
  ): Promise<PluginOpenResult> {
    const binding = await this.store.binding(id, session.canonical.id)
    if (!binding?.enabled)
      throw new PluginError("PERMISSION_DENIED", "Plugin disabled")
    for (const [ticket, instance] of this.instances) {
      if (
        instance.owner === owner &&
        instance.session === session &&
        instance.pluginId === id &&
        instance.extension &&
        !table &&
        !instance.table
      ) {
        if (instance.hash === binding.hash)
          return {
            instance: {
              ticket,
              url: `eidos-plugin://${instance.resource}/index.html`,
              editor: { key: id, label: id, pluginName: id },
            },
          }
        this.close(owner, ticket)
      }
    }
    const pkg = await this.store.read(binding.hash)
    if (
      !pkg.manifest.extension ||
      (!pkg.manifest.actions?.length && !pkg.manifest.formatters?.length) ||
      pkg.manifest.id !== id
    )
      throw new PluginError("INVALID_REQUEST", "Plugin has no actions")
    if (
      [...this.instances.values()].filter((i) => i.owner === owner).length >= 16
    )
      throw new PluginError("INVALID_REQUEST", "Too many plugin instances")
    let resolve!: () => void, reject!: (error: Error) => void
    const ready = new Promise<void>((yes, no) => {
      resolve = yes
      reject = no
    })
    void ready.catch(() => {})
    const ticket = randomUUID(),
      resource = randomUUID(),
      scope = new Scope()
    const timer = setTimeout(() => {
      reject(new PluginError("TIMEOUT", "Extension activation timed out"))
      this.close(owner, ticket)
    }, 10000)
    scope.subscriptions.add({
      dispose() {
        clearTimeout(timer)
        reject(new PluginError("INSTANCE_CLOSED", "Extension closed"))
      },
    })
    this.instances.set(ticket, {
      owner,
      session,
      path: "",
      workspaceFiles: pkg.manifest.workspace?.files,
      workspaceFileMeta: pkg.manifest.workspace?.filemeta,
      html: extensionHtml(
        pkg.modules[pkg.manifest.extension]!,
        (pkg.manifest.actions ?? []).map((a) => a.id),
        (pkg.manifest.formatters ?? []).map((f) => f.id),
        (pkg.manifest.hooks ?? []).map((h) => h.id),
        usesWorkerFetch(pkg.manifest),
        pluginLanguageData(pkg.manifest, pkg.resources),
        this.locale,
        !!pkg.manifest.ai
      ),
      table,
      tableWritable:
        !!table &&
        pkg.manifest.actions?.some(
          (a) => a.context === "table" && a.access === "write"
        ),
      csp: sandboxCsp(
        pkg.manifest.browser,
        usesWorkerFetch(pkg.manifest),
        false
      ),
      resource,
      scope,
      pluginId: id,
      hash: binding.hash,
      observations: new Map(),
      pending: 0,
      ids: new Set(),
      extension: {
        declarations: pkg.manifest.actions ?? [],
        formatters: pkg.manifest.formatters ?? [],
        hooks: pkg.manifest.hooks ?? [],
        registeredFormatters: new Set(),
        registered: null,
        ready,
        resolve: () => {
          clearTimeout(timer)
          resolve()
        },
        reject,
      },
    })
    return {
      instance: {
        ticket,
        url: `eidos-plugin://${resource}/index.html`,
        editor: {
          key: id,
          label: this.displayManifest(pkg).name,
          pluginName: this.displayManifest(pkg).name,
        },
      },
    }
  }
  async connectionAccess(
    owner: number,
    session: PluginDocumentSession,
    ticket: string,
    id: string,
    management = false,
    invocationId?: string
  ) {
    const instance = this.instances.get(ticket)
    if (
      !instance ||
      instance.owner !== owner ||
      instance.session !== session ||
      (instance.extension &&
        !instance.table &&
        !management &&
        !instance.invocation)
    )
      throw new PluginError(
        "PERMISSION_DENIED",
        "Connection requires a live plugin context"
      )
    instance.scope.assertActive()
    const binding = await this.store.binding(
      instance.pluginId,
      session.canonical.id
    )
    if (!binding?.enabled || binding.hash !== instance.hash)
      throw new PluginError("PERMISSION_DENIED", "Plugin changed or disabled")
    const pkg = await this.store.read(instance.hash)
    const connection = pkg.manifest.connections?.[id]
    if (!connection)
      throw new PluginError("PERMISSION_DENIED", "Connection is not declared")
    const invocation = instance.invocation
    if (
      invocationId !== undefined &&
      (!invocation || invocation.id !== invocationId || invocation.format)
    )
      throw new PluginError("PERMISSION_DENIED", "Action context expired")
    if (
      instance.extension &&
      !instance.table &&
      !management &&
      invocationId === undefined
    )
      throw new PluginError("PERMISSION_DENIED", "Action context is required")
    const scope =
      invocationId === undefined ? instance.scope : invocation!.scope
    scope.assertActive()
    return {
      scope: [session.canonical.id, instance.pluginId, id, connection.url],
      url: connection.url,
      configurable: connection.configurable === true,
      signal: scope.signal,
    }
  }
  async invoke(
    owner: number,
    session: PluginDocumentSession,
    ticket: string,
    action: string,
    path: string | undefined,
    draft: TextChange | undefined,
    emit: (event: PluginEvent) => void,
    formatter = false,
    contextVersion?: string
  ): Promise<{ draft?: TextChange | null; changed?: boolean }> {
    const instance = this.instances.get(ticket)
    if (
      !instance ||
      instance.owner !== owner ||
      instance.session !== session ||
      !instance.extension
    )
      throw new PluginError("INSTANCE_CLOSED", "Extension closed")
    await instance.extension.ready
    instance.scope.assertActive()
    const binding = await this.store.binding(
      instance.pluginId,
      session.canonical.id
    )
    if (!binding?.enabled || binding.hash !== instance.hash)
      throw new PluginError("PERMISSION_DENIED", "Extension revision changed")
    const provider = formatter
      ? instance.extension.formatters.find((f) => f.id === action)
      : undefined
    const declaration: ActionDeclaration | undefined = formatter
      ? provider && { ...provider, context: "document", access: "write" }
      : instance.extension.declarations.find((a) => a.id === action)
    if (
      !declaration ||
      !(formatter
        ? instance.extension.registeredFormatters.has(action)
        : instance.extension.registered?.has(action))
    )
      throw new PluginError("INVALID_REQUEST", "Action unavailable")
    if (instance.invocation)
      throw new PluginError("INVALID_REQUEST", "An action is already running")
    // Reserve the slot before reading a document to prevent concurrent invokes.
    const id = randomUUID(),
      scope = new Scope()
    let resolve!: (result: {
        draft?: TextChange | null
        changed?: boolean
      }) => void,
      reject!: (error: Error) => void
    const completion = new Promise<{
      draft?: TextChange | null
      changed?: boolean
    }>((yes, no) => {
      resolve = yes
      reject = no
    })
    void completion.catch(() => {})
    let timer: ReturnType<typeof setTimeout> | undefined
    let hostDialogs = 0
    const invocation: NonNullable<Instance["invocation"]> = {
      waitForHostDialog: () => {
        if (hostDialogs++ === 0) {
          clearTimeout(timer)
          timer = setTimeout(
            () =>
              invocation.finish(
                new PluginError("TIMEOUT", "Device selection timed out")
              ),
            300000
          )
        }
        let released = false
        return () => {
          if (released) return
          released = true
          if (--hostDialogs > 0) return
          clearTimeout(timer)
          if (!scope.signal.aborted)
            timer = setTimeout(
              () =>
                invocation.finish(
                  new PluginError("TIMEOUT", "Action timed out")
                ),
              30000
            )
        }
      },
      id,
      access: declaration.access ?? "read",
      context: declaration.context,
      ...(formatter && contextVersion ? { contextVersion, path } : {}),
      scope,
      finish: (error) => {
        if (scope.signal.aborted) return
        scope.dispose()
        clearTimeout(timer)
        for (const observation of instance.observations.values())
          observation.dispose()
        instance.observations.clear()
        if (instance.invocation === invocation) instance.invocation = undefined
        if (error) {
          emit({
            protocol: PLUGIN_PROTOCOL,
            apiVersion: 1,
            observation: "action.abort",
            value: id,
          })
          reject(error)
        } else {
          const state = invocation.copy?.snapshot()
          resolve(
            state
              ? {
                  draft: state.dirty
                    ? {
                        text: state.text,
                        expectedRevision: invocation.copy!.persistedRevision(),
                      }
                    : null,
                  ...(invocation.format
                    ? { changed: state.text !== invocation.format.text }
                    : {}),
                }
              : {}
          )
        }
      },
    }
    instance.invocation = invocation
    timer = setTimeout(
      () => invocation.finish(new PluginError("TIMEOUT", "Action timed out")),
      30000
    )
    try {
      if (formatter && contextVersion) {
        const current = this.formatterContexts.get(owner)
        if (
          !current ||
          current.session !== session ||
          current.path !== path ||
          current.version !== contextVersion
        )
          throw new PluginError(
            "STALE_REVISION",
            "Document context changed before formatting"
          )
      }
      if (declaration.context === "document") {
        if (!path)
          throw new PluginError(
            "DOCUMENT_UNAVAILABLE",
            "Select a document first"
          )
        const safe = normalizeMutableRelativePath(path)
        invocation.path = safe
        if (safe.toLowerCase().endsWith(".eidos"))
          throw new PluginError("PERMISSION_DENIED", "Not a text document")
        if (
          declaration.extensions?.length &&
          !declaration.extensions.some((ext) =>
            safe.toLowerCase().endsWith(ext)
          )
        )
          throw new PluginError(
            "DOCUMENT_UNAVAILABLE",
            "Action does not match this document"
          )
        invocation.copy = await this.documentCopy(
          session,
          safe,
          draft,
          formatter
        )
        scope.assertActive()
        instance.scope.assertActive()
        invocation.document = invocation.copy.bind(
          scope,
          declaration.access ?? "read"
        )
        if (formatter) {
          const snapshot = invocation.copy.snapshot()
          invocation.format = {
            version: snapshot.version,
            text: snapshot.text,
            applying: false,
          }
        }
      } else if (declaration.context === "file") {
        if (!path)
          throw new PluginError("DOCUMENT_UNAVAILABLE", "Select a file first")
        const safe = normalizeMutableRelativePath(path)
        invocation.path = safe
        if (
          declaration.extensions?.length &&
          !declaration.extensions.some((ext) =>
            safe.toLowerCase().endsWith(ext)
          )
        )
          throw new PluginError(
            "DOCUMENT_UNAVAILABLE",
            "Action does not match this file"
          )
      } else if (declaration.context !== "workspace")
        throw new PluginError("UNSUPPORTED_API", "Action context unsupported")
      scope.assertActive()
      instance.scope.assertActive()
      emit({
        protocol: PLUGIN_PROTOCOL,
        apiVersion: 1,
        observation: formatter ? "formatter.run" : "action.run",
        value: formatter
          ? {
              invocation: id,
              formatter: action,
              text: invocation.format!.text,
              path: invocation.path!,
            }
          : {
              invocation: id,
              action,
              kind: declaration.context,
              ...(invocation.path ? { path: invocation.path } : {}),
              sidebarFileOpen: !!instance.session.statFile,
            },
      })
    } catch (error) {
      invocation.finish(
        error instanceof Error ? error : new Error(String(error))
      )
    }
    return completion
  }
  async openPage(
    owner: number,
    session: PluginDocumentSession,
    key: string,
    route?: string,
    table?: { tableId: string; viewId: string },
    explorer?: ExplorerState,
    embedded = false,
    input?: unknown
  ): Promise<PluginOpenResult> {
    if (input !== undefined) route = ""
    route ??= await this.store.pageRoute(session.canonical.id, key)
    if (
      Buffer.byteLength(route) > 2048 ||
      !/^[a-z][a-z0-9.-]*\/[a-z][a-z0-9-]*$/.test(key)
    )
      throw new PluginError("INVALID_REQUEST", "Invalid page or route")
    const [id, viewId] = key.split("/")
    const binding = await this.store.binding(id!, session.canonical.id)
    if (!binding?.enabled)
      throw new PluginError("PERMISSION_DENIED", "Plugin disabled")
    const pkg = await this.store.read(binding.hash)
    const view = pkg.manifest.views?.find(
      (view) =>
        view.id === viewId && viewResource(view) === (table ? "table" : "page")
    )
    if (!view || pkg.manifest.id !== id)
      throw new PluginError("DOCUMENT_UNAVAILABLE", "Page unavailable")
    if (
      explorer &&
      !pkg.manifest.placements?.some(
        (p) =>
          p.location === "sidebar/explorer" && "view" in p && p.view === viewId
      )
    )
      throw new PluginError(
        "PERMISSION_DENIED",
        "Explorer contribution was not declared"
      )
    let draftSession: string | undefined
    let result:
      | { tool: string; json: string; sessionId?: string; draft?: boolean }
      | undefined
    if (input !== undefined) {
      const data = object(input)
      const space = session.canonical.id
      const tool = pkg.manifest.agent?.tools?.find((t) => t.id === data.tool)
      if (
        table ||
        explorer ||
        !tool ||
        tool.ui?.view !== viewId ||
        binding.hash !== data.hash ||
        (await this.store.config()).spaces[space]?.plugins[id!]
          ?.agentApproval !== binding.hash
      )
        throw new PluginError(
          "PERMISSION_DENIED",
          "This result requires the original approved plugin version"
        )
      if (
        typeof data.inline !== "boolean" ||
        typeof data.json !== "string" ||
        Buffer.byteLength(data.json) > 65536 ||
        (data.sessionId !== undefined &&
          (typeof data.sessionId !== "string" ||
            !data.sessionId ||
            data.sessionId.length > 256))
      )
        throw new PluginError("INVALID_REQUEST", "Invalid tool result")
      try {
        JSON.parse(data.json)
      } catch {
        throw new PluginError("INVALID_REQUEST", "Invalid result JSON")
      }
      embedded = data.inline
      if (tool.ui.draft) draftSession = data.sessionId
      result = {
        tool: tool.id,
        draft: !!draftSession,
        json: data.json,
        sessionId: pkg.manifest.agent?.observe ? data.sessionId : undefined,
      }
    }
    const standalonePage = !table && !explorer && !embedded && !result
    let microphone = false
    if (
      standalonePage &&
      declaresBrowserMicrophone(pkg.manifest) &&
      this.backgroundOwnerActive(owner, session.canonical.id)
    ) {
      const config = await this.store.config()
      const grant = config.spaces[session.canonical.id]?.plugins[id!]
      microphone =
        grant?.enabled === true &&
        grant.agentApproval === binding.hash &&
        config.installed[id!]?.hash === binding.hash
    }
    const agentDatabase =
      !!pkg.manifest.agent?.database &&
      !table &&
      !explorer &&
      !embedded &&
      !result
    const agentObserver =
      !!pkg.manifest.agent?.observe &&
      !table &&
      !explorer &&
      (result ? !!result.sessionId : !embedded)
    const eidosFiles = !!pkg.manifest.eidosFiles && !embedded && !result
    if (!table && !explorer && !result)
      await this.store.setPageRoute(session.canonical.id, key, route)
    for (const [oldTicket, old] of this.instances)
      if (old.owner === owner && old.session !== session)
        this.close(owner, oldTicket)
    if (
      [...this.instances.values()].filter((i) => i.owner === owner).length >= 16
    )
      throw new PluginError("INVALID_REQUEST", "Too many plugin instances")
    const ticket = randomUUID(),
      resource = randomUUID(),
      scope = new Scope(),
      microphoneScope = microphone ? new AbortController() : undefined
    if (microphoneScope) {
      scope.subscriptions.add({
        dispose() {
          microphoneScope.abort()
        },
      })
    }
    const revokedCsp = sandboxCsp(
      pkg.manifest.browser,
      usesWorkerFetch(pkg.manifest),
      false
    )
    this.instances.set(ticket, {
      owner,
      session,
      viewId: view.id,
      standalonePage,
      microphone,
      microphoneEligible: microphone,
      microphoneScope,
      revokedCsp,
      workspaceFiles: pkg.manifest.workspace?.files,
      workspaceFileMeta: pkg.manifest.workspace?.filemeta,
      html: viewHtml(pkg.modules[view.entry]!, {
        languageData: pluginLanguageData(pkg.manifest, pkg.resources),
        locale: this.locale,
        workerFetch: usesWorkerFetch(pkg.manifest),
        agentDatabase,
        eidosFiles,
        ai: !!pkg.manifest.ai,
        agent: agentObserver,
        sidecar: !!pkg.manifest.sidecar && !embedded,
        embedded,
        exportFile: !!this.exportFile,
        sidebarFileOpen: !embedded && !!session.statFile,
        ...(table
          ? { kind: "table" as const, ...table }
          : { kind: "page" as const, route, result }),
        capabilities: view.capabilities,
        connections: !!Object.keys(pkg.manifest.connections ?? {}).length,
        explorer,
      }),
      table,
      agentMetrics: pkg.manifest.agent?.metrics === true,
      sessionTitles: pkg.manifest.agent?.sessionTitles === true,
      agentDatabase,
      agentObserver,
      eidosFiles,
      resultSession: result?.sessionId,
      draftSession,
      embedded,
      capabilities: view.capabilities,
      tableWritable: view.access === "write",
      csp: sandboxCsp(
        pkg.manifest.browser,
        usesWorkerFetch(pkg.manifest),
        microphone
      ),
      resource,
      scope,
      pluginId: id,
      hash: binding.hash,
      observations: new Map(),
      pending: 0,
      ids: new Set(),
    })
    this.armMount(owner, ticket)
    return {
      instance: {
        ticket,
        url: `eidos-plugin://${resource}/index.html`,
        ...(microphone ? { microphone: true as const } : {}),
        editor: {
          key,
          label: this.displayManifest(pkg).views!.find(
            (item) => item.id === view.id
          )!.title,
          pluginName: this.displayManifest(pkg).name,
        },
      },
    }
  }
  async open(
    owner: number,
    session: PluginDocumentSession,
    relativePath: string,
    explicit?: string,
    draft?: TextChange,
    embedded = false
  ): Promise<PluginOpenResult> {
    const safe = normalizeMutableRelativePath(relativePath)
    const selected = await this.store.resolve(
      safe,
      session.canonical.id,
      explicit
    )
    if (!selected.editor) return { instance: null, warning: selected.warning }
    const id = selected.editor.key.split("/")[0]!
    const binding = await this.store.binding(id, session.canonical.id)
    if (!binding?.enabled)
      throw new PluginError("PERMISSION_DENIED", "Plugin disabled")
    const pkg = await this.store.read(binding.hash)
    const isEidos = safe.toLowerCase().endsWith(".eidos")
    const view = pkg.manifest.views?.find(
      (view) =>
        `${id}/${view.id}` === selected.editor!.key &&
        (viewResource(view) === "file" ||
          viewResource(view) === (isEidos ? "eidos" : "document"))
    )
    if (!view || pkg.manifest.id !== id)
      throw new PluginError("DOCUMENT_UNAVAILABLE", "View is unavailable")
    const isFileContext = viewResource(view) === "file"
    const eidos = viewResource(view) === "eidos"
    let mediaInfo:
      | {
          path: string
          name: string
          baseName: string
          extension: string
          mimeType: string
          size: number
          previewUrl: string
        }
      | undefined
    if (isFileContext && session.previewMediaFile) {
      mediaInfo = await session.previewMediaFile(safe).catch(() => undefined)
    }
    const copy =
      viewResource(view) === "document"
        ? await this.documentCopy(session, safe, draft)
        : undefined
    const fileInfo = mediaInfo ?? {
      path: safe,
      name: path.basename(safe),
      baseName: path.parse(safe).name,
      extension: path.extname(safe),
      size: copy ? copy.snapshot().text.length : 0,
    }
    for (const [ticket, old] of this.instances)
      if (old.owner === owner && old.session !== session)
        this.close(owner, ticket)
    if (
      [...this.instances.values()].filter((i) => i.owner === owner).length >= 16
    )
      throw new PluginError("INVALID_REQUEST", "Too many plugin instances")
    const ticket = randomUUID(),
      resource = randomUUID(),
      scope = new Scope()
    this.instances.set(ticket, {
      owner,
      session,
      path: safe,
      file: fileInfo,
      workspaceFiles: pkg.manifest.workspace?.files,
      workspaceFileMeta: pkg.manifest.workspace?.filemeta,
      resource,
      scope,
      copy,
      embedded,
      eidos,
      eidosFiles: !!pkg.manifest.eidosFiles && !embedded,
      media: !!mediaInfo,
      mediaPreviewUrl: mediaInfo?.previewUrl,
      capabilities: view.capabilities,
      tableWritable: !embedded && view.access === "write",
      html: viewHtml(pkg.modules[view.entry]!, {
        languageData: pluginLanguageData(pkg.manifest, pkg.resources),
        locale: this.locale,
        workerFetch: usesWorkerFetch(pkg.manifest),
        sidecar: !!pkg.manifest.sidecar && !embedded,
        embedded,
        ai: !!pkg.manifest.ai,
        eidosFiles: !!pkg.manifest.eidosFiles && !embedded,
        resources: !!pkg.manifest.workspace?.files && !!session.openEidosFile,
        exportFile: !!this.exportFile,
        askAgent: !!pkg.manifest.agent?.skills?.length,
        sidebarFileOpen: !embedded && !!session.statFile,
        ...(eidos
          ? { kind: "eidos" as const, file: fileInfo }
          : isFileContext
            ? { kind: "file" as const, ...fileInfo }
            : { kind: "document" as const, file: fileInfo }),
        capabilities: view.capabilities,
        connections: !!Object.keys(pkg.manifest.connections ?? {}).length,
      }),
      csp: sandboxCsp(
        pkg.manifest.browser,
        usesWorkerFetch(pkg.manifest),
        false
      ),
      document: copy?.bind(scope, embedded ? "read" : (view.access ?? "read")),
      pluginId: id,
      hash: binding.hash,
      observations: new Map(),
      pending: 0,
      ids: new Set(),
    })
    this.armMount(owner, ticket)
    return {
      instance: {
        ticket,
        url: `eidos-plugin://${resource}/index.html`,
        editor: {
          ...selected.editor,
          label: this.displayManifest(pkg).views!.find(
            (item) => item.id === view.id
          )!.title,
          pluginName: this.displayManifest(pkg).name,
        },
      },
    }
  }
  async documentCopy(
    session: PluginDocumentSession,
    safe: string,
    draft?: TextChange,
    workbenchAuthoritative = false
  ): Promise<WorkingCopy> {
    // Validate the actual file on every open, even when a working copy exists.
    const current = diskSnapshot(await session.previewTextFile(safe))
    let identity = this.sessions.get(session)
    if (!identity) {
      identity = randomUUID()
      this.sessions.set(session, identity)
    }
    const copy = await this.copies.open(identity, safe, {
      read: async () => diskSnapshot(await session.previewTextFile(safe)),
      write: async (text, revision) => {
        const result = await session.saveTextFile(
          {
            relativePath: safe,
            content: text,
            expectedRevision: revision,
          },
          "plugin"
        )
        return result.status === "conflict"
          ? result
          : { status: "saved", snapshot: diskSnapshot(result.file) }
      },
    })
    await copy.refresh()
    if (draft || workbenchAuthoritative) {
      // A formatter operates on the native workbench buffer, including native
      // undo and a clean buffer after discarding a prior formatting result.
      const incoming = draft
        ? parseChange(draft)
        : { text: current.text, expectedRevision: current.revision }
      if (
        incoming.expectedRevision !== current.revision ||
        (!workbenchAuthoritative &&
          copy.snapshot().dirty &&
          copy.snapshot().text !== incoming.text)
      )
        throw new PluginError(
          "STALE_REVISION",
          "Workbench draft conflicts with the shared document"
        )
      const adoption = new Scope()
      try {
        await copy.bind(adoption, "write").edit({
          text: incoming.text,
          expectedVersion: copy.snapshot().version,
        })
      } finally {
        adoption.dispose()
      }
    }
    return copy
  }
  private instanceEntryForUrl(url: string): [string, Instance] | null {
    const parsed = parsePluginInstanceUrl(url)
    if (!parsed) return null
    for (const entry of this.instances.entries()) {
      if (
        entry[1].resource === parsed.resource &&
        !entry[1].scope.signal.aborted
      )
        return entry
    }
    return null
  }
  html(url: string): string | null {
    return this.instanceEntryForUrl(url)?.[1].html ?? null
  }
  csp(url: string): string {
    return this.instanceEntryForUrl(url)?.[1].csp ?? sandboxCsp()
  }
  allowsMicrophoneUrl(url: string): boolean {
    return this.instanceEntryForUrl(url)?.[1].microphone === true
  }
  ownsResourceUrl(owner: number, url: string): boolean {
    const entry = this.instanceEntryForUrl(url)
    return !!entry && entry[1].owner === owner
  }
  async revokeMicrophone(
    owner: number,
    session: PluginDocumentSession,
    ticket: string
  ): Promise<void> {
    const instance = this.instances.get(ticket)
    if (
      !instance ||
      instance.owner !== owner ||
      instance.session !== session ||
      instance.scope.signal.aborted ||
      !instance.microphoneEligible
    ) {
      throw new PluginError(
        "PERMISSION_DENIED",
        "Microphone access cannot be revoked for this plugin instance"
      )
    }
    // Synchronously revoke this live instance's (and any sibling instances' in
    // the same owner/Space) microphone grant and abort any in-flight consent
    // prompt while keeping the instance open in opaque mode so the renderer's
    // remounted opaque iframe continues working without microphone access.
    for (const candidate of this.instances.values()) {
      if (
        candidate.owner === owner &&
        candidate.session === session &&
        candidate.pluginId === instance.pluginId &&
        !candidate.scope.signal.aborted
      ) {
        candidate.microphone = false
        if (candidate.revokedCsp) candidate.csp = candidate.revokedCsp
        candidate.microphoneScope?.abort()
      }
    }
    await this.store.revokeMicrophone(instance.pluginId, session.canonical.id)
  }
  async authorizeMicrophoneAccess(
    owner: number,
    requestingUrl: string,
    activeSpaceId: string
  ): Promise<PluginMicrophoneAuthorization | null> {
    if (!activeSpaceId) return null
    const entry = this.instanceEntryForUrl(requestingUrl)
    if (!entry) return null
    const [ticket, instance] = entry
    if (
      instance.scope.signal.aborted ||
      !instance.microphoneScope ||
      instance.microphoneScope.signal.aborted ||
      instance.owner !== owner ||
      instance.session.canonical.id !== activeSpaceId ||
      !this.backgroundOwnerActive(owner, activeSpaceId) ||
      instance.microphone !== true ||
      instance.standalonePage !== true ||
      instance.embedded ||
      instance.extension ||
      instance.table ||
      instance.path ||
      instance.eidos ||
      instance.media ||
      instance.resultSession ||
      instance.draftSession
    ) {
      return null
    }
    const micSignal = instance.microphoneScope.signal
    try {
      const [config, binding] = await Promise.all([
        this.store.config(),
        this.store.binding(instance.pluginId, activeSpaceId),
      ])
      if (
        this.instances.get(ticket) !== instance ||
        instance.scope.signal.aborted ||
        micSignal.aborted ||
        instance.microphone !== true
      ) {
        return null
      }
      const grant = config.spaces[activeSpaceId]?.plugins[instance.pluginId]
      if (
        !binding?.enabled ||
        binding.hash !== instance.hash ||
        !grant?.enabled ||
        grant.agentApproval !== instance.hash ||
        config.installed[instance.pluginId]?.hash !== instance.hash ||
        !this.backgroundOwnerActive(owner, activeSpaceId)
      ) {
        return null
      }
      const pkg = await this.store.read(instance.hash)
      if (
        this.instances.get(ticket) !== instance ||
        instance.scope.signal.aborted ||
        micSignal.aborted ||
        instance.microphone !== true ||
        pkg.manifest.id !== instance.pluginId ||
        !declaresBrowserMicrophone(pkg.manifest) ||
        !instance.viewId ||
        !pkg.manifest.views?.some(
          (view) => view.id === instance.viewId && viewResource(view) === "page"
        )
      ) {
        return null
      }
      return {
        ticket,
        pluginId: instance.pluginId,
        pluginName: this.displayManifest(pkg).name,
        hash: instance.hash,
        spaceId: activeSpaceId,
        signal: micSignal,
      }
    } catch {
      return null
    }
  }
  cancelTableAction(owner: number, ticket: string, runId?: string) {
    const instance = this.instances.get(ticket)
    if (instance?.owner !== owner || !instance.tableModelRuns) return
    if (runId !== undefined) {
      const controllers = instance.tableModelRuns.get(runId)
      if (!controllers) return
      instance.tableModelRuns.delete(runId)
      for (const controller of controllers) controller.abort()
      return
    }
    const all = [...instance.tableModelRuns.values()]
    instance.tableModelRuns.clear()
    for (const controllers of all)
      for (const controller of controllers) controller.abort()
  }
  close(owner: number, ticket: string) {
    const instance = this.instances.get(ticket)
    if (instance?.owner === owner) {
      this.fileStreams.closeTicket(owner, ticket)
      this.cancelTableAction(owner, ticket)
      for (const resource of instance.resources?.values() ?? []) {
        if (
          (resource.content?.kind === "eidos-view" ||
            resource.content?.kind === "file-view") &&
          resource.content.plugin?.instance
        )
          this.close(owner, resource.content.plugin.instance.ticket)
      }
      instance.invocation?.finish(
        new PluginError("INSTANCE_CLOSED", "Extension closed")
      )
      instance.scope.dispose()
      this.instances.delete(ticket)
      this.onClose(owner, ticket)
    }
  }
  closeOwner(owner: number) {
    this.fileStreams.closeOwner(owner)
    this.backgroundGenerations.delete(owner)
    this.sidecars?.closeOwner(owner)
    this.backgrounds?.closeOwner(owner)
    this.formatterContexts.delete(owner)
    for (const [ticket, instance] of this.instances)
      if (instance.owner === owner) this.close(owner, ticket)
  }
  revoke(pluginId: string, spaceId?: string) {
    this.sidecars?.revoke(pluginId, spaceId)
    this.backgrounds?.revoke(pluginId, spaceId)
    for (const [ticket, instance] of this.instances)
      if (
        instance.pluginId === pluginId &&
        (!spaceId || instance.session.canonical.id === spaceId)
      )
        this.close(instance.owner, ticket)
  }
  private async loadResource(
    instance: Instance,
    source: ResourceSource
  ): Promise<PluginResourceContent> {
    const target = resourcePath(instance.path!, source.path)
    const { session, owner } = instance
    if (source.kind === "eidos-view") {
      if (!target.toLowerCase().endsWith(".eidos") || !session.openEidosFile)
        throw new PluginError(
          "DOCUMENT_UNAVAILABLE",
          "Eidos resource is unavailable"
        )
      const opened = await session.openEidosFile(target)
      instance.scope.assertActive()
      const table = opened.snapshot.tables.find(
        (item) => item.table.id === source.tableId
      )
      const view = table?.views.find((item) => item.id === source.viewId)
      if (!view)
        throw new PluginError(
          "DOCUMENT_UNAVAILABLE",
          "Saved view no longer exists"
        )
      let plugin: PluginOpenResult | null = null
      let configuration
      if (view.type.startsWith("plugin:")) {
        const key = view.type.slice(7)
        const [pluginId, viewId] = key.split("/")
        const binding = pluginId
          ? await this.store.binding(pluginId, session.canonical.id)
          : undefined
        if (!binding?.enabled)
          throw new PluginError(
            "PERMISSION_DENIED",
            "The referenced view's plugin is not enabled"
          )
        const pkg = await this.store.read(binding.hash)
        configuration = pkg.manifest.views?.find(
          (item) => item.id === viewId
        )?.configuration
        plugin = await this.openPage(
          owner,
          session,
          key,
          "",
          { tableId: source.tableId, viewId: source.viewId },
          undefined,
          true
        )
      }
      return {
        kind: "eidos-view",
        opened,
        tableId: source.tableId,
        viewId: source.viewId,
        plugin,
        configuration,
      }
    }
    // Composition is one level deep.
    if (/\.(?:dashboard|eidos)$/i.test(target))
      throw new PluginError(
        "UNSUPPORTED_API",
        "Choose a saved Eidos view; nested dashboards are not supported"
      )
    if (source.editor && source.editor !== "builtin") {
      const plugin = await this.open(
        owner,
        session,
        target,
        source.editor,
        undefined,
        true
      )
      if (!plugin.instance)
        throw new PluginError(
          "DOCUMENT_UNAVAILABLE",
          "Selected view is unavailable"
        )
      return { kind: "file-view", path: target, plugin }
    }
    const media = await session
      .previewMediaFile?.(target)
      .catch(() => undefined)
    instance.scope.assertActive()
    if (media?.mimeType.startsWith("image/"))
      return { kind: "image", path: target, url: media.previewUrl }
    const preview = await session.previewTextFile(target)
    instance.scope.assertActive()
    return { kind: "text", path: target, text: diskSnapshot(preview).text }
  }
  async request(
    owner: number,
    session: PluginDocumentSession,
    ticket: string,
    value: unknown,
    emit: (event: PluginEvent) => void = () => {}
  ): Promise<PluginRpcResult> {
    const request = parseRequest(value)
    const base = {
      protocol: PLUGIN_PROTOCOL,
      apiVersion: 1,
      id: request.id,
    } as const
    try {
      const instance = this.instances.get(ticket)
      if (!instance || instance.owner !== owner || instance.session !== session)
        throw new PluginError("INSTANCE_CLOSED", "Plugin instance closed")
      const binding = await this.store.binding(
        instance.pluginId,
        session.canonical.id
      )
      if (!binding?.enabled) {
        this.close(owner, ticket)
        throw new PluginError("PERMISSION_DENIED", "Plugin grant revoked")
      }
      instance.scope.assertActive()
      if (
        instance.embedded &&
        (request.method.startsWith("resources.") ||
          [
            "table.setViewConfig",
            "table.pluginConfig.write",
            "eidos.pluginConfig.write",
            "table.target.update",
            "fs.writeText",
            "fs.writeBinary",
            "fs.stream.openWrite",
            "fs.stream.write",
            "fs.stream.commit",
            "fs.stream.abort",
            "fs.delete",
            "fs.rename",
            "filemeta.patch",
          ].includes(request.method))
      )
        throw new PluginError(
          "PERMISSION_DENIED",
          "Embedded resources are read-only"
        )
      if (request.method.startsWith("resources.")) {
        if (
          instance.extension ||
          !instance.path ||
          instance.embedded ||
          !(
            instance.workspaceFiles === true ||
            (typeof instance.workspaceFiles === "object" &&
              instance.workspaceFiles.read !== false)
          ) ||
          binding.hash !== instance.hash
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Resource composition requires a bound file and Space read access"
          )
        const params = object(request.params)
        if (request.method === "resources.listViews") {
          const target = resourcePath(instance.path, params.path)
          if (!target.toLowerCase().endsWith(".eidos")) {
            const editors = await this.store.editors(
              target,
              session.canonical.id
            )
            instance.scope.assertActive()
            return {
              response: {
                ...base,
                result: [
                  ...editors.map((editor) => ({
                    kind: "file",
                    editor: editor.key,
                    name: editor.label,
                    type: "plugin",
                  })),
                  {
                    kind: "file",
                    editor: "builtin",
                    name: "Built-in preview",
                    type: "builtin",
                  },
                ],
              },
            }
          }
          if (!target.endsWith(".eidos") || !session.openEidosFile)
            throw new PluginError("INVALID_REQUEST", "Choose an Eidos file")
          const opened = await session.openEidosFile(target)
          instance.scope.assertActive()
          const result = opened.snapshot.tables.flatMap((table) =>
            table.views.map((view) => ({
              tableId: table.table.id,
              tableName: table.table.name,
              viewId: view.id,
              name: view.name,
              type: view.type,
            }))
          )
          return { response: { ...base, result } }
        }
        if (
          typeof params.id !== "string" ||
          !/^[a-zA-Z0-9_-]{1,80}$/.test(params.id)
        )
          throw new PluginError("INVALID_REQUEST", "Invalid resource ID")
        const id = params.id
        const resources = (instance.resources ??= new Map())
        const existing = resources.get(id)
        if (request.method === "resources.dispose") {
          resources.delete(id)
          if (
            (existing?.content?.kind === "eidos-view" ||
              existing?.content?.kind === "file-view") &&
            existing.content.plugin?.instance
          )
            this.close(owner, existing.content.plugin.instance.ticket)
          return {
            response: { ...base, result: null },
            resource: { kind: "dispose", id },
          }
        }
        if (request.method === "resources.layout") {
          if (!existing)
            throw new PluginError("INSTANCE_CLOSED", "Resource is closed")
          return {
            response: { ...base, result: null },
            resource: { kind: "layout", id, rect: resourceRect(params.rect) },
          }
        }
        if (request.method === "resources.mount") {
          if (existing || resources.size >= 12)
            throw new PluginError("BUSY", "At most 12 resources can be mounted")
          resources.set(id, { source: resourceSource(params.source) })
        } else if (!existing?.content)
          throw new PluginError("INSTANCE_CLOSED", "Resource is unavailable")
        const entry = resources.get(id)!
        if (entry.loading)
          throw new PluginError("BUSY", "Resource refresh is already running")
        entry.loading = true
        try {
          const content = await this.loadResource(instance, entry.source)
          if (!this.instances.has(ticket) || resources.get(id) !== entry) {
            if (
              (content.kind === "eidos-view" || content.kind === "file-view") &&
              content.plugin?.instance
            )
              this.close(owner, content.plugin.instance.ticket)
            throw new PluginError("INSTANCE_CLOSED", "Resource is closed")
          }
          if (
            (entry.content?.kind === "eidos-view" ||
              entry.content?.kind === "file-view") &&
            entry.content.plugin?.instance
          )
            this.close(owner, entry.content.plugin.instance.ticket)
          entry.content = content
          return {
            response: { ...base, result: null },
            resource: { kind: "mount", id, content },
          }
        } catch (error) {
          if (!entry.content) resources.delete(id)
          throw error
        } finally {
          entry.loading = false
        }
      }
      let capabilityParams = request.params
      let capabilityScope = instance.scope
      if (
        instance.extension &&
        ((request.method.startsWith("ai.") && !instance.table) ||
          request.method.startsWith("network.") ||
          request.method.startsWith("background.") ||
          request.method.startsWith("storage.") ||
          request.method.startsWith("eidos.connection."))
      ) {
        const invocation = instance.invocation
        const envelope = object(request.params)
        if (
          !invocation ||
          invocation.format ||
          Object.keys(envelope).sort().join() !== "args,invocation" ||
          envelope.invocation !== invocation.id
        ) {
          throw new PluginError(
            "PERMISSION_DENIED",
            "No active action capability"
          )
        }
        capabilityScope = invocation.scope
        capabilityScope.assertActive()
        capabilityParams = envelope.args
      }
      if (request.method.startsWith("eidosFiles.")) {
        const space = session.canonical.id
        const pkg = await this.store.read(instance.hash)
        if (
          !instance.eidosFiles ||
          !pkg.manifest.eidosFiles ||
          instance.embedded ||
          instance.extension ||
          binding.hash !== instance.hash
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Eidos file access not approved for this plugin and Space"
          )
        const authorize = async () => {
          const config = await this.store.config()
          const grant = config.spaces[space]?.plugins[instance.pluginId]
          instance.scope.assertActive()
          if (
            !grant?.enabled ||
            grant.agentApproval !== instance.hash ||
            config.installed[instance.pluginId]?.hash !== instance.hash ||
            !this.backgroundOwnerActive(owner, space)
          )
            throw new PluginError(
              "PERMISSION_DENIED",
              "Eidos file approval expired"
            )
        }
        const result = await eidosFilesRequest(
          session as SpaceSession,
          pkg.manifest.eidosFiles,
          request.method,
          request.params,
          authorize,
          instance.scope.signal
        )
        return { response: { ...base, result } }
      }
      if (
        request.method === "ai.classify" ||
        request.method === "ai.generateImage"
      ) {
        const operation =
          request.method === "ai.classify" ? "classify" : "generateImage"
        const space = session.canonical.id
        const pkg = await this.store.read(instance.hash)
        if (
          !this.modelCall ||
          instance.embedded ||
          binding.hash !== instance.hash ||
          !pkg.manifest.ai?.includes(operation) ||
          !this.backgroundOwnerActive(owner, space)
        ) {
          throw new PluginError(
            "PERMISSION_DENIED",
            "Model access not approved for this plugin and Space"
          )
        }
        const authorize = async () => {
          const config = await this.store.config()
          const grant = config.spaces[space]?.plugins[instance.pluginId]
          capabilityScope.assertActive()
          if (
            !grant?.enabled ||
            grant.agentApproval !== instance.hash ||
            config.installed[instance.pluginId]?.hash !== instance.hash ||
            !this.backgroundOwnerActive(owner, space)
          )
            throw new PluginError(
              "PERMISSION_DENIED",
              "Model access approval expired"
            )
        }
        await authorize()
        let tableRunId: string | undefined
        if (instance.extension && instance.table) {
          const envelope = object(request.params)
          if (typeof envelope.runId !== "string" || !envelope.runId)
            throw new PluginError("PERMISSION_DENIED", "No table action")
          tableRunId = envelope.runId
          capabilityParams = envelope.args
        }
        const call = parseModelCall(operation, capabilityParams)
        if (!call)
          throw new PluginError("INVALID_REQUEST", "Invalid model input")
        if (call.operation === "generateImage" && call.references?.length) {
          const review = this.reviewModelImages
          if (!review)
            throw new PluginError(
              "PERMISSION_DENIED",
              "Reference image confirmation is unavailable"
            )
          await authorize()
          const allowed = await review(
            owner,
            instance.pluginId,
            "Send this prompt and " +
              call.references.length +
              " reference image(s) to your default image provider? Charges may apply.\nPrompt: " +
              JSON.stringify(call.input.prompt)
          )
          if (!allowed)
            throw new PluginError("PERMISSION_DENIED", "Request declined")
          await authorize()
        }
        capabilityScope.assertActive()
        const releaseActionTimeout = instance.invocation?.waitForHostDialog()
        let runAbort: AbortController | undefined
        let signal = capabilityScope.signal
        if (tableRunId) {
          runAbort = new AbortController()
          const runs =
            instance.tableModelRuns ??
            (instance.tableModelRuns = new Map<string, Set<AbortController>>())
          const active = runs.get(tableRunId) ?? new Set<AbortController>()
          active.add(runAbort)
          runs.set(tableRunId, active)
          signal = AbortSignal.any([capabilityScope.signal, runAbort.signal])
        }
        try {
          const result = await this.modelCall(call, signal)
          if (runAbort?.signal.aborted)
            throw new PluginError("CANCELLED", "Model request cancelled")
          capabilityScope.assertActive()
          return { response: { ...base, result } }
        } finally {
          releaseActionTimeout?.()
          if (tableRunId && runAbort) {
            const active = instance.tableModelRuns?.get(tableRunId)
            active?.delete(runAbort)
            if (active && !active.size)
              instance.tableModelRuns?.delete(tableRunId)
          }
        }
      }
      if (request.method === "ai.transcribe") {
        if (!this.asrService) {
          throw new PluginError(
            "UNSUPPORTED_API",
            "Local transcription is unavailable"
          )
        }
        const space = session.canonical.id
        const pkg = await this.store.read(instance.hash)
        if (
          instance.embedded ||
          binding.hash !== instance.hash ||
          !pkg.manifest.ai?.includes("transcribe") ||
          !this.backgroundOwnerActive(owner, space)
        ) {
          throw new PluginError(
            "PERMISSION_DENIED",
            "Transcription access not approved for this plugin and Space"
          )
        }
        const authorize = async () => {
          const config = await this.store.config()
          const grant = config.spaces[space]?.plugins[instance.pluginId]
          capabilityScope.assertActive()
          if (
            !grant?.enabled ||
            grant.agentApproval !== instance.hash ||
            config.installed[instance.pluginId]?.hash !== instance.hash ||
            !this.backgroundOwnerActive(owner, space)
          ) {
            throw new PluginError(
              "PERMISSION_DENIED",
              "Transcription access approval expired"
            )
          }
        }
        await authorize()
        let tableRunId: string | undefined
        if (instance.extension && instance.table) {
          const envelope = object(request.params)
          if (typeof envelope.runId !== "string" || !envelope.runId)
            throw new PluginError("PERMISSION_DENIED", "No table action")
          tableRunId = envelope.runId
          capabilityParams = envelope.args
        }
        const p = object(capabilityParams)
        const src = object(p.source)
        const language =
          p.language === undefined
            ? undefined
            : typeof p.language === "string"
              ? p.language.trim() || undefined
              : (() => {
                  throw new PluginError(
                    "INVALID_REQUEST",
                    "Invalid language parameter"
                  )
                })()
        const granularity =
          p.granularity === undefined
            ? undefined
            : p.granularity === "text" ||
                p.granularity === "segments" ||
                p.granularity === "words"
              ? p.granularity
              : (() => {
                  throw new PluginError(
                    "INVALID_REQUEST",
                    "Invalid granularity parameter"
                  )
                })()
        const contextPhrases =
          p.contextPhrases === undefined
            ? undefined
            : Array.isArray(p.contextPhrases) &&
                p.contextPhrases.every((item) => typeof item === "string")
              ? (p.contextPhrases as string[])
              : (() => {
                  throw new PluginError(
                    "INVALID_REQUEST",
                    "Invalid contextPhrases parameter"
                  )
                })()

        capabilityScope.assertActive()
        const releaseActionTimeout = instance.invocation?.waitForHostDialog()
        let runAbort: AbortController | undefined
        let signal = capabilityScope.signal
        if (tableRunId) {
          runAbort = new AbortController()
          const runs =
            instance.tableModelRuns ??
            (instance.tableModelRuns = new Map<string, Set<AbortController>>())
          const active = runs.get(tableRunId) ?? new Set<AbortController>()
          active.add(runAbort)
          runs.set(tableRunId, active)
          signal = AbortSignal.any([capabilityScope.signal, runAbort.signal])
        }
        try {
          let rawResult: {
            text: string
            language: string
            detectedLanguage?: { language: string; probability: number }
            durationSec: number
            segments?: Array<{ start: number; end: number; text: string }>
            words?: Array<{ start: number; end: number; text: string }>
          }
          if (src.kind === "file") {
            if (typeof src.path !== "string") {
              throw new PluginError("INVALID_REQUEST", "Invalid audio path")
            }
            const targetPath = this.resolveReadableFilePath(instance, src.path)
            const root = session.canonical.root
            if (!root) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "Space root unavailable"
              )
            }
            rawResult = await this.asrService.transcribeSpaceAudio(
              { canonical: { root } },
              {
                path: targetPath,
                language,
                contextPhrases,
                granularity,
                requireConfiguredDefault: !language,
              },
              signal
            )
          } else if (src.kind === "bytes") {
            if (
              typeof src.data !== "string" ||
              typeof src.mimeType !== "string"
            ) {
              throw new PluginError("INVALID_REQUEST", "Invalid audio payload")
            }
            const buf = Buffer.from(src.data, "base64")
            if (buf.byteLength > 16 * 1024 * 1024) {
              throw new PluginError(
                "INVALID_REQUEST",
                "Audio payload exceeds 16 MiB"
              )
            }
            rawResult = await this.asrService.transcribeAudioBuffer(
              buf,
              src.mimeType,
              {
                language,
                contextPhrases,
                granularity,
                requireConfiguredDefault: !language,
              },
              signal
            )
          } else {
            throw new PluginError("INVALID_REQUEST", "Invalid audio source")
          }
          if (runAbort?.signal.aborted) {
            throw new PluginError("CANCELLED", "Transcription cancelled")
          }
          capabilityScope.assertActive()
          return {
            response: {
              ...base,
              result: {
                text: rawResult.text,
                language: rawResult.language,
                durationSec: rawResult.durationSec,
                ...(rawResult.detectedLanguage
                  ? { detectedLanguage: rawResult.detectedLanguage }
                  : {}),
                ...(rawResult.segments ? { segments: rawResult.segments } : {}),
                ...(rawResult.words ? { words: rawResult.words } : {}),
              },
            },
          }
        } catch (err) {
          if (err instanceof PluginError) throw err
          if (runAbort?.signal.aborted || signal.aborted) {
            throw new PluginError("CANCELLED", "Transcription cancelled")
          }
          const msg = err instanceof Error ? err.message : String(err)
          if (msg.startsWith("ASR_NOT_CONFIGURED:")) {
            throw new PluginError(
              "DEPENDENCY_MISSING",
              msg.slice("ASR_NOT_CONFIGURED:".length).trim()
            )
          }
          if (
            msg.startsWith("INVALID_REQUEST:") ||
            msg.startsWith("UNSUPPORTED_FORMAT:")
          ) {
            throw new PluginError(
              "INVALID_REQUEST",
              msg.replace(/^(INVALID_REQUEST|UNSUPPORTED_FORMAT):\s*/, "")
            )
          }
          if (msg.startsWith("NOT_FOUND:")) {
            throw new PluginError(
              "DOCUMENT_UNAVAILABLE",
              msg.slice("NOT_FOUND:".length).trim()
            )
          }
          if (msg.startsWith("BUSY:")) {
            throw new PluginError("BUSY", msg.slice("BUSY:".length).trim())
          }
          throw new PluginError("IO_ERROR", msg)
        } finally {
          releaseActionTimeout?.()
          if (tableRunId && runAbort) {
            const active = instance.tableModelRuns?.get(tableRunId)
            active?.delete(runAbort)
            if (active && !active.size)
              instance.tableModelRuns?.delete(tableRunId)
          }
        }
      }
      if (
        request.method === "ai.translate" ||
        request.method === "ai.translationStatus"
      ) {
        const space = session.canonical.id
        const pkg = await this.store.read(instance.hash)
        if (
          instance.embedded ||
          binding.hash !== instance.hash ||
          !pkg.manifest.ai?.includes("translate") ||
          !this.backgroundOwnerActive(owner, space)
        ) {
          throw new PluginError(
            "PERMISSION_DENIED",
            "Local translation access not approved for this plugin and Space"
          )
        }
        const authorize = async () => {
          const config = await this.store.config()
          const grant = config.spaces[space]?.plugins[instance.pluginId]
          capabilityScope.assertActive()
          if (
            !grant?.enabled ||
            grant.agentApproval !== instance.hash ||
            config.installed[instance.pluginId]?.hash !== instance.hash ||
            !this.backgroundOwnerActive(owner, space)
          ) {
            throw new PluginError(
              "PERMISSION_DENIED",
              "Local translation access approval expired"
            )
          }
        }
        await authorize()
        let tableRunId: string | undefined
        if (instance.extension && instance.table) {
          const envelope = object(request.params)
          if (typeof envelope.runId !== "string" || !envelope.runId)
            throw new PluginError("PERMISSION_DENIED", "No table action")
          tableRunId = envelope.runId
          capabilityParams = envelope.args
        }
        const p = object(capabilityParams)
        const isStatus = request.method === "ai.translationStatus"
        const expectedKeys = isStatus ? "source,target" : "source,target,text"
        if (
          Object.keys(p).sort().join() !== expectedKeys ||
          !isTranslationLanguage(p.source) ||
          !isTranslationLanguage(p.target) ||
          p.source === p.target ||
          (!isStatus &&
            (typeof p.text !== "string" ||
              p.text.length === 0 ||
              p.text.length > MAX_TRANSLATION_TEXT_CHARS))
        ) {
          throw new PluginError(
            "INVALID_REQUEST",
            "Invalid translation request"
          )
        }
        const { source, target } = p
        const isEnabled = async () => {
          try {
            return (await this.translationEnabled()) === true
          } catch {
            return false
          }
        }
        const enabled = await isEnabled()
        capabilityScope.assertActive()
        if (isStatus) {
          if (!enabled) {
            return {
              response: { ...base, result: { status: "disabled" } },
            }
          }
          const prepared = await prepareTranslationModels({
            source,
            target,
            download: false,
          }).catch(() => {
            throw new PluginError("IO_ERROR", "Cannot check translation models")
          })
          await authorize()
          const stillEnabled = await isEnabled()
          capabilityScope.assertActive()
          const status =
            !stillEnabled || (!prepared.ok && prepared.error === "disabled")
              ? "disabled"
              : prepared.ok
                ? "ready"
                : "download-required"
          return { response: { ...base, result: { status } } }
        }
        if (!enabled) {
          throw new PluginError(
            "DEPENDENCY_MISSING",
            "Local translation is disabled"
          )
        }
        const releaseActionTimeout = instance.invocation?.waitForHostDialog()
        let runAbort: AbortController | undefined
        let signal = capabilityScope.signal
        if (tableRunId) {
          runAbort = new AbortController()
          const runs =
            instance.tableModelRuns ??
            (instance.tableModelRuns = new Map<string, Set<AbortController>>())
          const active = runs.get(tableRunId) ?? new Set<AbortController>()
          active.add(runAbort)
          runs.set(tableRunId, active)
          signal = AbortSignal.any([capabilityScope.signal, runAbort.signal])
        }
        try {
          const result = await translateLocal({
            source,
            target,
            text: p.text as string,
            download: false,
          })
          await authorize()
          const stillEnabled = await isEnabled()
          if (signal.aborted) {
            throw new PluginError("CANCELLED", "Translation cancelled")
          }
          capabilityScope.assertActive()
          if (!stillEnabled)
            throw new PluginError(
              "DEPENDENCY_MISSING",
              "Local translation is disabled"
            )
          if (!result.ok) {
            if (result.error === "disabled") {
              throw new PluginError(
                "DEPENDENCY_MISSING",
                "Local translation is disabled"
              )
            }
            if (result.error === "download-required") {
              throw new PluginError(
                "DEPENDENCY_MISSING",
                "Local translation model is not downloaded"
              )
            }
            if (result.error === "busy") {
              throw new PluginError("BUSY", "Local translation is busy")
            }
            if (result.error === "invalid") {
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid translation request"
              )
            }
            throw new PluginError("IO_ERROR", "Local translation failed")
          }
          return {
            response: { ...base, result: { text: result.text } },
          }
        } catch (error) {
          if (error instanceof PluginError) throw error
          if (runAbort?.signal.aborted || signal.aborted) {
            throw new PluginError("CANCELLED", "Translation cancelled")
          }
          throw new PluginError("IO_ERROR", "Local translation failed")
        } finally {
          releaseActionTimeout?.()
          if (tableRunId && runAbort) {
            const active = instance.tableModelRuns?.get(tableRunId)
            active?.delete(runAbort)
            if (active && !active.size)
              instance.tableModelRuns?.delete(tableRunId)
          }
        }
      }
      if (request.method === "agent.database") {
        if (
          !instance.agentDatabase ||
          !this.agentTools ||
          binding.hash !== instance.hash ||
          !("callRuntime" in session)
        )
          throw new PluginError("PERMISSION_DENIED", "Database unavailable")
        const result = await this.agentTools.databasePage(
          session as SpaceSession,
          instance.pluginId,
          instance.hash,
          object(request.params),
          () =>
            this.instances.get(ticket) === instance &&
            this.backgroundOwnerActive(owner, session.canonical.id)
        )
        return { response: { ...base, result } }
      }
      if (request.method === "agent.askSkill") {
        const spaceId = session.canonical.id
        const { skillId, context } = object(capabilityParams)
        if (
          !instance.eidos ||
          instance.embedded ||
          instance.extension ||
          binding.hash !== instance.hash ||
          typeof skillId !== "string" ||
          typeof context !== "string" ||
          !context.trim() ||
          context.length > 12000 ||
          /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/.test(
            context
          ) ||
          context.includes("[Space references]")
        )
          throw new PluginError("INVALID_REQUEST", "Invalid skill draft")
        const pkg = await this.store.read(instance.hash)
        const config = await this.store.config()
        const grant = config.spaces[spaceId]?.plugins[instance.pluginId]
        if (
          !grant?.enabled ||
          grant.agentApproval !== instance.hash ||
          config.installed[instance.pluginId]?.hash !== instance.hash ||
          !pkg.manifest.agent?.skills?.some((s) => s.id === skillId)
        )
          throw new PluginError("PERMISSION_DENIED", "Skill unavailable")
        instance.scope.assertActive()
        return {
          response: { ...base, result: null },
          agentDraft: {
            spaceId,
            sessionId: "",
            sideSkill: true,
            text:
              "/plugin:" +
              instance.pluginId +
              ":" +
              skillId +
              " " +
              context.trim(),
          },
        }
      }
      if (request.method === "agent.proposeDraft") {
        const sessionId = instance.draftSession
        const spaceId = session.canonical.id
        if (
          !sessionId ||
          binding.hash !== instance.hash ||
          (await this.store.config()).spaces[spaceId]?.plugins[
            instance.pluginId
          ]?.agentApproval !== instance.hash
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Draft proposals unavailable"
          )
        const { text } = object(capabilityParams)
        if (
          typeof text !== "string" ||
          !text.trim() ||
          text.length > 8192 ||
          text.trimStart().startsWith("/") ||
          /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/.test(
            text
          )
        )
          throw new PluginError("INVALID_REQUEST", "Invalid draft text")
        capabilityScope.assertActive()
        return {
          response: { ...base, result: null },
          agentDraft: { spaceId, sessionId, text: text.trim() },
        }
      }
      if (
        request.method === "agent.observe" ||
        request.method === "agent.unobserve"
      ) {
        const { id } = object(capabilityParams)
        if (typeof id !== "string" || !id || id.length > 128)
          throw new PluginError("INVALID_REQUEST", "Invalid activity observer")
        if (request.method === "agent.unobserve") {
          instance.observations.get(id)?.dispose()
          return { response: { ...base, result: null } }
        }
        const space = session.canonical.id
        const approved = async () => {
          const config = await this.store.config()
          const grant = config.spaces[space]?.plugins[instance.pluginId]
          return (
            grant?.enabled &&
            grant.agentApproval === instance.hash &&
            config.installed[instance.pluginId]?.hash === instance.hash &&
            this.backgroundOwnerActive(owner, space)
          )
        }
        if (
          !instance.agentObserver ||
          binding.hash !== instance.hash ||
          !(await this.store.read(instance.hash)).manifest.agent?.observe ||
          !(await approved())
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Pite activity is unavailable"
          )
        capabilityScope.assertActive()
        if (instance.observations.has(id) || instance.observations.size >= 64)
          throw new PluginError(
            "INVALID_REQUEST",
            "Duplicate or excessive observers"
          )
        let revision = 0
        const off = activityStream(owner, space).subscribe(
          (sessions) => {
            const current = ++revision
            void approved()
              .then((ok) => {
                if (current !== revision || capabilityScope.signal.aborted)
                  return
                if (!ok) return subscription.dispose()
                emit({
                  protocol: PLUGIN_PROTOCOL,
                  apiVersion: 1,
                  observation: id,
                  value: instance.resultSession
                    ? sessions.filter((s) => s.id === instance.resultSession)
                    : sessions,
                })
              })
              .catch(() => subscription.dispose())
          },
          instance.agentMetrics,
          instance.sessionTitles
        )
        const subscription = {
          dispose: () => {
            revision++
            off()
            instance.observations.delete(id)
            capabilityScope.signal.removeEventListener(
              "abort",
              subscription.dispose
            )
          },
        }
        instance.observations.set(id, subscription)
        capabilityScope.signal.addEventListener("abort", subscription.dispose, {
          once: true,
        })
        return { response: { ...base, result: null } }
      }
      if (request.method.startsWith("sidecar.")) {
        const pkg = await this.store.read(instance.hash)
        const cwd = session.canonical.root
        if (
          !pkg.manifest.sidecar ||
          !this.sidecars ||
          !cwd ||
          instance.embedded ||
          instance.extension
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Native sidecar unavailable"
          )
        const authorize = async () => {
          const current = await this.store.binding(
            instance.pluginId,
            session.canonical.id
          )
          if (
            !current?.enabled ||
            current.hash !== instance.hash ||
            !this.backgroundOwnerActive(owner, session.canonical.id)
          )
            throw new PluginError(
              "PERMISSION_DENIED",
              "Native process grant revoked"
            )
        }
        const native: SidecarBinding = {
          owner,
          space: session.canonical.id,
          hash: instance.hash,
          cwd,
          manifest: this.displayManifest(pkg),
          authorize,
        }
        await authorize()
        capabilityScope.assertActive()
        const params = object(capabilityParams ?? {})
        if (
          request.method === "sidecar.observe" ||
          request.method === "sidecar.unobserve"
        ) {
          if (
            typeof params.id !== "string" ||
            !params.id ||
            params.id.length > 128
          )
            throw new PluginError("INVALID_REQUEST", "Invalid sidecar observer")
          const observation = params.id
          if (request.method === "sidecar.unobserve") {
            instance.observations.get(observation)?.dispose()
          } else {
            if (
              instance.observations.has(observation) ||
              instance.observations.size >= 64
            )
              throw new PluginError(
                "INVALID_REQUEST",
                "Duplicate or excessive observers"
              )
            const unsubscribe = this.sidecars.observe(native, (value) => {
              if (!capabilityScope.signal.aborted)
                emit({
                  protocol: PLUGIN_PROTOCOL,
                  apiVersion: 1,
                  observation,
                  value,
                })
            })
            const subscription = {
              dispose: () => {
                unsubscribe()
                instance.observations.delete(observation)
              },
            }
            instance.observations.set(observation, subscription)
            capabilityScope.subscriptions.add(subscription)
          }
          return { response: { ...base, result: null } }
        }
        let result: unknown = null
        switch (request.method) {
          case "sidecar.status":
            result = await this.sidecars.status(native)
            break
          case "sidecar.start":
            await this.sidecars.start(
              native,
              capabilityScope.signal,
              params.launch
            )
            break
          case "sidecar.stop":
            await this.sidecars.stop(native)
            break
          case "sidecar.send":
            await this.sidecars.send(native, (params.data ?? null) as JsonValue)
            break
          default:
            throw new PluginError("INVALID_REQUEST", "Unknown sidecar method")
        }
        await authorize()
        capabilityScope.assertActive()
        return { response: { ...base, result } }
      }
      if (request.method.startsWith("background.")) {
        const pkg = await this.store.read(instance.hash)
        if (!pkg.manifest.background || !this.backgrounds || instance.embedded)
          throw new PluginError("PERMISSION_DENIED", "Background unavailable")
        const backgroundBinding = await this.backgroundBinding(
          owner,
          session.canonical.id,
          instance.pluginId,
          instance.hash
        )
        const { authorize } = backgroundBinding
        capabilityScope.assertActive()
        if (
          request.method === "background.observe" ||
          request.method === "background.unobserve"
        ) {
          const p = object(capabilityParams)
          if (typeof p.id !== "string" || !p.id || p.id.length > 128)
            throw new PluginError(
              "INVALID_REQUEST",
              "Invalid background observer"
            )
          const observation = p.id
          if (request.method === "background.unobserve") {
            instance.observations.get(observation)?.dispose()
            instance.observations.delete(observation)
          } else {
            if (
              instance.observations.has(observation) ||
              instance.observations.size >= 64
            )
              throw new PluginError(
                "INVALID_REQUEST",
                "Duplicate or excessive observers"
              )
            const resume = instance.invocation?.waitForHostDialog()
            let background: Awaited<ReturnType<PluginBackgroundHost["start"]>>
            try {
              background = await this.backgrounds.start(
                backgroundBinding,
                capabilityScope.signal
              )
            } finally {
              resume?.()
            }
            capabilityScope.assertActive()
            const unsubscribe = background.onMessage((value) => {
              if (!capabilityScope.signal.aborted)
                emit({
                  protocol: PLUGIN_PROTOCOL,
                  apiVersion: 1,
                  observation,
                  value,
                })
            })
            const subscription = {
              dispose: () => {
                unsubscribe()
                instance.observations.delete(observation)
              },
            }
            instance.observations.set(observation, subscription)
            capabilityScope.subscriptions.add(subscription)
          }
          return { response: { ...base, result: null } }
        }
        const resume = [
          "background.requestDevice",
          "background.start",
          "background.request",
          "background.postMessage",
        ].includes(request.method)
          ? instance.invocation?.waitForHostDialog()
          : undefined
        let result: JsonValue
        try {
          result = await this.backgrounds.request(
            backgroundBinding,
            request.method,
            (capabilityParams == null
              ? null
              : (object(capabilityParams).data ?? null)) as JsonValue,
            capabilityScope.signal
          )
        } finally {
          resume?.()
        }
        await authorize()
        capabilityScope.assertActive()
        return { response: { ...base, result } }
      }
      if (request.method.startsWith("network.fetch")) {
        const pkg = await this.store.read(instance.hash)
        if (binding.hash !== instance.hash)
          throw new PluginError("PERMISSION_DENIED", "Plugin revision changed")
        const result = await this.fetches.request(
          request.method,
          capabilityParams,
          pkg.manifest.browser?.networkOrigins ??
            (pkg.manifest.browser?.network ? ["*"] : []),
          capabilityScope.signal
        )
        capabilityScope.assertActive()
        return { response: { ...base, result } }
      }
      if (request.method === "network.read") {
        const pkg = await this.store.read(instance.hash)
        if (binding.hash !== instance.hash)
          throw new PluginError("PERMISSION_DENIED", "Plugin revision changed")
        const result = await readPluginNetwork(
          capabilityParams,
          pkg.manifest.browser?.networkOrigins ??
            (pkg.manifest.browser?.network ? ["*"] : []),
          capabilityScope.signal
        )
        capabilityScope.assertActive()
        return { response: { ...base, result } }
      }
      if (request.method.startsWith("storage.")) {
        const pkg = await this.store.read(instance.hash)
        if (!pkg.manifest.storage || binding.hash !== instance.hash)
          throw new PluginError(
            "PERMISSION_DENIED",
            "Plugin storage not granted"
          )
        if (
          ["storage.readVersioned", "storage.compareAndWrite"].includes(
            request.method
          ) &&
          !pkg.manifest.storage.atomic
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Atomic storage not granted"
          )
        let storage = this.storage.get(instance.pluginId)
        if (!storage) {
          storage = new PluginStorage(
            path.join(this.store.directory, "data", instance.pluginId)
          )
          this.storage.set(instance.pluginId, storage)
        }
        const result = await storage.request(
          request.method,
          capabilityParams,
          pkg.manifest.storage.maxBytes,
          () => capabilityScope.assertActive()
        )
        capabilityScope.assertActive()
        return { response: { ...base, result } }
      }
      if (request.method.startsWith("eidos.connection.")) {
        const params = object(capabilityParams)
        if (typeof params.connection !== "string")
          throw new PluginError("INVALID_REQUEST", "Invalid connection")
        await this.connectionAccess(
          owner,
          instance.session,
          ticket,
          params.connection,
          false,
          instance.extension ? instance.invocation?.id : undefined
        )
        capabilityScope.assertActive()
        return { response: { ...base, result: null } }
      }
      if (request.method.startsWith("eidos.")) {
        const capability = request.method.startsWith("eidos.pluginConfig.")
          ? "eidos/config"
          : "eidos/schema"
        if (
          (!instance.eidos && !instance.table) ||
          !instance.capabilities?.includes(capability) ||
          (instance.table && capability === "eidos/config") ||
          binding.hash !== instance.hash ||
          (request.method === "eidos.pluginConfig.write" &&
            !instance.tableWritable)
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Eidos capability not granted"
          )
        return { response: { ...base, result: null } }
      }
      if (request.method.startsWith("table.")) {
        if (binding.hash !== instance.hash)
          throw new PluginError("PERMISSION_DENIED", "Plugin revision changed")
        // Provider registration carries no table data authority.
        if (request.method === "table.actions.ready" && instance.extension)
          return { response: { ...base, result: null } }
        if (
          request.method === "table.actions.result" &&
          instance.extension &&
          instance.table
        ) {
          const { runId } = object(request.params)
          if (typeof runId === "string" && runId)
            this.cancelTableAction(owner, ticket, runId)
          return { response: { ...base, result: null } }
        }
        const capability = request.method.startsWith("table.pluginConfig.")
          ? "eidos/config"
          : "eidos/table"
        if (!instance.extension && !instance.capabilities?.includes(capability))
          throw new PluginError(
            "PERMISSION_DENIED",
            "Eidos capability not granted"
          )
        if (!instance.table)
          throw new PluginError("PERMISSION_DENIED", "Not a table view")
        if (
          request.method === "table.pluginConfig.write" &&
          !instance.tableWritable
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "Table view has no write access"
          )
        // The workbench adapter supplies only this mounted view's data source;
        // guests cannot send runtime session handles across this boundary.
        return { response: { ...base, result: null } }
      }
      if (
        request.method.startsWith("extension.") ||
        request.method === "action.complete" ||
        request.method === "formatter.complete"
      ) {
        const extension = instance.extension
        if (!extension)
          throw new PluginError(
            "PERMISSION_DENIED",
            "Not an extension container"
          )
        const p = object(request.params)
        if (request.method === "extension.ready") {
          if (
            extension.registered ||
            Object.keys(p).some(
              (k) => !["actions", "formatters", "hooks"].includes(k)
            ) ||
            !Array.isArray(p.hooks ?? []) ||
            ((p.hooks as unknown[] | undefined) ?? []).length !==
              extension.hooks.length ||
            new Set((p.hooks as unknown[] | undefined) ?? []).size !==
              extension.hooks.length ||
            ((p.hooks as unknown[] | undefined) ?? []).some(
              (id) => !extension.hooks.some((h) => h.id === id)
            ) ||
            !Array.isArray(p.formatters ?? []) ||
            ((p.formatters as unknown[] | undefined) ?? []).length !==
              extension.formatters.length ||
            new Set((p.formatters as unknown[] | undefined) ?? []).size !==
              extension.formatters.length ||
            ((p.formatters as unknown[] | undefined) ?? []).some(
              (id) => !extension.formatters.some((f) => f.id === id)
            ) ||
            !Array.isArray(p.actions) ||
            p.actions.length !== extension.declarations.length ||
            new Set(p.actions).size !== p.actions.length ||
            p.actions.some(
              (id) => !extension.declarations.some((a) => a.id === id)
            )
          ) {
            this.close(owner, ticket)
            throw new PluginError(
              "REGISTRATION_CONFLICT",
              "Activation must register all declared actions exactly once"
            )
          }
          extension.registered = new Set(p.actions as string[])
          extension.registeredFormatters = new Set(
            (p.formatters as string[] | undefined) ?? []
          )
          extension.resolve()
        } else if (request.method === "extension.failed") {
          extension.reject(
            new PluginError(
              "IO_ERROR",
              typeof p.message === "string"
                ? p.message.slice(0, 4096)
                : "Activation failed"
            )
          )
          this.close(owner, ticket)
        } else if (request.method === "extension.unregister") {
          if (
            typeof p.id !== "string" ||
            Object.keys(p).some((k) => !["id", "kind"].includes(k)) ||
            (p.kind !== undefined &&
              p.kind !== "formatter" &&
              p.kind !== "hook")
          )
            throw new PluginError("INVALID_REQUEST", "Invalid registration")
          if (p.kind === "formatter")
            extension.registeredFormatters.delete(p.id)
          else if (p.kind !== "hook") extension.registered?.delete(p.id)
        } else if (request.method === "formatter.complete") {
          const invocation = instance.invocation
          if (
            !invocation?.format ||
            invocation.id !== p.invocation ||
            invocation.format.applying
          )
            throw new PluginError(
              "INSTANCE_CLOSED",
              "Formatter already finished"
            )
          invocation.format.applying = true
          try {
            if (
              Object.keys(p).some(
                (k) => !["invocation", "text", "error"].includes(k)
              )
            )
              throw new Error("Invalid formatter result")
            if (p.error !== undefined)
              throw new Error(String(p.error).slice(0, 4096))
            if (typeof p.text !== "string")
              throw new Error("Formatter must return text")
            const result = await invocation.document!.edit({
              text: p.text,
              expectedVersion: invocation.format.version,
              label: "Format document",
            })
            if (result.status === "stale")
              throw new PluginError(
                "STALE_REVISION",
                "Document changed during formatting; result discarded"
              )
            invocation.finish()
          } catch (error) {
            invocation.finish(
              error instanceof Error ? error : new Error(String(error))
            )
          }
        } else {
          if (
            typeof p.invocation !== "string" ||
            p.invocation !== instance.invocation?.id ||
            instance.invocation?.format ||
            Object.keys(p).some((k) => !["invocation", "error"].includes(k)) ||
            (p.error !== undefined &&
              (typeof p.error !== "string" || p.error.length > 4096))
          )
            throw new PluginError("INSTANCE_CLOSED", "Action already finished")
          instance.invocation.finish(
            typeof p.error === "string"
              ? new PluginError("IO_ERROR", p.error)
              : undefined
          )
        }
        return { response: { ...base, result: null } }
      }
      let params = request.params
      let copy = instance.copy,
        doc = instance.document
      let draftPath = instance.path
      if (instance.extension && request.method !== "view.ready") {
        const invocation = instance.invocation
        if (!invocation || invocation.format)
          throw new PluginError(
            "PERMISSION_DENIED",
            "No active action capability"
          )
        const envelope = object(params)
        if (
          !invocation ||
          Object.keys(envelope).sort().join() !== "args,invocation" ||
          envelope.invocation !== invocation.id
        )
          throw new PluginError(
            "PERMISSION_DENIED",
            "No active action capability"
          )
        invocation.scope.assertActive()
        params = envelope.args
        copy = invocation.copy
        doc = invocation.document
        draftPath = invocation.path ?? ""
      }
      if (
        [
          "view.ready",
          "document.read",
          "document.save",
          "document.undo",
          "document.redo",
        ].includes(request.method) &&
        params !== null
      )
        throw new PluginError("INVALID_REQUEST", "Unexpected parameters")
      if (instance.pending >= 64 || instance.ids.has(request.id))
        throw new PluginError(
          "INVALID_REQUEST",
          "Duplicate or excessive pending requests"
        )
      instance.pending++
      instance.ids.add(request.id)
      try {
        if (request.method.startsWith("document.") && !doc)
          throw new PluginError(
            "PERMISSION_DENIED",
            "This contribution has no document binding"
          )
        let result: unknown
        let navigation: PluginRpcResult["navigation"]
        let openFile: string | undefined
        let openFileInSidebar: string | undefined
        if (
          (request.method.startsWith("settings.") ||
            request.method.startsWith("fs.") ||
            request.method.startsWith("filemeta.") ||
            request.method === "ui.openFile") &&
          binding.hash !== instance.hash
        )
          throw new PluginError("PERMISSION_DENIED", "Plugin revision changed")
        const hasWorkspaceFiles =
          instance.workspaceFiles === true ||
          (typeof instance.workspaceFiles === "object" &&
            instance.workspaceFiles.read !== false)
        const contributionWritable = instance.invocation
          ? instance.invocation.access === "write"
          : instance.tableWritable === true
        const hasWorkspaceWrite =
          contributionWritable &&
          (instance.workspaceFiles === true ||
            (typeof instance.workspaceFiles === "object" &&
              instance.workspaceFiles.write === true))
        const activeFilePath = instance.invocation?.path || instance.path
        const isFileView = !!activeFilePath
        const assertDirectWrite = (target: string) => {
          const identity = this.sessions.get(session)
          if (identity && this.copies.has(identity, target))
            throw new PluginError(
              "BUSY",
              "File has a host working copy; use document editing and save"
            )
        }
        switch (request.method) {
          case "filemeta.read":
          case "filemeta.patch": {
            const p = object(params)
            const permission = instance.workspaceFileMeta
            if (
              typeof p.namespace !== "string" ||
              !permission?.namespaces.includes(p.namespace)
            )
              throw new PluginError(
                "PERMISSION_DENIED",
                "File property namespace was not declared"
              )
            if (typeof p.path !== "string")
              throw new PluginError("INVALID_REQUEST", "File path is required")
            const target = normalizeMutableRelativePath(p.path)
            if (!hasWorkspaceFiles && target !== activeFilePath)
              throw new PluginError(
                "PERMISSION_DENIED",
                "File is outside the bound contribution"
              )
            if (request.method === "filemeta.patch") {
              if (!contributionWritable || permission.write !== true)
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "File property writes were not declared"
                )
              const patch = fileMetaPatch(p.patch)
              if (!session.patchFileMeta)
                throw new PluginError(
                  "UNSUPPORTED_API",
                  "File properties unavailable"
                )
              result = await session.patchFileMeta(target, p.namespace, patch)
            } else {
              if (!session.readFileMeta)
                throw new PluginError(
                  "UNSUPPORTED_API",
                  "File properties unavailable"
                )
              result = await session.readFileMeta(target, p.namespace)
            }
            break
          }
          case "view.ready":
            instance.mounted?.()
            result = null
            break
          case "fs.url": {
            const p = params ? object(params) : {}
            const target =
              typeof p.path === "string" && p.path.trim() ? p.path : undefined
            if (!session.previewMediaFile)
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "Media preview unavailable in this session"
              )
            if (!target && isFileView) {
              if (instance.mediaPreviewUrl) {
                result = { url: instance.mediaPreviewUrl }
              } else {
                const info = await session.previewMediaFile(activeFilePath)
                result = { url: info.previewUrl }
              }
            } else if (target) {
              if (hasWorkspaceFiles) {
                const norm = normalizeMutableRelativePath(target)
                const info = await session.previewMediaFile(norm)
                result = { url: info.previewUrl }
              } else if (isFileView) {
                const info = await session.previewMediaFile(
                  activeFilePath,
                  target
                )
                result = { url: info.previewUrl }
              } else {
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Workspace file access was not declared"
                )
              }
            } else {
              throw new PluginError(
                "INVALID_REQUEST",
                "Target file path is required"
              )
            }
            break
          }
          case "fs.readText": {
            const p = object(params)
            if (typeof p.path !== "string" || !p.path.trim())
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            let targetPath: string
            if (hasWorkspaceFiles) {
              try {
                targetPath = normalizeMutableRelativePath(p.path)
              } catch {
                throw new PluginError("INVALID_REQUEST", "Invalid file path")
              }
            } else if (isFileView) {
              const currentDir = path.dirname(activeFilePath)
              if (
                /[\\/\u0000-\u001f]|\.\./.test(p.path) &&
                p.path.includes("/")
              ) {
                try {
                  const norm = normalizeMutableRelativePath(p.path)
                  if (
                    currentDir === "."
                      ? norm.includes("/")
                      : !norm.startsWith(`${currentDir}/`)
                  ) {
                    throw new PluginError(
                      "PERMISSION_DENIED",
                      "Access outside file directory denied"
                    )
                  }
                  targetPath = norm
                } catch (e) {
                  if (e instanceof PluginError) throw e
                  throw new PluginError("INVALID_REQUEST", "Invalid file path")
                }
              } else {
                if (session.readSidecarText) {
                  const sidecar = await session.readSidecarText(
                    activeFilePath,
                    p.path
                  )
                  if (sidecar) {
                    result = { text: sidecar.text }
                    break
                  }
                }
                const filename = p.path.startsWith("./")
                  ? p.path.slice(2)
                  : p.path
                targetPath =
                  currentDir === "." ? filename : `${currentDir}/${filename}`
              }
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace file access was not declared"
              )
            }
            if (session.readTextFile) {
              result = { text: await session.readTextFile(targetPath) }
            } else {
              const preview = await session.previewTextFile(targetPath)
              if (preview.type !== "text" || preview.truncated) {
                throw new PluginError(
                  "DOCUMENT_UNAVAILABLE",
                  "File is unavailable or too large"
                )
              }
              result = { text: preview.content }
            }
            break
          }
          case "fs.writeText": {
            const p = object(params)
            if (typeof p.path !== "string" || typeof p.content !== "string")
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid write arguments"
              )
            let targetPath: string
            if (hasWorkspaceWrite) {
              try {
                targetPath = normalizeMutableRelativePath(p.path)
              } catch {
                throw new PluginError("INVALID_REQUEST", "Invalid file path")
              }
            } else if (
              isFileView &&
              (instance.tableWritable ||
                (instance.invocation && instance.invocation.access === "write"))
            ) {
              const currentDir = path.dirname(activeFilePath)
              const filename = p.path.startsWith("./")
                ? p.path.slice(2)
                : p.path
              if (/[\\/\u0000-\u001f]|\.\./.test(filename)) {
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Access outside file directory denied"
                )
              }
              targetPath =
                currentDir === "." ? filename : `${currentDir}/${filename}`
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace write access was not declared"
              )
            }
            if (!session.writeTextFile) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "File writing unavailable"
              )
            }
            assertDirectWrite(targetPath)
            await session.writeTextFile(targetPath, p.content)
            result = null
            break
          }
          case "fs.readBinary": {
            const p = object(params)
            if (typeof p.path !== "string" || !p.path.trim())
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            let targetPath: string
            if (hasWorkspaceFiles) {
              try {
                targetPath = normalizeMutableRelativePath(p.path)
              } catch {
                throw new PluginError("INVALID_REQUEST", "Invalid file path")
              }
            } else if (isFileView) {
              const currentDir = path.dirname(activeFilePath)
              const filename = p.path.startsWith("./")
                ? p.path.slice(2)
                : p.path
              if (/[\\/\u0000-\u001f]|\.\./.test(filename)) {
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Access outside file directory denied"
                )
              }
              targetPath =
                currentDir === "." ? filename : `${currentDir}/${filename}`
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace file access was not declared"
              )
            }
            if (!session.readBinaryFile) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "Binary read unavailable"
              )
            }
            const buf = await session.readBinaryFile(targetPath)
            result = { data: Buffer.from(buf).toString("base64") }
            break
          }
          case "fs.writeBinary": {
            if (!hasWorkspaceWrite && !isFileView) {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace write access was not declared"
              )
            }
            const p = object(params)
            if (typeof p.path !== "string" || typeof p.data !== "string")
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid write arguments"
              )
            let targetPath: string
            if (hasWorkspaceWrite) {
              try {
                targetPath = normalizeMutableRelativePath(p.path)
              } catch {
                throw new PluginError("INVALID_REQUEST", "Invalid file path")
              }
            } else if (
              isFileView &&
              (instance.tableWritable ||
                (instance.invocation && instance.invocation.access === "write"))
            ) {
              const currentDir = path.dirname(activeFilePath)
              const filename = p.path.startsWith("./")
                ? p.path.slice(2)
                : p.path
              if (/[\\/\u0000-\u001f]|\.\./.test(filename)) {
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Access outside file directory denied"
                )
              }
              targetPath =
                currentDir === "." ? filename : `${currentDir}/${filename}`
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace write access was not declared"
              )
            }
            if (!session.writeBinaryFile) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "Binary write unavailable"
              )
            }
            const buf = Buffer.from(p.data, "base64")
            assertDirectWrite(targetPath)
            await session.writeBinaryFile(targetPath, buf)
            result = null
            break
          }
          case "fs.stream.stat": {
            const p = object(params)
            if (typeof p.path !== "string") {
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            }
            const targetPath = this.resolveReadableFilePath(instance, p.path)
            const root = session.canonical.root
            if (!root) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "Space root unavailable"
              )
            }
            result = await this.fileStreams.statFile(root, targetPath)
            break
          }
          case "fs.stream.openRead": {
            const p = object(params)
            if (typeof p.path !== "string") {
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            }
            const targetPath = this.resolveReadableFilePath(instance, p.path)
            const root = session.canonical.root
            if (!root) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "Space root unavailable"
              )
            }
            result = await this.fileStreams.openRead(
              owner,
              ticket,
              root,
              targetPath,
              typeof p.start === "number" ? p.start : undefined,
              typeof p.end === "number" ? p.end : undefined
            )
            break
          }
          case "fs.stream.read": {
            const p = object(params)
            if (typeof p.streamId !== "string" || !p.streamId) {
              throw new PluginError("INVALID_REQUEST", "Invalid streamId")
            }
            result = await this.fileStreams.read(
              owner,
              ticket,
              p.streamId,
              typeof p.maxBytes === "number" ? p.maxBytes : undefined
            )
            break
          }
          case "fs.stream.close": {
            const p = object(params)
            if (typeof p.streamId !== "string" || !p.streamId) {
              throw new PluginError("INVALID_REQUEST", "Invalid streamId")
            }
            await this.fileStreams.closeRead(owner, ticket, p.streamId)
            result = null
            break
          }
          case "fs.stream.openWrite": {
            const p = object(params)
            if (typeof p.path !== "string") {
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            }
            const targetPath = this.resolveWritableFilePath(instance, p.path)
            assertDirectWrite(targetPath)
            const root = session.canonical.root
            if (!root) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "Space root unavailable"
              )
            }
            result = await this.fileStreams.openWrite(
              owner,
              ticket,
              root,
              targetPath,
              { keepExistingData: p.keepExistingData === true }
            )
            break
          }
          case "fs.stream.write": {
            const p = object(params)
            if (
              typeof p.streamId !== "string" ||
              !p.streamId ||
              typeof p.data !== "string"
            ) {
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid stream write arguments"
              )
            }
            await this.fileStreams.write(owner, ticket, p.streamId, p.data)
            result = null
            break
          }
          case "fs.stream.commit": {
            const p = object(params)
            if (typeof p.streamId !== "string" || !p.streamId) {
              throw new PluginError("INVALID_REQUEST", "Invalid streamId")
            }
            await this.fileStreams.commitWrite(owner, ticket, p.streamId)
            result = null
            break
          }
          case "fs.stream.abort": {
            const p = object(params)
            if (typeof p.streamId !== "string" || !p.streamId) {
              throw new PluginError("INVALID_REQUEST", "Invalid streamId")
            }
            await this.fileStreams.abortWrite(owner, ticket, p.streamId)
            result = null
            break
          }
          case "fs.delete": {
            if (!hasWorkspaceWrite && !isFileView) {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace write access was not declared"
              )
            }
            const p = object(params)
            if (typeof p.path !== "string" || !p.path.trim())
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            let targetPath: string
            if (hasWorkspaceWrite) {
              try {
                targetPath = normalizeMutableRelativePath(p.path)
              } catch {
                throw new PluginError("INVALID_REQUEST", "Invalid file path")
              }
            } else if (
              isFileView &&
              (instance.tableWritable ||
                (instance.invocation && instance.invocation.access === "write"))
            ) {
              const currentDir = path.dirname(activeFilePath)
              const filename = p.path.startsWith("./")
                ? p.path.slice(2)
                : p.path
              if (/[\\/\u0000-\u001f]|\.\./.test(filename)) {
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Access outside file directory denied"
                )
              }
              targetPath =
                currentDir === "." ? filename : `${currentDir}/${filename}`
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace write access was not declared"
              )
            }
            if (!session.deleteFile) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "File deletion unavailable"
              )
            }
            assertDirectWrite(targetPath)
            await session.deleteFile(targetPath)
            result = null
            break
          }
          case "fs.rename": {
            if (!hasWorkspaceWrite && !isFileView) {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace write access was not declared"
              )
            }
            const p = object(params)
            if (typeof p.oldPath !== "string" || typeof p.newPath !== "string")
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid rename arguments"
              )
            let oldTarget: string
            let newTarget: string
            if (hasWorkspaceWrite) {
              try {
                oldTarget = normalizeMutableRelativePath(p.oldPath)
                newTarget = normalizeMutableRelativePath(p.newPath)
              } catch {
                throw new PluginError("INVALID_REQUEST", "Invalid file path")
              }
            } else if (
              isFileView &&
              (instance.tableWritable ||
                (instance.invocation && instance.invocation.access === "write"))
            ) {
              const currentDir = path.dirname(activeFilePath)
              const oldFile = p.oldPath.startsWith("./")
                ? p.oldPath.slice(2)
                : p.oldPath
              const newFile = p.newPath.startsWith("./")
                ? p.newPath.slice(2)
                : p.newPath
              if (
                /[\\/\u0000-\u001f]|\.\./.test(oldFile) ||
                /[\\/\u0000-\u001f]|\.\./.test(newFile)
              ) {
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Access outside file directory denied"
                )
              }
              oldTarget =
                currentDir === "." ? oldFile : `${currentDir}/${oldFile}`
              newTarget =
                currentDir === "." ? newFile : `${currentDir}/${newFile}`
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace write access was not declared"
              )
            }
            if (!session.renameFile) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "File rename unavailable"
              )
            }
            assertDirectWrite(oldTarget)
            assertDirectWrite(newTarget)
            await session.renameFile(oldTarget, newTarget)
            result = null
            break
          }
          case "fs.list": {
            const p = params ? object(params) : {}
            for (const key of ["recursive", "includeDirectories"]) {
              if (p[key] !== undefined && typeof p[key] !== "boolean")
                throw new PluginError(
                  "INVALID_REQUEST",
                  "Invalid file listing options"
                )
            }
            const extensions =
              p.extensions === undefined
                ? undefined
                : Array.isArray(p.extensions) &&
                    p.extensions.every((e) => typeof e === "string")
                  ? (p.extensions as string[])
                  : (() => {
                      throw new PluginError(
                        "INVALID_REQUEST",
                        "Invalid extensions filter"
                      )
                    })()
            if (hasWorkspaceFiles) {
              const folder =
                typeof p.folder === "string" && p.folder.trim()
                  ? normalizeMutableRelativePath(p.folder)
                  : ""
              if (session.listFiles) {
                result = await session.listFiles(folder, {
                  extensions,
                  recursive: p.recursive as boolean | undefined,
                  includeDirectories: p.includeDirectories as
                    | boolean
                    | undefined,
                })
              } else {
                result = []
              }
            } else if (isFileView) {
              const currentDir = path.dirname(activeFilePath)
              if (p.folder && typeof p.folder === "string") {
                const requested = normalizeMutableRelativePath(p.folder)
                if (
                  requested !== currentDir &&
                  !(currentDir === "." && requested === "")
                ) {
                  throw new PluginError(
                    "PERMISSION_DENIED",
                    "Access outside file directory denied"
                  )
                }
              }
              if (session.listSidecars) {
                const sidecars = await session.listSidecars(
                  activeFilePath,
                  extensions
                )
                result = sidecars.map((s) => ({
                  path: s.path,
                  name: s.name,
                  extension: s.extension,
                  size: s.size,
                  isDirectory: false,
                }))
              } else if (session.listFiles) {
                result = await session.listFiles(
                  currentDir === "." ? "" : currentDir,
                  { extensions }
                )
              } else {
                result = []
              }
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace file access was not declared"
              )
            }
            break
          }
          case "fs.stat": {
            const p = object(params)
            if (typeof p.path !== "string" || !p.path.trim())
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            let targetPath: string
            if (hasWorkspaceFiles) {
              try {
                targetPath = normalizeMutableRelativePath(p.path)
              } catch {
                result = null
                break
              }
            } else if (isFileView) {
              const currentDir = path.dirname(activeFilePath)
              const filename = p.path.startsWith("./")
                ? p.path.slice(2)
                : p.path
              if (
                /[\\/\u0000-\u001f]|\.\./.test(filename) &&
                filename.includes("/")
              ) {
                try {
                  const norm = normalizeMutableRelativePath(p.path)
                  if (
                    currentDir === "."
                      ? norm.includes("/")
                      : !norm.startsWith(`${currentDir}/`)
                  ) {
                    throw new PluginError(
                      "PERMISSION_DENIED",
                      "Access outside file directory denied"
                    )
                  }
                  targetPath = norm
                } catch (e) {
                  if (e instanceof PluginError) throw e
                  result = null
                  break
                }
              } else {
                targetPath =
                  currentDir === "." ? filename : `${currentDir}/${filename}`
              }
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace file access was not declared"
              )
            }
            if (session.statFile) {
              result = await session.statFile(targetPath)
            } else {
              result = null
            }
            break
          }
          case "fs.watch":
          case "fs.unwatch": {
            const p = object(params)
            const watching = request.method === "fs.watch"
            if (
              Object.keys(p).sort().join() !== (watching ? "id,path" : "id") ||
              typeof p.id !== "string" ||
              !p.id ||
              p.id.length > 128
            )
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid watcher request"
              )
            if (!watching) {
              instance.observations.get(p.id)?.dispose()
              instance.observations.delete(p.id)
              result = null
              break
            }
            if (
              typeof p.path !== "string" ||
              Buffer.byteLength(p.path) > 1024 ||
              instance.observations.has(p.id) ||
              instance.observations.size >= 64
            )
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid watcher request"
              )
            let folder: string
            if (hasWorkspaceFiles) {
              try {
                folder = p.path ? normalizeMutableRelativePath(p.path) : ""
              } catch {
                throw new PluginError("INVALID_REQUEST", "Invalid folder path")
              }
            } else if (isFileView) {
              const currentDir = path.dirname(activeFilePath)
              folder = currentDir === "." ? "" : currentDir
            } else {
              throw new PluginError(
                "PERMISSION_DENIED",
                "Workspace file access was not declared"
              )
            }
            const observation = p.id
            const watchFn = session.watchFiles
            if (!watchFn) {
              throw new PluginError(
                "DOCUMENT_UNAVAILABLE",
                "File watching unavailable"
              )
            }
            const subscription = watchFn.call(session, folder, () => {
              if (!instance.scope.signal.aborted)
                emit({
                  protocol: PLUGIN_PROTOCOL,
                  apiVersion: 1,
                  observation,
                  value: null,
                })
            })
            instance.observations.set(observation, subscription)
            instance.scope.subscriptions.add(subscription)
            result = null
            break
          }
          case "document.read":
            result = await doc!.read()
            break
          case "document.edit": {
            const p = object(params)
            if (
              Object.keys(p).some(
                (k) =>
                  !["text", "expectedVersion", "label", "group"].includes(k)
              )
            )
              throw new PluginError("INVALID_REQUEST", "Unknown edit field")
            result = await doc!.edit(
              p as unknown as Parameters<TextDocument["edit"]>[0]
            )
            break
          }
          case "document.save":
            result = await doc!.save()
            break
          case "document.undo":
            result = await doc!.undo()
            break
          case "document.redo":
            result = await doc!.redo()
            break
          case "document.observe":
          case "document.unobserve": {
            const p = object(params)
            if (
              Object.keys(p).join() !== "id" ||
              typeof p.id !== "string" ||
              !p.id ||
              p.id.length > 128
            )
              throw new PluginError("INVALID_REQUEST", "Invalid observer")
            if (request.method === "document.unobserve") {
              instance.observations.get(p.id)?.dispose()
              instance.observations.delete(p.id)
              result = null
              break
            }
            if (
              instance.observations.has(p.id) ||
              instance.observations.size >= 64
            )
              throw new PluginError(
                "INVALID_REQUEST",
                "Duplicate or excessive observers"
              )
            const observation = p.id
            const observed = await doc!.observe((value) => {
              if (!instance.scope.signal.aborted)
                emit({
                  protocol: PLUGIN_PROTOCOL,
                  apiVersion: 1,
                  observation,
                  value,
                  draftPath,
                  draft: value.dirty
                    ? {
                        text: value.text,
                        expectedRevision: copy!.persistedRevision(),
                      }
                    : null,
                })
            })
            instance.observations.set(observation, observed.subscription)
            result = observed.snapshot
            break
          }
          case "ui.notify": {
            const p = object(params)
            if (
              Object.keys(p).join() !== "message" ||
              typeof p.message !== "string" ||
              Buffer.byteLength(p.message) > 4096
            )
              throw new PluginError("INVALID_REQUEST", "Invalid notification")
            result = null
            break
          }
          case "ui.exportFile": {
            if (!this.exportFile || instance.extension)
              throw new PluginError(
                "PERMISSION_DENIED",
                "File export is unavailable for this contribution"
              )
            if (instance.exporting)
              throw new PluginError("BUSY", "A file export is already pending")
            const input = parseFileExport(params)
            const deadline = Date.now() + 300000
            const authorize = async () => {
              instance.scope.assertActive()
              const current = await this.store.binding(
                instance.pluginId,
                session.canonical.id
              )
              if (!current?.enabled || current.hash !== instance.hash)
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Plugin grant or revision changed"
                )
              instance.scope.assertActive()
              if (Date.now() >= deadline)
                throw new PluginError("TIMEOUT", "File export expired")
            }
            instance.exporting = true
            try {
              await authorize()
              result = await this.exportFile(owner, input, authorize)
            } finally {
              instance.exporting = false
            }
            break
          }
          case "settings.get":
          case "settings.set":
          case "settings.reset": {
            const p = object(params)
            if (
              typeof p.key !== "string" ||
              Object.keys(p).some((key) => !["key", "value"].includes(key))
            )
              throw new PluginError("INVALID_REQUEST", "Invalid plugin setting")
            if (request.method === "settings.get") {
              if ("value" in p)
                throw new PluginError(
                  "INVALID_REQUEST",
                  "Unexpected setting value"
                )
              const settings = await this.store.pluginSettings(
                session.canonical.id,
                instance.pluginId
              )
              if (!(p.key in settings))
                throw new PluginError(
                  "INVALID_REQUEST",
                  "Unknown plugin setting"
                )
              result = settings[p.key]
            } else {
              if (request.method === "settings.reset" && "value" in p)
                throw new PluginError(
                  "INVALID_REQUEST",
                  "Unexpected setting value"
                )
              await this.store.setPluginSetting(
                session.canonical.id,
                instance.pluginId,
                p.key,
                request.method === "settings.reset"
                  ? null
                  : (p.value as string | boolean | number)
              )
              result = null
            }
            break
          }
          case "ui.openFile": {
            const p = object(params)
            if (
              Object.keys(p).some(
                (key) => key !== "relativePath" && key !== "target"
              ) ||
              typeof p.relativePath !== "string" ||
              Buffer.byteLength(p.relativePath) > 1024
            )
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            if (
              p.target !== undefined &&
              p.target !== "main" &&
              p.target !== "sidebar"
            )
              throw new PluginError(
                "INVALID_REQUEST",
                "Invalid file open target"
              )
            let relativePath: string
            try {
              relativePath = normalizeMutableRelativePath(p.relativePath)
            } catch {
              throw new PluginError("INVALID_REQUEST", "Invalid file path")
            }
            if (p.target === "sidebar") {
              if (instance.embedded || !session.statFile)
                throw new PluginError("UNSUPPORTED_API", "Sidebar unavailable")
              if (relativePath !== activeFilePath && !hasWorkspaceFiles)
                throw new PluginError(
                  "PERMISSION_DENIED",
                  "Opening another Space file in the sidebar requires workspace.files read access"
                )
              const invocation = instance.invocation
              const file = await session.statFile(relativePath)
              instance.scope.assertActive()
              invocation?.scope.assertActive()
              if (!file || file.isDirectory)
                throw new PluginError(
                  "DOCUMENT_UNAVAILABLE",
                  "Space file unavailable"
                )
              openFileInSidebar = relativePath
            } else openFile = relativePath
            result = null
            break
          }
          case "ui.navigate": {
            const p = object(params)
            if (
              Object.keys(p).some(
                (key) => !["viewId", "route"].includes(key)
              ) ||
              typeof p.viewId !== "string" ||
              (p.route !== undefined &&
                (typeof p.route !== "string" ||
                  Buffer.byteLength(p.route) > 2048))
            )
              throw new PluginError("INVALID_REQUEST", "Invalid navigation")
            const pkg = await this.store.read(instance.hash)
            if (
              !pkg.manifest.views?.some(
                (view) => view.id === p.viewId && viewResource(view) === "page"
              )
            )
              throw new PluginError(
                "PERMISSION_DENIED",
                "Navigation is limited to this plugin's declared pages"
              )
            const key = `${instance.pluginId}/${p.viewId}`
            const route =
              typeof p.route === "string"
                ? p.route
                : await this.store.pageRoute(session.canonical.id, key)
            await this.store.setPageRoute(session.canonical.id, key, route)
            navigation = {
              key,
              route,
              ...(p.route === undefined ? { reuse: true } : {}),
            }
            result = null
            break
          }
        }
        const state = copy?.snapshot()
        return {
          response: { ...base, result },
          ...(state ? { draftPath } : {}),
          ...(navigation ? { navigation } : {}),
          ...(openFile ? { openFile } : {}),
          ...(openFileInSidebar ? { openFileInSidebar } : {}),
          ...(state
            ? {
                draft: state.dirty
                  ? {
                      text: state.text,
                      expectedRevision: copy!.persistedRevision(),
                    }
                  : null,
              }
            : {}),
          ...(request.method === "ui.notify"
            ? { notification: String(object(params).message) }
            : {}),
        }
      } finally {
        instance.pending--
        instance.ids.delete(request.id)
      }
    } catch (error) {
      return {
        response: {
          ...base,
          error: {
            code:
              error instanceof PluginError
                ? error.code
                : error instanceof Error &&
                    "code" in error &&
                    error.code === "UNSUPPORTED_API"
                  ? "UNSUPPORTED_API"
                  : "IO_ERROR",
            message:
              error instanceof Error ? error.message : "Plugin request failed",
          },
        },
      }
    }
  }
}
