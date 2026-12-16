import { PluginError } from "@eidos.space/plugin-runtime/rpc"
import type {
  ModelJob,
  ModelReply,
  ModelCall,
  ModelResult,
} from "../../shared/agent/plugin-ai"
import { agentPaths, type EidosHome } from "../eidos-home"
import { forkProviderWorker, modelDirectories } from "./worker-manager"

// One isolated provider process per request, without a chat session or native extensions.
export function pluginModels(home: EidosHome, enabled: () => Promise<boolean>) {
  let active = 0
  return async (call: ModelCall, signal: AbortSignal) => {
    if (!(await enabled()))
      throw new PluginError(
        "PERMISSION_DENIED",
        "Enable the built-in Pite to use models."
      )
    signal.throwIfAborted()
    if (active >= 4) throw new PluginError("BUSY", "Too many model requests")
    const worker = forkProviderWorker(home)
    active++
    try {
      return await new Promise<ModelResult>((resolve, reject) => {
        const cancel = () =>
          finish(new PluginError("CANCELLED", "Model request cancelled"))
        const fail = () =>
          finish(
            new PluginError(
              "IO_ERROR",
              "Model request failed. Check model access and credits."
            )
          )
        const timer = setTimeout(
          () => finish(new PluginError("TIMEOUT", "Model request timed out")),
          240000
        )
        function finish(error?: PluginError, result?: ModelResult) {
          clearTimeout(timer)
          signal.removeEventListener("abort", cancel)
          worker.off("exit", fail)
          if (result) resolve(result)
          else reject(error)
        }
        signal.addEventListener("abort", cancel, { once: true })
        worker.once("exit", fail)
        worker.once("message", (reply: ModelReply) => {
          if ("result" in reply) finish(undefined, reply.result)
          else if (reply.error === "references")
            finish(
              new PluginError(
                "DEPENDENCY_MISSING",
                "Choose a default image model that accepts reference images."
              )
            )
          else if (reply.error === "missing")
            finish(
              new PluginError(
                "DEPENDENCY_MISSING",
                call.operation === "classify"
                  ? "Choose a default classification model in Settings → Models."
                  : "Choose a default image model in Settings → Models."
              )
            )
          else fail()
        })
        try {
          worker.postMessage({
            type: "plugin-ai",
            agentDir: agentPaths(home.home).agent,
            providerDirs: modelDirectories(home),
            call,
          } satisfies ModelJob)
        } catch {
          fail()
        }
      })
    } finally {
      active--
      worker.kill()
    }
  }
}
