import path from "node:path"
import type { RuntimeWorkerResponse } from "../shared/contracts"

const calls = vi.hoisted(() => ({
  initialize: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock("./eidos-file-runtime", () => ({
  openEidosLiteFileRuntime: () => ({
    source: { path: "test.eidos", runtime: {} },
    externalDataVersion: () => "1",
  }),
}))

vi.mock("@eidos.space/eidos-file-ui/runtime-editor-data-source", () => ({
  EidosRuntimeEditorDataSource: class {
    initialize = calls.initialize
    getSnapshot = calls.refresh
  },
}))

it("initializes only the requested consumer and never reuses its first snapshot for a refresh", async () => {
  const original = Object.getOwnPropertyDescriptor(process, "parentPort")
  let receive!: (event: { data: unknown }) => void
  let reply!: (message: RuntimeWorkerResponse) => void
  const request = (data: object) =>
    new Promise<RuntimeWorkerResponse>((resolve) => {
      reply = resolve
      receive({ data: { requestId: 1, ...data } })
    })
  Object.defineProperty(process, "parentPort", {
    configurable: true,
    value: {
      on: (_name: string, fn: typeof receive) => {
        receive = fn
      },
      postMessage: (message: RuntimeWorkerResponse) => reply(message),
    },
  })
  try {
    await import("./runtime-worker")
    expect(
      await request({ type: "open", filePath: path.resolve("test.eidos") })
    ).toMatchObject({ ok: true })
    const query = {
      type: "call",
      method: "getSnapshot",
      args: [],
      calendarQueryVersion: 2,
      calendarWindowVersion: 1,
    }
    await request({ ...query, method: "getExternalChangeProbe" })
    expect(calls.initialize).not.toHaveBeenCalled()
    calls.initialize.mockResolvedValue({ revision: "1" })
    calls.refresh.mockResolvedValue({ revision: "2" })
    expect(await request(query)).toMatchObject({
      ok: true,
      result: { revision: "1" },
    })
    expect(calls.initialize).toHaveBeenCalledOnce()
    expect(calls.refresh).not.toHaveBeenCalled()
    expect(await request(query)).toMatchObject({
      ok: true,
      result: { revision: "2" },
    })
    expect(calls.refresh).toHaveBeenCalledOnce()
    const period = { ...query, calendarWindowVersion: undefined }
    calls.initialize.mockRejectedValueOnce(new Error("retry"))
    expect(await request(period)).toMatchObject({ ok: false })
    expect(await request(period)).toMatchObject({ ok: true })
    expect(calls.initialize).toHaveBeenCalledTimes(3)
  } finally {
    if (original) Object.defineProperty(process, "parentPort", original)
    else Reflect.deleteProperty(process, "parentPort")
  }
})
