import { randomUUID } from "node:crypto"
import { createWriteStream } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { createGunzip } from "node:zlib"
import type {
  AsrDownloadProgress,
  AsrStatus,
} from "../../../shared/agent/contracts"
import {
  ASR_LANGUAGE_PACKS,
  ASR_SHARED_ASSETS,
  assetDownloadUrls,
  resolvePackForLanguage,
  type AsrAssetSpec,
  type AsrLanguagePackSpec,
} from "./asr-catalog"

export type AsrProgressListener = (progress: AsrDownloadProgress) => void

export interface AsrModelManagerOptions {
  homeDir: string
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
}

export class AsrModelManager {
  readonly modelsDir: string
  private readonly configPath: string
  private readonly env: NodeJS.ProcessEnv
  private readonly fetchImpl: typeof fetch
  private readonly inflight = new Map<
    string,
    { promise: Promise<string>; listeners: Set<AsrProgressListener> }
  >()

  constructor(options: AsrModelManagerOptions) {
    this.modelsDir = path.join(options.homeDir, "models", "tinyasr")
    this.configPath = path.join(this.modelsDir, "config.json")
    this.env = options.env ?? process.env
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
  }

  async getDefaultLanguage(): Promise<string | null> {
    try {
      const raw = await fs.readFile(this.configPath, "utf8")
      const parsed = JSON.parse(raw) as { defaultLanguage?: unknown }
      if (parsed.defaultLanguage === null) return null
      if (typeof parsed.defaultLanguage === "string") {
        const trimmed = parsed.defaultLanguage.trim()
        return trimmed || null
      }
    } catch {
      // Config not written yet; infer from installed packs
    }
    const installed = await this.getInstalledPackIds()
    if (installed.has("zh")) return "zh"
    if (installed.has("en-es-it-pt") || installed.has("en-ru-uk")) return "en"
    for (const pack of ASR_LANGUAGE_PACKS) {
      if (installed.has(pack.id)) return pack.languages[0] ?? null
    }
    return null
  }

  async setDefaultLanguage(language: string | null): Promise<AsrStatus> {
    const value = language?.trim() || null
    if (value) {
      resolvePackForLanguage(value)
    }
    await fs.mkdir(this.modelsDir, { recursive: true })
    const tmp = `${this.configPath}.tmp.${randomUUID()}`
    await fs.writeFile(
      tmp,
      JSON.stringify({ defaultLanguage: value }, null, 2) + "\n",
      "utf8"
    )
    await fs.rename(tmp, this.configPath)
    return this.getStatus()
  }

  async removePack(packId: string): Promise<AsrStatus> {
    const pack = ASR_LANGUAGE_PACKS.find((item) => item.id === packId)
    if (!pack) {
      return this.getStatus()
    }
    // Wait for any in-flight download of this pack to settle before deleting,
    // otherwise the download's rename can resurrect the file after removal.
    const inflight = this.inflight.get(pack.id)
    if (inflight) {
      await inflight.promise.catch(() => undefined)
    }
    // Capture relevance before removal: would the default language have
    // resolved to this pack alone? Invalid legacy defaults are ignored.
    const defaultLanguage = await this.getDefaultLanguage()
    let relevant = false
    if (defaultLanguage) {
      try {
        relevant =
          resolvePackForLanguage(defaultLanguage, new Set([pack.id])).pack
            .id === pack.id
      } catch {
        relevant = false
      }
    }
    await fs.rm(this.assetPath(pack), { force: true })
    if (relevant && defaultLanguage) {
      const stillInstalled = await this.getInstalledPackIds()
      if (
        !stillInstalled.has(
          resolvePackForLanguage(defaultLanguage, stillInstalled).pack.id
        )
      ) {
        await this.setDefaultLanguage(null).catch(() => undefined)
      }
    }
    return this.getStatus()
  }

  assetPath(spec: AsrAssetSpec): string {
    return path.join(this.modelsDir, spec.localFile)
  }

  async hasAsset(spec: AsrAssetSpec): Promise<boolean> {
    try {
      const st = await fs.stat(this.assetPath(spec))
      return st.isFile() && st.size > 0
    } catch {
      return false
    }
  }

  async getInstalledPackIds(): Promise<Set<string>> {
    const installed = new Set<string>()
    await Promise.all(
      ASR_LANGUAGE_PACKS.map(async (pack) => {
        if (await this.hasAsset(pack)) installed.add(pack.id)
      })
    )
    return installed
  }

  async getStatus(): Promise<AsrStatus> {
    const installed = await this.getInstalledPackIds()
    let totalBytes = 0
    try {
      const entries = await fs.readdir(this.modelsDir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.includes(".tmp.")) continue
        const st = await fs
          .stat(path.join(this.modelsDir, entry.name))
          .catch(() => null)
        if (st) totalBytes += st.size
      }
    } catch {
      // Directory not created yet
    }
    const defaultLanguage = await this.getDefaultLanguage()
    return {
      modelsDir: this.modelsDir,
      totalBytes,
      defaultLanguage,
      vadInstalled: await this.hasAsset(ASR_SHARED_ASSETS.vad),
      lidInstalled: await this.hasAsset(ASR_SHARED_ASSETS.lid),
      paraInstalled: await this.hasAsset(ASR_SHARED_ASSETS.para),
      installedPacks: [...installed],
      availablePacks: ASR_LANGUAGE_PACKS.map((pack) => ({
        id: pack.id,
        label: pack.label,
        languages: [...pack.languages],
        approxBytes: pack.approxBytes,
        installed: installed.has(pack.id),
      })),
    }
  }

  async ensureAsset(
    spec: AsrAssetSpec,
    languageLabel: string,
    onProgress?: AsrProgressListener,
    signal?: AbortSignal
  ): Promise<string> {
    const existing = this.inflight.get(spec.id)
    if (existing) {
      if (onProgress) existing.listeners.add(onProgress)
      return existing.promise
    }
    const dest = this.assetPath(spec)
    if (await this.hasAsset(spec)) {
      return dest
    }
    const race = this.inflight.get(spec.id)
    if (race) {
      if (onProgress) race.listeners.add(onProgress)
      return race.promise
    }

    const listeners = new Set<AsrProgressListener>()
    if (onProgress) listeners.add(onProgress)
    const emit: AsrProgressListener = (progress) => {
      for (const listener of listeners) listener(progress)
    }

    const entry: {
      promise: Promise<string>
      listeners: Set<AsrProgressListener>
    } = {
      promise: Promise.resolve(""),
      listeners,
    }
    entry.promise = this.downloadAndDecompress(
      spec,
      dest,
      languageLabel,
      emit,
      signal
    ).finally(() => {
      if (this.inflight.get(spec.id) === entry) {
        this.inflight.delete(spec.id)
      }
    })
    this.inflight.set(spec.id, entry)
    return entry.promise
  }

  private async downloadAndDecompress(
    spec: AsrAssetSpec,
    dest: string,
    languageLabel: string,
    onProgress?: AsrProgressListener,
    signal?: AbortSignal
  ): Promise<string> {
    await fs.mkdir(this.modelsDir, { recursive: true })
    const urls = assetDownloadUrls(spec.remoteFile, this.env)
    let lastError: unknown

    for (const url of urls) {
      if (signal?.aborted) {
        throw new Error("ASR model download cancelled")
      }
      const tmpPath = `${dest}.tmp.${randomUUID()}`
      try {
        const response = await this.fetchImpl(url, {
          signal,
          redirect: "follow",
        })
        if (!response.ok || !response.body) {
          throw new Error(
            `HTTP ${response.status} downloading ${spec.remoteFile}`
          )
        }
        const headerLen = Number(response.headers.get("content-length") ?? "0")
        const totalBytes =
          Number.isFinite(headerLen) && headerLen > 0
            ? headerLen
            : spec.approxBytes
        let downloadedBytes = 0
        let lastEmit = 0

        onProgress?.({
          assetId: spec.id,
          language: languageLabel,
          downloadedBytes: 0,
          totalBytes,
          percent: 0,
          status: "downloading",
        })

        const counter = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            downloadedBytes += chunk.length
            const now = Date.now()
            if (now - lastEmit >= 120 || downloadedBytes >= totalBytes) {
              lastEmit = now
              const percent = Math.min(
                99,
                Math.round((downloadedBytes / Math.max(1, totalBytes)) * 100)
              )
              onProgress?.({
                assetId: spec.id,
                language: languageLabel,
                downloadedBytes,
                totalBytes,
                percent,
                status: "downloading",
              })
            }
            callback(null, chunk)
          },
        })

        const bodyStream = Readable.fromWeb(
          response.body as Parameters<typeof Readable.fromWeb>[0]
        )
        const gunzip = createGunzip()
        const outStream = createWriteStream(tmpPath)

        await pipeline(bodyStream, counter, gunzip, outStream, { signal })

        const stat = await fs.stat(tmpPath)
        if (stat.size === 0) {
          throw new Error(`Downloaded empty ASR model: ${spec.remoteFile}`)
        }
        await fs.rename(tmpPath, dest)
        onProgress?.({
          assetId: spec.id,
          language: languageLabel,
          downloadedBytes: totalBytes,
          totalBytes,
          percent: 100,
          status: "ready",
        })
        return dest
      } catch (error) {
        lastError = error
        await fs.rm(tmpPath, { force: true }).catch(() => {})
        if (signal?.aborted) {
          throw new Error("ASR model download cancelled")
        }
      }
    }

    throw new Error(
      `Failed to download TinyASR model ${spec.remoteFile}: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`
    )
  }

  async ensureLanguageReady(
    lang: string,
    onProgress?: AsrProgressListener,
    signal?: AbortSignal
  ): Promise<{
    pack: AsrLanguagePackSpec
    canonicalLang: string
    asrPath: string
    vadPath: string
    paraPath: string
  }> {
    const installed = await this.getInstalledPackIds()
    const { pack, canonicalLang } = resolvePackForLanguage(lang, installed)
    const vadPath = await this.ensureAsset(
      ASR_SHARED_ASSETS.vad,
      canonicalLang,
      onProgress,
      signal
    )
    const paraPath = await this.ensureAsset(
      ASR_SHARED_ASSETS.para,
      canonicalLang,
      onProgress,
      signal
    )
    const asrPath = await this.ensureAsset(
      pack,
      canonicalLang,
      onProgress,
      signal
    )
    return { pack, canonicalLang, asrPath, vadPath, paraPath }
  }

  async ensureLidReady(
    onProgress?: AsrProgressListener,
    signal?: AbortSignal
  ): Promise<{ lidPath: string; vadPath: string }> {
    const vadPath = await this.ensureAsset(
      ASR_SHARED_ASSETS.vad,
      "auto",
      onProgress,
      signal
    )
    const lidPath = await this.ensureAsset(
      ASR_SHARED_ASSETS.lid,
      "auto",
      onProgress,
      signal
    )
    return { lidPath, vadPath }
  }
}
