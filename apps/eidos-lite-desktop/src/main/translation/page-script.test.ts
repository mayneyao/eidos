// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest"
import { pageScript } from "./page-script"

type PageCommand = Parameters<typeof pageScript>[0]
type NextResult = { id: number; text: string } | null

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup(html: string): {
  hover: (...ids: string[]) => void
  run: <Result>(command: PageCommand) => Result
} {
  document.body.innerHTML = html
  let hovered: Element[] = []
  vi.spyOn(document, "querySelectorAll").mockImplementation(
    (selector: string) => {
      if (selector !== ":is(*):hover") {
        throw new Error(`unexpected document query: ${selector}`)
      }
      return hovered as unknown as NodeListOf<Element>
    }
  )
  return {
    hover: (...ids: string[]) => {
      hovered = ids.map((id) => {
        const element = document.getElementById(id)
        if (!element) throw new Error(`missing hover fixture: ${id}`)
        return element
      })
    },
    run: <Result>(command: PageCommand) =>
      (window as unknown as { eval(code: string): unknown }).eval(
        pageScript(command)
      ) as Result,
  }
}

describe("hover translation page script", () => {
  it("delays loading, replaces it in place, and clears cancelled or failed requests", () => {
    vi.useFakeTimers()
    const { hover, run } = setup("<p id='p'>Hello</p>")
    hover("p")
    const token = "loading"
    const next = () =>
      run<NextResult>({ action: "next", token, loadingLabel: "正在翻译…" })
    const indicator = () => document.querySelector('[aria-busy="true"]')
    const first = next()!
    vi.advanceTimersByTime(149)
    expect(indicator()).toBeNull()
    vi.advanceTimersByTime(1)
    const block = indicator()
    expect(block?.textContent).toBe("正在翻译…")
    run({ action: "apply", token, id: first.id, text: "你好" })
    expect(indicator()).toBeNull()
    expect(block?.textContent).toBe("你好")
    expect(next()).toBeNull()
    const failed = next()!
    vi.advanceTimersByTime(200)
    run({ action: "discard", token, id: failed.id })
    expect(indicator()).toBeNull()
    const cancelled = next()!
    expect(next()).toBeNull()
    vi.advanceTimersByTime(200)
    expect(indicator()).toBeNull()
    expect(
      run({ action: "apply", token, id: cancelled.id, text: "stale" })
    ).toBe(false)
    const fast = next()!
    run({ action: "apply", token, id: fast.id, text: "快速" })
    vi.advanceTimersByTime(200)
    expect(document.getElementById("p")?.textContent).toBe("Hello快速")
    next()
    next()
    run({ action: "stop", token })
    vi.advanceTimersByTime(200)
    expect(indicator()).toBeNull()
  })

  it("translates the deepest hovered paragraph and toggles it off", () => {
    const { hover, run } = setup(`
      <article id="article">
        <p id="paragraph">Hovered <strong id="deep">text</strong></p>
        <p id="other">Not hovered</p>
      </article>
    `)

    hover("deep", "article", "paragraph")
    expect(
      run<NextResult>({ action: "next", token: "toggle", target: "zh" })
    ).toEqual({ id: 1, text: "Hovered text" })
    expect(
      run<boolean>({
        action: "apply",
        token: "toggle",
        id: 1,
        text: "悬停文本",
        target: "zh",
      })
    ).toBe(true)

    const paragraph = document.getElementById("paragraph")!
    const translated = paragraph.querySelector(
      "[data-eidos-translation-id='1']"
    )!
    expect(paragraph.contains(document.getElementById("deep"))).toBe(true)
    expect(paragraph.textContent).toContain("Hovered text")
    expect(translated.textContent).toBe("悬停文本")
    expect(translated.innerHTML).toBe("悬停文本")
    expect((translated as HTMLElement).style.display).toBe("block")
    expect(translated.getAttribute("lang")).toBe("zh")
    expect(
      document.querySelector("#other [data-eidos-translation-block]")
    ).toBeNull()

    translated.id = "translated"
    hover("translated")
    expect(
      run<NextResult>({ action: "next", token: "toggle", target: "zh" })
    ).toBeNull()
    hover("paragraph")
    expect(paragraph.querySelector("[data-eidos-translation-block]")).toBeNull()
    expect(
      run<NextResult>({ action: "next", token: "toggle", target: "zh" })
    ).toEqual({ id: 2, text: "Hovered text" })
  })

  it("only follows the hover chain and never falls back to scanning the page", () => {
    const { hover, run } = setup(`
      <div id="wrapper">
        <p id="nested">Nested text</p>
      </div>
    `)

    expect(run<NextResult>({ action: "next", token: "hover-only" })).toBeNull()
    expect(document.querySelectorAll).toHaveBeenCalledWith(":is(*):hover")

    hover("wrapper")
    expect(run<NextResult>({ action: "next", token: "hover-only" })).toBeNull()
    expect(document.querySelectorAll).toHaveBeenCalledWith(":is(*):hover")

    hover("wrapper", "nested")
    expect(run<NextResult>({ action: "next", token: "hover-only" })).toEqual({
      id: 1,
      text: "Nested text",
    })
  })

  it("excludes input, editable, code, button, hidden, and private content", () => {
    const { hover, run } = setup(`
      <p id="input-parent">Before <input id="input" value="secret"> after</p>
      <p id="editable" contenteditable="true">Editable text</p>
      <p id="code-parent">Call <code id="nested-code">secret()</code> now</p>
      <button id="button"><span id="button-label">Button label</span></button>
      <p id="private" data-private>Private text</p>
      <p id="sensitive" data-sensitive>Sensitive text</p>
      <p id="hidden" hidden>Hidden text</p>
      <p id="aria-hidden" aria-hidden="true">Aria hidden text</p>
      <p id="style-hidden" style="display: none">Style hidden text</p>
      <p id="translate" translate="no">Do not translate</p>
      <details><summary>Summary</summary><p id="closed">Closed detail</p></details>
      <p id="mixed">Visible <code>ignored()</code><span data-private> secret</span><span style="display:none">hidden</span> text</p>
    `)

    for (const id of [
      "input",
      "editable",
      "nested-code",
      "button-label",
      "private",
      "sensitive",
      "hidden",
      "aria-hidden",
      "style-hidden",
      "translate",
      "closed",
    ]) {
      hover(id)
      expect(
        run<NextResult>({ action: "next", token: "filters" }),
        id
      ).toBeNull()
    }

    hover("mixed")
    expect(run<NextResult>({ action: "next", token: "filters" })).toEqual({
      id: 1,
      text: "Visible text",
    })
  })

  it("rejects stale ids and source changes without retaining a stale translation", () => {
    const { hover, run } = setup("<p id='source'>First</p>")
    const paragraph = document.getElementById("source")!
    const source = paragraph.firstChild as Text
    hover("source")

    expect(run<NextResult>({ action: "next", token: "stale" })).toEqual({
      id: 1,
      text: "First",
    })
    source.data = "Second"
    expect(
      run<boolean>({
        action: "apply",
        token: "stale",
        id: 1,
        text: "旧译文",
      })
    ).toBe(false)
    expect(paragraph.querySelector("[data-eidos-translation-block]")).toBeNull()

    expect(run<NextResult>({ action: "next", token: "stale" })).toEqual({
      id: 2,
      text: "Second",
    })
    expect(
      run<boolean>({
        action: "apply",
        token: "stale",
        id: 2,
        text: "第二版",
      })
    ).toBe(true)
    source.data = "Third"

    expect(run<NextResult>({ action: "next", token: "stale" })).toEqual({
      id: 3,
      text: "Third",
    })
    expect(paragraph.querySelector("[data-eidos-translation-block]")).toBeNull()
    expect(
      run<boolean>({
        action: "apply",
        token: "stale",
        id: 3,
        text: "第三版",
      })
    ).toBe(true)
    source.data = "Fourth"
    expect(
      run<boolean>({
        action: "apply",
        token: "stale",
        id: 3,
        text: "过期译文",
      })
    ).toBe(false)
    expect(paragraph.querySelector("[data-eidos-translation-block]")).toBeNull()

    expect(run<NextResult>({ action: "next", token: "stale" })).toEqual({
      id: 4,
      text: "Fourth",
    })
    expect(run<NextResult>({ action: "next", token: "stale" })).toBeNull()
    expect(run<NextResult>({ action: "next", token: "stale" })).toEqual({
      id: 5,
      text: "Fourth",
    })
    expect(
      run<boolean>({
        action: "apply",
        token: "stale",
        id: 4,
        text: "失效请求",
      })
    ).toBe(false)
    expect(
      run<boolean>({
        action: "apply",
        token: "stale",
        id: 5,
        text: "第四版",
      })
    ).toBe(true)
  })

  it("stops only its token and replaces translations when the token changes", () => {
    const { hover, run } = setup(`
      <p id="one">First paragraph</p>
      <p id="two">Second paragraph</p>
    `)

    hover("one")
    expect(
      run<NextResult>({ action: "next", token: "stop-one", target: "zh" })
    ).toEqual({ id: 1, text: "First paragraph" })
    expect(
      run<boolean>({
        action: "apply",
        token: "stop-one",
        id: 1,
        text: "第一段",
        target: "zh",
      })
    ).toBe(true)
    hover("two")
    expect(
      run<NextResult>({ action: "next", token: "stop-one", target: "zh" })
    ).toEqual({ id: 2, text: "Second paragraph" })
    expect(
      run<boolean>({
        action: "apply",
        token: "stop-one",
        id: 2,
        text: "第二段",
        target: "zh",
      })
    ).toBe(true)

    expect(run<boolean>({ action: "stop", token: "other" })).toBe(false)
    expect(
      document.body.querySelectorAll(
        "[data-eidos-translation-block='stop-one']"
      )
    ).toHaveLength(2)
    expect(run<boolean>({ action: "stop", token: "stop-one" })).toBe(true)
    expect(
      document.body.querySelectorAll(
        "[data-eidos-translation-block='stop-one']"
      )
    ).toHaveLength(0)
    expect(
      run<boolean>({
        action: "apply",
        token: "stop-one",
        id: 1,
        text: "不应写入",
      })
    ).toBe(false)

    hover("one")
    expect(run<NextResult>({ action: "next", token: "old-session" })).toEqual({
      id: 1,
      text: "First paragraph",
    })
    expect(
      run<boolean>({
        action: "apply",
        token: "old-session",
        id: 1,
        text: "旧会话",
      })
    ).toBe(true)
    hover("two")
    expect(
      run<NextResult>({
        action: "next",
        token: "new-session",
        target: "ja",
      })
    ).toEqual({ id: 1, text: "Second paragraph" })
    expect(
      document.body.querySelectorAll(
        "[data-eidos-translation-block='old-session']"
      )
    ).toHaveLength(0)
    expect(
      run<boolean>({
        action: "apply",
        token: "new-session",
        id: 1,
        text: "対象外",
        target: "zh",
      })
    ).toBe(false)
    expect(
      run<boolean>({
        action: "apply",
        token: "new-session",
        id: 1,
        text: "新しい段落",
        target: "ja",
      })
    ).toBe(true)
    expect(
      document
        .querySelector("[data-eidos-translation-block='new-session']")
        ?.getAttribute("lang")
    ).toBe("ja")
  })
})
