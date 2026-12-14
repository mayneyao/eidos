// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import QRCode from "qrcode"
import { MobileGuide } from "./mobile-guide"

it("opens the current Space code immediately and keeps installation optional", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.useFakeTimers()
  const qr = vi.spyOn(QRCode, "toCanvas").mockResolvedValue(undefined)
  const decode = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  vi.stubGlobal(
    "Image",
    class {
      decode = decode
    }
  )
  let invited = false
  let issued = 0
  const peerSync = vi.fn(async (action: string) => ({
    running: true,
    devices: invited ? [] : [{ id: "phone", name: "My phone" }],
    invitationId:
      action === "space-invite" || invited ? "ticket-id" : undefined,
    ...(action === "space-invite"
      ? { invitation: "ticket", qr: "data:image/png;base64," + ++issued }
      : {}),
  }))
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: { peerSync },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  const click = (label: string) =>
    act(async () => {
      const button = [...host.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === label
      )
      expect(button).toBeDefined()
      button!.click()
    })
  try {
    await act(async () =>
      root.render(<MobileGuide space={{ name: "Field notes", entries: [] }} />)
    )
    expect(peerSync).toHaveBeenCalledWith("space-invite")
    const image = () =>
      host.querySelector('img[alt="Space QR code"]')?.getAttribute("src")
    const original = image()
    const originalNode = host.querySelector('img[alt="Space QR code"]')
    let finishDecode!: () => void
    decode.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishDecode = resolve
        })
    )
    await click("Generate a new code")
    expect(image()).toBe(original)
    await act(async () => finishDecode())
    expect(host.querySelector('img[alt="Space QR code"]')).toBe(originalNode)
    expect(image()).toBeTruthy()
    expect(image()).not.toEqual(original)
    expect(host.querySelector('img[alt="Space QR code"]')).not.toBeNull()
    expect(host.querySelector('[aria-hidden="false"] h1')?.textContent).toBe(
      "Open “Field notes” on your phone"
    )
    expect(host.querySelector('[aria-current="step"]')?.textContent).toBe(
      "2 · Open current Space"
    )
    await click("1 · Install mobile app")
    expect(qr.mock.calls.at(-1)?.[1]).toBe(
      "https://download.eidos.space/android"
    )
    await click("iOS")
    expect(qr.mock.calls.at(-1)?.[1]).toContain("testflight.apple.com")
    await click("2 · Open current Space")
    invited = false
    await act(async () => vi.advanceTimersByTimeAsync(2000))
    expect(host.querySelector('img[alt="Space QR code"]')).toBeNull()
    expect(host.textContent).toContain("Generate a new code")
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "no longer valid"
    )
    await click("Generate a new code")
    expect(image()).toBeTruthy()
    expect(host.querySelector('[role="status"]')).toBeNull()
    await click("Stop sharing this Space")
    expect(peerSync).toHaveBeenLastCalledWith("stop")
    expect(image()).toBeUndefined()
    expect(host.textContent).toContain("This Space is not shared for LAN sync.")
    await act(async () => vi.advanceTimersByTimeAsync(4000))
    expect(peerSync).toHaveBeenLastCalledWith("stop")
    await click("Generate a new code")
    expect(image()).toBeTruthy()
  } finally {
    await act(async () => root.unmount())
    qr.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
