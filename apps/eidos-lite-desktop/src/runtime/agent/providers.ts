import {
  checkCatalog,
  clearChatSuccess,
  lastChat,
  readCatalog,
  testModel,
} from "./provider-checks"
import { googleWithImages } from "./gemini-images"
import { imageCatalog } from "./image-generation"
import { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { createHash, randomUUID } from "node:crypto"
import {
  ModelRuntime,
  readStoredCredential,
} from "@earendil-works/pi-coding-agent"
import type {
  CredentialStore,
  Credential,
  AuthInteraction,
} from "@earendil-works/pi-ai"
// The pinned SDK exposes the store interface publicly but keeps its file-locking
// implementation internal. Bundle that implementation alongside the Pi worker.
import { AuthStorage } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/auth-storage.js"
import {
  type ProviderOption,
  type ProviderRequest,
  type ProviderSummary,
  type ProviderResult,
} from "../../shared/agent/providers"

// Pi's built-in providers already carry a pi.dev remote-catalog overlay
// (withRemoteCatalog): persisted in models-store.json, revalidated by ETag
// after a 4h freshness window, merged over the bundled catalog. Lite only
// has to ask for a network refresh — once in the background when a runtime
// is created, and forced when the user refreshes in settings. Failures keep
// the cached catalog and never block startup or chat.
const catalogRefreshes = new Map<string, Promise<void>>()

function refreshCatalog(
  runtime: ModelRuntime,
  agentDir: string,
  force: boolean
): Promise<void> {
  if (process.env.PI_OFFLINE !== undefined) return Promise.resolve()
  const prior = catalogRefreshes.get(agentDir)
  const task = (async () => {
    if (prior) await prior
    if (!force && prior) return
    try {
      await runtime.refresh({
        allowNetwork: true,
        force,
        signal: AbortSignal.timeout(60_000),
      })
    } catch {
      // Keep the cached catalog; the next refresh revalidates.
    }
  })()
  catalogRefreshes.set(agentDir, task)
  void task.finally(() => {
    if (catalogRefreshes.get(agentDir) === task)
      catalogRefreshes.delete(agentDir)
  })
  return task
}

// Include OAuth handlers in the standalone worker for sign-in and token refresh.
registerLazyOAuthFlows()

// Pi also exposes OAuth clients that are restricted to its own app.
// Enable only flows supported by the desktop interaction and URL policy.
const signIns = new Map<string, ProviderOption["login"]>([
  ["openai-codex", "browser"],
  ["github-copilot", "device"],
  ["openrouter", "browser"],
  ["kimi-coding", "device"],
  ["xai", "device"],
  ["meta", "device"],
  ["radius", "device"],
])
const labels = new Map([
  ["openai-codex", "ChatGPT"],
  ["google", "Google Gemini"],
  ["kimi-coding", "Kimi Code"],
  ["meta", "Meta Muse"],
  ["xai", "xAI (Grok)"],
])
// These providers need endpoint, account or cloud configuration in addition to a key.
const needsConfiguration = new Set([
  "azure",
  "amazon-bedrock",
  "google-vertex",
  "cloudflare-ai-gateway",
  "cloudflare-workers-ai",
])
function providerCatalog(runtime: ModelRuntime): ProviderOption[] {
  return runtime.getProviders().flatMap((p) => {
    const login = p.auth?.oauth ? signIns.get(p.id) : undefined
    const apiKey =
      !!p.auth?.apiKey &&
      !needsConfiguration.has(p.id) &&
      (runtime.getModels(p.id).length > 0 ||
        runtime.getModelsOfType("classifier", p.id).length > 0 ||
        runtime.getModelsOfType("image", p.id).length > 0)
    return login || apiKey
      ? [{ id: p.id, name: labels.get(p.id) ?? p.name ?? p.id, login, apiKey }]
      : []
  })
}

type Custom = {
  baseUrl: string
  model: string
  models?: string[]
  reported?: Record<string, number>
  overrides?: Record<string, number>
  reportedOutput?: Record<string, number>
  output?: Record<string, number>
  qwenThinking?: Record<string, boolean>
}
function validWindow(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}
function modelContext(info: Custom, id: string) {
  const reported = info.reported?.[id]
  const override = info.overrides?.[id]
  const reportedOutput = info.reportedOutput?.[id]
  const output = info.output?.[id]
  const thinking = info.qwenThinking?.[id]
  return {
    id,
    automaticOutput: validWindow(reportedOutput) ? reportedOutput : 16384,
    output: validWindow(output) ? output : undefined,
    qwenThinking:
      typeof thinking === "boolean" ? thinking : /(?:^|\/)qwen[34]/i.test(id),
    automatic: validWindow(reported) ? reported : 32768,
    override: validWindow(override) ? override : undefined,
  }
}
function validModel(id: unknown): id is string {
  return (
    typeof id === "string" &&
    !!id.trim() &&
    id.length <= 256 &&
    !/[\x00-\x1f]/.test(id)
  )
}

async function discoverModels(
  baseUrl: string,
  key: string,
  signal?: AbortSignal
) {
  try {
    const timeout = AbortSignal.timeout(10000)
    const response = await fetch(baseUrl + "/models", {
      headers: { Authorization: "Bearer " + key },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!response.ok || !response.body) return
    const list = (await readCatalog(response))?.data
    if (!Array.isArray(list)) return
    const models = new Set<string>()
    const reported = new Map<string, number>()
    const reportedOutput = new Map<string, number>()
    for (const entry of list) {
      if (!validModel(entry?.id)) continue
      const id: string = entry.id.trim()
      models.add(id)
      const length = [
        entry.context_length,
        entry.context_window,
        entry.max_model_len,
        entry.contextWindow,
        entry.meta?.n_ctx,
      ].find(validWindow)
      if (length) reported.set(id, length)
      const output = [
        entry.max_output_tokens,
        entry.max_completion_tokens,
      ].find(validWindow)
      if (output) reportedOutput.set(id, output)
    }
    if (models.size)
      return {
        models: [...models],
        reported: Object.fromEntries(reported),
        reportedOutput: Object.fromEntries(reportedOutput),
      }
  } catch {
    // Never expose endpoint errors or response bodies to the renderer.
  }
}
function customInfo(baseUrl: string, model: string): Custom | undefined {
  if (
    typeof baseUrl !== "string" ||
    typeof model !== "string" ||
    (model !== "" && !validModel(model)) ||
    baseUrl.length > 2048
  )
    return
  const url = URL.parse(baseUrl)
  if (!url || url.username || url.password || url.search || url.hash) return
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    return
  return { baseUrl: url.href.replace(/\/+$/, ""), model: model.trim() }
}
function isCustomProviderId(id: string): boolean {
  return id.startsWith("pite-") || id.startsWith("lite-")
}
function customId(info: Custom, prefix = "lite-") {
  return (
    prefix +
    createHash("sha256")
      .update(JSON.stringify({ baseUrl: info.baseUrl, model: info.model }))
      .digest("hex")
      .slice(0, 16)
  )
}
function customConfig(id: string, credential: Credential | undefined) {
  if (!isCustomProviderId(id) || credential?.type !== "api_key") return
  const raw = credential as unknown as Record<string, unknown>
  const cfg = (raw.piteModel ?? raw.liteModel) as Custom | undefined
  if (!cfg) return
  const info = customInfo(cfg.baseUrl, cfg.model)
  const expectedPrefix = id.startsWith("lite-") ? "lite-" : "pite-"
  if (!info || customId(info, expectedPrefix) !== id) return
  info.reported = cfg.reported
  info.overrides = cfg.overrides
  info.output = cfg.output
  info.reportedOutput = cfg.reportedOutput
  info.qwenThinking = cfg.qwenThinking
  if (
    Array.isArray(cfg.models) &&
    cfg.models.length &&
    cfg.models.every(validModel)
  )
    return { ...info, models: cfg.models }
  if (info.model) return info
}

// Profile-local preference. Do not edit inherited credentials or the process
// environment. An explicit Lite credential takes priority over this opt-out.
// Opt-in dev inheritance: the main process injects this only inside its
// utility process, and only for the production profile directory. It is a
// marker, never a writable target.
const inheritedModelDirEnv = "EIDOS_LITE_INHERITED_MODEL_DIR"
function inheritedModelDir(dirs: readonly string[] | undefined) {
  const value = process.env[inheritedModelDirEnv]
  if (!value) return undefined
  const target = resolve(value)
  if (!dirs) return target
  return dirs.some((dir) => resolve(dir) === target) ? target : undefined
}
async function readIgnoredFile(dir: string) {
  try {
    const value: unknown = JSON.parse(
      await readFile(join(dir, "ignored-providers.json"), "utf8")
    )
    if (!Array.isArray(value) || value.some((id) => typeof id !== "string"))
      throw Error("Invalid provider preferences")
    return new Set<string>(value)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
}
async function readIgnored(agentDir: string, inherited?: string) {
  const local = await readIgnoredFile(agentDir)
  if (local) return { ignored: local, fromInherited: false }
  if (inherited) {
    const prod = await readIgnoredFile(inherited)
    if (prod) return { ignored: prod, fromInherited: true }
  }
  return { ignored: new Set<string>(), fromInherited: false }
}

async function writePreference(agentDir: string, name: string, value: unknown) {
  await mkdir(agentDir, { recursive: true, mode: 0o700 })
  const file = join(agentDir, name)
  const temp = file + "." + randomUUID() + ".tmp"
  try {
    await writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

export async function classifierCatalog(
  runtime: ModelRuntime,
  ignored: (provider: string) => boolean
) {
  const models = await runtime.getAvailableOfType("classifier")
  return new Map(
    models
      .filter((m) => !ignored(m.provider))
      .map((m) => [m.provider + "/" + m.id, m])
  )
}

export function defaultImageModel(
  agentDir: string,
  images: ReadonlyMap<string, unknown>
) {
  return defaultCapabilityModel(agentDir, images, "image")
}
export async function defaultCapabilityModel(
  agentDir: string,
  images: ReadonlyMap<string, unknown>,
  kind: "image" | "classifier" = "image"
): Promise<string | undefined> {
  const name = kind + "-model.json"
  const inherited = inheritedModelDir(undefined)
  const dirs = [agentDir, ...(inherited ? [inherited] : [])]
  for (const dir of dirs) {
    try {
      const id: unknown = JSON.parse(await readFile(join(dir, name), "utf8"))
      return typeof id === "string" && images.has(id) ? id : undefined
    } catch (error) {
      // Only a missing file falls through to the inherited directory.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return undefined
    }
  }
  return undefined
}

export async function providerRuntime(agentDir: string, dirs: string[]) {
  const file = join(agentDir, "auth.json")
  const local = AuthStorage.create(file)
  const sources = new Map<string, AuthStorage>()
  const metadata = new Map<string, Credential["type"]>()
  const inherited = inheritedModelDir(dirs)
  const roots = [...new Set([...dirs, agentDir])]
  const sourceDirs = new Map<string, string>()
  for (const root of new Set([agentDir, ...roots])) {
    const path = join(root, "auth.json")
    if (!existsSync(path)) continue
    const store = path === file ? local : AuthStorage.create(path)
    for (const entry of await store.list())
      if (!sources.has(entry.providerId)) {
        sources.set(entry.providerId, store)
        sourceDirs.set(entry.providerId, resolve(root))
        metadata.set(entry.providerId, entry.type)
      }
  }
  // Resolve by provider, never copy an external token into the Lite profile.
  const credentials: CredentialStore = {
    read: (id, opts) => (sources.get(id) ?? local).read(id, opts),
    list: async () =>
      [...metadata].map(([providerId, type]) => ({ providerId, type })),
    modify: (id, fn, opts) => (sources.get(id) ?? local).modify(id, fn, opts),
    delete: (id, opts) => local.delete(id, opts),
  }
  const runtime = await ModelRuntime.create({
    credentials,
    modelsPath:
      roots
        .map((root) => join(root, "models.json"))
        .find((path) => existsSync(path)) ?? join(agentDir, "models.json"),
    modelsStorePath: join(agentDir, "models-store.json"),
  })
  runtime.registerNativeProvider(googleWithImages())
  const custom = new Map<string, Custom>()
  const registerCustom = (id: string, info: Custom) => {
    runtime.registerProvider(id, {
      name: new URL(info.baseUrl).host,
      baseUrl: info.baseUrl,
      api: "openai-completions",
      models: (info.models ?? [info.model]).map((model) => {
        const { automatic, override, automaticOutput, output, qwenThinking } =
          modelContext(info, model)
        return {
          id: model,
          name: model,
          input: ["text"],
          reasoning: qwenThinking,
          ...(qwenThinking
            ? { compat: { thinkingFormat: "qwen-chat-template" as const } }
            : {}),
          contextWindow: override ?? automatic,
          maxTokens: Math.min(output ?? automaticOutput, override ?? automatic),
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        }
      }),
    })
  }
  for (const [id, store] of sources) {
    if (!isCustomProviderId(id)) continue
    // Local first; otherwise only the designated inherited (production)
    // directory may contribute a custom provider — never a plain pi dir.
    // The credential is never copied: reads/modifies still delegate to
    // the source store, and deletes always target the local profile.
    const fromDir =
      store === local
        ? resolve(agentDir)
        : inherited && sourceDirs.get(id) === inherited
          ? inherited
          : undefined
    if (!fromDir) continue
    const info = customConfig(
      id,
      readStoredCredential(id, join(fromDir, "auth.json"))
    )
    if (!info) continue
    custom.set(id, info)
    registerCustom(id, info)
  }
  if (custom.size) await runtime.refresh({ allowNetwork: false })
  void refreshCatalog(runtime, agentDir, false)
  const { ignored, fromInherited } = await readIgnored(agentDir, inherited)
  const isIgnored = (id: string) =>
    ignored.has(id) &&
    sources.get(id) !== local &&
    !(fromInherited && sourceDirs.get(id) === inherited)
  return { runtime, local, sources, custom, ignored, isIgnored }
}

export async function configureProvider(
  { action, agentDir, providerDirs }: ProviderRequest,
  interaction: AuthInteraction
): Promise<ProviderResult> {
  const file = join(agentDir, "auth.json")
  const invalid: ProviderResult = { error: "invalid", providers: [] }
  try {
    const local = AuthStorage.create(file)
    const opts = { signal: interaction.signal }
    const unavailable: ProviderResult = { providers: [], error: "discovery" }
    if (action.type === "discover" || action.type === "context") {
      if (
        typeof action.provider !== "string" ||
        !isCustomProviderId(action.provider)
      )
        return invalid
      const credential = readStoredCredential(action.provider, file)
      const info = customConfig(action.provider, credential)
      if (!info || credential?.type !== "api_key" || !credential.key)
        return invalid
      if (action.type === "context") {
        if (
          !(info.models ?? [info.model]).includes(action.model) ||
          (action.tokens !== null && !validWindow(action.tokens)) ||
          (action.output != null && !validWindow(action.output)) ||
          (action.qwenThinking !== undefined &&
            typeof action.qwenThinking !== "boolean")
        )
          return invalid
        const overrides = new Map(Object.entries(info.overrides ?? {}))
        if (action.tokens === null) overrides.delete(action.model)
        else overrides.set(action.model, action.tokens)
        info.overrides = Object.fromEntries(overrides)
        if (action.output !== undefined) {
          const outputs = new Map(Object.entries(info.output ?? {}))
          if (action.output === null) outputs.delete(action.model)
          else outputs.set(action.model, action.output)
          info.output = Object.fromEntries(outputs)
        }
        if (action.qwenThinking !== undefined)
          info.qwenThinking = {
            ...info.qwenThinking,
            [action.model]: action.qwenThinking,
          }
      } else {
        const discovered = await discoverModels(
          info.baseUrl,
          credential.key.replaceAll("$$", "$"),
          opts.signal
        )
        if (!discovered) return unavailable
        const { models } = discovered
        // Preserve the provider ID and manually configured model used by existing chats.
        if (info.model && !models.includes(info.model))
          models.unshift(info.model)
        Object.assign(info, discovered)
      }
      await local.modify(
        action.provider,
        async (current) => {
          if (JSON.stringify(current) !== JSON.stringify(credential))
            throw Error("Credential changed")
          return { ...credential, liteModel: info }
        },
        opts
      )
    }
    // Use only built-ins for setup, independent of user models.json overrides.
    const builtins = await ModelRuntime.create({
      authPath: file,
      modelsPath: null,
      refreshOnCreate: false,
    })
    const catalog = providerCatalog(builtins)
    if (action.type === "save" || action.type === "custom") {
      if (
        typeof action.key !== "string" ||
        !action.key.trim() ||
        action.key.length > 8192 ||
        /^[!]|[\x00-\x1f]/.test(action.key.trim())
      )
        return invalid
      const info =
        action.type === "custom"
          ? customInfo(action.baseUrl, action.model ?? "")
          : undefined
      if (action.type === "custom" && !info) return invalid
      if (info && !info.model) {
        const discovered = await discoverModels(
          info.baseUrl,
          action.key.trim(),
          opts.signal
        )
        if (!discovered) return unavailable
        Object.assign(info, discovered)
      }
      const id = action.type === "save" ? action.provider : customId(info!)
      if (
        action.type === "save" &&
        (typeof id !== "string" ||
          !catalog.some((p) => p.id === id && p.apiKey))
      )
        return invalid
      const value = {
        type: "api_key" as const,
        key: action.key.trim().replaceAll("$", () => "$$"),
        ...(info ? { liteModel: info } : {}),
      }
      await local.modify(
        id,
        async (current) => {
          if (info) {
            const prior = customConfig(id, current)
            info.overrides = prior?.overrides
            info.output = prior?.output
            info.qwenThinking = prior?.qwenThinking
          }
          return value
        },
        opts
      )
      await clearChatSuccess(agentDir, id)
    } else if (action.type === "remove") {
      if (
        typeof action.provider !== "string" ||
        !(await local.list()).some((c) => c.providerId === action.provider)
      )
        return invalid
      await local.delete(action.provider, opts)
      await clearChatSuccess(agentDir, action.provider)
    } else if (action.type === "login") {
      if (!catalog.some((p) => p.id === action.provider && p.login))
        return invalid
      await builtins.login(action.provider, "oauth", interaction, {
        agentName: "Eidos Lite",
      })
      await clearChatSuccess(agentDir, action.provider)
    } else if (
      action.type !== "context" &&
      action.type !== "discover" &&
      action.type !== "list" &&
      action.type !== "refresh" &&
      action.type !== "ignore" &&
      action.type !== "restore" &&
      action.type !== "image-model" &&
      action.type !== "classifier-model" &&
      action.type !== "verify" &&
      action.type !== "test"
    )
      return invalid
    const {
      runtime,
      sources,
      custom,
      local: store,
      ignored,
      isIgnored,
    } = await providerRuntime(agentDir, providerDirs)
    if (action.type === "refresh") await refreshCatalog(runtime, agentDir, true)
    const models = runtime.getAvailableSnapshot()
    const classifiers = await classifierCatalog(runtime, () => false)
    const classifierProviders = [...classifiers.values()].map((m) => m.provider)
    if (action.type === "ignore" || action.type === "restore") {
      const id = action.provider
      if (
        typeof id !== "string" ||
        sources.get(id) === store ||
        (!sources.has(id) &&
          !classifierProviders.includes(id) &&
          !models.some((m) => m.provider === id))
      )
        return invalid
      if (action.type === "ignore") ignored.add(id)
      else ignored.delete(id)
      await writePreference(agentDir, "ignored-providers.json", [...ignored])
    }
    if (action.type === "verify" || action.type === "test") {
      const available = models.filter((m) => m.provider === action.provider)
      if (isIgnored(action.provider) || !available.length) return invalid
      if (action.type === "verify")
        return {
          providers: [],
          probe: await checkCatalog(
            runtime,
            action.provider,
            available,
            custom.get(action.provider)?.baseUrl
          ),
        }
      const model = available.find((m) => m.id === action.model)
      if (!model) return invalid
      return { providers: [], ...(await testModel(runtime, model)) }
    }
    for (const [key, m] of classifiers)
      if (isIgnored(m.provider)) classifiers.delete(key)
    if (action.type === "classifier-model") {
      if (action.model !== null && !classifiers.has(action.model))
        return invalid
      await writePreference(agentDir, "classifier-model.json", action.model)
    }
    const providers: ProviderSummary[] = []
    for (const id of new Set([
      ...sources.keys(),
      ...models.map((m) => m.provider),
      ...classifierProviders,
    ])) {
      const source = sources.get(id)
      const info = custom.get(id)
      const origin = source
        ? undefined
        : (await runtime.checkAuth(id).catch(() => undefined))?.source
      // Only report the variable name, never the resolved auth or arbitrary SDK text.
      const environment =
        origin === "AWS access keys"
          ? "AWS_ACCESS_KEY_ID · AWS_SECRET_ACCESS_KEY"
          : origin &&
              /^[A-Z][A-Z0-9_]+$/.test(origin) &&
              Object.hasOwn(process.env, origin)
            ? origin
            : undefined
      const ids = models.filter((m) => m.provider === id).map((m) => m.id)
      providers.push({
        ignored: isIgnored(id),
        environment,
        id,
        name: labels.get(id) ?? runtime.getProvider(id)?.name ?? id,
        count: ids.length,
        models: ids,
        lastChat: await lastChat(agentDir, id, ids),
        local: source === store,
        source: source === store ? "lite" : source ? "pi" : "config",
        contexts: info
          ? (info.models ?? [info.model]).map((model) =>
              modelContext(info, model)
            )
          : undefined,
        baseUrl: info?.baseUrl,
        model: info?.models ? undefined : info?.model,
      })
    }
    const images = await imageCatalog(runtime, isIgnored).catch(() => new Map())
    if (action.type === "image-model") {
      if (action.model !== null && !images.has(action.model)) return invalid
      await writePreference(agentDir, "image-model.json", action.model)
    }
    return {
      providers,
      catalog,
      imageModels: [...images.keys()],
      classifierModels: [...classifiers.keys()],
      defaultClassifierModel: await defaultCapabilityModel(
        agentDir,
        classifiers,
        "classifier"
      ),
      defaultImageModel: await defaultImageModel(agentDir, images),
    }
  } catch {
    return {
      providers: [],
      error: interaction.signal?.aborted
        ? "cancelled"
        : action.type === "login"
          ? "login"
          : action.type === "test" || action.type === "verify"
            ? "test"
            : "storage",
    }
  }
}
