import fs from "node:fs/promises"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  ASR_LANGUAGE_PACKS,
  ASR_SHARED_ASSETS,
  DEFAULT_AUTO_LID_CANDIDATES,
  SUPPORTED_AUTO_LID_CANDIDATES,
  assetDownloadUrls,
  resolvePackForLanguage,
} from "./asr-catalog"
import { AsrModelManager } from "./asr-models"

describe("TinyASR catalog and model manager", () => {
  const tempDirs: string[] = []
  const servers: http.Server[] = []

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolve) => {
            srv.close(() => resolve())
          })
      )
    )
    await Promise.all(
      tempDirs
        .splice(0)
        .map((dir) => fs.rm(dir, { recursive: true, force: true }))
    )
  })

  it("resolves language codes to packs and prefers installed packs", () => {
    expect(resolvePackForLanguage("zh-CN")).toMatchObject({
      pack: { id: "zh" },
      canonicalLang: "zh-Hans",
    })
    expect(resolvePackForLanguage("zh-TW")).toMatchObject({
      pack: { id: "zh" },
      canonicalLang: "zh-Hant",
    })
    expect(resolvePackForLanguage("en-US")).toMatchObject({
      pack: { id: "en-es-it-pt" },
      canonicalLang: "en",
    })
    expect(resolvePackForLanguage("en", new Set(["en-ru-uk"]))).toMatchObject({
      pack: { id: "en-ru-uk" },
      canonicalLang: "en",
    })
    expect(() => resolvePackForLanguage("xx-unknown")).toThrow(
      /Unsupported TinyASR language/
    )
  })

  it("contains all 38 real packs with verified sizes and download URLs", () => {
    const expectedPacks: Record<string, number> = {
      am: 36_730_123,
      ar: 31_288_207,
      be: 36_771_925,
      "bg-sr-hr-bs-sl-mk": 36_792_926,
      bn: 35_834_382,
      el: 35_845_004,
      "en-es-it-pt": 32_201_841,
      "en-fa": 30_111_631,
      "en-km": 30_127_841,
      "en-ru-uk": 33_400_935,
      fa: 35_815_700,
      "fr-de": 32_274_593,
      "gu-bn-pa-si-or-as": 38_290_793,
      he: 37_799_563,
      "hi-mr-ur": 31_845_599,
      "hu-fi-et": 37_774_766,
      "id-ms": 31_307_751,
      ja: 38_764_152,
      "ka-hy": 36_813_389,
      "kk-ky": 37_766_871,
      ko: 37_771_646,
      ku: 36_787_172,
      "lt-lv": 36_807_639,
      mn: 36_715_471,
      my: 35_838_550,
      "nl-sv-no-da-is-af": 38_278_216,
      "pl-cs-sk": 31_813_790,
      "ro-sq": 36_809_390,
      "ta-te-kn-ml": 38_749_394,
      tg: 36_742_404,
      "th-lo": 36_804_890,
      tk: 36_778_359,
      "tr-az": 31_313_514,
      "tt-ba": 37_754_690,
      uz: 34_192_850,
      vi: 36_794_081,
      yue: 39_728_127,
      zh: 37_248_441,
    }
    expect(ASR_LANGUAGE_PACKS).toHaveLength(38)
    expect(
      Object.fromEntries(ASR_LANGUAGE_PACKS.map((p) => [p.id, p.approxBytes]))
    ).toEqual(expectedPacks)
    expect(new Set(ASR_LANGUAGE_PACKS.map((p) => p.id)).size).toBe(38)
    for (const pack of ASR_LANGUAGE_PACKS) {
      expect(pack.localFile).toBe(`${pack.id}.tzf`)
      expect(pack.remoteFile).toBe(`${pack.id}.tzf.gz`)
      expect(pack.approxBytes).toBeGreaterThan(29_000_000)
      expect(pack.approxBytes).toBeLessThan(40_000_000)
      expect(pack.languages.length).toBeGreaterThan(0)
    }
    expect(ASR_SHARED_ASSETS.vad.approxBytes).toBe(1_936_861)
    expect(ASR_SHARED_ASSETS.para.approxBytes).toBe(714_848)
    expect(ASR_SHARED_ASSETS.lid.approxBytes).toBe(3_878_012)
  })

  it("builds HF models/ first, pinned GitHub fallback second, and retains override", () => {
    for (const pack of ASR_LANGUAGE_PACKS) {
      const urls = assetDownloadUrls(pack.remoteFile, {})
      expect(urls).toEqual([
        `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/${pack.id}.tzf.gz`,
        `https://raw.githubusercontent.com/dkaraush/tinyasr/39021c5372df3d311c9968583c60331e03ab097b/models/${pack.id}.tzf.gz`,
      ])
    }
    for (const asset of Object.values(ASR_SHARED_ASSETS)) {
      const urls = assetDownloadUrls(asset.remoteFile, {})
      expect(urls[0]).toBe(
        `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/${asset.remoteFile}`
      )
      expect(urls[1]).toBe(
        `https://raw.githubusercontent.com/dkaraush/tinyasr/39021c5372df3d311c9968583c60331e03ab097b/models/${asset.remoteFile}`
      )
    }
    expect(
      assetDownloadUrls("zh.tzf.gz", {
        EIDOS_ASR_MODEL_BASE_URL: " https://mirror.example/models/ ",
      })
    ).toEqual(["https://mirror.example/models/zh.tzf.gz"])
  })

  it("resolves explicit variant codes checked against the actual engine files", () => {
    const cases: Array<[string, string, string]> = [
      ["zh-Hans", "zh", "zh-Hans"],
      ["zh-Hant", "zh", "zh-Hant"],
      ["yue", "yue", "yue"],
      ["ar-EG", "ar", "ar-EG"],
      ["ar", "ar", "ar"],
      ["sr_latn", "bg-sr-hr-bs-sl-mk", "sr_latn"],
      ["sr-Latn", "bg-sr-hr-bs-sl-mk", "sr_latn"],
      ["hi-Deva", "hi-mr-ur", "hi-Deva"],
      ["mr-Deva", "hi-mr-ur", "mr-Deva"],
      ["ja-Hira", "ja", "ja-Hira"],
      ["ja-Kana", "ja", "ja-Kana"],
      ["ku", "ku", "ku-Kurmanji"],
      ["ku-Kurmanji", "ku", "ku-Kurmanji"],
      ["ku-Sorani", "ku", "ku-Sorani"],
      ["ckb", "ku", "ku-Sorani"],
      ["kmr", "ku", "ku-Kurmanji"],
      ["no", "nl-sv-no-da-is-af", "no-Bokmål"],
      ["no-Bokmål", "nl-sv-no-da-is-af", "no-Bokmål"],
      ["no-Nynorsk", "nl-sv-no-da-is-af", "no-Nynorsk"],
      ["nb", "nl-sv-no-da-is-af", "no-Bokmål"],
      ["nn", "nl-sv-no-da-is-af", "no-Nynorsk"],
      ["uz", "uz", "uz-Latn"],
      ["uz-Latn", "uz", "uz-Latn"],
      ["uz-Cyrl", "uz", "uz-Cyrl"],
      ["uz-Latin-Russian", "uz", "uz-Latin-Russian"],
    ]
    for (const [input, packId, canonical] of cases) {
      expect(resolvePackForLanguage(input)).toMatchObject({
        pack: { id: packId },
        canonicalLang: canonical,
      })
    }
  })

  it("keeps every pack language resolvable and honors installed preference for duplicates", () => {
    for (const pack of ASR_LANGUAGE_PACKS) {
      for (const lang of pack.languages) {
        const resolved = resolvePackForLanguage(lang)
        expect(pack.languages).toContain(resolved.canonicalLang)
      }
    }
    expect(resolvePackForLanguage("fa", new Set(["fa"]))).toMatchObject({
      pack: { id: "fa" },
      canonicalLang: "fa",
    })
    expect(resolvePackForLanguage("fa", new Set(["en-fa"]))).toMatchObject({
      pack: { id: "en-fa" },
      canonicalLang: "fa",
    })
    expect(resolvePackForLanguage("en", new Set(["uz"]))).toMatchObject({
      pack: { id: "uz" },
      canonicalLang: "en",
    })
    expect(
      resolvePackForLanguage("bn", new Set(["gu-bn-pa-si-or-as"]))
    ).toMatchObject({ pack: { id: "gu-bn-pa-si-or-as" }, canonicalLang: "bn" })
    expect(resolvePackForLanguage("bn")).toMatchObject({
      pack: { id: "bn" },
      canonicalLang: "bn",
    })
    expect(() => resolvePackForLanguage("ca")).toThrow(/Unsupported/)
    expect(() => resolvePackForLanguage("ne")).toThrow(/Unsupported/)
  })

  it("defines auto LID candidates that all resolve, preserving current defaults", () => {
    expect(DEFAULT_AUTO_LID_CANDIDATES).toEqual([
      "zh",
      "en",
      "ja",
      "ko",
      "es",
      "fr",
      "de",
      "pt",
      "it",
      "ru",
      "uk",
      "yue",
    ] as const)
    expect(SUPPORTED_AUTO_LID_CANDIDATES).toHaveLength(74)
    for (const code of SUPPORTED_AUTO_LID_CANDIDATES) {
      expect(() => resolvePackForLanguage(code)).not.toThrow()
    }
    for (const code of DEFAULT_AUTO_LID_CANDIDATES) {
      expect(SUPPORTED_AUTO_LID_CANDIDATES).toContain(code)
    }
  })

  it("status lists all packs with no surprise downloads on a fresh home", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-status-"))
    tempDirs.push(dir)
    const manager = new AsrModelManager({ homeDir: dir, env: {} })
    const status = await manager.getStatus()
    expect(status.availablePacks).toHaveLength(38)
    expect(status.installedPacks).toEqual([])
    expect(status.vadInstalled).toBe(false)
    expect(status.defaultLanguage).toBeNull()
    expect(status.totalBytes).toBe(0)
    for (const pack of status.availablePacks) {
      expect(pack.installed).toBe(false)
      expect(pack.approxBytes).toBeGreaterThan(0)
    }
    const zhPack = status.availablePacks.find((p) => p.id === "zh")
    expect(zhPack).toMatchObject({ languages: ["zh", "zh-Hans", "zh-Hant"] })
  })

  it("clears default when removing the sole installed pack for a duplicate language", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-remove-"))
    tempDirs.push(dir)
    const manager = new AsrModelManager({ homeDir: dir, env: {} })
    const modelsDir = path.join(dir, "models", "tinyasr")
    await fs.mkdir(modelsDir, { recursive: true })
    await fs.writeFile(path.join(modelsDir, "en-ru-uk.tzf"), "stub")
    await manager.setDefaultLanguage("en")
    const status = await manager.removePack("en-ru-uk")
    expect(status.installedPacks).not.toContain("en-ru-uk")
    expect(status.defaultLanguage).toBeNull()
  })

  it("retains default when removing a duplicate pack but another installed pack matches", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-retain-"))
    tempDirs.push(dir)
    const manager = new AsrModelManager({ homeDir: dir, env: {} })
    const modelsDir = path.join(dir, "models", "tinyasr")
    await fs.mkdir(modelsDir, { recursive: true })
    await fs.writeFile(path.join(modelsDir, "en-ru-uk.tzf"), "stub")
    await fs.writeFile(path.join(modelsDir, "en-es-it-pt.tzf"), "stub")
    await manager.setDefaultLanguage("en")
    const status = await manager.removePack("en-ru-uk")
    expect(status.installedPacks).toContain("en-es-it-pt")
    expect(status.defaultLanguage).toBe("en")
  })

  it("retains fa default from sole fa pack after removing en-fa, and clears when fa removed", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-fa-"))
    tempDirs.push(dir)
    const manager = new AsrModelManager({ homeDir: dir, env: {} })
    const modelsDir = path.join(dir, "models", "tinyasr")
    await fs.mkdir(modelsDir, { recursive: true })
    await fs.writeFile(path.join(modelsDir, "fa.tzf"), "stub")
    await manager.setDefaultLanguage("fa")
    const afterEnFa = await manager.removePack("en-fa")
    expect(afterEnFa.installedPacks).toContain("fa")
    expect(afterEnFa.defaultLanguage).toBe("fa")
    const afterFa = await manager.removePack("fa")
    expect(afterFa.installedPacks).not.toContain("fa")
    expect(afterFa.defaultLanguage).toBeNull()
  })

  it("downloads, gunzips, and caches assets atomically with deduplication", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-models-"))
    tempDirs.push(dir)

    const payload = Buffer.from("synthetic-silero-vad-onnx-bytes")
    const gzipped = gzipSync(payload)
    let requestCount = 0

    const server = http.createServer((req, res) => {
      requestCount++
      if (req.url === "/silero_vad.onnx.gz") {
        res.writeHead(200, {
          "content-type": "application/gzip",
          "content-length": String(gzipped.length),
        })
        res.end(gzipped)
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const addr = server.address() as { port: number }
    const baseUrl = `http://127.0.0.1:${addr.port}`

    const manager = new AsrModelManager({
      homeDir: dir,
      env: { EIDOS_ASR_MODEL_BASE_URL: baseUrl },
    })

    const percents: number[] = []
    const [p1, p2] = await Promise.all([
      manager.ensureAsset(ASR_SHARED_ASSETS.vad, "en", (e) =>
        percents.push(e.percent)
      ),
      manager.ensureAsset(ASR_SHARED_ASSETS.vad, "en"),
    ])

    expect(p1).toBe(p2)
    expect(requestCount).toBe(1)
    expect(await fs.readFile(p1)).toEqual(payload)
    expect(percents.at(-1)).toBe(100)

    // Subsequent call uses cache without network request
    const p3 = await manager.ensureAsset(ASR_SHARED_ASSETS.vad, "en")
    expect(p3).toBe(p1)
    expect(requestCount).toBe(1)

    const status = await manager.getStatus()
    expect(status.vadInstalled).toBe(true)
    expect(status.totalBytes).toBe(payload.length)
  })

  it("emits monotonic aggregate progress across vad, para, and language pack", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-seq-"))
    tempDirs.push(dir)
    const compressed = gzipSync(Buffer.from("mock-model-payload".repeat(32)))

    const manager = new AsrModelManager({
      homeDir: dir,
      fetchImpl: (async () =>
        new Response(new Uint8Array(compressed), {
          status: 200,
          headers: { "content-length": String(compressed.byteLength) },
        })) as typeof fetch,
    })

    const events: Array<{ status: string; percent: number }> = []
    await manager.ensureLanguageReady("zh", (progress) => {
      events.push({ status: progress.status, percent: progress.percent })
    })

    expect(events.length).toBeGreaterThan(2)
    expect(events.at(-1)).toEqual({ status: "ready", percent: 100 })
    expect(events.slice(0, -1).every((e) => e.status === "downloading")).toBe(
      true
    )
    for (let i = 1; i < events.length; i++) {
      expect(events[i]!.percent).toBeGreaterThanOrEqual(events[i - 1]!.percent)
    }
  })

  it("replays current progress to concurrent ensureAsset listeners", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-replay-"))
    tempDirs.push(dir)
    const payload = Buffer.from(new Uint8Array(1024).fill(7))
    const compressed = gzipSync(payload)
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const manager = new AsrModelManager({
      homeDir: dir,
      env: {},
      fetchImpl: (async () => {
        const body = new ReadableStream<Uint8Array>({
          start(streamController) {
            controller = streamController
            markStarted()
          },
        })
        return new Response(body, {
          status: 200,
          headers: { "content-length": String(compressed.byteLength) },
        })
      }) as typeof fetch,
    })

    const firstEvents: number[] = []
    const first = manager.ensureAsset(
      ASR_SHARED_ASSETS.vad,
      "en",
      (progress) => {
        firstEvents.push(progress.percent)
      }
    )
    await started
    controller.enqueue(new Uint8Array(compressed))
    await vi.waitFor(() => expect(firstEvents).toContain(99))

    const secondEvents: number[] = []
    const second = manager.ensureAsset(
      ASR_SHARED_ASSETS.vad,
      "en",
      (progress) => {
        secondEvents.push(progress.percent)
      }
    )
    expect(secondEvents).toEqual([99])

    controller.close()
    await expect(Promise.all([first, second])).resolves.toHaveLength(2)
    expect(secondEvents).toEqual([99, 100])
  })

  it("isolates progress listener failures from model downloads", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-listener-"))
    tempDirs.push(dir)
    const payload = Buffer.from("listener-safe-model")
    const compressed = gzipSync(payload)
    let requests = 0
    const manager = new AsrModelManager({
      homeDir: dir,
      env: {},
      fetchImpl: (async () => {
        requests += 1
        return new Response(new Uint8Array(compressed), {
          status: 200,
          headers: { "content-length": String(compressed.byteLength) },
        })
      }) as typeof fetch,
    })

    const downloadedPath = await manager.ensureAsset(
      ASR_SHARED_ASSETS.vad,
      "en",
      () => {
        throw new Error("progress UI unavailable")
      }
    )
    expect(requests).toBe(1)
    expect(await fs.readFile(downloadedPath)).toEqual(payload)
  })

  it("cancels failed response bodies before retrying the fallback mirror", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-asr-retry-"))
    tempDirs.push(dir)
    const payload = Buffer.from("fallback-model")
    const compressed = gzipSync(payload)
    let requests = 0
    let cancelled = 0
    const manager = new AsrModelManager({
      homeDir: dir,
      env: {},
      fetchImpl: (async () => {
        requests += 1
        if (requests === 1) {
          const body = new ReadableStream<Uint8Array>({
            cancel() {
              cancelled += 1
            },
          })
          return new Response(body, { status: 503 })
        }
        return new Response(new Uint8Array(compressed), {
          status: 200,
          headers: { "content-length": String(compressed.byteLength) },
        })
      }) as typeof fetch,
    })

    const downloadedPath = await manager.ensureAsset(
      ASR_SHARED_ASSETS.vad,
      "en"
    )
    expect(requests).toBe(2)
    expect(cancelled).toBe(1)
    expect(await fs.readFile(downloadedPath)).toEqual(payload)
  })
})
