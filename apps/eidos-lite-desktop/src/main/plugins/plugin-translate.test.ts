import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { encodePackage } from "@eidos.space/plugin-runtime/package"
import type { PluginManifest } from "@eidos.space/plugin-sdk"
import {
  executionReview,
  grantReviewedExecution,
} from "./plugin-execution-consent"
import { PluginService, type PluginDocumentSession } from "./plugin-service"
import { PluginStore } from "./plugin-store"
import {
  TranslationModelCache,
  gitBlobSha1,
  translationModelFileNames,
} from "../translation/assets"
import type { TranslationWorkerData } from "../translation/inference"
import {
  MAX_TRANSLATION_TEXT_CHARS,
  configureTranslationService,
  type TranslationService,
  type TranslationWorkerLike,
} from "../translation/service"

class FakeWorker implements TranslationWorkerLike {
  readonly received: string[] = []
  private readonly messageListeners = new Set<(message: unknown) => void>()

  constructor(readonly data: TranslationWorkerData) {}

  postMessage(message: { text: string }): void {
    this.received.push(message.text)
    queueMicrotask(() => {
      for (const listener of [...this.messageListeners])
        listener({ ok: true, text: `translated:${message.text}` })
    })
  }

  terminate(): number {
    return 0
  }

  onMessage(listener: (message: unknown) => void): () => void {
    this.messageListeners.add(listener)
    return () => {
      this.messageListeners.delete(listener)
    }
  }

  onError(): () => void {
    return () => {}
  }

  onExit(): () => void {
    return () => {}
  }
}

function translateManifest(
  overrides: Partial<PluginManifest> = {}
): PluginManifest {
  return {
    apiVersion: 1,
    requires: { pluginApi: "3.25.0" },
    id: "example.translate",
    name: "Translate",
    version: "1.0.0",
    ai: ["translate"],
    views: [
      {
        id: "home",
        title: "Home",
        kind: "page",
        entry: "./main.ts",
      },
    ],
    placements: [{ location: "navigation", view: "home" }],
    ...overrides,
  }
}

describe("PluginService local translation", () => {
  const dirs: string[] = []
  const pluginServices: PluginService[] = []
  const translationServices: TranslationService[] = []

  afterEach(async () => {
    for (const service of pluginServices.splice(0)) service.dispose()
    for (const service of translationServices.splice(0)) {
      await service.dispose()
    }
    for (const dir of dirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  async function setup(
    options: {
      manifest?: PluginManifest
      approve?: boolean
      translationEnabled?: boolean
      populateCache?: boolean
    } = {}
  ) {
    const dir = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "eidos-plugin-translate-"))
    )
    dirs.push(dir)
    const storeDir = path.join(dir, "store")
    const spaceRoot = path.join(dir, "space")
    const cacheDir = path.join(dir, "models")
    const wasmPath = path.join(dir, "tinytranslate.wasm")
    await fs.mkdir(spaceRoot, { recursive: true })
    await fs.mkdir(cacheDir, { recursive: true })
    await fs.writeFile(wasmPath, Buffer.from("wasm"))

    const hashes: Record<string, string> = {}
    for (const name of [
      ...translationModelFileNames("en", "zh"),
      ...translationModelFileNames("en", "ja"),
    ]) {
      const content = Buffer.from(`model:${name}`)
      hashes[name] = gitBlobSha1(content)
      if (options.populateCache !== false) {
        await fs.writeFile(path.join(cacheDir, name), content)
      }
    }

    let fetchCalls = 0
    const fetchImpl: typeof fetch = async () => {
      fetchCalls++
      throw new Error("Unexpected translation model download")
    }
    const workers: FakeWorker[] = []
    const translation = configureTranslationService({
      enabled: true,
      models: new TranslationModelCache({
        cacheDir,
        hashes,
        fetchImpl,
      }),
      wasmPath,
      workerFactory: (data) => {
        const worker = new FakeWorker(data)
        workers.push(worker)
        return worker
      },
    })
    translationServices.push(translation)

    const manifest = options.manifest ?? translateManifest()
    const store = new PluginStore(storeDir)
    const hash = await store.install(
      encodePackage(manifest, {
        "./main.ts": "export default function mount() {}",
      }),
      "space-a"
    )
    await store.enable(manifest.id, true, "space-a")
    if (options.approve !== false) {
      const review = await executionReview(manifest, hash)
      await grantReviewedExecution(store, manifest, hash, "space-a", review)
    }

    let translationEnabled = options.translationEnabled ?? true
    const service = new PluginService(
      store,
      undefined,
      undefined,
      undefined,
      () => true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => translationEnabled
    )
    pluginServices.push(service)

    const session: PluginDocumentSession = {
      canonical: { id: "space-a", root: spaceRoot },
      previewTextFile: vi.fn(),
      saveTextFile: vi.fn(),
    }
    const openTicket = async () =>
      (await service.openPage(1, session, `${manifest.id}/home`)).instance!
        .ticket
    const ticket = await openTicket()
    let sequence = 0
    const rpc = (method: string, params: unknown, activeTicket = ticket) =>
      service.request(1, session, activeTicket, {
        protocol: "eidos-plugin",
        apiVersion: 1,
        id: `translate-${++sequence}`,
        method,
        params,
      })

    return {
      manifest,
      store,
      service,
      translation,
      workers,
      rpc,
      openTicket,
      fetchCalls: () => fetchCalls,
      setTranslationEnabled: (value: boolean) => {
        translationEnabled = value
      },
    }
  }

  it("denies both RPCs until translate is declared and approved for the Space", async () => {
    const unapproved = await setup({ approve: false })
    expect(
      (
        await unapproved.rpc("ai.translationStatus", {
          source: "en",
          target: "zh",
        })
      ).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    expect(
      (
        await unapproved.rpc("ai.translate", {
          source: "en",
          target: "zh",
          text: "hello",
        })
      ).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    expect(unapproved.workers).toHaveLength(0)
    expect(unapproved.fetchCalls()).toBe(0)

    const otherAi = await setup({
      manifest: translateManifest({ ai: ["classify"] }),
    })
    for (const [method, params] of [
      ["ai.translationStatus", { source: "en", target: "zh" }],
      ["ai.translate", { source: "en", target: "zh", text: "hello" }],
    ] as const) {
      expect((await otherAi.rpc(method, params)).response).toMatchObject({
        error: { code: "PERMISSION_DENIED" },
      })
    }
    expect(otherAi.workers).toHaveLength(0)
    expect(otherAi.fetchCalls()).toBe(0)
  })

  it("returns status and translation through direct payloads without downloading", async () => {
    const { rpc, translation, workers, fetchCalls } = await setup()
    const ensureModels = vi.spyOn(translation.modelCache, "ensureModels")

    expect(
      (await rpc("ai.translationStatus", { source: "en", target: "zh" }))
        .response
    ).toMatchObject({ result: { status: "ready" } })
    expect(ensureModels).toHaveBeenCalledWith({
      source: "en",
      target: "zh",
      download: false,
    })
    expect(workers).toHaveLength(0)

    expect(
      (await rpc("ai.translate", { source: "en", target: "zh", text: "hello" }))
        .response
    ).toMatchObject({ result: { text: "translated:hello" } })
    expect(ensureModels).toHaveBeenCalledWith({
      source: "en",
      target: "zh",
      download: false,
    })
    expect(workers).toHaveLength(1)
    expect(workers[0]?.received).toEqual(["hello"])
    expect(fetchCalls()).toBe(0)
    expect(
      ensureModels.mock.calls.every(([request]) => request.download === false)
    ).toBe(true)
  })

  it("validates translation and status payloads before invoking the service", async () => {
    const { rpc, translation, fetchCalls } = await setup()
    const ensureModels = vi.spyOn(translation.modelCache, "ensureModels")

    for (const params of [
      { source: "en", target: "en" },
      { source: "xx", target: "zh" },
      { source: "en", target: "zh", text: "hello" },
      { source: "en" },
    ]) {
      expect(
        (await rpc("ai.translationStatus", params)).response
      ).toMatchObject({ error: { code: "INVALID_REQUEST" } })
    }
    for (const params of [
      { source: "en", target: "en", text: "hello" },
      { source: "xx", target: "zh", text: "hello" },
      { source: "en", target: "zh", text: "" },
      {
        source: "en",
        target: "zh",
        text: "a".repeat(MAX_TRANSLATION_TEXT_CHARS + 1),
      },
      { source: "en", target: "zh", text: "hello", signal: {} },
      { source: "en", target: "zh", text: "hello", download: true },
    ]) {
      expect((await rpc("ai.translate", params)).response).toMatchObject({
        error: { code: "INVALID_REQUEST" },
      })
    }
    expect(ensureModels).not.toHaveBeenCalled()
    expect(fetchCalls()).toBe(0)
  })

  it("uses the live preference, rejects disabled translation, and revokes access", async () => {
    const {
      rpc,
      openTicket,
      manifest,
      store,
      translation,
      setTranslationEnabled,
    } = await setup({ translationEnabled: false })
    const ensureModels = vi.spyOn(translation.modelCache, "ensureModels")

    expect(
      (await rpc("ai.translationStatus", { source: "en", target: "zh" }))
        .response
    ).toMatchObject({ result: { status: "disabled" } })
    expect(
      (
        await rpc("ai.translate", {
          source: "en",
          target: "zh",
          text: "hello",
        })
      ).response
    ).toMatchObject({ error: { code: "DEPENDENCY_MISSING" } })
    expect(ensureModels).not.toHaveBeenCalled()

    setTranslationEnabled(true)
    expect(
      (await rpc("ai.translationStatus", { source: "en", target: "zh" }))
        .response
    ).toMatchObject({ result: { status: "ready" } })
    expect(
      (await rpc("ai.translate", { source: "en", target: "zh", text: "hello" }))
        .response
    ).toMatchObject({ result: { text: "translated:hello" } })

    await store.enable(manifest.id, false, "space-a")
    expect(
      (await rpc("ai.translationStatus", { source: "en", target: "zh" }))
        .response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    expect(
      (await rpc("ai.translate", { source: "en", target: "zh", text: "again" }))
        .response
    ).toMatchObject({ error: { code: "INSTANCE_CLOSED" } })

    await store.enable(manifest.id, true, "space-a")
    const reopened = await openTicket()
    expect(
      (
        await rpc(
          "ai.translationStatus",
          { source: "en", target: "zh" },
          reopened
        )
      ).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  })

  it("withholds a result when access changes during inference", async () => {
    const { translation, rpc, setTranslationEnabled, store, manifest } =
      await setup()
    const request = { source: "en", target: "zh", text: "hello" }
    const translate = vi.spyOn(translation, "translateLocal")
    translate.mockImplementationOnce(async () => {
      setTranslationEnabled(false)
      return { ok: true, text: "private" }
    })
    expect((await rpc("ai.translate", request)).response).toMatchObject({
      error: { code: "DEPENDENCY_MISSING" },
    })
    setTranslationEnabled(true)
    translate.mockImplementationOnce(async () => {
      await store.enable(manifest.id, false, "space-a")
      return { ok: true, text: "private" }
    })
    expect((await rpc("ai.translate", request)).response).toMatchObject({
      error: { code: "PERMISSION_DENIED" },
    })
  })

  it("rechecks approval after looking up the language pair", async () => {
    const { translation, rpc, store, manifest } = await setup()
    vi.spyOn(translation, "prepareModels").mockImplementationOnce(async () => {
      await store.enable(manifest.id, false, "space-a")
      return { ok: true }
    })
    expect(
      (await rpc("ai.translationStatus", { source: "en", target: "zh" }))
        .response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  })

  it("reports missing models and refuses to download or fall back", async () => {
    const { rpc, translation, workers, fetchCalls } = await setup({
      populateCache: false,
    })
    const ensureModels = vi.spyOn(translation.modelCache, "ensureModels")

    expect(
      (await rpc("ai.translationStatus", { source: "en", target: "zh" }))
        .response
    ).toMatchObject({ result: { status: "download-required" } })
    expect(
      (await rpc("ai.translate", { source: "en", target: "zh", text: "hello" }))
        .response
    ).toMatchObject({ error: { code: "DEPENDENCY_MISSING" } })
    expect(ensureModels.mock.calls).toEqual([
      [{ source: "en", target: "zh", download: false }],
      [{ source: "en", target: "zh", download: false }],
    ])
    expect(fetchCalls()).toBe(0)
    expect(workers).toHaveLength(0)
  })

  it("describes local translation consent separately from cloud model access", async () => {
    const local = await executionReview(translateManifest(), "hash")
    expect(local.detail).toContain("Local translation: translate")
    expect(local.detail).not.toContain("Model access")
    expect(local.detail).not.toContain("incur charges")

    const mixed = await executionReview(
      translateManifest({ ai: ["translate", "generateImage"] }),
      "hash"
    )
    expect(mixed.detail).toContain("Local translation: translate")
    expect(mixed.detail).toContain("Model access: generateImage.")
    expect(mixed.detail).not.toContain("translate, generateImage")
  })
})
