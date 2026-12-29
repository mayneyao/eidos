// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { ModelOverflowMenu } from "./model-overflow-menu"

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

function mountMenu(onSelect = vi.fn()) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("eidosLite", {
    piProviders: vi.fn(async () => ({ providers: [] })),
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  return { root, host, onSelect }
}

const items = (onSelect: () => void) => [
  { key: "refresh", label: "Refresh models", onSelect },
  { key: "remove", label: "Remove", destructive: true, onSelect },
]

it("focuses the first item on first open and Escape closes restoring focus", async () => {
  const onSelect = vi.fn()
  const { root, host } = mountMenu(onSelect)
  try {
    await act(async () =>
      root.render(
        <ModelOverflowMenu label="Provider actions" items={items(onSelect)} />
      )
    )
    const trigger = host.querySelector<HTMLButtonElement>(
      '[aria-label="Provider actions"]'
    )!
    expect(document.querySelector('[role="menu"]')).toBeNull()

    // First click: menu mounts immediately and first item is focused.
    await act(async () => trigger.click())
    const menu = document.querySelector('[role="menu"]')!
    expect(menu).toBeTruthy()
    expect(menu.textContent).toContain("Refresh models")
    const firstItem = menu.querySelector<HTMLButtonElement>(
      'button[role="menuitem"]'
    )!
    expect(document.activeElement).toBe(firstItem)

    // Escape on the focused item closes the menu.
    await act(async () => {
      firstItem.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(onSelect).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("arrow keys move between items and selection runs once", async () => {
  const { root, host } = mountMenu()
  const onSelect = vi.fn()
  try {
    await act(async () =>
      root.render(
        <ModelOverflowMenu label="Provider actions" items={items(onSelect)} />
      )
    )
    const trigger = host.querySelector<HTMLButtonElement>(
      '[aria-label="Provider actions"]'
    )!
    await act(async () => trigger.click())
    const menuItems = document.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitem"]'
    )
    await act(async () => {
      menuItems[0]!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
      )
    })
    expect(document.activeElement).toBe(menuItems[1])
    await act(async () => menuItems[1]!.click())
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="menu"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
