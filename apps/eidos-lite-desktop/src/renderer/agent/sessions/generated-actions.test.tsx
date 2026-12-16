// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, expect, vi } from "vitest"
import { SessionImage } from "./session-image"

vi.mock("../../eidos-file-assets", () => ({
  imageBytesForClipboard: async () => new Uint8Array([1, 2, 3]),
}))

it("keeps generated images free of actions and copies from the context menu", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const el = document.createElement("div")
  document.body.append(el)
  const root = createRoot(el)
  const preview = vi.fn(),
    writeClipboardImage = vi.fn()
  vi.stubGlobal("eidosLite", { writeClipboardImage })
  try {
    await act(async () =>
      root.render(
        <SessionImage
          host={{ spaceId: "space", channel: 1, preview }}
          message={{
            role: "assistant",
            text: "",
            previewImages: [
              { type: "image", mimeType: "image/webp", data: "YWJj" },
            ],
          }}
          index={0}
          generated
        />
      )
    )
    const button = el.querySelector("button")!
    expect(el.querySelectorAll("button")).toHaveLength(1)
    await act(async () => button.click())
    expect(preview).toHaveBeenCalledWith("data:image/webp;base64,YWJj")
    const open = () =>
      act(async () => {
        button
          .querySelector("img")!
          .dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
          )
      })
    await open()
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(1)
    const item = () =>
      document.querySelector<HTMLButtonElement>('[role="menuitem"]')!
    expect(item().textContent).toBe("Copy image")
    await act(async () => {
      item().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    expect(document.activeElement).toBe(button)
    await open()
    await act(async () => item().click())
    expect(writeClipboardImage).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]))
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(el.textContent).toBe("")
  } finally {
    await act(async () => root.unmount())
    el.remove()
    vi.unstubAllGlobals()
  }
})
