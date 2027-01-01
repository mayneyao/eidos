import { Readable } from "node:stream"

/**
 * Converts a WHATWG `ReadableStream` (from either Electron's Chromium-backed
 * `net.fetch` or Node's `globalThis.fetch`) into a Node `Readable` via
 * `getReader()`, avoiding cross-realm `Readable.fromWeb` brand mismatches.
 */
export function webStreamToNodeReadable(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): Readable {
  const reader = body.getReader()
  const onAbort = () => {
    void reader.cancel(signal?.reason).catch(() => undefined)
  }
  if (signal) {
    if (signal.aborted) {
      onAbort()
    } else {
      signal.addEventListener("abort", onAbort, { once: true })
    }
  }

  async function* chunks(): AsyncGenerator<Uint8Array> {
    let finished = false
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          finished = true
          break
        }
        if (value && value.byteLength > 0) {
          yield value
        }
      }
    } finally {
      signal?.removeEventListener("abort", onAbort)
      if (!finished) {
        await reader.cancel().catch(() => undefined)
      }
      try {
        reader.releaseLock()
      } catch {
        // Reader may already be released or errored.
      }
    }
  }

  return Readable.from(chunks())
}
