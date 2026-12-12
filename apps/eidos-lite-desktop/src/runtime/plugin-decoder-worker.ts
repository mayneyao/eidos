import { parentPort } from "node:worker_threads"
import { decodePackage } from "@eidos.space/plugin-runtime/package"
import { PluginError } from "@eidos.space/plugin-runtime/rpc"

// Validate code as data. The worker never imports or executes plugin modules.
if (!parentPort) throw new Error("Missing plugin decoder parent")
parentPort.on("message", (bytes: Uint8Array) => {
  try {
    parentPort!.postMessage({ pkg: decodePackage(bytes) })
  } catch (error) {
    parentPort!.postMessage({
      error: {
        code: error instanceof PluginError ? error.code : "INVALID_REQUEST",
        message: error instanceof Error ? error.message : "Invalid plugin",
      },
    })
  }
})
