import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Worker } from "node:worker_threads"
import { app } from "electron"
import {
  TRANSLATION_LANGUAGES,
  type TranslationRequest,
  type TranslationModelsRequest,
  type TranslationResult,
} from "../../shared/translation"
import {
  TranslationModelCache,
  defaultTranslationModelCacheDir,
  resolveTinyTranslateWasmPath,
  type TranslationProgressListener,
} from "./assets"
import { systemProxyFetch } from "../system-fetch"
import {
  MAX_TRANSLATION_INPUT_CHARS,
  type TranslationWorkerData,
} from "./inference"

export const MAX_CONCURRENT_TRANSLATION_WORKERS = 2
export const TRANSLATION_REQUEST_TIMEOUT_MS = 120_000
export const TRANSLATION_WORKER_IDLE_TIMEOUT_MS = 300_000
export const MAX_TRANSLATION_TEXT_CHARS = MAX_TRANSLATION_INPUT_CHARS

const LANGUAGES: ReadonlySet<string> = new Set(TRANSLATION_LANGUAGES)

export interface TranslationWorkerResponseLike {
  ok: boolean
  text?: unknown
}

/**
 * Minimal structural view of a translation worker, satisfied by the
 * adapter over `node:worker_threads` and by test doubles. Listener
 * registration returns an unsubscribe function.
 */
export interface TranslationWorkerLike {
  postMessage(message: { text: string }): void
  terminate(): Promise<number> | number | void
  onMessage(listener: (message: unknown) => void): () => void
  onError(listener: (error: unknown) => void): () => void
  onExit(listener: (code: number) => void): () => void
}

export type TranslationWorkerFactory = (
  data: TranslationWorkerData
) => TranslationWorkerLike

export type TranslationEnabledPredicate =
  | boolean
  | (() => boolean | Promise<boolean>)

export interface TranslationServiceOptions {
  /** Defaults to false: translation is experimental and opt-in. */
  enabled?: TranslationEnabledPredicate
  /** Injected model cache (tests); otherwise built from the dirs below. */
  models?: TranslationModelCache
  cacheDir?: string
  userDataDir?: string
  fetchImpl?: typeof fetch
  wasmPath?: string
  workerPath?: string
  workerFactory?: TranslationWorkerFactory
  maxConcurrentWorkers?: number
  requestTimeoutMs?: number
  idleTimeoutMs?: number
}

interface WorkerEntry {
  pairKey: string
  worker: TranslationWorkerLike
  busy: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  disposed: boolean
}

function defaultWorkerFactory(workerPath: string): TranslationWorkerFactory {
  return (workerData) => {
    // ESM equivalent of path.join(__dirname, "translation-worker.js")
    // unless a path was injected for tests/packaging checks.
    const worker = new Worker(workerPath, { workerData })
    return {
      postMessage: (message) => worker.postMessage(message),
      terminate: () => worker.terminate(),
      onMessage: (listener) => {
        const handler = (message: unknown) => listener(message)
        worker.on("message", handler)
        return () => {
          worker.off("message", handler)
        }
      },
      onError: (listener) => {
        const handler = (error: Error) => listener(error)
        worker.on("error", handler)
        return () => {
          worker.off("error", handler)
        }
      },
      onExit: (listener) => {
        const handler = (code: number) => listener(code)
        worker.on("exit", handler)
        return () => {
          worker.off("exit", handler)
        }
      },
    }
  }
}

function defaultWorkerPath(): string {
  return path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "translation-worker.js"
  )
}

function isValidRequest(request: unknown): request is TranslationRequest {
  if (typeof request !== "object" || request === null) return false
  const candidate = request as Partial<TranslationRequest>
  return (
    typeof candidate.source === "string" &&
    typeof candidate.target === "string" &&
    LANGUAGES.has(candidate.source) &&
    LANGUAGES.has(candidate.target) &&
    candidate.source !== candidate.target &&
    typeof candidate.text === "string" &&
    candidate.text.length > 0 &&
    candidate.text.length <= MAX_TRANSLATION_TEXT_CHARS &&
    typeof candidate.download === "boolean"
  )
}

/**
 * Experimental local translation service.
 *
 * Requests run in persistent `node:worker_threads` workers keyed by
 * language pair (one in-flight request per worker, bounded concurrency,
 * idle workers recycled after a timeout). Model shards are ensured
 * through {@link TranslationModelCache}; text is only ever handed to the
 * local worker and never leaves the device. Callers gate the feature on
 * the experimental preference; the service also fails closed unless its
 * `enabled` predicate allows the request.
 */
export class TranslationService {
  private readonly enabled: TranslationEnabledPredicate
  private readonly models: TranslationModelCache
  private readonly wasmPathOption: string | undefined
  private readonly workerFactory: TranslationWorkerFactory
  private readonly maxConcurrentWorkers: number
  private readonly requestTimeoutMs: number
  private readonly idleTimeoutMs: number
  private readonly workers = new Set<WorkerEntry>()
  private resolvedWasmPath: string | null = null

  constructor(options: TranslationServiceOptions = {}) {
    this.enabled = options.enabled ?? false
    if (options.models) {
      this.models = options.models
    } else if (options.cacheDir) {
      this.models = new TranslationModelCache({
        cacheDir: options.cacheDir,
        fetchImpl: options.fetchImpl,
      })
    } else if (options.userDataDir) {
      this.models = new TranslationModelCache({
        cacheDir: defaultTranslationModelCacheDir(options.userDataDir),
        fetchImpl: options.fetchImpl,
      })
    } else {
      throw new Error(
        "TranslationService requires models, cacheDir or userDataDir"
      )
    }
    this.wasmPathOption = options.wasmPath
    this.workerFactory =
      options.workerFactory ??
      defaultWorkerFactory(options.workerPath ?? defaultWorkerPath())
    this.maxConcurrentWorkers =
      options.maxConcurrentWorkers ?? MAX_CONCURRENT_TRANSLATION_WORKERS
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? TRANSLATION_REQUEST_TIMEOUT_MS
    this.idleTimeoutMs =
      options.idleTimeoutMs ?? TRANSLATION_WORKER_IDLE_TIMEOUT_MS
  }

  get modelCache(): TranslationModelCache {
    return this.models
  }

  async prepareModels(
    request: TranslationModelsRequest,
    onProgress?: TranslationProgressListener
  ) {
    const result = onProgress
      ? await this.models.ensureModels(request, onProgress)
      : await this.models.ensureModels(request)
    return result.ok ? { ok: true as const } : result
  }

  async translateLocal(
    request: TranslationRequest
  ): Promise<TranslationResult> {
    let enabled = false
    try {
      enabled =
        typeof this.enabled === "function" ? await this.enabled() : this.enabled
    } catch {
      enabled = false
    }
    if (!enabled) return { ok: false, error: "disabled" }
    if (!isValidRequest(request)) return { ok: false, error: "invalid" }

    if (request.text.trim() === "") {
      return { ok: true, text: request.text }
    }

    // A loaded worker already owns the verified models. Avoid reading the
    // entire language pair again for every paragraph of the same document.
    const loaded = this.takeIdleWorker(request.source, request.target)
    if (loaded) return this.runOnWorker(loaded, request.text)
    const wasmPath = await this.resolveWasmPath()
    if (!wasmPath) return { ok: false, error: "failed" }

    const ensured = await this.models.ensureModels({
      source: request.source,
      target: request.target,
      download: request.download,
    })
    if (!ensured.ok) return { ok: false, error: ensured.error }

    const acquired = this.acquireWorker({
      wasmPath,
      modelDir: ensured.modelDir,
      source: request.source,
      target: request.target,
    })
    if (acquired === "busy") return { ok: false, error: "busy" }
    if (!acquired) return { ok: false, error: "failed" }

    return this.runOnWorker(acquired, request.text)
  }

  /** Terminates every pooled worker; the service stays usable afterwards. */
  async dispose(): Promise<void> {
    const entries = [...this.workers]
    this.workers.clear()
    await Promise.all(
      entries.map(async (entry) => {
        entry.disposed = true
        if (entry.idleTimer) clearTimeout(entry.idleTimer)
        try {
          await entry.worker.terminate()
        } catch {
          // Worker already gone.
        }
      })
    )
  }

  private async resolveWasmPath(): Promise<string | null> {
    if (this.wasmPathOption) {
      try {
        return (await fs.stat(this.wasmPathOption)).isFile()
          ? this.wasmPathOption
          : null
      } catch {
        return null
      }
    }
    this.resolvedWasmPath ??= await resolveTinyTranslateWasmPath()
    return this.resolvedWasmPath
  }

  private takeIdleWorker(
    source: string,
    target: string
  ): WorkerEntry | undefined {
    const pairKey = `${source}->${target}`
    for (const entry of this.workers) {
      if (entry.pairKey === pairKey && !entry.busy && !entry.disposed) {
        entry.busy = true
        if (entry.idleTimer) {
          clearTimeout(entry.idleTimer)
          entry.idleTimer = null
        }
        return entry
      }
    }
    return undefined
  }

  private acquireWorker(
    data: TranslationWorkerData
  ): WorkerEntry | "busy" | null {
    const loaded = this.takeIdleWorker(data.source, data.target)
    if (loaded) return loaded
    if (this.workers.size >= this.maxConcurrentWorkers) {
      const idle = [...this.workers].find((entry) => !entry.busy)
      if (!idle) return "busy"
      this.dropEntry(idle, true)
    }
    const pairKey = `${data.source}->${data.target}`
    let worker: TranslationWorkerLike
    try {
      worker = this.workerFactory(data)
    } catch {
      return null
    }
    const entry: WorkerEntry = {
      pairKey,
      worker,
      busy: true,
      idleTimer: null,
      disposed: false,
    }
    this.workers.add(entry)
    entry.worker.onExit(() => {
      if (!entry.busy) this.dropEntry(entry, false)
    })
    entry.worker.onError(() => {
      if (!entry.busy) this.dropEntry(entry, false)
    })
    return entry
  }

  private dropEntry(entry: WorkerEntry, terminate: boolean): void {
    if (!this.workers.has(entry)) return
    entry.disposed = true
    entry.busy = false
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
    this.workers.delete(entry)
    if (terminate) {
      void Promise.resolve(entry.worker.terminate()).catch(() => undefined)
    }
  }

  private releaseEntry(entry: WorkerEntry): void {
    entry.busy = false
    if (entry.disposed || !this.workers.has(entry)) return
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    entry.idleTimer = setTimeout(() => {
      this.dropEntry(entry, true)
    }, this.idleTimeoutMs)
    entry.idleTimer.unref?.()
  }

  private runOnWorker(
    entry: WorkerEntry,
    text: string
  ): Promise<TranslationResult> {
    return new Promise<TranslationResult>((resolve) => {
      let settled = false
      const timers: ReturnType<typeof setTimeout>[] = []
      const unsubscribes: Array<() => void> = []
      const finish = (
        result: TranslationResult,
        options: { recycle: boolean }
      ) => {
        if (settled) return
        settled = true
        for (const timer of timers) clearTimeout(timer)
        for (const unsubscribe of unsubscribes) {
          try {
            unsubscribe()
          } catch {
            // Listener already removed with the worker.
          }
        }
        if (options.recycle) {
          this.releaseEntry(entry)
        } else {
          this.dropEntry(entry, true)
        }
        resolve(result)
      }

      unsubscribes.push(
        entry.worker.onMessage((message) => {
          const response =
            message as Partial<TranslationWorkerResponseLike> | null
          if (
            response !== null &&
            typeof response === "object" &&
            response.ok === true &&
            typeof response.text === "string"
          ) {
            finish({ ok: true, text: response.text }, { recycle: true })
          } else {
            finish({ ok: false, error: "failed" }, { recycle: false })
          }
        })
      )
      unsubscribes.push(
        entry.worker.onError(() => {
          finish({ ok: false, error: "failed" }, { recycle: false })
        })
      )
      unsubscribes.push(
        entry.worker.onExit(() => {
          finish({ ok: false, error: "failed" }, { recycle: false })
        })
      )
      timers.push(
        setTimeout(() => {
          finish({ ok: false, error: "failed" }, { recycle: false })
        }, this.requestTimeoutMs)
      )
      try {
        entry.worker.postMessage({ text })
      } catch {
        finish({ ok: false, error: "failed" }, { recycle: false })
      }
    })
  }
}

export function createTranslationService(
  options: TranslationServiceOptions
): TranslationService {
  return new TranslationService(options)
}

let defaultService: TranslationService | null = null

/**
 * Sets the process-wide service used by {@link translateLocal}. The IPC
 * layer normally gates on the experimental preference before calling, so
 * production code does not need to call this; it exists for embedding and
 * tests.
 */
export function configureTranslationService(
  options: TranslationServiceOptions
): TranslationService {
  const previous = defaultService
  defaultService = new TranslationService(options)
  if (previous) void previous.dispose()
  return defaultService
}

export function getTranslationService(): TranslationService | null {
  return defaultService
}

function createElectronDefaultService(): TranslationService | null {
  try {
    const userDataDir = app.getPath("userData")
    if (!userDataDir) return null
    // The IPC layer is the single owner of the experimental-translation
    // preference check. Deliberately do not re-read preferences here: a
    // second store could lag the controller's in-memory state.
    return new TranslationService({
      userDataDir,
      enabled: true,
      fetchImpl: systemProxyFetch,
    })
  } catch {
    return null
  }
}

/**
 * Process-wide convenience used by the IPC layer, which has already
 * enforced the experimental-translation preference. Without an explicit
 * {@link configureTranslationService} call the service is built from the
 * Electron userData directory. Outside the Electron main process (no
 * userData directory available) it fails closed with `disabled`.
 */
export async function translateLocal(
  request: TranslationRequest
): Promise<TranslationResult> {
  defaultService ??= createElectronDefaultService()
  if (!defaultService) return { ok: false, error: "disabled" }
  return defaultService.translateLocal(request)
}

export async function prepareTranslationModels(
  request: TranslationModelsRequest,
  onProgress?: TranslationProgressListener
) {
  defaultService ??= createElectronDefaultService()
  if (!defaultService) return { ok: false as const, error: "disabled" as const }
  return onProgress
    ? defaultService.prepareModels(request, onProgress)
    : defaultService.prepareModels(request)
}
