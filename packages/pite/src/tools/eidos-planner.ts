import type {
  CreateEidosFileFieldInput,
  EidosFileDataSource,
  EidosFileFilterGroup,
  EidosFileLogicalValue,
  EidosFileRow,
  EidosFileRowPage,
  EidosFileRowQuery,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  UpdateEidosFileViewInput,
} from "@eidos.space/eidos-file"
import {
  optionColors,
  type AgentQuery,
  type AgentRowChange,
  type AgentSchema,
  type AgentView,
} from "../protocol/schema"

export class AgentInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AgentInputError"
  }
}

function required(name?: string): string {
  if (!name?.trim()) throw new AgentInputError("Provide a name")
  return name
}

function resolve<T extends { name: string; id: string }>(
  items: T[],
  name: string,
  kind: string
): T {
  const exact = items.filter((item) => item.name === name)
  if (exact.length === 1) return exact[0]!
  const byId = items.find((item) => item.id === name)
  if (!byId) {
    throw new AgentInputError(
      `Missing or ambiguous ${kind}: ${name}. Inspect with eidos_query.`
    )
  }
  return byId
}

function fieldId(table: EidosFileTableSnapshot, key: string): string {
  return resolve(table.fields, key, "field").id
}

function selectView(
  table: EidosFileTableSnapshot,
  key: string
): EidosFileViewInfo {
  const view = resolve(table.views, key, "view")
  if (view.queryStatus === "unsupported") {
    throw new AgentInputError("Unsupported saved view query")
  }
  return view
}

function resolveFields(
  table: EidosFileTableSnapshot,
  values: unknown
): Record<string, EidosFileLogicalValue> {
  if (
    !values ||
    Array.isArray(values) ||
    typeof values !== "object" ||
    !Object.keys(values).length
  ) {
    throw new AgentInputError("Expected non-empty fields")
  }
  const fields: Record<string, EidosFileLogicalValue> = Object.create(null)
  for (const [key, value] of Object.entries(values)) {
    const f = resolve(table.fields, key, "field")
    if (f.systemRole || f.writable === false) {
      throw new AgentInputError("Field is read-only: " + key)
    }
    if (Object.hasOwn(fields, f.id)) {
      throw new AgentInputError("Duplicate field: " + key)
    }
    if (value !== null && f.type === "checkbox" && typeof value !== "boolean") {
      throw new AgentInputError("Expected a boolean for " + key)
    }
    if (
      value !== null &&
      f.type === "multi-select" &&
      (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    ) {
      throw new AgentInputError("Expected a string array for " + key)
    }
    fields[f.id] = value as EidosFileLogicalValue
  }
  return fields
}

export interface PlannedRow {
  rowId?: string
  fields: Record<string, EidosFileLogicalValue>
}

export function planAgentRows(
  table: EidosFileTableSnapshot,
  change: AgentRowChange,
  readIds: readonly string[] = []
): PlannedRow[] {
  if (typeof change.content !== "string" || change.content.length > 64000) {
    throw new AgentInputError(
      "Provide row data in content as JSON text (up to 64000 characters)."
    )
  }
  let data: unknown
  try {
    data = JSON.parse(change.content)
  } catch {
    throw new AgentInputError("Invalid record JSON in content")
  }
  const seen = new Set<string>()
  function update(id: unknown, values: unknown): PlannedRow {
    if (typeof id !== "string" || seen.has(id) || !readIds.includes(id)) {
      throw new AgentInputError(
        "Use distinct rowIds from the latest query page"
      )
    }
    seen.add(id)
    return { rowId: id, fields: resolveFields(table, values) }
  }
  if (change.action === "insert_row" || change.action === "update_row") {
    if (
      change.rowIds !== undefined ||
      (change.action === "insert_row" && change.rowId !== undefined)
    ) {
      throw new AgentInputError("Only update_row accepts a single rowId")
    }
    return change.action === "insert_row"
      ? [{ fields: resolveFields(table, data) }]
      : [update(change.rowId, data)]
  }
  if (change.rowId !== undefined) {
    throw new AgentInputError("Batch actions do not accept rowId")
  }
  if (change.rowIds !== undefined) {
    if (
      change.action !== "update_rows" ||
      !Array.isArray(change.rowIds) ||
      !change.rowIds.length ||
      change.rowIds.length > 100
    ) {
      throw new AgentInputError(
        "rowIds requires update_rows with 1-100 records"
      )
    }
    return change.rowIds.map((id) => update(id, data))
  }
  if (!Array.isArray(data) || !data.length || data.length > 100) {
    throw new AgentInputError(
      change.action === "update_rows"
        ? "Provide a JSON array of 1-100 records in content, each with rowId and fields."
        : "Provide a JSON array of 1-100 records in content"
    )
  }
  return data.map((item, index) => {
    try {
      if (change.action === "insert_rows") {
        return { fields: resolveFields(table, item) }
      }
      if (
        !item ||
        typeof item !== "object" ||
        Object.keys(item).some((key) => key !== "rowId" && key !== "fields")
      ) {
        throw new AgentInputError("Expected {rowId, fields}")
      }
      const typed = item as { rowId?: unknown; fields?: unknown }
      return update(typed.rowId, typed.fields)
    } catch (error) {
      if (error instanceof AgentInputError) {
        throw new AgentInputError(`Record ${index + 1}: ${error.message}`)
      }
      throw error
    }
  })
}

export function queryFor(
  table: EidosFileTableSnapshot,
  input: AgentQuery | AgentView,
  view?: EidosFileViewInfo
): EidosFileRowQuery {
  const filter: EidosFileFilterGroup | null | undefined =
    input.filters === undefined
      ? view?.filter
      : input.filters.length
        ? {
            type: "group",
            conjunction: input.conjunction ?? "and",
            children: input.filters.map(({ field, operator, value }) => ({
              type: "rule",
              field: fieldId(table, field),
              operator,
              ...(value === undefined ? {} : { value }),
            })),
          }
        : null
  return {
    filter,
    sorts:
      input.sorts?.map((s) => ({
        field: fieldId(table, s.field),
        direction: s.direction,
      })) ?? view?.sorts,
    ...("search" in input && input.search ? { search: input.search } : {}),
    ...(view ? { manualOrderViewId: view.id } : {}),
  }
}

function selectedFields(table: EidosFileTableSnapshot, keys: string[]) {
  const result = keys.map((key) => resolve(table.fields, key, "field"))
  if (
    !result.length ||
    new Set(result.map((f) => f.id)).size !== result.length
  ) {
    throw new AgentInputError("Select distinct columns")
  }
  return result
}

export async function referencedPage(
  tableId: string,
  input: AgentQuery,
  getRow: (id: string) => Promise<EidosFileRow | null | undefined>
): Promise<EidosFileRowPage> {
  const { offset = 0, limit = 20, rowIds: ids } = input
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 100 ||
    ids.some((id) => typeof id !== "string" || !id || id.length > 256) ||
    input.view ||
    input.search ||
    input.filters?.length ||
    input.sorts?.length
  ) {
    throw new AgentInputError(
      "Use 1-100 record IDs without a view, search, filters or sorts"
    )
  }
  const rows = await Promise.all(
    ids.slice(offset, offset + limit).map(async (id) => {
      const row = await getRow(id)
      if (!row || row._id !== id) {
        throw new AgentInputError("Referenced record unavailable")
      }
      return row
    })
  )
  return { tableId, offset, limit, total: ids.length, rows }
}

export function planQuery(table: EidosFileTableSnapshot, input: AgentQuery) {
  const view = input.view ? selectView(table, input.view) : undefined
  const fields = input.columns
    ? selectedFields(table, input.columns)
    : table.fields.filter(
        (f) => !f.systemRole && !view?.hiddenFields.includes(f.id)
      )
  if (view && !input.columns) {
    fields.sort(
      (a, b) =>
        (view.orderMap?.[a.id] ?? Infinity) -
        (view.orderMap?.[b.id] ?? Infinity)
    )
  }
  return { fields, query: queryFor(table, input, view) }
}

export function describeTable(
  table: EidosFileTableSnapshot,
  editable?: ReadonlySet<string>
) {
  return {
    recordLabelFieldId: table.fields.find((f) => f.isRecordLabel)?.id,
    fields: table.fields.map((f) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      isRecordLabel: f.isRecordLabel === true,
      writable: editable?.has(f.id) ?? f.writable,
      ...(f.type === "formula"
        ? { formula: f.property?.formula, displayType: f.property?.displayType }
        : {}),
      ...(f.type === "select" || f.type === "multi-select"
        ? {
            options: Array.isArray(f.property?.options)
              ? f.property.options.map(({ name, color }) => ({
                  name,
                  color: color ?? "default",
                }))
              : [],
          }
        : {}),
    })),
    views: table.views.map((v) => ({
      id: v.id,
      name: v.name,
      layout: v.type,
      filter: v.filter,
      sorts: v.sorts,
      hidden: v.hiddenFields,
      order: v.orderMap,
      groupField: v.properties?.groupField,
      dateField: v.properties?.dateField,
    })),
  }
}

export function formatTableSample(
  table: EidosFileTableSnapshot,
  page: EidosFileRowPage,
  fields = table.fields.filter((field) => !field.systemRole)
): {
  table: string
  total: number
  columns: string[]
  rowIds: string[]
  rows: unknown[][]
} {
  const sample = {
    table: table.table.name,
    total: page.total,
    columns: fields.map((f) => f.name),
    rowIds: [] as string[],
    rows: [] as unknown[][],
  }
  for (const row of page.rows) {
    sample.rowIds.push(String(row._id))
    sample.rows.push(
      fields.map((f) => {
        const cell = row[f.tableColumnName]
        if (typeof cell === "bigint") return String(cell)
        if (typeof cell === "string" && cell.length > 1000) {
          return cell.slice(0, 999) + "…"
        }
        return cell instanceof Uint8Array ? "[binary]" : cell
      })
    )
    if (JSON.stringify(sample).length > 24000) {
      sample.rows.pop()
      sample.rowIds.pop()
      break
    }
  }
  if (JSON.stringify(sample).length > 24000) {
    throw new AgentInputError("Too many columns to serialize")
  }
  return sample
}

function viewChanges(
  table: EidosFileTableSnapshot,
  input: AgentView,
  view?: EidosFileViewInfo
): UpdateEidosFileViewInput {
  const q = queryFor(table, input, view)
  const changes: UpdateEidosFileViewInput = {}
  if (input.name !== undefined) changes.name = required(input.name)
  if (input.layout) changes.type = input.layout
  if (input.filters !== undefined) changes.filter = q.filter
  if (input.sorts !== undefined) changes.sorts = q.sorts
  const props = { ...view?.properties }
  const layout = input.layout ?? view?.type ?? "grid"
  if (input.groupField) props.groupField = fieldId(table, input.groupField)
  if (input.dateField) props.dateField = fieldId(table, input.dateField)
  if (layout === "kanban" && !props.groupField) {
    throw new AgentInputError("Choose a groupField for kanban")
  }
  if (layout === "calendar" && !props.dateField) {
    throw new AgentInputError("Choose a dateField for calendar")
  }
  if (input.columns) {
    const ids = selectedFields(table, input.columns).map((f) => f.id)
    const hidden = table.fields
      .map((f) => f.id)
      .filter((id) => !ids.includes(id))
    changes.orderMap = Object.fromEntries(
      [...ids, ...hidden].map((id, i) => [id, i])
    )
    changes.hiddenFields = hidden
    if (layout === "gallery" || layout === "kanban") props.cardFields = ids
  }
  if (input.groupField || input.dateField || input.columns) {
    changes.properties = props
  }
  return changes
}

export type EidosSchemaEditor = Pick<
  EidosFileDataSource,
  | "createTable"
  | "updateTable"
  | "addField"
  | "updateField"
  | "createView"
  | "updateView"
  | "duplicateView"
>

export function editableField(
  table: EidosFileTableSnapshot,
  change: AgentSchema
) {
  const field = resolve(table.fields, required(change.field), "field")
  if (!field.writable) {
    throw new AgentInputError("Field is read-only: " + field.name)
  }
  return field
}

export function applyAgentChange(
  editor: EidosSchemaEditor,
  table: EidosFileTableSnapshot,
  change: AgentSchema | AgentView
) {
  const id = table.table.id
  switch (change.action) {
    case "create":
      return editor.createView(id, {
        ...viewChanges(table, change),
        name: required(change.name),
        type: change.layout ?? "grid",
      })
    case "update": {
      const view = selectView(table, required(change.view))
      const patch = viewChanges(table, change, view)
      if (!Object.keys(patch).length) {
        throw new AgentInputError("Provide view changes")
      }
      return editor.updateView(view.id, patch)
    }
    case "duplicate": {
      if (
        Object.keys(change).some(
          (k) => !["path", "table", "view", "action", "name"].includes(k)
        )
      ) {
        throw new AgentInputError("Duplicate first, then update the copy")
      }
      return editor.duplicateView(
        selectView(table, required(change.view)).id,
        required(change.name)
      )
    }
    case "rename_table":
      return editor.updateTable(id, { name: required(change.name) })
    case "rename_field":
      return editor.updateField(id, fieldId(table, required(change.field)), {
        name: required(change.name),
      })
    case "convert_field":
      throw new AgentInputError("Conversion requires preflight")
    case "set_option_colors": {
      const field = editableField(table, change)
      const options = field.property?.options
      if (
        !["select", "multi-select"].includes(field.type) ||
        !Array.isArray(options) ||
        !change.options?.length
      ) {
        throw new AgentInputError(
          "Supply options with name and color for a select or multi-select field"
        )
      }
      const colors = new Map<string, string>()
      for (const { name, color } of change.options) {
        if (colors.has(name) || !optionColors.includes(color)) {
          throw new AgentInputError(
            "Duplicate option or invalid color: " + name
          )
        }
        colors.set(name, color)
      }
      const updated = options.map((option) => {
        const color = colors.get(option.name)
        if (!color) return option
        colors.delete(option.name)
        return { ...option, color }
      })
      if (colors.size) {
        throw new AgentInputError(
          "Unknown option: " + [...colors.keys()].join(", ")
        )
      }
      return editor.updateField(id, field.id, {
        property: { ...field.property, options: updated },
      })
    }
    case "update_formula": {
      const existing = resolve(table.fields, required(change.field), "field")
      if (existing.type !== "formula") {
        throw new AgentInputError(
          "update_formula requires an existing formula field"
        )
      }
      if (!change.formula?.trim()) throw new AgentInputError("Supply formula")
      return editor.updateField(id, existing.id, {
        property: {
          formula: change.formula,
          displayType:
            change.displayType ?? existing.property?.displayType ?? "text",
        },
      })
    }
    case "create_table":
    case "add_field": {
      if (change.formula !== undefined || change.displayType !== undefined) {
        throw new AgentInputError(
          "For new fields put formula and displayType inside fields[]"
        )
      }
      const fields = change.fields?.map((field): CreateEidosFileFieldInput => {
        const { name } = field
        if (field.type === "formula") {
          if (!field.formula?.trim()) {
            throw new AgentInputError("Supply fields[].formula")
          }
          return {
            name: required(name),
            type: "formula",
            property: {
              formula: field.formula,
              displayType: field.displayType ?? "text",
            },
          }
        }
        const { type, options } = field
        return {
          name: required(name),
          type,
          ...(options
            ? {
                property: {
                  options: options.map((option) =>
                    typeof option === "string" ? { name: option } : option
                  ),
                },
              }
            : {}),
        }
      })
      if (change.action === "create_table") {
        return editor.createTable({ name: required(change.name), fields })
      }
      if (fields?.length !== 1) {
        throw new AgentInputError("Supply one field in fields")
      }
      return editor.addField(id, fields[0]!)
    }
    default:
      throw new AgentInputError("Unsupported operation")
  }
}
