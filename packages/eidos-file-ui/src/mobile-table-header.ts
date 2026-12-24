import {
  createContext,
  type createRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react"
import type { EidosFileTableSnapshot } from "@eidos.space/eidos-file"

export const MobileFilterTrigger = createContext<ReturnType<
  typeof createRef<HTMLButtonElement>
> | null>(null)

declare global {
  interface Window {
    eidosSelectTable?: (id: string) => void
  }
}

/** The native header presents table identity; the mounted editor owns selection. */
export function useMobileTableHeader(
  ...args: Parameters<typeof useMobileTableStatus>
) {
  return useMobileTableStatus(...args).reportRowCount
}

export function useMobileTableStatus(
  tables: readonly EidosFileTableSnapshot[],
  selected: string | undefined,
  select: (id: string) => Promise<void>,
  request: <T>(method: string, params?: unknown) => Promise<T>,
  onError: (error: unknown) => void,
  scope = selected,
  showTableTotal = false
) {
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const [result, setResult] = useState<{
    scope?: string
    count: number
  } | null>(null)
  const reportRowCount = useCallback(
    (count: number | null) => {
      setResult((previous) => {
        if (count === null) return previous?.scope === scope ? null : previous
        return previous?.scope === scope && previous?.count === count
          ? previous
          : { scope, count }
      })
    },
    [scope]
  )
  const latest = useRef({ tables, select, onError })
  latest.current = { tables, select, onError }
  // The library describes the whole file even when the active view has a filter.
  const fileRowCount =
    tables.length && tables.every(({ rowCount }) => rowCount >= 0)
      ? tables.reduce((sum, table) => sum + table.rowCount, 0)
      : undefined
  const serialized = JSON.stringify(
    tables.map(({ table, rowCount }) => ({
      id: table.id,
      name: table.name,
      rowCount: String(
        !showTableTotal &&
          table.id === selected &&
          result &&
          result.scope === scope
          ? result.count
          : rowCount
      ),
    }))
  )
  useEffect(() => {
    void request("editor.tables", {
      tables: JSON.parse(serialized),
      fileRowCount,
      selected: selected ?? "",
    }).catch((error) => latest.current.onError(error))
  }, [request, serialized, selected, fileRowCount])
  useEffect(() => {
    let switching = false
    const callback = (id: string) => {
      if (
        switching ||
        !latest.current.tables.some(({ table }) => table.id === id)
      )
        return
      switching = true
      void latest.current
        .select(id)
        .catch((error) => latest.current.onError(error))
        .finally(() => {
          switching = false
        })
    }
    window.eidosSelectTable = callback
    return () => {
      if (window.eidosSelectTable === callback) delete window.eidosSelectTable
    }
  }, [])
  return {
    reportRowCount,
    filterTrigger,
    resultCount: result?.scope === scope ? result?.count : undefined,
  }
}
