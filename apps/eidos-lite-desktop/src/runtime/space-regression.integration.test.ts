import { createHash } from "node:crypto"
import { createReadStream, existsSync } from "node:fs"
import { copyFile, mkdir, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { serialize } from "node:v8"
import { expect, it } from "vitest"

import { SPACE_FILE_METADATA_PATH } from "../shared/file-metadata"
import {
  createEidosLiteFileRuntime,
  openEidosLiteFileRuntime,
} from "./eidos-file-runtime"
import { verifyCopyWrites } from "./space-regression-writes"

async function* files(root: string): AsyncGenerator<string> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name)
    if (entry.isDirectory()) yield* files(file)
    else if (entry.isFile() && /\.eidos$/i.test(entry.name)) yield file
  }
}

async function digest(file: string) {
  if (["-wal", "-journal"].some((ext) => existsSync(file + ext)))
    throw new Error("SQLite journal present. Close the Space and retry.")
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest("hex")
}

// Compare all original rows independently of the UI page size. The file
// revision and SQLite page allocation can legitimately change after writes.
function contents(copy: string) {
  const db = new DatabaseSync(copy, { readOnly: true })
  try {
    expect(db.prepare("PRAGMA quick_check").get()?.quick_check).toBe("ok")
    const hash = createHash("sha256")
    const tables = db
      .prepare("SELECT physical_name FROM eidos__tables ORDER BY id")
      .all()
    for (const { physical_name } of tables) {
      const name = String(physical_name).replaceAll('"', '""')
      hash.update(serialize(name))
      const rows = db.prepare('SELECT * FROM "' + name + '" ORDER BY _id')
      rows.setReadBigInts(true)
      for (const row of rows.iterate()) hash.update(serialize(row))
    }
    return hash.digest("hex")
  } finally {
    db.close()
  }
}

async function checkSpace(root: string) {
  const totals = { files: 0, tables: 0, views: 0, writes: 0 }
  const failures: string[] = []
  // Enumerate before creating copies, even when testing a parent of tmpdir.
  const paths: string[] = []
  for await (const file of files(root)) paths.push(file)
  expect(paths.length).toBeGreaterThan(0)
  for (const file of paths) {
    const relative = path.relative(root, file).split(path.sep).join("/")
    const catalog =
      relative.endsWith("/" + SPACE_FILE_METADATA_PATH) ||
      relative === SPACE_FILE_METADATA_PATH
    const dir = await mkdtemp(path.join(tmpdir(), "lite-regression-"))
    const copy = path.join(
      dir,
      catalog ? SPACE_FILE_METADATA_PATH : "fixture.eidos"
    )
    let phase = "copy"
    try {
      const original = await digest(file)
      await mkdir(path.dirname(copy), { recursive: true })
      await copyFile(file, copy)
      expect(await digest(copy)).toBe(original)
      phase = "baseline"
      const before = catalog ? undefined : contents(copy)
      phase = "open"
      const opened = await openEidosLiteFileRuntime(copy)
      const tables = opened.initialSnapshot.tables
      try {
        phase = "read"
        for (const { table, views } of tables) {
          await opened.source.getPage(table.id, 0, 32, {})
          totals.tables++
          for (const view of views) {
            await opened.source.getPage(table.id, 0, 32, {
              filter: view.filter,
              sorts: view.sorts,
            })
            totals.views++
          }
        }
      } finally {
        await opened.close()
      }
      if (!catalog) {
        phase = "edit"
        await verifyCopyWrites(copy)
        phase = "reopen"
        const reopened = await openEidosLiteFileRuntime(copy)
        try {
          expect(reopened.initialSnapshot.tables).toEqual(tables)
        } finally {
          await reopened.close()
        }
        phase = "compare"
        expect(contents(copy)).toBe(before)
        totals.writes++
      }
      phase = "source stability"
      expect(await digest(file)).toBe(original)
      totals.files++
    } catch (error) {
      // Don't include row contents or assertion diffs in a real Space report.
      if (!process.env.EIDOS_LITE_REGRESSION_SPACE) throw error
      const code =
        error instanceof Error && "code" in error
          ? String(error.code)
          : "failed"
      failures.push(relative + " (" + phase + ", " + code + ")")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  console.info("Space regression", totals)
  if (failures.length) throw new Error(failures.join("\n"))
  return totals
}

it("checks a nested file on an isolated copy", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lite-space-fixture-"))
  try {
    await mkdir(path.join(root, "nested"))
    const file = path.join(root, "nested", "sample.eidos")
    const fixture = await createEidosLiteFileRuntime(file, "Sample")
    await fixture.close()
    const before = await digest(file)
    expect(await checkSpace(root)).toMatchObject({ files: 1, writes: 1 })
    expect(await digest(file)).toBe(before)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30000)

const space = process.env.EIDOS_LITE_REGRESSION_SPACE
it.runIf(space || process.env.npm_lifecycle_event === "verify:space")(
  "checks the selected Space on temporary copies",
  async () => {
    if (!space || !path.isAbsolute(space))
      throw new Error("Expected an absolute Space path")
    await checkSpace(space)
  },
  600000
)
