import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import {
  eidosFileLookupAggregateSupportsTarget,
  eidosFileLookupDisplayType,
  type EidosFileFieldInfo,
  type EidosFileFormulaResultType,
  type EidosFileFormulaPreview,
  type EidosFileFormulaPreviewInput,
  type EidosFileLookupAggregate,
  type EidosFileTableSnapshot,
} from "@eidos.space/eidos-file"

import { EidosFileFormulaComposer } from "./eidos-file-formula-composer"
import {
  FormulaHeading,
  FormulaSaveHint,
  guardFormulaEscape,
} from "./formula-editor-chrome"
import { FieldChoiceLabel } from "./field-settings"
import { SettingsRow } from "./ui/settings"
import { useEidosFileUI } from "./context"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import { isEidosFileRecordLabelField } from "./eidos-file-field-visibility"
import {
  Button,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"

export const AGGREGATES: Array<{
  value: EidosFileLookupAggregate
  label: string
}> = [
  { value: "first", label: "First value" },
  { value: "values", label: "All values" },
  { value: "count", label: "Count" },
  { value: "sum", label: "Sum" },
  { value: "average", label: "Average" },
  { value: "min", label: "Minimum" },
  { value: "max", label: "Maximum" },
]

export interface EidosFileFormulaEditorAnchor {
  left: number
  top: number
  width: number
  height: number
}

export function EidosFileFormulaEditorPopover({
  field,
  fields,
  previewRowId,
  anchor,
  open,
  embedded = false,
  onOpenChange,
  onPreview,
  onSave,
}: {
  field: EidosFileFieldInfo | null
  fields: EidosFileFieldInfo[]
  previewRowId?: string
  anchor?: EidosFileFormulaEditorAnchor
  open: boolean
  embedded?: boolean
  onOpenChange: (open: boolean) => void
  onPreview?: (
    input: EidosFileFormulaPreviewInput
  ) => Promise<EidosFileFormulaPreview>
  onSave: (property: Record<string, unknown>) => Promise<void> | void
}) {
  const { translate: t } = useEidosFileUI()
  const initializedSessionRef = useRef<string | null>(null)
  const savingRef = useRef(false)
  const [formula, setFormula] = useState("")
  const [displayType, setDisplayType] =
    useState<EidosFileFormulaResultType>("text")
  const [formulaValid, setFormulaValid] = useState(false)
  const [saving, setSaving] = useState(false)
  useEidosFilePendingEdit(open || embedded || saving)
  const [error, setError] = useState<string | null>(null)
  const sessionKey = field
    ? `${field.tableName}:${field.tableColumnName}`
    : null
  const previewFormula = useCallback(
    (input: EidosFileFormulaPreviewInput) => {
      if (!onPreview) {
        return Promise.reject(new Error("Formula preview is unavailable"))
      }
      return onPreview({
        ...input,
        ...(previewRowId ? { rowIds: [previewRowId] } : {}),
      })
    },
    [onPreview, previewRowId]
  )

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null
      savingRef.current = false
      setSaving(false)
      return
    }
    if (!field || !sessionKey || initializedSessionRef.current === sessionKey) {
      return
    }
    initializedSessionRef.current = sessionKey
    setFormula(
      typeof field.property?.formula === "string" ? field.property.formula : ""
    )
    const savedDisplayType = field.property?.displayType
    setDisplayType(
      savedDisplayType === "number" ||
        savedDisplayType === "integer" ||
        savedDisplayType === "checkbox" ||
        savedDisplayType === "date" ||
        savedDisplayType === "datetime" ||
        savedDisplayType === "url"
        ? savedDisplayType
        : "text"
    )
    setFormulaValid(false)
    setSaving(false)
    setError(null)
  }, [field, open, sessionKey])

  const requestOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && savingRef.current) return
    onOpenChange(nextOpen)
  }

  const save = async () => {
    if (!field || !formula.trim() || !formulaValid || savingRef.current) {
      return
    }
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      await onSave({ formula: formula.trim(), displayType })
      onOpenChange(false)
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : t("Unable to save formula")
      )
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const content = (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <FormulaHeading
          name={field?.name ?? t("Formula")}
          currentRecord={Boolean(previewRowId)}
        />
        <EidosFileFormulaComposer
          field={field}
          fields={fields}
          name={field?.name ?? t("Formula")}
          columnName={field?.tableColumnName ?? "formula"}
          formula={formula}
          displayType={displayType}
          onFormulaChange={(value) => {
            setFormula(value)
            setError(null)
          }}
          onDisplayTypeChange={setDisplayType}
          onPreview={onPreview ? previewFormula : undefined}
          onValidityChange={setFormulaValid}
          onEscape={() => requestOpenChange(false)}
          onSaveShortcut={() => void save()}
          disabled={saving}
        />
        {error ? (
          <p
            className="border-t px-4 py-2 text-xs text-destructive"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        <div className="eidos-field-form-actions">
          <FormulaSaveHint />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => requestOpenChange(false)}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={saving || !formula.trim() || !formulaValid}
          >
            {saving ? t("Saving…") : t("Save")}
          </Button>
        </div>
      </form>
    </>
  )
  if (embedded) return content
  return (
    <Popover open={open} onOpenChange={requestOpenChange}>
      <PopoverAnchor asChild>
        <span
          aria-hidden="true"
          data-eidos-file-formula-editor-anchor={anchor ? "cell" : "global"}
          className={
            anchor
              ? "pointer-events-none fixed"
              : "pointer-events-none fixed right-4 top-16 h-px w-px"
          }
          style={
            anchor
              ? {
                  left: anchor.left,
                  top: anchor.top,
                  width: anchor.width,
                  height: anchor.height,
                }
              : undefined
          }
        />
      </PopoverAnchor>
      <PopoverContent
        align={anchor ? "start" : "end"}
        side="bottom"
        sideOffset={anchor ? 2 : 0}
        collisionPadding={12}
        data-eidos-file-formula-editor
        onEscapeKeyDown={guardFormulaEscape}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="max-h-[var(--radix-popover-content-available-height)] w-[600px] max-w-[calc(100vw-24px)] overflow-y-auto p-0"
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}

export function lookupTargetFields(
  tables: readonly EidosFileTableSnapshot[],
  targetTableId: string | undefined,
  field?: EidosFileFieldInfo | null
) {
  const targets =
    tables
      .find((table) => table.table.id === targetTableId)
      ?.fields.filter(
        (candidate) =>
          !candidate.isHidden &&
          (!candidate.isDerived || candidate.type === "lookup") &&
          !(
            field &&
            candidate.tableName === field.tableName &&
            candidate.tableColumnName === field.tableColumnName
          )
      ) ?? []
  return targets
}

export function EidosFileLookupEditorPopover({
  field,
  fields,
  tables,
  open,
  embedded = false,
  onOpenChange,
  onSave,
}: {
  field: EidosFileFieldInfo | null
  fields: EidosFileFieldInfo[]
  tables: EidosFileTableSnapshot[]
  open: boolean
  embedded?: boolean
  onOpenChange: (open: boolean) => void
  onSave: (property: Record<string, unknown>) => Promise<void> | void
}) {
  const { translate: t } = useEidosFileUI()
  const [relationField, setRelationField] = useState("")
  const [targetField, setTargetField] = useState("")
  const [aggregate, setAggregate] = useState<EidosFileLookupAggregate>("first")
  const [saving, setSaving] = useState(false)
  useEidosFilePendingEdit(open || embedded || saving)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !field) return
    setRelationField(
      typeof field.property?.relationField === "string"
        ? field.property.relationField
        : ""
    )
    setTargetField(
      typeof field.property?.targetField === "string"
        ? field.property.targetField
        : ""
    )
    const savedAggregate = field.property?.aggregate
    setAggregate(
      AGGREGATES.some((candidate) => candidate.value === savedAggregate)
        ? (savedAggregate as EidosFileLookupAggregate)
        : "first"
    )
    setSaving(false)
    setError(null)
  }, [field, open])

  const relations = fields.filter((candidate) => candidate.type === "relation")
  const selectedRelation =
    relations.find((candidate) => candidate.id === relationField) ??
    relations[0]
  const targetTableId =
    typeof selectedRelation?.property?.targetTableId === "string"
      ? selectedRelation.property.targetTableId
      : undefined
  const targets = lookupTargetFields(tables, targetTableId, field)
  const selectedTarget =
    targets.find((candidate) => candidate.id === targetField) ??
    targets.find(isEidosFileRecordLabelField) ??
    targets[0]
  const aggregateSupported = selectedTarget
    ? eidosFileLookupAggregateSupportsTarget(aggregate, selectedTarget)
    : false

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedRelation || !selectedTarget || !aggregateSupported || saving) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSave({
        relationField: selectedRelation.id!,
        targetField: selectedTarget.id!,
        aggregate,
        displayType: eidosFileLookupDisplayType(aggregate, selectedTarget),
      })
      onOpenChange(false)
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : t("Unable to save lookup")
      )
    } finally {
      setSaving(false)
    }
  }

  const content = (
    <>
      <div className="eidos-field-form-heading">
        <h2 className="text-sm font-medium">{t("Edit lookup")}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t("Derive {name} through an existing relation.", {
            name: field?.name ?? t("a value"),
          })}
        </p>
      </div>
      <form onSubmit={(event) => void submit(event)}>
        <div className="eidos-field-inline-config">
          <SettingsRow label={t("Relation")}>
            <Select
              value={selectedRelation?.id ?? ""}
              disabled={saving}
              onValueChange={(value) => {
                setRelationField(value)
                setTargetField("")
              }}
            >
              <SelectTrigger
                aria-label={t("Relation")}
                className="eidos-view-settings-select-trigger h-7 w-fit"
              >
                <SelectValue placeholder={t("Choose a relation")} />
              </SelectTrigger>
              <SelectContent>
                {relations.map((relation) => (
                  <SelectItem key={relation.id!} value={relation.id!}>
                    <FieldChoiceLabel field={relation} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          <SettingsRow label={t("Target field")}>
            <Select
              value={selectedTarget?.id ?? ""}
              disabled={saving}
              onValueChange={setTargetField}
            >
              <SelectTrigger
                aria-label={t("Target field")}
                className="eidos-view-settings-select-trigger h-7 w-fit"
              >
                <SelectValue placeholder={t("Choose a target field")} />
              </SelectTrigger>
              <SelectContent>
                {targets.map((target) => (
                  <SelectItem key={target.id!} value={target.id!}>
                    <FieldChoiceLabel field={target} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          <SettingsRow label={t("Calculate")}>
            <Select
              value={aggregate}
              disabled={saving}
              onValueChange={(value) =>
                setAggregate(value as EidosFileLookupAggregate)
              }
            >
              <SelectTrigger
                aria-label={t("Calculate")}
                className="eidos-view-settings-select-trigger h-7 w-fit"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AGGREGATES.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    disabled={
                      !!selectedTarget &&
                      !eidosFileLookupAggregateSupportsTarget(
                        item.value,
                        selectedTarget
                      )
                    }
                  >
                    {t(item.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          {error ? (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="eidos-field-form-actions">
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            variant="ghost"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="submit"
            size="sm"
            className="h-7 text-xs"
            disabled={
              saving ||
              !selectedRelation ||
              !selectedTarget ||
              !aggregateSupported
            }
          >
            {saving ? t("Saving…") : t("Save lookup")}
          </Button>
        </div>
      </form>
    </>
  )
  if (embedded) return content
  return (
    <Popover open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <PopoverAnchor asChild>
        <span className="pointer-events-none fixed right-4 top-16 h-px w-px" />
      </PopoverAnchor>
      <PopoverContent
        align="end"
        side="bottom"
        className="eidos-settings-popover w-72 max-w-[calc(100vw-24px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-0"
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}
