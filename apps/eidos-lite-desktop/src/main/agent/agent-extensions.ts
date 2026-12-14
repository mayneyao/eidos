import { randomUUID } from "node:crypto"
import { watch, type FSWatcher } from "chokidar"
import {
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises"
import { join } from "node:path"
import { managedPackage, parseSpec, stagePackage } from "./pi-npm"
import type {
  ExtensionAction,
  ExtensionInfo,
  ExtensionList,
} from "../../shared/agent/pi-extensions"
import {
  extensionFile,
  extensionName,
  extensionSettings,
  readCapabilities,
} from "../../runtime/agent/pi-extensions"

// Inspect entry points without importing the user's code in the main process.
async function discover(directory: string) {
  const names: string[] = []
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (
      item.isDirectory() &&
      /^[\w-]+$/.test(item.name) &&
      item.name !== "node_modules"
    ) {
      const files = await readdir(join(directory, item.name)).catch(() => [])
      for (const file of files)
        if (/^index\.(js|ts|mjs|mts)$/.test(file))
          names.push(item.name + "/" + file)
    } else if (extensionName.test(item.name)) names.push(item.name)
  }
  return names
}

export class AgentExtensions {
  private pending = Promise.resolve()
  private watcher?: FSWatcher
  private finishStartup?: () => void
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  private suspended = false
  async setEnabled(enabled: boolean) {
    this.suspended = !enabled
    if (!enabled) await this.setWatching(false)
  }
  constructor(
    private agentDir: string,
    private openFolder: (dir: string) => Promise<string>,
    private reload: () => void = () => {},
    private stage = stagePackage
  ) {}
  private async setWatching(enabled: boolean) {
    if (!enabled || this.closed || this.suspended) {
      clearTimeout(this.timer)
      const old = this.watcher
      this.watcher = undefined
      this.finishStartup?.()
      this.finishStartup = undefined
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
      if (this.watcher !== watcher || !/\.(?:[cm]?[jt]sx?|json)$/i.test(file))
        return
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.reload(), 200)
    })
    watcher.on("error", (error) =>
      console.warn("Pi extension watch failed", error)
    )
    await new Promise<void>((resolve, reject) => {
      this.finishStartup = resolve
      watcher.once("error", reject)
      watcher.once("ready", () => {
        if (this.watcher === watcher) this.finishStartup = undefined
        watcher.off("error", reject)
        resolve()
      })
    })
  }
  async start() {
    const settings = await extensionSettings(this.agentDir)
    if (settings.developerMode) await this.list()
  }
  async close() {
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
  ) {
    const directory = join(this.agentDir, "extensions")
    await mkdir(directory, { recursive: true, mode: 0o700 })
    if (
      !(await lstat(directory)).isDirectory() ||
      !(await lstat(this.agentDir)).isDirectory()
    )
      throw Error("Expected a local extension directory")
    if (action?.type === "open-folder") {
      const error = await this.openFolder(directory)
      if (error) throw Error(error)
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
      if (action.type === "update" && !old) throw Error("Unknown npm package")
      const spec = action.type === "install" ? action.spec : old!.name
      if (
        !old &&
        [...packages.values()].some(
          (item) => item.name === parseSpec(spec).name
        )
      )
        throw Error("Package already installed")
      const staged = await this.stage(root, spec)
      try {
        const enabled = action.type === "update" && trusted.has(action.name)
        if (!enabled || (await confirm?.(staged.name + "@" + staged.version))) {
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
      if (!packages.has(action.name)) throw Error("Unknown npm package")
      remove = action.name
    } else if (action?.type === "toggle") {
      const { name, enabled } = action
      if (typeof enabled !== "boolean" || !available.has(name))
        throw Error("Unknown extension")
      if (enabled !== trusted.has(name)) {
        if (enabled) {
          await extensionFile(root, name)
          const info = packages.get(name)
          if (await confirm?.(info ? info.name + "@" + info.version : name)) {
            await extensionFile(root, name)
            trusted.add(name)
          }
        } else trusted.delete(name)
        changed = trusted.has(name) === enabled
      }
    } else if (action?.type === "developer") {
      if (typeof action.enabled !== "boolean")
        throw Error("Invalid developer mode")
      developerMode = action.enabled
      changed = developerMode !== settings.developerMode
    }
    if (remove) changed = trusted.delete(remove)
    const cleanup = async (entry: string) => {
      await rm(join(root, "extensions", entry.split("/")[0]), {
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
        if ((await extensionSettings(root)).raw !== raw)
          throw Error("Settings changed. Refresh and try again.")
        await rename(temp, join(root, "settings.json"))
      } catch (error) {
        if (added) await cleanup(added)
        throw error
      } finally {
        await rm(temp, { force: true })
      }
    }
    await this.setWatching(developerMode)
    if (
      action?.type === "reload" ||
      (changed && (action?.type === "toggle" || remove))
    )
      this.reload()
    if (remove) await cleanup(remove)
    const items: ExtensionInfo[] = []
    const capabilities = await readCapabilities(root)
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
