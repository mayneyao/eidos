import type { DatabaseSync } from "node:sqlite"
import { parseFsMetaArguments } from "./files-catalog-index"
import { NodeSqliteConnectionPort } from "@eidos.space/eidos-file/node-sqlite"
import {
  canonicalizeEidosFileJson,
  ConnectionPortEidosFileConnection,
  decodeEidosFileValues,
  quoteIdentifier,
  type EidosFileRow,
  type FileEntry,
  type QueryResult,
  type SqlValue,
} from "@eidos.space/eidos-file"

/** Adapt the native catalog's database-relative URIs to its Space asset root.
 * Only fs_meta's system File column is adapted. Ordinary File values continue
 * through the canonical Runtime's unchanged containment validation.
 */
export class SpaceMetadataConnectionPort extends NodeSqliteConnectionPort {
  private readonly fileColumns = new Map<string, string>()
  private readonly pathsByEntry = new Map<string, string>()
  private catalog?: {
    tableId: string
    fieldId: string
    table: string
    declaration: string
  }
  readonly spaceFields: string[] = []
  readonly localFields: string[] = []

  constructor(database: DatabaseSync, readOnly: boolean, spaceCatalog = true) {
    super(database, { readOnly })
    const fields = database
      .prepare(`
      SELECT t.id AS table_id, t.physical_name AS table_name, f.physical_name AS column_name, f.id AS field_id,
        json_extract(t.settings_json, '$.vtabConfig.root') AS root, s.sql AS declaration
      FROM eidos__tables t JOIN eidos__fields f ON f.table_id = t.id
      JOIN main.sqlite_schema s ON s.type = 'table' AND s.name = t.physical_name
      WHERE json_extract(t.settings_json, '$.vtabModule') = 'fs_meta'
        AND f.type = 'file' AND f.physical_name = 'file'
        AND json_extract(f.settings_json, '$.isSystem') = 1
    `)
      .all()
    for (const field of fields) {
      if (
        !/^CREATE\s+VIRTUAL\s+TABLE\s+.+?\s+USING\s+fs_meta\s*\(/iu.test(
          String(field.declaration)
        )
      )
        continue
      if (field.root === ".") this.localFields.push(String(field.field_id))
      else if (field.root === ".." && spaceCatalog)
        this.spaceFields.push(String(field.field_id))
      else continue
      this.fileColumns.set(
        `${field.table_name}\0${field.column_name}`,
        field.root
      )
      // fs_meta point lookups do not apply scan exclusions. Only optimize
      // standard catalogs, and exclude hidden paths below.
      const declaration = String(field.declaration)
      const args = parseFsMetaArguments(declaration)
      if (
        fields.length === 1 &&
        args &&
        args.get("root") === field.root &&
        (!args.has("ignore") || args.get("ignore") === ".eidos")
      ) {
        this.catalog = {
          tableId: String(field.table_id),
          fieldId: String(field.field_id),
          table: String(field.table_name),
          declaration,
        }
      }
    }
  }

  /** Only use rows produced by this worker, never a path sent over IPC. */
  rememberFileRows(tableId: string, rows: readonly EidosFileRow[]): void {
    if (!this.catalog || this.catalog.tableId !== tableId) return
    for (const row of rows) {
      const value = row[this.catalog.fieldId]
      const path = row._id
      if (
        typeof value !== "string" ||
        value === "[]" ||
        typeof path !== "string" ||
        path.length > 4096 ||
        path.split("/").some((part) => !part || part.startsWith("."))
      )
        continue
      const entry = decodeEidosFileValues(value)[0]
      if (!entry) continue
      this.pathsByEntry.delete(entry.id)
      this.pathsByEntry.set(entry.id, path)
      if (this.pathsByEntry.size > 1024)
        this.pathsByEntry.delete(this.pathsByEntry.keys().next().value!)
    }
  }

  /** The hint only selects the row. Re-read live metadata and check the ID.
   * A second File column requires the general conflict-detecting lookup. */
  lookupFileRows(ids: readonly string[]): Map<string, FileEntry> | undefined {
    const catalog = this.catalog
    if (!catalog || !ids.every((id) => this.pathsByEntry.has(id))) return
    const fields = this.database
      .prepare(`
      SELECT f.id, t.id AS table_id, t.physical_name, f.physical_name AS column_name, s.sql
      FROM eidos__fields f JOIN eidos__tables t ON f.table_id=t.id
      LEFT JOIN main.sqlite_schema s ON s.type='table' AND s.name=t.physical_name
      WHERE f.type='file' AND f.physical_name IS NOT NULL LIMIT 2
    `)
      .all()
    const field = fields[0]
    if (
      fields.length !== 1 ||
      !field ||
      field.id !== catalog.fieldId ||
      field.table_id !== catalog.tableId ||
      field.physical_name !== catalog.table ||
      field.column_name !== "file" ||
      field.sql !== catalog.declaration
    )
      return
    const database = new ConnectionPortEidosFileConnection(this)
    const rows = database.query<{ value: string }>(
      `SELECT file AS value FROM main.${quoteIdentifier(catalog.table)} WHERE _id IN (${ids.map(() => "?").join(",")})`,
      ids.map((id) => this.pathsByEntry.get(id)!)
    )
    const found = new Map<string, FileEntry>()
    for (const row of rows) {
      for (const entry of decodeEidosFileValues(row.value)) {
        if (!ids.includes(entry.id) || found.has(entry.id)) return
        found.set(entry.id, entry)
      }
    }
    return found.size === ids.length ? found : undefined
  }

  private adapt(sql: string, result: QueryResult): QueryResult {
    const origins = this.database.prepare(sql).columns()
    const indexes = origins.flatMap((column, index) => {
      if (column.database !== "main") return []
      const root = this.fileColumns.get(`${column.table}\0${column.column}`)
      return root ? [{ index, rebase: root === ".." }] : []
    })
    for (const row of result.rows)
      for (const { index, rebase } of indexes) {
        const cell = row[index]
        // fs_meta exposes directories with SQL NULL in its attachment column.
        // The canonical File value for an entry without attachments is [].
        // Adapt at this native boundary, including catalogs created before
        // directory rows were supported, without rewriting their schema.
        if (cell?.tag === "null") {
          row[index] = { tag: "text", value: "[]" }
          continue
        }
        if (cell?.tag !== "text" || !rebase) continue
        const entries: unknown = JSON.parse(cell.value)
        if (!Array.isArray(entries))
          throw new Error("Invalid native metadata File value")
        const mapped = entries.map((entry: unknown) => {
          if (
            !entry ||
            typeof entry !== "object" ||
            !("uri" in entry) ||
            typeof entry.uri !== "string" ||
            !entry.uri.startsWith("../")
          )
            throw new Error("Invalid native metadata attachment path")
          return { ...entry, uri: entry.uri.slice(3) }
        })
        const encoded = canonicalizeEidosFileJson(mapped)
        decodeEidosFileValues(encoded)
        row[index] = { tag: "text", value: encoded }
      }
    return result
  }

  override query(sql: string, bindings: readonly SqlValue[] = []): QueryResult {
    return this.adapt(sql, super.query(sql, bindings))
  }

  override get(sql: string, bindings: readonly SqlValue[] = []) {
    const result = super.get(sql, bindings)
    if (result.row)
      this.adapt(sql, { columns: result.columns, rows: [result.row] })
    return result
  }
}
