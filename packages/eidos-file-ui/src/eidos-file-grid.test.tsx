// @vitest-environment jsdom

import { act, useState } from "react"
import { ViewRowSelection } from "./view-row-selection"
import { createRoot, type Root } from "react-dom/client"
import {
  decodeEidosFileValues,
  encodeEidosFileAttachmentPaths,
  encodeEidosFileValues,
  type EidosFileFieldInfo,
  type EidosFileRow,
  type EidosFileRowPage,
  type EidosFileRowMutationResult,
  type EidosFileRowsMutationResult,
  type EidosFileSqlPrimitive,
  type EidosFileTableSnapshot,
  type FileEntry,
} from "@eidos.space/eidos-file"
import {
  CompactSelection,
  getDefaultTheme,
  GridCellKind,
  type DataEditorProps,
  type EditableGridCell,
  type GridSelection,
  type UriCell,
} from "@glideapps/glide-data-grid"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { AutomaticMaterializationFence } from "../../../apps/eidos-lite-desktop/src/renderer/automatic-materialization"
import { EidosFileUIProvider } from "./context"
import { EidosFileDataGrid } from "./eidos-file-data-grid"
import type { EidosFileEditorDataSource } from "./data-source"
import {
  EidosFileGrid,
  type EidosFileGridAppendResult,
  type EidosFileGridDeleteResult,
  type EidosFileGridRowEdit,
} from "./eidos-file-grid"
import { EidosFileEditorShell } from "./eidos-file-editor-shell"
import { EidosFileQueryToolbar } from "./eidos-file-query-toolbar"
import {
  EidosFileRelationCellRenderer,
  type EidosFileRelationCell,
} from "./eidos-file-relation-cell"

const ADA_ID = "0198c72d-82b5-7968-b163-98be4b7477df"
const GRACE_ID = "0198c72d-82b5-7969-8163-98be4b7477df"

const mocks = vi.hoisted(() => ({
  props: null as DataEditorProps | null,
  appendRow: vi.fn(),
  scrollTo: vi.fn(),
  updateCells: vi.fn(),
  focus: vi.fn(),
  getBounds: vi.fn((col: number, row: number) => ({
    x: col * 100,
    y: 32 + row * 32,
    width: 100,
    height: 32,
  })),
}))

vi.mock("@glideapps/glide-data-grid", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  const React = await import("react")
  return {
    ...actual,
    default: React.forwardRef((_props: DataEditorProps, ref) => {
      mocks.props = _props
      React.useImperativeHandle(ref, () => ({
        appendRow: mocks.appendRow,
        scrollTo: mocks.scrollTo,
        updateCells: mocks.updateCells,
        focus: mocks.focus,
        getBounds: mocks.getBounds,
      }))
      return <div data-testid="glide-grid" tabIndex={-1} />
    }),
  }
})

vi.mock("./cells/select-cell", () => ({
  default: {},
}))
vi.mock("./cells/multi-select-cell", () => ({
  default: {},
}))

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: vi.fn(),
})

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
      name: "Done",
      type: "checkbox",
      tableName: "tb_tasks",
      tableColumnName: "done",
      property: null,
      storageCodec: "scalar",
      valueKind: "source",
      isHidden: false,
      isDerived: false,
      sourceTableColumnName: null,
      dependsOn: null,
    },
  ],
  views: [
    {
      id: "view_tasks",
      name: "Grid",
      type: "grid",
      tableId: "tasks",
      query: "SELECT * FROM tb_tasks",
      properties: null,
      filter: null,
      sorts: [],
      orderMap: null,
      hiddenFields: [],
      position: 1,
      createdAt: "2026-07-12T00:00:00.000Z",
      updatedAt: "2026-07-12T00:00:00.000Z",
    },
  ],
  rowCount: 250,
}

function rowAt(index: number) {
  return {
    _id: `row_${index}`,
    title: index === 0 ? "Write RFC" : `Row ${index}`,
    done: 0,
  }
}

function createLoadPage(snapshot: EidosFileTableSnapshot = table) {
  return vi.fn(async (offset: number, limit: number) => ({
    tableId: snapshot.table.id,
    offset,
    limit,
    total: snapshot.rowCount,
    rows: Array.from(
      { length: Math.min(limit, Math.max(0, snapshot.rowCount - offset)) },
      (_, index) => rowAt(offset + index)
    ),
  }))
}

function createCellEdit(snapshot: EidosFileTableSnapshot = table) {
  return vi.fn(async (row, field, value) => ({
    tableId: snapshot.table.id,
    row: { ...row, [field.tableColumnName]: value },
    rowCount: snapshot.rowCount,
  }))
}

function deferredRecord<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

async function editInspectorTitle(container: HTMLElement, value: string) {
  const title = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Title"]'
  )!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(title, value)
    title.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(async () =>
    title.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
  )
}

describe("EidosFileGrid", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    mocks.props = null
    mocks.appendRow.mockReset()
    mocks.appendRow.mockImplementation(async () => {
      await mocks.props?.onRowAppended?.()
    })
    mocks.scrollTo.mockReset()
    mocks.updateCells.mockReset()
    mocks.focus.mockReset()
    mocks.getBounds.mockClear()
    container = document.createElement("div")
    document.body.append(container)
    root = createRoot(container)
    // Behave like Glide's focus: it moves focus to the grid canvas.
    mocks.focus.mockImplementation(() => {
      container
        .querySelector<HTMLElement>('[data-testid="glide-grid"]')
        ?.focus()
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    act(() => root.unmount())
    container.remove()
  })

  it("shares the record text control with Grid, preserving the first key, IME and row identity", async () => {
    const loadPage = createLoadPage()
    const onCellEdit = createCellEdit()
    const grid = (
      <EidosFileGrid
        table={table}
        loadPage={loadPage}
        onCellEdit={onCellEdit}
      />
    )
    await act(async () => root.render(grid))
    const cell = mocks.props!.getCellContent([0, 0])
    const provider = mocks.props!.provideEditor?.(cell)
    const Editor = typeof provider === "object" ? provider.editor : provider
    if (!Editor) throw new Error("Missing scalar editor")
    const finish = vi.fn()
    await act(async () =>
      root.render(
        <>
          {grid}
          <Editor
            value={cell}
            initialValue="K"
            isHighlighted={false}
            forceEditMode
            target={{ x: 60, y: 30, width: 180, height: 36 }}
            theme={getDefaultTheme()}
            onChange={vi.fn()}
            onFinishedEditing={finish}
          />
        </>
      )
    )
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-eidos-file-grid-editor-surface] textarea[aria-label="Title"]'
    )!
    expect(input.value).toBe("K")
    expect(document.activeElement).toBe(input)
    for (const opts of [
      { isComposing: true },
      { keyCode: 229 },
      { shiftKey: true },
    ]) {
      await act(async () =>
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...opts })
        )
      )
    }
    expect(finish).not.toHaveBeenCalled()
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
        })
      )
    )
    await act(async () => input.blur())
    expect(finish).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        data: "K",
        eidosFileRowId: "row_0",
        eidosFileRowIndex: 0,
      }),
      [-1, 0]
    )
  })

  function rangeSource() {
    const fields = [...table.fields]
    const page = createLoadPage()
    return {
      getPage: vi.fn((_table: string, offset: number, limit: number) =>
        page(offset, limit)
      ),
      calculateColumnStats: vi.fn(async () => []),
      updateRow: vi.fn(async (_table: string, id: string, values: object) => ({
        tableId: "tasks",
        row: { _id: id, ...values },
        rowCount: 250,
      })),
      insertRow: vi.fn(async () => ({
        tableId: "tasks",
        row: { _id: "added" },
        rowCount: 251,
      })),
      addField: vi.fn(async (_table: string, { name }: { name: string }) => {
        fields.push({
          ...table.fields[0]!,
          id: name,
          tableColumnName: name,
          name,
        })
        return { tables: [{ ...table, fields }] }
      }),
    }
  }
  async function pasteAt(column: number, row: number, data: string[][]) {
    await act(async () => {
      const paste = mocks.props?.onPaste
      expect(typeof paste).toBe("function")
      if (typeof paste === "function")
        expect(paste([column, row], data)).toBe(false)
    })
  }
  async function clickText(label: string) {
    const button = [...document.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === label
    )
    expect(button, label).toBeTruthy()
    await act(async () => button!.click())
  }
  it("confirms new text fields before altering the table and appends only overflow rows", async () => {
    const source = rangeSource()
    await act(async () =>
      root.render(
        <EidosFileDataGrid
          table={table}
          source={source as unknown as EidosFileEditorDataSource}
        />
      )
    )
    const data = [
      ["Existing", "true", "extra"],
      ["New", "false", "more"],
    ]
    await pasteAt(0, 249, [
      ["Existing", "true", "extra", "201"],
      ["New", "false", "more", "202"],
      ["Next", "true", "third", "203"],
      ["Last", "false", "fourth", "204"],
    ])
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain("Fields to create (2)")
    expect(
      Array.from(dialog!.querySelectorAll("td"), (cell) => cell.textContent)
    ).toEqual([
      "",
      "true",
      "extra",
      "201",
      "",
      "false",
      "more",
      "202",
      "",
      "true",
      "third",
      "203",
    ])
    await clickText("Cancel")
    expect(source.updateRow).not.toHaveBeenCalled()
    expect(source.insertRow).not.toHaveBeenCalled()
    expect(source.addField).not.toHaveBeenCalled()
    await pasteAt(0, 249, data)
    await clickText("Create and paste")
    expect(source.addField).toHaveBeenCalledTimes(1)
    expect(source.updateRow).toHaveBeenCalledWith(
      "tasks",
      "row_249",
      expect.objectContaining({
        [table.fields[0]!.id]: "Existing",
        "Field 1": "extra",
      }),
      {}
    )
    expect(source.insertRow).toHaveBeenCalledWith(
      "tasks",
      expect.objectContaining({
        [table.fields[0]!.id]: "New",
        "Field 1": "more",
      }),
      expect.anything(),
      {}
    )
  })
  it("appends pasted rows at the end without asking about fields", async () => {
    const source = rangeSource()
    await act(async () =>
      root.render(
        <EidosFileDataGrid
          table={table}
          source={source as unknown as EidosFileEditorDataSource}
        />
      )
    )
    await pasteAt(0, 250, [["A"], ["B"]])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(source.insertRow).toHaveBeenCalledTimes(2)
    expect(source.addField).not.toHaveBeenCalled()
    expect(source.updateRow).not.toHaveBeenCalled()
  })
  it("shows pasted rows before the first write settles and commits 250 records in three host calls", async () => {
    const pending = deferredRecord<EidosFileRowMutationResult>()
    const pasteRows = vi.fn(
      async (
        ..._args: Parameters<
          NonNullable<EidosFileEditorDataSource["pasteRows"]>
        >
      ) => pending.promise
    )
    const source = { ...rangeSource(), pasteRows }
    await act(async () =>
      root.render(
        <EidosFileDataGrid
          table={table}
          source={source as unknown as EidosFileEditorDataSource}
        />
      )
    )
    await pasteAt(
      0,
      250,
      Array.from({ length: 250 }, (_, index) => [`Record ${index}`])
    )
    expect(mocks.props?.rows).toBe(500)
    expect(mocks.props?.getCellContent([0, 499])).toMatchObject({
      data: "Record 249",
      readonly: true,
    })
    expect(pasteRows).toHaveBeenCalledTimes(1)
    await act(async () =>
      pending.resolve({ tableId: "tasks", rowCount: 500, row: { _id: "last" } })
    )
    expect(pasteRows.mock.calls.map((call) => call[1].length)).toEqual([
      100, 100, 50,
    ])
    expect(source.insertRow).not.toHaveBeenCalled()
  })
  it("leaves existing records untouched when a paste requires a forbidden field", async () => {
    const source = rangeSource()
    const restricted = {
      ...table,
      table: {
        ...table.table,
        settings: { capabilities: { alterSchema: false } },
      },
    }
    await act(async () =>
      root.render(
        <EidosFileDataGrid
          table={restricted}
          source={source as unknown as EidosFileEditorDataSource}
        />
      )
    )
    await pasteAt(0, 0, [["Title", "true", "excess"]])
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "does not allow"
    )
    expect(source.updateRow).not.toHaveBeenCalled()
    expect(source.addField).not.toHaveBeenCalled()
  })
  it("reports how much was saved when creation of a pasted row fails", async () => {
    const source = rangeSource()
    source.insertRow
      .mockResolvedValueOnce({
        tableId: "tasks",
        row: { _id: "added" },
        rowCount: 251,
      })
      .mockRejectedValueOnce(new Error("Write failed"))
    await act(async () =>
      root.render(
        <EidosFileDataGrid
          table={table}
          source={source as unknown as EidosFileEditorDataSource}
        />
      )
    )
    await pasteAt(0, 250, [["A"], ["B"], ["C"]])
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Pasted 1 of 3 rows. Write failed"
    )
    expect(source.insertRow).toHaveBeenCalledTimes(2)
  })
  it("edits one field across disjoint selected records including an uncached row", async () => {
    const source = {
      ...rangeSource(),
      updateRows: vi.fn(async () => ({ before: [], results: [] })),
    }
    await act(async () =>
      root.render(
        <EidosFileDataGrid
          table={table}
          source={source as unknown as EidosFileEditorDataSource}
        />
      )
    )
    act(() =>
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty().add(0).add(249),
      })
    )
    act(() =>
      mocks.props?.onCellContextMenu?.([-1, 0], {
        bounds: { x: 0, y: 32, width: 32, height: 36 },
        localEventX: 10,
        localEventY: 10,
        preventDefault: vi.fn(),
      } as never)
    )
    const trigger = document.querySelector<HTMLButtonElement>(
      'button[title="Edit selected records"]'
    )!
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
      )
    })
    const field = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menuitem"]')
    ).find((item) => item.textContent === "Title")
    expect(trigger.isConnected).toBe(true)
    await act(async () => field!.click())
    await editInspectorTitle(document.body, "Shared")
    expect(source.updateRows).toHaveBeenCalledExactlyOnceWith(table.table.id, [
      { rowId: "row_0", fields: { [table.fields[0]!.id]: "Shared" } },
      { rowId: "row_249", fields: { [table.fields[0]!.id]: "Shared" } },
    ])
    expect(source.updateRow).not.toHaveBeenCalled()
  })

  it.each(["metaKey", "ctrlKey"] as const)(
    "returns search to the active Grid for repeated %s+F and cell actions",
    async (modifier) => {
      const loadPage = createLoadPage()
      const onCellEdit = createCellEdit()
      const onNavigateSearch = vi.fn()
      const onEditorEscape = vi.fn()
      let switchScope = () => {}
      function Editor() {
        const [search, setSearch] = useState("")
        const [focusSearchToken, setFocusSearchToken] = useState(0)
        const [scopeKey, setScopeKey] = useState("tasks:grid")
        switchScope = () => setScopeKey("tasks:other")
        return (
          <EidosFileEditorShell
            searchNavigation={{ search, scopeKey }}
            onKeyDown={(event) => {
              if (event.key === "Escape") onEditorEscape()
              if (
                !event.defaultPrevented &&
                event[modifier] &&
                event.key === "f" &&
                event.currentTarget.contains(document.activeElement)
              ) {
                event.preventDefault()
                setFocusSearchToken((token) => token + 1)
              }
            }}
            queryToolbar={
              <EidosFileQueryToolbar
                fields={table.fields}
                search={search}
                focusSearchToken={focusSearchToken}
                filter={null}
                sorts={[]}
                searchResultCount={3}
                onNavigateSearch={onNavigateSearch}
                onSearchChange={setSearch}
                onFilterChange={() => {}}
                onSortsChange={() => {}}
              />
            }
          >
            <EidosFileGrid
              table={table}
              view={table.views[0]}
              historyScopeKey={search}
              loadPage={loadPage}
              onCellEdit={onCellEdit}
            />
          </EidosFileEditorShell>
        )
      }
      await act(async () => root.render(<Editor />))
      const grid = container.querySelector<HTMLElement>(
        '[data-testid="glide-grid"]'
      )!
      grid.focus()
      act(() => {
        mocks.props?.onGridSelectionChange?.({
          columns: CompactSelection.empty(),
          rows: CompactSelection.empty(),
          current: {
            cell: [1, 12],
            range: { x: 1, y: 12, width: 1, height: 1 },
            rangeStack: [],
          },
        })
      })
      function key(key: string, options: KeyboardEventInit = {}) {
        act(() => {
          document.activeElement?.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              bubbles: true,
              cancelable: true,
              ...options,
            })
          )
        })
      }
      for (let round = 0; round < 3; round += 1) {
        key("f", { [modifier]: true })
        const input = container.querySelector<HTMLInputElement>(
          'input[type="search"]'
        )!
        expect(input).not.toBeNull()
        expect(document.activeElement).toBe(input)
        act(() => {
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value"
          )?.set?.call(input, "Row")
          input.dispatchEvent(new Event("input", { bubbles: true }))
        })
        expect(input.value).toBe("Row")
        if (round === 0) {
          key("Escape", { isComposing: true })
          key("Enter", { isComposing: true })
          key("Escape", { keyCode: 229 })
          expect(document.activeElement).toBe(input)
          expect(input.isConnected).toBe(true)
          expect(input.value).toBe("Row")
          expect(onNavigateSearch).not.toHaveBeenCalled()
          onEditorEscape.mockClear()
        }
        key("Escape")
        expect(container.querySelector('input[type="search"]')).toBeNull()
        expect(document.activeElement).toBe(grid)
        expect(mocks.props?.gridSelection?.current?.cell).toEqual([1, 12])
        expect(onEditorEscape).not.toHaveBeenCalled()
      }
      key("f", { [modifier]: true })
      const closeButton = container.querySelector<HTMLButtonElement>(
        '[aria-label="Close search"]'
      )!
      closeButton.focus()
      act(() => closeButton.click())
      expect(document.activeElement).toBe(grid)
      // The restored selection supports the real Grid's keyboard cell menu.
      key("F10", { shiftKey: true })
      expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
      key("Escape")
      await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
      expect(document.activeElement).toBe(grid)

      const outside = document.createElement("input")
      document.body.append(outside)
      outside.focus()
      key("f", { [modifier]: true })
      expect(container.querySelector('input[type="search"]')).toBeNull()
      expect(document.activeElement).toBe(outside)

      // Even an editor inside the Grid owns focus before the close commit.
      grid.append(outside)
      grid.focus()
      key("f", { [modifier]: true })
      const staleSearchInput = container.querySelector<HTMLInputElement>(
        'input[type="search"]'
      )!
      outside.focus()
      act(() => {
        staleSearchInput.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
      })
      expect(document.activeElement).toBe(outside)
      outside.remove()

      // A handoff requested by the old view must not focus the new scope.
      grid.focus()
      key("f", { [modifier]: true })
      mocks.focus.mockClear()
      act(() => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
        switchScope()
      })
      expect(document.activeElement).toBe(document.body)
      expect(mocks.focus).not.toHaveBeenCalled()
    }
  )

  it.each([
    "text",
    "number",
    "integer",
    "checkbox",
    "date",
    "datetime",
    "rating",
    "select",
    "multi-select",
    "file",
    "relation",
    "inverse-relation",
  ] as const)(
    "routes mobile %s cells to their appropriate editor",
    async (type) => {
      const field = {
        ...table.fields[0]!,
        type: type === "inverse-relation" ? ("relation" as const) : type,
        writable: type !== "inverse-relation",
        property:
          type === "inverse-relation"
            ? { direction: "inverse" }
            : table.fields[0]!.property,
        valueKind:
          type === "relation" || type === "inverse-relation"
            ? ("relation" as const)
            : ("source" as const),
        storageCodec:
          type === "relation" || type === "inverse-relation"
            ? ("relation" as const)
            : table.fields[0]!.storageCodec,
      }
      const snapshot = { ...table, fields: [field], rowCount: 1 }
      await act(async () => {
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <EidosFileGrid
              table={snapshot}
              loadPage={async (offset, limit) => ({
                tableId: table.table.id,
                offset,
                limit,
                total: 1,
                rows: [{ _id: "row_0", title: null }],
              })}
              onCellEdit={createCellEdit(snapshot)}
              onAddRow={vi.fn()}
              onSearchRelation={async () => []}
            />
          </EidosFileUIProvider>
        )
        await Promise.resolve()
      })
      const preventDefault = vi.fn()
      expect(mocks.props?.trailingRowOptions?.hint).toBe("")
      // Without column statistics, the mobile FAB is the only insertion control.
      expect(mocks.props?.onRowAppended).toBeUndefined()
      expect(mocks.props?.rowHeight).toBe(53)
      expect(mocks.props?.headerHeight).toBe(44)
      expect(mocks.props?.columns[0]?.hasMenu).toBe(false)
      await act(async () => {
        mocks.props!.onCellClicked!([0, 0], {
          preventDefault,
        } as unknown as Parameters<
          NonNullable<DataEditorProps["onCellClicked"]>
        >[1])
      })
      const needsSheet = [
        "text",
        "number",
        "integer",
        "date",
        "datetime",
        "rating",
        "select",
        "multi-select",
        "file",
        "relation",
        "inverse-relation",
      ].includes(type)
      expect(preventDefault).toHaveBeenCalledTimes(needsSheet ? 1 : 0)
      expect(document.querySelector(".eidos-mobile-cell-sheet") !== null).toBe(
        needsSheet
      )
      if (type === "date" || type === "datetime") {
        expect(
          document.querySelector(
            '.eidos-mobile-cell-sheet .eidos-mobile-date-editor input[aria-label="Date"]'
          )
        ).not.toBeNull()
      }
      if (!needsSheet) {
        const cell = mocks.props!.getCellContent([0, 0])
        expect(cell.allowOverlay).toBe(type !== "checkbox")
      }
    }
  )

  it.each([
    ["date", "vertical"],
    ["datetime", "vertical"],
    ["select", "vertical"],
    ["checkbox", "vertical"],
    ["text", "vertical"],
    ["date", "horizontal"],
    ["date", "return-to-start"],
    ["date", "scroll"],
    ["date", "cancel"],
    ["date", "end-displacement"],
    ["date", "multi-touch"],
  ] as const)(
    "does not activate mobile %s cells after a %s gesture",
    async (type, gesture) => {
      const field = { ...table.fields[0]!, type, writable: true }
      const snapshot = { ...table, fields: [field], rowCount: 1 }
      await act(async () => {
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <EidosFileGrid
              table={snapshot}
              loadPage={async (offset, limit) => ({
                tableId: table.table.id,
                offset,
                limit,
                total: 1,
                rows: [{ _id: "row_0", title: null }],
              })}
              onCellEdit={createCellEdit(snapshot)}
            />
          </EidosFileUIProvider>
        )
      })
      const target = container.querySelector('[data-testid="glide-grid"]')!
      const touch = (name: string, x: number, y: number) => {
        const point = { identifier: 1, clientX: x, clientY: y }
        target.dispatchEvent(
          Object.assign(new Event(name, { bubbles: true }), {
            touches: name === "touchend" ? [] : [point],
            changedTouches: [point],
          })
        )
      }
      const preventDefault = vi.fn()
      // Glide listens on window; the drag decision must survive touchend capture.
      const clicked = () =>
        mocks.props!.onCellClicked!([0, 0], {
          isTouch: true,
          preventDefault,
        } as unknown as Parameters<
          NonNullable<DataEditorProps["onCellClicked"]>
        >[1])
      window.addEventListener("touchend", clicked)
      try {
        await act(async () => {
          touch("touchstart", 30, 30)
          if (gesture === "vertical") {
            touch("touchmove", 30, 42)
            touch("touchend", 30, 42)
          } else {
            if (gesture === "horizontal" || gesture === "return-to-start")
              touch("touchmove", 42, 30)
            if (gesture === "scroll") target.dispatchEvent(new Event("scroll"))
            if (gesture === "cancel") touch("touchcancel", 30, 30)
            if (gesture === "multi-touch")
              target.dispatchEvent(
                Object.assign(new Event("touchstart", { bubbles: true }), {
                  touches: [
                    { identifier: 1, clientX: 30, clientY: 30 },
                    { identifier: 2, clientX: 40, clientY: 30 },
                  ],
                })
              )
            touch("touchend", gesture === "end-displacement" ? 42 : 30, 30)
          }
        })
        expect(preventDefault).toHaveBeenCalledOnce()
        expect(document.querySelector(".eidos-mobile-cell-sheet")).toBeNull()
        preventDefault.mockClear()
        await act(async () => {
          touch("touchstart", 30, 30)
          touch("touchend", 32, 31)
        })
        const custom = [
          "text",
          "integer",
          "number",
          "date",
          "datetime",
          "select",
        ].includes(type)
        expect(
          document.querySelector(".eidos-mobile-cell-sheet") !== null
        ).toBe(custom)
        expect(preventDefault).toHaveBeenCalledTimes(custom ? 1 : 0)
      } finally {
        window.removeEventListener("touchend", clicked)
      }
    }
  )

  it("restores the last Grid cell after Escape when the host requests file-content focus", async () => {
    const renderGrid = (focusRequestToken: number) => (
      <EidosFileGrid
        table={table}
        focusRequestToken={focusRequestToken}
        loadPage={createLoadPage()}
        onAddRow={vi.fn()}
        onCellEdit={createCellEdit()}
      />
    )

    await act(async () => {
      root.render(renderGrid(0))
      await Promise.resolve()
    })
    mocks.focus.mockClear()

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [1, 0],
          range: { x: 1, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    act(() => {
      // Glide maps Escape to an empty controlled selection.
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: undefined,
      })
    })
    expect(mocks.props?.gridSelection?.current).toBeUndefined()

    await act(async () => {
      root.render(renderGrid(1))
      await Promise.resolve()
    })

    expect(mocks.focus).toHaveBeenCalledTimes(1)
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([1, 0])
    expect(document.activeElement).toBe(
      container.querySelector('[data-testid="glide-grid"]')
    )
  })

  it("adapts paged Eidos File rows to the production grid contract", async () => {
    const onCellEdit = createCellEdit()
    const loadPage = createLoadPage()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          showRowMarkers={false}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.rowMarkers).toBe("none")
    expect(mocks.props?.verticalBorder).toBe(true)
    expect(
      container.querySelector('[data-testid="glide-grid"]')?.parentElement
        ?.classList
    ).toContain("pl-2")

    expect(container.firstElementChild?.classList).toContain(
      "eidos-file-detail-layout"
    )
    expect(
      document.getElementById("portal")?.dataset.eidosFileUiGlidePortal
    ).toBe("true")
    expect(loadPage).toHaveBeenCalledWith(0, 100)
    expect(mocks.props?.rows).toBe(250)
    expect(mocks.props?.columns.map((column) => column.title)).toEqual([
      "Title",
      "Done",
    ])
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Write RFC",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({
      kind: GridCellKind.Boolean,
      data: false,
    })

    await act(async () => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Write implementation",
        displayData: "Write implementation",
      })
      await Promise.resolve()
    })
    expect(onCellEdit).toHaveBeenCalledWith(
      rowAt(0),
      table.fields[0],
      "Write implementation"
    )
  })

  it("keeps fixed row heights while enabling wrapped text", async () => {
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: table.table.id,
      offset,
      limit,
      total: table.rowCount,
      rows: Array.from({ length: limit }, (_, index) => ({
        ...rowAt(offset + index),
        ...(offset + index === 0
          ? {
              title:
                "8.Even though I already check the wordwrap, it's ineffective. ".repeat(
                  4
                ),
            }
          : {}),
      })),
    }))
    const wrappedView = {
      ...table.views[0]!,
      properties: { rowDensity: "standard", textWrapping: true },
    }

    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={wrappedView}
          loadPage={loadPage}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.rowHeight).toBe(36)
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Text,
      allowWrapping: true,
      displayData: expect.stringContaining("\n"),
    })
  })

  it("hides vertical column dividers when the Grid view disables them", async () => {
    const view = {
      ...table.views[0]!,
      properties: { showVerticalLines: false },
    }
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={view}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.verticalBorder).toBe(false)
  })

  it("opens a Formula cell editor without activating Glide's generic overlay", async () => {
    const formulaField: EidosFileFieldInfo = {
      ...table.fields[1],
      id: "0198c72d-82b5-7000-8000-000000000003",
      name: "Score",
      type: "formula",
      tableColumnName: "score",
      property: { formula: '"Done" + 1', displayType: "number" },
      valueKind: "derived",
      isDerived: true,
      dependsOn: [table.fields[1]!.id],
    }
    const formulaTable: EidosFileTableSnapshot = {
      ...table,
      fields: [table.fields[0]!, formulaField],
      rowCount: 1,
    }
    const onEditFormula = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={formulaTable}
          loadPage={createLoadPage(formulaTable)}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit(formulaTable)}
          onEditFormula={onEditFormula}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      mocks.props?.onCellActivated?.([1, 0])
    })

    expect(mocks.props?.getCellContent?.([1, 0])).toMatchObject({
      allowOverlay: false,
      readonly: true,
    })
    expect(onEditFormula).toHaveBeenCalledWith(formulaField, "row_0", {
      left: 100,
      top: 32,
      width: 100,
      height: 32,
    })
  })

  it("keeps Runtime-readonly inverse Relations inert", async () => {
    const inverseRelation: EidosFileFieldInfo = {
      ...table.fields[1],
      id: "0198c72d-82b5-7000-8000-000000000004",
      name: "Referenced by",
      type: "relation",
      tableColumnName: "referenced_by",
      property: {
        direction: "inverse",
        targetTableId: "notes",
        sourceFieldId: "note-task",
        multiple: true,
      },
      storageCodec: "relation",
      valueKind: "relation",
      writable: false,
    }
    const inverseTable: EidosFileTableSnapshot = {
      ...table,
      fields: [table.fields[0]!, inverseRelation],
      rowCount: 1,
    }
    const onCellEdit = createCellEdit(inverseTable)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={inverseTable}
          loadPage={createLoadPage(inverseTable)}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })

    const relationCell = mocks.props?.getCellContent?.([1, 0])
    expect(relationCell).toMatchObject({ readonly: true })
    if (relationCell?.kind !== GridCellKind.Custom) {
      throw new Error("Expected an inverse Relation cell")
    }
    await act(async () => {
      mocks.props?.onCellsEdited?.([
        {
          location: [1, 0],
          value: {
            ...relationCell,
            data: { ...relationCell.data, values: [] },
          } as EditableGridCell,
        },
      ])
      await Promise.resolve()
    })
    expect(onCellEdit).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    "clears a Checkbox selection according to its nullable=%s constraint",
    async (nullable) => {
      const nullableTable: EidosFileTableSnapshot = {
        ...table,
        fields: [
          table.fields[0]!,
          { ...table.fields[1]!, nullable, writable: true },
        ],
        rowCount: 1,
      }
      const onCellEdit = createCellEdit(nullableTable)
      const loadPage = async (offset: number, limit: number) => {
        const page = await createLoadPage(nullableTable)(offset, limit)
        return { ...page, rows: page.rows.map((row) => ({ ...row, done: 1 })) }
      }
      await act(async () => {
        root.render(
          <EidosFileGrid
            table={nullableTable}
            loadPage={loadPage}
            onAddRow={vi.fn()}
            onCellEdit={onCellEdit}
          />
        )
        await Promise.resolve()
      })

      let handled: boolean | GridSelection | undefined
      await act(async () => {
        handled = mocks.props?.onDelete?.({
          current: {
            cell: [1, 0],
            range: { x: 1, y: 0, width: 1, height: 1 },
            rangeStack: [],
          },
          columns: CompactSelection.empty(),
          rows: CompactSelection.empty(),
        })
        await Promise.resolve()
      })
      expect(handled).toBe(false)
      expect(onCellEdit).toHaveBeenCalledWith(
        { ...rowAt(0), done: 1 },
        nullableTable.fields[1],
        nullable ? null : 0
      )
    }
  )

  it("activates only the link text while leaving the rest of a URL cell editable", async () => {
    const openNewTab = vi.fn()
    const uri = "https://example.com/artwork?id=42#preview"
    const activateUrl = vi.fn(async () => undefined)
    const urlTable: EidosFileTableSnapshot = {
      ...table,
      fields: [
        {
          ...table.fields[0],
          name: "Artwork",
          type: "url",
          tableColumnName: "artwork",
        },
      ],
      rowCount: 1,
    }
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: urlTable.table.id,
      offset,
      limit,
      total: 1,
      rows: [{ _id: "row_0", artwork: uri }],
    }))

    await act(async () => {
      root.render(
        <EidosFileUIProvider
          activateUrl={activateUrl}
          urlActions={{ openNewTab, menu: () => [] }}
        >
          <EidosFileGrid
            table={urlTable}
            loadPage={loadPage}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit(urlTable)}
          />
        </EidosFileUIProvider>
      )
      await Promise.resolve()
    })

    const cell = mocks.props?.getCellContent([0, 0]) as UriCell
    expect(cell).toMatchObject({
      kind: GridCellKind.Uri,
      data: uri,
      hoverEffect: true,
    })
    expect(cell.onClickUri).toEqual(expect.any(Function))
    expect(mocks.props?.onCellClicked).toBeUndefined()

    const preventDefault = vi.fn()
    await act(async () => {
      cell.onClickUri?.({
        preventDefault,
      } as never)
      await Promise.resolve()
    })

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(activateUrl).toHaveBeenCalledWith(uri)
    cell.onClickUri?.({ preventDefault, metaKey: true } as never)
    cell.onClickUri?.({ preventDefault, ctrlKey: true } as never)
    expect(openNewTab).toHaveBeenCalledTimes(2)
    expect(openNewTab).toHaveBeenCalledWith(uri)
    expect(activateUrl).toHaveBeenCalledOnce()
  })

  it("leaves URL cell selection untouched when the Host cannot activate URLs", async () => {
    const uri = "https://example.com/artwork"
    const urlTable: EidosFileTableSnapshot = {
      ...table,
      fields: [
        {
          ...table.fields[0],
          name: "Artwork",
          type: "url",
          tableColumnName: "artwork",
        },
      ],
      rowCount: 1,
    }

    await act(async () => {
      root.render(
        <EidosFileGrid
          table={urlTable}
          loadPage={async (offset, limit) => ({
            tableId: urlTable.table.id,
            offset,
            limit,
            total: 1,
            rows: [{ _id: "row_0", artwork: uri }],
          })}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit(urlTable)}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.onCellClicked).toBeUndefined()
  })

  it("updates the mounted Canvas from its scoped semantic theme", async () => {
    const loadPage = createLoadPage()
    const renderTheme = async (
      themeName: "light" | "dark",
      primary: string,
      background: string
    ) => {
      await act(async () => {
        root.render(
          <EidosFileUIProvider themeName={themeName}>
            <div
              data-eidos-file-root=""
              data-theme={themeName}
              style={
                {
                  "--background": background,
                  "--foreground": "rgb(24, 30, 35)",
                  "--muted": "rgb(238, 242, 244)",
                  "--muted-foreground": "rgb(91, 101, 108)",
                  "--accent": "rgb(215, 240, 244)",
                  "--border": "rgb(210, 216, 220)",
                  "--primary": primary,
                  "--primary-foreground": "rgb(250, 253, 254)",
                } as never
              }
            >
              <EidosFileGrid
                table={table}
                loadPage={loadPage}
                onAddRow={vi.fn()}
                onCellEdit={createCellEdit()}
              />
            </div>
          </EidosFileUIProvider>
        )
        await Promise.resolve()
      })
    }

    await renderTheme("light", "rgb(12, 132, 150)", "rgb(255, 255, 255)")
    const mountedGrid = container.querySelector('[data-testid="glide-grid"]')
    const mountedPortal = document.getElementById("portal")
    await vi.waitFor(() => {
      expect(mocks.props?.theme?.accentColor).toBe("rgb(12, 132, 150)")
      expect(mocks.props?.theme?.bgCell).toBe("rgb(255, 255, 255)")
      expect(mocks.props?.theme?.accentLight).toBe("rgb(215, 240, 244)")
    })

    await renderTheme("dark", "rgb(94, 208, 220)", "rgb(28, 34, 38)")
    await vi.waitFor(() => {
      expect(mocks.props?.theme?.accentColor).toBe("rgb(94, 208, 220)")
      expect(mocks.props?.theme?.bgCell).toBe("rgb(28, 34, 38)")
    })
    expect(container.querySelector('[data-testid="glide-grid"]')).toBe(
      mountedGrid
    )
    expect(document.getElementById("portal")).toBe(mountedPortal)
    expect(mountedPortal?.dataset.theme).toBe("dark")
  })

  it("keeps rendered rows, focus, and selection while a .eidos file query revalidates", async () => {
    const initialLoad = createLoadPage()
    let resolveRefresh: ((page: EidosFileRowPage) => void) | undefined
    const refreshLoad = vi.fn(
      (_offset: number, _limit: number) =>
        new Promise<EidosFileRowPage>((resolve) => {
          resolveRefresh = resolve
        })
    )
    const renderGrid = (
      loadPage: (offset: number, limit: number) => Promise<EidosFileRowPage>
    ) => (
      <EidosFileGrid
        table={table}
        view={table.views[0]}
        loadPage={loadPage}
        onAddRow={vi.fn()}
        onCellEdit={createCellEdit()}
      />
    )
    await act(async () => {
      root.render(renderGrid(initialLoad))
      await Promise.resolve()
    })
    const grid = container.querySelector<HTMLElement>(
      '[data-testid="glide-grid"]'
    )
    grid?.focus()
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 0],
          range: { x: 0, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })

    await act(async () => {
      root.render(renderGrid(refreshLoad))
      await Promise.resolve()
    })

    expect(refreshLoad).toHaveBeenCalledWith(0, 100)
    expect(container.querySelector('[data-testid="glide-grid"]')).toBe(grid)
    expect(document.activeElement).toBe(grid)
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([0, 0])
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Write RFC",
    })

    await act(async () => {
      resolveRefresh?.({
        tableId: "tasks",
        offset: 0,
        limit: 100,
        total: 1,
        rows: [{ _id: "row_filtered", title: "Filtered result", done: 1 }],
      })
      await Promise.resolve()
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Filtered result",
    })
  })

  it("clears positional selection on query identity changes without remounting or moving focus", async () => {
    const loadPage = createLoadPage()
    const onCellEdit = createCellEdit()
    const onSelectedRowsChange = vi.fn()
    const renderGrid = (scope: string) => (
      <EidosFileGrid
        table={table}
        view={table.views[0]}
        historyScopeKey={scope}
        loadPage={loadPage}
        onCellEdit={onCellEdit}
        onSelectedRowsChange={onSelectedRowsChange}
      />
    )
    await act(async () => {
      root.render(renderGrid("all"))
      await Promise.resolve()
    })
    const grid = container.querySelector<HTMLElement>(
      '[data-testid="glide-grid"]'
    )!
    grid.focus()
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.fromSingleSelection(0),
        current: {
          cell: [0, 0],
          range: { x: 0, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    expect(onSelectedRowsChange).toHaveBeenLastCalledWith([
      { startIndex: 0, endIndex: 1 },
    ])
    await act(async () => {
      root.render(renderGrid("filtered"))
    })
    expect(mocks.props?.gridSelection?.rows.length).toBe(0)
    expect(mocks.props?.gridSelection?.current).toBeUndefined()
    expect(onSelectedRowsChange).toHaveBeenLastCalledWith([])
    expect(container.querySelector('[data-testid="glide-grid"]')).toBe(grid)
    expect(document.activeElement).toBe(grid)
  })

  it("persists a multi-cell paste as one row batch", async () => {
    const onCellEdit = createCellEdit()
    const onRowsEdit = vi.fn(async (edits: EidosFileGridRowEdit[]) => ({
      tableId: "tasks",
      rows: edits.map(({ row, changes }) => ({ ...row, ...changes })),
      rowCount: table.rowCount,
    }))
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
          onRowsEdit={onRowsEdit}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 0],
          value: {
            kind: GridCellKind.Text,
            allowOverlay: true,
            data: "Write implementation",
            displayData: "Write implementation",
          },
        },
        {
          location: [1, 0],
          value: {
            kind: GridCellKind.Boolean,
            allowOverlay: false,
            data: true,
          },
        },
      ])
      await Promise.resolve()
    })

    expect(onRowsEdit).toHaveBeenCalledOnce()
    expect(onRowsEdit).toHaveBeenCalledWith([
      {
        row: rowAt(0),
        changes: { title: "Write implementation", done: 1 },
      },
    ])
    expect(onCellEdit).not.toHaveBeenCalled()
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: true })
  })

  it("keeps a failed cell edit visible and retries it from the Grid", async () => {
    const error = new Error("Eidos File is read-only")
    const onCellEdit = createCellEdit()
    onCellEdit.mockRejectedValueOnce(error)
    const onError = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
          onError={onError}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Write implementation",
        displayData: "Write implementation",
      })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Eidos File is read-only"
    )
    expect(container.textContent).toContain(
      "Your change is preserved in the grid."
    )
    expect(mocks.props?.onCellEdited).toBeUndefined()
    expect(onError).not.toHaveBeenCalled()

    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Retry")
        ?.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onCellEdit).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
  })

  it("keeps a failed pasted range visible until it is discarded", async () => {
    const onRowsEdit = vi
      .fn<
        (edits: EidosFileGridRowEdit[]) => Promise<EidosFileRowsMutationResult>
      >()
      .mockRejectedValueOnce(new Error("Batch write failed"))
    const onError = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onRowsEdit={onRowsEdit}
          onError={onError}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 0],
          value: {
            kind: GridCellKind.Text,
            allowOverlay: true,
            data: "Write implementation",
            displayData: "Write implementation",
          },
        },
        {
          location: [1, 0],
          value: {
            kind: GridCellKind.Boolean,
            allowOverlay: false,
            data: true,
          },
        },
      ])
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: true })
    expect(container.textContent).toContain("2 changes are preserved")
    expect(onError).not.toHaveBeenCalled()

    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Discard changes")
        ?.click()
      await Promise.resolve()
    })

    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write RFC",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: false })
  })

  it("undoes a pasted range through one batch mutation", async () => {
    const onRowsEdit = vi.fn(async (edits: EidosFileGridRowEdit[]) => ({
      tableId: "tasks",
      rows: edits.map(({ row, changes }) => ({ ...row, ...changes })),
      rowCount: table.rowCount,
    }))
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onRowsEdit={onRowsEdit}
        />
      )
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: undefined,
      })
    })
    await act(async () => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 0],
          value: {
            kind: GridCellKind.Text,
            allowOverlay: true,
            data: "Write implementation",
            displayData: "Write implementation",
          },
        },
        {
          location: [1, 0],
          value: {
            kind: GridCellKind.Boolean,
            allowOverlay: false,
            data: true,
          },
        },
      ])
      await Promise.resolve()
    })
    onRowsEdit.mockClear()
    container.querySelector<HTMLElement>('[data-testid="glide-grid"]')?.focus()

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", metaKey: true })
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onRowsEdit).toHaveBeenCalledOnce()
    expect(onRowsEdit).toHaveBeenCalledWith([
      {
        row: {
          ...rowAt(0),
          title: "Write implementation",
          done: 1,
        },
        changes: { title: "Write RFC", done: 0 },
      },
    ])
    expect(mocks.updateCells).toHaveBeenCalledOnce()
  })

  it("does not let an older save result overwrite a newer optimistic cell", async () => {
    let resolveTitle: ((result: EidosFileRowMutationResult) => void) | undefined
    let resolveDone: ((result: EidosFileRowMutationResult) => void) | undefined
    const onCellEdit = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTitle = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveDone = resolve
          })
      )
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Write implementation",
        displayData: "Write implementation",
      })
      mocks.props?.onCellEdited?.([1, 0], {
        kind: GridCellKind.Boolean,
        allowOverlay: false,
        data: true,
      })
    })

    await act(async () => {
      resolveTitle?.({
        tableId: "tasks",
        row: { ...rowAt(0), title: "Write implementation" },
        rowCount: table.rowCount,
      })
      await Promise.resolve()
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: true })

    await act(async () => {
      resolveDone?.({
        tableId: "tasks",
        row: { ...rowAt(0), title: "Write implementation", done: true },
        rowCount: table.rowCount,
      })
      await Promise.resolve()
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: true })
  })

  it("protects optimistic cells and keeps saves flowing across a refresh", async () => {
    let resolveTitle: ((result: EidosFileRowMutationResult) => void) | undefined
    const onCellEdit = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTitle = resolve
          })
      )
      .mockImplementation(async (row, field, value) => ({
        tableId: "tasks",
        row: { ...row, [field.tableColumnName]: value },
        rowCount: table.rowCount,
      }))
    const renderGrid = (
      loadPage: (offset: number, limit: number) => Promise<EidosFileRowPage>
    ) => (
      <EidosFileGrid
        table={table}
        view={table.views[0]}
        loadPage={loadPage}
        onAddRow={vi.fn()}
        onCellEdit={onCellEdit}
      />
    )
    await act(async () => {
      root.render(renderGrid(createLoadPage()))
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Write implementation",
        displayData: "Write implementation",
      })
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })

    // A snapshot refresh lands while the first save is still in flight. Its
    // refetch reads stale rows and must not clobber the optimistic cell, or
    // an open editor would reset mid-typing.
    await act(async () => {
      root.render(renderGrid(createLoadPage()))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })

    act(() => {
      mocks.props?.onCellEdited?.([1, 0], {
        kind: GridCellKind.Boolean,
        allowOverlay: false,
        data: true,
      })
    })

    // Completing the first save must drain the queued edit even though the
    // refresh advanced the grid generation; previously the queue stalled and
    // the second write was silently discarded.
    await act(async () => {
      resolveTitle?.({
        tableId: "tasks",
        row: { ...rowAt(0), title: "Write implementation" },
        rowCount: table.rowCount,
      })
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(onCellEdit).toHaveBeenCalledTimes(2)
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: true })
  })

  it("keeps customRenderers referentially stable across refreshes", async () => {
    const renderGrid = (
      loadPage: (offset: number, limit: number) => Promise<EidosFileRowPage>
    ) => (
      <EidosFileGrid
        table={table}
        view={table.views[0]}
        loadPage={loadPage}
        onAddRow={vi.fn()}
        onCellEdit={vi.fn()}
      />
    )
    await act(async () => {
      root.render(renderGrid(createLoadPage()))
      await Promise.resolve()
    })
    const firstRenderers = mocks.props?.customRenderers

    // A snapshot refresh re-renders the grid. Glide rebuilds its cell-renderer
    // lookup whenever customRenderers changes identity, which remounts an open
    // overlay editor and re-selects its text mid-typing.
    await act(async () => {
      root.render(renderGrid(createLoadPage()))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(firstRenderers).toBeDefined()
    expect(mocks.props?.customRenderers).toBe(firstRenderers)
  })

  it("pins an appended row under its editor until the draft session ends", async () => {
    const rowA = rowAt(0)
    const rowB = rowAt(1)
    const appendedRow = { _id: "row_appended", title: null, done: 0 }
    const onCellEdit = createCellEdit()
    const onAddRow = vi.fn(async () => ({
      tableId: "tasks",
      row: appendedRow,
      rowCount: 3,
    }))
    const renderGrid = (rows: EidosFileRow[], reloadToken: number) => (
      <EidosFileGrid
        table={{ ...table, rowCount: 2 }}
        view={table.views[0]}
        reloadToken={reloadToken}
        loadPage={vi.fn(async () => ({
          tableId: "tasks",
          offset: 0,
          limit: 100,
          total: rows.length,
          rows,
        }))}
        onAddRow={onAddRow}
        onCellEdit={onCellEdit}
      />
    )
    await act(async () => {
      root.render(renderGrid([rowA, rowB], 0))
      await Promise.resolve()
    })
    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    const appendedCell = mocks.props?.getCellContent([0, 2])
    expect(appendedCell).toMatchObject({ data: "" })

    // Glide focuses the appended row and opens its editor.
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 2],
          range: { x: 0, y: 2, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })

    // The updated-time sort puts the just-created row at the top, but the
    // draft stays pinned at its creation index while its editor is open:
    // the revalidation is deferred instead of moving the row mid-edit.
    await act(async () => {
      root.render(renderGrid([appendedRow, rowA, rowB], 1))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write RFC",
    })
    expect(mocks.props?.getCellContent([0, 2])).toMatchObject({
      data: "",
    })
    expect(mocks.props?.highlightRegions).toContainEqual({
      color: "rgba(43, 81, 128, 0.1)",
      range: { x: 0, y: 2, width: 2, height: 1 },
      style: "no-outline",
    })

    act(() => {
      mocks.props?.onItemHovered?.({
        kind: "cell",
        location: [0, 2],
        bounds: { x: 100, y: 200, width: 180, height: 36 },
      } as never)
    })
    expect(
      document.querySelector("[data-eidos-file-draft-move-tooltip]")
        ?.textContent
    ).toContain("may move or leave the view")

    // DataEditor always offers edits to onCellsEdited first. Exiting the
    // untouched empty editor must not clear the pinned draft row.
    act(() => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 2],
          value: appendedCell as EditableGridCell,
        },
      ])
    })
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(onCellEdit).not.toHaveBeenCalled()
    expect(mocks.props?.getCellContent([0, 2])).toMatchObject({
      data: "",
    })

    act(() => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 2],
          value: {
            ...(appendedCell as EditableGridCell),
            data: "New task",
            displayData: "New task",
          } as EditableGridCell,
        },
      ])
    })
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(onCellEdit).toHaveBeenCalledWith(
      appendedRow,
      table.fields[0],
      "New task"
    )
    expect(mocks.props?.getCellContent([0, 2])).toMatchObject({
      data: "New task",
    })

    // Moving the selection off the draft ends its session: the deferred
    // refresh applies and the row lands at its truthful sorted position.
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 0],
          range: { x: 0, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "",
    })
    expect(mocks.props?.getCellContent([0, 2])).toMatchObject({
      data: "Row 1",
    })
    expect(
      document.querySelector("[data-eidos-file-draft-move-tooltip]")
    ).toBeNull()
    expect(mocks.props?.highlightRegions).not.toContainEqual(
      expect.objectContaining({
        range: expect.objectContaining({ y: 2 }),
        style: "no-outline",
      })
    )
  })

  it("follows a sorted draft to its truthful row when keyboard editing ends", async () => {
    const rowA = rowAt(0)
    const rowB = rowAt(1)
    const appendedRow = { _id: "row_appended", title: "New task", done: 0 }
    const locateRow = vi.fn(async () => 0)
    const renderGrid = (rows: EidosFileRow[], reloadToken: number) => (
      <EidosFileGrid
        table={{ ...table, rowCount: 2 }}
        view={table.views[0]}
        reloadToken={reloadToken}
        loadPage={vi.fn(async () => ({
          tableId: "tasks",
          offset: 0,
          limit: 100,
          total: rows.length,
          rows,
        }))}
        locateRow={locateRow}
        onAddRow={vi.fn(async () => ({
          tableId: "tasks",
          row: appendedRow,
          rowCount: 3,
        }))}
        onCellEdit={createCellEdit()}
      />
    )

    await act(async () => {
      root.render(renderGrid([rowA, rowB], 0))
      await Promise.resolve()
    })
    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 2],
          range: { x: 0, y: 2, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      root.render(renderGrid([appendedRow, rowA, rowB], 1))
      await Promise.resolve()
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 1],
          range: { x: 0, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(locateRow).toHaveBeenCalledWith("row_appended")
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([0, 0])
    expect(mocks.scrollTo).toHaveBeenCalledWith(0, 0, "both", 0, 24, {
      vAlign: "center",
    })
    expect(mocks.focus).toHaveBeenCalled()
  })

  it("does not reclaim focus when a released draft remains at the same row", async () => {
    const appendedRow = { _id: "row_appended", title: "New task", done: 0 }
    let created = false
    const locateRow = vi.fn(async () => 2)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={{ ...table, rowCount: 2 }}
          view={table.views[0]}
          loadPage={vi.fn(async () => ({
            tableId: "tasks",
            offset: 0,
            limit: 100,
            total: created ? 3 : 2,
            rows: created
              ? [rowAt(0), rowAt(1), appendedRow]
              : [rowAt(0), rowAt(1)],
          }))}
          locateRow={locateRow}
          onAddRow={vi.fn(async () => {
            created = true
            return { tableId: "tasks", row: appendedRow, rowCount: 3 }
          })}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })
    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 2],
          range: { x: 0, y: 2, width: 1, height: 1 },
          rangeStack: [],
        },
      })
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 1],
          range: { x: 0, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(locateRow).toHaveBeenCalledWith("row_appended")
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([0, 1])
    expect(mocks.scrollTo).not.toHaveBeenCalled()
  })

  it("does not follow a sorted draft after the user deliberately clicks away", async () => {
    const rowA = rowAt(0)
    const rowB = rowAt(1)
    const appendedRow = { _id: "row_appended", title: "New task", done: 0 }
    const locateRow = vi.fn(async () => 0)
    const renderGrid = (rows: EidosFileRow[], reloadToken: number) => (
      <EidosFileGrid
        table={{ ...table, rowCount: 2 }}
        view={table.views[0]}
        reloadToken={reloadToken}
        loadPage={vi.fn(async () => ({
          tableId: "tasks",
          offset: 0,
          limit: 100,
          total: rows.length,
          rows,
        }))}
        locateRow={locateRow}
        onAddRow={vi.fn(async () => ({
          tableId: "tasks",
          row: appendedRow,
          rowCount: 3,
        }))}
        onCellEdit={createCellEdit()}
      />
    )

    await act(async () => {
      root.render(renderGrid([rowA, rowB], 0))
      await Promise.resolve()
    })
    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 2],
          range: { x: 0, y: 2, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      root.render(renderGrid([appendedRow, rowA, rowB], 1))
      await Promise.resolve()
      await Promise.resolve()
    })

    act(() => {
      container
        .querySelector('[data-testid="glide-grid"]')
        ?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }))
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 1],
          range: { x: 0, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await Promise.resolve()
    })

    expect(locateRow).not.toHaveBeenCalled()
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([0, 1])
  })

  it("keeps an appended row visible against a filter while its editor is open", async () => {
    const rowA = rowAt(0)
    const rowB = rowAt(1)
    const appendedRow = { _id: "row_appended", title: null, done: 0 }
    const onAddRow = vi.fn(async () => ({
      tableId: "tasks",
      row: appendedRow,
      rowCount: 3,
    }))
    const renderGrid = (
      rows: EidosFileRow[],
      total: number,
      reloadToken: number
    ) => (
      <EidosFileGrid
        table={{ ...table, rowCount: 2 }}
        view={table.views[0]}
        reloadToken={reloadToken}
        loadPage={vi.fn(async () => ({
          tableId: "tasks",
          offset: 0,
          limit: 100,
          total,
          rows,
        }))}
        onAddRow={onAddRow}
        onCellEdit={createCellEdit()}
      />
    )
    await act(async () => {
      root.render(renderGrid([rowA, rowB], 2, 0))
      await Promise.resolve()
    })
    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    expect(mocks.props?.rows).toBe(3)
    expect(mocks.props?.getCellContent([0, 2])).toMatchObject({ data: "" })

    // Glide focuses the appended row and opens its editor.
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 2],
          range: { x: 0, y: 2, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })

    // The active filter excludes the new row: the revalidation reports the
    // smaller total. The pinned draft must survive instead of vanishing
    // while its editor is open.
    await act(async () => {
      root.render(renderGrid([rowA, rowB], 2, 1))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.props?.rows).toBe(3)
    expect(mocks.props?.getCellContent([0, 2])).toMatchObject({ data: "" })

    // Ending the session releases the pin; the deferred refresh then applies
    // the filter truthfully and the non-matching row leaves the view.
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 0],
          range: { x: 0, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.props?.rows).toBe(2)
  })

  it("does not duplicate a pinned draft when an unloaded page sees its sorted identity", async () => {
    const appendedRow = { _id: "row_appended", title: null, done: 0 }
    let created = false
    const loadPage = vi.fn(async (offset: number, limit: number) => {
      if (offset === 0) {
        return {
          tableId: "tasks",
          offset,
          limit,
          total: created ? 251 : 250,
          rows: created
            ? [
                appendedRow,
                ...Array.from({ length: 99 }, (_, index) => rowAt(index)),
              ]
            : Array.from({ length: 100 }, (_, index) => rowAt(index)),
        }
      }
      if (offset === 200) {
        return {
          tableId: "tasks",
          offset,
          limit,
          total: 251,
          rows: [
            appendedRow,
            ...Array.from({ length: 50 }, (_, index) => rowAt(200 + index)),
          ],
        }
      }
      throw new Error(`Unexpected page offset: ${offset}`)
    })
    const onAddRow = vi.fn(async () => {
      created = true
      return { tableId: "tasks", row: appendedRow, rowCount: 251 }
    })
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={loadPage}
          onAddRow={onAddRow}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })
    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 250],
          range: { x: 0, y: 250, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })

    await act(async () => {
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y: 200, width: 2, height: 20 },
        0,
        0,
        {}
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(loadPage).toHaveBeenCalledWith(200, 100)
    expect(mocks.props?.getCellContent([0, 200])).toMatchObject({
      kind: GridCellKind.Loading,
    })
    expect(mocks.props?.getCellContent([0, 250])).toMatchObject({ data: "" })

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 0],
          range: { x: 0, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({ data: "" })
  })

  it("keeps fill edits on their target rows", async () => {
    const onCellEdit = createCellEdit()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={{ ...table, rowCount: 2 }}
          view={table.views[0]}
          loadPage={vi.fn(async () => ({
            tableId: "tasks",
            offset: 0,
            limit: 100,
            total: 2,
            rows: [rowAt(0), rowAt(1)],
          }))}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })
    const sourceCell = mocks.props?.getCellContent([0, 0])

    // Glide's fill handle copies the source cell object into another row. Its
    // identity metadata describes the value source, while the edit location
    // is the record that must be changed.
    act(() => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 1],
          value: sourceCell as EditableGridCell,
        },
      ])
    })
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(onCellEdit).toHaveBeenCalledWith(
      rowAt(1),
      table.fields[0],
      "Write RFC"
    )
    expect(mocks.props?.getCellContent([0, 1])).toMatchObject({
      data: "Write RFC",
    })
  })

  it("retargets undo history after rows are re-sorted", async () => {
    const rowA = rowAt(0)
    const rowB = rowAt(1)
    const onCellEdit = createCellEdit()
    const renderGrid = (rows: EidosFileRow[]) => (
      <EidosFileGrid
        table={{ ...table, rowCount: 2 }}
        view={table.views[0]}
        loadPage={vi.fn(async () => ({
          tableId: "tasks",
          offset: 0,
          limit: 100,
          total: 2,
          rows,
        }))}
        onAddRow={vi.fn()}
        onCellEdit={onCellEdit}
      />
    )
    await act(async () => {
      root.render(renderGrid([rowA, rowB]))
      await Promise.resolve()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 1],
          range: { x: 0, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    const editedCell = mocks.props?.getCellContent([0, 1])
    act(() => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 1],
          value: {
            ...(editedCell as EditableGridCell),
            data: "Edited row B",
            displayData: "Edited row B",
          } as EditableGridCell,
        },
      ])
    })
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    await act(async () => {
      root.render(renderGrid([{ ...rowB, title: "Edited row B" }, rowA]))
      await Promise.resolve()
      await Promise.resolve()
    })
    container.querySelector<HTMLElement>('[data-testid="glide-grid"]')?.focus()
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", metaKey: true })
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onCellEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ _id: rowB._id }),
      table.fields[0],
      rowB.title
    )
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: rowB.title,
    })
    expect(mocks.props?.getCellContent([0, 1])).toMatchObject({
      data: rowA.title,
    })
  })

  it("drops an editor commit whose row left the grid", async () => {
    const rowA = rowAt(0)
    const rowB = rowAt(1)
    const onCellEdit = createCellEdit()
    const renderGrid = (rows: ReturnType<typeof rowAt>[]) => (
      <EidosFileGrid
        table={{ ...table, rowCount: rows.length }}
        view={table.views[0]}
        loadPage={vi.fn(async () => ({
          tableId: "tasks",
          offset: 0,
          limit: 100,
          total: rows.length,
          rows,
        }))}
        onAddRow={vi.fn()}
        onCellEdit={onCellEdit}
      />
    )
    await act(async () => {
      root.render(renderGrid([rowA, rowB]))
      await Promise.resolve()
    })
    const editedCell = mocks.props?.getCellContent([0, 1])

    await act(async () => {
      root.render(renderGrid([rowA]))
      await Promise.resolve()
      await Promise.resolve()
    })
    act(() => {
      mocks.props?.onCellsEdited?.([
        {
          location: [0, 1],
          value: {
            ...(editedCell as EditableGridCell),
            data: "Edited row B",
            displayData: "Edited row B",
          } as EditableGridCell,
        },
      ])
    })
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(onCellEdit).not.toHaveBeenCalled()
  })

  it("merges queued optimistic edits into recovery when the first save fails", async () => {
    let rejectTitle: ((error: Error) => void) | undefined
    const onCellEdit = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectTitle = reject
          })
      )
      .mockImplementation(async (row, field, value) => ({
        tableId: "tasks",
        row: { ...row, [field.tableColumnName]: value },
        rowCount: table.rowCount,
      }))
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Write implementation",
        displayData: "Write implementation",
      })
      mocks.props?.onCellEdited?.([1, 0], {
        kind: GridCellKind.Boolean,
        allowOverlay: false,
        data: true,
      })
    })

    await act(async () => {
      rejectTitle?.(new Error("First save failed"))
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(onCellEdit).toHaveBeenCalledOnce()
    expect(container.textContent).toContain("2 changes are preserved")
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: true })

    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Retry")
        ?.click()
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(onCellEdit).toHaveBeenCalledTimes(3)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Write implementation",
    })
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({ data: true })
  })

  it("focuses the Grid when a view opens so keys work immediately", async () => {
    const renderGrid = (viewId: string) => (
      <EidosFileGrid
        table={table}
        view={{ ...table.views[0], id: viewId }}
        loadPage={createLoadPage()}
        onAddRow={vi.fn()}
        onCellEdit={createCellEdit()}
      />
    )
    await act(async () => {
      root.render(renderGrid("view_a"))
    })
    // Focus retries on animation frames because Glide mounts its canvas a
    // commit after the editor shell. Wait after React has flushed the effect
    // that schedules the first frame.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(mocks.focus).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-testid="glide-grid"]')).toBe(
      document.activeElement
    )

    // Simulate the user moving focus out (e.g. opening a kanban view), then
    // switch back: the Grid takes focus again.
    await act(async () => {
      ;(document.activeElement as HTMLElement | null)?.blur()
      root.render(renderGrid("view_b"))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(mocks.focus).toHaveBeenCalledTimes(2)
  })

  it("does not steal focus from a control used before the first Grid frame", async () => {
    const frames: FrameRequestCallback[] = []
    const requestFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frames.push(callback)
        return frames.length
      })
    const outsideButton = document.createElement("button")
    document.body.append(outsideButton)
    try {
      await act(async () => {
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={createLoadPage()}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
          />
        )
      })
      outsideButton.focus()
      act(() => frames.shift()?.(0))

      expect(mocks.focus).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(outsideButton)
    } finally {
      requestFrame.mockRestore()
      outsideButton.remove()
    }
  })

  it("creates a record with the Grid shortcut and edits the record label", async () => {
    const onAddRow = vi.fn(async () => ({
      tableId: table.table.id,
      row: { _id: "row_new", title: "", done: 0 },
      rowCount: table.rowCount + 1,
    }))
    const view = {
      ...table.views[0],
      orderMap: {
        "0198c72d-82b5-7000-8000-000000000002": 0,
        "0198c72d-82b5-7000-8000-000000000001": 1,
      },
    }
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={view}
          loadPage={createLoadPage()}
          onAddRow={onAddRow}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })

    const gridElement = container.querySelector<HTMLElement>(
      '[data-testid="glide-grid"]'
    )
    await act(async () => {
      gridElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
    })

    expect(mocks.appendRow).toHaveBeenCalledWith(1, true)
    expect(onAddRow).toHaveBeenCalledOnce()
  })

  it("keeps cell actions keyboard-accessible from the focused cell", async () => {
    const onRequestDeleteRows = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onRequestDeleteRows={onRequestDeleteRows}
        />
      )
      await Promise.resolve()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 1],
          range: { x: 0, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })

    const gridElement = container.querySelector<HTMLElement>(
      '[data-testid="glide-grid"]'
    )
    act(() => {
      gridElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
        })
      )
    })

    const menu = [...document.body.querySelectorAll('[role="menu"]')].find(
      (candidate) => candidate.textContent?.includes("Delete record")
    )
    expect(menu).toBeTruthy()
    expect(mocks.getBounds).toHaveBeenCalledWith(0, 1)
    expect(menu?.contains(document.activeElement)).toBe(true)

    const deleteItem = [...(menu?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent?.includes("Delete record")
    )
    act(() => {
      menu?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "End",
          bubbles: true,
          cancelable: true,
        })
      )
    })
    expect(document.activeElement).toBe(deleteItem)
    await act(async () => {
      deleteItem?.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onRequestDeleteRows).toHaveBeenCalledWith([
      { startIndex: 1, endIndex: 2 },
    ])

    // Windows keyboards may expose a dedicated Menu key instead of the
    // Shift+F10 chord. It must reopen the same actions for the current cell.
    act(() => {
      gridElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ContextMenu",
          bubbles: true,
        })
      )
    })
    expect(
      [...document.body.querySelectorAll('[role="menu"]')].some((candidate) =>
        candidate.textContent?.includes("Delete record")
      )
    ).toBe(true)
  })

  it.each([
    { entry: "pointer", modifier: "metaKey", rowSelection: false },
    { entry: "pointer", modifier: "ctrlKey", rowSelection: true },
    { entry: "keyboard", modifier: "metaKey", rowSelection: true },
    { entry: "keyboard", modifier: "ctrlKey", rowSelection: false },
  ] as const)(
    "undoes row deletion without another click ($entry/$modifier/rows=$rowSelection)",
    async ({ entry, modifier, rowSelection }) => {
      let authoritativeRowCount = 250
      const loadPage = vi.fn((offset: number, limit: number) =>
        createLoadPage({ ...table, rowCount: authoritativeRowCount })(
          offset,
          limit
        )
      )
      const undoApply = vi.fn()
      const redoApply = vi.fn()
      undoApply.mockImplementation(async () => {
        authoritativeRowCount = 250
        return { rowCountDelta: -1, apply: redoApply }
      })
      redoApply.mockImplementation(async () => {
        authoritativeRowCount = 249
        return { rowCountDelta: 1, apply: undoApply }
      })
      const onRequestDeleteRows = vi.fn(async () => {
        authoritativeRowCount = 249
        return {
          rowCount: 249,
          undo: { rowCountDelta: 1, apply: undoApply },
        }
      })
      await act(async () => {
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={loadPage}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
            onRequestDeleteRows={onRequestDeleteRows}
          />
        )
        await Promise.resolve()
      })

      // Let the one-time view-open focus complete before the gesture. It must
      // not accidentally repair the missing menu-close handoff in this test.
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
      })
      const gridElement = container.querySelector<HTMLElement>(
        '[data-testid="glide-grid"]'
      )!
      act(() => {
        gridElement.focus()
        mocks.props?.onGridSelectionChange?.({
          columns: CompactSelection.empty(),
          rows: rowSelection
            ? CompactSelection.fromSingleSelection(0)
            : CompactSelection.empty(),
          current: rowSelection
            ? undefined
            : {
                cell: [0, 0],
                range: { x: 0, y: 0, width: 1, height: 1 },
                rangeStack: [],
              },
        })
      })
      act(() => {
        if (entry === "keyboard") {
          gridElement.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "F10",
              shiftKey: true,
              bubbles: true,
              cancelable: true,
            })
          )
        } else
          mocks.props?.onCellContextMenu?.([0, 0], {
            bounds: { x: 40, y: 56, width: 180, height: 36 },
            localEventX: 30,
            localEventY: 18,
            preventDefault: vi.fn(),
          } as never)
      })
      const deleteRecord = [...document.body.querySelectorAll("button")].find(
        (button) => button.textContent?.includes("Delete record")
      )
      act(() => {
        // Native pointer activation focuses the action before it is unmounted.
        // HTMLElement.click() alone does not reproduce that browser behavior.
        deleteRecord?.focus()
        deleteRecord?.click()
      })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(onRequestDeleteRows).toHaveBeenCalledWith([
        { startIndex: 0, endIndex: 1 },
      ])
      expect(mocks.props?.rows).toBe(249)

      expect(mocks.props?.gridSelection?.rows.length).toBe(0)
      expect(mocks.props?.gridSelection?.current).toBeUndefined()
      expect(document.activeElement).toBe(gridElement)

      // Inputs, menus/dialogs and composition retain keyboard ownership even
      // with row history available. This includes editable descendants of Grid.
      for (const kind of [
        "input",
        "textarea",
        "select",
        "contenteditable",
        "dialog",
        "menu",
      ]) {
        const owner = document.createElement("div")
        const input = document.createElement(
          kind === "dialog" || kind === "menu"
            ? "button"
            : kind === "contenteditable"
              ? "div"
              : kind
        )
        if (kind === "dialog" || kind === "menu")
          owner.setAttribute("role", kind)
        if (kind === "contenteditable") {
          input.setAttribute("contenteditable", "true")
          input.tabIndex = 0
        }
        owner.append(input)
        gridElement.parentElement!.append(owner)
        input.focus()
        expect(document.activeElement).toBe(input)
        const inputUndo = new KeyboardEvent("keydown", {
          key: "z",
          [modifier]: true,
          bubbles: true,
          cancelable: true,
        })
        act(() => input.dispatchEvent(inputUndo))
        expect(inputUndo.defaultPrevented).toBe(false)
        expect(undoApply).not.toHaveBeenCalled()
        owner.remove()
      }
      gridElement.focus()
      for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
        const composingUndo = new KeyboardEvent("keydown", {
          key: "z",
          [modifier]: true,
          bubbles: true,
          cancelable: true,
          ...options,
        })
        act(() => gridElement.dispatchEvent(composingUndo))
        expect(composingUndo.defaultPrevented).toBe(false)
        expect(undoApply).not.toHaveBeenCalled()
      }
      const consumedUndo = new KeyboardEvent("keydown", {
        key: "z",
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      })
      consumedUndo.preventDefault()
      act(() => gridElement.dispatchEvent(consumedUndo))
      expect(undoApply).not.toHaveBeenCalled()

      await act(async () => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "z",
            [modifier]: true,
            bubbles: true,
            cancelable: true,
          })
        )
        await Promise.resolve()
        await Promise.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(undoApply).toHaveBeenCalledOnce()
      expect(mocks.props?.rows).toBe(250)

      await act(async () => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: modifier === "metaKey" ? "Z" : "y",
            [modifier]: true,
            shiftKey: modifier === "metaKey",
            bubbles: true,
            cancelable: true,
          })
        )
        await Promise.resolve()
        await Promise.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(redoApply).toHaveBeenCalledOnce()
      expect(mocks.props?.rows).toBe(249)

      await act(async () => {
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            historyScopeKey="filtered-query"
            loadPage={loadPage}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
            onRequestDeleteRows={onRequestDeleteRows}
          />
        )
        await Promise.resolve()
      })
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "z", metaKey: true })
        )
        await Promise.resolve()
      })
      expect(undoApply).toHaveBeenCalledOnce()
    }
  )

  it.each(["success", "cancel", "failure", "dialog"] as const)(
    "does not reclaim focus when a pending deletion settles (%s)",
    async (outcome) => {
      const request = deferredRecord<EidosFileGridDeleteResult | void>()
      const destination = document.createElement(
        outcome === "dialog" ? "button" : "input"
      )
      const outside = document.createElement("div")
      if (outcome === "dialog") outside.setAttribute("role", "dialog")
      outside.append(destination)
      const onError = vi.fn()
      const undoApply = vi.fn()
      await act(async () =>
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={createLoadPage()}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
            onError={onError}
            onRequestDeleteRows={() => {
              if (outcome === "dialog") destination.focus()
              return request.promise
            }}
          />
        )
      )
      container.append(outside)
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
      })
      act(() =>
        mocks.props?.onCellContextMenu?.([0, 0], {
          bounds: { x: 40, y: 56, width: 180, height: 36 },
          localEventX: 30,
          localEventY: 18,
          preventDefault: vi.fn(),
        } as never)
      )
      const action = [
        ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ].find((button) => button.textContent?.includes("Delete record"))!
      act(() => {
        action.focus()
        action.click()
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      if (outcome !== "dialog") destination.focus()
      expect(document.activeElement).toBe(destination)
      const focusCalls = mocks.focus.mock.calls.length
      await act(async () => {
        if (outcome === "failure") request.reject(new Error("Delete failed"))
        else
          request.resolve(
            outcome === "success"
              ? { rowCount: 249, undo: { rowCountDelta: 1, apply: undoApply } }
              : undefined
          )
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(document.activeElement).toBe(destination)
      expect(mocks.focus).toHaveBeenCalledTimes(focusCalls)
      const key = new KeyboardEvent("keydown", {
        key: "z",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      })
      act(() => destination.dispatchEvent(key))
      expect(key.defaultPrevented).toBe(false)
      expect(undoApply).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledTimes(outcome === "failure" ? 1 : 0)
    }
  )

  it("restores Grid focus so the cell actions shortcut can be used repeatedly", async () => {
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 1],
          range: { x: 0, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    const gridElement = container.querySelector<HTMLElement>(
      '[data-testid="glide-grid"]'
    )
    gridElement?.focus()

    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
        })
      )
    })
    const firstMenu = [...document.body.querySelectorAll('[role="menu"]')].find(
      (candidate) => candidate.textContent?.includes("Copy cell")
    )
    const copyCell = [...(firstMenu?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent?.includes("Copy cell")
    )
    expect(firstMenu?.contains(document.activeElement)).toBe(true)

    await act(async () => {
      copyCell?.click()
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    expect(document.activeElement).toBe(gridElement)

    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
        })
      )
    })
    expect(
      [...document.body.querySelectorAll('[role="menu"]')].some((candidate) =>
        candidate.textContent?.includes("Copy cell")
      )
    ).toBe(true)
  })

  it("uses the Host-configured shortcut for cell actions", async () => {
    await act(async () => {
      root.render(
        <EidosFileUIProvider
          keyboardShortcuts={{ openCellActions: ["Alt+Enter"] }}
        >
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={createLoadPage()}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
            onRequestDeleteRows={vi.fn()}
          />
        </EidosFileUIProvider>
      )
      await Promise.resolve()
    })
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 1],
          range: { x: 0, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    const gridElement = container.querySelector<HTMLElement>(
      '[data-testid="glide-grid"]'
    )

    act(() => {
      gridElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
        })
      )
    })
    expect(document.body.textContent).not.toContain("Delete record")

    act(() => {
      gridElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          altKey: true,
          bubbles: true,
        })
      )
    })
    expect(document.body.textContent).toContain("Delete record")
  })

  it("forwards the trailing row action", async () => {
    const onAddRow = vi.fn(async () => ({
      tableId: "tasks",
      row: rowAt(250),
      rowCount: 251,
    }))
    act(() =>
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={onAddRow}
          onCellEdit={createCellEdit()}
        />
      )
    )

    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    expect(onAddRow).toHaveBeenCalledOnce()
    expect(mocks.props?.rows).toBe(251)
    expect(mocks.props?.getCellContent([0, 250])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Row 250",
    })
  })

  it.each(["resolve", "reject"] as const)(
    "keeps automatic materialization blocked after the append overlay closes until create %ss",
    async (outcome) => {
      const fence = new AutomaticMaterializationFence(() => {})
      let resolve!: (result: EidosFileRowMutationResult) => void
      let reject!: (error: Error) => void
      const settled = new Promise<EidosFileRowMutationResult>((done, fail) => {
        resolve = done
        reject = fail
      })
      const onError = vi.fn()
      const onAddRow = vi.fn(() => ({
        tableId: "tasks",
        row: { _id: "optimistic:pending" },
        rowCount: 251,
        settled,
      }))
      const pending = (id: string, value: boolean) => {
        if (value) fence.pending.add(id)
        else fence.pending.delete(id)
      }
      const loadPage = createLoadPage()
      const onCellEdit = createCellEdit()
      const render = (overlay?: React.ReactNode) =>
        root.render(
          <EidosFileUIProvider onPendingEditChange={pending}>
            <EidosFileGrid
              table={table}
              loadPage={loadPage}
              onAddRow={onAddRow}
              onCellEdit={onCellEdit}
              onError={onError}
            />
            {overlay}
          </EidosFileUIProvider>
        )
      try {
        await act(async () => render())
        expect(fence.prepare("idle", "space", "space")).toBe(true)
        await fence.release("idle")
        await act(async () => {
          await mocks.props?.onRowAppended?.()
        })
        const cell = {
          kind: GridCellKind.Text,
          data: "",
          displayData: "",
          allowOverlay: true,
        } as const
        const provider = mocks.props?.provideEditor?.(cell)
        const Editor = typeof provider === "object" ? provider.editor : provider
        expect(Editor).toBeDefined()
        await act(async () =>
          render(
            Editor && (
              <Editor
                value={cell}
                onChange={() => {}}
                onFinishedEditing={() => render()}
                isHighlighted={false}
                target={{ x: 0, y: 0, width: 100, height: 32 }}
                forceEditMode={true}
                theme={getDefaultTheme()}
              />
            )
          )
        )
        expect(fence.prepare("overlay", "space", "space")).toBe(false)
        // Glide cancels its overlay by unmounting the provided editor.
        await act(async () => render())
        expect(fence.pending.size).toBeGreaterThan(0)
        expect(fence.prepare("creating", "space", "space")).toBe(false)
        await act(async () => {
          if (outcome === "resolve")
            resolve({ tableId: "tasks", row: rowAt(250), rowCount: 251 })
          else reject(new Error("Create failed"))
        })
        expect(fence.pending.size).toBe(0)
        expect(fence.prepare("settled", "space", "space")).toBe(true)
        await fence.release("settled")
        expect(onError).toHaveBeenCalledTimes(outcome === "reject" ? 1 : 0)
      } finally {
        fence.dispose()
      }
    }
  )

  it("releases an outstanding create guard when the Grid is disposed", async () => {
    const pending = new Set<string>()
    let resolve!: (result: EidosFileRowMutationResult) => void
    const settled = new Promise<EidosFileRowMutationResult>((done) => {
      resolve = done
    })
    await act(async () =>
      root.render(
        <EidosFileUIProvider
          onPendingEditChange={(id, value) => {
            if (value) pending.add(id)
            else pending.delete(id)
          }}
        >
          <EidosFileGrid
            table={table}
            loadPage={createLoadPage()}
            onAddRow={() => ({
              tableId: "tasks",
              row: { _id: "optimistic:dispose" },
              rowCount: 251,
              settled,
            })}
            onCellEdit={createCellEdit()}
          />
        </EidosFileUIProvider>
      )
    )
    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    expect(pending.size).toBeGreaterThan(0)
    act(() => root.render(null))
    expect(pending.size).toBe(0)
    await act(async () => {
      resolve({ tableId: "tasks", row: rowAt(250), rowCount: 251 })
    })
    expect(pending.size).toBe(0)
  })

  it("protects a requested append before its placeholder arrives and until every create settles", async () => {
    const pending = new Set<string>()
    let provideFirst!: (result: EidosFileGridAppendResult) => void
    let resolveFirst!: (result: EidosFileRowMutationResult) => void
    let rejectSecond!: (error: Error) => void
    const firstResult = new Promise<EidosFileGridAppendResult>((done) => {
      provideFirst = done
    })
    const firstSettled = new Promise<EidosFileRowMutationResult>((done) => {
      resolveFirst = done
    })
    const secondSettled = new Promise<EidosFileRowMutationResult>((_, fail) => {
      rejectSecond = fail
    })
    const onError = vi.fn()
    const onAddRow = vi
      .fn()
      .mockReturnValueOnce(firstResult)
      .mockReturnValueOnce({
        tableId: "tasks",
        row: { _id: "optimistic:second" },
        rowCount: 252,
        settled: secondSettled,
      })
    await act(async () =>
      root.render(
        <EidosFileUIProvider
          onPendingEditChange={(id, value) => {
            if (value) pending.add(id)
            else pending.delete(id)
          }}
        >
          <EidosFileGrid
            table={table}
            loadPage={createLoadPage()}
            onAddRow={onAddRow}
            onCellEdit={createCellEdit()}
            onError={onError}
          />
        </EidosFileUIProvider>
      )
    )
    let appended: ReturnType<NonNullable<DataEditorProps["onRowAppended"]>>
    act(() => {
      appended = mocks.props?.onRowAppended?.()
    })
    expect(pending.size).toBeGreaterThan(0)
    expect(mocks.props?.rows).toBe(250)
    await act(async () => {
      provideFirst({
        tableId: "tasks",
        row: { _id: "optimistic:first" },
        rowCount: 251,
        settled: firstSettled,
      })
      await appended
      await mocks.props?.onRowAppended?.()
    })
    expect(mocks.props?.rows).toBe(252)
    await act(async () => {
      resolveFirst({ tableId: "tasks", row: rowAt(250), rowCount: 251 })
    })
    expect(pending.size).toBeGreaterThan(0)
    await act(async () => {
      rejectSecond(new Error("Second create failed"))
    })
    expect(pending.size).toBe(0)
    expect(mocks.props?.rows).toBe(251)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it("renders and edits a new row before its authoritative insert settles", async () => {
    let resolveInsert:
      | ((result: EidosFileRowMutationResult) => void)
      | undefined
    const settled = new Promise<EidosFileRowMutationResult>((resolve) => {
      resolveInsert = resolve
    })
    const onAddRow = vi.fn(() => ({
      tableId: "tasks",
      row: { _id: "optimistic:new-row" },
      rowCount: 1,
      settled,
    }))
    const onCellEdit = vi.fn(
      async (
        row: EidosFileRow,
        field: EidosFileFieldInfo,
        value: EidosFileSqlPrimitive
      ) => ({
        tableId: "tasks",
        row: { ...row, [field.tableColumnName]: value },
        rowCount: 1,
      })
    )
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={{ ...table, rowCount: 0 }}
          loadPage={vi.fn(async () => ({
            tableId: "tasks",
            offset: 0,
            limit: 100,
            total: 0,
            rows: [],
          }))}
          onAddRow={onAddRow}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    expect(mocks.props?.rows).toBe(1)
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({ data: "" })

    act(() => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Draft task",
        displayData: "Draft task",
      })
    })
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Draft task",
    })
    expect(onCellEdit).not.toHaveBeenCalled()

    await act(async () => {
      resolveInsert?.({
        tableId: "tasks",
        row: { _id: "row_created", title: null, done: 0 },
        rowCount: 1,
      })
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(onCellEdit).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "row_created" }),
      expect.objectContaining({ tableColumnName: "title" }),
      "Draft task"
    )
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      data: "Draft task",
    })
  })

  it("does not replace a filtered result count with the full table count after insert", async () => {
    let resolveInsert:
      | ((result: EidosFileRowMutationResult) => void)
      | undefined
    const settled = new Promise<EidosFileRowMutationResult>((resolve) => {
      resolveInsert = resolve
    })
    const onAddRow = vi.fn(() => ({
      tableId: "tasks",
      row: { _id: "optimistic:filtered-row" },
      rowCount: 14,
      settled,
    }))
    const filteredRows = Array.from({ length: 10 }, (_, index) => rowAt(index))

    await act(async () => {
      root.render(
        <EidosFileGrid
          table={{ ...table, rowCount: 13 }}
          view={{
            ...table.views[0]!,
            filter: {
              type: "group",
              conjunction: "and",
              children: [
                {
                  type: "rule",
                  field: table.fields[0]!.id,
                  operator: "is-not-empty",
                },
              ],
            },
          }}
          loadPage={vi.fn(async (offset: number, limit: number) => ({
            tableId: "tasks",
            offset,
            limit,
            total: filteredRows.length,
            rows: filteredRows.slice(offset, offset + limit),
          }))}
          onAddRow={onAddRow}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.props?.rows).toBe(10)

    await act(async () => {
      await mocks.props?.onRowAppended?.()
    })
    expect(mocks.props?.rows).toBe(11)

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 10],
          range: { x: 0, y: 10, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })

    await act(async () => {
      resolveInsert?.({
        tableId: "tasks",
        row: { _id: "row_filtered", title: null, done: 0 },
        rowCount: 14,
      })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.props?.rows).toBe(11)
  })

  it("opens routine field properties from the column header", async () => {
    const onPropertyFieldOpen = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onPropertyFieldOpen={onPropertyFieldOpen}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.columns[0]?.hasMenu).toBe(true)
    act(() => {
      mocks.props?.onHeaderClicked?.(0, {
        bounds: { x: 40, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    const editProperty = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Edit property")
    )
    expect(editProperty).toBeTruthy()
    act(() => editProperty?.click())
    expect(onPropertyFieldOpen).toHaveBeenCalledWith(table.fields[0])
  })

  it("edits a column header field in place with Name and Change type", async () => {
    const onPropertyFieldOpen = vi.fn()
    const onFieldUpdate = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onPropertyFieldOpen={onPropertyFieldOpen}
          onFieldUpdate={onFieldUpdate}
        />
      )
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onHeaderClicked?.(0, {
        bounds: { x: 40, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    const editProperty = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Edit property")
    )
    await act(async () => {
      editProperty?.click()
      await Promise.resolve()
    })

    expect(onPropertyFieldOpen).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain("Name")
    expect(document.body.textContent).toContain("Change type")
    const back = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Back"
    )
    expect(back).toBeTruthy()
    await act(async () => {
      back?.click()
      await Promise.resolve()
    })
    expect(document.body.textContent).toContain("Filter by this field")
  })

  it("syncs the column-header property editor after converting select to text", async () => {
    const selectField: EidosFileFieldInfo = {
      ...table.fields[0]!,
      name: "Status",
      type: "select",
      property: {
        options: [
          { name: "Todo", color: "default" },
          { name: "Done", color: "default" },
        ],
      },
    }
    const selectTable: EidosFileTableSnapshot = {
      ...table,
      fields: [selectField, table.fields[1]!],
    }
    const onFieldUpdate = vi.fn(() => Promise.resolve())
    const renderGrid = (snapshot: EidosFileTableSnapshot) => (
      <EidosFileGrid
        table={snapshot}
        loadPage={createLoadPage(snapshot)}
        onAddRow={vi.fn()}
        onCellEdit={createCellEdit(snapshot)}
        onPropertyFieldOpen={vi.fn()}
        onFieldUpdate={onFieldUpdate}
      />
    )
    await act(async () => {
      root.render(renderGrid(selectTable))
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onHeaderClicked?.(0, {
        bounds: { x: 40, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    const editProperty = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Edit property")
    )
    await act(async () => {
      editProperty?.click()
      await Promise.resolve()
    })
    expect(
      document.body.querySelector("[data-eidos-file-options-editor]")
    ).toBeTruthy()
    expect(
      document.body.querySelector('input[aria-label="Todo option value"]')
    ).toBeTruthy()

    // An unrelated name draft must survive the type sync.
    const nameInput = [...document.body.querySelectorAll("input")].find(
      (input) => input.value === "Status"
    )
    expect(nameInput).toBeTruthy()
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set?.call(nameInput, "Status draft")
      nameInput?.dispatchEvent(new Event("input", { bubbles: true }))
    })

    const typeTrigger = document.body.querySelector<HTMLElement>(
      'button[role="combobox"]'
    )
    await act(async () => {
      typeTrigger?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
      await Promise.resolve()
    })
    const textOption = [
      ...document.body.querySelectorAll<HTMLElement>('[role="option"]'),
    ].find((option) => option.textContent === "Text")
    expect(textOption).toBeTruthy()
    await act(async () => {
      textOption?.click()
      await Promise.resolve()
    })
    const apply = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "Apply type"
    )
    await act(async () => {
      apply?.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onFieldUpdate).toHaveBeenCalledWith(expect.any(Object), {
      type: "text",
    })

    // The host delivers the converted field through a fresh table snapshot.
    const convertedField: EidosFileFieldInfo = {
      ...selectField,
      type: "text",
      property: null,
    }
    await act(async () => {
      root.render(
        renderGrid({
          ...selectTable,
          fields: [convertedField, table.fields[1]!],
        })
      )
      await Promise.resolve()
    })

    // The still-open editor shows the new type with no stale select options,
    // instead of snapping back to the header menu.
    expect(document.body.textContent).toContain("Change type")
    expect(document.body.textContent).not.toContain("Filter by this field")
    expect(
      document.body.querySelector("[data-eidos-file-options-editor]")
    ).toBeNull()
    expect(
      document.body.querySelector('input[aria-label="Todo option value"]')
    ).toBeNull()
    expect(
      document.body.querySelector<HTMLElement>('button[role="combobox"]')
        ?.textContent
    ).toContain("Text")
    expect(
      [...document.body.querySelectorAll("button")].some(
        (button) => button.textContent === "Apply type"
      )
    ).toBe(false)
    expect(
      [...document.body.querySelectorAll("input")].find(
        (input) => input.value === "Status draft"
      )
    ).toBeTruthy()
  })

  it("keeps the pending type conversion in the header editor when the update fails", async () => {
    const selectField: EidosFileFieldInfo = {
      ...table.fields[0]!,
      name: "Status",
      type: "select",
      property: { options: [{ name: "Todo", color: "default" }] },
    }
    const onFieldUpdate = vi
      .fn()
      .mockRejectedValue(new Error("Unable to convert field"))
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={{ ...table, fields: [selectField, table.fields[1]!] }}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onPropertyFieldOpen={vi.fn()}
          onFieldUpdate={onFieldUpdate}
        />
      )
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onHeaderClicked?.(0, {
        bounds: { x: 40, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    const editProperty = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Edit property")
    )
    await act(async () => {
      editProperty?.click()
      await Promise.resolve()
    })
    await act(async () => {
      document.body
        .querySelector<HTMLElement>('button[role="combobox"]')
        ?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
        )
      await Promise.resolve()
    })
    const textOption = [
      ...document.body.querySelectorAll<HTMLElement>('[role="option"]'),
    ].find((option) => option.textContent === "Text")
    await act(async () => {
      textOption?.click()
      await Promise.resolve()
    })
    const apply = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "Apply type"
    )
    await act(async () => {
      apply?.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onFieldUpdate).toHaveBeenCalledWith(expect.any(Object), {
      type: "text",
    })
    expect(
      document.body.querySelector('[role="alert"]')?.textContent
    ).toContain("Unable to convert field")
    // The conversion stays pending for an in-place retry and the select
    // options are not dropped before the committed field changes.
    expect(
      [...document.body.querySelectorAll("button")].some(
        (button) => button.textContent === "Apply type"
      )
    ).toBe(true)
    expect(
      document.body.querySelector("[data-eidos-file-options-editor]")
    ).toBeTruthy()
  })

  it("keeps visible system fields read-only in the field menu", async () => {
    const onCellEdit = createCellEdit()
    const systemTable: EidosFileTableSnapshot = {
      ...table,
      fields: [
        ...table.fields,
        {
          id: "0198c72d-82b5-7000-8000-000000000003",
          tableId: "0198c72d-82b5-7000-8000-000000000010",
          name: "Created time",
          type: "created-time",
          tableName: "tb_tasks",
          tableColumnName: "_created_time",
          property: null,
          storageCodec: "scalar",
          valueKind: "system",
          isHidden: true,
          isDerived: false,
          sourceTableColumnName: null,
          dependsOn: null,
        },
      ],
      views: [
        {
          ...table.views[0],
          properties: {
            visibleSystemFields: ["0198c72d-82b5-7000-8000-000000000003"],
          },
        },
      ],
    }
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={systemTable}
          view={systemTable.views[0]}
          loadPage={vi.fn(async (offset: number, limit: number) => ({
            tableId: systemTable.table.id,
            offset,
            limit,
            total: systemTable.rowCount,
            rows: Array.from(
              {
                length: Math.min(
                  limit,
                  Math.max(0, systemTable.rowCount - offset)
                ),
              },
              (_, index) => ({
                ...rowAt(offset + index),
                _created_time: "2026-07-14T08:30:00.000Z",
              })
            ),
          }))}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
          onPropertyFieldOpen={vi.fn()}
          onDeleteField={vi.fn()}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.columns[2]?.title).toBe("Created at")
    act(() => {
      mocks.props?.onHeaderClicked?.(2, {
        bounds: { x: 400, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    const menuButtons = [...document.body.querySelectorAll("button")]
    expect(
      menuButtons.find((button) =>
        button.textContent?.includes("Edit property")
      )?.disabled
    ).toBe(true)
    expect(
      menuButtons.find((button) => button.textContent?.includes("Delete field"))
        ?.disabled
    ).toBe(true)

    await act(async () => {
      mocks.props?.onCellEdited?.([2, 0], {
        kind: GridCellKind.Custom,
        allowOverlay: true,
        copyData: "2027-01-01T00:00:00.000Z",
        data: {
          kind: "date-picker-cell",
          date: new Date("2027-01-01T00:00:00.000Z"),
          displayDate: "1/1/2027, 12:00:00 AM",
          format: "datetime-local",
        },
      })
      await Promise.resolve()
    })
    expect(onCellEdit).not.toHaveBeenCalled()
  })

  it("makes room for an uncommitted field without shifting existing cell values into it", async () => {
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          insertColumnIndex={1}
          loadPage={createLoadPage()}
          onCellEdit={createCellEdit()}
        />
      )
    })
    expect(mocks.props?.columns.map((column) => column.title)).toEqual([
      "Title",
      "",
      "Done",
    ])
    expect(mocks.props?.getCellContent([1, 0])).toMatchObject({
      data: "",
      allowOverlay: false,
      readonly: true,
    })
  })

  it("persists sort, insertion, and freeze commands from the field menu", async () => {
    const onViewUpdate = vi.fn()
    const onAddField = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onAddField={onAddField}
          onViewUpdate={onViewUpdate}
        />
      )
      await Promise.resolve()
    })

    const openDoneMenu = () => {
      act(() => {
        mocks.props?.onHeaderClicked?.(1, {
          bounds: { x: 220, y: 20, width: 180, height: 36 },
          preventDefault: vi.fn(),
        } as never)
      })
    }
    const clickMenuItem = (label: string) => {
      const button = [...document.body.querySelectorAll("button")].find(
        (candidate) => candidate.textContent?.includes(label)
      )
      expect(button).toBeTruthy()
      act(() => button?.click())
    }

    openDoneMenu()
    clickMenuItem("Sort descending")
    expect(onViewUpdate).toHaveBeenLastCalledWith({
      sorts: [
        {
          field: "0198c72d-82b5-7000-8000-000000000002",
          direction: "desc",
        },
      ],
    })

    openDoneMenu()
    clickMenuItem("Insert field left")
    expect(onAddField).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ columnIndex: 1 })
    )

    openDoneMenu()
    clickMenuItem("Insert field right")
    expect(onAddField).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ columnIndex: 2 })
    )

    openDoneMenu()
    clickMenuItem("Freeze to this field")
    expect(onViewUpdate).toHaveBeenLastCalledWith({
      properties: { freezeColumns: 2 },
    })

    openDoneMenu()
    const calculate = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === "Calculate")!
    await act(async () => {
      calculate.focus()
      calculate.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        })
      )
    })
    expect(calculate.getAttribute("aria-expanded")).toBe("false")
    expect(document.activeElement?.textContent).toBe("Delete field")
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
      )
    })
    expect(document.activeElement).toBe(calculate)
    await act(async () => {
      calculate.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
      )
    })
    expect(calculate.isConnected).toBe(true)
    expect(calculate.getAttribute("aria-expanded")).toBe("true")
    const options = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ]
    expect(
      options
        .find((option) => option.textContent?.includes("None"))
        ?.getAttribute("aria-checked")
    ).toBe("true")
    await act(async () =>
      options
        .find((option) => option.textContent?.includes("Count non-null"))!
        .click()
    )
    expect(onViewUpdate).toHaveBeenLastCalledWith({
      properties: {
        columnStats: {
          "0198c72d-82b5-7000-8000-000000000002": {
            type: "count-non-null",
          },
        },
      },
    })

    openDoneMenu()
    clickMenuItem("Hide field")
    expect(onViewUpdate).toHaveBeenLastCalledWith({
      hiddenFields: ["0198c72d-82b5-7000-8000-000000000002"],
    })
  })

  it("filters from the column header immediately and keeps the editor open until the save settles", async () => {
    let finishSave: (() => void) | undefined
    const onViewUpdate = vi.fn(
      () => new Promise<void>((resolve) => (finishSave = resolve))
    )
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={createLoadPage()}
          onCellEdit={createCellEdit()}
          onViewUpdate={onViewUpdate}
        />
      )
      await Promise.resolve()
    })
    const mountedGrid = container.querySelector('[data-testid="glide-grid"]')
    act(() => {
      mocks.props?.onHeaderClicked?.(0, {
        bounds: { x: 40, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    const filterItem = document.body.querySelector<HTMLButtonElement>(
      "[data-field-filter-trigger]"
    )
    expect(filterItem?.textContent).toContain("Filter by this field")
    act(() => filterItem?.click())

    const editor = document.body.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Filter Title"]'
    )
    expect(editor).toBeTruthy()
    expect(onViewUpdate).not.toHaveBeenCalled()
    const input = editor?.querySelector<HTMLInputElement>("input")
    expect(input).toBeTruthy()
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set?.call(input, "mp4")
      input?.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const arrowDown = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    })
    act(() => input?.dispatchEvent(arrowDown))
    expect(arrowDown.defaultPrevented).toBe(false)
    act(() =>
      input?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      )
    )
    expect(onViewUpdate).toHaveBeenCalledWith({
      filter: {
        type: "group",
        conjunction: "and",
        children: [
          {
            type: "rule",
            field: table.fields[0]!.id,
            operator: "equals",
            value: "mp4",
          },
        ],
      },
    })
    expect(editor?.isConnected).toBe(true)
    expect(container.querySelector('[data-testid="glide-grid"]')).toBe(
      mountedGrid
    )
    await act(async () => finishSave?.())
    expect(editor?.isConnected).toBe(true)
    const done = Array.from(editor?.querySelectorAll("button") ?? []).find(
      (button) => button.textContent === "Done"
    )
    expect(done?.disabled).toBe(false)
    act(() => done?.click())
    expect(editor?.isConnected).toBe(false)
  })

  it("disables column filtering when the view cannot be updated", async () => {
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={createLoadPage()}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })
    act(() => {
      mocks.props?.onHeaderClicked?.(0, {
        bounds: { x: 40, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    expect(
      document.body.querySelector<HTMLButtonElement>(
        "[data-field-filter-trigger]"
      )?.disabled
    ).toBe(true)
  })

  it("stops column filter edits if the grid becomes read-only while open", async () => {
    const onViewUpdate = vi.fn()
    const loadPage = createLoadPage()
    const onCellEdit = createCellEdit()
    const render = async (disabled: boolean) => {
      await act(async () => {
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            disabled={disabled}
            loadPage={loadPage}
            onCellEdit={onCellEdit}
            onViewUpdate={onViewUpdate}
          />
        )
        await Promise.resolve()
      })
    }
    await render(false)
    act(() => {
      mocks.props?.onHeaderClicked?.(0, {
        bounds: { x: 40, y: 20, width: 180, height: 36 },
        preventDefault: vi.fn(),
      } as never)
    })
    act(() => {
      document.body
        .querySelector<HTMLButtonElement>("[data-field-filter-trigger]")
        ?.click()
    })
    await render(true)
    const editor = document.body.querySelector(
      '[role="dialog"][aria-label="Filter Title"]'
    )
    expect(editor).toBeTruthy()
    const buttons = Array.from(editor?.querySelectorAll("button") ?? [])
    const done = buttons.find((button) => button.textContent === "Done")
    expect(done?.disabled).toBe(true)
    act(() => done?.click())
    expect(onViewUpdate).not.toHaveBeenCalled()
    const back = editor?.querySelector<HTMLButtonElement>(
      'button[aria-label="Back"]'
    )
    expect(back).toBeTruthy()
    await act(async () => back?.click())
    expect(editor?.getAttribute("role")).toBe("menu")
    expect(editor?.textContent).toContain("Filter by this field")
  })

  it.each(["desktop", "mobile"] as const)(
    "loads and refreshes column stats in %s mode without enabling mobile insertion",
    async (interactionMode) => {
      const view = {
        ...table.views[0],
        properties: {
          columnStats: {
            "0198c72d-82b5-7000-8000-000000000001": {
              type: "count-non-null",
            },
            "0198c72d-82b5-7000-8000-000000000002": {
              type: "count-distinct",
            },
          },
        },
      }
      const loadColumnStats = vi.fn().mockResolvedValue([
        {
          fieldId: "0198c72d-82b5-7000-8000-000000000001",
          type: "count-non-null",
          value: 250,
        },
        {
          fieldId: "0198c72d-82b5-7000-8000-000000000002",
          type: "count-distinct",
          value: 40,
        },
      ])
      const onCellEdit = createCellEdit()
      const onAddRow = vi.fn()
      await act(async () => {
        root.render(
          <EidosFileUIProvider interactionMode={interactionMode}>
            <EidosFileGrid
              table={table}
              view={view}
              loadPage={createLoadPage()}
              loadColumnStats={loadColumnStats}
              onAddRow={onAddRow}
              onCellEdit={onCellEdit}
            />
          </EidosFileUIProvider>
        )
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(loadColumnStats).toHaveBeenCalledWith([
        {
          fieldId: "0198c72d-82b5-7000-8000-000000000001",
          type: "count-non-null",
        },
        {
          fieldId: "0198c72d-82b5-7000-8000-000000000002",
          type: "count-distinct",
        },
      ])
      expect(mocks.props?.columns[0].trailingRowOptions?.hint).toBe(
        interactionMode === "mobile"
          ? "250 · Count non-null"
          : "Count non-null: 250"
      )
      expect(mocks.props?.columns[0].trailingRowOptions?.addIcon).toBe(
        "eidos-file-empty-stat"
      )
      expect(mocks.props?.columns[1].trailingRowOptions?.hint).toBe(
        interactionMode === "mobile"
          ? "40 · Count distinct"
          : "Count distinct: 40"
      )
      expect(mocks.props?.columns[1].trailingRowOptions?.addIcon).toBe(
        "eidos-file-empty-stat"
      )

      if (interactionMode === "mobile") {
        const preventDefault = vi.fn()
        expect(mocks.props?.onRowAppended).toBeTypeOf("function")
        await act(async () => {
          mocks.props!.onCellClicked!([0, mocks.props!.rows], {
            preventDefault,
          } as unknown as Parameters<
            NonNullable<DataEditorProps["onCellClicked"]>
          >[1])
          await mocks.props!.onRowAppended!()
        })
        expect(preventDefault).toHaveBeenCalledOnce()
        expect(onAddRow).not.toHaveBeenCalled()
      }

      await act(async () => {
        mocks.props?.onCellEdited?.([1, 0], {
          kind: GridCellKind.Boolean,
          allowOverlay: false,
          data: true,
        })
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(onCellEdit).toHaveBeenCalledOnce()
      expect(loadColumnStats).toHaveBeenCalledTimes(2)
    }
  )

  it("routes synchronous column stat loader failures through the Grid error boundary", async () => {
    const runtimeError = new Error(
      "The Eidos File editor Runtime is not connected"
    )
    const loadColumnStats = vi.fn(() => {
      throw runtimeError
    })
    const onError = vi.fn()
    const view = {
      ...table.views[0],
      properties: {
        columnStats: {
          "0198c72d-82b5-7000-8000-000000000002": {
            type: "percent-checked" as const,
          },
        },
      },
    }

    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={view}
          loadPage={createLoadPage()}
          loadColumnStats={loadColumnStats}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onError={onError}
        />
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(loadColumnStats).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith(runtimeError)
  })

  it("formats Checkbox percentage stats with a percent suffix", async () => {
    const view = {
      ...table.views[0],
      properties: {
        columnStats: {
          "0198c72d-82b5-7000-8000-000000000002": {
            type: "percent-checked",
          },
        },
      },
    }
    const loadColumnStats = vi.fn().mockResolvedValue([
      {
        fieldId: "0198c72d-82b5-7000-8000-000000000002",
        type: "percent-checked",
        value: 62.5,
      },
    ])

    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={view}
          loadPage={createLoadPage()}
          loadColumnStats={loadColumnStats}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(loadColumnStats).toHaveBeenCalledWith([
      {
        fieldId: "0198c72d-82b5-7000-8000-000000000002",
        type: "percent-checked",
      },
    ])
    expect(mocks.props?.columns[1].trailingRowOptions?.hint).toBe(
      "Percent checked: 62.5%"
    )
  })

  it("persists a complete option catalog before a Grid editor can use a new option", async () => {
    const optionTable: EidosFileTableSnapshot = {
      ...table,
      fields: [
        ...table.fields,
        {
          id: "0198c72d-82b5-7000-8000-000000000003",
          tableId: "0198c72d-82b5-7000-8000-000000000010",
          name: "Status",
          type: "select",
          tableName: "tb_tasks",
          tableColumnName: "status",
          property: {
            options: [{ name: "Todo", color: "blue", icon: "circle" }],
          },
          storageCodec: "scalar",
          valueKind: "source",
          isHidden: false,
          isDerived: false,
          sourceTableColumnName: null,
          dependsOn: null,
        },
      ],
      rowCount: 1,
    }
    const loadPage = vi.fn(async () => ({
      tableId: optionTable.table.id,
      offset: 0,
      limit: 100,
      total: 1,
      rows: [{ _id: ADA_ID, title: "Write RFC", done: 0, status: null }],
    }))
    const onFieldUpdate = vi.fn(async () => undefined)

    await act(async () => {
      root.render(
        <EidosFileGrid
          table={optionTable}
          view={optionTable.views[0]}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit(optionTable)}
          onFieldUpdate={onFieldUpdate}
        />
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    const cell = mocks.props?.getCellContent?.([2, 0])
    expect(cell?.kind).toBe(GridCellKind.Custom)
    if (cell?.kind !== GridCellKind.Custom) {
      throw new Error("Expected Select custom cell")
    }
    const data = cell.data as {
      allowCreate?: boolean
      onCreateOption?: (
        options: Array<{ id: string; name: string; color: string }>
      ) => Promise<void>
    }
    expect(data.allowCreate).toBe(true)
    await act(async () => {
      await data.onCreateOption?.([
        { id: "Todo", name: "Todo", color: "blue" },
        { id: "Blocked", name: "Blocked", color: "gray" },
      ])
    })

    expect(onFieldUpdate).toHaveBeenCalledWith(optionTable.fields[2], {
      property: {
        options: [
          { name: "Todo", color: "blue", icon: "circle" },
          { name: "Blocked", color: "gray" },
        ],
      },
    })
  })

  it("reports a column stat failure once and retries on an explicit reload", async () => {
    const view = {
      ...table.views[0],
      properties: {
        columnStats: {
          "0198c72d-82b5-7000-8000-000000000002": {
            type: "count-non-null",
          },
        },
      },
    }
    const error = new Error("stats unavailable")
    const loadColumnStats = vi
      .fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce([
        {
          fieldId: "0198c72d-82b5-7000-8000-000000000002",
          type: "count-non-null",
          value: 100,
        },
      ])
    const onError = vi.fn()
    const render = async (reloadToken: number) => {
      await act(async () => {
        root.render(
          <EidosFileGrid
            table={table}
            view={view}
            reloadToken={reloadToken}
            loadPage={createLoadPage()}
            loadColumnStats={loadColumnStats}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
            onError={onError}
          />
        )
        await Promise.resolve()
        await Promise.resolve()
      })
    }

    await render(0)
    expect(loadColumnStats).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith(error)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(loadColumnStats).toHaveBeenCalledTimes(1)

    await render(1)
    expect(loadColumnStats).toHaveBeenCalledTimes(2)
    expect(mocks.props?.columns[1].trailingRowOptions?.hint).toBe(
      "Count non-null: 100"
    )
  })

  it("restores and closes record details from host navigation without adding history", async () => {
    const loadPage = createLoadPage()
    const locateRow = vi.fn(async (id: string) => Number(id.slice(4)))
    const onInspectedRowChange = vi.fn()
    const render = async (rowId: string | null) => {
      await act(async () => {
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={loadPage}
            locateRow={locateRow}
            inspectedRowId={rowId}
            recordPresentation="page"
            onInspectedRowChange={onInspectedRowChange}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
          />
        )
      })
    }
    await render("row_0")
    const inspector = container.querySelector(
      '[aria-label="Record details for Write RFC"]'
    )
    expect(inspector).toBeTruthy()
    locateRow.mockClear()
    loadPage.mockClear()
    await render("row_1")
    expect(
      container.querySelector('[aria-label="Record details for Row 1"]')
    ).toBe(inspector)
    await render("row_0")
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBe(inspector)
    expect(locateRow).not.toHaveBeenCalled()
    expect(loadPage).not.toHaveBeenCalled()
    await act(async () => {
      inspector!
        .querySelector<HTMLButtonElement>(
          '[aria-label="Close record details"]'
        )!
        .click()
    })
    expect(onInspectedRowChange).toHaveBeenCalledExactlyOnceWith(null)
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBe(inspector)
    await render(null)
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBeNull()
    await render("row_1")
    expect(
      container.querySelector('[aria-label="Record details for Row 1"]')
    ).toBeTruthy()
    expect(onInspectedRowChange).toHaveBeenCalledTimes(1)
  })

  it("retains the inspected record identity while a filtered refresh relocates its row", async () => {
    let rows = [rowAt(0), rowAt(1)]
    let refreshing = false
    let finishLocate!: (index: number | null) => void
    const locateRow = vi.fn(() =>
      refreshing
        ? new Promise<number | null>((resolve) => {
            finishLocate = resolve
          })
        : Promise.resolve(0)
    )
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: table.table.id,
      offset,
      limit,
      total: rows.length,
      rows: rows.slice(offset, offset + limit),
    }))
    const loadInspectorRow = vi.fn(async () => rowAt(0))
    const save = createCellEdit()
    const render = (reloadToken: number) =>
      act(async () =>
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={loadPage}
            locateRow={locateRow}
            loadInspectorRow={loadInspectorRow}
            inspectedRowId="row_0"
            reloadToken={reloadToken}
            onCellEdit={save}
          />
        )
      )
    await render(0)
    const inspector = container.querySelector(
      '[aria-label="Record details for Write RFC"]'
    )
    expect(inspector).not.toBeNull()
    refreshing = true
    rows = [rowAt(1)]
    await render(1)
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBe(inspector)
    expect(
      container.querySelector('[aria-label="Record details for Row 1"]')
    ).toBeNull()
    await act(async () => finishLocate(null))
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBe(inspector)
    await editInspectorTitle(container, "Detached original")
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "row_0", title: "Write RFC" }),
      table.fields[0],
      "Detached original"
    )
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({ data: "Row 1" })
  })

  it("keeps the record and editor mounted through a sort reorder and edits its new index", async () => {
    let rows = [rowAt(0), rowAt(1)]
    const save = createCellEdit()
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: table.table.id,
      offset,
      limit,
      total: 2,
      rows: rows.slice(offset, offset + limit),
    }))
    const render = (reloadToken: number) =>
      act(async () =>
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={loadPage}
            inspectedRowId="row_0"
            reloadToken={reloadToken}
            onCellEdit={save}
          />
        )
      )
    await render(0)
    const inspector = container.querySelector(
      '[aria-label="Record details for Write RFC"]'
    )
    const input = container.querySelector('textarea[aria-label="Title"]')
    rows = [rowAt(1), rowAt(0)]
    await render(1)
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBe(inspector)
    expect(container.querySelector('textarea[aria-label="Title"]')).toBe(input)
    await editInspectorTitle(container, "Sorted original")
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "row_0" }),
      table.fields[0],
      "Sorted original"
    )
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({ data: "Row 1" })
    expect(mocks.props?.getCellContent([0, 1])).toMatchObject({
      data: "Sorted original",
    })
  })

  it.each(["success", "failure"] as const)(
    "rejects a late inspector save %s after selecting another record",
    async (outcome) => {
      const pending = deferredRecord<EidosFileRowMutationResult>()
      const save = vi.fn(() => pending.promise)
      const loadPage = createLoadPage()
      const render = (id: string) =>
        act(async () =>
          root.render(
            <EidosFileGrid
              table={table}
              view={table.views[0]}
              loadPage={loadPage}
              inspectedRowId={id}
              onCellEdit={save}
            />
          )
        )
      await render("row_0")
      await editInspectorTitle(container, "Old save")
      await render("row_1")
      await act(async () => {
        if (outcome === "success")
          pending.resolve({
            tableId: table.table.id,
            row: { ...rowAt(0), title: "Old save" },
            rowCount: table.rowCount,
          })
        else pending.reject(new Error("Old failure"))
      })
      expect(
        container.querySelector('[aria-label="Record details for Row 1"]')
      ).not.toBeNull()
      expect(container.querySelector('[role="alert"]')).toBeNull()
      expect(mocks.props?.getCellContent([0, 1])).toMatchObject({
        data: "Row 1",
      })
    }
  )

  it.each(["success", "failure"] as const)(
    "scopes same-ID records to their source and rejects late save %s",
    async (outcome) => {
      const ownerA = {},
        ownerB = {}
      const oldSave = deferredRecord<EidosFileRowMutationResult>()
      const newRead = deferredRecord<EidosFileRow | null>()
      const newPage = deferredRecord<EidosFileRowPage>()
      const rowA = { ...rowAt(0), title: "Source A" },
        rowB = { ...rowAt(0), title: "Source B" }
      const pageA = vi.fn(async (offset: number, limit: number) => ({
        tableId: table.table.id,
        offset,
        limit,
        total: 1,
        rows: [rowA],
      }))
      const pageB = vi.fn(() => newPage.promise)
      const readB = vi.fn(() => newRead.promise)
      const saveA = vi.fn(() => oldSave.promise),
        saveB = createCellEdit()
      const render = (second: boolean) =>
        act(async () =>
          root.render(
            <EidosFileGrid
              table={table}
              view={table.views[0]}
              recordScope={second ? ownerB : ownerA}
              loadPage={second ? pageB : pageA}
              loadInspectorRow={second ? readB : undefined}
              inspectedRowId="row_0"
              onCellEdit={second ? saveB : saveA}
            />
          )
        )
      await render(false)
      await editInspectorTitle(container, "Old source save")
      await render(true)
      expect(container.textContent).not.toContain("Source A")
      expect(container.textContent).not.toContain("Old source save")
      await act(async () => newRead.resolve(rowB))
      expect(readB).toHaveBeenCalledOnce()
      expect(
        container.querySelector('[aria-label="Record details for Source B"]')
      ).not.toBeNull()
      expect(
        container.querySelector<HTMLButtonElement>(
          '[aria-label="Next record"]'
        )!.disabled
      ).toBe(true)
      await act(async () => {
        if (outcome === "success")
          oldSave.resolve({
            tableId: table.table.id,
            row: { ...rowA, title: "Old source save" },
            rowCount: 1,
          })
        else oldSave.reject(new Error("Old source failure"))
      })
      expect(
        container.querySelector('[aria-label="Record details for Source B"]')
      ).not.toBeNull()
      expect(container.querySelector('[role="alert"]')).toBeNull()
      await editInspectorTitle(container, "New source edit")
      expect(saveB).toHaveBeenCalledWith(
        expect.objectContaining({ _id: "row_0", title: "Source B" }),
        table.fields[0],
        "New source edit"
      )
    }
  )

  it.each(["locate", "load"] as const)(
    "rejects an old %s after rapid A → B → C navigation",
    async (phase) => {
      const old = deferredRecord<number | null>(),
        oldRow = deferredRecord<EidosFileRow | null>(),
        next = deferredRecord<EidosFileRow | null>()
      const locate = vi.fn((id: string) =>
        id === "B" && phase === "locate" ? old.promise : Promise.resolve(null)
      )
      const load = vi.fn((id: string) =>
        id === "B" ? oldRow.promise : next.promise
      )
      const page = createLoadPage()
      const onError = vi.fn()
      const render = (id: string) =>
        act(async () =>
          root.render(
            <EidosFileGrid
              table={table}
              view={table.views[0]}
              loadPage={page}
              locateRow={locate}
              loadInspectorRow={load}
              inspectedRowId={id}
              onCellEdit={createCellEdit()}
              onError={onError}
            />
          )
        )
      await render("row_0")
      const inspector = container.querySelector(
        '[aria-label="Record details for Write RFC"]'
      )
      await render("B")
      await render("C")
      expect(
        container.querySelector('[aria-label="Record details for Write RFC"]')
      ).toBe(inspector)
      await act(async () =>
        next.resolve({ _id: "C", title: "Latest C", done: 0 })
      )
      await act(async () => {
        old.resolve(null)
        if (phase === "load") oldRow.reject(new Error("Old row failed"))
      })
      expect(
        container.querySelector('[aria-label="Record details for Latest C"]')
      ).toBe(inspector)
      expect(onError).not.toHaveBeenCalled()
    }
  )

  it.each(["success", "failure"] as const)(
    "rejects a same-ID old source read %s after the new source is ready",
    async (outcome) => {
      const ownerA = {},
        ownerB = {}
      const old = deferredRecord<EidosFileRow | null>(),
        fresh = deferredRecord<EidosFileRow | null>()
      const page = vi.fn(async (offset: number, limit: number) => ({
        tableId: table.table.id,
        offset,
        limit,
        total: 0,
        rows: [],
      }))
      const locate = vi.fn(async () => null)
      const readA = vi.fn(() => old.promise),
        readB = vi.fn(() => fresh.promise),
        onError = vi.fn()
      const render = (second: boolean) =>
        act(async () =>
          root.render(
            <EidosFileGrid
              table={table}
              view={table.views[0]}
              recordScope={second ? ownerB : ownerA}
              loadPage={page}
              locateRow={locate}
              loadInspectorRow={second ? readB : readA}
              inspectedRowId="same"
              onCellEdit={createCellEdit()}
              onError={onError}
            />
          )
        )
      await render(false)
      await render(true)
      await act(async () =>
        fresh.resolve({ _id: "same", title: "Fresh source", done: 0 })
      )
      await act(async () => {
        if (outcome === "success")
          old.resolve({ _id: "same", title: "Old source", done: 0 })
        else old.reject(new Error("Old source failed"))
      })
      expect(
        container.querySelector(
          '[aria-label="Record details for Fresh source"]'
        )
      ).not.toBeNull()
      expect(container.textContent).not.toContain("Old source")
      expect(onError).not.toHaveBeenCalled()
      expect(readA).toHaveBeenCalledOnce()
      expect(readB).toHaveBeenCalledOnce()
    }
  )

  it("invalidates a record snapshot on table changes even when the source and row ID match", async () => {
    const owner = {}
    const first = table,
      second = { ...table, table: { ...table.table, id: "another-table" } }
    const newRead = deferredRecord<EidosFileRow | null>()
    const oldPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: first.table.id,
      offset,
      limit,
      total: 1,
      rows: [rowAt(0)],
    }))
    const pendingPage = deferredRecord<EidosFileRowPage>(),
      pageB = vi.fn(() => pendingPage.promise),
      readB = vi.fn(() => newRead.promise)
    const render = (next: boolean) =>
      act(async () =>
        root.render(
          <EidosFileGrid
            table={next ? second : first}
            view={table.views[0]}
            recordScope={owner}
            loadPage={next ? pageB : oldPage}
            loadInspectorRow={next ? readB : undefined}
            inspectedRowId="row_0"
            onCellEdit={createCellEdit()}
          />
        )
      )
    await render(false)
    expect(container.textContent).toContain("Write RFC")
    await render(true)
    expect(container.textContent).not.toContain("Write RFC")
    await act(async () =>
      newRead.resolve({ ...rowAt(0), title: "Other table" })
    )
    expect(
      container.querySelector('[aria-label="Record details for Other table"]')
    ).not.toBeNull()
    expect(readB).toHaveBeenCalledOnce()
  })

  it("keeps ready content and exposes Retry for a detached read failure", async () => {
    let rows = [rowAt(0)]
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: table.table.id,
      offset,
      limit,
      total: rows.length,
      rows: rows.slice(offset, offset + limit),
    }))
    const locate = vi.fn(async () => (rows.length ? 0 : null)),
      onError = vi.fn()
    const read = vi
      .fn()
      .mockRejectedValueOnce(new Error("Read failed"))
      .mockResolvedValueOnce({ ...rowAt(0), title: "Recovered original" })
    const render = (reloadToken: number) =>
      act(async () =>
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={loadPage}
            locateRow={() => locate()}
            historyScopeKey="same-query"
            loadInspectorRow={read}
            inspectedRowId="row_0"
            reloadToken={reloadToken}
            onCellEdit={createCellEdit()}
            onError={onError}
          />
        )
      )
    await render(0)
    const inspector = container.querySelector(
        '[aria-label="Record details for Write RFC"]'
      ),
      title = container.querySelector('textarea[aria-label="Title"]')
    rows = []
    await render(1)
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBe(inspector)
    expect(container.querySelector('textarea[aria-label="Title"]')).toBe(title)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Read failed"
    )
    await render(1)
    expect(read).toHaveBeenCalledOnce()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Read failed"
    )
    await act(async () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent === "Retry")!
        .click()
    )
    expect(
      container.querySelector(
        '[aria-label="Record details for Recovered original"]'
      )
    ).toBe(inspector)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("closes a genuinely unavailable record rather than retaining its snapshot indefinitely", async () => {
    let rows = [rowAt(0)]
    const loadPage = vi.fn(async (offset: number, limit: number) => ({
      tableId: table.table.id,
      offset,
      limit,
      total: rows.length,
      rows: rows.slice(offset, offset + limit),
    }))
    const locate = vi.fn(async () => (rows.length ? 0 : null)),
      read = vi.fn(async () => null),
      onError = vi.fn(),
      onClose = vi.fn()
    const render = (reloadToken: number) =>
      act(async () =>
        root.render(
          <EidosFileGrid
            table={table}
            view={table.views[0]}
            loadPage={loadPage}
            locateRow={locate}
            loadInspectorRow={read}
            inspectedRowId="row_0"
            reloadToken={reloadToken}
            onInspectedRowChange={onClose}
            onCellEdit={createCellEdit()}
            onError={onError}
          />
        )
      )
    await render(0)
    rows = []
    await render(1)
    expect(
      container.querySelector('[data-eidos-file-detail-panel="record"]')
    ).toBeNull()
    expect(onClose).toHaveBeenCalledWith(null)
    expect(onError).toHaveBeenCalledOnce()
    expect(read).toHaveBeenCalledOnce()
  })

  it("restores a record on cold load when initial paging is already in flight", async () => {
    let finishPage!: (page: EidosFileRowPage) => void
    const loadPage = vi.fn(
      () =>
        new Promise<EidosFileRowPage>((resolve) => {
          finishPage = resolve
        })
    )
    const locateRow = vi.fn(async () => 1)
    const onInspectedRowChange = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={loadPage}
          locateRow={locateRow}
          inspectedRowId="row_1"
          onInspectedRowChange={onInspectedRowChange}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
        />
      )
    })
    expect(loadPage).toHaveBeenCalledOnce()
    expect(
      container.querySelector('[aria-label="Record details for Row 1"]')
    ).toBeNull()
    await act(async () => {
      finishPage({
        tableId: table.table.id,
        offset: 0,
        limit: 100,
        total: table.rowCount,
        rows: [rowAt(0), rowAt(1)],
      })
    })
    expect(
      container.querySelector('[aria-label="Record details for Row 1"]')
    ).toBeTruthy()
    expect(loadPage).toHaveBeenCalledOnce()
    expect(onInspectedRowChange).not.toHaveBeenCalled()
  })

  it("opens a routed record by ID even when it is outside the current filtered view", async () => {
    const loadInspectorRow = vi.fn(async () => ({
      _id: "outside",
      title: "Outside filter",
      done: 0,
    }))
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={createLoadPage()}
          locateRow={async () => null}
          loadInspectorRow={loadInspectorRow}
          inspectedRowId="outside"
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
        />
      )
    })
    expect(
      container.querySelector(
        '[aria-label="Record details for Outside filter"]'
      )
    ).toBeTruthy()
    expect(loadInspectorRow).toHaveBeenCalledWith("outside")
  })

  it("opens record details and deletes the right-clicked record", async () => {
    const onRequestDeleteRows = vi.fn()
    const onOpenRecordInTab = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={table.views[0]}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onRequestDeleteRows={onRequestDeleteRows}
          onOpenRecordInTab={onOpenRecordInTab}
        />
      )
      await Promise.resolve()
    })

    const openCellMenu = () => {
      act(() => {
        mocks.props?.onCellContextMenu?.([0, 0], {
          bounds: { x: 40, y: 56, width: 180, height: 36 },
          localEventX: 30,
          localEventY: 18,
          preventDefault: vi.fn(),
        } as never)
      })
    }

    openCellMenu()
    const openRecord = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Open record")
    )
    expect(openRecord).toBeTruthy()
    act(() => openRecord?.click())
    expect(
      container.querySelector('[aria-label="Record details for Write RFC"]')
    ).toBeTruthy()
    const openInTab = container.querySelector<HTMLButtonElement>(
      '[aria-label="Open record in tab"]'
    )
    act(() => {
      openInTab?.focus()
      openInTab?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
        })
      )
    })
    expect(
      [...document.body.querySelectorAll('[role="menu"]')].some((candidate) =>
        candidate.textContent?.includes("Delete record")
      )
    ).toBe(false)
    act(() => {
      openInTab?.click()
    })
    expect(onOpenRecordInTab).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "row_0", title: "Write RFC" })
    )

    openCellMenu()
    const deleteRecord = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Delete record")
    )
    expect(deleteRecord).toBeTruthy()
    await act(async () => {
      deleteRecord?.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onRequestDeleteRows).toHaveBeenCalledWith([
      { startIndex: 0, endIndex: 1 },
    ])
  })

  it("hydrates and persists Eidos File view column layout", async () => {
    vi.useFakeTimers()
    const onViewUpdate = vi.fn()
    const view = {
      ...table.views[0],
      properties: {
        fieldWidths: { "0198c72d-82b5-7000-8000-000000000002": 140 },
      },
      orderMap: {
        "0198c72d-82b5-7000-8000-000000000002": 0,
        "0198c72d-82b5-7000-8000-000000000001": 1,
      },
    }
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          view={view}
          loadPage={createLoadPage()}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onViewUpdate={onViewUpdate}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.columns.map((column) => column.title)).toEqual([
      "Done",
      "Title",
    ])
    expect(
      mocks.props && "width" in mocks.props.columns[0]
        ? mocks.props.columns[0].width
        : undefined
    ).toBe(140)

    act(() => {
      mocks.props?.onColumnResize?.(mocks.props.columns[0], 210, 0, 210)
    })
    act(() => {
      vi.advanceTimersByTime(400)
    })
    expect(onViewUpdate).toHaveBeenCalledWith({
      properties: {
        fieldWidths: {
          "0198c72d-82b5-7000-8000-000000000002": 210 / 180,
        },
      },
    })

    act(() => {
      mocks.props?.onColumnMoved?.(0, 1)
    })
    expect(onViewUpdate).toHaveBeenCalledWith({
      orderMap: {
        "0198c72d-82b5-7000-8000-000000000001": 0,
        "0198c72d-82b5-7000-8000-000000000002": 1,
      },
    })
  })

  it("loads only the pages around the visible Grid region", async () => {
    const loadPage = createLoadPage()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
        />
      )
      await Promise.resolve()
    })

    await act(async () => {
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y: 180, width: 2, height: 30 },
        0,
        0,
        {}
      )
      await Promise.resolve()
    })

    expect(loadPage).toHaveBeenCalledWith(100, 100)
    expect(loadPage).toHaveBeenCalledWith(200, 100)
    expect(mocks.props?.getCellContent([0, 180])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Row 180",
    })
  })

  it("does not let neighbor prefetch after slow page reads block the latest visible window", async () => {
    vi.useFakeTimers()
    const largeTable = { ...table, rowCount: 18_952 }
    const pending = new Map<number, (page: EidosFileRowPage) => void>()
    const page = (offset: number): EidosFileRowPage => ({
      tableId: largeTable.table.id,
      offset,
      limit: 100,
      total: largeTable.rowCount,
      rows: Array.from(
        { length: Math.min(100, largeTable.rowCount - offset) },
        (_, index) => rowAt(offset + index)
      ),
    })
    const loadPage = vi.fn(
      (offset: number) =>
        new Promise<EidosFileRowPage>((resolve) => pending.set(offset, resolve))
    )
    const show = async (y: number) =>
      act(async () => {
        mocks.props?.onVisibleRegionChanged?.(
          { x: 0, y, width: 2, height: 10 },
          0,
          0,
          {}
        )
      })
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onCellEdit={createCellEdit(largeTable)}
        />
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(257)
      pending.get(0)?.(page(0))
    })
    await show(18_400)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(521)
      pending.get(18_400)?.(page(18_400))
    })
    expect(mocks.props?.getCellContent([0, 18_400])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Row 18400",
    })
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([0, 18_400])

    await show(18_941)
    expect(loadPage).toHaveBeenLastCalledWith(18_900, 100)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(257)
      pending.get(18_900)?.(page(18_900))
    })
    expect(mocks.props?.getCellContent([0, 18_951])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Row 18951",
    })
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([
      0, 18_400, 18_900,
    ])
  })

  it("keeps neighbor prefetch behind visible pages and a settled latest window", async () => {
    vi.useFakeTimers()
    const largeTable = { ...table, rowCount: 2_500 }
    const loadPage = createLoadPage(largeTable)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onCellEdit={createCellEdit(largeTable)}
        />
      )
    })
    const show = async (y: number) =>
      act(async () => {
        mocks.props?.onVisibleRegionChanged?.(
          { x: 0, y, width: 2, height: 20 },
          0,
          0,
          {}
        )
      })
    await show(195)
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([0, 100, 200])
    await act(async () => vi.advanceTimersByTimeAsync(100))
    await show(1_000)
    expect(loadPage).toHaveBeenLastCalledWith(1_000, 100)
    await act(async () => vi.advanceTimersByTimeAsync(100))
    expect(loadPage).not.toHaveBeenCalledWith(300, 100)
    expect(loadPage).not.toHaveBeenCalledWith(900, 100)
    await show(195)
    await act(async () => vi.advanceTimersByTimeAsync(100))
    expect(loadPage).not.toHaveBeenCalledWith(900, 100)
    expect(loadPage).not.toHaveBeenCalledWith(1_100, 100)
    await act(async () => vi.advanceTimersByTimeAsync(100))
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([
      0, 100, 200, 1_000, 300,
    ])
    await show(1_000)
    await act(async () => vi.advanceTimersByTimeAsync(200))
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([
      0, 100, 200, 1_000, 300, 900, 1_100,
    ])
  })

  it("cancels pending neighbor prefetch when the Grid unmounts", async () => {
    vi.useFakeTimers()
    const largeTable = { ...table, rowCount: 2_500 }
    const loadPage = createLoadPage(largeTable)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onCellEdit={createCellEdit(largeTable)}
        />
      )
    })
    await act(async () => {
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y: 200, width: 2, height: 20 },
        0,
        0,
        {}
      )
    })
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([0, 200])
    await act(async () => root.render(null))
    await act(async () => vi.advanceTimersByTimeAsync(1_000))
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([0, 200])
  })

  it("requires sustained fast reads before restoring neighbor prefetch after a slow source", async () => {
    vi.useFakeTimers()
    const largeTable = { ...table, rowCount: 5_000 }
    const page = createLoadPage(largeTable)
    const loadPage = vi.fn(async (offset: number, limit: number) => {
      await new Promise((resolve) =>
        setTimeout(resolve, offset === 0 ? 257 : 20)
      )
      return page(offset, limit)
    })
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onCellEdit={createCellEdit(largeTable)}
        />
      )
    })
    await act(async () => vi.advanceTimersByTimeAsync(257))
    for (const y of [200, 1_000]) {
      await act(async () => {
        mocks.props?.onVisibleRegionChanged?.(
          { x: 0, y, width: 2, height: 20 },
          0,
          0,
          {}
        )
        await vi.advanceTimersByTimeAsync(1_000)
      })
    }
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([
      0, 200, 1_000,
    ])
    await act(async () => {
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y: 2_000, width: 2, height: 20 },
        0,
        0,
        {}
      )
      await vi.advanceTimersByTimeAsync(30)
    })
    expect(loadPage).toHaveBeenLastCalledWith(2_000, 100)
    await act(async () => vi.advanceTimersByTimeAsync(200))
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([
      0, 200, 1_000, 2_000, 1_900, 2_100,
    ])
  })

  it("retries a required page after failure without starting speculative neighbors", async () => {
    vi.useFakeTimers()
    const largeTable = { ...table, rowCount: 2_500 }
    const page = createLoadPage(largeTable)
    let fail = true
    const onError = vi.fn()
    const loadPage = vi.fn(async (offset: number, limit: number) => {
      if (offset === 200 && fail) {
        fail = false
        throw new Error("Source read failed")
      }
      return page(offset, limit)
    })
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onCellEdit={createCellEdit(largeTable)}
          onError={onError}
        />
      )
    })
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => {
        mocks.props?.onVisibleRegionChanged?.(
          { x: 0, y: 200, width: 2, height: 20 },
          0,
          0,
          {}
        )
        await vi.advanceTimersByTimeAsync(1_000)
      })
    }
    expect(onError).toHaveBeenCalledOnce()
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([0, 200, 200])
    expect(mocks.props?.getCellContent([0, 200])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Row 200",
    })
  })

  it("replays measured page costs without placing slow neighbors ahead of the final viewport", async () => {
    vi.useFakeTimers()
    const largeTable = { ...table, rowCount: 18_952 }
    const page = createLoadPage(largeTable)
    // Source costs and the final-scroll interval come from a body-free manual
    // trace. This deterministic scheduler replay is not a native timing result.
    const costs = new Map([
      [0, 257],
      [18_400, 521],
      [18_300, 273],
      [18_500, 2_207],
      [18_900, 257],
    ])
    const starts = new Map<number, number>()
    const loadPage = vi.fn(async (offset: number, limit: number) => {
      starts.set(offset, performance.now())
      await new Promise((resolve) =>
        setTimeout(resolve, costs.get(offset) ?? 257)
      )
      return page(offset, limit)
    })
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onCellEdit={createCellEdit(largeTable)}
        />
      )
    })
    const show = (y: number) =>
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y, width: 2, height: 10 },
        0,
        0,
        {}
      )
    await act(async () => vi.advanceTimersByTimeAsync(257))
    await act(async () => {
      show(18_400)
      await vi.advanceTimersByTimeAsync(521 + 273 + 531)
    })
    const finalScrollAt = performance.now()
    await act(async () => {
      show(18_941)
      await vi.advanceTimersByTimeAsync(2_500)
    })
    const startDelay = (starts.get(18_900) ?? Infinity) - finalScrollAt
    console.info(
      "GRID_SCHEDULER_REPLAY",
      JSON.stringify({
        notice: "Deterministic fixture; not native latency",
        targetStartDelayMs: startDelay,
        targetSourceMs: costs.get(18_900),
        modeledTargetResponseMs: startDelay + 257,
        offsets: loadPage.mock.calls.map(([offset]) => offset),
      })
    )
    expect(startDelay).toBe(0)
    expect(mocks.props?.getCellContent([0, 18_951])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Row 18951",
    })
  })

  it("lets the latest visible Grid region replace queued page loads", async () => {
    const largeTable = { ...table, rowCount: 2_500 }
    let resolvePage200: ((page: EidosFileRowPage) => void) | undefined
    const page = (offset: number, limit: number): EidosFileRowPage => ({
      tableId: largeTable.table.id,
      offset,
      limit,
      total: largeTable.rowCount,
      rows: Array.from({ length: limit }, (_, index) => rowAt(offset + index)),
    })
    const loadPage = vi.fn((offset: number, limit: number) => {
      if (offset === 0) return Promise.resolve(page(offset, limit))
      return new Promise<EidosFileRowPage>((resolve) => {
        if (offset === 200) resolvePage200 = resolve
      })
    })
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit(largeTable)}
        />
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    await act(async () => {
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y: 200, width: 2, height: 20 },
        0,
        0,
        {}
      )
      await Promise.resolve()
    })
    expect(loadPage).toHaveBeenLastCalledWith(200, 100)

    await act(async () => {
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y: 1_000, width: 2, height: 20 },
        0,
        0,
        {}
      )
      await Promise.resolve()
    })
    expect(loadPage).not.toHaveBeenCalledWith(1_000, 100)
    expect(mocks.props?.getCellContent([0, 1_000])).toMatchObject({
      kind: GridCellKind.Loading,
      skeletonWidth: 96,
      skeletonWidthVariability: 32,
      skeletonHeight: 10,
    })

    await act(async () => {
      resolvePage200?.(page(200, 100))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(loadPage).toHaveBeenCalledWith(1_000, 100)
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([
      0, 200, 1_000,
    ])
  })

  it("bounds a million-row Grid cache and reloads an evicted page", async () => {
    vi.useFakeTimers()
    const largeTable = { ...table, rowCount: 1_000_000 }
    const loadPage = createLoadPage(largeTable)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit(largeTable)}
        />
      )
      await Promise.resolve()
    })

    for (const y of [200, 400, 600, 800, 1_000]) {
      await act(async () => {
        mocks.props?.onVisibleRegionChanged?.(
          { x: 0, y, width: 2, height: 20 },
          0,
          0,
          {}
        )
        await vi.advanceTimersByTimeAsync(200)
      })
    }

    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Loading,
    })

    await act(async () => {
      mocks.props?.onVisibleRegionChanged?.(
        { x: 0, y: 0, width: 2, height: 20 },
        0,
        0,
        {}
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(loadPage.mock.calls.filter(([offset]) => offset === 0)).toHaveLength(
      2
    )
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Write RFC",
    })
  })

  it("keeps an edited page cached while the edit remains undoable", async () => {
    const largeTable = { ...table, rowCount: 1_000_000 }
    const onCellEdit = createCellEdit(largeTable)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={largeTable}
          loadPage={createLoadPage(largeTable)}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: undefined,
      })
    })
    await act(async () => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Write implementation",
        displayData: "Write implementation",
      })
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    for (const y of [200, 400, 600, 800, 1_000]) {
      await act(async () => {
        mocks.props?.onVisibleRegionChanged?.(
          { x: 0, y, width: 2, height: 20 },
          0,
          0,
          {}
        )
        await Promise.resolve()
        await Promise.resolve()
      })
    }

    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Write implementation",
    })

    container.querySelector<HTMLElement>('[data-testid="glide-grid"]')?.focus()
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", metaKey: true })
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onCellEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Write implementation" }),
      table.fields[0],
      "Write RFC"
    )
  })

  it("clears undo history when the Grid query reloads", async () => {
    const onCellEdit = createCellEdit()
    const loadPage = createLoadPage()
    const renderGrid = (reloadToken: number) => (
      <EidosFileGrid
        table={table}
        reloadToken={reloadToken}
        loadPage={loadPage}
        onAddRow={vi.fn()}
        onCellEdit={onCellEdit}
      />
    )
    await act(async () => {
      root.render(renderGrid(0))
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: undefined,
      })
    })
    await act(async () => {
      mocks.props?.onCellEdited?.([0, 0], {
        kind: GridCellKind.Text,
        allowOverlay: true,
        data: "Write implementation",
        displayData: "Write implementation",
      })
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    await act(async () => {
      root.render(renderGrid(1))
      await Promise.resolve()
      await Promise.resolve()
    })
    container.querySelector<HTMLElement>('[data-testid="glide-grid"]')?.focus()
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", metaKey: true })
      )
      await Promise.resolve()
    })

    expect(onCellEdit).toHaveBeenCalledOnce()
    expect(mocks.props?.getCellContent([0, 0])).toMatchObject({
      kind: GridCellKind.Text,
      data: "Write RFC",
    })
  })

  it("selects non-adjacent referenced rows and reveals the first", async () => {
    await act(async () => {
      root.render(
        <ViewRowSelection.Provider
          value={[
            { id: "a", index: 3 },
            { id: "b", index: 180 },
          ]}
        >
          <EidosFileGrid
            table={table}
            loadPage={createLoadPage()}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
          />
        </ViewRowSelection.Provider>
      )
    })
    expect(Array.from(mocks.props!.gridSelection!.rows)).toEqual([3, 180])
    expect(mocks.scrollTo).toHaveBeenCalledWith(0, 3, "vertical", 0, 24)
  })

  it.each(["search", "record"])(
    "scrolls to and highlights a filtered %s target",
    async (mode) => {
      vi.useFakeTimers()
      const loadPage = createLoadPage()
      await act(async () => {
        root.render(
          <EidosFileGrid
            table={table}
            searchResultIndex={mode === "search" ? 180 : null}
            recordFocus={
              mode === "record"
                ? { row: rowAt(180), index: 180, token: 1 }
                : undefined
            }
            loadPage={loadPage}
            onAddRow={vi.fn()}
            onCellEdit={createCellEdit()}
          />
        )
        await Promise.resolve()
      })

      if (mode === "search")
        expect(mocks.scrollTo).toHaveBeenCalledWith(0, 180, "vertical", 0, 24, {
          vAlign: "center",
        })
      else {
        expect(mocks.scrollTo).toHaveBeenCalledWith(0, 180, "vertical", 0, 24)
        expect(mocks.props?.gridSelection?.rows.length ?? 0).toBe(0)
      }
      expect(loadPage).toHaveBeenCalledWith(100, 100)
      await act(async () => vi.advanceTimersByTimeAsync(200))
      expect(loadPage).toHaveBeenCalledWith(200, 100)
      expect(mocks.props?.highlightRegions).toMatchObject([
        {
          color: "rgba(43, 81, 128, 0.14)",
          range: { x: 0, y: 180, width: 2, height: 1 },
        },
      ])
    }
  )

  it("reports compact cross-page row ranges without loading every row", async () => {
    const loadPage = createLoadPage()
    const onSelectedRowsChange = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={table}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onSelectedRowsChange={onSelectedRowsChange}
        />
      )
      await Promise.resolve()
    })

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.fromSingleSelection([90, 210]),
        current: undefined,
      })
    })

    expect(onSelectedRowsChange).toHaveBeenLastCalledWith([
      { startIndex: 90, endIndex: 210 },
    ])
    expect(loadPage).toHaveBeenCalledTimes(1)
  })

  it("imports dropped files into file cells through the Grid edit history", async () => {
    const fileField = {
      ...table.fields[1],
      name: "Files",
      type: "file" as const,
      tableColumnName: "files",
      storageCodec: "json_array" as const,
    }
    const fileTable: EidosFileTableSnapshot = {
      ...table,
      fields: [...table.fields, fileField],
      rowCount: 1,
    }
    const row = {
      ...rowAt(0),
      files: encodeEidosFileAttachmentPaths(["assets/existing.pdf"]),
    }
    const existingEntries = decodeEidosFileValues(row.files)
    const pickedEntries = decodeEidosFileValues(
      encodeEidosFileAttachmentPaths(["assets/picked.pdf"])
    )
    const droppedEntries = decodeEidosFileValues(
      encodeEidosFileAttachmentPaths(["assets/dropped.png"])
    )
    const duplicateExisting: FileEntry = {
      ...existingEntries[0]!,
      id: "0198c6b9-c9a3-7cb9-82d0-dfb39d51c45f",
    }
    const loadPage = vi.fn(async () => ({
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 1,
      rows: [row],
    }))
    const onCellEdit = createCellEdit()
    const onImportFiles = vi.fn().mockResolvedValue(pickedEntries)
    const onImportDroppedFiles = vi
      .fn()
      .mockResolvedValue([duplicateExisting, ...droppedEntries])
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={fileTable}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
          onImportFiles={onImportFiles}
          onImportDroppedFiles={onImportDroppedFiles}
        />
      )
      await Promise.resolve()
    })

    expect(mocks.props?.getCellContent([2, 0])).toMatchObject({
      kind: GridCellKind.Custom,
      data: {
        kind: "eidos-file-file-cell",
        entries: existingEntries,
        onImport: onImportFiles,
      },
    })

    const dropped = new File(["image"], "dropped.png", {
      type: "image/png",
    })
    const transfer = {
      files: [dropped],
      items: [{ kind: "file", type: "image/png" }],
    } as unknown as DataTransfer
    act(() => mocks.props?.onDragOverCell?.([2, 0], transfer))
    expect(mocks.props?.highlightRegions).toMatchObject([
      {
        color: "rgba(43, 81, 128, 0.18)",
        range: { x: 2, y: 0, width: 1, height: 1 },
      },
    ])
    await act(async () => {
      mocks.props?.onDrop?.([2, 0], transfer)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onImportDroppedFiles).toHaveBeenCalledWith([dropped], "drop")
    expect(onCellEdit).toHaveBeenCalledWith(row, fileField, expect.any(String))
    expect(
      decodeEidosFileValues(
        onCellEdit.mock.calls.at(-1)?.[2] as string | undefined
      ).map((entry) => entry.uri)
    ).toEqual(["assets/existing.pdf", "assets/dropped.png"])
  })

  it("imports clipboard image files into the selected attachment cell", async () => {
    const fileField = {
      ...table.fields[1],
      name: "Files",
      type: "file" as const,
      tableColumnName: "files",
      storageCodec: "json_array" as const,
    }
    const fileTable: EidosFileTableSnapshot = {
      ...table,
      fields: [...table.fields, fileField],
      rowCount: 1,
    }
    const row = {
      ...rowAt(0),
      files: encodeEidosFileAttachmentPaths(["assets/existing.pdf"]),
    }
    const droppedEntries = decodeEidosFileValues(
      encodeEidosFileAttachmentPaths(["assets/pasted.png"])
    )
    const loadPage = vi.fn(async () => ({
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 1,
      rows: [row],
    }))
    const onCellEdit = createCellEdit()
    const onImportDroppedFiles = vi.fn().mockResolvedValue(droppedEntries)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={fileTable}
          loadPage={loadPage}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
          onImportDroppedFiles={onImportDroppedFiles}
        />
      )
      await Promise.resolve()
    })

    const dispatchPaste = (file: File, target: EventTarget = document.body) => {
      const pasteEvent = new Event("paste", {
        bubbles: true,
        cancelable: true,
      })
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { files: [file] },
      })
      target.dispatchEvent(pasteEvent)
      return pasteEvent
    }
    const pasted = new File(["image"], "pasted.png", { type: "image/png" })

    // A text cell is selected: clipboard files stay untouched.
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [0, 0],
          range: { x: 0, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    expect(dispatchPaste(pasted).defaultPrevented).toBe(false)
    expect(onImportDroppedFiles).not.toHaveBeenCalled()

    // The attachment cell is selected: pasted files import and persist.
    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [2, 0],
          range: { x: 2, y: 0, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    const handledPaste = dispatchPaste(pasted)
    expect(handledPaste.defaultPrevented).toBe(true)
    expect(onImportDroppedFiles).toHaveBeenCalledWith([pasted], "paste")
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onCellEdit).toHaveBeenCalledWith(row, fileField, expect.any(String))
    expect(
      decodeEidosFileValues(
        onCellEdit.mock.calls.at(-1)?.[2] as string | undefined
      ).map((entry) => entry.uri)
    ).toEqual(["assets/existing.pdf", "assets/pasted.png"])

    // Pasting into an unrelated editor must not retarget the selected cell.
    const unrelatedInput = document.createElement("input")
    document.body.appendChild(unrelatedInput)
    const unrelatedPaste = dispatchPaste(pasted, unrelatedInput)
    expect(unrelatedPaste.defaultPrevented).toBe(false)
    expect(onImportDroppedFiles).toHaveBeenCalledTimes(1)
    unrelatedInput.remove()
  })

  it.each([0, 1, 2])(
    "offers direct opening only for a single read-only attachment (%i entries)",
    async (count) => {
      const entry: FileEntry = {
        id: ADA_ID,
        mediaType: "video/mp4",
        name: "movie.mp4",
        size: "536870912",
        uri: "movie.mp4",
      }
      const entries = [
        entry,
        { ...entry, id: GRACE_ID, name: "other.mp4", uri: "other.mp4" },
      ].slice(0, count)
      const fileTable: EidosFileTableSnapshot = {
        ...table,
        fields: [
          {
            ...table.fields[0],
            type: "file",
            tableColumnName: "files",
            writable: false,
            storageCodec: "json_array",
          },
        ],
        rowCount: 1,
      }
      const lease = {
        leaseId: "file-open",
        entryId: entry.id,
        purpose: "preview",
        mediaType: entry.mediaType,
        name: entry.name,
        size: entry.size,
        expiresAt: "2099-01-01T00:00:00.000Z",
        resourceToken: "host-file",
      }
      const resolveAsset = vi.fn(async () => lease)
      const releaseAsset = vi.fn(async () => undefined)
      const activate = vi.fn(async () => undefined)
      const session = {
        services: { resolveAsset, releaseAsset },
        serviceCapabilities: { canUseAssets: true },
        localAssetOpenBytesMax: String(Number.MAX_SAFE_INTEGER),
        state: {
          sessionId: "session-1",
          phase: "ready-clean",
          capabilities: { assetReadSchemes: ["relative"] },
          limits: {
            assetPreviewBytesMax: "1048576",
            concurrentAssetLeasesMax: 8,
          },
        },
      }
      await act(async () => {
        root.render(
          <EidosFileUIProvider
            assetSession={session as never}
            assetPresenter={{ renderImage: () => null, activate }}
          >
            <EidosFileGrid
              table={fileTable}
              loadPage={async (offset, limit) => ({
                tableId: "tasks",
                offset,
                limit,
                total: 1,
                rows: [{ _id: ADA_ID, files: encodeEidosFileValues(entries) }],
              })}
              onCellEdit={createCellEdit()}
            />
          </EidosFileUIProvider>
        )
        await Promise.resolve()
      })
      act(() =>
        mocks.props?.onCellContextMenu?.([0, 0], {
          preventDefault: vi.fn(),
          bounds: { x: 0, y: 0, width: 100, height: 32 },
          localEventX: 5,
          localEventY: 5,
        } as never)
      )
      const openFile = Array.from(
        document.body.querySelectorAll("button")
      ).find((button) => button.textContent === "Open file")
      expect(Boolean(openFile)).toBe(count === 1)
      expect(resolveAsset).not.toHaveBeenCalled()
      if (openFile) {
        await act(async () => openFile.click())
        expect(resolveAsset).toHaveBeenCalledWith(
          { sessionId: "session-1", entryId: entry.id, purpose: "preview" },
          expect.any(Object)
        )
        expect(activate).toHaveBeenCalledWith(
          { sessionId: "session-1", lease, action: "open" },
          expect.any(Object)
        )
        expect(releaseAsset).toHaveBeenCalledOnce()
      }
    }
  )

  it("keeps loaded attachment thumbnails across equivalent page loader updates", async () => {
    const fileField = {
      ...table.fields[1],
      name: "Files",
      type: "file" as const,
      tableColumnName: "files",
      storageCodec: "json_array" as const,
    }
    const fileTable: EidosFileTableSnapshot = {
      ...table,
      fields: [...table.fields, fileField],
      rowCount: 1,
    }
    const entry: FileEntry = {
      id: "0198c6b9-c9a3-7cb9-82d0-dfb39d51c45e",
      mediaType: "image/png",
      name: "cover.png",
      size: "12",
      uri: "assets/cover.png",
    }
    const row = {
      ...rowAt(0),
      files: encodeEidosFileValues([entry]),
    }
    const lease = {
      leaseId: "lease-1",
      entryId: entry.id,
      purpose: "thumbnail" as const,
      mediaType: entry.mediaType,
      name: entry.name,
      size: entry.size,
      expiresAt: "2099-01-01T00:00:00.000Z",
      resourceToken: "blob:host/lease-1",
    }
    const resolveAsset = vi.fn(async () => lease)
    const releaseAsset = vi.fn(async () => undefined)
    const source = { height: 32, width: 32 } as unknown as CanvasImageSource
    const loadImage = vi.fn(async () => source)
    const assetPresenter = { loadImage }
    const assetSession = {
      services: { resolveAsset, releaseAsset },
      serviceCapabilities: { canUseAssets: true },
      state: {
        sessionId: "session-1",
        phase: "ready-clean",
        capabilities: { assetReadSchemes: ["relative"] },
        limits: {
          assetPreviewBytesMax: "1048576",
          concurrentAssetLeasesMax: 8,
        },
      },
    }
    const page = () => ({
      tableId: "tasks",
      offset: 0,
      limit: 100,
      total: 1,
      rows: [row],
    })
    const renderGrid = async (
      loadPage: (offset: number, limit: number) => Promise<EidosFileRowPage>
    ) => {
      await act(async () => {
        root.render(
          <EidosFileUIProvider
            assetSession={assetSession as never}
            assetPresenter={assetPresenter as never}
          >
            <EidosFileGrid
              table={fileTable}
              loadPage={loadPage}
              onAddRow={vi.fn()}
              onCellEdit={createCellEdit()}
            />
          </EidosFileUIProvider>
        )
        await Promise.resolve()
        await Promise.resolve()
      })
    }

    await renderGrid(vi.fn(async () => page()))
    mocks.props?.getCellContent([2, 0])
    await vi.waitFor(() => expect(resolveAsset).toHaveBeenCalledOnce())
    await vi.waitFor(() =>
      expect(mocks.props?.getCellContent([2, 0])).toMatchObject({
        data: { thumbnails: [source] },
      })
    )

    await renderGrid(vi.fn(async () => page()))

    expect(mocks.props?.getCellContent([2, 0])).toMatchObject({
      data: { thumbnails: [source] },
    })
    expect(resolveAsset).toHaveBeenCalledOnce()
    expect(releaseAsset).toHaveBeenCalledOnce()
  })

  it("hydrates relation cells and delegates target record search", async () => {
    const relationField = {
      ...table.fields[1],
      name: "Owners",
      type: "relation" as const,
      tableColumnName: "owners",
      storageCodec: "relation" as const,
      valueKind: "relation" as const,
      property: {
        targetTableId: "people",
        targetField: "title",
        multiple: true,
      },
    }
    const relationTable: EidosFileTableSnapshot = {
      ...table,
      fields: [table.fields[0], relationField],
      rowCount: 1,
    }
    const row = {
      ...rowAt(0),
      owners: JSON.stringify([ADA_ID]),
      owners__display: JSON.stringify([{ id: ADA_ID, title: "Ada Lovelace" }]),
    }
    const onSearchRelation = vi
      .fn()
      .mockResolvedValue([{ id: GRACE_ID, title: "Grace Hopper" }])
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={relationTable}
          loadPage={vi.fn().mockResolvedValue({
            tableId: "tasks",
            offset: 0,
            limit: 100,
            total: 1,
            rows: [row],
          })}
          onAddRow={vi.fn()}
          onCellEdit={createCellEdit()}
          onSearchRelation={onSearchRelation}
        />
      )
      await Promise.resolve()
    })

    const cell = mocks.props?.getCellContent([1, 0])
    expect(cell).toMatchObject({
      kind: GridCellKind.Custom,
      data: {
        kind: "eidos-file-relation-cell",
        values: [{ id: ADA_ID, title: "Ada Lovelace" }],
      },
    })
    if (
      cell?.kind === GridCellKind.Custom &&
      "onSearch" in cell.data &&
      typeof cell.data.onSearch === "function"
    ) {
      await cell.data.onSearch("Grace")
    }
    expect(onSearchRelation).toHaveBeenCalledWith(relationField, "Grace")
  })

  it("persists a Relation value pasted within its Grid column", async () => {
    const relationField = {
      ...table.fields[1],
      name: "Owners",
      type: "relation" as const,
      tableColumnName: "owners",
      storageCodec: "relation" as const,
      valueKind: "relation" as const,
      property: {
        targetTableId: "people",
        targetField: "title",
        multiple: true,
      },
    }
    const relationTable: EidosFileTableSnapshot = {
      ...table,
      fields: [table.fields[0], relationField],
      rowCount: 2,
    }
    const sourceRow = {
      ...rowAt(0),
      owners: JSON.stringify([ADA_ID]),
      owners__display: JSON.stringify([{ id: ADA_ID, title: "Ada Lovelace" }]),
    }
    const targetRow = { ...rowAt(1), owners: JSON.stringify([]) }
    const onCellEdit = createCellEdit(relationTable)
    await act(async () => {
      root.render(
        <EidosFileGrid
          table={relationTable}
          loadPage={vi.fn().mockResolvedValue({
            tableId: "tasks",
            offset: 0,
            limit: 100,
            total: 2,
            rows: [sourceRow, targetRow],
          })}
          onAddRow={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
      await Promise.resolve()
    })

    const sourceCell = mocks.props?.getCellContent([1, 0])
    const targetCell = mocks.props?.getCellContent([1, 1])
    if (
      sourceCell?.kind !== GridCellKind.Custom ||
      targetCell?.kind !== GridCellKind.Custom
    ) {
      throw new Error("Expected Relation custom cells")
    }
    const pastedData = EidosFileRelationCellRenderer.onPaste?.(
      sourceCell.copyData,
      targetCell.data as EidosFileRelationCell["data"]
    )
    if (!pastedData) throw new Error("Expected Relation paste data")

    act(() => {
      mocks.props?.onGridSelectionChange?.({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell: [1, 1],
          range: { x: 1, y: 1, width: 1, height: 1 },
          rangeStack: [],
        },
      })
    })
    await act(async () => {
      mocks.props?.onCellsEdited?.([
        {
          location: [1, 1],
          value: { ...targetCell, data: pastedData },
        },
      ])
      await Promise.resolve()
    })

    expect(onCellEdit).toHaveBeenCalledWith(
      targetRow,
      relationField,
      JSON.stringify([ADA_ID])
    )

    onCellEdit.mockClear()
    container.querySelector<HTMLElement>('[data-testid="glide-grid"]')?.focus()
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", metaKey: true })
      )
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onCellEdit).toHaveBeenCalledWith(
      { ...targetRow, owners: JSON.stringify([ADA_ID]) },
      relationField,
      JSON.stringify([])
    )
  })
})
