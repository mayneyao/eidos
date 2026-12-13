import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { SpaceSession } from "./space-session"
import { GraftClient } from "../graft/graft-client"
import { GraftInProcessTransport } from "../graft/graft-in-process-transport"
import * as filters from "./filter-files"
import type { ExplorerFilesQuery } from "../../shared/explorer-file-list"
import { flattenSpaceTree } from "./space-paths"
import { SpacePathIndex } from "./path-search"
afterEach(() => vi.restoreAllMocks())

it("applies nested ignores only to loaded folders until a recursive search", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lite-lazy-"))
  const state = await fs.mkdtemp(path.join(os.tmpdir(), "lite-lazy-state-"))
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  const scan = vi.spyOn(filters, "readSpaceFilterTree")
  let session: SpaceSession | undefined
  try {
    await fs.mkdir(path.join(root, "docs"))
    await fs.writeFile(path.join(root, ".gitignore"), "*.tmp\n")
    await fs.writeFile(path.join(root, "docs/.gitignore"), "secret.md\n")
    for (const file of [
      "draft.tmp",
      "docs/secret.md",
      "docs/draft.tmp",
      "docs/public.md",
    ])
      await fs.writeFile(path.join(root, file), "test")
    session = await SpaceSession.create(root, state, { graft, readOnly: true })
    await session.snapshot()
    const browse = () =>
      session!.filterFiles([], null, true, undefined, "loaded")
    const initial = await browse()
    expect(initial.find((entry) => entry.name === "docs")).toMatchObject({
      childrenLoaded: false,
      children: [],
    })
    expect(initial.some((entry) => entry.name === "draft.tmp")).toBe(false)
    await session.loadDirectory("docs")
    const expanded = (await browse()).find((entry) => entry.name === "docs")
    expect(
      expanded?.children
        ?.filter((entry) => entry.name !== ".gitignore")
        .map((entry) => entry.name)
    ).toEqual(["public.md"])
    expect(scan).not.toHaveBeenCalled()
    await session.filterFiles([], null, true)
    expect(scan).toHaveBeenCalledOnce()
  } finally {
    await session?.close()
    await graft.close()
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(state, { recursive: true, force: true })
  }
})

it.each([true, false])(
  "defers recursive indexing until search (readOnly=%s)",
  async (readOnly) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "lite-index-"))
    const state = await fs.mkdtemp(path.join(os.tmpdir(), "lite-index-state-"))
    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const scan = vi.spyOn(SpacePathIndex.prototype, "ensureScanned")
    let session: SpaceSession | undefined
    try {
      await fs.mkdir(path.join(root, "nested"))
      session = await SpaceSession.create(root, state, { graft, readOnly })
      await session.snapshot()
      expect(await session.searchPaths("  ")).toEqual([])
      expect(scan).not.toHaveBeenCalled()
      await fs.writeFile(path.join(root, "nested", "first.md"), "note")
      expect(await session.searchPaths("first")).toMatchObject([
        { relativePath: "nested/first.md" },
      ])
      expect(scan).toHaveBeenCalledOnce()
    } finally {
      await session?.close()
      await graft.close()
      await fs.rm(root, { recursive: true, force: true })
      await fs.rm(state, { recursive: true, force: true })
    }
  }
)

it("filters system dates and sizes in a read-only Space without opening a metadata catalog", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "readonly-system-filter-session-")
  )
  const state = await fs.mkdtemp(
    path.join(os.tmpdir(), "readonly-system-filter-state-")
  )
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  let session: SpaceSession | undefined
  try {
    await fs.mkdir(path.join(root, "folder"))
    const file = path.join(root, "folder/notes.md")
    await fs.writeFile(file, "0123456789")
    const original = await fs.lstat(file)
    const modified = new Date("2026-11-18T08:00:00.000Z")
    await fs.utimes(file, original.atime, modified)
    session = await SpaceSession.create(root, state, { graft, readOnly: true })
    const query: ExplorerFilesQuery = {
      directory: null,
      filter: {
        type: "group",
        id: "root",
        conjunction: "and",
        children: [
          {
            type: "rule",
            id: "date",
            field: "file-system",
            operator: "matches",
            value: {
              type: "rule",
              field: "explorer:modifiedAt",
              operator: "is-in-calendar-period",
              value: { unit: "day", offset: 0 },
            },
          },
          {
            type: "rule",
            id: "size",
            field: "file-system",
            operator: "matches",
            value: {
              type: "rule",
              field: "explorer:size",
              operator: "greater-than",
              value: 9,
            },
          },
        ],
      },
      calendarExecution: {
        calendarQueryVersion: 2,
        calendarWindowVersion: 1,
        calendar: {
          timeZone: "Asia/Shanghai",
          timeZoneData: "2026f",
          weekStartsOn: 1,
        },
        referenceInstant: "2026-11-18T10:00:00.000Z",
      },
      sort: { by: "name", direction: "ascending" },
      sinceMs: 0,
      period: "recent",
      offset: 0,
      respectGitignore: false,
    }
    const page = await session.listExplorerFiles(query)
    expect(page.entries.map((entry) => entry.relativePath)).toEqual([
      "folder/notes.md",
    ])
    expect(page.referenceInstant).toBe(
      query.calendarExecution?.referenceInstant
    )
    const tree = await session.filterFiles(
      query.filter,
      query.directory,
      false,
      query.calendarExecution
    )
    expect(flattenSpaceTree(tree).map((entry) => entry.relativePath)).toEqual([
      "folder",
      "folder/notes.md",
    ])
    expect(await fs.readdir(root)).toEqual(["folder"])
    expect(await fs.readFile(file, "utf8")).toBe("0123456789")
    expect((await fs.lstat(file)).mtimeMs).toBe(modified.getTime())
  } finally {
    await session?.close()
    await graft.close()
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(state, { recursive: true, force: true })
  }
})

it("keeps ignored scan caches and Earlier counts separate, and refreshes edited ignore rules", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "recent-ignore-session-")
  )
  const state = await fs.mkdtemp(path.join(os.tmpdir(), "recent-ignore-state-"))
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  let session: SpaceSession | undefined
  const sinceMs = new Date(2026, 10, 2).getTime()
  const query: ExplorerFilesQuery = {
    directory: null,
    filter: [".md"],
    sort: { by: "name", direction: "ascending" },
    sinceMs,
    period: "recent",
    offset: 0,
  }
  try {
    for (const folder of ["generated", "notes"]) {
      await fs.mkdir(path.join(root, "project", folder), { recursive: true })
      for (const [name, time] of [
        ["new", sinceMs],
        ["old", sinceMs - 1],
      ] as const) {
        const file = path.join(root, "project", folder, `${name}.md`)
        await fs.writeFile(file, "fixture")
        await fs.utimes(file, new Date(time), new Date(time))
      }
    }
    await fs.writeFile(path.join(root, "project/.gitignore"), "generated/\n")
    session = await SpaceSession.create(root, state, { graft })
    const scan = vi.spyOn(filters, "readSpaceFilterTree")
    expect(
      (await session.listExplorerFiles(query)).entries.map(
        (f) => f.relativePath
      )
    ).toEqual(["project/notes/new.md"])
    expect(
      (
        await session.listExplorerFiles({ ...query, period: "earlier" })
      ).entries.map((f) => f.relativePath)
    ).toEqual(["project/notes/old.md"])
    expect((await session.listExplorerFiles(query)).earlierCount).toBe(1)
    const all = await session.listExplorerFiles({
      ...query,
      respectGitignore: false,
    })
    expect(all.entries).toHaveLength(2)
    expect(all.earlierCount).toBe(2)
    expect((await session.listExplorerFiles(query)).entries).toHaveLength(1)
    expect(scan).toHaveBeenCalledTimes(2)
    const byName = {
      type: "group" as const,
      id: "name-filter",
      conjunction: "and" as const,
      children: [
        {
          type: "rule" as const,
          id: "name",
          field: "name" as const,
          operator: "contains" as const,
          value: "new",
        },
      ],
    }
    expect(
      (
        await session.listExplorerFiles({ ...query, filter: byName })
      ).entries.map((entry) => entry.relativePath)
    ).toEqual(["project/notes/new.md"])
    expect(
      (
        await session.listExplorerFiles({
          ...query,
          filter: byName,
          respectGitignore: false,
        })
      ).entries
    ).toHaveLength(2)
    expect(
      (await session.filterFiles(byName, null, true)).flatMap(
        (folder) =>
          folder.children?.flatMap((child) => child.children ?? []) ?? []
      )
    ).toHaveLength(1)
    const tree = await session.filterFiles([".md"], null, true)
    expect(
      tree.flatMap(
        (folder) =>
          folder.children?.flatMap((child) => child.children ?? []) ?? []
      )
    ).toHaveLength(2)
    expect(scan).toHaveBeenCalledTimes(2)
    expect(
      (await session.filterFiles([".md"], null)).flatMap(
        (folder) =>
          folder.children?.flatMap((child) => child.children ?? []) ?? []
      )
    ).toHaveLength(4)
    expect(await session.filterFiles([".ts"], null, true)).toEqual([])
    expect(
      (await session.filterFiles([".md"], null, false)).flatMap(
        (folder) =>
          folder.children?.flatMap((child) => child.children ?? []) ?? []
      )
    ).toHaveLength(4)
    expect(scan).toHaveBeenCalledTimes(2)
    await fs.writeFile(path.join(root, "project/.gitignore"), "")
    await session.refreshExplorer()
    expect((await session.listExplorerFiles(query)).entries).toHaveLength(2)
    expect(scan).toHaveBeenCalledTimes(3)
  } finally {
    await session?.close()
    await graft.close()
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(state, { recursive: true, force: true })
  }
})
it("caches the filesystem scan between pages and invalidates it on explicit Explorer refresh", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-recent-files-"))
  const state = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-recent-state-"))
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  let session: SpaceSession | undefined
  const sinceMs = new Date(2026, 10, 2).getTime()
  const query: ExplorerFilesQuery = {
    directory: null,
    filter: [],
    sort: { by: "name", direction: "ascending" },
    sinceMs,
    period: "recent",
    offset: 0,
  }
  try {
    await fs.mkdir(path.join(root, "notes"))
    await Promise.all(
      Array.from({ length: 58 }, async (_, index) => {
        const file = path.join(
          root,
          "notes",
          String(index).padStart(2, "0") + ".md"
        )
        await fs.writeFile(file, "fixture")
        const modified = index < 3 ? sinceMs : sinceMs - 1
        await fs.utimes(file, new Date(modified), new Date(modified))
      })
    )
    session = await SpaceSession.create(root, state, { graft })
    await session.searchPaths("notes")
    const scan = vi.spyOn(filters, "readSpaceFilterTree")
    const recent = await session.listExplorerFiles(query)
    expect(recent.entries).toHaveLength(3)
    expect(recent.earlierCount).toBe(55)
    expect(
      (await session.listExplorerFiles({ ...query, period: "earlier" })).entries
    ).toHaveLength(50)
    expect(
      (
        await session.listExplorerFiles({
          ...query,
          period: "earlier",
          offset: 50,
        })
      ).entries
    ).toHaveLength(5)
    expect(scan).toHaveBeenCalledTimes(1)
    await fs.writeFile(path.join(root, "fresh.md"), "fresh")
    await session.refreshExplorer()
    expect(
      (await session.listExplorerFiles(query)).entries.map(
        (file) => file.relativePath
      )
    ).toContain("fresh.md")
    expect(scan).toHaveBeenCalledTimes(2)
    await expect(
      session.listExplorerFiles({ ...query, directory: "../outside" })
    ).rejects.toThrow()
  } finally {
    await session?.close()
    await graft.close()
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(state, { recursive: true, force: true })
  }
})
