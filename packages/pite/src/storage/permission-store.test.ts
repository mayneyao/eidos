import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { PermissionStore } from "./permission-store"

describe("PermissionStore", () => {
  let homeDir: string

  beforeEach(async () => {
    homeDir = await mkdtemp(join(tmpdir(), "pite-perm-test-"))
  })

  afterEach(async () => {
    await rm(homeDir, { recursive: true, force: true })
  })

  it("resolves Space permissions and defaults", async () => {
    const store = new PermissionStore(homeDir)

    const spaceOnly = await store.resolve("t-space", { spaceId: "s1" })
    expect(spaceOnly).toEqual({
      space: "read",
      approvalPolicy: "on-request",
    })

    const unbound = await store.resolve("t-none", {})
    expect(unbound).toEqual({
      space: "none",
      approvalPolicy: "on-request",
    })
  })

  it("clamps readOnly bindings and persists per-thread overrides", async () => {
    const store = new PermissionStore(homeDir)
    await store.setThreadPermissions(
      "t-1",
      { space: "write", approvalPolicy: "auto-workspace" },
      { spaceId: "s1" }
    )

    const reloaded = new PermissionStore(homeDir)
    const normal = await reloaded.resolve("t-1", {
      spaceId: "s1",
    })
    expect(normal).toEqual({
      space: "write",
      approvalPolicy: "auto-workspace",
    })

    const clamped = await reloaded.resolve("t-1", {
      spaceId: "s1",
      spaceReadOnly: true,
    })
    expect(clamped).toEqual({
      space: "read",
      approvalPolicy: "auto-workspace",
    })

    // New thread inherits Space scope defaults
    const inherited = await reloaded.resolve("t-2", {
      spaceId: "s1",
    })
    expect(inherited.space).toBe("write")
  })
})
