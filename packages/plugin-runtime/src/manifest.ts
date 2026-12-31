import { viewResource } from "./view"
import type { ViewDeclaration } from "./contracts"
import type {
  PluginManifest,
  SettingDeclaration,
  SettingValue,
} from "./contracts"
import { invalid, PluginError } from "./errors"
import { parseThemeStylesheet, themeStylesheetPath } from "./theme-stylesheet"
import { canonicalPluginLocale } from "./i18n"

const localId = /^[a-z][a-z0-9-]*$/
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid("Expected an object")
  return value as Record<string, unknown>
}
function fields(
  value: Record<string, unknown>,
  required: string[],
  optional: string[] = []
) {
  if (
    required.some((k) => !Object.hasOwn(value, k)) ||
    Object.keys(value).some((k) => ![...required, ...optional].includes(k))
  )
    invalid("Unknown or missing fields")
}
function text(value: unknown, max = 128): asserts value is string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    invalid("Invalid label")
}
function id(value: unknown): asserts value is string {
  text(value)
  if (!localId.test(value)) invalid("Invalid local ID")
}
function strings(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.some((v) => typeof v !== "string") ||
    new Set(value).size !== value.length
  )
    invalid("Expected nonempty unique strings")
  return value as string[]
}
export function entryPath(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !value.startsWith("./") ||
    !/\.(tsx?|jsx?)$/.test(value) ||
    /[\\?#\u0000-\u001f]/.test(value) ||
    value
      .slice(2)
      .split("/")
      .some((p) => !p || p === "." || p === ".." || p.includes(":"))
  )
    invalid("Invalid source entry")
}
function iconFilePath(value: unknown): asserts value is string {
  if (typeof value !== "string" || /[\\?#\u0000-\u001f]/.test(value)) {
    invalid("Invalid icon path")
  }
  if (value.startsWith("data:")) {
    if (
      !/^data:image\/(svg\+xml|png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
        value
      ) ||
      value.length > 512 * 1024
    ) {
      invalid("Invalid icon data URL")
    }
    return
  }
  if (
    !/\.(svg|png|jpe?g|webp|gif)$/i.test(value) ||
    value.startsWith("http://") ||
    value.startsWith("https://") ||
    (value.startsWith("./") ? value.slice(2) : value)
      .split("/")
      .some((p) => !p || p === "." || p === ".." || p.includes(":"))
  ) {
    invalid("Invalid icon path")
  }
}
function extensions(value: unknown) {
  if (
    strings(value).some((v) => !/^\.[a-z0-9]{1,16}$/.test(v) || v === ".eidos")
  )
    invalid("Invalid text extension")
}
function collection(value: unknown): Record<string, unknown>[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) invalid("Expected declaration array")
  const result = value.map(record)
  const ids = new Set<string>()
  for (const item of result) {
    id(item.id)
    if (ids.has(item.id)) invalid("Duplicate contribution ID")
    ids.add(item.id)
  }
  return result
}
export function validateSetting(
  declaration: SettingDeclaration,
  value: unknown
): asserts value is SettingValue {
  if (typeof value !== declaration.type) invalid("Setting type mismatch")
  if (
    declaration.type === "string" &&
    (typeof value !== "string" ||
      new TextEncoder().encode(value).length > 4096 ||
      (declaration.enum && !declaration.enum.includes(value)))
  )
    invalid("Invalid string setting")
  if (
    declaration.type === "number" &&
    (typeof value !== "number" ||
      !Number.isFinite(value) ||
      (declaration.minimum !== undefined && value < declaration.minimum) ||
      (declaration.maximum !== undefined && value > declaration.maximum))
  )
    invalid("Invalid number setting")
}
function validateSettingDeclaration(s: Record<string, unknown>) {
  fields(
    s,
    ["type", "title", "default"],
    [
      "description",
      ...(s.type === "string"
        ? ["enum"]
        : s.type === "number"
          ? ["minimum", "maximum"]
          : []),
    ]
  )
  text(s.title)
  if (s.description !== undefined) text(s.description, 4096)
  if (!["boolean", "string", "number"].includes(String(s.type)))
    invalid("Invalid setting type")
  if (s.enum !== undefined) strings(s.enum)
  for (const bound of [s.minimum, s.maximum])
    if (
      bound !== undefined &&
      (typeof bound !== "number" || !Number.isFinite(bound))
    )
      invalid("Invalid setting bound")
  if (
    typeof s.minimum === "number" &&
    typeof s.maximum === "number" &&
    s.minimum > s.maximum
  )
    invalid("Reversed setting range")
  validateSetting(s as unknown as SettingDeclaration, s.default)
}
export function validateIconDefinition(raw: unknown): void {
  if (raw === undefined) return
  if (typeof raw === "string") {
    iconFilePath(raw)
  } else {
    const icon = record(raw)
    fields(icon, [], ["paths", "src", "file"])
    if (icon.paths !== undefined) {
      if (
        !Array.isArray(icon.paths) ||
        !icon.paths.length ||
        icon.paths.length > 16
      )
        invalid("Icon requires 1–16 SVG paths")
      for (const path of icon.paths) {
        if (
          typeof path !== "string" ||
          path.length > 2048 ||
          !/^[Mm][\s\d.,+eE\-MmLlHhVvCcSsQqTtAaZz]+$/.test(path)
        )
          invalid("Invalid icon path")
      }
    }
    if (icon.src !== undefined) iconFilePath(icon.src)
    if (icon.file !== undefined) iconFilePath(icon.file)
    if (
      icon.paths === undefined &&
      icon.src === undefined &&
      icon.file === undefined
    ) {
      invalid("Icon requires paths, src, or file")
    }
  }
}

export function parseManifest(input: unknown): PluginManifest {
  const m = record(input)
  fields(
    m,
    ["apiVersion", "id", "name", "version"],
    [
      "description",
      "extension",
      "sidecar",
      "background",
      "views",
      "fileTemplates",
      "actions",
      "formatters",
      "hooks",
      "agent",
      "placements",
      "settings",
      "browser",
      "storage",
      "workspace",
      "ai",
      "eidosFiles",
      "connections",
      "icon",
      "requires",
      "theme",
      "kind",
      "i18n",
    ]
  )
  if (m.i18n !== undefined) {
    const declaration = record(m.i18n)
    fields(declaration, ["defaultLocale", "messages"], ["readme"])
    const version = String(record(m.requires).pluginApi).split(".").map(Number)
    if (!(version[0]! > 3 || (version[0] === 3 && version[1]! >= 7)))
      invalid("i18n requires plugin API 3.7.0 or newer")
    for (const [kind, raw] of [
      ["messages", declaration.messages],
      ["readme", declaration.readme],
    ] as const) {
      if (raw === undefined) continue
      const locales = record(raw)
      if (!Object.keys(locales).length || Object.keys(locales).length > 32)
        invalid("Expected 1–32 locales")
      for (const [locale, resource] of Object.entries(locales)) {
        try {
          if (canonicalPluginLocale(locale) !== locale)
            invalid("Use canonical locale tags")
        } catch {
          invalid("Invalid locale")
        }
        if (
          typeof resource !== "string" ||
          !resource.startsWith("./") ||
          ["./plugin.json", "./package.json", "./tsconfig.json"].includes(
            resource
          ) ||
          /[\\?#\u0000-\u001f]/.test(resource) ||
          resource
            .slice(2)
            .split("/")
            .some(
              (part) =>
                !part || part === "." || part === ".." || part.includes(":")
            ) ||
          !(kind === "messages"
            ? resource.endsWith(".json")
            : resource.endsWith(".md"))
        )
          invalid("Invalid localization resource path")
      }
      if (
        typeof declaration.defaultLocale !== "string" ||
        !Object.hasOwn(locales, declaration.defaultLocale)
      )
        invalid("Default locale resource is required")
    }
  }
  if (m.icon !== undefined) {
    validateIconDefinition(m.icon)
  }
  if (m.ai !== undefined) {
    const [major, minor] = String(record(m.requires).pluginApi)
      .split(".")
      .map(Number)
    if (!(major! > 3 || (major === 3 && minor! >= 22)))
      invalid("AI requires plugin API 3.22.0 or newer")
    if (
      !Array.isArray(m.ai) ||
      !m.ai.length ||
      m.ai.length > 4 ||
      new Set(m.ai).size !== m.ai.length ||
      m.ai.some(
        (x) =>
          x !== "classify" &&
          x !== "generateImage" &&
          x !== "transcribe" &&
          x !== "translate"
      )
    )
      invalid("Invalid AI operations")
    if (
      m.ai.includes("transcribe") &&
      !(major! > 3 || (major === 3 && minor! >= 23))
    )
      invalid("Audio transcription requires plugin API 3.23.0 or newer")
    if (
      m.ai.includes("translate") &&
      !(major! > 3 || (major === 3 && minor! >= 25))
    )
      invalid("Local translation requires plugin API 3.25.0 or newer")
  }
  if (m.eidosFiles !== undefined) {
    const [major, minor] = String(record(m.requires).pluginApi)
      .split(".")
      .map(Number)
    if (!(major! > 3 || (major === 3 && minor! >= 22)))
      invalid("Eidos file access requires plugin API 3.22.0 or newer")
    const declaration = record(m.eidosFiles)
    fields(declaration, [], ["read", "write", "attachments"])
    for (const key of ["read", "write", "attachments"] as const)
      if (declaration[key] !== undefined && declaration[key] !== true)
        invalid("Invalid Eidos file permission")
    if (!declaration.read && !declaration.write && !declaration.attachments)
      invalid("Declare at least one Eidos file permission")
    if (declaration.write && !declaration.read)
      invalid("Eidos file writes require read access")
    if (declaration.attachments && !declaration.read)
      invalid("Eidos file attachments require read access")
  }
  const connections = m.connections === undefined ? {} : record(m.connections)
  if (Object.keys(connections).length > 8) invalid("Too many connections")
  for (const [key, raw] of Object.entries(connections)) {
    id(key)
    const connection = record(raw)
    fields(connection, ["title", "url"], ["configurable"])
    if (
      connection.configurable !== undefined &&
      typeof connection.configurable !== "boolean"
    )
      invalid("Invalid configurable connection")
    text(connection.title)
    text(connection.url)
    let url: URL
    try {
      url = new URL(String(connection.url))
    } catch {
      invalid("Invalid connection URL")
    }
    if (
      url!.protocol !== "https:" ||
      url!.username ||
      url!.password ||
      url!.hash ||
      url!.search
    )
      invalid("Connection requires a fixed HTTPS URL")
  }
  if (m.sidecar !== undefined) {
    const sidecar = record(m.sidecar)
    fields(
      sidecar,
      ["command"],
      ["args", "configurable", "maxOutputFrameBytes"]
    )
    const required = String(record(m.requires).pluginApi).split(".").map(Number)
    if (!(required[0]! > 3 || (required[0] === 3 && required[1]! >= 8)))
      invalid("sidecar requires plugin API 3.8.0 or newer")
    if (sidecar.configurable !== undefined) {
      if (typeof sidecar.configurable !== "boolean")
        invalid("sidecar.configurable must be boolean")
      if (!(required[0]! > 3 || (required[0] === 3 && required[1]! >= 9)))
        invalid("Configurable sidecars require plugin API 3.9.0 or newer")
    }
    if (sidecar.maxOutputFrameBytes !== undefined) {
      if (!(required[0]! > 3 || (required[0] === 3 && required[1]! >= 12)))
        invalid(
          "Sidecar output frame limits require plugin API 3.12.0 or newer"
        )
      if (
        !Number.isSafeInteger(sidecar.maxOutputFrameBytes) ||
        Number(sidecar.maxOutputFrameBytes) < 1 ||
        Number(sidecar.maxOutputFrameBytes) > 16 * 1024 * 1024
      )
        invalid(
          "sidecar.maxOutputFrameBytes must be an integer from 1 to 16777216"
        )
    }
    if (
      typeof sidecar.command !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(sidecar.command)
    )
      invalid(
        "Sidecar command must be an executable name, not a path or shell command"
      )
    if (
      sidecar.args !== undefined &&
      (!Array.isArray(sidecar.args) ||
        sidecar.args.length > 64 ||
        sidecar.args.some(
          (arg) =>
            typeof arg !== "string" || arg.length > 8192 || arg.includes("\0")
        ))
    )
      invalid("Invalid sidecar arguments")
  }
  if (m.storage !== undefined) {
    const storage = record(m.storage)
    fields(storage, ["maxBytes"], ["atomic"])
    if (storage.atomic !== undefined) {
      const required = String(record(m.requires).pluginApi)
        .split(".")
        .map(Number)
      if (storage.atomic !== true) invalid("storage.atomic must be true")
      if (!(required[0]! > 3 || (required[0] === 3 && required[1]! >= 11)))
        invalid("Atomic storage requires plugin API 3.11.0 or newer")
    }
    if (
      !Number.isSafeInteger(storage.maxBytes) ||
      Number(storage.maxBytes) < 1 ||
      Number(storage.maxBytes) > 1024 ** 3
    )
      invalid("Storage quota must be between 1 byte and 1 GiB")
  }
  if (m.workspace !== undefined) {
    const workspace = record(m.workspace)
    fields(workspace, [], ["files", "filemeta"])
    if (workspace.filemeta !== undefined) {
      const properties = record(workspace.filemeta)
      fields(properties, ["namespaces"], ["write"])
      const namespaces = strings(properties.namespaces)
      if (
        namespaces.length > 16 ||
        namespaces.some(
          (namespace) => !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,254}$/.test(namespace)
        )
      )
        invalid("Invalid property namespaces")
      if (
        properties.write !== undefined &&
        typeof properties.write !== "boolean"
      )
        invalid("Invalid property write permission")
    }
    if (workspace.files !== undefined) {
      if (typeof workspace.files === "boolean") {
        if (workspace.files !== true)
          invalid("Invalid workspace files permission")
      } else {
        const files = record(workspace.files)
        fields(files, [], ["read", "write"])
        if (files.read !== undefined && typeof files.read !== "boolean")
          invalid("Invalid workspace files read permission")
        if (files.write !== undefined && typeof files.write !== "boolean")
          invalid("Invalid workspace files write permission")
        if (files.read === false && files.write === false)
          invalid("Invalid workspace files permission")
      }
    }
  }
  if (m.browser !== undefined) {
    const browser = record(m.browser)
    fields(browser, [], ["workers", "network", "networkOrigins", "microphone"])
    if (browser.network !== undefined && browser.network !== true)
      invalid("Expected network: true")
    if (browser.network === true) {
      const version = String(record(m.requires).pluginApi)
        .split(".")
        .map(Number)
      if (!(version[0]! > 3 || (version[0] === 3 && version[1]! >= 5)))
        invalid("browser.network requires plugin API 3.5.0 or newer")
    }
    if (browser.microphone !== undefined && browser.microphone !== true)
      invalid("Expected microphone: true")
    if (browser.microphone === true) {
      const version = String(record(m.requires).pluginApi)
        .split(".")
        .map(Number)
      if (!(version[0]! > 3 || (version[0] === 3 && version[1]! >= 24)))
        invalid("browser.microphone requires plugin API 3.24.0 or newer")
    }
    if (browser.workers !== undefined && typeof browser.workers !== "boolean")
      invalid("Invalid worker capability")
    if (browser.networkOrigins !== undefined) {
      const origins = strings(browser.networkOrigins)
      if (origins.length > 8) invalid("Too many network origins")
      for (const origin of origins) {
        let url: URL
        try {
          url = new URL(origin)
        } catch {
          invalid("Invalid network origin")
        }
        if (
          url!.protocol !== "https:" ||
          url!.origin !== origin ||
          !/^[a-z0-9.-]+$/.test(url!.hostname) ||
          url!.username ||
          url!.password
        )
          invalid("Expected exact HTTPS origin")
      }
    }
  }
  if (m.background !== undefined) {
    const background = record(m.background)
    fields(
      background,
      ["entry"],
      ["network", "networkOrigins", "bluetooth", "fileHistory", "autoStart"]
    )
    if (background.fileHistory !== undefined && background.fileHistory !== true)
      invalid("Expected fileHistory: true")
    if (background.autoStart !== undefined && background.autoStart !== true)
      invalid("Expected autoStart: true")
    if (background.fileHistory === true || background.autoStart === true) {
      const version = String(record(m.requires).pluginApi)
        .split(".")
        .map(Number)
      if (!(version[0]! > 3 || (version[0] === 3 && version[1]! >= 6)))
        invalid(
          "background.fileHistory and autoStart require plugin API 3.6.0 or newer"
        )
    }
    if (background.network !== undefined && background.network !== true)
      invalid("Expected network: true")
    if (background.bluetooth !== undefined && background.bluetooth !== true) {
      const bluetooth = record(background.bluetooth)
      fields(bluetooth, ["services"], [])
      if (
        !Array.isArray(bluetooth.services) ||
        !bluetooth.services.length ||
        bluetooth.services.length > 16
      )
        invalid("Expected 1..16 Bluetooth service grants")
      const uuids = new Set<string>()
      for (const raw of bluetooth.services) {
        const service = record(raw)
        fields(service, ["uuid"], ["read", "write", "notify"])
        if (
          typeof service.uuid !== "string" ||
          !(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
              service.uuid
            ) ||
            ["battery_service", "heart_rate", "device_information"].includes(
              service.uuid
            )
          )
        )
          invalid("Invalid Bluetooth service UUID")
        const aliases: Record<string, string> = {
          battery_service: "0000180f-0000-1000-8000-00805f9b34fb",
          heart_rate: "0000180d-0000-1000-8000-00805f9b34fb",
          device_information: "0000180a-0000-1000-8000-00805f9b34fb",
        }
        const canonical =
          aliases[service.uuid as string] ?? (service.uuid as string)
        if (uuids.has(canonical)) invalid("Duplicate Bluetooth service UUID")
        uuids.add(canonical)
        for (const op of ["read", "write", "notify"])
          if (service[op] !== undefined && typeof service[op] !== "boolean")
            invalid("Invalid Bluetooth operation")
      }
    }
    entryPath(background.entry)
    if (
      background.entry === m.extension ||
      (Array.isArray(m.views) &&
        m.views.some((v) => record(v).entry === background.entry))
    )
      invalid("Background requires its own entry")
    if (background.networkOrigins !== undefined) {
      const origins = strings(background.networkOrigins)
      if (origins.length > 8) invalid("Too many background network origins")
      for (const origin of origins) {
        let url: URL
        try {
          url = new URL(origin)
        } catch {
          invalid("Invalid background origin")
        }
        if (
          (!["https:", "wss:"].includes(url!.protocol) &&
            !(url!.protocol === "ws:" && url!.hostname === "127.0.0.1")) ||
          url!.origin !== origin ||
          url!.username ||
          url!.password
        )
          invalid(
            "Expected exact HTTPS/WSS origin or host-approved development WS loopback origin"
          )
      }
    }
  }
  if (m.apiVersion !== 1)
    throw new PluginError("UNSUPPORTED_API", "Unsupported plugin API")
  if (m.requires !== undefined) {
    const requirement = record(m.requires)
    fields(requirement, ["pluginApi"], [])
    if (
      typeof requirement.pluginApi !== "string" ||
      !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(
        requirement.pluginApi
      ) ||
      !requirement.pluginApi
        .split(".")
        .every((p) => Number.isSafeInteger(Number(p)))
    )
      invalid("requires.pluginApi must be a stable major.minor.patch version")
  }
  text(m.id)
  text(m.name)
  if (m.description !== undefined) text(m.description, 1024)
  text(m.version)
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(m.id))
    invalid("Invalid plugin ID")
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(m.version))
    invalid("Invalid plugin version")
  if (m.extension !== undefined) entryPath(m.extension)
  const views = collection(m.views)
  if (
    m.browser !== undefined &&
    record(m.browser).microphone === true &&
    !views.some((v) => v.kind === "page")
  )
    invalid("browser.microphone requires a page view")
  if (m.agent !== undefined) {
    const version = String(record(m.requires).pluginApi).split(".").map(Number)
    if (!(version[0]! > 3 || (version[0] === 3 && version[1]! >= 14)))
      invalid("Agent contributions require plugin API 3.14.0 or newer")
    const agent = record(m.agent)
    fields(
      agent,
      [],
      ["tools", "skills", "observe", "metrics", "database", "sessionTitles"]
    )
    if (
      agent.sessionTitles !== undefined &&
      (agent.sessionTitles !== true ||
        agent.metrics !== true ||
        (version[0] === 3 && version[1]! < 21))
    )
      invalid("Session titles require metrics and plugin API 3.21.0")
    const supportsMetrics = version[0]! > 3 || version[1]! >= 16
    if (
      agent.metrics !== undefined &&
      (!supportsMetrics || agent.observe !== true || agent.metrics !== true)
    )
      invalid("Agent metrics require observation and plugin API 3.16.0")
    if (
      agent.observe !== undefined &&
      (agent.observe !== true ||
        !views.some((v) => v.kind === "page") ||
        (version[0] === 3 && version[1]! < 15))
    )
      invalid(
        "Agent observation requires a page and plugin API 3.15.0 or newer"
      )
    const tools = collection(agent.tools)
    if (agent.database !== undefined) {
      const db = record(agent.database)
      fields(db, ["handler"], ["context", "completed"])
      if (
        (version[0] === 3 && version[1]! < 20) ||
        !tools.some((t) => t.id === db.handler) ||
        !views.some((v) => v.kind === "page") ||
        [db.context, db.completed].some((x) => x !== undefined && x !== true)
      )
        invalid(
          "Agent database requires API 3.20, a page and a declared tool handler"
        )
    }
    const skills = collection(agent.skills)
    if (
      (!tools.length && !skills.length && !agent.observe) ||
      tools.length > 16 ||
      skills.length > 16
    )
      invalid("Expected 1–16 agent tools or skills")
    for (const item of [...tools, ...skills]) {
      text(item.id, 32)
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(String(item.id)))
        invalid("Invalid agent contribution ID")
      text(item.description, 512)
    }
    for (const tool of tools) {
      fields(tool, ["id", "description", "entry"], ["extensions", "ui"])
      if (tool.ui !== undefined) {
        if (!supportsMetrics)
          invalid("Agent tool UI requires plugin API 3.16.0")
        const ui = record(tool.ui)
        fields(ui, ["title", "fields"], ["status", "view", "draft"])
        if (
          ui.draft !== undefined &&
          (ui.draft !== true ||
            ui.view === undefined ||
            (version[0] === 3 && version[1]! < 18))
        )
          invalid("Draft proposals require a result view and plugin API 3.18.0")
        if (ui.view !== undefined) {
          id(ui.view)
          if (
            (version[0] === 3 && version[1]! < 17) ||
            !views.some((v) => v.id === ui.view && v.kind === "page") ||
            !Array.isArray(m.placements) ||
            !m.placements.some(
              (p) => p?.location === "navigation" && p.view === ui.view
            )
          )
            invalid(
              "Result views require a navigation page and plugin API 3.17.0"
            )
        }
        text(ui.title, 64)
        if (ui.status !== undefined) text(ui.status, 80)
        if (!Array.isArray(ui.fields)) invalid("Expected result fields")
        const rows = ui.fields.map(record)
        if (!rows.length || rows.length > 8)
          invalid("Expected 1–8 result fields")
        for (const row of rows) {
          fields(row, ["key", "label"])
          text(row.key, 64)
          text(row.label, 48)
          if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(row.key))
            invalid("Invalid result key")
        }
        strings(rows.map((row) => row.key))
      }
      entryPath(tool.entry)
      if (tool.extensions !== undefined) {
        extensions(tool.extensions)
        const allowed = new Set(
          (Array.isArray(m.placements) ? m.placements : []).flatMap((p) =>
            p?.location === "file/open" &&
            views.some((v) => v.id === p.view && v.kind === "file") &&
            Array.isArray(p.extensions)
              ? p.extensions
              : []
          )
        )
        if (strings(tool.extensions).some((ext) => !allowed.has(ext)))
          invalid("Tool requires a matching File View")
      }
    }
    for (const skill of skills) {
      fields(skill, ["id", "description", "body"])
      if (
        typeof skill.body !== "string" ||
        !skill.body.trim() ||
        skill.body.includes("\0") ||
        new TextEncoder().encode(skill.body).length > 65536
      )
        invalid("Invalid plugin skill body")
    }
  }
  for (const template of collection(m.fileTemplates)) {
    const required = (
      m.requires as { pluginApi?: string } | undefined
    )?.pluginApi
      ?.split(".")
      .map(Number)
    if (
      !required ||
      required[0]! < 3 ||
      (required[0] === 3 && required[1]! < 2)
    )
      invalid("File templates require plugin API 3.2.0 or newer")
    if (m.theme) invalid("Themes cannot declare file templates")
    fields(template, ["id", "title", "extension", "view", "content"])
    text(template.title)
    extensions([template.extension])
    if (
      typeof template.content !== "string" ||
      new TextEncoder().encode(template.content).length > 262144
    )
      invalid("File template content must be UTF-8 text up to 256 KiB")
    if (
      !views.some(
        (view) =>
          view.id === template.view &&
          view.kind === "file" &&
          Array.isArray(view.capabilities) &&
          view.capabilities.includes("document")
      )
    )
      invalid("File template requires a document View")
    if (
      !Array.isArray(m.placements) ||
      !m.placements.some((raw) => {
        const placement = record(raw)
        return (
          placement.location === "file/open" &&
          placement.view === template.view &&
          Array.isArray(placement.extensions) &&
          placement.extensions.includes(template.extension)
        )
      })
    )
      invalid("File template extension must match its View placement")
  }
  const actions = collection(m.actions)
  const formatters = collection(m.formatters)
  const hooks = collection(m.hooks)
  for (const hook of hooks) {
    fields(hook, ["id", "title", "event", "extensions"], ["access"])
    text(hook.title)
    extensions(hook.extensions)
    if (!["document.saved", "file.renamed"].includes(String(hook.event)))
      invalid("Invalid file hook event")
    if (
      hook.access !== undefined &&
      !["read", "write"].includes(String(hook.access))
    )
      invalid("Invalid file hook access")
    const requirement = (m.requires as { pluginApi?: string } | undefined)
      ?.pluginApi
    if (
      !requirement ||
      Number(requirement.split(".")[0]) !== 3 ||
      Number(requirement.split(".")[1]) < 3
    )
      invalid("File hooks require plugin API 3.3.0 or newer")
  }
  if (m.theme !== undefined) {
    if (m.kind !== "theme") invalid("Theme packages require kind: theme")
    const required = (m.requires as { pluginApi?: string } | undefined)
      ?.pluginApi
    if (
      !required ||
      !(
        Number(required.split(".")[0]) >= 2 ||
        /^1\.(?:[6-9]|[1-9]\d+)\.\d+$/.test(required)
      )
    )
      invalid("Themes require plugin API 1.6.0 or newer")
    const theme = record(m.theme)
    fields(theme, ["stylesheet"], [])
    if (typeof theme.stylesheet !== "string")
      invalid("Theme stylesheet must be a CSS file path")
    if (!themeStylesheetPath(theme.stylesheet))
      parseThemeStylesheet(theme.stylesheet, true)
  }
  if (m.kind !== undefined && m.kind !== "theme") invalid("Invalid plugin kind")
  if (m.kind === "theme" && !m.theme)
    invalid("Theme packages require a theme declaration")
  for (const formatter of formatters) {
    fields(formatter, ["id", "title", "extensions"], [])
    text(formatter.title)
    extensions(formatter.extensions)
  }
  if (
    !views.length &&
    !actions.length &&
    !formatters.length &&
    !hooks.length &&
    !m.agent &&
    !m.background &&
    !m.theme
  )
    invalid("At least one contribution is required")
  if (
    m.theme &&
    (m.agent ||
      views.length ||
      actions.length ||
      formatters.length ||
      hooks.length ||
      m.extension ||
      m.background ||
      m.sidecar ||
      m.placements ||
      m.settings ||
      m.storage ||
      m.workspace ||
      m.ai ||
      m.eidosFiles ||
      m.connections ||
      m.browser)
  )
    invalid("Theme packages cannot contain executable contributions or grants")
  if ((actions.length || formatters.length || hooks.length) && !m.extension)
    invalid("Actions require an extension entry")
  for (const [items, isView] of [
    [views, true],
    [actions, false],
  ] as const) {
    for (const v of items) {
      fields(
        v,
        isView ? ["id", "title", "entry", "kind"] : ["id", "title", "context"],
        isView
          ? ["access", "configuration", "icon", "capabilities"]
          : ["access", "extensions", "icon"]
      )
      text(v.title)
      if (v.icon !== undefined) validateIconDefinition(v.icon)
      if (isView) {
        if (v.kind !== "page" && v.kind !== "file")
          invalid(
            "Views require kind page or file; migrate context to capabilities"
          )
        const capabilities =
          v.capabilities === undefined ||
          (Array.isArray(v.capabilities) && !v.capabilities.length)
            ? []
            : strings(v.capabilities)
        if (
          capabilities.some(
            (item) =>
              ![
                "document",
                "eidos/schema",
                "eidos/table",
                "eidos/config",
              ].includes(item)
          )
        )
          invalid("Unknown data capability")
        if (
          capabilities.includes("document") &&
          capabilities.some((item) => item.startsWith("eidos/"))
        )
          invalid(
            "Document and Eidos capabilities require different file formats"
          )
        if (v.kind === "page" && capabilities.length)
          invalid("Page views cannot require bound file data")
        entryPath(v.entry)
      } else if (
        !["workspace", "file", "document", "table"].includes(String(v.context))
      )
        invalid("Invalid action context")
      const resource = isView
        ? viewResource(v as unknown as ViewDeclaration)
        : v.context
      if (v.configuration !== undefined) {
        if (!isView || resource !== "table")
          invalid("Configuration requires a table view")
        const schema = record(v.configuration)
        fields(schema, ["type", "properties"])
        if (schema.type !== "object")
          invalid("Configuration must be an object schema")
        const properties = record(schema.properties)
        if (
          Object.keys(properties).length > 32 ||
          JSON.stringify(schema).length > 16384
        )
          invalid("Configuration schema is too large")
        for (const [key, raw] of Object.entries(properties)) {
          id(key)
          const property = record(raw)
          const { "x-field": field, ...setting } = property
          if (
            field !== undefined &&
            (field !== true ||
              setting.type !== "string" ||
              setting.default !== "" ||
              setting.enum !== undefined)
          )
            invalid("Field selectors require a string with an empty default")
          // Reuse the same scalar schema validation as plugin settings.
          validateSettingDeclaration(setting)
        }
      }
      if (
        v.access !== undefined &&
        !["read", "write"].includes(String(v.access))
      )
        invalid("Invalid contribution access")
      if (v.extensions !== undefined) {
        if (v.context !== "document" && v.context !== "file")
          invalid("Only document or file actions have extensions")
        extensions(v.extensions)
      }
    }
  }
  if (m.placements !== undefined && !Array.isArray(m.placements))
    invalid("Invalid placements")
  for (const raw of (m.placements ?? []) as unknown[]) {
    const p = record(raw)
    const view = views.find((v) => v.id === p.view)
    const action = actions.find((a) => a.id === p.action)
    switch (p.location) {
      case "navigation":
      case "sidebar/explorer":
      case "plugin/settings":
      case "table/view":
      case "file/open":
        fields(
          p,
          p.location === "file/open"
            ? ["location", "view", "extensions"]
            : ["location", "view"]
        )
        if (!view) invalid("Unknown view")
        const resource = viewResource(view as unknown as ViewDeclaration)
        if (
          p.location === "navigation" ||
          p.location === "plugin/settings" ||
          p.location === "sidebar/explorer"
            ? resource !== "page"
            : p.location === "table/view"
              ? resource !== "table"
              : view.kind !== "file" || resource === "table"
        )
          invalid("Placement/view mismatch")
        if (p.location === "file/open") {
          if (resource === "eidos" && strings(p.extensions).join() !== ".eidos")
            invalid("Eidos capability requires only .eidos")
          if (resource === "document") extensions(p.extensions)
          else
            for (const ext of strings(p.extensions))
              if (!/^\.[a-z0-9]{1,16}$/.test(ext)) invalid("Invalid extension")
        }
        break
      case "command-palette":
      case "file/context":
      case "table/context":
      case "view/toolbar":
      case "keybinding":
        fields(
          p,
          [
            "location",
            "action",
            ...(p.location === "view/toolbar"
              ? ["view"]
              : p.location === "keybinding"
                ? ["key"]
                : []),
          ],
          p.location === "keybinding" ? ["mac", "linux"] : []
        )
        if (!action) invalid("Unknown action")
        if (p.location === "table/context" && action.context !== "table")
          invalid("Table action requires table context")
        if (
          p.location === "file/context" &&
          action.context !== "document" &&
          action.context !== "file"
        )
          invalid("File action requires document or file context")
        if (
          p.location === "view/toolbar" &&
          (!view ||
            action.context !==
              (view.kind === "page"
                ? "workspace"
                : viewResource(view as unknown as ViewDeclaration)))
        )
          invalid("Toolbar context mismatch")
        if (p.location === "keybinding") {
          text(p.key)
          if (p.mac !== undefined) text(p.mac)
          if (p.linux !== undefined) text(p.linux)
        }
        break
      default:
        invalid("Unknown placement")
    }
  }
  let settingsBytes = 0
  for (const [key, raw] of Object.entries(
    m.settings === undefined ? {} : record(m.settings)
  )) {
    id(key)
    const s = record(raw)
    validateSettingDeclaration(s)
    settingsBytes += new TextEncoder().encode(
      JSON.stringify({ [key]: s.default })
    ).length
  }
  if (settingsBytes > 65536) invalid("Settings exceed 64 KiB")
  // Copy validated data so callers cannot mutate a previously checked descriptor.
  return structuredClone(m) as unknown as PluginManifest
}
