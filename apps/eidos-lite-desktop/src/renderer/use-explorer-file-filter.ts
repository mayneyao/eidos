import { useEffect, useMemo, useState } from "react"
import type { ExplorerCalendarExecution } from "../shared/explorer-calendar"
import type { SpaceTreeEntry } from "../shared/contracts"
import {
  filterExplorerEntries,
  countExplorerFilterRules,
  isExplorerFilterGroup,
  explorerFilterSignature,
  hasExplorerHostFilter,
  type ExplorerFileFilter,
} from "./explorer-file-filter"

function treeSignature(entries: SpaceTreeEntry[]): string {
  return entries
    .map(
      (entry) =>
        `${entry.relativePath}:${entry.modifiedAtMs}:${entry.createdAtMs ?? ""}:${entry.size}:${entry.childrenLoaded === false ? "lazy" : ""}[${treeSignature(entry.children ?? [])}]`
    )
    .join("\n")
}

export function useExplorerFileFilter(
  spaceId: string,
  directory: string | null,
  filter: ExplorerFileFilter,
  entries: SpaceTreeEntry[],
  changes?: readonly string[],
  recursive = false,
  respectGitignore = false,
  calendarExecution?: ExplorerCalendarExecution
) {
  const fullTree = countExplorerFilterRules(filter) > 0 || recursive
  const active = fullTree || respectGitignore
  const context = JSON.stringify([spaceId, directory, respectGitignore])
  const requiresHost = hasExplorerHostFilter(filter)
  const [retryToken, setRetryToken] = useState(0)
  const scope = JSON.stringify([
    spaceId,
    directory,
    explorerFilterSignature(filter),
    fullTree,
    respectGitignore,
    ...(requiresHost && calendarExecution ? [calendarExecution] : []),
  ])
  const key = useMemo(
    () =>
      active && spaceId
        ? JSON.stringify([scope, treeSignature(entries), retryToken])
        : "",
    [active, spaceId, scope, entries, retryToken]
  )
  const [result, setResult] = useState<{
    key: string
    scope: string
    context: string
    entries: SpaceTreeEntry[]
    error?: string
  } | null>(null)
  useEffect(() => {
    if (!active || !spaceId) {
      // A completed recursive search can otherwise retain the whole Space.
      setResult(null)
      return
    }
    let cancelled = false
    const request = () =>
      void (
        !fullTree
          ? window.eidosLite.filterSpaceFiles(
              filter,
              directory,
              true,
              undefined,
              "loaded"
            )
          : requiresHost && calendarExecution
            ? window.eidosLite.filterSpaceFiles(
                filter,
                directory,
                respectGitignore,
                calendarExecution
              )
            : respectGitignore
              ? window.eidosLite.filterSpaceFiles(filter, directory, true)
              : window.eidosLite.filterSpaceFiles(filter, directory)
      ).then(
        (next) => {
          if (!cancelled) setResult({ key, scope, context, entries: next })
        },
        (cause: unknown) => {
          if (!cancelled)
            setResult((previous) => ({
              key,
              scope,
              context,
              entries:
                previous?.context === context &&
                (requiresHost || previous.scope === scope)
                  ? previous.entries
                  : requiresHost
                    ? entries
                    : filterExplorerEntries(entries, filter),
              error: cause instanceof Error ? cause.message : String(cause),
            }))
        }
      )
    // Keep local matches immediate while coalescing typing before a full scan.
    const timer = isExplorerFilterGroup(filter)
      ? window.setTimeout(request, 120)
      : undefined
    if (timer === undefined) request()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [key, scope, directory, spaceId, changes, active])
  return {
    entries: !active
      ? entries
      : result?.scope === scope
        ? result.entries
        : requiresHost
          ? result?.context === context
            ? result.entries
            : entries
          : filterExplorerEntries(entries, filter),
    loading: active && result?.key !== key,
    error: active && result?.key === key ? result.error : undefined,
    retry: () => setRetryToken((value) => value + 1),
  }
}
