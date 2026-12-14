import "./resources.css"
import { createContext, useEffect, useState } from "react"
import { MessageSquare } from "lucide-react"
import { useEidosLiteI18n } from "../i18n"
import type { SpaceReference } from "../../shared/workbench-resources"
export function tableReferenceTarget(tableId: string, rowIds?: string[]) {
  return rowIds && rowIds.length > 1
    ? { tableId, rowId: null, rowIds: [...rowIds] }
    : { tableId, rowId: rowIds?.[0] ?? null }
}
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
      const field = document.activeElement
      // Chromium retargets Pierre's selection to a zero-sized range outside
      // its shadow tree. Read the range where the text is rendered.
      const shadow:
        | (ShadowRoot & { getSelection?(): Selection | null })
        | null = field?.shadowRoot ?? null
      const local = shadow?.getSelection?.()
      const root = local?.rangeCount ? shadow : null
      const s = root ? local : window.getSelection()
      const input =
        field instanceof HTMLTextAreaElement &&
        field.selectionStart !== field.selectionEnd
          ? field
          : null
      const anchor = input ?? root?.host ?? s?.anchorNode?.parentElement
      const host = anchor?.closest<HTMLElement>("[data-text-file-preview]")
      const path = host?.dataset.textFilePreview
      if (
        !path ||
        !host ||
        anchor?.closest("[data-inline-chat-action] .eme-content-editable") ||
        (!input && (!s?.rangeCount || !(root ?? host).contains(s.focusNode)))
      )
        return clear()
      const quote = input
        ? input.value.slice(input.selectionStart, input.selectionEnd)
        : s?.toString()
      if (!quote?.trim()) return clear()
      const rect =
        input?.getBoundingClientRect() ??
        s?.getRangeAt(0).getBoundingClientRect?.()
      if (!rect || (!input && !rect.width && !rect.height)) return clear()
      const bounds = host.getBoundingClientRect()
      const top = Math.max(0, bounds.top) + 6
      const bottom = Math.min(innerHeight, bounds.bottom) - 36
      const above = rect.top - 36
      set({
        x: Math.max(6, bounds.left + 6, Math.min(innerWidth - 155, rect.left)),
        y: Math.max(
          top,
          Math.min(bottom, input || above >= top ? above : rect.bottom + 6)
        ),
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
