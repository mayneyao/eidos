// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { ComponentProps } from "react"
import { AgentPanel } from "./index"

const panelState = vi.hoisted(() => ({ failImport: true, accesses: 0 }))

vi.mock("../i18n", () => ({
  useEidosLiteI18n: () => ({ t: (message: string) => message }),
}))
vi.mock("./agent-panel", () => {
  const RealAgentPanel = () => <p>Real agent panel</p>
  return Object.defineProperty({}, "AgentPanel", {
    enumerable: true,
    get() {
      panelState.accesses += 1
      if (panelState.failImport)
        throw new Error(
          "504 Outdated Optimize Dep: Failed to fetch dynamically imported module: .../agent-panel.tsx"
        )
      return RealAgentPanel
    },
  })
})

const flush = () =>
  act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })

afterEach(() => {
  panelState.failImport = true
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it("keeps the workspace mounted when the lazy agent panel import fails, and Retry recovers it without remounting siblings", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const onClose = vi.fn()
  const sessionHost = document.createElement("div")
  const props = {
    spaceId: "space-1",
    visible: true,
    source: null,
    onClose,
    sessionHost,
  } as unknown as ComponentProps<typeof AgentPanel>
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const buttonByText = (text: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === text
    )!
  function Tree() {
    const [count, setCount] = useState(0)
    return (
      <nav data-testid="file-tree">
        <span>Folder tree {count}</span>
        <button type="button" onClick={() => setCount((value) => value + 1)}>
          Expand folder
        </button>
      </nav>
    )
  }
  try {
    await act(async () =>
      root.render(
        <>
          <Tree />
          <AgentPanel {...props} />
        </>
      )
    )
    await act(async () => {
      buttonByText("Expand folder").click()
    })
    await flush()
    await flush()

    expect(host.textContent).toContain("Could not load agent panel")
    expect(host.textContent).toContain("Folder tree 1")
    // Main route (sessionHost set) takes the pi-main workbench slot
    // (column 4 / row 1), not the inspector column `.version-panel` defaults to.
    expect(
      host.querySelector("section.pi-lazy-load-failed.pi-main")
    ).not.toBeNull()
    expect(host.querySelector("section.pi-lazy-load-failed[hidden]")).toBeNull()
    const accessesAfterFailure = panelState.accesses
    expect(accessesAfterFailure).toBeGreaterThan(0)
    await flush()
    expect(panelState.accesses).toBe(accessesAfterFailure)

    await act(async () => {
      buttonByText("Back to files").click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain("Folder tree 1")

    panelState.failImport = false
    await act(async () => {
      buttonByText("Retry").click()
    })
    await flush()
    await flush()
    expect(host.textContent).toContain("Real agent panel")
    expect(host.textContent).not.toContain("Could not load agent panel")
    expect(host.textContent).toContain("Folder tree 1")

    // A successful load is cached: remounting (even if the dep goes stale
    // again) renders synchronously without re-importing.
    panelState.failImport = true
    const accessesAfterSuccess = panelState.accesses
    await act(async () =>
      root.render(
        <>
          <Tree />
          <AgentPanel key="remount" {...props} />
        </>
      )
    )
    expect(host.textContent).toContain("Real agent panel")
    expect(host.textContent).not.toContain("Could not load agent panel")
    expect(panelState.accesses).toBe(accessesAfterSuccess)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("uses the non-main layout outside the main route", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  // Fresh module registry so the cached panel from the previous test
  // does not leak in; the import fails again below.
  vi.resetModules()
  const { AgentPanel: FreshAgentPanel } = await import("./index")
  panelState.failImport = true
  const props = {
    spaceId: "space-1",
    visible: false,
    source: null,
    onClose: vi.fn(),
    sessionHost: null,
  } as unknown as ComponentProps<typeof FreshAgentPanel>
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<FreshAgentPanel {...props} />))
    await flush()
    const fallback = host.querySelector("section.pi-lazy-load-failed")
    expect(fallback).not.toBeNull()
    expect(fallback!.classList.contains("pi-main")).toBe(false)
    expect(fallback!.hasAttribute("hidden")).toBe(true)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("portals the fallback into the side-chat host outside the main route", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.resetModules()
  const { AgentPanel: FreshAgentPanel } = await import("./index")
  panelState.failImport = true
  const sideHost = document.createElement("div")
  document.body.append(sideHost)
  const props = {
    spaceId: "space-1",
    visible: false,
    source: null,
    onClose: vi.fn(),
    sessionHost: null,
    sideChat: {
      id: "side-1",
      ids: new Set(["side-1"]),
      host: sideHost,
      show: vi.fn(),
      ask: vi.fn(),
      detach: vi.fn(),
      hide: vi.fn(),
    },
  } as unknown as ComponentProps<typeof FreshAgentPanel>
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<FreshAgentPanel {...props} />))
    await flush()
    expect(host.querySelector("section.pi-lazy-load-failed")).toBeNull()
    const fallback = sideHost.querySelector("section.pi-lazy-load-failed")
    expect(fallback).not.toBeNull()
    expect(fallback!.classList.contains("pi-main")).toBe(false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    sideHost.remove()
  }
})
