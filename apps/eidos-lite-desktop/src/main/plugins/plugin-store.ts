import type { AgentDatabaseGrant } from "@eidos.space/plugin-sdk"
import {
  pluginLanguageData,
  localizePluginManifest,
} from "@eidos.space/plugin-runtime/i18n"
import fs from "node:fs/promises"
import {
  assertPluginCompatibility,
  checkPluginCompatibility,
} from "@eidos.space/plugin-runtime/compatibility"
import path from "node:path"
import { randomUUID } from "node:crypto"
import {
  decodePackage,
  decodePackageMetadata,
  packageHash,
  type PluginPackage,
} from "@eidos.space/plugin-runtime/package"
import {
  object,
  PluginError,
  PLUGIN_PACKAGE_LIMIT,
} from "@eidos.space/plugin-runtime/rpc"
import {
  canAssociateEditor,
  fileOpenViews,
  type PluginEditorChoice,
  type PluginListing,
  type PluginSpaceConfig,
  type SpaceFileEditorSetting,
} from "../../shared/plugins"
import type { PluginManifest, SettingValue } from "@eidos.space/plugin-sdk"

interface Configuration {
  routes?: Record<string, Record<string, string>>
  version: 1
  installed: Record<string, { hash: string }>
  spaces: Record<string, PluginSpaceConfig>
  associations?: Record<string, string>
  settings?: Record<string, Record<string, Record<string, SettingValue>>>
  activeThemeId?: string | null
}
export const emptyScope = (): PluginSpaceConfig => ({
  plugins: {},
  associations: {},
})
const validHash = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value)

function catalogMetadata({
  manifest,
  resources,
}: Pick<PluginPackage, "manifest" | "resources">) {
  return {
    manifest,
    localization: manifest.i18n
      ? pluginLanguageData(manifest, resources)
      : undefined,
  }
}

export function reviewFileEditorDefaults(manifest: PluginManifest) {
  const editors = new Map<string, Set<string>>()
  for (const { extension, view } of fileOpenViews(manifest)) {
    if (!canAssociateEditor(extension)) continue
    if (!editors.has(extension)) editors.set(extension, new Set())
    editors.get(extension)!.add(`${manifest.id}/${view.id}`)
  }
  const defaults: Record<string, string> = {}
  const ambiguous: string[] = []
  for (const extension of [...editors.keys()].sort()) {
    const [editor, other] = editors.get(extension)!
    if (other) ambiguous.push(extension)
    else if (editor) defaults[extension] = editor
  }
  return { defaults, ambiguous }
}

function parseScope(value: unknown): PluginSpaceConfig {
  const scope = object(value)
  const plugins: PluginSpaceConfig["plugins"] = {}
  for (const [id, raw] of Object.entries(object(scope.plugins))) {
    const binding = object(raw)
    if (
      typeof binding.enabled !== "boolean" ||
      !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id)
    )
      throw new Error("Invalid plugin configuration")
    plugins[id] = { enabled: binding.enabled }
    if (validHash(binding.backgroundApproval))
      plugins[id].backgroundApproval = binding.backgroundApproval
    if (validHash(binding.agentApproval))
      plugins[id].agentApproval = binding.agentApproval
    if (validHash(binding.microphoneApproval))
      plugins[id].microphoneApproval = binding.microphoneApproval
    if (binding.database) {
      const { hash, path, fileId, context, completed } = object(
        binding.database
      )
      if (
        validHash(hash) &&
        typeof path === "string" &&
        typeof fileId === "string" &&
        typeof context === "boolean" &&
        typeof completed === "boolean"
      )
        plugins[id].database = { hash, path, fileId, context, completed }
    }
    if (
      binding.sidecarApproval &&
      typeof binding.sidecarApproval === "object"
    ) {
      const approval = object(binding.sidecarApproval)
      if (validHash(approval.hash) && validHash(approval.identity))
        plugins[id].sidecarApproval = {
          hash: approval.hash,
          identity: approval.identity,
        }
    }
  }
  const associations: Record<string, string> = {}
  for (const [ext, editor] of Object.entries(object(scope.associations))) {
    if (
      !/^\.[a-z0-9]{1,16}$/.test(ext) ||
      typeof editor !== "string" ||
      editor.length > 256
    )
      throw new Error("Invalid plugin association")
    associations[ext] = editor
  }
  const formatters: Record<string, string> = {}
  for (const [ext, key] of Object.entries(object(scope.formatters ?? {}))) {
    if (
      !/^\.[a-z0-9]{1,16}$/.test(ext) ||
      typeof key !== "string" ||
      !/^[a-z][a-z0-9.-]*\/[a-z][a-z0-9-]*$/.test(key)
    )
      throw new Error("Invalid default formatter")
    formatters[ext] = key
  }
  return {
    plugins,
    associations,
    ...(Object.keys(formatters).length ? { formatters } : {}),
    ...(typeof scope.explorer === "string" &&
    /^[a-z][a-z0-9.-]*\/[a-z][a-z0-9-]*$/.test(scope.explorer)
      ? { explorer: scope.explorer }
      : {}),
  }
}
export class PluginStore {
  private readonly packages = new Map<
    string,
    { value: PluginPackage; size: number }
  >()
  private packageBytes = 0
  private remember(hash: string, value: PluginPackage): PluginPackage {
    if (this.packages.has(hash)) return value
    const size = [
      ...Object.values(value.modules),
      ...Object.values(value.resources ?? {}),
    ].reduce((total, code) => total + Buffer.byteLength(code), 0)
    // Keep the cache bounded when switching among large plugins/dev versions.
    while (this.packageBytes + size > 32 * 1024 * 1024 && this.packages.size) {
      const oldest = this.packages.keys().next().value!
      this.packageBytes -= this.packages.get(oldest)!.size
      this.packages.delete(oldest)
    }
    this.packages.set(hash, { value, size })
    this.packageBytes += size
    return value
  }
  // UI discovery needs declarations, not a fresh parse of every bundled module.
  // Hashes identify immutable versions. Execution still uses read(), which
  // checks the actual bytes every time it grants a new instance.
  private readonly metadata = new Map<
    string,
    Promise<ReturnType<typeof catalogMetadata>>
  >()
  private discover(hash: string) {
    const cached = this.metadata.get(hash)
    if (cached) return cached
    const pending = this.verifiedBytes(hash)
      .then(decodePackageMetadata)
      .then(catalogMetadata)
      .catch((error) => {
        if (this.metadata.get(hash) === pending) this.metadata.delete(hash)
        throw error
      })
    this.metadata.set(hash, pending)
    return pending
  }
  private readonly trials = new Map<string, string>()
  private writes: Promise<unknown> = Promise.resolve()
  // Development paths are local process state and never persisted as authority.
  readonly development = new Map<string, string>()
  constructor(
    readonly directory: string,
    private readonly decode: (
      bytes: Uint8Array
    ) => PluginPackage | Promise<PluginPackage> = decodePackage
  ) {}
  async config(): Promise<Configuration> {
    try {
      const value = object(
        JSON.parse(
          await fs.readFile(path.join(this.directory, "config.json"), "utf8")
        )
      )
      if (value.version !== 1)
        throw new Error(
          "Unsupported plugin configuration; this unpublished prototype requires a fresh plugin configuration"
        )
      const installed: Configuration["installed"] = {}
      for (const [id, raw] of Object.entries(object(value.installed))) {
        const binding = object(raw)
        if (
          !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id) ||
          !validHash(binding.hash)
        )
          throw new Error("Invalid installed plugin")
        installed[id] = { hash: binding.hash }
      }
      const spaces: Record<string, PluginSpaceConfig> = {}
      for (const [id, scope] of Object.entries(object(value.spaces)))
        spaces[id] = parseScope(scope)
      const routes: Record<string, Record<string, string>> = {}
      for (const [id, raw] of Object.entries(object(value.routes ?? {}))) {
        const entries = object(raw)
        if (
          Object.values(entries).some(
            (route) =>
              typeof route !== "string" || Buffer.byteLength(route) > 2048
          )
        )
          throw new Error("Invalid plugin route")
        routes[id] = entries as Record<string, string>
      }
      const associations: Record<string, string> = {}
      for (const [ext, editor] of Object.entries(
        object(value.associations ?? {})
      )) {
        if (
          !/^\.[a-z0-9]{1,16}$/.test(ext) ||
          typeof editor !== "string" ||
          editor.length > 256
        )
          throw new Error("Invalid plugin association")
        associations[ext] = editor
      }
      const settings: NonNullable<Configuration["settings"]> = {}
      for (const [spaceId, plugins] of Object.entries(
        object(value.settings ?? {})
      )) {
        const spaceSettings: Record<string, Record<string, SettingValue>> = {}
        for (const [pluginId, values] of Object.entries(object(plugins))) {
          const entries = object(values)
          if (
            Buffer.byteLength(JSON.stringify(entries)) > 65536 ||
            Object.values(entries).some(
              (entry) =>
                !["string", "boolean", "number"].includes(typeof entry) ||
                (typeof entry === "number" && !Number.isFinite(entry))
            )
          )
            throw new Error("Invalid plugin settings")
          spaceSettings[pluginId] = entries as Record<string, SettingValue>
        }
        settings[spaceId] = spaceSettings
      }
      const activeThemeId =
        typeof value.activeThemeId === "string" &&
        installed[value.activeThemeId]
          ? value.activeThemeId
          : null
      return {
        version: 1,
        installed,
        spaces,
        routes,
        associations,
        settings,
        activeThemeId,
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { version: 1, installed: {}, spaces: {}, associations: {} }
      throw error
    }
  }
  async pluginSettings(
    spaceId: string,
    pluginId: string
  ): Promise<Record<string, SettingValue>> {
    const binding = await this.binding(pluginId, spaceId)
    if (!binding?.enabled)
      throw new PluginError("PERMISSION_DENIED", "Plugin disabled")
    const manifest = (await this.read(binding.hash)).manifest
    const stored = (await this.config()).settings?.[spaceId]?.[pluginId] ?? {}
    return Object.fromEntries(
      Object.entries(manifest.settings ?? {}).map(([key, declaration]) => [
        key,
        this.validSetting(declaration, stored[key])
          ? stored[key]
          : declaration.default,
      ])
    )
  }
  private validSetting(
    declaration: NonNullable<PluginPackage["manifest"]["settings"]>[string],
    value: unknown
  ): value is SettingValue {
    if (declaration.type === "boolean") return typeof value === "boolean"
    if (declaration.type === "number")
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        (declaration.minimum === undefined || value >= declaration.minimum) &&
        (declaration.maximum === undefined || value <= declaration.maximum)
      )
    return (
      typeof value === "string" &&
      Buffer.byteLength(value) <= 4096 &&
      (!declaration.enum || declaration.enum.includes(value))
    )
  }
  async setPluginSetting(
    spaceId: string,
    pluginId: string,
    key: string,
    value: SettingValue | null
  ): Promise<void> {
    const binding = await this.binding(pluginId, spaceId)
    if (!binding?.enabled)
      throw new PluginError("PERMISSION_DENIED", "Plugin disabled")
    const declaration = (await this.read(binding.hash)).manifest.settings?.[key]
    if (
      !declaration ||
      (value !== null && !this.validSetting(declaration, value))
    )
      throw new PluginError("INVALID_REQUEST", "Invalid plugin setting")
    await this.update((config) => {
      const entries = (((config.settings ??= {})[spaceId] ??= {})[pluginId] ??=
        {})
      if (value === null) delete entries[key]
      else entries[key] = value
      if (Buffer.byteLength(JSON.stringify(entries)) > 65536)
        throw new PluginError("TOO_LARGE", "Plugin settings exceed 64 KiB")
    })
  }
  private update(
    change: (config: Configuration) => void,
    beforeCommit?: (config: Configuration) => void
  ): Promise<void> {
    const next = this.writes.then(async () => {
      const config = await this.config()
      change(config)
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
      const temporary = path.join(this.directory, `config-${randomUUID()}.tmp`)
      try {
        await fs.writeFile(temporary, JSON.stringify(config, null, 2), {
          mode: 0o600,
        })
        beforeCommit?.(config)
        await fs.rename(temporary, path.join(this.directory, "config.json"))
      } finally {
        await fs.rm(temporary, { force: true })
      }
    })
    this.writes = next.catch(() => {})
    return next
  }
  private async verifiedBytes(hash: string) {
    if (!validHash(hash))
      throw new PluginError("INVALID_REQUEST", "Invalid package hash")
    const bytes = await this.readBytes(
      path.join(this.directory, "packages", `${hash}.eidos-plugin`)
    )
    if (packageHash(bytes) !== hash)
      throw new PluginError(
        "INVALID_REQUEST",
        "Plugin package integrity check failed"
      )
    return bytes
  }
  async read(hash: string): Promise<PluginPackage> {
    const bytes = await this.verifiedBytes(hash)
    const cached = this.packages.get(hash)
    if (cached) {
      assertPluginCompatibility(cached.value.manifest, "eidos-lite")
      this.packages.delete(hash)
      this.packages.set(hash, cached)
      return cached.value
    }
    const pkg = this.remember(hash, await this.decode(bytes))
    assertPluginCompatibility(pkg.manifest, "eidos-lite")
    this.metadata.set(hash, Promise.resolve(catalogMetadata(pkg)))
    return pkg
  }
  async pageRoute(spaceId: string, key: string): Promise<string> {
    return (await this.config()).routes?.[spaceId]?.[key] ?? ""
  }
  async setPageRoute(
    spaceId: string,
    key: string,
    route: string
  ): Promise<void> {
    if (Buffer.byteLength(route) > 2048)
      throw new PluginError("INVALID_REQUEST", "Route exceeds 2 KiB")
    await this.update((config) => {
      ;((config.routes ??= {})[spaceId] ??= {})[key] = route
    })
  }
  async readBytes(file: string): Promise<Buffer> {
    const handle = await fs.open(file, "r")
    try {
      const stats = await handle.stat()
      if (!stats.isFile() || stats.size > PLUGIN_PACKAGE_LIMIT)
        throw new PluginError("TOO_LARGE", "Plugin package exceeds 16 MiB")
      const bytes = Buffer.alloc(stats.size + 1)
      let count = 0
      while (count < bytes.length) {
        const read = await handle.read(bytes, count, bytes.length - count, null)
        if (!read.bytesRead) break
        count += read.bytesRead
      }
      if (count > stats.size)
        throw new PluginError(
          "INVALID_REQUEST",
          "Package changed while reading; retry after the build completes"
        )
      return bytes.subarray(0, count)
    } finally {
      await handle.close()
    }
  }
  async install(
    bytes: Uint8Array,
    spaceId?: string,
    persist = true
  ): Promise<string> {
    const pkg = decodePackage(bytes)
    assertPluginCompatibility(pkg.manifest, "eidos-lite")
    const hash = packageHash(bytes)
    const directory = path.join(this.directory, "packages")
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    const target = path.join(directory, `${hash}.eidos-plugin`)
    const temporary = path.join(directory, `${hash}-${randomUUID()}.tmp`)
    try {
      const handle = await fs.open(temporary, "wx", 0o600)
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      try {
        await fs.link(temporary, target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
        await this.read(hash)
      }
    } finally {
      await fs.rm(temporary, { force: true })
    }
    this.metadata.set(hash, Promise.resolve(catalogMetadata(pkg)))
    if (!persist) {
      this.remember(hash, pkg)
      await this.update((config) => {
        const installed = config.installed[pkg.manifest.id]
        if (!installed)
          throw new PluginError(
            "INVALID_REQUEST",
            "Trial requires an installed plugin"
          )
        const currentHash = this.trials.get(pkg.manifest.id) ?? installed.hash
        if (currentHash !== hash) {
          for (const space of Object.values(config.spaces)) {
            const entry = space.plugins[pkg.manifest.id]
            if (entry) delete entry.microphoneApproval
          }
        }
      })
      this.trials.set(pkg.manifest.id, hash)
      return hash
    }
    await this.update((config) => {
      const previousHash =
        this.trials.get(pkg.manifest.id) ??
        config.installed[pkg.manifest.id]?.hash
      const installed = !!config.installed[pkg.manifest.id]
      config.installed[pkg.manifest.id] = { hash }
      if (previousHash && previousHash !== hash) {
        for (const space of Object.values(config.spaces)) {
          const entry = space.plugins[pkg.manifest.id]
          if (entry) delete entry.microphoneApproval
        }
      }
      if (spaceId && !installed && !pkg.manifest.theme)
        (config.spaces[spaceId] ??= emptyScope()).plugins[pkg.manifest.id] = {
          enabled: true,
        }
    })
    this.trials.delete(pkg.manifest.id)
    this.remember(hash, pkg)
    return hash
  }
  async enable(
    id: string,
    enabled: boolean,
    spaceId: string,
    expectedHash?: string
  ) {
    if (!spaceId || typeof enabled !== "boolean")
      throw new PluginError(
        "INVALID_REQUEST",
        "Enabling a plugin requires a Space"
      )
    const binding = await this.installed(id)
    if (binding) {
      const manifest = enabled
        ? (await this.read(binding.hash)).manifest
        : (await this.discover(binding.hash)).manifest
      if (manifest.theme)
        throw new PluginError(
          "INVALID_REQUEST",
          "Select theme plugins through the theme picker"
        )
    }
    await this.update((config) => {
      if (!config.installed[id])
        throw new PluginError("INVALID_REQUEST", "Plugin is not installed")
      if (
        expectedHash &&
        (this.trials.get(id) ?? config.installed[id].hash) !== expectedHash
      )
        throw new PluginError(
          "STALE_REVISION",
          "Plugin changed during approval"
        )
      const space = (config.spaces[spaceId] ??= emptyScope())
      if (!enabled || !space.plugins[id]?.enabled)
        space.plugins[id] = { enabled }
    })
  }
  async backgroundApproved(id: string, spaceId: string, hash: string) {
    const config = await this.config()
    const binding = config.spaces[spaceId]?.plugins[id]
    return (
      binding?.enabled === true &&
      (this.trials.get(id) ?? config.installed[id]?.hash) === hash &&
      binding.backgroundApproval === hash
    )
  }
  async bindDatabase(
    id: string,
    space: string,
    hash: string,
    grant?: AgentDatabaseGrant
  ) {
    await this.update((config) => {
      const binding = config.spaces[space]?.plugins[id]
      if (
        !binding?.enabled ||
        binding.agentApproval !== hash ||
        config.installed[id]?.hash !== hash
      )
        throw Error("Grant changed")
      if (grant) binding.database = grant
      else delete binding.database
    })
  }
  async approveBackground(id: string, spaceId: string, hash: string) {
    return this.approveExecution(id, spaceId, hash, "backgroundApproval")
  }
  async microphoneApproved(
    id: string,
    spaceId: string,
    hash: string
  ): Promise<boolean> {
    if (!validHash(hash)) return false
    const config = await this.config()
    const binding = config.spaces[spaceId]?.plugins[id]
    return (
      binding?.enabled === true &&
      binding.agentApproval === hash &&
      config.installed[id]?.hash === hash &&
      (this.trials.get(id) ?? config.installed[id]?.hash) === hash &&
      binding.microphoneApproval === hash
    )
  }
  async approveMicrophone(
    id: string,
    spaceId: string,
    hash: string
  ): Promise<void> {
    if (!validHash(hash))
      throw new PluginError("INVALID_REQUEST", "Invalid microphone approval")
    await this.update((config) => {
      const binding = config.spaces[spaceId]?.plugins[id]
      if (
        !binding?.enabled ||
        binding.agentApproval !== hash ||
        config.installed[id]?.hash !== hash ||
        (this.trials.get(id) ?? config.installed[id]?.hash) !== hash
      )
        throw new PluginError("STALE_REVISION", "Microphone grant changed")
      binding.microphoneApproval = hash
    })
  }
  async revokeMicrophone(id: string, spaceId?: string): Promise<void> {
    await this.update((config) => {
      if (spaceId !== undefined) {
        const binding = config.spaces[spaceId]?.plugins[id]
        if (binding) delete binding.microphoneApproval
        return
      }
      for (const space of Object.values(config.spaces)) {
        const binding = space.plugins[id]
        if (binding) delete binding.microphoneApproval
      }
    })
  }
  async approveExecution(
    id: string,
    spaceId: string,
    hash: string,
    key: "backgroundApproval" | "agentApproval"
  ) {
    await this.update((config) => {
      const binding = config.spaces[spaceId]?.plugins[id]
      if (
        !binding?.enabled ||
        (this.trials.get(id) ?? config.installed[id]?.hash) !== hash
      )
        throw new PluginError("STALE_REVISION", "Plugin grant changed")
      binding[key] = hash
    })
  }
  async sidecarApproved(
    id: string,
    spaceId: string,
    hash: string,
    identity: string
  ) {
    const config = await this.config()
    const binding = config.spaces[spaceId]?.plugins[id]
    return (
      binding?.enabled === true &&
      (this.trials.get(id) ?? config.installed[id]?.hash) === hash &&
      binding.sidecarApproval?.hash === hash &&
      binding.sidecarApproval.identity === identity
    )
  }
  async approveSidecar(
    id: string,
    spaceId: string,
    hash: string,
    identity: string
  ) {
    if (!validHash(identity))
      throw new PluginError("INVALID_REQUEST", "Invalid native approval")
    await this.update((config) => {
      const binding = config.spaces[spaceId]?.plugins[id]
      if (
        !binding?.enabled ||
        (this.trials.get(id) ?? config.installed[id]?.hash) !== hash
      )
        throw new PluginError("STALE_REVISION", "Native grant changed")
      binding.sidecarApproval = { hash, identity }
    })
  }
  async uninstall(id: string) {
    await this.update((config) => {
      if (config.activeThemeId === id) config.activeThemeId = null
      delete config.installed[id]
      for (const space of Object.values(config.spaces)) {
        if (space.explorer?.startsWith(`${id}/`)) delete space.explorer
        delete space.plugins[id]
        for (const [ext, key] of Object.entries(space.formatters ?? {}))
          if (key.startsWith(`${id}/`)) delete space.formatters![ext]
        for (const [extension, editor] of Object.entries(space.associations))
          if (editor.startsWith(`${id}/`)) delete space.associations[extension]
      }
      for (const plugins of Object.values(config.settings ?? {}))
        delete plugins[id]
      if (config.associations) {
        for (const [extension, editor] of Object.entries(config.associations))
          if (editor.startsWith(`${id}/`)) delete config.associations[extension]
      }
    })
    this.trials.delete(id)
  }
  async setDefaultFormatter(
    extension: string,
    key: string | null,
    spaceId: string
  ) {
    if (!/^\.[a-z0-9]{1,16}$/.test(extension) || extension === ".eidos")
      throw new PluginError("INVALID_REQUEST", "Invalid file extension")
    if (key !== null) {
      const listing = await this.list(spaceId)
      if (
        !listing.plugins.some(
          (p) =>
            p.enabled &&
            p.manifest.formatters?.some(
              (f) =>
                `${p.manifest.id}/${f.id}` === key &&
                f.extensions.includes(extension)
            )
        )
      )
        throw new PluginError("INVALID_REQUEST", "Formatter unavailable")
    }
    await this.update((config) => {
      const scope = (config.spaces[spaceId] ??= emptyScope())
      const defaults = (scope.formatters ??= {})
      if (key === null) delete defaults[extension]
      else defaults[extension] = key
    })
  }
  async selectExplorer(spaceId: string, key: string | null): Promise<void> {
    if (
      key !== null &&
      !(await this.list(spaceId)).plugins.some(
        (p) =>
          p.enabled &&
          p.manifest.placements?.some(
            (placement) =>
              placement.location === "sidebar/explorer" &&
              `${p.manifest.id}/${placement.view}` === key
          )
      )
    )
      throw new PluginError("INVALID_REQUEST", "Explorer unavailable")
    await this.update((config) => {
      const scope = (config.spaces[spaceId] ??= emptyScope())
      if (key === null) delete scope.explorer
      else scope.explorer = key
    })
  }

  async associate(
    extension: string,
    editor: string | null,
    spaceId?: string,
    verifyContext?: () => void
  ) {
    if (!canAssociateEditor(extension))
      throw new PluginError("INVALID_REQUEST", "Invalid file extension")
    if (spaceId === "")
      throw new PluginError(
        "INVALID_REQUEST",
        "Default editor requires a Space"
      )
    const pluginId =
      editor !== null && editor !== "builtin" ? editor.split("/", 1)[0] : null
    const hash =
      pluginId && verifyContext
        ? (await this.installed(pluginId))?.hash
        : undefined
    if (
      editor !== null &&
      editor !== "builtin" &&
      !(await this.editors(`file${extension}`, spaceId)).some(
        (choice) => choice.key === editor
      )
    )
      throw new PluginError(
        "INVALID_REQUEST",
        "Editor is unavailable for this extension"
      )
    const verify = verifyContext
      ? (config: Configuration) => {
          verifyContext()
          if (
            pluginId &&
            spaceId &&
            (!config.spaces[spaceId]?.plugins[pluginId]?.enabled ||
              (this.trials.get(pluginId) ??
                config.installed[pluginId]?.hash) !== hash)
          )
            throw new PluginError(
              "STALE_REVISION",
              "Editor changed before saving"
            )
        }
      : undefined
    await this.writeAssociations({ [extension]: editor }, spaceId, verify)
  }
  async associateReviewedEditors(
    manifest: PluginManifest,
    hash: string,
    spaceId: string,
    isCurrentSpace: () => boolean
  ) {
    const { defaults } = reviewFileEditorDefaults(manifest)
    await this.writeAssociations(defaults, spaceId, (config) => {
      if (!isCurrentSpace())
        throw new PluginError(
          "INSTANCE_CLOSED",
          "Space changed during installation"
        )
      const id = manifest.id
      if (
        !config.spaces[spaceId]?.plugins[id]?.enabled ||
        (this.trials.get(id) ?? config.installed[id]?.hash) !== hash
      )
        throw new PluginError(
          "STALE_REVISION",
          "Plugin changed during installation"
        )
    })
  }
  async clearSpaceEditorDefaults(spaceId: string, pluginId: string) {
    await this.update((config) => {
      const defaults = config.spaces[spaceId]?.associations
      if (!defaults) return
      for (const [extension, editor] of Object.entries(defaults))
        if (editor.startsWith(`${pluginId}/`)) delete defaults[extension]
    })
  }
  private writeAssociations(
    associations: Record<string, string | null>,
    spaceId?: string,
    verify?: (config: Configuration) => void
  ) {
    return this.update((config) => {
      verify?.(config)
      const defaults = spaceId
        ? (config.spaces[spaceId] ??= emptyScope()).associations
        : (config.associations ??= {})
      for (const [extension, editor] of Object.entries(associations)) {
        if (editor === null) delete defaults[extension]
        else defaults[extension] = editor
      }
    }, verify)
  }
  async list(spaceId?: string): Promise<PluginListing> {
    const config = await this.config()
    const space = spaceId ? (config.spaces[spaceId] ?? emptyScope()) : null
    const plugins: PluginListing["plugins"] = []
    for (const [id, binding] of Object.entries(config.installed)) {
      const hash = this.trials.get(id) ?? binding.hash
      let manifest: PluginPackage["manifest"]
      let localization: PluginListing["plugins"][number]["localization"]
      try {
        const metadata = await this.discover(hash)
        manifest = metadata.manifest
        localization = metadata.localization
        if (manifest.id !== id)
          throw new PluginError(
            "INVALID_REQUEST",
            "Plugin binding identity mismatch"
          )
      } catch {
        // Keep the catalog usable so an unreadable installation can be
        // reinstalled or uninstalled. Execution reads remain strict.
        plugins.push({
          manifest: { apiVersion: 1, id, name: id, version: "0.0.0" },
          hash,
          enabled: false,
          unavailable: true,
        })
        continue
      }
      plugins.push({
        manifest,
        ...(localization ? { localization } : {}),
        hash,
        enabled:
          (manifest.theme
            ? config.activeThemeId === id
            : (space?.plugins[id]?.enabled ?? false)) &&
          checkPluginCompatibility(manifest, "eidos-lite").compatible,
        developmentPath: this.development.get(hash),
      })
    }
    return {
      plugins,
      space,
      associations: config.associations ?? {},
      activeThemeId: plugins.some(
        (plugin) =>
          plugin.manifest.id === config.activeThemeId &&
          !plugin.unavailable &&
          plugin.manifest.theme
      )
        ? config.activeThemeId
        : null,
    }
  }
  async spaceFileEditors(
    spaceId: string,
    locale: string
  ): Promise<SpaceFileEditorSetting[]> {
    const { plugins, space, associations } = await this.list(spaceId)
    const overrides = space?.associations ?? {}
    const extensions = new Map<string, Map<string, string>>()
    for (const { manifest: source, localization } of plugins) {
      const enabled =
        space?.plugins[source.id]?.enabled &&
        checkPluginCompatibility(source, "eidos-lite").compatible
      const manifest =
        enabled && localization
          ? localizePluginManifest(source, localization, locale)
          : source
      for (const { extension, view } of fileOpenViews(manifest)) {
        if (!canAssociateEditor(extension)) continue
        const editors = extensions.get(extension) ?? new Map<string, string>()
        extensions.set(extension, editors)
        if (enabled)
          editors.set(
            `${manifest.id}/${view.id}`,
            manifest.name === view.title
              ? view.title
              : `${view.title} (${manifest.name})`
          )
      }
    }
    return [
      ...new Set([
        ".md",
        ".markdown",
        ".html",
        ".htm",
        ...extensions.keys(),
        ...Object.keys(overrides),
        ...Object.keys(associations ?? {}),
      ]),
    ]
      .filter(canAssociateEditor)
      .sort()
      .map((extension) => {
        const editors = extensions.get(extension)
        return {
          extension,
          override: overrides[extension] ?? null,
          deviceEditor: editors?.get(associations?.[extension] ?? "") ?? null,
          editors: [...(editors ?? [])].map(([key, label]) => ({ key, label })),
        }
      })
  }
  async selectTheme(id: string | null): Promise<void> {
    if (id !== null) {
      const installed = await this.installed(id)
      if (!installed)
        throw new PluginError("INVALID_REQUEST", "Theme is not installed")
      const pkg = await this.read(installed.hash)
      if (!pkg.manifest.theme)
        throw new PluginError("INVALID_REQUEST", "Plugin is not a theme")
    }
    await this.update((config) => {
      if (id !== null && !config.installed[id])
        throw new PluginError("INVALID_REQUEST", "Theme is not installed")
      config.activeThemeId = id
    })
  }
  async installed(id: string) {
    const binding = (await this.config()).installed[id]
    return binding ? { hash: this.trials.get(id) ?? binding.hash } : undefined
  }
  discardTrial(id: string, expectedHash: string): void {
    if (this.trials.get(id) === expectedHash) this.trials.delete(id)
  }
  async binding(id: string, spaceId: string) {
    const config = await this.config()
    const installed = config.installed[id]
    return installed
      ? {
          hash: this.trials.get(id) ?? installed.hash,
          enabled: config.spaces[spaceId]?.plugins[id]?.enabled ?? false,
        }
      : undefined
  }
  async editors(
    relativePath: string,
    spaceId?: string,
    locale = "en"
  ): Promise<PluginEditorChoice[]> {
    const extension = path.extname(relativePath).toLowerCase()
    const config = await this.config()
    const bindings = config.installed
    const choices: PluginEditorChoice[] = []
    for (const [id, binding] of Object.entries(bindings)) {
      if (spaceId && !config.spaces[spaceId]?.plugins[id]?.enabled) continue
      try {
        const { manifest: raw, localization: data } = await this.discover(
          this.trials.get(id) ?? binding.hash
        )
        const manifest = data ? localizePluginManifest(raw, data, locale) : raw
        if (manifest.id !== id) continue
        if (!checkPluginCompatibility(manifest, "eidos-lite").compatible)
          continue
        for (const { view } of fileOpenViews(manifest, extension)) {
          choices.push({
            key: `${id}/${view.id}`,
            label: view.title,
            pluginName: manifest.name,
            icon: view.icon ?? manifest.icon ?? null,
          })
        }
      } catch {
        /* Unavailable packages do not change Space enablement or defaults. */
      }
    }
    return choices
  }
  async resolve(relativePath: string, spaceId: string, explicit?: string) {
    if (explicit === "builtin") return { editor: null }
    let config: Configuration
    try {
      config = await this.config()
    } catch (error) {
      if (explicit) throw error
      return {
        editor: null,
        warning:
          "Plugin configuration could not be read. Opened with the built-in editor.",
      }
    }
    const extension = path.extname(relativePath).toLowerCase()
    const key =
      explicit ??
      config.spaces[spaceId]?.associations?.[extension] ??
      config.associations?.[extension] ??
      "builtin"
    if (key === "builtin") return { editor: null }
    const editor = (await this.editors(relativePath, spaceId)).find(
      (choice) => choice.key === key
    )
    if (!editor) {
      if (explicit)
        throw new PluginError(
          "DOCUMENT_UNAVAILABLE",
          "Selected plugin editor is unavailable"
        )
      return {
        editor: null,
        warning:
          "Default plugin editor is unavailable. Opened with the built-in editor.",
      }
    }
    return { editor }
  }
}
