import "./resources.css"
import { createContext, useEffect, useState } from "react"
import { MessageSquare } from "lucide-react"
import { useEidosLiteI18n } from "../i18n"
import type { SpaceReference } from "../../shared/workbench-resources"
export const AddToChat = createContext<
  ((items: SpaceReference[]) => void) | undefined
>(undefined)
export function SelectionAction({
  add,
}: {
  add: (items: SpaceReference[]) => void
}) {
  const { t } = useEidosLiteI18n()
  const [selection, set] = useState<{
    x: number
    y: number
    item: SpaceReference
  }>()
  useEffect(() => {
    const clear = () => set(undefined)
    const read = () => {
      const s = window.getSelection()
      const field = document.activeElement
      const input =
        field instanceof HTMLTextAreaElement &&
        field.selectionStart !== field.selectionEnd
          ? field
          : null
      const anchor = input ?? s?.anchorNode?.parentElement
      const host = anchor?.closest<HTMLElement>("[data-text-file-preview]")
      const path = host?.dataset.textFilePreview
      if (
        !path ||
        !host ||
        anchor?.closest("[data-inline-chat-action] .eme-content-editable") ||
        (!input && (!s?.rangeCount || !host.contains(s.focusNode)))
      )
        return clear()
      const quote = input
        ? input.value.slice(input.selectionStart, input.selectionEnd)
        : s?.toString()
      if (!quote?.trim()) return clear()
      const rect =
        input?.getBoundingClientRect() ??
        s?.getRangeAt(0).getBoundingClientRect?.()
      if (rect)
        set({
          x: Math.max(6, Math.min(innerWidth - 155, rect.left)),
          y: Math.max(6, rect.top - 36),
          item: { path, quote },
        })
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear()
      else if (e.shiftKey) read()
    }
    document.addEventListener("mouseup", read)
    document.addEventListener("keyup", key)
    document.addEventListener("scroll", clear, true)
    return () => {
      document.removeEventListener("mouseup", read)
      document.removeEventListener("keyup", key)
      document.removeEventListener("scroll", clear, true)
    }
  }, [])
  return selection ? (
    <button
      type="button"
      className="pi-selection-action"
      style={{ left: selection.x, top: selection.y }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        add([selection.item])
        set(undefined)
      }}
    >
      <MessageSquare size={14} />
      {t("Add to chat")}
    </button>
  ) : null
}
