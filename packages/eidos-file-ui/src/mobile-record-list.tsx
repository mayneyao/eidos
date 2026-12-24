import { Dialog } from "radix-ui"
import { MobileFilterTrigger } from "./mobile-table-header"
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { EidosFileRecordCover } from "./eidos-file-record-card"
import { isEidosFileRecordCoverField } from "./eidos-file-record-card-layout"
import {
  Check,
  List,
  Table2,
  ListX,
  ListFilter,
  PencilLine,
} from "lucide-react"
import {
  type EidosFileFieldInfo,
  type EidosFileRow,
  type EidosFileRowPage,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import type { EidosFileViewRendererProps } from "./eidos-file-editor-view"
import { orderedEidosFileFields } from "./eidos-file-view-layout"
import { isEidosFileFieldWritable } from "./eidos-file-field-visibility"
import { SummaryValue } from "./mobile-summary-value"
import { recordDisplayText } from "./eidos-file-record-format"
import { EidosFileMobileCellEditor } from "./eidos-file-mobile-cell-editor"

export function MobilePresentation({
  list,
  change,
}: {
  list: boolean
  change: (list: boolean) => void
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <div
      className="mobile-presentation"
      role="group"
      aria-label={t("Mobile layout")}
    >
      <span>{t("Mobile layout")}</span>
      <Dialog.Close
        type="button"
        data-presentation="list"
        aria-label={t("List")}
        aria-pressed={list}
        onClick={() => change(true)}
      >
        <List size={19} />
        {t("List")}
        {list && <Check size={18} aria-hidden="true" />}
      </Dialog.Close>
      <Dialog.Close
        type="button"
        data-presentation="grid"
        aria-label={t("Grid")}
        aria-pressed={!list}
        onClick={() => change(false)}
      >
        <Table2 size={18} />
        {t("Grid")}
        {!list && <Check size={18} aria-hidden="true" />}
      </Dialog.Close>
    </div>
  )
}

const size = 50
const quickTypes = new Set([
  "text",
  "number",
  "integer",
  "date",
  "datetime",
  "select",
  "multi-select",
  "rating",
  "checkbox",
])

export function MobileRecordList(props: EidosFileViewRendererProps) {
  // A saved Grid remains a Grid. The router supplies its complete Runtime query.
  return (
    <RecordWindow
      key={JSON.stringify([props.table.table.id, props.view?.id, props.search])}
      {...props}
    />
  )
}

function RecordWindow({
  table,
  view,
  source,
  query,
  search,
  reloadToken,
  onOpenRecord,
  onSearchResultCountChange,
  onSnapshot,
  onError,
  onMutation,
  disabled,
  capabilities,
}: EidosFileViewRendererProps) {
  const {
    translate: t,
    locale,
    timeZone,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const filterTrigger = useContext(MobileFilterTrigger)
  const [clearing, setClearing] = useState(false)
  const parent = useRef<HTMLDivElement>(null)
  const fields = useMemo(
    () => orderedEidosFileFields(table.fields, view),
    [table.fields, view]
  )
  const title = fields.find((f) => f.isRecordLabel) ?? fields[0]
  const others = fields.filter((f) => f !== title)
  const comparisons = (view?.sorts ?? [])
    .flatMap((sort) => {
      const field = others.find((f) => f.id === sort.field)
      return field &&
        ["number", "integer", "date", "datetime", "rating"].includes(field.type)
        ? [field]
        : []
    })
    .slice(0, 2)
  const editable =
    disabled || !capabilities.mutate
      ? []
      : fields.filter(
          (f) => isEidosFileFieldWritable(f) && quickTypes.has(f.type)
        )
  const [editing, setEditing] = useState<{
    row: EidosFileRow
    field: EidosFileFieldInfo
  } | null>(null)
  const [page, setPage] = useState<{
    queryKey: string
    offset: number
    result: EidosFileRowPage
  } | null>(null)
  const [failure, setFailure] = useState("")
  const [attempt, retry] = useState(0)
  // Preserve the visible rows during a sort or filter refresh. Only the
  // matching Runtime result may receive input or report the new count.
  const queryKey = JSON.stringify(query)
  const refreshing = page !== null && page.queryKey !== queryKey
  const total = page?.result.total ?? 0
  useLayoutEffect(() => {
    const list = parent.current
    if (!list) return
    list.inert = refreshing && !failure
    if (refreshing) setEditing(null)
  }, [refreshing, failure])
  useEffect(() => {
    if (page && !refreshing) onSearchResultCountChange?.(page.result.total)
  }, [page, refreshing, onSearchResultCountChange])
  const virtual = useVirtualizer({
    count: total,
    getScrollElement: () => parent.current,
    estimateSize: () => 74,
    overscan: 4,
  })
  const items = virtual.getVirtualItems()
  const first = items[0]?.index ?? 0
  const last = items.at(-1)?.index ?? 0
  const loaded =
    page && first >= page.offset && last < page.offset + page.result.rows.length
  const offset = refreshing
    ? 0
    : loaded
      ? page.offset
      : Math.max(0, Math.floor(first / size) - 1) * size
  useEffect(() => {
    let current = true
    setFailure("")
    source.getPage(table.table.id, offset, size * 3, query).then(
      (result) => {
        if (!current) return
        if (refreshing && parent.current) parent.current.scrollTop = 0
        setPage({ offset, result, queryKey })
        if (offset >= result.total && offset > 0) parent.current?.scrollTo(0, 0)
      },
      (error) => {
        if (current)
          setFailure(error instanceof Error ? error.message : String(error))
      }
    )
    return () => {
      current = false
    }
  }, [
    source,
    table.table.id,
    table.rowCount,
    offset,
    query,
    queryKey,
    reloadToken,
    attempt,
  ])
  return (
    <div
      className="mobile-record-list"
      ref={parent}
      aria-busy={refreshing && !failure}
    >
      {failure ? (
        <div role="alert">
          {failure}{" "}
          <button onClick={() => retry((a) => a + 1)}>{t("Retry")}</button>
        </div>
      ) : !page ? (
        <div className="mobile-list-loading" role="status">
          {t("Loading…")}
        </div>
      ) : !total &&
        !search &&
        view?.filter?.children.length &&
        view.queryStatus !== "unsupported" &&
        filterTrigger &&
        onSnapshot &&
        capabilities.mutate ? (
        <div className="mobile-list-empty mobile-list-filtered">
          <ListFilter size={52} strokeWidth={1.5} />
          <strong>{t("No matching records")}</strong>
          <span>{t("Adjust or clear filters to see more records.")}</span>
          <button
            disabled={disabled || clearing}
            onClick={() => filterTrigger.current?.click()}
          >
            {t("Edit filters")}
          </button>
          <button
            disabled={disabled || clearing}
            onClick={async () => {
              setClearing(true)
              try {
                onSnapshot(await source.updateView(view.id, { filter: null }))
              } catch (error) {
                if (onError) onError(error)
                else setFailure(String(error))
              } finally {
                setClearing(false)
              }
            }}
          >
            {t("Clear filters")}
          </button>
        </div>
      ) : !total ? (
        <div className="mobile-list-empty">
          <ListX size={32} />
          {t(search ? "No results" : "No records in this view.")}
        </div>
      ) : (
        <>
          <div
            className="mobile-list-window"
            style={{ height: virtual.getTotalSize() }}
            role="list"
          >
            {items.map((item) => {
              const row = page.result.rows[item.index - page.offset]
              if (!row)
                return (
                  <div
                    key={item.key}
                    className="mobile-list-placeholder"
                    style={{ top: item.start, height: item.size }}
                  />
                )
              const name =
                title &&
                row[title.tableColumnName] != null &&
                row[title.tableColumnName] !== ""
                  ? recordDisplayText(
                      row,
                      title,
                      t,
                      locale,
                      timeZone,
                      calendarTimeZoneData
                    )
                  : t("Untitled")
              const summary = others
                .filter(
                  (f) =>
                    row[f.tableColumnName] != null &&
                    row[f.tableColumnName] !== ""
                )
                .filter((f) => row[f.tableColumnName] !== "[]")
              const cover = summary.find(isEidosFileRecordCoverField)
              const status = summary.find(
                (f) => f.type === "select" || f.type === "multi-select"
              )
              const [first, second] = comparisons.filter((field) =>
                summary.includes(field)
              )
              const detail =
                first ??
                summary.find(
                  (f) => f !== status && !isEidosFileRecordCoverField(f)
                )
              const open = () => onOpenRecord?.(String(row._id))
              const edit = (field: EidosFileFieldInfo) =>
                editable.includes(field) ? setEditing({ field, row }) : open()
              return (
                <div
                  key={item.key}
                  ref={virtual.measureElement}
                  data-index={item.index}
                  role="listitem"
                  aria-posinset={item.index + 1}
                  aria-setsize={total}
                  className="mobile-list-row"
                  style={{ transform: "translateY(" + item.start + "px)" }}
                >
                  {cover && (
                    <button
                      className="mobile-record-thumb"
                      aria-label={name}
                      onClick={open}
                    >
                      <EidosFileRecordCover
                        row={row}
                        field={cover}
                        compact
                        fitContent={false}
                      />
                    </button>
                  )}
                  <div className="mobile-record-copy">
                    <button className="mobile-row-title" onClick={open}>
                      {name}
                    </button>
                    {detail && (
                      <div className="mobile-row-details">
                        <button
                          className="mobile-record-detail"
                          aria-label={detail.name}
                          onClick={() => edit(detail)}
                        >
                          <SummaryValue field={detail} row={row} />
                        </button>
                        {second && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              className="mobile-record-detail"
                              aria-label={second.name}
                              onClick={() => edit(second)}
                            >
                              <SummaryValue field={second} row={row} />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  {status && (
                    <button
                      className="mobile-record-status"
                      aria-label={status.name}
                      onClick={() => edit(status)}
                    >
                      <SummaryValue field={status} row={row} />
                    </button>
                  )}
                  {!status && !detail && editable.length > 0 && (
                    <button
                      className="mobile-quick-edit"
                      aria-label={t("Edit") + " " + name}
                      onClick={() => setEditing({ field: editable[0]!, row })}
                    >
                      <PencilLine size={17} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <div className="mobile-list-count">
            {t("{count} records", { count: total })}
          </div>
        </>
      )}
      {editing && (
        <EidosFileMobileCellEditor
          key={editing.field.id}
          field={editing.field}
          row={editing.row}
          fields={editable}
          quickSelect
          onClose={() => setEditing(null)}
          onMove={(field, row) => setEditing({ field, row })}
          onSave={async (value) => {
            if (!editable.some((f) => f.id === editing.field.id))
              throw new Error(t("Read only"))
            const result = await source.updateRow(
              table.table.id,
              String(editing.row._id),
              { [editing.field.id]: value },
              query
            )
            onMutation?.(result)
            return result.row
          }}
        />
      )}
    </div>
  )
}
export const mobileListRenderers = { grid: MobileRecordList }
