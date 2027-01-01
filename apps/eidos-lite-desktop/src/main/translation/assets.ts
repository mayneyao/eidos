import { createHash, randomUUID } from "node:crypto"
import { createWriteStream } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"
import type { TranslationDownloadProgress } from "../../shared/translation"
import { webStreamToNodeReadable } from "../web-stream"
import modelHashes from "./model-hashes.json" with { type: "json" }

export const TINYTRANSLATE_MODEL_BASE_URL =
  "https://raw.githubusercontent.com/dkaraush/tinytranslate/7a5531ca12c0712394664dd7dc9f94d888c9a6c5/models/"
export const TINYTRANSLATE_MODEL_HOST = "raw.githubusercontent.com"
export const TINYTRANSLATE_WASM_FILENAME = "tinytranslate.wasm"

/** Compressed shard ceiling; upstream shards are far below this. */
export const MAX_TRANSLATION_MODEL_FILE_BYTES = 64 * 1024 * 1024
/** Ceiling across the five shards of one language pair, streamed. */
export const MAX_TRANSLATION_MODEL_PAIR_BYTES = 256 * 1024 * 1024
export const TRANSLATION_MODEL_DOWNLOAD_TIMEOUT_MS = 120_000
export const TRANSLATION_MODEL_CACHE_DIRNAME = "translation-models"
export const TINYTRANSLATE_MODEL_CACHE_DIRNAME = "tinytranslate"

const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}$/
const MODEL_FILE_PATTERN = /^([a-z]{2,3}|core)(_in|_out)?\.ttpack\.gz$/

const HASHES: Readonly<Record<string, string>> = modelHashes as Readonly<
  Record<string, string>
>

/** Every language with a downloadable pack, derived from the pinned hashes. */
export const KNOWN_TRANSLATION_LANGUAGES: readonly string[] = Array.from(
  new Set(
    Object.keys(HASHES)
      .map((name) => /^([a-z]{2,3})(_[a-z]+)?\.ttpack\.gz$/.exec(name)?.[1])
      .filter((code): code is string => code !== undefined)
  )
).sort()

const KNOWN_LANGUAGES: ReadonlySet<string> = new Set(
  KNOWN_TRANSLATION_LANGUAGES
)

export function isKnownTranslationLanguage(code: string): boolean {
  return KNOWN_LANGUAGES.has(code)
}

export function isTranslationLanguageCode(code: string): boolean {
  return LANGUAGE_CODE_PATTERN.test(code) && KNOWN_LANGUAGES.has(code)
}

export function translationModelFileName(stem: string): string {
  return `${stem}.ttpack.gz`
}

/** The five shard file names a pair needs, in load order. */
export function translationModelFileNames(
  source: string,
  target: string
): readonly string[] {
  return [
    translationModelFileName("core"),
    translationModelFileName(source),
    translationModelFileName(`${source}_in`),
    translationModelFileName(target),
    translationModelFileName(`${target}_out`),
  ]
}

export function expectedModelHash(fileName: string): string | undefined {
  return MODEL_FILE_PATTERN.test(fileName) ? HASHES[fileName] : undefined
}

/** SHA-1 of the git blob object: `blob <size>\0<content>`. */
export function gitBlobSha1(content: Buffer | Uint8Array): string {
  const header = Buffer.from(`blob ${content.byteLength}\0`, "utf8")
  return createHash("sha1").update(header).update(content).digest("hex")
}

export function verifyGitBlobHash(
  content: Buffer | Uint8Array,
  expectedSha1: string
): boolean {
  return gitBlobSha1(content) === expectedSha1.toLowerCase()
}

export function translationModelUrl(fileName: string): string {
  if (!MODEL_FILE_PATTERN.test(fileName) || !HASHES[fileName]) {
    throw new Error(`Unknown TinyTranslate model file: ${fileName}`)
  }
  return `${TINYTRANSLATE_MODEL_BASE_URL}${fileName}`
}

export function defaultTranslationModelCacheDir(userDataDir: string): string {
  return path.join(
    userDataDir,
    TRANSLATION_MODEL_CACHE_DIRNAME,
    TINYTRANSLATE_MODEL_CACHE_DIRNAME
  )
}

export type EnsureTranslationModelsFailure =
  | "download-required"
  | "download-failed"
  | "invalid"

export type EnsureTranslationModelsResult =
  | {
      ok: true
      modelDir: string
      files: readonly string[]
    }
  | { ok: false; error: EnsureTranslationModelsFailure }

export interface TranslationModelCacheOptions {
  cacheDir: string
  fetchImpl?: typeof fetch
  hashes?: Readonly<Record<string, string>>
  downloadTimeoutMs?: number
  maxFileBytes?: number
  maxPairBytes?: number
}

export type TranslationProgressListener = (
  progress: TranslationDownloadProgress
) => void

interface ShardProgressSnapshot {
  received: number
  total: number | null
  done: boolean
}

type ShardProgressListener = (snapshot: ShardProgressSnapshot) => void

interface InflightDownload {
  promise: Promise<boolean>
  progress: ShardProgressSnapshot
  listeners: Set<ShardProgressListener>
}

/**
 * On-demand, verified cache for TinyTranslate shards.
 *
 * Downloads go to a temporary file in the cache directory, are checked
 * against the pinned git-blob SHA-1 (and streamed size ceilings), then are
 * renamed into place atomically. Failures remove the temporary file so a
 * later attempt can retry; a corrupt cached shard is removed and treated
 * as missing. Cache hits never touch the network. Text is never uploaded:
 * the only requests are GETs of the five fixed shard URLs.
 */
export class TranslationModelCache {
  readonly cacheDir: string

  private readonly fetchImpl: typeof fetch
  private readonly hashes: Readonly<Record<string, string>>
  private readonly downloadTimeoutMs: number
  private readonly maxFileBytes: number
  private readonly maxPairBytes: number
  private readonly inflight = new Map<string, InflightDownload>()

  constructor(options: TranslationModelCacheOptions) {
    this.cacheDir = options.cacheDir
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.hashes = options.hashes ?? HASHES
    this.downloadTimeoutMs =
      options.downloadTimeoutMs ?? TRANSLATION_MODEL_DOWNLOAD_TIMEOUT_MS
    this.maxFileBytes = options.maxFileBytes ?? MAX_TRANSLATION_MODEL_FILE_BYTES
    this.maxPairBytes = options.maxPairBytes ?? MAX_TRANSLATION_MODEL_PAIR_BYTES
  }

  modelPath(fileName: string): string {
    return path.join(this.cacheDir, fileName)
  }

  /** True only when the cached shard exists and matches its pinned hash. */
  async hasVerifiedModel(fileName: string): Promise<boolean> {
    const expected = this.hashes[fileName]
    if (!expected) return false
    try {
      const content = await fs.readFile(this.modelPath(fileName))
      return (
        content.byteLength > 0 &&
        content.byteLength <= this.maxFileBytes &&
        verifyGitBlobHash(content, expected)
      )
    } catch {
      return false
    }
  }

  /** Removes present shards that fail verification; returns removed names. */
  async pruneCorruptModels(fileNames: readonly string[]): Promise<string[]> {
    const removed: string[] = []
    for (const fileName of fileNames) {
      const target = this.modelPath(fileName)
      let present = false
      try {
        present = (await fs.stat(target)).isFile()
      } catch {
        present = false
      }
      if (present && !(await this.hasVerifiedModel(fileName))) {
        await fs.rm(target, { force: true }).catch(() => undefined)
        removed.push(fileName)
      }
    }
    return removed
  }

  async ensureModels(
    request: {
      source: string
      target: string
      download: boolean
    },
    onProgress?: TranslationProgressListener
  ): Promise<EnsureTranslationModelsResult> {
    const { source, target, download } = request
    if (
      !isTranslationLanguageCode(source) ||
      !isTranslationLanguageCode(target) ||
      source === target ||
      typeof download !== "boolean"
    ) {
      return { ok: false, error: "invalid" }
    }
    const files = translationModelFileNames(source, target)
    for (const fileName of files) {
      if (!this.hashes[fileName]) {
        return { ok: false, error: "invalid" }
      }
    }

    await this.pruneCorruptModels(files)

    const missing = (
      await Promise.all(
        files.map(async (fileName) => ({
          fileName,
          present: await this.hasVerifiedModel(fileName),
        }))
      )
    )
      .filter((entry) => !entry.present)
      .map((entry) => entry.fileName)

    if (missing.length === 0) {
      let cachedBytes = 0
      for (const fileName of files) {
        try {
          cachedBytes += (await fs.stat(this.modelPath(fileName))).size
        } catch {
          return { ok: false, error: "download-required" }
        }
      }
      if (cachedBytes > this.maxPairBytes) {
        return { ok: false, error: "download-failed" }
      }
      return { ok: true, modelDir: this.cacheDir, files }
    }
    if (!download) {
      return { ok: false, error: "download-required" }
    }

    const shardState = new Map<string, ShardProgressSnapshot>(
      missing.map((fileName) => [
        fileName,
        { received: 0, total: null, done: false },
      ])
    )
    const notify = (progress: TranslationDownloadProgress) => {
      try {
        onProgress?.(progress)
      } catch {
        // Progress listeners must not abort or retry the model downloads.
      }
    }
    let lastEmit = 0
    let maxPercent = 0
    const emitAggregate = (force = false) => {
      if (!onProgress) return
      const now = Date.now()
      if (!force && now - lastEmit < 100) return
      lastEmit = now
      let downloadedBytes = 0
      let totalBytes = 0
      let allTotalsKnown = true
      let completedFiles = 0
      for (const snapshot of shardState.values()) {
        downloadedBytes += snapshot.received
        if (snapshot.done) completedFiles += 1
        if (snapshot.total !== null && snapshot.total > 0) {
          totalBytes += snapshot.total
        } else {
          allTotalsKnown = false
        }
      }
      let percent: number | null = null
      if (allTotalsKnown && totalBytes > 0) {
        percent = Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
      } else if (completedFiles > 0) {
        percent = Math.min(
          99,
          Math.round((completedFiles / Math.max(1, missing.length)) * 100)
        )
      } else if (maxPercent > 0) {
        percent = maxPercent
      }
      if (percent !== null) {
        maxPercent = Math.max(maxPercent, percent)
        percent = maxPercent
      }
      notify({
        source,
        target,
        downloadedBytes,
        totalBytes,
        percent,
        completedFiles,
        totalFiles: missing.length,
        status: "downloading",
      })
    }

    notify({
      source,
      target,
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      completedFiles: 0,
      totalFiles: missing.length,
      status: "downloading",
    })

    const results = await Promise.all(
      missing.map((fileName) =>
        this.downloadShard(fileName, (snapshot) => {
          shardState.set(fileName, snapshot)
          emitAggregate(snapshot.done)
        })
      )
    )
    if (results.some((ready) => !ready)) {
      notify({
        source,
        target,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: null,
        completedFiles: 0,
        totalFiles: missing.length,
        status: "error",
      })
      return { ok: false, error: "download-failed" }
    }
    const verified = await Promise.all(
      files.map((f) => this.hasVerifiedModel(f))
    )
    if (verified.some((ready) => !ready)) {
      notify({
        source,
        target,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: null,
        completedFiles: 0,
        totalFiles: missing.length,
        status: "error",
      })
      return { ok: false, error: "download-failed" }
    }
    let pairBytes = 0
    for (const fileName of files) {
      try {
        pairBytes += (await fs.stat(this.modelPath(fileName))).size
      } catch {
        notify({
          source,
          target,
          downloadedBytes: 0,
          totalBytes: 0,
          percent: null,
          completedFiles: 0,
          totalFiles: missing.length,
          status: "error",
        })
        return { ok: false, error: "download-failed" }
      }
    }
    if (pairBytes > this.maxPairBytes) {
      notify({
        source,
        target,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: null,
        completedFiles: 0,
        totalFiles: missing.length,
        status: "error",
      })
      return { ok: false, error: "download-failed" }
    }
    let finalBytes = 0
    for (const snapshot of shardState.values()) {
      finalBytes += snapshot.received
    }
    notify({
      source,
      target,
      downloadedBytes: finalBytes,
      totalBytes: finalBytes,
      percent: 100,
      completedFiles: missing.length,
      totalFiles: missing.length,
      status: "ready",
    })
    return { ok: true, modelDir: this.cacheDir, files }
  }

  private downloadShard(
    fileName: string,
    onShardProgress?: ShardProgressListener
  ): Promise<boolean> {
    const existing = this.inflight.get(fileName)
    if (existing) {
      if (onShardProgress) {
        existing.listeners.add(onShardProgress)
        onShardProgress(existing.progress)
      }
      return existing.promise
    }
    const listeners = new Set<ShardProgressListener>()
    if (onShardProgress) listeners.add(onShardProgress)
    const entry: InflightDownload = {
      promise: Promise.resolve(false),
      progress: { received: 0, total: null, done: false },
      listeners,
    }
    const report = (next: ShardProgressSnapshot) => {
      entry.progress = next
      for (const listener of entry.listeners) listener(next)
    }
    entry.promise = this.downloadShardUncached(fileName, report).finally(() => {
      if (this.inflight.get(fileName) === entry) {
        this.inflight.delete(fileName)
      }
    })
    this.inflight.set(fileName, entry)
    return entry.promise
  }

  private async downloadShardUncached(
    fileName: string,
    reportProgress?: ShardProgressListener
  ): Promise<boolean> {
    const expected = this.hashes[fileName]
    if (!expected) return false
    const url = `${TINYTRANSLATE_MODEL_BASE_URL}${fileName}`
    const dest = this.modelPath(fileName)
    let tmpPath: string | null = null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.downloadTimeoutMs)
    try {
      await fs.mkdir(this.cacheDir, { recursive: true })
      const response = await this.fetchImpl(url, {
        method: "GET",
        // No credentials, cookies or cross-origin redirect surprises.
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      })
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined)
        return false
      }
      if (response.url) {
        const finalUrl = new URL(response.url)
        if (
          finalUrl.protocol !== "https:" ||
          finalUrl.host !== TINYTRANSLATE_MODEL_HOST
        ) {
          await response.body.cancel().catch(() => undefined)
          return false
        }
      }
      const declaredLength = Number(
        response.headers.get("content-length") ?? "0"
      )
      if (
        Number.isFinite(declaredLength) &&
        declaredLength > this.maxFileBytes
      ) {
        await response.body.cancel().catch(() => undefined)
        return false
      }
      const knownTotal =
        Number.isFinite(declaredLength) && declaredLength > 0
          ? declaredLength
          : null
      reportProgress?.({ received: 0, total: knownTotal, done: false })

      tmpPath = `${dest}.tmp.${randomUUID()}`
      let exceeded = false
      const outStream = createWriteStream(tmpPath)
      const bodyStream = webStreamToNodeReadable(
        response.body as ReadableStream<Uint8Array>,
        controller.signal
      )
      let totalReceived = 0
      const maxFileBytes = this.maxFileBytes
      const counting = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          totalReceived += chunk.length
          if (exceeded || totalReceived > maxFileBytes) {
            exceeded = true
            callback(new Error(`Translation model too large: ${fileName}`))
            return
          }
          reportProgress?.({
            received: totalReceived,
            total: knownTotal,
            done: false,
          })
          callback(null, chunk)
        },
      })
      await pipeline(bodyStream, counting, outStream, {
        signal: controller.signal,
      })
      if (exceeded || totalReceived === 0) return false

      const content = await fs.readFile(tmpPath)
      if (content.byteLength > this.maxPairBytes) return false
      if (!verifyGitBlobHash(content, expected)) return false
      await fs.rename(tmpPath, dest)
      tmpPath = null
      reportProgress?.({
        received: totalReceived,
        total: knownTotal ?? totalReceived,
        done: true,
      })
      return true
    } catch {
      return false
    } finally {
      clearTimeout(timer)
      if (tmpPath) {
        await fs.rm(tmpPath, { force: true }).catch(() => undefined)
      }
    }
  }
}

const here = path.dirname(fileURLToPath(import.meta.url))

function wasmCandidatePaths(): string[] {
  const explicit = process.env.EIDOS_TINYTRANSLATE_WASM?.trim()
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath
  return [
    ...(explicit ? [explicit] : []),
    ...(resourcesPath
      ? [path.join(resourcesPath, "tinytranslate", TINYTRANSLATE_WASM_FILENAME)]
      : []),
    path.resolve(
      here,
      "../../../assets/tinytranslate",
      TINYTRANSLATE_WASM_FILENAME
    ),
    path.resolve(
      here,
      "../../../../assets/tinytranslate",
      TINYTRANSLATE_WASM_FILENAME
    ),
    path.resolve(here, "../assets/tinytranslate", TINYTRANSLATE_WASM_FILENAME),
  ]
}

/** First existing wasm module path, or null when no candidate is present. */
export async function resolveTinyTranslateWasmPath(): Promise<string | null> {
  for (const candidate of wasmCandidatePaths()) {
    try {
      if ((await fs.stat(candidate)).isFile()) return candidate
    } catch {
      // Try the next candidate.
    }
  }
  return null
}

export function tinyTranslateWasmCandidatePaths(): readonly string[] {
  return wasmCandidatePaths()
}
