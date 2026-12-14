import type { AgentToolUI } from "@eidos.space/plugin-sdk"
export const skillLimit = 64 * 1024
export const builtins = ["plugin", "eidos", "skill-creator"]
export const builtinCommand = (name: string) => "lite:" + name
export const builtinCommands = builtins.map(builtinCommand)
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
