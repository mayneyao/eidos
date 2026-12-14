import {
  CornerDownRight,
  Ellipsis,
  Pencil,
  ArrowUpToLine,
  ListEnd,
  GripVertical,
  LoaderCircle,
  Paperclip,
  Trash2,
} from "lucide-react"
import { splitReferences } from "../agent-references"
import type { PiAttachment, PiImage } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"
import { useState, useLayoutEffect, useRef } from "react"
import { createPortal } from "react-dom"
import {
  navigateMenu,
  trackMenuPointer,
  useContextMenuPosition,
} from "../../menu-navigation"

export interface QueueItem {
  id: string
  session: string | null
  text: string
  attachment?: PiAttachment
  images?: PiImage[]
  imageSize?: number
}

export function AgentQueue({
  shortcut,
  items,
  steering,
  active,
  paused,
  disabled,
  editing,
  onEdit,
  onRemove,
  onSend,
  onMove,
  onSorting,
}: {
  items: QueueItem[]
  shortcut?: string
  steering?: string
  active: boolean
  paused: boolean
  disabled: boolean
  editing?: string
  onEdit: (item: QueueItem) => void
  onRemove: (id: string) => void
  onSend: (item: QueueItem) => void
  onMove: (id: string, target: string) => void
  onSorting: (sorting: boolean) => void
}) {
  const { t } = useEidosLiteI18n()
  const [more, setMore] = useState<{
    id: string
    trigger: HTMLButtonElement
    x: number
    y: number
  }>()
  const menu = useRef<HTMLDivElement>(null)
  useContextMenuPosition(menu, more ?? null)
  useLayoutEffect(() => {
    if (!more) return
    const close = () => setMore(undefined)
    const outside = (e: Event) => {
      if (
        e.target instanceof Node &&
        !menu.current?.contains(e.target) &&
        !more.trigger.contains(e.target)
      )
        close()
    }
    menu.current?.querySelector("button")?.focus({ preventScroll: true })
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside)
    window.addEventListener("blur", close)
    window.addEventListener("resize", close)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside)
      window.removeEventListener("blur", close)
      window.removeEventListener("resize", close)
    }
  }, [more])
  const [expanded, setExpanded] = useState(false)
  const [drag, setDrag] = useState<{ id: string; keyboard: boolean }>()
  const [slot, setSlot] = useState<number>()
  const rows = expanded ? items : items.slice(0, 3)
  const sortable = items.length > 1 && !editing && !steering
  const from = rows.findIndex((row) => row.id === drag?.id)
  const sorting = sortable && from >= 0
  function cancel() {
    setDrag(undefined)
    setSlot(undefined)
  }
  useLayoutEffect(() => {
    if (!sorting) {
      if (drag) cancel()
      return
    }
    onSorting(true)
    return () => onSorting(false)
  }, [sorting, onSorting, drag])
  function finish(position: number) {
    const target = rows[position]
    if (sorting && drag && target && target.id !== drag.id)
      onMove(drag.id, target.id)
    cancel()
  }
  function insertion(e: React.DragEvent<HTMLDivElement>, index: number) {
    const rect = e.currentTarget.getBoundingClientRect()
    const boundary = index + Number(e.clientY >= rect.top + rect.height / 2)
    return boundary > from ? boundary - 1 : boundary
  }
  const hint = t("Drag to reorder; Space to pick up, arrows to move")
  const first = items.find((item) => !item.text.startsWith("/"))
  return (
    <section
      onScroll={() => setMore(undefined)}
      className="pi-queue"
      aria-label={t("Message queue")}
    >
      {(paused || items.length > 3) && (
        <div className="pi-queue-heading">
          {paused && <span role="status">{t("Agent queue paused")}</span>}
          {items.length > 3 && (
            <button
              aria-expanded={expanded}
              disabled={!!editing}
              onClick={() => {
                setExpanded(!expanded)
                setMore(undefined)
              }}
            >
              {expanded
                ? t("Collapse queue")
                : t("{count} more queued", { count: items.length - 3 })}
            </button>
          )}
        </div>
      )}
      {rows.map((item, index) => {
        const pending = steering === item.id
        const label = active ? t("Steer") : t("Send now")
        const { body, refs } = splitReferences(item.text)
        const slash = item.text.startsWith("/")

        const change = () => {
          setMore(undefined)
          onEdit(item)
        }
        const locked = pending || !!editing
        return (
          <div
            className="pi-queued"
            key={item.id}
            data-pending={pending}
            data-editing={editing === item.id}
            data-dragging={sorting && index === from}
            data-insert={
              sorting && slot === index && index !== from
                ? index < from
                  ? "before"
                  : "after"
                : undefined
            }
            onDragOver={(e) => {
              if (!sorting || drag?.keyboard) return
              e.preventDefault()
              e.stopPropagation()
              e.dataTransfer.dropEffect = "move"
              setSlot(insertion(e, index))
            }}
            onDrop={(e) => {
              if (!sorting || drag?.keyboard) return
              e.preventDefault()
              e.stopPropagation()
              finish(insertion(e, index))
            }}
          >
            <div className="pi-queue-row">
              {items.length === 1 ? (
                <ListEnd aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className="pi-queue-grip"
                  draggable={sortable}
                  disabled={!sortable}
                  title={hint}
                  aria-label={hint + " · " + (index + 1)}
                  aria-pressed={sorting && from === index}
                  onDragStart={(e) => {
                    if (!sortable) {
                      e.preventDefault()
                      return
                    }
                    e.stopPropagation()
                    e.dataTransfer.effectAllowed = "move"
                    e.dataTransfer.setData(
                      "application/x-eidos-queue-item",
                      item.id
                    )
                    e.dataTransfer.setDragImage(
                      e.currentTarget.parentElement!,
                      12,
                      16
                    )
                    setMore(undefined)
                    setSlot(undefined)
                    setDrag({ id: item.id, keyboard: false })
                  }}
                  onDragEnd={cancel}
                  onBlur={() => {
                    if (drag?.keyboard && from === index) cancel()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault()
                      e.stopPropagation()
                      if (e.repeat) return
                      if (drag?.keyboard) finish(slot ?? index)
                      else {
                        setDrag({ id: item.id, keyboard: true })
                        setSlot(index)
                      }
                    } else if (
                      drag?.keyboard &&
                      ["ArrowUp", "ArrowDown", "Escape"].includes(e.key)
                    ) {
                      e.preventDefault()
                      e.stopPropagation()
                      if (e.key === "Escape") return cancel()
                      setSlot(
                        Math.max(
                          0,
                          Math.min(
                            rows.length - 1,
                            (slot ?? index) + (e.key === "ArrowUp" ? -1 : 1)
                          )
                        )
                      )
                    }
                  }}
                >
                  <GripVertical />
                </button>
              )}
              <button
                className="pi-queued-text"
                disabled={locked}
                aria-label={t("Edit queued message") + " · " + body}
                title={[item.attachment?.name, body].filter(Boolean).join("\n")}
                onClick={change}
              >
                {(item.attachment || refs.length > 0) && (
                  <Paperclip aria-hidden="true" />
                )}
                {item.images?.map((img, i) => (
                  <img
                    key={i}
                    width={22}
                    height={22}
                    style={{ objectFit: "cover", borderRadius: 4 }}
                    alt={t("Image")}
                    src={`data:${img.mimeType};base64,${img.data}`}
                  />
                ))}
                <span>{body}</span>
              </button>
              {(!active || !slash) && (
                <button
                  className="pi-steer"
                  disabled={disabled || !!steering || !!editing}
                  onClick={() => onSend(item)}
                  title={
                    active
                      ? [
                          t("Guide the current task at the next step"),
                          first === item && shortcut,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : label
                  }
                >
                  {pending ? (
                    <LoaderCircle className="pi-spin" />
                  ) : (
                    <CornerDownRight />
                  )}
                  {label}
                </button>
              )}

              <button
                type="button"
                className="icon-button pi-queue-remove"
                disabled={locked}
                title={t("Remove")}
                aria-label={t("Remove")}
                onClick={() => onRemove(item.id)}
              >
                <Trash2 />
              </button>
              <button
                type="button"
                className="icon-button"
                disabled={locked}
                aria-label={t("Queue actions")}
                aria-haspopup="menu"
                aria-expanded={more?.id === item.id}
                onClick={(e) => {
                  const trigger = e.currentTarget
                  const box = trigger.getBoundingClientRect()
                  setMore(
                    more?.id === item.id
                      ? undefined
                      : {
                          id: item.id,
                          trigger,
                          x: box.right - 196,
                          y: box.bottom + 4,
                        }
                  )
                }}
              >
                <Ellipsis />
              </button>
            </div>
            {more?.id === item.id &&
              !locked &&
              createPortal(
                <div
                  className="space-context-menu pi-queue-actions"
                  data-lite-menu
                  role="menu"
                  aria-label={t("Queue actions")}
                  ref={menu}
                  onPointerMove={trackMenuPointer}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault()
                      e.stopPropagation()
                      setMore(undefined)
                      more.trigger.focus({ preventScroll: true })
                    } else navigateMenu(e)
                  }}
                >
                  <button role="menuitem" onClick={change}>
                    <Pencil />
                    {t("Edit queued message")}
                  </button>
                  <button
                    role="menuitem"
                    disabled={!index}
                    onClick={() => {
                      setMore(undefined)
                      onMove(item.id, items[0].id)
                      more.trigger.focus({ preventScroll: true })
                    }}
                  >
                    <ArrowUpToLine />
                    {t("Move to front")}
                  </button>
                </div>,
                document.body
              )}
          </div>
        )
      })}
    </section>
  )
}
