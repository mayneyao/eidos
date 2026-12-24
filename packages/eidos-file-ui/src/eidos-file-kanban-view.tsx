import type { EidosFileRecordFocus } from "./eidos-file-record-focus"
import {
  MobileDraftContext,
  useMobileDraftDefaults,
} from "./mobile-draft-context"
import {
  memo,
  createContext,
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
  EidosFileRowGroupCount,
  EidosFileRowMutationResult,
  EidosFileRowPage,
  EidosFileRowsDeleteResult,
  EidosFileRelationValue,
  EidosFileSort,
  EidosFileSqlPrimitive,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  EidosFileViewRowPlacement,
  FileEntry,
} from "@eidos.space/eidos-file"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ChevronLeft, ChevronRight, LoaderCircle, Plus } from "lucide-react"

import { useEidosFileUI } from "./context"
import {
  CardOrderContext,
  EmptyGroupDrop,
  useCardOrderKey,
} from "./card-row-order"
import { useEidosFileGallerySelection } from "./use-eidos-file-gallery-selection"
import type { GalleryRect } from "./eidos-file-gallery-selection"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import { cn } from "./lib/cn"
import { Button, Input } from "./ui/primitives"
import {
  KanbanBoard,
  KanbanCard,
  KanbanHeader,
  KanbanProvider,
  type DragEndEvent,
} from "./ui/kanban"

import { eidosFileErrorMessage } from "./eidos-file-error-message"
import {
  eidosFileContentField,
  eidosFileFieldKey,
} from "./eidos-file-field-visibility"
import {
  eidosFileOptionColor,
  eidosFileSelectOptions,
  type EidosFileSelectOption,
} from "./eidos-file-field-properties"
import { EidosFileRecordCard } from "./eidos-file-record-card"
import {
  createEidosFileRecordCardLayout,
  type EidosFileRecordCardLayout,
} from "./eidos-file-record-card-layout"
import { EidosFileRecordDeleteDialog } from "./eidos-file-record-delete-dialog"
import { eidosFileRecordTitle } from "./eidos-file-record-format"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"
import { eidosFileRecordNeighbors } from "./eidos-file-record-navigation"
import {
  mergeRowWindowPage,
  requestForPrefetchedRowWindow,
  rowFromWindow,
  type EidosFileRowWindowRequest,
} from "./eidos-file-row-window"
import {
  resetEidosFileVirtualizerMeasurements,
  useEidosFileBoundedVirtualizer,
} from "./eidos-file-virtual-scroll"
import { orderedEidosFileFields } from "./eidos-file-view-layout"
import { useEidosFileRecordInspectorRow } from "./use-eidos-file-record-inspector-row"

const KANBAN_PAGE_SIZE = 50
const KANBAN_MAX_WINDOW_ROWS = 150
const KANBAN_COLUMN_GAP = 12
const KANBAN_COLUMN_CACHE_MARGIN = 2
const KANBAN_PREFETCH_ROWS = Math.floor(KANBAN_PAGE_SIZE / 2)
const EMPTY_GROUP_VALUE = "__eidos_empty_group__"

interface EidosFileKanbanLoadFailure extends EidosFileRowWindowRequest {
  message: string
}

export interface EidosFileKanbanGroup {
  key: string
  value: string | null
  name: string
  color: string
  rows: EidosFileRow[]
  startOffset: number
  total: number
  loaded: boolean
  hasLoadedOnce: boolean
  refreshAfterCounts: boolean
  loadFailure: EidosFileKanbanLoadFailure | null
  loading: boolean
  loadingMore: boolean
  needsReload: boolean
  nextCursor?: string
}

interface EidosFileKanbanMoveOption {
  color?: string
  id: string
  label: string
}

function groupKey(value: string | null): string {
  return `eidos-file-kanban:${value ?? EMPTY_GROUP_VALUE}`
}

// The authoritative page order is the view's sort, falling back to _id
// ascending. Only inject an optimistically moved card where that order
// provably places it inside the loaded window; anything else would flash the
// card at the wrong position and jump once the authoritative reload lands.
// The _id comparison mirrors SQLite BINARY collation for the id alphabet.
function optimisticMoveInsertIndex(
  sorts: EidosFileSort[],
  retainedRows: EidosFileRow[],
  retainedTotal: number,
  rowId: string
): number | null {
  if (sorts.length > 0) return null
  if (retainedRows.length === 0) return retainedTotal === 0 ? 0 : null
  let index = 0
  while (
    index < retainedRows.length &&
    String(retainedRows[index]._id) < rowId
  ) {
    index += 1
  }
  if (index === retainedRows.length && retainedRows.length < retainedTotal) {
    return null
  }
  return index
}

function kanbanMutationErrorMessage(error: unknown, fallback: string): string {
  return eidosFileErrorMessage(error, fallback)
}

export function eidosFileKanbanGroupSpecs(
  options: EidosFileSelectOption[],
  emptyGroupName = "No status"
): EidosFileKanbanGroup[] {
  return [
    ...options.map((option) => ({
      key: groupKey(option.value),
      value: option.value,
      name: option.value,
      color: option.color,
      rows: [],
      startOffset: 0,
      total: 0,
      loaded: false,
      hasLoadedOnce: false,
      refreshAfterCounts: false,
      loadFailure: null,
      loading: false,
      loadingMore: false,
      needsReload: false,
    })),
    {
      key: groupKey(null),
      value: null,
      name: emptyGroupName,
      color: "gray",
      rows: [],
      startOffset: 0,
      total: 0,
      loaded: false,
      hasLoadedOnce: false,
      refreshAfterCounts: false,
      loadFailure: null,
      loading: false,
      loadingMore: false,
      needsReload: false,
    },
  ]
}

function groupSpec(
  value: string | null,
  emptyGroupName: string
): EidosFileKanbanGroup {
  return {
    key: groupKey(value),
    value,
    name: value ?? emptyGroupName,
    color: "gray",
    rows: [],
    startOffset: 0,
    total: 0,
    loaded: false,
    hasLoadedOnce: false,
    refreshAfterCounts: false,
    loadFailure: null,
    loading: false,
    loadingMore: false,
    needsReload: false,
  }
}

export function eidosFileKanbanGroupsWithCounts(
  specs: EidosFileKanbanGroup[],
  counts: EidosFileRowGroupCount[],
  emptyGroupName: string
) {
  const knownKeys = new Set(specs.map((spec) => spec.key))
  const countedGroups = counts
    .filter((group) => group.total > 0)
    .map((group) => {
      const value = group.value === null ? null : String(group.value)
      return { key: groupKey(value), value, total: group.total }
    })
  const unknownSpecs = countedGroups
    .filter((group) => !knownKeys.has(group.key))
    .map((group) => groupSpec(group.value, emptyGroupName))
  return {
    groups: [...specs.slice(0, -1), ...unknownSpecs, ...specs.slice(-1)],
    totals: new Map(countedGroups.map((group) => [group.key, group.total])),
  }
}

function reconcileKanbanGroupSpec(
  existing: EidosFileKanbanGroup | undefined,
  spec: EidosFileKanbanGroup
): EidosFileKanbanGroup {
  if (!existing) return spec
  if (
    existing.value === spec.value &&
    existing.name === spec.name &&
    existing.color === spec.color
  ) {
    return existing
  }
  return {
    ...existing,
    value: spec.value,
    name: spec.name,
    color: spec.color,
  }
}

function reconcileEmptyKanbanGroup(
  existing: EidosFileKanbanGroup | undefined,
  spec: EidosFileKanbanGroup
): EidosFileKanbanGroup {
  const group = reconcileKanbanGroupSpec(existing, spec)
  if (
    group.rows.length === 0 &&
    group.startOffset === 0 &&
    group.total === 0 &&
    group.nextCursor === undefined &&
    group.loaded &&
    group.hasLoadedOnce &&
    group.loadFailure === null &&
    !group.loading &&
    !group.loadingMore &&
    !group.needsReload
  ) {
    return group
  }
  return {
    ...group,
    rows: [],
    startOffset: 0,
    total: 0,
    nextCursor: undefined,
    loaded: true,
    hasLoadedOnce: true,
    refreshAfterCounts: false,
    loadFailure: null,
    loading: false,
    loadingMore: false,
    needsReload: false,
  }
}

function cardWidth(view: EidosFileViewInfo): number {
  if (view.properties?.cardSize === "small") return 248
  if (view.properties?.cardSize === "large") return 336
  return 288
}

function estimatedKanbanCardHeight(layout: EidosFileRecordCardLayout): number {
  const visibleFieldCount = Math.min(layout.fields.length, layout.fieldLimit)
  return 64 + (layout.coverField ? 112 : 0) + visibleFieldCount * 32
}

function replaceLoadedRow(
  groups: EidosFileKanbanGroup[],
  rowId: string,
  nextRow: EidosFileRow
): EidosFileKanbanGroup[] {
  let changed = false
  const nextGroups = groups.map((group) => {
    const rowIndex = group.rows.findIndex(
      (candidate) => String(candidate._id) === rowId
    )
    if (rowIndex < 0) return group
    const rows = [...group.rows]
    rows[rowIndex] = nextRow
    changed = true
    return { ...group, rows }
  })
  return changed ? nextGroups : groups
}

function optimisticBatchMove(
  groups: EidosFileKanbanGroup[],
  ids: string[],
  targetKey: string,
  targetValue: string | null,
  groupColumnName: string,
  sorts: EidosFileSort[],
  placement?: EidosFileViewRowPlacement
): EidosFileKanbanGroup[] | null {
  const target = groups.find((group) => group.key === targetKey)
  if (!target) return null

  const entries = ids.flatMap((id) => {
    const source = groups.find((group) =>
      group.rows.some((row) => String(row._id) === id)
    )
    const row = source?.rows.find((candidate) => String(candidate._id) === id)
    return source && row ? [{ id, source, row }] : []
  })
  const movedEntries = entries.filter((entry) => entry.source.key !== targetKey)
  if (entries.length === 0 || (!placement && movedEntries.length === 0)) {
    return null
  }

  const movedIds = new Set(entries.map((entry) => entry.id))
  const movedCountBySource = new Map<string, number>()
  for (const entry of movedEntries) {
    movedCountBySource.set(
      entry.source.key,
      (movedCountBySource.get(entry.source.key) ?? 0) + 1
    )
  }

  let targetRows = target.rows
  if (placement) {
    const optimisticRows = entries.map((entry) => ({
      ...entry.row,
      [groupColumnName]: targetValue,
    }))
    const retained = target.rows.filter((row) => !movedIds.has(String(row._id)))
    let index = -1
    if (placement.position === "start") {
      if (target.startOffset === 0) index = 0
    } else if (placement.position === "end") {
      if (target.startOffset + target.rows.length === target.total)
        index = retained.length
    } else {
      const anchor = retained.findIndex(
        (row) => String(row._id) === placement.anchorRowId
      )
      if (anchor >= 0) index = anchor + (placement.position === "after" ? 1 : 0)
    }
    if (index >= 0) {
      retained.splice(index, 0, ...optimisticRows)
      targetRows = retained.slice(0, KANBAN_MAX_WINDOW_ROWS)
    }
  } else if (target.startOffset === 0 && !sorts.length) {
    const rows = [...target.rows]
    let total = target.total
    for (const { row } of movedEntries) {
      const index = optimisticMoveInsertIndex(
        sorts,
        rows,
        total,
        String(row._id)
      )
      if (index !== null)
        rows.splice(index, 0, { ...row, [groupColumnName]: targetValue })
      total += 1
    }
    targetRows = rows.slice(0, KANBAN_MAX_WINDOW_ROWS)
  }

  return groups.map((group) => {
    const movedFromGroup = movedCountBySource.get(group.key) ?? 0
    if (group.key === targetKey) {
      return {
        ...group,
        rows: targetRows,
        nextCursor: undefined,
        total: group.total + movedEntries.length,
        loaded: true,
        hasLoadedOnce: true,
        refreshAfterCounts: false,
        loadFailure: null,
        loading: false,
        loadingMore: false,
        needsReload: true,
      }
    }
    if (movedFromGroup === 0) return group
    return {
      ...group,
      rows: group.rows.filter(
        (candidate) => !movedIds.has(String(candidate._id))
      ),
      nextCursor: undefined,
      total: Math.max(0, group.total - movedFromGroup),
      loaded: true,
      hasLoadedOnce: true,
      refreshAfterCounts: false,
    }
  })
}

const SelectedCards = createContext<ReadonlySet<string>>(new Set())
const KanbanRecordActionsContext = createContext<{
  getActionRowIds(row: EidosFileRow): readonly string[]
  onDeleteRowIds?: (row: EidosFileRow, rowIds: readonly string[]) => void
  actionScope: object
} | null>(null)

const EidosFileKanbanCardItem = memo(function EidosFileKanbanCardItem({
  row,
  index,
  groupKey,
  disabled,
  moveBusy,
  table,
  view,
  cardLayout,
  focused,
  onOpen,
  onDelete,
  moveOptions,
  onMove,
}: {
  row: EidosFileRow
  index: number
  groupKey: string
  disabled: boolean
  moveBusy?: boolean
  table: EidosFileTableSnapshot
  view: EidosFileViewInfo
  cardLayout: EidosFileRecordCardLayout
  focused: boolean
  onOpen: (row: EidosFileRow) => void
  onDelete?: (row: EidosFileRow) => void
  moveOptions: Array<{
    id: string
    label: string
    disabled?: boolean
  }>
  onMove: (row: EidosFileRow, targetGroupKey: string) => void
}) {
  const selection = useContext(SelectedCards)
  const selected = selection.has(String(row._id))
  const recordActions = useContext(KanbanRecordActionsContext)
  const { translate: t } = useEidosFileUI()
  const onOrderKeyDown = useCardOrderKey(row, disabled ? undefined : index)
  return (
    <KanbanCard
      onOrderKeyDown={onOrderKeyDown}
      selectedIds={selected ? selection : undefined}
      id={String(row._id)}
      name={
        selected && selection.size > 1
          ? t("{count} records", { count: selection.size })
          : eidosFileRecordTitle(row, table.fields)
      }
      index={index}
      parent={groupKey}
      disabled={disabled}
      className={cn(
        "overflow-visible rounded-md border-0 bg-transparent shadow-none",
        // A move-in-flight lock disables dragging without dimming the column;
        // the dim would read as a flash every time a card is saved.
        moveBusy && "opacity-100"
      )}
    >
      <EidosFileRecordCard
        row={row}
        fields={table.fields}
        view={view}
        layout={cardLayout}
        compact
        cardWidth={cardWidth(view) - 20}
        selected={selected}
        focused={focused}
        onOpen={onOpen}
        onDelete={disabled ? undefined : onDelete}
        getActionRowIds={recordActions?.getActionRowIds}
        onDeleteRowIds={disabled ? undefined : recordActions?.onDeleteRowIds}
        actionScope={recordActions?.actionScope}
        moveOptions={moveOptions}
        disabledMoveOptionId={groupKey}
        moveDisabled={disabled}
        onMove={onMove}
      />
    </KanbanCard>
  )
})

interface EidosFileKanbanVirtualCardProps {
  group: EidosFileKanbanGroup
  globalCardIndex: number
  virtualIndex: number
  offset: number
  disabled: boolean
  moveBusy?: boolean
  table: EidosFileTableSnapshot
  view: EidosFileViewInfo
  cardLayout: EidosFileRecordCardLayout
  focusedRowId?: string
  onOpen: (row: EidosFileRow) => void
  onDelete?: (row: EidosFileRow) => void
  moveOptions: EidosFileKanbanMoveOption[]
  onMove: (row: EidosFileRow, targetGroupKey: string) => void
  onRetry: (group: EidosFileKanbanGroup) => void
  measureElement: (node: HTMLDivElement | null | undefined) => void
}

function kanbanGroupRow(
  group: EidosFileKanbanGroup,
  globalCardIndex: number
): EidosFileRow | undefined {
  const localIndex = globalCardIndex - group.startOffset
  return localIndex >= 0 ? group.rows[localIndex] : undefined
}

function kanbanVirtualCardPropsEqual(
  previous: EidosFileKanbanVirtualCardProps,
  next: EidosFileKanbanVirtualCardProps
): boolean {
  if (
    previous.globalCardIndex !== next.globalCardIndex ||
    previous.virtualIndex !== next.virtualIndex ||
    previous.offset !== next.offset ||
    previous.disabled !== next.disabled ||
    previous.moveBusy !== next.moveBusy ||
    previous.group.key !== next.group.key ||
    previous.group.total !== next.group.total ||
    previous.table !== next.table ||
    previous.view !== next.view ||
    previous.cardLayout !== next.cardLayout ||
    previous.onOpen !== next.onOpen ||
    previous.onDelete !== next.onDelete ||
    previous.moveOptions !== next.moveOptions ||
    previous.onMove !== next.onMove ||
    previous.onRetry !== next.onRetry ||
    previous.measureElement !== next.measureElement
  ) {
    return false
  }

  const previousRow = kanbanGroupRow(previous.group, previous.globalCardIndex)
  const nextRow = kanbanGroupRow(next.group, next.globalCardIndex)
  if (previousRow !== nextRow) return false
  if (!nextRow) return previous.group === next.group
  const rowId = String(nextRow._id)
  return (previous.focusedRowId === rowId) === (next.focusedRowId === rowId)
}

const EidosFileKanbanVirtualCard = memo(function EidosFileKanbanVirtualCard({
  group,
  globalCardIndex,
  virtualIndex,
  offset,
  disabled,
  moveBusy,
  table,
  view,
  cardLayout,
  focusedRowId,
  onOpen,
  onDelete,
  moveOptions,
  onMove,
  onRetry,
  measureElement,
}: EidosFileKanbanVirtualCardProps) {
  const { translate: t } = useEidosFileUI()
  const row = rowFromWindow(
    {
      rows: group.rows,
      startOffset: group.startOffset,
      total: group.total,
    },
    globalCardIndex
  )
  return (
    <div
      ref={measureElement}
      className="absolute left-0 top-0 w-full [contain:layout_style]"
      data-index={globalCardIndex}
      data-eidos-file-virtual-index={virtualIndex}
      role={row ? "listitem" : "presentation"}
      aria-posinset={row ? globalCardIndex + 1 : undefined}
      aria-setsize={row ? group.total : undefined}
      style={{ transform: `translate3d(0, ${offset}px, 0)` }}
    >
      {row ? (
        <EidosFileKanbanCardItem
          row={row}
          index={globalCardIndex}
          groupKey={group.key}
          disabled={disabled}
          moveBusy={moveBusy}
          table={table}
          view={view}
          cardLayout={cardLayout}
          focused={focusedRowId === String(row._id)}
          onOpen={onOpen}
          onDelete={onDelete}
          moveOptions={moveOptions}
          onMove={onMove}
        />
      ) : (
        <div
          data-eidos-file-kanban-placeholder
          className="flex h-9 items-center justify-center text-muted-foreground"
          role={group.loadFailure !== null ? "alert" : "status"}
          aria-label={
            group.loadFailure !== null
              ? t("Could not load more {group} records", {
                  group: group.name,
                })
              : t("Loading more {group} records", { group: group.name })
          }
        >
          {group.loadFailure !== null ? (
            <div className="flex w-full min-w-0 items-center justify-center gap-1 px-1">
              <span
                className="min-w-0 truncate text-[11px] text-destructive"
                title={group.loadFailure.message}
              >
                {group.loadFailure.message}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 shrink-0 px-2 text-[11px]"
                onClick={() => onRetry(group)}
              >
                {t("Retry")}
                <span className="sr-only"> {t("loading records")}</span>
              </Button>
            </div>
          ) : group.loadingMore ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
          ) : null}
        </div>
      )}
    </div>
  )
}, kanbanVirtualCardPropsEqual)

const EidosFileKanbanCreateRecord = memo(function EidosFileKanbanCreateRecord({
  group,
  groupField,
  disabled,
  visible,
  onCreate,
}: {
  group: EidosFileKanbanGroup
  groupField?: EidosFileFieldInfo
  disabled: boolean
  visible: boolean
  onCreate: (group: EidosFileKanbanGroup, title: string) => Promise<void>
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const draftHost = useContext(MobileDraftContext)
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState("")
  const [creating, setCreating] = useState(false)
  const creatingRef = useRef(false)
  const [createError, setCreateError] = useState<string | null>(null)
  useEidosFilePendingEdit(adding || creating || createError !== null)

  const create = async () => {
    const next = title.trim()
    if (disabled || !next || creatingRef.current) return
    creatingRef.current = true
    setCreating(true)
    setCreateError(null)
    try {
      await onCreate(group, next)
      setTitle("")
      setAdding(false)
    } catch (error) {
      setCreateError(
        kanbanMutationErrorMessage(error, t("Unable to create record"))
      )
    } finally {
      creatingRef.current = false
      setCreating(false)
    }
  }

  if (!visible) return null
  return adding ? (
    <div className="grid gap-1.5 rounded-md border bg-background p-2 shadow-sm">
      <Input
        autoFocus
        value={title}
        className="h-7 text-xs"
        placeholder={t("Record title")}
        aria-label={t("Record title in {group}", { group: group.name })}
        disabled={creating}
        onChange={(event) => {
          setTitle(event.target.value)
          if (createError) setCreateError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") void create()
          if (event.key === "Escape" && !creatingRef.current) {
            setAdding(false)
            setTitle("")
            setCreateError(null)
          }
        }}
      />
      {createError ? (
        <p
          className="break-words text-[11px] leading-4 text-destructive"
          role="alert"
        >
          {createError}
        </p>
      ) : null}
      <div className="flex justify-end gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-[11px]"
          disabled={creating}
          onClick={() => {
            setAdding(false)
            setTitle("")
            setCreateError(null)
          }}
        >
          {t("Cancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-6 px-2 text-[11px]"
          disabled={disabled || creating || !title.trim()}
          onClick={() => void create()}
        >
          {t("Add")}
        </Button>
      </div>
    </div>
  ) : (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 justify-start gap-1.5 text-[11px] text-muted-foreground"
      disabled={disabled || !group.loaded}
      onClick={() => {
        if (interactionMode === "mobile" && draftHost && groupField) {
          draftHost.open({ [groupField.tableColumnName]: group.value })
          return
        }
        setCreateError(null)
        setAdding(true)
      }}
    >
      <Plus className="h-3.5 w-3.5" />
      {interactionMode === "mobile"
        ? t("Add to “{group}”", { group: group.name })
        : t("Add record")}
    </Button>
  )
})

const EidosFileKanbanColumn = memo(function EidosFileKanbanColumn({
  group,
  table,
  view,
  cardLayout,
  disabled,
  moveBusy,
  width,
  color,
  onOpen,
  onRequestRange,
  onRetry,
  onCreate,
  onDelete,
  moveOptions,
  onMove,
  focusedRowId,
  focusedRowIndex,
  focusedRowToken,
  collapsed,
  onCollapsedChange,
}: {
  group: EidosFileKanbanGroup
  table: EidosFileTableSnapshot
  view: EidosFileViewInfo
  cardLayout: EidosFileRecordCardLayout
  disabled: boolean
  moveBusy?: boolean
  width: number
  color: string
  onOpen: (row: EidosFileRow) => void
  onRequestRange: (
    group: EidosFileKanbanGroup,
    visibleStart: number,
    visibleEnd: number
  ) => void
  onRetry: (group: EidosFileKanbanGroup) => void
  onCreate: (group: EidosFileKanbanGroup, title: string) => Promise<void>
  onDelete?: (row: EidosFileRow) => void
  moveOptions: EidosFileKanbanMoveOption[]
  onMove: (rowId: string, targetGroupKey: string) => void
  focusedRowId?: string
  focusedRowIndex?: number
  focusedRowToken?: number
  collapsed: boolean
  onCollapsedChange: (groupKey: string, collapsed: boolean) => void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const scrollRef = useRef<HTMLDivElement>(null)
  const getVirtualCardKey = useCallback(
    (index: number) => `${group.key}:${index}`,
    [group.key]
  )
  const {
    virtualizer: cardVirtualizer,
    virtualItems,
    logicalSize: logicalVirtualSize,
    physicalSize: physicalVirtualSize,
    measurementCount,
    globalIndex: globalVirtualCardIndex,
    itemOffset: virtualCardOffset,
    scrollToIndex: scrollToVirtualCardIndex,
  } = useEidosFileBoundedVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: group.total,
    getScrollElement: () => scrollRef.current,
    estimatedItemSize: estimatedKanbanCardHeight(cardLayout),
    getItemKey: getVirtualCardKey,
    gap: interactionMode === "mobile" ? 9 : 8,
    initialRect: { width, height: 560 },
    overscan: 3,
    useAnimationFrameWithResizeObserver: true,
  })
  const moveCard = useCallback(
    (row: EidosFileRow, targetGroupKey: string) =>
      onMove(String(row._id), targetGroupKey),
    [onMove]
  )

  useEffect(() => {
    const first = virtualItems.at(0)
    const last = virtualItems.at(-1)
    if (!first || !last || !group.loaded) return
    onRequestRange(
      group,
      globalVirtualCardIndex(first.index),
      globalVirtualCardIndex(last.index) + 1
    )
  }, [globalVirtualCardIndex, group, onRequestRange, virtualItems])

  useEffect(() => {
    if (
      focusedRowIndex === undefined ||
      focusedRowIndex < 0 ||
      focusedRowIndex >= group.total
    ) {
      return
    }
    let active = true
    queueMicrotask(() => {
      if (active) {
        scrollToVirtualCardIndex(focusedRowIndex, { align: "auto" })
      }
    })
    return () => {
      active = false
    }
  }, [focusedRowIndex, focusedRowToken, group.total, scrollToVirtualCardIndex])

  const layoutSignature = `${table.fields.map((field) => field.id).join("")}${JSON.stringify(view.properties ?? null)}`

  useEffect(() => {
    // Snapshot updates replace table.fields/view.properties identities on every
    // edit, so this effect also runs after plain card updates. Resetting the
    // measurement cache without re-measuring the mounted cards would leave
    // every card at its estimated height and squeeze the gaps between them.
    resetEidosFileVirtualizerMeasurements(cardVirtualizer)
  }, [cardVirtualizer, layoutSignature])

  useLayoutEffect(() => {
    // Row insertions and removals shift every index behind them while the
    // virtualizer keys measurements by index. Re-measure the mounted cards
    // before paint so following cards do not bounce through stale heights.
    resetEidosFileVirtualizerMeasurements(cardVirtualizer)
  }, [cardVirtualizer, group.rows, group.key])

  return (
    <KanbanBoard
      id={group.key}
      role="region"
      aria-label={t("{group}, {count} records", {
        group: group.name,
        count: group.total,
      })}
      className={cn(
        "shrink-0 gap-2 rounded-md border-0 p-2",
        collapsed && "items-center"
      )}
      style={{
        width: collapsed ? 48 : width,
        backgroundColor: `${color}14`,
      }}
    >
      {(interactionMode !== "mobile" || collapsed) && (
        <KanbanHeader>
          <div
            className={cn(
              "flex min-h-7 items-center gap-2",
              collapsed && "flex-col"
            )}
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-foreground/10"
              style={{ backgroundColor: color }}
            />
            {collapsed ? (
              <button
                type="button"
                className="flex min-h-7 flex-1 items-center rounded-sm text-[11px] font-medium outline-hidden [writing-mode:vertical-rl] focus-visible:ring-1 focus-visible:ring-ring"
                aria-label={t("Expand {group}", { group: group.name })}
                onClick={() => onCollapsedChange(group.key, false)}
              >
                {group.name} · {group.total}
              </button>
            ) : (
              <>
                <span className="min-w-0 flex-1 truncate text-xs font-medium">
                  {group.name}
                </span>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {group.total}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  aria-label={t("Collapse {group}", { group: group.name })}
                  onClick={() => onCollapsedChange(group.key, true)}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          </div>
        </KanbanHeader>
      )}
      {collapsed ? (
        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
      ) : (
        <>
          <div
            ref={scrollRef}
            data-eidos-file-kanban-column-scroll={group.key}
            data-eidos-file-window-size={group.rows.length}
            data-eidos-file-window-start={group.startOffset}
            className="relative min-h-16 min-w-0 flex-1 overflow-y-auto pr-0.5"
          >
            {group.total === 0 && !disabled && (
              <EmptyGroupDrop parent={group.key} />
            )}
            {(group.loading || !group.loaded) &&
            group.rows.length === 0 &&
            !group.hasLoadedOnce ? (
              <div
                className="flex h-20 items-center justify-center"
                role="status"
                aria-label={t("Loading {group} records", {
                  group: group.name,
                })}
              >
                <LoaderCircle className="h-4 w-4 animate-spin text-muted-foreground motion-reduce:animate-none" />
              </div>
            ) : group.loadFailure?.mode === "replace" &&
              group.rows.length === 0 ? (
              <div
                className="flex h-20 flex-col items-center justify-center gap-1 text-[11px] text-destructive"
                role="alert"
              >
                <span>{t("Could not load records.")}</span>
                <span
                  className="max-w-full truncate px-2 text-muted-foreground"
                  title={group.loadFailure.message}
                >
                  {group.loadFailure.message}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => onRetry(group)}
                >
                  {t("Retry")}
                </Button>
              </div>
            ) : group.rows.length === 0 ? (
              <div className="flex h-16 items-center justify-center text-[11px] text-muted-foreground">
                {t("No records")}
              </div>
            ) : (
              <div
                className="relative w-full"
                role="list"
                aria-label={t("{group} records", { group: group.name })}
                data-eidos-file-logical-size={logicalVirtualSize}
                data-eidos-file-physical-size={physicalVirtualSize}
                data-eidos-file-measurement-count={measurementCount}
                style={{ height: physicalVirtualSize }}
              >
                {virtualItems.map((virtualItem) => {
                  const globalCardIndex = globalVirtualCardIndex(
                    virtualItem.index
                  )
                  return (
                    <EidosFileKanbanVirtualCard
                      key={virtualItem.key}
                      group={group}
                      globalCardIndex={globalCardIndex}
                      virtualIndex={virtualItem.index}
                      offset={virtualCardOffset(virtualItem)}
                      disabled={disabled}
                      moveBusy={moveBusy}
                      table={table}
                      view={view}
                      cardLayout={cardLayout}
                      focusedRowId={focusedRowId}
                      onOpen={onOpen}
                      onDelete={onDelete}
                      moveOptions={moveOptions}
                      onMove={moveCard}
                      onRetry={onRetry}
                      measureElement={cardVirtualizer.measureElement}
                    />
                  )
                })}
              </div>
            )}
          </div>
          {group.loadFailure?.mode === "replace" && group.rows.length > 0 ? (
            <div
              className="flex h-8 shrink-0 items-center justify-center gap-1 text-[11px] text-destructive"
              role="alert"
            >
              <span
                className="min-w-0 truncate"
                title={group.loadFailure.message}
              >
                {t("Could not refresh records.")} {group.loadFailure.message}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => onRetry(group)}
              >
                {t("Retry")}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <EidosFileKanbanCreateRecord
        group={group}
        groupField={table.fields.find(
          (field) => field.id === view.properties?.groupField
        )}
        disabled={disabled}
        visible={!collapsed}
        onCreate={onCreate}
      />
    </KanbanBoard>
  )
})

export const EidosFileKanbanView = memo(function EidosFileKanbanView({
  undoableDelete = false,
  onMoveCards,
  selectionQueryKey,
  table,
  view,
  disabled = false,
  reloadToken = 0,
  searchResultIndex = null,
  recordFocus,
  locateRow,
  loadGroupCounts,
  loadGroupPage,
  loadRow,
  onCellEdit,
  onAddRow,
  onDeleteRow,
  onDeleteRowIds,
  onImportFiles,
  onImportDroppedFiles,
  onSearchRelation,
  onOpenRecordInTab,
  onOpenRecord,
  onRowCountChange,
  onError,
  sidePanel,
}: {
  table: EidosFileTableSnapshot
  view: EidosFileViewInfo
  onMoveCards?: (
    ids: string[],
    changedIds: string[],
    field: EidosFileFieldInfo,
    value: string | null,
    placement?: EidosFileViewRowPlacement
  ) => Promise<void>
  selectionQueryKey?: string
  disabled?: boolean
  reloadToken?: number
  searchResultIndex?: number | null
  recordFocus?: EidosFileRecordFocus
  locateRow?: (
    field: EidosFileFieldInfo,
    value: string | null,
    rowId: string
  ) => Promise<number | null>
  loadGroupCounts: (
    field: EidosFileFieldInfo
  ) => Promise<EidosFileRowGroupCount[]>
  loadGroupPage: (
    field: EidosFileFieldInfo,
    value: string | null,
    offset: number,
    limit: number,
    totalHint: number,
    cursor?: string
  ) => Promise<EidosFileRowPage>
  loadRow?: (rowId: string) => Promise<EidosFileRow | null>
  onCellEdit: (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => Promise<EidosFileRowMutationResult>
  onAddRow: (
    field: EidosFileFieldInfo,
    value: string | null,
    title: string
  ) => Promise<EidosFileRowMutationResult>
  onDeleteRow?: (row: EidosFileRow) => Promise<void>
  onDeleteRowIds?: (
    rowIds: readonly string[]
  ) => Promise<EidosFileRowsDeleteResult>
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
  onOpenRecordInTab?: (row: EidosFileRow) => void
  onOpenRecord?: (row: EidosFileRow) => void
  onRowCountChange?: (rowCount: number | null) => void
  onError?: (error: unknown) => void
  sidePanel?: ReactNode
}) {
  const { themeName: theme, translate: t, interactionMode } = useEidosFileUI()
  const generationRef = useRef(0)
  const loadingInitialGroupsRef = useRef(new Map<string, number>())
  const loadingMoreGroupsRef = useRef(new Map<string, number>())
  const onRowCountChangeRef = useRef(onRowCountChange)
  onRowCountChangeRef.current = onRowCountChange
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const groupFieldName = view.properties?.groupField
  const groupField = table.fields.find(
    (field) =>
      eidosFileFieldKey(field) === groupFieldName && field.type === "select"
  )
  const options = useMemo(
    () => (groupField ? eidosFileSelectOptions(groupField) : []),
    [groupField]
  )
  const optionSignature = useMemo(
    () => options.map((option) => `${option.value}:${option.color}`).join("|"),
    [options]
  )
  const [savedGroups, setGroups] = useState<EidosFileKanbanGroup[]>(() =>
    groupField ? eidosFileKanbanGroupSpecs(options, t("No status")) : []
  )
  // Keep the last confirmed windows intact. A rejected move only removes
  // its projection, so other writes that finished meanwhile survive.
  const [pendingMove, setPendingMove] = useState<{
    keys: ReadonlySet<string>
    apply: (current: EidosFileKanbanGroup[]) => EidosFileKanbanGroup[]
  } | null>(null)
  const movingGroupKeys = pendingMove?.keys ?? null
  const groups = useMemo(
    () => (pendingMove ? pendingMove.apply(savedGroups) : savedGroups),
    [pendingMove, savedGroups]
  )
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const [countsLoaded, setCountsLoaded] = useState(false)
  const [countsError, setCountsError] = useState<string | null>(null)
  const [countsRetryToken, setCountsRetryToken] = useState(0)
  const boardGroups = useMemo(
    () =>
      countsLoaded && view.properties?.showEmptyGroups === false
        ? groups.filter(
            (group, index) =>
              group.total > 0 || (pendingMove && savedGroups[index].total > 0)
          )
        : groups,
    [
      countsLoaded,
      groups,
      pendingMove,
      savedGroups,
      view.properties?.showEmptyGroups,
    ]
  )
  const groupCount = boardGroups.length
  const mobileBoard = interactionMode === "mobile"
  const [activeLane, setActiveLane] = useState(0)
  useMobileDraftDefaults(() => {
    const lane = boardGroups[activeLane]
    return lane && groupField
      ? { [groupField.tableColumnName]: lane.value }
      : {}
  })
  const laneBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const bar = laneBar.current
    const button = bar?.children[activeLane] as HTMLElement | undefined
    if (!bar || !button) return
    const start = button.offsetLeft
    const end = start + button.offsetWidth
    if (start < bar.scrollLeft || end > bar.scrollLeft + bar.clientWidth) {
      bar.scrollLeft = start - (bar.clientWidth - button.offsetWidth) / 2
    }
  }, [activeLane, groupCount])
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<Set<string>>(
    new Set()
  )
  const [dragging, setDragging] = useState(false)
  const columnWidth =
    mobileBoard && !view.properties?.cardSize ? 294 : cardWidth(view)
  const positions = useRef(new Map<string, { group: string; index: number }>())
  const selection = useEidosFileGallerySelection({
    scrollRef: scrollContainerRef,
    enabled: interactionMode !== "mobile" && Boolean(groupField),
    horizontalBoard: true,
    scopeKey: `${table.table.id}:${view.id}:${groupFieldName}`,
    queryIdentity: selectionQueryKey,
    layoutKey: `${columnWidth}:${[...collapsedGroupKeys].join(",")}`,
    getGeometry: () => {
      const board = scrollContainerRef.current
      const cards = new Map<string, GalleryRect>()
      if (board) {
        const origin = board.getBoundingClientRect()
        board
          .querySelectorAll<HTMLElement>(
            "[data-eidos-file-kanban-column-scroll]"
          )
          .forEach((column) => {
            const clip = column.getBoundingClientRect()
            column
              .querySelectorAll<HTMLElement>("[data-eidos-file-row-id]")
              .forEach((card) => {
                const rect = card.getBoundingClientRect()
                const top = Math.max(rect.top, clip.top),
                  bottom = Math.min(rect.bottom, clip.bottom)
                if (bottom <= top) return
                const id = card.dataset.eidosFileRowId!
                cards.set(id, {
                  left: rect.left - origin.left + board.scrollLeft,
                  right: rect.right - origin.left + board.scrollLeft,
                  top: top - origin.top,
                  bottom: bottom - origin.top,
                })
                positions.current.set(id, {
                  group: column.dataset.eidosFileKanbanColumnScroll!,
                  index: Number(
                    card.closest("[data-index]")?.getAttribute("data-index")
                  ),
                })
              })
          })
      }
      return { logicalScrollOffset: 0, cards }
    },
  })
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const actionScope = useMemo(
    () => ({}),
    [groupFieldName, reloadToken, selectionQueryKey, view.id]
  )
  useEffect(() => {
    for (const id of positions.current.keys())
      if (!selection.selectedIds.has(id)) positions.current.delete(id)
  }, [selection.selectedIds])
  const scope = useMemo(
    () => ({ writes: 0, moving: false, counting: false, refresh: false }),
    [table.table.id, view.id, groupFieldName, selectionQueryKey]
  )
  const activeScope = useRef<typeof scope | null>(scope)
  const [moveAnnouncement, setMoveAnnouncement] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<{
    row: EidosFileRow
    rowIds: readonly string[]
  } | null>(null)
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
    () => boardGroups.flatMap((group) => group.rows),
    [boardGroups]
  )
  const inspectorNeighbors = useMemo(
    () => eidosFileRecordNeighbors(inspectorRows, inspectedRow),
    [inspectedRow, inspectorRows]
  )
  const previousInspectorRow = inspectorNeighbors.previous
  const nextInspectorRow = inspectorNeighbors.next
  const fields = useMemo(
    () => orderedEidosFileFields(table.fields, view),
    [table.fields, view]
  )
  const cardLayout = useMemo(
    () => createEidosFileRecordCardLayout(table.fields, view, true),
    [table.fields, view]
  )
  const { boardBusy, cachedGroupWindowCount, groupedRowCount, hasUsableBoard } =
    useMemo(() => {
      let cachedGroupWindowCount = 0
      let groupedRowCount = 0
      let hasBusyGroup = false
      let hasUsableBoard = false
      for (const group of groups) {
        groupedRowCount += group.total
        if (group.rows.length > 0) cachedGroupWindowCount += 1
        if (
          (group.rows.length === 0 && !group.hasLoadedOnce && group.loading) ||
          (group.rows.length === 0 && group.loadingMore)
        ) {
          hasBusyGroup = true
        }
        if (group.loaded) hasUsableBoard = true
      }
      return {
        boardBusy:
          (!countsLoaded && !hasUsableBoard && countsError === null) ||
          hasBusyGroup,
        cachedGroupWindowCount,
        groupedRowCount,
        hasUsableBoard,
      }
    }, [countsError, countsLoaded, groups])
  const collapsedGroupSignature = useMemo(
    () => [...collapsedGroupKeys].sort().join("|"),
    [collapsedGroupKeys]
  )
  const moveOptions = useMemo<EidosFileKanbanMoveOption[]>(
    () => [
      ...options.map((option) => ({
        id: groupKey(option.value),
        label: option.value,
        color: option.color,
      })),
      { id: groupKey(null), label: t("No status") },
    ],
    [options, t]
  )
  const columnVirtualizer = useVirtualizer({
    count: boardGroups.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) =>
      collapsedGroupKeys.has(boardGroups[index]?.key ?? "") ? 48 : columnWidth,
    getItemKey: (index) => boardGroups[index]?.key ?? index,
    gap: KANBAN_COLUMN_GAP,
    horizontal: true,
    initialRect: { width: 1024, height: 640 },
    overscan: 2,
    useAnimationFrameWithResizeObserver: true,
  })
  const virtualColumns = columnVirtualizer.getVirtualItems()
  const { estimatedColumnStarts, estimatedTotalWidth } = useMemo(() => {
    const starts: number[] = []
    let totalWidth = 0
    boardGroups.forEach((group, index) => {
      starts.push(totalWidth)
      totalWidth += collapsedGroupKeys.has(group.key) ? 48 : columnWidth
      if (index < boardGroups.length - 1) totalWidth += KANBAN_COLUMN_GAP
    })
    return {
      estimatedColumnStarts: starts,
      estimatedTotalWidth: totalWidth,
    }
  }, [boardGroups, collapsedGroupKeys, columnWidth])
  const renderedColumns =
    virtualColumns.length > 0
      ? virtualColumns
      : boardGroups.slice(0, 4).map((group, index) => ({
          index,
          key: group.key,
          size: collapsedGroupKeys.has(group.key) ? 48 : columnWidth,
          start: estimatedColumnStarts[index] ?? 0,
        }))
  const virtualColumnSignature = JSON.stringify(
    renderedColumns.map((column) => [column.index, column.key])
  )
  const firstRenderedColumnIndex = renderedColumns[0]?.index ?? 0
  const lastRenderedColumnIndex =
    renderedColumns.at(-1)?.index ?? firstRenderedColumnIndex
  const visibleGroupLoadSignature = renderedColumns
    .map((column) => {
      const group = boardGroups[column.index]
      return group
        ? `${group.key}:${group.loaded ? 1 : 0}:${group.loading ? 1 : 0}:${group.needsReload ? 1 : 0}:${group.refreshAfterCounts ? 1 : 0}`
        : "missing"
    })
    .join("|")

  useEffect(() => {
    columnVirtualizer.measure()
  }, [
    boardGroups.length,
    collapsedGroupSignature,
    columnVirtualizer,
    columnWidth,
  ])

  const setGroupCollapsed = useCallback(
    (groupKey: string, collapsed: boolean) => {
      setCollapsedGroupKeys((current) => {
        const hasKey = current.has(groupKey)
        if (hasKey === collapsed) return current
        const next = new Set(current)
        collapsed ? next.add(groupKey) : next.delete(groupKey)
        return next
      })
    },
    []
  )

  const invalidateReads = useCallback(() => {
    generationRef.current += 1
    loadingInitialGroupsRef.current.clear()
    loadingMoreGroupsRef.current.clear()
  }, [])

  useLayoutEffect(() => {
    activeScope.current = scope
    setPendingMove(null)
    setMoveAnnouncement("")
    setDeleteTarget(null)
    closeInspectorRow()
    setCountsLoaded(false)
    setGroups(
      groupField ? eidosFileKanbanGroupSpecs(options, t("No status")) : []
    )
    onRowCountChangeRef.current?.(null)
    return () => {
      activeScope.current = null
      invalidateReads()
    }
  }, [scope, closeInspectorRow, invalidateReads])

  // A move can produce separate snapshots for the field update and the
  // ordering write. Read the final state once, after all writes settle.
  const runWrite = useCallback(
    async <T,>(write: () => Promise<T>) => {
      scope.writes += 1
      if (
        scope.counting ||
        loadingInitialGroupsRef.current.size ||
        loadingMoreGroupsRef.current.size
      ) {
        invalidateReads()
        scope.counting = false
        scope.refresh = true
      }
      try {
        return await write()
      } finally {
        scope.writes -= 1
        if (
          activeScope.current === scope &&
          scope.writes === 0 &&
          scope.refresh
        ) {
          setCountsRetryToken((token) => token + 1)
        }
      }
    },
    [scope, invalidateReads]
  )

  useEffect(() => {
    if (scope.writes) {
      scope.refresh = true
      return
    }
    scope.refresh = false
    invalidateReads()
    const generation = generationRef.current
    if (!groupField) {
      setGroups([])
      setCountsLoaded(false)
      setCountsError(null)
      return
    }
    const specs = eidosFileKanbanGroupSpecs(options, t("No status"))
    // Recorded values may have no catalog option. Replacing the board with
    // just the catalog here collapses its width and clamps scrollLeft to zero.
    scope.counting = true
    setCountsError(null)
    void loadGroupCounts(groupField)
      .then((counts) => {
        if (generation !== generationRef.current) return
        scope.counting = false
        const emptyGroupName = specs.at(-1)?.name ?? t("No status")
        const { groups: specsWithRecordedGroups, totals } =
          eidosFileKanbanGroupsWithCounts(specs, counts, emptyGroupName)
        setGroups((current) => {
          const currentByKey = new Map(
            current.map((group) => [group.key, group])
          )
          const next = specsWithRecordedGroups.map((spec) => {
            const existing = currentByKey.get(spec.key)
            const total = totals.get(spec.key) ?? 0
            if (total === 0) {
              return reconcileEmptyKanbanGroup(existing, spec)
            }
            const wasLoaded = existing?.loaded ?? false
            return {
              ...(existing ?? spec),
              value: spec.value,
              name: spec.name,
              color: spec.color,
              total,
              loaded: wasLoaded,
              refreshAfterCounts: wasLoaded,
              loadFailure: existing?.loadFailure ?? null,
              loading: false,
              loadingMore: false,
              needsReload: wasLoaded,
            }
          })
          return next.length === current.length &&
            next.every((group, index) => group === current[index])
            ? current
            : next
        })
        setCountsLoaded(true)
        setCountsError(null)
      })
      .catch((error) => {
        if (generation !== generationRef.current) return
        scope.counting = false
        setGroups((current) =>
          current.map((group) =>
            group.loading || group.loadingMore
              ? { ...group, loading: false, loadingMore: false }
              : group
          )
        )
        setCountsError(
          eidosFileErrorMessage(
            error,
            "The Eidos File service did not return an error message"
          )
        )
      })
    return () => {
      scope.counting = false
      invalidateReads()
    }
  }, [
    groupField,
    scope,
    invalidateReads,
    loadGroupCounts,
    optionSignature,
    countsRetryToken,
    reloadToken,
    table.table.id,
    view.id,
    t,
  ])

  useEffect(() => {
    if (!countsLoaded || groups.length === 0) return
    onRowCountChangeRef.current?.(groupedRowCount)
  }, [countsLoaded, groupedRowCount])

  const loadGroupWindow = useCallback(
    async (
      group: EidosFileKanbanGroup,
      request: EidosFileRowWindowRequest,
      retry = false
    ) => {
      if (
        !groupField ||
        scope.writes > 0 ||
        scope.counting ||
        scope.refresh ||
        group.loading ||
        group.loadingMore ||
        (!retry &&
          group.loadFailure?.offset === request.offset &&
          group.loadFailure.mode === request.mode)
      ) {
        return
      }
      const generation = generationRef.current
      const requestMap =
        request.mode === "replace"
          ? loadingInitialGroupsRef.current
          : loadingMoreGroupsRef.current
      if (requestMap.has(group.key)) return
      requestMap.set(group.key, generation)
      setGroups((current) =>
        current.map((candidate) =>
          candidate.key === group.key
            ? {
                ...candidate,
                loadFailure: null,
                loading: request.mode === "replace",
                loadingMore: request.mode !== "replace",
              }
            : candidate
        )
      )
      try {
        const cursor =
          request.mode === "append" &&
          request.offset === group.startOffset + group.rows.length
            ? group.nextCursor
            : undefined
        const page = cursor
          ? await loadGroupPage(
              groupField,
              group.value,
              request.offset,
              KANBAN_PAGE_SIZE,
              group.total,
              cursor
            )
          : await loadGroupPage(
              groupField,
              group.value,
              request.offset,
              KANBAN_PAGE_SIZE,
              group.total
            )
        if (generation !== generationRef.current) return
        setGroups((current) =>
          current.map((candidate) => {
            if (candidate.key !== group.key) return candidate
            const merged = mergeRowWindowPage(
              {
                rows: candidate.rows,
                startOffset: candidate.startOffset,
                total: candidate.total,
              },
              page,
              request.mode,
              KANBAN_MAX_WINDOW_ROWS
            )
            return {
              ...candidate,
              ...merged,
              loaded: true,
              hasLoadedOnce: true,
              refreshAfterCounts: false,
              loadFailure: null,
              loading: false,
              loadingMore: false,
              needsReload: false,
            }
          })
        )
      } catch (error) {
        if (generation !== generationRef.current) return
        setGroups((current) =>
          current.map((candidate) =>
            candidate.key === group.key
              ? {
                  ...candidate,
                  loaded: true,
                  hasLoadedOnce: true,
                  refreshAfterCounts: false,
                  loadFailure: {
                    ...request,
                    message: eidosFileErrorMessage(
                      error,
                      "The Eidos File service did not return an error message"
                    ),
                  },
                  loading: false,
                  loadingMore: false,
                }
              : candidate
          )
        )
      } finally {
        if (requestMap.get(group.key) === generation) {
          requestMap.delete(group.key)
        }
      }
    },
    [groupField, loadGroupPage, scope]
  )

  const loadInitialGroup = useCallback(
    (group: EidosFileKanbanGroup) => {
      if (group.loaded) return Promise.resolve()
      return loadGroupWindow(group, { mode: "replace", offset: 0 })
    },
    [loadGroupWindow]
  )

  useEffect(() => {
    if (!countsLoaded || dragging || movingGroupKeys !== null) return
    for (const column of renderedColumns) {
      const group = boardGroups[column.index]
      if (group && !collapsedGroupKeys.has(group.key)) {
        if (group.loaded && group.refreshAfterCounts) {
          void loadGroupWindow(group, {
            mode: "replace",
            offset: group.startOffset,
          })
        } else {
          void loadInitialGroup(group)
        }
      }
    }
  }, [
    boardGroups,
    collapsedGroupKeys,
    collapsedGroupSignature,
    countsLoaded,
    dragging,
    loadInitialGroup,
    loadGroupWindow,
    movingGroupKeys,
    virtualColumnSignature,
    visibleGroupLoadSignature,
  ])

  const requestGroupRange = useCallback(
    (group: EidosFileKanbanGroup, visibleStart: number, visibleEnd: number) => {
      if (group.loading || group.loadingMore) return
      const request = requestForPrefetchedRowWindow(
        {
          rows: group.rows,
          startOffset: group.startOffset,
          total: group.total,
        },
        visibleStart,
        visibleEnd,
        KANBAN_PAGE_SIZE,
        KANBAN_PREFETCH_ROWS
      )
      if (request) {
        void loadGroupWindow(
          group,
          group.needsReload
            ? { mode: "replace", offset: group.startOffset }
            : request
        )
      }
    },
    [loadGroupWindow]
  )

  useEffect(() => {
    if (!countsLoaded || dragging || movingGroupKeys || groupCount === 0) return
    const keepStart = Math.max(
      0,
      firstRenderedColumnIndex - KANBAN_COLUMN_CACHE_MARGIN
    )
    const keepEnd = Math.min(
      groupCount - 1,
      lastRenderedColumnIndex + KANBAN_COLUMN_CACHE_MARGIN
    )

    const retained = new Set(
      boardGroups.slice(keepStart, keepEnd + 1).map((group) => group.key)
    )
    setGroups((current) => {
      let changed = false
      const next = current.map((group) => {
        if (
          retained.has(group.key) ||
          group.rows.length === 0 ||
          group.loading ||
          group.loadingMore
        ) {
          return group
        }
        changed = true
        return {
          ...group,
          rows: [],
          startOffset: 0,
          nextCursor: undefined,
          loaded: false,
          loadFailure: null,
          needsReload: false,
        }
      })
      return changed ? next : current
    })
  }, [
    countsLoaded,
    dragging,
    firstRenderedColumnIndex,
    movingGroupKeys,
    virtualColumnSignature,
    groupCount,
    lastRenderedColumnIndex,
  ])

  const retryGroup = useCallback(
    (group: EidosFileKanbanGroup) => {
      if (group.loadFailure) {
        void loadGroupWindow(group, group.loadFailure, true)
      }
    },
    [loadGroupWindow]
  )

  const recordGroup =
    recordFocus && groupField
      ? boardGroups.find(
          (group) =>
            group.value ===
            (typeof recordFocus.row[groupField.tableColumnName] === "string"
              ? recordFocus.row[groupField.tableColumnName]
              : null)
        )
      : undefined
  const [recordPosition, setRecordPosition] = useState<{
    token: number
    group: string
    index: number | null
  } | null>(null)
  useEffect(() => {
    if (!recordFocus || !recordGroup || !groupField) return
    let current = true
    const rowId = String(recordFocus.row._id)
    const cached = recordGroup.rows.findIndex(
      (row) => String(row._id) === rowId
    )
    if (cached >= 0)
      setRecordPosition({
        token: recordFocus.token,
        group: recordGroup.key,
        index: recordGroup.startOffset + cached,
      })
    else if (locateRow) {
      void locateRow(groupField, recordGroup.value, rowId)
        .then((index) => {
          if (current)
            setRecordPosition({
              token: recordFocus.token,
              group: recordGroup.key,
              index,
            })
        })
        .catch((error: unknown) => {
          if (current) onError?.(error)
        })
    }
    return () => {
      current = false
    }
  }, [recordFocus?.token, recordGroup?.key, groupField, locateRow])
  let focusedGroup: EidosFileKanbanGroup | undefined
  let focusedGroupIndex = -1
  if (recordFocus) {
    focusedGroup = recordGroup
    if (
      recordPosition?.token === recordFocus.token &&
      recordPosition.group === recordGroup?.key
    )
      focusedGroupIndex = recordPosition.index ?? -1
  } else if (searchResultIndex !== null && searchResultIndex >= 0) {
    let remaining = searchResultIndex
    for (const group of boardGroups) {
      if (remaining < group.total) {
        focusedGroup = group
        focusedGroupIndex = remaining
        break
      }
      remaining -= group.total
    }
  }
  const focusedRow =
    focusedGroup && focusedGroupIndex >= 0
      ? rowFromWindow(
          {
            rows: focusedGroup.rows,
            startOffset: focusedGroup.startOffset,
            total: focusedGroup.total,
          },
          focusedGroupIndex
        )
      : undefined
  const focusedGroupPosition = focusedGroup
    ? boardGroups.findIndex((group) => group.key === focusedGroup?.key)
    : -1

  // A changed column index after a write is not a new navigation request.
  const focusRequest = useMemo(
    () =>
      recordFocus || (searchResultIndex != null && searchResultIndex >= 0)
        ? {}
        : null,
    [scope, recordFocus?.token, searchResultIndex]
  )
  const revealedRequest = useRef<object | null>(null)
  useEffect(() => {
    if (
      !focusRequest ||
      focusRequest === revealedRequest.current ||
      !focusedGroup ||
      focusedGroupPosition < 0
    )
      return
    setGroupCollapsed(focusedGroup.key, false)
    let active = true
    queueMicrotask(() => {
      if (active) {
        revealedRequest.current = focusRequest
        columnVirtualizer.scrollToIndex(focusedGroupPosition, { align: "auto" })
      }
    })
    return () => {
      active = false
    }
  }, [
    columnVirtualizer,
    focusedGroup?.key,
    focusedGroupPosition,
    focusRequest,
    setGroupCollapsed,
  ])

  const startMove = useCallback(
    (
      ids: string[],
      target: EidosFileKanbanGroup,
      keys: ReadonlySet<string>,
      placement: EidosFileViewRowPlacement | undefined,
      save: () => Promise<void | { row: EidosFileRow }>,
      single?: { title: string; source: string }
    ) => {
      if (!groupField) return
      if (scope.moving) {
        setMoveAnnouncement("Another record move is still saving.")
        return
      }
      scope.moving = true
      const apply = (current: EidosFileKanbanGroup[]) =>
        optimisticBatchMove(
          current,
          ids,
          target.key,
          target.value,
          groupField.tableColumnName,
          view.sorts,
          placement
        ) ?? current
      setPendingMove({ keys, apply })
      setMoveAnnouncement(
        single ? `${single.title} is moving to ${target.name}.` : ""
      )
      void runWrite(async () => {
        try {
          const result = await save()
          if (activeScope.current !== scope) return
          setGroups((current) => {
            const next = apply(current)
            return result ? replaceLoadedRow(next, ids[0], result.row) : next
          })
          if (single)
            setMoveAnnouncement(
              `${single.title} moved from ${single.source} to ${target.name}.`
            )
        } catch (error) {
          if (activeScope.current !== scope) return
          const message = eidosFileErrorMessage(
            error,
            "Unable to save the move"
          )
          setMoveAnnouncement(
            single
              ? `${single.title} could not be moved to ${target.name}: ${message}. The change was reverted.`
              : message
          )
          onError?.(error)
        } finally {
          scope.moving = false
          if (activeScope.current === scope) setPendingMove(null)
        }
      })
    },
    [groupField, scope, runWrite, view.sorts, onError]
  )

  const moveRecord = useCallback(
    (rowId: string, targetKey: string) => {
      if (!groupField || disabled) return false
      if (scope.moving) {
        setMoveAnnouncement("Another record move is still saving.")
        return true
      }
      const currentGroups = groupsRef.current
      const source = currentGroups.find((group) =>
        group.rows.some((row) => String(row._id) === rowId)
      )
      const target = currentGroups.find((group) => group.key === targetKey)
      const row = source?.rows.find(
        (candidate) => String(candidate._id) === rowId
      )
      if (!source || !target || !row || source.key === target.key) return false
      startMove(
        [rowId],
        target,
        new Set([source.key, target.key]),
        undefined,
        () => onCellEdit(row, groupField, target.value),
        { title: eidosFileRecordTitle(row, table.fields), source: source.name }
      )
      return true
    },
    [disabled, groupField, scope, startMove, onCellEdit, table.fields]
  )

  const order = useContext(CardOrderContext)
  const dragEnd = (event: DragEndEvent) => {
    setDragging(false)
    const target = event.over?.data?.current
    const id = String(event.active.id)
    const isSelected = selection.selectedIds.has(id)
    if (
      onMoveCards &&
      groupField &&
      !disabled &&
      event.over &&
      (target?.cardEdge || (isSelected && selection.selectedIds.size > 1))
    ) {
      const dest = boardGroups.find(
        (g) => g.key === (target?.parent ?? String(event.over!.id))
      )
      if (!dest) return
      const ids = isSelected ? [...selection.selectedIds] : [id]
      if (target?.rowId && ids.includes(target.rowId)) return
      const locations = new Map(positions.current)
      boardGroups.forEach((g) =>
        g.rows.forEach((r, i) =>
          locations.set(String(r._id), {
            group: g.key,
            index: g.startOffset + i,
          })
        )
      )
      const ranks = new Map(boardGroups.map((g, i) => [g.key, i]))
      ids.sort((a, b) => {
        const lhs = locations.get(a),
          rhs = locations.get(b)
        if (!lhs || !rhs) return 0
        return (
          (ranks.get(lhs.group) ?? 0) - (ranks.get(rhs.group) ?? 0) ||
          lhs.index - rhs.index
        )
      })
      const changed = ids.filter(
        (key) => locations.get(key)?.group !== dest.key
      )
      const placement =
        order && target?.cardEdge
          ? target.cardEdge === "end"
            ? { position: "end" as const }
            : { position: target.cardEdge, anchorRowId: target.rowId }
          : undefined
      if (!placement && !changed.length) return
      startMove(
        ids,
        dest,
        new Set([
          dest.key,
          ...ids.map((key) => locations.get(key)?.group ?? dest.key),
        ]),
        placement,
        () => onMoveCards(ids, changed, groupField, dest.value, placement)
      )
      return
    }
    if (order?.drop(event)) return
    if (!event.over) {
      setMoveAnnouncement("Record move cancelled.")
      return
    }
    if (!moveRecord(String(event.active.id), String(event.over.id))) {
      setMoveAnnouncement("Record was not moved.")
    }
  }

  const createInGroup = useCallback(
    async (group: EidosFileKanbanGroup, title: string) => {
      if (disabled) throw new Error("Eidos File is temporarily read-only")
      if (!groupField) return
      await runWrite(async () => {
        const result = await onAddRow(groupField, group.value, title)
        if (activeScope.current !== scope) return
        setGroups((current) =>
          current.map((candidate) =>
            candidate.key === group.key
              ? {
                  ...candidate,
                  rows:
                    candidate.startOffset === 0
                      ? [result.row, ...candidate.rows].slice(
                          0,
                          KANBAN_MAX_WINDOW_ROWS
                        )
                      : candidate.rows,
                  nextCursor: undefined,
                  total: candidate.total + 1,
                  loaded: true,
                  needsReload: true,
                }
              : candidate
          )
        )
      })
    },
    [disabled, groupField, onAddRow, runWrite, scope]
  )

  const editInspectedRecord = async (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => {
    if (disabled) throw new Error("Record editing is temporarily unavailable")
    if (!groupField) throw new Error("Kanban group field is unavailable")
    return runWrite(async () => {
      const result = await onCellEdit(row, field, value)
      if (activeScope.current !== scope) return result
      const rowId = String(result.row._id)
      setGroups((current) => {
        if (field.tableColumnName !== groupField.tableColumnName) {
          return replaceLoadedRow(current, rowId, result.row)
        }

        const nextValue = result.row[groupField.tableColumnName]
        const target = nextValue == null ? null : String(nextValue)
        const moved = optimisticBatchMove(
          current,
          [rowId],
          groupKey(target),
          target,
          groupField.tableColumnName,
          view.sorts
        )
        return replaceLoadedRow(moved ?? current, rowId, result.row)
      })
      replaceInspectorRow(result.row)
      return result
    })
  }

  const getActionRowIds = useCallback((row: EidosFileRow) => {
    const rowId = String(row._id)
    const current = selectionRef.current
    if (current.selectedIds.has(rowId)) return [...current.selectedIds]
    current.clear()
    return [rowId]
  }, [])
  const requestDeleteRows = useCallback(
    (row: EidosFileRow, rowIds: readonly string[]) => {
      const ids = [...new Set(rowIds.map(String))]
      const rowId = String(row._id)
      if (!ids.includes(rowId)) ids.unshift(rowId)
      setDeleteTarget({ row, rowIds: ids })
    },
    []
  )
  const kanbanRecordActions = useMemo(
    () => ({
      getActionRowIds,
      onDeleteRowIds:
        onDeleteRowIds && !disabled ? requestDeleteRows : undefined,
      actionScope,
    }),
    [actionScope, disabled, getActionRowIds, onDeleteRowIds, requestDeleteRows]
  )

  const deleteRecord = async (row: EidosFileRow) => {
    const target = deleteTarget
    if (!target) throw new Error("Record deletion is temporarily unavailable")
    if (disabled || (!onDeleteRow && !onDeleteRowIds))
      throw new Error("Record deletion is temporarily unavailable")
    await runWrite(async () => {
      const rowIds = target.rowIds
      if (rowIds.length > 1) {
        if (!onDeleteRowIds)
          throw new Error("Selected record deletion is unavailable")
        const result = await onDeleteRowIds(rowIds)
        if (!result || result.deletedCount !== rowIds.length)
          throw new Error(
            "The deletion result did not match the selected records. Refresh before retrying."
          )
      } else {
        if (!onDeleteRow) throw new Error("Record deletion is unavailable")
        await onDeleteRow(row)
      }
      if (activeScope.current !== scope) return
      selectionRef.current.remove(rowIds)
      const deletedIds = new Set(rowIds)
      setGroups((current) =>
        current.map((group) => {
          const deletedRows = group.rows.filter((candidate) =>
            deletedIds.has(String(candidate._id))
          )
          if (deletedRows.length === 0) return group
          return {
            ...group,
            rows: group.rows.filter(
              (candidate) => !deletedIds.has(String(candidate._id))
            ),
            nextCursor: undefined,
            needsReload: true,
            total: Math.max(0, group.total - deletedRows.length),
          }
        })
      )
      if (inspectedRow && deletedIds.has(String(inspectedRow._id)))
        closeInspectorRow()
    })
  }

  if (!groupField) {
    return (
      <div className="flex h-full items-center justify-center px-8 text-center">
        <div>
          <h2 className="text-sm font-medium">{t("Choose a Select field")}</h2>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
            {t(
              "Open this view's settings and choose the Select field that should define Kanban columns."
            )}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="eidos-file-detail-layout relative flex h-full min-h-0 w-full overflow-hidden">
      <span
        className="sr-only"
        role="status"
        aria-live="assertive"
        aria-atomic="true"
      >
        {moveAnnouncement}
      </span>
      <div
        className={cn("relative min-w-0 flex-1", mobileBoard && "mobile-board")}
      >
        {mobileBoard && groupCount > 0 && (
          <div
            className="mobile-board-lanes"
            ref={laneBar}
            role="group"
            aria-label={groupField.name}
          >
            {boardGroups.map((group, index) => (
              <button
                type="button"
                key={group.key}
                aria-pressed={index === activeLane}
                onClick={() => {
                  if (collapsedGroupKeys.has(group.key))
                    setGroupCollapsed(group.key, false)
                  columnVirtualizer.scrollToIndex(index, { align: "start" })
                }}
              >
                <i
                  aria-hidden="true"
                  style={{
                    backgroundColor: eidosFileOptionColor(group.color, theme),
                  }}
                />
                <span>{group.name}</span>
                <small>{group.total}</small>
              </button>
            ))}
          </div>
        )}
        {countsError !== null && hasUsableBoard ? (
          <div
            className="absolute inset-x-3 top-3 z-20 flex h-8 items-center justify-center gap-2 border bg-background px-3 text-[11px] text-muted-foreground shadow-sm"
            role="alert"
          >
            <span className="min-w-0 truncate" title={countsError}>
              {t("Could not refresh Kanban records.")} {countsError}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setCountsRetryToken((current) => current + 1)}
            >
              {t("Retry")}
            </Button>
          </div>
        ) : null}
        <div
          ref={scrollContainerRef}
          data-eidos-file-kanban-scroll
          onScroll={
            mobileBoard
              ? (event) => {
                  const { scrollLeft, clientWidth, scrollWidth } =
                    event.currentTarget
                  if (
                    scrollLeft > 0 &&
                    scrollWidth - clientWidth - scrollLeft <= 1
                  ) {
                    setActiveLane(Math.max(0, groupCount - 1))
                    return
                  }
                  const closest = columnVirtualizer
                    .getVirtualItems()
                    .reduce<number>(
                      (best, item) =>
                        Math.abs(item.start - scrollLeft) <
                        Math.abs(
                          (estimatedColumnStarts[best] ?? 0) - scrollLeft
                        )
                          ? item.index
                          : best,
                      0
                    )
                  setActiveLane(closest)
                }
              : undefined
          }
          data-eidos-file-selection-count={selection.selectedIds.size}
          data-eidos-file-view-focus
          tabIndex={-1}
          style={selection.marquee ? { userSelect: "none" } : undefined}
          data-eidos-file-cached-group-windows={cachedGroupWindowCount}
          aria-busy={boardBusy}
          className="relative h-full min-w-0 overflow-x-auto overflow-y-hidden p-3 outline-hidden"
        >
          {countsError !== null && !hasUsableBoard ? (
            <div
              className="flex h-full min-h-40 flex-col items-center justify-center gap-2 text-xs text-muted-foreground"
              role="alert"
            >
              <span>{t("Could not load Kanban records.")}</span>
              <span className="max-w-md break-words text-center text-destructive">
                {countsError}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setCountsRetryToken((current) => current + 1)}
              >
                {t("Retry")}
              </Button>
            </div>
          ) : (
            <KanbanRecordActionsContext.Provider value={kanbanRecordActions}>
              <SelectedCards.Provider value={selection.selectedIds}>
                <KanbanProvider
                  onDragEnd={dragEnd}
                  onDragStart={() => setDragging(true)}
                  onDragCancel={() => {
                    setDragging(false)
                    setMoveAnnouncement("Record move cancelled.")
                  }}
                  className="relative !block h-full"
                >
                  <div
                    className="relative h-full"
                    style={{
                      width:
                        virtualColumns.length > 0
                          ? columnVirtualizer.getTotalSize()
                          : estimatedTotalWidth,
                    }}
                  >
                    {renderedColumns.map((virtualColumn) => {
                      const group = boardGroups[virtualColumn.index]
                      if (!group) return null
                      return (
                        <div
                          key={group.key}
                          className="absolute inset-y-0 left-0 [contain:layout_style]"
                          data-index={virtualColumn.index}
                          style={{
                            width: virtualColumn.size,
                            transform: `translate3d(${virtualColumn.start}px, 0, 0)`,
                          }}
                        >
                          <EidosFileKanbanColumn
                            group={group}
                            table={table}
                            view={view}
                            cardLayout={cardLayout}
                            disabled={
                              disabled ||
                              movingGroupKeys?.has(group.key) === true
                            }
                            moveBusy={movingGroupKeys?.has(group.key) === true}
                            width={columnWidth}
                            color={eidosFileOptionColor(group.color, theme)}
                            onOpen={openInspectorRow}
                            onDelete={
                              onDeleteRow
                                ? (row) =>
                                    setDeleteTarget({
                                      row,
                                      rowIds: [String(row._id)],
                                    })
                                : undefined
                            }
                            moveOptions={moveOptions}
                            onMove={moveRecord}
                            focusedRowId={
                              focusedGroup?.key === group.key &&
                              (recordFocus || focusedRow)
                                ? String((recordFocus?.row ?? focusedRow)!._id)
                                : undefined
                            }
                            focusedRowIndex={
                              focusedGroup?.key === group.key &&
                              focusedGroupIndex >= 0
                                ? focusedGroupIndex
                                : undefined
                            }
                            focusedRowToken={recordFocus?.token}
                            collapsed={collapsedGroupKeys.has(group.key)}
                            onCollapsedChange={setGroupCollapsed}
                            onRequestRange={requestGroupRange}
                            onRetry={retryGroup}
                            onCreate={createInGroup}
                          />
                        </div>
                      )
                    })}
                  </div>
                </KanbanProvider>
              </SelectedCards.Provider>
            </KanbanRecordActionsContext.Provider>
          )}
          {selection.marquee && (
            <div
              aria-hidden="true"
              data-eidos-file-kanban-marquee
              className="pointer-events-none absolute z-20 border border-ring bg-ring/15"
              style={{
                left: selection.marquee.left,
                top: selection.marquee.top,
                width: selection.marquee.right - selection.marquee.left,
                height: selection.marquee.bottom - selection.marquee.top,
              }}
            />
          )}
          {selection.selectedIds.size > 0 && (
            <div className="pointer-events-none sticky bottom-3 left-0 z-20 flex h-0 items-end justify-center">
              <div className="pointer-events-auto flex items-center gap-2 rounded-md border bg-background px-2 text-xs shadow-sm">
                <span role="status">
                  {t("Selected · {count}", {
                    count: selection.selectedIds.size,
                  })}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    selection.clear()
                    scrollContainerRef.current?.focus({ preventScroll: true })
                  }}
                >
                  {t("Clear")}
                </Button>
              </div>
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
            onOpenInTab={onOpenRecordInTab}
            onCellEdit={editInspectedRecord}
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
          row={deleteTarget?.row ?? null}
          count={deleteTarget?.rowIds.length ?? 1}
          fields={table.fields}
          disabled={
            disabled ||
            (!!deleteTarget &&
              (deleteTarget.rowIds.length > 1 ? !onDeleteRowIds : !onDeleteRow))
          }
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
          onDelete={deleteRecord}
          onError={onError}
        />
      ) : null}
    </div>
  )
})
