import path from "node:path"
import { isEidosFileFieldWritable } from "@eidos.space/eidos-file"
import { normalizeEidosSchemaMergeWithRename } from "./eidos-file-pure-entry"
import { warmRustRuntime } from "./rust-runtime-adapter"
import { DatabaseSync } from "node:sqlite"
import { runtimeReadTrace } from "./read-trace"
import {
  readContentLinkDocuments,
  writeContentLinkDocuments,
} from "./content-link-updates"
import {
  NodeSqliteEidosFileConnection,
  planEidosSchemaMergeFiles,
} from "@eidos.space/eidos-file/node-sqlite"
import { randomUUID } from "node:crypto"
import type {
  EidosFileConnection,
  EidosFileCsvImportOptions,
  EidosFileColumnStatConfig,
  EidosFileRowPageProjection,
  EidosFileRowQuery,
} from "@eidos.space/eidos-file"
import { mergeEidosSystemMetadataFiles } from "@eidos.space/eidos-file/node-sqlite"
import { EidosRuntimeEditorDataSource } from "@eidos.space/eidos-file-ui/runtime-editor-data-source"

import type {
  RuntimeCalls,
  RuntimeMethod,
  RuntimeWorkerOpenResult,
  RuntimeWorkerRequest,
  RuntimeWorkerResponse,
} from "../shared/contracts"
import {
  EIDOS_LITE_CSV_IMPORT_BYTES_MAX,
  eidosLiteSchemaImpactRequiredResult,
} from "../shared/contracts"
import {
  createEidosLiteFileRuntime,
  copyEidosFileSnapshot,
  openEidosLiteFileRuntime,
  type EidosLiteCsvFileSource,
  type EidosLiteFileRuntime,
} from "./eidos-file-runtime"
import { serializeRuntimeWorkerError } from "./runtime-worker-error"
import { inspectEidosMergeTables } from "./merge-table-inspection"
import { readMergeTablePreview } from "./merge-table-preview"
import { renameLiteMergeFieldsNative } from "./lite-merge-native"
import type { MarkdownLinkBatch } from "./markdown-link-batch"
import { inspectExplorerEidosSummary } from "./explorer-eidos-summary"
import { scanFilesCatalog } from "./files-catalog-index"

interface UtilityParentPort {
  on(event: "message", listener: (event: { data: unknown }) => void): void
  postMessage(message: RuntimeWorkerResponse): void
}

const parentPort = (
  process as typeof process & { parentPort?: UtilityParentPort }
).parentPort

if (!parentPort) throw new Error("Eidos File runtime requires a utility parent")

let openedRuntime: EidosLiteFileRuntime | null = null
let markdownLinkBatch: MarkdownLinkBatch | null = null
let source: EidosRuntimeEditorDataSource | null = null
const calendarSources = new Map<
  "period" | "window",
  Promise<EidosRuntimeEditorDataSource>
>()
const connectionId = randomUUID()

function requireSource(): EidosRuntimeEditorDataSource {
  if (!source) throw new Error("Eidos File runtime is not open")
  return source
}

function requireRuntime(): EidosLiteFileRuntime {
  if (!openedRuntime) throw new Error("Eidos File runtime is not open")
  return openedRuntime
}

function csvInput(
  fileNameValue: unknown,
  bytesValue: unknown
): { name: string; bytes: ArrayBuffer } {
  const name = requireString(fileNameValue, "CSV file name")
  if (name.length > 255 || /[\\/\0]/.test(name)) {
    throw new Error("CSV file name is invalid")
  }
  if (!(bytesValue instanceof ArrayBuffer)) {
    throw new Error("CSV content must be an ArrayBuffer")
  }
  if (bytesValue.byteLength > EIDOS_LITE_CSV_IMPORT_BYTES_MAX) {
    throw new Error("CSV files are limited to 16 MiB")
  }
  return {
    name,
    bytes: bytesValue,
  }
}

function csvOptions(value: unknown): EidosFileCsvImportOptions {
  if (value === undefined) return {}
  return objectValue(value, "CSV options") as EidosFileCsvImportOptions
}

function csvFileSource(value: unknown): EidosLiteCsvFileSource {
  const source = objectValue(value, "CSV source")
  const sourcePath = requireString(source.sourcePath, "CSV source path")
  if (!path.isAbsolute(sourcePath)) {
    throw new Error("CSV source path must be absolute")
  }
  const fileName = requireString(source.fileName, "CSV file name")
  if (fileName.length > 255 || /[\\/\0]/.test(fileName)) {
    throw new Error("CSV file name is invalid")
  }
  const size = requireInteger(source.size, "CSV file size")
  const modifiedAtMs = source.modifiedAtMs
  if (typeof modifiedAtMs !== "number" || !Number.isFinite(modifiedAtMs)) {
    throw new Error("CSV modified time is invalid")
  }
  return { sourcePath, fileName, size, modifiedAtMs }
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value)
    throw new Error(`${label} is required`)
  return value
}

function requireInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`)
  }
  return value
}

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function methodArgs<M extends RuntimeMethod>(
  args: unknown[]
): RuntimeCalls[M]["args"] {
  return args as RuntimeCalls[M]["args"]
}

async function runtimeCall(
  method: Extract<RuntimeWorkerRequest, { type: "call" }>["method"],
  args: unknown[],
  calendarQueryVersion?: 2,
  calendarWindowVersion?: 1
): Promise<unknown> {
  const legacySource = requireSource()
  if (method === "getExternalChangeProbe") {
    return { connectionId, dataVersion: requireRuntime().externalDataVersion() }
  }
  let dataSource = legacySource
  if (calendarQueryVersion === 2) {
    const key = calendarWindowVersion === 1 ? "window" : "period"
    let pending = calendarSources.get(key)
    if (!pending) {
      const declared = new EidosRuntimeEditorDataSource(
        legacySource.runtime,
        legacySource.path,
        { calendarQueryVersion: 2, calendarWindowVersion }
      )
      // initialize() already reads a complete snapshot, including row counts.
      // Share initialization, but only the initiating call can use that snapshot.
      const initial = declared.initialize()
      pending = initial.then(() => declared)
      calendarSources.set(key, pending)
      try {
        dataSource = await pending
      } catch (error) {
        if (calendarSources.get(key) === pending) calendarSources.delete(key)
        throw error
      }
      if (method === "getSnapshot") return initial
    } else {
      dataSource = await pending
    }
  }
  switch (method) {
    case "readContentLinkDocuments":
      return readContentLinkDocuments(dataSource)
    case "writeContentLinkDocuments":
      return writeContentLinkDocuments(
        dataSource,
        ...methodArgs<"writeContentLinkDocuments">(args)
      )
    case "readTablePluginConfig":
      return dataSource.readTablePluginConfig(
        ...methodArgs<"readTablePluginConfig">(args)
      )
    case "writeTablePluginConfig":
      return dataSource.writeTablePluginConfig(
        ...methodArgs<"writeTablePluginConfig">(args)
      )
    case "captureTableActionTarget":
      return dataSource.captureTableActionTarget(
        ...methodArgs<"captureTableActionTarget">(args)
      )
    case "readTableActionRows":
      return dataSource.readTableActionRows(
        ...methodArgs<"readTableActionRows">(args)
      )
    case "writeTableActionRow":
      return dataSource.writeTableActionRow(
        ...methodArgs<"writeTableActionRow">(args)
      )
    case "undoTableActionRow":
      return dataSource.undoTableActionRow(
        ...methodArgs<"undoTableActionRow">(args)
      )
    case "releaseTableActionUndo":
      return dataSource.releaseTableActionUndo(
        ...methodArgs<"releaseTableActionUndo">(args)
      )
    case "getSnapshot":
      return dataSource.getSnapshot()
    case "allocateFileEntry":
      return requireRuntime().allocateFileEntry(
        objectValue(args[0], "File entry allocation") as {
          name: string
          mediaType: string
          size: string
          uri: string
        }
      )
    case "findFileEntry":
      return requireRuntime().findFileEntry(
        requireString(args[0], "File entry ID")
      )
    case "getPage": {
      const tableId = requireString(args[0], "tableId")
      const offset = requireInteger(args[1], "offset")
      const limit = requireInteger(args[2], "limit")
      if (limit < 1 || limit > 1_000) throw new Error("limit must be 1-1000")
      const query = objectValue(args[3], "query") as EidosFileRowQuery
      const totalHint =
        args[4] === undefined ? undefined : requireInteger(args[4], "totalHint")
      const cursor =
        args[5] === undefined ? undefined : requireString(args[5], "cursor")
      const projection =
        args[6] === undefined
          ? undefined
          : (objectValue(
              args[6],
              "projection"
            ) as unknown as EidosFileRowPageProjection)
      const runtime = requireRuntime()
      const page = await dataSource.getPage(
        tableId,
        offset,
        limit,
        query,
        totalHint,
        cursor,
        projection
      )
      runtime.rememberFileRows?.(tableId, page.rows)
      return page
    }
    case "getPages": {
      if (!Array.isArray(args[1])) throw new Error("queries must be an array")
      const runtime = requireRuntime()
      const tableId = requireString(args[0], "tableId")
      const pages = await dataSource.getPages(
        tableId,
        args[1].map(
          (query) => objectValue(query, "query") as EidosFileRowQuery
        ),
        requireInteger(args[2], "limit"),
        args[3] === undefined
          ? undefined
          : (objectValue(
              args[3],
              "projection"
            ) as unknown as EidosFileRowPageProjection)
      )
      for (const page of pages ?? [])
        runtime.rememberFileRows?.(tableId, page.rows)
      return pages
    }
    case "getRow":
      return dataSource.getRow(
        requireString(args[0], "tableId"),
        requireString(args[1], "rowId"),
        args[2] === undefined
          ? undefined
          : (objectValue(args[2], "query") as EidosFileRowQuery)
      )
    case "getRecordNeighbors":
      return dataSource.getRecordNeighbors(
        requireString(args[0], "tableId"),
        requireString(args[1], "rowId"),
        objectValue(args[2], "query") as EidosFileRowQuery
      )
    case "getRowIndex":
      return dataSource.getRowIndex(
        requireString(args[0], "tableId"),
        requireString(args[1], "rowId"),
        objectValue(args[2], "query") as EidosFileRowQuery
      )
    case "getGroupCounts":
      return dataSource.getGroupCounts(
        requireString(args[0], "tableId"),
        requireString(args[1], "fieldId"),
        objectValue(args[2], "query") as EidosFileRowQuery
      )
    case "calculateColumnStats": {
      const configs = args[1]
      if (!Array.isArray(configs)) throw new Error("configs must be an array")
      return dataSource.calculateColumnStats(
        requireString(args[0], "tableId"),
        configs as EidosFileColumnStatConfig[],
        objectValue(args[2], "query") as EidosFileRowQuery
      )
    }
    case "aggregateTable":
      return dataSource.aggregateTable?.(
        requireString(args[0], "tableId"),
        objectValue(args[1], "options") as any,
        objectValue(args[2], "query") as EidosFileRowQuery
      )
    case "previewFormula":
      return dataSource.previewFormula(...methodArgs<"previewFormula">(args))
    case "previewCsv": {
      const input = csvInput(args[0], args[1])
      return dataSource.previewCsv(input.name, input.bytes, csvOptions(args[2]))
    }
    case "previewCsvFile":
      return requireRuntime().previewCsvFile(
        csvFileSource(args[0]),
        csvOptions(args[1]),
        requireString(args[2], "CSV operation ID")
      )
    case "getCsvOperationProgress":
      return requireRuntime().getCsvOperationProgress(
        requireString(args[0], "CSV operation ID")
      )
    case "cancelCsvOperation":
      return requireRuntime().cancelCsvOperation(
        requireString(args[0], "CSV operation ID")
      )
    case "insertRow":
      return dataSource.insertRow(...methodArgs<"insertRow">(args))
    case "pasteRows":
      return dataSource.pasteRows(...methodArgs<"pasteRows">(args))
    case "updateRows":
      return dataSource.updateRows(...methodArgs<"updateRows">(args))
    case "reorderViewRows":
      return dataSource.reorderViewRows(...methodArgs<"reorderViewRows">(args))
    case "updateRow":
      return dataSource.updateRow(...methodArgs<"updateRow">(args))
    case "deleteRowRanges":
      return dataSource.deleteRowRanges(...methodArgs<"deleteRowRanges">(args))
    case "deleteRows":
      return dataSource.deleteRows(...methodArgs<"deleteRows">(args))
    case "revertRowMutation":
      return dataSource.revertRowMutation(
        ...methodArgs<"revertRowMutation">(args)
      )
    case "editableFieldIds": {
      const [tableId] = methodArgs<"editableFieldIds">(args)
      const { tables } = await dataSource.getSnapshot()
      if (
        tables.some((t) =>
          t.fields.some((f) => f.valueStatus === "unsupported-formula")
        )
      )
        return []
      return (
        tables
          .find((t) => t.table.id === tableId)
          ?.fields.filter(isEidosFileFieldWritable)
          .map((f) => f.id) ?? []
      )
    }
    case "previewFieldUpdate":
      return dataSource.previewFieldUpdate(
        ...methodArgs<"previewFieldUpdate">(args)
      )
    case "updateField":
      try {
        return await dataSource.updateField(...methodArgs<"updateField">(args))
      } catch (error) {
        const impactRequired = eidosLiteSchemaImpactRequiredResult(error)
        if (impactRequired) return impactRequired
        throw error
      }
    case "addField":
      return dataSource.addField(...methodArgs<"addField">(args))
    case "deleteField":
      return dataSource.deleteField(...methodArgs<"deleteField">(args))
    case "createTable":
      return dataSource.createTable(...methodArgs<"createTable">(args))
    case "updateTable":
      return dataSource.updateTable(...methodArgs<"updateTable">(args))
    case "deleteTable":
      return dataSource.deleteTable(...methodArgs<"deleteTable">(args))
    case "reorderTables":
      return dataSource.reorderTables(...methodArgs<"reorderTables">(args))
    case "createView":
      return dataSource.createView(...methodArgs<"createView">(args))
    case "duplicateView":
      return dataSource.duplicateView(...methodArgs<"duplicateView">(args))
    case "deleteView":
      return dataSource.deleteView(...methodArgs<"deleteView">(args))
    case "reorderViews":
      return dataSource.reorderViews(...methodArgs<"reorderViews">(args))
    case "updateView":
      return dataSource.updateView(...methodArgs<"updateView">(args))
    case "importCsv": {
      const input = csvInput(args[0], args[1])
      return dataSource.importCsv(input.name, input.bytes, csvOptions(args[2]))
    }
    case "importCsvFile": {
      const imported = await requireRuntime().importCsvFile(
        csvFileSource(args[0]),
        csvOptions(args[1]),
        requireString(args[2], "CSV operation ID")
      )
      return calendarQueryVersion === 2
        ? { ...imported, snapshot: await dataSource.getSnapshot() }
        : imported
    }
  }
}

async function handle(request: RuntimeWorkerRequest): Promise<unknown> {
  switch (request.type) {
    case "copySnapshot":
      if (openedRuntime) throw new Error("File copy requires a private worker")
      if (
        ![request.sourcePath, request.destinationPath].every((value) =>
          path.isAbsolute(value)
        )
      )
        throw new Error("Runtime snapshot paths must be absolute")
      await copyEidosFileSnapshot(request.sourcePath, request.destinationPath)
      return null
    case "explorerSummary":
      if (openedRuntime)
        throw Error("Explorer inspection requires a private worker")
      return inspectExplorerEidosSummary(request.filePath)
    case "scanFilesCatalog":
      return scanFilesCatalog(request.root, request.paths)
    case "filemeta": {
      const { filemeta } = await import("./filemeta")
      return filemeta(
        request.root,
        request.relativePath,
        request.namespace,
        request.patch
      )
    }
    case "create": {
      if (!path.isAbsolute(request.filePath)) {
        throw new Error("Runtime file path must be absolute")
      }
      if (openedRuntime)
        throw new Error("Runtime already has an open Eidos File")
      openedRuntime = await createEidosLiteFileRuntime(
        request.filePath,
        request.title,
        {
          template: request.template,
          metadataSchema: request.metadataSchema,
          contentFieldName: request.contentFieldName,
        }
      )
      source = openedRuntime.source
      calendarSources.clear()
      return {
        snapshot: openedRuntime.initialSnapshot,
        readOnly: source.readOnly,
      } satisfies RuntimeWorkerOpenResult
    }
    case "inspectMergeTables": {
      if (openedRuntime)
        throw new Error("Table inspection requires a private Runtime worker")
      return request.includeColumns
        ? inspectEidosMergeTables(request.filePaths, true)
        : inspectEidosMergeTables(request.filePaths)
    }
    case "mergeTablePreview": {
      if (openedRuntime)
        throw new Error("Merge preview requires a private Runtime worker")
      return readMergeTablePreview(request.filePath, request.tables)
    }
    case "open": {
      if (!path.isAbsolute(request.filePath)) {
        throw new Error("Runtime file path must be absolute")
      }
      if (openedRuntime)
        throw new Error("Runtime already has an open Eidos File")
      openedRuntime = await openEidosLiteFileRuntime(request.filePath, {
        readOnly: request.readOnly,
      })
      source = openedRuntime.source
      calendarSources.clear()
      return {
        snapshot: openedRuntime.initialSnapshot,
        readOnly: source.readOnly,
      } satisfies RuntimeWorkerOpenResult
    }
    case "call":
      return runtimeCall(
        request.method,
        request.args,
        request.calendarQueryVersion,
        request.calendarWindowVersion
      )
    case "assertAssetWritable":
      return requireRuntime().assertAssetWritable()
    case "mergeSchema": {
      if (openedRuntime)
        throw new Error("Schema merge requires a private Runtime worker")
      const { options, choices } = request
      if (
        ![
          options.basePath,
          options.oursPath,
          options.theirsPath,
          options.resultPath,
        ].every((filePath) => path.isAbsolute(filePath))
      )
        throw new Error("Schema merge paths must be absolute")
      if (choices === null) return planEidosSchemaMergeFiles(options)
      // Pure normalization entry with the trusted native rename on the
      // Graft private copies, constructed here from the locally loaded
      // native module; the IPC request carries only paths and choices,
      // never a function, and no JS Runtime fallback is in this chain.
      const filePathsBySide = [
        options.basePath,
        options.oursPath,
        options.theirsPath,
        options.resultPath,
      ]
      const connections = filePathsBySide.map(
        (filePath) =>
          new NodeSqliteEidosFileConnection(
            new DatabaseSync(filePath, {
              enableForeignKeyConstraints: true,
              readBigInts: true,
              timeout: 5_000,
            })
          )
      )
      const pathByConnection = new Map<EidosFileConnection, string>(
        connections.map((connection, index) => [
          connection,
          filePathsBySide[index]!,
        ])
      )
      try {
        return normalizeEidosSchemaMergeWithRename(
          {
            base: connections[0]!,
            ours: connections[1]!,
            theirs: connections[2]!,
            result: connections[3]!,
            oursKey: options.oursKey,
            theirsKey: options.theirsKey,
            operationInstant: options.operationInstant,
            choices,
          },
          (connection, operations, instant) =>
            renameLiteMergeFieldsNative(
              pathByConnection.get(connection)!,
              operations,
              instant
            )
        )
      } finally {
        connections.forEach((connection) => connection.close())
      }
    }
    case "mergeSystemMetadata": {
      for (const filePath of [
        request.basePath,
        request.oursPath,
        request.theirsPath,
        request.resultPath,
      ]) {
        if (!path.isAbsolute(filePath)) {
          throw new Error("System metadata merge paths must be absolute")
        }
      }
      if (openedRuntime) {
        throw new Error(
          "System metadata merge requires a private Runtime worker"
        )
      }
      return mergeEidosSystemMetadataFiles(request)
    }
    case "markdownLinks": {
      if (openedRuntime)
        throw new Error("Link maintenance requires a private worker")
      if (request.operation.kind === "prepare") {
        const { MarkdownLinkBatch } = await import("./markdown-link-batch")
        if (markdownLinkBatch)
          throw new Error("Link maintenance is already prepared")
        markdownLinkBatch = new MarkdownLinkBatch(request.operation.root)
        return markdownLinkBatch.prepare(request.operation.files)
      }
      if (!markdownLinkBatch)
        throw new Error("Link maintenance is not prepared")
      const batch = markdownLinkBatch
      markdownLinkBatch = null
      return batch.apply(request.operation.moves)
    }
    case "close": {
      markdownLinkBatch = null
      try {
        await openedRuntime?.close()
      } catch (error) {
        console.warn("Could not cleanly close openedRuntime", error)
      } finally {
        openedRuntime = null
        source = null
        calendarSources.clear()
      }
      return { closed: true }
    }
  }
}

runtimeReadTrace.installSql(DatabaseSync.prototype)

parentPort.on("message", (event) => {
  const request = event.data as RuntimeWorkerRequest
  const meta = {
    requestId: request.requestId,
    type: request.type,
    ...(request.type === "call"
      ? {
          method: request.method,
          ...(request.method === "getPage" && Array.isArray(request.args)
            ? {
                offset:
                  typeof request.args[1] === "number"
                    ? request.args[1]
                    : undefined,
                limit:
                  typeof request.args[2] === "number"
                    ? request.args[2]
                    : undefined,
              }
            : {}),
        }
      : {}),
  }
  void runtimeReadTrace
    .span("worker-request", meta, () => handle(request))
    .then(
      (result) => {
        runtimeReadTrace.point("worker-reply", meta)
        parentPort.postMessage({
          requestId: request.requestId,
          ok: true,
          result,
        })
        if (request.type === "close") setTimeout(() => process.exit(0), 10)
      },
      (error) => {
        runtimeReadTrace.point("worker-error", meta)
        parentPort.postMessage({
          requestId: request.requestId,
          ok: false,
          error: serializeRuntimeWorkerError(error),
        })
        if (request.type === "close") setTimeout(() => process.exit(0), 10)
      }
    )
})

if (process.argv.includes("--warm-file-runtime")) {
  try {
    warmRustRuntime()
  } catch (error) {
    // Opening the file retries the load and reports errors through normal IPC.
    console.warn("Could not preload the Rust file runtime", error)
  }
}
