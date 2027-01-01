import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/**
 * The Vite production alias resolves `@eidos.space/eidos-file` to
 * `eidos-file-pure-entry.ts` (and the node-sqlite subpath to
 * `eidos-file-node-sqlite-entry.ts`). This guard keeps those entries
 * complete: every name production code value- or type-imports from the
 * barrel must be exported by the entry, and the entry may value-re-export
 * from `runtime-service.ts` only the two names not yet moved upstream.
 *
 * Files that legitimately use the JS runtime outside Lite production
 * bundles are excluded below; each must be removed from this list when it
 * stops importing the runtime (see the T08 report).
 */
const EXCLUDED_PRODUCTION_FILES = new Set([
  // Pite CLI/benchmark host; Lite production uses its own LiteSpaceHost.
  "packages/pite/src/hosts/defaults/node-space-host.ts",
])

const SERVICE_VALUE_ALLOWLIST = new Set([
  "EIDOS_RUNTIME_LIMITS",
  "isEidosFileFieldWritable",
])
const FORBIDDEN_VALUE_MODULES = new Set([
  "runtime",
  "sqlite-wasm",
  "browser",
  "better-sqlite3",
  "quickjs-entry",
])
const NODE_SQLITE_FORBIDDEN_VALUES = new Set([
  "createEidosFile",
  "openEidosFile",
])

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.."
)
const SCAN_ROOTS = [
  "apps/eidos-lite-desktop/src",
  "packages/eidos-file-ui/src",
  "packages/pite/src",
]

function importedNames(
  sourceText: string,
  specifier: string
): Array<{ name: string; typeOnly: boolean }> {
  const pattern = new RegExp(
    `import\\s+(type\\s+)?\\{([^}]+)\\}\\s*from\\s*["']${specifier.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    )}["']`,
    "g"
  )
  const names: Array<{ name: string; typeOnly: boolean }> = []
  for (const match of sourceText.matchAll(pattern)) {
    for (const part of match[2]!.split(",")) {
      const parsed = /^(type\s+)?([A-Za-z0-9_]+)(?:\s+as\s+.+)?$/.exec(
        part.trim()
      )
      if (!parsed) continue
      names.push({
        name: parsed[2]!,
        typeOnly: Boolean(match[1] || parsed[1]),
      })
    }
  }
  return names
}

function entryExports(sourceText: string): {
  values: Map<string, string>
  types: Set<string>
} {
  const values = new Map<string, string>()
  const types = new Set<string>()
  const pattern =
    /export\s+(type\s+)?\{([^}]+)\}\s*from\s*["'][^"']*\/([a-z0-9-]+)["']/g
  for (const match of sourceText.matchAll(pattern)) {
    const moduleName = match[3]!
    for (const part of match[2]!.split(",")) {
      const parsed =
        /^(type\s+)?([A-Za-z0-9_]+)(?:\s+as\s+([A-Za-z0-9_]+))?$/.exec(
          part.trim()
        )
      if (!parsed) continue
      const exported = parsed[3] ?? parsed[2]!
      if (match[1] || parsed[1]) types.add(exported)
      else values.set(exported, moduleName)
    }
  }
  return { values, types }
}

async function listProductionFiles(root: string): Promise<string[]> {
  const files: string[] = []
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name)
      if (entry.isDirectory()) await walk(fullPath)
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(fullPath)
    }
  }
  await walk(path.join(repoRoot, root))
  return files
}

function isScanned(relativePosix: string): boolean {
  if (EXCLUDED_PRODUCTION_FILES.has(relativePosix)) return false
  if (/\.test\.[^.]+$/.test(relativePosix)) return false
  if (relativePosix.includes(".test-helper.")) return false
  if (relativePosix.includes(".manual.")) return false
  if (/(^|\/)benchmark(\/|$)/.test(relativePosix)) return false
  return true
}

describe("Lite pure eidos-file entry completeness", () => {
  it("exports every barrel name Lite/UI/Pite production imports", async () => {
    const barrelEntry = await fs.readFile(
      path.join(
        repoRoot,
        "apps/eidos-lite-desktop/src/runtime/eidos-file-pure-entry.ts"
      ),
      "utf8"
    )
    const sqliteEntry = await fs.readFile(
      path.join(
        repoRoot,
        "apps/eidos-lite-desktop/src/runtime/eidos-file-node-sqlite-entry.ts"
      ),
      "utf8"
    )
    const barrel = entryExports(barrelEntry)
    const sqlite = entryExports(sqliteEntry)

    const missing: string[] = []
    let scanned = 0
    for (const root of SCAN_ROOTS) {
      for (const file of await listProductionFiles(root)) {
        const relative = path.relative(repoRoot, file).split(path.sep).join("/")
        if (!isScanned(relative)) continue
        scanned += 1
        const text = await fs.readFile(file, "utf8")
        for (const { name, typeOnly } of importedNames(
          text,
          "@eidos.space/eidos-file"
        )) {
          if (!typeOnly && barrel.values.has(name)) continue
          if (barrel.types.has(name) || barrel.values.has(name)) continue
          missing.push(`${relative}: ${name}`)
        }
        for (const { name } of importedNames(
          text,
          "@eidos.space/eidos-file/node-sqlite"
        )) {
          if (sqlite.types.has(name) || sqlite.values.has(name)) continue
          missing.push(`${relative}: node-sqlite ${name}`)
        }
      }
    }
    expect(scanned).toBeGreaterThan(100)
    expect(missing.sort()).toEqual([])
  })

  it("value-re-exports only from pure modules (plus the service allowlist)", async () => {
    const barrelEntry = await fs.readFile(
      path.join(
        repoRoot,
        "apps/eidos-lite-desktop/src/runtime/eidos-file-pure-entry.ts"
      ),
      "utf8"
    )
    const { values } = entryExports(barrelEntry)
    expect(values.size).toBeGreaterThan(50)
    for (const [name, moduleName] of values) {
      if (moduleName === "runtime-service") {
        expect(
          SERVICE_VALUE_ALLOWLIST.has(name),
          `${name} from runtime-service must move upstream before leaving the allowlist`
        ).toBe(true)
      } else {
        expect(
          FORBIDDEN_VALUE_MODULES.has(moduleName),
          `${name} must not value-re-export from ${moduleName}`
        ).toBe(false)
      }
    }
    expect(values.has("EidosFileRuntime")).toBe(false)
    expect(values.has("Runtime")).toBe(false)
    expect(values.has("EidosFileRuntimeDataSource")).toBe(false)
  })

  it("node-sqlite entry exposes no JS-runtime open/create wrappers", async () => {
    const sqliteEntry = await fs.readFile(
      path.join(
        repoRoot,
        "apps/eidos-lite-desktop/src/runtime/eidos-file-node-sqlite-entry.ts"
      ),
      "utf8"
    )
    const { values } = entryExports(sqliteEntry)
    for (const forbidden of NODE_SQLITE_FORBIDDEN_VALUES) {
      expect(values.has(forbidden)).toBe(false)
    }
    expect([...values.keys()].sort()).toEqual([
      "NodeSqliteConnectionPort",
      "NodeSqliteEidosFileConnection",
      "hasSqliteHeader",
      "mergeEidosSystemMetadataFiles",
      "planEidosSchemaMergeFiles",
    ])
  })
})
