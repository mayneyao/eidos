import { EventEmitter } from "node:events"
import {
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { utilityProcess, type UtilityProcess } from "electron"
import { describe, expect, it, vi } from "vitest"

import type { RuntimeWorkerRequest } from "../../shared/contracts"

import {
  DEFAULT_MAX_RESIDENT_RUNTIMES,
  hasPendingRuntimeRequestsForChild,
  isCurrentRuntimeChild,
  RuntimePool,
  selectLruRuntimeToEvict,
} from "./runtime-pool"

vi.mock("electron", () => ({
  utilityProcess: { fork: vi.fn() },
}))

class FakeRuntimeUtilityProcess extends EventEmitter {
  readonly requests: RuntimeWorkerRequest[] = []

  constructor(private readonly readOnly = false) {
    super()
  }

  postMessage(request: RuntimeWorkerRequest): void {
    this.requests.push(request)
    queueMicrotask(() => {
      this.emit("message", {
        requestId: request.requestId,
        ok: true,
        result:
          request.type === "open"
            ? { snapshot: { tables: [] }, readOnly: this.readOnly }
            : request.type === "inspectMergeTables"
              ? []
              : request.type === "explorerSummary"
                ? { tableNames: ["Notes"], tableCount: 1, recordCount: 2 }
                : undefined,
      })
    })
  }

  kill(): boolean {
    queueMicrotask(() => this.emit("exit", 0))
    return true
  }
}

class DelayedExitRuntimeUtilityProcess extends FakeRuntimeUtilityProcess {
  private releaseExit: (() => void) | null = null

  kill(): boolean {
    this.releaseExit = () => this.emit("exit", 0)
    return true
  }

  exit(): void {
    this.releaseExit?.()
  }
}

it("reports an empty file before opening SQLite and allows retry after replacement", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "lite-empty-")))
  const pool = new RuntimePool(root, "/worker.js")
  const fork = vi.mocked(utilityProcess.fork).mockReset()
  const file = path.join(root, "Library.eidos")
  try {
    await writeFile(file, "")
    await expect(pool.open("Library.eidos")).rejects.toMatchObject({
      issue: { reason: "empty", title: expect.stringContaining("0 bytes") },
    })
    await expect(pool.inspectPath("Library.eidos")).resolves.toMatchObject({
      reason: "empty",
    })
    expect(fork).not.toHaveBeenCalled()
    await writeFile(file, "fixture")
    fork.mockReturnValueOnce(
      new FakeRuntimeUtilityProcess() as unknown as UtilityProcess
    )
    await expect(pool.open("Library.eidos")).resolves.toMatchObject({
      relativePath: "Library.eidos",
    })
  } finally {
    await pool.destroy()
    await rm(root, { recursive: true, force: true })
  }
})

describe("RuntimePool LRU policy", () => {
  it("reuses the unopened Rust worker and releases unused warm workers", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-warm-pool-"))
    )
    const child = new FakeRuntimeUtilityProcess()
    const unused = new FakeRuntimeUtilityProcess()
    const killed = vi.spyOn(unused, "kill")
    const fork = vi
      .mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValueOnce(child as unknown as UtilityProcess)
      .mockReturnValueOnce(unused as unknown as UtilityProcess)
    const pool = new RuntimePool(root, "/worker.js")
    const other = new RuntimePool(root, "/worker.js")
    try {
      vi.stubEnv("EIDOS_LITE_RUNTIME_BACKEND", "js")
      pool.warmForFirstOpen()
      expect(fork).not.toHaveBeenCalled()
      vi.stubEnv("EIDOS_LITE_RUNTIME_BACKEND", "rust")
      pool.warmForFirstOpen()
      pool.warmForFirstOpen()
      expect(fork).toHaveBeenCalledOnce()
      expect(child.requests).toEqual([])
      await writeFile(path.join(root, "notes.eidos"), "fixture")
      await pool.open("notes.eidos")
      expect(fork).toHaveBeenCalledOnce()
      expect(child.requests[0]?.type).toBe("open")
      other.warmForFirstOpen()
      await other.closeHandles()
      expect(killed).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllEnvs()
      await Promise.all([pool.destroy(), other.destroy()])
      await rm(root, { recursive: true, force: true })
    }
  })

  it("keeps negotiated file access isolated from the writable Space after eviction", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-file-compat-pool-"))
    )
    const protectedWorker = new FakeRuntimeUtilityProcess(true)
    const editableWorker = new FakeRuntimeUtilityProcess()
    const reopenedWorker = new FakeRuntimeUtilityProcess(true)
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValueOnce(protectedWorker as unknown as UtilityProcess)
      .mockReturnValueOnce(editableWorker as unknown as UtilityProcess)
      .mockReturnValueOnce(reopenedWorker as unknown as UtilityProcess)
    const pool = new RuntimePool(root, "/worker.js", 1)
    try {
      await writeFile(path.join(root, "protected.eidos"), "fixture")
      await writeFile(path.join(root, "editable.eidos"), "fixture")

      const protectedFile = await pool.open("protected.eidos")
      expect(protectedFile.readOnly).toBe(true)
      await expect(
        pool.writableRelativePathForSession(protectedFile.sessionId)
      ).rejects.toThrow("Eidos File is read-only")
      await expect(
        pool.call(protectedFile.sessionId, "insertRow", ["table", {}])
      ).rejects.toThrow("Eidos File is read-only")
      expect(protectedWorker.requests.map(({ type }) => type)).toEqual(["open"])

      const editable = await pool.open("editable.eidos")
      expect(editable.readOnly).toBe(false)
      await expect(
        pool.writableRelativePathForSession(editable.sessionId)
      ).resolves.toBe("editable.eidos")
      expect(editableWorker.requests.at(-1)?.type).toBe("assertAssetWritable")
      await pool.call(editable.sessionId, "insertRow", ["table", {}])
      expect(editableWorker.requests.at(-1)).toMatchObject({
        method: "insertRow",
      })

      await expect(pool.open("protected.eidos")).resolves.toMatchObject({
        sessionId: protectedFile.sessionId,
        readOnly: true,
      })
      expect(reopenedWorker.requests.map(({ type }) => type)).toEqual(["open"])
    } finally {
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("preserves read-only mode when workers reopen and rejects mutations before dispatch", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "eidos-readonly-pool-"))
    const workers: FakeRuntimeUtilityProcess[] = []
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockImplementation(() => {
        const child = new FakeRuntimeUtilityProcess()
        workers.push(child)
        return child as unknown as UtilityProcess
      })
    const pool = new RuntimePool(await realpath(root), "/worker.js", 1, true)
    try {
      await writeFile(path.join(root, "中文.eidos"), "fixture")
      const opened = await pool.open("中文.eidos")
      expect(opened.readOnly).toBe(true)
      await pool.closeHandles()
      await pool.reopenHandles()
      expect(workers).toHaveLength(2)
      expect(
        workers
          .flatMap((child) => child.requests)
          .filter((request) => request.type === "open")
      ).toEqual([
        expect.objectContaining({ type: "open", readOnly: true }),
        expect.objectContaining({ type: "open", readOnly: true }),
      ])
      const count = workers.flatMap((child) => child.requests).length
      await expect(
        pool.call(opened.sessionId, "insertRow", ["table", {}])
      ).rejects.toThrow(/read-only/)
      await expect(pool.create("new.eidos", "New")).rejects.toThrow(/read-only/)
      await expect(pool.filemeta("中文.eidos", "test", {})).rejects.toThrow(
        /read-only/
      )
      expect(workers.flatMap((child) => child.requests)).toHaveLength(count)
    } finally {
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })
  it("copies consistent snapshots in a private worker without replacing editor sessions", async () => {
    const worker = new FakeRuntimeUtilityProcess()
    const killed = vi.spyOn(worker, "kill")
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValue(worker as unknown as UtilityProcess)
    const pool = new RuntimePool("/space", "/worker.js")
    await pool.copyFileSnapshot(
      "/space/source.eidos",
      "/space/target/source.eidos"
    )
    expect(worker.requests).toEqual([
      {
        type: "copySnapshot",
        requestId: 1,
        sourcePath: "/space/source.eidos",
        destinationPath: "/space/target/source.eidos",
      },
    ])
    expect(pool.openRelativePaths()).toEqual([])
    expect(killed).toHaveBeenCalledOnce()
    await pool.destroy()
  })
  it("reuses a private summary worker and releases it with Space handles", async () => {
    const worker = new FakeRuntimeUtilityProcess()
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValue(worker as unknown as UtilityProcess)
    const pool = new RuntimePool("/space", "/worker.js")
    try {
      expect(await pool.explorerSummary("/space/notes.eidos")).toEqual({
        tableNames: ["Notes"],
        tableCount: 1,
        recordCount: 2,
      })
      await pool.explorerSummary("/space/tasks.eidos")
      expect(utilityProcess.fork).toHaveBeenCalledTimes(1)
      expect(pool.openRelativePaths()).toEqual([])
      await pool.closeHandles()
      expect(worker.requests.at(-1)?.type).toBe("close")
    } finally {
      await pool.destroy()
    }
  })
  it("times out only the summary worker and recovers without replacing the editor or property worker", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-summary-timeout-"))
    )
    await writeFile(path.join(root, "note.eidos"), "fixture")
    class SlowSummary extends FakeRuntimeUtilityProcess {
      postMessage(request: RuntimeWorkerRequest): void {
        if (request.type === "explorerSummary") this.requests.push(request)
        else super.postMessage(request)
      }
    }
    const editor = new FakeRuntimeUtilityProcess()
    const property = new FakeRuntimeUtilityProcess()
    const slow = new SlowSummary()
    const recovered = new FakeRuntimeUtilityProcess()
    const killedEditor = vi.spyOn(editor, "kill")
    const killedProperty = vi.spyOn(property, "kill")
    const killedSummary = vi.spyOn(slow, "kill")
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValueOnce(editor as unknown as UtilityProcess)
      .mockReturnValueOnce(property as unknown as UtilityProcess)
      .mockReturnValueOnce(slow as unknown as UtilityProcess)
      .mockReturnValueOnce(recovered as unknown as UtilityProcess)
    const pool = new RuntimePool(root, "/worker.js")
    try {
      await pool.open("note.eidos")
      await pool.filemeta("note.md", "space.eidos.meta")
      const resident = pool.residentRelativePaths()
      vi.useFakeTimers()
      const inspection = pool.explorerSummary(path.join(root, "note.eidos"))
      const rejected = expect(inspection).rejects.toThrow("runtime closed")
      await vi.advanceTimersByTimeAsync(2500)
      await rejected
      expect(killedSummary).toHaveBeenCalledOnce()
      expect(killedEditor).not.toHaveBeenCalled()
      expect(killedProperty).not.toHaveBeenCalled()
      expect(pool.residentRelativePaths()).toEqual(resident)
      await expect(
        pool.explorerSummary(path.join(root, "note.eidos"))
      ).resolves.toMatchObject({ tableNames: ["Notes"], recordCount: 2 })
      await pool.filemeta("note.md", "space.eidos.meta")
      expect(utilityProcess.fork).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })
  it("passes initial table content configuration to the isolated creation worker", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-create-content-"))
    )
    class Creator extends FakeRuntimeUtilityProcess {
      postMessage(request: RuntimeWorkerRequest): void {
        if (request.type !== "create") return super.postMessage(request)
        this.requests.push(request)
        void writeFile(request.filePath, "fixture").then(() =>
          this.emit("message", {
            requestId: request.requestId,
            ok: true,
            result: { snapshot: { tables: [] }, readOnly: false },
          })
        )
      }
    }
    const worker = new Creator()
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValueOnce(worker as unknown as UtilityProcess)
    const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
    try {
      await pool.create("notes.eidos", "Notes", { contentFieldName: "正文" })
      expect(worker.requests[0]).toMatchObject({
        type: "create",
        filePath: path.join(root, "notes.eidos"),
        contentFieldName: "正文",
      })
    } finally {
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("releases idle helpers without interrupting a property write or losing its reply", async () => {
    vi.useFakeTimers()
    const pool = new RuntimePool("/space", "/worker.js")
    const summary = new FakeRuntimeUtilityProcess()
    const properties = new FakeRuntimeUtilityProcess()
    const replacement = new FakeRuntimeUtilityProcess()
    const stopSummary = vi.spyOn(summary, "kill")
    const stopProperties = vi.spyOn(properties, "kill")
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValueOnce(summary as unknown as UtilityProcess)
      .mockReturnValueOnce(properties as unknown as UtilityProcess)
      .mockReturnValueOnce(replacement as unknown as UtilityProcess)
    try {
      await pool.explorerSummary("/space/note.eidos")
      await pool.filemeta("note.md", "test")
      await vi.advanceTimersByTimeAsync(10_000)
      const send = vi
        .spyOn(properties, "postMessage")
        .mockImplementationOnce(() => {})
      const write = pool.filemeta("note.md", "test", { set: { rating: 4 } })
      await vi.advanceTimersByTimeAsync(20_000)
      expect(stopSummary).toHaveBeenCalledOnce()
      expect(stopProperties).not.toHaveBeenCalled()
      properties.emit("message", {
        requestId: send.mock.calls[0]![0].requestId,
        ok: true,
        result: { rating: 4 },
      })
      await expect(write).resolves.toEqual({ rating: 4 })
      await vi.advanceTimersByTimeAsync(15_000)
      expect(stopProperties).toHaveBeenCalledOnce()
      await pool.filemeta("note.md", "test")
      expect(replacement.requests[0]?.type).toBe("filemeta")
    } finally {
      vi.useRealTimers()
      await pool.destroy()
    }
  })

  it("reuses a private property worker and drains it with Space handles", async () => {
    const first = new FakeRuntimeUtilityProcess()
    const second = new FakeRuntimeUtilityProcess()
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValueOnce(first as unknown as UtilityProcess)
      .mockReturnValueOnce(second as unknown as UtilityProcess)
    const pool = new RuntimePool("/space", "/worker.js")
    await pool.filemeta("note.md", "space.eidos.meta")
    await pool.filemeta("other.md", "space.eidos.meta", {
      set: { rating: 4 },
    })
    expect(utilityProcess.fork).toHaveBeenCalledTimes(1)
    expect(pool.openRelativePaths()).toEqual([])
    expect(first.requests.map((request) => request.type)).toEqual([
      "filemeta",
      "filemeta",
    ])
    await pool.closeHandles()
    expect(first.requests.at(-1)?.type).toBe("close")
    await pool.filemeta("note.md", "space.eidos.meta")
    expect(utilityProcess.fork).toHaveBeenCalledTimes(2)
    await pool.destroy()
  })
  it("inspects tables privately without replacing resident editor runtimes", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-inspect-"))
    )
    await writeFile(path.join(root, "note.eidos"), "fixture")
    const editor = new FakeRuntimeUtilityProcess()
    class Inspector extends FakeRuntimeUtilityProcess {
      postMessage(request: RuntimeWorkerRequest): void {
        this.requests.push(request)
        queueMicrotask(() =>
          this.emit("message", {
            requestId: request.requestId,
            ok: true,
            result: ["Docs"],
          })
        )
      }
    }
    const inspector = new Inspector()
    vi.mocked(utilityProcess.fork)
      .mockReturnValueOnce(editor as unknown as UtilityProcess)
      .mockReturnValueOnce(inspector as unknown as UtilityProcess)
    const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
    try {
      await pool.open("note.eidos")
      const before = pool.residentRelativePaths()
      await expect(
        pool.inspectMergeTables(["note.eidos"], new AbortController().signal)
      ).resolves.toEqual(["Docs"])
      expect(pool.residentRelativePaths()).toEqual(before)
      expect(inspector.requests).toEqual([
        {
          type: "inspectMergeTables",
          requestId: 1,
          filePaths: [path.join(root, "note.eidos")],
        },
      ])
    } finally {
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("cancels a private table inspection and rejects unsafe paths before spawning", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-inspect-abort-"))
    )
    await writeFile(path.join(root, "note.eidos"), "fixture")
    const child = new FakeRuntimeUtilityProcess()
    const controller = new AbortController()
    const killed = vi.spyOn(child, "kill")
    vi.spyOn(child, "postMessage").mockImplementation(() =>
      controller.abort(new Error("cancel inspection"))
    )
    vi.mocked(utilityProcess.fork).mockReturnValue(
      child as unknown as UtilityProcess
    )
    const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
    try {
      await expect(
        pool.inspectMergeTables(["../escape.eidos"], controller.signal)
      ).rejects.toThrow()
      await expect(
        pool.inspectMergeTables(["note.eidos"], controller.signal)
      ).rejects.toThrow("cancel inspection")
      expect(killed).toHaveBeenCalledOnce()
      expect(pool.residentRelativePaths()).toEqual([])
    } finally {
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("invalidates a renamed file even when graceful close fails, after the child exits", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-invalid-close-"))
    )
    await writeFile(path.join(root, "note.eidos"), "fixture")
    class FailedClose extends DelayedExitRuntimeUtilityProcess {
      postMessage(request: RuntimeWorkerRequest): void {
        if (request.type !== "close") {
          super.postMessage(request)
          return
        }
        queueMicrotask(() =>
          this.emit("message", {
            requestId: request.requestId,
            ok: false,
            error: {
              name: "Error",
              message: "Close failed after external rename",
            },
          })
        )
      }
    }
    const child = new FailedClose()
    vi.mocked(utilityProcess.fork).mockReturnValue(
      child as unknown as UtilityProcess
    )
    const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
    try {
      const opened = await pool.open("note.eidos")
      await rename(
        path.join(root, "note.eidos"),
        path.join(root, "moved.eidos")
      )
      let settled = false
      const failedCall = pool
        .call(opened.sessionId, "getSnapshot", [])
        .catch((error: unknown) => {
          settled = true
          return error
        })
      await new Promise((resolve) => setTimeout(resolve, 20))
      const settledBeforeExit = settled
      child.exit()
      const error = await failedCall
      expect(settledBeforeExit).toBe(false)
      expect(error).toMatchObject({ issue: { reason: "missing" } })
      expect(pool.openRelativePaths()).toEqual([])
    } finally {
      child.exit()
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })
  it("waits for an invalidated runtime to exit before reopening a restored path", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-restored-open-"))
    )
    const original = path.join(root, "note.eidos")
    const moved = path.join(root, "moved.eidos")
    await writeFile(original, "fixture")
    const previous = new DelayedExitRuntimeUtilityProcess()
    const replacement = new FakeRuntimeUtilityProcess()
    const killed = vi.spyOn(previous, "kill")
    vi.mocked(utilityProcess.fork)
      .mockReset()
      .mockReturnValueOnce(previous as unknown as UtilityProcess)
      .mockReturnValueOnce(replacement as unknown as UtilityProcess)
    const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
    let invalidation: Promise<unknown> | undefined
    try {
      const opened = await pool.open("note.eidos")
      await rename(original, moved)
      invalidation = pool.reconcilePaths()
      await vi.waitFor(() => expect(killed).toHaveBeenCalledOnce())
      await rename(moved, original)
      const retry = pool.open("note.eidos").then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null, error })
      )
      // Give filesystem checks time to reach the still-closing runtime.
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(utilityProcess.fork).toHaveBeenCalledOnce()
      previous.exit()
      await invalidation
      const result = await retry
      expect(result.error).toBeNull()
      expect(result.value?.relativePath).toBe("note.eidos")
      expect(result.value?.sessionId).not.toBe(opened.sessionId)
      expect(utilityProcess.fork).toHaveBeenCalledTimes(2)
      await expect(
        pool.call(opened.sessionId, "getSnapshot", [])
      ).rejects.toThrow("Unknown or closed")
    } finally {
      previous.exit()
      await invalidation
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("validates a batch privately without initializing editor runtimes", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "eidos-lite-pool-validate-"))
    )
    const filePath = path.join(root, "records.eidos")
    await writeFile(filePath, "fixture")
    await writeFile(path.join(root, "other.eidos"), "fixture")
    const child = new FakeRuntimeUtilityProcess()
    vi.mocked(utilityProcess.fork).mockReturnValue(
      child as unknown as UtilityProcess
    )

    try {
      const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
      await pool.validatePaths(["records.eidos", "other.eidos"])

      expect(child.requests[0]).toMatchObject({
        type: "inspectMergeTables",
        filePaths: [filePath, path.join(root, "other.eidos")],
      })
      expect(child.requests).toHaveLength(1)
      expect(pool.openRelativePaths()).toEqual([])
      await pool.validatePaths([])
      expect(child.requests).toHaveLength(1)
      await pool.destroy()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it("keeps the resident set deliberately small", () => {
    expect(DEFAULT_MAX_RESIDENT_RUNTIMES).toBe(3)
  })

  it("registers a call before another session can evict its Runtime", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "eidos-lite-pool-call-"))
    )
    await Promise.all([
      writeFile(path.join(root, "first.eidos"), "fixture"),
      writeFile(path.join(root, "second.eidos"), "fixture"),
    ])
    vi.mocked(utilityProcess.fork).mockImplementation(
      () => new FakeRuntimeUtilityProcess() as unknown as UtilityProcess
    )

    try {
      const pool = new RuntimePool(root, "/tmp/runtime-worker.js", 1)
      const first = await pool.open("first.eidos")
      const second = await pool.open("second.eidos")

      const call = pool.call(first.sessionId, "getSnapshot", [])
      const reopen = pool.open("second.eidos")

      await expect(call).resolves.toBeUndefined()
      await expect(reopen).resolves.toMatchObject({
        sessionId: second.sessionId,
      })
      await pool.destroy()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it("does not finish closing a session until its utility process exits", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "eidos-lite-pool-close-"))
    )
    await writeFile(path.join(root, "records.eidos"), "fixture")
    const child = new DelayedExitRuntimeUtilityProcess()
    vi.mocked(utilityProcess.fork).mockReturnValue(
      child as unknown as UtilityProcess
    )

    try {
      const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
      const session = await pool.open("records.eidos")
      let closed = false
      const closing = pool.closeSession(session.sessionId).then(() => {
        closed = true
      })

      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      expect(closed).toBe(false)
      let secondClosed = false
      const secondClosing = pool.closeSession(session.sessionId).then(() => {
        secondClosed = true
      })
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      expect(secondClosed).toBe(false)

      child.exit()
      await Promise.all([closing, secondClosing])
      expect(closed).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it("evicts the least recently used resident and ignores closed metadata", () => {
    expect(
      selectLruRuntimeToEvict([
        {
          sessionId: "newest",
          resident: true,
          pendingRequests: 0,
          lastAccess: 30,
        },
        {
          sessionId: "closed",
          resident: false,
          pendingRequests: 0,
          lastAccess: 1,
        },
        {
          sessionId: "oldest",
          resident: true,
          pendingRequests: 0,
          lastAccess: 10,
        },
        {
          sessionId: "middle",
          resident: true,
          pendingRequests: 0,
          lastAccess: 20,
        },
      ])
    ).toBe("oldest")
  })

  it("never evicts the session currently being opened", () => {
    expect(
      selectLruRuntimeToEvict(
        [
          {
            sessionId: "opening",
            resident: true,
            pendingRequests: 0,
            lastAccess: 1,
          },
          {
            sessionId: "other",
            resident: true,
            pendingRequests: 0,
            lastAccess: 2,
          },
        ],
        "opening"
      )
    ).toBe("other")
  })

  it("never evicts a runtime with an in-flight request", () => {
    expect(
      selectLruRuntimeToEvict([
        {
          sessionId: "busy-oldest",
          resident: true,
          pendingRequests: 1,
          lastAccess: 1,
        },
        {
          sessionId: "idle-newest",
          resident: true,
          pendingRequests: 0,
          lastAccess: 2,
        },
      ])
    ).toBe("idle-newest")
  })

  it("waits instead of evicting when every resident is busy", () => {
    expect(
      selectLruRuntimeToEvict([
        {
          sessionId: "busy",
          resident: true,
          pendingRequests: 2,
          lastAccess: 1,
        },
      ])
    ).toBeNull()
  })

  it("drains only requests owned by the child being closed", () => {
    const closingChild = { id: "closing" }
    const replacementChild = { id: "replacement" }

    expect(
      hasPendingRuntimeRequestsForChild(
        [{ child: closingChild }, { child: replacementChild }],
        closingChild
      )
    ).toBe(true)
    expect(
      hasPendingRuntimeRequestsForChild(
        [{ child: replacementChild }],
        closingChild
      )
    ).toBe(false)
  })

  it("ignores a delayed exit from a replaced utility process", () => {
    const previousChild = { id: "previous" }
    const replacementChild = { id: "replacement" }

    expect(isCurrentRuntimeChild(replacementChild, previousChild)).toBe(false)
    expect(isCurrentRuntimeChild(replacementChild, replacementChild)).toBe(true)
  })

  it("closes sessions for matching paths with normalized slashes and prefixes", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-close-path-"))
    )
    const filePath = path.join(root, "folder", "data.eidos")
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, "fixture")
    const child = new FakeRuntimeUtilityProcess()
    vi.mocked(utilityProcess.fork).mockReturnValue(
      child as unknown as UtilityProcess
    )
    const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
    try {
      const opened = await pool.open("folder/data.eidos")
      expect(pool.openRelativePaths()).toEqual(["folder/data.eidos"])

      const closed = await pool.closeSessionsForPath("folder\\")
      expect(closed).toEqual([opened.sessionId])
      expect(pool.openRelativePaths()).toEqual([])
    } finally {
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })

  it("suspends handles with closeHandles and reopens them with reopenHandles", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-pool-suspend-"))
    )
    const filePath = path.join(root, "file.eidos")
    await writeFile(filePath, "fixture")
    const child1 = new FakeRuntimeUtilityProcess()
    const child2 = new FakeRuntimeUtilityProcess()
    vi.mocked(utilityProcess.fork)
      .mockReturnValueOnce(child1 as unknown as UtilityProcess)
      .mockReturnValueOnce(child2 as unknown as UtilityProcess)
    const pool = new RuntimePool(root, "/tmp/runtime-worker.js")
    try {
      const opened = await pool.open("file.eidos")
      expect(pool.residentRelativePaths()).toEqual(["file.eidos"])

      await pool.closeHandles()
      expect(pool.residentRelativePaths()).toEqual([])
      expect(pool.openRelativePaths()).toEqual(["file.eidos"])

      await pool.reopenHandles()
      expect(pool.residentRelativePaths()).toEqual(["file.eidos"])

      await pool.closeSession(opened.sessionId)
      await expect(
        pool.call(opened.sessionId, "getSnapshot", [])
      ).rejects.toThrow("Unknown or closed Eidos File session")
    } finally {
      await pool.destroy()
      await rm(root, { recursive: true, force: true })
    }
  })
})
