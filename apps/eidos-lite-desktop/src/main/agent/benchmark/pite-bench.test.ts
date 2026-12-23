import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cases, files, tasks } from "./cases"
import {
  createPiteBenchFixture,
  evaluateSpaceBenchCase,
  inspectPiteBenchSpace,
} from "./pite-bench"

describe("pite-bench (headless Phase B)", () => {
  let rootDir: string
  let homeDir: string
  let outDir: string

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "pite-bench-unit-"))
    homeDir = join(rootDir, "home")
    outDir = join(rootDir, "out")
    await mkdir(homeDir, { recursive: true })
    await mkdir(outDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it("builds and inspects the benchmark fixture on pure Node without Electron or runtime-worker.js", async () => {
    const { spaceDir } = await createPiteBenchFixture(homeDir)
    const state = await inspectPiteBenchSpace(spaceDir)

    for (const [name, content] of Object.entries(files)) {
      expect(state.files[name]).toBe(content)
    }
    expect(state.fields).toEqual(["Name", "备注", "负责人", "状态", "预算"])
    expect(state.rows).toEqual(
      tasks.map(([name, ...rest]) => [name, null, ...rest])
    )
    expect(new Set(state.ids).size).toBe(tasks.length)
  })

  it("evaluates a Space write benchmark case end-to-end via PiteEngine + NodeSpaceHost", async () => {
    const editCase = cases.find((c) => c.id === "files-edit")!
    const result = await evaluateSpaceBenchCase(editCase, {
      home: homeDir,
      dir: outDir,
      customTurnExecutor: async (ctx) => {
        const spaceId = ctx.thread.space!.spaceId
        const doc = await ctx.hosts.space!.readText(
          spaceId,
          "Inbox/评审 记录.md"
        )
        await ctx.hosts.space!.saveText(
          spaceId,
          "Inbox/评审 记录.md",
          doc.content.replace("木兰", "阿岚"),
          doc.revision
        )
        const item = {
          id: "msg-1",
          turnId: ctx.turn.id,
          type: "assistantMessage" as const,
          status: "done" as const,
          text: "Updated 负责人 to 阿岚.",
        }
        await ctx.persistItem(item)
        ctx.emit({ type: "item/completed", threadId: ctx.thread.id, item })
        return {}
      },
    })

    expect("pass" in result && result.pass).toBe(true)
    if ("stateOK" in result) {
      expect(result.stateOK).toBe(true)
    }
  })
})
