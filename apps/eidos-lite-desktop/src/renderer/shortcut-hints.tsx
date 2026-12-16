import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import {
  DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
  eidosLiteShortcutAriaKeyShortcuts,
  eidosLiteShortcutLabel,
  type EidosLiteKeyboardShortcuts,
  type EidosLiteWorkspaceShortcutCommand,
} from "../shared/keyboard-shortcuts"
import "./shortcut-hints.css"

type Preferences = { macos: boolean; shortcuts: EidosLiteKeyboardShortcuts }
const ShortcutContext = createContext<Preferences>({
  macos: false,
  shortcuts: DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
})

export function ShortcutHints({
  macos,
  shortcuts,
  children,
}: Preferences & { children: ReactNode }) {
  const value = useMemo(() => ({ macos, shortcuts }), [macos, shortcuts])
  return (
    <ShortcutContext.Provider value={value}>
      {children}
      <ShortcutOverlay />
    </ShortcutContext.Provider>
  )
}

type ShortcutButtonProps = Omit<ComponentPropsWithoutRef<"button">, "title"> & {
  "aria-label": string
  command?: EidosLiteWorkspaceShortcutCommand | "settings"
}

export const ShortcutButton = forwardRef<
  HTMLButtonElement,
  ShortcutButtonProps
>(function ShortcutButton({ command, ...props }, ref) {
  const { macos, shortcuts } = useContext(ShortcutContext)
  const binding =
    command === "settings" ? "Mod+Comma" : command ? shortcuts[command] : null
  return (
    <button
      type="button"
      {...props}
      ref={ref}
      aria-keyshortcuts={
        command === "settings"
          ? macos
            ? "Meta+,"
            : "Control+,"
          : eidosLiteShortcutAriaKeyShortcuts(binding, macos)
      }
      data-shortcut-hint={binding ? eidosLiteShortcutLabel(binding, macos) : ""}
    />
  )
})

function ShortcutOverlay() {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let pending: number | undefined
    let current: HTMLButtonElement | null = null
    const dismiss = () => {
      if (!current) return
      window.clearTimeout(pending)
      current = null
      setAnchor(null)
    }
    const enter = (event: PointerEvent | FocusEvent) => {
      if (
        "buttons" in event &&
        (event.pointerType === "touch" || event.buttons)
      )
        return
      const button =
        event.target instanceof Element
          ? event.target.closest<HTMLButtonElement>(
              "button[data-shortcut-hint]"
            )
          : null
      if (button === current) return
      dismiss()
      if (
        !button ||
        button.disabled ||
        (event.type === "focusin" && !button.matches(":focus-visible"))
      )
        return
      current = button
      pending = window.setTimeout(
        () => {
          if (button.isConnected && !button.disabled) setAnchor(button)
        },
        event.type === "focusin" ? 0 : 300
      )
    }
    const leave = (event: PointerEvent | FocusEvent) => {
      if (
        current &&
        event.target instanceof Node &&
        current.contains(event.target) &&
        !(
          event.relatedTarget instanceof Node &&
          current.contains(event.relatedTarget)
        )
      )
        dismiss()
    }
    const controller = new AbortController()
    const options = { signal: controller.signal, capture: true }
    document.addEventListener("pointerover", enter, options)
    document.addEventListener("pointerout", leave, options)
    document.addEventListener("focusin", enter, options)
    document.addEventListener("focusout", leave, options)
    for (const event of [
      "pointerdown",
      "keydown",
      "scroll",
      "resize",
      "blur",
    ]) {
      window.addEventListener(event, dismiss, options)
    }
    return () => {
      controller.abort()
      window.clearTimeout(pending)
    }
  }, [])

  useLayoutEffect(() => {
    const tip = panel.current
    if (!anchor || !tip) return
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      if (!anchor.isConnected || !rect.width || !rect.height)
        return setAnchor(null)
      const menu = anchor.closest("[data-lite-menu]")?.getBoundingClientRect()
      const side =
        menu &&
        (menu.right + tip.offsetWidth + 14 <= innerWidth
          ? menu.right + 6
          : menu.left >= tip.offsetWidth + 14
            ? menu.left - tip.offsetWidth - 6
            : undefined)
      const x = side ?? rect.left + (rect.width - tip.offsetWidth) / 2
      const y = rect.bottom + 6
      tip.style.left =
        Math.max(8, Math.min(x, innerWidth - tip.offsetWidth - 8)) + "px"
      tip.style.top =
        (side != null
          ? Math.max(
              8,
              Math.min(
                rect.top + (rect.height - tip.offsetHeight) / 2,
                innerHeight - tip.offsetHeight - 8
              )
            )
          : y + tip.offsetHeight <= innerHeight - 8
            ? y
            : Math.max(8, rect.top - tip.offsetHeight - 6)) + "px"
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(anchor)
    observer.observe(tip)
    return () => observer.disconnect()
  }, [anchor])

  if (!anchor) return null
  const shortcut = anchor.dataset.shortcutHint
  return createPortal(
    <div ref={panel} className="lite-shortcut-hint" role="tooltip">
      <span>
        {[
          anchor.getAttribute("aria-label"),
          anchor.getAttribute("aria-description"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
      {shortcut && <kbd>{shortcut}</kbd>}
    </div>,
    document.body
  )
}
