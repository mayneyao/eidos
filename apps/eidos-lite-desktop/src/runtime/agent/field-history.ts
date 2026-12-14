import type {
  PiActivity,
  PiChangeSet,
  PiFieldDiff,
  PiFieldState,
} from "../../shared/agent/pi"

type Field = PiFieldState & { id: string; name: string }
function state(value: unknown): PiFieldState | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("type" in value) ||
    typeof value.type !== "string"
  )
    return
  const options = "options" in value ? value.options : []
  if (
    !Array.isArray(options) ||
    !options.every(
      (o) => typeof o?.name === "string" && typeof o.color === "string"
    )
  )
    return
  return {
    type: value.type,
    options: options.map((o) => ({ name: o.name, color: o.color })),
  }
}

// Old receipts only have the surrounding schema reads. Never read today's
// database to display a historical change.
export class FieldHistory {
  private previous?: { path: string; table: string; fields: Field[] }
  private pending?: {
    summary: PiChangeSet
    before: Field
    revision: string
    target: unknown
  }
  readonly changes = new Map<string, PiChangeSet>()

  reset() {
    this.previous = undefined
    this.pending = undefined
  }

  observe(
    a: PiActivity,
    args: Record<string, unknown> | undefined,
    text: string,
    details: unknown
  ) {
    const { filePath: path, changeId, action } = a
    const previous = this.previous
    const pending = this.pending
    this.reset()
    if (!path || a.status !== "done" || a.preview) return
    let data
    try {
      data = JSON.parse(text)
    } catch {
      return
    }
    if (typeof data?.table !== "string") return
    if (a.name === "eidos_query") {
      if (!Array.isArray(data.schema?.fields)) return
      const fields: Field[] = []
      for (const f of data.schema.fields) {
        const value = state(f)
        if (value && typeof f.id === "string" && typeof f.name === "string")
          fields.push({ id: f.id, name: f.name, ...value })
      }
      this.previous = { path, table: data.table, fields }
      if (
        !pending ||
        pending.summary.path !== path ||
        pending.summary.table !== data.table
      )
        return
      const before = pending.before
      const after = fields.find(
        (f) => f.id === before.id && f.name === before.name
      )
      if (
        !after ||
        after.type !== pending.target ||
        !/^\d{1,20}$/.test(pending.revision)
      )
        return
      pending.summary.diff = {
        kind: "field",
        id: before.id,
        name: before.name,
        before: { type: before.type, options: before.options },
        after: { type: after.type, options: after.options },
        baseRevision: String(BigInt(pending.revision) - 1n),
        revision: pending.revision,
      }
      return
    }
    const field = args?.field
    if (
      !changeId ||
      data.saved !== true ||
      data.path !== path ||
      typeof data.tableId !== "string" ||
      (action !== "convert_field" && action !== "set_option_colors") ||
      typeof field !== "string"
    )
      return
    const summary: PiChangeSet = {
      path,
      table: data.table,
      tableId: data.tableId,
      status: "recorded",
      fields: [field],
    }
    this.changes.set(changeId, summary)
    const diff = (details as { fieldDiff?: Partial<PiFieldDiff> } | null)
      ?.fieldDiff
    if (
      diff?.kind === "field" &&
      typeof diff.id === "string" &&
      typeof diff.name === "string" &&
      typeof diff.baseRevision === "string" &&
      typeof diff.revision === "string" &&
      diff.revision === data.revision
    ) {
      const before = state(diff.before)
      const after = state(diff.after)
      if (before && after) {
        summary.fields = [diff.name]
        summary.diff = {
          kind: "field",
          id: diff.id,
          name: diff.name,
          before,
          after,
          baseRevision: diff.baseRevision,
          revision: diff.revision,
        }
        return
      }
    }
    if (
      previous?.path !== path ||
      previous.table !== data.table ||
      typeof data.revision !== "string"
    )
      return
    const before = previous.fields.find(
      (f) => f.id === field || f.name === field
    )
    if (before)
      this.pending = {
        summary,
        before,
        revision: data.revision,
        target: action === "convert_field" ? args?.targetType : before.type,
      }
  }
}
