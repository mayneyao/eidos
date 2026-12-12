"use client"

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  rectIntersection,
  pointerWithin,
  type CollisionDetection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragCancelEvent,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"

import { cn } from "../lib/cn"
import { useEidosFileUI } from "../context"

export type { DragEndEvent } from "@dnd-kit/core"

export type Status = {
  id: string
  name: string
  color: string
}

export type KanbanBoardProps = {
  id: Status["id"]
  children: ReactNode
  className?: string
  style?: React.CSSProperties
  role?: React.AriaRole
  "aria-label"?: string
}

export const KanbanBoard = ({
  id,
  children,
  className,
  style,
  role,
  "aria-label": ariaLabel,
}: KanbanBoardProps) => {
  const { isOver, setNodeRef } = useDroppable({ id })

  return (
    <div
      className={cn(
        "flex h-full min-h-40 flex-col gap-3 rounded-xl p-2 text-xs transition-[box-shadow,background-color] motion-reduce:transition-none",
        isOver && "ring-1 ring-primary/30",
        className
      )}
      style={style}
      role={role}
      aria-label={ariaLabel}
      ref={setNodeRef}
    >
      {children}
    </div>
  )
}

export type KanbanCardProps = {
  id: string
  name: string
  index: number
  parent: string
  children?: ReactNode
  className?: string
  disabled?: boolean
  selectedIds?: ReadonlySet<string>
  onOrderKeyDown?: React.KeyboardEventHandler<HTMLDivElement>
}

interface KanbanFeedbackStore {
  getLastMovedId: () => string | null
  setLastMovedId: (id: string | null) => void
  subscribe: (listener: () => void) => () => void
}

function createKanbanFeedbackStore(): KanbanFeedbackStore {
  let lastMovedId: string | null = null
  const listeners = new Set<() => void>()

  return {
    getLastMovedId: () => lastMovedId,
    setLastMovedId: (id) => {
      if (lastMovedId === id) return
      lastMovedId = id
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const fallbackKanbanFeedbackStore = createKanbanFeedbackStore()
const KanbanFeedbackContext = React.createContext<KanbanFeedbackStore>(
  fallbackKanbanFeedbackStore
)

const INTERACTIVE_DRAG_TARGET =
  'button, a, input, select, textarea, [role="button"], [role="menuitem"], [contenteditable="true"]'

function isNestedInteractiveTarget(
  target: EventTarget | null,
  currentTarget: HTMLElement
): boolean {
  if (!(target instanceof Element)) return false
  const interactive = target.closest(INTERACTIVE_DRAG_TARGET)
  return interactive !== null && interactive !== currentTarget
}

export const KanbanCard = ({
  id,
  name,
  index,
  parent,
  children,
  className,
  disabled = false,
  onOrderKeyDown,
  selectedIds,
}: KanbanCardProps) => {
  const { interactionMode } = useEidosFileUI()
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id,
    data: { index, name, parent, selectedIds },
    disabled: disabled || interactionMode === "mobile",
  })
  const feedbackStore = React.useContext(KanbanFeedbackContext)
  const subscribe = useCallback(
    (listener: () => void) => feedbackStore.subscribe(listener),
    [feedbackStore]
  )
  const getSnapshot = useCallback(
    () => feedbackStore.getLastMovedId() === id,
    [feedbackStore, id]
  )
  const isRecentlyMoved = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => false
  )

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-xs",
        "transition-[box-shadow,opacity] duration-150 ease-out hover:shadow-sm motion-reduce:transition-none",
        disabled || interactionMode === "mobile"
          ? "cursor-default"
          : "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-45",
        isRecentlyMoved && "ring-1 ring-ring/30",
        className
      )}
      data-draggable-id={id}
      data-card-order-handle={id}
      onPointerDownCapture={(event) => {
        if (isNestedInteractiveTarget(event.target, event.currentTarget)) {
          event.stopPropagation()
        }
      }}
      onKeyDownCapture={(event) => {
        if (event.target === event.currentTarget) onOrderKeyDown?.(event)
        if (isNestedInteractiveTarget(event.target, event.currentTarget)) {
          event.stopPropagation()
        }
      }}
      {...(interactionMode === "mobile" ? {} : listeners)}
      {...(interactionMode === "mobile" ? {} : attributes)}
      ref={setNodeRef}
    >
      {children ?? <p className="m-0 font-medium text-sm p-3">{name}</p>}
    </div>
  )
}

export type KanbanCardsProps = {
  children: ReactNode
  className?: string
  ref?: React.RefObject<HTMLDivElement>
}

// support ref
export const KanbanCards = React.forwardRef<HTMLDivElement, KanbanCardsProps>(
  ({ children, className }, ref) => (
    <div className={cn("flex flex-1 flex-col gap-[16px]", className)} ref={ref}>
      {children}
    </div>
  )
)

export type KanbanHeaderProps =
  | {
      children: ReactNode
    }
  | {
      name: Status["name"]
      color: Status["color"]
      className?: string
    }

export const KanbanHeader = (props: KanbanHeaderProps) =>
  "children" in props ? (
    props.children
  ) : (
    <div className={cn("flex shrink-0 items-center gap-2", props.className)}>
      <div
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: props.color }}
      />
      <p className="m-0 font-semibold text-sm">{props.name}</p>
    </div>
  )

export type KanbanProviderProps = {
  children: ReactNode
  onDragEnd: (event: DragEndEvent) => void
  onDragStart?: (event: DragStartEvent) => void
  onDragCancel?: (event: DragCancelEvent) => void
  className?: string
  longPressToDrag?: boolean
}

const cardCollision: CollisionDetection = (args) => {
  const hits = args.pointerCoordinates
    ? pointerWithin(args)
    : rectIntersection(args)
  const edge = hits.find(
    (hit) => hit.data?.droppableContainer.data.current?.cardEdge
  )
  if (edge) return [edge]
  const pointer = args.pointerCoordinates
  const group = hits.find(
    (hit) =>
      hit.data?.droppableContainer.node.current?.getAttribute("role") ===
      "region"
  )
  if (pointer && group && group.id !== args.active.data.current?.parent) {
    // The gaps between virtual cards and the trailing column whitespace
    // belong to the nearest visible insertion boundary in that column.
    let nearest: { id: string | number; distance: number } | undefined
    const viewport = group.data?.droppableContainer.node.current
      ?.querySelector("[data-eidos-file-kanban-column-scroll]")
      ?.getBoundingClientRect()
    for (const container of args.droppableContainers) {
      const data = container.data.current
      if (data?.parent !== group.id || !data.cardEdge) continue
      const rect = args.droppableRects.get(container.id)
      if (!rect) continue
      const y = data.cardEdge === "after" ? rect.bottom : rect.top
      if (viewport && (y < viewport.top - 1 || y > viewport.bottom + 1))
        continue
      const distance = Math.abs(y - pointer.y)
      if (!nearest || distance < nearest.distance)
        nearest = { id: container.id, distance }
    }
    if (nearest) return [{ id: nearest.id }]
  }
  if (group) return [group]
  return rectIntersection({
    ...args,
    droppableContainers: args.droppableContainers.filter(
      (c) => !c.data.current?.cardEdge
    ),
  })
}

export const KanbanProvider = ({
  children,
  onDragEnd,
  onDragStart,
  onDragCancel,
  className,
  longPressToDrag = false,
}: KanbanProviderProps) => {
  const [activeLabel, setActiveLabel] = useState<string | null>(null)
  const feedbackStoreRef = useRef<KanbanFeedbackStore | null>(null)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  if (!feedbackStoreRef.current) {
    feedbackStoreRef.current = createKanbanFeedbackStore()
  }
  const feedbackStore = feedbackStoreRef.current
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: longPressToDrag
        ? { delay: 300, tolerance: 8 }
        : { distance: 6 },
    }),
    useSensor(KeyboardSensor)
  )

  useEffect(
    () => () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    },
    []
  )

  const showMovedFeedback = useCallback(
    (id: string | null) => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current)
        feedbackTimerRef.current = null
      }
      feedbackStore.setLastMovedId(id)
      if (id) {
        feedbackTimerRef.current = setTimeout(() => {
          feedbackStore.setLastMovedId(null)
          feedbackTimerRef.current = null
        }, 1000)
      }
    },
    [feedbackStore]
  )

  return (
    <DndContext
      collisionDetection={cardCollision}
      sensors={sensors}
      onDragEnd={(event) => {
        setActiveLabel(null)
        const sourceParent = event.active.data.current?.parent
        const targetParent = event.over?.id.toString()
        showMovedFeedback(
          targetParent !== undefined && targetParent !== sourceParent
            ? event.active.id.toString()
            : null
        )
        onDragEnd(event)
      }}
      onDragCancel={(event) => {
        setActiveLabel(null)
        onDragCancel?.(event)
      }}
      onDragStart={(event) => {
        const label = event.active.data.current?.name
        setActiveLabel(
          typeof label === "string" ? label : event.active.id.toString()
        )
        onDragStart?.(event)
      }}
    >
      <KanbanFeedbackContext.Provider value={feedbackStore}>
        <div
          className={cn(
            "grid w-full auto-cols-fr grid-flow-col gap-4",
            className
          )}
        >
          {children}
        </div>
      </KanbanFeedbackContext.Provider>
      <DragOverlay dropAnimation={null}>
        {activeLabel ? (
          <div
            className="max-w-80 cursor-grabbing overflow-hidden rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-card-foreground shadow-lg"
            aria-hidden="true"
          >
            <span className="block truncate">{activeLabel}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}
