import { useEidosFileUI } from "./context"
import { MobileFilterTrigger } from "./mobile-table-header"
import { useContext, useRef, useState } from "react"
import {
  Settings2,
  Pencil,
  ChevronRight,
  ListFilter,
  ArrowDownAZ,
} from "lucide-react"
import { MobileFields } from "./mobile-fields"
import { MobileViewLayout } from "./mobile-view-layout"
import type { EidosFileViewPluginContribution } from "./plugin"
import type {
  EidosFileSnapshot,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import type { EidosFileEditorDataSource } from "./data-source"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/adaptive-popover"
import {
  countFilterRules,
  EidosFileFilterPopover,
  EidosFileSortPopover,
} from "./eidos-file-query-toolbar"

export function MobileViewSettings({
  renderPicker,
  list,
  resultCount,
  searchText,
  search,
  source,
  table,
  view,
  tables,
  onSnapshot,
  plugin,
}: {
  resultCount?: number
  searchText?: string
  list?: boolean
  renderPicker?: (settings: React.ReactNode) => React.ReactNode
  search?: React.ReactNode
  source: EidosFileEditorDataSource
  table: EidosFileTableSnapshot
  view?: EidosFileViewInfo
  tables: EidosFileTableSnapshot[]
  onSnapshot(snapshot: EidosFileSnapshot): void
  plugin?: EidosFileViewPluginContribution
}) {
  const t = useEidosFileUI().translate
  const presentation =
    !view || view.name === t("Grid") || view.name === "Grid"
      ? t(list ? "List" : "Grid")
      : view.name
  const fallbackFilter = useRef<HTMLButtonElement>(null)
  const filterTrigger = useContext(MobileFilterTrigger) ?? fallbackFilter
  const sortTrigger = useRef<HTMLButtonElement>(null)
  const filters = view?.filter ? countFilterRules(view.filter) : 0
  const sorts = view?.sorts?.length ?? 0
  const mobileContext = {
    label: `${table.table.name} · ${presentation}`,
    tableId: table.table.id,
    search: searchText?.trim() || undefined,
    resultCount,
  }
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [deleting, setDeleting] = useState(false)
  const pending = useRef(false)
  const PluginSettings = plugin?.settings
  const mutate = async (
    action: () => Promise<EidosFileSnapshot>,
    errorOwner: "view" | "sheet" = "view"
  ) => {
    if (pending.current) throw new Error(t("Saving. Please wait."))
    pending.current = true
    setBusy(true)
    setError("")
    try {
      onSnapshot(await action())
    } catch (cause) {
      if (errorOwner === "view") setError(String(cause))
      throw cause
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const settings = (
    <Popover
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value)
          setName(view?.name ?? t("Grid"))
          setError("")
          setDeleting(false)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          className={
            renderPicker ? "mobile-create-view" : "mobile-settings-action"
          }
          aria-label={t("View settings")}
        >
          <Settings2 size={20} />
          <span>{t("View settings")}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={t("View settings")}>
        <div className="mobile-view-settings">
          {error && <p role="alert">{error}</p>}
          {view && (
            <Popover>
              <PopoverTrigger asChild>
                <button className="mobile-setting-row">
                  <Pencil size={18} />
                  <span>{t("View name")}</span>
                  <span className="mobile-setting-value">{view.name}</span>
                  <ChevronRight size={16} />
                </button>
              </PopoverTrigger>
              <PopoverContent aria-label={t("View name")}>
                <form
                  className="eidos-mobile-view-name"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (name.trim())
                      void mutate(() =>
                        source.updateView(view.id, { name: name.trim() })
                      ).catch(() => {})
                  }}
                >
                  <label htmlFor={`mobile-view-name-${view.id}`}>
                    {t("View name")}
                  </label>
                  <div>
                    <input
                      id={`mobile-view-name-${view.id}`}
                      aria-label={t("View name")}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      disabled={busy}
                    />
                    <button
                      type="submit"
                      disabled={
                        busy || !name.trim() || name.trim() === view.name
                      }
                    >
                      {t("Save")}
                    </button>
                  </div>
                </form>
              </PopoverContent>
            </Popover>
          )}
          <section className="mobile-setting-list">
            {view && (
              <MobileViewLayout
                table={table}
                view={view}
                busy={busy}
                error={error}
                update={(properties) =>
                  mutate(() =>
                    source.updateView(view.id, {
                      properties: { ...view.properties, ...properties },
                    })
                  )
                }
                pluginLabel={
                  view.type.startsWith("plugin:") ? plugin?.label : undefined
                }
              >
                {view.type.startsWith("plugin:") && PluginSettings && (
                  <PluginSettings
                    fields={table.fields}
                    view={view}
                    disabled={busy}
                    onUpdate={(properties) =>
                      mutate(() =>
                        source.updateView(view.id, {
                          properties: { ...view.properties, ...properties },
                        })
                      )
                    }
                  />
                )}
              </MobileViewLayout>
            )}
          </section>
          {view ? (
            <>
              <div className="mobile-view-danger">
                {deleting ? (
                  <div>
                    <p>
                      {t("Delete this view? Records and tables will remain.")}
                    </p>
                    <button disabled={busy} onClick={() => setDeleting(false)}>
                      {t("Cancel")}
                    </button>
                    <button
                      disabled={busy}
                      className="text-destructive"
                      onClick={() =>
                        void mutate(() => source.deleteView(view.id))
                          .then(() => setOpen(false))
                          .catch(() => {})
                      }
                    >
                      {t("Confirm view deletion")}
                    </button>
                  </div>
                ) : (
                  <button
                    className="text-destructive"
                    disabled={
                      busy ||
                      table.views.length <= 1 ||
                      (view.type === "grid" &&
                        table.views.filter((v) => v.type === "grid").length <=
                          1)
                    }
                    onClick={() => setDeleting(true)}
                  >
                    {t("Delete view")}
                  </button>
                )}
                {view.type === "grid" &&
                  table.views.filter((v) => v.type === "grid").length <= 1 && (
                    <p className="mobile-setting-note">
                      {t("A table must retain one grid view.")}
                    </p>
                  )}
              </div>
            </>
          ) : (
            <button
              disabled={busy}
              onClick={() =>
                void mutate(() =>
                  source.createView(table.table.id, {
                    name: t("Grid"),
                    type: "grid",
                  })
                ).catch(() => {})
              }
            >
              {t("New view")}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
  return (
    <>
      {renderPicker ? renderPicker(settings) : settings}
      <div
        className="mobile-query-bar"
        role="group"
        aria-label={view?.name ?? t("Grid")}
      >
        {search}
        <EidosFileFilterPopover
          triggerRef={filterTrigger}
          mobileContext={mobileContext}
          fields={table.fields}
          value={view?.filter ?? null}
          source={source}
          disabled={busy || view?.queryStatus === "unsupported"}
          onChange={(filter) =>
            mutate(() =>
              view
                ? source.updateView(view.id, { filter })
                : source.createView(table.table.id, {
                    name: t("Grid"),
                    type: "grid",
                    filter,
                  })
            )
          }
        />
        <EidosFileSortPopover
          triggerRef={sortTrigger}
          mobileContext={mobileContext}
          fields={table.fields}
          value={view?.sorts ?? []}
          disabled={busy || view?.queryStatus === "unsupported"}
          onChange={(sorts) =>
            mutate(
              () =>
                view
                  ? source.updateView(view.id, { sorts })
                  : source.createView(table.table.id, {
                      name: t("Grid"),
                      type: "grid",
                      sorts,
                    }),
              "sheet"
            )
          }
        />
        <MobileFields
          source={source}
          table={table}
          tables={tables}
          view={view}
          onSnapshot={onSnapshot}
        />
      </div>
      {(filters > 0 || sorts > 0) && (
        <div className="mobile-query-summary">
          {filters > 0 && (
            <button
              type="button"
              disabled={busy || view?.queryStatus === "unsupported"}
              onClick={() => filterTrigger.current?.click()}
            >
              <ListFilter size={14} />
              {t("Filter")} {filters}
            </button>
          )}
          {sorts > 0 && (
            <button
              type="button"
              disabled={busy || view?.queryStatus === "unsupported"}
              onClick={() => sortTrigger.current?.click()}
            >
              <ArrowDownAZ size={14} />
              {t("Sort")} {sorts}
            </button>
          )}
          {resultCount != null && table.rowCount >= 0 && (
            <span role="status">
              {t("{matched} / {total} records", {
                matched: resultCount,
                total: table.rowCount,
              })}
            </span>
          )}
        </div>
      )}
      {error && !open && <div role="alert">{error}</div>}
    </>
  )
}
