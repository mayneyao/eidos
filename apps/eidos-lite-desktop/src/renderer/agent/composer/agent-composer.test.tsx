// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, expect, vi } from "vitest"
import { $getRoot, getNearestEditorFromDOMNode } from "lexical"
import { AgentComposer } from "./agent-composer"

it("edits Markdown, keeps plain file names and clears rich content on send", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
    configurable: true,
    get() {
      return this.contentEditable === "true"
    },
  })
  const host = document.body.appendChild(document.createElement("section"))
  const root = createRoot(host)
  const change = vi.fn()
  const render = (value: string) =>
    act(async () =>
      root.render(
        <AgentComposer
          value={value}
          placeholder="Ask"
          onKeyDown={() => {}}
          onImages={() => {}}
          onChange={change}
        />
      )
    )
  try {
    await render("**hello**\nfile_name.png")
    const box = host.querySelector<HTMLElement>('[role="textbox"]')!
    expect(box.querySelector("strong")?.textContent).toBe("hello")
    const editor = getNearestEditorFromDOMNode(box)!
    await act(async () =>
      editor.update(
        () => {
          $getRoot().getAllTextNodes().at(-1)!.toggleFormat("italic")
        },
        { discrete: true }
      )
    )
    expect(change).toHaveBeenLastCalledWith("**hello**\n*file_name.png*", 25)
    await render("")
    expect(box.textContent).toBe("")
  } finally {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(HTMLElement.prototype, "isContentEditable")
    vi.unstubAllGlobals()
  }
})
