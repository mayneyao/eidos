import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import type { EidosFileFieldInfo } from "@eidos.space/eidos-file"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { EidosFileUIProvider } from "../context"
import type { EidosFileEditorDataSource } from "../data-source"
import type { EidosFileViewRendererProps } from "../eidos-file-editor-view"
import type * as KanbanModule from "../eidos-file-kanban-view"
import { eidosFileKanbanPlugin } from "./kanban"

vi.mock("../eidos-file-kanban-view", async (original) => ({
  ...(await original<typeof KanbanModule>()),
  EidosFileKanbanView: ({
    onMoveCards,
    reloadToken,
  }: {
    onMoveCards?: (
      ids: string[],
      changedIds: string[],
      field: EidosFileFieldInfo,
      value: string | null
    ) => Promise<void>
    reloadToken: number
  }) => (
    <>
      <output data-reload-token={reloadToken} />
      <button
        onClick={() =>
          void onMoveCards?.(
            ["row-a"],
            ["row-a"],
            {
              id: "field-a",
              name: "Status",
              tableColumnName: "status",
              type: "select",
            } as EidosFileFieldInfo,
            "done"
          )
        }
      >
        Move selected records
      </button>
    </>
  ),
}))

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it("keeps the Kanban reload token stable after an optimistic batch move", async () => {
  const updateRows = vi.fn(
    async (
      tableId: string,
      updates: Array<{
        rowId: string
        fields: Record<string, string | null>
      }>
    ) => ({
      tableId,
      before: updates.map(({ rowId }) => ({ _id: rowId })),
      results: updates.map(({ rowId, fields }) => ({
        tableId,
        row: { _id: rowId, ...fields },
        rowCount: updates.length,
        revision: 1,
      })),
      rows: updates.map(({ rowId, fields }) => ({
        _id: rowId,
        ...fields,
      })),
      rowCount: updates.length,
      revision: 1,
    })
  )
  const source = {
    getGroupCounts: vi.fn(),
    getPage: vi.fn(),
    updateRows,
  } as unknown as EidosFileEditorDataSource
  const onSnapshot = vi.fn()
  const Renderer = eidosFileKanbanPlugin.views![0]!.renderer
  const props = {
    table: { table: { id: "table-a" }, fields: [] },
    view: {
      id: "view-a",
      type: "kanban",
      properties: { groupField: "field-a" },
      sorts: [],
    },
    source,
    query: {},
    reloadToken: 17,
    capabilities: { read: true, mutate: true },
    onSnapshot,
  } as unknown as EidosFileViewRendererProps

  await act(async () =>
    root.render(
      <EidosFileUIProvider>
        <Renderer {...props} />
      </EidosFileUIProvider>
    )
  )

  const output = host.querySelector("output")!
  expect(output.getAttribute("data-reload-token")).toBe("17")

  await act(async () => host.querySelector("button")!.click())

  expect(updateRows).toHaveBeenCalledTimes(1)
  expect(output.getAttribute("data-reload-token")).toBe("17")
  expect(onSnapshot).not.toHaveBeenCalled()
})
