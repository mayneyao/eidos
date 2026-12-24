import { MobilePropertySegments } from "./mobile-property-segments"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileOptionValueChange,
  EidosFileTableSnapshot,
  MutableEidosFileFieldType,
  UpdateEidosFileFieldInput,
} from "@eidos.space/eidos-file"
import {
  eidosFileFieldConversionMayRequireLossyConfirmation,
  MUTABLE_BASE_FIELD_TYPES,
} from "@eidos.space/eidos-file"
import { LoaderCircle, X } from "lucide-react"

import {
  FieldChoiceLabel,
  FieldSettingsBody,
  FieldDeleteAction,
} from "./field-settings"
import { SettingsInfo } from "./ui/settings"
import { Button, Input, ScrollArea } from "./ui/primitives"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"

import { useEidosFileUI } from "./context"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import {
  eidosFileFieldTypeLabel,
  eidosFileFieldTypeOptions,
  eidosFileFieldTypeIcon,
  EidosFileFieldTypeIcon,
} from "./eidos-file-field-type-picker"
import {
  eidosFileFieldDisplaysUrl,
  eidosFileNumberProperty,
  eidosFileUrlDisplaysImage,
} from "./eidos-file-field-properties"
import { isEidosFileRecordLabelField } from "./eidos-file-field-visibility"
import { EidosFileNumberPropertiesEditor } from "./eidos-file-number-properties-editor"
import { EidosFileTemporalDefaultEditor } from "./eidos-file-temporal-default-editor"
import { EidosFileSelectOptionsEditor } from "./eidos-file-select-options-editor"
import {
  EidosFileSchemaImpactRequiredError,
  type EidosFileSchemaImpact,
} from "./schema-impact-confirmation"

const LOOKUP_AGGREGATE_LABELS: Record<string, string> = {
  first: "First value",
  values: "All values",
  count: "Count",
  sum: "Sum",
  average: "Average",
  min: "Minimum",
  max: "Maximum",
}

type EidosFileFieldPropertyPanelProps = {
  field: EidosFileFieldInfo
  tables?: readonly EidosFileTableSnapshot[]
  disabled: boolean
  deferName?: boolean
  onClose: () => void
  onUpdate: (
    field: EidosFileFieldInfo,
    changes: UpdateEidosFileFieldInput
  ) => Promise<void> | void
  onDelete: (field: EidosFileFieldInfo) => void
  onEditFormula?: (field: EidosFileFieldInfo) => void
  onEditLookup?: (field: EidosFileFieldInfo) => void
}

/** Shared mutation and confirmation controls; each surface owns its navigation. */
export function useEidosFileFieldPropertyControls({
  field,
  tables = [],
  deferName = false,
  disabled,
  onUpdate,
  onEditFormula,
  onEditLookup,
}: Pick<
  EidosFileFieldPropertyPanelProps,
  | "field"
  | "tables"
  | "deferName"
  | "disabled"
  | "onUpdate"
  | "onEditFormula"
  | "onEditLookup"
>) {
  const { translate: t, interactionMode } = useEidosFileUI()
  useEidosFilePendingEdit(true)
  const [name, setName] = useState(field.name)
  const [pendingType, setPendingType] =
    useState<MutableEidosFileFieldType | null>(null)
  const [applyingType, setApplyingType] = useState(false)
  const [typeImpact, setTypeImpact] = useState<EidosFileSchemaImpact | null>(
    null
  )
  const [pendingUpdate, setPendingUpdate] = useState(false)
  const pendingUpdateRef = useRef(false)
  const skipNameCommitRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const nameId = useId()
  const systemReadOnly =
    field.valueKind === "system" ||
    field.settings?.isSystem === true ||
    field.settings?.readOnly === true
  const nameReadOnly =
    systemReadOnly ||
    tables.some(
      (table) =>
        table.table.id === field.tableId &&
        table.table.settings?.tableType === "virtual"
    )
  const numberProperty = useMemo(() => eidosFileNumberProperty(field), [field])
  const urlDisplaysImage = eidosFileUrlDisplaysImage(field)
  const mutable =
    field.valueKind === "source" &&
    field.settings?.isSystem !== true &&
    field.settings?.readOnly !== true &&
    field.type !== "file" &&
    MUTABLE_BASE_FIELD_TYPES.some((type) => type === field.type)
  const mutableTypes = MUTABLE_BASE_FIELD_TYPES.filter(
    (type) => type !== "file"
  )
  const mutableTypeOptions = eidosFileFieldTypeOptions(mutableTypes)
  const conversionMayChangeValues =
    pendingType !== null &&
    eidosFileFieldConversionMayRequireLossyConfirmation(field.type, pendingType)
  const currentTable = tables.find(
    (candidate) => candidate.table.id === field.tableId
  )
  const relationTargetTableId =
    typeof field.property?.targetTableId === "string"
      ? field.property.targetTableId
      : null
  const relationTargetTable = tables.find(
    (candidate) => candidate.table.id === relationTargetTableId
  )
  const lookupRelationId =
    typeof field.property?.relationField === "string"
      ? field.property.relationField
      : null
  const lookupRelation = currentTable?.fields.find(
    (candidate) => candidate.id === lookupRelationId
  )
  const lookupTargetTableId =
    typeof lookupRelation?.property?.targetTableId === "string"
      ? lookupRelation.property.targetTableId
      : null
  const lookupTargetTable = tables.find(
    (candidate) => candidate.table.id === lookupTargetTableId
  )
  const lookupTargetId =
    typeof field.property?.targetField === "string"
      ? field.property.targetField
      : null
  const lookupTarget = lookupTargetTable?.fields.find(
    (candidate) => candidate.id === lookupTargetId
  )
  const isRecordLabel = isEidosFileRecordLabelField(field)
  const FieldTypeIcon = eidosFileFieldTypeIcon(
    field.type,
    deferName ? undefined : interactionMode
  )
  const fieldTypeLabel =
    eidosFileFieldTypeLabel(field.type) ?? field.type.replace(/-/g, " ")

  useEffect(
    () => setName(field.name),
    [field.name, field.tableColumnName, field.tableName]
  )
  useEffect(() => {
    setPendingType(null)
    setTypeImpact(null)
    setError(null)
  }, [field.tableColumnName, field.tableName, field.type])

  const update = async (changes: UpdateEidosFileFieldInput) => {
    if (pendingUpdateRef.current) {
      throw new Error(t("A field update is already in progress"))
    }
    pendingUpdateRef.current = true
    setPendingUpdate(true)
    setError(null)
    try {
      await onUpdate(field, changes)
    } catch (updateError) {
      if (updateError instanceof EidosFileSchemaImpactRequiredError) {
        setError(null)
      } else {
        setError(
          updateError instanceof Error
            ? updateError.message
            : t("Unable to update field")
        )
      }
      throw updateError
    } finally {
      pendingUpdateRef.current = false
      setPendingUpdate(false)
    }
  }
  const busy = disabled || pendingUpdate

  const saveName = () => {
    if (nameReadOnly) {
      setName(field.name)
      setError(null)
      return
    }
    if (skipNameCommitRef.current) {
      skipNameCommitRef.current = false
      return
    }
    const next = name.trim()
    if (!next) {
      setName(field.name)
      setError(null)
      return
    }
    if (next !== field.name) {
      void update({ name: next }).catch(() => undefined)
    }
  }

  const saveProperty = (property: Record<string, unknown>) =>
    update({ property })
  const saveOptionsProperty = async (
    property: Record<string, unknown>,
    optionValueChanges?: EidosFileOptionValueChange[]
  ) => {
    const options = Array.isArray(property.options)
      ? property.options.flatMap((option) => {
          if (!option || Array.isArray(option) || typeof option !== "object") {
            return []
          }
          const candidate = option as Record<string, unknown>
          const name =
            typeof candidate.name === "string"
              ? candidate.name
              : typeof candidate.value === "string"
                ? candidate.value
                : null
          if (name === null) return []
          const next = { ...candidate }
          delete next.value
          return [
            {
              ...next,
              name,
              color:
                typeof candidate.color === "string"
                  ? candidate.color
                  : "default",
            },
          ]
        })
      : undefined
    const changes: UpdateEidosFileFieldInput = {
      property: options ? { ...property, options } : property,
      ...(optionValueChanges ? { optionValueChanges, confirmLossy: true } : {}),
    }
    await update(changes)
  }

  const cancelType = () => {
    setPendingType(null)
    setTypeImpact(null)
    setError(null)
  }
  const applyType = async () => {
    if (!pendingType || pendingType === field.type) return
    setApplyingType(true)
    try {
      await update({
        type: pendingType,
        ...(typeImpact ||
        (pendingType !== "checkbox" && conversionMayChangeValues)
          ? { confirmLossy: true }
          : {}),
      })
      setPendingType(null)
      setTypeImpact(null)
    } catch (error) {
      if (error instanceof EidosFileSchemaImpactRequiredError)
        setTypeImpact(error.impact)
      // The pending type and local error remain available for an in-place retry.
    } finally {
      setApplyingType(false)
    }
  }

  const nameControl = (
    <>
      <label className="eidos-field-property-row text-xs" htmlFor={nameId}>
        <span className="eidos-field-property-label">
          {t(deferName ? "Field name" : "Name")}
        </span>
        <Input
          id={nameId}
          value={name}
          disabled={busy || nameReadOnly}
          className="eidos-field-property-control h-7 text-xs"
          onChange={(event) => setName(event.target.value)}
          onBlur={deferName ? undefined : saveName}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === "Enter") {
              event.preventDefault()
              event.currentTarget.blur()
            }
            if (event.key === "Escape") {
              skipNameCommitRef.current = true
              setName(field.name)
              setError(null)
              event.currentTarget.blur()
            }
          }}
        />
      </label>
    </>
  )
  const typeControl =
    deferName && !mutable ? (
      <div className="mobile-property-info">
        <span>{t("Field type")}</span>
        <strong>
          {field.type === "file"
            ? t("Attachment")
            : field.type === "lookup"
              ? t("Lookup summary")
              : t(fieldTypeLabel)}
        </strong>
      </div>
    ) : (
      <>
        <label className="eidos-field-property-row text-xs">
          <span className="eidos-field-property-label">
            {deferName && FieldTypeIcon && <FieldTypeIcon className="size-4" />}
            {t(deferName ? "Field type" : mutable ? "Change type" : "Type")}
          </span>
          {mutable ? (
            <Select
              value={pendingType ?? field.type}
              disabled={busy || applyingType}
              onValueChange={(type) => {
                setError(null)
                setTypeImpact(null)
                setPendingType(type as MutableEidosFileFieldType)
              }}
            >
              <SelectTrigger className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {mutableTypeOptions.map((option) => (
                  <SelectItem
                    key={option.value}
                    value={option.value}
                    data-eidos-file-field-type={option.value}
                  >
                    <span className="flex items-center gap-2">
                      <EidosFileFieldTypeIcon
                        type={option.value}
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <span>{t(option.label)}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div className="flex h-7 items-center gap-2 px-1 text-muted-foreground">
              {FieldTypeIcon ? (
                <FieldTypeIcon
                  aria-hidden="true"
                  data-eidos-file-field-type-icon={field.type}
                  className="size-4 shrink-0"
                />
              ) : null}
              <span className="truncate">{t(fieldTypeLabel)}</span>
            </div>
          )}
        </label>
        {!deferName && pendingType && pendingType !== field.type ? (
          <div className="grid gap-2 rounded bg-muted/25 p-2">
            {typeImpact?.valueChanges.find(
              (change) => change.code === "null-to-false"
            ) ? (
              <p className="text-xs font-medium" role="status">
                {t(
                  "{count} empty cells in this column will become unchecked.",
                  {
                    count: typeImpact.valueChanges.find(
                      (change) => change.code === "null-to-false"
                    )!.rows,
                  }
                )}
              </p>
            ) : null}
            <p className="text-[11px] leading-4 text-muted-foreground">
              {conversionMayChangeValues
                ? t(
                    "Some values may be shortened or changed. If conversion fails, no data is changed."
                  )
                : t(
                    "Existing values will be converted in place. If a value does not fit, the field remains unchanged."
                  )}
            </p>
            <div className="flex justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                disabled={busy || applyingType}
                onClick={cancelType}
              >
                {t("Cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 text-xs"
                disabled={busy || applyingType}
                onClick={() => void applyType()}
              >
                {applyingType
                  ? t("Converting…")
                  : typeImpact?.classification === "explicit-lossy" ||
                      (pendingType !== "checkbox" && conversionMayChangeValues)
                    ? t("Convert anyway")
                    : t("Apply type")}
              </Button>
            </div>
          </div>
        ) : null}
      </>
    )
  const optionsControl = (
    <>
      {field.type === "select" || field.type === "multi-select" ? (
        <EidosFileSelectOptionsEditor
          mobilePage={deferName}
          field={field}
          disabled={busy}
          onChange={saveOptionsProperty}
        />
      ) : null}
    </>
  )
  const changeUrlDisplay = (value: string) => {
    const property = { ...(field.property ?? {}) }
    const previousDisplay = property.display
    const display: Record<string, unknown> =
      typeof previousDisplay === "object" &&
      previousDisplay !== null &&
      !Array.isArray(previousDisplay)
        ? { ...previousDisplay }
        : {}
    if (value === "image") display.kind = "image"
    else delete display.kind
    if (Object.keys(display).length > 0) property.display = display
    else delete property.display
    void saveProperty(property).catch(() => undefined)
  }
  const settingsControl = (
    <>
      {(field.type === "date" || field.type === "datetime") &&
      mutable &&
      field.settings?.writable !== false &&
      tables.some(
        (table) =>
          table.table.id === field.tableId &&
          table.temporalDefaultsVersion === 1
      ) ? (
        deferName ? (
          <>
            <MobilePropertySegments
              label={t("New record default")}
              choices={
                [
                  ["none", t("None")],
                  ["now", t(field.type === "date" ? "Today" : "Current time")],
                ] as const
              }
              value={field.property?.defaultValue === "now" ? "now" : "none"}
              disabled={busy}
              onChange={(value) =>
                void saveProperty({
                  ...field.property,
                  defaultValue: value === "now" ? "now" : null,
                }).catch(() => undefined)
              }
            />
            <p className="mobile-property-hint">
              {field.property?.defaultValue === "now"
                ? t(
                    "Filled when a record is created. You can edit or clear it."
                  )
                : t("New records have no default value for this field.")}
            </p>
          </>
        ) : (
          <EidosFileTemporalDefaultEditor
            type={field.type}
            value={field.property?.defaultValue === "now" ? "now" : null}
            disabled={busy}
            onChange={(value) => {
              void saveProperty({
                ...(field.property ?? {}),
                defaultValue: value,
              }).catch(() => undefined)
            }}
          />
        )
      ) : null}
      {field.type === "number" ? (
        <EidosFileNumberPropertiesEditor
          segmented={deferName}
          property={numberProperty}
          disabled={busy}
          onChange={saveProperty}
        />
      ) : null}
      {eidosFileFieldDisplaysUrl(field) ? (
        deferName ? (
          <MobilePropertySegments
            label={t("Show as")}
            choices={
              [
                ["link", t("Link")],
                ["image", t("Image")],
              ] as const
            }
            disabled={busy}
            value={urlDisplaysImage ? "image" : "link"}
            onChange={changeUrlDisplay}
          />
        ) : (
          <div className="eidos-field-property-row">
            <span className="eidos-field-property-label flex items-center gap-1">
              {t("Display as")}
              {urlDisplaysImage ? (
                <SettingsInfo
                  description={t(
                    "Images load when visible, if allowed by this app."
                  )}
                />
              ) : null}
            </span>
            <Select
              value={urlDisplaysImage ? "image" : "link"}
              disabled={busy}
              onValueChange={changeUrlDisplay}
            >
              <SelectTrigger
                className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs"
                aria-label={t("Display as")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="link">{t("Link")}</SelectItem>
                <SelectItem value="image">{t("Image")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )
      ) : null}
      {field.type === "formula" && onEditFormula ? (
        <section className="eidos-field-property-row text-xs">
          <span className="eidos-field-property-label">{t("Formula")}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="eidos-field-property-control h-7 justify-end gap-2 text-xs font-normal hover:bg-editor-hover"
            disabled={busy}
            onClick={() => onEditFormula(field)}
          >
            <EidosFileFieldTypeIcon
              type="formula"
              className="size-4 text-muted-foreground"
            />
            {t("Edit formula")}
          </Button>
        </section>
      ) : null}
      {field.type === "lookup" && onEditLookup ? (
        <section className="grid gap-1 text-xs">
          <div className="eidos-field-property-row">
            <span className="eidos-field-property-label">{t("Lookup")}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="eidos-field-property-control h-7 justify-end gap-2 text-xs font-normal hover:bg-editor-hover"
              disabled={busy}
              onClick={() => onEditLookup(field)}
            >
              <EidosFileFieldTypeIcon
                type="lookup"
                className="size-4 text-muted-foreground"
              />
              {t("Edit lookup")}
            </Button>
          </div>
          <dl
            className="grid gap-1 text-[11px] leading-4"
            data-eidos-file-lookup-summary
          >
            <div className="eidos-field-property-row">
              <dt className="eidos-field-property-label">{t("Relation")}</dt>
              <dd className="truncate text-right font-medium">
                {lookupRelation?.name ?? t("Relation unavailable")}
              </dd>
            </div>
            <div className="eidos-field-property-row">
              <dt className="eidos-field-property-label">
                {t("Target field")}
              </dt>
              <dd className="truncate text-right font-medium">
                {lookupTarget?.name ?? t("Field unavailable")}
              </dd>
            </div>
            <div className="eidos-field-property-row">
              <dt className="eidos-field-property-label">{t("Calculate")}</dt>
              <dd className="truncate text-right font-medium">
                {t(
                  LOOKUP_AGGREGATE_LABELS[
                    String(field.property?.aggregate ?? "first")
                  ] ?? "First value"
                )}
              </dd>
            </div>
          </dl>
        </section>
      ) : null}
      {field.type === "relation" && !deferName ? (
        <section className="grid gap-1" data-eidos-file-relation-summary>
          <div className="eidos-field-property-row text-[11px] leading-4">
            <span className="eidos-field-property-label">
              {t("Related table")}
            </span>
            <span className="truncate text-right font-medium">
              {relationTargetTable?.table.name ?? t("Table unavailable")}
            </span>
          </div>
          <div className="eidos-field-property-row text-[11px] leading-4">
            <span className="eidos-field-property-label">{t("Relation")}</span>
            <span className="text-right text-muted-foreground">
              {field.property?.cardinality === "one" ||
              field.property?.multiple === false
                ? t("Links to one record")
                : t("Links to multiple records")}
            </span>
          </div>
        </section>
      ) : null}
    </>
  )
  return {
    name,
    nameReadOnly,
    pendingType,
    applyType,
    cancelType,
    typeImpact,
    applyingType,
    nameControl,
    typeControl,
    optionsControl,
    settingsControl,
    error,
    busy,
    pendingUpdate,
    pendingUpdateRef,
    isRecordLabel,
  }
}

export function EidosFileFieldPropertyPanel(
  props: EidosFileFieldPropertyPanelProps
) {
  const { field, onClose, onDelete } = props
  const { translate: t } = useEidosFileUI()
  const controls = useEidosFileFieldPropertyControls(props)
  const { error, pendingUpdate, pendingUpdateRef } = controls
  return (
    <aside
      className="eidos-file-detail-panel flex h-full flex-col border-l bg-background"
      data-eidos-file-detail-panel="field"
      aria-label={t("Field properties for {name}", { name: field.name })}
      aria-busy={pendingUpdate ? "true" : undefined}
    >
      <header className="flex min-h-9 items-center gap-2 px-3 py-1">
        <div className="eidos-editor-label flex min-w-0 flex-1 items-center gap-2">
          <h2 className="shrink-0 text-sm font-medium">{t("Edit property")}</h2>
          <FieldChoiceLabel field={field} />
        </div>
        {pendingUpdate ? (
          <LoaderCircle className="h-3.5 w-3.5 animate-spin text-muted-foreground motion-reduce:animate-none" />
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label={t("Close field properties")}
          disabled={pendingUpdate}
          onClick={() => {
            if (!pendingUpdateRef.current) onClose()
          }}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </header>
      {error ? (
        <p
          className="border-b bg-destructive/5 px-3 py-2 text-xs leading-4 text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      <ScrollArea className="min-h-0 flex-1">
        <FieldSettingsBody controls={controls} />
      </ScrollArea>
      <FieldDeleteAction
        field={field}
        controls={controls}
        onDelete={() => onDelete(field)}
      />
    </aside>
  )
}
