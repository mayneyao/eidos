import type { AgentToolUI } from "@eidos.space/plugin-sdk"
import builtinSkillFilesData from "./builtin-skill-files.json"

export const skillLimit = 64 * 1024
export type BuiltinSkill = keyof typeof builtinSkillFilesData
export const builtinSkillFiles: Readonly<Record<string, readonly string[]>> =
  builtinSkillFilesData
export const builtins: string[] = Object.keys(builtinSkillFiles)
export const builtinCommand = (name: string) => "pite:" + name
export const builtinCommands = builtins.map(builtinCommand)
export function isBuiltinSkill(name: string): name is BuiltinSkill {
  return Object.prototype.hasOwnProperty.call(builtinSkillFiles, name)
}
// Read older session blocks and preferences without rewriting the user's files.
export function canonicalSkill(name: string) {
  const legacy = name.startsWith("lite:") ? name.slice(5) : undefined
  const legacyName = legacy === "xmeta" ? "hexis" : legacy
  const canonical =
    legacyName && isBuiltinSkill(legacyName) ? builtinCommand(legacyName) : name
  // The file-metadata skill was renamed from xmeta to hexis. Older session
  // blocks and preferences may still carry the previous command.
  return canonical === "pite:xmeta" ? "pite:hexis" : canonical
}
export function canonicalPrompt(text: string) {
  return text.replace(/^\/(skill:)?lite:(?=\S)/, "/$1pite:")
}
export type SkillInfo = {
  plugin?: string
  spaceId?: string
  name: string
  description: string
  enabled: boolean
  source?: string
  folder?: string
  linked?: boolean
  shared?: boolean
  invalid?: boolean
}
export type SkillChange = { spaceId?: string } & (
  | { type: "save"; source: string; original?: string; previous?: string }
  | { type: "toggle"; name: string; enabled: boolean }
  | { type: "remove"; name: string; previous?: string }
)

export interface PluginTool {
  databaseHandler?: boolean
  ui?: AgentToolUI
  name: string
  plugin: string
  hash: string
  id: string
  description: string
  extensions?: string[]
}
export interface TurnSkills {
  contextData?: string
  pluginTools?: PluginTool[]
  shared?: boolean
  delegated?: boolean
  enabled: string[]
  body?: string
  folder?: string
}
