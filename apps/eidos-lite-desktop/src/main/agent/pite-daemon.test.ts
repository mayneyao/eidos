import { EventEmitter } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  InMemoryTransport,
  PiteAppServer,
  PiteEngine,
  type ApprovalRequest,
  type Thread,
} from "@eidos.space/pite"
import type { PluginError } from "@eidos.space/plugin-runtime/rpc"
import type { WebContents } from "electron"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { attachLiteChannels } from "../../runtime/agent/pite-worker"
import type { EidosHome } from "../eidos-home"
import { piteBlobPreviewUrl } from "../space/media-file-preview"
import { projectPiteNotificationToPiEvent } from "./pite-chat-bridge"
import {
  closeSharedPiteDaemon,
  getSharedPiteDaemon,
  PiteDaemon,
  stopSharedPiteDaemon,
} from "./pite-daemon"
import { pluginModels } from "./plugin-ai"
import { createWorkerManager, type AgentChannelPort } from "./worker-manager"

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getVersion: () => "0.45.0",
    getAppPath: () => "/app",
    getPath: () => "/tmp",
  },
  shell: {
    openExternal: vi.fn(),
  },
  utilityProcess: {
    fork: vi.fn(),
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
})
