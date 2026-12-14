// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { AddToChat, SelectionAction } from "./workbench/resources"
import { MarkdownEditorSurface } from "./markdown-editor-surface"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

it("quotes a Markdown selection once from its own formatting toolbar", async () => {
  await import("@eidos.space/markdown/presets")
  Range.prototype.getBoundingClientRect = () => new DOMRect(100, 100, 50, 20)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  HTMLElement.prototype.scrollIntoView = () => {}
  Object.assign(window, { eidosLite: { openExternalUrl: vi.fn() } })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host),
    add = vi.fn()
  try {
    await act(async () =>
      root.render(
        <AddToChat.Provider value={add}>
          <section data-text-file-preview="docs/a.md">
            <MarkdownEditorSurface
              documentKey="quote"
              relativePath="docs/a.md"
              content={"first paragraph\n\nsecond paragraph"}
              editingMode="wysiwyg"
              theme="light"
              onChange={() => {}}
            />
          </section>
          <SelectionAction add={add} />
        </AddToChat.Provider>
      )
    )
    await vi.waitFor(() =>
      expect(host.querySelectorAll(".eme-content-editable p")).toHaveLength(2)
    )
    const editable = host.querySelector<HTMLElement>(".eme-content-editable")!
    const paragraphs = editable.querySelectorAll("p")
    const selection = window.getSelection()!
    await act(async () => {
      editable.focus()
      selection.setBaseAndExtent(
        paragraphs[0].querySelector("span")!.firstChild!,
        6,
        paragraphs[1].querySelector("span")!.firstChild!,
        6
      )
      document.dispatchEvent(new Event("selectionchange"))
      editable.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 45))
    })
    expect(host.querySelector(".pi-selection-action")).toBeNull()
    const button = host.querySelector<HTMLButtonElement>(
      '.eme-floating-toolbar[data-visible="true"] button[aria-label="Add to chat"]'
    )!
    expect(button).toBeTruthy()
    const quote = selection.toString()
    expect(quote).toContain("paragraph")
    expect(quote).toContain("second")
    await act(async () => {
      expect(
        button.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true })
        )
      ).toBe(false)
      button.click()
    })
    expect(add).toHaveBeenCalledExactlyOnceWith([{ path: "docs/a.md", quote }])
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("keeps external search focus when the real Markdown surface rerenders", async () => {
  await import("@eidos.space/markdown/presets")
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  HTMLElement.prototype.scrollIntoView = () => {}
  Object.assign(window, { eidosLite: { openExternalUrl: vi.fn() } })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = () => (
    <>
      <input aria-label="External search" />
      <MarkdownEditorSurface
        documentKey="focus"
        relativePath="note.md"
        content={"# Note\n\nBody"}
        editingMode="wysiwyg"
        theme="light"
        onChange={() => {}}
      />
    </>
  )
  try {
    await act(async () => root.render(render()))
    await vi.waitFor(() =>
      expect(host.querySelector('[contenteditable="true"]')).not.toBeNull()
    )
    const editable = host.querySelector<HTMLElement>(
      '[contenteditable="true"]'
    )!
    await act(async () => {
      editable.focus()
      const text = editable.querySelector("p")!.firstChild!
      window.getSelection()!.setBaseAndExtent(text, 1, text, 1)
      document.dispatchEvent(new Event("selectionchange"))
    })
    const input = host.querySelector("input")!
    input.focus()
    expect(document.activeElement).toBe(input)
    await act(async () => root.render(render()))
    expect(document.activeElement).toBe(input)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
