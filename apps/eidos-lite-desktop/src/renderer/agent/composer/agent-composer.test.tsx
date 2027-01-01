// @vitest-environment jsdom
import { act, createRef } from "react"
import { createRoot } from "react-dom/client"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { it, expect, vi } from "vitest"
import {
  $getRoot,
  getNearestEditorFromDOMNode,
  UNDO_COMMAND,
  PASTE_COMMAND,
} from "lexical"
import { AgentComposer, type ComposerHandle } from "./agent-composer"
import {
  ReferenceList,
  type Reference,
  withReferences,
} from "../agent-references"
import { Annotations, readDraft } from "./annotations"
import { ReferencedText } from "../conversation/message-content"

it("inserts references at the caret and preserves their order in history, undo and restored drafts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
    configurable: true,
    get() {
      return this.contentEditable === "true"
    },
  })
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  const host = document.body.appendChild(document.createElement("section"))
  const root = createRoot(host)
  const handle = createRef<ComposerHandle>()
  const change = vi.fn()
  const jump = vi.fn()
  const render = (value: string, references: Reference[] = []) =>
    act(async () =>
      root.render(
        <AgentComposer
          ref={handle}
          references={references}
          value={value}
          jump={jump}
          placeholder="Ask"
          onKeyDown={() => {}}
          onImages={() => {}}
          onChange={change}
        />
      )
    )
  try {
    await render("根据 @log 改写")
    const box = host.querySelector<HTMLElement>("[role=textbox]")!
    const editor = getNearestEditorFromDOMNode(box)!
    await act(async () =>
      editor.update(
        () => {
          $getRoot().getAllTextNodes()[0].select(7, 7)
        },
        { discrete: true }
      )
    )
    const file = { path: "work/logs_1.md" }
    const chat = "@[今日讨论](session:s1/m1)"
    const quote = { chatQuote: "一段引文\n第二行" }
    await act(async () => {
      handle.current!.insertReferences([file], "log")
    })
    expect(box.textContent).toBe("根据 logs_1.md 改写")
    await act(async () => {
      handle.current!.insertReferences([chat, quote])
    })
    expect(box.querySelectorAll(".pi-inline-ref")).toHaveLength(3)
    const [body, , refs] = change.mock.lastCall!
    expect(refs).toEqual([file, chat, quote])
    expect(body).toMatch(/^根据 【1·.*】【2·今日讨论】【3·.*】 改写$/)
    await act(async () =>
      editor.update(
        () => {
          $getRoot()
            .getAllTextNodes()
            .at(-1)!
            .select(0, 0)
            .deleteCharacter(true)
        },
        { discrete: true }
      )
    )
    expect(box.querySelectorAll(".pi-inline-ref")).toHaveLength(2)
    expect(change.mock.lastCall![2]).toEqual([file, chat])
    await act(async () => {
      editor.dispatchCommand(UNDO_COMMAND, undefined)
    })
    expect(box.querySelectorAll(".pi-inline-ref")).toHaveLength(3)
    await render("")
    await render(body, refs)
    expect(box.querySelectorAll(".pi-inline-ref")).toHaveLength(3)
    expect(box.textContent).not.toContain("【")
    vi.stubGlobal("DragEvent", class extends Event {})
    vi.stubGlobal("ClipboardEvent", Event)
    const clipboard = JSON.stringify({
      namespace: "chat",
      nodes: editor.getEditorState().toJSON().root.children,
    })
    await render("")
    await act(async () =>
      editor.update(
        () => {
          $getRoot().selectEnd()
          editor.dispatchCommand(
            PASTE_COMMAND,
            Object.assign(new Event("paste"), {
              clipboardData: {
                files: [],
                types: ["application/x-lexical-editor", "text/plain"],
                getData: (type: string) =>
                  type === "application/x-lexical-editor" ? clipboard : "plain",
              },
            }) as unknown as ClipboardEvent
          )
        },
        { discrete: true }
      )
    )
    expect(box.querySelectorAll(".pi-inline-ref")).toHaveLength(3)
    expect(change.mock.lastCall![2]).toEqual(refs)
    await render("旧草稿", [file, chat])
    expect(box.textContent).toBe("logs_1.md@今日讨论旧草稿")
    await render("【1·logs_1.md】")
    expect(box.querySelector(".pi-inline-ref")).toBeNull()
    await render("")
    await act(async () => {
      handle.current!.insertReferences([quote])
    })
    expect(box.querySelector(".pi-inline-ref")?.textContent).toBe(
      quote.chatQuote
    )
    await act(async () =>
      box.querySelector<HTMLButtonElement>("button")!.click()
    )
    expect(box.querySelector("button")?.getAttribute("aria-expanded")).toBe(
      "true"
    )
    await act(async () =>
      root.render(
        <ReferencedText text={withReferences(body, refs)} onJump={jump} />
      )
    )
    expect(host.textContent).toContain("根据 logs_1.md@今日讨论 改写")
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-session-reference")!.click()
    )
    expect(jump).toHaveBeenCalledWith("s1", "m1")
    expect(host.querySelector(".pi-note-text")?.textContent).toBe(
      quote.chatQuote
    )
    expect(host.querySelectorAll(".pi-inline-ref")).toHaveLength(2)
    const annotated = {
      ...quote,
      comment: "请解释",
      source: { sessionId: "chat", entryId: "turn" },
    }
    const draft = readDraft(
      withReferences("对照【1·一段引文 第二行】【2·logs_1.md】", [
        annotated,
        file,
      ])
    )
    expect(draft).toEqual({
      body: "对照【1·logs_1.md】",
      refs: [file, annotated],
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
    Reflect.deleteProperty(HTMLElement.prototype, "isContentEditable")
    vi.unstubAllGlobals()
  }
})

it("styles inline references as plain text aligned with the composer body", () => {
  // jsdom rewrites import.meta.url away from file:, and Vitest returns an
  // empty module for CSS ?raw imports, so locate the stylesheet from cwd
  // (package dir under the Electron runner, repo root otherwise).
  const candidates = [
    join(process.cwd(), "src/renderer/agent/agent-panel.css"),
    join(
      process.cwd(),
      "apps/eidos-lite-desktop/src/renderer/agent/agent-panel.css"
    ),
  ]
  const cssPath = candidates.find((candidate) => existsSync(candidate))
  if (!cssPath)
    throw new Error(`agent-panel.css not found from ${process.cwd()}`)
  const css = readFileSync(cssPath, "utf8")
  const rule = (selector: string) =>
    new RegExp(
      selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}"
    ).exec(css)?.[1] ?? ""
  const button = rule(".pi-panel .pi-inline-ref button")
  expect(button).toContain("vertical-align: baseline")
  expect(button).toContain("align-items: baseline")
  expect(button).toContain("background: transparent")
  expect(button).toContain("padding: 0")
  expect(button).toContain("margin: 0")
  expect(button).toContain("border-radius: 0")
  expect(button).toContain("font-size: inherit")
  expect(button).toContain("line-height: inherit")
  expect(button).toContain("color: var(--accent-strong)")
  expect(button).not.toContain("color-mix")
  expect(rule(".pi-inline-ref svg")).toContain("align-self: center")
  expect(rule(".pi-panel .pi-inline-ref button:hover")).toContain(
    "background: transparent"
  )
  expect(
    rule('.pi-panel .pi-inline-ref button[aria-expanded="true"]')
  ).toContain("vertical-align: baseline")
})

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

it("renders malformed web quote URLs safely in Annotations and ReferenceList without throwing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.body.appendChild(document.createElement("section"))
  const root = createRoot(host)
  const malformed = {
    chatQuote: "snippet",
    web: { url: "not-a-valid-url", title: "Malformed" },
  }
  try {
    await act(async () =>
      root.render(
        <>
          <Annotations items={[malformed]} />
          <ReferenceList items={[malformed]} inline />
          <ReferenceList items={[malformed]} />
        </>
      )
    )
    expect(host.querySelector(".pi-note-source")?.textContent).toContain(
      "not-a-valid-url"
    )
    expect(host.querySelector(".pi-inline-ref")?.textContent).toContain(
      "not-a-valid-url"
    )
    expect(host.querySelector(".pi-chat-quote")?.textContent).toContain(
      "not-a-valid-url"
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("preserves duplicate identical references across inline and legacy positions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
    configurable: true,
    get() {
      return this.contentEditable === "true"
    },
  })
  const host = document.body.appendChild(document.createElement("section"))
  const root = createRoot(host)
  const dup = { path: "notes.md" }
  try {
    await act(async () =>
      root.render(
        <AgentComposer
          value="Check 【1·notes.md】"
          references={[dup, dup]}
          placeholder="Ask"
          onKeyDown={() => {}}
          onImages={() => {}}
          onChange={() => {}}
        />
      )
    )
    expect(host.querySelectorAll(".pi-inline-ref")).toHaveLength(2)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(HTMLElement.prototype, "isContentEditable")
    vi.unstubAllGlobals()
  }
})
