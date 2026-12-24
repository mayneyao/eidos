import {
  mkdtemp,
  rm,
  mkdir,
  readFile,
  writeFile,
  symlink,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { it, expect } from "vitest"
import { AgentSkills } from "./agent-skills"

it("keeps disabled Lite skills disabled and lists only Pite commands", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pite-skills-"))
  try {
    const file = join(dir, "prefs")
    await writeFile(
      file,
      JSON.stringify([{ name: "lite:plugin", enabled: false }])
    )
    const store = new AgentSkills(file, join(dir, "skills"), rm)
    expect((await store.list()).map((item) => item.name)).toEqual([
      "pite:plugin",
      "pite:eidos",
      "pite:skill-creator",
      "pite:xmeta",
    ])
    expect((await store.forTurn("/lite:plugin")).enabled).not.toContain(
      "pite:plugin"
    )
    await store.list({ type: "toggle", name: "pite:plugin", enabled: true })
    expect((await store.forTurn("/lite:plugin")).enabled).toContain(
      "pite:plugin"
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
const source =
  "---\nname: brief\ndescription: >-\n  Short summary\n---\nSummarize in three lines."
it("reads shared skills without editing them and prefers Eidos skills", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-home-"))
  try {
    const shared = join(dir, "shared")
    const root = join(dir, "agent", "skills")
    const store = new AgentSkills(
      join(dir, "agent", "skills.json"),
      root,
      rm,
      shared
    )
    await mkdir(join(shared, "brief"), { recursive: true })
    await writeFile(join(shared, "brief", "SKILL.md"), source)
    expect((await store.forTurn("/brief")).shared).toBe(true)
    await expect(
      store.list({ type: "remove", name: "brief", previous: source })
    ).rejects.toThrow("read-only")
    await store.list({ type: "toggle", name: "pite:plugin", enabled: false })
    await mkdir(join(root, "brief"), { recursive: true })
    await writeFile(
      join(root, "brief", "SKILL.md"),
      source.replace("three", "two")
    )
    expect((await store.forTurn("/brief")).body).toContain("two")
    expect((await store.list()).filter((i) => i.name === "brief")).toHaveLength(
      1
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
it("keeps normal prompts and Space skills available with a broken global library", async () => {
  const dir = await mkdtemp(join(tmpdir(), "broken-skills-"))
  try {
    await writeFile(join(dir, "global"), "not a directory")
    const store = new AgentSkills(join(dir, "prefs"), join(dir, "global"), rm)
    const space = { root: dir, id: "s", readOnly: true }
    const folder = join(dir, ".agents", "skills", "brief")
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, "SKILL.md"), source)
    expect((await store.forTurn("hello", space)).enabled).toContain(
      "pite:eidos"
    )
    expect((await store.forTurn("/brief", space)).body).toBeUndefined()
    expect(
      (await store.forTurn("/space:brief", space, "brief")).body
    ).toContain("three")
    expect((await store.list(undefined, space)).map((s) => s.name)).toContain(
      "space:brief"
    )
    await writeFile(join(dir, "prefs"), "{")
    expect(await store.forTurn("hello", space)).toEqual({ enabled: [] })
    await expect(store.list(undefined, space)).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
it("discovers and manages same-name skills independently in each Space", async () => {
  const dir = await mkdtemp(join(tmpdir(), "space-skills-"))
  try {
    const open = () =>
      new AgentSkills(join(dir, "prefs.json"), join(dir, "global"), (file) =>
        rm(file)
      )
    const store = open()
    const a = { root: join(dir, "a"), id: "a", readOnly: false }
    const b = { root: join(dir, "b"), id: "b", readOnly: false }
    await mkdir(a.root)
    const folder = join(b.root, ".agents", "skills", "brief")
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, "SKILL.md"), source.replace("three", "five"))
    await store.list({ type: "save", source })
    const local = source.replace("three", "two")
    await store.list({ type: "save", source: local, spaceId: "a" }, a)
    expect((await store.forTurn("/space:brief notes", a)).body).toContain("two")
    expect((await store.forTurn("/space:brief", b)).body).toContain("five")
    expect((await store.forTurn("/brief", a)).body).toContain("three")
    expect((await store.forTurn("/space:brief")).body).toBeUndefined()
    const toggle = {
      type: "toggle" as const,
      spaceId: "a",
      name: "space:brief",
      enabled: false,
    }
    await expect(store.list(toggle, b)).rejects.toThrow("Space changed")
    await store.list(toggle, a)
    expect((await open().forTurn("/space:brief", a)).body).toBeUndefined()
    expect((await open().forTurn("/space:brief", b)).body).toContain("five")
    expect((await open().forTurn("/brief", a)).body).toContain("three")
    const update = {
      type: "save" as const,
      original: "space:brief",
      spaceId: "a",
      previous: local,
      source,
    }
    await expect(store.list(update, { ...a, readOnly: true })).rejects.toThrow(
      "read-only"
    )
    await store.list(update, a)
    await expect(store.list(update, a)).rejects.toThrow("changed")
    await store.list(
      { type: "remove", name: "space:brief", spaceId: "a", previous: source },
      a
    )
    expect(
      (await store.list(undefined, a)).some((s) => s.name === "space:brief")
    ).toBe(false)
    expect(
      await readFile(join(dir, "global", "brief", "SKILL.md"), "utf8")
    ).toBe(source)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
it("does not follow links out of a Space", async () => {
  const root = await mkdtemp(join(tmpdir(), "linked-skills-"))
  try {
    const space = { root, id: "s", readOnly: false }
    const store = new AgentSkills(
      join(root, "prefs.json"),
      join(root, "global"),
      (file) => rm(file)
    )
    await store.list({ type: "save", source })
    await mkdir(join(root, ".agents"))
    await symlink(join(root, "global"), join(root, ".agents", "skills"), "dir")
    expect((await store.forTurn("/space:brief", space)).body).toBeUndefined()
    await expect(
      store.list({ type: "save", source, spaceId: "s" }, space)
    ).rejects.toThrow("real Space")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
it("persists skills and resolves only explicitly invoked, enabled instructions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-skills-"))
  try {
    const path = join(dir, "skills.json")
    const root = join(dir, ".agents", "skills")
    const open = () => new AgentSkills(path, root, (file) => rm(file))
    const store = open()
    await Promise.all([
      store.list({ type: "save", source }),
      store.list({ type: "toggle", name: "pite:plugin", enabled: false }),
    ])
    const restored = open()
    expect(await restored.forTurn("hello", undefined, "brief")).toEqual({
      enabled: ["pite:eidos", "pite:skill-creator", "pite:xmeta", "brief"],
    })
    expect((await restored.forTurn("/skill:brief notes")).body).toBe(
      "Summarize in three lines."
    )
    await expect(restored.list({ type: "save", source })).rejects.toThrow(
      "already exists"
    )
    for (const name of ["../unsafe", "pite:plugin", "pite:eidos", "a b", "A"]) {
      await expect(
        restored.list({ type: "save", source: source.replace("brief", name) })
      ).rejects.toThrow()
    }
    await expect(
      restored.list({ type: "remove", name: "pite:plugin" })
    ).rejects.toThrow()
    await restored.list({ type: "toggle", name: "brief", enabled: false })
    expect((await restored.forTurn("/brief")).body).toBeUndefined()
    await restored.list({
      type: "save",
      original: "brief",
      previous: source,
      source: source.replace("three", "two"),
    })
    expect((await restored.list()).at(-1)).toMatchObject({
      enabled: false,
      name: "brief",
      description: "Short summary",
    })
    const updated = source.replace("three", "two")
    expect(await readFile(join(root, "brief", "SKILL.md"), "utf8")).toBe(
      updated
    )
    expect(await readFile(path, "utf8")).not.toContain("Summarize")
    await expect(
      restored.list({ type: "remove", name: "brief", previous: source })
    ).rejects.toThrow("changed")
    await restored.list({ type: "remove", name: "brief", previous: updated })
    expect(await open().list()).toHaveLength(4)
    const target = join(dir, "external")
    await mkdir(target)
    await writeFile(join(target, "SKILL.md"), source.replace("brief", "eidos"))
    await symlink(target, join(root, "eidos"), "dir")
    expect(await restored.forTurn("/eidos")).toMatchObject({
      folder: "eidos",
      body: "Summarize in three lines.",
    })
    expect((await restored.forTurn("/pite:eidos")).body).toBeUndefined()
    await writeFile(
      path,
      JSON.stringify([
        { name: "eidos", description: "", enabled: false },
        {
          name: "global-eidos",
          folder: "eidos",
          description: "",
          enabled: true,
        },
      ])
    )
    expect((await restored.forTurn("/eidos")).enabled).not.toContain(
      "pite:eidos"
    )
    await restored.list({ type: "toggle", name: "pite:eidos", enabled: true })
    await restored.list({ type: "toggle", name: "eidos", enabled: false })
    expect((await restored.forTurn("/eidos")).body).toBeUndefined()
    expect((await restored.forTurn("/pite:eidos")).enabled).toContain(
      "pite:eidos"
    )
    expect(await readFile(join(target, "SKILL.md"), "utf8")).toBe(
      source.replace("brief", "eidos")
    )
    await expect(
      restored.list({ type: "remove", name: "eidos" })
    ).rejects.toThrow("read-only")
    await writeFile(join(target, "SKILL.md"), "invalid")
    expect((await restored.list()).at(-1)).toMatchObject({
      invalid: true,
      enabled: false,
    })
    await writeFile(
      path,
      JSON.stringify([
        { name: "brief", description: "summary", source, enabled: true },
      ])
    )
    expect((await open().forTurn("/brief")).body).toContain("Summarize")
    await open().list({ type: "save", original: "brief", source })
    expect((await open().forTurn("/brief")).folder).toBe("brief")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
