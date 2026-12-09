import type {
  EidosFileFieldInfo,
  EidosFileRelationValue,
} from "@eidos.space/eidos-file"

import type { EidosFileEditorDataSource } from "./data-source"
import { isEidosFileRecordLabelField } from "./eidos-file-field-visibility"

export interface EidosFileRelationCandidate extends EidosFileRelationValue {
  detail?: string
}

export async function searchEidosFileRelationRecords(
  source: EidosFileEditorDataSource,
  field: EidosFileFieldInfo,
  query: string
): Promise<EidosFileRelationCandidate[]> {
  const targetTableId = field.property?.targetTableId
  if (typeof targetTableId !== "string" || !targetTableId) return []
  const snapshot = await source.getSnapshot()
  const targetTable = snapshot.tables.find(
    (candidate) => candidate.table.id === targetTableId
  )
  const labelField = targetTable?.fields.find(isEidosFileRecordLabelField)
  if (!targetTable || !labelField) return []
  const detailColumns = targetTable.fields
    .filter(
      (candidate) =>
        candidate !== labelField &&
        !candidate.isHidden &&
        candidate.id !== targetTable.table.contentFieldId &&
        candidate.valueKind === "source" &&
        ["text", "url", "integer", "number"].includes(candidate.type)
    )
    .slice(0, 2)
    .map((candidate) => candidate.tableColumnName)
  const columns = [labelField.tableColumnName, ...detailColumns]
  const page = await source.getPage(
    targetTableId,
    0,
    50,
    query.trim() ? { search: query.trim() } : {},
    undefined,
    undefined,
    {
      columns,
      preservedColumns: ["_id"],
      fieldLimit: columns.length,
    }
  )
  const candidates = page.rows.flatMap((row) => {
    const id = row._id
    if (id === null || id === undefined) return []
    const title =
      String(row[labelField.tableColumnName] ?? "").trim() || String(id)
    const detail = detailColumns
      .map((column) => String(row[column] ?? "").trim())
      .filter((value) => value && value !== title)
      .join(" · ")
    return [{ id: String(id), title, detail }]
  })
  return candidates.map((candidate) => {
    const ambiguous = candidates.some(
      (other) =>
        other.id !== candidate.id &&
        other.title === candidate.title &&
        other.detail === candidate.detail
    )
    const detail = ambiguous
      ? [candidate.detail, candidate.id].filter(Boolean).join(" · ")
      : candidate.detail
    return detail
      ? { ...candidate, detail }
      : { id: candidate.id, title: candidate.title }
  })
}

export async function resolveEidosFileRelationRecords(
  source: EidosFileEditorDataSource,
  field: EidosFileFieldInfo,
  rowIds: string[]
): Promise<EidosFileRelationValue[]> {
  const uniqueRowIds = [...new Set(rowIds.filter(Boolean))]
  if (uniqueRowIds.length === 0) return []
  const targetTableId = field.property?.targetTableId
  if (typeof targetTableId !== "string" || !targetTableId || !source.getRow) {
    return uniqueRowIds.map((id) => ({ id, title: id }))
  }
  const snapshot = await source.getSnapshot()
  const targetTable = snapshot.tables.find(
    (candidate) => candidate.table.id === targetTableId
  )
  const labelField = targetTable?.fields.find(isEidosFileRecordLabelField)
  if (!labelField) {
    return uniqueRowIds.map((id) => ({ id, title: id }))
  }
  const rows = await Promise.all(
    uniqueRowIds.map((id) => source.getRow!(targetTableId, id))
  )
  return uniqueRowIds.map((id, index) => {
    const display = rows[index]?.[labelField.tableColumnName] ?? id
    return { id, title: String(display ?? id) }
  })
}
