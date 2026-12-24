import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { dirname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import {
  builtinSkillFiles,
  canonicalSkill,
  isBuiltinSkill,
  skillLimit,
  type BuiltinSkill,
} from "../../shared/agent/agent-skills"

export function builtinSkillName(
  skill: string | undefined
): BuiltinSkill | undefined {
  if (!skill) return
  const canonical = canonicalSkill(skill)
  if (!canonical.startsWith("pite:")) return
  const name = canonical.slice("pite:".length)
  return isBuiltinSkill(name) ? name : undefined
}

export function bundledSkillDirectory(name: BuiltinSkill) {
  const local = dirname(
    fileURLToPath(new URL("./skills/" + name + "/SKILL.md", import.meta.url))
  )
  // xmeta has a single source in packages/pite/skills/xmeta and no legacy
  // Lite copy. Packaged builds emit it under skills/xmeta (see vite.config);
  // in the source tree, fall back to the shared Pite directory.
  if (name === "xmeta" && !existsSync(resolve(local, "SKILL.md"))) {
    return dirname(
      fileURLToPath(
        new URL(
          "../../../../../packages/pite/skills/xmeta/SKILL.md",
          import.meta.url
        )
      )
    )
  }
  return local
}

export function bundledSkillPath(name: BuiltinSkill, file = "SKILL.md") {
  return "skills/" + name + "/" + file
}

// Bundled references are public instructions shipped with the app, not Space
// data. Keep access scoped to the explicitly active built-in skill and its
// exact allowlist, while supporting paths relative to either the Space or the
// skill directory advertised in Pi's skill block.
export function resolveBundledSkillReference(
  activeSkill: string | undefined,
  requestedPath: string
) {
  const name = builtinSkillName(activeSkill)
  if (!name || !requestedPath) return
  for (const file of builtinSkillFiles[name] ?? []) {
    if (
      requestedPath === file ||
      requestedPath === bundledSkillPath(name, file)
    )
      return { name, file }
  }
}

export async function readBundledSkillFile(
  name: BuiltinSkill,
  file: string,
  signal?: AbortSignal
) {
  if (file !== "SKILL.md" && !(builtinSkillFiles[name] ?? []).includes(file))
    throw Error("Unavailable bundled skill file")
  if (
    file.includes("\0") ||
    file.includes("\\") ||
    file.startsWith("/") ||
    file.split("/").includes("..")
  )
    throw Error("Unavailable bundled skill file")
  const root = bundledSkillDirectory(name)
  const target = resolve(root, file)
  if (!target.startsWith(root + sep))
    throw Error("Unavailable bundled skill file")
  const content = await readFile(target, { encoding: "utf8", signal })
  if (Buffer.byteLength(content) > skillLimit)
    throw Error("Bundled skill file exceeds 64 KB")
  return content
}
