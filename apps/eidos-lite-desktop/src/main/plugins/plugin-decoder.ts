import { Worker } from "node:worker_threads"
import type { PluginPackage } from "@eidos.space/plugin-runtime/package"
import { PluginError } from "@eidos.space/plugin-runtime/rpc"

type Reply =
  | { pkg: PluginPackage }
  | { error: Pick<PluginError, "code" | "message"> }

/** Serialize cold execution reads so auto-start plugins share one temporary compiler. */
export class PluginDecoder {
  private worker?: Worker
  private idle?: NodeJS.Timeout
  private closed = false
  private tail: Promise<void> = Promise.resolve()

  constructor(
    private readonly workerUrl = new URL(
      "./plugin-decoder-worker.js",
      import.meta.url
    )
  ) {}

  decode(bytes: Uint8Array): Promise<PluginPackage> {
    const result = this.tail.then(() => this.run(bytes))
    this.tail = result.then(
      () => {},
      () => {}
    )
    return result
  }

  private run(bytes: Uint8Array): Promise<PluginPackage> {
    if (this.closed) throw new Error("Plugin decoder is closed")
    clearTimeout(this.idle)
    if (!this.worker) {
      const worker = new Worker(this.workerUrl, { execArgv: [] })
      this.worker = worker
      worker.on("error", () => {
        if (this.worker === worker) this.release()
      })
      worker.once("exit", () => {
        if (this.worker === worker) this.worker = undefined
      })
    }
    const worker = this.worker
    return new Promise<PluginPackage>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer)
        worker.off("exit", exit)
        worker.off("error", fail)
        worker.off("message", reply)
      }
      const fail = (error: unknown) => {
        cleanup()
        if (this.worker === worker) this.release()
        reject(error)
      }
      const exit = () => fail(new Error("Plugin decoder exited"))
      const reply = (result: Reply) => {
        cleanup()
        if (this.closed) return reject(new Error("Plugin decoder is closed"))
        this.idle = setTimeout(() => this.release(), 1000)
        this.idle.unref()
        if ("error" in result)
          reject(new PluginError(result.error.code, result.error.message))
        else resolve(result.pkg)
      }
      const timer = setTimeout(
        () => fail(new Error("Plugin validation timed out")),
        60_000
      )
      worker.once("exit", exit)
      worker.once("error", fail)
      worker.once("message", reply)
      try {
        worker.postMessage(bytes)
      } catch (error) {
        fail(error)
      }
    })
  }

  private release() {
    clearTimeout(this.idle)
    void this.worker?.terminate()
    this.worker = undefined
  }

  close() {
    this.closed = true
    this.release()
  }
}
