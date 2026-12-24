import { EventEmitter } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import {
  InMemoryTransport,
  JsonRpcConnection,
  PiteAppServer,
  PiteEngine,
  type ApprovalRequest,
  type Thread,
  type XmetaSchema,
} from "@eidos.space/pite"
import type { PluginError } from "@eidos.space/plugin-runtime/rpc"
import type { FileMetaPatch, FileMetaValues } from "@eidos.space/plugin-sdk"
import type { BrowserWindow, WebContents } from "electron"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { attachLiteChannels } from "../../runtime/agent/pite-worker"
import type { EidosHome } from "../eidos-home"
import { piteBlobPreviewUrl } from "../space/media-file-preview"
import { createLiteApprovalHost } from "./hosts/lite-approval-host"
import { projectPiteNotificationToPiEvent } from "./pite-chat-bridge"
import {
  closeSharedPiteDaemon,
  getSharedPiteDaemon,
  PiteDaemon,
  stopSharedPiteDaemon,
} from "./pite-daemon"
import { pluginModels } from "./plugin-ai"
import { createWorkerManager, type AgentChannelPort } from "./worker-manager"

const { showMessageBox, forkMock } = vi.hoisted(() => ({
  showMessageBox: vi.fn(),
  forkMock: vi.fn(),
}))

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getVersion: () => "0.45.0",
    getAppPath: () => "/app",
    getPath: () => "/tmp",
  },
  dialog: {
    showMessageBox,
  },
  shell: {
    openExternal: vi.fn(),
  },
  utilityProcess: {
    fork: forkMock,
  },
}))

describe("PiteDaemon & pluginModels (Phase C multiplexed engine)", () => {
  let rootDir: string
  let homeDir: string
  let spaceDir: string
  let home: EidosHome

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "lite-pite-daemon-test-"))
    homeDir = join(rootDir, "home")
    spaceDir = join(rootDir, "space")
    await mkdir(homeDir, { recursive: true })
    await mkdir(spaceDir, { recursive: true })
    home = {
      home: homeDir,
      plugins: join(homeDir, "plugins"),
      legacyPlugins: null,
      source: "env",
    }
  })

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it("multiplexes Space threads, reverse host calls, approval/request, and model/runJob over one daemon", async () => {
    const engine = new PiteEngine({
      homeDir,
      customModels: async () => ({
        models: ["mock/lite-model"],
        capabilities: {},
        imageConfigured: false,
      }),
      customTurnExecutor: async (ctx) => {
        const info = ctx.thread.space
          ? await ctx.hosts.space?.getInfo(ctx.thread.space.spaceId)
          : undefined
        const itemId = `msg-${ctx.turn.id}`
        const text = `space=${info?.name ?? "none"},prompt=${ctx.input.text}`
        ctx.emit({
          type: "item/delta",
          delta: {
            threadId: ctx.thread.id,
            turnId: ctx.turn.id,
            itemId,
            kind: "text",
            delta: text,
          },
        })
        const doneItem = {
          id: itemId,
          turnId: ctx.turn.id,
          type: "assistantMessage" as const,
          status: "done" as const,
          text,
        }
        await ctx.persistItem(doneItem)
        ctx.emit({
          type: "item/completed",
          threadId: ctx.thread.id,
          item: doneItem,
        })
        return {}
      },
    })
    const server = new PiteAppServer(engine)
    const approvalCalls: ApprovalRequest[] = []
    let allowApproval = false

    const daemon = new PiteDaemon({
      home,
      transportFactory: async () => {
        const [clientTransport, serverTransport] =
          InMemoryTransport.createPair()
        server.attach(serverTransport)
        return { transport: clientTransport }
      },
      hosts: {
        approval: {
          async requestApproval(req) {
            approvalCalls.push(req)
            return { decision: allowApproval ? "allow_once" : "deny" }
          },
        },
        space: {
          async getInfo(spaceId) {
            return {
              spaceId,
              name: "Lite Workspace",
              readOnly: false,
              hasLocalHistory: true,
            }
          },
          listInventory: async () => ({
            space: "Lite Workspace",
            files: [],
            directories: [],
          }),
          grepText: async () => ({ hits: [], stopped: false }),
          readText: async () => ({
            content: "",
            revision: "1",
            truncated: false,
          }),
          readMedia: async () => {
            throw new Error("unused")
          },
          createText: async () => ({ saved: true }),
          saveText: async () => ({ saved: true, revision: "2" }),
          organize: async () => ({
            action: "mkdir",
            created: [],
            moves: [],
            trashed: [],
            remaining: [],
          }),
          queryEidos: async () => {
            throw new Error("unused")
          },
          mutateEidos: async () => {
            throw new Error("unused")
          },
          saveGeneratedImage: async () => ({ path: "assets/x.png" }),
          getChangeSet: async () => null,
          undoChangeSet: async () => null,
          listSkills: async () => [],
        },
        pluginBuild: {
          isPluginAuthoringEnabled: async () => true,
          compileDraft: async () => ({ ok: true, hash: "abc123" }),
        },
      },
    })

    const deltas: string[] = []
    daemon.onNotification("item/delta", (params) => {
      const projected = projectPiteNotificationToPiEvent(
        "item/delta",
        params,
        2
      )
      if (projected?.type === "delta") {
        deltas.push(projected.text)
      }
    })

    const init = await daemon.ensureReady()
    expect(init.models).toEqual(["mock/lite-model"])

    // Create a Space thread
    const { thread } = await daemon.request<{ thread: Thread }>(
      "thread/create",
      {
        space: { spaceId: "sp-lite", name: "Lite Workspace" },
      }
    )

    // S -> C approval/request denied then approved
    await expect(
      daemon.request("thread/setPermissions", {
        threadId: thread.id,
        space: "full",
      })
    ).rejects.toThrow(/denied/i)
    expect(approvalCalls).toHaveLength(1)

    allowApproval = true
    const escalated = await daemon.request<{ thread: Thread }>(
      "thread/setPermissions",
      {
        threadId: thread.id,
        space: "full",
      }
    )
    expect(escalated.thread.permissions.space).toBe("full")

    // Run a turn that invokes reverse host/space.getInfo and streams item/delta
    const turnDone = new Promise<void>((resolveDone) => {
      const off = daemon.onNotification("turn/completed", () => {
        off()
        resolveDone()
      })
    })
    await daemon.request("turn/start", { threadId: thread.id, text: "hello" })
    await turnDone
    expect(deltas.join("")).toBe("space=Lite Workspace,prompt=hello")

    // Plugin AI over the same multiplexed daemon maps missing model to DEPENDENCY_MISSING
    const runPluginModel = pluginModels(home, async () => true, daemon)
    const ac = new AbortController()
    await expect(
      runPluginModel(
        {
          operation: "classify",
          input: { text: "hello", labels: ["a", "b"] },
        } as never,
        ac.signal
      )
    ).rejects.toMatchObject({
      code: "DEPENDENCY_MISSING",
    } satisfies Partial<PluginError>)

    // Disabled built-in agent rejects with PERMISSION_DENIED
    const disabledRunner = pluginModels(home, async () => false, daemon)
    await expect(
      disabledRunner(
        {
          operation: "classify",
          input: { text: "hello", labels: ["a", "b"] },
        } as never,
        ac.signal
      )
    ).rejects.toMatchObject({
      code: "PERMISSION_DENIED",
    } satisfies Partial<PluginError>)

    await daemon.close()
    await server.close()
    await engine.shutdown()
  })

  it("multiplexes two Lite chat channels over one daemon and converts session-image to a blob reference without base64 on the wire", async () => {
    const storage = join(rootDir, "sessions")
    const agentDir = join(homeDir, "agent")
    await mkdir(storage, { recursive: true })
    await mkdir(agentDir, { recursive: true })
    const data = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
    const sessionId = "01a27064-0000-7000-8000-000000000099"
    const timestamp = new Date().toISOString()
    await writeFile(
      join(storage, sessionId + ".jsonl"),
      [
        {
          type: "session",
          version: 3,
          id: sessionId,
          timestamp,
          cwd: spaceDir,
        },
        {
          type: "message",
          id: "1",
          parentId: null,
          timestamp,
          message: {
            role: "user",
            content: [
              { type: "text", text: "look" },
              { type: "image", mimeType: "image/webp", data },
            ],
          },
        },
      ]
        .map((line) => JSON.stringify(line))
        .join("\n") + "\n"
    )

    let engine!: PiteEngine
    let server!: PiteAppServer
    let factoryCalls = 0
    const daemon = new PiteDaemon({
      home,
      transportFactory: async () => {
        factoryCalls++
        engine = new PiteEngine({
          homeDir,
          customModels: async () => ({
            models: ["mock/lite-model"],
            capabilities: {},
            imageConfigured: false,
          }),
        })
        server = new PiteAppServer(engine)
        const [clientTransport, serverTransport] =
          InMemoryTransport.createPair()
        const rpc = server.attach(serverTransport)
        attachLiteChannels(rpc, engine.blobStore)
        return { transport: clientTransport }
      },
    })
    await daemon.ensureReady()
    const manager = createWorkerManager(home, daemon)
    const sender = (id: number) =>
      Object.assign(new EventEmitter(), {
        id,
        isDestroyed: () => false,
        send: vi.fn(),
      })
    const start = (owner: ReturnType<typeof sender>, channel: number) => {
      let port: AgentChannelPort | undefined
      manager.start(
        owner as unknown as WebContents,
        channel,
        "sp-lite",
        spaceDir,
        storage,
        false,
        (worker) => {
          port = worker
        }
      )
      return port!
    }
    const a = sender(1)
    const b = sender(2)
    const portA = start(a, 0)
    const portB = start(b, 0)
    const eventsA: Array<Record<string, unknown>> = []
    const eventsB: Array<Record<string, unknown>> = []
    portA.on("message", (message: Record<string, unknown>) =>
      eventsA.push(message)
    )
    portB.on("message", (message: Record<string, unknown>) =>
      eventsB.push(message)
    )

    portA.postMessage({ type: "open", id: sessionId })
    portB.postMessage({ type: "open", id: "missing-session" })
    await vi.waitFor(
      () => {
        expect(eventsA.some((e) => e.type === "ready")).toBe(true)
        expect(eventsB.some((e) => e.type === "ready")).toBe(true)
      },
      { timeout: 15000 }
    )

    portA.postMessage({
      type: "session-image",
      sessionId,
      entryId: "1",
      index: 0,
    })
    await vi.waitFor(
      () => expect(eventsA.some((e) => e.type === "session-image")).toBe(true),
      { timeout: 15000 }
    )

    // All channels share the single daemon connection / worker instance.
    expect(factoryCalls).toBe(1)
    expect(eventsB.some((e) => e.type === "session-image")).toBe(false)

    const image = eventsA.find((e) => e.type === "session-image")!
    expect(image).toMatchObject({
      type: "session-image",
      sessionId,
      entryId: "1",
      index: 0,
    })
    expect(image.image).toBeUndefined()
    expect(typeof image.blobId).toBe("string")
    expect(image.blobUrl).toBe(piteBlobPreviewUrl(image.blobId as string))
    expect(JSON.stringify(eventsA)).not.toContain(data)

    const record = await engine.blobStore.resolve(image.blobId as string)
    expect(record).not.toBeNull()
    expect(await readFile(record!.path, "base64")).toBe(data)

    manager.stopAll()
    await daemon.close()
    await server.close()
    await engine.shutdown()
  })

  it("preserves the shared PiteDaemon singleton on stopSharedPiteDaemon and removes it only on closeSharedPiteDaemon", async () => {
    const first = getSharedPiteDaemon(home)
    await stopSharedPiteDaemon(home)
    const afterStop = getSharedPiteDaemon(home)
    expect(afterStop).toBe(first)

    await closeSharedPiteDaemon(home)
    const afterClose = getSharedPiteDaemon(home)
    expect(afterClose).not.toBe(first)
    await closeSharedPiteDaemon(home)
  })

  it("recovers cleanly from unexpected daemon exit: rejects in-flight requests, notifies active channels once, and respawns on next request", async () => {
    let factoryCalls = 0
    let activeServerTransport: InMemoryTransport | null = null
    let killCount = 0
    let hangNextJob = true

    const daemon = new PiteDaemon({
      home,
      transportFactory: async () => {
        factoryCalls++
        const [clientTransport, serverTransport] =
          InMemoryTransport.createPair()
        activeServerTransport = serverTransport
        const serverRpc = new JsonRpcConnection(serverTransport)
        serverRpc.onRequest("initialize", () => ({
          protocolVersion: "0.1",
          serverInfo: { name: "pite-test", version: "0.1" },
          capabilities: [],
          models: [`mock/gen-${factoryCalls}`],
        }))
        serverRpc.onRequest("lite/channel.start", () => ({ ok: true }))
        serverRpc.onRequest("lite/channel.dispose", () => ({ ok: true }))
        serverRpc.onRequest("model/runJob", () => {
          if (hangNextJob) {
            return new Promise(() => {})
          }
          return { result: { answers: ["ok"] } }
        })
        serverRpc.onRequest("auth/action", () => {
          if (hangNextJob) {
            return new Promise(() => {})
          }
          return { providers: [] }
        })
        return {
          transport: clientTransport,
          kill: () => {
            killCount++
          },
        }
      },
    })

    const exitEvents: number[] = []
    daemon.onExit(() => exitEvents.push(Date.now()))

    const firstInit = await daemon.ensureReady()
    expect(firstInit.models).toEqual(["mock/gen-1"])
    expect(daemon.isReady()).toBe(true)

    // Start an active chat channel on this daemon
    const manager = createWorkerManager(home, daemon)
    const owner = Object.assign(new EventEmitter(), {
      id: 7,
      isDestroyed: () => false,
      send: vi.fn(),
    })
    let channelExited = false
    manager.start(
      owner as unknown as WebContents,
      0,
      "sp-crash",
      spaceDir,
      join(rootDir, "sessions"),
      false,
      (worker) => {
        worker.once("exit", () => {
          channelExited = true
        })
      }
    )

    // Start in-flight plugin-ai and auth/action requests that would otherwise hang
    const runPluginModel = pluginModels(home, async () => true, daemon)
    const ac = new AbortController()
    const inFlightPlugin = runPluginModel(
      {
        operation: "classify",
        input: { text: "hello", labels: ["ok"] },
      } as never,
      ac.signal
    )
    const inFlightAuth = daemon.request("auth/action", {
      action: { type: "list" },
    })

    await new Promise((r) => setTimeout(r, 20))

    // Simulate unexpected crash of the daemon process
    activeServerTransport!.close()

    await expect(inFlightPlugin).rejects.toMatchObject({
      code: "IO_ERROR",
    } satisfies Partial<PluginError>)
    await expect(inFlightAuth).rejects.toThrow(/closed/i)

    expect(exitEvents).toHaveLength(1)
    expect(channelExited).toBe(true)
    expect(daemon.isReady()).toBe(false)
    expect(manager.agents.size).toBe(0)
    expect(owner.send).toHaveBeenCalledWith(
      expect.anything(),
      "sp-crash",
      expect.objectContaining({
        type: "error",
        message: "Pite process exited",
        exited: true,
        channel: 0,
      })
    )
    expect(killCount).toBe(1)

    // Next request cleanly respawns the daemon
    hangNextJob = false
    const respawned = await runPluginModel(
      {
        operation: "classify",
        input: { text: "hello", labels: ["ok"] },
      } as never,
      ac.signal
    )
    expect(respawned).toEqual({ answers: ["ok"] })
    expect(factoryCalls).toBe(2)
    expect(daemon.isReady()).toBe(true)

    await daemon.close()
  })

  it("ignores late exit events from a previous UtilityProcess generation after close and respawn", async () => {
    const workers: Array<
      EventEmitter & {
        postMessage: ReturnType<typeof vi.fn>
        kill: ReturnType<typeof vi.fn>
      }
    > = []
    forkMock.mockImplementation(() => {
      const worker = Object.assign(new EventEmitter(), {
        postMessage: vi.fn((msg: { id?: number; method?: string }) => {
          if (msg.method === "initialize") {
            queueMicrotask(() => {
              worker.emit("message", {
                jsonrpc: "2.0",
                id: msg.id,
                result: {
                  protocolVersion: "0.1",
                  serverInfo: { name: "pite-test", version: "0.1" },
                  capabilities: [],
                  models: [`mock/worker-${workers.length}`],
                },
              })
            })
          } else if (msg.method === "server/shutdown") {
            queueMicrotask(() => {
              worker.emit("message", {
                jsonrpc: "2.0",
                id: msg.id,
                result: { ok: true },
              })
            })
          }
        }),
        kill: vi.fn(),
      })
      workers.push(worker)
      return worker
    })

    const daemon = new PiteDaemon({ home })
    const exits: number[] = []
    daemon.onExit(() => exits.push(1))

    const init1 = await daemon.ensureReady()
    expect(init1.models).toEqual(["mock/worker-1"])
    expect(workers).toHaveLength(1)

    await daemon.close()
    const init2 = await daemon.ensureReady()
    expect(init2.models).toEqual(["mock/worker-2"])
    expect(workers).toHaveLength(2)

    // Late exit from the OLD worker must not tear down worker-2 or fire onExit
    workers[0].emit("exit", 0)
    expect(exits).toHaveLength(0)
    expect(daemon.isReady()).toBe(true)

    // Exit from the CURRENT worker fires onExit exactly once
    workers[1].emit("exit", 1)
    expect(exits).toHaveLength(1)
    expect(daemon.isReady()).toBe(false)

    await daemon.close()
    forkMock.mockReset()
  })

  it("stamps EIDOS_LITE_INHERITED_MODEL_DIR only for opted-in isolated Vite profiles, clearing external values otherwise", async () => {
    const envKeys = [
      "VITE_DEV_SERVER_URL",
      "EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS",
      "EIDOS_LITE_INHERITED_MODEL_DIR",
    ] as const
    const saved = Object.fromEntries(
      envKeys.map((key) => [key, process.env[key]])
    )
    const forkOptions: Array<{ env?: Record<string, string> }> = []
    forkMock.mockImplementation(
      (_modulePath: unknown, _args: unknown, options: unknown) => {
        forkOptions.push(options as { env?: Record<string, string> })
        const worker = Object.assign(new EventEmitter(), {
          postMessage: vi.fn((msg: { id?: number; method?: string }) => {
            if (msg.method === "initialize") {
              queueMicrotask(() => {
                worker.emit("message", {
                  jsonrpc: "2.0",
                  id: msg.id,
                  result: {
                    protocolVersion: "0.1",
                    serverInfo: { name: "pite-test", version: "0.1" },
                    capabilities: [],
                    models: ["mock/fork-env"],
                  },
                })
              })
            } else if (msg.method === "server/shutdown") {
              queueMicrotask(() => {
                worker.emit("message", {
                  jsonrpc: "2.0",
                  id: msg.id,
                  result: { ok: true },
                })
              })
            }
          }),
          kill: vi.fn(),
        })
        return worker
      }
    )
    const prod = join(homedir(), ".eidos", "agent")
    const profileHome = { ...home, source: "profile" as const }
    try {
      // Opted-in isolated Vite profile inherits the prod directory, and an
      // externally supplied same-named env is overridden.
      process.env.VITE_DEV_SERVER_URL = "http://localhost:5179"
      process.env.EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS = "1"
      process.env.EIDOS_LITE_INHERITED_MODEL_DIR = "/attacker/controlled"
      const optedIn = new PiteDaemon({ home: profileHome })
      await optedIn.ensureReady()
      await optedIn.close()
      expect(forkOptions.at(-1)?.env?.EIDOS_LITE_INHERITED_MODEL_DIR).toBe(prod)

      // Without opt-in the stamp is empty even if the external env is set.
      delete process.env.EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS
      const plain = new PiteDaemon({ home: profileHome })
      await plain.ensureReady()
      await plain.close()
      expect(forkOptions.at(-1)?.env?.EIDOS_LITE_INHERITED_MODEL_DIR).toBe("")

      // The env-sourced fixture home never inherits.
      process.env.EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS = "1"
      const envSourced = new PiteDaemon({ home })
      await envSourced.ensureReady()
      await envSourced.close()
      expect(forkOptions.at(-1)?.env?.EIDOS_LITE_INHERITED_MODEL_DIR).toBe("")
    } finally {
      for (const key of envKeys) {
        if (saved[key] === undefined) delete process.env[key]
        else process.env[key] = saved[key]
      }
      forkMock.mockReset()
    }
  })

  it("forwards host/space.readFileMeta and host/space.patchFileMeta to the attached SpaceHost", async () => {
    const readCalls: Array<{ spaceId: string; path: string }> = []
    const patchCalls: Array<{
      spaceId: string
      path: string
      patch: FileMetaPatch
    }> = []
    const meta: FileMetaValues = { rating: 3, stale: true }
    let serverRpc: JsonRpcConnection | null = null
    const daemon = new PiteDaemon({
      home,
      transportFactory: async () => {
        const [clientTransport, serverTransport] =
          InMemoryTransport.createPair()
        serverRpc = new JsonRpcConnection(serverTransport)
        serverRpc.onRequest("initialize", () => ({
          protocolVersion: "0.1",
          serverInfo: { name: "pite-test", version: "0.1" },
          capabilities: [],
          models: ["mock/meta"],
        }))
        return { transport: clientTransport }
      },
      hosts: {
        space: {
          async getInfo(spaceId) {
            return {
              spaceId,
              name: "Meta Space",
              readOnly: false,
              hasLocalHistory: true,
            }
          },
          listInventory: async () => ({
            space: "Meta Space",
            files: [],
            directories: [],
          }),
          grepText: async () => ({ hits: [], stopped: false }),
          readText: async () => ({
            content: "",
            revision: "1",
            truncated: false,
          }),
          readMedia: async () => {
            throw new Error("unused")
          },
          createText: async () => ({ saved: true }),
          saveText: async () => ({ saved: true, revision: "2" }),
          organize: async () => ({
            action: "mkdir",
            created: [],
            moves: [],
            trashed: [],
            remaining: [],
          }),
          queryEidos: async () => {
            throw new Error("unused")
          },
          mutateEidos: async () => {
            throw new Error("unused")
          },
          saveGeneratedImage: async () => ({ path: "assets/x.png" }),
          getChangeSet: async () => null,
          undoChangeSet: async () => null,
          readFileMeta: async (spaceId, path) => {
            readCalls.push({ spaceId, path })
            return { ...meta }
          },
          patchFileMeta: async (spaceId, path, patch) => {
            patchCalls.push({ spaceId, path, patch })
            if (patch.set) Object.assign(meta, patch.set)
            for (const key of patch.remove ?? []) delete meta[key]
            return { ...meta }
          },
        },
      },
    })
    await daemon.ensureReady()
    // serverRpc acts as the Pite server sending S -> C reverse requests.
    await expect(
      serverRpc!.request("host/space.readFileMeta", {
        spaceId: "sp-1",
        path: "notes/a.md",
      })
    ).resolves.toEqual({ rating: 3, stale: true })
    expect(readCalls).toEqual([{ spaceId: "sp-1", path: "notes/a.md" }])

    const patch: FileMetaPatch = { set: { rating: 5 }, remove: ["stale"] }
    await expect(
      serverRpc!.request("host/space.patchFileMeta", {
        spaceId: "sp-1",
        path: "notes/a.md",
        patch,
      })
    ).resolves.toEqual({ rating: 5 })
    expect(patchCalls).toEqual([{ spaceId: "sp-1", path: "notes/a.md", patch }])

    // Validation: missing spaceId/path/patch are rejected before delegating.
    await expect(
      serverRpc!.request("host/space.readFileMeta", { path: "a.md" })
    ).rejects.toThrow(/spaceId is required/)
    await expect(
      serverRpc!.request("host/space.readFileMeta", { spaceId: "sp-1" })
    ).rejects.toThrow(/path is required/)
    await expect(
      serverRpc!.request("host/space.patchFileMeta", {
        spaceId: "sp-1",
        path: "a.md",
      })
    ).rejects.toThrow(/patch is required/)
    expect(readCalls).toHaveLength(1)
    expect(patchCalls).toHaveLength(1)
    await daemon.close()
  })

  it("throws explicit unsupported errors when SpaceHost lacks file-meta methods", async () => {
    let serverRpc: JsonRpcConnection | null = null
    const daemon = new PiteDaemon({
      home,
      transportFactory: async () => {
        const [clientTransport, serverTransport] =
          InMemoryTransport.createPair()
        serverRpc = new JsonRpcConnection(serverTransport)
        serverRpc.onRequest("initialize", () => ({
          protocolVersion: "0.1",
          serverInfo: { name: "pite-test", version: "0.1" },
          capabilities: [],
          models: ["mock/meta"],
        }))
        return { transport: clientTransport }
      },
      hosts: {
        space: {
          async getInfo(spaceId) {
            return {
              spaceId,
              name: "No Meta",
              readOnly: false,
              hasLocalHistory: false,
            }
          },
          listInventory: async () => ({
            space: "No Meta",
            files: [],
            directories: [],
          }),
          grepText: async () => ({ hits: [], stopped: false }),
          readText: async () => ({
            content: "",
            revision: "1",
            truncated: false,
          }),
          readMedia: async () => {
            throw new Error("unused")
          },
          createText: async () => ({ saved: true }),
          saveText: async () => ({ saved: true, revision: "2" }),
          organize: async () => ({
            action: "mkdir",
            created: [],
            moves: [],
            trashed: [],
            remaining: [],
          }),
          queryEidos: async () => {
            throw new Error("unused")
          },
          mutateEidos: async () => {
            throw new Error("unused")
          },
          saveGeneratedImage: async () => ({ path: "assets/x.png" }),
          getChangeSet: async () => null,
          undoChangeSet: async () => null,
        },
      },
    })
    await daemon.ensureReady()
    await expect(
      serverRpc!.request("host/space.readFileMeta", {
        spaceId: "sp-1",
        path: "a.md",
      })
    ).rejects.toThrow(/readFileMeta unsupported/)
    await expect(
      serverRpc!.request("host/space.patchFileMeta", {
        spaceId: "sp-1",
        path: "a.md",
        patch: { set: { x: 1 } },
      })
    ).rejects.toThrow(/patchFileMeta unsupported/)
    await expect(
      serverRpc!.request("host/space.getFileMetaSchema", {
        spaceId: "sp-1",
      })
    ).rejects.toThrow(/getFileMetaSchema unsupported/)
    await daemon.close()
  })

  it("forwards host/space.getFileMetaSchema with only spaceId (ignores any path) to the attached SpaceHost", async () => {
    const schemaCalls: string[] = []
    const schema: XmetaSchema = {
      configured: true,
      fields: [
        {
          name: "Rating",
          key: "rating",
          type: "rating",
          writable: true,
          max: 5,
        },
      ],
    }
    let serverRpc: JsonRpcConnection | null = null
    const daemon = new PiteDaemon({
      home,
      transportFactory: async () => {
        const [clientTransport, serverTransport] =
          InMemoryTransport.createPair()
        serverRpc = new JsonRpcConnection(serverTransport)
        serverRpc.onRequest("initialize", () => ({
          protocolVersion: "0.1",
          serverInfo: { name: "pite-test", version: "0.1" },
          capabilities: [],
          models: ["mock/meta"],
        }))
        return { transport: clientTransport }
      },
      hosts: {
        space: {
          async getInfo(spaceId) {
            return {
              spaceId,
              name: "Meta Space",
              readOnly: false,
              hasLocalHistory: true,
            }
          },
          listInventory: async () => ({
            space: "Meta Space",
            files: [],
            directories: [],
          }),
          grepText: async () => ({ hits: [], stopped: false }),
          readText: async () => ({
            content: "",
            revision: "1",
            truncated: false,
          }),
          readMedia: async () => {
            throw new Error("unused")
          },
          createText: async () => ({ saved: true }),
          saveText: async () => ({ saved: true, revision: "2" }),
          organize: async () => ({
            action: "mkdir",
            created: [],
            moves: [],
            trashed: [],
            remaining: [],
          }),
          queryEidos: async () => {
            throw new Error("unused")
          },
          mutateEidos: async () => {
            throw new Error("unused")
          },
          saveGeneratedImage: async () => ({ path: "assets/x.png" }),
          getChangeSet: async () => null,
          undoChangeSet: async () => null,
          getFileMetaSchema: async (spaceId) => {
            schemaCalls.push(spaceId)
            return schema
          },
        },
      },
    })
    await daemon.ensureReady()
    await expect(
      serverRpc!.request("host/space.getFileMetaSchema", {
        spaceId: "sp-1",
        path: "notes/must-be-ignored.md",
      })
    ).resolves.toEqual(schema)
    expect(schemaCalls).toEqual(["sp-1"])
    await expect(
      serverRpc!.request("host/space.getFileMetaSchema", {})
    ).rejects.toThrow(/spaceId is required/)
    expect(schemaCalls).toEqual(["sp-1"])
    await daemon.close()
  })
})

describe("createLiteApprovalHost security guards", () => {
  beforeEach(() => {
    showMessageBox.mockReset()
  })

  const baseReq = (
    overrides: Partial<ApprovalRequest & { signal?: AbortSignal }> = {}
  ): ApprovalRequest & { signal?: AbortSignal } => ({
    requestId: "req-1",
    threadId: "t-1",
    track: "space",
    kind: {
      type: "space.access_escalation",
      spaceId: "s-1",
      targetMode: "full",
    },
    title: "Allow full access?",
    detail: "Detail text",
    ...overrides,
  })

  const mockWindow = (destroyed = false) =>
    ({
      isDestroyed: () => destroyed,
    }) as unknown as BrowserWindow

  it("default-denies when Pite is disabled, no window exists, window is destroyed, or signal is aborted", async () => {
    const disabledHost = createLiteApprovalHost({
      resolveWindow: () => mockWindow(false),
      isEnabled: async () => false,
      mainText: (m) => m,
    })
    expect(await disabledHost.requestApproval(baseReq())).toEqual({
      decision: "deny",
      note: "Pite is disabled",
    })

    const noWindowHost = createLiteApprovalHost({
      resolveWindow: () => undefined,
      isEnabled: async () => true,
      mainText: (m) => m,
    })
    expect(await noWindowHost.requestApproval(baseReq())).toEqual({
      decision: "deny",
      note: "No active window",
    })

    const destroyedHost = createLiteApprovalHost({
      resolveWindow: () => mockWindow(true),
      isEnabled: async () => true,
      mainText: (m) => m,
    })
    expect(await destroyedHost.requestApproval(baseReq())).toEqual({
      decision: "deny",
      note: "No active window",
    })

    const ac = new AbortController()
    ac.abort()
    const enabledHost = createLiteApprovalHost({
      resolveWindow: () => mockWindow(false),
      isEnabled: async () => true,
      mainText: (m) => m,
    })
    expect(
      await enabledHost.requestApproval(baseReq({ signal: ac.signal }))
    ).toEqual({
      decision: "deny",
      note: "aborted",
    })
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it("caps approval detail at 1600 chars and default-denies if disabled/destroyed/aborted during dialog or on error", async () => {
    let enabled = true
    let destroyed = false
    const host = createLiteApprovalHost({
      resolveWindow: () => ({ isDestroyed: () => destroyed }) as BrowserWindow,
      isEnabled: async () => enabled,
      mainText: (m) => m,
    })

    // 1600-char detail cap + allow_for_scope for escalation
    showMessageBox.mockResolvedValueOnce({ response: 1 })
    const longDetail = "x".repeat(3000)
    const allowed = await host.requestApproval(baseReq({ detail: longDetail }))
    expect(allowed).toEqual({ decision: "allow_for_scope" })
    expect(showMessageBox).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        detail: "x".repeat(1600),
        defaultId: 0,
        cancelId: 0,
      })
    )

    // Disabled mid-dialog -> deny even if user clicked Approve
    showMessageBox.mockImplementationOnce(async () => {
      enabled = false
      return { response: 1 }
    })
    expect(await host.requestApproval(baseReq())).toEqual({ decision: "deny" })
    enabled = true

    // Window destroyed mid-dialog -> deny
    showMessageBox.mockImplementationOnce(async () => {
      destroyed = true
      return { response: 1 }
    })
    expect(await host.requestApproval(baseReq())).toEqual({ decision: "deny" })
    destroyed = false

    // Aborted mid-dialog -> deny
    const ac = new AbortController()
    showMessageBox.mockImplementationOnce(async () => {
      ac.abort()
      return { response: 1 }
    })
    expect(await host.requestApproval(baseReq({ signal: ac.signal }))).toEqual({
      decision: "deny",
    })

    // Dialog throws -> default deny
    showMessageBox.mockRejectedValueOnce(new Error("dialog failed"))
    expect(await host.requestApproval(baseReq())).toEqual({ decision: "deny" })
  })
})
