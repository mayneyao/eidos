import { randomUUID } from "node:crypto"
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises"
import { isAbsolute, join, relative, sep } from "node:path"
import { watch, type FSWatcher } from "chokidar"
import type {
  ExtensionAction,
  ExtensionCapabilities,
  ExtensionInfo,
  ExtensionList,
} from "../protocol/schema"
import { managedPackage, parseSpec, stagePackage } from "./npm-installer"

export const extensionName = /^(?:[\w-]+\/)*[\w.-]+\.(?:js|ts|mjs|mts)$/
const CAPABILITIES_CACHE = "extension-capabilities.json"

function contains(parent: string, file: string): boolean {
  const rel = relative(parent, file)
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)
}

export async function saveExtensionCapabilities(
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
    if (extensionName.test(name)) {
      rows[name] = {
        tools: [...extension.tools.keys()],
        commands: [...extension.commands.keys()],
      }
    }
  }
  const temp = join(root, randomUUID() + ".tmp")
  try {
    await writeFile(temp, JSON.stringify(rows), { flag: "wx", mode: 0o600 })
    await rename(temp, join(root, CAPABILITIES_CACHE))
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

export async function readExtensionCapabilities(root: string) {
  const result = new Map<string, ExtensionCapabilities>()
  try {
    const file = join(root, CAPABILITIES_CACHE)
    const info = await lstat(file)
    if (!info.isFile() || info.nlink !== 1 || info.size > 1024 * 1024) {
      return result
    }
    const rows: unknown = JSON.parse(await readFile(file, "utf8"))
    if (rows && typeof rows === "object") {
      for (const [name, value] of Object.entries(rows)) {
        const v = value as { tools?: unknown; commands?: unknown } | null
        const isStringArray = (list: unknown): list is string[] =>
          Array.isArray(list) && list.every((item) => typeof item === "string")
        if (isStringArray(v?.tools) && isStringArray(v?.commands)) {
          result.set(name, { tools: v.tools, commands: v.commands })
        }
      }
    }
  } catch {
    // Missing/corrupt cache never blocks management
  }
  return result
}

export async function extensionSettings(agentDir: string) {
  const settings = join(agentDir, "settings.json")
  const info = await lstat(settings).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
    return undefined
  })
  if (!info) {
    return {
      config: {} as Record<string, unknown>,
      names: [] as string[],
      raw: undefined as string | undefined,
      developerMode: false,
    }
  }
  if (!info.isFile() || info.nlink !== 1) {
    throw new Error("Expected a regular agent/settings.json")
  }
  const raw = await readFile(settings, "utf8")
  const config: unknown = JSON.parse(raw)
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("Invalid agent/settings.json")
  }
  const record = config as Record<string, unknown>
  const names = "trustedExtensions" in record ? record.trustedExtensions : []
  if (
    !Array.isArray(names) ||
    !names.every((name): name is string => typeof name === "string")
  ) {
    throw new Error("Expected trustedExtensions to be an array of filenames")
  }
  return {
    config: record,
    names,
    raw,
    developerMode: record.developerMode === true,
  }
}

export async function extensionFile(root: string, name: string) {
  if (!extensionName.test(name)) {
    throw new Error(
      "Expected a local Pi extension filename under agent/extensions"
    )
  }
  const file = join(root, "extensions", name)
  const info = await lstat(file)
  if (!info.isFile() || info.nlink !== 1 || (await realpath(file)) !== file) {
    throw new Error("Expected a regular Pi extension file: " + name)
  }
  return file
}

export async function trustedExtensions(agentDir: string, cwd?: string) {
  const { names } = await extensionSettings(agentDir)
  if (!names.length) return []
  const root = await realpath(agentDir)
  if (cwd) {
    const resolvedCwd = await realpath(cwd).catch(() => undefined)
    if (
      resolvedCwd &&
      (contains(resolvedCwd, root) || contains(root, resolvedCwd))
    ) {
      return []
    }
  }
  const entries = new Set<string>()
  for (const name of names) entries.add(await extensionFile(root, name))
  return [...entries]
}

async function discover(directory: string): Promise<string[]> {
  const names: string[] = []
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (
      item.isDirectory() &&
      /^[\w-]+$/.test(item.name) &&
      item.name !== "node_modules"
    ) {
      const files = await readdir(join(directory, item.name)).catch(() => [])
      for (const file of files) {
        if (/^index\.(js|ts|mjs|mts)$/.test(file)) {
          names.push(item.name + "/" + file)
        }
      }
    } else if (extensionName.test(item.name)) {
      names.push(item.name)
    }
  }
  return names
}

export class ExtensionRegistry {
  private pending: Promise<void> = Promise.resolve()
  private watcher?: FSWatcher
  private timer?: ReturnType<typeof setTimeout>
  private closed = false

  constructor(
    private readonly agentDir: string,
    private readonly onReload: () => void = () => {},
    private readonly openFolder?: (dir: string) => Promise<string>,
    private readonly stage = stagePackage
  ) {}

  private async setWatching(enabled: boolean): Promise<void> {
    if (!enabled || this.closed) {
      clearTimeout(this.timer)
      const old = this.watcher
      this.watcher = undefined
      await old?.close()
      return
    }
    if (this.watcher) return
    const watcher = watch(join(this.agentDir, "extensions"), {
      ignoreInitial: true,
      followSymlinks: false,
      ignored: /(^|[\\/])(node_modules|\.git)([\\/]|$)/,
    })
    this.watcher = watcher
    watcher.on("all", (_, file) => {
      if (this.watcher !== watcher || !/\.(?:[cm]?[jt]sx?|json)$/i.test(file)) {
        return
      }
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.onReload(), 200)
    })
  }

  async close(): Promise<void> {
    this.closed = true
    await this.setWatching(false)
  }

  list(
    action?: ExtensionAction,
    confirm?: (name: string) => Promise<boolean>
  ): Promise<ExtensionList> {
    const task = this.pending.then(() => this.manage(action, confirm))
    this.pending = task.then(
      () => {},
      () => {}
    )
    return task
  }

  private async manage(
    action?: ExtensionAction,
    confirm?: (name: string) => Promise<boolean>
  ): Promise<ExtensionList> {
    const directory = join(this.agentDir, "extensions")
    await mkdir(directory, { recursive: true, mode: 0o700 })
    if (action?.type === "open-folder" && this.openFolder) {
      const error = await this.openFolder(directory)
      if (error) throw new Error(error)
    }
    const root = await realpath(this.agentDir)
    const settings = await extensionSettings(root)
    const { config, names, raw } = settings
    let developerMode = settings.developerMode
    let changed = false
    const trusted = new Set(names)
    const available = new Set([...(await discover(directory)), ...trusted])
    const packages = new Map<
      string,
      NonNullable<Awaited<ReturnType<typeof managedPackage>>>
    >()
    for (const name of available) {
      const info = await managedPackage(join(root, "extensions"), name).catch(
        () => undefined
      )
      if (info) packages.set(name, info)
    }
    let remove: string | undefined
    let added: string | undefined
    if (action?.type === "install" || action?.type === "update") {
      const old =
        action.type === "update" ? packages.get(action.name) : undefined
      if (action.type === "update" && !old) {
        throw new Error("Unknown npm package")
      }
      const spec = action.type === "install" ? action.spec : old!.name
      if (
        !old &&
        [...packages.values()].some(
          (item) => item.name === parseSpec(spec).name
        )
      ) {
        throw new Error("Package already installed")
      }
      const staged = await this.stage(root, spec)
      try {
        const enabled = action.type === "update" && trusted.has(action.name)
        if (!enabled || (await confirm?.(`${staged.name}@${staged.version}`))) {
          await staged.publish()
          added = staged.entry
          available.add(added)
          packages.set(added, staged)
          if (action.type === "update") remove = action.name
          if (enabled) trusted.add(added)
        }
      } finally {
        await staged.discard()
      }
    } else if (action?.type === "uninstall") {
      if (!packages.has(action.name)) throw new Error("Unknown npm package")
      remove = action.name
    } else if (action?.type === "toggle") {
      const { name, enabled } = action
      if (typeof enabled !== "boolean" || !available.has(name)) {
        throw new Error("Unknown extension")
      }
      if (enabled !== trusted.has(name)) {
        if (enabled) {
          await extensionFile(root, name)
          const info = packages.get(name)
          if (await confirm?.(info ? `${info.name}@${info.version}` : name)) {
            await extensionFile(root, name)
            trusted.add(name)
          }
        } else {
          trusted.delete(name)
        }
        changed = trusted.has(name) === enabled
      }
    } else if (action?.type === "developer") {
      developerMode = action.enabled
      changed = developerMode !== settings.developerMode
    }
    if (remove) changed = trusted.delete(remove)
    const cleanup = async (entry: string) => {
      await rm(join(root, "extensions", entry.split("/")[0]!), {
        recursive: true,
        force: true,
      })
      available.delete(entry)
    }
    if (changed) {
      const temp = join(root, randomUUID() + ".tmp")
      try {
        await writeFile(
          temp,
          JSON.stringify(
            {
              ...config,
              trustedExtensions: [...trusted],
              ...(action?.type === "developer" ? { developerMode } : {}),
            },
            null,
            2
          ) + "\n",
          { flag: "wx", mode: 0o600 }
        )
        if ((await extensionSettings(root)).raw !== raw) {
          throw new Error("Settings changed. Refresh and try again.")
        }
        await rename(temp, join(root, "settings.json"))
      } catch (error) {
        if (added) await cleanup(added)
        throw error
      } finally {
        await rm(temp, { force: true }).catch(() => {})
      }
    }
    await this.setWatching(developerMode)
    if (
      action?.type === "reload" ||
      (changed && (action?.type === "toggle" || remove))
    ) {
      this.onReload()
    }
    if (remove) await cleanup(remove)
    const items: ExtensionInfo[] = []
    const capabilities = await readExtensionCapabilities(root)
    for (const name of [...available].sort()) {
      const file = await extensionFile(root, name).catch(() => undefined)
      const info = packages.get(name)
      items.push({
        name,
        ...(info ? { npm: { name: info.name, version: info.version } } : {}),
        enabled: trusted.has(name),
        ...(file && trusted.has(name) && capabilities.has(name)
          ? { capabilities: capabilities.get(name) }
          : {}),
        unavailable: !file,
      })
    }
    return { directory, items, developerMode }
  }
}
