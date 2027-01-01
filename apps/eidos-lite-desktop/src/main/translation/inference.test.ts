import { describe, expect, it } from "vitest"
import {
  TranslationEngine,
  splitTranslationText,
  translationPackPaths,
  type TinyTranslateExports,
} from "./inference"

function reconstruct(split: ReturnType<typeof splitTranslationText>): string {
  return (
    split.prefix + split.segments.map((s) => s.text + s.separatorAfter).join("")
  )
}

describe("splitTranslationText", () => {
  it("preserves multi-line, multi-sentence input exactly", () => {
    const text = "Hello world. How are you?\n\n你好世界。谢谢！\nLast line"
    const split = splitTranslationText(text, 512)
    expect(reconstruct(split)).toBe(text)
    expect(split.segments.map((s) => s.text)).toEqual([
      "Hello world. How are you?",
      "你好世界。谢谢！",
      "Last line",
    ])
    expect(split.segments.map((s) => s.separatorAfter)).toEqual([
      "\n\n",
      "\n",
      "",
    ])
  })

  it("packs sentences up to the segment limit", () => {
    const text = Array.from({ length: 20 }, () => "One two three.").join(" ")
    const split = splitTranslationText(text, 30)
    expect(reconstruct(split)).toBe(text)
    for (const segment of split.segments) {
      expect(segment.text.length).toBeLessThanOrEqual(30)
    }
    expect(split.segments.length).toBeGreaterThan(1)
  })

  it("splits long sentences at word boundaries", () => {
    const text = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ")
    const split = splitTranslationText(text, 20)
    expect(reconstruct(split)).toBe(text)
    for (const segment of split.segments) {
      expect(segment.text.length).toBeLessThanOrEqual(20)
      expect(segment.text).not.toContain("  ")
    }
  })

  it("does not split surrogate pairs in overlong words", () => {
    const text = "😀".repeat(10)
    const split = splitTranslationText(text, 6)
    expect(reconstruct(split)).toBe(text)
    for (const segment of split.segments) {
      expect(segment.text.length).toBeLessThanOrEqual(6)
      expect(segment.text.length % 2).toBe(0)
    }
  })

  it("keeps leading and trailing whitespace out of cores", () => {
    const split = splitTranslationText("  hello\n", 512)
    expect(split.prefix).toBe("  ")
    expect(split.segments).toEqual([{ text: "hello", separatorAfter: "\n" }])
  })

  it("returns whitespace-only and empty input unchanged as prefix", () => {
    expect(splitTranslationText("", 512)).toEqual({ prefix: "", segments: [] })
    expect(splitTranslationText(" \n\t", 512)).toEqual({
      prefix: " \n\t",
      segments: [],
    })
  })
})

describe("translationPackPaths", () => {
  it("names the five gzipped packs in upstream order", () => {
    const paths = translationPackPaths("/models", "en", "zh")
    expect(paths).toEqual({
      core: "/models/core.ttpack.gz",
      source: "/models/en.ttpack.gz",
      sourceIn: "/models/en_in.ttpack.gz",
      target: "/models/zh.ttpack.gz",
      targetOut: "/models/zh_out.ttpack.gz",
    })
  })

  it("rejects path traversal language codes", () => {
    expect(() => translationPackPaths("/models", "../en", "zh")).toThrow()
    expect(() => translationPackPaths("/models", "en", "zh-CN")).toThrow()
  })
})

class FakeHeap {
  readonly memory = new WebAssembly.Memory({ initial: 16 })
  #next = 8
  readonly calls: { name: string; args: number[]; bytes?: string[] }[] = []
  readonly freed: [number, number][] = []
  #streams = new Map<number, string[]>()
  #streamText = new Map<number, string>()

  view(): Uint8Array {
    return new Uint8Array(this.memory.buffer)
  }

  alloc(size: number): number {
    const ptr = this.#next
    this.#next += size + 16
    return ptr
  }

  read(ptr: number, size: number): string {
    return new TextDecoder().decode(this.view().slice(ptr, ptr + size))
  }

  cstring(text: string): number {
    const bytes = new TextEncoder().encode(text)
    const ptr = this.alloc(bytes.length + 1)
    this.view().set(bytes, ptr)
    this.view()[ptr + bytes.length] = 0
    return ptr
  }

  exports(): TinyTranslateExports {
    return {
      memory: this.memory,
      tinytranslate_alloc: (size) => this.alloc(size),
      tinytranslate_dealloc: (ptr, size) => {
        this.freed.push([ptr, size])
      },
      tinytranslate_core_load: (ptr, size, errPtr) => {
        this.calls.push({
          name: "core_load",
          args: [ptr, size, errPtr],
          bytes: [this.read(ptr, size)],
        })
        return 1000
      },
      tinytranslate_core_free: (ptr) => {
        this.calls.push({ name: "core_free", args: [ptr] })
      },
      tinytranslate_load: (...args) => {
        this.calls.push({
          name: "load",
          args,
          bytes: [
            this.read(args[1], args[2]),
            this.read(args[3], args[4]),
            this.read(args[5], args[6]),
            this.read(args[7], args[8]),
          ],
        })
        return 2000
      },
      tinytranslate_free: (ptr) => {
        this.calls.push({ name: "free", args: [ptr] })
      },
      tinytranslate_stream_new: (tr, ptr, size, a3, a4, ctrl) => {
        const text = this.read(ptr, size)
        this.calls.push({
          name: "stream_new",
          args: [tr, ptr, size, a3, a4, ctrl],
          bytes: [text],
        })
        const stream = this.alloc(16)
        this.#streamText.set(stream, text)
        this.#streams.set(stream, [`<${text.slice(0, 4)}>`, `<${text}>`])
        return stream
      },
      tinytranslate_stream_next: (stream) => {
        const steps = this.#streams.get(stream)
        const next = steps?.shift()
        return next === undefined ? 0 : this.cstring(next)
      },
      tinytranslate_stream_free: (stream) => {
        this.calls.push({ name: "stream_free", args: [stream] })
        this.#streams.delete(stream)
        this.#streamText.delete(stream)
      },
    }
  }
}

describe("TranslationEngine with fake WASM exports", () => {
  it("loads packs in upstream order and translates segment by segment", () => {
    const heap = new FakeHeap()
    const engine = new TranslationEngine(heap.exports())
    const enc = (s: string) => new TextEncoder().encode(s)
    engine.loadPacks({
      core: enc("CORE"),
      source: enc("EN"),
      sourceIn: enc("EN_IN"),
      target: enc("ZH"),
      targetOut: enc("ZH_OUT"),
    })
    expect(heap.calls.find((c) => c.name === "core_load")?.bytes).toEqual([
      "CORE",
    ])
    const load = heap.calls.find((c) => c.name === "load")
    expect(load?.bytes).toEqual(["EN", "EN_IN", "ZH", "ZH_OUT"])
    expect(load?.args[0]).toBe(1000)

    const result = engine.translate("Hello world.\nBye now.")
    expect(result).toBe("<Hello world.>\n<Bye now.>")
    const streams = heap.calls.filter((c) => c.name === "stream_new")
    expect(streams.map((c) => c.bytes?.[0])).toEqual([
      "Hello world.",
      "Bye now.",
    ])
    for (const stream of streams) {
      expect(stream.args[0]).toBe(2000)
      expect(stream.args.slice(3)).toEqual([1, 4, 0])
    }
    expect(heap.calls.filter((c) => c.name === "stream_free")).toHaveLength(2)
    // Input and pack buffers are returned to the WASM allocator.
    expect(heap.freed.length).toBeGreaterThan(6)

    engine.dispose()
    expect(heap.calls.find((c) => c.name === "free")?.args).toEqual([2000])
    expect(heap.calls.find((c) => c.name === "core_free")?.args).toEqual([1000])
    expect(() => engine.translate("again")).toThrow()
  })

  it("returns whitespace-only input without calling the stream API", () => {
    const heap = new FakeHeap()
    const engine = new TranslationEngine(heap.exports())
    const enc = (s: string) => new TextEncoder().encode(s)
    engine.loadPacks({
      core: enc("C"),
      source: enc("S"),
      sourceIn: enc("SI"),
      target: enc("T"),
      targetOut: enc("TO"),
    })
    expect(engine.translate("  \n")).toBe("  \n")
    expect(heap.calls.some((c) => c.name === "stream_new")).toBe(false)
    engine.dispose()
  })
})
