import { useCallback, useMemo, useState, useRef, useLayoutEffect } from "react"
import { useEidosFileUndo } from "../eidos-file-undo-scope"
import { eidosFileMutationHistory } from "../eidos-file-mutation-history"
import { CardOrderContext, useCardOrder } from "../card-row-order"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileSqlPrimitive,
  EidosFileViewRowPlacement,
} from "@eidos.space/eidos-file"
import { SquareKanban } from "lucide-react"

import type { EidosFileViewRendererProps } from "../eidos-file-editor-view"
import { EidosFileRendererFieldPropertyPanel } from "../eidos-file-renderer-field-property-panel"
import { EidosFileKanbanView } from "../eidos-file-kanban-view"
import {
  eidosFileFieldKey,
  isEidosFileRecordLabelField,
} from "../eidos-file-field-visibility"
import { eidosFileRecordCardPageProjection } from "../eidos-file-record-card-layout"
import { searchEidosFileRelationRecords } from "../eidos-file-relation-search"
import { eidosFileViewGroupFilter } from "../eidos-file-view-query"
import { defineEidosFilePlugin } from "../plugin"
import { useEidosFileCreationContext } from "../eidos-file-temporal-defaults"

function EidosFileKanbanRenderer(props: EidosFileViewRendererProps) {
  const { order, revision } = useCardOrder(props)
  const creationContext = useEidosFileCreationContext()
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
  const projection = useMemo(
    () =>
      view ? eidosFileRecordCardPageProjection(table.fields, view) : undefined,
    [table.fields, view]
  )
  const loadGroupCounts = useCallback(
    (field: EidosFileFieldInfo) =>
      source.getGroupCounts!(table.table.id, eidosFileFieldKey(field), query),
    [query, source, table.table.id]
  )
  const loadGroupPage = useCallback(
    (
      field: EidosFileFieldInfo,
      value: string | null,
      offset: number,
      limit: number,
      totalHint: number,
      cursor?: string
    ) =>
      source.getPage(
        table.table.id,
        offset,
        limit,
        {
          ...query,
          filter: eidosFileViewGroupFilter(
            query.filter,
            eidosFileFieldKey(field),
            value
          ),
        },
        totalHint,
        cursor,
        projection
      ),
    [projection, query, source, table.table.id]
  )
  const loadRow = useMemo(
    () =>
      source.getRow
        ? (rowId: string) => source.getRow!(table.table.id, rowId)
        : undefined,
    [source, table.table.id]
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
  const searchRelation = useCallback(
    (field: EidosFileFieldInfo, relationQuery: string) =>
      searchEidosFileRelationRecords(source, field, relationQuery),
    [source]
  )
  const locateRow = useCallback(
    async (field: EidosFileFieldInfo, value: string | null, rowId: string) =>
      source.getRowIndex
        ? source.getRowIndex(table.table.id, rowId, {
            ...query,
            filter: eidosFileViewGroupFilter(
              query.filter,
              eidosFileFieldKey(field),
              value
            ),
          })
        : null,
    [source, table.table.id, query]
  )
  const addRow = useCallback(
    async (field: EidosFileFieldInfo, value: string | null, title: string) => {
      const labelField = table.fields.find(isEidosFileRecordLabelField)
      const result = await source.insertRow(
        table.table.id,
        {
          ...(labelField ? { [eidosFileFieldKey(labelField)]: title } : {}),
          [eidosFileFieldKey(field)]: value,
        },
        creationContext,
        query
      )
      onMutation?.(result)
      return result
    },
    [onMutation, source, table.table.id, creationContext, query]
  )

  const sharedUndo = useEidosFileUndo()
  const history = useMemo(
    () => sharedUndo?.history ?? eidosFileMutationHistory(source),
    [sharedUndo?.history, source]
  )
  const [moveRevision, refreshMove] = useState(0)
  const scope = useMemo(() => ({}), [source, view?.id])
  const activeScope = useRef<object | null>(scope)
  useLayoutEffect(() => {
    activeScope.current = scope
    return () => {
      activeScope.current = null
    }
  }, [scope])
  const moveCards = async (
    ids: string[],
    changedIds: string[],
    field: EidosFileFieldInfo,
    value: string | null,
    placement?: EidosFileViewRowPlacement
  ) => {
    if (!view || disabled || !props.capabilities?.mutate) return
    try {
      await history.moveKanbanCards(
        table.table.id,
        view.id,
        ids,
        changedIds.map((rowId) => ({
          rowId,
          fields: { [eidosFileFieldKey(field)]: value },
        })),
        placement
      )
    } finally {
      if (activeScope.current === scope) {
        refreshMove((v) => v + 1)
        if (props.onSnapshot) {
          const snapshot = await source.getSnapshot()
          if (activeScope.current === scope) props.onSnapshot(snapshot)
        }
      }
    }
  }
  if (!view) return null
  if (!source.getGroupCounts) {
    return (
      <div
        className="flex h-full min-h-48 items-center justify-center p-6 text-center text-xs text-muted-foreground"
        role="status"
      >
        This host does not expose runtime group counts required by Kanban.
      </div>
    )
  }
  return (
    <CardOrderContext.Provider value={order}>
      <EidosFileKanbanView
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
        view={view}
        disabled={disabled}
        reloadToken={reloadToken + revision + moveRevision}
        selectionQueryKey={JSON.stringify(query)}
        onMoveCards={
          props.capabilities?.mutate && !disabled ? moveCards : undefined
        }
        searchResultIndex={props.searchResultIndex}
        recordFocus={props.recordFocus}
        locateRow={locateRow}
        loadGroupCounts={loadGroupCounts}
        loadGroupPage={loadGroupPage}
        loadRow={loadRow}
        onCellEdit={editCell}
        onImportFiles={props.onImportFiles}
        onImportDroppedFiles={props.onImportDroppedFiles}
        onAddRow={addRow}
        onDeleteRow={onDeleteRow}
        onSearchRelation={searchRelation}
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
    </CardOrderContext.Provider>
  )
}

export const eidosFileKanbanPlugin = defineEidosFilePlugin({
  id: "@eidos.space/eidos-file-ui/kanban",
  views: [
    {
      type: "kanban",
      label: "Kanban",
      description: "Cards grouped by a Select field",
      icon: SquareKanban,
      renderer: EidosFileKanbanRenderer,
      create: {
        defaultName: "Kanban",
        isAvailable: (fields) =>
          fields.some((field) => field.type === "select"),
        properties: (fields) => {
          const groupField = fields.find((field) => field.type === "select")
          return {
            cardFields: fields
              .filter(
                (field) =>
                  !isEidosFileRecordLabelField(field) &&
                  field.valueKind !== "system" &&
                  field !== groupField
              )
              .slice(0, 4)
              .map(eidosFileFieldKey),
            cardSize: "medium",
            coverFit: "cover",
            hideEmptyFields: true,
            ...(groupField
              ? { groupField: eidosFileFieldKey(groupField) }
              : {}),
          }
        },
      },
    },
  ],
})
