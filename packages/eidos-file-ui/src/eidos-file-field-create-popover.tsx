import { FormulaSaveHint, guardFormulaEscape } from "./formula-editor-chrome"
import {
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react"
import { FieldChoiceLabel } from "./field-settings"
import { SettingsBack, SettingsInfo } from "./ui/settings"
import { ArrowLeft } from "lucide-react"
import {
  eidosFileLookupAggregateSupportsTarget,
  eidosFileLookupDisplayType,
  type CreateEidosFileFieldInput,
  type EidosFileFormulaResultType,
  type EidosFileFormulaPreview,
  type EidosFileFormulaPreviewInput,
  type EidosFileLookupAggregate,
  type EidosFileTableSnapshot,
} from "@eidos.space/eidos-file"

import {
  DEFAULT_BASE_NUMBER_PROPERTY,
  type EidosFileNumberProperty,
  type EidosFileSelectOption,
} from "./eidos-file-field-properties"
import { useEidosFileUI } from "./context"
import {
  columnNameFor,
  fieldNameTaken,
  nextFieldName,
  isFieldNameConflict,
} from "./eidos-file-field-column-name"
import { cn } from "./lib/cn"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import { isEidosFileRecordLabelField } from "./eidos-file-field-visibility"
import {
  EidosFileFieldTypeIcon,
  EidosFileFieldTypePicker,
  EIDOS_FILE_FIELD_TYPE_OPTIONS,
  type EidosFileCreatableFieldType,
} from "./eidos-file-field-type-picker"
import { EidosFileFormulaComposer } from "./eidos-file-formula-composer"
import { EidosFileNumberPropertiesEditor } from "./eidos-file-number-properties-editor"
import { EidosFileTemporalDefaultEditor } from "./eidos-file-temporal-default-editor"
import { EidosFileOptionsEditor } from "./eidos-file-select-options-editor"
import {
  Popover as AdaptivePopover,
  PopoverContent as AdaptivePopoverContent,
} from "./ui/adaptive-popover"
import {
  Button,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "./ui/primitives"

const LOOKUP_AGGREGATES: Array<{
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

export interface EidosFileFieldInsertAnchor {
  columnIndex: number
  getBoundingClientRect: () => DOMRect
}

function FieldCreateSettingRow({
  children,
  description,
  htmlFor,
  label,
  name,
}: {
  children: React.ReactNode
  description?: string
  htmlFor?: string
  label: string
  name: string
}) {
  return (
    <div
      className="eidos-field-property-row text-xs"
      data-eidos-file-field-create-row={name}
    >
      <div className="flex min-w-0 shrink-0 items-center gap-1">
        {htmlFor ? (
          <label className="eidos-field-property-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="eidos-field-property-label">{label}</span>
        )}
        {description ? <SettingsInfo description={description} /> : null}
      </div>
      <div className="flex min-w-0 justify-end">{children}</div>
    </div>
  )
}

export interface EidosFileFieldCreatePopoverProps {
  insertAnchor?: Pick<Element, "getBoundingClientRect">
  title?: string
  description?: string
  open: boolean
  embedded?: boolean
  configureType?: EidosFileCreatableFieldType
  onChooseType?: (type: EidosFileCreatableFieldType) => void
  onOpenChange: (open: boolean) => void
  table: EidosFileTableSnapshot
  tables: EidosFileTableSnapshot[]
  disabled?: boolean
  allowedTypes?: readonly EidosFileCreatableFieldType[]
  onCreate: (field: CreateEidosFileFieldInput) => Promise<void> | void
  /** Open a dedicated formula editor with the current field name. */
  onChooseFormula?: (name: string) => void
  onPreviewFormula?: (
    input: EidosFileFormulaPreviewInput
  ) => Promise<EidosFileFormulaPreview>
}

export function EidosFileFieldCreatePopover({
  insertAnchor,
  title,
  description,
  open,
  embedded = false,
  configureType,
  onChooseType,
  onOpenChange,
  table,
  tables,
  disabled = false,
  allowedTypes,
  onCreate,
  onChooseFormula,
  onPreviewFormula,
}: EidosFileFieldCreatePopoverProps) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const mobile = embedded && interactionMode === "mobile"
  const [name, setName] = useState("")
  const [nameIsAutomatic, setNameIsAutomatic] = useState(false)
  const [fieldType, setFieldType] =
    useState<EidosFileCreatableFieldType>("text")
  const [options, setOptions] = useState<EidosFileSelectOption[]>([])
  const [temporalDefault, setTemporalDefault] = useState<"now" | null>(null)
  const [numberProperty, setNumberProperty] = useState<EidosFileNumberProperty>(
    () => ({ ...DEFAULT_BASE_NUMBER_PROPERTY })
  )
  const [targetTableId, setTargetTableId] = useState("")
  const [multiple, setMultiple] = useState(true)
  const [formula, setFormula] = useState("")
  const [editingFormula, setEditingFormula] = useState(false)
  const [formulaPage, setFormulaPage] = useState<HTMLDivElement | null>(null)
  const [formulaDisplayType, setFormulaDisplayType] =
    useState<EidosFileFormulaResultType>("text")
  const [formulaValid, setFormulaValid] = useState(false)
  const [lookupRelationField, setLookupRelationField] = useState("")
  const [lookupTargetField, setLookupTargetField] = useState("")
  const [lookupAggregate, setLookupAggregate] =
    useState<EidosFileLookupAggregate>("first")
  const [configuring, setConfiguring] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEidosFilePendingEdit(open || embedded || submitting)
  const saving = useRef(false)
  const formRef = useRef<HTMLFormElement>(null)
  const nameId = useId()
  const relationTables = tables.filter(
    (candidate) =>
      candidate.table.settings?.tableType !== "virtual" &&
      !candidate.table.settings?.vtabModule
  )
  const supportsRelations =
    table.table.settings?.tableType !== "virtual" &&
    !table.table.settings?.vtabModule
  const availableTypes = useMemo(
    () =>
      supportsRelations
        ? allowedTypes
        : (
            allowedTypes ??
            EIDOS_FILE_FIELD_TYPE_OPTIONS.map((option) => option.value)
          ).filter((type) => type !== "relation" && type !== "lookup"),
    [allowedTypes, supportsRelations]
  )
  const initialFieldType =
    configureType ??
    (availableTypes?.includes("text")
      ? "text"
      : (availableTypes?.[0] ?? "text"))

  // The host can publish a new table snapshot while the form is open.
  useLayoutEffect(() => {
    if (!open) return
    setConfiguring(Boolean(configureType))
    const option = EIDOS_FILE_FIELD_TYPE_OPTIONS.find(
      (item) => item.value === configureType
    )
    const automatic = Boolean(mobile && onChooseType && option)
    setName(
      automatic && option ? nextFieldName(t(option.label), table.fields) : ""
    )
    setNameIsAutomatic(automatic)
    setFieldType(initialFieldType)
    setOptions([])
    setTemporalDefault(null)
    setNumberProperty({ ...DEFAULT_BASE_NUMBER_PROPERTY })
    setTargetTableId("")
    setMultiple(true)
    setFormula("")
    setEditingFormula(automatic && configureType === "formula")
    setFormulaDisplayType("text")
    setFormulaValid(false)
    setLookupRelationField("")
    setLookupTargetField("")
    setLookupAggregate("first")
    setSubmitting(false)
    setError(null)
  }, [configureType, initialFieldType, open, table.table.id])

  useEffect(() => {
    if (!mobile || !open) return
    const surface = editingFormula ? formulaPage : formRef.current
    const viewport = window.visualViewport
    const sheet = surface?.closest<HTMLElement>(".eidos-mobile-settings-sheet")
    if (!surface || !viewport || !sheet) return
    let frame = 0
    // Some WebViews resize only the visual viewport when the keyboard opens.
    const resize = () => {
      const inset =
        viewport.scale === 1
          ? Math.max(
              0,
              window.innerHeight - viewport.height - viewport.offsetTop
            )
          : 0
      if (inset > 0) {
        sheet.style.setProperty("--field-create-bottom-inset", `${inset}px`)
        sheet.style.setProperty(
          "--field-create-viewport-height",
          `${viewport.height}px`
        )
      } else {
        sheet.style.removeProperty("--field-create-bottom-inset")
        sheet.style.removeProperty("--field-create-viewport-height")
      }
      cancelAnimationFrame(frame)
      if (!editingFormula || viewport.scale !== 1) return
      frame = requestAnimationFrame(() => {
        const input = document.activeElement
        if (!(input instanceof HTMLTextAreaElement) || !surface.contains(input))
          return
        const body = input.closest<HTMLElement>(".eidos-mobile-settings-body")
        const status = surface.querySelector("[data-eidos-file-formula-status]")
        if (!body || !status) return
        const visible = body.getBoundingClientRect()
        const expression = input.getBoundingClientRect()
        const statusBottom = status.getBoundingClientRect().bottom
        const bottom =
          statusBottom - expression.top <= visible.height
            ? statusBottom
            : expression.bottom
        if (expression.top < visible.top)
          body.scrollTop += expression.top - visible.top
        else if (bottom > visible.bottom)
          body.scrollTop += bottom - visible.bottom
      })
    }
    resize()
    // WKWebView can resize the layout viewport after the keyboard has
    // already resized the visual viewport. Drop the interim inset then.
    window.addEventListener("resize", resize)
    viewport.addEventListener("resize", resize)
    viewport.addEventListener("scroll", resize)
    return () => {
      window.removeEventListener("resize", resize)
      viewport.removeEventListener("resize", resize)
      viewport.removeEventListener("scroll", resize)
      cancelAnimationFrame(frame)
      sheet.style.removeProperty("--field-create-bottom-inset")
      sheet.style.removeProperty("--field-create-viewport-height")
    }
  }, [mobile, open, configuring, editingFormula, formulaPage])

  const columnName = useMemo(
    () => columnNameFor(name.trim() || "field", table.fields),
    [name, table.fields]
  )
  const targetTable = targetTableId
    ? relationTables.find((candidate) => candidate.table.id === targetTableId)
    : (relationTables.find(
        (candidate) => candidate.table.id !== table.table.id
      ) ?? (supportsRelations ? table : undefined))
  const relationFields = table.fields.filter(
    (field) => field.type === "relation"
  )
  const selectedRelation =
    relationFields.find((field) => field.id === lookupRelationField) ??
    relationFields[0]
  const lookupTargetTableId =
    typeof selectedRelation?.property?.targetTableId === "string"
      ? selectedRelation.property.targetTableId
      : undefined
  const lookupTargetFields = (
    lookupTargetTableId
      ? (tables.find((candidate) => candidate.table.id === lookupTargetTableId)
          ?.fields ?? [])
      : []
  ).filter(
    (field) => !field.isHidden && (!field.isDerived || field.type === "lookup")
  )
  const selectedLookupTarget =
    lookupTargetFields.find((field) => field.id === lookupTargetField) ??
    lookupTargetFields.find(isEidosFileRecordLabelField) ??
    lookupTargetFields[0]
  const lookupAggregateSupported = selectedLookupTarget
    ? eidosFileLookupAggregateSupportsTarget(
        lookupAggregate,
        selectedLookupTarget
      )
    : false
  const nameConflict = fieldNameTaken(name, table.fields)
  const conflictMessage = t(
    "A field with this name already exists. Choose another name."
  )
  const busy = disabled || submitting
  const canSubmitType = !availableTypes || availableTypes.includes(fieldType)

  const submit = async (
    event?: FormEvent,
    type = fieldType,
    defaultName = name
  ) => {
    event?.preventDefault()
    const trimmedName = defaultName.trim()
    if (
      !trimmedName ||
      busy ||
      saving.current ||
      !canSubmitType ||
      nameConflict
    )
      return
    let field: CreateEidosFileFieldInput
    if (type === "relation") {
      if (!targetTable) return
      field = {
        name: trimmedName,
        columnName: columnNameFor(trimmedName, table.fields),
        type: "relation",
        property: {
          targetTableId: targetTable.table.id,
          multiple,
          cardinality: multiple ? "many" : "one",
          onDelete: "restrict",
        },
      }
    } else if (type === "formula") {
      if (!formula.trim() || !formulaValid) return
      field = {
        name: trimmedName,
        columnName: columnNameFor(trimmedName, table.fields),
        type: "formula",
        property: {
          formula: formula.trim(),
          displayType: formulaDisplayType,
        },
      }
    } else if (type === "lookup") {
      if (
        !selectedRelation ||
        !selectedLookupTarget ||
        !lookupAggregateSupported
      ) {
        return
      }
      field = {
        name: trimmedName,
        columnName: columnNameFor(trimmedName, table.fields),
        type: "lookup",
        property: {
          relationField: selectedRelation.id!,
          targetField: selectedLookupTarget.id!,
          aggregate: lookupAggregate,
          displayType: eidosFileLookupDisplayType(
            lookupAggregate,
            selectedLookupTarget
          ),
        },
      }
    } else {
      field = {
        name: trimmedName,
        columnName: columnNameFor(trimmedName, table.fields),
        type,
        ...(type === "select" || type === "multi-select"
          ? {
              property: { options },
              ...(type === "multi-select"
                ? { storageCodec: "json_array" as const }
                : {}),
            }
          : type === "number"
            ? { property: numberProperty }
            : (type === "date" || type === "datetime") &&
                temporalDefault === "now" &&
                table.temporalDefaultsVersion === 1
              ? { property: { defaultValue: temporalDefault } }
              : {}),
      }
    }
    saving.current = true
    setSubmitting(true)
    setError(null)
    try {
      await onCreate(field)
      onOpenChange(false)
    } catch (creationError) {
      setError(
        isFieldNameConflict(creationError)
          ? conflictMessage
          : creationError instanceof Error
            ? creationError.message
            : t("Unable to create field")
      )
    } finally {
      saving.current = false
      setSubmitting(false)
    }
  }

  const finishFormula = () => {
    const active = document.activeElement
    if (active instanceof HTMLElement && formulaPage?.contains(active))
      active.blur()
    setEditingFormula(false)
  }
  const formulaComposer = (
    <EidosFileFormulaComposer
      field={null}
      fields={table.fields}
      name={name.trim() || t("Formula")}
      columnName={columnName}
      formula={formula}
      displayType={formulaDisplayType}
      onFormulaChange={(value) => {
        setFormula(value)
        setError(null)
      }}
      onDisplayTypeChange={setFormulaDisplayType}
      onPreview={onPreviewFormula}
      onValidityChange={setFormulaValid}
      onEscape={mobile ? finishFormula : () => onOpenChange(false)}
      onSaveShortcut={
        mobile ? finishFormula : () => formRef.current?.requestSubmit()
      }
      disabled={busy}
    />
  )
  const content = (
    <>
      {!mobile ? (
        <header className="eidos-field-settings-header">
          <SettingsBack
            disabled={busy}
            onBack={() => {
              if (nameIsAutomatic) setName("")
              setNameIsAutomatic(false)
              setError(null)
              setConfiguring(false)
            }}
          />
          <h2 className="truncate">{title ?? t("New field")}</h2>
          <SettingsInfo
            description={
              description ??
              t("Add a stored, related, or computed field to {table}.", {
                table: table.table.name,
              })
            }
          />
        </header>
      ) : null}
      <form
        ref={formRef}
        className={mobile ? "eidos-mobile-field-create-form" : undefined}
        data-create-type={mobile ? fieldType : undefined}
        onSubmit={(event) => void submit(event)}
      >
        <div
          className={cn(
            mobile
              ? "grid gap-4 px-4 py-3 eidos-mobile-field-create-body"
              : "eidos-field-inline-config eidos-field-create-body"
          )}
        >
          <FieldCreateSettingRow
            description={t("Used as the field name in tables and forms.")}
            htmlFor={nameId}
            label={mobile ? t("Field name") : t("Name")}
            name="name"
          >
            <Input
              id={nameId}
              aria-invalid={nameConflict || undefined}
              aria-describedby={nameConflict ? `${nameId}-error` : undefined}
              value={name}
              autoFocus={!mobile}
              disabled={busy}
              placeholder={mobile ? t("Field name") : t("Status")}
              onFocus={(event) => {
                if (mobile && nameIsAutomatic) event.currentTarget.select()
              }}
              className="eidos-field-property-control h-7 min-w-0 text-right text-xs"
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
                setNameIsAutomatic(false)
              }}
            />
          </FieldCreateSettingRow>
          {nameConflict && (
            <p
              id={`${nameId}-error`}
              className="px-3 pb-1 text-right text-xs text-destructive"
              role="alert"
            >
              {conflictMessage}
            </p>
          )}
          <FieldCreateSettingRow label={t("Type")} name="type">
            <EidosFileFieldTypePicker
              value={fieldType}
              compact
              onChange={(type) => {
                if (type === "formula" && onChooseFormula) {
                  onChooseFormula(
                    !name.trim() || nameIsAutomatic
                      ? nextFieldName(t("Formula"), table.fields)
                      : name
                  )
                  return
                }
                setError(null)
                setFieldType(type)
                if (mobile && type === "formula") setEditingFormula(true)
                if (!name.trim() || nameIsAutomatic) {
                  const option = EIDOS_FILE_FIELD_TYPE_OPTIONS.find(
                    (option) => option.value === type
                  )
                  if (option) {
                    setName(
                      nextFieldName(
                        type === "lookup" ? t("Lookup") : t(option.label),
                        table.fields
                      )
                    )
                    setNameIsAutomatic(true)
                  }
                }
              }}
              allowedTypes={availableTypes}
              disabled={busy}
            />
          </FieldCreateSettingRow>
          <div className={mobile ? "contents" : "eidos-field-specific"}>
            {fieldType === "select" || fieldType === "multi-select" ? (
              <EidosFileOptionsEditor
                options={options}
                mobileDraft={
                  mobile ? (onChooseType ? "sheet" : "page") : undefined
                }
                disabled={busy}
                onChange={setOptions}
                className="border-t-0 pt-0"
              />
            ) : null}
            {(fieldType === "date" || fieldType === "datetime") &&
            table.temporalDefaultsVersion === 1 ? (
              <EidosFileTemporalDefaultEditor
                type={fieldType}
                value={temporalDefault}
                disabled={busy}
                onChange={setTemporalDefault}
              />
            ) : null}
            {fieldType === "number" ? (
              <EidosFileNumberPropertiesEditor
                property={numberProperty}
                disabled={busy}
                onChange={setNumberProperty}
                className="border-t-0 pt-0"
              />
            ) : null}
          </div>
          {fieldType === "relation" ? (
            <div className={mobile ? "grid gap-2" : "eidos-field-specific"}>
              <FieldCreateSettingRow
                description={t(
                  "Related rows use the target table’s Record Label Field."
                )}
                label={t("Related table")}
                name="relation-table"
              >
                <Select
                  value={targetTable?.table.id ?? ""}
                  disabled={busy}
                  onValueChange={(value) => {
                    setTargetTableId(value)
                  }}
                >
                  <SelectTrigger
                    aria-label={t("Related table")}
                    className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs"
                  >
                    <SelectValue placeholder={t("Choose a table")} />
                  </SelectTrigger>
                  <SelectContent>
                    {relationTables.map((candidate) => (
                      <SelectItem
                        key={candidate.table.id}
                        value={candidate.table.id}
                      >
                        {candidate.table.name}
                        {candidate.table.id === table.table.id
                          ? t(" (this table)")
                          : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldCreateSettingRow>
              <FieldCreateSettingRow
                description={t("Relation values stay ordered in a JSON array.")}
                label={t("Allow multiple records")}
                name="relation-multiple"
              >
                <Switch
                  checked={multiple}
                  disabled={busy}
                  aria-label={t("Allow multiple related records")}
                  onCheckedChange={setMultiple}
                />
              </FieldCreateSettingRow>
            </div>
          ) : null}
          {fieldType === "formula" ? (
            mobile ? (
              <div className={mobile ? "grid gap-2" : "eidos-field-specific"}>
                {formula.trim() ? (
                  <code className="break-words text-xs text-muted-foreground">
                    {formula}
                  </code>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setEditingFormula(true)}
                >
                  {t("Edit formula")}
                </Button>
              </div>
            ) : (
              <div className="-mx-3 border-t">{formulaComposer}</div>
            )
          ) : null}
          {fieldType === "lookup" ? (
            <div className={mobile ? "grid gap-2" : "eidos-field-specific"}>
              <FieldCreateSettingRow
                label={t("Relation")}
                name="lookup-relation"
              >
                <Select
                  value={selectedRelation?.id ?? ""}
                  disabled={busy}
                  onValueChange={(value) => {
                    setLookupRelationField(value)
                    setLookupTargetField("")
                  }}
                >
                  <SelectTrigger
                    aria-label={t("Relation")}
                    className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs"
                  >
                    <SelectValue placeholder={t("Choose a relation")} />
                  </SelectTrigger>
                  <SelectContent>
                    {relationFields.map((candidate) => (
                      <SelectItem key={candidate.id!} value={candidate.id!}>
                        <FieldChoiceLabel field={candidate} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldCreateSettingRow>
              <FieldCreateSettingRow
                label={t("Target field")}
                name="lookup-target"
              >
                <Select
                  value={selectedLookupTarget?.id ?? ""}
                  disabled={busy}
                  onValueChange={setLookupTargetField}
                >
                  <SelectTrigger
                    aria-label={t("Target field")}
                    className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs"
                  >
                    <SelectValue placeholder={t("Choose a target field")} />
                  </SelectTrigger>
                  <SelectContent>
                    {lookupTargetFields.map((candidate) => (
                      <SelectItem key={candidate.id!} value={candidate.id!}>
                        <FieldChoiceLabel field={candidate} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldCreateSettingRow>
              <FieldCreateSettingRow
                label={t("Calculate")}
                name="lookup-calculate"
              >
                <Select
                  value={lookupAggregate}
                  disabled={busy}
                  onValueChange={(value) =>
                    setLookupAggregate(value as EidosFileLookupAggregate)
                  }
                >
                  <SelectTrigger
                    aria-label={t("Calculate")}
                    className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LOOKUP_AGGREGATES.map((aggregate) => (
                      <SelectItem
                        key={aggregate.value}
                        value={aggregate.value}
                        disabled={
                          !!selectedLookupTarget &&
                          !eidosFileLookupAggregateSupportsTarget(
                            aggregate.value,
                            selectedLookupTarget
                          )
                        }
                      >
                        {t(aggregate.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldCreateSettingRow>
              {relationFields.length === 0 ? (
                <p className="text-[11px] leading-4 text-muted-foreground">
                  {t("Add a Relation field before creating a Lookup.")}
                </p>
              ) : null}
            </div>
          ) : null}
          {error && !nameConflict ? (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div
          className={cn(
            mobile
              ? "flex shrink-0 items-center justify-end gap-2 border-t bg-popover px-4 py-2.5"
              : "eidos-field-form-actions"
          )}
        >
          {fieldType === "formula" && <FormulaSaveHint />}
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="submit"
            disabled={
              busy ||
              nameConflict ||
              !canSubmitType ||
              !name.trim() ||
              (fieldType === "relation" && !targetTable) ||
              (fieldType === "formula" && (!formula.trim() || !formulaValid)) ||
              (fieldType === "lookup" &&
                (!selectedRelation ||
                  !selectedLookupTarget ||
                  !lookupAggregateSupported))
            }
          >
            {submitting ? t("Creating…") : t("Create field")}
          </Button>
        </div>
      </form>
      {mobile && fieldType === "formula" ? (
        <AdaptivePopover
          open={editingFormula}
          onOpenChange={(next) => {
            if (!next) finishFormula()
          }}
        >
          <AdaptivePopoverContent
            ref={setFormulaPage}
            forceMount
            aria-label={t("Edit formula")}
            mobileHeader={
              <header>
                <button
                  type="button"
                  aria-label={t("Back")}
                  onClick={finishFormula}
                >
                  <ArrowLeft size={20} />
                </button>
                <h2 tabIndex={-1}>{t("Edit formula")}</h2>
                <button
                  type="button"
                  data-eidos-mobile-formula-done=""
                  onClick={finishFormula}
                >
                  {t("Done")}
                </button>
              </header>
            }
          >
            <div
              data-eidos-mobile-formula-editor={editingFormula ? "" : undefined}
            >
              {formulaComposer}
            </div>
          </AdaptivePopoverContent>
        </AdaptivePopover>
      ) : null}
    </>
  )
  const picker = configuring ? (
    content
  ) : (
    <EidosFileFieldCreatePicker
      name={name}
      setName={(value) => {
        setName(value)
        setError(null)
      }}
      availableTypes={availableTypes}
      autoFocus={!mobile}
      typeOnly={mobile && !!onChooseType}
      busy={busy}
      error={nameConflict ? conflictMessage : error}
      onChoose={(type, suggestedName) => {
        if (mobile && onChooseType) return onChooseType(type)
        const fieldName =
          name.trim() || nextFieldName(suggestedName, table.fields)
        if (type === "formula" && onChooseFormula) {
          onChooseFormula(fieldName)
          return
        }
        if (type === "formula" || type === "relation" || type === "lookup") {
          setNameIsAutomatic(!name.trim())
          setName(fieldName)
          setFieldType(type)
          setConfiguring(true)
          if (mobile && type === "formula") setEditingFormula(true)
        } else {
          void submit(undefined, type, fieldName)
        }
      }}
    />
  )
  if (embedded) return picker
  return (
    <Popover
      key={insertAnchor ? "grid" : "toolbar"}
      open={open}
      onOpenChange={onOpenChange}
    >
      {insertAnchor ? (
        <PopoverAnchor virtualRef={{ current: insertAnchor }} />
      ) : (
        <PopoverAnchor asChild>
          <span
            className="pointer-events-none absolute inset-0"
            aria-hidden="true"
          />
        </PopoverAnchor>
      )}
      <PopoverContent
        data-eidos-file-field-create="true"
        onEscapeKeyDown={
          configuring && fieldType === "formula"
            ? guardFormulaEscape
            : undefined
        }
        align={insertAnchor ? "start" : "end"}
        side="bottom"
        sideOffset={insertAnchor ? 0 : undefined}
        updatePositionStrategy={insertAnchor ? "always" : undefined}
        className={
          configuring && fieldType === "formula"
            ? "max-h-[var(--radix-popover-content-available-height)] w-[600px] max-w-[calc(100vw-24px)] overflow-y-auto p-0"
            : "eidos-settings-popover max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-24px)] overflow-y-auto p-0"
        }
      >
        {picker}
      </PopoverContent>
    </Popover>
  )
}

const mobileFirstTypes: readonly EidosFileCreatableFieldType[] = [
  "text",
  "number",
  "select",
  "multi-select",
  "date",
  "relation",
  "file",
]
const mobileTypeOptions = [
  ...mobileFirstTypes.flatMap((type) =>
    EIDOS_FILE_FIELD_TYPE_OPTIONS.filter((option) => option.value === type)
  ),
  ...EIDOS_FILE_FIELD_TYPE_OPTIONS.filter(
    (option) => !mobileFirstTypes.includes(option.value)
  ),
]

export function EidosFileFieldCreatePicker({
  name,
  setName,
  availableTypes,
  autoFocus = true,
  typeOnly = false,
  busy,
  error,
  onChoose,
}: {
  name: string
  setName(value: string): void
  availableTypes?: readonly EidosFileCreatableFieldType[]
  autoFocus?: boolean
  typeOnly?: boolean
  busy: boolean
  error: string | null
  onChoose(type: EidosFileCreatableFieldType, name: string): void
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <div className="grid" data-type-only={typeOnly || undefined}>
      {!typeOnly && (
        <Input
          className="eidos-field-create-name-input h-9 rounded-none border-0 border-b px-2 shadow-none focus-visible:ring-0"
          autoFocus={autoFocus}
          aria-label={t("Name")}
          placeholder={t("Field name")}
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
      )}
      <div
        className="grid grid-cols-2 gap-0.5 overflow-y-auto p-1 max-h-[min(55vh,22rem)]"
        role="group"
        aria-label={t("Type")}
      >
        {(typeOnly ? mobileTypeOptions : EIDOS_FILE_FIELD_TYPE_OPTIONS)
          .filter(
            ({ value }) => !availableTypes || availableTypes.includes(value)
          )
          .map(({ value, label }) => (
            <Button
              type="button"
              key={value}
              variant="ghost"
              disabled={busy}
              className="eidos-editor-label h-7 min-w-0 justify-start gap-2 px-1.5 font-normal hover:bg-editor-hover"
              data-eidos-file-field-type={value}
              onClick={() =>
                onChoose(
                  value,
                  name.trim() || (value === "lookup" ? t("Lookup") : t(label))
                )
              }
            >
              <EidosFileFieldTypeIcon
                type={value}
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="truncate">{t(label)}</span>
            </Button>
          ))}
      </div>
      {error && (
        <p role="alert" className="px-3 pb-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
