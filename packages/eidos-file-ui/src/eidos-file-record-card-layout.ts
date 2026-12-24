import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileTableSnapshot,
  EidosFileRowPageProjection,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import {
  decodeEidosFileJsonArray,
  decodeEidosFileValues,
} from "@eidos.space/eidos-file"

import {
  eidosFileSelectOptions,
  eidosFileUrlDisplaysImage,
  type EidosFileSelectOption,
} from "./eidos-file-field-properties"
import {
  eidosFileFieldKey,
  isEidosFileRecordLabelField,
  orderedEidosFileViewFields,
} from "./eidos-file-field-visibility"
import { orderedEidosFileFields } from "./eidos-file-view-layout"

/** Keep the mobile projection in sync with the visible summary. */
export function mobileRecordSummary(
  table: EidosFileTableSnapshot,
  view: EidosFileViewInfo
) {
  const visible = orderedEidosFileFields(table.fields, view)
  const configured = view.properties?.coverField
  const secondary = visible.filter(
    (field) =>
      !isEidosFileRecordLabelField(field) &&
      field.id !== table.table.contentFieldId
  )
  return {
    cover: visible.find(
      (field) =>
        (configured == null || configured === eidosFileFieldKey(field)) &&
        isEidosFileRecordCoverField(field)
    ),
    detail: secondary.find((field) => field.type === "text"),
    status: secondary.find((field) => field.type === "select"),
  }
}

export interface EidosFileRecordCardFieldLayout {
  field: EidosFileFieldInfo
  optionByValue?: ReadonlyMap<string, EidosFileSelectOption>
}

export interface EidosFileRecordCardLayout {
  coverOnly?: boolean
  fields: EidosFileRecordCardFieldLayout[]
  coverField: EidosFileFieldInfo | null
  fieldLimit: number
  fitContent: boolean
  hideEmptyFields: boolean
}

export function isEidosFileRecordCoverField(
  field: EidosFileFieldInfo
): boolean {
  return field.type === "file" || eidosFileUrlDisplaysImage(field)
}

function isEmptyEidosFileRecordCardValue(
  value: EidosFileRow[string],
  field: EidosFileFieldInfo
): boolean {
  if (value === null || value === undefined || value === "") return true
  if (
    (field.storageCodec === "json_array" ||
      field.storageCodec === "relation") &&
    typeof value === "string"
  ) {
    return decodeEidosFileJsonArray(value).length === 0
  }
  return false
}

export function selectEidosFileRecordCardFields(
  layout: EidosFileRecordCardLayout,
  row: EidosFileRow
): EidosFileRecordCardFieldLayout[] {
  if (layout.fieldLimit <= 0) return []
  if (!layout.hideEmptyFields) {
    return layout.fields.slice(0, layout.fieldLimit)
  }

  const visibleFields: EidosFileRecordCardFieldLayout[] = []
  for (const fieldLayout of layout.fields) {
    if (
      isEmptyEidosFileRecordCardValue(
        row[fieldLayout.field.tableColumnName],
        fieldLayout.field
      )
    ) {
      continue
    }
    visibleFields.push(fieldLayout)
    if (visibleFields.length === layout.fieldLimit) break
  }
  return visibleFields
}

export function createEidosFileRecordCardLayout(
  fields: EidosFileFieldInfo[],
  view: EidosFileViewInfo,
  compact = false
): EidosFileRecordCardLayout {
  const coverFieldName = view.properties?.coverField
  const availableFields = orderedEidosFileFields(fields, view).filter(
    (field) =>
      !isEidosFileRecordLabelField(field) && field.valueKind !== "system"
  )
  const configuredCardFields = view.properties?.cardFields
  const defaultCardFields =
    view.type === "kanban" && typeof view.properties?.groupField === "string"
      ? availableFields.filter(
          (field) => eidosFileFieldKey(field) !== view.properties?.groupField
        )
      : availableFields
  const cardFields = Array.isArray(configuredCardFields)
    ? configuredCardFields.flatMap((fieldId) => {
        if (typeof fieldId !== "string") return []
        const field = availableFields.find(
          (candidate) => eidosFileFieldKey(candidate) === fieldId
        )
        return field ? [field] : []
      })
    : defaultCardFields
  const coverFit = view.properties?.coverFit
  return {
    coverOnly:
      view.type === "gallery" && view.properties?.cardDisplay === "cover-only",
    fields: cardFields.map((field) => {
      const options =
        field.type === "select" || field.type === "multi-select"
          ? eidosFileSelectOptions(field)
          : []
      return {
        field,
        optionByValue:
          options.length > 0
            ? new Map(options.map((option) => [option.value, option]))
            : undefined,
      }
    }),
    coverField:
      fields.find(
        (field) =>
          eidosFileFieldKey(field) === coverFieldName &&
          isEidosFileRecordCoverField(field)
      ) ?? null,
    fieldLimit: Array.isArray(configuredCardFields)
      ? cardFields.length
      : compact
        ? 4
        : 6,
    fitContent:
      coverFit === "contain" ||
      (coverFit !== "cover" &&
        (typeof view.properties?.fitContent === "boolean"
          ? view.properties.fitContent
          : view.type === "gallery")),
    hideEmptyFields: view.properties?.hideEmptyFields !== false,
  }
}

export function layoutForCoverRow(
  layout: EidosFileRecordCardLayout,
  rows: readonly (EidosFileRow | undefined | null)[],
  directoryCoverFieldId?: string | null
) {
  const field = layout.coverField
  if (
    !field ||
    layout.coverOnly ||
    (directoryCoverFieldId && field.id === directoryCoverFieldId)
  )
    return layout
  for (const row of rows) {
    if (!row) return layout
    const value = row[field.tableColumnName]
    if (
      field.type === "file"
        ? decodeEidosFileValues(value).length > 0
        : typeof value === "string" && value.trim()
    )
      return layout
  }
  return { ...layout, coverField: null }
}

export function cardFieldSelection(
  fields: EidosFileFieldInfo[],
  view: EidosFileViewInfo
) {
  const layout = createEidosFileRecordCardLayout(
    fields,
    view,
    view.type === "kanban"
  )
  const selected = layout.fields
    .slice(0, layout.fieldLimit)
    .map(({ field }) => field)
  const ids = selected.map(eidosFileFieldKey)
  const candidates = orderedEidosFileViewFields(fields, view).filter(
    (field) =>
      !isEidosFileRecordLabelField(field) && field.valueKind !== "system"
  )
  const configured = view.properties?.cardFields
  const unavailable = Array.isArray(configured)
    ? configured.filter(
        (id): id is string => typeof id === "string" && !ids.includes(id)
      )
    : []
  return {
    ids,
    unavailable,
    ordered: [
      ...selected,
      ...candidates.filter((field) => !ids.includes(eidosFileFieldKey(field))),
    ],
    coverOnly: layout.coverOnly,
  }
}

export function eidosFileRecordCardPageProjection(
  fields: EidosFileFieldInfo[],
  view: EidosFileViewInfo
): EidosFileRowPageProjection {
  const layout = createEidosFileRecordCardLayout(
    fields,
    view,
    view.type === "kanban"
  )
  const preservedColumns = new Set<string>()
  if (layout.coverField) {
    preservedColumns.add(layout.coverField.tableColumnName)
  }
  if (view.type === "kanban") {
    const groupFieldKey = view.properties?.groupField
    const groupField = fields.find(
      (field) =>
        eidosFileFieldKey(field) === groupFieldKey && field.type === "select"
    )
    if (groupField) preservedColumns.add(groupField.tableColumnName)
  }
  const candidateFields = layout.coverOnly
    ? []
    : layout.hideEmptyFields
      ? layout.fields
      : layout.fields.slice(0, layout.fieldLimit)
  return {
    columns: candidateFields
      .map(({ field }) => field.tableColumnName)
      .filter((columnName) => !preservedColumns.has(columnName)),
    ...(preservedColumns.size > 0
      ? { preservedColumns: [...preservedColumns] }
      : {}),
    fieldLimit: layout.fieldLimit,
    omitEmptyFields: layout.hideEmptyFields,
  }
}
