// @vitest-environment jsdom

import { act, useState, type ComponentProps } from "react"
import { flushSync } from "react-dom"
import { ViewRowSelection } from "./view-row-selection"
import { createRoot, type Root } from "react-dom/client"
import {
  encodeEidosFileAttachmentPaths,
  type HostServices,
  type EidosFileRowPage,
  type EidosFileTableSnapshot,
  type EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CardOrderContext } from "./card-row-order"
import { EidosFileGalleryView } from "./eidos-file-gallery-view"
import { EidosFileEditorView } from "./eidos-file-editor-view"
import type { EidosFileEditorDataSource } from "./data-source"
import type { EidosFileUIHost } from "./context"
import type * as EidosFileUIContext from "./context"
import { eidosFileGalleryPlugin } from "./plugins/gallery"
import {
  EIDOS_FILE_VIRTUAL_SCROLL_MAX_ITEMS,
  EIDOS_FILE_VIRTUAL_SCROLL_MAX_SIZE,
} from "./eidos-file-virtual-scroll"

const contextMocks = vi.hoisted(() => ({
  mobile: false,
  assetSession: undefined as EidosFileUIHost["assetSession"],
  assetPresenter: undefined as EidosFileUIHost["assetPresenter"],
  translate: (message: string, values: Record<string, string | number> = {}) =>
    Object.entries(values).reduce(
      (text, [key, value]) => text.split(`{${key}}`).join(String(value)),
      message
    ),
}))

vi.mock("./context", async (importOriginal) => ({
  ...(await importOriginal<typeof EidosFileUIContext>()),
  useEidosFileUI: () => ({
    themeName: "light",
    interactionMode: contextMocks.mobile ? "mobile" : "desktop",
    translate: contextMocks.translate,
    assetSession: contextMocks.assetSession,
    assetPresenter: contextMocks.assetPresenter,
  }),
}))

vi.mock("./eidos-file-record-inspector", () => ({
  EidosFileRecordInspector: ({
    row,
    disabled,
    loading,
    loadError,
    onOpenInTab,
  }: {
    row: { title?: string; notes?: string }
    disabled?: boolean
    loading?: boolean
    loadError?: string | null
    onOpenInTab?: (row: { title?: string; notes?: string }) => void
  }) => (
    <aside
      data-testid="record-inspector"
      data-disabled={String(Boolean(disabled))}
      data-loading={String(Boolean(loading))}
      data-load-error={loadError ?? ""}
    >
      {row.title}:{row.notes ?? "preview"}
      <button type="button" onClick={() => onOpenInTab?.(row)}>
        Open mocked record in tab
      </button>
    </aside>
  ),
}))

vi.mock("./eidos-file-record-delete-dialog", () => ({
  EidosFileRecordDeleteDialog: ({
    row,
    count = 1,
    disabled,
    onDelete,
    onOpenChange,
  }: {
    row: { _id?: string; title?: string } | null
    count?: number
    disabled?: boolean
    onDelete: (row: { _id?: string; title?: string }) => Promise<void>
    onOpenChange: (open: boolean) => void
  }) => {
    const [error, setError] = useState("")
    return row ? (
      <div data-confirm-count={count}>
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            void onDelete(row)
              .then(() => onOpenChange(false))
              .catch((cause: Error) => setError(cause.message))
          }
        >
          Confirm delete {row.title}
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          Cancel delete
        </button>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    ) : null
  },
}))

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const table: EidosFileTableSnapshot = {
  table: {
    id: "tasks",
    name: "Tasks",
    rawTableName: "tb_tasks",
    physicalName: "tb_tasks",
    position: 1,
    icon: null,
    description: null,
    createdAt: "2026-07-12T00:00:00.000Z",
    updatedAt: "2026-07-12T00:00:00.000Z",
  },
  fields: [
    {
      id: "0198c72d-82b5-7000-8000-000000000001",
      tableId: "0198c72d-82b5-7000-8000-000000000010",
      name: "Title",
      type: "text",
      isRecordLabel: true,
      tableName: "tb_tasks",
      tableColumnName: "title",
      property: null,
      storageCodec: "scalar",
      valueKind: "source",
      isHidden: false,
      isDerived: false,
      sourceTableColumnName: null,
      dependsOn: null,
    },
    {
      id: "0198c72d-82b5-7000-8000-000000000002",
      tableId: "0198c72d-82b5-7000-8000-000000000010",
      name: "Status",
      type: "select",
      tableName: "tb_tasks",
      tableColumnName: "status",
      property: {
        options: [{ value: "todo", color: "blue" }],
      },
      storageCodec: "scalar",
      valueKind: "source",
      isHidden: false,
      isDerived: false,
      sourceTableColumnName: null,
      dependsOn: null,
    },
  ],
  views: [],
  rowCount: 3,
}

const view: EidosFileViewInfo = {
  id: "view_gallery",
  name: "Cards",
  type: "gallery",
  tableId: "tasks",
  query: "SELECT * FROM tb_tasks",
  properties: { cardSize: "medium", hideEmptyFields: true },
  filter: null,
  sorts: [],
  orderMap: null,
  hiddenFields: [],
  position: 1,
  createdAt: "2026-07-12T00:00:00.000Z",
  updatedAt: "2026-07-12T00:00:00.000Z",
}

function deferredPage() {
  let resolve!: (page: EidosFileRowPage) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<EidosFileRowPage>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, reject, resolve }
}

describe("EidosFileGalleryView", () => {
  let container: HTMLDivElement
  let root: Root
  const scrollIntoView = vi.fn()
  const scrollTo = vi.fn()

  beforeEach(() => {
    contextMocks.mobile = false
    contextMocks.assetSession = undefined
    contextMocks.assetPresenter = undefined
    scrollIntoView.mockReset()
    scrollTo.mockReset()
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get: () => 1024,
    })
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get: () => 640,
    })
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 1024,
    })
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      value(this: HTMLElement, options: ScrollToOptions) {
        scrollTo(options)
        this.scrollTop = typeof options.top === "number" ? options.top : 0
        queueMicrotask(() => this.dispatchEvent(new Event("scroll")))
      },
    })
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    })
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    act(() => root.unmount())
    container.remove()
    await new Promise((resolve) => setTimeout(resolve, 200))
    vi.unstubAllGlobals()
  })

  it("keeps mobile gallery records loaded across repeated size switches", async () => {
    contextMocks.mobile = true
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 360,
    })
    const loadPage = vi.fn(async () => ({
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 2,
      rows: [
        { _id: "first", title: "First" },
        { _id: "next", title: "Next" },
      ],
    }))
    await act(async () =>
      root.render(
        <EidosFileGalleryView table={table} view={view} loadPage={loadPage} />
      )
    )
    const gallery = () =>
      container.querySelector<HTMLElement>("[data-mobile-gallery]")!
    const size = container.querySelector<HTMLButtonElement>(
      ".mobile-gallery-size"
    )!
    const initial = gallery().dataset.eidosFileColumnCount
    expect(Number(initial)).toBeGreaterThan(1)
    for (const columns of ["1", initial, "1", initial]) {
      await act(async () => size.click())
      expect(gallery().dataset.eidosFileColumnCount).toBe(columns)
      expect(gallery().scrollTop).toBe(0)
      expect(gallery().textContent).toContain("First")
      expect(gallery().textContent).toContain("Next")
    }
    expect(loadPage).toHaveBeenCalledTimes(1)
  })

  it("leaves record creation to the shared toolbar, including for legacy onAddRow callers", async () => {
    const loadPage = vi.fn(async () => ({
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 0,
      rows: [],
    }))
    const result = {
      tableId: "tasks",
      row: { _id: "new", title: "Prefilled" },
      rowCount: 1,
    }
    const onOpenRecord = vi.fn()
    const onAddRow = vi.fn(async () => result)
    const render = async (nextView = view, reloadToken = 0) =>
      act(async () =>
        root.render(
          <EidosFileGalleryView
            table={table}
            view={nextView}
            loadPage={loadPage}
            onAddRow={onAddRow}
            onOpenRecord={onOpenRecord}
            reloadToken={reloadToken}
          />
        )
      )
    await render()
    expect(
      [...container.querySelectorAll("button")].some(
        (button) => button.textContent === "New record"
      )
    ).toBe(false)
    await render(view, 1)
    await render({ ...view, id: "another" }, 1)
    expect(onAddRow).not.toHaveBeenCalled()
    expect(onOpenRecord).not.toHaveBeenCalled()
  })

  const pointer = (target: EventTarget, type: string, x: number) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: x,
      clientY: 12,
    })
    Object.defineProperties(event, {
      isPrimary: { value: true },
      pointerId: { value: 1 },
      pointerType: { value: "mouse" },
    })
    target.dispatchEvent(event)
  }

  it.each(["standard", "cover-only"])(
    "moves the entire %s selection in view order in one write and keeps it selected",
    async (cardDisplay) => {
      let rows = ["a", "b", "c", "d"].map((_id) => ({ _id, title: _id }))
      const reorderViewRows = vi.fn(async () => {
        rows = [rows[1]!, rows[3]!, rows[0]!, rows[2]!]
        return { changed: true }
      })
      const source = {
        getPage: vi.fn(async (_tableId, offset, limit) => ({
          tableId: "tasks",
          offset,
          limit,
          total: rows.length,
          rows,
        })),
        reorderViewRows,
      } as unknown as EidosFileEditorDataSource
      await act(async () => {
        root.render(
          <EidosFileEditorView
            source={source}
            table={{ ...table, viewRowOrderVersion: 1, rowCount: rows.length }}
            view={{ ...view, properties: { ...view.properties, cardDisplay } }}
            plugins={[eidosFileGalleryPlugin]}
          />
        )
      })
      const card = (id: string) =>
        container.querySelector<HTMLElement>(
          `[data-card-order-handle="${id}"]`
        )!
      for (const id of ["c", "a"]) {
        act(() => {
          card(id).dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              metaKey: true,
            })
          )
        })
      }
      const measure = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          const id = this.closest("article")?.dataset.eidosFileRowId
          if (this.dataset.cardDropEdge === "after") {
            if (id === "a") return new DOMRect(100, 0, 50, 100)
            if (id === "d") return new DOMRect(200, 0, 50, 100)
          }
          return new DOMRect()
        })
      try {
        const surface = card("c").querySelector(
          cardDisplay === "cover-only" ? "button" : "h3"
        )!
        act(() => pointer(surface, "pointerdown", 10))
        act(() => pointer(document, "pointermove", 35))
        expect(document.body.textContent).toContain("2 records")
        act(() => pointer(document, "pointermove", 125))
        expect(container.querySelector("[data-card-insertion-line]")).toBeNull()
        act(() => pointer(document, "pointermove", 225))
        expect(
          container.querySelector("[data-card-insertion-line]")
        ).toBeTruthy()
        await act(async () => pointer(document, "pointerup", 225))
        expect(reorderViewRows).toHaveBeenCalledExactlyOnceWith(
          view.id,
          ["a", "c"],
          {
            position: "after",
            anchorRowId: "d",
          }
        )
        expect(
          [...container.querySelectorAll("[data-card-order-handle]")].map(
            (el) => el.getAttribute("data-card-order-handle")
          )
        ).toEqual(["b", "d", "a", "c"])
        expect(card("a").dataset.eidosFileSelected).toBe("true")
        expect(card("c").dataset.eidosFileSelected).toBe("true")
      } finally {
        measure.mockRestore()
      }
    }
  )

  it.each(["standard", "cover-only"])(
    "keeps the same insertion line across both sides of a %s card gap without opening the card",
    async (cardDisplay) => {
      const open = vi.fn()
      const place = vi.fn(async () => true)
      const rows = [
        { _id: "a", title: "A" },
        { _id: "b", title: "B" },
        { _id: "c", title: "C" },
      ]
      await act(async () => {
        root.render(
          <CardOrderContext.Provider
            value={{
              viewId: view.id,
              step: vi.fn(),
              follow: vi.fn(),
              place,
              drop: () => false,
            }}
          >
            <EidosFileGalleryView
              table={table}
              view={{
                ...view,
                properties: { ...view.properties, cardDisplay },
              }}
              loadPage={async (offset, limit) => ({
                tableId: "tasks",
                offset,
                limit,
                total: rows.length,
                rows,
              })}
              onOpenRecord={open}
            />
          </CardOrderContext.Provider>
        )
      })
      const card = container.querySelector<HTMLElement>(
        '[data-card-order-handle="a"]'
      )!
      const surface = card.querySelector(
        cardDisplay === "cover-only" ? "button" : "h3"
      )!
      act(() => pointer(surface, "pointerdown", 10))
      act(() => pointer(document, "pointermove", 13))
      expect(card.dataset.eidosFileCardDragging).toBeUndefined()
      // Give jsdom two adjacent hit areas for B's right and C's left edge.
      const measure = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          const id = this.closest("article")?.dataset.eidosFileRowId
          if (id === "b" && this.dataset.cardDropEdge === "after")
            return new DOMRect(100, 0, 50, 100)
          if (id === "c" && this.dataset.cardDropEdge === "before")
            return new DOMRect(150, 0, 50, 100)
          return new DOMRect()
        })
      try {
        act(() => pointer(document, "pointermove", 35))
        expect(card.dataset.eidosFileCardDragging).toBe("true")
        act(() => pointer(document, "pointermove", 149))
        const line = container.querySelector<HTMLElement>(
          "[data-card-insertion-line]"
        )!
        expect(line.parentElement).toBe(card.parentElement)
        expect(line.style.gridColumn).toBe("2 / span 1")
        expect(line.style.left).toBe("calc(100% + 6px)")
        act(() => pointer(document, "pointermove", 151))
        expect(container.querySelector("[data-card-insertion-line]")).toBe(line)
        expect(line.style.gridColumn).toBe("2 / span 1")
        expect(line.style.left).toBe("calc(100% + 6px)")
        act(() => pointer(document, "pointercancel", 151))
        expect(container.querySelector("[data-card-insertion-line]")).toBeNull()
      } finally {
        measure.mockRestore()
      }
      expect(card.dataset.eidosFileCardDragging).toBeUndefined()
      expect(place).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
    }
  )

  it("selects stable IDs without opening records and clears on an effective query change", async () => {
    const onOpenRecord = vi.fn()
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: "tasks",
      offset,
      limit,
      total: 2,
      rows: [
        { _id: "row_a", title: "A" },
        { _id: "row_b", title: "B" },
      ],
    }))
    const render = async (nextView = view) => {
      await act(async () => {
        root.render(
          <EidosFileGalleryView
            table={table}
            view={nextView}
            loadPage={loadPage}
            onOpenRecord={onOpenRecord}
          />
        )
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }
    await render()
    const click = (selector: string, extra: MouseEventInit) =>
      act(() => {
        container.querySelector(selector)!.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            ...extra,
          })
        )
      })
    click('[data-eidos-file-row-id="row_a"] h3', { shiftKey: true })
    click('[data-eidos-file-row-id="row_b"] h3', { metaKey: true })
    expect(
      container.querySelectorAll('[data-eidos-file-selected="true"]')
    ).toHaveLength(2)
    expect(container.textContent).toContain("Selected · 2")
    expect(onOpenRecord).not.toHaveBeenCalled()
    // Ordinary open and explicit action buttons retain their existing behavior.
    click('[data-eidos-file-row-id="row_a"] h3', {})
    click('[data-eidos-file-row-id="row_b"] button', { shiftKey: true })
    expect(onOpenRecord.mock.calls.map(([row]) => row._id)).toEqual([
      "row_a",
      "row_b",
    ])
    await render({ ...view, query: "SELECT * FROM tb_tasks WHERE title = 'B'" })
    expect(
      container.querySelectorAll('[data-eidos-file-selected="true"]')
    ).toHaveLength(0)
    expect(
      container
        .querySelector("[data-eidos-file-selection-count]")
        ?.getAttribute("data-eidos-file-selection-count")
    ).toBe("0")
  })

  it("targets all three selected records from a selected card context menu", async () => {
    const rows = [
      { _id: "row_a", title: "A" },
      { _id: "row_b", title: "B" },
      { _id: "row_c", title: "C" },
    ]
    const onDeleteRow = vi.fn(async () => undefined)
    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={{ ...table, rowCount: 3 }}
          view={view}
          loadPage={async (offset, limit) => ({
            tableId: "tasks",
            offset,
            limit,
            total: 3,
            rows,
          })}
          onDeleteRow={onDeleteRow}
        />
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    for (const row of rows)
      act(() => {
        container
          .querySelector(`[data-eidos-file-row-id="${row._id}"] h3`)!
          .dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              shiftKey: true,
            })
          )
      })
    expect(
      container
        .querySelector("[data-eidos-file-selection-count]")
        ?.getAttribute("data-eidos-file-selection-count")
    ).toBe("3")
    await act(async () => {
      container
        .querySelector('[data-eidos-file-row-id="row_b"]')!
        .dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: 50,
            clientY: 50,
          })
        )
    })
    const items = Array.from(
      document.body.querySelectorAll(
        '[data-eidos-file-record-menu] [role="menuitem"]'
      ),
      (item) => item.textContent?.trim()
    )
    expect(items).toContain("Delete 3 records")
    expect(items).toContain("Copy 3 record IDs")
    expect(items).not.toContain("Open record")
    expect(items).not.toContain("Delete record")
    expect(
      Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      ).find((item) => item.textContent === "Delete 3 records")?.disabled
    ).toBe(true)
    expect(onDeleteRow).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: "delete=false",
      settings: { capabilities: { delete: false } },
      disabled: false,
      multi: true,
    },
    {
      name: "metadata-only deletion",
      settings: { capabilities: { delete: "clear_meta" } },
      disabled: false,
      multi: true,
    },
    {
      name: "filesystem metadata",
      settings: { vtabModule: "fs_meta" },
      disabled: false,
      multi: true,
    },
    { name: "read-only source", settings: {}, disabled: true, multi: false },
  ])(
    "does not bypass $name through the Gallery host callback",
    async ({ settings, disabled, multi }) => {
      const rows = ["a", "b", "c"].map((id) => ({ _id: id, title: id }))
      const source = {
        getPage: vi.fn(async (_tableId, offset, limit) => ({
          tableId: "tasks",
          offset,
          limit,
          total: 3,
          rows,
        })),
      } as unknown as EidosFileEditorDataSource
      const onDeleteRowIds = vi.fn()
      const onDeleteRow = vi.fn()
      await act(async () => {
        root.render(
          <EidosFileEditorView
            source={source}
            table={{ ...table, table: { ...table.table, settings } }}
            view={view}
            plugins={[eidosFileGalleryPlugin]}
            disabled={disabled}
            onDeleteRow={onDeleteRow}
            onDeleteRowIds={onDeleteRowIds}
          />
        )
        for (let i = 0; i < 10; i++) await Promise.resolve()
      })
      if (multi)
        for (const row of rows)
          act(() =>
            container
              .querySelector(`[data-eidos-file-row-id="${row._id}"] h3`)!
              .dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  shiftKey: true,
                })
              )
          )
      await act(async () =>
        container
          .querySelector('[data-eidos-file-row-id="b"]')!
          .dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
          )
      )
      const item = Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      ).find((item) => item.textContent?.startsWith("Delete"))!
      expect(item.disabled).toBe(true)
      await act(async () => item.click())
      expect(onDeleteRowIds).not.toHaveBeenCalled()
      expect(onDeleteRow).not.toHaveBeenCalled()
    }
  )

  describe("selected record actions", () => {
    const rows = ["a", "b", "c", "d"].map((id) => ({
      _id: `row_${id}`,
      title: id.toUpperCase(),
    }))
    const loadPage = async (offset: number, limit: number) => ({
      tableId: "tasks",
      offset,
      limit,
      total: 4,
      rows,
    })
    const count = () =>
      container
        .querySelector("[data-eidos-file-selection-count]")
        ?.getAttribute("data-eidos-file-selection-count")
    const select = (id: string) =>
      act(() => {
        container
          .querySelector(`[data-eidos-file-row-id="row_${id}"] h3`)!
          .dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              shiftKey: true,
            })
          )
      })
    const context = async (id: string) =>
      act(async () => {
        container
          .querySelector(`[data-eidos-file-row-id="row_${id}"]`)!
          .dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: 50,
              clientY: 50,
            })
          )
      })
    const click = async (text: string) =>
      act(async () => {
        const item = Array.from(
          document.body.querySelectorAll<HTMLElement>(
            'button, [role="menuitem"]'
          )
        ).find((item) => item.textContent === text)
        expect(item, text).toBeDefined()
        item!.click()
        await Promise.resolve()
      })
    const render = async (
      extra: Partial<ComponentProps<typeof EidosFileGalleryView>> = {}
    ) =>
      act(async () => {
        root.render(
          <EidosFileGalleryView
            table={{ ...table, rowCount: 4 }}
            view={view}
            loadPage={loadPage}
            {...extra}
          />
        )
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

    it("confirms the frozen selection once, preserves cancel, and removes only successful IDs", async () => {
      const onDeleteRow = vi.fn(async () => undefined)
      const onDeleteRowIds = vi.fn(async (ids: readonly string[]) => ({
        tableId: "tasks",
        deletedCount: ids.length,
        rowCount: 1,
      }))
      const onRowCountChange = vi.fn()
      await render({ onDeleteRow, onDeleteRowIds, onRowCountChange })
      for (const id of ["a", "b", "c"]) select(id)
      await context("b")
      await click("Delete 3 records")
      expect(
        container
          .querySelector("[data-confirm-count]")
          ?.getAttribute("data-confirm-count")
      ).toBe("3")
      await click("Cancel delete")
      expect(onDeleteRowIds).not.toHaveBeenCalled()
      expect(count()).toBe("3")
      await context("b")
      await click("Delete 3 records")
      // A later selection is not added to a confirmation already opened.
      select("d")
      await click("Confirm delete B")
      expect(onDeleteRowIds).toHaveBeenCalledExactlyOnceWith([
        "row_a",
        "row_b",
        "row_c",
      ])
      expect(onDeleteRow).not.toHaveBeenCalled()
      expect(count()).toBe("1")
      expect(
        container.querySelectorAll("[data-eidos-file-row-id]")
      ).toHaveLength(1)
      expect(
        container.querySelector('[data-eidos-file-row-id="row_d"]')
      ).not.toBeNull()
      expect(onRowCountChange).toHaveBeenLastCalledWith(1)
    })

    it("keeps the selected menu target through a same-query background reload", async () => {
      const props = {
        onDeleteRow: vi.fn(async () => undefined),
        onDeleteRowIds: vi.fn(),
      }
      await render(props)
      for (const id of ["a", "b", "c"]) select(id)
      expect(count()).toBe("3")
      await render({ ...props, reloadToken: 1 })
      expect(count()).toBe("3")
      await context("b")
      expect(document.querySelector('[role="menu"]')?.textContent).toContain(
        "Delete 3 records"
      )
      expect(
        document.querySelector('[role="menu"]')?.textContent
      ).not.toContain("Open record")
    })

    it("keeps a failed selection and confirmation recoverable", async () => {
      const onDeleteRowIds = vi
        .fn()
        .mockRejectedValueOnce(new Error("Atomic deletion failed"))
        .mockResolvedValue({ tableId: "tasks", deletedCount: 3, rowCount: 1 })
      await render({ onDeleteRowIds })
      for (const id of ["a", "b", "c"]) select(id)
      await context("a")
      await click("Delete 3 records")
      await click("Confirm delete A")
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        "Atomic deletion failed"
      )
      expect(count()).toBe("3")
      expect(
        container.querySelectorAll("[data-eidos-file-row-id]")
      ).toHaveLength(4)
      await click("Confirm delete A")
      expect(onDeleteRowIds).toHaveBeenCalledTimes(2)
      expect(count()).toBe("0")
    })

    it("uses the selected IDs from the More menu and resets selection on an unselected context target", async () => {
      const onDeleteRow = vi.fn(async () => undefined)
      const onDeleteRowIds = vi.fn(async (ids: readonly string[]) => ({
        tableId: "tasks",
        deletedCount: ids.length,
        rowCount: 1,
      }))
      await render({ onDeleteRow, onDeleteRowIds })
      for (const id of ["a", "b", "c"]) select(id)
      await act(async () =>
        container
          .querySelector('[aria-label="More actions for B"]')!
          .dispatchEvent(
            new MouseEvent("pointerdown", { bubbles: true, button: 0 })
          )
      )
      expect(document.body.textContent).toContain("Delete 3 records")
      expect(
        document.querySelector('[role="menu"]')?.textContent
      ).not.toContain("Open details")
      await click("Delete 3 records")
      await click("Cancel delete")
      // This test mocks the confirmation; let the real DropdownMenu finish its
      // deferred focus restoration before opening the next context menu.
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(
          container.querySelector('[aria-label="More actions for B"]')
        )
      )
      await context("d")
      expect(count()).toBe("0")
      await click("Delete record")
      expect(
        container
          .querySelector("[data-confirm-count]")
          ?.getAttribute("data-confirm-count")
      ).toBe("1")
      await click("Confirm delete D")
      expect(onDeleteRow).toHaveBeenCalledExactlyOnceWith(rows[3])
      expect(onDeleteRowIds).not.toHaveBeenCalled()
    })

    it("dismisses stale menus and does not let an old completion close a new query's confirmation", async () => {
      let complete = () => {}
      const onDeleteRowIds = vi.fn(
        () =>
          new Promise<{
            tableId: string
            deletedCount: number
            rowCount: number
          }>((resolve) => {
            complete = () =>
              resolve({ tableId: "tasks", deletedCount: 3, rowCount: 1 })
          })
      )
      const props = {
        onDeleteRowIds,
        onDeleteRow: vi.fn(async () => undefined),
      }
      await render(props)
      for (const id of ["a", "b", "c"]) select(id)
      await context("b")
      await render({
        ...props,
        view: { ...view, query: "SELECT * FROM tb_tasks ORDER BY title DESC" },
      })
      expect(document.querySelector("[data-eidos-file-record-menu]")).toBeNull()
      await render(props)
      for (const id of ["a", "b", "c"]) select(id)
      await context("a")
      await click("Delete 3 records")
      await click("Confirm delete A")
      await render({ ...props, reloadToken: 1 })
      expect(container.querySelector("[data-confirm-count]")).toBeNull()
      expect(count()).toBe("3")
      await click("Clear")
      select("d")
      await context("d")
      await click("Delete record")
      await act(async () => {
        complete()
        await Promise.resolve()
      })
      expect(container.querySelector("[data-confirm-count]")).not.toBeNull()
      expect(count()).toBe("1")
      expect(
        container.querySelectorAll("[data-eidos-file-row-id]")
      ).toHaveLength(4)
    })

    it("includes selected identities that were evicted from the 300-row window", async () => {
      const loadMany = async (offset: number, limit: number) => ({
        tableId: "tasks",
        offset,
        limit,
        total: 1000,
        rows: Array.from({ length: 100 }, (_, i) => ({
          _id: `row_${offset + i}`,
          title: `Task ${offset + i}`,
        })),
      })
      const onDeleteRowIds = vi.fn(async (ids: readonly string[]) => ({
        tableId: "tasks",
        deletedCount: ids.length,
        rowCount: 996,
      }))
      await render({ loadPage: loadMany, onDeleteRowIds })
      for (const id of ["0", "1", "2"]) select(id)
      await act(async () => {
        const scroller = container.querySelector<HTMLElement>(
          "[data-eidos-file-gallery-scroll]"
        )!
        scroller.scrollTop =
          Number(
            container.querySelector<HTMLElement>(
              "[data-eidos-file-physical-size]"
            )!.dataset.eidosFilePhysicalSize
          ) - 640
        scroller.dispatchEvent(new Event("scroll"))
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(
        container.querySelector('[data-eidos-file-row-id="row_0"]')
      ).toBeNull()
      expect(count()).toBe("3")
      const last = container
        .querySelector<HTMLElement>("[data-eidos-file-row-id]")!
        .dataset.eidosFileRowId!.slice(4)
      select(last)
      await context(last)
      await click("Delete 4 records")
      await click(`Confirm delete Task ${last}`)
      expect(onDeleteRowIds).toHaveBeenCalledExactlyOnceWith([
        "row_0",
        "row_1",
        "row_2",
        `row_${last}`,
      ])
      expect(count()).toBe("0")
    })

    it("explains the batch limit in both menus and deletes 500 IDs in one action", async () => {
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
        function (this: HTMLElement) {
          return this.hasAttribute("data-eidos-file-virtual-index") ? 108 : 640
        }
      )
      const records = Array.from({ length: 501 }, (_, i) => ({
        _id: `row_${i}`,
        title: `Task ${i}`,
      }))
      const loadPage = async (offset: number, limit: number) => ({
        tableId: "tasks",
        offset,
        limit,
        total: records.length,
        rows: records.slice(offset, offset + limit),
      })
      const onDeleteRowIds = vi.fn(async (ids: readonly string[]) => ({
        tableId: "tasks",
        deletedCount: ids.length,
        rowCount: records.length - ids.length,
      }))
      await render({
        table: { ...table, rowCount: records.length },
        loadPage,
        onDeleteRowIds,
      })
      const scroller = container.querySelector<HTMLElement>(
        "[data-eidos-file-gallery-scroll]"
      )!
      const scrollEnd = () =>
        Number(
          container.querySelector<HTMLElement>(
            "[data-eidos-file-physical-size]"
          )!.dataset.eidosFilePhysicalSize
        ) - 640
      for (let offset = 0; ; offset += 500) {
        const scrollTop = Math.min(offset, scrollEnd())
        await act(async () => {
          scroller.scrollTop = scrollTop
          scroller.dispatchEvent(new Event("scroll"))
        })
        act(() => {
          for (const card of container.querySelectorAll(
            '[data-eidos-file-row-id]:not([data-eidos-file-selected="true"]) h3'
          )) {
            card.dispatchEvent(
              new MouseEvent("click", {
                bubbles: true,
                cancelable: true,
                shiftKey: true,
              })
            )
          }
        })
        if (scrollTop >= scrollEnd()) break
      }
      const hint = "Select 500 or fewer records to delete"
      expect(count()).toBe("501")
      expect(container.querySelector('[role="status"]')?.textContent).toContain(
        hint
      )
      await act(async () =>
        container
          .querySelector('[data-eidos-file-row-id="row_499"] h3')!
          .dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "F10",
              shiftKey: true,
              bubbles: true,
              cancelable: true,
            })
          )
      )
      let menu = document.querySelector('[role="menu"]')!
      expect(menu.textContent).toContain(hint)
      const contextDelete = menu.querySelector<HTMLButtonElement>(
        '[data-menu-action="core/delete-record"] button[role="menuitem"]'
      )!
      expect(contextDelete.disabled).toBe(true)
      expect(
        menu.querySelector<HTMLButtonElement>(
          '[data-menu-action="core/copy-record-id"] button[role="menuitem"]'
        )?.disabled
      ).toBe(false)
      await act(async () => {
        contextDelete.click()
        menu.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
      })
      await act(async () =>
        container
          .querySelector('[aria-label="More actions for Task 499"]')!
          .dispatchEvent(
            new MouseEvent("pointerdown", { bubbles: true, button: 0 })
          )
      )
      menu = document.querySelector('[role="menu"]')!
      expect(menu.textContent).toContain(hint)
      expect(menu.querySelector('[aria-disabled="true"]')?.textContent).toBe(
        "Delete 501 records"
      )
      expect(container.querySelector("[data-confirm-count]")).toBeNull()
      expect(onDeleteRowIds).not.toHaveBeenCalled()
      await act(async () =>
        menu.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
      )
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(
          container.querySelector('[aria-label="More actions for Task 499"]')
        )
      )
      act(() =>
        container
          .querySelector('[data-eidos-file-row-id="row_500"] h3')!
          .dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              ctrlKey: true,
            })
          )
      )
      expect(count()).toBe("500")
      expect(container.textContent).not.toContain(hint)
      await context("499")
      await click("Delete 500 records")
      await click("Confirm delete Task 499")
      expect(onDeleteRowIds).toHaveBeenCalledExactlyOnceWith(
        records.slice(0, -1).map(({ _id }) => _id)
      )
      expect(count()).toBe("0")
    })
  })

  it("does not select retained records while a replacement query is pending", async () => {
    const page = (id: string): EidosFileRowPage => ({
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 1,
      rows: [{ _id: id, title: id }],
    })
    const first = async () => page("original")
    let resolveNext: (result: EidosFileRowPage) => void = () => {}
    const pending = new Promise<EidosFileRowPage>((resolve) => {
      resolveNext = resolve
    })
    const second = () => pending
    const render = async (loadPage: typeof first) => {
      await act(async () => {
        root.render(
          <EidosFileGalleryView
            table={table}
            view={view}
            loadPage={loadPage}
            onOpenRecord={() => {}}
          />
        )
        await Promise.resolve()
      })
    }
    const selectCard = () =>
      act(() => {
        container
          .querySelector("article h3")
          ?.dispatchEvent(
            new MouseEvent("click", { bubbles: true, shiftKey: true })
          )
      })
    await render(first)
    selectCard()
    expect(
      container.querySelectorAll('[data-eidos-file-selected="true"]')
    ).toHaveLength(1)
    await render(second)
    expect(container.textContent).toContain("original")
    selectCard()
    expect(
      container.querySelectorAll('[data-eidos-file-selected="true"]')
    ).toHaveLength(0)
    await act(async () => {
      resolveNext(page("replacement"))
      await pending
    })
    selectCard()
    expect(
      container
        .querySelector('[data-eidos-file-selected="true"]')
        ?.getAttribute("data-eidos-file-row-id")
    ).toBe("replacement")
  })

  it("loads paged cards and opens the record inspector", async () => {
    const onOpenRecordInTab = vi.fn()
    const loadPage = vi.fn(
      async (offset: number, limit: number, _totalHint?: number) => ({
        tableId: "tasks",
        offset,
        limit,
        total: 3,
        rows:
          offset === 0
            ? [
                { _id: "row_1", title: "Write RFC", status: "todo" },
                { _id: "row_2", title: "Ship Eidos File", status: null },
              ]
            : [{ _id: "row_3", title: "Review UX", status: "todo" }],
      })
    )

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={table}
          view={view}
          loadPage={loadPage}
          onOpenRecordInTab={onOpenRecordInTab}
        />
      )
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(container.firstElementChild?.classList).toContain(
      "eidos-file-detail-layout"
    )
    expect(loadPage).toHaveBeenCalledWith(0, 100)
    expect(container.textContent).toContain("Write RFC")
    expect(container.textContent).toContain("todo")
    expect(container.querySelector('[role="list"]')).not.toBeNull()
    expect(
      container.querySelector('[role="list"] > [role="presentation"]')
    ).not.toBeNull()
    expect(container.querySelectorAll('[role="listitem"]')).toHaveLength(3)
    expect(
      container
        .querySelector('[data-eidos-file-row-id="row_1"]')
        ?.getAttribute("aria-posinset")
    ).toBe("1")
    expect(
      container
        .querySelector('[data-eidos-file-row-id="row_1"]')
        ?.getAttribute("aria-setsize")
    ).toBe("3")
    expect(
      container
        .querySelector('[data-eidos-file-row-id="row_3"]')
        ?.getAttribute("aria-posinset")
    ).toBe("3")
    expect(
      Array.from(container.querySelectorAll("button")).some((button) =>
        button.textContent?.includes("Load more")
      )
    ).toBe(false)

    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-eidos-file-row-id="row_1"] h3')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }))
    })
    expect(
      container.querySelector('[data-testid="record-inspector"]')?.textContent
    ).toContain("Write RFC:preview")
    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Open mocked record in tab")
        ?.click()
    })
    expect(onOpenRecordInTab).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "row_1", title: "Write RFC" })
    )

    expect(loadPage).toHaveBeenLastCalledWith(2, 100, 3)
    expect(container.textContent).toContain("Review UX")
  })

  it("routes cover clicks to the host while its record route is active and restores image previews afterwards", async () => {
    contextMocks.assetSession = {
      services: {
        resolveAsset: async (
          request: Parameters<HostServices["resolveAsset"]>[0]
        ) => ({
          leaseId: `lease-${request.entryId}-${request.purpose}`,
          entryId: request.entryId,
          purpose: request.purpose,
          mediaType: "image/png",
          name: "photo.png",
          size: "1",
          expiresAt: "2099-01-01T00:00:00.000Z",
          resourceToken: "blob:cover",
        }),
        releaseAsset: async () => undefined,
      } as unknown as HostServices,
      serviceCapabilities: {
        canOpenSource: true,
        canCreateSource: false,
        canRequestPermission: false,
        canSaveCopy: false,
        canReconcileCommit: false,
        canResolveConflict: false,
        canRecover: false,
        canUseAssets: true,
      },
      state: {
        sessionId: "cover-session",
        phase: "ready-clean",
        capabilities: {
          canWriteCurrent: false,
          canSaveCopy: false,
          canRequestPermission: false,
          hasRecovery: false,
          assetReadSchemes: ["relative"],
          assetWriteSchemes: [],
          casGuarantee: "none",
          atomicReplace: false,
          durability: "best-effort",
        },
        limits: {
          sourceBytesMax: "16777216",
          candidateBytesMax: "16777216",
          recoveryBytesMax: "0",
          recoveryEntriesMax: 0,
          recoveryRetentionSecondsMax: 0,
          assetBytesMax: "16777216",
          assetPreviewBytesMax: "1048576",
          concurrentAssetLeasesMax: 8,
          concurrentSessionsMax: 1,
        },
      },
    }
    contextMocks.assetPresenter = {
      renderImage: ({ altText }) => <img alt={altText} />,
      activate: async () => undefined,
    }
    const coverField = {
      ...table.fields[0]!,
      id: "cover",
      name: "Cover",
      type: "file",
      tableColumnName: "cover",
      isRecordLabel: false,
      storageCodec: "json_array",
    } as const
    const coverTable = {
      ...table,
      fields: [...table.fields, coverField],
      rowCount: 1,
    }
    const coverView = {
      ...view,
      properties: { cardDisplay: "cover-only", coverField: "cover" },
    }
    const row = {
      _id: "photo",
      title: "Photo",
      cover: encodeEidosFileAttachmentPaths(["photo.png"]),
    }
    const source = {
      getPage: vi.fn(async (_tableId, offset, limit) => ({
        tableId: table.table.id,
        offset,
        limit,
        total: 1,
        rows: [row],
      })),
    } as unknown as EidosFileEditorDataSource
    const open = vi.fn()
    const inspect = vi.fn()
    const render = async (sidebarOpen: boolean) => {
      await act(async () => {
        root.render(
          <EidosFileEditorView
            source={source}
            table={coverTable}
            view={coverView}
            plugins={[eidosFileGalleryPlugin]}
            onOpenRecord={sidebarOpen ? open : undefined}
            onInspectedRowChange={inspect}
          />
        )
        for (let index = 0; index < 10; index++) await Promise.resolve()
      })
    }
    await render(true)
    const button = container.querySelector<HTMLButtonElement>(
      "[data-eidos-file-entry-cover]"
    )!
    expect(button).not.toBeNull()
    expect(button.disabled).toBe(false)
    await act(async () => button.click())
    expect(open).toHaveBeenCalledExactlyOnceWith("photo")
    expect(inspect).not.toHaveBeenCalled()
    expect(
      document.querySelector("[data-eidos-file-attachment-preview]")
    ).toBeNull()
    await render(false)
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>("[data-eidos-file-entry-cover]")!
        .click()
    )
    expect(
      document.querySelector("[data-eidos-file-attachment-preview]")
    ).not.toBeNull()
    expect(open).toHaveBeenCalledTimes(1)
    expect(inspect).not.toHaveBeenCalled()
  })

  it("stretches cards to the tallest card in each Gallery row", async () => {
    const loadPage = vi.fn(
      async (offset: number, limit: number, _totalHint?: number) => ({
        tableId: "tasks",
        offset,
        limit,
        total: 3,
        rows:
          offset === 0
            ? [
                { _id: "row_1", title: "Write RFC", status: "todo" },
                { _id: "row_2", title: "Ship Eidos File", status: null },
              ]
            : [{ _id: "row_3", title: "Review UX", status: "todo" }],
      })
    )

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={table}
          view={view}
          loadPage={loadPage}
          onOpenRecordInTab={vi.fn()}
        />
      )
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const cards = Array.from(
      container.querySelectorAll<HTMLElement>('[role="listitem"]')
    )
    expect(cards.length).toBeGreaterThan(1)
    const virtualRow = cards[0]?.parentElement
    expect(virtualRow?.classList).toContain("grid")
    expect(virtualRow?.classList).toContain("items-stretch")
    expect(cards.every((card) => card.style.height === "")).toBe(true)
  })

  it("loads the complete Gallery record only when its inspector opens", async () => {
    let resolveRow:
      | ((row: { _id: string; title: string; notes: string }) => void)
      | undefined
    const loadRow = vi.fn(
      () =>
        new Promise<{ _id: string; title: string; notes: string }>(
          (resolve) => {
            resolveRow = resolve
          }
        )
    )

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={table}
          view={view}
          loadPage={vi.fn(async (offset, limit) => ({
            tableId: "tasks",
            offset,
            limit,
            total: 1,
            rows: [{ _id: "row_1", title: "Write RFC", status: "todo" }],
          }))}
          loadRow={loadRow}
        />
      )
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-eidos-file-row-id="row_1"] h3')
        ?.click()
    })
    expect(loadRow).toHaveBeenCalledWith("row_1")
    expect(
      container
        .querySelector('[data-testid="record-inspector"]')
        ?.getAttribute("data-loading")
    ).toBe("true")

    await act(async () => {
      resolveRow?.({
        _id: "row_1",
        title: "Write RFC",
        notes: "Loaded from the Eidos File",
      })
      await Promise.resolve()
    })
    expect(
      container.querySelector('[data-testid="record-inspector"]')?.textContent
    ).toContain("Write RFC:Loaded from the Eidos File")
  })

  it("uses the real viewport width before the first Gallery paint", async () => {
    const viewportObservers = new Set<ResizeObserverCallback>()
    let width = 900
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => width,
    })
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(readonly callback: ResizeObserverCallback) {}
        observe(element: HTMLElement) {
          if (element.hasAttribute("data-eidos-file-gallery-scroll"))
            viewportObservers.add(this.callback)
        }
        unobserve() {}
        disconnect() {}
      }
    )
    const columns = () =>
      container
        .querySelector("[data-eidos-file-gallery-scroll]")
        ?.getAttribute("data-eidos-file-column-count")

    ;(
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = false
    try {
      flushSync(() => {
        root.render(
          <EidosFileGalleryView
            table={table}
            view={view}
            loadPage={vi.fn(
              () => new Promise<EidosFileRowPage>(() => undefined)
            )}
          />
        )
      })

      expect(columns()).toBe("3")
    } finally {
      ;(
        globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
      ).IS_REACT_ACT_ENVIRONMENT = true
    }
    const notify = async () => {
      await act(async () => {
        for (const observer of viewportObservers)
          observer(
            [{ contentRect: { width: width - 32 } }] as ResizeObserverEntry[],
            {} as ResizeObserver
          )
      })
    }
    expect(viewportObservers.size).toBeGreaterThan(0)
    await notify()
    expect(columns()).toBe("3")
    width = 850
    await notify()
    expect(columns()).toBe("2")
  })

  it("retains measured row spacing when deletion refreshes equivalent field metadata", async () => {
    const observers: Array<{
      callback: ResizeObserverCallback
      elements: Set<Element>
    }> = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        elements = new Set<Element>()
        constructor(callback: ResizeObserverCallback) {
          observers.push({ callback, elements: this.elements })
        }
        observe(element: Element) {
          this.elements.add(element)
        }
        unobserve(element: Element) {
          this.elements.delete(element)
        }
        disconnect() {
          this.elements.clear()
        }
      }
    )
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get() {
        return this.hasAttribute("data-eidos-file-virtual-index") ? 82 : 640
      },
    })
    let rows = Array.from({ length: 7 }, (_, index) => ({
      _id: `row_${index}`,
      title: `Card ${index}`,
    }))
    const loadPage = async (offset: number, limit: number) => ({
      tableId: "tasks",
      offset,
      limit,
      total: rows.length,
      rows,
    })
    const render = async (reloadToken: number) =>
      act(async () => {
        root.render(
          <EidosFileGalleryView
            table={{
              ...table,
              fields: table.fields.map((field) => ({ ...field })),
              rowCount: rows.length,
            }}
            view={view}
            loadPage={loadPage}
            reloadToken={reloadToken}
          />
        )
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    const offsets = () =>
      [
        ...container.querySelectorAll<HTMLElement>(
          "[data-eidos-file-virtual-index]"
        ),
      ].map((row) =>
        Number(row.style.transform.match(/translate3d\(0, ([\d.]+)px/)?.[1])
      )
    await render(0)
    // The browser reports the initial real sizes. Equivalent metadata refreshes
    // do not resize these elements, so no second ResizeObserver entry follows.
    await act(async () => {
      for (const observer of observers) {
        const entries = [...observer.elements].map((target) => ({
          target,
          contentRect: { width: 1024, height: 82 },
          borderBoxSize: [{ inlineSize: 1024, blockSize: 82 }],
        })) as unknown as ResizeObserverEntry[]
        observer.callback(entries, {} as ResizeObserver)
      }
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    const before = offsets()
    expect(before[1] - before[0]).toBe(94)
    rows = rows.slice(1)
    await render(1)
    const after = offsets()
    expect(after[1] - after[0]).toBe(94)
  })

  it("selects referenced gallery cards when the view finishes loading", async () => {
    await act(async () => {
      root.render(
        <ViewRowSelection.Provider
          value={[
            { id: "a", index: 0 },
            { id: "b", index: 1 },
          ]}
        >
          <EidosFileGalleryView
            table={table}
            view={view}
            loadPage={async (offset, limit) => ({
              tableId: "tasks",
              offset,
              limit,
              total: 2,
              rows: [
                { _id: "a", title: "A" },
                { _id: "b", title: "B" },
              ],
            })}
          />
        </ViewRowSelection.Provider>
      )
    })
    expect(
      container.querySelector('[data-eidos-file-selection-count="2"]')
    ).toBeTruthy()
  })

  it.each(["search", "record"])(
    "loads and reveals a paged %s target",
    async (mode) => {
      const loadPage = vi.fn(
        async (offset: number, limit: number, _totalHint?: number) => ({
          tableId: "tasks",
          offset,
          limit,
          total: 3,
          rows:
            offset === 0
              ? [
                  { _id: "row_1", title: "Write RFC", status: "todo" },
                  { _id: "row_2", title: "Ship Eidos File", status: null },
                ]
              : [{ _id: "row_3", title: "Review UX", status: "todo" }],
        })
      )
      const onRowCountChange = vi.fn()

      await act(async () => {
        root.render(
          <EidosFileGalleryView
            table={table}
            view={view}
            searchResultIndex={mode === "search" ? 2 : null}
            recordFocus={
              mode === "record"
                ? {
                    row: { _id: "row_3", title: "Review UX" },
                    index: 2,
                    token: 1,
                  }
                : undefined
            }
            loadPage={loadPage}
            onRowCountChange={onRowCountChange}
          />
        )
        await Promise.resolve()
        await Promise.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

      expect(loadPage).toHaveBeenLastCalledWith(2, 100, 3)
      expect(onRowCountChange).toHaveBeenLastCalledWith(3)
      expect(
        container
          .querySelector('[data-eidos-file-row-id="row_3"]')
          ?.getAttribute("aria-current")
      ).toBe("true")
    }
  )

  it("keeps repeated relative covers inert without a Host lease", async () => {
    const coverTable: EidosFileTableSnapshot = {
      ...table,
      fields: [
        ...table.fields,
        {
          id: "0198c72d-82b5-7000-8000-000000000003",
          tableId: "0198c72d-82b5-7000-8000-000000000010",
          name: "Cover",
          type: "file",
          tableName: "tb_tasks",
          tableColumnName: "cover",
          property: null,
          storageCodec: "json_array",
          valueKind: "source",
          isHidden: false,
          isDerived: false,
          sourceTableColumnName: null,
          dependsOn: null,
        },
      ],
      rowCount: 2,
    }
    const coverView: EidosFileViewInfo = {
      ...view,
      properties: {
        ...view.properties,
        coverField: "0198c72d-82b5-7000-8000-000000000003",
      },
    }
    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={coverTable}
          view={coverView}
          loadPage={vi.fn(async (offset, limit) => ({
            tableId: "tasks",
            offset,
            limit,
            total: 2,
            rows: [
              {
                _id: "row_1",
                title: "First",
                cover: encodeEidosFileAttachmentPaths(["assets/shared.png"]),
              },
              {
                _id: "row_2",
                title: "Second",
                cover: encodeEidosFileAttachmentPaths(["assets/shared.png"]),
              },
            ],
          }))}
        />
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(container.querySelectorAll("img")).toHaveLength(0)
    expect(
      container.querySelectorAll('[role="img"][aria-label="shared.png"]')
    ).toHaveLength(2)
    expect(container.querySelectorAll("code")).toHaveLength(0)
    expect(container.textContent).not.toContain("assets/shared.png")
  })

  it("deletes a loaded card without resetting or reloading the gallery", async () => {
    const rows = [
      { _id: "row_1", title: "First", status: "todo" },
      { _id: "row_2", title: "Second", status: "todo" },
    ]
    const loadPage = vi.fn(
      async (offset: number, limit: number, _totalHint?: number) => ({
        tableId: "tasks",
        offset,
        limit,
        total: rows.length,
        rows,
      })
    )
    const onDeleteRow = vi.fn(async () => undefined)
    const onRowCountChange = vi.fn()

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={{ ...table, rowCount: rows.length }}
          view={view}
          loadPage={loadPage}
          onDeleteRow={onDeleteRow}
          onRowCountChange={onRowCountChange}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="More actions for First"]'
        )
        ?.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, button: 0 })
        )
    })
    await act(async () => {
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      )
        .find((item) => item.textContent?.includes("Delete record"))
        ?.click()
    })
    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Confirm delete First")
        ?.click()
      await Promise.resolve()
    })

    expect(onDeleteRow).toHaveBeenCalledWith(rows[0])
    expect(container.textContent).not.toContain("First")
    expect(container.textContent).toContain("Second")
    expect(loadPage).toHaveBeenCalledTimes(1)
    expect(onRowCountChange).toHaveBeenLastCalledWith(1)
  })

  it("keeps record details viewable while blocking Gallery mutations", async () => {
    const row = { _id: "row_1", title: "First", status: "todo" }
    const onDeleteRow = vi.fn(async () => undefined)
    const onCellEdit = vi.fn()

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={{ ...table, rowCount: 1 }}
          view={view}
          disabled
          loadPage={vi.fn(async (offset, limit) => ({
            tableId: "tasks",
            offset,
            limit,
            total: 1,
            rows: [row],
          }))}
          onCellEdit={onCellEdit}
          onDeleteRow={onDeleteRow}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-eidos-file-row-id="row_1"] h3')
        ?.click()
    })
    expect(
      container.querySelector<HTMLElement>('[data-testid="record-inspector"]')
        ?.dataset.disabled
    ).toBe("true")

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="More actions for First"]'
        )
        ?.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, button: 0 })
        )
    })
    expect(
      Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).some((item) => item.textContent?.includes("Delete record"))
    ).toBe(false)
    expect(onCellEdit).not.toHaveBeenCalled()
    expect(onDeleteRow).not.toHaveBeenCalled()
  })

  it("keeps the virtual window mounted while a page refresh is pending", async () => {
    let resolveRefresh: ((page: EidosFileRowPage) => void) | undefined
    const loadPage = vi
      .fn<(offset: number, limit: number) => Promise<EidosFileRowPage>>()
      .mockResolvedValueOnce({
        tableId: "tasks",
        offset: 0,
        limit: 100,
        total: 1,
        rows: [{ _id: "row_1", title: "Before refresh", status: "todo" }],
      })
      .mockImplementationOnce(
        () =>
          new Promise<EidosFileRowPage>((resolve) => {
            resolveRefresh = resolve
          })
      )

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={{ ...table, rowCount: 1 }}
          view={view}
          reloadToken={0}
          loadPage={loadPage}
        />
      )
      await Promise.resolve()
    })
    expect(container.textContent).toContain("Before refresh")

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={{ ...table, rowCount: 1 }}
          view={view}
          reloadToken={1}
          loadPage={loadPage}
        />
      )
      await Promise.resolve()
    })

    expect(container.textContent).toContain("Before refresh")
    expect(container.textContent).not.toContain("Loading gallery")
    expect(
      container
        .querySelector("[data-eidos-file-gallery-scroll]")
        ?.getAttribute("aria-busy")
    ).toBe("true")

    await act(async () => {
      resolveRefresh?.({
        tableId: "tasks",
        offset: 0,
        limit: 100,
        total: 1,
        rows: [{ _id: "row_2", title: "After refresh", status: "todo" }],
      })
      await Promise.resolve()
    })

    expect(container.textContent).not.toContain("Before refresh")
    expect(container.textContent).toContain("After refresh")
    expect(
      container
        .querySelector("[data-eidos-file-gallery-scroll]")
        ?.getAttribute("aria-busy")
    ).toBe("false")
  })

  it("keeps a ready Gallery inert through rapid view changes and a failed read, then swaps on retry", async () => {
    const intermediate = { ...view, id: "intermediate", name: "Intermediate" }
    const destination = {
      ...view,
      id: "destination",
      name: "With extension",
      properties: { ...view.properties, cardDisplay: "cover-only" },
    }
    const page = (id: string): EidosFileRowPage => ({
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 1,
      rows: [{ _id: id, title: id }],
    })
    const stale = deferredPage()
    const next = deferredPage()
    const retry = deferredPage()
    const loadFirst = vi.fn(async () => page("before"))
    const loadSecond = vi.fn(() => stale.promise)
    const loadDestination = vi
      .fn(() => retry.promise)
      .mockImplementationOnce(() => next.promise)
    const render = async (
      nextView: EidosFileViewInfo,
      loadPage: () => Promise<EidosFileRowPage>
    ) => {
      await act(async () =>
        root.render(
          <EidosFileGalleryView
            table={table}
            view={nextView}
            loadPage={loadPage}
          />
        )
      )
    }
    await render(view, loadFirst)
    const scroller = container.querySelector<HTMLElement>(
      "[data-eidos-file-gallery-scroll]"
    )!
    const list = scroller.querySelector('[role="list"]')!
    const before = list.querySelector("article")!
    scroller.scrollTop = 50

    await render(intermediate, loadSecond)
    expect(list.querySelector("article")).toBe(before)
    expect(list.getAttribute("aria-label")).toBe("Cards records")
    expect(list.hasAttribute("inert")).toBe(true)
    expect(scroller.getAttribute("aria-busy")).toBe("true")
    expect(scroller.scrollTop).toBe(50)
    expect(container.textContent).not.toContain("Loading gallery")

    await render(destination, loadDestination)
    await act(async () => stale.resolve(page("stale")))
    expect(list.querySelector("article")).toBe(before)
    expect(scroller.querySelector("[data-eidos-file-row-id=stale]")).toBeNull()
    await act(async () => next.reject(new Error("Fixture read failed")))
    expect(list.querySelector("article")).toBe(before)
    expect(list.hasAttribute("inert")).toBe(true)
    expect(scroller.querySelector('[role="alert"]')?.textContent).toContain(
      "Fixture read failed"
    )
    expect(scroller.getAttribute("aria-busy")).toBe("false")

    await act(async () =>
      scroller
        .querySelector<HTMLButtonElement>('[role="alert"] button')
        ?.click()
    )
    await act(async () => retry.resolve(page("after")))
    expect(scroller.querySelector('[role="list"]')).toBe(list)
    expect(list.querySelector("[data-eidos-file-row-id=after]")).not.toBeNull()
    expect(list.getAttribute("aria-label")).toBe("With extension records")
    expect(list.hasAttribute("inert")).toBe(false)
    expect(scroller.scrollTop).toBe(0)
    expect(scroller.querySelector('[role="alert"]')).toBeNull()
    expect(loadFirst).toHaveBeenCalledTimes(1)
    expect(loadSecond).toHaveBeenCalledTimes(1)
    expect(loadDestination).toHaveBeenCalledTimes(2)
  })

  it("retains a ready empty state while switching Gallery views", async () => {
    const emptyPage: EidosFileRowPage = {
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 0,
      rows: [],
    }
    const loadEmpty = async () => emptyPage
    const next = deferredPage()
    const loadNext = () => next.promise
    const destination = { ...view, id: "destination", name: "Filtered Gallery" }
    await act(async () =>
      root.render(
        <EidosFileGalleryView table={table} view={view} loadPage={loadEmpty} />
      )
    )
    await act(async () =>
      root.render(
        <EidosFileGalleryView
          table={table}
          view={destination}
          loadPage={loadNext}
        />
      )
    )
    expect(container.textContent).toContain("No records in this view.")
    expect(container.textContent).not.toContain("Loading gallery")
    await act(async () =>
      next.resolve({
        ...emptyPage,
        total: 1,
        rows: [{ _id: "ready", title: "Ready" }],
      })
    )
    expect(container.textContent).toContain("Ready")
  })

  it("keeps a million-record gallery bounded and loads the target window on scroll", async () => {
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: "tasks",
      offset,
      limit,
      total: 1_000_000,
      rows: Array.from({ length: 100 }, (_, index) => ({
        _id: `row_${offset + index}`,
        title: `Task ${offset + index}`,
        status: "todo",
      })),
    }))

    await act(async () => {
      root.render(
        <EidosFileGalleryView table={table} view={view} loadPage={loadPage} />
      )
      await Promise.resolve()
    })

    const initialMountedCards =
      container.querySelectorAll('[role="listitem"]').length
    expect(initialMountedCards).toBeGreaterThan(0)
    expect(initialMountedCards).toBeLessThan(100)
    const virtualList = container.querySelector<HTMLElement>(
      '[role="list"][data-eidos-file-physical-size]'
    )
    expect(virtualList?.dataset.eidosFileEndPadding).toBe("48")
    expect(Number(virtualList?.dataset.eidosFileLogicalSize)).toBeGreaterThan(
      EIDOS_FILE_VIRTUAL_SCROLL_MAX_SIZE
    )
    expect(Number(virtualList?.dataset.eidosFilePhysicalSize)).toBe(
      EIDOS_FILE_VIRTUAL_SCROLL_MAX_SIZE
    )
    expect(Number(virtualList?.dataset.eidosFileMeasurementCount)).toBe(
      EIDOS_FILE_VIRTUAL_SCROLL_MAX_ITEMS
    )

    await act(async () => {
      const scroller = container.querySelector<HTMLElement>(
        "[data-eidos-file-gallery-scroll]"
      )
      if (!scroller) return
      const physicalSize = Number(
        scroller.querySelector<HTMLElement>("[data-eidos-file-physical-size]")
          ?.dataset.eidosFilePhysicalSize
      )
      scroller.scrollTop = Math.max(0, physicalSize - 640)
      scroller.dispatchEvent(new Event("scroll"))
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(loadPage).toHaveBeenCalledWith(999_900, 100, 1_000_000)
    expect(
      container
        .querySelector("[data-eidos-file-gallery-scroll]")
        ?.getAttribute("data-eidos-file-window-start")
    ).toBe("999900")
    expect(
      Number(
        container
          .querySelector("[data-eidos-file-gallery-scroll]")
          ?.getAttribute("data-eidos-file-window-size")
      )
    ).toBeLessThanOrEqual(300)
    expect(container.querySelectorAll('[role="listitem"]').length).toBeLessThan(
      100
    )

    await act(async () => {
      const scroller = container.querySelector<HTMLElement>(
        "[data-eidos-file-gallery-scroll]"
      )
      if (!scroller) return
      scroller.scrollTop = 0
      scroller.dispatchEvent(new Event("scroll"))
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(loadPage).toHaveBeenLastCalledWith(0, 100, 1_000_000)
    expect(
      container
        .querySelector("[data-eidos-file-gallery-scroll]")
        ?.getAttribute("data-eidos-file-window-start")
    ).toBe("0")
  })

  it("keeps the visible record anchored when responsive columns change", async () => {
    const visibleRowPositions = (scrollTop: number) => {
      const wrappers = Array.from(
        container.querySelectorAll<HTMLElement>('[role="list"] > [data-index]')
      )
        .map((wrapper) => ({
          wrapper,
          start:
            Number(
              wrapper.style.transform.match(
                /translate3d\(0(?:px)?,\s*([\d.]+)px/
              )?.[1]
            ) || 0,
        }))
        .sort((left, right) => left.start - right.start)
      const visible =
        wrappers.find(
          (candidate, index) =>
            candidate.start <= scrollTop &&
            (wrappers[index + 1]?.start ?? Number.POSITIVE_INFINITY) > scrollTop
        ) ?? wrappers.at(0)
      return Array.from(
        visible?.wrapper.querySelectorAll<HTMLElement>("[aria-posinset]") ?? []
      ).map((card) => Number(card.getAttribute("aria-posinset")))
    }
    const rows = Array.from({ length: 100 }, (_, index) => ({
      _id: `row_${index}`,
      title: `Task ${index}`,
      status: "todo",
    }))
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: "tasks",
      offset,
      limit,
      total: rows.length,
      rows: rows.slice(offset, offset + limit),
    }))
    const smallView: EidosFileViewInfo = {
      ...view,
      properties: { ...view.properties, cardSize: "small" },
    }

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={{ ...table, rowCount: rows.length }}
          view={smallView}
          loadPage={loadPage}
        />
      )
      await Promise.resolve()
    })

    const scroller = container.querySelector<HTMLElement>(
      "[data-eidos-file-gallery-scroll]"
    )
    expect(scroller).not.toBeNull()
    if (!scroller) return

    await act(async () => {
      scroller.scrollTop = 3_200
      scroller.dispatchEvent(new Event("scroll"))
      await Promise.resolve()
    })
    const previousScrollTop = scroller.scrollTop
    const previousPositions = visibleRowPositions(previousScrollTop)
    expect(previousPositions.length).toBeGreaterThan(0)
    const anchorPosition = previousPositions[0]
    scrollTo.mockClear()

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={{ ...table, rowCount: rows.length }}
          view={{
            ...smallView,
            properties: { ...smallView.properties, cardSize: "large" },
          }}
          loadPage={loadPage}
        />
      )
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 80))
    })

    expect(scrollTo).toHaveBeenCalled()
    expect(scroller.scrollTop).not.toBe(previousScrollTop)
    expect(visibleRowPositions(scroller.scrollTop)).toContain(anchorPosition)
  })

  it("keeps a distant virtual row wrapper mounted when its page arrives", async () => {
    let resolveTargetPage: ((page: EidosFileRowPage) => void) | undefined
    const loadPage = vi.fn((offset: number, limit: number) => {
      if (offset === 0) {
        return Promise.resolve({
          tableId: "tasks",
          offset,
          limit,
          total: 100_000,
          rows: Array.from({ length: 100 }, (_, index) => ({
            _id: `row_${index}`,
            title: `Task ${index}`,
            status: "todo",
          })),
        })
      }
      return new Promise<EidosFileRowPage>((resolve) => {
        resolveTargetPage = resolve
      })
    })

    await act(async () => {
      root.render(
        <EidosFileGalleryView table={table} view={view} loadPage={loadPage} />
      )
      await Promise.resolve()
    })

    await act(async () => {
      const scroller = container.querySelector<HTMLElement>(
        "[data-eidos-file-gallery-scroll]"
      )
      if (!scroller) return
      const physicalSize = Number(
        scroller.querySelector<HTMLElement>("[data-eidos-file-physical-size]")
          ?.dataset.eidosFilePhysicalSize
      )
      scroller.scrollTop = Math.max(0, physicalSize - 640)
      scroller.dispatchEvent(new Event("scroll"))
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const targetCall = loadPage.mock.calls.find(([offset]) => offset > 0)
    const targetOffset = targetCall?.[0]
    expect(targetOffset).toBeTypeOf("number")
    expect(resolveTargetPage).toBeTypeOf("function")
    const placeholder = container.querySelector<HTMLElement>(
      "[data-eidos-file-gallery-placeholder]"
    )
    const wrapper = placeholder?.closest<HTMLElement>("[data-index]")
    const virtualIndex = wrapper?.dataset.index
    expect(wrapper).not.toBeNull()
    expect(virtualIndex).toBeTruthy()

    await act(async () => {
      resolveTargetPage?.({
        tableId: "tasks",
        offset: targetOffset ?? 0,
        limit: 100,
        total: 100_000,
        rows: Array.from({ length: 100 }, (_, index) => ({
          _id: `row_${(targetOffset ?? 0) + index}`,
          title: `Task ${(targetOffset ?? 0) + index}`,
          status: "todo",
        })),
      })
      await Promise.resolve()
    })

    expect(container.querySelector(`[data-index="${virtualIndex}"]`)).toBe(
      wrapper
    )
  })

  it("prefetches the next page before visible cards reach the loaded edge", async () => {
    let resolveNextPage: ((page: EidosFileRowPage) => void) | undefined
    const loadPage = vi.fn((offset: number, limit: number) => {
      if (offset === 100) {
        return new Promise<EidosFileRowPage>((resolve) => {
          resolveNextPage = resolve
        })
      }
      return Promise.resolve({
        tableId: "tasks",
        offset,
        limit,
        total: 1_000,
        nextCursor: `rowid:${offset + 100}`,
        rows: Array.from({ length: 100 }, (_, index) => ({
          _id: `row_${offset + index}`,
          title: `Task ${offset + index}`,
          status: "todo",
        })),
      })
    })

    await act(async () => {
      root.render(
        <EidosFileGalleryView table={table} view={view} loadPage={loadPage} />
      )
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    loadPage.mockClear()

    const scroller = container.querySelector<HTMLElement>(
      "[data-eidos-file-gallery-scroll]"
    )
    for (
      let scrollTop = 500;
      scrollTop <= 20_000 && loadPage.mock.calls.length === 0;
      scrollTop += 500
    ) {
      await act(async () => {
        if (!scroller) return
        scroller.scrollTop = scrollTop
        scroller.dispatchEvent(new Event("scroll"))
        await Promise.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }

    expect(loadPage).toHaveBeenCalledWith(100, 100, 1_000, "rowid:100")
    expect(
      container.querySelectorAll("[data-eidos-file-gallery-placeholder]")
    ).toHaveLength(0)
    expect(
      container
        .querySelector("[data-eidos-file-gallery-progress]")
        ?.classList.contains("h-0")
    ).toBe(true)
    expect(
      container
        .querySelector("[data-eidos-file-gallery-scroll]")
        ?.getAttribute("data-eidos-file-window-start")
    ).toBe("0")

    await act(async () => {
      resolveNextPage?.({
        tableId: "tasks",
        offset: 100,
        limit: 100,
        total: 1_000,
        nextCursor: "rowid:200",
        rows: Array.from({ length: 100 }, (_, index) => ({
          _id: `row_${100 + index}`,
          title: `Task ${100 + index}`,
          status: "todo",
        })),
      })
      await Promise.resolve()
    })

    expect(
      container.querySelector("[data-eidos-file-gallery-progress]")
    ).toBeNull()
  })

  it("stops automatic retries after the first page fails and recovers in place", async () => {
    const onError = vi.fn()
    const loadPage = vi
      .fn<
        (
          offset: number,
          limit: number,
          totalHint?: number
        ) => Promise<EidosFileRowPage>
      >()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        tableId: "tasks",
        offset: 0,
        limit: 100,
        total: 1,
        rows: [{ _id: "row_1", title: "Recovered", status: "todo" }],
      })

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={table}
          view={view}
          loadPage={loadPage}
          onError={onError}
        />
      )
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(loadPage).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
    expect(container.textContent).toContain("Could not load gallery records")
    expect(container.textContent).toContain("offline")
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not load gallery records"
    )

    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Retry")
        ?.click()
      await Promise.resolve()
    })

    expect(loadPage).toHaveBeenCalledTimes(2)
    expect(loadPage).toHaveBeenLastCalledWith(0, 100)
    expect(container.textContent).toContain("Recovered")
  })

  it("does not retry a failed infinite page until the user requests it", async () => {
    const onError = vi.fn()
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      _id: `row_${index}`,
      title: `Task ${index}`,
      status: "todo",
    }))
    const loadPage = vi
      .fn<(offset: number, limit: number) => Promise<EidosFileRowPage>>()
      .mockResolvedValueOnce({
        tableId: "tasks",
        offset: 0,
        limit: 100,
        total: 101,
        rows: firstPage,
      })
      .mockRejectedValueOnce(new Error("page failed"))
      .mockResolvedValueOnce({
        tableId: "tasks",
        offset: 100,
        limit: 100,
        total: 101,
        rows: [{ _id: "row_100", title: "Last task", status: "todo" }],
      })

    await act(async () => {
      root.render(
        <EidosFileGalleryView
          table={table}
          view={view}
          loadPage={loadPage}
          onError={onError}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      const scroller = container.querySelector<HTMLElement>(
        "[data-eidos-file-gallery-scroll]"
      )
      if (!scroller) return
      scroller.scrollTop = 100_000
      scroller.dispatchEvent(new Event("scroll"))
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(loadPage).toHaveBeenCalledTimes(2)
    expect(onError).not.toHaveBeenCalled()
    expect(container.textContent).toContain("Could not load more records")
    expect(container.textContent).toContain("page failed")
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not load more records"
    )

    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Retry")
        ?.click()
      await Promise.resolve()
    })

    expect(loadPage).toHaveBeenCalledTimes(3)
    expect(loadPage).toHaveBeenLastCalledWith(100, 100, 101)
  })

  it("does not rebuild mounted virtual rows while retrying an infinite page", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      _id: `row_${index}`,
      title: `Task ${index}`,
      status: "todo",
    }))
    let resolveRetry: ((page: EidosFileRowPage) => void) | undefined
    const retryPage = new Promise<EidosFileRowPage>((resolve) => {
      resolveRetry = resolve
    })
    const loadPage = vi
      .fn<(offset: number, limit: number) => Promise<EidosFileRowPage>>()
      .mockResolvedValueOnce({
        tableId: "tasks",
        offset: 0,
        limit: 100,
        total: 101,
        rows: firstPage,
      })
      .mockRejectedValueOnce(new Error("page failed"))
      .mockImplementationOnce(() => retryPage)

    await act(async () => {
      root.render(
        <EidosFileGalleryView table={table} view={view} loadPage={loadPage} />
      )
      await Promise.resolve()
    })

    await act(async () => {
      const scroller = container.querySelector<HTMLElement>(
        "[data-eidos-file-gallery-scroll]"
      )
      if (!scroller) return
      scroller.scrollTop = 100_000
      scroller.dispatchEvent(new Event("scroll"))
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(container.textContent).toContain("Could not load more records")
    const columnCount = Number(
      container
        .querySelector("[data-eidos-file-gallery-scroll]")
        ?.getAttribute("data-eidos-file-column-count")
    )
    const arrayFrom = vi.spyOn(Array, "from")

    await act(async () => {
      ;[...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Retry")
        ?.click()
      await Promise.resolve()
    })

    const mountedRowBuilds = arrayFrom.mock.calls.filter(([source]) => {
      if (!source || Array.isArray(source) || typeof source !== "object") {
        return false
      }
      return (source as { length?: number }).length === columnCount
    })
    expect(loadPage).toHaveBeenCalledTimes(3)
    expect(container.textContent).toContain("Loading more records")
    expect(mountedRowBuilds).toHaveLength(0)
    arrayFrom.mockRestore()

    await act(async () => {
      resolveRetry?.({
        tableId: "tasks",
        offset: 100,
        limit: 100,
        total: 101,
        rows: [{ _id: "row_100", title: "Last task", status: "todo" }],
      })
      await Promise.resolve()
    })
  })
})
