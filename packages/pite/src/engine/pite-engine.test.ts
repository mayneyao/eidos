import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { NodeSpaceHost } from "../hosts/defaults/node-space-host"
import { PiteEngine } from "./pite-engine"
import type { EngineEvent } from "./thread-runtime"

describe("PiteEngine hardening", () => {
  let rootDir: string
  let homeDir: string
  let rwSpaceDir: string
  let roSpaceDir: string

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "pite-engine-test-"))
    homeDir = join(rootDir, "home")
    rwSpaceDir = join(rootDir, "rw-space")
    roSpaceDir = join(rootDir, "ro-space")
    await mkdir(homeDir, { recursive: true })
    await mkdir(rwSpaceDir, { recursive: true })
    await mkdir(roSpaceDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it("clamps read-only Space permissions across create, bind, and re-hydration", async () => {
    const engine = new PiteEngine({ homeDir })
    engine.hosts.space = new NodeSpaceHost(engine.blobStore, [
      { spaceId: "sp-rw", rootPath: rwSpaceDir, name: "RW", readOnly: false },
      { spaceId: "sp-ro", rootPath: roSpaceDir, name: "RO", readOnly: true },
    ])

    // 1. Creating a thread on a read-only Space clamps write -> read
    const roThread = await engine.createThread({
      space: { spaceId: "sp-ro" },
      permissions: { space: "write" },
    })
    expect(roThread.space?.readOnly).toBe(true)
    expect(roThread.permissions.space).toBe("read")

    // 2. Rebinding a write-enabled thread to a read-only Space clamps write -> read
    const rwThread = await engine.createThread({
      space: { spaceId: "sp-rw" },
      permissions: { space: "write" },
    })
    expect(rwThread.permissions.space).toBe("write")

    const rebound = await engine.bindThread(rwThread.id, {
      space: { spaceId: "sp-ro" },
    })
    expect(rebound.space?.readOnly).toBe(true)
    expect(rebound.permissions.space).toBe("read")
    const storedPerms = await engine.permissionStore.resolve(rwThread.id, {
      spaceId: "sp-ro",
    })
    expect(storedPerms.space).toBe("read")

    // 3. Unbinding sets space access to none, and unbound threads reject non-none space access
    const unbound = await engine.bindThread(rwThread.id, { space: null })
    expect(unbound.space).toBeUndefined()
    expect(unbound.permissions.space).toBe("none")
    await expect(
      engine.setThreadPermissions(rwThread.id, { space: "write" })
    ).rejects.toThrow(/no bound Space/i)

    // 4. createThread with space: "full" enforces approval under fail-closed default
    await expect(
      engine.createThread({
        space: { spaceId: "sp-rw" },
        permissions: { space: "full" },
      })
    ).rejects.toThrow(/APPROVAL_DENIED/i)

    await engine.shutdown()
  })

  it("cleans up concurrent turn/interrupt and allows immediate follow-up or delete", async () => {
    const events: EngineEvent[] = []
    const engine = new PiteEngine({
      homeDir,
      customTurnExecutor: async (ctx) => {
        await new Promise<void>((resolve) => {
          if (ctx.signal.aborted) {
            resolve()
            return
          }
          ctx.signal.addEventListener("abort", () => resolve(), { once: true })
        })
        return {}
      },
    })
    engine.subscribe((e) => events.push(e))

    const thread = await engine.createThread({ title: "Interrupt test" })
    await engine.startTurn(thread.id, { text: "first turn" })

    // Concurrent turn on same thread is rejected
    await expect(
      engine.startTurn(thread.id, { text: "second concurrent" })
    ).rejects.toThrow(/busy/i)

    // Interrupt awaits full turn settlement
    await engine.interruptTurn(thread.id)

    const completed = events.find(
      (e): e is Extract<EngineEvent, { type: "turn/completed" }> =>
        e.type === "turn/completed" && e.threadId === thread.id
    )
    expect(completed?.turn.status).toBe("interrupted")

    // Thread is no longer busy and can immediately be deleted
    expect(await engine.deleteThread(thread.id)).toBe(true)
    await engine.shutdown()
  })

  it("interrupts active turns cleanly during shutdown", async () => {
    const events: EngineEvent[] = []
    const engine = new PiteEngine({
      homeDir,
      customTurnExecutor: async (ctx) => {
        await new Promise<void>((resolve) => {
          ctx.signal.addEventListener("abort", () => resolve(), { once: true })
        })
        return {}
      },
    })
    engine.subscribe((e) => events.push(e))

    const thread = await engine.createThread({ title: "Shutdown test" })
    await engine.startTurn(thread.id, { text: "long running" })
    expect(engine.status().busyThreads).toBe(1)

    await engine.shutdown()
    expect(engine.status().activeThreads).toBe(0)
    expect(engine.status().busyThreads).toBe(0)
    expect(
      events.some(
        (e) =>
          e.type === "turn/completed" &&
          e.threadId === thread.id &&
          e.turn.status === "interrupted"
      )
    ).toBe(true)
  })
})
