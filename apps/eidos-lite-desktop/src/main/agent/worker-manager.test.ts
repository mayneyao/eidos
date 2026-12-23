import { EventEmitter } from "node:events"
import { join } from "node:path"
import type { WebContents } from "electron"
import { describe, expect, it, vi } from "vitest"
import { piteBlobPreviewUrl } from "../space/media-file-preview"
import type { PiteDaemon } from "./pite-daemon"
import { createWorkerManager, type AgentChannelPort } from "./worker-manager"

const fork = vi.hoisted(() => vi.fn())
vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getAppPath: () => "/app",
    getPath: () => "/profile",
  },
  utilityProcess: { fork },
}))

class FakeDaemon {
  requests: Array<{ method: string; params: unknown }> = []
  notificationListeners = new Map<string, Set<(params: unknown) => void>>()
  exitListeners = new Set<() => void>()
  request = vi.fn(async (method: string, params?: unknown) => {
    this.requests.push({ method, params })
    return { ok: true }
  })
  onNotification(method: string, handler: (params: unknown) => void) {
    let set = this.notificationListeners.get(method)
    if (!set) {
      set = new Set()
      this.notificationListeners.set(method, set)
    }
    set.add(handler)
    return () => {
      set.delete(handler)
    }
  }
  onExit(listener: () => void) {
    this.exitListeners.add(listener)
    return () => {
      this.exitListeners.delete(listener)
    }
  }
  emit(method: string, params: unknown) {
    for (const listener of [...(this.notificationListeners.get(method) ?? [])])
      listener(params)
  }
  emitExit() {
    for (const listener of [...this.exitListeners]) listener()
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function sender(id: number) {
  return Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => false,
    send: vi.fn(),
  })
}

function setup() {
  const daemon = new FakeDaemon()
  const manager = createWorkerManager(
    {
      home: "/local",
      plugins: "/local/plugins",
      legacyPlugins: null,
      source: "env",
    },
    daemon as unknown as PiteDaemon
  )
  function start(owner: ReturnType<typeof sender>, channel: number) {
    let port: AgentChannelPort | undefined
    manager.start(
      owner as unknown as WebContents,
      channel,
      "s",
      "/space",
      "/storage",
      false,
      (worker) => {
        port = worker
      }
    )
    return port!
  }
  return { daemon, manager, start }
}

describe("createWorkerManager multiplexing over one PiteDaemon", () => {
  it("muxes channels across windows onto one daemon and disposes only the owning window", async () => {
    const { daemon, manager, start } = setup()
    const a = sender(1)
    const b = sender(10)
    const first = start(a, 0)
    const side = start(a, 1)
    const other = start(b, 0)
    await flush()

    expect(fork).not.toHaveBeenCalled()
    expect(daemon.requests.map((r) => r.method)).toEqual([
      "lite/channel.start",
      "lite/channel.start",
      "lite/channel.start",
    ])
    const starts = daemon.requests.map(
      (r) => r.params as { channelKey: string; cwd: string; storage: string }
    )
    expect(new Set(starts.map((s) => s.channelKey)).size).toBe(3)
    expect(starts[0]).toMatchObject({
      cwd: "/space",
      storage: "/storage",
      home: "/local",
      agentDir: join("/local", "agent"),
    })

    manager.release(1)
    await flush()
    const disposed = daemon.requests
      .filter((r) => r.method === "lite/channel.dispose")
      .map((r) => (r.params as { channelKey: string }).channelKey)
    expect(disposed).toEqual([starts[0].channelKey, starts[1].channelKey])
    expect(a.listenerCount("destroyed")).toBe(0)
    expect(manager.agents.has("10:0")).toBe(true)

    manager.stopAll()
    await flush()
    expect(manager.agents.size).toBe(0)
    expect(
      daemon.requests.filter((r) => r.method === "lite/channel.dispose")
    ).toHaveLength(3)
    expect(first).toBeDefined()
    expect(side).toBeDefined()
    expect(other).toBeDefined()
  })

  it("preserves FIFO ordering between start and subsequent posts", async () => {
    const { daemon, start } = setup()
    const owner = sender(2)
    const worker = start(owner, 0)
    worker.postMessage({ type: "send", id: "m1", text: "hello" })
    await flush()
    expect(daemon.requests.map((r) => r.method)).toEqual([
      "lite/channel.start",
      "lite/channel.post",
    ])
  })

  it("enriches session-image notifications with blobUrl and forwards messages", async () => {
    const { daemon, start } = setup()
    const owner = sender(3)
    const worker = start(owner, 0)
    const messages: unknown[] = []
    worker.on("message", (msg) => messages.push(msg))
    await flush()
    const channelKey = (daemon.requests[0].params as { channelKey: string })
      .channelKey

    const blobId = "abcdef0123456789abcdef0123456789"
    daemon.emit("lite/channel.event", {
      channelKey,
      payload: {
        type: "session-image",
        sessionId: "s1",
        entryId: "e1",
        index: 0,
        blobId,
      },
    })
    expect(messages).toEqual([
      {
        type: "session-image",
        sessionId: "s1",
        entryId: "e1",
        index: 0,
        blobId,
        blobUrl: piteBlobPreviewUrl(blobId),
      },
    ])

    daemon.emit("lite/channel.message", {
      channelKey,
      payload: { type: "space-request", id: 1 },
    })
    expect(messages.at(-1)).toEqual({ type: "space-request", id: 1 })

    // Events for other channels are ignored.
    daemon.emit("lite/channel.event", {
      channelKey: "other",
      payload: { type: "delta", text: "nope" },
    })
    expect(messages).toHaveLength(2)
  })

  it("emits exit for every active channel when the shared daemon exits", async () => {
    const { daemon, manager, start } = setup()
    const a = sender(4)
    const w0 = start(a, 0)
    const w1 = start(a, 1)
    const exits: number[] = []
    w0.on("exit", () => exits.push(0))
    w1.on("exit", () => exits.push(1))
    await flush()

    daemon.emitExit()
    expect(exits.sort()).toEqual([0, 1])
    expect(a.send).toHaveBeenCalledWith(
      expect.anything(),
      "s",
      expect.objectContaining({ type: "error", message: "Pite process exited" })
    )
    expect(manager.agents.size).toBe(0)
  })

  it("ignores late exits after a channel has been restarted", async () => {
    const { manager, start } = setup()
    const a = sender(5)
    const first = start(a, 0)
    await flush()
    manager.release(5)
    expect(manager.agents.size).toBe(0)
    const next = start(a, 0)
    await flush()
    expect(manager.agents.size).toBe(1)
    first.emit("exit", 0)
    expect(a.send).not.toHaveBeenCalled()
    expect(manager.agents.size).toBe(1)

    a.emit("render-process-gone")
    await flush()
    expect(manager.agents.size).toBe(0)
    expect(a.listenerCount("destroyed")).toBe(0)
    expect(next).toBeDefined()
  })
})
