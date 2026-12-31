import { canonicalizeEidosFileJson, parseEidosFileJson } from "./canonical-json"
import { sourceInstantComparisonKey } from "./source-instant"
import {
  assertEidosFileCreationContext,
  assertEidosFileTemporalDefault,
  eidosFileTemporalDefaultValue,
  enableTemporalDefaultsFeature,
  type EidosFileCreationContext,
} from "./temporal-defaults"
import {
  assertEidosFileCalendarContext,
  hasEidosFileCalendarQuery,
  type EidosFileCalendarContext,
} from "./calendar-period"
import {
  hasEidosFileCalendarWindowQuery,
  isEidosFileCalendarWindowValue,
} from "./calendar-window"
import {
  enableCalendarQueryFeature,
  hasCalendarQueryFeature,
  requireCalendarQueryFeature,
  enableCalendarWindowFeature,
  requireCalendarWindowFeature,
} from "./calendar-query-feature"
import {
  isEidosFileCalendarDayValue,
  assertEidosFileCalendarZone,
  projectEidosFileCalendarInstant,
  supportsEidosFileCalendarProfile,
} from "./calendar-day"
import { isEidosFileUriReference } from "./canonical-conversion"
import { normalizeEidosFileColumnStatConfigs } from "./column-stats"
import type { EidosFileConnection, EidosFileSqlPrimitive } from "./connection"
import type { RecordNeighbors } from "./runtime-contract"
import {
  EIDOS_FILE_FIELDS_TABLE,
  EIDOS_FILE_FORMULA_FIELDS_TABLE,
  EIDOS_FILE_LOOKUP_FIELDS_TABLE,
  EIDOS_FILE_META_TABLE,
  EIDOS_FILE_RELATION_FIELDS_TABLE,
  EIDOS_FILE_TABLES_TABLE,
  EIDOS_FILE_VIEWS_TABLE,
  EIDOS_FILE_VIEW_ROW_ORDERS_TABLE,
} from "./constants"
import {
  baselineRowIdSeekBound,
  baselineViewRowOrderKey,
  baselineViewRowOrderKeySql,
  compareBinaryStrings,
  enableViewRowOrderFeature,
  hasViewRowOrderFeature,
  hasViewRowOrdersTable,
  installViewRowOrderDeleteTrigger,
  orderKeysBetween,
  VIEW_ROW_ORDER_KEY_MAX_BYTES,
  VIEW_ROW_ORDER_KEY_SOFT_BYTES,
  VIEW_ROW_ORDER_REBALANCE_MAX_ROWS,
  VIEW_ROW_ORDER_REORDER_ROWS_MAX,
} from "./view-row-order"
import { EidosFileError } from "./errors"
import {
  configuredTypeRef,
  eidosFileFieldValueType,
} from "./field-query-capabilities"
import { assertEidosFileValues, decodeEidosFileValues } from "./file-values"
import { registerEidosFormulaFunctions } from "./formula-functions"
import {
  assertEidosFileFormulaProfile,
  compileEidosFileFormula,
  compileEidosFileFormulaSource,
  eidosFileFormulaReferences,
  formulaCalendarBinding,
  rewriteEidosFileFormulaFieldReferences,
  UnsupportedFormulaFunctionError,
} from "./formula"
import {
  assertEidosFileDisplayName,
  assertEidosFileTableName,
  assertEidosFileUuid,
  createEidosFileUuid,
  quoteIdentifier,
} from "./identifiers"
import {
  eidosFileLookupDisplayType,
  eidosFileLookupElementType,
  eidosFileLookupStorageCodec,
  eidosFileLookupTargetDisplayType,
  eidosFileLookupValueType,
} from "./lookup"
import { registerEidosLookupFunctions } from "./lookup-functions"
import {
  assertEidosFileRowQuery,
  compileEidosFileRowQuery,
  eidosFileRowQuerySearchFields,
  eidosFileSortExpression,
  isEidosFileFilterOperator,
  normalizeEidosFileFilter,
  normalizeEidosFileRowQuery,
  normalizeEidosFileSorts,
} from "./query"
import {
  decodeEidosFileRelationIds,
  encodeEidosFileRelationIds,
} from "./relation-values"
import { incrementEidosFileRevision } from "./schema"
import {
  assertEidosFileMultiSelectHasNoDefaultOption,
  assertEidosFileSelectDefaultOption,
  assertEidosFileSelectOptions,
  parseEidosFileSelectDefaultOption,
} from "./select-options"
import { scanStableRowPages } from "./stable-row-scan"
import {
  currentEidosFileInstant,
  eidosFileDateSqlCheck,
  eidosFileInstantSqlCheck,
  normalizeEidosFileDate,
  normalizeEidosFileInstant,
} from "./temporal"
import type {
  CreateEidosFileFieldInput,
  CreateEidosFileTableInput,
  CreateEidosFileViewInput,
  EidosFileColumnStatConfig,
  EidosFileColumnStatResult,
  EidosFileFieldInfo,
  EidosFileFieldPlacement,
  EidosFileFieldType,
  EidosFileFilterGroup,
  EidosFileFilterRule,
  EidosFileFormulaPreview,
  EidosFileFormulaPreviewInput,
  EidosFileLogicalRow,
  EidosFileLogicalValue,
  EidosFileLookupAggregate,
  EidosFileMetadata,
  EidosFileRow,
  EidosFileRowGroupCount,
  EidosFileRowPage,
  EidosFileRowPageProjection,
  EidosFileRowQuery,
  EidosFileRowRange,
  EidosFileRowUpdate,
  EidosFileRowsMutation,
  EidosFileRowViewPlacement,
  EidosFileViewRowPlacement,
  EidosFileSchemaMutation,
  EidosFileSourceFieldType,
  EidosFileSort,
  EidosFileTableAggregateItem,
  EidosFileTableAggregateOptions,
  EidosFileTableAggregateResult,
  EidosFileTableInfo,
  EidosFileViewInfo,
  ImportEidosFileFieldInput,
  UpdateEidosFileFieldInput,
  UpdateEidosFileTableInput,
  UpdateEidosFileViewInput,
} from "./types"
import { isEidosFileCalendarPeriodValue } from "./calendar-period"
import {
  upgradeEidosFileDateQuery,
  eidosFileDateQueryUpgradeReceipt,
  EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT,
  EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT_MAX_BYTES,
} from "./calendar-query-upgrade"
import { validateEidosFile } from "./validation"
import { inferEidosFileCreationDefaults } from "./creation-defaults"

interface TableRow {
  id: string
  name: string
  physical_name: string
  label_field_id: string
  position: number
  settings_json: string
  created_at: string
  updated_at: string
}

interface FieldRow {
  id: string
  table_id: string
  name: string
  physical_name: string | null
  type: EidosFileFieldType
  system_role: "row-id" | "created-time" | "updated-time" | null
  nullable: number
  position: number
  settings_json: string
  created_at: string
  updated_at: string
}

interface RelationRow {
  field_id: string
  direction: "forward" | "inverse"
  inverse_of_field_id: string | null
  target_table_id: string
  cardinality: "one" | "many"
  on_delete: "restrict" | "detach" | "preserve" | null
}

interface DeletedPhysicalRowState {
  tableId: string
  physicalTable: string
  row: Record<string, EidosFileSqlPrimitive>
}

interface DetachedRelationState {
  tableId: string
  physicalTable: string
  physicalColumn: string
  rowId: string
  value: EidosFileSqlPrimitive
  detachedValue: EidosFileSqlPrimitive
}

interface DeletedViewRowOrderState {
  viewId: string
  rowId: string
  orderKey: string
  updatedAt: string
}

interface RowDeletionUndoState {
  tableId: string
  rowIds: string[]
  rows: DeletedPhysicalRowState[]
  detachedRelations: DetachedRelationState[]
  viewRowOrders: DeletedViewRowOrderState[]
}

interface ViewRowOrderUndoChange {
  rowId: string
  beforeKey: string | null
  beforeUpdatedAt: string | null
  afterKey: string | null
  afterUpdatedAt: string | null
}

interface ViewRowOrderUndoState {
  tableId: string
  viewId: string
  changes: ViewRowOrderUndoChange[]
}

type RowMutationUndoEntry =
  | { kind: "restore-delete"; state: RowDeletionUndoState }
  | { kind: "repeat-delete"; state: RowDeletionUndoState }
  | { kind: "undo-reorder"; state: ViewRowOrderUndoState }
  | { kind: "redo-reorder"; state: ViewRowOrderUndoState }

interface RetainedRowMutationUndoEntry {
  entry: RowMutationUndoEntry
  bytes: number
}

interface PreparedRowMutationUndoEntry {
  token: string
  retained: RetainedRowMutationUndoEntry
}

const ROW_MUTATION_UNDO_ENTRIES_MAX = 50
const ROW_MUTATION_UNDO_BYTES_MAX = 64 * 1024 * 1024

interface FormulaRow {
  field_id: string
  source_text: string
  result_type: string
}

interface LookupRow {
  field_id: string
  relation_field_id: string
  target_field_id: string
  aggregate: EidosFileLookupAggregate
  distinct_values: number
}

function sameSqlValue(
  left: EidosFileSqlPrimitive | undefined,
  right: EidosFileSqlPrimitive
): boolean {
  if (left instanceof Uint8Array && right instanceof Uint8Array) {
    return (
      left.byteLength === right.byteLength &&
      left.every((value, index) => value === right[index])
    )
  }
  if (
    (typeof left === "number" || typeof left === "bigint") &&
    (typeof right === "number" || typeof right === "bigint") &&
    (typeof left === "bigint" || Number.isInteger(left)) &&
    (typeof right === "bigint" || Number.isInteger(right))
  ) {
    return BigInt(left) === BigInt(right)
  }
  return Object.is(left, right)
}

interface ViewRow {
  id: string
  table_id: string
  name: string
  type: string
  query_json: string
  layout_json: string
  position: number
  created_at: string
  updated_at: string
}

interface RuntimeSchema {
  tables: Map<string, TableRow>
  fields: Map<string, EidosFileFieldInfo>
  fieldsByTable: Map<string, EidosFileFieldInfo[]>
  relations: Map<string, RelationRow>
  formulas: Map<string, FormulaRow>
  lookups: Map<string, LookupRow>
}

interface FormulaSqlScope {
  usesToday?: true
}

interface PreparedField {
  id: string
  name: string
  type: EidosFileFieldType
  physicalName: string | null
  settings: Record<string, unknown>
  input?: CreateEidosFileFieldInput
  isRecordLabel: boolean
  systemRole: "row-id" | "created-time" | "updated-time" | null
  nullable: boolean
}

function systemFieldsLast<T extends { systemRole?: string | null }>(
  fields: readonly T[]
): T[] {
  return [
    ...fields.filter(
      (field) => field.systemRole === null || field.systemRole === undefined
    ),
    ...fields.filter(
      (field) => field.systemRole !== null && field.systemRole !== undefined
    ),
  ]
}

const SYSTEM_FIELD_NAMES = {
  "row-id": "_id",
  "created-time": "_created_at",
  "last-edited-time": "_updated_at",
} as const

const SYSTEM_FIELD_PHYSICAL_NAMES = {
  "row-id": "_id",
  "created-time": "_created_at",
  "last-edited-time": "_updated_at",
} as const

const LABEL_TYPES = new Set<EidosFileFieldType>([
  "row-id",
  "created-time",
  "last-edited-time",
  "text",
  "number",
  "integer",
  "checkbox",
  "date",
  "datetime",
  "url",
  "rating",
  "select",
  "formula",
  "lookup",
])

function uuid(value: string): string {
  return assertEidosFileUuid(value)
}

function jsonObject(value: string): Record<string, unknown> {
  try {
    const parsed = parseEidosFileJson(value)
    return parsed && !Array.isArray(parsed) && typeof parsed === "object"
      ? parsed
      : {}
  } catch {
    return {}
  }
}

function canonicalFieldType(input: {
  type: EidosFileFieldType
}): EidosFileFieldType {
  return input.type === "rating" ? "integer" : input.type
}

function persistedFieldType(type: EidosFileFieldType): EidosFileFieldType {
  if (type === "row-id") return "text"
  if (type === "created-time" || type === "last-edited-time") return "datetime"
  if (type === "rating") return "integer"
  return type
}

function canonicalTemporalProjection(expression: string, type: string): string {
  if (type === "date") {
    return `CASE WHEN (${expression}) IS NULL THEN NULL
      ELSE strftime('%Y-%m-%d', (${expression}), '+0 days') END`
  }
  if (type === "datetime") {
    return `CASE WHEN (${expression}) IS NULL THEN NULL
      ELSE strftime('%Y-%m-%dT%H:%M:%fZ', (${expression})) END`
  }
  return expression
}

function isVirtualField(
  type: EidosFileFieldType,
  input?: CreateEidosFileFieldInput
): boolean {
  if (type === "formula" || type === "lookup") return true
  return (
    type === "relation" &&
    input !== undefined &&
    input.type === "relation" &&
    input.property.direction === "inverse"
  )
}

function fieldColumnSql(field: PreparedField): string | null {
  if (!field.physicalName) return null
  const column = quoteIdentifier(field.physicalName)
  switch (field.type) {
    case "row-id":
      return `${column} TEXT PRIMARY KEY COLLATE BINARY
        CHECK(length(CAST(${column} AS BLOB))=36 AND instr(${column},char(0))=0
          AND substr(${column},9,1)='-' AND substr(${column},14,1)='-'
          AND substr(${column},15,1)='7' AND substr(${column},19,1)='-'
          AND substr(${column},20,1) IN ('8','9','a','b') AND substr(${column},24,1)='-'
          AND lower(${column})=${column}
          AND length(CAST(replace(${column},'-','') AS BLOB))=32
          AND replace(${column},'-','') NOT GLOB '*[^0-9a-f]*')`
    case "created-time":
    case "last-edited-time":
      return `${column} TEXT NOT NULL CHECK(${eidosFileInstantSqlCheck(column)})`
    case "text":
    case "url":
    case "select":
      return `${column} TEXT${field.nullable ? "" : " NOT NULL"}`
    case "number":
      return `${column} REAL${field.nullable ? "" : " NOT NULL"}`
    case "integer":
      return `${column} INTEGER${field.nullable ? "" : " NOT NULL"}`
    case "date":
      return `${column} TEXT${field.nullable ? "" : " NOT NULL"} CHECK(${eidosFileDateSqlCheck(column)})`
    case "datetime":
      return `${column} TEXT${field.nullable ? "" : " NOT NULL"} CHECK(${eidosFileInstantSqlCheck(column)})`
    case "rating":
      return `${column} INTEGER`
    case "checkbox":
      return `${column} INTEGER${field.nullable ? "" : " NOT NULL"} DEFAULT 0 CHECK(${column} IS NULL OR ${column} IN (0, 1))`
    case "file":
    case "multi-select":
    case "relation":
      return `${column} TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(${column}) AND json_type(${column}) = 'array')`
    default:
      return null
  }
}

function stablePosition(
  value: number | null | undefined,
  fallback: number
): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : fallback
}

function presentationSettingsObject(
  source: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  const property = source ? { ...source } : {}
  for (const key of [
    "formula",
    "displayType",
    "targetTableId",
    "targetField",
    "multiple",
    "direction",
    "sourceFieldId",
    "cardinality",
    "onDelete",
    "relationField",
    "aggregate",
    "distinct",
  ]) {
    delete property[key]
  }
  return property
}

function assertedRawSelectOptions(
  property: Record<string, unknown> | null | undefined
): Array<Record<string, unknown>> {
  assertEidosFileSelectOptions(property)
  return Array.isArray(property?.options)
    ? property.options.map((option) => ({
        ...(option as Record<string, unknown>),
      }))
    : []
}

function presentationSettings(
  input: CreateEidosFileFieldInput
): Record<string, unknown> {
  const property = presentationSettingsObject(
    "property" in input ? input.property : undefined
  )
  assertEidosFileTemporalDefault(input.type, property)
  if (input.type === "select" || input.type === "multi-select") {
    property.options = assertedRawSelectOptions(
      "property" in input ? input.property : undefined
    )
    if (input.type === "select") {
      const defaultOption = assertEidosFileSelectDefaultOption(property)
      if (defaultOption === null) delete property.defaultOption
      else property.defaultOption = defaultOption
    } else {
      assertEidosFileMultiSelectHasNoDefaultOption(property)
    }
  }
  return property
}

function transformOptionValue(
  value: unknown,
  fieldId: string,
  changes: Map<string, string>
): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => transformOptionValue(entry, fieldId, changes))
  }
  if (!value || typeof value !== "object") return value
  const object = value as Record<string, unknown>
  const referencesField = object.fieldId === fieldId || object.field === fieldId
  const next: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(object)) {
    if (
      referencesField &&
      (key === "value" ||
        key === "values" ||
        key === "lower" ||
        key === "upper")
    ) {
      next[key] = Array.isArray(entry)
        ? entry.map((item) =>
            typeof item === "string" ? (changes.get(item) ?? item) : item
          )
        : typeof entry === "string"
          ? (changes.get(entry) ?? entry)
          : entry
    } else {
      next[key] = transformOptionValue(entry, fieldId, changes)
    }
  }
  return next
}

function rowValue(value: EidosFileSqlPrimitive): EidosFileRow[string] {
  return value
}

function cursorSortValue(
  row: Record<string, EidosFileSqlPrimitive>,
  field: EidosFileFieldInfo
): EidosFileSqlPrimitive {
  const value = row[field.tableColumnName] ?? null
  if (
    typeof value === "string" &&
    (field.storageCodec === "json_array" || field.storageCodec === "relation")
  ) {
    try {
      const parsed = parseEidosFileJson(value)
      if (Array.isArray(parsed)) {
        const first = parsed.find((entry) => entry !== null)
        return typeof first === "string" ||
          typeof first === "number" ||
          typeof first === "boolean" ||
          first === null ||
          first === undefined
          ? first === true
            ? 1
            : first === false
              ? 0
              : (first ?? null)
          : canonicalizeEidosFileJson(first)
      }
    } catch {
      return null
    }
  }
  return value
}

function encodeCursorSqlValue(value: EidosFileSqlPrimitive): unknown {
  if (typeof value === "bigint") return { integer: value.toString() }
  if (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value
  }
  throw new EidosFileError(
    "invalid-query",
    "Sort boundary is not a scalar JSON cursor value"
  )
}

function decodeCursorSqlValue(value: unknown): EidosFileSqlPrimitive {
  if (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value
  }
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    "integer" in value &&
    typeof value.integer === "string" &&
    /^-?(?:0|[1-9][0-9]*)$/.test(value.integer)
  ) {
    const integer = BigInt(value.integer)
    if (
      integer >= -9_223_372_036_854_775_808n &&
      integer <= 9_223_372_036_854_775_807n
    ) {
      return integer
    }
  }
  throw new EidosFileError("invalid-query", "Cursor sort value is invalid")
}

function uniqueSortFields(
  fields: EidosFileFieldInfo[],
  sorts: EidosFileSort[] | undefined
): Array<{ field: EidosFileFieldInfo; sort: EidosFileSort }> {
  const byColumn = new Map(
    fields.map((field) => [field.tableColumnName, field])
  )
  const seen = new Set<string>()
  return (sorts ?? []).flatMap((sort) => {
    if (seen.has(sort.field)) return []
    const field = byColumn.get(sort.field)
    if (!field) return []
    seen.add(sort.field)
    return [{ field, sort }]
  })
}

function replaceVirtualTableFields(sql: string, fields: string): string {
  const declaration = sql.match(
    /^CREATE\s+VIRTUAL\s+TABLE\s+(?:"(?:[^"]|"")*"|'(?:[^']|'')*'|`(?:[^`]|``)*`|\[[^\]]*\]|[^\s(]+)\s+USING\s+\w+\s*\(/i
  )
  const start = declaration ? declaration[0].length - 1 : -1
  const end = sql.lastIndexOf(")")
  if (start < 0 || end < start)
    throw new EidosFileError(
      "invalid-schema",
      "Invalid virtual table declaration"
    )
  const args: string[] = []
  let argument = "",
    quote = ""
  for (const character of sql.slice(start + 1, end)) {
    if (quote) {
      argument += character
      if (character === quote) quote = ""
    } else if (character === "'" || character === '"' || character === "`") {
      quote = character
      argument += character
    } else if (character === ",") {
      args.push(argument)
      argument = ""
    } else argument += character
  }
  args.push(argument)
  if (quote)
    throw new EidosFileError(
      "invalid-schema",
      "Unterminated virtual table argument"
    )
  const replacement = `fields = '${fields.replace(/'/g, "''")}'`
  const index = args.findIndex((arg) => /^\s*fields\s*=/i.test(arg))
  if (index < 0) args.push(replacement)
  else args[index] = replacement
  return `${sql.slice(0, start + 1)}${args.join(",")}${sql.slice(end)}`
}

function assertCursorRowId(value: string, label = "Cursor Row ID"): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    throw new EidosFileError("invalid-query", `${label} is invalid`)
  }
  return value
}

function compileKeysetAfter(
  sorts: Array<{ field: EidosFileFieldInfo; sort: EidosFileSort }>,
  values: EidosFileSqlPrimitive[],
  lastId: string
): { sql: string; params: EidosFileSqlPrimitive[] } {
  if (values.length !== sorts.length) {
    throw new EidosFileError("invalid-query", "Cursor sort tuple is invalid")
  }
  const params: EidosFileSqlPrimitive[] = []
  const branches: string[] = []
  // Equality placeholders occur in every later branch, so construct the
  // parameter list in the same branch order instead of sharing SQL prefixes.
  sorts.forEach(({ field, sort }, index) => {
    const expression = eidosFileSortExpression(field)
    const value = values[index] ?? null
    let after: string
    if (value === null) {
      after = sort.nulls === "first" ? `${expression} IS NOT NULL` : "0"
    } else {
      const comparison = sort.direction === "desc" ? "<" : ">"
      after =
        sort.nulls === "last"
          ? `(${expression} ${comparison} ? OR ${expression} IS NULL)`
          : `${expression} ${comparison} ?`
    }
    if (after !== "0") {
      const parts: string[] = []
      for (let prefixIndex = 0; prefixIndex < index; prefixIndex += 1) {
        const prefixExpression = eidosFileSortExpression(
          sorts[prefixIndex]!.field
        )
        const prefixValue = values[prefixIndex] ?? null
        if (prefixValue === null) parts.push(`${prefixExpression} IS NULL`)
        else {
          parts.push(`${prefixExpression} IS ?`)
          params.push(prefixValue)
        }
      }
      parts.push(after)
      if (value !== null) params.push(value)
      branches.push(`(${parts.join(" AND ")})`)
    }
  })
  const finalParts: string[] = []
  sorts.forEach(({ field }, index) => {
    const expression = eidosFileSortExpression(field)
    const value = values[index] ?? null
    if (value === null) finalParts.push(`${expression} IS NULL`)
    else {
      finalParts.push(`${expression} IS ?`)
      params.push(value)
    }
  })
  finalParts.push('"__base_rowid" > ?')
  params.push(assertCursorRowId(lastId, "Cursor Row ID"))
  branches.push(`(${finalParts.join(" AND ")})`)
  return { sql: `(${branches.join(" OR ")})`, params }
}

function compileKeysetBefore(
  sorts: Array<{ field: EidosFileFieldInfo; sort: EidosFileSort }>,
  values: EidosFileSqlPrimitive[],
  firstId: string
): { sql: string; params: EidosFileSqlPrimitive[] } {
  if (values.length !== sorts.length) {
    throw new EidosFileError("invalid-query", "Sort boundary is invalid")
  }
  const params: EidosFileSqlPrimitive[] = []
  const branches: string[] = []
  sorts.forEach(({ field, sort }, index) => {
    const expression = eidosFileSortExpression(field)
    const value = values[index] ?? null
    let before: string
    if (value === null) {
      before = sort.nulls === "last" ? `${expression} IS NOT NULL` : "0"
    } else {
      const comparison = sort.direction === "desc" ? ">" : "<"
      before =
        sort.nulls === "first"
          ? `(${expression} ${comparison} ? OR ${expression} IS NULL)`
          : `${expression} ${comparison} ?`
    }
    if (before !== "0") {
      const parts: string[] = []
      for (let prefixIndex = 0; prefixIndex < index; prefixIndex += 1) {
        const prefixExpression = eidosFileSortExpression(
          sorts[prefixIndex]!.field
        )
        const prefixValue = values[prefixIndex] ?? null
        if (prefixValue === null) parts.push(`${prefixExpression} IS NULL`)
        else {
          parts.push(`${prefixExpression} IS ?`)
          params.push(prefixValue)
        }
      }
      parts.push(before)
      if (value !== null) params.push(value)
      branches.push(`(${parts.join(" AND ")})`)
    }
  })
  const finalParts: string[] = []
  sorts.forEach(({ field }, index) => {
    const expression = eidosFileSortExpression(field)
    const value = values[index] ?? null
    if (value === null) finalParts.push(`${expression} IS NULL`)
    else {
      finalParts.push(`${expression} IS ?`)
      params.push(value)
    }
  })
  finalParts.push('"__base_rowid" < ?')
  params.push(assertCursorRowId(firstId, "Row ID"))
  branches.push(`(${finalParts.join(" AND ")})`)
  return { sql: `(${branches.join(" OR ")})`, params }
}

function filterToStorage(
  filter: EidosFileFilterGroup | null | undefined,
  fields: EidosFileFieldInfo[]
): Record<string, unknown> | null {
  if (filter) assertEidosFileRowQuery({ filter })
  const normalized = normalizeEidosFileFilter(filter)
  if (!normalized) return null
  const byKey = new Map<string, EidosFileFieldInfo>()
  for (const field of fields) {
    if (field.id) {
      byKey.set(field.id, field)
      byKey.set(field.tableColumnName, field)
      byKey.set(field.name, field)
    }
  }
  const convertRule = (
    rule: EidosFileFilterRule
  ): Record<string, unknown> | null => {
    const field = byKey.get(rule.field)
    if (!field?.id) return null
    const fieldId = field.id
    const list =
      field.storageCodec === "json_array" || field.storageCodec === "relation"
    const values = Array.isArray(rule.value) ? rule.value : [rule.value ?? null]
    const scalar = values[0] ?? null
    const equalityValue =
      list && Array.isArray(rule.value) ? rule.value : scalar
    const requireValue = () => {
      if (scalar === null) {
        throw new EidosFileError(
          "invalid-query",
          `Saved View filter ${rule.operator} requires an operand`
        )
      }
      return scalar
    }
    const requireValues = () => {
      if (values.some((value) => value === null)) {
        throw new EidosFileError(
          "invalid-query",
          `Saved View filter ${rule.operator} requires non-null operands`
        )
      }
      return values
    }
    const membership = (): Record<string, unknown> =>
      list
        ? { fieldId, op: "has-any", values: requireValues() }
        : { fieldId, op: "in", values: requireValues() }

    if (rule.operator === "is-in-calendar-window") {
      if (!isEidosFileCalendarWindowValue(rule.value))
        throw new EidosFileError(
          "invalid-query",
          "Saved calendar window is invalid"
        )
      return { op: "calendar-window", fieldId, ...rule.value }
    }
    if (rule.operator === "is-in-calendar-period") {
      if (!isEidosFileCalendarPeriodValue(rule.value))
        throw new EidosFileError(
          "invalid-query",
          "Saved calendar period is invalid"
        )
      return { op: "calendar-period", fieldId, ...rule.value }
    }
    if (rule.operator === "is-on-calendar-day") {
      if (!isEidosFileCalendarDayValue(rule.value))
        throw new EidosFileError(
          "invalid-query",
          "Saved View calendar day filter is invalid"
        )
      throw new EidosFileError(
        "unsupported-feature",
        "Retired calendar-day query requires an explicit date filter upgrade"
      )
    }
    if (rule.operator === "is-relative-to-today") {
      const relative = rule.value
      if (
        !relative ||
        typeof relative !== "object" ||
        Array.isArray(relative) ||
        !("direction" in relative) ||
        !("unit" in relative) ||
        !["past", "next", "this"].includes(String(relative.direction)) ||
        !["day", "week", "month", "year"].includes(String(relative.unit))
      ) {
        throw new EidosFileError(
          "invalid-query",
          "Saved View relative date filter is invalid"
        )
      }
      throw new EidosFileError(
        "unsupported-feature",
        "Retired relative-date query requires an explicit date filter upgrade"
      )
    }
    if (rule.operator === "is-between") {
      if (
        !Array.isArray(rule.value) ||
        rule.value.length !== 2 ||
        rule.value.some((value) => value === null)
      ) {
        throw new EidosFileError(
          "invalid-query",
          "Saved View between filter is invalid"
        )
      }
      return {
        fieldId,
        lower: rule.value[0],
        op: "between",
        upper: rule.value[1],
      }
    }
    switch (rule.operator) {
      case "is-empty":
        return list
          ? { fieldId, op: "eq", value: [] }
          : { fieldId, op: "is-null" }
      case "is-not-empty":
        return list
          ? { fieldId, op: "ne", value: [] }
          : { fieldId, op: "is-not-null" }
      case "equals":
        return equalityValue === null
          ? { fieldId, op: "is-null" }
          : { fieldId, op: "eq", value: equalityValue }
      case "not-equals":
        return equalityValue === null
          ? { fieldId, op: "is-not-null" }
          : { fieldId, op: "ne", value: equalityValue }
      case "less-than":
        return { fieldId, op: "lt", value: requireValue() }
      case "less-than-or-equal":
        return { fieldId, op: "lte", value: requireValue() }
      case "greater-than":
        return { fieldId, op: "gt", value: requireValue() }
      case "greater-than-or-equal":
        return { fieldId, op: "gte", value: requireValue() }
      case "contains":
        return list
          ? membership()
          : { fieldId, op: "contains", value: String(requireValue()) }
      case "not-contains":
        return {
          arg: list
            ? membership()
            : { fieldId, op: "contains", value: String(requireValue()) },
          op: "not",
        }
      case "starts-with":
        return { fieldId, op: "starts-with", value: String(requireValue()) }
      case "ends-with":
        return { fieldId, op: "ends-with", value: String(requireValue()) }
      case "is-any-of":
        return membership()
      case "is-all-of":
        return { fieldId, op: "has-all", values: requireValues() }
      case "is-none-of":
        return { arg: membership(), op: "not" }
    }
  }
  const convertGroup = (
    group: EidosFileFilterGroup
  ): Record<string, unknown> => {
    const node: Record<string, unknown> = {
      args: group.children.flatMap((child) => {
        const converted =
          child.type === "group" ? convertGroup(child) : convertRule(child)
        return converted ? [converted] : []
      }),
      op: group.conjunction,
    }
    return group.negated ? { arg: node, op: "not" } : node
  }
  return convertGroup(normalized)
}

function filterFromStorage(
  value: unknown,
  fields: EidosFileFieldInfo[]
): EidosFileFilterGroup | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const ids = new Set(fields.flatMap((field) => (field.id ? [field.id] : [])))
  const convert = (input: unknown): EidosFileFilterGroup | null => {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null
    const group = input as Record<string, unknown>
    if (!Array.isArray(group.args)) return null
    const children: EidosFileFilterGroup["children"] = []
    for (const child of group.args) {
      if (!child || typeof child !== "object" || Array.isArray(child)) continue
      const object = child as Record<string, unknown>
      if (Array.isArray(object.args)) {
        const nested = convert(object)
        if (nested) children.push(nested)
      } else if (
        typeof object.field === "string" &&
        typeof object.op === "string"
      ) {
        if (ids.has(object.field)) {
          children.push({
            type: "rule",
            field: object.field,
            operator: object.op as EidosFileFilterRule["operator"],
            ...("value" in object ? { value: object.value as never } : {}),
          } as EidosFileFilterGroup["children"][number])
        }
      }
    }
    return {
      type: "group",
      conjunction: group.op === "or" ? "or" : "and",
      children,
    }
  }
  const runtimeGroup = (
    conjunction: "and" | "or",
    children: EidosFileFilterGroup["children"]
  ): EidosFileFilterGroup => ({ type: "group", conjunction, children })
  const convertRuntime = (
    input: unknown
  ): EidosFileFilterGroup["children"][number] | null => {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null
    const node = input as Record<string, unknown>
    if ((node.op === "and" || node.op === "or") && Array.isArray(node.args)) {
      return runtimeGroup(
        node.op,
        node.args.flatMap((child) => {
          const converted = convertRuntime(child)
          return converted ? [converted] : []
        })
      )
    }
    if (node.op === "not" && node.arg !== undefined) {
      const child = convertRuntime(node.arg)
      if (!child) return null
      const nested =
        child.type === "group" ? child : runtimeGroup("and", [child])
      return { ...nested, negated: nested.negated !== true }
    }
    if (
      typeof node.fieldId !== "string" ||
      !ids.has(node.fieldId) ||
      typeof node.op !== "string"
    ) {
      return null
    }
    const field = node.fieldId
    if (node.op === "between") {
      return {
        type: "rule",
        field,
        operator: "is-between",
        value: [node.lower, node.upper] as never,
      }
    }
    if (node.op === "calendar-window") {
      return {
        type: "rule",
        field,
        operator: "is-in-calendar-window",
        value: {
          direction: node.direction,
          unit: node.unit,
          count: node.count,
        } as never,
      }
    }
    if (node.op === "calendar-period") {
      return {
        type: "rule",
        field,
        operator: "is-in-calendar-period",
        value: { unit: node.unit, offset: node.offset } as never,
      }
    }
    if (node.op === "calendar-day") {
      return {
        type: "rule",
        field,
        operator: "is-on-calendar-day",
        value: {
          day: node.day,
          timeZone: node.timeZone,
          timeZoneData: node.timeZoneData,
        } as never,
      }
    }
    if (node.op === "relative-date") {
      return {
        type: "rule",
        field,
        operator: "is-relative-to-today",
        value: { direction: node.direction, unit: node.unit } as never,
      }
    }
    if (node.op === "has-all") {
      return {
        type: "rule",
        field,
        operator: "is-all-of",
        value: node.values as never,
      }
    }
    if (node.op === "in") {
      return runtimeGroup(
        "or",
        (node.values as unknown[]).map((entry) => ({
          type: "rule" as const,
          field,
          operator: "equals" as const,
          value: entry as never,
        }))
      )
    }
    if (node.op === "is-null" || node.op === "is-not-null") {
      return {
        type: "rule",
        field,
        operator: node.op === "is-null" ? "equals" : "not-equals",
        value: null,
      }
    }
    const operator = RUNTIME_TO_COMPATIBILITY_OPERATOR[node.op]
    if (!operator) return null
    return {
      type: "rule",
      field,
      operator,
      ...(node.op === "has-any"
        ? { value: node.values as never }
        : node.op === "relation-has"
          ? { value: [node.rowId] as never }
          : "value" in node
            ? { value: node.value as never }
            : {}),
    }
  }
  const containsRuntimeField = (input: unknown): boolean => {
    if (!input || typeof input !== "object") return false
    if (Array.isArray(input)) return input.some(containsRuntimeField)
    const node = input as Record<string, unknown>
    return (
      typeof node.fieldId === "string" ||
      Object.values(node).some(containsRuntimeField)
    )
  }
  if (!containsRuntimeField(value)) {
    return normalizeEidosFileFilter(convert(value))
  }
  const converted = convertRuntime(value)
  return normalizeEidosFileFilter(
    converted?.type === "group"
      ? converted
      : converted
        ? runtimeGroup("and", [converted])
        : null
  )
}

const RUNTIME_TO_COMPATIBILITY_OPERATOR: Record<
  string,
  EidosFileFilterRule["operator"] | undefined
> = {
  eq: "equals",
  ne: "not-equals",
  lt: "less-than",
  lte: "less-than-or-equal",
  gt: "greater-than",
  gte: "greater-than-or-equal",
  contains: "contains",
  "starts-with": "starts-with",
  "ends-with": "ends-with",
  "has-any": "is-any-of",
  "relation-has": "is-any-of",
}

const RUNTIME_FILTER_OPERATORS = new Set([
  "is-null",
  "is-not-null",
  "eq",
  "ne",
  "lt",
  "lte",
  "gt",
  "gte",
  "between",
  "in",
  "contains",
  "starts-with",
  "ends-with",
  "has-any",
  "has-all",
  "relation-has",
  "relative-date",
  "calendar-day",
  "calendar-period",
  "calendar-window",
])

function sortsFromStorage(value: unknown): EidosFileSort[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return []
    const sort = entry as Record<string, unknown>
    const field =
      typeof sort.fieldId === "string"
        ? sort.fieldId
        : typeof sort.field === "string"
          ? sort.field
          : null
    if (!field) return []
    return [
      {
        field,
        direction:
          sort.direction === "desc" ? ("desc" as const) : ("asc" as const),
        nulls: sort.nulls === "first" ? ("first" as const) : ("last" as const),
      },
    ]
  })
}

function sortsToStorage(sorts: EidosFileSort[]): Record<string, unknown>[] {
  return sorts.map((sort) => ({
    direction: sort.direction,
    fieldId: sort.field,
    ...(sort.nulls === "first" ? { nulls: "first" } : {}),
  }))
}

function storedViewQueryStatus(
  query: Record<string, unknown>,
  fields: EidosFileFieldInfo[]
): "supported" | "unsupported" {
  const fieldIds = new Set(
    fields.flatMap((field) => (field.id ? [field.id] : []))
  )
  if (Object.keys(query).some((key) => key !== "filter" && key !== "sort")) {
    return "unsupported"
  }
  const supportedScalar = (value: unknown): boolean =>
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  const supportedRuleValue = (
    operator: EidosFileFilterRule["operator"],
    value: unknown
  ): boolean => {
    if (operator === "is-in-calendar-window")
      return isEidosFileCalendarWindowValue(value)
    if (operator === "is-in-calendar-period")
      return isEidosFileCalendarPeriodValue(value)
    if (
      operator === "is-on-calendar-day" ||
      operator === "is-relative-to-today"
    )
      return false
    if (operator === "is-between") {
      return (
        Array.isArray(value) &&
        value.length === 2 &&
        value.every(supportedScalar)
      )
    }
    return (
      value === undefined ||
      supportedScalar(value) ||
      (Array.isArray(value) && value.every(supportedScalar))
    )
  }
  const filterSupported = (value: unknown): boolean => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false
    const node = value as Record<string, unknown>
    if ((node.op === "and" || node.op === "or") && Array.isArray(node.args)) {
      return (
        Object.keys(node).every((key) => key === "op" || key === "args") &&
        node.args.every(filterSupported)
      )
    }
    if (node.op === "not") {
      return (
        Object.keys(node).every((key) => key === "op" || key === "arg") &&
        filterSupported(node.arg)
      )
    }
    if (typeof node.fieldId === "string") {
      if (
        !fieldIds.has(node.fieldId) ||
        typeof node.op !== "string" ||
        !RUNTIME_FILTER_OPERATORS.has(node.op)
      ) {
        return false
      }
      const allowed = new Set(["fieldId", "op"])
      if (
        [
          "eq",
          "ne",
          "lt",
          "lte",
          "gt",
          "gte",
          "contains",
          "starts-with",
          "ends-with",
        ].includes(node.op)
      ) {
        allowed.add("value")
        if (!("value" in node) || node.value === null) return false
      } else if (["in", "has-any", "has-all"].includes(node.op)) {
        allowed.add("values")
        if (!Array.isArray(node.values)) return false
      } else if (node.op === "between") {
        allowed.add("lower")
        allowed.add("upper")
        if (
          !("lower" in node) ||
          !("upper" in node) ||
          node.lower === null ||
          node.upper === null
        ) {
          return false
        }
      } else if (node.op === "relation-has") {
        allowed.add("rowId")
        if (typeof node.rowId !== "string") return false
      } else if (node.op === "calendar-window") {
        allowed.add("unit")
        allowed.add("direction")
        allowed.add("count")
        if (
          !isEidosFileCalendarWindowValue({
            unit: node.unit,
            direction: node.direction,
            count: node.count,
          })
        )
          return false
      } else if (node.op === "calendar-period") {
        allowed.add("unit")
        allowed.add("offset")
        if (
          !isEidosFileCalendarPeriodValue({
            unit: node.unit,
            offset: node.offset,
          })
        )
          return false
      } else if (node.op === "calendar-day" || node.op === "relative-date") {
        return false
      } else if (node.op === "calendar-day") {
        allowed.add("day")
        allowed.add("timeZone")
        allowed.add("timeZoneData")
        if (
          !supportedRuleValue("is-on-calendar-day", {
            day: node.day,
            timeZone: node.timeZone,
            timeZoneData: node.timeZoneData,
          })
        )
          return false
      } else if (node.op === "relative-date") {
        allowed.add("direction")
        allowed.add("unit")
        if (
          !["past", "next", "this"].includes(String(node.direction)) ||
          !["day", "week", "month", "year"].includes(String(node.unit))
        ) {
          return false
        }
      }
      return Object.keys(node).every((key) => allowed.has(key))
    }
    if (
      typeof node.field !== "string" ||
      !fieldIds.has(node.field) ||
      !isEidosFileFilterOperator(node.op) ||
      Object.keys(node).some(
        (key) => key !== "field" && key !== "op" && key !== "value"
      )
    ) {
      return false
    }
    return supportedRuleValue(node.op, node.value)
  }
  if ("filter" in query && !filterSupported(query.filter)) {
    return "unsupported"
  }
  if ("sort" in query) {
    if (!Array.isArray(query.sort)) return "unsupported"
    for (const value of query.sort) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return "unsupported"
      }
      const sort = value as Record<string, unknown>
      const field =
        typeof sort.fieldId === "string"
          ? sort.fieldId
          : typeof sort.field === "string"
            ? sort.field
            : null
      const fieldKey = typeof sort.fieldId === "string" ? "fieldId" : "field"
      if (
        !field ||
        !fieldIds.has(field) ||
        (sort.direction !== "asc" && sort.direction !== "desc") ||
        (sort.nulls !== undefined &&
          sort.nulls !== "first" &&
          sort.nulls !== "last") ||
        Object.keys(sort).some(
          (key) => key !== fieldKey && key !== "direction" && key !== "nulls"
        )
      ) {
        return "unsupported"
      }
    }
  }
  return "supported"
}

export class EidosFileRuntime {
  private mutationDepth = 0
  private virtualFieldCleanup: Array<{ tableId: string; key: string }> = []
  private mutationInstant: string | null = null
  private readonly rowMutationUndoEntries = new Map<
    string,
    RetainedRowMutationUndoEntry
  >()
  private rowMutationUndoBytes = 0
  private nestedMutationInvalidatesRowUndo = false
  private schemaCache:
    | { dataVersion: number; schema: RuntimeSchema }
    | undefined
  private readonly nowInstant: () => string
  private requestInstant: string | undefined
  private requestCalendar: EidosFileCalendarContext | undefined
  private batchQuerySequence = 0
  private readonly allocateId: () => string

  constructor(
    readonly connection: EidosFileConnection,
    private readonly ownsConnection = false,
    environment: {
      nowInstant?: () => string
      allocateId?: () => string
    } = {}
  ) {
    const clock = environment.nowInstant ?? currentEidosFileInstant
    this.nowInstant = () => this.requestInstant ?? clock()
    this.allocateId = environment.allocateId ?? (() => createEidosFileUuid())
    connection.exec("PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF;")
    connection.registerFunction("eidos_casefold", (value) =>
      value === null ? null : String(value).toUpperCase().toLowerCase()
    )
    connection.registerFunction(
      "eidos_source_instant_key",
      sourceInstantComparisonKey,
      1
    )
    connection.registerFunction(
      "eidos_canonical_number",
      (value) => {
        if (value === null) return null
        const number = Number(value)
        return Number.isFinite(number)
          ? canonicalizeEidosFileJson(Object.is(number, -0) ? 0 : number)
          : null
      },
      1
    )
    registerEidosFormulaFunctions(connection)
    assertEidosFileFormulaProfile(connection)
    registerEidosLookupFunctions(connection)
  }

  close(): void {
    this.clearRowMutationUndoEntries()
    if (this.ownsConnection) this.connection.close?.()
  }

  inspect() {
    return validateEidosFile(this.connection)
  }

  validate(
    options: {
      level?: "identity" | "structural" | "content" | "semantic" | "full"
    } = {}
  ) {
    return validateEidosFile(this.connection, options)
  }

  info(): EidosFileMetadata {
    const result = validateEidosFile(this.connection, { level: "identity" })
    if (!result.metadata || !result.valid) {
      throw new EidosFileError(
        "not-eidos-file",
        result.errors.map((issue) => issue.message).join("; ")
      )
    }
    return result.metadata
  }

  metadata(): EidosFileMetadata {
    return this.info()
  }

  private tableRow(tableId: string, schema = this.allSchema()): TableRow {
    const row = schema.tables.get(assertEidosFileUuid(tableId, "Table ID"))
    if (!row) {
      throw new EidosFileError(
        "table-not-found",
        `Eidos File Table not found: ${tableId}`
      )
    }
    return row
  }

  private isVirtualTable(tableId: string): boolean {
    const row = this.tableRow(tableId)
    const settings = jsonObject(row.settings_json)
    return (
      settings.tableType === "virtual" ||
      typeof settings.vtabModule === "string"
    )
  }

  private tableCapabilities(tableId: string): {
    insert: boolean
    delete: boolean | "clear_meta"
    update: boolean
    alterSchema: boolean
  } {
    const row = this.tableRow(tableId)
    const settings = jsonObject(row.settings_json)
    const caps = (settings.capabilities as Record<string, unknown>) ?? {}
    const isVirt =
      settings.tableType === "virtual" ||
      typeof settings.vtabModule === "string"
    return {
      insert: typeof caps.insert === "boolean" ? caps.insert : !isVirt,
      delete:
        typeof caps.delete === "boolean" || caps.delete === "clear_meta"
          ? (caps.delete as boolean | "clear_meta")
          : true,
      update: typeof caps.update === "boolean" ? caps.update : true,
      alterSchema:
        typeof caps.alterSchema === "boolean" ? caps.alterSchema : true,
    }
  }

  private syncVirtualTableSchema(tableId: string): void {
    const table = this.getTable(tableId)
    const tableName = table.physicalName ?? table.rawTableName
    const schemaRow = this.connection.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
      [tableName]
    )
    if (!schemaRow || !schemaRow.sql) return

    const allFields = this.listFields(tableId)
    const customFields = allFields.filter((f) => {
      if (!f.physicalName || f.settings?.isSystem === true) return false
      if (f.systemRole !== null) return false
      const name = (f.physicalName ?? f.name).toLowerCase()
      if (
        [
          "_id",
          "id",
          "name",
          "extension",
          "size",
          "_created_at",
          "_updated_at",
          "mtime",
          "path",
          "is_dir",
          "file",
          "mimetype",
          "mime_type",
        ].includes(name)
      ) {
        return false
      }
      return true
    })

    const fieldsSql = customFields.map((f) => {
      const colName = f.physicalName ?? f.name
      const typeStr = f.type as string
      const sqlType =
        typeStr === "integer" ||
        typeStr === "rating" ||
        typeStr === "boolean" ||
        typeStr === "checkbox"
          ? "INTEGER"
          : typeStr === "number" || typeStr === "float"
            ? "REAL"
            : "TEXT"
      return {
        name: colName,
        type: sqlType,
        key: String(f.settings?.vtabStorageKey ?? colName),
      }
    })
    // Keep storage identity independent from the display/SQL column name.

    const newSql = replaceVirtualTableFields(
      schemaRow.sql,
      JSON.stringify(fieldsSql)
    )

    this.connection.exec(`DROP TABLE ${quoteIdentifier(tableName)};`)
    this.connection.exec(newSql)
    this.schemaCache = undefined
  }

  private assertRowId(
    tableId: string,
    rowId: string,
    label = "Row ID"
  ): string {
    return this.rowIdValidator(tableId, label)(rowId)
  }

  private rowIdValidator(
    tableId: string,
    label = "Row ID"
  ): (rowId: string) => string {
    if (this.isVirtualTable(tableId)) {
      return (rowId) => {
        if (
          typeof rowId !== "string" ||
          rowId.length === 0 ||
          rowId.includes("\0")
        ) {
          throw new EidosFileError("invalid-value", `${label} is invalid`)
        }
        return rowId
      }
    }
    return (rowId) => assertEidosFileUuid(rowId, label)
  }

  private fieldRows(tableId: string): FieldRow[] {
    return this.connection.query<FieldRow>(
      `SELECT * FROM ${EIDOS_FILE_FIELDS_TABLE}
        WHERE table_id = ? ORDER BY position, id`,
      [assertEidosFileUuid(tableId, "Table ID")]
    )
  }

  private allSchema(): RuntimeSchema {
    const dataVersion = this.connection.dataVersion()
    if (
      this.mutationDepth === 0 &&
      this.schemaCache?.dataVersion === dataVersion
    ) {
      return this.schemaCache.schema
    }
    const tableRows = this.connection.query<TableRow>(
      `SELECT * FROM ${EIDOS_FILE_TABLES_TABLE}`
    )
    const tables = new Map(tableRows.map((table) => [uuid(table.id), table]))
    const relationRows = this.connection.query<RelationRow>(
      `SELECT * FROM ${EIDOS_FILE_RELATION_FIELDS_TABLE}`
    )
    const formulaRows = this.connection.query<FormulaRow>(
      `SELECT * FROM ${EIDOS_FILE_FORMULA_FIELDS_TABLE}`
    )
    const lookupRows = this.connection.query<LookupRow>(
      `SELECT * FROM ${EIDOS_FILE_LOOKUP_FIELDS_TABLE}`
    )
    const relations = new Map(
      relationRows.map((row) => [uuid(row.field_id), row])
    )
    const formulas = new Map(
      formulaRows.map((row) => [uuid(row.field_id), row])
    )
    const lookups = new Map(lookupRows.map((row) => [uuid(row.field_id), row]))
    const fields = new Map<string, EidosFileFieldInfo>()
    const fieldsByTable = new Map<string, EidosFileFieldInfo[]>()
    for (const row of this.connection.query<FieldRow>(
      `SELECT * FROM ${EIDOS_FILE_FIELDS_TABLE} ORDER BY table_id, position, id`
    )) {
      const id = uuid(row.id)
      const tableId = uuid(row.table_id)
      const table = tables.get(tableId)
      if (!table) continue
      const relation = relations.get(id)
      const formula = formulas.get(id)
      const lookup = lookups.get(id)
      const settings = jsonObject(row.settings_json)
      const type: EidosFileFieldType =
        row.system_role === "row-id"
          ? "row-id"
          : row.system_role === "created-time"
            ? "created-time"
            : row.system_role === "updated-time"
              ? "last-edited-time"
              : row.type
      const virtual =
        type === "formula" ||
        type === "lookup" ||
        (type === "relation" && relation?.direction === "inverse")
      let property: Record<string, unknown> | null = settings
      if (relation) {
        property = {
          ...settings,
          targetTableId: uuid(relation.target_table_id),
          targetField: "",
          multiple: relation.cardinality === "many",
          direction: relation.direction,
          sourceFieldId: relation.inverse_of_field_id
            ? uuid(relation.inverse_of_field_id)
            : undefined,
          cardinality: relation.cardinality,
          onDelete: relation.on_delete,
        }
      } else if (formula) {
        property = {
          ...settings,
          formula: formula.source_text,
          displayType: formula.result_type,
        }
      } else if (lookup) {
        const target = fields.get(uuid(lookup.target_field_id))
        property = {
          ...settings,
          relationField: uuid(lookup.relation_field_id),
          targetField: uuid(lookup.target_field_id),
          aggregate: lookup.aggregate,
          displayType: target
            ? eidosFileLookupDisplayType(lookup.aggregate, target)
            : lookup.aggregate === "count"
              ? "number"
              : "text",
          distinct: lookup.distinct_values === 1,
        }
      }
      const field: EidosFileFieldInfo = {
        id,
        tableId,
        name: row.name,
        type,
        tableName: table.physical_name,
        tableColumnName: row.physical_name ?? id,
        physicalName: row.physical_name,
        systemRole: row.system_role,
        nullable: row.nullable === 1,
        isRecordLabel: table.label_field_id === id,
        position: row.position,
        settings,
        property,
        writable:
          settings.writable !== false &&
          settings.readOnly !== true &&
          settings.isSystem !== true &&
          !row.system_role &&
          type !== "formula" &&
          type !== "lookup" &&
          !(type === "relation" && relation?.direction === "inverse"),
        storageCodec:
          type === "relation" && relation?.direction === "forward"
            ? "relation"
            : type === "file" ||
                type === "multi-select" ||
                (type === "lookup" && lookup?.aggregate === "values")
              ? "json_array"
              : "scalar",
        valueKind: ["row-id", "created-time", "last-edited-time"].includes(type)
          ? "system"
          : virtual
            ? "derived"
            : type === "relation"
              ? "relation"
              : "source",
        isHidden: ["row-id", "created-time", "last-edited-time"].includes(type),
        isDerived: virtual,
        sourceTableColumnName:
          relation?.direction === "inverse" && relation.inverse_of_field_id
            ? uuid(relation.inverse_of_field_id)
            : null,
        dependsOn: formula
          ? []
          : lookup
            ? [uuid(lookup.relation_field_id), uuid(lookup.target_field_id)]
            : null,
      }
      fields.set(id, field)
      const ownerFields = fieldsByTable.get(tableId) ?? []
      ownerFields.push(field)
      fieldsByTable.set(tableId, ownerFields)
    }
    // Resolve nested Lookup result TypeRefs after every Field is known.
    for (let pass = 0; pass < fields.size; pass += 1) {
      let changed = false
      for (const [id, lookup] of lookups) {
        const field = fields.get(id)
        const target = fields.get(uuid(lookup.target_field_id))
        if (field?.property && target) {
          const valueType = eidosFileLookupValueType(lookup.aggregate, target)
          const displayType = eidosFileLookupDisplayType(
            lookup.aggregate,
            target
          )
          if (
            JSON.stringify(field.property.valueType) !==
              JSON.stringify(valueType) ||
            field.property.displayType !== displayType
          ) {
            field.property.valueType = valueType
            field.property.displayType = displayType
            changed = true
          }
        }
      }
      if (!changed) break
    }
    this.markFormulaDependencies(fields, fieldsByTable, formulas, lookups)
    const schema = {
      tables,
      fields,
      fieldsByTable,
      relations,
      formulas,
      lookups,
    }
    if (this.mutationDepth === 0) this.schemaCache = { dataVersion, schema }
    return schema
  }

  private markFormulaDependencies(
    fields: RuntimeSchema["fields"],
    fieldsByTable: RuntimeSchema["fieldsByTable"],
    formulas: RuntimeSchema["formulas"],
    lookups: RuntimeSchema["lookups"]
  ): void {
    const unsupported: string[] = []
    const today: string[] = []
    for (const [id] of formulas) {
      const field = fields.get(id)
      if (!field) continue
      try {
        const compiled = compileEidosFileFormula(
          field,
          fieldsByTable.get(field.tableId) ?? []
        )
        if (compiled.usesToday) today.push(id)
      } catch (error) {
        if (error instanceof UnsupportedFormulaFunctionError)
          unsupported.push(id)
      }
    }
    if (unsupported.length === 0 && today.length === 0) return

    const dependents = new Map<string, string[]>()
    const dependOn = (dependent: string, dependency: string) => {
      const next = dependents.get(dependency) ?? []
      next.push(dependent)
      dependents.set(dependency, next)
    }
    for (const tableFields of fieldsByTable.values()) {
      const byName = new Map(tableFields.map((field) => [field.name, field.id]))
      for (const field of tableFields) {
        const formula = formulas.get(field.id)
        if (!formula) continue
        try {
          for (const ref of eidosFileFormulaReferences(formula.source_text)) {
            const dependency = byName.get(ref.fieldName)
            if (dependency) dependOn(field.id, dependency)
          }
        } catch {
          // Malformed definitions remain subject to normal validation.
        }
      }
    }
    for (const [id, lookup] of lookups)
      dependOn(id, uuid(lookup.target_field_id))
    for (const id of unsupported) {
      const field = fields.get(id)
      if (!field || field.valueStatus) continue
      field.valueStatus = "unsupported-formula"
      unsupported.push(...(dependents.get(id) ?? []))
    }
    for (const id of today) {
      const field = fields.get(id)
      if (!field || field.todayDependent || field.valueStatus) continue
      field.todayDependent = true
      today.push(...(dependents.get(id) ?? []))
    }
  }

  /** @internal Whether this session must preserve opaque definitions read-only. */
  hasUnsupportedDerivedFields(): boolean {
    if (
      !this.connection.get(
        `SELECT 1 FROM ${EIDOS_FILE_FORMULA_FIELDS_TABLE} LIMIT 1`
      )
    ) {
      return false
    }
    return Array.from(this.allSchema().fields.values()).some(
      (field) => field.valueStatus === "unsupported-formula"
    )
  }

  listTables(): EidosFileTableInfo[] {
    return Array.from(this.allSchema().tables.values())
      .sort(
        (left, right) =>
          left.position - right.position ||
          uuid(left.id).localeCompare(uuid(right.id))
      )
      .map((row) => {
        const settings = jsonObject(row.settings_json)
        return {
          icon: typeof settings.icon === "string" ? settings.icon : null,
          description:
            typeof settings.description === "string"
              ? settings.description
              : null,
          contentFieldId:
            typeof settings.contentFieldId === "string"
              ? settings.contentFieldId
              : null,
          settings,
          id: uuid(row.id),
          name: row.name,
          physicalName: row.physical_name,
          rawTableName: row.physical_name,
          position: row.position,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }
      })
  }

  getTable(tableId: string): EidosFileTableInfo {
    const row = this.tableRow(tableId)
    const settings = jsonObject(row.settings_json)
    return {
      id: uuid(row.id),
      name: row.name,
      physicalName: row.physical_name,
      rawTableName: row.physical_name,
      position: row.position,
      icon: typeof settings.icon === "string" ? settings.icon : null,
      description:
        typeof settings.description === "string" ? settings.description : null,
      contentFieldId:
        typeof settings.contentFieldId === "string"
          ? settings.contentFieldId
          : null,
      settings,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  listFields(tableId: string): EidosFileFieldInfo[] {
    const schema = this.allSchema()
    this.tableRow(tableId, schema)
    return schema.fieldsByTable.get(tableId) ?? []
  }

  private fieldByKey(tableId: string, key: string): EidosFileFieldInfo {
    const fields = this.listFields(tableId)
    const field = fields.find(
      (candidate) =>
        candidate.id === key ||
        candidate.tableColumnName === key ||
        candidate.physicalName === key ||
        candidate.name === key
    )
    if (!field) {
      throw new EidosFileError(
        "field-not-found",
        `Eidos File Field not found: ${key}`
      )
    }
    return field
  }

  /** @internal Exact Runtime service transaction composition hook. */
  setRequestInstant(
    instant?: string,
    calendar?: EidosFileCalendarContext
  ): void {
    this.requestInstant = instant
    this.requestCalendar = calendar
  }

  /** @internal Exact Runtime service transaction composition hook. */
  applyCanonicalMutation<T>(
    operation: (instant: string) => T,
    expectedRevision?: number | bigint
  ): T {
    return this.mutate(
      () => operation(this.operationInstant()),
      expectedRevision
    )
  }

  private mutate<T>(
    operation: () => T,
    expectedRevision?: number | bigint,
    invalidatesRowUndo = false
  ): T {
    if (this.mutationDepth > 0) {
      const result = operation()
      if (invalidatesRowUndo) this.nestedMutationInvalidatesRowUndo = true
      return result
    }
    const previousInvalidation = this.nestedMutationInvalidatesRowUndo
    this.nestedMutationInvalidatesRowUndo = false
    let clearRowUndoAfterCommit = false
    try {
      const result = this.connection.transaction(() => {
        this.schemaCache = undefined
        const revision = this.info().revision ?? 0
        if (
          expectedRevision !== undefined &&
          BigInt(revision) !== BigInt(expectedRevision)
        ) {
          throw new EidosFileError(
            "stale-revision",
            `Expected revision ${expectedRevision}, found ${revision}`
          )
        }
        if (this.hasUnsupportedDerivedFields()) {
          throw new EidosFileError(
            "unsupported-feature",
            "This file requires a newer Eidos version and is available read-only"
          )
        }
        const totalChangesBefore =
          this.connection.get<{ total: number | bigint }>(
            "SELECT total_changes() AS total"
          )?.total ?? 0
        this.mutationInstant = this.nowInstant()
        this.mutationDepth += 1
        try {
          const operationResult = operation()
          // Finish DDL before touching external metadata: dropped vtabs cannot
          // retain rollback journals. Cleanup belongs to the final table instance.
          for (const { tableId, key } of this.virtualFieldCleanup) {
            const table = this.connection.get<{ physical_name: string }>(
              `SELECT physical_name FROM ${EIDOS_FILE_TABLES_TABLE} WHERE id = ?`,
              [tableId]
            )
            if (table)
              this.connection.run(
                `UPDATE ${quoteIdentifier(table.physical_name)} SET "__fs_meta_remove_key" = ?`,
                [key]
              )
          }
          const totalChangesAfter =
            this.connection.get<{ total: number | bigint }>(
              "SELECT total_changes() AS total"
            )?.total ?? totalChangesBefore
          if (BigInt(totalChangesAfter) === BigInt(totalChangesBefore)) {
            return operationResult
          }
          const validation = validateEidosFile(this.connection, {
            level: "semantic",
          })
          if (!validation.valid) {
            throw new EidosFileError(
              "invalid-schema",
              validation.errors.map((issue) => issue.message).join("; ")
            )
          }
          incrementEidosFileRevision(this.connection, this.operationInstant())
          clearRowUndoAfterCommit =
            invalidatesRowUndo || this.nestedMutationInvalidatesRowUndo
          return operationResult
        } finally {
          this.mutationDepth -= 1
          this.mutationInstant = null
          this.schemaCache = undefined
        }
      })
      if (clearRowUndoAfterCommit) this.clearRowMutationUndoEntries()
      return result
    } finally {
      this.virtualFieldCleanup = []
      this.nestedMutationInvalidatesRowUndo = previousInvalidation
    }
  }

  private mutateSchemaState<T>(operation: () => T): T {
    return this.mutate(operation, undefined, true)
  }

  private operationInstant(): string {
    return this.mutationInstant ?? this.nowInstant()
  }

  private prepareFields(input: CreateEidosFileTableInput): PreparedField[] {
    const systemIds = [this.allocateId(), this.allocateId(), this.allocateId()]
    const userFields: PreparedField[] = (input.fields ?? []).map((field) => {
      const id = field.id ?? this.allocateId()
      assertEidosFileUuid(id, "Field ID")
      assertEidosFileDisplayName(field.name, "Field name")
      return {
        id,
        name: field.name,
        type: canonicalFieldType(field),
        physicalName: null,
        settings: {
          ...presentationSettings(field),
          ...(field.type === "rating" ? { display: { kind: "rating" } } : {}),
        },
        input: field,
        isRecordLabel: "isRecordLabel" in field && field.isRecordLabel === true,
        systemRole: null,
        nullable:
          field.type === "formula" || field.type === "lookup"
            ? true
            : field.type === "file" ||
                field.type === "multi-select" ||
                field.type === "relation"
              ? false
              : field.type === "checkbox"
                ? field.nullable === true
                : "nullable" in field
                  ? field.nullable !== false
                  : true,
      } satisfies PreparedField
    })
    const names = new Set<string>(
      Object.values(SYSTEM_FIELD_NAMES).map((name) =>
        name.replace(/[A-Z]/g, (character) => character.toLowerCase())
      )
    )
    if (userFields.filter((field) => field.isRecordLabel).length > 1) {
      throw new EidosFileError(
        "constraint-conflict",
        "A Table can declare only one Record Label Field"
      )
    }
    for (const field of userFields) {
      const folded = field.name.replace(/[A-Z]/g, (character) =>
        character.toLowerCase()
      )
      if (names.has(folded)) {
        throw new EidosFileError(
          "constraint-conflict",
          `Field names must be unique under SQLite NOCASE: ${field.name}`
        )
      }
      names.add(folded)
    }
    const systemTypes = ["row-id", "created-time", "last-edited-time"] as const
    const system = systemTypes.map(
      (type, index) =>
        ({
          id: systemIds[index]!,
          name: SYSTEM_FIELD_NAMES[type],
          type,
          physicalName: SYSTEM_FIELD_PHYSICAL_NAMES[type],
          settings: {},
          isRecordLabel: false,
          systemRole: type === "last-edited-time" ? "updated-time" : type,
          nullable: false,
        }) satisfies PreparedField
    )
    if (!userFields.some((field) => field.isRecordLabel)) {
      const firstScalar = userFields.find(
        (field) =>
          LABEL_TYPES.has(field.type) &&
          !isVirtualField(field.type, field.input)
      )
      ;(firstScalar ?? system[0]!).isRecordLabel = true
    }
    for (const field of userFields) {
      if (isVirtualField(field.type, field.input)) continue
      field.physicalName = field.name
    }
    return [...system, ...userFields]
  }

  createTable(input: CreateEidosFileTableInput): EidosFileTableInfo {
    const physicalName = assertEidosFileTableName(input.name)
    if (
      this.listTables().some(
        (table) =>
          table.name.replace(/[A-Z]/g, (character) =>
            character.toLowerCase()
          ) ===
          input.name.replace(/[A-Z]/g, (character) => character.toLowerCase())
      )
    ) {
      throw new EidosFileError(
        "constraint-conflict",
        `Duplicate Table name: ${input.name}`
      )
    }
    const tableId = input.id ?? this.allocateId()
    assertEidosFileUuid(tableId, "Table ID")
    const fields = this.prepareFields(input)
    const position = this.listTables().length
    return this.mutateSchemaState(() => {
      const now = this.operationInstant()
      const definitions = fields.flatMap((field) => {
        const definition = fieldColumnSql(field)
        return definition ? [definition] : []
      })
      this.connection.exec(
        `CREATE TABLE ${quoteIdentifier(physicalName)} (${definitions.join(", ")}) STRICT, WITHOUT ROWID`
      )
      const labelField = fields.find((field) => field.isRecordLabel)
      if (!labelField) {
        throw new EidosFileError(
          "invalid-schema",
          "A Table requires exactly one Record Label Field"
        )
      }
      const tableSettings = canonicalizeEidosFileJson({
        ...(input.icon === undefined ? {} : { icon: input.icon }),
        ...(input.description === undefined
          ? {}
          : { description: input.description }),
      })
      this.connection.run(
        `INSERT INTO ${EIDOS_FILE_TABLES_TABLE}
          (id, name, physical_name, label_field_id, position, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tableId,
          input.name,
          physicalName,
          labelField.id,
          position,
          tableSettings,
          now,
          now,
        ]
      )
      // Insert every base Field first. Lookup and inverse definitions may
      // reference siblings whose position is later in the input list.
      fields.forEach((field, fieldPosition) => {
        const position =
          field.systemRole === "row-id"
            ? -3
            : field.systemRole === "created-time"
              ? -2
              : field.systemRole === "updated-time"
                ? -1
                : fieldPosition - 3
        this.insertFieldMetadata(tableId, field, position, now)
      })
      fields.forEach((field) => {
        this.insertFieldSubtypeMetadata(tableId, field)
      })
      this.installRowIdTrigger(tableId, physicalName)
      if (hasViewRowOrderFeature(this.connection)) {
        installViewRowOrderDeleteTrigger(this.connection, tableId, physicalName)
      }
      for (const field of fields) {
        if (field.type === "relation" && field.input) {
          this.installRelationTriggers(field.id)
        }
      }
      if (input.createDefaultView !== false) {
        const viewId = this.allocateId()
        const fieldOrder = systemFieldsLast(fields).map((field) => field.id)
        this.connection.run(
          `INSERT INTO ${EIDOS_FILE_VIEWS_TABLE}
            (id, table_id, name, type, query_json, layout_json, position, created_at, updated_at)
           VALUES (?, ?, ?, 'grid', '{}', ?, 0, ?, ?)`,
          [
            viewId,
            tableId,
            "Grid",
            canonicalizeEidosFileJson({
              cardFields: [],
              coverField: null,
              fieldOrder,
              fieldWidths: {},
              groupField: null,
              hiddenFields: fields
                .filter(
                  (field) =>
                    !field.isRecordLabel &&
                    ["row-id", "created-time", "last-edited-time"].includes(
                      field.type
                    )
                )
                .map((field) => field.id),
            }),
            now,
            now,
          ]
        )
      }
      return {
        id: tableId,
        name: input.name,
        physicalName,
        rawTableName: physicalName,
        position,
        icon: input.icon ?? null,
        description: input.description ?? null,
        contentFieldId: null,
        createdAt: now,
        updatedAt: now,
      }
    })
  }

  private insertFieldMetadata(
    tableId: string,
    field: PreparedField,
    position: number,
    now: string
  ): void {
    if (
      assertEidosFileTemporalDefault(
        field.type,
        field.settings,
        !field.systemRole
      ) === "now"
    ) {
      enableTemporalDefaultsFeature(this.connection)
    }
    this.connection.run(
      `INSERT INTO ${EIDOS_FILE_FIELDS_TABLE}
        (id, table_id, name, physical_name, type, system_role, nullable, position,
         settings_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        field.id,
        tableId,
        field.name,
        field.physicalName,
        persistedFieldType(field.type),
        field.systemRole,
        field.nullable ? 1 : 0,
        position,
        canonicalizeEidosFileJson(field.settings),
        now,
        now,
      ]
    )
  }

  private insertFieldSubtypeMetadata(
    tableId: string,
    field: PreparedField
  ): void {
    const input = field.input
    if (!input) return
    if (field.type === "formula" && input.type === "formula") {
      this.connection.run(
        `INSERT INTO ${EIDOS_FILE_FORMULA_FIELDS_TABLE}
          (field_id, source_text, result_type) VALUES (?, ?, ?)`,
        [field.id, input.property.formula, input.property.displayType]
      )
    }
    if (field.type === "relation" && input.type === "relation") {
      if (
        this.isVirtualTable(tableId) ||
        this.isVirtualTable(input.property.targetTableId)
      ) {
        throw new EidosFileError(
          "table-mutation-not-supported",
          "Relations require ordinary tables; filesystem metadata tables use file paths as row identities and do not support relation triggers"
        )
      }
      const direction = input.property.direction ?? "forward"
      const sourceFieldId = input.property.sourceFieldId ?? null
      const cardinality =
        direction === "inverse"
          ? "many"
          : (input.property.cardinality ??
            (input.property.multiple ? "many" : "one"))
      this.connection.run(
        `INSERT INTO ${EIDOS_FILE_RELATION_FIELDS_TABLE}
          (field_id, direction, inverse_of_field_id, target_table_id, cardinality, on_delete)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          field.id,
          direction,
          sourceFieldId
            ? assertEidosFileUuid(sourceFieldId, "Source Field ID")
            : null,
          assertEidosFileUuid(input.property.targetTableId, "Target Table ID"),
          cardinality,
          direction === "forward"
            ? (input.property.onDelete ?? "restrict")
            : null,
        ]
      )
    }
    if (field.type === "lookup" && input.type === "lookup") {
      const relation = this.fieldByKey(tableId, input.property.relationField)
      const schema = this.allSchema()
      const relationDefinition = schema.relations.get(relation.id!)
      if (!relationDefinition) {
        throw new EidosFileError(
          "invalid-schema",
          "Lookup requires a Relation Field"
        )
      }
      const targetTableId = uuid(relationDefinition.target_table_id)
      const target = this.fieldByKey(targetTableId, input.property.targetField)
      this.connection.run(
        `INSERT INTO ${EIDOS_FILE_LOOKUP_FIELDS_TABLE}
          (field_id, relation_field_id, target_field_id, aggregate, distinct_values)
         VALUES (?, ?, ?, ?, ?)`,
        [
          field.id,
          relation.id!,
          target.id!,
          input.property.aggregate,
          input.property.distinct === true ? 1 : 0,
        ]
      )
    }
  }

  private installRowIdTrigger(tableId: string, physicalName: string): void {
    const trigger = `eidos__row_id_immutable__${tableId.replace(/-/g, "")}`
    this.connection.exec(`
      CREATE TRIGGER ${quoteIdentifier(trigger)}
      BEFORE UPDATE OF "_id" ON ${quoteIdentifier(physicalName)}
      WHEN NEW."_id" IS NOT OLD."_id"
      BEGIN SELECT RAISE(ABORT, 'EIDOS_ROW_ID_IMMUTABLE'); END;
    `)
  }

  private installRelationTriggers(fieldId: string): void {
    const schema = this.allSchema()
    const field = schema.fields.get(fieldId)
    const relation = schema.relations.get(fieldId)
    if (
      !field ||
      !relation ||
      relation.direction !== "forward" ||
      !field.physicalName
    )
      return
    const sourceTable = schema.tables.get(field.tableId!)!
    const targetTable = schema.tables.get(uuid(relation.target_table_id))!
    const hex = fieldId.replace(/-/g, "")
    const column = quoteIdentifier(field.physicalName)
    const invalidUuid = `(typeof(item.value) <> 'text' OR length(item.value) <> 36
      OR substr(item.value, 9, 1) <> '-' OR substr(item.value, 14, 1) <> '-'
      OR substr(item.value, 19, 1) <> '-' OR substr(item.value, 24, 1) <> '-'
      OR substr(item.value, 15, 1) <> '7'
      OR substr(item.value, 20, 1) NOT IN ('8','9','a','b')
      OR replace(item.value, '-', '') GLOB '*[^0-9a-f]*')`
    for (const event of ["INSERT", "UPDATE"] as const) {
      const triggerName = `eidos__relation_validate_${event.toLowerCase()}__${hex}`
      const newValue = `NEW.${column}`
      const safeArray = `CASE WHEN json_valid(${newValue}) AND json_type(${newValue}) = 'array' THEN ${newValue} ELSE '[]' END`
      const updateOf = event === "UPDATE" ? ` OF ${column}` : ""
      this.connection.exec(`
        CREATE TRIGGER ${quoteIdentifier(triggerName)}
        BEFORE ${event}${updateOf} ON ${quoteIdentifier(sourceTable.physical_name)}
        WHEN NOT json_valid(${newValue})
          OR json_type(${newValue}) <> 'array'
          OR EXISTS (SELECT 1 FROM json_each(${safeArray}) item WHERE ${invalidUuid})
          OR (SELECT count(*) FROM json_each(${safeArray})) <>
             (SELECT count(DISTINCT value) FROM json_each(${safeArray}))
          ${relation.cardinality === "one" ? `OR json_array_length(${safeArray}) > 1` : ""}
        BEGIN SELECT RAISE(ABORT, 'EIDOS_INVALID_RELATION_VALUE'); END;
      `)
    }
    if (relation.on_delete === "preserve") return
    const targetUuid = `OLD."_id"`
    const triggerName = `eidos__relation_${relation.on_delete}__${hex}`
    if (relation.on_delete === "restrict") {
      this.connection.exec(`
        CREATE TRIGGER ${quoteIdentifier(triggerName)}
        BEFORE DELETE ON ${quoteIdentifier(targetTable.physical_name)}
        WHEN EXISTS (
          SELECT 1 FROM ${quoteIdentifier(sourceTable.physical_name)} source,
          json_each(source.${column}) item WHERE item.value = ${targetUuid}
        )
        BEGIN SELECT RAISE(ABORT, 'EIDOS_RELATION_RESTRICT'); END;
      `)
    } else {
      this.connection.exec(`
        CREATE TRIGGER ${quoteIdentifier(triggerName)}
        BEFORE DELETE ON ${quoteIdentifier(targetTable.physical_name)}
        WHEN EXISTS (
          SELECT 1 FROM ${quoteIdentifier(sourceTable.physical_name)} source,
          json_each(source.${column}) item WHERE item.value = ${targetUuid}
        )
        BEGIN
          UPDATE ${quoteIdentifier(sourceTable.physical_name)}
          SET ${column} = (
            SELECT coalesce(json_group_array(value), '[]') FROM (
              SELECT item.value AS value FROM json_each(${column}) item
              WHERE item.value <> ${targetUuid} ORDER BY CAST(item.key AS INTEGER)
            )
          ), "_updated_at" = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE EXISTS (SELECT 1 FROM json_each(${column}) item WHERE item.value = ${targetUuid});
        END;
      `)
    }
  }

  private dropRelationTriggers(fieldId: string): void {
    const hex = fieldId.replace(/-/g, "")
    for (const name of [
      `eidos__relation_validate_insert__${hex}`,
      `eidos__relation_validate_update__${hex}`,
      `eidos__relation_restrict__${hex}`,
      `eidos__relation_detach__${hex}`,
      `eidos__relation_preserve__${hex}`,
    ]) {
      this.connection.exec(`DROP TRIGGER IF EXISTS ${quoteIdentifier(name)}`)
    }
  }

  updateTable(
    tableId: string,
    changes: UpdateEidosFileTableInput
  ): EidosFileTableInfo {
    const table = this.getTable(tableId)
    const persistedSettings = jsonObject(this.tableRow(tableId).settings_json)
    return this.mutateSchemaState(() => {
      let name = table.name
      let physicalName = table.physicalName ?? table.rawTableName
      if (changes.name !== undefined && changes.name !== table.name) {
        name = assertEidosFileTableName(changes.name)
        if (
          this.listTables().some(
            (candidate) =>
              candidate.id !== tableId &&
              candidate.name.replace(/[A-Z]/g, (character) =>
                character.toLowerCase()
              ) ===
                name.replace(/[A-Z]/g, (character) => character.toLowerCase())
          )
        ) {
          throw new EidosFileError(
            "constraint-conflict",
            `Duplicate Table name: ${name}`
          )
        }
        physicalName = name
        if (physicalName !== (table.physicalName ?? table.rawTableName)) {
          const previousPhysicalName = table.physicalName ?? table.rawTableName
          if (
            previousPhysicalName !== physicalName &&
            previousPhysicalName.replace(/[A-Z]/g, (character) =>
              character.toLowerCase()
            ) ===
              physicalName.replace(/[A-Z]/g, (character) =>
                character.toLowerCase()
              )
          ) {
            const baseTemporary = `eidos__rename_table__${tableId.replace(/-/g, "")}`
            let temporary = baseTemporary
            let suffix = 0
            const occupied = new Set(
              this.connection
                .query<{ name: string }>("SELECT name FROM sqlite_schema")
                .map((object) =>
                  object.name.replace(/[A-Z]/g, (character) =>
                    character.toLowerCase()
                  )
                )
            )
            while (occupied.has(temporary.toLowerCase())) {
              suffix += 1
              temporary = `${baseTemporary}__${suffix}`
            }
            this.connection.exec(
              `ALTER TABLE ${quoteIdentifier(previousPhysicalName)} RENAME TO ${quoteIdentifier(temporary)}`
            )
            this.connection.exec(
              `ALTER TABLE ${quoteIdentifier(temporary)} RENAME TO ${quoteIdentifier(physicalName)}`
            )
          } else {
            this.connection.exec(
              `ALTER TABLE ${quoteIdentifier(previousPhysicalName)} RENAME TO ${quoteIdentifier(physicalName)}`
            )
          }
          if (hasViewRowOrderFeature(this.connection)) {
            installViewRowOrderDeleteTrigger(
              this.connection,
              tableId,
              physicalName
            )
          }
        }
      }
      const now = this.operationInstant()
      const nextSettings = { ...persistedSettings }
      if (changes.icon !== undefined) {
        if (changes.icon === null) delete nextSettings.icon
        else nextSettings.icon = changes.icon
      }
      if (changes.description !== undefined) {
        if (changes.description === null) delete nextSettings.description
        else nextSettings.description = changes.description
      }
      if (changes.contentFieldId !== undefined) {
        if (changes.contentFieldId === null) {
          delete nextSettings.contentFieldId
        } else {
          const contentField = this.fieldByKey(tableId, changes.contentFieldId)
          if (
            contentField.type !== "text" ||
            contentField.valueKind !== "source" ||
            contentField.systemRole != null ||
            !contentField.physicalName
          ) {
            throw new EidosFileError(
              "invalid-schema",
              "The Content Field must be an ordinary Text Field in the same Table"
            )
          }
          nextSettings.contentFieldId = contentField.id
        }
      }
      let recordLabelFieldId = this.tableRow(tableId).label_field_id
      if (changes.recordLabelFieldId !== undefined) {
        const labelField = this.fieldByKey(tableId, changes.recordLabelFieldId)
        if (labelField.type === "lookup" || !LABEL_TYPES.has(labelField.type)) {
          throw new EidosFileError(
            "invalid-schema",
            "The Record Label Field must be a scalar Field in the same Table"
          )
        }
        recordLabelFieldId = labelField.id
      }
      const settings = canonicalizeEidosFileJson(nextSettings)
      this.connection.run(
        `UPDATE ${EIDOS_FILE_TABLES_TABLE}
            SET name = ?, physical_name = ?, label_field_id = ?, settings_json = ?, updated_at = ?
          WHERE id = ?`,
        [name, physicalName, recordLabelFieldId, settings, now, tableId]
      )
      return this.getTable(tableId)
    })
  }

  deleteTable(tableId: string): boolean {
    const table = this.getTable(tableId)
    return this.mutateSchemaState(() => {
      this.connection.exec(
        `DROP TABLE ${quoteIdentifier(table.physicalName ?? table.rawTableName)}`
      )
      const result = this.connection.run(
        `DELETE FROM ${EIDOS_FILE_TABLES_TABLE} WHERE id = ?`,
        [tableId]
      )
      return result.changes > 0
    })
  }

  addField(
    tableId: string,
    input: CreateEidosFileFieldInput,
    placement?: EidosFileFieldPlacement
  ): EidosFileFieldInfo {
    const table = this.getTable(tableId)
    assertEidosFileDisplayName(input.name, "Field name")
    const id = input.id ?? this.allocateId()
    assertEidosFileUuid(id, "Field ID")
    const type = canonicalFieldType(input)
    const fields = this.listFields(tableId)
    if (
      fields.some(
        (field) =>
          field.name.replace(/[A-Z]/g, (character) =>
            character.toLowerCase()
          ) ===
          input.name.replace(/[A-Z]/g, (character) => character.toLowerCase())
      )
    ) {
      throw new EidosFileError(
        "constraint-conflict",
        `Duplicate Field name: ${input.name}`
      )
    }
    const physicalName = isVirtualField(type, input) ? null : input.name
    const prepared: PreparedField = {
      id,
      name: input.name,
      type,
      physicalName,
      settings: {
        ...presentationSettings(input),
        ...(this.isVirtualTable(tableId) && physicalName
          ? { vtabStorageKey: input.name }
          : {}),
        ...(input.type === "rating" ? { display: { kind: "rating" } } : {}),
      },
      input,
      isRecordLabel: "isRecordLabel" in input && input.isRecordLabel === true,
      systemRole: null,
      nullable:
        input.type === "formula" || input.type === "lookup"
          ? true
          : input.type === "file" ||
              input.type === "multi-select" ||
              input.type === "relation"
            ? false
            : input.type === "checkbox"
              ? input.nullable === true
              : "nullable" in input
                ? input.nullable !== false
                : true,
    }
    if (
      prepared.physicalName &&
      !prepared.nullable &&
      !["checkbox", "file", "multi-select", "relation"].includes(
        prepared.type
      ) &&
      this.countRows(tableId) > 0
    ) {
      throw new EidosFileError(
        "constraint-conflict",
        "A populated Table cannot add a non-null scalar Field without a default"
      )
    }
    return this.mutateSchemaState(() => {
      if (prepared.isRecordLabel && prepared.type === "lookup") {
        throw new EidosFileError(
          "invalid-schema",
          "A Lookup cannot be the Record Label Field in Eidos File 1.0"
        )
      }
      const isVirtual = this.isVirtualTable(tableId)
      if (isVirtual) {
        if (!this.tableCapabilities(tableId).alterSchema) {
          throw new EidosFileError(
            "table-mutation-not-supported",
            "Virtual table does not support altering schema"
          )
        }
      } else {
        const definition = fieldColumnSql(prepared)
        if (definition) {
          this.connection.exec(
            `ALTER TABLE ${quoteIdentifier(table.physicalName ?? table.rawTableName)} ADD COLUMN ${definition}`
          )
        }
      }
      this.insertFieldMetadata(
        tableId,
        prepared,
        fields.length,
        this.operationInstant()
      )
      this.insertFieldSubtypeMetadata(tableId, prepared)
      if (prepared.isRecordLabel) {
        this.connection.run(
          `UPDATE ${EIDOS_FILE_TABLES_TABLE}
              SET label_field_id = ?, updated_at = ? WHERE id = ?`,
          [id, this.operationInstant(), tableId]
        )
      }
      if (type === "relation") this.installRelationTriggers(id)
      if (placement) {
        const view = this.viewRow(placement.viewId)
        const layout = jsonObject(view.layout_json)
        const order = Array.isArray(layout.fieldOrder)
          ? layout.fieldOrder.filter(
              (value): value is string => typeof value === "string"
            )
          : fields.flatMap((field) => (field.id ? [field.id] : []))
        order.splice(
          Math.max(0, Math.min(placement.index, order.length)),
          0,
          id
        )
        layout.fieldOrder = order
        this.connection.run(
          `UPDATE ${EIDOS_FILE_VIEWS_TABLE} SET layout_json = ?, updated_at = ? WHERE id = ?`,
          [canonicalizeEidosFileJson(layout), this.operationInstant(), view.id]
        )
      }
      if (isVirtual) {
        this.syncVirtualTableSchema(tableId)
      }
      return this.fieldByKey(tableId, id)
    })
  }

  importField(
    tableId: string,
    input: ImportEidosFileFieldInput
  ): EidosFileFieldInfo {
    if (
      input.type === "formula" ||
      input.type === "lookup" ||
      input.type === "relation"
    ) {
      throw new EidosFileError(
        "invalid-schema",
        "Import derived and Relation Fields through canonical subtype definitions"
      )
    }
    return this.addField(tableId, {
      name: input.name,
      columnName: input.columnName,
      type: input.type as EidosFileSourceFieldType,
      property: input.property ?? undefined,
      storageCodec: input.storageCodec,
    })
  }

  updateField(
    tableId: string,
    fieldKey: string,
    changes: UpdateEidosFileFieldInput
  ): EidosFileFieldInfo {
    const table = this.getTable(tableId)
    const field = this.fieldByKey(tableId, fieldKey)
    const fieldId = field.id
    if (
      changes.type !== undefined &&
      canonicalFieldType({
        type: changes.type,
      } as CreateEidosFileFieldInput) !== field.type
    ) {
      throw new EidosFileError(
        "invalid-schema",
        "Field type conversion requires an explicit canonical conversion operation"
      )
    }
    return this.mutateSchemaState(() => {
      let name = field.name
      let physicalName: string | null = field.physicalName ?? null
      if (changes.name !== undefined && changes.name !== field.name) {
        if (this.isVirtualTable(tableId)) {
          throw new EidosFileError(
            "table-mutation-not-supported",
            "File metadata fields cannot be renamed; their names identify filesystem attributes"
          )
        }
        name = assertEidosFileDisplayName(changes.name, "Field name")
        const fields = this.listFields(tableId)
        if (
          fields.some(
            (candidate) =>
              candidate.id !== field.id &&
              candidate.name.replace(/[A-Z]/g, (character) =>
                character.toLowerCase()
              ) ===
                name.replace(/[A-Z]/g, (character) => character.toLowerCase())
          )
        ) {
          throw new EidosFileError(
            "constraint-conflict",
            `Duplicate Field name: ${name}`
          )
        }
        if (field.physicalName) {
          physicalName = name
          if (physicalName !== field.physicalName) {
            const isVirtual = this.isVirtualTable(tableId)
            if (isVirtual) {
              if (!this.tableCapabilities(tableId).alterSchema) {
                throw new EidosFileError(
                  "table-mutation-not-supported",
                  "Virtual table does not support altering schema"
                )
              }
            } else {
              this.connection.exec(
                `ALTER TABLE ${quoteIdentifier(table.physicalName ?? table.rawTableName)} RENAME COLUMN ${quoteIdentifier(field.physicalName)} TO ${quoteIdentifier(physicalName)}`
              )
            }
          }
        }
        const formulaRows = this.connection.query<{
          field_id: string
          source_text: string
        }>(
          `SELECT formula.field_id, formula.source_text
             FROM ${EIDOS_FILE_FORMULA_FIELDS_TABLE} formula
             JOIN ${EIDOS_FILE_FIELDS_TABLE} owner ON owner.id = formula.field_id
            WHERE owner.table_id = ?`,
          [tableId]
        )
        for (const formula of formulaRows) {
          const expression = rewriteEidosFileFormulaFieldReferences(
            formula.source_text,
            field.name,
            name
          )
          if (expression !== formula.source_text) {
            this.connection.run(
              `UPDATE ${EIDOS_FILE_FORMULA_FIELDS_TABLE} SET source_text = ? WHERE field_id = ?`,
              [expression, formula.field_id]
            )
          }
        }
      }

      let settings = field.settings ? { ...field.settings } : {}
      if (this.isVirtualTable(tableId) && field.physicalName) {
        settings.vtabStorageKey ??= field.physicalName
      }
      if (changes.property !== undefined) {
        settings = {
          ...settings,
          ...presentationSettingsObject(changes.property),
        }
      }
      if (changes.optionValueChanges && changes.optionValueChanges.length > 0) {
        if (field.type !== "select" && field.type !== "multi-select") {
          throw new EidosFileError(
            "invalid-schema",
            "Only Select Fields have option values"
          )
        }
        const replacements = new Map(
          changes.optionValueChanges.map((change) => [change.from, change.to])
        )
        const options = assertedRawSelectOptions(settings)
        const existingNames = new Set(
          options.map((option) => option.name as string)
        )
        settings.options = options.flatMap((option) => {
          const replacement = replacements.get(option.name as string)
          if (replacement === undefined) return [option]
          if (existingNames.has(replacement)) return []
          return [{ ...option, name: replacement }]
        })
        if (
          field.type === "select" &&
          typeof settings.defaultOption === "string"
        ) {
          settings.defaultOption =
            replacements.get(settings.defaultOption) ?? settings.defaultOption
        }
      }
      if (field.type === "select" || field.type === "multi-select") {
        settings.options = assertedRawSelectOptions(settings)
        if (field.type === "select") {
          const defaultOption = assertEidosFileSelectDefaultOption(settings)
          if (defaultOption === null) delete settings.defaultOption
          else settings.defaultOption = defaultOption
        } else {
          assertEidosFileMultiSelectHasNoDefaultOption(settings)
        }
      }
      if (changes.optionValueChanges && changes.optionValueChanges.length > 0) {
        const replacements = new Map(
          changes.optionValueChanges.map((change) => [change.from, change.to])
        )
        for (const [from, to] of replacements) {
          if (field.type === "select") {
            this.connection.run(
              `UPDATE ${quoteIdentifier(table.physicalName ?? table.rawTableName)}
                  SET ${quoteIdentifier(field.physicalName!)} = ?, "_updated_at" = ?
                WHERE ${quoteIdentifier(field.physicalName!)} = ?`,
              [to, this.operationInstant(), from]
            )
          } else {
            this.connection.run(
              `UPDATE ${quoteIdentifier(table.physicalName ?? table.rawTableName)}
                  SET ${quoteIdentifier(field.physicalName!)} = (
                    SELECT json_group_array(value) FROM (
                      SELECT value FROM (
                        SELECT CASE WHEN value = ? THEN ? ELSE value END AS value,
                               CAST(key AS INTEGER) AS position
                          FROM json_each(${quoteIdentifier(field.physicalName!)})
                      ) GROUP BY value ORDER BY min(position)
                    )
                  ), "_updated_at" = ?
                WHERE EXISTS (
                  SELECT 1 FROM json_each(${quoteIdentifier(field.physicalName!)}) WHERE value = ?
                )`,
              [from, to, this.operationInstant(), from]
            )
          }
        }
        for (const view of this.connection.query<ViewRow>(
          `SELECT * FROM ${EIDOS_FILE_VIEWS_TABLE}`
        )) {
          const query = transformOptionValue(
            parseEidosFileJson(view.query_json),
            fieldId,
            replacements
          )
          const layout = transformOptionValue(
            parseEidosFileJson(view.layout_json),
            fieldId,
            replacements
          )
          this.connection.run(
            `UPDATE ${EIDOS_FILE_VIEWS_TABLE} SET query_json = ?, layout_json = ?, updated_at = ? WHERE id = ?`,
            [
              canonicalizeEidosFileJson(query),
              canonicalizeEidosFileJson(layout),
              this.operationInstant(),
              view.id,
            ]
          )
        }
      }

      if (field.type === "formula" && changes.property) {
        const expression = changes.property.formula
        const resultType = changes.property.displayType
        if (typeof expression !== "string" || typeof resultType !== "string") {
          throw new EidosFileError(
            "invalid-schema",
            "Formula requires expression and result type"
          )
        }
        const draft: EidosFileFieldInfo = {
          ...field,
          name,
          physicalName,
          property: {
            ...changes.property,
            formula: expression,
            displayType: resultType,
          },
        }
        compileEidosFileFormula(
          draft,
          this.listFields(tableId).map((candidate) =>
            candidate.id === fieldId ? draft : candidate
          )
        )
        this.connection.run(
          `UPDATE ${EIDOS_FILE_FORMULA_FIELDS_TABLE}
              SET source_text = ?, result_type = ? WHERE field_id = ?`,
          [expression, resultType, fieldId]
        )
      }

      if (field.type === "lookup" && changes.property) {
        const relationKey = changes.property.relationField
        const targetKey = changes.property.targetField
        const aggregate = changes.property.aggregate
        if (
          typeof relationKey !== "string" ||
          typeof targetKey !== "string" ||
          ![
            "first",
            "values",
            "count",
            "sum",
            "average",
            "min",
            "max",
          ].includes(String(aggregate))
        ) {
          throw new EidosFileError(
            "invalid-schema",
            "Lookup requires Relation and target Field IDs"
          )
        }
        const relationField = this.fieldByKey(tableId, relationKey)
        const relation = this.allSchema().relations.get(relationField.id!)
        if (!relation)
          throw new EidosFileError(
            "invalid-schema",
            "Lookup requires a Relation Field"
          )
        const targetField = this.fieldByKey(
          uuid(relation.target_table_id),
          targetKey
        )
        this.connection.run(
          `UPDATE ${EIDOS_FILE_LOOKUP_FIELDS_TABLE}
              SET relation_field_id = ?, target_field_id = ?, aggregate = ?, distinct_values = ?
            WHERE field_id = ?`,
          [
            relationField.id!,
            targetField.id!,
            String(aggregate),
            changes.property.distinct === true ? 1 : 0,
            fieldId,
          ]
        )
      }

      if (field.type === "relation" && changes.property) {
        const current = this.allSchema().relations.get(fieldId)
        if (!current)
          throw new EidosFileError(
            "invalid-schema",
            "Relation subtype is missing"
          )
        const direction = changes.property.direction ?? current.direction
        if (direction !== current.direction) {
          throw new EidosFileError(
            "invalid-schema",
            "Changing Relation direction in place is not supported; create the inverse Field explicitly"
          )
        }
        const targetTableId =
          changes.property.targetTableId ?? uuid(current.target_table_id)
        const sourceFieldId =
          changes.property.sourceFieldId ??
          (current.inverse_of_field_id
            ? uuid(current.inverse_of_field_id)
            : null)
        const cardinality =
          direction === "inverse"
            ? "many"
            : (changes.property.cardinality ?? current.cardinality)
        const onDelete =
          direction === "forward"
            ? (changes.property.onDelete ?? current.on_delete ?? "restrict")
            : null
        if (
          (direction !== "forward" && direction !== "inverse") ||
          typeof targetTableId !== "string" ||
          (cardinality !== "one" && cardinality !== "many") ||
          (onDelete !== null &&
            !["restrict", "detach", "preserve"].includes(String(onDelete)))
        ) {
          throw new EidosFileError(
            "invalid-schema",
            "Invalid Relation definition"
          )
        }
        this.dropRelationTriggers(fieldId)
        this.connection.run(
          `UPDATE ${EIDOS_FILE_RELATION_FIELDS_TABLE}
              SET direction = ?, inverse_of_field_id = ?, target_table_id = ?, cardinality = ?, on_delete = ?
            WHERE field_id = ?`,
          [
            direction,
            sourceFieldId
              ? assertEidosFileUuid(String(sourceFieldId), "Source Field ID")
              : null,
            assertEidosFileUuid(String(targetTableId), "Target Table ID"),
            cardinality,
            onDelete === null ? null : String(onDelete),
            fieldId,
          ]
        )
        this.installRelationTriggers(fieldId)
      }

      const now = this.operationInstant()
      this.connection.run(
        `UPDATE ${EIDOS_FILE_FIELDS_TABLE}
            SET name = ?, physical_name = ?, settings_json = ?, updated_at = ?
          WHERE id = ?`,
        [name, physicalName, canonicalizeEidosFileJson(settings), now, fieldId]
      )
      if (
        assertEidosFileTemporalDefault(
          field.type,
          settings,
          !field.systemRole &&
            !!field.physicalName &&
            settings.readOnly !== true &&
            settings.writable !== false &&
            settings.isSystem !== true
        ) === "now"
      ) {
        enableTemporalDefaultsFeature(this.connection)
      }
      if (changes.isRecordLabel === true) {
        if (field.type === "lookup") {
          throw new EidosFileError(
            "invalid-schema",
            "A Lookup cannot be the Record Label Field in Eidos File 1.0"
          )
        }
        this.connection.run(
          `UPDATE ${EIDOS_FILE_TABLES_TABLE}
              SET label_field_id = ?, updated_at = ? WHERE id = ?`,
          [fieldId, now, tableId]
        )
      }
      if (this.isVirtualTable(tableId) && physicalName !== field.physicalName) {
        this.syncVirtualTableSchema(tableId)
      }
      return this.fieldByKey(tableId, fieldId)
    })
  }

  setFieldNullable(fieldId: string, nullable: boolean): EidosFileFieldInfo {
    const field = Array.from(this.allSchema().fields.values()).find(
      (candidate) => candidate.id === fieldId
    )
    if (!field) {
      throw new EidosFileError(
        "field-not-found",
        "Eidos File Field not found: " + fieldId
      )
    }
    if (
      field.systemRole ||
      !field.physicalName ||
      ["file", "multi-select", "relation", "formula", "lookup"].includes(
        field.type
      )
    ) {
      throw new EidosFileError(
        "protected-field",
        "Only stored scalar and JSON Fields have configurable nullability"
      )
    }
    if ((field.nullable ?? true) === nullable) return field
    return this.mutateSchemaState(() => {
      const table = this.getTable(field.tableId)
      if (!nullable) {
        const nulls =
          this.connection.get<{ count: number | bigint }>(
            "SELECT count(*) AS count FROM " +
              quoteIdentifier(table.physicalName ?? table.rawTableName) +
              " WHERE " +
              quoteIdentifier(field.physicalName!) +
              " IS NULL"
          )?.count ?? 0
        if (BigInt(nulls) > 0n) {
          throw new EidosFileError(
            "constraint-conflict",
            "Existing SQL NULL values block non-nullability"
          )
        }
      }
      this.connection.run(
        "UPDATE " + EIDOS_FILE_FIELDS_TABLE + " SET nullable=? WHERE id=?",
        [nullable ? 1 : 0, fieldId]
      )
      this.rebuildUserTable(field.tableId)
      return this.fieldByKey(field.tableId, fieldId)
    })
  }

  /** @internal Applies a preflighted Runtime 1.0 stored-type conversion. */
  convertStoredFieldMetadataOnly(
    fieldId: string,
    targetType: "text" | "select" | "url",
    nullable: boolean
  ): EidosFileFieldInfo {
    const field = Array.from(this.allSchema().fields.values()).find(
      (candidate) => candidate.id === fieldId
    )
    if (
      !field ||
      !field.physicalName ||
      !["text", "select", "url"].includes(field.type) ||
      (field.nullable ?? false) !== nullable
    ) {
      throw new EidosFileError(
        "invalid-schema",
        "Metadata-only conversion requires an unchanged Text, Select, or URL storage shape"
      )
    }
    return this.mutateSchemaState(() => {
      this.connection.run(
        `UPDATE ${EIDOS_FILE_FIELDS_TABLE} SET type = ? WHERE id = ?`,
        [targetType, fieldId]
      )
      this.connection.run(
        `UPDATE ${EIDOS_FILE_TABLES_TABLE} SET updated_at = ? WHERE id = ?`,
        [this.operationInstant(), field.tableId]
      )
      this.schemaCache = undefined
      return this.fieldByKey(field.tableId, fieldId)
    })
  }

  /** @internal Applies a preflighted Runtime 1.0 stored-type conversion. */
  convertStoredField(
    fieldId: string,
    targetType: EidosFileFieldType,
    nullable: boolean,
    rows: readonly {
      id: string
      value: EidosFileSqlPrimitive
      changed: boolean
    }[],
    relation?: {
      targetTableId: string
      cardinality: "one" | "many"
      onDelete: "restrict" | "detach" | "preserve"
    }
  ): EidosFileFieldInfo {
    const field = Array.from(this.allSchema().fields.values()).find(
      (candidate) => candidate.id === fieldId
    )
    if (
      !field ||
      field.systemRole ||
      !field.physicalName ||
      ["formula", "lookup"].includes(field.type) ||
      [
        "formula",
        "lookup",
        "row-id",
        "created-time",
        "last-edited-time",
      ].includes(targetType)
    ) {
      throw new EidosFileError(
        "protected-field",
        "Stored-type conversion requires a writable stored Field"
      )
    }
    if (targetType === "relation" && !relation) {
      throw new EidosFileError(
        "invalid-schema",
        "Relation conversion requires a forward Relation definition"
      )
    }
    const expectedRows = this.countRows(field.tableId)
    if (
      rows.length !== expectedRows ||
      new Set(rows.map((row) => row.id)).size !== rows.length
    ) {
      throw new EidosFileError(
        "stale-revision",
        "Conversion rows no longer match the Table"
      )
    }
    return this.mutateSchemaState(() => {
      const relationFieldIdsBefore = Array.from(
        this.allSchema().relations.keys()
      )
      for (const relationFieldId of relationFieldIdsBefore) {
        this.dropRelationTriggers(relationFieldId)
      }
      this.connection.run(
        `DELETE FROM ${EIDOS_FILE_RELATION_FIELDS_TABLE} WHERE field_id = ?`,
        [fieldId]
      )
      if (
        targetType !== "date" &&
        targetType !== "datetime" &&
        field.settings?.defaultValue !== undefined
      ) {
        const settings = { ...field.settings }
        delete settings.defaultValue
        this.connection.run(
          `UPDATE ${EIDOS_FILE_FIELDS_TABLE} SET settings_json = ? WHERE id = ?`,
          [canonicalizeEidosFileJson(settings), fieldId]
        )
      }
      this.connection.run(
        `UPDATE ${EIDOS_FILE_FIELDS_TABLE}
            SET type = ?, nullable = ? WHERE id = ?`,
        [
          targetType,
          targetType === "file" ||
          targetType === "multi-select" ||
          targetType === "relation"
            ? 0
            : nullable
              ? 1
              : 0,
          fieldId,
        ]
      )
      if (targetType === "relation" && relation) {
        this.connection.run(
          `INSERT INTO ${EIDOS_FILE_RELATION_FIELDS_TABLE}
            (field_id, direction, target_table_id, cardinality, inverse_of_field_id, on_delete)
           VALUES (?, 'forward', ?, ?, NULL, ?)`,
          [
            fieldId,
            assertEidosFileUuid(relation.targetTableId, "Target Table ID"),
            relation.cardinality,
            relation.onDelete,
          ]
        )
      }
      this.schemaCache = undefined
      this.rebuildUserTable(
        field.tableId,
        {
          fieldId,
          rows: new Map(rows.map((row) => [row.id, row])),
        },
        relationFieldIdsBefore
      )
      this.connection.run(
        `UPDATE ${EIDOS_FILE_TABLES_TABLE} SET updated_at = ? WHERE id = ?`,
        [this.operationInstant(), field.tableId]
      )
      return this.fieldByKey(field.tableId, fieldId)
    })
  }

  private rebuildUserTable(
    tableId: string,
    transformed?: {
      fieldId: string
      rows: Map<
        string,
        { id: string; value: EidosFileSqlPrimitive; changed: boolean }
      >
    },
    relationFieldIdsBefore?: string[]
  ): void {
    this.schemaCache = undefined
    const table = this.getTable(tableId)
    const physicalName = table.physicalName ?? table.rawTableName
    const fields = this.listFields(tableId)
    const stored = fields.filter((field) => field.physicalName)
    const definitions = stored.map(
      (field) =>
        fieldColumnSql({
          id: field.id!,
          name: field.name,
          type: field.type,
          physicalName: field.physicalName!,
          settings: field.settings ?? {},
          isRecordLabel: field.isRecordLabel === true,
          systemRole: field.systemRole ?? null,
          nullable: field.nullable ?? false,
        })!
    )
    const temporary = this.transientTableName(
      "eidos__rebuild_table__" + tableId.replace(/-/g, "")
    )
    const staging = this.transientTableName(
      "eidos__rebuild_old_table__" + tableId.replace(/-/g, "")
    )
    const relationFieldIds = Array.from(
      new Set([
        ...(relationFieldIdsBefore ?? []),
        ...Array.from(this.allSchema().relations.keys()),
      ])
    )
    for (const relationFieldId of relationFieldIds) {
      this.dropRelationTriggers(relationFieldId)
    }
    const organization = this.connection.get<{ sql: string }>(
      "SELECT sql FROM sqlite_schema WHERE type='table' AND name=?",
      [physicalName]
    )?.sql
    const withoutRowid = /\bWITHOUT\s+ROWID\b/i.test(organization ?? "")
    this.connection.exec(
      "CREATE TABLE " +
        quoteIdentifier(temporary) +
        " (" +
        definitions.join(", ") +
        `) STRICT${withoutRowid ? ", WITHOUT ROWID" : ""}`
    )
    const columns = stored.map((field) => quoteIdentifier(field.physicalName!))
    if (transformed) {
      const placeholders = columns.map(() => "?").join(", ")
      const sql = `INSERT INTO ${quoteIdentifier(temporary)} (${columns.join(", ")}) VALUES (${placeholders})`
      scanStableRowPages<Record<string, EidosFileSqlPrimitive>>(
        this.connection,
        {
          columnsSql: "*",
          tableSql: quoteIdentifier(physicalName),
          rowIdSql: `"_id"`,
          rowIdKey: "_id",
        },
        (sourceRows) => {
          const parameterSets = sourceRows.map((row) => {
            const rowId = String(row._id)
            const conversion = transformed.rows.get(rowId)
            if (!conversion) {
              throw new EidosFileError(
                "stale-revision",
                "Conversion row set changed before apply"
              )
            }
            return stored.map((storedField) => {
              if (storedField.id === transformed.fieldId)
                return conversion.value
              if (
                storedField.systemRole === "updated-time" &&
                conversion.changed
              ) {
                return this.operationInstant()
              }
              return row[storedField.physicalName!]
            })
          })
          if (this.connection.runMany)
            this.connection.runMany(sql, parameterSets)
          else
            for (const parameters of parameterSets)
              this.connection.run(sql, parameters)
        }
      )
    } else {
      this.connection.exec(
        "INSERT INTO " +
          quoteIdentifier(temporary) +
          " (" +
          columns.join(", ") +
          ") SELECT " +
          columns.join(", ") +
          " FROM " +
          quoteIdentifier(physicalName)
      )
    }
    this.connection.exec(
      `DROP TRIGGER IF EXISTS ${quoteIdentifier(
        `eidos__row_id_immutable__${tableId.replace(/-/g, "")}`
      )}`
    )
    this.connection.exec(
      `ALTER TABLE ${quoteIdentifier(physicalName)} RENAME TO ${quoteIdentifier(staging)}`
    )
    this.connection.exec(
      "ALTER TABLE " +
        quoteIdentifier(temporary) +
        " RENAME TO " +
        quoteIdentifier(physicalName)
    )
    this.connection.exec("DROP TABLE " + quoteIdentifier(staging))
    this.installRowIdTrigger(tableId, physicalName)
    if (hasViewRowOrderFeature(this.connection)) {
      installViewRowOrderDeleteTrigger(this.connection, tableId, physicalName)
    }
    for (const relationFieldId of relationFieldIds) {
      this.installRelationTriggers(relationFieldId)
    }
    this.schemaCache = undefined
  }

  private transientTableName(base: string): string {
    const names = new Set(
      this.connection
        .query<{ name: string }>("SELECT name FROM sqlite_schema")
        .map((row) => row.name)
    )
    if (!names.has(base)) return base
    for (let suffix = 1; suffix < Number.MAX_SAFE_INTEGER; suffix += 1) {
      const candidate = `${base}__${suffix}`
      if (!names.has(candidate)) return candidate
    }
    throw new EidosFileError(
      "resource-limit",
      "No collision-free rebuild Table name is available"
    )
  }

  private removeFieldFromViewLayouts(tableId: string, fieldId: string): void {
    const views = this.connection.query<{
      id: string
      layout_json: string
    }>(
      `SELECT id, layout_json FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE table_id = ?`,
      [tableId]
    )
    for (const view of views) {
      const layout = jsonObject(view.layout_json)
      for (const key of ["cardFields", "fieldOrder", "hiddenFields"] as const) {
        if (Array.isArray(layout[key])) {
          layout[key] = layout[key].filter((value) => value !== fieldId)
        }
      }
      for (const key of ["coverField", "groupField", "dateField"] as const) {
        if (layout[key] === fieldId) layout[key] = null
      }
      if (
        layout.fieldWidths &&
        typeof layout.fieldWidths === "object" &&
        !Array.isArray(layout.fieldWidths)
      ) {
        const fieldWidths = {
          ...(layout.fieldWidths as Record<string, unknown>),
        }
        delete fieldWidths[fieldId]
        layout.fieldWidths = fieldWidths
      }
      const next = canonicalizeEidosFileJson(layout)
      if (next === view.layout_json) continue
      this.connection.run(
        `UPDATE ${EIDOS_FILE_VIEWS_TABLE}
            SET layout_json = ?, updated_at = ? WHERE id = ?`,
        [next, this.operationInstant(), view.id]
      )
    }
  }

  deleteField(
    tableId: string,
    fieldKey: string,
    replacementRecordLabelFieldId?: string
  ): boolean {
    const table = this.getTable(tableId)
    const field = this.fieldByKey(tableId, fieldKey)
    if (!field.id) return false
    if (field.valueKind === "system" || field.settings?.isSystem === true) {
      throw new EidosFileError(
        "protected-field",
        "System Fields cannot be deleted"
      )
    }
    if (field.isRecordLabel && !replacementRecordLabelFieldId) {
      throw new EidosFileError(
        "constraint-conflict",
        "Deleting the Record Label Field requires a replacement Field ID"
      )
    }
    const replacement = replacementRecordLabelFieldId
      ? this.fieldByKey(tableId, replacementRecordLabelFieldId)
      : undefined
    if (replacement?.id === field.id) {
      throw new EidosFileError(
        "constraint-conflict",
        "The replacement Record Label Field must be a different Field"
      )
    }
    return this.mutateSchemaState(() => {
      if (table.contentFieldId === field.id) {
        const settings = jsonObject(this.tableRow(tableId).settings_json)
        delete settings.contentFieldId
        this.connection.run(
          `UPDATE ${EIDOS_FILE_TABLES_TABLE}
              SET settings_json = ?, updated_at = ? WHERE id = ?`,
          [
            canonicalizeEidosFileJson(settings),
            this.operationInstant(),
            tableId,
          ]
        )
      }
      if (field.isRecordLabel && replacement?.id) {
        this.connection.run(
          `UPDATE ${EIDOS_FILE_TABLES_TABLE}
              SET label_field_id = ?, updated_at = ? WHERE id = ?`,
          [replacement.id, this.operationInstant(), tableId]
        )
      }
      const dependentLookup = this.connection.get<{ field_id: string }>(
        `SELECT field_id FROM ${EIDOS_FILE_LOOKUP_FIELDS_TABLE}
          WHERE relation_field_id = ? OR target_field_id = ? LIMIT 1`,
        [field.id!, field.id!]
      )
      const dependentInverse = this.connection.get<{ field_id: string }>(
        `SELECT field_id FROM ${EIDOS_FILE_RELATION_FIELDS_TABLE}
          WHERE inverse_of_field_id = ? LIMIT 1`,
        [field.id!]
      )
      if (dependentLookup || dependentInverse) {
        throw new EidosFileError(
          "constraint-conflict",
          `Field ${field.name} has structural dependents`
        )
      }
      for (const formula of this.listFields(tableId).filter(
        (candidate) => candidate.type === "formula"
      )) {
        const compiled = compileEidosFileFormula(
          formula,
          this.listFields(tableId)
        )
        if (compiled.dependencyFieldIds.includes(field.id!)) {
          throw new EidosFileError(
            "formula-in-use",
            `Formula ${formula.name} depends on ${field.name}`
          )
        }
      }
      this.removeFieldFromViewLayouts(tableId, field.id!)
      if (field.type === "relation") this.dropRelationTriggers(field.id!)
      const isVirtual = this.isVirtualTable(tableId)
      if (isVirtual) {
        if (!this.tableCapabilities(tableId).alterSchema) {
          throw new EidosFileError(
            "table-mutation-not-supported",
            "Virtual table does not support altering schema"
          )
        }
      } else {
        if (field.physicalName) {
          this.connection.exec(
            `ALTER TABLE ${quoteIdentifier(table.physicalName ?? table.rawTableName)} DROP COLUMN ${quoteIdentifier(field.physicalName)}`
          )
        }
      }
      const result = this.connection.run(
        `DELETE FROM ${EIDOS_FILE_FIELDS_TABLE} WHERE id = ?`,
        [field.id!]
      )
      if (isVirtual) {
        this.syncVirtualTableSchema(tableId)
        if (field.physicalName) {
          this.virtualFieldCleanup.push({
            tableId,
            key: String(field.settings?.vtabStorageKey ?? field.physicalName),
          })
        }
      }
      return result.changes > 0
    })
  }

  private viewRow(viewId: string): ViewRow {
    const row = this.connection.get<ViewRow>(
      `SELECT * FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE id = ?`,
      [assertEidosFileUuid(viewId, "View ID")]
    )
    if (!row)
      throw new EidosFileError(
        "view-not-found",
        `Eidos File View not found: ${viewId}`
      )
    return row
  }

  /** @internal Look up one View for a Runtime request. */
  findView(viewId: string): EidosFileViewInfo | undefined {
    const row = this.connection.get<ViewRow>(
      `SELECT * FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE id = ?`,
      [viewId]
    )
    return row && this.mapView(row)
  }

  private mapView(
    row: ViewRow,
    fields = this.listFields(uuid(row.table_id))
  ): EidosFileViewInfo {
    const tableId = uuid(row.table_id)
    const query = jsonObject(row.query_json)
    if (hasEidosFileCalendarQuery(query))
      requireCalendarQueryFeature(this.connection)
    if (hasEidosFileCalendarWindowQuery(query))
      requireCalendarWindowFeature(this.connection)
    const layout = jsonObject(row.layout_json)
    const storedStatus = storedViewQueryStatus(query, fields)
    const storedSorts = sortsFromStorage(query.sort)
    const filter =
      storedStatus === "supported"
        ? filterFromStorage(query.filter, fields)
        : null
    const queryFields = this.requiredQueryFieldKeys(fields, {
      filter,
      sorts: storedSorts,
    })
    const unsupportedFormula = fields.some(
      (field) =>
        field.valueStatus === "unsupported-formula" &&
        (queryFields.has(field.id) ||
          queryFields.has(field.tableColumnName) ||
          layout.groupField === field.id ||
          layout.dateField === field.id)
    )
    const queryStatus = unsupportedFormula ? "unsupported" : storedStatus
    const fieldIds = new Set(
      fields.flatMap((field) => (field.id ? [field.id] : []))
    )
    const fieldOrder = Array.isArray(layout.fieldOrder)
      ? layout.fieldOrder.flatMap((value) =>
          typeof value === "string" && fieldIds.has(value) ? [value] : []
        )
      : []
    const properties = { ...layout }
    return {
      id: uuid(row.id),
      name: row.name,
      type: row.type,
      tableId,
      queryStatus,
      ...(unsupportedFormula
        ? { queryUnavailableReason: "unsupported-formula" as const }
        : {}),
      query: row.query_json,
      properties,
      filter: queryStatus === "supported" ? filter : null,
      sorts:
        queryStatus === "supported"
          ? storedSorts.filter((sort) => fieldIds.has(sort.field))
          : [],
      orderMap: Object.fromEntries(
        fieldOrder.map((fieldId, index) => [fieldId, index])
      ),
      hiddenFields: Array.isArray(layout.hiddenFields)
        ? layout.hiddenFields.flatMap((value) =>
            typeof value === "string" && fieldIds.has(value) ? [value] : []
          )
        : [],
      position: row.position,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  listViews(tableId: string): EidosFileViewInfo[] {
    const fields = this.listFields(tableId)
    return this.connection
      .query<ViewRow>(
        `SELECT * FROM ${EIDOS_FILE_VIEWS_TABLE}
          WHERE table_id = ? ORDER BY position, id`,
        [tableId]
      )
      .map((row) => this.mapView(row, fields))
  }

  createView(
    tableId: string,
    input: CreateEidosFileViewInput
  ): EidosFileViewInfo {
    const fields = this.listFields(tableId)
    const name = assertEidosFileDisplayName(input.name, "View name")
    const foldedName = name.replace(/[A-Z]/g, (character) =>
      character.toLowerCase()
    )
    if (
      this.listViews(tableId).some(
        (view) =>
          view.name.replace(/[A-Z]/g, (character) =>
            character.toLowerCase()
          ) === foldedName
      )
    ) {
      throw new EidosFileError(
        "constraint-conflict",
        `Duplicate View name: ${name}`
      )
    }
    const id = input.id ?? this.allocateId()
    const now = this.operationInstant()
    const fieldByKey = new Map<string, string>()
    for (const field of fields) {
      if (!field.id) continue
      fieldByKey.set(field.id, field.id)
      fieldByKey.set(field.tableColumnName, field.id)
    }
    const sorts = normalizeEidosFileSorts(input.sorts).flatMap((sort) => {
      const field = fieldByKey.get(sort.field)
      return field ? [{ ...sort, field }] : []
    })
    const properties = input.properties ?? {}
    const mapFieldList = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.flatMap((key) => {
            const fieldId =
              typeof key === "string" ? fieldByKey.get(key) : undefined
            return fieldId ? [fieldId] : []
          })
        : []
    const hiddenFields = (
      input.hiddenFields ?? mapFieldList(properties.hiddenFields)
    ).flatMap((key) => {
      const id = fieldByKey.get(key)
      return id ? [id] : []
    })
    const orderSource = input.orderMap
      ? Object.entries(input.orderMap)
          .sort((left, right) => left[1] - right[1])
          .map(([key]) => key)
      : Array.isArray(properties.fieldOrder)
        ? properties.fieldOrder.flatMap((key) =>
            typeof key === "string" ? [key] : []
          )
        : systemFieldsLast(fields).flatMap((field) =>
            field.id ? [field.id] : []
          )
    const fieldOrder = orderSource.flatMap((key) => {
      const id = fieldByKey.get(key)
      return id ? [id] : []
    })
    const fieldWidths =
      properties.fieldWidths &&
      typeof properties.fieldWidths === "object" &&
      !Array.isArray(properties.fieldWidths)
        ? Object.fromEntries(
            Object.entries(properties.fieldWidths).flatMap(([key, value]) => {
              const fieldId = fieldByKey.get(key)
              return fieldId &&
                typeof value === "number" &&
                Number.isFinite(value)
                ? [[fieldId, value]]
                : []
            })
          )
        : {}
    const mappedLayoutField = (value: unknown): string | null =>
      typeof value === "string" ? (fieldByKey.get(value) ?? null) : null
    return this.mutate(() => {
      if (hasEidosFileCalendarWindowQuery(input.filter))
        enableCalendarWindowFeature(this.connection)
      if (
        hasEidosFileCalendarQuery({
          filter: filterToStorage(input.filter, fields),
        })
      )
        enableCalendarQueryFeature(this.connection)
      this.connection.run(
        `INSERT INTO ${EIDOS_FILE_VIEWS_TABLE}
          (id, table_id, name, type, query_json, layout_json, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          assertEidosFileUuid(id, "View ID"),
          assertEidosFileUuid(tableId, "Table ID"),
          name,
          input.type,
          canonicalizeEidosFileJson({
            ...(filterToStorage(input.filter, fields)
              ? { filter: filterToStorage(input.filter, fields) }
              : {}),
            ...(sorts.length > 0 ? { sort: sortsToStorage(sorts) } : {}),
          }),
          canonicalizeEidosFileJson({
            ...properties,
            cardFields: mapFieldList(properties.cardFields),
            coverField: mappedLayoutField(properties.coverField),
            dateField: mappedLayoutField(properties.dateField),
            fieldOrder,
            fieldWidths,
            groupField: mappedLayoutField(properties.groupField),
            hiddenFields,
          }),
          stablePosition(input.position, this.listViews(tableId).length),
          now,
          now,
        ]
      )
      const view = this.mapView(this.viewRow(id))
      this.optimizeViewQueries()
      return view
    })
  }

  updateView(
    viewId: string,
    changes: UpdateEidosFileViewInput
  ): EidosFileViewInfo {
    const currentRow = this.viewRow(viewId)
    const fields = this.listFields(uuid(currentRow.table_id))
    const current = this.mapView(currentRow, fields)
    if (changes.upgradeDateQuery || changes.restoreDateQuery) {
      if (
        Object.keys(changes).some(
          (key) => key !== "upgradeDateQuery" && key !== "restoreDateQuery"
        ) ||
        (changes.upgradeDateQuery && changes.restoreDateQuery)
      )
        throw new EidosFileError(
          "invalid-value",
          "Date query upgrade/restore must be a separate View change"
        )
      const source = parseEidosFileJson(currentRow.query_json)
      const layout = parseEidosFileJson(currentRow.layout_json) as Record<
        string,
        unknown
      >
      const retained = layout[EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT]
      if (retained !== undefined) {
        if (
          !retained ||
          typeof retained !== "object" ||
          Array.isArray(retained) ||
          Object.keys(retained).some(
            (key) => !["version", "originalQuery", "changes"].includes(key)
          )
        )
          throw new EidosFileError(
            "invalid-value",
            "Existing date query recovery receipt is invalid"
          )
        if (
          new TextEncoder().encode(canonicalizeEidosFileJson(retained))
            .byteLength > EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT_MAX_BYTES
        )
          throw new EidosFileError(
            "query-limit",
            "Date query recovery receipt exceeds 65536 bytes"
          )
      }
      let target: unknown
      let receipt = retained
      if (changes.restoreDateQuery) {
        if (
          !retained ||
          typeof retained !== "object" ||
          Array.isArray(retained) ||
          !("originalQuery" in retained) ||
          !("version" in retained) ||
          retained.version !== 2
        )
          throw new EidosFileError(
            "invalid-value",
            "No date query recovery receipt is available"
          )
        target = retained.originalQuery
        const preview = upgradeEidosFileDateQuery(target)
        if (!preview.changes.length)
          throw new EidosFileError(
            "invalid-value",
            "Recovery receipt has no retired date query"
          )
        eidosFileDateQueryUpgradeReceipt(target, preview)
      } else {
        const preview = upgradeEidosFileDateQuery(source)
        if (!preview.changes.length) return current
        target = preview.query
        if (retained !== undefined) {
          if (
            !retained ||
            typeof retained !== "object" ||
            Array.isArray(retained) ||
            !("version" in retained) ||
            retained.version !== 2 ||
            !("originalQuery" in retained)
          )
            throw new EidosFileError(
              "invalid-value",
              "Existing date query recovery receipt is invalid"
            )
          const original = upgradeEidosFileDateQuery(retained.originalQuery)
          if (!original.changes.length)
            throw new EidosFileError(
              "invalid-value",
              "Recovery receipt has no retired date query"
            )
          eidosFileDateQueryUpgradeReceipt(retained.originalQuery, original)
        }
        receipt ??= eidosFileDateQueryUpgradeReceipt(source, preview)
      }
      const queryJson = canonicalizeEidosFileJson(target)
      if (
        queryJson === currentRow.query_json &&
        hasCalendarQueryFeature(this.connection)
      )
        return current
      return this.mutate(() => {
        enableCalendarQueryFeature(this.connection)
        if (hasEidosFileCalendarWindowQuery(target))
          enableCalendarWindowFeature(this.connection)
        this.connection.run(
          `UPDATE ${EIDOS_FILE_VIEWS_TABLE} SET query_json = ?, layout_json = ?, updated_at = ? WHERE id = ?`,
          [
            queryJson,
            canonicalizeEidosFileJson({
              ...layout,
              [EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT]: receipt,
            }),
            this.operationInstant(),
            viewId,
          ]
        )
        return this.mapView(this.viewRow(viewId))
      })
    }
    if (
      current.queryStatus === "unsupported" &&
      (changes.filter !== undefined || changes.sorts !== undefined)
    )
      throw new EidosFileError(
        "unsupported-feature",
        "Unsupported View query must be upgraded explicitly before editing"
      )
    const name = assertEidosFileDisplayName(
      changes.name ?? current.name,
      "View name"
    )
    const foldedName = name.replace(/[A-Z]/g, (character) =>
      character.toLowerCase()
    )
    if (
      this.connection
        .query<{ id: string; name: string }>(
          `SELECT id, name FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE table_id = ?`,
          [current.tableId]
        )
        .some(
          (view) =>
            view.id !== viewId &&
            view.name.replace(/[A-Z]/g, (character) =>
              character.toLowerCase()
            ) === foldedName
        )
    ) {
      throw new EidosFileError(
        "constraint-conflict",
        `Duplicate View name: ${name}`
      )
    }
    const next: CreateEidosFileViewInput = {
      name,
      type: changes.type ?? current.type,
      position: changes.position ?? current.position,
      properties:
        changes.properties === undefined
          ? current.properties
          : {
              ...changes.properties,
              ...(current.properties?.[
                EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT
              ] !== undefined
                ? {
                    [EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT]:
                      current.properties[EIDOS_FILE_DATE_QUERY_UPGRADE_RECEIPT],
                  }
                : {}),
            },
      filter: changes.filter === undefined ? current.filter : changes.filter,
      sorts: changes.sorts === undefined ? current.sorts : changes.sorts,
      orderMap:
        changes.orderMap === undefined ? current.orderMap : changes.orderMap,
      hiddenFields:
        changes.hiddenFields === undefined
          ? current.hiddenFields
          : changes.hiddenFields,
    }
    const queryChanged =
      changes.filter !== undefined || changes.sorts !== undefined
    const layoutChanged =
      changes.properties !== undefined ||
      changes.orderMap !== undefined ||
      changes.hiddenFields !== undefined
    return this.mutate(() => {
      if (queryChanged && hasEidosFileCalendarWindowQuery(next.filter))
        enableCalendarWindowFeature(this.connection)
      if (
        queryChanged &&
        hasEidosFileCalendarQuery({
          filter: filterToStorage(next.filter, fields),
        })
      )
        enableCalendarQueryFeature(this.connection)
      const fieldByKey = new Map(
        fields.flatMap((field) =>
          field.id
            ? [
                [field.tableColumnName, field.id],
                [field.id, field.id],
              ]
            : []
        )
      )
      const sorts = normalizeEidosFileSorts(next.sorts).flatMap((sort) => {
        const id = fieldByKey.get(sort.field)
        return id ? [{ ...sort, field: id }] : []
      })
      const hiddenFields = (next.hiddenFields ?? []).flatMap((key) => {
        const id = fieldByKey.get(key)
        return id ? [id] : []
      })
      const fieldOrder = next.orderMap
        ? Object.entries(next.orderMap)
            .sort((left, right) => left[1] - right[1])
            .flatMap(([key]) => {
              const id = fieldByKey.get(key)
              return id ? [id] : []
            })
        : systemFieldsLast(fields).flatMap((field) =>
            field.id ? [field.id] : []
          )
      const layout = {
        ...(next.properties ?? {}),
        fieldOrder,
        hiddenFields,
      }
      this.connection.run(
        `UPDATE ${EIDOS_FILE_VIEWS_TABLE}
            SET name = ?, type = ?, query_json = ?, layout_json = ?, position = ?, updated_at = ?
          WHERE id = ?`,
        [
          next.name,
          next.type,
          queryChanged
            ? canonicalizeEidosFileJson({
                ...(filterToStorage(next.filter, fields)
                  ? { filter: filterToStorage(next.filter, fields) }
                  : {}),
                ...(sorts.length ? { sort: sortsToStorage(sorts) } : {}),
              })
            : currentRow.query_json,
          layoutChanged
            ? canonicalizeEidosFileJson(layout)
            : currentRow.layout_json,
          stablePosition(next.position, current.position ?? 0),
          this.operationInstant(),
          viewId,
        ]
      )
      const view = this.mapView(this.viewRow(viewId), fields)
      this.optimizeViewQueries()
      return view
    })
  }

  duplicateView(viewId: string, name?: string): EidosFileViewInfo {
    const view = this.mapView(this.viewRow(viewId))
    if (view.queryStatus === "unsupported") {
      throw new EidosFileError(
        "unsupported-feature",
        "This View uses a saved query from a newer Eidos version"
      )
    }
    return this.createView(view.tableId, {
      name: name ?? `${view.name} copy`,
      type: view.type,
      properties: view.properties,
      filter: view.filter,
      sorts: view.sorts,
      orderMap: view.orderMap,
      hiddenFields: view.hiddenFields,
    })
  }

  deleteView(viewId: string): boolean {
    const view = this.mapView(this.viewRow(viewId))
    if (this.listViews(view.tableId).length <= 1) {
      throw new EidosFileError(
        "protected-view",
        "A Table must retain at least one View"
      )
    }
    return this.mutate(
      () =>
        this.connection.run(
          `DELETE FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE id = ?`,
          [viewId]
        ).changes > 0
    )
  }

  reorderViews(tableId: string, viewIds: string[]): EidosFileViewInfo[] {
    const current = this.listViews(tableId).map((view) => view.id)
    if (
      current.length !== viewIds.length ||
      current.some((id) => !viewIds.includes(id))
    ) {
      throw new EidosFileError(
        "invalid-value",
        "View reorder must contain every View exactly once"
      )
    }
    this.mutate(() => {
      viewIds.forEach((id, position) => {
        this.connection.run(
          `UPDATE ${EIDOS_FILE_VIEWS_TABLE} SET position = ?, updated_at = ? WHERE id = ?`,
          [position, this.operationInstant(), id]
        )
      })
    })
    return this.listViews(tableId)
  }

  private fieldExpression(
    field: EidosFileFieldInfo,
    rowAlias: string,
    schema: RuntimeSchema,
    scope: FormulaSqlScope,
    stack: string[] = []
  ): string {
    if (!field.id) throw new EidosFileError("invalid-schema", "Field has no ID")
    if (field.valueStatus === "unsupported-formula") return "NULL"
    if (stack.includes(field.id)) {
      throw new EidosFileError(
        "dependency-cycle",
        `Dependency cycle: ${[...stack, field.id].join(" → ")}`
      )
    }
    if (field.type === "row-id") return `${rowAlias}."_id"`
    if (field.physicalName)
      return `${rowAlias}.${quoteIdentifier(field.physicalName)}`
    const nextStack = [...stack, field.id]
    const formula = schema.formulas.get(field.id)
    if (formula) {
      const ownerFields = schema.fieldsByTable.get(field.tableId!) ?? []
      const compiled = compileEidosFileFormulaSource(
        formula.source_text,
        ownerFields,
        (dependency) =>
          this.fieldExpression(dependency, rowAlias, schema, scope, nextStack),
        formula.result_type
      )
      if (compiled.usesToday) scope.usesToday = true
      return canonicalTemporalProjection(
        compiled.expression,
        formula.result_type
      )
    }
    const relation = schema.relations.get(field.id)
    if (relation?.direction === "inverse" && relation.inverse_of_field_id) {
      const sourceField = schema.fields.get(uuid(relation.inverse_of_field_id))
      if (!sourceField?.physicalName)
        throw new EidosFileError(
          "invalid-schema",
          "Inverse Relation source is invalid"
        )
      const sourceTable = schema.tables.get(sourceField.tableId!)!
      return `coalesce((
        SELECT json_group_array(source_id) FROM (
          SELECT source."_id" AS source_id
          FROM ${quoteIdentifier(sourceTable.physical_name)} source,
               json_each(source.${quoteIdentifier(sourceField.physicalName)}) item
          WHERE item.value = ${rowAlias}."_id"
          ORDER BY source."_id"
        )
      ), '[]')`
    }
    const lookup = schema.lookups.get(field.id)
    if (lookup)
      return this.lookupExpression(lookup, rowAlias, schema, scope, nextStack)
    throw new EidosFileError(
      "invalid-schema",
      `No logical projection for Field ${field.name}`
    )
  }

  private lookupExpression(
    lookup: LookupRow,
    rowAlias: string,
    schema: RuntimeSchema,
    scope: FormulaSqlScope,
    stack: string[]
  ): string {
    const relationField = schema.fields.get(uuid(lookup.relation_field_id))
    const targetField = schema.fields.get(uuid(lookup.target_field_id))
    if (!relationField || !targetField) {
      throw new EidosFileError(
        "invalid-schema",
        "Lookup references a missing Field"
      )
    }
    const relation = schema.relations.get(relationField.id!)
    if (!relation)
      throw new EidosFileError("invalid-schema", "Lookup relation is invalid")
    const targetTableId = uuid(relation.target_table_id)
    const targetTable = schema.tables.get(targetTableId)
    if (!targetTable || targetField.tableId !== targetTableId) {
      throw new EidosFileError(
        "invalid-schema",
        "Lookup target does not belong to the Relation target Table"
      )
    }
    const targetAlias = `lookup_${stack.length}`
    const relationExpression = this.fieldExpression(
      relationField,
      rowAlias,
      schema,
      scope,
      stack
    )
    const targetExpression = this.fieldExpression(
      targetField,
      targetAlias,
      schema,
      scope,
      stack
    )
    const targetIsList =
      targetField.type === "relation" ||
      targetField.type === "multi-select" ||
      targetField.type === "file" ||
      (targetField.type === "lookup" &&
        targetField.property?.aggregate === "values")
    const targetResultType = eidosFileLookupElementType(targetField)
    const base = `
      SELECT CAST(item.key AS INTEGER) AS relation_order,
             ${targetExpression} AS value,
             ${targetExpression} AS typed_value
      FROM json_each(${relationExpression}) item
      JOIN ${quoteIdentifier(targetTable.physical_name)} ${targetAlias}
        ON item.value = ${targetAlias}."_id"
    `
    const flattened = targetIsList
      ? `SELECT relation_order, CAST(flat.key AS INTEGER) AS nested_order,
                flat.value AS value
           FROM (${base}) valueset,
                json_each(CASE WHEN json_valid(valueset.typed_value) THEN valueset.typed_value ELSE '[]' END) flat`
      : `SELECT relation_order, 0 AS nested_order, typed_value AS value FROM (${base})`
    const encoded =
      targetResultType === "integer"
        ? "CASE WHEN value IS NULL THEN NULL ELSE CAST(value AS TEXT) END"
        : targetResultType === "file-entry"
          ? "CASE WHEN value IS NULL THEN NULL ELSE json(value) END"
          : "value"
    const payload = `(SELECT coalesce(
      json_group_array(
        json_object('v', ${encoded})
        ORDER BY relation_order, nested_order
      ),
      '[]'
    ) FROM (${flattened}))`
    return `eidos_lookup_aggregate(
      ${payload},
      '${lookup.aggregate}',
      ${lookup.distinct_values === 1 ? 1 : 0},
      '${targetResultType}'
    )`
  }

  private relationDisplayExpression(
    field: EidosFileFieldInfo,
    rowAlias: string,
    schema: RuntimeSchema,
    scope: FormulaSqlScope
  ): string {
    const relation = schema.relations.get(field.id!)
    if (!relation) return "'[]'"
    const targetTableId = uuid(relation.target_table_id)
    const targetTable = schema.tables.get(targetTableId)!
    const label = (schema.fieldsByTable.get(targetTableId) ?? []).find(
      (candidate) => candidate.isRecordLabel
    )
    if (!label) return "'[]'"
    const ids = this.fieldExpression(field, rowAlias, schema, scope)
    const labelExpression = this.fieldExpression(
      label,
      "relation_target",
      schema,
      scope
    )
    return `coalesce((
      SELECT json_group_array(json_object('id', id, 'title', label)) FROM (
        SELECT item.value AS id, ${labelExpression} AS label
        FROM json_each(${ids}) item
        JOIN ${quoteIdentifier(targetTable.physical_name)} relation_target
          ON item.value = relation_target."_id"
        ORDER BY CAST(item.key AS INTEGER)
      )
    ), '[]')`
  }

  private rowIdSearchTargetTableId(
    field: EidosFileFieldInfo,
    schema: RuntimeSchema,
    visiting = new Set<string>()
  ): string | null {
    if (!field.id || visiting.has(field.id)) return null
    const nextVisiting = new Set(visiting)
    nextVisiting.add(field.id)
    if (field.type === "row-id") return field.tableId ?? null
    const relation = schema.relations.get(field.id)
    if (relation) return uuid(relation.target_table_id)
    const lookup = schema.lookups.get(field.id)
    if (!lookup) return null
    const target = schema.fields.get(uuid(lookup.target_field_id))
    return target
      ? this.rowIdSearchTargetTableId(target, schema, nextVisiting)
      : null
  }

  private recordLabelSearchExpression(
    field: EidosFileFieldInfo,
    rowAlias: string,
    schema: RuntimeSchema,
    scope: FormulaSqlScope
  ): string {
    const expression = this.fieldExpression(field, rowAlias, schema, scope)
    const type = eidosFileFieldValueType(field)
    if (typeof type !== "string") return "NULL"
    if (type === "checkbox") {
      return `CASE ${expression} WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE NULL END`
    }
    if (type === "number") return `eidos_canonical_number(${expression})`
    return `CAST(${expression} AS TEXT)`
  }

  private rowIdSearchFragmentsExpression(
    field: EidosFileFieldInfo,
    rowAlias: string,
    schema: RuntimeSchema,
    scope: FormulaSqlScope
  ): string | null {
    const targetTableId = this.rowIdSearchTargetTableId(field, schema)
    if (!targetTableId) return null
    const targetTable = schema.tables.get(targetTableId)
    const label = (schema.fieldsByTable.get(targetTableId) ?? []).find(
      (candidate) => candidate.isRecordLabel
    )
    if (!targetTable || !label) return null
    const ids = this.fieldExpression(field, rowAlias, schema, scope)
    const labelSearch = this.recordLabelSearchExpression(
      label,
      "search_target",
      schema,
      scope
    )
    return `coalesce((
      SELECT json_group_array(fragment) FROM (
        SELECT CASE
                 WHEN search_target."_id" IS NULL THEN CAST(item.value AS TEXT)
                 ELSE ${labelSearch}
               END AS fragment
        FROM json_each(${ids}) item
        LEFT JOIN ${quoteIdentifier(targetTable.physical_name)} search_target
          ON item.value = search_target."_id"
        ORDER BY CAST(item.key AS INTEGER)
      )
    ), '[]')`
  }

  private querySearchFragmentFieldIds(
    fields: EidosFileFieldInfo[],
    query: EidosFileRowQuery
  ): Set<string> {
    return new Set(
      eidosFileRowQuerySearchFields(fields, query).flatMap((field) => {
        const type = eidosFileFieldValueType(field)
        return field.id &&
          (type === "relation" ||
            (field.type === "lookup" &&
              typeof type === "object" &&
              type.element === "row-id"))
          ? [field.id]
          : []
      })
    )
  }

  private requiredQueryFieldKeys(
    fields: EidosFileFieldInfo[],
    query: EidosFileRowQuery
  ): Set<string> {
    const required = new Set<string>()
    const collectFilter = (
      group: EidosFileFilterGroup | null | undefined
    ): void => {
      if (!group) return
      for (const child of group.children) {
        if (child.type === "group") collectFilter(child)
        else required.add(child.field)
      }
    }
    collectFilter(query.filter)
    for (const sort of query.sorts ?? []) required.add(sort.field)
    for (const field of eidosFileRowQuerySearchFields(fields, query)) {
      if (field.id) required.add(field.id)
    }
    return required
  }

  private logicalSource(
    tableId: string,
    requestedKeys?: Iterable<string>,
    includeRecordLabel = true,
    includeRelationDisplays = true,
    searchFragmentFieldIds: ReadonlySet<string> = new Set(),
    manualOrderViewId?: string
  ): {
    sql: string
    fields: EidosFileFieldInfo[]
    schema: RuntimeSchema
    externalInstants: boolean
    manualOrderKeyAlias?: string
  } & FormulaSqlScope {
    const schema = this.allSchema()
    const scope: FormulaSqlScope = {}
    const table = schema.tables.get(tableId)
    if (!table)
      throw new EidosFileError("table-not-found", `Table not found: ${tableId}`)
    const fields = schema.fieldsByTable.get(tableId) ?? []
    const byKey = new Map<string, EidosFileFieldInfo>()
    for (const field of fields) {
      byKey.set(field.id!, field)
      byKey.set(field.tableColumnName, field)
      byKey.set(field.name, field)
    }
    const projected = requestedKeys
      ? new Set(
          [...requestedKeys].flatMap((key) => {
            const field = byKey.get(key)
            return field?.id ? [field.id] : []
          })
        )
      : new Set(fields.flatMap((field) => (field.id ? [field.id] : [])))
    const rowId = fields.find((field) => field.type === "row-id")
    const label = fields.find((field) => field.isRecordLabel)
    if (rowId?.id) projected.add(rowId.id)
    if (includeRecordLabel && label?.id) projected.add(label.id)
    const foldAscii = (name: string) =>
      name.replace(/[A-Z]/g, (c) => c.toLowerCase())
    const projectedAliasesFolded = new Set<string>(["__base_rowid"])
    const projections = fields
      .filter((field) => projected.has(field.id!))
      .flatMap((field) => {
        const expression = this.fieldExpression(field, "base", schema, scope)
        projectedAliasesFolded.add(foldAscii(field.tableColumnName))
        const result = [
          `${expression} AS ${quoteIdentifier(field.tableColumnName)}`,
        ]
        if (includeRelationDisplays && field.type === "relation") {
          const displayAlias = `${field.tableColumnName}__display`
          projectedAliasesFolded.add(foldAscii(displayAlias))
          result.push(
            `${this.relationDisplayExpression(field, "base", schema, scope)} AS ${quoteIdentifier(displayAlias)}`
          )
        }
        if (searchFragmentFieldIds.has(field.id!)) {
          const fragments = this.rowIdSearchFragmentsExpression(
            field,
            "base",
            schema,
            scope
          )
          if (fragments) {
            const searchAlias = `${field.tableColumnName}__search`
            projectedAliasesFolded.add(foldAscii(searchAlias))
            result.push(`${fragments} AS ${quoteIdentifier(searchAlias)}`)
          }
        }
        return result
      })
    let manualOrderKeyAlias: string | undefined
    if (manualOrderViewId) {
      let candidate = "__eidos_manual_order_key"
      let suffix = 1
      while (projectedAliasesFolded.has(foldAscii(candidate))) {
        candidate = `__eidos_manual_order_key_${suffix}`
        suffix += 1
      }
      manualOrderKeyAlias = candidate
    }
    const manualOrderSql = manualOrderViewId
      ? `, COALESCE(__eidos_order.order_key, ${baselineViewRowOrderKeySql("base")}) AS ${quoteIdentifier(manualOrderKeyAlias!)}`
      : ""
    const manualOrderJoin = manualOrderViewId
      ? ` LEFT JOIN ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} __eidos_order ON __eidos_order.view_id = '${assertEidosFileUuid(manualOrderViewId, "View ID")}' AND __eidos_order.row_id = base."_id"`
      : ""
    return {
      sql: `${scope.usesToday ? `WITH ${formulaCalendarBinding} ` : ""}SELECT base."_id" AS "__base_rowid"${manualOrderSql}, ${projections.join(", ")}
              FROM ${quoteIdentifier(table.physical_name)} base${manualOrderJoin}`,
      fields,
      schema,
      externalInstants: this.isVirtualTable(tableId),
      ...(manualOrderKeyAlias ? { manualOrderKeyAlias } : {}),
      ...scope,
    }
  }

  private resolveManualOrderView(
    tableId: string,
    query: EidosFileRowQuery
  ): {
    viewId: string
    direction: "asc" | "desc"
    hasExplicitRows: boolean
  } | null {
    if (!query.manualOrderViewId) return null
    const viewId = assertEidosFileUuid(query.manualOrderViewId, "View ID")
    const view = this.connection.get<{ id: string; table_id: string }>(
      `SELECT id, table_id FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE id = ?`,
      [viewId]
    )
    if (!view) {
      throw new EidosFileError("view-not-found", `View not found: ${viewId}`)
    }
    if (view.table_id !== tableId) {
      throw new EidosFileError(
        "invalid-query",
        `View ${viewId} does not belong to Table ${tableId}`
      )
    }
    if ((query.sorts?.length ?? 0) > 0) return null
    const direction = query.manualOrderDirection ?? "asc"
    if (
      !hasViewRowOrderFeature(this.connection) ||
      !hasViewRowOrdersTable(this.connection)
    ) {
      return { viewId, direction, hasExplicitRows: false }
    }
    const present = this.connection.get<{ ok: number }>(
      `SELECT 1 AS ok FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} WHERE view_id = ? LIMIT 1`,
      [viewId]
    )
    return { viewId, direction, hasExplicitRows: Boolean(present) }
  }

  private effectiveViewRowOrderKey(viewId: string, rowId: string): string {
    if (hasViewRowOrdersTable(this.connection)) {
      const row = this.connection.get<{ order_key: string }>(
        `SELECT order_key FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} WHERE view_id = ? AND row_id = ?`,
        [viewId, rowId]
      )
      if (row) return row.order_key
    }
    return baselineViewRowOrderKey(rowId)
  }

  /**
   * Dual-stream index merge scanning ordered `(rowId, orderKey)` pairs for a view
   * without full-table sorting. Supports forward (`asc`) and backward (`desc`)
   * keyset boundaries and optional `excludeRowIds`.
   */
  private scanManualOrderDualStream(
    tableId: string,
    viewId: string,
    options: {
      direction: "asc" | "desc"
      limit: number
      cursor?: { orderKey: string; rowId: string }
      excludeRowIds?: ReadonlySet<string>
    }
  ): Array<{ rowId: string; orderKey: string }> {
    if (options.limit <= 0) return []
    const table = this.getTable(tableId)
    const physicalTable = quoteIdentifier(
      table.physicalName ?? table.rawTableName
    )
    const dir = options.direction
    const sqlDir = dir === "desc" ? "DESC" : "ASC"
    const cmp = dir === "desc" ? "<" : ">"
    const exclude = options.excludeRowIds
    const fetchLimit = options.limit + (exclude ? exclude.size : 0)

    // Stream 1: explicitly positioned rows via covering index (view_id, order_key, row_id)
    let explicitRows: Array<{ row_id: string; order_key: string }> = []
    if (hasViewRowOrdersTable(this.connection)) {
      if (options.cursor) {
        explicitRows = this.connection.query<{
          row_id: string
          order_key: string
        }>(
          `SELECT o.row_id, o.order_key
             FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} o
             INNER JOIN ${physicalTable} base ON base."_id" = o.row_id
            WHERE o.view_id = ?
              AND (o.order_key ${cmp} ? OR (o.order_key = ? AND o.row_id ${cmp} ?))
            ORDER BY o.order_key ${sqlDir}, o.row_id ${sqlDir}
            LIMIT ?`,
          [
            viewId,
            options.cursor.orderKey,
            options.cursor.orderKey,
            options.cursor.rowId,
            fetchLimit,
          ]
        )
      } else {
        explicitRows = this.connection.query<{
          row_id: string
          order_key: string
        }>(
          `SELECT o.row_id, o.order_key
             FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} o
             INNER JOIN ${physicalTable} base ON base."_id" = o.row_id
            WHERE o.view_id = ?
            ORDER BY o.order_key ${sqlDir}, o.row_id ${sqlDir}
            LIMIT ?`,
          [viewId, fetchLimit]
        )
      }
    }

    // Stream 2: unmoved baseline rows via base primary key _id
    let baselineRows: Array<{ row_id: string }> = []
    const notMovedClause = hasViewRowOrdersTable(this.connection)
      ? `NOT EXISTS (SELECT 1 FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} o WHERE o.view_id = ? AND o.row_id = base."_id")`
      : "1=1"
    const notMovedParams: EidosFileSqlPrimitive[] = hasViewRowOrdersTable(
      this.connection
    )
      ? [viewId]
      : []

    if (!options.cursor) {
      baselineRows = this.connection.query<{ row_id: string }>(
        `SELECT base."_id" AS row_id
           FROM ${physicalTable} base
          WHERE ${notMovedClause}
          ORDER BY base."_id" ${sqlDir}
          LIMIT ?`,
        [...notMovedParams, fetchLimit]
      )
    } else {
      let bound = baselineRowIdSeekBound(
        options.cursor.orderKey,
        dir === "asc" ? "forward" : "backward"
      )
      // Handle exact tie when cursorKey equals a baselineKey(X) and X compares past cursorRowId.
      if (
        bound.kind === "bound" &&
        options.cursor.orderKey.length === 34 &&
        options.cursor.orderKey[0] === "V" &&
        options.cursor.orderKey[33] === "M" &&
        baselineViewRowOrderKey(bound.rowId) === options.cursor.orderKey
      ) {
        if (
          dir === "asc" &&
          bound.op === ">" &&
          bound.rowId > options.cursor.rowId
        ) {
          bound = { kind: "bound", op: ">=", rowId: bound.rowId }
        } else if (
          dir === "desc" &&
          bound.op === "<" &&
          bound.rowId < options.cursor.rowId
        ) {
          bound = { kind: "bound", op: "<=", rowId: bound.rowId }
        }
      }
      if (bound.kind === "all") {
        baselineRows = this.connection.query<{ row_id: string }>(
          `SELECT base."_id" AS row_id
             FROM ${physicalTable} base
            WHERE ${notMovedClause}
            ORDER BY base."_id" ${sqlDir}
            LIMIT ?`,
          [...notMovedParams, fetchLimit]
        )
      } else if (bound.kind === "bound") {
        baselineRows = this.connection.query<{ row_id: string }>(
          `SELECT base."_id" AS row_id
             FROM ${physicalTable} base
            WHERE base."_id" ${bound.op} ? AND ${notMovedClause}
            ORDER BY base."_id" ${sqlDir}
            LIMIT ?`,
          [bound.rowId, ...notMovedParams, fetchLimit]
        )
      }
    }

    const s1 = explicitRows
      .filter((row) => !exclude?.has(row.row_id))
      .map((row) => ({ rowId: row.row_id, orderKey: row.order_key }))
    const s2 = baselineRows
      .filter((row) => !exclude?.has(row.row_id))
      .map((row) => ({
        rowId: row.row_id,
        orderKey: baselineViewRowOrderKey(row.row_id),
      }))

    const merged: Array<{ rowId: string; orderKey: string }> = []
    let i = 0
    let j = 0
    while (merged.length < options.limit && (i < s1.length || j < s2.length)) {
      if (i >= s1.length) {
        merged.push(s2[j++]!)
        continue
      }
      if (j >= s2.length) {
        merged.push(s1[i++]!)
        continue
      }
      const left = s1[i]!
      const right = s2[j]!
      const keyCmp = compareBinaryStrings(left.orderKey, right.orderKey)
      const ord =
        keyCmp !== 0 ? keyCmp : compareBinaryStrings(left.rowId, right.rowId)
      const takeLeft = dir === "asc" ? ord <= 0 : ord >= 0
      if (takeLeft) {
        merged.push(left)
        i += 1
      } else {
        merged.push(right)
        j += 1
      }
    }
    return merged
  }

  private formulaCalendarParams(
    scope: FormulaSqlScope,
    calendar = this.requestCalendar,
    referenceInstant?: string
  ): string[] {
    if (!scope.usesToday) return []
    assertEidosFileCalendarContext(calendar)
    const local = projectEidosFileCalendarInstant(
      referenceInstant ?? this.nowInstant(),
      calendar.timeZone,
      calendar.timeZoneData
    )
    if (!local)
      throw new EidosFileError(
        "unsupported-feature",
        "Calendar reference is outside profile years 1970–2499"
      )
    return [
      `${local.year}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}`,
    ]
  }

  private compileRowQuery(
    source: {
      fields: EidosFileFieldInfo[]
      externalInstants: boolean
      manualOrderKeyAlias?: string
    } & FormulaSqlScope,
    query: EidosFileRowQuery,
    context: { referenceInstant?: string; manualOrderActive?: boolean },
    includeFormulaBinding = true
  ) {
    const queryFields = this.requiredQueryFieldKeys(source.fields, query)
    const unavailable = source.fields.find(
      (field) =>
        field.valueStatus === "unsupported-formula" &&
        (queryFields.has(field.id) || queryFields.has(field.tableColumnName))
    )
    if (unavailable)
      throw new EidosFileError(
        "unsupported-feature",
        `Field ${unavailable.name} requires a newer Eidos version`
      )
    const compiled = compileEidosFileRowQuery(source.fields, query, {
      referenceInstant: context.referenceInstant,
      externalInstants: source.externalInstants,
      manualOrderKeyAlias: context.manualOrderActive
        ? source.manualOrderKeyAlias
        : undefined,
    })
    return includeFormulaBinding && source.usesToday
      ? {
          ...compiled,
          params: [
            ...this.formulaCalendarParams(
              source,
              query.calendar,
              context.referenceInstant
            ),
            ...compiled.params,
          ],
        }
      : compiled
  }

  private compatibilityQuery(
    tableId: string,
    query: EidosFileRowQuery
  ): EidosFileRowQuery {
    assertEidosFileRowQuery(query)
    const fields = this.listFields(tableId)
    const byKey = new Map<string, string>()
    for (const field of fields) {
      byKey.set(field.tableColumnName, field.tableColumnName)
      byKey.set(field.name, field.tableColumnName)
      if (field.id) byKey.set(field.id, field.tableColumnName)
    }
    const normalized = normalizeEidosFileRowQuery(query)
    const convertFilter = (
      group: EidosFileFilterGroup | null | undefined
    ): EidosFileFilterGroup | null => {
      if (!group) return null
      const children: EidosFileFilterGroup["children"] = []
      for (const child of group.children) {
        if (child.type === "group") {
          const nested = convertFilter(child)
          if (nested) children.push(nested)
        } else {
          const field = byKey.get(child.field)
          if (field) children.push({ ...child, field })
        }
      }
      return { ...group, children }
    }
    return {
      ...normalized,
      filter: convertFilter(normalized.filter),
      sorts: normalized.sorts?.flatMap((sort) => {
        const field = byKey.get(sort.field)
        return field ? [{ ...sort, field }] : []
      }),
    }
  }

  listRows(
    tableId: string,
    options?: { offset?: number; limit?: number; query?: EidosFileRowQuery }
  ): EidosFileRow[]
  listRows(
    tableId: string,
    limit?: number,
    offset?: number,
    query?: EidosFileRowQuery
  ): EidosFileRow[]
  listRows(
    tableId: string,
    optionsOrLimit:
      | { offset?: number; limit?: number; query?: EidosFileRowQuery }
      | number = {},
    legacyOffset = 0,
    legacyQuery: EidosFileRowQuery = {}
  ): EidosFileRow[] {
    const options =
      typeof optionsOrLimit === "number"
        ? { limit: optionsOrLimit, offset: legacyOffset, query: legacyQuery }
        : optionsOrLimit
    return this.getRowPage(
      tableId,
      options.offset ?? 0,
      options.limit ?? 100,
      options.query ?? {}
    ).rows
  }

  getRowPage(
    tableId: string,
    offset: number,
    limit: number,
    query: EidosFileRowQuery = {},
    totalHint?: number,
    cursor?: string,
    projection?: EidosFileRowPageProjection
  ): EidosFileRowPage {
    const page = this.readRowPage(
      tableId,
      offset,
      limit,
      query,
      cursor,
      projection
    )
    const total =
      totalHint ?? this.countRows(tableId, query, page.referenceInstant)
    const nextOffset = page.effectiveOffset + page.rawRows.length
    const lastRawRow = page.rawRows.at(-1)
    const nextCursor =
      lastRawRow && page.rawRows.length === limit && nextOffset < total
        ? encodeURIComponent(
            JSON.stringify({
              version: 1,
              revision: page.revision,
              tableId,
              query: page.querySignature,
              offset: nextOffset,
              values:
                page.manualOrderActive && page.manualOrderKeyAlias
                  ? [
                      encodeCursorSqlValue(
                        lastRawRow[page.manualOrderKeyAlias]!
                      ),
                    ]
                  : page.sorts.map(({ field }) =>
                      encodeCursorSqlValue(cursorSortValue(lastRawRow, field))
                    ),
              lastId: String(lastRawRow.__base_rowid),
              direction: "forward",
              referenceInstant: page.referenceInstant,
            })
          )
        : undefined
    return {
      tableId,
      offset: page.effectiveOffset,
      limit,
      total,
      rows: page.rows,
      ...(nextCursor ? { nextCursor } : {}),
    }
  }

  private readRowPage(
    tableId: string,
    offset: number,
    limit: number,
    query: EidosFileRowQuery,
    cursor?: string,
    projection?: EidosFileRowPageProjection
  ) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 10_000
    ) {
      throw new EidosFileError("query-limit", "Invalid Eidos File page bounds")
    }
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const manualOrder = this.resolveManualOrderView(tableId, compatibleQuery)
    const manualOrderActive = Boolean(manualOrder?.hasExplicitRows)
    const fields = this.listFields(tableId)
    const requested = projection
      ? new Set([
          ...projection.columns,
          ...(projection.preservedColumns ?? []),
          ...this.requiredQueryFieldKeys(fields, compatibleQuery),
        ])
      : undefined
    const source = this.logicalSource(
      tableId,
      requested,
      projection?.includeRecordLabel !== false,
      projection?.includeRelationDisplays !== false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery),
      manualOrderActive ? manualOrder!.viewId : undefined
    )
    const querySignature = canonicalizeEidosFileJson(compatibleQuery)
    const sorts = uniqueSortFields(source.fields, compatibleQuery.sorts)
    const revision = String(this.info().revision ?? 0)
    let effectiveOffset = offset
    let cursorWhere = ""
    let cursorParams: EidosFileSqlPrimitive[] = []
    let parsedManualCursor: { orderKey: string; rowId: string } | undefined
    let referenceInstant = compatibleQuery.referenceInstant ?? this.nowInstant()
    if (cursor) {
      try {
        const payload = JSON.parse(decodeURIComponent(cursor)) as {
          version: number
          revision: string
          tableId: string
          query: string
          offset: number
          values: unknown[]
          lastId: string
          direction: "forward"
          referenceInstant?: string
        }
        if (
          payload.version !== 1 ||
          payload.direction !== "forward" ||
          payload.revision !== revision ||
          payload.tableId !== tableId ||
          payload.query !== querySignature ||
          !Array.isArray(payload.values)
        ) {
          throw new Error("cursor binding mismatch")
        }
        effectiveOffset = payload.offset
        if (payload.referenceInstant !== undefined) {
          referenceInstant = normalizeEidosFileInstant(
            payload.referenceInstant,
            "Cursor reference instant"
          )
        }
        if (manualOrderActive) {
          const decoded = payload.values.map(decodeCursorSqlValue)
          if (decoded.length !== 1 || typeof decoded[0] !== "string") {
            throw new Error("invalid manual order cursor")
          }
          const dir = manualOrder!.direction
          const cmp = dir === "desc" ? "<" : ">"
          const boundaryId = assertCursorRowId(payload.lastId, "Cursor Row ID")
          const keyCol = quoteIdentifier(source.manualOrderKeyAlias!)
          parsedManualCursor = { orderKey: decoded[0], rowId: boundaryId }
          cursorWhere = `(${keyCol} ${cmp} ? OR (${keyCol} = ? AND "__base_rowid" ${cmp} ?))`
          cursorParams = [decoded[0], decoded[0], boundaryId]
        } else if (manualOrder && manualOrder.direction === "desc") {
          const boundaryId = assertCursorRowId(payload.lastId, "Cursor Row ID")
          cursorWhere = '"__base_rowid" < ?'
          cursorParams = [boundaryId]
        } else {
          const keyset = compileKeysetAfter(
            sorts,
            payload.values.map(decodeCursorSqlValue),
            payload.lastId
          )
          cursorWhere = keyset.sql
          cursorParams = keyset.params
        }
      } catch {
        throw new EidosFileError(
          "invalid-query",
          "Invalid or stale Eidos File cursor"
        )
      }
    }
    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant,
      manualOrderActive,
    })
    const effectiveOrderSql =
      !manualOrderActive &&
      manualOrder?.direction === "desc" &&
      sorts.length === 0
        ? 'ORDER BY "__base_rowid" DESC'
        : compiled.orderSql

    let rawRows: Array<Record<string, EidosFileSqlPrimitive>>
    const canUseDualStreamFastPath =
      manualOrderActive &&
      !compatibleQuery.filter &&
      (!compatibleQuery.search || compatibleQuery.search === "") &&
      sorts.length === 0 &&
      (Boolean(cursor) || effectiveOffset === 0)

    if (canUseDualStreamFastPath) {
      const merged = this.scanManualOrderDualStream(
        tableId,
        manualOrder!.viewId,
        {
          direction: manualOrder!.direction,
          limit,
          cursor: parsedManualCursor,
        }
      )
      if (merged.length === 0) {
        rawRows = []
      } else {
        const ids = merged.map((entry) => entry.rowId)
        const formulaParams = this.formulaCalendarParams(
          source,
          compatibleQuery.calendar,
          referenceInstant
        )
        const fetched = this.connection.query<
          Record<string, EidosFileSqlPrimitive>
        >(
          `WITH logical AS (${source.sql})
             SELECT * FROM logical
              WHERE "__base_rowid" IN (${ids.map(() => "?").join(", ")})`,
          [...formulaParams, ...ids]
        )
        const byId = new Map(
          fetched.map((row) => [String(row.__base_rowid), row])
        )
        rawRows = merged.flatMap((entry) => {
          const row = byId.get(entry.rowId)
          return row ? [row] : []
        })
      }
    } else {
      const whereSql = cursorWhere
        ? compiled.whereSql
          ? `${compiled.whereSql} AND ${cursorWhere}`
          : `WHERE ${cursorWhere}`
        : compiled.whereSql
      rawRows = this.connection.query<Record<string, EidosFileSqlPrimitive>>(
        `WITH logical AS (${source.sql})
           SELECT * FROM logical ${whereSql} ${effectiveOrderSql}
           LIMIT ?${cursor ? "" : " OFFSET ?"}`,
        cursor
          ? [...compiled.params, ...cursorParams, limit]
          : [...compiled.params, limit, effectiveOffset]
      )
    }
    const manualOrderKeyAlias = manualOrderActive
      ? source.manualOrderKeyAlias
      : undefined
    const rows = rawRows.map((row) => {
      const mapped: EidosFileRow = {}
      for (const [key, value] of Object.entries(row)) {
        if (key !== "__base_rowid" && key !== manualOrderKeyAlias) {
          mapped[key] = rowValue(value)
        }
      }
      if (!projection) return mapped
      const preserved = new Set(["_id", ...(projection.preservedColumns ?? [])])
      const candidates = projection.columns
      const selected = new Set<string>(preserved)
      let count = 0
      for (const key of candidates) {
        const value = mapped[key]
        if (
          projection.omitEmptyFields &&
          (value === null ||
            value === undefined ||
            value === "" ||
            value === "[]")
        )
          continue
        if (
          projection.fieldLimit !== undefined &&
          count >= projection.fieldLimit
        )
          break
        selected.add(key)
        if (`${key}__display` in mapped) selected.add(`${key}__display`)
        count += 1
      }
      return Object.fromEntries(
        Object.entries(mapped).filter(([key]) => selected.has(key))
      )
    })
    return {
      rows,
      rawRows,
      effectiveOffset,
      referenceInstant,
      revision,
      querySignature,
      sorts,
      manualOrderActive,
      manualOrderKeyAlias,
    }
  }

  /** Returns the zero-based position of a Row ID in a filtered/sorted query. */
  getRowIndex(
    tableId: string,
    rowId: string,
    query: EidosFileRowQuery = {}
  ): number | null {
    const index = this.getRowIndexValue(tableId, rowId, query)
    return index === null ? null : Number(index)
  }

  /** @internal Exact scalar index for the asynchronous Runtime boundary. */
  getRowIndexValue(
    tableId: string,
    rowId: string,
    query: EidosFileRowQuery = {}
  ): string | null {
    const id = this.assertRowId(tableId, rowId, "Row ID")
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const manualOrder = this.resolveManualOrderView(tableId, compatibleQuery)
    const manualOrderActive = Boolean(manualOrder?.hasExplicitRows)
    const fields = this.listFields(tableId)
    const source = this.logicalSource(
      tableId,
      this.requiredQueryFieldKeys(fields, compatibleQuery),
      false,
      false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery),
      manualOrderActive ? manualOrder!.viewId : undefined
    )
    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant: query.referenceInstant ?? this.nowInstant(),
      manualOrderActive,
    })
    const sorts = uniqueSortFields(source.fields, compatibleQuery.sorts)
    const targetWhere = compiled.whereSql
      ? `${compiled.whereSql} AND "__base_rowid" = ?`
      : 'WHERE "__base_rowid" = ?'
    const target = this.connection.get<Record<string, EidosFileSqlPrimitive>>(
      `WITH logical AS (${source.sql})
       SELECT * FROM logical ${targetWhere} LIMIT 1`,
      [...compiled.params, id]
    )
    if (!target) return null

    const before = manualOrderActive
      ? (() => {
          const keyCol = quoteIdentifier(source.manualOrderKeyAlias!)
          const targetKey = String(target[source.manualOrderKeyAlias!])
          return {
            sql: `(${keyCol} < ? OR (${keyCol} = ? AND "__base_rowid" < ?))`,
            params: [targetKey, targetKey, id] as EidosFileSqlPrimitive[],
          }
        })()
      : compileKeysetBefore(
          sorts,
          sorts.map(({ field }) => cursorSortValue(target, field)),
          id
        )
    const beforeWhere = compiled.whereSql
      ? `${compiled.whereSql} AND ${before.sql}`
      : `WHERE ${before.sql}`
    const result = this.connection.get<{ count: number | bigint }>(
      `WITH logical AS (${source.sql})
       SELECT COUNT(*) AS count FROM logical ${beforeWhere}`,
      [...compiled.params, ...before.params]
    )
    return String(result?.count ?? 0)
  }

  getRecordNeighbors(
    tableId: string,
    rowId: string,
    query: EidosFileRowQuery = {}
  ): RecordNeighbors {
    const id = this.assertRowId(tableId, rowId, "Row ID")
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const manualOrder = this.resolveManualOrderView(tableId, compatibleQuery)
    const manualOrderActive = Boolean(manualOrder?.hasExplicitRows)
    const fields = this.listFields(tableId)
    const source = this.logicalSource(
      tableId,
      this.requiredQueryFieldKeys(fields, compatibleQuery),
      false,
      false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery),
      manualOrderActive ? manualOrder!.viewId : undefined
    )
    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant: query.referenceInstant ?? this.nowInstant(),
      manualOrderActive,
    })
    const targetWhere = compiled.whereSql
      ? `${compiled.whereSql} AND "__base_rowid" = ?`
      : 'WHERE "__base_rowid" = ?'
    const target = this.connection.get<Record<string, EidosFileSqlPrimitive>>(
      `WITH logical AS (${source.sql}) SELECT * FROM logical ${targetWhere} LIMIT 1`,
      [...compiled.params, id]
    )
    if (!target) return { found: false }
    if (manualOrderActive) {
      const keyCol = quoteIdentifier(source.manualOrderKeyAlias!)
      const targetKey = String(target[source.manualOrderKeyAlias!])
      const neighbor = (previous: boolean): string | null => {
        const cmp = previous ? "<" : ">"
        const dir = previous ? "DESC" : "ASC"
        const boundarySql = `(${keyCol} ${cmp} ? OR (${keyCol} = ? AND "__base_rowid" ${cmp} ?))`
        const where = compiled.whereSql
          ? `${compiled.whereSql} AND ${boundarySql}`
          : `WHERE ${boundarySql}`
        const row = this.connection.get<{ id: string }>(
          `WITH logical AS (${source.sql}) SELECT "__base_rowid" AS id FROM logical ${where} ORDER BY ${keyCol} ${dir}, "__base_rowid" ${dir} LIMIT 1`,
          [...compiled.params, targetKey, targetKey, id]
        )
        return row?.id ?? null
      }
      return {
        found: true,
        previousId: neighbor(true),
        nextId: neighbor(false),
      }
    }
    const sorts = uniqueSortFields(source.fields, compatibleQuery.sorts)
    const values = sorts.map(({ field }) => cursorSortValue(target, field))
    const reverseOrder = [
      ...sorts.map(
        ({ field, sort }) =>
          `${eidosFileSortExpression(field)} ${sort.direction === "desc" ? "ASC" : "DESC"} NULLS ${sort.nulls === "first" ? "LAST" : "FIRST"}`
      ),
      '"__base_rowid" DESC',
    ].join(", ")
    const neighbor = (previous: boolean): string | null => {
      const boundary = (previous ? compileKeysetBefore : compileKeysetAfter)(
        sorts,
        values,
        id
      )
      const where = compiled.whereSql
        ? `${compiled.whereSql} AND ${boundary.sql}`
        : `WHERE ${boundary.sql}`
      const row = this.connection.get<{ id: string }>(
        `WITH logical AS (${source.sql}) SELECT "__base_rowid" AS id FROM logical ${where} ${previous ? `ORDER BY ${reverseOrder}` : compiled.orderSql} LIMIT 1`,
        [...compiled.params, ...boundary.params]
      )
      return row?.id ?? null
    }
    return { found: true, previousId: neighbor(true), nextId: neighbor(false) }
  }

  getRow(tableId: string, rowId: string): EidosFileRow | null {
    const source = this.logicalSource(tableId)
    const row = this.connection.get<Record<string, EidosFileSqlPrimitive>>(
      `WITH logical AS (${source.sql}) SELECT * FROM logical WHERE "__base_rowid" = ?`,
      [
        ...this.formulaCalendarParams(source),
        this.assertRowId(tableId, rowId, "Row ID"),
      ]
    )
    if (!row) return null
    return Object.fromEntries(
      Object.entries(row).flatMap(([key, value]) =>
        key === "__base_rowid" ? [] : [[key, rowValue(value)]]
      )
    )
  }

  queryRows(
    tableId: string,
    options: {
      fields?: string[]
      query?: EidosFileRowQuery
      limit?: number
      offset?: number
      cursor?: string
      resolveRelations?: boolean
    } = {}
  ): { rows: EidosFileLogicalRow[]; nextCursor?: string } {
    const fields = this.listFields(tableId)
    const requested = options.fields
      ? options.fields.map((id) => this.fieldByKey(tableId, id))
      : fields
    const rowIdField = fields.find((field) => field.type === "row-id")!
    const page = this.getRowPage(
      tableId,
      options.offset ?? 0,
      options.limit ?? 100,
      options.query ?? {},
      undefined,
      options.cursor,
      {
        columns: requested.map((field) => field.tableColumnName),
        preservedColumns: [rowIdField.tableColumnName],
        fieldLimit: requested.length,
        includeRecordLabel: false,
        includeRelationDisplays: options.resolveRelations === true,
      }
    )
    const rows = this.logicalRows(
      rowIdField,
      requested,
      page.rows,
      options.resolveRelations === true
    )
    return { rows, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) }
  }

  /** @internal Bounded logical rows; the service owns sentinel paging and totals. */
  runtimeQueryRows(
    tableId: string,
    options: {
      fields: string[]
      query: EidosFileRowQuery
      limit: number
      offset?: number
      cursor?: string
      resolveRelations: boolean
    }
  ): EidosFileLogicalRow[] {
    const fields = this.listFields(tableId)
    const requested = options.fields.map((id) => this.fieldByKey(tableId, id))
    const rowIdField = fields.find((field) => field.type === "row-id")!
    const page = this.readRowPage(
      tableId,
      options.offset ?? 0,
      options.limit,
      options.query,
      options.cursor,
      {
        columns: requested.map((field) => field.tableColumnName),
        preservedColumns: [rowIdField.tableColumnName],
        fieldLimit: requested.length,
        includeRecordLabel: false,
        includeRelationDisplays: options.resolveRelations,
      }
    )
    return this.logicalRows(
      rowIdField,
      requested,
      page.rows,
      options.resolveRelations
    )
  }

  /** @internal Bounded first pages sharing one materialized source scan. */
  runtimeQueryRowPages(
    tableId: string,
    queries: EidosFileRowQuery[],
    fieldIds: string[],
    limit: number,
    resolveRelations: boolean
  ): Array<{ rows: EidosFileLogicalRow[]; total: number }> {
    if (queries.length === 0) return []
    const fields = this.listFields(tableId)
    const requested = fieldIds.map((id) => this.fieldByKey(tableId, id))
    const rowIdField = fields.find((field) => field.type === "row-id")!
    const compatible = queries.map((query) =>
      this.compatibilityQuery(tableId, query)
    )
    const source = this.logicalSource(
      tableId,
      [
        ...fieldIds,
        rowIdField.id!,
        ...compatible.flatMap((query) => [
          ...this.requiredQueryFieldKeys(fields, query),
        ]),
      ],
      false,
      resolveRelations,
      new Set(
        compatible.flatMap((query) => [
          ...this.querySearchFragmentFieldIds(fields, query),
        ])
      )
    )
    const referenceInstant = queries[0]?.referenceInstant ?? this.nowInstant()
    const compiled = compatible.map((query) =>
      this.compileRowQuery(source, query, { referenceInstant }, false)
    )
    // A fresh internal alias avoids collisions with user-defined physical names.
    // SQL-local aliases need no UUID allocation or second read of the ClockPort.
    const columnNames = new Set(
      source.fields.map((field) => field.tableColumnName)
    )
    let prefix: string
    do {
      prefix = `__batch_${++this.batchQuerySequence}`
    } while (
      columnNames.has(`${prefix}_page`) ||
      columnNames.has(`${prefix}_count`)
    )
    const batchKey = `${prefix}_page`
    const countKey = `${prefix}_count`
    const params: EidosFileSqlPrimitive[] = this.formulaCalendarParams(
      source,
      compatible[0]?.calendar,
      referenceInstant
    )
    const selects = compiled.map((query, index) => {
      params.push(...query.params, limit)
      return `SELECT ${index} AS ${quoteIdentifier(batchKey)}, * FROM (
        SELECT *, count(*) OVER () AS ${quoteIdentifier(countKey)}
        FROM logical ${query.whereSql} ${query.orderSql} LIMIT ?
      )`
    })
    const raw = this.connection.query<Record<string, EidosFileSqlPrimitive>>(
      `WITH logical AS MATERIALIZED (${source.sql}) ${selects.join(" UNION ALL ")}`,
      params
    )
    return queries.map((_, index) => {
      const selected = raw.filter((row) => Number(row[batchKey]) === index)
      return {
        total: Number(selected[0]?.[countKey] ?? 0),
        rows: this.logicalRows(
          rowIdField,
          requested,
          selected.map((row) =>
            Object.fromEntries(
              Object.entries(row).flatMap(([key, value]) =>
                key === "__base_rowid" || key === batchKey || key === countKey
                  ? []
                  : [[key, rowValue(value)]]
              )
            )
          ),
          resolveRelations
        ),
      }
    })
  }

  /** @internal Exact primary-key lookup without page totals or cursor work. */
  getLogicalRowsByIds(
    tableId: string,
    rowIds: string[],
    options: { fields?: string[]; resolveRelations?: boolean } = {}
  ): EidosFileLogicalRow[] {
    if (rowIds.length === 0) return []
    if (rowIds.length > 500) {
      throw new EidosFileError(
        "resource-limit",
        "getLogicalRowsByIds accepts at most 500 Row IDs"
      )
    }
    const ids = rowIds.map((rowId) =>
      this.assertRowId(tableId, rowId, "Row ID")
    )
    const fields = this.listFields(tableId)
    const requested = options.fields
      ? options.fields.map((id) => this.fieldByKey(tableId, id))
      : fields
    const rowIdField = fields.find((field) => field.type === "row-id")!
    const source = this.logicalSource(
      tableId,
      requested.map((field) => field.id!),
      false,
      options.resolveRelations === true
    )
    const rawRows = this.connection.query<
      Record<string, EidosFileSqlPrimitive>
    >(
      `WITH logical AS (${source.sql})
       SELECT * FROM logical
       WHERE "__base_rowid" IN (${ids.map(() => "?").join(", ")})`,
      [...this.formulaCalendarParams(source), ...ids]
    )
    const logicalRows = this.logicalRows(
      rowIdField,
      requested,
      rawRows.map((row) =>
        Object.fromEntries(
          Object.entries(row).flatMap(([key, value]) =>
            key === "__base_rowid" ? [] : [[key, rowValue(value)]]
          )
        )
      ),
      options.resolveRelations === true
    )
    const byId = new Map(logicalRows.map((row) => [row.id, row]))
    return ids.flatMap((rowId) => {
      const row = byId.get(rowId)
      return row ? [row] : []
    })
  }

  private logicalRows(
    rowIdField: EidosFileFieldInfo,
    requested: EidosFileFieldInfo[],
    rows: EidosFileRow[],
    resolveRelations: boolean
  ): EidosFileLogicalRow[] {
    return rows.map((row) => {
      const logicalFields = Object.fromEntries(
        requested.map((field) => {
          const raw = row[field.tableColumnName]
          let value: EidosFileLogicalValue = raw ?? null
          const resultType =
            field.type === "formula" || field.type === "lookup"
              ? String(field.property?.displayType ?? field.type)
              : field.type
          if (
            typeof raw === "string" &&
            (field.type === "file" ||
              field.type === "multi-select" ||
              field.type === "relation" ||
              (field.type === "lookup" &&
                field.property?.aggregate === "values"))
          ) {
            if (field.type === "file") {
              try {
                value = decodeEidosFileValues(raw)
              } catch {
                throw new EidosFileError(
                  "invalid-sqlite",
                  `${field.name} contains an invalid stored File value`
                )
              }
            } else {
              value = parseEidosFileJson(raw)
            }
          } else if (resultType === "checkbox" && typeof raw === "number") {
            value = raw === 1
          }
          return [field.id!, value]
        })
      )
      const resolved = resolveRelations
        ? Object.fromEntries(
            requested.flatMap((field) => {
              if (field.type !== "relation") return []
              const display = row[`${field.tableColumnName}__display`]
              if (typeof display !== "string") return [[field.id!, []]]
              const parsed = parseEidosFileJson(display)
              if (!Array.isArray(parsed)) return [[field.id!, []]]
              return [
                [
                  field.id!,
                  parsed.flatMap((entry) =>
                    entry &&
                    !Array.isArray(entry) &&
                    typeof entry === "object" &&
                    typeof entry.id === "string"
                      ? [{ id: entry.id, label: entry.title ?? null }]
                      : []
                  ),
                ],
              ]
            })
          )
        : undefined
      return {
        id: String(row[rowIdField.tableColumnName]),
        fields: logicalFields,
        ...(resolved && Object.keys(resolved).length > 0 ? { resolved } : {}),
      }
    })
  }

  /**
   * @internal Exact Runtime aggregate/group scan. One set-based SQL statement
   * returns typed logical inputs in effective query order; the public Runtime
   * remains responsible for aggregate arithmetic and response bounds.
   */
  runtimeScanLogicalRows(
    tableId: string,
    fieldIds: string[],
    query: EidosFileRowQuery
  ): EidosFileLogicalRow[] {
    for (const fieldId of fieldIds) {
      const field = this.fieldByKey(tableId, fieldId)
      if (field.valueStatus === "unsupported-formula")
        throw new EidosFileError(
          "unsupported-feature",
          `Field ${field.name} requires a newer Eidos version`
        )
    }
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const manualOrder = this.resolveManualOrderView(tableId, compatibleQuery)
    const manualOrderActive = Boolean(manualOrder?.hasExplicitRows)
    const fields = this.listFields(tableId)
    const source = this.logicalSource(
      tableId,
      [...fieldIds, ...this.requiredQueryFieldKeys(fields, compatibleQuery)],
      false,
      false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery),
      manualOrderActive ? manualOrder!.viewId : undefined
    )
    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant: query.referenceInstant ?? this.nowInstant(),
      manualOrderActive,
    })
    const sorts = uniqueSortFields(source.fields, compatibleQuery.sorts)
    const effectiveOrderSql =
      !manualOrderActive &&
      manualOrder?.direction === "desc" &&
      sorts.length === 0
        ? 'ORDER BY "__base_rowid" DESC'
        : compiled.orderSql
    const selectedFields = fieldIds.map((fieldId) =>
      this.fieldByKey(tableId, fieldId)
    )
    const encodedValues = selectedFields.map((field) => {
      const column = quoteIdentifier(field.tableColumnName)
      return `json_object(
        'storage', typeof(${column}),
        'value', CASE WHEN typeof(${column})='integer'
                      THEN CAST(${column} AS TEXT) ELSE ${column} END
      )`
    })
    const payload = this.connection.get<{ payload: string }>(
      `WITH logical AS (${source.sql}), ordered AS (
         SELECT * FROM logical ${compiled.whereSql} ${effectiveOrderSql}
         LIMIT -1
       )
       SELECT coalesce(
         json_group_array(
           json_object(
             'id', "__base_rowid",
             'values', json_array(${encodedValues.join(", ")})
           )
         ),
         '[]'
       ) AS payload
       FROM ordered`,
      compiled.params
    )?.payload
    const parsed = parseEidosFileJson(payload ?? "[]")
    if (!Array.isArray(parsed)) {
      throw new EidosFileError(
        "invalid-value",
        "Logical aggregate scan returned an invalid payload"
      )
    }
    return parsed.map((entry) => {
      if (!entry || Array.isArray(entry) || typeof entry !== "object") {
        throw new EidosFileError(
          "invalid-value",
          "Logical aggregate scan returned an invalid row"
        )
      }
      const rowId = entry.id
      const rowValues = entry.values
      if (
        typeof rowId !== "string" ||
        !Array.isArray(rowValues) ||
        rowValues.length !== selectedFields.length
      ) {
        throw new EidosFileError(
          "invalid-value",
          "Logical aggregate scan returned an invalid row"
        )
      }
      return {
        id: rowId,
        fields: Object.fromEntries(
          selectedFields.map((field, index) => {
            const wrapped = rowValues[index]
            if (
              !wrapped ||
              Array.isArray(wrapped) ||
              typeof wrapped !== "object"
            ) {
              throw new EidosFileError(
                "invalid-value",
                "Logical aggregate scan returned an invalid value"
              )
            }
            const storage = wrapped.storage
            const value = wrapped.value
            if (storage === "null") return [field.id!, null]
            if (storage === "integer") {
              if (typeof value !== "string") {
                throw new EidosFileError(
                  "invalid-value",
                  "Logical aggregate INTEGER lost precision"
                )
              }
              return [
                field.id!,
                fieldValueTypeForScan(field) === "checkbox"
                  ? value === "1"
                  : fieldValueTypeForScan(field) === "integer"
                    ? BigInt(value)
                    : Number(value),
              ]
            }
            if (storage === "real") return [field.id!, Number(value)]
            if (storage === "text") {
              const logicalType = fieldValueTypeForScan(field)
              if (
                logicalType === "file" ||
                logicalType === "multi-select" ||
                logicalType === "relation" ||
                logicalType === "file-entry" ||
                typeof logicalType === "object"
              ) {
                return [field.id!, parseEidosFileJson(String(value))]
              }
              return [field.id!, String(value)]
            }
            throw new EidosFileError(
              "invalid-value",
              "Logical aggregate scan returned an unsupported storage class"
            )
          })
        ),
      }
    })
  }

  /** @internal Builds the keyset boundary used by the exact Runtime service. */
  createRowCursor(
    tableId: string,
    query: EidosFileRowQuery,
    row: EidosFileLogicalRow
  ): string {
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const manualOrder = this.resolveManualOrderView(tableId, compatibleQuery)
    const fields = this.listFields(tableId)
    const sorts = uniqueSortFields(fields, compatibleQuery.sorts)
    const values = manualOrder?.hasExplicitRows
      ? [this.effectiveViewRowOrderKey(manualOrder.viewId, row.id)]
      : sorts.map(({ field }) => {
          const value = row.fields[field.id!] ?? null
          return typeof value === "boolean" ? (value ? 1 : 0) : value
        })
    if (
      values.some(
        (value) =>
          value !== null &&
          typeof value !== "string" &&
          typeof value !== "number" &&
          typeof value !== "bigint" &&
          !(value instanceof Uint8Array)
      )
    ) {
      throw new EidosFileError(
        "invalid-query",
        "Sort boundary is not a scalar SQLite value"
      )
    }
    return encodeURIComponent(
      JSON.stringify({
        version: 1,
        revision: String(this.info().revision ?? 0),
        tableId,
        query: canonicalizeEidosFileJson(compatibleQuery),
        offset: 0,
        values: values.map((value) =>
          encodeCursorSqlValue(value as EidosFileSqlPrimitive)
        ),
        lastId: row.id,
        direction: "forward",
        referenceInstant: query.referenceInstant ?? this.nowInstant(),
      })
    )
  }

  countRows(
    tableId: string,
    query: EidosFileRowQuery = {},
    referenceInstant = query.referenceInstant ?? this.nowInstant()
  ): number {
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const fields = this.listFields(tableId)
    const source = this.logicalSource(
      tableId,
      this.requiredQueryFieldKeys(fields, compatibleQuery),
      false,
      false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery)
    )
    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant,
    })
    return (
      this.connection.get<{ count: number }>(
        `WITH logical AS (${source.sql}) SELECT count(*) AS count FROM logical ${compiled.whereSql}`,
        compiled.params
      )?.count ?? 0
    )
  }

  countRowsByField(
    tableId: string,
    fieldKey: string,
    query: EidosFileRowQuery = {}
  ): EidosFileRowGroupCount[] {
    const field = this.fieldByKey(tableId, fieldKey)
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const fields = this.listFields(tableId)
    const source = this.logicalSource(
      tableId,
      [field.id!, ...this.requiredQueryFieldKeys(fields, compatibleQuery)],
      false,
      false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery)
    )
    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant: query.referenceInstant ?? this.nowInstant(),
    })
    const column = quoteIdentifier(field.tableColumnName)
    if (
      field.storageCodec === "json_array" ||
      field.storageCodec === "relation"
    ) {
      return this.connection.query<{
        value: EidosFileSqlPrimitive
        total: number
      }>(
        `WITH logical AS (${source.sql}), filtered AS (
           SELECT * FROM logical ${compiled.whereSql}
         )
         SELECT item.value AS value, count(*) AS total
         FROM filtered, json_each(filtered.${column}) item
         GROUP BY item.value ORDER BY total DESC, item.value`,
        compiled.params
      )
    }
    return this.connection.query<{
      value: EidosFileSqlPrimitive
      total: number
    }>(
      `WITH logical AS (${source.sql})
       SELECT ${column} AS value, count(*) AS total FROM logical
       ${compiled.whereSql} GROUP BY ${column} ORDER BY total DESC, ${column}`,
      compiled.params
    )
  }

  calculateColumnStats(
    tableId: string,
    configs: EidosFileColumnStatConfig[],
    query: EidosFileRowQuery = {}
  ): EidosFileColumnStatResult[] {
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const fields = this.listFields(tableId)
    configs = normalizeEidosFileColumnStatConfigs(configs, fields)
    const source = this.logicalSource(
      tableId,
      [
        ...configs.map((config) => config.fieldId),
        ...this.requiredQueryFieldKeys(fields, compatibleQuery),
      ],
      false,
      false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery)
    )
    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant: query.referenceInstant ?? this.nowInstant(),
    })
    return configs.map((config) => {
      const field = this.fieldByKey(tableId, config.fieldId)
      const column = quoteIdentifier(field.tableColumnName)
      const list =
        field.storageCodec === "json_array" || field.storageCodec === "relation"
      if (config.type.startsWith("relation-") && field.type !== "relation") {
        throw new EidosFileError(
          "invalid-query",
          `${config.type} requires a Relation Field`
        )
      }
      const flattened = `(SELECT item.value AS value, item.type AS value_type
          FROM filtered, json_each(filtered.${column}) item
         WHERE item.value IS NOT NULL)`
      const expression = {
        "count-all": "count(*)",
        "count-non-null": list ? "count(*)" : `count(${column})`,
        "count-empty": `sum(CASE WHEN ${column} IS NULL${list ? ` OR json_array_length(${column}) = 0` : ""} THEN 1 ELSE 0 END)`,
        "percent-checked": `CASE WHEN count(*) = 0 THEN 0 ELSE round(100.0 * sum(CASE WHEN ${column} = 1 THEN 1 ELSE 0 END) / count(*), 2) END`,
        "percent-unchecked": `CASE WHEN count(*) = 0 THEN 0 ELSE round(100.0 * sum(CASE WHEN ${column} = 1 THEN 0 ELSE 1 END) / count(*), 2) END`,
        "count-distinct": list
          ? `(SELECT count(DISTINCT value_type || ':' || json_quote(value)) FROM ${flattened})`
          : `count(DISTINCT ${column})`,
        sum: list
          ? `(SELECT sum(value) FROM ${flattened} WHERE value_type IN ('integer','real'))`
          : `sum(${column})`,
        average: list
          ? `(SELECT avg(value) FROM ${flattened} WHERE value_type IN ('integer','real'))`
          : `avg(${column})`,
        min: list ? `(SELECT min(value) FROM ${flattened})` : `min(${column})`,
        max: list ? `(SELECT max(value) FROM ${flattened})` : `max(${column})`,
        "relation-value-count": `sum(json_array_length(${column}))`,
        "relation-row-count": `sum(CASE WHEN json_array_length(${column}) > 0 THEN 1 ELSE 0 END)`,
        "relation-distinct-target-count": `(SELECT count(DISTINCT value) FROM ${flattened} WHERE value_type = 'text')`,
      }[config.type]
      if (!expression) {
        throw new EidosFileError(
          "invalid-query",
          `Unsupported statistic: ${config.type}`
        )
      }
      const rawValue =
        this.connection.get<{ value: EidosFileSqlPrimitive }>(
          `WITH logical AS (${source.sql}), filtered AS (
           SELECT * FROM logical ${compiled.whereSql}
         ) SELECT ${expression} AS value FROM filtered`,
          compiled.params
        )?.value ?? null
      const value = typeof rawValue === "bigint" ? String(rawValue) : rawValue
      if (value instanceof Uint8Array) {
        throw new EidosFileError(
          "invalid-query",
          `Statistic ${config.type} returned an invalid binary value`
        )
      }
      return { ...config, value }
    })
  }

  aggregate(
    tableId: string,
    configs: EidosFileColumnStatConfig[],
    query: EidosFileRowQuery = {}
  ): EidosFileColumnStatResult[] {
    return this.calculateColumnStats(tableId, configs, query)
  }

  aggregateTable(
    tableId: string,
    options: EidosFileTableAggregateOptions,
    query: EidosFileRowQuery = {}
  ): EidosFileTableAggregateResult {
    const compatibleQuery = this.compatibilityQuery(tableId, query)
    const fields = this.listFields(tableId)
    const groupByField = options.groupBy?.fieldId
      ? this.fieldByKey(tableId, options.groupBy.fieldId)
      : undefined
    const metricField = options.metric.fieldId
      ? this.fieldByKey(tableId, options.metric.fieldId)
      : undefined

    const requiredFieldIds = [
      ...(groupByField ? [groupByField.id!] : []),
      ...(metricField ? [metricField.id!] : []),
      ...this.requiredQueryFieldKeys(fields, compatibleQuery),
    ]

    const source = this.logicalSource(
      tableId,
      requiredFieldIds,
      false,
      false,
      this.querySearchFragmentFieldIds(fields, compatibleQuery)
    )

    const compiled = this.compileRowQuery(source, compatibleQuery, {
      referenceInstant: query.referenceInstant ?? this.nowInstant(),
    })

    let metricSql = "count(*)"
    if (options.metric.op === "count") {
      metricSql = metricField
        ? `count(${quoteIdentifier(metricField.tableColumnName)})`
        : "count(*)"
    } else if (metricField) {
      const col = quoteIdentifier(metricField.tableColumnName)
      switch (options.metric.op) {
        case "sum":
          metricSql = `coalesce(sum(${col}), 0)`
          break
        case "average":
          metricSql = `coalesce(avg(${col}), 0)`
          break
        case "min":
          metricSql = `min(${col})`
          break
        case "max":
          metricSql = `max(${col})`
          break
      }
    }

    const countRow = this.connection.query<{ total: number }>(
      `WITH logical AS (${source.sql})
       SELECT count(*) AS total FROM logical ${compiled.whereSql}`,
      compiled.params
    )[0]
    const totalRecords = Number(countRow?.total ?? 0)

    if (!groupByField) {
      const row = this.connection.query<{ val: number | null }>(
        `WITH logical AS (${source.sql})
         SELECT ${metricSql} AS val FROM logical ${compiled.whereSql}`,
        compiled.params
      )[0]
      const value =
        row?.val !== null && row?.val !== undefined ? Number(row.val) : 0
      return {
        items: [{ key: null, label: "Total", value }],
        totalRecords,
      }
    }

    const groupCol = quoteIdentifier(groupByField.tableColumnName)
    let groupKeyExpr = groupCol
    if (groupByField.type === "date") {
      switch (options.groupBy?.dateInterval) {
        case "year":
          groupKeyExpr = `strftime('%Y', ${groupCol})`
          break
        case "month":
          groupKeyExpr = `strftime('%Y-%m', ${groupCol})`
          break
        case "day":
          groupKeyExpr = `strftime('%Y-%m-%d', ${groupCol})`
          break
        case "exact":
        default:
          groupKeyExpr = groupCol
          break
      }
    }

    let orderClause = "ORDER BY group_key ASC"
    if (options.sort === "value-desc") {
      orderClause = "ORDER BY metric_value DESC, group_key ASC"
    } else if (options.sort === "value-asc") {
      orderClause = "ORDER BY metric_value ASC, group_key ASC"
    }

    const isList =
      groupByField.storageCodec === "json_array" ||
      groupByField.storageCodec === "relation"

    type RawRow = {
      group_key: EidosFileSqlPrimitive
      metric_value: number | null
    }

    let rows: RawRow[] = []
    if (isList) {
      rows = this.connection.query<RawRow>(
        `WITH logical AS (${source.sql}), filtered AS (
           SELECT * FROM logical ${compiled.whereSql}
         )
         SELECT item.value AS group_key, ${metricSql} AS metric_value
         FROM filtered, json_each(filtered.${groupCol}) item
         GROUP BY item.value
         ${orderClause}`,
        compiled.params
      )
    } else {
      rows = this.connection.query<RawRow>(
        `WITH logical AS (${source.sql})
         SELECT ${groupKeyExpr} AS group_key, ${metricSql} AS metric_value
         FROM logical ${compiled.whereSql}
         GROUP BY ${groupKeyExpr}
         ${orderClause}`,
        compiled.params
      )
    }

    const optionsMap = new Map<string, string>()
    if (
      (groupByField.type === "select" ||
        groupByField.type === "multi-select") &&
      Array.isArray(groupByField.property?.options)
    ) {
      for (const opt of groupByField.property.options as Array<{
        id: string
        name: string
      }>) {
        optionsMap.set(opt.id, opt.name)
      }
    }

    const items: EidosFileTableAggregateItem[] = rows.map((r) => {
      const key = r.group_key
      let label = ""
      if (key === null || key === undefined || key === "") {
        label = "(Empty)"
      } else if (groupByField.type === "checkbox") {
        label = Number(key) === 1 ? "Checked" : "Unchecked"
      } else if (typeof key === "string" && optionsMap.has(key)) {
        label = optionsMap.get(key)!
      } else {
        label = String(key)
      }
      return {
        key,
        label,
        value:
          r.metric_value !== null && r.metric_value !== undefined
            ? Number(r.metric_value)
            : 0,
      }
    })

    return {
      items,
      totalRecords,
    }
  }

  private normalizeStoredValue(
    field: EidosFileFieldInfo,
    value: EidosFileRow[string],
    allowUnresolvedRelations: boolean
  ): EidosFileSqlPrimitive {
    if (value === null || value === undefined) {
      if (
        field.type === "file" ||
        field.type === "multi-select" ||
        field.type === "relation"
      )
        return "[]"
      return null
    }
    if (field.type === "checkbox") {
      if (value === true || value === 1) return 1
      if (value === false || value === 0) return 0
      throw new EidosFileError(
        "invalid-value",
        `${field.name} must be boolean or NULL`
      )
    }
    if (field.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} must be finite number or NULL`
        )
      }
      return value
    }
    if (field.type === "date") {
      if (typeof value !== "string") {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} must be canonical YYYY-MM-DD text or NULL`
        )
      }
      return normalizeEidosFileDate(value, field.name)
    }
    if (field.type === "datetime") {
      if (typeof value !== "string") {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} must be RFC 3339 text or NULL`
        )
      }
      return normalizeEidosFileInstant(value, field.name)
    }
    if (["integer", "rating"].includes(field.type)) {
      if (typeof value !== "number" && typeof value !== "bigint") {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} must be an integer or NULL`
        )
      }
      const integer =
        typeof value === "bigint"
          ? value >= -9_223_372_036_854_775_808n &&
            value <= 9_223_372_036_854_775_807n
          : typeof value === "number" && Number.isSafeInteger(value)
      if (!integer) {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} must be an integer or NULL`
        )
      }
      if (field.type === "rating") {
        const maximum =
          typeof field.settings?.max === "number" ? field.settings.max : 5
        if (typeof value !== "number" || value < 0 || value > maximum) {
          throw new EidosFileError(
            "invalid-value",
            `${field.name} must be between 0 and ${maximum}`
          )
        }
      }
      return value
    }
    if (
      field.type === "select" ||
      field.type === "text" ||
      field.type === "url"
    ) {
      if (typeof value !== "string") {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} must be text or NULL`
        )
      }
      if (field.type === "url" && !isEidosFileUriReference(value)) {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} contains an invalid URI-reference`
        )
      }
      return value
    }
    if (field.type === "multi-select") {
      const parsed =
        typeof value === "string" ? parseEidosFileJson(value) : value
      if (
        !Array.isArray(parsed) ||
        !parsed.every((entry) => typeof entry === "string") ||
        new Set(parsed).size !== parsed.length
      ) {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} must be a unique string array`
        )
      }
      return canonicalizeEidosFileJson(parsed)
    }
    if (field.type === "file") {
      return typeof value === "string"
        ? canonicalizeEidosFileJson(decodeEidosFileValues(value))
        : canonicalizeEidosFileJson(assertEidosFileValues(value))
    }
    if (field.type === "relation") {
      const ids = Array.isArray(value)
        ? value.map(String)
        : decodeEidosFileRelationIds(
            typeof value === "string" ? value : undefined
          )
      const encoded = encodeEidosFileRelationIds(ids)
      const schema = this.allSchema()
      const relation = schema.relations.get(field.id!)
      if (!relation || relation.direction !== "forward") {
        throw new EidosFileError(
          "invalid-value",
          "Inverse Relations are read-only"
        )
      }
      if (relation.cardinality === "one" && ids.length > 1) {
        throw new EidosFileError(
          "invalid-value",
          `${field.name} accepts at most one target`
        )
      }
      if (!allowUnresolvedRelations && ids.length > 0) {
        const target = schema.tables.get(uuid(relation.target_table_id))!
        const placeholders = ids.map(() => "?").join(", ")
        const count =
          this.connection.get<{ count: number }>(
            `SELECT count(*) AS count FROM ${quoteIdentifier(target.physical_name)}
            WHERE "_id" IN (${placeholders})`,
            ids
          )?.count ?? 0
        if (count !== ids.length) {
          throw new EidosFileError(
            "invalid-value",
            `${field.name} contains a missing target Row ID`
          )
        }
      }
      return encoded
    }
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "bigint"
    ) {
      return value
    }
    throw new EidosFileError(
      "invalid-value",
      `Unsupported value for ${field.name}`
    )
  }

  private rowChanges(
    tableId: string,
    row: EidosFileRow,
    allowUnresolvedRelations: boolean,
    createMode?: "ordinary" | "import",
    creationContext?: EidosFileCreationContext
  ): Array<{ field: EidosFileFieldInfo; value: EidosFileSqlPrimitive }> {
    const changes: Array<{
      field: EidosFileFieldInfo
      value: EidosFileSqlPrimitive
    }> = []
    for (const [key, value] of Object.entries(row)) {
      if (key === "_id" || key === "id" || key.endsWith("__display")) continue
      const field = this.fieldByKey(tableId, key)
      if (
        !field.physicalName ||
        field.valueKind === "system" ||
        field.settings?.writable === false ||
        field.settings?.readOnly === true ||
        field.settings?.isSystem === true
      ) {
        throw new EidosFileError(
          "protected-field",
          `Field ${field.name} is read-only`
        )
      }
      changes.push({
        field,
        value: this.normalizeStoredValue(
          field,
          value,
          allowUnresolvedRelations
        ),
      })
    }
    if (createMode) {
      const suppliedFieldIds = new Set(changes.map((change) => change.field.id))
      for (const field of this.listFields(tableId)) {
        if (
          (field.type !== "checkbox" &&
            (createMode !== "ordinary" ||
              !["select", "date", "datetime"].includes(field.type))) ||
          !field.id ||
          !field.physicalName ||
          field.valueKind === "system" ||
          field.settings?.writable === false ||
          field.settings?.readOnly === true ||
          field.settings?.isSystem === true ||
          suppliedFieldIds.has(field.id)
        ) {
          continue
        }
        const defaultValue =
          field.type === "checkbox"
            ? false
            : field.type === "select"
              ? parseEidosFileSelectDefaultOption(field.settings)
              : eidosFileTemporalDefaultValue(
                  field.type,
                  field.settings,
                  this.operationInstant(),
                  creationContext
                )
        if (defaultValue === null) continue
        changes.push({
          field,
          value: this.normalizeStoredValue(
            field,
            defaultValue,
            allowUnresolvedRelations
          ),
        })
      }
    }
    return changes
  }

  private insertRowInTransaction(
    tableId: string,
    row: EidosFileRow,
    allowUnresolvedRelations: boolean,
    applyCreateDefaults: boolean,
    creationContext?: EidosFileCreationContext,
    creationQuery?: EidosFileRowQuery
  ): string {
    const caps = this.tableCapabilities(tableId)
    if (!caps.insert) {
      throw new EidosFileError(
        "table-mutation-not-supported",
        "Virtual table does not support row creation"
      )
    }
    const table = this.getTable(tableId)
    const requestedId = row._id ?? row.id
    const rowId =
      typeof requestedId === "string"
        ? this.assertRowId(tableId, requestedId, "Row ID")
        : this.allocateId()
    const now = this.operationInstant()
    let changes = this.rowChanges(
      tableId,
      row,
      allowUnresolvedRelations,
      applyCreateDefaults ? "ordinary" : "import",
      creationContext
    )
    if (applyCreateDefaults && creationQuery?.filter) {
      const checkFields = (group: EidosFileFilterGroup): void => {
        for (const child of group.children) {
          if (child.type === "group") checkFields(child)
          else this.fieldByKey(tableId, child.field)
        }
      }
      assertEidosFileRowQuery(creationQuery)
      checkFields(creationQuery.filter)
      const fields = this.listFields(tableId)
      const explicit = Object.fromEntries(
        this.rowChanges(tableId, row, allowUnresolvedRelations).map(
          ({ field, value }) => [field.tableColumnName, value]
        )
      )
      const defaults = Object.fromEntries(
        changes.map(({ field, value }) => [field.tableColumnName, value])
      )
      for (const field of fields) {
        if (
          !Object.hasOwn(defaults, field.tableColumnName) &&
          field.nullable === false &&
          ["json_array", "relation"].includes(field.storageCodec)
        )
          defaults[field.tableColumnName] = "[]"
      }
      const inferred = inferEidosFileCreationDefaults(
        this.connection,
        fields,
        this.compatibilityQuery(tableId, creationQuery),
        explicit,
        defaults,
        now,
        (field, value) => this.normalizeStoredValue(field, value, false)
      )
      changes = this.rowChanges(
        tableId,
        { ...inferred, ...row },
        allowUnresolvedRelations,
        "ordinary",
        creationContext
      )
      const supplied = new Set(changes.map(({ field }) => field.id))
      for (const field of fields) {
        if (
          field.nullable === false &&
          field.valueKind === "source" &&
          field.writable !== false &&
          !supplied.has(field.id) &&
          !["file", "multi-select", "checkbox"].includes(field.type)
        )
          throw new EidosFileError(
            "invalid-value",
            `Required Field value is missing: ${field.name}`
          )
      }
    }
    const columns = [
      "_id",
      "_created_at",
      "_updated_at",
      ...changes.map((change) => change.field.physicalName!),
    ]
    const values: EidosFileSqlPrimitive[] = [
      rowId,
      now,
      now,
      ...changes.map((change) => change.value),
    ]
    this.connection.run(
      `INSERT INTO ${quoteIdentifier(table.physicalName ?? table.rawTableName)}
        (${columns.map(quoteIdentifier).join(", ")})
       VALUES (${values.map(() => "?").join(", ")})`,
      values
    )
    return rowId
  }

  private insertImportedRowsInTransaction(
    tableId: string,
    rows: readonly EidosFileRow[]
  ): string[] {
    if (rows.length === 0) return []
    const caps = this.tableCapabilities(tableId)
    if (!caps.insert) {
      throw new EidosFileError(
        "table-mutation-not-supported",
        "Virtual table does not support row creation"
      )
    }
    const table = this.getTable(tableId)
    const fields = this.listFields(tableId)
    const fieldByKey = new Map<string, EidosFileFieldInfo>()
    for (const field of fields) {
      for (const key of [
        field.id,
        field.tableColumnName,
        field.physicalName,
        field.name,
      ]) {
        if (key && !fieldByKey.has(key)) fieldByKey.set(key, field)
      }
    }
    const tableName = table.physicalName ?? table.rawTableName
    const plans = new Map<
      string,
      {
        keys: string[]
        fields: EidosFileFieldInfo[]
        defaultCheckboxCount: number
        sql: string
        parameterSets: EidosFileSqlPrimitive[][]
      }
    >()
    const now = this.operationInstant()
    // The schema is stable during this synchronous batch. Avoid rebuilding it
    // for every row while the surrounding mutation disables the schema cache.
    const validateRowId = this.rowIdValidator(tableId)
    const ids = rows.map((row) => {
      const requestedId = row._id ?? row.id
      const rowId =
        typeof requestedId === "string"
          ? validateRowId(requestedId)
          : this.allocateId()
      const keys = Object.keys(row).filter(
        (key) => key !== "_id" && key !== "id" && !key.endsWith("__display")
      )
      const signature = JSON.stringify(keys)
      let plan = plans.get(signature)
      if (!plan) {
        const plannedFields = keys.map((key) => {
          const field = fieldByKey.get(key)
          if (!field) {
            throw new EidosFileError(
              "field-not-found",
              `Eidos File Field not found: ${key}`
            )
          }
          if (
            !field.physicalName ||
            field.valueKind === "system" ||
            field.settings?.writable === false ||
            field.settings?.readOnly === true ||
            field.settings?.isSystem === true
          ) {
            throw new EidosFileError(
              "protected-field",
              `Field ${field.name} is read-only`
            )
          }
          return field
        })
        const suppliedFieldIds = new Set(plannedFields.map((field) => field.id))
        const defaultCheckboxFields = fields.filter(
          (field) =>
            field.type === "checkbox" &&
            field.physicalName &&
            field.valueKind !== "system" &&
            field.settings?.writable !== false &&
            field.settings?.readOnly !== true &&
            field.settings?.isSystem !== true &&
            !suppliedFieldIds.has(field.id)
        )
        const columns = [
          "_id",
          "_created_at",
          "_updated_at",
          ...plannedFields.map((field) => field.physicalName!),
          ...defaultCheckboxFields.map((field) => field.physicalName!),
        ]
        plan = {
          keys,
          fields: plannedFields,
          defaultCheckboxCount: defaultCheckboxFields.length,
          sql: `INSERT INTO ${quoteIdentifier(tableName)}
            (${columns.map(quoteIdentifier).join(", ")})
           VALUES (${columns.map(() => "?").join(", ")})`,
          parameterSets: [],
        }
        plans.set(signature, plan)
      }
      const values: EidosFileSqlPrimitive[] = [
        rowId,
        now,
        now,
        ...plan.keys.map((key, index) =>
          this.normalizeStoredValue(plan.fields[index]!, row[key], true)
        ),
        ...Array<number>(plan.defaultCheckboxCount).fill(0),
      ]
      plan.parameterSets.push(values)
      return rowId
    })
    for (const plan of plans.values()) {
      if (this.connection.runMany) {
        this.connection.runMany(plan.sql, plan.parameterSets)
      } else {
        for (const values of plan.parameterSets) {
          this.connection.run(plan.sql, values)
        }
      }
    }
    return ids
  }

  insertRow(
    tableId: string,
    row: EidosFileRow,
    creationContext?: EidosFileCreationContext
  ): EidosFileRow {
    if (creationContext !== undefined)
      assertEidosFileCreationContext(creationContext)
    const id = this.mutate(() =>
      this.insertRowInTransaction(tableId, row, true, true, creationContext)
    )
    return this.getRow(tableId, id)!
  }

  insertImportedRow(tableId: string, row: EidosFileRow): EidosFileRow {
    const id = this.mutate(() =>
      this.insertRowInTransaction(tableId, row, true, false)
    )
    return this.getRow(tableId, id)!
  }

  insertImportedRows(tableId: string, rows: EidosFileRow[]): EidosFileRow[] {
    const ids = this.mutate(() =>
      this.insertImportedRowsInTransaction(tableId, rows)
    )
    return ids.map((id) => this.getRow(tableId, id)!)
  }

  /** @internal Appends rows inside a caller-owned import transaction. */
  appendImportedRows(tableId: string, rows: EidosFileRow[]): void {
    this.insertImportedRowsInTransaction(tableId, rows)
  }

  /** @internal Used by the transactional CSV interchange layer. */
  importTable(
    table: CreateEidosFileTableInput,
    rows: EidosFileRow[]
  ): EidosFileTableInfo {
    return this.mutate(() => {
      const created = this.createTable(table)
      this.insertImportedRowsInTransaction(created.id, rows)
      return created
    })
  }

  updateRow(
    tableId: string,
    rowId: string,
    changes: EidosFileRow
  ): EidosFileRow {
    return this.updateRows(tableId, [{ rowId, changes }])[0]!
  }

  updateRows(tableId: string, updates: EidosFileRowUpdate[]): EidosFileRow[] {
    const caps = this.tableCapabilities(tableId)
    if (!caps.update) {
      throw new EidosFileError(
        "table-mutation-not-supported",
        "Virtual table does not support row updates"
      )
    }
    const table = this.getTable(tableId)
    const ids = this.mutate(() => {
      for (const update of updates) {
        const rowId = this.assertRowId(tableId, update.rowId, "Row ID")
        const changes = this.rowChanges(tableId, update.changes, true)
        if (changes.length === 0) continue
        const assignments = [
          ...changes.map(
            (change) => `${quoteIdentifier(change.field.physicalName!)} = ?`
          ),
          `"_updated_at" = ?`,
        ]
        const result = this.connection.run(
          `UPDATE ${quoteIdentifier(table.physicalName ?? table.rawTableName)}
              SET ${assignments.join(", ")} WHERE "_id" = ?`,
          [
            ...changes.map((change) => change.value),
            this.operationInstant(),
            rowId,
          ]
        )
        if (result.changes === 0) {
          throw new EidosFileError(
            "row-not-found",
            `Eidos File Row not found: ${rowId}`
          )
        }
      }
      return updates.map((update) => update.rowId)
    })
    return ids.map((id) => this.getRow(tableId, id)!)
  }

  private rowMutationUndoEntryBytes(entry: RowMutationUndoEntry): number {
    const json = JSON.stringify(entry, (_key, value: unknown) => {
      if (typeof value === "bigint") {
        return { $int64: value.toString() }
      }
      if (value instanceof Uint8Array) {
        return { $blob: Array.from(value) }
      }
      return value
    })
    return new TextEncoder().encode(json).byteLength
  }

  private prepareRowMutationUndo(
    entry: RowMutationUndoEntry
  ): PreparedRowMutationUndoEntry {
    const bytes = this.rowMutationUndoEntryBytes(entry)
    if (bytes > ROW_MUTATION_UNDO_BYTES_MAX) {
      throw new EidosFileError(
        "resource-limit",
        "This deletion is too large to retain for undo"
      )
    }
    const base = `row-undo:${this.allocateId()}`
    let token = base
    let suffix = 1
    while (this.rowMutationUndoEntries.has(token)) {
      token = `${base}:${suffix}`
      suffix += 1
    }
    return { token, retained: { entry, bytes } }
  }

  private deleteRowMutationUndoEntry(token: string): boolean {
    const retained = this.rowMutationUndoEntries.get(token)
    if (!retained) return false
    this.rowMutationUndoEntries.delete(token)
    this.rowMutationUndoBytes = Math.max(
      0,
      this.rowMutationUndoBytes - retained.bytes
    )
    return true
  }

  private clearRowMutationUndoEntries(): void {
    this.rowMutationUndoEntries.clear()
    this.rowMutationUndoBytes = 0
  }

  private commitRowMutationUndo(
    prepared: PreparedRowMutationUndoEntry,
    consumedToken?: string
  ): string {
    if (consumedToken) this.deleteRowMutationUndoEntry(consumedToken)
    this.rowMutationUndoEntries.set(prepared.token, prepared.retained)
    this.rowMutationUndoBytes += prepared.retained.bytes
    while (
      this.rowMutationUndoEntries.size > ROW_MUTATION_UNDO_ENTRIES_MAX ||
      this.rowMutationUndoBytes > ROW_MUTATION_UNDO_BYTES_MAX
    ) {
      // A new edit clears the UI redo stack. Prefer dropping those stale redo
      // tokens before an older undo token that the UI may still expose.
      const redoToken = Array.from(this.rowMutationUndoEntries).find(
        ([token, retained]) =>
          token !== prepared.token && retained.entry.kind === "repeat-delete"
      )?.[0]
      const oldestToken = this.rowMutationUndoEntries.keys().next().value
      const token = redoToken ?? oldestToken
      if (typeof token !== "string" || token === prepared.token) break
      this.deleteRowMutationUndoEntry(token)
    }
    return prepared.token
  }

  private captureRowDeletionUndoState(
    tableId: string,
    rowIds: string[]
  ): RowDeletionUndoState {
    const ids = Array.from(
      new Set(rowIds.map((id) => this.assertRowId(tableId, id, "Row ID")))
    )
    const table = this.getTable(tableId)
    const physicalTable = table.physicalName ?? table.rawTableName
    const rawRows =
      ids.length === 0
        ? []
        : this.connection.query<Record<string, EidosFileSqlPrimitive>>(
            `SELECT * FROM ${quoteIdentifier(physicalTable)} WHERE "_id" IN (${ids.map(() => "?").join(", ")})`,
            ids
          )
    const rawById = new Map(
      rawRows.flatMap((row) =>
        typeof row._id === "string" ? [[row._id, row] as const] : []
      )
    )
    for (const rowId of ids) {
      if (!rawById.has(rowId)) {
        throw new EidosFileError("row-not-found", `Row not found: ${rowId}`)
      }
    }

    const deleteSet = new Set(ids)
    const detachedRelations: DetachedRelationState[] = []
    const schema = this.allSchema()
    for (const [fieldId, relation] of schema.relations) {
      if (
        relation.direction !== "forward" ||
        relation.on_delete !== "detach" ||
        uuid(relation.target_table_id) !== tableId
      ) {
        continue
      }
      const field = Array.from(schema.fieldsByTable.values())
        .flat()
        .find((candidate) => candidate.id === fieldId)
      if (!field?.tableId || !field.physicalName) continue
      const sourceTable = schema.tables.get(field.tableId)
      if (!sourceTable) continue
      const sourceRows = this.connection.query<{
        _id: string
        relation_value: EidosFileSqlPrimitive
      }>(
        `SELECT "_id", ${quoteIdentifier(field.physicalName)} AS relation_value FROM ${quoteIdentifier(sourceTable.physical_name)} ORDER BY "_id" COLLATE BINARY`
      )
      for (const sourceRow of sourceRows) {
        if (field.tableId === tableId && deleteSet.has(sourceRow._id)) continue
        if (typeof sourceRow.relation_value !== "string") {
          throw new EidosFileError(
            "invalid-value",
            `Relation ${fieldId} has a non-text stored value`
          )
        }
        const parsed = parseEidosFileJson(sourceRow.relation_value)
        if (!Array.isArray(parsed)) {
          throw new EidosFileError(
            "invalid-value",
            `Relation ${fieldId} has a non-array stored value`
          )
        }
        if (
          !parsed.some(
            (entry) => typeof entry === "string" && deleteSet.has(entry)
          )
        ) {
          continue
        }
        const survivors = parsed.filter(
          (entry) => typeof entry !== "string" || !deleteSet.has(entry)
        )
        detachedRelations.push({
          tableId: field.tableId,
          physicalTable: sourceTable.physical_name,
          physicalColumn: field.physicalName,
          rowId: sourceRow._id,
          value: sourceRow.relation_value,
          detachedValue: canonicalizeEidosFileJson(survivors),
        })
      }
    }

    const viewRowOrders: DeletedViewRowOrderState[] =
      ids.length > 0 && hasViewRowOrdersTable(this.connection)
        ? this.connection
            .query<{
              view_id: string
              row_id: string
              order_key: string
              updated_at: string
            }>(
              `SELECT o.view_id, o.row_id, o.order_key, o.updated_at
                 FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} o
                 INNER JOIN ${EIDOS_FILE_VIEWS_TABLE} v ON v.id = o.view_id
                WHERE v.table_id = ?
                  AND o.row_id IN (${ids.map(() => "?").join(", ")})
                ORDER BY o.view_id, o.row_id`,
              [tableId, ...ids]
            )
            .map((row) => ({
              viewId: row.view_id,
              rowId: row.row_id,
              orderKey: row.order_key,
              updatedAt: row.updated_at,
            }))
        : []

    return {
      tableId,
      rowIds: ids,
      rows: ids.map((rowId) => ({
        tableId,
        physicalTable,
        row: rawById.get(rowId)!,
      })),
      detachedRelations,
      viewRowOrders,
    }
  }

  private sameUndoPhysicalRow(
    left: Record<string, EidosFileSqlPrimitive>,
    right: Record<string, EidosFileSqlPrimitive>
  ): boolean {
    const leftKeys = Object.keys(left)
      .filter((key) => key !== "_updated_at")
      .sort()
    const rightKeys = Object.keys(right)
      .filter((key) => key !== "_updated_at")
      .sort()
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key, index) =>
          key === rightKeys[index] && sameSqlValue(left[key], right[key]!)
      )
    )
  }

  private assertRepeatRowDeletionApplicable(state: RowDeletionUndoState): void {
    const current = this.captureRowDeletionUndoState(
      state.tableId,
      state.rowIds
    )
    if (
      current.rows.length !== state.rows.length ||
      current.rows.some((entry, index) => {
        const expected = state.rows[index]
        return (
          !expected ||
          entry.physicalTable !== expected.physicalTable ||
          !this.sameUndoPhysicalRow(entry.row, expected.row)
        )
      })
    ) {
      throw new EidosFileError(
        "file-conflict",
        "The restored records changed and cannot be redone"
      )
    }
    const relationKey = (entry: DetachedRelationState) =>
      `${entry.tableId}\u0000${entry.rowId}\u0000${entry.physicalColumn}`
    const expectedRelations = new Map(
      state.detachedRelations.map((entry) => [relationKey(entry), entry])
    )
    if (
      current.detachedRelations.length !== expectedRelations.size ||
      current.detachedRelations.some((entry) => {
        const expected = expectedRelations.get(relationKey(entry))
        return !expected || !sameSqlValue(entry.value, expected.value)
      })
    ) {
      throw new EidosFileError(
        "file-conflict",
        "Related records changed and this deletion cannot be redone"
      )
    }
  }

  private restoreRowDeletionUndoState(
    state: RowDeletionUndoState,
    expectedRevision?: number | bigint
  ): Array<{
    tableId: string
    rowId: string
  }> {
    return this.mutate(() => {
      const table = this.getTable(state.tableId)
      const physicalTable = table.physicalName ?? table.rawTableName
      if (state.rows.some((entry) => entry.physicalTable !== physicalTable)) {
        throw new EidosFileError(
          "stale-revision",
          "The table changed after these rows were deleted"
        )
      }
      if (state.rowIds.length > 0) {
        const existing = this.connection.get<{ count: number }>(
          `SELECT count(*) AS count FROM ${quoteIdentifier(physicalTable)} WHERE "_id" IN (${state.rowIds.map(() => "?").join(", ")})`,
          state.rowIds
        )?.count
        if (Number(existing ?? 0) !== 0) {
          throw new EidosFileError(
            "file-conflict",
            "A deleted Row ID is already in use"
          )
        }
      }
      for (const relation of state.detachedRelations) {
        const current = this.connection.get<{
          value: EidosFileSqlPrimitive
        }>(
          `SELECT ${quoteIdentifier(relation.physicalColumn)} AS value FROM ${quoteIdentifier(relation.physicalTable)} WHERE "_id" = ?`,
          [relation.rowId]
        )
        if (!current || !sameSqlValue(current.value, relation.detachedValue)) {
          throw new EidosFileError(
            "file-conflict",
            `Related Row ${relation.rowId} changed after the deletion`
          )
        }
      }
      const schema = this.allSchema()
      const outgoingRelationColumns = new Set(
        (schema.fieldsByTable.get(state.tableId) ?? []).flatMap((field) => {
          const relation = field.id ? schema.relations.get(field.id) : undefined
          return relation?.direction === "forward" && field.physicalName
            ? [field.physicalName]
            : []
        })
      )

      // Insert every deleted identity first with empty outgoing relations. This
      // lets records that referenced one another be restored without depending
      // on insertion order or weakening the relation safety triggers.
      for (const entry of state.rows) {
        const keys = Object.keys(entry.row)
        const values = keys.map((key) =>
          outgoingRelationColumns.has(key) ? "[]" : entry.row[key]!
        )
        this.connection.run(
          `INSERT INTO ${quoteIdentifier(physicalTable)} (${keys.map(quoteIdentifier).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
          values
        )
      }
      for (const entry of state.rows) {
        const rowId = entry.row._id
        if (typeof rowId !== "string") {
          throw new EidosFileError(
            "invalid-schema",
            "Deleted row state is missing its Row ID"
          )
        }
        const keys = Object.keys(entry.row).filter((key) => key !== "_id")
        if (keys.length > 0) {
          const response = this.connection.run(
            `UPDATE ${quoteIdentifier(physicalTable)} SET ${keys.map((key) => `${quoteIdentifier(key)} = ?`).join(", ")} WHERE "_id" = ?`,
            [
              ...keys.map((key) =>
                key === "_updated_at"
                  ? this.operationInstant()
                  : entry.row[key]!
              ),
              rowId,
            ]
          )
          if (response.changes === 0) {
            throw new EidosFileError(
              "stale-revision",
              `Could not restore Row ${rowId}`
            )
          }
        }
      }
      for (const relation of state.detachedRelations) {
        const response = this.connection.run(
          `UPDATE ${quoteIdentifier(relation.physicalTable)} SET ${quoteIdentifier(relation.physicalColumn)} = ?, "_updated_at" = ? WHERE "_id" = ?`,
          [relation.value, this.operationInstant(), relation.rowId]
        )
        if (response.changes === 0) {
          throw new EidosFileError(
            "stale-revision",
            `Could not restore Relation on Row ${relation.rowId}`
          )
        }
      }
      if (
        state.viewRowOrders.length > 0 &&
        hasViewRowOrdersTable(this.connection)
      ) {
        const existingViews = new Set(
          this.connection
            .query<{ id: string }>(
              `SELECT id FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE table_id = ?`,
              [state.tableId]
            )
            .map((view) => view.id)
        )
        const now = this.operationInstant()
        for (const order of state.viewRowOrders) {
          if (!existingViews.has(order.viewId)) continue
          this.connection.run(
            `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key, updated_at = excluded.updated_at`,
            [order.viewId, order.rowId, order.orderKey, now]
          )
        }
      }
      return [
        ...state.rows.map((entry) => ({
          tableId: entry.tableId,
          rowId: String(entry.row._id),
        })),
        ...state.detachedRelations.map((entry) => ({
          tableId: entry.tableId,
          rowId: entry.rowId,
        })),
      ]
    }, expectedRevision)
  }

  deleteRowsReversible(
    tableId: string,
    rowIds: string[],
    expectedRevision?: number | bigint,
    consumedUndoToken?: string
  ): {
    revision: number | bigint
    deleted: string[]
    affected: Array<{ tableId: string; rowId: string }>
    rowCount: number
    undoToken?: string
  } {
    if (rowIds.length === 0) {
      return {
        revision: this.info().revision ?? 0,
        deleted: [],
        affected: [],
        rowCount: this.countRows(tableId),
      }
    }
    const rowCountBefore = this.countRows(tableId)
    const state = this.captureRowDeletionUndoState(tableId, rowIds)
    const preparedUndo = this.prepareRowMutationUndo({
      kind: "restore-delete",
      state,
    })
    const result = this.mutateRows({
      tableId,
      delete: state.rowIds,
      expectedRevision,
    })
    const undoToken = this.commitRowMutationUndo(
      preparedUndo,
      consumedUndoToken
    )
    return {
      revision: result.revision,
      deleted: result.deleted,
      affected: result.affected ?? [],
      rowCount: rowCountBefore - result.deleted.length,
      undoToken,
    }
  }

  revertRowMutation(
    undoToken: string,
    expectedRevision?: number | bigint
  ): {
    revision: number | bigint
    affected: Array<{ tableId: string; rowId: string }>
    rowCount: number
    undoToken?: string
  } {
    const retained = this.rowMutationUndoEntries.get(undoToken)
    if (!retained) {
      throw new EidosFileError(
        "stale-revision",
        "This row change can no longer be undone"
      )
    }
    const entry = retained.entry
    if (entry.kind === "restore-delete") {
      const rowCount =
        this.countRows(entry.state.tableId) + entry.state.rowIds.length
      const preparedUndo = this.prepareRowMutationUndo({
        kind: "repeat-delete",
        state: entry.state,
      })
      const affected = this.restoreRowDeletionUndoState(
        entry.state,
        expectedRevision
      )
      return {
        revision: this.info().revision ?? 0,
        affected,
        rowCount,
        undoToken: this.commitRowMutationUndo(preparedUndo, undoToken),
      }
    }
    if (entry.kind === "undo-reorder" || entry.kind === "redo-reorder") {
      const undo = entry.kind === "undo-reorder"
      const nextEntry: RowMutationUndoEntry = {
        kind: undo ? "redo-reorder" : "undo-reorder",
        state: entry.state,
      }
      const preparedUndo = this.prepareRowMutationUndo(nextEntry)
      const affected = this.applyViewRowOrderUndoState(
        entry.state,
        undo,
        expectedRevision
      )
      return {
        revision: this.info().revision ?? 0,
        affected,
        rowCount: this.countRows(entry.state.tableId),
        undoToken: this.commitRowMutationUndo(preparedUndo, undoToken),
      }
    }
    this.assertRepeatRowDeletionApplicable(entry.state)
    const result = this.deleteRowsReversible(
      entry.state.tableId,
      entry.state.rowIds,
      expectedRevision,
      undoToken
    )
    return {
      revision: result.revision,
      affected: result.affected,
      rowCount: result.rowCount,
      undoToken: result.undoToken,
    }
  }

  private applyViewRowOrderUndoState(
    state: ViewRowOrderUndoState,
    undo: boolean,
    expectedRevision?: number | bigint
  ): Array<{ tableId: string; rowId: string }> {
    return this.mutate(() => {
      const view = this.connection.get<{ id: string; table_id: string }>(
        `SELECT id, table_id FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE id = ?`,
        [state.viewId]
      )
      if (!view || view.table_id !== state.tableId) {
        throw new EidosFileError(
          "file-conflict",
          "The View changed after this reorder"
        )
      }
      const table = this.connection.get<{ physical_name: string }>(
        `SELECT physical_name FROM ${EIDOS_FILE_TABLES_TABLE} WHERE id = ?`,
        [state.tableId]
      )
      if (!table) {
        throw new EidosFileError(
          "file-conflict",
          "The Table no longer exists for this reorder"
        )
      }
      if (!hasViewRowOrdersTable(this.connection)) {
        throw new EidosFileError(
          "file-conflict",
          "View row order table is unavailable"
        )
      }
      if (state.changes.length > 0) {
        const uniqueRowIds = Array.from(
          new Set(state.changes.map((c) => c.rowId))
        )
        const ph = uniqueRowIds.map(() => "?").join(", ")
        const tableQ = quoteIdentifier(table.physical_name)
        const existingCount = Number(
          this.connection.get<{ cnt: number | bigint }>(
            `SELECT count(*) AS cnt FROM ${tableQ} WHERE "_id" IN (${ph})`,
            uniqueRowIds
          )?.cnt ?? 0
        )
        if (existingCount !== uniqueRowIds.length) {
          throw new EidosFileError(
            "file-conflict",
            "Reordered row no longer exists"
          )
        }
        const currentRows = this.connection.query<{
          row_id: string
          order_key: string
        }>(
          `SELECT row_id, order_key FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE}
            WHERE view_id = ? AND row_id IN (${ph})`,
          [state.viewId, ...uniqueRowIds]
        )
        const currentMap = new Map(
          currentRows.map((row) => [row.row_id, row.order_key])
        )
        for (const change of state.changes) {
          const expectedCurrentKey = undo ? change.afterKey : change.beforeKey
          const actualCurrentKey = currentMap.get(change.rowId) ?? null
          if (actualCurrentKey !== expectedCurrentKey) {
            throw new EidosFileError(
              "file-conflict",
              "View row order changed after this operation"
            )
          }
        }
      }
      const now = this.operationInstant()
      const affected: Array<{ tableId: string; rowId: string }> = []
      for (const change of state.changes) {
        const targetKey = undo ? change.beforeKey : change.afterKey
        if (targetKey === null) {
          this.connection.run(
            `DELETE FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} WHERE view_id = ? AND row_id = ?`,
            [state.viewId, change.rowId]
          )
        } else {
          this.connection.run(
            `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key, updated_at = excluded.updated_at`,
            [state.viewId, change.rowId, targetKey, now]
          )
        }
        affected.push({ tableId: state.tableId, rowId: change.rowId })
      }
      return affected
    }, expectedRevision)
  }

  private assertValidViewRowPlacement(
    placement: EidosFileViewRowPlacement
  ): void {
    if (!placement || typeof placement !== "object") {
      throw new EidosFileError(
        "invalid-value",
        "View row placement must be an object"
      )
    }
    if (placement.position === "start" || placement.position === "end") return
    if (placement.position === "before" || placement.position === "after") {
      assertEidosFileUuid(placement.anchorRowId, "Anchor Row ID")
      return
    }
    throw new EidosFileError(
      "invalid-value",
      "Invalid view row placement position"
    )
  }

  private enableViewRowOrderInTransaction(): void {
    const schema = this.allSchema()
    const tables = Array.from(schema.tables.values()).map((table) => {
      const settings = parseEidosFileJson(table.settings_json) as Record<
        string,
        unknown
      >
      return {
        id: table.id,
        physicalName: table.physical_name,
        isVirtual:
          settings.tableType === "virtual" ||
          typeof settings.vtabModule === "string",
      }
    })
    enableViewRowOrderFeature(this.connection, tables)
  }

  /**
   * Computes and persists manual row order entries inside an open write transaction.
   * Returns the exact undo diff and whether any order row changed.
   */
  private placeViewRowsInTransaction(
    tableId: string,
    viewId: string,
    rowIds: string[],
    placement: EidosFileViewRowPlacement,
    operationInstant: string,
    skipEndIfAlreadyAtTail = false
  ): {
    changed: boolean
    affectedRowIds: string[]
    undoChanges: ViewRowOrderUndoChange[]
  } {
    this.assertValidViewRowPlacement(placement)
    if (rowIds.length === 0) {
      return { changed: false, affectedRowIds: [], undoChanges: [] }
    }
    if (rowIds.length > VIEW_ROW_ORDER_REORDER_ROWS_MAX) {
      throw new EidosFileError(
        "resource-limit",
        `Cannot reorder more than ${VIEW_ROW_ORDER_REORDER_ROWS_MAX} rows at once`
      )
    }
    const table = this.getTable(tableId)
    if (this.isVirtualTable(tableId)) {
      throw new EidosFileError(
        "table-mutation-not-supported",
        "Virtual tables do not support manual view row ordering"
      )
    }
    const view = this.connection.get<{ id: string; table_id: string }>(
      `SELECT id, table_id FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE id = ?`,
      [viewId]
    )
    if (!view) {
      throw new EidosFileError("view-not-found", `View not found: ${viewId}`)
    }
    if (view.table_id !== tableId) {
      throw new EidosFileError(
        "invalid-value",
        `View ${viewId} does not belong to Table ${tableId}`
      )
    }
    const physicalTable = quoteIdentifier(
      table.physicalName ?? table.rawTableName
    )
    const canonicalRowIds = rowIds.map((id) =>
      assertEidosFileUuid(id, "Row ID")
    )
    const moveSet = new Set(canonicalRowIds)
    if (moveSet.size !== canonicalRowIds.length) {
      throw new EidosFileError(
        "invalid-value",
        "Duplicate Row IDs in reorder request"
      )
    }
    const existingRows = new Set(
      this.connection
        .query<{ _id: string }>(
          `SELECT "_id" FROM ${physicalTable} WHERE "_id" IN (${canonicalRowIds.map(() => "?").join(", ")})`,
          canonicalRowIds
        )
        .map((row) => row._id)
    )
    for (const rowId of canonicalRowIds) {
      if (!existingRows.has(rowId)) {
        throw new EidosFileError("row-not-found", `Row not found: ${rowId}`)
      }
    }
    let anchorRowId: string | undefined
    if (placement.position === "before" || placement.position === "after") {
      anchorRowId = assertEidosFileUuid(placement.anchorRowId, "Anchor Row ID")
      if (moveSet.has(anchorRowId)) {
        throw new EidosFileError(
          "invalid-value",
          "Anchor Row ID cannot be one of the moved rows"
        )
      }
      const anchorExists = this.connection.get<{ ok: number }>(
        `SELECT 1 AS ok FROM ${physicalTable} WHERE "_id" = ?`,
        [anchorRowId]
      )
      if (!anchorExists) {
        throw new EidosFileError(
          "row-not-found",
          `Anchor Row not found: ${anchorRowId}`
        )
      }
    }

    // Resolve target gap boundaries among all non-moved rows in the view.
    let lowerEntry: { rowId: string; orderKey: string } | null = null
    let upperEntry: { rowId: string; orderKey: string } | null = null

    if (placement.position === "start") {
      const first = this.scanManualOrderDualStream(tableId, viewId, {
        direction: "asc",
        limit: 1,
        excludeRowIds: moveSet,
      })[0]
      upperEntry = first ?? null
    } else if (placement.position === "end") {
      const last = this.scanManualOrderDualStream(tableId, viewId, {
        direction: "desc",
        limit: 1,
        excludeRowIds: moveSet,
      })[0]
      lowerEntry = last ?? null
      // For newly created rows with placement="end", skip writing an order row
      // ONLY if the new row's baseline key is already strictly greater than the
      // view's actual current tail key (do not assume UUIDv7 monotonicity).
      if (
        skipEndIfAlreadyAtTail &&
        canonicalRowIds.length === 1 &&
        (!lowerEntry ||
          compareBinaryStrings(
            lowerEntry.orderKey,
            baselineViewRowOrderKey(canonicalRowIds[0]!)
          ) < 0)
      ) {
        return { changed: false, affectedRowIds: [], undoChanges: [] }
      }
    } else if (placement.position === "before") {
      const anchorKey = this.effectiveViewRowOrderKey(viewId, anchorRowId!)
      upperEntry = { rowId: anchorRowId!, orderKey: anchorKey }
      const prev = this.scanManualOrderDualStream(tableId, viewId, {
        direction: "desc",
        limit: 1,
        cursor: { orderKey: anchorKey, rowId: anchorRowId! },
        excludeRowIds: moveSet,
      })[0]
      lowerEntry = prev ?? null
    } else {
      const anchorKey = this.effectiveViewRowOrderKey(viewId, anchorRowId!)
      lowerEntry = { rowId: anchorRowId!, orderKey: anchorKey }
      const next = this.scanManualOrderDualStream(tableId, viewId, {
        direction: "asc",
        limit: 1,
        cursor: { orderKey: anchorKey, rowId: anchorRowId! },
        excludeRowIds: moveSet,
      })[0]
      upperEntry = next ?? null
    }

    // Fast no-op detection: check whether moving rows already occupy this exact
    // contiguous slot in the exact requested order.
    if (!skipEndIfAlreadyAtTail) {
      const between = this.scanManualOrderDualStream(tableId, viewId, {
        direction: "asc",
        limit: canonicalRowIds.length + 1,
        cursor: lowerEntry
          ? { orderKey: lowerEntry.orderKey, rowId: lowerEntry.rowId }
          : undefined,
      })
      const slotRows: string[] = []
      for (const entry of between) {
        if (
          upperEntry &&
          entry.rowId === upperEntry.rowId &&
          entry.orderKey === upperEntry.orderKey
        ) {
          break
        }
        slotRows.push(entry.rowId)
      }
      if (
        slotRows.length === canonicalRowIds.length &&
        slotRows.every((id, index) => id === canonicalRowIds[index])
      ) {
        return { changed: false, affectedRowIds: [], undoChanges: [] }
      }
    }

    // Lazily install eidos:view-row-order@1 + table + index + delete triggers.
    this.enableViewRowOrderInTransaction()

    // Try O(k) fast path first within the soft byte threshold.
    const fastKeys = orderKeysBetween(
      lowerEntry?.orderKey ?? null,
      upperEntry?.orderKey ?? null,
      canonicalRowIds.length,
      VIEW_ROW_ORDER_KEY_SOFT_BYTES
    )

    let writes: Array<{ rowId: string; orderKey: string }> | null = null
    if (fastKeys !== null) {
      writes = canonicalRowIds.map((rowId, index) => ({
        rowId,
        orderKey: fastKeys[index]!,
      }))
    } else {
      // Doubling-window local rebalance (handles equal-rank collisions & soft-length overflow).
      const windowSizes = [16, 64, 256, 1024, VIEW_ROW_ORDER_REBALANCE_MAX_ROWS]
      for (const windowCap of windowSizes) {
        const half = Math.max(1, Math.floor(windowCap / 2))
        const leftBatchDesc = lowerEntry
          ? [
              lowerEntry,
              ...this.scanManualOrderDualStream(tableId, viewId, {
                direction: "desc",
                limit: half,
                cursor: {
                  orderKey: lowerEntry.orderKey,
                  rowId: lowerEntry.rowId,
                },
                excludeRowIds: moveSet,
              }),
            ]
          : []
        const rightBatchAsc = upperEntry
          ? [
              upperEntry,
              ...this.scanManualOrderDualStream(tableId, viewId, {
                direction: "asc",
                limit: half,
                cursor: {
                  orderKey: upperEntry.orderKey,
                  rowId: upperEntry.rowId,
                },
                excludeRowIds: moveSet,
              }),
            ]
          : []

        // Find the minimal clean cut on each side where outer boundary key is strictly distinct.
        let leftCount = leftBatchDesc.length
        let outerLower: string | null = null
        if (leftBatchDesc.length > 0) {
          // Ensure we do not split an equal-key group at the outer left edge.
          let cut = leftBatchDesc.length - 1
          while (
            cut > 0 &&
            leftBatchDesc[cut]!.orderKey === leftBatchDesc[cut - 1]!.orderKey
          ) {
            cut -= 1
          }
          if (cut > 0) {
            // leftBatchDesc[cut] serves as the strict outer lower boundary.
            leftCount = cut
            outerLower = leftBatchDesc[cut]!.orderKey
          } else {
            // Either reached the very start of the view, or every row in leftBatchDesc shares one key.
            const beyondLeft = this.scanManualOrderDualStream(tableId, viewId, {
              direction: "desc",
              limit: 1,
              cursor: {
                orderKey: leftBatchDesc[leftBatchDesc.length - 1]!.orderKey,
                rowId: leftBatchDesc[leftBatchDesc.length - 1]!.rowId,
              },
              excludeRowIds: moveSet,
            })[0]
            if (!beyondLeft) {
              outerLower = null
            } else if (
              beyondLeft.orderKey <
              leftBatchDesc[leftBatchDesc.length - 1]!.orderKey
            ) {
              outerLower = beyondLeft.orderKey
            } else {
              // Equal-key group extends beyond this window; expand window!
              continue
            }
          }
        }

        let rightCount = rightBatchAsc.length
        let outerUpper: string | null = null
        if (rightBatchAsc.length > 0) {
          let cut = rightBatchAsc.length - 1
          while (
            cut > 0 &&
            rightBatchAsc[cut]!.orderKey === rightBatchAsc[cut - 1]!.orderKey
          ) {
            cut -= 1
          }
          if (cut > 0) {
            rightCount = cut
            outerUpper = rightBatchAsc[cut]!.orderKey
          } else {
            const beyondRight = this.scanManualOrderDualStream(
              tableId,
              viewId,
              {
                direction: "asc",
                limit: 1,
                cursor: {
                  orderKey: rightBatchAsc[rightBatchAsc.length - 1]!.orderKey,
                  rowId: rightBatchAsc[rightBatchAsc.length - 1]!.rowId,
                },
                excludeRowIds: moveSet,
              }
            )[0]
            if (!beyondRight) {
              outerUpper = null
            } else if (
              beyondRight.orderKey >
              rightBatchAsc[rightBatchAsc.length - 1]!.orderKey
            ) {
              outerUpper = beyondRight.orderKey
            } else {
              continue
            }
          }
        }

        const leftRows = leftBatchDesc
          .slice(0, leftCount)
          .reverse()
          .map((entry) => entry.rowId)
        const rightRows = rightBatchAsc
          .slice(0, rightCount)
          .map((entry) => entry.rowId)
        const combined = [...leftRows, ...canonicalRowIds, ...rightRows]
        if (combined.length > VIEW_ROW_ORDER_REBALANCE_MAX_ROWS) {
          break
        }
        const byteCap =
          windowCap === VIEW_ROW_ORDER_REBALANCE_MAX_ROWS
            ? VIEW_ROW_ORDER_KEY_MAX_BYTES
            : VIEW_ROW_ORDER_KEY_SOFT_BYTES
        const rebalanced = orderKeysBetween(
          outerLower,
          outerUpper,
          combined.length,
          byteCap
        )
        if (rebalanced !== null) {
          writes = combined.map((rowId, index) => ({
            rowId,
            orderKey: rebalanced[index]!,
          }))
          break
        }
      }
      if (!writes) {
        throw new EidosFileError(
          "resource-limit",
          "View row order rebalance exceeded maximum window or key byte limit"
        )
      }
    }

    const writeIds = writes.map((entry) => entry.rowId)
    const priorRows = new Map(
      this.connection
        .query<{ row_id: string; order_key: string; updated_at: string }>(
          `SELECT row_id, order_key, updated_at
             FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE}
            WHERE view_id = ? AND row_id IN (${writeIds.map(() => "?").join(", ")})`,
          [viewId, ...writeIds]
        )
        .map((row) => [row.row_id, row] as const)
    )

    const undoChanges: ViewRowOrderUndoChange[] = []
    for (const entry of writes) {
      const prior = priorRows.get(entry.rowId)
      this.connection.run(
        `INSERT INTO ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE} (view_id, row_id, order_key, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key, updated_at = excluded.updated_at`,
        [viewId, entry.rowId, entry.orderKey, operationInstant]
      )
      undoChanges.push({
        rowId: entry.rowId,
        beforeKey: prior?.order_key ?? null,
        beforeUpdatedAt: prior?.updated_at ?? null,
        afterKey: entry.orderKey,
        afterUpdatedAt: operationInstant,
      })
    }

    return {
      changed: true,
      affectedRowIds: writeIds,
      undoChanges,
    }
  }

  reorderViewRows(input: {
    viewId: string
    rowIds: string[]
    placement: EidosFileViewRowPlacement
    expectedRevision?: number | bigint
  }): {
    tableId: string
    viewId: string
    revision: number | bigint
    changed: boolean
    affectedRowIds: string[]
    undoToken?: string
  } {
    const viewId = assertEidosFileUuid(input.viewId, "View ID")
    const view = this.connection.get<{ id: string; table_id: string }>(
      `SELECT id, table_id FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE id = ?`,
      [viewId]
    )
    if (!view) {
      throw new EidosFileError("view-not-found", `View not found: ${viewId}`)
    }
    const tableId = view.table_id
    let undoChanges: ViewRowOrderUndoChange[] = []
    let changed = false
    let affectedRowIds: string[] = []
    const revision = this.mutate(() => {
      const operationInstant = this.operationInstant()
      const outcome = this.placeViewRowsInTransaction(
        tableId,
        viewId,
        input.rowIds,
        input.placement,
        operationInstant,
        false
      )
      changed = outcome.changed
      affectedRowIds = outcome.affectedRowIds
      undoChanges = outcome.undoChanges
      return outcome.changed
    }, input.expectedRevision)
    let undoToken: string | undefined
    if (changed && undoChanges.length > 0) {
      const prepared = this.prepareRowMutationUndo({
        kind: "undo-reorder",
        state: {
          tableId,
          viewId,
          changes: undoChanges,
        },
      })
      undoToken = this.commitRowMutationUndo(prepared)
    }
    return {
      tableId,
      viewId,
      revision:
        this.info().revision ?? (typeof revision === "boolean" ? 0 : revision),
      changed,
      affectedRowIds,
      ...(undoToken ? { undoToken } : {}),
    }
  }

  deleteRow(tableId: string, rowId: string): boolean {
    return this.deleteRows(tableId, [rowId]).length === 1
  }

  deleteRows(tableId: string, rowIds: string[]): string[] {
    if (rowIds.length === 0) return []
    const ids = Array.from(
      new Set(rowIds.map((id) => this.assertRowId(tableId, id, "Row ID")))
    )
    if (ids.length > 500) {
      throw new EidosFileError(
        "resource-limit",
        "deleteRows accepts at most 500 Row IDs"
      )
    }
    return this.mutateRows({ tableId, delete: ids }).deleted
  }

  private rowIdsForRanges(
    tableId: string,
    ranges: EidosFileRowRange[],
    query: EidosFileRowQuery
  ): string[] {
    const rowIdField = this.listFields(tableId).find(
      (field) => field.type === "row-id"
    )!
    return ranges.flatMap((range) => {
      const start = Math.max(0, Math.trunc(range.startIndex))
      const end = Math.max(start, Math.trunc(range.endIndex))
      if (end === start) return []
      return this.getRowPage(tableId, start, end - start, query).rows.flatMap(
        (row) => {
          const id = row[rowIdField.tableColumnName]
          return typeof id === "string" ? [id] : []
        }
      )
    })
  }

  deleteRowRanges(
    tableId: string,
    ranges: EidosFileRowRange[],
    query: EidosFileRowQuery = {}
  ): number {
    const ids = this.rowIdsForRanges(tableId, ranges, query)
    return this.deleteRows(tableId, ids).length
  }

  deleteRowRangesReversible(
    tableId: string,
    ranges: EidosFileRowRange[],
    query: EidosFileRowQuery = {}
  ) {
    return this.deleteRowsReversible(
      tableId,
      this.rowIdsForRanges(tableId, ranges, query)
    )
  }

  previewFormula(
    tableId: string,
    input: EidosFileFormulaPreviewInput
  ): EidosFileFormulaPreview {
    const fields = this.listFields(tableId)
    const draft: EidosFileFieldInfo = {
      id: this.allocateId(),
      tableId,
      name: input.name,
      type: "formula",
      tableName: this.getTable(tableId).rawTableName,
      tableColumnName: input.columnName,
      physicalName: null,
      isRecordLabel: false,
      position: fields.length,
      settings: {},
      property: { formula: input.formula, displayType: input.displayType },
      storageCodec: "scalar",
      valueKind: "derived",
      isHidden: false,
      isDerived: true,
      sourceTableColumnName: null,
      dependsOn: null,
    }
    const compiled = compileEidosFileFormula(draft, fields)
    const schema = this.allSchema()
    const scope: FormulaSqlScope = {}
    const expression = compileEidosFileFormulaSource(
      input.formula,
      fields,
      (dependency) => {
        if (dependency.valueStatus === "unsupported-formula")
          throw new EidosFileError(
            "unsupported-feature",
            `Field ${dependency.name} requires a newer Eidos version`
          )
        return this.fieldExpression(dependency, "base", schema, scope)
      },
      input.displayType
    ).expression
    if (compiled.usesToday) scope.usesToday = true
    const sampleExpression = canonicalTemporalProjection(
      expression,
      input.displayType
    )
    const table = this.getTable(tableId)
    const label = fields.find((field) => field.isRecordLabel)!
    const labelExpression = this.fieldExpression(label, "base", schema, scope)
    const previewRowIds =
      input.rowIds === undefined
        ? undefined
        : Array.from(
            new Set(
              input.rowIds.map((rowId) =>
                this.assertRowId(tableId, rowId, "Formula preview Row ID")
              )
            )
          ).slice(0, 100)
    const rowFilter =
      previewRowIds === undefined
        ? ""
        : previewRowIds.length === 0
          ? "WHERE 0"
          : `WHERE base."_id" IN (${previewRowIds.map(() => "?").join(", ")})`
    const samples = this.connection.query<{
      row_id: string
      title: EidosFileSqlPrimitive
      value: EidosFileSqlPrimitive
    }>(
      `${scope.usesToday ? `WITH ${formulaCalendarBinding} ` : ""}SELECT base."_id" AS row_id,
              ${labelExpression} AS title,
              ${sampleExpression} AS value
         FROM ${quoteIdentifier(table.physicalName ?? table.rawTableName)} base
        ${rowFilter}
        ORDER BY base."_id" LIMIT ${previewRowIds?.length || 5}`,
      [...this.formulaCalendarParams(scope), ...(previewRowIds ?? [])]
    )
    return {
      expression,
      dependencies: compiled.dependencyFieldIds.map((id) => {
        const field = fields.find((candidate) => candidate.id === id)!
        return { name: field.name, columnName: field.tableColumnName }
      }),
      samples: samples.map((sample) => ({
        rowId: sample.row_id,
        title: sample.title === null ? null : String(sample.title),
        value: rowValue(sample.value),
      })),
    }
  }

  optimizeViewQueries(): void {
    const indexedFields = new Set<string>()
    const calendars = this.connection.query<
      Pick<ViewRow, "table_id" | "layout_json">
    >(
      `SELECT table_id, layout_json FROM ${EIDOS_FILE_VIEWS_TABLE} WHERE type = 'calendar' ORDER BY table_id`
    )
    const byTable = new Map<string, string[]>()
    for (const row of calendars) {
      const dateField = jsonObject(row.layout_json).dateField
      if (typeof dateField !== "string") continue
      const tableId = uuid(row.table_id)
      const keys = byTable.get(tableId)
      if (keys) keys.push(dateField)
      else byTable.set(tableId, [dateField])
    }
    for (const [tableId, keys] of byTable) {
      // Virtual tables own their query planning and cannot accept SQLite indexes.
      if (this.isVirtualTable(tableId)) continue
      const table = this.tableRow(tableId)
      const fields = this.listFields(tableId)
      for (const dateField of keys) {
        const field = fields.find(
          (candidate) =>
            candidate.id === dateField ||
            candidate.tableColumnName === dateField
        )
        if (
          !field?.id ||
          !field.physicalName ||
          field.isDerived ||
          field.storageCodec !== "scalar" ||
          !["date", "datetime", "created-time", "last-edited-time"].includes(
            field.type
          ) ||
          indexedFields.has(field.id)
        ) {
          continue
        }
        indexedFields.add(field.id)
        const indexName = `idx_eidos_calendar_${field.id.replace(/-/g, "")}`
        this.connection.exec(
          `CREATE INDEX IF NOT EXISTS ${quoteIdentifier(indexName)}
             ON ${quoteIdentifier(table.physical_name)}
                (${quoteIdentifier(field.physicalName)} COLLATE BINARY)`
        )
      }
    }
  }

  schema(tableId?: string) {
    const tables = tableId ? [this.getTable(tableId)] : this.listTables()
    return tables.map((table) => ({
      table,
      fields: this.listFields(table.id),
      views: this.listViews(table.id),
    }))
  }

  mutateSchema(
    operations: EidosFileSchemaMutation[],
    expectedRevision?: number | bigint
  ): { revision: number | bigint; results: unknown[] } {
    if (operations.length === 0) {
      throw new EidosFileError(
        "invalid-value",
        "mutateSchema requires at least one operation"
      )
    }
    const results = this.mutate(
      () =>
        operations.map((operation) => {
          switch (operation.type) {
            case "create-table":
              return this.createTable(operation.table)
            case "update-table":
              return this.updateTable(operation.tableId, operation.changes)
            case "delete-table":
              return this.deleteTable(operation.tableId)
            case "add-field":
              return this.addField(operation.tableId, operation.field)
            case "update-field":
              return this.updateField(
                operation.tableId,
                operation.fieldId,
                operation.changes
              )
            case "delete-field":
              return this.deleteField(operation.tableId, operation.fieldId)
            case "create-view":
              return this.createView(operation.tableId, operation.view)
            case "update-view":
              return this.updateView(operation.viewId, operation.changes)
            case "delete-view":
              return this.deleteView(operation.viewId)
          }
        }),
      expectedRevision
    )
    return { revision: this.info().revision ?? 0, results }
  }

  private logicalMutationFields(
    tableId: string,
    fields: Record<string, EidosFileLogicalValue>,
    id?: string
  ): EidosFileRow {
    const row: Record<string, EidosFileLogicalValue> = id ? { _id: id } : {}
    for (const [fieldId, value] of Object.entries(fields)) {
      const field = this.fieldByKey(tableId, fieldId)
      if (
        field.isDerived ||
        (field.valueKind === "system" && field.type !== "row-id") ||
        field.settings?.writable === false ||
        field.settings?.readOnly === true ||
        field.settings?.isSystem === true
      ) {
        throw new EidosFileError(
          "invalid-value",
          `Field ${field.name} is read-only`
        )
      }
      row[field.id!] = value
    }
    return row as unknown as EidosFileRow
  }

  /**
   * Appends catalog options for Select/Multi-select values that name no
   * configured option yet. Runs inside the row-mutation transaction, so a
   * value and its new option commit or roll back together. Existing
   * options are preserved verbatim; new options take the first unused
   * palette color (gray first), matching the editors.
   */
  private createMissingSelectOptions(
    tableId: string,
    candidates: Map<string, string[]>
  ): void {
    if (candidates.size === 0 || this.isVirtualTable(tableId)) return
    const palette = [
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
    ]
    for (const [fieldId, names] of candidates) {
      const field = this.fieldByKey(tableId, fieldId)
      if (
        (field.type !== "select" && field.type !== "multi-select") ||
        !field.physicalName ||
        field.systemRole
      ) {
        continue
      }
      const settings: Record<string, unknown> = {
        ...(field.settings ?? field.property ?? {}),
      }
      if (settings.options !== undefined && !Array.isArray(settings.options)) {
        throw new EidosFileError(
          "invalid-schema",
          `Select Field ${field.name} settings.options must be an array`
        )
      }
      const rawOptions = (settings.options ?? []) as unknown[]
      const known = new Set<string>()
      const usedColors = new Set<string>()
      for (const option of rawOptions) {
        if (typeof option !== "object" || option === null) continue
        const record = option as Record<string, unknown>
        if (typeof record.name === "string") known.add(record.name)
        if (typeof record.color === "string") usedColors.add(record.color)
      }
      const missing = names.filter((name) => {
        if (name === "" || known.has(name)) return false
        known.add(name)
        return true
      })
      if (missing.length === 0) continue
      // Re-read the persisted settings before writing: a corrupted
      // non-object settings_json surfaces as {} through jsonObject above,
      // and rewriting it would silently destroy the stored value.
      const persisted = this.connection.get<{ settings_json: string }>(
        `SELECT settings_json FROM ${EIDOS_FILE_FIELDS_TABLE} WHERE id = ?`,
        [fieldId]
      )
      let persistedSettings: unknown
      try {
        persistedSettings = persisted
          ? parseEidosFileJson(persisted.settings_json)
          : null
      } catch {
        throw new EidosFileError(
          "invalid-schema",
          `Select Field ${field.name} settings must be a JSON object`
        )
      }
      if (
        !persistedSettings ||
        typeof persistedSettings !== "object" ||
        Array.isArray(persistedSettings)
      ) {
        throw new EidosFileError(
          "invalid-schema",
          `Select Field ${field.name} settings must be a JSON object`
        )
      }
      Object.assign(settings, persistedSettings)
      let slots = rawOptions.length
      const created = missing.map((name) => {
        const color =
          palette.find((candidate) => !usedColors.has(candidate)) ??
          palette[slots % palette.length]!
        usedColors.add(color)
        slots += 1
        return { name, color }
      })
      settings.options = [...rawOptions, ...created]
      this.connection.run(
        `UPDATE ${EIDOS_FILE_FIELDS_TABLE}
            SET settings_json = ?, updated_at = ?
          WHERE id = ?`,
        [canonicalizeEidosFileJson(settings), this.operationInstant(), fieldId]
      )
      this.schemaCache = undefined
    }
  }

  mutateRows(
    input: EidosFileRowsMutation,
    returningFields?: string[]
  ): {
    revision: number | bigint
    rows: EidosFileLogicalRow[]
    deleted: string[]
    /** @internal Exact Runtime affected-row composition, including detach. */
    affected?: Array<{ tableId: string; rowId: string }>
  } {
    if (input.creationContext !== undefined)
      assertEidosFileCreationContext(input.creationContext)
    const operationCount =
      (input.insert?.length ?? 0) +
      (input.update?.length ?? 0) +
      (input.delete?.length ?? 0)
    if (operationCount === 0) {
      throw new EidosFileError(
        "invalid-value",
        "mutateRows requires at least one operation"
      )
    }
    if (operationCount > 500) {
      throw new EidosFileError(
        "resource-limit",
        "mutateRows accepts at most 500 row operations per atomic batch"
      )
    }
    const caps = this.tableCapabilities(input.tableId)
    if (input.insert?.length && !caps.insert) {
      throw new EidosFileError(
        "table-mutation-not-supported",
        "Virtual table does not support row creation"
      )
    }
    if (input.delete?.length && !caps.delete) {
      throw new EidosFileError(
        "table-mutation-not-supported",
        "Virtual table does not support row deletion"
      )
    }
    if (input.update?.length && !caps.update) {
      throw new EidosFileError(
        "table-mutation-not-supported",
        "Virtual table does not support row updates"
      )
    }
    const table = this.getTable(input.tableId)
    const result = this.mutate(() => {
      const operationInstant = this.operationInstant()
      const deleteIds = (input.delete ?? []).map((id) =>
        this.assertRowId(input.tableId, id, "Row ID")
      )
      const deleteSet = new Set(deleteIds)
      if (deleteSet.size !== deleteIds.length) {
        throw new EidosFileError(
          "invalid-value",
          "A Row ID may occur only once in one mutation"
        )
      }
      for (const rowId of deleteIds) {
        const exists = this.connection.get<{ present: number }>(
          `SELECT 1 AS present FROM ${quoteIdentifier(table.physicalName ?? table.rawTableName)} WHERE "_id" = ?`,
          [rowId]
        )
        if (!exists) {
          throw new EidosFileError("row-not-found", `Row not found: ${rowId}`)
        }
      }

      const preparedUpdates = (input.update ?? []).map((update) => {
        const rowId = this.assertRowId(input.tableId, update.id, "Row ID")
        const requestedChanges = this.rowChanges(
          input.tableId,
          this.logicalMutationFields(input.tableId, update.fields),
          false
        )
        const current = this.connection.get<
          Record<string, EidosFileSqlPrimitive>
        >(
          `SELECT * FROM ${quoteIdentifier(table.physicalName ?? table.rawTableName)} WHERE "_id" = ?`,
          [rowId]
        )
        if (!current) {
          throw new EidosFileError("row-not-found", `Row not found: ${rowId}`)
        }
        const changes = requestedChanges.filter(
          (change) =>
            !sameSqlValue(current[change.field.physicalName!], change.value)
        )
        return { rowId, requestedChanges, changes }
      })

      type DetachAction = {
        tableId: string
        physicalTable: string
        physicalColumn: string
        rowId: string
        value: string
      }
      const detachActions: DetachAction[] = []
      if (deleteSet.size > 0) {
        const schema = this.allSchema()
        const proposedRelationValues = new Map<string, EidosFileSqlPrimitive>()
        for (const update of preparedUpdates) {
          for (const change of update.requestedChanges) {
            if (change.field.type === "relation") {
              proposedRelationValues.set(
                `${update.rowId}\u0000${change.field.id}`,
                change.value
              )
            }
          }
        }
        for (const [fieldId, relation] of schema.relations) {
          if (
            relation.direction !== "forward" ||
            uuid(relation.target_table_id) !== input.tableId ||
            relation.on_delete === "preserve"
          ) {
            continue
          }
          const field = Array.from(schema.fieldsByTable.values())
            .flat()
            .find((candidate) => candidate.id === fieldId)
          if (!field?.tableId || !field.physicalName) continue
          const sourceTable = schema.tables.get(field.tableId)
          if (!sourceTable) continue
          const sourceRows = this.connection.query<{
            _id: string
            relation_value: string
          }>(
            `SELECT "_id", ${quoteIdentifier(field.physicalName)} AS relation_value FROM ${quoteIdentifier(sourceTable.physical_name)} ORDER BY "_id" COLLATE BINARY`
          )
          for (const sourceRow of sourceRows) {
            if (
              field.tableId === input.tableId &&
              deleteSet.has(sourceRow._id)
            ) {
              continue
            }
            const proposed = proposedRelationValues.get(
              `${sourceRow._id}\u0000${fieldId}`
            )
            const raw = proposed ?? sourceRow.relation_value
            if (typeof raw !== "string") {
              throw new EidosFileError(
                "invalid-value",
                `Relation ${fieldId} has a non-text stored value`
              )
            }
            const parsed = parseEidosFileJson(raw)
            if (!Array.isArray(parsed)) {
              throw new EidosFileError(
                "invalid-value",
                `Relation ${fieldId} has a non-array stored value`
              )
            }
            const referenced = parsed.some(
              (entry) => typeof entry === "string" && deleteSet.has(entry)
            )
            if (!referenced) continue
            if (relation.on_delete === "restrict") {
              throw new EidosFileError(
                "constraint-conflict",
                `Relation ${fieldId} restricts deletion of a referenced Row`
              )
            }
            const survivors = parsed.filter(
              (entry) => typeof entry !== "string" || !deleteSet.has(entry)
            )
            detachActions.push({
              tableId: field.tableId,
              physicalTable: sourceTable.physical_name,
              physicalColumn: field.physicalName,
              rowId: sourceRow._id,
              value: canonicalizeEidosFileJson(survivors),
            })
          }
        }
      }

      // Implicit Select catalogs: collect every option name the inserts
      // and updates are about to write (creates first, then updates, in
      // both Runtime implementations), then persist still-missing options
      // before any row is touched (same transaction). Names accumulate in
      // place per Field so a large batch stays linear.
      const optionCandidates = new Map<string, string[]>()
      const collectOptionName = (fieldId: string, name: string) => {
        // Empty names never create an option and must not trigger
        // catalog validation (e.g. malformed non-array options).
        if (name === "") return
        let existing = optionCandidates.get(fieldId)
        if (!existing) {
          existing = []
          optionCandidates.set(fieldId, existing)
        }
        existing.push(name)
      }
      const collectOptionNames = (
        fieldId: string,
        value: unknown,
        type: string
      ) => {
        if (type === "select" && typeof value === "string") {
          collectOptionName(fieldId, value)
        } else if (type === "multi-select") {
          const entries =
            typeof value === "string" ? parseEidosFileJson(value) : value
          if (Array.isArray(entries)) {
            for (const entry of entries) {
              if (typeof entry === "string") collectOptionName(fieldId, entry)
            }
          }
        }
      }
      const insertFields = (input.insert ?? []).map((row) =>
        this.logicalMutationFields(input.tableId, row.fields, row.id)
      )
      for (const logical of insertFields) {
        for (const [fieldId, value] of Object.entries(logical)) {
          if (fieldId === "_id") continue
          const field = this.fieldByKey(input.tableId, fieldId)
          collectOptionNames(fieldId, value, field.type)
        }
      }
      for (const update of preparedUpdates) {
        for (const change of update.requestedChanges) {
          collectOptionNames(change.field.id!, change.value, change.field.type)
        }
      }
      this.createMissingSelectOptions(input.tableId, optionCandidates)

      const inserted = (input.insert ?? []).map((row, index) => {
        const createdId = this.insertRowInTransaction(
          input.tableId,
          insertFields[index]!,
          false,
          true,
          input.creationContext,
          input.creationQuery
        )
        if (row.placement) {
          this.placeViewRowsInTransaction(
            input.tableId,
            assertEidosFileUuid(row.placement.viewId, "View ID"),
            [createdId],
            row.placement,
            operationInstant,
            row.placement.position === "end"
          )
        }
        return createdId
      })
      const changedUpdates: string[] = []
      for (const { rowId, changes } of preparedUpdates) {
        if (changes.length === 0) continue
        const response = this.connection.run(
          `UPDATE ${quoteIdentifier(table.physicalName ?? table.rawTableName)}
              SET ${changes.map((change) => `${quoteIdentifier(change.field.physicalName!)} = ?`).join(", ")},
                  "_updated_at" = ?
            WHERE "_id" = ?`,
          [...changes.map((change) => change.value), operationInstant, rowId]
        )
        if (response.changes === 0)
          throw new EidosFileError("row-not-found", `Row not found: ${rowId}`)
        changedUpdates.push(rowId)
      }
      for (const detach of detachActions) {
        const response = this.connection.run(
          `UPDATE ${quoteIdentifier(detach.physicalTable)}
              SET ${quoteIdentifier(detach.physicalColumn)} = ?, "_updated_at" = ?
            WHERE "_id" = ? AND ${quoteIdentifier(detach.physicalColumn)} IS NOT ?`,
          [detach.value, operationInstant, detach.rowId, detach.value]
        )
        if (response.changes === 0) {
          throw new EidosFileError(
            "stale-revision",
            "Relation source changed during composed delete"
          )
        }
      }

      // Deleted source rows are excluded from incoming policy checks. Clearing
      // their outgoing arrays prevents the portable single-row safety triggers
      // from reintroducing order-dependent behavior during the physical delete.
      if (deleteSet.size > 0) {
        const schema = this.allSchema()
        const outgoing = (schema.fieldsByTable.get(input.tableId) ?? []).filter(
          (field) =>
            field.type === "relation" &&
            field.physicalName &&
            schema.relations.get(field.id!)?.direction === "forward"
        )
        for (const field of outgoing) {
          this.connection.run(
            `UPDATE ${quoteIdentifier(table.physicalName ?? table.rawTableName)} SET ${quoteIdentifier(field.physicalName!)} = '[]' WHERE "_id" IN (${deleteIds.map(() => "?").join(",")})`,
            deleteIds
          )
        }
      }
      const deleted: string[] = []
      for (const rowId of deleteIds) {
        const response = this.connection.run(
          `DELETE FROM ${quoteIdentifier(table.physicalName ?? table.rawTableName)} WHERE "_id" = ?`,
          [rowId]
        )
        if (response.changes) deleted.push(rowId)
      }
      return {
        inserted,
        updated: preparedUpdates.map(({ rowId }) => rowId),
        deleted,
        affected: [
          ...inserted.map((rowId) => ({ tableId: input.tableId, rowId })),
          ...changedUpdates.map((rowId) => ({ tableId: input.tableId, rowId })),
          ...deleted.map((rowId) => ({ tableId: input.tableId, rowId })),
          ...detachActions.map(({ tableId, rowId }) => ({ tableId, rowId })),
        ],
      }
    }, input.expectedRevision)
    const requestedIds = [...new Set([...result.inserted, ...result.updated])]
    const queried = this.getLogicalRowsByIds(input.tableId, requestedIds, {
      fields: returningFields,
    })
    const rowsById = new Map(queried.map((row) => [row.id, row]))
    return {
      revision: this.info().revision ?? 0,
      rows: requestedIds.flatMap((id) => {
        const row = rowsById.get(id)
        return row ? [row] : []
      }),
      deleted: result.deleted,
      affected: Array.from(
        new Map(
          result.affected.map((entry) => [
            `${entry.tableId}\u0000${entry.rowId}`,
            entry,
          ])
        ).values()
      ).sort((left, right) =>
        left.tableId === right.tableId
          ? left.rowId < right.rowId
            ? -1
            : left.rowId > right.rowId
              ? 1
              : 0
          : left.tableId < right.tableId
            ? -1
            : 1
      ),
    }
  }
}

function fieldValueTypeForScan(
  field: EidosFileFieldInfo
): string | { kind: "list"; element: string } {
  if (field.systemRole === "row-id") return "row-id"
  if (
    field.systemRole === "created-time" ||
    field.systemRole === "updated-time"
  ) {
    return "datetime"
  }
  const configured = configuredTypeRef(field.property?.valueType)
  if (configured) return configured
  if (field.type === "lookup" && field.property?.aggregate === "values") {
    const display = String(field.property?.displayType ?? "text")
    return {
      kind: "list",
      element:
        display === "file"
          ? "file-entry"
          : display === "relation"
            ? "row-id"
            : display === "multi-select"
              ? "select"
              : display,
    }
  }
  if (field.type === "formula" || field.type === "lookup") {
    const display = String(field.property?.displayType ?? "text")
    return display === "file" ? "file-entry" : display
  }
  return field.type
}
