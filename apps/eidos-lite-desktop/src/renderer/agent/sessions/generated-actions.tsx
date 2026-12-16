import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Copy } from "lucide-react"
import { imageBytesForClipboard } from "../../eidos-file-assets"
import { useContextMenuPosition } from "../../menu-navigation"
import { useEidosLiteI18n } from "../../i18n"
import "./generated-actions.css"

export function GeneratedImage({
  src,
  children,
}: {
  src: string | null | undefined
  children: ReactNode
}) {
  const { t } = useEidosLiteI18n()
  const [target, setTarget] = useState<{
    x: number
    y: number
    trigger: HTMLElement
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  useContextMenuPosition(menu, target)
  useLayoutEffect(() => {
    if (!target) return
    menu.current?.querySelector("button")?.focus({ preventScroll: true })
    const close = () => setTarget(null)
    const outside = (event: Event) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target))
        close()
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside)
    window.addEventListener("blur", close)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside)
      window.removeEventListener("blur", close)
    }
  }, [target])
  function dismiss() {
    setTarget(null)
    target?.trigger.focus({ preventScroll: true })
  }
  async function copy() {
    dismiss()
    if (!src) return
    try {
      await window.eidosLite.writeClipboardImage(
        await imageBytesForClipboard(src, t("Image"))
      )
    } catch {
      setFailed(true)
    }
  }
  return (
    <div
      className="pi-generated-image"
      onContextMenu={(event) => {
        const trigger =
          event.target instanceof Element &&
          event.target.closest("button.pi-sent-image")
        if (!src || !(trigger instanceof HTMLElement)) return
        event.preventDefault()
        event.stopPropagation()
        setFailed(false)
        setTarget({ x: event.clientX, y: event.clientY, trigger })
      }}
    >
      {children}
      {failed && <small role="alert">{t("Could not copy. Try again.")}</small>}
      {target &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            data-lite-menu
            className="space-context-menu"
            style={{ left: target.x, top: target.y }}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                event.stopPropagation()
                dismiss()
              }
            }}
          >
            <button type="button" role="menuitem" onClick={() => void copy()}>
              <Copy size={14} />
              {t("Copy image")}
            </button>
          </div>,
          document.body
        )}
    </div>
  )
}
