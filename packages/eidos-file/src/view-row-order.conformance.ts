import { expect } from "vitest"
import type { ConnectionPort } from "./adapter-contract"
import { ConnectionPortEidosFileConnection } from "./connection-port"
import { EIDOS_FILE_VIEW_ROW_ORDERS_TABLE } from "./constants"
import { EidosFileRuntime } from "./runtime"
import { Runtime } from "./runtime-service"
import type {
  FieldDescriptor,
  RequestContext,
  RuntimeEnvironment,
  TableDescriptor,
  ViewDescriptor,
} from "./runtime-contract"
import { validateEidosFile } from "./validation"
import {
  EIDOS_FILE_VIEW_ROW_ORDER_FEATURE,
  hasViewRowOrderFeature,
  hasViewRowOrdersTable,
} from "./view-row-order"

const req = (requestId: string): RequestContext => ({
  requestId,
  deadlineMilliseconds: 30_000,
})

function fixedEnvironment(): RuntimeEnvironment {
  let tick = Date.parse("2026-10-01T10:00:00.000Z")
  let seq = 1
  return {
    clock: {
      nowInstant() {
        tick += 1000
        return new Date(tick).toISOString()
      },
      nowMilliseconds: () => performance.now(),
    },
    entropy: {
      randomBytes(length: number) {
        const bytes = new Uint8Array(length)
        for (let i = 0; i < length; i += 1) {
          bytes[i] = (seq * 37 + i * 13) & 0xff
        }
        seq += 1
        return bytes
      },
    },
  }
}

export async function expectViewRowOrderConformance(
  port: ConnectionPort
): Promise<void> {
  const { service } = await Runtime.create(
    port,
    fixedEnvironment(),
    { title: "View Row Order Conformance" },
    {
      cancellation: {
        cancelled: () => false,
        onCancel: () => () => undefined,
      },
    }
  )
  const conn = new ConnectionPortEidosFileConnection(port)
  const core = new EidosFileRuntime(conn, false, {
    nowInstant: () => "2026-10-01T12:00:00.000Z",
  })
  const undoService = service as typeof service & {
    mutateRowsWithUndo: typeof service.mutateRows
    revertRowDeletion: (
      request: { undoToken: string; expectedRevision: string },
      context: RequestContext
    ) => Promise<{ revision: string; undoToken?: string }>
  }

  try {
    // 1. Capabilities & limits advertise viewRowOrderVersion: 1
    const negotiated = await service.negotiate(
      { protocol: "eidos-runtime", versions: ["1.0"] },
      req("negotiate")
    )
    expect(negotiated.capabilities.viewRowOrderVersion).toBe(1)
    expect(negotiated.limits.reorderRowsMax).toBe(500)

    // 2. Untouched file remains pure 1.0 without feature or order table
    expect(hasViewRowOrderFeature(conn)).toBe(false)
    expect(hasViewRowOrdersTable(conn)).toBe(false)

    // Create Table "Tasks" with Title, Priority, Active + 2 Grid Views
    let snap = await service.getSnapshot({}, req("snap-0"))
    const tableChange = {
      kind: "create-table" as const,
      clientKey: "t1",
      name: "Tasks",
      position: "0",
      labelFieldClientKey: "f-title",
      fields: [
        {
          clientKey: "f-title",
          name: "Title",
          kind: "text" as const,
          position: "0",
        },
        {
          clientKey: "f-prio",
          name: "Priority",
          kind: "integer" as const,
          position: "1",
        },
        {
          clientKey: "f-active",
          name: "Active",
          kind: "checkbox" as const,
          position: "2",
        },
      ],
    }
    const tablePlan = await service.preflightSchema(
      { expectedRevision: snap.revision, change: tableChange },
      req("preflight-table")
    )
    const tableApplied = await service.mutateSchema(
      {
        expectedRevision: snap.revision,
        planToken: tablePlan.planToken,
        actionsHash: tablePlan.actionsHash,
      },
      req("apply-table")
    )
    const tableId = tableApplied.createdObjects.find(
      (o) => o.object === "table" && o.clientKey === "t1"
    )!.id
    const schemaPage = await service.getSchemaPage(
      { revision: tableApplied.revision, limit: 100 },
      req("schema-page")
    )
    const fields = schemaPage.objects.filter(
      (o): o is FieldDescriptor =>
        o.object === "field" && o.tableId === tableId
    )
    const titleField = fields.find((f) => f.name === "Title")!
    const prioField = fields.find((f) => f.name === "Priority")!
    const activeField = fields.find((f) => f.name === "Active")!
    const updatedAtField = fields.find((f) => f.systemRole === "updated-time")!

    const viewA = (
      await service.mutateView(
        {
          expectedRevision: tableApplied.revision,
          changes: [
            {
              kind: "create-view",
              clientKey: "vA",
              tableId,
              name: "Grid A",
              type: "grid",
              query: {},
              layout: {},
              position: "1",
            },
            {
              kind: "create-view",
              clientKey: "vB",
              tableId,
              name: "Grid B",
              type: "grid",
              query: {},
              layout: {},
              position: "2",
            },
          ],
        },
        req("create-views")
      )
    ).createdViews
    const viewAId = viewA.find((v) => v.clientKey === "vA")!.viewId
    const viewBId = viewA.find((v) => v.clientKey === "vB")!.viewId

    // Insert 5 rows: A, B, C, D, E
    snap = await service.getSnapshot({}, req("snap-1"))
    const created = await service.mutateRows(
      {
        tableId,
        expectedRevision: snap.revision,
        changes: [
          {
            kind: "create",
            clientKey: "rA",
            values: { [titleField.id]: "A", [prioField.id]: "1", [activeField.id]: true },
          },
          {
            kind: "create",
            clientKey: "rB",
            values: { [titleField.id]: "B", [prioField.id]: "1", [activeField.id]: true },
          },
          {
            kind: "create",
            clientKey: "rC",
            values: { [titleField.id]: "C", [prioField.id]: "2", [activeField.id]: false },
          },
          {
            kind: "create",
            clientKey: "rD",
            values: { [titleField.id]: "D", [prioField.id]: "2", [activeField.id]: true },
          },
          {
            kind: "create",
            clientKey: "rE",
            values: { [titleField.id]: "E", [prioField.id]: "3", [activeField.id]: true },
          },
        ],
      },
      req("create-rows")
    )
    const idOf = (clientKey: string) =>
      created.created.find((c) => c.clientKey === clientKey)!.rowId
    const [rA, rB, rC, rD, rE] = ["rA", "rB", "rC", "rD", "rE"].map(idOf)

    // Still pure 1.0 before any manual reorder!
    expect(hasViewRowOrderFeature(conn)).toBe(false)
    expect(hasViewRowOrdersTable(conn)).toBe(false)

    const readOrder = async (
      viewId: string,
      extraQuery: {
        filter?: Parameters<typeof service.queryRows>[0]["query"]["filter"]
        sort?: Parameters<typeof service.queryRows>[0]["query"]["sort"]
      } = {}
    ) => {
      const page = await service.queryRows(
        {
          tableId,
          query: { ...extraQuery, manualOrderViewId: viewId },
          projection: {
            fields: [titleField.id, updatedAtField.id],
            resolveRelations: [],
          },
          limit: 100,
        },
        req(`read-${viewId}-${Math.random()}`)
      )
      return page.rows.map((r) => String(r.values[0]))
    }

    expect(await readOrder(viewAId)).toEqual(["A", "B", "C", "D", "E"])
    expect(await readOrder(viewBId)).toEqual(["A", "B", "C", "D", "E"])

    // Record _updated_at of rE before reorder
    const beforeUpdatedAt = (
      await service.getRowsById(
        {
          tableId,
          rowIds: [rE],
          projection: { fields: [updatedAtField.id], resolveRelations: [] },
        },
        req("updated-before")
      )
    ).rows[0]!.values[0]

    // 3. First manual reorder lazily installs eidos:view-row-order@1 + table + trigger
    const move1 = await service.reorderViewRows!(
      {
        viewId: viewAId,
        expectedRevision: created.revision,
        rowIds: [rE],
        placement: { position: "start" },
      },
      req("move-E-start")
    )
    expect(move1.changed).toBe(true)
    expect(hasViewRowOrderFeature(conn)).toBe(true)
    expect(hasViewRowOrdersTable(conn)).toBe(true)
    expect(await readOrder(viewAId)).toEqual(["E", "A", "B", "C", "D"])
    // View B remains completely unaffected!
    expect(await readOrder(viewBId)).toEqual(["A", "B", "C", "D", "E"])

    // Pure move MUST NOT touch user-row _updated_at
    const afterUpdatedAt = (
      await service.getRowsById(
        {
          tableId,
          rowIds: [rE],
          projection: { fields: [updatedAtField.id], resolveRelations: [] },
        },
        req("updated-after")
      )
    ).rows[0]!.values[0]
    expect(afterUpdatedAt).toBe(beforeUpdatedAt)

    // No-op move (E is already at start) must NOT bump revision
    const noopMove = await service.reorderViewRows!(
      {
        viewId: viewAId,
        expectedRevision: move1.revision,
        rowIds: [rE],
        placement: { position: "start" },
      },
      req("move-E-noop")
    )
    expect(noopMove.changed).toBe(false)
    expect(noopMove.revision).toBe(move1.revision)

    // 4. Multi-row move preserves relative order: move [rC, rA] after rD
    const move2 = await service.reorderViewRows!(
      {
        viewId: viewAId,
        expectedRevision: move1.revision,
        rowIds: [rC, rA],
        placement: { position: "after", anchorRowId: rD },
      },
      req("move-CA-after-D")
    )
    expect(await readOrder(viewAId)).toEqual(["E", "B", "D", "C", "A"])

    // 5. Explicit query.sort MUST ignore manual order and keep 1.0 Row ID tie-break;
    // clearing sort restores manual order!
    expect(
      await readOrder(viewAId, {
        sort: [{ fieldId: prioField.id, direction: "asc" }],
      })
    ).toEqual(["A", "B", "C", "D", "E"])
    expect(await readOrder(viewAId)).toEqual(["E", "B", "D", "C", "A"])

    // 6. Filtered view single-side anchor semantics around hidden row C (Active=false)
    // Put order as [A, B, C(hidden), D, E] in View B, then move E before(D) vs after(B)
    const moveB1 = await service.reorderViewRows!(
      {
        viewId: viewBId,
        expectedRevision: move2.revision,
        rowIds: [rE],
        placement: { position: "before", anchorRowId: rD },
      },
      req("moveB-E-before-D")
    )
    expect(await readOrder(viewBId)).toEqual(["A", "B", "C", "E", "D"])
    const moveB2 = await service.reorderViewRows!(
      {
        viewId: viewBId,
        expectedRevision: moveB1.revision,
        rowIds: [rE],
        placement: { position: "after", anchorRowId: rB },
      },
      req("moveB-E-after-B")
    )
    expect(await readOrder(viewBId)).toEqual(["A", "B", "E", "C", "D"])

    // 7. Create with placement (insert above/below + tail check with older UUID)
    const createBefore = await service.mutateRows(
      {
        tableId,
        expectedRevision: moveB2.revision,
        changes: [
          {
            kind: "create",
            clientKey: "rF",
            values: {
              [titleField.id]: "F",
              [prioField.id]: "1",
              [activeField.id]: true,
            },
            placement: { viewId: viewAId, position: "before", anchorRowId: rB },
          },
        ],
      },
      req("create-F-before-B")
    )
    const rF = createBefore.created[0]!.rowId
    expect(await readOrder(viewAId)).toEqual(["E", "F", "B", "D", "C", "A"])

    // Create with placement="end" when explicit order row is already past baseline tail
    const createEnd = await service.mutateRows(
      {
        tableId,
        expectedRevision: createBefore.revision,
        changes: [
          {
            kind: "create",
            clientKey: "rG",
            values: {
              [titleField.id]: "G",
              [prioField.id]: "1",
              [activeField.id]: true,
            },
            placement: { viewId: viewAId, position: "end" },
          },
        ],
      },
      req("create-G-end")
    )
    const rG = createEnd.created[0]!.rowId
    expect(await readOrder(viewAId)).toEqual([
      "E",
      "F",
      "B",
      "D",
      "C",
      "A",
      "G",
    ])

    // 8. Forward & backward keyset paging, getRowIndex, getRecordNeighbors consistency
    // Page size 2 forward from start -> end, then backward from end -> start
    const expectedTitles = ["E", "F", "B", "D", "C", "A", "G"]
    const expectedIds = [rE, rF, rB, rD, rC, rA, rG]
    const forwardCollected: string[] = []
    let cursor: string | undefined
    let lastPagePrevCursor: string | null = null
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await service.queryRows(
        {
          tableId,
          query: { manualOrderViewId: viewAId },
          projection: { fields: [titleField.id], resolveRelations: [] },
          limit: 2,
          ...(cursor ? { cursor } : {}),
        },
        req(`fwd-${guard}`)
      )
      forwardCollected.push(...page.rows.map((r) => String(r.values[0])))
      lastPagePrevCursor = page.previousCursor
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    expect(forwardCollected).toEqual(expectedTitles)

    // Backward traversal from last page's previousCursor
    const backwardPages: string[][] = []
    let backCursor = lastPagePrevCursor
    while (backCursor) {
      const page = await service.queryRows(
        {
          tableId,
          query: { manualOrderViewId: viewAId },
          projection: { fields: [titleField.id], resolveRelations: [] },
          limit: 2,
          cursor: backCursor,
          direction: "backward",
        },
        req(`bwd-${backwardPages.length}`)
      )
      backwardPages.unshift(page.rows.map((r) => String(r.values[0])))
      backCursor = page.previousCursor
    }
    expect(backwardPages.flat()).toEqual(expectedTitles.slice(0, 6))

    // getRowIndex and getRecordNeighbors match manual order exactly
    for (let i = 0; i < expectedIds.length; i += 1) {
      const idx = await service.getRowIndex!(
        { tableId, rowId: expectedIds[i]!, query: { manualOrderViewId: viewAId } },
        req(`idx-${i}`)
      )
      expect(idx).toBe(String(i))
      const neighbors = await service.getRecordNeighbors(
        { tableId, rowId: expectedIds[i]!, query: { manualOrderViewId: viewAId } },
        req(`nbr-${i}`)
      )
      expect(neighbors).toEqual({
        found: true,
        previousId: i > 0 ? expectedIds[i - 1]! : null,
        nextId: i + 1 < expectedIds.length ? expectedIds[i + 1]! : null,
      })
    }

    // 9. Undo/Redo of reorder (including Undo/Redo of row deletion restoring positions!)
    const moveForUndo = await service.reorderViewRows!(
      {
        viewId: viewAId,
        expectedRevision: createEnd.revision,
        rowIds: [rG],
        placement: { position: "start" },
      },
      req("move-G-start")
    )
    expect(await readOrder(viewAId)).toEqual(["G", "E", "F", "B", "D", "C", "A"])
    const undoReorder = await undoService.revertRowDeletion(
      {
        undoToken: moveForUndo.undoToken!,
        expectedRevision: moveForUndo.revision,
      },
      req("undo-reorder")
    )
    expect(await readOrder(viewAId)).toEqual(["E", "F", "B", "D", "C", "A", "G"])
    const redoReorder = await undoService.revertRowDeletion(
      {
        undoToken: undoReorder.undoToken!,
        expectedRevision: undoReorder.revision,
      },
      req("redo-reorder")
    )
    expect(await readOrder(viewAId)).toEqual(["G", "E", "F", "B", "D", "C", "A"])

    // Stale reorder undo token MUST reject with `conflict` (zero writes) if the
    // same row was moved again later, or if the row was deleted!
    const moveGAgain = await service.reorderViewRows!(
      {
        viewId: viewAId,
        expectedRevision: redoReorder.revision,
        rowIds: [rG],
        placement: { position: "after", anchorRowId: rB },
      },
      req("move-G-after-B")
    )
    expect(await readOrder(viewAId)).toEqual(["E", "F", "B", "G", "D", "C", "A"])
    await expect(
      undoService.revertRowDeletion(
        {
          undoToken: redoReorder.undoToken!,
          expectedRevision: moveGAgain.revision,
        },
        req("stale-undo-G-conflict")
      )
    ).rejects.toMatchObject({ code: "conflict" })
    // Order & revision must remain untouched after conflict
    expect(await readOrder(viewAId)).toEqual(["E", "F", "B", "G", "D", "C", "A"])
    // Undo the second move cleanly so order returns to ["G","E","F","B","D","C","A"]
    const undoSecondG = await undoService.revertRowDeletion(
      {
        undoToken: moveGAgain.undoToken!,
        expectedRevision: moveGAgain.revision,
      },
      req("undo-second-G")
    )
    expect(await readOrder(viewAId)).toEqual(["G", "E", "F", "B", "D", "C", "A"])

    // Also verify undoing a reorder after the row was deleted fails with `conflict`
    // and never resurrects an orphan row in eidos__view_row_orders
    const tmpCreated = await service.mutateRows(
      {
        tableId,
        expectedRevision: undoSecondG.revision,
        changes: [
          {
            kind: "create",
            clientKey: "rTmp",
            values: {
              [titleField.id]: "Tmp",
              [prioField.id]: "1",
              [activeField.id]: true,
            },
          },
        ],
      },
      req("create-tmp")
    )
    const rTmp = tmpCreated.created[0]!.rowId
    const moveTmp = await service.reorderViewRows!(
      {
        viewId: viewAId,
        expectedRevision: tmpCreated.revision,
        rowIds: [rTmp],
        placement: { position: "start" },
      },
      req("move-tmp-start")
    )
    const delTmp = await service.mutateRows(
      {
        tableId,
        expectedRevision: moveTmp.revision,
        changes: [{ kind: "delete", rowId: rTmp }],
      },
      req("delete-tmp")
    )
    await expect(
      undoService.revertRowDeletion(
        {
          undoToken: moveTmp.undoToken!,
          expectedRevision: delTmp.revision,
        },
        req("undo-deleted-tmp-reorder")
      )
    ).rejects.toMatchObject({ code: "conflict" })
    const orphanTmpCount = conn.get<{ cnt: number }>(
      `SELECT count(*) AS cnt FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} WHERE row_id = ?`,
      [rTmp]
    )?.cnt
    expect(Number(orphanTmpCount)).toBe(0)

    // Undoable delete of rE (which has explicit positions in BOTH View A and View B!)
    const deletedReversible = await undoService.mutateRowsWithUndo(
      {
        tableId,
        expectedRevision: delTmp.revision,
        changes: [{ kind: "delete", rowId: rE }],
      },
      req("delete-E-undoable")
    )
    // Trigger must have cleaned up rE from eidos__view_row_orders
    const remainingOrdersForE = conn.get<{ cnt: number }>(
      `SELECT count(*) AS cnt FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} WHERE row_id = ?`,
      [rE]
    )?.cnt
    expect(Number(remainingOrdersForE)).toBe(0)
    expect(await readOrder(viewAId)).toEqual(["G", "F", "B", "D", "C", "A"])
    expect(await readOrder(viewBId)).toEqual(["A", "B", "C", "D", "F", "G"])

    // Undo delete MUST restore rE's exact positions in BOTH View A and View B!
    const restoredDelete = await undoService.revertRowDeletion(
      {
        undoToken: deletedReversible.undoToken!,
        expectedRevision: deletedReversible.revision,
      },
      req("undo-delete-E")
    )
    expect(await readOrder(viewAId)).toEqual(["G", "E", "F", "B", "D", "C", "A"])
    expect(await readOrder(viewBId)).toEqual(["A", "B", "E", "C", "D", "F", "G"])

    // 10. Group initial page + continuation (forward & backward) MUST preserve manual order
    // In viewAId, manual order is ["G","E","F","B","D","C","A"].
    // Group prioField="1" contains ["G","F","B","A"] (G & F reordered ahead of B & A).
    const expectedGroupOrder = ["G", "F", "B", "A"]
    const initialGroupPage = await service.groupRows(
      {
        tableId,
        query: { manualOrderViewId: viewAId },
        groupBy: [prioField.id],
        aggregates: [],
        projection: { fields: [titleField.id], resolveRelations: [] },
        groupLimit: 10,
        rowsPerGroup: 1,
      },
      req("group-initial")
    )
    expect(initialGroupPage.groups.length).toBe(3)
    const group0 = initialGroupPage.groups[0]!
    expect(group0.key).toEqual(["1"])
    expect(group0.rows.map((r) => String(r.values[0]))).toEqual(["G"])
    expect(group0.nextRowCursor).not.toBeNull()

    const groupForwardTitles: string[] = [String(group0.rows[0]!.values[0])]
    let groupCursor: string | null = group0.nextRowCursor
    let lastGroupPrevCursor: string | null = null
    for (let step = 0; step < 10 && groupCursor; step += 1) {
      const next = await service.queryGroupRows(
        {
          cursor: groupCursor,
          limit: 1,
          direction: "forward",
        },
        req(`group-fwd-${step}`)
      )
      groupForwardTitles.push(...next.rows.map((r) => String(r.values[0])))
      lastGroupPrevCursor = next.previousCursor
      groupCursor = next.nextCursor
    }
    expect(groupForwardTitles).toEqual(expectedGroupOrder)
    expect(lastGroupPrevCursor).not.toBeNull()

    const groupBackwardTitles: string[] = [groupForwardTitles.at(-1)!]
    let backGroupCursor: string | null = lastGroupPrevCursor
    for (let step = 0; step < 10 && backGroupCursor; step += 1) {
      const prev = await service.queryGroupRows(
        {
          cursor: backGroupCursor,
          limit: 1,
          direction: "backward",
        },
        req(`group-bwd-${step}`)
      )
      groupBackwardTitles.unshift(...prev.rows.map((r) => String(r.values[0])))
      backGroupCursor = prev.previousCursor
    }
    expect(groupBackwardTitles).toEqual(expectedGroupOrder)

    // 11. Business columns literally named "__manual_order_key" or uppercase
    // "__EIDOS_MANUAL_ORDER_KEY" must never collide or be stripped (SQLite
    // identifiers are ASCII case-insensitive).
    const collidingTable = core.createTable({
      name: "Collisions",
      fields: [
        { name: "Label", type: "text" },
        { name: "__manual_order_key", type: "text" },
        { name: "__EIDOS_MANUAL_ORDER_KEY", type: "text" },
      ],
    })
    const collidingView = core.createView(collidingTable.id, {
      name: "Default",
      type: "grid",
    })
    const c1 = String(
      core.insertRow(collidingTable.id, {
        Label: "C1",
        __manual_order_key: "user-val-1",
        __EIDOS_MANUAL_ORDER_KEY: "upper-val-1",
      })._id
    )
    const c2 = String(
      core.insertRow(collidingTable.id, {
        Label: "C2",
        __manual_order_key: "user-val-2",
        __EIDOS_MANUAL_ORDER_KEY: "upper-val-2",
      })._id
    )
    const c3 = String(
      core.insertRow(collidingTable.id, {
        Label: "C3",
        __manual_order_key: "user-val-3",
        __EIDOS_MANUAL_ORDER_KEY: "upper-val-3",
      })._id
    )
    // Without manual order active
    const plainPage1 = core.getRowPage(collidingTable.id, 0, 1, {})
    expect(plainPage1.rows[0]?.__manual_order_key).toBe("user-val-1")
    expect(plainPage1.rows[0]?.__EIDOS_MANUAL_ORDER_KEY).toBe("upper-val-1")
    expect(plainPage1.nextCursor).toBeDefined()
    const plainPage2 = core.getRowPage(
      collidingTable.id,
      0,
      2,
      {},
      undefined,
      plainPage1.nextCursor
    )
    expect(plainPage2.rows.map((r) => r.__manual_order_key)).toEqual([
      "user-val-2",
      "user-val-3",
    ])
    expect(plainPage2.rows.map((r) => r.__EIDOS_MANUAL_ORDER_KEY)).toEqual([
      "upper-val-2",
      "upper-val-3",
    ])
    // With manual order active on collidingView
    core.reorderViewRows({
      viewId: collidingView.id,
      rowIds: [c3],
      placement: { position: "start" },
    })
    const orderedPage1 = core.getRowPage(collidingTable.id, 0, 1, {
      manualOrderViewId: collidingView.id,
    })
    expect(orderedPage1.rows[0]?._id).toBe(c3)
    expect(orderedPage1.rows[0]?.__manual_order_key).toBe("user-val-3")
    expect(orderedPage1.rows[0]?.__EIDOS_MANUAL_ORDER_KEY).toBe("upper-val-3")
    expect(orderedPage1.nextCursor).toBeDefined()
    const orderedPage2 = core.getRowPage(
      collidingTable.id,
      0,
      2,
      { manualOrderViewId: collidingView.id },
      undefined,
      orderedPage1.nextCursor
    )
    expect(orderedPage2.rows.map((r) => r._id)).toEqual([c1, c2])
    expect(orderedPage2.rows.map((r) => r.__manual_order_key)).toEqual([
      "user-val-1",
      "user-val-2",
    ])
    expect(orderedPage2.rows.map((r) => r.__EIDOS_MANUAL_ORDER_KEY)).toEqual([
      "upper-val-1",
      "upper-val-2",
    ])

    // 12. Table rename keeps delete cleanup trigger valid; full validation passes
    const renameChange = {
      kind: "rename-table" as const,
      tableId,
      name: "Work Items",
    }
    const renamePlan = await service.preflightSchema(
      { expectedRevision: String(core.info().revision ?? 0), change: renameChange },
      req("preflight-rename")
    )
    const renamed = await service.mutateSchema(
      {
        expectedRevision: String(core.info().revision ?? 0),
        planToken: renamePlan.planToken,
        actionsHash: renamePlan.actionsHash,
      },
      req("apply-rename")
    )
    expect(validateEidosFile(conn, { level: "full" }).valid).toBe(true)
    expect(core.listTables().length).toBe(2)

    // Delete View B cascades its eidos__view_row_orders rows, feature stays installed
    await service.mutateView(
      {
        expectedRevision: renamed.revision,
        changes: [{ kind: "delete-view", viewId: viewBId }],
      },
      req("delete-view-b")
    )
    const ordersInB = conn.get<{ cnt: number }>(
      `SELECT count(*) AS cnt FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} WHERE view_id = ?`,
      [viewBId]
    )?.cnt
    expect(Number(ordersInB)).toBe(0)
    expect(hasViewRowOrderFeature(conn)).toBe(true)
    expect(validateEidosFile(conn, { level: "full" }).valid).toBe(true)
  } finally {
    await service.close(req("close"))
  }
}
