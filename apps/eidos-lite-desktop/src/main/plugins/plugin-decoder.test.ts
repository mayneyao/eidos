import { expect, it } from "vitest"
import { PluginDecoder } from "./plugin-decoder"

it("isolates queued validation failures and releases a stopped decoder", async () => {
  const decoder = new PluginDecoder(
    new URL(
      "data:text/javascript," +
        encodeURIComponent(
          'import { parentPort } from "node:worker_threads";' +
            'parentPort.on("message", ([id]) => {' +
            "if (id === 2) process.exit(1);" +
            'parentPort.postMessage(id ? {pkg:{format:id}} : {error:{code:"SOURCE_INVALID",message:"Invalid JS"}})' +
            "})"
        )
    )
  )
  try {
    const results = await Promise.allSettled(
      [0, 1, 2, 3].map((id) => decoder.decode(Uint8Array.of(id)))
    )
    expect(results).toMatchObject([
      { status: "rejected", reason: { code: "SOURCE_INVALID" } },
      { status: "fulfilled", value: { format: 1 } },
      { status: "rejected", reason: { message: "Plugin decoder exited" } },
      { status: "fulfilled", value: { format: 3 } },
    ])
  } finally {
    decoder.close()
  }
  await expect(decoder.decode(Uint8Array.of(1))).rejects.toThrow("closed")
})
