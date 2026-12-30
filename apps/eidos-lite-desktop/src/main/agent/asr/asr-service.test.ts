import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AsrNativeAddon } from "./asr-addon"
import { AsrModelManager } from "./asr-models"
import { createAsrService, normalizeFloat32Pcm } from "./asr-service"

describe("AsrService", () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    await Promise.all(
      tempDirs
        .splice(0)
        .map((dir) => fs.rm(dir, { recursive: true, force: true }))
    )
  })

  async function setupFixture(options?: { microphoneAllowed?: boolean }) {
    const root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-svc-"))
    )
    tempDirs.push(root)
    const homeDir = path.join(root, "home")
    const spaceRoot = path.join(root, "space")
    const modelsDir = path.join(homeDir, "models", "tinyasr")
    await fs.mkdir(modelsDir, { recursive: true })
    await fs.mkdir(spaceRoot, { recursive: true })

    // Pre-seed fake model files so tests run completely offline
    for (const file of [
      "silero_vad.onnx",
      "tinypar.tpar",
      "tinylid.bin",
      "zh.tzf",
      "en-es-it-pt.tzf",
    ]) {
      await fs.writeFile(path.join(modelsDir, file), "stub")
    }
    await fs.writeFile(path.join(spaceRoot, "meeting.wav"), "RIFFstub")
    await fs.writeFile(path.join(spaceRoot, "notes.md"), "# notes")

    const closeMock = vi.fn()
    const pushMock = vi.fn(async () =>
      JSON.stringify({
        events: [],
        committedText: "你好",
        openText: "世界",
        tailText: "",
      })
    )
    const finishMock = vi.fn(async () =>
      JSON.stringify({
        events: [],
        committedText: "",
        openText: "",
        tailText: "",
        replacedText: "你好，世界。",
      })
    )
    const transcribeFileMock = vi.fn(async (_p: string, lang: string) =>
      JSON.stringify({
        language: lang,
        durationSec: 4.25,
        text: "测试转写文本。",
        segments: [{ start: 0, end: 4.25, text: "测试转写文本。" }],
      })
    )
    const detectFileMock = vi.fn(async () =>
      JSON.stringify({ language: "zh", probability: 0.97 })
    )

    const mockAddon: AsrNativeAddon = {
      tinyasrVersion: () => 10,
      NativeAsrModel: {
        load: vi.fn(() => ({
          langs: () => ["zh-Hans", "zh-Hant"],
          chunkMs: () => 320,
          transcribeFile: transcribeFileMock,
          createLiveSession: vi.fn((lang: string) => ({
            lang: () => lang,
            push: pushMock,
            finish: finishMock,
            close: closeMock,
          })),
        })),
      },
      NativeLidModel: {
        load: vi.fn(() => ({
          detectFile: detectFileMock,
          detectPcm: vi.fn(() => null),
        })),
      },
    }

    const service = createAsrService({
      home: { home: homeDir },
      addonLoader: () => mockAddon,
      requestMicrophoneAccess: async () => options?.microphoneAllowed ?? true,
      modelManager: new AsrModelManager({ homeDir }),
    })

    return {
      service,
      spaceRoot,
      transcribeFileMock,
      detectFileMock,
      pushMock,
      finishMock,
      closeMock,
    }
  }

  it("rejects live dictation with coded microphone guidance when denied", async () => {
    const { service } = await setupFixture({ microphoneAllowed: false })
    await expect(service.startLiveSession({ language: "en" })).rejects.toThrow(
      "MICROPHONE_PERMISSION_DENIED: Microphone access was denied for voice input. On macOS, open System Settings → Privacy & Security → Microphone and enable Eidos Lite, then try again."
    )
  })

  it("auto-detects language and transcribes a valid Space audio file", async () => {
    const { service, spaceRoot, detectFileMock, transcribeFileMock } =
      await setupFixture()
    const result = await service.transcribeSpaceAudio(
      { canonical: { root: spaceRoot, name: "Demo" } },
      { path: "meeting.wav", language: "auto", contextPhrases: ["Eidos"] }
    )
    expect(detectFileMock).toHaveBeenCalledOnce()
    expect(transcribeFileMock).toHaveBeenCalledWith(
      path.join(spaceRoot, "meeting.wav"),
      "zh-Hans",
      4,
      ["Eidos"],
      false
    )
    expect(result).toMatchObject({
      path: "meeting.wav",
      language: "zh-Hans",
      detectedLanguage: { language: "zh", probability: 0.97 },
      durationSec: 4.25,
      text: "测试转写文本。",
      modelPack: "zh",
    })
  })

  it("rejects traversal, hidden paths, .eidos files, and non-audio files", async () => {
    const { service, spaceRoot } = await setupFixture()
    const session = { canonical: { root: spaceRoot } }
    await expect(
      service.transcribeSpaceAudio(session, { path: "../secret.wav" })
    ).rejects.toThrow(/INVALID_REQUEST/)
    await expect(
      service.transcribeSpaceAudio(session, { path: ".hidden/a.wav" })
    ).rejects.toThrow(/INVALID_REQUEST/)
    await expect(
      service.transcribeSpaceAudio(session, { path: "data.eidos" })
    ).rejects.toThrow(/INVALID_REQUEST/)
    await expect(
      service.transcribeSpaceAudio(session, { path: "notes.md" })
    ).rejects.toThrow(/UNSUPPORTED_FORMAT/)
    await expect(
      service.transcribeSpaceAudio(session, { path: "missing.mp3" })
    ).rejects.toThrow(/NOT_FOUND/)
  })

  it("manages live dictation sessions and cleans up by webContentsId", async () => {
    const { service, pushMock, finishMock, closeMock } = await setupFixture()
    const started = await service.startLiveSession(
      { language: "zh", contextPhrases: ["Pite"] },
      42
    )
    expect(started.language).toBe("zh-Hans")
    expect(started.chunkMs).toBe(320)

    const step = await service.pushLiveAudio(
      started.sessionId,
      new Float32Array(3200)
    )
    expect(pushMock).toHaveBeenCalledOnce()
    expect(step.committedText).toBe("你好")

    const final = await service.finishLiveSession(started.sessionId)
    expect(finishMock).toHaveBeenCalledOnce()
    expect(final.replacedText).toBe("你好，世界。")
    expect(closeMock).toHaveBeenCalledOnce()

    // Session is removed after finish
    await expect(
      service.pushLiveAudio(started.sessionId, new Float32Array(160))
    ).rejects.toThrow(/no longer active/)

    // Cleanup on webContents close
    const second = await service.startLiveSession({ language: "en" }, 99)
    service.cleanupForWebContents(99)
    await expect(service.finishLiveSession(second.sessionId)).rejects.toThrow(
      /no longer active/
    )
  })

  it("reconstructs Float32Array PCM losslessly from Uint8Array IPC views with non-zero byteOffset", () => {
    const expected = new Float32Array([0.0, -0.5, 0.25, 0.875])
    const padded = new Uint8Array(3 + expected.byteLength + 2)
    padded.set(new Uint8Array(expected.buffer), 3)
    const slice = padded.subarray(3, 3 + expected.byteLength)
    const reconstructed = normalizeFloat32Pcm(slice)
    expect(Array.from(reconstructed)).toEqual(Array.from(expected))
  })

  it("serializes concurrent pushes so native calls stay in order", async () => {
    const { service, pushMock } = await setupFixture()
    const started = await service.startLiveSession({ language: "zh" }, 7)
    let releaseFirst!: (value: string) => void
    pushMock.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          releaseFirst = resolve
        })
    )
    const first = service.pushLiveAudio(
      started.sessionId,
      new Float32Array([1])
    )
    const second = service.pushLiveAudio(
      started.sessionId,
      new Float32Array([2])
    )
    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1))
    releaseFirst(JSON.stringify({ committedText: "a" }))
    await expect(first).resolves.toMatchObject({ committedText: "a" })
    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledTimes(2))
    await expect(second).resolves.toMatchObject({ committedText: "你好" })
    service.cancelLiveSession(started.sessionId)
  })

  it("queued push after cancel never reaches the native handle", async () => {
    const { service, pushMock, closeMock } = await setupFixture()
    const started = await service.startLiveSession({ language: "zh" }, 8)
    let releaseFirst!: (value: string) => void
    pushMock.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          releaseFirst = resolve
        })
    )
    const first = service.pushLiveAudio(
      started.sessionId,
      new Float32Array([1])
    )
    const queued = service.pushLiveAudio(
      started.sessionId,
      new Float32Array([2])
    )
    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1))
    service.cancelLiveSession(started.sessionId)
    expect(closeMock).toHaveBeenCalled()
    releaseFirst(JSON.stringify({ committedText: "late" }))
    await expect(first).resolves.toMatchObject({ committedText: "late" })
    await expect(queued).rejects.toThrow(/no longer active/)
    expect(pushMock).toHaveBeenCalledTimes(1)
    await expect(service.finishLiveSession(started.sessionId)).rejects.toThrow(
      /no longer active/
    )
  })

  it("finish waits for an in-flight push before finishing", async () => {
    const { service, pushMock, finishMock } = await setupFixture()
    const started = await service.startLiveSession({ language: "zh" }, 9)
    let releaseFirst!: (value: string) => void
    pushMock.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          releaseFirst = resolve
        })
    )
    const first = service.pushLiveAudio(
      started.sessionId,
      new Float32Array([1])
    )
    const finishing = service.finishLiveSession(started.sessionId)
    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledTimes(1))
    expect(finishMock).not.toHaveBeenCalled()
    releaseFirst(JSON.stringify({ committedText: "a" }))
    await expect(first).resolves.toMatchObject({ committedText: "a" })
    await expect(finishing).resolves.toMatchObject({
      replacedText: "你好，世界。",
    })
    expect(finishMock).toHaveBeenCalledTimes(1)
  })

  it("persists defaultLanguage and rejects live session when not configured", async () => {
    const { service } = await setupFixture()
    const cleared = await service.setDefaultLanguage(null)
    expect(cleared.defaultLanguage).toBeNull()
    await expect(service.startLiveSession({})).rejects.toThrow(
      /ASR_NOT_CONFIGURED/
    )
    const setZh = await service.setDefaultLanguage("zh")
    expect(setZh.defaultLanguage).toBe("zh")
  })

  it("removing the default pack clears the configured default language", async () => {
    const { service, spaceRoot } = await setupFixture()
    await service.setDefaultLanguage("zh")
    const status = await service.removePack("zh")
    expect(status.installedPacks).not.toContain("zh")
    expect(status.defaultLanguage).toBeNull()
    await expect(
      fs.stat(path.join(spaceRoot, "..", "home", "models", "tinyasr", "zh.tzf"))
    ).rejects.toThrow()
  })
})
