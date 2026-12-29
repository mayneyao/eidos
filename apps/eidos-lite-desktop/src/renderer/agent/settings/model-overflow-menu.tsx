import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { Ellipsis } from "lucide-react"
import { navigateMenu, trackMenuPointer } from "../../menu-navigation"
import { useEidosLiteI18n } from "../../i18n"

export interface OverflowMenuItem {
  key: string
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
  destructive?: boolean
  onSelect: () => void
}

interface MenuPosition {
  left: number
  top?: number
  bottom?: number
  maxHeight: number
}

/**
 * Single secondary-action entry point. The menu mounts in a portal as
 * soon as it opens and is measured in a layout effect on that first
 * frame, so placement uses the menu's real size and the first item
 * takes focus before paint. Arrow keys move between items, Escape
 * closes and restores focus, and focus leaves the menu on Tab.
 */
export function ModelOverflowMenu({
  label,
  items,
  disabled,
}: {
  label: string
  items: OverflowMenuItem[]
  disabled?: boolean
}) {
  const { t } = useEidosLiteI18n()
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  const place = () => {
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!trigger || !menu) return
    const rect = trigger.getBoundingClientRect()
    const menuRect = menu.getBoundingClientRect()
    const menuWidth = menuRect.width
    const menuHeight = menuRect.height
    const left = Math.max(
      8,
      Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
    )
    const spaceBelow = window.innerHeight - rect.bottom - 4
    const spaceAbove = rect.top - 4
    if (spaceBelow < menuHeight + 8 && spaceAbove > spaceBelow) {
      setPosition({
        left,
        bottom: window.innerHeight - rect.top + 4,
        maxHeight: Math.max(120, spaceAbove - 8),
      })
    } else {
      setPosition({
        left,
        top: rect.bottom + 4,
        maxHeight: Math.max(120, spaceBelow - 8),
      })
    }
  }

  // Measure on the first frame: the menu is already mounted (no
  // position gate), styled right-aligned to the trigger, so its real
  // size is available synchronously before paint.
  useLayoutEffect(() => {
    if (!open) return
    place()
    menuRef.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus()
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)
    const menu = menuRef.current
    const observer =
      menu && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(place)
        : null
    if (menu && observer) observer.observe(menu)
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      )
        setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", place, true)
      observer?.disconnect()
    }
    // place reads only refs and window geometry; open owns its lifecycle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (open) return
    setPosition(null)
  }, [open])

  const close = (restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus)
      window.requestAnimationFrame(() => triggerRef.current?.focus())
  }

  if (!items.length) return null
  return (
    <span className="model-overflow">
      <button
        ref={triggerRef}
        type="button"
        className="icon-button model-overflow-trigger"
        aria-label={label ?? t("More actions")}
        title={label ?? t("More actions")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              data-lite-menu
              className="model-overflow-menu model-overflow-menu-portal"
              aria-label={label ?? t("More actions")}
              style={{
                left: position?.left,
                top: position?.top,
                bottom: position?.bottom,
                maxHeight: position?.maxHeight,
              }}
              onPointerMove={trackMenuPointer}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault()
                  close()
                  return
                }
                if (event.key === "Tab") setOpen(false)
                navigateMenu(event)
              }}
            >
              {items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  data-destructive={item.destructive || undefined}
                  onClick={() => {
                    close(false)
                    item.onSelect()
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </span>
  )
}
