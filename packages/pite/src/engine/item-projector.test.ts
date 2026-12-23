import { describe, expect, it } from "vitest"
import { createToolItem, finalizeToolItem } from "./item-projector"

describe("tool item projection", () => {
  it("projects Space tool calls and finalizes changed paths", () => {
    const item = createToolItem("turn-1", "call-1", "space_write", {
      path: "notes/plan.md",
      action: "write",
    })
    expect(item).toMatchObject({
      type: "spaceToolCall",
      tool: "space_write",
      filePath: "notes/plan.md",
      status: "running",
    })
    const completed = finalizeToolItem(
      item,
      false,
      { changeId: "chg-1", changedPaths: ["notes/plan.md"] },
      undefined
    )
    expect(completed).toMatchObject({
      type: "spaceToolCall",
      changeId: "chg-1",
      changedPaths: ["notes/plan.md"],
      status: "done",
    })
  })
})
