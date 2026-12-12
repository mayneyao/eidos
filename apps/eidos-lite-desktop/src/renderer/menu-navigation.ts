import {
  useLayoutEffect,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react"

// Only the current menu participates. "Open with" owns its own focus loop.
export function navigateMenu(
  event: KeyboardEvent<HTMLElement>,
  menu: HTMLElement | null = event.currentTarget
) {
  if (!menu || event.defaultPrevented || event.nativeEvent.isComposing) return
  if (event.key === "Tab") menu.dataset.navigation = "keyboard"
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
  if (
    event.target instanceof HTMLInputElement &&
    (event.key === "Home" || event.key === "End")
  )
    return
  const scope = menu.closest('[role="menu"]')
  const buttons = Array.from(
    menu.querySelectorAll<HTMLButtonElement>("button:enabled")
  ).filter((button) => button.closest('[role="menu"]') === scope)
  if (!buttons.length) return
  event.preventDefault()
  event.stopPropagation()
  menu.dataset.navigation = "keyboard"
  const index = buttons.findIndex((button) => button === document.activeElement)
  const last = buttons.length - 1
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowDown"
          ? (index + 1) % buttons.length
          : index <= 0
            ? last
            : index - 1
  buttons[next].focus()
}

export function trackMenuPointer(event: PointerEvent<HTMLElement>) {
  if (
    event.pointerType !== "mouse" ||
    event.buttons ||
    !(event.target instanceof Element)
  )
    return
  const menu = event.currentTarget
  const button = event.target.closest<HTMLButtonElement>("button:enabled")
  if (
    !button ||
    button.closest('[role="menu"]') !== menu.closest('[role="menu"]')
  )
    return
  menu.dataset.navigation = "pointer"
  // Keep search fields ready for typing while the user moves over results.
  if (
    menu.contains(document.activeElement) &&
    document.activeElement instanceof HTMLInputElement
  )
    return
  if (button !== document.activeElement) button.focus({ preventScroll: true })
}

export function useContextMenuPosition(
  ref: RefObject<HTMLElement | null>,
  position: { x: number; y: number } | null
) {
  useLayoutEffect(() => {
    const menu = ref.current
    if (!position || !menu) return
    const place = () => {
      const { width, height } = menu.getBoundingClientRect()
      menu.style.left = `${Math.max(8, Math.min(position.x, window.innerWidth - width - 8))}px`
      menu.style.top = `${Math.max(8, Math.min(position.y, window.innerHeight - height - 8))}px`
    }
    place()
    // Plug-in actions can arrive after the menu has opened.
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place)
    observer?.observe(menu)
    window.addEventListener("resize", place)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", place)
    }
  }, [ref, position])
}
