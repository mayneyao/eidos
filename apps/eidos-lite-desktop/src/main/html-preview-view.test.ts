import { EventEmitter } from "node:events"
import type { WebContents, WebPreferences } from "electron"
import { describe, expect, it, vi } from "vitest"
vi.mock("electron", () => ({
  shell: { openExternal: vi.fn().mockResolvedValue(undefined) },
  session: {
    fromPartition: () => ({
      protocol: { isProtocolHandled: () => true },
      setPermissionCheckHandler: vi.fn(),
      setPermissionRequestHandler: vi.fn(),
      webRequest: { onBeforeRequest: vi.fn() },
      on: vi.fn(),
    }),
  },
}))
vi.mock("./space/document-file-preview", () => ({
  isSitePreview: (url: string) => url.includes("://site/"),
  canNavigatePreview: (entry: string, url: string) => entry === url,
  htmlPreviewPartition: () => "html-test",
  isHtmlPreviewUrlForRoot: (url: string) =>
    [
      "eidos-space-document://test/index.html",
      "eidos-space-document://site/index.html",
    ].includes(url),
  serveDocumentPreview: vi.fn(),
}))
import {
  HtmlPreviewViewManager,
  installHtmlPreviewGuestGuard,
} from "./html-preview-view"
describe("HTML webview boundary", () => {
  it("uses only the site's main frame to open HTTP links in the system browser", async () => {
    const { shell } = await import("electron")
    const entry = "eidos-space-document://site/index.html"
    const owner = Object.assign(new EventEmitter(), {
      id: 44,
    }) as unknown as WebContents
    const guest = Object.assign(new EventEmitter(), {
      ipc: new EventEmitter(),
      mainFrame: {},
      getURL: () => entry,
      setWindowOpenHandler: vi.fn(),
      isDestroyed: () => false,
      close: vi.fn(),
    })
    const manager = new HtmlPreviewViewManager(vi.fn())
    installHtmlPreviewGuestGuard(owner)
    await manager.open(owner, "/space", { previewId: "site", url: entry })
    owner.emit("did-attach-webview", {}, guest)
    const send = (frame: object, url: string) =>
      guest.ipc.emit("eidos-site:external-link", { senderFrame: frame }, url)
    send({}, "https://example.org/")
    send(guest.mainFrame, "file:///private.txt")
    send(guest.mainFrame, "https://user:password@example.org/")
    expect(shell.openExternal).not.toHaveBeenCalled()
    send(guest.mainFrame, "https://example.org/")
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(
      "https://example.org/"
    )
    manager.closeAll()
  })
  it("forwards guest clicks only to its host without consuming them", async () => {
    const owner = Object.assign(new EventEmitter(), {
      id: 43,
      send: vi.fn(),
      isDestroyed: () => false,
    })
    const guest = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn(),
      isDestroyed: () => false,
      close: vi.fn(),
    })
    installHtmlPreviewGuestGuard(owner as unknown as WebContents)
    const manager = new HtmlPreviewViewManager(vi.fn())
    await manager.open(owner as unknown as WebContents, "/space", {
      previewId: "click-test",
      url: "eidos-space-document://test/index.html",
    })
    owner.emit("did-attach-webview", {}, guest)
    const event = { preventDefault: vi.fn() }
    guest.emit("before-mouse-event", event, { type: "mouseMove" })
    expect(owner.send).not.toHaveBeenCalled()
    guest.emit("before-mouse-event", event, { type: "mouseDown" })
    expect(owner.send).toHaveBeenCalledExactlyOnceWith(
      "eidos-lite:html-preview-pointer-down"
    )
    expect(event.preventDefault).not.toHaveBeenCalled()
    manager.closeAll()
  })
  it("denies arbitrary guests and hardens only the authorized preview", async () => {
    const owner = Object.assign(new EventEmitter(), { id: 42 })
    installHtmlPreviewGuestGuard(owner as unknown as WebContents)
    const event = { preventDefault: vi.fn() }
    const preferences: WebPreferences = {
      preload: "/unsafe.js",
      nodeIntegration: true,
      sandbox: false,
    }
    const params = {
      src: "eidos-space-document://test/index.html",
      partition: "html-test",
    }
    owner.emit("will-attach-webview", event, preferences, params)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    const manager = new HtmlPreviewViewManager(vi.fn())
    await manager.open(owner as unknown as WebContents, "/space", {
      previewId: "one",
      url: params.src,
    })
    event.preventDefault.mockClear()
    owner.emit("will-attach-webview", event, preferences, {
      ...params,
      partition: "persist:account",
    })
    expect(event.preventDefault).toHaveBeenCalledOnce()
    event.preventDefault.mockClear()
    owner.emit("will-attach-webview", event, preferences, params)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(preferences.preload).toBeUndefined()
    expect(preferences).toMatchObject({
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      webviewTag: false,
      webSecurity: true,
    })
    manager.closeAll()
    owner.emit("will-attach-webview", event, preferences, params)
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })
})
