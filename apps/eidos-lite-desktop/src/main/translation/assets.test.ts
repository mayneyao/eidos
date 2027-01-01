import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  KNOWN_TRANSLATION_LANGUAGES,
  TINYTRANSLATE_MODEL_BASE_URL,
  TranslationModelCache,
  gitBlobSha1,
  isKnownTranslationLanguage,
  translationModelFileNames,
} from "./assets"

const tempDirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-translation-"))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true }))
  )
})

/** Deterministic per-file contents plus their git-blob SHA-1s. */
function fixtureHashes(): {
  contents: Map<string, Buffer>
  hashes: Record<string, string>
} {
  const contents = new Map<string, Buffer>()
  const hashes: Record<string, string> = {}
  for (const name of translationModelFileNames("en", "zh")) {
    const content = Buffer.from(`pack:${name}`)
    contents.set(name, content)
    hashes[name] = gitBlobSha1(content)
  }
  return { contents, hashes }
}

interface RecordedCall {
  url: string
  init: RequestInit | undefined
}

function okFetch(
  contents: ReadonlyMap<string, Buffer>,
  calls: RecordedCall[]
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    const name = path.basename(new URL(url).pathname)
    const body = contents.get(name)
    if (!body) return new Response("missing", { status: 404 })
    return new Response(new Uint8Array(body), { status: 200 })
  }) as typeof fetch
}

describe("TinyTranslate model cache", () => {
  it("derives the 82 known languages from the pinned hashes", () => {
    expect(KNOWN_TRANSLATION_LANGUAGES).toHaveLength(82)
    expect(isKnownTranslationLanguage("zh")).toBe(true)
    expect(isKnownTranslationLanguage("yue")).toBe(true)
    expect(isKnownTranslationLanguage("core")).toBe(false)
    expect(isKnownTranslationLanguage("xx")).toBe(false)
  })

  it("computes git blob SHA-1 (empty blob known vector)", () => {
    expect(gitBlobSha1(Buffer.alloc(0))).toBe(
      "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"
    )
  })

  it("downloads the five shards over HTTPS without credentials or redirects", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    const calls: RecordedCall[] = []
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: okFetch(contents, calls),
    })

    const result = await cache.ensureModels({
      source: "en",
      target: "zh",
      download: true,
    })

    expect(result.ok).toBe(true)
    expect(calls.map((call) => call.url).sort()).toEqual(
      translationModelFileNames("en", "zh")
        .map((name) => `${TINYTRANSLATE_MODEL_BASE_URL}${name}`)
        .sort()
    )
    for (const call of calls) {
      expect(call.init?.method).toBe("GET")
      expect(call.init?.credentials).toBe("omit")
      expect(call.init?.redirect).toBe("error")
      expect(call.init?.body).toBeUndefined()
    }
    for (const name of translationModelFileNames("en", "zh")) {
      expect(await fs.readFile(path.join(cacheDir, name))).toEqual(
        contents.get(name)
      )
    }
  })

  it("reuses a verified cache offline without fetching", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    let fetches = 0
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: (async () => {
        fetches += 1
        throw new Error("offline")
      }) as typeof fetch,
    })
    for (const [name, content] of contents) {
      await fs.writeFile(path.join(cacheDir, name), content)
    }

    const result = await cache.ensureModels({
      source: "en",
      target: "zh",
      download: false,
    })

    expect(result.ok).toBe(true)
    expect(fetches).toBe(0)
  })

  it("returns download-required without fetching when download is false", async () => {
    const cacheDir = await tempDir()
    const { hashes } = fixtureHashes()
    let fetches = 0
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: (async () => {
        fetches += 1
        return new Response("no", { status: 500 })
      }) as typeof fetch,
    })

    const result = await cache.ensureModels({
      source: "en",
      target: "zh",
      download: false,
    })

    expect(result).toEqual({ ok: false, error: "download-required" })
    expect(fetches).toBe(0)
  })

  it("rejects invalid pairs", async () => {
    const cache = new TranslationModelCache({
      cacheDir: await tempDir(),
      fetchImpl: okFetch(new Map(), []),
    })
    expect(
      await cache.ensureModels({ source: "en", target: "en", download: true })
    ).toEqual({ ok: false, error: "invalid" })
    expect(
      await cache.ensureModels({ source: "xx", target: "en", download: true })
    ).toEqual({ ok: false, error: "invalid" })
    expect(
      await cache.ensureModels({ source: "EN", target: "zh", download: true })
    ).toEqual({ ok: false, error: "invalid" })
  })

  it("cleans up on HTTP failure and stays retryable", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    let failFirst = true
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (failFirst) return new Response("boom", { status: 500 })
        return okFetch(contents, [])(input, init)
      }) as typeof fetch,
    })

    expect(
      await cache.ensureModels({ source: "en", target: "zh", download: true })
    ).toEqual({ ok: false, error: "download-failed" })
    expect(await fs.readdir(cacheDir)).toEqual([])

    failFirst = false
    const retry = await cache.ensureModels({
      source: "en",
      target: "zh",
      download: true,
    })
    expect(retry.ok).toBe(true)
  })

  it("rejects hash mismatches and oversized shards, leaving no partials", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    const tampered = new Map(contents)
    tampered.set("core.ttpack.gz", Buffer.from("tampered"))
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: okFetch(tampered, []),
    })
    expect(
      await cache.ensureModels({ source: "en", target: "zh", download: true })
    ).toEqual({ ok: false, error: "download-failed" })
    expect(
      await fs.readFile(path.join(cacheDir, "core.ttpack.gz")).catch(() => null)
    ).toBeNull()

    const tiny = new TranslationModelCache({
      cacheDir: await tempDir(),
      hashes,
      fetchImpl: okFetch(contents, []),
      maxFileBytes: 4,
    })
    expect(
      await tiny.ensureModels({ source: "en", target: "zh", download: true })
    ).toEqual({ ok: false, error: "download-failed" })
  })

  it("removes corrupt cached shards and treats them as missing", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    for (const [name, content] of contents) {
      await fs.writeFile(
        path.join(cacheDir, name),
        name === "zh.ttpack.gz" ? Buffer.from("corrupt") : content
      )
    }
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: okFetch(contents, []),
    })

    expect(
      await cache.ensureModels({ source: "en", target: "zh", download: false })
    ).toEqual({ ok: false, error: "download-required" })
    expect(
      await fs.stat(path.join(cacheDir, "zh.ttpack.gz")).catch(() => null)
    ).toBeNull()

    const healed = await cache.ensureModels({
      source: "en",
      target: "zh",
      download: true,
    })
    expect(healed.ok).toBe(true)
    expect(await fs.readFile(path.join(cacheDir, "zh.ttpack.gz"))).toEqual(
      contents.get("zh.ttpack.gz")
    )
  })

  it("dedupes concurrent downloads of the same pair", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    const calls: RecordedCall[] = []
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: okFetch(contents, calls),
    })

    const [first, second] = await Promise.all([
      cache.ensureModels({ source: "en", target: "zh", download: true }),
      cache.ensureModels({ source: "en", target: "zh", download: true }),
    ])

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(calls).toHaveLength(5)
  })

  it("refuses responses redirected off the model host", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: (async () => {
        const body = contents.get("core.ttpack.gz") ?? Buffer.alloc(0)
        return {
          ok: true,
          status: 200,
          url: "https://evil.example/core.ttpack.gz",
          headers: new Headers(),
          body: new Response(new Uint8Array(body)).body,
        } as unknown as Response
      }) as typeof fetch,
    })

    expect(
      await cache.ensureModels({ source: "en", target: "zh", download: true })
    ).toEqual({ ok: false, error: "download-failed" })
    expect(await fs.readdir(cacheDir)).toEqual([])
  })

  it("reports monotonic download progress across parallel shards", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    const fetchWithLength = (async (input: RequestInfo | URL) => {
      const name = path.basename(new URL(String(input)).pathname)
      const body = contents.get(name)!
      return new Response(new Uint8Array(body), {
        status: 200,
        headers: { "content-length": String(body.byteLength) },
      })
    }) as typeof fetch

    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: fetchWithLength,
    })
    const events: Array<{ status: string; percent: number | null }> = []
    const result = await cache.ensureModels(
      { source: "en", target: "zh", download: true },
      (progress) =>
        events.push({ status: progress.status, percent: progress.percent })
    )
    expect(result.ok).toBe(true)
    expect(events[0]).toEqual({ status: "downloading", percent: 0 })
    expect(events.at(-1)).toEqual({ status: "ready", percent: 100 })
    const numeric = events
      .map((e) => e.percent)
      .filter((p): p is number => typeof p === "number")
    for (let i = 1; i < numeric.length; i++) {
      expect(numeric[i]!).toBeGreaterThanOrEqual(numeric[i - 1]!)
    }
  })

  it("reports completion to concurrent callers sharing shard downloads", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let started = 0
    let markAllStarted!: () => void
    const allStarted = new Promise<void>((resolve) => {
      markAllStarted = resolve
    })
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: (async (input: RequestInfo | URL) => {
        started += 1
        if (started === translationModelFileNames("en", "zh").length) {
          markAllStarted()
        }
        await gate
        const name = path.basename(new URL(String(input)).pathname)
        const body = contents.get(name)!
        return new Response(new Uint8Array(body), {
          status: 200,
          headers: { "content-length": String(body.byteLength) },
        })
      }) as typeof fetch,
    })

    const firstEvents: Array<{ status: string; percent: number | null }> = []
    const secondEvents: Array<{ status: string; percent: number | null }> = []
    const first = cache.ensureModels(
      { source: "en", target: "zh", download: true },
      (progress) =>
        firstEvents.push({
          status: progress.status,
          percent: progress.percent,
        })
    )
    await allStarted
    const second = cache.ensureModels(
      { source: "en", target: "zh", download: true },
      (progress) =>
        secondEvents.push({
          status: progress.status,
          percent: progress.percent,
        })
    )
    await new Promise((resolve) => setTimeout(resolve, 25))
    release()

    await Promise.all([first, second])
    expect(started).toBe(5)
    expect(firstEvents.at(-1)).toEqual({ status: "ready", percent: 100 })
    expect(secondEvents.at(-1)).toEqual({ status: "ready", percent: 100 })
  })

  it("cancels failed response bodies without leaving temporary files", async () => {
    const cacheDir = await tempDir()
    const { hashes } = fixtureHashes()
    let cancelled = 0
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: (async () => {
        const body = new ReadableStream<Uint8Array>({
          cancel() {
            cancelled += 1
          },
        })
        return new Response(body, { status: 503 })
      }) as typeof fetch,
    })

    expect(
      await cache.ensureModels({ source: "en", target: "zh", download: true })
    ).toEqual({ ok: false, error: "download-failed" })
    expect(cancelled).toBe(5)
    expect(await fs.readdir(cacheDir)).toEqual([])
  })

  it("keeps downloads working when a progress listener throws", async () => {
    const cacheDir = await tempDir()
    const { contents, hashes } = fixtureHashes()
    const cache = new TranslationModelCache({
      cacheDir,
      hashes,
      fetchImpl: okFetch(contents, []),
    })

    await expect(
      cache.ensureModels({ source: "en", target: "zh", download: true }, () => {
        throw new Error("progress UI unavailable")
      })
    ).resolves.toMatchObject({ ok: true })
  })
})
