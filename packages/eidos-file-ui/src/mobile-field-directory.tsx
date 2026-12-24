import { useState, useRef, useLayoutEffect } from "react"
import {
  Check,
  ChevronRight,
  Search,
  Square,
  SquareCheck,
  Star,
} from "lucide-react"
import {
  decodeEidosFileValues,
  type EidosFileFieldInfo,
  type EidosFileRow,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import { eidosFileFieldDisplayName } from "./eidos-file-field-visibility"
import {
  EIDOS_FILE_FIELD_TYPE_OPTIONS,
  eidosFileFieldTypeIcon,
  eidosFileFieldTypeLabel,
  type EidosFileCreatableFieldType,
} from "./eidos-file-field-type-picker"
import { MobileNumberPreview } from "./eidos-file-record-field-editor"
import { SummaryValue } from "./mobile-summary-value"

const groups = [
  ["Common fields", ["text", "number", "integer", "checkbox"]],
  ["Choices and ratings", ["select", "multi-select", "rating"]],
  ["Dates and times", ["date", "datetime"]],
  ["Links and files", ["url", "file"]],
  ["Related and calculated", ["relation", "formula", "lookup"]],
  ["Record title field", ["record-label"]],
  ["System fields", ["created-time", "last-edited-time", "row-id"]],
] as const

type Props = {
  fields: readonly EidosFileFieldInfo[]
  activeId?: EidosFileFieldInfo["id"]
  position?: { query: string; top: number }
  onAction?: () => void
} & (
  | {
      mode: "choose"
      onChoose: (type: EidosFileCreatableFieldType) => void
      supportsRelations: boolean
    }
  | {
      mode: "manage" | "record"
      row?: EidosFileRow
      onSelect: (field: EidosFileFieldInfo) => void
    }
)

function Value({
  field,
  row,
}: {
  field: EidosFileFieldInfo
  row: EidosFileRow
}) {
  const { translate: t } = useEidosFileUI()
  const value = row[field.tableColumnName]
  if (value == null || value === "") return t("Empty")
  if (field.type === "number")
    return <MobileNumberPreview field={field} draft={String(value)} />
  if (field.type === "checkbox") {
    const CheckIcon = Number(value) ? SquareCheck : Square
    return (
      <span className="directory-checkbox">
        <CheckIcon size={16} aria-hidden="true" />
        {Number(value) ? t("Checked") : t("Unchecked")}
      </span>
    )
  }
  if (field.type === "file")
    return t("{count} attachments", {
      count: decodeEidosFileValues(value).length,
    })
  if (field.type === "rating" && Number(field.settings?.max ?? 5) <= 5)
    return (
      <span className="directory-stars" aria-label={String(value)}>
        {Array.from({ length: Number(field.settings?.max ?? 5) }, (_, i) => (
          <Star
            key={i}
            size={14}
            fill={i < Number(value) ? "currentColor" : "none"}
          />
        ))}
      </span>
    )
  return (
    <SummaryValue
      field={field}
      row={row}
      detailed={field.type === "date" || field.type === "datetime"}
    />
  )
}

export function MobileFieldDirectory(props: Props) {
  const { translate: t } = useEidosFileUI()
  const { position } = props
  const [query, setQuery] = useState(position?.query ?? "")
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = scroll.current
    if (!position || !list) return
    list.scrollTop = position.top
    return () => {
      position.top = list.scrollTop
    }
  }, [position])
  const filter = query.trim().toLocaleLowerCase()
  const name = (f: EidosFileFieldInfo) =>
    f.valueKind === "system" ? t(eidosFileFieldDisplayName(f)) : f.name
  const items =
    props.mode === "choose"
      ? EIDOS_FILE_FIELD_TYPE_OPTIONS.filter(
          (o) =>
            props.supportsRelations ||
            (o.value !== "lookup" && o.value !== "relation")
        ).map((o) => ({
          key: o.value,
          type: o.value,
          field: undefined,
          example: props.fields.find(
            (f) =>
              f.type === o.value &&
              !f.isRecordLabel &&
              !f.isHidden &&
              f.valueKind !== "system"
          ),
          select: () => props.onChoose(o.value),
        }))
      : props.fields.map((f) => ({
          key: f.id,
          type: f.type,
          field: f,
          example: undefined,
          select: () => props.onSelect(f),
        }))
  const rows = items.flatMap(({ key, type, field, example, select }) => {
    const label =
      field?.valueKind === "system"
        ? name(field)
        : type === "file"
          ? t("Attachment")
          : type === "lookup"
            ? t("Lookup summary")
            : t(eidosFileFieldTypeLabel(type) ?? type)
    const title = field ? name(field) : label
    const hint =
      props.mode === "record"
        ? type
        : field
          ? label
          : example
            ? name(example)
            : type
    if (
      ![label, type, title, hint].some((v) =>
        v.toLocaleLowerCase().includes(filter)
      )
    )
      return []
    const Icon = eidosFileFieldTypeIcon(type)
    return [
      {
        type: field?.isRecordLabel ? "record-label" : type,
        element: (
          <button
            type="button"
            key={key}
            data-directory-row={type}
            aria-current={
              field && props.activeId === field.id ? "true" : undefined
            }
            onClick={select}
          >
            {Icon ? <Icon /> : <span />}
            <span className="directory-caption">
              <strong>{title}</strong>
              <small>{hint}</small>
            </span>
            {field && props.mode === "record" && props.row && (
              <span className="directory-value">
                <Value field={field} row={props.row} />
              </span>
            )}
            {field && props.activeId === field.id ? (
              <Check size={17} />
            ) : (
              <ChevronRight size={16} />
            )}
          </button>
        ),
      },
    ]
  })
  return (
    <div className="mobile-directory" data-directory={props.mode}>
      <label>
        <Search size={18} />
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            if (position) {
              position.query = e.target.value
              position.top = 0
            }
            if (scroll.current) scroll.current.scrollTop = 0
          }}
          placeholder={t("Search fields or types")}
          aria-label={t("Search fields or types")}
        />
      </label>
      <div className="directory-scroll" ref={scroll}>
        {groups.map(([title, types]) => {
          const rank = (type: string) =>
            (types as readonly string[]).indexOf(type)
          const entries = rows
            .filter((r) => rank(r.type) >= 0)
            .sort((a, b) => rank(a.type) - rank(b.type))
          return (
            entries.length > 0 && (
              <section key={title}>
                <h3>{t(title)}</h3>
                {entries.map((r) => r.element)}
              </section>
            )
          )
        })}
        {!rows.length && <p role="status">{t("No fields")}</p>}
      </div>
      {props.onAction && (
        <div className="mobile-choice-actions">
          <button
            type="button"
            className="mobile-cell-confirm"
            onClick={props.onAction}
          >
            {props.mode === "manage" ? t("New field") : t("Field directory")}
          </button>
        </div>
      )}
    </div>
  )
}
