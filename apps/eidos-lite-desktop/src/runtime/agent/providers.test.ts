import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createServer } from "node:http"
import { expect, it, vi } from "vitest"
import { recordChatSuccess } from "./provider-checks"
import { configureProvider, providerRuntime } from "./providers"
import type { ProviderAction } from "../../shared/agent/providers"

it("discovers later Pi logins alongside local keys and only removes local credentials", async () => {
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
  const fetchMock = vi.fn(async (url: string) =>
    Response.json(url.includes("googleapis") ? { models: [] } : { data: [] })
  )
  vi.stubGlobal("fetch", fetchMock)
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
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [status, probe] of [
      [401, "auth"],
      [403, "denied"],
      [404, "unsupported"],
      [429, "limited"],
      [500, "server"],
      [504, "timeout"],
    ] as const) {
      fetchMock.mockResolvedValueOnce(new Response("secret", { status }))
      expect(await run("google")).toEqual({ providers: [], probe })
    }
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { error: { details: [{ reason: "API_KEY_INVALID" }] } },
        { status: 400 }
      )
    )
    expect((await run("google")).probe).toBe("auth")
    fetchMock.mockRejectedValueOnce(new Error("secret"))
    expect(await run("google")).toEqual({ providers: [], probe: "network" })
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
