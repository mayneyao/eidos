import { useState, useEffect } from "react"
import type {
  EidosFileSnapshot,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import type { EidosRuntimeEditorDataSource } from "./runtime-editor-data-source"
import type { EidosFilePluginRegistry } from "./plugin"
import {
  MobileRecordSearch,
  MobileNewViewButton,
  MobileViewSwitcher,
  MobileTableSwitcher,
  MobileNewRecordButton,
} from "./mobile-toolbar"
import { MobilePresentation } from "./mobile-record-list"
import { MobileViewSettings } from "./mobile-view-settings"
import { nextEidosFileViewName } from "./eidos-file-view-name"

export function mobileTableViews(table?: EidosFileTableSnapshot) {
  return table?.views.filter((view) => view.type !== "form") ?? []
}

// Retain desktop-only views in their original slots when sorting on a phone.
export function mobileViewOrder(
  views: Pick<EidosFileViewInfo, "id" | "type">[],
  ids: string[]
) {
  let index = 0
  return views.map((view) =>
    view.type === "form" ? view.id : (ids[index++] ?? view.id)
  )
}

// Presentation is local to this open file. A saved Grid can be browsed as a
// list on the phone without changing its type or the layout of another view.
export function useMobilePresentation(
  tableId: string | undefined,
  views: readonly Pick<EidosFileViewInfo, "id" | "type">[],
  view?: Pick<EidosFileViewInfo, "id" | "type">
) {
  const [choices, setChoices] = useState<Map<string, boolean>>(() => new Map())
  const keyFor = (id?: string) => JSON.stringify([tableId, id])
  const key = keyFor(view?.id)
  const grid = !view || view.type === "grid"
  // Opening field management can save the implicit grid for the first time.
  // Carry its presentation over in this render so the editor stays mounted.
  const implicit = keyFor()
  const firstGrid =
    !view || view.id === views.find((v) => v.type === "grid")?.id
  const list =
    grid && (choices.get(key) ?? (firstGrid && (choices.get(implicit) ?? true)))
  useEffect(() => {
    if (tableId && grid)
      setChoices((prev) => {
        if (prev.has(key) && (key === implicit || !prev.has(implicit)))
          return prev
        const next = new Map(prev).set(key, list)
        if (key !== implicit) next.delete(implicit)
        return next
      })
  }, [tableId, grid, key, list, implicit])
  const setList = (enabled: boolean, id = view?.id) => {
    const target = keyFor(id)
    setChoices((prev) => new Map(prev).set(target, enabled))
  }
  return { list, setList }
}

export function MobileDataToolbar({
  source,
  snapshot,
  table,
  view,
  viewRegistry,
  availableViewTypes,
  resultCount,
  readOnlyLabel,
  busy,
  setBusy,
  setSnapshot,
  setTable,
  setViewId,
  list,
  setList,
  search,
  setSearch,
  reload,
  onNewRecord,
}: {
  source: EidosRuntimeEditorDataSource
  snapshot: EidosFileSnapshot
  table?: EidosFileTableSnapshot
  view?: EidosFileViewInfo
  viewRegistry: EidosFilePluginRegistry
  resultCount?: number
  availableViewTypes: Record<string, string>
  readOnlyLabel: string
  busy: boolean
  setBusy(value: boolean): void
  setSnapshot(value: EidosFileSnapshot): void
  setTable(id: string): void
  setViewId(id: string): void
  list: boolean
  setList(list: boolean, viewId?: string): void
  search: string
  setSearch(search: string): void
  reload(): void
  onNewRecord(): void
}) {
  const readOnly = source.readOnly
  const mobileViews = mobileTableViews(table)
  const renderPicker = (settings: React.ReactNode) =>
    table && (
      <MobileViewSwitcher
        list={list && (!view || view.type === "grid")}
        key={`view-switcher:${table.table.id}`}
        views={mobileViews.map((view) => ({
          ...view,
          icon: viewRegistry.views[view.type]?.icon,
        }))}
        activeId={view?.id}
        disabled={busy}
        onSelect={setViewId}
        onReorder={
          readOnly
            ? undefined
            : async (ids) => {
                setViewId(view?.id ?? "")
                setBusy(true)
                try {
                  setSnapshot(
                    await source.reorderViews(
                      table.table.id,
                      mobileViewOrder(table.views, ids)
                    )
                  )
                } finally {
                  setBusy(false)
                }
              }
        }
        presentation={
          (!view || view.type === "grid") && (
            <MobilePresentation list={list} change={setList} />
          )
        }
      >
        {!readOnly && (
          <MobileNewViewButton
            disabled={busy}
            options={Object.entries(availableViewTypes).map(([type, name]) => ({
              type,
              name,
              pluginName: type.startsWith("plugin:")
                ? viewRegistry.views[type]?.description
                : undefined,
              icon: viewRegistry.views[type]?.icon,
              disabled:
                viewRegistry.views[type]?.create?.isAvailable?.(
                  table.fields
                ) === false,
            }))}
            onCreate={async (type) => {
              setBusy(true)
              try {
                const created = await source.createView(table.table.id, {
                  name: nextEidosFileViewName(
                    availableViewTypes[type],
                    table.views
                  ),
                  type,
                  properties: viewRegistry.views[type]?.create?.properties?.(
                    table.fields
                  ),
                })
                setSnapshot(created)
                const added = created.tables
                  .find((value) => value.table.id === table.table.id)
                  ?.views.find(
                    (value) => !table.views.some((old) => old.id === value.id)
                  )
                if (type === "grid" && added) setList(false, added.id)
                setViewId(added?.id ?? "")
              } finally {
                setBusy(false)
              }
            }}
          />
        )}
        {settings}
      </MobileViewSwitcher>
    )
  return (
    <div
      className="view-tools"
      data-grid-toolbar={
        (!list && (!view || view.type === "grid")) || undefined
      }
    >
      <MobileTableSwitcher
        nativeHeader
        tables={snapshot.tables.map(({ table }) => table)}
        activeId={table?.table.id}
        disabled={busy}
        readOnly={readOnly}
        onReorder={
          readOnly
            ? undefined
            : async (ids) => {
                setTable(table?.table.id ?? "")
                setBusy(true)
                try {
                  setSnapshot(await source.reorderTables(ids))
                } finally {
                  setBusy(false)
                }
              }
        }
      />
      {table && (
        <>
          {readOnly && renderPicker(null)}
          {readOnly && (
            <MobileRecordSearch value={search} onChange={setSearch} />
          )}

          {!readOnly && (
            <MobileNewRecordButton disabled={busy} onClick={onNewRecord} />
          )}
        </>
      )}
      {readOnly && (
        <span
          className="shrink-0 px-2 text-xs text-muted-foreground"
          role="status"
        >
          {readOnlyLabel}
        </span>
      )}
      {table && !readOnly && (
        <div className="mobile-data-actions">
          <MobileViewSettings
            searchText={search}
            resultCount={resultCount}
            list={list}
            renderPicker={renderPicker}
            search={<MobileRecordSearch value={search} onChange={setSearch} />}
            key={`view-settings:${table.table.id}`}
            source={source}
            table={table}
            tables={snapshot.tables}
            view={view}
            plugin={view ? viewRegistry.views[view.type] : undefined}
            onSnapshot={(next) => {
              setSnapshot(next)
              reload()
            }}
          />
        </div>
      )}
    </div>
  )
}
