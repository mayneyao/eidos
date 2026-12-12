import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react"
import {
  useDraggable,
  useDroppable,
  useDndContext,
  type DragEndEvent,
} from "@dnd-kit/core"
import type {
  EidosFileRow,
  EidosFileViewRowPlacement,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import type { EidosFileViewRendererProps } from "./eidos-file-editor-view"
import { eidosFileViewGroupFilter } from "./eidos-file-view-query"
import { eidosFileFieldKey } from "./eidos-file-field-visibility"

type Position = "before" | "after"
interface CardOrder {
  viewId: string
  drop(event: DragEndEvent): boolean
  place(ids: string[], placement: EidosFileViewRowPlacement): Promise<boolean>
  step(
    row: EidosFileRow,
    index: number,
    after: boolean,
    handle: HTMLElement
  ): void
  follow(rowId: string, index: number): void
}
export const GalleryOrderSelection = createContext<ReadonlySet<string> | null>(
  null
)
export const CardOrderContext = createContext<CardOrder | null>(null)

export function useCardOrder(props: EidosFileViewRendererProps) {
  const {
    table,
    view,
    query,
    source,
    disabled,
    capabilities,
    onError,
    onSnapshot,
  } = props
  const { interactionMode } = useEidosFileUI()
  const [revision, refresh] = useState(0)
  const busy = useRef(false)
  const focus = useRef<{
    id: string
    index: number
    handle: HTMLElement
    root: HTMLElement
  } | null>(null)
  const queryKey = JSON.stringify(query)
  const scope = useMemo(() => ({}), [source, view?.id, queryKey])
  const activeScope = useRef<object | null>(scope)
  useLayoutEffect(() => {
    activeScope.current = scope
    return () => {
      activeScope.current = null
      focus.current = null
    }
  }, [scope])
  const order = useMemo<CardOrder | null>(() => {
    if (
      !view ||
      query?.manualOrderViewId !== view.id ||
      view.sorts.length ||
      disabled ||
      !capabilities?.mutate ||
      table.viewRowOrderVersion !== 1 ||
      !source.reorderViewRows ||
      table.table.settings?.tableType === "virtual" ||
      table.table.settings?.vtabModule ||
      interactionMode === "mobile"
    )
      return null
    const write = async (
      ids: string[],
      anchor: () => Promise<EidosFileViewRowPlacement | undefined>
    ) => {
      if (busy.current) return false
      busy.current = true
      try {
        const placement = await anchor()
        if (!placement || activeScope.current !== scope) return false
        const result = await source.reorderViewRows!(view.id, ids, placement)
        if (result.changed && activeScope.current === scope) {
          if (onSnapshot) {
            const snapshot = await source.getSnapshot()
            if (activeScope.current === scope) onSnapshot(snapshot)
          }
          if (activeScope.current === scope) refresh((value) => value + 1)
        }
        return result.changed && activeScope.current === scope
      } catch (error) {
        onError?.(error)
        return false
      } finally {
        busy.current = false
      }
    }
    return {
      viewId: view.id,
      place: (ids, placement) => write(ids, async () => placement),
      drop({ active, over }) {
        const target = over?.data.current
        if (!target?.cardEdge || target.parent !== active.data.current?.parent)
          return false
        if (target.rowId !== active.id)
          void write([String(active.id)], async () => ({
            position: target.cardEdge,
            anchorRowId: target.rowId,
          }))
        return true
      },
      follow(id, index) {
        const pending = focus.current
        if (!pending || pending.id !== id || pending.index !== index) return
        focus.current = null
        const doc = pending.handle.ownerDocument
        if (
          (!pending.handle.isConnected && doc.activeElement === doc.body) ||
          (doc.activeElement === pending.handle &&
            pending.handle.dataset.cardOrderHandle !== id)
        )
          pending.root
            .querySelector<HTMLElement>(
              `[data-card-order-handle="${CSS.escape(id)}"]`
            )
            ?.focus({ preventScroll: true })
      },
      step(row, index, after, handle) {
        if (busy.current || (!after && index === 0)) return
        const root = handle.closest<HTMLElement>(
          "[data-eidos-file-gallery-scroll],[data-eidos-file-kanban-scroll]"
        )
        if (root)
          focus.current = {
            id: String(row._id),
            index: index + (after ? 1 : -1),
            handle,
            root,
          }
        void write([String(row._id)], async () => {
          const field =
            view.type === "kanban"
              ? table.fields.find(
                  (f) => eidosFileFieldKey(f) === view.properties?.groupField
                )
              : undefined
          const value = field && row[field.tableColumnName]
          const groupQuery = field
            ? {
                ...query,
                filter: eidosFileViewGroupFilter(
                  query.filter,
                  eidosFileFieldKey(field),
                  value == null ? null : String(value)
                ),
              }
            : query
          const page = await source.getPage(
            table.table.id,
            after ? index : index - 1,
            2,
            groupQuery
          )
          const anchor = page.rows[after ? 1 : 0]
          if (!anchor || page.rows[after ? 0 : 1]?._id !== row._id) return
          return {
            position: after ? "after" : "before",
            anchorRowId: String(anchor._id),
          }
        })
      },
    }
  }, [
    capabilities?.mutate,
    disabled,
    interactionMode,
    onError,
    onSnapshot,
    scope,
    query,
    source,
    table,
    view,
  ])
  return { order, revision }
}

export function GalleryInsertionLine({
  rows,
  gap,
}: {
  rows: (EidosFileRow | undefined)[]
  gap: number
}) {
  const { active, over } = useDndContext()
  const target = over?.data.current
  if (
    !active ||
    target?.parent !== "gallery" ||
    !target.cardEdge ||
    target.rowId === String(active.id) ||
    active.data.current?.selectedIds?.has(target.rowId)
  )
    return null
  const index = rows.findIndex((row) => row && String(row._id) === target.rowId)
  if (index < 0) return null

  // Both sides of a gutter resolve to the same grid slot. Paint on the row
  // so the card's rounded overflow clip cannot cut off the line.
  const slot = index + (target.cardEdge === "after" ? 1 : 0)
  return (
    <span
      aria-hidden="true"
      data-card-insertion-line
      className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-primary"
      style={{
        gridColumn: `${Math.max(1, slot)} / span 1`,
        left: slot === 0 ? -gap / 2 : `calc(100% + ${gap / 2}px)`,
      }}
    />
  )
}

function Edge({
  rowId,
  parent,
  position,
  horizontal,
}: {
  rowId: string
  parent: string
  position: Position
  horizontal: boolean
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `edge:${rowId}:${position}`,
    data: { cardEdge: position, rowId, parent },
  })
  const { active } = useDndContext()
  const showLine = isOver && !active?.data.current?.selectedIds?.has(rowId)
  const before = position === "before"
  if (horizontal) {
    // Extend hit testing into the gutter for both bordered and cover-only cards.
    return (
      <span
        ref={setNodeRef}
        aria-hidden="true"
        data-card-drop-edge={position}
        className={`pointer-events-none absolute inset-y-0 z-10 ${before ? "-left-2 right-1/2" : "-right-2 left-1/2"}`}
      />
    )
  }
  return (
    <span
      ref={setNodeRef}
      data-card-insertion-line={showLine || undefined}
      aria-hidden="true"
      className={`pointer-events-none absolute z-10 ${before ? "inset-x-0 top-0 h-1/2 border-t-2" : "inset-x-0 bottom-0 h-1/2 border-b-2"} ${showLine ? "border-primary" : "border-transparent"}`}
    />
  )
}

export function EmptyGroupDrop({ parent }: { parent: string }) {
  const order = useContext(CardOrderContext)
  const { active } = useDndContext()
  const { setNodeRef, isOver } = useDroppable({
    id: `empty:${parent}`,
    data: { cardEdge: "end", parent },
    disabled: !order || !active,
  })
  return (
    <span
      aria-hidden="true"
      ref={setNodeRef}
      data-card-insertion-line={isOver || undefined}
      className={`pointer-events-none absolute inset-0 border-t-2 ${isOver ? "border-primary" : "border-transparent"}`}
    />
  )
}

export function CardDropEdges({
  id,
  parent,
  horizontal,
}: {
  id: string
  parent: string
  horizontal: boolean
}) {
  const { active } = useDndContext()
  if (
    !active ||
    active.id === id ||
    (horizontal && active.data.current?.parent !== parent)
  )
    return null
  return (
    <>
      {(["before", "after"] as const).map((position) => (
        <Edge
          key={position}
          rowId={id}
          parent={parent}
          position={position}
          horizontal={horizontal}
        />
      ))}
    </>
  )
}

export function useCardOrderKey(row: EidosFileRow, index: number | undefined) {
  const order = useContext(CardOrderContext)
  useLayoutEffect(() => {
    if (index !== undefined) order?.follow(String(row._id), index)
  }, [order, row._id, index])
  return useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (
        !order ||
        index === undefined ||
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        !event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        (event.key !== "ArrowUp" && event.key !== "ArrowDown")
      )
        return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat)
        order.step(row, index, event.key === "ArrowDown", event.currentTarget)
    },
    [order, row, index]
  )
}

export function useGalleryCardOrder({
  row,
  title,
  index,
  enabled,
}: {
  row: EidosFileRow
  title: string
  index: number
  enabled: boolean
}) {
  const { translate: t } = useEidosFileUI()
  const selection = useContext(GalleryOrderSelection)
  const id = String(row._id)
  const selectedIds = selection?.has(id) ? selection : undefined
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id,
    data: {
      parent: "gallery",
      name:
        selectedIds && selectedIds.size > 1
          ? t("{count} records", { count: selectedIds.size })
          : title,
      index,
      selectedIds,
    },
    disabled: !enabled,
  })
  const onKeyDown = useCardOrderKey(row, index)
  return {
    enabled,
    attributes,
    listeners,
    setNodeRef,
    isDragging,
    onKeyDown,
  }
}
