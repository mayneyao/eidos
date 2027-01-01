import { Writable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { describe, expect, it, vi } from "vitest"
import { createSystemProxyFetch } from "./system-fetch"
import { webStreamToNodeReadable } from "./web-stream"

describe("systemProxyFetch", () => {
  it("delegates to Electron net.fetch when app is ready", async () => {
    const netResponse = new Response("via-net", { status: 200 })
    const netFetch = vi.fn(async () => netResponse)
    const fallback = vi.fn(
      async () => new Response("via-node", { status: 200 })
    )

    const fetcher = createSystemProxyFetch({
      app: { isReady: () => true },
      net: { fetch: netFetch },
      fallback: fallback as unknown as typeof fetch,
    })

    const url = new URL("https://example.com/model.gz")
    const res = await fetcher(url, { method: "GET" })
    expect(res).toBe(netResponse)
    expect(netFetch).toHaveBeenCalledWith("https://example.com/model.gz", {
      method: "GET",
    })
    expect(fallback).not.toHaveBeenCalled()
  })

  it("falls back to globalThis.fetch when app is not ready or net.fetch is unavailable", async () => {
    const nodeResponse = new Response("via-node", { status: 200 })
    const netFetch = vi.fn(async () => new Response("via-net", { status: 200 }))
    const fallback = vi.fn(async () => nodeResponse)

    const fetcher = createSystemProxyFetch({
      app: { isReady: () => false },
      net: { fetch: netFetch },
      fallback: fallback as unknown as typeof fetch,
    })

    const res = await fetcher("https://example.com/model.gz")
    expect(res).toBe(nodeResponse)
    expect(fallback).toHaveBeenCalledTimes(1)
    expect(netFetch).not.toHaveBeenCalled()
  })
})

describe("webStreamToNodeReadable", () => {
  it("reads chunks from any WHATWG ReadableStream via getReader", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]))
        controller.enqueue(new Uint8Array([4, 5]))
        controller.close()
      },
    })

    const readable = webStreamToNodeReadable(stream)
    const chunks: Buffer[] = []
    for await (const chunk of readable) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    expect(Buffer.concat(chunks)).toEqual(Buffer.from([1, 2, 3, 4, 5]))
  })

  it("cancels the source stream when the Node consumer fails", async () => {
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]))
      },
      cancel() {
        cancelled = true
      },
    })
    const readable = webStreamToNodeReadable(stream)
    const failingSink = new Writable({
      write(_chunk, _encoding, callback) {
        callback(new Error("sink failed"))
      },
    })

    await expect(pipeline(readable, failingSink)).rejects.toThrow("sink failed")
    expect(cancelled).toBe(true)
  })
})
