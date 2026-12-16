import type { ModelJob, ModelReply } from "../../shared/agent/plugin-ai"
import {
  classifierCatalog,
  defaultCapabilityModel,
  providerRuntime,
} from "./providers"
import { generateTurn, imageCatalog } from "./image-generation"

export async function runModelJob(
  { agentDir, providerDirs, call }: ModelJob,
  signal: AbortSignal
): Promise<ModelReply> {
  try {
    const { runtime, isIgnored } = await providerRuntime(agentDir, providerDirs)
    if (call.operation === "classify") {
      const catalog = await classifierCatalog(runtime, isIgnored)
      const id = await defaultCapabilityModel(agentDir, catalog, "classifier")
      const model = id && catalog.get(id)
      if (!model) return { error: "missing" }
      signal.throwIfAborted()
      const result = await runtime.classify(model, call.input, { signal })
      if (result.stopReason !== "stop" || signal.aborted)
        return { error: "failed" }
      return { result: { answers: result.answers } }
    }
    const catalog = await imageCatalog(runtime, isIgnored)
    const id = await defaultCapabilityModel(agentDir, catalog, "image")
    const model = id && catalog.get(id)
    if (!model) return { error: "missing" }
    if (call.references?.length && !model.input.includes("image"))
      return { error: "references" }
    signal.throwIfAborted()
    const { output } = await generateTurn(
      runtime,
      model,
      call.input.prompt,
      call.references ?? [],
      signal
    )
    return {
      result: {
        images: output.map(({ data, mimeType }) => ({ data, mimeType })),
      },
    }
  } catch {
    return { error: "failed" }
  }
}
