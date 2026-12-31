import type {
  Disposable,
  Mount,
  TextDocument,
  ViewContext,
  PluginManifest,
  ViewCapability,
  FileStat,
  FileMetadata,
  ExplorerState,
  FileListOptions,
  FileExportRequest,
  ResourceSource,
  ResourceViewInfo,
  PluginBlob,
  PluginFile,
  PluginWritableFileStream,
  PluginTranscribeInput,
  PluginTranscribeResult,
  PluginTranslateInput,
  PluginTranslateResult,
  PluginTranslationStatusInput,
  PluginTranslationStatusResult,
} from "./contracts"
import type { createWorkerFetch } from "./worker-fetch"
import type {
  createPluginI18n,
  pluginLocaleCandidates,
  PluginLanguageData,
} from "./i18n"

export const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: eidos-space-media:; font-src data:; media-src blob: eidos-space-media: eidos-media: data:; connect-src eidos-space-media:; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
export function sandboxCsp(
  browser?: PluginManifest["browser"],
  workerFetch = false,
  microphone = false
): string {
  const origins = browser?.networkOrigins?.join(" ")
  return SANDBOX_CSP.replace(
    "worker-src 'none'",
    browser?.workers ? "worker-src blob:" : "worker-src 'none'"
  )
    .replace(
      "connect-src eidos-space-media:",
      !workerFetch && origins
        ? `connect-src eidos-space-media: ${origins}`
        : "connect-src eidos-space-media:"
    )
    .replace(
      "img-src data: eidos-space-media:",
      `img-src data: eidos-space-media: blob:${origins ? ` ${origins}` : ""}`
    )
    .replace(
      "media-src blob: eidos-space-media: eidos-media: data:",
      `media-src blob: eidos-space-media: eidos-media: data:${origins ? ` ${origins}` : ""}`
    )
    .replace(
      /; sandbox allow-scripts$/,
      microphone === true && browser?.microphone === true
        ? "; sandbox allow-scripts allow-same-origin"
        : "; sandbox allow-scripts"
    )
}
export type BrowserBinding = {
  languageData?: PluginLanguageData
  locale?: string
  workerFetch?: boolean
  resources?: boolean
  embedded?: boolean
  exportFile?: boolean
  sidebarFileOpen?: boolean
  capabilities?: ViewCapability[]
  connections?: boolean
  ai?: boolean
  eidosFiles?: boolean
  explorer?: ExplorerState
  agent?: boolean
  askAgent?: boolean
  agentDatabase?: boolean
  sidecar?: boolean
} & (
  | { kind: "eidos"; file?: FileMetadata }
  | { kind: "document"; file?: FileMetadata }
  | {
      kind: "page"
      route: string
      result?: {
        tool: string
        json: string
        sessionId?: string
        draft?: boolean
      }
    }
  | { kind: "table"; tableId: string; viewId: string }
  | {
      kind: "media"
      path: string
      name: string
      baseName: string
      extension: string
      mimeType: string
      size: number
    }
  | {
      kind: "file"
      path: string
      name: string
      baseName: string
      extension: string
      mimeType?: string
      size: number
    }
)

/** Serialized trusted bootstrap. It must not close over host/module objects. */
export function bootstrap(
  mount: Mount,
  binding: BrowserBinding,
  createFetch: typeof createWorkerFetch,
  createI18n: typeof createPluginI18n,
  localeCandidates: typeof pluginLocaleCandidates
) {
  const applyTheme = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return
    const tokens = value as Record<string, unknown>
    for (const name of [
      "background",
      "foreground",
      "muted",
      "surface-hover",
      "surface-selected",
      "border",
      "accent",
      "neutral",
      "warning",
      "danger",
      "success",
      "focus",
      "control-radius",
      "scrollbar-thumb",
      "scrollbar-thumb-hover",
      "scrollbar-thumb-active",
      "font-family",
      "color-scheme",
    ]) {
      const key = `--eidos-${name}`
      const token = tokens[key]
      if (typeof token !== "string" || token.length > 256) continue
      const property =
        name === "control-radius"
          ? "border-radius"
          : name === "font-family"
            ? "font-family"
            : name === "color-scheme"
              ? "color-scheme"
              : "color"
      if (CSS.supports(property, token) && !/url\s*\(|var\s*\(/i.test(token))
        window.document.documentElement.style.setProperty(key, token)
    }
  }
  // Lite supplies presentation values before navigation. Applying them here
  // precedes mount and the first paint; updates still arrive through host.theme.
  const themePrefix = "eidos-plugin-theme:"
  if (window.name.startsWith(themePrefix)) {
    try {
      applyTheme(JSON.parse(window.name.slice(themePrefix.length)))
    } catch {
      /* Ignore a malformed presentation hint. */
    }
  }
  const parent = window.parent
  const i18n = createI18n(
    binding.languageData ?? { defaultLocale: "en", messages: {} },
    binding.locale ?? "en",
    localeCandidates
  )
  const controller = new AbortController()
  const subscriptions = new Set<Disposable>()
  const pending = new Map<
    string,
    {
      resolve(value: unknown): void
      reject(error: Error): void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  const observers = new Map<string, (value: unknown) => void>()
  const tableObservers = new Set<() => void>()
  let explorerState = binding.explorer
  const explorerObservers = new Set<(state: ExplorerState) => void>()
  const watchTable = (listener: () => void) => {
    tableObservers.add(listener)
    return own({
      dispose() {
        tableObservers.delete(listener)
      },
    })
  }
  const error = (code: string, message: string) =>
    Object.assign(new Error(message), { code })
  let closed = false
  const receive = (event: MessageEvent) => {
    const r = event.data
    if (
      event.source !== parent ||
      !r ||
      r.protocol !== "eidos-plugin" ||
      r.apiVersion !== 1
    )
      return
    if (typeof r.observation === "string") {
      if (r.observation === "host.locale" && typeof r.value === "string") {
        if (closed) return
        i18n.setLocale(r.value)
        return
      }
      if (r.observation === "host.save" && binding.kind === "document") {
        const active = window.document.activeElement
        const target =
          active && active !== window.document.body
            ? active
            : (window.document.getElementById("app") ?? window.document.body)
        target.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "s",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          })
        )
        return
      }
      if (
        r.observation === "host.theme" &&
        r.value &&
        typeof r.value === "object"
      ) {
        applyTheme(r.value)
        return
      }
      if (r.observation === "host.explorer" && explorerState) {
        explorerState = r.value
        for (const listener of explorerObservers) {
          try {
            listener(structuredClone(explorerState!))
          } catch {
            explorerObservers.delete(listener)
          }
        }
        return
      }
      if (r.observation === "host.table") {
        for (const listener of tableObservers) {
          try {
            listener()
          } catch {
            /* One listener must not block others. */
          }
        }
      }
      observers.get(r.observation)?.(r.value)
      return
    }
    const request = pending.get(r.id)
    if (!request) return
    pending.delete(r.id)
    clearTimeout(request.timer)
    if (r.error) request.reject(error(r.error.code, r.error.message))
    else request.resolve(r.result)
  }
  window.addEventListener("message", receive)
  function call<T>(method: string, params: unknown = null): Promise<T> {
    if (closed) return Promise.reject(error("INSTANCE_CLOSED", "View closed"))
    if (pending.size >= 64)
      return Promise.reject(
        error("INVALID_REQUEST", "Too many pending requests")
      )
    const id = crypto.randomUUID()
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          pending.delete(id)
          reject(error("TIMEOUT", "Host request timed out"))
        },
        method === "ui.exportFile" ||
          [
            "ai.classify",
            "ai.generateImage",
            "ai.transcribe",
            "ai.translate",
            "ai.translationStatus",
            "eidosFiles.open",
            "eidosFiles.read",
            "eidosFiles.createTable",
            "eidosFiles.addField",
            "eidosFiles.insert",
            "eidosFiles.update",
            "eidosFiles.delete",
            "eidosFiles.readAttachment",
            "background.requestDevice",
            "background.start",
            "background.request",
            "background.postMessage",
            "background.observe",
            "sidecar.start",
          ].includes(method)
          ? 300000
          : method === "eidos.connection.request"
            ? 95000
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
  const own = <T extends Disposable>(value: T): T => {
    if (closed) value.dispose()
    else subscriptions.add(value)
    return value
  }
  if (binding.workerFetch)
    globalThis.fetch = createFetch(call, controller.signal)
  const document: TextDocument = {
    read: () => call("document.read"),
    edit: (change) => call("document.edit", change),
    save: () => call("document.save"),
    undo: () => call("document.undo"),
    redo: () => call("document.redo"),
    async observe(listener, onError) {
      const id = crypto.randomUUID()
      let initial = false,
        active = true
      const queue: unknown[] = []
      const subscription = own({
        dispose() {
          if (!active) return
          active = false
          observers.delete(id)
          subscriptions.delete(subscription)
          void call("document.unobserve", { id }).catch(() => {})
        },
      })
      const deliver = (value: unknown) => {
        if (!active) return
        if (!initial) {
          if (queue.length < 64) queue.push(value)
          else {
            subscription.dispose()
            onError?.({ code: "IO_ERROR", message: "Observation overflow" })
          }
          return
        }
        try {
          listener(value as Awaited<ReturnType<TextDocument["read"]>>)
        } catch {
          subscription.dispose()
          onError?.({ code: "IO_ERROR", message: "Observation failed" })
        }
      }
      observers.set(id, deliver)
      try {
        const snapshot = await call<Awaited<ReturnType<TextDocument["read"]>>>(
          "document.observe",
          { id }
        )
        setTimeout(() => {
          initial = true
          for (const value of queue.splice(0)) deliver(value)
        }, 0)
        return { snapshot, subscription }
      } catch (cause) {
        subscription.dispose()
        throw cause
      }
    },
  }
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "s" ||
        event.defaultPrevented
      )
        return
      event.preventDefault()
      if (binding.kind === "document") {
        void document.save().catch((cause) =>
          closed
            ? undefined
            : call("ui.notify", {
                message:
                  cause instanceof Error
                    ? cause.message
                    : "Could not save file",
              }).catch(() => {})
        )
      } else {
        parent.postMessage(
          { protocol: "eidos-plugin", apiVersion: 1, shortcut: "save" },
          "*"
        )
      }
    },
    { signal: controller.signal }
  )
  const file: FileMetadata | undefined =
    binding.kind === "media" || binding.kind === "file"
      ? {
          path: binding.path,
          name: binding.name,
          baseName: binding.baseName,
          extension: binding.extension,
          mimeType: binding.mimeType,
          size: binding.size,
        }
      : "file" in binding && binding.file
        ? binding.file
        : undefined
  const assertConfigTable = (tableId: string) => {
    if (!tableId || (binding.kind === "table" && tableId !== binding.tableId))
      throw error("PERMISSION_DENIED", "Config is outside the bound table")
  }
  const MAX_MEMORY_BLOB_BYTES = 16 * 1024 * 1024
  const READ_STREAM_CHUNK_BYTES = 512 * 1024
  const WRITE_STREAM_CHUNK_BYTES = 1024 * 1024
  const pluginBlobMeta = new WeakMap<
    object,
    {
      path: string
      start: number
      end: number
      totalSize: number
      type: string
    }
  >()
  const bytesToBase64 = (bytes: Uint8Array): string => {
    let binary = ""
    for (let offset = 0; offset < bytes.length; offset += 8192)
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
    return btoa(binary)
  }
  const base64ToBytes = (data: string): Uint8Array =>
    Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  const makePluginBlob = (
    path: string,
    start: number,
    end: number,
    totalSize: number,
    type: string,
    fileMeta?: { name: string; lastModified: number }
  ): PluginBlob | PluginFile => {
    const size = Math.max(0, end - start)
    const blob: PluginBlob & Partial<PluginFile> = {
      ...(fileMeta
        ? { name: fileMeta.name, lastModified: fileMeta.lastModified }
        : {}),
      get size() {
        return size
      },
      get type() {
        return type
      },
      slice(sliceStart = 0, sliceEnd = size, contentType = ""): PluginBlob {
        const relStart =
          sliceStart < 0
            ? Math.max(size + sliceStart, 0)
            : Math.min(sliceStart, size)
        const relEnd =
          sliceEnd < 0 ? Math.max(size + sliceEnd, 0) : Math.min(sliceEnd, size)
        const nextEnd = Math.max(relStart, relEnd)
        return makePluginBlob(
          path,
          start + relStart,
          start + nextEnd,
          totalSize,
          contentType
        )
      },
      stream(): ReadableStream<Uint8Array> {
        let streamId: string | null = null
        let closedStream = false
        const closeRemote = () => {
          if (closedStream || !streamId) return
          closedStream = true
          const id = streamId
          streamId = null
          void call("fs.stream.close", { streamId: id }).catch(() => {})
        }
        return new ReadableStream<Uint8Array>({
          async start() {
            const opened = await call<{ streamId: string }>(
              "fs.stream.openRead",
              { path, start, end }
            )
            streamId = opened.streamId
          },
          async pull(ctrl) {
            if (!streamId) {
              ctrl.close()
              return
            }
            const res = await call<{ data: string; done: boolean }>(
              "fs.stream.read",
              { streamId, maxBytes: READ_STREAM_CHUNK_BYTES }
            )
            if (res.data) {
              ctrl.enqueue(base64ToBytes(res.data))
            }
            if (res.done) {
              closedStream = true
              streamId = null
              ctrl.close()
            }
          },
          cancel() {
            closeRemote()
          },
        })
      },
      async bytes(): Promise<Uint8Array> {
        if (size > MAX_MEMORY_BLOB_BYTES) {
          throw error(
            "INVALID_REQUEST",
            "File slice exceeds 16 MiB; use stream() or slice() instead"
          )
        }
        const reader = blob.stream().getReader()
        const chunks: Uint8Array[] = []
        let total = 0
        try {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            if (value?.byteLength) {
              chunks.push(value)
              total += value.byteLength
            }
          }
        } finally {
          reader.releaseLock()
        }
        const out = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
          out.set(chunk, offset)
          offset += chunk.byteLength
        }
        return out
      },
      async arrayBuffer(): Promise<ArrayBuffer> {
        const bytes = await blob.bytes()
        return bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ) as ArrayBuffer
      },
      async text(): Promise<string> {
        return new TextDecoder().decode(await blob.bytes())
      },
    }
    pluginBlobMeta.set(blob, { path, start, end, totalSize, type })
    return blob
  }
  const createPluginWritable = (streamId: string): PluginWritableFileStream => {
    let activeWriter: WritableStreamDefaultWriter<
      Uint8Array | ArrayBuffer | ArrayBufferView | Blob | string
    > | null = null
    const toUint8 = async (
      chunk: Uint8Array | ArrayBuffer | ArrayBufferView | Blob | string
    ): Promise<Uint8Array> => {
      if (typeof chunk === "string") return new TextEncoder().encode(chunk)
      if (chunk instanceof Uint8Array) return chunk
      if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk)
      if (ArrayBuffer.isView(chunk)) {
        return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
      }
      if (chunk && typeof (chunk as Blob).arrayBuffer === "function") {
        return new Uint8Array(await (chunk as Blob).arrayBuffer())
      }
      throw error("INVALID_REQUEST", "Unsupported writable chunk type")
    }
    const stream = new WritableStream<
      Uint8Array | ArrayBuffer | ArrayBufferView | Blob | string
    >({
      async write(chunk) {
        const bytes = await toUint8(chunk)
        for (
          let offset = 0;
          offset < bytes.byteLength;
          offset += WRITE_STREAM_CHUNK_BYTES
        ) {
          const slice = bytes.subarray(
            offset,
            offset + WRITE_STREAM_CHUNK_BYTES
          )
          await call("fs.stream.write", {
            streamId,
            data: bytesToBase64(slice),
          })
        }
      },
      async close() {
        await call("fs.stream.commit", { streamId })
      },
      async abort() {
        await call("fs.stream.abort", { streamId }).catch(() => {})
      },
    })
    const writable = stream as unknown as PluginWritableFileStream
    const origClose = stream.close.bind(stream)
    const origAbort = stream.abort.bind(stream)
    writable.write = async (data) => {
      if (!activeWriter) activeWriter = stream.getWriter()
      await activeWriter.write(data)
    }
    writable.close = async () => {
      if (activeWriter) {
        const w = activeWriter
        activeWriter = null
        await w.close()
        w.releaseLock()
        return
      }
      await origClose()
    }
    writable.abort = async (reason?: unknown) => {
      if (activeWriter) {
        const w = activeWriter
        activeWriter = null
        await w.abort(reason)
        w.releaseLock()
        return
      }
      await origAbort(reason)
    }
    return writable
  }
  const transcribeAudio = async (
    input: PluginTranscribeInput
  ): Promise<PluginTranscribeResult> => {
    if (!input || typeof input !== "object" || !input.audio) {
      throw error("INVALID_REQUEST", "Audio input is required")
    }
    if (input.signal?.aborted) {
      throw error("CANCELLED", "Transcription cancelled")
    }
    const meta = pluginBlobMeta.get(input.audio)
    let source:
      | { kind: "file"; path: string }
      | { kind: "bytes"; mimeType: string; data: string }
    if (meta && meta.start === 0 && meta.end === meta.totalSize) {
      source = { kind: "file", path: meta.path }
    } else {
      const size = input.audio.size
      if (size > MAX_MEMORY_BLOB_BYTES) {
        throw error(
          "INVALID_REQUEST",
          "Audio blob exceeds 16 MiB; save with fs.createWritable() and pass fs.getFile()"
        )
      }
      const bytes =
        typeof (input.audio as PluginBlob).bytes === "function"
          ? await (input.audio as PluginBlob).bytes()
          : new Uint8Array(await input.audio.arrayBuffer())
      source = {
        kind: "bytes",
        mimeType: input.audio.type || "application/octet-stream",
        data: bytesToBase64(bytes),
      }
    }
    const rpcPromise = call<PluginTranscribeResult>("ai.transcribe", {
      source,
      ...(input.language !== undefined ? { language: input.language } : {}),
      ...(input.contextPhrases !== undefined
        ? { contextPhrases: input.contextPhrases }
        : {}),
      ...(input.granularity !== undefined
        ? { granularity: input.granularity }
        : {}),
    })
    if (!input.signal) return rpcPromise
    return new Promise<PluginTranscribeResult>((resolve, reject) => {
      const onAbort = () =>
        reject(error("CANCELLED", "Transcription cancelled"))
      if (input.signal!.aborted) {
        onAbort()
        return
      }
      input.signal!.addEventListener("abort", onAbort, { once: true })
      rpcPromise.then(
        (res) => {
          input.signal!.removeEventListener("abort", onAbort)
          resolve(res)
        },
        (err) => {
          input.signal!.removeEventListener("abort", onAbort)
          reject(err)
        }
      )
    })
  }
  const translationPair = (input: unknown) => {
    if (!input || typeof input !== "object") {
      throw error("INVALID_REQUEST", "Translation input is required")
    }
    const { source, target } = input as {
      source?: unknown
      target?: unknown
    }
    if (
      typeof source !== "string" ||
      typeof target !== "string" ||
      !source.trim() ||
      !target.trim() ||
      source === target
    ) {
      throw error(
        "INVALID_REQUEST",
        "Translation requires supported, distinct source and target language codes"
      )
    }
    return { source, target }
  }
  const translateText = async (
    input: PluginTranslateInput
  ): Promise<PluginTranslateResult> => {
    const { source, target } = translationPair(input)
    if (typeof input.text !== "string" || !input.text) {
      throw error("INVALID_REQUEST", "Translation text is required")
    }
    if (input.signal?.aborted) {
      throw error("CANCELLED", "Translation cancelled")
    }
    const rpcPromise = call<PluginTranslateResult>("ai.translate", {
      source,
      target,
      text: input.text,
    })
    if (!input.signal) return rpcPromise
    return new Promise<PluginTranslateResult>((resolve, reject) => {
      const onAbort = () => reject(error("CANCELLED", "Translation cancelled"))
      if (input.signal!.aborted) {
        onAbort()
        return
      }
      input.signal!.addEventListener("abort", onAbort, { once: true })
      rpcPromise.then(
        (res) => {
          input.signal!.removeEventListener("abort", onAbort)
          resolve(res)
        },
        (err) => {
          input.signal!.removeEventListener("abort", onAbort)
          reject(err)
        }
      )
    })
  }
  const getTranslationStatus = async (
    input: PluginTranslationStatusInput
  ): Promise<PluginTranslationStatusResult> => {
    const { source, target } = translationPair(input)
    return call<PluginTranslationStatusResult>("ai.translationStatus", {
      source,
      target,
    })
  }
  const context: ViewContext = {
    i18n,
    presentation: { mode: binding.embedded ? "embedded" : "standalone" },
    capabilities: {
      askAgent:
        binding.askAgent && !binding.embedded && binding.kind === "eidos"
          ? (skillId, context) =>
              call<void>("agent.askSkill", { skillId, context })
          : undefined,
      agentDatabase: binding.agentDatabase
        ? {
            status: () => call("agent.database", { action: "status" }),
            connect: (options) =>
              call("agent.database", { ...options, action: "connect" }),
            disconnect: () => call("agent.database", { action: "disconnect" }),
            request: (input) =>
              call("agent.database", { action: "request", input }),
          }
        : undefined,
      agent: binding.agent
        ? {
            async onActivity(listener) {
              const id = crypto.randomUUID()
              observers.set(id, (data) =>
                listener(data as Parameters<typeof listener>[0])
              )
              const subscription = own({
                dispose() {
                  observers.delete(id)
                  subscriptions.delete(subscription)
                  void call("agent.unobserve", { id }).catch(() => {})
                },
              })
              try {
                await call("agent.observe", { id })
                return subscription
              } catch (error) {
                subscription.dispose()
                throw error
              }
            },
          }
        : undefined,
      sidecar: binding.sidecar
        ? {
            status: () => call("sidecar.status"),
            start: (launch) => call("sidecar.start", launch ? { launch } : {}),
            stop: () => call("sidecar.stop"),
            send: (data) => call("sidecar.send", { data }),
            async onEvent(listener) {
              const id = crypto.randomUUID()
              observers.set(id, (data) =>
                listener(data as Parameters<typeof listener>[0])
              )
              const subscription = own({
                dispose() {
                  observers.delete(id)
                  void call("sidecar.unobserve", { id }).catch(() => {})
                },
              })
              try {
                await call("sidecar.observe", { id })
                return subscription
              } catch (error) {
                subscription.dispose()
                throw error
              }
            },
          }
        : undefined,
      background: {
        isRunning: () => call("background.isRunning"),
        requestDevice: () => call("background.requestDevice"),
        start: () => call("background.start"),
        stop: () => call("background.stop"),
        postMessage: (data) => call("background.postMessage", { data }),
        request: (data) => call("background.request", { data }),
        async onMessage(listener) {
          const id = crypto.randomUUID()
          observers.set(id, (data) =>
            listener(data as Parameters<typeof listener>[0])
          )
          const subscription = own({
            dispose() {
              observers.delete(id)
              void call("background.unobserve", { id }).catch(() => {})
            },
          })
          try {
            await call("background.observe", { id })
            return subscription
          } catch (error) {
            subscription.dispose()
            throw error
          }
        },
      },
      ...(explorerState
        ? {
            explorer: {
              read: () => structuredClone(explorerState!),
              watch(listener: (state: ExplorerState) => void) {
                explorerObservers.add(listener)
                return own({
                  dispose() {
                    explorerObservers.delete(listener)
                  },
                })
              },
            },
          }
        : {}),
      filemeta: {
        read: (path, namespace) => call("filemeta.read", { path, namespace }),
        patch: (path, namespace, patch) =>
          call("filemeta.patch", { path, namespace, patch }),
      },
      fs: {
        async readText(filePath: string): Promise<string> {
          const res = await call<{ text: string }>("fs.readText", {
            path: filePath,
          })
          return res.text
        },
        writeText(filePath: string, content: string): Promise<void> {
          return call("fs.writeText", { path: filePath, content })
        },
        async readBinary(filePath: string): Promise<Uint8Array> {
          const res = await call<{ data: string }>("fs.readBinary", {
            path: filePath,
          })
          return Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0))
        },
        writeBinary(filePath: string, content: Uint8Array): Promise<void> {
          if (content.byteLength > 16 * 1024 * 1024)
            return Promise.reject(
              error("INVALID_REQUEST", "Binary data exceeds 16 MiB")
            )
          let binary = ""
          for (let offset = 0; offset < content.length; offset += 8192)
            binary += String.fromCharCode(
              ...content.subarray(offset, offset + 8192)
            )
          return call("fs.writeBinary", { path: filePath, data: btoa(binary) })
        },
        delete(filePath: string): Promise<void> {
          return call("fs.delete", { path: filePath })
        },
        rename(oldPath: string, newPath: string): Promise<void> {
          return call("fs.rename", { oldPath, newPath })
        },
        list(folder?: string, options?: FileListOptions): Promise<FileStat[]> {
          return call("fs.list", {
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
          return call("fs.stat", { path: filePath })
        },
        async getFile(filePath: string): Promise<PluginFile> {
          const info = await call<{
            path: string
            name: string
            size: number
            type: string
            lastModified: number
          }>("fs.stream.stat", { path: filePath })
          return makePluginBlob(info.path, 0, info.size, info.size, info.type, {
            name: info.name,
            lastModified: info.lastModified,
          }) as PluginFile
        },
        async createWritable(
          filePath: string,
          options?: { keepExistingData?: boolean }
        ): Promise<PluginWritableFileStream> {
          const opened = await call<{ streamId: string }>(
            "fs.stream.openWrite",
            {
              path: filePath,
              ...(options?.keepExistingData !== undefined
                ? { keepExistingData: options.keepExistingData }
                : {}),
            }
          )
          return createPluginWritable(opened.streamId)
        },
        async getUrl(filePath?: string): Promise<string> {
          const res = await call<{ url: string }>("fs.url", {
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
              void call("fs.unwatch", { id }).catch(() => {})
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
            await call("fs.watch", { id, path: pathOrFolder })
            return subscription
          } catch (cause) {
            subscription.dispose()
            throw cause
          }
        },
      },
      network: {
        async read(request) {
          const result = await call<{
            data: string
            status: number
            etag?: string
          }>("network.read", request)
          return {
            ...result,
            data: Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0)),
          }
        },
      },
      storage: {
        list: (prefix = "") => call("storage.list", { prefix }),
        async read(key) {
          const value = await call<string | null>("storage.read", { key })
          return value === null
            ? null
            : Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
        },
        async readVersioned(key) {
          const result = await call<{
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
        compareAndWrite(key, expectedVersion, value) {
          if (value.byteLength > 4 * 1024 * 1024)
            return Promise.reject(
              error("INVALID_REQUEST", "Storage object exceeds 4 MiB")
            )
          let binary = ""
          for (let offset = 0; offset < value.length; offset += 8192)
            binary += String.fromCharCode(
              ...value.subarray(offset, offset + 8192)
            )
          return call<{ applied: boolean; version: string | null }>(
            "storage.compareAndWrite",
            {
              key,
              expectedVersion,
              data: btoa(binary),
            }
          )
        },
        write(key, value) {
          if (value.byteLength > 4 * 1024 * 1024)
            return Promise.reject(
              error("INVALID_REQUEST", "Storage object exceeds 4 MiB")
            )
          let binary = ""
          for (let offset = 0; offset < value.length; offset += 8192)
            binary += String.fromCharCode(
              ...value.subarray(offset, offset + 8192)
            )
          return call("storage.write", { key, data: btoa(binary) })
        },
        delete: (key) => call("storage.delete", { key }),
      },
      document: binding.kind === "document" ? document : undefined,
      eidos: binding.capabilities?.some((c) => c.startsWith("eidos/"))
        ? {
            schema: binding.capabilities.includes("eidos/schema")
              ? {
                  listTables: () => call("eidos.tables"),
                  readTable: (tableId) => call("eidos.table", { tableId }),
                }
              : undefined,
            table:
              binding.kind === "table" &&
              binding.capabilities.includes("eidos/table")
                ? {
                    tableId: binding.tableId,
                    viewId: binding.viewId,
                    readContext: () => call("table.readContext"),
                    readRows: (options) => call("table.readRows", options),
                    aggregate: (options) => call("table.aggregate", options),
                    setViewConfig: (config) =>
                      call("table.setViewConfig", config),
                    openRecord: (rowId) => call("table.openRecord", { rowId }),
                    watch: watchTable,
                  }
                : undefined,
            config: binding.capabilities.includes("eidos/config")
              ? {
                  read: (tableId) => {
                    assertConfigTable(tableId)
                    return binding.kind === "table"
                      ? call("table.pluginConfig.read")
                      : call("eidos.pluginConfig.read", { tableId })
                  },
                  write: (tableId, input) => {
                    assertConfigTable(tableId)
                    return binding.kind === "table"
                      ? call("table.pluginConfig.write", input)
                      : call("eidos.pluginConfig.write", { tableId, ...input })
                  },
                  watch: (tableId, listener) => {
                    assertConfigTable(tableId)
                    return watchTable(listener)
                  },
                }
              : undefined,
          }
        : undefined,
      eidosFiles:
        binding.eidosFiles && !binding.embedded
          ? {
              open: (input) => call("eidosFiles.open", input),
              read: (input) => call("eidosFiles.read", input),
              createTable: (input) => call("eidosFiles.createTable", input),
              addField: (input) => call("eidosFiles.addField", input),
              insert: (input) => call("eidosFiles.insert", input),
              update: (input) => call("eidosFiles.update", input),
              delete: (input) => call("eidosFiles.delete", input),
              readAttachment: (input) =>
                call("eidosFiles.readAttachment", input),
            }
          : undefined,
      ai:
        binding.ai && !binding.embedded
          ? {
              classify: (input) => call("ai.classify", input),
              generateImage: (input) => call("ai.generateImage", input),
              transcribe: (input) => transcribeAudio(input),
              translate: (input) => translateText(input),
              translationStatus: (input) => getTranslationStatus(input),
            }
          : undefined,
      connections: binding.connections
        ? {
            isConfigured: (connection) =>
              call("eidos.connection.status", { connection }),
            request: (input) => call("eidos.connection.request", input),
          }
        : undefined,
      settings: {
        get: (key) => call("settings.get", { key }),
      },
      ui: {
        ...(binding.resources
          ? {
              resources: {
                listViews: (path: string) =>
                  call<ResourceViewInfo[]>("resources.listViews", { path }),
                async mount(element: HTMLElement, source: ResourceSource) {
                  if (!element.isConnected)
                    throw error(
                      "INVALID_REQUEST",
                      "Resource container must be connected"
                    )
                  const id = crypto.randomUUID()
                  let disposed = false
                  let animation = 0
                  let last = ""
                  let pendingLayout = false
                  await call("resources.mount", { id, source })
                  const schedule = () => {
                    cancelAnimationFrame(animation)
                    animation = requestAnimationFrame(measure)
                  }
                  const measure = () => {
                    if (disposed || closed) return
                    const box = element.getBoundingClientRect()
                    let left = Math.max(0, box.left),
                      top = Math.max(0, box.top)
                    let right = Math.min(innerWidth, box.right),
                      bottom = Math.min(innerHeight, box.bottom)
                    for (
                      let ancestor = element.parentElement;
                      ancestor;
                      ancestor = ancestor.parentElement
                    ) {
                      const style = getComputedStyle(ancestor)
                      const bounds = ancestor.getBoundingClientRect()
                      if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
                        left = Math.max(left, bounds.left)
                        right = Math.min(right, bounds.right)
                      }
                      if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
                        top = Math.max(top, bounds.top)
                        bottom = Math.min(bottom, bounds.bottom)
                      }
                    }
                    const rect = {
                      occlusions: Array.from(
                        window.document.querySelectorAll<HTMLElement>(
                          ":popover-open"
                        )
                      )
                        .slice(-1)
                        .map((popover) => {
                          const r = popover.getBoundingClientRect()
                          return {
                            x: r.left - box.left,
                            y: r.top - box.top,
                            width: r.width,
                            height: r.height,
                          }
                        }),
                      interactive:
                        getComputedStyle(element).pointerEvents !== "none",
                      x: box.x,
                      y: box.y,
                      width: box.width,
                      height: box.height,
                      clipTop: Math.max(0, top - box.top),
                      clipRight: Math.max(0, box.right - right),
                      clipBottom: Math.max(0, box.bottom - bottom),
                      clipLeft: Math.max(0, left - box.left),
                    }
                    if (
                      !element.isConnected ||
                      getComputedStyle(element).visibility === "hidden"
                    )
                      rect.height = 0
                    const serialized = JSON.stringify(rect)
                    if (!pendingLayout && serialized !== last) {
                      pendingLayout = true
                      last = serialized
                      void call("resources.layout", { id, rect })
                        .catch(() => {})
                        .finally(() => {
                          pendingLayout = false
                          schedule()
                        })
                    }
                  }
                  const resize = new ResizeObserver(schedule)
                  resize.observe(element)
                  resize.observe(window.document.body)
                  const mutations = new MutationObserver(schedule)
                  mutations.observe(window.document.body, {
                    attributes: true,
                    childList: true,
                    subtree: true,
                  })
                  window.addEventListener("resize", schedule)
                  window.addEventListener("scroll", schedule, true)
                  window.addEventListener("toggle", schedule, true)
                  measure()
                  return own({
                    refresh: () => call<void>("resources.refresh", { id }),
                    dispose() {
                      if (disposed) return
                      disposed = true
                      cancelAnimationFrame(animation)
                      resize.disconnect()
                      mutations.disconnect()
                      window.removeEventListener("resize", schedule)
                      window.removeEventListener("scroll", schedule, true)
                      window.removeEventListener("toggle", schedule, true)
                      if (!closed)
                        void call("resources.dispose", { id }).catch(() => {})
                    },
                  })
                },
              },
            }
          : {}),
        notify: (message) => call("ui.notify", { message }),
        ...(binding.exportFile
          ? {
              exportFile: (input: FileExportRequest) => {
                if (
                  !(input.data instanceof Uint8Array) ||
                  input.data.length > 16 * 1024 * 1024
                )
                  return Promise.reject(
                    error(
                      "INVALID_REQUEST",
                      "File export requires at most 16 MiB of bytes"
                    )
                  )
                let binary = ""
                for (let offset = 0; offset < input.data.length; offset += 8192)
                  binary += String.fromCharCode(
                    ...input.data.subarray(offset, offset + 8192)
                  )
                return call("ui.exportFile", {
                  name: input.name,
                  mimeType: input.mimeType,
                  data: btoa(binary),
                })
              },
            }
          : {}),
        openFileTargets: binding.sidebarFileOpen
          ? ["main", "sidebar"]
          : ["main"],
        openFile: (relativePath, options) =>
          call("ui.openFile", {
            relativePath,
            ...(options?.target === undefined
              ? {}
              : { target: options.target }),
          }),
        navigate: (viewId, route) =>
          call("ui.navigate", {
            viewId,
            ...(route === undefined ? {} : { route }),
          }),
      },
    },
    binding:
      binding.kind === "page"
        ? {
            kind: "page",
            route: binding.route,
            ...(binding.result
              ? {
                  result: {
                    ...(binding.result.draft
                      ? {
                          proposeDraft: (text: string) =>
                            call<void>("agent.proposeDraft", { text }),
                        }
                      : {}),
                    tool: binding.result.tool,
                    value: JSON.parse(binding.result.json),
                    sessionId: binding.result.sessionId,
                  },
                }
              : {}),
          }
        : {
            kind: "file",
            file: { id: file?.path ?? "current", ...file },
            ...(binding.kind === "table"
              ? {
                  location: {
                    kind: "eidos-table" as const,
                    tableId: binding.tableId,
                    viewId: binding.viewId,
                  },
                }
              : {}),
          },
    signal: controller.signal,
    subscriptions: { add: own },
  }
  window.addEventListener(
    "pagehide",
    () => {
      closed = true
      controller.abort()
      for (const item of subscriptions) {
        try {
          item.dispose()
        } catch {
          /* continue cleanup */
        }
      }
      subscriptions.clear()
      observers.clear()
      tableObservers.clear()
      window.removeEventListener("message", receive)
      for (const request of pending.values()) {
        clearTimeout(request.timer)
        request.reject(error("INSTANCE_CLOSED", "View closed"))
      }
      pending.clear()
    },
    { once: true }
  )
  void Promise.resolve()
    .then(() => mount(context, window.document.getElementById("app")!))
    .then((cleanup) => {
      if (cleanup) own(cleanup)
      return call("view.ready")
    })
    .catch((cause) => {
      const node = window.document.createElement("p")
      node.setAttribute("role", "alert")
      node.textContent = cause instanceof Error ? cause.message : String(cause)
      window.document.getElementById("app")?.replaceChildren(node)
    })
}
