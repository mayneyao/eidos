// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, expect, vi } from "vitest"
import { SidebarBrowser } from "./sidebar-browser"

it("keeps the same guest under dialogs, when switching tabs and when reusing a preview", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const browserCommand = vi.fn(async (_cmd: unknown) => {})
  vi.stubGlobal("eidosLite", { browserCommand, onBrowserEvent: () => () => {} })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const render = (active: boolean, request = "one") =>
    act(async () =>
      root.render(
        <>
          <SidebarBrowser
            active={active}
            request={request}
            space="s"
            id="page"
            url={"https://demo.test/" + request}
            open={() => {}}
            update={() => {}}
          />
          {active && <div role="dialog" aria-modal="true" />}
        </>
      )
    )
  try {
    await render(true)
    const guest = host.querySelector("webview")
    expect(guest?.getAttribute("src")).toBe("https://demo.test/one")
    expect(browserCommand).toHaveBeenCalledTimes(2)
    await render(false)
    expect(guest?.isConnected).toBe(true)
    await render(true)
    await render(true, "two")
    expect(host.querySelector("webview")).toBe(guest)
    expect(browserCommand).toHaveBeenLastCalledWith({
      action: "navigate",
      space: "s",
      id: "page",
      url: "https://demo.test/two",
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
