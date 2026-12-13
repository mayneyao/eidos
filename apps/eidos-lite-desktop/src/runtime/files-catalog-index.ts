import { realpathSync, lstatSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { SPACE_FILE_METADATA_PATH } from "../shared/file-metadata"
import { syncFilesCatalog } from "./rust-runtime-adapter"

// Read the options from the physical declaration. Saved field names, storage
// keys and ignore rules can all differ from the original catalog defaults.
function catalogDefinition(db: DatabaseSync) {
  const row = db
    .prepare(`SELECT s.sql, s.name FROM sqlite_schema s JOIN eidos__tables t
    ON s.name=t.physical_name WHERE s.type='table' AND
    json_extract(t.settings_json,'$.vtabModule')='fs_meta' AND
    json_extract(t.settings_json,'$.vtabConfig.root')='..'`)
    .get()
  if (!row) return null
  const args = parseFsMetaArguments(String(row.sql))
  if (!args) throw new Error("Invalid Space file catalog declaration")
  if (args.get("root") !== "..")
    throw new Error("Invalid Space file catalog root")
  return { name: String(row.name), args }
}

export function parseFsMetaArguments(sql: string) {
  const declaration =
    /^CREATE\s+VIRTUAL\s+TABLE\s+(?:"(?:[^"]|"")*"|[\w]+)\s+USING\s+fs_meta\s*\(([\s\S]*)\)$/iu.exec(
      sql
    )
  if (!declaration) return null
  const args = new Map<string, string>()
  let remaining = declaration[1]!.trim()
  while (remaining) {
    const arg = /^(\w+)\s*=\s*'((?:[^']|'')*)'\s*(,|$)/u.exec(remaining)
    if (!arg || args.has(arg[1]!.toLowerCase())) return null
    args.set(arg[1]!.toLowerCase(), arg[2]!.replaceAll("''", "'"))
    remaining = remaining.slice(arg[0].length).trimStart()
  }
  return args
}

function argumentsSql(args: Map<string, string>) {
  return Array.from(
    args,
    ([key, value]) => `${key}='${value.replaceAll("'", "''")}'`
  )
}

export function prepareCachedCatalog(db: DatabaseSync, readOnly: boolean) {
  const catalog = catalogDefinition(db)
  if (!catalog) return
  const table = `"${catalog.name.replaceAll('"', '""')}"`
  if (!readOnly && !catalog.args.has("index")) {
    db.exec("BEGIN IMMEDIATE")
    try {
      const current = catalogDefinition(db)
      if (
        current &&
        current.name === catalog.name &&
        !current.args.has("index")
      ) {
        current.args.set("index", "cached")
        db.exec(`DROP TABLE ${table}`)
        db.exec(
          `CREATE VIRTUAL TABLE ${table} USING fs_meta(${argumentsSql(current.args).join(", ")})`
        )
      }
      db.exec("COMMIT")
    } catch (error) {
      db.exec("ROLLBACK")
      throw error
    }
  }
  // Build a missing cache before handing the first Files view to the renderer.
  if (
    catalog.args.get("index") === "cached" ||
    (!readOnly && !catalog.args.has("index"))
  )
    db.prepare(`SELECT id FROM ${table} LIMIT 1`).get()
}

export function scanFilesCatalog(root: string, paths?: string[]) {
  const file = path.join(root, SPACE_FILE_METADATA_PATH)
  if (
    realpathSync(file) !==
      path.join(realpathSync(root), SPACE_FILE_METADATA_PATH) ||
    !lstatSync(file).isFile()
  )
    throw new Error("Invalid Space file catalog path")
  const source = new DatabaseSync(file, { readOnly: true })
  let catalog
  try {
    catalog = catalogDefinition(source)
  } finally {
    source.close()
  }
  if (!catalog) throw new Error("File catalog is unavailable")
  syncFilesCatalog(root, argumentsSql(catalog.args), paths)
}
