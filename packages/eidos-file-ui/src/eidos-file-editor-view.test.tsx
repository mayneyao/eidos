import React, { act } from "react"
import { mobileListRenderers } from "./mobile-record-list"
import { ViewRowSelection } from "./view-row-selection"
import { createRoot, type Root } from "react-dom/client"
import type {
  EidosFileColumnStatConfig,
  EidosFileRow,
  EidosFileSnapshot,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import { vi } from "vitest"

import type { EidosFileGridProps } from "./eidos-file-grid"

const gridMock = vi.hoisted(() => ({
  props: undefined as EidosFileGridProps | undefined,
}))

vi.mock("./eidos-file-grid", () => ({
  EidosFileGrid: (props: EidosFileGridProps) => {
    gridMock.props = props
    return null
  },
}))

import {
  EidosFileEditorView,
  builtInEidosFileViewRenderers,
  type EidosFileViewRendererProps,
} from "./eidos-file-editor-view"
import { EidosFileQueryToolbar } from "./eidos-file-query-toolbar"
import { EidosFileSearchNavigationProvider } from "./eidos-file-search-navigation"
import {
  eidosFileViewGroupFilter,
  eidosFileViewRowQuery,
  mobileRecordNavigationQuery,
} from "./eidos-file-view-query"
import { EidosFileUIProvider } from "./context"
import type { EidosFileEditorDataSource } from "./data-source"
import { createEidosFilePluginRegistry, defineEidosFilePlugin } from "./plugin"
import { eidosFileGalleryPlugin } from "./plugins/gallery"
import { eidosFileKanbanPlugin } from "./plugins/kanban"
import { eidosFileCalendarPlugin } from "./plugins/calendar"
import { eidosFileFormPlugin } from "./plugins/form"
import { useEidosFileUndo } from "./eidos-file-undo-scope"
import { eidosFileMutationHistory } from "./eidos-file-mutation-history"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const now = "2026-07-17T00:00:00.000Z"
const view: EidosFileViewInfo = {
  id: "timeline",
  name: "Timeline",
  type: "timeline",
  tableId: "tasks",
  query: "",
  properties: { dateField: "due" },
  filter: {
    type: "group",
    conjunction: "and",
    children: [
      { type: "rule", field: "done", operator: "equals", value: false },
    ],
  },
  sorts: [{ field: "due", direction: "asc" }],
  orderMap: null,
  hiddenFields: [],
  position: 0,
  createdAt: now,
  updatedAt: now,
}
const table: EidosFileTableSnapshot = {
  table: {
    id: "tasks",
    name: "Tasks",
    rawTableName: "tb_tasks",
    position: 0,
    icon: null,
    description: null,
    createdAt: now,
    updatedAt: now,
  },
  fields: [],
  views: [view],
  rowCount: 0,
}
const snapshot: EidosFileSnapshot = {
  path: "tasks.eidos",
  metadata: {
    format: "eidos-file",
    fileId: "0198c72d-82b5-7968-b163-98be4b7477df",
    formatVersion: "1.0",
    schemaVersion: 1,
    revision: 0,
    createdAt: now,
    updatedAt: now,
  },
  tables: [table],
}
const source: EidosFileEditorDataSource = {
  getSnapshot: vi.fn(async () => snapshot),
  getPage: vi.fn(async (_tableId, offset, limit) => ({
    tableId: "tasks",
    offset,
    limit,
    total: 0,
    rows: [],
  })),
  calculateColumnStats: vi.fn(async () => []),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
  deleteRowRanges: vi.fn(),
  deleteRows: vi.fn(),
  updateField: vi.fn(),
  addField: vi.fn(),
  deleteField: vi.fn(),
  createTable: vi.fn(),
  updateTable: vi.fn(),
  deleteTable: vi.fn(),
  createView: vi.fn(),
  duplicateView: vi.fn(),
  deleteView: vi.fn(),
  reorderViews: vi.fn(),
  updateView: vi.fn(),
}

describe("EidosFileEditorView registry", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    gridMock.props = undefined
    vi.mocked(source.calculateColumnStats).mockClear()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("keeps mobile rows mounted and inert until the latest sort resolves", async () => {
    const page = {
      tableId: "tasks",
      offset: 0,
      limit: 150,
      total: 1,
      rows: [{ _id: "one" }],
    }
    let resolveSort!: (value: typeof page) => void
    const getPage = vi
      .fn()
      .mockResolvedValueOnce(page)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSort = resolve
          })
      )
    const data = { ...source, getPage }
    const render = (direction: "asc" | "desc") =>
      act(async () =>
        root.render(
          <EidosFileEditorView
            source={data}
            table={table}
            view={{
              ...view,
              type: "grid",
              sorts: [{ field: "due", direction }],
            }}
            renderers={mobileListRenderers}
          />
        )
      )
    await render("asc")
    const list = container.querySelector<HTMLElement>(".mobile-record-list")!
    const rows = list.querySelector("[role=list]")
    expect(rows).not.toBeNull()
    await render("desc")
    expect(container.querySelector("[role=list]")).toBe(rows)
    expect(list.inert).toBe(true)
    expect(list.getAttribute("aria-busy")).toBe("true")
    expect(container.querySelector(".mobile-list-loading")).toBeNull()
    await act(async () => resolveSort({ ...page, total: 0, rows: [] }))
    expect(list.inert).toBe(false)
    expect(list.querySelector(".mobile-list-empty")).not.toBeNull()
  })

  it("locates unique requested IDs in view order and skips filtered records", async () => {
    const getRowIndex = vi.fn(async (_table: string, id: string) =>
      id === "a" ? 8 : id === "b" ? 1 : null
    )
    function Rows() {
      const rows = React.useContext(ViewRowSelection)
      return <span>{rows?.map((row) => row.id).join(",")}</span>
    }
    const data = { ...source, getRowIndex }
    const ids = ["a", "hidden", "b", "a"]
    const render = (search: string, rowIds = ids) =>
      act(async () => {
        root.render(
          <EidosFileEditorView
            source={data}
            table={table}
            view={{ ...view, type: "grid" }}
            search={search}
            selection={{ rowIds }}
            renderers={{ grid: Rows }}
          />
        )
      })
    await render("")
    expect(getRowIndex).toHaveBeenCalledTimes(3)
    expect(getRowIndex).toHaveBeenCalledWith(
      table.table.id,
      "a",
      expect.objectContaining({ filter: view.filter })
    )
    expect(container.textContent).toBe("b,a")
    await render("different search")
    expect(container.textContent).toBe("")
    expect(getRowIndex).toHaveBeenCalledTimes(3)
    await render("different search", [...ids])
    expect(container.textContent).toBe("b,a")
  })

  it("focuses the scroll viewport on entry and leaves keyboard focus on controls during reload", async () => {
    function Cards() {
      return (
        <div data-eidos-file-view-focus tabIndex={-1}>
          <button tabIndex={0}>Open record</button>
        </div>
      )
    }
    const render = (reloadToken: number) =>
      act(async () => {
        root.render(
          <EidosFileEditorView
            source={source}
            table={table}
            view={{ ...view, type: "gallery" }}
            renderers={{ gallery: Cards }}
            reloadToken={reloadToken}
          />
        )
      })
    await render(0)
    expect(document.activeElement).toBe(
      container.querySelector("[data-eidos-file-view-focus]")
    )
    const button = container.querySelector("button")!
    button.focus()
    await render(1)
    expect(document.activeElement).toBe(button)
  })

  it("shares one history across renderer unmounts, consumes each key once, and isolates files and readonly views", async () => {
    let rows: EidosFileRow[] = [
      { _id: "a", title: "A" },
      { _id: "b", title: "B" },
    ]
    let sequence = 0
    const receipts = new Map<string, EidosFileRow[]>()
    const fresh: EidosFileEditorDataSource = {
      ...source,
      getRow: async (_table, id) => rows.find((row) => row._id === id) ?? null,
      updateRow: async (_table, id, fields) => {
        rows = rows.map((row) =>
          row._id === id ? ({ ...row, ...fields } as EidosFileRow) : row
        )
        return {
          tableId: "tasks",
          row: rows.find((row) => row._id === id)!,
          rowCount: rows.length,
        }
      },
      deleteRows: async (_table, ids) => {
        const undoToken = String(++sequence)
        receipts.set(undoToken, rows)
        rows = rows.filter((row) => !ids.includes(String(row._id)))
        return {
          tableId: "tasks",
          deletedCount: ids.length,
          rowCount: rows.length,
          undoToken,
        }
      },
      revertRowMutation: vi.fn(async (_table, token) => {
        const before = rows
        rows = receipts.get(token)!
        const undoToken = String(++sequence)
        receipts.set(undoToken, before)
        return { tableId: "tasks", rowCount: rows.length, undoToken }
      }),
    }
    const identities: unknown[] = []
    const scopes: NonNullable<ReturnType<typeof useEidosFileUndo>>[] = []
    function Controls(props: EidosFileViewRendererProps) {
      const scope = useEidosFileUndo()
      identities.push(scope?.history)
      if (scope) scopes.push(scope)
      return (
        <div tabIndex={0} data-view={props.view?.type}>
          <button onClick={() => void props.onDeleteRow?.({ _id: "a" })}>
            Delete A
          </button>
          <button
            onClick={() =>
              void props.source.updateRow("tasks", "b", { title: "Edited B" })
            }
          >
            Edit B
          </button>
          <input aria-label="View search" />
          <textarea aria-label="Content" />
          <div contentEditable suppressContentEditableWarning tabIndex={0}>
            Draft
          </div>
          <span>{rows.map((row) => row.title).join(",")}</span>
        </div>
      )
    }
    const Gallery = (props: EidosFileViewRendererProps) => (
      <Controls {...props} />
    )
    const Grid = (props: EidosFileViewRendererProps) => <Controls {...props} />
    const Other = (props: EidosFileViewRendererProps) => <Controls {...props} />
    const render = async (type: string, current = fresh, disabled = false) =>
      act(async () =>
        root.render(
          <EidosFileEditorView
            source={current}
            table={table}
            view={{ ...view, id: type, type }}
            disabled={disabled}
            onDeleteRow={async (row) => {
              await current.deleteRows("tasks", [String(row._id)])
            }}
            onDeleteRowIds={(ids) => current.deleteRows("tasks", [...ids])}
            renderers={{
              gallery: Gallery,
              grid: Grid,
              kanban: Other,
              calendar: Other,
              feed: Other,
            }}
          />
        )
      )
    const key = async (redo = false) => {
      const scope = container.querySelector<HTMLElement>(
        "[data-eidos-file-undo-scope]"
      )!
      scope.focus()
      const event = new KeyboardEvent("keydown", {
        key: redo ? "Z" : "z",
        metaKey: true,
        shiftKey: redo,
        bubbles: true,
        cancelable: true,
      })
      await act(async () => {
        scope.dispatchEvent(event)
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      return event
    }
    await render("gallery")
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button")!.click()
      await Promise.resolve()
    })
    expect(rows.map((row) => row._id)).toEqual(["b"])
    await render("grid")
    expect((await key()).defaultPrevented).toBe(true)
    expect(rows.map((row) => row._id)).toEqual(["a", "b"])
    expect(fresh.revertRowMutation).toHaveBeenCalledTimes(1)
    await render("kanban")
    await key(true)
    expect(rows.map((row) => row._id)).toEqual(["b"])
    for (const type of ["calendar", "feed", "gallery"]) {
      await render(type)
      expect(identities.at(-1)).toBe(eidosFileMutationHistory(fresh))
    }
    await act(async () => {
      ;[...container.querySelectorAll<HTMLButtonElement>("button")]
        .find((button) => button.textContent === "Edit B")!
        .click()
      await Promise.resolve()
    })
    await render("grid")
    await key()
    expect(rows.find((row) => row._id === "b")?.title).toBe("B")
    expect(fresh.revertRowMutation).toHaveBeenCalledTimes(2)
    await render("gallery", fresh, true)
    expect((await key()).defaultPrevented).toBe(false)
    expect(fresh.revertRowMutation).toHaveBeenCalledTimes(2)
    await render("gallery", { ...fresh })
    expect((await key()).defaultPrevented).toBe(false)
    expect(fresh.revertRowMutation).toHaveBeenCalledTimes(2)
    ;(document.activeElement as HTMLElement)?.blur()
    scopes[0]!.onCloseAutoFocus(new Event("close", { cancelable: true }))
    expect(document.activeElement).toBe(document.body)
  })

  it("keeps search, Content, settings inputs, IME and dialogs out of shared history shortcuts", async () => {
    let row: EidosFileRow = { _id: "a", title: "Before" }
    const update = vi.fn(
      async (_table: string, _id: string, fields: Record<string, unknown>) => {
        row = { ...row, ...fields } as EidosFileRow
        return { tableId: "tasks", row, rowCount: 1 }
      }
    )
    const fresh = { ...source, getRow: async () => row, updateRow: update }
    await eidosFileMutationHistory(fresh).source.updateRow("tasks", "a", {
      title: "After",
    })
    function Renderer() {
      return (
        <div tabIndex={0}>
          <input />
          <textarea />
          <select>
            <option>Settings</option>
          </select>
          <div contentEditable suppressContentEditableWarning tabIndex={0}>
            Content
          </div>
          <div role="dialog">
            <button>Dialog</button>
          </div>
          <div role="menu">
            <button>Menu</button>
          </div>
        </div>
      )
    }
    await act(async () =>
      root.render(
        <EidosFileEditorView
          source={fresh}
          table={table}
          view={view}
          renderers={{ timeline: Renderer }}
        />
      )
    )
    const send = async (target: HTMLElement, extra: KeyboardEventInit = {}) => {
      target.focus()
      const event = new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        ...extra,
      })
      await act(async () => {
        target.dispatchEvent(event)
        await Promise.resolve()
      })
      expect(event.defaultPrevented).toBe(false)
      expect(row.title).toBe("After")
    }
    for (const input of container.querySelectorAll<HTMLElement>(
      "input,textarea,select,[contenteditable],button"
    ))
      await send(input)
    const scope = container.querySelector<HTMLElement>(
      "[data-eidos-file-undo-scope]"
    )!
    await send(scope, { isComposing: true })
    await send(scope, { keyCode: 229 })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it("keeps Grid in core and exposes alternate layouts through plugins", () => {
    expect(Object.keys(builtInEidosFileViewRenderers)).toEqual(["grid"])
    const registry = createEidosFilePluginRegistry([
      eidosFileGalleryPlugin,
      eidosFileKanbanPlugin,
      eidosFileCalendarPlugin,
      eidosFileFormPlugin,
    ])
    expect(Object.keys(registry.viewRenderers)).toEqual([
      "gallery",
      "kanban",
      "calendar",
      "form",
    ])
  })

  it("rejects duplicate plugin and persisted view identifiers", () => {
    expect(() =>
      createEidosFilePluginRegistry([
        eidosFileGalleryPlugin,
        eidosFileGalleryPlugin,
      ])
    ).toThrow("Duplicate Eidos File plugin")
    expect(() =>
      createEidosFilePluginRegistry([
        eidosFileGalleryPlugin,
        defineEidosFilePlugin({
          id: "example.gallery",
          views: [
            {
              ...eidosFileGalleryPlugin.views[0],
              label: "Another gallery",
            },
          ],
        }),
      ])
    ).toThrow("Duplicate Eidos File view type: gallery")
    expect(() =>
      createEidosFilePluginRegistry([
        defineEidosFilePlugin({
          id: "example.import-a",
          actions: [
            { id: "example.import", slot: "workbar", render: () => null },
          ],
        }),
        defineEidosFilePlugin({
          id: "example.import-b",
          actions: [
            { id: "example.import", slot: "workbar", render: () => null },
          ],
        }),
      ])
    ).toThrow("Duplicate Eidos File action: example.import")
  })

  it("passes persisted metadata and the runtime query to a plugin renderer", () => {
    const received: EidosFileViewRendererProps[] = []
    function TimelineRenderer(props: EidosFileViewRendererProps) {
      received.push(props)
      return (
        <div data-custom-view>{String(props.view?.properties?.dateField)}</div>
      )
    }
    const timelinePlugin = defineEidosFilePlugin({
      id: "example.timeline",
      views: [
        {
          type: "timeline",
          label: "Timeline",
          description: "Records on a date axis",
          renderer: TimelineRenderer,
        },
      ],
    })

    act(() => {
      root.render(
        <EidosFileEditorView
          source={source}
          table={table}
          view={view}
          search=" release "
          showRowMarkers={false}
          plugins={[timelinePlugin]}
        />
      )
    })

    expect(container.querySelector("[data-custom-view]")?.textContent).toBe(
      "due"
    )
    expect(received[0]?.query).toEqual({
      search: "release",
      filter: view.filter,
      sorts: view.sorts,
    })
    expect(received[0]?.showRowMarkers).toBe(false)
  })

  it("coordinates toolbar navigation and active-view highlighting inside the shared UI package", () => {
    const gridView: EidosFileViewInfo = { ...view, type: "grid" }
    const onSearchChange = vi.fn()

    act(() => {
      root.render(
        <EidosFileUIProvider>
          <EidosFileSearchNavigationProvider
            search="roadmap"
            scopeKey="tasks:grid"
          >
            <EidosFileQueryToolbar
              fields={table.fields}
              filter={null}
              sorts={[]}
              search="roadmap"
              onSearchChange={onSearchChange}
              onFilterChange={vi.fn()}
              onSortsChange={vi.fn()}
            />
            <EidosFileEditorView
              source={source}
              table={table}
              view={gridView}
              search="roadmap"
            />
          </EidosFileSearchNavigationProvider>
        </EidosFileUIProvider>
      )
    })

    act(() => gridMock.props?.onRowCountChange?.(3))
    expect(document.body.textContent).toContain("1 of 3")
    expect(gridMock.props?.searchResultIndex).toBe(0)

    const input = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="Search rows"]'
    )
    act(() => {
      input?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(document.body.textContent).toContain("2 of 3")
    expect(gridMock.props?.searchResultIndex).toBe(1)

    act(() => {
      input?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          shiftKey: true,
          bubbles: true,
        })
      )
    })
    expect(document.body.textContent).toContain("1 of 3")
    expect(gridMock.props?.searchResultIndex).toBe(0)
  })

  it("routes Grid column stats through the public data source", async () => {
    const gridView: EidosFileViewInfo = {
      ...view,
      type: "grid",
      properties: {
        columnStats: { estimate: { type: "sum" } },
      },
    }
    const configs: EidosFileColumnStatConfig[] = [
      { fieldId: "estimate", type: "sum" },
    ]

    act(() => {
      root.render(
        <EidosFileEditorView
          source={source}
          table={table}
          view={gridView}
          search=" release "
        />
      )
    })
    await gridMock.props?.loadColumnStats?.(configs)

    expect(source.calculateColumnStats).toHaveBeenCalledWith("tasks", configs, {
      search: "release",
      filter: view.filter,
      sorts: view.sorts,
    })
  })

  it("routes host attachment imports through the built-in Grid renderer", () => {
    const onImportFiles = vi.fn(async () => [])
    const onImportDroppedFiles = vi.fn(async () => [])
    act(() => {
      root.render(
        <EidosFileEditorView
          source={source}
          table={table}
          view={{ ...view, type: "grid" }}
          onImportFiles={onImportFiles}
          onImportDroppedFiles={onImportDroppedFiles}
        />
      )
    })

    expect(gridMock.props?.onImportFiles).toBe(onImportFiles)
    expect(gridMock.props?.onImportDroppedFiles).toBe(onImportDroppedFiles)
  })

  it("does not execute a saved query from a newer client as an empty query", () => {
    act(() => {
      root.render(
        <EidosFileEditorView
          source={source}
          table={table}
          view={{ ...view, type: "grid", queryStatus: "unsupported" }}
        />
      )
    })

    expect(gridMock.props).toBeUndefined()
    expect(
      container.querySelector("[data-eidos-file-unsupported-query]")
    ).not.toBeNull()
    expect(container.textContent).toContain("newer Eidos version")
    expect(container.textContent).toContain("preserved")
  })
})

describe("Eidos File view query helpers", () => {
  it("pages gallery records with the same search, filter and order as the cards", () => {
    const gallery = { ...view, type: "gallery" }
    const ordered = { ...table, viewRowOrderVersion: 1 as const }
    expect(mobileRecordNavigationQuery(ordered, gallery, " open ")).toEqual({
      search: "open",
      filter: view.filter,
      sorts: view.sorts,
    })
    expect(
      mobileRecordNavigationQuery(ordered, { ...gallery, sorts: [] }, "")
    ).toEqual({ filter: view.filter, manualOrderViewId: view.id })
    expect(mobileRecordNavigationQuery(ordered, view, "")).toBeUndefined()
  })

  it("combines transient search with saved filter and sort metadata", () => {
    expect(eidosFileViewRowQuery(view, " release ")).toEqual({
      search: "release",
      filter: view.filter,
      sorts: view.sorts,
    })
  })

  it("adds Kanban grouping without mutating the saved filter", () => {
    const combined = eidosFileViewGroupFilter(view.filter, "status", null)
    expect(combined.children).toEqual([
      view.filter,
      { type: "rule", field: "status", operator: "is-empty" },
    ])
    expect(view.filter?.children).toHaveLength(1)
  })
})
