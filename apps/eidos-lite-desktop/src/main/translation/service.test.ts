import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

const harness = vi.hoisted(() => ({ userDataDir: "" }))

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name !== "userData") throw new Error(`unexpected path ${name}`)
      return harness.userDataDir
    },
  },
}))

import type { TranslationRequest } from "../../shared/translation"
import {
  TranslationModelCache,
  gitBlobSha1,
  translationModelFileNames,
} from "./assets"
import type { TranslationWorkerData } from "./inference"
import {
  MAX_TRANSLATION_TEXT_CHARS,
  TranslationService,
  translateLocal,
  type TranslationWorkerFactory,
  type TranslationWorkerLike,
} from "./service"

type FakeBehavior = "echo" | "fail" | "hang" | "error"

class FakeWorker implements TranslationWorkerLike {
  terminated = false
  readonly received: string[] = []
  private readonly messageListeners = new Set<(message: unknown) => void>()
  private readonly errorListeners = new Set<(error: unknown) => void>()
  private readonly exitListeners = new Set<(code: number) => void>()

  constructor(
    readonly data: TranslationWorkerData,
    private behavior: FakeBehavior
  ) {}

  setBehavior(behavior: FakeBehavior): void {
    this.behavior = behavior
  }

  postMessage(message: { text: string }): void {
    this.received.push(message.text)
    if (this.behavior === "echo") {
      queueMicrotask(() =>
        this.emitMessage({ ok: true, text: `<${message.text}>` })
      )
    } else if (this.behavior === "fail") {
      queueMicrotask(() => this.emitMessage({ ok: false }))
    } else if (this.behavior === "error") {
      queueMicrotask(() => this.emitError(new Error("worker died")))
    }
  }

  emitMessage(message: unknown): void {
    for (const listener of [...this.messageListeners]) listener(message)
  }

  emitError(error: unknown): void {
    for (const listener of [...this.errorListeners]) listener(error)
  }

  terminate(): number {
    this.terminated = true
    return 0
  }

  onMessage(listener: (message: unknown) => void): () => void {
    this.messageListeners.add(listener)
    return () => {
      this.messageListeners.delete(listener)
    }
  }

  onError(listener: (error: unknown) => void): () => void {
    this.errorListeners.add(listener)
    return () => {
      this.errorListeners.delete(listener)
    }
  }

  onExit(listener: (code: number) => void): () => void {
    this.exitListeners.add(listener)
    return () => {
      this.exitListeners.delete(listener)
    }
  }
}

const tempDirs: string[] = []
const services: TranslationService[] = []

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-translate-svc-"))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.dispose()))
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
})

async function makeService(
  options: {
    enabled?: boolean
    behavior?: FakeBehavior
    populateCache?: boolean
    requestTimeoutMs?: number
    maxConcurrentWorkers?: number
  } = {}
): Promise<{
  service: TranslationService
  workers: FakeWorker[]
  cacheDir: string
  wasmPath: string
  setBehavior: (behavior: FakeBehavior) => void
}> {
  const dir = await tempDir()
  const cacheDir = path.join(dir, "models")
  const wasmPath = path.join(dir, "tinytranslate.wasm")
  await fs.mkdir(cacheDir, { recursive: true })
  await fs.writeFile(wasmPath, Buffer.from("wasm"))
  const hashes: Record<string, string> = {}
  for (const name of translationModelFileNames("en", "zh")) {
    const content = Buffer.from(`pack:${name}`)
    hashes[name] = gitBlobSha1(content)
    if (options.populateCache !== false) {
      await fs.writeFile(path.join(cacheDir, name), content)
    }
  }
  const workers: FakeWorker[] = []
  let currentBehavior: FakeBehavior = options.behavior ?? "echo"
  const factory: TranslationWorkerFactory = (data) => {
    const worker = new FakeWorker(data, currentBehavior)
    workers.push(worker)
    return worker
  }
  const service = new TranslationService({
    enabled: options.enabled ?? true,
    models: new TranslationModelCache({ cacheDir, hashes }),
    wasmPath,
    workerFactory: factory,
    requestTimeoutMs: options.requestTimeoutMs ?? 50,
    maxConcurrentWorkers: options.maxConcurrentWorkers ?? 2,
  })
  services.push(service)
  return {
    service,
    workers,
    cacheDir,
    wasmPath,
    setBehavior: (behavior) => {
      currentBehavior = behavior
    },
  }
}

const REQUEST: TranslationRequest = {
  source: "en",
  target: "zh",
  text: "hello",
  download: false,
}

describe("TranslationService", () => {
  it("checks the configured pair without starting inference or leaking cache paths", async () => {
    for (const populateCache of [true, false]) {
      const { service, workers } = await makeService({ populateCache })
      expect(
        await service.prepareModels({
          source: "en",
          target: "zh",
          download: false,
        })
      ).toEqual(
        populateCache ? { ok: true } : { ok: false, error: "download-required" }
      )
      expect(workers).toHaveLength(0)
    }
  })
  it("module-level translateLocal does not re-read preferences (IPC owns the gate)", async () => {
    harness.userDataDir = await tempDir()
    const wasmPath = path.join(harness.userDataDir, "tinytranslate.wasm")
    await fs.writeFile(wasmPath, Buffer.from("wasm"))
    const previousWasmEnv = process.env.EIDOS_TINYTRANSLATE_WASM
    process.env.EIDOS_TINYTRANSLATE_WASM = wasmPath
    try {
      // No preferences.json exists, yet the default service proceeds: the
      // IPC layer has already enforced experimentalTranslation, and the
      // empty cache with download:false surfaces as download-required.
      await expect(translateLocal(REQUEST)).resolves.toEqual({
        ok: false,
        error: "download-required",
      })
    } finally {
      if (previousWasmEnv === undefined) {
        delete process.env.EIDOS_TINYTRANSLATE_WASM
      } else {
        process.env.EIDOS_TINYTRANSLATE_WASM = previousWasmEnv
      }
    }
  })

  it("returns disabled when not enabled", async () => {
    const { service, workers } = await makeService({ enabled: false })
    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: false,
      error: "disabled",
    })
    expect(workers).toHaveLength(0)
  })

  it("rejects invalid requests", async () => {
    const { service } = await makeService()
    const invalid: TranslationRequest[] = [
      { ...REQUEST, text: "" },
      { ...REQUEST, source: "xx" },
      { ...REQUEST, target: "EN" },
      { ...REQUEST, source: "en", target: "en" },
      { ...REQUEST, text: "a".repeat(MAX_TRANSLATION_TEXT_CHARS + 1) },
    ]
    for (const request of invalid) {
      await expect(service.translateLocal(request)).resolves.toEqual({
        ok: false,
        error: "invalid",
      })
    }
    await expect(
      service.translateLocal({
        ...REQUEST,
        download: "yes" as unknown as boolean,
      })
    ).resolves.toEqual({ ok: false, error: "invalid" })
  })

  it("passes whitespace-only text through without a worker", async () => {
    const { service, workers } = await makeService()
    await expect(
      service.translateLocal({ ...REQUEST, text: "  \n" })
    ).resolves.toEqual({ ok: true, text: "  \n" })
    expect(workers).toHaveLength(0)
  })

  it("reports download-required when shards are missing and download is false", async () => {
    const { service, workers } = await makeService({
      populateCache: false,
    })
    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: false,
      error: "download-required",
    })
    expect(workers).toHaveLength(0)
  })

  it("translates through a pooled worker and reuses it for the same pair", async () => {
    const { service, workers, cacheDir, wasmPath } = await makeService()
    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: true,
      text: "<hello>",
    })
    expect(workers).toHaveLength(1)
    expect(workers[0]?.data).toEqual({
      wasmPath,
      modelDir: cacheDir,
      source: "en",
      target: "zh",
    })

    // A warm pair must not touch the disk cache on subsequent paragraphs.
    await fs.rename(cacheDir, cacheDir + "-moved")
    await expect(
      service.translateLocal({ ...REQUEST, text: "again" })
    ).resolves.toEqual({ ok: true, text: "<again>" })
    expect(workers).toHaveLength(1)
    expect(workers[0]?.received).toEqual(["hello", "again"])
    expect(workers[0]?.terminated).toBe(false)
  })

  it("returns busy at the concurrency cap instead of queueing", async () => {
    const { service, workers } = await makeService({
      behavior: "hang",
      maxConcurrentWorkers: 1,
      requestTimeoutMs: 5_000,
    })
    const first = service.translateLocal(REQUEST)
    // Let the first request reach the worker.
    await vi.waitFor(() => expect(workers[0]?.received).toEqual(["hello"]))

    await expect(
      service.translateLocal({ ...REQUEST, text: "second" })
    ).resolves.toEqual({ ok: false, error: "busy" })

    workers[0]?.emitMessage({ ok: true, text: "done" })
    await expect(first).resolves.toEqual({ ok: true, text: "done" })
  })

  it("fails and recycles the worker on an {ok:false} reply", async () => {
    const { service, workers, setBehavior } = await makeService({
      behavior: "fail",
    })
    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: false,
      error: "failed",
    })
    expect(workers[0]?.terminated).toBe(true)

    setBehavior("echo")
    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: true,
      text: "<hello>",
    })
    expect(workers).toHaveLength(2)
  })

  it("fails when the worker errors", async () => {
    const { service, workers } = await makeService({ behavior: "error" })
    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: false,
      error: "failed",
    })
    expect(workers[0]?.terminated).toBe(true)
  })

  it("times out a hanging worker and terminates it", async () => {
    const { service, workers } = await makeService({
      behavior: "hang",
      requestTimeoutMs: 20,
    })
    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: false,
      error: "failed",
    })
    expect(workers[0]?.terminated).toBe(true)
  })

  it("recycles idle workers after the idle timeout", async () => {
    const dir = await tempDir()
    const cacheDir = path.join(dir, "models")
    const wasmPath = path.join(dir, "tinytranslate.wasm")
    await fs.mkdir(cacheDir, { recursive: true })
    await fs.writeFile(wasmPath, Buffer.from("wasm"))
    const hashes: Record<string, string> = {}
    for (const name of translationModelFileNames("en", "zh")) {
      const content = Buffer.from(`pack:${name}`)
      hashes[name] = gitBlobSha1(content)
      await fs.writeFile(path.join(cacheDir, name), content)
    }
    const workers: FakeWorker[] = []
    const service = new TranslationService({
      enabled: true,
      models: new TranslationModelCache({ cacheDir, hashes }),
      wasmPath,
      idleTimeoutMs: 30,
      workerFactory: (data) => {
        const worker = new FakeWorker(data, "echo")
        workers.push(worker)
        return worker
      },
    })
    services.push(service)

    await expect(service.translateLocal(REQUEST)).resolves.toEqual({
      ok: true,
      text: "<hello>",
    })
    await vi.waitFor(() => expect(workers[0]?.terminated).toBe(true))
  })
})
