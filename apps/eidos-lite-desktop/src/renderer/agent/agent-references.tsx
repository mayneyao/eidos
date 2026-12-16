import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  File,
  Folder,
  MessageSquare,
  Table2,
  TextQuote,
  X,
  Globe,
} from "lucide-react"
import { useEidosLiteI18n } from "../i18n"

import {
  session,
  type ChatQuote,
  type Reference,
  type SpaceReference,
} from "../../shared/agent/agent-references"
export {
  type ChatQuote,
  splitReferences,
  withReferences,
  validPath,
  type Reference,
  type SpaceReference,
} from "../../shared/agent/agent-references"
export function webHost(url: string) {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

export function ReferenceList({
  items,
  open,
  jump,
  remove,
  inline = false,
}: {
  items: Reference[]
  open?: (ref: SpaceReference) => void
  jump?: (id: string, entry?: string) => void
  inline?: boolean
  remove?: (index: number) => void
}) {
  const { t } = useEidosLiteI18n()
  const [expanded, setExpanded] = useState(false)
  if (!items.length) return null
  const Container = inline ? "span" : "div"
  return (
    <Container
      className={inline ? "pi-inline-ref" : "pi-references"}
      onMouseDown={inline ? (e) => e.preventDefault() : undefined}
    >
      {items.map((item, i) => {
        const hit = typeof item === "string" ? session.exec(item) : null
        const quote =
          typeof item !== "string" && "chatQuote" in item
            ? item.chatQuote
            : undefined
        const r =
          typeof item === "string" || "chatQuote" in item ? undefined : item
        const web =
          typeof item !== "string" && "chatQuote" in item ? item.web : undefined
        const Icon = web
          ? Globe
          : hit
            ? MessageSquare
            : r?.folder
              ? Folder
              : quote || r?.quote
                ? TextQuote
                : r?.tableId
                  ? Table2
                  : File
        const label = hit
          ? "@" + hit[1]
          : [
              r?.path.split("/").at(-1),
              r?.table,
              r?.rowIds?.length
                ? t("{count} records", { count: r.rowIds.length })
                : "",
              (quote ?? r?.quote)?.slice(0, 40),
            ]
              .filter(Boolean)
              .join(" · ")
        return (
          <span key={i}>
            {quote && inline ? (
              <button
                type="button"
                title={web ? web.url + "\n" + quote : quote}
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                <Icon />
                <span>
                  {expanded
                    ? quote
                    : (web ? webHost(web.url) + " · " : "") + label}
                </span>
              </button>
            ) : quote ? (
              <span
                className="pi-chat-quote"
                title={web ? web.url + "\n" + quote : quote}
              >
                <Icon />
                <span>{web ? webHost(web.url) + " · " + label : label}</span>
              </span>
            ) : (
              <button
                type="button"
                className={hit && !remove ? "pi-session-reference" : undefined}
                title={
                  r
                    ? [r.path, r.table, r.rowIds?.join(", "), r.quote]
                        .filter(Boolean)
                        .join("\n")
                    : label
                }
                onClick={() => (hit ? jump?.(hit[2], hit[3]) : r && open?.(r))}
              >
                <Icon />
                <span>{label}</span>
              </button>
            )}
            {remove && (
              <button
                type="button"
                aria-label={t("Remove") + " " + label}
                onClick={() => remove(i)}
              >
                <X />
              </button>
            )}
          </span>
        )
      })}
    </Container>
  )
}

export function ReplySelection({
  sessionId,
  log,
  add,
  ask,
}: {
  sessionId?: string | null
  log: React.RefObject<HTMLElement | null>
  add: (items: ChatQuote[]) => void
  ask?: (items: ChatQuote[]) => void
}) {
  const { t } = useEidosLiteI18n()
  const menu = useRef<HTMLDivElement>(null)
  const [selection, set] = useState<{
    rect: DOMRect
    quote: string
    entryId?: string
  }>()
  useEffect(() => {
    const clear = () => set(undefined)
    const read = (event: MouseEvent | KeyboardEvent) => {
      if (menu.current?.contains(event.target as Node)) return
      const s = window.getSelection()
      if (!s?.rangeCount || s.isCollapsed) return clear()
      const range = s.getRangeAt(0)
      const reply = (node: Node) =>
        (node instanceof Element ? node : node.parentElement)?.closest(
          "[data-reply-text]"
        )
      const start = reply(range.startContainer)
      const end = reply(range.endContainer)
      const article = start?.closest("article.pi-assistant")
      if (
        !article ||
        !log.current?.contains(article) ||
        !end ||
        !article.contains(end)
      )
        return clear()
      const quote = s.toString().trim()
      const rect = range.getBoundingClientRect?.()
      if (!quote || !rect) return clear()
      set({
        rect,
        quote,
        entryId:
          start?.closest<HTMLElement>("[data-chat-entry]")?.dataset.chatEntry,
      })
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear()
      else if (e.shiftKey || ((e.metaKey || e.ctrlKey) && e.key === "a"))
        read(e)
    }
    const collapse = () => {
      if (window.getSelection()?.isCollapsed) clear()
    }
    document.addEventListener("mouseup", read)
    document.addEventListener("keyup", key)
    document.addEventListener("selectionchange", collapse)
    document.addEventListener("scroll", clear, true)
    window.addEventListener("resize", clear)
    return () => {
      document.removeEventListener("mouseup", read)
      document.removeEventListener("keyup", key)
      document.removeEventListener("selectionchange", collapse)
      document.removeEventListener("scroll", clear, true)
      window.removeEventListener("resize", clear)
    }
  }, [log])
  useLayoutEffect(() => {
    const el = menu.current
    if (!el || !selection) return
    const { rect } = selection
    const { width, height } = el.getBoundingClientRect()
    const above = rect.top - height - 6
    el.style.left =
      Math.max(
        6,
        Math.min(innerWidth - width - 6, rect.left + (rect.width - width) / 2)
      ) + "px"
    el.style.top =
      Math.max(
        6,
        Math.min(innerHeight - height - 6, above >= 6 ? above : rect.bottom + 6)
      ) + "px"
  }, [selection, ask])
  if (!selection) return null
  const apply = (action: typeof add) => {
    set(undefined)
    window.getSelection()?.removeAllRanges()
    action([
      {
        chatQuote: selection.quote,
        ...(sessionId && selection.entryId
          ? { source: { sessionId, entryId: selection.entryId } }
          : {}),
      },
    ])
  }
  return createPortal(
    <div
      ref={menu}
      className="pi-reply-actions"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button type="button" onClick={() => apply(add)}>
        {t("Add to chat")}
      </button>
      {ask && (
        <button type="button" onClick={() => apply(ask)}>
          {t("Ask in side chat")}
        </button>
      )}
    </div>,
    document.body
  )
}
