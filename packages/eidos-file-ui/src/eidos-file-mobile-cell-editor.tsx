import { MobilePopoverLayer } from "./ui/mobile-layer"
import { useContext, useRef, useState, type ComponentProps } from "react"
import { Dialog } from "radix-ui"
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Search,
  Square,
  SquareCheck,
  Minus,
  Star,
  X,
} from "lucide-react"
import {
  decodeEidosFileMultiSelectValues,
  encodeEidosFileMultiSelectValues,
  type EidosFileFieldInfo,
  type EidosFileRow,
  type EidosFileSqlPrimitive,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import {
  eidosFileSelectOptions,
  type EidosFileSelectOption,
} from "./eidos-file-field-properties"
import { EidosFileRecordFieldEditor } from "./eidos-file-record-field-editor"
import { SelectOptionItem } from "./ui/select-option-item"
import { EidosFileRecordRelationEditor } from "./eidos-file-record-relation-editor"
import { EidosFileRecordAttachmentEditor } from "./eidos-file-record-attachment-editor"
import {
  eidosFileFieldTypeIcon,
  eidosFileFieldTypeLabel,
} from "./eidos-file-field-type-picker"
import { MobileDateEditor } from "./mobile-date-editor"

/** Touch editor; writes still go through the Grid's canonical mutation path. */
export function EidosFileMobileCellEditor({
  field,
  recordTitle,
  row,
  onSave,
  onClose,
  fields = [],
  onMove,
  onSearchRelation,
  onImportFiles,
  onImportDroppedFiles,
  onCreateOptions,
  relationPreview,
  quickSelect = false,
  readOnly = false,
}: {
  field: EidosFileFieldInfo
  recordTitle?: string
  quickSelect?: boolean
  readOnly?: boolean
  row: EidosFileRow
  fields?: EidosFileFieldInfo[]
  onMove?(field: EidosFileFieldInfo, row: EidosFileRow): void
  onClose(): void
  onCreateOptions?(options: EidosFileSelectOption[]): Promise<void>
  onSearchRelation?: ComponentProps<
    typeof EidosFileRecordRelationEditor
  >["onSearch"]
  onImportFiles?: ComponentProps<
    typeof EidosFileRecordAttachmentEditor
  >["onImportFiles"]
  onImportDroppedFiles?: ComponentProps<
    typeof EidosFileRecordAttachmentEditor
  >["onImportDroppedFiles"]
} & (
  | { relationPreview: true; onSave?: never }
  | {
      relationPreview?: false
      onSave(value: EidosFileSqlPrimitive): Promise<void | EidosFileRow>
    }
)) {
  const { themeName, translate: t } = useEidosFileUI()
  const parentLayer = useContext(MobilePopoverLayer)
  const [draft, setDraft] = useState(row)
  const draftRef = useRef(row)
  const contentRef = useRef<HTMLDivElement>(null)
  const saving = useRef(false)
  const fieldCommitRef = useRef<(() => boolean) | null>(null)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState("")
  const [integerError, setIntegerError] = useState(false)
  const [search, setSearch] = useState("")
  const change = async (value: EidosFileSqlPrimitive) => {
    if (readOnly) return
    draftRef.current = { ...draftRef.current, [field.tableColumnName]: value }
    setDraft(draftRef.current)
  }
  const index = fields.findIndex((item) => item.id === field.id)
  const previous = fields[index - 1]
  const next = index < 0 ? undefined : fields[index + 1]
  const finish = async (destination?: EidosFileFieldInfo) => {
    if (saving.current || importing) return
    saving.current = true
    // Android date controls can blur without delivering React's focusout event.
    // Explicitly validate/commit the current draft before dismissing the sheet.
    if (fieldCommitRef.current?.() === false) {
      saving.current = false
      return
    }
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur()
    // Blur validates and commits text/date drafts before the sheet is dismissed.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    if (contentRef.current?.querySelector('[aria-invalid="true"]')) {
      saving.current = false
      return
    }
    setBusy(true)
    setError("")
    try {
      const value = draftRef.current[
        field.tableColumnName
      ] as EidosFileSqlPrimitive
      const saved =
        !relationPreview &&
        !readOnly &&
        !Object.is(value, row[field.tableColumnName])
          ? await onSave(value)
          : undefined
      if (destination && onMove) onMove(destination, saved ?? draftRef.current)
      else onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const isSelect = field.type === "select" || field.type === "multi-select"
  const [options, setOptions] = useState(() => eidosFileSelectOptions(field))
  const instantRelation =
    quickSelect &&
    field.type === "relation" &&
    field.property?.multiple === false &&
    !!onSearchRelation &&
    !readOnly
  const quick =
    instantRelation ||
    (quickSelect &&
      field.type === "select" &&
      !readOnly &&
      options.length > 0 &&
      !onCreateOptions)
  const scalar = ["text", "number", "integer", "url"].includes(field.type)
  const dateInput = field.type === "date" || field.type === "datetime"
  const relation = field.type === "relation" && !!onSearchRelation
  const page =
    (relationPreview || recordTitle !== undefined) &&
    !quick &&
    (scalar ||
      dateInput ||
      relation ||
      field.type === "file" ||
      isSelect ||
      field.type === "rating" ||
      field.type === "checkbox")
  const [resetKey, setResetKey] = useState(0)
  const choice =
    !quick &&
    (page || isSelect || field.type === "rating" || field.type === "checkbox")
  const ratingMax =
    typeof field.settings?.max === "number" ? field.settings.max : 5
  const compactInput = scalar && !page
  const footerAction =
    compactInput || choice || dateInput || field.type === "file"
  const showConfirm =
    footerAction &&
    (page ||
      field.type !== "file" ||
      !Object.is(draft[field.tableColumnName], row[field.tableColumnName]))
  const FieldIcon = eidosFileFieldTypeIcon(field.type)
  const newOption = search.trim()
  const canCreate =
    Boolean(onCreateOptions) &&
    newOption.length > 0 &&
    !options.some(
      (option) =>
        option.value.toLocaleLowerCase() === newOption.toLocaleLowerCase()
    )
  const raw = draft[field.tableColumnName]
  const selected =
    field.type === "multi-select"
      ? decodeEidosFileMultiSelectValues(typeof raw === "string" ? raw : null)
      : typeof raw === "string" && raw
        ? [raw]
        : []
  const setSelected = (values: string[]) =>
    void change(
      field.type === "multi-select"
        ? encodeEidosFileMultiSelectValues(values)
        : (values[0] ?? null)
    )
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) void finish()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          style={relationPreview ? { zIndex: parentLayer + 10 } : undefined}
          className="eidos-mobile-cell-backdrop"
        />
        <Dialog.Content
          ref={contentRef}
          style={relationPreview ? { zIndex: parentLayer + 11 } : undefined}
          data-eidos-file-root=""
          data-theme={themeName}
          className="eidos-file-root eidos-mobile-cell-sheet"
          data-relation-preview={relationPreview || undefined}
          data-cell-kind={field.type}
          data-choice-page={page || undefined}
          data-quick-select={quick || undefined}
          data-footer-action={footerAction || undefined}
          data-compact-input={compactInput || undefined}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            const textInput =
              !page && scalar
                ? contentRef.current?.querySelector<
                    HTMLInputElement | HTMLTextAreaElement
                  >("input, textarea")
                : null
            if (textInput) textInput.focus()
            else contentRef.current?.focus()
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            if (page) {
              if (!saving.current && !importing) onClose()
              return
            }
            void finish()
          }}
        >
          {page ? (
            <>
              <header>
                <button
                  aria-label={t("Cancel")}
                  disabled={busy || importing}
                  onClick={onClose}
                >
                  <ArrowLeft size={20} />
                </button>
                <Dialog.Title>
                  {relationPreview
                    ? t("Try linking records")
                    : t("Edit field value")}
                </Dialog.Title>
              </header>
              <div className="mobile-choice-context">
                {FieldIcon && <FieldIcon aria-hidden="true" />}
                <div>
                  <strong>{field.name}</strong>
                  <span>
                    {relationPreview ? (
                      t("Changes here are not saved.")
                    ) : (
                      <>
                        {recordTitle} ·{" "}
                        {field.type === "file"
                          ? t("Attachment")
                          : t(
                              eidosFileFieldTypeLabel(field.type) ?? field.type
                            )}
                      </>
                    )}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="eidos-mobile-sheet-handle" aria-hidden="true" />
              <header>
                <button
                  aria-label={t("Cancel")}
                  disabled={busy}
                  onClick={onClose}
                >
                  <X size={20} />
                </button>
                <Dialog.Title>{field.name}</Dialog.Title>
                {!quick && !footerAction && (
                  <button
                    aria-label={t("Done")}
                    disabled={busy}
                    onClick={() => void finish()}
                  >
                    <Check size={20} />
                  </button>
                )}
              </header>
            </>
          )}
          {!quick && onMove && (previous || next) && (
            <div className="mobile-cell-neighbors">
              {previous && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void finish(previous)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  <span>{previous.name}</span>
                </button>
              )}
              {next && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void finish(next)}
                >
                  <span>{next.name}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          <div className="eidos-mobile-cell-body">
            {dateInput ? (
              <MobileDateEditor
                key={resetKey}
                fullPage={page}
                value={resetKey ? null : row[field.tableColumnName]}
                datetime={field.type === "datetime"}
                disabled={busy}
                commitRef={fieldCommitRef}
                onChange={change}
              />
            ) : field.type === "checkbox" ? (
              <>
                <div
                  className="eidos-mobile-option-list"
                  role="group"
                  aria-label={field.name}
                >
                  {[
                    { value: 1, label: t("Checked") },
                    { value: 0, label: t("Unchecked") },
                    ...(field.nullable !== false
                      ? [{ value: null, label: t("Empty") }]
                      : []),
                  ].map((option) => (
                    <button
                      key={option.label}
                      disabled={busy}
                      aria-pressed={
                        option.value === null
                          ? raw == null
                          : raw != null && Number(raw) === option.value
                      }
                      onClick={() => void change(option.value)}
                    >
                      <span className="mobile-checkbox-caption">
                        {option.value === 1 ? (
                          <SquareCheck size={17} />
                        ) : option.value === 0 ? (
                          <Square size={17} />
                        ) : (
                          <Minus size={17} />
                        )}
                        {option.label}
                      </span>
                      {(option.value === null
                        ? raw == null
                        : raw != null && Number(raw) === option.value) && (
                        <Check size={18} />
                      )}
                    </button>
                  ))}
                </div>
                {page && field.nullable !== false && (
                  <p className="mobile-text-help">
                    {t("Unchecked is false. Empty removes the value.")}
                  </p>
                )}
              </>
            ) : field.type === "rating" ? (
              <div>
                <div
                  className="mobile-rating-stars"
                  role="group"
                  aria-label={field.name}
                >
                  {Array.from(
                    {
                      length: ratingMax,
                    },
                    (_, index) => index + 1
                  ).map((value) => (
                    <button
                      key={value}
                      data-filled={Number(raw) >= value}
                      disabled={busy}
                      aria-label={t("Rate {value}", { value })}
                      aria-pressed={Number(raw) === value && raw != null}
                      onClick={() => void change(value)}
                    >
                      <Star
                        size={32}
                        fill={Number(raw) >= value ? "currentColor" : "none"}
                      />
                    </button>
                  ))}
                </div>
                <div className="mobile-rating-summary">
                  <span>{page ? t("Current rating") : t("Rating")}</span>
                  <strong>
                    {raw == null ? t("Empty") : `${raw} / ${ratingMax}`}
                  </strong>
                </div>
                <button
                  className="mobile-rating-zero"
                  disabled={busy || readOnly}
                  aria-pressed={raw === 0}
                  onClick={() => void change(0)}
                >
                  {page ? t("Set to zero") : t("Rate {value}", { value: 0 })}
                </button>
              </div>
            ) : isSelect ? (
              <>
                {(!quick || options.length > 7) && (
                  <label className="mobile-choice-search">
                    <Search size={18} aria-hidden="true" />
                    <input
                      className="eidos-mobile-option-search"
                      aria-label={t("Search...")}
                      placeholder={
                        onCreateOptions
                          ? t("Search or create an option…")
                          : t("Search...")
                      }
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </label>
                )}
                {selected.length > 0 &&
                  (field.type === "multi-select" ||
                    search !== "" ||
                    !options.some((option) =>
                      selected.includes(option.value)
                    )) && (
                    <div className="eidos-mobile-selected-options">
                      {selected.map((value) => {
                        const option = options.find(
                          (option) => option.value === value
                        )
                        return (
                          <button
                            key={value}
                            onClick={() => {
                              setSelected(
                                selected.filter((item) => item !== value)
                              )
                              if (quick) void finish()
                            }}
                            disabled={busy}
                          >
                            <SelectOptionItem
                              theme={themeName}
                              option={
                                option ?? { name: value, color: "default" }
                              }
                            />
                            <X size={16} aria-label={t("Remove")} />
                          </button>
                        )
                      })}
                    </div>
                  )}
                <div
                  className="eidos-mobile-option-list"
                  role="group"
                  aria-label={field.name}
                >
                  {options
                    .filter((option) =>
                      option.name
                        .toLocaleLowerCase()
                        .includes(search.toLocaleLowerCase())
                    )
                    .map((option) => (
                      <button
                        key={option.value}
                        disabled={busy}
                        aria-pressed={selected.includes(option.value)}
                        onClick={() => {
                          if (quick) {
                            if (saving.current) return
                            setSelected(
                              selected.includes(option.value)
                                ? []
                                : [option.value]
                            )
                            void finish()
                            return
                          }
                          setSelected(
                            field.type === "select"
                              ? [option.value]
                              : selected.includes(option.value)
                                ? selected.filter(
                                    (value) => value !== option.value
                                  )
                                : [...selected, option.value]
                          )
                        }}
                      >
                        <SelectOptionItem theme={themeName} option={option} />
                        {selected.includes(option.value) && <Check size={18} />}
                      </button>
                    ))}
                  {canCreate && (
                    <button
                      disabled={busy}
                      onClick={async () => {
                        if (!onCreateOptions || saving.current) return
                        saving.current = true
                        setBusy(true)
                        setError("")
                        try {
                          const next = [
                            ...options,
                            {
                              name: newOption,
                              value: newOption,
                              color: "default",
                            },
                          ]
                          await onCreateOptions(next)
                          setOptions(next)
                          setSelected(
                            field.type === "select"
                              ? [newOption]
                              : [...selected, newOption]
                          )
                          setSearch("")
                        } catch (cause) {
                          setError(
                            cause instanceof Error
                              ? cause.message
                              : String(cause)
                          )
                        } finally {
                          saving.current = false
                          setBusy(false)
                        }
                      }}
                    >
                      {t('Create "{value}"', { value: newOption })}
                    </button>
                  )}
                  {!canCreate &&
                    !options.some((option) =>
                      option.name
                        .toLocaleLowerCase()
                        .includes(search.toLocaleLowerCase())
                    ) && <p>{t("No options")}</p>}
                </div>
              </>
            ) : field.type === "relation" && onSearchRelation ? (
              <EidosFileRecordRelationEditor
                inline
                readOnly={readOnly}
                field={field}
                row={draft}
                disabled={busy}
                instant={instantRelation}
                onChange={async (value) => {
                  await change(value)
                  if (instantRelation) await finish()
                }}
                onSearch={onSearchRelation}
                onError={(cause) => setError(String(cause))}
              />
            ) : field.type === "file" ? (
              <EidosFileRecordAttachmentEditor
                fullPage={page}
                onImportingChange={setImporting}
                value={draft[field.tableColumnName]}
                readOnly={readOnly}
                disabled={busy}
                onChange={change}
                onImportFiles={onImportFiles}
                onImportDroppedFiles={onImportDroppedFiles}
                onError={(cause) => setError(String(cause))}
              />
            ) : (
              <EidosFileRecordFieldEditor
                key={resetKey}
                appearance={page ? "mobile-page" : "field"}
                onIntegerError={setIntegerError}
                commitRef={fieldCommitRef}
                field={field}
                row={draft}
                disabled={busy}
                onChange={change}
              />
            )}
            {page && field.type === "text" && (
              <p className="mobile-text-help">
                {t("Line breaks are preserved.")}
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
          {integerError && (
            <p role="alert" className="mobile-validation">
              {t("Enter a signed 64-bit integer without decimals.")}
            </p>
          )}
          {showConfirm && (
            <div
              className={
                choice ? "mobile-choice-actions" : "mobile-cell-actions"
              }
            >
              {choice &&
                !readOnly &&
                (field.nullable !== false ||
                  field.type === "multi-select" ||
                  field.type === "file" ||
                  relation) && (
                  <button
                    disabled={
                      busy ||
                      importing ||
                      (!scalar && !dateInput && raw == null)
                    }
                    onClick={() => {
                      if (scalar || dateInput) setResetKey((key) => key + 1)
                      void change(null)
                    }}
                  >
                    {page ? t("Clear value") : t("Clear")}
                  </button>
                )}
              <button
                type="button"
                className="mobile-cell-confirm"
                disabled={busy || importing}
                aria-label={t("Done")}
                onClick={() => void finish()}
              >
                {t("Done")}
              </button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
