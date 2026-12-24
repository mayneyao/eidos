import {
  decodeEidosFileMultiSelectValues,
  type EidosFileFieldInfo,
  type EidosFileRow,
} from "@eidos.space/eidos-file"
import { Minus, Square, SquareCheck, Star } from "lucide-react"
import { useEidosFileUI } from "./context"
import { eidosFileSelectOptions } from "./eidos-file-field-properties"
import {
  mobileFieldDateText,
  mobileRecordDate,
  recordDisplayText,
} from "./eidos-file-record-format"
import { SelectOptionItem } from "./ui/select-option-item"

export function SummaryValue({
  field,
  row,
  optionNames,
  showAll = false,
  detailed = false,
}: {
  field: EidosFileFieldInfo
  row: EidosFileRow
  showAll?: boolean
  detailed?: boolean
  optionNames?: ReadonlyMap<string, string>
}) {
  const {
    translate: t,
    locale,
    timeZone,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const raw = row[field.tableColumnName]
  if (field.valueStatus === "unsupported-formula")
    return t("Requires a newer Eidos version")
  if (detailed && (field.type === "date" || field.type === "datetime"))
    return (
      mobileFieldDateText(raw, field.type, timeZone, calendarTimeZoneData) ??
      t("Empty")
    )
  if (detailed && field.type === "checkbox") {
    const checked = raw === true || raw === 1 || raw === "1"
    const Icon = raw == null ? Minus : checked ? SquareCheck : Square
    return (
      <span className="mobile-checkbox-preview">
        <Icon size={18} aria-hidden="true" />
        {raw == null ? t("Empty") : checked ? t("Checked") : t("Unchecked")}
      </span>
    )
  }
  if (detailed && field.type === "rating" && raw != null) {
    const max = typeof field.settings?.max === "number" ? field.settings.max : 5
    if (max > 0 && max <= 10)
      return (
        <span
          className="mobile-property-stars"
          role="img"
          aria-label={String(raw) + " / " + max}
        >
          {Array.from({ length: max }, (_, index) => (
            <Star
              aria-hidden="true"
              key={index}
              fill={index < Number(raw) ? "currentColor" : "none"}
            />
          ))}
        </span>
      )
  }
  if (field.type === "select" || field.type === "multi-select") {
    const options = eidosFileSelectOptions(field)
    const values =
      field.type === "select"
        ? [String(raw)]
        : decodeEidosFileMultiSelectValues(typeof raw === "string" ? raw : null)
    return (
      <>
        {(showAll ? values : values.slice(0, 2)).map((value) => (
          <SelectOptionItem
            key={value}
            option={
              options.find(
                (option) => option.value === (optionNames?.get(value) ?? value)
              ) ?? {
                name: value,
                color: "default",
              }
            }
          />
        ))}
        {!showAll && values.length > 2 && <span>+{values.length - 2}</span>}
      </>
    )
  }
  return (
    <span>
      {(field.type === "date" ? mobileRecordDate(raw, locale) : null) ??
        recordDisplayText(
          row,
          field,
          t,
          locale,
          timeZone,
          calendarTimeZoneData
        )}
    </span>
  )
}
