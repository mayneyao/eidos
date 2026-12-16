// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS as defaults } from "../shared/keyboard-shortcuts"
import { ShortcutButton, ShortcutHints } from "./shortcut-hints"

let host: HTMLElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("PointerEvent", MouseEvent)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  )
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
function render(macos: boolean, binding: string | null) {
  act(() =>
    root.render(
      <ShortcutHints
        macos={macos}
        shortcuts={{ ...defaults, "toggle-right-sidebar": binding }}
      >
        <ShortcutButton
          aria-label="工作区标签页"
          command="toggle-right-sidebar"
        >
          <span />
        </ShortcutButton>
      </ShortcutHints>
    )
  )
  const button = host.querySelector("button")!
  button.getBoundingClientRect = () => new DOMRect(80, 4, 28, 28)
  return button
}
const hint = () => document.querySelector('[role="tooltip"]')

it("delays hover, ignores movement inside an icon and cancels on click or exit", () => {
  const button = render(true, "Mod+Shift+B")
  expect(button.hasAttribute("title")).toBe(false)
  expect(button.getAttribute("aria-keyshortcuts")).toBe("Meta+Shift+B")
  const hover = () =>
    button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
  act(() => {
    hover()
    vi.advanceTimersByTime(200)
  })
  expect(hint()).toBeNull()
  act(() => {
    button.dispatchEvent(
      new PointerEvent("pointerout", {
        relatedTarget: button.firstChild,
        bubbles: true,
      })
    )
    vi.advanceTimersByTime(100)
  })
  expect(hint()?.querySelector("kbd")?.textContent).toBe("⌘⇧B")
  act(() => {
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
  })
  expect(hint()).toBeNull()
  act(() => {
    hover()
    button.dispatchEvent(new PointerEvent("pointerout", { bubbles: true }))
    vi.advanceTimersByTime(400)
  })
  expect(hint()).toBeNull()
})

it("shows the configured shortcut on keyboard focus, dismisses on Escape and omits unbound keys", () => {
  const button = render(false, "Mod+Alt+G")
  act(() => {
    button.focus()
    vi.advanceTimersByTime(0)
  })
  expect(hint()?.querySelector("kbd")?.textContent).toBe("Ctrl+Alt+G")
  act(() => {
    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
  })
  expect(hint()).toBeNull()
  expect(document.activeElement).toBe(button)
  render(false, null)
  expect(button.hasAttribute("aria-keyshortcuts")).toBe(false)
  act(() => {
    button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
    vi.advanceTimersByTime(300)
  })
  expect(hint()?.textContent).toBe("工作区标签页")
  expect(hint()?.querySelector("kbd")).toBeNull()
})
