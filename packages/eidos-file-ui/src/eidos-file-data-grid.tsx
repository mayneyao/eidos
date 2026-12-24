import type { EidosFileFieldInsertAnchor } from "./eidos-file-field-create-popover"
import { useCallback, useMemo, useRef, useState } from "react"
import {
  GridRangeWrites,
  valuesForPastedRow,
  type GridPaste,
} from "./grid-range-writes"
import type {
  EidosFileColumnStatConfig,
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowMutationResult,
  EidosFileRowQuery,
  EidosFileRowRange,
  EidosFileRowsDeleteResult,
  EidosFileSnapshot,
  EidosFileSqlPrimitive,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  EidosFileViewRowPlacement,
  FileEntry,
  UpdateEidosFileFieldInput,
  UpdateEidosFileViewInput,
} from "@eidos.space/eidos-file"

import {
  EidosFileGrid,
  type EidosFileGridAppendResult,
  type EidosFileGridDeleteResult,
  type EidosFileGridUndoCommand,
  type EidosFileGridRowEdit,
} from "./eidos-file-grid"
import type { EidosFileEditorDataSource } from "./data-source"
import type { EidosFileRecordFocus } from "./eidos-file-record-focus"
import { EidosFileFieldDeleteDialog } from "./eidos-file-field-delete-dialog"
import { MobileFields } from "./mobile-fields"
import { useEidosFileCalendarExecution } from "./eidos-file-calendar-context"
import { useEidosFileUI } from "./context"
import { useEidosFileCreationContext } from "./eidos-file-temporal-defaults"
import { eidosFileManualOrderViewId } from "./eidos-file-view-query"
import { eidosFileFieldKey } from "./eidos-file-field-visibility"
import { useEidosFileUndo } from "./eidos-file-undo-scope"
import { searchEidosFileRelationRecords } from "./eidos-file-relation-search"
import type { EidosFileFormulaEditorAnchor } from "./eidos-file-derived-field-editor"

let optimisticRowSequence = 0

function optimisticRowId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `optimistic:${globalThis.crypto.randomUUID()}`
  }
  optimisticRowSequence += 1
  return `optimistic:${Date.now().toString(36)}:${optimisticRowSequence.toString(36)}`
}

export interface EidosFileDataGridProps {
  source: EidosFileEditorDataSource
  table: EidosFileTableSnapshot
  tables?: readonly EidosFileTableSnapshot[]
  view?: EidosFileViewInfo
  search?: string
  searchResultIndex?: number | null
  recordFocus?: EidosFileRecordFocus
  showRowMarkers?: boolean
  allowFrozenColumns?: boolean
  inspectedRowId?: string | null
  onInspectedRowChange?: (rowId: string | null) => void
  /** Host-owned navigation replaces the embedded record inspector. */
  onOpenRecord?: (rowId: string) => void
  recordPresentation?: "panel" | "page"
  onRecordPresentationToggle?: () => void
  disabled?: boolean
  reloadToken?: number
  focusRequestToken?: number
  propertyField?: EidosFileFieldInfo | null
  onMutation?: (result: EidosFileRowMutationResult) => void
  onDeleteRows?: (
    ranges: EidosFileRowRange[],
    query: EidosFileRowQuery
  ) => Promise<EidosFileRowsDeleteResult | void>
  onSnapshot?: (snapshot: EidosFileSnapshot) => void
  onFieldOpen?: (field: EidosFileFieldInfo) => void
  onFieldClose?: () => void
  insertColumnIndex?: number | null
  onFieldAdd?: (position?: number, anchor?: EidosFileFieldInsertAnchor) => void
  onEditFormula?: (
    field: EidosFileFieldInfo,
    previewRowId?: string,
    anchor?: EidosFileFormulaEditorAnchor
  ) => void
  onEditLookup?: (field: EidosFileFieldInfo) => void
  onSearchResultCountChange?: (rowCount: number | null) => void
  onError?: (error: unknown) => void
  onImportFiles?: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  onImportDroppedFiles?: (
    files: File[],
    source?: "drop" | "paste"
  ) => Promise<FileEntry[]>
}

function isStaleRevision(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "stale-revision"
  )
}

function isSafeReapplicationField(field: EidosFileFieldInfo): boolean {
  return (
    field.valueKind === "source" &&
    !field.isDerived &&
    field.systemRole == null &&
    field.type !== "file"
  )
}

function sameLogicalValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array)) {
    return false
  }
  if (left.byteLength !== right.byteLength) return false
  return left.every((value, index) => value === right[index])
}

function hasOwn(record: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function sameStructuredValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (left instanceof Uint8Array && right instanceof Uint8Array) {
    return sameLogicalValue(left, right)
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameStructuredValue(value, right[index]))
    )
  }
  if (
    typeof left !== "object" ||
    left === null ||
    typeof right !== "object" ||
    right === null
  ) {
    return false
  }
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord)
    .filter((key) => leftRecord[key] !== undefined)
    .sort()
  const rightKeys = Object.keys(rightRecord)
    .filter((key) => rightRecord[key] !== undefined)
    .sort()
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key, index) =>
        key === rightKeys[index] &&
        sameStructuredValue(leftRecord[key], rightRecord[key])
    )
  )
}

function sameEditorSchema(
  previous: readonly EidosFileTableSnapshot[],
  current: readonly EidosFileTableSnapshot[]
): boolean {
  const descriptors = (snapshots: readonly EidosFileTableSnapshot[]) =>
    snapshots.map(({ table, fields, views }) => ({ table, fields, views }))
  return sameStructuredValue(descriptors(previous), descriptors(current))
}

/**
 * Convenience adapter for hosts that expose the public EidosFileEditorDataSource.
 * It keeps paging and mutations outside React while rendering the exact shared
 * Desktop Grid component.
 */
export function EidosFileDataGrid({
  source,
  table,
  tables,
  view,
  search = "",
  searchResultIndex = null,
  recordFocus,
  showRowMarkers = true,
  allowFrozenColumns = true,
  inspectedRowId,
  onInspectedRowChange,
  onOpenRecord,
  recordPresentation,
  onRecordPresentationToggle,
  disabled = false,
  reloadToken = 0,
  focusRequestToken = 0,
  propertyField,
  onMutation,
  onDeleteRows,
  onSnapshot,
  onFieldOpen,
  onFieldClose,
  insertColumnIndex = null,
  onFieldAdd,
  onEditFormula,
  onEditLookup,
  onSearchResultCountChange,
  onError,
  onImportFiles,
  onImportDroppedFiles,
}: EidosFileDataGridProps) {
  const { interactionMode, translate: t } = useEidosFileUI()
  const creationContext = useEidosFileCreationContext()
  const calendar = useEidosFileCalendarExecution()
  const sharedUndo = useEidosFileUndo()
  const rowWriteTail = useRef<Promise<void> | null>(null)
  const enqueueRowWrite = useCallback(<T,>(write: () => Promise<T>) => {
    // The source captures expectedRevision when called. Wait until the prior
    // write has accepted its response before forming the next request.
    const result = rowWriteTail.current
      ? rowWriteTail.current.then(write)
      : write()
    const tail = result.then(
      () => undefined,
      () => undefined
    )
    rowWriteTail.current = tail
    void tail.then(() => {
      if (rowWriteTail.current === tail) rowWriteTail.current = null
    })
    return result
  }, [])
  const [mobileField, setMobileField] = useState<{
    fieldId?: string
    create?: boolean
    position?: number
  } | null>(null)
  const [deleteFieldTarget, setDeleteFieldTarget] =
    useState<EidosFileFieldInfo | null>(null)
  const manualOrderViewId = eidosFileManualOrderViewId(table, view)
  const query = useMemo<EidosFileRowQuery>(
    () => ({
      ...(calendar ? { calendar } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
      ...(view?.filter ? { filter: view.filter } : {}),
      ...(view?.sorts.length ? { sorts: view.sorts } : {}),
      ...(manualOrderViewId ? { manualOrderViewId } : {}),
    }),
    [search, view?.filter, view?.sorts, calendar, manualOrderViewId]
  )

  const loadPage = useCallback(
    (offset: number, limit: number) =>
      source.getPage(
        table.table.id,
        offset,
        limit,
        query,
        search.trim() || view?.filter ? undefined : table.rowCount
      ),
    [query, search, source, table.rowCount, table.table.id, view?.filter]
  )

  const loadColumnStats = useCallback(
    (configs: EidosFileColumnStatConfig[]) =>
      source.calculateColumnStats(table.table.id, configs, query),
    [query, source, table.table.id]
  )

  const locateRow = useCallback(
    (rowId: string) =>
      source.getRowIndex
        ? source.getRowIndex(table.table.id, rowId, query)
        : Promise.resolve(null),
    [query, source, table.table.id]
  )
  const loadInspectorRow = useCallback(
    (rowId: string) =>
      source.getRow
        ? table.fields.some((field) => field.todayDependent)
          ? source.getRow(table.table.id, rowId, query)
          : source.getRow(table.table.id, rowId)
        : Promise.resolve(null),
    [query, source, table.fields, table.table.id]
  )

  const addRow = useCallback((): EidosFileGridAppendResult => {
    const settled = enqueueRowWrite(async () => {
      const result = manualOrderViewId
        ? await source.insertRow(table.table.id, {}, creationContext, query, {
            viewId: manualOrderViewId,
            position: "end",
          })
        : await source.insertRow(table.table.id, {}, creationContext, query)
      onMutation?.(result)
      return result
    })
    return {
      tableId: table.table.id,
      row: { _id: optimisticRowId() },
      rowCount: table.rowCount + 1,
      settled,
    }
  }, [
    enqueueRowWrite,
    manualOrderViewId,
    onMutation,
    source,
    table.rowCount,
    table.table.id,
    creationContext,
    query,
  ])

  const editCell = useCallback(
    (
      row: EidosFileRow,
      field: EidosFileFieldInfo,
      value: EidosFileSqlPrimitive
    ) =>
      enqueueRowWrite(async () => {
        const fieldKey = eidosFileFieldKey(field)
        const rowId = String(row._id)
        const fields = { [fieldKey]: value }
        const contextual = table.fields.some(
          (candidate) => candidate.todayDependent
        )
        const update = () =>
          contextual
            ? source.updateRow(table.table.id, rowId, fields, query)
            : source.updateRow(table.table.id, rowId, fields)
        let result: EidosFileRowMutationResult
        try {
          result = await update()
        } catch (error) {
          if (
            !isStaleRevision(error) ||
            !tables ||
            !source.getRow ||
            !isSafeReapplicationField(field) ||
            !hasOwn(row, fieldKey)
          ) {
            throw error
          }

          let currentRow: EidosFileRow | null
          try {
            const currentSnapshot = await source.getSnapshot()
            const currentTable = currentSnapshot.tables.find(
              (candidate) => candidate.table.id === table.table.id
            )
            const currentField = currentTable?.fields.find(
              (candidate) => candidate.id === field.id
            )
            if (
              !currentField ||
              !isSafeReapplicationField(currentField) ||
              !sameEditorSchema(tables, currentSnapshot.tables) ||
              !sameStructuredValue(field, currentField)
            ) {
              throw error
            }
            currentRow = contextual
              ? await source.getRow(table.table.id, rowId, query)
              : await source.getRow(table.table.id, rowId)
          } catch {
            throw error
          }

          if (
            !currentRow ||
            !hasOwn(currentRow, fieldKey) ||
            !sameLogicalValue(row[fieldKey], currentRow[fieldKey])
          ) {
            throw error
          }

          result = await update()
        }
        onMutation?.(result)
        return result
      }),
    [
      enqueueRowWrite,
      onMutation,
      query,
      source,
      table.fields,
      table.table.id,
      tables,
    ]
  )

  const updateField = useCallback(
    async (field: EidosFileFieldInfo, changes: UpdateEidosFileFieldInput) => {
      const snapshot = await source.updateField(
        table.table.id,
        eidosFileFieldKey(field),
        changes
      )
      onSnapshot?.(snapshot)
    },
    [onSnapshot, source, table.table.id]
  )

  const editRows = useMemo(
    () =>
      sharedUndo?.history.source === source
        ? (edits: readonly EidosFileGridRowEdit[]) =>
            enqueueRowWrite(async () => {
              const results = await sharedUndo.history.updateRows(
                table.table.id,
                edits.map((edit) => ({
                  rowId: String(edit.row._id),
                  fields: Object.fromEntries(
                    Object.entries(edit.changes).map(([column, value]) => {
                      const field = table.fields.find(
                        (candidate) => candidate.tableColumnName === column
                      )
                      if (!field)
                        throw new Error(
                          "The edited field is no longer available"
                        )
                      return [eidosFileFieldKey(field), value]
                    })
                  ),
                }))
              )
              results.forEach((result) => onMutation?.(result))
              return {
                tableId: table.table.id,
                rows: results.map((result) => result.row),
                rowCount: results.at(-1)?.rowCount ?? table.rowCount,
              }
            })
        : undefined,
    [enqueueRowWrite, onMutation, sharedUndo?.history, source, table]
  )

  const rangeWrites = useMemo(() => {
    const tableId = table.table.id
    async function update(
      updates: {
        rowId: string
        fields: Record<string, EidosFileSqlPrimitive>
      }[]
    ) {
      if (sharedUndo?.history.source === source) {
        const results = await sharedUndo.history.updateRows(tableId, updates)
        const last = results.at(-1)
        if (last) onMutation?.(last)
      } else if (source.updateRows) {
        for (let index = 0; index < updates.length; index += 100) {
          const { results } = await source.updateRows(
            tableId,
            updates.slice(index, index + 100)
          )
          const last = results.at(-1)
          if (last) onMutation?.(last)
        }
      } else {
        for (const { rowId, fields } of updates) {
          const result = await source.updateRow(tableId, rowId, fields, query)
          onMutation?.(result)
        }
      }
    }
    return {
      edit: source.updateRows
        ? (
            field: EidosFileFieldInfo,
            rows: EidosFileRow[],
            value: EidosFileSqlPrimitive
          ) =>
            enqueueRowWrite(() =>
              update(
                rows.map((row) => ({
                  rowId: String(row._id),
                  fields: { [eidosFileFieldKey(field)]: value },
                }))
              )
            )
        : undefined,
      paste: (plan: GridPaste) =>
        enqueueRowWrite(async () => {
          const fields = [...plan.fields]
          for (const [i, field] of plan.newFields.entries()) {
            const snapshot = await source.addField(
              tableId,
              field,
              view
                ? { viewId: view.id, index: plan.appendFieldIndex + i }
                : undefined
            )
            onSnapshot?.(snapshot)
            const added = snapshot.tables
              .find((entry) => entry.table.id === tableId)
              ?.fields.find((candidate) => candidate.name === field.name)
            if (!added) throw new Error("The new field is unavailable")
            fields.push(added)
          }
          const readValues = (i: number) =>
            valuesForPastedRow(
              fields,
              plan.values[i]!,
              plan.existing[i],
              creationContext.timeZone,
              creationContext.timeZoneData
            )
          if (source.pasteRows) {
            const maxRows = Math.max(
              1,
              Math.min(100, Math.floor(25000 / Math.max(fields.length, 1)))
            )
            for (let index = 0; index < plan.values.length; ) {
              const offset = index
              const rows = []
              let size = 0
              while (index < plan.values.length && index - offset < maxRows) {
                // Leave room for escaping, field IDs and the Runtime envelope.
                const nextSize = plan.values[index]!.reduce(
                  (sum, value) => sum + value.length * 6 + 128,
                  0
                )
                if (index > offset && size + nextSize > 4 * 1024 * 1024) break
                size += nextSize
                const existing = plan.existing[index]
                const fields = readValues(index++)
                if (!existing || Object.keys(fields).length)
                  rows.push({
                    fields,
                    ...(existing ? { rowId: String(existing._id) } : {}),
                  })
              }
              if (!rows.length) continue
              try {
                const result = await source.pasteRows(
                  tableId,
                  rows,
                  creationContext,
                  query
                )
                onMutation?.(result)
              } catch (error) {
                throw new Error(
                  t("Pasted {count} of {total} rows. {error}", {
                    count: offset,
                    total: plan.values.length,
                    error:
                      error instanceof Error ? error.message : String(error),
                  }),
                  { cause: error }
                )
              }
            }
            return
          }
          const values = plan.values.map((_, index) => readValues(index))
          await update(
            plan.existing.flatMap((row, i) =>
              Object.keys(values[i]!).length
                ? [{ rowId: String(row._id), fields: values[i]! }]
                : []
            )
          )
          for (
            let index = plan.existing.length;
            index < values.length;
            index++
          ) {
            const result = await source
              .insertRow(tableId, values[index]!, creationContext, query)
              .catch((error: unknown) => {
                throw new Error(
                  t("Pasted {count} of {total} rows. {error}", {
                    count: index,
                    total: values.length,
                    error:
                      error instanceof Error ? error.message : String(error),
                  }),
                  { cause: error }
                )
              })
            onMutation?.(result)
          }
        }),
    }
  }, [
    creationContext,
    enqueueRowWrite,
    onMutation,
    onSnapshot,
    query,
    sharedUndo,
    source,
    t,
    table,
    view,
  ])

  const deleteField = useCallback(
    async (field: EidosFileFieldInfo) => {
      const snapshot = await source.deleteField(
        table.table.id,
        eidosFileFieldKey(field)
      )
      onSnapshot?.(snapshot)
      onFieldClose?.()
    },
    [onFieldClose, onSnapshot, source, table.table.id]
  )

  const updateView = useCallback(
    async (changes: UpdateEidosFileViewInput) => {
      if (!view) return
      const snapshot = await source.updateView(view.id, changes)
      onSnapshot?.(snapshot)
    },
    [onSnapshot, source, view]
  )

  const searchRelation = useCallback(
    (field: EidosFileFieldInfo, relationQuery: string) =>
      searchEidosFileRelationRecords(source, field, relationQuery),
    [source]
  )

  const deleteUndoCommand = useCallback(
    (undoToken: string, deletedCount: number): EidosFileGridUndoCommand => {
      const wrap = (
        token: string,
        rowCountDelta: number
      ): EidosFileGridUndoCommand => ({
        rowCountDelta,
        apply: async () => {
          if (!source.revertRowMutation) {
            throw new Error("This data source no longer supports row undo")
          }
          const result = await source.revertRowMutation(table.table.id, token)
          if (!result.undoToken) {
            throw new Error("The Runtime did not return a redo token")
          }
          return wrap(result.undoToken, -rowCountDelta)
        },
      })
      return wrap(undoToken, deletedCount)
    },
    [source, table.table.id]
  )

  const insertRowAt = useMemo(
    () =>
      !disabled && manualOrderViewId
        ? (placement: EidosFileViewRowPlacement) =>
            enqueueRowWrite(async () => {
              const result = await source.insertRow(
                table.table.id,
                {},
                creationContext,
                query,
                { viewId: manualOrderViewId, ...placement }
              )
              onMutation?.(result)
              return result
            })
        : undefined,
    [
      creationContext,
      disabled,
      enqueueRowWrite,
      manualOrderViewId,
      onMutation,
      query,
      source,
      table.table.id,
    ]
  )

  const reorderRows = useMemo(
    () =>
      !disabled && manualOrderViewId && source.reorderViewRows
        ? (rowIds: string[], placement: EidosFileViewRowPlacement) =>
            enqueueRowWrite(async () => {
              const result = await source.reorderViewRows!(
                manualOrderViewId,
                rowIds,
                placement
              )
              return {
                changed: result.changed,
                ...(result.undoToken && source.revertRowMutation
                  ? { undo: deleteUndoCommand(result.undoToken, 0) }
                  : {}),
              }
            })
        : undefined,
    [deleteUndoCommand, disabled, enqueueRowWrite, manualOrderViewId, source]
  )

  const deleteRows = useCallback(
    async (
      ranges: EidosFileRowRange[]
    ): Promise<EidosFileGridDeleteResult | void> => {
      if (!onDeleteRows) return
      const rowCountBefore = (await source.getPage(table.table.id, 0, 1, query))
        .total
      const result = await onDeleteRows(ranges, query)
      if (!result) return
      const rowCount = Math.max(0, rowCountBefore - result.deletedCount)
      return {
        rowCount,
        ...(result.undoToken && source.revertRowMutation
          ? { undo: deleteUndoCommand(result.undoToken, result.deletedCount) }
          : {}),
      }
    },
    [deleteUndoCommand, onDeleteRows, query, source, table.table.id]
  )

  return (
    <GridRangeWrites.Provider value={rangeWrites}>
      <EidosFileGrid
        insertColumnIndex={insertColumnIndex}
        table={table}
        tables={tables}
        view={view}
        disabled={disabled}
        reloadToken={reloadToken}
        focusRequestToken={focusRequestToken}
        historyScopeKey={JSON.stringify(query)}
        searchResultIndex={searchResultIndex}
        recordFocus={recordFocus}
        showRowMarkers={showRowMarkers}
        allowFrozenColumns={allowFrozenColumns}
        loadPage={loadPage}
        locateRow={locateRow}
        loadInspectorRow={loadInspectorRow}
        recordScope={source}
        inspectedRowId={inspectedRowId}
        onInspectedRowChange={onInspectedRowChange}
        onOpenRecord={onOpenRecord}
        recordPresentation={recordPresentation}
        onRecordPresentationToggle={onRecordPresentationToggle}
        loadColumnStats={loadColumnStats}
        onAddRow={addRow}
        onInsertRowAt={insertRowAt}
        onRequestReorderRows={reorderRows}
        onCellEdit={editCell}
        onRowsEdit={editRows}
        propertyField={propertyField}
        onPropertyFieldOpen={
          interactionMode === "mobile"
            ? (field) => setMobileField({ fieldId: eidosFileFieldKey(field) })
            : onFieldOpen
        }
        onPropertyFieldClose={onFieldClose}
        onFieldUpdate={updateField}
        onAddField={
          interactionMode === "mobile"
            ? (position) => setMobileField({ create: true, position })
            : onFieldAdd
        }
        onEditFormula={onEditFormula}
        onEditLookup={onEditLookup}
        onRowCountChange={onSearchResultCountChange}
        onDeleteField={setDeleteFieldTarget}
        onSearchRelation={searchRelation}
        onImportFiles={onImportFiles}
        onImportDroppedFiles={onImportDroppedFiles}
        onRequestDeleteRows={onDeleteRows ? deleteRows : undefined}
        onViewUpdate={view ? updateView : undefined}
        filterSearch={search.trim()}
        filterSource={source}
        onError={onError}
      />
      <EidosFileFieldDeleteDialog
        field={deleteFieldTarget}
        disabled={disabled}
        onOpenChange={(open) => {
          if (!open) setDeleteFieldTarget(null)
        }}
        onDelete={deleteField}
        onError={onError}
      />
      {mobileField && (
        <MobileFields
          source={source}
          table={table}
          tables={tables ? [...tables] : [table]}
          view={view}
          initial={mobileField}
          onClosed={() => setMobileField(null)}
          onSnapshot={(snapshot) => onSnapshot?.(snapshot)}
        />
      )}
    </GridRangeWrites.Provider>
  )
}
