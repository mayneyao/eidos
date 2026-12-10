// @vitest-environment jsdom

import { act, isValidElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  EidosFileViewRowPlacement,
} from "@eidos.space/eidos-file"
import {
  CompactSelection,
  type DataEditorProps,
  type GridSelection,
} from "@glideapps/glide-data-grid"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EidosFileUIProvider } from "./context"
import { EidosFileGrid } from "./eidos-file-grid"

const mocks = vi.hoisted(() => ({
  props: null as DataEditorProps | null,
  scrollTo: vi.fn(),
  updateCells: vi.fn(),
  focus: vi.fn(),
}))

vi.mock("@glideapps/glide-data-grid", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  const React = await import("react")
  return {
    ...actual,
    default: React.forwardRef((props: DataEditorProps, ref) => {
      mocks.props = props
      React.useImperativeHandle(ref, () => ({
        appendRow: vi.fn(),
        scrollTo: mocks.scrollTo,
        updateCells: mocks.updateCells,
        focus: mocks.focus,
        getBounds: vi.fn(() => ({ x: 0, y: 32, width: 100, height: 32 })),
      }))
      return <div data-testid="glide-grid" tabIndex={-1} />
    }),
  }
})

vi.mock("./cells/select-cell", () => ({ default: {} }))
vi.mock("./cells/multi-select-cell", () => ({ default: {} }))

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const TABLE_ID = "0198c72d-82b5-7000-8000-000000000001"
const VIEW_ID = "0198c72d-82b5-7000-8000-000000000002"
const FIELD_ID = "0198c72d-82b5-7000-8000-000000000003"
const ROW_A = "0198c72d-82b5-7000-8000-000000000101"
const ROW_B = "0198c72d-82b5-7000-8000-000000000102"
const ROW_C = "0198c72d-82b5-7000-8000-000000000103"

const titleField: EidosFileFieldInfo = {
  id: FIELD_ID,
  tableId: TABLE_ID,
  tableName: "Tasks",
  name: "Title",
  tableColumnName: "Title",
  type: "text",
  property: null,
  storageCodec: "scalar",
  valueKind: "source",
  isHidden: false,
  isDerived: false,
  sourceTableColumnName: null,
  dependsOn: null,
}

const gridView: EidosFileViewInfo = {
  id: VIEW_ID,
  tableId: TABLE_ID,
  name: "All",
  type: "grid",
  query: "",
  properties: null,
  filter: null,
  sorts: [],
  orderMap: null,
  hiddenFields: [],
  position: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}

const tableSnapshot: EidosFileTableSnapshot = {
  viewRowOrderVersion: 1,
  table: {
    id: TABLE_ID,
    name: "Tasks",
    rawTableName: "Tasks",
    physicalName: "Tasks",
    position: 0,
    icon: null,
    description: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  fields: [titleField],
  views: [gridView],
  rowCount: 3,
}

function cellSelection(col: number, row: number): GridSelection {
  return {
    columns: CompactSelection.empty(),
    rows: CompactSelection.empty(),
    current: {
      cell: [col, row],
      range: { x: col, y: row, width: 1, height: 1 },
      rangeStack: [],
    },
  }
}

describe("EidosFileGrid Alt+ArrowUp / Alt+ArrowDown manual row reorder", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    mocks.props = null
    mocks.scrollTo.mockClear()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  })

  it("moves the focused row consecutively with Alt+ArrowUp/Down and follows selection", async () => {
    let rows: EidosFileRow[] = [
      { _id: ROW_A, Title: "A" },
      { _id: ROW_B, Title: "B" },
      { _id: ROW_C, Title: "C" },
    ]
    const loadPage = vi.fn(async () => ({
      tableId: TABLE_ID,
      offset: 0,
      limit: 50,
      total: rows.length,
      rows: rows.map((row) => ({ ...row })),
    }))
    const reorderCalls: Array<{
      rowIds: string[]
      placement: EidosFileViewRowPlacement
    }> = []
    const onAddRow = vi.fn()
    let finishMove!: () => void
    const firstMove = new Promise<void>((resolve) => {
      finishMove = resolve
    })
    const onRequestReorderRows = vi.fn(
      async (rowIds: string[], placement: EidosFileViewRowPlacement) => {
        reorderCalls.push({ rowIds, placement })
        if (reorderCalls.length === 1) await firstMove
        const movedId = rowIds[0]!
        const moved = rows.find((r) => String(r._id) === movedId)!
        const rest = rows.filter((r) => String(r._id) !== movedId)
        if (placement.position === "before") {
          const idx = rest.findIndex(
            (r) => String(r._id) === placement.anchorRowId
          )
          rest.splice(idx, 0, moved)
        } else if (placement.position === "after") {
          const idx = rest.findIndex(
            (r) => String(r._id) === placement.anchorRowId
          )
          rest.splice(idx + 1, 0, moved)
        }
        rows = rest
        return { changed: true }
      }
    )

    await act(async () => {
      root.render(
        <EidosFileUIProvider>
          <EidosFileGrid
            table={tableSnapshot}
            view={gridView}
            loadPage={loadPage}
            onCellEdit={vi.fn()}
            onAddField={vi.fn()}
            onAddRow={onAddRow}
            onRequestReorderRows={onRequestReorderRows}
          />
        </EidosFileUIProvider>
      )
    })
    await act(async () => {
      await vi.waitFor(() => expect(loadPage).toHaveBeenCalled())
    })

    // Focus row index 2 (ROW_C)
    await act(async () => {
      mocks.props?.onGridSelectionChange?.(cellSelection(0, 2))
    })
    const surface = container.querySelector(
      '[data-testid="glide-grid"]'
    ) as HTMLDivElement
    expect(surface).not.toBeNull()
    surface.focus()

    // 1st Alt+ArrowUp: moves ROW_C from index 2 -> 1 (before ROW_B)
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          altKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
      await vi.waitFor(() => expect(reorderCalls).toHaveLength(1))
    })
    expect(reorderCalls[0]).toEqual({
      rowIds: [ROW_C],
      placement: { position: "before", anchorRowId: ROW_B },
    })
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([0, 1])
    // Glide derives scroll extents from both the trailing row and the header accessory.
    expect(mocks.props?.onRowAppended).toBeTypeOf("function")
    await mocks.props?.onRowAppended?.()
    expect(onAddRow).not.toHaveBeenCalled()
    const accessory = mocks.props?.rightElement
    expect(
      isValidElement<{ disabled: boolean }>(accessory) && accessory.props.disabled
    ).toBe(true)
    expect(mocks.props?.onRowMoved).toBeTypeOf("function")
    await act(async () => {
      finishMove()
    })

    // 2nd consecutive Alt+ArrowUp: MUST keep moving ROW_C from index 1 -> 0 (before ROW_A)
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          altKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
      await vi.waitFor(() => expect(reorderCalls).toHaveLength(2))
    })
    expect(reorderCalls[1]).toEqual({
      rowIds: [ROW_C],
      placement: { position: "before", anchorRowId: ROW_A },
    })
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([0, 0])

    // Boundary check at index 0: another Alt+ArrowUp does not trigger reorder
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          altKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    })
    expect(reorderCalls).toHaveLength(2)

    // Alt+ArrowDown: moves ROW_C from index 0 -> 1 (after ROW_A)
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          altKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
      await vi.waitFor(() => expect(reorderCalls).toHaveLength(3))
    })
    expect(reorderCalls[2]).toEqual({
      rowIds: [ROW_C],
      placement: { position: "after", anchorRowId: ROW_A },
    })
    expect(mocks.props?.gridSelection?.current?.cell).toEqual([0, 1])

    // Suppression when editing inside an <input>
    const input = document.createElement("input")
    surface.appendChild(input)
    input.focus()
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          altKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    })
    expect(reorderCalls).toHaveLength(3)
    input.remove()
  })
})
