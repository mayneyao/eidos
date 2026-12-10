import { useEffect, useState, type RefObject } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowPage,
} from "@eidos.space/eidos-file"
import { eidosFileRecordFieldText } from "./eidos-file-record-format"
import { isEidosFileRecordLabelField } from "./eidos-file-field-visibility"
import { useEidosFileUI } from "./context"

export function GridRowDragPreview({
  elementRef,
  indices,
  total,
  rows,
  fields,
  loadPage,
  timeZone,
  calendarTimeZoneData,
}: {
  elementRef: RefObject<HTMLDivElement>
  indices: number[]
  total: number
  rows: Map<number, EidosFileRow>
  fields: EidosFileFieldInfo[]
  loadPage(offset: number, limit: number): Promise<EidosFileRowPage>
  timeZone?: string
  calendarTimeZoneData?: string | null
}) {
  const { translate: t } = useEidosFileUI()
  const [records, setRecords] = useState(() =>
    indices.map((index) => rows.get(index))
  )
  useEffect(() => {
    let active = true
    indices.forEach((index, position) => {
      if (rows.has(index)) return
      void loadPage(index, 1)
        .then((page) => {
          if (active && page.rows[0])
            setRecords((previous) =>
              previous.map((row, i) => (i === position ? page.rows[0] : row))
            )
        })
        .catch(() => {
          /* The original row number still identifies an unavailable record. */
        })
    })
    return () => {
      active = false
    }
  }, [indices, loadPage, rows])

  const label = fields.find(isEidosFileRecordLabelField)
  const previewFields = label
    ? [label, ...fields.filter((field) => field !== label)]
    : fields
  return (
    <div
      ref={elementRef}
      data-grid-row-drag-preview=""
      aria-hidden="true"
      className="pointer-events-none invisible absolute left-0 top-0 z-[5] max-w-[min(18rem,100%)] select-none overflow-hidden rounded-md border bg-popover text-popover-foreground opacity-85 shadow-md"
    >
      {total > 1 && (
        <div className="border-b px-2 py-1 text-xs font-medium">
          {t("{count} records", { count: total })}
        </div>
      )}
      {indices.map((index, i) => {
        const row = records[i]
        const values = row
          ? previewFields
              .filter(
                (field) =>
                  field.systemRole == null &&
                  !field.settings?.isSystem &&
                  row[field.tableColumnName] != null &&
                  row[field.tableColumnName] !== ""
              )
              .slice(0, 2)
              .map((field) =>
                eidosFileRecordFieldText(
                  row,
                  field,
                  timeZone,
                  calendarTimeZoneData
                ).slice(0, 100)
              )
          : []
        return (
          <div
            key={index}
            className="flex items-center gap-2 px-2 py-1 text-xs"
          >
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {index + 1}
            </span>
            {values.map((value, j) => (
              <span key={j} className="min-w-0 truncate">
                {value}
              </span>
            ))}
          </div>
        )
      })}
    </div>
  )
}
