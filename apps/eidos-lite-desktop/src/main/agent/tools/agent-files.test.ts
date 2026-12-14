import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, it } from "vitest"
import { SpaceSession } from "../../space/space-session"
import { GraftClient } from "../../graft/graft-client"
import { GraftInProcessTransport } from "../../graft/graft-in-process-transport"
import {
  agentFiles,
  agentInventory,
  organizeAgentFiles,
  writeAgentFile,
  type AgentReads,
} from "./agent-files"

it("limits Pi discovery and reads to supported, visible files in this Space", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "lite-agent-"))
  const root = path.join(temp, "space")
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  let session: SpaceSession | undefined
  try {
    await fs.mkdir(root)
    for (const name of [
      "notes.md",
      "Projects.eidos",
      ".secret.txt",
      "binary.png",
      "ignore.md",
    ])
      await fs.writeFile(path.join(root, name), "fixture")
    await fs.writeFile(path.join(root, ".gitignore"), "ignore.md\n")
    const data = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
    await fs.writeFile(path.join(root, "gpt.webp"), Buffer.from(data, "base64"))
    session = await SpaceSession.create(root, path.join(temp, "state"), {
      graft,
      readOnly: true,
    })
    const id = session.canonical.id
    await expect(
      writeAgentFile(
        session,
        id,
        {
          type: "eidos-write",
          id: 2,
          path: "new.eidos",
          change: { action: "create_file", path: "new.eidos" },
        },
        new Map(),
        () => true
      )
    ).rejects.toThrow("Write unavailable")
    await expect(
      writeAgentFile(
        session,
        id,
        {
          type: "space-write",
          id: 1,
          path: "new.md",
          operation: "create",
          content: "x",
        },
        new Map(),
        () => true
      )
    ).rejects.toThrow()
    const result = await agentFiles(session, id, "")
    const grep = await agentInventory(session, id, new Map(), {
      pattern: "fixture",
      glob: "*.md",
      literal: true,
    })
    expect(grep).toMatchObject({ hits: [{ relativePath: "notes.md" }] })
    expect("paths" in result && result.paths.sort()).toEqual([
      "Projects.eidos",
      "binary.png",
      "gpt.webp",
      "notes.md",
    ])
    expect(await agentFiles(session, id, "", "notes.md")).toMatchObject({
      attachment: { content: "fixture" },
    })
    for (const name of ["../notes.md", ".secret.txt", "ignore.md"])
      await expect(agentFiles(session, id, "", name)).rejects.toThrow()
    await expect(agentFiles(session, "other", "")).rejects.toThrow()
    const visionRead = (name: string) =>
      agentFiles(session!, id, "", name, undefined, undefined, undefined, true)
    await expect(visionRead("gpt.webp")).resolves.toEqual({
      image: { type: "image", mimeType: "image/webp", data },
    })
    await expect(visionRead("binary.png")).rejects.toThrow("Invalid")
    await expect(visionRead("../gpt.webp")).rejects.toThrow()
    await expect(agentFiles(session, id, "", "gpt.webp")).rejects.toThrow()
  } finally {
    await session?.close()
    await graft.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
})

it("finds and organizes installers across pages within the current Downloads Space", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "lite-organize-"))
  const root = path.join(temp, "Downloads")
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  let session: SpaceSession | undefined
  try {
    await fs.mkdir(root)
    await fs.writeFile(path.join(root, ".gitignore"), "private.dmg\nSkip/\n")
    const names = [
      "Mole.DMG",
      "Mole (1).dmg",
      ...Array.from({ length: 60 }, (_, i) => i + ".dmg"),
    ]
    for (const name of [...names, ".hidden.dmg", "private.dmg", "x.dmg.zip"])
      await fs.writeFile(path.join(root, name), "fixture")
    await fs.mkdir(path.join(root, "Existing"))
    await fs.writeFile(path.join(root, "Existing", "Mole.DMG"), "keep")
    session = await SpaceSession.create(root, path.join(temp, "state"), {
      graft,
    })
    const id = session.canonical.id
    const listed = new Map<string, string>()
    const list = (offset = 0) =>
      agentFiles(
        session!,
        id,
        "*.dmg",
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        offset,
        listed
      )
    const move = (folder: string, paths = names.slice(0, 2), allowed = true) =>
      organizeAgentFiles(
        session!,
        id,
        { type: "space-organize", id: 1, paths, folder },
        listed,
        () => allowed
      )
    await expect(move("DMG")).rejects.toThrow("List")
    expect(await list()).toMatchObject({
      space: "Downloads",
      total: 63,
      nextOffset: 60,
    })
    expect(await list(60)).toMatchObject({ nextOffset: null })
    expect(listed.size).toBe(63)
    await expect(agentFiles(session, id, "", "Mole.DMG")).rejects.toThrow(
      "Metadata only"
    )
    for (const folder of ["../outside", ".hidden", "Skip", "Existing"])
      await expect(move(folder)).rejects.toThrow()
    await expect(move("DMG", undefined, false)).rejects.toThrow()
    await fs.writeFile(path.join(root, "1.dmg"), "changed")
    await expect(move("DMG", ["1.dmg"])).rejects.toThrow("List")
    expect((await move("Installers")).moves).toHaveLength(2)
    expect((await move("Installers", ["2.dmg"])).moves).toHaveLength(1)
    expect(await fs.readdir(path.join(root, "Installers"))).toEqual(
      expect.arrayContaining(["Mole.DMG", "Mole (1).dmg", "2.dmg"])
    )
    expect(
      await fs.readFile(path.join(root, "Existing", "Mole.DMG"), "utf8")
    ).toBe("keep")
    expect(await agentFiles(session, id, "Installers/")).toMatchObject({
      total: 3,
    })
    const bin = path.join(temp, "trash")
    await fs.mkdir(bin)
    const organize = async (
      action: "copy" | "mkdir" | "rename" | "trash",
      paths: string[],
      folder = ""
    ) => {
      await agentInventory(session!, id, listed)
      return organizeAgentFiles(
        session!,
        id,
        { type: "space-organize", id: 2, action, paths, folder },
        listed,
        () => true,
        (p) => fs.rename(p, path.join(bin, path.basename(p)))
      )
    }
    await organize("mkdir", [], "Backup")
    await organize("copy", ["Installers/Mole.DMG"], "Backup")
    await organize("rename", ["Backup/Mole.DMG"], "App.dmg")
    await organize("trash", ["Backup/App.dmg"])
    expect(await fs.readFile(path.join(bin, "App.dmg"), "utf8")).toBe("fixture")
    expect(await fs.readdir(path.join(root, "Backup"))).toEqual([])
    const selected = [
      "Installers/Mole.DMG",
      "Installers/Mole (1).dmg",
      "Installers/2.dmg",
    ]
    const current = new Map<string, string>()
    const trash = () =>
      organizeAgentFiles(
        session!,
        id,
        {
          type: "space-organize",
          id: 3,
          action: "trash",
          paths: selected,
          folder: "",
        },
        current,
        () => true,
        async (p) => {
          if (p.endsWith("(1).dmg")) throw Error("Trash unavailable")
          await fs.rename(p, path.join(bin, path.basename(p)))
        }
      )
    await expect(trash()).rejects.toThrow("List")
    await agentInventory(session, id, current)
    await expect(trash()).resolves.toMatchObject({
      trashed: selected.slice(0, 1),
      failedAt: selected[1],
      remaining: selected.slice(1),
    })
    expect(await fs.readdir(path.join(root, "Installers"))).toEqual(
      expect.arrayContaining(["Mole (1).dmg", "2.dmg"])
    )
    await organize("trash", selected.slice(1, 2))
    await organize("trash", selected.slice(2))
    expect(await fs.readdir(path.join(root, "Installers"))).toEqual([])
    expect((await fs.readdir(bin)).sort()).toEqual(
      ["App.dmg", ...selected.map((p) => path.basename(p))].sort()
    )
    expect(
      await fs.readFile(path.join(root, "Existing", "Mole.DMG"), "utf8")
    ).toBe("keep")
  } finally {
    await session?.close()
    await graft.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
})

it("guards agent writes against stale reads, drafts, traversal, clobber and read-only turns", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "lite-agent-write-"))
  const root = path.join(temp, "space")
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  await fs.mkdir(root)
  const session = await SpaceSession.create(root, path.join(temp, "state"), {
    graft,
  })
  try {
    const id = session.canonical.id
    const reads: AgentReads = new Map()
    const write = (name: string, allowed = true, before?: string) =>
      writeAgentFile(
        session,
        id,
        {
          type: "space-write",
          id: 1,
          path: name,
          operation: before ? "replace" : "create",
          before,
          content: before ? "updated" : "initial",
        },
        reads,
        () => allowed
      )
    await expect(write("new.md", false)).rejects.toThrow()
    for (const name of [
      "../escape.txt",
      ".git/config.md",
      "/tmp/out.md",
      "data.eidos",
      "folder/../notes.md",
    ])
      await expect(write(name)).rejects.toThrow()
    for (const ext of ["html", "css", "js", "ts"]) {
      const name = "dashboard." + ext
      await write(name)
      await agentFiles(session, id, "", name, reads)
      await write(name, true, "initial")
      expect(await fs.readFile(path.join(root, name), "utf8")).toBe("updated")
    }
    const large = "<!-- " + "x".repeat(130000) + " -->\n<h1>Title</h1>"
    await fs.writeFile(path.join(root, "dashboard.html"), large)
    const edited = large.replace("Title", "Updated")
    const { spaceTools } = await import("../../../runtime/agent/pi-space-tools")
    const tools = spaceTools(root, {
      full: () => false,
      writable: () => true,
      read: async (name) => {
        const data = await agentFiles(session, id, "", name, reads)
        if (!("attachment" in data)) throw Error("Missing text")
        return data.attachment.content
      },
      request: async (request) => {
        if (request.type !== "space-write")
          throw Error("Unexpected tool request")
        return (
          (await writeAgentFile(
            session,
            id,
            { ...request, id: 2 },
            reads,
            () => true
          )) ?? "Saved"
        )
      },
    })
    const edit = tools.find((tool) => tool.name === "edit")!
    await edit.execute(
      "html",
      {
        path: "dashboard.html",
        edits: [{ oldText: "<h1>Title</h1>", newText: "<h1>Updated</h1>" }],
      } as never,
      undefined,
      undefined,
      { cwd: root } as never
    )
    expect(await fs.readFile(path.join(root, "dashboard.html"), "utf8")).toBe(
      edited
    )
    expect(await fs.readdir(root)).not.toContain("backup")
    await expect(write("binary.exe")).rejects.toThrow("UNSUPPORTED_FILE")
    await expect(write("notes.md", false)).rejects.toThrow("PERMISSION_DENIED")
    await expect(
      writeAgentFile(
        session,
        id,
        {
          type: "space-write",
          id: 1,
          path: "dashboard.html",
          operation: "save",
          content: "new",
          before: "updated",
        },
        reads,
        () => true,
        () => true
      )
    ).rejects.toThrow("UNSAVED_DRAFT")
    await write("new.md")
    await expect(write("new.md")).rejects.toThrow("ALREADY_EXISTS")
    await expect(write("new.md", true, "initial")).rejects.toThrow()
    await agentFiles(session, id, "", "new.md", reads)
    await expect(write("new.md", false, "initial")).rejects.toThrow()
    const file = path.join(root, "new.md")
    await fs.writeFile(file, "initial with edits")
    await expect(write("new.md", true, "initial")).rejects.toThrow(
      "REVISION_CONFLICT"
    )
    await agentFiles(session, id, "", "new.md", reads)
    await write("new.md", true, "initial")
    expect(await fs.readFile(file, "utf8")).toBe("updated with edits")
    expect(reads.size).toBe(0)
  } finally {
    await session.close()
    await graft.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
})
