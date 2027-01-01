import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  createEidosFileCsvImportPlan,
  eidosFileCsvRowToEidosFileRow,
  type EidosFileCsvImportPlan,
} from "@eidos.space/eidos-file"
import { describe, expect, it } from "vitest"
import {
  createEidosLiteFileRuntime,
  openEidosLiteFileRuntime,
} from "./eidos-file-runtime"
import { createFsMetaEidosFile } from "./fs-meta-file"
import { beginLiteCsvImport } from "./lite-csv-native"

function csvPlan(
  tableName: string,
  overrides: EidosFileCsvImportPlan["columns"] = []
): EidosFileCsvImportPlan {
  const rows = [
    ["Alpha", "1.5", "2027/1/2", "true"],
    ["Beta", "", "", ""],
  ]
  const plan = createEidosFileCsvImportPlan(
    {
      fileName: `${tableName}.csv`,
      header: ["Name", "Count", "Day", "Done"],
      inferenceRows: rows,
      rowCount: rows.length,
      skippedRowCount: 0,
      sampleRows: rows,
      issues: [],
    },
    { tableName }
  )
  for (const override of overrides) {
    const column = plan.columns[override.sourceIndex]!
    column.name = override.name
    column.columnName = override.columnName
    if (override.type) column.type = override.type
  }
  return plan
}

function csvRows(plan: EidosFileCsvImportPlan) {
  return [
    eidosFileCsvRowToEidosFileRow(
      ["Alpha", "1.5", "2027/1/2", "true"],
      2,
      plan
    ),
    eidosFileCsvRowToEidosFileRow(["Beta", "", "", ""], 3, plan),
  ]
}

async function withCreatedFile<T>(
  run: (filePath: string) => Promise<T>
): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), "eidos-lite-csv-native-"))
  const filePath = path.join(root, "native.eidos")
  const opened = await createEidosLiteFileRuntime(filePath, "CSV native")
  await opened.close()
  try {
    return await run(filePath)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe("beginLiteCsvImport", () => {
  it("creates a typed table in one transaction and reopens with committed rows", async () => {
    await withCreatedFile(async (filePath) => {
      const plan = csvPlan("Tasks", [
        {
          sourceIndex: 1,
          sourceName: "Count",
          name: "Total",
          columnName: "Total",
          type: "number",
        },
      ])
      const handle = beginLiteCsvImport(filePath, plan)
      expect(handle.table.name).toBe("Tasks")
      handle.append(csvRows(plan))
      handle.commit()
      expect(() => handle.append(csvRows(plan))).toThrow(/already finished/)
      handle.rollback()

      const opened = await openEidosLiteFileRuntime(filePath)
      try {
        const table = opened.initialSnapshot.tables.find(
          (item) => item.table.name === "Tasks"
        )!
        expect(table).toBeDefined()
        const byName = new Map(table.fields.map((field) => [field.name, field]))
        expect(byName.get("Name")?.isRecordLabel).toBe(true)
        expect(byName.get("Total")?.type).toBe("number")
        expect(byName.get("Day")?.type).toBe("date")
        expect(byName.get("Done")).toMatchObject({
          type: "checkbox",
          nullable: false,
        })
        const page = await opened.source.getPage(table.table.id, 0, 100, {})
        const rows = [...page.rows].sort((a, b) =>
          String(a[byName.get("Name")!.id]).localeCompare(
            String(b[byName.get("Name")!.id])
          )
        )
        expect(rows[0]![byName.get("Day")!.id]).toBe("2027-01-02")
        expect(rows[0]![byName.get("Done")!.id]).toBe(true)
        expect(rows[0]![byName.get("Total")!.id]).toBe(1.5)
        expect(rows[1]![byName.get("Done")!.id]).toBe(false)
        expect(rows[1]![byName.get("Total")!.id]).toBeNull()
      } finally {
        await opened.close()
      }
    })
  })

  it("rolls back appended rows and the new table", async () => {
    await withCreatedFile(async (filePath) => {
      const plan = csvPlan("Discarded")
      const handle = beginLiteCsvImport(filePath, plan)
      handle.append(csvRows(plan))
      handle.rollback()
      handle.rollback()

      const opened = await openEidosLiteFileRuntime(filePath)
      try {
        expect(
          opened.initialSnapshot.tables.map((item) => item.table.name)
        ).not.toContain("Discarded")
      } finally {
        await opened.close()
      }
    })
  })

  it("commits an empty table when nothing is appended", async () => {
    await withCreatedFile(async (filePath) => {
      const plan = csvPlan("Empty")
      const handle = beginLiteCsvImport(filePath, plan)
      handle.append([])
      handle.commit()

      const opened = await openEidosLiteFileRuntime(filePath)
      try {
        const table = opened.initialSnapshot.tables.find(
          (item) => item.table.name === "Empty"
        )!
        expect(table).toBeDefined()
        const page = await opened.source.getPage(table.table.id, 0, 100, {})
        expect(page.rows).toEqual([])
      } finally {
        await opened.close()
      }
    })
  })

  it("rejects an invalid typed value and leaves no table behind", async () => {
    await withCreatedFile(async (filePath) => {
      const plan = csvPlan("Broken")
      const handle = beginLiteCsvImport(filePath, plan)
      expect(() =>
        handle.append([{ Name: "Alpha", Count: 1, Day: "not-a-date", Done: 1 }])
      ).toThrow()
      handle.rollback()

      const opened = await openEidosLiteFileRuntime(filePath)
      try {
        expect(
          opened.initialSnapshot.tables.map((item) => item.table.name)
        ).not.toContain("Broken")
      } finally {
        await opened.close()
      }
    })
  })

  it("imports into a real fs_meta file with the extension loaded", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "eidos-lite-csv-fsmeta-"))
    const filePath = path.join(root, "files.eidos")
    let opened: Awaited<ReturnType<typeof openEidosLiteFileRuntime>> | undefined
    try {
      createFsMetaEidosFile(filePath)
      const plan = csvPlan("Imported")
      const handle = beginLiteCsvImport(filePath, plan)
      handle.append(csvRows(plan))
      handle.commit()

      opened = await openEidosLiteFileRuntime(filePath)
      const names = opened.initialSnapshot.tables.map((item) => item.table.name)
      // The virtual fs_meta table survives untouched alongside the new one.
      expect(names).toContain("files")
      expect(names).toContain("Imported")
      const table = opened.initialSnapshot.tables.find(
        (item) => item.table.name === "Imported"
      )!
      const byName = new Map(table.fields.map((field) => [field.name, field]))
      const page = await opened.source.getPage(table.table.id, 0, 100, {})
      expect(page.rows).toHaveLength(2)
      const labels = page.rows
        .map((record) => record[byName.get("Name")!.id])
        .sort()
      expect(labels).toEqual(["Alpha", "Beta"])
    } finally {
      await opened?.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
