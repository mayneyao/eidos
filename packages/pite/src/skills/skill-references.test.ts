import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  builtins,
  builtinCommands,
  bundledSkillPath,
  canonicalSkill,
  expandBuiltinSkillPrompt,
  isBuiltinSkill,
  parseBuiltinSkillCommand,
  readBundledSkillFile,
} from "./skill-references"
import { SkillRegistry } from "./skill-registry"

describe("bundled skills", () => {
  it("ships bundled Space, plugin, skill-creator, and hexis skills", async () => {
    expect(builtins).toEqual(["plugin", "eidos", "skill-creator", "hexis"])
    expect(builtinCommands).toContain("pite:hexis")
    expect(isBuiltinSkill("eidos")).toBe(true)
    expect(isBuiltinSkill("hexis")).toBe(true)
    expect(bundledSkillPath("eidos")).toBe("skills/eidos/SKILL.md")
    expect(bundledSkillPath("hexis")).toBe("skills/hexis/SKILL.md")
    const body = await readBundledSkillFile("eidos", "SKILL.md")
    expect(body.length).toBeGreaterThan(0)

    expect(canonicalSkill("pite:hexis")).toBe("pite:hexis")
    expect(canonicalSkill("lite:hexis")).toBe("pite:hexis")
    expect(parseBuiltinSkillCommand("/pite:hexis check tags")).toEqual({
      name: "hexis",
      args: "check tags",
    })
    expect(parseBuiltinSkillCommand("/lite:hexis check tags")).toEqual({
      name: "hexis",
      args: "check tags",
    })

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

  it("discovers and expands /pite:hexis in headless Pite", async () => {
    expect(parseBuiltinSkillCommand("/pite:hexis inspect ./notes")).toEqual({
      name: "hexis",
      args: "inspect ./notes",
    })
    const hexisBody = await readBundledSkillFile("hexis", "SKILL.md")
    expect(hexisBody).toContain("name: hexis")
    expect(hexisBody).toContain("hexis")

    const expanded = await expandBuiltinSkillPrompt(
      "/pite:hexis inspect ./notes"
    )
    expect(expanded.activeSkill).toBe("pite:hexis")
    expect(expanded.prompt).toContain('<skill name="hexis"')
    expect(expanded.prompt).toContain("inspect ./notes")

    const dir = await mkdtemp(join(tmpdir(), "pite-hexis-"))
    try {
      const registry = new SkillRegistry(
        join(dir, "skills.json"),
        join(dir, "skills")
      )
      const listed = await registry.list()
      expect(listed).toContainEqual(
        expect.objectContaining({ name: "pite:hexis", enabled: true })
      )
      const turn = await registry.forTurn("/pite:hexis inspect ./notes")
      expect(turn.enabled).toContain("pite:hexis")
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
