import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowMutationResult,
  EidosFileRowQuery,
  EidosFileSqlPrimitive,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  EidosFileSnapshot,
  FileEntry,
  RecordNeighbors,
} from "@eidos.space/eidos-file"

import { useEidosFileUI, type EidosFileRelationRecordTarget } from "./context"
import type { EidosFileEditorDataSource } from "./data-source"
import { useEidosFileCalendarExecution } from "./eidos-file-calendar-context"
import {
  eidosFileContentField,
  eidosFileFieldKey,
} from "./eidos-file-field-visibility"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"
import { searchEidosFileRelationRecords } from "./eidos-file-relation-search"
import { useEidosFileRecordInspectorRow } from "./use-eidos-file-record-inspector-row"

export interface EidosFileRelatedRecordPanelProps {
  source: EidosFileEditorDataSource
  table: EidosFileTableSnapshot
  tables?: readonly EidosFileTableSnapshot[]
  /** Saved field layout for the view that opened this record. */
  view?: EidosFileViewInfo
  target: EidosFileRelationRecordTarget
  /**
   * Host-selected presentation. Defaults to the right panel, or the full page
   * for tables with a Content field.
   */
  presentation?: "panel" | "page"
  /** Switch between the side panel and the full content page. */
  onPresentationToggle?: () => void
  /** Active view query used to resolve previous and next Records. */
  query?: EidosFileRowQuery
  /** Invalidate neighbors after external row mutations. */
  reloadToken?: number
  /** Ask the Host to open a neighbouring Record in the same query order. */
  onNavigate?: (rowId: string) => void
  disabled?: boolean
  onClose: () => void
  onMutation?: (result: EidosFileRowMutationResult) => void
  onSnapshot?: (snapshot: EidosFileSnapshot) => void
  onError?: (error: unknown) => void
  onImportFiles?: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  onImportDroppedFiles?: (
    files: File[],
    source?: "drop" | "paste"
  ) => Promise<FileEntry[]>
}

/** Host-neutral detail panel for a record reached through a relation field. */
export function EidosFileRelatedRecordPanel({
  source,
  table,
  tables,
  view,
  target,
  presentation,
  onPresentationToggle,
  query,
  reloadToken,
  onNavigate,
  disabled = false,
  onClose,
  onMutation,
  onSnapshot,
  onError,
  onImportFiles,
  onImportDroppedFiles,
}: EidosFileRelatedRecordPanelProps) {
  const loadRow = useMemo(
    () =>
      source.getRow
        ? (rowId: string) => source.getRow!(table.table.id, rowId)
        : undefined,
    [source, table.table.id]
  )
  const [recordFields, setRecordFields] = useState(table.fields)
  useEffect(() => setRecordFields(table.fields), [table.fields])
  const {
    inspectedRow,
    inspectorLoading,
    inspectorHasCompleteRow,
    inspectorLoadError,
    openInspectorRow,
    closeInspectorRow,
    replaceInspectorRow,
    retryInspectorRow,
  } = useEidosFileRecordInspectorRow(loadRow, true)

  const targetPreviewRef = useRef({ fields: table.fields, title: target.title })
  targetPreviewRef.current = { fields: table.fields, title: target.title }
  useEffect(() => {
    const { fields, title } = targetPreviewRef.current
    const labelField = fields.find((field) => field.isRecordLabel === true)
    openInspectorRow({
      _id: target.rowId,
      ...(labelField ? { [labelField.tableColumnName]: title } : {}),
    })
  }, [openInspectorRow, target.rowId])

  const editRecord = useCallback(
    async (
      _row: EidosFileRow,
      field: EidosFileFieldInfo,
      value: EidosFileSqlPrimitive
    ) => {
      const result = await source.updateRow(table.table.id, target.rowId, {
        [eidosFileFieldKey(field)]: value,
      })
      replaceInspectorRow(result.row)
      onMutation?.(result)
      return result
    },
    [onMutation, replaceInspectorRow, source, table.table.id, target.rowId]
  )

  // Key results by query value, row and revision so old neighbors cannot be used
  // while a new lookup is pending. Equivalent host renders do not restart reads.
  const calendar = useEidosFileCalendarExecution()
  const mobile = useEidosFileUI().interactionMode === "mobile"
  const queryKey = JSON.stringify(
    query && !query.calendar && calendar ? { ...query, calendar } : query
  )
  const [mutationRevision, setMutationRevision] = useState(0)
  const navigationKey = JSON.stringify([
    table.table.id,
    target.rowId,
    queryKey,
    mutationRevision,
    reloadToken,
  ])
  const [navigation, setNavigation] = useState<{
    key: string
    source: EidosFileEditorDataSource
    result: RecordNeighbors
    position?: string
  } | null>(null)
  const onNavigateRef = useRef(onNavigate)
  onNavigateRef.current = onNavigate
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  const canNavigate = Boolean(onNavigate)
  useEffect(() => {
    let active = true
    if (!queryKey || !canNavigate || !source.getRecordNeighbors) return
    void (async () => {
      try {
        const result = await source.getRecordNeighbors!(
          table.table.id,
          target.rowId,
          JSON.parse(queryKey) as EidosFileRowQuery
        )
        if (!active) return
        setNavigation({ key: navigationKey, source, result })
        // A missing position must never disable the Runtime's next/previous actions.
        if (mobile && result.found && source.getRowIndex) {
          const query = JSON.parse(queryKey) as EidosFileRowQuery
          try {
            const index = await source.getRowIndex(
              table.table.id,
              target.rowId,
              query
            )
            if (!active || index === null) return
            const page = await source.getPage(
              table.table.id,
              index,
              1,
              query,
              undefined,
              undefined,
              { columns: [], includeRelationDisplays: false }
            )
            if (active && page.rows[0]?._id === target.rowId) {
              setNavigation({
                key: navigationKey,
                source,
                result,
                position: index + 1 + " / " + page.total,
              })
            }
          } catch {
            // Optional position is not supported by every host.
          }
        }
      } catch (error) {
        if (active) {
          setNavigation(null)
          onErrorRef.current?.(error)
        }
      }
    })()
    return () => {
      active = false
    }
  }, [
    source,
    table.table.id,
    target.rowId,
    queryKey,
    navigationKey,
    canNavigate,
    mobile,
  ])
  const neighbors =
    canNavigate &&
    navigation?.source === source &&
    navigation.key === navigationKey &&
    navigation.result.found
      ? navigation.result
      : null

  if (!inspectedRow) return null
  const retainingPreviousRow = String(inspectedRow._id) !== target.rowId

  const contentField = eidosFileContentField(table)
  const variant =
    presentation === "panel"
      ? "panel"
      : presentation === "page"
        ? "page"
        : contentField
          ? "page"
          : "panel"

  return (
    <EidosFileRecordInspector
      recordFieldManagement={{
        source,
        tables,
        view,
        table: { ...table, fields: recordFields },
        disabled: disabled || retainingPreviousRow,
        onSnapshot: (snapshot) => {
          const updated = snapshot.tables.find(
            (value) => value.table.id === table.table.id
          )
          if (updated) setRecordFields(updated.fields)
          onSnapshot?.(snapshot)
        },
      }}
      row={inspectedRow}
      fields={recordFields}
      variant={variant}
      contentField={contentField}
      onPresentationToggle={onPresentationToggle}
      disabled={disabled || retainingPreviousRow}
      loading={inspectorLoading || retainingPreviousRow}
      preserveContentWhileLoading={inspectorHasCompleteRow}
      loadError={inspectorLoadError}
      onRetryLoad={retryInspectorRow}
      recordPosition={neighbors ? navigation?.position : undefined}
      onPreviousRecord={
        neighbors?.previousId
          ? () => onNavigateRef.current?.(neighbors.previousId!)
          : undefined
      }
      onNextRecord={
        neighbors?.nextId
          ? () => onNavigateRef.current?.(neighbors.nextId!)
          : undefined
      }
      onClose={() => {
        closeInspectorRow()
        onClose()
      }}
      onCellEdit={async (...args) => {
        const result = await editRecord(...args)
        setMutationRevision((revision) => revision + 1)
        return result
      }}
      onFieldUpdate={
        !disabled &&
        (
          table.table.settings?.capabilities as
            | Record<string, unknown>
            | undefined
        )?.alterSchema !== false
          ? async (field, changes) => {
              const snapshot = await source.updateField(
                table.table.id,
                eidosFileFieldKey(field),
                changes
              )
              const updated = snapshot.tables.find(
                (value) => value.table.id === table.table.id
              )
              if (updated) setRecordFields(updated.fields)
              onSnapshot?.(snapshot)
              if (
                mobile &&
                (field.type === "formula" || field.type === "lookup")
              )
                retryInspectorRow()
            }
          : undefined
      }
      onSearchRelation={(field, query) =>
        searchEidosFileRelationRecords(source, field, query)
      }
      onError={onError}
      onImportFiles={onImportFiles}
      onImportDroppedFiles={onImportDroppedFiles}
    />
  )
}
