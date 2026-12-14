// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, vi, expect } from "vitest"
import type { PiEvent } from "../../../shared/agent/pi"
import { withReferences } from "../../../shared/agent/agent-references"
import { SessionActivityMenu } from "./session-activity-menu"

it("groups repeated web references under Sources and reopens the browser", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const open = vi.fn()
  const web = { title: "Example", url: "https://example.org/" }
  try {
    await act(async () =>
      root.render(
        <SessionActivityMenu
          history={[]}
          open={open}
          imageHost={{
            spaceId: "space",
            sessionId: "chat",
            channel: 1,
            preview: vi.fn(),
          }}
          messages={["one", "two"].map((chatQuote) => ({
            role: "user",
            text: withReferences("review", [{ chatQuote, web }]),
          }))}
        />
      )
    )
    await act(async () => host.querySelector("button")!.click())
    const links = document.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Sources"] button[title="https://example.org/"]'
    )
    expect(links).toHaveLength(1)
    await act(async () => links[0].click())
    expect(open).toHaveBeenCalledWith({
      kind: "browser",
      preview: true,
      ...web,
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("loads saved images only when Sources opens and previews the selected attachment", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const listeners = new Set<(id: string, event: PiEvent) => void>()
  const piCommand = vi.fn(async () => {})
  vi.stubGlobal("eidosLite", {
    piCommand,
    onPiEvent: (listener: (id: string, event: PiEvent) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const preview = vi.fn()
  const openReference = vi.fn()
  const ref = { path: "notes", folder: true }
  const message = {
    role: "user" as const,
    text: withReferences("review", [ref]),
    imageCount: 2,
    entryId: "abc",
  }
  try {
    await act(async () =>
      root.render(
        <SessionActivityMenu
          id="chat"
          history={[]}
          messages={[message]}
          open={vi.fn()}
          openReference={openReference}
          imageHost={{
            spaceId: "space",
            sessionId: "chat",
            channel: 4,
            preview,
          }}
        />
      )
    )
    const open = () => act(async () => host.querySelector("button")!.click())
    expect(piCommand).not.toHaveBeenCalled()
    await open()
    expect(piCommand).toHaveBeenCalledTimes(2)
    const command = {
      type: "session-image" as const,
      channel: 4,
      sessionId: "chat",
      entryId: "abc",
      index: 1,
    }
    expect(piCommand).toHaveBeenLastCalledWith("space", command)
    const response = {
      ...command,
      image: { type: "image" as const, mimeType: "image/png", data: "YWJj" },
    }
    const buttons =
      document.querySelectorAll<HTMLButtonElement>(".pi-source-image")
    expect(buttons).toHaveLength(2)
    await act(async () =>
      listeners.forEach((fn) => fn("space", { ...response, channel: 5 }))
    )
    expect(buttons[1].disabled).toBe(true)
    await act(async () => listeners.forEach((fn) => fn("space", response)))
    expect(buttons[0].disabled).toBe(true)
    await act(async () => buttons[1].click())
    expect(preview).toHaveBeenCalledWith("data:image/png;base64,YWJj")
    expect(listeners.size).toBe(0)
    await open()
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '.space-activity-menu [title="notes"]'
        )!
        .click()
    )
    expect(openReference).toHaveBeenCalledWith(ref)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
