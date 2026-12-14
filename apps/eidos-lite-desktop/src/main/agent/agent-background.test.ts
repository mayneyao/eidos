import { EventEmitter } from "node:events"
import type { BrowserWindow, MenuItemConstructorOptions } from "electron"
import { IPC_CHANNELS, type AgentActivity } from "../../shared/contracts"
import { DEFAULT_EIDOS_LITE_PREFERENCES } from "../app-preferences"
import { AgentBackground } from "./agent-background"

const mocks = vi.hoisted(() => ({
  menu: vi.fn<(items: MenuItemConstructorOptions[]) => void>(),
  confirm: vi.fn(() => 0),
  notify: vi.fn(),
  destroy: vi.fn(),
  missing: false,
}))
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events")
  const image = {
    isEmpty: () => mocks.missing,
    resize: () => image,
    toBitmap: () => Buffer.alloc(36 * 36 * 4),
    setTemplateImage: vi.fn(),
  }
  return {
    app: { getAppPath: () => "/app" },
    nativeImage: { createFromPath: () => image, createFromBitmap: () => image },
    Tray: class extends EventEmitter {
      setTitle = vi.fn()
      setToolTip = vi.fn()
      setContextMenu = vi.fn()
      destroy = mocks.destroy
    },
    Notification: class extends EventEmitter {
      static isSupported = () => true
      show() {
        mocks.notify(this)
      }
      close() {}
    },
    Menu: { buildFromTemplate: mocks.menu },
    dialog: { showMessageBoxSync: mocks.confirm },
  }
})
function setup(mode: "tasks" | "always" | "never" = "tasks") {
  const bg = new AgentBackground(vi.fn())
  bg.configure(
    { ...DEFAULT_EIDOS_LITE_PREFERENCES, agentBackground: mode },
    "en"
  )
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), {
      id: 10,
      send: vi.fn(),
      setBackgroundThrottling: vi.fn(),
    }),
    hide: vi.fn(),
    isDestroyed: () => false,
    isMinimized: () => false,
    isFocused: () => false,
    focus: vi.fn(),
    close: vi.fn(),
    show: vi.fn(() => win.emit("show")),
  }) as unknown as BrowserWindow
  bg.attach(win, "s", "Space")
  const report = (state: AgentActivity["state"], channel = 0) =>
    bg.report(win, "s", channel, {
      state,
      session: "session-" + channel,
      title: "Task",
    })
  return { win, bg, report }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.missing = false
})
afterEach(() => vi.useRealTimers())
it("keeps queues and other sessions alive, then requests normal close after the grace period", () => {
  const { bg, win, report } = setup()
  expect(bg.interceptClose(win)).toBe(false)
  report("running")
  report("queued", 1)
  expect(bg.interceptClose(win)).toBe(true)
  expect(win.hide).toHaveBeenCalledOnce()
  report("done")
  report("waiting", 1)
  vi.advanceTimersByTime(65000)
  expect(win.close).not.toHaveBeenCalled()
  report("running", 1)
  report("done", 1)
  expect(mocks.notify).toHaveBeenCalledTimes(3)
  vi.advanceTimersByTime(60000)
  expect(win.close).toHaveBeenCalledOnce()
  expect(bg.interceptClose(win)).toBe(false)
  win.emit("closed")
  expect(mocks.destroy).toHaveBeenCalledOnce()
})
it("routes a notification back to its session and cancels pending release", () => {
  const { bg, win, report } = setup()
  report("running", 3)
  bg.interceptClose(win)
  report("failed", 3)
  mocks.notify.mock.calls[0][0].emit("click")
  expect(win.webContents.send).toHaveBeenCalledWith(
    IPC_CHANNELS.piOpenSession,
    "s",
    "session-3"
  )
  vi.advanceTimersByTime(65000)
  expect(win.close).not.toHaveBeenCalled()
})
it("reopens the original Space after idle release and waits for its listener", async () => {
  const { bg, win, report } = setup()
  const replacement = setup().win
  const reopen = vi.fn(async () => {
    bg.attach(replacement, "s", "Space")
    return replacement
  })
  bg.attach(win, "s", "Space", reopen)
  report("running", 2)
  bg.interceptClose(win)
  report("done", 2)
  vi.advanceTimersByTime(60000)
  win.emit("closed")
  mocks.notify.mock.calls[0][0].emit("click")
  await Promise.resolve()
  expect(reopen).toHaveBeenCalledOnce()
  bg.sessionListenerReady(replacement, "wrong")
  expect(replacement.webContents.send).not.toHaveBeenCalled()
  bg.sessionListenerReady(replacement, "s")
  bg.sessionListenerReady(replacement, "s")
  expect(replacement.webContents.send).toHaveBeenCalledExactlyOnceWith(
    IPC_CHANNELS.piOpenSession,
    "s",
    "session-2"
  )
})
it("protects explicit quit and never-mode close, including a turn before renderer status", () => {
  const { bg, win } = setup("never")
  bg.hasTurn = (id) => id === 10
  expect(bg.confirmQuit()).toBe(false)
  expect(bg.interceptClose(win)).toBe(true)
  expect(win.hide).not.toHaveBeenCalled()
  mocks.confirm.mockReturnValueOnce(1)
  expect(bg.interceptClose(win)).toBe(false)
})
it("always keeps an idle Space accessible, and restores when disabled", () => {
  const { bg, win } = setup("always")
  expect(bg.interceptClose(win)).toBe(true)
  vi.advanceTimersByTime(90000)
  expect(win.close).not.toHaveBeenCalled()
  bg.configure(
    { ...DEFAULT_EIDOS_LITE_PREFERENCES, agentBackground: "never" },
    "en"
  )
  expect(win.focus).toHaveBeenCalledOnce()
})
it("rejects stale Space activity and never hides without a tray", () => {
  const { win, bg, report } = setup()
  bg.report(win, "previous", 0, {
    title: "Old",
    state: "running",
    session: null,
  })
  expect(bg.busy(win)).toBe(false)
  mocks.missing = true
  report("running")
  expect(bg.interceptClose(win)).toBe(true)
  expect(win.hide).not.toHaveBeenCalled()
  expect(mocks.confirm).toHaveBeenCalledOnce()
})
