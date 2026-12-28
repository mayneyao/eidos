import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createServer } from "node:http"
import { createHash } from "node:crypto"
import { expect, it, vi } from "vitest"
import { recordChatSuccess } from "./provider-checks"
import {
  configureProvider,
  defaultCapabilityModel,
  providerRuntime,
} from "./providers"
import type { ProviderAction } from "../../shared/agent/providers"

it("discovers later Pi logins alongside local keys and only removes local credentials", async () => {
  // No network assertions here: keep providerRuntime's background catalog
  // refresh out of this test's lifetime so it cannot leak past cleanup and
  // recreate files while the temp root is being removed (ENOTEMPTY).
  vi.stubEnv("PI_OFFLINE", "1")
  const root = await mkdtemp(join(tmpdir(), "providers-"))
  const dir = join(root, "lite"),
    pi = join(root, "pi")
  const run = (action: ProviderAction) =>
    configureProvider(
      {
        type: "provider-settings",
        agentDir: dir,
        providerDirs: [dir, pi],
        action,
      },
      { notify: vi.fn(), prompt: vi.fn() }
    )
  try {
    await mkdir(dir)
    const { catalog } = await run({ type: "list" })
    expect(
      catalog
        ?.filter((p) => p.login)
        .map((p) => p.id)
        .sort()
    ).toEqual([
      "github-copilot",
      "kimi-coding",
      "meta",
      "openai-codex",
      "openrouter",
      "radius",
      "xai",
    ])
    expect(catalog?.find((p) => p.id === "openrouter")).toMatchObject({
      apiKey: true,
      login: "browser",
    })
    expect(catalog?.some((p) => p.id === "mistral" && p.apiKey)).toBe(true)
    expect((await run({ type: "login", provider: "anthropic" })).error).toBe(
      "invalid"
    )
    expect(
      (await run({ type: "save", provider: "unknown", key: "fake" })).error
    ).toBe("invalid")
    await mkdir(pi)
    await writeFile(join(dir, "auth.json"), "{}")
    const fixture = JSON.stringify({
      openai: { type: "api_key", key: "sk-test-external" },
    })
    await writeFile(join(pi, "auth.json"), fixture)
    const result = await run({
      type: "save",
      provider: "deepseek",
      key: "sk-local-secret",
    })
    expect(result.error).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain("sk-local-secret")
    expect(result.providers.find((p) => p.id === "openai")).toMatchObject({
      source: "pi",
      local: false,
    })
    expect(
      result.providers.find((p) => p.id === "deepseek")?.count
    ).toBeGreaterThan(0)
    expect((await run({ type: "remove", provider: "openai" })).error).toBe(
      "invalid"
    )
    expect(
      (await run({ type: "save", provider: "deepseek", key: "!echo bad" }))
        .error
    ).toBe("invalid")
    expect(
      (await run({ type: "remove", provider: "deepseek" })).error
    ).toBeUndefined()
    const ignore = { type: "ignore", provider: "openai" } as const
    const ignored = await run(ignore)
    expect(ignored.providers.find((p) => p.id === "openai")?.ignored).toBe(true)
    expect((await providerRuntime(dir, [dir, pi])).isIgnored("openai")).toBe(
      true
    )
    expect(
      (await run({ type: "test", provider: "openai", model: "ignored" })).error
    ).toBe("invalid")
    await run({ type: "save", provider: "openai", key: "fake" })
    expect((await run(ignore)).error).toBe("invalid")
    expect((await providerRuntime(dir, [dir, pi])).isIgnored("openai")).toBe(
      false
    )
    await run({ type: "remove", provider: "openai" })
    expect((await providerRuntime(dir, [dir, pi])).isIgnored("openai")).toBe(
      true
    )
    await run({ type: "restore", provider: "openai" })
    expect((await providerRuntime(dir, [dir, pi])).isIgnored("openai")).toBe(
      false
    )
    expect(await readFile(join(pi, "auth.json"), "utf8")).toBe(fixture)
    expect(JSON.parse(await readFile(join(dir, "auth.json"), "utf8"))).toEqual(
      {}
    )
  } finally {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
})
it("checks Gemini and OpenCode Go catalogs without generating, and separates provider failures", async () => {
  const dir = await mkdtemp(join(tmpdir(), "provider-verify-"))
  const run = (provider: string) =>
    configureProvider(
      {
        type: "provider-settings",
        agentDir: dir,
        providerDirs: [dir],
        action: { type: "verify", provider },
      },
      { notify: vi.fn(), prompt: vi.fn() }
    )
  const queued: Array<Response | Error> = []
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("googleapis") && queued.length) {
      const next = queued.shift()!
      if (next instanceof Error) throw next
      return next
    }
    return Response.json(
      url.includes("googleapis") ? { models: [] } : { data: [] }
    )
  })
  vi.stubGlobal("fetch", fetchMock)
  let calls = 0
  const managementCalls = () =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).includes("pi.dev/api/models")
    ).length
  try {
    await writeFile(
      join(dir, "auth.json"),
      JSON.stringify({
        google: { type: "api_key", key: "fake-google" },
        "opencode-go": { type: "api_key", key: "private-go" },
      })
    )
    expect((await run("google")).probe).toBe("reachable")
    expect(fetchMock).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models",
      expect.objectContaining({
        headers: { "x-goog-api-key": "fake-google" },
        redirect: "manual",
      })
    )
    expect((await run("opencode-go")).probe).toBe("reachable")
    expect(fetchMock).toHaveBeenCalledWith(
      "https://opencode.ai/inference/go/v1/models",
      expect.objectContaining({ headers: {} })
    )
    calls = fetchMock.mock.calls.length - managementCalls()
    expect(calls).toBe(2)
    for (const [status, probe] of [
      [401, "auth"],
      [403, "denied"],
      [404, "unsupported"],
      [429, "limited"],
      [500, "server"],
      [504, "timeout"],
    ] as const) {
      queued.push(new Response("secret", { status }))
      expect(await run("google")).toEqual({ providers: [], probe })
    }
    queued.push(
      Response.json(
        { error: { details: [{ reason: "API_KEY_INVALID" }] } },
        { status: 400 }
      )
    )
    expect((await run("google")).probe).toBe("auth")
    queued.push(new Error("secret"))
    expect(await run("google")).toEqual({ providers: [], probe: "network" })
    expect(fetchMock.mock.calls.length - managementCalls()).toBe(calls + 8)
  } finally {
    vi.unstubAllGlobals()
    await rm(dir, { recursive: true, force: true })
  }
})
it("persists and tests a custom chat endpoint with no real API key", async () => {
  const dir = await mkdtemp(join(tmpdir(), "provider-custom-"))
  const requests: string[] = []
  let chatStatus = 200
  const server = createServer((req, res) => {
    requests.push(req.url + " " + req.headers.authorization)
    if (req.url === "/v1/models") {
      res.writeHead(404)
      res.end("sk-secret")
      return
    }
    if (chatStatus !== 200) {
      res.writeHead(chatStatus, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: { message: "sk-secret" } }))
      return
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    res.end(
      'data: {"id":"test","choices":[{"index":0,"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const addr = server.address()
  if (!addr || typeof addr === "string") throw Error()
  const run = (action: ProviderAction) =>
    configureProvider(
      { type: "provider-settings", agentDir: dir, providerDirs: [dir], action },
      { notify: vi.fn(), prompt: vi.fn() }
    )
  try {
    const action = {
      type: "custom" as const,
      baseUrl: "http://127.0.0.1:" + addr.port + "/v1",
      model: "fixture",
      key: "sk-secret",
    }
    expect(
      (await run({ ...action, baseUrl: "http://untrusted.example" })).error
    ).toBe("invalid")
    const result = await run(action)
    expect(result.error).toBeUndefined()
    const summary = result.providers.find((p) => p.model === "fixture")!
    expect(summary.count).toBe(1)
    expect(JSON.stringify(result)).not.toContain("sk-secret")
    const { runtime } = await providerRuntime(dir, [dir])
    expect(runtime.getAvailableSnapshot().some((m) => m.id === "fixture")).toBe(
      true
    )
    expect(requests).toEqual([])
    expect(await run({ type: "verify", provider: summary.id })).toEqual({
      providers: [],
      probe: "unsupported",
    })
    expect(
      (await run({ type: "test", provider: summary.id, model: "wrong" })).error
    ).toBe("invalid")
    expect(requests).toEqual(["/v1/models Bearer sk-secret"])
    expect(
      await run({ type: "test", provider: summary.id, model: "fixture" })
    ).toMatchObject({ latencyMs: expect.any(Number) })
    expect(requests).toEqual([
      "/v1/models Bearer sk-secret",
      "/v1/chat/completions Bearer sk-secret",
    ])
    for (const [status, probe] of [
      [401, "auth"],
      [403, "denied"],
      [404, "missing"],
      [429, "limited"],
      [503, "server"],
    ] as const) {
      chatStatus = status
      expect(
        await run({ type: "test", provider: summary.id, model: "fixture" })
      ).toEqual({ providers: [], probe })
    }
    expect(requests).toHaveLength(7)
    await recordChatSuccess(dir, summary.id, "fixture")
    expect(
      (await run({ type: "list" })).providers.find((p) => p.id === summary.id)
        ?.lastChat?.model
    ).toBe("fixture")
    await run({ type: "remove", provider: summary.id })
    expect(
      (await run({ type: "list" })).providers.some((p) => p.id === summary.id)
    ).toBe(false)
  } finally {
    server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it("discovers a custom endpoint once, refreshes existing entries and keeps the last working list", async () => {
  const dir = await mkdtemp(join(tmpdir(), "provider-models-"))
  const requests: string[] = []
  let ids: unknown[] = ["alpha", "beta", "alpha", null, "", 123]
  const server = createServer((req, res) => {
    requests.push(req.url + " " + req.headers.authorization)
    res.end(
      JSON.stringify({
        data: ids.map((id) => ({
          id,
          context_length: id === "alpha" ? 65536 : -1,
          meta: id === "gamma" ? { n_ctx: 131072 } : undefined,
          max_output_tokens: id === "gamma" ? 4096 : undefined,
        })),
      })
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw Error()
  const run = (action: ProviderAction) =>
    configureProvider(
      { type: "provider-settings", action, agentDir: dir, providerDirs: [dir] },
      { notify: vi.fn(), prompt: vi.fn() }
    )
  const config = {
    type: "custom" as const,
    baseUrl: "http://127.0.0.1:" + address.port + "/v1/",
    key: "sk-$example",
  }
  try {
    expect(
      (await run({ ...config, baseUrl: "http://untrusted.example" })).error
    ).toBe("invalid")
    const result = await run(config)
    expect(result.error).toBeUndefined()
    const item = result.providers.find((p) => p.baseUrl)!
    expect(item.count).toBe(2)
    expect(JSON.stringify(result)).not.toContain(config.key)
    const available = async () =>
      (await providerRuntime(dir, [dir])).runtime
        .getAvailableSnapshot()
        .filter((m) => m.provider === item.id)
        .map((m) => m.id)
        .sort()
    expect(await available()).toEqual(["alpha", "beta"])
    expect(requests).toEqual(["/v1/models Bearer sk-$example"])
    const edit = {
      type: "context" as const,
      provider: item.id,
      model: "alpha",
      tokens: 131072,
    }
    const capacities = async () =>
      Object.fromEntries(
        (await providerRuntime(dir, [dir])).runtime
          .getAvailableSnapshot()
          .filter((m) => m.provider === item.id)
          .map((m) => [m.id, m.contextWindow])
      )
    expect(await capacities()).toEqual({ alpha: 65536, beta: 32768 })
    const alpha = async () =>
      (await providerRuntime(dir, [dir])).runtime
        .getAvailableSnapshot()
        .find((m) => m.provider === item.id && m.id === "alpha")
    expect((await alpha())?.maxTokens).toBe(16384)
    expect((await run({ ...edit, output: -1 })).error).toBe("invalid")
    expect(
      (await run({ ...edit, output: 8192, qwenThinking: true })).error
    ).toBeUndefined()
    expect((await run({ ...edit, tokens: 0 })).error).toBe("invalid")
    expect((await run({ ...edit, model: "unknown" })).error).toBe("invalid")
    expect((await run(edit)).error).toBeUndefined()
    expect(requests).toHaveLength(1)
    expect(
      (await run({ type: "discover", provider: item.id })).error
    ).toBeUndefined()
    expect(await capacities()).toEqual({ alpha: 131072, beta: 32768 })
    expect(await alpha()).toMatchObject({
      maxTokens: 8192,
      reasoning: true,
      compat: { thinkingFormat: "qwen-chat-template" },
    })
    expect((await run({ ...edit, tokens: null })).error).toBeUndefined()
    expect(await capacities()).toEqual({ alpha: 65536, beta: 32768 })
    ids = ["gamma"]
    const refresh = { type: "discover" as const, provider: item.id }
    expect((await run(refresh)).error).toBeUndefined()
    expect(requests[1]).toBe(requests[0])
    expect(await available()).toEqual(["gamma"])
    expect(
      (await providerRuntime(dir, [dir])).runtime
        .getAvailableSnapshot()
        .find((m) => m.provider === item.id)
    ).toMatchObject({ contextWindow: 131072, maxTokens: 4096 })
    const legacy = (await run({ ...config, model: "first" })).providers.find(
      (p) => p.model === "first"
    )!
    expect(
      (await run({ ...refresh, provider: legacy.id })).providers.find(
        (p) => p.id === legacy.id
      )?.count
    ).toBe(2)
    ids = []
    expect((await run(refresh)).error).toBe("discovery")
    expect((await run(config)).error).toBe("discovery")
    expect(await available()).toEqual(["gamma"])
  } finally {
    server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it("refreshes the pi.dev catalog in the background and on demand", async () => {
  const dir = await mkdtemp(join(tmpdir(), "provider-catalog-"))
  const requests: string[] = []
  const remote = {
    id: "muse-ember-1.1",
    name: "Muse Ember 1.1",
    api: "openai-responses",
    provider: "opencode-go",
    baseUrl: "https://opencode.ai/inference/go/v1",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 262144,
    maxTokens: 32768,
  }
  let failures = 0
  const fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input)
    requests.push(url)
    if (failures > 0) {
      failures--
      return new Response("unavailable", { status: 503 })
    }
    return Response.json([remote], {
      headers: {
        etag: '"catalog-1"',
        "last-modified": new Date(Date.now() + 60_000).toUTCString(),
      },
    })
  })
  vi.stubGlobal("fetch", fetchMock)
  const run = (action: ProviderAction) =>
    configureProvider(
      {
        type: "provider-settings",
        agentDir: dir,
        providerDirs: [dir],
        action,
      },
      { notify: vi.fn(), prompt: vi.fn() }
    )
  try {
    await writeFile(
      join(dir, "auth.json"),
      JSON.stringify({
        "opencode-go": { type: "api_key", key: "fake-opencode-go" },
      })
    )
    const { runtime } = await providerRuntime(dir, [dir])
    await vi.waitFor(
      () =>
        expect(
          runtime
            .getModels("opencode-go")
            .some((m) => m.id === "muse-ember-1.1")
        ).toBe(true),
      { timeout: 15000, interval: 50 }
    )
    const catalogCall = (url: string) =>
      url.includes("/api/models/providers/opencode-go")
    expect(requests.some(catalogCall)).toBe(true)
    const stored = JSON.parse(
      await readFile(join(dir, "models-store.json"), "utf8")
    ) as Record<string, { etag?: string; models: { id: string }[] }>
    expect(stored["opencode-go"]?.etag).toBe('"catalog-1"')
    expect(
      stored["opencode-go"]?.models.some((m) => m.id === "muse-ember-1.1")
    ).toBe(true)
    expect(
      runtime
        .getModels("opencode-go")
        .some((m) => m.id === "muse-ember-1.1-free")
    ).toBe(true)
    failures = 3
    const before = requests.length
    const refreshed = await run({ type: "refresh" })
    expect(refreshed.error).toBeUndefined()
    expect(requests.length).toBeGreaterThan(before)
    expect(
      refreshed.providers
        .find((p) => p.id === "opencode-go")
        ?.models.includes("muse-ember-1.1")
    ).toBe(true)
  } finally {
    vi.unstubAllGlobals()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)

it("inherits custom providers, ignored list and model defaults only from the designated production dir", async () => {
  // As above: no network assertions here, so suppress the background
  // catalog refresh instead of letting it race the temp-root cleanup.
  vi.stubEnv("PI_OFFLINE", "1")
  const root = await mkdtemp(join(tmpdir(), "providers-inherit-"))
  const dev = join(root, "dev"),
    prod = join(root, "prod"),
    pi = join(root, "pi")
  const env = "EIDOS_LITE_INHERITED_MODEL_DIR"
  const customFor = (baseUrl: string, model: string) =>
    "lite-" +
    createHash("sha256")
      .update(JSON.stringify({ baseUrl, model }))
      .digest("hex")
      .slice(0, 16)
  const cred = (baseUrl: string, model: string, key: string) => ({
    type: "api_key",
    key,
    liteModel: { baseUrl, model },
  })
  const prodId = customFor("https://prod.example/v1", "prod-model")
  const piId = customFor("https://pi.example/v1", "pi-model")
  try {
    await mkdir(prod, { recursive: true })
    await mkdir(pi, { recursive: true })
    await mkdir(dev, { recursive: true })
    await writeFile(
      join(prod, "auth.json"),
      JSON.stringify({
        [prodId]: cred("https://prod.example/v1", "prod-model", "prod-secret"),
        openai: { type: "api_key", key: "prod-openai" },
      })
    )
    await writeFile(
      join(pi, "auth.json"),
      JSON.stringify({
        [piId]: cred("https://pi.example/v1", "pi-model", "pi-secret"),
      })
    )
    await writeFile(join(dev, "auth.json"), "{}")
    await writeFile(
      join(prod, "ignored-providers.json"),
      JSON.stringify(["openai", piId])
    )
    await writeFile(
      join(prod, "image-model.json"),
      JSON.stringify("openai/prod-image")
    )
    await writeFile(
      join(prod, "classifier-model.json"),
      JSON.stringify("openai/prod-classifier")
    )
    // Without the opt-in env, neither custom provider is registered.
    delete process.env[env]
    let runtime = (await providerRuntime(dev, [dev, prod, pi])).runtime
    expect(
      runtime.getAvailableSnapshot().some((m) => m.id === "prod-model")
    ).toBe(false)
    expect(
      runtime.getAvailableSnapshot().some((m) => m.id === "pi-model")
    ).toBe(false)
    // Opt-in: prod custom provider inherited, plain pi one is not.
    process.env[env] = prod
    const inheritedRuntime = await providerRuntime(dev, [dev, prod, pi])
    runtime = inheritedRuntime.runtime
    expect(
      runtime.getAvailableSnapshot().some((m) => m.id === "prod-model")
    ).toBe(true)
    expect(
      runtime.getAvailableSnapshot().some((m) => m.id === "pi-model")
    ).toBe(false)
    expect(inheritedRuntime.custom.has(prodId)).toBe(true)
    expect(inheritedRuntime.custom.has(piId)).toBe(false)
    // Prod ignored list loads; prod-sourced credentials stay usable, but
    // providers from other directories (pi) are still ignored by it.
    expect(inheritedRuntime.isIgnored("openai")).toBe(false)
    expect(inheritedRuntime.isIgnored(piId)).toBe(true)
    expect(inheritedRuntime.ignored.has("openai")).toBe(true)
    // Prod auth listed (prod is in dirs) and not copied into dev auth.json.
    expect(inheritedRuntime.sources.get("openai")?.read).toBeDefined()
    expect(JSON.parse(await readFile(join(dev, "auth.json"), "utf8"))).toEqual(
      {}
    )
    // Model defaults fall back to prod only when local files are missing.
    const images = new Map([["openai/prod-image", {}]])
    expect(await defaultCapabilityModel(dev, images, "image")).toBe(
      "openai/prod-image"
    )
    const classifiers = new Map([["openai/prod-classifier", {}]])
    expect(await defaultCapabilityModel(dev, classifiers, "classifier")).toBe(
      "openai/prod-classifier"
    )
    // A local ignored list wins over prod's.
    await writeFile(
      join(dev, "ignored-providers.json"),
      JSON.stringify(["deepseek"])
    )
    const localIgnored = await providerRuntime(dev, [dev, prod, pi])
    expect(localIgnored.ignored.has("deepseek")).toBe(true)
    expect(localIgnored.ignored.has("openai")).toBe(false)
    // A local image-model preference wins over prod's.
    await writeFile(
      join(dev, "image-model.json"),
      JSON.stringify("openai/local-image")
    )
    const localImages = new Map([
      ["openai/local-image", {}],
      ["openai/prod-image", {}],
    ])
    expect(await defaultCapabilityModel(dev, localImages, "image")).toBe(
      "openai/local-image"
    )
    // Env pointing outside the supplied dirs grants nothing.
    process.env[env] = pi
    const piEnvRuntime = await providerRuntime(dev, [dev, prod, pi])
    expect(
      piEnvRuntime.runtime
        .getAvailableSnapshot()
        .some((m) => m.id === "prod-model")
    ).toBe(false)
    expect(piEnvRuntime.ignored.has("openai")).toBe(false)
  } finally {
    delete process.env[env]
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
