import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { checkGroupedRuntimeSession } from "../../../../tests/runtime-conformance/grouped-session"
import { canonicalizeEidosFileJson } from "@eidos.space/eidos-file"

import {
  createEidosLiteFileRuntime,
  openEidosLiteFileRuntime,
} from "./eidos-file-runtime"
import {
  createRustRuntimeService,
  openRustRuntimeService,
} from "./rust-runtime-adapter"

describe("Eidos Lite Rust Runtime", () => {
  let tempDir: string
  let filePath: string

  let tableId: string
  let nameFieldId: string
  let scoreFieldId: string
  let doneFieldId: string

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-lite-dual-rt-"))
    filePath = path.join(tempDir, "dual-test.eidos")
    const created = await createEidosLiteFileRuntime(filePath, "Dual Test")
    tableId = created.initialSnapshot.tables[0]!.table.id
    let snap = await created.source.addField(tableId, {
      name: "Score",
      type: "number",
    })
    snap = await created.source.addField(tableId, {
      name: "Done",
      type: "checkbox",
    })
    const fields = snap.tables[0]!.fields
    nameFieldId = fields.find((f) => f.isRecordLabel)!.id
    scoreFieldId = fields.find((f) => f.name === "Score")!.id
    doneFieldId = fields.find((f) => f.name === "Done")!.id
    await created.source.insertRow(tableId, {
      [nameFieldId]: "Alpha",
      [scoreFieldId]: 90,
      [doneFieldId]: true,
    })
    await created.source.insertRow(tableId, {
      [nameFieldId]: "Beta",
      [scoreFieldId]: 45,
      [doneFieldId]: false,
    })
    await created.source.insertRow(tableId, {
      [nameFieldId]: "Gamma",
      [scoreFieldId]: 75,
      [doneFieldId]: true,
    })
    await created.close()
  })

  afterAll(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it("runs the shared grouped-session and schema conformance scenario through native Rust", async () => {
    const file = path.join(tempDir, "grouped-session.eidos")
    const runtime = createRustRuntimeService(file, "Groups")
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(file)
    try {
      const { tableId, firstItemId, fileFieldId } =
        await checkGroupedRuntimeSession(runtime, (sql) => db.exec(sql))
      db.prepare(`UPDATE "Items" SET "Files"='[] ' WHERE "_id"=?`).run(
        firstItemId
      )
      await expect(
        runtime.getRowsById(
          {
            tableId,
            rowIds: [firstItemId],
            projection: { fields: [fileFieldId], resolveRelations: [] },
          },
          { requestId: "corrupt-file-cell" }
        )
      ).rejects.toMatchObject({ code: "corrupt-file" })
    } finally {
      db.close()
      await runtime.close({ requestId: "close" })
    }
  })

  it("exposes the private host bridge through hostCall", async () => {
    const file = path.join(tempDir, "host-bridge.eidos")
    const runtime = createRustRuntimeService(file, "Host Bridge")
    const ctx = { requestId: "host-bridge" }
    try {
      await expect(runtime.validateOpen()).resolves.toBeUndefined()
      await expect(runtime.declaredVtabs()).resolves.toEqual([])
      await expect(runtime.assertAssetWritable()).resolves.toBeUndefined()
      const entry = await runtime.allocateFileEntry({
        name: "photo.png",
        mediaType: "image/png",
        size: "0",
        uri: "assets/photo.png",
      })
      expect(entry).toMatchObject({
        name: "photo.png",
        mediaType: "image/png",
        size: "0",
        uri: "assets/photo.png",
      })
      expect(typeof entry.id).toBe("string")
      await expect(runtime.findFileEntries([entry.id])).resolves.toMatchObject(
        {}
      )
      const snapshotPath = path.join(tempDir, "host-bridge-snapshot.eidos")
      await runtime.writeSnapshot(snapshotPath, "1073741824")
      await expect(fs.stat(snapshotPath)).resolves.toBeTruthy()
      await expect(
        runtime.writeSnapshot(snapshotPath, "1073741824")
      ).rejects.toThrow()
    } finally {
      await runtime.close(ctx)
    }
  })

  it("opens and queries through EidosRuntimeEditorDataSource on the Rust backend", async () => {
    const rustRt = await openEidosLiteFileRuntime(filePath, {
      readOnly: true,
    })
    const rustPage = await rustRt.source.getPage(tableId, 0, 10, {
      sorts: [{ field: scoreFieldId, direction: "desc" }],
    })
    await rustRt.close()
    expect(rustPage.rows.map((r) => r[scoreFieldId])).toEqual([90, 75, 45])
    expect(rustPage.rows.map((r) => r[doneFieldId])).toEqual([
      true,
      true,
      false,
    ])
  })

  it.each(["project-tracker", "content-calendar"])(
    "opens the installed-upgrade fixture %s",
    async (name) => {
      const fixture = new URL(
        `../../../eidos-file-web/fixtures/${name}.eidos`,
        import.meta.url
      )
      const copy = path.join(tempDir, name + ".eidos")
      await fs.copyFile(fixture, copy)
      const inspect = async () => {
        const opened = await openEidosLiteFileRuntime(copy)
        try {
          const { tables } = opened.initialSnapshot
          const ctx = { requestId: "upgrade-schema" }
          const runtime = opened.source.runtime
          const { revision } = await runtime.getSnapshot({}, ctx)
          const { objects } = await runtime.getSchemaPage(
            { revision, limit: 100 },
            ctx
          )
          const fields = objects.flatMap((item) =>
            item.object === "field"
              ? [
                  {
                    id: item.id,
                    valueType: item.valueType,
                  },
                ]
              : []
          )
          expect(
            tables.some((table) =>
              table.views.some(
                (view) => (view.filter?.children.length ?? 0) > 0
              )
            )
          ).toBe(true)
          return { tables, fields }
        } finally {
          await opened.close()
        }
      }
      await inspect()
    }
  )

  it("cancels a queued read and releases its ID", async () => {
    const session = await openEidosLiteFileRuntime(filePath, {
      readOnly: true,
    })
    try {
      const runtime = session.source.runtime
      const request = {
        tableId,
        items: [{ key: "n", op: "count-all" as const }],
      }
      const ctx = { requestId: "cancel-before-dispatch" }
      const rejected = expect(
        runtime.aggregate(request, ctx)
      ).rejects.toMatchObject({ code: "cancelled" })
      await runtime.cancel(ctx)
      await rejected
      expect((await runtime.aggregate(request, ctx)).results[0]).toMatchObject({
        value: "3",
      })
    } finally {
      await session.close()
    }
  })

  it("rejects invalid CSV cells atomically and preserves record indexes", async () => {
    const copy = path.join(tempDir, "csv.eidos")
    await fs.copyFile(filePath, copy)
    const session = await openEidosLiteFileRuntime(copy)
    try {
      const runtime = session.source.runtime
      const columns = [
        { csvIndex: 0, fieldId: nameFieldId },
        { csvIndex: 1, fieldId: scoreFieldId },
        { csvIndex: 2, fieldId: doneFieldId },
      ]
      const ctx = { requestId: "csv" }
      const expectedRevision = (await runtime.getSnapshot({}, ctx)).revision
      const run = (content: string) =>
        runtime.importCsv!(
          {
            tableId,
            columns,
            expectedRevision,
            hasHeader: true,
            csv: new TextEncoder().encode(content),
          },
          ctx
        )
      for (const invalid of ["bad,invalid,true", "bad,90,yes"]) {
        await expect(
          run(`Name,Score,Done\nok,1,true\n${invalid}\n`)
        ).rejects.toMatchObject({ code: "invalid-value" })
        expect((await runtime.getSnapshot({}, ctx)).revision).toBe(
          expectedRevision
        )
      }
      const result = await run(
        "Name,Score,Done\nfirst,2,true\nwrong,width\nsecond,3,false\n"
      )
      expect(result.createdRows.map((row) => row.recordIndex)).toEqual([1, 2])
    } finally {
      await session.close()
    }
  })

  it("upgrades and restores a legacy saved date filter without losing its original query", async () => {
    const copy = path.join(tempDir, "legacy.eidos")
    await fs.copyFile(filePath, copy)
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(copy)
    const view = db
      .prepare("SELECT id FROM eidos__views WHERE table_id=? LIMIT 1")
      .get(tableId)!
    const field = db
      .prepare(
        "SELECT id FROM eidos__fields WHERE table_id=? AND system_role='created-time'"
      )
      .get(tableId)!
    const viewId = String(view.id)
    const original = {
      filter: {
        op: "calendar-day",
        fieldId: field.id,
        day: "yesterday",
        timeZone: "America/New_York",
        timeZoneData: "2026f",
      },
    }
    try {
      db.prepare("UPDATE eidos__views SET query_json=? WHERE id=?").run(
        canonicalizeEidosFileJson(original),
        viewId
      )
    } finally {
      db.close()
    }
    const session = await openEidosLiteFileRuntime(copy)
    try {
      const runtime = session.source.runtime
      const ctx = { requestId: "legacy" }
      let revision = (await runtime.getSnapshot({}, ctx)).revision
      for (const kind of [
        "upgrade-date-query",
        "restore-date-query",
      ] as const) {
        const result = await runtime.mutateView(
          {
            expectedRevision: revision,
            calendarQueryVersion: 2,
            changes: [{ kind, viewId }],
          },
          ctx
        )
        expect(result.changed).toBe(true)
        revision = result.revision
        const page = await runtime.getSchemaPage(
          { revision, limit: 100, calendarQueryVersion: 2 },
          ctx
        )
        const saved = page.objects.find(
          (o) => o.object === "view" && o.id === viewId
        )
        expect(saved).toMatchObject({
          queryStatus:
            kind === "upgrade-date-query" ? "supported" : "unsupported",
          query:
            kind === "upgrade-date-query"
              ? {
                  filter: {
                    op: "calendar-period",
                    fieldId: field.id,
                    unit: "day",
                    offset: -1,
                  },
                }
              : original,
          layout: {
            "space.eidos/date-query-upgrade": {
              version: 2,
              originalQuery: original,
            },
          },
        })
      }
    } finally {
      await session.close()
    }
  })

  it("preserves files containing a newer formula function", async () => {
    const copy = path.join(tempDir, "future.eidos")
    await fs.copyFile(filePath, copy)
    const ctx = { requestId: "future-function" }
    const fixture = await openEidosLiteFileRuntime(copy)
    let formulaId: string
    try {
      const service = fixture.source.runtime
      const { revision } = await service.getSnapshot({}, ctx)
      const plan = await service.preflightSchema(
        {
          expectedRevision: revision,
          change: {
            kind: "create-field",
            tableId,
            field: {
              kind: "formula",
              clientKey: "future",
              name: "Future",
              position: "3",
              definition: {
                sourceText: '"Score" + 1',
                resultType: "number",
              },
            },
          },
        },
        ctx
      )
      const created = await service.mutateSchema(
        {
          expectedRevision: revision,
          planToken: plan.planToken,
          actionsHash: plan.actionsHash,
        },
        ctx
      )
      formulaId = created.createdObjects.find(
        (o) =>
          o.object === "field" && "clientKey" in o && o.clientKey === "future"
      )!.id
    } finally {
      await fixture.close()
    }
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(copy)
    try {
      db.prepare(
        "UPDATE eidos__formula_fields SET source_text='FUTURE_NUMBER()' WHERE field_id=?"
      ).run(formulaId)
      db.exec("UPDATE eidos__meta SET revision=revision+1")
    } finally {
      db.close()
    }
    const reader = await openEidosLiteFileRuntime(copy)
    try {
      const service = reader.source.runtime
      const { revision } = await service.getSnapshot({}, ctx)
      const page = await service.queryRows(
        {
          tableId,
          query: {},
          projection: {
            fields: [scoreFieldId, formulaId],
            resolveRelations: [],
          },
          limit: 5,
        },
        ctx
      )
      expect(page.rows).toHaveLength(3)
      expect(page.rows.every((row) => row.values[1] === null)).toBe(true)
      expect(page.columns.map((c) => [c.writable, c.valueStatus])).toEqual([
        [false, undefined],
        [false, "unsupported-formula"],
      ])
      await expect(
        service.mutateRows(
          {
            tableId,
            expectedRevision: revision,
            changes: [{ kind: "create", clientKey: "blocked", values: {} }],
          },
          ctx
        )
      ).rejects.toMatchObject({ code: "unsupported" })
      expect((await service.getSnapshot({}, ctx)).revision).toBe(revision)
    } finally {
      await reader.close()
    }
  })

  it("waits for an external revision and reports the last seen revision on timeout", async () => {
    const copy = path.join(tempDir, "snapshot.eidos")
    await fs.copyFile(filePath, copy)
    const reader = await openEidosLiteFileRuntime(copy, { readOnly: true })
    const writer = await openEidosLiteFileRuntime(copy)
    try {
      const ctx = { requestId: "revision" }
      const { revision } = await reader.source.runtime.getSnapshot({}, ctx)
      const minimumRevision = String(BigInt(revision) + 1n)
      const pending = reader.source.runtime.getSnapshot(
        { minimumRevision },
        ctx
      )
      await new Promise((resolve) => setTimeout(resolve, 20))
      await writer.source.runtime.mutateRows(
        {
          tableId,
          expectedRevision: revision,
          changes: [
            {
              kind: "create",
              clientKey: "next",
              values: { [nameFieldId]: "later" },
            },
          ],
        },
        ctx
      )
      expect((await pending).revision).toBe(minimumRevision)
      await expect(
        reader.source.runtime.getSnapshot(
          { minimumRevision: String(BigInt(minimumRevision) + 1n) },
          { ...ctx, deadlineMilliseconds: 25 }
        )
      ).rejects.toMatchObject({
        code: "deadline-exceeded",
        currentRevision: minimumRevision,
      })
    } finally {
      await writer.close()
      await reader.close()
    }
  })

  it("compares external datetimes across offsets and fractional precision", async () => {
    const copy = path.join(tempDir, "external-time.eidos")
    await fs.copyFile(filePath, copy)
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(copy)
    const dateField = db
      .prepare(
        "SELECT id FROM eidos__fields WHERE table_id=? AND system_role='created-time'"
      )
      .get(tableId)!
    try {
      const { physical_name } = db
        .prepare("SELECT physical_name FROM eidos__tables WHERE id=?")
        .get(tableId)!
      const physical = '"' + String(physical_name).replaceAll('"', '""') + '"'
      db.exec("PRAGMA ignore_check_constraints=ON")
      db.prepare(
        "UPDATE eidos__tables SET settings_json=json_set(settings_json,'$.tableType','virtual') WHERE id=?"
      ).run(tableId)
      db.exec(
        `UPDATE ${physical} SET _created_at=CASE Score WHEN 90 THEN '2023-11-15T06:13:20.124000000+08:00' WHEN 45 THEN '2023-11-14T22:13:20.1240000000001Z' ELSE '2023-11-14T22:13:20.1239999Z' END`
      )
    } finally {
      db.close()
    }
    const session = await openEidosLiteFileRuntime(copy, { readOnly: true })
    try {
      for (const [op, expected] of [
        ["eq", "Alpha"],
        ["gt", "Beta"],
        ["lt", "Gamma"],
      ] as const) {
        const result = await session.source.runtime.queryRows(
          {
            tableId,
            query: {
              filter: {
                op,
                fieldId: String(dateField.id),
                value: "2023-11-14T22:13:20.124Z",
              },
            },
            projection: { fields: [nameFieldId], resolveRelations: [] },
            limit: 10,
          },
          { requestId: "source-time" }
        )
        expect(result.rows.map((row) => row.values)).toEqual([[expected]])
      }
    } finally {
      await session.close()
    }
  })

  it("interrupts a running SQLite read on cancellation or deadline and keeps the session usable", async () => {
    const copy = path.join(tempDir, "interruptible.eidos")
    await fs.copyFile(filePath, copy)
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(copy)
    try {
      db.exec(
        "CREATE VIEW slow_rows AS WITH RECURSIVE seq(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM seq WHERE n<100000000) SELECT n AS _id FROM seq"
      )
      db.prepare(
        "UPDATE eidos__tables SET physical_name='slow_rows', name='slow_rows' WHERE id=?"
      ).run(tableId)
    } finally {
      db.close()
    }
    const client = openRustRuntimeService(copy, true)
    const ctx = { requestId: "running-read" }
    const request = {
      tableId,
      items: [{ key: "total", op: "count-all" as const }],
    }
    try {
      const cancelled = expect(
        client.aggregate(request, ctx)
      ).rejects.toMatchObject({ code: "cancelled" })
      await new Promise((resolve) => setTimeout(resolve, 20))
      await client.cancel(ctx)
      await cancelled
      await expect(
        client.aggregate(request, { ...ctx, deadlineMilliseconds: 15 })
      ).rejects.toMatchObject({ code: "deadline-exceeded" })
      await expect(client.getSnapshot({}, ctx)).resolves.toHaveProperty(
        "fileId"
      )
    } finally {
      await client.close(ctx)
    }
  })

  it("preserves record navigation beyond the first page and destructive schema checks", async () => {
    const testFile = path.join(tempDir, "compat.eidos")
    await fs.copyFile(filePath, testFile)
    let target = ""
    let neighbor = ""
    const session = await openEidosLiteFileRuntime(testFile)
    const service = session.source.runtime
    const ctx = { requestId: "compat" }
    try {
      let revision = String(session.initialSnapshot.metadata.revision)
      if (!target) {
        for (let start = 0; start < 1002; start += 500) {
          const result = await service.mutateRows(
            {
              tableId,
              expectedRevision: revision,
              changes: Array.from(
                { length: Math.min(500, 1002 - start) },
                (_, i) => ({
                  kind: "create" as const,
                  clientKey: String(start + i),
                  values: {
                    [nameFieldId]: String(start + i),
                    [scoreFieldId]: start + i + 100,
                  },
                })
              ),
            },
            ctx
          )
          revision = result.revision
          if (start === 1000)
            [target, neighbor] = result.created.map((row) => row.rowId) as [
              string,
              string,
            ]
        }
      }
      const request = {
        tableId,
        rowId: target,
        query: {
          sort: [{ fieldId: scoreFieldId, direction: "asc" as const }],
        },
      }
      expect(await service.getRowIndex!(request, ctx)).toBe("1003")
      expect(await service.getRecordNeighbors(request, ctx)).toMatchObject({
        found: true,
        nextId: neighbor,
      })
      const plan = await service.preflightSchema(
        {
          expectedRevision: revision,
          change: { kind: "delete-field", fieldId: scoreFieldId },
        },
        ctx
      )
      expect(plan.classification).toBe("explicit-lossy")
      expect(plan.affectedRows).toBe("1005")
      expect(plan.dependencies).toContainEqual({
        object: "field",
        id: scoreFieldId,
      })
      await expect(
        service.mutateSchema(
          {
            expectedRevision: revision,
            actionsHash: plan.actionsHash,
            planToken: plan.planToken,
          },
          ctx
        )
      ).rejects.toMatchObject({ code: "lossy-confirmation-required" })
      expect(
        (
          await service.aggregate(
            {
              tableId,
              items: [
                { op: "count", key: "filled", fieldId: scoreFieldId },
                { op: "max", key: "largest", fieldId: scoreFieldId },
              ],
            },
            ctx
          )
        ).results
      ).toEqual([
        { key: "filled", value: "1005" },
        { key: "largest", value: 1101 },
      ])
      await service.mutateView(
        {
          expectedRevision: revision,
          changes: [
            {
              kind: "create-view",
              clientKey: "filtered",
              tableId,
              name: "Filtered",
              type: "grid",
              position: "9",
              query: {
                filter: { op: "eq", fieldId: doneFieldId, value: true },
              },
              layout: {},
            },
          ],
        },
        ctx
      )
      const snapshot = await service.getSnapshot({}, ctx)
      const blocked = await service.preflightSchema(
        {
          expectedRevision: snapshot.revision,
          change: { kind: "delete-field", fieldId: doneFieldId },
        },
        ctx
      )
      expect(blocked.classification).toBe("forbidden")
      expect(blocked.dependencies).toEqual(
        expect.arrayContaining([expect.objectContaining({ object: "view" })])
      )
    } finally {
      await session.close()
    }
  })

  it("selects the native runtime for new and reopened files", async () => {
    const file = path.join(tempDir, "backend.eidos")
    const negotiatedBackend = async (
      session: Awaited<ReturnType<typeof openEidosLiteFileRuntime>>
    ) => {
      try {
        const result = await session.source.runtime.negotiate(
          { protocol: "eidos-runtime", versions: ["1.0"] },
          { requestId: "backend" }
        )
        return Reflect.get(result.capabilities, "backend")
      } finally {
        await session.close()
      }
    }
    expect(
      await negotiatedBackend(await createEidosLiteFileRuntime(file, "Backend"))
    ).toBe("rust")
    expect(
      await negotiatedBackend(
        await openEidosLiteFileRuntime(file, { readOnly: true })
      )
    ).toBe("rust")
  })

  it("mutates rows and persists through Rust backend and reopens", async () => {
    const mutPath = path.join(tempDir, "dual-write.eidos")
    await fs.copyFile(filePath, mutPath)
    const rustRt = await openEidosLiteFileRuntime(mutPath)
    const added = await rustRt.source.insertRow(tableId, {
      [nameFieldId]: "RustInserted",
      [scoreFieldId]: 123.5,
      [doneFieldId]: true,
    })
    expect(added.row._id).toBeTruthy()
    await rustRt.close()

    const reopenedRt = await openEidosLiteFileRuntime(mutPath, {
      readOnly: true,
    })
    const page = await reopenedRt.source.getPage(tableId, 0, 20, {})
    const names = page.rows.map((r) => r[nameFieldId])
    expect(names).toContain("RustInserted")
    const inserted = page.rows.find((r) => r[nameFieldId] === "RustInserted")
    expect(inserted?.[scoreFieldId]).toBe(123.5)
    expect(inserted?.[doneFieldId]).toBe(true)
    await reopenedRt.close()
  })

  it("supports view-level manual row ordering, placement create, undo/redo, and reopen on Lite's default Rust backend", async () => {
    const orderFile = path.join(tempDir, "lite-rust-row-order.eidos")
    const created = await createEidosLiteFileRuntime(orderFile, "Rust Order")
    try {
      const table = created.initialSnapshot.tables[0]!
      expect(table.viewRowOrderVersion).toBe(1)
      const gridView = table.views[0]!
      const labelField = table.fields.find((f) => f.isRecordLabel)!

      const a = await created.source.insertRow(table.table.id, {
        [labelField.id]: "Alpha",
      })
      const b = await created.source.insertRow(table.table.id, {
        [labelField.id]: "Beta",
      })
      const c = await created.source.insertRow(table.table.id, {
        [labelField.id]: "Gamma",
      })
      const idA = String(a.row._id)
      const idB = String(b.row._id)
      const idC = String(c.row._id)

      const moved = await created.source.reorderViewRows!(gridView.id, [idC], {
        position: "start",
      })
      expect(moved.changed).toBe(true)
      expect(moved.undoToken).toBeTruthy()

      const page1 = await created.source.getPage(table.table.id, 0, 50, {
        manualOrderViewId: gridView.id,
      })
      expect(page1.rows.map((r) => String(r._id))).toEqual([idC, idA, idB])

      const insertedBeforeA = await created.source.insertRow(
        table.table.id,
        { [labelField.id]: "Delta" },
        undefined,
        { manualOrderViewId: gridView.id },
        { viewId: gridView.id, position: "before", anchorRowId: idA }
      )
      const idD = String(insertedBeforeA.row._id)

      const insertedEnd = await created.source.insertRow(
        table.table.id,
        { [labelField.id]: "Epsilon" },
        undefined,
        { manualOrderViewId: gridView.id },
        { viewId: gridView.id, position: "end" }
      )
      const idE = String(insertedEnd.row._id)

      const page2 = await created.source.getPage(table.table.id, 0, 50, {
        manualOrderViewId: gridView.id,
      })
      expect(page2.rows.map((r) => String(r._id))).toEqual([
        idC,
        idD,
        idA,
        idB,
        idE,
      ])

      // Undo then redo the initial reorder
      const undone = await created.source.revertRowMutation!(
        table.table.id,
        moved.undoToken!
      )
      expect(undone.undoToken).toBeTruthy()
      await created.source.revertRowMutation!(table.table.id, undone.undoToken!)

      const pageAfterRedo = await created.source.getPage(
        table.table.id,
        0,
        50,
        {
          manualOrderViewId: gridView.id,
        }
      )
      expect(pageAfterRedo.rows.map((r) => String(r._id))).toEqual([
        idC,
        idD,
        idA,
        idB,
        idE,
      ])
    } finally {
      await created.close()
    }

    // Reopen through Lite's normal default Rust backend and verify persistence + full validation
    const reopened = await openEidosLiteFileRuntime(orderFile)
    try {
      const table = reopened.initialSnapshot.tables[0]!
      expect(table.viewRowOrderVersion).toBe(1)
      const gridView = table.views[0]!
      const labelField = table.fields.find((f) => f.isRecordLabel)!
      const page = await reopened.source.getPage(table.table.id, 0, 50, {
        manualOrderViewId: gridView.id,
      })
      expect(page.rows.map((r) => r[labelField.tableColumnName])).toEqual([
        "Gamma",
        "Delta",
        "Alpha",
        "Beta",
        "Epsilon",
      ])
    } finally {
      await reopened.close()
    }
  })
})
