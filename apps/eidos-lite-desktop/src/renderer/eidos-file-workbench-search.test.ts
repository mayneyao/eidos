// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  decodeEidosFileValues,
  encodeEidosFileAttachmentPaths,
  type EidosFileSnapshot,
} from "@eidos.space/eidos-file"
import type {
  EidosFileQueryToolbar,
  EidosFileRelatedRecordPanel,
  EidosFileViewTabs,
} from "@eidos.space/eidos-file-ui"

import {
  RUNTIME_MUTATION_METHODS,
  type EidosLiteApi,
} from "../shared/contracts"
const observeAssetSession = vi.hoisted(() =>
  vi.fn<(session: unknown) => void>()
)
const relatedRecordFixture = vi.hoisted(() => ({ useActualPanel: false }))
type QueryToolbarProps = ComponentProps<typeof EidosFileQueryToolbar>
const observeQueryToolbar = vi.hoisted(() =>
  vi.fn<(props: QueryToolbarProps) => void>()
)
type ViewTabsProps = ComponentProps<typeof EidosFileViewTabs>
const observeViewTabs = vi.hoisted(() =>
  vi.fn<(props: ViewTabsProps) => void>()
)

vi.mock("@eidos.space/eidos-file-ui/plugins/csv-import", () => ({
  createEidosFileCsvImportPlugin: () => ({ id: "test.csv-import" }),
}))
vi.mock("@eidos.space/eidos-file-ui/plugins/gallery", () => ({
  eidosFileGalleryPlugin: { id: "test.gallery" },
}))
vi.mock("@eidos.space/eidos-file-ui/plugins/kanban", () => ({
  eidosFileKanbanPlugin: { id: "test.kanban" },
}))
vi.mock("@eidos.space/eidos-file-ui/plugins/calendar", () => ({
  eidosFileCalendarPlugin: { id: "test.calendar" },
}))
vi.mock("@eidos.space/eidos-file-ui/plugins/feed", () => ({
  eidosFileFeedPlugin: { id: "test.feed" },
}))

vi.mock("@eidos.space/eidos-file-ui", async () => {
  const React = await import("react")
  const actual = await import("../../../../packages/eidos-file-ui/src/index.ts")
  const Empty = () => null
  function SearchResultReporter({
    view,
    onOpenRecord,
    onInspectedRowChange,
    recordFocus,
    capabilities,
    onImportFiles,
  }: {
    view?: {
      id: string
      name: string
      type: string
      properties: Record<string, unknown> | null
    }
    onOpenRecord?: (rowId: string) => void
    onInspectedRowChange?: (rowId: string | null) => void
    recordFocus?: { row: { _id?: unknown }; index?: number | null }
    capabilities?: { mutate: boolean }
    onImportFiles?: unknown
  }) {
    const navigation = actual.useEidosFileSearchNavigation()
    const {
      activateUrl,
      markdownEditingMode,
      openRelationRecord,
      assetSession,
    } = actual.useEidosFileUI()
    observeAssetSession(assetSession)
    return React.createElement(
      React.Fragment,
      null,
      React.createElement("span", { "data-testid": "selected-view" }, view?.id),
      React.createElement(
        "span",
        { "data-testid": "selected-view-name" },
        view?.name
      ),
      React.createElement(
        "span",
        { "data-testid": "selected-view-type" },
        view?.type
      ),
      React.createElement(
        "span",
        { "data-testid": "selected-view-properties" },
        JSON.stringify(view?.properties)
      ),
      React.createElement("span", {
        "data-can-mutate": String(capabilities?.mutate),
        "data-can-import": String(Boolean(onImportFiles)),
      }),
      React.createElement("span", {
        "data-record-focus": recordFocus ? String(recordFocus.row._id) : "",
        "data-record-index": recordFocus?.index ?? "",
      }),
      React.createElement(
        "button",
        {
          "data-open-current-record": "",
          onClick: () => (onOpenRecord ?? onInspectedRowChange)?.("record-a"),
        },
        "Open current record"
      ),
      React.createElement(
        "button",
        {
          type: "button",
          onClick: () => navigation?.reportSearchResultCount(3),
        },
        "Report search results"
      ),
      React.createElement(
        "button",
        {
          type: "button",
          disabled: !activateUrl,
          onClick: () => activateUrl?.("https://example.com/image.png"),
        },
        "Open URL through host"
      ),
      React.createElement(
        "button",
        {
          type: "button",
          disabled: !openRelationRecord,
          onClick: () =>
            openRelationRecord?.({
              tableId: "people",
              rowId: "ada",
              title: "Ada Lovelace",
            }),
        },
        "Open related record through host"
      ),
      React.createElement(
        "span",
        { "data-testid": "active-search-result" },
        String(navigation?.searchResultIndex ?? "none")
      ),
      React.createElement(
        "span",
        { "data-testid": "content-editing-mode" },
        markdownEditingMode
      )
    )
  }
  function RelatedRecordReporter(
    props: ComponentProps<typeof EidosFileRelatedRecordPanel>
  ) {
    if (relatedRecordFixture.useActualPanel) {
      return React.createElement(actual.EidosFileRelatedRecordPanel, props)
    }
    const { target, onClose } = props
    return React.createElement(
      "aside",
      { "data-testid": "related-record-panel" },
      `${target.tableId}:${target.rowId}:${target.title}`,
      React.createElement(
        "button",
        { type: "button", onClick: onClose },
        "Close related record"
      )
    )
  }
  function SheetTabsReporter({
    onReorder,
  }: {
    onReorder?: (tableIds: string[]) => Promise<void> | void
  }) {
    return React.createElement(
      "button",
      {
        type: "button",
        disabled: !onReorder,
        onClick: () => onReorder?.(["tasks"]),
      },
      "Reorder tables through host"
    )
  }
  function ViewTabsReporter(props: ViewTabsProps) {
    observeViewTabs(props)
    return null
  }
  return {
    ...actual,
    EidosFileQueryToolbar: (props: QueryToolbarProps) => {
      observeQueryToolbar(props)
      return React.createElement(actual.EidosFileQueryToolbar, props)
    },
    EidosFileEditorView: SearchResultReporter,
    EidosFileFieldCreatePopover: Empty,
    EidosFileFormulaEditorPopover: Empty,
    EidosFileLookupEditorPopover: Empty,
    EidosFilePluginSlot: Empty,
    EidosFileRelatedRecordPanel: RelatedRecordReporter,
    EidosFileSheetCreatePopover: Empty,
    EidosFileSheetTabs: SheetTabsReporter,
    EidosFileViewFieldsPopover: Empty,
    EidosFileViewTabs: ViewTabsReporter,
  }
})

import { EidosFileWorkbench } from "./eidos-file-workbench"
import { IpcEidosFileDataSource } from "./ipc-data-source"

const now = "2026-07-31T00:00:00.000Z"
const snapshot: EidosFileSnapshot = {
  path: "sample.eidos",
  metadata: {
    format: "eidos-file",
    fileId: "0198c72d-82b5-7968-b163-98be4b7477df",
    formatVersion: "1.0",
    schemaVersion: 1,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  },
  tables: [
    {
      table: {
        id: "tasks",
        name: "Tasks",
        rawTableName: "tasks",
        position: 0,
        icon: null,
        description: null,
        createdAt: now,
        updatedAt: now,
      },
      fields: [
        {
          id: "title",
          tableId: "tasks",
          name: "Title",
          type: "text",
          tableName: "tasks",
          tableColumnName: "Title",
          physicalName: "Title",
          isRecordLabel: true,
          position: 0,
          settings: {},
          property: null,
          storageCodec: "scalar",
          valueKind: "source",
          isHidden: false,
          isDerived: false,
          sourceTableColumnName: "Title",
          dependsOn: null,
        },
      ],
      views: [
        {
          id: "grid",
          name: "Grid",
          type: "grid",
          tableId: "tasks",
          query: "",
          properties: null,
          filter: null,
          sorts: [],
          orderMap: null,
          hiddenFields: [],
          position: 0,
          createdAt: now,
          updatedAt: now,
        },
      ],
      rowCount: 3,
    },
    {
      table: {
        id: "people",
        name: "People",
        rawTableName: "people",
        position: 1,
        icon: null,
        description: null,
        createdAt: now,
        updatedAt: now,
      },
      fields: [],
      views: [],
      rowCount: 1,
    },
  ],
}

describe("Eidos Lite Eidos File search navigation", () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: {
        listPlugins: vi.fn(async () => ({ plugins: [], space: null })),
        onPluginEvent: vi.fn(() => () => {}),
      },
    })
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    relatedRecordFixture.useActualPanel = false
    host.remove()
    Reflect.deleteProperty(window, "eidosLite")
  })

  it("keeps view and table navigation available while disabling file mutations", async () => {
    const table = snapshot.tables[0]!
    const protectedSnapshot = {
      ...snapshot,
      tables: [
        {
          ...table,
          views: [
            ...table.views,
            { ...table.views[0]!, id: "archive", name: "Archive" },
          ],
        },
        snapshot.tables[1]!,
      ],
    }
    const source = new IpcEidosFileDataSource(
      "protected",
      protectedSnapshot,
      undefined,
      {},
      true
    )
    const onTableSelect = vi.fn()
    await act(async () =>
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: "protected.eidos",
          snapshot: protectedSnapshot,
          source,
          activeTableId: "tasks",
          disabled: false,
          theme: "light",
          onTableSelect,
          onSnapshot: vi.fn(),
          onError: vi.fn(),
        })
      )
    )
    expect(
      host.querySelector('[data-can-mutate="false"][data-can-import="false"]')
    ).not.toBeNull()
    expect(observeQueryToolbar).toHaveBeenLastCalledWith(
      expect.objectContaining({ mutationsDisabled: true })
    )
    const archive = host.querySelector<HTMLButtonElement>(
      '[data-eidos-file-view-id="archive"]'
    )!
    expect(archive.disabled).toBe(false)
    await act(async () => archive.click())
    expect(
      host.querySelector('[data-testid="selected-view"]')?.textContent
    ).toBe("archive")
    const people = host.querySelector<HTMLButtonElement>(
      '[data-eidos-file-table-id="people"]'
    )!
    expect(people.disabled).toBe(false)
    await act(async () => people.click())
    expect(onTableSelect).toHaveBeenCalledWith("people")
  })

  it("saves chosen and dropped local attachments in a Gallery record", async () => {
    relatedRecordFixture.useActualPanel = true
    const table = snapshot.tables[0]!
    const title = table.fields[0]!
    const attachment = decodeEidosFileValues(
      encodeEidosFileAttachmentPaths(["assets/local-report.txt"])
    )[0]!
    const gallerySnapshot: EidosFileSnapshot = {
      ...snapshot,
      tables: [
        {
          ...table,
          fields: [
            ...table.fields,
            {
              ...title,
              id: "attachment",
              name: "Attachment",
              type: "file",
              tableColumnName: "Attachment",
              physicalName: "Attachment",
              storageCodec: "json_array",
              sourceTableColumnName: "Attachment",
              isRecordLabel: false,
            },
          ],
          views: [
            {
              ...table.views[0]!,
              id: "gallery",
              name: "Gallery",
              type: "gallery",
              hiddenFields: ["attachment"],
            },
          ],
        },
      ],
    }
    const selectLocal = vi.fn(async () => [attachment])
    const dropped = decodeEidosFileValues(
      encodeEidosFileAttachmentPaths(["assets/dropped.txt"])
    )[0]!
    const importDropped = vi.fn(async () => [dropped])
    Object.assign(window.eidosLite, {
      selectEidosFileAssets: selectLocal,
      importDroppedEidosFileAssets: importDropped,
    })
    const source = new IpcEidosFileDataSource(
      "gallery-runtime",
      gallerySnapshot
    )
    const row = { _id: "record-a", Title: "Record A", Attachment: "[]" }
    vi.spyOn(source, "getRow").mockResolvedValue(row)
    vi.spyOn(source, "getRecordNeighbors").mockResolvedValue({ found: false })
    const save = vi
      .spyOn(source, "updateRow")
      .mockImplementation(async (_table, _row, changes) => {
        if (typeof changes.attachment !== "string")
          throw new Error("Expected an encoded attachment list")
        row.Attachment = changes.attachment
        return { tableId: table.table.id, row: { ...row }, rowCount: 1 }
      })
    const onError = vi.fn()
    await act(async () =>
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: "sample.eidos",
          snapshot: gallerySnapshot,
          source,
          activeTableId: "tasks",
          activeViewId: "gallery",
          inspectedRowId: "record-a",
          recordOpenMode: "page",
          disabled: false,
          theme: "light",
          onTableSelect: vi.fn(),
          onSnapshot: vi.fn(),
          onError,
        })
      )
    )
    expect(host.querySelector('[aria-label="Attachment"]')).toBeNull()
    const disclosure = host.querySelector<HTMLButtonElement>(
      "[data-eidos-file-record-hidden-properties-toggle]"
    )!
    expect(disclosure.textContent).toBe("Show 1 hidden property")
    await act(async () => disclosure.click())
    const property = host.querySelector<HTMLButtonElement>(
      '[aria-label="Attachment"]'
    )!
    await act(async () => property.click())
    const choose = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((button) => button.textContent === "Add files")
    expect(choose).toBeDefined()
    await act(async () => choose!.click())
    expect(selectLocal).toHaveBeenCalledExactlyOnceWith("gallery-runtime")
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "local-report.txt"
    )
    await act(async () => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true })
      )
    })
    expect(save).toHaveBeenCalledExactlyOnceWith("tasks", "record-a", {
      attachment: expect.stringContaining("assets/local-report.txt"),
    })
    expect(host.textContent).toContain("local-report.txt")

    const file = new File(["fixture bytes"], "dropped.txt")
    const drop = new Event("drop", { bubbles: true, cancelable: true })
    Object.defineProperty(drop, "dataTransfer", {
      value: { types: ["Files"], files: [file] },
    })
    await act(async () => {
      property
        .closest('[data-eidos-file-property-editor="file"]')!
        .dispatchEvent(drop)
    })
    expect(importDropped).toHaveBeenCalledExactlyOnceWith(
      "gallery-runtime",
      [file],
      "drop"
    )
    expect(decodeEidosFileValues(row.Attachment)).toEqual([attachment, dropped])
    expect(host.textContent).toContain("dropped.txt")
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    "keeps browsing query edits local exactly when the source is read-only (%s)",
    async (readOnly) => {
      const source = new IpcEidosFileDataSource(
        "readonly-query",
        snapshot,
        undefined,
        {},
        readOnly
      )
      const persist = vi.spyOn(source, "updateView").mockResolvedValue(snapshot)
      await act(async () =>
        root.render(
          createElement(EidosFileWorkbench, {
            relativePath: "sample.eidos",
            snapshot,
            source,
            activeTableId: "tasks",
            disabled: false,
            theme: "light",
            onTableSelect: vi.fn(),
            onSnapshot: vi.fn(),
            onError: vi.fn(),
          })
        )
      )
      const filter: QueryToolbarProps["filter"] = {
        type: "group",
        conjunction: "and",
        children: [
          {
            type: "rule",
            field: "title",
            operator: "equals",
            value: "中文路径",
          },
        ],
      }
      const sorts: QueryToolbarProps["sorts"] = [
        { field: "title", direction: "desc" },
      ]
      await act(async () => {
        await observeQueryToolbar.mock.lastCall![0].onFilterChange(filter)
      })
      await act(async () => {
        await observeQueryToolbar.mock.lastCall![0].onSortsChange(sorts)
      })
      if (readOnly) {
        expect(persist).not.toHaveBeenCalled()
        expect(observeQueryToolbar.mock.lastCall![0]).toMatchObject({
          filter,
          sorts,
        })
        expect(snapshot.tables[0]!.views[0]!.filter).toBeNull()
        expect(snapshot.tables[0]!.views[0]!.sorts).toEqual([])
      } else {
        expect(persist).toHaveBeenCalledWith("grid", { filter })
        expect(persist).toHaveBeenCalledWith("grid", { sorts })
      }
    }
  )

  it("projects saved View changes before persistence completes", async () => {
    const source = new IpcEidosFileDataSource("optimistic-view", snapshot)
    let finishSave!: (next: EidosFileSnapshot) => void
    const persist = vi.spyOn(source, "updateView").mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSave = resolve
        })
    )
    await act(async () =>
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: "sample.eidos",
          snapshot,
          source,
          activeTableId: "tasks",
          disabled: false,
          theme: "light",
          onTableSelect: vi.fn(),
          onSnapshot: vi.fn(),
          onError: vi.fn(),
        })
      )
    )

    await act(async () => {
      void observeViewTabs.mock.lastCall![0].onUpdate("grid", {
        name: "Cards",
        type: "gallery",
        properties: { cardSize: "small" },
      })
      await Promise.resolve()
    })

    expect(persist).toHaveBeenCalledWith("grid", {
      name: "Cards",
      type: "gallery",
      properties: { cardSize: "small" },
    })
    expect(
      host.querySelector('[data-testid="selected-view-name"]')?.textContent
    ).toBe("Cards")
    expect(
      host.querySelector('[data-testid="selected-view-type"]')?.textContent
    ).toBe("gallery")
    expect(
      host.querySelector('[data-testid="selected-view-properties"]')
        ?.textContent
    ).toBe('{"cardSize":"small"}')
    expect(observeViewTabs.mock.lastCall![0].views[0]).toMatchObject({
      name: "Cards",
      type: "gallery",
      properties: { cardSize: "small" },
    })

    await act(async () => {
      finishSave(snapshot)
      await Promise.resolve()
    })
    expect(
      host.querySelector('[data-testid="selected-view-type"]')?.textContent
    ).toBe("gallery")
  })

  it("reuses the file sidebar without navigating the main view, then restores record inspection on close", async () => {
    const firstTable = snapshot.tables[0]!
    const metadata: EidosFileSnapshot = {
      ...snapshot,
      queryCapabilities: {
        calendarQueryVersion: 2,
        calendarWindowVersion: 1,
        calendarPeriodTimeZoneData: ["2026f"],
      },
      tables: [
        {
          ...firstTable,
          table: {
            ...firstTable.table,
            settings: { vtabModule: "fs_meta", vtabConfig: { root: "." } },
          },
          fields: [
            {
              ...firstTable.fields[0]!,
              name: "path",
              tableColumnName: "path",
              settings: { isSystem: true },
            },
          ],
        },
      ],
    }
    const source = new IpcEidosFileDataSource("files-runtime", metadata)
    const getRow = vi
      .spyOn(source, "getRow")
      .mockResolvedValue({ _id: "record-a", path: "note.md" })
    const getRowIndex = vi.spyOn(source, "getRowIndex").mockResolvedValue(12)
    const preview = vi.fn()
    const inspect = vi.fn()
    const props = {
      relativePath: "files.eidos",
      snapshot: metadata,
      source,
      activeTableId: "tasks",
      disabled: false,
      theme: "light" as const,
      timeZone: "Asia/Shanghai",
      weekStartsOnMonday: false,
      fileSidebarOpen: true,
      onOpenFileInSidebar: preview,
      onInspectedRowChange: inspect,
      onTableSelect: vi.fn(),
      onSnapshot: vi.fn(),
      onError: vi.fn(),
    }
    await act(async () => root.render(createElement(EidosFileWorkbench, props)))
    const content = host.querySelector(".eidos-file-content")
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>("[data-open-current-record]")!
        .click()
    )
    expect(preview).toHaveBeenCalledExactlyOnceWith("note.md")
    expect(inspect).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(content)
    expect(
      host
        .querySelector('[data-record-focus="record-a"]')
        ?.getAttribute("data-record-index")
    ).toBe("12")
    expect(getRowIndex).toHaveBeenCalledExactlyOnceWith("tasks", "record-a", {
      calendar: {
        timeZone: "Asia/Shanghai",
        timeZoneData: "2026f",
        weekStartsOn: 0,
      },
    })
    let finishOldIndex!: (index: number | null) => void
    getRowIndex.mockReturnValueOnce(
      new Promise((resolve) => {
        finishOldIndex = resolve
      })
    )
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>("[data-open-current-record]")!
        .click()
    )
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>("[data-open-current-record]")!
        .click()
    )
    await act(async () => finishOldIndex(99))
    expect(
      host
        .querySelector('[data-record-focus="record-a"]')
        ?.getAttribute("data-record-index")
    ).toBe("12")
    await act(async () =>
      root.render(
        createElement(EidosFileWorkbench, { ...props, fileSidebarOpen: false })
      )
    )
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>("[data-open-current-record]")!
        .click()
    )
    expect(inspect).toHaveBeenCalledExactlyOnceWith("record-a")
    expect(host.querySelector('[data-record-focus="record-a"]')).toBeNull()
    expect(getRow).toHaveBeenCalledTimes(3)
    expect(host.querySelector(".eidos-file-content")).toBe(content)
  })

  it("keeps the asset session across preview navigation and revalidates it on file refresh", async () => {
    const source = new IpcEidosFileDataSource("preview-runtime", snapshot)
    const props = {
      relativePath: "sample.eidos",
      snapshot,
      source,
      activeTableId: "tasks",
      disabled: false,
      theme: "light" as const,
      onTableSelect: vi.fn(),
      onSnapshot: vi.fn(),
      onError: vi.fn(),
    }
    await act(async () => root.render(createElement(EidosFileWorkbench, props)))
    const original = observeAssetSession.mock.lastCall?.[0]
    expect(original).toBeTruthy()
    // Opening a file replaces the editor; returning reuses its cached Runtime.
    await act(async () =>
      root.render(createElement("div", null, "File preview"))
    )
    await act(async () => root.render(createElement(EidosFileWorkbench, props)))
    expect(observeAssetSession.mock.lastCall?.[0]).toBe(original)
    await act(async () =>
      root.render(
        createElement(EidosFileWorkbench, { ...props, refreshToken: 1 })
      )
    )
    expect(observeAssetSession.mock.lastCall?.[0]).toBe(original)
    expect(original).toMatchObject({ thumbnailRevision: 1 })
    const refreshed = observeAssetSession.mock.lastCall?.[0]
    // A different Runtime may have the same ID string after reconnecting.
    await act(async () =>
      root.render(
        createElement(EidosFileWorkbench, {
          ...props,
          source: new IpcEidosFileDataSource("preview-runtime", snapshot),
          refreshToken: 1,
        })
      )
    )
    expect(observeAssetSession.mock.lastCall?.[0]).not.toBe(refreshed)
  })

  it("keeps the Gallery surface between Gallery views in the same table and session", async () => {
    const tasks = snapshot.tables[0]!
    const grid = tasks.views[0]!
    const gallery = { ...grid, id: "gallery", name: "Gallery", type: "gallery" }
    const files = {
      ...gallery,
      id: "with-extension",
      name: "With extension",
      properties: { cardDisplay: "cover-only" },
    }
    const gallerySnapshot = {
      ...snapshot,
      tables: [
        { ...tasks, views: [grid, gallery, files] },
        snapshot.tables[1]!,
      ],
    }
    const source = new IpcEidosFileDataSource("first-session", gallerySnapshot)
    const base = {
      relativePath: "sample.eidos",
      snapshot: gallerySnapshot,
      source,
      activeTableId: "tasks",
      disabled: false,
      theme: "light" as const,
      onViewSelect: vi.fn(),
      onTableSelect: vi.fn(),
      onSnapshot: vi.fn(),
      onError: vi.fn(),
    }
    const render = async (
      activeViewId: string,
      options: Partial<typeof base> = {}
    ) => {
      await act(async () =>
        root.render(
          createElement(EidosFileWorkbench, {
            ...base,
            ...options,
            activeViewId,
          })
        )
      )
      return host.querySelector('[data-testid="selected-view"]')
    }
    const before = await render("gallery")
    expect(before?.textContent).toBe("gallery")
    expect(await render("with-extension")).toBe(before)
    expect(before?.textContent).toBe("with-extension")

    const gridSurface = await render("grid")
    expect(gridSurface).not.toBe(before)
    expect(gridSurface?.textContent).toBe("grid")
    expect(await render("gallery")).not.toBe(gridSurface)
    const anotherSession = new IpcEidosFileDataSource(
      "second-session",
      gallerySnapshot
    )
    const previousSessionSurface = await render("gallery")
    expect(await render("with-extension", { source: anotherSession })).not.toBe(
      previousSessionSurface
    )
    const currentSessionSurface = await render("gallery", {
      source: anotherSession,
    })
    expect(
      await render("grid", { activeTableId: "people", source: anotherSession })
    ).not.toBe(currentSessionSurface)
  })

  it.each([
    [undefined, "gallery"],
    ["grid", "grid"],
    ["deleted-view", "gallery"],
  ])(
    "resolves requested view %s to %s in saved order",
    (activeViewId, expected) => {
      const firstTable = snapshot.tables[0]!
      const grid = firstTable.views[0]!
      const reordered: EidosFileSnapshot = {
        ...snapshot,
        tables: [
          {
            ...firstTable,
            views: [
              {
                ...grid,
                id: "gallery",
                name: "Gallery",
                type: "gallery",
                position: 0,
              },
              { ...grid, position: 1 },
            ],
          },
          ...snapshot.tables.slice(1),
        ],
      }
      act(() => {
        root.render(
          createElement(EidosFileWorkbench, {
            relativePath: "sample.eidos",
            snapshot: reordered,
            source: {} as IpcEidosFileDataSource,
            activeTableId: "tasks",
            activeViewId,
            onViewSelect: vi.fn(),
            disabled: false,
            theme: "light",
            onTableSelect: vi.fn(),
            onSnapshot: vi.fn(),
            onError: vi.fn(),
          })
        )
      })
      expect(
        host.querySelector('[data-testid="selected-view"]')?.textContent
      ).toBe(expected)
    }
  )

  it("cycles and highlights filtered records with Enter and Shift+Enter", () => {
    act(() => {
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: "sample.eidos",
          snapshot,
          source: {} as IpcEidosFileDataSource,
          activeTableId: "tasks",
          disabled: false,
          theme: "light",
          onTableSelect: vi.fn(),
          onSnapshot: vi.fn(),
          onError: vi.fn(),
        })
      )
    })

    act(() => {
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="Search Eidos File rows"]'
        )
        ?.click()
    })
    const input = host.querySelector<HTMLInputElement>(
      'input[placeholder="Search rows"]'
    )
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set
      setter?.call(input, "roadmap")
      input?.dispatchEvent(new Event("input", { bubbles: true }))
    })
    act(() => {
      Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent === "Report search results")
        ?.click()
    })

    expect(host.textContent).toContain("1 of 3")
    expect(
      host.querySelector('[data-testid="active-search-result"]')?.textContent
    ).toBe("0")
    expect(
      host.querySelector('[data-testid="content-editing-mode"]')?.textContent
    ).toBe("wysiwyg")

    act(() => {
      input?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(host.textContent).toContain("2 of 3")
    expect(
      host.querySelector('[data-testid="active-search-result"]')?.textContent
    ).toBe("1")

    act(() => {
      input?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          shiftKey: true,
          bubbles: true,
        })
      )
    })
    expect(host.textContent).toContain("1 of 3")
    expect(
      host.querySelector('[data-testid="active-search-result"]')?.textContent
    ).toBe("0")
  })

  it("leaves directory breadcrumbs to the host title bar without adding a content row", () => {
    act(() =>
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: ".eidos/files.eidos",
          metadataDirectory: "business",
          snapshot,
          source: {} as IpcEidosFileDataSource,
          activeTableId: "tasks",
          disabled: false,
          theme: "light",
          onTableSelect: vi.fn(),
          onSnapshot: vi.fn(),
          onError: vi.fn(),
        })
      )
    )
    const shell = host.querySelector("[data-eidos-file-editor-shell]")!
    expect(shell).not.toBeNull()
    expect(
      shell.querySelector('nav[aria-label="File management folder"]')
    ).toBeNull()
    expect(shell.children[1]?.classList.contains("flex-1")).toBe(true)
  })

  it("connects shared table-tab sorting to the Lite data source", async () => {
    const callRuntime = vi.fn(
      async (_sessionId: string, method: string): Promise<unknown> => {
        if (method === "reorderTables" || method === "getSnapshot") {
          return snapshot
        }
        throw new Error(`Unexpected runtime method: ${method}`)
      }
    )
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: { ...window.eidosLite, callRuntime } as unknown as EidosLiteApi,
    })
    const onSnapshot = vi.fn()
    const source = new IpcEidosFileDataSource("session-1", snapshot, onSnapshot)

    expect(RUNTIME_MUTATION_METHODS).toContain("reorderTables")

    await act(async () => {
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: "sample.eidos",
          snapshot,
          source,
          activeTableId: "tasks",
          disabled: false,
          theme: "light",
          onTableSelect: vi.fn(),
          onSnapshot,
          onError: vi.fn(),
        })
      )
    })

    const reorder = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Reorder tables through host"
    )
    expect(reorder?.disabled).toBe(false)

    await act(async () => {
      reorder?.click()
      await Promise.resolve()
    })

    expect(callRuntime).toHaveBeenNthCalledWith(
      1,
      "session-1",
      "reorderTables",
      [["tasks"]]
    )
    expect(callRuntime).toHaveBeenNthCalledWith(
      2,
      "session-1",
      "getSnapshot",
      []
    )
    expect(onSnapshot).toHaveBeenCalledWith(snapshot)
  })

  it("connects shared URL activation to the Lite host", async () => {
    const openExternalUrl = vi.fn(async () => undefined)
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: {
        ...window.eidosLite,
        openExternalUrl,
      } as unknown as EidosLiteApi,
    })

    await act(async () => {
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: "sample.eidos",
          snapshot,
          source: {} as IpcEidosFileDataSource,
          activeTableId: "tasks",
          disabled: false,
          theme: "light",
          onTableSelect: vi.fn(),
          onSnapshot: vi.fn(),
          onError: vi.fn(),
        })
      )
    })

    const openUrl = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Open URL through host"
    )
    expect(openUrl?.disabled).toBe(false)

    await act(async () => {
      openUrl?.click()
      await Promise.resolve()
    })

    expect(openExternalUrl).toHaveBeenCalledWith(
      "https://example.com/image.png"
    )
  })

  it("opens a related record in the Lite detail panel", async () => {
    await act(async () => {
      root.render(
        createElement(EidosFileWorkbench, {
          relativePath: "sample.eidos",
          snapshot,
          source: {} as IpcEidosFileDataSource,
          activeTableId: "tasks",
          disabled: false,
          theme: "light",
          onTableSelect: vi.fn(),
          onSnapshot: vi.fn(),
          onError: vi.fn(),
        })
      )
    })

    act(() => {
      Array.from(host.querySelectorAll("button"))
        .find(
          (button) => button.textContent === "Open related record through host"
        )
        ?.click()
    })

    expect(
      host.querySelector('[data-testid="related-record-panel"]')?.textContent
    ).toContain("people:ada:Ada Lovelace")

    act(() => {
      Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent === "Close related record")
        ?.click()
    })
    expect(
      host.querySelector('[data-testid="related-record-panel"]')
    ).toBeNull()
  })
})
