import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { dirname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import builtinSkillFilesData from "./builtin-skill-files.json"

export const SKILL_LIMIT_BYTES = 64 * 1024
export type BuiltinSkill = keyof typeof builtinSkillFilesData
export const builtinSkillFiles: Readonly<Record<string, readonly string[]>> =
  builtinSkillFilesData
export const builtins: string[] = Object.keys(builtinSkillFiles)
export const builtinCommand = (name: string) => "pite:" + name
export const builtinCommands = builtins.map(builtinCommand)

export const skillCommand =
  /^\/(?:skill:)?((?:(?:pite|lite|space|project|plugin:[a-z0-9.-]+):)?[a-z0-9]+(?:-[a-z0-9]+)*)(?:\s+|$)/

export function isBuiltinSkill(name: string): name is BuiltinSkill {
  return Object.prototype.hasOwnProperty.call(builtinSkillFiles, name)
}

export function canonicalSkill(name: string): string {
  const legacy = name.startsWith("lite:") ? name.slice(5) : undefined
  const legacyName = legacy === "xmeta" ? "hexis" : legacy
  const canonical =
    legacyName && isBuiltinSkill(legacyName) ? builtinCommand(legacyName) : name
  // The file-metadata skill was renamed from xmeta to hexis. Older session
  // blocks and preferences may still carry the previous command.
  return canonical === "pite:xmeta" ? "pite:hexis" : canonical
}

export function canonicalPrompt(text: string): string {
  return text.replace(/^\/(skill:)?lite:(?=\S)/, "/$1pite:")
}

export function pluginSkillActive(text: string, current?: string): boolean {
  return (
    !/^\/chat(?:\s|$)/.test(text) &&
    canonicalSkill(skillCommand.exec(text)?.[1] ?? current ?? "") ===
      "pite:plugin"
  )
}

export function builtinSkillName(
  skill: string | undefined
): BuiltinSkill | undefined {
  if (!skill) return undefined
  const canonical = canonicalSkill(skill)
  if (!canonical.startsWith("pite:")) return undefined
  const name = canonical.slice("pite:".length)
  return isBuiltinSkill(name) ? name : undefined
}

export function parseBuiltinSkillCommand(
  text: string
): { name: BuiltinSkill; args: string } | undefined {
  const match = skillCommand.exec(text)
  if (!match) return undefined
  const canonical = canonicalSkill(match[1]!)
  if (!canonical.startsWith("pite:")) return undefined
  const name = canonical.slice("pite:".length)
  if (!isBuiltinSkill(name)) return undefined
  return {
    name,
    args: text.slice(match[0].length).trim(),
  }
}

function stripFrontmatter(source: string): string {
  const normalized = source.replace(/\r\n?/g, "\n")
  const match = /^---[ \t]*\n[\s\S]*?\n---[ \t]*\n/.exec(normalized)
  return (match ? normalized.slice(match[0].length) : normalized).trim()
}

export async function expandBuiltinSkillPrompt(
  text: string,
  signal?: AbortSignal
): Promise<{ prompt: string; activeSkill?: string }> {
  const parsed = parseBuiltinSkillCommand(text)
  if (!parsed) return { prompt: text }
  const body = stripFrontmatter(
    await readBundledSkillFile(parsed.name, "SKILL.md", signal)
  )
  const location = bundledSkillPath(parsed.name)
  const block = `<skill name="${parsed.name}" location="${location}">\nReferences are relative to skills/${parsed.name}.\n\n${body}\n</skill>`
  return {
    prompt: parsed.args ? `${block}\n\n${parsed.args}` : block,
    activeSkill: builtinCommand(parsed.name),
  }
}

function resolveSkillsRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(here, "pite-skills"),
    resolve(here, "skills"),
    resolve(here, "../skills"),
    resolve(here, "../../skills"),
    resolve(here, "../../../skills"),
  ]
  for (const dir of candidates) {
    if (builtins.every((name) => existsSync(join(dir, name, "SKILL.md")))) {
      return dir
    }
  }
  return candidates[0]!
}

export function bundledSkillDirectory(name: BuiltinSkill): string {
  return join(resolveSkillsRoot(), name)
}

export function bundledSkillPath(
  name: BuiltinSkill,
  file = "SKILL.md"
): string {
  return `skills/${name}/${file}`
}

export function resolveBundledSkillReference(
  activeSkill: string | undefined,
  requestedPath: string
): { name: BuiltinSkill; file: string } | undefined {
  const name = builtinSkillName(activeSkill)
  if (!name || !requestedPath) return undefined
  for (const file of builtinSkillFiles[name] ?? []) {
    if (
      requestedPath === file ||
      requestedPath === bundledSkillPath(name, file)
    ) {
      return { name, file }
    }
  }
  return undefined
}

export async function readBundledSkillFile(
  name: BuiltinSkill,
  file: string,
  signal?: AbortSignal
): Promise<string> {
  if (file !== "SKILL.md" && !(builtinSkillFiles[name] ?? []).includes(file)) {
    throw new Error("Unavailable bundled skill file")
  }
  if (
    file.includes("\0") ||
    file.includes("\\") ||
    file.startsWith("/") ||
    file.split("/").includes("..")
  ) {
    throw new Error("Unavailable bundled skill file")
  }
  const root = bundledSkillDirectory(name)
  const target = resolve(root, file)
  if (!target.startsWith(root + sep)) {
    throw new Error("Unavailable bundled skill file")
  }
  const content = await readFile(target, { encoding: "utf8", signal })
  if (Buffer.byteLength(content) > SKILL_LIMIT_BYTES) {
    throw new Error("Bundled skill file exceeds 64 KB")
  }
  return content
}
