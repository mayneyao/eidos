import type {
  EidosFileCsvImportPlan,
  EidosFileRow,
  EidosFileTableInfo,
} from "@eidos.space/eidos-file"
import { loadAddon } from "./rust-runtime-adapter"
import { resolveNativeVTabExtensionPath } from "./vtab-resolver"

/** Raw N-API handle returned by the native `beginLiteCsvImport`. */
export interface NativeLiteCsvImportHandle {
  readonly table: string
  append(rowsJson: string): void
  commit(): string
  rollback(): void
}

/** Native addon surface consumed through `loadAddon()` in the Rust adapter. */
export interface LiteCsvNativeModule {
  beginLiteCsvImport(
    targetPath: string,
    planJson: string
  ): NativeLiteCsvImportHandle
}

/** Streaming handle for one in-flight Lite CSV import transaction. */
export interface LiteCsvImportHandle {
  readonly table: EidosFileTableInfo
  append(rows: EidosFileRow[]): void
  commit(): void
  rollback(): void
}

function decodeNativeError(error: unknown): Error {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error)
  const marker = "__EIDOS_RT_ERR__:"
  const index = message.indexOf(marker)
  if (index !== -1) {
    try {
      const payload = JSON.parse(
        message.slice(index + marker.length)
      ) as Record<string, unknown>
      const decoded = new Error(
        typeof payload.message === "string"
          ? payload.message
          : "Rust CSV import failed"
      )
      decoded.name = "EidosFileCsvError"
      Object.assign(decoded, payload)
      return decoded
    } catch {
      // fall through to the raw message
    }
  }
  return error instanceof Error ? error : new Error(message)
}

function encodeRows(rows: readonly EidosFileRow[]): string {
  return JSON.stringify(rows, (_key, value: unknown) =>
    typeof value === "bigint" ? { $int64: value.toString() } : value
  )
}

interface DeclaredVtabExtension {
  module: string
  path: string
  required: boolean
}

// No second SQLite connection is opened here: while the Rust Runtime has
// the target file active, a node:sqlite probe could interfere with its
// WAL/journal state. Instead, offer the host-resolved native extension
// path for the one supported module (fs_meta) as a candidate; the Rust
// side loads it only when the target file actually declares
// `vtab:fs_meta`, deriving required-ness from the file's own feature row
// and running the fs_meta capability assert on its import connection.
// The native sibling image is mandatory: node and Rust SQLite must never
// load the same dynamic library in one process, so there is deliberately
// no fallback to the node extension path.
function declaredVtabExtensions(): DeclaredVtabExtension[] {
  const extPath = resolveNativeVTabExtensionPath("fs_meta")
  if (!extPath) return []
  return [{ module: "fs_meta", path: extPath, required: false }]
}

export function beginLiteCsvImport(
  targetPath: string,
  plan: EidosFileCsvImportPlan
): LiteCsvImportHandle {
  if (typeof targetPath !== "string" || !targetPath) {
    throw new Error("CSV import target path is required")
  }
  if (!plan || !Array.isArray(plan.columns) || plan.columns.length === 0) {
    throw new Error("CSV import plan columns are required")
  }
  let native: NativeLiteCsvImportHandle
  try {
    native = loadAddon().beginLiteCsvImport(
      targetPath,
      JSON.stringify({
        ...plan,
        vtabExtensions: declaredVtabExtensions(),
      })
    )
  } catch (error) {
    throw decodeNativeError(error)
  }
  const table = JSON.parse(native.table) as EidosFileTableInfo
  let finished = false
  const rollbackNative = () => {
    try {
      native.rollback()
    } catch {
      // The transaction is abandoned either way.
    }
  }
  return {
    table,
    append(rows: EidosFileRow[]): void {
      if (finished) throw new Error("Lite CSV import is already finished")
      if (rows.length === 0) return
      try {
        native.append(encodeRows(rows))
      } catch (error) {
        finished = true
        rollbackNative()
        throw decodeNativeError(error)
      }
    },
    commit(): void {
      if (finished) throw new Error("Lite CSV import is already finished")
      finished = true
      try {
        native.commit()
      } catch (error) {
        rollbackNative()
        throw decodeNativeError(error)
      }
    },
    rollback(): void {
      if (finished) return
      finished = true
      rollbackNative()
    },
  }
}
