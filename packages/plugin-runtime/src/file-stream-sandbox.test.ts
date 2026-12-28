// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer"
import { afterEach, describe, expect, it, vi } from "vitest"
import { viewHtml } from "./sandbox"

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"))
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function runInSandbox(
  code: string,
  handler: (method: string, params: Record<string, unknown>) => unknown
) {
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor)
  vi.stubGlobal("Blob", NodeBlob)
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  vi.spyOn(window, "postMessage").mockImplementation((value) => {
    calls.push({ method: value.method, params: value.params })
    const respond = (
      result: unknown,
      error?: { code: string; message: string }
    ) => {
      queueMicrotask(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: {
              protocol: "eidos-plugin",
              apiVersion: 1,
              id: value.id,
              ...(error ? { error } : { result }),
            },
          })
        )
      )
    }
    try {
      const result = handler(value.method, value.params ?? {})
      if (result && typeof (result as Promise<unknown>).then === "function") {
        void (result as Promise<unknown>).then(
          (resolved) => respond(resolved),
          (err: unknown) =>
            respond(undefined, {
              code: (err as { code?: string })?.code ?? "IO_ERROR",
              message: err instanceof Error ? err.message : String(err),
            })
        )
      } else {
        respond(result)
      }
    } catch (err) {
      respond(undefined, {
        code: (err as { code?: string })?.code ?? "IO_ERROR",
        message: err instanceof Error ? err.message : String(err),
      })
    }
  })
  const html = viewHtml(code, { kind: "page", route: "", ai: true })
  document.body.innerHTML = '<div id="app"></div>'
  window.eval(
    html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"))
  )
  return { calls }
}

describe("file streaming and ai.transcribe in sandbox", () => {
  it("streams PluginFile slices and pipes into PluginWritableFileStream", async () => {
    const fileBytes = new TextEncoder().encode("hello streaming world")
    const readOffsets = new Map<string, { pos: number; end: number }>()
    const writeBuffers = new Map<string, Uint8Array[]>()
    const committed = new Map<string, string>()
    const aborted = new Set<string>()
    let nextId = 1

    const { calls } = runInSandbox(
      `export default async function(ctx, root) {
        const f = await ctx.capabilities.fs.getFile("notes/sample.txt")
        const sliceText = await f.slice(6, 15).text()
        const tailText = await f.slice(15).text()
        const tailType = f.slice(15).type
        const typedSliceType = f.slice(15, undefined, "text/x-tail").type
        const out = await ctx.capabilities.fs.createWritable("notes/copy.txt")
        await f.stream().pipeTo(out)

        const out2 = await ctx.capabilities.fs.createWritable("notes/direct.txt")
        await out2.write("abc")
        await out2.write(new Uint8Array([100, 101]))
        await out2.close()

        const out3 = await ctx.capabilities.fs.createWritable("notes/aborted.txt")
        await out3.write("discard")
        await out3.abort("changed mind")

        root.dataset.result = JSON.stringify({
          name: f.name,
          size: f.size,
          type: f.type,
          lastModified: f.lastModified,
          sliceText,
          tailText,
          tailType,
          typedSliceType,
        })
      }`,
      (method, params) => {
        if (method === "fs.stream.stat") {
          return {
            path: String(params.path),
            name: "sample.txt",
            size: fileBytes.byteLength,
            type: "text/plain",
            lastModified: 1700000000000,
          }
        }
        if (method === "fs.stream.openRead") {
          const streamId = `r-${nextId++}`
          readOffsets.set(streamId, {
            pos: Number(params.start ?? 0),
            end: Number(params.end ?? fileBytes.byteLength),
          })
          return { streamId }
        }
        if (method === "fs.stream.read") {
          const state = readOffsets.get(String(params.streamId))!
          const step = Math.min(5, state.end - state.pos)
          const slice = fileBytes.subarray(state.pos, state.pos + step)
          state.pos += step
          const done = state.pos >= state.end
          if (done) readOffsets.delete(String(params.streamId))
          return {
            data: Buffer.from(slice).toString("base64"),
            done,
          }
        }
        if (method === "fs.stream.close") {
          readOffsets.delete(String(params.streamId))
          return {}
        }
        if (method === "fs.stream.openWrite") {
          const streamId = `w-${nextId++}:${String(params.path)}`
          writeBuffers.set(streamId, [])
          return { streamId }
        }
        if (method === "fs.stream.write") {
          const id = String(params.streamId)
          writeBuffers
            .get(id)!
            .push(new Uint8Array(Buffer.from(String(params.data), "base64")))
          return {}
        }
        if (method === "fs.stream.commit") {
          const id = String(params.streamId)
          const chunks = writeBuffers.get(id) ?? []
          const total = chunks.reduce((s, c) => s + c.byteLength, 0)
          const merged = new Uint8Array(total)
          let off = 0
          for (const c of chunks) {
            merged.set(c, off)
            off += c.byteLength
          }
          const path = id.slice(id.indexOf(":") + 1)
          committed.set(path, new TextDecoder().decode(merged))
          writeBuffers.delete(id)
          return {}
        }
        if (method === "fs.stream.abort") {
          const id = String(params.streamId)
          aborted.add(id.slice(id.indexOf(":") + 1))
          writeBuffers.delete(id)
          return {}
        }
        return {}
      }
    )

    await vi.waitFor(() =>
      expect(
        document.querySelector<HTMLElement>("#app")?.dataset.result
      ).toBeTruthy()
    )
    expect(
      JSON.parse(document.querySelector<HTMLElement>("#app")!.dataset.result!)
    ).toEqual({
      name: "sample.txt",
      size: fileBytes.byteLength,
      type: "text/plain",
      lastModified: 1700000000000,
      sliceText: "streaming",
      tailText: " world",
      tailType: "",
      typedSliceType: "text/x-tail",
    })
    expect(committed.get("notes/copy.txt")).toBe("hello streaming world")
    expect(committed.get("notes/direct.txt")).toBe("abcde")
    expect(aborted.has("notes/aborted.txt")).toBe(true)
    expect(calls.some((c) => c.method === "fs.stream.openRead")).toBe(true)
  })

  it("uses zero-copy file path for PluginFile and bytes for raw Blob in ai.transcribe", async () => {
    const { calls } = runInSandbox(
      `export default async function(ctx, root) {
        const audioFile = await ctx.capabilities.fs.getFile("recordings/demo.wav")
        const r1 = await ctx.capabilities.ai.transcribe({
          audio: audioFile,
          language: "en",
          granularity: "segments",
        })
        const raw = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/wav" })
        const r2 = await ctx.capabilities.ai.transcribe({ audio: raw })

        const ac = new AbortController()
        ac.abort()
        let cancelCode = null
        try {
          await ctx.capabilities.ai.transcribe({ audio: audioFile, signal: ac.signal })
        } catch (err) {
          cancelCode = err.code
        }
        root.dataset.result = JSON.stringify({ r1, r2, cancelCode })
      }`,
      (method, params) => {
        if (method === "fs.stream.stat") {
          return {
            path: String(params.path),
            name: "demo.wav",
            size: 1024 * 1024 * 120,
            type: "audio/wav",
            lastModified: 1700000000000,
          }
        }
        if (method === "ai.transcribe") {
          const src = params.source as { kind: string; path?: string }
          return {
            text: src.kind === "file" ? `file:${src.path}` : "bytes:ok",
            language: "en",
            durationSec: 1.5,
          }
        }
        return {}
      }
    )

    await vi.waitFor(() =>
      expect(
        document.querySelector<HTMLElement>("#app")?.dataset.result
      ).toBeTruthy()
    )
    expect(
      JSON.parse(document.querySelector<HTMLElement>("#app")!.dataset.result!)
    ).toEqual({
      r1: {
        text: "file:recordings/demo.wav",
        language: "en",
        durationSec: 1.5,
      },
      r2: { text: "bytes:ok", language: "en", durationSec: 1.5 },
      cancelCode: "CANCELLED",
    })
    const transcribeCalls = calls.filter((c) => c.method === "ai.transcribe")
    expect(transcribeCalls).toHaveLength(2)
    expect(transcribeCalls[0]?.params).toEqual({
      source: { kind: "file", path: "recordings/demo.wav" },
      language: "en",
      granularity: "segments",
    })
    expect(transcribeCalls[1]?.params).toEqual({
      source: {
        kind: "bytes",
        mimeType: "audio/wav",
        data: Buffer.from([1, 2, 3, 4]).toString("base64"),
      },
    })
  })
})
