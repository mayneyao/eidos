import { decodeEidosFileValues } from "@eidos.space/eidos-file"
import { Popover, PopoverContent } from "./ui/adaptive-popover"
import {
  EidosFileSchemaImpactRequiredError,
  type EidosFileSchemaImpact,
} from "./schema-impact-confirmation"
import { eidosFileSelectOptions } from "./eidos-file-field-properties"
import { MobileNumberPreview } from "./eidos-file-record-field-editor"
import { createPortal } from "react-dom"
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react"
import type {
  EidosFileRow,
  EidosFileTableSnapshot,
  UpdateEidosFileFieldInput,
} from "@eidos.space/eidos-file"
import type { EidosFileEditorDataSource } from "./data-source"
import { useEidosFileUI } from "./context"
import {
  type EidosFileFieldPropertyPanel,
  useEidosFileFieldPropertyControls,
} from "./eidos-file-field-property-panel"
import {
  eidosFileFieldTypeIcon,
  eidosFileFieldTypeLabel,
} from "./eidos-file-field-type-picker"
import { FieldSettingsBody, FieldDeleteAction } from "./field-settings"
import { MobileConversionReview } from "./mobile-conversion-review"
import { MobileDerivedProperties } from "./mobile-derived-properties"
import { EidosFileMobileCellEditor } from "./eidos-file-mobile-cell-editor"
import { selectedRelations } from "./eidos-file-record-relation-editor"
import { searchEidosFileRelationRecords } from "./eidos-file-relation-search"
import { SummaryValue } from "./mobile-summary-value"

type Props = ComponentProps<typeof EidosFileFieldPropertyPanel> & {
  previewRow?: EidosFileRow
  hideDelete?: boolean
  source: EidosFileEditorDataSource
  table: EidosFileTableSnapshot
}

export function MobileFieldProperties(props: Props) {
  const { field, table, source, onClose, onUpdate, onDelete, disabled } = props
  const { translate: t } = useEidosFileUI()
  const Icon = eidosFileFieldTypeIcon(field.type)
  const [sample, setRow] = useState<EidosFileRow>()
  const row = props.previewRow ?? sample
  const derived = field.type === "formula" || field.type === "lookup"
  const [tryingLinks, setTryingLinks] = useState(false)
  const relatedTable =
    field.type === "relation"
      ? props.tables?.find(
          (item) => item.table.id === field.property?.targetTableId
        )
      : undefined
  const singleLink =
    field.property?.cardinality === "one" || field.property?.multiple === false
  const [valid, setValid] = useState(!derived)
  const [error, setError] = useState("")
  const [property, setProperty] =
    useState<UpdateEidosFileFieldInput["property"]>()
  const pending = useRef(property)
  const saving = useRef(false)
  // Track original option identities across successive edits, including renaming back.
  const originals = useRef<Map<string, string> | null>(null)
  const draft = useMemo(
    () => (property === undefined ? field : { ...field, property }),
    [field, property]
  )
  useEffect(() => {
    if (props.previewRow || !table.rowCount) return
    let active = true
    void source
      .getPage(table.table.id, 0, 1, {})
      .then((page) => {
        if (active) setRow(page.rows[0])
      })
      .catch(() => {
        if (active) setRow(undefined)
      })
    return () => {
      active = false
    }
  }, [source, table.table.id, table.rowCount, field, props.previewRow])
  const requireClean = (): boolean => {
    if (pending.current === undefined && controls.name.trim() === field.name)
      return true
    setError(t("Save your changes first."))
    return false
  }
  const controls = useEidosFileFieldPropertyControls({
    ...props,
    field: draft,
    deferName: true,
    onUpdate: async (_, changes) => {
      setError("")
      // Type conversions retain their separate impact confirmation.
      if (changes.type) {
        if (!requireClean()) throw new Error(t("Save your changes first."))
        await onUpdate(field, changes)
        return
      }
      if (field.type === "select" || field.type === "multi-select") {
        const names =
          originals.current ??
          new Map(
            eidosFileSelectOptions(field).map((option) => [
              option.value,
              option.value,
            ])
          )
        for (const { from, to } of changes.optionValueChanges ?? []) {
          const original = names.get(from)
          names.delete(from)
          if (original !== undefined) names.set(to, original)
        }
        const remaining = new Set(
          eidosFileSelectOptions({
            ...field,
            property: changes.property ?? null,
          }).map((option) => option.value)
        )
        for (const key of names.keys())
          if (!remaining.has(key)) names.delete(key)
        originals.current = names
      }
      pending.current = changes.property
      setProperty(changes.property)
    },
  })
  const optionNames =
    originals.current &&
    new Map(
      Array.from(originals.current, ([current, original]) => [
        original,
        current,
      ])
    )
  const maxStars =
    typeof field.settings?.max === "number" ? field.settings.max : 5
  const name = controls.name.trim()
  const [review, setReview] = useState<{
    impact: EidosFileSchemaImpact
    changes: UpdateEidosFileFieldInput
  } | null>(null)
  const submit = async (approved?: UpdateEidosFileFieldInput) => {
    if (saving.current || disabled || !valid || !name) return
    const changes: UpdateEidosFileFieldInput = approved
      ? { ...approved, confirmLossy: true }
      : {}
    saving.current = true
    setError("")
    try {
      if (!approved) {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur()
        // Numeric and option inputs commit their draft on blur.
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
        if (!controls.nameReadOnly && name !== field.name) changes.name = name
        if (pending.current !== undefined) changes.property = pending.current
        const renames = Array.from(originals.current ?? []).flatMap(
          ([to, from]) => (from === to ? [] : [{ from, to }])
        )
        if (renames.length) {
          changes.optionValueChanges = renames
        }
      }
      if (Object.keys(changes).length) await onUpdate(field, changes)
      setReview(null)
      onClose()
    } catch (cause) {
      if (cause instanceof EidosFileSchemaImpactRequiredError) {
        setReview({ impact: cause.impact, changes })
        return
      }
      setReview(null)
      setError(
        cause instanceof Error ? cause.message : t("Unable to update field")
      )
    } finally {
      saving.current = false
    }
  }
  return (
    <aside
      className="mobile-property-page"
      data-field-dirty={
        property !== undefined ||
        name !== field.name ||
        !valid ||
        Boolean(controls.pendingType && controls.pendingType !== field.type) ||
        undefined
      }
      data-eidos-file-detail-panel="field"
      aria-label={t("Field properties for {name}", { name: field.name })}
    >
      {/* Notify native hosts observing direct body children without watching the grid subtree. */}
      {createPortal(
        <span hidden data-mobile-property-route="" />,
        document.body
      )}
      <div className="mobile-property-scroll">
        <div className="mobile-choice-context">
          {Icon && <Icon aria-hidden="true" />}
          <div>
            <strong>
              {field.type === "file"
                ? t("Attachment")
                : field.type === "lookup"
                  ? t("Lookup summary")
                  : t(eidosFileFieldTypeLabel(field.type) ?? field.type)}
            </strong>
            <span>
              {table.table.name} · {t("Table column")}
            </span>
          </div>
          {derived && (
            <b className="mobile-system-badge">{t("Read-only value")}</b>
          )}
        </div>
        <FieldSettingsBody controls={controls} />
        {derived && (
          <MobileDerivedProperties
            field={draft}
            name={name}
            table={table}
            tables={props.tables ?? [table]}
            disabled={disabled}
            source={source}
            row={row}
            onValid={setValid}
            onChange={(next) => {
              pending.current = next
              setProperty(next)
            }}
          />
        )}
        {field.type === "text" && (
          <div className="mobile-property-info">
            <span>{t("Input style")}</span>
            <strong>{t("Multiline text")}</strong>
          </div>
        )}
        {field.type === "text" && (
          <p className="mobile-property-hint">
            {t("Line breaks are preserved.")}
          </p>
        )}
        {field.type === "file" && (
          <>
            <div className="mobile-property-info">
              <span>{t("Attachment content")}</span>
              <strong>{t("Images and files")}</strong>
            </div>
            <p className="mobile-property-hint">
              {t(
                "A cell can reference multiple files. Existing attachment fields cannot be converted."
              )}
            </p>
          </>
        )}
        {field.type === "relation" && (
          <>
            <div className="mobile-property-info">
              <span>{t("Related table")}</span>
              <strong>
                {relatedTable?.table.name ?? t("Table unavailable")}
              </strong>
            </div>
            <div className="mobile-property-info">
              <span>{t("Link limit")}</span>
              <strong>
                {singleLink ? t("One record") : t("Multiple records")}
              </strong>
            </div>
            <p className="mobile-property-hint">
              {t(
                "The target table and link limit are fixed when the field is created."
              )}
            </p>
            {relatedTable && field.property?.direction !== "inverse" && (
              <button
                type="button"
                className="mobile-try-relation"
                disabled={disabled}
                onClick={() => setTryingLinks(true)}
              >
                {singleLink
                  ? t("Try linking one record")
                  : t("Try linking multiple records")}
              </button>
            )}
            {tryingLinks && (
              <EidosFileMobileCellEditor
                relationPreview
                field={field}
                row={row ?? {}}
                onClose={() => setTryingLinks(false)}
                onSearchRelation={(target, query) =>
                  searchEidosFileRelationRecords(source, target, query)
                }
              />
            )}
          </>
        )}
        {field.type === "integer" && (
          <>
            <div className="mobile-property-info">
              <span>{t("Input style")}</span>
              <strong>{t("Signed 64-bit integer")}</strong>
            </div>
            <p className="mobile-property-hint">
              {t("Enter a signed 64-bit integer without decimals.")}
            </p>
          </>
        )}
        {field.type === "rating" && (
          <div className="mobile-property-info">
            <span>{t("Rating range")}</span>
            <strong>0 – {maxStars} ★</strong>
          </div>
        )}
        {field.type === "checkbox" && (
          <>
            <div className="mobile-property-info">
              <span>{t("Input style")}</span>
              <strong>
                {t("Checked")} / {t("Unchecked")}
                {field.nullable !== false && ` / ${t("Empty")}`}
              </strong>
            </div>
            {field.nullable !== false && (
              <p className="mobile-property-hint">
                {t("Unchecked is false. Empty removes the value.")}
              </p>
            )}
          </>
        )}
        {field.type === "lookup" && property ? (
          <p className="mobile-property-hint">
            {t("The result will be recalculated after saving.")}
          </p>
        ) : (
          field.type !== "formula" &&
          row &&
          (row[field.tableColumnName] != null ||
            (field.type === "checkbox" &&
              row[field.tableColumnName] === null)) && (
            <div className="mobile-property-preview">
              <strong>{t("Record preview")}</strong>
              <div>
                {field.type === "relation" ? (
                  <div className="mobile-link-samples">
                    {selectedRelations(row, field, t("Unavailable record")).map(
                      (link) => (
                        <span key={link.id}>{link.title}</span>
                      )
                    )}
                  </div>
                ) : field.type === "file" ? (
                  t("{count} attachments", {
                    count: decodeEidosFileValues(row[field.tableColumnName])
                      .length,
                  })
                ) : field.type === "number" ? (
                  <MobileNumberPreview
                    field={draft}
                    draft={String(row[field.tableColumnName])}
                  />
                ) : (
                  <SummaryValue
                    detailed
                    optionNames={optionNames ?? undefined}
                    row={row}
                    field={draft}
                  />
                )}
              </div>
            </div>
          )
        )}
        {!props.hideDelete && (
          <FieldDeleteAction
            field={field}
            controls={controls}
            onDelete={() => onDelete(field)}
          />
        )}
      </div>
      {controls.pendingType && controls.pendingType !== field.type && (
        <MobileConversionReview
          field={field}
          row={row}
          controls={controls}
          to={controls.pendingType}
        />
      )}
      {review && (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open && !disabled) setReview(null)
          }}
        >
          <PopoverContent
            aria-label={t("Review option changes")}
            mobileHeader={
              <header className="mobile-option-header">
                <h2 className="col-start-2" tabIndex={-1}>
                  {t("Review option changes")}
                </h2>
              </header>
            }
          >
            <div className="mobile-option-page mobile-option-impact">
              <div className="mobile-property-scroll">
                <div className="mobile-choice-context">
                  {Icon && <Icon aria-hidden="true" />}
                  <div>
                    <strong>{field.name}</strong>
                    <span>{table.table.name}</span>
                  </div>
                </div>
                {review.changes.optionValueChanges?.map(({ from, to }) => (
                  <div key={from} className="mobile-property-info">
                    <span>{from}</span>
                    <span aria-hidden="true">→</span>
                    <strong>{to}</strong>
                  </div>
                ))}
                <p>
                  {t(
                    "Affected records: {rows}. Dependencies: {dependencies}.",
                    {
                      rows: review.impact.affectedRows,
                      dependencies: review.impact.dependencyCount,
                    }
                  )}
                </p>
                {review.impact.warnings.map((warning, index) => (
                  <p key={index}>{warning.message}</p>
                ))}
                {review.impact.classification === "explicit-lossy" && (
                  <p role="alert">{t("This change may discard data.")}</p>
                )}
              </div>
              <div className="mobile-choice-actions">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setReview(null)}
                >
                  {t("Cancel")}
                </button>
                <button
                  type="button"
                  className="mobile-cell-confirm"
                  disabled={disabled}
                  onClick={() => void submit(review.changes)}
                >
                  {t("Save properties")}
                </button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      )}
      {field.type === "formula" && (
        <p role="alert" className="mobile-validation mobile-formula-warning">
          {t("Cannot calculate. Check field names, quotes and the expression.")}
        </p>
      )}
      {(error || controls.error) && (
        <p role="alert">{error || controls.error}</p>
      )}
      <div className="mobile-choice-actions">
        <button type="button" disabled={disabled} onClick={onClose}>
          {t("Cancel")}
        </button>
        <button
          type="button"
          className="mobile-cell-confirm"
          disabled={
            disabled ||
            !name ||
            !valid ||
            Boolean(controls.pendingType && controls.pendingType !== field.type)
          }
          onClick={() => void submit()}
        >
          {t("Save properties")}
        </button>
      </div>
    </aside>
  )
}
