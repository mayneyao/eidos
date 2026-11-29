import { createHash } from "node:crypto"
import { DatabaseSync } from "node:sqlite"
import path from "node:path"
import {
  initializeEidosFileSchema,
  createEidosFileUuid,
  canonicalizeEidosFileJson,
  ConnectionPortEidosFileConnection,
  EidosFileRuntime,
  validateEidosFile,
  type EidosFileConnection,
} from "@eidos.space/eidos-file"
import { NodeSqliteConnectionPort } from "@eidos.space/eidos-file/node-sqlite"
import { assertPortableFsMeta, resolveVTabExtensionPath } from "./vtab-resolver"
import { SPACE_FILE_METADATA_PATH } from "../shared/file-metadata"

export interface FsMetaCustomField {
  name: string
  storageKey?: string
  type: "text" | "integer" | "select" | "multi-select"
  settings?: Record<string, unknown>
}

export interface CreateFsMetaEidosFileOptions {
  title?: string
  tableName?: string
  root?: string
  namespace?: string
  ignore?: string[]
  customFields?: FsMetaCustomField[]
}

const readOnlySystemSettings = canonicalizeEidosFileJson({
  isSystem: true,
  readOnly: true,
  writable: false,
})

function fsMetaDirectoryFieldId(tableId: string): string {
  // Independently upgraded copies of a Space share this Field ID.
  const hash = createHash("sha256")
    .update(`fs_meta:is_dir:${tableId}`)
    .digest("hex")
  return `${tableId.slice(0, 14)}7${hash.slice(0, 3)}-8${hash.slice(3, 6)}-${hash.slice(6, 18)}`
}

function registerFsMetaDirectoryField(
  connection: EidosFileConnection,
  tableId: string,
  createdAt: string,
  position: number | bigint
): void {
  connection.run(
    `INSERT INTO eidos__fields
      (id, table_id, name, physical_name, type, nullable, position, settings_json, created_at, updated_at)
      VALUES (?, ?, 'is_dir', 'is_dir', 'checkbox', 0, ?, ?, ?, ?)`,
    [
      fsMetaDirectoryFieldId(tableId),
      tableId,
      position,
      readOnlySystemSettings,
      createdAt,
      createdAt,
    ]
  )
}

/** Place the native column in older writable Space catalogs. */
export function ensureFsMetaDirectoryField(
  port: NodeSqliteConnectionPort
): void {
  const connection = new ConnectionPortEidosFileConnection(port)
  // The first preview placed the generated field at -1. A saved View can
  // still provide its own ordering after the field's default is corrected.
  const fieldsToPlace = () =>
    connection
      .query<{
        id: string
        created_at: string
        directory_field_id: string | null
        last_position: number | bigint
      }>(`
      SELECT t.id, t.created_at, f.id AS directory_field_id,
        max(0, coalesce((SELECT max(position) FROM eidos__fields WHERE table_id = t.id), 0)) AS last_position
      FROM eidos__tables t
      LEFT JOIN eidos__fields f ON f.table_id = t.id AND f.name = 'is_dir' COLLATE NOCASE
      WHERE json_extract(t.settings_json, '$.vtabModule') = 'fs_meta'
        AND json_extract(t.settings_json, '$.vtabConfig.root') = '..'
        AND (f.id IS NULL OR f.position = -1)
        AND EXISTS (
          SELECT 1 FROM pragma_table_xinfo(t.physical_name, 'main') c
          WHERE c.name = 'is_dir' AND c.type = 'INTEGER'
        )
    `)
      .filter(
        (table) =>
          table.directory_field_id === null ||
          table.directory_field_id === fsMetaDirectoryFieldId(table.id)
      )
  if (fieldsToPlace().length === 0) return
  port.transaction("write", () => {
    const tables = fieldsToPlace()
    if (
      tables.length === 0 ||
      !validateEidosFile(connection, { level: "structural" }).valid
    )
      return
    const runtime = new EidosFileRuntime(connection)
    if (runtime.hasUnsupportedDerivedFields()) return
    runtime.applyCanonicalMutation(() => {
      for (const table of tables) {
        // Append in existing catalogs so user field positions remain intact.
        const lastPosition = BigInt(table.last_position)
        const position =
          lastPosition < 9_223_372_036_854_775_807n
            ? lastPosition + 1n
            : lastPosition
        if (table.directory_field_id) {
          connection.run("UPDATE eidos__fields SET position = ? WHERE id = ?", [
            position,
            table.directory_field_id,
          ])
        } else {
          registerFsMetaDirectoryField(
            connection,
            table.id,
            table.created_at,
            position
          )
        }
      }
    })
  })
}

/**
 * Creates an .eidos file backed by the `fs_meta` virtual table.
 *
 * This file contains full Eidos File Format 1.0 metadata (`eidos__meta`, `eidos__tables`,
 * `eidos__fields`, `eidos__views`, `eidos__features`) so that Eidos Lite and
 * Eidos File UI can treat it as a standard table with Grid and Gallery views,
 * while all row data is queried from and persisted directly to filesystem extended attributes.
 */
export function createFsMetaEidosFile(
  filePath: string,
  options: CreateFsMetaEidosFileOptions = {}
): void {
  const title = options.title ?? "Files"
  const tableName = options.tableName ?? "files"
  const root =
    options.root === undefined
      ? "."
      : path.relative(
          path.dirname(path.resolve(filePath)),
          path.resolve(path.dirname(filePath), options.root)
        ) || "."
  const namespace = options.namespace ?? "space.eidos.meta"
  const customFields: FsMetaCustomField[] = options.customFields ?? [
    {
      name: "tags",
      type: "multi-select",
      settings: { options: [] },
    },
    {
      name: "rating",
      type: "integer",
      settings: {
        control: "rating",
        display: { kind: "rating", min: 0, max: 5 },
      },
    },
  ]

  const extPath = resolveVTabExtensionPath("fs_meta")
  if (!extPath) {
    throw new Error("Could not resolve sqlite-fs-meta extension (libfs_meta)")
  }

  const db = new DatabaseSync(filePath, { allowExtension: true })
  try {
    db.enableLoadExtension(true)
    db.loadExtension(extPath)
    db.enableLoadExtension(false)
    assertPortableFsMeta(db)

    // 1. Initialize Eidos File format schema
    const connection = new ConnectionPortEidosFileConnection(
      new NodeSqliteConnectionPort(db)
    )
    initializeEidosFileSchema(connection, { title })

    // 2. Feature registration
    const featureConfig = canonicalizeEidosFileJson({
      module: "fs_meta",
      root,
      namespace,
    })
    db.prepare(`
      INSERT INTO eidos__features (name, version, required, config_json)
      VALUES ('vtab:fs_meta', '1.0.0', 1, ?)
    `).run(featureConfig)

    // 3. Virtual table creation DDL
    const fieldsSql = JSON.stringify(
      customFields.map((f) => {
        const sqlType = f.type === "integer" ? "INTEGER" : "TEXT"
        return {
          name: f.name,
          type: sqlType,
          key: f.storageKey ?? f.name,
        }
      })
    )
    const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`
    const cached =
      root === ".." &&
      filePath.split(path.sep).slice(-2).join("/") === SPACE_FILE_METADATA_PATH
    db.exec(
      `CREATE VIRTUAL TABLE "${tableName.replaceAll('"', '""')}" USING fs_meta(root = ${sqlString(root)}, namespace = ${sqlString(namespace)}, fields = ${sqlString(fieldsSql)}${options.ignore?.length ? `, ignore = ${sqlString(options.ignore.join(","))}` : ""}${cached ? ", index='cached'" : ""});`
    )

    // 4. Metadata registration (eidos__tables, eidos__fields, eidos__views)
    const tableId = createEidosFileUuid()
    const now = new Date().toISOString()

    const idFieldId = createEidosFileUuid()
    const nameFieldId = createEidosFileUuid()
    const pathFieldId = createEidosFileUuid()
    const extFieldId = createEidosFileUuid()
    const sizeFieldId = createEidosFileUuid()
    const mimetypeFieldId = createEidosFileUuid()
    const createdFieldId = createEidosFileUuid()
    const updatedFieldId = createEidosFileUuid()
    const fileFieldId = createEidosFileUuid()

    const customFieldIds = customFields.map(() => createEidosFileUuid())

    const tableViewId = createEidosFileUuid()
    const galleryViewId = createEidosFileUuid()

    db.exec("BEGIN;")

    const tableSettings = canonicalizeEidosFileJson({
      tableType: "virtual",
      vtabModule: "fs_meta",
      capabilities: {
        insert: false,
        delete: false,
        update: true,
        alterSchema: true,
      },
      vtabConfig: {
        root,
        namespace,
      },
    })

    db.prepare(`
      INSERT INTO eidos__tables (id, name, physical_name, label_field_id, position, settings_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    `).run(tableId, tableName, tableName, nameFieldId, tableSettings, now, now)

    const defaultExtensionOptions = [
      // Images
      { name: "png", color: "green" },
      { name: "jpg", color: "green" },
      { name: "jpeg", color: "green" },
      { name: "gif", color: "green" },
      { name: "svg", color: "purple" },
      { name: "webp", color: "green" },
      { name: "ico", color: "green" },
      // Documents & Text
      { name: "md", color: "blue" },
      { name: "markdown", color: "blue" },
      { name: "txt", color: "gray" },
      { name: "pdf", color: "red" },
      { name: "doc", color: "blue" },
      { name: "docx", color: "blue" },
      { name: "xls", color: "green" },
      { name: "xlsx", color: "green" },
      { name: "csv", color: "green" },
      // Code & Web
      { name: "js", color: "yellow" },
      { name: "ts", color: "blue" },
      { name: "jsx", color: "cyan" },
      { name: "tsx", color: "cyan" },
      { name: "json", color: "yellow" },
      { name: "html", color: "orange" },
      { name: "css", color: "purple" },
      { name: "py", color: "blue" },
      { name: "rs", color: "orange" },
      { name: "sql", color: "pink" },
      // Media
      { name: "mp3", color: "purple" },
      { name: "wav", color: "purple" },
      { name: "mp4", color: "orange" },
      { name: "mov", color: "orange" },
      // Archives
      { name: "zip", color: "brown" },
      { name: "tar", color: "brown" },
      { name: "gz", color: "brown" },
      // Eidos
      { name: "eidos", color: "blue" },
    ]

    const selectSystemSettings = canonicalizeEidosFileJson({
      isSystem: true,
      readOnly: true,
      writable: false,
      options: defaultExtensionOptions,
    })

    const standardFields: Array<
      [string, string, string, string, string | null, number, number, string]
    > = [
      [
        idFieldId,
        "_id",
        "_id",
        "text",
        "row-id",
        0,
        -4,
        readOnlySystemSettings,
      ],
      [
        createdFieldId,
        "_created_at",
        "_created_at",
        "datetime",
        "created-time",
        0,
        -3,
        readOnlySystemSettings,
      ],
      [
        updatedFieldId,
        "_updated_at",
        "_updated_at",
        "datetime",
        "updated-time",
        0,
        -2,
        readOnlySystemSettings,
      ],
      [nameFieldId, "name", "name", "text", null, 0, 0, readOnlySystemSettings],
      [pathFieldId, "path", "path", "text", null, 0, 1, readOnlySystemSettings],
      [
        extFieldId,
        "extension",
        "extension",
        "select",
        null,
        1,
        3,
        selectSystemSettings,
      ],
      [
        sizeFieldId,
        "size",
        "size",
        "integer",
        null,
        1,
        4,
        readOnlySystemSettings,
      ],
      [
        mimetypeFieldId,
        "mimetype",
        "mimetype",
        "text",
        null,
        1,
        5,
        readOnlySystemSettings,
      ],
      [fileFieldId, "file", "file", "file", null, 0, 6, readOnlySystemSettings],
    ]

    const allFields = [
      ...standardFields,
      ...customFields.map(
        (
          f,
          idx
        ): [
          string,
          string,
          string,
          string,
          string | null,
          number,
          number,
          string,
        ] => {
          const isNonNull = f.type === "multi-select"
          const defaultSettings =
            f.type === "multi-select" || f.type === "select"
              ? { options: [] }
              : f.name === "rating"
                ? {
                    control: "rating",
                    display: { kind: "rating", min: 0, max: 5 },
                  }
                : {}
          const settings = canonicalizeEidosFileJson({
            ...defaultSettings,
            ...(f.settings ?? {}),
            vtabStorageKey: f.storageKey ?? f.name,
          })
          return [
            customFieldIds[idx]!,
            f.name,
            f.name,
            f.type,
            null,
            isNonNull ? 0 : 1,
            7 + idx,
            settings,
          ]
        }
      ),
    ]

    for (const f of allFields) {
      db.prepare(`
        INSERT INTO eidos__fields (id, table_id, name, physical_name, type, system_role, nullable, position, settings_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(f[0], tableId, f[1], f[2], f[3], f[4], f[5], f[6], f[7], now, now)
    }
    registerFsMetaDirectoryField(connection, tableId, now, 2)

    db.prepare(`
      INSERT INTO eidos__views (id, table_id, name, type, position, created_at, updated_at)
      VALUES (?, ?, 'All Files', 'grid', 1, ?, ?)
    `).run(tableViewId, tableId, now, now)

    const galleryLayout = canonicalizeEidosFileJson({
      coverField: fileFieldId,
      coverFit: "contain",
    })

    db.prepare(`
      INSERT INTO eidos__views (id, table_id, name, type, layout_json, position, created_at, updated_at)
      VALUES (?, ?, 'Gallery', 'gallery', ?, 2, ?, ?)
    `).run(galleryViewId, tableId, galleryLayout, now, now)

    db.exec("COMMIT;")
  } finally {
    db.close()
  }
}
