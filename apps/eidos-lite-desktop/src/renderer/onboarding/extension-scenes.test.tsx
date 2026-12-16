// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it } from "vitest"
import { ExtensionScenes } from "./extension-scenes"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
function setup(step: number) {
  const host = document.createElement("div")
  const root = createRoot(host)
  act(() => root.render(<ExtensionScenes step={step} />))
  const click = (label: string) => {
    const button = Array.from(host.querySelectorAll("button")).find(
      (el) =>
        el.textContent === label || el.getAttribute("aria-label") === label
    )
    expect(button, label).toBeDefined()
    act(() => button!.click())
  }
  return { host, click, close: () => act(() => root.unmount()) }
}
it("offers a marketplace viewer or a reviewed Agent proposal for the same note", () => {
  const { host, click, close } = setup(7)
  try {
    click("Explore Marketplace")
    click("Install…")
    click("Enable in this Space")
    click("Markmap")
    expect(host.querySelector(".ext-map")).toBeTruthy()
    click("View source")
    expect(host.textContent).toContain("# My books")
    click("Ask Pite")
    expect(host.textContent).toContain("Markmap")
    click("Send example")
    expect(host.textContent).toContain("Read current file only")
    click("Install and enable")
    click("Mind map")
    expect(host.querySelector(".ext-map")).toBeTruthy()
  } finally {
    close()
  }
})
it("lets Agent regroup the draft without changing the six source rows", () => {
  const { host, click, close } = setup(8)
  try {
    click("Send example")
    click("Group by topic instead.")
    click("Add to list")
    expect(host.querySelector(".ext-bars")?.textContent).toContain("Fiction2")
    click("Grid")
    expect(host.querySelectorAll("tbody tr")).toHaveLength(6)
    click("Chart")
    expect(host.textContent).toContain("Society")
  } finally {
    close()
  }
})
it("saves the revised rule before applying it and supports undo", () => {
  const { host, click, close } = setup(9)
  try {
    click("Send example")
    click("Missing phone numbers are urgent too.")
    click("Save action")
    expect(host.querySelectorAll(".ext-pill")).toHaveLength(0)
    click("Prioritize")
    expect(host.querySelectorAll('[data-priority="0"]')).toHaveLength(3)
    click("6 updated · Undo")
    expect(host.querySelectorAll(".ext-pill")).toHaveLength(0)
  } finally {
    close()
  }
})
