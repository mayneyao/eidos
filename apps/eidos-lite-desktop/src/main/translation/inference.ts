import { readFile } from "node:fs/promises"
import path from "node:path"
import { gunzipSync } from "node:zlib"

export interface TranslationWorkerData {
  wasmPath: string
  modelDir: string
  source: string
  target: string
}

export interface TranslationPackBuffers {
  core: Uint8Array
  source: Uint8Array
  sourceIn: Uint8Array
  target: Uint8Array
  targetOut: Uint8Array
}

export const MAX_TRANSLATION_INPUT_CHARS = 50_000
export const MAX_TRANSLATION_SEGMENT_CHARS = 512
const MAX_STREAM_STEPS = 4096
const ERROR_BUFFER_BYTES = 256
const MAX_PACK_BYTES = 128 * 1024 * 1024
const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}$/

export interface TranslationTextSegment {
  text: string
  separatorAfter: string
}

export interface SplitTranslationText {
  prefix: string
  segments: TranslationTextSegment[]
}

type TranslationToken =
  | { kind: "separator"; text: string }
  | { kind: "core"; text: string }

const TOKEN_PATTERN =
  /(\s+)|([^\s.!?。！？]+(?:[.!?。！？]+["'”’)\]]*)?|[.!?。！？]+["'”’)\]]*)/g

function tokenizeForTranslation(text: string): TranslationToken[] {
  const tokens: TranslationToken[] = []
  let cursor = 0
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const index = match.index
    if (index > cursor) {
      tokens.push({ kind: "core", text: text.slice(cursor, index) })
    }
    tokens.push(
      match[1] !== undefined
        ? { kind: "separator", text: match[1] }
        : { kind: "core", text: match[2] }
    )
    cursor = index + match[0].length
  }
  if (cursor < text.length) {
    tokens.push({ kind: "core", text: text.slice(cursor) })
  }
  return tokens
}

function splitLongCore(
  core: string,
  maxSegmentChars: number
): Pick<TranslationTextSegment, "text" | "separatorAfter">[] {
  const pieces: Pick<TranslationTextSegment, "text" | "separatorAfter">[] = []
  let rest = core
  while (rest.length > maxSegmentChars) {
    const head = rest.slice(0, maxSegmentChars)
    // Never split a surrogate pair: if the cut lands after a high
    // surrogate, back off one code unit.
    let cut = maxSegmentChars
    const code = head.charCodeAt(head.length - 1)
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1
    if (cut <= 0) cut = maxSegmentChars
    pieces.push({ text: rest.slice(0, cut), separatorAfter: "" })
    rest = rest.slice(cut)
  }
  pieces.push({ text: rest, separatorAfter: "" })
  return pieces
}

/**
 * Splits text into translatable cores of at most `maxSegmentChars`
 * characters. `prefix` plus every segment's text and separatorAfter,
 * concatenated in order, reproduces the input exactly, so translated
 * segments can be rejoined without losing whitespace or line breaks.
 */
export function splitTranslationText(
  text: string,
  maxSegmentChars: number = MAX_TRANSLATION_SEGMENT_CHARS
): SplitTranslationText {
  if (!Number.isInteger(maxSegmentChars) || maxSegmentChars <= 0) {
    throw new Error("maxSegmentChars must be a positive integer")
  }
  const tokens = tokenizeForTranslation(text)
  let prefix = ""
  const segments: TranslationTextSegment[] = []
  let pendingSeparator = ""
  let current: string[] = []

  const flush = (separatorAfter: string): void => {
    if (current.length === 0) return
    segments.push({ text: current.join(""), separatorAfter })
    current = []
  }

  for (const token of tokens) {
    if (token.kind === "separator") {
      pendingSeparator += token.text
      continue
    }
    // Never pack across a line break: line structure is reproduced from
    // the original separators, not left to the model.
    if (
      current.length > 0 &&
      (pendingSeparator.includes("\n") || pendingSeparator.includes("\r"))
    ) {
      flush(pendingSeparator)
      pendingSeparator = ""
    }
    const cores =
      token.text.length > maxSegmentChars
        ? splitLongCore(token.text, maxSegmentChars)
        : [{ text: token.text }]
    for (const [index, piece] of cores.entries()) {
      if (index > 0) {
        flush("")
        current = [piece.text]
        pendingSeparator = ""
        continue
      }
      const separator =
        current.length === 0 ? pendingSeparator : pendingSeparator
      const joinedLength =
        current.reduce((sum, part) => sum + part.length, 0) +
        separator.length +
        piece.text.length
      if (current.length > 0 && joinedLength > maxSegmentChars) {
        flush(pendingSeparator)
        current = [piece.text]
      } else if (current.length === 0) {
        if (segments.length === 0 && prefix === "" && pendingSeparator !== "") {
          // Leading whitespace stays in the prefix so the first segment
          // core is never padded or trimmed by the model.
          prefix = pendingSeparator
        } else {
          current = [pendingSeparator, piece.text]
        }
        if (current.length === 0) current = [piece.text]
      } else {
        current.push(pendingSeparator, piece.text)
      }
      pendingSeparator = ""
    }
  }
  flush(pendingSeparator)
  if (segments.length === 0) {
    return { prefix: text, segments }
  }
  return { prefix, segments }
}

export function translationPackPaths(
  modelDir: string,
  source: string,
  target: string
): {
  core: string
  source: string
  sourceIn: string
  target: string
  targetOut: string
} {
  if (
    !LANGUAGE_CODE_PATTERN.test(source) ||
    !LANGUAGE_CODE_PATTERN.test(target)
  ) {
    throw new Error("source and target must be 2-3 letter language codes")
  }
  return {
    core: path.join(modelDir, "core.ttpack.gz"),
    source: path.join(modelDir, `${source}.ttpack.gz`),
    sourceIn: path.join(modelDir, `${source}_in.ttpack.gz`),
    target: path.join(modelDir, `${target}.ttpack.gz`),
    targetOut: path.join(modelDir, `${target}_out.ttpack.gz`),
  }
}

function gunzipPack(buffer: Buffer): Uint8Array {
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    return gunzipSync(buffer, { maxOutputLength: MAX_PACK_BYTES })
  }
  if (buffer.length > MAX_PACK_BYTES) {
    throw new Error("language pack exceeds size limit")
  }
  return new Uint8Array(buffer)
}

async function readPack(filePath: string): Promise<Uint8Array> {
  try {
    return gunzipPack(await readFile(filePath))
  } catch (error) {
    if (filePath.endsWith(".gz")) {
      try {
        return gunzipPack(await readFile(filePath.slice(0, -3)))
      } catch {
        // Fall through to the original error below.
      }
    }
    throw error
  }
}

export interface TinyTranslateExports {
  memory: WebAssembly.Memory
  tinytranslate_alloc: (size: number) => number
  tinytranslate_dealloc: (ptr: number, size: number) => void
  tinytranslate_core_load: (
    ptr: number,
    size: number,
    errPtr: number,
    errSize: number
  ) => number
  tinytranslate_core_free: (ptr: number) => void
  tinytranslate_load: (
    corePtr: number,
    sourcePtr: number,
    sourceSize: number,
    sourceInPtr: number,
    sourceInSize: number,
    targetPtr: number,
    targetSize: number,
    targetOutPtr: number,
    targetOutSize: number,
    errPtr: number,
    errSize: number
  ) => number
  tinytranslate_free: (ptr: number) => void
  tinytranslate_stream_new: (
    translatorPtr: number,
    ptr: number,
    size: number,
    arg3: number,
    arg4: number,
    ctrl: number
  ) => number
  tinytranslate_stream_next: (streamPtr: number) => number
  tinytranslate_stream_free: (streamPtr: number) => void
}

/**
 * Single-threaded TinyTranslate WASM engine. Follows the upstream web
 * worker ABI: buffers are copied into WASM memory with
 * tinytranslate_alloc, the core is loaded once, one translator pair is
 * loaded from (source, source_in, target, target_out), and translation
 * streams cumulative strings via tinytranslate_stream_next.
 */
export class TranslationEngine {
  readonly #exports: TinyTranslateExports
  #corePtr = 0
  #translatorPtr = 0
  #disposed = false

  constructor(exports: TinyTranslateExports) {
    this.#exports = exports
  }

  static async load(data: TranslationWorkerData): Promise<TranslationEngine> {
    if (typeof data !== "object" || data === null) {
      throw new Error("translation worker data is required")
    }
    if (typeof data.wasmPath !== "string" || data.wasmPath.length === 0) {
      throw new Error("wasmPath is required")
    }
    if (typeof data.modelDir !== "string" || data.modelDir.length === 0) {
      throw new Error("modelDir is required")
    }
    const paths = translationPackPaths(data.modelDir, data.source, data.target)
    const wasm = await readFile(data.wasmPath)
    const { instance } = await WebAssembly.instantiate(wasm, {})
    const engine = new TranslationEngine(
      instance.exports as unknown as TinyTranslateExports
    )
    try {
      engine.loadPacks({
        core: await readPack(paths.core),
        source: await readPack(paths.source),
        sourceIn: await readPack(paths.sourceIn),
        target: await readPack(paths.target),
        targetOut: await readPack(paths.targetOut),
      })
    } catch (error) {
      engine.dispose()
      throw error
    }
    return engine
  }

  #memory(): Uint8Array {
    return new Uint8Array(this.#exports.memory.buffer)
  }

  #readCString(ptr: number): string {
    if (!ptr) return ""
    const memory = this.#memory()
    let end = ptr
    while (end < memory.length && memory[end] !== 0) end += 1
    return new TextDecoder().decode(memory.slice(ptr, end))
  }

  #put(bytes: Uint8Array): [number, number] {
    const ptr = this.#exports.tinytranslate_alloc(bytes.length)
    if (!ptr) {
      throw new Error(`WASM allocation failed (${bytes.length} bytes)`)
    }
    this.#memory().set(bytes, ptr)
    return [ptr, bytes.length]
  }

  #free([ptr, size]: [number, number]): void {
    this.#exports.tinytranslate_dealloc(ptr, size)
  }

  #errorBuffer(): [number, string] {
    const ptr = this.#exports.tinytranslate_alloc(ERROR_BUFFER_BYTES)
    if (!ptr) throw new Error("WASM allocation failed (error buffer)")
    this.#memory()[ptr] = 0
    return [ptr, ""]
  }

  loadPacks(packs: TranslationPackBuffers): void {
    if (this.#disposed) throw new Error("translation engine disposed")
    if (this.#corePtr || this.#translatorPtr) {
      throw new Error("translation packs already loaded")
    }
    const core = this.#put(packs.core)
    const [coreErrPtr] = this.#errorBuffer()
    try {
      this.#corePtr = this.#exports.tinytranslate_core_load(
        core[0],
        core[1],
        coreErrPtr,
        ERROR_BUFFER_BYTES
      )
      if (!this.#corePtr) {
        throw new Error(this.#readCString(coreErrPtr) || "could not load core")
      }
    } finally {
      this.#free(core)
      this.#exports.tinytranslate_dealloc(coreErrPtr, ERROR_BUFFER_BYTES)
    }

    const buffers = [
      this.#put(packs.source),
      this.#put(packs.sourceIn),
      this.#put(packs.target),
      this.#put(packs.targetOut),
    ]
    const [loadErrPtr] = this.#errorBuffer()
    try {
      this.#translatorPtr = this.#exports.tinytranslate_load(
        this.#corePtr,
        buffers[0][0],
        buffers[0][1],
        buffers[1][0],
        buffers[1][1],
        buffers[2][0],
        buffers[2][1],
        buffers[3][0],
        buffers[3][1],
        loadErrPtr,
        ERROR_BUFFER_BYTES
      )
      if (!this.#translatorPtr) {
        throw new Error(
          this.#readCString(loadErrPtr) || "could not load language pair"
        )
      }
    } finally {
      for (const buffer of buffers) this.#free(buffer)
      this.#exports.tinytranslate_dealloc(loadErrPtr, ERROR_BUFFER_BYTES)
    }
  }

  #translateSegment(text: string): string {
    const input = this.#put(new TextEncoder().encode(text))
    let stream = 0
    try {
      stream = this.#exports.tinytranslate_stream_new(
        this.#translatorPtr,
        input[0],
        input[1],
        1,
        4,
        0
      )
      if (!stream) throw new Error("could not start translation stream")
      let last = ""
      for (let step = 0; step < MAX_STREAM_STEPS; step += 1) {
        const ptr = this.#exports.tinytranslate_stream_next(stream)
        if (!ptr) break
        last = this.#readCString(ptr)
        if (step === MAX_STREAM_STEPS - 1) {
          throw new Error("translation stream exceeded step limit")
        }
      }
      return last
    } finally {
      if (stream) this.#exports.tinytranslate_stream_free(stream)
      this.#free(input)
    }
  }

  translate(text: string): string {
    if (this.#disposed) throw new Error("translation engine disposed")
    if (!this.#translatorPtr) throw new Error("translation packs not loaded")
    if (typeof text !== "string") throw new Error("text must be a string")
    if (text.length > MAX_TRANSLATION_INPUT_CHARS) {
      throw new Error("text exceeds translation size limit")
    }
    if (text.trim() === "") return text
    const { prefix, segments } = splitTranslationText(text)
    let result = prefix
    for (const segment of segments) {
      result += this.#translateSegment(segment.text) + segment.separatorAfter
    }
    return result
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    try {
      if (this.#translatorPtr) {
        this.#exports.tinytranslate_free(this.#translatorPtr)
      }
    } finally {
      this.#translatorPtr = 0
      if (this.#corePtr) this.#exports.tinytranslate_core_free(this.#corePtr)
      this.#corePtr = 0
    }
  }
}
