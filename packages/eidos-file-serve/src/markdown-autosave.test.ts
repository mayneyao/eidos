import { afterEach, describe, expect, it, vi } from "vitest"
import {
  AUTOSAVE_IDLE_MS,
  AUTOSAVE_MAX_DELAY_MS,
  MarkdownAutosaver,
} from "./markdown-autosave"

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("MarkdownAutosaver", () => {
  it("coalesces a typing burst into one ordered save", async () => {
    vi.useFakeTimers()
    const save = vi.fn(async (text: string, digest: string) => ({
      digest: `d:${text}`,
      text,
    }))
    const autosaver = new MarkdownAutosaver({
      initialText: "a",
      digest: "d:a",
      save,
    })
    autosaver.schedule("ab")
    autosaver.schedule("abc")
    autosaver.schedule("abcd")
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(AUTOSAVE_IDLE_MS)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith("abcd", "d:a")
    expect(autosaver.dirty).toBe(false)
  })

  it("bounds durability during continuous typing", async () => {
    vi.useFakeTimers()
    const save = vi.fn(async (text: string) => ({
      digest: `d:${text}`,
      text,
    }))
    const autosaver = new MarkdownAutosaver({
      initialText: "",
      digest: "d:",
      save,
    })
    autosaver.schedule("1")
    for (let i = 2; i <= 10; i++) {
      await vi.advanceTimersByTimeAsync(200)
      autosaver.schedule(String(i).repeat(i))
    }
    // Typed for 1.8s: the first save fired within maxDelay of the first change.
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]?.[0]).not.toBe("1".repeat(1))
    expect(AUTOSAVE_MAX_DELAY_MS).toBe(1000)
  })

  it("drains edits made while a save is in flight, in order", async () => {
    const first = deferred<{ digest: string; text?: string }>()
    const calls: Array<[string, string]> = []
    const save = async (text: string, digest: string) => {
      calls.push([text, digest])
      return calls.length === 1 ? first.promise : { digest: "d2", text }
    }
    const autosaver = new MarkdownAutosaver({
      initialText: "a",
      digest: "d0",
      save,
    })
    autosaver.schedule("ab")
    const flushing = autosaver.flush()
    autosaver.schedule("abc")
    first.resolve({ digest: "d1", text: "ab" })
    await flushing
    expect(calls).toEqual([
      ["ab", "d0"],
      ["abc", "d1"],
    ])
    expect(autosaver.dirty).toBe(false)
  })

  it("flush reports errors and keeps text dirty for retry", async () => {
    const onError = vi.fn()
    const save = vi.fn(async () => {
      throw new Error("disk full")
    })
    const autosaver = new MarkdownAutosaver({
      initialText: "a",
      digest: "d0",
      save,
      onError,
    })
    autosaver.schedule("ab")
    await expect(autosaver.flush()).rejects.toThrow("disk full")
    expect(onError).toHaveBeenCalledTimes(1)
    expect(autosaver.dirty).toBe(true)
    expect(autosaver.text).toBe("ab")
  })

  it("writes a recovered draft even when unedited", async () => {
    const save = vi.fn(async (text: string, digest: string) => ({
      digest: "d1",
      text,
    }))
    const autosaver = new MarkdownAutosaver({
      initialText: "draft",
      recovered: true,
      digest: "d0",
      save,
    })
    await autosaver.flush()
    expect(save).toHaveBeenCalledWith("draft", "d0")
  })

  it("echoes host-normalized text back once", async () => {
    const onExternalText = vi.fn()
    const save = vi.fn(async () => ({ digest: "d1", text: "normalized" }))
    const autosaver = new MarkdownAutosaver({
      initialText: "a",
      digest: "d0",
      save,
      onExternalText,
    })
    autosaver.schedule("raw")
    await autosaver.flush()
    expect(onExternalText).toHaveBeenCalledWith("normalized")
    expect(autosaver.text).toBe("normalized")
    expect(autosaver.dirty).toBe(false)
  })
})
