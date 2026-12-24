import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type {
  EidosFileFieldInfo,
  EidosFileFilterGroup,
  EidosFileFilterOperator,
  EidosFileFilterRule,
  EidosFileFilterRuleValue,
  EidosFileFilterValue,
  EidosFileSort,
} from "@eidos.space/eidos-file"
import {
  eidosFileFieldQueryCapabilities,
  EIDOS_FILE_CALENDAR_TIME_ZONE_DATA,
  isEidosFileCalendarPeriodValue,
  isEidosFileCalendarWindowValue,
} from "@eidos.space/eidos-file"
import {
  ArrowLeft,
  Layers,
  ArrowDown,
  ArrowUp,
  ArrowDownAZ,
  ListFilter,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronsUpDown,
  ChevronUp,
  ChevronRight,
  Filter,
  GripVertical,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react"
import { Dialog } from "radix-ui"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import { eidosFileFieldTypeLabel } from "./eidos-file-field-type-picker"
import { cn } from "./lib/cn"
import { useEidosFileUI } from "./context"
import { useEidosFileCalendarExecution } from "./eidos-file-calendar-context"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import { useEidosFileSearchNavigation } from "./eidos-file-search-navigation"
import { useEidosFileSearchFocus } from "./eidos-file-search-focus"
import { eidosFileResolvedTimeZone } from "./eidos-file-date-time"
import {
  EidosFileDateFilterValue,
  focusInvalidDateFilter,
} from "./eidos-file-date-filter-value"
import {
  Button,
  CommandGroup,
  CommandItem,
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"

import type { EidosFileEditorDataSource } from "./data-source"
import { EidosFileCommandCombobox } from "./eidos-file-command-combobox"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/adaptive-popover"
import { EidosFileQueryRelationFilter } from "./eidos-file-query-relation-filter"

import {
  eidosFileFieldDisplayName,
  eidosFileFieldKey,
  isEidosFileRecordLabelField,
  isOptionalEidosFileSystemField,
} from "./eidos-file-field-visibility"
import { eidosFileSelectOptions } from "./eidos-file-field-properties"
import { SelectOptionItem } from "./ui/select-option-item"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"
import { Select as SelectPrimitive } from "radix-ui"

import { EidosFileRelativeDateControls } from "./eidos-file-relative-date-controls"
import { RelativeDatePreview } from "./eidos-file-relative-date-preview"
import { SortableContainer } from "./ui/sortable"

function QueryFieldIcon({ field }: { field: EidosFileFieldInfo }) {
  const { interactionMode } = useEidosFileUI()
  const Icon = eidosFileFieldTypeIcon(field.type, interactionMode)
  return Icon ? (
    <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
  ) : null
}

export interface EidosFileFilterEditorOptions {
  fieldGroup?: (field: EidosFileFieldInfo) => string
  getOperators?: (field: EidosFileFieldInfo) => EidosFileFilterOperator[]
  renderValue?: (
    field: EidosFileFieldInfo,
    rule: EidosFileFilterRule,
    onChange: (value: EidosFileFilterRuleValue) => void
  ) => ReactNode | undefined
}

function groupedFilterFields(
  fields: EidosFileFieldInfo[],
  fieldGroup?: EidosFileFilterEditorOptions["fieldGroup"]
) {
  const groups = new Map<string, EidosFileFieldInfo[]>()
  for (const field of fields) {
    const label = fieldGroup?.(field) ?? ""
    const group = groups.get(label) ?? []
    group.push(field)
    groups.set(label, group)
  }
  return [...groups].map(([label, fields]) => ({ label, fields }))
}

const operatorLabels: Record<EidosFileFilterOperator, string> = {
  equals: "is",
  "not-equals": "is not",
  contains: "contains",
  "not-contains": "does not contain",
  "starts-with": "starts with",
  "ends-with": "ends with",
  "greater-than": "is greater than",
  "greater-than-or-equal": "is at least",
  "less-than": "is less than",
  "less-than-or-equal": "is at most",
  "is-empty": "is empty",
  "is-not-empty": "is not empty",
  "is-any-of": "has any of",
  "is-all-of": "has all of",
  "is-none-of": "has none of",
  "is-between": "is between",
  "is-relative-to-today": "Date filters need updating",
  "is-on-calendar-day": "Date filters need updating",
  "is-in-calendar-period": "Is relative to today",
  "is-in-calendar-window": "Is relative to today",
}

const emptyOperators = new Set<EidosFileFilterOperator>([
  "is-empty",
  "is-not-empty",
])

const multipleValueOperators = new Set<EidosFileFilterOperator>([
  "is-any-of",
  "is-all-of",
  "is-none-of",
])

const checkboxConditions: Array<{
  key: string
  label: string
  operator: EidosFileFilterOperator
  value?: boolean
}> = [
  { key: "checked", label: "Checked", operator: "equals", value: true },
  { key: "unchecked", label: "Unchecked", operator: "equals", value: false },
  { key: "empty", label: "is empty", operator: "is-empty" },
  { key: "not-empty", label: "is not empty", operator: "is-not-empty" },
  {
    key: "unchecked-or-empty",
    label: "Unchecked or empty",
    operator: "not-equals",
    value: true,
  },
  {
    key: "checked-or-empty",
    label: "Checked or empty",
    operator: "not-equals",
    value: false,
  },
]

function CheckboxConditionSelect({
  field,
  condition,
  conditions,
  source,
  onChange,
}: {
  field: EidosFileFieldInfo
  condition: (typeof checkboxConditions)[number]
  conditions: typeof checkboxConditions
  source?: EidosFileEditorDataSource
  onChange: (condition: (typeof checkboxConditions)[number]) => void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const [open, setOpen] = useState(false)
  const [nullCheck, setNullCheck] = useState<{
    field: EidosFileFieldInfo
    source: EidosFileEditorDataSource
    hasNull: boolean
  } | null>(null)
  useEffect(() => {
    if (
      (!open && !mobile) ||
      !source ||
      !field.tableId ||
      field.nullable === false
    )
      return
    let active = true
    void (async () => {
      const fieldId = eidosFileFieldKey(field)
      const hasNull = source.hasNullValues
        ? await source.hasNullValues(field.tableId!, fieldId)
        : (
            await source.calculateColumnStats(
              field.tableId!,
              [{ fieldId, type: "count-empty" }],
              {}
            )
          ).some(
            (stat) =>
              stat.fieldId === fieldId &&
              stat.type === "count-empty" &&
              Number(stat.value) > 0
          )
      if (active) setNullCheck({ field, source, hasNull })
    })().catch(() => {
      // Ordinary Boolean choices and the saved condition remain usable when
      // the optional null-presence check is unavailable.
    })
    return () => {
      active = false
    }
  }, [open, mobile, source, field])
  const hasNull =
    field.nullable !== false &&
    nullCheck?.field === field &&
    nullCheck.source === source &&
    nullCheck.hasNull
  const visibleConditions = conditions.filter(
    (candidate) =>
      candidate.operator === "equals" ||
      hasNull ||
      candidate.key === condition.key
  )
  if (mobile)
    return (
      <div
        className="mobile-filter-options"
        role="group"
        aria-label={t("Checkbox condition")}
      >
        {visibleConditions.map((candidate) => (
          <button
            type="button"
            key={candidate.key}
            aria-pressed={condition.key === candidate.key}
            onClick={() => onChange(candidate)}
          >
            {t(candidate.label)}
            {condition.key === candidate.key && <Check size={18} />}
          </button>
        ))}
      </div>
    )
  return (
    <Select
      open={open}
      onOpenChange={(next) => {
        if (next) setNullCheck(null)
        setOpen(next)
      }}
      value={condition.key}
      onValueChange={(key) => {
        const next = visibleConditions.find(
          (candidate) => candidate.key === key
        )
        if (next) onChange(next)
      }}
    >
      <SelectTrigger
        className="h-7 min-w-0 text-xs"
        aria-label={t("Checkbox condition")}
      >
        <SelectValue>{t(condition.label)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {visibleConditions.map((candidate) => (
          <SelectItem key={candidate.key} value={candidate.key}>
            {t(candidate.label)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export const eidosFileCalendarPeriodOptions = [
  { unit: "day", offset: -1, label: "Yesterday" },
  { unit: "day", offset: 0, label: "Today" },
  { unit: "day", offset: 1, label: "Tomorrow" },
  { unit: "week", offset: -1, label: "Last week" },
  { unit: "week", offset: 0, label: "This week" },
  { unit: "week", offset: 1, label: "Next week" },
  { unit: "month", offset: -1, label: "Last month" },
  { unit: "month", offset: 0, label: "This month" },
  { unit: "month", offset: 1, label: "Next month" },
  { unit: "year", offset: -1, label: "Last year" },
  { unit: "year", offset: 0, label: "This year" },
  { unit: "year", offset: 1, label: "Next year" },
] as const

function configuredCalendarTimeZone(timeZone?: string): string {
  return eidosFileResolvedTimeZone(timeZone === "system" ? undefined : timeZone)
}

function queryFieldLabel(
  field: EidosFileFieldInfo,
  t: (label: string) => string
) {
  const label = eidosFileFieldDisplayName(field)
  return isOptionalEidosFileSystemField(field) ? t(label) : label
}

function queryCandidateFields(fields: EidosFileFieldInfo[]) {
  return fields.filter(
    (field) =>
      isOptionalEidosFileSystemField(field) ||
      (!field.isHidden &&
        (isEidosFileRecordLabelField(field) ||
          field.valueKind === "source" ||
          field.valueKind === "relation" ||
          field.valueKind === "materialized" ||
          field.valueKind === "derived"))
  )
}

function filterableFields(fields: EidosFileFieldInfo[]) {
  return queryCandidateFields(fields).filter(
    (field) => eidosFileFieldQueryCapabilities(field).filterOperators.length > 0
  )
}

function sortableFields(fields: EidosFileFieldInfo[]) {
  return queryCandidateFields(fields).filter(
    (field) => eidosFileFieldQueryCapabilities(field).sortPosition === "any"
  )
}

function fieldDisplayType(field: EidosFileFieldInfo) {
  if (field.type === "created-time" || field.type === "last-edited-time") {
    return "datetime"
  }
  if (field.type === "row-id") {
    return "text"
  }
  if (
    (field.type === "formula" || field.type === "lookup") &&
    typeof field.property?.displayType === "string"
  ) {
    return field.property.displayType
  }
  return field.type
}

function operatorsForField(
  field: EidosFileFieldInfo
): EidosFileFilterOperator[] {
  return [...eidosFileFieldQueryCapabilities(field).filterOperators]
}

function operatorLabel(
  field: EidosFileFieldInfo,
  operator: EidosFileFilterOperator
): string {
  const displayType = fieldDisplayType(field)
  if (displayType === "date" || displayType === "datetime") {
    const labels: Partial<Record<EidosFileFilterOperator, string>> = {
      equals: "is",
      "less-than": "is before",
      "greater-than": "is after",
      "less-than-or-equal": "is on or before",
      "greater-than-or-equal": "is on or after",
    }
    return labels[operator] ?? operatorLabels[operator]
  }
  return operatorLabels[operator]
}

function mobileOperatorLabel(
  field: EidosFileFieldInfo,
  operator: EidosFileFilterOperator
) {
  if (field.type === "select" && operator === "equals") return "equals"
  if (field.type === "select" && operator === "not-equals")
    return "does not equal"
  return operatorLabel(field, operator)
}

function fieldOptions(field: EidosFileFieldInfo) {
  return eidosFileSelectOptions(field)
}

type EidosFileFilterChangeOptions = {
  immediate?: boolean
}

function useOptimisticQueryMutation<T>({
  value,
  onChange,
  equals,
  canPersist,
  fallbackError,
  delay = 160,
  flushOnUnmount = false,
}: {
  value: T
  onChange: (value: T) => Promise<void> | void
  equals: (left: T, right: T) => boolean
  canPersist?: (value: T) => boolean
  fallbackError: string
  flushOnUnmount?: boolean
  delay?: number
}) {
  const [draft, setDraftState] = useState(value)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draftRef = useRef(value)
  const acceptedRef = useRef(value)
  const latestRef = useRef(value)
  const dirtyRef = useRef(false)
  const savingRef = useRef(false)
  const mountedRef = useRef(true)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const callbacksRef = useRef({ onChange, equals, canPersist, fallbackError })
  callbacksRef.current = { onChange, equals, canPersist, fallbackError }

  const clearTimer = () => {
    if (timerRef.current === null) return
    clearTimeout(timerRef.current)
    timerRef.current = null
  }

  const persist = async () => {
    clearTimer()
    if (savingRef.current || !dirtyRef.current) return
    savingRef.current = true
    setPending(true)
    setError(null)
    try {
      while ((mountedRef.current || flushOnUnmount) && dirtyRef.current) {
        const candidate = latestRef.current
        if (callbacksRef.current.canPersist?.(candidate) === false) return
        await callbacksRef.current.onChange(candidate)
        acceptedRef.current = candidate
        if (callbacksRef.current.equals(latestRef.current, candidate)) {
          dirtyRef.current = false
        }
      }
    } catch (cause) {
      if (mountedRef.current) {
        setError(
          cause instanceof Error
            ? cause.message
            : callbacksRef.current.fallbackError
        )
      }
    } finally {
      savingRef.current = false
      if (mountedRef.current) setPending(false)
    }
  }

  const update = (
    next: T | ((current: T) => T),
    options: EidosFileFilterChangeOptions = {}
  ) => {
    const resolved =
      typeof next === "function"
        ? (next as (current: T) => T)(draftRef.current)
        : next
    draftRef.current = resolved
    latestRef.current = resolved
    setDraftState(resolved)
    dirtyRef.current = !callbacksRef.current.equals(
      resolved,
      acceptedRef.current
    )
    setError(null)
    clearTimer()
    if (!dirtyRef.current) return
    if (options.immediate === false) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        void persist()
      }, delay)
    } else {
      void persist()
    }
  }

  const reset = (next: T) => {
    clearTimer()
    draftRef.current = next
    latestRef.current = next
    acceptedRef.current = next
    dirtyRef.current = false
    setDraftState(next)
    setError(null)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      if (flushOnUnmount && timerRef.current !== null) void persist()
      mountedRef.current = false
      clearTimer()
    }
  }, [])

  return {
    draft,
    error,
    pending,
    update,
    reset,
    retry: () => {
      if (dirtyRef.current) void persist()
    },
    finish: async () => {
      await persist()
      return !dirtyRef.current && !savingRef.current
    },
    flush: () => {
      if (dirtyRef.current) void persist()
    },
  }
}

function defaultRule(
  field: EidosFileFieldInfo,
  getOperators = operatorsForField
): EidosFileFilterRule {
  return {
    type: "rule",
    field: eidosFileFieldKey(field),
    operator: getOperators(field)[0] ?? "equals",
    value: fieldDisplayType(field) === "checkbox" ? true : "",
  }
}

function mobileDefaultRule(
  field: EidosFileFieldInfo,
  getOperators = operatorsForField
): EidosFileFilterRule {
  const rule = defaultRule(field, getOperators)
  if (field.type === "relation" && getOperators(field).includes("is-any-of"))
    return { ...rule, operator: "is-any-of", value: [] }
  return rule
}

function filterOperandIsComplete(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0
  if (typeof value === "number") return Number.isFinite(value)
  if (typeof value === "boolean") return true
  if (Array.isArray(value)) {
    return value.length > 0 && value.every(filterOperandIsComplete)
  }
  if (value && typeof value === "object") return Object.keys(value).length > 0
  return false
}

function filterRuleIsComplete(
  rule: EidosFileFilterRule,
  fields: EidosFileFieldInfo[]
) {
  if (emptyOperators.has(rule.operator)) return true
  if (!fields.some((field) => eidosFileFieldKey(field) === rule.field)) {
    return true
  }
  return filterOperandIsComplete(rule.value)
}

function filterGroupIsComplete(
  group: EidosFileFilterGroup,
  fields: EidosFileFieldInfo[]
): boolean {
  return group.children.every((child) =>
    child.type === "group"
      ? filterGroupIsComplete(child, fields)
      : filterRuleIsComplete(child, fields)
  )
}

function FilterTextInput({
  fieldName,
  value,
  onChange,
  numeric,
}: {
  fieldName?: string
  value: string
  onChange(value: string, options?: EidosFileFilterChangeOptions): void
  numeric: boolean
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const [draft, setDraft] = useState(value)
  const composing = useRef(false)
  useEffect(() => {
    if (!composing.current) setDraft(value)
  }, [value])
  const input = (
    <Input
      autoFocus={interactionMode !== "mobile"}
      className="h-7 min-w-0 text-xs"
      type={numeric ? "number" : "text"}
      value={draft}
      placeholder={
        fieldName ? t("Enter {field}", { field: fieldName }) : t("Value")
      }
      aria-label={t("Value")}
      onCompositionStart={() => {
        composing.current = true
      }}
      onCompositionEnd={(event) => {
        composing.current = false
        setDraft(event.currentTarget.value)
        onChange(event.currentTarget.value, { immediate: false })
      }}
      onChange={(event) => {
        setDraft(event.target.value)
        if (!composing.current)
          onChange(event.target.value, { immediate: false })
      }}
      onBlur={(event) => {
        if (!composing.current) onChange(event.currentTarget.value)
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          onChange(event.currentTarget.value)
        }
      }}
    />
  )
  return fieldName ? (
    <label className="mobile-filter-input">
      {t("Comparison value")}
      {input}
    </label>
  ) : (
    input
  )
}

function FilterValueEditor({
  field,
  rule,
  source,
  compact = false,
  inlineDatePicker = false,
  onInvalidDateChange,
  onRuleChange,
  onChange,
}: {
  field: EidosFileFieldInfo
  rule: EidosFileFilterRule
  source?: EidosFileEditorDataSource
  compact?: boolean
  inlineDatePicker?: boolean
  onInvalidDateChange?: (invalid: boolean) => void
  onRuleChange?: (rule: EidosFileFilterRule) => void
  onChange: (
    value: EidosFileFilterRuleValue,
    options?: EidosFileFilterChangeOptions
  ) => void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const [optionsOpen, setOptionsOpen] = useState(false)
  if (emptyOperators.has(rule.operator)) return null
  const displayType = fieldDisplayType(field)
  const options = fieldOptions(field)
  if (field.type === "relation" && source) {
    return (
      <EidosFileQueryRelationFilter
        field={field}
        source={source}
        value={rule.value}
        multiple={multipleValueOperators.has(rule.operator)}
        onChange={onChange}
      />
    )
  }
  if (
    rule.operator === "is-in-calendar-period" ||
    rule.operator === "is-in-calendar-window"
  ) {
    const period = isEidosFileCalendarPeriodValue(rule.value)
      ? rule.value
      : undefined
    const window = isEidosFileCalendarWindowValue(rule.value)
      ? rule.value
      : undefined
    const legacy =
      !!period &&
      (period.offset !== 0 ||
        (interactionMode === "mobile" && !inlineDatePicker))
    const selection = window ?? {
      direction:
        period?.offset === -1
          ? ("past" as const)
          : period?.offset === 1
            ? ("next" as const)
            : ("this" as const),
      count: 1,
      unit: period?.unit ?? "day",
    }
    return (
      <fieldset
        disabled={!!window && !onRuleChange}
        className="m-0 min-w-0 border-0 p-0"
      >
        <EidosFileRelativeDateControls
          value={selection}
          separatePeriods={interactionMode === "mobile" && !inlineDatePicker}
          legacyPeriod={legacy || (!onRuleChange && !window)}
          onChange={(value) => {
            if (legacy || !onRuleChange || value.direction === "this") {
              const offset: -1 | 0 | 1 =
                value.direction === "past"
                  ? -1
                  : value.direction === "next"
                    ? 1
                    : 0
              const next = {
                ...rule,
                operator: "is-in-calendar-period" as const,
                value: { unit: value.unit, offset },
              }
              if (onRuleChange) onRuleChange(next)
              else onChange(next.value)
            } else
              onRuleChange({
                ...rule,
                operator: "is-in-calendar-window",
                value: {
                  direction: value.direction,
                  count: value.count,
                  unit: value.unit,
                },
              })
          }}
        />
      </fieldset>
    )
  }
  if (
    field.type === "multi-select" &&
    multipleValueOperators.has(rule.operator)
  ) {
    const selected = new Set(Array.isArray(rule.value) ? rule.value : [])
    return (
      <div
        className={cn(
          interactionMode === "mobile"
            ? "mobile-filter-options mobile-filter-multiple"
            : "flex max-w-[320px] flex-wrap gap-1 pt-1",
          !compact && "col-span-full ml-[116px]"
        )}
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected.has(option.value)}
            className={
              interactionMode === "mobile"
                ? undefined
                : cn(
                    "rounded-md border p-0.5 text-muted-foreground hover:text-foreground",
                    selected.has(option.value)
                      ? "border-foreground/20 bg-secondary text-foreground"
                      : "hover:bg-editor-hover"
                  )
            }
            onClick={() => {
              const next = new Set(selected)
              if (next.has(option.value)) next.delete(option.value)
              else next.add(option.value)
              onChange([...next] as EidosFileFilterValue[])
            }}
          >
            <SelectOptionItem option={option} className="max-w-[180px]" />
            {interactionMode === "mobile" && selected.has(option.value) && (
              <Check size={18} />
            )}
          </button>
        ))}
      </div>
    )
  }
  if (field.type === "select" || field.type === "multi-select") {
    const currentValue = String(
      Array.isArray(rule.value) ? (rule.value[0] ?? "") : (rule.value ?? "")
    )
    const selectedOption = options.find(
      (option) => option.value === currentValue
    )
    if (
      interactionMode === "mobile" &&
      options.length > 0 &&
      options.length <= 12
    )
      return (
        <div className="mobile-filter-options">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={selectedOption === option}
              onClick={() => onChange(option.value)}
            >
              <SelectOptionItem option={option} />
              {selectedOption === option && <Check size={18} />}
            </button>
          ))}
        </div>
      )
    return (
      <EidosFileCommandCombobox
        open={optionsOpen}
        onOpenChange={setOptionsOpen}
        title={t("Choose option")}
        searchPlaceholder={t("Search options…")}
        emptyText={t("No results")}
        contentClassName="w-[220px]"
        trigger={
          <button
            type="button"
            role="combobox"
            aria-expanded={optionsOpen}
            className={cn(
              "flex h-7 w-full min-w-0 items-center justify-between gap-1 rounded-md border border-input bg-transparent px-2 text-xs shadow-xs outline-none",
              !selectedOption && "text-muted-foreground"
            )}
          >
            <span className="min-w-0 truncate">
              {selectedOption ? (
                <SelectOptionItem
                  option={selectedOption}
                  className="max-w-[190px]"
                />
              ) : (
                t("Choose option")
              )}
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
          </button>
        }
      >
        <CommandGroup>
          {options.map((option) => (
            <CommandItem
              key={option.value}
              value={option.value}
              onSelect={() => {
                onChange(option.value)
                setOptionsOpen(false)
              }}
              className="text-xs"
            >
              <SelectOptionItem option={option} className="max-w-[170px]" />
              {option.value === currentValue && (
                <Check className="ml-auto h-3.5 w-3.5" />
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      </EidosFileCommandCombobox>
    )
  }
  if (displayType === "checkbox") {
    return (
      <Select
        value={String(rule.value ?? true)}
        onValueChange={(value) => onChange(value === "true")}
      >
        <SelectTrigger className="h-7 min-w-0 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="true">{t("Checked")}</SelectItem>
          <SelectItem value="false">{t("Unchecked")}</SelectItem>
        </SelectContent>
      </Select>
    )
  }
  if (displayType === "date" || displayType === "datetime") {
    return (
      <EidosFileDateFilterValue
        key={rule.operator}
        type={displayType}
        value={rule.value}
        range={rule.operator === "is-between"}
        inline={inlineDatePicker}
        onInvalidChange={onInvalidDateChange}
        onChange={onChange}
      />
    )
  }
  return (
    <FilterTextInput
      fieldName={
        interactionMode === "mobile" ? queryFieldLabel(field, t) : undefined
      }
      numeric={displayType === "number" || displayType === "rating"}
      value={String(
        Array.isArray(rule.value) ? (rule.value[0] ?? "") : (rule.value ?? "")
      )}
      onChange={(value, options) =>
        onChange(
          displayType === "number" || displayType === "rating"
            ? value === ""
              ? ""
              : Number(value)
            : value,
          options
        )
      }
    />
  )
}

const MAX_FILTER_GROUP_DEPTH = 2

function countFilterNodes(group: EidosFileFilterGroup): number {
  return (
    1 +
    group.children.reduce(
      (count, child) =>
        count + (child.type === "group" ? countFilterNodes(child) : 1),
      0
    )
  )
}

export function countFilterRules(group: EidosFileFilterGroup): number {
  return group.children.reduce(
    (count, child) =>
      count + (child.type === "rule" ? 1 : countFilterRules(child)),
    0
  )
}

function EidosFileFilterRuleEditor({
  fields,
  rule,
  source,
  fixedField = false,
  onInvalidDateChange,
  onChange,
  onRemove,
  getOperators = operatorsForField,
  renderValue,
  fieldGroup,
}: {
  fields: EidosFileFieldInfo[]
  rule: EidosFileFilterRule
  source?: EidosFileEditorDataSource
  fixedField?: boolean
  onInvalidDateChange?: (invalid: boolean) => void
  onChange: (
    rule: EidosFileFilterRule,
    options?: EidosFileFilterChangeOptions
  ) => void
  onRemove?: () => void
} & EidosFileFilterEditorOptions) {
  const {
    translate: t,
    interactionMode,
    calendarTimeZoneData,
    calendarPeriodTimeZoneData,
    calendarWindowVersion,
  } = useEidosFileUI()
  const field = fields.find(
    (candidate) => eidosFileFieldKey(candidate) === rule.field
  )
  if (!field)
    return (
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        {t("Filtered property unavailable")}
        {onRemove && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label={t("Remove filter")}
            onClick={onRemove}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    )
  const customValue = renderValue?.(field, rule, (value) =>
    onChange({ ...rule, value }, { immediate: true })
  )
  const operators = getOperators(field)
  const availableOperators = operators.filter(
    (operator) =>
      operator !== "is-in-calendar-window" &&
      (operator !== "is-in-calendar-period" ||
        rule.operator === operator ||
        calendarPeriodTimeZoneData?.includes(
          calendarTimeZoneData ?? EIDOS_FILE_CALENDAR_TIME_ZONE_DATA
        ))
  )
  const conditions = checkboxConditions.filter((condition) =>
    availableOperators.includes(condition.operator)
  )
  const checkboxCondition =
    fieldDisplayType(field) === "checkbox" && customValue == null
      ? conditions.find(
          (condition) =>
            condition.operator === rule.operator &&
            (emptyOperators.has(rule.operator) ||
              condition.value === rule.value)
        )
      : undefined
  const separatePeriods =
    interactionMode === "mobile" &&
    !fixedField &&
    availableOperators.includes("is-in-calendar-period")
  const supportsWindows =
    calendarWindowVersion === 1 && operators.includes("is-in-calendar-window")
  const legacyPeriod =
    rule.operator === "is-in-calendar-period" &&
    isEidosFileCalendarPeriodValue(rule.value) &&
    (rule.value.offset !== 0 || separatePeriods)
  const relative =
    rule.operator === "is-in-calendar-window" ||
    (rule.operator === "is-in-calendar-period" && !legacyPeriod)
  return (
    <div
      data-relative-rule={relative || legacyPeriod || undefined}
      data-absolute-date-rule={
        (fixedField &&
          !relative &&
          !legacyPeriod &&
          ["date", "datetime"].includes(fieldDisplayType(field))) ||
        undefined
      }
      className={cn(
        "grid items-start gap-1.5",
        fixedField && interactionMode !== "mobile"
          ? "grid-cols-1"
          : checkboxCondition
            ? "eidos-filter-rule eidos-filter-checkbox-rule"
            : "eidos-filter-rule"
      )}
    >
      {!fixedField && (
        <Select
          value={eidosFileFieldKey(field)}
          onValueChange={(fieldId) => {
            const nextField = fields.find(
              (candidate) => eidosFileFieldKey(candidate) === fieldId
            )
            if (nextField)
              onChange(
                (interactionMode === "mobile"
                  ? mobileDefaultRule
                  : defaultRule)(nextField, getOperators),
                {
                  immediate: true,
                }
              )
          }}
        >
          <SelectTrigger
            className="eidos-query-choice h-7 min-w-0 gap-1 text-xs [&>span]:min-w-0 [&>span]:truncate"
            aria-label={t("Field")}
            data-eidos-file-filter-field
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {groupedFilterFields(fields, fieldGroup).map((group) => (
              <SelectPrimitive.Group key={group.label}>
                {group.label && (
                  <SelectPrimitive.Label className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                    {group.label}
                  </SelectPrimitive.Label>
                )}
                {group.fields.map((candidate) => (
                  <SelectItem
                    key={eidosFileFieldKey(candidate)}
                    value={eidosFileFieldKey(candidate)}
                  >
                    <span className="inline-flex max-w-full items-center gap-1.5">
                      <QueryFieldIcon field={candidate} />
                      <span className="truncate">
                        {queryFieldLabel(candidate, t)}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPrimitive.Group>
            ))}
          </SelectContent>
        </Select>
      )}
      {checkboxCondition ? (
        <div
          className="min-w-0"
          data-eidos-file-filter-value={fixedField ? "" : undefined}
        >
          <CheckboxConditionSelect
            field={field}
            source={source}
            condition={checkboxCondition}
            conditions={conditions}
            onChange={(condition) =>
              onChange({
                ...rule,
                operator: condition.operator,
                value: condition.value,
              })
            }
          />
        </div>
      ) : (
        <>
          <Select
            value={relative ? "relative-date" : rule.operator}
            onValueChange={(selected: string) => {
              if (
                separatePeriods &&
                selected === "relative-date" &&
                supportsWindows
              ) {
                onChange(
                  {
                    ...rule,
                    operator: "is-in-calendar-window",
                    value: { unit: "day", direction: "next", count: 7 },
                  },
                  { immediate: true }
                )
                return
              }
              const operator = (
                selected === "relative-date"
                  ? "is-in-calendar-period"
                  : selected
              ) as EidosFileFilterOperator
              const relative = operator === "is-in-calendar-period"
              const between = operator === "is-between"
              const membership =
                eidosFileFieldQueryCapabilities(field).membership
              const multiple =
                membership && multipleValueOperators.has(operator)
              const currentIsStructured =
                rule.value !== null &&
                typeof rule.value === "object" &&
                !Array.isArray(rule.value)
              const nextValue: EidosFileFilterRuleValue | undefined =
                emptyOperators.has(operator)
                  ? undefined
                  : relative
                    ? { unit: "day", offset: 0 }
                    : between
                      ? ["", ""]
                      : multiple
                        ? Array.isArray(rule.value)
                          ? rule.value
                          : typeof rule.value === "string" && rule.value
                            ? [rule.value]
                            : []
                        : membership && Array.isArray(rule.value)
                          ? (rule.value[0] ?? "")
                          : rule.value === undefined || currentIsStructured
                            ? fieldDisplayType(field) === "checkbox"
                              ? true
                              : ""
                            : rule.value
              onChange(
                {
                  ...rule,
                  operator,
                  value: nextValue,
                },
                { immediate: true }
              )
            }}
          >
            <SelectTrigger
              className="eidos-query-choice h-auto min-h-7 min-w-0 gap-1 px-2 py-1 text-left text-xs [&>span]:min-w-0 [&>span]:whitespace-normal [&>span]:leading-4 [&>svg]:shrink-0"
              aria-label={t("Filter operator")}
            >
              <SelectValue>
                {fixedField && relative
                  ? `${queryFieldLabel(field, t)} ${t("is relative to today")}`
                  : fixedField &&
                      ["date", "datetime"].includes(fieldDisplayType(field))
                    ? `${queryFieldLabel(field, t)} ${t(operatorLabel(field, rule.operator))}`
                    : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {availableOperators.map((operator) => (
                <SelectItem
                  key={operator}
                  value={
                    operator === "is-in-calendar-period" && !separatePeriods
                      ? "relative-date"
                      : operator
                  }
                >
                  {t(
                    separatePeriods && operator === "is-in-calendar-period"
                      ? "Whole calendar period"
                      : interactionMode === "mobile"
                        ? mobileOperatorLabel(field, operator)
                        : operatorLabel(field, operator)
                  )}
                </SelectItem>
              ))}
              {separatePeriods && supportsWindows && (
                <SelectItem value="relative-date">
                  {t("Is relative to today")}
                </SelectItem>
              )}
              {legacyPeriod && !separatePeriods && (
                <SelectItem value="is-in-calendar-period">
                  {t("In a calendar period")}
                </SelectItem>
              )}
            </SelectContent>
          </Select>
          <div
            className={fixedField ? "min-w-0" : "eidos-filter-value"}
            data-eidos-file-filter-value={fixedField ? "" : undefined}
          >
            {customValue ?? (
              <FilterValueEditor
                field={field}
                rule={rule}
                source={source}
                compact
                inlineDatePicker={fixedField}
                onInvalidDateChange={onInvalidDateChange}
                onRuleChange={
                  calendarWindowVersion === 1 &&
                  operators.includes("is-in-calendar-window")
                    ? onChange
                    : undefined
                }
                onChange={(value, options) =>
                  onChange({ ...rule, value }, options)
                }
              />
            )}
          </div>
        </>
      )}
      {(fixedField || interactionMode === "mobile") &&
        (relative || legacyPeriod) && <RelativeDatePreview rule={rule} />}
      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="eidos-filter-remove h-7 w-7 text-muted-foreground"
          aria-label={t("Remove filter")}
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  )
}

export function directFieldFilterRuleIndex(
  value: EidosFileFilterGroup | null,
  field: EidosFileFieldInfo
): number {
  if (value?.conjunction !== "and") return -1
  const fieldKey = eidosFileFieldKey(field)
  const matching = value.children.flatMap((child, index) =>
    child.type === "rule" && child.field === fieldKey ? [index] : []
  )
  return matching.length === 1 ? matching[0]! : -1
}

function mergeFieldCondition(
  current: EidosFileFilterGroup | null,
  index: number,
  nextDraft: EidosFileFilterRule
): EidosFileFilterGroup {
  return current?.conjunction === "and"
    ? {
        ...current,
        children:
          index >= 0
            ? current.children.map((child, childIndex) =>
                childIndex === index ? nextDraft : child
              )
            : [...current.children, nextDraft],
      }
    : {
        type: "group",
        conjunction: "and",
        children: current ? [current, nextDraft] : [nextDraft],
      }
}

function useMobilePreviewCount(
  source: EidosFileEditorDataSource | undefined,
  { tableId, search }: MobileQueryContext,
  filter?: EidosFileFilterGroup
) {
  const calendar = useEidosFileCalendarExecution()
  const [preview, setPreview] = useState<{
    filter: EidosFileFilterGroup
    count: number
  }>()
  useEffect(() => {
    if (!source?.previewRowCount || !tableId || !filter) return
    let active = true
    const timer = setTimeout(() => {
      void source
        .previewRowCount?.(tableId, {
          filter,
          calendar,
          ...(search ? { search } : {}),
        })
        .then((count) => {
          if (active) setPreview({ filter, count })
        })
        .catch(() => {
          if (active) setPreview(undefined)
        })
    }, 180)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [source, tableId, search, calendar, filter])
  return preview?.filter === filter ? preview?.count : undefined
}

export function MobileColumnCondition({
  field,
  value,
  source,
  context,
  disabled,
  onChange,
  onClose,
  onPendingChange,
}: {
  field: EidosFileFieldInfo
  value: EidosFileFilterGroup | null
  source?: EidosFileEditorDataSource
  context: MobileQueryContext
  disabled: boolean
  onChange: (filter: EidosFileFilterGroup) => Promise<void> | void
  onClose: () => void
  onPendingChange: (pending: boolean) => void
}) {
  const { translate: t } = useEidosFileUI()
  const [invalidDate, setInvalidDate] = useState(false)
  const index = directFieldFilterRuleIndex(value, field)
  const current = value?.children[index]
  const [draft, setDraft] = useState(() =>
    current?.type === "rule" ? current : mobileDefaultRule(field)
  )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const editor = useRef<HTMLDivElement>(null)
  useEidosFilePendingEdit(true)
  const next = useMemo(
    () =>
      !invalidDate && filterRuleIsComplete(draft, [field])
        ? mergeFieldCondition(value, index, draft)
        : undefined,
    [value, index, draft, field, invalidDate]
  )
  const count = useMobilePreviewCount(source, context, next)
  async function apply() {
    if (disabled || pending || !next || focusInvalidDateFilter(editor.current))
      return
    setPending(true)
    onPendingChange(true)
    setError("")
    try {
      await onChange(next)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Unable to update filters"))
    } finally {
      onPendingChange(false)
      setPending(false)
    }
  }
  return (
    <div
      ref={editor}
      className="mobile-condition-page mobile-column-condition"
      data-kind="rule"
      aria-busy={pending}
    >
      <div className="mobile-condition-body">
        <div className="mobile-column-label">
          <QueryFieldIcon field={field} />
          {queryFieldLabel(field, t)}
        </div>
        {value?.children.length && index < 0 ? (
          <p>
            {t("Match alongside existing conditions and keep their groups.")}
          </p>
        ) : null}
        <fieldset
          disabled={disabled || pending}
          className="m-0 min-w-0 border-0 p-0"
        >
          <EidosFileFilterRuleEditor
            fields={[field]}
            rule={draft}
            fixedField
            source={source}
            onInvalidDateChange={setInvalidDate}
            onChange={setDraft}
          />
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="eidos-query-footer flex items-center justify-between">
        <QueryCount count={invalidDate ? undefined : count} />
        <button
          type="button"
          className="mobile-query-done"
          disabled={disabled || pending || !next}
          onClick={apply}
        >
          {t("Apply condition")}
        </button>
      </div>
    </div>
  )
}

export function EidosFileFieldFilterEditor({
  field,
  value,
  source,
  disabled = false,
  onChange,
  onClose,
  onBack,
  onPendingChange,
}: {
  field: EidosFileFieldInfo
  value: EidosFileFilterGroup | null
  source?: EidosFileEditorDataSource
  disabled?: boolean
  onChange: (filter: EidosFileFilterGroup) => Promise<void> | void
  onClose: () => void
  onBack: () => void
  onPendingChange?: (pending: boolean) => void
}) {
  const { translate: t } = useEidosFileUI()
  useEidosFilePendingEdit(true)
  const editorRef = useRef<HTMLDivElement>(null)
  const initialDraft = (() => {
    const index = directFieldFilterRuleIndex(value, field)
    const current = index >= 0 ? value?.children[index] : undefined
    return current?.type === "rule" ? current : defaultRule(field)
  })()
  const valueRef = useRef(value)
  valueRef.current = value
  const persistence = useOptimisticQueryMutation<EidosFileFilterRule>({
    value: initialDraft,
    equals: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    canPersist: (rule) => filterRuleIsComplete(rule, [field]),
    fallbackError: t("Unable to update filters"),
    onChange: async (nextDraft) => {
      const current = valueRef.current
      const index = directFieldFilterRuleIndex(current, field)
      const next = mergeFieldCondition(current, index, nextDraft)
      await onChange(next)
      valueRef.current = next
    },
  })
  const { draft, pending, error, update, flush, retry } = persistence
  const [removeError, setRemoveError] = useState<string | null>(null)
  const relative =
    draft.operator === "is-in-calendar-period" ||
    draft.operator === "is-in-calendar-window"
  const dateKind = fieldDisplayType(field)
  const absoluteDate =
    !relative && (dateKind === "date" || dateKind === "datetime")
  const callbacksRef = useRef({ onClose, onPendingChange })
  callbacksRef.current = { onClose, onPendingChange }
  const reportedPendingRef = useRef(false)
  useEffect(() => {
    const valueControl = editorRef.current?.querySelector<HTMLElement>(
      '[data-eidos-file-filter-value] input, [data-eidos-file-filter-value] button[role="combobox"]'
    )
    const operatorControl = editorRef.current?.querySelector<HTMLElement>(
      'button[role="combobox"]'
    )
    ;(valueControl ?? operatorControl)?.focus({ preventScroll: true })
    return () => {
      if (reportedPendingRef.current) {
        reportedPendingRef.current = false
        callbacksRef.current.onPendingChange?.(false)
      }
    }
  }, [])
  useEffect(() => {
    if (reportedPendingRef.current === pending) return
    reportedPendingRef.current = pending
    callbacksRef.current.onPendingChange?.(pending)
  }, [pending])
  return (
    <div
      ref={editorRef}
      className={cn(
        "max-w-full p-3",
        draft.operator === "is-in-calendar-period" ||
          draft.operator === "is-in-calendar-window"
          ? "eidos-relative-date-panel"
          : absoluteDate
            ? "eidos-absolute-date-panel"
            : "w-80"
      )}
      data-date-kind={absoluteDate ? dateKind : undefined}
      aria-busy={pending || undefined}
    >
      <fieldset
        disabled={pending && !relative}
        className="m-0 min-w-0 border-0 p-0"
      >
        {relative && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="eidos-relative-date-more"
                aria-label={t("More actions")}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-44 p-1" align="end">
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-editor-hover"
                onClick={onBack}
              >
                <ChevronLeft className="h-4 w-4" />
                {t("Back")}
              </button>
              <button
                type="button"
                disabled={disabled || pending}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-editor-hover"
                onClick={async () => {
                  setRemoveError(null)
                  const current = valueRef.current
                  const index = directFieldFilterRuleIndex(current, field)
                  if (current && index >= 0) {
                    try {
                      await onChange({
                        ...current,
                        children: current.children.filter(
                          (_, childIndex) => childIndex !== index
                        ),
                      })
                      onClose()
                    } catch (cause) {
                      setRemoveError(
                        cause instanceof Error
                          ? cause.message
                          : t("Unable to update filters")
                      )
                    }
                  }
                }}
              >
                <Trash2 className="h-4 w-4" />
                {t("Remove filter")}
              </button>
            </PopoverContent>
          </Popover>
        )}
        {absoluteDate && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="eidos-absolute-date-back"
            aria-label={t("Back")}
            onClick={() => {
              flush()
              onBack()
            }}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
        )}
        {!relative && !absoluteDate && (
          <div className="mb-3 flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              aria-label={t("Back")}
              onClick={() => {
                flush()
                onBack()
              }}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <p className="text-[10px] text-muted-foreground">{t("Filter")}</p>
              <h3 className="truncate text-xs font-medium">
                {queryFieldLabel(field, t)}
              </h3>
            </div>
          </div>
        )}
        <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
          <EidosFileFilterRuleEditor
            key={disabled ? "disabled" : "enabled"}
            fields={[field]}
            fixedField
            rule={draft}
            source={source}
            onChange={(next, options) => {
              setRemoveError(null)
              update(next, options)
            }}
          />
        </fieldset>
        {error || removeError ? (
          <div className="mt-3 flex items-start justify-between gap-2">
            <p
              className="min-w-0 break-words text-xs text-destructive"
              role="alert"
            >
              {error ?? removeError}
            </p>
            {error ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 shrink-0 px-2 text-xs"
                onClick={retry}
              >
                {t("Retry")}
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="eidos-field-filter-footer mt-3 flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={disabled || pending}
            onClick={() => {
              if (focusInvalidDateFilter(editorRef.current)) return
              flush()
              onClose()
            }}
          >
            {t("Done")}
          </Button>
        </div>
      </fieldset>
    </div>
  )
}

function mobileQueryFieldGroup(field: EidosFileFieldInfo) {
  if (isOptionalEidosFileSystemField(field)) return "System fields"
  if (
    field.type === "formula" ||
    field.type === "lookup" ||
    field.valueKind === "relation"
  )
    return "Computed and related"
  return "Data fields"
}

function MobileQueryFieldSearch() {
  const { translate: t } = useEidosFileUI()
  const [search, setSearch] = useState("")
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="mobile-query-field-search">
      <CommandInput
        ref={input}
        value={search}
        onValueChange={setSearch}
        placeholder={t("Search fields")}
      />
      {search && (
        <button
          type="button"
          aria-label={t("Clear search")}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            setSearch("")
            input.current?.focus()
          }}
        >
          <X size={17} />
        </button>
      )}
    </div>
  )
}

function QueryFieldAddMenu({
  sort = false,
  mobileFilter = false,
  mobileSort,
  fields,
  fieldGroup,
  empty,
  canAddGroup,
  onAddRule,
  onAddGroup,
}: {
  fields: EidosFileFieldInfo[]
  fieldGroup?: EidosFileFilterEditorOptions["fieldGroup"]
  sort?: boolean
  mobileFilter?: boolean
  mobileSort?: { used: ReadonlySet<string>; context?: MobileQueryContext }
  empty: boolean
  canAddGroup: boolean
  onAddRule: (field: EidosFileFieldInfo) => void
  onAddGroup?: (field: EidosFileFieldInfo) => void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const [addingGroup, setAddingGroup] = useState(false)
  const showGroupAction = canAddGroup && !addingGroup
  const used = (field: EidosFileFieldInfo) =>
    mobileSort?.used.has(eidosFileFieldKey(field)) ?? false
  const fieldChoices = (
    <>
      <CommandEmpty>{t("No results")}</CommandEmpty>
      {groupedFilterFields(fields, fieldGroup).map((group) => (
        <CommandGroup
          key={group.label}
          heading={group.label || undefined}
          className={
            group.label
              ? "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
              : undefined
          }
        >
          {group.fields.map((field) => (
            <CommandItem
              key={eidosFileFieldKey(field)}
              value={eidosFileFieldKey(field)}
              keywords={[queryFieldLabel(field, t)]}
              disabled={used(field)}
              onSelect={() => {
                if (used(field)) return
                if (addingGroup) onAddGroup?.(field)
                else onAddRule(field)
                setAddingGroup(false)
                setOpen(false)
              }}
              className="gap-2 text-xs"
            >
              <QueryFieldIcon field={field} />
              <span className="truncate">{queryFieldLabel(field, t)}</span>
              {interactionMode === "mobile" && (
                <span className="ml-auto max-w-[42%] truncate text-xs text-muted-foreground">
                  {used(field)
                    ? t("Already used")
                    : t(
                        eidosFileFieldTypeLabel(field.type) ??
                          (isOptionalEidosFileSystemField(field)
                            ? "System"
                            : field.type)
                      )}
                </span>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      ))}
    </>
  )
  const choices = (
    <Command
      key={addingGroup ? "group" : "condition"}
      label={mobileFilter || mobileSort ? t("Search fields") : undefined}
      className={cn(
        (mobileFilter || mobileSort) && "mobile-query-field-picker",
        mobileSort && "mobile-sort-picker"
      )}
    >
      {addingGroup && (
        <div className="flex items-center gap-1 border-b px-1 py-1 text-xs">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label={t("Back")}
            onClick={() => setAddingGroup(false)}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          {t("Add group")}
        </div>
      )}
      {mobileFilter || mobileSort ? (
        <MobileQueryFieldSearch />
      ) : (
        <CommandInput
          autoFocus={interactionMode !== "mobile"}
          placeholder={t("Find a field…")}
          className="h-8 text-xs"
        />
      )}
      <CommandList
        className={cn(
          showGroupAction && "eidos-filter-field-list overflow-hidden",
          addingGroup &&
            "max-h-[min(300px,calc(var(--radix-popover-content-available-height,100dvh)-6rem))]"
        )}
      >
        {showGroupAction ? (
          <>
            <div
              data-eidos-filter-fields
              className="min-h-0 max-h-[calc(var(--radix-popover-content-available-height)-6rem)] overflow-y-auto overscroll-contain"
            >
              {fieldChoices}
            </div>
            <CommandGroup
              forceMount
              className="sticky bottom-0 shrink-0 border-t bg-popover"
            >
              <CommandItem
                value="add-filter-group"
                onSelect={() => setAddingGroup(true)}
                className="gap-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                {t("Add group")}
              </CommandItem>
            </CommandGroup>
          </>
        ) : (
          fieldChoices
        )}
      </CommandList>
    </Command>
  )
  if (empty) return choices
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setAddingGroup(false)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          disabled={!fields.some((field) => !used(field))}
        >
          <Plus className="h-3.5 w-3.5" />
          {t(sort ? "Add sort" : "Add filter")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-64 p-0"
        aria-label={t(sort ? "Add sort" : "Add filter")}
        mobileHeader={
          mobileSort && (
            <header className="mobile-query-header">
              <button
                type="button"
                aria-label={t("Back")}
                onClick={() => setOpen(false)}
              >
                <ArrowLeft size={20} />
              </button>
              <div className="min-w-0">
                <h2 tabIndex={-1}>{t("Choose sort field")}</h2>
                {mobileSort.context && (
                  <p className="truncate">{mobileSort.context.label}</p>
                )}
              </div>
              <Dialog.Close aria-label={t("Close")}>
                <X size={20} />
              </Dialog.Close>
            </header>
          )
        }
      >
        {choices}
      </PopoverContent>
    </Popover>
  )
}

type FilterNode = EidosFileFilterGroup["children"][number]

function MobileConditionSummary({
  node,
  fields,
}: {
  node: FilterNode
  fields: EidosFileFieldInfo[]
}) {
  const { translate: t } = useEidosFileUI()
  const group = node.type === "group"
  const field = group
    ? undefined
    : fields.find((item) => eidosFileFieldKey(item) === node.field)
  const label = field
    ? queryFieldLabel(field, t)
    : t("Filtered property unavailable")
  const conjunction = group ? t(node.conjunction === "and" ? "And" : "or") : ""
  const names = group
    ? node.children
        .map((child) =>
          child.type === "rule"
            ? fields.find((item) => eidosFileFieldKey(item) === child.field)
            : undefined
        )
        .map((item) => (item ? queryFieldLabel(item, t) : t("Group where")))
    : []
  return (
    <>
      {group ? (
        <Layers size={18} />
      ) : field ? (
        <QueryFieldIcon field={field} />
      ) : (
        <ListFilter size={18} />
      )}
      <span className="mobile-condition-text">
        <strong>{group ? names.join(" " + conjunction + " ") : label}</strong>
        <span>
          {group ? (
            <>
              {t(node.conjunction === "and" ? "All match" : "Any match")} ·{" "}
              {t("{count} conditions", { count: countFilterRules(node) })}
            </>
          ) : field ? (
            <MobileRuleSummary field={field} rule={node} />
          ) : null}
        </span>
      </span>
      <ChevronRight size={16} />
    </>
  )
}

function MobileRuleSummary({
  field,
  rule,
}: {
  field: EidosFileFieldInfo
  rule: EidosFileFilterRule
}) {
  const { translate: t } = useEidosFileUI()
  const value = rule.value
  if (isEidosFileCalendarPeriodValue(value)) {
    const periods = {
      day: ["Yesterday", "Today", "Tomorrow"],
      week: ["Last week", "This week", "Next week"],
      month: ["Last month", "This month", "Next month"],
      year: ["Last year", "This year", "Next year"],
    }
    return t(
      periods[value.unit][value.offset + 1] ??
        operatorLabel(field, rule.operator)
    )
  }
  if (isEidosFileCalendarWindowValue(value))
    return (
      <>
        {t(
          value.direction === "past"
            ? "Past (relative date)"
            : "Next (relative date)"
        )}{" "}
        {value.count} {t(value.unit)}
      </>
    )
  const operator = t(mobileOperatorLabel(field, rule.operator))
  if (emptyOperators.has(rule.operator)) return operator
  const values = Array.isArray(value) ? value : [value]
  if (field.type === "relation")
    return (
      <>
        {operator} {t("{count} selected", { count: values.length })}
      </>
    )
  const options = fieldOptions(field)
  return (
    <>
      {operator}{" "}
      {values.map((v, i) => {
        const option = options.find((item) => item.value === v)
        if (option) return <SelectOptionItem key={i} option={option} />
        const label =
          typeof v === "boolean"
            ? t(v ? "Checked" : "Unchecked")
            : typeof v === "object"
              ? ""
              : String(v ?? "")
        return (
          <span key={i}>
            {i ? (rule.operator === "is-between" ? " – " : ", ") : ""}
            {label}
          </span>
        )
      })}
    </>
  )
}

function MobileConditions({
  group,
  fields,
  depth,
  source,
  onChange,
  fieldGroup,
  remaining,
  context,
}: {
  group: EidosFileFilterGroup
  fields: EidosFileFieldInfo[]
  depth: number
  source?: EidosFileEditorDataSource
  onChange: (
    group: EidosFileFilterGroup,
    options?: EidosFileFilterChangeOptions
  ) => void
  fieldGroup?: EidosFileFilterEditorOptions["fieldGroup"]
  remaining: number
  context: MobileQueryContext
}) {
  const { translate: t } = useEidosFileUI()
  const [edit, setEdit] = useState<{ index: number; node?: FilterNode } | null>(
    null
  )
  const editor = useRef<HTMLDivElement>(null)
  const [invalidDate, setInvalidDate] = useState(false)
  const node = edit?.node
  const isGroup = node?.type === "group"
  const previous = edit && group.children[edit.index]
  const draftField =
    node?.type === "rule"
      ? fields.find((f) => eidosFileFieldKey(f) === node.field)
      : undefined
  const adding = edit?.index === group.children.length
  const title = t(
    isGroup
      ? "Group where"
      : !node
        ? "Choose field"
        : adding
          ? "Add condition"
          : "Edit condition"
  )
  const complete =
    !invalidDate &&
    node &&
    (isGroup
      ? node.children.length > 0 && filterGroupIsComplete(node, fields)
      : filterRuleIsComplete(node, fields))
  const groupPath = useMemo(
    () =>
      isGroup && edit
        ? [...(context.ancestors ?? []), { group, index: edit.index }]
        : undefined,
    [isGroup, edit, context.ancestors, group]
  )
  const previewFilter = useMemo(() => {
    if (!complete || !edit || !node || node === previous) return
    const children = [...group.children]
    children[edit.index] = node
    // Evaluate the pending group in its original position, including outer AND/OR rules.
    let root = { ...group, children }
    for (const parent of [...(context.ancestors ?? [])].reverse()) {
      const siblings = [...parent.group.children]
      siblings[parent.index] = root
      root = { ...parent.group, children: siblings }
    }
    return root
  }, [context.ancestors, complete, edit, node, previous, group])
  const previewCount = useMobilePreviewCount(source, context, previewFilter)
  const update = (children: FilterNode[]) =>
    onChange({ ...group, children }, { immediate: true })
  const changeNode = (next: FilterNode) =>
    setEdit((current) => current && { ...current, node: next })
  const confirm = () => {
    if (!edit || !node || !complete || focusInvalidDateFilter(editor.current))
      return
    const children = [...group.children]
    children[edit.index] = node
    update(children)
    setEdit(null)
  }
  return (
    <>
      <div className="mobile-conditions">
        {group.children.map((child, index) => (
          <div key={index}>
            {index > 0 && (
              <span className="mobile-condition-join">
                {t(group.conjunction === "and" ? "And" : "Or")}
              </span>
            )}
            <div className="mobile-condition">
              <button
                type="button"
                onClick={() => setEdit({ index, node: child })}
              >
                <MobileConditionSummary fields={fields} node={child} />
              </button>
              <button
                type="button"
                aria-label={t(
                  child.type === "rule"
                    ? "Remove filter"
                    : "Remove filter group"
                )}
                onClick={() =>
                  update(group.children.filter((_, i) => i !== index))
                }
              >
                <X size={17} />
              </button>
            </div>
          </div>
        ))}
      </div>
      {depth === 0 && group.children.length === 0 && (
        <div className="mobile-initial-filter">
          <QueryFieldAddMenu
            empty
            canAddGroup={false}
            fields={fields}
            fieldGroup={fieldGroup}
            onAddRule={(field) =>
              setEdit({ index: 0, node: mobileDefaultRule(field) })
            }
          />
        </div>
      )}
      <div className="mobile-condition-add">
        {remaining > 0 && (depth > 0 || group.children.length > 0) && (
          <button
            type="button"
            onClick={() => setEdit({ index: group.children.length })}
          >
            <Plus size={16} />
            {t("Add condition")}
          </button>
        )}
        {remaining > 1 && depth < MAX_FILTER_GROUP_DEPTH && (
          <button
            type="button"
            onClick={() =>
              setEdit({
                index: group.children.length,
                node: { type: "group", conjunction: "and", children: [] },
              })
            }
          >
            <Layers size={16} />
            {t("Add group")}
          </button>
        )}
      </div>
      <Popover
        open={!!edit}
        onOpenChange={(next) => {
          if (!next) setEdit(null)
        }}
      >
        <PopoverContent
          aria-label={title}
          mobileHeader={
            <header className="mobile-query-header">
              <button
                type="button"
                aria-label={t("Back")}
                onClick={() => setEdit(null)}
              >
                <ArrowLeft size={20} />
              </button>
              <div className="min-w-0">
                <h2 tabIndex={-1}>{title}</h2>
                <p className="truncate">{context.label}</p>
              </div>
              <Dialog.Close aria-label={t("Close")}>
                <X size={20} />
              </Dialog.Close>
            </header>
          }
        >
          {edit && (
            <div
              className="mobile-condition-page"
              ref={editor}
              data-kind={node?.type ?? "picker"}
            >
              <div className="mobile-condition-body">
                {groupPath && (
                  <div className="mobile-condition-path">
                    <span>{t("All conditions")}</span>
                    {groupPath.map(({ index }, level) => (
                      <span key={level}>
                        {t("Group {index}", { index: index + 1 })}
                      </span>
                    ))}
                  </div>
                )}
                {!node ? (
                  <QueryFieldAddMenu
                    mobileFilter
                    fields={fields}
                    fieldGroup={(field) => t(mobileQueryFieldGroup(field))}
                    empty
                    canAddGroup={false}
                    onAddRule={(field) => changeNode(mobileDefaultRule(field))}
                  />
                ) : isGroup ? (
                  <EidosFileFilterGroupEditor
                    group={node}
                    fields={fields}
                    depth={depth + 1}
                    source={source}
                    fieldGroup={fieldGroup}
                    onChange={changeNode}
                    mobileContext={{
                      ...context,
                      ancestors: groupPath,
                      resultCount:
                        node === previous ? context.resultCount : previewCount,
                    }}
                    remaining={
                      remaining -
                      countFilterNodes(node) +
                      (previous?.type === "group"
                        ? countFilterNodes(previous)
                        : 0)
                    }
                  />
                ) : (
                  <EidosFileFilterRuleEditor
                    rule={node}
                    fields={fields}
                    source={source}
                    fieldGroup={fieldGroup}
                    onInvalidDateChange={setInvalidDate}
                    onChange={changeNode}
                  />
                )}
              </div>
              {node?.type === "rule" &&
                !!draftField &&
                !complete &&
                (draftField.type === "text" ||
                  draftField.type === "url" ||
                  fieldDisplayType(draftField) === "number") && (
                  <div className="mobile-condition-warning" role="status">
                    {t(
                      "Enter {field} to apply. Existing filters still apply.",
                      { field: queryFieldLabel(draftField, t) }
                    )}
                  </div>
                )}
              {node && (
                <div className="eidos-query-footer flex items-center justify-between">
                  {invalidDate ? (
                    <QueryCount />
                  ) : !complete || node === previous ? (
                    <QueryCount count={context.resultCount} />
                  ) : (
                    <QueryCount count={previewCount} />
                  )}
                  <button
                    className="mobile-query-done"
                    type="button"
                    disabled={!complete}
                    onClick={confirm}
                  >
                    {t(isGroup ? "Apply group" : "Apply condition")}
                  </button>
                </div>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
    </>
  )
}

export function EidosFileFilterGroupEditor({
  fields,
  group,
  mobileContext,
  remaining = 64 - countFilterNodes(group),
  depth,
  source,
  onChange,
  getOperators = operatorsForField,
  renderValue,
  fieldGroup,
  canAdd = true,
  footerAction,
}: {
  mobileContext?: MobileQueryContext
  remaining?: number
  footerAction?: ReactNode
  fields: EidosFileFieldInfo[]
  group: EidosFileFilterGroup
  depth: number
  source?: EidosFileEditorDataSource
  onChange: (
    group: EidosFileFilterGroup,
    options?: EidosFileFilterChangeOptions
  ) => void
  canAdd?: boolean
} & EidosFileFilterEditorOptions) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const allowAdd = canAdd && countFilterNodes(group) < 64
  const updateChild = (
    index: number,
    child: EidosFileFilterRule | EidosFileFilterGroup,
    options?: EidosFileFilterChangeOptions
  ) => {
    onChange(
      {
        ...group,
        children: group.children.map((candidate, childIndex) =>
          childIndex === index ? child : candidate
        ),
      },
      options
    )
  }
  const removeChild = (index: number) => {
    onChange({
      ...group,
      children: group.children.filter((_, childIndex) => childIndex !== index),
    })
  }
  return (
    <div
      className={cn(
        "eidos-filter-group space-y-2",
        depth > 0 && "rounded-md border bg-muted/20 p-2"
      )}
    >
      {interactionMode === "mobile" && group.children.length > 0 ? (
        <div className="mobile-query-match">
          <span>{t("Match conditions")}</span>
          <div role="group" aria-label={t("Match conditions")}>
            {(["and", "or"] as const).map((conjunction) => (
              <button
                key={conjunction}
                type="button"
                aria-pressed={group.conjunction === conjunction}
                onClick={() => {
                  if (conjunction !== group.conjunction)
                    onChange({ ...group, conjunction }, { immediate: true })
                }}
              >
                {t(conjunction === "and" ? "All match" : "Any match")}
              </button>
            ))}
          </div>
        </div>
      ) : (
        group.children.length > 1 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {t(depth === 0 ? "Match conditions" : "Group where")}
            </span>
            <Select
              value={group.conjunction}
              onValueChange={(conjunction: "and" | "or") =>
                onChange({ ...group, conjunction }, { immediate: true })
              }
            >
              <SelectTrigger className="eidos-query-choice h-7 w-fit text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="and">{t("All match")}</SelectItem>
                <SelectItem value="or">{t("Any match")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )
      )}
      {mobileContext ? (
        <MobileConditions
          group={group}
          fields={fields}
          depth={depth}
          source={source}
          fieldGroup={fieldGroup}
          onChange={onChange}
          context={mobileContext}
          remaining={remaining}
        />
      ) : (
        <>
          <div className="space-y-2">
            {group.children.map((child, index) =>
              child.type === "rule" ? (
                <EidosFileFilterRuleEditor
                  key={`rule-${index}-${child.field}`}
                  fields={fields}
                  rule={child}
                  source={source}
                  getOperators={getOperators}
                  renderValue={renderValue}
                  fieldGroup={fieldGroup}
                  onChange={(next, options) =>
                    updateChild(index, next, options)
                  }
                  onRemove={() => removeChild(index)}
                />
              ) : (
                <div
                  key={`group-${index}`}
                  className="grid grid-cols-[minmax(0,1fr)_28px] items-start gap-1.5 pl-3"
                >
                  <EidosFileFilterGroupEditor
                    fields={fields}
                    group={child}
                    depth={depth + 1}
                    source={source}
                    getOperators={getOperators}
                    renderValue={renderValue}
                    fieldGroup={fieldGroup}
                    canAdd={allowAdd}
                    onChange={(next, options) =>
                      updateChild(index, next, options)
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground"
                    aria-label={t("Remove filter group")}
                    onClick={() => removeChild(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )
            )}
          </div>
          <div
            className={cn(
              footerAction &&
                "eidos-query-footer flex flex-wrap items-center justify-between gap-1"
            )}
          >
            {allowAdd && (
              <QueryFieldAddMenu
                fields={fields}
                fieldGroup={fieldGroup}
                empty={depth === 0 && group.children.length === 0}
                canAddGroup={
                  depth < MAX_FILTER_GROUP_DEPTH && countFilterNodes(group) < 63
                }
                onAddRule={(field) => {
                  onChange(
                    {
                      ...group,
                      children: [
                        ...group.children,
                        defaultRule(field, getOperators),
                      ],
                    },
                    { immediate: true }
                  )
                }}
                onAddGroup={(field) => {
                  onChange(
                    {
                      ...group,
                      children: [
                        ...group.children,
                        {
                          type: "group",
                          conjunction: "and",
                          children: [defaultRule(field, getOperators)],
                        },
                      ],
                    },
                    { immediate: true }
                  )
                }}
              />
            )}
            {footerAction}
          </div>
        </>
      )}
    </div>
  )
}

type MobileQueryContext = {
  ancestors?: { group: EidosFileFilterGroup; index: number }[]
  label: string
  resultCount?: number
  tableId?: string
  search?: string
}

function MobileQueryHeader({
  title,
  context,
  clear,
}: {
  title: string
  context?: MobileQueryContext
  clear: ReactNode
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <header className="mobile-query-header">
      <div>{clear}</div>
      <div className="min-w-0">
        <Dialog.Title>{title}</Dialog.Title>
        {context && <p className="truncate">{context.label}</p>}
      </div>
      <Dialog.Close aria-label={t("Close")}>
        <X size={20} />
      </Dialog.Close>
    </header>
  )
}

function QueryCount({ count }: { count?: number }) {
  const { translate: t } = useEidosFileUI()
  return (
    <span className="mobile-query-count" role="status">
      {count != null && (
        <>
          <ListFilter size={16} />
          {t("{count} matches", { count })}
        </>
      )}
    </span>
  )
}

export function EidosFileFilterPopover({
  triggerRef,
  mobileContext,
  embedded = false,
  fields,
  value,
  disabled,
  source,
  onChange,
}: {
  triggerRef?: React.Ref<HTMLButtonElement>
  mobileContext?: MobileQueryContext
  embedded?: boolean
  fields: EidosFileFieldInfo[]
  value: EidosFileFilterGroup | null
  disabled?: boolean
  source?: EidosFileEditorDataSource
  onChange: (filter: EidosFileFilterGroup | null) => Promise<void> | void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const availableFields = useMemo(() => {
    const choices = filterableFields(fields)
    return mobile
      ? [...choices].sort(
          (a, b) =>
            Number(isOptionalEidosFileSystemField(a)) -
            Number(isOptionalEidosFileSystemField(b))
        )
      : choices
  }, [fields, mobile])
  const [open, setOpen] = useState(false)
  const emptyDraft = (): EidosFileFilterGroup => ({
    type: "group",
    conjunction: "and",
    children: [],
  })
  const persistence = useOptimisticQueryMutation<EidosFileFilterGroup>({
    value: value ?? emptyDraft(),
    flushOnUnmount: embedded,
    equals: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    canPersist: (group) => filterGroupIsComplete(group, availableFields),
    fallbackError: t("Unable to update filters"),
    onChange: (next) => onChange(next.children.length > 0 ? next : null),
  })
  const { draft, pending, error, update, reset, flush, retry } = persistence
  useEidosFilePendingEdit(embedded || open || pending)
  const editorRef = useRef<HTMLDivElement>(null)
  const hasRules = draft.children.length > 0
  const incomplete = hasRules && !filterGroupIsComplete(draft, availableFields)
  useEffect(() => {
    if (mobile || !hasRules || document.activeElement !== document.body) return
    const root = editorRef.current
    const control =
      root?.querySelector<HTMLElement>(
        "[data-eidos-file-filter-value] input"
      ) ?? root?.querySelector<HTMLElement>('button[role="combobox"]')
    control?.focus({ preventScroll: true })
  }, [hasRules, mobile])
  const wasOpenRef = useRef(false)
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      reset(value ?? emptyDraft())
    }
    wasOpenRef.current = open
  }, [open, value])
  const clearAction = (draft.children.length > 0 || value) && (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="ml-auto h-7 gap-1.5 px-2 text-xs text-muted-foreground"
      disabled={disabled}
      onClick={() => update(emptyDraft(), { immediate: true })}
    >
      {t(mobile && embedded ? "Reset" : "Clear")}
    </Button>
  )
  const content = (
    <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
      <EidosFileFilterGroupEditor
        fields={availableFields}
        fieldGroup={
          mobile
            ? (field) =>
                isOptionalEidosFileSystemField(field) ? t("System") : ""
            : undefined
        }
        group={draft}
        mobileContext={mobile && !embedded ? mobileContext : undefined}
        depth={0}
        source={source}
        onChange={update}
        footerAction={!mobile && clearAction}
      />
      {error ? (
        <div className="mt-3 flex items-start justify-between gap-2">
          <p
            className="min-w-0 break-words text-xs text-destructive"
            role="alert"
          >
            {error}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2 text-xs"
            onClick={retry}
          >
            {t("Retry")}
          </Button>
        </div>
      ) : null}
      {mobile && (clearAction || !embedded) && (
        <div className="eidos-query-footer flex items-center justify-between">
          {embedded ? (
            clearAction
          ) : (
            <QueryCount
              count={
                pending || error || incomplete
                  ? undefined
                  : mobileContext?.resultCount
              }
            />
          )}
          {!embedded && (
            <button
              type="button"
              className="mobile-query-done"
              disabled={pending || incomplete}
              onClick={async () => {
                if (await persistence.finish()) setOpen(false)
              }}
            >
              {t("Done")}
            </button>
          )}
        </div>
      )}
    </fieldset>
  )
  if (embedded)
    return (
      <div
        ref={editorRef}
        data-eidos-file-filter-popover=""
        data-mobile-floating="false"
        className="p-2"
        aria-busy={pending}
      >
        {content}
      </div>
    )
  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) flush()
        setOpen(nextOpen)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={value?.children.length ? "secondary" : "ghost"}
          size="sm"
          ref={triggerRef}
          data-eidos-file-query-filter-trigger
          className="eidos-file-workbar-action h-7 gap-1 px-2 text-xs"
          aria-label={t("Filter Eidos File rows")}
          title={t("Filter")}
          disabled={disabled || availableFields.length === 0}
        >
          {mobile ? (
            <ListFilter size={18} />
          ) : (
            <Filter className="h-3.5 w-3.5" />
          )}
          <span className="eidos-file-workbar-action-label">{t("Filter")}</span>
          {value && countFilterRules(value) > 0 ? (
            <span className="text-[10px] text-muted-foreground">
              {countFilterRules(value)}
            </span>
          ) : null}
          {mobile && <ChevronRight className="ml-auto h-4 w-4" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={editorRef}
        onOpenAutoFocus={
          mobile
            ? (event) => {
                event.preventDefault()
                editorRef.current
                  ?.closest<HTMLElement>('[role="dialog"]')
                  ?.focus({ preventScroll: true })
              }
            : undefined
        }
        mobileHeader={
          mobile ? (
            <MobileQueryHeader
              title={t("Filter")}
              context={mobileContext}
              clear={clearAction}
            />
          ) : undefined
        }
        data-eidos-file-filter-popover
        aria-label={t("Filter")}
        align="end"
        className={cn(
          "max-h-[min(640px,calc(100vh-32px))] max-w-[calc(100vw-32px)] overflow-y-auto",
          draft.children.length ? "w-[560px] p-3" : "w-64 p-1"
        )}
        aria-busy={pending ? "true" : undefined}
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}

type SortableSort = EidosFileSort & { id: string }

function SortableSortRow({
  sort,
  index,
  disabled,
  availableFields,
  currentDraft,
  onFieldChange,
  onDirectionChange,
  onRemove,
}: {
  sort: SortableSort
  index: number
  disabled: boolean
  availableFields: EidosFileFieldInfo[]
  currentDraft: EidosFileSort[]
  onFieldChange: (field: string) => void
  onDirectionChange: (direction: "asc" | "desc") => void
  onRemove: () => void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const sortable = useSortable({ id: sort.id, disabled })
  const currentField = availableFields.find(
    (field) => eidosFileFieldKey(field) === sort.field
  )
  return (
    <div
      ref={sortable.setNodeRef}
      data-eidos-file-sortable-sort={sort.id}
      data-dragging={sortable.isDragging || undefined}
      className={cn(
        "grid grid-cols-[20px_minmax(0,1fr)_minmax(0,8.5rem)_28px] items-center gap-1 rounded-md",
        sortable.isDragging && "z-10 bg-accent shadow-sm"
      )}
      style={{
        opacity: sortable.isDragging ? 0.72 : 1,
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      <button
        ref={sortable.setActivatorNodeRef}
        type="button"
        className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center text-muted-foreground/50 outline-hidden hover:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
        aria-label={t("Reorder {field}", {
          field: currentField ? queryFieldLabel(currentField, t) : "",
        })}
        disabled={disabled}
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVertical className="h-3.5 w-3.5" />
        {interactionMode === "mobile" && (
          <span aria-hidden="true">{index + 1}</span>
        )}
      </button>
      <Select value={sort.field} onValueChange={onFieldChange}>
        <SelectTrigger
          className="eidos-query-choice h-7 min-w-0 text-xs"
          aria-label={t("Sort field {index}", { index: index + 1 })}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {availableFields.map((field) => (
            <SelectItem
              key={eidosFileFieldKey(field)}
              value={eidosFileFieldKey(field)}
              disabled={currentDraft.some(
                (candidate, candidateIndex) =>
                  candidateIndex !== index &&
                  candidate.field === eidosFileFieldKey(field)
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <QueryFieldIcon field={field} />
                <span className="truncate">{queryFieldLabel(field, t)}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={sort.direction} onValueChange={onDirectionChange}>
        <SelectTrigger
          className="eidos-query-choice h-7 text-xs"
          aria-label={t("Sort direction {index}", {
            index: index + 1,
          })}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="asc">
            <span className="flex items-center gap-1">
              <ArrowUp className="size-3.5 shrink-0 text-muted-foreground" />
              {t("Ascending")}
            </span>
          </SelectItem>
          <SelectItem value="desc">
            <span className="flex items-center gap-1">
              <ArrowDown className="size-3.5 shrink-0 text-muted-foreground" />
              {t("Descending")}
            </span>
          </SelectItem>
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground"
        aria-label={t("Remove sort")}
        onClick={onRemove}
      >
        {interactionMode === "mobile" ? (
          <X size={18} />
        ) : (
          <Trash2 className="h-3.5 w-3.5" />
        )}
      </Button>
    </div>
  )
}

export function EidosFileSortPopover({
  triggerRef,
  mobileContext,
  embedded = false,
  fields,
  value,
  disabled,
  onChange,
}: {
  triggerRef?: React.Ref<HTMLButtonElement>
  mobileContext?: MobileQueryContext
  embedded?: boolean
  fields: EidosFileFieldInfo[]
  value: EidosFileSort[]
  disabled?: boolean
  onChange: (sorts: EidosFileSort[]) => Promise<void> | void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const availableFields = useMemo(() => sortableFields(fields), [fields])
  const [open, setOpen] = useState(false)
  const persistence = useOptimisticQueryMutation<EidosFileSort[]>({
    value,
    flushOnUnmount: embedded,
    equals: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    fallbackError: t("Unable to update sorts"),
    onChange,
  })
  const { draft, pending, error, update, reset, flush, retry } = persistence
  const sortableDraft = useMemo(
    () => draft.map((sort) => ({ ...sort, id: sort.field })),
    [draft]
  )
  useEidosFilePendingEdit(embedded || open || pending)
  const wasOpenRef = useRef(false)
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      reset(value)
    }
    wasOpenRef.current = open
  }, [open, value])
  const sheet = interactionMode === "mobile" && !embedded
  const clearSort = draft.length ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 gap-1.5 text-xs text-muted-foreground"
      disabled={disabled}
      onClick={() => update([], { immediate: true })}
    >
      {t("Clear")}
    </Button>
  ) : null
  const usedSorts = new Set(draft.map((item) => item.field))
  const sortGroup = (field: EidosFileFieldInfo) => {
    if (sheet) return t(mobileQueryFieldGroup(field))
    return isOptionalEidosFileSystemField(field) ? t("System") : ""
  }
  const addSort = (
    <QueryFieldAddMenu
      sort
      mobileSort={
        sheet ? { used: usedSorts, context: mobileContext } : undefined
      }
      empty={false}
      canAddGroup={false}
      fields={availableFields
        .filter((field) => sheet || !usedSorts.has(eidosFileFieldKey(field)))
        .sort(
          (a, b) =>
            Number(isOptionalEidosFileSystemField(a)) -
            Number(isOptionalEidosFileSystemField(b))
        )}
      fieldGroup={sortGroup}
      onAddRule={(field) =>
        update(
          (current) => [
            ...current,
            { field: eidosFileFieldKey(field), direction: "asc" },
          ],
          { immediate: true }
        )
      }
    />
  )
  const content = (
    <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
      <div className="px-1 py-0.5 text-xs font-medium text-muted-foreground">
        {t(
          sheet
            ? "Sort from top to bottom. Ties use the next field."
            : "Sort this view"
        )}
      </div>
      <div className="mt-2">
        {draft.length === 0 ? (
          <p className="py-3 text-center text-xs text-muted-foreground">
            {t("Rows use their original order.")}
          </p>
        ) : null}
        {sortableDraft.length ? (
          <SortableContainer
            items={sortableDraft}
            className="space-y-1.5"
            disabled={disabled}
            onReorder={(next) => {
              update(
                next.map(({ id: _id, ...sort }) => sort),
                { immediate: true }
              )
            }}
            renderItem={(sort, index) => (
              <SortableSortRow
                key={sort.id}
                sort={sort}
                index={index}
                disabled={Boolean(disabled)}
                availableFields={availableFields}
                currentDraft={draft}
                onFieldChange={(field) =>
                  update(
                    (current) =>
                      current.map((candidate, candidateIndex) =>
                        candidateIndex === index
                          ? { ...candidate, field }
                          : candidate
                      ),
                    { immediate: true }
                  )
                }
                onDirectionChange={(direction) =>
                  update(
                    (current) =>
                      current.map((candidate, candidateIndex) =>
                        candidateIndex === index
                          ? { ...candidate, direction }
                          : candidate
                      ),
                    { immediate: true }
                  )
                }
                onRemove={() =>
                  update(
                    (current) =>
                      current.filter(
                        (_, candidateIndex) => candidateIndex !== index
                      ),
                    { immediate: true }
                  )
                }
              />
            )}
          />
        ) : null}
        {sheet && <div className="mobile-add-sort">{addSort}</div>}
        {sheet && sortableDraft.length > 1 && (
          <p className="mobile-sort-tip">
            {t("Drag to reorder. Tap a field to replace it.")}
          </p>
        )}
      </div>
      {error && sheet ? (
        <div className="mobile-sort-error">
          <details>
            <summary>{t("Save failed. Your draft is still here.")}</summary>
            <p role="alert">{error}</p>
          </details>
          <button type="button" disabled={pending} onClick={() => reset(value)}>
            {t("Discard changes")}
          </button>
        </div>
      ) : error ? (
        <div className="mt-3 flex items-start justify-between gap-2">
          <p
            className="min-w-0 break-words text-xs text-destructive"
            role="alert"
          >
            {error}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2 text-xs"
            onClick={retry}
          >
            {t("Retry")}
          </Button>
        </div>
      ) : null}
      <div className="eidos-query-footer mt-3 flex items-center justify-between">
        {sheet ? (
          <QueryCount count={mobileContext?.resultCount} />
        ) : (
          <>
            {addSort}
            {clearSort}
          </>
        )}
        {interactionMode === "mobile" && !embedded && (
          <button
            type="button"
            className="mobile-query-done"
            disabled={pending}
            onClick={async () => {
              if (await persistence.finish()) setOpen(false)
            }}
          >
            {t(error ? "Retry save" : "Done")}
          </button>
        )}
      </div>
    </fieldset>
  )
  if (embedded)
    return (
      <div
        data-eidos-file-sort-popover=""
        data-mobile-floating="false"
        className="p-2"
        aria-busy={pending}
      >
        {content}
      </div>
    )
  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && sheet && (pending || error)) return
        if (!nextOpen) flush()
        setOpen(nextOpen)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={value.length ? "secondary" : "ghost"}
          size="sm"
          ref={triggerRef}
          data-eidos-file-query-sort-trigger
          className="eidos-file-workbar-action h-7 gap-1 px-2 text-xs"
          aria-label={t("Sort Eidos File rows")}
          title={t("Sort")}
          disabled={disabled || availableFields.length === 0}
        >
          {interactionMode === "mobile" ? (
            <ArrowDownAZ size={18} />
          ) : (
            <ArrowUpDown className="h-3.5 w-3.5" />
          )}
          <span className="eidos-file-workbar-action-label">{t("Sort")}</span>
          {value.length ? (
            <span className="text-[10px] text-muted-foreground">
              {value.length}
            </span>
          ) : null}
          {interactionMode === "mobile" && (
            <ChevronRight className="ml-auto h-4 w-4" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        mobileHeader={
          sheet ? (
            <MobileQueryHeader
              title={t("Sort")}
              context={mobileContext}
              clear={clearSort}
            />
          ) : undefined
        }
        data-eidos-file-sort-popover
        aria-label={t("Sort")}
        align="end"
        className="w-[360px] max-w-[calc(100vw-1rem)] p-2"
        aria-busy={pending ? "true" : undefined}
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}

export function EidosFileQueryToolbar({
  fields,
  filter,
  sorts,
  search,
  source,
  disabled,
  mutationsDisabled,
  focusSearchToken = 0,
  searchResultCount,
  searchResultIndex,
  onSearchChange,
  onNavigateSearch,
  onFilterChange,
  onSortsChange,
}: {
  fields: EidosFileFieldInfo[]
  filter: EidosFileFilterGroup | null
  sorts: EidosFileSort[]
  search: string
  source?: EidosFileEditorDataSource
  disabled?: boolean
  mutationsDisabled?: boolean
  focusSearchToken?: number
  searchResultCount?: number | null
  searchResultIndex?: number | null
  onSearchChange: (search: string) => void
  onNavigateSearch?: (direction: "next" | "previous") => void
  onFilterChange: (filter: EidosFileFilterGroup | null) => Promise<void> | void
  onSortsChange: (sorts: EidosFileSort[]) => Promise<void> | void
}) {
  const { translate: t, queryEditingDisabled } = useEidosFileUI()
  const hasSearchableFields = useMemo(
    () =>
      queryCandidateFields(fields).some(
        (field) => eidosFileFieldQueryCapabilities(field).searchable
      ),
    [fields]
  )
  const searchNavigation = useEidosFileSearchNavigation()
  const resolvedSearchResultCount =
    searchResultCount === undefined
      ? (searchNavigation?.searchResultCount ?? null)
      : searchResultCount
  const resolvedSearchResultIndex =
    searchResultIndex === undefined
      ? (searchNavigation?.searchResultIndex ?? null)
      : searchResultIndex
  const navigateSearch =
    onNavigateSearch ?? searchNavigation?.navigateSearchResults
  const searchFocus = useEidosFileSearchFocus()
  const inputRef = useRef<HTMLInputElement>(null)
  const searchTriggerRef = useRef<HTMLButtonElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const pendingReturnFocusRef = useRef(false)
  const [showSearch, setShowSearch] = useState(Boolean(search))
  useEffect(() => {
    if (!showSearch) return
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !inputRef.current?.parentElement?.contains(active)
    ) {
      returnFocusRef.current = active
    }
    inputRef.current?.focus()
  }, [showSearch])
  useLayoutEffect(() => {
    if (showSearch || !pendingReturnFocusRef.current) return
    pendingReturnFocusRef.current = false
    if (document.activeElement !== document.body) return
    const previous = returnFocusRef.current
    const target = previous?.isConnected ? previous : searchTriggerRef.current
    target?.focus({ preventScroll: true })
  }, [showSearch])
  const closeSearch = () => {
    onSearchChange("")
    setShowSearch(false)
    pendingReturnFocusRef.current = !searchFocus?.restoreFocus()
  }
  useEffect(() => {
    if (focusSearchToken <= 0) return
    setShowSearch(true)
    inputRef.current?.focus()
  }, [focusSearchToken])
  useEffect(() => {
    if (search) setShowSearch(true)
  }, [search])
  const hasSearch = search.trim().length > 0
  const hasResults =
    hasSearch &&
    resolvedSearchResultCount !== null &&
    resolvedSearchResultCount > 0
  const resultStatus = !hasSearch
    ? ""
    : resolvedSearchResultCount === null
      ? t("Searching")
      : resolvedSearchResultCount === 0
        ? t("No results")
        : t("{index} of {count}", {
            index: (resolvedSearchResultIndex ?? 0) + 1,
            count: resolvedSearchResultCount,
          })
  return (
    <div
      className="flex min-w-0 shrink-0 items-center gap-0.5"
      data-eidos-file-query-toolbar
    >
      {showSearch ? (
        <div
          className="eidos-file-workbar-search flex h-7 items-center rounded-md border bg-background pl-2 pr-1 shadow-xs"
          onKeyDown={(event) => {
            if (
              event.key !== "Escape" ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return
            event.preventDefault()
            event.stopPropagation()
            closeSearch()
          }}
        >
          <Search className="mr-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="search"
            value={search}
            placeholder={t("Search rows")}
            className="min-w-0 flex-1 bg-transparent text-xs outline-hidden placeholder:text-muted-foreground"
            onChange={(event) => onSearchChange(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              )
                return
              if (event.key === "Enter" && hasResults) {
                event.preventDefault()
                navigateSearch?.(event.shiftKey ? "previous" : "next")
              }
            }}
          />
          {hasSearch ? (
            <span
              className="ml-1 shrink-0 text-[10px] tabular-nums text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              {resultStatus}
            </span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-0.5 h-5 w-5 shrink-0 text-muted-foreground"
            aria-label={t("Previous search result")}
            title={t("Previous result (Shift+Enter)")}
            disabled={!hasResults}
            onClick={() => navigateSearch?.("previous")}
          >
            <ChevronUp className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 shrink-0 text-muted-foreground"
            aria-label={t("Next search result")}
            title={t("Next result (Enter)")}
            disabled={!hasResults}
            onClick={() => navigateSearch?.("next")}
          >
            <ChevronDown className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 shrink-0 text-muted-foreground"
            aria-label={t("Close search")}
            onClick={closeSearch}
          >
            <X className="h-3 w-3" />
          </Button>
        </div>
      ) : (
        <Button
          ref={searchTriggerRef}
          type="button"
          variant="ghost"
          size="sm"
          className="eidos-file-workbar-action h-7 gap-1 px-2 text-xs"
          aria-label={t("Search Eidos File rows")}
          title={t("Search")}
          disabled={disabled || !hasSearchableFields}
          onClick={() => setShowSearch(true)}
        >
          <Search className="h-3.5 w-3.5" />
          <span className="eidos-file-workbar-action-label">{t("Search")}</span>
        </Button>
      )}
      <EidosFileFilterPopover
        fields={fields}
        value={filter}
        source={source}
        disabled={disabled || mutationsDisabled || queryEditingDisabled}
        onChange={onFilterChange}
      />
      <EidosFileSortPopover
        fields={fields}
        value={sorts}
        disabled={disabled || mutationsDisabled || queryEditingDisabled}
        onChange={onSortsChange}
      />
    </div>
  )
}
