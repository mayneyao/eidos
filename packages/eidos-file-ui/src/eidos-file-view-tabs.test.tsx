import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import type {
  EidosFileFieldInfo,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"

import { EidosFileViewTabs } from "./eidos-file-view-tabs"
import { EidosFileUIProvider } from "./context"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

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
        .find((item) => item.textContent?.includes("Configure view"))!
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

  it("uses each view tab as the configuration entry point", async () => {
    await act(async () => renderViewTabs(root))

    expect(
      container.querySelector('[aria-label="Manage Eidos File views"]')
    ).toBeNull()
    await openViewMenu(container, "gallery")

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')
    expect(menu?.className).toContain("w-max")
    expect(
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).every((item) => item.className.includes("whitespace-nowrap"))
    ).toBe(true)

    expect(
      Array.from(document.body.querySelectorAll('[role="menuitem"]')).map(
        (item) => item.textContent?.trim()
      )
    ).toEqual(["Rename view", "Configure view", "Delete view"])

    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.includes("Configure view"))
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(document.body.textContent).toContain("Layout")
    expect(document.body.textContent).toContain("Card appearance")
    expect(document.body.textContent).not.toContain("Card content")
    expect(
      document.body.querySelector<HTMLInputElement>(
        "#eidos-file-managed-view-name"
      )?.value
    ).toBe("Cards")
    expect(
      document.body.querySelector("[data-eidos-file-view-context-anchor]")
    ).not.toBeNull()

    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLElement>("button"))
        .find((item) => item.textContent?.includes("Card appearance"))
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(document.body.textContent).toContain("Card content")
    expect(document.body.textContent).toContain("Card cover")
    expect(document.body.textContent).toContain("Card size")

    await act(async () => {
      document.body
        .querySelectorAll<HTMLElement>('[role="dialog"] button')
        .forEach((item) => {
          if (item.textContent?.trim() === "Cards") item.click()
        })
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(document.body.textContent).toContain("Layout")
    expect(document.body.textContent).toContain("Card appearance")
  })

  it("places Cover only beside Card appearance and preserves card configuration", async () => {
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
    await act(async () =>
      root.render(
        <EidosFileViewTabs
          views={[gallery]}
          fields={[cover]}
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
    )
    await openViewMenu(container, "gallery")
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.includes("Configure view"))
        ?.click()
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })
    expect(document.body.textContent).toContain("Card appearance")
    expect(document.body.textContent).not.toContain("Card content")
    const toggle = document.body.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Cover only"]'
    )
    expect(toggle).not.toBeNull()
    await act(async () => {
      toggle!.click()
      await Promise.resolve()
    })
    expect(onUpdate).toHaveBeenCalledWith("gallery", {
      properties: {
        ...gallery.properties,
        cardDisplay: "cover-only",
        coverField: cover.id,
      },
    })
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
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) =>
          item.textContent?.includes("Export current view as CSV")
        )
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
    expect(document.body.textContent).not.toContain(
      "Export current view as CSV"
    )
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
        .find((item) => item.textContent?.includes("Configure view"))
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

  it("protects the required Grid view and confirms deletable views", async () => {
    const onDelete = vi.fn()
    await act(async () => renderViewTabs(root, onDelete))

    await openViewMenu(container, "grid")
    const protectedDelete = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
    ).find((item) => item.textContent?.includes("Delete view"))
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
        .find((item) => item.textContent?.includes("Delete view"))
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
