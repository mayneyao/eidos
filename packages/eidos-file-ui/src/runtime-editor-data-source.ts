import {
  type EidosFileCreationContext,
  EIDOS_FILE_CALENDAR_TIME_ZONE_DATA,
  assertEidosFileValues,
  isEidosFileCalendarPeriodValue,
  isEidosFileCalendarWindowValue,
  hasRetiredEidosFileDateQuery,
  type EidosFileCalendarContext,
  canonicalizeEidosFileJson,
  readEidosFilePluginConfig,
  mergeEidosFilePluginConfig,
  decodeEidosFileMultiSelectValues,
  decodeEidosFileRelationIds,
  eidosFileConversionTargetNullable,
  eidosFileTextMultiSelectChoices,
  eidosFileTypeRefQueryCapabilities,
  parseEidosFileJson,
  parseEidosFileSelectOptions,
  planEidosFileCsvImport,
  prepareEidosFileCsvImport,
  recommendedEidosFileConversionPolicies,
  type AggregateItem,
  type CreateEidosFileFieldInput,
  type CreateEidosFileTableInput,
  type CreateEidosFileViewInput,
  type EidosFileColumnStatConfig,
  type EidosFileColumnStatResult,
  type EidosFileCsvImportOptions,
  type EidosFileCsvImportPlan,
  type EidosFileCsvImportResult,
  type EidosFileFieldInfo,
  type EidosFileActionRow,
  type EidosFileFieldType,
  type EidosFileFieldPlacement,
  type EidosFileFilterGroup,
  type EidosFileFilterOperator,
  type EidosFileFilterRule,
  type EidosFileFormulaPreview,
  type EidosFileFormulaPreviewInput,
  type EidosFileLogicalValue,
  type EidosFileMetadata,
  type EidosFileRow,
  type EidosFileRowGroupCount,
  type EidosFileRowMutationResult,
  type EidosFileRowPage,
  type EidosFileRowPageProjection,
  type EidosFileRowQuery,
  type EidosFileRowRange,
  type EidosFileRowViewPlacement,
  type EidosFileRowsDeleteResult,
  type EidosFileRowsUndoResult,
  type EidosFileSnapshot,
  type EidosFileTableAggregateOptions,
  type EidosFileTableAggregateResult,
  type EidosFileTableInfo,
  type EidosFileTableSnapshot,
  type EidosFileViewRowPlacement,
  type EidosFileViewRowsReorderResult,
  type EidosFileViewInfo,
  type FieldDescriptor,
  type FilterOperand,
  type FilterNode,
  type FormulaDefinition,
  type JsonObject,
  type LogicalValue,
  type LookupDefinition,
  type NewField,
  type ProjectedRow,
  type ProjectionSpec,
  type RecordNeighbors,
  type RelationDefinition,
  type RowPage,
  type RowQuery,
  type RuntimeClient,
  type RuntimeCapabilities,
  type RuntimeLimits,
  type RuntimeSnapshot,
  type SavedViewQuery,
  type SchemaChange,
  type SchemaDescriptor,
  type SchemaLeafChange,
  type SchemaPreflightResult,
  type StoredFieldType,
  type TableDescriptor,
  type TypeRef,
  type UpdateEidosFileFieldInput,
  type UpdateEidosFileTableInput,
  type UpdateEidosFileViewInput,
  type ViewDescriptor,
} from "@eidos.space/eidos-file"

import type { EidosFileEditorDataSource } from "./data-source"
import { eidosFileErrorMessage } from "./eidos-file-error-message"
import {
  EidosFileSchemaImpactRequiredError,
  type EidosFileSchemaImpact,
} from "./schema-impact-confirmation"

interface RowDeletionUndoRuntimeClient extends RuntimeClient {
  mutateRowsWithUndo?(
    request: Parameters<RuntimeClient["mutateRows"]>[0],
    context: Parameters<RuntimeClient["mutateRows"]>[1]
  ): ReturnType<RuntimeClient["mutateRows"]>
  revertRowDeletion?(
    request: { undoToken: string; expectedRevision: string },
    context: Parameters<RuntimeClient["mutateRows"]>[1]
  ): Promise<
    Awaited<ReturnType<RuntimeClient["mutateRows"]>> & { rowCount: string }
  >
}

const DEFAULT_PAGE_SIZE = 250
const MAX_INFERRED_FIELD_OPTIONS = 1_000
let runtimeEditorSourceSequence = 0
const pendingSchemaImpacts = new WeakMap<
  object,
  { changeKey: string; plan: SchemaPreflightResult }
>()

const INFERRED_OPTION_COLORS = [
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

function andRuntimeFilters(
  ...filters: Array<FilterNode | null | undefined>
): FilterNode | undefined {
  const args = filters.filter((filter): filter is FilterNode => Boolean(filter))
  if (args.length === 0) return undefined
  if (args.length === 1) return args[0]
  return { op: "and", args }
}

function runtimeSortBefore(
  fieldId: string,
  direction: "asc" | "desc",
  nulls: "first" | "last",
  value: LogicalValue
): FilterNode | null {
  if (value === null) {
    return nulls === "last" ? { op: "is-not-null", fieldId } : null
  }
  const comparison: FilterNode = {
    op: direction === "asc" ? "lt" : "gt",
    fieldId,
    value: value as FilterOperand,
  }
  return nulls === "first"
    ? { op: "or", args: [{ op: "is-null", fieldId }, comparison] }
    : comparison
}

function runtimeSortEqual(fieldId: string, value: LogicalValue): FilterNode {
  return value === null
    ? { op: "is-null", fieldId }
    : { op: "eq", fieldId, value: value as FilterOperand }
}

function runtimeKeysetBeforeFilter(
  terms: Array<{
    fieldId: string
    direction: "asc" | "desc"
    nulls: "first" | "last"
    value: LogicalValue
  }>
): FilterNode {
  const branches = terms.flatMap((term, index) => {
    const before = runtimeSortBefore(
      term.fieldId,
      term.direction,
      term.nulls,
      term.value
    )
    if (!before) return []
    return [
      andRuntimeFilters(
        ...terms
          .slice(0, index)
          .map((prefix) => runtimeSortEqual(prefix.fieldId, prefix.value)),
        before
      )!,
    ]
  })
  return branches.length === 1 ? branches[0]! : { op: "or", args: branches }
}

function conversionErrorMessage(error: unknown): string {
  const message = eidosFileErrorMessage(error, "Field type conversion failed")
  if (
    /List is not canonical JSON|List must contain only strings/.test(message)
  ) {
    return "Some values are not valid multiple-choice values. Clean up those values and try again."
  }
  if (
    /File value must be valid JSON|File value contains an invalid entry/.test(
      message
    )
  ) {
    return "Existing values cannot be turned into attachments. Create a File field and add the files there instead."
  }
  if (/Text is not the exact inverse binary64 spelling/.test(message)) {
    return "Some values are not valid number text. Use plain numbers such as 0 or 1, without spaces or leading zeroes. Text “true” and “false” cannot be converted to Number."
  }
  if (/Text is not lowercase true or false/.test(message)) {
    return "Some values are not “true” or “false”. Update them before converting to Checkbox."
  }
  if (/Invalid Date value|Invalid Datetime value/.test(message)) {
    return "Some values are not valid dates. Update them before changing this field type."
  }
  if (/Invalid URI-reference/.test(message)) {
    return "Some values are not valid links. Update them before changing this field type."
  }
  if (/Fractional Number requires an Integer rounding policy/.test(message)) {
    return "Rating values must be whole numbers from 0 to 5. Update fractional values and try again."
  }
  return message
}

/**
 * Presents the established rich editor contract over the normative Runtime
 * 1.0 boundary. It owns presentation-shape conversion only: every read and
 * mutation still crosses RuntimeClient and never receives SQL or file bytes.
 */
export class EidosRuntimeEditorDataSource implements EidosFileEditorDataSource {
  private actionUndo = new Map<
    string,
    {
      tableId: string
      row: EidosFileActionRow
      values: Record<string, LogicalValue>
      bytes: number
    }
  >()
  private actionUndoBytes = 0
  // Different calendar consumers can share one Runtime and run concurrently.
  private readonly requestNamespace = ++runtimeEditorSourceSequence
  private sequence = 0
  private runtimeCapabilities: RuntimeCapabilities | null = null
  private runtimeLimits: RuntimeLimits | null = null
  private runtimeSnapshot: RuntimeSnapshot | null = null
  private schema: SchemaDescriptor[] = []
  private tables = new Map<string, TableDescriptor>()
  private fields = new Map<string, FieldDescriptor>()
  private fieldsByTable = new Map<string, FieldDescriptor[]>()
  private views = new Map<string, ViewDescriptor>()
  private cursorCache = new Map<string, Map<number, string | undefined>>()
  private queryReferences = new Map<string, string>()
  constructor(
    readonly runtime: RuntimeClient,
    readonly path: string,
    readonly consumer: {
      calendarQueryVersion?: 2
      calendarWindowVersion?: 1
    } = {}
  ) {}

  get readOnly(): boolean {
    return this.runtimeCapabilities?.mutateRows !== true
  }

  private calendarConsumer(): {
    calendarQueryVersion?: 2
    calendarWindowVersion?: 1
  } {
    return this.consumer.calendarQueryVersion === 2 &&
      this.runtimeCapabilities?.calendarQueryVersion === 2
      ? {
          calendarQueryVersion: 2 as const,
          ...(this.consumer.calendarWindowVersion === 1 &&
          this.runtimeCapabilities.calendarWindowVersion === 1
            ? { calendarWindowVersion: 1 as const }
            : {}),
        }
      : {}
  }

  async initialize(): Promise<EidosFileSnapshot> {
    const negotiation = await this.runtime.negotiate(
      { protocol: "eidos-runtime", versions: ["1.0"] },
      this.context("negotiate")
    )
    this.runtimeCapabilities = negotiation.capabilities
    this.runtimeLimits = negotiation.limits
    return this.getSnapshot()
  }

  async getSnapshot(): Promise<EidosFileSnapshot> {
    const snapshot = await this.runtime.getSnapshot(
      {},
      this.context("snapshot")
    )
    const objects: SchemaDescriptor[] = []
    let cursor: string | undefined
    do {
      const page = await this.runtime.getSchemaPage(
        {
          revision: snapshot.revision,
          ...this.calendarConsumer(),
          limit: 1_000,
          ...(cursor ? { cursor } : {}),
        },
        this.context("schema")
      )
      objects.push(...page.objects)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    this.runtimeSnapshot = snapshot
    this.schema = objects
    this.indexSchema()
    this.cursorCache.clear()
    this.queryReferences.clear()
    return this.hydrateRowCounts(this.editorSnapshot(snapshot))
  }

  async getPage(
    tableId: string,
    offset: number,
    limit: number,
    query: EidosFileRowQuery,
    totalHint?: number,
    cursor?: string,
    projection?: EidosFileRowPageProjection
  ): Promise<EidosFileRowPage> {
    this.assertTable(tableId)
    const fields = this.fieldsByTable.get(tableId) ?? []
    const selected = this.projectionFields(fields, projection)
    const runtimeProjection: ProjectionSpec = {
      fields: selected.map((field) => field.id),
      resolveRelations:
        projection?.includeRelationDisplays !== false
          ? selected
              .filter((field) => field.kind === "relation")
              .map((field) => field.id)
          : [],
    }
    const runtimeQuery = this.runtimeQuery(tableId, query)
    const queryKey = canonicalizeEidosFileJson({
      tableId,
      query: runtimeQuery,
      calendar: this.executionCalendar(query) ?? null,
      projection: runtimeProjection,
      limit,
    })
    const freshRoot = offset === 0 && !cursor
    if (freshRoot)
      this.queryReferences.delete(this.executionKey(tableId, query))
    const cursors =
      (!freshRoot ? this.cursorCache.get(queryKey) : undefined) ??
      new Map([[0, undefined]])
    this.cursorCache.set(queryKey, cursors)
    if (cursor) cursors.set(offset, cursor)
    const pageCursor = cursor ?? cursors.get(offset)
    const page = await this.runtime.queryRows(
      {
        tableId,
        query: runtimeQuery,
        ...this.queryExecution(tableId, query),
        projection: runtimeProjection,
        limit,
        ...(pageCursor ? { cursor: pageCursor } : offset > 0 ? { offset } : {}),
      },
      this.context("rows")
    )
    if (page.referenceInstant)
      this.queryReferences.set(
        this.executionKey(tableId, query),
        page.referenceInstant
      )
    if (page.nextCursor) cursors.set(offset + page.rows.length, page.nextCursor)
    const hasCalendar = (
      node: EidosFileFilterGroup | EidosFileFilterRule
    ): boolean =>
      node.type === "rule"
        ? node.operator === "is-in-calendar-period" ||
          node.operator === "is-in-calendar-window"
        : node.children.some(hasCalendar)
    if (query.filter && hasCalendar(query.filter) && page.total === undefined)
      throw new Error(
        "Runtime calendar pages must include their reference-bound total"
      )
    const total =
      page.total !== undefined
        ? Number(page.total)
        : (totalHint ??
          (await this.countRows(
            tableId,
            runtimeQuery,
            this.queryExecution(tableId, query)
          )))
    const rows = await this.editorRows(
      page,
      selected,
      projection?.includeRelationDisplays !== false,
      this.executionCalendar(query)
    )
    return {
      tableId,
      offset,
      limit,
      total,
      rows,
      ...(page.referenceInstant
        ? { referenceInstant: page.referenceInstant }
        : {}),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    }
  }

  async getPages(
    tableId: string,
    queries: EidosFileRowQuery[],
    limit: number,
    projection?: EidosFileRowPageProjection
  ): Promise<EidosFileRowPage[] | null> {
    const table = this.assertTable(tableId)
    // Stored tables retain indexed, independent queries. Virtual sources benefit
    // from a single scan shared by the batch, without retaining stale file data.
    if (
      !this.runtime.queryRowPages ||
      !this.runtimeCapabilities?.batchRowPages ||
      (table.settings?.tableType !== "virtual" &&
        typeof table.settings?.vtabModule !== "string")
    )
      return null
    const fields = this.fieldsByTable.get(tableId) ?? []
    const execution = queries.map((query) =>
      canonicalizeEidosFileJson({
        calendar: query.calendar ?? null,
        referenceInstant: query.referenceInstant ?? null,
      })
    )
    if (execution.some((value) => value !== execution[0]))
      throw new TypeError(
        "Batch queries must share one calendar execution context"
      )
    const selected = this.projectionFields(fields, projection)
    const pages = await this.runtime
      .queryRowPages(
        {
          tableId,
          queries: queries.map((query) => this.runtimeQuery(tableId, query)),
          ...(queries[0] ? this.queryExecution(tableId, queries[0]) : {}),
          projection: {
            fields: selected.map((field) => field.id),
            resolveRelations:
              projection?.includeRelationDisplays !== false
                ? selected
                    .filter((field) => field.kind === "relation")
                    .map((field) => field.id)
                : [],
          },
          limit,
        },
        this.context("row-pages")
      )
      .catch((error: unknown) => {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "unsupported"
        )
          return null
        throw error
      })
    if (!pages) return null
    pages.forEach((page, index) => {
      if (page.referenceInstant)
        this.queryReferences.set(
          this.executionKey(tableId, queries[index]!),
          page.referenceInstant
        )
    })
    return Promise.all(
      pages.map(async (page) => ({
        tableId,
        offset: 0,
        limit,
        total: Number(page.total),
        ...(page.referenceInstant
          ? { referenceInstant: page.referenceInstant }
          : {}),
        rows: await this.editorRows(
          page,
          selected,
          projection?.includeRelationDisplays !== false
        ),
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      }))
    )
  }

  async getRecordNeighbors(
    tableId: string,
    rowId: string,
    query: EidosFileRowQuery
  ): Promise<RecordNeighbors> {
    this.assertTable(tableId)
    return this.runtime.getRecordNeighbors(
      {
        tableId,
        rowId,
        query: this.runtimeQuery(tableId, query),
        ...this.queryExecution(tableId, query),
      },
      this.context("record-neighbors")
    )
  }

  async getRowIndex(
    tableId: string,
    rowId: string,
    query: EidosFileRowQuery
  ): Promise<number | null> {
    this.assertTable(tableId)
    if (this.runtimeCapabilities?.rowIndex && this.runtime.getRowIndex) {
      const index = await this.runtime.getRowIndex(
        {
          tableId,
          rowId,
          query: this.runtimeQuery(tableId, query),
          ...this.queryExecution(tableId, query),
        },
        this.context("locate-row")
      )
      return index === null ? null : Number(index)
    }
    const fields = this.fieldsByTable.get(tableId) ?? []
    const rowIdField = fields.find((field) => field.systemRole === "row-id")
    if (!rowIdField) throw new Error(`Row ID field not found: ${tableId}`)
    const runtimeQuery = this.runtimeQuery(tableId, query)
    const sort = runtimeQuery.sort ?? []
    const effectiveSort =
      sort.at(-1)?.fieldId === rowIdField.id
        ? sort
        : [
            ...sort,
            {
              fieldId: rowIdField.id,
              direction: "asc" as const,
              nulls: "last" as const,
            },
          ]
    const projectedFieldIds = effectiveSort
      .map((term) => term.fieldId)
      .filter((fieldId) => fieldId !== rowIdField.id)
    const target = await this.runtime.getRowsById(
      {
        tableId,
        ...this.queryExecution(tableId, query),
        rowIds: [rowId],
        projection: {
          fields: projectedFieldIds,
          resolveRelations: [],
        },
      },
      this.context("locate-row-values")
    )
    const targetRow = target.rows[0]
    if (!targetRow) return null
    const values = new Map(
      target.columns.map((column, index) => [
        column.fieldId,
        targetRow.values[index] ?? null,
      ])
    )
    const baseQuery = {
      ...(runtimeQuery.filter ? { filter: runtimeQuery.filter } : {}),
      ...(runtimeQuery.search ? { search: runtimeQuery.search } : {}),
    }
    const membershipFilter = andRuntimeFilters(runtimeQuery.filter, {
      op: "eq",
      fieldId: rowIdField.id,
      value: rowId,
    })
    if (
      (await this.countRows(
        tableId,
        {
          ...baseQuery,
          ...(membershipFilter ? { filter: membershipFilter } : {}),
        },
        this.queryExecution(tableId, query)
      )) === 0
    ) {
      return null
    }

    const before = runtimeKeysetBeforeFilter(
      effectiveSort.map((term) => ({
        fieldId: term.fieldId,
        direction: term.direction,
        nulls: term.nulls ?? "last",
        value:
          term.fieldId === rowIdField.id
            ? rowId
            : (values.get(term.fieldId) ?? null),
      }))
    )
    return this.countRows(
      tableId,
      {
        ...baseQuery,
        filter: andRuntimeFilters(runtimeQuery.filter, before),
      },
      this.queryExecution(tableId, query)
    )
  }

  async getRow(
    tableId: string,
    rowId: string,
    query: EidosFileRowQuery = {}
  ): Promise<EidosFileRow | null> {
    const fields = this.fieldsByTable.get(tableId) ?? []
    const projection = this.projection(fields)
    const batch = await this.runtime.getRowsById(
      {
        tableId,
        rowIds: [rowId],
        projection,
        ...this.queryExecution(tableId, query),
      },
      this.context("row")
    )
    return (await this.editorRows(batch, fields))[0] ?? null
  }

  async getGroupCounts(
    tableId: string,
    fieldId: string,
    query: EidosFileRowQuery
  ): Promise<EidosFileRowGroupCount[]> {
    const field = this.assertField(fieldId, tableId)
    const label =
      (this.fieldsByTable.get(tableId) ?? []).find(
        (candidate) => candidate.id === this.tables.get(tableId)?.labelFieldId
      ) ?? field
    const results: EidosFileRowGroupCount[] = []
    let cursor: string | undefined
    do {
      const page = await this.runtime.groupRows(
        {
          tableId,
          query: this.runtimeQuery(tableId, query),
          ...this.queryExecution(tableId, query),
          groupBy: [fieldId],
          aggregates: [],
          projection: { fields: [label.id], resolveRelations: [] },
          groupLimit: 256,
          rowsPerGroup: 1,
          ...(cursor ? { cursor } : {}),
        },
        this.context("groups")
      )
      results.push(
        ...page.groups.map((group) => ({
          value: this.editorSqlValue(group.key[0] ?? null, field.valueType),
          total: Number(group.count),
        }))
      )
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return results
  }

  async hasNullValues(tableId: string, fieldId: string): Promise<boolean> {
    this.assertField(fieldId, tableId)
    const page = await this.runtime.queryRows(
      {
        tableId,
        query: { filter: { op: "is-null", fieldId } },
        projection: { fields: [fieldId], resolveRelations: [] },
        limit: 1,
        direction: "forward",
      },
      this.context("field-null-values")
    )
    return page.rows.length > 0
  }

  async calculateColumnStats(
    tableId: string,
    configs: EidosFileColumnStatConfig[],
    query: EidosFileRowQuery
  ): Promise<EidosFileColumnStatResult[]> {
    const structuredConfigs = configs.filter((config) =>
      this.requiresStructuredColumnStat(config)
    )
    const aggregateConfigs = configs.filter(
      (config) => !this.requiresStructuredColumnStat(config)
    )
    const results: EidosFileColumnStatResult[] = []
    const items: AggregateItem[] = []
    for (const [index, config] of aggregateConfigs.entries()) {
      if (config.type === "count-all")
        items.push({ key: String(index), op: "count-all" })
      else if (config.type === "count-empty") {
        items.push({ key: `${index}:all`, op: "count-all" })
        items.push({
          key: `${index}:present`,
          op: "count",
          fieldId: config.fieldId,
        })
      } else {
        const operations = {
          "count-non-null": "count",
          "count-distinct": "distinct-count",
          sum: "sum",
          average: "average",
          min: "min",
          max: "max",
        } as const
        items.push({
          key: String(index),
          op: operations[config.type as keyof typeof operations],
          fieldId: config.fieldId,
        })
      }
    }
    if (items.length > 0) {
      const response = await this.runtime.aggregate(
        {
          tableId,
          query: this.runtimeQuery(tableId, query),
          items,
          ...this.queryExecution(tableId, query),
        },
        this.context("aggregate")
      )
      const values = new Map(
        response.results.map((result) => [
          result.key,
          "value" in result ? result.value : null,
        ])
      )
      results.push(
        ...aggregateConfigs.map((config, index) => {
          const value =
            config.type === "count-empty"
              ? Number(values.get(`${index}:all`) ?? 0) -
                Number(values.get(`${index}:present`) ?? 0)
              : (values.get(String(index)) ?? null)
          return { ...config, value: this.statValue(config, value) }
        })
      )
    }
    if (structuredConfigs.length > 0) {
      results.push(
        ...(await this.calculateStructuredColumnStats(
          tableId,
          structuredConfigs,
          query
        ))
      )
    }
    return configs.map(
      (config) =>
        results.find(
          (result) =>
            result.fieldId === config.fieldId && result.type === config.type
        ) ?? { ...config, value: null }
    )
  }

  async aggregateTable(
    tableId: string,
    options: EidosFileTableAggregateOptions,
    query: EidosFileRowQuery
  ): Promise<EidosFileTableAggregateResult> {
    if (
      "aggregateTable" in this.runtime &&
      typeof (this.runtime as any).aggregateTable === "function"
    ) {
      return (this.runtime as any).aggregateTable(tableId, options, query)
    }
    if (options.groupBy?.fieldId && options.metric.op === "count") {
      const groups = await this.getGroupCounts(
        tableId,
        options.groupBy.fieldId,
        query
      )
      const items = groups.map((g) => ({
        key: g.value as any,
        label:
          g.value === null || g.value === undefined || g.value === ""
            ? "(Empty)"
            : String(g.value),
        value: g.total,
      }))
      const totalRecords = groups.reduce((acc, g) => acc + g.total, 0)
      return { items, totalRecords }
    }
    if (!options.groupBy?.fieldId) {
      const statType =
        options.metric.op === "count" ? "count-all" : options.metric.op
      const stats = await this.calculateColumnStats(
        tableId,
        [{ fieldId: options.metric.fieldId ?? "", type: statType as any }],
        query
      )
      const val = Number(stats[0]?.value ?? 0)
      return {
        items: [{ key: null, label: "Total", value: val }],
        totalRecords: val,
      }
    }
    throw new Error("aggregateTable is not supported by runtime")
  }

  async previewFormula(
    tableId: string,
    input: EidosFileFormulaPreviewInput
  ): Promise<EidosFileFormulaPreview> {
    const existing = (this.fieldsByTable.get(tableId) ?? []).find(
      (field) => field.id === input.columnName
    )
    const result = await this.runtime.previewFormula(
      {
        tableId,
        ...this.queryExecution(
          tableId,
          input.calendar ? { calendar: input.calendar } : {}
        ),
        ...(existing
          ? { fieldId: existing.id }
          : { candidateName: input.name }),
        sourceText: input.formula,
        declaredResultType: input.displayType,
        ...(input.rowIds === undefined ? {} : { rowIds: input.rowIds }),
      },
      this.context("formula-preview")
    )
    if (!result.valid) {
      throw new Error(
        result.diagnostics
          .map((diagnostic) => diagnostic.message)
          .filter(Boolean)
          .join("; ") || "Formula is invalid"
      )
    }
    const dependencies = (result.dependencies ?? []).map((id) => {
      const field = this.fields.get(id)
      return { name: field?.name ?? id, columnName: id }
    })
    const table = this.assertTable(tableId)
    const labelField = this.fields.get(table.labelFieldId)
    const previewRows = result.rows ?? []
    const labels =
      labelField && previewRows.length > 0
        ? await this.runtime.getRowsById(
            {
              tableId,
              rowIds: previewRows.map((row) => row.rowId),
              projection: {
                fields: [labelField.id],
                resolveRelations: [],
              },
            },
            this.context("formula-preview-labels")
          )
        : null
    const titleByRow = new Map(
      (labels?.rows ?? []).map((row) => [
        row.id,
        String(row.values[0] ?? row.id),
      ])
    )
    return {
      expression: input.formula,
      dependencies,
      samples: previewRows.map((row) => ({
        rowId: row.rowId,
        title: titleByRow.get(row.rowId) ?? null,
        value: this.editorValue(row.value ?? null, input.displayType),
      })),
    }
  }

  pasteRows(
    tableId: string,
    rows: { rowId?: string; fields: Record<string, EidosFileLogicalValue> }[],
    creationContext?: EidosFileCreationContext,
    creationQuery?: EidosFileRowQuery
  ) {
    return this.writeRows(tableId, rows, creationContext, creationQuery)
  }

  private async writeRows(
    tableId: string,
    rows: { rowId?: string; fields: Record<string, EidosFileLogicalValue> }[],
    creationContext?: EidosFileCreationContext,
    creationQuery?: EidosFileRowQuery,
    placement?: EidosFileRowViewPlacement
  ): Promise<EidosFileRowMutationResult & { createdRowIds: string[] }> {
    if (!rows.length) throw new Error("No records to paste")
    if (
      creationQuery?.filter &&
      this.runtimeCapabilities?.viewCreationDefaultsVersion !== 1
    )
      throw new Error("This Runtime does not support view creation defaults")
    const calendar = this.executionCalendar(creationQuery ?? {})
    const result = await this.runtime.mutateRows(
      {
        tableId,
        ...(calendar ? { calendar } : {}),
        ...(creationQuery?.filter
          ? {
              creationQuery: this.runtimeQuery(tableId, {
                filter: creationQuery.filter,
              }),
            }
          : {}),
        ...(creationContext &&
        this.runtimeCapabilities?.temporalDefaultsVersion === 1
          ? { creationContext }
          : {}),
        expectedRevision: this.revision(),
        ...(rows.length === 1
          ? {
              returning: this.projection(this.fieldsByTable.get(tableId) ?? []),
            }
          : {}),
        changes: rows.map(({ rowId, fields }) => {
          const values = this.runtimeValues(tableId, fields)
          return rowId === undefined
            ? {
                kind: "create",
                clientKey: this.id("row"),
                values,
                ...(placement &&
                this.runtimeCapabilities?.viewRowOrderVersion === 1
                  ? { placement }
                  : {}),
              }
            : { kind: "update", rowId, values }
        }),
      },
      this.context("insert-row")
    )
    this.acceptRevision(result.revision)
    const rowId = rows.at(-1)?.rowId ?? result.created.at(-1)?.rowId
    const row = result.returnedRows?.rows[0]
    const loaded =
      !row && rowId ? await this.getRow(tableId, rowId, creationQuery) : null
    const returned = result.returnedRows
      ? (
          await this.editorRows(
            result.returnedRows,
            this.fieldsByTable.get(tableId) ?? []
          )
        )[0]
      : null
    return {
      ...(await this.rowMutationResult(
        tableId,
        returned ?? loaded ?? { _id: rowId ?? "" },
        result.revision
      )),
      createdRowIds: result.created.map((entry) => entry.rowId),
    }
  }

  insertRow(
    tableId: string,
    fields: Record<string, EidosFileLogicalValue>,
    creationContext?: EidosFileCreationContext,
    creationQuery?: EidosFileRowQuery,
    placement?: EidosFileRowViewPlacement
  ) {
    return this.writeRows(
      tableId,
      [{ fields }],
      creationContext,
      creationQuery,
      placement
    )
  }

  async updateRows(
    tableId: string,
    updates: Parameters<
      NonNullable<EidosFileEditorDataSource["updateRows"]>
    >[1],
    query: EidosFileRowQuery = {}
  ) {
    const rowCount = await this.countRows(tableId, {})
    if (!updates.length)
      return {
        tableId,
        rowCount,
        revision: this.editorRevision(),
        rows: [],
        before: [],
        results: [],
      }
    const fields = this.fieldsByTable.get(tableId) ?? []
    const projection = {
      fields: [
        ...new Set(updates.flatMap((update) => Object.keys(update.fields))),
      ],
      resolveRelations: [],
    }
    const rowIds = updates.map((update) => update.rowId)
    const snapshot = await this.runtime.getRowsById(
      { tableId, rowIds, projection },
      this.context("bulk-edit-before")
    )
    const byId = new Map(
      snapshot.rows.map((row) => [
        row.id,
        this.editorRow(row, snapshot, fields),
      ])
    )
    const before = updates.map(({ rowId, expected }) => {
      const row = byId.get(rowId)
      if (
        !row ||
        Object.entries(expected ?? {}).some(
          ([key, value]) => !Object.is(row[key], value)
        )
      )
        throw new Error(
          "This record changed since the operation; refresh before retrying"
        )
      return row
    })
    const calendar = this.executionCalendar(query)
    const result = await this.runtime.mutateRows(
      {
        tableId,
        expectedRevision: snapshot.revision,
        ...(calendar ? { calendar } : {}),
        returning: this.projection(fields),
        changes: updates.map(({ rowId, fields }) => ({
          kind: "update",
          rowId,
          values: this.runtimeValues(tableId, fields),
        })),
      },
      this.context("bulk-edit")
    )
    this.acceptRevision(result.revision)
    const projected = result.returnedRows
      ? await this.editorRows(result.returnedRows, fields)
      : []
    const returned = new Map(projected.map((row) => [String(row._id), row]))
    const rows = await Promise.all(
      rowIds.map(
        async (rowId) =>
          returned.get(rowId) ??
          (await this.getRow(tableId, rowId, query)) ?? { _id: rowId }
      )
    )
    const results = rows.map((row) => ({
      tableId,
      row,
      rowCount,
      revision: BigInt(result.revision),
    }))
    return {
      tableId,
      rows,
      rowCount,
      revision: BigInt(result.revision),
      before,
      results,
    }
  }

  async reorderViewRows(
    viewId: string,
    rowIds: string[],
    placement: EidosFileViewRowPlacement
  ): Promise<EidosFileViewRowsReorderResult> {
    if (
      this.runtimeCapabilities?.viewRowOrderVersion !== 1 ||
      !this.runtime.reorderViewRows
    ) {
      throw new Error("This Runtime does not support manual view row ordering")
    }
    const result = await this.runtime.reorderViewRows(
      {
        viewId,
        expectedRevision: this.revision(),
        rowIds,
        placement,
      },
      this.context("reorder-view-rows")
    )
    this.acceptRevision(result.revision)
    return {
      tableId: result.tableId,
      viewId: result.viewId,
      revision: BigInt(result.revision),
      changed: result.changed,
      affectedRowIds: result.affectedRowIds,
      ...(result.undoToken ? { undoToken: result.undoToken } : {}),
    }
  }

  async updateRow(
    tableId: string,
    rowId: string,
    fields: Record<string, EidosFileLogicalValue>,
    query: EidosFileRowQuery = {}
  ): Promise<EidosFileRowMutationResult> {
    const projection = this.projection(this.fieldsByTable.get(tableId) ?? [])
    const calendar = this.executionCalendar(query)
    const result = await this.runtime.mutateRows(
      {
        tableId,
        ...(calendar ? { calendar } : {}),
        expectedRevision: this.revision(),
        returning: projection,
        changes: [
          {
            kind: "update",
            rowId,
            values: this.runtimeValues(tableId, fields),
          },
        ],
      },
      this.context("update-row")
    )
    this.acceptRevision(result.revision)
    const projected = result.returnedRows?.rows[0]
    const returned = result.returnedRows
      ? (
          await this.editorRows(
            result.returnedRows,
            this.fieldsByTable.get(tableId) ?? []
          )
        )[0]
      : null
    const row = projected
      ? (returned ?? { _id: rowId })
      : ((await this.getRow(tableId, rowId, query)) ?? { _id: rowId })
    return this.rowMutationResult(tableId, row, result.revision)
  }

  async deleteRows(
    tableId: string,
    rowIds: string[]
  ): Promise<EidosFileRowsDeleteResult> {
    const ids = [...new Set(rowIds)]
    if (ids.length > 500) {
      throw new Error(
        "deleteRows accepts at most 500 Row IDs per atomic operation"
      )
    }
    const rowCountBefore = await this.countRows(tableId, {})
    let undoToken: string | undefined
    if (ids.length > 0) {
      const undoRuntime = this.runtime as RowDeletionUndoRuntimeClient
      const mutateRows =
        undoRuntime.mutateRowsWithUndo?.bind(undoRuntime) ??
        this.runtime.mutateRows.bind(this.runtime)
      const result = await mutateRows(
        {
          tableId,
          expectedRevision: this.revision(),
          changes: ids.map((rowId) => ({ kind: "delete" as const, rowId })),
        },
        this.context("delete-rows")
      )
      this.acceptRevision(result.revision)
      undoToken = result.undoToken
    }
    return {
      tableId,
      deletedCount: ids.length,
      rowCount: Math.max(0, rowCountBefore - ids.length),
      revision: this.editorRevision(),
      ...(undoToken ? { undoToken } : {}),
    }
  }

  async revertRowMutation(
    tableId: string,
    undoToken: string
  ): Promise<EidosFileRowsUndoResult> {
    const undoRuntime = this.runtime as RowDeletionUndoRuntimeClient
    if (!undoRuntime.revertRowDeletion) {
      throw new Error("This Runtime does not support row undo")
    }
    const result = await undoRuntime.revertRowDeletion(
      { undoToken, expectedRevision: this.revision() },
      this.context("revert-row-mutation")
    )
    this.acceptRevision(result.revision)
    return {
      tableId,
      rowCount: Number(result.rowCount),
      revision: this.editorRevision(),
      ...(result.undoToken ? { undoToken: result.undoToken } : {}),
    }
  }

  async deleteRowRanges(
    tableId: string,
    ranges: EidosFileRowRange[],
    query: EidosFileRowQuery
  ): Promise<EidosFileRowsDeleteResult> {
    const ids: string[] = []
    for (const range of ranges) {
      let offset = range.startIndex
      while (offset < range.endIndex) {
        const page = await this.getPage(
          tableId,
          offset,
          Math.min(500, range.endIndex - offset),
          query,
          undefined,
          undefined,
          { columns: [], preservedColumns: ["_id"], fieldLimit: 0 }
        )
        const next = page.rows.flatMap((row) =>
          row._id === null || row._id === undefined ? [] : [String(row._id)]
        )
        ids.push(...next)
        if (next.length === 0) break
        offset += next.length
      }
    }
    return this.deleteRows(tableId, [...new Set(ids)])
  }

  async addField(
    tableId: string,
    field: CreateEidosFileFieldInput,
    placement?: EidosFileFieldPlacement
  ): Promise<EidosFileSnapshot> {
    this.assertTemporalDefaultsSupport(field.property)
    const clientKey = this.id("field")
    const current = this.fieldsByTable.get(tableId) ?? []
    const result = await this.commitSchema({
      kind: "create-field",
      tableId,
      field: this.newField(
        field,
        clientKey,
        String(this.nextPosition(current))
      ),
    })
    const createdId = result.createdObjects.find(
      (entry) =>
        entry.object === "field" &&
        "clientKey" in entry &&
        entry.clientKey === clientKey
    )?.id
    let snapshot = await this.getSnapshot()
    if (placement && createdId) {
      const view = this.views.get(placement.viewId)
      if (view) {
        const order = this.completeVisibleFieldOrder(view, tableId).filter(
          (fieldId) => fieldId !== createdId
        )
        order.splice(
          Math.max(0, Math.min(placement.index, order.length)),
          0,
          createdId
        )
        snapshot = await this.updateView(view.id, {
          orderMap: Object.fromEntries(
            order.map((fieldId, index) => [fieldId, index])
          ),
        })
      }
    }
    return snapshot
  }

  private conversionOptionNames(
    field: FieldDescriptor,
    value: unknown,
    target: EidosFileFieldType
  ): string[] {
    if (value === null || value === undefined || value === "") return []
    if (field.kind === "multi-select") {
      if (Array.isArray(value)) {
        return value.filter(
          (entry): entry is string => typeof entry === "string" && entry !== ""
        )
      }
      return typeof value === "string"
        ? decodeEidosFileMultiSelectValues(value)
        : []
    }
    if (field.kind === "checkbox") {
      return [value === 1 || value === "1" ? "true" : "false"]
    }
    if (field.kind === "file" || field.kind === "relation") return []
    if (value instanceof Uint8Array) return []
    if (target === "multi-select" && field.kind === "text") {
      return eidosFileTextMultiSelectChoices(String(value)).filter(Boolean)
    }
    return [String(value)]
  }

  private async inferredFieldOptions(
    tableId: string,
    field: FieldDescriptor,
    target: EidosFileFieldType
  ): Promise<Array<{ name: string; color: string }>> {
    const aggregate = await this.runtime.aggregate(
      {
        tableId,
        items: [
          {
            key: "values",
            op: "distinct-values",
            fieldId: field.id,
            limit: MAX_INFERRED_FIELD_OPTIONS,
          },
        ],
      },
      this.context("conversion-options")
    )
    const distinctResult = aggregate.results.find(
      (result) => result.key === "values"
    )
    if (!distinctResult || !("values" in distinctResult)) {
      throw new Error("Choice values could not be read")
    }
    if (distinctResult.truncated) {
      throw new Error(
        `This field has more than ${MAX_INFERRED_FIELD_OPTIONS.toLocaleString()} choices. Reduce the number of unique values and try again.`
      )
    }

    const existing = parseEidosFileSelectOptions(field.settings)
    const names = existing.map((option) => option.name)
    const seen = new Set(names)
    const addCandidates = (value: unknown) => {
      const candidates = this.conversionOptionNames(field, value, target)
      for (const name of candidates) {
        if (!name || seen.has(name)) continue
        seen.add(name)
        names.push(name)
        if (names.length > MAX_INFERRED_FIELD_OPTIONS) {
          throw new Error(
            `This field has more than ${MAX_INFERRED_FIELD_OPTIONS.toLocaleString()} choices. Reduce the number of unique values and try again.`
          )
        }
      }
    }
    distinctResult.values.forEach(addCandidates)
    const existingByName = new Map(
      existing.map((option) => [option.name, option.color])
    )
    return names.map((name, index) => ({
      name,
      color:
        existingByName.get(name) ??
        INFERRED_OPTION_COLORS[index % INFERRED_OPTION_COLORS.length]!,
    }))
  }

  private async conversionFieldSettings(
    tableId: string,
    field: FieldDescriptor,
    target: EidosFileFieldType
  ): Promise<JsonObject | undefined> {
    if (target === "rating") return { display: { kind: "rating" } }
    if (target === "select" || target === "multi-select") {
      return {
        options: await this.inferredFieldOptions(tableId, field, target),
      }
    }
    if (
      ["text", "number", "checkbox", "date", "datetime", "url"].includes(target)
    ) {
      return {}
    }
    return undefined
  }

  private async assertRatingValues(
    tableId: string,
    field: FieldDescriptor
  ): Promise<void> {
    let cursor: string | undefined
    do {
      const page = await this.runtime.queryRows(
        {
          tableId,
          query: {},
          projection: { fields: [field.id], resolveRelations: [] },
          limit: DEFAULT_PAGE_SIZE,
          ...(cursor ? { cursor } : {}),
        },
        this.context("conversion-rating-values")
      )
      for (const row of page.rows) {
        const value = row.values[0]
        if (value === null) continue
        if (
          (field.kind === "text" || field.kind === "select") &&
          (typeof value !== "string" || !/^[0-5]$/.test(value))
        ) {
          throw new Error(
            "Rating values must be whole numbers from 0 to 5. Update those values and try again."
          )
        }
        const number = typeof value === "number" ? value : Number(value)
        if (!Number.isFinite(number) || number < 0 || number > 5) {
          throw new Error(
            "Rating values must be between 0 and 5. Update those values and try again."
          )
        }
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor)
  }

  private async fieldUpdatePlan(
    tableId: string,
    fieldId: string,
    changes: UpdateEidosFileFieldInput
  ): Promise<SchemaChange | undefined> {
    this.assertTemporalDefaultsSupport(changes.property)
    const field = this.assertField(fieldId, tableId)
    const leaves: SchemaLeafChange[] = []
    let convertedSettings: JsonObject | undefined
    if (changes.name !== undefined && changes.name !== field.name) {
      leaves.push({ kind: "rename-field", fieldId, name: changes.name })
    }
    if (
      changes.type !== undefined &&
      changes.type !== this.editorFieldType(field)
    ) {
      if (field.kind === "file" || changes.type === "file") {
        throw new Error(
          "File fields cannot be converted. Create a new File field and add attachments there instead."
        )
      }
      if (changes.type === "rating") {
        await this.assertRatingValues(tableId, field)
      }
      const target = changes.type === "rating" ? "integer" : changes.type
      const table = this.tables.get(tableId)
      if (table?.settings.contentFieldId === fieldId && target !== "text") {
        const settings = { ...table.settings }
        delete settings.contentFieldId
        leaves.push({ kind: "set-table-settings", tableId, settings })
      }
      convertedSettings =
        changes.property === undefined
          ? await this.conversionFieldSettings(tableId, field, changes.type)
          : undefined
      if (["formula", "lookup"].includes(target)) {
        throw new Error(
          "Convert a stored Field before defining a derived Field"
        )
      }
      if (target === "relation") {
        const definition = this.relationDefinition(changes.property ?? {})
        leaves.push({
          kind: "convert-field",
          fieldId,
          to: "relation",
          definition:
            definition.direction === "forward"
              ? definition
              : {
                  direction: "forward",
                  targetTableId: definition.targetTableId,
                  cardinality: "many",
                  onDelete: "restrict",
                },
          policies: recommendedEidosFileConversionPolicies(
            field.kind as StoredFieldType,
            target
          ),
        })
      } else if (
        [
          "text",
          "number",
          "integer",
          "checkbox",
          "date",
          "datetime",
          "url",
          "select",
          "multi-select",
          "file",
        ].includes(target)
      ) {
        leaves.push({
          kind: "convert-field",
          fieldId,
          to: target as
            | "text"
            | "number"
            | "integer"
            | "checkbox"
            | "date"
            | "datetime"
            | "url"
            | "select"
            | "multi-select"
            | "file",
          toNullable: eidosFileConversionTargetNullable(
            field.kind as StoredFieldType,
            target as StoredFieldType,
            field.nullable
          ),
          policies: recommendedEidosFileConversionPolicies(
            field.kind as StoredFieldType,
            target as StoredFieldType
          ),
        })
      } else {
        throw new Error(`Field type cannot be converted: ${target}`)
      }
    }
    if (changes.property !== undefined || convertedSettings !== undefined) {
      const property = changes.property ?? convertedSettings ?? {}
      const kind =
        changes.type === "rating" ? "integer" : (changes.type ?? field.kind)
      const settings = {
        ...(field.settings ?? {}),
        ...property,
        ...(changes.type === "rating"
          ? {
              display: {
                ...(typeof property.display === "object" &&
                property.display !== null &&
                !Array.isArray(property.display)
                  ? property.display
                  : {}),
                kind: "rating",
              },
            }
          : {}),
      } as JsonObject
      if (
        changes.type !== undefined &&
        kind !== "date" &&
        kind !== "datetime" &&
        field.settings.defaultValue !== undefined
      )
        settings.defaultValue = null
      leaves.push({ kind: "set-field-settings", fieldId, settings })
      if (kind === "formula") {
        leaves.push({
          kind: "set-formula",
          fieldId,
          definition: this.formulaDefinition(property),
        })
      } else if (kind === "lookup") {
        leaves.push({
          kind: "set-lookup",
          fieldId,
          definition: this.lookupDefinition(property),
        })
      } else if (kind === "relation") {
        leaves.push({
          kind: "set-relation",
          fieldId,
          definition: this.relationDefinition(property),
        })
      }
    }
    for (const rename of changes.optionValueChanges ?? []) {
      leaves.push({
        kind: "rename-option",
        fieldId,
        from: rename.from,
        to: rename.to,
        collision: "merge",
      })
    }
    if (
      changes.isRecordLabel === true &&
      this.tables.get(tableId)?.labelFieldId !== fieldId
    ) {
      if (field.kind === "lookup") {
        throw new Error(
          "Lookup fields cannot be used as the Record Label Field"
        )
      }
      leaves.push({ kind: "set-record-label", tableId, fieldId })
    }
    return leaves.length > 1 ? { kind: "batch", changes: leaves } : leaves[0]
  }

  async previewFieldUpdate(
    tableId: string,
    fieldId: string,
    changes: UpdateEidosFileFieldInput
  ): Promise<EidosFileSchemaImpact> {
    const change = await this.fieldUpdatePlan(tableId, fieldId, changes)
    if (!change) throw new Error("No field changes")
    const plan = await this.runtime.preflightSchema(
      { change, expectedRevision: this.revision() },
      this.context("schema-preflight")
    )
    if (
      plan.classification === "explicit-lossy" &&
      changes.type === "checkbox"
    ) {
      pendingSchemaImpacts.set(this, {
        changeKey: canonicalizeEidosFileJson(change),
        plan,
      })
    }
    const {
      classification,
      affectedRows,
      dependencyCount,
      warnings,
      warningsTruncated,
      valueChanges,
      valueChangesTruncated,
    } = plan
    return {
      classification,
      affectedRows,
      dependencyCount,
      warnings,
      warningsTruncated,
      valueChanges,
      valueChangesTruncated,
    }
  }

  async updateField(
    tableId: string,
    fieldId: string,
    changes: UpdateEidosFileFieldInput
  ): Promise<EidosFileSnapshot> {
    const change = await this.fieldUpdatePlan(tableId, fieldId, changes)
    if (change) {
      try {
        await this.commitSchema(
          change,
          changes.confirmLossy === true,
          (changes.optionValueChanges?.length ?? 0) > 0
            ? true
            : changes.type === "checkbox"
              ? "lossy"
              : false
        )
      } catch (error) {
        if (error instanceof EidosFileSchemaImpactRequiredError) throw error
        if (changes.type === undefined) throw error
        const convertedError = new Error(
          conversionErrorMessage(error)
        ) as Error & {
          cause?: unknown
        }
        convertedError.cause = error
        throw convertedError
      }
    }
    return this.getSnapshot()
  }

  async deleteField(
    tableId: string,
    fieldId: string
  ): Promise<EidosFileSnapshot> {
    const field = this.assertField(fieldId, tableId)
    const replacement =
      field.id === this.tables.get(tableId)?.labelFieldId
        ? (this.fieldsByTable.get(tableId) ?? []).find(
            (candidate) =>
              candidate.id !== fieldId &&
              candidate.writable &&
              candidate.kind === "text"
          )?.id
        : undefined
    const deleteChange: SchemaLeafChange = {
      kind: "delete-field",
      fieldId,
      ...(replacement ? { replacementLabelFieldId: replacement } : {}),
    }
    const table = this.tables.get(tableId)
    const change: SchemaChange =
      table?.settings.contentFieldId === fieldId
        ? {
            kind: "batch",
            changes: [
              {
                kind: "set-table-settings",
                tableId,
                settings: Object.fromEntries(
                  Object.entries(table.settings).filter(
                    ([key]) => key !== "contentFieldId"
                  )
                ),
              },
              deleteChange,
            ],
          }
        : deleteChange
    await this.commitSchema(change, true)
    return this.getSnapshot()
  }

  async createTable(
    input: CreateEidosFileTableInput
  ): Promise<EidosFileSnapshot> {
    const tableKey = this.id("table")
    const supplied = input.fields?.length
      ? input.fields
      : [
          {
            name: "Name",
            type: "text",
            isRecordLabel: true,
          } as CreateEidosFileFieldInput,
        ]
    const fieldKeys = supplied.map(() => this.id("field"))
    for (const field of supplied)
      this.assertTemporalDefaultsSupport(field.property)
    const labelIndex = supplied.findIndex(
      (field) => "isRecordLabel" in field && field.isRecordLabel === true
    )
    const result = await this.commitSchema({
      kind: "create-table",
      clientKey: tableKey,
      name: input.name,
      position: String(this.nextPosition([...this.tables.values()])),
      settings: {
        ...(input.icon ? { icon: input.icon } : {}),
        ...(input.description ? { description: input.description } : {}),
      },
      fields: supplied.map((field, index) =>
        this.newField(field, fieldKeys[index]!, String(index + 1))
      ),
      labelFieldClientKey: fieldKeys[labelIndex < 0 ? 0 : labelIndex],
    })
    const tableId = result.createdObjects.find(
      (entry) => entry.object === "table" && entry.clientKey === tableKey
    )?.id
    const snapshot = await this.getSnapshot()
    if (tableId && input.createDefaultView !== false) {
      return this.createView(tableId, { name: "Grid", type: "grid" })
    }
    return snapshot
  }

  async updateTable(
    tableId: string,
    changes: UpdateEidosFileTableInput
  ): Promise<EidosFileSnapshot> {
    const table = this.assertTable(tableId)
    const leaves: SchemaLeafChange[] = []
    if (changes.name !== undefined)
      leaves.push({ kind: "rename-table", tableId, name: changes.name })
    if (changes.recordLabelFieldId !== undefined) {
      const field = this.assertField(changes.recordLabelFieldId, tableId)
      if (field.kind === "lookup") {
        throw new Error(
          "Lookup fields cannot be used as the Record Label Field"
        )
      }
      leaves.push({ kind: "set-record-label", tableId, fieldId: field.id })
    }
    if (
      changes.icon !== undefined ||
      changes.description !== undefined ||
      changes.contentFieldId !== undefined
    ) {
      if (
        changes.contentFieldId !== undefined &&
        changes.contentFieldId !== null
      ) {
        const field = this.assertField(changes.contentFieldId, tableId)
        if (field.kind !== "text" || !field.writable) {
          throw new Error(
            "The Content Field must be an ordinary Text Field in the same Table"
          )
        }
      }
      const settings: NonNullable<typeof table.settings> = {
        ...table.settings,
        ...(changes.icon !== undefined ? { icon: changes.icon } : {}),
        ...(changes.description !== undefined
          ? { description: changes.description }
          : {}),
        ...(changes.contentFieldId !== undefined &&
        changes.contentFieldId !== null
          ? { contentFieldId: changes.contentFieldId }
          : {}),
      }
      if (changes.contentFieldId === null) delete settings.contentFieldId
      leaves.push({
        kind: "set-table-settings",
        tableId,
        settings,
      })
    }
    if (leaves.length > 0) {
      await this.commitSchema(
        leaves.length === 1 ? leaves[0]! : { kind: "batch", changes: leaves }
      )
    }
    return this.getSnapshot()
  }

  async captureTableActionTarget(
    tableId: string,
    query: EidosFileRowQuery,
    ranges: readonly EidosFileRowRange[] | null,
    signal?: AbortSignal
  ) {
    if (
      ranges?.some(
        (r) =>
          !Number.isSafeInteger(r.startIndex) ||
          !Number.isSafeInteger(r.endIndex) ||
          r.startIndex < 0 ||
          r.endIndex < r.startIndex
      )
    )
      throw new Error("Invalid target ranges")
    const ids: string[] = []
    let cursor: string | undefined,
      revision: string | undefined,
      offset = 0
    const rowIdField = (this.fieldsByTable.get(tableId) ?? []).find(
      (f) => f.systemRole === "row-id"
    )
    if (!rowIdField) throw new Error("Table is unavailable")
    const runtimeQuery = this.runtimeQuery(tableId, query)
    do {
      signal?.throwIfAborted()
      const page = await this.runtime.queryRows(
        {
          tableId,
          query: runtimeQuery,
          ...this.queryExecution(tableId, query),
          projection: { fields: [rowIdField.id], resolveRelations: [] },
          limit: 1000,
          ...(cursor ? { cursor } : {}),
        },
        this.context("action-target")
      )
      if (revision !== undefined && page.revision !== revision)
        throw new Error("Table changed while capturing selection; try again")
      revision = page.revision
      for (const row of page.rows) {
        if (
          !ranges ||
          ranges.some((r) => offset >= r.startIndex && offset < r.endIndex)
        )
          ids.push(row.id)
        offset++
      }
      if (ids.length > 100000)
        throw new Error("Select at most 100,000 records per action")
      cursor = page.nextCursor ?? undefined
      if (ranges && ranges.every((r) => offset >= r.endIndex)) break
    } while (cursor)
    signal?.throwIfAborted()
    return [...new Set(ids)]
  }

  async readTableActionRows(
    tableId: string,
    rowIds: string[],
    fieldIds: string[]
  ): Promise<EidosFileActionRow[]> {
    return (await this.actionRows(tableId, rowIds, fieldIds)).rows
  }

  private async actionRows(
    tableId: string,
    rowIds: string[],
    fieldIds: string[]
  ) {
    if (
      rowIds.length > 100 ||
      !fieldIds.length ||
      fieldIds.length > 64 ||
      new Set(fieldIds).size !== fieldIds.length
    )
      throw new Error("Invalid action read bounds")
    const snapshot = await this.runtime.getSnapshot(
      {},
      this.context("action-schema")
    )
    const fields: FieldDescriptor[] = []
    let cursor: string | undefined
    do {
      const page = await this.runtime.getSchemaPage(
        {
          revision: snapshot.revision,
          ...this.calendarConsumer(),
          limit: 1000,
          ...(cursor ? { cursor } : {}),
        },
        this.context("action-schema")
      )
      for (const entry of page.objects)
        if (
          entry.object === "field" &&
          entry.tableId === tableId &&
          fieldIds.includes(entry.id)
        )
          fields.push(entry)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    if (fields.length !== fieldIds.length)
      throw new Error("Action field is unavailable")
    const rows = await this.runtime.getRowsById(
      {
        tableId,
        rowIds,
        ...this.queryExecution(tableId, {}),
        projection: { fields: fieldIds, resolveRelations: [] },
      },
      this.context("action-read")
    )
    if (rows.revision !== snapshot.revision)
      throw new Error("Table changed while reading action inputs; try again")
    return {
      revision: rows.revision,
      rows: rows.rows.map((row) => {
        const values = Object.fromEntries(
          rows.columns.map((column, i) => [column.fieldId, row.values[i]!])
        )
        return {
          id: row.id,
          values,
          version: canonicalizeEidosFileJson({ fields, values }),
        }
      }),
    }
  }

  async writeTableActionRow(
    tableId: string,
    row: EidosFileActionRow,
    values: Record<string, LogicalValue>,
    signal?: AbortSignal
  ) {
    return this.applyTableActionRow(tableId, row, values, signal, true)
  }

  private async applyTableActionRow(
    tableId: string,
    row: EidosFileActionRow,
    values: Record<string, LogicalValue>,
    signal: AbortSignal | undefined,
    retainUndo: boolean,
    replacingToken?: string
  ) {
    signal?.throwIfAborted()
    const ids = Object.keys(values)
    if (
      !ids.length ||
      ids.some((id) => !Object.prototype.hasOwnProperty.call(row.values, id))
    )
      throw new Error("Output fields must be included in the action read")
    const checked = await this.actionRows(
      tableId,
      [row.id],
      Object.keys(row.values)
    )
    const [current] = checked.rows
    if (!current || current.version !== row.version)
      throw new Error("Record or fields changed; result discarded")
    if (
      ids.every(
        (id) =>
          canonicalizeEidosFileJson(values[id]) ===
          canonicalizeEidosFileJson(current.values[id])
      )
    )
      return {}
    // Pin the mutation to the revision of this exact row read, not the adapter cache.
    signal?.throwIfAborted()
    const before = Object.fromEntries(
      ids.map((id) => [id, current.values[id]!])
    )
    const bytes =
      new TextEncoder().encode(
        current.version +
          canonicalizeEidosFileJson(values) +
          canonicalizeEidosFileJson(before)
      ).length * 2
    const replacedBytes = replacingToken
      ? (this.actionUndo.get(replacingToken)?.bytes ?? 0)
      : 0
    if (
      retainUndo &&
      this.actionUndoBytes - replacedBytes + bytes > 64 * 1024 * 1024
    )
      throw new Error(
        "Action undo storage reached 64 MiB; undo or finish this batch before continuing"
      )
    const result = await this.runtime.mutateRows(
      {
        tableId,
        expectedRevision: checked.revision,
        returning: {
          fields: Object.keys(current.values),
          resolveRelations: [],
        },
        changes: [{ kind: "update", rowId: row.id, values }],
      },
      this.context("table-action")
    )
    this.acceptRevision(result.revision)
    if (!retainUndo) return {}
    const returned = result.returnedRows!
    const afterValues = Object.fromEntries(
      returned.columns.map((column, i) => [
        column.fieldId,
        returned.rows[0]!.values[i]!,
      ])
    )
    const schema = JSON.parse(current.version) as { fields: FieldDescriptor[] }
    const after = {
      id: row.id,
      values: afterValues,
      version: canonicalizeEidosFileJson({
        fields: schema.fields,
        values: afterValues,
      }),
    }
    const undoToken = this.id("table-action-undo")
    this.actionUndo.set(undoToken, {
      tableId,
      row: after,
      values: before,
      bytes,
    })
    this.actionUndoBytes += bytes
    if (replacingToken) this.releaseTableActionUndo([replacingToken])
    return { undoToken }
  }

  async undoTableActionRow(token: string) {
    const receipt = this.actionUndo.get(token)
    if (!receipt) throw new Error("Action undo has expired")
    const result = await this.applyTableActionRow(
      receipt.tableId,
      receipt.row,
      receipt.values,
      undefined,
      true,
      token
    )
    this.releaseTableActionUndo([token])
    return result
  }

  releaseTableActionUndo(tokens: string[]) {
    for (const token of tokens) {
      const receipt = this.actionUndo.get(token)
      if (receipt) {
        this.actionUndoBytes -= receipt.bytes
        this.actionUndo.delete(token)
      }
    }
  }

  private async pluginConfigSnapshot(tableId: string) {
    // Read schema pinned to a local revision, not this adapter's mutable cache.
    const snapshot = await this.runtime.getSnapshot(
      {},
      this.context("plugin-config-read")
    )
    let cursor: string | undefined
    do {
      const page = await this.runtime.getSchemaPage(
        {
          revision: snapshot.revision,
          ...this.calendarConsumer(),
          limit: 1000,
          ...(cursor ? { cursor } : {}),
        },
        this.context("plugin-config-schema")
      )
      const table = page.objects.find(
        (entry) => entry.object === "table" && entry.id === tableId
      )
      if (table?.object === "table")
        return { table, revision: snapshot.revision }
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    throw new Error("Table is unavailable")
  }

  async readTablePluginConfig(tableId: string, pluginId: string) {
    const { table } = await this.pluginConfigSnapshot(tableId)
    return readEidosFilePluginConfig(table.settings, pluginId)
  }

  async writeTablePluginConfig(
    tableId: string,
    pluginId: string,
    input: { value: JsonObject | null; expectedVersion: string }
  ) {
    const { table, revision } = await this.pluginConfigSnapshot(tableId)
    const settings = mergeEidosFilePluginConfig(
      table.settings,
      pluginId,
      input.value,
      input.expectedVersion
    )
    await this.commitSchema(
      { kind: "set-table-settings", tableId, settings },
      false,
      false,
      revision
    )
    return readEidosFilePluginConfig(settings, pluginId)
  }

  async deleteTable(tableId: string): Promise<EidosFileSnapshot> {
    await this.commitSchema({ kind: "delete-table", tableId }, true)
    return this.getSnapshot()
  }

  async reorderTables(tableIds: string[]): Promise<EidosFileSnapshot> {
    const currentIds = [...this.tables.values()].map((table) => table.id)
    if (
      currentIds.length !== tableIds.length ||
      currentIds.some((tableId) => !tableIds.includes(tableId)) ||
      new Set(tableIds).size !== tableIds.length
    ) {
      throw new Error("Table reorder must contain every Table exactly once")
    }
    await this.commitSchema({
      kind: "batch",
      changes: tableIds.map((tableId, index) => ({
        kind: "set-table-position" as const,
        tableId,
        position: String(index + 1),
      })),
    })
    return this.getSnapshot()
  }

  async createView(
    tableId: string,
    input: CreateEidosFileViewInput
  ): Promise<EidosFileSnapshot> {
    const clientKey = this.id("view")
    const current = [...this.views.values()].filter(
      (view) => view.tableId === tableId
    )
    const result = await this.runtime.mutateView(
      {
        ...this.calendarConsumer(),
        expectedRevision: this.revision(),
        changes: [
          {
            kind: "create-view",
            clientKey,
            tableId,
            name: input.name,
            type: input.type,
            query: this.savedViewQuery(input.filter ?? null, input.sorts ?? []),
            layout: this.viewLayout(
              input.properties,
              input.orderMap,
              input.hiddenFields
            ),
            position: String(input.position ?? this.nextPosition(current)),
          },
        ],
      },
      this.context("create-view")
    )
    this.acceptRevision(result.revision)
    return this.getSnapshot()
  }

  async duplicateView(
    viewId: string,
    name?: string
  ): Promise<EidosFileSnapshot> {
    const view = this.assertView(viewId)
    if (
      view.queryStatus === "unsupported" ||
      hasRetiredEidosFileDateQuery(view.query)
    ) {
      throw new Error(
        "This View uses a saved query from a newer Eidos version and cannot be duplicated safely"
      )
    }
    return this.createView(view.tableId, {
      name: name ?? `${view.name} copy`,
      type: view.type,
      properties: view.layout,
      filter: this.editorFilter(view.query.filter),
      sorts: (view.query.sort ?? []).map((sort) => ({
        field: sort.fieldId,
        direction: sort.direction,
        nulls: sort.nulls,
      })),
    })
  }

  async deleteView(viewId: string): Promise<EidosFileSnapshot> {
    const result = await this.runtime.mutateView(
      {
        ...this.calendarConsumer(),
        expectedRevision: this.revision(),
        changes: [{ kind: "delete-view", viewId }],
      },
      this.context("delete-view")
    )
    this.acceptRevision(result.revision)
    return this.getSnapshot()
  }

  async reorderViews(
    tableId: string,
    viewIds: string[]
  ): Promise<EidosFileSnapshot> {
    const result = await this.runtime.mutateView(
      {
        ...this.calendarConsumer(),
        expectedRevision: this.revision(),
        changes: viewIds.map((viewId, index) => ({
          kind: "update-view" as const,
          viewId,
          patch: { position: String(index + 1) },
        })),
      },
      this.context("reorder-views")
    )
    this.acceptRevision(result.revision)
    return this.getSnapshot()
  }

  async updateView(
    viewId: string,
    changes: UpdateEidosFileViewInput
  ): Promise<EidosFileSnapshot> {
    const view = this.assertView(viewId)
    if (changes.upgradeDateQuery || changes.restoreDateQuery) {
      if (
        this.runtimeCapabilities?.calendarQueryVersion !== 2 ||
        !this.runtimeCapabilities.calendarPeriodTimeZoneData?.length
      )
        throw new TypeError("Update this Runtime before updating date filters")
      if (
        Object.keys(changes).some(
          (key) => key !== "upgradeDateQuery" && key !== "restoreDateQuery"
        ) ||
        (changes.upgradeDateQuery && changes.restoreDateQuery)
      )
        throw new TypeError(
          "Date query upgrade/restore must be a separate View change"
        )
      const result = await this.runtime.mutateView(
        {
          ...this.calendarConsumer(),
          expectedRevision: this.revision(),
          changes: [
            {
              kind: changes.upgradeDateQuery
                ? "upgrade-date-query"
                : "restore-date-query",
              viewId,
            },
          ],
        },
        this.context("upgrade-date-query")
      )
      this.acceptRevision(result.revision)
      return this.getSnapshot()
    }
    const queryChanged =
      changes.filter !== undefined || changes.sorts !== undefined
    if (
      queryChanged &&
      (view.queryStatus === "unsupported" ||
        hasRetiredEidosFileDateQuery(view.query))
    )
      throw new TypeError(
        "Unsupported View query must be upgraded explicitly before editing"
      )
    const currentQuery = view.queryStatus === "unsupported" ? {} : view.query
    const layoutChanged =
      changes.properties !== undefined ||
      changes.orderMap !== undefined ||
      changes.hiddenFields !== undefined
    const result = await this.runtime.mutateView(
      {
        ...this.calendarConsumer(),
        expectedRevision: this.revision(),
        changes: [
          {
            kind: "update-view",
            viewId,
            patch: {
              ...(changes.name !== undefined ? { name: changes.name } : {}),
              ...(changes.type !== undefined ? { type: changes.type } : {}),
              ...(changes.position !== undefined
                ? { position: String(changes.position ?? 0) }
                : {}),
              ...(queryChanged
                ? {
                    query: this.savedViewQuery(
                      changes.filter === undefined
                        ? this.editorFilter(currentQuery.filter)
                        : changes.filter,
                      changes.sorts === undefined
                        ? (currentQuery.sort ?? []).map((sort) => ({
                            field: sort.fieldId,
                            direction: sort.direction,
                            nulls: sort.nulls,
                          }))
                        : changes.sorts
                    ),
                  }
                : {}),
              ...(layoutChanged
                ? {
                    layout: this.viewLayout(
                      changes.properties === undefined
                        ? view.layout
                        : changes.properties,
                      changes.orderMap === undefined
                        ? this.editorOrderMap(view.layout)
                        : changes.orderMap,
                      changes.hiddenFields === undefined
                        ? this.editorHiddenFields(view.layout)
                        : changes.hiddenFields
                    ),
                  }
                : {}),
            },
          },
        ],
      },
      this.context("update-view")
    )
    this.acceptRevision(result.revision)
    return this.getSnapshot()
  }

  previewCsv(
    fileName: string,
    bytes: ArrayBuffer,
    options: EidosFileCsvImportOptions = {}
  ): Promise<EidosFileCsvImportPlan> {
    return Promise.resolve(
      planEidosFileCsvImport(
        {
          name: fileName,
          content: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        },
        options
      )
    )
  }

  async importCsv(
    fileName: string,
    bytes: ArrayBuffer,
    options: EidosFileCsvImportOptions = {}
  ): Promise<{
    snapshot: EidosFileSnapshot
    result: EidosFileCsvImportResult
  }> {
    const prepared = prepareEidosFileCsvImport(
      {
        name: fileName,
        content: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      },
      options
    )
    const before = new Set(this.tables.keys())
    let snapshot = await this.createTable({
      name: prepared.plan.tableName,
      fields: prepared.plan.columns.map((column) => ({
        name: column.name,
        type: column.type === "record-label" ? "text" : column.type,
        isRecordLabel: column.type === "record-label",
        ...(column.settings ? { property: column.settings } : {}),
      })),
    })
    const table = snapshot.tables.find(
      (candidate) => !before.has(candidate.table.id)
    )
    if (!table) throw new Error("CSV destination table was not created")
    const fieldByName = new Map(
      table.fields.map((field) => [field.name, field])
    )
    if (
      prepared.rows.length > 0 &&
      this.runtimeCapabilities?.csvImport &&
      this.runtime.importCsv
    ) {
      const result = await this.runtime.importCsv(
        {
          tableId: table.table.id,
          expectedRevision: this.revision(),
          hasHeader: true,
          columns: prepared.plan.columns.map((column) => {
            const field = fieldByName.get(column.name)
            if (!field)
              throw new Error(`CSV destination field not found: ${column.name}`)
            return { csvIndex: column.sourceIndex, fieldId: field.id }
          }),
          csv: new TextEncoder().encode(prepared.csv),
        },
        this.context("csv-import")
      )
      this.acceptRevision(result.revision)
    } else {
      for (let offset = 0; offset < prepared.rows.length; offset += 500) {
        const rows = prepared.rows.slice(offset, offset + 500)
        const result = await this.runtime.mutateRows(
          {
            tableId: table.table.id,
            expectedRevision: this.revision(),
            changes: rows.map((row, index) => ({
              kind: "create" as const,
              clientKey: `${offset + index + 1}`,
              values: Object.fromEntries(
                prepared.plan.columns.flatMap((column) => {
                  const field = fieldByName.get(column.name)
                  const value = row[column.columnName]
                  return field && value !== undefined
                    ? [
                        [
                          field.id,
                          this.runtimeValue(this.fields.get(field.id)!, value),
                        ] as const,
                      ]
                    : []
                })
              ),
            })),
          },
          this.context("csv-import")
        )
        this.acceptRevision(result.revision)
      }
    }
    snapshot = await this.getSnapshot()
    return {
      snapshot,
      result: {
        table: snapshot.tables.find(
          (candidate) => candidate.table.id === table.table.id
        )!.table,
        importedRowCount: prepared.plan.rowCount,
        skippedRowCount: prepared.plan.skippedRowCount,
      },
    }
  }

  private async commitSchema(
    change: SchemaChange,
    confirmLossy = false,
    requireImpactConfirmation: boolean | "lossy" = false,
    expectedRevision = this.revision()
  ) {
    const changeKey = canonicalizeEidosFileJson(change)
    const pendingSchemaImpact = pendingSchemaImpacts.get(this)
    const confirmedImpactPlan =
      requireImpactConfirmation &&
      confirmLossy &&
      pendingSchemaImpact?.changeKey === changeKey &&
      pendingSchemaImpact.plan.baseRevision === expectedRevision
        ? pendingSchemaImpact.plan
        : null
    const plan =
      confirmedImpactPlan ??
      (await this.runtime.preflightSchema(
        { change, expectedRevision },
        this.context("schema-preflight")
      ))
    if (plan.classification === "forbidden") {
      pendingSchemaImpacts.delete(this)
      throw new Error(
        plan.warnings
          .map((warning) => warning.message)
          .filter(Boolean)
          .join("; ") || "Schema change is forbidden"
      )
    }
    const needsImpactReview =
      requireImpactConfirmation === true ||
      (requireImpactConfirmation === "lossy" &&
        (plan.classification === "explicit-lossy" ||
          (confirmLossy &&
            pendingSchemaImpact !== undefined &&
            !confirmedImpactPlan)))
    if (needsImpactReview && !confirmedImpactPlan) {
      pendingSchemaImpacts.set(this, { changeKey, plan })
      throw new EidosFileSchemaImpactRequiredError(plan)
    }
    if (plan.classification === "explicit-lossy" && !confirmLossy) {
      throw new Error(
        plan.warnings
          .map((warning) => warning.message)
          .filter(Boolean)
          .join("; ") ||
          "Schema change would discard data and requires explicit confirmation"
      )
    }
    let result
    try {
      result = await this.runtime.mutateSchema(
        {
          planToken: plan.planToken,
          expectedRevision,
          actionsHash: plan.actionsHash,
          ...(plan.classification === "explicit-lossy" && confirmLossy
            ? { confirmLossy: true as const }
            : {}),
        },
        this.context("schema-mutate")
      )
    } catch (error) {
      if (confirmedImpactPlan) pendingSchemaImpacts.delete(this)
      throw error
    }
    this.acceptRevision(result.revision)
    if (confirmedImpactPlan) pendingSchemaImpacts.delete(this)
    return result
  }

  private editorSnapshot(snapshot: RuntimeSnapshot): EidosFileSnapshot {
    const tableDescriptors = [...this.tables.values()].sort(this.positionSort)
    const metadata: EidosFileMetadata = {
      format: "eidos-file",
      fileId: snapshot.fileId,
      formatVersion: "1.0",
      schemaVersion: 1,
      revision: BigInt(snapshot.revision),
      createdAt: "1970-01-01T00:00:00.000Z",
      updatedAt: "1970-01-01T00:00:00.000Z",
      title: snapshot.title,
      ...(snapshot.defaultTableId
        ? { defaultTableId: snapshot.defaultTableId }
        : {}),
    }
    return {
      path: this.path,
      queryCapabilities: {
        calendarWindowVersion: this.calendarConsumer().calendarWindowVersion,
        calendarQueryVersion: this.runtimeCapabilities?.calendarQueryVersion,
        calendarPeriodTimeZoneData:
          this.runtimeCapabilities?.calendarQueryVersion === 2
            ? this.runtimeCapabilities.calendarPeriodTimeZoneData
            : undefined,
      },
      metadata,
      tables: tableDescriptors.map((table) => {
        const fields = (this.fieldsByTable.get(table.id) ?? []).map((field) =>
          this.editorField(field, table)
        )
        const views = [...this.views.values()]
          .filter((view) => view.tableId === table.id)
          .sort(this.positionSort)
          .map((view) => this.editorView(view))
        return {
          table: this.editorTable(table),
          ...(this.runtimeCapabilities?.mutateSchema &&
          this.runtimeCapabilities.temporalDefaultsVersion === 1
            ? { temporalDefaultsVersion: 1 as const }
            : {}),
          ...(this.runtimeCapabilities?.viewRowOrderVersion === 1
            ? { viewRowOrderVersion: 1 as const }
            : {}),
          fields,
          views,
          rowCount: 0,
        }
      }),
    }
  }

  async hydrateRowCounts(
    snapshot: EidosFileSnapshot
  ): Promise<EidosFileSnapshot> {
    const counts = await Promise.all(
      snapshot.tables.map((table) => this.countRows(table.table.id, {}))
    )
    return {
      ...snapshot,
      tables: snapshot.tables.map((table, index) => ({
        ...table,
        rowCount: counts[index]!,
      })),
    }
  }

  private editorTable(table: TableDescriptor): EidosFileTableInfo {
    return {
      id: table.id,
      name: table.name,
      rawTableName: table.id,
      position: Number(table.position),
      icon:
        typeof table.settings.icon === "string" ? table.settings.icon : null,
      description:
        typeof table.settings.description === "string"
          ? table.settings.description
          : null,
      contentFieldId:
        typeof table.settings.contentFieldId === "string"
          ? table.settings.contentFieldId
          : null,
      settings:
        this.runtimeCapabilities?.mutateRows === false
          ? {
              ...table.settings,
              capabilities: {
                ...(table.settings.capabilities as
                  | Record<string, unknown>
                  | undefined),
                insert: false,
                update: false,
                delete: false,
                alterSchema: false,
              },
            }
          : table.settings,
      createdAt: "",
      updatedAt: "",
    }
  }

  private assertTemporalDefaultsSupport(
    settings: Record<string, unknown> | null | undefined
  ): void {
    if (
      settings?.defaultValue != null &&
      this.runtimeCapabilities?.temporalDefaultsVersion !== 1
    ) {
      throw new Error("This Runtime does not support date defaults")
    }
  }

  private editorField(
    field: FieldDescriptor,
    table: TableDescriptor
  ): EidosFileFieldInfo {
    const property = this.editorFieldProperty(field)
    const derived = field.kind === "formula" || field.kind === "lookup"
    const readOnly =
      field.settings.readOnly === true ||
      field.settings.writable === false ||
      field.settings.isSystem === true
    return {
      id: field.id,
      tableId: field.tableId,
      name: field.name,
      type: this.editorFieldType(field),
      tableName: table.name,
      tableColumnName: field.id,
      physicalName: null,
      systemRole: field.systemRole,
      nullable: field.nullable,
      writable: field.writable && !readOnly,
      ...(field.valueStatus ? { valueStatus: field.valueStatus } : {}),
      ...(field.todayDependent ? { todayDependent: field.todayDependent } : {}),
      isRecordLabel: table.labelFieldId === field.id,
      position: Number(field.position),
      settings: field.settings,
      property,
      storageCodec:
        field.kind === "relation"
          ? "relation"
          : typeof field.valueType === "object"
            ? "json_array"
            : "scalar",
      valueKind: field.systemRole
        ? "system"
        : derived
          ? "derived"
          : field.kind === "relation"
            ? "relation"
            : "source",
      isHidden: field.settings.hidden === true,
      isDerived: derived,
      sourceTableColumnName: derived ? null : field.id,
      dependsOn: field.definition ?? null,
    }
  }

  private editorView(view: ViewDescriptor): EidosFileViewInfo {
    const retired = hasRetiredEidosFileDateQuery(view.query)
    return {
      id: view.id,
      name: view.name,
      type: view.type,
      tableId: view.tableId,
      queryStatus: retired ? "unsupported" : view.queryStatus,
      ...(view.queryStatus === "unsupported" && view.queryUnavailableReason
        ? { queryUnavailableReason: view.queryUnavailableReason }
        : {}),
      query: canonicalizeEidosFileJson(view.query),
      properties: { ...view.layout },
      filter:
        view.queryStatus === "unsupported" || retired
          ? null
          : this.editorFilter(view.query.filter),
      sorts:
        view.queryStatus === "unsupported" || retired
          ? []
          : (view.query.sort ?? []).map((sort) => ({
              field: sort.fieldId,
              direction: sort.direction,
              nulls: sort.nulls,
            })),
      orderMap: this.editorOrderMap(view.layout),
      hiddenFields: this.editorHiddenFields(view.layout),
      position: Number(view.position),
      createdAt: "",
      updatedAt: "",
    }
  }

  private editorFieldProperty(field: FieldDescriptor): Record<string, unknown> {
    if (field.kind === "formula") {
      const definition = field.definition as FormulaDefinition
      return {
        ...field.settings,
        formula: definition.sourceText,
        displayType: definition.resultType,
      }
    }
    if (field.kind === "lookup") {
      const definition = field.definition as LookupDefinition
      const targetTableId = this.lookupRowIdTargetTable(field)
      return {
        ...field.settings,
        relationField: definition.relationFieldId,
        targetField: definition.targetFieldId,
        aggregate: definition.aggregate,
        distinct: definition.distinctValues,
        displayType: this.displayType(field.valueType),
        valueType: field.valueType,
        ...(targetTableId ? { targetTableId } : {}),
      }
    }
    if (field.kind === "relation") {
      const definition = field.definition as RelationDefinition
      return definition.direction === "forward"
        ? {
            ...field.settings,
            direction: "forward",
            targetTableId: definition.targetTableId,
            cardinality: definition.cardinality,
            multiple: definition.cardinality === "many",
            onDelete: definition.onDelete,
          }
        : {
            ...field.settings,
            direction: "inverse",
            targetTableId: definition.targetTableId,
            sourceFieldId: definition.inverseOfFieldId,
            cardinality: "many",
            multiple: true,
          }
    }
    return { ...field.settings }
  }

  private editorFieldType(field: FieldDescriptor): EidosFileFieldInfo["type"] {
    if (field.systemRole === "row-id") return "row-id"
    if (field.systemRole === "created-time") return "created-time"
    if (field.systemRole === "updated-time") return "last-edited-time"
    const display =
      typeof field.settings.display === "object" &&
      field.settings.display !== null &&
      !Array.isArray(field.settings.display)
        ? field.settings.display
        : null
    if (
      field.kind === "integer" &&
      (field.settings.control === "rating" || display?.kind === "rating")
    )
      return "rating"
    return field.kind as EidosFileFieldInfo["type"]
  }

  private editorRow(
    row: ProjectedRow,
    page: Pick<RowPage, "columns">,
    fields: FieldDescriptor[],
    lookupLabels: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map()
  ) {
    const result: EidosFileRow = { _id: row.id }
    row.values.forEach((value, index) => {
      const column = page.columns[index]
      const field = fields.find((candidate) => candidate.id === column?.fieldId)
      if (!column || !field) return
      result[column.fieldId] = this.editorValue(value, column.valueType)
    })
    for (const relation of row.resolvedRelations ?? []) {
      const fieldId = page.columns[relation.column]?.fieldId
      if (!fieldId) continue
      result[`${fieldId}__display`] = JSON.stringify(
        relation.items.flatMap((item) =>
          item.state === "resolved"
            ? [{ id: item.id, title: String(item.label ?? "") }]
            : []
        )
      )
    }
    row.values.forEach((value, index) => {
      const fieldId = page.columns[index]?.fieldId
      const labels = fieldId ? lookupLabels.get(fieldId) : undefined
      if (!fieldId || !labels || !Array.isArray(value)) return
      result[`${fieldId}__display`] = JSON.stringify(
        value.flatMap((entry) => {
          if (typeof entry !== "string" || !labels.has(entry)) return []
          return [{ id: entry, title: labels.get(entry)! }]
        })
      )
    })
    return result
  }

  private async editorRows(
    page: Pick<RowPage, "columns" | "rows" | "revision" | "referenceInstant">,
    fields: FieldDescriptor[],
    resolveLookupLabels = true,
    calendar?: EidosFileCalendarContext
  ): Promise<EidosFileRow[]> {
    const lookupLabels = resolveLookupLabels
      ? await this.lookupRowIdLabels(page, fields, calendar)
      : new Map<string, Map<string, string>>()
    return page.rows.map((row) =>
      this.editorRow(row, page, fields, lookupLabels)
    )
  }

  private async lookupRowIdLabels(
    page: Pick<RowPage, "columns" | "rows" | "revision" | "referenceInstant">,
    fields: FieldDescriptor[],
    calendar?: EidosFileCalendarContext
  ): Promise<Map<string, Map<string, string>>> {
    const lookups = page.columns.flatMap((column, columnIndex) => {
      const field = fields.find((candidate) => candidate.id === column.fieldId)
      if (
        !field ||
        field.kind !== "lookup" ||
        typeof field.valueType !== "object" ||
        field.valueType.element !== "row-id"
      ) {
        return []
      }
      const targetTableId = this.lookupRowIdTargetTable(field)
      const targetTable = targetTableId
        ? this.tables.get(targetTableId)
        : undefined
      if (!targetTable?.labelFieldId) return []
      return [
        {
          fieldId: field.id,
          columnIndex,
          targetTableId: targetTable.id,
          labelFieldId: targetTable.labelFieldId,
        },
      ]
    })
    if (lookups.length === 0) return new Map()

    const idsByTable = new Map<string, Set<string>>()
    for (const lookup of lookups) {
      const ids = idsByTable.get(lookup.targetTableId) ?? new Set<string>()
      for (const row of page.rows) {
        const value = row.values[lookup.columnIndex]
        if (!Array.isArray(value)) continue
        for (const entry of value) {
          if (typeof entry === "string") ids.add(entry)
        }
      }
      idsByTable.set(lookup.targetTableId, ids)
    }

    const labelsByTable = new Map<string, Map<string, string>>()
    const rowsByIdMax = Math.max(1, this.runtimeLimits?.rowsByIdMax ?? 1_000)
    for (const [targetTableId, idSet] of idsByTable) {
      const labelFieldId = lookups.find(
        (lookup) => lookup.targetTableId === targetTableId
      )?.labelFieldId
      if (!labelFieldId) continue
      const ids = [...idSet]
      const labels = new Map<string, string>()
      for (let offset = 0; offset < ids.length; offset += rowsByIdMax) {
        const batch = await this.runtime.getRowsById(
          {
            tableId: targetTableId,
            rowIds: ids.slice(offset, offset + rowsByIdMax),
            ...this.queryExecution(targetTableId, {
              calendar,
              referenceInstant: page.referenceInstant,
            }),
            projection: { fields: [labelFieldId], resolveRelations: [] },
          },
          this.context("lookup-labels")
        )
        if (batch.revision !== page.revision) continue
        for (const row of batch.rows) {
          labels.set(row.id, String(row.values[0] ?? ""))
        }
      }
      labelsByTable.set(targetTableId, labels)
    }

    return new Map(
      lookups.map((lookup) => [
        lookup.fieldId,
        labelsByTable.get(lookup.targetTableId) ?? new Map<string, string>(),
      ])
    )
  }

  private lookupRowIdTargetTable(
    field: FieldDescriptor,
    visited = new Set<string>()
  ): string | null {
    if (visited.has(field.id)) return null
    visited.add(field.id)
    if (field.systemRole === "row-id") return field.tableId
    if (field.kind === "relation") {
      return (field.definition as RelationDefinition).targetTableId
    }
    if (field.kind !== "lookup") return null
    const definition = field.definition as LookupDefinition
    const target = this.fields.get(definition.targetFieldId)
    return target ? this.lookupRowIdTargetTable(target, visited) : null
  }

  private editorValue(
    value: LogicalValue,
    type: TypeRef
  ): EidosFileRow[string] {
    if (Array.isArray(value) || (value && typeof value === "object")) {
      return canonicalizeEidosFileJson(value)
    }
    if (type === "checkbox" && typeof value === "boolean") return value
    return value
  }

  private editorSqlValue(value: LogicalValue, type: TypeRef) {
    const converted = this.editorValue(value, type)
    return typeof converted === "boolean" ? (converted ? 1 : 0) : converted
  }

  private runtimeValues(
    tableId: string,
    values: Record<string, EidosFileLogicalValue>
  ): Record<string, LogicalValue> {
    return Object.fromEntries(
      Object.entries(values).map(([fieldId, value]) => [
        fieldId,
        this.runtimeValue(this.assertField(fieldId, tableId), value),
      ])
    )
  }

  private runtimeValue(field: FieldDescriptor, value: unknown): LogicalValue {
    if (value === null || value === undefined || value === "") {
      if (
        field.valueType === "multi-select" ||
        field.valueType === "relation" ||
        field.valueType === "file"
      ) {
        return []
      }
      return value === "" &&
        ["text", "url", "select"].includes(String(field.valueType))
        ? ""
        : null
    }
    if (typeof field.valueType === "object") {
      if (Array.isArray(value)) return value as LogicalValue[]
      if (typeof value === "string") return JSON.parse(value) as LogicalValue
    }
    if (field.valueType === "relation") {
      if (Array.isArray(value)) return value as LogicalValue[]
      if (typeof value === "string") return decodeEidosFileRelationIds(value)
    }
    if (field.valueType === "multi-select") {
      if (Array.isArray(value)) {
        return value.filter(
          (entry): entry is string => typeof entry === "string"
        )
      }
      if (typeof value === "string") {
        return decodeEidosFileMultiSelectValues(value)
      }
    }
    if (field.valueType === "file") {
      const parsed =
        typeof value === "string" ? parseEidosFileJson(value) : value
      return assertEidosFileValues(parsed) as LogicalValue[]
    }
    if (field.valueType === "integer") return String(value)
    if (field.valueType === "number") {
      const number = typeof value === "number" ? value : Number(value)
      if (!Number.isFinite(number)) {
        throw new Error(`${field.name} requires a finite Number`)
      }
      return number
    }
    if (field.valueType === "checkbox")
      return value === true || value === 1 || value === "1"
    return value as LogicalValue
  }

  private projection(fields: FieldDescriptor[]): ProjectionSpec {
    return {
      fields: fields.map((field) => field.id),
      resolveRelations: fields
        .filter((field) => field.kind === "relation")
        .map((field) => field.id),
    }
  }

  private projectionFields(
    fields: FieldDescriptor[],
    projection?: EidosFileRowPageProjection
  ): FieldDescriptor[] {
    if (!projection) return fields
    const labelField =
      projection.includeRecordLabel !== false
        ? fields.find(
            (field) => field.id === this.tables.get(field.tableId)?.labelFieldId
          )
        : undefined
    const requested = [
      ...(projection.preservedColumns ?? []),
      ...(labelField ? [labelField.id] : []),
      ...projection.columns,
    ].filter((id) => id !== "_id")
    const unique = [...new Set(requested)]
    const selected = unique.flatMap((id) => {
      const field = fields.find((candidate) => candidate.id === id)
      return field ? [field] : []
    })
    return projection.fieldLimit === undefined
      ? selected
      : selected.slice(
          0,
          Math.max(
            0,
            projection.fieldLimit +
              (projection.preservedColumns?.length ?? 0) +
              (labelField ? 1 : 0)
          )
        )
  }

  private runtimeQuery(tableId: string, query: EidosFileRowQuery): RowQuery {
    const fields = this.fieldsByTable.get(tableId) ?? []
    const searchable = fields
      .filter(
        (field) =>
          eidosFileTypeRefQueryCapabilities(field.valueType, {
            isRecordLabel: field.id === this.tables.get(tableId)?.labelFieldId,
            contextualRowId:
              field.kind === "lookup" &&
              typeof field.valueType === "object" &&
              field.valueType.element === "row-id",
          }).searchable
      )
      .map((field) => field.id)
    const defaultSearchable = fields
      .filter(
        (field) => field.systemRole === null && searchable.includes(field.id)
      )
      .map((field) => field.id)
    const searchFields =
      query.searchFields?.filter((id) => searchable.includes(id)) ??
      defaultSearchable
    return {
      ...(query.search && searchFields.length > 0
        ? {
            search: {
              text: query.search,
              fields: searchFields,
            },
          }
        : {}),
      ...(query.filter ? { filter: this.runtimeFilter(query.filter) } : {}),
      ...(query.sorts?.length
        ? {
            sort: query.sorts.map((sort) => ({
              fieldId: sort.field,
              direction: sort.direction,
              ...(sort.nulls ? { nulls: sort.nulls } : {}),
            })),
          }
        : {}),
      ...(query.manualOrderViewId &&
      !query.sorts?.length &&
      this.runtimeCapabilities?.viewRowOrderVersion === 1
        ? { manualOrderViewId: query.manualOrderViewId }
        : {}),
    }
  }

  private runtimeFilter(group: EidosFileFilterGroup): FilterNode {
    const node: FilterNode = {
      op: group.conjunction,
      args: group.children.map((child) =>
        child.type === "group"
          ? this.runtimeFilter(child)
          : this.runtimeFilterRule(child.field, child.operator, child.value)
      ),
    }
    return group.negated ? { op: "not", arg: node } : node
  }

  private runtimeFilterRule(
    fieldId: string,
    operator: EidosFileFilterOperator,
    raw: unknown
  ): FilterNode {
    const field = this.fields.get(fieldId)
    const list =
      typeof field?.valueType === "object" ||
      field?.valueType === "multi-select" ||
      field?.valueType === "relation" ||
      field?.valueType === "file"
    const elementField = field
      ? {
          ...field,
          valueType:
            typeof field.valueType === "object"
              ? field.valueType.element
              : field.valueType === "multi-select"
                ? ("select" as const)
                : field.valueType === "relation"
                  ? ("row-id" as const)
                  : field.valueType === "file"
                    ? ("file-entry" as const)
                    : field.valueType,
        }
      : undefined
    if (operator === "is-in-calendar-window") {
      if (!isEidosFileCalendarWindowValue(raw))
        throw new TypeError("Calendar window is invalid")
      return { op: "calendar-window", fieldId, ...raw }
    }
    if (operator === "is-in-calendar-period") {
      if (!isEidosFileCalendarPeriodValue(raw))
        throw new TypeError("Calendar period is invalid")
      return { op: "calendar-period", fieldId, ...raw }
    }
    if (operator === "is-on-calendar-day") {
      throw new TypeError("Retired date filters require an explicit upgrade")
    }
    if (operator === "is-relative-to-today") {
      throw new TypeError("Retired date filters require an explicit upgrade")
    }
    if (operator === "is-between") {
      if (!Array.isArray(raw) || raw.length !== 2) {
        throw new TypeError("Between filter requires two operands")
      }
      const [rawLower, rawUpper] = raw
      const lower = elementField
        ? this.runtimeValue(elementField, rawLower)
        : (rawLower as LogicalValue)
      const upper = elementField
        ? this.runtimeValue(elementField, rawUpper)
        : (rawUpper as LogicalValue)
      if (lower === null || upper === null) {
        throw new TypeError("Between filter requires non-null operands")
      }
      return { op: "between", fieldId, lower, upper }
    }
    const values = (Array.isArray(raw) ? raw : [raw ?? null]).map((value) =>
      elementField
        ? this.runtimeValue(elementField, value)
        : (value as LogicalValue)
    )
    if (operator === "is-empty") {
      return list
        ? { op: "eq", fieldId, value: [] }
        : { op: "is-null", fieldId }
    }
    if (operator === "is-not-empty") {
      return list
        ? { op: "ne", fieldId, value: [] }
        : { op: "is-not-null", fieldId }
    }
    if (values.some((value) => value === null)) {
      throw new TypeError(`Filter ${operator} requires a non-null operand`)
    }
    const operands = values as FilterOperand[]
    const requireScalar = (): FilterOperand => {
      const value = operands[0]
      if (value === undefined) {
        throw new TypeError(`Filter ${operator} requires an operand`)
      }
      return value
    }
    switch (operator) {
      case "equals":
        return { op: "eq", fieldId, value: requireScalar() }
      case "not-equals":
        return { op: "ne", fieldId, value: requireScalar() }
      case "contains":
        return list
          ? { op: "has-any", fieldId, values: [requireScalar()] }
          : { op: "contains", fieldId, value: String(requireScalar()) }
      case "not-contains":
        return {
          op: "not",
          arg: list
            ? { op: "has-any", fieldId, values: [requireScalar()] }
            : { op: "contains", fieldId, value: String(requireScalar()) },
        }
      case "starts-with":
        return { op: "starts-with", fieldId, value: String(requireScalar()) }
      case "ends-with":
        return { op: "ends-with", fieldId, value: String(requireScalar()) }
      case "greater-than":
        return { op: "gt", fieldId, value: requireScalar() }
      case "greater-than-or-equal":
        return { op: "gte", fieldId, value: requireScalar() }
      case "less-than":
        return { op: "lt", fieldId, value: requireScalar() }
      case "less-than-or-equal":
        return { op: "lte", fieldId, value: requireScalar() }
      case "is-all-of":
        return { op: "has-all", fieldId, values: operands }
      case "is-any-of":
        return list
          ? { op: "has-any", fieldId, values: operands }
          : { op: "in", fieldId, values: operands }
      case "is-none-of": {
        const arg: FilterNode = list
          ? { op: "has-any", fieldId, values: operands }
          : { op: "in", fieldId, values: operands }
        return { op: "not", arg }
      }
    }
  }

  private editorFilter(node?: FilterNode): EidosFileFilterGroup | null {
    const filter = this.editorFilterNode(node)
    if (!filter) return null
    return filter.type === "group"
      ? filter
      : { type: "group", conjunction: "and", children: [filter] }
  }

  private editorFilterNode(
    node?: FilterNode
  ): EidosFileFilterRule | EidosFileFilterGroup | null {
    if (!node) return null
    if (node.op === "not") {
      if (node.arg.op === "contains") {
        return {
          type: "rule",
          field: node.arg.fieldId,
          operator: "not-contains",
          value: node.arg.value,
        }
      }
      if (node.arg.op === "in" || node.arg.op === "has-any") {
        return {
          type: "rule",
          field: node.arg.fieldId,
          operator: "is-none-of",
          value: node.arg.values as never,
        }
      }
      const nested = this.editorFilterNode(node.arg)
      const group: EidosFileFilterGroup =
        nested?.type === "group"
          ? nested
          : {
              type: "group",
              conjunction: "and",
              children: nested ? [nested] : [],
            }
      return { ...group, negated: !group.negated }
    }
    if (node.op === "and" || node.op === "or") {
      return {
        type: "group",
        conjunction: node.op,
        children: node.args.flatMap((child) => {
          const filter = this.editorFilterNode(child)
          return filter ? [filter] : []
        }),
      }
    }
    if (node.op === "between") {
      return {
        type: "rule",
        field: node.fieldId,
        operator: "is-between",
        value: [node.lower, node.upper] as never,
      }
    }
    if (node.op === "calendar-window") {
      return {
        type: "rule",
        field: node.fieldId,
        operator: "is-in-calendar-window",
        value: {
          direction: node.direction,
          unit: node.unit,
          count: node.count,
        },
      }
    }
    if (node.op === "calendar-period") {
      return {
        type: "rule",
        field: node.fieldId,
        operator: "is-in-calendar-period",
        value: { unit: node.unit, offset: node.offset },
      }
    }
    if (node.op === "calendar-day") {
      return {
        type: "rule",
        field: node.fieldId,
        operator: "is-on-calendar-day",
        value: {
          day: node.day,
          timeZone: node.timeZone,
          timeZoneData: node.timeZoneData,
        },
      }
    }
    if (node.op === "relative-date") {
      return {
        type: "rule",
        field: node.fieldId,
        operator: "is-relative-to-today",
        value: { direction: node.direction, unit: node.unit },
      }
    }
    const operators: Partial<
      Record<FilterNode["op"], EidosFileFilterOperator>
    > = {
      "is-null": "is-empty",
      "is-not-null": "is-not-empty",
      eq: "equals",
      ne: "not-equals",
      gt: "greater-than",
      gte: "greater-than-or-equal",
      lt: "less-than",
      lte: "less-than-or-equal",
      contains: "contains",
      "starts-with": "starts-with",
      "ends-with": "ends-with",
      in: "is-any-of",
      "has-any": "is-any-of",
      "has-all": "is-all-of",
      "relation-has": "is-any-of",
    }
    let operator = operators[node.op]
    if (!operator || !("fieldId" in node)) return null
    const value =
      "values" in node
        ? node.values
        : "value" in node
          ? node.value
          : "rowId" in node
            ? [node.rowId]
            : undefined
    const field = this.fields.get(node.fieldId)
    const list =
      typeof field?.valueType === "object" ||
      field?.valueType === "multi-select" ||
      field?.valueType === "relation" ||
      field?.valueType === "file"
    if (
      list &&
      Array.isArray(value) &&
      value.length === 0 &&
      (node.op === "eq" || node.op === "ne")
    ) {
      operator = node.op === "eq" ? "is-empty" : "is-not-empty"
    }
    return {
      type: "rule",
      field: node.fieldId,
      operator,
      ...(value === undefined ||
      operator === "is-empty" ||
      operator === "is-not-empty"
        ? {}
        : { value: value as never }),
    }
  }

  private savedViewQuery(
    filter: EidosFileFilterGroup | null,
    sorts: NonNullable<CreateEidosFileViewInput["sorts"]>
  ): SavedViewQuery {
    return {
      ...(filter ? { filter: this.runtimeFilter(filter) } : {}),
      ...(sorts.length
        ? {
            sort: sorts.map((sort) => ({
              fieldId: sort.field,
              direction: sort.direction,
              ...(sort.nulls ? { nulls: sort.nulls } : {}),
            })),
          }
        : {}),
    }
  }

  private viewLayout(
    properties: Record<string, unknown> | null | undefined,
    orderMap: Record<string, number> | null | undefined,
    hiddenFields: string[] | undefined
  ): JsonObject {
    const entries = orderMap
      ? Object.entries(orderMap)
          .sort((left, right) => left[1] - right[1])
          .map(([id]) => id)
      : undefined
    return {
      ...(properties ?? {}),
      ...(entries ? { fieldOrder: entries } : {}),
      ...(hiddenFields ? { hiddenFields } : {}),
    } as JsonObject
  }

  private editorOrderMap(layout: JsonObject): Record<string, number> | null {
    const order = this.layoutFieldOrder({ layout } as ViewDescriptor)
    return order.length
      ? Object.fromEntries(order.map((id, index) => [id, index]))
      : null
  }

  private layoutFieldOrder(view: Pick<ViewDescriptor, "layout">): string[] {
    return Array.isArray(view.layout.fieldOrder)
      ? view.layout.fieldOrder.filter(
          (value): value is string => typeof value === "string"
        )
      : []
  }

  private completeVisibleFieldOrder(
    view: Pick<ViewDescriptor, "layout">,
    tableId: string
  ): string[] {
    const hidden = new Set(this.editorHiddenFields(view.layout))
    const visible = (this.fieldsByTable.get(tableId) ?? []).filter(
      (field) =>
        field.systemRole === null &&
        field.settings.hidden !== true &&
        !hidden.has(field.id)
    )
    const visibleIds = new Set(visible.map((field) => field.id))
    const stored = this.layoutFieldOrder(view).filter((fieldId) =>
      visibleIds.has(fieldId)
    )
    const storedIds = new Set(stored)
    return [
      ...stored,
      ...visible
        .map((field) => field.id)
        .filter((fieldId) => !storedIds.has(fieldId)),
    ]
  }

  private editorHiddenFields(layout: JsonObject): string[] {
    return Array.isArray(layout.hiddenFields)
      ? layout.hiddenFields.filter(
          (value): value is string => typeof value === "string"
        )
      : []
  }

  private newField(
    field: CreateEidosFileFieldInput,
    clientKey: string,
    position: string
  ): NewField {
    const kind = field.type === "rating" ? "integer" : field.type
    const settings = {
      ...(field.property ?? {}),
      ...(field.type === "rating"
        ? {
            display: {
              ...(typeof field.property?.display === "object" &&
              field.property.display !== null &&
              !Array.isArray(field.property.display)
                ? field.property.display
                : {}),
              kind: "rating",
            },
          }
        : {}),
    } as JsonObject
    return {
      clientKey,
      name: field.name,
      kind,
      position,
      settings,
      ...(kind === "formula"
        ? { definition: this.formulaDefinition(field.property) }
        : {}),
      ...(kind === "lookup"
        ? { definition: this.lookupDefinition(field.property) }
        : {}),
      ...(kind === "relation"
        ? { definition: this.relationDefinition(field.property) }
        : {}),
    } as NewField
  }

  private formulaDefinition(
    property: Record<string, unknown> | null | undefined
  ): FormulaDefinition {
    return {
      sourceText: String(property?.formula ?? ""),
      resultType: String(
        property?.displayType ?? "text"
      ) as FormulaDefinition["resultType"],
    }
  }

  private lookupDefinition(
    property: Record<string, unknown> | null | undefined
  ): LookupDefinition {
    return {
      relationFieldId: String(property?.relationField ?? ""),
      targetFieldId: String(property?.targetField ?? ""),
      aggregate: String(
        property?.aggregate ?? "values"
      ) as LookupDefinition["aggregate"],
      distinctValues: property?.distinct === true,
    }
  }

  private relationDefinition(
    property: Record<string, unknown> | null | undefined
  ): RelationDefinition {
    if (property?.direction === "inverse") {
      return {
        direction: "inverse",
        targetTableId: String(property.targetTableId ?? ""),
        cardinality: "many",
        inverseOfFieldId: String(property.sourceFieldId ?? ""),
      }
    }
    return {
      direction: "forward",
      targetTableId: String(property?.targetTableId ?? ""),
      cardinality:
        property?.cardinality === "one" || property?.multiple === false
          ? "one"
          : "many",
      onDelete: ["restrict", "detach", "preserve"].includes(
        String(property?.onDelete)
      )
        ? (property?.onDelete as "restrict" | "detach" | "preserve")
        : "restrict",
    }
  }

  private displayType(type: TypeRef): string {
    return typeof type === "object" ? type.element : type
  }

  private executionKey(tableId: string, query: EidosFileRowQuery): string {
    return canonicalizeEidosFileJson({
      tableId,
      query: this.runtimeQuery(tableId, query),
      calendar: this.executionCalendar(query) ?? null,
    })
  }

  private queryExecution(
    tableId: string,
    query: EidosFileRowQuery
  ): { calendar?: EidosFileCalendarContext; referenceInstant?: string } {
    const reference =
      query.referenceInstant ??
      this.queryReferences.get(this.executionKey(tableId, query))
    const calendar = this.executionCalendar(query)
    return {
      ...(calendar ? { calendar } : {}),
      ...(reference ? { referenceInstant: reference } : {}),
    }
  }

  private executionCalendar(
    query: EidosFileRowQuery
  ): EidosFileCalendarContext | undefined {
    if (query.calendar) return query.calendar
    const profile = EIDOS_FILE_CALENDAR_TIME_ZONE_DATA
    if (
      !this.runtimeCapabilities?.calendarPeriodTimeZoneData?.includes(
        profile
      ) ||
      ![...this.fields.values()].some((field) => field.todayDependent)
    )
      return undefined
    return {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      timeZoneData: profile,
      weekStartsOn: 1,
    }
  }

  async previewRowCount(tableId: string, query: EidosFileRowQuery) {
    this.assertTable(tableId)
    return this.countRows(tableId, this.runtimeQuery(tableId, query), {
      calendar: this.executionCalendar(query),
    })
  }

  private async countRows(
    tableId: string,
    query: RowQuery,
    execution: {
      calendar?: EidosFileCalendarContext
      referenceInstant?: string
    } = {}
  ): Promise<number> {
    const result = await this.runtime.aggregate(
      {
        tableId,
        query,
        items: [{ key: "count", op: "count-all" }],
        ...execution,
      },
      this.context("count")
    )
    const count = result.results[0]
    return Number(count && "value" in count ? count.value : 0)
  }

  private requiresStructuredColumnStat(
    config: EidosFileColumnStatConfig
  ): boolean {
    if (config.type.startsWith("relation-")) return true
    if (
      config.type === "percent-checked" ||
      config.type === "percent-unchecked"
    ) {
      return true
    }
    if (config.type !== "count-empty") return false
    const valueType = this.fields.get(config.fieldId)?.valueType
    return (
      typeof valueType === "object" ||
      valueType === "file" ||
      valueType === "multi-select" ||
      valueType === "relation"
    )
  }

  private async calculateStructuredColumnStats(
    tableId: string,
    configs: EidosFileColumnStatConfig[],
    query: EidosFileRowQuery
  ): Promise<EidosFileColumnStatResult[]> {
    const values = new Map(
      configs.map((config) => [config.fieldId, [] as unknown[]])
    )
    let cursor: string | undefined
    do {
      const selected = [...values.keys()]
      const page = await this.runtime.queryRows(
        {
          tableId,
          query: this.runtimeQuery(tableId, query),
          ...this.queryExecution(tableId, query),
          projection: { fields: selected, resolveRelations: [] },
          limit: DEFAULT_PAGE_SIZE,
          ...(cursor ? { cursor } : {}),
        },
        this.context("relation-stats")
      )
      page.rows.forEach((row) => {
        row.values.forEach((value, index) => {
          const bucket = values.get(selected[index]!)!
          bucket.push(value)
        })
      })
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return configs.map((config) => {
      const rows = values.get(config.fieldId) ?? []
      const lists = rows.map((value) => (Array.isArray(value) ? value : []))
      const targets = lists.flat().map(String)
      const nonEmptyRows = lists.filter((value) => value.length > 0).length
      const checkedRows = rows.filter(
        (value) => value === true || value === 1 || value === "1"
      ).length
      const percentage = (count: number) =>
        rows.length === 0 ? 0 : Math.round((count / rows.length) * 10_000) / 100
      const value =
        config.type === "relation-value-count"
          ? targets.length
          : config.type === "relation-row-count"
            ? nonEmptyRows
            : config.type === "relation-distinct-target-count"
              ? new Set(targets).size
              : config.type === "percent-checked"
                ? percentage(checkedRows)
                : config.type === "percent-unchecked"
                  ? percentage(rows.length - checkedRows)
                  : config.type === "count-empty"
                    ? rows.length - nonEmptyRows
                    : null
      return { ...config, value }
    })
  }

  private rowMutationResult(
    tableId: string,
    row: EidosFileRow,
    revision: string
  ): Promise<EidosFileRowMutationResult> {
    return this.countRows(tableId, {}).then((rowCount) => ({
      tableId,
      row,
      rowCount,
      revision: BigInt(revision),
    }))
  }

  private statValue(
    config: EidosFileColumnStatConfig,
    value: LogicalValue
  ): string | number | null {
    if (value === null) return null
    if (typeof value === "number") return value
    if (typeof value === "string") {
      if (
        config.type === "count-all" ||
        config.type === "count-non-null" ||
        config.type === "count-distinct" ||
        config.type === "count-empty"
      ) {
        const count = Number(value)
        return Number.isSafeInteger(count) ? count : value
      }
      const field = this.fields.get(config.fieldId)
      if (
        field?.valueType === "number" ||
        config.type === "average" ||
        config.type === "percent-checked" ||
        config.type === "percent-unchecked"
      ) {
        const numeric = Number(value)
        return Number.isFinite(numeric) ? numeric : value
      }
      return value
    }
    return String(value)
  }

  private indexSchema(): void {
    this.tables = new Map(
      this.schema
        .filter(
          (object): object is TableDescriptor => object.object === "table"
        )
        .map((table) => [table.id, table])
    )
    this.fields = new Map(
      this.schema
        .filter(
          (object): object is FieldDescriptor => object.object === "field"
        )
        .map((field) => [field.id, field])
    )
    this.fieldsByTable = new Map()
    for (const field of this.fields.values()) {
      const list = this.fieldsByTable.get(field.tableId) ?? []
      list.push(field)
      this.fieldsByTable.set(field.tableId, list)
    }
    for (const list of this.fieldsByTable.values()) list.sort(this.positionSort)
    this.views = new Map(
      this.schema
        .filter((object): object is ViewDescriptor => object.object === "view")
        .map((view) => [view.id, view])
    )
  }

  private acceptRevision(revision: string): void {
    if (this.runtimeSnapshot)
      this.runtimeSnapshot = { ...this.runtimeSnapshot, revision }
    this.cursorCache.clear()
    this.queryReferences.clear()
  }

  private revision(): string {
    if (!this.runtimeSnapshot)
      throw new Error("Editor Runtime is not initialized")
    return this.runtimeSnapshot.revision
  }

  private editorRevision(): bigint {
    return BigInt(this.revision())
  }

  private assertTable(tableId: string): TableDescriptor {
    const table = this.tables.get(tableId)
    if (!table) throw new Error(`Table not found: ${tableId}`)
    return table
  }

  private assertField(fieldId: string, tableId?: string): FieldDescriptor {
    const field = this.fields.get(fieldId)
    if (!field || (tableId !== undefined && field.tableId !== tableId)) {
      throw new Error(`Field not found: ${fieldId}`)
    }
    return field
  }

  private assertView(viewId: string): ViewDescriptor {
    const view = this.views.get(viewId)
    if (!view) throw new Error(`View not found: ${viewId}`)
    return view
  }

  private nextPosition(values: Array<{ position: string }>): number {
    return (
      values.reduce(
        (maximum, value) => Math.max(maximum, Number(value.position) || 0),
        0
      ) + 1
    )
  }

  private positionSort = <T extends { position: string }>(left: T, right: T) =>
    BigInt(left.position) < BigInt(right.position)
      ? -1
      : BigInt(left.position) > BigInt(right.position)
        ? 1
        : 0

  private context(prefix: string) {
    return {
      requestId: `${prefix}-${this.requestNamespace}-${++this.sequence}`,
      deadlineMilliseconds: 30_000,
    }
  }

  private id(prefix: string): string {
    return `${prefix}-${++this.sequence}`
  }
}
