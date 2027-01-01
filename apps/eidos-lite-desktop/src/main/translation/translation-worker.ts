import { parentPort, workerData } from "node:worker_threads"
import { TranslationEngine, type TranslationWorkerData } from "./inference"

export interface TranslationWorkerRequest {
  text: string
}

export type TranslationWorkerResponse =
  | { ok: true; text: string }
  | { ok: false }

const data = workerData as TranslationWorkerData | undefined

let enginePromise: Promise<TranslationEngine> | null = null
function loadEngine(): Promise<TranslationEngine> {
  enginePromise ??= TranslationEngine.load(data as TranslationWorkerData).catch(
    (error: unknown) => {
      enginePromise = null
      throw error
    }
  )
  return enginePromise
}

async function handle(request: unknown): Promise<TranslationWorkerResponse> {
  if (
    typeof request !== "object" ||
    request === null ||
    typeof (request as { text?: unknown }).text !== "string"
  ) {
    return { ok: false }
  }
  try {
    const engine = await loadEngine()
    return {
      ok: true,
      text: engine.translate((request as TranslationWorkerRequest).text),
    }
  } catch {
    return { ok: false }
  }
}

if (parentPort) {
  // Serialize requests: the single-threaded WASM engine is not reentrant,
  // and the host sends one request at a time per worker.
  let queue: Promise<void> = Promise.resolve()
  parentPort.on("message", (request: unknown) => {
    queue = queue.then(async () => {
      const responsePort = parentPort as NonNullable<typeof parentPort>
      responsePort.postMessage(await handle(request))
    })
  })
}
