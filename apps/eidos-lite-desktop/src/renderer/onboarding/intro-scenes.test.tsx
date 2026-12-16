// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { IntroScenes } from "./intro-scenes"

let root: ReturnType<typeof createRoot>
let host: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.createElement("div")
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})
function open(step: number) {
  const next = vi.fn()
  act(() => root.render(<IntroScenes key={step} step={step} onNext={next} />))
  return next
}
function press(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === label
  )
  if (!button) throw Error("Missing button " + label)
  act(() => button.click())
}
function shortcut(ctrlKey = false) {
  const event = new KeyboardEvent("keydown", {
    key: "j",
    metaKey: !ctrlKey,
    ctrlKey,
    cancelable: true,
  })
  act(() => {
    window.dispatchEvent(event)
  })
  return event.defaultPrevented
}
it("previews local files without leaving the first lesson until requested", () => {
  const next = open(1)
  expect(host.textContent).toContain("My reading list")
  press("Agenda.pdf")
  expect(host.textContent).toContain("Book club agenda")
  press("Books.eidos")
  expect(host.textContent).toContain("Dune")
  expect(next).not.toHaveBeenCalled()
  press("Open Books.eidos")
  expect(next).toHaveBeenCalledOnce()
})
it("shows the same six records in two views and opens a book", () => {
  open(2)
  expect(host.querySelectorAll("tbody tr")).toHaveLength(6)
  press("Gallery")
  const cards = host.querySelectorAll<HTMLButtonElement>(".intro-shelf button")
  expect(cards).toHaveLength(6)
  act(() => cards[1]!.click())
  expect(host.querySelector("h3")?.textContent).toBe("Dune")
  press("Back to Gallery")
  press("Grid")
  expect(host.querySelector("tbody")?.textContent).toContain("Dune")
})
it("retains the draft across file references, then edits the imported table via side chat", () => {
  open(3)
  expect(shortcut()).toBe(false)
  press("@Books.md")
  expect(host.textContent).toContain("My reading list")
  press("Back to chat")
  press("@Books.eidos")
  expect(host.textContent).toContain("No records yet")
  press("Back to chat")
  press("Send example")
  press("@Books.eidos")
  expect(host.querySelectorAll("tbody tr")).toHaveLength(6)
  expect(host.querySelector(".intro-tag")).toBeNull()
  expect(shortcut()).toBe(true)
  press("Send example")
  expect(host.querySelector(".intro-updated")?.textContent).toContain(
    "DuneFictionReading"
  )
  expect(shortcut(true)).toBe(true)
  expect(host.querySelector(".intro-chat-side")).toBeNull()
  press("Back to chat")
  expect(shortcut()).toBe(false)
  open(1)
  open(3)
  press("@Books.eidos")
  expect(host.textContent).toContain("No records yet")
})
