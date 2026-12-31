import { useCallback, useMemo } from "react"
import { useEidosFileCreationContext } from "../eidos-file-temporal-defaults"
import { eidosFileCalendarDateRangeIntervals } from "@eidos.space/eidos-file"
import type {
  EidosFileFieldInfo,
  EidosFileFilterGroup,
  EidosFileRow,
  EidosFileRowQuery,
  EidosFileSqlPrimitive,
} from "@eidos.space/eidos-file"
import { CalendarDays } from "lucide-react"

import { mobileRecordSummary } from "../eidos-file-record-card-layout"
import { useEidosFileUI } from "../context"
import { eidosFileInstantFromWallDate } from "../eidos-file-date-time"
import {
  EidosFileCalendarView,
  eidosFileCalendarCreateValue,
  eidosFileCalendarDateFields,
  eidosFileCalendarFieldType,
  type EidosFileCalendarLayout,
  type EidosFileCalendarPageRequest,
  type EidosFileCalendarRange,
} from "../eidos-file-calendar-view"
import type { EidosFileViewRendererProps } from "../eidos-file-editor-view"
import { eidosFileFieldKey } from "../eidos-file-field-visibility"
import { EidosFileRendererFieldPropertyPanel } from "../eidos-file-renderer-field-property-panel"
import { searchEidosFileRelationRecords } from "../eidos-file-relation-search"
import { defineEidosFilePlugin } from "../plugin"

function localDateValue(date: Date): string {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")
}

export function eidosFileCalendarRangeFilter(
  current: EidosFileFilterGroup | null | undefined,
  field: EidosFileFieldInfo,
  range: EidosFileCalendarRange,
  timeZone?: string,
  calendarTimeZoneData?: string | null
): EidosFileFilterGroup {
  const dateOnly = eidosFileCalendarFieldType(field) === "date"
  if (!dateOnly && calendarTimeZoneData) {
    const intervals = eidosFileCalendarDateRangeIntervals(
      localDateValue(range.start),
      localDateValue(range.end),
      timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      calendarTimeZoneData
    )
    return {
      type: "group",
      conjunction: "and",
      children: [
        ...(current ? [current] : []),
        {
          type: "group",
          conjunction: "or",
          children: intervals.map(([start, end]) => ({
            type: "group",
            conjunction: "and",
            children: [
              {
                type: "rule",
                field: eidosFileFieldKey(field),
                operator: "greater-than-or-equal",
                value: start,
              },
              {
                type: "rule",
                field: eidosFileFieldKey(field),
                operator: "less-than",
                value: end,
              },
            ],
          })),
        },
      ],
    }
  }
  const rangeStart = dateOnly
    ? undefined
    : eidosFileInstantFromWallDate(range.start, timeZone, calendarTimeZoneData)
  const rangeEnd = dateOnly
    ? undefined
    : eidosFileInstantFromWallDate(range.end, timeZone, calendarTimeZoneData)
  if (!dateOnly && (!rangeStart || !rangeEnd)) {
    throw new Error("The Calendar range has no unambiguous time-zone boundary")
  }
  const start = dateOnly
    ? localDateValue(range.start)
    : rangeStart!.toISOString()
  const end = dateOnly ? localDateValue(range.end) : rangeEnd!.toISOString()
  return {
    type: "group",
    conjunction: "and",
    children: [
      ...(current ? [current] : []),
      {
        type: "rule",
        field: eidosFileFieldKey(field),
        operator: "greater-than-or-equal",
        value: start,
      },
      {
        type: "rule",
        field: eidosFileFieldKey(field),
        operator: "less-than",
        value: end,
      },
    ],
  }
}

function EidosFileCalendarRenderer(props: EidosFileViewRendererProps) {
  const creationContext = useEidosFileCreationContext()
  const { timeZone, calendarTimeZoneData, interactionMode } = useEidosFileUI()
  const {
    source,
    table,
    view,
    query,
    disabled,
    reloadToken,
    onMutation,
    onDeleteRow,
    onError,
  } = props
  const summary = useMemo(
    () =>
      interactionMode === "mobile" && view
        ? mobileRecordSummary(table, view)
        : undefined,
    [table, view, interactionMode]
  )
  const labelField = table.fields.find((field) => field.isRecordLabel)
  const loadRows = useCallback(
    async (
      field: EidosFileFieldInfo,
      range: EidosFileCalendarRange,
      request: EidosFileCalendarPageRequest
    ) => {
      const scopedQuery: EidosFileRowQuery = {
        ...query,
        filter: eidosFileCalendarRangeFilter(
          query.filter,
          field,
          range,
          timeZone,
          calendarTimeZoneData
        ),
      }
      const projection = {
        columns: [
          eidosFileFieldKey(field),
          ...(labelField ? [eidosFileFieldKey(labelField)] : []),
          ...Object.values(summary ?? {}).flatMap((item) =>
            item ? [eidosFileFieldKey(item)] : []
          ),
        ],
        includeRecordLabel: true,
      }
      const page = await source.getPage(
        table.table.id,
        0,
        request.limit,
        scopedQuery,
        request.totalHint,
        request.cursor,
        projection
      )
      return {
        rows: page.rows,
        total: page.total,
        nextCursor: page.nextCursor ?? null,
      }
    },
    [
      summary,
      labelField,
      query,
      source,
      table.table.id,
      timeZone,
      calendarTimeZoneData,
    ]
  )
  const loadDayTotals = useCallback(
    async (field: EidosFileFieldInfo, range: EidosFileCalendarRange) => {
      if (
        eidosFileCalendarFieldType(field) !== "date" ||
        field.valueKind !== "source" ||
        field.isDerived ||
        !source.getGroupCounts
      ) {
        return null
      }
      const groups = await source.getGroupCounts(
        table.table.id,
        eidosFileFieldKey(field),
        {
          ...query,
          filter: eidosFileCalendarRangeFilter(
            query.filter,
            field,
            range,
            timeZone,
            calendarTimeZoneData
          ),
        }
      )
      return new Map(
        groups.flatMap((group) =>
          typeof group.value === "string"
            ? [[group.value, group.total] as const]
            : []
        )
      )
    },
    [query, source, table.table.id, timeZone, calendarTimeZoneData]
  )
  const loadPages = useCallback(
    async (
      field: EidosFileFieldInfo,
      ranges: EidosFileCalendarRange[],
      limit: number
    ) => {
      if (!source.getPages) return null
      const pages = await source.getPages(
        table.table.id,
        ranges.map((range) => ({
          ...query,
          filter: eidosFileCalendarRangeFilter(
            query.filter,
            field,
            range,
            timeZone,
            calendarTimeZoneData
          ),
        })),
        limit,
        {
          columns: [
            eidosFileFieldKey(field),
            ...(labelField ? [eidosFileFieldKey(labelField)] : []),
          ],
          includeRecordLabel: true,
        }
      )
      return (
        pages?.map((page) => ({
          rows: page.rows,
          total: page.total,
          nextCursor: page.nextCursor ?? null,
        })) ?? null
      )
    },
    [source, table.table.id, query, timeZone, labelField, calendarTimeZoneData]
  )
  const editCell = useCallback(
    async (
      row: EidosFileRow,
      field: EidosFileFieldInfo,
      value: EidosFileSqlPrimitive
    ) => {
      const result = await source.updateRow(table.table.id, String(row._id), {
        [eidosFileFieldKey(field)]: value,
      })
      onMutation?.(result)
      return result
    },
    [onMutation, source, table.table.id]
  )
  const addRow = useCallback(
    async (field: EidosFileFieldInfo, day: Date) => {
      const value = eidosFileCalendarCreateValue(
        field,
        day,
        timeZone,
        calendarTimeZoneData
      )
      const result = await source.insertRow(
        table.table.id,
        {
          ...(value === undefined ? {} : { [eidosFileFieldKey(field)]: value }),
        },
        creationContext,
        query
      )
      onMutation?.(result)
      return result
    },
    [
      onMutation,
      source,
      table.table.id,
      timeZone,
      calendarTimeZoneData,
      creationContext,
      query,
    ]
  )
  const searchRelation = useCallback(
    (field: EidosFileFieldInfo, relationQuery: string) =>
      searchEidosFileRelationRecords(source, field, relationQuery),
    [source]
  )
  const loadRow = useMemo(
    () =>
      source.getRow
        ? (rowId: string) => source.getRow!(table.table.id, rowId)
        : undefined,
    [source, table.table.id]
  )
  const changeLayout = useCallback(
    async (calendarLayout: EidosFileCalendarLayout) => {
      if (!view) return
      const snapshot = await source.updateView(view.id, {
        properties: {
          ...(view.properties ?? {}),
          calendarLayout,
        },
      })
      props.onSnapshot?.(snapshot)
    },
    [props.onSnapshot, source, view]
  )
  const changeDateField = useCallback(
    async (field: EidosFileFieldInfo) => {
      if (!view) return
      const snapshot = await source.updateView(view.id, {
        properties: {
          ...(view.properties ?? {}),
          dateField: eidosFileFieldKey(field),
        },
      })
      props.onSnapshot?.(snapshot)
    },
    [props.onSnapshot, source, view]
  )

  if (!view) return null
  return (
    <EidosFileCalendarView
      onOpenRecord={
        props.onOpenRecord || props.onInspectedRowChange
          ? (row) =>
              (props.onOpenRecord ?? props.onInspectedRowChange)?.(
                String(row._id)
              )
          : undefined
      }
      table={table}
      undoableDelete={props.canUndoDelete}
      recordFocus={props.recordFocus}
      view={view}
      disabled={disabled}
      reloadToken={reloadToken}
      search={props.search}
      loadRows={loadRows}
      loadPages={loadPages}
      loadDayTotals={loadDayTotals}
      loadRow={loadRow}
      onCellEdit={editCell}
      onAddRow={addRow}
      onDeleteRow={onDeleteRow}
      onImportFiles={props.onImportFiles}
      onImportDroppedFiles={props.onImportDroppedFiles}
      onSearchRelation={searchRelation}
      onLayoutChange={changeLayout}
      onDateFieldChange={changeDateField}
      onRowCountChange={props.onSearchResultCountChange}
      onError={onError}
      sidePanel={
        props.propertyField ? (
          <EidosFileRendererFieldPropertyPanel
            source={source}
            table={table}
            tables={props.tables}
            field={props.propertyField}
            disabled={disabled}
            onSnapshot={props.onSnapshot}
            onClose={props.onFieldClose}
            onEditFormula={props.onEditFormula}
            onEditLookup={props.onEditLookup}
            onError={onError}
          />
        ) : undefined
      }
    />
  )
}

export const eidosFileCalendarPlugin = defineEidosFilePlugin({
  id: "@eidos.space/eidos-file-ui/calendar",
  views: [
    {
      type: "calendar",
      label: "Calendar",
      description: "Records arranged by date",
      icon: CalendarDays,
      renderer: EidosFileCalendarRenderer,
      create: {
        defaultName: "Calendar",
        isAvailable: (fields) => eidosFileCalendarDateFields(fields).length > 0,
        properties: (fields) => {
          const dateField = eidosFileCalendarDateFields(fields)[0]
          return dateField
            ? {
                dateField: eidosFileFieldKey(dateField),
                calendarLayout: "month",
              }
            : undefined
        },
      },
    },
  ],
})
