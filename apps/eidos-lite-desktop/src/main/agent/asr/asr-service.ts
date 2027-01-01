import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { systemPreferences } from "electron"
import type {
  AsrLiveStartRequest,
  AsrLiveStartResult,
  AsrLiveStepResult,
  AsrStatus,
} from "../../../shared/agent/contracts"
import {
  MICROPHONE_PERMISSION_DENIED_PREFIX,
  MICROPHONE_PERMISSION_GUIDANCE_MESSAGE,
} from "../../../shared/agent/contracts"
import type { EidosHome } from "../../eidos-home"
import { systemProxyFetch } from "../../system-fetch"
import { resolvePluginFile } from "../../space/plugin-file-mutations"
import { normalizeMutableRelativePath } from "../../space/space-paths"
import {
  loadAsrAddon,
  type AsrNativeAddon,
  type NativeAsrModelHandle,
  type NativeLidModelHandle,
  type NativeLiveSessionHandle,
} from "./asr-addon"
import { DEFAULT_AUTO_LID_CANDIDATES } from "./asr-catalog"
import { AsrModelManager, type AsrProgressListener } from "./asr-models"

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  ".wav",
  ".mp3",
  ".m4a",
  ".mp4",
  ".flac",
  ".ogg",
  ".aac",
  ".m4v",
])

export interface SpaceAudioSession {
  canonical: { root: string; name?: string }
}

export interface SpaceTranscribeRequest {
  path: string
  language?: string
  includeTimestamps?: boolean
  granularity?: "text" | "segments" | "words"
  contextPhrases?: string[]
  requireConfiguredDefault?: boolean
}

export interface SpaceTranscribeSegment {
  start: number
  end: number
  text: string
}

export interface SpaceTranscribeWord {
  start: number
  end: number
  text: string
}

export interface SpaceTranscribeResult {
  path: string
  language: string
  detectedLanguage?: { language: string; probability: number }
  durationSec: number
  text: string
  segments?: SpaceTranscribeSegment[]
  words?: SpaceTranscribeWord[]
  modelPack: string
}

interface ActiveLiveSession {
  id: string
  handle: NativeLiveSessionHandle
  webContentsId?: number
  language: string
  queue: Promise<void>
  closed: boolean
  finishStarted: boolean
}

export interface AsrServiceOptions {
  home: Pick<EidosHome, "home">
  addonLoader?: () => AsrNativeAddon
  onProgress?: AsrProgressListener
  requestMicrophoneAccess?: () => Promise<boolean>
  modelManager?: AsrModelManager
  fetchImpl?: typeof fetch
}

const MAX_CACHED_MODELS = 2
const MAX_CONCURRENT_TRANSCRIPTIONS = 2
const MAX_LIVE_SESSIONS = 4

const AUDIO_EXT_BY_MIME: Record<string, string> = {
  "audio/wav": ".wav",
  "audio/wave": ".wav",
  "audio/x-wav": ".wav",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/ogg": ".ogg",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
  "video/mp4": ".mp4",
  "video/x-m4v": ".m4v",
}

function extensionForAudioMime(mimeType: string): string {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? ""
  return AUDIO_EXT_BY_MIME[normalized] ?? ".wav"
}

async function defaultRequestMicrophoneAccess(): Promise<boolean> {
  if (process.platform !== "darwin") return true
  if (
    !systemPreferences ||
    typeof systemPreferences.getMediaAccessStatus !== "function"
  ) {
    return true
  }
  const status = systemPreferences.getMediaAccessStatus("microphone")
  if (status === "granted") return true
  if (status === "not-determined") {
    return systemPreferences.askForMediaAccess("microphone")
  }
  return false
}

export async function requireExistingAudioFile(
  session: SpaceAudioSession,
  relPath: string
): Promise<{ normalizedPath: string; absolutePath: string }> {
  if (typeof relPath !== "string" || !relPath || relPath.includes("\\")) {
    throw new Error(
      "INVALID_REQUEST: Path must be a visible Space-relative audio path"
    )
  }
  let normalized: string
  try {
    normalized = normalizeMutableRelativePath(relPath)
  } catch {
    throw new Error(
      "INVALID_REQUEST: Path must be a visible Space-relative audio path"
    )
  }
  if (normalized.split("/").some((segment) => segment.startsWith("."))) {
    throw new Error("INVALID_REQUEST: Hidden paths are not supported")
  }
  if (normalized.toLowerCase().endsWith(".eidos")) {
    throw new Error("INVALID_REQUEST: .eidos files are not audio files")
  }
  const ext = path.extname(normalized).toLowerCase()
  if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
    throw new Error(
      `UNSUPPORTED_FORMAT: "${ext || "(no extension)"}" is not supported. Supported audio/video formats: ${[...SUPPORTED_AUDIO_EXTENSIONS].join(", ")}`
    )
  }
  const resolved = await resolvePluginFile(session.canonical.root, normalized)
  if (!resolved.stats || !resolved.stats.isFile()) {
    throw new Error(`NOT_FOUND: Audio file does not exist: ${normalized}`)
  }
  return { normalizedPath: normalized, absolutePath: resolved.fullPath }
}

export type PcmAudioInput = Float32Array | ArrayBufferView | ArrayBuffer

/**
 * Reconstructs a 4-byte-aligned `Float32Array` from IPC audio payloads.
 * Electron IPC structured-clone delivers renderer `Float32Array` values as
 * Node `Uint8Array` / `Buffer` raw-byte views; calling `new Float32Array(u8)`
 * directly would treat each byte as a float `0..255` instead of reinterpreting
 * the IEEE-754 float32 samples.
 */
export function normalizeFloat32Pcm(pcm: PcmAudioInput): Float32Array {
  if (pcm instanceof Float32Array) {
    return pcm
  }
  if (ArrayBuffer.isView(pcm)) {
    if (pcm.byteLength % 4 !== 0) {
      throw new Error(
        `Invalid PCM byte length (${pcm.byteLength}): expected multiple of 4`
      )
    }
    const aligned = pcm.buffer.slice(
      pcm.byteOffset,
      pcm.byteOffset + pcm.byteLength
    )
    return new Float32Array(aligned)
  }
  if (pcm instanceof ArrayBuffer) {
    if (pcm.byteLength % 4 !== 0) {
      throw new Error(
        `Invalid PCM byte length (${pcm.byteLength}): expected multiple of 4`
      )
    }
    return new Float32Array(pcm)
  }
  throw new Error("Unsupported PCM audio payload")
}

export interface AsrService {
  getStatus(): Promise<AsrStatus>
  setDefaultLanguage(language: string | null): Promise<AsrStatus>
  downloadLanguage(language: string, signal?: AbortSignal): Promise<AsrStatus>
  removePack(packId: string): Promise<AsrStatus>
  transcribeSpaceAudio(
    session: SpaceAudioSession,
    req: SpaceTranscribeRequest,
    signal?: AbortSignal
  ): Promise<SpaceTranscribeResult>
  transcribeAudioBuffer(
    bytes: Buffer,
    mimeType: string,
    req: Omit<SpaceTranscribeRequest, "path">,
    signal?: AbortSignal
  ): Promise<Omit<SpaceTranscribeResult, "path">>
  startLiveSession(
    req: AsrLiveStartRequest,
    webContentsId?: number
  ): Promise<AsrLiveStartResult>
  pushLiveAudio(
    sessionId: string,
    pcm: PcmAudioInput
  ): Promise<AsrLiveStepResult>
  finishLiveSession(sessionId: string): Promise<AsrLiveStepResult>
  cancelLiveSession(sessionId: string): void
  cleanupForWebContents(webContentsId: number): void
  dispose(): void
}

export function createAsrService(options: AsrServiceOptions): AsrService {
  const models =
    options.modelManager ??
    new AsrModelManager({
      homeDir: options.home.home,
      fetchImpl: options.fetchImpl ?? systemProxyFetch,
    })
  const loadAddon = options.addonLoader ?? loadAsrAddon
  const requestMic =
    options.requestMicrophoneAccess ?? defaultRequestMicrophoneAccess

  const modelCache = new Map<string, NativeAsrModelHandle>()
  let lidModel: NativeLidModelHandle | null = null
  const liveSessions = new Map<string, ActiveLiveSession>()
  let activeTranscriptions = 0

  async function transcribeAbsoluteFile(
    absolutePath: string,
    req: Omit<SpaceTranscribeRequest, "path">,
    signal?: AbortSignal
  ): Promise<Omit<SpaceTranscribeResult, "path">> {
    if (activeTranscriptions >= MAX_CONCURRENT_TRANSCRIPTIONS) {
      throw new Error(
        "BUSY: Too many concurrent audio transcriptions; try again shortly."
      )
    }
    activeTranscriptions++
    try {
      let targetLang = req.language?.trim()
      if (!targetLang && req.requireConfiguredDefault) {
        const configured = await models.getDefaultLanguage()
        if (!configured) {
          throw new Error(
            "ASR_NOT_CONFIGURED: Configure a default speech model in Settings → Models."
          )
        }
        targetLang = configured
      }
      let detectedLanguage:
        | { language: string; probability: number }
        | undefined

      if (!targetLang || targetLang.toLowerCase() === "auto") {
        const { lidPath, vadPath } = await models.ensureLidReady(
          options.onProgress,
          signal
        )
        const lid = getCachedLid(lidPath, vadPath)
        const rawLid = await lid.detectFile(absolutePath, [
          ...DEFAULT_AUTO_LID_CANDIDATES,
        ])
        if (rawLid) {
          const parsed = JSON.parse(rawLid) as {
            language: string
            probability: number
          }
          detectedLanguage = parsed
          targetLang = parsed.language
        } else {
          targetLang = "en"
        }
      }

      const { pack, canonicalLang, asrPath, vadPath, paraPath } =
        await models.ensureLanguageReady(targetLang, options.onProgress, signal)
      const model = getCachedModel(pack.id, asrPath, vadPath, paraPath)

      const phrases = (req.contextPhrases ?? [])
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, 32)
      const granularity =
        req.granularity ??
        (req.includeTimestamps === false ? "text" : "segments")
      const includeWords = granularity === "words"
      const rawJson = await model.transcribeFile(
        absolutePath,
        canonicalLang,
        4,
        phrases.length ? phrases : null,
        includeWords
      )
      const parsed = JSON.parse(rawJson) as {
        language: string
        durationSec: number
        text: string
        segments: SpaceTranscribeSegment[]
        words?: Array<{ start: number; end: number; text: string }>
      }

      const includeSegments = granularity !== "text"
      return {
        language: parsed.language,
        ...(detectedLanguage ? { detectedLanguage } : {}),
        durationSec: Math.round(parsed.durationSec * 100) / 100,
        text: parsed.text,
        ...(includeSegments ? { segments: parsed.segments } : {}),
        ...(includeWords && parsed.words
          ? {
              words: parsed.words.map((w) => ({
                start: w.start,
                end: w.end,
                text: w.text,
              })),
            }
          : {}),
        modelPack: pack.id,
      }
    } finally {
      activeTranscriptions--
    }
  }

  function getCachedModel(
    packId: string,
    asrPath: string,
    vadPath: string,
    paraPath: string
  ): NativeAsrModelHandle {
    const existing = modelCache.get(packId)
    if (existing) {
      // Refresh LRU order
      modelCache.delete(packId)
      modelCache.set(packId, existing)
      return existing
    }
    const addon = loadAddon()
    const loaded = addon.NativeAsrModel.load(asrPath, vadPath, paraPath)
    if (modelCache.size >= MAX_CACHED_MODELS) {
      const oldestKey = modelCache.keys().next().value
      if (oldestKey) modelCache.delete(oldestKey)
    }
    modelCache.set(packId, loaded)
    return loaded
  }

  function getCachedLid(
    lidPath: string,
    vadPath: string
  ): NativeLidModelHandle {
    if (lidModel) return lidModel
    const addon = loadAddon()
    lidModel = addon.NativeLidModel.load(lidPath, vadPath)
    return lidModel
  }

  return {
    getStatus(): Promise<AsrStatus> {
      return models.getStatus()
    },

    setDefaultLanguage(language: string | null): Promise<AsrStatus> {
      return models.setDefaultLanguage(language)
    },

    async downloadLanguage(
      language: string,
      signal?: AbortSignal
    ): Promise<AsrStatus> {
      if (language.trim().toLowerCase() === "auto") {
        await models.ensureLidReady(options.onProgress, signal)
      } else {
        await models.ensureLanguageReady(language, options.onProgress, signal)
      }
      return models.getStatus()
    },

    async removePack(packId: string): Promise<AsrStatus> {
      modelCache.delete(packId)
      return models.removePack(packId)
    },

    async transcribeSpaceAudio(
      session: SpaceAudioSession,
      req: SpaceTranscribeRequest,
      signal?: AbortSignal
    ): Promise<SpaceTranscribeResult> {
      const { normalizedPath, absolutePath } = await requireExistingAudioFile(
        session,
        req.path
      )
      const core = await transcribeAbsoluteFile(absolutePath, req, signal)
      return {
        path: normalizedPath,
        ...core,
      }
    },

    async transcribeAudioBuffer(
      bytes: Buffer,
      mimeType: string,
      req: Omit<SpaceTranscribeRequest, "path">,
      signal?: AbortSignal
    ): Promise<Omit<SpaceTranscribeResult, "path">> {
      const ext = extensionForAudioMime(mimeType)
      const tempPath = path.join(
        os.tmpdir(),
        `eidos-plugin-asr-${randomUUID()}${ext}`
      )
      await fs.writeFile(tempPath, bytes, { mode: 0o600 })
      try {
        return await transcribeAbsoluteFile(tempPath, req, signal)
      } finally {
        await fs.unlink(tempPath).catch(() => {})
      }
    },

    async startLiveSession(
      req: AsrLiveStartRequest,
      webContentsId?: number
    ): Promise<AsrLiveStartResult> {
      const micAllowed = await requestMic()
      if (!micAllowed) {
        throw new Error(
          `${MICROPHONE_PERMISSION_DENIED_PREFIX} ${MICROPHONE_PERMISSION_GUIDANCE_MESSAGE}`
        )
      }
      const requestedLang =
        req.language?.trim() || (await models.getDefaultLanguage())
      if (!requestedLang) {
        throw new Error(
          "ASR_NOT_CONFIGURED: Configure a speech model in Settings → Models."
        )
      }
      const { pack, canonicalLang, asrPath, vadPath, paraPath } =
        await models.ensureLanguageReady(requestedLang, options.onProgress)
      const model = getCachedModel(pack.id, asrPath, vadPath, paraPath)
      const phrases = (req.contextPhrases ?? [])
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, 32)
      const handle = model.createLiveSession(
        canonicalLang,
        4,
        false,
        phrases.length ? phrases : null
      )
      const sessionId = randomUUID()
      if (liveSessions.size >= MAX_LIVE_SESSIONS) {
        handle.close()
        throw new Error(
          "BUSY: Too many active voice input sessions; finish or cancel one first."
        )
      }
      liveSessions.set(sessionId, {
        id: sessionId,
        handle,
        webContentsId,
        language: handle.lang(),
        queue: Promise.resolve(),
        closed: false,
        finishStarted: false,
      })
      return {
        sessionId,
        language: handle.lang(),
        chunkMs: model.chunkMs(),
      }
    },

    async pushLiveAudio(
      sessionId: string,
      pcm: PcmAudioInput
    ): Promise<AsrLiveStepResult> {
      const entry = liveSessions.get(sessionId)
      if (!entry) {
        throw new Error("Voice input session is no longer active.")
      }
      const samples = normalizeFloat32Pcm(pcm)
      // A push issued after finish started is rejected; pushes already
      // queued when finish/cancel is called keep their original ordering.
      if (entry.finishStarted) {
        throw new Error("Voice input session is no longer active.")
      }
      // Serialize pushes per session: the native AsyncTask pool can run
      // concurrent pushes out of order, corrupting the audio stream.
      const task = entry.queue.then(async () => {
        if (entry.closed) {
          throw new Error("Voice input session is no longer active.")
        }
        const raw = await entry.handle.push(samples)
        return JSON.parse(raw) as AsrLiveStepResult
      })
      entry.queue = task.then(
        () => undefined,
        () => undefined
      )
      return task
    },

    async finishLiveSession(sessionId: string): Promise<AsrLiveStepResult> {
      const entry = liveSessions.get(sessionId)
      if (!entry) {
        throw new Error("Voice input session is no longer active.")
      }
      if (entry.finishStarted) {
        throw new Error("Voice input session is finishing.")
      }
      entry.finishStarted = true
      liveSessions.delete(sessionId)
      const task = entry.queue.then(async () => {
        try {
          const raw = await entry.handle.finish()
          return JSON.parse(raw) as AsrLiveStepResult
        } finally {
          entry.closed = true
          entry.handle.close()
        }
      })
      entry.queue = task.then(
        () => undefined,
        () => undefined
      )
      return task
    },

    cancelLiveSession(sessionId: string): void {
      const entry = liveSessions.get(sessionId)
      if (!entry) return
      liveSessions.delete(sessionId)
      entry.closed = true
      entry.handle.close()
    },

    cleanupForWebContents(webContentsId: number): void {
      for (const [id, entry] of liveSessions) {
        if (entry.webContentsId === webContentsId) {
          liveSessions.delete(id)
          entry.closed = true
          entry.handle.close()
        }
      }
    },

    dispose(): void {
      for (const entry of liveSessions.values()) {
        entry.closed = true
        entry.handle.close()
      }
      liveSessions.clear()
      modelCache.clear()
      lidModel = null
    },
  }
}
