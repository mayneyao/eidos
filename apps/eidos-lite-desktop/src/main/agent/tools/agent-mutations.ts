import { recordChange } from "./agent-change-set"
import { createHash } from "node:crypto"
import type {
  RuntimeCalls,
  RuntimeMutationMethod,
} from "../../../shared/contracts"
import {
  isRowChange,
  type EidosChangeRequest,
} from "../../../shared/agent/pi-eidos"
import { AgentInputError, applyAgentChange, planAgentRows } from "./agent-eidos"
import type { AgentReads } from "./agent-files"
import type { SpaceSession } from "../../space/space-session"

// Transport IDs change on retries. The Pi tool call ID is stable within a turn.
type Ledger = Map<string, { digest: string; result: Promise<string> }>
const receipts = new WeakMap<AgentReads, Ledger>()

export async function commitAgentMutation(
  session: SpaceSession,
  request: EidosChangeRequest,
  reads: AgentReads,
  check: () => void
) {
  const { callId, path, change } = request
  if (!callId) return execute(session, request, reads, check)
  let ledger = receipts.get(reads)
  if (!ledger) {
    ledger = new Map()
    receipts.set(reads, ledger)
  }
  const digest = createHash("sha256")
    .update(JSON.stringify([path, change]))
    .digest("hex")
  const previous = ledger.get(callId)
  if (previous) {
    if (previous.digest !== digest)
      throw new AgentInputError("Tool call ID reused with different input")
    return previous.result
  }
  const result = execute(session, request, reads, check)
  ledger.set(callId, { digest, result })
  try {
    return await result
  } catch (error) {
    ledger.delete(callId)
    throw error
  }
}

async function execute(
  session: SpaceSession,
  request: EidosChangeRequest,
  reads: AgentReads,
  check: () => void
) {
  const { path, change } = request
  const receipt = { saved: true, path, action: change.action }
  if (!isRowChange(change) && ("preview" in change || "selection" in change))
    throw new AgentInputError(
      "Preview and selection are only available for rows"
    )
  if (path !== change.path || !path.toLowerCase().endsWith(".eidos"))
    throw new AgentInputError("Provide a relative .eidos path")
  if (change.action === "create_file") {
    if (
      change.fields ||
      change.name ||
      change.table ||
      change.field ||
      change.formula ||
      change.displayType
    )
      throw new AgentInputError(
        "create_file takes only path. Configure tables afterwards."
      )
    const parts = path.split("/")
    const name = parts.pop()!
    check()
    await session.createEidosFile(parts.join("/") || null, name)
    return JSON.stringify({
      ...receipt,
      created: path,
      changeId: recordChange(session, { path }),
    })
  }
  const read = reads.get(path)
  if (!read?.tableId)
    throw new AgentInputError("Use eidos_query on the target table first")
  const file = await session.openEidosFile(path)
  const table = file.snapshot.tables.find((t) => t.table.id === read.tableId)
  if (
    !table ||
    !read.fileId ||
    file.snapshot.metadata.fileId !== read.fileId ||
    String(file.snapshot.metadata.revision) !== read.revision ||
    (change.table && table.table.name !== change.table)
  )
    throw new AgentInputError(
      "REVISION_CONFLICT: Table or revision changed. Run eidos_query again."
    )
  check()

  function mutate<M extends RuntimeMutationMethod>(
    method: M,
    args: RuntimeCalls[M]["args"]
  ) {
    return session
      .callRuntime(
        file.sessionId,
        method,
        args,
        undefined,
        (revision, fileId) => {
          check()
          if (
            reads.get(path) !== read ||
            revision !== read?.revision ||
            fileId !== read.fileId
          )
            throw new AgentInputError(
              "REVISION_CONFLICT: Table changed. Run eidos_query again."
            )
        }
      )
      .then((result) => {
        if (reads.get(path) === read) reads.delete(path)
        return result
      })
  }
  if (isRowChange(change)) {
    if (
      change.selection &&
      (change.action !== "update_rows" ||
        !read.completeSelection ||
        change.rowIds !== undefined)
    )
      throw new AgentInputError(
        "Use update_rows after reading the full selection, without rowIds. Narrow the columns if truncated."
      )
    const rows = planAgentRows(
      table,
      change.selection ? { ...change, rowIds: read.rows } : change,
      read.rows
    )
    const tableId = table.table.id
    const touched = new Set(rows.flatMap((row) => Object.keys(row.fields)))
    const summary = {
      path,
      table: table.table.name,
      tableId,
      fields: table.fields.filter((f) => touched.has(f.id)).map((f) => f.name),
    }
    const rowIds = rows.flatMap((row) => (row.rowId ? [row.rowId] : []))
    if (change.preview) {
      const names = new Map(table.fields.map((f) => [f.id, f.name]))
      const samples = rows.slice(0, 3).map(({ fields }) =>
        Object.entries(fields)
          .slice(0, 5)
          .map(([id, value]) => {
            const text = JSON.stringify(value)
            return (
              names.get(id) +
              " → " +
              (text.length > 100 ? text.slice(0, 99) + "…" : text)
            )
          })
          .join(" · ")
      )
      return JSON.stringify({
        ...summary,
        saved: false,
        preview: true,
        total: rows.length,
        changeId: recordChange(
          session,
          { ...summary, rowIds, samples },
          undefined,
          true
        ),
      })
    }
    const fieldNames = new Map(table.fields.map((f) => [f.id, f.name]))
    const display = (value: unknown): string =>
      typeof value === "string"
        ? value
        : JSON.stringify(value ?? null, (_, v) =>
            typeof v === "bigint" ? String(v) : v
          )
    const cells = (
      after: Record<string, unknown>,
      before?: Record<string, unknown>
    ) =>
      Object.entries(after).map(([id, value]) => ({
        id,
        name: fieldNames.get(id) ?? id,
        before: before && display(before[id]),
        after: display(value),
      }))
    const target = { fileId: read.fileId, tableId, baseRevision: read.revision }
    if (!rowIds.length) {
      const result = await mutate("pasteRows", [tableId, rows])
      const revision = String(result.revision)
      const ids = result.createdRowIds ?? []
      const changeId = recordChange(
        session,
        {
          ...summary,
          rowIds: ids,
          diff:
            ids.length === rows.length
              ? {
                  kind: "rows",
                  rows: ids.map((id, i) => ({
                    id,
                    inserted: true,
                    cells: cells(rows[i].fields),
                  })),
                }
              : undefined,
        },
        ids.length === rows.length
          ? { kind: "insert", ...target, revision, ids }
          : undefined
      )
      return JSON.stringify({
        ...receipt,
        ...summary,
        revision,
        inserted: rows.length,
        changeId,
      })
    }
    const result = await mutate("updateRows", [
      tableId,
      rows.map(({ rowId, fields }) => ({ rowId: rowId!, fields })),
    ])
    const revision = String(result.revision)
    const updates = rows.map(({ fields, rowId }, index) => {
      const pick = (row: (typeof result.before)[number]) =>
        Object.fromEntries(
          Object.keys(fields).map((key) => [key, row[key] ?? null])
        )
      return {
        rowId: rowId!,
        fields: pick(result.before[index]),
        expected: pick(result.rows[index]),
      }
    })
    const changeId = recordChange(
      session,
      {
        ...summary,
        rowIds,
        diff: {
          kind: "rows",
          rows: updates.map((u) => ({
            id: u.rowId,
            inserted: false,
            cells: cells(u.expected, u.fields),
          })),
        },
      },
      { kind: "update", ...target, revision, updates }
    )
    return JSON.stringify({
      ...receipt,
      ...summary,
      revision,
      updated: rows.length,
      changeId,
    })
  }
  const snapshot = await applyAgentChange(
    {
      createView: (...args) => mutate("createView", args),
      updateView: (...args) => mutate("updateView", args),
      duplicateView: (...args) => mutate("duplicateView", args),
      createTable: (...args) => mutate("createTable", args),
      updateTable: (...args) => mutate("updateTable", args),
      addField: (...args) => mutate("addField", args),
      updateField: (...args) => mutate("updateField", args),
    },
    table,
    change
  )

  const updated =
    change.action === "create_table"
      ? snapshot.tables.find(
          (t) =>
            !file.snapshot.tables.some(
              (before) => before.table.id === t.table.id
            )
        )
      : snapshot.tables.find((t) => t.table.id === read.tableId)
  return JSON.stringify({
    ...receipt,
    changeId: recordChange(
      session,
      { path, table: updated?.table.name, tableId: updated?.table.id },
      change.action === "rename_table"
        ? {
            kind: "rename",
            baseRevision: read.revision,
            name: table.table.name,
            tableId: table.table.id,
            fileId: read.fileId,
            revision: String(snapshot.metadata.revision),
          }
        : undefined
    ),
    tableId: updated?.table.id,
    revision: String(snapshot.metadata.revision),
    tables: snapshot.tables.map((t) => t.table.name),
    table: updated?.table.name,
    views: updated?.views.map((v) => v.name),
    fields: updated?.fields.map((f) => f.name),
  })
}
