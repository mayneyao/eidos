import { act } from "react"
import { createRoot } from "react-dom/client"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { FORMAT_TEXT_COMMAND, type LexicalEditor } from "lexical"
import { MarkdownEditor } from "./markdown-editor"
import { eidosMarkdownPlugins } from "../plugin-system/builtins"
import { defineMarkdownPlugin } from "../plugin-system/plugin-api"
import {
  findMobileCaretScroller,
  mobileCaretScrollDelta,
  mobileSelectionKey,
} from "../plugins/mobile-toolbar-plugin"

let capturedEditor: LexicalEditor
function CaptureEditor() {
  ;[capturedEditor] = useLexicalComposerContext()
  return null
}
const capturePlugin = defineMarkdownPlugin({
  apiVersion: 1,
  id: "test.mobile-toolbar",
  version: "1.0.0",
  behaviors: [{ id: "test.mobile-toolbar.capture", component: CaptureEditor }],
})

it("scrolls only when the caret falls outside the visible band above the dock", () => {
  expect(mobileCaretScrollDelta({ top: 100, bottom: 120 }, 0, 600)).toBe(0)
  expect(mobileCaretScrollDelta({ top: 620, bottom: 640 }, 0, 600)).toBe(52)
  expect(mobileCaretScrollDelta({ top: 10, bottom: 30 }, 200, 800)).toBe(-202)
  expect(
    mobileCaretScrollDelta({ top: Number.NaN, bottom: Number.NaN }, 0, 600)
  ).toBe(0)
})

it("keys selections by anchor, focus, format and style", () => {
  const base = {
    anchor: { key: "a", offset: 1 },
    focus: { key: "b", offset: 2 },
    format: 1,
    style: "font-weight:700",
  }
  expect(mobileSelectionKey(base)).toBe(
    mobileSelectionKey(structuredClone(base))
  )
  expect(
    mobileSelectionKey({ ...base, focus: { key: "b", offset: 3 } })
  ).not.toBe(mobileSelectionKey(base))
  expect(mobileSelectionKey({ ...base, format: 0 })).not.toBe(
    mobileSelectionKey(base)
  )
  expect(mobileSelectionKey({ ...base, style: "" })).not.toBe(
    mobileSelectionKey(base)
  )
  // Direction is part of the identity: a reversed range shows the same
  // text format but restores a different caret direction.
  expect(
    mobileSelectionKey({
      anchor: base.focus,
      focus: base.anchor,
      format: 1,
      style: base.style,
    })
  ).not.toBe(mobileSelectionKey(base))
})

it("finds the nearest scrollable ancestor and stops at the document body", () => {
  const styleSpy = vi.spyOn(window, "getComputedStyle").mockImplementation(
    (element) =>
      ({
        overflowY:
          (element as HTMLElement).dataset.scroll === "auto"
            ? "auto"
            : "visible",
      }) as CSSStyleDeclaration
  )
  try {
    const tall = (element: HTMLElement) => {
      Object.defineProperties(element, {
        scrollHeight: { configurable: true, value: 900 },
        clientHeight: { configurable: true, value: 100 },
      })
      return element
    }
    const outer = tall(document.createElement("div"))
    outer.dataset.scroll = "auto"
    const inner = tall(document.createElement("div"))
    const root = document.createElement("div")
    outer.append(inner)
    inner.append(root)
    // Inner is tall but not a scroll container; outer is both.
    expect(findMobileCaretScroller(root)).toBe(outer)
    const plain = document.createElement("div")
    const plainRoot = document.createElement("div")
    plain.append(plainRoot)
    expect(findMobileCaretScroller(plainRoot)).toBeNull()
  } finally {
    styleSpy.mockRestore()
  }
})

it("opens touch panels without changing text and restores the selection for formatting", async () => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const dismiss = vi.fn()
  const changed = vi.fn()
  const click = async (label: string) => {
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
        .click()
    )
  }
  const stripButton = (label: string) =>
    host.querySelector<HTMLButtonElement>(
      `.eme-mobile-toolbar button[aria-label="${label}"]`
    )!
  try {
    await act(async () =>
      root.render(
        <MarkdownEditor
          documentKey="touch-test"
          markdown="Hello world"
          onMarkdownChange={changed}
          toolbarMode="mobile"
          autoFocus
          onDismissKeyboard={dismiss}
        />
      )
    )
    // One compact strip: direct Bold/Italic beside the panel toggles.
    expect(
      [...host.querySelectorAll(".eme-mobile-toolbar button")].map((button) =>
        button.getAttribute("aria-label")
      )
    ).toEqual([
      "Insert block",
      "Text format",
      "Bold",
      "Italic",
      "Undo",
      "Redo",
      "Outdent",
      "Indent",
      "Hide keyboard",
    ])
    const editable = host.querySelector<HTMLElement>(
      '[contenteditable="true"]'
    )!
    await act(async () => {
      editable.focus()
      const text = editable.querySelector("p")!.firstChild!
      const range = document.createRange()
      range.selectNodeContents(text)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
    })
    // Direct strip formatting keeps the saved selection and does not
    // open a panel or dismiss the keyboard.
    await act(async () => stripButton("Bold").click())
    expect(editable.querySelector("strong, b, .eme-text-bold")).not.toBeNull()
    expect(host.querySelector(".eme-mobile-panel")).toBeNull()
    expect(dismiss).not.toHaveBeenCalled()
    expect(stripButton("Bold").getAttribute("aria-pressed")).toBe("true")
    await click("Text format")
    expect(host.querySelector(".eme-insert-trigger")).toBeNull()
    expect(host.querySelector(".eme-block-drag-handle")).toBeNull()
    expect(dismiss).toHaveBeenCalledOnce()
    expect(host.querySelector(".eme-mobile-panel")).not.toBeNull()
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '.eme-mobile-panel button[aria-label="Bold"]'
        )!
        .click()
    )
    expect(host.querySelector(".eme-mobile-panel")).toBeNull()
    expect(editable.textContent).toBe("Hello world")
    await click("Insert block")
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '.eme-mobile-panel button[aria-label="Heading 1"]'
        )!
        .click()
    )
    expect(editable.querySelector("h1")?.textContent).toBe("Hello world")
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("keeps one draft strip before focus and routes file links and images to the host", async () => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const pick = vi.fn(async () => [])
  const change = vi.fn()
  try {
    await act(async () =>
      root.render(
        <MarkdownEditor
          documentKey="draft"
          markdown="Existing note"
          onMarkdownChange={change}
          toolbarMode="mobile"
          mobileDraftShortcuts
          onImportFiles={pick}
        />
      )
    )
    // The single strip is present and visible before focus as well as
    // after it; draft mode adds list/import/indent actions directly.
    expect(document.activeElement).not.toBe(
      host.querySelector('[contenteditable="true"]')
    )
    const actions = [
      ...host.querySelectorAll<HTMLButtonElement>(".eme-mobile-toolbar button"),
    ]
    expect(actions.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Insert block",
      "Text format",
      "Bold",
      "Italic",
      "Bulleted list",
      "Link to a file",
      "Image",
      "Outdent",
      "Indent",
      "Undo",
      "Redo",
      "Hide keyboard",
    ])
    const byLabel = (label: string) =>
      actions.find((button) => button.getAttribute("aria-label") === label)!
    await act(async () => byLabel("Link to a file").click())
    await act(async () => byLabel("Image").click())
    expect(pick.mock.calls).toEqual([
      [expect.objectContaining({ kind: "file" })],
      [expect.objectContaining({ kind: "image" })],
    ])
    expect(change).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("updates the strip active state only when the format actually changes", async () => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  // jsdom has no Range.getBoundingClientRect, which Lexical reads when
  // restoring a collapsed DOM selection.
  const originalRangeRect = Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect"
  )
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(0, 0, 10, 20),
  })
  vi.spyOn(window, "scrollBy").mockImplementation(() => {})
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const stripButton = (label: string) =>
    host.querySelector<HTMLButtonElement>(
      `.eme-mobile-toolbar button[aria-label="${label}"]`
    )!
  const selectText = async (
    content: string,
    start: number,
    end: number
  ): Promise<void> => {
    // Drive the selection through the DOM, as a touch selection does:
    // Lexical recomputes the selection format from the DOM range, while a
    // programmatic TextNode.select() keeps the previous format bit.
    const editable = host.querySelector<HTMLElement>(
      '[contenteditable="true"]'
    )!
    await act(async () => {
      editable.focus()
      const walker = document.createTreeWalker(editable, NodeFilter.SHOW_TEXT)
      let node: Text | null
      let target: Text | null = null
      while ((node = walker.nextNode() as Text | null)) {
        if (node.data === content) {
          target = node
          break
        }
      }
      if (!target) throw new Error(`text node not found: ${content}`)
      const range = document.createRange()
      range.setStart(target, start)
      range.setEnd(target, end)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
  try {
    await act(async () =>
      root.render(
        <MarkdownEditor
          documentKey="active-dedupe"
          markdown="**Bold** plain"
          onMarkdownChange={() => {}}
          toolbarMode="mobile"
          autoFocus
          plugins={[...eidosMarkdownPlugins, capturePlugin]}
        />
      )
    )
    await selectText("Bold", 0, 4)
    expect(stripButton("Bold").getAttribute("aria-pressed")).toBe("true")
    // Equivalent active state: caret moves inside the same bold run.
    await selectText("Bold", 1, 3)
    expect(stripButton("Bold").getAttribute("aria-pressed")).toBe("true")
    expect(stripButton("Italic").getAttribute("aria-pressed")).toBe("false")
    // A real format change still updates the strip: toggle bold off and
    // back on for the current selection.
    await act(async () =>
      capturedEditor.update(
        () => capturedEditor.dispatchCommand(FORMAT_TEXT_COMMAND, "bold"),
        { discrete: true }
      )
    )
    expect(stripButton("Bold").getAttribute("aria-pressed")).toBe("false")
    await act(async () =>
      capturedEditor.update(
        () => capturedEditor.dispatchCommand(FORMAT_TEXT_COMMAND, "bold"),
        { discrete: true }
      )
    )
    expect(stripButton("Bold").getAttribute("aria-pressed")).toBe("true")
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    if (originalRangeRect)
      Object.defineProperty(
        Range.prototype,
        "getBoundingClientRect",
        originalRangeRect
      )
    else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
  }
})

it("coalesces caret checks per frame, reuses the scroller, and skips IME composition", async () => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement("div")
  host.style.overflowY = "auto"
  Object.defineProperties(host, {
    scrollHeight: { configurable: true, value: 4000 },
    clientHeight: { configurable: true, value: 200 },
  })
  document.body.append(host)
  const root = createRoot(host)
  const hostScrollBy = vi.fn()
  host.scrollBy = hostScrollBy
  const originalRangeRect = Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect"
  )
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(0, 1900, 10, 20),
  })
  const rafQueue = new Map<number, FrameRequestCallback>()
  let rafId = 0
  try {
    await act(async () =>
      root.render(
        <MarkdownEditor
          documentKey="caret-coalesce"
          markdown="Hello world"
          onMarkdownChange={() => {}}
          toolbarMode="mobile"
          autoFocus
          plugins={[...eidosMarkdownPlugins, capturePlugin]}
        />
      )
    )
    const editable = host.querySelector<HTMLElement>(
      '[contenteditable="true"]'
    )!
    await act(async () => {
      editable.focus()
      const walker = document.createTreeWalker(editable, NodeFilter.SHOW_TEXT)
      const text = walker.nextNode() as Text
      const range = document.createRange()
      range.setStart(text, 2)
      range.collapse(true)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
    })
    document.dispatchEvent(new Event("selectionchange"))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    hostScrollBy.mockClear()
    rafQueue.clear()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      rafId += 1
      rafQueue.set(rafId, callback)
      return rafId
    })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafQueue.delete(id)
    })
    const flushFrames = () => {
      const callbacks = [...rafQueue.values()]
      rafQueue.clear()
      for (const callback of callbacks) callback(performance.now())
    }
    const dispatchSelections = async (count: number) => {
      await act(async () => {
        for (let index = 0; index < count; index += 1)
          document.dispatchEvent(new Event("selectionchange"))
      })
    }
    // A burst of selection changes in one frame schedules one check.
    await dispatchSelections(3)
    expect(rafQueue.size).toBe(1)
    flushFrames()
    expect(hostScrollBy).toHaveBeenCalledOnce()
    expect(hostScrollBy.mock.calls[0][0].top).toBeGreaterThan(0)
    // The cached scroller is revalidated with a single style read instead
    // of re-walking every ancestor on each frame.
    const styleReads: Element[] = []
    const originalGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      styleReads.push(element)
      return originalGetComputedStyle(element)
    })
    await dispatchSelections(1)
    flushFrames()
    expect(styleReads.filter((element) => element === host)).toHaveLength(1)
    expect(hostScrollBy).toHaveBeenCalledTimes(2)
    vi.restoreAllMocks()
    // While IME composition owns the range, the caret is left alone; the
    // check runs again once composition ends.
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 1900, 10, 20),
    })
    const rafQueue2 = new Map<number, FrameRequestCallback>()
    let rafId2 = 0
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      rafId2 += 1
      rafQueue2.set(rafId2, callback)
      return rafId2
    })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafQueue2.delete(id)
    })
    const flush2 = () => {
      const callbacks = [...rafQueue2.values()]
      rafQueue2.clear()
      for (const callback of callbacks) callback(performance.now())
    }
    vi.spyOn(capturedEditor, "isComposing").mockReturnValue(true)
    await dispatchSelections(1)
    flush2()
    expect(hostScrollBy).toHaveBeenCalledTimes(2)
    vi.spyOn(capturedEditor, "isComposing").mockReturnValue(false)
    await dispatchSelections(1)
    flush2()
    expect(hostScrollBy).toHaveBeenCalledTimes(3)
  } finally {
    vi.restoreAllMocks()
    await act(async () => root.unmount())
    host.remove()
    if (originalRangeRect)
      Object.defineProperty(
        Range.prototype,
        "getBoundingClientRect",
        originalRangeRect
      )
    else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
  }
})
