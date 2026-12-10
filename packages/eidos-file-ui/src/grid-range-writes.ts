import { createContext } from "react"
import {
  AllCellRenderers,
  GridCellKind,
  type CustomCell,
  type CustomRenderer,
  type EditableGridCell,
} from "@glideapps/glide-data-grid"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowPage,
  EidosFileRowRange,
  EidosFileSqlPrimitive,
} from "@eidos.space/eidos-file"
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
  extraFields: number
  appendFieldIndex: number
  values: readonly (readonly string[])[]
  existing: EidosFileRow[]
}

export const GridRangeWrites = createContext<{
  paste: (plan: GridPaste) => Promise<void>
  edit: (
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
