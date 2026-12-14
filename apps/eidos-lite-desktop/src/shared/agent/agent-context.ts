import type {
  EidosFileTableSnapshot,
  EidosFileRowPage,
} from "@eidos.space/eidos-file"
import type { PiAttachment } from "./pi"

export function tableAttachment(
  relativePath: string,
  table: EidosFileTableSnapshot,
  page: EidosFileRowPage,
  fields = table.fields.filter((field) => !field.systemRole)
): PiAttachment {
  const sample = {
    table: table.table.name,
    total: page.total,
    columns: fields.map((f) => f.name),
    rowIds: [] as string[],
    rows: [] as unknown[][],
  }
  for (const row of page.rows) {
    sample.rowIds.push(String(row._id))
    sample.rows.push(
      fields.map((f) => {
        const cell = row[f.tableColumnName]
        if (typeof cell === "bigint") return String(cell)
        if (typeof cell === "string" && cell.length > 1000)
          return cell.slice(0, 999) + "…"
        return cell instanceof Uint8Array ? "[binary]" : cell
      })
    )
    if (JSON.stringify(sample).length > 24000) {
      sample.rows.pop()
      sample.rowIds.pop()
      break
    }
  }
  const content = JSON.stringify(sample)
  if (content.length > 24000) throw new Error("Too many columns to attach")
  return {
    kind: "table",
    tableName: table.table.name,
    name: relativePath + " / " + table.table.name,
    content,
  }
}
