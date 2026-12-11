import type {
  AssetLease,
  EidosFileCsvImportOptions,
  EidosFileCsvImportPlan,
  EidosFileCsvImportResult,
  EidosFileSnapshot,
  FileEntry,
  RequestContext,
  RuntimeClient,
  UrlImageLease,
} from "@eidos.space/eidos-file"
import type { PluginManifest as SdkPluginManifest } from "@eidos.space/plugin-sdk"
import type { PluginLanguageData } from "@eidos.space/plugin-runtime/i18n"
import {
  EidosRuntimeEditorDataSource,
  type EidosFileEditorDataSource,
} from "@eidos.space/eidos-file-ui"

export interface CliHostManifest {
  mode: "cli" | "publish"
  fileName: string
  access: "read" | "readwrite"
  network?: "loopback" | "lan" | "relay" | "publish-container"
  assets?: CliHostAssetManifest
}

export interface CliHostAssetManifest {
  mounted: boolean
  assetBytesMax: string
  assetPreviewBytesMax: string
  concurrentAssetLeasesMax: number
  assetReadSchemes: string[]
  assetWriteSchemes: string[]
}

export interface EidosFileHttpOpenResult {
  snapshot: EidosFileSnapshot
  migrated: boolean
  recovered: boolean
  storage: "memory"
}

export interface EidosFileHttpExportResult {
  bytes: Uint8Array
  integrity: "ok"
}

interface HttpEnvelope {
  ok: boolean
  value?: unknown
  error?: { code?: string; message: string; retryable?: boolean }
}

const HTTP_CLIENT_ID = createBrowserId()

interface PublishGatewaySession {
  ticket: string
  runtimeBase: string
  expiresAtMilliseconds: number
}

let publishGatewaySession: PublishGatewaySession | null = null
let publishGatewaySessionPromise: Promise<PublishGatewaySession> | null = null

export class CliHostAccessError extends Error {
  constructor(
    readonly code: "pairing-required" | "pairing-failed",
    message: string
  ) {
    super(message)
    this.name = "CliHostAccessError"
  }
}

export function createBrowserId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID()
  }
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
    return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function publishGatewaySlug(): string | null {
  if (typeof document === "undefined") return null
  const value = document
    .querySelector('meta[name="eidos-publish-slug"]')
    ?.getAttribute("content")
  return value &&
    new TextEncoder().encode(value).length <= 1024 &&
    value
      .split("/")
      .every(
        (part) =>
          part !== "." &&
          part !== ".." &&
          part.trim() === part &&
          /^[\p{L}\p{N} _().-]+$/u.test(part)
      )
    ? value
    : null
}

async function requirePublishGatewaySession(): Promise<PublishGatewaySession> {
  const current = publishGatewaySession
  if (current && current.expiresAtMilliseconds - Date.now() > 30_000) {
    return current
  }
  if (publishGatewaySessionPromise) return await publishGatewaySessionPromise
  const slug = publishGatewaySlug()
  if (slug === null) throw new Error("Publish Gateway context is unavailable")
  publishGatewaySessionPromise = (async () => {
    const response = await fetch("/_eidos/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug }),
    })
    let value: unknown
    try {
      value = await response.json()
    } catch {
      throw new Error(
        `Publish Runtime session failed with HTTP ${response.status}`
      )
    }
    if (!response.ok || !isPublishSessionResponse(value)) {
      throw new Error(
        `Publish Runtime session failed with HTTP ${response.status}`
      )
    }
    const session = {
      ticket: value.ticket,
      runtimeBase: value.runtimeBase,
      expiresAtMilliseconds: Date.parse(value.expiresAt),
    }
    publishGatewaySession = session
    return session
  })()
  try {
    return await publishGatewaySessionPromise
  } finally {
    publishGatewaySessionPromise = null
  }
}

async function hostFetch(
  path: string,
  init?: RequestInit,
  mayRefresh = true
): Promise<Response> {
  if (publishGatewaySlug() === null) return await fetch(path, init)
  const session = await requirePublishGatewaySession()
  const headers = new Headers(init?.headers)
  headers.set("Authorization", `EidosRuntime ${session.ticket}`)
  const response = await fetch(session.runtimeBase + path, { ...init, headers })
  if (response.status === 401 && mayRefresh) {
    await response.body?.cancel()
    publishGatewaySession = null
    return await hostFetch(path, init, false)
  }
  return response
}

function isPublishSessionResponse(value: unknown): value is {
  ticket: string
  runtimeBase: string
  expiresAt: string
} {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { ticket?: unknown }).ticket === "string" &&
    typeof (value as { runtimeBase?: unknown }).runtimeBase === "string" &&
    typeof (value as { expiresAt?: unknown }).expiresAt === "string" &&
    Number.isFinite(Date.parse((value as { expiresAt: string }).expiresAt))
  )
}

function accessTokenFromHash(): string | null {
  if (typeof window === "undefined") return null
  const token = new URLSearchParams(window.location.hash.slice(1)).get("access")
  return token && /^[A-Za-z0-9_-]{16,512}$/.test(token) ? token : null
}

function clearAccessTokenHash(): void {
  if (typeof window === "undefined" || !window.location.hash) return
  const url = new URL(window.location.href)
  url.hash = ""
  window.history.replaceState(window.history.state, "", url)
}

export async function establishCliHostSession(
  suppliedToken?: string
): Promise<boolean> {
  if (publishGatewaySlug() !== null) {
    await requirePublishGatewaySession()
    return true
  }
  const supplied = suppliedToken?.trim()
  let token = supplied || accessTokenFromHash()
  if (supplied?.startsWith("http://") || supplied?.startsWith("https://")) {
    try {
      token = new URLSearchParams(new URL(supplied).hash.slice(1)).get("access")
    } catch {
      token = null
    }
  }
  if (!token) return false
  if (!/^[A-Za-z0-9_-]{16,512}$/.test(token)) {
    throw new CliHostAccessError(
      "pairing-failed",
      "Enter the complete Eidos Serve access link or its access key."
    )
  }
  const response = await fetch("/api/session", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Eidos-Client-ID": HTTP_CLIENT_ID,
    },
  })
  if (!response.ok) {
    let message = "The Eidos Serve access key was not accepted."
    try {
      const envelope = (await response.json()) as HttpEnvelope
      message = envelope.error?.message ?? message
    } catch {
      // Keep the stable public error when the response is not JSON.
    }
    throw new CliHostAccessError("pairing-failed", message)
  }
  clearAccessTokenHash()
  return true
}

export function subscribeCliHostEvents(callbacks: {
  onRevision: (revision: string) => void
  onInstanceChange: () => void
  onOpen?: () => void
  onError?: () => void
}): () => void {
  if (publishGatewaySlug() !== null) return () => undefined
  const events = new EventSource(
    `/api/events?client=${encodeURIComponent(HTTP_CLIENT_ID)}`
  )
  let serveInstanceId: string | undefined
  let reconnectPending = false
  let reconnectFallback: ReturnType<typeof setTimeout> | undefined

  const clearReconnectFallback = () => {
    if (reconnectFallback === undefined) return
    clearTimeout(reconnectFallback)
    reconnectFallback = undefined
  }

  events.addEventListener("instance", (event) => {
    try {
      const value = JSON.parse((event as MessageEvent<string>).data) as {
        instanceId?: unknown
      }
      if (typeof value.instanceId !== "string" || !value.instanceId) return
      if (
        serveInstanceId !== undefined &&
        value.instanceId !== serveInstanceId
      ) {
        clearReconnectFallback()
        events.close()
        callbacks.onInstanceChange()
        return
      }
      serveInstanceId = value.instanceId
      if (reconnectPending) {
        reconnectPending = false
        clearReconnectFallback()
        callbacks.onOpen?.()
      }
    } catch {
      // Ignore malformed instance frames and keep the current session.
    }
  })
  events.addEventListener("revision", (event) => {
    try {
      const value = JSON.parse((event as MessageEvent<string>).data) as {
        revision?: unknown
      }
      if (typeof value.revision === "string") {
        callbacks.onRevision(value.revision)
      }
    } catch {
      // Ignore malformed event payloads and wait for the next revision.
    }
  })
  if (callbacks.onOpen) {
    events.addEventListener("open", () => {
      if (serveInstanceId === undefined) {
        callbacks.onOpen?.()
        return
      }
      reconnectPending = true
      clearReconnectFallback()
      reconnectFallback = setTimeout(() => {
        reconnectFallback = undefined
        if (!reconnectPending) return
        reconnectPending = false
        callbacks.onOpen?.()
      }, 1_000)
    })
  }
  if (callbacks.onError) events.addEventListener("error", callbacks.onError)
  return () => {
    clearReconnectFallback()
    events.close()
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

async function postJson(path: string, body: unknown): Promise<HttpEnvelope> {
  const response = await hostFetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Eidos-Client-ID": HTTP_CLIENT_ID,
    },
    body: JSON.stringify(body),
  })
  const envelope = (await response.json()) as HttpEnvelope
  if (!response.ok) {
    throw Object.assign(
      new Error(envelope.error?.message ?? `HTTP ${response.status}`),
      { code: envelope.error?.code ?? "http-error" }
    )
  }
  return envelope
}

function unwrap(envelope: HttpEnvelope): unknown {
  if (!envelope.ok) {
    throw Object.assign(
      new Error(envelope.error?.message ?? "The runtime call failed"),
      {
        code: envelope.error?.code ?? "unknown",
        retryable: envelope.error?.retryable === true,
      }
    )
  }
  return envelope.value
}

async function responseEnvelope(response: Response): Promise<HttpEnvelope> {
  let envelope: HttpEnvelope
  try {
    envelope = (await response.json()) as HttpEnvelope
  } catch {
    throw new Error(`HTTP ${response.status}`)
  }
  if (!response.ok) {
    throw Object.assign(
      new Error(envelope.error?.message ?? `HTTP ${response.status}`),
      { code: envelope.error?.code ?? "http-error" }
    )
  }
  return envelope
}

export async function uploadCliHostAsset(file: File): Promise<FileEntry> {
  const parameters = new URLSearchParams({
    name: file.name,
    ...(file.type ? { mediaType: file.type } : {}),
  })
  const response = await hostFetch(`/api/assets/upload?${parameters}`, {
    method: "POST",
    headers: { "X-Eidos-Client-ID": HTTP_CLIENT_ID },
    body: file,
  })
  return unwrap(await responseEnvelope(response)) as FileEntry
}

export async function uploadCliHostAssets(
  files: readonly File[]
): Promise<FileEntry[]> {
  if (files.length < 1 || files.length > 32) {
    throw new Error("Choose between 1 and 32 files")
  }
  const entries: FileEntry[] = []
  for (const file of files) entries.push(await uploadCliHostAsset(file))
  return entries
}

export async function acquireCliHostRemoteAsset(
  uri: string,
  name?: string
): Promise<FileEntry> {
  return unwrap(
    await postJson("/api/assets/remote", {
      uri,
      ...(name ? { name } : {}),
    })
  ) as FileEntry
}

export async function resolveCliHostAsset(
  entryId: string,
  purpose: AssetLease["purpose"]
): Promise<AssetLease> {
  return unwrap(
    await postJson("/api/assets/resolve", { entryId, purpose })
  ) as AssetLease
}

export async function resolveCliHostUrlImage(
  uri: string,
  purpose: UrlImageLease["purpose"]
): Promise<UrlImageLease> {
  return unwrap(
    await postJson("/api/url-images/resolve", { uri, purpose })
  ) as UrlImageLease
}

export async function releaseCliHostAsset(leaseId: string): Promise<void> {
  unwrap(await postJson("/api/assets/release", { leaseId }))
}

function sanitizeContext(context: RequestContext): RequestContext {
  return {
    requestId: context.requestId,
    ...(context.deadlineMilliseconds !== undefined
      ? { deadlineMilliseconds: context.deadlineMilliseconds }
      : {}),
  }
}

/**
 * RuntimeClient over the CLI's embedded QuickJS runtime HTTP bridge. Binary
 * payloads (CSV import/export) ride as base64; every other request/response
 * is already JSON-safe.
 */
export class HttpRuntimeClient implements RuntimeClient {
  constructor(
    private readonly transport?: (
      method: string,
      request: unknown,
      context: RequestContext
    ) => Promise<unknown>
  ) {}
  async negotiate(
    request: { protocol: "eidos-runtime"; versions: ["1.0"] },
    context: RequestContext
  ) {
    return (await this.call("negotiate", request, context)) as Awaited<
      ReturnType<RuntimeClient["negotiate"]>
    >
  }

  async getSnapshot(
    request: { minimumRevision?: string },
    context: RequestContext
  ) {
    return (await this.call("getSnapshot", request, context)) as Awaited<
      ReturnType<RuntimeClient["getSnapshot"]>
    >
  }

  async getSchemaPage(
    request: Parameters<RuntimeClient["getSchemaPage"]>[0],
    context: RequestContext
  ) {
    return (await this.call("getSchemaPage", request, context)) as Awaited<
      ReturnType<RuntimeClient["getSchemaPage"]>
    >
  }

  async getRecordNeighbors(
    request: Parameters<RuntimeClient["getRecordNeighbors"]>[0],
    context: RequestContext
  ) {
    return (await this.call("getRecordNeighbors", request, context)) as Awaited<
      ReturnType<RuntimeClient["getRecordNeighbors"]>
    >
  }

  async queryRows(
    request: Parameters<RuntimeClient["queryRows"]>[0],
    context: RequestContext
  ) {
    return (await this.call("queryRows", request, context)) as Awaited<
      ReturnType<RuntimeClient["queryRows"]>
    >
  }

  async getRowsById(
    request: Parameters<RuntimeClient["getRowsById"]>[0],
    context: RequestContext
  ) {
    return (await this.call("getRowsById", request, context)) as Awaited<
      ReturnType<RuntimeClient["getRowsById"]>
    >
  }

  async queryRowPages(
    request: Parameters<NonNullable<RuntimeClient["queryRowPages"]>>[0],
    context: RequestContext
  ) {
    return (await this.call("queryRowPages", request, context)) as Awaited<
      ReturnType<NonNullable<RuntimeClient["queryRowPages"]>>
    >
  }

  async aggregate(
    request: Parameters<RuntimeClient["aggregate"]>[0],
    context: RequestContext
  ) {
    return (await this.call("aggregate", request, context)) as Awaited<
      ReturnType<RuntimeClient["aggregate"]>
    >
  }

  async groupRows(
    request: Parameters<RuntimeClient["groupRows"]>[0],
    context: RequestContext
  ) {
    return (await this.call("groupRows", request, context)) as Awaited<
      ReturnType<RuntimeClient["groupRows"]>
    >
  }

  async queryGroupRows(
    request: Parameters<RuntimeClient["queryGroupRows"]>[0],
    context: RequestContext
  ) {
    return (await this.call("queryGroupRows", request, context)) as Awaited<
      ReturnType<RuntimeClient["queryGroupRows"]>
    >
  }

  async previewFormula(
    request: Parameters<RuntimeClient["previewFormula"]>[0],
    context: RequestContext
  ) {
    return (await this.call("previewFormula", request, context)) as Awaited<
      ReturnType<RuntimeClient["previewFormula"]>
    >
  }

  async mutateRows(
    request: Parameters<RuntimeClient["mutateRows"]>[0],
    context: RequestContext
  ) {
    return (await this.call("mutateRows", request, context)) as Awaited<
      ReturnType<RuntimeClient["mutateRows"]>
    >
  }

  async revertMutation(
    request: { undoToken: string; expectedRevision: string },
    context: RequestContext
  ) {
    return (await this.call("revertMutation", request, context)) as Awaited<
      ReturnType<NonNullable<RuntimeClient["revertMutation"]>>
    >
  }

  async mutateView(
    request: Parameters<RuntimeClient["mutateView"]>[0],
    context: RequestContext
  ) {
    return (await this.call("mutateView", request, context)) as Awaited<
      ReturnType<RuntimeClient["mutateView"]>
    >
  }

  async reorderViewRows(
    request: Parameters<NonNullable<RuntimeClient["reorderViewRows"]>>[0],
    context: RequestContext
  ) {
    return (await this.call("reorderViewRows", request, context)) as Awaited<
      ReturnType<NonNullable<RuntimeClient["reorderViewRows"]>>
    >
  }

  async preflightSchema(
    request: Parameters<RuntimeClient["preflightSchema"]>[0],
    context: RequestContext
  ) {
    return (await this.call("preflightSchema", request, context)) as Awaited<
      ReturnType<RuntimeClient["preflightSchema"]>
    >
  }

  async getSchemaPlanDependencies(
    request: { planToken: string; cursor?: string; limit: number },
    context: RequestContext
  ) {
    return (await this.call(
      "getSchemaPlanDependencies",
      request,
      context
    )) as Awaited<ReturnType<RuntimeClient["getSchemaPlanDependencies"]>>
  }

  async mutateSchema(
    request: Parameters<RuntimeClient["mutateSchema"]>[0],
    context: RequestContext
  ) {
    return (await this.call("mutateSchema", request, context)) as Awaited<
      ReturnType<RuntimeClient["mutateSchema"]>
    >
  }

  async validate(
    request: Parameters<RuntimeClient["validate"]>[0],
    context: RequestContext
  ) {
    return (await this.call("validate", request, context)) as Awaited<
      ReturnType<RuntimeClient["validate"]>
    >
  }

  async exportCsv(
    request: Parameters<NonNullable<RuntimeClient["exportCsv"]>>[0],
    context: RequestContext
  ) {
    const value = (await this.call("exportCsv", request, context)) as {
      csv: string
    } & Record<string, unknown>
    return {
      ...value,
      csv: base64ToBytes(value.csv),
    } as Awaited<ReturnType<NonNullable<RuntimeClient["exportCsv"]>>>
  }

  async importCsv(
    request: Parameters<NonNullable<RuntimeClient["importCsv"]>>[0],
    context: RequestContext
  ) {
    const wire = {
      ...request,
      csv: bytesToBase64(new Uint8Array(request.csv)),
    }
    return (await this.call("importCsv", wire, context)) as Awaited<
      ReturnType<NonNullable<RuntimeClient["importCsv"]>>
    >
  }

  async cancel(_request: { requestId: string }): Promise<void> {
    // The CLI runtime executes calls serially; there is nothing to interrupt.
  }

  async close(_context: RequestContext): Promise<void> {
    // Session lifecycle is owned by EidosFileHttpClient.close().
  }

  async aggregateTable(tableId: string, options: unknown, query?: unknown) {
    return await this.call(
      "aggregateTable",
      { tableId, options, query },
      {
        requestId: "aggregateTable",
        deadlineMilliseconds: 30_000,
      }
    )
  }

  private async call(
    method: string,
    request: unknown,
    context: RequestContext
  ): Promise<unknown> {
    if (this.transport) return this.transport(method, request, context)
    const envelope = await postJson("/api/runtime/call", {
      method,
      request,
      context: sanitizeContext(context),
    })
    return unwrap(envelope)
  }
}

/**
 * Editor session client over the CLI HTTP bridge. The server owns the .eidos
 * file; there is no browser file handle and no OPFS recovery copy.
 */
export class EidosFileHttpClient {
  constructor(
    private readonly consumer: {
      calendarQueryVersion?: 2
      calendarWindowVersion?: 1
    } = {}
  ) {}
  readonly kind = "http" as const
  private editor: EidosRuntimeEditorDataSource | null = null
  private inFlightMutations = 0
  private terminated = false

  get readOnly(): boolean {
    return this.editor?.readOnly ?? true
  }

  async openEditorSource(
    fileName: string,
    recoveryId: string,
    access: "read" | "readwrite" = "readwrite"
  ): Promise<EidosFileHttpOpenResult> {
    void recoveryId
    const envelope = await postJson("/api/runtime/open", { access })
    unwrap(envelope)
    const snapshot = await this.connectEditor(fileName)
    return { snapshot, migrated: false, recovered: false, storage: "memory" }
  }

  async openEditorRecovery(): Promise<never> {
    throw new Error("CLI-hosted sessions have no recovery working copy")
  }

  getSnapshot(...args: Parameters<EidosFileEditorDataSource["getSnapshot"]>) {
    return this.requireEditor().getSnapshot(...args)
  }

  getPage(...args: Parameters<EidosFileEditorDataSource["getPage"]>) {
    return this.requireEditor().getPage(...args)
  }

  getRow(
    ...args: Parameters<NonNullable<EidosFileEditorDataSource["getRow"]>>
  ) {
    return this.requireEditor().getRow(...args)
  }

  getGroupCounts(
    ...args: Parameters<
      NonNullable<EidosFileEditorDataSource["getGroupCounts"]>
    >
  ) {
    return this.requireEditor().getGroupCounts(...args)
  }

  getRecordNeighbors(
    ...args: Parameters<
      NonNullable<EidosFileEditorDataSource["getRecordNeighbors"]>
    >
  ) {
    return this.requireEditor().getRecordNeighbors(...args)
  }

  calculateColumnStats(
    ...args: Parameters<EidosFileEditorDataSource["calculateColumnStats"]>
  ) {
    return this.requireEditor().calculateColumnStats(...args)
  }

  aggregateTable(
    ...args: Parameters<
      NonNullable<EidosFileEditorDataSource["aggregateTable"]>
    >
  ) {
    return this.requireEditor().aggregateTable(...args)
  }

  previewFormula(
    ...args: Parameters<
      NonNullable<EidosFileEditorDataSource["previewFormula"]>
    >
  ) {
    return this.requireEditor().previewFormula(...args)
  }

  insertRow(...args: Parameters<EidosFileEditorDataSource["insertRow"]>) {
    return this.trackMutation(() => this.requireEditor().insertRow(...args))
  }
  updateRows(
    ...args: Parameters<NonNullable<EidosFileEditorDataSource["updateRows"]>>
  ) {
    return this.trackMutation(() => this.requireEditor().updateRows(...args))
  }

  pasteRows(
    ...args: Parameters<NonNullable<EidosFileEditorDataSource["pasteRows"]>>
  ) {
    return this.trackMutation(() => this.requireEditor().pasteRows(...args))
  }

  updateRow(...args: Parameters<EidosFileEditorDataSource["updateRow"]>) {
    return this.trackMutation(() => this.requireEditor().updateRow(...args))
  }

  deleteRowRanges(
    ...args: Parameters<EidosFileEditorDataSource["deleteRowRanges"]>
  ) {
    return this.trackMutation(() =>
      this.requireEditor().deleteRowRanges(...args)
    )
  }

  deleteRows(...args: Parameters<EidosFileEditorDataSource["deleteRows"]>) {
    return this.trackMutation(() => this.requireEditor().deleteRows(...args))
  }

  updateField(...args: Parameters<EidosFileEditorDataSource["updateField"]>) {
    return this.trackMutation(() => this.requireEditor().updateField(...args))
  }

  addField(...args: Parameters<EidosFileEditorDataSource["addField"]>) {
    return this.trackMutation(() => this.requireEditor().addField(...args))
  }

  deleteField(...args: Parameters<EidosFileEditorDataSource["deleteField"]>) {
    return this.trackMutation(() => this.requireEditor().deleteField(...args))
  }

  createTable(...args: Parameters<EidosFileEditorDataSource["createTable"]>) {
    return this.trackMutation(() => this.requireEditor().createTable(...args))
  }

  updateTable(...args: Parameters<EidosFileEditorDataSource["updateTable"]>) {
    return this.trackMutation(() => this.requireEditor().updateTable(...args))
  }

  deleteTable(...args: Parameters<EidosFileEditorDataSource["deleteTable"]>) {
    return this.trackMutation(() => this.requireEditor().deleteTable(...args))
  }

  reorderTables(
    ...args: Parameters<NonNullable<EidosFileEditorDataSource["reorderTables"]>>
  ) {
    return this.trackMutation(() => this.requireEditor().reorderTables(...args))
  }

  createView(...args: Parameters<EidosFileEditorDataSource["createView"]>) {
    return this.trackMutation(() => this.requireEditor().createView(...args))
  }

  duplicateView(
    ...args: Parameters<EidosFileEditorDataSource["duplicateView"]>
  ) {
    return this.trackMutation(() => this.requireEditor().duplicateView(...args))
  }

  deleteView(...args: Parameters<EidosFileEditorDataSource["deleteView"]>) {
    return this.trackMutation(() => this.requireEditor().deleteView(...args))
  }

  reorderViews(...args: Parameters<EidosFileEditorDataSource["reorderViews"]>) {
    return this.trackMutation(() => this.requireEditor().reorderViews(...args))
  }

  updateView(...args: Parameters<EidosFileEditorDataSource["updateView"]>) {
    return this.trackMutation(() => this.requireEditor().updateView(...args))
  }

  previewCsv(
    fileName: string,
    bytes: ArrayBuffer,
    options: EidosFileCsvImportOptions = {}
  ): Promise<EidosFileCsvImportPlan> {
    return this.requireEditor().previewCsv(fileName, bytes, options)
  }

  importCsv(
    fileName: string,
    bytes: ArrayBuffer,
    options: EidosFileCsvImportOptions = {}
  ): Promise<{
    snapshot: EidosFileSnapshot
    result: EidosFileCsvImportResult
  }> {
    return this.trackMutation(() =>
      this.requireEditor().importCsv(fileName, bytes, options)
    )
  }

  hasInFlightMutations(): boolean {
    return this.inFlightMutations > 0
  }

  async discardRecovery(_recoveryId: string): Promise<{ discarded: true }> {
    return { discarded: true }
  }

  async exportFile(
    _maxBytes = "268435456"
  ): Promise<EidosFileHttpExportResult> {
    const response = await hostFetch("/api/snapshot")
    if (!response.ok) {
      throw new Error(`Snapshot export failed with HTTP ${response.status}`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return { bytes, integrity: "ok" }
  }

  /** Server-side save. Mutations are already durable; this is a checkpoint. */
  async save(): Promise<void> {
    const envelope = await postJson("/api/save", {})
    unwrap(envelope)
  }

  async close(): Promise<void> {
    if (this.terminated) return
    try {
      await postJson("/api/runtime/close", {})
    } finally {
      this.terminate()
    }
  }

  terminate(): void {
    this.terminated = true
    this.editor = null
  }

  private async connectEditor(path: string): Promise<EidosFileSnapshot> {
    const editor = new EidosRuntimeEditorDataSource(
      new HttpRuntimeClient(),
      path,
      this.consumer
    )
    this.editor = editor
    return editor.initialize()
  }

  private requireEditor(): EidosRuntimeEditorDataSource {
    if (this.terminated || !this.editor) {
      throw new Error("The Eidos File runtime session is closed")
    }
    return this.editor
  }

  private trackMutation<T>(operation: () => Promise<T>): Promise<T> {
    this.inFlightMutations += 1
    try {
      return operation().finally(() => {
        setTimeout(() => {
          this.inFlightMutations = Math.max(0, this.inFlightMutations - 1)
        }, 0)
      })
    } catch (error) {
      this.inFlightMutations -= 1
      throw error
    }
  }
}

export async function fetchCliHostManifest(): Promise<CliHostManifest | null> {
  try {
    const response = await hostFetch("/api/manifest")
    if (response.status === 401) {
      throw new CliHostAccessError(
        "pairing-required",
        "Open the LAN access link printed by eidos serve, or enter its access key."
      )
    }
    if (!response.ok) return null
    const manifest = (await response.json()) as Partial<CliHostManifest>
    if (
      (manifest?.mode !== "cli" && manifest?.mode !== "publish") ||
      typeof manifest.fileName !== "string" ||
      (manifest.access !== "read" && manifest.access !== "readwrite") ||
      (manifest.mode === "publish" && manifest.access !== "read")
    ) {
      return null
    }
    return manifest as CliHostManifest
  } catch (error) {
    if (error instanceof CliHostAccessError) throw error
    return null
  }
}

export interface PluginViewDescriptor {
  id: string
  title: string
  kind: "page" | "file"
  capabilities?: Array<
    "document" | "eidos/schema" | "eidos/table" | "eidos/config"
  >
  entry: string
  access?: string
  configuration?: {
    type?: string
    properties: Record<
      string,
      {
        type: string
        title?: string
        default?: unknown
        enum?: unknown[]
        description?: string
        [key: string]: unknown
      }
    >
    [key: string]: unknown
  }
}

export interface PluginPlacement {
  location: string
  view: string
}

export interface PluginManifest {
  i18n?: SdkPluginManifest["i18n"]
  apiVersion?: number
  id: string
  name: string
  version: string
  icon?: unknown
  views?: PluginViewDescriptor[]
  placements?: PluginPlacement[]
  browser?: {
    workers?: boolean
    networkOrigins?: string[]
  }
}

export interface PluginListing {
  plugins: {
    id: string
    enabled: boolean
    manifest: PluginManifest
    localization?: PluginLanguageData
  }[]
}

export async function fetchPlugins(): Promise<PluginListing | null> {
  try {
    const response = await hostFetch("/api/plugins")
    if (!response.ok) return null
    return (await response.json()) as PluginListing
  } catch {
    return null
  }
}
