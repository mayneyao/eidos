// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, expect, vi } from "vitest"
import type * as EidosFileAssets from "../../eidos-file-assets"
import type { PiEvent } from "../../../shared/agent/pi"
import { SessionImage } from "./session-image"

vi.mock("../../eidos-file-assets", () => ({
  imageBytesForClipboard: async () => new Uint8Array([1, 2, 3]),
}))

it("renders blob-backed session images without base64 payloads", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let listener: ((space: string, event: PiEvent) => void) | undefined
  const piCommand = vi.fn(async () => ({}))
  vi.stubGlobal("eidosLite", {
    onPiEvent: (cb: (space: string, event: PiEvent) => void) => {
      listener = cb
      return () => {
        listener = undefined
      }
    },
    piCommand,
  })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SessionImage
          host={{
            spaceId: "space",
            sessionId: "chat",
            channel: 1,
            preview: vi.fn(),
          }}
          message={{ role: "user", text: "", entryId: "e1" }}
          index={0}
        />
      )
    )
    expect(piCommand).toHaveBeenCalledWith("space", {
      type: "session-image",
      channel: 1,
      sessionId: "chat",
      entryId: "e1",
      index: 0,
    })
    expect(host.querySelector("img")).toBeNull()
    const blobUrl =
      "eidos-space-media://pite-blob/abcdef0123456789abcdef0123456789"
    await act(async () => {
      listener?.("space", {
        type: "session-image",
        channel: 1,
        sessionId: "chat",
        entryId: "e1",
        index: 0,
        blobUrl,
      })
    })
    const img = host.querySelector("img")
    expect(img?.getAttribute("src")).toBe(blobUrl)
    expect(host.querySelector("button")?.disabled).toBe(false)

    // Re-rendering with a new entryId clears the stale blobUrl until the new image arrives
    await act(async () =>
      root.render(
        <SessionImage
          host={{
            spaceId: "space",
            sessionId: "chat",
            channel: 1,
            preview: vi.fn(),
          }}
          message={{ role: "user", text: "", entryId: "e2" }}
          index={0}
        />
      )
    )
    expect(host.querySelector("img")).toBeNull()
    expect(host.querySelector("button")?.disabled).toBe(true)

    const blobUrl2 =
      "eidos-space-media://pite-blob/11111111111111111111111111111111"
    await act(async () => {
      listener?.("space", {
        type: "session-image",
        channel: 1,
        sessionId: "chat",
        entryId: "e2",
        index: 0,
        blobUrl: blobUrl2,
      })
    })
    expect(host.querySelector("img")?.getAttribute("src")).toBe(blobUrl2)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("sets crossOrigin=anonymous in imageBytesForClipboard for eidos-space-media URLs but not data URLs", async () => {
  const actual = await vi.importActual<typeof EidosFileAssets>(
    "../../eidos-file-assets"
  )
  const seenCrossOrigin: Array<string | null> = []
  const OriginalImage = globalThis.Image
  const originalCreateElement = document.createElement.bind(document)

  class MockImage {
    alt = ""
    crossOrigin: string | null = null
    naturalWidth = 2
    naturalHeight = 2
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_value: string) {
      seenCrossOrigin.push(this.crossOrigin)
      queueMicrotask(() => this.onload?.())
    }
  }
  vi.stubGlobal("Image", MockImage)
  const createSpy = vi.spyOn(document, "createElement").mockImplementation(((
    tag: string
  ) => {
    if (tag === "canvas") {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (cb: (blob: Blob | null) => void) =>
          cb({
            arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
          } as unknown as Blob),
      } as unknown as HTMLCanvasElement
    }
    return originalCreateElement(tag)
  }) as typeof document.createElement)

  try {
    await actual.imageBytesForClipboard(
      "eidos-space-media://pite-blob/abcdef0123456789abcdef0123456789",
      "blob"
    )
    await actual.imageBytesForClipboard("data:image/png;base64,AA==", "data")
    expect(seenCrossOrigin).toEqual(["anonymous", null])
  } finally {
    createSpy.mockRestore()
    vi.stubGlobal("Image", OriginalImage)
  }
})
