import {
  eidosFileOptionColor,
  eidosFileSelectOptions,
} from "./eidos-file-field-properties"
import { SummaryValue } from "./mobile-summary-value"
import { useMobileDraftDefaults } from "./mobile-draft-context"
import { mobileRecordSummary } from "./eidos-file-record-card-layout"
import { EidosFileRecordCover } from "./eidos-file-record-card"
import type { EidosFileRecordFocus } from "./eidos-file-record-focus"
import {
  projectEidosFileCalendarInstant,
  resolveEidosFileCalendarInstant,
} from "@eidos.space/eidos-file"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowMutationResult,
  EidosFileRelationValue,
  EidosFileSqlPrimitive,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  FileEntry,
} from "@eidos.space/eidos-file"
import {
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Plus,
} from "lucide-react"

import { Dialog } from "radix-ui"
import { useEidosFileUI } from "./context"
import { getEidosFileUIFormattingLocale } from "./i18n"
import {
  eidosFileDateKey,
  eidosFileInstantFromWallDate,
  eidosFileWallDate,
} from "./eidos-file-date-time"
import { eidosFileErrorMessage } from "./eidos-file-error-message"
import {
  eidosFileContentField,
  eidosFileFieldKey,
  isEidosFileRecordLabelField,
} from "./eidos-file-field-visibility"
import { EidosFileRecordDeleteDialog } from "./eidos-file-record-delete-dialog"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"
import { eidosFileRecordNeighbors } from "./eidos-file-record-navigation"
import {
  eidosFileRecordTitle,
  spaceMobileDate,
} from "./eidos-file-record-format"
import { orderedEidosFileFields } from "./eidos-file-view-layout"
import { cn } from "./lib/cn"
import { useEidosFileRecordInspectorRow } from "./use-eidos-file-record-inspector-row"
import { useEidosFileScrollKeys } from "./use-eidos-file-scroll-keys"
import {
  EidosFileRecordContextMenu,
  MobileRecordActions,
} from "./eidos-file-record-actions"
import { Button } from "./ui/primitives"

export interface EidosFileCalendarRange {
  start: Date
  end: Date
}

export interface EidosFileCalendarPage {
  rows: EidosFileRow[]
  total: number
  nextCursor: string | null
}

export interface EidosFileCalendarPageRequest {
  limit: number
  cursor?: string
  totalHint?: number
}

interface EidosFileCalendarDayPage extends EidosFileCalendarPage {
  loadingMore: boolean
  loadMoreError: string | null
}

const CALENDAR_EXPANDED_DAY_LIMIT = 100
const CALENDAR_LOAD_CONCURRENCY = 3

export type EidosFileCalendarFieldType = "date" | "datetime"
export type EidosFileCalendarCreateMode = "all-days" | "today" | "none"
export type EidosFileCalendarLayout = "month" | "week"

const CALENDAR_COLLAPSED_DAY_LIMIT: Record<EidosFileCalendarLayout, number> = {
  month: 3,
  week: 8,
}

export function eidosFileCalendarLayout(
  value: unknown
): EidosFileCalendarLayout {
  return value === "week" ? value : "month"
}

export function eidosFileCalendarFieldType(
  field: EidosFileFieldInfo
): EidosFileCalendarFieldType | null {
  const type =
    (field.type === "formula" || field.type === "lookup") &&
    typeof field.property?.displayType === "string"
      ? field.property.displayType
      : field.type
  if (type === "date") return "date"
  if (
    type === "datetime" ||
    type === "created-time" ||
    type === "last-edited-time"
  ) {
    return "datetime"
  }
  return null
}

export function eidosFileCalendarDateFields(
  fields: readonly EidosFileFieldInfo[]
): EidosFileFieldInfo[] {
  return fields.filter((field) => eidosFileCalendarFieldType(field) !== null)
}

export function eidosFileCalendarCreateMode(
  field: EidosFileFieldInfo
): EidosFileCalendarCreateMode {
  if (
    field.systemRole === "created-time" ||
    field.systemRole === "updated-time" ||
    field.type === "created-time" ||
    field.type === "last-edited-time"
  ) {
    return "today"
  }
  if (
    field.valueKind === "source" &&
    !field.isDerived &&
    (field.type === "date" || field.type === "datetime")
  ) {
    return "all-days"
  }
  return "none"
}

export function eidosFileCalendarCreateValue(
  field: EidosFileFieldInfo,
  day: Date,
  timeZone?: string,
  calendarTimeZoneData?: string | null
): string | undefined {
  if (eidosFileCalendarCreateMode(field) !== "all-days") return undefined
  if (field.type === "date") return localDateKey(day)
  if (calendarTimeZoneData) {
    const instant = resolveEidosFileCalendarInstant(
      {
        year: day.getFullYear(),
        month: day.getMonth() + 1,
        day: day.getDate(),
        hour: 0,
        minute: 0,
        second: 0,
        millisecond: 0,
      },
      timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      calendarTimeZoneData
    )
    if (!instant)
      throw new Error("The selected day has no unambiguous midnight instant")
    return instant
  }
  const instant = eidosFileInstantFromWallDate(
    new Date(day.getFullYear(), day.getMonth(), day.getDate()),
    timeZone,
    calendarTimeZoneData
  )
  if (!instant) {
    throw new Error("The selected day has no unambiguous midnight instant")
  }
  return instant.toISOString()
}

function localDateKey(date: Date): string {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")
}

export function eidosFileCalendarRowDateKey(
  row: EidosFileRow,
  field: EidosFileFieldInfo,
  timeZone?: string,
  calendarTimeZoneData?: string | null
): string | null {
  const value = row[field.tableColumnName]
  if (typeof value !== "string" || value.length === 0) return null
  if (eidosFileCalendarFieldType(field) === "date") {
    return /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : null
  }
  const instant = new Date(value)
  if (
    calendarTimeZoneData &&
    !Number.isNaN(instant.getTime()) &&
    !projectEidosFileCalendarInstant(
      instant.toISOString(),
      timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      calendarTimeZoneData
    )
  )
    return null
  return Number.isNaN(instant.getTime())
    ? null
    : eidosFileDateKey(instant, timeZone, calendarTimeZoneData)
}

function calendarRowTimeLabel(
  row: EidosFileRow,
  field: EidosFileFieldInfo,
  timeZone?: string,
  calendarTimeZoneData?: string | null,
  locale?: string
): string | null {
  if (eidosFileCalendarFieldType(field) !== "datetime") return null
  const value = row[field.tableColumnName]
  if (typeof value !== "string" || value.length === 0) return null
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) return null
  if (calendarTimeZoneData) {
    const parts = projectEidosFileCalendarInstant(
      instant.toISOString(),
      timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      calendarTimeZoneData
    )
    if (!parts) return instant.toISOString() + " · outside calendar profile"
    return new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(
      new Date(
        Date.UTC(
          parts.year,
          parts.month - 1,
          parts.day,
          parts.hour,
          parts.minute,
          parts.second
        )
      )
    )
  }
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).format(instant)
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function startOfWeek(date: Date, weekStartsOnMonday: boolean): Date {
  const firstDayOfWeek = weekStartsOnMonday ? 1 : 0
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const offset = (start.getDay() - firstDayOfWeek + 7) % 7
  start.setDate(start.getDate() - offset)
  return start
}

function calendarRange(
  anchorDate: Date,
  layout: EidosFileCalendarLayout,
  weekStartsOnMonday: boolean
): EidosFileCalendarRange {
  if (layout === "week") {
    const start = startOfWeek(anchorDate, weekStartsOnMonday)
    const end = new Date(start)
    end.setDate(end.getDate() + 7)
    return { start, end }
  }
  const start = startOfWeek(startOfMonth(anchorDate), weekStartsOnMonday)
  const end = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1)
  const nextWeekStart = startOfWeek(end, weekStartsOnMonday)
  if (nextWeekStart.getTime() !== end.getTime()) {
    nextWeekStart.setDate(nextWeekStart.getDate() + 7)
  }
  end.setTime(nextWeekStart.getTime())
  return { start, end }
}

function shiftCalendarAnchor(
  anchorDate: Date,
  layout: EidosFileCalendarLayout,
  amount: -1 | 1
): Date {
  if (layout === "month") {
    return new Date(anchorDate.getFullYear(), anchorDate.getMonth() + amount, 1)
  }
  const next = new Date(anchorDate)
  next.setDate(next.getDate() + amount * 7)
  return next
}

function mobileDateLabel(
  date: Date,
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions
) {
  return spaceMobileDate(date.toLocaleDateString(locale, options), locale)
}

function MobileCalendarMonth({
  anchor,
  selected,
  locale,
  onPick,
}: {
  anchor: Date
  selected: Date
  locale: string | undefined
  onPick: (date: Date) => void
}) {
  const { translate: t, themeName } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(anchor.getFullYear())
  const label = mobileDateLabel(anchor, locale, {
    year: "numeric",
    month: "long",
  })
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setYear(anchor.getFullYear())
        setOpen(next)
      }}
    >
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="mobile-month-trigger"
          aria-label={label}
        >
          <span>{label}</span>
          <ChevronDown size={16} />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="eidos-mobile-cell-backdrop eidos-mobile-fields-backdrop" />
        <Dialog.Content
          data-eidos-file-root=""
          data-theme={themeName}
          className="eidos-file-root eidos-mobile-cell-sheet mobile-month-picker"
          aria-describedby={undefined}
        >
          <div className="eidos-mobile-sheet-handle" aria-hidden="true" />
          <header>
            <button
              type="button"
              aria-label={t("Previous calendar year")}
              disabled={year <= 100}
              onClick={() => setYear(year - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <Dialog.Title aria-live="polite">
              {new Date(year, 0, 1).toLocaleDateString(locale, {
                year: "numeric",
              })}
            </Dialog.Title>
            <button
              type="button"
              aria-label={t("Next calendar year")}
              disabled={year >= 9999}
              onClick={() => setYear(year + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </header>
          <div className="mobile-month-grid">
            {Array.from({ length: 12 }, (_, month) => {
              const date = new Date(year, month, 1)
              return (
                <button
                  type="button"
                  key={month}
                  data-month={month + 1}
                  aria-label={date.toLocaleDateString(locale, {
                    month: "long",
                    year: "numeric",
                  })}
                  aria-pressed={
                    year === anchor.getFullYear() && month === anchor.getMonth()
                  }
                  onClick={() => {
                    const lastDay = new Date(year, month + 1, 0).getDate()
                    onPick(
                      new Date(
                        year,
                        month,
                        Math.min(selected.getDate(), lastDay)
                      )
                    )
                    setOpen(false)
                  }}
                >
                  {date.toLocaleDateString(locale, { month: "short" })}
                </button>
              )
            })}
          </div>
          <Dialog.Close className="mobile-month-cancel">
            {t("Cancel")}
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function calendarPeriodLabel(
  anchorDate: Date,
  layout: EidosFileCalendarLayout,
  range: EidosFileCalendarRange,
  locale?: string,
  compact = false
): string {
  if (layout === "month") {
    return new Intl.DateTimeFormat(locale, {
      month: "long",
      year: "numeric",
    }).format(anchorDate)
  }
  const end = new Date(range.end)
  end.setDate(end.getDate() - 1)
  const formatter = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year:
      compact && range.start.getFullYear() === end.getFullYear()
        ? undefined
        : "numeric",
  })
  if (compact) {
    const label = formatter.formatRange(range.start, end)
    return range.start.getFullYear() === end.getFullYear()
      ? `${range.start.getFullYear()} · ${label}`
      : label
  }
  return `${formatter.format(range.start)} – ${formatter.format(end)}`
}

function rangeDays(range: EidosFileCalendarRange): Date[] {
  const days: Date[] = []
  for (
    let cursor = new Date(range.start);
    cursor < range.end;
    cursor.setDate(cursor.getDate() + 1)
  ) {
    days.push(new Date(cursor))
  }
  return days
}

function calendarPagesTotal(
  pages: ReadonlyMap<string, EidosFileCalendarDayPage>
): number {
  return Array.from(pages.values()).reduce(
    (total, page) => total + page.total,
    0
  )
}

export function EidosFileCalendarView({
  undoableDelete = false,
  table,
  view,
  disabled = false,
  reloadToken = 0,
  search = "",
  loadRows,
  loadPages,
  loadDayTotals,
  loadRow,
  onCellEdit,
  onOpenRecord,
  recordFocus,
  onAddRow,
  onDeleteRow,
  onImportFiles,
  onImportDroppedFiles,
  onSearchRelation,
  onLayoutChange,
  onRowCountChange,
  onError,
  sidePanel,
}: {
  table: EidosFileTableSnapshot
  view: EidosFileViewInfo
  disabled?: boolean
  reloadToken?: number
  /** External text search folded into the row query by the host loader. */
  search?: string
  loadRows: (
    field: EidosFileFieldInfo,
    range: EidosFileCalendarRange,
    request: EidosFileCalendarPageRequest
  ) => Promise<EidosFileCalendarPage>
  loadDayTotals?: (
    field: EidosFileFieldInfo,
    range: EidosFileCalendarRange
  ) => Promise<Map<string, number> | null>
  loadPages?: (
    field: EidosFileFieldInfo,
    ranges: EidosFileCalendarRange[],
    limit: number
  ) => Promise<EidosFileCalendarPage[] | null>
  loadRow?: (rowId: string) => Promise<EidosFileRow | null>
  onOpenRecord?: (row: EidosFileRow) => void
  recordFocus?: EidosFileRecordFocus
  onCellEdit?: (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => Promise<EidosFileRowMutationResult>
  onAddRow?: (
    field: EidosFileFieldInfo,
    day: Date
  ) => Promise<EidosFileRowMutationResult>
  onDeleteRow?: (row: EidosFileRow) => Promise<void>
  undoableDelete?: boolean
  onImportFiles?: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  onImportDroppedFiles?: (
    files: File[],
    source?: "drop" | "paste"
  ) => Promise<FileEntry[]>
  onSearchRelation?: (
    field: EidosFileFieldInfo,
    query: string
  ) => Promise<EidosFileRelationValue[]>
  onLayoutChange?: (layout: EidosFileCalendarLayout) => void | Promise<void>
  onDateFieldChange?: (field: EidosFileFieldInfo) => void | Promise<void>
  onRowCountChange?: (rowCount: number | null) => void
  onError?: (error: unknown) => void
  sidePanel?: ReactNode
}) {
  const {
    timeZone,
    locale,
    interactionMode,
    themeName,
    translate: t,
    weekStartsOnMonday = true,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const { cover, detail, status } = mobile
    ? mobileRecordSummary(table, view)
    : {}
  const markerColors = useMemo(
    () =>
      new Map(
        status
          ? eidosFileSelectOptions(status).map(
              (option) =>
                [
                  option.value,
                  eidosFileOptionColor(option.color, themeName),
                ] as const
            )
          : []
      ),
    [status, themeName]
  )
  const dateFields = useMemo(
    () => eidosFileCalendarDateFields(table.fields),
    [table.fields]
  )
  const configuredDateField =
    typeof view.properties?.dateField === "string"
      ? view.properties.dateField
      : null
  const dateField =
    dateFields.find(
      (field) => eidosFileFieldKey(field) === configuredDateField
    ) ?? dateFields[0]
  const dateFieldKey = dateField ? eidosFileFieldKey(dateField) : null
  const configuredLayout = eidosFileCalendarLayout(
    view.properties?.calendarLayout
  )
  const [layout, setLayout] =
    useState<EidosFileCalendarLayout>(configuredLayout)
  const [anchorDate, setAnchorDate] = useState(() =>
    eidosFileWallDate(new Date(), timeZone, calendarTimeZoneData)
  )
  const [selectedDate, setSelectedDate] = useState(() =>
    eidosFileWallDate(new Date(), timeZone, calendarTimeZoneData)
  )
  const draftValues = (day: Date) => {
    if (!dateField) return {}
    const value = eidosFileCalendarCreateValue(
      dateField,
      day,
      timeZone,
      calendarTimeZoneData
    )
    return value === undefined ? {} : { [dateField.tableColumnName]: value }
  }
  const draftHost = useMobileDraftDefaults(() => draftValues(selectedDate))
  const [dayPages, setDayPages] = useState<
    Map<string, EidosFileCalendarDayPage>
  >(() => new Map())
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set())
  const [creatingDay, setCreatingDay] = useState<string | null>(null)
  const [deleteRow, setDeleteRow] = useState<EidosFileRow | null>(null)
  const requestGenerationRef = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  useEidosFileScrollKeys(scrollRef)
  const collapsedDayLimit = CALENDAR_COLLAPSED_DAY_LIMIT[layout]
  const initialDayLimit = collapsedDayLimit + 1
  const range = useMemo(
    () => calendarRange(anchorDate, layout, weekStartsOnMonday),
    [anchorDate, layout, weekStartsOnMonday]
  )
  const days = useMemo(() => rangeDays(range), [range])
  const fields = useMemo(
    () => orderedEidosFileFields(table.fields, view),
    [table.fields, view]
  )
  const {
    inspectedRow,
    inspectorLoading,
    inspectorLoadError,
    openInspectorRow: openLocalInspectorRow,
    closeInspectorRow,
    replaceInspectorRow,
    retryInspectorRow,
  } = useEidosFileRecordInspectorRow(loadRow)
  const openInspectorRow = onOpenRecord ?? openLocalInspectorRow
  const inspectorRows = useMemo(
    () => days.flatMap((day) => dayPages.get(localDateKey(day))?.rows ?? []),
    [dayPages, days]
  )
  const inspectorNeighbors = useMemo(
    () => eidosFileRecordNeighbors(inspectorRows, inspectedRow),
    [inspectedRow, inspectorRows]
  )
  const previousInspectorRow = inspectorNeighbors.previous
  const nextInspectorRow = inspectorNeighbors.next

  const rangeKey = `${range.start.getTime()}:${range.end.getTime()}`
  // Hosts recreate loader callbacks and view/table objects on unrelated
  // state changes (opening a record, opening view settings). Reload only
  // when the semantic request changes: range, date field identity/type,
  // saved query, external search, loader capability, limit, or an
  // explicit reload token. Saved view objects are plain JSON data, so
  // stringifying them is a stable semantic fingerprint here.
  const requestKey = [
    table.table.id,
    String(table.viewRowOrderVersion ?? ""),
    view.id,
    dateFieldKey ?? "",
    dateField
      ? `${dateField.type}:${dateField.tableColumnName}:${eidosFileCalendarFieldType(dateField) ?? ""}`
      : "",
    rangeKey,
    initialDayLimit,
    reloadToken,
    timeZone ?? "",
    calendarTimeZoneData ?? "",
    search,
    loadPages ? "pages" : loadDayTotals ? "totals" : "rows",
    view.query ?? "",
    JSON.stringify(view.filter ?? null),
    JSON.stringify(view.sorts ?? []),
    JSON.stringify(view.orderMap ?? null),
    JSON.stringify(view.hiddenFields ?? []),
    JSON.stringify(view.properties ?? null),
  ].join("\u0000")

  const requestRows = async () => {
    if (!dateField) return
    const generation = requestGenerationRef.current + 1
    requestGenerationRef.current = generation
    setLoading(true)
    setLoadError(null)
    // A real request change always starts from an empty page set so stale
    // rows from another table, view, filter, or a failed load never show.
    setDayPages(new Map())
    onRowCountChange?.(null)
    try {
      const loaded = new Map<string, EidosFileCalendarDayPage>()
      const pages = loadPages
        ? await loadPages(
            dateField,
            days.map((day) => {
              const end = new Date(day)
              end.setDate(end.getDate() + 1)
              return { start: new Date(day), end }
            }),
            initialDayLimit
          )
        : null
      if (generation !== requestGenerationRef.current) return
      if (pages) {
        if (pages.length !== days.length)
          throw new Error("Calendar batch returned an incomplete set of days")
        pages.forEach((page, index) =>
          loaded.set(localDateKey(days[index]!), {
            ...page,
            loadingMore: false,
            loadMoreError: null,
          })
        )
        setDayPages(loaded)
        onRowCountChange?.(pages.reduce((total, page) => total + page.total, 0))
        return
      }
      const totals = loadDayTotals
        ? await loadDayTotals(dateField, range)
        : null
      if (generation !== requestGenerationRef.current) return
      const daysToLoad = totals
        ? days.filter((day) => (totals.get(localDateKey(day)) ?? 0) > 0)
        : days
      if (totals) {
        for (const day of days) {
          const total = totals.get(localDateKey(day)) ?? 0
          if (total === 0) {
            loaded.set(localDateKey(day), {
              rows: [],
              total: 0,
              nextCursor: null,
              loadingMore: false,
              loadMoreError: null,
            })
          }
        }
        setDayPages(new Map(loaded))
      }
      for (
        let index = 0;
        index < daysToLoad.length;
        index += CALENDAR_LOAD_CONCURRENCY
      ) {
        const chunk = daysToLoad.slice(index, index + CALENDAR_LOAD_CONCURRENCY)
        const pages = await Promise.all(
          chunk.map(async (day) => {
            const start = new Date(day)
            const end = new Date(day)
            end.setDate(end.getDate() + 1)
            const totalHint = totals?.get(localDateKey(day))
            const page = await loadRows(
              dateField,
              { start, end },
              {
                limit: initialDayLimit,
                ...(totalHint === undefined ? {} : { totalHint }),
              }
            )
            return [
              localDateKey(day),
              {
                ...page,
                loadingMore: false,
                loadMoreError: null,
              },
            ] as const
          })
        )
        if (generation !== requestGenerationRef.current) return
        for (const [key, page] of pages) loaded.set(key, page)
        setDayPages(new Map(loaded))
      }
      onRowCountChange?.(
        Array.from(loaded.values()).reduce(
          (total, page) => total + page.total,
          0
        )
      )
    } catch (error) {
      if (generation !== requestGenerationRef.current) return
      setLoadError(
        eidosFileErrorMessage(
          error,
          "The Eidos File service did not return an error message"
        )
      )
    } finally {
      if (generation === requestGenerationRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    closeInspectorRow()
    setExpandedDays(new Set())
  }, [closeInspectorRow, dateFieldKey, view.id])

  useEffect(() => {
    setLayout(configuredLayout)
  }, [configuredLayout, view.id])

  useEffect(() => {
    if (!dateField) {
      requestGenerationRef.current += 1
      setDayPages(new Map())
      onRowCountChange?.(0)
      return
    }
    void requestRows()
    return () => {
      requestGenerationRef.current += 1
    }
    // requestRows reads the latest render's loaders; requestKey alone
    // decides when a reload happens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey])

  const upsertLoadedRow = (row: EidosFileRow) => {
    if (!dateField) return
    const rowId = String(row._id)
    const targetKey = eidosFileCalendarRowDateKey(
      row,
      dateField,
      timeZone,
      calendarTimeZoneData
    )
    setDayPages((current) => {
      const next = new Map(current)
      for (const [key, page] of next) {
        const rows = page.rows.filter(
          (candidate) => String(candidate._id) !== rowId
        )
        if (rows.length === page.rows.length) continue
        next.set(key, {
          ...page,
          rows,
          total: Math.max(0, page.total - 1),
        })
      }
      const target = targetKey ? next.get(targetKey) : undefined
      if (targetKey && target) {
        next.set(targetKey, {
          ...target,
          rows: [...target.rows, row],
          total: target.total + 1,
        })
      } else if (
        targetKey &&
        days.some((day) => localDateKey(day) === targetKey)
      ) {
        next.set(targetKey, {
          rows: [row],
          total: 1,
          nextCursor: null,
          loadingMore: false,
          loadMoreError: null,
        })
      }
      onRowCountChange?.(calendarPagesTotal(next))
      return next
    })
  }

  const loadMoreDay = async (day: Date, dayKey: string) => {
    if (!dateField) return
    const currentPage = dayPages.get(dayKey)
    if (!currentPage?.nextCursor || currentPage.loadingMore) return
    const generation = requestGenerationRef.current
    setDayPages((current) => {
      const page = current.get(dayKey)
      if (!page) return current
      const next = new Map(current)
      next.set(dayKey, { ...page, loadingMore: true, loadMoreError: null })
      return next
    })
    const start = new Date(day)
    const end = new Date(day)
    end.setDate(end.getDate() + 1)
    try {
      const page = await loadRows(
        dateField,
        { start, end },
        {
          limit: CALENDAR_EXPANDED_DAY_LIMIT,
          cursor: currentPage.nextCursor,
          totalHint: currentPage.total,
        }
      )
      if (generation !== requestGenerationRef.current) return
      setDayPages((current) => {
        const existing = current.get(dayKey)
        if (!existing) return current
        const ids = new Set(existing.rows.map((row) => String(row._id)))
        const rows = [
          ...existing.rows,
          ...page.rows.filter((row) => !ids.has(String(row._id))),
        ]
        const next = new Map(current)
        next.set(dayKey, {
          ...page,
          rows,
          loadingMore: false,
          loadMoreError: null,
        })
        return next
      })
    } catch (error) {
      if (generation !== requestGenerationRef.current) return
      setDayPages((current) => {
        const existing = current.get(dayKey)
        if (!existing) return current
        const next = new Map(current)
        next.set(dayKey, {
          ...existing,
          loadingMore: false,
          loadMoreError: eidosFileErrorMessage(
            error,
            "The Eidos File service did not return an error message"
          ),
        })
        return next
      })
    }
  }

  const focusDateKey =
    recordFocus && dateField
      ? eidosFileCalendarRowDateKey(recordFocus.row, dateField, timeZone)
      : null
  const revealedRecordToken = useRef<number | null>(null)
  useEffect(() => {
    if (!recordFocus || !focusDateKey) return
    const [year, month, day] = focusDateKey.split("-").map(Number)
    const date = new Date(year!, month! - 1, day!)
    setSelectedDate(date)
    if (date < range.start || date >= range.end) setAnchorDate(date)
    setExpandedDays((current) => new Set([...current, focusDateKey]))
  }, [recordFocus?.token, focusDateKey])
  useEffect(() => {
    if (!recordFocus || !focusDateKey || loading) return
    const page = dayPages.get(focusDateKey)
    if (!page || page.loadingMore || page.loadMoreError) return
    const rowId = String(recordFocus.row._id)
    if (!page.rows.some((row) => String(row._id) === rowId)) {
      if (page.nextCursor) {
        const day = days.find((day) => localDateKey(day) === focusDateKey)
        if (day) void loadMoreDay(day, focusDateKey)
      }
      return
    }
    if (revealedRecordToken.current === recordFocus.token) return
    const node = Array.from(
      scrollRef.current?.querySelectorAll<HTMLElement>(
        "[data-eidos-file-calendar-record]"
      ) ?? []
    ).find((node) => node.dataset.eidosFileCalendarRecord === rowId)
    if (node) {
      node.scrollIntoView?.({ block: "nearest", inline: "nearest" })
      revealedRecordToken.current = recordFocus.token
    }
  }, [recordFocus?.token, focusDateKey, dayPages, loading])

  const editRecord = async (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => {
    if (disabled) throw new Error("Record editing is temporarily unavailable")
    if (!onCellEdit) throw new Error("Record editing is unavailable")
    const result = await onCellEdit(row, field, value)
    upsertLoadedRow(result.row)
    replaceInspectorRow(result.row)
    return result
  }

  const createRecord = async (day: Date) => {
    if (disabled || !onAddRow || !dateField || creatingDay) return
    const dayKey = localDateKey(day)
    setCreatingDay(dayKey)
    try {
      if (mobile && draftHost) {
        draftHost.open(draftValues(day))
        return
      }
      const result = await onAddRow(dateField, day)
      if (
        eidosFileCalendarRowDateKey(
          result.row,
          dateField,
          timeZone,
          calendarTimeZoneData
        ) === dayKey
      ) {
        upsertLoadedRow(result.row)
      }
      openInspectorRow(result.row)
    } catch (error) {
      onError?.(error)
    } finally {
      setCreatingDay(null)
    }
  }

  const deleteRecord = async (row: EidosFileRow) => {
    if (disabled || !onDeleteRow) return
    await onDeleteRow(row)
    const rowId = String(row._id)
    setDayPages((current) => {
      const next = new Map(current)
      for (const [key, page] of next) {
        const rows = page.rows.filter(
          (candidate) => String(candidate._id) !== rowId
        )
        if (rows.length === page.rows.length) continue
        next.set(key, {
          ...page,
          rows,
          total: Math.max(0, page.total - 1),
        })
      }
      onRowCountChange?.(calendarPagesTotal(next))
      return next
    })
    if (inspectedRow && String(inspectedRow._id) === rowId) closeInspectorRow()
  }

  if (!dateField) {
    return (
      <div className="flex h-full min-h-48 items-center justify-center p-6 text-center">
        <div className="max-w-sm">
          <CalendarDays className="mx-auto h-5 w-5 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium">
            {t("Calendar needs a date field")}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {t("Add a Date or Date & time field, then configure this view.")}
          </p>
        </div>
      </div>
    )
  }

  const displayLocale =
    getEidosFileUIFormattingLocale(locale) ?? (mobile ? locale : undefined)
  const todayKey = eidosFileDateKey(new Date(), timeZone, calendarTimeZoneData)
  const createMode = eidosFileCalendarCreateMode(dateField)
  const weekdayLabels = Array.from({ length: 7 }, (_, index) => {
    const firstWeekday = new Date(2026, 0, (weekStartsOnMonday ? 5 : 4) + index)
    return new Intl.DateTimeFormat(displayLocale, {
      weekday: mobile && locale.startsWith("zh") ? "narrow" : "short",
    }).format(firstWeekday)
  })
  const previousPeriodLabel =
    layout === "month" ? t("Previous month") : t("Previous week")
  const nextPeriodLabel = layout === "month" ? t("Next month") : t("Next week")
  const calendarGridClassName = mobile
    ? "min-w-0 grid-cols-7"
    : "min-w-[49rem] grid-cols-7"
  const selectedKey = localDateKey(selectedDate)
  const selectedPage = dayPages.get(selectedKey)

  const navigatePeriod = (amount: -1 | 1) => {
    const next = shiftCalendarAnchor(anchorDate, layout, amount)
    setAnchorDate(next)
    if (mobile) setSelectedDate(next)
  }

  const changeLayout = (nextLayout: EidosFileCalendarLayout) => {
    if (nextLayout === layout) return
    const previousLayout = layout
    const previousAnchor = anchorDate
    setLayout(nextLayout)
    if (mobile) setAnchorDate(selectedDate)
    setExpandedDays(new Set())
    if (!onLayoutChange) return
    void Promise.resolve()
      .then(() => onLayoutChange(nextLayout))
      .catch((error) => {
        setLayout(previousLayout)
        if (mobile) setAnchorDate(previousAnchor)
        onError?.(error)
      })
  }

  const canCreateOnDay = (key: string) =>
    Boolean(onAddRow) &&
    !disabled &&
    (createMode === "all-days" || (createMode === "today" && key === todayKey))

  const renderCreateButton = (day: Date, key: string) =>
    canCreateOnDay(key) ? (
      <button
        type="button"
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 outline-hidden hover:bg-editor-hover hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring group-hover:opacity-100 disabled:cursor-wait disabled:opacity-50"
        aria-label={t("New record on {date}", { date: key })}
        title={t("New record")}
        disabled={creatingDay !== null}
        onClick={() => void createRecord(day)}
      >
        {creatingDay === key ? (
          <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
        ) : (
          <Plus className="h-3.5 w-3.5" />
        )}
      </button>
    ) : null

  const activateDayExpansion = (
    day: Date,
    key: string,
    dayPage: EidosFileCalendarDayPage | undefined,
    expanded: boolean
  ) => {
    if (!expanded) {
      setExpandedDays((current) => new Set(current).add(key))
      if (dayPage?.nextCursor) void loadMoreDay(day, key)
      return
    }
    if (dayPage?.nextCursor) {
      void loadMoreDay(day, key)
      return
    }
    setExpandedDays((current) => {
      const next = new Set(current)
      next.delete(key)
      return next
    })
  }

  const renderDayMoreButton = (
    day: Date,
    key: string,
    dayPage: EidosFileCalendarDayPage | undefined,
    expanded: boolean,
    className?: string
  ) => {
    if ((dayPage?.total ?? 0) <= collapsedDayLimit) return null
    return (
      <button
        type="button"
        className={cn(
          "w-fit rounded px-1 text-[10px] font-medium text-muted-foreground hover:bg-editor-hover hover:text-foreground",
          className
        )}
        disabled={dayPage?.loadingMore}
        aria-expanded={expanded}
        title={dayPage?.loadMoreError ?? undefined}
        onClick={() => activateDayExpansion(day, key, dayPage, expanded)}
      >
        {dayPage?.loadingMore
          ? t("Loading more records…")
          : expanded && dayPage?.nextCursor
            ? t("Load more")
            : expanded
              ? t("Show less")
              : t("{count} more", {
                  count: (dayPage?.total ?? 0) - collapsedDayLimit,
                })}
      </button>
    )
  }

  const renderRecordCard = (
    row: EidosFileRow,
    {
      showTime = false,
      className,
    }: {
      showTime?: boolean
      className?: string
    } = {}
  ) => {
    const title = eidosFileRecordTitle(row, table.fields)
    const timeLabel = showTime
      ? calendarRowTimeLabel(
          row,
          dateField,
          timeZone,
          calendarTimeZoneData,
          displayLocale
        )
      : null
    if (mobile)
      return (
        <div
          key={String(row._id)}
          data-eidos-file-calendar-record={String(row._id)}
          aria-current={
            recordFocus && String(recordFocus.row._id) === String(row._id)
              ? "true"
              : undefined
          }
          className="eidos-mobile-calendar-record"
        >
          <MobileRecordActions
            row={row}
            title={title === "Empty" ? t("Untitled") : title}
            onOpen={openInspectorRow}
            onDelete={onDeleteRow && !disabled ? setDeleteRow : undefined}
            onError={onError}
          >
            {cover && (
              <span className="mobile-record-thumb">
                <EidosFileRecordCover
                  row={row}
                  field={cover}
                  compact
                  fitContent={false}
                />
              </span>
            )}
            <span className="mobile-agenda-copy">
              <strong>{title === "Empty" ? t("Untitled") : title}</strong>
              <span className="mobile-agenda-detail">
                {detail && !!row[detail.tableColumnName] && (
                  <SummaryValue field={detail} row={row} />
                )}
                {timeLabel && (
                  <time dateTime={String(row[dateField.tableColumnName])}>
                    {timeLabel}
                  </time>
                )}
              </span>
            </span>
            {status && !!row[status.tableColumnName] && (
              <span className="mobile-record-status">
                <SummaryValue field={status} row={row} />
              </span>
            )}
          </MobileRecordActions>
        </div>
      )
    return (
      <EidosFileRecordContextMenu
        key={String(row._id)}
        row={row}
        onOpen={openInspectorRow}
        onDelete={onDeleteRow && !disabled ? setDeleteRow : undefined}
        onError={onError}
      >
        <button
          type="button"
          data-eidos-file-calendar-record={String(row._id)}
          aria-current={
            recordFocus && String(recordFocus.row._id) === String(row._id)
              ? "true"
              : undefined
          }
          className={cn(
            "flex min-w-0 items-baseline gap-1.5 rounded-[3px] border border-primary/15 bg-primary/10 px-1.5 py-1 text-left text-[11px] leading-4 text-foreground outline-hidden hover:bg-primary/15 focus-visible:ring-1 focus-visible:ring-ring",
            recordFocus &&
              String(recordFocus.row._id) === String(row._id) &&
              "ring-2 ring-ring/45",
            className
          )}
          title={timeLabel ? `${timeLabel} ${title}` : title}
          onClick={() => openInspectorRow(row)}
        >
          {timeLabel ? (
            <time
              className="shrink-0 tabular-nums text-muted-foreground"
              dateTime={String(row[dateField.tableColumnName])}
              data-eidos-file-calendar-record-time
            >
              {timeLabel}
            </time>
          ) : null}
          <span className="min-w-0 truncate">
            {title === "Empty" ? t("Untitled") : title}
          </span>
        </button>
      </EidosFileRecordContextMenu>
    )
  }

  return (
    <div
      className={cn(
        "eidos-file-detail-layout relative flex h-full min-h-0 w-full overflow-hidden",
        mobile && "eidos-mobile-calendar"
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-10 shrink-0 items-center gap-3 border-b px-3">
          <h2 className="min-w-0 truncate text-sm font-semibold tabular-nums">
            {mobile ? (
              <MobileCalendarMonth
                anchor={layout === "week" ? selectedDate : anchorDate}
                selected={selectedDate}
                locale={displayLocale}
                onPick={(day) => {
                  setAnchorDate(day)
                  setSelectedDate(day)
                }}
              />
            ) : (
              calendarPeriodLabel(
                anchorDate,
                layout,
                range,
                displayLocale,
                mobile
              )
            )}
          </h2>
          {!mobile && (
            <div
              className="ml-auto flex shrink-0 items-center rounded-md border border-border/70 p-0.5"
              role="group"
              aria-label={t("Calendar layout")}
            >
              {(["month", "week"] as const).map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  className={cn(
                    "h-6 rounded px-2 text-[11px] font-medium text-muted-foreground outline-hidden focus-visible:ring-1 focus-visible:ring-ring",
                    layout === candidate
                      ? "bg-accent text-accent-foreground"
                      : "hover:bg-editor-hover hover:text-foreground"
                  )}
                  aria-pressed={layout === candidate}
                  disabled={disabled}
                  onClick={() => changeLayout(candidate)}
                >
                  {t(candidate === "month" ? "Month" : "Week")}
                </button>
              ))}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={previousPeriodLabel}
              onClick={() => navigatePeriod(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 w-fit px-2.5 text-xs"
              onClick={() => {
                const today = eidosFileWallDate(
                  new Date(),
                  timeZone,
                  calendarTimeZoneData
                )
                setAnchorDate(today)
                if (mobile) setSelectedDate(today)
              }}
            >
              {t("Today")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={nextPeriodLabel}
              onClick={() => navigatePeriod(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </header>
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-auto"
          aria-busy={loading}
          data-eidos-file-calendar
          data-eidos-file-calendar-layout={layout}
        >
          <div
            className={cn(
              "sticky top-0 z-10 grid border-b bg-background",
              calendarGridClassName
            )}
            data-eidos-file-calendar-weekdays
          >
            {weekdayLabels.map((label) => (
              <div
                key={label}
                className="border-r px-2 py-1.5 text-[11px] font-medium text-muted-foreground last:border-r-0"
              >
                {label}
              </div>
            ))}
          </div>
          {mobile ? (
            <>
              <div
                className="eidos-mobile-calendar-dates"
                role="group"
                aria-label={t("{view} calendar", { view: view.name })}
              >
                {days.map((day) => {
                  const key = localDateKey(day)
                  const page = dayPages.get(key)
                  const total = page?.total ?? 0
                  return (
                    <button
                      key={key}
                      type="button"
                      data-eidos-file-calendar-day={key}
                      data-outside={
                        (layout === "month" &&
                          day.getMonth() !== anchorDate.getMonth()) ||
                        undefined
                      }
                      aria-label={`${day.toLocaleDateString(locale)}${total ? ` · ${t("{count} records", { count: total })}` : ""}`}
                      aria-pressed={key === selectedKey}
                      aria-current={key === todayKey ? "date" : undefined}
                      onClick={() => setSelectedDate(day)}
                    >
                      <time dateTime={key}>{day.getDate()}</time>
                      <span
                        className="eidos-mobile-calendar-marker"
                        aria-hidden="true"
                      >
                        {Array.from({ length: Math.min(total, 3) }, (_, i) => {
                          const row = page?.rows[i]
                          const color =
                            status && row
                              ? markerColors.get(
                                  String(row[status.tableColumnName])
                                )
                              : undefined
                          return (
                            <i key={i} style={{ backgroundColor: color }} />
                          )
                        })}
                      </span>
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                className="mobile-calendar-switch"
                disabled={disabled}
                onClick={() =>
                  changeLayout(layout === "month" ? "week" : "month")
                }
              >
                {t(layout === "month" ? "Collapse to week" : "Expand to month")}
              </button>
              <section
                className="eidos-mobile-calendar-agenda"
                aria-label={t("Selected day records")}
              >
                <header>
                  <h3>
                    {mobileDateLabel(selectedDate, displayLocale, {
                      month: "long",
                      day: "numeric",
                    })}
                    <span>
                      {selectedDate.toLocaleDateString(displayLocale, {
                        weekday: "short",
                      })}
                    </span>
                    {selectedPage && (
                      <span>
                        · {t("{count} records", { count: selectedPage.total })}
                      </span>
                    )}
                  </h3>
                  {canCreateOnDay(selectedKey) && (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={creatingDay !== null}
                      aria-label={t("New record on {date}", {
                        date: selectedKey,
                      })}
                      onClick={() => void createRecord(selectedDate)}
                    >
                      {creatingDay === selectedKey ? (
                        <LoaderCircle
                          size={18}
                          className="animate-spin motion-reduce:animate-none"
                        />
                      ) : (
                        <CalendarPlus size={19} />
                      )}
                    </Button>
                  )}
                </header>
                {loadError ? (
                  <div role="alert">
                    <p>{t("Could not load calendar records.")}</p>
                    <p>{loadError}</p>
                    <Button
                      variant="outline"
                      onClick={() => void requestRows()}
                    >
                      {t("Retry")}
                    </Button>
                  </div>
                ) : !selectedPage && loading ? (
                  <p role="status">{t("Loading calendar…")}</p>
                ) : selectedPage?.rows.length ? (
                  selectedPage.rows.map((row) =>
                    renderRecordCard(row, { showTime: true })
                  )
                ) : (
                  <p>{t("No records on this day")}</p>
                )}
                {selectedPage?.loadMoreError && (
                  <p role="alert">{selectedPage.loadMoreError}</p>
                )}
                {selectedPage?.nextCursor && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={selectedPage.loadingMore}
                    onClick={() => void loadMoreDay(selectedDate, selectedKey)}
                  >
                    {selectedPage.loadingMore
                      ? t("Loading more records…")
                      : t("Load more")}
                  </Button>
                )}
              </section>
            </>
          ) : loading && dayPages.size === 0 ? (
            <div
              className="flex h-40 items-center justify-center gap-2 text-xs text-muted-foreground"
              role="status"
            >
              <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              {t("Loading calendar…")}
            </div>
          ) : loadError ? (
            <div
              className="flex h-40 flex-col items-center justify-center gap-2 text-xs text-muted-foreground"
              role="alert"
            >
              <span>{t("Could not load calendar records.")}</span>
              <span className="max-w-md break-words text-center text-destructive">
                {loadError}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => void requestRows()}
              >
                {t("Retry")}
              </Button>
            </div>
          ) : (
            <div
              className={cn("grid", calendarGridClassName)}
              role="grid"
              aria-label={t("{view} calendar", { view: view.name })}
            >
              {days.map((day) => {
                const key = localDateKey(day)
                const dayPage = dayPages.get(key)
                const dayRows = dayPage?.rows ?? []
                const expanded = expandedDays.has(key)
                const visibleRows = expanded
                  ? dayRows
                  : dayRows.slice(0, collapsedDayLimit)
                const currentMonth =
                  layout === "week" || day.getMonth() === anchorDate.getMonth()
                return (
                  <div
                    key={key}
                    role="gridcell"
                    aria-label={day.toLocaleDateString(displayLocale)}
                    className={cn(
                      "group border-b border-r p-1.5 last:border-r-0",
                      layout === "month" ? "min-h-28" : "min-h-[24rem]"
                    )}
                    data-eidos-file-calendar-day={key}
                  >
                    <div className="mb-1 flex h-6 items-center justify-between">
                      <time
                        dateTime={key}
                        className={
                          key === todayKey
                            ? "flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground"
                            : currentMonth
                              ? "px-1 text-[11px] font-medium tabular-nums"
                              : "px-1 text-[11px] tabular-nums text-muted-foreground/60"
                        }
                      >
                        {day.getDate()}
                      </time>
                      {renderCreateButton(day, key)}
                    </div>
                    <div className="grid gap-1">
                      {visibleRows.map((row) =>
                        renderRecordCard(row, {
                          showTime: layout === "week",
                          className: "w-full",
                        })
                      )}
                      {renderDayMoreButton(day, key, dayPage, expanded)}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
      {sidePanel ??
        (inspectedRow ? (
          <EidosFileRecordInspector
            row={inspectedRow}
            fields={fields}
            variant={eidosFileContentField(table) ? "page" : "panel"}
            contentField={eidosFileContentField(table)}
            onClose={closeInspectorRow}
            onPreviousRecord={
              previousInspectorRow
                ? () => openInspectorRow(previousInspectorRow)
                : undefined
            }
            onNextRecord={
              nextInspectorRow
                ? () => openInspectorRow(nextInspectorRow)
                : undefined
            }
            onCellEdit={onCellEdit ? editRecord : undefined}
            disabled={disabled}
            loading={inspectorLoading}
            loadError={inspectorLoadError}
            onRetryLoad={retryInspectorRow}
            onError={onError}
            onImportFiles={onImportFiles}
            onImportDroppedFiles={onImportDroppedFiles}
            onSearchRelation={onSearchRelation}
          />
        ) : null)}
      {onDeleteRow ? (
        <EidosFileRecordDeleteDialog
          undoableDelete={undoableDelete}
          row={deleteRow}
          fields={table.fields}
          disabled={disabled}
          onOpenChange={(open) => {
            if (!open) setDeleteRow(null)
          }}
          onDelete={deleteRecord}
          onError={onError}
        />
      ) : null}
    </div>
  )
}
