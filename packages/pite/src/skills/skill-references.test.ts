import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  builtins,
  builtinCommands,
  bundledSkillPath,
  expandBuiltinSkillPrompt,
  isBuiltinSkill,
  parseBuiltinSkillCommand,
  readBundledSkillFile,
} from "./skill-references"
import { SkillRegistry } from "./skill-registry"

describe("bundled skills", () => {
  it("ships bundled Space, plugin, skill-creator, and xmeta skills", async () => {
    expect(builtins).toEqual(["plugin", "eidos", "skill-creator", "xmeta"])
    expect(builtinCommands).toContain("pite:xmeta")
    expect(isBuiltinSkill("eidos")).toBe(true)
    expect(isBuiltinSkill("xmeta")).toBe(true)
    expect(bundledSkillPath("eidos")).toBe("skills/eidos/SKILL.md")
    expect(bundledSkillPath("xmeta")).toBe("skills/xmeta/SKILL.md")
    const body = await readBundledSkillFile("eidos", "SKILL.md")
    expect(body.length).toBeGreaterThan(0)

    expect(parseBuiltinSkillCommand("/pite:eidos inspect tables")).toEqual({
      name: "eidos",
      args: "inspect tables",
    })
    const expanded = await expandBuiltinSkillPrompt(
      "/lite:eidos inspect tables"
    )
    expect(expanded.activeSkill).toBe("pite:eidos")
    expect(expanded.prompt).toContain('<skill name="eidos"')
    expect(expanded.prompt).toContain("inspect tables")
  })

  it("discovers and expands /pite:xmeta in headless Pite", async () => {
    expect(parseBuiltinSkillCommand("/pite:xmeta inspect ./notes")).toEqual({
      name: "xmeta",
      args: "inspect ./notes",
    })
    const xmetaBody = await readBundledSkillFile("xmeta", "SKILL.md")
    expect(xmetaBody).toContain("name: xmeta")
    expect(xmetaBody).toContain("xmeta")

    const expanded = await expandBuiltinSkillPrompt(
      "/pite:xmeta inspect ./notes"
    )
    expect(expanded.activeSkill).toBe("pite:xmeta")
    expect(expanded.prompt).toContain('<skill name="xmeta"')
    expect(expanded.prompt).toContain("inspect ./notes")

    const dir = await mkdtemp(join(tmpdir(), "pite-xmeta-"))
    try {
      const registry = new SkillRegistry(
        join(dir, "skills.json"),
        join(dir, "skills")
      )
      const listed = await registry.list()
      expect(listed).toContainEqual(
        expect.objectContaining({ name: "pite:xmeta", enabled: true })
      )
      const turn = await registry.forTurn("/pite:xmeta inspect ./notes")
      expect(turn.enabled).toContain("pite:xmeta")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }

    const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
    const pkg = JSON.parse(
      await readFile(join(pkgRoot, "package.json"), "utf8")
    ) as { files?: string[] }
    expect(pkg.files).toContain("skills")
  })
})
