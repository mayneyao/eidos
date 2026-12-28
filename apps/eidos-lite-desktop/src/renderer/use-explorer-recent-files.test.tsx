// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { useExplorerRecentFiles } from "./use-explorer-recent-files"
import type {
  ExplorerFilesPage,
  ExplorerFilesQuery,
} from "../shared/explorer-file-list"
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => vi.unstubAllGlobals())
const page: ExplorerFilesPage = {
  entries: [
    {
      name: "ready.md",
      relativePath: "ready.md",
      kind: "file",
      size: 1,
      modifiedAtMs: 1,
    },
  ],
  earlierCount: 60,
  total: 1,
  hasMore: false,
}
it("threads ignore options through both periods and discards replies from an older option", async () => {
  const pending: Array<{
    query: ExplorerFilesQuery
    resolve(page: ExplorerFilesPage): void
  }> = []
  vi.stubGlobal("eidosLite", {
    listExplorerFiles: (query: ExplorerFilesQuery) =>
      new Promise<ExplorerFilesPage>((resolve) =>
        pending.push({ query, resolve })
      ),
  })
  let current!: ReturnType<typeof useExplorerRecentFiles>
  function Harness({ respectGitignore }: { respectGitignore: boolean }) {
    current = useExplorerRecentFiles({
      spaceId: "one",
      directory: null,
      filter: [],
      sort: { by: "name", direction: "ascending" },
      sinceMs: 0,
      visible: true,
      refreshKey: "stable",
      respectGitignore,
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  try {
    await act(async () => root.render(<Harness respectGitignore={false} />))
    expect(pending[0]!.query.respectGitignore).toBe(false)
    await act(async () => pending[0]!.resolve(page))
    await act(async () => current.setExpanded(true))
    expect(pending[1]!.query).toMatchObject({
      respectGitignore: false,
      period: "earlier",
    })
    await act(async () => root.render(<Harness respectGitignore />))
    expect(pending[2]!.query).toMatchObject({
      respectGitignore: true,
      period: "recent",
    })
    await act(async () =>
      pending[1]!.resolve({
        ...page,
        entries: [{ ...page.entries[0]!, name: "old-option.md" }],
      })
    )
    await act(async () =>
      pending[2]!.resolve({
        ...page,
        entries: [{ ...page.entries[0]!, name: "filtered.md" }],
      })
    )
    expect(current.entries[0]!.name).toBe("filtered.md")
    expect(pending[3]!.query).toMatchObject({
      respectGitignore: true,
      period: "earlier",
      offset: 0,
    })
    await act(async () => pending[3]!.resolve({ ...page, entries: [] }))
    expect(current.earlier).toEqual([])
  } finally {
    await act(async () => root.unmount())
  }
})
function pagedEntries(count: number, prefix: string) {
  return Array.from({ length: count }, (_, index) => ({
    name: `${prefix}${index}.md`,
    relativePath: `${prefix}${index}.md`,
    kind: "file" as const,
    size: 1,
    modifiedAtMs: 1,
  }))
}
it("keeps loaded Earlier pages when Retry refetches after a failure", async () => {
  // The main process slices Earlier at a fixed page size; reproduce that
  // contract so offsets are exercised against real page boundaries.
  const PAGE_SIZE = 50
  const allEarlier = pagedEntries(120, "earlier-")
  let failures = 0
  const list = vi.fn(async (query: ExplorerFilesQuery) => {
    if (query.period === "recent") {
      return {
        entries: page.entries,
        earlierCount: allEarlier.length,
        total: 1,
        hasMore: false,
      }
    }
    if (query.period === "earlier" && failures > 0) {
      failures -= 1
      throw new Error("transient")
    }
    return {
      entries: allEarlier.slice(query.offset, query.offset + PAGE_SIZE),
      earlierCount: allEarlier.length,
      total: allEarlier.length,
      hasMore: query.offset + PAGE_SIZE < allEarlier.length,
    }
  })
  vi.stubGlobal("eidosLite", { listExplorerFiles: list })
  let current!: ReturnType<typeof useExplorerRecentFiles>
  function Harness() {
    current = useExplorerRecentFiles({
      spaceId: "one",
      directory: null,
      filter: [],
      sort: { by: "name", direction: "ascending" },
      sinceMs: 0,
      visible: true,
      refreshKey: "stable",
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  try {
    await act(async () => root.render(<Harness />))
    await act(async () => current.setExpanded(true))
    expect(current.earlier).toHaveLength(PAGE_SIZE)
    await act(async () => current.loadMore())
    expect(current.earlier).toHaveLength(PAGE_SIZE * 2)
    // A failing refresh surfaces an error; Retry must restore both pages,
    // not silently drop back to the first page.
    failures = 1
    await act(async () => current.retry())
    await act(async () => {})
    await act(async () => {})
    expect(current.error).toBeTruthy()
    await act(async () => current.retry())
    await act(async () => {})
    await act(async () => {})
    expect(current.error).toBeUndefined()
    expect(current.earlier).toHaveLength(PAGE_SIZE * 2)
    expect(current.earlier[0]!.relativePath).toBe("earlier-0.md")
    expect(current.earlier.at(-1)!.relativePath).toBe("earlier-99.md")
  } finally {
    await act(async () => root.unmount())
  }
})
it("keeps the raw next offset when an insertion lands mid-refresh", async () => {
  const PAGE_SIZE = 50
  let allEarlier = pagedEntries(120, "earlier-")
  const offsets: number[] = []
  let insertAfterFirstRefreshPage = false
  const list = vi.fn(async (query: ExplorerFilesQuery) => {
    if (query.period === "recent") {
      return {
        entries: page.entries,
        earlierCount: allEarlier.length,
        total: 1,
        hasMore: false,
      }
    }
    offsets.push(query.offset)
    const result = {
      entries: allEarlier.slice(query.offset, query.offset + PAGE_SIZE),
      earlierCount: allEarlier.length,
      total: allEarlier.length,
      hasMore: query.offset + PAGE_SIZE < allEarlier.length,
    }
    // Insertion between refresh page 1 and 2: the second page now starts
    // one entry earlier in server coordinates, overlapping page 1 by one.
    // The deduped list then has 99 entries for a raw offset of 100.
    if (insertAfterFirstRefreshPage && query.offset === 0) {
      insertAfterFirstRefreshPage = false
      allEarlier = [pagedEntries(1, "inserted-")[0]!, ...allEarlier]
    }
    return result
  })
  vi.stubGlobal("eidosLite", { listExplorerFiles: list })
  let current!: ReturnType<typeof useExplorerRecentFiles>
  let refresh = "one"
  function Harness() {
    current = useExplorerRecentFiles({
      spaceId: "one",
      directory: null,
      filter: [],
      sort: { by: "name", direction: "ascending" },
      sinceMs: 0,
      visible: true,
      refreshKey: refresh,
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  try {
    await act(async () => root.render(<Harness />))
    await act(async () => current.setExpanded(true))
    await act(async () => current.loadMore())
    expect(current.earlier).toHaveLength(PAGE_SIZE * 2)
    insertAfterFirstRefreshPage = true
    offsets.length = 0
    refresh = "two"
    await act(async () => root.render(<Harness />))
    // 100 raw entries fetched, 1 duplicate dropped by the overlap.
    expect(current.earlier).toHaveLength(PAGE_SIZE * 2 - 1)
    expect(offsets).toEqual([0, PAGE_SIZE])
    expect(
      new Set(current.earlier.map((entry) => entry.relativePath)).size
    ).toBe(PAGE_SIZE * 2 - 1)
    // Append resumes at the raw offset 100, not the deduped count 99
    // (which would re-fetch the last loaded entry as a duplicate).
    offsets.length = 0
    await act(async () => current.loadMore())
    expect(offsets).toEqual([PAGE_SIZE * 2])
    // Everything except the mid-refresh insertion, which the next full
    // refresh picks up; crucially no entry is duplicated.
    expect(current.earlier).toHaveLength(PAGE_SIZE * 2 - 1 + 21)
    expect(
      new Set(current.earlier.map((entry) => entry.relativePath)).size
    ).toBe(PAGE_SIZE * 2 - 1 + 21)
    expect(current.earlier.at(-1)!.relativePath).toBe("earlier-119.md")
  } finally {
    await act(async () => root.unmount())
  }
})
it("keeps ready data on view switches, fetches Earlier only on expansion, and rejects stale Space results", async () => {
  const pending: Array<{
    query: ExplorerFilesQuery
    resolve(page: ExplorerFilesPage): void
  }> = []
  const list = vi.fn(
    (query: ExplorerFilesQuery) =>
      new Promise<ExplorerFilesPage>((resolve) =>
        pending.push({ query, resolve })
      )
  )
  vi.stubGlobal("eidosLite", { listExplorerFiles: list })
  let current!: ReturnType<typeof useExplorerRecentFiles>
  function Harness({ visible = true, space = "first" }) {
    current = useExplorerRecentFiles({
      spaceId: space,
      directory: null,
      filter: [],
      sort: { by: "name", direction: "ascending" },
      sinceMs: 0,
      visible,
      refreshKey: "stable",
    })
    return null
  }
  const root = createRoot(document.createElement("div"))
  try {
    await act(async () => root.render(<Harness />))
    expect(current.loading).toBe(true)
    await act(async () => pending[0]!.resolve(page))
    expect(current.entries).toBe(page.entries)
    expect(current.expanded).toBe(false)
    await act(async () => root.render(<Harness visible={false} />))
    expect(current.entries).toBe(page.entries)
    await act(async () => root.render(<Harness />))
    expect(list).toHaveBeenCalledTimes(1)
    await act(async () => current.setExpanded(true))
    expect(pending[1]!.query).toMatchObject({ period: "earlier", offset: 0 })
    await act(async () => root.render(<Harness space="second" />))
    expect(current.entries).toEqual([])
    expect(current.expanded).toBe(false)
    await act(async () =>
      pending[1]!.resolve({
        ...page,
        entries: [{ ...page.entries[0]!, name: "stale.md" }],
      })
    )
    expect(current.earlier).toEqual([])
    await act(async () => pending[2]!.resolve({ ...page, entries: [] }))
    expect(current.entries).toEqual([])
  } finally {
    await act(async () => root.unmount())
  }
})
