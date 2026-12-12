// @vitest-environment jsdom
import { act, createRef } from "react"
import { createRoot } from "react-dom/client"
import { DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS } from "../shared/keyboard-shortcuts"
import { WorkspaceHeading, WorkspaceSearchActions } from "./workspace-heading"

vi.mock("./i18n", () => ({
  useEidosLiteI18n: () => ({ t: (text: string) => text }),
}))

it("delegates Space context to the shared root menu and closes the separate plus menu", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement("div")
  const root = createRoot(host)
  const context = vi.fn()
  try {
    await act(async () =>
      root.render(
        <WorkspaceHeading
          name="Space"
          path="/Space"
          searching={false}
          searchRef={createRef<HTMLButtonElement>()}
          shortcut=""
          onSearch={vi.fn()}
          onBack={vi.fn()}
          query=""
          onQueryChange={vi.fn()}
          focusToken={0}
          actions={[]}
          onRootContextMenu={context}
        />
      )
    )
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Create"]')!.click()
    )
    expect(host.querySelector('[role="group"]')).not.toBeNull()
    await act(async () => {
      host.querySelector(".space-heading")!.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 42,
          clientY: 85,
        })
      )
    })
    expect(context).toHaveBeenCalledExactlyOnceWith(42, 85)
    expect(host.querySelector('[role="group"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})

it("navigates each folder breadcrumb and marks the current location", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement("div")
  const root = createRoot(host)
  const navigate = vi.fn()
  try {
    await act(async () =>
      root.render(
        <WorkspaceHeading
          name="Space"
          path="/Space"
          directory="project/docs"
          onNavigateDirectory={navigate}
          searching={false}
          searchRef={createRef<HTMLButtonElement>()}
          shortcut=""
          onSearch={vi.fn()}
          onBack={vi.fn()}
          query=""
          onQueryChange={vi.fn()}
          focusToken={0}
          actions={[]}
        />
      )
    )
    const buttons = host.querySelectorAll<HTMLButtonElement>("nav button")
    expect([...buttons].map((button) => button.textContent)).toEqual([
      "Space",
      "project",
      "docs",
    ])
    expect(buttons[2]!.getAttribute("aria-current")).toBe("location")
    for (const button of buttons) await act(async () => button.click())
    expect(navigate.mock.calls).toEqual([[null], ["project"], ["project/docs"]])
  } finally {
    await act(async () => root.unmount())
  }
})

it("keeps the heading management action distinct from the shared root context entry", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const manage = vi.fn()
  const context = vi.fn()
  const props = {
    name: "Space",
    path: "/Space",
    searching: false,
    searchRef: createRef<HTMLButtonElement>(),
    shortcut: "",
    onSearch: vi.fn(),
    onBack: vi.fn(),
    query: "",
    onQueryChange: vi.fn(),
    focusToken: 0,
    actions: [],
    onManageFiles: manage,
    onRootContextMenu: context,
  }
  try {
    await act(async () => root.render(<WorkspaceHeading {...props} />))
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Manage files"]')!
        .click()
    )
    expect(manage).toHaveBeenCalledOnce()
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Create"]')!.click()
    )
    expect(host.querySelector('[role="group"]')?.textContent).not.toContain(
      "Manage files"
    )
    await act(async () =>
      host
        .querySelector(".space-heading")!
        .dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
        )
    )
    expect(context).toHaveBeenCalledOnce()
    expect(manage).toHaveBeenCalledOnce()
    expect(host.querySelector('[role="group"]')).toBeNull()
    await act(async () =>
      root.render(<WorkspaceHeading {...props} navigationDisabled />)
    )
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="Manage files"]')!
        .disabled
    ).toBe(true)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("shows clickable Space search modes with platform and customized shortcuts", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement("div")
  const root = createRoot(host)
  const open = vi.fn()
  try {
    await act(async () =>
      root.render(
        <WorkspaceSearchActions
          macos
          keyboardShortcuts={DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS}
          disabled={false}
          onOpen={open}
        />
      )
    )
    const [text, files] = host.querySelectorAll("button")
    expect(text!.querySelector("kbd")?.textContent).toBe("⌘⇧F")
    expect(files!.querySelector("kbd")?.textContent).toBe("⌘P")
    await act(async () => {
      text!.click()
      files!.click()
    })
    expect(open.mock.calls).toEqual([["text"], ["name"]])
    await act(async () =>
      root.render(
        <WorkspaceSearchActions
          macos={false}
          keyboardShortcuts={{
            ...DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
            "search-space-text": "Mod+Alt+S",
            "quick-open": null,
          }}
          disabled
          onOpen={open}
        />
      )
    )
    expect(text!.querySelector("kbd")?.textContent).toBe("Ctrl+Alt+S")
    expect(text!.getAttribute("aria-keyshortcuts")).toBe("Control+Alt+S")
    expect(files!.querySelector("kbd")).toBeNull()
    expect(files!.hasAttribute("aria-keyshortcuts")).toBe(false)
    expect(text!.disabled).toBe(true)
  } finally {
    await act(async () => root.unmount())
  }
})

it("opens heading actions, dismisses outside or with Escape, and switches to a back entry", async () => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const search = vi.fn()
  const back = vi.fn()
  const run = vi.fn()
  const props = {
    query: "saved query",
    onQueryChange: vi.fn(),
    focusToken: 0,
    name: "Space",
    path: "/Space",
    searching: false,
    searchRef: createRef<HTMLButtonElement>(),
    shortcut: "⌘⇧F",
    onSearch: search,
    onBack: back,
    actions: [
      { label: "New file", icon: null, run },
      { label: "Disabled", icon: null, run, disabled: true },
    ],
  }
  const click = async (label: string) =>
    act(async () =>
      host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()
    )
  try {
    await act(async () => root.render(<WorkspaceHeading {...props} />))
    await click("Filter tree by name")
    expect(search).toHaveBeenCalledOnce()
    await click("Create")
    expect(host.querySelectorAll('[role="group"] button')).toHaveLength(2)
    expect(
      host.querySelector<HTMLButtonElement>('[role="group"] button:last-child')!
        .disabled
    ).toBe(true)
    await act(async () =>
      host
        .querySelector('[role="group"]')!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
    )
    expect(host.querySelector('[role="group"]')).toBeNull()
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Create")
    await click("Create")
    await act(async () =>
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    )
    expect(host.querySelector('[role="group"]')).toBeNull()
    await click("Create")
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role="group"] button')!.click()
    )
    expect(run).toHaveBeenCalledOnce()
    expect(host.querySelector('[role="group"]')).toBeNull()
    await act(async () =>
      root.render(<WorkspaceHeading {...props} searching />)
    )
    expect(
      host.querySelector('button[aria-label="Filter tree by name"]')
    ).toBeNull()
    const input = host.querySelector("input")!
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe("saved query")
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          isComposing: true,
        })
      )
    )
    expect(back).not.toHaveBeenCalled()
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    )
    expect(back).toHaveBeenCalledOnce()
    back.mockClear()
    await click("Close search")
    expect(back).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
