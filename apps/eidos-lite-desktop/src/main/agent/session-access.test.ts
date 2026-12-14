import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, it } from "vitest"
import { SessionAccess } from "./session-access"

it("keeps session modes across restarts and only seeds fresh chats in the same writable Space", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lite-access-"))
  const open = async (space = "a") => {
    const store = new SessionAccess(path.join(dir, space + ".json"))
    await store.ready()
    return store
  }
  try {
    const first = await open()
    await first.remember("main", "write")
    await first.remember("main", "full")
    const restored = await open()
    expect(restored.resolve("new", true, false)).toBe("full")
    expect(restored.resolve("legacy", false, false)).toBe("read")
    expect(restored.resolve("main", false, true)).toBe("read")
    expect(restored.resolve("new", true, true)).toBe("read")
    expect((await open("b")).resolve("main", true, false)).toBeUndefined()
    await Promise.all([
      restored.remember("new", "full"),
      restored.remember("side", "read"),
    ])
    const next = await open()
    expect(next.resolve("main", false, false)).toBe("full")
    expect(next.resolve("new", false, false)).toBe("full")
    expect(next.resolve("fresh", true, false)).toBe("read")
    await next.remember("main", "write")
    const changed = await open()
    expect(changed.resolve("fresh", true, false)).toBe("write")
    expect(changed.resolve("main", false, false)).toBe("write")
    expect(changed.resolve("side", false, false)).toBe("read")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
