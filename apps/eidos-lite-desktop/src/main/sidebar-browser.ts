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
  type BrowserEvent,
  type BrowserCommand,
} from "../shared/sidebar-browser"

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

type Tab = {
  pendingUrl?: string
  guest?: WebContents
  cancel: () => void
  space: string
  chat: boolean
  error?: string
  url: string
  report?: () => void
}
type Host = { tabs: Map<string, Tab>; active?: string; dispose: () => void }
export class SidebarBrowser {
  private hosts = new Map<WebContents, Host>()
  constructor(
    private text: (key: string) => string,
    private shortcut: (owner: WebContents, event: Event, input: Input) => void
  ) {}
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
      const dispose = () => {
        this.hosts.delete(owner)
        owner.off("destroyed", dispose)
        owner.off("did-start-navigation", navigate)
        owner.off("render-process-gone", dispose)
        for (const tab of tabs.values()) this.remove(tab)
        tabs.clear()
      }
      host = { tabs, dispose }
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
        chat: false,
        url,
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
      tab.chat = cmd.chat === true
      tab.report?.()
      return
    }
    if (host.active !== id && cmd.action !== "reload") return
    if (cmd.action === "hide") {
      host.active = undefined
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
        void wc.loadURL(url).catch(() => {})
        break
      }
      case "back":
        if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
        break
      case "forward":
        if (wc.navigationHistory.canGoForward())
          wc.navigationHistory.goForward()
        break
      case "reload":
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
