import { existsSync } from "node:fs"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { expect, it, vi } from "vitest"
import type { RuntimeWorkerRequest } from "../../shared/contracts"
import { createEidosLiteFileRuntime } from "../../runtime/eidos-file-runtime"
import { SpaceSession } from "./space-session"

// Exercise the built worker in a separate Electron Node process per open.
const transport = vi.hoisted(() => ({ bootstrap: "" }))
vi.mock("electron", async () => {
  const { fork } = await import("node:child_process")
  return {
    utilityProcess: {
      fork: (worker: string) => {
        const child = fork(transport.bootstrap, [worker], {
          execArgv: [],
          serialization: "advanced",
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          stdio: ["ignore", "pipe", "pipe", "ipc"],
        })
        return Object.assign(child, {
          postMessage: (request: RuntimeWorkerRequest) => child.send(request),
        })
      },
    },
  }
})

const worker = path.resolve("dist-electron/runtime-worker.js")
it.skipIf(!existsSync(worker))(
  "reopens Assets/assets.eidos in a fresh Space session after deleting the imported table",
  async () => {
    const dir = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-csv-session-"))
    )
    const root = path.join(dir, "Space")
    const relative = "Assets/assets.eidos"
    const start = () =>
      SpaceSession.create(root, path.join(dir, "state"), {
        workerPath: worker,
        graft: {
          backend: "sdk",
          expectedVersion: () => "test",
          hasOpenSession: () => false,
          close: async () => {},
        } as never,
      })
    let session: SpaceSession | undefined
    try {
      await mkdir(path.join(root, "Assets"), { recursive: true })
      transport.bootstrap = path.join(dir, "worker.mjs")
      await writeFile(
        transport.bootstrap,
        `
        Object.defineProperty(process, "parentPort", {value: {
          on: (_, listener) => process.on("message", data => listener({data})),
          postMessage: value => process.send(value)
        }})
        await import(process.argv[2])
      `
      )
      const seed = await createEidosLiteFileRuntime(
        path.join(root, relative),
        "Assets"
      )
      await seed.close()
      session = await start()
      const { sessionId } = await session.openEidosFile(relative)
      const imported = await session.callRuntime(sessionId, "importCsv", [
        "Imported.csv",
        new TextEncoder().encode("Name,Day\nA,2027/1/1\n").buffer,
      ])
      const next = await session.callRuntime(sessionId, "createTable", [
        { name: "Second" },
      ])
      const second = next.tables.find((item) => item.table.name === "Second")!
      const label = second.fields.find((field) => field.isRecordLabel)!
      const { row } = await session.callRuntime(sessionId, "insertRow", [
        second.table.id,
        { [label.id]: "Survivor" },
      ])
      await session.callRuntime(sessionId, "deleteTable", [
        imported.result.table.id,
      ])
      await session.close()
      session = undefined
      session = await start()
      const reopened = await session.openEidosFile(relative)
      expect(reopened.snapshot.tables.map((item) => item.table.name)).toEqual([
        "Table 1",
        "Second",
      ])
      const saved = await session.callRuntime(reopened.sessionId, "getRow", [
        second.table.id,
        String(row._id),
      ])
      expect(saved?.[label.id]).toBe("Survivor")
    } finally {
      await session?.close()
      await rm(dir, { recursive: true, force: true })
    }
  },
  20_000
)
