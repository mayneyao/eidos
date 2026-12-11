import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { expect, it } from "vitest"
import {
  createEidosLiteFileRuntime,
  openEidosLiteFileRuntime,
} from "./eidos-file-runtime"

it.each(["rust", "js"])(
  "reopens a file after deleting an imported CSV table in %s",
  async (backend) => {
    const root = await mkdtemp(path.join(tmpdir(), "eidos-csv-reopen-"))
    const file = path.join(root, "Assets", "assets.eidos")
    const previous = process.env.EIDOS_LITE_RUNTIME_BACKEND
    process.env.EIDOS_LITE_RUNTIME_BACKEND = backend
    let opened: Awaited<ReturnType<typeof openEidosLiteFileRuntime>> | undefined
    try {
      await mkdir(path.dirname(file))
      opened = await createEidosLiteFileRuntime(file, "Assets")
      const csv = path.join(root, "Imported.csv")
      await writeFile(csv, "Name,Value\nImported row,123\n")
      const info = await stat(csv)
      const imported = await opened.importCsvFile(
        {
          sourcePath: csv,
          fileName: "Imported.csv",
          size: info.size,
          modifiedAtMs: info.mtimeMs,
        },
        {},
        "import"
      )
      const next = await opened.source.createTable({ name: "Second" })
      const survivor = next.tables.find(
        (table) => table.table.name === "Second"
      )!
      const label = survivor.fields.find((field) => field.isRecordLabel)!
      const row = await opened.source.insertRow(survivor.table.id, {
        [label.id]: "Survivor",
      })
      await opened.source.deleteTable(imported.result.table.id)
      await opened.close()
      opened = undefined
      opened = await openEidosLiteFileRuntime(file)
      expect(opened.initialSnapshot.tables.map((t) => t.table.name)).toEqual([
        "Table 1",
        "Second",
      ])
      expect(
        (await opened.source.getRow(survivor.table.id, String(row.row._id)))?.[
          label.id
        ]
      ).toBe("Survivor")
    } finally {
      await opened?.close()
      if (previous === undefined) delete process.env.EIDOS_LITE_RUNTIME_BACKEND
      else process.env.EIDOS_LITE_RUNTIME_BACKEND = previous
      await rm(root, { recursive: true, force: true })
    }
  }
)
