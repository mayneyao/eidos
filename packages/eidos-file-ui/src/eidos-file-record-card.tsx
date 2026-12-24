import { SelectOptionItem } from "./ui/select-option-item"
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type AriaRole,
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileViewInfo,
  FileEntry,
} from "@eidos.space/eidos-file"
import {
  decodeEidosFileValues,
  decodeEidosFileMultiSelectValues,
} from "@eidos.space/eidos-file"
import {
  CalendarDays,
  ChevronDown,
  Check,
  Eye,
  FileText,
  Folder,
  Minus,
  MoreHorizontal,
  MoveRight,
  Paperclip,
  Trash2,
} from "lucide-react"
import { useEidosFileUI, type EidosFileUIHost } from "./context"
import { Dialog } from "radix-ui"
import {
  CardOrderContext,
  CardDropEdges,
  useGalleryCardOrder,
} from "./card-row-order"
import {
  EidosFileEntryCoverSurface,
  EidosFileEntrySurface,
} from "./eidos-file-entry-surface"
import { cn } from "./lib/cn"
import { Button } from "./ui/primitives"
import {
  EidosFileRecordContextMenu,
  useMobileRecordHold,
} from "./eidos-file-record-actions"
import { useEidosFileUndo } from "./eidos-file-undo-scope"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu"

import {
  eidosFileOptionColor,
  eidosFileUrlDisplaysImage,
} from "./eidos-file-field-properties"
import { eidosFileFieldDisplayName } from "./eidos-file-field-visibility"
import {
  createEidosFileRecordCardLayout,
  layoutForCoverRow,
  isEidosFileRecordCoverField,
  selectEidosFileRecordCardFields,
  type EidosFileRecordCardFieldLayout,
  type EidosFileRecordCardLayout,
} from "./eidos-file-record-card-layout"
import {
  mobileRecordDate,
  spaceMobileDate,
  recordDisplayText,
  eidosFileRecordTitle,
} from "./eidos-file-record-format"
import { EidosFileUrlImageCoverSurface } from "./eidos-file-url-image-cover"
import {
  EIDOS_FILE_RECORD_CARD_TITLE_LINE_HEIGHT,
  eidosFileRecordCardFieldTextHeight,
  eidosFileRecordCardTitleHeight,
} from "./eidos-file-text-height"

const CARD_INTERACTIVE_TARGET =
  'button, a, input, select, textarea, summary, [role="button"], [role="menuitem"], [contenteditable="true"]'

function isCardInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(CARD_INTERACTIVE_TARGET) !== null
  )
}

export function EidosFileRecordCover({
  row,
  field,
  compact,
  fitContent,
  coverOnly = false,
  directoryName,
}: {
  row: EidosFileRow
  field: EidosFileFieldInfo
  compact: boolean
  fitContent: boolean
  coverOnly?: boolean
  directoryName?: string
}) {
  const value = row[field.tableColumnName]
  if (eidosFileUrlDisplaysImage(field)) {
    return (
      <div
        data-eidos-file-card-cover
        className={cn(
          "overflow-hidden",
          coverOnly
            ? "aspect-square w-full"
            : "border-b bg-gradient-to-br from-muted/40 to-muted",
          !coverOnly && (compact ? "h-28" : "h-36")
        )}
      >
        <EidosFileUrlImageCoverSurface
          uri={typeof value === "string" ? value : ""}
          altText={field.name}
          fitContent={fitContent}
          className={coverOnly ? "bg-transparent" : undefined}
        />
      </div>
    )
  }
  const entry = decodeEidosFileValues(value).at(0)

  return (
    <div
      data-eidos-file-card-cover
      className={cn(
        "overflow-hidden",
        coverOnly
          ? "aspect-square w-full"
          : "border-b bg-gradient-to-br from-muted/40 to-muted",
        !coverOnly && (compact ? "h-28" : "h-36")
      )}
    >
      {entry ? (
        <EidosFileEntryCoverSurface
          entry={entry}
          fitContent={fitContent}
          className={coverOnly ? "bg-transparent" : undefined}
        />
      ) : directoryName !== undefined ? (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-muted-foreground">
          <Folder aria-hidden="true" className="h-5 w-5" />
          <span className="w-full truncate text-[11px]" title={directoryName}>
            {directoryName}
          </span>
        </span>
      ) : null}
    </div>
  )
}

function CardFieldValue({
  mobile,
  layout,
  row,
  theme,
  translate,
  locale,
  timeZone,
  calendarTimeZoneData,
  cardWidth,
  compact,
}: {
  mobile: boolean
  layout: EidosFileRecordCardFieldLayout
  row: EidosFileRow
  theme: "dark" | "light"
  locale: string
  translate: EidosFileUIHost["translate"]
  timeZone?: string
  calendarTimeZoneData?: string | null
  cardWidth?: number
  compact: boolean
}) {
  const { field, optionByValue } = layout
  const value = row[field.tableColumnName]

  if (field.valueStatus === "unsupported-formula")
    return (
      <span className="text-muted-foreground">
        {translate("Requires a newer Eidos version")}
      </span>
    )

  if (field.type === "checkbox") {
    const checked = value === true || value === 1 || value === "1"
    return checked ? (
      <Check className="h-3.5 w-3.5 text-foreground" />
    ) : (
      <Minus className="h-3.5 w-3.5 text-muted-foreground" />
    )
  }
  if (field.type === "select") {
    const rawValue = typeof value === "string" ? value : ""
    if (!rawValue) {
      return <span className="text-muted-foreground">{translate("Empty")}</span>
    }
    const option = optionByValue?.get(rawValue)
    return (
      <span
        data-eidos-file-option-color={option?.color ?? "default"}
        className="max-w-full truncate rounded px-1.5 py-0.5 text-xs leading-4 text-foreground"
        style={{
          backgroundColor: eidosFileOptionColor(
            option?.color ?? "default",
            theme
          ),
        }}
      >
        {option?.value ?? rawValue}
      </span>
    )
  }
  if (field.type === "multi-select") {
    const values = decodeEidosFileMultiSelectValues(
      typeof value === "string" ? value : null
    )
    if (values.length === 0) {
      return <span className="text-muted-foreground">{translate("Empty")}</span>
    }
    return (
      <span className="flex min-w-0 flex-wrap gap-1">
        {values.slice(0, 3).map((id) => {
          const option = optionByValue?.get(id)
          return (
            <span
              key={id}
              data-eidos-file-option-color={option?.color ?? "default"}
              className="max-w-28 truncate rounded px-1.5 py-0.5 text-xs leading-4 text-foreground"
              style={{
                backgroundColor: eidosFileOptionColor(
                  option?.color ?? "default",
                  theme
                ),
              }}
            >
              {option?.value ?? id}
            </span>
          )
        })}
        {values.length > 3 ? (
          <span className="text-[11px] text-muted-foreground">
            +{values.length - 3}
          </span>
        ) : null}
      </span>
    )
  }
  if (field.type === "file") {
    const entries = decodeEidosFileValues(value)
    return entries.length > 0 ? (
      <span className="flex min-w-0 items-center gap-1 text-xs">
        <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
        <span className="truncate">{entries.at(0)?.name}</span>
        {entries.length > 1 ? (
          <span className="shrink-0 text-muted-foreground">
            +{entries.length - 1}
          </span>
        ) : null}
      </span>
    ) : (
      <span className="text-muted-foreground">{translate("Empty")}</span>
    )
  }

  const text =
    (mobile && field.type === "date"
      ? mobileRecordDate(value, locale)
      : null) ??
    recordDisplayText(
      row,
      field,
      translate,
      locale,
      timeZone,
      calendarTimeZoneData
    )
  const displayText = text === "Empty" ? translate("Empty") : text
  const textLayout =
    cardWidth && cardWidth > 0
      ? eidosFileRecordCardFieldTextHeight(displayText, cardWidth, compact)
      : null
  return (
    <span
      data-eidos-file-card-text
      className={cn(
        "line-clamp-2 break-words text-xs leading-4",
        text === "Empty" && "text-muted-foreground"
      )}
      style={textLayout ? { height: textLayout.height } : undefined}
      title={textLayout?.overflowing ? displayText : undefined}
    >
      {displayText}
    </span>
  )
}

const DropdownMoveItems = memo(function DropdownMoveItems({
  row,
  moveOptions,
  disabledMoveOptionId,
  moveDisabled,
  onMove,
}: {
  row: EidosFileRow
  moveOptions: Array<{ id: string; label: string; disabled?: boolean }>
  disabledMoveOptionId?: string
  moveDisabled?: boolean
  onMove: (row: EidosFileRow, targetId: string) => void
}) {
  return moveOptions.map((option) => (
    <DropdownMenuItem
      key={option.id}
      disabled={
        moveDisabled || option.disabled || option.id === disabledMoveOptionId
      }
      onSelect={() => onMove(row, option.id)}
    >
      {option.label}
    </DropdownMenuItem>
  ))
})

export const EidosFileRecordCard = memo(function EidosFileRecordCard({
  row,
  fields,
  view,
  layout: providedLayout,
  compact = false,
  fixedHeight,
  cardWidth,
  onOpen,
  onPreviewFile,
  onDelete,
  getActionRowIds,
  onDeleteRowIds,
  batchDeleteLimit,
  actionScope,
  moveOptions,
  disabledMoveOptionId,
  moveDisabled = false,
  onMove,
  role,
  positionInSet,
  setSize,
  focused = false,
  selected = false,
}: {
  row: EidosFileRow
  fields: EidosFileFieldInfo[]
  view: EidosFileViewInfo
  layout?: EidosFileRecordCardLayout
  compact?: boolean
  fixedHeight?: number
  cardWidth?: number
  onOpen: (row: EidosFileRow) => void
  onPreviewFile?: (row: EidosFileRow, entry: FileEntry) => void
  onDelete?: (row: EidosFileRow) => void
  /** Resolve current selection only when an action menu opens. */
  getActionRowIds?: (row: EidosFileRow) => readonly string[]
  onDeleteRowIds?: (row: EidosFileRow, rowIds: readonly string[]) => void
  batchDeleteLimit?: number
  actionScope?: object
  moveOptions?: Array<{
    id: string
    label: string
    disabled?: boolean
    color?: string
  }>
  disabledMoveOptionId?: string
  moveDisabled?: boolean
  onMove?: (row: EidosFileRow, targetId: string) => void
  role?: AriaRole
  positionInSet?: number
  setSize?: number
  focused?: boolean
  /** Gallery multi-selection, independent of the record opened in the sidebar. */
  selected?: boolean
}) {
  const baseLayout =
    providedLayout ?? createEidosFileRecordCardLayout(fields, view, compact)
  const {
    themeName: theme,
    locale,
    timeZone,
    translate: t,
    interactionMode,
    calendarTimeZoneData,
    directoryCoverFieldId,
  } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const mobileBoard = mobile && view.type === "kanban"
  const layout =
    view.type === "kanban" && view.properties?.collapseEmptyCovers !== false
      ? layoutForCoverRow(baseLayout, [row], directoryCoverFieldId)
      : baseLayout
  const undo = useEidosFileUndo()
  const [actionRowIds, setActionRowIds] = useState<readonly string[]>([])
  const deleteLimitHintId = useId()
  const capturedActionScope = useRef(actionScope)
  const multipleActions = actionRowIds.length > 1
  const deleteLimitExceeded =
    batchDeleteLimit !== undefined && actionRowIds.length > batchDeleteLimit
  const captureActionTarget = () => {
    capturedActionScope.current = actionScope
    const ids = getActionRowIds?.(row)
    setActionRowIds(
      ids?.includes(String(row._id)) ? [...new Set(ids)] : [String(row._id)]
    )
  }
  const mobileGallery = mobile && view.type === "gallery"
  const quietKanbanSurface = view.type === "kanban"
  const uniformFields =
    !mobileGallery && (view.type === "gallery" || fixedHeight !== undefined)
  const shownFields = uniformFields
    ? layout.fields.slice(0, layout.fieldLimit)
    : selectEidosFileRecordCardFields(layout, row)
  const autoCover =
    mobileBoard && view.properties?.coverField == null
      ? shownFields.find(
          ({ field }) =>
            isEidosFileRecordCoverField(field) &&
            (field.type !== "file" ||
              decodeEidosFileValues(
                row[field.tableColumnName]
              )[0]?.mediaType.startsWith("image/"))
        )?.field
      : undefined
  const cover = layout.coverField ?? autoCover
  const boardDate = mobileBoard
    ? shownFields.find(
        ({ field }) => field.type === "date" && row[field.tableColumnName]
      )?.field
    : undefined
  const boardMove = mobileBoard && !!onMove && !!moveOptions?.length
  const visibleFields =
    autoCover || boardDate
      ? shownFields.filter(
          ({ field }) => field !== autoCover && field !== boardDate
        )
      : shownFields
  const title = eidosFileRecordTitle(row, fields)
  const directoryName =
    view.type === "gallery" &&
    layout.coverField?.id &&
    layout.coverField.id === directoryCoverFieldId &&
    row[layout.coverField.tableColumnName] === "[]"
      ? title
      : undefined
  const titleLayout = useMemo(
    () =>
      !mobileGallery && cardWidth && cardWidth > 0
        ? eidosFileRecordCardTitleHeight(title, cardWidth, compact)
        : null,
    [cardWidth, compact, title, mobileGallery]
  )
  const [showSecondary, setShowSecondary] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  useEffect(() => setActionsOpen(false), [actionScope])
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const suppressPointerOpenRef = useRef(false)
  const galleryDragStartedRef = useRef(false)
  const hold = useMobileRecordHold(row._id, actionScope, () => {
    suppressPointerOpenRef.current = true
    setShowSecondary(false)
    setActionsOpen(true)
  })
  const openFromCard = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        isCardInteractiveTarget(event.target)
      ) {
        return
      }
      if (suppressPointerOpenRef.current) {
        suppressPointerOpenRef.current = false
        return
      }
      if (view.type === "gallery" && galleryDragStartedRef.current) {
        galleryDragStartedRef.current = false
        return
      }
      onOpen(row)
    },
    [onOpen, row, view.type]
  )
  const trackPointerStart = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || isCardInteractiveTarget(event.target)) return
      pointerStartRef.current = { x: event.clientX, y: event.clientY }
      suppressPointerOpenRef.current = false
      galleryDragStartedRef.current = false
    },
    []
  )
  const trackPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const start = pointerStartRef.current
      if (!start) return
      if (
        Math.abs(event.clientX - start.x) >= 6 ||
        Math.abs(event.clientY - start.y) >= 6
      ) {
        suppressPointerOpenRef.current = true
      }
    },
    []
  )

  const entry =
    layout.coverField?.type === "file"
      ? decodeEidosFileValues(row[layout.coverField.tableColumnName]).at(0)
      : undefined
  const order = useContext(CardOrderContext)
  const gallery = view.type === "gallery"
  const galleryOrder = useGalleryCardOrder({
    row,
    index: Math.max(0, (positionInSet ?? 1) - 1),
    title,
    enabled:
      gallery &&
      positionInSet !== undefined &&
      order?.viewId === view.id &&
      !moveDisabled,
  })
  const {
    role: _galleryDragRole,
    tabIndex: _galleryDragTabIndex,
    ...galleryDragAttributes
  } = galleryOrder.attributes
  useEffect(() => {
    if (galleryOrder.isDragging) galleryDragStartedRef.current = true
  }, [galleryOrder.isDragging])
  // Exclude toolbar actions and portalled previews. In cover-only mode the
  // preview button fills the entire card, so it must also allow a drag.
  const canStartGalleryDrag = (card: HTMLElement, target: EventTarget) =>
    galleryOrder.enabled &&
    target instanceof Node &&
    card.contains(target) &&
    (layout.coverOnly || !isCardInteractiveTarget(target))
  const galleryDragEvents = {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      if (canStartGalleryDrag(event.currentTarget, event.target))
        galleryOrder.listeners?.onPointerDown?.(event)
    },
    onDragStart(event: React.DragEvent<HTMLElement>) {
      if (canStartGalleryDrag(event.currentTarget, event.target))
        event.preventDefault()
    },
  }
  const hiddenDesktopGalleryActions = gallery && !mobile
  const orderControls = order?.viewId === view.id && !moveDisabled && (
    <CardDropEdges
      id={String(row._id)}
      parent={gallery ? "gallery" : disabledMoveOptionId!}
      horizontal={gallery}
    />
  )
  const withContextMenu = (card: ReactElement) => (
    <EidosFileRecordContextMenu
      row={row}
      onOpen={onOpen}
      onDelete={onDelete}
      getActionRowIds={getActionRowIds}
      actionScope={actionScope}
      onDeleteRowIds={
        onDeleteRowIds ? (ids) => onDeleteRowIds(row, ids) : undefined
      }
      batchDeleteLimit={batchDeleteLimit}
      extraActions={() => [
        ...(entry && onPreviewFile
          ? [
              {
                id: "view/preview-file",
                title: t("Preview"),
                icon: <Eye className="h-3.5 w-3.5" />,
                group: "record" as const,
                run: () => onPreviewFile(row, entry),
              },
            ]
          : []),
        ...(onMove && moveOptions?.length
          ? [
              {
                id: "view/move",
                title: t("Move to"),
                icon: <MoveRight className="h-3.5 w-3.5" />,
                group: "record" as const,
                disabled: moveDisabled,
                run: () => {},
                children: () =>
                  moveOptions.map((option) => ({
                    id: `view/move/${option.id}`,
                    title: option.label,
                    icon: null,
                    group: "record" as const,
                    disabled:
                      option.disabled || option.id === disabledMoveOptionId,
                    run: () => onMove(row, option.id),
                  })),
              },
            ]
          : []),
      ]}
    >
      {card}
    </EidosFileRecordContextMenu>
  )

  if (view.type === "gallery" && layout.coverOnly) {
    return withContextMenu(
      <article
        ref={galleryOrder.setNodeRef}
        {...(galleryOrder.enabled ? galleryDragAttributes : {})}
        role={role}
        tabIndex={galleryOrder.enabled ? 0 : undefined}
        aria-posinset={role === "listitem" ? positionInSet : undefined}
        aria-setsize={role === "listitem" ? setSize : undefined}
        aria-current={focused ? "true" : undefined}
        data-eidos-file-selected={selected ? "true" : undefined}
        aria-description={selected ? t("Selected") : undefined}
        data-eidos-file-row-id={String(row._id)}
        data-eidos-file-card-surface="cover-only"
        data-card-order-handle={
          galleryOrder.enabled ? String(row._id) : undefined
        }
        data-eidos-file-card-dragging={
          galleryOrder.isDragging ? "true" : undefined
        }
        className={cn(
          "group/card relative min-w-0 overflow-hidden rounded-sm",
          galleryOrder.enabled &&
            "select-none [&>button:disabled]:pointer-events-none",
          selected && "ring-2 ring-ring ring-offset-2 ring-offset-background",
          focused && "ring-2 ring-ring/45 ring-offset-2 ring-offset-background"
        )}
        {...galleryDragEvents}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return
          galleryOrder.onKeyDown(event)
          if (!event.defaultPrevented)
            galleryOrder.listeners?.onKeyDown?.(event)
        }}
      >
        {entry ? (
          <EidosFileEntrySurface
            entry={entry}
            presentation="cover"
            fitContent={layout.fitContent}
            onPreview={
              onPreviewFile ? (entry) => onPreviewFile(row, entry) : undefined
            }
          />
        ) : (
          <button
            type="button"
            className="block aspect-square w-full cursor-pointer overflow-hidden bg-transparent p-0 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={t("Open {title}", { title })}
            onClick={() => onOpen(row)}
          >
            {layout.coverField ? (
              <EidosFileRecordCover
                row={row}
                field={layout.coverField}
                compact={compact}
                fitContent={layout.fitContent}
                directoryName={directoryName}
                coverOnly
              />
            ) : (
              <span
                aria-hidden="true"
                className="flex aspect-square items-center justify-center text-muted-foreground"
              >
                <Paperclip className="h-6 w-6" />
              </span>
            )}
          </button>
        )}
        {selected ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-ring/15"
          />
        ) : null}
        {orderControls}
      </article>
    )
  }

  const card = (
    <article
      ref={galleryOrder.setNodeRef}
      {...(galleryOrder.enabled ? galleryDragAttributes : {})}
      className={cn(
        "group/card relative overflow-hidden border bg-card text-card-foreground outline-hidden transition-[background-color,border-color,box-shadow]",
        quietKanbanSurface
          ? "rounded-md border-border/50 shadow-none hover:border-border"
          : "rounded-lg shadow-xs hover:shadow-sm",
        role === "listitem" && "cursor-pointer",
        galleryOrder.enabled && "select-none",
        focused &&
          (quietKanbanSurface
            ? "outline-solid outline-2 -outline-offset-2 outline-ring/45"
            : "border-ring ring-2 ring-ring/45 ring-offset-2 ring-offset-background"),
        selected && "border-ring bg-accent/50",
        selected &&
          (quietKanbanSurface
            ? "outline-solid outline-2 -outline-offset-2 outline-ring"
            : "ring-2 ring-ring")
      )}
      style={fixedHeight !== undefined ? { height: fixedHeight } : undefined}
      aria-current={focused ? "true" : undefined}
      data-eidos-file-selected={selected ? "true" : undefined}
      aria-description={selected ? t("Selected") : undefined}
      aria-posinset={role === "listitem" ? positionInSet : undefined}
      aria-setsize={role === "listitem" ? setSize : undefined}
      data-eidos-file-row-id={String(row._id)}
      data-eidos-file-card-surface={quietKanbanSurface ? "quiet" : "outlined"}
      data-mobile-board-card={mobileBoard || undefined}
      data-board-move={boardMove || undefined}
      data-mobile-gallery-card={mobileGallery ? "true" : undefined}
      role={role}
      tabIndex={galleryOrder.enabled ? 0 : undefined}
      data-card-order-handle={
        galleryOrder.enabled ? String(row._id) : undefined
      }
      data-eidos-file-card-dragging={
        galleryOrder.isDragging ? "true" : undefined
      }
      onClick={openFromCard}
      onDragStart={galleryDragEvents.onDragStart}
      onContextMenu={
        mobileGallery
          ? (event) => {
              if (isCardInteractiveTarget(event.target)) return
              event.preventDefault()
              if (!suppressPointerOpenRef.current || !pointerStartRef.current)
                hold.show()
            }
          : undefined
      }
      onPointerDown={(event) => {
        trackPointerStart(event)
        if (mobileGallery && !isCardInteractiveTarget(event.target))
          hold.start(event)
        galleryDragEvents.onPointerDown(event)
      }}
      onKeyDown={(event) => {
        galleryOrder.onKeyDown(event)
        if (!event.defaultPrevented) galleryOrder.listeners?.onKeyDown?.(event)
      }}
      onPointerMove={(event) => {
        trackPointerMove(event)
        if (suppressPointerOpenRef.current) hold.cancel()
      }}
      onPointerUp={() => {
        hold.cancel()
        pointerStartRef.current = null
      }}
      onPointerCancel={() => {
        hold.cancel()
        pointerStartRef.current = null
        suppressPointerOpenRef.current = false
      }}
    >
      {cover ? (
        <EidosFileRecordCover
          row={row}
          field={cover}
          compact={compact}
          fitContent={
            mobileGallery &&
            view.properties?.coverFit == null &&
            view.properties?.fitContent == null
              ? false
              : layout.fitContent
          }
          directoryName={directoryName}
        />
      ) : null}
      <div
        data-eidos-file-card-body
        className={cn("grid gap-3", compact ? "p-3" : "p-4")}
      >
        <span
          data-eidos-file-card-actions
          className={cn(
            "pointer-events-none absolute right-2 top-2 z-10 flex items-center gap-0.5 rounded-md border border-border/70 bg-card/95 p-0.5 opacity-0 transition-opacity",
            !gallery &&
              "group-hover/card:pointer-events-auto group-hover/card:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100",
            (actionsOpen || mobile) && "pointer-events-auto opacity-100",
            mobile && "right-1 top-1"
          )}
        >
          {mobile ? (
            <Button
              aria-label={t("More actions for {title}", { title })}
              className="min-h-11 min-w-11"
              variant="ghost"
              onClick={() => {
                setShowSecondary(false)
                setActionsOpen(true)
              }}
            >
              {boardMove ? (
                <>
                  {t("Move card")}
                  <ChevronDown size={14} />
                </>
              ) : (
                <MoreHorizontal />
              )}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                aria-label={t("Open {title}", { title })}
                tabIndex={hiddenDesktopGalleryActions ? -1 : undefined}
                onClick={() => onOpen(row)}
              >
                <Eye className="h-3.5 w-3.5" />
              </Button>
              {onDelete || onDeleteRowIds || (onMove && moveOptions?.length) ? (
                <DropdownMenu
                  open={actionsOpen}
                  onOpenChange={(open) => {
                    if (open) captureActionTarget()
                    setActionsOpen(open)
                  }}
                >
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      aria-label={t("More actions for {title}", { title })}
                      tabIndex={hiddenDesktopGalleryActions ? -1 : undefined}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="w-52"
                    aria-describedby={
                      deleteLimitExceeded ? deleteLimitHintId : undefined
                    }
                    onCloseAutoFocus={undo?.onCloseAutoFocus}
                  >
                    {!multipleActions ? (
                      <DropdownMenuItem onSelect={() => onOpen(row)}>
                        <Eye className="size-4" />
                        {t("Open details")}
                      </DropdownMenuItem>
                    ) : null}
                    {!multipleActions && onMove && moveOptions?.length ? (
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <MoveRight className="size-4" />
                          {t("Move to")}
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-52">
                          <DropdownMoveItems
                            row={row}
                            moveOptions={moveOptions}
                            disabledMoveOptionId={disabledMoveOptionId}
                            moveDisabled={moveDisabled}
                            onMove={onMove}
                          />
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    ) : null}
                    {onDelete || onDeleteRowIds ? (
                      <>
                        {!multipleActions && onMove && moveOptions?.length ? (
                          <DropdownMenuSeparator />
                        ) : null}
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          disabled={
                            multipleActions
                              ? !onDeleteRowIds || deleteLimitExceeded
                              : !onDelete
                          }
                          onSelect={() => {
                            if (capturedActionScope.current !== actionScope)
                              return
                            if (multipleActions)
                              onDeleteRowIds?.(row, actionRowIds)
                            else onDelete?.(row)
                          }}
                        >
                          <Trash2 className="size-4" />
                          {multipleActions
                            ? t("Delete {count} records", {
                                count: actionRowIds.length,
                              })
                            : t("Delete record")}
                        </DropdownMenuItem>
                        {deleteLimitExceeded ? (
                          <p
                            id={deleteLimitHintId}
                            className="px-2 pb-1 text-xs text-muted-foreground"
                          >
                            {t("Select {count} or fewer records to delete", {
                              count: batchDeleteLimit,
                            })}
                          </p>
                        ) : null}
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </>
          )}
        </span>
        <div className="flex min-w-0 items-start gap-2">
          {quietKanbanSurface || mobileGallery ? null : (
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <h3
            className={cn(
              "line-clamp-3 min-w-0 flex-1 break-words text-sm font-medium leading-5",
              mobile &&
                !boardMove &&
                (!cover || mobileGallery || mobileBoard) &&
                "pr-12"
            )}
            style={
              titleLayout
                ? {
                    height: titleLayout.height,
                    maxHeight: EIDOS_FILE_RECORD_CARD_TITLE_LINE_HEIGHT * 3,
                  }
                : undefined
            }
            title={titleLayout?.overflowing ? title : undefined}
          >
            {title}
          </h3>
        </div>
        {visibleFields.length > 0 ? (
          <div className="grid gap-2">
            {visibleFields.map((fieldLayout) => (
              <div
                data-eidos-file-card-field
                data-gallery-select={
                  (mobileGallery && fieldLayout.field.type === "select") ||
                  undefined
                }
                data-board-subtitle={
                  (mobileBoard &&
                    visibleFields.length === 1 &&
                    fieldLayout.field.type === "text") ||
                  undefined
                }
                key={fieldLayout.field.tableColumnName}
                className="grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-2 text-xs"
              >
                <span
                  className="truncate text-xs leading-4 text-muted-foreground"
                  title={eidosFileFieldDisplayName(fieldLayout.field)}
                >
                  {eidosFileFieldDisplayName(fieldLayout.field)}
                </span>
                <span
                  className={cn(
                    "min-w-0",
                    fixedHeight !== undefined &&
                      cardWidth === undefined &&
                      "block max-h-6 truncate overflow-hidden"
                  )}
                >
                  <CardFieldValue
                    mobile={mobile}
                    layout={fieldLayout}
                    row={row}
                    theme={theme}
                    translate={t}
                    locale={locale}
                    timeZone={timeZone}
                    calendarTimeZoneData={calendarTimeZoneData}
                    cardWidth={mobileGallery ? undefined : cardWidth}
                    compact={compact}
                  />
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {mobileBoard && (boardDate || boardMove) && (
        <div className="mobile-board-footer">
          {boardDate && (
            <span aria-label={eidosFileFieldDisplayName(boardDate)}>
              <CalendarDays size={15} />
              {spaceMobileDate(
                mobileRecordDate(row[boardDate.tableColumnName], locale) ??
                  recordDisplayText(
                    row,
                    boardDate,
                    t,
                    locale,
                    timeZone,
                    calendarTimeZoneData
                  ),
                locale
              )}
            </span>
          )}
        </div>
      )}
      {orderControls}
    </article>
  )

  return (
    <>
      {withContextMenu(card)}
      {mobile && (
        <Dialog.Root open={actionsOpen} onOpenChange={setActionsOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="eidos-mobile-cell-backdrop" />
            <Dialog.Content
              data-eidos-file-root=""
              data-theme={theme}
              className="eidos-file-root eidos-mobile-cell-sheet eidos-mobile-calendar-menu"
              aria-describedby={undefined}
            >
              <div className="eidos-mobile-sheet-handle" aria-hidden="true" />
              <header>
                <Dialog.Title>
                  {boardMove && !showSecondary ? t("Move to") + " · " : ""}
                  {title}
                </Dialog.Title>
                {boardMove && (
                  <button
                    className="mobile-board-secondary"
                    aria-label={
                      showSecondary
                        ? t("Move to")
                        : t("More actions for {title}", { title })
                    }
                    onClick={() => setShowSecondary(!showSecondary)}
                  >
                    {showSecondary ? (
                      <MoveRight size={19} />
                    ) : (
                      <MoreHorizontal size={20} />
                    )}
                  </button>
                )}
                <Dialog.Close aria-label={t("Close")}>×</Dialog.Close>
              </header>
              {(!boardMove || showSecondary) && (
                <button
                  onClick={() => {
                    setActionsOpen(false)
                    onOpen(row)
                  }}
                >
                  {t("Open details")}
                </button>
              )}
              {!showSecondary && onMove && moveOptions?.length ? (
                <>
                  {!boardMove && <p>{t("Move to")}</p>}
                  {moveOptions.map((option) => (
                    <button
                      key={option.id}
                      className={boardMove ? "mobile-board-target" : undefined}
                      aria-current={
                        option.id === disabledMoveOptionId || undefined
                      }
                      disabled={
                        moveDisabled ||
                        option.disabled ||
                        option.id === disabledMoveOptionId
                      }
                      onClick={() => {
                        setActionsOpen(false)
                        onMove(row, option.id)
                      }}
                    >
                      {boardMove ? (
                        <>
                          <span className="mobile-record-status">
                            <SelectOptionItem
                              option={{
                                name: option.label,
                                color: option.color ?? "default",
                              }}
                            />
                          </span>
                          {option.id === disabledMoveOptionId && (
                            <Check size={18} />
                          )}
                        </>
                      ) : (
                        option.label
                      )}
                    </button>
                  ))}
                </>
              ) : null}
              {onDelete && (!boardMove || showSecondary) && (
                <button
                  className="text-destructive"
                  onClick={() => {
                    setActionsOpen(false)
                    onDelete(row)
                  }}
                >
                  {t("Delete record")}
                </button>
              )}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </>
  )
})
