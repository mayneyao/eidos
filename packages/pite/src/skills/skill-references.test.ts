import { describe, expect, it } from "vitest"
import {
  builtins,
  bundledSkillPath,
  expandBuiltinSkillPrompt,
  isBuiltinSkill,
  parseBuiltinSkillCommand,
  readBundledSkillFile,
} from "./skill-references"

describe("bundled skills", () => {
  it("ships bundled Space, plugin, and skill-creator skills", async () => {
    expect(builtins).toEqual(["plugin", "eidos", "skill-creator"])
    expect(isBuiltinSkill("eidos")).toBe(true)
    expect(bundledSkillPath("eidos")).toBe("skills/eidos/SKILL.md")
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
})
