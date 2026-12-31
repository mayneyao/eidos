import path from "node:path"
import type { NodeSqliteConnectionPort } from "@eidos.space/eidos-file/node-sqlite"
import { SPACE_FILE_METADATA_PATH } from "../shared/file-metadata"
import {
  createFsMetaEidosFileNative,
  ensureFsMetaDirectoryFieldNative,
} from "./lite-metadata-native"
import { resolveNativeVTabExtensionPath } from "./vtab-resolver"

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

function fsMetaExtensionPath(): string | null {
  // The Rust/SQLite (rusqlite) engine must load the independent native
  // sibling image, never the Node.js `node:sqlite` image: one dynamic
  // library image shared by both engines corrupts the extension host API.
  return resolveNativeVTabExtensionPath("fs_meta")
}

function filePathFromPort(port: NodeSqliteConnectionPort): string {
  const rows = port.database.prepare("PRAGMA database_list").all() as Array<
    Record<string, unknown>
  >
  const main = rows.find((row) => row.name === "main")
  const file = main?.file
  if (typeof file !== "string" || !file)
    throw new Error(
      "fs_meta directory field upgrade requires an on-disk Eidos File"
    )
  return file
}

/**
 * Place the native `is_dir` column in older writable Space catalogs.
 *
 * Native Rust implementation: one IMMEDIATE transaction, structural
 * validation before and semantic validation after, and exactly one atomic
 * revision increment when a field row changes. The legacy port overload is
 * retained for existing callers: the on-disk path is read from the port's
 * own `PRAGMA database_list`, never from IPC/user input. New callers should
 * prefer passing `filePath` (+ optionally the host-resolved extension path).
 */
export function ensureFsMetaDirectoryField(
  filePath: string,
  extensionPath?: string | null
): void
export function ensureFsMetaDirectoryField(port: NodeSqliteConnectionPort): void
export function ensureFsMetaDirectoryField(
  filePathOrPort: string | NodeSqliteConnectionPort,
  extensionPath?: string | null
): void {
  const filePath =
    typeof filePathOrPort === "string"
      ? filePathOrPort
      : filePathFromPort(filePathOrPort)
  const resolvedExtension =
    extensionPath === undefined ? fsMetaExtensionPath() : extensionPath
  ensureFsMetaDirectoryFieldNative(filePath, resolvedExtension)
}

/**
 * Creates an .eidos file backed by the `fs_meta` virtual table.
 *
 * This file contains full Eidos File Format 1.0 metadata (`eidos__meta`,
 * `eidos__tables`, `eidos__fields`, `eidos__views`, `eidos__features`) so
 * that Eidos Lite and Eidos File UI can treat it as a standard table with
 * Grid and Gallery views, while all row data is queried from and persisted
 * directly to filesystem extended attributes.
 *
 * Creation is native Rust (`create_fs_meta_eidos_file`); this host adapter
 * only derives the database-relative `root` and cached-index flag from the
 * file path and resolves the `fs_meta` extension through `vtab-resolver`.
 * A pre-existing non-empty file is refused natively.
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
  const extPath = fsMetaExtensionPath()
  if (!extPath) {
    throw new Error("Could not resolve sqlite-fs-meta extension (libfs_meta)")
  }
  const cached =
    root === ".." &&
    filePath.split(path.sep).slice(-2).join("/") === SPACE_FILE_METADATA_PATH
  createFsMetaEidosFileNative(
    filePath,
    extPath,
    JSON.stringify({
      title,
      tableName,
      root,
      namespace,
      ignore: options.ignore ?? [],
      customFields,
      cached,
    })
  )
}
