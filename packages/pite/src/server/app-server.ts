import type { PiteEngine } from "../engine/pite-engine"
import type { EngineEvent, StartTurnInput } from "../engine/thread-runtime"
import type { ModelJobCall } from "../providers/model-jobs"
import {
  JSONRPC_ERRORS,
  JsonRpcConnection,
  JsonRpcError,
} from "../protocol/jsonrpc"
import {
  PITE_PROTOCOL_VERSION,
  type ApprovalPolicy,
  type ExtensionAction,
  type InitializeParams,
  type InitializeResult,
  type MediaRef,
  type PiThinking,
  type ProviderAction,
  type SkillChange,
  type SpaceAccessMode,
  type SpaceBinding,
  type ThreadPermissions,
} from "../protocol/schema"
import type { JsonRpcTransport } from "../protocol/transport"
import {
  RemoteApprovalHost,
  RemoteAuthHost,
  RemotePluginBuildHost,
  RemoteSpaceHost,
} from "./remote-hosts"

export interface PiteAppServerOptions {
  version?: string
  onShutdownRequested?: () => void | Promise<void>
}

export class PiteAppServer {
  private connections = new Set<JsonRpcConnection>()
  private unsubEngine: () => void
  private readonly version: string

  constructor(
    private readonly engine: PiteEngine,
    private readonly options: PiteAppServerOptions = {}
  ) {
    this.version = options.version ?? "0.1.0"
    this.unsubEngine = engine.subscribe((event) => this.broadcast(event))
  }

  private broadcast(event: EngineEvent): void {
    for (const conn of this.connections) {
      if (event.type === "thread/updated") {
        conn.notify("thread/updated", { thread: event.thread })
      } else if (event.type === "turn/started") {
        conn.notify("turn/started", {
          threadId: event.threadId,
          turn: event.turn,
        })
      } else if (event.type === "turn/completed") {
        conn.notify("turn/completed", {
          threadId: event.threadId,
          turn: event.turn,
          ...(event.usage ? { usage: event.usage } : {}),
        })
      } else if (event.type === "turn/usage") {
        conn.notify("turn/usage", {
          threadId: event.threadId,
          usage: event.usage,
        })
      } else if (event.type === "item/started") {
        conn.notify("item/started", {
          threadId: event.threadId,
          item: event.item,
        })
      } else if (event.type === "item/delta") {
        conn.notify("item/delta", event.delta)
      } else if (event.type === "item/completed") {
        conn.notify("item/completed", {
          threadId: event.threadId,
          item: event.item,
        })
      } else if (event.type === "auth/changed") {
        conn.notify("auth/changed", {})
      } else if (event.type === "skill/changed") {
        conn.notify("skill/changed", {})
      }
    }
  }

  attach(transport: JsonRpcTransport): JsonRpcConnection {
    const rpc = new JsonRpcConnection(transport)
    this.connections.add(rpc)
    transport.onClose(() => {
      this.connections.delete(rpc)
    })

    const handle = (
      method: string,
      fn: (
        raw: unknown,
        ctx: { id: string | number | null; signal: AbortSignal }
      ) => unknown | Promise<unknown>
    ) => {
      rpc.onRequest(method, async (raw, ctx) => {
        try {
          return await fn(raw, ctx)
        } catch (error) {
          throw mapError(error)
        }
      })
    }

    // ---- Lifecycle ----
    handle("initialize", async (raw): Promise<InitializeResult> => {
      const params = (raw ?? {}) as Partial<InitializeParams>
      const caps = new Set(params.hostCapabilities ?? [])
      if (caps.has("approval")) {
        this.engine.hosts.approval = new RemoteApprovalHost(rpc)
      }
      if (caps.has("space")) {
        this.engine.hosts.space = new RemoteSpaceHost(rpc)
      }
      if (caps.has("auth")) {
        const fallback = () => this.engine.hosts.auth.getDirectories()
        this.engine.hosts.auth = new RemoteAuthHost(rpc, fallback)
      }
      if (caps.has("pluginBuild")) {
        this.engine.hosts.pluginBuild = new RemotePluginBuildHost(rpc)
      }
      const models = await this.engine.listModels()
      return {
        protocolVersion: PITE_PROTOCOL_VERSION,
        serverInfo: { name: "pite-app-server", version: this.version },
        homeDir: this.engine.homeDir,
        blobDir: this.engine.blobStore.directory,
        models: models.models,
        capabilities: models.capabilities,
        imageConfigured: models.imageConfigured,
      }
    })

    handle("server/status", () => this.engine.status())

    handle("server/shutdown", async () => {
      await this.engine.shutdown()
      setImmediate(() => {
        void Promise.resolve(this.options.onShutdownRequested?.()).catch(
          () => {}
        )
      })
      return { ok: true }
    })

    // ---- Thread Management ----
    handle("thread/create", async (raw) => {
      const params = (raw ?? {}) as {
        title?: string
        space?: SpaceBinding
        permissions?: Partial<ThreadPermissions>
        model?: string
        thinking?: PiThinking
      }
      const thread = await this.engine.createThread(params)
      return { thread }
    })

    handle("thread/open", async (raw) => {
      const { threadId } = assertObj<{ threadId: string }>(raw, "threadId")
      assertString(threadId, "threadId")
      return this.engine.openThread(threadId)
    })

    handle("thread/list", async (raw) => {
      const params = (raw ?? {}) as {
        spaceId?: string
        archived?: boolean
        query?: string
      }
      const threads = await this.engine.listThreads(params)
      return { threads }
    })

    handle("thread/bind", async (raw) => {
      const params = assertObj<{
        threadId: string
        space?: SpaceBinding | null
      }>(raw, "threadId")
      assertString(params.threadId, "threadId")
      const thread = await this.engine.bindThread(params.threadId, {
        space: params.space,
      })
      return { thread }
    })

    handle("thread/setPermissions", async (raw) => {
      const params = assertObj<{
        threadId: string
        space?: SpaceAccessMode
        approvalPolicy?: ApprovalPolicy
      }>(raw, "threadId")
      assertString(params.threadId, "threadId")
      const thread = await this.engine.setThreadPermissions(params.threadId, {
        space: params.space,
        approvalPolicy: params.approvalPolicy,
      })
      return { thread }
    })

    handle("thread/archive", async (raw) => {
      const params = assertObj<{ threadId: string; archived?: boolean }>(
        raw,
        "threadId"
      )
      assertString(params.threadId, "threadId")
      const thread = await this.engine.archiveThread(
        params.threadId,
        params.archived ?? true
      )
      return { thread }
    })

    handle("thread/delete", async (raw) => {
      const { threadId } = assertObj<{ threadId: string }>(raw, "threadId")
      assertString(threadId, "threadId")
      const deleted = await this.engine.deleteThread(threadId)
      return { deleted }
    })

    // ---- Turn Execution ----
    handle("turn/start", async (raw) => {
      const params = assertObj<StartTurnInput & { threadId: string }>(
        raw,
        "threadId"
      )
      assertString(params.threadId, "threadId")
      if (typeof params.text !== "string") {
        throw new JsonRpcError(
          JSONRPC_ERRORS.INVALID_PARAMS,
          "turn/start requires text"
        )
      }
      const turn = await this.engine.startTurn(params.threadId, params)
      return { turn }
    })

    handle("turn/steer", async (raw) => {
      const params = assertObj<{
        threadId: string
        text: string
        media?: MediaRef[]
      }>(raw, "threadId")
      assertString(params.threadId, "threadId")
      if (typeof params.text !== "string") {
        throw new JsonRpcError(
          JSONRPC_ERRORS.INVALID_PARAMS,
          "turn/steer requires text"
        )
      }
      return this.engine.steerTurn(params.threadId, {
        text: params.text,
        media: params.media,
      })
    })

    handle("turn/interrupt", async (raw) => {
      const { threadId } = assertObj<{ threadId: string }>(raw, "threadId")
      assertString(threadId, "threadId")
      await this.engine.interruptTurn(threadId)
      return { ok: true }
    })

    // ---- Blobs (zero base64 on wire) ----
    handle("blob/register", async (raw) => {
      const params = assertObj<{ path: string; mimeType?: string }>(raw, "path")
      assertString(params.path, "path")
      const blob = await this.engine.blobStore.registerPath(
        params.path,
        params.mimeType
      )
      return { blob }
    })

    handle("blob/resolve", async (raw) => {
      const { blobId } = assertObj<{ blobId: string }>(raw, "blobId")
      assertString(blobId, "blobId")
      const record = await this.engine.blobStore.resolve(blobId)
      if (!record) {
        throw new JsonRpcError(
          JSONRPC_ERRORS.NOT_FOUND,
          `Unknown blob: ${blobId}`
        )
      }
      return record
    })

    // ---- Changes / Undo ----
    handle("change/get", async (raw) => {
      const { threadId, changeId } = assertObj<{
        threadId: string
        changeId: string
      }>(raw, "threadId")
      assertString(threadId, "threadId")
      assertString(changeId, "changeId")
      const change = await this.engine.getChangeSet(threadId, changeId)
      return { change }
    })

    handle("change/undo", async (raw) => {
      const { threadId, changeId } = assertObj<{
        threadId: string
        changeId: string
      }>(raw, "threadId")
      assertString(threadId, "threadId")
      assertString(changeId, "changeId")
      const change = await this.engine.undoChangeSet(threadId, changeId)
      return { change }
    })

    // ---- Models / Auth / Skills / Extensions ----
    handle("model/list", () => this.engine.listModels())

    handle("model/runJob", async (raw, ctx) => {
      const { call } = assertObj<{ call: ModelJobCall }>(raw, "call")
      return this.engine.runModelJob(call, ctx.signal)
    })

    handle("auth/action", async (raw, ctx) => {
      const { action } = assertObj<{ action: ProviderAction }>(raw, "action")
      return this.engine.runAuthAction(action, ctx.signal)
    })

    handle("skill/list", async (raw) => {
      const params = (raw ?? {}) as { spaceId?: string }
      const skills = await this.engine.manageSkills(undefined, params.spaceId)
      return { skills }
    })

    handle("skill/mutate", async (raw) => {
      const { change, spaceId } = assertObj<{
        change: SkillChange
        spaceId?: string
      }>(raw, "change")
      const skills = await this.engine.manageSkills(change, spaceId)
      return { skills }
    })

    handle("extension/list", () => this.engine.manageExtensions())

    handle("extension/mutate", async (raw) => {
      const { action, threadId } = assertObj<{
        action: ExtensionAction
        threadId?: string
      }>(raw, "action")
      return this.engine.manageExtensions(action, threadId)
    })

    return rpc
  }

  async close(): Promise<void> {
    this.unsubEngine()
    for (const conn of [...this.connections]) {
      await conn.close()
    }
    this.connections.clear()
  }
}

function assertObj<T extends object>(raw: unknown, requiredKey: keyof T): T {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    !(requiredKey in raw)
  ) {
    throw new JsonRpcError(
      JSONRPC_ERRORS.INVALID_PARAMS,
      `Missing required parameter: ${String(requiredKey)}`
    )
  }
  return raw as T
}

function assertString(value: unknown, key: string): asserts value is string {
  if (typeof value !== "string" || !value) {
    throw new JsonRpcError(
      JSONRPC_ERRORS.INVALID_PARAMS,
      `Invalid or missing string parameter: ${key}`
    )
  }
}

function mapError(error: unknown): Error {
  if (error instanceof JsonRpcError) return error
  const msg = error instanceof Error ? error.message : String(error)
  if (msg.startsWith("APPROVAL_DENIED")) {
    return new JsonRpcError(JSONRPC_ERRORS.APPROVAL_DENIED, msg)
  }
  if (msg.startsWith("PERMISSION_DENIED")) {
    return new JsonRpcError(JSONRPC_ERRORS.PERMISSION_DENIED, msg)
  }
  if (msg.includes("busy") || msg.includes("while a turn is running")) {
    return new JsonRpcError(JSONRPC_ERRORS.BUSY, msg)
  }
  if (msg.startsWith("Unknown ")) {
    return new JsonRpcError(JSONRPC_ERRORS.NOT_FOUND, msg)
  }
  if (msg.startsWith("REVISION_CONFLICT")) {
    return new JsonRpcError(JSONRPC_ERRORS.CONFLICT, msg)
  }
  return new JsonRpcError(JSONRPC_ERRORS.INTERNAL_ERROR, msg)
}
