import { Type, type Static } from "typebox"

const name = Type.String({ minLength: 1, maxLength: 256 })
const target = {
  path: Type.String({ minLength: 1, maxLength: 2048 }),
  table: Type.Optional(name),
}
const value = Type.Union([
  Type.String(),
  Type.Number(),
  Type.Boolean(),
  Type.Null(),
])
const conditions = {
  filters: Type.Optional(
    Type.Array(
      Type.Object({
        field: name,
        operator: Type.Union([
          Type.Literal("equals"),
          Type.Literal("not-equals"),
          Type.Literal("contains"),
          Type.Literal("not-contains"),
          Type.Literal("starts-with"),
          Type.Literal("ends-with"),
          Type.Literal("greater-than"),
          Type.Literal("greater-than-or-equal"),
          Type.Literal("less-than"),
          Type.Literal("less-than-or-equal"),
          Type.Literal("is-empty"),
          Type.Literal("is-not-empty"),
          Type.Literal("is-any-of"),
          Type.Literal("is-none-of"),
          Type.Literal("is-all-of"),
          Type.Literal("is-between"),
        ]),
        value: Type.Optional(Type.Union([value, Type.Array(value)])),
      }),
      { maxItems: 32 }
    )
  ),
  conjunction: Type.Optional(
    Type.Union([Type.Literal("and"), Type.Literal("or")])
  ),
  sorts: Type.Optional(
    Type.Array(
      Type.Object({
        field: name,
        direction: Type.Union([Type.Literal("asc"), Type.Literal("desc")]),
      }),
      { maxItems: 16 }
    )
  ),
  columns: Type.Optional(Type.Array(name, { minItems: 1, maxItems: 150 })),
}
const formula = Type.String({
  minLength: 1,
  maxLength: 8192,
  description:
    'Eidos expression. Double-quote exact field names even in arithmetic, e.g. "Price" * "Quantity". Single-quote string literals.',
})
const displayType = Type.Union([
  Type.Literal("text"),
  Type.Literal("number"),
  Type.Literal("integer"),
  Type.Literal("checkbox"),
  Type.Literal("date"),
  Type.Literal("datetime"),
  Type.Literal("url"),
])
export const queryParameters = Type.Object({
  selection: Type.Optional(Type.Boolean()),
  rowIds: Type.Optional(Type.Array(name, { minItems: 1, maxItems: 100 })),
  path: target.path,
  table: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description:
        "Optional exact table name. Omit on discovery when only the file path is known.",
    })
  ),
  previewFormula: Type.Optional(
    Type.Object({ formula, displayType: Type.Optional(displayType) })
  ),
  ...conditions,
  view: Type.Optional(name),
  search: Type.Optional(Type.String()),
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
})
export const viewParameters = Type.Object({
  ...target,
  ...conditions,
  action: Type.Union([
    Type.Literal("create"),
    Type.Literal("update"),
    Type.Literal("duplicate"),
  ]),
  view: Type.Optional(name),
  name: Type.Optional(name),
  layout: Type.Optional(
    Type.Union([
      Type.Literal("grid"),
      Type.Literal("gallery"),
      Type.Literal("kanban"),
      Type.Literal("calendar"),
    ])
  ),
  groupField: Type.Optional(name),
  dateField: Type.Optional(name),
})
const storedType = Type.Union([
  Type.Literal("text"),
  Type.Literal("number"),
  Type.Literal("integer"),
  Type.Literal("date"),
  Type.Literal("datetime"),
  Type.Literal("checkbox"),
  Type.Literal("url"),
  Type.Literal("select"),
  Type.Literal("multi-select"),
  Type.Literal("rating"),
])
export const optionColors = [
  "default",
  "gray",
  "brown",
  "pink",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
] as const
const coloredOption = Type.Object({ name, color: Type.Enum(optionColors) })
const field = Type.Union([
  Type.Object({
    name,
    type: storedType,
    options: Type.Optional(
      Type.Array(Type.Union([name, coloredOption]), { maxItems: 100 })
    ),
  }),
  Type.Object({
    name,
    type: Type.Literal("formula"),
    formula,
    displayType: Type.Optional(displayType),
  }),
])
export const schemaParameters = Type.Object({
  ...target,
  action: Type.Union([
    Type.Literal("create_file"),
    Type.Literal("create_table"),
    Type.Literal("rename_table"),
    Type.Literal("add_field"),
    Type.Literal("rename_field"),
    Type.Literal("update_formula"),
    Type.Literal("convert_field"),
    Type.Literal("set_option_colors"),
  ]),
  name: Type.Optional(name),
  field: Type.Optional(name),
  targetType: Type.Optional(storedType),
  options: Type.Optional(Type.Array(coloredOption, { minItems: 1 })),
  preview: Type.Optional(Type.Boolean()),
  formula: Type.Optional(formula),
  displayType: Type.Optional(displayType),
  fields: Type.Optional(
    Type.Array(field, {
      minItems: 1,
      maxItems: 64,
      description:
        "Schema definitions for create_table or add_field only. For row data use content.",
    })
  ),
})
export type AgentQuery = Static<typeof queryParameters>
export type AgentView = Static<typeof viewParameters>
export type AgentSchema = Static<typeof schemaParameters>
const rowActions = Type.Union([
  Type.Literal("insert_row"),
  Type.Literal("update_row"),
  Type.Literal("insert_rows"),
  Type.Literal("update_rows"),
])
const rowParameters = Type.Object({
  ...target,
  action: rowActions,
  selection: Type.Optional(Type.Boolean()),
  preview: Type.Optional(Type.Boolean()),
  rowId: Type.Optional(name),
  rowIds: Type.Optional(
    Type.Array(name, { minItems: 1, maxItems: 100, uniqueItems: true })
  ),
  content: Type.String({
    minLength: 2,
    maxLength: 64000,
    description:
      'Required for row actions. JSON text, e.g. update_rows with rowIds uses content = {"Status":"Done"} for all of them.',
  }),
})
export const mutationParameters = Type.Object({
  ...schemaParameters.properties,
  ...viewParameters.properties,
  ...rowParameters.properties,
  action: Type.Union([
    schemaParameters.properties.action,
    viewParameters.properties.action,
    rowActions,
  ]),
  content: Type.Optional(rowParameters.properties.content),
})
export type AgentRowChange = Static<typeof rowParameters>
export type AgentChange = AgentView | AgentSchema | AgentRowChange
export function isRowChange(change: AgentChange): change is AgentRowChange {
  return rowActions.anyOf.some((option) => option.const === change.action)
}
export interface EidosChangeRequest {
  type: "eidos-write"
  callId?: string
  id: number
  path: string
  change: AgentChange
}
