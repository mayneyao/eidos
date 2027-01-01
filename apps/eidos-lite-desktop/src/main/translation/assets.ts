import { createHash, randomUUID } from "node:crypto"
import { createWriteStream } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"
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

interface InflightDownload {
  promise: Promise<boolean>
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

  async ensureModels(request: {
    source: string
    target: string
    download: boolean
  }): Promise<EnsureTranslationModelsResult> {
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

    const results = await Promise.all(
      missing.map((fileName) => this.downloadShard(fileName))
    )
    if (results.some((ready) => !ready)) {
      return { ok: false, error: "download-failed" }
    }
    const verified = await Promise.all(
      files.map((f) => this.hasVerifiedModel(f))
    )
    if (verified.some((ready) => !ready)) {
      return { ok: false, error: "download-failed" }
    }
    let pairBytes = 0
    for (const fileName of files) {
      try {
        pairBytes += (await fs.stat(this.modelPath(fileName))).size
      } catch {
        return { ok: false, error: "download-failed" }
      }
    }
    if (pairBytes > this.maxPairBytes) {
      return { ok: false, error: "download-failed" }
    }
    return { ok: true, modelDir: this.cacheDir, files }
  }

  private downloadShard(fileName: string): Promise<boolean> {
    const existing = this.inflight.get(fileName)
    if (existing) return existing.promise
    const entry: InflightDownload = { promise: Promise.resolve(false) }
    entry.promise = this.downloadShardUncached(fileName).finally(() => {
      if (this.inflight.get(fileName) === entry) {
        this.inflight.delete(fileName)
      }
    })
    this.inflight.set(fileName, entry)
    return entry.promise
  }

  private async downloadShardUncached(fileName: string): Promise<boolean> {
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
      if (!response.ok || !response.body) return false
      if (response.url) {
        const finalUrl = new URL(response.url)
        if (
          finalUrl.protocol !== "https:" ||
          finalUrl.host !== TINYTRANSLATE_MODEL_HOST
        ) {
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
        return false
      }

      tmpPath = `${dest}.tmp.${randomUUID()}`
      let exceeded = false
      const outStream = createWriteStream(tmpPath)
      const bodyStream = Readable.fromWeb(
        response.body as Parameters<typeof Readable.fromWeb>[0]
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
