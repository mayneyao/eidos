import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import type {
  EidosFileFieldInfo,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"

import { EidosFileSchemaSettings } from "./eidos-file-schema-settings"
import { EidosFileViewTabs } from "./eidos-file-view-tabs"
import { EidosFileUIProvider } from "./context"
import type { EidosFilePlugin } from "./plugin"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  value: ResizeObserverMock,
})

const now = "2026-07-19T00:00:00.000Z"
const views: EidosFileViewInfo[] = [
  {
    id: "grid",
    name: "All records",
    type: "grid",
    tableId: "tasks",
    query: "",
    properties: null,
    filter: null,
    sorts: [],
    orderMap: null,
    hiddenFields: [],
    position: 0,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "gallery",
    name: "Cards",
    type: "gallery",
    tableId: "tasks",
    query: "",
    properties: null,
    filter: null,
    sorts: [],
    orderMap: null,
    hiddenFields: [],
    position: 1,
    createdAt: now,
    updatedAt: now,
  },
]
const dueField: EidosFileFieldInfo = {
  id: "0198c72d-82b5-7000-8000-000000000002",
  tableId: "tasks",
  name: "Due",
  type: "date",
  tableName: "tb_tasks",
  tableColumnName: "due",
  property: null,
  storageCodec: "scalar",
  valueKind: "source",
  isHidden: false,
  isDerived: false,
  sourceTableColumnName: null,
  dependsOn: null,
}

function renderViewTabs(root: Root, onDelete = vi.fn(), onReorder = vi.fn()) {
  root.render(
    <EidosFileViewTabs
      views={views}
      fields={[]}
      activeView={views[0]}
      onSelect={vi.fn()}
      onCreate={vi.fn()}
      onRename={vi.fn()}
      onDuplicate={vi.fn()}
      onDelete={onDelete}
      onReorder={onReorder}
      onUpdate={vi.fn()}
    />
  )
}

async function keyboardDrag(
  label: string,
  direction: "ArrowLeft" | "ArrowRight"
) {
  const handle = document.body.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`
  )
  Array.from(
    document.body.querySelectorAll<HTMLElement>(
      "[data-eidos-file-sortable-tab]"
    )
  ).forEach((item, index) => {
    item.getBoundingClientRect = () => new DOMRect(index * 120, 0, 112, 32)
  })
  await act(async () => {
    handle?.focus()
    handle?.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        code: "Space",
        key: " ",
      })
    )
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        code: direction,
        key: direction,
      })
    )
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        code: "Space",
        key: " ",
      })
    )
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
}

async function openViewMenu(container: HTMLElement, viewId: string) {
  const tab = container.querySelector<HTMLElement>(
    `[data-eidos-file-view-id="${viewId}"]`
  )
  await act(async () => {
    tab?.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        button: 2,
        clientX: 40,
        clientY: 40,
      })
    )
    await Promise.resolve()
  })
}

describe("EidosFileViewTabs", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("reports only an active View configuration draft and releases it on explicit close", async () => {
    const pending = new Set<string>()
    const onPending = (id: string, value: boolean) => {
      if (value) pending.add(id)
      else pending.delete(id)
    }
    const rename = vi.fn(async () => {})
    await act(async () =>
      root.render(
        <EidosFileUIProvider onPendingEditChange={onPending}>
          <EidosFileViewTabs
            views={views}
            fields={[]}
            activeView={views[0]}
            onSelect={vi.fn()}
            onCreate={vi.fn()}
            onRename={rename}
            onDuplicate={vi.fn()}
            onDelete={vi.fn()}
            onReorder={vi.fn()}
            onUpdate={vi.fn()}
          />
        </EidosFileUIProvider>
      )
    )
    expect(pending.size).toBe(0)
    await openViewMenu(container, "gallery")
    await act(async () => {
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find((item) => item.textContent?.trim() === "Edit")!
        .click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const input = document.querySelector<HTMLInputElement>(
      "#eidos-file-managed-view-name"
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "Unconfirmed View name")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(pending.size).toBeGreaterThan(0)
    expect(rename).not.toHaveBeenCalled()
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    )
    expect(pending.size).toBe(0)
  })

  it("continues arrow navigation from the menu command under the mouse", async () => {
    await act(async () => renderViewTabs(root))
    await openViewMenu(container, "gallery")
    const items =
      document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    const move = new MouseEvent("pointermove", { bubbles: true })
    Object.defineProperty(move, "pointerType", { value: "mouse" })
    await act(async () => {
      items[1].querySelector("svg")!.dispatchEvent(move)
    })
    expect(document.activeElement).toBe(items[1])
    await act(async () => {
      items[1].dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
      )
    })
    expect(document.activeElement).toBe(items[2])
  })

  it("uses each view tab as the configuration entry point", async () => {
    await act(async () => renderViewTabs(root))

    expect(
      container.querySelector('[aria-label="Manage Eidos File views"]')
    ).toBeNull()
    await openViewMenu(container, "gallery")

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')
    expect(menu?.getAttribute("aria-label")).toBe("Cards")
    const actionMenu = document.body.querySelector<HTMLElement>(
      ".eidos-view-action-menu"
    )
    expect(actionMenu).not.toBeNull()
    expect(actionMenu?.classList.contains("eidos-settings-popover")).toBe(true)
    expect(
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).every((item) => item.className.includes("eidos-view-action-menu-item"))
    ).toBe(true)

    expect(
      Array.from(document.body.querySelectorAll('[role="menuitem"]')).map(
        (item) => item.textContent?.trim()
      )
    ).toEqual(["Rename", "Edit", "Duplicate", "Delete"])

    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(document.body.textContent).toContain("Layout")
    expect(document.body.textContent).toContain("Sort")
    expect(document.body.textContent).toContain("Filter")
    expect(document.body.textContent).toContain("Card fields")
    const cardFieldsButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Card fields"]'
    )
    expect(cardFieldsButton?.getAttribute("aria-expanded")).toBe("false")
    const cardFieldsRegionId = cardFieldsButton?.getAttribute("aria-controls")
    expect(cardFieldsRegionId).toBeTruthy()
    expect(document.getElementById(cardFieldsRegionId ?? "")?.hidden).toBe(true)
    expect(
      document.body.querySelector<HTMLInputElement>(
        "#eidos-file-managed-view-name"
      )?.value
    ).toBe("Cards")
    expect(
      document.body.querySelector("[data-eidos-file-view-context-anchor]")
    ).not.toBeNull()
    const layoutSelect = document.body.querySelector<HTMLElement>(
      '[aria-label="View layout"]'
    )
    expect(layoutSelect?.className).toContain(
      "eidos-view-settings-select-trigger"
    )
    expect(layoutSelect?.querySelectorAll("svg")).toHaveLength(2)
    expect(document.body.querySelectorAll('[role="separator"]')).toHaveLength(2)
    expect(
      Array.from(
        document.body.querySelectorAll<HTMLElement>(
          '[aria-label="Gallery card cover"], [aria-label="Card size"]'
        )
      ).every((select) =>
        select.className.includes("eidos-view-settings-select-trigger")
      )
    ).toBe(true)

    expect(document.body.textContent).toContain("Card cover")
    expect(document.body.textContent).toContain("Card size")
    expect(document.body.textContent).not.toContain(
      "Keep cards focused on populated properties."
    )
    const hideEmptyFieldsRow = Array.from(
      document.body.querySelectorAll<HTMLElement>(".eidos-view-setting-row")
    ).find((row) => row.textContent?.includes("Hide empty fields"))
    expect(hideEmptyFieldsRow?.textContent).toContain("Hide empty fields")
    expect(hideEmptyFieldsRow?.querySelector(".truncate")).toBeNull()
    const infoButton = hideEmptyFieldsRow?.querySelector<HTMLButtonElement>(
      'button[aria-label="More information"]'
    )
    expect(infoButton).not.toBeNull()
    await act(async () => {
      infoButton?.focus()
      await new Promise((resolve) => window.setTimeout(resolve, 300))
    })
    expect(
      document.body.querySelector('[role="tooltip"]')?.textContent
    ).toContain("Keep cards focused on populated properties.")
  })

  it("opens actions from the active tab and steps back from rename and edit", async () => {
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={views}
          fields={[]}
          activeView={views[1]}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={vi.fn()}
          onReorder={vi.fn()}
        />
      )
    })

    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-eidos-file-view-id="gallery"]')
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    const menuItems = () =>
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).map((item) => item.textContent?.trim())
    expect(menuItems()).toEqual(["Rename", "Edit", "Duplicate", "Delete"])

    await act(async () => {
      document.body.querySelector<HTMLElement>('[role="menuitem"]')?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    expect(document.activeElement?.id).toBe("eidos-file-managed-view-name")
    expect(document.body.textContent).not.toContain("Layout")

    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((item) => item.textContent?.trim() === "Back")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    expect(menuItems()).toEqual(["Rename", "Edit", "Duplicate", "Delete"])

    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    expect(document.body.textContent).toContain("Layout")
    expect(document.body.textContent).toContain("Back")
    const settings = document.body.querySelector(".eidos-view-settings")
    expect(settings?.firstElementChild?.textContent?.trim()).toBe("Back")
    const selectTriggers = Array.from(
      settings?.querySelectorAll<HTMLElement>(
        ".eidos-view-settings-select-trigger"
      ) ?? []
    )
    expect(selectTriggers.length).toBeGreaterThan(0)
    expect(
      selectTriggers.every(
        (trigger) =>
          trigger.classList.contains("w-fit") &&
          trigger.classList.contains("flex-none") &&
          !trigger.classList.contains("w-full")
      )
    ).toBe(true)
  })

  it("shows card settings directly in the view editor", async () => {
    const cover = {
      ...dueField,
      name: "Photos",
      type: "file" as const,
      tableColumnName: "photos",
    }
    const gallery = {
      ...views[1]!,
      properties: {
        cardFields: [dueField.id],
        cardSize: "large",
        coverFit: "contain",
      },
    }
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    function HostedViewTabs() {
      const [currentView, setCurrentView] =
        React.useState<EidosFileViewInfo>(gallery)
      return (
        <EidosFileViewTabs
          views={[currentView]}
          fields={[cover]}
          activeView={currentView}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onReorder={vi.fn()}
          onUpdate={async (viewId, changes) => {
            setCurrentView((current) => ({ ...current, ...changes }))
            await onUpdate(viewId, changes)
          }}
        />
      )
    }
    await act(async () => root.render(<HostedViewTabs />))
    await openViewMenu(container, "gallery")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    expect(document.body.textContent).toContain("Card fields")
    expect(document.body.textContent).toContain("Cover only")
    const cardFieldsButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Card fields"]'
    )
    expect(cardFieldsButton?.getAttribute("aria-expanded")).toBe("false")
    await act(async () => {
      cardFieldsButton?.click()
      await Promise.resolve()
    })
    expect(cardFieldsButton?.getAttribute("aria-expanded")).toBe("true")
    expect(
      document.body.querySelector('input[aria-label="Show Photos on cards"]')
    ).not.toBeNull()
    const toggle = document.body.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Cover only"]'
    )
    expect(toggle).not.toBeNull()
    await act(async () => {
      toggle!.click()
      await Promise.resolve()
    })
    expect(
      document.body
        .querySelector('[role="switch"][aria-label="Cover only"]')
        ?.getAttribute("data-state")
    ).toBe("checked")
    expect(onUpdate).toHaveBeenCalledWith("gallery", {
      properties: {
        ...gallery.properties,
        cardDisplay: "cover-only",
        coverField: cover.id,
      },
    })
  })

  it("keeps the open view settings form stable while an optimistic save settles", async () => {
    let finishSave: (() => void) | undefined
    const persist = vi.fn(
      () => new Promise<void>((resolve) => (finishSave = resolve))
    )
    const grid = {
      ...views[0]!,
      properties: {
        showVerticalLines: false,
      },
    }
    function HostedViewTabs() {
      const [currentView, setCurrentView] =
        React.useState<EidosFileViewInfo>(grid)
      return (
        <EidosFileViewTabs
          views={[currentView]}
          fields={[]}
          activeView={currentView}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onReorder={vi.fn()}
          onUpdate={async (_viewId, changes) => {
            setCurrentView((current) => ({ ...current, ...changes }))
            await persist()
          }}
        />
      )
    }
    await act(async () => root.render(<HostedViewTabs />))
    await openViewMenu(container, "grid")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    const settings = document.body.querySelector(".eidos-view-settings")
    const toggle = document.body.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Show vertical lines"]'
    )
    expect(settings).not.toBeNull()
    expect(toggle).not.toBeNull()
    await act(async () => {
      toggle?.click()
      await Promise.resolve()
    })

    expect(persist).toHaveBeenCalledOnce()
    expect(document.body.querySelector(".eidos-view-settings")).toBe(settings)
    expect(
      settings?.querySelector<HTMLInputElement>("#eidos-file-managed-view-name")
        ?.disabled
    ).toBe(false)
    expect(
      settings?.querySelector<HTMLButtonElement>('[aria-label="View layout"]')
        ?.disabled
    ).toBe(false)
    expect(
      settings?.querySelector<HTMLButtonElement>(
        '[aria-label="Grid row density"]'
      )?.disabled
    ).toBe(false)
    const switches = Array.from(
      settings?.querySelectorAll<HTMLButtonElement>('[role="switch"]') ?? []
    )
    expect(switches.every((switcher) => !switcher.disabled)).toBe(true)
    expect(toggle?.getAttribute("aria-checked")).toBe("true")

    await act(async () => finishSave?.())
    expect(document.body.querySelector(".eidos-view-settings")).toBe(settings)
  })

  it("rolls back an optimistic view setting when saving fails", async () => {
    const gallery = {
      ...views[1]!,
      properties: {
        hideEmptyFields: false,
      },
    }
    const onUpdate = vi
      .fn()
      .mockRejectedValueOnce(new Error("Unable to save view"))
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={[gallery]}
          fields={[]}
          activeView={gallery}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onReorder={vi.fn()}
          onUpdate={onUpdate}
        />
      )
    })
    await openViewMenu(container, "gallery")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    const toggle = document.body.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Hide empty fields"]'
    )!
    await act(async () => {
      toggle.click()
      await Promise.resolve()
    })

    expect(
      document.body
        .querySelector('[role="switch"][aria-label="Hide empty fields"]')
        ?.getAttribute("data-state")
    ).toBe("unchecked")
    expect(
      document.body.querySelector('[role="alert"]')?.textContent
    ).toContain("Unable to save view")
  })

  it("edits plugin view configuration inside the unified Edit panel", async () => {
    const chartView: EidosFileViewInfo = {
      ...views[1]!,
      id: "chart",
      name: "Chart",
      type: "plugin:local.chart/chart",
      properties: {
        cardSize: "large",
        plugin: { chartType: "" },
      },
    }
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    const plugins: EidosFilePlugin[] = [
      {
        id: "local.chart",
        views: [
          {
            type: "plugin:local.chart/chart",
            label: "Chart",
            description: "Chart plugin",
            renderer: () => null,
            settings: ({ fields, view, disabled, inline, onUpdate }) => (
              <EidosFileSchemaSettings
                schema={{
                  type: "object",
                  properties: {
                    chartType: {
                      title: "Chart type",
                      type: "string",
                      default: "Column",
                      enum: ["", "Column", "Bar"],
                    },
                  },
                }}
                fields={fields}
                values={
                  (view.properties?.plugin ?? {}) as Record<string, unknown>
                }
                disabled={disabled}
                inline={inline}
                onUpdate={onUpdate}
              />
            ),
          },
        ],
      },
    ]

    await act(async () => {
      root.render(
        <EidosFileViewTabs
          plugins={plugins}
          views={[views[0]!, chartView]}
          fields={[]}
          activeView={chartView}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={onUpdate}
          onReorder={vi.fn()}
        />
      )
    })

    await openViewMenu(container, "chart")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(
      document.body.querySelector(".eidos-plugin-view-settings")
    ).not.toBeNull()
    expect(document.body.textContent).toContain("Chart type")
    expect(
      document.body.querySelector('[aria-label="View settings"]')
    ).toBeNull()

    const chartType = document.body.querySelector<HTMLElement>(
      '[aria-label="Chart type"]'
    )
    await act(async () => {
      chartType?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
      await Promise.resolve()
    })
    const bar = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent === "Bar")
    await act(async () => {
      bar?.click()
      await Promise.resolve()
    })

    expect(onUpdate).toHaveBeenCalledWith("chart", {
      properties: {
        cardSize: "large",
        plugin: { chartType: "Bar" },
      },
    })

    const iframe = document.createElement("iframe")
    document.body.appendChild(iframe)
    await act(async () => {
      iframe.focus()
      iframe.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
      await Promise.resolve()
    })
    expect(
      document.body.querySelector(".eidos-plugin-view-settings")
    ).toBeNull()
    iframe.remove()
  })

  it("exports the view selected from its context menu", async () => {
    const onExportCsv = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={views}
          fields={[]}
          activeView={views[0]}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={vi.fn()}
          onReorder={vi.fn()}
          onExportCsv={onExportCsv}
        />
      )
    })

    await openViewMenu(container, "gallery")
    expect(
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).map((item) => item.textContent?.trim())
    ).toEqual(["Rename", "Edit", "Duplicate", "Export as CSV", "Delete"])
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Export as CSV")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(onExportCsv).toHaveBeenCalledWith(views[1])
  })

  it("keeps a View from a newer client visible in navigation", async () => {
    const futureView: EidosFileViewInfo = {
      ...views[1]!,
      id: "timeline",
      name: "Timeline",
      type: "future-timeline",
      queryStatus: "unsupported",
      position: 2,
    }
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={[...views, futureView]}
          fields={[]}
          activeView={futureView}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={vi.fn()}
          onReorder={vi.fn()}
          onExportCsv={vi.fn()}
        />
      )
    })

    expect(
      container.querySelector('[data-eidos-file-view-id="timeline"]')
    ).not.toBeNull()
    expect(container.textContent).toContain("Timeline")

    await openViewMenu(container, "timeline")
    expect(
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).map((item) => item.textContent?.trim())
    ).toEqual(["Rename", "Edit", "Duplicate", "Delete"])
  })

  it("wraps built-in layout choices after four items", async () => {
    await act(async () => {
      renderViewTabs(root)
    })
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Add Eidos File view"]')
        ?.click()
      await Promise.resolve()
    })

    const layoutPicker = document.body.querySelector<HTMLElement>(
      '[aria-label="View layout"]'
    )
    expect(layoutPicker?.className).toContain("grid-cols-4")
    expect(layoutPicker?.children).toHaveLength(6)
  })

  it("creates a Calendar when the table has a temporal field", async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={views}
          fields={[dueField]}
          activeView={views[0]}
          onSelect={vi.fn()}
          onCreate={onCreate}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={vi.fn()}
          onReorder={vi.fn()}
        />
      )
    })

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Add Eidos File view"]')
        ?.click()
      await Promise.resolve()
    })
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent?.trim() === "Calendar")
        ?.click()
      await Promise.resolve()
    })
    expect(
      document.body.querySelector<HTMLInputElement>("#eidos-file-view-name")
        ?.value
    ).toBe("Calendar")

    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent?.trim() === "Create")
        ?.click()
      await Promise.resolve()
    })
    expect(onCreate).toHaveBeenCalledWith("Calendar", "calendar")
  })

  it("shows Form settings only for Form views", async () => {
    const formView: EidosFileViewInfo = {
      ...views[0]!,
      id: "form",
      name: "Signup",
      type: "form",
      properties: {
        title: "Join the list",
        description: "Tell us how to reach you.",
        submitLabel: "Join",
        successMessage: "You are on the list.",
        fields: [{ fieldId: dueField.id, required: false }],
      },
    }
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={[formView]}
          fields={[dueField]}
          activeView={formView}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={onUpdate}
          onReorder={vi.fn()}
        />
      )
    })

    await openViewMenu(container, "form")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(
      document.body.querySelector<HTMLInputElement>("#eidos-file-form-title")
        ?.value
    ).toBe("Join the list")
    expect(document.body.textContent).toContain("Submit label")
    expect(document.body.textContent).toContain("Success message")
    expect(document.body.textContent).not.toContain("Row density")
    expect(document.body.textContent).not.toContain("Card appearance")
    expect(document.body.querySelectorAll('[role="separator"]')).toHaveLength(2)

    const titleInput = document.body.querySelector<HTMLInputElement>(
      "#eidos-file-form-title"
    )!
    await act(async () => {
      titleInput.focus()
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(titleInput, "Join us")
      titleInput.dispatchEvent(new Event("input", { bubbles: true }))
      titleInput.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
      await Promise.resolve()
    })
    expect(onUpdate).toHaveBeenCalledWith("form", {
      properties: {
        ...formView.properties,
        title: "Join us",
      },
    })
  })

  it("configures and persists the Calendar period layout", async () => {
    const calendarView: EidosFileViewInfo = {
      ...views[0]!,
      id: "calendar",
      name: "Schedule",
      type: "calendar",
      properties: {
        dateField: dueField.id,
        calendarLayout: "month",
      },
    }
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={[calendarView]}
          fields={[dueField]}
          activeView={calendarView}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={onUpdate}
          onReorder={vi.fn()}
        />
      )
    })

    await openViewMenu(container, "calendar")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Edit")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    const layoutSelect = document.body.querySelector<HTMLElement>(
      '[aria-label="Calendar layout"]'
    )
    expect(layoutSelect?.textContent).toContain("Month")
    await act(async () => {
      layoutSelect?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
      await Promise.resolve()
    })
    const layoutOptions = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    )
    expect(layoutOptions.map((option) => option.textContent)).toEqual([
      "Month",
      "Week",
    ])
    await act(async () => {
      layoutOptions.find((option) => option.textContent === "Week")?.click()
      await Promise.resolve()
    })

    expect(onUpdate).toHaveBeenCalledWith("calendar", {
      properties: {
        dateField: dueField.id,
        calendarLayout: "week",
      },
    })
  })

  it("creates a Form with existing fields or from scratch", async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      root.render(
        <EidosFileViewTabs
          views={views}
          fields={[dueField]}
          activeView={views[0]}
          onSelect={vi.fn()}
          onCreate={onCreate}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onUpdate={vi.fn()}
          onReorder={vi.fn()}
        />
      )
    })

    const openCreateForm = async () => {
      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="Add Eidos File view"]'
          )
          ?.click()
        await Promise.resolve()
      })
      await act(async () => {
        Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
          .find((button) => button.textContent?.trim() === "Form")
          ?.click()
        await Promise.resolve()
      })
    }
    const createForm = async () => {
      await act(async () => {
        Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
          .find((button) => button.textContent?.trim() === "Create")
          ?.click()
        await new Promise((resolve) => window.setTimeout(resolve, 0))
      })
    }

    await openCreateForm()
    expect(document.body.textContent).toContain("Initial questions")
    expect(document.body.textContent).toContain("Supported table fields: 1")
    expect(
      document.body.querySelector<HTMLInputElement>(
        'input[name="eidos-file-form-start"][value="existing"]'
      )?.checked
    ).toBe(true)
    await createForm()
    expect(onCreate).toHaveBeenLastCalledWith("Form", "form")

    await openCreateForm()
    await act(async () => {
      document.body
        .querySelector<HTMLInputElement>(
          'input[name="eidos-file-form-start"][value="empty"]'
        )
        ?.click()
      await Promise.resolve()
    })
    await createForm()
    expect(onCreate).toHaveBeenLastCalledWith("Form", "form", {
      hiddenFields: [dueField.id],
    })
  })

  it("only sorts the managed tab after a field is chosen", async () => {
    const update = vi.fn()
    await act(async () =>
      root.render(
        <EidosFileViewTabs
          views={views}
          fields={[dueField]}
          activeView={views[0]}
          onSelect={vi.fn()}
          onCreate={vi.fn()}
          onRename={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          onReorder={vi.fn()}
          onUpdate={update}
        />
      )
    )
    await openViewMenu(container, "gallery")
    const clickText = async (text: string) =>
      act(async () =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            "button,[role=menuitem],[cmdk-item]"
          )
        )
          .find((item) => item.textContent?.trim() === text)
          ?.click()
      )
    await clickText("Edit")
    await act(async () =>
      document.querySelector<HTMLElement>('button[aria-label="Sort"]')?.click()
    )
    expect(
      document.querySelector("[data-eidos-file-sort-popover]")
    ).toBeTruthy()
    await clickText("Add sort")
    expect(update).not.toHaveBeenCalled()
    await clickText("Due")
    expect(update).toHaveBeenCalledWith("gallery", {
      sorts: [{ field: dueField.id, direction: "asc" }],
    })
  })

  it("protects the required Grid view and confirms deletable views", async () => {
    const onDelete = vi.fn()
    await act(async () => renderViewTabs(root, onDelete))

    await openViewMenu(container, "grid")
    const protectedDelete = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
    ).find((item) => item.textContent?.trim() === "Delete")
    expect(protectedDelete?.hasAttribute("data-disabled")).toBe(true)

    await act(async () => {
      document.body
        .querySelector<HTMLElement>('[role="menu"]')
        ?.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
        )
      await Promise.resolve()
    })
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    await openViewMenu(container, "gallery")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.trim() === "Delete")
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(document.body.textContent).toContain("Delete “Cards”?")
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent?.trim() === "Delete")
        ?.click()
      await Promise.resolve()
    })
    expect(onDelete).toHaveBeenCalledWith("gallery")
  })

  it("reorders views through the shared drag handle", async () => {
    const onReorder = vi.fn().mockResolvedValue(undefined)
    await act(async () => renderViewTabs(root, vi.fn(), onReorder))

    expect(container.textContent).not.toContain("Move up")
    expect(container.textContent).not.toContain("Move down")
    await keyboardDrag("Reorder Cards view", "ArrowLeft")
    expect(onReorder).toHaveBeenCalledWith(["gallery", "grid"])
  })
})
