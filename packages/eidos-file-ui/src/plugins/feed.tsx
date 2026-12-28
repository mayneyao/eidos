import { useEidosFileUI } from "../context"
import { useCallback, useMemo, useRef } from "react"
import { eidosFileFeedRowQuery } from "../eidos-file-view-query"
import { Newspaper } from "lucide-react"
import type { EidosFileRow } from "@eidos.space/eidos-file"

import type { EidosFileViewRendererProps } from "../eidos-file-editor-view"
import {
  EidosFileFeedView,
  eidosFileFeedProjection,
} from "../eidos-file-feed-view"
import { EidosFileRendererFieldPropertyPanel } from "../eidos-file-renderer-field-property-panel"
import { defineEidosFilePlugin } from "../plugin"

function EidosFileFeedRenderer(props: EidosFileViewRendererProps) {
  const { source, table, view, query, disabled, reloadToken, onError } = props
  const { interactionMode } = useEidosFileUI()
  const projection = useMemo(
    () =>
      view
        ? eidosFileFeedProjection(
            table,
            interactionMode === "mobile" ? view : undefined
          )
        : undefined,
    [table, view, interactionMode]
  )
  const feedQuery = useMemo(
    () => eidosFileFeedRowQuery(table.fields, query),
    [table.fields, query]
  )
  const loadPage = useCallback(
    (offset: number, limit: number, totalHint?: number, cursor?: string) =>
      source.getPage(
        table.table.id,
        offset,
        limit,
        feedQuery,
        totalHint,
        cursor,
        projection
      ),
    [feedQuery, projection, source, table.table.id]
  )
  const loadRecord = useCallback(
    (id: string) =>
      source.getRow ? source.getRow(table.table.id, id) : Promise.resolve(null),
    [source, table.table.id]
  )
  const openRecord = props.onOpenRecord ?? props.onInspectedRowChange
  // Hosts pass inline open callbacks; keep the identity handed to the
  // memoized Feed view stable and dispatch through the latest callback.
  const openRecordRef = useRef(openRecord)
  openRecordRef.current = openRecord
  const onOpenRecord = useCallback((row: EidosFileRow) => {
    openRecordRef.current?.(String(row._id))
  }, [])

  if (!view) return null
  return (
    <EidosFileFeedView
      table={table}
      view={view}
      disabled={disabled}
      reloadToken={reloadToken}
      searchResultIndex={props.searchResultIndex}
      recordFocus={props.recordFocus}
      loadPage={loadPage}
      loadRecord={source.getRow ? loadRecord : undefined}
      onOpenRecord={openRecord ? onOpenRecord : undefined}
      onRowCountChange={props.onSearchResultCountChange}
      onDeleteRow={props.onDeleteRow}
      undoableDelete={props.canUndoDelete}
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

export const eidosFileFeedPlugin = defineEidosFilePlugin({
  id: "@eidos.space/eidos-file-ui/feed",
  views: [
    {
      type: "feed",
      label: "Feed",
      description: "Reverse-chronological content stream",
      icon: Newspaper,
      renderer: EidosFileFeedRenderer,
      create: {
        defaultName: "Feed",
      },
    },
  ],
})
