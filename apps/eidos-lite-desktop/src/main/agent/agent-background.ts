import {
  app,
  dialog,
  Menu,
  nativeImage,
  Notification,
  Tray,
  type BrowserWindow,
  type MenuItemConstructorOptions,
} from "electron"
import path from "node:path"
import {
  IPC_CHANNELS,
  type AgentActivity,
  type EidosLitePreferences,
} from "../../shared/contracts"
import { translateEidosLite, type EidosLiteLocale } from "../../shared/i18n"

type Owner = {
  space: string
  name: string
  tasks: Map<number, AgentActivity>
  hidden: boolean
  timer?: ReturnType<typeof setTimeout>
  notifications: Map<number, Notification>
  reopen?: () => Promise<BrowserWindow>
  ready?: boolean
  pendingSession?: string | null
}

const active = (state: AgentActivity["state"]) =>
  state === "running" || state === "queued" || state === "waiting"

// A hidden Space retains its original renderer, message queues and worker grants.
// Only windows hidden by this controller are eligible for delayed release.
export class AgentBackground {
  constructor(private readonly settings: () => void) {}
  private owners = new Map<BrowserWindow, Owner>()
  private detached = new Set<Notification>()
  private tray?: Tray
  private mode: EidosLitePreferences["agentBackground"] = "tasks"
  private locale: EidosLiteLocale = "en"
  private t = (key: string) => translateEidosLite(this.locale, key)
  hasTurn: (ownerId: number) => boolean = () => false

  configure(preferences: EidosLitePreferences, locale: EidosLiteLocale) {
    this.locale = locale
    this.mode = preferences.builtInPlugins.agent
      ? preferences.agentBackground
      : "never"
    for (const [win, owner] of this.owners) {
      if (!preferences.builtInPlugins.agent) owner.tasks.clear()
      if (owner.hidden && this.mode === "never") this.show(win)
      else this.schedule(win, owner)
    }
    this.refresh()
  }

  attach(
    win: BrowserWindow,
    space: string,
    name: string,
    reopen?: () => Promise<BrowserWindow>
  ) {
    const prev = this.owners.get(win)
    if (prev) this.clear(prev)
    this.owners.set(win, {
      space,
      name,
      tasks: new Map(),
      hidden: false,
      notifications: new Map(),
      reopen,
    })
    if (!prev) {
      win.on("show", () => {
        const owner = this.owners.get(win)
        if (!owner?.hidden) return
        owner.hidden = false
        clearTimeout(owner.timer)
        win.webContents.setBackgroundThrottling(true)
        this.refresh()
      })
      win.once("closed", () => {
        const owner = this.owners.get(win)
        if (!owner) return
        if (owner.reopen && owner.hidden) {
          for (const note of owner.notifications.values())
            this.detached.add(note)
          owner.notifications.clear()
        }
        this.clear(owner)
        this.owners.delete(win)
        this.refresh()
      })
      win.webContents.on("render-process-gone", () => {
        const owner = this.owners.get(win)
        if (!owner) return
        owner.tasks.clear()
        owner.ready = false
        if (owner.hidden) this.show(win)
        this.refresh()
      })
    }
    this.refresh()
  }

  report(
    win: BrowserWindow,
    space: string,
    channel: number,
    activity: AgentActivity
  ) {
    const owner = this.owners.get(win)
    if (
      !owner ||
      owner.space !== space ||
      !Number.isSafeInteger(channel) ||
      channel < 0 ||
      !activity ||
      typeof activity.title !== "string" ||
      (activity.session !== null && typeof activity.session !== "string") ||
      ![
        "running",
        "queued",
        "waiting",
        "done",
        "failed",
        "stopped",
        "dispose",
      ].includes(activity.state)
    )
      return
    const previous = owner.tasks.get(channel)
    if (!previous && !active(activity.state)) return
    if (active(activity.state)) owner.tasks.set(channel, activity)
    else owner.tasks.delete(channel)
    if (
      previous &&
      !win.isFocused() &&
      previous.state !== activity.state &&
      ["done", "failed", "waiting"].includes(activity.state) &&
      Notification.isSupported()
    ) {
      const title =
        activity.state === "failed"
          ? "Agent task failed"
          : activity.state === "waiting"
            ? "Agent queue paused"
            : "Agent task completed"
      const note = new Notification({ title: this.t(title), body: owner.name })
      owner.notifications.get(channel)?.close()
      owner.notifications.set(channel, note)
      note.once("click", () => {
        if (this.owners.get(win) === owner) this.show(win, activity.session)
        else if (this.detached.delete(note) && owner.reopen) {
          void this.restoreNotification(
            owner.space,
            activity.session,
            owner.reopen
          ).catch((error) =>
            console.warn("Could not reopen Agent session", error)
          )
        }
      })
      note.once("close", () => {
        this.detached.delete(note)
        if (owner.notifications.get(channel) === note)
          owner.notifications.delete(channel)
      })
      note.show()
    }
    this.schedule(win, owner)
    this.refresh()
  }

  private async restoreNotification(
    space: string,
    session: string | null,
    reopen: () => Promise<BrowserWindow>
  ) {
    const previous = [...this.owners].find(([, owner]) => owner.space === space)
    const win = previous?.[0] ?? (await reopen())
    const owner = this.owners.get(win)
    if (owner?.space !== space || win.isDestroyed()) return
    if (owner.ready) this.show(win, session)
    else {
      owner.pendingSession = session
      this.show(win)
    }
  }

  sessionListenerReady(win: BrowserWindow, space: string) {
    const owner = this.owners.get(win)
    if (!owner || owner.space !== space) return
    owner.ready = true
    if (owner.pendingSession === undefined) return
    this.show(win, owner.pendingSession)
    owner.pendingSession = undefined
  }

  busy(win: BrowserWindow) {
    return (
      !!this.owners.get(win)?.tasks.size || this.hasTurn(win.webContents.id)
    )
  }

  private confirm() {
    return (
      dialog.showMessageBoxSync({
        type: "warning",
        message: this.t("Stop running and queued Agent tasks?"),
        buttons: [this.t("Cancel"), this.t("Stop tasks and continue")],
        defaultId: 0,
        cancelId: 0,
      }) === 1
    )
  }

  confirmQuit() {
    return (
      ![...this.owners.keys()].some((win) => this.busy(win)) || this.confirm()
    )
  }

  interceptClose(win: BrowserWindow) {
    const owner = this.owners.get(win)
    if (!owner) return false
    const busy = this.busy(win)
    if (this.mode === "never" || (!busy && this.mode === "tasks"))
      return busy && !this.confirm()
    if (!this.ensureTray()) return busy && !this.confirm()
    owner.hidden = true
    win.webContents.setBackgroundThrottling(false)
    win.hide()
    this.refresh()
    return true
  }

  restore() {
    for (const [win, owner] of this.owners)
      if (owner.hidden) {
        this.show(win)
        return true
      }
    return false
  }

  private show(win: BrowserWindow, session?: string | null) {
    const owner = this.owners.get(win)
    if (!owner || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (session !== undefined)
      win.webContents.send(IPC_CHANNELS.piOpenSession, owner.space, session)
  }

  private schedule(win: BrowserWindow, owner: Owner) {
    clearTimeout(owner.timer)
    if (!owner.hidden || this.mode !== "tasks" || owner.tasks.size) return
    owner.timer = setTimeout(() => {
      if (owner.hidden && !win.isDestroyed() && !this.busy(win)) win.close()
    }, 60_000)
  }

  private ensureTray() {
    if (this.tray) return true
    try {
      let icon = nativeImage.createFromPath(
        path.join(app.getAppPath(), "assets", "logo.png")
      )
      if (icon.isEmpty()) return false
      if (process.platform === "darwin") {
        // Convert the teal mark on the white app tile to a monochrome alpha mask.
        const pixels = icon.resize({ width: 36, height: 36 }).toBitmap()
        for (let i = 0; i < pixels.length; i += 4) {
          pixels[i + 3] = Math.max(0, pixels[i + 3] - pixels[i + 2])
          pixels[i] = pixels[i + 1] = pixels[i + 2] = 0
        }
        icon = nativeImage.createFromBitmap(pixels, {
          width: 36,
          height: 36,
          scaleFactor: 2,
        })
        icon.setTemplateImage(true)
      } else icon = icon.resize({ width: 24 })
      this.tray = new Tray(icon)
      if (process.platform !== "darwin")
        this.tray.on("click", () => this.restore() || this.open())
      return true
    } catch {
      return false
    }
  }

  private open() {
    const win = this.owners.keys().next().value
    if (win) this.show(win)
  }

  private refresh() {
    const entries = [...this.owners]
    const count = entries.reduce((n, [, owner]) => n + owner.tasks.size, 0)
    if (
      !entries.length ||
      (this.mode !== "always" &&
        !entries.some(([, owner]) => owner.hidden) &&
        (!count || this.mode === "never"))
    ) {
      this.tray?.destroy()
      this.tray = undefined
      return
    }
    if (!this.ensureTray() || !this.tray) return
    const menu: MenuItemConstructorOptions[] = []
    const label = (s: string) =>
      s
        .replace(/[\r\n\t]/g, " ")
        .slice(0, 64)
        .replaceAll("&", "&&")
    for (const [win, owner] of entries) {
      if (menu.length) menu.push({ type: "separator" })
      menu.push({ label: label(owner.name), click: () => this.show(win) })
      for (const task of owner.tasks.values()) {
        const state =
          task.state === "waiting"
            ? "Paused"
            : task.state === "queued"
              ? "Queued"
              : "Running"
        menu.push({
          label: this.t(state) + " · " + label(task.title),
          click: () => this.show(win, task.session ?? undefined),
        })
      }
    }
    menu.push(
      { type: "separator" },
      {
        label: this.t("New session"),
        click: () => {
          const win =
            entries.find(([win]) => win.isFocused())?.[0] ?? entries[0][0]
          this.show(win, null)
        },
      },
      { label: this.t("Settings"), click: this.settings },
      { label: this.t("Quit Eidos Lite"), click: () => app.quit() }
    )
    this.tray.setToolTip(count ? "Eidos Lite · " + count : "Eidos Lite")
    if (process.platform === "darwin")
      this.tray.setTitle(count ? String(count) : "")
    this.tray.setContextMenu(Menu.buildFromTemplate(menu))
  }

  private clear(owner: Owner) {
    clearTimeout(owner.timer)
    for (const note of owner.notifications.values()) note.close()
  }

  dispose() {
    for (const note of this.detached) note.close()
    this.detached.clear()
    for (const owner of this.owners.values()) this.clear(owner)
    this.owners.clear()
    this.tray?.destroy()
    this.tray = undefined
  }
}
