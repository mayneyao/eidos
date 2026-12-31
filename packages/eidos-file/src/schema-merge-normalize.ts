import type { EidosFileConnection } from "./connection"
import { EidosFileRuntime } from "./runtime"
import {
  normalizeEidosSchemaMergeWithRename,
  type EidosSchemaMergeChoice,
  type EidosSystemMergeInput,
  type EidosSystemMergeRenameOperation,
  type EidosSystemMergeResult,
} from "./system-metadata-merge"

/**
 * Former JS-default schema rename: the canonical JS Runtime owns SQLite
 * DDL, Views, derived dependencies, revisions and validation. Kept in
 * this runtime-related wrapper so `system-metadata-merge.ts` stays free
 * of JS Runtime instantiation for hosts (such as Lite) that supply their
 * own trusted rename through `normalizeEidosSchemaMergeWithRename`.
 */
function renameFieldsWithJsRuntime(
  connection: EidosFileConnection,
  operations: readonly EidosSystemMergeRenameOperation[],
  instant: string
): void {
  const runtime = new EidosFileRuntime(connection, false, {
    nowInstant: () => instant,
  })
  for (const operation of operations)
    runtime.updateField(operation.tableId, operation.fieldId, {
      name: operation.name,
    })
}

/** JS-default schema normalization over caller-owned connections. */
export function normalizeEidosSchemaMerge(
  input: EidosSystemMergeInput & { choices: readonly EidosSchemaMergeChoice[] }
): EidosSystemMergeResult {
  return normalizeEidosSchemaMergeWithRename(input, renameFieldsWithJsRuntime)
}
