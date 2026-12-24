// The browser ESM entry bundles its own byte helpers and also runs in Node.
// Using it keeps the shared CSV runtime portable instead of leaking Node's
// global `Buffer` requirement into Web Workers.
import { parse } from "csv-parse/browser/esm/sync"

import { EidosFileError } from "./errors"
import { eidosFileFieldDisplayValues } from "./field-conversion"
import type { EidosFileRuntime } from "./runtime"
import { isCanonicalEidosFileDate, normalizeEidosFileInstant } from "./temporal"
import type {
  EidosFileCsvExportColumn,
  EidosFileFieldInfo,
  EidosFileCsvFieldType,
  EidosFileCsvImportColumn,
  EidosFileCsvImportIssue,
  EidosFileCsvImportOptions,
  EidosFileCsvImportPlan,
  EidosFileCsvImportResult,
  EidosFileRow,
} from "./types"

export const EIDOS_FILE_CSV_PREVIEW_ROW_COUNT = 5
export const EIDOS_FILE_CSV_INFERENCE_ROW_COUNT = 1_000

function encodeCsvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function encodeEidosFileCsvRecord(values: readonly string[]): string {
  return `${values.map(encodeCsvCell).join(",")}\r\n`
}

export function eidosFileCsvExportHeader(
  columns: readonly EidosFileCsvExportColumn[]
): string {
  return encodeEidosFileCsvRecord(columns.map((column) => column.name))
}

export function createEidosFileCsvRowEncoder(
  fields: readonly EidosFileFieldInfo[],
  columns: readonly EidosFileCsvExportColumn[]
): (row: EidosFileRow) => string {
  const fieldsByColumn = new Map(
    fields.map((field) => [field.tableColumnName, field])
  )
  const resolvedFields = columns.map((column) => {
    const field = fieldsByColumn.get(column.columnName)
    if (!field) {
      throw new EidosFileError(
        "field-not-found",
        `Eidos File field not found: ${column.columnName}`
      )
    }
    return field
  })

  return (row) =>
    encodeEidosFileCsvRecord(
      resolvedFields.map((field) => {
        return eidosFileFieldDisplayValues(
          field,
          row[field.tableColumnName] ?? null
        ).join(", ")
      })
    )
}

interface ParsedCsv {
  header: string[]
  rows: string[][]
  skippedRowCount: number
  issues: EidosFileCsvImportIssue[]
}

function invalidCsv(error: unknown): EidosFileError {
  const candidate = error as { code?: string; lines?: number; message?: string }
  if (candidate.code === "CSV_QUOTE_NOT_CLOSED") {
    return new EidosFileError(
      "invalid-csv",
      `CSV parsing failed: unclosed quote at line ${candidate.lines ?? "unknown"}`
    )
  }
  if (candidate.code === "CSV_INVALID_CLOSING_QUOTE") {
    return new EidosFileError(
      "invalid-csv",
      "CSV parsing failed: invalid closing quote"
    )
  }
  return new EidosFileError(
    "invalid-csv",
    `CSV parsing failed: ${candidate.message ?? String(error)}`
  )
}

function parseCsv(content: string, hasHeader = true): ParsedCsv {
  if (!content.trim()) {
    throw new EidosFileError("invalid-csv", "CSV file is empty")
  }
  let records: string[][]
  let malformedRows = 0
  try {
    const parseOptions = {
      bom: true,
      columns: false,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      skip_records_with_error: true,
      on_skip: (): undefined => {
        malformedRows += 1
        return undefined
      },
    }
    records = parse(content, parseOptions) as string[][]
  } catch (error) {
    throw invalidCsv(error)
  }
  if (records.length === 0 || records[0].length === 0) {
    throw new EidosFileError("invalid-csv", "CSV header is missing")
  }
  const firstRecord = records[0]
  const header = hasHeader
    ? firstRecord.map((value) => String(value ?? "").trim())
    : firstRecord.map((_, index) => `Column ${index + 1}`)
  const rows: string[][] = []
  let inconsistentRows = 0
  for (const record of hasHeader ? records.slice(1) : records) {
    if (record.length !== header.length) {
      inconsistentRows += 1
      continue
    }
    rows.push(record.map((value) => String(value ?? "")))
  }
  const issues: EidosFileCsvImportIssue[] = []
  if (malformedRows > 0) {
    issues.push({
      code: "malformed-row",
      count: malformedRows,
      message: `${malformedRows} malformed row${malformedRows === 1 ? " was" : "s were"} skipped`,
    })
  }
  if (inconsistentRows > 0) {
    issues.push({
      code: "inconsistent-column-count",
      count: inconsistentRows,
      message: `${inconsistentRows} row${inconsistentRows === 1 ? " has" : "s have"} a different column count and will be skipped`,
    })
  }
  return {
    header,
    rows,
    skippedRowCount: malformedRows + inconsistentRows,
    issues,
  }
}

function uniqueName(name: string, used: Set<string>, fallback: string): string {
  const base = name.trim() || fallback
  let candidate = base
  let suffix = 2
  while (used.has(candidate.toLocaleLowerCase())) {
    candidate = `${base} ${suffix}`
    suffix += 1
  }
  used.add(candidate.toLocaleLowerCase())
  return candidate
}

function isIsoDate(value: string): boolean {
  return isCanonicalEidosFileDate(value)
}

// Only the new-table planner accepts year-first shorthand. Leave invalid
// spellings intact so the normal Date validator can report their row.
function normalizeCsvDate(value: string): string {
  const match = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(value.trim())
  if (!match) return value
  return `${match[1]}-${match[3]!.padStart(2, "0")}-${match[4]!.padStart(2, "0")}`
}

function isIsoDateTime(value: string): boolean {
  try {
    normalizeEidosFileInstant(value)
    return true
  } catch {
    return false
  }
}

function isUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

export function inferEidosFileColumnType(
  values: readonly string[]
): EidosFileCsvFieldType {
  return inferColumnType(values, isIsoDate)
}

function inferColumnType(
  values: readonly string[],
  isDate: (value: string) => boolean
): EidosFileCsvFieldType {
  const populated = values.map((value) => value.trim()).filter(Boolean)
  if (populated.length === 0) return "text"
  if (populated.every((value) => /^(?:true|false)$/i.test(value))) {
    return "checkbox"
  }
  if (
    populated.every((value) =>
      /^(?:0|-[1-9][0-9]*|[1-9][0-9]*)$/.test(value)
    ) &&
    populated.some((value) => {
      const integer = BigInt(value)
      return (
        integer < BigInt(Number.MIN_SAFE_INTEGER) ||
        integer > BigInt(Number.MAX_SAFE_INTEGER)
      )
    })
  ) {
    return "integer"
  }
  if (
    populated.every((value) => /^[+-]?[0-9]+$/.test(value)) &&
    !populated.every((value) => /^(?:0|-[1-9][0-9]*|[1-9][0-9]*)$/.test(value))
  ) {
    return "text"
  }
  if (
    populated.every((value) => value !== "" && Number.isFinite(Number(value)))
  ) {
    return "number"
  }
  if (populated.every(isDate)) return "date"
  if (populated.every(isIsoDateTime)) return "datetime"
  if (populated.every(isUrl)) return "url"
  return "text"
}

const IMAGE_COLUMN_NAME =
  /(?:^|[\s_-])(?:avatar|cover|image|img|logo|photo|picture|thumb|thumbnail)(?:$|[\s_-])/iu
const IMAGE_PATH_SUFFIX = /\.(?:avif|bmp|gif|ico|jpe?g|png|webp)$/iu

function imageUrlDisplaySettings(
  sourceName: string,
  values: string[],
  type: EidosFileCsvFieldType
): Record<string, unknown> | undefined {
  if (type !== "url") return undefined
  const populated = values.map((value) => value.trim()).filter(Boolean)
  if (populated.length === 0) return undefined
  const parsed = populated.flatMap((value) => {
    try {
      const url = new URL(value)
      return url.protocol === "https:" && !url.username && !url.password
        ? [url]
        : []
    } catch {
      return []
    }
  })
  if (parsed.length !== populated.length) return undefined
  const imageNamed = IMAGE_COLUMN_NAME.test(sourceName.trim())
  const imageSuffixed = parsed.every((url) =>
    IMAGE_PATH_SUFFIX.test(url.pathname)
  )
  return imageNamed || imageSuffixed
    ? { display: { kind: "image" } }
    : undefined
}

function defaultTableName(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^.]+$/, "").trim()
  return withoutExtension || "Imported table"
}

function buildColumns(
  header: string[],
  rows: string[][]
): EidosFileCsvImportColumn[] {
  const usedNames = new Set<string>()
  return header.map((sourceName, sourceIndex) => {
    const name = uniqueName(sourceName, usedNames, `Column ${sourceIndex + 1}`)
    if (sourceIndex === 0) {
      return {
        sourceIndex,
        sourceName,
        name,
        columnName: name,
        type: "record-label",
      }
    }
    const values = rows
      .slice(0, EIDOS_FILE_CSV_INFERENCE_ROW_COUNT)
      .map((row) => row[sourceIndex] ?? "")
    const type = inferColumnType(values, (value) =>
      isIsoDate(normalizeCsvDate(value))
    )
    const settings = imageUrlDisplaySettings(sourceName, values, type)
    return {
      sourceIndex,
      sourceName,
      name,
      columnName: name,
      type,
      ...(settings ? { settings } : {}),
    }
  })
}

export function planEidosFileCsvImport(
  file: { name: string; content: string },
  options: EidosFileCsvImportOptions = {}
): EidosFileCsvImportPlan {
  const { plan, parsed } = buildImportPlan(file, options)
  parsed.rows.forEach((row, rowIndex) =>
    eidosFileCsvRowToEidosFileRow(row, rowIndex + 2, plan)
  )
  return plan
}

/** Prepare a new table; blank Checkbox cells explicitly become false. */
export function prepareEidosFileCsvImport(
  file: { name: string; content: string },
  options: EidosFileCsvImportOptions = {}
): { plan: EidosFileCsvImportPlan; rows: EidosFileRow[]; csv: string } {
  const { plan, parsed } = buildImportPlan(file, options)
  const rows = parsed.rows.map((row, rowIndex) =>
    eidosFileCsvRowToEidosFileRow(row, rowIndex + 2, plan)
  )
  return {
    plan,
    rows,
    // Runtime.importCsv imports into an existing schema and preserves NULL.
    // Encode the new-table plan explicitly, without changing source bytes or
    // the other columns' parsed text, order, or CSV quoting semantics.
    csv:
      encodeEidosFileCsvRecord(parsed.header) +
      parsed.rows
        .map((row, index) => {
          const values = [...row]
          for (const column of plan.columns) {
            if (column.type === "date") {
              values[column.sourceIndex] = String(
                rows[index]![column.columnName] ?? ""
              )
            } else if (column.type === "checkbox") {
              values[column.sourceIndex] =
                rows[index]![column.columnName] === 1 ? "true" : "false"
            }
          }
          return encodeEidosFileCsvRecord(values)
        })
        .join(""),
  }
}

export function importEidosFileCsv(
  eidosFile: EidosFileRuntime,
  file: { name: string; content: string },
  options: EidosFileCsvImportOptions = {}
): EidosFileCsvImportResult {
  const { plan, rows } = prepareEidosFileCsvImport(file, options)
  const table = eidosFile.importTable(
    {
      name: plan.tableName,
      fields: plan.columns.map((column) => ({
        name: column.name,
        columnName: column.columnName,
        type: column.type === "record-label" ? "text" : column.type,
        isRecordLabel: column.type === "record-label",
        ...(column.settings ? { property: column.settings } : {}),
      })),
    },
    rows
  )
  return {
    table,
    importedRowCount: rows.length,
    skippedRowCount: plan.skippedRowCount,
  }
}

function buildImportPlan(
  file: { name: string; content: string },
  options: EidosFileCsvImportOptions
): { plan: EidosFileCsvImportPlan; parsed: ParsedCsv } {
  const parsed = parseCsv(file.content)
  const plan = createEidosFileCsvImportPlan(
    {
      fileName: file.name,
      header: parsed.header,
      inferenceRows: parsed.rows,
      rowCount: parsed.rows.length,
      skippedRowCount: parsed.skippedRowCount,
      sampleRows: parsed.rows.slice(0, EIDOS_FILE_CSV_PREVIEW_ROW_COUNT),
      issues: parsed.issues,
    },
    options
  )
  return { plan, parsed }
}

export interface EidosFileCsvImportPlanSource {
  fileName: string
  header: string[]
  inferenceRows: string[][]
  rowCount: number
  skippedRowCount: number
  sampleRows: string[][]
  issues: EidosFileCsvImportIssue[]
}

export function createEidosFileCsvImportPlan(
  source: EidosFileCsvImportPlanSource,
  options: EidosFileCsvImportOptions = {}
): EidosFileCsvImportPlan {
  const columns = buildColumns(source.header, source.inferenceRows)
  const overrides = new Map(
    (options.columns ?? []).map((override) => [override.sourceIndex, override])
  )
  for (const column of columns) {
    const override = overrides.get(column.sourceIndex)
    if (!override) continue
    if (override.name !== undefined) {
      const name = override.name.trim()
      if (!name) {
        throw new EidosFileError(
          "invalid-csv",
          "CSV field names cannot be empty"
        )
      }
      column.name = name
    }
    if (column.type !== "record-label" && override.type) {
      column.type = override.type
      if (override.type !== "url") delete column.settings
    }
  }
  const tableName =
    options.tableName?.trim() || defaultTableName(source.fileName)
  return {
    fileName: source.fileName,
    tableName,
    rowCount: source.rowCount,
    skippedRowCount: source.skippedRowCount,
    columns,
    sampleRows: source.sampleRows.map((row) =>
      row.map((value, index) =>
        columns.find((column) => column.sourceIndex === index)?.type ===
          "checkbox" && !value.trim()
          ? "false"
          : value
      )
    ),
    issues: source.issues,
  }
}

function convertValue(
  value: string,
  type: EidosFileCsvImportColumn["type"],
  rowNumber: number,
  fieldName: string
): EidosFileRow[string] {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (type === "number") {
    const number = Number(trimmed)
    if (!Number.isFinite(number)) {
      throw new EidosFileError(
        "invalid-csv",
        `CSV row ${rowNumber}, field “${fieldName}” is not a number`
      )
    }
    return number
  }
  if (type === "integer") {
    if (!/^(?:0|-[1-9][0-9]*|[1-9][0-9]*)$/.test(trimmed)) {
      throw new EidosFileError(
        "invalid-csv",
        `CSV row ${rowNumber}, field “${fieldName}” is not a canonical integer`
      )
    }
    return BigInt(trimmed)
  }
  if (type === "checkbox") {
    if (!/^(?:true|false)$/i.test(trimmed)) {
      throw new EidosFileError(
        "invalid-csv",
        `CSV row ${rowNumber}, field “${fieldName}” is not true or false`
      )
    }
    return /^true$/i.test(trimmed) ? 1 : 0
  }
  if (type === "date") {
    if (!isIsoDate(trimmed)) {
      throw new EidosFileError(
        "invalid-csv",
        `CSV row ${rowNumber}, field “${fieldName}” is not a YYYY-MM-DD date`
      )
    }
    return trimmed
  }
  if (type === "datetime") {
    if (!isIsoDateTime(trimmed)) {
      throw new EidosFileError(
        "invalid-csv",
        `CSV row ${rowNumber}, field “${fieldName}” is not an RFC 3339 timestamp`
      )
    }
    return normalizeEidosFileInstant(trimmed, fieldName)
  }
  return value
}

/** Convert a CSV record for a new table, including blank Checkbox to false. */
export function eidosFileCsvRowToEidosFileRow(
  row: string[],
  rowNumber: number,
  plan: EidosFileCsvImportPlan
): EidosFileRow {
  return csvRowToEidosFileRow(row, rowNumber, plan, true)
}

function csvRowToEidosFileRow(
  row: string[],
  rowNumber: number,
  plan: EidosFileCsvImportPlan,
  newTable: boolean
): EidosFileRow {
  return Object.fromEntries(
    plan.columns.map((column) => {
      const value = row[column.sourceIndex] ?? ""
      if (newTable && column.type === "checkbox" && !value.trim()) {
        return [column.columnName, 0]
      }
      return [
        column.columnName,
        convertValue(
          newTable && column.type === "date" ? normalizeCsvDate(value) : value,
          column.type,
          rowNumber,
          column.name
        ),
      ]
    })
  )
}

/** Parse records for an existing table; blank cells retain SQL NULL semantics. */
export function parseEidosFileCsvRows(
  file: { name: string; content: string },
  plan: EidosFileCsvImportPlan,
  options: { hasHeader?: boolean } = {}
): EidosFileRow[] {
  const hasHeader = options.hasHeader ?? true
  return parseCsv(file.content, hasHeader).rows.map((row, rowIndex) =>
    csvRowToEidosFileRow(row, rowIndex + (hasHeader ? 2 : 1), plan, false)
  )
}
