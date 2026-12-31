import Database from "better-sqlite3"
import { describe, expect, it } from "vitest"

import {
  BetterSqlite3ConnectionPort,
  type BetterSqlite3ConnectionPortOptions,
} from "./better-sqlite3"
import { ConnectionPortEidosFileConnection } from "./connection-port"
import { EidosFileRuntime } from "./runtime"
import type {
  RequestContext,
  RuntimeClient,
  RuntimeEnvironment,
  SchemaChange,
} from "./runtime-contract"
import { Runtime } from "./runtime-service"
import { initializeEidosFileSchema } from "./schema"
import type { EidosFileFieldInfo, EidosFileRow } from "./types"

const context = (requestId: string): RequestContext => ({
  requestId,
  deadlineMilliseconds: 30_000,
})

function environment(): RuntimeEnvironment {
  let monotonic = 0
  let entropy = 0
  return {
    clock: {
      nowInstant: () => "2026-07-26T00:00:00.000Z",
      nowMilliseconds: () => ++monotonic,
    },
    entropy: {
      randomBytes(length) {
        const bytes = new Uint8Array(length)
        for (let index = 0; index < length; index += 1) {
          bytes[index] = entropy++ & 0xff
        }
        return bytes
      },
    },
  }
}

async function createRuntime(
  title = "Select options",
  connectionOptions: BetterSqlite3ConnectionPortOptions = {}
) {
  const database = new Database(":memory:")
  const connection = new BetterSqlite3ConnectionPort(
    database,
    connectionOptions
  )
  const binding = await Runtime.create(
    connection,
    environment(),
    { title },
    {
      cancellation: {
        cancelled: () => false,
        onCancel: () => () => undefined,
      },
    }
  )
  return { runtime: binding.service, connection }
}

async function applySchema(runtime: RuntimeClient, change: SchemaChange) {
  const snapshot = await runtime.getSnapshot({}, context("snapshot"))
  const plan = await runtime.preflightSchema(
    { change, expectedRevision: snapshot.revision },
    context("schema-preflight")
  )
  expect(plan.classification).not.toBe("forbidden")
  return runtime.mutateSchema(
    {
      planToken: plan.planToken,
      expectedRevision: plan.baseRevision,
      actionsHash: plan.actionsHash,
    },
    context("schema-mutate")
  )
}

function createdId(
  result: Awaited<ReturnType<typeof applySchema>>,
  clientKey: string
) {
  return result.createdObjects.find(
    (entry) => "clientKey" in entry && entry.clientKey === clientKey
  )!.id
}

async function fieldOptions(
  runtime: RuntimeClient,
  fieldId: string,
  revision: string
) {
  const schema = await runtime.getSchemaPage(
    { revision, limit: 100 },
    context("option-schema")
  )
  const field = schema.objects.find(
    (object) => object.object === "field" && object.id === fieldId
  )
  const settings = (field as { settings?: unknown } | undefined)?.settings
  return (settings ?? {}) as { options?: Array<Record<string, unknown>> }
}

describe("row writes create missing Select options", () => {
  it("appends new names on insert and update, preserving existing options", async () => {
    const { runtime, connection } = await createRuntime()
    try {
      const table = await applySchema(runtime, {
        kind: "create-table",
        clientKey: "items",
        name: "Items",
        position: "0",
        fields: [
          { clientKey: "title", name: "Title", kind: "text", position: "0" },
          {
            clientKey: "status",
            name: "Status",
            kind: "select",
            position: "1",
          },
          {
            clientKey: "tags",
            name: "Tags",
            kind: "multi-select",
            position: "2",
          },
        ],
        labelFieldClientKey: "title",
      })
      const tableId = createdId(table, "items")
      const statusId = createdId(table, "status")
      const tagsId = createdId(table, "tags")
      const titleId = createdId(table, "title")

      const seeded = await applySchema(runtime, {
        kind: "batch",
        changes: [
          {
            kind: "set-field-settings",
            fieldId: statusId,
            settings: { options: [{ name: "Todo", color: "blue" }] },
          },
          {
            kind: "set-field-settings",
            fieldId: tagsId,
            settings: { options: [{ name: "Fresh", color: "green" }] },
          },
        ],
      })

      const created = await runtime.mutateRows(
        {
          tableId,
          expectedRevision: seeded.revision,
          changes: [
            {
              kind: "create",
              clientKey: "created",
              values: {
                [titleId]: "Ship",
                [statusId]: "Blocked",
                [tagsId]: ["Fresh", "New"],
              },
            },
          ],
        },
        context("write-new-options")
      )
      expect(created.changed).toBe(true)
      await expect(
        fieldOptions(runtime, statusId, created.revision)
      ).resolves.toEqual({
        options: [
          { name: "Todo", color: "blue" },
          { name: "Blocked", color: "gray" },
        ],
      })
      await expect(
        fieldOptions(runtime, tagsId, created.revision)
      ).resolves.toEqual({
        options: [
          { name: "Fresh", color: "green" },
          { name: "New", color: "gray" },
        ],
      })

      const rowId = created.created[0]!.rowId
      const updated = await runtime.mutateRows(
        {
          tableId,
          expectedRevision: created.revision,
          changes: [
            {
              kind: "update",
              rowId,
              values: { [statusId]: "Doing" },
            },
          ],
        },
        context("update-new-option")
      )
      await expect(
        fieldOptions(runtime, statusId, updated.revision)
      ).resolves.toEqual({
        options: [
          { name: "Todo", color: "blue" },
          { name: "Blocked", color: "gray" },
          { name: "Doing", color: "brown" },
        ],
      })

      // Rewriting the same value adds nothing.
      const rewritten = await runtime.mutateRows(
        {
          tableId,
          expectedRevision: updated.revision,
          changes: [
            {
              kind: "update",
              rowId,
              values: { [statusId]: "Doing" },
            },
          ],
        },
        context("rewrite-same-option")
      )
      expect(rewritten.changed).toBe(false)

      // A stale revision rejects the write and leaves the catalog alone.
      await expect(
        runtime.mutateRows(
          {
            tableId,
            expectedRevision: created.revision,
            changes: [
              {
                kind: "create",
                clientKey: "late",
                values: { [titleId]: "Late", [statusId]: "Ghost" },
              },
            ],
          },
          context("stale-write")
        )
      ).rejects.toMatchObject({ code: "stale-revision" })
      await expect(
        fieldOptions(runtime, statusId, updated.revision)
      ).resolves.toEqual({
        options: [
          { name: "Todo", color: "blue" },
          { name: "Blocked", color: "gray" },
          { name: "Doing", color: "brown" },
        ],
      })

      // An invalid sibling change rolls back the whole batch, options too.
      await expect(
        runtime.mutateRows(
          {
            tableId,
            expectedRevision: updated.revision,
            changes: [
              {
                kind: "create",
                clientKey: "fine",
                values: { [titleId]: "Fine", [statusId]: "Phantom" },
              },
              {
                kind: "create",
                clientKey: "broken",
                values: { [titleId]: "Broken", [tagsId]: "not-an-array" },
              },
            ],
          },
          context("invalid-batch")
        )
      ).rejects.toBeTruthy()
      await expect(
        fieldOptions(runtime, statusId, updated.revision)
      ).resolves.toEqual({
        options: [
          { name: "Todo", color: "blue" },
          { name: "Blocked", color: "gray" },
          { name: "Doing", color: "brown" },
        ],
      })

      // Mixed batches append in create-first encounter order, matching
      // the Rust Runtime regardless of change order in the request.
      const mixed = await runtime.mutateRows(
        {
          tableId,
          expectedRevision: updated.revision,
          changes: [
            {
              kind: "update",
              rowId,
              values: { [statusId]: "UpdNew" },
            },
            {
              kind: "create",
              clientKey: "second",
              values: { [titleId]: "Second", [statusId]: "CreateNew" },
            },
          ],
        },
        context("mixed-batch-order")
      )
      await expect(
        fieldOptions(runtime, statusId, mixed.revision)
      ).resolves.toEqual({
        options: [
          { name: "Todo", color: "blue" },
          { name: "Blocked", color: "gray" },
          { name: "Doing", color: "brown" },
          { name: "CreateNew", color: "pink" },
          { name: "UpdNew", color: "red" },
        ],
      })
    } finally {
      await runtime.close(context("close"))
      connection.close()
    }
  })
})

function createCoreRuntime() {
  let now = "2026-07-26T00:00:00.000Z"
  const port = new BetterSqlite3ConnectionPort(new Database(":memory:"))
  const connection = new ConnectionPortEidosFileConnection(port)
  initializeEidosFileSchema(connection, { title: "Select options" })
  const core = new EidosFileRuntime(connection, false, {
    nowInstant: () => now,
  })
  return {
    core,
    port,
    setNow(value: string) {
      now = value
    },
  }
}

function coreTable(
  core: EidosFileRuntime,
  withOptions = true,
  withDefault = true
) {
  const table = core.createTable({
    name: "Items",
    fields: [
      { name: "Title", type: "text" },
      {
        name: "Status",
        type: "select",
        ...(withOptions
          ? {
              property: {
                options: [{ name: "Todo", color: "blue" }],
                ...(withDefault ? { defaultOption: "Todo" } : {}),
              },
            }
          : {}),
      },
      {
        name: "Tags",
        type: "multi-select",
        property: { options: [{ name: "Fresh", color: "green" }] },
      },
    ],
  })
  const fields = core.listFields(table.id)
  const byName = (name: string): EidosFileFieldInfo =>
    fields.find((field) => field.name === name)!
  return {
    table,
    title: byName("Title"),
    status: byName("Status"),
    tags: byName("Tags"),
  }
}

function coreOptions(core: EidosFileRuntime, tableId: string, fieldId: string) {
  const field = core
    .listFields(tableId)
    .find((candidate) => candidate.id === fieldId)!
  return (field.settings?.options ?? []) as Array<Record<string, unknown>>
}

describe("implicit Select catalog boundaries", () => {
  it("creates the catalog item on an equal-value update of a legacy unconfigured row", () => {
    const { core, port, setNow } = createCoreRuntime()
    try {
      const { table, title, status } = coreTable(core, false)
      const [seeded] = core.insertImportedRows(table.id, [
        { [title.id!]: "Old", [status.id!]: "Legacy" },
      ])
      expect(coreOptions(core, table.id, status.id!)).toEqual([])
      const rowId = String(seeded!._id)
      const before = core.getRow(table.id, rowId)!
      const revisionBefore = Number(core.info().revision)

      setNow("2026-07-27T00:00:00.000Z")
      const result = core.mutateRows({
        tableId: table.id,
        update: [{ id: rowId, fields: { [status.id!]: "Legacy" } }],
      })

      expect(Number(result.revision)).toBe(revisionBefore + 1)
      expect(result.affected).toEqual([])
      expect(coreOptions(core, table.id, status.id!)).toEqual([
        { name: "Legacy", color: "gray" },
      ])
      const after = core.getRow(table.id, rowId)!
      expect(after._updated_at).toBe(before._updated_at)
      expect(after[status.tableColumnName]).toBe("Legacy")
    } finally {
      port.close()
    }
  })

  it("does not create catalog items for imported (CSV) rows", () => {
    const { core, port } = createCoreRuntime()
    try {
      const { table, title, status, tags } = coreTable(core)
      const importedRow: EidosFileRow = {
        [title.id!]: "FromCsv",
        [status.id!]: "CsvStatus",
        [tags.id!]: JSON.stringify(["CsvTag"]),
      }
      const [imported] = core.insertImportedRows(table.id, [importedRow])
      expect(coreOptions(core, table.id, status.id!)).toEqual([
        { name: "Todo", color: "blue" },
      ])
      expect(coreOptions(core, table.id, tags.id!)).toEqual([
        { name: "Fresh", color: "green" },
      ])
      const row = core.getRow(table.id, String(imported!._id))!
      expect(row[status.tableColumnName]).toBe("CsvStatus")
    } finally {
      port.close()
    }
  })

  it("does not create catalog items for ordinary-create defaults", () => {
    const { core, port } = createCoreRuntime()
    try {
      const { table, title, status } = coreTable(core)
      const result = core.mutateRows({
        tableId: table.id,
        insert: [{ fields: { [title.id!]: "Defaulted" } }],
      })
      const row = core.getRow(table.id, String(result.rows[0]!.id))!
      expect(row[status.tableColumnName]).toBe("Todo")
      expect(coreOptions(core, table.id, status.id!)).toEqual([
        { name: "Todo", color: "blue" },
      ])
    } finally {
      port.close()
    }
  })

  it("does not create catalog items for creation-query inferred values", () => {
    const { core, port } = createCoreRuntime()
    try {
      const { table, title, status } = coreTable(core, true, false)
      const result = core.mutateRows({
        tableId: table.id,
        creationQuery: {
          filter: {
            type: "group",
            conjunction: "and",
            children: [
              {
                type: "rule",
                field: status.id!,
                operator: "equals",
                value: "Inferred",
              },
            ],
          },
        },
        insert: [{ fields: { [title.id!]: "InferredRow" } }],
      })
      const row = core.getRow(table.id, String(result.rows[0]!.id))!
      // Inference never invents a Select option: the uncatalogued filter
      // value stays unset and the catalog is left alone.
      expect(row[status.tableColumnName] ?? null).toBeNull()
      expect(coreOptions(core, table.id, status.id!)).toEqual([
        { name: "Todo", color: "blue" },
      ])
    } finally {
      port.close()
    }
  })

  it("rejects with invalid-schema instead of overwriting corrupted non-object Field settings", () => {
    const { core, port, setNow } = createCoreRuntime()
    try {
      const { table, title, status } = coreTable(core)
      const [seeded] = core.insertImportedRows(table.id, [
        { [title.id!]: "Old", [status.id!]: "Legacy" },
      ])
      const rowId = String(seeded!._id)
      // The schema CHECK rejects non-object settings_json; bypass it to
      // stand in for a legacy/corrupt file.
      core.connection.exec("PRAGMA ignore_check_constraints = ON")
      core.connection.run(
        "UPDATE eidos__fields SET settings_json = '123' WHERE id = ?",
        [status.id!]
      )
      core.connection.exec("PRAGMA ignore_check_constraints = OFF")
      const revisionBefore = Number(core.info().revision)

      setNow("2026-07-27T00:00:00.000Z")
      expect(() =>
        core.mutateRows({
          tableId: table.id,
          update: [{ id: rowId, fields: { [status.id!]: "NewValue" } }],
        })
      ).toThrowError(expect.objectContaining({ code: "invalid-schema" }))

      const persisted = core.connection.get<{ settings_json: string }>(
        "SELECT settings_json FROM eidos__fields WHERE id = ?",
        [status.id!]
      )
      expect(persisted?.settings_json).toBe("123")
      expect(Number(core.info().revision)).toBe(revisionBefore)
      expect(core.getRow(table.id, rowId)![status.tableColumnName]).toBe(
        "Legacy"
      )
    } finally {
      port.close()
    }
  })

  it("skips empty names for malformed options but rejects non-empty names preserving settings", () => {
    const { core, port } = createCoreRuntime()
    try {
      const { table, title, status } = coreTable(core)
      const [seeded] = core.insertImportedRows(table.id, [
        { [title.id!]: "Old", [status.id!]: "" },
      ])
      const rowId = String(seeded!._id)
      const malformed = '{"options":"bad"}'
      core.connection.run(
        "UPDATE eidos__fields SET settings_json = ? WHERE id = ?",
        [malformed, status.id!]
      )
      const settingsJson = () =>
        core.connection.get<{ settings_json: string }>(
          "SELECT settings_json FROM eidos__fields WHERE id = ?",
          [status.id!]
        )?.settings_json

      // An empty name creates no option and must not trigger the
      // malformed-options validation in catalog creation: a no-op
      // empty-value update succeeds and leaves everything untouched.
      const revisionBeforeEmpty = Number(core.info().revision)
      core.mutateRows({
        tableId: table.id,
        update: [{ id: rowId, fields: { [status.id!]: "" } }],
      })
      expect(settingsJson()).toBe(malformed)
      expect(Number(core.info().revision)).toBe(revisionBeforeEmpty)
      expect(core.getRow(table.id, rowId)![status.tableColumnName]).toBe("")

      // A non-empty name would create an option: reject and preserve
      // the malformed settings, revision, and row value.
      const revisionBefore = Number(core.info().revision)
      expect(() =>
        core.mutateRows({
          tableId: table.id,
          update: [{ id: rowId, fields: { [status.id!]: "NewValue" } }],
        })
      ).toThrowError(expect.objectContaining({ code: "invalid-schema" }))
      expect(settingsJson()).toBe(malformed)
      expect(Number(core.info().revision)).toBe(revisionBefore)
      expect(core.getRow(table.id, rowId)![status.tableColumnName]).toBe("")
    } finally {
      port.close()
    }
  })

  it("catalog-only equal-value update via the service reports changed with returning rows", async () => {
    const port = new BetterSqlite3ConnectionPort(new Database(":memory:"))
    let monotonic = 0
    let entropy = 0
    const binding = await Runtime.create(
      port,
      {
        clock: {
          nowInstant: () => "2026-07-27T00:00:00.000Z",
          nowMilliseconds: () => ++monotonic,
        },
        entropy: {
          randomBytes(length) {
            const bytes = new Uint8Array(length)
            for (let index = 0; index < length; index += 1) {
              bytes[index] = entropy++ & 0xff
            }
            return bytes
          },
        },
      },
      { title: "Select options" },
      {
        cancellation: {
          cancelled: () => false,
          onCancel: () => () => undefined,
        },
      }
    )
    const runtime = binding.service
    const core = new EidosFileRuntime(
      new ConnectionPortEidosFileConnection(port),
      false,
      { nowInstant: () => "2026-07-26T00:00:00.000Z" }
    )
    try {
      const table = await applySchema(runtime, {
        kind: "create-table",
        clientKey: "items",
        name: "Items",
        position: "0",
        fields: [
          { clientKey: "title", name: "Title", kind: "text", position: "0" },
          {
            clientKey: "status",
            name: "Status",
            kind: "select",
            position: "1",
          },
        ],
        labelFieldClientKey: "title",
      })
      const tableId = createdId(table, "items")
      const titleId = createdId(table, "title")
      const statusId = createdId(table, "status")

      // Seed a legacy row whose value has no configured option, bypassing
      // ordinary mutateRows so no catalog item exists yet.
      const [seeded] = core.insertImportedRows(tableId, [
        { [titleId]: "Old", [statusId]: "Legacy" },
      ])
      const rowId = String(seeded!._id)
      const before = core.getRow(tableId, rowId)!
      const revBefore = (
        await runtime.getSnapshot({}, context("catalog-only-snapshot"))
      ).revision

      const result = await runtime.mutateRows(
        {
          tableId,
          expectedRevision: revBefore,
          changes: [
            { kind: "update", rowId, values: { [statusId]: "Legacy" } },
          ],
          returning: {
            fields: [titleId, statusId],
            resolveRelations: [],
          },
        },
        context("catalog-only-returning")
      )

      expect(result.changed).toBe(true)
      expect(Number(result.revision)).toBe(Number(revBefore) + 1)
      expect(result.affectedRows).toEqual([])
      expect(result.returnedRows?.rows).toHaveLength(1)
      expect(result.returnedRows?.rows[0]?.values).toEqual(["Old", "Legacy"])
      await expect(
        fieldOptions(runtime, statusId, result.revision)
      ).resolves.toEqual({
        options: [{ name: "Legacy", color: "gray" }],
      })
      expect(core.getRow(tableId, rowId)!._updated_at).toBe(before._updated_at)
    } finally {
      await runtime.close(context("catalog-only-close"))
      port.close()
    }
  })
})
