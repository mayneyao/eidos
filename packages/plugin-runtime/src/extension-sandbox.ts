import type {
  Activate,
  ActionContext,
  Disposable,
  FileMetadata,
  TextDocument,
  FormatterProvider,
  TableActionProvider,
  TableActionContext,
  FileStat,
  FileMetaValues,
  FileMetaPatch,
  FileListOptions,
  FileHookHandler,
} from "./contracts"
import { viewHtml } from "./sandbox"
import { loadTypeScript } from "./toolchain"
import { createWorkerFetch } from "./worker-fetch"
import {
  createPluginI18n,
  pluginLocaleCandidates,
  type PluginLanguageData,
} from "./i18n"
import type { PluginI18n } from "./contracts"

/** Runs only inside the isolated extension iframe. No host object is captured. */
function activateGuest(
  activate: Activate,
  declared: string[],
  declaredFormatters: string[],
  declaredHooks: string[],
  createFetch: typeof createWorkerFetch,
  workerFetch: boolean,
  i18n: PluginI18n,
  languageData: PluginLanguageData,
  createI18n: typeof createPluginI18n,
  localeCandidates: typeof pluginLocaleCandidates,
  aiEnabled: boolean
) {
  const parent = window.parent
  const lifetime = new AbortController()
  const owned = new Set<Disposable>()
  const handlers = new Map<
    string,
    (ctx: ActionContext) => void | Promise<void>
  >()
  const hooks = new Map<string, FileHookHandler>()
  const pending = new Map<
    string,
    {
      resolve(value: unknown): void
      reject(error: Error): void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  const observers = new Map<string, (value: unknown) => void>()
  const runs = new Map<string, () => void>()
  let activated = false
  const formatters = new Map<string, FormatterProvider>()
  const tableProviders = new Map<string, TableActionProvider>()
  const failure = (code: string, message: string) =>
    Object.assign(new Error(message), { code })
  const call = <T>(method: string, params: unknown = null): Promise<T> => {
    if (lifetime.signal.aborted)
      return Promise.reject(failure("INSTANCE_CLOSED", "Extension closed"))
    if (pending.size >= 64)
      return Promise.reject(
        failure("INVALID_REQUEST", "Too many pending requests")
      )
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          pending.delete(id)
          reject(failure("TIMEOUT", "Host request timed out"))
        },
        [
          "ai.classify",
          "ai.generateImage",
          "background.requestDevice",
          "background.start",
          "background.request",
          "background.postMessage",
          "background.observe",
        ].includes(method)
          ? 300000
          : 30000
      )
      pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      parent.postMessage(
        { protocol: "eidos-plugin", apiVersion: 1, id, method, params },
        "*"
      )
    })
  }
  const unavailable = async (): Promise<never> => {
    throw failure("UNSUPPORTED_API", "Capability unavailable")
  }
  const dispose = (items: Set<Disposable>) => {
    for (const item of items) {
      try {
        item.dispose()
      } catch {}
    }
    items.clear()
  }
  const run = async (value: {
    invocation: string
    action: string
    kind: "workspace" | "document" | "file"
    path?: string
    sidebarFileOpen?: boolean
  }) => {
    const controller = new AbortController(),
      subscriptions = new Set<Disposable>()
    const own = <T extends Disposable>(item: T): T => {
      if (controller.signal.aborted) item.dispose()
      else subscriptions.add(item)
      return item
    }
    const close = () => {
      controller.abort()
      dispose(subscriptions)
      runs.delete(value.invocation)
    }
    runs.set(value.invocation, close)
    const invoke = <T>(method: string, args: unknown = null): Promise<T> =>
      controller.signal.aborted
        ? Promise.reject(failure("INSTANCE_CLOSED", "Action finished"))
        : call(method, { invocation: value.invocation, args })
    if (workerFetch) globalThis.fetch = createFetch(invoke, controller.signal)
    const document: TextDocument = {
      read: () => invoke("document.read"),
      edit: (change) => invoke("document.edit", change),
      save: () => invoke("document.save"),
      undo: () => invoke("document.undo"),
      redo: () => invoke("document.redo"),
      async observe(listener, onError) {
        const id = crypto.randomUUID()
        let ready = false,
          active = true
        const queue: unknown[] = []
        const subscription = own({
          dispose() {
            if (!active) return
            active = false
            observers.delete(id)
            void invoke("document.unobserve", { id }).catch(() => {})
          },
        })
        const deliver = (snapshot: unknown) => {
          if (!active) return
          if (!ready) {
            if (queue.length < 64) queue.push(snapshot)
            else {
              subscription.dispose()
              onError?.({ code: "IO_ERROR", message: "Observation overflow" })
            }
            return
          }
          try {
            listener(snapshot as Awaited<ReturnType<TextDocument["read"]>>)
          } catch {
            subscription.dispose()
            onError?.({ code: "IO_ERROR", message: "Observation failed" })
          }
        }
        observers.set(id, deliver)
        try {
          const snapshot = await invoke<
            Awaited<ReturnType<TextDocument["read"]>>
          >("document.observe", { id })
          setTimeout(() => {
            ready = true
            for (const state of queue.splice(0)) deliver(state)
          }, 0)
          return { snapshot, subscription }
        } catch (error) {
          subscription.dispose()
          throw error
        }
      },
    }
    const filemeta = {
      read: (path: string, namespace: string) =>
        invoke<FileMetaValues>("filemeta.read", { path, namespace }),
      patch: (path: string, namespace: string, patch: FileMetaPatch) =>
        invoke<FileMetaValues>("filemeta.patch", {
          path,
          namespace,
          patch,
        }),
    }
    const fs = {
      async readText(filePath: string): Promise<string> {
        const res = await invoke<{ text: string }>("fs.readText", {
          path: filePath,
        })
        return res.text
      },
      writeText(filePath: string, content: string): Promise<void> {
        return invoke("fs.writeText", { path: filePath, content })
      },
      async readBinary(filePath: string): Promise<Uint8Array> {
        const res = await invoke<{ data: string }>("fs.readBinary", {
          path: filePath,
        })
        return Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0))
      },
      writeBinary(filePath: string, content: Uint8Array): Promise<void> {
        if (content.byteLength > 16 * 1024 * 1024)
          return Promise.reject(
            failure("INVALID_REQUEST", "Binary data exceeds 16 MiB")
          )
        let binary = ""
        for (let offset = 0; offset < content.length; offset += 8192)
          binary += String.fromCharCode(
            ...content.subarray(offset, offset + 8192)
          )
        return invoke("fs.writeBinary", { path: filePath, data: btoa(binary) })
      },
      delete(filePath: string): Promise<void> {
        return invoke("fs.delete", { path: filePath })
      },
      rename(oldPath: string, newPath: string): Promise<void> {
        return invoke("fs.rename", { oldPath, newPath })
      },
      list(folder?: string, options?: FileListOptions): Promise<FileStat[]> {
        return invoke("fs.list", {
          ...(folder !== undefined ? { folder } : {}),
          ...(options?.extensions !== undefined
            ? { extensions: options.extensions }
            : {}),
          ...(options?.recursive !== undefined
            ? { recursive: options.recursive }
            : {}),
          ...(options?.includeDirectories !== undefined
            ? { includeDirectories: options.includeDirectories }
            : {}),
        })
      },
      stat(filePath: string): Promise<FileStat | null> {
        return invoke("fs.stat", { path: filePath })
      },
      async getUrl(filePath?: string): Promise<string> {
        const res = await invoke<{ url: string }>("fs.url", {
          ...(filePath !== undefined ? { path: filePath } : {}),
        })
        return res.url
      },
      async watch(
        pathOrFolder: string,
        listener: () => void
      ): Promise<Disposable> {
        const id = crypto.randomUUID()
        let active = true
        const subscription = own({
          dispose() {
            if (!active) return
            active = false
            observers.delete(id)
            subscriptions.delete(subscription)
            void invoke("fs.unwatch", { id }).catch(() => {})
          },
        })
        observers.set(id, () => {
          if (!active) return
          try {
            listener()
          } catch {
            subscription.dispose()
          }
        })
        try {
          await invoke("fs.watch", { id, path: pathOrFolder })
          return subscription
        } catch (cause) {
          subscription.dispose()
          throw cause
        }
      },
    }
    const fileContext: FileMetadata | undefined = value.path
      ? {
          path: value.path,
          name: value.path.split("/").pop() || value.path,
          baseName: (value.path.split("/").pop() || value.path).replace(
            /\.[^.]+$/,
            ""
          ),
          extension: value.path.includes(".")
            ? "." + value.path.split(".").pop()
            : "",
          size: 0,
        }
      : undefined
    const ctx: ActionContext = {
      i18n: createI18n(languageData, i18n.locale, localeCandidates),
      binding: fileContext
        ? { kind: "file", file: { id: fileContext.path, ...fileContext } }
        : { kind: "workspace" },
      signal: controller.signal,
      subscriptions: { add: own },
      capabilities: {
        background: {
          isRunning: () => invoke("background.isRunning"),
          requestDevice: () => invoke("background.requestDevice"),
          start: () => invoke("background.start"),
          stop: () => invoke("background.stop"),
          postMessage: (data) => invoke("background.postMessage", { data }),
          request: (data) => invoke("background.request", { data }),
          async onMessage(listener) {
            const id = crypto.randomUUID()
            observers.set(id, (data) =>
              listener(data as Parameters<typeof listener>[0])
            )
            const subscription = own({
              dispose() {
                observers.delete(id)
                void invoke("background.unobserve", { id }).catch(() => {})
              },
            })
            try {
              await invoke("background.observe", { id })
              return subscription
            } catch (error) {
              subscription.dispose()
              throw error
            }
          },
        },
        document: value.kind === "document" ? document : undefined,
        ai: aiEnabled
          ? {
              classify: (input) => invoke("ai.classify", input),
              generateImage: (input) => invoke("ai.generateImage", input),
            }
          : undefined,
        connections: {
          isConfigured: (connection) =>
            invoke("eidos.connection.status", { connection }),
          request: (input) => invoke("eidos.connection.request", input),
        },
        fs,
        filemeta,
        storage: {
          list: (prefix = "") => invoke("storage.list", { prefix }),
          async read(key) {
            const res = await invoke<string | null>("storage.read", { key })
            return res === null
              ? null
              : Uint8Array.from(atob(res), (c) => c.charCodeAt(0))
          },
          async readVersioned(key) {
            const result = await invoke<{
              data: string | null
              version: string | null
            }>("storage.readVersioned", { key })
            return {
              ...result,
              data:
                result.data === null
                  ? null
                  : Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0)),
            }
          },
          compareAndWrite(key, expectedVersion, val) {
            if (val.byteLength > 4 * 1024 * 1024)
              return Promise.reject(
                failure("INVALID_REQUEST", "Storage object exceeds 4 MiB")
              )
            let binary = ""
            for (let offset = 0; offset < val.length; offset += 8192)
              binary += String.fromCharCode(
                ...val.subarray(offset, offset + 8192)
              )
            return invoke<{ applied: boolean; version: string | null }>(
              "storage.compareAndWrite",
              {
                key,
                expectedVersion,
                data: btoa(binary),
              }
            )
          },
          write(key, val) {
            if (val.byteLength > 4 * 1024 * 1024)
              return Promise.reject(
                failure("INVALID_REQUEST", "Storage object exceeds 4 MiB")
              )
            let binary = ""
            for (let offset = 0; offset < val.length; offset += 8192)
              binary += String.fromCharCode(
                ...val.subarray(offset, offset + 8192)
              )
            return invoke("storage.write", { key, data: btoa(binary) })
          },
          delete: (key) => invoke("storage.delete", { key }),
        },
        network: {
          async read(request) {
            const res = await invoke<{
              data: string
              status: number
              etag?: string
            }>("network.read", request)
            return {
              ...res,
              data: Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0)),
            }
          },
        },
        settings: {
          get: (key) => invoke("settings.get", { key }),
          set: (key, val) => invoke("settings.set", { key, value: val }),
          reset: (key) => invoke("settings.reset", { key }),
        },
        ui: {
          notify: (message) => invoke("ui.notify", { message }),
          openFileTargets: value.sidebarFileOpen
            ? ["main", "sidebar"]
            : ["main"],
          openFile: (relativePath, options) =>
            invoke("ui.openFile", {
              relativePath,
              ...(options?.target === undefined
                ? {}
                : { target: options.target }),
            }),
          navigate: (viewId, route) =>
            invoke("ui.navigate", {
              viewId,
              ...(route === undefined ? {} : { route }),
            }),
        },
      },
    }
    let error: string | undefined
    try {
      const handler = handlers.get(value.action)
      if (!activated || !handler)
        throw failure("INVALID_REQUEST", "Action is not registered")
      await handler(ctx)
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      close()
    }
    await call("action.complete", {
      invocation: value.invocation,
      ...(error ? { error: error.slice(0, 4096) } : {}),
    }).catch(() => {})
  }
  const receive = (event: MessageEvent) => {
    const message = event.data
    if (
      event.source !== parent ||
      message?.protocol !== "eidos-plugin" ||
      message.apiVersion !== 1
    )
      return
    if (message.observation === "hook.run") {
      const value = message.value
      const controller = new AbortController()
      runs.set(value.invocation, () => controller.abort())
      void (async () => {
        try {
          const handler = hooks.get(value.hook)
          if (!activated || !handler)
            throw failure("INVALID_REQUEST", "Hook unavailable")
          const result = await handler({
            event: Object.freeze({
              ...value.event,
              document: Object.freeze(value.event.document),
            }),
            settings: Object.freeze(value.settings),
            signal: controller.signal,
          })
          if (!controller.signal.aborted)
            await call("hook.complete", {
              invocation: value.invocation,
              result: result ?? null,
            })
        } catch (error) {
          if (!controller.signal.aborted)
            await call("hook.complete", {
              invocation: value.invocation,
              error: String(error).slice(0, 4096),
            }).catch(() => {})
        } finally {
          controller.abort()
          runs.delete(value.invocation)
        }
      })()
      return
    }
    if (message.observation === "formatter.run") {
      const value = message.value
      const controller = new AbortController()
      runs.set(value.invocation, () => controller.abort())
      void (async () => {
        try {
          const provider = formatters.get(value.formatter)
          if (!activated || !provider)
            throw failure("INVALID_REQUEST", "Formatter unavailable")
          const result = await provider.format({
            text: value.text,
            path: value.path,
            signal: controller.signal,
          })
          if (!controller.signal.aborted)
            await call("formatter.complete", {
              invocation: value.invocation,
              text: result.text,
            })
        } catch (error) {
          if (!controller.signal.aborted)
            await call("formatter.complete", {
              invocation: value.invocation,
              error: String(error).slice(0, 4096),
            }).catch(() => {})
        } finally {
          controller.abort()
          runs.delete(value.invocation)
        }
      })()
      return
    }
    if (message.observation === "host.tableAction.abort") {
      runs.get(message.value)?.()
      return
    }
    if (message.observation === "host.tableAction") {
      const value = message.value
      const controller = new AbortController()
      runs.set(value.id, () => controller.abort())
      const invoke = <T>(method: string, args: unknown = null): Promise<T> => {
        controller.signal.throwIfAborted()
        return call(method, { runId: value.id, args })
      }
      const context: TableActionContext = {
        i18n: createI18n(languageData, i18n.locale, localeCandidates),
        signal: controller.signal,
        capabilities: {
          eidos: {
            table: {
              tableId: value.tableId,
              viewId: value.viewId,
              readContext: () => invoke("table.readContext"),
            },
            config: {
              read: (tableId) => {
                if (tableId !== value.tableId)
                  throw failure(
                    "PERMISSION_DENIED",
                    "Config is outside the bound table"
                  )
                return invoke("table.pluginConfig.read")
              },
            },
          },
          ai: aiEnabled
            ? {
                classify: (input) => invoke("ai.classify", input),
                generateImage: (input) => invoke("ai.generateImage", input),
              }
            : undefined,
          target: {
            count: value.count,
            readRows: (input) => invoke("table.target.readRows", input),
            update: (input) => invoke("table.target.update", input),
          },
          connections: {
            request: (input) => invoke("table.connection.request", input),
          },
          task: {
            async declareOutputs(rows) {
              await invoke("table.task.declareOutputs", { rows })
            },
            report: (progress) => invoke("table.task.report", progress),
          },
        },
      }
      void (async () => {
        try {
          const provider = tableProviders.get(value.provider)
          if (!activated || !provider)
            throw new Error("Table action provider unavailable")
          const items =
            value.operation === "list"
              ? await provider.getItems({
                  i18n: context.i18n,
                  signal: context.signal,
                  capabilities: { eidos: context.capabilities.eidos },
                })
              : (await provider.run(context, value.itemId), undefined)
          await call("table.actions.result", {
            runId: value.id,
            ...(items ? { items } : {}),
          })
        } catch (error) {
          await call("table.actions.result", {
            runId: value.id,
            error: String(error).slice(0, 4096),
          }).catch(() => {})
        } finally {
          controller.abort()
          runs.delete(value.id)
        }
      })()
      return
    }
    if (message.observation === "action.run") {
      void run(message.value)
      return
    }
    if (message.observation === "action.abort") {
      runs.get(message.value)?.()
      return
    }
    if (typeof message.observation === "string") {
      observers.get(message.observation)?.(message.value)
      return
    }
    const request = pending.get(message.id)
    if (!request) return
    clearTimeout(request.timer)
    pending.delete(message.id)
    if (message.error)
      request.reject(failure(message.error.code, message.error.message))
    else request.resolve(message.result)
  }
  window.addEventListener("message", receive)
  window.addEventListener(
    "pagehide",
    () => {
      lifetime.abort()
      for (const close of runs.values()) close()
      dispose(owned)
      window.removeEventListener("message", receive)
      for (const request of pending.values()) {
        clearTimeout(request.timer)
        request.reject(failure("INSTANCE_CLOSED", "Extension closed"))
      }
      pending.clear()
      observers.clear()
      handlers.clear()
    },
    { once: true }
  )
  const own = <T extends Disposable>(item: T): T => {
    if (lifetime.signal.aborted) item.dispose()
    else owned.add(item)
    return item
  }
  void Promise.resolve()
    .then(() =>
      activate({
        i18n,
        signal: lifetime.signal,
        subscriptions: { add: own },
        capabilities: {
          hooks: {
            register(id, handler) {
              if (
                activated ||
                !declaredHooks.includes(id) ||
                hooks.has(id) ||
                typeof handler !== "function"
              )
                throw failure("INVALID_REQUEST", "Invalid hook registration")
              hooks.set(id, handler)
              return own({
                dispose() {
                  if (!hooks.delete(id)) return
                  if (activated)
                    void call("extension.unregister", {
                      id,
                      kind: "hook",
                    }).catch(() => {})
                },
              })
            },
          },
          formatters: {
            register(id, provider) {
              if (
                activated ||
                !declaredFormatters.includes(id) ||
                formatters.has(id) ||
                typeof provider.format !== "function"
              )
                throw failure(
                  "INVALID_REQUEST",
                  "Invalid formatter registration"
                )
              formatters.set(id, provider)
              return own({
                dispose() {
                  if (!formatters.delete(id)) return
                  if (activated)
                    void call("extension.unregister", {
                      id,
                      kind: "formatter",
                    }).catch(() => {})
                },
              })
            },
          },
          actions: {
            registerTableProvider(id, provider) {
              if (
                activated ||
                !declared.includes(id) ||
                handlers.has(id) ||
                typeof provider.getItems !== "function" ||
                typeof provider.run !== "function"
              )
                throw failure("INVALID_REQUEST", "Invalid table provider")
              tableProviders.set(id, provider)
              handlers.set(id, unavailable)
              return own({
                dispose() {
                  tableProviders.delete(id)
                  if (handlers.delete(id) && activated)
                    void call("extension.unregister", { id }).catch(() => {})
                },
              })
            },
            register(id, handler) {
              if (
                activated ||
                !declared.includes(id) ||
                handlers.has(id) ||
                typeof handler !== "function"
              )
                throw failure("INVALID_REQUEST", "Invalid action registration")
              handlers.set(id, handler)
              return own({
                dispose() {
                  if (!handlers.delete(id)) return
                  if (activated)
                    void call("extension.unregister", { id }).catch(() => {})
                },
              })
            },
          },
        },
      })
    )
    .then(async (cleanup) => {
      if (cleanup) own(cleanup)
      if (
        handlers.size !== declared.length ||
        formatters.size !== declaredFormatters.length ||
        hooks.size !== declaredHooks.length
      )
        throw failure(
          "INVALID_REQUEST",
          "Activation did not register every action"
        )
      activated = true
      await call("extension.ready", {
        actions: [...handlers.keys()],
        formatters: [...formatters.keys()],
        ...(declaredHooks.length ? { hooks: [...hooks.keys()] } : {}),
      })
      if (tableProviders.size)
        await call("table.actions.ready", {
          providers: [...tableProviders.keys()],
        })
    })
    .catch(async (cause) => {
      dispose(owned)
      handlers.clear()
      formatters.clear()
      hooks.clear()
      await call("extension.failed", {
        message: String(cause).slice(0, 4096),
      }).catch(() => {})
    })
}

export function extensionHtml(
  code: string,
  actions: string[],
  formatters: string[] = [],
  hooks: string[] = [],
  workerFetch = false,
  languageData: PluginLanguageData = { defaultLocale: "en", messages: {} },
  locale = "en",
  aiEnabled = false
): string {
  // The view bootstrap supplies transport for its own mount only. The extension
  // bootstrap uses a separate channel state and never exposes a DOM root to Activate.
  const ts = loadTypeScript()
  const compiled = ts.transpileModule(code, {
    fileName: "extension.js",
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      allowJs: true,
    },
  }).outputText
  const adapter = `const activate = (() => { const exports = {}; ${compiled}; return exports.default; })(); export default function mount(ctx) { (${activateGuest.toString()})(activate, ${JSON.stringify(actions)}, ${JSON.stringify(formatters)}, ${JSON.stringify(hooks)}, ${createWorkerFetch.toString()}, ${workerFetch}, ctx.i18n, ${JSON.stringify(languageData)}, ${createPluginI18n.toString()}, ${pluginLocaleCandidates.toString()}, ${aiEnabled}); }`
  return viewHtml(adapter, {
    kind: "page",
    route: "",
    workerFetch,
    languageData,
    locale,
  })
}
