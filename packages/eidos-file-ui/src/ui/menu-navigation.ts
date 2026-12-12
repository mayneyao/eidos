import type { KeyboardEvent, PointerEvent } from "react"

const enabledItems =
  'button[role="menuitem"]:enabled, button[role="menuitemradio"]:enabled'

// Custom popover menus share a single active item. Radix menus own their focus.
export function editorMenuPointerMove(event: PointerEvent<HTMLDivElement>) {
  if (
    event.pointerType !== "mouse" ||
    event.buttons ||
    !(event.target instanceof Element)
  )
    return
  const item = event.target.closest<HTMLButtonElement>(enabledItems)
  if (!item || item.closest('[role="menu"]') !== event.currentTarget) return
  event.currentTarget.dataset.navigation = "pointer"
  if (item !== document.activeElement) item.focus({ preventScroll: true })
}

export function editorMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  if ((event.target as HTMLElement).closest("[data-menu-drag-handle]")) return
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(enabledItems)
  )
  if (!items.length) return
  event.preventDefault()
  event.currentTarget.dataset.navigation = "keyboard"
  const current = items.findIndex((item) => item === document.activeElement)
  const last = items.length - 1
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowDown"
          ? (current + 1) % items.length
          : current <= 0
            ? last
            : current - 1
  items[next].focus()
}
