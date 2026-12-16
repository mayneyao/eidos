// @vitest-environment jsdom
import { act, useEffect } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it } from "vitest"
import Guide from "./guide"
import { useGuide } from "./use-guide"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const host = document.createElement("div")
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  localStorage.clear()
  root = createRoot(host)
  document.body.append(host)
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})
function Workspace({
  id,
  fresh,
  guideEnabled = false,
}: {
  id?: string
  fresh: boolean
  guideEnabled?: boolean
}) {
  const { step, setFirstRun, show, close } = useGuide(id, guideEnabled)
  useEffect(() => setFirstRun(fresh), [fresh, setFirstRun])
  return (
    <>
      <button id="help" onClick={show}>
        Help
      </button>
      {step !== null && <Guide initialStep={step} onClose={close} />}
    </>
  )
}
function click(selector: string) {
  act(() => host.querySelector<HTMLButtonElement>(selector)!.click())
}
it("stays hidden and untriggered while the guide is disabled", () => {
  act(() => root.render(<Workspace fresh id="first" />))
  expect(host.querySelector("dialog")).toBeNull()
  click("#help")
  expect(host.querySelector("dialog")).toBeNull()
  expect(localStorage.getItem("eidos-lite:getting-started:seen")).toBeNull()
})
it("opens after the first Space, allows skipping and never reopens on a second Space or reload", () => {
  act(() => root.render(<Workspace fresh guideEnabled />))
  expect(host.querySelector("dialog")).toBeNull()
  act(() => root.render(<Workspace fresh guideEnabled id="first" />))
  expect(host.querySelector("dialog[open] .tour-stage")).toBeTruthy()
  click(".tour-footer button:nth-last-child(2)")
  act(() => root.render(<Workspace key="new" fresh guideEnabled id="second" />))
  expect(host.querySelector("dialog")).toBeNull()
})
it("keeps returning users in their workspace and lets them replay every lesson from help", () => {
  act(() => root.render(<Workspace fresh={false} guideEnabled id="recent" />))
  expect(host.querySelector("dialog")).toBeNull()
  click("#help")
  for (let i = 0; i < 9; i++) {
    const buttons = host.querySelectorAll<HTMLButtonElement>(
      ".tour-index div:not(.tour-restart)>button"
    )
    expect(buttons).toHaveLength(9)
    act(() => buttons[i]!.click())
    expect(host.querySelector(".tour-stage")).toBeTruthy()
    click(".tour-footer button")
  }
  click(".tour-restart button")
  click('[aria-label="Next"]')
  click('[aria-label="Next"]')
  click(".intro-send")
  click(".intro-open")
  expect(host.querySelector("[data-tour-side-chat]")).toBeTruthy()
  click(".tour-footer .primary")
  expect(host.querySelector("dialog")).toBeNull()
})
it("keeps keyboard focus on Next across steps and moves to heading when active control unmounts", () => {
  act(() => root.render(<Guide initialStep={0} onClose={() => {}} />))
  const close = host.querySelector<HTMLButtonElement>(".tour-close")!
  expect(document.activeElement).toBe(close)
  const restart = host.querySelector<HTMLButtonElement>(".tour-restart button")!
  act(() => {
    restart.focus()
    restart.click()
  })
  expect(document.activeElement).toBe(host.querySelector("#tour-heading"))
  const next = host.querySelector<HTMLButtonElement>('[aria-label="Next"]')!
  act(() => {
    next.focus()
    next.click()
  })
  expect(document.activeElement).toBe(next)
  expect(document.activeElement).not.toBe(close)
  act(() => next.click())
  expect(document.activeElement).toBe(
    host.querySelector(".tour-footer .primary")
  )
  expect(document.activeElement).not.toBe(close)
})
