import {
  eidosFileConversionTargetNullable,
  isMutableEidosFileFieldType,
  planCanonicalFieldConversion,
  recommendedEidosFileConversionPolicies,
  type EidosFileFieldInfo,
  type EidosFileRow,
  type MutableEidosFileFieldType,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import type { useEidosFileFieldPropertyControls } from "./eidos-file-field-property-panel"
import { eidosFileFieldTypeLabel } from "./eidos-file-field-type-picker"
import { MobileNumberPreview } from "./eidos-file-record-field-editor"
import { SummaryValue } from "./mobile-summary-value"
import { Popover, PopoverContent } from "./ui/adaptive-popover"

function preview(
  field: EidosFileFieldInfo,
  row: EidosFileRow | undefined,
  to: MutableEidosFileFieldType
) {
  const from = field.type
  if (
    !row ||
    !isMutableEidosFileFieldType(from) ||
    from === "rating" ||
    to === "rating"
  )
    return
  const value = row[field.tableColumnName]
  if (value === undefined) return
  return planCanonicalFieldConversion({
    from,
    to,
    toNullable: eidosFileConversionTargetNullable(
      from,
      to,
      field.nullable !== false
    ),
    policies: recommendedEidosFileConversionPolicies(from, to),
    rows: [
      {
        id: String(row._id),
        value: typeof value === "boolean" ? Number(value) : value,
      },
    ],
  })
}

export function MobileConversionReview({
  field,
  row,
  to,
  controls,
}: {
  field: EidosFileFieldInfo
  row?: EidosFileRow
  to: MutableEidosFileFieldType
  controls: ReturnType<typeof useEidosFileFieldPropertyControls>
}) {
  const { translate: t } = useEidosFileUI()
  const sample = preview(field, row, to)
  const after = sample?.rows[0]
  const before = row?.[field.tableColumnName]
  const busy = controls.busy || controls.applyingType
  const count = controls.typeImpact?.valueChanges.find(
    (change) => change.code === "null-to-false"
  )?.rows
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open && !busy) controls.cancelType()
      }}
    >
      <PopoverContent
        aria-label={t("Confirm type conversion")}
        mobileHeader={
          <header className="mobile-option-header">
            <h2 className="col-start-2" tabIndex={-1}>
              {t("Confirm type conversion")}
            </h2>
          </header>
        }
      >
        <div className="mobile-option-page mobile-conversion">
          <div className="mobile-property-scroll">
            <section>
              <h3>{t("Before conversion")}</h3>
              <div className="mobile-property-info">
                <span>
                  {t(eidosFileFieldTypeLabel(field.type) ?? field.type)}
                </span>
                {row && (
                  <strong>
                    {before == null ? (
                      t("Empty")
                    ) : field.type === "number" ? (
                      <MobileNumberPreview
                        field={field}
                        draft={String(before)}
                      />
                    ) : (
                      <SummaryValue field={field} row={row} />
                    )}
                  </strong>
                )}
              </div>
            </section>
            <section>
              <h3>{t("After conversion")}</h3>
              <div className="mobile-property-info">
                <span>{t(eidosFileFieldTypeLabel(to) ?? to)}</span>
                {after && (
                  <strong>
                    {after.value === null ? (
                      t("Empty")
                    ) : (
                      <SummaryValue
                        row={{ [field.tableColumnName]: after.value }}
                        field={{ ...field, type: to, property: null }}
                      />
                    )}
                  </strong>
                )}
              </div>
            </section>
            <p>
              {t(
                "This changes the whole column and may lose precision or formatting."
              )}{" "}
              {after && t("Only one example is shown.")}
            </p>
            {count && (
              <p role="status">
                {t(
                  "{count} empty cells in this column will become unchecked.",
                  { count }
                )}
              </p>
            )}
            {sample?.error && (
              <p role="status">{t("This value cannot be converted.")}</p>
            )}
          </div>
          {controls.error && <p role="alert">{controls.error}</p>}
          <div className="mobile-choice-actions">
            <button disabled={busy} onClick={controls.cancelType}>
              {t("Cancel")}
            </button>
            <button
              className="mobile-cell-confirm"
              disabled={busy}
              onClick={() => void controls.applyType()}
            >
              {controls.applyingType
                ? t("Converting…")
                : t("Confirm conversion")}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
