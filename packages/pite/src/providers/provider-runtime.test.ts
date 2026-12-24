import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { PiteEngine } from "../engine/pite-engine"
import { LocalAuthHost } from "../hosts/defaults/local-auth-host"
import type { ProviderAction } from "../protocol/schema"
import {
  configureProvider,
  defaultCapabilityModel,
  INHERITED_MODEL_DIR_ENV,
  inheritedModelDir,
  providerRuntime,
} from "./provider-runtime"

describe("providerRuntime remote catalog refresh", () => {
  it("refreshes the pi.dev catalog in the background and on demand", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pite-provider-catalog-"))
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
      expect(
        requests.some((url) =>
          url.includes("/api/models/providers/opencode-go")
        )
      ).toBe(true)
      const stored = JSON.parse(
        await readFile(join(dir, "models-store.json"), "utf8")
      ) as Record<string, { etag?: string; models: { id: string }[] }>
      expect(stored["opencode-go"]?.etag).toBe('"catalog-1"')
      expect(
        stored["opencode-go"]?.models.some((m) => m.id === "muse-ember-1.1")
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

  it("skips remote catalog refresh when PI_OFFLINE is set", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pite-provider-offline-"))
    const fetchMock = vi.fn(async () => Response.json([]))
    vi.stubGlobal("fetch", fetchMock)
    vi.stubEnv("PI_OFFLINE", "1")
    try {
      await writeFile(
        join(dir, "auth.json"),
        JSON.stringify({
          "opencode-go": { type: "api_key", key: "fake-opencode-go" },
        })
      )
      await providerRuntime(dir, [dir])
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("propagates background catalog refresh to PiteEngine.listModels() and emits auth/changed", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "pite-engine-catalog-"))
    const agentDir = join(homeDir, "agent")
    await mkdir(agentDir, { recursive: true })
    await writeFile(
      join(agentDir, "auth.json"),
      JSON.stringify({
        "opencode-go": { type: "api_key", key: "fake-opencode-go" },
      })
    )
    const remote = {
      id: "muse-ember-bg-2",
      name: "Muse Ember BG 2",
      api: "openai-responses",
      provider: "opencode-go",
      baseUrl: "https://opencode.ai/inference/go/v1",
      reasoning: true,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 262144,
      maxTokens: 32768,
    }
    const fetchMock = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
      return Response.json([remote], {
        headers: {
          etag: '"catalog-bg-2"',
          "last-modified": new Date(Date.now() + 60_000).toUTCString(),
        },
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    const onProvidersChanged = vi.fn()
    const engine = new PiteEngine({
      homeDir,
      hosts: {
        auth: new LocalAuthHost({
          homeDir,
          providerDirs: [agentDir],
          onProvidersChanged,
        }),
      },
    })
    const authChanges: number[] = []
    engine.subscribe((event) => {
      if (event.type === "auth/changed") authChanges.push(Date.now())
    })
    try {
      const initial = await engine.listModels()
      expect(initial.models).not.toContain("opencode-go/muse-ember-bg-2")

      await vi.waitFor(
        async () => {
          const next = await engine.listModels()
          expect(next.models).toContain("opencode-go/muse-ember-bg-2")
          expect(authChanges.length).toBeGreaterThanOrEqual(1)
          expect(onProvidersChanged).toHaveBeenCalled()
        },
        { timeout: 15000, interval: 50 }
      )
    } finally {
      await engine.shutdown()
      vi.unstubAllGlobals()
      await rm(homeDir, { recursive: true, force: true })
    }
  }, 30000)

  it("handles network failures without unhandled rejections and preserves cached models-store.json", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "pite-engine-neterr-"))
    const agentDir = join(homeDir, "agent")
    await mkdir(agentDir, { recursive: true })
    await writeFile(
      join(agentDir, "auth.json"),
      JSON.stringify({
        "opencode-go": { type: "api_key", key: "fake-opencode-go" },
      })
    )
    const cachedModel = {
      id: "cached-ember-1",
      name: "Cached Ember 1",
      api: "openai-responses",
      provider: "opencode-go",
      baseUrl: "https://opencode.ai/inference/go/v1",
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128000,
      maxTokens: 16384,
    }
    let failNetwork = false
    const fetchMock = vi.fn(async () => {
      if (failNetwork) {
        throw new TypeError("fetch failed: ECONNREFUSED")
      }
      return Response.json([cachedModel], {
        headers: {
          etag: '"cached-1"',
          "last-modified": new Date(Date.now() + 60_000).toUTCString(),
        },
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on("unhandledRejection", onUnhandled)

    // Seed models-store.json via a real refresh first
    const seeded = await providerRuntime(agentDir, [agentDir])
    await seeded.catalogRefresh

    // Now force network failure on a fresh PiteEngine
    failNetwork = true
    const engine = new PiteEngine({
      homeDir,
      hosts: {
        auth: new LocalAuthHost({
          homeDir,
          providerDirs: [agentDir],
        }),
      },
    })
    try {
      const result = await engine.listModels()
      expect(result.models).toContain("opencode-go/cached-ember-1")

      // Forced refresh with failing network also keeps cached models and doesn't throw
      const refreshed = await engine.runAuthAction({ type: "refresh" })
      expect(refreshed.error).toBeUndefined()
      expect(
        refreshed.providers
          .find((p) => p.id === "opencode-go")
          ?.models.includes("cached-ember-1")
      ).toBe(true)

      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(unhandled).toEqual([])
      const storedAfter = JSON.parse(
        await readFile(join(agentDir, "models-store.json"), "utf8")
      ) as Record<string, { models: { id: string }[] }>
      expect(
        storedAfter["opencode-go"]?.models.some(
          (m) => m.id === "cached-ember-1"
        )
      ).toBe(true)
    } finally {
      process.off("unhandledRejection", onUnhandled)
      await engine.shutdown()
      vi.unstubAllGlobals()
      await rm(homeDir, { recursive: true, force: true })
    }
  }, 30000)
})

describe("providerRuntime inherited model dir (dev opt-in)", () => {
  function customId(baseUrl: string, model: string) {
    return (
      "pite-" +
      createHash("sha256")
        .update(JSON.stringify({ baseUrl, model }))
        .digest("hex")
        .slice(0, 16)
    )
  }
  async function setup() {
    const root = await mkdtemp(join(tmpdir(), "pite-inherited-"))
    const local = join(root, "local")
    const prod = join(root, "prod")
    const pi = join(root, "pi")
    for (const d of [local, prod, pi]) await mkdir(d, { recursive: true })
    const prodCustom = customId("https://prod.example.com/v1", "prod-model")
    const piCustom = customId("https://pi.example.com/v1", "pi-model")
    await writeFile(
      join(prod, "auth.json"),
      JSON.stringify({
        openai: { type: "api_key", key: "prod-openai" },
        [prodCustom]: {
          type: "api_key",
          key: "prod-custom-key",
          piteModel: {
            baseUrl: "https://prod.example.com/v1",
            model: "prod-model",
            models: ["prod-model"],
          },
        },
      })
    )
    await writeFile(
      join(pi, "auth.json"),
      JSON.stringify({
        [piCustom]: {
          type: "api_key",
          key: "pi-custom-key",
          piteModel: {
            baseUrl: "https://pi.example.com/v1",
            model: "pi-model",
            models: ["pi-model"],
          },
        },
      })
    )
    await writeFile(
      join(local, "auth.json"),
      JSON.stringify({ anthropic: { type: "api_key", key: "local-key" } })
    )
    return { root, local, prod, pi, prodCustom, piCustom }
  }

  it("inheritedModelDir only matches env dir present in dirs (never agentDir)", async () => {
    const { root, local, prod } = await setup()
    try {
      vi.stubEnv(INHERITED_MODEL_DIR_ENV, prod)
      expect(inheritedModelDir([local, prod], local)).toBe(prod)
      expect(inheritedModelDir([local], local)).toBeUndefined()
      vi.stubEnv(INHERITED_MODEL_DIR_ENV, local)
      expect(inheritedModelDir([local, prod], local)).toBeUndefined()
      vi.stubEnv(INHERITED_MODEL_DIR_ENV, "")
      expect(inheritedModelDir([local, prod], local)).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("inherits prod custom endpoint/auth, never pi custom; local auth wins presence", async () => {
    const { root, local, prod, pi, prodCustom, piCustom } = await setup()
    vi.stubEnv("PI_OFFLINE", "1")
    vi.stubEnv(INHERITED_MODEL_DIR_ENV, prod)
    try {
      const result = await providerRuntime(local, [local, prod, pi], {
        skipBackgroundRefresh: true,
      })
      expect(result.custom.has(prodCustom)).toBe(true)
      expect(result.custom.has(piCustom)).toBe(false)
      expect(
        result.runtime.getModels(prodCustom).some((m) => m.id === "prod-model")
      ).toBe(true)
      expect(result.runtime.getModels(piCustom)).toHaveLength(0)
      expect(result.sources.get("anthropic")).toBe(result.local)
      expect(result.sources.get("openai")).not.toBe(result.local)
      // Deleting an inherited-only credential via configure is invalid and
      // must not touch prod auth.json.
      const before = await readFile(join(prod, "auth.json"), "utf8")
      const removed = await configureProvider(
        {
          agentDir: local,
          providerDirs: [local, prod, pi],
          action: { type: "remove", provider: "openai" },
        },
        { notify: vi.fn(), prompt: vi.fn() }
      )
      expect(removed.error).toBe("invalid")
      expect(await readFile(join(prod, "auth.json"), "utf8")).toBe(before)
    } finally {
      vi.unstubAllEnvs()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("custom endpoint from plain pi dir is not inherited without env match", async () => {
    const { root, local, pi, piCustom } = await setup()
    vi.stubEnv("PI_OFFLINE", "1")
    try {
      const result = await providerRuntime(local, [local, pi], {
        skipBackgroundRefresh: true,
      })
      expect(result.custom.has(piCustom)).toBe(false)
      expect(result.runtime.getModels(piCustom)).toHaveLength(0)
    } finally {
      vi.unstubAllEnvs()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("ignored-providers: local file wins, otherwise prod list; local creds unaffected", async () => {
    const { root, local, prod, pi } = await setup()
    vi.stubEnv("PI_OFFLINE", "1")
    vi.stubEnv(INHERITED_MODEL_DIR_ENV, prod)
    try {
      await writeFile(
        join(prod, "ignored-providers.json"),
        JSON.stringify(["openai"])
      )
      const fromProd = await providerRuntime(local, [local, prod, pi], {
        skipBackgroundRefresh: true,
      })
      // Prod-fallback list must not ignore prod's own credentials.
      expect(fromProd.isIgnored("openai")).toBe(false)
      expect(fromProd.isIgnored("anthropic")).toBe(false)

      await writeFile(
        join(local, "ignored-providers.json"),
        JSON.stringify(["anthropic"])
      )
      const fromLocal = await providerRuntime(local, [local, prod, pi], {
        skipBackgroundRefresh: true,
      })
      expect(fromLocal.isIgnored("openai")).toBe(false)
      // Existing semantics: providers sourced locally are never ignored.
      expect(fromLocal.isIgnored("anthropic")).toBe(false)

      // A dev-local ignored list may ignore prod credentials.
      await writeFile(
        join(local, "ignored-providers.json"),
        JSON.stringify(["openai"])
      )
      const localIgnoresProd = await providerRuntime(local, [local, prod, pi], {
        skipBackgroundRefresh: true,
      })
      expect(localIgnoresProd.isIgnored("openai")).toBe(true)
    } finally {
      vi.unstubAllEnvs()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("image/classifier preference falls back to prod only when local file absent", async () => {
    const { root, local, prod } = await setup()
    vi.stubEnv(INHERITED_MODEL_DIR_ENV, prod)
    try {
      const catalog = new Map([
        ["openai/img-1", {}],
        ["openai/cls-1", {}],
      ])
      await writeFile(
        join(prod, "image-model.json"),
        JSON.stringify("openai/img-1")
      )
      await writeFile(
        join(prod, "classifier-model.json"),
        JSON.stringify("openai/cls-1")
      )
      expect(
        await defaultCapabilityModel(local, catalog, "image", [local, prod])
      ).toBe("openai/img-1")
      expect(
        await defaultCapabilityModel(local, catalog, "classifier", [
          local,
          prod,
        ])
      ).toBe("openai/cls-1")
      // Local file present (even if stale) wins and blocks fallback.
      await writeFile(
        join(local, "image-model.json"),
        JSON.stringify("openai/missing")
      )
      expect(
        await defaultCapabilityModel(local, catalog, "image", [local, prod])
      ).toBeUndefined()
      // Without opt-in env, no fallback.
      await rm(join(local, "image-model.json"))
      vi.stubEnv(INHERITED_MODEL_DIR_ENV, "")
      expect(
        await defaultCapabilityModel(local, catalog, "image", [local, prod])
      ).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
      await rm(root, { recursive: true, force: true })
    }
  })
})
