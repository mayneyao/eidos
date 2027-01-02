import {
  BrowserWindow,
  session,
  shell,
  Menu,
  clipboard,
  type WebContents,
  type Event,
  type Input,
  type Session,
} from "electron"
import { authorizeBrowserGuest } from "./browser-guest"
import { IPC_CHANNELS } from "../shared/contracts"
import {
  browserUrl,
  type BrowserClearSiteDataRequest,
  type BrowserClearSiteDataResult,
  type BrowserEvent,
  type BrowserCommand,
  type BrowserExternalSourceKind,
  type BrowserImportCookiesRequest,
  type BrowserImportCookieTextRequest,
  type BrowserImportCookiesResult,
  type BrowserListProfilesResult,
  type BrowserRequestProfileAccessResult,
} from "../shared/sidebar-browser"
import {
  buildElectronCookieUrl,
  hostMatchesDomainScope,
  resolveCookieDomainScope,
} from "./browser-cookie-import-core"
import { BrowserCookieImportService } from "./browser-cookie-import-service"
import type {
  BrowserTranslationRequest,
  TranslationStatus,
} from "../shared/translation"
import { translateLocal } from "./translation/service"
import { pageScript } from "./translation/page-script"

const VALID_EXTERNAL_SOURCES = new Set<BrowserExternalSourceKind>([
  "chrome",
  "arc",
  "edge",
  "brave",
  "firefox",
])

async function runPageScript(
  guest: WebContents,
  command: Parameters<typeof pageScript>[0]
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      guest.executeJavaScriptInIsolatedWorld(
        999,
        [{ code: pageScript(command) }],
        false
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Error("Page translation timed out")),
          10000
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

const configured = new WeakSet<Session>()
// Load through the guest partition. The workbench never requests a remote
// image with its own cookies or receives an arbitrary URL to render.
async function loadIcon(session: Session, src: string, signal: AbortSignal) {
  const limit = 128 * 1024
  if (
    src.length <= limit &&
    /^data:image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)[;,]/i.test(
      src
    )
  )
    return src
  const url = browserUrl(src)
  if (!url) return
  const response = await session.fetch(url, {
    signal,
    credentials: "omit",
    redirect: "error",
  })
  const mime = response.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase()
  if (
    !response.ok ||
    !response.body ||
    !mime ||
    !/^image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon|ico)$/.test(
      mime
    )
  ) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return
    }
    chunks.push(value)
  }
  if (size)
    return (
      "data:" + mime + ";base64," + Buffer.concat(chunks).toString("base64")
    )
}
function profile(space: string) {
  if (!/^[\w-]+$/.test(space)) throw Error("Invalid Space")
  const profile = session.fromPartition("persist:lite-browser-" + space)
  if (!configured.has(profile)) {
    configured.add(profile)
    profile.setPermissionCheckHandler(() => false)
    profile.setPermissionRequestHandler((_wc, _name, done) => done(false))
    profile.setDevicePermissionHandler(() => false)
    profile.on("will-download", (event) => event.preventDefault())
    profile.webRequest.onBeforeRequest((request, done) => {
      const top = request.resourceType === "mainFrame"
      done({
        cancel: top
          ? !browserUrl(request.url)
          : !/^(https?|wss?|data|blob|about):/i.test(request.url),
      })
    })
  }
  return profile
}

// Wait for release so Alt/Option shortcuts and accented typing do not translate.
function optionTap(trigger: () => void) {
  let pending = false
  return (_event: Event, input: Input) => {
    const alt =
      input.key === "Alt" ||
      input.code === "AltLeft" ||
      input.code === "AltRight"
    if (
      !alt ||
      input.meta ||
      input.control ||
      input.shift ||
      input.isComposing
    ) {
      pending = false
      return
    }
    if (input.type === "keyDown") {
      pending = !input.isAutoRepeat
    } else if (input.type === "keyUp" && pending) {
      pending = false
      trigger()
    }
  }
}

type Tab = {
  pendingUrl?: string
  guest?: WebContents
  session?: Session
  cancel: () => void
  space: string
  chat: boolean
  error?: string
  url: string
  navigationSeq: number
  report?: () => void
}
type Host = {
  tabs: Map<string, Tab>
  active?: string
  // Bumped on every activate/hide so switching away and back still
  // invalidates operations captured for the previous activation.
  activeSeq: number
  dispose: () => void
}
export class SidebarBrowser {
  private hosts = new Map<WebContents, Host>()
  private readonly cookieImport: BrowserCookieImportService
  constructor(
    private text: (key: string) => string,
    private shortcut: (owner: WebContents, event: Event, input: Input) => void,
    cookieImport?: BrowserCookieImportService
  ) {
    this.cookieImport =
      cookieImport ?? new BrowserCookieImportService({ translate: text })
  }
  close(owner: WebContents) {
    this.hosts.get(owner)?.dispose()
  }
  closeAll() {
    for (const host of this.hosts.values()) host.dispose()
  }
  command(owner: WebContents, cmd: BrowserCommand) {
    const win = BrowserWindow.fromWebContents(owner)
    if (!win || win.webContents !== owner) throw Error("Invalid browser owner")
    let host = this.hosts.get(owner)
    if (!host) {
      if (cmd.action !== "mount") return
      const tabs = new Map<string, Tab>()
      const navigate = (
        event: Electron.WebContentsDidStartNavigationEventParams
      ) => {
        if (event.isMainFrame && !event.isSameDocument) dispose()
      }
      // Hovering a webview need not transfer keyboard focus away from the host.
      const onOption = optionTap(() => {
        const id = host?.active
        if (id && tabs.get(id)?.guest && !owner.isDestroyed())
          owner.send(IPC_CHANNELS.browserEvent, {
            type: "translate-hover",
            id,
          } satisfies BrowserEvent)
      })
      owner.on("before-input-event", onOption)
      const dispose = () => {
        owner.off("before-input-event", onOption)
        this.hosts.delete(owner)
        owner.off("destroyed", dispose)
        owner.off("did-start-navigation", navigate)
        owner.off("render-process-gone", dispose)
        for (const tab of tabs.values()) this.remove(tab)
        tabs.clear()
      }
      host = { tabs, activeSeq: 0, dispose }
      this.hosts.set(owner, host)
      owner.once("destroyed", dispose)
      owner.on("did-start-navigation", navigate)
      owner.once("render-process-gone", dispose)
    }
    const { tabs } = host
    for (const [id, tab] of tabs) {
      if (
        tab.space !== cmd.space ||
        (cmd.action === "retain" && !cmd.ids.includes(id))
      ) {
        tabs.delete(id)
        this.remove(tab)
      }
    }
    if (cmd.action === "retain") {
      if (!tabs.size) host.dispose()
      return
    }
    const { id } = cmd
    if (typeof id !== "string" || !id || id.length > 100)
      throw Error("Invalid browser tab")
    if (cmd.action === "mount") {
      const url = browserUrl(cmd.url)
      if (!url || !/^[a-z0-9-]{1,80}$/i.test(cmd.ticket))
        throw Error("Invalid browser request")
      const previous = tabs.get(id)
      // Layout effects mount the new guest before pruning the previous six.
      if (!previous && tabs.size >= 7) throw Error("Too many browser tabs")
      if (previous) this.remove(previous)
      const space = cmd.space
      const session = profile(space)
      const current = host
      const tab: Tab = {
        space,
        session,
        chat: false,
        url,
        navigationSeq: 0,
        cancel: authorizeBrowserGuest(owner, "lite-ticket-" + cmd.ticket, {
          url,
          partition: "persist:lite-browser-" + space,
          attach: (guest) => {
            if (tabs.get(id) !== tab || guest.session !== session) {
              guest.close()
              return
            }
            this.attach(owner, current, id, tab, guest)
          },
        }),
      }
      tabs.set(id, tab)
      return
    }
    const tab = tabs.get(id)
    if (!tab) return
    if (cmd.action === "activate") {
      host.active = id
      host.activeSeq += 1
      tab.chat = cmd.chat === true
      tab.report?.()
      return
    }
    if (host.active !== id && cmd.action !== "reload") return
    if (cmd.action === "hide") {
      host.active = undefined
      host.activeSeq += 1
      return
    }
    const wc = tab.guest
    if (!wc && cmd.action === "navigate") {
      const url = browserUrl(cmd.url)
      if (!url) throw Error("Invalid address")
      tab.pendingUrl = url
      return
    }
    if (!wc || wc.isDestroyed()) throw Error("Page unavailable")
    switch (cmd.action) {
      case "navigate": {
        const url = browserUrl(cmd.url)
        if (!url) throw Error("Invalid address")
        tab.url = url
        tab.navigationSeq += 1
        void wc.loadURL(url).catch(() => {})
        break
      }
      case "back":
        if (wc.navigationHistory.canGoBack()) {
          tab.navigationSeq += 1
          wc.navigationHistory.goBack()
        }
        break
      case "forward":
        if (wc.navigationHistory.canGoForward()) {
          tab.navigationSeq += 1
          wc.navigationHistory.goForward()
        }
        break
      case "reload":
        tab.navigationSeq += 1
        wc.reload()
        break
      case "stop":
        wc.stop()
        break
      case "external": {
        const url = browserUrl(wc.getURL())
        if (url) return shell.openExternal(url)
        break
      }
    }
  }
  listExternalProfiles(): Promise<BrowserListProfilesResult> {
    return this.cookieImport.listProfiles()
  }
  requestExternalProfileAccess(
    source: BrowserExternalSourceKind
  ): Promise<BrowserRequestProfileAccessResult> {
    if (!VALID_EXTERNAL_SOURCES.has(source)) {
      throw Error("Invalid browser request")
    }
    return this.cookieImport.requestProfileAccess(source)
  }
  async openBrowserPrivacySettings(): Promise<boolean> {
    if (process.platform !== "darwin") return false
    await shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
    )
    return true
  }
  async importCookieText(
    owner: WebContents,
    request: BrowserImportCookieTextRequest
  ): Promise<BrowserImportCookiesResult> {
    const win = BrowserWindow.fromWebContents(owner)
    if (!win || win.webContents !== owner) throw Error("Invalid browser owner")
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.id !== "string" ||
      !request.id ||
      request.id.length > 100 ||
      typeof request.url !== "string" ||
      typeof request.text !== "string" ||
      request.text.length > 512 * 1024
    ) {
      throw Error("Invalid browser request")
    }
    const targetSession = profile(request.space)
    const operation = this.captureTabOperation(
      owner,
      request.id,
      request.space,
      targetSession
    )
    if (!operation || browserUrl(request.url) !== operation.url.href)
      throw Error(this.text("The page changed. Please try again."))
    return await this.cookieImport.importCookiesFromText({
      url: operation.url.href,
      text: request.text,
      targetSession,
      onImported: operation.reloadIfUnchanged,
      isCurrent: operation.isCurrent,
    })
  }
  async importCookies(
    owner: WebContents,
    request: BrowserImportCookiesRequest
  ): Promise<BrowserImportCookiesResult> {
    const win = BrowserWindow.fromWebContents(owner)
    if (!win || win.webContents !== owner) throw Error("Invalid browser owner")
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.id !== "string" ||
      !request.id ||
      request.id.length > 100 ||
      typeof request.profileId !== "string" ||
      !request.profileId ||
      request.profileId.length > 200 ||
      typeof request.url !== "string" ||
      !VALID_EXTERNAL_SOURCES.has(request.source)
    ) {
      throw Error("Invalid browser request")
    }
    const targetSession = profile(request.space)
    const operation = this.captureTabOperation(
      owner,
      request.id,
      request.space,
      targetSession
    )
    if (!operation || browserUrl(request.url) !== operation.url.href)
      throw Error(this.text("The page changed. Please try again."))
    return await this.cookieImport.importCookiesForUrl({
      source: request.source,
      profileId: request.profileId,
      url: operation.url.href,
      targetSession,
      onImported: operation.reloadIfUnchanged,
      isCurrent: operation.isCurrent,
    })
  }
  async clearSiteData(
    owner: WebContents,
    request: BrowserClearSiteDataRequest
  ): Promise<BrowserClearSiteDataResult> {
    const win = BrowserWindow.fromWebContents(owner)
    if (!win || win.webContents !== owner) throw Error("Invalid browser owner")
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.id !== "string" ||
      !request.id ||
      request.id.length > 100 ||
      typeof request.url !== "string"
    ) {
      throw Error("Invalid browser request")
    }
    const pageChanged = (): BrowserClearSiteDataResult => ({
      ok: false,
      error: this.text("The page changed. Please try again."),
    })
    const targetSession = profile(request.space)
    const operation = this.captureTabOperation(
      owner,
      request.id,
      request.space,
      targetSession
    )
    if (!operation || browserUrl(request.url) !== operation.url.href)
      return pageChanged()
    const parsedUrl = operation.url
    const scope = resolveCookieDomainScope(parsedUrl.hostname)
    if (!scope) {
      return {
        ok: false,
        error: this.text("Could not determine a valid domain for this page."),
      }
    }
    try {
      const allCookies = await targetSession.cookies.get({})
      let clearedCount = 0
      let failed = false
      for (const cookie of allCookies) {
        if (!cookie.domain || !hostMatchesDomainScope(cookie.domain, scope))
          continue
        if (!operation.isCurrent()) return pageChanged()
        const cookieUrl = buildElectronCookieUrl(
          cookie.domain,
          cookie.path,
          Boolean(cookie.secure)
        )
        if (!cookieUrl) {
          failed = true
          continue
        }
        try {
          await targetSession.cookies.remove(cookieUrl, cookie.name)
          clearedCount += 1
        } catch {
          failed = true
        }
      }
      if (!operation.isCurrent()) return pageChanged()
      try {
        await targetSession.clearStorageData({ origin: parsedUrl.origin })
      } catch {
        failed = true
      }
      if (!operation.isCurrent()) return pageChanged()
      try {
        await targetSession.cookies.flushStore()
      } catch {
        failed = true
      }
      if (failed) {
        return {
          ok: false,
          error: this.text("Some site data could not be cleared."),
        }
      }
      if (!operation.isCurrent()) return pageChanged()
      operation.reloadIfUnchanged()
      return { ok: true, domain: scope.domain, clearedCount }
    } catch {
      return {
        ok: false,
        error: this.text("Some site data could not be cleared."),
      }
    }
  }
  async translatePage(
    owner: WebContents,
    request: BrowserTranslationRequest,
    source: string,
    target: string
  ): Promise<TranslationStatus> {
    const { space, id, token, action } = request
    if (BrowserWindow.fromWebContents(owner)?.webContents !== owner)
      return { ok: false, error: "invalid" }
    if (action === "stop") {
      // The old tab may have become inactive while inference was running.
      const tab = this.hosts.get(owner)?.tabs.get(id)
      if (tab?.space === space && tab.guest && !tab.guest.isDestroyed())
        await runPageScript(tab.guest, { action, token })
      return { ok: true }
    }
    const operation = this.captureTabOperation(owner, id, space, profile(space))
    if (!operation || browserUrl(request.url) !== operation.url.href)
      return { ok: false, error: "invalid" }
    const item = await runPageScript(operation.guest, {
      action,
      token,
      loadingLabel: this.text("Translating…"),
    })
    if (!operation.isCurrent()) return { ok: false, error: "invalid" }
    if (item === null) return { ok: true }
    if (!item || typeof item !== "object") return { ok: false, error: "failed" }
    const { id: paragraph, text } = item as Record<string, unknown>
    if (typeof paragraph !== "number" || !Number.isSafeInteger(paragraph))
      return { ok: false, error: "failed" }
    let applied = false
    try {
      if (typeof text !== "string" || !text.trim() || text.length > 50000)
        return { ok: false, error: "failed" }
      const result = await translateLocal({
        source,
        target,
        text,
        download: false,
      })
      if (!result.ok) return result
      if (!operation.isCurrent()) return { ok: false, error: "invalid" }
      if (!result.text.trim()) return { ok: false, error: "failed" }
      applied =
        (await runPageScript(operation.guest, {
          action: "apply",
          token,
          id: paragraph,
          text: result.text,
          target,
        })) === true
    } finally {
      if (!applied && operation.isCurrent()) {
        await runPageScript(operation.guest, {
          action: "discard",
          token,
          id: paragraph,
        }).catch(() => {})
      }
    }
    return { ok: true }
  }
  // Bind an operation to the currently active tab, its Space session, the
  // actual guest and its URL, the activation generation and the navigation
  // generation. Switching away (even back to the same tab/URL), navigating,
  // or destroying any party invalidates it.
  private captureTabOperation(
    owner: WebContents,
    id: string,
    space: string,
    targetSession: Session
  ): {
    url: URL
    guest: WebContents
    isCurrent: () => boolean
    reloadIfUnchanged: () => void
  } | null {
    const host = this.hosts.get(owner)
    const tab = host?.tabs.get(id)
    const guest = tab?.guest
    if (
      !host ||
      host.active !== id ||
      !tab ||
      tab.space !== space ||
      !guest ||
      guest.isDestroyed() ||
      guest.session !== tab.session ||
      guest.session !== targetSession
    )
      return null
    const actual = browserUrl(guest.getURL())
    if (!actual) return null
    const url = new URL(actual)
    const startSeq = tab.navigationSeq
    const startActiveSeq = host.activeSeq
    const isCurrent = () => {
      if (
        owner.isDestroyed() ||
        this.hosts.get(owner) !== host ||
        host.active !== id ||
        host.activeSeq !== startActiveSeq ||
        host.tabs.get(id) !== tab ||
        tab.guest !== guest ||
        guest.isDestroyed() ||
        tab.navigationSeq !== startSeq ||
        browserUrl(guest.getURL()) !== url.href
      )
        return false
      return true
    }
    return {
      url,
      guest,
      isCurrent,
      reloadIfUnchanged: () => {
        if (!isCurrent()) return
        tab.navigationSeq += 1
        guest.reload()
      },
    }
  }
  private remove(tab: Tab) {
    tab.cancel()
    if (tab.guest && !tab.guest.isDestroyed()) tab.guest.close()
  }
  private attach(
    owner: WebContents,
    host: Host,
    id: string,
    tab: Tab,
    wc: WebContents
  ) {
    tab.guest = wc
    wc.once("destroyed", () => {
      if (host.tabs.get(id) === tab) host.tabs.delete(id)
    })
    wc.on("before-mouse-event", (_event, mouse) => {
      if (
        mouse.type === "mouseDown" &&
        !owner.isDestroyed() &&
        host.active === id
      )
        owner.send(IPC_CHANNELS.htmlPreviewPointerDown)
    })
    const send = (event: BrowserEvent) => {
      if (
        !owner.isDestroyed() &&
        host.tabs.get(id) === tab &&
        (host.active === id || event.type === "favicon")
      )
        owner.send(IPC_CHANNELS.browserEvent, event)
    }
    const page = () => ({
      url: browserUrl(wc.getURL()) ?? tab.url,
      title: wc.getTitle().slice(0, 180),
    })
    tab.report = () => {
      if (wc.isDestroyed()) return
      send({
        type: "state",
        id,
        page: page(),
        back: wc.navigationHistory.canGoBack(),
        forward: wc.navigationHistory.canGoForward(),
        loading: wc.isLoadingMainFrame(),
        error: tab.error,
      })
    }
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const target = browserUrl(url)
      if (
        target &&
        ["foreground-tab", "background-tab", "new-window"].includes(disposition)
      )
        send({ type: "new", id, url: target })
      return { action: "deny" }
    })
    wc.on("will-navigate", (event) => {
      if (!browserUrl(event.url)) event.preventDefault()
    })
    wc.on("will-redirect", (event) => {
      if (event.isMainFrame && !browserUrl(event.url)) event.preventDefault()
    })
    wc.on("did-start-navigation", (event) => {
      if (event.isMainFrame) {
        tab.navigationSeq += 1
        tab.error = undefined
        tab.report?.()
      }
    })
    wc.on("did-fail-load", (_e, code, description, _url, main) => {
      if (main && code !== -3) {
        tab.error = description
        tab.report?.()
      }
    })
    wc.on("render-process-gone", () => {
      tab.error = this.text("Page unavailable")
      tab.report?.()
    })
    let pendingIcon: AbortController | undefined
    wc.once("destroyed", () => pendingIcon?.abort())
    wc.on("did-navigate", () => {
      tab.navigationSeq += 1
      pendingIcon?.abort()
      send({ type: "favicon", id })
      tab.report?.()
    })
    wc.on("page-favicon-updated", async (_event, urls) => {
      pendingIcon?.abort()
      const controller = new AbortController()
      pendingIcon = controller
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(5000),
      ])
      for (const src of urls.slice(0, 3)) {
        const icon = await loadIcon(wc.session, src, signal).catch(
          () => undefined
        )
        if (signal.aborted) return
        if (icon) {
          send({ type: "favicon", id, icon })
          return
        }
      }
      send({ type: "favicon", id })
    })
    wc.on("did-navigate-in-page", tab.report)
    wc.on("page-title-updated", tab.report)
    wc.on("did-stop-loading", tab.report)
    wc.on(
      "before-input-event",
      optionTap(() => send({ type: "translate-hover", id }))
    )
    wc.on("before-input-event", (event, input) => {
      if (
        input.type === "keyDown" &&
        (process.platform === "darwin" ? input.meta : input.control) &&
        !input.alt &&
        !input.shift
      ) {
        if (input.code === "KeyL") {
          event.preventDefault()
          owner.focus()
          send({ type: "address", id, url: page().url })
          return
        }
        if (input.code === "KeyR") {
          event.preventDefault()
          wc.reload()
          return
        }
      }
      this.shortcut(owner, event, input)
    })
    wc.on("context-menu", (_e, params) => {
      const quote = params.selectionText.trim()
      const source = page()
      const options: Electron.MenuItemConstructorOptions[] = []
      if (quote && tab.chat && !params.isEditable) {
        for (const side of [false, true])
          options.push({
            label: this.text(side ? "Ask in side chat" : "Add to chat"),
            click: () => {
              if (!wc.isDestroyed() && tab.chat && source.url === page().url)
                send({
                  type: "share",
                  id,
                  page: source,
                  quote: quote.slice(0, 16000),
                  side,
                })
            },
          })
      }
      if (quote) options.push({ role: "copy" })
      if (params.isEditable)
        options.push({ role: "paste" }, { role: "selectAll" })
      const target = browserUrl(params.linkURL)
      if (target)
        options.push(
          {
            label: this.text("Open in new tab"),
            click: () => send({ type: "new", id, url: target }),
          },
          {
            label: this.text("Open in default browser"),
            click: () => {
              void shell.openExternal(target).catch(() => {})
            },
          },
          {
            label: this.text("Copy link"),
            click: () => clipboard.writeText(target),
          }
        )
      const win = BrowserWindow.fromWebContents(owner)
      if (win && options.length)
        Menu.buildFromTemplate(options).popup({ window: win })
    })
    if (tab.pendingUrl) {
      tab.url = tab.pendingUrl
      tab.pendingUrl = undefined
      void wc.loadURL(tab.url).catch(() => {})
    }
    tab.report()
  }
}
