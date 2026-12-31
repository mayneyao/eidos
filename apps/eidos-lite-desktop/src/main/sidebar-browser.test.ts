import { EventEmitter } from "node:events"
import { app, type WebContents, type WebPreferences } from "electron"
import { expect, it, vi } from "vitest"
import { prepareBrowserGuest, attachBrowserGuest } from "./browser-guest"
import type { BrowserCookieImportService } from "./browser-cookie-import-service"
import { SidebarBrowser } from "./sidebar-browser"
import { translateLocal } from "./translation/service"
vi.mock("./translation/service", () => ({ translateLocal: vi.fn() }))
const fake = vi.hoisted(() => ({
  partition: vi.fn(),
  popup: vi.fn(),
  profile: {},
  cookiesGet: vi.fn(async () => [] as Electron.Cookie[]),
  cookiesSet: vi.fn(async () => {}),
  cookiesRemove: vi.fn(async () => {}),
  cookiesFlushStore: vi.fn(async () => {}),
  clearStorageData: vi.fn(async () => {}),
  views: [] as {
    webContents: EventEmitter & { close: () => void; reload?: () => void }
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
        clearStorageData: fake.clearStorageData,
        cookies: {
          get: fake.cookiesGet,
          set: fake.cookiesSet,
          remove: fake.cookiesRemove,
          flushStore: fake.cookiesFlushStore,
        },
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

it("imports cookies with reload guard and clears only matching site data", async () => {
  fake.cookiesGet.mockReset()
  fake.cookiesRemove.mockReset()
  fake.cookiesFlushStore.mockReset()
  fake.clearStorageData.mockReset()

  const owner = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    isDestroyed: () => false,
    getZoomFactor: () => 1,
  }) as unknown as WebContents

  let releaseImport!: () => void
  const importService = {
    listProfiles: vi.fn(async () => ({
      ok: true as const,
      profiles: [
        {
          source: "chrome" as const,
          browserName: "Google Chrome",
          profileId: "Default",
          profileName: "Default",
        },
      ],
    })),
    importCookiesForUrl: vi.fn(
      async ({ onImported }: { onImported?: () => void }) => {
        await new Promise<void>((resolve) => {
          releaseImport = resolve
        })
        onImported?.()
        return {
          ok: true as const,
          domain: "github.com",
          importedCount: 2,
          skippedCount: 0,
          browserName: "Google Chrome",
          profileName: "Default",
        }
      }
    ),
  } as unknown as BrowserCookieImportService

  const manager = new SidebarBrowser((s) => s, vi.fn(), importService)
  const url = "https://gist.github.com/demo"
  let currentUrl = url
  const reload = vi.fn()
  const loadURL = vi.fn(async (next: string) => {
    currentUrl = next
  })

  manager.command(owner, {
    action: "mount",
    id: "tab-1",
    space: "alpha",
    url,
    ticket: "t1",
  })
  manager.command(owner, {
    action: "activate",
    id: "tab-1",
    space: "alpha",
    chat: false,
  })
  const prefs: WebPreferences = {}
  expect(prepareBrowserGuest(owner, prefs, url, "lite-ticket-t1")).toBe(true)
  const guest = Object.assign(new EventEmitter(), {
    hostWebContents: owner,
    session: fake.profile,
    getType: () => "webview",
    isDestroyed: () => false,
    getURL: () => currentUrl,
    getTitle: () => "Gist",
    close: vi.fn(),
    reload,
    loadURL,
    setWindowOpenHandler: vi.fn(),
    isLoadingMainFrame: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  })
  app.emit("web-contents-created", {}, guest)
  expect(attachBrowserGuest(guest as unknown as WebContents)).toBe(true)

  // Import while tab remains on the same URL -> reloads once.
  const firstImport = manager.importCookies(owner, {
    space: "alpha",
    id: "tab-1",
    source: "chrome",
    profileId: "Default",
    url,
  })
  await vi.waitFor(() => expect(releaseImport).toBeTypeOf("function"))
  releaseImport()
  expect(await firstImport).toMatchObject({ ok: true, importedCount: 2 })
  expect(reload).toHaveBeenCalledTimes(1)

  // Import while tab navigates away mid-flight -> must NOT reload new page.
  const secondImport = manager.importCookies(owner, {
    space: "alpha",
    id: "tab-1",
    source: "chrome",
    profileId: "Default",
    url,
  })
  await vi.waitFor(() =>
    expect(importService.importCookiesForUrl).toHaveBeenCalledTimes(2)
  )
  manager.command(owner, {
    action: "navigate",
    space: "alpha",
    id: "tab-1",
    url: "https://example.org/",
  })
  releaseImport()
  await secondImport
  expect(reload).toHaveBeenCalledTimes(1)

  // Clear site data removes only github.com cookies and reloads current page.
  currentUrl = "https://gist.github.com/demo"
  fake.cookiesGet.mockResolvedValue([
    {
      name: "user_session",
      value: "a",
      domain: ".github.com",
      path: "/",
      secure: true,
    } as Electron.Cookie,
    {
      name: "__Host-session",
      value: "b",
      domain: "gist.github.com",
      path: "/",
      secure: true,
    } as Electron.Cookie,
    {
      name: "other",
      value: "c",
      domain: ".example.org",
      path: "/",
      secure: true,
    } as Electron.Cookie,
  ])
  const cleared = await manager.clearSiteData(owner, {
    space: "alpha",
    id: "tab-1",
    url: "https://gist.github.com/demo",
  })
  expect(cleared).toEqual({ ok: true, domain: "github.com", clearedCount: 2 })
  expect(fake.cookiesRemove).toHaveBeenCalledTimes(2)
  expect(fake.cookiesRemove).toHaveBeenCalledWith(
    "https://github.com/",
    "user_session"
  )
  expect(fake.cookiesRemove).toHaveBeenCalledWith(
    "https://gist.github.com/",
    "__Host-session"
  )
  expect(fake.clearStorageData).toHaveBeenCalledWith({
    origin: "https://gist.github.com",
  })
  expect(fake.cookiesFlushStore).toHaveBeenCalledOnce()
  expect(reload).toHaveBeenCalledTimes(2)

  owner.emit("destroyed")
})

it("binds cookie operations to the active tab generation and surfaces clear failures", async () => {
  fake.cookiesGet.mockReset()
  fake.cookiesRemove.mockReset()
  fake.cookiesFlushStore.mockReset()
  fake.clearStorageData.mockReset()
  const owner = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    isDestroyed: () => false,
    getZoomFactor: () => 1,
  }) as unknown as WebContents
  let releaseImport!: () => void
  let captured:
    | { isCurrent?: () => boolean; onImported?: () => void }
    | undefined
  const importService = {
    importCookiesForUrl: vi.fn(
      async (args: { isCurrent?: () => boolean; onImported?: () => void }) => {
        captured = args
        await new Promise<void>((resolve) => {
          releaseImport = resolve
        })
        args.onImported?.()
        return {
          ok: true as const,
          domain: "github.com",
          importedCount: 1,
          skippedCount: 0,
          browserName: "Google Chrome",
          profileName: "Default",
        }
      }
    ),
  } as unknown as BrowserCookieImportService
  const manager = new SidebarBrowser((s) => s, vi.fn(), importService)
  const url = "https://gist.github.com/demo"
  const reload = vi.fn()
  manager.command(owner, {
    action: "mount",
    id: "tab-1",
    space: "alpha",
    url,
    ticket: "t1",
  })
  manager.command(owner, {
    action: "mount",
    id: "tab-2",
    space: "alpha",
    url,
    ticket: "t2",
  })
  manager.command(owner, {
    action: "activate",
    id: "tab-2",
    space: "alpha",
    chat: false,
  })
  const prefs: WebPreferences = {}
  expect(prepareBrowserGuest(owner, prefs, url, "lite-ticket-t1")).toBe(true)
  const guest = Object.assign(new EventEmitter(), {
    hostWebContents: owner,
    session: fake.profile,
    getType: () => "webview",
    isDestroyed: () => false,
    getURL: () => url,
    getTitle: () => "Gist",
    close: vi.fn(),
    reload,
    loadURL: vi.fn(async () => {}),
    setWindowOpenHandler: vi.fn(),
    isLoadingMainFrame: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  })
  app.emit("web-contents-created", {}, guest)
  expect(attachBrowserGuest(guest as unknown as WebContents)).toBe(true)
  const request = {
    space: "alpha",
    id: "tab-1",
    source: "chrome" as const,
    profileId: "Default",
    url,
  }
  // Inactive tab: rejected before the service is touched.
  await expect(manager.importCookies(owner, request)).rejects.toThrow(
    "The page changed. Please try again."
  )
  expect(importService.importCookiesForUrl).not.toHaveBeenCalled()
  manager.command(owner, {
    action: "activate",
    id: "tab-1",
    space: "alpha",
    chat: false,
  })
  // Request URL differs from the guest's actual URL: rejected.
  await expect(
    manager.importCookies(owner, { ...request, url: "https://example.org/" })
  ).rejects.toThrow("The page changed. Please try again.")
  expect(importService.importCookiesForUrl).not.toHaveBeenCalled()
  // Switch away and back mid-flight: the captured generation is stale,
  // and the reload guard must not fire even if invoked.
  const pending = manager.importCookies(owner, request)
  await vi.waitFor(() => expect(captured).toBeDefined())
  manager.command(owner, { action: "hide", id: "tab-1", space: "alpha" })
  manager.command(owner, {
    action: "activate",
    id: "tab-1",
    space: "alpha",
    chat: false,
  })
  expect(captured?.isCurrent?.()).toBe(false)
  releaseImport()
  await pending
  expect(reload).not.toHaveBeenCalled()
  // Partial clear failure is reported, not swallowed, and does not reload.
  fake.cookiesGet.mockResolvedValue([
    {
      name: "a",
      value: "1",
      domain: ".github.com",
      path: "/",
      secure: true,
    } as Electron.Cookie,
  ])
  fake.cookiesRemove.mockRejectedValueOnce(Error("raw-remove-secret"))
  fake.clearStorageData.mockResolvedValue(undefined)
  fake.cookiesFlushStore.mockResolvedValue(undefined)
  const partial = await manager.clearSiteData(owner, {
    space: "alpha",
    id: "tab-1",
    url,
  })
  expect(partial).toEqual({
    ok: false,
    error: "Some site data could not be cleared.",
  })
  expect(JSON.stringify(partial)).not.toContain("secret")
  expect(reload).not.toHaveBeenCalled()
  // Flush failure after successful removes is also reported.
  fake.cookiesRemove.mockResolvedValue(undefined)
  fake.cookiesFlushStore.mockRejectedValueOnce(Error("raw-flush-secret"))
  const flushFailed = await manager.clearSiteData(owner, {
    space: "alpha",
    id: "tab-1",
    url,
  })
  expect(flushFailed).toEqual({
    ok: false,
    error: "Some site data could not be cleared.",
  })
  expect(reload).not.toHaveBeenCalled()
  // Going stale mid-clear stops before storage clearing and never
  // reports success or reloads.
  const storageCalls = fake.clearStorageData.mock.calls.length
  fake.cookiesRemove.mockImplementationOnce(async () => {
    manager.command(owner, { action: "hide", id: "tab-1", space: "alpha" })
    manager.command(owner, {
      action: "activate",
      id: "tab-1",
      space: "alpha",
      chat: false,
    })
  })
  const stale = await manager.clearSiteData(owner, {
    space: "alpha",
    id: "tab-1",
    url,
  })
  expect(stale).toEqual({
    ok: false,
    error: "The page changed. Please try again.",
  })
  expect(fake.clearStorageData.mock.calls).toHaveLength(storageCalls)
  expect(reload).not.toHaveBeenCalled()
  owner.emit("destroyed")
})

it("translates locally without downloading and rejects stale page writes", async () => {
  const owner = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    isDestroyed: () => false,
    getZoomFactor: () => 1,
  }) as unknown as WebContents
  const manager = new SidebarBrowser((s) => s, vi.fn())
  const url = "https://example.com/article"
  let currentUrl = url
  const executeJavaScriptInIsolatedWorld = vi.fn(
    async (
      _worldId: number,
      _scripts: { code: string }[],
      _userGesture?: boolean
    ) =>
      _scripts[0]?.code.includes('"action":"next"')
        ? { id: 1, text: "Hello" }
        : true
  )
  manager.command(owner, {
    action: "mount",
    id: "tab-1",
    space: "alpha",
    url,
    ticket: "tr1",
  })
  manager.command(owner, {
    action: "activate",
    id: "tab-1",
    space: "alpha",
    chat: false,
  })
  const prefs: WebPreferences = {}
  expect(prepareBrowserGuest(owner, prefs, url, "lite-ticket-tr1")).toBe(true)
  const guest = Object.assign(new EventEmitter(), {
    hostWebContents: owner,
    session: fake.profile,
    getType: () => "webview",
    isDestroyed: () => false,
    getURL: () => currentUrl,
    getTitle: () => "Article",
    close: vi.fn(),
    reload: vi.fn(),
    loadURL: vi.fn(async (next: string) => {
      currentUrl = next
    }),
    executeJavaScriptInIsolatedWorld,
    setWindowOpenHandler: vi.fn(),
    isLoadingMainFrame: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  })
  app.emit("web-contents-created", {}, guest)
  expect(attachBrowserGuest(guest as unknown as WebContents)).toBe(true)
  const request = {
    space: "alpha",
    id: "tab-1",
    url,
    action: "next" as const,
    token: "abc",
  }
  const tap = { key: "Alt", code: "AltLeft", type: "keyDown", alt: true }
  const release = { ...tap, type: "keyUp", alt: false }
  const send = vi.mocked(owner.send)
  send.mockClear()
  guest.emit("before-input-event", {}, tap)
  guest.emit("before-input-event", {}, { ...tap, key: "e", code: "KeyE" })
  guest.emit("before-input-event", {}, release)
  expect(send).not.toHaveBeenCalled()
  for (const receiver of [guest, owner]) {
    receiver.emit("before-input-event", {}, tap)
    receiver.emit("before-input-event", {}, release)
    expect(send).toHaveBeenCalledWith(expect.any(String), {
      type: "translate-hover",
      id: "tab-1",
    })
    send.mockClear()
  }
  const run = () => manager.translatePage(owner, request, "en", "zh")
  expect(
    await manager.translatePage(
      owner,
      { ...request, url: "https://example.org/" },
      "en",
      "zh"
    )
  ).toEqual({ ok: false, error: "invalid" })
  expect(executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled()
  vi.mocked(translateLocal).mockResolvedValueOnce({ ok: true, text: "你好" })
  await expect(run()).resolves.toEqual({ ok: true })
  expect(translateLocal).toHaveBeenCalledWith({
    source: "en",
    target: "zh",
    text: "Hello",
    download: false,
  })
  expect(executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(2)
  expect(
    executeJavaScriptInIsolatedWorld.mock.calls[1]?.[1][0]?.code
  ).toContain("你好")
  expect(
    executeJavaScriptInIsolatedWorld.mock.calls[0]?.[1][0]?.code
  ).toContain("Translating…")
  vi.mocked(translateLocal).mockResolvedValueOnce({ ok: false, error: "busy" })
  expect(await run()).toEqual({ ok: false, error: "busy" })
  expect(
    executeJavaScriptInIsolatedWorld.mock.calls[3]?.[1][0]?.code
  ).toContain('"action":"discard"')
  vi.mocked(translateLocal).mockImplementationOnce(async () => {
    currentUrl = "https://example.org/new"
    return { ok: true, text: "stale" }
  })
  await expect(run()).resolves.toEqual({ ok: false, error: "invalid" })
  expect(executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(5)
  owner.emit("destroyed")
})
