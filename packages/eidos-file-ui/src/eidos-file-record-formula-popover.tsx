import {
  FormulaHeading,
  FormulaSaveHint,
  guardFormulaEscape,
} from "./formula-editor-chrome"
import { useCallback, useId, useRef, useState, type RefObject } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileFormulaPreview,
  EidosFileFormulaPreviewInput,
  EidosFileFormulaResultType,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import {
  columnNameFor,
  fieldNameTaken,
  isFieldNameConflict,
} from "./eidos-file-field-column-name"
import {
  EidosFileFormulaComposer,
  type EidosFileFormulaInputRef,
} from "./eidos-file-formula-composer"
import {
  Button,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "./ui/primitives"

const DISPLAY_TYPES: readonly EidosFileFormulaResultType[] = [
  "text",
  "number",
  "integer",
  "checkbox",
  "date",
  "datetime",
  "url",
]

interface FormulaDraft {
  name: string
  columnName: string
  property: { formula: string; displayType: EidosFileFormulaResultType }
}

export function EidosFileRecordFormulaPopover({
  anchor,
  field,
  fields,
  initialName,
  rowId,
  disabled,
  onClose,
  onCloseFocus,
  onPreview,
  onSave,
}: {
  anchor: RefObject<HTMLElement>
  field: EidosFileFieldInfo | null
  fields: EidosFileFieldInfo[]
  initialName: string
  rowId: string
  disabled: boolean
  onClose: () => void
  onCloseFocus: (restore: boolean) => void
  onPreview?: (
    input: EidosFileFormulaPreviewInput
  ) => Promise<EidosFileFormulaPreview>
  onSave: (draft: FormulaDraft) => Promise<void>
}) {
  const { translate: t } = useEidosFileUI()
  const nameId = useId()
  const titleId = useId()
  const descriptionId = useId()
  const editor = useRef<EidosFileFormulaInputRef>(null)
  const interactedOutside = useRef(false)
  const saving = useRef(false)
  const [name, setName] = useState(initialName)
  const [formula, setFormula] = useState(
    typeof field?.property?.formula === "string" ? field.property.formula : ""
  )
  const [displayType, setDisplayType] = useState(
    DISPLAY_TYPES.find((type) => type === field?.property?.displayType) ??
      "text"
  )
  const [valid, setValid] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const columnName =
    field?.tableColumnName ?? columnNameFor(name.trim() || "formula", fields)
  const nameConflict = !field && fieldNameTaken(name, fields)
  const conflictMessage = t(
    "A field with this name already exists. Choose another name."
  )
  const canSave = Boolean(
    !nameConflict && name.trim() && formula.trim() && valid && !disabled
  )
  const preview = useCallback(
    (input: EidosFileFormulaPreviewInput) =>
      onPreview!({ ...input, ...(rowId ? { rowIds: [rowId] } : {}) }),
    [onPreview, rowId]
  )
  const close = () => {
    if (!saving.current) onClose()
  }
  const save = async () => {
    if (!canSave || saving.current) return
    saving.current = true
    setSubmitting(true)
    setError(null)
    try {
      await onSave({
        name: name.trim(),
        columnName,
        property: { formula: formula.trim(), displayType },
      })
      onClose()
    } catch (cause) {
      setError(
        !field && isFieldNameConflict(cause)
          ? conflictMessage
          : cause instanceof Error
            ? cause.message
            : t("Unable to save formula")
      )
    } finally {
      saving.current = false
      setSubmitting(false)
    }
  }

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        data-eidos-file-record-formula-popover={field ? "edit" : "create"}
        align="start"
        side="bottom"
        sideOffset={2}
        collisionPadding={12}
        aria-labelledby={titleId}
        aria-describedby={rowId ? descriptionId : undefined}
        onEscapeKeyDown={guardFormulaEscape}
        className="grid max-h-[var(--radix-popover-content-available-height)] w-[600px] max-w-[calc(100vw-24px)] grid-rows-[minmax(0,1fr)] overflow-hidden p-0"
        onInteractOutside={(event) => {
          if (saving.current) event.preventDefault()
          else interactedOutside.current = true
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          editor.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onCloseFocus(!interactedOutside.current)
        }}
      >
        <form
          className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_auto]"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <FormulaHeading
            name={field?.name}
            titleId={titleId}
            descriptionId={descriptionId}
            currentRecord={Boolean(rowId)}
          />
          <div className="min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain">
            {!field ? (
              <label
                htmlFor={nameId}
                className="flex items-center gap-3 px-3 pt-3 text-xs font-medium"
              >
                {t("Name")}
                <Input
                  id={nameId}
                  aria-invalid={nameConflict || undefined}
                  aria-describedby={
                    nameConflict ? `${nameId}-error` : undefined
                  }
                  className="w-full max-w-64"
                  value={name}
                  disabled={submitting || disabled}
                  onChange={(event) => {
                    setName(event.target.value)
                    setError(null)
                  }}
                />
              </label>
            ) : null}
            {nameConflict && (
              <p
                role="alert"
                id={`${nameId}-error`}
                className="px-3 pt-1 text-xs text-destructive"
              >
                {conflictMessage}
              </p>
            )}
            <EidosFileFormulaComposer
              field={field}
              fields={fields}
              name={name}
              columnName={columnName}
              formula={formula}
              displayType={displayType}
              editorRef={editor}
              onFormulaChange={(next) => {
                setFormula(next)
                setError(null)
              }}
              onDisplayTypeChange={(next) => {
                setDisplayType(next)
                setError(null)
              }}
              onPreview={onPreview ? preview : undefined}
              onValidityChange={setValid}
              onEscape={close}
              onSaveShortcut={() => void save()}
              disabled={submitting || disabled}
            />
          </div>
          <footer className="eidos-field-form-actions flex-col">
            {error && !nameConflict ? (
              <p role="alert" className="break-words text-xs text-destructive">
                {error}
              </p>
            ) : null}
            <div className="flex w-full flex-wrap items-center justify-end gap-2">
              <FormulaSaveHint />
              <Button
                type="button"
                variant="ghost"
                disabled={submitting}
                onClick={close}
              >
                {t("Cancel")}
              </Button>
              <Button type="submit" disabled={submitting || !canSave}>
                {t(field ? "Save" : "Create field")}
              </Button>
            </div>
          </footer>
        </form>
      </PopoverContent>
    </Popover>
  )
}
