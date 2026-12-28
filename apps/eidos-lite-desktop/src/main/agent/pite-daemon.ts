import { fileURLToPath } from "node:url"
import {
  BlobStore,
  JsonRpcConnection,
  MessagePortTransport,
  type ApprovalHost,
  type ApprovalRequest,
  type AuthHost,
  type DevicePrompt,
  type InitializeResult,
  type JsonRpcTransport,
  type PluginBuildHost,
  type PluginDraft,
  type SpaceHost,
  type SpaceTranscribeInput,
  type HexisSchema,
} from "@eidos.space/pite/client"
import { app, utilityProcess } from "electron"
import type { FileMetaPatch, FileMetaValues } from "@eidos.space/plugin-sdk"
import os from "node:os"
import {
  INHERITED_MODEL_DIR_ENV,
  agentPaths,
  inheritedModelDirectory,
  type EidosHome,
} from "../eidos-home"
import { createLiteAuthHost } from "./hosts/lite-auth-host"

export interface PiteDaemonHosts {
  space?: SpaceHost
  approval?: ApprovalHost
  auth?: AuthHost
  pluginBuild?: PluginBuildHost
}

export interface PiteDaemonOptions {
  home: EidosHome
  hosts?: PiteDaemonHosts
  /** Optional custom transport factory for deterministic in-process tests. */
  transportFactory?: () => Promise<{
    transport: JsonRpcTransport
    kill?: () => void
  }>
}

/**
 * Single-process multiplexed Pite daemon manager for Eidos Lite.
 * Hosts one shared `pite-worker.js` Electron `UtilityProcess` over a
 * bidirectional JSON-RPC 2.0 `MessagePortTransport`, serving all windows,
 * provider settings, plugin AI jobs, and Space threads.
 */
export class PiteDaemon {
  readonly home: EidosHome
  readonly blobStore: BlobStore
  private hosts: PiteDaemonHosts
  private readonly transportFactory?: PiteDaemonOptions["transportFactory"]
  private rpc: JsonRpcConnection | null = null
  private killWorker: (() => void) | null = null
  private readyPromise: Promise<InitializeResult> | null = null
  private generation = 0
  private notificationListeners = new Map<
    string,
    Set<(params: unknown) => void>
  >()
  private exitListeners = new Set<() => void>()
  private disposed = false

  constructor(options: PiteDaemonOptions) {
    this.home = options.home
    this.blobStore = new BlobStore(options.home.home)
    this.hosts = {
      auth: createLiteAuthHost({ home: options.home }),
      ...options.hosts,
    }
    this.transportFactory = options.transportFactory
  }

  attachHosts(partial: PiteDaemonHosts): void {
    this.hosts = { ...this.hosts, ...partial }
  }

  onNotification(
    method: string,
    handler: (params: unknown) => void
  ): () => void {
    let set = this.notificationListeners.get(method)
    if (!set) {
      set = new Set()
      this.notificationListeners.set(method, set)
    }
    set.add(handler)
    return () => {
      set?.delete(handler)
    }
  }

  onExit(listener: () => void): () => void {
    this.exitListeners.add(listener)
    return () => {
      this.exitListeners.delete(listener)
    }
  }

  private emitUnexpectedExit(): void {
    if (this.disposed) return
    for (const listener of [...this.exitListeners]) {
      listener()
    }
  }

  isReady(): boolean {
    return this.rpc !== null && !this.disposed
  }

  async ensureReady(): Promise<InitializeResult> {
    if (this.disposed) {
      this.disposed = false
    }
    if (this.readyPromise) return this.readyPromise
    this.readyPromise = this.start().catch((error) => {
      this.readyPromise = null
      throw error
    })
    return this.readyPromise
  }

  private async start(): Promise<InitializeResult> {
    const gen = ++this.generation
    let transport: JsonRpcTransport
    let killFn: (() => void) | null = null
    let onWorkerExit: ((listener: () => void) => void) | null = null

    if (this.transportFactory) {
      const created = await this.transportFactory()
      if (this.disposed || this.generation !== gen) {
        void Promise.resolve(created.transport.close()).catch(() => {})
        try {
          created.kill?.()
        } catch {
          // ignore
        }
        throw new Error("PiteDaemon closed")
      }
      transport = created.transport
      killFn = created.kill ?? null
    } else {
      const paths = agentPaths(this.home.home)
      const worker = utilityProcess.fork(
        fileURLToPath(new URL("./pite-worker.js", import.meta.url)),
        [],
        {
          serviceName: "Pite Daemon",
          env: {
            ...process.env,
            PITE_HOME: this.home.home,
            EIDOS_HOME: this.home.home,
            PI_CODING_AGENT_DIR: paths.agent,
            EIDOS_LITE_VERSION: app.getVersion?.() ?? "0.45.0",
            // Only an opted-in isolated Vite dev profile may inherit
            // production model config; always stamp the resolved value so
            // an externally supplied same-named env never leaks in.
            [INHERITED_MODEL_DIR_ENV]: inheritedModelDirectory(
              this.home,
              os.homedir(),
              process.env,
              app.isPackaged ?? false
            ),
          },
          cwd: app.isPackaged ? process.resourcesPath : app.getAppPath(),
        }
      )
      transport = new MessagePortTransport(worker)
      killFn = () => {
        try {
          worker.kill()
        } catch {
          // ignore
        }
      }
      onWorkerExit = (listener) => {
        worker.once("exit", listener)
      }
    }

    const rpc = new JsonRpcConnection(transport)
    this.rpc = rpc
    this.killWorker = killFn
    this.registerReverseHandlers(rpc)

    const handleConnectionLost = () => {
      if (this.generation !== gen) return
      this.generation++
      if (this.rpc === rpc) this.rpc = null
      if (this.killWorker === killFn) this.killWorker = null
      this.readyPromise = null
      void rpc.close().catch(() => {})
      if (killFn) {
        try {
          killFn()
        } catch {
          // ignore
        }
      }
      this.emitUnexpectedExit()
    }

    onWorkerExit?.(handleConnectionLost)
    transport.onClose(handleConnectionLost)

    for (const method of [
      "thread/updated",
      "turn/started",
      "turn/completed",
      "turn/usage",
      "item/started",
      "item/delta",
      "item/completed",
      "auth/changed",
      "skill/changed",
      "lite/channel.event",
      "lite/channel.message",
    ]) {
      rpc.onNotification(method, (params) => {
        if (method === "auth/changed") {
          this.hosts.auth?.notifyProvidersChanged?.()
        }
        const listeners = this.notificationListeners.get(method)
        if (listeners) {
          for (const listener of listeners) listener(params)
        }
      })
    }

    try {
      const result = await rpc.request<InitializeResult>("initialize", {
        protocolVersion: "0.1",
        clientInfo: {
          name: "eidos-lite-desktop",
          version: app?.getVersion?.() ?? "0.45.0",
        },
        hostCapabilities: ["space", "approval", "auth", "pluginBuild"],
        blobMode: "local-path",
      })
      if (this.disposed || this.generation !== gen) {
        void rpc.close().catch(() => {})
        if (killFn) {
          try {
            killFn()
          } catch {
            // ignore
          }
        }
        throw new Error("PiteDaemon closed")
      }
      return result
    } catch (error) {
      if (this.generation === gen) {
        this.generation++
        if (this.rpc === rpc) this.rpc = null
        if (this.killWorker === killFn) this.killWorker = null
        this.readyPromise = null
        void rpc.close().catch(() => {})
        if (killFn) {
          try {
            killFn()
          } catch {
            // ignore
          }
        }
      }
      throw error
    }
  }

  private registerReverseHandlers(rpc: JsonRpcConnection): void {
    // ApprovalHost (S -> C)
    rpc.onRequest("approval/request", async (raw, ctx) => {
      if (!this.hosts.approval) {
        return { decision: "deny", note: "ApprovalHost not attached" }
      }
      return this.hosts.approval.requestApproval({
        ...(raw as ApprovalRequest),
        signal: ctx.signal,
      })
    })

    // AuthHost (S -> C)
    rpc.onRequest("auth/getDirectories", async () => {
      if (!this.hosts.auth) throw new Error("AuthHost not attached")
      return this.hosts.auth.getDirectories()
    })
    rpc.onRequest("auth/openBrowser", async (raw) => {
      if (!this.hosts.auth) throw new Error("AuthHost not attached")
      const { url } = raw as { url: string }
      await this.hosts.auth.openExternalUrl(url)
      return { ok: true }
    })
    rpc.onRequest("auth/presentDevice", async (raw) => {
      if (!this.hosts.auth) throw new Error("AuthHost not attached")
      await this.hosts.auth.presentDevicePrompt(raw as DevicePrompt)
      return { ok: true }
    })

    // PluginBuildHost (S -> C)
    rpc.onRequest("host/plugin.isEnabled", async (raw) => {
      if (!this.hosts.pluginBuild) return false
      const { threadId } = raw as { threadId: string }
      return this.hosts.pluginBuild.isPluginAuthoringEnabled(threadId)
    })
    rpc.onRequest("host/plugin.compileDraft", async (raw) => {
      if (!this.hosts.pluginBuild) {
        return { ok: false, diagnostic: "PluginBuildHost not attached" }
      }
      const { draft } = raw as { draft: PluginDraft }
      return this.hosts.pluginBuild.compileDraft(draft)
    })

    // SpaceHost (S -> C)
    const space = (): SpaceHost => {
      if (!this.hosts.space) throw new Error("SpaceHost not attached")
      return this.hosts.space
    }
    rpc.onRequest("host/space.getInfo", (raw) =>
      space().getInfo((raw as { spaceId: string }).spaceId)
    )
    rpc.onRequest("host/space.transcribeAudio", (raw) => {
      const p = raw as { spaceId: string; req: SpaceTranscribeInput }
      const host = space()
      if (!host.transcribeAudio) {
        throw new Error("ASR_UNAVAILABLE: Local transcription is not enabled")
      }
      return host.transcribeAudio(p.spaceId, p.req)
    })
    rpc.onRequest("host/space.listInventory", (raw) =>
      space().listInventory((raw as { spaceId: string }).spaceId)
    )
    rpc.onRequest("host/space.grepText", (raw) => {
      const p = raw as {
        spaceId: string
        query: Parameters<SpaceHost["grepText"]>[1]
      }
      return space().grepText(p.spaceId, p.query)
    })
    rpc.onRequest("host/space.readText", (raw) => {
      const p = raw as { spaceId: string; path: string }
      return space().readText(p.spaceId, p.path)
    })
    rpc.onRequest("host/space.readMedia", (raw) => {
      const p = raw as { spaceId: string; path: string }
      return space().readMedia(p.spaceId, p.path)
    })
    rpc.onRequest(
      "host/space.readFileMeta",
      async (raw): Promise<FileMetaValues> => {
        const s = space()
        if (!s.readFileMeta) throw new Error("readFileMeta unsupported")
        const p = raw as { spaceId: string; path: string }
        if (!p.spaceId || typeof p.spaceId !== "string") {
          throw new Error("spaceId is required")
        }
        if (!p.path || typeof p.path !== "string") {
          throw new Error("path is required")
        }
        return s.readFileMeta(p.spaceId, p.path)
      }
    )
    rpc.onRequest(
      "host/space.patchFileMeta",
      async (raw): Promise<FileMetaValues> => {
        const s = space()
        if (!s.patchFileMeta) throw new Error("patchFileMeta unsupported")
        const p = raw as {
          spaceId: string
          path: string
          patch: FileMetaPatch
        }
        if (!p.spaceId || typeof p.spaceId !== "string") {
          throw new Error("spaceId is required")
        }
        if (!p.path || typeof p.path !== "string") {
          throw new Error("path is required")
        }
        if (!p.patch || typeof p.patch !== "object" || Array.isArray(p.patch)) {
          throw new Error("patch is required")
        }
        return s.patchFileMeta(p.spaceId, p.path, p.patch)
      }
    )
    rpc.onRequest(
      "host/space.getFileMetaSchema",
      async (raw): Promise<HexisSchema> => {
        const s = space()
        if (!s.getFileMetaSchema) {
          throw new Error("getFileMetaSchema unsupported")
        }
        const p = raw as { spaceId: string }
        if (!p.spaceId || typeof p.spaceId !== "string") {
          throw new Error("spaceId is required")
        }
        return s.getFileMetaSchema(p.spaceId)
      }
    )
    rpc.onRequest("host/space.createText", (raw) => {
      const p = raw as { spaceId: string; path: string; content: string }
      return space().createText(p.spaceId, p.path, p.content)
    })
    rpc.onRequest("host/space.saveText", (raw) => {
      const p = raw as {
        spaceId: string
        path: string
        content: string
        expectedRevision: string
        dirtyPaths?: readonly string[]
      }
      return space().saveText(
        p.spaceId,
        p.path,
        p.content,
        p.expectedRevision,
        p.dirtyPaths
      )
    })
    rpc.onRequest("host/space.organize", (raw) => {
      const p = raw as {
        spaceId: string
        req: Parameters<SpaceHost["organize"]>[1]
      }
      return space().organize(p.spaceId, p.req)
    })
    rpc.onRequest("host/space.queryEidos", (raw) => {
      const p = raw as {
        spaceId: string
        query: Parameters<SpaceHost["queryEidos"]>[1]
        options?: Parameters<SpaceHost["queryEidos"]>[2]
      }
      return space().queryEidos(p.spaceId, p.query, p.options)
    })
    rpc.onRequest("host/space.mutateEidos", (raw) => {
      const p = raw as {
        spaceId: string
        change: Parameters<SpaceHost["mutateEidos"]>[1]
        precondition: Parameters<SpaceHost["mutateEidos"]>[2]
        idempotencyKey?: string
      }
      return space().mutateEidos(p.spaceId, p.change, p.precondition, {
        idempotencyKey: p.idempotencyKey,
      })
    })
    rpc.onRequest("host/space.saveGeneratedImage", (raw) => {
      const p = raw as {
        spaceId: string
        media: Parameters<SpaceHost["saveGeneratedImage"]>[1]
        target?: Parameters<SpaceHost["saveGeneratedImage"]>[2]
      }
      return space().saveGeneratedImage(p.spaceId, p.media, p.target)
    })
    rpc.onRequest("host/space.getChangeSet", (raw) => {
      const p = raw as { spaceId: string; changeId: string }
      return space().getChangeSet(p.spaceId, p.changeId)
    })
    rpc.onRequest("host/space.undoChangeSet", (raw) => {
      const p = raw as { spaceId: string; changeId: string }
      return space().undoChangeSet(p.spaceId, p.changeId)
    })
    rpc.onRequest(
      "host/space.listSkills",
      (raw) => space().listSkills?.((raw as { spaceId: string }).spaceId) ?? []
    )
    rpc.onRequest("host/space.saveSkill", (raw) => {
      const s = space()
      if (!s.saveSkill) throw new Error("saveSkill unsupported")
      const p = raw as {
        spaceId: string
        change: Parameters<NonNullable<SpaceHost["saveSkill"]>>[1]
      }
      return s.saveSkill(p.spaceId, p.change)
    })
    rpc.onRequest("host/space.getPluginCatalog", (raw) => {
      const s = space()
      if (!s.getPluginCatalog) return { tools: [], skills: [] }
      return s.getPluginCatalog((raw as { spaceId: string }).spaceId)
    })
    rpc.onRequest("host/space.invokePluginTool", (raw) => {
      const s = space()
      if (!s.invokePluginTool) throw new Error("invokePluginTool unsupported")
      const p = raw as {
        spaceId: string
        ctx: Parameters<NonNullable<SpaceHost["invokePluginTool"]>>[1]
      }
      return s.invokePluginTool(p.spaceId, p.ctx)
    })
    rpc.onRequest("host/space.runPluginLifecycle", (raw) => {
      const s = space()
      if (!s.runPluginLifecycle) return ""
      const p = raw as {
        spaceId: string
        event: "context" | "completed"
        payload: Record<string, unknown>
      }
      return s.runPluginLifecycle(p.spaceId, p.event, p.payload)
    })
  }

  async request<T = unknown>(
    method: string,
    params?: unknown,
    opts?: { timeoutMs?: number; signal?: AbortSignal }
  ): Promise<T> {
    await this.ensureReady()
    if (!this.rpc) throw new Error("PiteDaemon connection unavailable")
    return this.rpc.request<T>(method, params, opts)
  }

  async close(): Promise<void> {
    this.disposed = true
    this.generation++
    const rpc = this.rpc
    const killWorker = this.killWorker
    this.rpc = null
    this.killWorker = null
    this.readyPromise = null
    if (rpc) {
      await rpc
        .request("server/shutdown", {}, { timeoutMs: 2000 })
        .catch(() => {})
      await rpc.close().catch(() => {})
    }
    try {
      killWorker?.()
    } catch {
      // ignore
    }
  }
}

const sharedDaemons = new Map<string, PiteDaemon>()

export function getSharedPiteDaemon(home: EidosHome): PiteDaemon {
  let daemon = sharedDaemons.get(home.home)
  if (!daemon) {
    daemon = new PiteDaemon({ home })
    sharedDaemons.set(home.home, daemon)
  }
  return daemon
}

/**
 * Stops the shared daemon worker process without removing the singleton from
 * `sharedDaemons`, so attached hosts and references held by `worker-manager`,
 * `provider-settings`, `pite-chat-bridge`, and `plugin-ai` stay unified and
 * cleanly respawn on the next `ensureReady()`.
 */
export async function stopSharedPiteDaemon(home: EidosHome): Promise<void> {
  const daemon = sharedDaemons.get(home.home)
  if (!daemon) return
  await daemon.close()
}

export async function closeSharedPiteDaemon(home: EidosHome): Promise<void> {
  const daemon = sharedDaemons.get(home.home)
  if (!daemon) return
  sharedDaemons.delete(home.home)
  await daemon.close()
}
