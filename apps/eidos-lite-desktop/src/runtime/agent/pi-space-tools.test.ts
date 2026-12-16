import { it, expect } from "vitest"
import { mkdtemp, rm, realpath } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { spaceTools } from "./pi-space-tools"

it("routes Pi filesystem tools through the host and only runs shell at the elevated Space root", async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "pi-tools-")))
  try {
    let full = false,
      writable = false
    let reads = 0
    let referenceReads = 0
    const page = {}
    const requests: unknown[] = []
    const tools = spaceTools(cwd, {
      full: () => full,
      writable: () => writable,
      window: () => page,
      read: async () => {
        reads++
        return "first\nsecond"
      },
      readSkillReference: async (path) => {
        if (path !== "skills/plugin/references/eidos-files.md") return
        referenceReads++
        return "bundled reference"
      },
      request: async (data) => {
        requests.push(data)
        if (data.type === "space-write") return "Saved"
        return JSON.stringify(
          data.grep
            ? { hits: [] }
            : { directories: ["sub"], files: ["sub/note.txt", "App.DMG"] }
        )
      },
    })
    async function run(name: string, input: Record<string, unknown>) {
      const tool = tools.find((t) => t.name === name)!
      return (
        await tool.execute("test", input as never, undefined, undefined, {
          cwd: "/",
        } as never)
      ).content
    }
    for (const path of [
      "../bad",
      "/tmp/outside",
      ".git/config",
      "sub/../bad",
      "~/.ssh",
    ])
      await expect(run("read", { path })).rejects.toThrow()
    expect(
      await run("read", {
        path: "skills/plugin/references/eidos-files.md",
      })
    ).toMatchObject([{ text: "bundled reference" }])
    expect(referenceReads).toBe(1)
    expect(reads).toBe(0)
    expect(await run("read", { path: "note.txt", offset: 2 })).toMatchObject([
      { text: "second" },
    ])
    await run("read", { path: "note.txt", offset: 2 })
    expect(reads).toBe(1)
    await run("read", { path: "note.txt", offset: 1 })
    expect(reads).toBe(2)
    expect(await run("ls", {})).toMatchObject([
      { text: expect.stringContaining("sub/") },
    ])
    expect(await run("ls", { path: "" })).toEqual(
      await run("ls", { path: "." })
    )
    await expect(run("ls", { path: "/tmp" })).rejects.toThrow()
    expect(await run("find", { pattern: "*.dmg" })).toMatchObject([
      { text: "Total matches: 1" },
      { text: "App.DMG" },
    ])
    expect(await run("find", { pattern: "*.txt", path: "sub" })).toMatchObject([
      { text: "Total matches: 1" },
      { text: "note.txt" },
    ])
    expect(await run("find", { pattern: "*.dmg", path: "sub" })).toMatchObject([
      { text: "Total matches: 0" },
      { text: expect.any(String) },
    ])
    await run("grep", { pattern: "hello", path: "sub" })
    expect(requests.at(-1)).toMatchObject({
      grep: { pattern: "hello", path: "sub" },
    })
    await expect(
      run("write", { path: "new.md", content: "text" })
    ).rejects.toThrow()
    writable = true
    await run("write", { path: "new.md", content: "text" })
    expect(requests.at(-1)).toMatchObject({
      operation: "create",
      path: "new.md",
    })
    await run("edit", {
      path: "new.md",
      edits: [{ oldText: "second", newText: "changed" }],
    })
    expect(requests.at(-1)).toMatchObject({
      operation: "save",
      before: "first\nsecond",
      content: "first\nchanged",
    })
    await expect(run("bash", { command: "pwd" })).rejects.toThrow("Full access")
    full = true
    for (const command of [
      "asar extract app.asar out",
      "sqlite3 people.eidos .schema",
      "python -c 'import sqlite3; sqlite3.connect(\"people.eidos\")'",
    ]) {
      await expect(run("bash", { command })).rejects.toThrow(
        "dedicated Eidos tools"
      )
    }
    if (process.platform !== "win32") {
      expect(await run("bash", { command: "pwd" })).toMatchObject([
        { text: expect.stringContaining(cwd) },
      ])
    }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
