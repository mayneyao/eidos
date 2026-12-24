import { useEffect, useState } from "react"
import { Dialog } from "radix-ui"
import { ArrowLeft, Link, ChevronRight } from "lucide-react"
import {
  decodeEidosFileRelationDisplay,
  decodeEidosFileRelationIds,
  type EidosFileFieldInfo,
  type UpdateEidosFileFieldInput,
  type EidosFileRow,
  type EidosFileFormulaResultType,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import { useEidosFileCalendarExecution } from "./eidos-file-calendar-context"
import type { RecordFieldManagement } from "./eidos-file-record-field-context"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"
import { isEidosFileFieldWritable } from "./eidos-file-field-visibility"
import { recordDisplayText } from "./eidos-file-record-format"
import { MobileFieldProperties } from "./mobile-field-properties"
import { AGGREGATES } from "./eidos-file-derived-field-editor"

type Props = {
  field: EidosFileFieldInfo
  row: EidosFileRow
  recordTitle: string
  management: RecordFieldManagement
  onFieldUpdate?: (
    field: EidosFileFieldInfo,
    changes: UpdateEidosFileFieldInput
  ) => void | Promise<void>
  onEditSource?: (field: EidosFileFieldInfo) => void
  onClose: () => void
}
export function MobileDerivedDetail({
  field: original,
  row,
  recordTitle,
  management,
  onFieldUpdate,
  onEditSource,
  onClose,
}: Props) {
  const {
    openRelationRecord,
    translate: t,
    themeName,
    locale,
    timeZone,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const { table, tables, source } = management
  const field = table.fields.find((f) => f.id === original.id) ?? original
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [limit, setLimit] = useState(10)
  const [inputs, setInputs] = useState<
    { name: string; value: string; field?: EidosFileFieldInfo }[]
  >([])
  const calendar = useEidosFileCalendarExecution()
  const formula = field.type === "formula"
  const relation = table.fields.find(
    (f) => f.id === field.property?.relationField
  )
  const targetTable = tables?.find(
    (item) => item.table.id === relation?.property?.targetTableId
  )
  const target = targetTable?.fields.find(
    (f) => f.id === field.property?.targetField
  )
  const Icon = eidosFileFieldTypeIcon(field.type)
  const kind = formula ? t("Formula") : t("Lookup summary")
  const editLinks =
    relation && onEditSource && isEidosFileFieldWritable(relation)
      ? () => onEditSource(relation)
      : undefined
  const editable = !management.disabled && !!onFieldUpdate
  const text = (r: EidosFileRow, f: EidosFileFieldInfo) =>
    recordDisplayText(r, f, t, locale, timeZone, calendarTimeZoneData)
  const ids = relation
    ? decodeEidosFileRelationIds(row[relation.tableColumnName])
    : []
  const labels = relation
    ? decodeEidosFileRelationDisplay(
        row[relation.tableColumnName + "__display"]
      )
    : []
  useEffect(() => {
    let active = true
    setError("")
    setInputs([])
    const load = async () => {
      if (formula) {
        if (!source.previewFormula) return
        const result = await source.previewFormula(field.tableId, {
          columnName: field.tableColumnName,
          name: field.name,
          formula: String(field.property?.formula ?? ""),
          displayType: field.property
            ?.displayType as EidosFileFormulaResultType,
          rowIds: [String(row._id)],
          ...(calendar ? { calendar } : {}),
        })
        if (active)
          setInputs(
            result.dependencies.flatMap((dep) => {
              const input = table.fields.find(
                (f) => f.tableColumnName === dep.columnName
              )
              return input
                ? [{ name: input.name, value: text(row, input), field: input }]
                : []
            })
          )
      } else if (target && relation) {
        const rows = await Promise.all(
          ids.slice(0, limit).map(async (id) => {
            const linked = await source.getRow?.(target.tableId, id)
            return {
              name: labels.find((item) => item.id === id)?.title || id,
              value: linked ? text(linked, target) : t("Field unavailable"),
            }
          })
        )
        if (active) setInputs(rows)
      }
    }
    void load().catch((e) => {
      if (active) setError(e instanceof Error ? e.message : String(e))
    })
    return () => {
      active = false
    }
  }, [
    field,
    row,
    source,
    table,
    calendar,
    target,
    relation,
    limit,
    locale,
    timeZone,
    calendarTimeZoneData,
    t,
  ])
  const back = () => {
    if (!busy) {
      if (editing) setEditing(false)
      else onClose()
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) back()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="eidos-mobile-cell-backdrop" />
        <Dialog.Content
          className="eidos-file-root eidos-mobile-cell-sheet"
          data-eidos-file-root=""
          data-theme={themeName}
          data-cell-kind={field.type}
          data-choice-page="true"
          data-system-detail=""
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            back()
          }}
        >
          <header>
            <button disabled={busy} aria-label={t("Back")} onClick={back}>
              <ArrowLeft size={20} />
            </button>
            <Dialog.Title>
              {editing ? t("Field properties") : t("Field details")}
            </Dialog.Title>
          </header>
          {editing ? (
            <MobileFieldProperties
              source={source}
              table={table}
              tables={tables ?? [table]}
              previewRow={row}
              field={field}
              disabled={busy || !editable}
              hideDelete
              onDelete={() => {}}
              onClose={back}
              onUpdate={async (f, changes) => {
                if (!editable) return
                setBusy(true)
                try {
                  await onFieldUpdate(f, changes)
                } finally {
                  setBusy(false)
                }
              }}
            />
          ) : (
            <>
              <div className="mobile-choice-context">
                {Icon && <Icon aria-hidden="true" />}
                <div>
                  <strong>{field.name}</strong>
                  <span>
                    {recordTitle} · {kind}
                  </span>
                </div>
                <b className="mobile-system-badge">{t("Read-only value")}</b>
              </div>
              <div className="eidos-mobile-cell-body">
                <div className="mobile-property-preview">
                  <strong>{t("Read-only field")}</strong>
                  <div>{text(row, field)}</div>
                </div>
                <p className="mobile-property-hint">
                  {formula
                    ? t(
                        "Edit the formula in field properties. The result updates when source values change."
                      )
                    : t(
                        "The result is calculated from related records. Change the relation or calculation in field properties."
                      )}
                </p>
                {formula ? (
                  <div className="mobile-property-preview">
                    <strong>{kind}</strong>
                    <code>{String(field.property?.formula ?? "")}</code>
                  </div>
                ) : (
                  <>
                    <div className="mobile-property-info">
                      <span>{t("Calculation")}</span>
                      <strong>
                        {t(
                          AGGREGATES.find(
                            (x) => x.value === field.property?.aggregate
                          )?.label ?? "Field unavailable"
                        )}
                      </strong>
                    </div>
                    <div className="mobile-property-preview">
                      <strong>
                        {relation?.name ?? t("Relation unavailable")} ·{" "}
                        {target?.name ?? t("Field unavailable")}
                      </strong>
                    </div>
                  </>
                )}
                {inputs.map((item, index) => {
                  const InputIcon = item.field
                    ? eidosFileFieldTypeIcon(item.field.type)
                    : Link
                  const id = ids[index]
                  const input = item.field
                  const open =
                    input && onEditSource && isEidosFileFieldWritable(input)
                      ? () => onEditSource(input)
                      : id && target && openRelationRecord
                        ? () =>
                            void openRelationRecord({
                              tableId: target.tableId,
                              rowId: id,
                              title: item.name,
                            })
                        : undefined
                  const Tag = open ? "button" : "div"
                  return (
                    <Tag
                      key={index}
                      className="mobile-property-info mobile-derived-input"
                      onClick={open}
                    >
                      {InputIcon && <InputIcon size={17} />}
                      <span>{item.name}</span>
                      <strong>{item.value}</strong>
                      {open && <ChevronRight size={16} />}
                    </Tag>
                  )
                })}
                {ids.length > limit && (
                  <button
                    className="mobile-system-copy"
                    onClick={() => setLimit(limit + 10)}
                  >
                    {t("Load more records")}
                  </button>
                )}
                {error && <p role="alert">{error}</p>}
                {(editable || editLinks) && (
                  <button
                    className="mobile-system-copy"
                    onClick={editLinks ?? (() => setEditing(true))}
                  >
                    {formula
                      ? t("Edit formula")
                      : editLinks
                        ? t("Edit relation")
                        : t("Edit lookup")}
                  </button>
                )}
              </div>
              {editable && (
                <div className="mobile-choice-actions">
                  <button
                    className="mobile-cell-confirm"
                    onClick={() => setEditing(true)}
                  >
                    {t("View field properties")}
                  </button>
                </div>
              )}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
