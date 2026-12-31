import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { openEidosLiteFileRuntime } from "../runtime/eidos-file-runtime"
import {
  PACKAGED_SMOKE_DENSE_ROW_COUNT,
  createPackagedSmokeDenseFixture,
  packagedSmokeDenseCsvPlan,
} from "./packaged-smoke-dense-fixture"

describe("packaged smoke dense fixture", () => {
  it("plans the Records table with the original fields and row count", () => {
    const plan = packagedSmokeDenseCsvPlan()
    expect(PACKAGED_SMOKE_DENSE_ROW_COUNT).toBe(100_000)
    expect(plan.tableName).toBe("Records")
    expect(plan.rowCount).toBe(100_000)
    expect(plan.columns).toMatchObject([
      {
        sourceIndex: 0,
        name: "Name",
        columnName: "Name",
        type: "record-label",
      },
      { sourceIndex: 1, name: "Score", columnName: "Score", type: "number" },
    ])
  })

  it("creates the file through the Rust runtime and imports every row in batches", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "eidos-lite-dense-smoke-"))
    const filePath = path.join(root, "dense-100000.eidos")
    try {
      await createPackagedSmokeDenseFixture(filePath, 1_200)
      const opened = await openEidosLiteFileRuntime(filePath)
      try {
        const table = opened.initialSnapshot.tables.find(
          (item) => item.table.name === "Records"
        )!
        expect(table).toBeDefined()
        const byName = new Map(table.fields.map((field) => [field.name, field]))
        expect(byName.get("Name")?.isRecordLabel).toBe(true)
        expect(byName.get("Score")?.type).toBe("number")
        const rows: Array<Record<string, unknown>> = []
        for (let offset = 0; ; offset += 500) {
          const page = await opened.source.getPage(
            table.table.id,
            offset,
            500,
            {}
          )
          rows.push(...page.rows)
          if (rows.length >= page.total || page.rows.length === 0) {
            expect(page.total).toBe(1_200)
            break
          }
        }
        const byScore = new Map(
          rows.map((row) => [row[byName.get("Score")!.id], row])
        )
        expect(byScore.size).toBe(1_200)
        expect(byScore.get(1)?.[byName.get("Name")!.id]).toBe("Record 000001")
        expect(byScore.get(1_200)?.[byName.get("Name")!.id]).toBe(
          "Record 001200"
        )
      } finally {
        await opened.close()
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
