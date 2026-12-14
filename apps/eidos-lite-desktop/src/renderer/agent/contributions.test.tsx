// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { agentContributions, agentTabs } from "./contributions"
import { useWorkspaceTabs, type WorkspaceDock } from "../workspace-tabs"

it("contributes session commands only in the relevant workspace", () => {
  const options = {
    enabled: true,
    sessionMode: true,
    showTasks: true,
    newSession: vi.fn(),
    showSessions: vi.fn(),
    showSideChat: vi.fn(),
    shortcut: "⌘N",
    t: (key: string) => key,
  }
  const { tabs, commands } = agentContributions(options)
  expect(commands.map((c) => c.key)).toEqual([
    "host/new-session",
    "host/sessions",
  ])
  commands[0].run()
  tabs["side-chat"].activate?.()
  expect(options.newSession).toHaveBeenCalledOnce()
  expect(options.showSideChat).toHaveBeenCalledOnce()
  expect(
    agentContributions({
      ...options,
      sessionMode: false,
      showTasks: false,
    }).commands.map((c) => c.key)
  ).toEqual(["host/sessions"])
  expect(agentContributions({ ...options, enabled: false })).toEqual({
    tabs: {},
    commands: [],
  })
})
it("drops chat scopes and entries on disable without closing unrelated tools", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  let dock!: WorkspaceDock
  const disabled = [agentTabs]
  function View({ scope, enabled }: { scope: string; enabled: boolean }) {
    dock = useWorkspaceTabs("space", scope, enabled ? undefined : disabled)
    return null
  }
  const render = (scope: string, enabled = true) =>
    act(async () => root.render(<View scope={scope} enabled={enabled} />))
  try {
    await render("files")
    await act(async () => dock.open({ kind: "terminal" }))
    await act(async () => dock.open({ kind: "side-chat", entry: "a" }))
    await render("chat:saved")
    await act(async () => dock.open({ kind: "side-chat", entry: "b" }))
    expect(dock.entries.get("side-chat")).toEqual(new Set(["a", "b"]))
    await render("files", false)
    expect(dock.entries.has("side-chat")).toBe(false)
    expect(dock.active?.kind).toBe("terminal")
    await render("chat:saved")
    expect(dock.tabs.some((t) => t.kind === "side-chat")).toBe(false)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
