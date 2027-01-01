import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { MarkdownEditor } from "./markdown-editor"
import { eidosMarkdownProfile } from "../profile-system/builtins"

const expectation =
  "这是一段用于验证宽表格单元格能够正常换行的中文说明，包含多个自然语言句子以及持续补充的背景信息。".repeat(
    3
  )
const codePath =
  "/Users/example/workspace/very-long-product-name/packages/markdown/src/features/gfm/individual-plugins.tsx"
const fixture = `| 文件路径 | 说明 |
| --- | --- |
| \`${codePath}\` | ${expectation} |`

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe("wide Markdown tables", () => {
  it("keeps a synthetic table editable inside its own horizontal scroll container", async () => {
    await act(async () =>
      root.render(
        <MarkdownEditor
          documentKey="wide-table"
          markdown={fixture}
          onMarkdownChange={() => {}}
          profile={eidosMarkdownProfile}
        />
      )
    )

    const editable = host.querySelector<HTMLElement>(
      '.eme-content-editable[contenteditable="true"]'
    )
    const wrapper = editable?.querySelector<HTMLElement>(".eme-table-scroll")
    const table = wrapper?.querySelector<HTMLTableElement>(".eme-table")

    expect(editable).not.toBeNull()
    expect(wrapper?.parentElement).toBe(editable)
    expect(table?.parentElement).toBe(wrapper)
    expect(table?.querySelectorAll("tr")).toHaveLength(2)
    expect(table?.querySelector("td .eme-inline-code")?.textContent).toBe(
      codePath
    )
    expect(table?.querySelectorAll("tr")[1]?.textContent).toContain(expectation)
  })

  it("constrains the wrapper while allowing table content to overflow locally", () => {
    const stylesheet = readFileSync(
      resolve(process.cwd(), "src/styles.css"),
      "utf8"
    )
    const wrapperRule = stylesheet.match(/\.eme-table-scroll\s*\{([^}]+)\}/)
    const tableRule = stylesheet.match(/\.eme-table\s*\{([^}]+)\}/)

    expect(wrapperRule?.[1]).toContain("width: 100%")
    expect(wrapperRule?.[1]).toContain("max-width: 100%")
    expect(wrapperRule?.[1]).toContain("overflow-x: auto")
    expect(wrapperRule?.[1]).toContain("overscroll-behavior-x: contain")
    expect(tableRule?.[1]).toContain("width: 100%")
    expect(tableRule?.[1]).toContain("min-width: 100%")
    expect(tableRule?.[1]).not.toContain("max-content")
  })
})
