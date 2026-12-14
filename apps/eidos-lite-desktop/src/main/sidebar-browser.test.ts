import { EventEmitter } from "node:events"
import { app, type WebContents, type WebPreferences } from "electron"
import { expect, it, vi } from "vitest"
import { prepareBrowserGuest, attachBrowserGuest } from "./browser-guest"
import { SidebarBrowser } from "./sidebar-browser"
const fake = vi.hoisted(() => ({
  partition: vi.fn(),
  popup: vi.fn(),
  profile: {},
  views: [] as {
    webContents: EventEmitter & { close: () => void }
  }[],
}))
vi.mock("electron", async () => ({
  app: new (await import("node:events")).EventEmitter(),
  BrowserWindow: {
    fromWebContents: (owner: WebContents) => ({
      webContents: owner,
      getContentSize: () => [800, 600],
      isDestroyed: () => false,
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    }),
  },
  session: {
    fromPartition: (key: string) => {
      fake.partition(key)
      return Object.assign(fake.profile, {
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        on: vi.fn(),
        webRequest: { onBeforeRequest: vi.fn() },
      })
    },
  },
  Menu: {
    buildFromTemplate: (options: Electron.MenuItemConstructorOptions[]) => ({
      popup: () => fake.popup(options),
    }),
  },
}))
it("keeps tabs across same-document navigation, routes selections and disposes by Space and owner", async () => {
  const send = vi.fn()
  const owner = Object.assign(new EventEmitter(), {
    send,
    isDestroyed: () => false,
    getZoomFactor: () => 1,
  }) as unknown as WebContents
  const manager = new SidebarBrowser((s) => s, vi.fn())
  const show = (id: string, space = "alpha") => {
    const url = "https://demo.test/"
    manager.command(owner, { action: "mount", id, space, url, ticket: id })
    manager.command(owner, { action: "activate", id, space, chat: true })
    const prefs: WebPreferences = { preload: "unsafe", nodeIntegration: true }
    expect(
      prepareBrowserGuest(
        owner,
        prefs,
        "https://other.test/",
        "lite-ticket-" + id
      )
    ).toBe(false)
    expect(prepareBrowserGuest(owner, prefs, url, "lite-ticket-" + id)).toBe(
      true
    )
    expect(prepareBrowserGuest(owner, prefs, url, "lite-ticket-" + id)).toBe(
      false
    )
    expect(prefs).toMatchObject({
      partition: "persist:lite-browser-" + space,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    })
    expect(prefs.preload).toBeUndefined()
    const webContents = Object.assign(new EventEmitter(), {
      hostWebContents: owner,
      session: fake.profile,
      getType: () => "webview",
      isDestroyed: () => false,
      getURL: () => url,
      getTitle: () => "Demo",
      close: vi.fn(),
      reload: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      isLoadingMainFrame: () => false,
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    })
    app.emit("web-contents-created", {}, webContents)
    expect(attachBrowserGuest(webContents as unknown as WebContents)).toBe(true)
    fake.views.push({ webContents })
  }
  show("one")
  const first = fake.views[0]
  const icon = "data:image/png;base64,AQID"
  first.webContents.emit("page-favicon-updated", {}, [
    "file:///private",
    "data:text/html,bad",
    icon,
  ])
  await vi.waitFor(() =>
    expect(send).toHaveBeenLastCalledWith(expect.any(String), {
      type: "favicon",
      id: "one",
      icon,
    })
  )
  first.webContents.emit("did-navigate")
  expect(send).toHaveBeenCalledWith(expect.any(String), {
    type: "favicon",
    id: "one",
  })
  first.webContents.emit("context-menu", {}, { selectionText: " excerpt " })
  const options = fake.popup.mock.calls[0][0]
  options[0].click()
  expect(send).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({
      type: "share",
      id: "one",
      quote: "excerpt",
      side: false,
    })
  )
  options[1].click()
  expect(send).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ side: true })
  )
  expect(first.webContents.close).not.toHaveBeenCalled()
  owner.emit("did-start-navigation", {
    isMainFrame: true,
    isSameDocument: true,
  })
  show("two")
  manager.command(owner, { action: "reload", space: "alpha", id: "one" })
  expect(Reflect.get(first.webContents, "reload")).toHaveBeenCalledOnce()
  expect(first.webContents.close).not.toHaveBeenCalled()
  manager.command(owner, {
    action: "activate",
    space: "alpha",
    id: "one",
    chat: true,
  })
  expect(fake.views).toHaveLength(2)
  manager.command(owner, { action: "retain", space: "alpha", ids: ["one"] })
  expect(fake.views[1].webContents.close).toHaveBeenCalledOnce()
  show("three", "beta")
  expect(first.webContents.close).toHaveBeenCalledOnce()
  expect(fake.partition.mock.calls.flat()).toEqual([
    "persist:lite-browser-alpha",
    "persist:lite-browser-alpha",
    "persist:lite-browser-beta",
  ])
  owner.emit("destroyed")
  expect(fake.views[2].webContents.close).toHaveBeenCalledOnce()
})
