import { useEidosFileUI } from "./context"
import { useEffect, useRef, useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import type {
  EidosFileFieldInfo,
  EidosFileSnapshot,
  EidosFileTableSnapshot,
} from "@eidos.space/eidos-file"
import type { EidosFileEditorDataSource } from "./data-source"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/adaptive-popover"
import { createEidosFileTableWithContent } from "./create-table-with-content"
import {
  eidosFileFieldKey,
  isEidosFileContentFieldEligible,
} from "./eidos-file-field-visibility"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"

declare global {
  interface Window {
    eidosManageTables?: (mode: "create" | "edit") => void
  }
}

type FieldChoice = {
  value: string
  label: string
  description?: string
  field?: EidosFileFieldInfo
}

function MobileTableFieldSelector({
  label,
  value,
  options,
  disabled,
  confirmLabel,
  onChange,
}: {
  label: string
  value: string
  options: FieldChoice[]
  disabled: boolean
  confirmLabel: string
  onChange(value: string): void
}) {
  const t = useEidosFileUI().translate
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    if (open) setDraft(value)
  }, [open, value])
  const selected = options.find((option) => option.value === value)
  const SelectedIcon = selected?.field
    ? eidosFileFieldTypeIcon(selected.field.type, "mobile")
    : null
  return (
    <div className="mobile-table-field">
      <span className="mobile-table-field-label">{label}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="mobile-table-selector"
            aria-label={label}
            aria-haspopup="dialog"
            disabled={disabled || !options.length}
          >
            {SelectedIcon ? (
              <SelectedIcon
                aria-hidden="true"
                className="mobile-table-selector-icon"
              />
            ) : null}
            <span className="mobile-table-selector-value">
              {selected?.label ?? t("Select")}
            </span>
            <ChevronDown
              aria-hidden="true"
              className="mobile-table-selector-chevron"
            />
          </button>
        </PopoverTrigger>
        <PopoverContent aria-label={label}>
          <div className="mobile-table-picker">
            <div
              className="mobile-table-picker-options"
              role="radiogroup"
              aria-label={label}
            >
              {options.map((option) => {
                const OptionIcon = option.field
                  ? eidosFileFieldTypeIcon(option.field.type, "mobile")
                  : null
                const current = draft === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={current}
                    className={
                      current
                        ? "mobile-table-picker-option is-selected"
                        : "mobile-table-picker-option"
                    }
                    disabled={disabled}
                    onClick={() => setDraft(option.value)}
                  >
                    <span className="mobile-table-picker-main">
                      {OptionIcon ? (
                        <OptionIcon
                          aria-hidden="true"
                          className="mobile-table-picker-icon"
                        />
                      ) : null}
                      <span className="mobile-table-picker-text">
                        <span className="mobile-table-picker-title">
                          {option.label}
                        </span>
                        {option.description ? (
                          <span className="mobile-table-picker-description">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    {current ? (
                      <Check
                        aria-hidden="true"
                        className="mobile-table-picker-check"
                      />
                    ) : null}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              className="mobile-table-picker-confirm"
              disabled={disabled}
              onClick={() => {
                onChange(draft)
                setOpen(false)
              }}
            >
              {confirmLabel}
            </button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

export function MobileTableSettings({
  source,
  table,
  onSnapshot,
  onSelect,
}: {
  source: EidosFileEditorDataSource
  table?: EidosFileTableSnapshot
  onSnapshot(snapshot: EidosFileSnapshot): void
  onSelect(id: string): void
}) {
  const t = useEidosFileUI().translate
  const [mode, setMode] = useState<"create" | "edit" | null>(null)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [label, setLabel] = useState("")
  const [contentField, setContentField] = useState("__none__")
  const [includeContent, setIncludeContent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const formRef = useRef<HTMLFormElement>(null)
  const pending = useRef(false)
  const current = useRef(table)
  current.current = table
  useEffect(() => {
    const open = (value: "create" | "edit") => {
      if (pending.current || (value === "edit" && !current.current)) return
      setMode(value)
      setIncludeContent(false)
      setError("")
      setName(value === "edit" ? (current.current?.table.name ?? "") : "")
      setDescription(
        value === "edit" ? (current.current?.table.description ?? "") : ""
      )
      setLabel(current.current?.fields.find((f) => f.isRecordLabel)?.id ?? "")
      setContentField(current.current?.table.contentFieldId ?? "__none__")
    }
    window.eidosManageTables = open
    return () => {
      if (window.eidosManageTables === open) delete window.eidosManageTables
    }
  }, [])
  useEffect(() => {
    if (!mode) return
    const form = formRef.current
    const sheet = form?.closest<HTMLElement>(".eidos-mobile-settings-sheet")
    const viewport = window.visualViewport
    if (!form || !sheet || !viewport) return
    let frame = 0
    const resize = () => {
      const inset =
        viewport.scale === 1
          ? Math.max(
              0,
              window.innerHeight - viewport.height - viewport.offsetTop
            )
          : 0
      if (inset > 0) {
        sheet.style.setProperty("--mobile-table-bottom-inset", `${inset}px`)
        sheet.style.setProperty(
          "--mobile-table-viewport-height",
          `${viewport.height}px`
        )
        sheet.dataset.mobileTableKeyboard = "true"
      } else {
        sheet.style.removeProperty("--mobile-table-bottom-inset")
        sheet.style.removeProperty("--mobile-table-viewport-height")
        delete sheet.dataset.mobileTableKeyboard
      }
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const input = document.activeElement
        if (
          !(input instanceof HTMLInputElement) &&
          !(input instanceof HTMLTextAreaElement)
        )
          return
        if (!form.contains(input)) return
        const body = form.querySelector<HTMLElement>(
          ".mobile-table-settings-scroll"
        )
        if (!body) return
        const visible = body.getBoundingClientRect()
        const rect = input.getBoundingClientRect()
        if (rect.top < visible.top) body.scrollTop += rect.top - visible.top
        else if (rect.bottom > visible.bottom)
          body.scrollTop += rect.bottom - visible.bottom
      })
    }
    resize()
    window.addEventListener("resize", resize)
    viewport.addEventListener("resize", resize)
    viewport.addEventListener("scroll", resize)
    return () => {
      window.removeEventListener("resize", resize)
      viewport.removeEventListener("resize", resize)
      viewport.removeEventListener("scroll", resize)
      cancelAnimationFrame(frame)
      sheet.style.removeProperty("--mobile-table-bottom-inset")
      sheet.style.removeProperty("--mobile-table-viewport-height")
      delete sheet.dataset.mobileTableKeyboard
    }
  }, [mode])
  const labelOptions: FieldChoice[] = table
    ? table.fields
        .filter((f) => f.type !== "lookup" && f.valueKind !== "system")
        .map((f) => ({
          value: eidosFileFieldKey(f),
          label: f.name,
          field: f,
        }))
    : []
  const contentOptions: FieldChoice[] = table
    ? [
        ...table.fields
          .filter(isEidosFileContentFieldEligible)
          .map((field) => ({
            value: eidosFileFieldKey(field),
            label: field.name,
            description:
              eidosFileFieldKey(field) === contentField
                ? t("Markdown body · edited in record details")
                : undefined,
            field,
          })),
        {
          value: "__none__",
          label: t("No content field"),
          description: t("Record details show no body editor"),
        },
      ]
    : []
  const contentHintField = table?.fields.find(
    (f) => eidosFileFieldKey(f) === contentField
  )
  return (
    <Popover
      open={mode !== null}
      onOpenChange={(open) => {
        if (!open && !pending.current) setMode(null)
      }}
    >
      <PopoverContent
        aria-label={mode === "create" ? t("New table") : t("Table settings")}
      >
        <form
          ref={formRef}
          className="mobile-table-settings"
          onSubmit={async (event) => {
            event.preventDefault()
            if (pending.current || !name.trim()) return
            pending.current = true
            setBusy(true)
            setError("")
            try {
              if (mode === "create") {
                const before = await source.getSnapshot()
                const snapshot = await createEidosFileTableWithContent(
                  source,
                  {
                    name: name.trim(),
                    description: description.trim() || undefined,
                    fields: [
                      { name: t("Title"), type: "text", isRecordLabel: true },
                    ],
                  },
                  includeContent ? t("Content") : undefined
                )
                onSnapshot(snapshot)
                const added = snapshot.tables.find(
                  (t) =>
                    !before.tables.some((old) => old.table.id === t.table.id)
                )
                if (added) onSelect(added.table.id)
              } else if (table) {
                onSnapshot(
                  await source.updateTable(table.table.id, {
                    name: name.trim(),
                    description: description.trim() || null,
                    contentFieldId:
                      contentField === "__none__" ? null : contentField,
                    ...(label ? { recordLabelFieldId: label } : {}),
                  })
                )
              }
              setMode(null)
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause))
            } finally {
              pending.current = false
              setBusy(false)
            }
          }}
        >
          <div className="mobile-table-settings-scroll">
            {error && <p role="alert">{error}</p>}
            <label className="mobile-table-field">
              <span className="mobile-table-field-label">
                {t("Table name")}
              </span>
              <input
                aria-label={t("Table name")}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("For example: Projects")}
              />
            </label>
            <label className="mobile-table-field">
              <span className="mobile-table-field-label">
                {t("Description")}
              </span>
              <textarea
                aria-label={t("Table description")}
                value={description}
                disabled={busy}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder={t("Optional")}
              />
            </label>
            {mode === "create" && (
              <>
                <label className="mobile-table-content-option">
                  <input
                    type="checkbox"
                    checked={includeContent}
                    disabled={busy}
                    onChange={(event) =>
                      setIncludeContent(event.target.checked)
                    }
                  />
                  {t("Include Markdown content")}
                </label>
                <p className="mobile-table-hint">
                  {t(
                    "Adds a Text field for record content. You can change the Content field in Table settings at any time."
                  )}
                </p>
              </>
            )}
            {mode === "edit" && table && (
              <>
                <MobileTableFieldSelector
                  label={t("Record title field")}
                  value={label}
                  options={labelOptions}
                  disabled={busy}
                  confirmLabel={t("Confirm")}
                  onChange={setLabel}
                />
                <MobileTableFieldSelector
                  label={t("Content field")}
                  value={contentField}
                  options={contentOptions}
                  disabled={busy}
                  confirmLabel={t("Confirm")}
                  onChange={setContentField}
                />
                {contentHintField ? (
                  <p className="mobile-table-hint">
                    {t(
                      "Open records as pages and render {field} as editable Markdown.",
                      { field: contentHintField.name }
                    )}
                  </p>
                ) : null}
              </>
            )}
          </div>
          <div className="mobile-table-save-bar">
            <button
              type="submit"
              disabled={busy || !name.trim()}
              className="mobile-table-save"
            >
              {busy
                ? t("Saving…")
                : mode === "create"
                  ? t("Create table")
                  : t("Save table")}
            </button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
