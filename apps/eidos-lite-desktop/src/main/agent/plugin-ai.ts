import { readFile } from "node:fs/promises"
import type {
  MediaRef,
  ModelJobCall,
  ModelJobReply,
} from "@eidos.space/pite/client"
import { PluginError } from "@eidos.space/plugin-runtime/rpc"
import type { ModelCall, ModelResult } from "../../shared/agent/plugin-ai"
import type { EidosHome } from "../eidos-home"
import { getSharedPiteDaemon, type PiteDaemon } from "./pite-daemon"

// Multiplexed plugin AI runner routed through the shared PiteDaemon.
// All image inputs/outputs travel as BlobStore MediaRefs (zero base64 over RPC).
export function pluginModels(
  home: EidosHome,
  enabled: () => Promise<boolean>,
  daemonOverride?: PiteDaemon
) {
  let active = 0
  return async (call: ModelCall, signal: AbortSignal): Promise<ModelResult> => {
    if (!(await enabled()))
      throw new PluginError(
        "PERMISSION_DENIED",
        "Enable the built-in Pite to use models."
      )
    signal.throwIfAborted()
    if (active >= 4) throw new PluginError("BUSY", "Too many model requests")

    const daemon = daemonOverride ?? getSharedPiteDaemon(home)
    active++
    try {
      let wireCall: ModelJobCall
      if (call.operation === "classify") {
        wireCall = { operation: "classify", input: call.input }
      } else {
        const references: MediaRef[] | undefined = call.references?.length
          ? await Promise.all(
              call.references.map((ref) =>
                daemon.blobStore.putBytes(
                  Buffer.from(ref.data, "base64"),
                  ref.mimeType
                )
              )
            )
          : undefined
        wireCall = {
          operation: "generateImage",
          input: call.input,
          ...(references ? { references } : {}),
        }
      }

      const reply = await daemon.request<ModelJobReply>(
        "model/runJob",
        { call: wireCall },
        { timeoutMs: 240_000, signal }
      )

      if ("error" in reply) {
        if (reply.error === "references") {
          throw new PluginError(
            "DEPENDENCY_MISSING",
            "Choose a default image model that accepts reference images."
          )
        }
        if (reply.error === "missing") {
          throw new PluginError(
            "DEPENDENCY_MISSING",
            call.operation === "classify"
              ? "Choose a default classification model in Settings → Models."
              : "Choose a default image model in Settings → Models."
          )
        }
        throw new PluginError(
          "IO_ERROR",
          "Model request failed. Check model access and credits."
        )
      }

      if ("answers" in reply.result) {
        return reply.result as ModelResult
      }

      const images = await Promise.all(
        reply.result.images.map(async (ref) => {
          if (ref.kind === "blob") {
            const record = await daemon.blobStore.resolve(ref.blobId)
            if (!record) {
              throw new PluginError(
                "IO_ERROR",
                "Generated image blob is unavailable."
              )
            }
            const bytes = await readFile(record.path)
            return {
              mimeType: record.mimeType,
              data: bytes.toString("base64"),
            }
          }
          const bytes = await readFile(ref.path)
          return {
            mimeType: ref.mimeType ?? "image/png",
            data: bytes.toString("base64"),
          }
        })
      )
      return { images } as ModelResult
    } catch (error) {
      if (error instanceof PluginError) throw error
      if (signal.aborted) {
        throw new PluginError("CANCELLED", "Model request cancelled")
      }
      const message = error instanceof Error ? error.message : String(error)
      if (/timed out/i.test(message)) {
        throw new PluginError("TIMEOUT", "Model request timed out")
      }
      throw new PluginError(
        "IO_ERROR",
        "Model request failed. Check model access and credits."
      )
    } finally {
      active--
    }
  }
}
