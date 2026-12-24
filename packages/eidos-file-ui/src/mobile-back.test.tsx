import { act } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, it, vi } from "vitest"
import {
  handleMobileBack,
  useMobileBack,
  useMobileOverlay,
} from "./mobile-back"
vi.mock("./context", () => ({
  useEidosFileUI: () => ({ interactionMode: "mobile" }),
}))
;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

describe("native mobile back", () => {
  it("counts nested sheets separately from full-page properties", async () => {
    const request = vi.fn().mockResolvedValue(null)
    function Editor() {
      useMobileOverlay(request)
      return null
    }
    const root = createRoot(document.createElement("div"))
    const sheet = document.createElement("div")
    sheet.className = "eidos-mobile-cell-backdrop"
    const page = document.createElement("div")
    page.dataset.mobilePropertyRoute = ""
    const nested = sheet.cloneNode()
    await act(async () => root.render(<Editor />))
    try {
      document.body.append(sheet)
      await Promise.resolve()
      document.body.append(page)
      await Promise.resolve()
      document.body.append(nested)
      await Promise.resolve()
      sheet.remove()
      page.remove()
      document.body.removeChild(nested)
      await Promise.resolve()
      expect(request.mock.calls).toEqual([
        ["editor.overlay", { depth: 1, fullPage: false }],
        ["editor.overlay", { depth: 0, fullPage: true }],
        ["editor.overlay", { depth: 1, fullPage: true }],
        ["editor.overlay", { depth: 0, fullPage: false }],
      ])
    } finally {
      await act(async () => root.unmount())
      sheet.remove()
      page.remove()
      nested.parentNode?.removeChild(nested)
    }
    expect(window.eidosDismissOverlay).toBeUndefined()
  })

  it("dismisses a popup before its record and removes unmounted handlers", async () => {
    const container = document.createElement("div"),
      close = vi.fn()
    const root = createRoot(container)
    function Record() {
      useMobileBack(close)
      return null
    }
    await act(async () => root.render(<Record />))
    const overlay = document.createElement("div")
    overlay.setAttribute("role", "dialog")
    overlay.getClientRects = () => [{ width: 320 }] as unknown as DOMRectList
    document.body.append(overlay)
    const escape = vi.fn()
    document.addEventListener("keydown", escape)
    try {
      expect(handleMobileBack()).toBe(true)
      expect(escape).toHaveBeenCalled()
      expect(close).not.toHaveBeenCalled()
      overlay.remove()
      expect(handleMobileBack()).toBe(true)
      expect(close).toHaveBeenCalledOnce()
      await act(async () => root.unmount())
      expect(handleMobileBack()).toBe(false)
    } finally {
      overlay.remove()
      document.removeEventListener("keydown", escape)
    }
  })
})
