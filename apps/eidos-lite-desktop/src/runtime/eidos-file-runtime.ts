import { createReadStream } from "node:fs"
import { stat, unlink } from "node:fs/promises"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import {
  createEidosFileCsvImportPlan,
  eidosFileCsvRowToEidosFileRow,
  EIDOS_FILE_CSV_INFERENCE_ROW_COUNT,
  EIDOS_FILE_CSV_PREVIEW_ROW_COUNT,
  type FileEntry,
  type EidosFileCsvImportIssue,
  type EidosFileCsvImportOptions,
  type EidosFileCsvImportPlan,
  type EidosFileCsvImportResult,
  type EidosFileRow,
  type RequestContext,
  type RuntimeHostBridge,
} from "@eidos.space/eidos-file"
import {
  NodeSqliteConnectionPort,
  hasSqliteHeader,
} from "@eidos.space/eidos-file/node-sqlite"
import { EidosRuntimeEditorDataSource } from "@eidos.space/eidos-file-ui/runtime-editor-data-source"
import { createEidosFileTableWithContent } from "@eidos.space/eidos-file-ui/create-table-with-content"

import {
  EIDOS_LITE_CSV_FILE_BYTES_MAX,
  type EidosLiteCsvOperationProgress,
} from "../shared/contracts"
import { assertPortableFsMeta, resolveVTabExtensionPath } from "./vtab-resolver"
import { prepareCachedCatalog } from "./files-catalog-index"
import {
  createFsMetaEidosFile,
  ensureFsMetaDirectoryField,
  type FsMetaCustomField,
} from "./fs-meta-file"
import type { FileMetadataSchema } from "../shared/contracts"
import { SPACE_FILE_METADATA_PATH } from "../shared/file-metadata"
import { SpaceMetadataConnectionPort } from "./space-metadata-connection"
import { beginLiteCsvImport } from "./lite-csv-native"
import {
  createRustRuntimeService,
  openRustRuntimeService,
  type RustRuntimeClient,
} from "./rust-runtime-adapter"

const MAX_CSV_ROWS = 2_000_000
const MAX_CSV_COLUMNS = 500
const MAX_CSV_CELL_BYTES = 1024 * 1024
const MAX_CSV_RECORD_BYTES = 8 * 1024 * 1024
const INSERT_BATCH_SIZE = 500
const COMPLETED_OPERATION_TTL_MS = 5 * 60_000
const MAX_RETAINED_OPERATIONS = 32
const MAX_RETAINED_CSV_PLANS = 32

export interface EidosLiteCsvFileSource {
  sourcePath: string
  fileName: string
  size: number
  modifiedAtMs: number
}

interface ActiveCsvOperation {
  controller: AbortController
  progress: EidosLiteCsvOperationProgress
}

function invalidCsv(message: string): Error {
  const error = new Error(message)
  error.name = "EidosFileCsvError"
  return error
}

function canceledCsv(): Error {
  const error = new Error("Eidos File CSV operation canceled")
  error.name = "EidosFileCsvCanceledError"
  return error
}

function assertNotCanceled(signal: AbortSignal): void {
  if (signal.aborted) throw canceledCsv()
}

function csvPlanValidationKey(
  source: EidosLiteCsvFileSource,
  options: EidosFileCsvImportOptions
): string {
  const types = [
    ...new Map(
      (options.columns ?? [])
        .filter((column) => column.type !== undefined)
        .map((column) => [column.sourceIndex, column.type] as const)
    ).entries(),
  ].sort(([left], [right]) => left - right)
  return JSON.stringify({
    sourcePath: source.sourcePath,
    fileName: source.fileName,
    size: source.size,
    modifiedAtMs: source.modifiedAtMs,
    types,
  })
}

function resolvedCsvPlanValidationKey(
  source: EidosLiteCsvFileSource,
  plan: EidosFileCsvImportPlan
): string {
  return csvPlanValidationKey(source, {
    columns: plan.columns.flatMap((column) =>
      column.type === "record-label"
        ? []
        : [{ sourceIndex: column.sourceIndex, type: column.type }]
    ),
  })
}

function configureRetainedCsvPlan(
  retained: EidosFileCsvImportPlan,
  options: EidosFileCsvImportOptions
): EidosFileCsvImportPlan {
  const overrides = new Map(
    (options.columns ?? []).map((column) => [column.sourceIndex, column])
  )
  const columns = retained.columns.map((column) => {
    const override = overrides.get(column.sourceIndex)
    const name = override?.name?.trim() ?? column.name
    if (!name) throw invalidCsv("CSV field names cannot be empty")
    return {
      ...column,
      name,
      columnName: name,
      ...(column.type !== "record-label" && override?.type
        ? { type: override.type }
        : {}),
    }
  })
  return {
    ...retained,
    tableName: options.tableName?.trim() || retained.tableName,
    columns,
  }
}

async function requireUnchangedCsv(
  source: EidosLiteCsvFileSource
): Promise<void> {
  const current = await stat(source.sourcePath)
  if (!current.isFile()) throw invalidCsv("The selected CSV is not a file")
  if (current.size > EIDOS_LITE_CSV_FILE_BYTES_MAX) {
    throw invalidCsv("CSV files larger than 1 GiB are not supported")
  }
  if (current.size !== source.size || current.mtimeMs !== source.modifiedAtMs) {
    throw invalidCsv(
      "The selected CSV changed; choose it again before importing"
    )
  }
}

function checkedCsvRecord(record: unknown): string[] {
  if (!Array.isArray(record)) throw invalidCsv("CSV record must be an array")
  if (record.length > MAX_CSV_COLUMNS) {
    throw invalidCsv(
      `CSV files cannot contain more than ${MAX_CSV_COLUMNS} columns`
    )
  }
  return record.map((value) => {
    const text = String(value ?? "")
    if (Buffer.byteLength(text, "utf8") > MAX_CSV_CELL_BYTES) {
      throw invalidCsv("A CSV cell exceeds the 1 MiB limit")
    }
    return text
  })
}

async function visitCsvRows(
  source: EidosLiteCsvFileSource,
  signal: AbortSignal,
  visit: (
    row: string[],
    rowNumber: number,
    header: string[]
  ) => Promise<void> | void,
  onProgress: (processedBytes: number, processedRows: number) => void
): Promise<{
  header: string[]
  rowCount: number
  malformedRows: number
  inconsistentRows: number
}> {
  assertNotCanceled(signal)
  const { parse } = await import("csv-parse")
  assertNotCanceled(signal)
  let malformedRows = 0
  const file = createReadStream(source.sourcePath, { signal })
  const parser = file.pipe(
    parse({
      bom: true,
      columns: false,
      relax_column_count: true,
      relax_quotes: true,
      max_record_size: MAX_CSV_RECORD_BYTES,
      skip_empty_lines: true,
      skip_records_with_error: true,
    })
  )
  const cancel = () => {
    const error = canceledCsv()
    file.destroy(error)
    parser.destroy(error)
  }
  signal.addEventListener("abort", cancel, { once: true })
  parser.on("skip", () => {
    malformedRows += 1
  })

  let header: string[] | null = null
  let rowCount = 0
  let inconsistentRows = 0
  let recordNumber = 0
  let lastProgressAt = 0
  const report = (force = false) => {
    const now = Date.now()
    if (!force && now - lastProgressAt < 100) return
    lastProgressAt = now
    onProgress(file.bytesRead, rowCount)
  }
  try {
    for await (const rawRecord of parser) {
      assertNotCanceled(signal)
      recordNumber += 1
      const record = checkedCsvRecord(rawRecord)
      if (!header) {
        if (record.length === 0) throw invalidCsv("CSV header is missing")
        header = record.map((value) => value.trim())
        continue
      }
      if (record.length !== header.length) {
        inconsistentRows += 1
        continue
      }
      rowCount += 1
      if (rowCount > MAX_CSV_ROWS) {
        throw invalidCsv(
          `CSV files cannot contain more than ${MAX_CSV_ROWS.toLocaleString()} rows`
        )
      }
      await visit(record, recordNumber, header)
      report()
    }
  } catch (error) {
    if (signal.aborted) throw canceledCsv()
    throw error
  } finally {
    signal.removeEventListener("abort", cancel)
    file.destroy()
    parser.destroy()
  }
  if (!header) throw invalidCsv("CSV file is empty")
  report(true)
  return { header, rowCount, malformedRows, inconsistentRows }
}

function csvIssues(
  malformedRows: number,
  inconsistentRows: number
): EidosFileCsvImportIssue[] {
  const issues: EidosFileCsvImportIssue[] = []
  if (malformedRows > 0) {
    issues.push({
      code: "malformed-row",
      count: malformedRows,
      message: `${malformedRows.toLocaleString()} malformed row${malformedRows === 1 ? " was" : "s were"} skipped`,
    })
  }
  if (inconsistentRows > 0) {
    issues.push({
      code: "inconsistent-column-count",
      count: inconsistentRows,
      message: `${inconsistentRows.toLocaleString()} row${inconsistentRows === 1 ? " has" : "s have"} a different column count and will be skipped`,
    })
  }
  return issues
}

async function planCsvFile(
  source: EidosLiteCsvFileSource,
  options: EidosFileCsvImportOptions,
  signal: AbortSignal,
  onProgress: (processedBytes: number, processedRows: number) => void
): Promise<EidosFileCsvImportPlan> {
  await requireUnchangedCsv(source)
  const inferenceRows: string[][] = []
  const sampleRows: string[][] = []
  let plan: EidosFileCsvImportPlan | null = null
  const summary = await visitCsvRows(
    source,
    signal,
    (row, rowNumber, header) => {
      if (sampleRows.length < EIDOS_FILE_CSV_PREVIEW_ROW_COUNT) {
        sampleRows.push(row)
      }
      if (inferenceRows.length < EIDOS_FILE_CSV_INFERENCE_ROW_COUNT) {
        inferenceRows.push(row)
        if (inferenceRows.length === EIDOS_FILE_CSV_INFERENCE_ROW_COUNT) {
          plan = createEidosFileCsvImportPlan(
            {
              fileName: source.fileName,
              header,
              inferenceRows,
              rowCount: 0,
              skippedRowCount: 0,
              sampleRows,
              issues: [],
            },
            options
          )
          inferenceRows.forEach((inferenceRow, index) =>
            eidosFileCsvRowToEidosFileRow(inferenceRow, index + 2, plan!)
          )
        }
        return
      }
      if (plan) eidosFileCsvRowToEidosFileRow(row, rowNumber, plan)
    },
    onProgress
  )
  let completedPlan = plan as EidosFileCsvImportPlan | null
  if (!completedPlan) {
    completedPlan = createEidosFileCsvImportPlan(
      {
        fileName: source.fileName,
        header: summary.header,
        inferenceRows,
        rowCount: summary.rowCount,
        skippedRowCount: summary.malformedRows + summary.inconsistentRows,
        sampleRows,
        issues: csvIssues(summary.malformedRows, summary.inconsistentRows),
      },
      options
    )
    inferenceRows.forEach((row, index) =>
      eidosFileCsvRowToEidosFileRow(row, index + 2, completedPlan!)
    )
  } else {
    completedPlan.rowCount = summary.rowCount
    completedPlan.skippedRowCount =
      summary.malformedRows + summary.inconsistentRows
    completedPlan.issues = csvIssues(
      summary.malformedRows,
      summary.inconsistentRows
    )
  }
  await requireUnchangedCsv(source)
  return completedPlan
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

async function importCsvFileIntoRuntime(
  targetPath: string,
  source: EidosLiteCsvFileSource,
  plan: EidosFileCsvImportPlan,
  signal: AbortSignal,
  onProgress: (processedBytes: number, processedRows: number) => void,
  onFinalizing: (processedRows: number) => void
): Promise<EidosFileCsvImportResult> {
  await requireUnchangedCsv(source)
  assertNotCanceled(signal)
  const pending = beginLiteCsvImport(targetPath, plan)
  const table = pending.table
  let importedRowCount = 0
  try {
    let batch: EidosFileRow[] = []
    const summary = await visitCsvRows(
      source,
      signal,
      async (row, rowNumber) => {
        assertNotCanceled(signal)
        batch.push(eidosFileCsvRowToEidosFileRow(row, rowNumber, plan))
        if (batch.length < INSERT_BATCH_SIZE) return
        pending.append(batch)
        importedRowCount += batch.length
        batch = []
        await nextTurn()
      },
      onProgress
    )
    if (batch.length > 0) {
      assertNotCanceled(signal)
      pending.append(batch)
      importedRowCount += batch.length
      batch = []
    }
    await requireUnchangedCsv(source)
    if (
      summary.rowCount !== plan.rowCount ||
      summary.malformedRows + summary.inconsistentRows !== plan.skippedRowCount
    ) {
      throw invalidCsv("The selected CSV changed while it was being imported")
    }
    onFinalizing(importedRowCount)
    pending.commit()
  } catch (error) {
    try {
      pending.rollback()
    } catch {
      // Preserve the original import failure or cancellation.
    }
    throw error
  }
  return {
    table,
    importedRowCount,
    skippedRowCount: plan.skippedRowCount,
  }
}

class EidosLiteCsvOperations {
  private readonly operations = new Map<string, ActiveCsvOperation>()
  private readonly retainedPlans = new Map<string, EidosFileCsvImportPlan>()

  constructor(
    private readonly targetPath: string,
    private readonly snapshot: () => Promise<
      Awaited<ReturnType<EidosRuntimeEditorDataSource["getSnapshot"]>>
    >
  ) {}

  preview(
    source: EidosLiteCsvFileSource,
    options: EidosFileCsvImportOptions,
    operationId: string
  ): Promise<EidosFileCsvImportPlan> {
    const validationKey = csvPlanValidationKey(source, options)
    return this.run(operationId, "plan", source.size, async (operation) => {
      const plan = await planCsvFile(
        source,
        options,
        operation.controller.signal,
        (bytes, rows) =>
          this.update(operation, {
            processedBytes: bytes,
            processedRows: rows,
          })
      )
      this.retainPlan(source, validationKey, plan)
      return plan
    })
  }

  import(
    source: EidosLiteCsvFileSource,
    options: EidosFileCsvImportOptions,
    operationId: string
  ): Promise<{
    snapshot: Awaited<ReturnType<EidosRuntimeEditorDataSource["getSnapshot"]>>
    result: EidosFileCsvImportResult
  }> {
    const validationKey = csvPlanValidationKey(source, options)
    const retainedPlan = this.retainedPlans.get(validationKey)
    return this.run(
      operationId,
      "import",
      source.size,
      async (operation) => {
        let validatedPlan = retainedPlan
        if (!validatedPlan) {
          validatedPlan = await planCsvFile(
            source,
            options,
            operation.controller.signal,
            (bytes, rows) =>
              this.update(operation, {
                phase: "analyzing",
                processedBytes: bytes,
                processedRows: rows,
                totalRows: null,
              })
          )
          this.retainPlan(source, validationKey, validatedPlan)
        }
        const plan = configureRetainedCsvPlan(validatedPlan, options)
        this.update(operation, {
          phase: "importing",
          processedBytes: 0,
          processedRows: 0,
          totalRows: plan.rowCount,
        })
        const result = await importCsvFileIntoRuntime(
          this.targetPath,
          source,
          plan,
          operation.controller.signal,
          (bytes, rows) =>
            this.update(operation, {
              phase: "importing",
              processedBytes: bytes,
              processedRows: rows,
              totalRows: plan.rowCount,
            }),
          (rows) =>
            this.update(operation, {
              phase: "finalizing",
              processedBytes: source.size,
              processedRows: rows,
              totalRows: plan.rowCount,
            })
        )
        return { snapshot: await this.snapshot(), result }
      },
      retainedPlan
        ? { phase: "importing", totalRows: retainedPlan.rowCount }
        : undefined
    )
  }

  progress(operationId: string): EidosLiteCsvOperationProgress | null {
    this.evictCompleted()
    const operation = this.operations.get(operationId)
    return operation ? { ...operation.progress } : null
  }

  cancel(operationId: string): boolean {
    const operation = this.operations.get(operationId)
    if (!operation || operation.progress.status !== "running") return false
    this.update(operation, { status: "canceling" })
    operation.controller.abort()
    return true
  }

  close(): void {
    for (const operation of this.operations.values()) {
      operation.controller.abort()
    }
    this.operations.clear()
    this.retainedPlans.clear()
  }

  private async run<T>(
    operationId: string,
    kind: "plan" | "import",
    totalBytes: number,
    execute: (operation: ActiveCsvOperation) => Promise<T>,
    initialProgress: Pick<
      Partial<EidosLiteCsvOperationProgress>,
      "phase" | "totalRows"
    > = {}
  ): Promise<T> {
    if (!operationId || this.operations.has(operationId)) {
      throw new Error("CSV operation ID is missing or already active")
    }
    this.evictCompleted()
    while (this.operations.size >= MAX_RETAINED_OPERATIONS) {
      const oldest = this.operations.keys().next().value
      if (typeof oldest !== "string") break
      this.operations.delete(oldest)
    }
    const operation: ActiveCsvOperation = {
      controller: new AbortController(),
      progress: {
        operationId,
        kind,
        status: "running",
        phase: initialProgress.phase ?? "analyzing",
        processedBytes: 0,
        totalBytes,
        processedRows: 0,
        totalRows: initialProgress.totalRows ?? null,
        updatedAt: Date.now(),
      },
    }
    this.operations.set(operationId, operation)
    try {
      const result = await execute(operation)
      this.update(operation, { status: "completed" })
      return result
    } catch (error) {
      if (operation.controller.signal.aborted) {
        this.update(operation, {
          status: "canceled",
          message: "CSV operation canceled",
        })
        throw canceledCsv()
      }
      this.update(operation, {
        status: "failed",
        message: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  private update(
    operation: ActiveCsvOperation,
    patch: Partial<EidosLiteCsvOperationProgress>
  ): void {
    operation.progress = {
      ...operation.progress,
      ...patch,
      operationId: operation.progress.operationId,
      kind: operation.progress.kind,
      updatedAt: Date.now(),
    }
  }

  private retainPlan(
    source: EidosLiteCsvFileSource,
    validationKey: string,
    plan: EidosFileCsvImportPlan
  ): void {
    const keys = new Set([
      validationKey,
      resolvedCsvPlanValidationKey(source, plan),
    ])
    for (const key of keys) {
      this.retainedPlans.delete(key)
      this.retainedPlans.set(key, plan)
    }
    while (this.retainedPlans.size > MAX_RETAINED_CSV_PLANS) {
      const oldest = this.retainedPlans.keys().next().value
      if (typeof oldest !== "string") break
      this.retainedPlans.delete(oldest)
    }
  }

  private evictCompleted(): void {
    const cutoff = Date.now() - COMPLETED_OPERATION_TTL_MS
    for (const [operationId, operation] of this.operations) {
      if (
        operation.progress.status !== "running" &&
        operation.progress.status !== "canceling" &&
        operation.progress.updatedAt < cutoff
      ) {
        this.operations.delete(operationId)
      }
    }
  }
}

function context(requestId: string): RequestContext {
  return { requestId, deadlineMilliseconds: 30_000 }
}

function assertRuntimePath(filePath: string): void {
  if (!path.isAbsolute(filePath)) {
    throw new Error("Runtime file path must be absolute")
  }
  if (path.extname(filePath).toLowerCase() !== ".eidos") {
    throw new Error("Only .eidos files can be opened by Eidos Lite")
  }
}

export interface EidosLiteFileRuntime {
  source: EidosRuntimeEditorDataSource
  initialSnapshot: Awaited<
    ReturnType<EidosRuntimeEditorDataSource["initialize"]>
  >
  assertAssetWritable(): Promise<void>
  findFileEntry(entryId: string): Promise<FileEntry | null>
  rememberFileRows?(tableId: string, rows: readonly EidosFileRow[]): void
  allocateFileEntry(
    request: Parameters<RuntimeHostBridge["allocateFileEntry"]>[0]
  ): Promise<FileEntry>
  previewCsvFile(
    source: EidosLiteCsvFileSource,
    options: EidosFileCsvImportOptions,
    operationId: string
  ): Promise<EidosFileCsvImportPlan>
  importCsvFile(
    source: EidosLiteCsvFileSource,
    options: EidosFileCsvImportOptions,
    operationId: string
  ): Promise<{
    snapshot: Awaited<ReturnType<EidosRuntimeEditorDataSource["getSnapshot"]>>
    result: EidosFileCsvImportResult
  }>
  getCsvOperationProgress(
    operationId: string
  ): EidosLiteCsvOperationProgress | null
  cancelCsvOperation(operationId: string): boolean
  externalDataVersion(): string
  writeSnapshot(destinationPath: string): Promise<void>
  close(): Promise<void>
}

async function bindRuntime(args: {
  service: RustRuntimeClient
  filePath: string
  metadata?: SpaceMetadataConnectionPort
}): Promise<EidosLiteFileRuntime> {
  const { service, filePath, metadata } = args
  const source = new EidosRuntimeEditorDataSource(
    service,
    path.basename(filePath)
  )
  const csv = new EidosLiteCsvOperations(filePath, () => source.getSnapshot())
  let closing: Promise<void> | undefined
  try {
    const initialSnapshot = await source.initialize()
    const fileEntries = createFileEntryLookup(service, metadata)
    return {
      source,
      initialSnapshot,
      assertAssetWritable: () => service.assertAssetWritable(),
      findFileEntry: fileEntries.find,
      rememberFileRows: metadata
        ? metadata.rememberFileRows.bind(metadata)
        : undefined,
      allocateFileEntry: (request) => service.allocateFileEntry(request),
      previewCsvFile: (csvSource, options, operationId) =>
        csv.preview(csvSource, options, operationId),
      importCsvFile: (csvSource, options, operationId) =>
        csv.import(csvSource, options, operationId),
      getCsvOperationProgress: (operationId) => csv.progress(operationId),
      cancelCsvOperation: (operationId) => csv.cancel(operationId),
      externalDataVersion: () => service.rustDataVersion(),
      async writeSnapshot(destinationPath) {
        let existedBefore = true
        try {
          await stat(destinationPath)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
          existedBefore = false
        }
        try {
          await service.writeSnapshot(destinationPath, "1073741824")
        } catch (error) {
          if (!existedBefore) {
            await unlink(destinationPath).catch(() => undefined)
          }
          throw error
        }
      },
      async close() {
        if (closing) return closing
        closing = (async () => {
          try {
            await fileEntries.close()
          } finally {
            try {
              csv.close()
            } finally {
              try {
                await service.close(context("eidos-lite-runtime-close"))
              } finally {
                metadata?.close()
              }
            }
          }
        })()
        return closing
      },
    }
  } catch (error) {
    try {
      await service.close(context("eidos-lite-runtime-open-failed"))
    } finally {
      metadata?.close()
    }
    throw error
  }
}

/** Host-only consistent SQLite copy, including committed WAL pages. */
export async function copyEidosFileSnapshot(
  sourcePath: string,
  destinationPath: string
): Promise<void> {
  const runtime = await openEidosLiteFileRuntime(sourcePath, { readOnly: true })
  let copied = false
  try {
    await runtime.writeSnapshot(destinationPath)
    copied = true
  } finally {
    try {
      await runtime.close()
    } catch (cause) {
      if (copied) await unlink(destinationPath)
      throw cause
    }
  }
}

type FileEntryLookupResult =
  | { ok: true; entry: FileEntry | null }
  | { ok: false; error: unknown }

function createFileEntryLookup(
  service: RustRuntimeClient,
  metadata?: SpaceMetadataConnectionPort
) {
  const pending: Array<{
    entryId: string
    resolve(entry: FileEntry | null): void
    reject(error: unknown): void
  }> = []
  let accepting = true
  let scheduled: ReturnType<typeof setImmediate> | undefined
  let active = Promise.resolve()
  let closing: Promise<void> | undefined
  const drain = () => {
    const batch = pending.splice(0, 64)
    if (batch.length === 0) return active
    const entryIds = [...new Set(batch.map((request) => request.entryId))]
    const lookup = async (): Promise<Map<string, FileEntryLookupResult>> => {
      if (metadata) {
        try {
          const found = metadata.lookupFileRows(entryIds)
          if (found)
            return new Map(
              entryIds.map((id) => [
                id,
                { ok: true as const, entry: found.get(id) ?? null },
              ])
            )
        } catch {
          // Fall through to the native lookup below.
        }
      }
      try {
        const found = await service.findFileEntries(entryIds)
        return new Map(
          entryIds.map((id) => [
            id,
            { ok: true as const, entry: found[id] ?? null },
          ])
        )
      } catch (batchError) {
        if (entryIds.length === 1) throw batchError
        // A combined result may hit a limit, invalid value or an ID conflict
        // that affects only one lookup. Retain each original request's result.
        const results = new Map<string, FileEntryLookupResult>()
        for (const entryId of entryIds) {
          try {
            const found = await service.findFileEntries([entryId])
            results.set(entryId, { ok: true, entry: found[entryId] ?? null })
          } catch (error) {
            results.set(entryId, { ok: false, error })
          }
        }
        return results
      }
    }
    const run = async () => {
      try {
        const result = await lookup()
        for (const request of batch) {
          const value = result.get(request.entryId)!
          if (value.ok) request.resolve(value.entry)
          else request.reject(value.error)
        }
      } catch (error) {
        for (const request of batch) request.reject(error)
      }
    }
    active = active.then(run, run)
    return active
  }
  const schedule = () => {
    if (scheduled) return
    scheduled = setImmediate(() => {
      scheduled = undefined
      void drain().then(() => {
        if (pending.length && accepting) schedule()
      })
    })
  }
  return {
    find(entryId: string): Promise<FileEntry | null> {
      if (!accepting)
        return Promise.reject(
          Object.assign(new Error("Eidos File runtime is closed"), {
            code: "closed",
          })
        )
      return new Promise((resolve, reject) => {
        pending.push({ entryId, resolve, reject })
        schedule()
      })
    },
    close(): Promise<void> {
      if (closing) return closing
      accepting = false
      if (scheduled) clearImmediate(scheduled)
      scheduled = undefined
      closing = (async () => {
        await active
        while (pending.length) await drain()
      })()
      return closing
    },
  }
}

export async function createEidosLiteFileRuntime(
  filePath: string,
  title: string,
  options?: {
    template?: "blank" | "files-index"
    metadataSchema?: FileMetadataSchema
    contentFieldName?: string
  }
): Promise<EidosLiteFileRuntime> {
  assertRuntimePath(filePath)
  const baseName = path.basename(filePath).toLowerCase()
  const spaceCatalog =
    filePath.split(path.sep).slice(-2).join("/") === SPACE_FILE_METADATA_PATH
  if (
    options?.template === "files-index" ||
    (options?.template !== "blank" &&
      ["files.eidos", "_files.eidos", "_fs_meta.eidos"].includes(baseName))
  ) {
    createFsMetaEidosFile(filePath, {
      title:
        title === "_files" || title === "_fs_meta" || title === "files"
          ? "Files"
          : title,
      tableName: "files",
      root: spaceCatalog ? ".." : ".",
      ignore: spaceCatalog ? [".eidos"] : undefined,
      namespace: options?.metadataSchema?.namespace,
      customFields: options?.metadataSchema?.fields.map(
        (field): FsMetaCustomField => {
          if (
            field.type !== "text" &&
            field.type !== "integer" &&
            field.type !== "rating" &&
            field.type !== "select" &&
            field.type !== "multi-select"
          )
            throw new Error(
              `Cannot inherit file metadata field type: ${field.type}`
            )
          return {
            name: field.name,
            storageKey:
              typeof field.settings?.vtabStorageKey === "string"
                ? field.settings.vtabStorageKey
                : (field.physicalName ?? field.name),
            type: field.type === "rating" ? "integer" : field.type,
            settings: field.settings,
          }
        }
      ),
    })
    return openEidosLiteFileRuntime(filePath)
  }
  const native = createRustRuntimeService(filePath, title)
  await native.close(context("initialize-native-file"))
  const opened = await openEidosLiteFileRuntime(filePath)
  try {
    opened.initialSnapshot = await createEidosFileTableWithContent(
      opened.source,
      { name: "Table 1" },
      options?.contentFieldName
    )
    return opened
  } catch (error) {
    await opened.close()
    throw error
  }
}

export function loadDeclaredVTabExtensions(
  database: DatabaseSync,
  native?: ReturnType<typeof openRustRuntimeService>
): boolean {
  const hasFeatures = database
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'eidos__features'"
    )
    .get()
  if (!hasFeatures) return false

  const rows = database
    .prepare(
      "SELECT name, required FROM eidos__features WHERE name LIKE 'vtab:%'"
    )
    .all() as Array<{ name: string; required: number }>

  let hasFsMeta = false
  for (const row of rows) {
    const moduleName = row.name.replace(/^vtab:/, "")
    const extPath = resolveVTabExtensionPath(moduleName)
    if (!extPath) {
      if (row.required === 1)
        throw new Error(
          `Required virtual table extension is unavailable: ${moduleName}`
        )
      continue
    }
    try {
      database.enableLoadExtension(true)
      database.loadExtension(extPath)
      if (moduleName === "fs_meta") {
        assertPortableFsMeta(database)
        hasFsMeta = true
      }
      native?.rustLoadExtension(
        path.join(path.dirname(extPath), "native", path.basename(extPath))
      )
    } catch (cause) {
      throw new Error(`Could not load virtual table extension: ${moduleName}`, {
        cause,
      })
    } finally {
      database.enableLoadExtension(false)
    }
  }
  return hasFsMeta
}

export async function openEidosLiteFileRuntime(
  filePath: string,
  options: { readOnly?: boolean } = {}
): Promise<EidosLiteFileRuntime> {
  assertRuntimePath(filePath)
  if (!hasSqliteHeader(filePath)) {
    throw new Error(`Not a SQLite file: ${filePath}`)
  }
  const readOnly = options.readOnly ?? false
  const spaceCatalog =
    filePath.split(path.sep).slice(-2).join("/") === SPACE_FILE_METADATA_PATH
  let probe: DatabaseSync | undefined
  let metadata: SpaceMetadataConnectionPort | undefined
  let native: RustRuntimeClient | undefined
  try {
    native = openRustRuntimeService(filePath, readOnly)
    // Ask the Rust connection itself which vtab extensions the file
    // declares. Ordinary files never open a second node:sqlite
    // connection (two SQLite engines on one WAL file can interfere);
    // only fs_meta catalogs and the Space directory adapter need the
    // dedicated node-side metadata connection, retained for the session.
    const declared = await native.declaredVtabs()
    const fsMeta = declared.find((row) => row.name === "vtab:fs_meta")
    const fsMetaPath = fsMeta ? resolveVTabExtensionPath("fs_meta") : null
    if (fsMeta && !fsMetaPath && fsMeta.required === 1)
      throw new Error(
        "Required virtual table extension is unavailable: fs_meta"
      )
    if ((fsMeta && fsMetaPath) || spaceCatalog) {
      probe = new DatabaseSync(filePath, {
        allowExtension: true,
        defensive: true,
        enableDoubleQuotedStringLiterals: false,
        enableForeignKeyConstraints: true,
        readOnly,
        timeout: 5_000,
      })
      // Adapter probes use TEMP tables; keep those outside the protected source.
      if (readOnly) probe.exec("PRAGMA temp_store = MEMORY")
      const hasFsMeta =
        fsMeta && fsMetaPath ? loadDeclaredVTabExtensions(probe, native) : false
      if (hasFsMeta) {
        metadata = new SpaceMetadataConnectionPort(
          probe,
          readOnly,
          spaceCatalog
        )
        native.setSpaceFileColumns(metadata.spaceFields, metadata.localFields)
      }
      if (spaceCatalog) {
        if (!readOnly)
          ensureFsMetaDirectoryField(
            metadata ?? new NodeSqliteConnectionPort(probe, { readOnly })
          )
        prepareCachedCatalog(probe, readOnly)
      }
    } else {
      for (const row of declared) {
        const moduleName = row.name.replace(/^vtab:/, "")
        if (moduleName === "fs_meta") continue
        const extPath = resolveVTabExtensionPath(moduleName)
        if (!extPath) {
          if (row.required === 1)
            throw new Error(
              `Required virtual table extension is unavailable: ${moduleName}`
            )
          continue
        }
        try {
          native.rustLoadExtension(
            path.join(path.dirname(extPath), "native", path.basename(extPath))
          )
        } catch (cause) {
          throw new Error(
            `Could not load virtual table extension: ${moduleName}`,
            { cause }
          )
        }
      }
    }
    await native.validateOpen()
    if (!metadata && probe) {
      probe.close()
      probe = undefined
    }
    return await bindRuntime({ service: native, filePath, metadata })
  } catch (error) {
    try {
      await native?.close(context("native-open-failed"))
    } catch {
      // Preserve the open failure below.
    }
    if (metadata) metadata.close()
    else if (probe?.isOpen) probe.close()
    throw error
  }
}
