import { useLayoutEffect, useRef } from "react"
import { createPortal } from "react-dom"
import {
  Archive,
  ArchiveRestore,
  Copy,
  Link,
  MessagesSquare,
  PanelRightOpen,
  Pin,
  PinOff,
  LocateFixed,
} from "lucide-react"
import { useEidosLiteI18n } from "../../i18n"
import {
  navigateMenu,
  trackMenuPointer,
  useContextMenuPosition,
} from "../../menu-navigation"
import { navigationHash } from "../../navigation-history"
import type { ListProps } from "./agent-sessions"

export interface SessionMenuTarget {
  id: string
  title: string
  x: number
  y: number
  trigger: HTMLElement
}

export function SessionContextMenu({
  target,
  spaceId,
  list,
  onDock,
  onClose,
}: {
  target: SessionMenuTarget
  spaceId: string
  list: ListProps
  onDock?: (id: string, title: string) => void
  onClose: () => void
}) {
  const { t } = useEidosLiteI18n()
  const menu = useRef<HTMLDivElement>(null)
  useContextMenuPosition(menu, target)
  useLayoutEffect(() => {
    menu.current
      ?.querySelector<HTMLButtonElement>("button:enabled")
      ?.focus({ preventScroll: true })
    function outside(e: Event) {
      if (e.target instanceof Node && !menu.current?.contains(e.target))
        onClose()
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside)
    window.addEventListener("blur", onClose)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside)
      window.removeEventListener("blur", onClose)
    }
  }, [target])
  const { id, title } = target
  const { groups, move } = list.organization
  const selected = list.selectedId === id
  const pinned = groups.pinned.includes(id)
  const archived = groups.archived.includes(id)
  const close = () => {
    onClose()
    if (target.trigger.isConnected)
      target.trigger.focus({ preventScroll: true })
  }
  function archive() {
    move(id, archived ? "recent" : "archived")
    if (!archived && selected)
      list.onOpen(
        list.history.find(
          (item) => item.id !== id && !groups.archived.includes(item.id)
        )?.id ?? null
      )
  }
  return createPortal(
    <div
      ref={menu}
      data-lite-menu
      role="menu"
      aria-label={title}
      className="space-context-menu"
      style={{ left: target.x, top: target.y }}
      onPointerMove={trackMenuPointer}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          close()
        } else navigateMenu(event)
      }}
    >
      {!selected && (
        <button
          role="menuitem"
          disabled={list.busy}
          onClick={() => {
            close()
            list.onOpen(id)
          }}
        >
          <MessagesSquare />
          {onDock ? t("Open in Sessions") : t("Open")}
        </button>
      )}
      {selected && onDock && (
        <button
          role="menuitem"
          onClick={() => {
            close()
            list.onReveal()
          }}
        >
          <LocateFixed />
          {t("Reveal in Sessions")}
        </button>
      )}
      {onDock && (
        <button
          role="menuitem"
          disabled={list.busy}
          onClick={() => {
            close()
            onDock(id, title)
          }}
        >
          <PanelRightOpen />
          {t("Open in side panel")}
        </button>
      )}
      {(!selected || onDock) && (
        <div className="space-context-menu-separator" role="separator" />
      )}
      <button
        role="menuitem"
        onClick={() => {
          close()
          void navigator.clipboard.writeText(title)
        }}
      >
        <Copy />
        {t("Copy title")}
      </button>
      <button
        role="menuitem"
        onClick={() => {
          close()
          void navigator.clipboard.writeText(
            navigationHash(spaceId, { type: "agent", sessionId: id })
          )
        }}
      >
        <Link />
        {t("Copy path")}
      </button>
      <div className="space-context-menu-separator" role="separator" />
      {!archived && (
        <button
          role="menuitem"
          disabled={list.busy}
          onClick={() => {
            close()
            move(id, pinned ? "recent" : "pinned")
          }}
        >
          {pinned ? <PinOff /> : <Pin />}
          {pinned ? t("Unpin session") : t("Pin session")}
        </button>
      )}
      <button
        role="menuitem"
        disabled={list.busy || list.runningIds.has(id)}
        onClick={() => {
          close()
          archive()
        }}
      >
        {archived ? <ArchiveRestore /> : <Archive />}
        {archived ? t("Restore session") : t("Archive session")}
      </button>
    </div>,
    document.body
  )
}
