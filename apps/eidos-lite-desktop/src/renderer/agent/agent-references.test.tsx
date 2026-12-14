// @vitest-environment jsdom
import { SelectionAction } from "../workbench/resources"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import {
  ReplySelection,
  splitReferences,
  withReferences,
} from "./agent-references"

it("keeps Unicode quotes and explicit row references intact and rejects unsafe targets", () => {
  const refs = [
    { chatQuote: "选中的回答\n第二行" },
    { path: "记录 (1).md", quote: "a\n[Space references]\n你好" },
    { path: "db.eidos", tableId: "t", rowIds: ["abc", "xyz"] },
  ]
  expect(splitReferences(withReferences("summarize", refs))).toEqual({
    body: "summarize",
    refs,
  })
  for (const path of ["../escape", "/absolute", "a/../b", "C:\\data"]) {
    const text = withReferences("data", [{ path }])
    expect(splitReferences(text)).toEqual({ body: text, refs: [] })
  }
})
it("routes a single reply selection to the chosen composer and dismisses stale selections", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("section")
  document.body.append(host)
  const root = createRoot(host)
  const add = vi.fn(),
    ask = vi.fn()
  const buttons = () =>
    document.querySelectorAll<HTMLButtonElement>(".pi-reply-actions button")
  const select = async (across = false) => {
    const blocks = host.querySelectorAll("[data-reply-text]")
    const range = document.createRange()
    range.setStart(blocks[0].firstChild!, 2)
    range.setEnd(blocks[across ? 1 : 0].firstChild!, 4)
    range.getBoundingClientRect = () => new DOMRect(20, 100, 80, 20)
    await act(async () => {
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      blocks[0].dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
    })
  }
  try {
    await act(async () =>
      root.render(
        <>
          <article className="pi-assistant">
            <p data-reply-text="">前文引用后文</p>
          </article>
          <article className="pi-assistant">
            <p data-reply-text="">另一条回答</p>
          </article>
          <ReplySelection log={{ current: host }} add={add} ask={ask} />
        </>
      )
    )
    await select(true)
    expect(buttons()).toHaveLength(0)
    await select()
    expect([...buttons()].map((b) => b.textContent)).toEqual([
      "Add to chat",
      "Ask in side chat",
    ])
    await act(async () => buttons()[0].click())
    expect(add).toHaveBeenCalledWith([{ chatQuote: "引用" }])
    expect(ask).not.toHaveBeenCalled()
    expect(buttons()).toHaveLength(0)
    await select()
    await act(async () => buttons()[1].click())
    expect(ask).toHaveBeenCalledWith([{ chatQuote: "引用" }])
    expect(add).toHaveBeenCalledTimes(1)
    await select()
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape" }))
    })
    expect(buttons()).toHaveLength(0)
  } finally {
    window.getSelection()?.removeAllRanges()
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
it("quotes only highlighted text from an editor in the Space", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("section")
  document.body.append(host)
  const root = createRoot(host),
    add = vi.fn()
  try {
    await act(async () =>
      root.render(
        <>
          <section data-text-file-preview="docs/a.md">
            <textarea defaultValue="before chosen after" />
          </section>
          <SelectionAction add={add} />
        </>
      )
    )
    const field = host.querySelector("textarea")!
    field.focus()
    field.setSelectionRange(7, 13)
    await act(async () => {
      field.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
    })
    expect(add).not.toHaveBeenCalled()
    await act(async () => host.querySelector("button")!.click())
    expect(add).toHaveBeenCalledWith([{ path: "docs/a.md", quote: "chosen" }])
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
