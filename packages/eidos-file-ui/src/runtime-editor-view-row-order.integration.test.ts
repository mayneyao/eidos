// @vitest-environment node
import { expect, it, vi } from "vitest"
import { Runtime } from "@eidos.space/eidos-file"
import { createTestWasmConnection } from "../../eidos-file/src/sqlite-wasm-test-helper"
import { EidosRuntimeEditorDataSource } from "./runtime-editor-data-source"

function makeEnv() {
  let tick = Date.parse("2026-11-20T10:00:00.000Z")
  return {
    clock: {
      nowInstant: () => {
        tick += 1000
        return new Date(tick).toISOString()
      },
      nowMilliseconds: () => performance.now(),
    },
    entropy: {
      randomBytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)),
    },
  }
}

it("exposes view-level manual row ordering, placement create, and undo/redo through RuntimeEditorDataSource", async () => {
  const port = await createTestWasmConnection()
  const { service } = await Runtime.create(
    port,
    makeEnv(),
    { title: "Editor View Row Order" },
    {
      cancellation: { cancelled: () => false, onCancel: () => () => undefined },
    }
  )
  const source = new EidosRuntimeEditorDataSource(service, "synthetic.eidos")
  try {
    await source.initialize()
    const snapshot = await source.createTable({
      name: "Tasks",
      fields: [
        { name: "Title", type: "text" },
        { name: "Rank", type: "integer" },
      ],
    })
    const table = snapshot.tables[0]!
    expect(table.viewRowOrderVersion).toBe(1)
    const viewId = table.views[0]!.id
    const titleField = table.fields.find((f) => f.name === "Title")!
    const rankField = table.fields.find((f) => f.name === "Rank")!

    const rA = await source.insertRow(table.table.id, {
      [titleField.id!]: "A",
      [rankField.id!]: 1,
    })
    const rB = await source.insertRow(table.table.id, {
      [titleField.id!]: "B",
      [rankField.id!]: 2,
    })
    const rC = await source.insertRow(table.table.id, {
      [titleField.id!]: "C",
      [rankField.id!]: 3,
    })
    const [idA, idB, idC] = [
      String(rA.row._id),
      String(rB.row._id),
      String(rC.row._id),
    ]

    const titles = async (query: Parameters<typeof source.getPage>[3]) => {
      const page = await source.getPage(table.table.id, 0, 20, query)
      return page.rows.map((r) => String(r[titleField.tableColumnName]))
    }

    // Reorder C before A
    const reordered = await source.reorderViewRows(viewId, [idC], {
      position: "before",
      anchorRowId: idA,
    })
    expect(reordered.changed).toBe(true)
    expect(reordered.undoToken).toBeTruthy()
    expect(await titles({ manualOrderViewId: viewId })).toEqual(["C", "A", "B"])

    // getRowIndex & getRecordNeighbors follow manual order
    expect(
      await source.getRowIndex(table.table.id, idC, {
        manualOrderViewId: viewId,
      })
    ).toBe(0)
    expect(
      await source.getRecordNeighbors(table.table.id, idA, {
        manualOrderViewId: viewId,
      })
    ).toEqual({ found: true, previousId: idC, nextId: idB })

    // Explicit sorts ignore manual order; clearing restores it
    expect(
      await titles({
        manualOrderViewId: viewId,
        sorts: [{ field: rankField.id!, direction: "asc" }],
      })
    ).toEqual(["A", "B", "C"])
    expect(await titles({ manualOrderViewId: viewId })).toEqual(["C", "A", "B"])

    // Insert row above B via placement
    await source.insertRow(
      table.table.id,
      { [titleField.id!]: "X", [rankField.id!]: 4 },
      undefined,
      { manualOrderViewId: viewId },
      { viewId, position: "before", anchorRowId: idB }
    )
    expect(await titles({ manualOrderViewId: viewId })).toEqual([
      "C",
      "A",
      "X",
      "B",
    ])

    // Undo and redo a reorder via revertRowMutation
    const movedDown = await source.reorderViewRows(viewId, [idC], {
      position: "after",
      anchorRowId: idB,
    })
    expect(await titles({ manualOrderViewId: viewId })).toEqual([
      "A",
      "X",
      "B",
      "C",
    ])
    const undone = await source.revertRowMutation(
      table.table.id,
      movedDown.undoToken!
    )
    expect(await titles({ manualOrderViewId: viewId })).toEqual([
      "C",
      "A",
      "X",
      "B",
    ])
    await source.revertRowMutation(table.table.id, undone.undoToken!)
    expect(await titles({ manualOrderViewId: viewId })).toEqual([
      "A",
      "X",
      "B",
      "C",
    ])
  } finally {
    await service.close({ requestId: "close", deadlineMilliseconds: 30_000 })
    port.close()
  }
})

it("gracefully omits manualOrderViewId and viewRowOrderVersion on older Runtimes", async () => {
  const port = await createTestWasmConnection()
  const { service } = await Runtime.create(
    port,
    makeEnv(),
    { title: "Legacy Runtime" },
    {
      cancellation: { cancelled: () => false, onCancel: () => () => undefined },
    }
  )
  const negotiate = service.negotiate.bind(service)
  vi.spyOn(service, "negotiate").mockImplementation(async (req, ctx) => {
    const result = await negotiate(req, ctx)
    const capabilities = { ...result.capabilities }
    delete capabilities.viewRowOrderVersion
    return { ...result, capabilities }
  })
  const source = new EidosRuntimeEditorDataSource(service, "legacy.eidos")
  try {
    await source.initialize()
    const snapshot = await source.createTable({
      name: "Tasks",
      fields: [{ name: "Title", type: "text" }],
    })
    expect(snapshot.tables[0]!.viewRowOrderVersion).toBeUndefined()
    await expect(
      source.reorderViewRows(snapshot.tables[0]!.views[0]!.id, [], {
        position: "start",
      })
    ).rejects.toThrow("does not support manual view row ordering")
  } finally {
    await service.close({ requestId: "close", deadlineMilliseconds: 30_000 })
    port.close()
  }
})
