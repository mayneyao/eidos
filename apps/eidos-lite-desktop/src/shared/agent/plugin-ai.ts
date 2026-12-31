import type { PluginAI } from "@eidos.space/plugin-sdk"
import { validGeneratedImages, type PiImage } from "./pi"

export type ModelOperation = Exclude<
  keyof PluginAI,
  "transcribe" | "translate" | "translationStatus"
>

export type ModelCall = {
  [K in ModelOperation]: {
    operation: K
    input: Parameters<PluginAI[K]>[0]
  } & (K extends "generateImage" ? { references?: PiImage[] } : object)
}[ModelOperation]
export type ModelJob = {
  type: "plugin-ai"
  agentDir: string
  providerDirs: string[]
  call: ModelCall
}
export type ModelResult = Awaited<ReturnType<PluginAI[ModelOperation]>>
export type ModelReply =
  | { result: ModelResult }
  | { error: "missing" | "failed" | "references" }

function record(v: unknown): v is Record<string, unknown> {
  return (
    !!v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.getPrototypeOf(v) === Object.prototype
  )
}
const label = (v: unknown) =>
  typeof v === "string" && !!v.trim() && v.length <= 4096
export function parseModelCall(
  operation: ModelOperation,
  input: unknown
): ModelCall | null {
  if (!record(input)) return null
  if (operation === "generateImage") {
    const prompt = input.prompt
    const keys = Object.keys(input)
    if (
      !keys.every((key) => key === "prompt" || key === "references") ||
      typeof prompt !== "string" ||
      !prompt.trim() ||
      prompt.length > 16000
    )
      return null
    if (input.references === undefined) return { operation, input: { prompt } }
    if (!Array.isArray(input.references) || input.references.length > 4)
      return null
    if (!input.references.length) return { operation, input: { prompt } }
    const references = input.references.map((reference) => {
      if (
        !record(reference) ||
        Object.keys(reference).sort().join() !== "data,mimeType" ||
        typeof reference.mimeType !== "string" ||
        typeof reference.data !== "string"
      )
        return null
      return {
        type: "image" as const,
        mimeType: reference.mimeType,
        data: reference.data,
      }
    })
    if (
      references.some((reference) => !reference) ||
      !validGeneratedImages(references)
    )
      return null
    return {
      operation,
      input: { prompt },
      references: references as PiImage[],
    }
  }
  if (
    operation !== "classify" ||
    Object.keys(input).length !== 2 ||
    !record(input.state) ||
    !record(input.questions)
  )
    return null
  const entries = Object.entries(input.questions)
  if (!entries.length || entries.length > 128) return null
  for (const [id, q] of entries) {
    if (
      !label(id) ||
      Object.hasOwn(Object.prototype, id) ||
      !record(q) ||
      Object.keys(q).length !== 3 ||
      !label(q.instructions)
    )
      return null
    const c = q.criteria
    if (q.type === "score") {
      if (
        !Array.isArray(c) ||
        c.length < 2 ||
        c.length > 255 ||
        !c.every(label)
      )
        return null
    } else {
      if (!record(c) || !Object.values(c).every((x) => typeof x === "string"))
        return null
      const keys = Object.keys(c)
      if (q.type === "choice") {
        if (keys.length < 2 || keys.length > 255 || !keys.every(label))
          return null
      } else if (q.type !== "bool" || keys.sort().join() !== "false,true")
        return null
    }
  }
  try {
    const seen = new Set<object>()
    const json = JSON.stringify(input, (_k, v: unknown) => {
      if (v !== null && typeof v === "object") {
        if (seen.has(v) || (!Array.isArray(v) && !record(v))) throw Error()
        seen.add(v)
      } else if (
        v !== null &&
        typeof v !== "string" &&
        typeof v !== "boolean" &&
        !Number.isFinite(v)
      )
        throw Error()
      return v
    })
    if (new TextEncoder().encode(json).length > 1024 * 1024) return null
    return { operation, input: JSON.parse(json) }
  } catch {
    return null
  }
}
