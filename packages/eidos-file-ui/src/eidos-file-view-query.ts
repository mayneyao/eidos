import type {
  EidosFileFilterGroup,
  EidosFileRowQuery,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"

/** Returns the saved Grid View ID when manual row ordering is active. */
export function eidosFileManualOrderViewId(
  table: Pick<EidosFileTableSnapshot, "viewRowOrderVersion">,
  view: EidosFileViewInfo | undefined
): string | undefined {
  return table.viewRowOrderVersion === 1 &&
    view &&
    view.type === "grid" &&
    view.sorts.length === 0
    ? view.id
    : undefined
}

/** Builds the runtime query represented by a saved view and transient search. */
export function eidosFileViewRowQuery(
  view: EidosFileViewInfo | undefined,
  search = "",
  options?: { manualOrder?: boolean }
): EidosFileRowQuery {
  const normalizedSearch = search.trim()
  const hasSorts = Boolean(view?.sorts.length)
  return {
    ...(normalizedSearch ? { search: normalizedSearch } : {}),
    ...(view?.filter ? { filter: view.filter } : {}),
    ...(hasSorts ? { sorts: view!.sorts } : {}),
    ...(options?.manualOrder && view && !hasSorts
      ? { manualOrderViewId: view.id }
      : {}),
  }
}

/** Adds a Kanban group constraint without changing the saved view filter. */
export function eidosFileViewGroupFilter(
  current: EidosFileFilterGroup | null | undefined,
  groupField: string,
  value: string | null
): EidosFileFilterGroup {
  const groupRule = {
    type: "rule" as const,
    field: groupField,
    operator: value === null ? ("is-empty" as const) : ("equals" as const),
    ...(value === null ? {} : { value }),
  }
  return {
    type: "group",
    conjunction: "and",
    children: current ? [current, groupRule] : [groupRule],
  }
}
