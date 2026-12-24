// Polyfill module self-executes at evaluation time; calling the export keeps
// the module alive against the package's `sideEffects: false` tree-shaking,
// and evaluation order (first import) is what installs the globals before
// runtime-service dependencies capture them at their own module top level.
import { installQuickJsPolyfills } from "./quickjs/polyfills"

installQuickJsPolyfills()

import { EIDOS_RUNTIME_LIMITS, Runtime } from "./runtime-service"
import { eidosFileTypeRefQueryCapabilities } from "./field-query-capabilities"
import {
  initializeCliTable,
  type InitialCliTable,
} from "./cli-host-initialization"
import {
  eidosFileConversionTargetNullable,
  recommendedEidosFileConversionPolicies,
} from "./canonical-conversion"
import type {
  FieldDescriptor,
  TableDescriptor,
  RequestContext,
  RuntimeEnvironment,
  RuntimeHostBridge,
  RuntimeService,
  StoredFieldType,
  ConversionPolicy,
} from "./runtime-contract"
import type { CancellationPort } from "./protocol-types"
import { QuickJsConnectionPort } from "./quickjs/port"
import { base64ToBytes, bytesToBase64 } from "./quickjs/wire"
import { runSelfTest } from "./quickjs/selftest"
import { mergeQuickJsSystemMetadata } from "./quickjs/system-merge"
import { EIDOS_SYSTEM_METADATA_TABLES } from "./system-metadata-merge"

interface EidosQuickJsRuntime {
  mobileSearchFields(objectsJson: string): Promise<string>
  initializeCliTable(requestJson: string): Promise<string>
  cliConversionDefaults(requestJson: string): Promise<string>
  systemMergeTables(): Promise<string>
  mergeSystemMetadata(requestJson: string): Promise<string>
  selfTest(): Promise<string>
  open(requestJson: string): Promise<string>
  assertAssetWritable(): Promise<string>
  allocateFileEntry(requestJson: string): Promise<string>
  call(
    method: string,
    requestJson: string,
    contextJson: string
  ): Promise<string>
  snapshot(): Promise<string>
  close(): Promise<string>
}

declare global {
  // eslint-disable-next-line no-var
  var __eidos_runtime: EidosQuickJsRuntime
}

const cancellation: CancellationPort = {
  cancelled: () => false,
  onCancel: () => () => undefined,
}

const liveEnvironment = (): RuntimeEnvironment => ({
  clock: {
    nowInstant: () => new Date().toISOString(),
    nowMilliseconds: () => Date.now(),
  },
  entropy: {
    randomBytes(length: number) {
      return base64ToBytes(globalThis.__eidos_host.randomBytes(length))
    },
  },
})

interface Session {
  port: QuickJsConnectionPort
  service: RuntimeService
  hostBridge: RuntimeHostBridge
}

let session: Session | null = null

function requireSession(): Session {
  if (!session) throw new Error("No open Eidos runtime session")
  return session
}

const SERIALIZABLE_METHODS = new Set([
  "negotiate",
  "getSnapshot",
  "getSchemaPage",
  "queryRows",
  "queryRowPages",
  "getRecordNeighbors",
  "getRowIndex",
  "getRowsById",
  "aggregate",
  "groupRows",
  "queryGroupRows",
  "previewFormula",
  "mutateRows",
  "revertMutation",
  "mutateView",
  "reorderViewRows",
  "preflightSchema",
  "getSchemaPlanDependencies",
  "mutateSchema",
  "validate",
  "exportCsv",
  "importCsv",
  "cancel",
  "aggregateTable",
])

const errorEnvelope = (error: unknown): string => {
  const candidate = error as {
    code?: unknown
    message?: unknown
    retryable?: unknown
  }
  return JSON.stringify({
    ok: false,
    error: {
      code: typeof candidate?.code === "string" ? candidate.code : "unknown",
      message:
        typeof candidate?.message === "string"
          ? candidate.message
          : String(error),
      retryable: candidate?.retryable === true,
    },
  })
}

globalThis.__eidos_runtime = {
  // Space search spans all schema pages and can exceed one query's field limit.
  async mobileSearchFields(objectsJson: string): Promise<string> {
    const objects: (TableDescriptor | FieldDescriptor | { object: "view" })[] =
      JSON.parse(objectsJson)
    const labels = new Map(
      objects
        .filter((item) => item.object === "table")
        .map((table) => [table.id, table.labelFieldId])
    )
    const groups: Record<string, string[][]> = Object.create(null)
    for (const field of objects) {
      if (field.object !== "field" || field.systemRole != null) continue
      const { searchable } = eidosFileTypeRefQueryCapabilities(
        field.valueType,
        {
          isRecordLabel: labels.get(field.tableId) === field.id,
          contextualRowId:
            field.kind === "lookup" &&
            typeof field.valueType === "object" &&
            field.valueType.element === "row-id",
        }
      )
      if (!searchable) continue
      const batches = (groups[field.tableId] ??= [])
      let batch = batches[batches.length - 1]
      if (!batch || batch.length === EIDOS_RUNTIME_LIMITS.projectionFieldsMax) {
        batch = []
        batches.push(batch)
      }
      batch.push(field.id)
    }
    return JSON.stringify(groups)
  },
  async initializeCliTable(requestJson: string): Promise<string> {
    try {
      const { service } = requireSession()
      const value = await initializeCliTable(
        service,
        JSON.parse(requestJson) as InitialCliTable,
        { requestId: "cli-initialize-table", deadlineMilliseconds: 30_000 }
      )
      return JSON.stringify({ ok: true, value })
    } catch (error) {
      return errorEnvelope(error)
    }
  },
  async cliConversionDefaults(requestJson: string): Promise<string> {
    try {
      const request = JSON.parse(requestJson) as {
        from: StoredFieldType
        to: StoredFieldType
        sourceNullable: boolean
        policies?: ConversionPolicy[]
      }
      return JSON.stringify({
        ok: true,
        value: {
          toNullable: eidosFileConversionTargetNullable(
            request.from,
            request.to,
            request.sourceNullable
          ),
          policies:
            request.policies ??
            recommendedEidosFileConversionPolicies(request.from, request.to),
        },
      })
    } catch (error) {
      return errorEnvelope(error)
    }
  },
  async systemMergeTables(): Promise<string> {
    return JSON.stringify({ ok: true, value: EIDOS_SYSTEM_METADATA_TABLES })
  },
  async mergeSystemMetadata(requestJson: string): Promise<string> {
    try {
      if (session) throw new Error("Merge requires an isolated Runtime host")
      return mergeQuickJsSystemMetadata(requestJson)
    } catch (error) {
      return errorEnvelope(error)
    }
  },
  async selfTest(): Promise<string> {
    try {
      return await runSelfTest()
    } catch (error) {
      return JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      })
    }
  },

  async open(requestJson: string): Promise<string> {
    if (session) {
      const negotiation = await session.service.negotiate(
        { protocol: "eidos-runtime", versions: ["1.0"] },
        { requestId: "reopen-negotiate", deadlineMilliseconds: 30_000 }
      )
      return JSON.stringify({
        ok: true,
        capabilities: negotiation.capabilities,
      })
    }
    try {
      const request = JSON.parse(requestJson) as {
        mode: "create" | "open"
        title?: string
        access?: "read" | "readwrite"
      }
      const port = new QuickJsConnectionPort()
      globalThis.__eidos_scalar_dispatch = (name, argsJson) =>
        port.dispatchScalar(name, argsJson)
      const environment = liveEnvironment()
      const binding =
        request.mode === "create"
          ? await Runtime.create(
              port,
              environment,
              { title: request.title ?? "Untitled" },
              { cancellation }
            )
          : await Runtime.open(
              port,
              environment,
              request.access ?? "readwrite",
              { cancellation }
            )
      session = {
        port,
        service: binding.service,
        hostBridge: binding.hostBridge,
      }
      const negotiation = await binding.service.negotiate(
        { protocol: "eidos-runtime", versions: ["1.0"] },
        { requestId: "open-negotiate", deadlineMilliseconds: 30_000 }
      )
      return JSON.stringify({
        ok: true,
        capabilities: negotiation.capabilities,
      })
    } catch (error) {
      return errorEnvelope(error)
    }
  },

  async assertAssetWritable(): Promise<string> {
    try {
      const { hostBridge } = requireSession()
      if (!hostBridge.assertAssetWritable) {
        throw new Error("Runtime cannot check asset writability")
      }
      hostBridge.assertAssetWritable()
      return JSON.stringify({ ok: true })
    } catch (error) {
      return errorEnvelope(error)
    }
  },

  async allocateFileEntry(requestJson: string): Promise<string> {
    try {
      const { hostBridge } = requireSession()
      const request = JSON.parse(requestJson) as {
        name: string
        mediaType: string
        size: string
        uri: string
      }
      const value = await hostBridge.allocateFileEntry(request, {
        requestId: "serve-asset-allocate",
        deadlineMilliseconds: 30_000,
      })
      return JSON.stringify({ ok: true, value })
    } catch (error) {
      return errorEnvelope(error)
    }
  },

  async call(
    method: string,
    requestJson: string,
    contextJson: string
  ): Promise<string> {
    try {
      const { service } = requireSession()
      if (!SERIALIZABLE_METHODS.has(method)) {
        throw new Error(`Unsupported runtime method: ${method}`)
      }
      const request = JSON.parse(requestJson) as Record<string, unknown>
      const context = JSON.parse(contextJson) as RequestContext
      // CSV payloads cross the HTTP JSON boundary as base64.
      if (method === "importCsv" && typeof request.csv === "string") {
        request.csv = base64ToBytes(request.csv)
      }
      let result: unknown
      if (method === "aggregateTable") {
        const { tableId, options, query } = request as {
          tableId: string
          options: any
          query?: any
        }
        result = (service as any).aggregateTable(tableId, options, query)
      } else {
        const target = service as unknown as Record<
          string,
          (request: unknown, context: RequestContext) => Promise<unknown>
        >
        result = await target[method]!(request, context)
      }
      if (
        method === "exportCsv" &&
        result !== null &&
        typeof result === "object" &&
        "csv" in result
      ) {
        const csvResult = result as { csv: Uint8Array }
        return JSON.stringify({
          ok: true,
          value: { ...csvResult, csv: bytesToBase64(csvResult.csv) },
        })
      }
      return JSON.stringify({ ok: true, value: result ?? null })
    } catch (error) {
      return errorEnvelope(error)
    }
  },

  async snapshot(): Promise<string> {
    const { port } = requireSession()
    const snapshot = await port.transaction("read", async () => {
      port.get("SELECT count(*) FROM sqlite_schema")
      return port.snapshot({
        cancellation,
        deadlineMilliseconds: 30_000,
        maxBytes: "268435456",
      })
    })
    const bytes = await snapshot.bytes.read("0", Number(snapshot.bytes.size), {
      cancellation,
      deadlineMilliseconds: 30_000,
    })
    await snapshot.release()
    return bytesToBase64(bytes)
  },

  async close(): Promise<string> {
    const current = session
    session = null
    if (current) {
      const context: RequestContext = {
        requestId: "close",
        deadlineMilliseconds: 30_000,
      }
      await current.service.close(context)
      current.port.close()
    }
    return JSON.stringify({ ok: true })
  },
}
