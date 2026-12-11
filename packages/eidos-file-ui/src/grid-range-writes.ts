import { createContext } from "react"
import {
  AllCellRenderers,
  GridCellKind,
  type CustomCell,
  type CustomRenderer,
  type EditableGridCell,
} from "@glideapps/glide-data-grid"
import type {
  CreateEidosFileSourceFieldInput,
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowPage,
  EidosFileRowRange,
  EidosFileSqlPrimitive,
} from "@eidos.space/eidos-file"
import { inferEidosFileColumnType } from "@eidos.space/eidos-file"
import { eidosFileSelectOptions } from "./eidos-file-field-properties"
import {
  eidosFileFieldKey,
  isEidosFileFieldWritable,
} from "./eidos-file-field-visibility"
import {
  eidosFileValueToGridCell,
  gridCellToEidosFileValue,
} from "./eidos-file-grid-adapter"
import { eidosFileValueRenderers } from "./eidos-file-value-editor"

export interface GridPaste {
  fields: EidosFileFieldInfo[]
  newFields: CreateEidosFileSourceFieldInput[]
  appendFieldIndex: number
  values: readonly (readonly string[])[]
  existing: EidosFileRow[]
}

export const GRID_FIELD_CLIPBOARD = "application/x-eidos-grid-fields-v1"
const portableTypes = new Set([
  "text",
  "number",
  "integer",
  "url",
  "checkbox",
  "date",
  "datetime",
  "rating",
  "select",
  "multi-select",
  "file",
])

export function clipboardField(
  field: EidosFileFieldInfo
): CreateEidosFileSourceFieldInput {
  const type = field.type
  if (
    field.systemRole ||
    field.valueKind !== "source" ||
    !portableTypes.has(type)
  )
    return { name: field.name, type: "text" }
  return {
    name: field.name,
    type: type as CreateEidosFileSourceFieldInput["type"],
    ...(type === "select" || type === "multi-select"
      ? {
          property: {
            options: eidosFileSelectOptions(field).map(({ name, color }) => ({
              name,
              color,
            })),
          },
        }
      : {}),
  }
}

export function readClipboardFields(
  raw: string
): CreateEidosFileSourceFieldInput[] {
  if (!raw) return []
  try {
    const fields: unknown = JSON.parse(raw)
    if (!Array.isArray(fields)) return []
    return fields.map((field) => {
      if (
        !field ||
        typeof field.name !== "string" ||
        !field.name.trim() ||
        !portableTypes.has(field.type)
      )
        throw new Error("Invalid clipboard field")
      const options: unknown = field.property?.options
      const property =
        (field.type === "select" || field.type === "multi-select") &&
        Array.isArray(options)
          ? {
              options: options.flatMap((option) =>
                option &&
                typeof option.name === "string" &&
                typeof option.color === "string"
                  ? [{ name: option.name, color: option.color }]
                  : []
              ),
            }
          : undefined
      return {
        name: field.name.trim(),
        type: field.type,
        ...(property ? { property } : {}),
      }
    })
  } catch {
    return []
  }
}

export function planPasteFields(
  values: GridPaste["values"],
  offset: number,
  count: number,
  copied: readonly CreateEidosFileSourceFieldInput[],
  existingNames: readonly string[],
  defaultName: (index: number) => string
) {
  const used = new Set(existingNames.map((name) => name.toLowerCase()))
  let next = 1
  return Array.from({ length: count }, (_, i) => {
    const index = offset + i
    const source = copied[index]
    let name = source?.name ?? defaultName(next++)
    let suffix = 2
    while (used.has(name.toLowerCase()))
      name = source ? `${source.name} (${suffix++})` : defaultName(next++)
    used.add(name.toLowerCase())
    const type =
      source?.type ??
      inferEidosFileColumnType(values.map((row) => row[index] ?? ""))
    return { ...source, name, type }
  })
}

export const GridRangeWrites = createContext<{
  paste: (plan: GridPaste) => Promise<void>
  edit?: (
    field: EidosFileFieldInfo,
    rows: EidosFileRow[],
    value: EidosFileSqlPrimitive
  ) => Promise<void>
} | null>(null)

// Resolve positions before writing: updates to sorted or filtered fields can
// move a record between successive writes. Include records outside the cache.
export async function captureGridRows(
  ranges: EidosFileRowRange[],
  cached: ReadonlyMap<number, EidosFileRow>,
  load: (offset: number, limit: number) => Promise<EidosFileRowPage>
) {
  const rows = []
  for (const { startIndex, endIndex } of ranges) {
    let index = startIndex
    while (index < endIndex) {
      const row = cached.get(index)
      if (row) {
        rows.push(row)
        index++
        continue
      }
      const limit = Math.min(endIndex - index, 100)
      const page = await load(index, limit)
      if (!page.rows.length)
        throw new Error("The selected records have changed")
      for (const loaded of page.rows.slice(0, limit)) {
        rows.push(cached.get(index) ?? loaded)
        index++
      }
    }
  }
  if (new Set(rows.map((row) => row._id)).size !== rows.length)
    throw new Error("The selected records have changed")
  return rows
}

export function valuesForPastedRow(
  fields: EidosFileFieldInfo[],
  values: readonly string[],
  row: EidosFileRow | undefined,
  timeZone?: string,
  calendarTimeZoneData?: string | null
) {
  const result: Record<string, EidosFileSqlPrimitive> = {}
  values.forEach((text, index) => {
    const field = fields[index]
    if (!field || !isEidosFileFieldWritable(field)) return
    const cell = eidosFileValueToGridCell(
      field,
      row?.[field.tableColumnName],
      false,
      row,
      undefined,
      false,
      timeZone,
      undefined,
      calendarTimeZoneData
    )
    if ("readonly" in cell && cell.readonly) return
    let pasted
    if (cell.kind === GridCellKind.Custom) {
      const renderer = eidosFileValueRenderers.find((candidate) =>
        candidate.isMatch(cell)
      ) as CustomRenderer<CustomCell> | undefined
      const data = renderer?.onPaste?.(text, cell.data)
      if (data !== undefined) pasted = { ...cell, data }
    } else {
      const renderer = AllCellRenderers.find(
        (candidate) => candidate.kind === cell.kind
      )
      pasted = renderer?.onPaste?.(text, cell, {
        rawValue: text,
        formatted: text,
        formattedString: text,
      })
    }
    if (pasted)
      result[eidosFileFieldKey(field)] = gridCellToEidosFileValue(
        field,
        pasted as EditableGridCell
      )
  })
  return result
}
