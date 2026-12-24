import { useCallback, useEffect } from "react"
import {
  decodeEidosFileRelationIds,
  eidosFileLookupAggregateSupportsTarget,
  eidosFileLookupDisplayType,
  type EidosFileFieldInfo,
  type EidosFileFormulaPreviewInput,
  type EidosFileFormulaResultType,
  type EidosFileRow,
  type EidosFileTableSnapshot,
} from "@eidos.space/eidos-file"
import { ChevronDown, ChevronRight, Link } from "lucide-react"
import { useEidosFileUI } from "./context"
import type { EidosFileEditorDataSource } from "./data-source"
import {
  AGGREGATES,
  lookupTargetFields,
} from "./eidos-file-derived-field-editor"
import { EidosFileFormulaComposer } from "./eidos-file-formula-composer"
import { eidosFileFieldDisplayName } from "./eidos-file-field-visibility"
import { MobilePropertySegments } from "./mobile-property-segments"

type Props = {
  field: EidosFileFieldInfo
  table: EidosFileTableSnapshot
  tables: readonly EidosFileTableSnapshot[]
  row?: EidosFileRow
  source: EidosFileEditorDataSource
  name: string
  disabled: boolean
  onChange: (property: Record<string, unknown>) => void
  onValid: (valid: boolean) => void
}

export function MobileDerivedProperties({
  field,
  table,
  tables,
  source,
  row,
  name,
  disabled,
  onChange,
  onValid,
}: Props) {
  const { translate: t } = useEidosFileUI()
  const p = field.property ?? {}
  const id = typeof row?._id === "string" ? row._id : undefined
  const preview = useCallback(
    (input: EidosFileFormulaPreviewInput) =>
      source.previewFormula!(field.tableId, {
        ...input,
        ...(id ? { rowIds: [id] } : {}),
      }),
    [source, field.tableId, id]
  )
  const relations = table.fields.filter((f) => f.type === "relation")
  const relation = relations.find((f) => f.id === p.relationField)
  const targets = lookupTargetFields(
    tables,
    String(relation?.property?.targetTableId ?? ""),
    field
  )
  const target = targets.find((f) => f.id === p.targetField)
  const options = AGGREGATES.filter(
    (o) => target && eidosFileLookupAggregateSupportsTarget(o.value, target)
  )
  const selected = options.find((o) => o.value === p.aggregate)
  const valid = Boolean(relation && target && selected)
  useEffect(() => {
    if (field.type === "lookup") onValid(valid)
  }, [valid, field.type, onValid])
  if (field.type === "formula")
    return (
      <EidosFileFormulaComposer
        propertyPage
        field={field}
        fields={table.fields}
        name={name}
        columnName={field.tableColumnName}
        formula={String(p.formula ?? "")}
        displayType={(p.displayType ?? "text") as EidosFileFormulaResultType}
        disabled={disabled}
        onFormulaChange={(formula) => {
          onValid(false)
          onChange({ ...p, formula })
        }}
        onDisplayTypeChange={(displayType) => {
          onValid(false)
          onChange({ ...p, displayType })
        }}
        onValidityChange={onValid}
        onPreview={source.previewFormula ? preview : undefined}
      />
    )
  const change = (
    relationField: string,
    targetField: string,
    aggregate: string
  ) => {
    const nextTarget = targets.find((f) => f.id === targetField)
    const nextAggregate = AGGREGATES.find((o) => o.value === aggregate)
    onChange({
      ...p,
      relationField,
      targetField,
      aggregate,
      ...(nextTarget &&
      nextAggregate &&
      eidosFileLookupAggregateSupportsTarget(nextAggregate.value, nextTarget)
        ? {
            displayType: eidosFileLookupDisplayType(
              nextAggregate.value,
              nextTarget
            ),
          }
        : {}),
    })
  }
  const changeTarget = (value: string) =>
    change(String(p.relationField), value, String(p.aggregate))
  const primary = targets.filter((f) => f.valueKind !== "system")
  const compact =
    primary.length > 0 &&
    primary.length <= 3 &&
    primary.every((f) => f.name.length <= 10) &&
    (!target || primary.includes(target))
  const selector = (
    <select
      aria-label={t("Target field")}
      disabled={disabled || !targets.length}
      value={target?.id ?? ""}
      onChange={(e) => changeTarget(e.target.value)}
    >
      <option disabled value="">
        {t("Field unavailable")}
      </option>
      {targets.map((f) => (
        <option key={f.id} value={f.id}>
          {f.valueKind === "system" ? t(eidosFileFieldDisplayName(f)) : f.name}
        </option>
      ))}
    </select>
  )
  return (
    <div className="mobile-inline-lookup">
      <div className="mobile-property-setting">
        <strong>{t("Source relation")}</strong>
        <label className="mobile-property-info">
          <Link size={18} />
          <select
            aria-label={t("Source relation")}
            disabled={disabled}
            value={relation?.id ?? ""}
            onChange={(e) => change(e.target.value, "", String(p.aggregate))}
          >
            <option value="" disabled>
              {t("Relation unavailable")}
            </option>
            {relations.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          {row && relation && (
            <span>
              {t("{count} records", {
                count: decodeEidosFileRelationIds(row[relation.tableColumnName])
                  .length,
              })}
            </span>
          )}
          <ChevronRight size={16} />
        </label>
      </div>
      {compact ? (
        <div className="mobile-target-options">
          <MobilePropertySegments
            label={t("Target field")}
            value={target?.id ?? ""}
            choices={primary
              .slice()
              .sort(
                (a, b) => Number(!!a.isRecordLabel) - Number(!!b.isRecordLabel)
              )
              .map((f) => [f.id, f.name] as const)}
            disabled={disabled}
            onChange={changeTarget}
          />
          {primary.length < targets.length && (
            <label>
              {t("More fields")}
              {selector}
            </label>
          )}
        </div>
      ) : (
        <label className="mobile-property-setting">
          <strong>{t("Target field")}</strong>
          {selector}
        </label>
      )}
      <label className="mobile-property-setting">
        <strong>{t("Calculation")}</strong>
        <span className="mobile-lookup-calculation">
          <span aria-hidden="true">{t(selected?.label ?? "Calculation")}</span>
          <ChevronDown size={16} aria-hidden="true" />
          <select
            disabled={disabled || !target}
            value={selected?.value ?? ""}
            onChange={(e) =>
              change(
                String(p.relationField),
                String(p.targetField),
                e.target.value
              )
            }
          >
            <option value="" disabled>
              {t("Calculation")}
            </option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </select>
        </span>
      </label>
    </div>
  )
}
