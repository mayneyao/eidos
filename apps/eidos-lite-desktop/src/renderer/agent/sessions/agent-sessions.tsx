import { readSessionGroups, type SessionGroups } from "./session-groups"
import { ShortcutButton } from "../../shortcut-hints"
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import type { SessionMenuTarget } from "./agent-session-menu"
import {
  Archive,
  ArchiveRestore,
  CircleAlert,
  ChevronRight,
  LoaderCircle,
  Pin,
  PinOff,
  Search,
  SquarePen,
  BookOpen,
  Trash2,
  X,
} from "lucide-react"
import type { PiEvent } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"

type SessionGroup = "pinned" | "recent" | "archived"
type Ready = Extract<PiEvent, { type: "ready" }>
const captions = {
  pinned: "Pinned",
  recent: "Recents",
  archived: "Archived",
} as const

export function useSessionGroups(spaceId: string) {
  const key = "eidos.pi.sessions." + spaceId
  const [groups, setGroups] = useState(() => readSessionGroups(spaceId))
  function move(id: string, destination: SessionGroup) {
    const next = {
      pinned: groups.pinned.filter((item) => item !== id),
      archived: groups.archived.filter((item) => item !== id),
    }
    if (destination !== "recent") next[destination].unshift(id)
    localStorage.setItem(key, JSON.stringify(next))
    setGroups(next)
  }
  function forget(deleted: Set<string>) {
    const next = {
      ...groups,
      archived: groups.archived.filter((id) => !deleted.has(id)),
    }
    localStorage.setItem(key, JSON.stringify(next))
    setGroups(next)
  }
  return { groups, move, forget }
}

export interface ListProps {
  reveal: number
  onReveal: () => void
  onMenu: (target: SessionMenuTarget) => void
  selectedId?: string | null
  history: Ready["history"]
  busy: boolean
  runningIds: Set<string>
  indicators: Map<string, "waiting" | "failed" | "unread">
  onEmptyArchive: () => void
  archiveBlocked: boolean
  archiveError: boolean
  onOpen: (id: string | null) => void
  organization: ReturnType<typeof useSessionGroups>
}

export function SessionList({
  reveal,
  onMenu,
  selectedId,
  history,
  busy,
  runningIds,
  indicators,
  onEmptyArchive,
  archiveBlocked,
  archiveError,
  onOpen,
  organization,
  filter = "",
}: ListProps & { filter?: string }) {
  const { t } = useEidosLiteI18n()
  const [collapsed, setCollapsed] = useState({
    pinned: false,
    recent: false,
    archived: true,
  })
  const { groups, move } = organization
  const scroll = useRef<HTMLDivElement>(null)
  const previousReveal = useRef(reveal)
  useLayoutEffect(() => {
    if (previousReveal.current === reveal || !selectedId) return
    previousReveal.current = reveal
    const group = groups.pinned.includes(selectedId)
      ? "pinned"
      : groups.archived.includes(selectedId)
        ? "archived"
        : "recent"
    setCollapsed((prev) => ({ ...prev, [group]: false }))
    const frame = requestAnimationFrame(() => {
      const list = scroll.current
      const button = list?.querySelector<HTMLButtonElement>(
        '[aria-current="page"]'
      )
      if (!list || !button) return
      // Only the list should move. Scrolling ancestors can displace window chrome.
      const viewport = list.getBoundingClientRect()
      const row = button.getBoundingClientRect()
      if (row.top < viewport.top) list.scrollTop += row.top - viewport.top
      else if (row.bottom > viewport.bottom)
        list.scrollTop += row.bottom - viewport.bottom
      button.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [reveal])
  const query = filter.trim().toLocaleLowerCase()
  const match = (item: Ready["history"][number]) =>
    item.title.toLocaleLowerCase().includes(query)
  const items = new Map(history.filter(match).map((item) => [item.id, item]))
  const listed = new Set([...groups.pinned, ...groups.archived])
  const groupItems = (group: SessionGroup) =>
    group === "recent"
      ? history.filter((item) => !listed.has(item.id) && match(item))
      : groups[group].flatMap((id) => items.get(id) ?? [])
  function organize(id: string, destination: SessionGroup) {
    move(id, destination)
    if (destination !== "archived")
      setCollapsed((prev) => ({ ...prev, [destination]: false }))
    if (destination === "archived" && selectedId === id) {
      onOpen(
        history.find((h) => h.id !== id && !groups.archived.includes(h.id))
          ?.id ?? null
      )
    }
  }
  return (
    <div className="pi-session-scroll" ref={scroll}>
      {(["pinned", "recent", "archived"] as const).map((group) => {
        const rows = groupItems(group)
        if (!rows.length) return null
        const expanded = !!query || !collapsed[group]
        return (
          <section key={group} data-group={group}>
            <div className="pi-session-group-header">
              <button
                className="pi-session-section"
                aria-expanded={expanded}
                disabled={!!query}
                onClick={() =>
                  setCollapsed((prev) => ({ ...prev, [group]: !prev[group] }))
                }
              >
                {t(captions[group])}
                <ChevronRight />
              </button>
              {group === "archived" && !query && (
                <button
                  className="pi-empty-archive"
                  disabled={busy || archiveBlocked}
                  title={t("Delete all archived sessions")}
                  aria-label={t("Delete all archived sessions")}
                  onClick={onEmptyArchive}
                >
                  <Trash2 />
                </button>
              )}
            </div>
            {group === "archived" && archiveError && (
              <p role="alert">
                {t("Some archived sessions could not be deleted. Try again.")}
              </p>
            )}
            {expanded && (
              <>
                {rows.map((item) => {
                  const selected = selectedId === item.id
                  const running = runningIds.has(item.id)
                  const indicator = running
                    ? "running"
                    : indicators.get(item.id)
                  const status =
                    indicator === "running"
                      ? t("Working…")
                      : indicator === "failed"
                        ? t("Failed")
                        : indicator === "waiting"
                          ? t("Pite queue paused")
                          : indicator === "unread"
                            ? t("New reply")
                            : undefined
                  const pinned = group === "pinned"
                  const archived = group === "archived"
                  const label = item.title || t("New session")
                  const pin = pinned ? t("Unpin session") : t("Pin session")
                  const archive = archived
                    ? t("Restore session")
                    : t("Archive session")
                  return (
                    <div
                      key={item.id}
                      className="pi-session-row"
                      data-current={selected}
                    >
                      <button
                        className="pi-session-link"
                        title={label}
                        aria-description={status}
                        disabled={busy}
                        aria-current={selected ? "page" : undefined}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          onMenu({
                            id: item.id,
                            title: label,
                            x: event.clientX,
                            y: event.clientY,
                            trigger: event.currentTarget,
                          })
                        }}
                        onClick={() => onOpen(item.id)}
                      >
                        <span>{label}</span>
                        {indicator && (
                          <i
                            className="pi-session-status"
                            data-state={indicator}
                            title={status}
                            aria-hidden="true"
                          >
                            {running ? (
                              <LoaderCircle className="pi-spin" />
                            ) : indicator === "failed" ? (
                              <CircleAlert />
                            ) : null}
                          </i>
                        )}
                      </button>
                      <div className="pi-session-actions">
                        {!archived && (
                          <button
                            title={pin}
                            aria-label={pin + " · " + label}
                            disabled={busy}
                            onClick={() =>
                              organize(item.id, pinned ? "recent" : "pinned")
                            }
                          >
                            {pinned ? <PinOff /> : <Pin />}
                          </button>
                        )}
                        <button
                          title={archive}
                          aria-label={archive + " · " + label}
                          disabled={running || busy}
                          onClick={() =>
                            organize(item.id, archived ? "recent" : "archived")
                          }
                        >
                          {archived ? <ArchiveRestore /> : <Archive />}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </>
            )}
          </section>
        )
      })}
      {!busy && !items.size && (
        <p>
          {query ? t("No matching sessions") : t("No chats in this Space yet.")}
        </p>
      )}
    </div>
  )
}

export function AgentSessions({
  onSkills,
  skillsOpen,
  extensionsOpen,
  newSessionButton,
  spaceSwitcher,
  ...props
}: ListProps & {
  onSkills?: () => void
  skillsOpen: boolean
  extensionsOpen?: boolean
  spaceSwitcher: ReactNode
  newSessionButton?: React.Ref<HTMLButtonElement>
}) {
  const { t } = useEidosLiteI18n()
  const { busy, onOpen } = props
  const [filter, setFilter] = useState("")
  const [searching, setSearching] = useState(false)
  useLayoutEffect(() => {
    if (props.reveal) {
      setFilter("")
      setSearching(false)
    }
  }, [props.reveal])
  return (
    <nav className="pi-sessions" aria-label={t("Sessions")}>
      <div className="pi-session-heading">
        {spaceSwitcher}
        <button
          className="icon-button"
          aria-label={t("Search sessions")}
          title={t("Search sessions")}
          aria-pressed={searching}
          onClick={() => {
            setFilter("")
            setSearching(!searching)
          }}
        >
          {searching ? <X /> : <Search />}
        </button>
      </div>
      {searching && (
        <input
          autoFocus
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation()
              setSearching(false)
              setFilter("")
            }
          }}
          placeholder={t("Search sessions")}
          aria-label={t("Search sessions")}
        />
      )}
      <ShortcutButton
        command="new-file"
        aria-label={t("New session")}
        ref={newSessionButton}
        className="pi-new"
        disabled={busy}
        onClick={() => {
          setFilter("")
          setSearching(false)
          onOpen(null)
        }}
      >
        <SquarePen />
        {t("New session")}
      </ShortcutButton>

      {onSkills && (
        <button
          className="pi-new pi-skills-link"
          aria-current={skillsOpen ? "page" : undefined}
          onClick={onSkills}
        >
          <BookOpen />
          {t("Skills")}
        </button>
      )}
      <SessionList
        {...props}
        selectedId={skillsOpen || extensionsOpen ? undefined : props.selectedId}
        filter={filter}
      />
    </nav>
  )
}
