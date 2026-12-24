import { Expand, LayoutGrid } from "lucide-react"
import { ViewRowSelection } from "./view-row-selection"
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowsDeleteResult,
  EidosFileRowMutationResult,
  EidosFileRowPage,
  EidosFileRelationValue,
  EidosFileSqlPrimitive,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  FileEntry,
} from "@eidos.space/eidos-file"
import {
  CardOrderContext,
  GalleryInsertionLine,
  GalleryOrderSelection,
} from "./card-row-order"
import { KanbanProvider } from "./ui/kanban"
import { LoaderCircle } from "lucide-react"

import { Button } from "./ui/primitives"

import { useEidosFileUI } from "./context"
import type { EidosFileRecordFocus } from "./eidos-file-record-focus"
import { eidosFileErrorMessage } from "./eidos-file-error-message"
import { EidosFileRecordCard } from "./eidos-file-record-card"
import { EidosFileGalleryPreview } from "./eidos-file-gallery-preview"
import {
  createEidosFileRecordCardLayout,
  layoutForCoverRow,
  type EidosFileRecordCardLayout,
} from "./eidos-file-record-card-layout"
import { EidosFileRecordDeleteDialog } from "./eidos-file-record-delete-dialog"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"
import { eidosFileRecordNeighbors } from "./eidos-file-record-navigation"
import { eidosFileContentField } from "./eidos-file-field-visibility"
import {
  mergeRowWindowPage,
  requestForPrefetchedRowWindow,
  rowFromWindow,
  type EidosFileRowWindow,
  type EidosFileRowWindowMergeMode,
} from "./eidos-file-row-window"
import {
  eidosFileVirtualLogicalOffset,
  resetEidosFileVirtualizerMeasurements,
  useEidosFileBoundedVirtualizer,
} from "./eidos-file-virtual-scroll"
import type { GalleryRect } from "./eidos-file-gallery-selection"
import { useEidosFileGallerySelection } from "./use-eidos-file-gallery-selection"
import { useEidosFileScrollKeys } from "./use-eidos-file-scroll-keys"
import { orderedEidosFileFields } from "./eidos-file-view-layout"
import { useEidosFileRecordInspectorRow } from "./use-eidos-file-record-inspector-row"

const GALLERY_PAGE_SIZE = 100
const GALLERY_MAX_WINDOW_ROWS = 300
const GALLERY_GAP = 12
const GALLERY_HORIZONTAL_PADDING = 32
const GALLERY_END_PADDING = 48
const GALLERY_OVERSCAN_ROWS = 2
const GALLERY_PREFETCH_ROWS = Math.floor(GALLERY_PAGE_SIZE / 2)
// The Runtime accepts at most 500 operations in an atomic row-ID deletion.
const GALLERY_BATCH_DELETE_LIMIT = 500

function galleryVirtualRowKey(index: number): string {
  return `gallery-row:${index}`
}

function galleryCardWidth(view: EidosFileViewInfo, mobile: boolean): number {
  const size = view.properties?.cardSize
  if (mobile) return size === "large" ? 224 : size === "small" ? 118 : 138
  if (size === "small") return 220
  if (size === "large") return 340
  return 280
}

function uniformGalleryCardHeight(
  layout: EidosFileRecordCardLayout,
  cardWidth = 280
): number {
  if (layout.coverOnly) return cardWidth
  const visibleFieldCount = Math.min(layout.fields.length, layout.fieldLimit)
  return 72 + (layout.coverField ? 144 : 0) + visibleFieldCount * 32
}

interface EidosFileGalleryVirtualRowProps {
  rowWindow: EidosFileRowWindow
  globalRowIndex: number
  virtualIndex: number
  offset: number
  columnCount: number
  cardWidth: number
  total: number
  fields: EidosFileFieldInfo[]
  view: EidosFileViewInfo
  layout: EidosFileRecordCardLayout
  focusedRowId: string | null
  selectedRowIds: ReadonlySet<string>
  canDelete: boolean
  getActionRowIds: (row: EidosFileRow) => readonly string[]
  actionScope: object
  onDeleteRowIds?: (row: EidosFileRow, rowIds: readonly string[]) => void
  measureElement: (node: HTMLDivElement | null | undefined) => void
  onOpen: (row: EidosFileRow) => void
  onPreviewFile: (row: EidosFileRow, entry: FileEntry) => void
  onDelete: (row: EidosFileRow) => void
}

function galleryVirtualRowPropsEqual(
  previous: EidosFileGalleryVirtualRowProps,
  next: EidosFileGalleryVirtualRowProps
): boolean {
  if (
    previous.globalRowIndex !== next.globalRowIndex ||
    previous.virtualIndex !== next.virtualIndex ||
    previous.offset !== next.offset ||
    previous.columnCount !== next.columnCount ||
    previous.cardWidth !== next.cardWidth ||
    previous.total !== next.total ||
    previous.fields !== next.fields ||
    previous.view !== next.view ||
    previous.layout !== next.layout ||
    previous.canDelete !== next.canDelete ||
    previous.getActionRowIds !== next.getActionRowIds ||
    previous.actionScope !== next.actionScope ||
    previous.onDeleteRowIds !== next.onDeleteRowIds ||
    previous.measureElement !== next.measureElement ||
    previous.onOpen !== next.onOpen ||
    previous.onPreviewFile !== next.onPreviewFile ||
    previous.onDelete !== next.onDelete
  ) {
    return false
  }
  if (
    previous.rowWindow === next.rowWindow &&
    previous.focusedRowId === next.focusedRowId &&
    previous.selectedRowIds === next.selectedRowIds
  ) {
    return true
  }

  const start = next.globalRowIndex * next.columnCount
  const slotCount = Math.min(next.columnCount, next.total - start)
  for (let columnIndex = 0; columnIndex < slotCount; columnIndex += 1) {
    const absoluteIndex = start + columnIndex
    const previousRow = rowFromWindow(previous.rowWindow, absoluteIndex)
    const nextRow = rowFromWindow(next.rowWindow, absoluteIndex)
    if (previousRow !== nextRow) return false
    if (!nextRow) continue
    const rowId = String(nextRow._id)
    if ((previous.focusedRowId === rowId) !== (next.focusedRowId === rowId)) {
      return false
    }
    if (previous.selectedRowIds.has(rowId) !== next.selectedRowIds.has(rowId))
      return false
  }
  return true
}

const EidosFileGalleryVirtualRow = memo(function EidosFileGalleryVirtualRow({
  rowWindow,
  globalRowIndex,
  virtualIndex,
  offset,
  columnCount,
  cardWidth,
  total,
  fields,
  view,
  layout,
  focusedRowId,
  selectedRowIds,
  canDelete,
  getActionRowIds,
  actionScope,
  onDeleteRowIds,
  measureElement,
  onOpen,
  onPreviewFile,
  onDelete,
}: EidosFileGalleryVirtualRowProps) {
  const { interactionMode, directoryCoverFieldId } = useEidosFileUI()
  const start = globalRowIndex * columnCount
  const rows = Array.from(
    { length: Math.min(columnCount, total - start) },
    (_, index) => rowFromWindow(rowWindow, start + index)
  )
  const rowLayout =
    interactionMode !== "mobile" &&
    view.properties?.collapseEmptyCovers !== false
      ? layoutForCoverRow(layout, rows, directoryCoverFieldId)
      : layout
  return (
    <div
      ref={measureElement}
      role="presentation"
      className="absolute left-0 top-0 grid w-full items-stretch [contain:layout_style]"
      data-index={globalRowIndex}
      data-eidos-file-virtual-index={virtualIndex}
      style={{
        columnGap: GALLERY_GAP,
        gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
        transform: `translate3d(0, ${offset}px, 0)`,
      }}
    >
      {rows.map((row, columnIndex) => {
        const absoluteIndex = start + columnIndex
        return row ? (
          <EidosFileRecordCard
            key={String(row._id)}
            row={row}
            fields={fields}
            view={view}
            layout={rowLayout}
            cardWidth={cardWidth}
            role="listitem"
            positionInSet={absoluteIndex + 1}
            setSize={total}
            focused={focusedRowId === String(row._id)}
            selected={selectedRowIds.has(String(row._id))}
            onOpen={onOpen}
            onPreviewFile={onPreviewFile}
            onDelete={canDelete ? onDelete : undefined}
            getActionRowIds={getActionRowIds}
            actionScope={actionScope}
            onDeleteRowIds={onDeleteRowIds}
            batchDeleteLimit={
              onDeleteRowIds ? GALLERY_BATCH_DELETE_LIMIT : undefined
            }
          />
        ) : (
          <div
            key={`gallery-placeholder-${absoluteIndex}`}
            data-eidos-file-gallery-placeholder
            className={
              layout.coverOnly
                ? "rounded-sm"
                : "min-h-24 rounded-lg border bg-muted/20"
            }
            style={{
              minHeight:
                interactionMode === "mobile" && !layout.coverOnly
                  ? 104
                  : uniformGalleryCardHeight(layout, cardWidth),
            }}
            aria-hidden="true"
          />
        )
      })}
      <GalleryInsertionLine rows={rows} gap={GALLERY_GAP} />
    </div>
  )
}, galleryVirtualRowPropsEqual)

export const EidosFileGalleryView = memo(function EidosFileGalleryView({
  table,
  view,
  disabled = false,
  reloadToken = 0,
  undoableDelete = false,
  searchResultIndex = null,
  recordFocus,
  selectionScope,
  loadPage,
  loadRow,
  onCellEdit,
  onImportFiles,
  onImportDroppedFiles,
  onSearchRelation,
  onDeleteRow,
  onDeleteRowIds,
  onOpenRecordInTab,
  onOpenRecord,
  onPreviewRecord,
  onRowCountChange,
  onError,
  sidePanel,
}: {
  table: EidosFileTableSnapshot
  view: EidosFileViewInfo
  disabled?: boolean
  reloadToken?: number
  searchResultIndex?: number | null
  selectionScope?: object
  recordFocus?: EidosFileRecordFocus
  loadPage: (
    offset: number,
    limit: number,
    totalHint?: number,
    cursor?: string
  ) => Promise<EidosFileRowPage>
  loadRow?: (rowId: string) => Promise<EidosFileRow | null>
  onCellEdit?: (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => Promise<EidosFileRowMutationResult>
  /** @deprecated Record creation belongs to the shared toolbar. */
  onAddRow?: () => Promise<EidosFileRowMutationResult>
  onImportFiles?: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  onImportDroppedFiles?: (
    files: File[],
    source?: "drop" | "paste"
  ) => Promise<FileEntry[]>
  onSearchRelation?: (
    field: EidosFileFieldInfo,
    query: string
  ) => Promise<EidosFileRelationValue[]>
  onDeleteRow?: (row: EidosFileRow) => Promise<void>
  undoableDelete?: boolean
  onDeleteRowIds?: (
    rowIds: readonly string[]
  ) => Promise<EidosFileRowsDeleteResult>
  onOpenRecordInTab?: (row: EidosFileRow) => void
  onOpenRecord?: (row: EidosFileRow) => void
  /** Host-owned file preview replaces the Gallery lightbox for this record. */
  onPreviewRecord?: (row: EidosFileRow) => void
  onRowCountChange?: (rowCount: number | null) => void
  onError?: (error: unknown) => void
  sidePanel?: ReactNode
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const order = useContext(CardOrderContext)
  const landingIndex = useRef<number | null>(null)
  useLayoutEffect(() => {
    landingIndex.current = null
  }, [selectionScope, view.id])
  const selectionScopeKey = JSON.stringify([
    table.table.id,
    view.id,
    view.query,
    view.filter,
    view.sorts,
  ])
  const generationRef = useRef(0)
  const tableId = table.table.id
  const viewScope = JSON.stringify([tableId, view.id])
  const [displayedScope, setDisplayedScope] = useState(viewScope)
  const displayedViewRef = useRef(view)
  const previousTableRef = useRef(tableId)
  const switchingView = displayedScope !== viewScope
  const displayedView = switchingView ? displayedViewRef.current : view
  useLayoutEffect(() => {
    if (!switchingView) displayedViewRef.current = view
  }, [switchingView, view])
  const [preview, setPreview] = useState<{
    entry: FileEntry
    index: number
  } | null>(null)
  const requestRef = useRef<{ generation: number; offset: number } | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const cardListRef = useRef<HTMLDivElement | null>(null)
  const attachCardList = useCallback(
    (element: HTMLDivElement | null) => {
      cardListRef.current = element
      element?.toggleAttribute("inert", switchingView)
    },
    [switchingView]
  )
  useEidosFileScrollKeys(scrollContainerRef)
  const previousColumnCountRef = useRef<number | null>(null)
  const previousLayoutFieldsRef = useRef<EidosFileFieldInfo[] | null>(null)
  const previousViewPropertiesRef =
    useRef<EidosFileViewInfo["properties"]>(null)
  const visibleAnchorIndexRef = useRef(0)
  const skipAnchorCaptureRef = useRef(false)
  const relayoutFrameRef = useRef<number | null>(null)
  const relayoutGenerationRef = useRef(0)
  const relayoutCleanupRef = useRef<(() => void) | null>(null)
  const suppressRelayoutScrollAdjustmentRef = useRef(() => false)
  const [containerWidth, setContainerWidth] = useState(1024)
  const [rowWindow, setRowWindow] = useState<EidosFileRowWindow>({
    rows: [] as EidosFileRow[],
    startOffset: 0,
    total: table.rowCount,
  })
  const [loading, setLoading] = useState(true)
  const [loadedGeneration, setLoadedGeneration] = useState(-1)
  const [loadingMore, setLoadingMore] = useState(false)
  const [failedRequest, setFailedRequest] = useState<{
    offset: number
    mode: EidosFileRowWindowMergeMode
    totalHint?: number
    cursor?: string
    message: string
  } | null>(null)
  const actionScope = useMemo(
    () => ({}),
    [selectionScopeKey, loadPage, reloadToken]
  )
  const actionScopeRef = useRef(actionScope)
  actionScopeRef.current = actionScope
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const deleteRequestRef = useRef(0)
  const [deleteTarget, setDeleteTarget] = useState<{
    row: EidosFileRow
    rowIds: readonly string[]
    scope: object
    requestId: number
  } | null>(null)
  useEffect(() => setDeleteTarget(null), [actionScope])
  const requestDelete = useCallback((row: EidosFileRow) => {
    setDeleteTarget({
      row,
      rowIds: [String(row._id)],
      scope: actionScopeRef.current,
      requestId: ++deleteRequestRef.current,
    })
  }, [])
  const requestDeleteSelection = useCallback(
    (row: EidosFileRow, rowIds: readonly string[]) => {
      if (rowIds.length > GALLERY_BATCH_DELETE_LIMIT) return
      setDeleteTarget({
        row,
        rowIds: [...rowIds],
        scope: actionScopeRef.current,
        requestId: ++deleteRequestRef.current,
      })
    },
    []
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
  const fields = useMemo(
    () => orderedEidosFileFields(table.fields, view),
    [table.fields, view]
  )
  const cardLayout = useMemo(
    () => createEidosFileRecordCardLayout(table.fields, displayedView),
    [table.fields, displayedView]
  )
  const { rows, total } = rowWindow
  const previewFile = useCallback(
    (row: EidosFileRow, entry: FileEntry) => {
      if (onPreviewRecord) {
        onPreviewRecord(row)
        return
      }
      const index = rowWindow.rows.findIndex(
        (candidate) => String(candidate._id) === String(row._id)
      )
      if (index >= 0)
        setPreview({ entry, index: rowWindow.startOffset + index })
    },
    [onPreviewRecord, rowWindow]
  )
  const inspectorNeighbors = useMemo(
    () => eidosFileRecordNeighbors(rows, inspectedRow),
    [inspectedRow, rows]
  )
  const previousInspectorRow = inspectorNeighbors.previous
  const nextInspectorRow = inspectorNeighbors.next

  const requestPage = useCallback(
    async (
      offset: number,
      mode: EidosFileRowWindowMergeMode,
      totalHint?: number,
      cursor?: string
    ) => {
      const generation = generationRef.current
      const isCurrent = () =>
        generation === generationRef.current &&
        actionScopeRef.current === actionScope
      if (
        requestRef.current?.generation === generation &&
        requestRef.current.offset === offset
      ) {
        return
      }
      requestRef.current = { generation, offset }
      setFailedRequest(null)
      mode === "replace" ? setLoading(true) : setLoadingMore(true)
      try {
        const page = cursor
          ? await loadPage(offset, GALLERY_PAGE_SIZE, totalHint, cursor)
          : totalHint === undefined
            ? await loadPage(offset, GALLERY_PAGE_SIZE)
            : await loadPage(offset, GALLERY_PAGE_SIZE, totalHint)
        if (!isCurrent()) return
        if (mode === "replace" && displayedViewRef.current.id !== view.id) {
          relayoutCleanupRef.current?.()
          relayoutCleanupRef.current = null
          visibleAnchorIndexRef.current = 0
          const container = scrollContainerRef.current
          if (container) container.scrollTop = 0
        }
        setRowWindow((current) =>
          mergeRowWindowPage(current, page, mode, GALLERY_MAX_WINDOW_ROWS)
        )
        setDisplayedScope(viewScope)
        setLoadedGeneration(generation)
        onRowCountChange?.(
          page.rows.length === 0 && page.offset > 0
            ? Math.min(page.total, page.offset)
            : page.total
        )
      } catch (error) {
        if (isCurrent()) {
          setFailedRequest({
            offset,
            mode,
            totalHint,
            cursor,
            message: eidosFileErrorMessage(
              error,
              "The Eidos File service did not return an error message"
            ),
          })
        }
      } finally {
        if (isCurrent()) {
          if (requestRef.current?.offset === offset) requestRef.current = null
          mode === "replace" ? setLoading(false) : setLoadingMore(false)
        }
      }
    },
    [actionScope, loadPage, onRowCountChange, view.id, viewScope]
  )

  useEffect(() => {
    generationRef.current += 1
    requestRef.current = null
    setLoadingMore(false)
    setFailedRequest(null)
    if (previousTableRef.current !== tableId) {
      previousTableRef.current = tableId
      setRowWindow({ rows: [], startOffset: 0, total: table.rowCount })
      setDisplayedScope(viewScope)
    }
    closeInspectorRow()
    setPreview(null)
    onRowCountChange?.(null)
    const landing = landingIndex.current
    const generation = generationRef.current
    const offset =
      Math.floor((landing ?? 0) / GALLERY_PAGE_SIZE) * GALLERY_PAGE_SIZE
    void requestPage(offset, "replace").then(() => {
      if (generation === generationRef.current) landingIndex.current = null
    })
    return () => {
      generationRef.current += 1
    }
  }, [
    closeInspectorRow,
    onRowCountChange,
    reloadToken,
    requestPage,
    selectionScopeKey,
    tableId,
    viewScope,
  ])

  const [expandedGallery, setExpandedGallery] = useState<boolean | null>(null)
  useLayoutEffect(() => setExpandedGallery(null), [viewScope])
  const largeCards =
    expandedGallery ?? displayedView.properties?.cardSize === "large"
  // A WebView can preserve a fractional compositor offset after a fling even
  // when the DOM reports scrollTop === 0. Recreate only the mobile scroll
  // surface on a size switch and restore the visible row in the layout effect.
  const scrollSurface = mobile ? (largeCards ? "large" : "compact") : undefined
  useLayoutEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return
    const updateWidth = () => {
      // Use the same box before the first paint and after a resize. The
      // observer's content rect has already excluded Gallery's padding.
      const width = container.clientWidth
      if (width <= 0) return
      setContainerWidth(width)
    }
    updateWidth()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(updateWidth)
    observer.observe(container)
    return () => observer.disconnect()
  }, [scrollSurface])

  const targetCardWidth =
    mobile && !largeCards && displayedView.properties?.cardSize === "large"
      ? 138
      : galleryCardWidth(displayedView, mobile)
  const availableWidth = Math.max(
    mobile ? 0 : targetCardWidth,
    containerWidth - (mobile ? 36 : GALLERY_HORIZONTAL_PADDING)
  )
  const compactColumns = Math.max(
    1,
    Math.floor((availableWidth + GALLERY_GAP) / (targetCardWidth + GALLERY_GAP))
  )
  const columnCount = mobile && largeCards ? 1 : compactColumns
  const renderedCardWidth =
    (availableWidth - GALLERY_GAP * (columnCount - 1)) / columnCount
  const virtualRowCount = Math.ceil(total / columnCount)
  const {
    virtualizer: rowVirtualizer,
    virtualItems: virtualRows,
    logicalSize: logicalVirtualSize,
    physicalSize: physicalVirtualSize,
    logicalScrollOffset,
    localScrollOffset,
    measurementCount,
    globalIndex: globalVirtualRowIndex,
    itemOffset: virtualRowOffset,
    scrollToIndex: scrollToVirtualRowIndex,
  } = useEidosFileBoundedVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: virtualRowCount,
    getScrollElement: () => scrollContainerRef.current,
    estimatedItemSize:
      mobile && !cardLayout.coverOnly
        ? 112
        : uniformGalleryCardHeight(cardLayout, renderedCardWidth),
    getItemKey: galleryVirtualRowKey,
    gap: GALLERY_GAP,
    paddingEnd: mobile ? 84 : GALLERY_END_PADDING,
    initialRect: { width: 1024, height: 640 },
    overscan: GALLERY_OVERSCAN_ROWS,
    useAnimationFrameWithResizeObserver: true,
  })

  const reorderRef = useRef<{
    ids: string[]
    indices: number[]
    selection: ReadonlySet<string>
    scope: object
  } | null>(null)
  const requestedRows = useContext(ViewRowSelection)
  const selection = useEidosFileGallerySelection({
    requestedRows,
    scrollRef: scrollContainerRef,
    reorderRef,
    enabled:
      !mobile &&
      !disabled &&
      !switchingView &&
      loadedGeneration === generationRef.current,
    scopeKey: selectionScopeKey,
    // The renderer changes loadPage when its effective query/source changes.
    queryIdentity: selectionScope ?? loadPage,
    layoutKey: `${view.properties?.collapseEmptyCovers !== false}:${columnCount}:${renderedCardWidth}:${uniformGalleryCardHeight(cardLayout, renderedCardWidth)}`,
    getGeometry: () => {
      const container = scrollContainerRef.current
      const list = cardListRef.current
      const cards = new Map<string, GalleryRect>()
      if (!container || !list) return { logicalScrollOffset, cards }
      const viewport = container.getBoundingClientRect()
      const listBounds = list.getBoundingClientRect()
      const currentLogicalOffset = eidosFileVirtualLogicalOffset(
        container.scrollTop,
        logicalVirtualSize,
        container.clientHeight
      )
      const left = listBounds.left - viewport.left
      const actualCardWidth =
        (listBounds.width - GALLERY_GAP * (columnCount - 1)) / columnCount
      const top =
        listBounds.top -
        viewport.top +
        container.scrollTop +
        logicalScrollOffset -
        localScrollOffset
      const firstVirtualRow = globalVirtualRowIndex(0)
      // The virtualizer already maintains bounded measurements/estimates. Only
      // loaded records acquire identities; placeholders never become selections.
      rows.forEach((row, index) => {
        const absoluteIndex = rowWindow.startOffset + index
        const virtualRowIndex = Math.floor(absoluteIndex / columnCount)
        const measurement =
          rowVirtualizer.measurementsCache[virtualRowIndex - firstVirtualRow]
        if (!measurement) return
        const cardLeft =
          left + (absoluteIndex % columnCount) * (actualCardWidth + GALLERY_GAP)
        cards.set(String(row._id), {
          left: cardLeft,
          right: cardLeft + actualCardWidth,
          top: top + measurement.start,
          bottom: top + measurement.end,
        })
      })
      // The viewport's actual CSS geometry owns hit testing. In particular,
      // ResizeObserver content widths exclude the scroller's horizontal padding.
      list
        .querySelectorAll<HTMLElement>("[data-eidos-file-row-id]")
        .forEach((card) => {
          const id = card.dataset.eidosFileRowId
          if (id === undefined) return
          const bounds = card.getBoundingClientRect()
          cards.set(id, {
            left: bounds.left - viewport.left,
            right: bounds.right - viewport.left,
            top: currentLogicalOffset + bounds.top - viewport.top,
            bottom: currentLogicalOffset + bounds.bottom - viewport.top,
          })
        })
      return { logicalScrollOffset: currentLogicalOffset, cards }
    },
  })
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  // The Runtime preserves the supplied order, while a Set preserves click order.
  // Retain only selected positions when a virtual page scrolls out of the window.
  const selectedPositions = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const positions = selectedPositions.current
    for (const id of positions.keys()) {
      if (!selection.selectedIds.has(id)) positions.delete(id)
    }
    if (!selection.selectedIds.size) return
    rowWindow.rows.forEach((row, index) => {
      const id = String(row._id)
      if (selection.selectedIds.has(id))
        positions.set(id, rowWindow.startOffset + index)
    })
  }, [selection.selectedIds, rowWindow])

  const deleteLimitExceeded =
    onDeleteRowIds &&
    !disabled &&
    selection.selectedIds.size > GALLERY_BATCH_DELETE_LIMIT
  const getActionRowIds = useCallback((row: EidosFileRow) => {
    const rowId = String(row._id)
    const current = selectionRef.current
    if (current.selectedIds.has(rowId)) return [...current.selectedIds]
    current.clear()
    return [rowId]
  }, [])

  useLayoutEffect(() => {
    const previousColumnCount = previousColumnCountRef.current
    const layoutChanged =
      previousColumnCount === null ||
      previousColumnCount !== columnCount ||
      previousLayoutFieldsRef.current !== table.fields ||
      previousViewPropertiesRef.current !== displayedView.properties
    previousColumnCountRef.current = columnCount
    previousLayoutFieldsRef.current = table.fields
    previousViewPropertiesRef.current = displayedView.properties
    if (!layoutChanged) {
      // Replayed layout effects must also repair already-stale measurements.
      resetEidosFileVirtualizerMeasurements(rowVirtualizer)
      return
    }
    const columnCountChanged =
      previousColumnCount !== null && previousColumnCount !== columnCount
    const targetWindow = scrollContainerRef.current?.ownerDocument.defaultView
    const suppressAdjustment = suppressRelayoutScrollAdjustmentRef.current
    if (!columnCountChanged) {
      resetEidosFileVirtualizerMeasurements(rowVirtualizer)
      return
    }
    relayoutCleanupRef.current?.()
    const generation = relayoutGenerationRef.current + 1
    relayoutGenerationRef.current = generation
    rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange =
      suppressAdjustment
    skipAnchorCaptureRef.current = true
    const targetRowIndex = Math.floor(
      visibleAnchorIndexRef.current / columnCount
    )
    resetEidosFileVirtualizerMeasurements(rowVirtualizer)
    if (!targetWindow) {
      rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined
      return
    }
    relayoutCleanupRef.current = () => {
      relayoutGenerationRef.current += 1
      if (relayoutFrameRef.current !== null) {
        targetWindow.cancelAnimationFrame(relayoutFrameRef.current)
      }
      if (
        rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange ===
        suppressAdjustment
      ) {
        rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined
      }
      relayoutFrameRef.current = null
    }
    const restoreRow = () => {
      if (mobile && targetRowIndex === 0 && scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0
      } else {
        scrollToVirtualRowIndex(targetRowIndex, { align: "start" })
      }
    }
    queueMicrotask(() => {
      if (relayoutGenerationRef.current !== generation) return
      restoreRow()
      relayoutFrameRef.current = targetWindow.requestAnimationFrame(() => {
        restoreRow()
        relayoutFrameRef.current = targetWindow.requestAnimationFrame(() => {
          // Android WebView can deliver a residual scroll after the first
          // layout frame while switching from a scrolled gallery to two columns.
          const container = scrollContainerRef.current
          if (
            mobile &&
            targetRowIndex === 0 &&
            container &&
            container.scrollTop > 0 &&
            container.scrollTop * targetWindow.devicePixelRatio <= 1.001
          ) {
            container.scrollTop = 0
          }
          if (
            rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange ===
            suppressAdjustment
          ) {
            rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange =
              undefined
          }
          relayoutFrameRef.current = null
          relayoutCleanupRef.current = null
        })
      })
    })
  }, [
    columnCount,
    mobile,
    rowVirtualizer,
    scrollToVirtualRowIndex,
    table.fields,
    displayedView.properties,
  ])

  useEffect(() => () => relayoutCleanupRef.current?.(), [])

  useLayoutEffect(() => {
    if (skipAnchorCaptureRef.current) {
      skipAnchorCaptureRef.current = false
      return
    }
    const firstVisibleRow = virtualRows.find(
      (virtualRow) => virtualRow.end > localScrollOffset
    )
    if (firstVisibleRow) {
      visibleAnchorIndexRef.current =
        globalVirtualRowIndex(firstVisibleRow.index) * columnCount
    }
  }, [columnCount, globalVirtualRowIndex, localScrollOffset, virtualRows])

  useEffect(() => {
    const first = virtualRows.at(0)
    const last = virtualRows.at(-1)
    if (!first || !last || switchingView || loading || loadingMore) return
    const firstGlobalIndex = globalVirtualRowIndex(first.index)
    const lastGlobalIndex = globalVirtualRowIndex(last.index)
    const request = requestForPrefetchedRowWindow(
      rowWindow,
      firstGlobalIndex * columnCount,
      Math.min(total, (lastGlobalIndex + 1) * columnCount),
      GALLERY_PAGE_SIZE,
      GALLERY_PREFETCH_ROWS
    )
    if (
      !request ||
      (failedRequest?.offset === request.offset &&
        failedRequest.mode === request.mode)
    ) {
      return
    }
    const cursor =
      request.mode === "append" &&
      request.offset === rowWindow.startOffset + rowWindow.rows.length
        ? rowWindow.nextCursor
        : undefined
    void requestPage(request.offset, request.mode, rowWindow.total, cursor)
  }, [
    columnCount,
    failedRequest,
    globalVirtualRowIndex,
    loading,
    loadingMore,
    requestPage,
    rowWindow,
    switchingView,
    total,
    virtualRows,
  ])

  const focusedRow =
    searchResultIndex !== null
      ? rowFromWindow(rowWindow, searchResultIndex)
      : undefined
  const focusedRowId = recordFocus
    ? String(recordFocus.row._id)
    : focusedRow === undefined
      ? null
      : String(focusedRow._id)
  const revealIndex = switchingView
    ? null
    : recordFocus
      ? (recordFocus.index ?? null)
      : (requestedRows?.[0]?.index ?? searchResultIndex)

  useEffect(() => {
    if (revealIndex === null || revealIndex < 0) return
    if (revealIndex >= total) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      scrollToVirtualRowIndex(Math.floor(revealIndex / columnCount), {
        align: "auto",
      })
    })
    return () => {
      active = false
    }
  }, [
    columnCount,
    recordFocus || requestedRows ? undefined : loading,
    recordFocus || requestedRows ? undefined : loadingMore,
    revealIndex,
    recordFocus?.token,
    requestedRows,
    scrollToVirtualRowIndex,
    total,
  ])

  const editRecord = async (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => {
    if (disabled) throw new Error("Record editing is temporarily unavailable")
    if (!onCellEdit) throw new Error("Record editing is unavailable")
    const result = await onCellEdit(row, field, value)
    setRowWindow((current) => ({
      ...current,
      rows: current.rows.map((candidate) =>
        String(candidate._id) === String(result.row._id)
          ? result.row
          : candidate
      ),
    }))
    replaceInspectorRow(result.row)
    return result
  }

  const deleteRecord = async (row: EidosFileRow) => {
    const target = deleteTarget
    if (
      !target ||
      target.scope !== actionScopeRef.current ||
      disabled ||
      loading ||
      loadedGeneration !== generationRef.current ||
      !mountedRef.current
    )
      throw new Error("Record deletion is temporarily unavailable")
    if (target.rowIds.length > 1) {
      if (!onDeleteRowIds)
        throw new Error("Selected record deletion is unavailable")
      const result = await onDeleteRowIds(target.rowIds)
      if (!result || result.deletedCount !== target.rowIds.length)
        throw new Error(
          "The deletion result did not match the selected records. Refresh before retrying."
        )
    } else {
      if (!onDeleteRow) throw new Error("Record deletion is unavailable")
      await onDeleteRow(row)
    }
    if (target.scope !== actionScopeRef.current || !mountedRef.current) return
    selectionRef.current.remove(target.rowIds)
    const rowIds = new Set(target.rowIds)
    setRowWindow((current) => ({
      ...current,
      rows: current.rows.filter(
        (candidate) => !rowIds.has(String(candidate._id))
      ),
      total: Math.max(0, current.total - rowIds.size),
    }))
    const nextTotal = Math.max(0, total - rowIds.size)
    onRowCountChange?.(nextTotal)
    if (inspectedRow && rowIds.has(String(inspectedRow._id)))
      closeInspectorRow()
  }

  return (
    <KanbanProvider
      className="eidos-file-detail-layout relative flex h-full min-h-0 w-full gap-0 overflow-hidden"
      onDragStart={({ active }) => {
        // Freeze both the group and its source positions before autoscroll
        // can unmount the dragged card or evict its page.
        const id = String(active.id)
        const selected = selection.selectedIds
        const ids = selected.has(id) ? [...selected] : [id]
        const sourceIndex = Number(active.data.current?.index)
        const position = (key: string) =>
          selectedPositions.current.get(key) ?? sourceIndex
        ids.sort((a, b) => position(a) - position(b))
        reorderRef.current = {
          ids,
          indices: ids.map(position),
          selection: selected,
          scope: actionScope,
        }
      }}
      onDragCancel={() => {
        reorderRef.current = null
      }}
      onDragEnd={async ({ active, over }) => {
        const drag = reorderRef.current
        reorderRef.current = null
        const target = over?.data.current
        if (
          !drag ||
          drag.scope !== actionScope ||
          drag.selection !== selection.selectedIds ||
          !order ||
          target?.parent !== "gallery" ||
          !target.cardEdge ||
          landingIndex.current !== null
        )
          return
        const index = rowWindow.rows.findIndex(
          (row) => String(row._id) === target.rowId
        )
        if (index < 0) return
        const id = String(active.id)
        const { ids, indices } = drag
        if (ids.includes(target.rowId)) return
        const anchorIndex = rowWindow.startOffset + index
        const landing =
          anchorIndex +
          (target.cardEdge === "after" ? 1 : 0) -
          indices.filter((sourceIndex) => sourceIndex < anchorIndex).length
        landingIndex.current = landing
        if (!drag.selection.has(id)) selection.selectOnly(id)
        scrollContainerRef.current?.focus({ preventScroll: true })
        const changed = await order.place(ids, {
          position: target.cardEdge,
          anchorRowId: target.rowId,
        })
        if (!changed) landingIndex.current = null
        else
          ids.forEach((key, i) =>
            selectedPositions.current.set(key, landing + i)
          )
      }}
    >
      {!switchingView &&
      preview &&
      cardLayout.coverOnly &&
      cardLayout.coverField ? (
        <EidosFileGalleryPreview
          initial={preview}
          rowWindow={rowWindow}
          coverColumn={cardLayout.coverField.tableColumnName}
          loadPage={loadPage}
          onClose={() => setPreview(null)}
          onError={onError}
        />
      ) : null}
      {mobile && (
        <button
          className="mobile-gallery-size"
          type="button"
          aria-pressed={largeCards}
          onClick={() => {
            // A touch scroll may finish before the virtualizer sees its last frame.
            // Keep the first card at the top, otherwise retain the visible row.
            if ((scrollContainerRef.current?.scrollTop ?? 0) < 1) {
              visibleAnchorIndexRef.current = 0
            }
            setExpandedGallery(!largeCards)
          }}
        >
          {largeCards ? <LayoutGrid size={16} /> : <Expand size={15} />}
          {largeCards
            ? compactColumns === 2
              ? t("Two columns")
              : t("Compact")
            : t("Large images")}
        </button>
      )}
      <div
        key={scrollSurface}
        ref={scrollContainerRef}
        data-eidos-file-gallery-scroll
        data-mobile-gallery={mobile || undefined}
        data-eidos-file-column-count={columnCount}
        data-eidos-file-window-size={rows.length}
        data-eidos-file-window-start={rowWindow.startOffset}
        data-eidos-file-selection-count={selection.selectedIds.size}
        data-eidos-file-view-focus
        tabIndex={-1}
        aria-label={t("{view} records", { view: displayedView.name })}
        aria-busy={loading || loadingMore || (switchingView && !failedRequest)}
        className="relative min-w-0 flex-1 overflow-y-auto p-4 outline-hidden [scrollbar-gutter:stable]"
        style={selection.marquee ? { userSelect: "none" } : undefined}
      >
        {loading &&
        rows.length === 0 &&
        (!switchingView || loadedGeneration < 0) ? (
          <div
            className="flex h-40 items-center justify-center gap-2 text-xs text-muted-foreground"
            role="status"
          >
            <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" />
            {t("Loading gallery…")}
          </div>
        ) : failedRequest !== null && rows.length === 0 ? (
          <div
            className="flex h-40 flex-col items-center justify-center gap-2 text-xs text-muted-foreground"
            role="alert"
          >
            <span>{t("Could not load gallery records.")}</span>
            <span className="max-w-md break-words text-center text-destructive">
              {failedRequest.message}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() =>
                void requestPage(
                  failedRequest.offset,
                  failedRequest.mode,
                  failedRequest.totalHint,
                  failedRequest.cursor
                )
              }
            >
              {t("Retry")}
            </Button>
          </div>
        ) : total === 0 ? (
          <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
            {t("No records in this view.")}
          </div>
        ) : (
          <div
            ref={attachCardList}
            className="relative"
            role="list"
            aria-label={t("{view} records", { view: displayedView.name })}
            data-eidos-file-logical-size={logicalVirtualSize}
            data-eidos-file-physical-size={physicalVirtualSize}
            data-eidos-file-end-padding={GALLERY_END_PADDING}
            data-eidos-file-measurement-count={measurementCount}
            style={{
              height: physicalVirtualSize,
            }}
          >
            <GalleryOrderSelection.Provider value={selection.selectedIds}>
              {virtualRows.map((virtualRow) => {
                const globalRowIndex = globalVirtualRowIndex(virtualRow.index)
                return (
                  <EidosFileGalleryVirtualRow
                    key={virtualRow.key}
                    rowWindow={rowWindow}
                    globalRowIndex={globalRowIndex}
                    virtualIndex={virtualRow.index}
                    offset={virtualRowOffset(virtualRow)}
                    columnCount={columnCount}
                    cardWidth={renderedCardWidth}
                    onPreviewFile={previewFile}
                    total={total}
                    fields={table.fields}
                    view={displayedView}
                    layout={cardLayout}
                    focusedRowId={focusedRowId}
                    selectedRowIds={selection.selectedIds}
                    canDelete={
                      !disabled &&
                      !switchingView &&
                      !loading &&
                      loadedGeneration === generationRef.current &&
                      onDeleteRow !== undefined
                    }
                    getActionRowIds={getActionRowIds}
                    actionScope={actionScope}
                    onDeleteRowIds={
                      !disabled &&
                      !switchingView &&
                      !loading &&
                      loadedGeneration === generationRef.current &&
                      onDeleteRowIds
                        ? requestDeleteSelection
                        : undefined
                    }
                    measureElement={rowVirtualizer.measureElement}
                    onOpen={openInspectorRow}
                    onDelete={requestDelete}
                  />
                )
              })}
            </GalleryOrderSelection.Provider>
          </div>
        )}
        {selection.marquee ? (
          <div
            data-eidos-file-gallery-marquee
            aria-hidden="true"
            className="pointer-events-none absolute z-20 border border-ring bg-ring/15"
            style={{
              left: selection.marquee.left,
              top: selection.marquee.top,
              width: selection.marquee.right - selection.marquee.left,
              height: selection.marquee.bottom - selection.marquee.top,
            }}
          />
        ) : null}
        {selection.selectedIds.size > 0 ? (
          <div className="pointer-events-none sticky bottom-3 z-20 flex h-0 items-end justify-center">
            <div className="pointer-events-auto flex min-h-8 max-w-full items-center gap-2 rounded-md border bg-background px-2 text-xs shadow-sm">
              <span
                className="min-w-0 py-1"
                role="status"
                aria-live={selection.marquee ? "off" : "polite"}
              >
                {t("Selected · {count}", {
                  count: selection.selectedIds.size,
                })}
                {deleteLimitExceeded ? (
                  <span className="block text-muted-foreground">
                    {t("Select {count} or fewer records to delete", {
                      count: GALLERY_BATCH_DELETE_LIMIT,
                    })}
                  </span>
                ) : null}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 shrink-0 px-2 text-xs text-foreground"
                onClick={() => {
                  selection.clear()
                  scrollContainerRef.current?.focus({ preventScroll: true })
                }}
              >
                {t("Clear")}
              </Button>
            </div>
          </div>
        ) : null}
        {loadingMore ? (
          <div
            data-eidos-file-gallery-progress
            className="pointer-events-none sticky inset-x-0 bottom-2 z-10 flex h-0 items-center justify-center text-[11px] text-muted-foreground"
            role="status"
          >
            <span className="flex h-7 items-center gap-1.5 rounded-full border bg-background/95 px-3 shadow-sm backdrop-blur-sm">
              <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
              {t("Loading more records…")}
            </span>
          </div>
        ) : failedRequest !== null && rows.length > 0 ? (
          <div
            data-eidos-file-gallery-progress
            className="sticky inset-x-0 bottom-2 z-10 flex h-0 items-center justify-center text-[11px] text-muted-foreground"
            role="alert"
          >
            <span className="flex h-8 max-w-[calc(100%_-_1rem)] items-center gap-2 rounded-full border bg-background/95 pl-3 pr-1 shadow-sm backdrop-blur-sm">
              <span className="min-w-0 truncate" title={failedRequest.message}>
                {failedRequest.mode !== "replace"
                  ? t("Could not load more records.")
                  : t("Could not refresh records.")}{" "}
                {failedRequest.message}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 rounded-full px-2 text-[11px]"
                onClick={() =>
                  void requestPage(
                    failedRequest.offset,
                    failedRequest.mode,
                    failedRequest.totalHint,
                    failedRequest.cursor
                  )
                }
              >
                {t("Retry")}
              </Button>
            </span>
          </div>
        ) : null}
      </div>
      {sidePanel ??
        (!switchingView && inspectedRow ? (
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
            onOpenInTab={onOpenRecordInTab}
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
      {onDeleteRow || onDeleteRowIds ? (
        <EidosFileRecordDeleteDialog
          undoableDelete={undoableDelete}
          key={deleteTarget?.requestId ?? "closed"}
          row={deleteTarget?.row ?? null}
          count={deleteTarget?.rowIds.length ?? 1}
          fields={table.fields}
          disabled={
            disabled ||
            loading ||
            loadedGeneration !== generationRef.current ||
            (!!deleteTarget &&
              (deleteTarget.scope !== actionScope ||
                (deleteTarget.rowIds.length > 1
                  ? !onDeleteRowIds
                  : !onDeleteRow)))
          }
          onOpenChange={(open) => {
            if (!open)
              setDeleteTarget((current) =>
                current === deleteTarget ? null : current
              )
          }}
          onDelete={deleteRecord}
          onError={onError}
        />
      ) : null}
    </KanbanProvider>
  )
})
