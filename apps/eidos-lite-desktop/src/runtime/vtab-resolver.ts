import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { DatabaseSync } from "node:sqlite"

export function assertPortableFsMeta(database: DatabaseSync): void {
  try {
    const result = database.prepare("SELECT fs_meta_root_mode() AS mode").get()
    const capabilities = database
      .prepare("SELECT fs_meta_capabilities() AS capabilities")
      .get()
    const supported: unknown = JSON.parse(String(capabilities?.capabilities))
    if (
      result?.mode === "database" &&
      Array.isArray(supported) &&
      [
        "storage-keys",
        "metadata-rollback",
        "database-relative-uris",
        "attr-index",
      ].every((capability) => supported.includes(capability))
    )
      return
  } catch {
    /* Older extensions do not expose the capability probe. */
  }
  throw new Error(
    "The fs_meta extension is too old. Reinstall Lite with its bundled Hexis 0.8.0 extension."
  )
}

function vtabBinaryName(): string {
  if (process.platform === "darwin") return "libfs_meta.dylib"
  if (process.platform === "win32") return "fs_meta.dll"
  return "libfs_meta.so"
}

function isSupportedVTabModule(moduleName: string): boolean {
  return moduleName === "fs_meta" || moduleName === "vtab:fs_meta"
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

/** Candidate paths for the Node.js SQLite image, in priority order. */
function candidateVTabExtensionPaths(): string[] {
  const binaryName = vtabBinaryName()
  const candidates: string[] = []
  if (typeof process !== "undefined" && "resourcesPath" in process) {
    candidates.push(
      path.join(
        (process as unknown as { resourcesPath: string }).resourcesPath,
        "vtab",
        binaryName
      )
    )
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url))
  candidates.push(
    path.resolve(currentDir, "../../resources/vtab", binaryName),
    path.resolve(currentDir, "../resources/vtab", binaryName)
  )
  if (process.env.SQLITE_FS_META_PATH)
    candidates.push(process.env.SQLITE_FS_META_PATH)
  if (process.env.EIDOS_FS_META_PATH)
    candidates.push(process.env.EIDOS_FS_META_PATH)
  const siblingRepo = path.resolve(currentDir, "../../../../../sqlite-fs-meta")
  candidates.push(
    path.resolve(siblingRepo, "target/release", binaryName),
    path.resolve(siblingRepo, "target/debug", binaryName)
  )
  return candidates
}

/**
 * The independent image the Rust SQLite engine must load for a Node.js
 * extension path: `<dir>/native/<binary>` next to the Node.js image.
 * `scripts/prepare-vtab.mjs` copies the binary there because SQLite
 * extensions keep their host API pointer in module-global storage — the
 * same dynamic-library image must never be loaded into both engines in one
 * process.
 */
export function nativeSiblingExtensionPath(nodeExtensionPath: string): string {
  return path.join(
    path.dirname(nodeExtensionPath),
    "native",
    path.basename(nodeExtensionPath)
  )
}

/**
 * Resolves the absolute path to an authorized native SQLite virtual table
 * extension for loading into Node.js `node:sqlite`. Currently supports
 * 'fs_meta'.
 */
export function resolveVTabExtensionPath(moduleName: string): string | null {
  if (!isSupportedVTabModule(moduleName)) return null
  for (const candidate of candidateVTabExtensionPaths()) {
    if (path.isAbsolute(candidate) && isRegularFile(candidate)) return candidate
  }
  return null
}

/**
 * Resolves the independent native-sibling image to load into the Rust
 * SQLite engine. The Node.js image itself is never returned: when no
 * `<dir>/native/<binary>` sibling exists this returns `null` instead of
 * falling back to the Node.js path, which would corrupt both engines'
 * extension host state in one process.
 *
 * `candidatePaths` defaults to the same candidates as
 * {@link resolveVTabExtensionPath} and exists for focused tests.
 */
export function resolveNativeVTabExtensionPath(
  moduleName: string,
  candidatePaths: readonly string[] = candidateVTabExtensionPaths()
): string | null {
  if (!isSupportedVTabModule(moduleName)) return null
  for (const candidate of candidatePaths) {
    if (!path.isAbsolute(candidate)) continue
    const sibling = nativeSiblingExtensionPath(candidate)
    if (sibling === candidate) continue
    if (isRegularFile(sibling)) return sibling
  }
  return null
}
