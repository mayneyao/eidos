import type { ExplorerEidosSummary } from "../shared/explorer-summary"
import { inspectExplorerSummaryNative } from "./lite-metadata-native"
import { resolveNativeVTabExtensionPath } from "./vtab-resolver"

/**
 * Read canonical metadata and counts in a private worker, without editor
 * sessions or row pages. The inspection itself is native Rust
 * (`inspect_explorer_summary`): this host adapter only resolves the
 * `fs_meta` extension path through `vtab-resolver` (the trust boundary for
 * native extension loading) and validates the returned JSON shape.
 */
export function inspectExplorerEidosSummary(
  filePath: string
): ExplorerEidosSummary {
  const raw = inspectExplorerSummaryNative(
    filePath,
    // Rust SQLite loads the independent native sibling image; the Node.js
    // image must never be shared with it in one process.
    resolveNativeVTabExtensionPath("fs_meta")
  )
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error("Invalid Eidos File summary")
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Invalid Eidos File summary")
  const summary = parsed as Record<string, unknown>
  const tableNames = summary.tableNames
  const tableCount = summary.tableCount
  const recordCount = summary.recordCount
  if (
    !Array.isArray(tableNames) ||
    !tableNames.every((name) => typeof name === "string") ||
    typeof tableCount !== "number" ||
    !Number.isSafeInteger(tableCount) ||
    tableCount < 0 ||
    !(
      recordCount === null ||
      (typeof recordCount === "number" &&
        Number.isSafeInteger(recordCount) &&
        recordCount >= 0)
    )
  )
    throw new Error("Invalid Eidos File summary")
  return {
    tableNames: tableNames as string[],
    tableCount,
    recordCount: recordCount as number | null,
  }
}
