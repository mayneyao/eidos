import type { PluginAI } from "@eidos.space/plugin-sdk"
import type { MediaRef } from "../protocol/schema"
import type { BlobStore } from "../storage/blob-store"
import { generateTurn, imageCatalog } from "./image-generation"
import {
  classifierCatalog,
  defaultCapabilityModel,
  providerRuntime,
} from "./provider-runtime"

export type ModelJobCall =
  | {
      operation: "classify"
      input: Parameters<PluginAI["classify"]>[0]
    }
  | {
      operation: "generateImage"
      input: Parameters<PluginAI["generateImage"]>[0]
      references?: MediaRef[]
    }

export type ModelJobReply =
  | { result: { answers: Record<string, unknown> } }
  | { result: { images: MediaRef[] } }
  | { error: "missing" | "failed" | "references" }

export async function runModelJob(
  params: {
    agentDir: string
    providerDirs: string[]
    call: ModelJobCall
    blobStore: BlobStore
  },
  signal: AbortSignal
): Promise<ModelJobReply> {
  const { agentDir, providerDirs, call, blobStore } = params
  try {
    const { runtime, isIgnored } = await providerRuntime(agentDir, providerDirs)
    if (call.operation === "classify") {
      const catalog = await classifierCatalog(runtime, isIgnored)
      const id = await defaultCapabilityModel(agentDir, catalog, "classifier")
      const model = id && catalog.get(id)
      if (!model) return { error: "missing" }
      signal.throwIfAborted()
      const result = await runtime.classify(model, call.input, { signal })
      if (result.stopReason !== "stop" || signal.aborted) {
        return { error: "failed" }
      }
      return { result: { answers: result.answers } }
    }
    const catalog = await imageCatalog(runtime, isIgnored)
    const id = await defaultCapabilityModel(agentDir, catalog, "image")
    const model = id && catalog.get(id)
    if (!model) return { error: "missing" }
    if (call.references?.length && !model.input.includes("image")) {
      return { error: "references" }
    }
    const loadedRefs = await Promise.all(
      (call.references ?? []).map((ref) => blobStore.readForModel(ref))
    )
    signal.throwIfAborted()
    const { output } = await generateTurn(
      runtime,
      model,
      call.input.prompt,
      loadedRefs,
      signal
    )
    const blobs = await Promise.all(
      output.map((img) =>
        blobStore.putBytes(Buffer.from(img.data, "base64"), img.mimeType)
      )
    )
    return { result: { images: blobs } }
  } catch {
    return { error: "failed" }
  }
}
