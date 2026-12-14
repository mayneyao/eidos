import {
  lstat,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises"
import { randomUUID } from "node:crypto"
import type { ExtensionCapabilities } from "../../shared/agent/pi-extensions"
import { isAbsolute, join, relative, sep } from "node:path"

function contains(parent: string, file: string) {
  const path = relative(parent, file)
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep)
}

// Trust is granted to individual local entry points, never to package sources
// or a directory found while walking the current Space.
export const extensionName = /^(?:[\w-]+\/)*[\w.-]+\.(?:js|ts|mjs|mts)$/

// Registration can depend on config. Only record successful Full access loads.
// The manager never imports an extension to discover its capabilities.
const cache = "extension-capabilities.json"
export async function saveCapabilities(
  agentDir: string,
  loaded: readonly {
    resolvedPath: string
    tools: ReadonlyMap<string, unknown>
    commands: ReadonlyMap<string, unknown>
  }[]
) {
  const root = await realpath(agentDir)
  const rows: Record<string, ExtensionCapabilities> = {}
  for (const extension of loaded) {
    const name = relative(join(root, "extensions"), extension.resolvedPath)
      .split(sep)
      .join("/")
    if (extensionName.test(name))
      rows[name] = {
        tools: [...extension.tools.keys()],
        commands: [...extension.commands.keys()],
      }
  }
  const temp = join(root, randomUUID() + ".tmp")
  try {
    await writeFile(temp, JSON.stringify(rows), { flag: "wx", mode: 0o600 })
    await rename(temp, join(root, cache))
  } finally {
    await rm(temp, { force: true })
  }
}

export async function readCapabilities(root: string) {
  const result = new Map<string, ExtensionCapabilities>()
  try {
    const file = join(root, cache)
    const stat = await lstat(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
      return result
    const rows: unknown = JSON.parse(await readFile(file, "utf8"))
    if (rows && typeof rows === "object")
      for (const [name, value] of Object.entries(rows)) {
        const names = (list: unknown): list is string[] =>
          Array.isArray(list) && list.every((item) => typeof item === "string")
        if (names(value?.tools) && names(value?.commands))
          result.set(name, { tools: value.tools, commands: value.commands })
      }
  } catch {
    /* Missing or corrupt snapshots never block extension management. */
  }
  return result
}

export async function extensionSettings(agentDir: string) {
  const settings = join(agentDir, "settings.json")
  const info = await lstat(settings).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
  })
  if (!info)
    return {
      config: {},
      names: [] as string[],
      raw: undefined,
      developerMode: false,
    }
  if (!info.isFile() || info.nlink !== 1)
    throw Error("Expected a regular agent/settings.json")
  const raw = await readFile(settings, "utf8")
  const config: unknown = JSON.parse(raw)
  if (!config || typeof config !== "object" || Array.isArray(config))
    throw Error("Invalid agent/settings.json")
  const names = "trustedExtensions" in config ? config.trustedExtensions : []
  if (
    !Array.isArray(names) ||
    !names.every((name): name is string => typeof name === "string")
  )
    throw Error("Expected trustedExtensions to be an array of filenames")
  return {
    config,
    names,
    raw,
    developerMode: "developerMode" in config && config.developerMode === true,
  }
}

export async function extensionFile(root: string, name: string) {
  if (!extensionName.test(name))
    throw Error("Expected a local Pi extension filename under agent/extensions")
  const file = join(root, "extensions", name)
  const stat = await lstat(file)
  if (!stat.isFile() || stat.nlink !== 1 || (await realpath(file)) !== file)
    throw Error("Expected a regular Pi extension file: " + name)
  return file
}

export async function trustedExtensions(agentDir: string, space: string) {
  const { names } = await extensionSettings(agentDir)
  if (!names.length) return []
  const root = await realpath(agentDir)
  const cwd = await realpath(space)
  if (contains(cwd, root) || contains(root, cwd)) return []
  const entries = new Set<string>()
  for (const name of names) entries.add(await extensionFile(root, name))
  return [...entries]
}
