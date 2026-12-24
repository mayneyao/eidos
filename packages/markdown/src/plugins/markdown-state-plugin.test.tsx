import { act, createRef, useState, type RefObject } from "react"
import { createRoot, type Root } from "react-dom/client"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $createNodeSelection,
  $getSelection,
  $getRoot,
  $isRangeSelection,
  $setSelection,
  HISTORY_PUSH_TAG,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
} from "lexical"
import { MarkdownEditor } from "../editor/markdown-editor"
import { eidosMarkdownPlugins } from "../plugin-system/builtins"
import { defineMarkdownPlugin } from "../plugin-system/plugin-api"
import {
  MARKDOWN_DEFER_IDLE_MS,
  MARKDOWN_DEFER_MAX_MS,
} from "./markdown-state-plugin"

let editor: LexicalEditor
function CaptureEditor() {
  ;[editor] = useLexicalComposerContext()
  return null
}
const capture = defineMarkdownPlugin({
  apiVersion: 1,
  id: "test.capture-state-editor",
  version: "1.0.0",
  behaviors: [
    { id: "test.capture-state-editor.capture", component: CaptureEditor },
  ],
})

let host: HTMLDivElement
let root: Root
const change = vi.fn()
const error = vi.fn()
const save = vi.fn()
const originalRangeRect = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getBoundingClientRect"
)
type FlushRef = RefObject<(() => void) | null>

function renderEditor(
  markdown: string,
  props: {
    flushMarkdownRef?: FlushRef
    toolbarMode?: "floating" | "mobile"
  } = {}
) {
  return (
    <MarkdownEditor
      documentKey="defer-test"
      markdown={markdown}
      plugins={[...eidosMarkdownPlugins, capture]}
      onMarkdownChange={change}
      onError={error}
      onSaveRequest={save}
      showToolbar={props.toolbarMode === "mobile"}
      toolbarMode={props.toolbarMode}
      flushMarkdownRef={props.flushMarkdownRef}
    />
  )
}

async function render(markdown: string, props = {}) {
  await act(async () => root.render(renderEditor(markdown, props)))
}

async function type(text: string, tag?: string) {
  await act(async () =>
    editor.update(
      () => {
        const rootNode = $getRoot()
        const last = rootNode.getLastChild()
        if (!last) throw new Error("Expected an editable block")
        last.selectEnd()
        const current = $getSelection()
        if ($isRangeSelection(current)) current.insertText(text)
      },
      tag ? { tag } : undefined
    )
  )
}

beforeEach(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  change.mockClear()
  error.mockClear()
  save.mockClear()
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(0, 0, 1, 20),
  })
  vi.spyOn(window, "scrollBy").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  act(() => root.unmount())
  host.remove()
  document.getSelection()?.removeAllRanges()
  vi.restoreAllMocks()
  if (originalRangeRect)
    Object.defineProperty(
      Range.prototype,
      "getBoundingClientRect",
      originalRangeRect
    )
  else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
})

it("defers plain typing until the idle window, then emits once", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef })
  expect(flushRef.current).toBeTypeOf("function")
  vi.useFakeTimers()
  await type("a")
  await type("b")
  expect(change).not.toHaveBeenCalled()
  await act(async () => {
    vi.advanceTimersByTime(MARKDOWN_DEFER_IDLE_MS + 50)
  })
  expect(change).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenLastCalledWith("Helloab")
  expect(error).not.toHaveBeenCalled()
})

it("flushes the last character synchronously through the host ref", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef })
  await type("!")
  expect(change).not.toHaveBeenCalled()
  await act(async () => flushRef.current?.())
  expect(change).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenLastCalledWith("Hello!")
  // A second flush is a no-op: the pending text was emitted exactly once.
  await act(async () => flushRef.current?.())
  expect(change).toHaveBeenCalledTimes(1)
})

it("bounds continuous typing to the maximum defer window", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef })
  vi.useFakeTimers()
  await type("a")
  for (let index = 0; index < 4; index += 1) {
    await act(async () => {
      vi.advanceTimersByTime(50)
    })
    await type("x")
  }
  expect(change).not.toHaveBeenCalled()
  await act(async () => {
    vi.advanceTimersByTime(50)
  })
  expect(MARKDOWN_DEFER_MAX_MS).toBe(220)
  expect(change).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenLastCalledWith("Helloaxxxx")
})

it("emits synchronously without the opt-in ref", async () => {
  await render("Hello")
  await type("a")
  expect(change).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenLastCalledWith("Helloa")
})

it("emits tagged updates and composition updates synchronously", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef })
  await type("a", HISTORY_PUSH_TAG)
  expect(change).toHaveBeenLastCalledWith("Helloa")
  change.mockClear()
  vi.spyOn(editor, "isComposing").mockReturnValue(true)
  await type("b")
  expect(change).toHaveBeenLastCalledWith("Helloab")
  vi.restoreAllMocks()
})

it("drains pending text before an explicit save shortcut", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef })
  await type("!")
  expect(change).not.toHaveBeenCalled()
  await act(async () => {
    editor.dispatchCommand(
      KEY_DOWN_COMMAND,
      new KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: true })
    )
  })
  expect(save).toHaveBeenLastCalledWith("Hello!")
  expect(change).toHaveBeenLastCalledWith("Hello!")
})

it("drains pending text on blur", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef })
  await type("!")
  expect(change).not.toHaveBeenCalled()
  const editable = host.querySelector<HTMLElement>(".eme-content-editable")!
  await act(async () => {
    editable.dispatchEvent(new Event("focusout", { bubbles: true }))
  })
  expect(change).toHaveBeenLastCalledWith("Hello!")
})

it("drains pending text before opening a source-range editor", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  // Controlled host: feeds each emitted change back as the `markdown`
  // prop, like a real autosave host, so opening the draft does not
  // observe the pre-flush prop as an external change.
  function Controlled() {
    const [value, setValue] = useState("Hello world")
    return (
      <MarkdownEditor
        documentKey="defer-test"
        markdown={value}
        plugins={[...eidosMarkdownPlugins, capture]}
        onMarkdownChange={(next) => {
          change(next)
          setValue(next)
        }}
        onError={error}
        onSaveRequest={save}
        flushMarkdownRef={flushRef}
      />
    )
  }
  await act(async () => root.render(<Controlled />))
  await type("!")
  expect(change).not.toHaveBeenCalled()
  await act(async () => {
    editor.update(
      () => {
        const first = $getRoot().getFirstChildOrThrow()
        const selection = $createNodeSelection()
        selection.add(first.getKey())
        $setSelection(selection)
      },
      { discrete: true }
    )
    editor.dispatchCommand(
      KEY_DOWN_COMMAND,
      new KeyboardEvent("keydown", { key: "e", cancelable: true })
    )
  })
  expect(change).toHaveBeenLastCalledWith("Hello world!")
  const textarea = host.querySelector<HTMLTextAreaElement>(
    "[data-source-range-textarea='true']"
  )!
  expect(textarea).not.toBeNull()
  expect(textarea.value).toContain("Hello world!")
  expect(error).not.toHaveBeenCalled()
})

it("drops pending text when the document is replaced externally", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef })
  await type("draft")
  expect(change).not.toHaveBeenCalled()
  await act(async () =>
    root.render(renderEditor("External", { flushMarkdownRef: flushRef }))
  )
  await act(async () => flushRef.current?.())
  expect(change).not.toHaveBeenCalledWith("Hellodraft")
  await type("!")
  await act(async () => flushRef.current?.())
  expect(change).toHaveBeenLastCalledWith("External!")
  expect(change).not.toHaveBeenCalledWith("Hellodraft!")
})

it("drains pending text before a mobile toolbar command", async () => {
  const flushRef: FlushRef = createRef<(() => void) | null>()
  await render("Hello", { flushMarkdownRef: flushRef, toolbarMode: "mobile" })
  await type("!")
  expect(change).not.toHaveBeenCalled()
  const bold = Array.from(
    host.querySelectorAll<HTMLButtonElement>("button")
  ).find((button) => button.getAttribute("aria-label") === "Bold")!
  expect(bold).toBeDefined()
  await act(async () => bold.click())
  expect(change).toHaveBeenLastCalledWith("Hello!")
  expect(error).not.toHaveBeenCalled()
})
