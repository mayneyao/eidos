import { describe, expect, it, vi } from "vitest"

import { PendingEditSaveRegistry } from "./pending-edit-saves"

describe("PendingEditSaveRegistry (#457)", () => {
  it("awaits a retained body-draft save and reports success", async () => {
    const registry = new PendingEditSaveRegistry()
    const save = vi.fn(async () => true)
    registry.update("body-editor", true, save)
    expect(registry.hasSaves).toBe(true)
    await expect(registry.flush()).resolves.toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("fails the flush when a save reports failure or throws", async () => {
    const registry = new PendingEditSaveRegistry()
    registry.update("refused", true, async () => false)
    registry.update("throwing", true, async () => {
      throw new Error("disk full")
    })
    const after = vi.fn(async () => true)
    registry.update("after", true, after)
    await expect(registry.flush()).resolves.toBe(false)
    expect(after).toHaveBeenCalledTimes(1)
  })

  it("never gates navigation for pending editors without a draft save", async () => {
    const registry = new PendingEditSaveRegistry()
    registry.update("grid-cell", true)
    registry.update("popover", true, null)
    expect(registry.hasSaves).toBe(false)
    await expect(registry.flush()).resolves.toBe(true)
  })

  it("drops the save when the editor becomes clean or unmounts", async () => {
    const registry = new PendingEditSaveRegistry()
    const save = vi.fn(async () => true)
    registry.update("body-editor", true, save)
    registry.update("body-editor", false)
    expect(registry.hasSaves).toBe(false)
    await registry.flush()
    expect(save).not.toHaveBeenCalled()

    registry.update("body-editor", true, save)
    registry.update("body-editor", false, save)
    await registry.flush()
    expect(save).not.toHaveBeenCalled()
  })

  it("replaces a stale save callback for the same editor", async () => {
    const registry = new PendingEditSaveRegistry()
    const stale = vi.fn(async () => false)
    const latest = vi.fn(async () => true)
    registry.update("body-editor", true, stale)
    registry.update("body-editor", true, latest)
    await expect(registry.flush()).resolves.toBe(true)
    expect(stale).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)
  })
})
