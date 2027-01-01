import path from "node:path"
import { createEidosFileCsvImportPlan } from "@eidos.space/eidos-file"
import { beginLiteCsvImport } from "../runtime/lite-csv-native"
import { createRustRuntimeService } from "../runtime/rust-runtime-adapter"

export const PACKAGED_SMOKE_DENSE_ROW_COUNT = 100_000
const DENSE_IMPORT_BATCH_SIZE = 500

function denseRow(index: number): { Name: string; Score: number } {
  return {
    Name: `Record ${String(index + 1).padStart(6, "0")}`,
    Score: index + 1,
  }
}

export function packagedSmokeDenseCsvPlan(
  rowCount: number = PACKAGED_SMOKE_DENSE_ROW_COUNT
) {
  const inferenceRows = Array.from(
    { length: Math.min(2, rowCount) },
    (_, index) => {
      const row = denseRow(index)
      return [row.Name, String(row.Score)]
    }
  )
  return createEidosFileCsvImportPlan(
    {
      fileName: "Records.csv",
      header: ["Name", "Score"],
      inferenceRows,
      rowCount,
      skippedRowCount: 0,
      sampleRows: inferenceRows,
      issues: [],
    },
    {
      tableName: "Records",
      columns: [{ sourceIndex: 1, type: "number" }],
    }
  )
}

export async function createPackagedSmokeDenseFixture(
  filePath: string,
  rowCount: number = PACKAGED_SMOKE_DENSE_ROW_COUNT
): Promise<void> {
  const runtime = createRustRuntimeService(filePath, "Dense Grid")
  await runtime.close({ requestId: "packaged-smoke-dense-create" })
  const plan = packagedSmokeDenseCsvPlan(rowCount)
  const pending = beginLiteCsvImport(filePath, plan)
  try {
    for (let start = 0; start < rowCount; start += DENSE_IMPORT_BATCH_SIZE) {
      const end = Math.min(start + DENSE_IMPORT_BATCH_SIZE, rowCount)
      pending.append(
        Array.from({ length: end - start }, (_, offset) =>
          denseRow(start + offset)
        )
      )
    }
    pending.commit()
  } catch (error) {
    pending.rollback()
    throw error
  }
}

export function packagedSmokeDenseFilePath(spaceRoot: string): string {
  return path.join(spaceRoot, "dense-100000.eidos")
}
