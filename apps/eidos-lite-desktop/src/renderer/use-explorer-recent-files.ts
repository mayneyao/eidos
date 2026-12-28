import { useEffect, useMemo, useRef, useState } from "react"
import type { ExplorerCalendarExecution } from "../shared/explorer-calendar"
import type { SpaceTreeEntry } from "../shared/contracts"
import type {
  ExplorerFilesPage,
  ExplorerFilesQuery,
} from "../shared/explorer-file-list"
import {
  explorerFilterSignature,
  type ExplorerFileFilter,
} from "./explorer-file-filter"
import type { ExplorerSort } from "./explorer-sort"
const EMPTY_FILES: SpaceTreeEntry[] = []

export function useExplorerRecentFiles(options: {
  spaceId: string
  directory: string | null
  filter: ExplorerFileFilter
  sort: ExplorerSort
  sinceMs: number
  visible: boolean
  refreshKey: object | string
  respectGitignore?: boolean
  calendarExecution?: ExplorerCalendarExecution
}) {
  const calendarKey = JSON.stringify(options.calendarExecution)
  const context = JSON.stringify([options.spaceId, options.directory])
  const signature = explorerFilterSignature(options.filter)
  const queryKey = useMemo(
    () => ({}),
    [
      context,
      signature,
      options.sort.by,
      options.sort.direction,
      options.sinceMs,
      options.respectGitignore,
      calendarKey,
    ]
  )
  const key = useMemo(() => ({}), [queryKey, options.refreshKey])
  const [recent, setRecent] = useState<{
    context: string
    key: object
    page: ExplorerFilesPage
  } | null>(null)
  const [earlier, setEarlier] = useState<{
    context: string
    key: object
    queryKey: object
    page: ExplorerFilesPage
    pages: number
  } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string>()
  const [retryToken, setRetryToken] = useState(0)
  const ready = useRef<object | null>(null)
  const moreRequest = useRef(0)
  const moreBusy = useRef(false)
  const latestKey = useRef(key)
  latestKey.current = key
  const query = (
    period: ExplorerFilesQuery["period"],
    offset = 0
  ): ExplorerFilesQuery => ({
    directory: options.directory,
    filter: options.filter,
    sort: options.sort,
    sinceMs: options.sinceMs,
    period,
    offset,
    respectGitignore: options.respectGitignore !== false,
    ...(options.calendarExecution
      ? {
          calendarExecution: {
            ...options.calendarExecution,
            ...(period === "earlier" &&
            recent?.key === key &&
            recent.page.referenceInstant
              ? { referenceInstant: recent.page.referenceInstant }
              : {}),
          },
        }
      : {}),
  })
  useEffect(() => {
    setExpanded(false)
  }, [context])
  useEffect(() => {
    if (!options.visible || ready.current === key) return
    let active = true
    setLoading(true)
    setError(undefined)
    void window.eidosLite
      .listExplorerFiles(query("recent"))
      .then(
        (page) => {
          if (!active) return
          ready.current = key
          setRecent({ context, key, page })
        },
        (cause: unknown) => {
          if (active)
            setError(cause instanceof Error ? cause.message : String(cause))
        }
      )
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [key, options.visible, retryToken])
  useEffect(() => {
    moreRequest.current += 1
    moreBusy.current = false
    setLoadingMore(false)
  }, [key])
  const loadEarlier = async (append = true) => {
    if (moreBusy.current || recent?.key !== key) return
    moreBusy.current = true
    setLoadingMore(true)
    setError(undefined)
    const request = ++moreRequest.current
    const appendCurrent = append && earlier?.key === key
    const retainPages =
      !append && earlier?.context === context && earlier.queryKey === queryKey
    const targetPages = retainPages ? Math.max(1, earlier.pages) : 1
    const byPath = new Map<string, SpaceTreeEntry>()
    if (appendCurrent) {
      for (const entry of earlier.page.entries)
        byPath.set(entry.relativePath, entry)
    }
    let loadedPages = 0
    let offset = byPath.size
    let lastPage: ExplorerFilesPage | undefined
    try {
      for (let index = 0; index < targetPages; index++) {
        if (request !== moreRequest.current || latestKey.current !== key) return
        const page = await window.eidosLite.listExplorerFiles(
          query("earlier", offset)
        )
        for (const entry of page.entries) {
          if (!byPath.has(entry.relativePath)) offset += 1
          byPath.set(entry.relativePath, entry)
        }
        lastPage = page
        loadedPages += 1
        if (!page.hasMore || page.entries.length === 0) break
      }
      if (
        request !== moreRequest.current ||
        latestKey.current !== key ||
        !lastPage
      )
        return
      setEarlier({
        context,
        key,
        queryKey,
        page: { ...lastPage, entries: [...byPath.values()] },
        pages: appendCurrent ? earlier.pages + loadedPages : loadedPages,
      })
    } catch (cause) {
      if (request === moreRequest.current && latestKey.current === key)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (request === moreRequest.current) {
        moreBusy.current = false
        setLoadingMore(false)
      }
    }
  }
  useEffect(() => {
    if (
      options.visible &&
      expanded &&
      recent?.key === key &&
      earlier?.key !== key
    )
      void loadEarlier(false)
  }, [expanded, key, recent?.key, options.visible])
  useEffect(
    () => () => {
      moreRequest.current += 1
    },
    []
  )
  const current = recent?.context === context ? recent.page : null
  const older = earlier?.context === context ? earlier.page : null
  return {
    entries: current?.entries ?? EMPTY_FILES,
    earlier: older?.entries ?? EMPTY_FILES,
    earlierCount: current?.earlierCount ?? 0,
    hasMore: older?.hasMore ?? true,
    expanded,
    setExpanded,
    loading: loading || (options.visible && recent?.key !== key && !error),
    loadingMore,
    error,
    retry: () => {
      ready.current = null
      setEarlier(null)
      setRetryToken((value) => value + 1)
    },
    loadMore: () => void loadEarlier(),
  }
}
