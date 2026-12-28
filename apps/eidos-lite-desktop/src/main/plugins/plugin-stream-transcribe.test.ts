import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { encodePackage } from "@eidos.space/plugin-runtime/package"
import { PLUGIN_PROTOCOL } from "@eidos.space/plugin-runtime/rpc"
import type { PluginManifest } from "@eidos.space/plugin-sdk"
import type { AsrService } from "../agent/asr/asr-service"
import { executionReview } from "./plugin-execution-consent"
import { PluginService, type PluginDocumentSession } from "./plugin-service"
import { PluginStore } from "./plugin-store"

describe("PluginService streaming files and ai.transcribe", () => {
  const dirs: string[] = []
  const services: PluginService[] = []

  afterEach(async () => {
    for (const s of services.splice(0)) s.dispose()
    for (const dir of dirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  async function setup(options: {
    manifest: PluginManifest
    asrService?: Partial<AsrService>
    approveAgent?: boolean
  }) {
    const rawDir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-pst-"))
    const baseDir = await fs.realpath(rawDir)
    dirs.push(baseDir)
    const storeDir = path.join(baseDir, "store")
    const spaceRoot = path.join(baseDir, "space")
    await fs.mkdir(spaceRoot, { recursive: true })

    const store = new PluginStore(storeDir)
    const bytes = encodePackage(options.manifest, {
      "./main.ts": "export default function mount() {}",
    })
    const hash = await store.install(bytes, "space-a")
    await store.enable(options.manifest.id, true, "space-a")
    if (options.approveAgent) {
      await store.approveExecution(
        options.manifest.id,
        "space-a",
        hash,
        "agentApproval"
      )
    }

    const mockAsr: AsrService = {
      getStatus: vi.fn(),
      setDefaultLanguage: vi.fn(),
      downloadLanguage: vi.fn(),
      removePack: vi.fn(),
      transcribeSpaceAudio: vi.fn(),
      transcribeAudioBuffer: vi.fn(),
      startLiveSession: vi.fn(),
      pushLiveAudio: vi.fn(),
      finishLiveSession: vi.fn(),
      cancelLiveSession: vi.fn(),
      cleanupForWebContents: vi.fn(),
      dispose: vi.fn(),
      ...options.asrService,
    }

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
      mockAsr
    )
    services.push(service)

    const session: PluginDocumentSession = {
      canonical: { id: "space-a", root: spaceRoot },
      previewTextFile: vi.fn(),
      saveTextFile: vi.fn(),
    }

    const rpc = (ticket: string, method: string, params: unknown = {}) =>
      service.request(1, session, ticket, {
        protocol: PLUGIN_PROTOCOL,
        apiVersion: 1,
        id: crypto.randomUUID(),
        method,
        params,
      })

    return { spaceRoot, store, service, session, mockAsr, rpc }
  }

  it("handles fs.stream.* read and atomic write RPCs with permission enforcement", async () => {
    const manifest: PluginManifest = {
      apiVersion: 1,
      requires: { pluginApi: "3.23.0" },
      id: "example.stream",
      name: "Stream",
      version: "1.0.0",
      workspace: { files: { read: true, write: true } },
      views: [
        {
          id: "home",
          title: "Home",
          kind: "page",
          entry: "./main.ts",
          access: "write",
        },
      ],
      placements: [{ location: "navigation", view: "home" }],
    }
    const { spaceRoot, service, session, rpc } = await setup({ manifest })
    await fs.writeFile(path.join(spaceRoot, "audio.wav"), "0123456789")

    const opened = await service.openPage(1, session, `${manifest.id}/home`)
    const ticket = opened.instance!.ticket

    const statRes = await rpc(ticket, "fs.stream.stat", { path: "audio.wav" })
    expect(statRes.response).toMatchObject({
      result: {
        path: "audio.wav",
        name: "audio.wav",
        size: 10,
        type: "audio/wav",
      },
    })

    const openRead = await rpc(ticket, "fs.stream.openRead", {
      path: "audio.wav",
      start: 2,
      end: 7,
    })
    const readId = (openRead.response as { result: { streamId: string } })
      .result.streamId
    const chunk = await rpc(ticket, "fs.stream.read", {
      streamId: readId,
      maxBytes: 1024,
    })
    expect(chunk.response).toMatchObject({
      result: {
        data: Buffer.from("23456").toString("base64"),
        done: true,
      },
    })

    const openWrite = await rpc(ticket, "fs.stream.openWrite", {
      path: "copy.txt",
    })
    const writeId = (openWrite.response as { result: { streamId: string } })
      .result.streamId
    await rpc(ticket, "fs.stream.write", {
      streamId: writeId,
      data: Buffer.from("streamed").toString("base64"),
    })
    await rpc(ticket, "fs.stream.commit", { streamId: writeId })
    expect(await fs.readFile(path.join(spaceRoot, "copy.txt"), "utf8")).toBe(
      "streamed"
    )

    // Embedded instances cannot write via stream
    const inst = service.instances.get(ticket)!
    inst.embedded = true
    const blocked = await rpc(ticket, "fs.stream.openWrite", {
      path: "blocked.txt",
    })
    expect(blocked.response).toMatchObject({
      error: { code: "PERMISSION_DENIED" },
    })
  })

  it("handles ai.transcribe for file and bytes sources and maps ASR errors", async () => {
    const manifest: PluginManifest = {
      apiVersion: 1,
      requires: { pluginApi: "3.23.0" },
      id: "example.transcribe",
      name: "Transcribe",
      version: "1.0.0",
      ai: ["transcribe"],
      workspace: { files: { read: true } },
      views: [
        {
          id: "home",
          title: "Home",
          kind: "page",
          entry: "./main.ts",
        },
      ],
      placements: [{ location: "navigation", view: "home" }],
    }
    const transcribeSpaceAudio = vi.fn().mockResolvedValue({
      path: "meeting.m4a",
      language: "en",
      durationSec: 4.2,
      text: "hello world",
      segments: [{ start: 0, end: 4.2, text: "hello world" }],
      modelPack: "en-es-it-pt",
    })
    const transcribeAudioBuffer = vi.fn().mockResolvedValue({
      language: "zh",
      durationSec: 1.5,
      text: "你好",
      words: [{ start: 0, end: 1.5, text: "你好" }],
      modelPack: "zh",
    })
    const { service, session, rpc } = await setup({
      manifest,
      approveAgent: true,
      asrService: { transcribeSpaceAudio, transcribeAudioBuffer },
    })
    const opened = await service.openPage(1, session, `${manifest.id}/home`)
    const ticket = opened.instance!.ticket

    // Space-file zero-copy path
    const r1 = await rpc(ticket, "ai.transcribe", {
      source: { kind: "file", path: "meeting.m4a" },
      language: "en",
      granularity: "segments",
    })
    expect(r1.response).toMatchObject({
      result: {
        text: "hello world",
        language: "en",
        durationSec: 4.2,
        segments: [{ start: 0, end: 4.2, text: "hello world" }],
      },
    })
    expect(
      (r1.response as { result: Record<string, unknown> }).result.modelPack
    ).toBeUndefined()
    expect(transcribeSpaceAudio).toHaveBeenCalledWith(
      { canonical: { root: session.canonical.root } },
      expect.objectContaining({
        path: "meeting.m4a",
        language: "en",
        granularity: "segments",
        requireConfiguredDefault: false,
      }),
      expect.any(AbortSignal)
    )

    // Raw bytes path
    const r2 = await rpc(ticket, "ai.transcribe", {
      source: {
        kind: "bytes",
        mimeType: "audio/wav",
        data: Buffer.from([1, 2, 3]).toString("base64"),
      },
      granularity: "words",
    })
    expect(r2.response).toMatchObject({
      result: {
        text: "你好",
        language: "zh",
        durationSec: 1.5,
        words: [{ start: 0, end: 1.5, text: "你好" }],
      },
    })
    expect(transcribeAudioBuffer).toHaveBeenCalledWith(
      Buffer.from([1, 2, 3]),
      "audio/wav",
      expect.objectContaining({
        granularity: "words",
        requireConfiguredDefault: true,
      }),
      expect.any(AbortSignal)
    )

    // Error mapping: ASR_NOT_CONFIGURED -> DEPENDENCY_MISSING
    transcribeSpaceAudio.mockRejectedValueOnce(
      new Error("ASR_NOT_CONFIGURED: Configure a speech model")
    )
    const missing = await rpc(ticket, "ai.transcribe", {
      source: { kind: "file", path: "meeting.m4a" },
    })
    expect(missing.response).toMatchObject({
      error: { code: "DEPENDENCY_MISSING" },
    })

    // Error mapping: BUSY -> BUSY
    transcribeSpaceAudio.mockRejectedValueOnce(
      new Error("BUSY: Too many concurrent audio transcriptions")
    )
    const busy = await rpc(ticket, "ai.transcribe", {
      source: { kind: "file", path: "meeting.m4a" },
    })
    expect(busy.response).toMatchObject({
      error: { code: "BUSY" },
    })
  })

  it("denies ai.transcribe file when workspace file read is not declared", async () => {
    const manifest: PluginManifest = {
      apiVersion: 1,
      requires: { pluginApi: "3.23.0" },
      id: "example.no-fs",
      name: "NoFS",
      version: "1.0.0",
      ai: ["transcribe"],
      views: [
        {
          id: "home",
          title: "Home",
          kind: "page",
          entry: "./main.ts",
        },
      ],
      placements: [{ location: "navigation", view: "home" }],
    }
    const { service, session, rpc } = await setup({
      manifest,
      approveAgent: true,
    })
    const opened = await service.openPage(1, session, `${manifest.id}/home`)
    const res = await rpc(opened.instance!.ticket, "ai.transcribe", {
      source: { kind: "file", path: "secret.wav" },
    })
    expect(res.response).toMatchObject({
      error: { code: "PERMISSION_DENIED" },
    })
  })

  it("describes local transcription accurately in executionReview without external charge warning", async () => {
    const manifest: PluginManifest = {
      apiVersion: 1,
      requires: { pluginApi: "3.23.0" },
      id: "eidos.audio-transcribe",
      name: "Audio Transcribe",
      version: "1.0.0",
      ai: ["transcribe"],
      workspace: { files: { read: true, write: true } },
      extension: "./extension.ts",
      actions: [
        {
          id: "transcribe-to-txt",
          title: "Transcribe to text file",
          context: "file",
          access: "write",
          extensions: [".wav", ".m4a"],
        },
      ],
      placements: [{ location: "file/context", action: "transcribe-to-txt" }],
    }
    const review = await executionReview(manifest, "hash-1")
    expect(review.detail).toContain("Local audio transcription: transcribe")
    expect(review.detail).not.toContain("incur charges")
  })
})
