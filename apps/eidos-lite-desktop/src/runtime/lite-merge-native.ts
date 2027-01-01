import path from "node:path"
import { loadAddon } from "./rust-runtime-adapter"
import { decodeLiteMetadataNativeError } from "./lite-metadata-native"

/**
 * Native Rust Lite merge surface (`crates/eidos-file-runtime-napi`):
 * read-only merge-table preview against one exported immutable input, and
 * trusted rename of Graft private copies before schema normalization.
 * Method names mirror the N-API exports in
 * `crates/eidos-file-runtime-napi/src/lite_merge.rs`.
 */
export interface LiteMergeNativeModule {
  readMergeTablePreview(filePath: string, tableNamesJson: string): string
  renameLiteMergeFields(filePath: string, renamesJson: string): void
}

/** One field rename on a private copy; `instant` is the shared schema instant. */
export interface LiteMergeRenameOperation {
  tableId: string
  fieldId: string
  name: string
}

/** Raw preview row values keyed by field ID; TS owns cell formatting. */
export interface LiteMergeNativePreviewRow {
  id: string
  values: Record<string, unknown>
}

export interface LiteMergeNativePreviewTable {
  id: string
  name: string
  fields: { id: string; name: string; type: string }[]
  rows: LiteMergeNativePreviewRow[]
  hasMoreRows: boolean
  hasMoreFields: boolean
}

function loadLiteMergeNative(): LiteMergeNativeModule {
  try {
    return loadAddon() as unknown as LiteMergeNativeModule
  } catch (error) {
    throw decodeLiteMetadataNativeError(error)
  }
}

function requireAbsoluteFilePath(filePath: string): void {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath))
    throw new Error("Lite merge file path must be absolute")
}

const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/**
 * Reads the bounded preview (existing Rust service, native read-only):
 * at most 16 matching tables, 64 non-system fields and 6 sample rows each.
 */
export function readMergeTablePreviewNative(
  filePath: string,
  tableNames: readonly string[]
): LiteMergeNativePreviewTable[] {
  requireAbsoluteFilePath(filePath)
  try {
    const raw = loadLiteMergeNative().readMergeTablePreview(
      filePath,
      JSON.stringify(tableNames)
    )
    return JSON.parse(raw) as LiteMergeNativePreviewTable[]
  } catch (error) {
    throw decodeLiteMetadataNativeError(error)
  }
}

/**
 * Renames fields on one Graft private copy through the Rust core
 * `rename-field` operation, one transaction per rename at `instant`.
 * Trusted host-internal use only: never expose this to IPC payloads.
 */
export function renameLiteMergeFieldsNative(
  filePath: string,
  operations: readonly LiteMergeRenameOperation[],
  instant: string
): void {
  requireAbsoluteFilePath(filePath)
  if (!CANONICAL_INSTANT.test(instant))
    throw new Error("Lite merge rename instant must be canonical ISO")
  for (const operation of operations) {
    if (!operation.tableId || !operation.fieldId || !operation.name)
      throw new Error("Lite merge rename operations must be complete")
  }
  if (operations.length === 0) return
  try {
    loadLiteMergeNative().renameLiteMergeFields(
      filePath,
      JSON.stringify({ instant, operations })
    )
  } catch (error) {
    throw decodeLiteMetadataNativeError(error)
  }
}
