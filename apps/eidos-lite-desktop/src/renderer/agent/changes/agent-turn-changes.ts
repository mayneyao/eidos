import type {
  PiChangeSet,
  PiRowEdit,
  PiMessage,
} from "../../../shared/agent/pi"

export function turnReceipts(work?: PiMessage[]) {
  return [
    ...new Set(
      work?.flatMap(({ activity: a }) =>
        a?.status === "done" && !a.preview && a.changeId ? [a.changeId] : []
      )
    ),
  ]
}

// Only join continuous writes. A gap can be a manual edit or another agent.
export function mergeTurnChanges(receipts: (PiChangeSet | null)[]) {
  const files = new Map<string, PiChangeSet[]>()
  for (const receipt of receipts) {
    if (!receipt || receipt.status === "preview") continue
    const list = files.get(receipt.path) ?? []
    files.set(receipt.path, list)
    const last = list.at(-1)
    const diff = receipt.diff
    if (
      last &&
      last.tableId === receipt.tableId &&
      last.status === receipt.status
    ) {
      if (
        last.diff?.kind === "field" &&
        diff?.kind === "field" &&
        last.diff.id === diff.id &&
        last.diff.revision === diff.baseRevision &&
        JSON.stringify(last.diff.after) === JSON.stringify(diff.before)
      ) {
        last.diff.after = structuredClone(diff.after)
        last.diff.revision = diff.revision
        continue
      }
      if (
        last.diff?.kind === "text" &&
        diff?.kind === "text" &&
        last.diff.after === diff.before
      ) {
        last.diff.after = diff.after
        continue
      }
      if (last.diff?.kind === "rows" && diff?.kind === "rows") {
        const rows = new Map(last.diff.rows.map((r) => [r.id, r]))
        if (diff.rows.every((row) => continuous(rows.get(row.id), row))) {
          for (const row of diff.rows) {
            const prev = rows.get(row.id)
            if (!prev) last.diff.rows.push(structuredClone(row))
            else
              for (const cell of row.cells) {
                const prior = prev.cells.find((c) => c.id === cell.id)
                if (prior) prior.after = cell.after
                else
                  prev.cells.push({
                    ...cell,
                    before: prev.inserted ? undefined : cell.before,
                  })
              }
          }
          continue
        }
      }
    }
    list.push(structuredClone(receipt))
  }
  for (const list of files.values())
    for (const item of list) {
      if (item.diff?.kind === "rows") {
        for (const row of item.diff.rows)
          row.cells = row.cells.filter((c) => c.before !== c.after)
        item.diff.rows = item.diff.rows.filter(
          (r) => r.inserted || r.cells.length
        )
      }
    }
  return files
}
function continuous(prev: PiRowEdit | undefined, row: PiRowEdit) {
  if (!prev) return true
  return (
    !row.inserted &&
    row.cells.every((cell) => {
      const prior = prev.cells.find((c) => c.id === cell.id)
      return !prior || prior.after === cell.before
    })
  )
}
