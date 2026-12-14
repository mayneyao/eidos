import type { AgentDatabaseGrant } from "@eidos.space/plugin-sdk"
import type { JsonValue } from "@eidos.space/plugin-sandbox"
import type { SpaceSession } from "../../space/space-session"
import type { PluginStore } from "../../plugins/plugin-store"
import type { RuntimeCalls } from "../../../shared/contracts"

type Execute = (payload: JsonValue) => Promise<string>
type Check = () => Promise<void>
export type Consent = (
  name: string,
  grant: AgentDatabaseGrant,
  create: boolean
) => Promise<boolean>
type Event = "context" | "completed" | "tool" | "page"

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected database object")
  return value as Record<string, unknown>
}
function name(value: unknown) {
  if (typeof value !== "string" || !/^\p{L}[\p{L}\d _-]{0,47}$/u.test(value))
    throw Error("Invalid name")
  return value
}
function file(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\p{L}[\p{L}\d _-]{0,90}\.eidos$/u.test(value)
  )
    throw Error("Choose an .eidos file in the Space root")
  return value
}
type Opened = Awaited<ReturnType<SpaceSession["openEidosFile"]>>
async function create(
  session: SpaceSession,
  path: string,
  run: Execute,
  check: Check
) {
  const schema = record(JSON.parse(await run({ event: "schema" })))
  if (!Object.keys(schema).length || Object.keys(schema).length > 8)
    throw Error("Invalid tables")
  const names = Object.keys(schema).map(name)
  const tables = Object.entries(schema).map(([key, value]) => {
    const fields = Object.entries(record(value)).map(([field, target]) => {
      if (target !== null && !names.includes(name(target)))
        throw Error("Invalid relation")
      return {
        field: name(field),
        target: target === null ? null : name(target),
      }
    })
    if (fields.length > 12) throw Error("Too many fields")
    return { key, fields }
  })
  await check()
  await session.createEidosFile(null, path, "blank")
  const opened = await session.openEidosFile(path)
  const id = opened.sessionId
  let snap = opened.snapshot
  const guard = (revision: string, fileId: string) => {
    if (
      fileId !== snap.metadata.fileId ||
      revision !== String(snap.metadata.revision)
    )
      throw Error("Database changed")
  }
  for (const [i, { key }] of tables.entries()) {
    await check()
    snap =
      i === 0
        ? await session.callRuntime(
            id,
            "updateTable",
            [snap.tables[0]!.table.id, { name: key }],
            undefined,
            guard
          )
        : await session.callRuntime(
            id,
            "createTable",
            [{ name: key }],
            undefined,
            guard
          )
  }
  const tableId = (n: string) =>
    snap.tables.find((t) => t.table.name === n)!.table.id
  for (const { key, fields } of tables)
    for (const { field, target } of fields) {
      await check()
      snap = await session.callRuntime(
        id,
        "addField",
        [
          tableId(key),
          target
            ? {
                name: field,
                type: "relation",
                property: {
                  targetTableId: tableId(target),
                  direction: "forward",
                  cardinality: "many",
                  onDelete: "detach",
                },
              }
            : { name: field, type: "text" },
        ],
        undefined,
        guard
      )
    }
  return snap.metadata.fileId
}

async function readTables(session: SpaceSession, opened: Opened) {
  const tables: Record<string, JsonValue> = Object.create(null)
  const { snapshot, sessionId } = opened
  if (snapshot.tables.length > 8) throw Error("Database too large")
  let bytes = 0
  for (const t of snapshot.tables) {
    const rows: JsonValue[] = []
    for (let offset = 0; ; offset += 100) {
      const page = await session.callRuntime(sessionId, "getPage", [
        t.table.id,
        offset,
        100,
        {},
      ])
      if (!page.rows.length) break
      if (offset >= 1000) throw Error("Database row limit reached")
      for (const row of page.rows) {
        const out: Record<string, JsonValue> = Object.create(null)
        out._id = String(row._id)
        for (const f of t.fields) {
          if (f.type !== "text" && f.type !== "relation") continue
          const v = row[f.tableColumnName]
          out[f.name] =
            f.type === "relation"
              ? v
                ? JSON.parse(String(v))
                : []
              : String(v ?? "")
        }
        bytes += Buffer.byteLength(JSON.stringify(out))
        if (bytes > 400000) throw Error("Database snapshot too large")
        rows.push(out)
      }
      if (page.rows.length < 100) break
    }
    tables[t.table.name] = rows
  }
  return tables
}
async function apply(
  session: SpaceSession,
  opened: Opened,
  changes: unknown,
  check: Check
) {
  if (!Array.isArray(changes) || changes.length > 20)
    throw Error("Invalid changes")
  const { snapshot, sessionId } = opened
  let rev = String(snapshot.metadata.revision)
  const guard = (revision: string, id: string) => {
    if (id !== snapshot.metadata.fileId || revision !== rev)
      throw Error("Database changed. Refresh and retry.")
  }
  const refs = new Map<string, string>()
  for (const item of changes) {
    const { table, id, fields, ref, remove } = record(item)
    const t = snapshot.tables.find((t) => t.table.name === table)
    if (!t) throw Error("Unknown table")
    const data: RuntimeCalls["insertRow"]["args"][1] = {}
    if (!remove)
      for (const [key, value] of Object.entries(record(fields))) {
        const f = t.fields.find((f) => f.name === key)
        if (!f) throw Error("Unknown field")
        if (
          f.type === "text" &&
          typeof value === "string" &&
          value.length <= 8192
        )
          data[f.id] = value
        else if (
          f.type === "relation" &&
          Array.isArray(value) &&
          value.every((v) => typeof v === "string")
        )
          data[f.id] = value.map((v) => refs.get(v) ?? v)
        else throw Error("Expected text or relation")
      }
    await check()
    if (typeof id === "string") {
      const result =
        remove === true
          ? await session.callRuntime(
              sessionId,
              "deleteRows",
              [t.table.id, [id]],
              undefined,
              guard
            )
          : await session.callRuntime(
              sessionId,
              "updateRow",
              [t.table.id, id, data],
              undefined,
              guard
            )
      rev = String(result.revision)
    } else {
      if (remove || id !== undefined) throw Error("Expected row id")
      const result = await session.callRuntime(
        sessionId,
        "insertRow",
        [t.table.id, data],
        undefined,
        guard
      )
      if (typeof ref === "string") refs.set(ref, String(result.row._id))
      rev = String(result.revision)
    }
  }
}

export class AgentDatabaseHost {
  constructor(
    private store: PluginStore,
    private consent?: Consent
  ) {}
  private async grant(space: string, plugin: string, hash: string) {
    const config = await this.store.config()
    const binding = config.spaces[space]?.plugins[plugin]
    if (
      !binding?.enabled ||
      binding.agentApproval !== hash ||
      config.installed[plugin]?.hash !== hash
    )
      throw Error("Database permission revoked")
    const db = binding.database
    return db?.hash === hash ? db : null
  }
  async page(
    session: SpaceSession,
    plugin: string,
    hash: string,
    params: Record<string, unknown>,
    run: Execute,
    current: () => boolean
  ) {
    const space = session.canonical.id
    const manifest = (await this.store.read(hash)).manifest
    const db = manifest.agent?.database
    if (!db) throw Error("No database declared")
    const check = async () => {
      await this.grant(space, plugin, hash)
      if (!current()) throw Error("Page closed")
    }
    await check()
    if (params.action === "status") return this.grant(space, plugin, hash)
    if (params.action === "disconnect") {
      await this.store.bindDatabase(plugin, space, hash)
      return null
    }
    if (params.action === "connect") {
      const grant = {
        hash,
        path: file(params.path),
        fileId: "",
        context: !!db.context && params.context === true,
        completed: !!db.completed && params.completed === true,
      }
      const fresh = params.create === true
      if (!(await this.consent?.(manifest.name, grant, fresh)))
        throw Error("Cancelled")
      await check()
      if (fresh) grant.fileId = await create(session, grant.path, run, check)
      else {
        const { snapshot } = await session.openEidosFile(grant.path)
        const schema = record(JSON.parse(await run({ event: "schema" })))
        for (const [key, columns] of Object.entries(schema)) {
          const table = snapshot.tables.find((t) => t.table.name === key)
          if (
            !table ||
            !Object.entries({ Name: null, ...record(columns) }).every(
              ([field, target]) =>
                table.fields.some(
                  (f) =>
                    f.name === field &&
                    f.type === (target === null ? "text" : "relation")
                )
            )
          )
            throw Error("Incompatible database schema")
        }
        grant.fileId = snapshot.metadata.fileId
      }
      await check()
      await this.store.bindDatabase(plugin, space, hash, grant)
      return grant
    }
    if (
      params.action !== "request" ||
      typeof params.input !== "string" ||
      params.input.length > 8192
    )
      throw Error("Invalid request")
    return this.execute(
      session,
      plugin,
      hash,
      "page",
      { input: params.input },
      run,
      current,
      true
    )
  }
  async execute(
    session: SpaceSession,
    plugin: string,
    hash: string,
    event: Event,
    payload: Record<string, JsonValue>,
    run: Execute,
    current: () => boolean,
    write: boolean
  ) {
    const space = session.canonical.id
    const grant = await this.grant(space, plugin, hash)
    if (
      !grant ||
      !current() ||
      (event === "context" && !grant.context) ||
      (event === "completed" && !grant.completed)
    )
      throw Error("Database not connected")
    const check = async () => {
      if (
        JSON.stringify(await this.grant(space, plugin, hash)) !==
          JSON.stringify(grant) ||
        !current()
      )
        throw Error("Database grant changed")
    }
    const opened = await session.openEidosFile(file(grant.path))
    if (opened.snapshot.metadata.fileId !== grant.fileId)
      throw Error("Database replaced")
    const tables = await readTables(session, opened)
    await check()
    const { result, changes } = record(
      JSON.parse(await run({ ...payload, event, tables }))
    )
    if (changes !== undefined) {
      if (!write || session.readOnly || event === "context")
        throw Error("Read-only")
      await apply(session, opened, changes, check)
    }
    await check()
    return result ?? null
  }
}
