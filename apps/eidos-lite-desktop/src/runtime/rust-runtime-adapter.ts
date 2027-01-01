import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

import {
  EIDOS_RUNTIME_LIMITS,
  type FileEntry,
  type RuntimeClient,
  type RuntimeHostBridge,
} from "@eidos.space/eidos-file"

import type { LiteCsvNativeModule } from "./lite-csv-native"
import type { LiteMetadataNativeModule } from "./lite-metadata-native"

interface NativeEidosRuntimeInstance {
  call(method: string, requestJson: string): string
  hostCall(method: string, requestJson: string): string
  readAsync(
    method: string,
    requestJson: string,
    timeoutMs: number
  ): Promise<string>
  cancelRead(): void
  dataVersion(): string
  setSpaceFileColumns(fields: string[], localFields: string[]): void
  loadExtension(extPath: string): void
  close(): void
}

export interface NativeEidosRuntimeModule
  extends LiteCsvNativeModule, LiteMetadataNativeModule {
  syncFilesCatalog(root: string, options: string[], paths?: string[]): void
  NativeEidosRuntime: {
    create(filePath: string, title: string): NativeEidosRuntimeInstance
    open(filePath: string, readOnly: boolean): NativeEidosRuntimeInstance
  }
}

export interface RustRuntimeClient extends RuntimeClient {
  mutateRowsWithUndo?: (
    request: Parameters<RuntimeClient["mutateRows"]>[0],
    context: Parameters<RuntimeClient["mutateRows"]>[1]
  ) => ReturnType<RuntimeClient["mutateRows"]>
  revertRowDeletion?: (
    request: { undoToken: string; expectedRevision: string },
    context: Parameters<RuntimeClient["mutateRows"]>[1]
  ) => Promise<
    Awaited<ReturnType<RuntimeClient["mutateRows"]>> & { rowCount: string }
  >
  rustDataVersion(): string
  setSpaceFileColumns(fields: string[], localFields: string[]): void
  rustLoadExtension(extPath: string): void
  declaredVtabs(): Promise<Array<{ name: string; required: number }>>
  validateOpen(): Promise<void>
  assertAssetWritable(): Promise<void>
  allocateFileEntry(
    request: Parameters<RuntimeHostBridge["allocateFileEntry"]>[0]
  ): Promise<FileEntry>
  findFileEntries(ids: readonly string[]): Promise<Record<string, FileEntry>>
  writeSnapshot(destinationPath: string, maxBytes: string): Promise<void>
}

const require = createRequire(import.meta.url)
export function syncFilesCatalog(
  root: string,
  options: string[],
  paths?: string[]
) {
  loadAddon().syncFilesCatalog(root, options, paths)
}
let cachedAddon: NativeEidosRuntimeModule | null = null

function candidateAddonPaths(): string[] {
  const explicit = process.env.EIDOS_RUST_RUNTIME_NAPI_PATH?.trim()
  const ext =
    process.platform === "darwin"
      ? "dylib"
      : process.platform === "win32"
        ? "dll"
        : "so"
  const prefix = process.platform === "win32" ? "" : "lib"
  const here = path.dirname(fileURLToPath(import.meta.url))
  const repoRoot = path.resolve(here, "../../../..")
  return [
    ...(explicit ? [explicit] : []),
    ...(process.resourcesPath
      ? [
          path.join(
            process.resourcesPath,
            "file-runtime",
            "eidos-file-runtime.node"
          ),
        ]
      : []),
    path.resolve(here, "../resources/file-runtime/eidos-file-runtime.node"),
    path.resolve(here, "../../resources/file-runtime/eidos-file-runtime.node"),
    path.join(
      repoRoot,
      "crates/eidos-file-runtime-napi/eidos-file-runtime-napi.node"
    ),
    path.join(
      repoRoot,
      `target/release/${prefix}eidos_file_runtime_napi.${ext}`
    ),
    path.join(repoRoot, `target/debug/${prefix}eidos_file_runtime_napi.${ext}`),
  ]
}

export function loadAddon(): NativeEidosRuntimeModule {
  if (cachedAddon) return cachedAddon
  const candidates = candidateAddonPaths()
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    if (candidate.endsWith(".node")) {
      cachedAddon = require(candidate) as NativeEidosRuntimeModule
      return cachedAddon
    }
    const mod = { exports: {} as NativeEidosRuntimeModule }
    process.dlopen(mod, candidate)
    cachedAddon = mod.exports
    return cachedAddon
  }
  throw new Error(
    `Rust Runtime N-API addon not found. Build with: cargo build --release -p eidos-file-runtime-napi. Checked: ${candidates.join(", ")}`
  )
}

export function warmRustRuntime(): void {
  loadAddon()
}

function decodeRustError(error: unknown): Error {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error)
  const marker = "__EIDOS_RT_ERR__:"
  const idx = message.indexOf(marker)
  if (idx !== -1) {
    try {
      const payload = JSON.parse(message.slice(idx + marker.length)) as Record<
        string,
        unknown
      >
      const out = new Error(
        typeof payload.message === "string"
          ? payload.message
          : "Rust runtime error"
      )
      Object.assign(out, payload)
      return out
    } catch {
      // fall through
    }
  }
  return error instanceof Error ? error : new Error(message)
}

function wrapNativeHandle(
  handle: NativeEidosRuntimeInstance
): RustRuntimeClient {
  const pending = new Map<string, () => void>()
  let queue = Promise.resolve()
  let closing = false
  const interruptible = new Set([
    "queryRows",
    "queryRowPages",
    "getRowsById",
    "getRowIndex",
    "getRecordNeighbors",
    "aggregate",
    "groupRows",
    "queryGroupRows",
    "previewFormula",
    "exportCsv",
    "validate",
  ])
  const invoke = async <T>(
    method: string,
    request: unknown,
    ctx?: Parameters<RuntimeClient["getSnapshot"]>[1]
  ): Promise<T> => {
    const id = ctx?.requestId
    if (closing)
      throw Object.assign(new Error("Runtime is closed"), { code: "closed" })
    if (
      ctx &&
      (typeof id !== "string" ||
        !id ||
        id.includes("\0") ||
        Buffer.byteLength(id) > 128)
    )
      throw Object.assign(new Error("Invalid requestId"), {
        code: "invalid-request",
        path: "/requestId",
      })
    const timeout =
      ctx?.deadlineMilliseconds ?? EIDOS_RUNTIME_LIMITS.foregroundTimeMsMax
    if (!Number.isSafeInteger(timeout) || timeout < 1)
      throw Object.assign(new Error("Invalid deadlineMilliseconds"), {
        code: "invalid-request",
      })
    if (id !== undefined && pending.has(id))
      throw Object.assign(new Error("requestId is already unresolved"), {
        code: "invalid-request",
      })
    const deadline =
      performance.now() +
      Math.min(timeout, EIDOS_RUNTIME_LIMITS.foregroundTimeMsMax)
    let cancelled = ctx?.signal?.aborted ?? false
    let reading = false
    const cancel = () => {
      cancelled = true
      if (reading) handle.cancelRead()
    }
    const unsubscribe = ctx?.signal?.onAbort(cancel)
    if (id !== undefined) pending.set(id, cancel)
    const checkControl = (currentRevision?: string) => {
      const revision = currentRevision === undefined ? {} : { currentRevision }
      if (cancelled)
        throw Object.assign(new Error("Request was cancelled"), {
          code: "cancelled",
          retryable: true,
          ...revision,
        })
      if (performance.now() > deadline)
        throw Object.assign(new Error("Request deadline exceeded"), {
          code: "deadline-exceeded",
          retryable: true,
          ...revision,
        })
    }
    const execute = async () => {
      checkControl()
      if (
        method === "getSnapshot" &&
        request &&
        typeof request === "object" &&
        "minimumRevision" in request &&
        request.minimumRevision !== undefined
      ) {
        const minimum = request.minimumRevision
        if (
          typeof minimum !== "string" ||
          !/^(0|[1-9][0-9]{0,18})$/.test(minimum) ||
          BigInt(minimum) > 9223372036854775807n
        )
          throw Object.assign(new Error("Invalid minimumRevision"), {
            code: "invalid-request",
          })
        const target = BigInt(minimum)
        for (;;) {
          const snapshot = JSON.parse(
            handle.call("getSnapshot", "{}")
          ) as Awaited<ReturnType<RuntimeClient["getSnapshot"]>>
          if (BigInt(snapshot.revision) >= target) return snapshot as T
          checkControl(snapshot.revision)
          if (closing)
            throw Object.assign(
              new Error("Runtime closed during snapshot wait"),
              { code: "closed" }
            )
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
      }
      const payload = JSON.stringify(request ?? {})
      reading = interruptible.has(method)
      const raw = reading
        ? await handle.readAsync(
            method,
            payload,
            Math.max(1, Math.ceil(deadline - performance.now()))
          )
        : handle.call(method, payload)
      reading = false
      return JSON.parse(raw) as T
    }
    const result = queue.then(execute)
    queue = result.then(
      () => undefined,
      () => undefined
    )
    try {
      return await result
    } catch (error) {
      throw decodeRustError(error)
    } finally {
      reading = false
      unsubscribe?.()
      if (id !== undefined) pending.delete(id)
    }
  }

  // Host operations share the same serial queue as Runtime calls so they
  // cannot race a mutation, a read, or close. The native side stays a
  // private synchronous JSON boundary: hostCall(method, requestJson).
  const invokeHost = async <T>(
    method: string,
    request?: unknown
  ): Promise<T> => {
    if (closing)
      throw Object.assign(new Error("Runtime is closed"), { code: "closed" })
    const result = queue.then(() => {
      if (closing)
        throw Object.assign(new Error("Runtime is closed"), { code: "closed" })
      return JSON.parse(
        handle.hostCall(method, JSON.stringify(request ?? {}))
      ) as T
    })
    queue = result.then(
      () => undefined,
      () => undefined
    )
    try {
      return await result
    } catch (error) {
      throw decodeRustError(error)
    }
  }

  // Native unit results arrive as JSON `null`; the TS host contract for
  // these operations is `void`, so normalize instead of leaking `null`.
  const invokeHostVoid = async (
    method: string,
    request?: unknown
  ): Promise<void> => {
    await invokeHost<unknown>(method, request)
  }

  return {
    negotiate: (req, ctx) => invoke("negotiate", req, ctx),
    getSnapshot: (req, ctx) => invoke("getSnapshot", req, ctx),
    getSchemaPage: (req, ctx) => invoke("getSchemaPage", req, ctx),
    queryRows: (req, ctx) => invoke("queryRows", req, ctx),
    queryRowPages: (req, ctx) => invoke("queryRowPages", req, ctx),
    getRecordNeighbors: (req, ctx) => invoke("getRecordNeighbors", req, ctx),
    getRowIndex: (req, ctx) => invoke("getRowIndex", req, ctx),
    getRowsById: (req, ctx) => invoke("getRowsById", req, ctx),
    aggregate: (req, ctx) => invoke("aggregate", req, ctx),
    groupRows: (req, ctx) => invoke("groupRows", req, ctx),
    queryGroupRows: (req, ctx) => invoke("queryGroupRows", req, ctx),
    previewFormula: (req, ctx) => invoke("previewFormula", req, ctx),
    importCsv: ({ csv, ...request }, ctx) =>
      invoke(
        "importCsv",
        {
          ...request,
          csvUtf8: new TextDecoder("utf-8", { fatal: true }).decode(csv),
        },
        ctx
      ),
    exportCsv: async (req, ctx) => {
      const result = await invoke<{
        fileId: string
        tableId: string
        revision: string
        csv: string
      }>("exportCsv", req, ctx)
      return { ...result, csv: new TextEncoder().encode(result.csv) }
    },
    mutateRows: (req, ctx) => invoke("mutateRows", req, ctx),
    mutateRowsWithUndo: (req, ctx) => invoke("mutateRowsWithUndo", req, ctx),
    revertMutation: (req, ctx) => invoke("revertMutation", req, ctx),
    revertRowDeletion: (req, ctx) => invoke("revertRowDeletion", req, ctx),
    mutateView: (req, ctx) => invoke("mutateView", req, ctx),
    reorderViewRows: (req, ctx) => invoke("reorderViewRows", req, ctx),
    preflightSchema: (req, ctx) => invoke("preflightSchema", req, ctx),
    getSchemaPlanDependencies: (req, ctx) =>
      invoke("getSchemaPlanDependencies", req, ctx),
    mutateSchema: (req, ctx) => invoke("mutateSchema", req, ctx),
    validate: (req, ctx) => invoke("validate", req, ctx),
    cancel: async ({ requestId }) => {
      pending.get(requestId)?.()
    },
    close: async () => {
      closing = true
      await queue
      try {
        handle.close()
      } catch (error) {
        throw decodeRustError(error)
      }
    },
    rustDataVersion: () => handle.dataVersion(),
    setSpaceFileColumns: (fields, localFields) =>
      handle.setSpaceFileColumns(fields, localFields),
    rustLoadExtension: (extPath: string) => handle.loadExtension(extPath),
    declaredVtabs: () =>
      invokeHost<Array<{ name: string; required: number }>>(
        "declaredVtabs",
        {}
      ),
    validateOpen: () => invokeHostVoid("validateOpen", {}),
    assertAssetWritable: () => invokeHostVoid("assertAssetWritable", {}),
    allocateFileEntry: (request) =>
      invokeHost<FileEntry>("allocateFileEntry", request),
    findFileEntries: (ids) =>
      invokeHost<Record<string, FileEntry>>("findFileEntries", {
        ids: [...ids],
      }),
    writeSnapshot: (destinationPath, maxBytes) =>
      invokeHostVoid("writeSnapshot", { destinationPath, maxBytes }),
  }
}

export function createRustRuntimeService(
  filePath: string,
  title: string
): RustRuntimeClient {
  try {
    return wrapNativeHandle(
      loadAddon().NativeEidosRuntime.create(filePath, title)
    )
  } catch (error) {
    throw decodeRustError(error)
  }
}

export function openRustRuntimeService(
  filePath: string,
  readOnly: boolean
): RustRuntimeClient {
  const addon = loadAddon()
  try {
    return wrapNativeHandle(addon.NativeEidosRuntime.open(filePath, readOnly))
  } catch (error) {
    throw decodeRustError(error)
  }
}
