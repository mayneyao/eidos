import { EventEmitter } from "node:events"
import { join } from "node:path"
import type { WebContents } from "electron"
import { it, expect, vi } from "vitest"
import { createWorkerManager } from "./worker-manager"

const fork = vi.hoisted(() => vi.fn())
vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getAppPath: () => "/app",
    getPath: () => "/profile",
  },
  utilityProcess: { fork },
}))

it("releases only the owning window and ignores late exits after a restart", () => {
  const manager = createWorkerManager({
    home: "/local",
    plugins: "/local/plugins",
    legacyPlugins: null,
    source: "env",
  })
  const sender = (id: number) =>
    Object.assign(new EventEmitter(), {
      id,
      isDestroyed: () => false,
      send: vi.fn(),
    })
  function start(owner: ReturnType<typeof sender>, channel: number) {
    const worker = Object.assign(new EventEmitter(), {
      kill: vi.fn(),
      postMessage: vi.fn(),
    })
    fork.mockReturnValueOnce(worker)
    manager.start(
      owner as unknown as WebContents,
      channel,
      "s",
      "/space",
      "/storage",
      false,
      () => {}
    )
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        agentDir: join("/local", "agent"),
        storage: "/storage",
      })
    )
    return worker
  }
  const a = sender(1),
    b = sender(10)
  const first = start(a, 0),
    side = start(a, 1),
    other = start(b, 0)
  manager.release(1)
  expect(first.kill).toHaveBeenCalledOnce()
  expect(side.kill).toHaveBeenCalledOnce()
  expect(other.kill).not.toHaveBeenCalled()
  expect(a.listenerCount("destroyed")).toBe(0)
  manager.stopAll()
  expect(other.kill).toHaveBeenCalledOnce()
  expect(manager.agents.size).toBe(0)
  const next = start(a, 0)
  first.emit("exit", 0)
  expect(a.send).not.toHaveBeenCalled()
  expect(manager.agents.size).toBe(1)
  a.emit("render-process-gone")
  expect(next.kill).toHaveBeenCalledOnce()
  expect(a.listenerCount("destroyed")).toBe(0)
  expect(manager.agents.size).toBe(0)
})
