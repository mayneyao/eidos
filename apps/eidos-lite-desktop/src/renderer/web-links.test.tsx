// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, expect, vi } from "vitest"
import { WebLinkProvider, useWebLinks } from "./web-links"
import { AgentReply } from "./agent/conversation/agent-stream"
import {
  WorkspaceTabs,
  useWorkspaceTabs,
  type WorkspaceDock,
} from "./workspace-tabs"
import { Globe } from "lucide-react"
import type { BrowserEvent } from "../shared/sidebar-browser"

it("reuses the web preview across links, preserves pins and handles modifiers and context actions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const writeClipboardText = vi.fn(),
    openExternalUrl = vi.fn()
  const browserCommand = vi.fn(async () => {})
  let emit!: (event: BrowserEvent) => void
  vi.stubGlobal("eidosLite", {
    onBrowserEvent: (fn: typeof emit) => {
      emit = fn
      return () => {}
    },
    browserCommand,
    writeClipboardText,
    openExternalUrl,
  })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  let dock!: WorkspaceDock
  const first = "https://example.org/first"
  const second = "https://example.org/second"
  function Field() {
    const links = useWebLinks()
    return (
      <button data-web-url={first} onClick={() => links.activateUrl(first)}>
        record
      </button>
    )
  }
  function Demo() {
    dock = useWorkspaceTabs("space", "files")
    return (
      <WebLinkProvider open={dock.open}>
        <Field />
        <article className="eme-content-editable">
          <a href={second}>web</a>
          <a href="#intro" onClick={(e) => e.preventDefault()}>
            internal
          </a>
        </article>
        <AgentReply links text={"[docs](" + first + ")"} />
        {dock.active && (
          <WorkspaceTabs
            select={dock.open}
            dock={dock}
            definitions={{ browser: { title: "Browser", icon: Globe } }}
          >
            {null}
          </WorkspaceTabs>
        )}
      </WebLinkProvider>
    )
  }
  const click = async (selector: string, options: MouseEventInit = {}) =>
    act(async () => {
      host.querySelector(selector)!.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          ...options,
        })
      )
    })
  try {
    await act(async () => root.render(<Demo />))
    await click("button")
    const id = dock.active?.resource
    expect(id).toBeTruthy()
    const icon = "data:image/png;base64,AQID"
    await act(async () => emit({ type: "favicon", id: id!, icon }))
    const image = host.querySelector<HTMLImageElement>('[role="tab"] img')!
    expect(image.src).toBe(icon)
    await act(async () => {
      image.dispatchEvent(new Event("error"))
    })
    expect(host.querySelector('[role="tab"] svg')).toBeTruthy()
    await click("a")
    expect(dock.active?.favicon).toBeUndefined()
    expect(dock.tabs).toHaveLength(1)
    expect(dock.active).toMatchObject({ resource: id, url: second })
    await act(async () => {
      host
        .querySelector('[role="tab"]')!
        .dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
        )
    })
    const menu = document.querySelector(".space-context-menu[role=menu]")!
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>("[role=menuitem]")
    )
    expect(items.map((item) => item.childNodes[1]?.textContent)).toEqual([
      "Pin tab",
      "Reload",
      "Copy link",
      "Open in default browser",
      "Close",
      "Close other tabs",
      "Close tabs to the right",
      "Close all tabs",
    ])
    expect(items[5].disabled).toBe(true)
    expect(items[6].disabled).toBe(true)
    await act(async () => items[0].click())
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(dock.active?.pinned).toBe(true)
    await click("[data-reply-text] button")
    expect(dock.tabs).toHaveLength(2)
    expect(dock.tabs[0]).toMatchObject({ pinned: true, url: second })
    await click("a", { metaKey: true })
    await click("a", { ctrlKey: true })
    await click("a[href='#intro']")
    expect(dock.tabs).toHaveLength(4)
    await click("a")
    expect(dock.tabs).toHaveLength(4)
    expect(dock.active).toBe(dock.tabs[1])
    for (const label of ["Copy link", "Open in default browser"]) {
      await act(async () => {
        host
          .querySelector("button")!
          .dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
          )
      })
      await act(async () =>
        Array.from(
          document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")
        )
          .find((x) => x.textContent === label)!
          .click()
      )
    }
    expect(writeClipboardText).toHaveBeenCalledWith(first)
    expect(openExternalUrl).toHaveBeenCalledWith(first)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
