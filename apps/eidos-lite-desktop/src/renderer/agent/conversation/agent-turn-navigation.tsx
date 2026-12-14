import { splitReferences } from "../agent-references"
import { ArrowDown, Bookmark } from "lucide-react"
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type MutableRefObject,
} from "react"
import type { PiMessage } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"
import "./agent-turn-navigation.css"

function readBookmarks(key: string): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    if (Array.isArray(ids))
      return new Set(ids.filter((id) => typeof id === "string"))
  } catch {
    /* Ignore invalid preferences. */
  }
  return new Set()
}

export const TurnNavigation = memo(function TurnNavigation({
  messages,
  log,
  pinned,
  storageKey,
  turnRows,
  jumpTurn,
  first,
}: {
  messages: PiMessage[]
  log: RefObject<HTMLDivElement>
  pinned: MutableRefObject<boolean>
  storageKey: string
  turnRows?: number[]
  jumpTurn?: (turn: number) => void
  first?: number
}) {
  const { t } = useEidosLiteI18n()
  const turns = messages.filter((m) => m.role === "user")
  const count = turns.length
  const rail = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const [below, setBelow] = useState(false)
  const [newReply, setNewReply] = useState(false)
  const latest = useRef(messages)
  useEffect(() => {
    if (!below) setNewReply(false)
    else if (
      latest.current !== messages &&
      !pinned.current &&
      messages.at(-1)?.role === "assistant"
    )
      setNewReply(true)
    latest.current = messages
  }, [messages, below, pinned])
  const [preview, setPreview] = useState<{ index: number; y: number }>()
  const [marks, setMarks] = useState(() => readBookmarks(storageKey))
  const keyFor = (index: number) => turns[index]?.entryId ?? "pending-" + index
  // Pi assigns a durable branch entry ID when the live turn is saved.
  useEffect(() => {
    if (!Array.from(marks).some((id) => id.startsWith("pending-"))) return
    const next = new Set(marks)
    turns.forEach((turn, i) => {
      if (turn.entryId && next.delete("pending-" + i)) next.add(turn.entryId)
    })
    if (Array.from(next).some((id) => !marks.has(id))) {
      setMarks(next)
      localStorage.setItem(
        storageKey,
        JSON.stringify([...next].filter((id) => !id.startsWith("pending-")))
      )
    }
  }, [messages, marks, storageKey])
  function toggle(index: number) {
    const next = new Set(marks)
    const id = keyFor(index)
    if (!next.delete(id)) next.add(id)
    setMarks(next)
    localStorage.setItem(
      storageKey,
      JSON.stringify([...next].filter((id) => !id.startsWith("pending-")))
    )
  }
  useLayoutEffect(() => {
    const el = log.current
    if (!el) return
    const anchors = el.getElementsByClassName("pi-user")
    function sync() {
      if (!el) return
      const bottom = el.scrollHeight - el.clientHeight - el.scrollTop < 50
      setBelow(!bottom)
      let lo = 0,
        hi = anchors.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (
          (anchors[mid] as HTMLElement).offsetTop <=
          el.scrollTop + Math.min(80, el.clientHeight / 4)
        )
          lo = mid + 1
        else hi = mid
      }
      const start = turnRows
        ? turnRows.findIndex((row) => row >= (first ?? 0))
        : 0
      setActive(Math.max(0, bottom || start < 0 ? count - 1 : start + lo - 1))
    }
    sync()
    el.addEventListener("scroll", sync)
    el.addEventListener("toggle", sync, true)
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(sync)
        : undefined
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      el.removeEventListener("scroll", sync)
      el.removeEventListener("toggle", sync, true)
    }
  }, [log, count, first, turnRows])
  useEffect(() => {
    const list = rail.current
    const button = list?.children[active] as HTMLElement | undefined
    if (!list || !button) return
    const offset = button.offsetTop - list.scrollTop
    if (offset < 0 || offset + button.offsetHeight > list.clientHeight)
      list.scrollTop = button.offsetTop - list.clientHeight / 2
  }, [active, count])
  function jump(index: number) {
    const el = log.current
    const target = turnRows
      ? el?.querySelector<HTMLElement>(
          `.pi-user[data-index="${turnRows[index]}"]`
        )
      : el?.querySelectorAll<HTMLElement>(".pi-user")[index]
    if (!target && jumpTurn) {
      setPreview(undefined)
      jumpTurn(index)
      return
    }
    if (!el || !target) return
    pinned.current = false
    el.scrollTop = Math.max(0, target.offsetTop - 24)
    pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 50
    setPreview(undefined)
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      target.animate?.(
        [
          { outline: "2px solid var(--accent-strong)" },
          { outline: "2px solid transparent" },
        ],
        { duration: 800 }
      )
  }
  function show(index: number, button: HTMLElement) {
    const bounds = button.getBoundingClientRect()
    setPreview({
      index,
      y:
        bounds.top +
        bounds.height / 2 -
        (log.current?.getBoundingClientRect().top ?? 0),
    })
  }
  const current = preview && turns[preview.index]
  let answer = ""
  if (current) {
    for (let i = messages.indexOf(current) + 1; i < messages.length; i++) {
      const m = messages[i]
      if (m.role === "user") break
      if (m.text && !m.activity) answer = m.text
    }
  }
  const label = (index: number) => t("Jump to turn {n}", { n: index + 1 })
  return (
    <>
      {count > 1 && (
        <nav
          className="pi-turn-nav"
          aria-label={t("Conversation navigation")}
          onMouseLeave={() => setPreview(undefined)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget))
              setPreview(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation()
              setPreview(undefined)
            }
          }}
        >
          <div
            className="pi-turn-rail"
            ref={rail}
            onWheel={() => setPreview(undefined)}
          >
            {turns.map((turn, i) => {
              const distance = preview
                ? Math.min(Math.abs(i - preview.index), 4)
                : undefined
              const saved = marks.has(keyFor(i))
              return (
                <button
                  key={i}
                  aria-label={
                    label(i) +
                    " · " +
                    splitReferences(turn.text).body.slice(0, 100)
                  }
                  aria-current={i === active ? "location" : undefined}
                  tabIndex={i === active ? 0 : -1}
                  data-marked={saved}
                  data-distance={distance}
                  onMouseEnter={(e) => show(i, e.currentTarget)}
                  onFocus={(e) => show(i, e.currentTarget)}
                  onClick={() => jump(i)}
                  onKeyDown={(e) => {
                    const to = {
                      ArrowUp: i - 1,
                      ArrowDown: i + 1,
                      Home: 0,
                      End: count - 1,
                    }[e.key]
                    if (to === undefined) return
                    e.preventDefault()
                    e.stopPropagation()
                    const target = rail.current?.children[
                      Math.max(0, Math.min(count - 1, to))
                    ] as HTMLElement | undefined
                    target?.scrollIntoView?.({ block: "nearest" })
                    target?.focus({ preventScroll: true })
                  }}
                >
                  <i />
                </button>
              )
            })}
          </div>
          {preview && current && (
            <div
              className="pi-turn-preview"
              style={{ top: `clamp(58px, ${preview.y}px, 100% - 58px)` }}
            >
              <div>
                <button
                  className="pi-turn-excerpt"
                  onClick={() => jump(preview.index)}
                >
                  <strong>{splitReferences(current.text).body}</strong>
                  {answer && (
                    <small>
                      {answer.slice(0, 500).replace(/\*\*|__/g, "")}
                    </small>
                  )}
                </button>
                <button
                  className="icon-button"
                  aria-label={
                    marks.has(keyFor(preview.index))
                      ? t("Remove bookmark")
                      : t("Bookmark turn")
                  }
                  aria-pressed={marks.has(keyFor(preview.index))}
                  onClick={() => toggle(preview.index)}
                >
                  <Bookmark
                    fill={
                      marks.has(keyFor(preview.index)) ? "currentColor" : "none"
                    }
                  />
                </button>
              </div>
            </div>
          )}
        </nav>
      )}
      {below && (
        <button
          className="pi-latest"
          data-new={newReply}
          aria-description={newReply ? t("New reply") : undefined}
          title={t("Jump to latest")}
          aria-label={t("Jump to latest")}
          onClick={() => {
            pinned.current = true
            if (log.current) log.current.scrollTop = log.current.scrollHeight
          }}
        >
          <ArrowDown />
        </button>
      )}
    </>
  )
})
