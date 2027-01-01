import path from "node:path"
import type { EidosSyncMergeTablePreview } from "../shared/contracts"
import { readMergeTablePreviewNative } from "./lite-merge-native"

function previewCell(value: unknown): string {
  if (value === null || value === undefined) return ""
  const text =
    typeof value === "string"
      ? value
      : typeof value === "bigint"
        ? value.toString()
        : JSON.stringify(value, (_key, item: unknown) =>
            typeof item === "bigint" ? item.toString() : item
          )
  return text.length > 512 ? `${text.slice(0, 512)}…` : text
}

/**
 * Open only the exported immutable input through the existing Rust service
 * (native read-only, synchronous). The native side keeps the original
 * bounds (16 tables / 64 fields / 6 sample rows); this host keeps cell
 * formatting exactly as before.
 */
export function readMergeTablePreview(
  filePath: string,
  tableNames: readonly string[]
): EidosSyncMergeTablePreview[] {
  if (!path.isAbsolute(filePath))
    throw new Error("Merge preview path must be absolute")
  return readMergeTablePreviewNative(filePath, tableNames).map((table) => ({
    id: table.id,
    name: table.name,
    fields: table.fields,
    rows: table.rows.slice(0, 6).map((row) => ({
      id: row.id,
      cells: table.fields.map((field) => previewCell(row.values[field.id])),
    })),
    hasMoreRows: table.hasMoreRows,
    hasMoreFields: table.hasMoreFields,
  }))
}
