import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileSqlPrimitive,
} from "@eidos.space/eidos-file"
import {
  assertInt64Decimal,
  decodeEidosFileMultiSelectValues,
  encodeEidosFileMultiSelectValues,
  projectEidosFileCalendarInstant,
} from "@eidos.space/eidos-file"
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Link2,
  ExternalLink,
  Plus,
  Star,
  X,
} from "lucide-react"

import { useEidosFileUI } from "./context"
import { getEidosFileUIFormattingLocale } from "./i18n"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import {
  eidosFileValueToGridCell,
  gridCellToEidosFileValue,
} from "./eidos-file-grid-adapter"
import { GridCellKind } from "@glideapps/glide-data-grid"
import { Button, Input } from "./ui/primitives"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/primitives"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"
import { Textarea } from "./ui/primitives"
import { SelectOptionItem } from "./ui/select-option-item"

import {
  eidosFileSelectOptions,
  formatEidosFileNumber,
  eidosFileNumberProperty,
  eidosFileOptionColor,
} from "./eidos-file-field-properties"
import { cn } from "./lib/cn"
import { useEidosFileAutosizedText } from "./eidos-file-text-height"
import { eidosFileUrlIsActivatable } from "./eidos-file-url-activation"
import {
  eidosFileDateTimeInputValue,
  eidosFileInstantFromInputValue,
  eidosFileResolvedTimeZone,
} from "./eidos-file-date-time"

function dateTimeInputValue(
  value: EidosFileRow[string],
  timeZone?: string,
  calendarTimeZoneData?: string | null
): string {
  if (typeof value !== "string" || value.length === 0) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return eidosFileDateTimeInputValue(
    date,
    timeZone,
    false,
    calendarTimeZoneData
  )
}

function mobileIntegerValue(draft: string) {
  if (!draft) return null
  if (!/^[+-]?\d+$/.test(draft)) return undefined
  try {
    return assertInt64Decimal(BigInt(draft).toString())
  } catch {
    return undefined
  }
}

function sanitizeNumericDraft(value: string, allowDecimal: boolean): string {
  const compact = value.replace(/\s+/g, "")
  const negative = compact.startsWith("-")
  const unsigned = compact.replace(/-/g, "")
  if (!allowDecimal)
    return `${negative ? "-" : ""}${unsigned.replace(/\D/g, "")}`
  const [integerPart = "", ...fractionParts] = unsigned.split(".")
  const integer = integerPart.replace(/\D/g, "")
  const fraction = fractionParts.join("").replace(/\D/g, "")
  return `${negative ? "-" : ""}${integer}${compact.includes(".") ? `.${fraction}` : ""}`
}

type FieldEditorProps = {
  field: EidosFileFieldInfo
  row: EidosFileRow
  /** A new unsaved record whose absent keys are omitted create inputs, not unloaded projections. */
  isNewRecord?: boolean
  placeholder?: string
  appearance?:
    | "field"
    | "record-title"
    | "record-property"
    | "compact"
    | "mobile-page"
  disabled: boolean
  /** Serialize commits without dimming the record or removing input focus. */
  readOnly?: boolean
  onChange: (value: EidosFileSqlPrimitive) => Promise<void>
  /** The host creates the catalog option and selects it for this record. */
  onCreateOption?: (name: string) => Promise<void>
  onEnter?: () => void
  onIntegerError?: (invalid: boolean) => void
  commitRef?: MutableRefObject<((explicit?: boolean) => boolean) | null>
}

/** Compact is a shared form presentation, independent of host or feature. */
export function EidosFileRecordFieldEditor(props: FieldEditorProps) {
  return (
    <div
      className={
        props.appearance === "compact" ? "eidos-field-compact" : "contents"
      }
      data-field-type={props.field.type}
      aria-disabled={props.readOnly || undefined}
    >
      <FieldEditorControl {...props} />
    </div>
  )
}

type InlineOptions = {
  /** A Grid keystroke replaces the selected value without replacing the saved baseline. */
  initialDraft?: string
  overlay?: boolean
}

export function EidosFileInlineRecordFieldEditor(
  props: Omit<FieldEditorProps, "appearance"> & InlineOptions
) {
  return <FieldEditorControl {...props} inspector />
}

function FieldEditorControl({
  field,
  row,
  isNewRecord = false,
  placeholder,
  appearance = "field",
  inspector = false,
  disabled,
  readOnly = false,
  onChange,
  onCreateOption,
  onEnter,
  commitRef,
  onIntegerError,
  initialDraft,
  overlay,
}: FieldEditorProps & InlineOptions & { inspector?: boolean }) {
  const {
    activateUrl,
    urlActions,
    timeZone,
    locale,
    interactionMode,
    translate: t,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const mobilePage = appearance === "mobile-page"
  const mobileTitle =
    appearance === "record-title" && interactionMode === "mobile"
  const [focused, setFocused] = useState(false)
  const inlineClass = cn(
    "min-h-[34px] w-full min-w-0 border-0 bg-transparent px-2 py-[7px] text-sm font-normal leading-5 shadow-none placeholder:text-muted-foreground/80",
    overlay
      ? "rounded-none focus-visible:ring-0 focus-visible:outline-none"
      : "rounded-md enabled:hover:bg-editor-hover focus-visible:bg-editor-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
  )
  const value = row[field.tableColumnName]
  const formattedNumber =
    inspector && field.type === "number" && !overlay && !focused
      ? eidosFileValueToGridCell(
          field,
          value,
          false,
          row,
          undefined,
          false,
          timeZone,
          undefined,
          calendarTimeZoneData,
          getEidosFileUIFormattingLocale(locale)
        )
      : null
  const [datetimeError, setDatetimeError] = useState<string | null>(null)
  const [numberError, setNumberError] = useState<string | null>(null)
  const [urlError, setUrlError] = useState(false)
  const [optionQuery, setOptionQuery] = useState("")
  const [optionError, setOptionError] = useState<string | null>(null)
  const [optionBusy, setOptionBusy] = useState(false)
  const [optionOpen, setOptionOpen] = useState(false)
  const savedDraft =
    field.type === "datetime"
      ? dateTimeInputValue(value, timeZone, calendarTimeZoneData)
      : value === null || value === undefined
        ? ""
        : String(value)
  const [draft, setDraft] = useState(() => {
    if (initialDraft === undefined) return savedDraft
    if (field.type === "number" || field.type === "integer") {
      return (
        sanitizeNumericDraft(initialDraft, field.type === "number") ||
        savedDraft
      )
    }
    return initialDraft
  })
  const integerPage = mobilePage && field.type === "integer"
  const integerValue = integerPage ? mobileIntegerValue(draft) : null
  const invalidInteger = integerValue === undefined
  useLayoutEffect(() => {
    onIntegerError?.(invalidInteger)
  }, [invalidInteger, onIntegerError])
  useEidosFilePendingEdit(
    draft !== savedDraft ||
      Boolean(datetimeError || numberError || urlError || optionError) ||
      optionBusy
  )
  const draftOrigin = useRef({
    rowId: row._id,
    value,
    display: savedDraft,
    timeZone,
    calendarTimeZoneData,
  })
  const optionSaving = useRef(false)
  const writeLocked = disabled || readOnly
  const optionInput = useRef<HTMLInputElement>(null)
  const discardNextBlur = useRef(false)
  let maxTextLines = 12
  if (mobileTitle) maxTextLines = 6
  else if (appearance === "record-title") maxTextLines = 1
  else if (appearance === "compact") maxTextLines = 6
  else if (!overlay && field.isRecordLabel) maxTextLines = 3
  const measuredText = useEidosFileAutosizedText<HTMLTextAreaElement>({
    text: draft,
    maxLines: maxTextLines,
    whiteSpace: appearance === "record-title" ? "normal" : undefined,
  })

  useEffect(() => {
    if (
      row._id === draftOrigin.current.rowId &&
      draft !== draftOrigin.current.display &&
      (value === draftOrigin.current.value ||
        (inspector && draft !== savedDraft))
    )
      return
    draftOrigin.current = {
      rowId: row._id,
      value,
      display: savedDraft,
      timeZone,
      calendarTimeZoneData,
    }
    setDraft(
      field.type === "datetime"
        ? dateTimeInputValue(value, timeZone, calendarTimeZoneData)
        : value === null || value === undefined
          ? ""
          : String(value)
    )
    setDatetimeError(null)
    setNumberError(null)
    setUrlError(false)
  }, [row._id, field.type, timeZone, value, calendarTimeZoneData])

  const commitDraft = (explicit = false) => {
    if (disabled || readOnly) return false
    if (draft === draftOrigin.current.display) {
      if (explicit)
        void onChange(
          typeof value === "boolean" ? Number(value) : (value ?? null)
        )
      return true
    }
    if (integerPage) {
      if (integerValue === undefined) return false
      void onChange(integerValue)
      return true
    }
    let next: EidosFileSqlPrimitive = draft.trim().length > 0 ? draft : null
    if (
      field.type === "text" ||
      field.type === "url" ||
      field.type === "integer"
    ) {
      const cell = eidosFileValueToGridCell(field, draft)
      if (
        cell.kind === GridCellKind.Text ||
        cell.kind === GridCellKind.Uri ||
        (field.type === "url" && cell.kind === GridCellKind.Custom)
      ) {
        next = gridCellToEidosFileValue(field, cell)
      }
    }
    if (field.type === "integer" && draft === "-") {
      setNumberError(t("Enter a whole number."))
      return false
    }
    if (field.type === "number") {
      const number = Number(draft)
      if (draft.trim().length > 0 && !Number.isFinite(number)) {
        setNumberError(t("Enter a finite number."))
        return false
      }
      next = draft.trim().length > 0 ? number : null
    } else if (field.type === "rating") {
      const number = Number(draft)
      const maximum =
        typeof field.settings?.max === "number" ? field.settings.max : 5
      if (
        draft.trim().length > 0 &&
        (!Number.isInteger(number) || number < 0 || number > maximum)
      ) {
        setNumberError(
          t("Enter a whole number from 0 to {maximum}.", { maximum })
        )
        return false
      }
      next = draft.trim().length > 0 ? number : null
    } else if (field.type === "datetime" && draft) {
      const date = eidosFileInstantFromInputValue(
        draft,
        draftOrigin.current.timeZone,
        draftOrigin.current.calendarTimeZoneData
      )
      if (!date) {
        setDatetimeError(
          t(
            "This time is ambiguous or unavailable in {timeZone}. Choose another time.",
            { timeZone: eidosFileResolvedTimeZone(timeZone) }
          )
        )
        return false
      }
      next = date.toISOString()
    }
    setDatetimeError(null)
    setNumberError(null)
    if (explicit || !Object.is(value, next)) void onChange(next)
    return true
  }
  const commitOnBlur = (event: React.FocusEvent<HTMLElement>) => {
    // Full-page editors keep the raw input until the explicit Done action.
    if (mobilePage) return
    if (
      overlay &&
      event.relatedTarget instanceof Element &&
      event.currentTarget
        .closest("[data-eidos-file-grid-editor-surface]")
        ?.contains(event.relatedTarget)
    )
      return
    if (inspector) setFocused(false)
    if (discardNextBlur.current) {
      discardNextBlur.current = false
      return
    }
    commitDraft()
  }
  useLayoutEffect(() => {
    if (!commitRef) return
    commitRef.current = [
      "text",
      "url",
      "number",
      "integer",
      "rating",
      "date",
      "datetime",
    ].includes(field.type)
      ? commitDraft
      : null
    return () => {
      commitRef.current = null
    }
  })

  if (
    field.type === "datetime" &&
    calendarTimeZoneData &&
    typeof value === "string" &&
    value &&
    !projectEidosFileCalendarInstant(
      value,
      eidosFileResolvedTimeZone(timeZone),
      calendarTimeZoneData
    )
  )
    return (
      <div className="text-xs">
        <span>{value}</span>
        <p className="text-muted-foreground">
          {t(
            "Dates outside 1970–2499 are read-only here. Your saved value is unchanged."
          )}
        </p>
      </div>
    )
  if (field.type === "checkbox") {
    const omittedDefault =
      isNewRecord &&
      !Object.hasOwn(row, field.tableColumnName) &&
      field.nullable === false &&
      field.valueKind === "source" &&
      field.storageCodec === "scalar" &&
      !field.isDerived &&
      field.systemRole == null
    const checkboxValue =
      (value === null || value === undefined) && !omittedDefault
        ? "empty"
        : value === true || value === 1 || value === "1"
          ? "checked"
          : "unchecked"
    if (
      inspector ||
      appearance === "record-property" ||
      appearance === "compact"
    )
      return (
        <div
          data-can-clear={
            (appearance === "record-property" && field.nullable !== false) ||
            undefined
          }
          className={
            inspector
              ? "flex min-h-[34px] items-center gap-1"
              : "flex min-h-11 items-center gap-2"
          }
        >
          <button
            type="button"
            role="checkbox"
            aria-label={field.name}
            aria-checked={
              checkboxValue === "empty" ? "mixed" : checkboxValue === "checked"
            }
            disabled={disabled}
            aria-disabled={inspector && readOnly ? true : undefined}
            className={
              inspector
                ? "flex min-h-[34px] flex-1 items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-editor-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                : "eidos-field-checkbox flex h-11 min-w-11 items-center justify-start"
            }
            onClick={() => {
              if (!writeLocked)
                void onChange(checkboxValue === "checked" ? 0 : 1)
            }}
          >
            <span
              className={cn(
                "flex items-center justify-center rounded border border-input",
                inspector ? "h-4 w-4" : "h-5 w-5"
              )}
            >
              {checkboxValue === "checked" ? (
                <Check size={16} />
              ) : checkboxValue === "empty" ? (
                "−"
              ) : null}
            </span>
            {inspector &&
              (checkboxValue === "empty" ? (
                <span className="text-muted-foreground/80">{t("Empty")}</span>
              ) : (
                t(checkboxValue === "checked" ? "Checked" : "Unchecked")
              ))}
          </button>
          {appearance !== "compact" &&
            field.nullable !== false &&
            checkboxValue !== "empty" && (
              <button
                type="button"
                disabled={disabled}
                aria-disabled={inspector && readOnly ? true : undefined}
                className={
                  inspector
                    ? "flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-editor-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    : "eidos-field-clear flex h-11 w-11 items-center justify-center text-muted-foreground"
                }
                aria-label={
                  inspector
                    ? t("Clear {field}", { field: field.name })
                    : t("Clear")
                }
                onClick={() => {
                  if (!writeLocked) void onChange(null)
                }}
              >
                <X size={16} />
              </button>
            )}
        </div>
      )
    return (
      <Select
        value={omittedDefault ? "" : checkboxValue}
        disabled={disabled}
        onValueChange={(next) => {
          if (!writeLocked)
            void onChange(next === "empty" ? null : next === "checked" ? 1 : 0)
        }}
      >
        <SelectTrigger className="h-8 text-xs" aria-label={field.name}>
          <SelectValue
            placeholder={omittedDefault ? t("Unchecked") : undefined}
          />
        </SelectTrigger>
        <SelectContent>
          {field.nullable !== false ? (
            <SelectItem value="empty">{t("Empty")}</SelectItem>
          ) : null}
          <SelectItem value="checked">{t("Checked")}</SelectItem>
          <SelectItem value="unchecked">{t("Unchecked")}</SelectItem>
        </SelectContent>
      </Select>
    )
  }

  if (field.type === "select" && !onCreateOption) {
    const options = eidosFileSelectOptions(field)
    const rawValue = typeof value === "string" && value ? value : null
    const hasUnconfiguredValue =
      rawValue !== null && !options.some((option) => option.value === rawValue)
    return (
      <Select
        value={typeof value === "string" && value ? value : "__empty__"}
        disabled={disabled}
        onValueChange={(next) => {
          if (!writeLocked) void onChange(next === "__empty__" ? null : next)
        }}
      >
        <SelectTrigger className="h-8 text-xs" aria-label={field.name}>
          <SelectValue placeholder={placeholder ?? t("Empty")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__empty__">{t("Empty")}</SelectItem>
          {hasUnconfiguredValue ? (
            <SelectItem value={rawValue}>
              <SelectOptionItem option={{ name: rawValue, color: "default" }} />
            </SelectItem>
          ) : null}
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              <SelectOptionItem option={option} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  if (field.type === "multi-select" || field.type === "select") {
    const single = field.type === "select"
    const selected = single
      ? typeof value === "string" && value
        ? [value]
        : []
      : decodeEidosFileMultiSelectValues(
          typeof value === "string" ? value : null
        )
    const selectedSet = new Set(selected)
    const options = eidosFileSelectOptions(field)
    const query = optionQuery.trim()
    const filtered = options.filter((option) =>
      option.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())
    )
    const existing = options.find((option) => option.name === query)
    const createOption = async () => {
      if (!onCreateOption || !query || writeLocked || optionSaving.current)
        return
      optionSaving.current = true
      setOptionBusy(true)
      setOptionError(null)
      try {
        await onCreateOption(query)
        setOptionQuery("")
        if (single) setOptionOpen(false)
        else optionInput.current?.focus()
      } catch (cause) {
        setOptionError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        optionSaving.current = false
        setOptionBusy(false)
      }
    }
    return (
      <Popover
        open={optionOpen}
        onOpenChange={(open) => {
          setOptionOpen(open)
          setOptionQuery("")
          setOptionError(null)
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="eidos-field-multi h-auto min-h-8 w-full justify-start whitespace-normal px-2 py-1 text-left text-xs font-normal"
            aria-label={field.name}
            aria-haspopup="dialog"
            disabled={disabled}
          >
            {selected.length > 0 ? (
              <span className="flex min-w-0 flex-wrap gap-1">
                {selected.map((selectedValue) => {
                  const option = options.find(
                    (candidate) => candidate.value === selectedValue
                  ) ?? { name: selectedValue, color: "default" }
                  return (
                    <SelectOptionItem
                      key={selectedValue}
                      option={option}
                      className="max-w-[180px]"
                    />
                  )
                })}
              </span>
            ) : (
              (placeholder ?? t("Empty"))
            )}
            {single && (
              <ChevronDown
                className="ml-auto h-3.5 w-3.5 shrink-0 opacity-50"
                aria-hidden="true"
              />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="eidos-multi-options w-80 max-w-[calc(100vw-1rem)] p-1"
        >
          {onCreateOption && (
            <div className="shrink-0 border-b border-border/70 p-1 mb-1">
              <Input
                ref={optionInput}
                value={optionQuery}
                aria-label={t("Search or create an option…")}
                placeholder={t("Search or create an option…")}
                className="h-7 text-xs"
                disabled={disabled}
                readOnly={optionBusy || readOnly}
                aria-busy={optionBusy}
                onChange={(event) => {
                  setOptionQuery(event.target.value)
                  setOptionError(null)
                }}
                onKeyDown={(event) => {
                  if (
                    event.key !== "Enter" ||
                    event.nativeEvent.isComposing ||
                    event.keyCode === 229
                  )
                    return
                  event.preventDefault()
                  if (writeLocked || optionSaving.current) return
                  if (existing) {
                    if (!selectedSet.has(existing.value))
                      void onChange(
                        single
                          ? existing.value
                          : encodeEidosFileMultiSelectValues([
                              ...selected,
                              existing.value,
                            ])
                      )
                    setOptionQuery("")
                    if (single) setOptionOpen(false)
                  } else void createOption()
                }}
              />
            </div>
          )}
          <div
            className="grid min-h-0 gap-0.5 overflow-y-auto overscroll-contain"
            role={single ? "radiogroup" : undefined}
            aria-label={single ? field.name : undefined}
          >
            {single && !query && (
              <button
                type="button"
                role="radio"
                aria-checked={selected.length === 0}
                className="eidos-editor-label flex min-h-7 items-center gap-2 rounded px-2 py-1 text-left hover:bg-editor-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                disabled={disabled || optionBusy}
                onClick={() => {
                  if (writeLocked) return
                  void onChange(null)
                  setOptionOpen(false)
                }}
              >
                <span
                  className="flex h-4 w-4 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  {selected.length === 0 ? <Check className="h-3 w-3" /> : null}
                </span>
                {t("Empty")}
              </button>
            )}
            {filtered.map((option) => (
              <button
                key={option.value}
                type="button"
                className="eidos-editor-label flex min-h-7 items-center gap-2 rounded px-2 py-1 text-left hover:bg-editor-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                role={single ? "radio" : "checkbox"}
                aria-checked={selectedSet.has(option.value)}
                disabled={disabled || optionBusy}
                onClick={() => {
                  if (writeLocked) return
                  if (single) {
                    void onChange(option.value)
                    setOptionOpen(false)
                    return
                  }
                  const next = selectedSet.has(option.value)
                    ? selected.filter((value) => value !== option.value)
                    : [...selected, option.value]
                  void onChange(encodeEidosFileMultiSelectValues(next))
                }}
              >
                <span
                  className={
                    single
                      ? "flex h-4 w-4 items-center justify-center"
                      : "flex h-4 w-4 items-center justify-center rounded border"
                  }
                >
                  {selectedSet.has(option.value) ? (
                    <Check className="h-3 w-3" />
                  ) : null}
                </span>
                <SelectOptionItem option={option} className="max-w-[190px]" />
              </button>
            ))}
          </div>
          {!filtered.length && !query && (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              {t("No options")}
            </p>
          )}
          {onCreateOption && query && !existing && (
            <button
              type="button"
              disabled={disabled || optionBusy}
              className="eidos-multi-option-create"
              onClick={() => void createOption()}
            >
              <Plus size={13} aria-hidden="true" />
              <span>
                {t(optionBusy ? "Creating…" : "Create option: {name}", {
                  name: query,
                })}
              </span>
            </button>
          )}
          {optionError && (
            <p role="alert" className="px-2 py-1 text-xs text-destructive">
              {optionError}
            </p>
          )}
        </PopoverContent>
      </Popover>
    )
  }

  if (field.type === "text") {
    return (
      <Textarea
        ref={measuredText.ref}
        value={draft}
        rows={1}
        wrap="soft"
        readOnly={readOnly}
        aria-label={field.name}
        placeholder={placeholder}
        disabled={disabled}
        className={
          inspector
            ? cn(
                inlineClass,
                "resize-none whitespace-pre-wrap [overflow-wrap:anywhere]"
              )
            : appearance === "record-property"
              ? "eidos-mobile-inline-text min-h-11 w-full resize-none overflow-x-hidden whitespace-pre-wrap [overflow-wrap:anywhere] rounded-none border-0 px-0 py-2 text-base leading-relaxed shadow-none placeholder:text-muted-foreground/80 focus-visible:ring-0"
              : appearance === "record-title"
                ? `min-h-8 w-full resize-none rounded-none border-0 px-0 py-0 leading-tight tracking-tight shadow-none placeholder:text-muted-foreground/50 focus-visible:ring-0 ${mobileTitle ? "text-xl font-semibold sm:text-2xl overflow-x-hidden [overflow-wrap:anywhere]" : "text-[40px] font-bold"}`
                : "min-h-8 resize-none text-xs leading-5"
        }
        style={
          appearance === "record-property"
            ? { ...measuredText.style, minHeight: 44 }
            : appearance === "record-title" && !mobileTitle
              ? {
                  ...measuredText.style,
                  height: "1lh",
                  minHeight: "1lh",
                  maxHeight: "1lh",
                  overflowY: "hidden",
                }
              : measuredText.style
        }
        title={appearance === "record-title" ? draft : undefined}
        data-eidos-file-text-overflow={
          measuredText.overflowing
            ? appearance === "record-title" && !mobileTitle
              ? "clipped"
              : "scroll"
            : undefined
        }
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commitOnBlur}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (
            event.key === "Escape" &&
            (inspector || appearance === "compact")
          ) {
            if (inspector) {
              event.preventDefault()
              event.stopPropagation()
            }
            discardNextBlur.current = true
            setDraft(savedDraft)
            event.currentTarget.blur()
            return
          }
          if (
            event.key === "Enter" &&
            (inspector ||
              appearance === "record-title" ||
              appearance === "record-property") &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey
          ) {
            event.preventDefault()
            event.currentTarget.blur()
            onEnter?.()
            return
          }
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.currentTarget.blur()
          }
        }}
      />
    )
  }

  if (
    field.type === "rating" &&
    (inspector || appearance === "record-property" || appearance === "compact")
  ) {
    const maximum =
      typeof field.settings?.max === "number" ? field.settings.max : 5
    const selectedRating = overlay ? Number(draft) : Number(value)
    return (
      <div className="min-w-0">
        <div
          role="group"
          aria-label={field.name}
          className={
            inspector
              ? "flex min-h-[34px] flex-wrap items-center px-1"
              : "flex min-h-11 flex-wrap items-center"
          }
        >
          {Array.from({ length: maximum }, (_, index) => index + 1).map(
            (rating) => (
              <button
                type="button"
                key={rating}
                className={
                  inspector
                    ? "inline-flex h-8 w-7 items-center justify-center rounded-md outline-none text-muted-foreground hover:bg-editor-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    : "flex h-11 min-w-8 flex-1 items-center justify-center"
                }
                disabled={disabled}
                aria-disabled={readOnly || undefined}
                aria-label={t("Rate {value}", { value: rating })}
                aria-pressed={selectedRating === rating}
                tabIndex={
                  inspector
                    ? rating === (selectedRating || 1)
                      ? 0
                      : -1
                    : undefined
                }
                onKeyDown={
                  inspector
                    ? (event) => {
                        if (
                          event.nativeEvent.isComposing ||
                          event.keyCode === 229 ||
                          writeLocked
                        )
                          return
                        if (
                          /^[1-9]$/.test(event.key) &&
                          Number(event.key) <= maximum
                        ) {
                          event.preventDefault()
                          event.stopPropagation()
                          const button =
                            event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                              `button[value="${event.key}"]`
                            )
                          button?.focus()
                          button?.click()
                          return
                        }
                        const step =
                          event.key === "ArrowRight" || event.key === "ArrowUp"
                            ? 1
                            : event.key === "ArrowLeft" ||
                                event.key === "ArrowDown"
                              ? -1
                              : 0
                        if (!step) return
                        event.preventDefault()
                        const next = Math.min(
                          maximum,
                          Math.max(1, rating + step)
                        )
                        if (next === rating) return
                        event.currentTarget.parentElement
                          ?.querySelector<HTMLButtonElement>(
                            `button[value="${next}"]`
                          )
                          ?.focus()
                        if (overlay) setDraft(String(next))
                        else void onChange(next)
                      }
                    : undefined
                }
                value={inspector ? rating : undefined}
                onClick={() => {
                  if (writeLocked) return
                  void onChange(
                    value != null && Number(value) === rating
                      ? field.nullable === false
                        ? 0
                        : null
                      : rating
                  )
                }}
              >
                <Star
                  size={inspector ? 16 : 22}
                  className={
                    inspector && selectedRating >= rating
                      ? "text-foreground"
                      : undefined
                  }
                  fill={selectedRating >= rating ? "currentColor" : "none"}
                />
              </button>
            )
          )}
          {!inspector && appearance !== "compact" && (
            <button
              type="button"
              disabled={disabled}
              className="h-11 min-w-8 text-sm text-muted-foreground"
              aria-label={t("Rate {value}", { value: 0 })}
              aria-pressed={value === 0}
              onClick={() => {
                if (!writeLocked) void onChange(0)
              }}
            >
              0
            </button>
          )}
          {!inspector &&
            appearance !== "compact" &&
            field.nullable !== false &&
            value != null && (
              <button
                type="button"
                disabled={disabled}
                className="eidos-field-clear flex h-11 min-w-8 items-center justify-center text-muted-foreground"
                aria-label={t("Clear")}
                onClick={() => {
                  if (!writeLocked) void onChange(null)
                }}
              >
                <X size={16} />
              </button>
            )}
        </div>
      </div>
    )
  }

  const supportedInput = new Set([
    "url",
    "number",
    "integer",
    "rating",
    "date",
    "datetime",
  ])
  if (supportedInput.has(field.type)) {
    const input = (
      <Input
        type={
          field.type === "number" || field.type === "rating"
            ? "text"
            : field.type === "integer"
              ? "text"
              : field.type === "date"
                ? "date"
                : field.type === "datetime"
                  ? "datetime-local"
                  : "url"
        }
        value={
          draft === savedDraft && formattedNumber?.kind === GridCellKind.Number
            ? formattedNumber.displayData
            : draft
        }
        aria-label={field.name}
        placeholder={placeholder}
        aria-invalid={
          invalidInteger ||
          (field.type === "datetime" && Boolean(datetimeError)) ||
          ((field.type === "number" ||
            field.type === "integer" ||
            field.type === "rating") &&
            Boolean(numberError))
        }
        disabled={disabled}
        inputMode={
          field.type === "integer" || field.type === "rating"
            ? "numeric"
            : field.type === "number"
              ? "decimal"
              : undefined
        }
        readOnly={readOnly}
        className={[
          inspector
            ? inlineClass
            : appearance === "record-property"
              ? "h-11 min-w-0 w-full rounded-none border-0 px-0 text-base shadow-none placeholder:text-muted-foreground/80 focus-visible:ring-0"
              : "h-8 text-xs",
          field.type === "url" && appearance !== "record-property"
            ? "pr-9"
            : "",
        ].join(" ")}
        onFocus={inspector ? () => setFocused(true) : undefined}
        onChange={(event) => {
          const next =
            field.type === "integer"
              ? mobilePage
                ? event.target.value
                : sanitizeNumericDraft(event.target.value, false)
              : field.type === "number"
                ? sanitizeNumericDraft(event.target.value, true)
                : event.target.value
          setDraft(next)
          if (field.type === "url") setUrlError(false)
          if (field.type === "datetime") setDatetimeError(null)
          if (
            field.type === "number" ||
            field.type === "integer" ||
            field.type === "rating"
          ) {
            setNumberError(null)
          }
        }}
        onBlur={commitOnBlur}
        onKeyDown={(event) => {
          if (
            inspector &&
            (event.nativeEvent.isComposing || event.keyCode === 229)
          )
            return
          if (event.key === "Enter") {
            if (inspector) event.preventDefault()
            event.currentTarget.blur()
          }
          if (event.key === "Escape") {
            if (inspector) {
              event.preventDefault()
              event.stopPropagation()
            }
            draftOrigin.current = {
              rowId: row._id,
              value,
              display: savedDraft,
              timeZone,
              calendarTimeZoneData,
            }
            discardNextBlur.current = true
            setDraft(
              field.type === "datetime"
                ? dateTimeInputValue(value, timeZone, calendarTimeZoneData)
                : value === null || value === undefined
                  ? ""
                  : String(value)
            )
            setDatetimeError(null)
            setNumberError(null)
            event.currentTarget.blur()
          }
        }}
      />
    )
    if (mobilePage && field.type === "url") {
      return (
        <MobileUrlInput draft={draft} disabled={writeLocked}>
          {input}
        </MobileUrlInput>
      )
    }
    if (mobilePage && (field.type === "number" || field.type === "integer")) {
      return (
        <div className="mobile-scalar">
          <span>
            {field.type === "integer" ? t("Integer") : t("Raw value")}
          </span>
          {input}
          {numberError && <p role="alert">{numberError}</p>}
          <MobileNumberTools
            field={field}
            draft={draft}
            disabled={writeLocked}
            update={(next) => {
              setDraft(next)
              setNumberError(null)
            }}
          />
        </div>
      )
    }
    if (field.type === "url") {
      return (
        <div className="min-w-0">
          <div className="relative">
            {input}
            {activateUrl && eidosFileUrlIsActivatable(draft) ? (
              <button
                type="button"
                className="eidos-field-url-action absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-editor-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                aria-label={t("Open URL")}
                data-web-url={urlActions ? draft : undefined}
                title={t("Open URL")}
                disabled={disabled}
                onClick={async (event) => {
                  setUrlError(false)
                  try {
                    if (urlActions && (event.ctrlKey || event.metaKey))
                      urlActions.openNewTab(draft)
                    else await activateUrl(draft)
                  } catch {
                    setUrlError(true)
                  }
                }}
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          {urlError ? (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {t("Could not open URL. Try again.")}
            </p>
          ) : null}
        </div>
      )
    }
    if (field.type === "datetime") {
      return (
        <div className="min-w-0">
          {input}
          <p
            className={
              datetimeError
                ? "mt-1 text-[10px] leading-4 text-destructive"
                : "mt-1 text-[10px] text-muted-foreground"
            }
          >
            {datetimeError ??
              t("Time zone: {timeZone}", {
                timeZone: eidosFileResolvedTimeZone(timeZone),
              })}
          </p>
        </div>
      )
    }
    if (
      field.type === "number" ||
      field.type === "integer" ||
      field.type === "rating"
    ) {
      return (
        <div
          className={cn(
            "min-w-0",
            appearance === "record-property" &&
              field.type === "number" &&
              "mobile-inline-number"
          )}
        >
          {input}
          {appearance === "record-property" &&
            field.type === "number" &&
            !numberError &&
            draft !== "" &&
            Number.isFinite(Number(draft)) && (
              <MobileNumberPreview field={field} draft={draft} />
            )}
          {numberError ? (
            <p
              role={inspector ? "alert" : undefined}
              className="mt-1 text-[10px] leading-4 text-destructive"
            >
              {numberError}
            </p>
          ) : null}
        </div>
      )
    }
    return input
  }

  return null
}

export function MobileNumberPreview({
  field,
  draft,
}: {
  field: EidosFileFieldInfo
  draft: string
}) {
  const { translate: t, themeName, locale } = useEidosFileUI()
  const integer = field.type === "integer"
  const value = Number(draft)
  const property = eidosFileNumberProperty(field)
  const valid = draft !== "" && Number.isFinite(value)
  const formatted = integer
    ? draft
    : valid
      ? formatEidosFileNumber(
          value,
          field,
          getEidosFileUIFormattingLocale(locale)
        )
      : ""
  return (
    <output>
      {valid && !integer && property.showAs === "bar" && (
        <span className="mobile-number-track">
          <span
            style={{
              width:
                Math.max(0, Math.min(1, value / property.divideBy)) * 100 + "%",
              backgroundColor: eidosFileOptionColor(property.color, themeName),
            }}
          />
        </span>
      )}
      {!valid
        ? t("Empty")
        : integer || property.showAs !== "bar" || property.showNumber
          ? formatted
          : null}
    </output>
  )
}

function MobileNumberTools({
  field,
  draft,
  disabled,
  update,
}: {
  field: EidosFileFieldInfo
  draft: string
  disabled: boolean
  update(value: string): void
}) {
  const { translate: t } = useEidosFileUI()
  const integer = field.type === "integer"
  const value = Number(draft)
  const valid =
    draft !== "" &&
    (integer ? mobileIntegerValue(draft) !== undefined : Number.isFinite(value))
  const step = (delta: number) => {
    if (integer) {
      update(String(BigInt(draft || "0") + BigInt(delta)))
    } else {
      const next = value + delta
      if (!Number.isFinite(next)) return
      // Preserve the typed decimal places when stepping by a whole unit.
      const places = draft.split(".")[1]?.length ?? 0
      update(
        places > 0 && places <= 15 && !/e/i.test(draft)
          ? next.toFixed(places)
          : String(next)
      )
    }
  }
  return (
    <>
      <div className="mobile-number-actions">
        <button
          disabled={disabled}
          onClick={() =>
            update(draft.startsWith("-") ? draft.slice(1) : "-" + draft)
          }
        >
          ±
        </button>
        <button
          disabled={disabled || (!!draft && !valid)}
          onClick={() => step(-1)}
        >
          − 1
        </button>
        <button
          disabled={disabled || (!!draft && !valid)}
          onClick={() => step(1)}
        >
          ＋ 1
        </button>
      </div>
      <span>{t("Display value")}</span>
      <MobileNumberPreview field={field} draft={draft} />
      <p>
        {integer
          ? t("Whole numbers only.")
          : t("Formatted using the field settings.")}
      </p>
    </>
  )
}

function MobileUrlInput({
  draft,
  disabled,
  children,
}: {
  draft: string
  disabled: boolean
  children: React.ReactNode
}) {
  const { translate: t, activateUrl } = useEidosFileUI()
  const [status, setStatus] = useState("")
  useEffect(() => setStatus(""), [draft])
  return (
    <div className="mobile-scalar">
      <span>{t("URL")}</span>
      {children}
      {activateUrl && (
        <button
          disabled={disabled || !eidosFileUrlIsActivatable(draft)}
          onClick={async () => {
            try {
              await activateUrl(draft)
            } catch {
              setStatus(t("Could not open URL. Try again."))
            }
          }}
        >
          <Link2 size={18} />
          {t("Open URL")}
          <ChevronRight size={16} />
        </button>
      )}
      <button
        disabled={disabled || !draft}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(draft)
            setStatus(t("Copied"))
          } catch {
            setStatus(t("Copy failed"))
          }
        }}
      >
        <Copy size={18} />
        {t("Copy address")}
        <ChevronRight size={16} />
      </button>
      {status && <p role="status">{status}</p>}
    </div>
  )
}
