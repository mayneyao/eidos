// @vitest-environment jsdom

import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import type {
  EidosFileDataSource,
  EidosFileFieldInfo,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { EidosFileDataGrid } from "./eidos-file-data-grid"
import type { EidosFileGridProps } from "./eidos-file-grid"
import { EidosFileCellMenu, type EidosFileCellMenuState } from "./eidos-file-grid-menus"

const captured = vi.hoisted(() => ({
  gridProps: null as Partial<EidosFileGridProps> | null,
}))

vi.mock("./eidos-file-grid", () => ({
  EidosFileGrid: (props: EidosFileGridProps) => {
    captured.gridProps = props
    return <div data-testid="mock-grid" />
  },
}))

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const TABLE_ID = "0198c72d-82b5-7000-8000-000000000010"
const VIEW_ID = "0198c72d-82b5-7000-8000-000000000020"
const FIELD_ID = "0198c72d-82b5-7000-8000-000000000030"
const ROW_A = "0198c72d-82b5-7000-8000-000000000101"
const ROW_B = "0198c72d-82b5-7000-8000-000000000102"

const titleField: EidosFileFieldInfo = {
  id: FIELD_ID,
  tableId: TABLE_ID,
  name: "Title",
  type: "text",
  tableName: "Tasks",
  tableColumnName: "Title",
  property: null,
  storageCodec: "scalar",
  valueKind: "source",
  isHidden: false,
  isDerived: false,
  sourceTableColumnName: null,
  dependsOn: null,
}

const baseView: EidosFileViewInfo = {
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

const baseTable: EidosFileTableSnapshot = {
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
  views: [baseView],
  rowCount: 2,
}

function makeSource(): EidosFileDataSource {
  return {
    getSnapshot: vi.fn(),
    getPage: vi.fn(async () => ({
      tableId: TABLE_ID,
      offset: 0,
      limit: 50,
      total: 2,
      rows: [
        { _id: ROW_A, Title: "A" },
        { _id: ROW_B, Title: "B" },
      ],
    })),
    calculateColumnStats: vi.fn(async () => []),
    insertRow: vi.fn(async () => ({
      tableId: TABLE_ID,
      row: { _id: "0198c72d-82b5-7000-8000-000000000103", Title: "" },
      rowCount: 3,
    })),
    updateRow: vi.fn(),
    deleteRowRanges: vi.fn(),
    deleteRows: vi.fn(),
    revertRowMutation: vi.fn(async () => ({
      tableId: TABLE_ID,
      rowCount: 2,
      revision: 3n,
      undoToken: "redo-token",
    })),
    reorderViewRows: vi.fn(async () => ({
      tableId: TABLE_ID,
      viewId: VIEW_ID,
      revision: 2n,
      changed: true,
      affectedRowIds: [ROW_B],
      undoToken: "undo-token",
    })),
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
}

describe("EidosFileDataGrid manual view row ordering wiring", () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    captured.gridProps = null
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it("enables reorder/insert-at props and manualOrderViewId only when unsorted, writable, and supported", async () => {
    const source = makeSource()

    // 1. Unsorted + writable + viewRowOrderVersion=1 -> enabled
    await act(async () => {
      root.render(
        <EidosFileDataGrid source={source} table={baseTable} view={baseView} />
      )
    })
    expect(captured.gridProps?.onRequestReorderRows).toBeTypeOf("function")
    expect(captured.gridProps?.onInsertRowAt).toBeTypeOf("function")

    // Trigger loadPage and verify manualOrderViewId is included
    await captured.gridProps!.loadPage!(0, 50)
    expect(source.getPage).toHaveBeenLastCalledWith(
      TABLE_ID,
      0,
      50,
      { manualOrderViewId: VIEW_ID },
      2
    )

    // Trigger reorder and undo command
    const reorderResult = await captured.gridProps!.onRequestReorderRows!(
      [ROW_B],
      { position: "before", anchorRowId: ROW_A }
    )
    expect(source.reorderViewRows).toHaveBeenCalledWith(VIEW_ID, [ROW_B], {
      position: "before",
      anchorRowId: ROW_A,
    })
    expect(reorderResult?.undo?.rowCountDelta).toBe(0)
    await reorderResult!.undo!.apply()
    expect(source.revertRowMutation).toHaveBeenCalledWith(
      TABLE_ID,
      "undo-token"
    )

    // Trigger insertRowAt -> passes viewId + single-side anchor placement
    await captured.gridProps!.onInsertRowAt!({
      position: "after",
      anchorRowId: ROW_A,
    })
    expect(source.insertRow).toHaveBeenLastCalledWith(
      TABLE_ID,
      {},
      expect.anything(),
      { manualOrderViewId: VIEW_ID },
      { viewId: VIEW_ID, position: "after", anchorRowId: ROW_A }
    )

    // 2. Sorted view -> disables manual reorder & omits manualOrderViewId
    const sortedView: EidosFileViewInfo = {
      ...baseView,
      sorts: [{ field: FIELD_ID, direction: "asc" }],
    }
    await act(async () => {
      root.render(
        <EidosFileDataGrid
          source={source}
          table={baseTable}
          view={sortedView}
        />
      )
    })
    expect(captured.gridProps?.onRequestReorderRows).toBeUndefined()
    expect(captured.gridProps?.onInsertRowAt).toBeUndefined()

    // 3. Disabled (read-only) -> disables manual reorder
    await act(async () => {
      root.render(
        <EidosFileDataGrid
          source={source}
          table={baseTable}
          view={baseView}
          disabled
        />
      )
    })
    expect(captured.gridProps?.onRequestReorderRows).toBeUndefined()
    expect(captured.gridProps?.onInsertRowAt).toBeUndefined()
  })

  it("renders Insert row above/below and Move up/down actions in EidosFileCellMenu", async () => {
    const onInsertRowAbove = vi.fn()
    const onInsertRowBelow = vi.fn()
    const onMoveRowUp = vi.fn()
    const onMoveRowDown = vi.fn()
    const menuState: EidosFileCellMenuState = {
      bounds: { x: 0, y: 0, width: 100, height: 32 },
      field: titleField,
      fieldIndex: 0,
      point: { x: 10, y: 10 },
      row: { _id: ROW_B, Title: "B" },
      rowIndex: 1,
      rowRanges: [{ startIndex: 1, endIndex: 1 }],
    }

    await act(async () => {
      root.render(
        <EidosFileCellMenu
          state={menuState}
          open
          selectionCount={1}
          cellText="B"
          canDelete
          canInsertRow
          canMoveUp
          canMoveDown={false}
          onOpenChange={() => {}}
          onOpenRecord={() => {}}
          onCopyCell={() => {}}
          onCopyRecordId={() => {}}
          onInsertRowAbove={onInsertRowAbove}
          onInsertRowBelow={onInsertRowBelow}
          onMoveRowUp={onMoveRowUp}
          onMoveRowDown={onMoveRowDown}
          onDeleteRows={() => {}}
        />
      )
    })

    const buttons = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    )
    const findItem = (label: string) =>
      buttons.find((button) => button.textContent?.includes(label))

    const insertAbove = findItem("Insert row above")
    const insertBelow = findItem("Insert row below")
    const moveUp = findItem("Move up")
    const moveDown = findItem("Move down")

    expect(insertAbove).toBeTruthy()
    expect(insertBelow).toBeTruthy()
    expect(moveUp?.disabled).toBe(false)
    expect(moveDown?.disabled).toBe(true)

    await act(async () => {
      insertAbove!.click()
      insertBelow!.click()
      moveUp!.click()
    })
    expect(onInsertRowAbove).toHaveBeenCalledWith(menuState)
    expect(onInsertRowBelow).toHaveBeenCalledWith(menuState)
    expect(onMoveRowUp).toHaveBeenCalledWith(menuState)
  })
})
