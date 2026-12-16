// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"

import { DataScenes } from "./data-scenes"

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.createElement("div")
  root = createRoot(host)
  vi.stubGlobal(
    "eidosLite",
    new Proxy(
      {},
      {
        get() {
          throw new Error("Onboarding may not call the host")
        },
      }
    )
  )
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

function open(step: number) {
  act(() => root.render(<DataScenes step={step} key={step} />))
}

function press(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find(
    (item) =>
      (item.getAttribute("aria-label") ?? item.textContent?.trim()) === label
  )
  if (!button) throw new Error("Missing button " + label)
  act(() => button.click())
}

it("rehearses saving a historical copy and resets when the lesson is reopened", () => {
  open(4)
  press("Save before copy")
  expect(host.textContent).toContain("Demo copy saved")
  open(5)
  open(4)
  press("Save before copy")
  press("Try again")
  expect(host.textContent).not.toContain("Demo copy saved")
})

it("separates device pairing, sharing and phone-initiated sync", () => {
  open(5)
  press("Enable")
  press("Allow pairing only")
  expect(host.textContent).toContain("Waiting for a shared Space")
  expect(host.textContent).not.toContain("Download & sync")
  press("Share this Space")
  press("Previous step")
  press("Share this Space")
  press("Download & sync")
  expect(host.textContent).toContain("6 books synced")
  press("Try again")
  expect(host.textContent).toContain("Enable")
})

it("opens an offline gallery with drill-down and return after simulated publish", () => {
  open(6)
  expect(host.textContent).toContain("Public")
  press("Simulate publish")
  press("View website")
  expect(host.querySelectorAll(".tour-data-site button")).toHaveLength(6)
  const card = host.querySelector<HTMLButtonElement>(".tour-data-site button")
  act(() => card?.click())
  expect(host.querySelector(".tour-data-detail h3")?.textContent).toBe(
    "The Little Prince"
  )
  press("Back")
  expect(host.querySelectorAll(".tour-data-site button")).toHaveLength(6)
  press("Back")
  press("Start over")
  expect(host.textContent).toContain("Simulate publish")
  expect(host.querySelector("a")).toBeNull()
})
