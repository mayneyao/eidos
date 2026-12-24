// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type {
  EidosLiteApi,
  SpaceSnapshot,
  SpaceTreeEntry,
  TextFilePreviewResult,
} from "../shared/contracts"
import type { EidosFileSnapshot } from "@eidos.space/eidos-file"
import { DEFAULT_RENDERER_PREFERENCES } from "./app-appearance"
import {
  navigateCurrentWindow,
  navigationHash,
  readNavigationHistory,
} from "./navigation-history"
import { textDraftLifecycle } from "./text-draft-lifecycle"
import { SPARK_ACTIVATION_REQUIRED } from "../shared/spark"
import { loadRecentFiles, storeRecentFiles } from "./recent-files"
import type { EidosLiteShortcutCommand } from "../shared/keyboard-shortcuts"
import {
  EIDOS_LITE_SPACE_ID_DRAG_TYPE,
  spacePathDragData,
  spacePathDragPaths,
} from "./space-path-drag"

// Keep the real TerminalPanel drop handler while replacing its display/PTY UI.
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options = {}
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData() {
      return { dispose() {} }
    }
    onResize() {
      return { dispose() {} }
    }
    focus() {}
    dispose() {}
  },
}))
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}))
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }))

const surface = vi.hoisted(() =>
  vi.fn<
    (props: {
      content: string
      documentKey: string
      editingMode: string
      onChange(content: string): void
    }) => void
  >()
)
vi.mock("./markdown-editor-surface", () => ({
  prepareMarkdownEditorSurface: vi.fn(async () => undefined),
  MarkdownEditorSurface: (props: Parameters<typeof surface>[0]) => {
    surface(props)
    return (
      <div data-test-markdown={props.documentKey} data-mode={props.editingMode}>
        {props.content}
      </div>
    )
  },
}))
const treeSurface = vi.hoisted(() =>
  vi.fn<
    (props: {
      entries: SpaceTreeEntry[]
      onMove(paths: string[], directory: string | null): Promise<void>
      onOpen(entry: SpaceTreeEntry): void
    }) => void
  >()
)
vi.mock("./space-file-tree", () => ({
  SpaceFileTree: ({
    onContextMenu,
    nameQuery,
    visible,
    entries,
    onMove,
    onOpen,
  }: {
    onContextMenu(entry: SpaceTreeEntry, x: number, y: number): void
    nameQuery?: string
    visible?: boolean
    entries: SpaceTreeEntry[]
    onMove(paths: string[], directory: string | null): Promise<void>
    onOpen(entry: SpaceTreeEntry): void
  }) => {
    treeSurface({ entries, onMove, onOpen })
    return (
      <button
        data-test-folder-menu
        data-test-name-query={nameQuery}
        data-test-tree-visible={visible}
        onClick={() =>
          onContextMenu(
            {
              kind: "directory",
              name: "business",
              relativePath: "business",
              size: 0,
              modifiedAtMs: 0,
            },
            20,
            30
          )
        }
      >
        Folder menu
      </button>
    )
  },
}))
const workbenchSurface = vi.hoisted(() =>
  vi.fn<
    (props: {
      metadataDirectory?: string
      activeTableId: string
      relativePath: string
      snapshot: EidosFileSnapshot
      inspectedRowId?: string | null
      onPendingEditChange?: (
        editorId: string,
        pending: boolean,
        save?: (() => Promise<boolean>) | null
      ) => void
      onInspectedRowChange?: (rowId: string | null) => void
      onOpenSpaceFile?: (path: string) => void | Promise<void>
    }) => void
  >()
)
vi.mock("./eidos-file-workbench", () => ({
  EidosFileWorkbench: (props: Parameters<typeof workbenchSurface>[0]) => {
    workbenchSurface(props)
    return (
      <div
        data-test-metadata-scope={props.metadataDirectory}
        data-test-file-path={props.relativePath}
      >
        Managed files
      </div>
    )
  },
}))

import { App } from "./app"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const oldPath = "old.md"
const newPath = "newtitle.md"
const initial: Extract<TextFilePreviewResult, { type: "text" }> = {
  type: "text",
  relativePath: oldPath,
  content: "# Old",
  encoding: "utf-8",
  bom: false,
  revision: "one",
  size: 5,
  modifiedAtMs: 1,
  truncated: false,
  browserPreview: { kind: "markdown" },
}
const staleSpace: SpaceSnapshot = {
  id: "s",
  name: "my-eidos-space",
  displayPath: "/Space",
  entries: [
    {
      name: oldPath,
      relativePath: oldPath,
      kind: "file",
      size: 5,
      modifiedAtMs: 1,
    },
    {
      name: "other.md",
      relativePath: "other.md",
      kind: "file",
      size: 7,
      modifiedAtMs: 1,
    },
  ],
  eidosFileCount: 0,
  invalidatedSessionIds: [],
  operation: { phase: "ready", recoverable: false },
  graft: {
    available: true,
    backend: "sdk",
    expectedVersion: "0.3.32",
    initialized: false,
  },
}
let root: ReturnType<typeof createRoot> | undefined
let host: HTMLDivElement

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(
    null,
    "",
    navigationHash("s", { type: "file", path: oldPath, openWith: "wysiwyg" })
  )
  surface.mockClear()
  treeSurface.mockClear()
  workbenchSurface.mockClear()
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }))
  )
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host.remove()
  textDraftLifecycle.release()
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

it("retains the startup shell until the initial Space tree is available", async () => {
  window.history.replaceState(null, "", "#/opening")
  const shell = document.createElement("section")
  shell.id = "lite-startup"
  document.body.append(shell)
  let finish!: (space: SpaceSnapshot) => void
  installHost({
    getSpace: () =>
      new Promise<SpaceSnapshot>((resolve) => {
        finish = resolve
      }),
  })
  try {
    await act(async () => root!.render(<App />))
    expect(document.getElementById("lite-startup")).toBe(shell)
    expect(host.textContent).toBe("")
    await act(async () => finish(staleSpace))
    await vi.waitFor(() =>
      expect(host.querySelector("[data-test-folder-menu]")).not.toBeNull()
    )
    await vi.waitFor(() =>
      expect(document.getElementById("lite-startup")).toBeNull()
    )
  } finally {
    shell.remove()
  }
})

it("shows recovery instead of the selector when initial restoration fails", async () => {
  window.history.replaceState(null, "", "#/opening")
  installHost({
    getSpace: async () => {
      throw new Error("Space disk unavailable")
    },
  })
  await act(async () => root!.render(<App />))
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Space disk unavailable"
  )
  expect(host.textContent).toContain("Could not open your Space")
  expect(host.textContent).toContain("Choose another Space")
})

it("prefills the creator in a separate chat and waits for manual submission", async () => {
  window.history.replaceState(
    null,
    "",
    navigationHash("s", { type: "agent", sessionId: "original" })
  )
  const listeners = new Set<Parameters<EidosLiteApi["onPiEvent"]>[0]>()
  const commands: Parameters<EidosLiteApi["piCommand"]>[1][] = []
  const piCommand: EidosLiteApi["piCommand"] = async (space, cmd) => {
    commands.push(cmd)
    if (cmd.type !== "open") return
    for (const listener of listeners)
      listener(space, {
        type: "ready",
        channel: cmd.channel,
        id: cmd.id ?? "creator",
        models: ["test/model"],
        model: "test/model",
        messages: cmd.id ? [{ role: "user", text: "Original" }] : [],
        history: [{ id: "original", title: "Original" }],
      })
  }
  installHost({
    piCommand,
    piSkills: async () => [
      { name: "pite:skill-creator", enabled: true, description: "" },
      { name: "space:review", enabled: true, description: "Review" },
    ],
    onPiEvent: (listener: Parameters<EidosLiteApi["onPiEvent"]>[0]) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  await act(async () => root!.render(<App />))
  await act(async () => vi.dynamicImportSettled())
  await act(async () => {
    for (const listener of listeners)
      listener("s", { type: "delta", text: "Still working" })
  })
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
  await click(".pi-skills-link")
  await click(".pi-skills-page .skill-primary")
  expect(commands.some((c) => c.type === "send")).toBe(false)
  const input = document.activeElement as HTMLTextAreaElement
  expect(input).toBeInstanceOf(HTMLTextAreaElement)
  expect(input.value).toBe("/pite:skill-creator ")
  expect(input.selectionStart).toBe(input.value.length)
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(input, input.value + "recap")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    )
  })
  expect(commands.filter((c) => c.type === "send")).toEqual([
    expect.objectContaining({
      channel: 1,
      text: "/pite:skill-creator recap",
      model: "test/model",
      attachment: undefined,
    }),
  ])
  expect(commands.some((c) => c.type === "stop" || c.type === "dispose")).toBe(
    false
  )
  expect(location.hash).toBe("#/spaces/s/sessions/creator")
  await click('.pi-session-link[title="Original"]')
  expect(host.textContent).toContain("Still working")
  expect(commands.filter((c) => c.type === "send")).toHaveLength(1)
  await click(".pi-skills-link")
  await click('.pi-skills-page button[title="Use skill · /space:review"]')
  expect((document.activeElement as HTMLTextAreaElement).value).toBe(
    "/space:review "
  )
  expect(commands.filter((c) => c.type === "send")).toHaveLength(1)
})

it("opens Sessions first on a plain Space launch and allows returning to files", async () => {
  window.history.replaceState(null, "", "#/opening")
  const piCommand = vi.fn(async () => {})
  installHost({
    getPreferences: async () => ({
      ...DEFAULT_RENDERER_PREFERENCES,
      agentFirst: true,
    }),
    piCommand,
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(
      host
        .querySelector('[data-layout="sessions"]')
        ?.getAttribute("aria-pressed")
    ).toBe("true")
  )
  expect(
    [...host.querySelectorAll(".explorer-layout-switch button")]
      .map((el) => el.getAttribute("data-layout"))
      .slice(0, 3)
  ).toEqual(["sessions", "tree", "modified"])
  await act(async () => vi.dynamicImportSettled())
  expect(piCommand).toHaveBeenCalledWith("s", { type: "start", archived: [] })
  expect(window.localStorage.getItem("eidos.pi.surface.s")).toBeNull()
  const sessions = host.querySelector<HTMLButtonElement>(
    '[data-layout="sessions"]'
  )!
  await act(async () => {
    sessions.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
    )
  })
  expect(
    host.querySelector('[data-layout="tree"]')?.getAttribute("aria-pressed")
  ).toBe("true")
  expect(window.location.hash).toBe(navigationHash("s", null))
})

it("keeps an explicit file route even with Agent first enabled", async () => {
  const fileHash = window.location.hash
  const piCommand = vi.fn(async () => {})
  installHost({
    getPreferences: async () => ({
      ...DEFAULT_RENDERER_PREFERENCES,
      agentFirst: true,
    }),
    piCommand,
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(
      host
        .querySelector(".explorer-layout-switch button")
        ?.getAttribute("data-layout")
    ).toBe("sessions")
  )
  expect(window.location.hash).toBe(fileHash)
  expect(piCommand).not.toHaveBeenCalled()
})

it("opens the completed turn in Changes without leaving chat or enabling Graft", async () => {
  const hash = navigationHash("s", { type: "agent", sessionId: "a" })
  window.history.replaceState(null, "", hash)
  let emit!: Parameters<EidosLiteApi["onPiEvent"]>[0]
  const enableVersioning = vi.fn()
  installHost({
    enableVersioning,
    cancelVersionReads: async () => {},
    piChangeSet: async () => ({
      path: "blog.eidos",
      status: "available",
      table: "Posts",
      diff: {
        kind: "rows",
        rows: [
          {
            id: "abc",
            inserted: true,
            cells: [{ id: "c", name: "Title", after: "New post" }],
          },
        ],
      },
    }),
    onPiEvent: (fn: typeof emit) => {
      emit = fn
      return () => {}
    },
    piCommand: async (
      space: string,
      cmd: Parameters<EidosLiteApi["piCommand"]>[1]
    ) => {
      if (cmd.type !== "open" && cmd.type !== "start") return
      emit(space, {
        type: "ready",
        id: "a",
        channel: cmd.channel,
        models: [],
        history: [{ id: "a", title: "Alpha" }],
        messages: [
          { role: "user", text: "Write" },
          {
            role: "assistant",
            text: "",
            activity: {
              id: "t",
              name: "eidos_mutate",
              target: "blog.eidos",
              filePath: "blog.eidos",
              action: "insert_rows",
              status: "done",
              changeId: "r",
            },
          },
          { role: "assistant", text: "Complete" },
        ],
      })
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector(".pi-assistant .pi-turn-view")).toBeTruthy()
  )
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".pi-turn-view")!.click()
  )
  await vi.waitFor(() =>
    expect(
      host.querySelector(".space-changes .pi-turn-review")?.textContent
    ).toContain("New post")
  )
  expect(window.location.hash).toBe(hash)
  expect(enableVersioning).not.toHaveBeenCalled()
})

it.each(["E", "G"])(
  "switches Windows Files and Chats from an unhandled Ctrl+Shift+%s",
  async (key) => {
    window.history.replaceState(
      null,
      "",
      navigationHash("s", { type: "agent", sessionId: "a" })
    )
    installHost({
      getAppInfo: async () => ({
        platform: "win32",
        version: "0.44.0",
        services: { name: "staging" },
      }),
      getPreferences: async () => ({
        ...DEFAULT_RENDERER_PREFERENCES,
        keyboardShortcuts: {
          ...DEFAULT_RENDERER_PREFERENCES.keyboardShortcuts,
          "toggle-files-chats":
            key === "E"
              ? DEFAULT_RENDERER_PREFERENCES.keyboardShortcuts[
                  "toggle-files-chats"
                ]
              : "Mod+Shift+G",
        },
      }),
      listExplorerFiles: async () => ({
        entries: [],
        earlierCount: 0,
        total: 0,
        hasMore: false,
      }),
    })
    await act(async () => root!.render(<App />))
    const chat = () => host.querySelector('[data-platform="win32"] .pi-main')
    await vi.waitFor(() => expect(chat()).toBeTruthy())
    const press = async (letter: string, repeat = false) => {
      const event = new KeyboardEvent("keydown", {
        key: letter,
        code: "Key" + letter,
        ctrlKey: true,
        shiftKey: true,
        repeat,
        bubbles: true,
        cancelable: true,
      })
      await act(async () => {
        ;(chat() ?? host).dispatchEvent(event)
      })
      return event.defaultPrevented
    }
    if (key !== "E") expect(await press("E")).toBe(false)
    expect(await press(key, true)).toBe(false)
    expect(chat()).toBeTruthy()
    expect(await press(key)).toBe(true)
    expect(
      host.querySelector('[data-layout="tree"]')?.getAttribute("aria-pressed")
    ).toBe("true")
    expect(await press(key)).toBe(true)
    await vi.waitFor(() => expect(chat()).toBeTruthy())
  }
)

it("shares history and Sync across chats without opening another chat or enabling versioning", async () => {
  window.history.replaceState(
    null,
    "",
    navigationHash("s", { type: "agent", sessionId: "a" })
  )
  let emit!: Parameters<EidosLiteApi["onPiEvent"]>[0]
  const enableVersioning = vi.fn()
  let shortcut!: Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
  installHost({
    onWorkspaceShortcutCommand: (handler: typeof shortcut) => {
      shortcut = handler
      return () => {}
    },
    enableVersioning,
    listExplorerFiles: async () => ({
      entries: [],
      earlierCount: 0,
      total: 0,
      hasMore: false,
    }),
    peerSync: undefined,
    getSpaceIgnoreRules: undefined,
    cancelVersionReads: async () => {},
    onPiEvent: (fn: typeof emit) => {
      emit = fn
      return () => {}
    },
    piCommand: async (
      space: string,
      cmd: Parameters<EidosLiteApi["piCommand"]>[1]
    ) => {
      if (cmd.type !== "open" && cmd.type !== "start") return
      const id = cmd.type === "open" ? cmd.id : "a"
      emit(space, {
        type: "ready",
        id,
        channel: cmd.channel,
        models: [],
        history: [
          { id: "a", title: "Alpha" },
          { id: "b", title: "Beta" },
        ],
        messages: [{ role: "user", text: id === "a" ? "Alpha" : "Beta" }],
      })
    },
  })
  await act(async () => root!.render(<App />))
  const click = async (selector: string) => {
    await vi.waitFor(() => expect(host.querySelector(selector)).toBeTruthy())
    await act(async () =>
      host.querySelector<HTMLButtonElement>(selector)!.click()
    )
  }
  const checkActions = (expanded: boolean) => {
    const actions = host.querySelectorAll(
      ".pi-main > header > .version-header-actions > button"
    )
    expect(
      Array.from(actions, (button) => button.getAttribute("aria-label"))
    ).toEqual(
      expanded ? ["Session activity"] : ["Session activity", "Workspace tabs"]
    )
    expect(
      host.querySelectorAll('.workspace-tabs button[aria-label="Hide panel"]')
    ).toHaveLength(expanded ? 1 : 0)
  }
  await vi.waitFor(() => checkActions(false))
  await click('.space-sidebar [data-sidebar-toggle="close"]')
  await act(async () => shortcut("toggle-files-chats"))
  expect(
    host.querySelector('[data-layout="tree"]')?.getAttribute("aria-pressed")
  ).toBe("true")
  await click('[data-layout="modified"]')
  await act(async () => shortcut("toggle-files-chats"))
  await vi.waitFor(() => checkActions(false))
  expect(window.location.hash).toBe(
    navigationHash("s", { type: "agent", sessionId: "a" })
  )
  await act(async () => shortcut("toggle-files-chats"))
  expect(
    host.querySelector('[data-layout="modified"]')?.getAttribute("aria-pressed")
  ).toBe("true")
  await act(async () => shortcut("toggle-files-chats"))
  await vi.waitFor(() => checkActions(false))
  await click('.space-sidebar [data-sidebar-toggle="close"]')
  checkActions(false)
  await click('.pi-main button[aria-label="Workspace tabs"]')
  checkActions(true)
  await act(async () => shortcut("toggle-right-sidebar"))
  checkActions(false)
  await click('.pi-main [data-sidebar-toggle="open"]')
  await click('.pi-main button[aria-label="Workspace tabs"]')
  checkActions(true)
  expect(
    Array.from(host.querySelectorAll("[data-launch]"), (button) =>
      button.getAttribute("data-launch")
    )
  ).toEqual(["side-chat", "changes", "browser", "history"])
  expect(host.querySelector('[data-launch="session"]')).toBeNull()
  expect(host.querySelector('[data-launch="tasks"]')).toBeNull()
  await click('.pi-main button[aria-label="Session activity"]')
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(
        '.space-activity-menu [aria-label="Subagents"]'
      )!
      .click()
  )
  await click('.workspace-tabs [aria-label="Add tab"]')
  expect(host.querySelector('[data-launch="sync"]')).toBeNull()
  await click('[data-launch="changes"]')
  const activity = host.querySelector<HTMLButtonElement>(
    '.pi-main button[aria-label="Session activity"]'
  )!
  await act(async () => activity.click())
  const menu = document.querySelector<HTMLElement>(".space-activity-menu")!
  expect(document.activeElement).toBe(menu.querySelector("button"))
  await act(async () => {
    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
    )
  })
  expect(menu.querySelector('[aria-label="Subagents"]')).toBeTruthy()
  expect(menu.textContent).not.toContain("Sync")
  await act(async () => {
    menu.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
  })
  expect(document.activeElement).toBe(activity)
  expect(document.querySelector(".space-activity-menu")).toBeNull()
  expect(host.querySelector(".space-sync-status")).toBeNull()
  await act(async () => shortcut("toggle-sync"))
  await click(".workspace-tabs [data-sync-open-versions]")
  await vi.waitFor(() =>
    expect(
      host.querySelector(".workspace-tabs .version-panel-setup")
    ).toBeTruthy()
  )
  expect(enableVersioning).not.toHaveBeenCalled()
  expect(host.querySelectorAll(".workspace-tab")).toHaveLength(4)
  await click('.pi-session-link[title="Beta"]')
  expect(host.querySelectorAll(".workspace-tab")).toHaveLength(3)
  checkActions(true)
  expect(host.querySelector(".pi-session-title")?.textContent).toBe("Beta")
  expect(host.querySelector(".space-changes")?.getAttribute("data-view")).toBe(
    "history"
  )
  expect(host.querySelector(".version-tabs")).toBeNull()
  await click('.workspace-tab [title="Changes"]')
  expect(host.querySelector(".space-changes")?.getAttribute("data-view")).toBe(
    "changes"
  )
  await click('.workspace-tab [title="Sync settings"]')
  expect(host.querySelector(".space-changes")?.getAttribute("data-view")).toBe(
    "sync"
  )
  expect(host.querySelectorAll(".workspace-tab")).toHaveLength(3)
  await click('.workspace-tab [aria-label="Close Sync settings"]')
  await click('.workspace-tab [title="Changes"]')
  await click('.workspace-tab [aria-label="Close Changes"]')
  expect(host.querySelector(".space-changes")?.getAttribute("data-view")).toBe(
    "history"
  )
  await act(async () => shortcut("new-workspace-tab"))
  expect(document.activeElement).toBe(
    host.querySelector(".workspace-launcher input")
  )
  expect(
    host.querySelector(".workspace-tab:last-child [role=tab]")?.textContent
  ).toContain("New tab")
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, bubbles: true })
    )
  })
  expect(
    host.querySelector(".workspace-tab [aria-selected=true]")?.textContent
  ).toContain("History")
  await act(async () => shortcut("close-workspace-tab"))
  expect(host.querySelectorAll(".workspace-tab")).toHaveLength(1)
  await act(async () => shortcut("close-workspace-tab"))
  expect(host.querySelector(".workspace-tabs")).toBeNull()
  await click('.pi-session-link[title="Alpha"]')
  expect(host.querySelector('.workspace-tab [title="Subagents"]')).toBeTruthy()
})

it("keeps the workspace button independent of the Agent plugin", async () => {
  window.history.replaceState(null, "", "#/opening")
  window.localStorage.setItem("eidos.pi.surface.s", "sessions")
  const preferences = (agent: boolean) => ({
    ...DEFAULT_RENDERER_PREFERENCES,
    builtInPlugins: { agent, terminal: true },
  })
  const listeners = new Set<
    Parameters<EidosLiteApi["onPreferencesChanged"]>[0]
  >()
  const changed = (value: typeof DEFAULT_RENDERER_PREFERENCES) =>
    listeners.forEach((fn) => fn(value))
  const piCommand = vi.fn(async () => {})
  let shortcut!: Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
  installHost({
    onWorkspaceShortcutCommand: (handler: typeof shortcut) => {
      shortcut = handler
      return () => {}
    },
    listExplorerFiles: async () => ({
      entries: [],
      earlierCount: 0,
      total: 0,
      hasMore: false,
    }),
    getPreferences: async () => preferences(false),
    onPreferencesChanged: (fn: typeof changed) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    piCommand,
  })
  await act(async () => root!.render(<App />))
  const agent = '[data-titlebar-action="agent"]'
  const sessions = '[data-layout="sessions"]'
  await vi.waitFor(() =>
    expect(host.querySelector('[data-titlebar-action="terminal"]')).toBeTruthy()
  )
  expect(host.querySelector(agent)).toBeNull()
  expect(host.querySelector(sessions)).toBeNull()
  const fileActions = () =>
    Array.from(
      host.querySelectorAll(".file-titlebar-actions [data-titlebar-action]"),
      (button) => button.getAttribute("data-titlebar-action")
    )
  expect(fileActions()).toEqual(["terminal", "version", "workspace"])
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-layout="modified"]')!.click()
  )
  await act(async () => shortcut("toggle-files-chats"))
  expect(
    host.querySelector('[data-layout="tree"]')?.getAttribute("aria-pressed")
  ).toBe("true")
  await act(async () => shortcut("toggle-right-sidebar"))
  expect(host.querySelector(".workspace-tabs")).toBeTruthy()
  await act(async () => shortcut("toggle-right-sidebar"))
  expect(host.querySelector(".workspace-tabs")).toBeNull()
  expect(piCommand).not.toHaveBeenCalled()
  await act(async () =>
    changed({
      ...preferences(false),
      builtInPlugins: { agent: false, terminal: false },
    })
  )
  expect(fileActions()).toEqual(["version", "workspace"])
  await act(async () => changed(preferences(true)))
  expect(host.querySelector(agent)).toBeNull()
  expect(host.querySelector(sessions)).toBeTruthy()
  expect(
    host
      .querySelector(".explorer-layout-switch button")
      ?.getAttribute("data-layout")
  ).toBe("tree")
  expect(piCommand).toHaveBeenCalledWith("s", { type: "start", archived: [] })
  await act(async () => changed(preferences(false)))
  expect(piCommand).toHaveBeenLastCalledWith("s", { type: "dispose" })
  expect(host.querySelector(".pi-panel")).toBeNull()
  expect(host.querySelector(sessions)).toBeNull()
  expect(host.querySelector('[data-titlebar-action="terminal"]')).toBeTruthy()
})

it("opens matching chat messages inside collapsed work and navigates between hits", async () => {
  const shortcuts = new Set<
    Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
  >()
  const events = new Set<Parameters<EidosLiteApi["onPiEvent"]>[0]>()
  const history = [{ id: "a", title: "Alpha" }]
  const piCommand: EidosLiteApi["piCommand"] = async (space, cmd) => {
    const channel = cmd.channel
    for (const emit of events) {
      if (cmd.type === "history")
        emit(space, {
          type: "history",
          history,
          channel,
          query: cmd.query,
          matches: cmd.query
            ? ["first", "last"].map((entryId) => ({
                sessionId: "a",
                entryId,
                role: "assistant",
                snippet: "定位" + entryId,
              }))
            : [],
        })
      if (cmd.type === "open")
        emit(space, {
          type: "ready",
          channel,
          id: cmd.id,
          history,
          models: [],
          messages: [
            { role: "user", text: "Alpha", entryId: "p" },
            { role: "assistant", text: "定位first", entryId: "first" },
            {
              role: "assistant",
              text: "",
              activity: {
                name: "read_context",
                target: "notes.md",
                action: "",
                status: "done",
                id: "t",
              },
            },
            { role: "assistant", text: "定位last", entryId: "last" },
          ],
        })
    }
  }
  window.history.replaceState(null, "", navigationHash("s", null))
  installHost({
    piCommand,
    onPiEvent: (fn: Parameters<EidosLiteApi["onPiEvent"]>[0]) => {
      events.add(fn)
      return () => events.delete(fn)
    },
    onWorkspaceShortcutCommand: (
      fn: Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
    ) => {
      shortcuts.add(fn)
      return () => shortcuts.delete(fn)
    },
  })
  const proto = HTMLDialogElement.prototype
  const modal = proto.showModal,
    close = proto.close,
    scroll = HTMLElement.prototype.scrollIntoView
  const jump = vi.fn()
  try {
    proto.showModal = vi.fn()
    proto.close = vi.fn()
    HTMLElement.prototype.scrollIntoView = jump
    await act(async () => root!.render(<App />))
    let sessionList: Element | null = null
    for (const [index, entryId] of ["first", "last"].entries()) {
      await act(async () => {
        for (const fn of shortcuts) fn("quick-open")
      })
      await act(async () =>
        Array.from(
          host.querySelectorAll<HTMLButtonElement>(".quick-open-modes button")
        )
          .find((b) => b.textContent === "Chats")!
          .click()
      )
      const input = host.querySelector("dialog input")!
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, "定位")
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 220))
      })
      const hits = host.querySelectorAll<HTMLElement>(".quick-open-chat-match")
      expect(hits).toHaveLength(2)
      expect(hits[index].querySelector("mark")?.textContent).toBe("定位")
      await act(async () => hits[index].click())
      expect(location.hash).toBe(
        navigationHash("s", { type: "agent", sessionId: "a", entryId })
      )
      const target = host.querySelector(`[data-chat-entry="${entryId}"]`)!
      expect(target.textContent).toContain(entryId)
      expect(jump.mock.contexts).toContain(target)
      if (!index) expect(target.closest("details")?.open).toBe(true)
      sessionList ??= host.querySelector(".pi-session-host > .pi-sessions")
      expect(host.querySelectorAll(".pi-sessions")).toHaveLength(1)
      expect(host.querySelector(".pi-sessions")).toBe(sessionList)
      expect(host.querySelectorAll(".pi-main")).toHaveLength(1)
    }
    const list = host.querySelector<HTMLElement>(".pi-session-scroll")!
    const row = list.querySelector<HTMLElement>('[aria-current="page"]')!
    list.getBoundingClientRect = () => new DOMRect(0, 80, 220, 300)
    row.getBoundingClientRect = () => new DOMRect(0, 440, 220, 32)
    await act(async () => {
      host
        .querySelector(".pi-session-title")!
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))
    })
    const reveal = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.space-context-menu [role="menuitem"]'
      )
    ).find((item) => item.textContent === "Reveal in Sessions")!
    await act(async () => reveal.click())
    await vi.waitFor(() => expect(document.activeElement).toBe(row))
    expect(list.scrollTop).toBe(92)
    expect(jump.mock.contexts).not.toContain(row)
    expect(host.querySelector(".pi-sessions")).toBe(sessionList)
    expect(host.querySelector(".space-sidebar")?.scrollTop).toBe(0)
  } finally {
    proto.showModal = modal
    proto.close = close
    HTMLElement.prototype.scrollIntoView = scroll
  }
})

it("keeps chat navigation separate from the per-session workspace tabs", async () => {
  const shortcuts = new Set<
    Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
  >()
  const file = navigationHash("s", oldPath)
  window.history.replaceState(null, "", file)
  const receivers = new Set<Parameters<EidosLiteApi["onPiEvent"]>[0]>()
  const emit: Parameters<EidosLiteApi["onPiEvent"]>[0] = (space, e) =>
    receivers.forEach((fn) => fn(space, e))
  const piCommand: EidosLiteApi["piCommand"] = async (space, cmd) => {
    if (cmd.type === "history") {
      emit(space, {
        type: "history",
        history: [
          { id: "Alpha", title: "Alpha" },
          { id: "Beta", title: "Beta" },
        ],
      })
      return
    }
    if (cmd.type !== "start" && cmd.type !== "open") return
    const id = cmd.type === "start" ? "Alpha" : cmd.id
    emit(space, {
      type: "ready",
      channel: cmd.channel,
      id,
      models: [],
      history: ["Alpha", "Beta"].map((id) => ({ id, title: id })),
      messages: id
        ? [
            { role: "user", text: id },
            {
              role: "assistant",
              text: "",
              activity: {
                id: "test-call",
                name: "subagent",
                target: "Review",
                action: "",
                status: "done",
                answer: "Verified result",
                steps: [
                  {
                    id: "files",
                    name: "find",
                    target: "**/*.md",
                    action: "",
                    status: "done",
                    total: 1005,
                  },
                ],
              },
            },
          ]
        : [],
    })
  }
  installHost({
    previewTextFile: async () => initial,
    reportFileOpened: async () => {},
    onPiEvent: (fn: typeof emit) => {
      receivers.add(fn)
      return () => receivers.delete(fn)
    },
    onWorkspaceShortcutCommand: (
      fn: Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
    ) => {
      shortcuts.add(fn)
      return () => shortcuts.delete(fn)
    },
    piCommand,
  })
  await act(async () => root!.render(<App />))
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  const check = (id: string) => {
    expect(location.hash).toBe(
      navigationHash("s", { type: "agent", sessionId: id })
    )
    expect(host.querySelector(".pi-session-title")?.textContent).toBe(id)
    expect(
      host
        .querySelector(".pi-session-link[aria-current]")
        ?.getAttribute("title")
    ).toBe(id)
  }
  const go = (delta: number) =>
    act(async () => {
      const done = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true })
      )
      window.history.go(delta)
      await done
    })
  const prototype = HTMLDialogElement.prototype
  const modal = prototype.showModal
  const close = prototype.close
  try {
    prototype.showModal = vi.fn()
    prototype.close = vi.fn()
    await act(async () => {
      for (const fn of shortcuts) fn("quick-open")
    })
    expect(host.querySelector("dialog")?.textContent).toContain("Chats")
    const chats = Array.from(
      host.querySelectorAll<HTMLButtonElement>(".quick-open-modes button")
    ).find((b) => b.textContent === "Chats")!
    await act(async () => chats.click())
    const input = host.querySelector("dialog input")!
    expect(host.querySelectorAll('dialog [role="option"]')).toHaveLength(2)
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(host.querySelector("dialog")).toBeNull()
  } finally {
    prototype.showModal = modal
    prototype.close = close
  }
  check("Alpha")
  const composer = host.querySelector<HTMLTextAreaElement>(
    ".pi-composer textarea"
  )!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(composer, "Keep my draft")
    composer.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await click(".pi-new + .pi-skills-link")
  expect(location.hash).toBe("#/spaces/s/sessions/skills")
  expect(
    host.querySelector(".pi-skills-link[aria-current=page]")?.textContent
  ).toBe("Skills")
  expect(host.querySelector(".pi-skills-page .agent-skills")).not.toBeNull()
  expect(host.querySelector(".pi-session-link[aria-current]")).toBeNull()
  await go(-1)
  check("Alpha")
  expect(
    host.querySelector<HTMLTextAreaElement>(".pi-composer textarea")?.value
  ).toBe("Keep my draft")
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(composer, "")
    composer.dispatchEvent(new Event("input", { bubbles: true }))
  })
  const create = () =>
    act(async () => {
      for (const fn of shortcuts) fn("new-file")
    })
  await create()
  expect(location.hash).toBe(
    navigationHash("s", { type: "agent", sessionId: null })
  )
  expect(host.querySelector(".path-dialog")).toBeNull()
  expect(host.querySelector(".pi-user")).toBeNull()
  await go(-1)
  check("Alpha")
  await click('.pi-session-link[title="Beta"]')
  check("Beta")
  await go(-1)
  check("Alpha")
  await go(-1)
  expect(location.hash).toBe(file)
  expect(host.querySelector(".pi-session-title")).toBeNull()
  await go(1)
  check("Alpha")
  await go(1)
  check("Beta")
  await act(async () => {
    host
      .querySelector(".pi-session-title")!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))
  })
  const items = Array.from(
    document.querySelectorAll<HTMLElement>(
      '.space-context-menu [role="menuitem"]'
    )
  )
  expect(items.map((item) => item.textContent)).toContain("Copy path")
  await act(async () =>
    items.find((item) => item.textContent === "Open in side panel")!.click()
  )
  check("Beta")
  expect(
    host.querySelector(".workspace-tabs [role=tabpanel]")?.textContent
  ).toContain("Beta")
  await click('.pi-main button[aria-label="Session activity"]')
  expect(
    document.querySelector('.space-activity-menu [title="Review"]')
  ).toBeTruthy()
  expect(
    host.querySelector('.pi-main button[aria-label="Workspace tabs"]')
  ).toBeNull()
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(
        '.space-activity-menu button[aria-label="Subagents"]'
      )!
      .click()
  )
  expect(host.querySelectorAll(".workspace-tab")).toHaveLength(2)
  await click('.workspace-list button[title="Review"]')
  expect(host.querySelector(".workspace-list")?.textContent).toContain(
    "**/*.md · 1005"
  )
  expect(host.querySelector(".workspace-list")?.textContent).toContain(
    "Verified result"
  )
  await click('[aria-label="Maximize panel"]')
  expect(host.querySelector(".workbench")?.getAttribute("data-tab-max")).toBe(
    "true"
  )
  await click('.space-sidebar [data-sidebar-toggle="close"]')
  await click('.workspace-tabs [data-sidebar-toggle="open"]')
  expect(
    host.querySelector(".workbench")?.getAttribute("data-sidebar-collapsed")
  ).toBe("false")
  expect(host.querySelector(".workspace-tabs .titlebar-navigation")).toBeNull()
  await click('[aria-label="Restore panel"]')
  await click('.pi-session-link[title="Alpha"]')
  expect(host.querySelector(".workspace-tabs")).toBeNull()
  await click('.pi-session-link[title="Beta"]')
  expect(host.querySelector(".workspace-list")?.textContent).toContain(
    "Verified result"
  )
  await click('[aria-label="Hide panel"]')
  expect(host.querySelector(".workspace-tabs")).toBeNull()
  await click('.pi-main button[aria-label="Workspace tabs"]')
  expect(host.querySelectorAll(".workspace-tab")).toHaveLength(2)
  await click('[aria-label="Close Subagents"]')
  await click('[aria-label="Close Beta"]')
  expect(host.querySelector(".workspace-tabs")).toBeNull()
  await go(-1)
  await go(-1)
  await go(-1)
  await go(-1)
  expect(location.hash).toBe(file)
  await create()
  expect(host.querySelector('.path-dialog[aria-label="New File"]')).toBeTruthy()
})

it("uses one batch move request and refuses a late pre-move snapshot", async () => {
  window.history.replaceState(null, "", navigationHash("s", null))
  let changed!: (snapshot: SpaceSnapshot) => void
  const moved = {
    ...staleSpace,
    sequence: 3,
    entries: staleSpace.entries.map((entry) => ({
      ...entry,
      relativePath: `archive/${entry.relativePath}`,
    })),
  }
  let currentEntries = staleSpace.entries
  const movePaths = vi.fn(async () => {
    currentEntries = moved.entries
    return {
      snapshot: moved,
      moves: staleSpace.entries.map((entry) => ({
        source: entry.relativePath,
        relativePath: `archive/${entry.relativePath}`,
      })),
      invalidatedSessionIds: [],
      unattemptedPaths: [],
    }
  })
  installHost({
    getSpace: async () => ({ ...staleSpace, sequence: 1 }),
    movePaths,
    filterSpaceFiles: async () => currentEntries,
    onSpaceChanged: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() => expect(treeSurface).toHaveBeenCalled())
  await act(async () =>
    treeSurface.mock.lastCall![0].onMove([oldPath, "other.md"], "archive")
  )
  expect(movePaths).toHaveBeenCalledExactlyOnceWith(
    [oldPath, "other.md"],
    "archive",
    undefined
  )
  expect(treeSurface.mock.lastCall![0].entries).toEqual(moved.entries)
  await act(async () => changed({ ...staleSpace, sequence: 2 }))
  expect(treeSurface.mock.lastCall![0].entries).toEqual(moved.entries)
})

it("opens references opposite the live chat and promotes it without reopening the worker", async () => {
  type Listener = Parameters<EidosLiteApi["onPiEvent"]>[0]
  const listeners = new Set<Listener>()
  let shortcut!: Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
  const commands: Parameters<EidosLiteApi["piCommand"]>[1][] = []
  installHost({
    reportFileOpened: async () => {},
    previewTextFile: async (relativePath: string) => ({
      ...initial,
      relativePath,
    }),
    onWorkspaceShortcutCommand: (fn: typeof shortcut) => {
      shortcut = fn
      return () => {}
    },
    onPiEvent: (fn: Listener) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    piCommand: async (_: string, cmd: (typeof commands)[number]) => {
      commands.push(cmd)
      if (cmd.type !== "open" && cmd.type !== "start") return
      listeners.forEach((fn) =>
        fn("s", {
          type: "ready",
          channel: cmd.channel,
          id: "live",
          model: "test",
          models: ["test"],
          history: [],
          messages: [
            { role: "user", text: "Find notes" },
            { role: "assistant", text: "[Other](other.md) [Old](old.md)" },
          ],
        })
      )
    },
  })
  await act(async () => root!.render(<App />))
  await act(async () => {
    shortcut("toggle-side-chat")
    await import("./agent/agent-panel")
  })
  const link = (selector: string, path: string) =>
    host.querySelector<HTMLButtonElement>(
      selector + ' [data-space-file="' + path + '"]'
    )
  expect(link(".pi-side-host", "other.md")).toBeTruthy()
  await act(async () => link(".pi-side-host", "other.md")!.click())
  expect(location.hash).toBe(navigationHash("s", "other.md"))
  const input = host.querySelector<HTMLTextAreaElement>(
    ".pi-side-host textarea"
  )!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(input, "Keep my draft")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  const stream = (text: string) =>
    act(async () => {
      listeners.forEach((fn) => fn("s", { type: "delta", channel: 1, text }))
      await new Promise(requestAnimationFrame)
    })
  await stream("Before switching")
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        '.workspace-file-actions [aria-label="Open in Sessions"]'
      )!
      .click()
  )
  const route = navigationHash("s", { type: "agent", sessionId: "live" })
  expect(location.hash).toBe(route)
  expect(
    host.querySelector<HTMLTextAreaElement>(".pi-main textarea")?.value
  ).toBe("Keep my draft")
  expect(host.querySelector(".workspace-tab")?.textContent).toContain(
    "other.md"
  )
  await stream(" and after")
  expect(host.querySelector(".pi-main")?.textContent).toContain(
    "Before switching and after"
  )
  await act(async () => link(".pi-main", "old.md")!.click())
  expect(location.hash).toBe(route)
  expect(host.querySelector(".workspace-tabs")?.textContent).toContain("old.md")
  expect(
    commands.filter((cmd) => cmd.type === "open" || cmd.type === "start")
  ).toHaveLength(1)
  expect(commands.some((cmd) => cmd.type === "dispose")).toBe(false)
})

it("keeps the main task running while a side chat sends a separate question", async () => {
  const route = navigationHash("s", { type: "agent", sessionId: "parent" })
  window.history.replaceState(null, "", route)
  type Listener = Parameters<EidosLiteApi["onPiEvent"]>[0]
  const listeners = new Set<Listener>()
  const emit = (event: Parameters<Listener>[1]) =>
    listeners.forEach((fn) => fn("s", event))
  const commands: Parameters<EidosLiteApi["piCommand"]>[1][] = []
  type Shortcut = Parameters<EidosLiteApi["onWorkspaceShortcutCommand"]>[0]
  const shortcuts = new Set<Shortcut>()
  installHost({
    onWorkspaceShortcutCommand: (fn: Shortcut) => {
      shortcuts.add(fn)
      return () => shortcuts.delete(fn)
    },
    onPiEvent: (fn: Listener) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    piCommand: async (_: string, cmd: (typeof commands)[number]) => {
      commands.push(cmd)
      if (cmd.type !== "open" && cmd.type !== "start") return
      emit({
        type: "ready",
        channel: cmd.channel,
        id: cmd.channel ? "child" : "parent",
        model: "test",
        models: ["test"],
        history: [{ id: "parent", title: "Parent" }],
        messages: cmd.channel ? [] : [{ role: "user", text: "Parent" }],
      })
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector(".pi-main textarea")).toBeTruthy()
  )
  await act(async () => emit({ type: "delta", text: "working" }))
  const toggle = () =>
    act(async () => shortcuts.forEach((fn) => fn("toggle-side-chat")))
  await toggle()

  const field = () =>
    host.querySelector<HTMLTextAreaElement>(".pi-side-host textarea")!
  expect(
    host.querySelector(".pi-side-host .pi-references")?.textContent
  ).toContain("@Parent")
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(field(), "BTW")
    field().dispatchEvent(new Event("input", { bubbles: true }))
  })
  await toggle()
  expect(field()).toBeNull()
  await toggle()
  expect(field().value).toBe("BTW")
  await act(async () => {
    field().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    )
  })
  expect(commands.filter((c) => c.type === "send")).toEqual([
    expect.objectContaining({
      channel: 1,
      sessionId: "child",
      parentSessionId: "parent",
      text: expect.stringContaining("session:parent"),
    }),
  ])
  await act(async () => {
    emit({ type: "delta", channel: 1, text: "side reply" })
    emit({ type: "delta", text: " still running" })
    await new Promise(requestAnimationFrame)
  })
  expect(host.querySelector(".pi-main")?.textContent).toContain("still running")
  expect(host.querySelector(".pi-main")?.textContent).not.toContain(
    "side reply"
  )
  expect(host.querySelector(".pi-side-host")?.textContent).toContain(
    "side reply"
  )
  await toggle()
  await act(async () =>
    emit({
      type: "assignment",
      channel: 1,
      assignment: {
        token: "transfer",
        from: "child",
        target: "parent",
        message: "Please review the URL field",
      },
    })
  )
  expect(host.querySelector(".pi-main .pi-delivery-preview")?.textContent).toBe(
    "Please review the URL field"
  )
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(".pi-main .pi-delivery-source button")!
      .click()
  )
  expect(field()).toBeTruthy()
  expect(location.hash).toBe(route)
  expect(commands.some((c) => c.type === "accept")).toBe(false)
  await act(async () =>
    emit({
      type: "ready",
      id: "parent",
      history: [{ id: "child", title: "URL review" }],
      model: "test",
      models: ["test"],
      messages: [
        { role: "user", text: "Parent" },
        { role: "assistant", text: "Done" },
      ],
    })
  )
  expect(commands.filter((c) => c.type === "accept")).toEqual([
    { type: "accept", token: "transfer" },
  ])
  expect(
    host.querySelector(".pi-main .pi-delivery-source")?.textContent
  ).toContain("Sent by Eidos fromURL review")
  expect(host.querySelector(".pi-main .pi-delivery-preview")?.textContent).toBe(
    "Please review the URL field"
  )
  expect(commands.some((c) => c.type === "dispose")).toBe(false)
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        '.workspace-tab [aria-label="Close Side chat"]'
      )!
      .click()
  )
  expect(field()).toBeNull()
  expect(commands.some((c) => c.type === "dispose")).toBe(false)
  await toggle()
  expect(host.querySelector(".pi-side-host")?.textContent).not.toContain(
    "side reply"
  )
  expect(commands.filter((c) => c.type === "open")).toHaveLength(3)
})

it("adds a folder to a chat draft from the explorer without running the agent", async () => {
  const originalRoute = location.hash
  let emit!: Parameters<EidosLiteApi["onPiEvent"]>[0]
  const commands: Parameters<EidosLiteApi["piCommand"]>[1][] = []
  installHost({
    onPiEvent: (listener: typeof emit) => {
      emit = listener
      return () => {}
    },
    piCommand: async (space: string, cmd: (typeof commands)[number]) => {
      commands.push(cmd)
      if (cmd.type === "start" || cmd.type === "open")
        emit(space, {
          type: "ready",
          channel: cmd.channel,
          id: "session",
          models: ["test"],
          model: "test",
          messages: [],
          history: [],
        })
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector("[data-test-folder-menu]")).toBeTruthy()
  )
  await act(async () =>
    host.querySelector<HTMLButtonElement>("[data-test-folder-menu]")!.click()
  )
  await act(async () =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>(".space-context-menu button")
    )
      .find((b) => b.textContent?.trim() === "Add to chat")!
      .click()
  )
  await vi.waitFor(() =>
    expect(
      host.querySelector(".pi-side-host .pi-composer .pi-references")
        ?.textContent
    ).toContain("business")
  )
  expect(commands.some((c) => c.type === "send")).toBe(false)
  expect(host.querySelector(".pi-main")).toBeNull()
  expect(location.hash).toBe(originalRoute)
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        '.pi-references button[aria-label="Remove business"]'
      )!
      .click()
  )
  expect(host.querySelector(".pi-references")).toBeNull()
})

function installHost(overrides: Record<string, unknown>) {
  const methods: Record<string, unknown> = {
    piCommand: async () => {},
    piActivity: () => {},
    piSessionReady: vi.fn(),
    getPreferences: async () => DEFAULT_RENDERER_PREFERENCES,
    getAppInfo: async () => ({
      platform: "darwin",
      version: "0.22.1",
      services: { name: "staging" },
    }),
    setNavigationCapabilities: vi.fn(async () => undefined),
    setFormatterContext: vi.fn(async () => undefined),
    setPluginShortcuts: vi.fn(async () => []),
    getSpace: async () => staleSpace,
    filterSpaceFiles: vi.fn<EidosLiteApi["filterSpaceFiles"]>(
      async () => staleSpace.entries
    ),
    listPlugins: async () => ({ plugins: [], space: { id: "s" } }),
    listRecentSpaces: async () => [],
    listPublicationBindings: async () => [],
    getAccountStatus: async () => ({ signedIn: false }),
    getUpdateStatus: async () => ({ state: "idle" }),
    getSyncQueueStatus: async () => null,
    setSyncDraftState: vi.fn(),
    getSyncMergeStatus: async () => ({ ok: true, value: { state: "none" } }),
    takeLaunchEidosFile: async () => null,
    getPluginInstallIntent: async () => null,
    selectFileProperties: async () => {},
    openPluginEditor: async () => ({ instance: null }),
    piSkills: async () => [],
    piExtensions: async () => ({ items: [] }),
    ...overrides,
  }
  window.eidosLite = new Proxy(methods, {
    get(target, name: string) {
      if (name in target) return target[name]
      if (name.startsWith("on")) return () => () => {}
      throw new Error(`Unexpected host call: ${name}`)
    },
  }) as unknown as EidosLiteApi
}

function fileTitleDrag(target: Element, data = new Map<string, string>()) {
  const dataTransfer = {
    effectAllowed: "none",
    get types() {
      return [...data.keys()]
    },
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
  } as unknown as DataTransfer
  const event = new Event("dragstart", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer })
  target.dispatchEvent(event)
  return { event, dataTransfer }
}

it("opens the surviving table when cold or cached history targets a deleted table", async () => {
  const path = "assets.eidos"
  const entry = {
    kind: "eidos" as const,
    name: path,
    relativePath: path,
    size: 100,
    modifiedAtMs: 1,
  }
  const snapshot = {
    path,
    metadata: { fileId: "assets", title: "Assets", revision: 3 },
    tables: [
      {
        table: { id: "survivor", name: "Second", settings: {} },
        fields: [],
        views: [],
        rowCount: 1,
      },
    ],
  } as unknown as EidosFileSnapshot
  const open = vi.fn(async () => ({
    sessionId: "assets",
    relativePath: path,
    readOnly: false,
    snapshot,
  }))
  const inspect = vi.fn(async () => null)
  installHost({
    getSpace: async () => ({
      ...staleSpace,
      entries: [entry],
      eidosFileCount: 1,
    }),
    openEidosFile: open,
    reportFileOpened: async () => {},
    callRuntime: async () => snapshot,
    inspectEidosFileIssue: inspect,
  })
  const stale = {
    type: "record" as const,
    path,
    tableId: "deleted",
    viewId: "deleted-view",
    rowId: "deleted-row",
  }
  window.history.replaceState(null, "", navigationHash("s", stale))
  await act(async () => root!.render(<App />))
  const check = async () => {
    await vi.waitFor(() => {
      expect(workbenchSurface.mock.lastCall?.[0].activeTableId).toBe("survivor")
      expect(window.location.hash).toBe(navigationHash("s", path))
    })
    expect(inspect).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledOnce()
  }
  await check()
  await act(async () => navigateCurrentWindow(stale))
  await check()
})

it.each([
  ".hidden 中文's note.md",
  "data.eidos",
  '中文 "movie\'s" clip.mov',
  "plain.txt",
])(
  "drags only the active %s title into Terminal with Explorer collapsed",
  async (path) => {
    const spaceId = "space-标题"
    const entry: SpaceTreeEntry = {
      name: path,
      relativePath: path,
      kind: path.endsWith(".eidos") ? "eidos" : "file",
      size: 5,
      modifiedAtMs: 1,
    }
    const snapshot = {
      path,
      metadata: { fileId: "title-drag", title: "Title", revision: 1 },
      tables: [
        {
          table: { id: "t", name: "t", settings: {} },
          fields: [],
          views: [],
          rowCount: 0,
        },
      ],
    } as unknown as EidosFileSnapshot
    const writeTerminalPath = vi.fn(async () => undefined)
    const writeTerminal = vi.fn()
    installHost({
      getPreferences: async () => ({
        ...DEFAULT_RENDERER_PREFERENCES,
        builtInPlugins: { terminal: true, agent: true },
      }),
      getSpace: async () => ({ ...staleSpace, id: spaceId, entries: [entry] }),
      previewTextFile: async () =>
        path.endsWith(".mov")
          ? {
              type: "media",
              relativePath: path,
              mediaKind: "video",
              mimeType: "video/quicktime",
              previewUrl: "eidos-test://movie.mov",
              size: 5,
              modifiedAtMs: 1,
            }
          : { ...initial, relativePath: path },
      openEidosFile: async () => ({
        sessionId: "title-drag",
        relativePath: path,
        readOnly: false,
        snapshot,
      }),
      callRuntime: async () => snapshot,
      startTerminal: async () => ({ id: "terminal-title-drag", shell: "zsh" }),
      closeTerminal: async () => undefined,
      writeTerminalPath,
      writeTerminal,
    })
    window.localStorage.setItem("eidos-lite:space-sidebar-collapsed", "true")
    window.history.replaceState(null, "", navigationHash(spaceId, path))
    await act(async () => root!.render(<App />))
    await vi.waitFor(() =>
      expect(
        host.querySelector<HTMLButtonElement>(".file-titlebar-document")
          ?.draggable
      ).toBe(true)
    )
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Toggle terminal"]'
        )!
        .click()
    )
    await vi.waitFor(() =>
      expect(host.querySelector(".terminal-panel-status")?.textContent).toBe(
        "zsh"
      )
    )
    const title = host.querySelector<HTMLButtonElement>(
      ".file-titlebar-document"
    )!
    const { event, dataTransfer } = fileTitleDrag(title)
    expect(event.defaultPrevented).toBe(false)
    expect(dataTransfer.effectAllowed).toBe("copyMove")
    expect(spacePathDragData(dataTransfer)).toBe(path)
    expect(spacePathDragPaths(dataTransfer)).toEqual([path])
    expect(dataTransfer.getData(EIDOS_LITE_SPACE_ID_DRAG_TYPE)).toBe(spaceId)
    expect(dataTransfer.types).toHaveLength(3)
    const drop = new Event("drop", { bubbles: true, cancelable: true })
    Object.defineProperty(drop, "dataTransfer", { value: dataTransfer })
    host.querySelector(".terminal-viewport")!.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(writeTerminalPath).toHaveBeenCalledExactlyOnceWith(
      "terminal-title-drag",
      path
    )
    expect(writeTerminal).not.toHaveBeenCalled()
    await act(async () => {
      title.dispatchEvent(new Event("dragend", { bubbles: true }))
      title.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))
    })
    expect(
      host.querySelector(".workbench")?.getAttribute("data-sidebar-collapsed")
    ).toBe("true")
    if (path.endsWith(".mov")) {
      expect(
        title.querySelector(".media-file-metadata")?.textContent
      ).toContain("Video")
      expect(host.querySelector("video")?.controls).toBe(true)
    }
  }
)

it("preserves title hover/Alt, context menu, click and keyboard Reveal after a drag", async () => {
  installHost({
    previewTextFile: async () => initial,
    pluginEditors: async () => [],
  })
  window.localStorage.setItem("eidos-lite:space-sidebar-collapsed", "true")
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector(".file-titlebar-document")).not.toBeNull()
  )
  const title = host.querySelector<HTMLButtonElement>(
    ".file-titlebar-document"
  )!
  await act(async () => surface.mock.lastCall![0].onChange("# Edited"))
  expect(host.querySelector(".file-titlebar-dirty")).not.toBeNull()
  await act(async () => {
    title.dispatchEvent(
      new MouseEvent("mouseover", { bubbles: true, altKey: true })
    )
  })
  expect(title.querySelector(".file-titlebar-path")?.textContent).toBe(oldPath)
  await act(async () =>
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }))
  )
  expect(title.querySelector(".file-titlebar-path")).toBeNull()
  await act(async () => {
    title.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Alt", altKey: true, bubbles: true })
    )
    title.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }))
  })
  expect(title.querySelector(".file-titlebar-path")).toBeNull()
  const context = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 10,
    clientY: 20,
  })
  await act(async () => title.dispatchEvent(context))
  expect(context.defaultPrevented).toBe(true)
  expect(host.querySelector(".space-context-menu")).not.toBeNull()
  expect(
    host.querySelector(".workbench")?.getAttribute("data-sidebar-collapsed")
  ).toBe("true")
  fileTitleDrag(title)
  // Native keyboard activation has detail 0 and remains available after drag.
  await act(async () => title.click())
  expect(
    host.querySelector(".workbench")?.getAttribute("data-sidebar-collapsed")
  ).toBe("false")
  expect(host.querySelector(".file-titlebar-dirty")).not.toBeNull()
  expect(surface.mock.lastCall![0].content).toBe("# Edited")
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[data-sidebar-toggle="close"]')!
      .click()
  )
  fileTitleDrag(title)
  await act(async () => {
    title.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    title.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))
  })
  expect(
    host.querySelector(".workbench")?.getAttribute("data-sidebar-collapsed")
  ).toBe("false")
})

it("uses the newly ready document, never the Explorer context selection or pending title", async () => {
  let complete!: (preview: TextFilePreviewResult) => void
  installHost({
    previewTextFile: (path: string) =>
      path === oldPath
        ? Promise.resolve(initial)
        : new Promise<TextFilePreviewResult>((resolve) => {
            complete = resolve
          }),
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector(".file-titlebar-document")).not.toBeNull()
  )
  await act(async () =>
    host.querySelector<HTMLButtonElement>("[data-test-folder-menu]")!.click()
  )
  expect(
    spacePathDragPaths(
      fileTitleDrag(host.querySelector(".file-titlebar-document")!).dataTransfer
    )
  ).toEqual([oldPath])
  const previousTitle = host.querySelector(".file-titlebar-document")!
  await act(async () => navigateCurrentWindow("other.md"))
  await vi.waitFor(() => expect(complete).toBeTypeOf("function"))
  expect(host.querySelector(".file-titlebar-document")).toBeNull()
  expect(host.querySelector(".file-titlebar")?.textContent).toContain(
    "other.md"
  )
  expect(spacePathDragPaths(fileTitleDrag(previousTitle).dataTransfer)).toEqual(
    []
  )
  await act(async () =>
    complete({ ...initial, relativePath: "other.md", content: "# Other" })
  )
  const title = host.querySelector(".file-titlebar-document")!
  expect(spacePathDragPaths(fileTitleDrag(title).dataTransfer)).toEqual([
    "other.md",
  ])
  await act(async () => navigateCurrentWindow(oldPath))
  await vi.waitFor(() =>
    expect(
      host.querySelector(".file-titlebar-document")?.textContent
    ).toContain("old.md")
  )
  expect(
    spacePathDragPaths(
      fileTitleDrag(host.querySelector(".file-titlebar-document")!).dataTransfer
    )
  ).toEqual([oldPath])
  const previousCompletion = complete
  await act(async () => navigateCurrentWindow("other.md"))
  await vi.waitFor(() => expect(complete).not.toBe(previousCompletion))
  await act(async () => navigateCurrentWindow(oldPath))
  expect(host.querySelector(".file-titlebar-document")).toBeNull()
  await act(async () =>
    complete({ ...initial, relativePath: "other.md", content: "# Other" })
  )
  await vi.waitFor(() =>
    expect(
      host.querySelector(".file-titlebar-document")?.textContent
    ).toContain("old.md")
  )
  expect(
    spacePathDragPaths(
      fileTitleDrag(host.querySelector(".file-titlebar-document")!).dataTransfer
    )
  ).toEqual([oldPath])
})

it("cancels a title drag when the current Space snapshot no longer has its file or blocks interaction", async () => {
  let changed!: (space: SpaceSnapshot) => void
  installHost({
    previewTextFile: async () => initial,
    onSpaceChanged: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(
      host.querySelector<HTMLButtonElement>(".file-titlebar-document")
        ?.draggable
    ).toBe(true)
  )
  for (const snapshot of [
    { ...staleSpace, entries: [] },
    {
      ...staleSpace,
      operation: { phase: "materializing", recoverable: false },
    },
  ] satisfies SpaceSnapshot[]) {
    await act(async () => changed(snapshot))
    const title = host.querySelector<HTMLButtonElement>(
      ".file-titlebar-document"
    )!
    expect(title.draggable).toBe(false)
    const { event, dataTransfer } = fileTitleDrag(title)
    expect(event.defaultPrevented).toBe(true)
    expect(spacePathDragPaths(dataTransfer)).toEqual([])
  }
})

it("keeps Space and plugin-list titles free of file drag payloads", async () => {
  installHost({
    previewTextFile: async () => initial,
    getPluginInstallTasks: async () => ({}),
    getPluginPackagePreviews: async () => [],
    pluginMarketplace: async () => ({
      plugins: [],
      cached: true,
      fetchedAt: "2026-11-16T05:00:00.000Z",
    }),
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector(".file-titlebar-document")).not.toBeNull()
  )
  for (const location of [null, { type: "plugins" as const }]) {
    await act(async () => navigateCurrentWindow(location))
    expect(host.querySelector(".file-titlebar-document")).toBeNull()
    expect(host.querySelector('.file-titlebar [draggable="true"]')).toBeNull()
    expect(
      spacePathDragPaths(
        fileTitleDrag(host.querySelector(".file-titlebar strong")!).dataTransfer
      )
    ).toEqual([])
  }
})

it.each([
  {
    name: "calendar period",
    query: {
      filter: {
        op: "and",
        args: [
          { op: "calendar-period", fieldId: "when", unit: "day", offset: 0 },
        ],
      },
    },
    supported: true,
  },
  {
    name: "calendar window",
    query: {
      filter: {
        op: "calendar-window",
        fieldId: "when",
        direction: "next",
        unit: "day",
        count: 2,
      },
    },
    supported: true,
  },
  {
    name: "unknown future query",
    query: { filter: { op: "future-date-query", fieldId: "when", version: 3 } },
    supported: false,
  },
])(
  "keeps consumer-projected snapshots when reopening a cached $name file",
  async ({ query, supported }) => {
    const entry: SpaceTreeEntry = {
      kind: "eidos",
      name: "dates.eidos",
      relativePath: "dates.eidos",
      size: 1000,
      modifiedAtMs: 1,
    }
    const document = JSON.stringify(query)
    const negotiated = {
      path: entry.relativePath,
      metadata: { fileId: "dates", title: "Dates", revision: 13 },
      queryCapabilities: {
        calendarQueryVersion: 2,
        calendarWindowVersion: 1,
        calendarPeriodTimeZoneData: ["2026f"],
      },
      tables: [
        {
          table: { id: "dates", name: "Dates", settings: {} },
          fields: [],
          views: [
            {
              id: "grid",
              name: "Grid",
              type: "grid",
              query: document,
              queryStatus: supported ? "supported" : "unsupported",
              filter: null,
              sorts: [],
            },
          ],
          rowCount: 5,
        },
      ],
    } as unknown as EidosFileSnapshot
    const opening = structuredClone(negotiated)
    delete opening.queryCapabilities!.calendarWindowVersion
    opening.tables[0]!.views[0]!.queryStatus = "unsupported"
    const open = vi.fn(async () => ({
      sessionId: "dates",
      relativePath: entry.relativePath,
      readOnly: false,
      snapshot: structuredClone(opening),
    }))
    const callRuntime = vi.fn(async (_session, method, _args, consumer) => {
      expect(method).toBe("getSnapshot")
      expect(consumer).toEqual({
        calendarQueryVersion: 2,
        calendarWindowVersion: 1,
      })
      return structuredClone(negotiated)
    })
    installHost({
      getSpace: async () => ({
        ...staleSpace,
        entries: [...staleSpace.entries, entry],
        eidosFileCount: 1,
      }),
      openEidosFile: open,
      callRuntime,
      previewTextFile: async () => initial,
      inspectEidosFileIssue: async () => null,
    })
    window.history.replaceState(
      null,
      "",
      navigationHash("s", entry.relativePath)
    )
    await act(async () => root!.render(<App />))
    const latest = () => workbenchSurface.mock.lastCall![0].snapshot
    const expectedStatus = supported ? "supported" : "unsupported"
    await vi.waitFor(() =>
      expect(latest().tables[0]!.views[0]!.queryStatus).toBe(expectedStatus)
    )
    expect(callRuntime).toHaveBeenCalledOnce()
    await act(async () => treeSurface.mock.lastCall![0].onOpen(entry))
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
    await vi.waitFor(() =>
      expect(latest().queryCapabilities?.calendarWindowVersion).toBe(1)
    )
    expect(latest().tables[0]!.views[0]!.queryStatus).toBe(expectedStatus)
    expect(latest().tables[0]!.views[0]!.query).toBe(document)
    await act(async () =>
      treeSurface.mock.lastCall![0].onOpen(staleSpace.entries[0]!)
    )
    await vi.waitFor(() =>
      expect(host.querySelector("[data-test-markdown]")).not.toBeNull()
    )
    await act(async () => treeSurface.mock.lastCall![0].onOpen(entry))
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(3))
    await vi.waitFor(() =>
      expect(latest().queryCapabilities?.calendarWindowVersion).toBe(1)
    )
    expect(latest().tables[0]!.views[0]!.queryStatus).toBe(expectedStatus)
    expect(latest().tables[0]!.views[0]!.query).toBe(document)
    expect(callRuntime).toHaveBeenCalledTimes(3)
    await act(async () => navigateCurrentWindow(oldPath))
    await vi.waitFor(() =>
      expect(host.querySelector("[data-test-markdown]")).not.toBeNull()
    )
    await act(async () => navigateCurrentWindow(entry.relativePath))
    await vi.waitFor(() =>
      expect(
        host.querySelector('[data-test-file-path="dates.eidos"]')
      ).not.toBeNull()
    )
    expect(latest().queryCapabilities?.calendarWindowVersion).toBe(1)
    expect(latest().tables[0]!.views[0]!.queryStatus).toBe(expectedStatus)
    expect(latest().tables[0]!.views[0]!.query).toBe(document)
    expect(open).toHaveBeenCalledTimes(3)
    expect(callRuntime).toHaveBeenCalledTimes(3)
  }
)

it("retains the main plugin iframe for route-free navigation and reopens explicit routes or different pages", async () => {
  const pageKey = "test.agent/chat"
  window.history.replaceState(
    null,
    "",
    navigationHash("s", { type: "plugin-page", key: pageKey })
  )
  let nextTicket = 0
  const openPage = vi.fn(async (key: string) => ({
    instance: {
      ticket: "page-" + ++nextTicket,
      url: "eidos-plugin://chat/index.html",
      editor: { key, label: "Conversation", pluginName: "Pite" },
    },
  }))
  const close = vi.fn(async () => {})
  installHost({
    previewTextFile: async () => initial,
    openPluginPage: openPage,
    closePluginEditor: close,
    pluginRequest: async (
      _ticket: string,
      request: { id: string; params: { viewId: string; route?: string } }
    ) => ({
      response: {
        protocol: "eidos-plugin",
        apiVersion: 1,
        id: request.id,
        result: null,
      },
      navigation: {
        key: "test.agent/" + request.params.viewId,
        route: request.params.route ?? "",
        ...(request.params.route === undefined ? { reuse: true } : {}),
      },
    }),
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector(".plugin-page iframe")).not.toBeNull()
  )
  const first = host.querySelector<HTMLIFrameElement>(".plugin-page iframe")!
  const navigate = async (viewId: string, route?: string) => {
    const frame = host.querySelector<HTMLIFrameElement>(".plugin-page iframe")!
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: crypto.randomUUID(),
            method: "ui.navigate",
            params: { viewId, ...(route === undefined ? {} : { route }) },
          },
        })
      )
    })
  }
  await navigate("chat")
  await navigate("chat")
  expect(host.querySelector(".plugin-page iframe")).toBe(first)
  expect(openPage).toHaveBeenCalledTimes(1)
  expect(close).not.toHaveBeenCalled()

  await navigate("chat", "")
  await vi.waitFor(() => expect(openPage).toHaveBeenCalledTimes(2))
  const explicitEmpty = host.querySelector(".plugin-page iframe")
  expect(explicitEmpty).not.toBe(first)
  expect(close).toHaveBeenCalled()

  await navigate("chat", "session-2")
  await vi.waitFor(() => expect(openPage).toHaveBeenCalledTimes(3))
  const explicitSession = host.querySelector(".plugin-page iframe")
  expect(explicitSession).not.toBe(explicitEmpty)

  await navigate("other")
  await vi.waitFor(() => expect(openPage).toHaveBeenCalledTimes(4))
  expect(openPage).toHaveBeenLastCalledWith(
    "test.agent/other",
    undefined,
    undefined
  )
  expect(host.querySelector(".plugin-page iframe")).not.toBe(explicitSession)
})

it("preserves date/plugin switching while tree filtering and modal search own separate queries", async () => {
  let selected: string | null = null
  const shortcuts = new Set<(command: EidosLiteShortcutCommand) => void>()
  const folder: SpaceTreeEntry = {
    name: "business",
    relativePath: "business",
    kind: "directory",
    size: 0,
    modifiedAtMs: 1,
    childrenLoaded: true,
    children: [],
  }
  const space = { ...staleSpace, entries: [...staleSpace.entries, folder] }
  const paths = vi.fn(async () => [{ ...folder, score: 1 }])
  const searchText = vi.fn(async (requestId: string) => ({
    requestId,
    done: true,
    stopped: null,
    hits: [],
    scanned: 0,
    skipped: 0,
    errors: 0,
  }))
  const preview = vi.fn(async () => initial)
  const showModal = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    "showModal"
  )
  const closeDialog = Object.getOwnPropertyDescriptor(
    HTMLDialogElement.prototype,
    "close"
  )
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false
      },
    },
  })
  const listFiles = vi.fn(async () => ({
    entries: [],
    earlierCount: 0,
    total: 0,
    hasMore: false,
  }))
  const chooseExplorer = vi.fn(async (key: string | null) => {
    selected = key
  })
  const openExplorer = vi.fn(async () => ({
    instance: null,
    warning: "Preview unavailable",
  }))
  installHost({
    getSpace: async () => space,
    previewTextFile: preview,
    reportFileOpened: async () => undefined,
    listExplorerFiles: listFiles,
    filterSpaceFiles: async () => space.entries,
    searchSpacePaths: paths,
    searchSpaceText: searchText,
    onTextSearchProgress: () => () => {},
    cancelTextSearch: async () => {},
    onWorkspaceShortcutCommand: (
      listener: (command: EidosLiteShortcutCommand) => void
    ) => {
      shortcuts.add(listener)
      return () => shortcuts.delete(listener)
    },
    listPlugins: async () => ({
      plugins: [
        {
          enabled: true,
          hash: "tags-v1",
          manifest: {
            apiVersion: 1,
            id: "demo.tags",
            name: "Tags Explorer",
            version: "0.1.0",
            views: [
              { id: "tags", title: "Tags", kind: "page", entry: "./main.ts" },
            ],
            placements: [{ location: "sidebar/explorer", view: "tags" }],
          },
        },
      ],
      space: { explorer: selected },
    }),
    setPluginExplorer: chooseExplorer,
    openPluginExplorer: openExplorer,
  })
  try {
    await act(async () => root!.render(<App />))
    await vi.waitFor(() =>
      expect(host.querySelector('[aria-label="Tags"]')).not.toBeNull()
    )
    const click = async (label: string) => {
      const button = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`
      )
      expect(button).not.toBeNull()
      await act(async () => button!.click())
    }
    await click("Recent files")
    await vi.waitFor(() => expect(listFiles).toHaveBeenCalledTimes(1))
    expect(
      host
        .querySelector('[data-layout="modified"]')
        ?.getAttribute("aria-pressed")
    ).toBe("true")
    await click("Tags")
    await vi.waitFor(() =>
      expect(openExplorer).toHaveBeenCalledWith("demo.tags/tags", {
        activePath: oldPath,
        rootDirectory: null,
        sort: { by: "name", direction: "ascending" },
      })
    )
    expect(chooseExplorer).toHaveBeenCalledWith("demo.tags/tags")
    expect(host.textContent).toContain(
      "Plugin explorer unavailable. Showing built-in explorer."
    )
    await click("Folders")
    await vi.waitFor(() =>
      expect(chooseExplorer).toHaveBeenLastCalledWith(null)
    )
    expect(host.querySelector(".workspace-search-actions")).toBeNull()
    await click("Filter tree by name")
    const filter = host.querySelector<HTMLInputElement>(
      'input[aria-label="Filter tree by name"]'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(filter, "old")
      filter.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelector('[data-test-name-query="old"]')).not.toBeNull()
    expect(host.querySelector('[data-test-tree-visible="true"]')).not.toBeNull()
    expect(
      host.querySelector('[data-layout="tree"]')?.getAttribute("aria-pressed")
    ).toBe("true")
    expect(listFiles).toHaveBeenCalledTimes(1)
    const editor = host.querySelector("[data-test-markdown]")
    const reads = preview.mock.calls.length
    const invoke = async (command: EidosLiteShortcutCommand) => {
      await act(async () => {
        for (const listener of [...shortcuts]) listener(command)
      })
    }
    expect(searchText).not.toHaveBeenCalled()
    expect(paths).not.toHaveBeenCalled()
    await click("Search file contents")
    const searchInput = host.querySelector<HTMLInputElement>("dialog input")!
    expect(searchInput.value).toBe("old")
    expect(document.activeElement).toBe(searchInput)
    await vi.waitFor(() =>
      expect(searchText).toHaveBeenCalledWith(expect.any(String), "old", {})
    )
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(searchInput, "changed")
      searchInput.dispatchEvent(new Event("input", { bubbles: true }))
      searchInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    expect(host.querySelector("dialog")).toBeNull()
    expect(filter.value).toBe("old")
    await click("Find by name or path")
    expect(host.querySelector<HTMLInputElement>("dialog input")?.value).toBe(
      "old"
    )
    await vi.waitFor(() => expect(paths).toHaveBeenCalledWith("old", 50, true))
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('dialog [aria-label="Close search"]')!
        .click()
    )
    filter.focus()
    await invoke("search-space-text")
    const dialog = host.querySelector("dialog")!
    expect(dialog.querySelector("input")?.value).toBe("old")
    expect(
      dialog.querySelector('[aria-label="Search saved text"]')
    ).not.toBeNull()
    await invoke("quick-open")
    expect(host.querySelector("dialog")).toBe(dialog)
    expect(
      dialog.querySelector('[aria-label="Search files and chats"]')
    ).not.toBeNull()
    await invoke("search-space-text")
    expect(
      dialog.querySelector('[aria-label="Search saved text"]')
    ).not.toBeNull()
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>('[aria-label="Close search"]')!
        .click()
    )
    expect(filter.value).toBe("old")
    expect(host.querySelector("[data-test-markdown]")).toBe(editor)
    expect(preview).toHaveBeenCalledTimes(reads)
    await click("Recent files")
    expect(
      host.querySelector('input[aria-label="Filter tree by name"]')
    ).toBeNull()
    expect(host.querySelector('[data-test-name-query=""]')).not.toBeNull()
    expect(listFiles).toHaveBeenCalledTimes(1)
    await click("Tags")
    await invoke("quick-open")
    const input = host.querySelector<HTMLInputElement>("dialog input")!
    expect(input.value).toBe("")
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "business")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await vi.waitFor(() =>
      expect(paths).toHaveBeenCalledWith("business", 50, true)
    )
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    )
    expect(host.querySelector("dialog")).toBeNull()
    expect(
      host.querySelector('[data-layout="tree"]')?.getAttribute("aria-pressed")
    ).toBe("true")
    expect(chooseExplorer).toHaveBeenLastCalledWith(null)
    expect(
      host.querySelector('[aria-label="Folder path"]')?.textContent
    ).toContain("business")
    expect(preview).toHaveBeenCalledTimes(reads)
  } finally {
    await act(async () => root!.unmount())
    root = undefined
    if (showModal)
      Object.defineProperty(HTMLDialogElement.prototype, "showModal", showModal)
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
    if (closeDialog)
      Object.defineProperty(HTMLDialogElement.prototype, "close", closeDialog)
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "close")
  }
})

it("keeps typing during an automatic local apply and delayed preview refresh with its old revision", async () => {
  let changed!: (snapshot: SpaceSnapshot) => void
  let finishPreview!: (preview: TextFilePreviewResult) => void
  const preview = vi
    .fn()
    .mockResolvedValueOnce(initial)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPreview = resolve
        })
    )
  const save = vi.fn()
  const reportDrafts = vi.fn()
  installHost({
    previewTextFile: preview,
    saveTextFile: save,
    setSyncDraftState: reportDrafts,
    onSpaceChanged: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe(initial.content)
  )
  await act(async () =>
    changed({
      ...staleSpace,
      operation: { phase: "materializing", recoverable: true },
    })
  )
  await act(async () =>
    surface.mock.lastCall![0].onChange("# Typed while applying")
  )
  await act(async () =>
    changed({ ...staleSpace, materializedPaths: [oldPath] })
  )
  await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2))
  await act(async () =>
    surface.mock.lastCall![0].onChange(
      "# Typed while applying\nAnd during refresh"
    )
  )
  await act(async () =>
    finishPreview({ ...initial, content: "# Remote", revision: "remote-two" })
  )
  expect(surface.mock.lastCall?.[0].content).toBe(
    "# Typed while applying\nAnd during refresh"
  )
  expect(host.textContent).toContain("Changed on disk")
  expect(textDraftLifecycle.getDraft(oldPath)).toEqual({
    content: "# Typed while applying\nAnd during refresh",
    revision: "one",
  })
  expect(reportDrafts).toHaveBeenLastCalledWith("s", true)
  await act(async () =>
    host
      .querySelector("[data-text-file-editor]")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })
      )
  )
  expect(save).not.toHaveBeenCalled()
  textDraftLifecycle.update(oldPath, null)
})

it("rebases a clean editor after automatic receive so its next save uses the new disk revision", async () => {
  let changed!: (snapshot: SpaceSnapshot) => void
  const remote = { ...initial, content: "# Remote", revision: "remote-two" }
  const preview = vi
    .fn()
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(remote)
  const save = vi.fn(async () => ({
    status: "saved",
    file: { ...remote, content: "# Remote edited", revision: "three" },
  }))
  installHost({
    previewTextFile: preview,
    saveTextFile: save,
    onSpaceChanged: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe(initial.content)
  )
  await act(async () =>
    changed({ ...staleSpace, materializedPaths: [oldPath] })
  )
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe("# Remote")
  )
  await act(async () => surface.mock.lastCall![0].onChange("# Remote edited"))
  await act(async () =>
    host
      .querySelector("[data-text-file-editor]")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })
      )
  )
  expect(save).toHaveBeenCalledWith({
    relativePath: oldPath,
    content: "# Remote edited",
    expectedRevision: "remote-two",
  })
  expect(host.textContent).not.toContain("Changed on disk")
})

it("discards a delayed automatic preview after the user navigates to another file", async () => {
  let changed!: (snapshot: SpaceSnapshot) => void
  let finish!: (preview: TextFilePreviewResult) => void
  const other = {
    ...initial,
    relativePath: "other.md",
    content: "# Other",
    revision: "other",
  }
  const preview = vi
    .fn()
    .mockResolvedValueOnce(initial)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce(other)
  installHost({
    previewTextFile: preview,
    onSpaceChanged: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe(initial.content)
  )
  await act(async () =>
    changed({ ...staleSpace, materializedPaths: [oldPath] })
  )
  await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2))
  await act(async () => navigateCurrentWindow("other.md"))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe("# Other")
  )
  await act(async () =>
    finish({ ...initial, content: "# Remote", revision: "remote-two" })
  )
  expect(surface.mock.lastCall?.[0].content).toBe("# Other")
})

it("keeps a recoverable text draft when an automatic receive deletes its file", async () => {
  let changed!: (snapshot: SpaceSnapshot) => void
  const preview = vi
    .fn()
    .mockResolvedValueOnce(initial)
    .mockRejectedValueOnce(new Error("File no longer exists"))
  installHost({
    previewTextFile: preview,
    onSpaceChanged: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe(initial.content)
  )
  await act(async () =>
    changed({
      ...staleSpace,
      operation: { phase: "materializing", recoverable: true },
    })
  )
  await act(async () => surface.mock.lastCall![0].onChange("# Keep my draft"))
  await act(async () =>
    changed({
      ...staleSpace,
      entries: staleSpace.entries.filter(
        (entry) => entry.relativePath !== oldPath
      ),
      materializedPaths: [oldPath],
    })
  )
  await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2))
  expect(textDraftLifecycle.getDraft(oldPath)).toEqual({
    content: "# Keep my draft",
    revision: "one",
  })
  expect(surface.mock.lastCall?.[0].content).toBe("# Keep my draft")
  textDraftLifecycle.update(oldPath, null)
})

it.each(["toolbar", "recent"])(
  "shows Spark activation guidance instead of missing-file recovery when catalog creation is denied from %s",
  async (mode) => {
    const openSettingsDestination = vi.fn(async () => {})
    const inspect = vi.fn(async () => {
      throw new Error("Should not inspect a catalog that has not been created")
    })
    installHost({
      openFileMetadata: async () => {
        throw new Error(
          `Error invoking remote method: ${SPARK_ACTIVATION_REQUIRED}`
        )
      },
      inspectEidosFileIssue: inspect,
      openSettingsDestination,
    })
    if (mode === "recent") {
      storeRecentFiles(window.localStorage, "s", [
        { relativePath: ".eidos/files.eidos", name: "Files", kind: "eidos" },
      ])
    }
    window.history.replaceState(null, "", navigationHash("s", null))
    await act(async () => root!.render(<App />))
    const selector =
      mode === "recent"
        ? '[data-recent-file-path=".eidos/files.eidos"]'
        : '[aria-label="Manage files"]'
    await vi.waitFor(() => expect(host.querySelector(selector)).not.toBeNull())
    await act(async () =>
      host.querySelector<HTMLButtonElement>(selector)!.click()
    )
    await vi.waitFor(() =>
      expect(host.textContent).toContain(SPARK_ACTIVATION_REQUIRED)
    )
    expect(inspect).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain("Eidos File is missing")
    if (mode === "recent") {
      expect(loadRecentFiles(window.localStorage, "s")).toEqual([
        { relativePath: ".eidos/files.eidos", name: "Files", kind: "eidos" },
      ])
    }
    const activate = Array.from(
      host.querySelectorAll<HTMLButtonElement>("button")
    ).find((button) => button.textContent === "Activate Spark in Account")!
    expect(activate).toBeDefined()
    await act(async () => activate.click())
    expect(openSettingsDestination).toHaveBeenCalledWith("account-sync")
  }
)

it.each(["root", "folder", "restore", "recent"])(
  "opens Space metadata through the built-in editor from %s",
  async (mode) => {
    const snapshot = {
      path: ".eidos/files.eidos",
      metadata: {
        fileId: "catalog",
        title: "Files",
        revision: 0,
        defaultTableId: "files",
      },
      tables: [
        {
          table: {
            id: "files",
            name: "files",
            settings: { vtabModule: "fs_meta" },
          },
          fields: [],
          views: [],
          rowCount: 0,
        },
      ],
    } as unknown as EidosFileSnapshot
    const open = vi.fn(async () => ({
      sessionId: "catalog",
      relativePath: ".eidos/files.eidos",
      readOnly: false,
      snapshot,
    }))
    const plugins = vi.fn(async () => {
      throw new Error("The .eidos implementation directory is protected")
    })
    const callRuntime = vi.fn(async () => snapshot)
    installHost({
      openFileMetadata: open,
      callRuntime,
      openPluginEditor: plugins,
      inspectEidosFileIssue: async () => null,
    })
    if (mode === "recent") {
      storeRecentFiles(window.localStorage, "s", [
        { relativePath: ".eidos/files.eidos", name: "Files", kind: "eidos" },
      ])
    }
    window.history.replaceState(
      null,
      "",
      navigationHash(
        "s",
        mode === "restore"
          ? {
              type: "record",
              path: ".eidos/files.eidos",
              tableId: "files",
              rowId: null,
              directory: "business",
            }
          : null
      )
    )
    await act(async () => root!.render(<App />))
    if (mode !== "restore") {
      await vi.waitFor(() =>
        expect(host.querySelector('[aria-label="Manage files"]')).not.toBeNull()
      )
      if (mode === "recent") {
        await vi.waitFor(() =>
          expect(
            host.querySelector('[data-recent-file-path=".eidos/files.eidos"]')
          ).not.toBeNull()
        )
        await act(async () =>
          host
            .querySelector<HTMLButtonElement>(
              '[data-recent-file-path=".eidos/files.eidos"]'
            )!
            .click()
        )
      } else if (mode === "root") {
        await act(async () =>
          host
            .querySelector<HTMLButtonElement>('[aria-label="Manage files"]')!
            .click()
        )
      } else {
        await act(async () =>
          host
            .querySelector<HTMLButtonElement>("[data-test-folder-menu]")!
            .click()
        )
        const item = Array.from(
          host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
        ).find((button) => button.textContent?.includes("Manage files"))!
        expect(
          Array.from(host.querySelectorAll('[role="menuitem"]'), (button) =>
            button.textContent?.trim()
          )
        ).toEqual([
          "Show this folder",
          "New File",
          "New folder",
          "Add to chat",
          "Cut⌘X",
          "Copy⌘C",
          "Paste⌘V",
          "Rename",
          "Reveal in Finder",
          "Copy Relative Path",
          "Copy Path",
          "Manage files",
          "Publish…",
          "Move to Trash",
        ])
        expect(
          host.querySelectorAll('.space-context-menu > [role="separator"]')
        ).toHaveLength(5)
        await act(async () => item.click())
      }
    }
    await vi.waitFor(() =>
      expect(host.querySelector("[data-test-metadata-scope]")).not.toBeNull()
    )
    expect(
      host
        .querySelector("[data-test-metadata-scope]")!
        .getAttribute("data-test-metadata-scope")
    ).toBe(mode === "root" || mode === "recent" ? "" : "business")
    expect(open).toHaveBeenCalledOnce()
    expect(callRuntime).toHaveBeenCalledWith("catalog", "getSnapshot", [], {
      calendarQueryVersion: 2,
      calendarWindowVersion: 1,
    })
    expect(open).toHaveBeenCalledWith(
      mode === "root" || mode === "recent" ? null : "business"
    )
    expect(plugins).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain("Could not open")
    const breadcrumb = host.querySelector<HTMLElement>(
      'nav[aria-label="File management folder"]'
    )!
    expect(breadcrumb).not.toBeNull()
    expect(breadcrumb.closest(".file-titlebar")).not.toBeNull()
    expect(
      breadcrumb.querySelector('[aria-current="location"]')?.textContent
    ).toBe(mode === "root" || mode === "recent" ? staleSpace.name : "business")
    if (mode === "root" || mode === "folder") {
      await act(async () => navigateCurrentWindow(null))
      await vi.waitFor(() =>
        expect(
          host.querySelector('[data-recent-file-path=".eidos/files.eidos"]')
        ).not.toBeNull()
      )
      await act(async () =>
        host
          .querySelector<HTMLButtonElement>(
            '[data-recent-file-path=".eidos/files.eidos"]'
          )!
          .click()
      )
      await vi.waitFor(() =>
        expect(
          host
            .querySelector("[data-test-metadata-scope]")
            ?.getAttribute("data-test-metadata-scope")
        ).toBe("")
      )
      expect(open).toHaveBeenCalledOnce()
      expect(plugins).not.toHaveBeenCalled()
      expect(readNavigationHistory("s").location).toEqual({
        type: "record",
        path: ".eidos/files.eidos",
        tableId: "files",
        rowId: null,
      })
    }
    expect(loadRecentFiles(window.localStorage, "s")).toEqual([
      { relativePath: ".eidos/files.eidos", name: "Files", kind: "eidos" },
    ])
    expect(host.textContent).not.toContain("no longer available")
    await act(async () =>
      host
        .querySelector('nav[aria-label="File management folder"]')!
        .querySelector<HTMLButtonElement>("button")!
        .click()
    )
    expect(
      host
        .querySelector("[data-test-metadata-scope]")!
        .getAttribute("data-test-metadata-scope")
    ).toBe("")
    expect(open).toHaveBeenCalledOnce()
  }
)

it.each(["missing.md", ".eidos/settings.eidos"])(
  "keeps the missing recent-file behavior for %s",
  async (relativePath) => {
    const openFileMetadata = vi.fn()
    const openEidosFile = vi.fn()
    const previewTextFile = vi.fn()
    const openPluginEditor = vi.fn()
    const loadSpaceDirectory = vi.fn()
    installHost({
      openFileMetadata,
      openEidosFile,
      previewTextFile,
      openPluginEditor,
      loadSpaceDirectory,
    })
    const remaining = {
      relativePath: oldPath,
      name: oldPath,
      kind: "file" as const,
    }
    storeRecentFiles(window.localStorage, "s", [
      {
        relativePath,
        name: relativePath.split("/").at(-1)!,
        kind: relativePath.endsWith(".eidos") ? "eidos" : "file",
      },
      remaining,
    ])
    window.history.replaceState(null, "", navigationHash("s", null))
    await act(async () => root!.render(<App />))
    const selector = `[data-recent-file-path="${relativePath}"]`
    await vi.waitFor(() => expect(host.querySelector(selector)).not.toBeNull())
    await act(async () =>
      host.querySelector<HTMLButtonElement>(selector)!.click()
    )
    await vi.waitFor(() =>
      expect(host.textContent).toContain(
        "is no longer available in this Space."
      )
    )
    expect(loadRecentFiles(window.localStorage, "s")).toEqual([remaining])
    expect(host.querySelector("[data-test-metadata-scope]")).toBeNull()
    expect(openFileMetadata).not.toHaveBeenCalled()
    expect(openEidosFile).not.toHaveBeenCalled()
    expect(previewTextFile).not.toHaveBeenCalled()
    expect(openPluginEditor).not.toHaveBeenCalled()
    expect(loadSpaceDirectory).not.toHaveBeenCalled()
  }
)

it("keeps Open with in the originating sidebar tab and preserves main history", async () => {
  let openSide!: Parameters<EidosLiteApi["onPluginOpenFileInSidebar"]>[0]
  installHost({
    pluginEditors: async () => [],
    previewTextFile: async (relativePath: string) => ({
      ...initial,
      relativePath,
    }),
    onPluginOpenFileInSidebar: (fn: typeof openSide) => {
      openSide = fn
      return () => {}
    },
    getPreferences: async () => ({
      ...DEFAULT_RENDERER_PREFERENCES,
      markdownFileEditingMode: "wysiwyg",
    }),
  })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() => expect(surface).toHaveBeenCalled())
  const main = host.querySelector("[data-test-markdown]")
  const history = readNavigationHistory("s")
  const sideMode = () =>
    host
      .querySelector(".file-sidebar [data-test-markdown]")
      ?.getAttribute("data-mode")
  await act(async () => {
    openSide("s", "other.md")
  })
  await vi.waitFor(() => expect(sideMode()).toBe("wysiwyg"))
  for (const [label, mode] of [
    ["Source", "source"],
    ["Rich text", "wysiwyg"],
  ]) {
    await act(async () => {
      host
        .querySelector(".workspace-tabs [role=tab][aria-selected=true]")!
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))
    })
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '.space-context-menu button[aria-haspopup="menu"]'
        )!
        .click()
    )
    await act(async () =>
      Array.from(
        host.querySelectorAll<HTMLButtonElement>(".space-context-menu button")
      )
        .find((button) => button.textContent?.trim() === label)!
        .click()
    )
    await vi.waitFor(() => expect(sideMode()).toBe(mode))
    expect(main?.isConnected).toBe(true)
    expect(readNavigationHistory("s")).toEqual(history)
    expect(host.querySelectorAll(".workspace-tabs [role=tab]")).toHaveLength(1)
  }
})

it("follows the saved hook rename without reopening against a stale file list", async () => {
  let complete!: (result: unknown) => void
  const preview = vi.fn(async () => initial)
  const save = vi.fn(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  installHost({ previewTextFile: preview, saveTextFile: save })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe("# Old")
  )
  const identity = surface.mock.lastCall![0].documentKey
  const before = readNavigationHistory("s")
  await act(async () => surface.mock.lastCall![0].onChange("# newtitle"))
  const titleSave = host.querySelector<HTMLButtonElement>(
    '.file-titlebar [aria-label="Save old.md (Cmd+S)"]'
  )!
  expect(titleSave).not.toBeNull()
  expect(
    titleSave.closest(".text-file-save-slot")?.previousElementSibling?.className
  ).toBe("file-titlebar-document")
  expect(host.querySelector(".text-file-editor footer")).toBeNull()
  expect(
    host.querySelector("[data-text-file-editor] .text-file-title-save")
  ).toBeNull()
  await act(async () => {
    host
      .querySelector("[data-text-file-editor]")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })
      )
  })
  expect(save).toHaveBeenCalledOnce()
  await act(async () =>
    surface.mock.lastCall![0].onChange("# newtitle\nStill typing")
  )
  await act(async () =>
    complete({
      status: "saved",
      file: {
        ...initial,
        relativePath: newPath,
        content: "# newtitle",
        revision: "two",
      },
    })
  )
  expect(host.textContent).not.toContain("no longer available")
  expect(
    host
      .querySelector("[data-text-file-editor]")
      ?.getAttribute("data-text-file-editor")
  ).toBe(newPath)
  expect(surface.mock.lastCall![0].documentKey).toBe(identity)
  expect(surface.mock.lastCall![0].content).toBe("# newtitle\nStill typing")
  expect(
    host.querySelector('.file-titlebar [data-save-path="newtitle.md"]')
  ).not.toBeNull()
  expect(
    host
      .querySelector('[data-text-file-preview-state="text"]')
      ?.getAttribute("data-text-file-editor")
  ).toBe(newPath)
  expect(preview).toHaveBeenCalledTimes(1)
  expect(readNavigationHistory("s")).toEqual({
    ...before,
    location: { type: "file", path: newPath, openWith: "wysiwyg" },
  })
  await act(async () => {
    host
      .querySelector("[data-text-file-editor]")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })
      )
  })
  expect(save).toHaveBeenLastCalledWith({
    relativePath: newPath,
    content: "# newtitle\nStill typing",
    expectedRevision: "two",
  })
  await act(async () =>
    complete({
      status: "saved",
      file: {
        ...initial,
        relativePath: newPath,
        content: "# newtitle\nStill typing",
        revision: "three",
      },
    })
  )
  expect(host.textContent).not.toContain("no longer available")
  expect(preview).toHaveBeenCalledTimes(1)
})

it("keeps a newer navigation when an earlier save finishes with a hook rename", async () => {
  let complete!: (result: unknown) => void
  const other = {
    ...initial,
    relativePath: "other.md",
    content: "# Other",
    revision: "other",
  }
  const preview = vi.fn(async (path: string) =>
    path === "other.md" ? other : initial
  )
  const save = vi.fn(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  installHost({ previewTextFile: preview, saveTextFile: save })
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe("# Old")
  )
  await act(async () => surface.mock.lastCall![0].onChange("# newtitle"))
  await act(async () => {
    host
      .querySelector("[data-text-file-editor]")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })
      )
  })
  await act(async () => navigateCurrentWindow("other.md"))
  await vi.waitFor(() =>
    expect(surface.mock.lastCall?.[0].content).toBe("# Other")
  )
  const navigation = readNavigationHistory("s")
  await act(async () =>
    complete({
      status: "saved",
      file: {
        ...initial,
        relativePath: newPath,
        content: "# newtitle",
        revision: "two",
      },
    })
  )
  expect(readNavigationHistory("s")).toEqual(navigation)
  expect(
    host
      .querySelector("[data-text-file-editor]")
      ?.getAttribute("data-text-file-editor")
  ).toBe("other.md")
  expect(surface.mock.lastCall![0].content).toBe("# Other")
  expect(preview).toHaveBeenCalledTimes(2)
  expect(host.textContent).not.toContain("no longer available")
})

it("flushes a pending record body draft before Go back / file switch and stays put on failure (#457)", async () => {
  const path = "data.eidos"
  const otherPath = "other.md"
  const entries: SpaceTreeEntry[] = [
    {
      kind: "eidos",
      name: path,
      relativePath: path,
      size: 100,
      modifiedAtMs: 1,
    },
    {
      kind: "file",
      name: otherPath,
      relativePath: otherPath,
      size: 5,
      modifiedAtMs: 1,
    },
  ]
  const snapshot = {
    path,
    metadata: { fileId: "data", title: "Data", revision: 1 },
    tables: [
      {
        table: { id: "t", name: "Tasks", settings: {} },
        fields: [],
        views: [],
        rowCount: 1,
      },
    ],
  } as unknown as EidosFileSnapshot
  const record = {
    type: "record" as const,
    path,
    tableId: "t",
    rowId: "row-1",
  }
  let saveResult = false
  const saveBodyDraft = vi.fn(async () => saveResult)
  const previewTextFile = vi.fn(async (relativePath: string) => ({
    ...initial,
    relativePath,
  }))
  installHost({
    getSpace: async () => ({
      ...staleSpace,
      entries,
      eidosFileCount: 1,
    }),
    openEidosFile: async () => ({
      sessionId: "data-session",
      relativePath: path,
      readOnly: false,
      snapshot,
    }),
    callRuntime: async () => snapshot,
    previewTextFile,
    openPluginEditor: async () => ({ instance: null }),
  })
  window.history.replaceState(null, "", navigationHash("s", record))
  await act(async () => root!.render(<App />))
  await vi.waitFor(() =>
    expect(host.querySelector(`[data-test-file-path="${path}"]`)).not.toBeNull()
  )
  const props = () => workbenchSurface.mock.lastCall![0]
  await act(async () => {
    props().onPendingEditChange?.("body-editor", true, saveBodyDraft)
  })

  // A refused save keeps the inspected record and records no new location.
  await act(async () => {
    props().onInspectedRowChange?.(null)
  })
  await vi.waitFor(() => expect(saveBodyDraft).toHaveBeenCalled())
  expect(window.location.hash).toBe(navigationHash("s", record))
  expect(props().inspectedRowId).toBe("row-1")
  // The draft owner surfaces its own save failure; the host must not leave a
  // stale global error behind after a later successful retry (#24/#26).
  expect(host.textContent).not.toContain(
    "Could not save the current record before leaving it"
  )

  // Switching to another file is refused the same way.
  await act(async () => {
    await props().onOpenSpaceFile?.(otherPath)
  })
  expect(previewTextFile).not.toHaveBeenCalled()
  expect(window.location.hash).toBe(navigationHash("s", record))

  // Once the draft saves, Go back reaches the table (grid) location.
  saveResult = true
  await act(async () => {
    props().onInspectedRowChange?.(null)
  })
  await vi.waitFor(() =>
    expect(window.location.hash).toBe(
      navigationHash("s", { ...record, rowId: null })
    )
  )
  expect(host.textContent).not.toContain(
    "Could not save the current record before leaving it"
  )
})
