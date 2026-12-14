import { createContext, useEffect, useMemo, useRef, useState } from "react"
import type { EidosFileViewRendererProps } from "./eidos-file-editor-view"

type LocatedRow = { id: string; index: number }
export const ViewRowSelection = createContext<LocatedRow[] | undefined>(
  undefined
)

/** Resolve host selection requests against the displayed query, never table order. */
export function useViewRowSelection({
  source,
  table,
  view,
  query,
  selection,
  onError,
}: EidosFileViewRendererProps) {
  const tableId = table.table.id
  const ids = selection.rowIds.length ? selection.rowIds : undefined
  const scope = ids ? JSON.stringify([tableId, view?.id, query]) : ""
  // A fresh array represents a new navigation request. Changes to filters
  // invalidate pending positions, but must not reselect rows after a clear.
  const requestedScope = useMemo(() => scope, [ids, source])
  const report = useRef(onError)
  report.current = onError
  const [result, setResult] = useState<{
    ids: readonly string[]
    scope: string
    source: typeof source
    rows: LocatedRow[]
  }>()
  useEffect(() => {
    setResult(undefined)
    if (
      !ids ||
      scope !== requestedScope ||
      !source.getRowIndex ||
      (view && !["grid", "gallery"].includes(view.type))
    )
      return
    let cancelled = false
    const locate = async () => {
      const rows: LocatedRow[] = []
      // Bound outstanding runtime calls even for large selections.
      for (const id of new Set(ids)) {
        const index = await source.getRowIndex!(tableId, id, query)
        if (cancelled) return
        if (index !== null && index >= 0) rows.push({ id, index })
      }
      setResult({
        ids,
        source,
        scope,
        rows: rows.sort((a, b) => a.index - b.index),
      })
    }
    void locate().catch((error: unknown) => {
      if (!cancelled) report.current?.(error)
    })
    return () => {
      cancelled = true
    }
  }, [ids, source, scope, requestedScope])
  return result &&
    result.ids === ids &&
    result.scope === scope &&
    result.source === source
    ? result.rows
    : undefined
}
