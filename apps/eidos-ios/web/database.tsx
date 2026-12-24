import {
  mobileText,
  getMobileLocale,
} from "../../../packages/mobile-plugin-host/src/locale"
import {
  MobileRecordPage,
  useMobileRecordRoute,
} from "@eidos.space/eidos-file-ui/mobile-record-route"
import {
  MobileDataToolbar,
  mobileTableViews,
  useMobilePresentation,
} from "@eidos.space/eidos-file-ui/mobile-data-toolbar"
import { mobileListRenderers } from "@eidos.space/eidos-file-ui/mobile-record-list"
import { mobileRecordNavigationQuery } from "@eidos.space/eidos-file-ui/eidos-file-view-query"
import { handleMobileBack } from "@eidos.space/eidos-file-ui/mobile-back"
import {
  MobileFilterTrigger,
  useMobileTableStatus,
} from "@eidos.space/eidos-file-ui/mobile-table-header"
import { MobileTableSettings } from "@eidos.space/eidos-file-ui/mobile-table-settings"
import { useEffect, useRef, useState } from "react"
import { MobileNewRecord } from "@eidos.space/eidos-file-ui/mobile-new-record"
import { MobileDraftContext } from "@eidos.space/eidos-file-ui/mobile-draft-context"
import type {
  EidosFileRow,
  EidosFileSnapshot,
  FileEntry,
} from "@eidos.space/eidos-file"
import type { EidosRuntimeEditorDataSource } from "@eidos.space/eidos-file-ui"
import {
  EidosFileUIProvider,
  useEidosFileUI,
} from "@eidos.space/eidos-file-ui/context"
import {
  EidosFileCalendarViewProvider,
  eidosFileCalendarViewContext,
} from "@eidos.space/eidos-file-ui/eidos-file-calendar-context"
import { EidosFileRelatedRecordPanel } from "@eidos.space/eidos-file-ui/eidos-file-related-record-panel"
import { eidosFileGalleryPlugin } from "@eidos.space/eidos-file-ui/plugins/gallery"
import { eidosFileKanbanPlugin } from "@eidos.space/eidos-file-ui/plugins/kanban"
import { eidosFileCalendarPlugin } from "@eidos.space/eidos-file-ui/plugins/calendar"
import { eidosFileFeedPlugin } from "@eidos.space/eidos-file-ui/plugins/feed"
import { createEidosFilePluginRegistry } from "@eidos.space/eidos-file-ui/plugin"
import { BrowserEidosFileEditorView } from "@eidos.space/eidos-file-serve/record-view"
import { RecordContentProvider } from "@eidos.space/eidos-file-serve/record-content"
import type { MarkdownEditorProps } from "@eidos.space/markdown"
import { useMobilePlugins } from "@eidos.space/eidos-file-ui/mobile-plugins"
import { request, drainRequests } from "./bridge"
import {
  RecordDraftEditor,
  type RecordDraft,
  type SharedContent,
} from "./record-draft"

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error)
const readOnlyLabels = {
  en: "Read only",
  zh: "只读",
  "pt-BR": "Somente leitura",
  ja: "読み取り専用",
  ko: "읽기 전용",
}
const viewPlugins = [
  eidosFileGalleryPlugin,
  eidosFileKanbanPlugin,
  eidosFileCalendarPlugin,
  eidosFileFeedPlugin,
]
const viewTypes = {
  grid: "表格",
  gallery: "画廊",
  kanban: "看板",
  calendar: "日历",
  feed: "动态",
}

export function Database({
  filePath,
  source,
  initialSnapshot,
  importFiles,
  initialTable = "",
  initialQuery = "",
  initialDraft = null,
  share,
}: {
  filePath: string
  source: EidosRuntimeEditorDataSource
  initialSnapshot: EidosFileSnapshot
  importFiles: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  initialTable?: string
  initialQuery?: string
  initialDraft?: RecordDraft | null
  share?: SharedContent
}) {
  const mobilePlugins = useMobilePlugins(request)
  const plugins = [...viewPlugins, ...mobilePlugins]
  const viewRegistry = createEidosFilePluginRegistry(plugins)
  const availableViewTypes: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(viewTypes).map(([key, label]) => [key, mobileText(label)])
    ),
    ...Object.fromEntries(
      mobilePlugins.flatMap((p) => p.views ?? []).map((v) => [v.type, v.label])
    ),
  }
  const [snapshot, setSnapshot] = useState(initialSnapshot)
  const [tableId, setTable] = useState(initialTable)
  const [search, setSearch] = useState(initialQuery)
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const readOnly = source.readOnly
  const importRecordContentFiles: MarkdownEditorProps["onImportFiles"] =
    readOnly
      ? undefined
      : async ({ kind }) => {
          const files = await importFiles({ imagesOnly: kind === "image" })
          return files.map((file) => ({
            markdownUrl: file.uri,
            name: file.name,
            mediaType: file.mediaType,
          }))
        }
  const [draft, setDraft] = useState(initialDraft)
  const [draftOpen, setDraftOpen] = useState(Boolean(share || initialDraft))
  const draftTable =
    !readOnly &&
    draftOpen &&
    !share &&
    draft &&
    !draft.submitting &&
    !draft.submitted
      ? snapshot.tables.find((item) => item.table.id === draft.tableId)
      : undefined
  const recordRoute = useMobileRecordRoute(
    filePath,
    (active) => request("editor.recordPage", { active }),
    (error) => setError(errorText(error)),
    Boolean(draftTable)
  )
  const record = recordRoute.route?.rowId ?? null
  const setRecord = (id: string | null) => {
    if (id && table) recordRoute.open(table.table.id, id)
    else recordRoute.close()
  }
  const [viewId, setViewId] = useState("")
  const defaults = useRef<(() => EidosFileRow) | null>(null)
  const load = () =>
    source
      .getSnapshot()
      .then(setSnapshot)
      .catch((error) => setError(errorText(error)))
  useEffect(() => {
    window.eidosFlush = async () => {
      if (window.document.activeElement instanceof HTMLElement)
        window.document.activeElement.blur()
      await drainRequests()
    }
    window.eidosLeave = (mode) => {
      if (mode === "back" && handleMobileBack()) return
      if (window.document.activeElement instanceof HTMLElement)
        window.document.activeElement.blur()
      void drainRequests().then(() => request("leave", { mode }))
    }
    return () => {
      delete window.eidosFlush
    }
  }, [source])
  const table =
    snapshot?.tables.find((value) => value.table.id === tableId) ??
    snapshot?.tables[0]
  const recordTable = snapshot.tables.find(
    (item) => item.table.id === recordRoute.route?.tableId
  )
  const rememberedViews = useRef(new Map<string, string>())
  useEffect(() => {
    if (table?.table.id && viewId)
      rememberedViews.current.set(table.table.id, viewId)
  }, [table?.table.id, viewId])
  const mobileViews = mobileTableViews(table)
  const view =
    mobileViews.find((value) => value.id === viewId) ?? mobileViews[0]
  const { list, setList } = useMobilePresentation(
    table?.table.id,
    mobileViews,
    view
  )
  const calendarProfiles =
    snapshot.queryCapabilities?.calendarPeriodTimeZoneData ?? []
  const calendar = eidosFileCalendarViewContext(view, calendarProfiles)
  const { translate: t } = useEidosFileUI()
  const unavailableCalendarRecord = (
    <div className="p-6">
      <button onClick={() => setRecord(null)}>{mobileText("返回文件")}</button>
      <p role="status">
        {t(
          "This editor cannot use the application's calendar settings. Open this view in an updated editor."
        )}
      </p>
    </div>
  )
  const { reportRowCount, resultCount, filterTrigger } = useMobileTableStatus(
    snapshot.tables,
    table?.table.id,
    async (id) => {
      if (busy) return
      if (window.document.activeElement instanceof HTMLElement)
        window.document.activeElement.blur()
      await drainRequests()
      setRecord(null)
      setSearch("")
      setTable(id)
      setViewId(rememberedViews.current.get(id) ?? "")
    },
    request,
    (error) => setError(errorText(error)),
    JSON.stringify([table?.table.id, view?.id, view?.filter, search, list]),
    !source.readOnly &&
      Boolean(view?.filter?.children.length || view?.sorts?.length)
  )
  const openDraft = async (values?: EidosFileRow) => {
    if (!table || readOnly || busy) return
    setBusy(true)
    try {
      const saved = await request<RecordDraft | null>("recordDraft.read")
      // The native store keeps one recoverable draft per document. An explicit
      // duplicate or lane action must never replace or impersonate that draft.
      if (saved && values) {
        setError(mobileText("请先保存未完成的记录草稿"))
        return
      }
      const next = saved ?? {
        tableId: table.table.id,
        row: { ...(values ?? defaults.current?.()), _id: "draft" },
      }
      if (!saved) await request("recordDraft.save", next)
      setError("")
      setDraft(next)
      setDraftOpen(true)
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  if (!readOnly && draftOpen && !draftTable)
    return (
      <RecordDraftEditor
        source={source}
        tables={snapshot.tables}
        initial={draft}
        share={share}
        importFiles={importFiles}
        onDone={() => {
          if (share) {
            void request("leave")
            return
          }
          setDraftOpen(false)
          void load()
          setReload((value) => value + 1)
        }}
      />
    )
  const content = (
    <main
      className="database-page"
      style={
        record || draftTable
          ? { visibility: "hidden", pointerEvents: "none" }
          : undefined
      }
      aria-hidden={record || draftTable ? true : undefined}
    >
      {draftTable && draft && (
        <RecordContentProvider
          onDismissKeyboard={() => {
            void request("keyboard.hide").catch(() => {})
          }}
          onImportFiles={importRecordContentFiles}
        >
          <MobileRecordPage>
            <MobileNewRecord
              key={draftTable.table.id}
              initialValues={draft.row}
              view={draftTable === table ? view : undefined}
              source={source}
              table={draftTable}
              file={filePath}
              onImportFiles={importFiles}
              draftStorage={{
                keepLabel: mobileText("稍后继续"),
                persist: (row) =>
                  request("recordDraft.save", { tableId: draft.tableId, row }),
                discard: () => request("recordDraft.remove"),
                submit: async (row, insert) => {
                  await drainRequests()
                  const pending = {
                    tableId: draft.tableId,
                    row,
                    submitting: true,
                  }
                  await request("recordDraft.save", pending)
                  // An interrupted insert may have committed. Only offer recovery
                  // once submission starts, never a second insert.
                  let recovery: RecordDraft = pending
                  try {
                    await insert()
                    recovery = { tableId: draft.tableId, row, submitted: true }
                    await request("recordDraft.save", recovery)
                    await request("recordDraft.remove")
                  } catch (cause) {
                    setDraft(recovery)
                    throw cause
                  }
                },
              }}
              onCancel={() => setDraftOpen(false)}
              onSaved={() => {
                setDraftOpen(false)
                void load()
                setReload((value) => value + 1)
              }}
            />
          </MobileRecordPage>
        </RecordContentProvider>
      )}
      {!draftTable && record && (
        <RecordContentProvider
          onDismissKeyboard={() => {
            void request("keyboard.hide").catch(() => {})
          }}
          onImportFiles={importRecordContentFiles}
        >
          <MobileRecordPage source={source} tables={snapshot.tables}>
            <EidosFileCalendarViewProvider
              view={view}
              unsupported={unavailableCalendarRecord}
            >
              {view?.queryStatus === "unsupported" ? (
                unavailableCalendarRecord
              ) : recordTable ? (
                <EidosFileRelatedRecordPanel
                  onSnapshot={setSnapshot}
                  disabled={readOnly}
                  onImportFiles={readOnly ? undefined : importFiles}
                  source={source}
                  table={recordTable}
                  tables={snapshot.tables}
                  query={
                    recordTable === table
                      ? mobileRecordNavigationQuery(recordTable, view, search)
                      : undefined
                  }
                  view={view}
                  target={{
                    tableId: recordRoute.route!.tableId,
                    rowId: record,
                    title: "",
                  }}
                  onNavigate={(id) =>
                    recordRoute.open(recordRoute.route!.tableId, id)
                  }
                  presentation="page"
                  onClose={() => setRecord(null)}
                  onMutation={() => setReload((value) => value + 1)}
                  onError={(error) => setError(errorText(error))}
                />
              ) : (
                <div className="p-6">
                  <button onClick={() => recordRoute.close()}>
                    {mobileText("返回文件")}
                  </button>
                  <p role="alert">{mobileText("记录所属的数据表不存在。")}</p>
                </div>
              )}
            </EidosFileCalendarViewProvider>
          </MobileRecordPage>
        </RecordContentProvider>
      )}
      {!readOnly && (
        <MobileTableSettings
          key={table?.table.id ?? "empty"}
          source={source}
          table={table}
          onSnapshot={setSnapshot}
          onSelect={(id) => {
            setTable(id)
            setViewId("")
            setSearch("")
            setRecord(null)
          }}
        />
      )}
      <MobileDataToolbar
        resultCount={resultCount}
        source={source}
        snapshot={snapshot}
        table={table}
        view={view}
        viewRegistry={viewRegistry}
        availableViewTypes={availableViewTypes}
        readOnlyLabel={readOnlyLabels[getMobileLocale()]}
        busy={busy}
        setBusy={setBusy}
        setSnapshot={setSnapshot}
        setTable={setTable}
        setViewId={setViewId}
        list={list}
        setList={setList}
        search={search}
        setSearch={setSearch}
        reload={() => setReload((value) => value + 1)}
        onNewRecord={() => void openDraft()}
      />
      {error && (
        <div role="alert">
          {error}
          <button
            onClick={() => {
              setError("")
              void load()
              setReload((value) => value + 1)
            }}
          >
            {mobileText("重新加载")}
          </button>
        </div>
      )}
      {!table ? (
        <p>{mobileText("请选择“数据表”菜单，新建或切换数据表。")}</p>
      ) : (
        <div className="data-content">
          <RecordContentProvider
            onDismissKeyboard={() => {
              void request("keyboard.hide").catch(() => {})
            }}
            onImportFiles={importRecordContentFiles}
          >
            <BrowserEidosFileEditorView
              renderers={list ? mobileListRenderers : undefined}
              onSearchResultCountChange={reportRowCount}
              onImportFiles={readOnly ? undefined : importFiles}
              key={table.table.id}
              source={source}
              table={table}
              tables={snapshot.tables}
              view={view}
              plugins={plugins}
              onOpenRecord={(id) => setRecord(id)}
              recordPresentation="page"
              search={search}
              reloadToken={reload}
              disabled={busy || readOnly}
              showRowMarkers={false}
              allowFrozenColumns={false}
              onError={(error) => setError(errorText(error))}
              onSnapshot={setSnapshot}
              onMutation={() => setReload((value) => value + 1)}
              onDeleteRows={
                readOnly
                  ? undefined
                  : async (ranges, query) => {
                      const result = await source.deleteRowRanges(
                        table.table.id,
                        ranges,
                        query
                      )
                      setSnapshot(await source.getSnapshot())
                      setReload((value) => value + 1)
                      return result
                    }
              }
              onDeleteRow={
                readOnly
                  ? undefined
                  : async (row) => {
                      await source.deleteRows(table.table.id, [String(row._id)])
                      setSnapshot(await source.getSnapshot())
                      setReload((value) => value + 1)
                    }
              }
            />
          </RecordContentProvider>
        </div>
      )}
    </main>
  )
  return (
    <EidosFileUIProvider
      calendarWindowVersion={snapshot.queryCapabilities?.calendarWindowVersion}
      calendarPeriodTimeZoneData={calendarProfiles}
      calendarTimeZoneData={
        calendar.status === "supported" ? calendar.timeZoneData : null
      }
    >
      <MobileFilterTrigger.Provider value={filterTrigger}>
        <MobileDraftContext.Provider
          value={readOnly ? null : { defaults, open: openDraft }}
        >
          {content}
        </MobileDraftContext.Provider>
      </MobileFilterTrigger.Provider>
    </EidosFileUIProvider>
  )
}
