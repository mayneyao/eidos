// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest"

import {
  canNavigateHistory,
  closeRecordLocation,
  initializeNavigationHistory,
  navigationHash,
  parseNavigationHash,
  pathMatchesPrefix,
  pushNavigationLocation,
  readNavigationHistory,
  replaceNavigationLocation,
  remapFileMetadataLocation,
} from "./navigation-history"

describe("Eidos Lite browser navigation history", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/")
    window.sessionStorage.clear()
  })

  it("round-trips canonical record, file, merge and release-note routes", () => {
    const locations = [
      { type: "agent" as const },
      { type: "agent" as const, page: "skills" as const },
      { type: "agent" as const, page: "extensions" as const },
      { type: "agent" as const, sessionId: null },
      { type: "agent" as const, sessionId: "abc/中文?#" },
      { type: "agent" as const, sessionId: "abc/中文?#", entryId: "a/b?#" },
      { type: "mobile-guide" as const },
      { type: "publish" as const },
      { type: "publish" as const, siteId: "site-123" },
      { type: "plugins" as const },
      { type: "plugins" as const, pluginId: "eidos.map" },
      { type: "plugin-page" as const, key: "eidos.journals/overview" },
      {
        type: "record" as const,
        path: "目录/a?#.eidos",
        tableId: "table/1",
        rowId: "row/?",
        viewId: "this week",
      },
      {
        type: "file" as const,
        path: "docs/a.html",
        openWith: "source" as const,
      },
      { type: "merge" as const, path: "a.eidos", tableName: "dev" },
      { type: "whats-new" as const, lang: "zh-CN" as const },
    ]
    for (const location of locations) {
      expect(
        parseNavigationHash(navigationHash("space", location))?.location
      ).toEqual(location)
    }
    expect(
      parseNavigationHash("#/spaces/s/files/a/tables/t/records")
    ).toBeNull()
    expect(parseNavigationHash("#/spaces/%ZZ")).toBeNull()
    expect(parseNavigationHash("#/spaces/s/pages/eidos.journals")).toBeNull()
    expect(
      parseNavigationHash("#/spaces/s/pages/eidos.journals/%ZZ")
    ).toBeNull()
  })

  it("restores plugin pages through a direct route and browser history", async () => {
    const page = {
      type: "plugin-page" as const,
      key: "eidos.journals/overview",
    }
    window.history.replaceState(null, "", navigationHash("s", page))
    expect(initializeNavigationHistory("s").location).toEqual(page)

    let snapshot = pushNavigationLocation(
      readNavigationHistory("s"),
      "s",
      "notes/today.md"
    )
    snapshot = pushNavigationLocation(snapshot, "s", page)
    expect(snapshot.location).toEqual(page)
    const back = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true })
    )
    window.history.back()
    await back
    expect(readNavigationHistory("s").location).toBe("notes/today.md")
  })

  it("migrates old routes without adding a history entry", () => {
    for (const hash of [
      "#/space/s/file/docs%2Fa.md",
      "#/space/s/record/a.eidos?table=t&row=r",
      "#/space/s/diff/history/a.eidos?commit=c&compare=b&table=dev",
    ]) {
      window.history.replaceState(null, "", hash)
      const expected = parseNavigationHash(hash)!.location
      const length = window.history.length
      const snapshot = initializeNavigationHistory("s")
      expect(snapshot.location).toEqual(expected)
      expect(window.location.hash).toBe(navigationHash("s", expected))
      expect(window.history.length).toBe(length)
    }
  })

  it("restores a direct record link and closes it to its table without adding history", () => {
    const location = {
      type: "record" as const,
      path: "a.eidos",
      tableId: "t",
      rowId: "r",
      viewId: "v",
    }
    window.history.replaceState(null, "", navigationHash("s", location))
    expect(initializeNavigationHistory("s").location).toEqual(location)
    const length = window.history.length
    closeRecordLocation("s", location)
    expect(readNavigationHistory("s").location).toEqual({
      ...location,
      rowId: null,
    })
    expect(window.history.length).toBe(length)
  })

  it("keeps release notes in the Space history across refresh", () => {
    let snapshot = initializeNavigationHistory("s")
    snapshot = pushNavigationLocation(snapshot, "s", "a.md")
    snapshot = pushNavigationLocation(snapshot, "s", {
      type: "whats-new",
      lang: "en",
    })
    expect(initializeNavigationHistory("s")).toEqual(snapshot)
    expect(readNavigationHistory("s")).toEqual(snapshot)
  })

  it("encodes the active Space and file in the URL", () => {
    const hash = navigationHash("space/一", "notes/road map.md")

    expect(hash).toBe("#/spaces/space%2F%E4%B8%80/files/notes%2Froad%20map.md")
    expect(parseNavigationHash(hash)).toEqual({
      spaceId: "space/一",
      location: "notes/road map.md",
    })
    expect(parseNavigationHash("#invalid")).toBeNull()
  })

  it("restores the catalog folder, view and record without storing folder scope in a view", () => {
    const location = {
      type: "record" as const,
      path: ".eidos/files.eidos",
      tableId: "files",
      rowId: "资料/a.txt",
      viewId: "gallery",
      directory: "资料",
    }
    const hash = navigationHash("space", location)
    expect(parseNavigationHash(hash)).toEqual({ spaceId: "space", location })
    const snapshot = initializeNavigationHistory("space")
    const next = pushNavigationLocation(snapshot, "space", location)
    expect(readNavigationHistory("space")).toEqual(next)
    expect(initializeNavigationHistory("space").location).toEqual(location)
    expect(
      parseNavigationHash(
        hash.replace("folder=%E8%B5%84%E6%96%99", "folder=..%2Foutside")
      )
    ).toBeNull()
  })

  it("keeps folder scope and row identity aligned with local rename, move and trash", () => {
    const location = {
      type: "record" as const,
      path: ".eidos/files.eidos",
      tableId: "files",
      rowId: "assets/nested/a.txt",
      viewId: "grid",
      directory: "assets/nested",
    }
    expect(remapFileMetadataLocation(location, "assets", "renamed")).toEqual({
      ...location,
      directory: "renamed/nested",
      rowId: "renamed/nested/a.txt",
    })
    expect(
      remapFileMetadataLocation(location, "assets/nested/a.txt", "other/a.txt")
    ).toEqual({ ...location, rowId: null })
    expect(remapFileMetadataLocation(location, "assets/nested", null)).toEqual({
      ...location,
      directory: "assets",
      rowId: null,
    })
    expect(remapFileMetadataLocation(location, "assets-other", null)).toBe(
      location
    )
  })

  it("round-trips table and record locations and restores them through browser history", async () => {
    const spaceId = "space/一"
    const table = {
      type: "record" as const,
      path: "资料/test.eidos",
      tableId: "table/1",
      rowId: null,
    }
    const record = { ...table, rowId: "row/?一" }
    let snapshot = initializeNavigationHistory(spaceId)
    snapshot = pushNavigationLocation(snapshot, spaceId, table)
    snapshot = pushNavigationLocation(snapshot, spaceId, record)
    expect(parseNavigationHash(window.location.hash)?.location).toEqual(record)
    const back = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true })
    )
    window.history.back()
    await back
    expect(readNavigationHistory(spaceId)?.location).toEqual(table)
    const forward = new Promise<void>((resolve) =>
      window.addEventListener("popstate", () => resolve(), { once: true })
    )
    window.history.forward()
    await forward
    expect(readNavigationHistory(spaceId)?.location).toEqual(record)
  })

  it("round-trips working and historical diff routes", () => {
    const working = {
      type: "version-diff" as const,
      mode: "changes" as const,
      path: "notes/road map.md",
    }
    const history = {
      type: "version-diff" as const,
      mode: "history" as const,
      path: "data/crm.eidos",
      tableName: "Sales / APAC",
      commitId: "c".repeat(64),
      commitParent: "a".repeat(64),
      comparisonParent: "b".repeat(64),
      commitParents: ["a".repeat(64), "b".repeat(64)],
    }

    expect(parseNavigationHash(navigationHash("space/一", working))).toEqual({
      spaceId: "space/一",
      location: working,
    })
    expect(parseNavigationHash(navigationHash("space/一", history))).toEqual({
      spaceId: "space/一",
      location: history,
    })
  })

  it("does not duplicate a diff route when its loaded inspection updates", () => {
    const spaceId = "space-id"
    const location = {
      type: "version-diff" as const,
      mode: "changes" as const,
      path: "data/crm.eidos",
      tableName: "Customers",
    }
    let snapshot = initializeNavigationHistory(spaceId)
    snapshot = pushNavigationLocation(snapshot, spaceId, location)

    const unchanged = pushNavigationLocation(snapshot, spaceId, {
      ...location,
    })

    expect(unchanged).toBe(snapshot)
    expect(unchanged).toMatchObject({ index: 1, length: 2 })
  })

  it("branches with browser URLs and restores forward availability", () => {
    const spaceId = "space-id"
    let snapshot = initializeNavigationHistory(spaceId)
    expect(snapshot).toMatchObject({ index: 0, length: 1, location: null })
    expect(window.location.hash).toBe(navigationHash(spaceId, null))

    snapshot = pushNavigationLocation(snapshot, spaceId, "notes/one.md")
    const firstEntryState = window.history.state
    snapshot = pushNavigationLocation(snapshot, spaceId, "notes/two.md")
    expect(snapshot).toMatchObject({
      index: 2,
      length: 3,
      location: "notes/two.md",
    })

    window.history.replaceState(
      firstEntryState,
      "",
      navigationHash(spaceId, "notes/one.md")
    )
    snapshot = readNavigationHistory(spaceId)
    expect(snapshot).toMatchObject({
      index: 1,
      length: 3,
      location: "notes/one.md",
    })
    expect(canNavigateHistory(snapshot, -1)).toBe(true)
    expect(canNavigateHistory(snapshot, 1)).toBe(true)

    snapshot = pushNavigationLocation(snapshot, spaceId, "notes/three.md")
    expect(snapshot).toMatchObject({
      index: 2,
      length: 3,
      location: "notes/three.md",
    })
    expect(canNavigateHistory(snapshot, 1)).toBe(false)
    expect(window.location.hash).toBe(navigationHash(spaceId, "notes/three.md"))
  })

  it("replaces a stale route without adding another history entry", () => {
    const spaceId = "space-id"
    let snapshot = initializeNavigationHistory(spaceId)
    snapshot = pushNavigationLocation(snapshot, spaceId, "deleted.eidos")
    const index = snapshot.index

    snapshot = replaceNavigationLocation(snapshot, spaceId, null)

    expect(snapshot).toMatchObject({ index, length: 2, location: null })
    expect(window.location.hash).toBe(navigationHash(spaceId, null))
  })

  it("matches active files within renamed or deleted directories", () => {
    expect(pathMatchesPrefix("projects/plan.eidos", "projects")).toBe(true)
    expect(pathMatchesPrefix("projects-old/plan.eidos", "projects")).toBe(false)
    expect(pathMatchesPrefix(null, "projects")).toBe(false)
  })
})
