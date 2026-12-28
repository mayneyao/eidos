import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

export interface NativeLiveSessionHandle {
  lang(): string
  push(pcm: Float32Array): Promise<string>
  finish(): Promise<string>
  close(): void
}

export interface NativeAsrModelHandle {
  langs(): string[]
  chunkMs(): number
  transcribeFile(
    audioPath: string,
    lang: string,
    beam?: number | null,
    contextPhrases?: string[] | null,
    includeWords?: boolean | null
  ): Promise<string>
  createLiveSession(
    lang: string,
    beam?: number | null,
    lowCpu?: boolean | null,
    contextPhrases?: string[] | null
  ): NativeLiveSessionHandle
}

export interface NativeLidModelHandle {
  detectFile(audioPath: string, candidates: string[]): Promise<string | null>
  detectPcm(pcm: Float32Array, candidates: string[]): string | null
}

export interface AsrNativeAddon {
  tinyasrVersion(): number
  NativeAsrModel: {
    load(
      asrPath: string,
      vadPath: string,
      paraPath?: string | null,
      threads?: number | null
    ): NativeAsrModelHandle
  }
  NativeLidModel: {
    load(
      lidPath: string,
      vadPath?: string | null,
      threads?: number | null
    ): NativeLidModelHandle
  }
}

const require = createRequire(import.meta.url)

let cachedAddon: AsrNativeAddon | null = null

function candidateBinaryPaths(): string[] {
  const explicit = process.env.EIDOS_ASR_NAPI_PATH?.trim()
  const ext =
    process.platform === "darwin"
      ? "dylib"
      : process.platform === "win32"
        ? "dll"
        : "so"
  const prefix = process.platform === "win32" ? "" : "lib"
  const here = path.dirname(fileURLToPath(import.meta.url))
  const packaged =
    typeof process.resourcesPath === "string" && process.resourcesPath
      ? path.join(process.resourcesPath, "asr", "eidos-asr.node")
      : undefined

  return [
    ...(explicit ? [explicit] : []),
    ...(packaged ? [packaged] : []),
    path.resolve(here, "../resources/asr/eidos-asr.node"),
    path.resolve(here, "../../resources/asr/eidos-asr.node"),
    path.resolve(here, "../../../../resources/asr/eidos-asr.node"),
    path.resolve(here, "../../../../../resources/asr/eidos-asr.node"),
    path.resolve(
      here,
      `../../../../../../target/release/${prefix}eidos_asr_napi.${ext}`
    ),
    path.resolve(
      here,
      `../../../../../../target/debug/${prefix}eidos_asr_napi.${ext}`
    ),
  ]
}

export function loadAsrAddon(): AsrNativeAddon {
  if (cachedAddon) return cachedAddon
  const candidates = candidateBinaryPaths()
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    if (candidate.endsWith(".node")) {
      cachedAddon = require(candidate) as AsrNativeAddon
      return cachedAddon
    }
    const mod = { exports: {} as AsrNativeAddon }
    process.dlopen(mod as unknown as NodeModule, candidate)
    cachedAddon = mod.exports
    return cachedAddon
  }
  throw new Error(
    `Could not locate eidos-asr.node binary. Checked:\n${candidates.join("\n")}\nBuild it with: pnpm --filter @eidos.space/eidos-lite-desktop run prepare:asr`
  )
}
