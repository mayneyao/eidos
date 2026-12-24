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
import { MobileNewRecord } from "@eidos.space/eidos-file-ui/mobile-new-record"
import { MobileDraftContext } from "@eidos.space/eidos-file-ui/mobile-draft-context"
import { mobileListRenderers } from "@eidos.space/eidos-file-ui/mobile-record-list"
import { mobileRecordNavigationQuery } from "@eidos.space/eidos-file-ui/eidos-file-view-query"
import { handleMobileBack } from "@eidos.space/eidos-file-ui/mobile-back"
import {
  MobileFilterTrigger,
  useMobileTableStatus,
} from "@eidos.space/eidos-file-ui/mobile-table-header"
import { MobileTableSettings } from "@eidos.space/eidos-file-ui/mobile-table-settings"
import { useEffect, useRef, useState } from "react"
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
import { drainRequests, type BridgeRequest } from "./bridge"
import { ShareRecordEditor } from "./share-record"

type Document = {
  path: string
  tableId?: string
  query?: string
  rowId?: string
  addRecord?: boolean
  share?: boolean
  recordPath?: string
  kind: "markdown" | "eidos"
  text?: string
  digest?: string
  recovered?: boolean
  dark: boolean
}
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

function DatabaseView({
  filePath,
  navigation,
  source,
  initialSnapshot,
  request,
  importFiles,
}: {
  filePath: string
  navigation: Document
  source: EidosRuntimeEditorDataSource
  initialSnapshot: EidosFileSnapshot
  request: BridgeRequest
  importFiles: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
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
  const [tableId, setTable] = useState(navigation.tableId ?? "")
  const [search, setSearch] = useState(navigation.query ?? "")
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
  const defaults = useRef<(() => EidosFileRow) | null>(null)
  const [draft, setDraft] = useState<EidosFileRow | null>(
    !readOnly &&
      Boolean(navigation.addRecord) &&
      initialSnapshot.tables.some(
        ({ table }) => !navigation.tableId || table.id === navigation.tableId
      )
      ? {}
      : null
  )
  const creating = draft !== null
  const recordRoute = useMobileRecordRoute(
    filePath,
    (active) => request("editor.recordPage", { active }),
    (error) => setError(errorText(error)),
    creating
  )
  const record = recordRoute.route?.rowId ?? null
  const setRecord = (id: string | null) => {
    if (id && table) recordRoute.open(table.table.id, id)
    else recordRoute.close()
  }
  const [viewId, setViewId] = useState("")
  const load = () =>
    source
      .getSnapshot()
      .then(setSnapshot)
      .catch((error) => setError(errorText(error)))
  useEffect(() => {
    const finish = async () => {
      if (window.document.activeElement instanceof HTMLElement)
        window.document.activeElement.blur()
      await drainRequests()
    }
    window.eidosFlush = () =>
      finish().catch((error) => {
        setError(errorText(error))
        throw error
      })
    window.eidosLeave = (mode) => {
      if (mode === "back" && handleMobileBack()) return
      void finish()
        .then(() => request("leave", { mode }))
        .catch((error) => setError(errorText(error)))
    }
    return () => {
      delete window.eidosFlush
    }
  }, [source, request])
  const table = tableId
    ? snapshot.tables.find((value) => value.table.id === tableId)
    : snapshot.tables[0]
  const openedMatch = useRef(false)
  useEffect(() => {
    if (!navigation.rowId || !navigation.tableId || openedMatch.current) return
    openedMatch.current = true
    recordRoute.open(navigation.tableId, navigation.rowId)
  }, [navigation.tableId, navigation.rowId])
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
  const content = (
    <main
      className="database-page"
      style={
        record || creating
          ? { visibility: "hidden", pointerEvents: "none" }
          : undefined
      }
      aria-hidden={record || creating ? true : undefined}
    >
      {tableId && !table && (
        <p role="alert">{mobileText("数据表已不存在，请选择其他数据表。")}</p>
      )}
      {creating && table && (
        <RecordContentProvider
          onDismissKeyboard={() => {
            void request("keyboard.hide").catch(() => {})
          }}
          onImportFiles={importRecordContentFiles}
        >
          <MobileRecordPage>
            <MobileNewRecord
              key={table.table.id}
              initialValues={draft}
              view={view}
              source={source}
              table={table}
              file={filePath}
              onImportFiles={importFiles}
              onCancel={() => setDraft(null)}
              onSaved={() => {
                setDraft(null)
                setReload((value) => value + 1)
                void load()
              }}
            />
          </MobileRecordPage>
        </RecordContentProvider>
      )}
      {record && (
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
        onNewRecord={() => {
          if (!table || readOnly || busy) return
          try {
            setDraft(defaults.current?.() ?? {})
          } catch (error) {
            setError(errorText(error))
          }
        }}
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
            <MobileDraftContext.Provider
              value={readOnly ? null : { defaults, open: setDraft }}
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
                        await source.deleteRows(table.table.id, [
                          String(row._id),
                        ])
                        setSnapshot(await source.getSnapshot())
                        setReload((value) => value + 1)
                      }
                }
              />
            </MobileDraftContext.Provider>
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
        {content}
      </MobileFilterTrigger.Provider>
    </EidosFileUIProvider>
  )
}

export function Database(props: {
  navigation: Document
  source: EidosRuntimeEditorDataSource
  initialSnapshot: EidosFileSnapshot
  request: BridgeRequest
  importFiles: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  filePath: string
}) {
  if (props.navigation.share && !props.source.readOnly) {
    return (
      <ShareRecordEditor
        source={props.source}
        initialSnapshot={props.initialSnapshot}
        request={props.request}
        importFiles={props.importFiles}
      />
    )
  }
  return <DatabaseView {...props} />
}
