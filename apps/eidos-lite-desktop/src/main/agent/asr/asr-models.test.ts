import fs from "node:fs/promises"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, describe, expect, it } from "vitest"
import { ASR_SHARED_ASSETS, resolvePackForLanguage } from "./asr-catalog"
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
})
