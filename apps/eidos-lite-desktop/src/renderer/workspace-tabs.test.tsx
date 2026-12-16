// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { useWorkspaceTabs, type WorkspaceDock } from "./workspace-tabs"

it("keeps both side conversations alive when a side chat opens a main file", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  let dock!: WorkspaceDock
  function View({ scope }: { scope: string }) {
    dock = useWorkspaceTabs("work", scope)
    return null
  }
  const render = async (scope: string) =>
    act(async () => root.render(<View scope={scope} />))
  try {
    await render("files")
    await act(async () => dock.open({ kind: "side-chat", entry: "existing" }))
    await render("chat:parent")
    await act(async () => dock.open({ kind: "side-chat", entry: "current" }))
    await act(async () => dock.keepSideChatInFiles())
    expect(dock.active?.entry).toBe("existing")
    await render("files")
    expect(dock.active?.entry).toBe("current")
    expect(dock.visible).toBe(true)
    expect(dock.entries.get("side-chat")).toEqual(
      new Set(["existing", "current"])
    )
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("keeps a page alive and restores only enabled pins in the owning Space", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  const page = { key: "timer/main", title: "番茄钟" }
  const tab = { kind: "plugin", resource: page.key, title: page.title }
  let dock!: WorkspaceDock
  function View({ space, scope }: { space: string; scope: string }) {
    dock = useWorkspaceTabs(space, scope)
    return null
  }
  const render = async (space = "home", scope = "files", key = 1) =>
    act(async () => root.render(<View key={key} space={space} scope={scope} />))
  try {
    await render()
    await act(async () => {
      dock.setPages([page])
      dock.open(tab)
    })
    await act(async () => dock.open({ kind: "new" }))
    await act(async () => dock.hide())
    expect(dock.pluginPages).toEqual([page])
    await render("home", "chat:one")
    expect(dock.tabs).toEqual([])
    await act(async () => dock.open(tab))
    await act(async () => dock.togglePin(dock.active!))
    await render()
    expect(dock.tabs.filter((t) => t.kind === "plugin")).toHaveLength(1)
    await act(async () => dock.open(tab))
    expect(dock.active?.pinned).toBe(true)
    const resultBinding = {
      hash: "f".repeat(64),
      tool: "inspect",
      sessionId: "origin-chat",
      inline: false,
      json: '{"private":true}',
    }
    await act(async () => dock.open({ ...tab, resultBinding }))
    expect(dock.pluginResult(page.key)).toEqual(resultBinding)
    expect(localStorage.getItem("eidos-lite:dock-pins:home")).not.toMatch(
      /private|origin-chat/
    )
    await act(async () => dock.hide())
    expect(dock.active?.resource).toBe(page.key)
    expect(dock.visible).toBe(false)
    await render("other")
    expect(dock.tabs).toEqual([])
    expect(dock.pluginPages).toEqual([])
    await render("home", "chat:two", 2)
    expect(dock.pluginPages).toEqual([])
    await act(async () => dock.setPages([page]))
    expect(dock.pluginPages).toEqual([page])
    expect(dock.tabs).toMatchObject([{ ...tab, pinned: true }])
    expect(dock.pluginResult(page.key)).toBeUndefined()
    await act(async () => dock.open(tab))
    await act(async () => dock.togglePin(dock.active!))
    expect(dock.visible).toBe(true)
    expect(dock.active?.pinned).toBe(false)
    await act(async () => dock.togglePin(dock.active!))
    await act(async () => dock.setPages([]))
    expect(dock.tabs).toEqual([])
    expect(dock.pluginPages).toEqual([])
    await render("home", "files", 3)
    expect(dock.tabs).toEqual([])
  } finally {
    await act(async () => root.unmount())
    localStorage.removeItem("eidos-lite:dock-pins:home")
    localStorage.removeItem("eidos-lite:dock-pins:other")
    vi.unstubAllGlobals()
  }
})

it("orders shared and local tabs together and closes relative to the clicked tab", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  let dock!: WorkspaceDock
  function View() {
    dock = useWorkspaceTabs("s", "files")
    return null
  }
  try {
    await act(async () => root.render(<View />))
    await act(async () => {
      dock.open({ kind: "changes", shared: true })
      dock.open({ kind: "file", resource: "a.md" })
      dock.open({ kind: "history", shared: true })
      dock.open({ kind: "new" })
    })
    const kinds = () => dock.tabs.map((t) => t.kind)
    expect(kinds()).toEqual(["changes", "file", "history", "new"])
    await act(async () => dock.open(dock.tabs[1]))
    expect(kinds()).toEqual(["changes", "file", "history", "new"])
    await act(async () => dock.close(dock.tabs[1]))
    expect(dock.active?.kind).toBe("history")
    await act(async () => dock.close(dock.tabs[1], "right"))
    expect(kinds()).toEqual(["changes", "history"])
    await act(async () => dock.close(dock.tabs[0], "others"))
    expect(dock.active?.kind).toBe("changes")
    expect(kinds()).toEqual(["changes"])
    await act(async () => dock.close(dock.tabs[0], "all"))
    expect(dock.visible).toBe(false)
    expect(kinds()).toEqual([])
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("moves temporary tabs into the saved conversation exactly once", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  let dock!: WorkspaceDock
  function View({ id }: { id: string }) {
    dock = useWorkspaceTabs("s", "chat:" + id)
    return null
  }
  try {
    await act(async () => root.render(<View id="new" />))
    await act(async () => dock.open({ kind: "file", resource: "draft.md" }))
    await act(async () => {
      dock.bindScope("chat:new", "chat:saved")
      root.render(<View id="saved" />)
    })
    expect(dock.active?.resource).toBe("draft.md")
    await act(async () => root.render(<View id="new" />))
    expect(dock.tabs).toEqual([])
    await act(async () => root.render(<View id="saved" />))
    expect(dock.visible).toBe(true)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
