import {
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { Cloud, GitBranch, History, GitMerge } from "lucide-react"
import { useEidosLiteI18n } from "./i18n"
import { navigateMenu, trackMenuPointer } from "./menu-navigation"
import { ShortcutButton } from "./shortcut-hints"

export function SpaceActivityMenu({
  name,
  count,
  status,
  conflict,
  open,
  ...trigger
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  name: string
  count: number
  status: string
  conflict: boolean
  open: (entry: string) => void
}) {
  const { t } = useEidosLiteI18n()
  return (
    <ActivityMenu
      {...trigger}
      content={() => (
        <div role="group" aria-label={t("Changes")}>
          <p>{t("Changes")}</p>
          <button
            role="menuitem"
            data-view="changes"
            onClick={() => open("changes")}
            title={name}
          >
            <GitBranch />
            <span>{name}</span>
            {count > 0 && (
              <small>
                {count === 1
                  ? t("1 changed file")
                  : t("{count} changed files", { count })}
              </small>
            )}
          </button>
          <ShortcutButton
            command="toggle-version"
            aria-label={t("History")}
            role="menuitem"
            data-view="history"
            onClick={() => open("history")}
          >
            <History />
            <span>{t("History")}</span>
          </ShortcutButton>
          <ShortcutButton
            command="toggle-sync"
            aria-label={t("Sync settings")}
            role="menuitem"
            data-view="sync"
            onClick={() => open("sync")}
            aria-description={status !== t("Sync") ? status : undefined}
          >
            {conflict ? <GitMerge /> : <Cloud />}
            <span>{t("Sync settings")}</span>
            {status !== t("Sync") && <small>{status}</small>}
          </ShortcutButton>
        </div>
      )}
    />
  )
}

export function ActivityMenu({
  content,
  ...trigger
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "content"> & {
  content: () => ReactNode
}) {
  const [visible, setVisible] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const anchor = button.current
    const panel = menu.current
    if (!visible || !anchor || !panel) return
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      panel.style.left =
        Math.max(
          8,
          Math.min(window.innerWidth - 8, rect.right) - panel.offsetWidth
        ) + "px"
      panel.style.top =
        Math.max(
          8,
          Math.min(rect.bottom + 6, window.innerHeight - panel.offsetHeight - 8)
        ) + "px"
    }
    const dismiss = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.contains(event.target) &&
        !anchor.contains(event.target)
      )
        setVisible(false)
    }
    place()
    panel.querySelector("button")?.focus({ preventScroll: true })
    window.addEventListener("resize", place)
    document.addEventListener("pointerdown", dismiss, true)
    document.addEventListener("focusin", dismiss, true)
    return () => {
      window.removeEventListener("resize", place)
      document.removeEventListener("pointerdown", dismiss, true)
      document.removeEventListener("focusin", dismiss, true)
    }
  }, [visible])
  return (
    <>
      <button
        {...trigger}
        ref={button}
        aria-haspopup="menu"
        aria-expanded={visible}
        onClick={() => setVisible(!visible)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault()
            setVisible(true)
          }
        }}
      />
      {visible &&
        createPortal(
          <div
            data-lite-menu=""
            className="space-context-menu space-activity-menu"
            role="menu"
            aria-label={trigger["aria-label"]}
            onClick={(e) => {
              if (
                e.target instanceof Element &&
                e.target.closest('[role="menuitem"]')
              )
                setVisible(false)
            }}
            ref={menu}
            onPointerMove={trackMenuPointer}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault()
                e.stopPropagation()
                setVisible(false)
                button.current?.focus()
              } else navigateMenu(e)
            }}
          >
            {content()}
          </div>,
          document.body
        )}
    </>
  )
}
