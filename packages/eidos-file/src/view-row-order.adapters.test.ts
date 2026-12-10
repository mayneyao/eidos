import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import Database from "better-sqlite3"
import { describe, expect, it } from "vitest"
import { BetterSqlite3ConnectionPort } from "./better-sqlite3"
import { ConnectionPortEidosFileConnection } from "./connection-port"
import { EIDOS_FILE_VIEW_ROW_ORDERS_TABLE } from "./constants"
import { createEidosFileUuid } from "./identifiers"
import { EidosFileRuntime } from "./runtime"
import { initializeEidosFileSchema } from "./schema"
import { SQLiteWasmConnectionPort } from "./sqlite-wasm"
import { mergeEidosSystemMetadata } from "./system-metadata-merge"
import { validateEidosFile } from "./validation"
import { expectViewRowOrderConformance } from "./view-row-order.conformance"
import {
  EIDOS_FILE_VIEW_ROW_ORDER_FEATURE,
  baselineViewRowOrderKey,
  hasViewRowOrderFeature,
} from "./view-row-order"

function openMemoryBetterSqlite3(): {
  db: Database.Database
  port: BetterSqlite3ConnectionPort
  conn: ConnectionPortEidosFileConnection
} {
  const db = new Database(":memory:")
  const port = new BetterSqlite3ConnectionPort(db)
  const conn = new ConnectionPortEidosFileConnection(port)
  return { db, port, conn }
}

function cloneBetterSqlite3(source: Database.Database): {
  db: Database.Database
  port: BetterSqlite3ConnectionPort
  conn: ConnectionPortEidosFileConnection
} {
  const bytes = source.serialize()
  const db = new Database(bytes)
  const port = new BetterSqlite3ConnectionPort(db)
  const conn = new ConnectionPortEidosFileConnection(port)
  return { db, port, conn }
}

describe("view-row-order adapters, merge, fuzz, and scale", () => {
  it("passes full conformance on better-sqlite3", async () => {
    const { port } = openMemoryBetterSqlite3()
    try {
      await expectViewRowOrderConformance(port)
    } finally {
      port.close()
    }
  })

  it("passes full conformance on sqlite-wasm", async () => {
    Object.defineProperty(globalThis, "self", {
      configurable: true,
      value: globalThis,
    })
    const { default: initialize } = await import("@sqlite.org/sqlite-wasm")
    const packageJson = createRequire(
      new URL("../package.json", import.meta.url)
    ).resolve("@sqlite.org/sqlite-wasm/package.json")
    const wasmBinary = await readFile(
      join(dirname(packageJson), "sqlite-wasm/jswasm/sqlite3.wasm")
    )
    const sqlite = await initialize({
      print: () => {},
      printErr: () => {},
      wasmBinary,
    } as Parameters<typeof initialize>[0] & { wasmBinary: Uint8Array })
    const port = new SQLiteWasmConnectionPort(
      new sqlite.oo1.DB(":memory:", "c"),
      sqlite
    )
    try {
      await expectViewRowOrderConformance(port)
    } finally {
      port.close()
    }
  })

  it("merges 1.0+feature first-time reorder with offline 1.0 edit symmetrically, then resolves equal-rank collision via local rebalance", () => {
    // Base: pure 1.0 file (no eidos:view-row-order feature)
    const base = openMemoryBetterSqlite3()
    initializeEidosFileSchema(base.conn, {
      title: "Merge E2E",
      createdAt: "2026-10-01T00:00:00.000Z",
    })
    const baseRuntime = new EidosFileRuntime(base.conn, false, {
      nowInstant: () => "2026-10-01T00:01:00.000Z",
    })
    const table = baseRuntime.createTable({
      name: "Tasks",
      fields: [{ name: "Title", type: "text" }],
    })
    const view = baseRuntime.createView(table.id, {
      name: "All Tasks",
      type: "grid",
    })
    const r1 = String(baseRuntime.insertRow(table.id, { Title: "One" })._id)
    const r2 = String(baseRuntime.insertRow(table.id, { Title: "Two" })._id)
    const r3 = String(baseRuntime.insertRow(table.id, { Title: "Three" })._id)
    const r4 = String(baseRuntime.insertRow(table.id, { Title: "Four" })._id)
    expect(hasViewRowOrderFeature(base.conn)).toBe(false)

    // Device A (ours): first-time manual reorder installs eidos:view-row-order@1
    const ours = cloneBetterSqlite3(base.db)
    const oursRuntime = new EidosFileRuntime(ours.conn, false, {
      nowInstant: () => "2026-10-01T00:05:00.000Z",
    })
    oursRuntime.reorderViewRows({
      viewId: view.id,
      rowIds: [r4],
      placement: { position: "start" },
    })
    expect(hasViewRowOrderFeature(ours.conn)).toBe(true)

    // Device B (theirs): stays on plain 1.0, edits metadata & business rows offline
    const theirs = cloneBetterSqlite3(base.db)
    const theirsRuntime = new EidosFileRuntime(theirs.conn, false, {
      nowInstant: () => "2026-10-01T00:06:00.000Z",
    })
    theirsRuntime.updateView(view.id, { name: "Sprint Board" })
    theirsRuntime.updateRow(table.id, r2, { Title: "Two (offline edit)" })
    const r5 = String(
      theirsRuntime.insertRow(table.id, { Title: "Five (offline)" })._id
    )
    expect(hasViewRowOrderFeature(theirs.conn)).toBe(false)

    // Merge both directions to verify role-reversal symmetry, simulating Graft
    // merging business user-table rows before Eidos merges system metadata.
    const runMerge = (reversed: boolean) => {
      const seed = cloneBetterSqlite3(reversed ? theirs.db : ours.db)
      if (!reversed) {
        const editedR2 = theirs.conn.get<{
          Title: string
          _updated_at: string
        }>(`SELECT "Title", "_updated_at" FROM "Tasks" WHERE "_id" = ?`, [r2])!
        seed.conn.run(
          `UPDATE "Tasks" SET "Title" = ?, "_updated_at" = ? WHERE "_id" = ?`,
          [editedR2.Title, editedR2._updated_at, r2]
        )
        const insertedR5 = theirs.conn.get<{
          _id: string
          Title: string
          _created_at: string
          _updated_at: string
        }>(
          `SELECT "_id", "Title", "_created_at", "_updated_at" FROM "Tasks" WHERE "_id" = ?`,
          [r5]
        )!
        seed.conn.run(
          `INSERT INTO "Tasks" ("_id", "Title", "_created_at", "_updated_at") VALUES (?, ?, ?, ?)`,
          [
            insertedR5._id,
            insertedR5.Title,
            insertedR5._created_at,
            insertedR5._updated_at,
          ]
        )
      }
      const outcome = mergeEidosSystemMetadata({
        base: base.conn,
        ours: reversed ? theirs.conn : ours.conn,
        theirs: reversed ? ours.conn : theirs.conn,
        result: seed.conn,
        oursKey: reversed ? "device-b" : "device-a",
        theirsKey: reversed ? "device-a" : "device-b",
        operationInstant: "2026-10-01T00:10:00.000Z",
      })
      return { seed, outcome }
    }

    const forward = runMerge(false)
    const reversed = runMerge(true)
    expect(forward.outcome.outcome).toBe("merged")
    expect(reversed.outcome.outcome).toBe("merged")

    // Reopen both merged files from serialized bytes and validate full integrity
    const reopenedFwd = cloneBetterSqlite3(forward.seed.db)
    const reopenedRev = cloneBetterSqlite3(reversed.seed.db)
    expect(validateEidosFile(reopenedFwd.conn, { level: "full" }).valid).toBe(true)
    expect(validateEidosFile(reopenedRev.conn, { level: "full" }).valid).toBe(true)

    const mergedRuntimeFwd = new EidosFileRuntime(reopenedFwd.conn, false, {
      nowInstant: () => "2026-10-01T00:15:00.000Z",
    })
    const mergedRuntimeRev = new EidosFileRuntime(reopenedRev.conn, false, {
      nowInstant: () => "2026-10-01T00:15:00.000Z",
    })
    expect(
      mergedRuntimeFwd.listViews(table.id).find((v) => v.id === view.id)!.name
    ).toBe("Sprint Board")
    expect(
      mergedRuntimeRev.listViews(table.id).find((v) => v.id === view.id)!.name
    ).toBe("Sprint Board")
    expect(mergedRuntimeFwd.getRow(table.id, r2)?.Title).toBe(
      "Two (offline edit)"
    )
    expect(mergedRuntimeRev.getRow(table.id, r2)?.Title).toBe(
      "Two (offline edit)"
    )
    expect(mergedRuntimeFwd.getRow(table.id, r5)?.Title).toBe("Five (offline)")
    expect(mergedRuntimeRev.getRow(table.id, r5)?.Title).toBe("Five (offline)")
    const orderFwd = mergedRuntimeFwd
      .queryRows(table.id, { query: { manualOrderViewId: view.id } })
      .rows.map((r) => r.id)
    const orderRev = mergedRuntimeRev
      .queryRows(table.id, { query: { manualOrderViewId: view.id } })
      .rows.map((r) => r.id)
    expect(orderFwd).toEqual([r4, r1, r2, r3, r5])
    expect(orderRev).toEqual([r4, r1, r2, r3, r5])

    // Now simulate concurrent offline equal-rank collision: two devices place r2 & r3 at the exact same order_key "K"
    const devA = cloneBetterSqlite3(forward.seed.db)
    const devB = cloneBetterSqlite3(forward.seed.db)
    devA.conn.run(
      `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
       VALUES (?, ?, 'K', '2026-10-01T00:20:00.000Z')
       ON CONFLICT(view_id, row_id) DO UPDATE SET order_key='K', updated_at='2026-10-01T00:20:00.000Z'`,
      [view.id, r2]
    )
    devB.conn.run(
      `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
       VALUES (?, ?, 'K', '2026-10-01T00:21:00.000Z')
       ON CONFLICT(view_id, row_id) DO UPDATE SET order_key='K', updated_at='2026-10-01T00:21:00.000Z'`,
      [view.id, r3]
    )
    const collidedSeed = cloneBetterSqlite3(devA.db)
    const collidedMerge = mergeEidosSystemMetadata({
      base: forward.seed.conn,
      ours: devA.conn,
      theirs: devB.conn,
      result: collidedSeed.conn,
      oursKey: "dev-a",
      theirsKey: "dev-b",
      operationInstant: "2026-10-01T00:25:00.000Z",
    })
    expect(collidedMerge.outcome).toBe("merged")

    // Both r2 and r3 now share exact order_key 'K' (tie-broken by row_id: r2 < r3)
    const collidedRuntime = new EidosFileRuntime(collidedSeed.conn, false, {
      nowInstant: () => "2026-10-01T00:30:00.000Z",
    })
    const beforeInsert = collidedRuntime
      .queryRows(table.id, { query: { manualOrderViewId: view.id } })
      .rows.map((r) => r.id)
    expect(beforeInsert).toEqual([r4, r2, r3, r1, r5])

    // Insert r1 strictly between the two equal-rank rows (after r2, before r3) -> triggers local rebalance!
    const rebalanced = collidedRuntime.reorderViewRows({
      viewId: view.id,
      rowIds: [r1],
      placement: { position: "after", anchorRowId: r2 },
    })
    expect(rebalanced.changed).toBe(true)
    const afterInsert = collidedRuntime
      .queryRows(table.id, { query: { manualOrderViewId: view.id } })
      .rows.map((r) => r.id)
    expect(afterInsert).toEqual([r4, r2, r1, r3, r5])
    expect(validateEidosFile(collidedSeed.conn, { level: "full" }).valid).toBe(
      true
    )

    // Undo and redo the local rebalance cleanly!
    const undone = collidedRuntime.revertRowMutation(rebalanced.undoToken!)
    expect(
      collidedRuntime
        .queryRows(table.id, { query: { manualOrderViewId: view.id } })
        .rows.map((r) => r.id)
    ).toEqual([r4, r2, r3, r1, r5])
    collidedRuntime.revertRowMutation(undone.undoToken!)
    expect(
      collidedRuntime
        .queryRows(table.id, { query: { manualOrderViewId: view.id } })
        .rows.map((r) => r.id)
    ).toEqual([r4, r2, r1, r3, r5])

    reopenedFwd.port.close()
    reopenedRev.port.close()
    base.port.close()
    ours.port.close()
    theirs.port.close()
    forward.seed.port.close()
    reversed.seed.port.close()
    devA.port.close()
    devB.port.close()
    collidedSeed.port.close()
  })

  it("dual-stream fast path matches general SQL path across dense blocks, equal-rank ties, and keyset cursors", () => {
    const { port, conn } = openMemoryBetterSqlite3()
    try {
      initializeEidosFileSchema(conn, {
        title: "Dual Stream Fuzz",
        createdAt: "2026-10-01T00:00:00.000Z",
      })
      const runtime = new EidosFileRuntime(conn, false, {
        nowInstant: () => "2026-10-01T00:01:00.000Z",
      })
      const table = runtime.createTable({
        name: "Items",
        fields: [{ name: "Label", type: "text" }],
      })
      const view = runtime.createView(table.id, { name: "Main", type: "grid" })
      const rowIds: string[] = []
      for (let i = 0; i < 60; i += 1) {
        rowIds.push(String(runtime.insertRow(table.id, { Label: `Row-${i}` })._id))
      }

      // Move a contiguous dense block (rows 15..34) to the start, plus scattered moves
      runtime.reorderViewRows({
        viewId: view.id,
        rowIds: rowIds.slice(15, 35),
        placement: { position: "start" },
      })
      runtime.reorderViewRows({
        viewId: view.id,
        rowIds: [rowIds[55]!, rowIds[3]!],
        placement: { position: "after", anchorRowId: rowIds[40]! },
      })
      // Inject an exact equal-rank tie with an unmoved row's baseline key!
      const tieKey = baselineViewRowOrderKey(rowIds[45]!)
      conn.run(
        `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
         VALUES (?, ?, ?, '2026-10-01T00:02:00.000Z')
         ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key`,
        [view.id, rowIds[5]!, tieKey]
      )
      conn.run(
        `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
         VALUES (?, ?, ?, '2026-10-01T00:02:00.000Z')
         ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key`,
        [view.id, rowIds[50]!, tieKey]
      )

      // Ground truth via direct SQL LEFT JOIN + ORDER BY COALESCE(...)
      const groundTruth = conn
        .query<{ _id: string }>(
          `SELECT base."_id"
             FROM "Items" base
             LEFT JOIN ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} o
               ON o.view_id = ? AND o.row_id = base."_id"
            ORDER BY COALESCE(o.order_key, 'V' || replace(base."_id", '-', '') || 'M') ASC,
                     base."_id" ASC`,
          [view.id]
        )
        .map((r) => r._id)

      // Verify forward keyset paging across page sizes 1, 7, 13
      for (const pageSize of [1, 7, 13]) {
        const collected: string[] = []
        let cursor: string | undefined
        while (true) {
          const page = runtime.queryRows(table.id, {
            query: { manualOrderViewId: view.id },
            limit: pageSize,
            cursor,
          })
          collected.push(...page.rows.map((r) => r.id))
          if (!page.nextCursor) break
          cursor = page.nextCursor
        }
        expect(collected, `forward pageSize=${pageSize}`).toEqual(groundTruth)
      }

      // Verify backward keyset paging across page size 7
      const backwardCollected: string[] = []
      let bCursor: string | undefined
      while (true) {
        const page = runtime.queryRows(table.id, {
          query: { manualOrderViewId: view.id, manualOrderDirection: "desc" },
          limit: 7,
          cursor: bCursor,
        })
        backwardCollected.push(...page.rows.map((r) => r.id))
        if (!page.nextCursor) break
        bCursor = page.nextCursor
      }
      expect(backwardCollected).toEqual([...groundTruth].reverse())
    } finally {
      port.close()
    }
  })

  it("rejects undeclared view row order objects and warns on orphan row_ids", () => {
    const { port, conn } = openMemoryBetterSqlite3()
    try {
      initializeEidosFileSchema(conn, {
        title: "Validation Negatives",
        createdAt: "2026-10-01T00:00:00.000Z",
      })
      const runtime = new EidosFileRuntime(conn, false, {
        nowInstant: () => "2026-10-01T00:01:00.000Z",
      })
      const table = runtime.createTable({
        name: "Tasks",
        fields: [{ name: "Title", type: "text" }],
      })
      const view = runtime.createView(table.id, { name: "Main", type: "grid" })
      const r1 = String(runtime.insertRow(table.id, { Title: "A" })._id)
      const r2 = String(runtime.insertRow(table.id, { Title: "B" })._id)
      runtime.reorderViewRows({
        viewId: view.id,
        rowIds: [r2],
        placement: { position: "start" },
      })
      expect(validateEidosFile(conn, { level: "full" }).valid).toBe(true)

      // Inject an orphan row_id directly -> should produce warning, still valid
      const ghostId = createEidosFileUuid(1_760_000_099_000)
      conn.run(
        `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
         VALUES (?, ?, 'A1', '2026-10-01T00:02:00.000Z')`,
        [view.id, ghostId]
      )
      const withOrphan = validateEidosFile(conn, { level: "full" })
      expect(withOrphan.valid).toBe(true)
      expect(
        withOrphan.warnings.some((w) => w.code === "unresolved-view-row-order")
      ).toBe(true)

      // Removing feature row while leaving eidos__view_row_orders fails structural validation
      conn.run("DELETE FROM eidos__features WHERE name = ?", [
        EIDOS_FILE_VIEW_ROW_ORDER_FEATURE,
      ])
      const missingFeature = validateEidosFile(conn, { level: "structural" })
      expect(missingFeature.valid).toBe(false)
      expect(r1).toBeTruthy()
    } finally {
      port.close()
    }
  })

  it("benchmarks 100k-row sparse and contiguous dense-block manual ordering", () => {
    const { port, conn } = openMemoryBetterSqlite3()
    try {
      initializeEidosFileSchema(conn, {
        title: "Scale 100k",
        createdAt: "2026-10-01T00:00:00.000Z",
      })
      const runtime = new EidosFileRuntime(conn, false, {
        nowInstant: () => "2026-10-01T00:01:00.000Z",
      })
      const table = runtime.createTable({
        name: "Big",
        fields: [{ name: "Title", type: "text" }],
      })
      const view = runtime.createView(table.id, { name: "Main", type: "grid" })

      // Bulk insert 100,000 rows directly in one transaction
      const totalRows = 100_000
      const baseTs = Date.parse("2026-01-01T00:00:00.000Z")
      const sampleIds: string[] = []
      conn.transaction(() => {
        for (let i = 0; i < totalRows; i += 1) {
          const id = createEidosFileUuid(baseTs + i)
          if (i < 5 || (i >= 50_000 && i < 50_010) || i >= totalRows - 5) {
            sampleIds.push(id)
          }
          conn.run(
            'INSERT INTO "Big" ("_id", "_created_at", "_updated_at", "Title") VALUES (?, ?, ?, ?)',
            [id, "2026-10-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z", `R${i}`]
          )
        }
      })

      const row50001 = sampleIds[6]!
      const row50005 = sampleIds[10]!
      const t0 = performance.now()
      runtime.reorderViewRows({
        viewId: view.id,
        rowIds: [row50005],
        placement: { position: "after", anchorRowId: row50001 },
      })
      const midDragMs = performance.now() - t0

      const t1 = performance.now()
      const firstPage = runtime.queryRows(table.id, {
        query: { manualOrderViewId: view.id },
        limit: 50,
      })
      const sparseReadMs = performance.now() - t1
      expect(firstPage.rows.length).toBe(50)

      // Move a contiguous block of 2,000 leading rows to the end (worst-case NOT EXISTS skip at head)
      const headBlock = conn
        .query<{ _id: string }>('SELECT "_id" FROM "Big" ORDER BY "_id" ASC LIMIT 2000')
        .map((r) => r._id)
      conn.transaction(() => {
        for (let i = 0; i < headBlock.length; i += 1) {
          conn.run(
            `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
             VALUES (?, ?, ?, '2026-10-01T00:02:00.000Z')
             ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key`,
            [view.id, headBlock[i]!, `z${String(i).padStart(5, "0")}1`]
          )
        }
      })
      const t2 = performance.now()
      const denseSkipPage = runtime.queryRows(table.id, {
        query: { manualOrderViewId: view.id },
        limit: 50,
      })
      const denseReadMs = performance.now() - t2
      expect(denseSkipPage.rows.length).toBe(50)
      expect(denseSkipPage.rows[0]!.id).not.toBe(headBlock[0])

      // Log measured timings for empirical visibility (no brittle threshold assertions)
      console.info(
        `[view-row-order 100k bench] midDrag=${midDragMs.toFixed(2)}ms sparseRead50=${sparseReadMs.toFixed(2)}ms dense2kSkipRead50=${denseReadMs.toFixed(2)}ms`
      )
    } finally {
      port.close()
    }
  }, 30_000)
})
