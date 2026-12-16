import { isDeepStrictEqual } from "node:util"
import type { State } from "./cases"
import type { EidosChangeRequest } from "../../../shared/agent/pi-eidos"

export function outsideRows(
  before: State,
  expected: State,
  trace: unknown[],
  selection?: number[]
) {
  const allowed = new Set(
    before.ids.filter(
      (_, i) =>
        !isDeepStrictEqual(
          before.rows[i],
          expected.rows[i].slice(0, before.fields.length)
        )
    )
  )
  const unexpected = new Set<string>()
  for (const item of trace) {
    const { req, result } = item as {
      req?: EidosChangeRequest
      result?: string
    }
    if (
      req?.type !== "eidos-write" ||
      !result?.startsWith("{") ||
      !JSON.parse(result).saved
    )
      continue
    const c = req.change
    if (c.action !== "update_rows" && c.action !== "update_row") continue
    const body: unknown = JSON.parse(c.content)
    const ids = c.selection
      ? selection?.map((i) => before.ids[i])
      : (c.rowIds ??
        (c.rowId
          ? [c.rowId]
          : Array.isArray(body)
            ? body.map((row) => row.rowId)
            : []))
    for (const id of ids ?? []) if (!allowed.has(id)) unexpected.add(id)
  }
  return [...unexpected].map((id) => ({
    id,
    record: before.rows[before.ids.indexOf(id)]?.[0],
  }))
}

export function grade(
  before: State,
  expected: State,
  after: State,
  trace: unknown[],
  selection?: number[]
) {
  const unexpected = outsideRows(before, expected, trace, selection)
  const stateOK =
    after.ids.length === after.rows.length &&
    new Set(after.ids).size === after.ids.length &&
    isDeepStrictEqual(
      { ...after, ids: after.ids.slice(0, before.ids.length) },
      expected
    )
  return { stateOK, unexpected }
}
