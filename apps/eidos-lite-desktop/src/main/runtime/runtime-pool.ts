import { randomUUID } from "node:crypto"
import { readTraceKey, runtimeReadTrace } from "../../runtime/read-trace"
import type { FileMetaValues, FileMetaPatch } from "@eidos.space/plugin-sdk"
import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { utilityProcess, type UtilityProcess } from "electron"

import type {
  EidosFileIssue,
  EidosSyncMergeTablePreview,
  EidosSyncMergeSchemaPlan,
  EidosSyncMergeSchemaChoice,
  FileMetadataSchema,
  OpenEidosFileResult,
  RuntimeCalls,
  RuntimeMethod,
  RuntimeSystemMetadataMergeOptions,
  RuntimeSystemMetadataMergeResult,
  RuntimeWorkerOpenResult,
  RuntimeWorkerRequest,
  RuntimeWorkerResponse,
} from "../../shared/contracts"
import { RUNTIME_MUTATION_METHODS } from "../../shared/contracts"
import { resolveSpacePath } from "../space/space-paths"
import type { ExplorerEidosSummary } from "../../shared/explorer-summary"
import {
  classifyEidosFileIssue,
  createEidosFileIssue,
  EidosFileRuntimeError,
} from "./eidos-file-issue"

interface PendingRequest {
  child: UtilityProcess
  settleOnCleanExit: boolean
  resolve(value: unknown): void
  reject(error: Error): void
}

interface RuntimeEntry {
  sessionId: string
  relativePath: string
  filePath: string
  canonicalPath: string
  fileIdentity: { device: number; inode: number } | null
  child: UtilityProcess | null
  pending: Map<number, PendingRequest>
  idleTimer?: ReturnType<typeof setTimeout>
  nextRequestId: number
  crashed: boolean
  readOnly?: boolean
  closed?: boolean
  lastAccess: number
}

export const DEFAULT_MAX_RESIDENT_RUNTIMES = 3
const AUXILIARY_WORKER_IDLE_MS = 15_000

export function isCurrentRuntimeChild<T>(
  currentChild: T | null,
  exitingChild: T
): boolean {
  return currentChild === exitingChild
}

export function hasPendingRuntimeRequestsForChild<T>(
  pending: Iterable<{ child: T }>,
  child: T
): boolean {
  for (const request of pending) {
    if (request.child === child) return true
  }
  return false
}

export function defaultRuntimeWorkerPath(): string {
  const workerUrl = new URL("./runtime-worker.js", import.meta.url)
  if (workerUrl.protocol === "file:") return fileURLToPath(workerUrl)
  if (process.env.VITEST) {
    // Vitest may execute Electron main modules from an in-memory data URL. Tests
    // that exercise the pool inject their own worker; SpaceSession unit tests only
    // need a stable placeholder while runtime opening is mocked.
    return path.resolve(
      process.cwd(),
      "apps/eidos-lite-desktop/src/main/runtime/runtime-worker.js"
    )
  }
  throw new Error("Eidos File runtime worker must be loaded from a file URL")
}

export interface RuntimeResidencyCandidate {
  sessionId: string
  resident: boolean
  pendingRequests: number
  lastAccess: number
}

export function selectLruRuntimeToEvict(
  candidates: readonly RuntimeResidencyCandidate[],
  excludedSessionId?: string
): string | null {
  return (
    candidates
      .filter(
        (candidate) =>
          candidate.resident &&
          candidate.pendingRequests === 0 &&
          candidate.sessionId !== excludedSessionId
      )
      .sort((left, right) =>
        left.lastAccess === right.lastAccess
          ? left.sessionId.localeCompare(right.sessionId)
          : left.lastAccess - right.lastAccess
      )[0]?.sessionId ?? null
  )
}

function isWorkerResponse(value: unknown): value is RuntimeWorkerResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "requestId" in value &&
    typeof value.requestId === "number" &&
    "ok" in value &&
    typeof value.ok === "boolean"
  )
}

export class RuntimePool {
  private readonly entriesBySession = new Map<string, RuntimeEntry>()
  private readonly closingEntries = new WeakMap<RuntimeEntry, Promise<void>>()
  private readonly sessionByCanonicalPath = new Map<string, string>()
  private readonly suspendedSessionIds = new Set<string>()
  private readonly pendingInvalidations: EidosFileIssue[] = []
  private accessSequence = 0
  private residencyTail: Promise<void> = Promise.resolve()
  private readonly pendingChangeWaiters = new Set<() => void>()
  private propertyEntry: RuntimeEntry | null = null
  private summaryEntry: RuntimeEntry | null = null

  constructor(
    private readonly spaceRoot: string,
    private readonly workerPath = defaultRuntimeWorkerPath(),
    private readonly maxResidentRuntimes = DEFAULT_MAX_RESIDENT_RUNTIMES,
    readonly readOnly = false
  ) {
    if (!Number.isInteger(maxResidentRuntimes) || maxResidentRuntimes < 1) {
      throw new Error("Runtime LRU capacity must be a positive integer")
    }
  }

  private warmChild: UtilityProcess | null = null
  private warmTimer?: NodeJS.Timeout

  warmForFirstOpen(): void {
    if (
      process.env.EIDOS_LITE_RUNTIME_BACKEND !== "rust" ||
      this.warmChild ||
      this.entriesBySession.size
    )
      return
    try {
      const child = utilityProcess.fork(
        this.workerPath,
        ["--warm-file-runtime"],
        {
          serviceName: "Eidos File Runtime",
          stdio: "pipe",
        }
      )
      this.warmChild = child
      child.once("exit", () => {
        if (this.warmChild === child) this.takeWarmChild()
      })
      this.warmTimer = setTimeout(() => this.takeWarmChild()?.kill(), 30_000)
      this.warmTimer.unref()
    } catch (error) {
      console.warn("Could not warm the file runtime", error)
    }
  }

  private takeWarmChild(): UtilityProcess | null {
    clearTimeout(this.warmTimer)
    const child = this.warmChild
    this.warmChild = null
    return child
  }

  async open(relativePath: string): Promise<OpenEidosFileResult> {
    const invalidations = await this.reconcilePaths()
    this.pendingInvalidations.push(
      ...invalidations.filter((issue) => issue.relativePath !== relativePath)
    )
    const filePath = resolveSpacePath(this.spaceRoot, relativePath)
    if (path.extname(filePath).toLowerCase() !== ".eidos") {
      throw new Error("Only .eidos files use the Eidos File runtime")
    }
    const canonicalPath = await fs.realpath(filePath)
    const fileStats = await fs.stat(canonicalPath)
    const relativeToSpace = path.relative(this.spaceRoot, canonicalPath)
    if (
      relativeToSpace === ".." ||
      relativeToSpace.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativeToSpace)
    ) {
      throw new Error("Eidos File symlink escapes the Space")
    }
    if (fileStats.isFile() && fileStats.size === 0) {
      throw new EidosFileRuntimeError(
        createEidosFileIssue(relativePath, "empty")
      )
    }
    const existingSession = this.sessionByCanonicalPath.get(canonicalPath)
    if (existingSession) {
      if (this.entriesBySession.get(existingSession)?.closed) {
        // A watcher can still be draining the old worker after this path has
        // been restored. Wait for its exit, then validate the path again and
        // allocate a fresh session rather than reusing the closing handle.
        await this.invalidateSession(existingSession)
        return this.open(relativePath)
      }
      const entry = this.requireEntry(existingSession)
      this.touch(entry)
      const reopenedSnapshot = await this.ensureResident(entry)
      return {
        sessionId: entry.sessionId,
        relativePath: entry.relativePath,
        snapshot:
          reopenedSnapshot ??
          (await this.call(entry.sessionId, "getSnapshot", [])),
        readOnly: entry.readOnly !== false,
      }
    }

    const entry: RuntimeEntry = {
      sessionId: randomUUID(),
      relativePath,
      filePath,
      canonicalPath,
      fileIdentity: { device: fileStats.dev, inode: fileStats.ino },
      child: null,
      pending: new Map(),
      nextRequestId: 1,
      crashed: false,
      lastAccess: ++this.accessSequence,
    }
    this.entriesBySession.set(entry.sessionId, entry)
    this.sessionByCanonicalPath.set(canonicalPath, entry.sessionId)
    try {
      const snapshot = await this.ensureResident(entry)
      if (!snapshot) throw new Error("Eidos File runtime did not open")
      return {
        sessionId: entry.sessionId,
        relativePath,
        snapshot,
        readOnly: entry.readOnly !== false,
      }
    } catch (error) {
      this.entriesBySession.delete(entry.sessionId)
      this.sessionByCanonicalPath.delete(canonicalPath)
      throw error
    }
  }

  async create(
    relativePath: string,
    title: string,
    options?: {
      template?: "blank" | "files-index"
      metadataSchema?: FileMetadataSchema
      contentFieldName?: string
    }
  ): Promise<OpenEidosFileResult> {
    if (this.readOnly) throw new Error("Space is read-only")
    const filePath = resolveSpacePath(this.spaceRoot, relativePath)
    if (path.extname(filePath).toLowerCase() !== ".eidos") {
      throw new Error("New Eidos Files must use the .eidos extension")
    }
    try {
      await fs.lstat(filePath)
      throw new Error("A file or folder already exists at this path")
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "ENOENT"
      ) {
        throw error
      }
    }
    const entry: RuntimeEntry = {
      sessionId: randomUUID(),
      relativePath,
      filePath,
      canonicalPath: filePath,
      fileIdentity: null,
      child: null,
      pending: new Map(),
      nextRequestId: 1,
      crashed: false,
      lastAccess: ++this.accessSequence,
    }
    this.entriesBySession.set(entry.sessionId, entry)
    try {
      const snapshot = await this.ensureResident(
        entry,
        title,
        options?.template,
        options?.metadataSchema,
        options?.contentFieldName
      )
      if (!snapshot) throw new Error("Eidos File runtime did not create")
      entry.canonicalPath = await fs.realpath(filePath)
      const fileStats = await fs.stat(entry.canonicalPath)
      entry.fileIdentity = { device: fileStats.dev, inode: fileStats.ino }
      this.sessionByCanonicalPath.set(entry.canonicalPath, entry.sessionId)
      return {
        sessionId: entry.sessionId,
        relativePath,
        snapshot,
        readOnly: entry.readOnly !== false,
      }
    } catch (error) {
      await this.closeEntry(entry).catch(() => undefined)
      this.entriesBySession.delete(entry.sessionId)
      await fs.rm(filePath, { force: true }).catch(() => undefined)
      throw error
    }
  }

  async call<M extends RuntimeMethod>(
    sessionId: string,
    method: M,
    args: RuntimeCalls[M]["args"],
    consumer?: { calendarQueryVersion?: 2; calendarWindowVersion?: 1 }
  ): Promise<RuntimeCalls[M]["result"]> {
    const mutation = (RUNTIME_MUTATION_METHODS as readonly string[]).includes(
      method
    )
    if (mutation && this.readOnly) throw new Error("Space is read-only")
    const entry = this.requireEntry(sessionId)
    if (entry.closed || this.closingEntries.has(entry)) {
      throw new Error("Unknown or closed Eidos File session")
    }
    await runtimeReadTrace.span(
      "main-file-check",
      {
        sessionKey: runtimeReadTrace.enabled
          ? readTraceKey(sessionId)
          : undefined,
      },
      () => this.requireCurrentEntryPath(entry)
    )
    this.touch(entry)
    let call: Promise<RuntimeCalls[M]["result"]> | null = null
    runtimeReadTrace.point("main-residency-wait", { method })
    await this.withResidencyLock(async () => {
      await this.ensureResidentLocked(entry)
      if (mutation) this.assertEntryWritable(entry)
      runtimeReadTrace.point("main-residency-ready", { method })
      call = this.request(entry, {
        type: "call",
        requestId: entry.nextRequestId++,
        method,
        args,
        ...consumer,
      }) as Promise<RuntimeCalls[M]["result"]>
    })
    if (!call) throw new Error("Eidos File runtime call did not start")
    return call
  }

  async closeSession(sessionId: string): Promise<void> {
    const entry = this.entriesBySession.get(sessionId)
    if (!entry) return
    entry.closed = true
    try {
      await this.closeEntry(entry)
    } finally {
      this.entriesBySession.delete(sessionId)
      if (this.sessionByCanonicalPath.get(entry.canonicalPath) === sessionId) {
        this.sessionByCanonicalPath.delete(entry.canonicalPath)
      }
      this.suspendedSessionIds.delete(sessionId)
    }
  }

  private async invalidateSession(sessionId: string): Promise<void> {
    try {
      await this.closeSession(sessionId)
    } catch (error) {
      // The child has exited and metadata is removed even when SQLite cannot
      // close gracefully after a rename. Keep the actionable path diagnosis.
      console.warn(
        "Could not gracefully close an invalidated Eidos File runtime",
        error
      )
    }
  }

  async closeHandles(): Promise<void> {
    this.takeWarmChild()?.kill()
    this.suspendedSessionIds.clear()
    for (const entry of this.entriesBySession.values()) {
      if (entry.child) this.suspendedSessionIds.add(entry.sessionId)
    }
    await Promise.all(
      [
        ...this.entriesBySession.values(),
        ...(this.propertyEntry ? [this.propertyEntry] : []),
        ...(this.summaryEntry ? [this.summaryEntry] : []),
      ].map((entry) => this.closeEntry(entry))
    )
  }

  async explorerSummary(filePath: string): Promise<ExplorerEidosSummary> {
    const entry = (this.summaryEntry ??= {
      sessionId: randomUUID(),
      relativePath: "",
      filePath: "Explorer summaries",
      canonicalPath: "",
      fileIdentity: null,
      child: null,
      pending: new Map(),
      nextRequestId: 1,
      crashed: false,
      lastAccess: 0,
    })
    if (!entry.child) this.spawnChild(entry)
    const child = entry.child!
    // Bound slow inspection without interrupting editor runtimes or property writes.
    const timer = setTimeout(() => child.kill(), 2500)
    try {
      return (await this.request(entry, {
        type: "explorerSummary",
        requestId: entry.nextRequestId++,
        filePath,
      })) as ExplorerEidosSummary
    } finally {
      clearTimeout(timer)
    }
  }

  /** Paths are resolved and authorized by SpaceSession, never by the renderer. */
  async copyFileSnapshot(
    sourcePath: string,
    destinationPath: string,
    signal?: AbortSignal
  ): Promise<void> {
    signal?.throwIfAborted()
    const entry: RuntimeEntry = {
      sessionId: randomUUID(),
      relativePath: "",
      filePath: sourcePath,
      canonicalPath: sourcePath,
      fileIdentity: null,
      child: null,
      pending: new Map(),
      nextRequestId: 1,
      crashed: false,
      lastAccess: 0,
    }
    this.spawnChild(entry)
    const abort = () => entry.child?.kill()
    signal?.addEventListener("abort", abort, { once: true })
    try {
      signal?.throwIfAborted()
      await this.request(entry, {
        type: "copySnapshot",
        requestId: 1,
        sourcePath,
        destinationPath,
      })
    } finally {
      signal?.removeEventListener("abort", abort)
      entry.child?.kill()
    }
  }

  async filemeta(
    relativePath: string,
    namespace: string,
    patch?: FileMetaPatch
  ): Promise<FileMetaValues> {
    if (this.readOnly && patch !== undefined)
      throw new Error("Space is read-only")
    const entry = this.propertyWorker()
    return (await this.request(entry, {
      type: "filemeta",
      requestId: entry.nextRequestId++,
      root: this.spaceRoot,
      relativePath,
      namespace,
      patch,
    })) as FileMetaValues
  }

  async scanFilesCatalog(paths?: string[]): Promise<void> {
    const entry = this.propertyWorker()
    await this.request(entry, {
      type: "scanFilesCatalog",
      requestId: entry.nextRequestId++,
      root: this.spaceRoot,
      paths,
    })
  }

  private propertyWorker() {
    const entry = (this.propertyEntry ??= {
      sessionId: randomUUID(),
      relativePath: "",
      filePath: "File properties",
      canonicalPath: "",
      fileIdentity: null,
      child: null,
      pending: new Map(),
      nextRequestId: 1,
      crashed: false,
      lastAccess: 0,
    })
    if (!entry.child) this.spawnChild(entry)
    return entry
  }

  async reopenHandles(): Promise<void> {
    const suspended = new Set(this.suspendedSessionIds)
    this.suspendedSessionIds.clear()
    for (const entry of [...this.entriesBySession.values()]) {
      if (await this.refreshEntryIdentity(entry)) continue
      this.pendingInvalidations.push(
        (await this.entryIssue(entry)) ??
          createEidosFileIssue(entry.relativePath, "replaced", entry.sessionId)
      )
      await this.closeSession(entry.sessionId)
    }
    const entries = [...suspended]
      .map((sessionId) => this.entriesBySession.get(sessionId))
      .filter((entry): entry is RuntimeEntry => entry !== undefined)
      .sort((left, right) => left.lastAccess - right.lastAccess)
    for (const entry of entries) await this.ensureResident(entry)
  }

  async validateOpenFiles(): Promise<void> {
    await this.validatePaths(this.openRelativePaths())
  }

  async inspectMergeTables(
    relativePaths: readonly string[],
    signal: AbortSignal
  ): Promise<string[]> {
    return this.inspectMergeFiles(relativePaths, signal, false) as Promise<
      string[]
    >
  }

  async inspectMergeTableColumns(
    relativePath: string,
    signal: AbortSignal
  ): Promise<Record<string, string[]>> {
    return this.inspectMergeFiles([relativePath], signal, true) as Promise<
      Record<string, string[]>
    >
  }

  private async inspectMergeFiles(
    relativePaths: readonly string[],
    signal: AbortSignal,
    includeColumns = false
  ): Promise<string[] | Record<string, string[]>> {
    if (includeColumns && relativePaths.length !== 1)
      throw new Error("Column inspection requires exactly one file")
    signal.throwIfAborted()
    const filePaths: string[] = []
    for (const relativePath of relativePaths) {
      signal.throwIfAborted()
      const canonical = await fs.realpath(
        resolveSpacePath(this.spaceRoot, relativePath)
      )
      const relative = path.relative(this.spaceRoot, canonical)
      if (
        relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
      ) {
        throw new Error("Eidos File symlink escapes the Space")
      }
      if (path.extname(relativePath).toLowerCase() !== ".eidos")
        throw new Error("Only .eidos files use the Eidos File runtime")
      filePaths.push(canonical)
    }
    signal.throwIfAborted()
    if (filePaths.length === 0) return []
    const child = utilityProcess.fork(this.workerPath, [], {
      serviceName: "Eidos File · Merge table inspection",
      stdio: "pipe",
    })
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (action: () => void) => {
        if (settled) return
        settled = true
        signal.removeEventListener("abort", abort)
        action()
        child.kill()
      }
      const abort = () => finish(() => reject(signal.reason))
      signal.addEventListener("abort", abort, { once: true })
      child.on("message", (message) => {
        if (!isWorkerResponse(message) || message.requestId !== 1) return
        if (!message.ok) {
          const error = new Error(message.error.message)
          error.name = message.error.name
          if (message.error.code)
            Object.assign(error, { code: message.error.code })
          finish(() => reject(error))
        } else if (
          !includeColumns &&
          Array.isArray(message.result) &&
          message.result.every((name) => typeof name === "string")
        ) {
          finish(() => resolve(message.result as string[]))
        } else if (
          includeColumns &&
          message.result &&
          typeof message.result === "object" &&
          !Array.isArray(message.result) &&
          Object.values(message.result).every(
            (columns) =>
              Array.isArray(columns) &&
              columns.every((name) => typeof name === "string")
          )
        ) {
          finish(() => resolve(message.result as Record<string, string[]>))
        } else
          finish(() =>
            reject(new Error("Invalid merge table inspection response"))
          )
      })
      child.once("exit", (code) =>
        finish(() =>
          reject(
            new Error(`Merge table inspection worker exited with code ${code}`)
          )
        )
      )
      if (signal.aborted) {
        abort()
        return
      }
      child.postMessage({
        type: "inspectMergeTables",
        requestId: 1,
        filePaths,
        ...(includeColumns ? { includeColumns: true } : {}),
      } satisfies RuntimeWorkerRequest)
    })
  }

  async validatePaths(relativePaths: readonly string[]): Promise<void> {
    // Table inspection already performs the canonical structural validation in
    // a private read-only worker. Reuse it for the whole batch; validation does
    // not need an editor snapshot, row pages, or a process for every file.
    await this.inspectMergeTables(relativePaths, new AbortController().signal)
  }

  async mergeSystemMetadata(
    options: RuntimeSystemMetadataMergeOptions
  ): Promise<RuntimeSystemMetadataMergeResult> {
    const child = utilityProcess.fork(this.workerPath, [], {
      serviceName: "Eidos File · System metadata merge",
      stdio: "pipe",
    })
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (operation: () => void) => {
        if (settled) return
        settled = true
        operation()
        child.kill()
      }
      child.on("message", (message) => {
        if (!isWorkerResponse(message) || message.requestId !== 1) return
        if (message.ok) {
          finish(() =>
            resolve(message.result as RuntimeSystemMetadataMergeResult)
          )
          return
        }
        const error = new Error(message.error.message)
        error.name = message.error.name
        if (message.error.stack) error.stack = message.error.stack
        if (message.error.code)
          Object.assign(error, { code: message.error.code })
        finish(() => reject(error))
      })
      child.once("exit", (code) => {
        if (settled) return
        settled = true
        reject(
          new Error(
            `Eidos system metadata merge worker exited with code ${code}`
          )
        )
      })
      child.postMessage({
        type: "mergeSystemMetadata",
        requestId: 1,
        ...options,
      } satisfies RuntimeWorkerRequest)
    })
  }

  async mergeSchema(
    options: RuntimeSystemMetadataMergeOptions,
    choices: EidosSyncMergeSchemaChoice[] | null,
    signal: AbortSignal
  ): Promise<EidosSyncMergeSchemaPlan | RuntimeSystemMetadataMergeResult> {
    signal.throwIfAborted()
    const child = utilityProcess.fork(this.workerPath, [], {
      serviceName: "Eidos File · Schema merge",
      stdio: "pipe",
    })
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (operation: () => void) => {
        if (settled) return
        settled = true
        signal.removeEventListener("abort", abort)
        operation()
        child.kill()
      }
      const abort = () => finish(() => reject(signal.reason))
      signal.addEventListener("abort", abort, { once: true })
      child.on("message", (message) => {
        if (!isWorkerResponse(message) || message.requestId !== 1) return
        if (message.ok)
          finish(() =>
            resolve(
              message.result as
                | EidosSyncMergeSchemaPlan
                | RuntimeSystemMetadataMergeResult
            )
          )
        else finish(() => reject(new Error(message.error.message)))
      })
      child.once("exit", (code) =>
        finish(() =>
          reject(new Error(`Schema merge worker exited with code ${code}`))
        )
      )
      if (signal.aborted) {
        abort()
        return
      }
      child.postMessage({
        type: "mergeSchema",
        requestId: 1,
        options,
        choices,
      } satisfies RuntimeWorkerRequest)
    })
  }

  async readMergeTablePreview(
    filePath: string,
    tables: string[],
    signal: AbortSignal
  ): Promise<EidosSyncMergeTablePreview[]> {
    signal.throwIfAborted()
    const child = utilityProcess.fork(this.workerPath, [], {
      serviceName: "Eidos File · Merge preview",
      stdio: "pipe",
    })
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (operation: () => void) => {
        if (settled) return
        settled = true
        signal.removeEventListener("abort", abort)
        operation()
        child.kill()
      }
      const abort = () => finish(() => reject(signal.reason))
      signal.addEventListener("abort", abort, { once: true })
      child.on("message", (message) => {
        if (!isWorkerResponse(message) || message.requestId !== 1) return
        if (message.ok)
          finish(() => resolve(message.result as EidosSyncMergeTablePreview[]))
        else finish(() => reject(new Error(message.error.message)))
      })
      child.once("exit", (code) =>
        finish(() =>
          reject(new Error(`Merge preview worker exited with code ${code}`))
        )
      )
      if (signal.aborted) {
        abort()
        return
      }
      child.postMessage({
        type: "mergeTablePreview",
        requestId: 1,
        filePath,
        tables,
      } satisfies RuntimeWorkerRequest)
    })
  }

  async destroy(): Promise<void> {
    await this.closeHandles()
    this.entriesBySession.clear()
    this.sessionByCanonicalPath.clear()
    this.suspendedSessionIds.clear()
    this.pendingInvalidations.length = 0
  }

  openRelativePaths(): string[] {
    return [...this.entriesBySession.values()].map(
      (entry) => entry.relativePath
    )
  }

  residentRelativePaths(): string[] {
    return [...this.entriesBySession.values()]
      .filter((entry) => entry.child !== null)
      .sort((left, right) => right.lastAccess - left.lastAccess)
      .map((entry) => entry.relativePath)
  }

  relativePathForSession(sessionId: string): string {
    return this.requireEntry(sessionId).relativePath
  }

  async writableRelativePathForSession(sessionId: string): Promise<string> {
    if (this.readOnly) throw new Error("Space is read-only")
    const entry = this.requireEntry(sessionId)
    await this.requireCurrentEntryPath(entry)
    return this.withResidencyLock(async () => {
      await this.ensureResidentLocked(entry)
      this.assertEntryWritable(entry)
      await this.request(entry, {
        type: "assertAssetWritable",
        requestId: entry.nextRequestId++,
      })
      return entry.relativePath
    })
  }

  private async requireCurrentEntryPath(entry: RuntimeEntry): Promise<void> {
    const issue = await this.entryIssue(entry)
    if (!issue) return
    await this.invalidateSession(entry.sessionId)
    throw new EidosFileRuntimeError(issue)
  }

  private assertEntryWritable(entry: RuntimeEntry): void {
    if (entry.readOnly !== false) throw new Error("Eidos File is read-only")
  }

  async verifyCrashRecoveryForTesting(sessionId: string): Promise<boolean> {
    if (!process.env.EIDOS_LITE_SMOKE_RESULT) {
      throw new Error("Runtime crash recovery probe is available only to smoke")
    }
    const before = await this.call(sessionId, "getSnapshot", [])
    const entry = this.requireEntry(sessionId)
    const child = entry.child
    if (!child) throw new Error("Eidos File runtime is not resident")
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve())
    })
    child.kill()
    await exited
    const after = await this.call(sessionId, "getSnapshot", [])
    return (
      before.metadata.fileId === after.metadata.fileId &&
      before.metadata.revision === after.metadata.revision &&
      before.tables.length === after.tables.length &&
      before.tables.every((table, index) => {
        const reopened = after.tables[index]
        return (
          reopened?.table.id === table.table.id &&
          reopened.rowCount === table.rowCount
        )
      })
    )
  }

  async closeSessionsForPath(relativePath: string): Promise<string[]> {
    const normalized = relativePath.split("\\").join("/").replace(/\/+$/, "")
    const lowerNormalized = normalized.toLowerCase()
    let targetCanonical: string | null = null
    try {
      const targetAbsolute = resolveSpacePath(this.spaceRoot, relativePath)
      targetCanonical = await fs.realpath(targetAbsolute)
    } catch {
      // Target path missing on disk; fall back to relative matching.
    }

    const entries = [...this.entriesBySession.values()].filter((entry) => {
      const entryRel = entry.relativePath
        .split("\\")
        .join("/")
        .replace(/\/+$/, "")
      const lowerEntryRel = entryRel.toLowerCase()
      if (
        entryRel === normalized ||
        entryRel.startsWith(`${normalized}/`) ||
        lowerEntryRel === lowerNormalized ||
        lowerEntryRel.startsWith(`${lowerNormalized}/`)
      ) {
        return true
      }
      if (targetCanonical) {
        const lowerTarget = targetCanonical.toLowerCase()
        const lowerFile = path.resolve(entry.filePath).toLowerCase()
        const lowerCanonical = path.resolve(entry.canonicalPath).toLowerCase()
        if (
          lowerFile === lowerTarget ||
          lowerFile.startsWith(`${lowerTarget}${path.sep}`) ||
          lowerFile.startsWith(`${lowerTarget}/`) ||
          lowerCanonical === lowerTarget ||
          lowerCanonical.startsWith(`${lowerTarget}${path.sep}`) ||
          lowerCanonical.startsWith(`${lowerTarget}/`)
        ) {
          return true
        }
      }
      return false
    })
    for (const entry of entries) {
      await this.closeSession(entry.sessionId).catch(() => undefined)
    }
    return entries.map((entry) => entry.sessionId)
  }

  async reconcilePaths(
    canInvalidate: () => boolean = () => true
  ): Promise<EidosFileIssue[]> {
    if (!canInvalidate()) return []
    const invalidated = this.pendingInvalidations.splice(0)
    for (const entry of [...this.entriesBySession.values()]) {
      const issue = await this.entryIssue(entry)
      if (!issue) continue
      if (!canInvalidate()) return invalidated
      invalidated.push(issue)
      await this.invalidateSession(entry.sessionId)
    }
    return invalidated
  }

  async inspectPath(relativePath: string): Promise<EidosFileIssue | null> {
    const filePath = resolveSpacePath(this.spaceRoot, relativePath)
    try {
      const linkStats = await fs.lstat(filePath)
      if (linkStats.isSymbolicLink()) {
        return createEidosFileIssue(relativePath, "unsafe-link")
      }
      if (!linkStats.isFile()) {
        return createEidosFileIssue(relativePath, "unsupported")
      }
      const canonicalPath = await fs.realpath(filePath)
      const relativeToSpace = path.relative(this.spaceRoot, canonicalPath)
      if (
        relativeToSpace === ".." ||
        relativeToSpace.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativeToSpace)
      ) {
        return createEidosFileIssue(relativePath, "unsafe-link")
      }
      if (linkStats.size === 0)
        return createEidosFileIssue(relativePath, "empty")
      await this.validatePaths([relativePath])
      return null
    } catch (error) {
      return classifyEidosFileIssue(relativePath, error)
    }
  }

  private async entryIssue(
    entry: RuntimeEntry
  ): Promise<EidosFileIssue | null> {
    if (!entry.fileIdentity) {
      return createEidosFileIssue(
        entry.relativePath,
        "replaced",
        entry.sessionId
      )
    }
    try {
      const linkStats = await fs.lstat(entry.filePath)
      if (linkStats.isSymbolicLink()) {
        return createEidosFileIssue(
          entry.relativePath,
          "unsafe-link",
          entry.sessionId
        )
      }
      if (!linkStats.isFile()) {
        return createEidosFileIssue(
          entry.relativePath,
          "unsupported",
          entry.sessionId
        )
      }
      const canonicalPath = await fs.realpath(entry.filePath)
      const relativeToSpace = path.relative(this.spaceRoot, canonicalPath)
      if (
        relativeToSpace === ".." ||
        relativeToSpace.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativeToSpace)
      ) {
        return createEidosFileIssue(
          entry.relativePath,
          "unsafe-link",
          entry.sessionId
        )
      }
      const stats = await fs.stat(canonicalPath)
      if (
        canonicalPath !== entry.canonicalPath ||
        stats.dev !== entry.fileIdentity.device ||
        stats.ino !== entry.fileIdentity.inode
      ) {
        return createEidosFileIssue(
          entry.relativePath,
          "replaced",
          entry.sessionId
        )
      }
      return null
    } catch (error) {
      return classifyEidosFileIssue(entry.relativePath, error, entry.sessionId)
    }
  }

  private async refreshEntryIdentity(entry: RuntimeEntry): Promise<boolean> {
    try {
      const linkStats = await fs.lstat(entry.filePath)
      if (!linkStats.isFile() || linkStats.isSymbolicLink()) return false
      const canonicalPath = await fs.realpath(entry.filePath)
      const relativeToSpace = path.relative(this.spaceRoot, canonicalPath)
      if (
        relativeToSpace === ".." ||
        relativeToSpace.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativeToSpace)
      ) {
        return false
      }
      const stats = await fs.stat(canonicalPath)
      this.sessionByCanonicalPath.delete(entry.canonicalPath)
      entry.canonicalPath = canonicalPath
      entry.fileIdentity = { device: stats.dev, inode: stats.ino }
      this.sessionByCanonicalPath.set(canonicalPath, entry.sessionId)
      return true
    } catch {
      return false
    }
  }

  private touch(entry: RuntimeEntry): void {
    entry.lastAccess = ++this.accessSequence
  }

  private ensureResident(
    entry: RuntimeEntry,
    createTitle?: string,
    createTemplate?: "blank" | "files-index",
    metadataSchema?: FileMetadataSchema,
    contentFieldName?: string
  ): Promise<RuntimeCalls["getSnapshot"]["result"] | null> {
    return this.withResidencyLock(() =>
      this.ensureResidentLocked(
        entry,
        createTitle,
        createTemplate,
        metadataSchema,
        contentFieldName
      )
    )
  }

  private async ensureResidentLocked(
    entry: RuntimeEntry,
    createTitle?: string,
    createTemplate?: "blank" | "files-index",
    metadataSchema?: FileMetadataSchema,
    contentFieldName?: string
  ): Promise<RuntimeCalls["getSnapshot"]["result"] | null> {
    await this.closingEntries.get(entry)
    if (entry.closed || !this.entriesBySession.has(entry.sessionId)) {
      throw new Error("Unknown or closed Eidos File session")
    }
    if (entry.child) return null
    while (this.residentCount() >= this.maxResidentRuntimes) {
      const sessionId = selectLruRuntimeToEvict(
        [...this.entriesBySession.values()].map((candidate) => ({
          sessionId: candidate.sessionId,
          resident: candidate.child !== null,
          pendingRequests: candidate.pending.size,
          lastAccess: candidate.lastAccess,
        })),
        entry.sessionId
      )
      if (!sessionId) {
        await this.waitForIdleResident(entry.sessionId)
        continue
      }
      await this.closeEntry(this.requireEntry(sessionId))
    }
    return this.spawnAndOpen(
      entry,
      createTitle,
      this.readOnly,
      createTemplate,
      metadataSchema,
      contentFieldName
    )
  }

  private residentCount(): number {
    return [...this.entriesBySession.values()].filter(
      (entry) => entry.child !== null
    ).length
  }

  private async withResidencyLock<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.residencyTail
    let release!: () => void
    this.residencyTail = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await operation()
    } finally {
      release()
    }
  }

  private async spawnAndOpen(
    entry: RuntimeEntry,
    createTitle?: string,
    readOnly = false,
    createTemplate?: "blank" | "files-index",
    metadataSchema?: FileMetadataSchema,
    contentFieldName?: string
  ): Promise<RuntimeCalls["getSnapshot"]["result"]> {
    const child = this.spawnChild(entry)
    try {
      const opened = (await this.request(
        entry,
        createTitle === undefined
          ? {
              type: "open",
              requestId: entry.nextRequestId++,
              filePath: entry.filePath,
              readOnly,
            }
          : {
              type: "create",
              requestId: entry.nextRequestId++,
              filePath: entry.filePath,
              title: createTitle,
              template: createTemplate,
              metadataSchema,
              contentFieldName,
            }
      )) as RuntimeWorkerOpenResult
      entry.readOnly = readOnly || opened.readOnly !== false
      return opened.snapshot
    } catch (error) {
      child.kill()
      entry.child = null
      throw error
    }
  }

  private spawnChild(entry: RuntimeEntry): UtilityProcess {
    if (entry.child) throw new Error("Eidos File runtime is already open")
    const child =
      this.takeWarmChild() ??
      utilityProcess.fork(this.workerPath, [], {
        serviceName: `Eidos File · ${path.basename(entry.filePath)}`,
        stdio: "pipe",
      })
    entry.child = child
    entry.crashed = false
    child.on("message", (message) => this.receive(entry, message))
    child.on("exit", (code) => {
      if (isCurrentRuntimeChild(entry.child, child)) {
        entry.child = null
        entry.crashed = code !== 0
      }
      const error = new Error(
        code === 0
          ? "Eidos File runtime closed"
          : `Eidos File runtime crashed with exit code ${code}`
      )
      for (const [requestId, pending] of entry.pending) {
        if (pending.child !== child) continue
        entry.pending.delete(requestId)
        if (code === 0 && pending.settleOnCleanExit) {
          pending.resolve(undefined)
        } else {
          pending.reject(error)
        }
      }
      this.notifyPendingChange()
    })
    return child
  }

  private closeEntry(entry: RuntimeEntry): Promise<void> {
    clearTimeout(entry.idleTimer)
    const existing = this.closingEntries.get(entry)
    if (existing) return existing
    const closing = this.closeEntryInternal(entry)
    this.closingEntries.set(entry, closing)
    const clear = () => this.closingEntries.delete(entry)
    void closing.then(clear, clear)
    return closing
  }

  private async closeEntryInternal(entry: RuntimeEntry): Promise<void> {
    const child = entry.child
    if (!child) return
    const childExited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve())
    })
    entry.child = null
    await this.waitForChildRequests(entry, child)
    try {
      await this.requestChild(
        entry,
        child,
        {
          type: "close",
          requestId: entry.nextRequestId++,
        },
        true
      )
    } finally {
      child.kill()
      await Promise.race([
        childExited,
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ])
      if (process.platform === "win32") {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
  }

  private request(
    entry: RuntimeEntry,
    request: RuntimeWorkerRequest
  ): Promise<unknown> {
    const child = entry.child
    if (!child) return Promise.reject(new Error("Eidos File runtime is closed"))
    const result = this.requestChild(entry, child, request)
    if (entry !== this.summaryEntry && entry !== this.propertyEntry)
      return result
    // These workers close their database inside each request. Keep one warm
    // across a burst of inspections, but never retain it with an idle Space.
    clearTimeout(entry.idleTimer)
    return result.finally(() => {
      if (entry.child !== child || entry.pending.size) return
      clearTimeout(entry.idleTimer)
      entry.idleTimer = setTimeout(() => {
        if (entry.child !== child || entry.pending.size) return
        entry.child = null
        child.kill()
      }, AUXILIARY_WORKER_IDLE_MS)
      entry.idleTimer.unref()
    })
  }

  private requestChild(
    entry: RuntimeEntry,
    child: UtilityProcess,
    request: RuntimeWorkerRequest,
    settleOnCleanExit = false
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      entry.pending.set(request.requestId, {
        child,
        settleOnCleanExit,
        resolve,
        reject,
      })
      try {
        runtimeReadTrace.point("main-worker-send", {
          utilityPid: child.pid,
          requestId: request.requestId,
          type: request.type,
          ...(request.type === "call"
            ? {
                method: request.method,
                ...(request.method === "getPage"
                  ? {
                      offset:
                        typeof request.args[1] === "number"
                          ? request.args[1]
                          : undefined,
                      limit:
                        typeof request.args[2] === "number"
                          ? request.args[2]
                          : undefined,
                    }
                  : {}),
              }
            : {}),
        })
        child.postMessage(request)
      } catch (error) {
        entry.pending.delete(request.requestId)
        this.notifyPendingChange()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private receive(entry: RuntimeEntry, message: unknown): void {
    if (!isWorkerResponse(message)) return
    const pending = entry.pending.get(message.requestId)
    if (!pending) return
    runtimeReadTrace.point("main-worker-receive", {
      utilityPid: pending.child.pid,
      requestId: message.requestId,
    })
    entry.pending.delete(message.requestId)
    this.notifyPendingChange()
    if (message.ok) {
      pending.resolve(message.result)
      return
    }
    const error = new Error(message.error.message)
    error.name = message.error.name
    if (message.error.stack) error.stack = message.error.stack
    if (message.error.code) Object.assign(error, { code: message.error.code })
    pending.reject(error)
  }

  private waitForIdleResident(excludedSessionId: string): Promise<void> {
    const hasIdleResident = [...this.entriesBySession.values()].some(
      (entry) =>
        entry.sessionId !== excludedSessionId &&
        entry.child !== null &&
        entry.pending.size === 0
    )
    if (hasIdleResident) return Promise.resolve()
    return this.waitForPendingChange()
  }

  private async waitForChildRequests(
    entry: RuntimeEntry,
    child: UtilityProcess
  ): Promise<void> {
    while (hasPendingRuntimeRequestsForChild(entry.pending.values(), child)) {
      await this.waitForPendingChange()
    }
  }

  private waitForPendingChange(): Promise<void> {
    return new Promise((resolve) => this.pendingChangeWaiters.add(resolve))
  }

  private notifyPendingChange(): void {
    for (const resolve of this.pendingChangeWaiters) resolve()
    this.pendingChangeWaiters.clear()
  }

  private requireEntry(sessionId: string): RuntimeEntry {
    const entry = this.entriesBySession.get(sessionId)
    if (!entry || entry.closed) {
      throw new Error("Unknown or closed Eidos File session")
    }
    return entry
  }
}
