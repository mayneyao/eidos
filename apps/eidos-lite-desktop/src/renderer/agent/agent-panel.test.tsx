// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { EidosFileSnapshot } from "@eidos.space/eidos-file"
import type { PiEvent, PiCommand } from "../../shared/agent/pi"
import { setSpacePathDragData } from "../space-path-drag"
import { captureAttachment } from "./attachments"
import { AgentPanel } from "./agent-panel"
import { AgentModelPicker } from "./composer/agent-model-picker"
import { AgentWork } from "./conversation/agent-work"
import { PluginCard } from "./conversation/agent-plugin-card"
import { ChangeRow } from "./changes/agent-change-set"

it("keeps the file search separate and switches from reading references to generation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  const root = createRoot(host)
  const render = (referencesLoaded: number) =>
    act(async () =>
      root.render(
        <AgentWork
          live
          render={() => null}
          work={[
            {
              role: "assistant",
              text: "",
              activity: {
                id: "search",
                name: "find",
                target: "deepseek.webp",
                action: "",
                status: "done",
              },
            },
            {
              role: "assistant",
              text: "",
              activity: {
                id: "image",
                name: "generate_image",
                target: "",
                action: "",
                status: "running",
                referencesLoaded,
                referencePaths: [
                  "deepseek.webp",
                  "gemini.webp",
                  "claude.webp",
                  "gpt.webp",
                ],
              },
            },
          ]}
        />
      )
    )
  try {
    await render(3)
    expect(host.querySelector(".pi-call")?.textContent).toContain(
      "deepseek.webp"
    )
    expect(host.textContent).toContain("Reading reference image 4/4")
    await render(4)
    expect(host.textContent).not.toContain("Reading")
    expect(host.textContent).toContain("Generating image · Reference images: 4")
    expect(host.querySelectorAll(".pi-image-references > *")).toHaveLength(4)
    expect(host.querySelectorAll(".pi-spin")).toHaveLength(1)
  } finally {
    await act(async () => root.unmount())
  }
})

it("mounts a result on demand and hands its original binding to the sidebar", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const openPluginPage = vi.fn(async () => ({}))
  vi.stubGlobal("eidosLite", { openPluginPage })
  const open = vi.fn(),
    host = document.createElement("div"),
    root = createRoot(host)
  const data = {
    tool: "inspect",
    hash: "a".repeat(64),
    json: '{"panel":"Tools"}',
  }
  const card = {
    plugin: "example.test",
    title: "Inspector",
    fields: [{ label: "Panel", value: "Tools" }],
    result: { ...data, view: "home" },
  }
  try {
    await act(async () =>
      root.render(
        <AgentWork
          sessionId="session"
          openResult={open}
          work={[
            {
              role: "assistant",
              text: "",
              activity: {
                id: "a",
                name: "plugin_1234567890abcdef_inspect",
                action: "inspect",
                target: "Tools",
                status: "done",
                card,
              },
            },
          ]}
          render={() => null}
        />
      )
    )
    expect(openPluginPage).not.toHaveBeenCalled()
    const buttons = host.querySelectorAll<HTMLButtonElement>(
      ".pi-result-actions button"
    )
    await act(async () => buttons[0]!.click())
    expect(openPluginPage).toHaveBeenCalledWith(
      "example.test/home",
      undefined,
      { ...data, sessionId: "session", inline: true }
    )
    await act(async () => buttons[1]!.click())
    expect(open).toHaveBeenCalledWith("example.test/home", "Inspector", {
      ...data,
      sessionId: "session",
      inline: false,
    })
    expect(host.querySelector(".pi-inline-result")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("loads changes on expansion, reattaches affected records and handles undo conflicts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const ref = {
    path: "Tasks.eidos",
    tableId: "tasks",
    table: "Tasks",
    rowIds: ["a", "b"],
  }
  const piChangeSet = vi
    .fn()
    .mockResolvedValueOnce({ ...ref, status: "available", fields: ["Status"] })
    .mockRejectedValueOnce(Error("changed"))
    .mockResolvedValueOnce({ ...ref, status: "undone" })
  vi.stubGlobal("eidosLite", { piChangeSet })
  const host = document.createElement("div"),
    root = createRoot(host),
    attach = vi.fn(),
    open = vi.fn()
  const call = {
    id: "a",
    name: "eidos_mutate",
    action: "update_rows",
    target: ref.path,
    total: 2,
    changeId: "change",
    status: "done" as const,
  }
  try {
    await act(async () =>
      root.render(
        <AgentWork
          work={[{ role: "assistant", text: "", activity: call }]}
          render={(text) => text}
          renderChange={(item) => (
            <ChangeRow
              key={item.id}
              call={item}
              spaceId="space"
              disabled={false}
              attach={attach}
              open={open}
            />
          )}
        />
      )
    )
    expect(piChangeSet).not.toHaveBeenCalled()
    const panel = host.querySelector<HTMLDetailsElement>(".pi-changes")!
    await act(async () => {
      panel.open = true
      panel.dispatchEvent(new Event("toggle"))
    })
    expect(host.textContent).toContain("Status")
    const buttons = host.querySelectorAll<HTMLButtonElement>(
      ".pi-change-row button"
    )
    await act(async () => {
      buttons[0].click()
      buttons[1].click()
    })
    expect(open).toHaveBeenCalledWith(ref)
    expect(attach).toHaveBeenCalledWith([ref])
    await act(async () => buttons[2].click())
    expect(host.querySelector("[role=alert]")).toBeTruthy()
    await act(async () => buttons[2].click())
    expect(piChangeSet).toHaveBeenLastCalledWith("space", "change", true)
    expect(host.textContent).toContain("Run undone")
    expect(host.querySelector("[role=alert]")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("keeps a live subagent separate from surrounding tools and opens its details", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  const root = createRoot(host)
  const inspect = vi.fn()
  const read = {
    id: "read",
    name: "read",
    target: "intro.md",
    action: "",
    status: "done" as const,
  }
  const task = {
    ...read,
    id: "task",
    name: "subagent",
    target: "Review",
    status: "running" as const,
  }
  const show = async (
    status: "running" | "done" | "failed",
    steps: (typeof read)[]
  ) => {
    const work = [
      read,
      { ...task, status, steps },
      { ...read, id: "last" },
    ].map((activity) => ({ role: "assistant" as const, text: "", activity }))
    await act(async () =>
      root.render(
        <AgentWork
          work={work}
          live
          render={(text) => text}
          onInspect={inspect}
        />
      )
    )
  }
  try {
    await show("running", [])
    expect(host.querySelectorAll(".pi-steps > .pi-calls")).toHaveLength(2)
    const taskRow = host.querySelector<HTMLDetailsElement>(
      ".pi-steps > .pi-subagent"
    )!
    expect(taskRow.querySelector("summary")?.textContent).toContain("Working…")
    taskRow.querySelector("summary")!.click()
    await show("running", [read])
    expect(taskRow.open).toBe(true)
    expect(taskRow.textContent).toContain("intro.md")
    await show("done", [read])
    expect(taskRow.querySelector("summary")?.textContent).toContain("Completed")
    taskRow.querySelector("button")!.click()
    expect(inspect).toHaveBeenCalledWith({
      ...task,
      status: "done",
      steps: [read],
    })
    await show("failed", [])
    expect(taskRow.querySelector("summary .pi-failed")?.textContent).toBe(
      "Failed"
    )
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("renders web activity with counts and domains and preserves failed status", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  const root = createRoot(host)
  const work = [
    {
      name: "web_search",
      target: "SQLite docs",
      webCount: 5,
      domains: ["sqlite.org", "example.com"],
    },
    {
      name: "fetch_content",
      target: "sqlite.org",
      webCount: 1,
      domains: ["sqlite.org"],
    },
    { name: "get_search_content", target: "", status: "failed" as const },
  ].map((info, i) => ({
    role: "assistant" as const,
    text: "",
    activity: { status: "done" as const, action: "", id: String(i), ...info },
  }))
  try {
    await act(async () =>
      root.render(<AgentWork work={work} render={(text) => text} />)
    )
    expect(host.textContent).toContain(
      "Searched the web · SQLite docs · 5 results"
    )
    expect(host.textContent).toContain("Read web pages · sqlite.org · 1 page")
    expect(host.querySelectorAll(".pi-web-domains span")).toHaveLength(2)
    expect(host.querySelector(".pi-call .pi-failed")?.textContent).toBe(
      "Failed"
    )
    expect(host.textContent).not.toContain("get_search_content")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("summarizes related operations and shows distinct command previews in execution order", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  const root = createRoot(host)
  const work = [
    ["bash", "git status"],
    ["bash", "pnpm test"],
    ["read", "src/main.ts"],
    ["grep", "filter"],
  ].map(([name, target], id) => ({
    role: "assistant" as const,
    text: "",
    activity: {
      name,
      target,
      id: String(id),
      action: "",
      status: "done" as const,
    },
  }))
  try {
    await act(async () =>
      root.render(<AgentWork work={work} render={(text) => text} />)
    )
    expect(host.querySelector(".pi-calls summary")?.textContent).toBe(
      "Ran commands, read files, searched files"
    )
    expect(
      [...host.querySelectorAll(".pi-call")].map((el) => el.textContent)
    ).toEqual([
      "Ran git status",
      "Ran pnpm test",
      "Read src/main.ts",
      "Searched for filter",
    ])
    expect(host.textContent).not.toContain("Completed")
    const batch = ["insert_rows", "update_rows"].map((action) => ({
      role: "assistant" as const,
      text: "",
      activity: {
        action,
        id: action,
        name: "eidos_mutate",
        target: "Tasks.eidos / Tasks",
        total: 2,
        status: "done" as const,
      },
    }))
    await act(async () =>
      root.render(<AgentWork work={batch} render={(text) => text} />)
    )
    expect(host.textContent).toContain(
      "Inserted 2 records · Tasks.eidos / Tasks"
    )
    expect(host.textContent).toContain(
      "Updated 2 records · Tasks.eidos / Tasks"
    )
    await act(async () =>
      root.render(<AgentWork work={work.slice(0, 2)} render={(text) => text} />)
    )
    expect(host.querySelector(".pi-calls summary")?.textContent).toBe(
      "Ran commands"
    )
  } finally {
    await act(async () => root.unmount())
  }
})

it("searches across providers and model names and selects the best match with Enter", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const select = vi.fn()
  const flash = "opencode-go/deepseek-v4.1-flash"
  const pro = "opencode-go/deepseek-v4.1-pro"
  const models = [
    "opencode/google/deepseek",
    "other/deepseek-v4.1-flash",
    "opencode-go/vendor-deepseek",
    flash,
    pro,
  ]
  const results = () =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>(
        ".pi-model-row button:first-child"
      ),
      (button) => button.title
    )
  try {
    await act(async () =>
      root.render(
        <AgentModelPicker
          models={models}
          model={flash}
          busy={false}
          onSelect={select}
          onRefresh={() => {}}
        />
      )
    )
    const input = host.querySelector("input")!
    const search = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, value)
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
    const mask = (id: string) =>
      host.querySelector<HTMLElement>(
        `.pi-model-row button[title="${id}"] .model-provider-icon > span`
      )?.style.maskImage
    expect(mask("opencode/google/deepseek")).toBeTruthy()
    expect(mask("opencode/google/deepseek")).toBe(
      mask("opencode-go/vendor-deepseek")
    )
    expect(
      host.querySelector(
        '.pi-model-row button[title="other/deepseek-v4.1-flash"] .model-provider-icon svg'
      )
    ).toBeTruthy()
    await search("opencode-go deepseek")
    expect(results()).toEqual([flash, pro, models[2]])
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(select).toHaveBeenLastCalledWith(flash)
    await search(" FLASH   deepSeek   opencode_go  4.1 ")
    expect(results()).toEqual([flash])
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(".pi-model-row .icon-button")!
        .click()
    )
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-model-lists button")!.click()
    )
    await search("opencodego deep-seek")
    expect(results()).toEqual([flash])
    await search("pro opencode-go")
    expect(results()).toHaveLength(0)
    expect(
      host.querySelector(".pi-model-lists button:last-child small")?.textContent
    ).toBe("1")
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(".pi-model-lists button:last-child")!
        .click()
    )
    await search(pro)
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(select).toHaveBeenLastCalledWith(pro)
    await search("")
    expect(results()).toEqual(models)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("shows one model divider when a new turn starts and restores it from history", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  vi.stubGlobal("eidosLite", {
    piCommand: vi.fn(async () => {}),
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const ready = {
    type: "ready" as const,
    id: "switch",
    models: ["local/one", "local/two"],
    model: "local/one",
    history: [],
  }
  const previous = [
    { role: "user" as const, text: "first", turnModel: "local/one" },
    { role: "assistant" as const, text: "answer" },
  ]
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  const notices = () => host.querySelectorAll(".pi-model-change")
  try {
    await act(async () =>
      root.render(
        <AgentPanel visible spaceId="x" source={null} onClose={() => {}} />
      )
    )
    await act(async () => push("x", { ...ready, messages: previous }))
    await click(".pi-model")
    await click('.pi-model-row button[title="local/two"]')
    expect(notices()).toHaveLength(0)
    expect(localStorage.getItem("eidos.pi.lastModel")).toBeNull()
    const input = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "next")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click(".pi-send")
    await act(async () => push("x", { type: "turn-model", model: "local/two" }))
    expect(localStorage.getItem("eidos.pi.lastModel")).toBe("local/two")
    expect(notices()).toHaveLength(1)
    expect(notices()[0].textContent).toBe("Model changed from one to two.")
    expect(notices()[0].previousElementSibling?.textContent).toBe("next")
    await act(async () =>
      push("x", {
        ...ready,
        messages: [
          ...previous,
          { role: "user", text: "next", turnModel: "local/two" },
          { role: "assistant", text: "reply" },
          { role: "user", text: "again", turnModel: "local/two" },
          { role: "assistant", text: "ok" },
        ],
      })
    )
    expect(notices()).toHaveLength(1)
    expect(notices()[0].querySelector("[title]")?.getAttribute("title")).toBe(
      "local/one → local/two"
    )
    await act(async () =>
      push("x", {
        ...ready,
        messages: [
          ...previous,
          { role: "user", text: "switch providers", turnModel: "other/one" },
        ],
      })
    )
    expect(notices()[0].textContent).toBe(
      "Model changed from local/one to other/one."
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
async function setEffort(host: HTMLElement, index: number) {
  const slider = host.querySelector<HTMLInputElement>(".pi-level-track input")!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(slider, String(index))
    slider.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

it("previews streaming plugin code as inert text and clears progress on stop", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  vi.stubGlobal("eidosLite", {
    piCommand: vi.fn(async () => {}),
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const send = (event: PiEvent) => act(async () => push("x", event))
  try {
    await act(async () =>
      root.render(
        <AgentPanel visible spaceId="x" source={null} onClose={() => {}} />
      )
    )
    await send({
      type: "ready",
      id: "t",
      models: ["test/pro"],
      model: "test/pro",
      history: [],
      messages: [],
    })
    await send({ type: "delta", text: "Building a view." })
    const progress = {
      phase: "writing" as const,
      name: "Map",
      file: "main.ts",
      chars: 10,
      preview: "<button>demo</button>",
    }
    await send({ type: "tool-progress", progress })
    const panel = host.querySelector(".pi-tool-writing")!
    expect(panel.querySelector("details")?.open).toBe(false)
    expect(panel.querySelector("pre")?.textContent).toBe(progress.preview)
    expect(panel.querySelector("pre button")).toBeNull()
    await act(async () => panel.querySelector("summary")!.click())
    await send({ type: "tool-progress", progress: { ...progress, chars: 42 } })
    expect(panel.querySelector("details")?.open).toBe(true)
    expect(panel.textContent).toContain("42 characters")
    await send({ type: "stopped" })
    expect(host.querySelector(".pi-tool-writing")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("offers Update for a different build with the same plugin ID and version", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const draft = {
    id: "local.studio0123456789abcdef",
    revision: 1,
    name: "Poster",
    source: "export default function mount() {}",
  }
  const piPlugin = vi
    .fn()
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true)
  vi.stubGlobal("eidosLite", {
    piPlugin,
    listPlugins: async () => ({
      plugins: [
        {
          manifest: { id: draft.id, version: "0.1.1" },
          hash: "installed",
          enabled: true,
        },
      ],
    }),
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  const render = (artifact: typeof draft) =>
    act(async () =>
      root.render(
        <PluginCard
          draft={artifact}
          spaceId="x"
          disabled={false}
          open={vi.fn()}
        />
      )
    )
  try {
    await render(draft)
    const button = () => host.querySelector("button")!
    expect(button().textContent).toBe("Open")
    const rebuilt = {
      ...draft,
      source: "export default function mount() { return undefined }",
    }
    await render(rebuilt)
    expect(piPlugin).toHaveBeenLastCalledWith("x", rebuilt, "matches")
    expect(button().textContent).toBe("Update")
    await act(async () => button().click())
    expect(button().textContent).toBe("Update")
    await act(async () => button().click())
    expect(piPlugin).toHaveBeenLastCalledWith("x", rebuilt, "install")
    expect(button().textContent).toBe("Open")
  } finally {
    await act(async () => root.unmount())
  }
})

it("installs the latest successful build from its reply and opens the page without a chat command", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  const piPlugin = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  const setPluginEnabled = vi
    .fn()
    .mockRejectedValueOnce(Error("Space changed"))
    .mockResolvedValue(undefined)
  const selectPluginTheme = vi.fn(async () => {})
  const open = vi.fn()
  vi.stubGlobal("eidosLite", {
    piCommand: vi.fn(async () => {}),
    piPlugin,
    setPluginEnabled,
    selectPluginTheme,
    listPlugins: async () => ({ plugins: [] }),
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const artifact = {
    id: "local.studio0123456789abcdef",
    revision: 2,
    name: "Timer",
    source: "export default function mount(){}",
  }
  const activity = {
    name: "edit_plugin",
    id: "b",
    target: "",
    action: "",
    status: "done" as const,
    pluginRevision: 2,
  }
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="x"
          source={null}
          onClose={() => {}}
          onOpenPluginInSidebar={open}
        />
      )
    )
    await act(async () =>
      push("x", {
        type: "ready",
        id: "t",
        history: [],
        models: ["test/pro"],
        model: "test/pro",
        artifact,
        messages: [
          { role: "user", text: "timer" },
          {
            role: "assistant",
            text: "",
            activity: {
              ...activity,
              name: "build_plugin",
              id: "a",
              pluginRevision: 1,
            },
          },
          { role: "assistant", text: "old" },
          { role: "user", text: "revise" },
          { role: "assistant", text: "", activity },
          { role: "assistant", text: "updated" },
          { role: "user", text: "later" },
          { role: "assistant", text: "unrelated" },
        ],
      })
    )
    const button = () => host.querySelector<HTMLButtonElement>(".pi-turn-view")!
    expect(host.querySelectorAll(".pi-turn-card")).toHaveLength(1)
    expect(button().closest("article")?.textContent).toContain("updated")
    await act(async () => button().click())
    expect(button().textContent).toBe("Install and enable")
    await act(async () => button().click())
    expect(piPlugin).toHaveBeenCalledWith("x", artifact, "install")
    expect(button().textContent).toBe("Open")
    await act(async () => button().click())
    expect(open).toHaveBeenCalledWith(artifact.id + "/main", artifact.name)
    const disable = () =>
      host.querySelector<HTMLButtonElement>(
        '.pi-turn-card [title="Disable in this Space"]'
      )!
    expect(disable().textContent).toBe("Disable")
    await act(async () => disable().click())
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Space changed"
    )
    expect(button().textContent).toBe("Open")
    await act(async () => disable().click())
    expect(setPluginEnabled).toHaveBeenCalledWith(artifact.id, false)
    expect(button().textContent).toBe("Enable")
    expect(disable()).toBeNull()
    await act(async () => button().click())
    expect(button().textContent).toBe("Open")
    await act(async () =>
      push("x", {
        type: "ready",
        id: "t",
        history: [],
        models: ["test/pro"],
        model: "test/pro",
        artifact: { ...artifact, kind: "theme", name: "Neon" },
        messages: [
          { role: "user", text: "写个赛博朋克风格的主题" },
          { role: "assistant", text: "", activity },
          { role: "assistant", text: "Neon" },
        ],
      })
    )
    expect(button().textContent).toBe("Install and apply")
    await act(async () => button().click())
    expect(host.querySelector(".pi-turn-card")?.textContent).toContain(
      "Active theme"
    )
    expect(button().textContent).toBe("Use default theme")
    await act(async () => button().click())
    expect(selectPluginTheme).toHaveBeenCalledWith(null)
    expect(button().textContent).toBe("Apply theme")
    await act(async () => button().click())
    expect(button().textContent).toBe("Use default theme")
    expect(setPluginEnabled).toHaveBeenCalledTimes(2)
    await act(async () =>
      push("x", {
        type: "ready",
        id: "t",
        history: [],
        models: ["test/pro"],
        model: "test/pro",
        artifact: {
          ...artifact,
          kind: "file",
          name: "Reader",
          extensions: ["md"],
        },
        messages: [
          { role: "user", text: "Markdown reader" },
          { role: "assistant", text: "", activity },
          { role: "assistant", text: "Reader" },
        ],
      })
    )
    await act(async () => button().click())
    expect(host.querySelector(".pi-turn-card")?.textContent).toContain(
      "Open with"
    )
    await act(async () => disable().click())
    expect(setPluginEnabled).toHaveBeenCalledTimes(3)
    expect(button().textContent).toBe("Enable")
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("offers just Open and Disable and opens a page opposite its chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const listeners = new Set<(space: string, event: PiEvent) => void>()
  const artifact = {
    id: "local.studio0123456789abcdef",
    revision: 1,
    name: "Meme Studio",
    source: "export default function mount(){}",
  }
  vi.stubGlobal("eidosLite", {
    piCommand: vi.fn(async () => {}),
    piPlugin: vi.fn(async () => true),
    listPlugins: async () => ({
      plugins: [
        {
          manifest: { id: artifact.id, version: "0.1.1" },
          hash: "same",
          enabled: true,
        },
      ],
    }),
    onPiEvent: (fn: (space: string, event: PiEvent) => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  const host = document.createElement("div")
  const side = document.createElement("div")
  const root = createRoot(host)
  const main = vi.fn()
  const sidebar = vi.fn()
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="x"
          source={null}
          onClose={() => {}}
          onOpenPluginPage={main}
          onOpenPluginInSidebar={sidebar}
          sideChat={{
            id: "side",
            ids: new Set(["side"]),
            host: side,
            hide: vi.fn(),
            detach: vi.fn(),
          }}
        />
      )
    )
    for (const [channel, container] of [host, side].entries()) {
      await act(async () =>
        listeners.forEach((fn) =>
          fn("x", {
            type: "ready",
            id: "session" + channel,
            channel,
            history: [],
            models: ["test"],
            model: "test",
            artifact,
            messages: [
              { role: "user", text: "Studio" },
              {
                role: "assistant",
                text: "",
                activity: {
                  name: "build_plugin",
                  id: "build",
                  target: "",
                  action: "",
                  status: "done",
                  pluginRevision: 1,
                },
              },
              { role: "assistant", text: "Ready" },
            ],
          })
        )
      )
      const buttons = Array.from(
        container.querySelectorAll<HTMLButtonElement>(".pi-turn-card button")
      )
      expect(buttons.map((button) => button.textContent)).toEqual([
        "Open",
        "Disable",
      ])
      await act(async () => buttons[0].click())
      expect(sidebar).toHaveBeenCalledTimes(1)
      expect(main).toHaveBeenCalledTimes(channel)
    }
    expect(sidebar).toHaveBeenCalledWith(artifact.id + "/main", artifact.name)
    expect(main.mock.calls[0][0]).toBe(artifact.id + "/main")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("streams a turn in order, then collapses tool activity without hiding the answer", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  const piCommand = vi.fn(async () => {})
  vi.stubGlobal("eidosLite", {
    piCommand,
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const ready = {
    type: "ready" as const,
    id: "t",
    models: ["test/pro"],
    model: "test/pro",
    history: [],
    capabilities: {
      "test/pro": {
        reasoning: true,
        image: false,
        levels: ["low", "medium", "high"] as ("low" | "medium" | "high")[],
      },
    },
  }
  const call = {
    id: "a",
    name: "eidos_query",
    target: "tasks.eidos",
    action: "",
    status: "done" as const,
  }
  try {
    await act(async () =>
      root.render(
        <AgentPanel visible spaceId="x" source={null} onClose={() => {}} />
      )
    )
    await act(async () => push("x", { ...ready, messages: [] }))
    const click = (selector: string) =>
      act(async () => host.querySelector<HTMLElement>(selector)!.click())
    await click(".pi-model")
    await setEffort(host, 2)
    const input = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "Check tasks")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click(".pi-send")
    expect(piCommand).toHaveBeenLastCalledWith(
      "x",
      expect.objectContaining({
        type: "send",
        thinking: "high",
        sessionId: "t",
      })
    )
    const meter = host.querySelector(".pi-usage")!
    const usage = { tokens: 1000, contextWindow: 4000, automatic: true }
    await act(async () =>
      push("x", {
        type: "usage",
        usage,
      })
    )
    expect(meter.textContent).not.toMatch(/tps|Output speed/i)
    expect(meter.getAttribute("aria-label")).toContain("25%")
    expect(
      meter.querySelector("circle:last-child")?.getAttribute("stroke-dasharray")
    ).toBe("25 100")
    await act(async () =>
      push("x", { type: "usage", usage: { ...usage, compacting: true } })
    )
    expect(meter.querySelector(".pi-spin")).toBeTruthy()
    await act(async () =>
      push("x", { type: "usage", usage: { ...usage, tokens: null } })
    )
    expect(meter.getAttribute("aria-label")).toContain(
      "Context usage unavailable"
    )
    expect(meter.querySelector(".pi-spin")).toBeNull()
    await act(async () => {
      push("x", { type: "delta", text: "Checking" })
      push("x", {
        type: "tool",
        activity: { ...call, status: "running", pluginStatus: "Inspecting…" },
      })
    })
    expect(host.querySelector(".pi-plugin-status")?.textContent).toBe(
      "Inspecting…"
    )
    await act(async () => {
      push("x", {
        type: "tool",
        activity: {
          ...call,
          card: {
            plugin: "example.test",
            title: "Dimensions",
            fields: [{ label: "Width", value: "37" }],
          },
        },
      })
      push("x", { type: "delta", text: "Done" })
    })
    expect(host.querySelector(".pi-work.pi-steps")?.textContent).toContain(
      "Checking"
    )
    expect(host.querySelectorAll(".pi-call")).toHaveLength(1)
    expect(host.querySelector(".pi-result-card")?.textContent).toContain(
      "Width37"
    )
    expect(host.querySelector(".pi-plugin-status")).toBeNull()
    expect(
      host.querySelector(".pi-log > .pi-assistant")?.textContent?.trim()
    ).toBe("Done")
    expect(
      host.querySelector(".pi-log > .pi-assistant button[aria-label='Copy']")
    ).toBeNull()
    expect(host.querySelector(".pi-work > summary")).toBeNull()
    expect(
      host.querySelector(".pi-log > .pi-progress:last-child")?.textContent
    ).toContain("Working ·")
    await act(async () =>
      push("x", {
        ...ready,
        messages: [
          { role: "user", text: "Check tasks", durationMs: 47000 },
          { role: "assistant", text: "Checking" },
          { role: "assistant", text: "", activity: call },
          { role: "assistant", text: "Done" },
        ],
      })
    )
    expect(host.querySelector(".pi-work[open]")).toBeNull()
    expect(host.querySelector(".pi-log > .pi-progress")).toBeNull()
    expect(
      host.querySelector(".pi-log > .pi-assistant button[aria-label='Copy']")
    ).toBeTruthy()
    expect(host.querySelector(".pi-work > summary")?.textContent).toBe(
      "Worked for 47s"
    )
    await click(".pi-work > summary")
    await click(".pi-calls summary")
    expect(
      host.querySelector(".pi-work[open] .pi-calls[open]")?.textContent
    ).toContain("tasks.eidos")
    await act(async () =>
      push("x", { type: "error", exited: true, message: "Worker exited" })
    )
    await click(".pi-error button")
    expect(piCommand).toHaveBeenLastCalledWith("x", { type: "open", id: "t" })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("only seeds new chats from recent defaults and isolates main and side chat choices", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const listeners = new Set<(space: string, event: PiEvent) => void>()
  const modes = new Map<string, "read" | "write" | "full">()
  vi.stubGlobal("eidosLite", {
    piSetAccess: async (
      _space: string,
      _channel: number,
      id: string,
      mode: "read" | "write" | "full"
    ) => {
      modes.set(id, mode)
      return true
    },
    piCommand: vi.fn(async () => {}),
    onPiEvent: (fn: (space: string, event: PiEvent) => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  const host = document.createElement("div"),
    side = document.createElement("div")
  document.body.append(host, side)
  const root = createRoot(host)
  const ready = (id: string, channel: number, turnModel?: string) =>
    act(async () => {
      for (const fn of listeners)
        fn("a", {
          type: "ready",
          access: modes.get(id ?? ""),
          channel,
          id,
          history: [],
          models: ["local/a", "local/b"],
          model: "local/b",
          messages: turnModel
            ? [
                { role: "user", text: "hello", turnModel },
                { role: "assistant", text: "hi" },
              ]
            : [],
        })
    })
  const model = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>(".pi-model")?.title
  const mode = (el: HTMLElement) =>
    el.querySelector(".pi-space-access")?.getAttribute("data-access")
  const click = (el: HTMLElement, selector: string) =>
    act(async () => el.querySelector<HTMLButtonElement>(selector)!.click())
  localStorage.setItem("eidos.pi.lastModel", "local/b")
  localStorage.setItem("eidos.pi.lastAccess.a", "write")
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="a"
          source={null}
          onClose={() => {}}
          sideChat={{
            id: "side",
            ids: new Set(["side"]),
            host: side,
            hide: vi.fn(),
            detach: vi.fn(),
          }}
        />
      )
    )
    await ready("existing", 0, "local/a")
    await ready("blank", 1)
    expect(model(host)).toBe("local/a")
    expect(mode(host)).toBe("read")
    expect(model(side)).toBe("local/b")
    expect(mode(side)).toBe("write")
    await click(side, ".pi-space-access")
    await click(side, '.pi-access-menu [data-access="read"]')
    await click(side, ".pi-model")
    await click(side, '.pi-model-row button[title="local/a"]')
    await click(host, ".pi-space-access")
    await click(host, '.pi-access-menu [data-access="write"]')
    await click(host, ".pi-model")
    await click(host, '.pi-model-row button[title="local/b"]')
    await ready("other", 0, "local/a")
    expect(mode(host)).toBe("read")
    expect(model(host)).toBe("local/a")
    await ready("existing", 0, "local/a")
    await ready("blank", 1)
    expect(model(host)).toBe("local/b")
    expect(mode(host)).toBe("write")
    expect(model(side)).toBe("local/a")
    expect(mode(side)).toBe("read")
    modes.set("fresh", "full")
    await ready("fresh", 0)
    expect(mode(host)).toBe("full")
    expect(mode(side)).toBe("read")
  } finally {
    await act(async () => root.unmount())
    host.remove()
    side.remove()
  }
})

it("updates the slash menu in an open session when skills change", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let emit!: (id: string, event: PiEvent) => void
  let refresh!: () => void
  let enabled = true
  vi.stubGlobal("eidosLite", {
    onPiEvent: (listener: typeof emit) => {
      emit = listener
      return () => {}
    },
    piCommand: async () => {},
    piSkills: async () => [
      { name: "brief", description: "Summarize", enabled },
    ],
    onPiSkillsChanged: (listener: typeof refresh) => {
      refresh = listener
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="a"
          source={null}
          dirtyPaths={[]}
          onClose={() => {}}
        />
      )
    )
    await act(async () =>
      emit("a", {
        type: "ready",
        id: "chat",
        history: [],
        messages: [],
        model: "local/text",
        models: ["local/text"],
      })
    )
    const input = host.querySelector<HTMLTextAreaElement>(
      ".pi-composer textarea"
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "/")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelector(".pi-commands")?.textContent).toContain("/brief")
    enabled = false
    await act(async () => refresh())
    expect(host.querySelector(".pi-commands")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("opens a skill-creator reply for review without writing it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let emit!: (id: string, event: PiEvent) => void
  const piSkills = vi.fn(async () => [])
  const open = vi.fn()
  vi.stubGlobal("eidosLite", {
    onPiEvent: (fn: typeof emit) => {
      emit = fn
      return () => {}
    },
    piSkills,
    piCommand: async () => {},
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  const source =
    "---\nname: recap\ndescription: Summarize\n---\nSummarize in three lines."
  const render = (skills: boolean) =>
    act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="a"
          source={null}
          onClose={() => {}}
          onSkills={open}
          route={
            skills
              ? { type: "agent", page: "skills" }
              : { type: "agent", sessionId: "chat" }
          }
        />
      )
    )
  try {
    await render(false)
    await act(async () =>
      emit("a", {
        type: "ready",
        id: "chat",
        history: [],
        messages: [
          { role: "user", text: "/pite:skill-creator recap" },
          { role: "assistant", text: "```skill\n" + source + "\n```" },
        ],
        models: [],
        skill: "pite:skill-creator",
      })
    )
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "Review skill")!
        .click()
    )
    expect(open).toHaveBeenCalledOnce()
    await render(true)
    expect(
      host.querySelector<HTMLTextAreaElement>(".agent-skills textarea")?.value
    ).toBe(source + "\n")
    expect(
      piSkills.mock.calls.every(
        (args) => !args.length || !Reflect.get(args, "0")
      )
    ).toBe(true)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("routes mentions and delegated tasks to live sessions without switching the active chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const listeners = new Set<(space: string, event: PiEvent) => void>()
  const emit = (event: PiEvent) => {
    for (const fn of listeners) fn("a", event)
  }
  const commands: PiCommand[] = []
  const history = [
    { id: "parent", title: "Main" },
    { id: "notes", title: "My notes" },
  ]
  const open = vi.fn()
  const inspect = vi.fn()
  vi.stubGlobal("eidosLite", {
    searchSpacePaths: async () => [
      { relativePath: "docs/paragraph.md", name: "paragraph.md", kind: "file" },
    ],
    onPiEvent: (fn: (space: string, event: PiEvent) => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    piCommand: async (_: string, cmd: PiCommand) => {
      commands.push(cmd)
      if (cmd.type === "open")
        emit({
          type: "ready",
          id: cmd.id ?? "child",
          channel: cmd.channel,
          history,
          models: ["test"],
          model: "test",
          messages: cmd.id ? [{ role: "user", text: "Main" }] : [],
        })
      if (cmd.type === "history")
        emit({
          type: "history",
          history,
          channel: cmd.channel,
          query: cmd.query,
          matches: [
            {
              sessionId: "notes",
              entryId: "e1",
              role: "assistant",
              snippet: "matched paragraph",
            },
          ],
        })
    },
  })
  const host = document.createElement("div"),
    sidebar = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="a"
          source={null}
          sessionHost={sidebar}
          route={{ type: "agent", sessionId: "parent" }}
          openReference={inspect}
          onNavigate={open}
          onClose={() => {}}
        />
      )
    )
    const input = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "Summarize @paragraph")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 230))
    })
    expect(host.querySelector(".pi-commands")?.textContent).toContain(
      "matched paragraph"
    )
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(".pi-commands button:last-child")!
        .click()
    )
    expect(input.value).toBe("Summarize ")
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "Summarize @paragraph")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-commands button")!.click()
    )
    expect(
      host.querySelector(".pi-composer .pi-references")?.textContent
    ).toContain("paragraph.md")
    expect(commands.some((c) => c.type === "send")).toBe(false)
    expect(
      host.querySelector(".pi-composer .pi-references")?.textContent
    ).toContain("@My notes")
    const drop = async (space: string) => {
      const data = new Map<string, string>()
      const dataTransfer = {
        get types() {
          return [...data.keys()]
        },
        setData: (k: string, v: string) => data.set(k, v),
        getData: (k: string) => data.get(k) ?? "",
      } as unknown as DataTransfer
      setSpacePathDragData(
        dataTransfer,
        "notes.md",
        ["notes.md", "docs/paragraph.md", "../escape"],
        space
      )
      await act(async () => {
        input.dispatchEvent(
          Object.assign(
            new Event("drop", { bubbles: true, cancelable: true }),
            { dataTransfer }
          )
        )
      })
    }
    await drop("other")
    expect(
      host.querySelectorAll(".pi-composer .pi-references>span")
    ).toHaveLength(2)
    await drop("a")
    expect(
      host.querySelectorAll(".pi-composer .pi-references>span")
    ).toHaveLength(3)
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    )
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-session-reference")!.click()
    )
    expect(open).toHaveBeenCalledWith("notes", false, "e1")
    expect(host.querySelector(".pi-composer .pi-references")).toBeNull()
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '.pi-user button[title="docs/paragraph.md"]'
        )!
        .click()
    )
    expect(inspect).toHaveBeenCalledWith({ path: "docs/paragraph.md" })
    expect(commands.find((c) => c.type === "send")).toMatchObject({
      text: expect.stringContaining("session:notes/e1"),
    })
    const assignment = {
      token: crypto.randomUUID(),
      from: "parent",
      message: "Check figures",
    }
    await act(async () => {
      emit({ type: "assignment", assignment })
      emit({ type: "assignment", assignment })
    })
    expect(commands.filter((c) => c.type === "accept")).toEqual([
      { type: "accept", channel: 1, token: assignment.token },
    ])
    expect(
      sidebar.querySelector('[title="Check figures"] .pi-spin')
    ).toBeTruthy()
    expect(open).toHaveBeenCalledTimes(1)
    await act(async () =>
      sidebar
        .querySelector<HTMLButtonElement>('[title="Check figures"]')!
        .click()
    )
    expect(open).toHaveBeenLastCalledWith("child")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("applies model, reasoning and access changes to the next queued turn only", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let emit!: (id: string, event: PiEvent) => void
  const commands: PiCommand[] = []
  vi.stubGlobal("eidosLite", {
    piSetAccess: async () => true,
    onPiEvent: (fn: typeof emit) => {
      emit = fn
      return () => {}
    },
    piCommand: async (_: string, command: PiCommand) => {
      commands.push(command)
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = (dirtyPaths: string[]) =>
    act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="a"
          dirtyPaths={dirtyPaths}
          source={{ kind: "metadata", name: "gpt.webp", size: 400 }}
          onClose={() => {}}
        />
      )
    )
  const ready = () =>
    act(async () =>
      emit("a", {
        type: "ready",
        id: "thread",
        history: [],
        messages: [],
        model: "local/text",
        models: ["local/text", "local/vision"],
        capabilities: {
          "local/text": { image: false, reasoning: false },
          "local/vision": {
            image: true,
            reasoning: true,
            levels: ["medium", "high"],
          },
        },
      })
    )
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
  const send = async (text: string) => {
    const input = host.querySelector<HTMLTextAreaElement>(
      ".pi-composer textarea"
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, text)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
  }
  try {
    await render([])
    await ready()
    await click(".pi-space-access")
    await click('.pi-access-menu [data-write="true"]')
    await send("first")
    await send("next")
    await act(async () => emit("a", { type: "reading", space: true }))
    await click(".pi-space-access")
    await click('.pi-access-menu [data-write="false"]')
    expect(host.querySelector(".pi-next-turn")?.textContent).toContain(
      "next turn"
    )
    await click(".pi-model")
    await click('.pi-model-row button[title="local/vision"]')
    await click(".pi-model")
    await setEffort(host, 1)
    await render(["draft.md"])
    expect(commands.at(-1)).toEqual({ type: "drafts", paths: ["draft.md"] })
    await send("guide")
    await click(".pi-queued:last-child .pi-steer")
    const steer = commands.at(-1)
    if (steer?.type !== "steer") throw Error("No steering")
    expect(steer.attachment?.kind).toBe("metadata")
    await act(async () =>
      emit("a", { type: "steered", id: steer.id, text: steer.text })
    )
    const turns = () => commands.filter((c) => c.type === "send")
    expect(turns()).toHaveLength(1)
    expect(turns()[0]).toMatchObject({
      model: "local/text",
      access: "write",
      text: "first",
    })
    await ready()
    expect(turns()[1]).toMatchObject({
      model: "local/vision",
      thinking: "high",
      access: "read",
      text: "next",
      attachment: { kind: "image" },
    })
    await click(".pi-space-access")
    await click('.pi-access-menu [data-write="true"]')
    await render(["next.md"])
    expect(commands.at(-1)?.type).toBe("send")
    await ready()
    await send("third")
    expect(turns()[2]).toMatchObject({
      access: "write",
      thinking: "high",
      model: "local/vision",
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("queues follow-ups, delivers Steer once, and pauses the queue on stop or failure", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let emit!: (id: string, event: PiEvent) => void
  const commands: PiCommand[] = []
  const activity = vi.fn()
  vi.stubGlobal("eidosLite", {
    piActivity: activity,
    onPiEvent: (fn: typeof emit) => {
      emit = fn
      return () => {}
    },
    piCommand: async (_: string, cmd: PiCommand) => {
      commands.push(cmd)
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  const event = (e: PiEvent) => act(async () => emit("a", e))
  const ready = (id = "one") =>
    event({
      type: "ready",
      id,
      model: "local/model",
      models: ["local/model"],
      history: [],
      messages: [],
    })
  const send = async (
    text: string,
    selector = ".pi-composer textarea",
    keys: KeyboardEventInit = {}
  ) => {
    const input = host.querySelector<HTMLTextAreaElement>(selector)!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, text)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...keys })
      )
    })
  }
  const sent = () =>
    commands.filter((c) => c.type === "send").map((c) => c.text)
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="a"
          source={{ kind: "text", name: "a.md", content: "draft" }}
          onClose={() => {}}
        />
      )
    )
    await ready()
    await send("start")
    const shortcut = async (text: string, keys: KeyboardEventInit) =>
      send(text, undefined, keys)
    await shortcut("composing", { ctrlKey: true, isComposing: true })
    await shortcut("newline", { shiftKey: true })
    await shortcut("repeat", { ctrlKey: true, repeat: true })
    expect(host.querySelector(".pi-queue")).toBeNull()
    await shortcut("direct", { ctrlKey: true })
    const direct = commands.at(-1)
    if (direct?.type !== "steer") throw Error("Expected Ctrl+Enter to steer")
    expect(direct.text).toBe("direct")
    await event({ type: "steered", id: direct.id, text: direct.text })
    vi.stubGlobal("navigator", { userAgent: "Macintosh" })
    await send("queued guide")
    await shortcut("", { metaKey: true })
    const queuedGuide = commands.at(-1)
    if (queuedGuide?.type !== "steer")
      throw Error("Expected Cmd+Enter to steer")
    expect(queuedGuide.text).toBe("queued guide")
    await event({ type: "steered", id: queuedGuide.id, text: queuedGuide.text })
    await send("second")
    await send("guide")
    await send("drop")
    await send("extra")
    expect(host.querySelectorAll(".pi-queued")).toHaveLength(3)
    await click(".pi-queue-heading button")
    expect(host.querySelectorAll(".pi-queued")).toHaveLength(4)
    await click('.pi-queued:last-child [aria-label="Remove"]')
    expect(sent()).toEqual(["start"])
    await click('.pi-queued:last-child button[aria-label="Remove"]')
    await shortcut("existing draft", { shiftKey: true })
    const composer = host.querySelector<HTMLTextAreaElement>(
      ".pi-composer textarea"
    )!
    await click('.pi-queued:first-child [aria-label="Queue actions"]')
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(".pi-queue-actions button")!
        .click()
    )
    expect(host.querySelector(".pi-queue textarea")).toBeNull()
    expect(document.activeElement).toBe(composer)
    expect(composer.value).toBe("second")
    expect(host.querySelector(".pi-edit-bar")?.textContent).toContain("a.md")
    await shortcut("discard", { shiftKey: true })
    await act(async () => {
      composer.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    expect(composer.value).toBe("existing draft")
    await click(".pi-queued:first-child .pi-queued-text")
    expect(composer.value).toBe("second")
    await send("edited")
    expect(composer.value).toBe("existing draft")
    expect(host.querySelector(".pi-queued:first-child")?.textContent).toContain(
      "edited"
    )
    expect(sent()).toEqual(["start"])
    await click(".pi-queued:last-child .pi-steer")
    const steer = commands.at(-1)
    if (steer?.type !== "steer") throw Error("Expected steering")
    expect(steer).toMatchObject({
      text: "guide",
      attachment: { name: "a.md", content: "draft" },
    })
    await event({ type: "steered", id: steer.id, text: steer.text })
    expect(host.querySelectorAll(".pi-queued")).toHaveLength(1)
    await click(".pi-queued-text")
    await shortcut("unfinished edit", { shiftKey: true })
    await ready()
    expect(sent()).toEqual(["start"])
    expect(composer.value).toBe("unfinished edit")
    await shortcut("edited", { shiftKey: true })
    await click(".pi-edit-bar button:last-child")
    expect(composer.value).toBe("existing draft")
    expect(sent()).toEqual(["start", "edited"])
    expect(
      commands.filter((c) => c.type === "send").at(-1)?.attachment
    ).toMatchObject({ name: "a.md", content: "draft" })
    expect(activity.mock.lastCall?.[2]).toMatchObject({
      session: "one",
      state: "running",
    })
    await send("paused")
    await click(".pi-send")
    await event({ type: "stopped" })
    await ready()
    expect(sent()).toEqual(["start", "edited"])
    await click(".pi-steer")
    await send("remaining")
    await event({ type: "error", message: "offline" })
    expect(sent()).toEqual(["start", "edited", "paused"])
    expect(activity.mock.lastCall?.[2]).toMatchObject({
      session: "one",
      state: "waiting",
    })
    expect(host.querySelector(".pi-queue")?.textContent).toContain("remaining")
    await ready("other")
    expect(host.querySelector(".pi-queue")).toBeNull()
    await ready()
    expect(host.querySelector(".pi-queue")?.textContent).toContain("remaining")
    expect(sent()).toEqual(["start", "edited", "paused"])
    await click(".pi-steer")
    await send("first follow-up")
    await send("second follow-up")
    const grip = host.querySelector<HTMLElement>(
      ".pi-queued:last-child .pi-queue-grip"
    )!
    const press = async (key: string) =>
      act(async () => {
        grip.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
        )
      })
    await press(" ")
    await press("ArrowUp")
    expect(
      host.querySelector(".pi-queued:first-child")?.getAttribute("data-insert")
    ).toBe("before")
    await press("Escape")
    expect(host.querySelector(".pi-queued:first-child")?.textContent).toContain(
      "first follow-up"
    )
    await press(" ")
    await press("ArrowUp")
    await ready()
    expect(sent().at(-1)).toBe("remaining")
    await press(" ")
    expect(sent().at(-1)).toBe("second follow-up")
    await ready()
    expect(sent().slice(-3)).toEqual([
      "remaining",
      "second follow-up",
      "first follow-up",
    ])
    expect(host.querySelector(".pi-queue")).toBeNull()
    await ready()
    expect(activity.mock.lastCall?.[2]).toMatchObject({
      session: "one",
      state: "done",
    })
    await send("cancel before dispatch")
    await click('[aria-label="Stop response"]')
    await event({ type: "stopped", beforeStart: true })
    expect(
      host.querySelector<HTMLTextAreaElement>(".pi-composer textarea")?.value
    ).toBe("cancel before dispatch")
    expect(host.querySelector('[aria-label="Stop response"]')).toBeNull()
    await ready()
    await send("long task")
    await send("waiting task")
    await shortcut("draft", { shiftKey: true })
    await event({
      type: "ready",
      id: "one",
      model: "local/model",
      models: ["local/model"],
      history: [],
      messages: [{ role: "user", text: "long task" }],
      truncated: true,
    })
    expect(sent().at(-1)).toBe("long task")
    expect(host.querySelector(".pi-error")?.textContent).toContain(
      "Output limit"
    )
    await click(".pi-error button")
    expect(sent().at(-1)).toContain("Continue the previous task")
    expect(composer.value).toBe("draft")
    await ready()
    expect(host.querySelector(".pi-error")).toBeNull()
    expect(host.querySelector(".pi-queue")?.textContent).toContain(
      "waiting task"
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("keeps the session list stable and routes concurrent turns, queues and stop by channel", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const listeners = new Set<(id: string, event: PiEvent) => void>()
  const commands: PiCommand[] = []
  vi.stubGlobal("eidosLite", {
    piCommand: async (_: string, cmd: PiCommand) => {
      commands.push(cmd)
    },
    onPiEvent: (fn: (id: string, event: PiEvent) => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  const host = document.createElement("div")
  const sidebar = document.createElement("div")
  document.body.append(host, sidebar)
  const root = createRoot(host)
  const push = (event: PiEvent) =>
    act(async () => {
      listeners.forEach((fn) => fn("parallel", event))
    })
  const ready = (id: string, channel: number, answer = "") =>
    push({
      type: "ready",
      channel,
      id,
      models: ["local/test"],
      model: "local/test",
      history: [
        { id: "a", title: "Alpha" },
        { id: "b", title: "Beta" },
      ],
      messages: [
        { role: "user", text: id === "a" ? "Alpha" : "Beta" },
        { role: "assistant", text: answer },
      ],
    })
  const click = (selector: string) =>
    act(async () => document.querySelector<HTMLElement>(selector)!.click())
  const send = async (value: string) => {
    const input = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
  }
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="parallel"
          sessionHost={sidebar}
          source={null}
          onClose={() => {}}
        />
      )
    )
    await ready("a", 0)
    const row = sidebar.querySelector('[title="Beta"]')
    await send("first")
    await send("later")
    await click('[title="Beta"]')
    expect(commands.at(-1)).toMatchObject({ type: "open", channel: 1, id: "b" })
    expect(host.textContent).toContain("first")
    await ready("b", 1)
    expect(sidebar.querySelector('[title="Beta"]')).toBe(row)
    expect(row?.getAttribute("aria-current")).toBe("page")
    expect(sidebar.querySelector('[title="Alpha"] .pi-spin')).toBeTruthy()
    await send("second")
    expect(
      commands.some(
        (c) => c.channel === 1 && c.type === "send" && c.text === "second"
      )
    ).toBe(true)
    await push({ channel: 0, type: "delta", text: "background reply" })
    await push({ channel: 1, type: "delta", text: "foreground reply" })
    expect(host.textContent).toContain("foreground reply")
    expect(host.textContent).not.toContain("background reply")
    await click('[title="Alpha"]')
    expect(host.textContent).toContain("background reply")
    expect(host.textContent).not.toContain("foreground reply")
    await click('[title="Beta"]')
    await ready("a", 0, "finished")
    expect(
      commands.some(
        (c) => !c.channel && c.type === "send" && c.text === "later"
      )
    ).toBe(true)
    expect(host.textContent).toContain("foreground reply")
    await click('[aria-label="Stop response"]')
    expect(commands.at(-1)).toMatchObject({ channel: 1, type: "stop" })
    expect(commands.filter((c) => c.type === "open")).toHaveLength(1)
    expect(commands.some((c) => c.type === "dispose")).toBe(false)
    await ready("b", 1, "stopped")
    await click(".pi-new")
    expect(commands.at(-1)).toMatchObject({
      channel: 1,
      type: "open",
      id: null,
    })
    await push({
      type: "ready",
      channel: 1,
      id: "c",
      models: ["local/test"],
      model: "local/test",
      history: [
        { id: "a", title: "Alpha" },
        { id: "b", title: "Beta" },
      ],
      messages: [],
    })
    await send("new conversation")
    await click('[title="Alpha"]')
    expect(
      sidebar.querySelector('[title="new conversation"] .pi-spin')
    ).toBeTruthy()
    await click('[title="new conversation"]')
    expect(host.textContent).toContain("new conversation")
    await ready("a", 0, "queue complete")
    await ready("c", 1, "complete")
    expect(
      sidebar.querySelector('[title="Alpha"] [data-state="unread"]')
    ).toBeTruthy()
    expect(commands.filter((c) => c.type === "dispose")).toEqual([
      { type: "dispose" },
    ])
    await click('[title="Alpha"]')
    await ready("a", 1, "queue complete")
    expect(sidebar.querySelector('[data-state="unread"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    sidebar.remove()
  }
})

it("organizes sessions per Space, restores archives and shares groups with history", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  const piCommand = vi.fn(async () => {})
  vi.stubGlobal("eidosLite", {
    piCommand,
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  const sidebar = document.createElement("div")
  document.body.append(host, sidebar)
  const root = createRoot(host)
  const render = async (space: string, full = true) => {
    await act(async () =>
      root.render(
        <AgentPanel
          key={space}
          visible
          spaceId={space}
          sessionHost={full ? sidebar : null}
          source={null}
          onClose={() => {}}
        />
      )
    )
    await act(async () =>
      push(space, {
        type: "ready",
        id: "a",
        model: "local/test",
        models: ["local/test"],
        messages: [{ role: "user", text: "Alpha" }],
        history: [
          { id: "a", title: "Alpha" },
          { id: "b", title: "Beta" },
          { id: "c", title: "Gamma" },
        ],
      })
    )
  }
  const click = (selector: string) =>
    act(async () => document.querySelector<HTMLElement>(selector)!.click())
  try {
    await render("first")
    await click('[aria-label="Pin session · Beta"]')
    expect(sidebar.querySelector("[data-group=pinned]")?.textContent).toContain(
      "Beta"
    )
    await click('[aria-label="Unpin session · Beta"]')
    expect(sidebar.querySelector("[data-group=pinned]")).toBeNull()
    await click('[aria-label="Pin session · Beta"]')
    await click('[aria-label="Archive session · Gamma"]')
    expect(sidebar.textContent).not.toContain("Gamma")
    await render("other")
    expect(sidebar.querySelector("[data-group=pinned]")).toBeNull()
    expect(sidebar.textContent).toContain("Gamma")
    await render("first", false)
    expect(piCommand).toHaveBeenLastCalledWith("first", {
      type: "start",
      archived: ["c"],
    })
    await click('[aria-label="Chat history"]')
    expect(host.querySelector("[data-group=pinned]")?.textContent).toContain(
      "Beta"
    )
    await click("[data-group=archived] .pi-session-section")
    await click('[aria-label="Restore session · Gamma"]')
    expect(host.querySelector("[data-group=recent]")?.textContent).toContain(
      "Gamma"
    )
    await click('[aria-label="Archive session · Alpha"]')
    expect(piCommand).toHaveBeenLastCalledWith("first", {
      type: "open",
      id: "b",
    })
    await act(async () =>
      push("first", {
        type: "ready",
        id: "b",
        models: [],
        messages: [],
        history: [
          { id: "a", title: "Alpha" },
          { id: "b", title: "Beta" },
          { id: "c", title: "Gamma" },
        ],
      })
    )
    await click('[aria-label="Chat history"]')
    await click('[aria-label="Archive session · Gamma"]')
    await click(".pi-empty-archive")
    expect(piCommand).toHaveBeenLastCalledWith("first", {
      type: "delete-archived",
      ids: ["c", "a"],
      channel: 0,
    })
    await act(async () =>
      push("first", { type: "archive-result", deleted: [], failed: false })
    )
    expect(host.querySelector("[data-group=archived]")).toBeTruthy()
    localStorage.setItem("eidos.pi.bookmarks.first.c", "[]")
    await click(".pi-empty-archive")
    await act(async () =>
      push("first", { type: "archive-result", deleted: ["c"], failed: true })
    )
    expect(localStorage.getItem("eidos.pi.bookmarks.first.c")).toBeNull()
    expect(host.querySelector("[role=alert]")).toBeTruthy()
    await click("[data-group=archived] .pi-session-section")
    await click('[title="Alpha"]')
    await act(async () =>
      push("first", {
        type: "ready",
        id: "a",
        models: [],
        messages: [{ role: "user", text: "Alpha" }],
        history: [
          { id: "a", title: "Alpha" },
          { id: "b", title: "Beta" },
        ],
      })
    )
    await click('[aria-label="Chat history"]')
    await click(".pi-empty-archive")
    expect(piCommand).toHaveBeenLastCalledWith("first", {
      type: "delete-archived",
      ids: ["a"],
      channel: 0,
    })
    await act(async () =>
      push("first", { type: "archive-result", deleted: ["a"], failed: false })
    )
    expect(piCommand).toHaveBeenCalledWith("first", {
      type: "open",
      id: "b",
      channel: 1,
    })
    await act(async () =>
      push("first", {
        type: "ready",
        channel: 1,
        id: "b",
        models: [],
        messages: [],
        history: [{ id: "b", title: "Beta" }],
      })
    )
    await click('[aria-label="Chat history"]')
    expect(host.querySelector("[data-group=archived]")).toBeNull()
    expect(host.querySelector("[data-group=pinned]")?.textContent).toContain(
      "Beta"
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
    sidebar.remove()
  }
})

it("windows long transcripts and flushes the live tail on interruption", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  vi.stubGlobal("eidosLite", {
    piCommand: vi.fn(async () => {}),
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <AgentPanel visible spaceId="a" source={null} onClose={() => {}} />
      )
    )
    const messages = Array.from({ length: 100 }, (_, i) => [
      { role: "user" as const, text: String(i), entryId: "q" + i },
      { role: "assistant" as const, text: "answer", entryId: "a" + i },
    ]).flat()
    await act(async () =>
      push("a", { type: "ready", id: "one", history: [], models: [], messages })
    )
    expect(host.querySelectorAll(".pi-log article").length).toBeLessThan(30)
    expect(host.querySelectorAll(".pi-turn-rail button")).toHaveLength(100)
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[data-chat-entry="q99"] [aria-label="Edit message"]'
        )!
        .click()
    )
    expect(
      host.querySelector<HTMLTextAreaElement>(".pi-sent-edit textarea")?.value
    ).toBe("99")
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(".pi-sent-edit .pi-edit-bar button")!
        .click()
    )
    await act(async () => push("a", { type: "delta", text: " one" }))
    await act(async () => {
      push("a", { type: "delta", text: " two" })
      push("a", { type: "error", message: "interrupted" })
    })
    expect(
      host.querySelector('[data-chat-entry="a99"]')?.textContent
    ).toContain("answer one two")
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("edits a sent prompt in place without replacing the composer draft or removing history before acceptance", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (space: string, event: PiEvent) => void
  const piCommand = vi.fn(async () => {})
  vi.stubGlobal("eidosLite", {
    piCommand,
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
  const type = (input: HTMLTextAreaElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  const edit = 'button[aria-label="Edit message"]'
  const refs = '\n\n[Space references]\n[{"path":"notes.md"}]'
  try {
    await act(async () =>
      root.render(
        <AgentPanel visible spaceId="a" source={null} onClose={() => {}} />
      )
    )
    await act(async () =>
      push("a", {
        type: "ready",
        id: "chat",
        history: [],
        models: ["local/test"],
        model: "local/test",
        messages: [
          { role: "user", entryId: "original", text: "First" + refs },
          {
            role: "assistant",
            text: "",
            activity: {
              id: "tool",
              name: "write",
              status: "done",
              target: "a.md",
              action: "",
            },
          },
          { role: "assistant", text: "Old answer" },
          { role: "user", entryId: "later", text: "Later question" },
        ],
      })
    )
    const composer = host.querySelector("textarea")!
    await type(composer, "Unsent draft")
    await click(edit)
    expect(document.activeElement).toBe(
      host.querySelector(".pi-sent-edit textarea")
    )
    expect(host.querySelector(".pi-sent-edit")?.textContent).toContain(
      "won’t undo file changes"
    )
    await click(".pi-sent-edit .pi-edit-bar button")
    expect(host.textContent).toContain("Old answer")
    await click(edit)
    await type(host.querySelector(".pi-sent-edit textarea")!, "Revised")
    await click(".pi-sent-edit .pi-edit-bar button:last-child")
    expect(piCommand).toHaveBeenLastCalledWith(
      "a",
      expect.objectContaining({
        type: "send",
        sessionId: "chat",
        editEntryId: "original",
        text: "Revised" + refs,
      })
    )
    expect(host.textContent).toContain("Later question")
    await act(async () =>
      push("a", { type: "error", message: "Model unavailable" })
    )
    expect(
      host.querySelector<HTMLTextAreaElement>(".pi-sent-edit textarea")?.value
    ).toBe("Revised")
    expect(host.textContent).toContain("Later question")
    await click(".pi-sent-edit .pi-edit-bar button:last-child")
    await act(async () =>
      push("a", { type: "turn-model", model: "local/test" })
    )
    expect(host.textContent).toContain("Revised")
    expect(host.textContent).not.toContain("Old answer")
    expect(host.textContent).not.toContain("Later question")
    expect(composer.value).toBe("Unsent draft")
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("previews turns, jumps without following new output, and keeps bookmarks scoped to the chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  vi.stubGlobal("eidosLite", {
    piCommand: vi.fn(async () => {}),
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const ready = (id: string) =>
    act(async () =>
      push("a", {
        type: "ready",
        id,
        models: [],
        history: [],
        messages: [
          { role: "user", entryId: "p1", text: "First" },
          { role: "assistant", text: "Progress" },
          { role: "assistant", text: "First answer" },
          { role: "user", entryId: "p2", text: "Second" },
          { role: "assistant", text: "Second answer" },
        ],
      })
    )
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  const preview = () =>
    act(async () =>
      host.querySelector<HTMLElement>(".pi-turn-rail button")!.focus()
    )
  try {
    await act(async () =>
      root.render(
        <AgentPanel visible spaceId="a" source={null} onClose={() => {}} />
      )
    )
    await ready("one")
    expect(host.querySelectorAll(".pi-turn-rail button")).toHaveLength(2)
    expect(host.querySelector(".pi-turn-rail [data-distance]")).toBeNull()
    await preview()
    expect(host.querySelector(".pi-turn-rail [data-distance='0']")).toBeTruthy()
    expect(host.querySelector(".pi-turn-preview small")?.textContent).toBe(
      "First answer"
    )
    await click(".pi-turn-preview .icon-button")
    expect(
      host.querySelector("[data-marked=true]")?.getAttribute("aria-label")
    ).toContain("First")
    const log = host.querySelector<HTMLElement>(".pi-log")!
    Object.defineProperties(log, {
      scrollHeight: { value: 1300 },
      clientHeight: { value: 300 },
    })
    Object.defineProperty(host.querySelector(".pi-user")!, "offsetTop", {
      value: 60,
    })
    await click(".pi-turn-excerpt")
    await act(async () => {
      log.dispatchEvent(new Event("scroll"))
      push("a", { type: "delta", text: " continues" })
    })
    expect(log.scrollTop).toBe(36)
    expect(host.querySelector(".pi-latest")?.getAttribute("data-new")).toBe(
      "true"
    )
    await ready("two")
    expect(host.querySelector("[data-marked=true]")).toBeNull()
    await ready("one")
    expect(log.scrollTop).toBe(36)
    await act(async () => {
      log.dispatchEvent(new Event("scroll"))
    })
    await click(".pi-latest")
    expect(log.scrollTop).toBe(1300)
    expect(host.querySelector("[data-marked=true]")).toBeTruthy()
    await preview()
    await click(".pi-turn-preview .icon-button")
    expect(host.querySelector("[data-marked=true]")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})
it("captures bounded editor context using the active table's runtime", async () => {
  const callRuntime = vi.fn(async () => ({
    total: 130,
    rows: [{ _id: "r1", c1: 123n, extra: "private" }],
  }))
  vi.stubGlobal("eidosLite", { callRuntime })
  const sample = await captureAttachment({
    kind: "table",
    file: {
      tableId: "contacts",
      relativePath: "work.eidos",
      sessionId: "s1",
      snapshot: {
        tables: [
          {
            table: { id: "contacts", name: "Contacts" },
            fields: [{ name: "Count", tableColumnName: "c1" }],
          },
        ],
      } as EidosFileSnapshot,
    },
  })
  expect(callRuntime).toHaveBeenCalledWith("s1", "getPage", [
    "contacts",
    0,
    20,
    {},
  ])
  expect(sample.tableName).toBe("Contacts")
  expect(JSON.parse(sample.content)).toEqual({
    table: "Contacts",
    total: 130,
    columns: ["Count"],
    rowIds: ["r1"],
    rows: [["123"]],
  })
  expect(
    (
      await captureAttachment({
        kind: "text",
        name: "x",
        content: "a".repeat(30000),
      })
    ).content
  ).toHaveLength(24000)
})
it("starts the marketplace plugin skill in a focused draft without sending", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const commands: PiCommand[] = []
  vi.stubGlobal("eidosLite", {
    onPiEvent: () => () => {},
    piCommand: async (_: string, command: PiCommand) => {
      commands.push(command)
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="s"
          route={{ type: "agent", sessionId: null }}
          startingSkill="pite:plugin"
          source={null}
          onClose={() => {}}
        />
      )
    )
    const input = host.querySelector("textarea")!
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe("/pite:plugin ")
    expect(commands.map((c) => c.type)).toEqual(["open"])
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("retains drafts across panel switches and ignores updates from another Space", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (id: string, event: PiEvent) => void
  const off = vi.fn()
  const piCommand = vi.fn(async () => {})
  const piSetAccess = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true)
  vi.stubGlobal("eidosLite", {
    piCommand,
    piSetAccess,
    onPiEvent: (listener: typeof push) => {
      push = listener
      return off
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const sidebar = document.createElement("div")
  const panel = (visible: boolean, full = false) => (
    <AgentPanel
      sessionHost={full ? sidebar : null}
      visible={visible}
      spaceId="a"
      source={null}
      onClose={() => {}}
    />
  )
  try {
    await act(async () => root.render(panel(true)))
    const input = host.querySelector("textarea")!
    expect(document.activeElement).toBe(input)
    expect(
      host.querySelector(".pi-space-access")?.getAttribute("data-write")
    ).toBe("false")
    await act(async () => {
      push("a", {
        type: "ready",
        history: [{ id: "one", title: "Weekly notes", modified: 1 }],
        id: "one",
        models: ["local/fixture"],
        messages: [],
      })
      push("b", { type: "delta", text: "secret" })
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "My draft")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const selectFull = async () => {
      await act(async () =>
        host.querySelector<HTMLButtonElement>(".pi-space-access")!.click()
      )
      const menu = host.querySelector(".pi-access-menu")!
      expect(menu.classList.contains("pi-commands")).toBe(false)
      expect(menu.querySelector("details")).toBeNull()
      expect(menu.querySelectorAll("button small")).toHaveLength(3)
      await act(async () =>
        host
          .querySelector<HTMLButtonElement>(
            '.pi-access-menu [data-access="full"]'
          )!
          .click()
      )
    }
    await selectFull()
    expect(
      host.querySelector(".pi-space-access")?.getAttribute("data-access")
    ).toBe("read")
    await selectFull()
    expect(
      host.querySelector(".pi-space-access")?.getAttribute("data-access")
    ).toBe("full")
    expect(piSetAccess).toHaveBeenCalledWith("a", 0, "one", "full")
    expect(localStorage.getItem("eidos.pi.lastAccess.a")).not.toBe("full")
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-space-access")!.click()
    )
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          ".pi-access-menu [data-access='write']"
        )!
        .click()
    )
    await act(async () => root.render(panel(false)))
    await act(async () => root.render(panel(true, true)))
    expect(sidebar.textContent).toContain("Weekly notes")
    expect(host.querySelector(".pi-main textarea")).toBe(input)
    expect(
      host.querySelector(".pi-space-access")?.getAttribute("data-write")
    ).toBe("true")
    expect(input.value).toBe("My draft")
    await act(async () => root.render(panel(true)))
    expect(sidebar.childElementCount).toBe(0)
    expect(input.value).toBe("My draft")
    expect(host.textContent).not.toContain("secret")
    await act(async () => push("a", { type: "stopped" }))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector('[role="status"]')).toBeTruthy()
    expect(piCommand).toHaveBeenCalledTimes(1)
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "/")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelector(".pi-commands")?.textContent).toContain(
      "/pite:plugin"
    )
    expect(host.querySelector(".pi-commands")?.textContent).toContain(
      "/pite:eidos"
    )
    expect(host.querySelector(".pi-commands")?.textContent).toContain(
      "/pite:skill-creator"
    )
    expect(host.querySelector(".pi-commands")?.textContent).toContain(
      "/pite:xmeta"
    )
    expect(host.querySelector(".pi-commands")?.textContent).not.toContain(
      "/lite:"
    )
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
      )
    })
    expect(input.value).toBe("/pite:plugin ")
    expect(piCommand).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
  // The panel listens for cross-session deliveries independently of its active worker.
  expect(off).toHaveBeenCalledTimes(2)
  expect(piCommand).toHaveBeenLastCalledWith("a", { type: "dispose" })
})
it("follows the editor before sending and leaves background files out of Sessions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (space: string, event: PiEvent) => void
  const piCommand = vi.fn(async () => {})
  vi.stubGlobal("eidosLite", {
    piCommand,
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const nav = document.createElement("div")
  const render = (name: string, full = false) =>
    act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="test"
          sessionHost={full ? nav : null}
          source={
            name.endsWith(".webp")
              ? { kind: "metadata", name, size: 54314 }
              : { kind: "text", name, content: "draft of " + name }
          }
          onClose={() => {}}
        />
      )
    )
  const ready = (vision = false) =>
    act(async () =>
      push("test", {
        type: "ready",
        models: ["local/test"],
        capabilities: { "local/test": { image: vision, reasoning: false } },
        model: "local/test",
        messages: [],
        history: [],
        id: "chat",
      })
    )
  const send = async () => {
    const input = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "Summarize this")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-send")!.click()
    )
  }
  try {
    await render("notes/first.md")
    await ready()
    expect(host.querySelector(".pi-current-file")?.textContent).toBe("first.md")
    await render("second.md")
    expect(host.querySelector(".pi-current-file")?.textContent).toBe(
      "second.md"
    )
    await send()
    expect(piCommand).toHaveBeenLastCalledWith(
      "test",
      expect.objectContaining({
        attachment: {
          kind: "text",
          name: "second.md",
          content: "draft of second.md",
        },
      })
    )
    await ready()
    await render("assets/gpt.webp")
    expect(host.querySelector(".pi-current-file")?.textContent).toContain(
      "Text model"
    )
    await ready(true)
    expect(host.querySelector(".pi-current-file")?.textContent).toContain(
      "Image included"
    )
    await send()
    expect(piCommand).toHaveBeenLastCalledWith(
      "test",
      expect.objectContaining({
        access: "read",
        attachment: expect.objectContaining({
          kind: "image",
          name: "assets/gpt.webp",
        }),
      })
    )
    await ready(true)
    await render("assets/gpt.webp", true)
    expect(host.querySelector(".pi-current-file")).toBeNull()
    const paste = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(paste, "clipboardData", {
      value: { files: [new File(["abc"], "paste.png", { type: "image/png" })] },
    })
    await act(async () => {
      host.querySelector(".pi-composer textarea")!.dispatchEvent(paste)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(paste.defaultPrevented).toBe(true)
    expect(host.querySelector(".pi-pictures img")?.getAttribute("src")).toBe(
      "data:image/png;base64,YWJj"
    )
    await send()
    expect(host.querySelector(".pi-pictures")).toBeNull()
    expect(piCommand).toHaveBeenLastCalledWith(
      "test",
      expect.objectContaining({
        attachment: undefined,
        images: [{ type: "image", mimeType: "image/png", data: "YWJj" }],
      })
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
it("keeps favorites global and isolates pending model and mode choices by session", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let push!: (space: string, event: PiEvent) => void
  const modes = new Map<string, "read" | "write" | "full">()
  vi.stubGlobal("eidosLite", {
    piSetAccess: async (
      _space: string,
      _channel: number,
      id: string,
      mode: "read" | "write" | "full"
    ) => {
      modes.set(id, mode)
      return true
    },
    piCommand: vi.fn(async () => {}),
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = (readOnly = false) =>
    act(async () =>
      root.render(
        <AgentPanel
          visible
          spaceId="a"
          readOnly={readOnly}
          source={null}
          onClose={() => {}}
        />
      )
    )
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
  const ready = (
    id: string | null,
    models = ["one/fast", "two/fast", "one/pro"]
  ) =>
    act(async () =>
      push("a", {
        type: "ready",
        access: modes.get(id ?? ""),
        id,
        models,
        capabilities: {
          "one/fast": { image: false, reasoning: false },
          "two/fast": { image: true, reasoning: true },
          "one/pro": {
            image: false,
            reasoning: true,
            levels: ["medium", "high"],
          },
        },
        model: "one/fast",
        history: [],
        messages: [{ role: "user", text: "hello" }],
      })
    )
  const selected = () =>
    host.querySelector<HTMLButtonElement>(".pi-model")!.title
  const access = () =>
    host.querySelector(".pi-space-access")?.getAttribute("data-write")
  try {
    await render()
    await ready("old")
    expect(host.querySelector(".pi-effort")).toBeNull()
    expect(access()).toBe("false")
    await click(".pi-space-access")
    const hint = (mode: string) =>
      host.querySelector(`.pi-access-menu [data-access='${mode}'] small`)
        ?.textContent
    expect(hint("read")).toContain("Search and read")
    expect(hint("write")).toContain("Manage files and edit tables")
    expect(hint("full")).toContain("outside this Space")
    await click(".pi-access-menu [data-access='write']")
    await ready("old")
    expect(access()).toBe("true")
    await click(".pi-model")
    expect(host.querySelector(".pi-model .model-provider-icon")).toBeTruthy()
    expect(
      host.querySelectorAll(".pi-model-row .model-provider-icon")
    ).toHaveLength(3)
    expect(host.querySelectorAll(".pi-model-row")).toHaveLength(3)
    const icons = (id: string) =>
      Array.from(
        host.querySelectorAll(
          `.pi-model-row button[title="${id}"] [role="img"]`
        ),
        (icon) => icon.getAttribute("aria-label")
      )
    expect(icons("one/fast")).toEqual(["Text input only"])
    expect(icons("two/fast")).toEqual([
      "Supports reasoning",
      "Text and image input",
    ])
    expect(icons("one/pro")).toEqual(["Supports reasoning", "Text input only"])
    await click(".pi-model-row:nth-child(2) .icon-button")
    expect(selected()).toBe("one/fast")
    await click('.pi-model-row button[title="one/pro"]')
    await click(".pi-model")
    expect(
      host.querySelector(".pi-effort-model .model-provider-icon")
    ).toBeTruthy()
    expect(host.querySelector(".pi-models")).toBeNull()
    expect(
      host.querySelector(".pi-level-track input")?.getAttribute("max")
    ).toBe("1")
    await setEffort(host, 1)
    expect(host.querySelector(".pi-effort")?.textContent).toBe("High")
    await click(".pi-effort-head button")
    expect(host.querySelector(".pi-effort")?.textContent).toBe("Medium")
    await setEffort(host, 1)
    await ready("new")
    expect(selected()).toBe("one/fast")
    expect(access()).toBe("false")
    await act(async () => root.render(null))
    await render(true)
    await ready("locked")
    expect(access()).toBe("false")
    await click(".pi-space-access")
    expect(
      host.querySelector<HTMLButtonElement>(
        ".pi-access-menu [data-access='write']"
      )?.disabled
    ).toBe(true)
    await act(async () => root.render(null))
    await render()
    await ready("old")
    expect(selected()).toBe("one/pro")
    expect(host.querySelector(".pi-effort")?.textContent).toBe("High")
    expect(access()).toBe("true")
    await click(".pi-space-access")
    await click(".pi-access-menu [data-access='read']")
    await act(async () => root.render(null))
    await render()
    await ready("new")
    expect(access()).toBe("false")
    expect(selected()).toBe("one/fast")
    await click(".pi-model")
    expect(host.querySelectorAll(".pi-model-row")).toHaveLength(1)
    expect(icons("two/fast")).toEqual([
      "Supports reasoning",
      "Text and image input",
    ])
    expect(
      host.querySelector('.pi-model-row button[title="two/fast"]')
    ).toBeTruthy()
    await click(".pi-model-row .icon-button")
    expect(host.querySelectorAll(".pi-model-row")).toHaveLength(0)
    await click(".pi-model-lists button:last-child")
    expect(host.querySelectorAll(".pi-model-row")).toHaveLength(3)
    await ready("old", ["one/fast"])
    expect(selected()).toBe("Choose model")
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("preserves a space-less skillDraft command without creating a bogus skillContext annotation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let emit!: (id: string, event: PiEvent) => void
  const channels = new Set<number>()
  vi.stubGlobal("eidosLite", {
    piActivity: vi.fn(),
    onPiEvent: (fn: typeof emit) => {
      emit = fn
      return () => {}
    },
    piCommand: async (_: string, cmd: PiCommand) => {
      if (cmd.channel !== undefined) channels.add(cmd.channel)
    },
  })
  const host = document.createElement("div")
  const side = document.createElement("div")
  document.body.append(host, side)
  const root = createRoot(host)
  const onConsumed = vi.fn()
  try {
    await act(async () =>
      root.render(
        <AgentPanel
          visible={false}
          spaceId="a"
          source={null}
          incoming={[]}
          skillDraft="/plugin:demo:run"
          onConsumed={onConsumed}
          onClose={() => {}}
          sideChat={{
            id: "side",
            ids: new Set(["side"]),
            host: side,
            hide: vi.fn(),
            detach: vi.fn(),
          }}
        />
      )
    )
    for (const channel of channels)
      await act(async () =>
        emit("a", {
          type: "ready",
          channel,
          id: "s1",
          model: "local/model",
          models: ["local/model"],
          history: [],
          messages: [],
        })
      )
    expect(onConsumed).toHaveBeenCalledTimes(1)
    expect(
      side.querySelector<HTMLTextAreaElement>(".pi-composer textarea")?.value
    ).toBe("/plugin:demo:run ")
    expect(side.querySelector(".pi-notes")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    side.remove()
    vi.unstubAllGlobals()
  }
})
