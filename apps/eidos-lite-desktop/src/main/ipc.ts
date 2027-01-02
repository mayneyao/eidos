import type {
  BrowserClearSiteDataRequest,
  BrowserCommand,
  BrowserExternalSourceKind,
  BrowserImportCookiesRequest,
  BrowserImportCookieTextRequest,
} from "../shared/sidebar-browser"
import {
  normalizeBrowserTranslationRequest,
  normalizeTranslationModelsRequest,
  type TranslationStatus,
} from "../shared/translation"
import { prepareTranslationModels } from "./translation/service"
import { registerAgentIpc } from "./agent/ipc"
import { createAsrService } from "./agent/asr/asr-service"
import { createPublicKey, randomUUID } from "node:crypto"
import {
  readTraceKey,
  readTraceValueKey,
  runtimeReadTrace,
} from "../runtime/read-trace"
import { createRememberedSyncUnlocks } from "./sync/create-remembered-sync-unlocks"
import { canRememberSyncUnlock } from "./sync/remembered-sync-unlocks"
import { CustomSyncServers } from "./sync/custom-sync-servers"
import type { SpaceSession } from "./space/space-session"
import { reviewExistingSpace } from "./sync/review-existing-space"
import type { EidosSyncStatus } from "../shared/contracts"
import type { GraftEncryptedInput } from "../shared/graft-sdk-contracts"
import type { EidosSyncEncryption } from "../shared/contracts"
import { registerPluginIpc } from "./plugins/plugin-ipc"
import { desktopHome } from "./eidos-home"
import { getEidosLiteSystemLocale } from "./system-locale"
import { PeerService } from "./peer/peer-service"
import { PeerPreferencesStore } from "./peer/peer-preferences"
import { PairingPrompt } from "./peer/pairing-prompt"
import { normalizeTextSearchOptions } from "../shared/text-search"
import { normalizeExplorerCalendarExecution } from "../shared/explorer-calendar"
import { normalizeExplorerFileFilter } from "../shared/explorer-file-filter"
import { normalizeExplorerFilesQuery } from "../shared/explorer-file-list"
import { normalizeExplorerThumbnailRequest } from "../shared/explorer-media"
import { normalizeExplorerSummaryRequest } from "../shared/explorer-summary"
import { SparkService } from "./account/spark-service"
import { hasSparkFeature, type SparkStatus } from "../shared/spark"
import { accountStorageKey } from "../shared/service-environment"
import { systemFileThumbnail } from "./space/file-thumbnails"
import { filePropertiesLocationPath } from "./file-properties-path"
import {
  detectMediaFileType,
  issueMediaPreviewUrl,
} from "./space/media-file-preview"
import {
  resolveEidosLiteLocale,
  translateEidosLite,
  type EidosLiteMessageValues,
} from "../shared/i18n"
import fs from "node:fs/promises"
import path from "node:path"
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  shell,
} from "electron"
import type { AssetLease, UrlImageLease } from "@eidos.space/eidos-file"

import {
  EIDOS_LITE_CSV_EXPORT_BYTES_MAX,
  EIDOS_LITE_CSV_FILE_BYTES_MAX,
  EIDOS_LITE_MARKDOWN_IMAGE_BYTES_MAX,
  IPC_CHANNELS,
  RUNTIME_METHODS,
  RUNTIME_MUTATION_METHODS,
  type EidosLiteCsvSelection,
  type EidosLiteMarkdownImageImportRequest,
  type EidosLitePathClipboardMode,
  type SpacePathClipboardSources,
  type EidosLiteClipboardCommandState,
  type EidosLiteSettingsDestination,
  type HtmlPreviewOpenRequest,
  type TextFileSaveRequest,
  type EidosSyncHelpDestination,
  type EidosSyncMergeApplyRequest,
  type EidosSyncMergeConflictsRequest,
  type EidosSyncMergeContinueRequest,
  type EidosSyncMergePathsRequest,
  type EidosSyncMergeResolvePathRequest,
  type EidosSyncMergeSchemaChoice,
  type EidosSyncMergeResolveCellRequest,
  type EidosSyncMergeResolveRowRequest,
  type EidosSyncMergeResolveTableRequest,
  type EidosSyncMergeResponse,
  type EidosSyncMergeSqliteDiffRequest,
  type EidosSyncMergeSqliteVersion,
  type EidosSyncMergeUnresolvePathRequest,
  type EidosSyncMergeVersionRequest,
  type EidosSyncMergeWriteTextRequest,
  type EidosSyncQueueStatus,
  type EidosSyncRunResponse,
  type SyncAccountStatus,
  type EidosSyncPreflightApproval,
  type EidosSyncPhase,
  type RuntimeCalls,
  type RuntimeMethod,
  type SpaceWorkingChangesDiscardRequest,
} from "../shared/contracts"
import type { EidosLiteServiceEnvironment } from "../shared/service-environment"
import {
  supportsEncryptedSync,
  customSyncOrigin,
} from "../shared/sync-encryption"
import {
  eidosSyncHelpUrl,
  requiredEidosLiteExternalUrl,
} from "../shared/external-url"
import { eidosLiteLogger, logCorrelationKey } from "./logging"
import type { EidosLiteUpdater } from "./updater"
import {
  EIDOS_LITE_ASSET_BYTES_MAX,
  EIDOS_LITE_ASSET_IMPORT_COUNT_MAX,
  portableEidosFileAssetName,
  type EidosFileAssetIdentity,
  type EidosFileAttachmentDataSource,
} from "./space/eidos-file-attachments"
import { BackgroundSyncQueue } from "./sync/background-sync-queue"
import { AutomaticSync } from "./sync/automatic-sync"
import { AutomaticMaterializationCoordinator } from "./sync/automatic-materialization"
import { cloudDisplayNameForLocalSpace } from "./sync/cloud-space-name"
import { classifyMergeFailure } from "./sync/merge-failure"
import { requiredMergeStateToken } from "./sync/merge-token"
import type { SyncControlPlane } from "./sync/sync-control-plane"
import {
  classifySyncFailure,
  classifyCustomSyncFailure,
  type PackagedSyncFault,
} from "./sync/sync-failure"
import { SyncExecutor } from "./sync/sync-executor"
import { SyncQueueStore } from "./sync/sync-queue-store"
import { SyncRunTracker } from "./sync/sync-run-tracker"
import {
  bindSyncSessionLifecycle,
  SyncSessionLifecycle,
} from "./sync/sync-session-lifecycle"
import { SyncAccountAdmission } from "./sync/sync-account-admission"
import { readSyncStatus } from "./sync/sync-status-query"
import type { WindowController } from "./window-controller"
import { SidebarBrowser } from "./sidebar-browser"
import { HtmlPreviewViewManager } from "./html-preview-view"
import { eidosLitePreferencesPatch } from "./preferences-patch"
import {
  EidosPublishEngine,
  requiredPublicationBindingsRequest,
  requiredPublishCollectRequest,
  requiredPublishRequest,
} from "./publish/publish-engine"
import type { TerminalSessionManager } from "./terminal/terminal-session-manager"
import {
  configuredTerminalShell,
  detectTerminalShells,
} from "./terminal/terminal-shells"

const runtimeMethods = new Set<RuntimeMethod>(RUNTIME_METHODS)
const CSV_SOURCE_TTL_MS = 30 * 60_000
const CSV_SOURCES_PER_WINDOW_MAX = 8
const ASSET_LEASE_TTL_MS = 5 * 60_000
const ASSET_LEASES_PER_SESSION_MAX = 16

interface RegisteredCsvSource extends EidosLiteCsvSelection {
  sourcePath: string
  expiresAtMs: number
}

interface RegisteredAssetLeaseBase {
  ownerId: number
  sessionId: string
  lease: AssetLease
  expiresAtMs: number
}

type RegisteredAssetLease =
  | (RegisteredAssetLeaseBase & {
      kind: "local"
      absolutePath: string
      identity: EidosFileAssetIdentity
    })
  | (RegisteredAssetLeaseBase & {
      kind: "network"
      bytes: Uint8Array
    })

interface RegisteredUrlImageLease {
  ownerId: number
  sessionId: string
  lease: UrlImageLease
  expiresAtMs: number
}

function pathClipboardSources(
  value: unknown
): SpacePathClipboardSources | undefined {
  if (value === undefined) return undefined
  if (
    !value ||
    typeof value !== "object" ||
    !("spaceId" in value) ||
    !("sources" in value) ||
    !Array.isArray(value.sources) ||
    value.sources.length > 10000
  )
    throw new Error("Invalid file clipboard sources")
  return {
    spaceId: requiredString(value.spaceId, "Space identity"),
    sources: value.sources.map((source: unknown) => {
      if (
        !source ||
        typeof source !== "object" ||
        !("relativePath" in source) ||
        !("token" in source)
      )
        throw new Error("Invalid file clipboard source")
      return {
        relativePath: requiredString(source.relativePath, "Space path"),
        token: requiredString(source.token, "Source identity"),
      }
    }),
  }
}

function optionalRelativePath(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null
  if (typeof value !== "string") throw new Error("Invalid Space folder")
  return value
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`Invalid ${label}`)
  return value
}

const GRAFT_ID_PATTERN = /^[a-f\d]{64}$/iu
const MERGE_TEXT_BYTES_MAX = 8 * 1024 * 1024

function mergeStateToken(value: unknown): string {
  return requiredMergeStateToken(value)
}

function mergePath(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 4_096) {
    throw new Error("Invalid merge path")
  }
  return value
}

function mergeChoice(value: unknown): "ours" | "theirs" {
  if (value !== "ours" && value !== "theirs") {
    throw new Error("Invalid merge result")
  }
  return value
}

function mergeApplyRequest(value: unknown): EidosSyncMergeApplyRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid merge apply request")
  }
  const candidate = value as Record<string, unknown>
  if (
    (candidate.expectedHead !== null &&
      (typeof candidate.expectedHead !== "string" ||
        !GRAFT_ID_PATTERN.test(candidate.expectedHead))) ||
    typeof candidate.planToken !== "string" ||
    !GRAFT_ID_PATTERN.test(candidate.planToken)
  ) {
    throw new Error("Invalid merge apply request")
  }
  return {
    expectedHead: candidate.expectedHead as string | null,
    planToken: candidate.planToken,
  }
}

function mergePageLimit(value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 100) {
    throw new Error("Invalid merge page limit")
  }
  return Number(value)
}

function mergeCursor(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || !value || value.length > 4_096) {
    throw new Error("Invalid merge page cursor")
  }
  return value
}

function mergePathsRequest(value: unknown): EidosSyncMergePathsRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid merge paths request")
  }
  const candidate = value as Record<string, unknown>
  if (
    candidate.filter !== undefined &&
    candidate.filter !== "all" &&
    candidate.filter !== "unmerged" &&
    candidate.filter !== "resolved"
  ) {
    throw new Error("Invalid merge path filter")
  }
  return {
    stateToken: mergeStateToken(candidate.stateToken),
    ...(candidate.filter ? { filter: candidate.filter } : {}),
    ...(candidate.limit === undefined
      ? {}
      : { limit: mergePageLimit(candidate.limit) }),
    ...(candidate.after === undefined
      ? {}
      : { after: mergeCursor(candidate.after) }),
  }
}

function mergeConflictsRequest(value: unknown): EidosSyncMergeConflictsRequest {
  const page = mergePathsRequest(value)
  const candidate = value as Record<string, unknown>
  return {
    stateToken: page.stateToken,
    path: mergePath(candidate.path),
    ...(page.limit === undefined ? {} : { limit: page.limit }),
    ...(page.after === undefined ? {} : { after: page.after }),
  }
}

function mergeVersionRequest(value: unknown): EidosSyncMergeVersionRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid merge version request")
  }
  const candidate = value as Record<string, unknown>
  if (
    candidate.version !== "base" &&
    candidate.version !== "ours" &&
    candidate.version !== "theirs" &&
    candidate.version !== "result"
  ) {
    throw new Error("Invalid merge version")
  }
  return {
    stateToken: mergeStateToken(candidate.stateToken),
    path: mergePath(candidate.path),
    version: candidate.version,
  }
}

function mergeSqliteDiffRequest(
  value: unknown
): EidosSyncMergeSqliteDiffRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid merge SQLite diff request")
  }
  const candidate = value as Record<string, unknown>
  const version = (entry: unknown): EidosSyncMergeSqliteVersion => {
    if (entry === "base" || entry === "ours" || entry === "theirs") {
      return entry
    }
    throw new Error("Invalid merge SQLite version")
  }
  const from = version(candidate.from)
  const to = version(candidate.to)
  if (from === to) throw new Error("Merge SQLite versions must differ")
  const base = {
    stateToken: mergeStateToken(candidate.stateToken),
    path: mergePath(candidate.path),
    from,
    to,
  }
  if (candidate.mode === "summary") return { ...base, mode: "summary" }
  if (candidate.mode !== "rows") {
    throw new Error("Invalid merge SQLite diff mode")
  }
  return {
    ...base,
    mode: "rows",
    table: mergePath(candidate.table),
    ...(candidate.rowLimit === undefined
      ? {}
      : { rowLimit: mergePageLimit(candidate.rowLimit) }),
    ...(candidate.rowAfter === undefined
      ? {}
      : { rowAfter: mergeCursor(candidate.rowAfter) }),
  }
}

function mergeResolvePathRequest(
  value: unknown
): EidosSyncMergeResolvePathRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid merge path resolution")
  }
  const candidate = value as Record<string, unknown>
  return {
    stateToken: mergeStateToken(candidate.stateToken),
    path: mergePath(candidate.path),
    result: mergeChoice(candidate.result),
  }
}

function mergeResolveRowRequest(
  value: unknown
): EidosSyncMergeResolveRowRequest {
  const pathRequest = mergeResolvePathRequest(value)
  const candidate = value as Record<string, unknown>
  if (typeof candidate.table !== "string" || !candidate.table) {
    throw new Error("Invalid merge table")
  }
  const identity = candidate.identity
  const validNumber = Number.isSafeInteger(identity)
  const validObject =
    typeof identity === "object" &&
    identity !== null &&
    !Array.isArray(identity) &&
    Object.keys(identity).length > 0 &&
    Object.keys(identity).length <= 64 &&
    JSON.stringify(identity).length <= 64 * 1024
  if (!validNumber && !validObject) {
    throw new Error("Invalid stable merge row identity")
  }
  return {
    ...pathRequest,
    table: candidate.table,
    identity: identity as number | Record<string, unknown>,
  }
}

function mergeResolveCellRequest(
  value: unknown
): EidosSyncMergeResolveCellRequest {
  const rowRequest = mergeResolveRowRequest(value)
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.column !== "string" ||
    !candidate.column ||
    candidate.column.length > 1_024
  ) {
    throw new Error("Invalid merge column")
  }
  return { ...rowRequest, column: candidate.column }
}

function mergeResolveTableRequest(
  value: unknown
): EidosSyncMergeResolveTableRequest {
  const pathRequest = mergeResolvePathRequest(value)
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.table !== "string" ||
    !candidate.table ||
    candidate.table.length > 1_024
  ) {
    throw new Error("Invalid merge table")
  }
  return { ...pathRequest, table: candidate.table }
}

function mergeUnresolvePathRequest(
  value: unknown
): EidosSyncMergeUnresolvePathRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid merge path reset")
  }
  const candidate = value as Record<string, unknown>
  return {
    stateToken: mergeStateToken(candidate.stateToken),
    path: mergePath(candidate.path),
  }
}

function mergeWriteTextRequest(value: unknown): EidosSyncMergeWriteTextRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid merge text result")
  }
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.content !== "string" ||
    Buffer.byteLength(candidate.content, "utf8") > MERGE_TEXT_BYTES_MAX
  ) {
    throw new Error("Merged text exceeds the 8 MiB safety limit")
  }
  return {
    stateToken: mergeStateToken(candidate.stateToken),
    path: mergePath(candidate.path),
    content: candidate.content,
  }
}

function mergeContinueRequest(value: unknown): EidosSyncMergeContinueRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid continue merge request")
  }
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.message !== "string" ||
    !candidate.message.trim() ||
    candidate.message.trim().length > 200
  ) {
    throw new Error("Invalid merge checkpoint message")
  }
  return {
    stateToken: mergeStateToken(candidate.stateToken),
    message: candidate.message.trim(),
  }
}

async function mergeResponse<T>(
  operation: () => Promise<T>
): Promise<EidosSyncMergeResponse<T>> {
  try {
    return { ok: true, value: await operation() }
  } catch (error) {
    eidosLiteLogger()?.warn("sync.merge.failed", {}, error)
    return { ok: false, failure: classifyMergeFailure(error) }
  }
}

function textFileSaveRequest(value: unknown): TextFileSaveRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid text file save")
  }
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.relativePath !== "string" ||
    typeof candidate.content !== "string" ||
    typeof candidate.expectedRevision !== "string" ||
    !/^[a-f\d]{64}$/u.test(candidate.expectedRevision)
  ) {
    throw new Error("Invalid text file save")
  }
  return {
    relativePath: candidate.relativePath,
    content: candidate.content,
    expectedRevision: candidate.expectedRevision,
  }
}

function markdownImageImportRequest(
  value: unknown
): EidosLiteMarkdownImageImportRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid Markdown image import")
  }
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.relativePath !== "string" ||
    candidate.relativePath.length === 0 ||
    candidate.relativePath.length > 8_192 ||
    typeof candidate.name !== "string" ||
    candidate.name.length > 1_024 ||
    !(candidate.data instanceof Uint8Array) ||
    candidate.data.byteLength === 0 ||
    candidate.data.byteLength > EIDOS_LITE_MARKDOWN_IMAGE_BYTES_MAX
  ) {
    throw new Error("Invalid Markdown image import")
  }
  return {
    relativePath: candidate.relativePath,
    name: candidate.name,
    data: new Uint8Array(candidate.data),
  }
}

function htmlPreviewIdentity(value: unknown): string {
  if (typeof value !== "string" || !/^[\w:-]{1,128}$/u.test(value)) {
    throw new Error("Invalid HTML preview identity")
  }
  return value
}

function htmlPreviewOpenRequest(value: unknown): HtmlPreviewOpenRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid HTML preview")
  }
  const candidate = value as Record<string, unknown>
  if (typeof candidate.url !== "string") {
    throw new Error("Invalid HTML preview")
  }
  return {
    previewId: htmlPreviewIdentity(candidate.previewId),
    url: candidate.url,
  }
}

function workingChangesDiscardRequest(
  value: unknown
): SpaceWorkingChangesDiscardRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid discard changes request")
  }
  const candidate = value as Record<string, unknown>
  const target = candidate.target
  if (typeof target !== "object" || target === null) {
    throw new Error("Invalid discard changes target")
  }
  const targetCandidate = target as Record<string, unknown>
  if (
    (targetCandidate.kind !== "all" &&
      targetCandidate.kind !== "file" &&
      targetCandidate.kind !== "folder") ||
    (targetCandidate.kind !== "all" &&
      typeof targetCandidate.path !== "string") ||
    typeof candidate.expectedHead !== "string" ||
    typeof candidate.expectedChangeToken !== "string"
  ) {
    throw new Error("Invalid discard changes request")
  }
  return {
    target:
      targetCandidate.kind === "all"
        ? { kind: "all" }
        : {
            kind: targetCandidate.kind,
            path: targetCandidate.path as string,
          },
    expectedHead: candidate.expectedHead,
    expectedChangeToken: candidate.expectedChangeToken,
  }
}

function requiredBytes(value: unknown, label: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Error(`Invalid ${label}`)
  if (value.byteLength > EIDOS_LITE_CSV_EXPORT_BYTES_MAX) {
    throw new Error(`${label} exceeds the 256 MiB export limit`)
  }
  return new Uint8Array(value)
}

function requiredAbsolutePaths(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > EIDOS_LITE_ASSET_IMPORT_COUNT_MAX ||
    value.some(
      (candidate) =>
        typeof candidate !== "string" || !path.isAbsolute(candidate)
    )
  ) {
    throw new Error("Invalid attachment sources")
  }
  return [...new Set(value)]
}

function requiredAssetDataSources(
  value: unknown
): EidosFileAttachmentDataSource[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > EIDOS_LITE_ASSET_IMPORT_COUNT_MAX ||
    value.some((candidate) => {
      if (typeof candidate !== "object" || candidate === null) return true
      const { name, data, source } = candidate as {
        name?: unknown
        data?: unknown
        source?: unknown
      }
      return (
        typeof name !== "string" ||
        !(data instanceof Uint8Array) ||
        data.byteLength > EIDOS_LITE_ASSET_BYTES_MAX ||
        (source !== undefined && source !== "drop" && source !== "paste")
      )
    })
  ) {
    throw new Error("Invalid attachment sources")
  }
  return value as EidosFileAttachmentDataSource[]
}

function requiredAssetPurpose(
  value: unknown
): "thumbnail" | "preview" | "download" {
  if (value !== "thumbnail" && value !== "preview" && value !== "download") {
    throw new Error("Invalid attachment purpose")
  }
  return value
}

function requiredUrlImagePurpose(value: unknown): "thumbnail" | "preview" {
  if (value !== "thumbnail" && value !== "preview") {
    throw new Error("Invalid network image purpose")
  }
  return value
}

function syncPreflightApproval(value: unknown): EidosSyncPreflightApproval {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid Sync scope approval")
  }
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.manifestId !== "string" ||
    candidate.manifestId.length !== 64
  ) {
    throw new Error("Invalid Sync scope approval")
  }
  const remote = candidate.existingRemote
  let existingRemote: EidosSyncPreflightApproval["existingRemote"]
  if (remote !== undefined) {
    if (
      !remote ||
      typeof remote !== "object" ||
      !("remoteUrl" in remote) ||
      typeof remote.remoteUrl !== "string" ||
      !("uuid" in remote) ||
      typeof remote.uuid !== "string" ||
      candidate.switchFrom !== undefined
    )
      throw new Error("Invalid existing Space selection")
    existingRemote = { remoteUrl: remote.remoteUrl, uuid: remote.uuid }
  }
  return {
    manifestId: candidate.manifestId,
    ...(existingRemote ? { existingRemote } : {}),
    ...(typeof candidate.switchFrom === "string"
      ? { switchFrom: candidate.switchFrom }
      : {}),
  }
}

declare const __EIDOS_LITE_SPARK_PUBLIC_KEY__: string | undefined
function validateSparkPublicKey(value: string): string {
  const key = createPublicKey({
    key: Buffer.from(value, "base64"),
    format: "der",
    type: "spki",
  })
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("Spark public key must use Ed25519")
  return value
}
function sparkPublicKey(environment: string): string {
  const name = `EIDOS_LITE_SPARK_PUBLIC_KEY_${environment.toUpperCase()}`
  const developmentKey = app.isPackaged ? undefined : process.env[name]
  if (developmentKey !== undefined) {
    if (!developmentKey) throw new Error("Spark public key override is empty")
    return validateSparkPublicKey(developmentKey)
  }
  const compiled =
    typeof __EIDOS_LITE_SPARK_PUBLIC_KEY__ === "string"
      ? __EIDOS_LITE_SPARK_PUBLIC_KEY__
      : ""
  return compiled ? validateSparkPublicKey(compiled) : ""
}

export function registerIpc(
  controller: WindowController,
  services: EidosLiteServiceEnvironment,
  syncControl: SyncControlPlane,
  updater: EidosLiteUpdater,
  options: {
    syncFailuresForTesting?: readonly PackagedSyncFault[]
  } = {}
): {
  restoreDeviceSync(): Promise<void>
  close(): Promise<void>
  verifyPluginPackageForSmoke(): Promise<void>
  openPluginPackage(filePath: string): Promise<boolean>
} {
  const home = desktopHome(app)
  const asrService = createAsrService({
    home,
    onProgress: (progress) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.piAsrProgress, progress)
        }
      }
    },
  })
  const plugins = registerPluginIpc(controller, home, asrService)
  const spark = new SparkService({
    origin: services.accountOrigin,
    publicKey: sparkPublicKey(services.name),
    cachePath: path.join(
      app.getPath("userData"),
      "accounts",
      accountStorageKey(services),
      "spark-certificate.json"
    ),
    hardwareId: () => syncControl.sparkHardwareId(),
    account: async () => {
      const account = await syncControl.accountStatus()
      return account.state === "signed-in" && account.user
        ? {
            subject: account.user.id,
            token: await syncControl.accountAccessToken(),
          }
        : null
    },
  })
  controller.setSparkFeatureGuard((feature) => spark.require(feature))
  const customServers = new CustomSyncServers(
    path.join(app.getPath("userData"), "custom-sync", "servers.bin"),
    {
      isAvailable: () =>
        canRememberSyncUnlock(
          process.platform,
          safeStorage.isEncryptionAvailable(),
          process.platform === "linux"
            ? safeStorage.getSelectedStorageBackend()
            : undefined
        ),
      encrypt: (value) => safeStorage.encryptString(value),
      decrypt: (value) => safeStorage.decryptString(value),
    },
    {
      requireAccess: () => spark.require("custom-graft-sync"),
      allowLoopbackHttp:
        !app.isPackaged &&
        process.env.EIDOS_LITE_ALLOW_CUSTOM_SYNC_LOOPBACK === "1",
    }
  )
  syncControl.setCustomServers(customServers)
  let observeSparkStatus: (
    status: SparkStatus
  ) => Promise<SparkStatus> = async (status) => status
  void spark
    .status(true)
    .then((status) => observeSparkStatus(status))
    .catch(() => undefined)
  const sparkRefreshTimer = setInterval(() => {
    void spark
      .status(true)
      .then((status) => observeSparkStatus(status))
      .catch(() => undefined)
  }, 30 * 60_000)
  sparkRefreshTimer.unref()
  let lastSparkRefreshAt = 0
  ipcMain.handle(IPC_CHANNELS.sparkStatus, (_event, refresh: unknown) => {
    const now = Date.now()
    const shouldRefresh = refresh === true && now - lastSparkRefreshAt >= 5_000
    if (shouldRefresh) lastSparkRefreshAt = now
    return spark
      .status(shouldRefresh)
      .then((status) => observeSparkStatus(status))
  })
  ipcMain.handle(IPC_CHANNELS.sparkActivate, (_event, id: unknown) => {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)
      throw new Error("Invalid Spark license")
    return spark.activate(id).then((status) => observeSparkStatus(status))
  })
  ipcMain.handle(IPC_CHANNELS.sparkDeactivate, async () => {
    try {
      return await observeSparkStatus(await spark.deactivate())
    } catch (error) {
      await observeSparkStatus(await spark.status())
      throw error
    }
  })
  ipcMain.handle(IPC_CHANNELS.sparkOpen, async () => {
    const locale = await controller.locale()
    return shell.openExternal(
      new URL(
        locale === "en" ? "/account/spark" : `/${locale}/account/spark`,
        services.accountOrigin
      ).href
    )
  })
  const peers = new Map<string, PeerService>()
  const rememberedUnlocks = createRememberedSyncUnlocks(syncControl, services)
  const syncAccountAdmission = new SyncAccountAdmission()
  const manualSyncOperations = new Map<AbortController, boolean>()
  const disconnectingSpaces = new Set<string>()
  const automaticSync = new AutomaticSync({
    focused: () => BrowserWindow.getFocusedWindow() !== null,
    onError: (error) =>
      eidosLiteLogger()?.warn("sync.automatic.failed", {}, error),
  })
  const syncDraftStates = new Map<
    number,
    { spaceId: string; pending: boolean }
  >()
  const automaticMaterialization = new AutomaticMaterializationCoordinator()
  const automaticActivity = () => automaticSync.activity()
  const automaticInputOwners = new Set<Electron.WebContents>()
  const watchAutomaticActivity = (
    _event: Electron.Event,
    window: BrowserWindow
  ) => {
    const owner = window.webContents
    automaticInputOwners.add(owner)
    owner.on("before-input-event", automaticActivity)
    owner.on("before-mouse-event", automaticActivity)
    owner.once("destroyed", () => automaticInputOwners.delete(owner))
  }
  for (const window of BrowserWindow.getAllWindows())
    watchAutomaticActivity({} as Electron.Event, window)
  app.on("browser-window-created", watchAutomaticActivity)
  app.on("browser-window-focus", automaticActivity)
  app.on("browser-window-blur", automaticActivity)
  const automaticTimer = setInterval(() => void automaticSync.tick(), 1_000)
  automaticTimer.unref()
  const unsubscribeAutomaticPreferences = controller.onPreferencesChanged(
    (preferences) => automaticSync.configure(preferences.automaticSync)
  )
  void controller.getPreferences().then(
    (preferences) => automaticSync.configure(preferences.automaticSync),
    (error) =>
      eidosLiteLogger()?.warn("sync.automatic.preferences-failed", {}, error)
  )
  const assertCloudConnectionAvailable = (session: SpaceSession) => {
    if (disconnectingSpaces.has(session.canonical.id))
      throw new Error("This Space is disconnecting from cloud sync")
  }
  const cancelManualSyncOperations = (officialOnly = false) => {
    automaticSync.activity()
    for (const [operation, custom] of manualSyncOperations)
      if (!officialOnly || !custom) operation.abort()
  }
  const beginManualSyncOperation = (custom = false) => {
    const assertAccountCurrent = custom
      ? () => undefined
      : syncAccountAdmission.capture()
    const operation = new AbortController()
    manualSyncOperations.set(operation, custom)
    return {
      signal: operation.signal,
      assertCurrent: () => {
        operation.signal.throwIfAborted()
        assertAccountCurrent()
      },
      finish: () => manualSyncOperations.delete(operation),
    }
  }
  const lockAndDrainSync = async (disconnect = false, officialOnly = false) => {
    const outcomes = await Promise.allSettled([
      controller.lockEncryptedSyncSessions(disconnect, officialOnly),
      rememberedUnlocks.drainPendingUnlocks(),
    ])
    const failed = outcomes.find((outcome) => outcome.status === "rejected")
    if (failed?.status === "rejected") throw failed.reason
  }
  const syncLifecycle = new SyncSessionLifecycle({
    suspendAutomatic: () => {
      automaticSync.suspend()
      cancelManualSyncOperations()
      rememberedUnlocks.suspendAutomatic()
    },
    resumeAutomatic: () => {
      automaticSync.resume()
      rememberedUnlocks.resumeAutomatic()
    },
    lockSessions: () => {
      cancelManualSyncOperations()
      return lockAndDrainSync()
    },
    onError: () => eidosLiteLogger()?.warn("sync.encryption.lock-failed", {}),
  })
  const unbindSyncLifecycle = bindSyncSessionLifecycle(
    powerMonitor,
    syncLifecycle
  )
  const readSyncPassword = (value: unknown): Buffer | undefined => {
    if (value === undefined) return undefined
    const input = value as { password?: unknown }
    if (
      !(input?.password instanceof Uint8Array) ||
      input.password.length < 1 ||
      input.password.length > 1024
    )
      throw new Error("A sync password of 1–1024 UTF-8 bytes is required")
    const password = Buffer.from(input.password)
    input.password.fill(0)
    try {
      if (!supportsEncryptedSync(process.platform))
        throw new Error("Encrypted Sync requires macOS, Windows or Linux")
      const remember = (value as { remember?: unknown }).remember
      if (remember !== undefined && typeof remember !== "boolean")
        throw new Error("Invalid remember-unlock choice")
      if (remember === true && !rememberedUnlocks.available())
        throw new Error(
          "System secure storage is unavailable; use session-only unlock"
        )
      return password
    } catch (error) {
      password.fill(0)
      throw error
    }
  }
  const encryptedInput = (
    url: string,
    encryption: EidosSyncEncryption,
    token: string,
    password: Buffer,
    accountSubject: string
  ): GraftEncryptedInput => ({
    connection: {
      url,
      uuid: encryption.uuid,
      authenticationDomain: customSyncOrigin(url) ?? services.accountOrigin,
      accountSubject,
      bearerToken: token,
      stateDirectory: path.join(
        app.getPath("userData"),
        "encrypted-sync",
        services.name
      ),
    },
    password: Buffer.from(password),
  })
  const customSelection = (value: unknown): string | undefined => {
    if (value === undefined) return undefined
    if (
      !value ||
      typeof value !== "object" ||
      !("provider" in value) ||
      value.provider !== "custom" ||
      !("serverId" in value) ||
      typeof value.serverId !== "string" ||
      !value.serverId
    )
      throw new Error("Invalid custom sync server selection")
    return value.serverId
  }
  ipcMain.handle(IPC_CHANNELS.syncCustomServers, () => customServers.list())
  ipcMain.handle(
    IPC_CHANNELS.syncCustomServerSave,
    async (_event, value: unknown) => {
      await spark.require("custom-graft-sync")
      if (
        !value ||
        typeof value !== "object" ||
        !("name" in value) ||
        typeof value.name !== "string" ||
        !("origin" in value) ||
        typeof value.origin !== "string"
      )
        throw new Error("Invalid custom sync server settings")
      const id =
        "id" in value && typeof value.id === "string" ? value.id : undefined
      const previous = id
        ? (await customServers.list()).find((profile) => profile.id === id)
        : undefined
      if (previous && [...manualSyncOperations.values()].some(Boolean))
        throw new Error(
          "Wait for the current custom synchronization to finish before updating a server"
        )
      const finish = previous
        ? syncControl.beginCustomServerChange(previous.origin)
        : () => undefined
      try {
        const saved = await customServers.save({
          name: value.name,
          origin: value.origin,
          ...(id ? { id } : {}),
          ...("token" in value && typeof value.token === "string"
            ? { token: value.token }
            : {}),
        })
        if (
          previous &&
          "token" in value &&
          typeof value.token === "string" &&
          value.token
        )
          for (const session of await controller.customSyncSessions(
            previous.origin
          )) {
            automaticSync.activity()
            await syncQueue.clear(session.canonical.id)
            await session.clearHostedSyncCredentials()
            automaticSync.recover(session.canonical.id, [
              "authentication-required",
              "remote-not-found",
              "encryption-locked",
            ])
          }
        return saved
      } finally {
        finish()
      }
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.syncCustomServerRemove,
    async (_event, value: unknown) => {
      const id = requiredString(value, "Custom server")
      const profile = (await customServers.list()).find(
        (item) => item.id === id
      )
      if (
        profile &&
        ((await controller.customSyncSessions(profile.origin)).length ||
          [...manualSyncOperations.values()].some(Boolean))
      )
        throw new Error(
          "Disconnect this server's open Spaces and finish downloads before removing it"
        )
      return customServers.remove(id)
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncCustomRepositories, (_event, id: unknown) =>
    customServers.repositories(requiredString(id, "Custom server"))
  )
  const peerNames = new Map<string, string>()
  const peerPreferences = new PeerPreferencesStore(app.getPath("userData"))
  // Native dialogs and background services resolve copy synchronously, so cache
  // the Settings language and refresh it when the preference changes. English
  // source strings are the translation keys.
  let mainLocale = resolveEidosLiteLocale("system", getEidosLiteSystemLocale())
  const mainText = (message: string, values?: EidosLiteMessageValues) =>
    translateEidosLite(mainLocale, message, values)
  void controller.locale().then((locale) => {
    mainLocale = locale
  })
  controller.onPreferencesChanged((preferences) => {
    mainLocale = resolveEidosLiteLocale(
      preferences.language,
      getEidosLiteSystemLocale()
    )
  })
  const pairingPrompt = new PairingPrompt(
    (allow, id) => devices.approve(allow, id),
    () => controller.showSettingsWindow("/settings/devices"),
    mainText
  )
  const devices = new PeerService(
    null,
    app.getPath("userData"),
    (request) => pairingPrompt.update(request),
    mainText
  )
  let peerActions: Promise<unknown> = Promise.resolve()
  const startDevices = async (pair: boolean) => {
    const wasRunning = devices.status().running
    try {
      const saved = await peerPreferences.read()
      const status = await devices.start(pair)
      await peerPreferences.write({ ...saved, enabled: true })
      return status
    } catch (error) {
      if (!wasRunning) await devices.close()
      throw error
    }
  }
  ipcMain.handle(
    IPC_CHANNELS.peerSync,
    (event, action: unknown, deviceId: unknown) => {
      const task = peerActions
        .catch(() => {})
        .then(async () => {
          if (typeof action !== "string")
            throw new Error("Invalid device sync action")
          if (action.startsWith("devices-")) {
            let status
            switch (action) {
              case "devices-status":
                status = await devices.knownStatus()
                break
              case "devices-open-space":
                if (typeof deviceId !== "string")
                  throw new Error("Invalid Space")
                await controller.openDeviceSyncSpace(deviceId)
                status = await devices.knownStatus()
                break
              case "devices-start":
                status = await startDevices(false)
                break
              case "devices-invite":
                status = await startDevices(true)
                break
              case "devices-cancel-invite":
                status = devices.cancelInvite()
                break
              case "devices-stop":
                await peerPreferences.write({ enabled: false, spaces: [] })
                for (const [id, peer] of peers) {
                  await peer.close()
                  await controller.releaseDeviceSync(id)
                }
                peers.clear()
                peerNames.clear()
                await devices.close()
                status = await devices.knownStatus()
                break
              case "devices-approve":
                status = await devices.approve(true)
                break
              case "devices-reject":
                status = await devices.approve(false)
                break
              case "devices-revoke":
                if (typeof deviceId !== "string")
                  throw new Error("Invalid device")
                await devices.knownStatus()
                status = await devices.revoke(deviceId)
                break
              default:
                throw new Error("Invalid device action")
            }
            return {
              ...status,
              spaces: [...peerNames].map(([id, name]) => ({ id, name })),
            }
          }
          const session = controller.requireSession(event.sender)
          const id = session.canonical.id
          let peer = peers.get(id)
          if (action === "space-invite" || action === "start") {
            const direct = action === "space-invite"
            if (direct && !devices.status().running) await startDevices(false)
            if (!devices.status().running)
              throw new Error(
                mainText("Turn on the LAN service in Settings → Devices first.")
              )
            if (!peer) {
              peer = new PeerService(
                session,
                app.getPath("userData"),
                undefined,
                mainText
              )
              peer.invitationOnly = direct
              peers.set(id, peer)
            }
            if (!direct) peer.invitationOnly = false
            controller.retainDeviceSync(session)
            try {
              const status = await peer.start(false)
              const saved = await peerPreferences.read()
              await peerPreferences.write({
                ...saved,
                spaces: [
                  ...saved.spaces.filter((space) => space.id !== id),
                  {
                    id,
                    root: session.canonical.root,
                    ...(peer.invitationOnly ? { invitationOnly: true } : {}),
                  },
                ],
              })
              peerNames.set(id, session.canonical.name)
              return {
                ...(direct ? await peer.invite(true) : status),
                serviceRunning: true,
              }
            } catch (error) {
              await peer.close()
              peers.delete(id)
              peerNames.delete(id)
              await controller.releaseDeviceSync(id)
              throw error
            }
          }
          if (action === "stop") {
            const saved = await peerPreferences.read()
            await peerPreferences.write({
              ...saved,
              spaces: saved.spaces.filter((space) => space.id !== id),
            })
            await peer?.close()
            peers.delete(id)
            peerNames.delete(id)
            await controller.releaseDeviceSync(id)
          } else if (action !== "status")
            throw new Error(
              mainText(
                "Pairing and device management are in Settings → Devices."
              )
            )
          const globalStatus = await devices.knownStatus()
          return {
            ...(action === "stop"
              ? { running: false, devices: globalStatus.devices }
              : (peer?.status() ?? {
                  running: false,
                  devices: globalStatus.devices,
                })),
            serviceRunning: globalStatus.running,
          }
        })
      peerActions = task
      return task
    }
  )
  const browser = new SidebarBrowser(mainText, (owner, event, input) =>
    controller.handleWorkspaceShortcutInput(owner, event, input)
  )
  const htmlPreviewViews = new HtmlPreviewViewManager((owner, event, input) =>
    controller.handleWorkspaceShortcutInput(owner, event, input)
  )
  const syncExecutor = new SyncExecutor(
    syncControl,
    options.syncFailuresForTesting,
    (session, remote, token, automatic) =>
      rememberedUnlocks.autoUnlock(session, remote, token, automatic)
  )
  const publishEngine = new EidosPublishEngine(services, syncControl)
  const broadcastAccountStatus = (status: SyncAccountStatus) => {
    if (status.state === "signed-in") {
      for (const spaceId of syncOwnerSpaces.values())
        automaticSync.recover(spaceId, [
          "authentication-required",
          "device-revoked",
          "entitlement-inactive",
        ])
    }
    if (status.state === "signed-in")
      void spark
        .status(true)
        .then((result) => observeSparkStatus(result))
        .catch(() => undefined)
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) {
        window.webContents.send(IPC_CHANNELS.accountChanged, status)
      }
    }
  }
  const syncQueue = new BackgroundSyncQueue({
    store: new SyncQueueStore(path.join(app.getPath("userData"))),
  })
  let customSparkActive = false
  let sparkObservationTail: Promise<unknown> = Promise.resolve()
  observeSparkStatus = (status) => {
    const task = sparkObservationTail.then(async () => {
      const active = hasSparkFeature(status, "custom-graft-sync")
      const revoked = customSparkActive && !active
      customSparkActive = active
      if (active) rememberedUnlocks.reconnectCustom()
      if (revoked) {
        syncControl.invalidateCustomOperations()
        for (const [operation, custom] of manualSyncOperations)
          if (custom) operation.abort()
        rememberedUnlocks.blockCustomAutomatic()
        const sessions = await controller.customSyncSessions()
        await controller.lockEncryptedSyncSessions(true, false, true)
        for (const session of sessions) {
          automaticSync.detach(session.canonical.id)
          await syncQueue.clear(session.canonical.id)
        }
      }
      return status
    })
    sparkObservationTail = task.catch(() => undefined)
    return task
  }
  const attachedSenders = new Set<number>()
  const syncOwnerSpaces = new Map<number, string>()
  const spaceChangeUnsubscribers = new Map<number, () => void>()
  const releaseSyncOwner = (ownerId: number) => {
    const spaceId = syncOwnerSpaces.get(ownerId)
    if (spaceId) {
      automaticSync.detach(spaceId)
      void syncQueue.detach(spaceId)
    }
    syncOwnerSpaces.delete(ownerId)
    syncDraftStates.delete(ownerId)
    attachedSenders.delete(ownerId)
    spaceChangeUnsubscribers.get(ownerId)?.()
    spaceChangeUnsubscribers.delete(ownerId)
  }
  const syncQueueProjection = (spaceId: string) => {
    const manual = syncQueue.status(spaceId)
    const automatic = automaticSync.status(spaceId)
    return manual.state === "idle" && automatic?.state !== "idle" && automatic
      ? automatic
      : manual
  }
  const csvSourcesBySender = new Map<number, Map<string, RegisteredCsvSource>>()
  const csvSourceCleanupSenders = new Set<number>()
  const assetLeases = new Map<string, RegisteredAssetLease>()
  const urlImageLeases = new Map<string, RegisteredUrlImageLease>()
  const assetLeaseCleanupSenders = new Set<number>()
  const agentService = registerAgentIpc(
    controller,
    home,
    plugins.agent,
    publishEngine,
    mainText,
    asrService
  )
  const terminalCleanupSenders = new Set<number>()
  let terminalSessionsPromise: Promise<TerminalSessionManager> | null = null
  const terminalSessions = () => {
    terminalSessionsPromise ??= Promise.all([
      import("./terminal/terminal-session-manager"),
      import("node-pty"),
    ]).then(
      ([{ TerminalSessionManager }, nodePty]) =>
        new TerminalSessionManager(nodePty.spawn)
    )
    return terminalSessionsPromise
  }
  const unsubscribeBuiltInPlugins = controller.onPreferencesChanged(
    (preferences) => {
      agentService.setEnabled(preferences.builtInPlugins.agent)
      if (preferences.builtInPlugins.terminal || !terminalSessionsPromise) {
        return
      }
      void terminalSessionsPromise
        .then((manager) => manager.close())
        .catch((error) =>
          console.warn("Could not close terminal plugin", error)
        )
    }
  )
  const releaseAssetLeases = (ownerId: number, sessionId?: string) => {
    for (const [leaseId, record] of assetLeases) {
      if (
        record.ownerId === ownerId &&
        (sessionId === undefined || record.sessionId === sessionId)
      ) {
        assetLeases.delete(leaseId)
      }
    }
    for (const [leaseId, record] of urlImageLeases) {
      if (
        record.ownerId === ownerId &&
        (sessionId === undefined || record.sessionId === sessionId)
      ) {
        urlImageLeases.delete(leaseId)
      }
    }
  }
  const attachAssetLeaseCleanup = (sender: Electron.WebContents) => {
    if (assetLeaseCleanupSenders.has(sender.id)) return
    assetLeaseCleanupSenders.add(sender.id)
    sender.once("destroyed", () => {
      releaseAssetLeases(sender.id)
      assetLeaseCleanupSenders.delete(sender.id)
    })
  }
  const requireAssetLease = (
    sender: Electron.WebContents,
    sessionId: string,
    leaseId: string
  ): RegisteredAssetLease => {
    const record = assetLeases.get(leaseId)
    if (
      !record ||
      record.ownerId !== sender.id ||
      record.sessionId !== sessionId ||
      record.expiresAtMs <= Date.now()
    ) {
      if (record?.expiresAtMs && record.expiresAtMs <= Date.now()) {
        assetLeases.delete(leaseId)
      }
      throw new Error("Attachment lease is invalid or expired")
    }
    return record
  }
  const assertAssetLeaseFileUnchanged = async (
    record: RegisteredAssetLease
  ) => {
    if (record.kind !== "local") {
      throw new Error("Network attachment has no local file identity")
    }
    const [stats, realPath] = await Promise.all([
      fs.lstat(record.absolutePath),
      fs.realpath(record.absolutePath),
    ])
    if (
      realPath !== path.resolve(record.absolutePath) ||
      stats.isSymbolicLink() ||
      !stats.isFile() ||
      stats.dev !== record.identity.device ||
      stats.ino !== record.identity.inode ||
      stats.size !== record.identity.size ||
      stats.mtimeMs !== record.identity.modifiedAtMs
    ) {
      throw new Error("Attachment changed after the preview lease was issued")
    }
  }
  const sourcesForSender = (sender: Electron.WebContents) => {
    let sources = csvSourcesBySender.get(sender.id)
    if (!sources) {
      sources = new Map()
      csvSourcesBySender.set(sender.id, sources)
    }
    const now = Date.now()
    for (const [token, source] of sources) {
      if (source.expiresAtMs <= now) sources.delete(token)
    }
    if (!csvSourceCleanupSenders.has(sender.id)) {
      csvSourceCleanupSenders.add(sender.id)
      sender.once("destroyed", () => {
        csvSourcesBySender.delete(sender.id)
        csvSourceCleanupSenders.delete(sender.id)
      })
    }
    return sources
  }
  const requireCsvSource = (
    sender: Electron.WebContents,
    token: unknown
  ): RegisteredCsvSource => {
    if (typeof token !== "string" || !token) {
      throw new Error("Invalid CSV selection")
    }
    const source = sourcesForSender(sender).get(token)
    if (!source) {
      throw new Error(
        "The selected CSV is no longer available; choose it again"
      )
    }
    source.expiresAtMs = Date.now() + CSV_SOURCE_TTL_MS
    return source
  }
  const attachSyncQueue = async (event: Electron.IpcMainInvokeEvent) => {
    const session = controller.requireSession(event.sender)
    if (
      syncOwnerSpaces.has(event.sender.id) &&
      syncOwnerSpaces.get(event.sender.id) !== session.canonical.id
    )
      releaseSyncOwner(event.sender.id)
    syncOwnerSpaces.set(event.sender.id, session.canonical.id)
    assertCloudConnectionAvailable(session)
    const emitStatus = (status: EidosSyncQueueStatus) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send(IPC_CHANNELS.syncQueueChanged, status)
      }
    }
    const bindingRevision = await session.syncBindingRevision()
    const status = await syncQueue.attach({
      spaceId: session.canonical.id,
      bindingRevision,
      execute: async (action) => {
        if ((await session.syncBindingRevision()) !== bindingRevision)
          throw new Error(
            "The Sync connection changed; its queued task was discarded"
          )
        return syncExecutor.run(
          session,
          (progress) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send(IPC_CHANNELS.syncProgress, progress)
            }
          },
          action
        )
      },
      emit: (status) =>
        emitStatus(
          status.state === "idle"
            ? syncQueueProjection(session.canonical.id)
            : status
        ),
    })
    const remoteUrl = await session.storedHostedSyncRemoteUrl()
    if (remoteUrl)
      automaticSync.attach({
        spaceId: session.canonical.id,
        revision: JSON.stringify([remoteUrl, bindingRevision]),
        current: () =>
          !event.sender.isDestroyed() &&
          controller.sessionFor(event.sender) === session,
        available: () => {
          const drafts = syncDraftStates.get(event.sender.id)
          return (
            drafts?.spaceId === session.canonical.id &&
            !drafts.pending &&
            !disconnectingSpaces.has(session.canonical.id) &&
            syncQueue.status(session.canonical.id).state === "idle"
          )
        },
        execute: async (signal) => {
          if (
            (await session.storedHostedSyncRemoteUrl()) !== remoteUrl ||
            (await session.syncBindingRevision()) !== bindingRevision
          ) {
            automaticSync.detach(session.canonical.id)
            throw new DOMException("Sync connection changed", "AbortError")
          }
          signal.throwIfAborted()
          let releaseMaterialization: (() => void) | undefined
          try {
            return await syncExecutor.run(
              session,
              (progress) => {
                if (!event.sender.isDestroyed())
                  event.sender.send(IPC_CHANNELS.syncProgress, progress)
              },
              "sync",
              {
                signal,
                prepareMaterialization: async () => {
                  if (controller.sessionFor(event.sender) !== session)
                    throw new DOMException("Space changed", "AbortError")
                  releaseMaterialization =
                    await automaticMaterialization.prepare(
                      event.sender,
                      session.canonical.id,
                      signal
                    )
                },
              }
            )
          } finally {
            releaseMaterialization?.()
          }
        },
        emit: (automatic) =>
          emitStatus(
            syncQueue.status(session.canonical.id).state === "idle"
              ? automatic
              : syncQueue.status(session.canonical.id)
          ),
      })
    else automaticSync.detach(session.canonical.id)
    if (!attachedSenders.has(event.sender.id)) {
      attachedSenders.add(event.sender.id)
      spaceChangeUnsubscribers.set(
        event.sender.id,
        session.onChanged((snapshot) => {
          if (snapshot.graft.clean !== true)
            automaticSync.changed(session.canonical.id)
          void session
            .storedHostedSyncRemoteUrl()
            .then((remote) => {
              if (controller.sessionFor(event.sender) !== session) return
              if (!remote) automaticSync.detach(session.canonical.id)
              else if (!automaticSync.status(session.canonical.id))
                void attachSyncQueue(event).catch((error) =>
                  eidosLiteLogger()?.warn(
                    "sync.automatic.attach-failed",
                    {},
                    error
                  )
                )
            })
            .catch(() => undefined)
          if (snapshot.graft.clean !== true) return
          void syncQueue
            .clearResolvedFailure(session.canonical.id, "local-changes")
            .catch((error) => {
              console.warn(
                "Could not clear the resolved local-changes Sync blocker",
                error
              )
            })
        })
      )
      event.sender.once("destroyed", () => {
        releaseSyncOwner(event.sender.id)
      })
    }
    return { session, status }
  }
  ipcMain.on(
    IPC_CHANNELS.textDraftCloseReply,
    (event, token: unknown, allowed: unknown) => {
      controller.textDraftClose.reply(event.sender.id, token, allowed)
    }
  )
  ipcMain.handle(IPC_CHANNELS.textDraftCloseChoice, (event, paths: unknown) => {
    if (
      !Array.isArray(paths) ||
      paths.length > 10_000 ||
      !paths.every((item) => typeof item === "string" && item.length < 4096)
    ) {
      throw new Error("Invalid draft paths")
    }
    return controller.chooseTextDraftClose(event.sender, paths)
  })
  ipcMain.handle(
    IPC_CHANNELS.textDraftSaveCopy,
    (event, relativePath: unknown, content: unknown) => {
      if (
        typeof relativePath !== "string" ||
        typeof content !== "string" ||
        Buffer.byteLength(content, "utf8") > 2 * 1024 * 1024
      ) {
        throw new Error("Invalid text draft")
      }
      return controller.saveTextDraftCopy(event.sender, relativePath, content)
    }
  )
  ipcMain.handle(IPC_CHANNELS.appInfo, () => {
    // Dev-only preview: EIDOS_LITE_FORCE_PLATFORM=win32|linux|darwin makes the
    // renderer adopt another platform's titlebar layout without repackaging.
    const forced = app.isPackaged
      ? undefined
      : process.env.EIDOS_LITE_FORCE_PLATFORM
    const platform =
      forced === "darwin" || forced === "win32" || forced === "linux"
        ? forced
        : process.platform
    return {
      name: app.getName(),
      version: app.getVersion(),
      platform,
      architecture: process.arch,
      systemLocale: getEidosLiteSystemLocale(),
      services,
    }
  })
  ipcMain.handle(IPC_CHANNELS.preferencesGet, () => controller.getPreferences())
  ipcMain.handle(
    IPC_CHANNELS.preferencesUpdate,
    async (_event, value: unknown) => {
      const preferences = await controller.updatePreferences(
        eidosLitePreferencesPatch(value)
      )
      return preferences
    }
  )
  ipcMain.handle(IPC_CHANNELS.terminalShells, () => detectTerminalShells())
  ipcMain.handle(IPC_CHANNELS.updateStatus, () => updater.getStatus())
  ipcMain.handle(IPC_CHANNELS.updateCheck, () => updater.check())
  ipcMain.handle(IPC_CHANNELS.updateDownload, () => updater.download())
  ipcMain.handle(IPC_CHANNELS.updateInstall, () => updater.restartToInstall())
  ipcMain.handle(IPC_CHANNELS.clipboardReadText, () => clipboard.readText())
  ipcMain.handle(IPC_CHANNELS.clipboardWriteText, (_event, value: unknown) => {
    clipboard.writeText(requiredString(value, "clipboard text"))
  })
  ipcMain.handle(IPC_CHANNELS.clipboardWriteImage, (_event, value: unknown) => {
    if (!(value instanceof Uint8Array)) {
      throw new Error("clipboard image must be a byte array")
    }
    const image = nativeImage.createFromBuffer(Buffer.from(value))
    if (image.isEmpty()) throw new Error("clipboard image is not decodable")
    clipboard.writeImage(image)
  })
  ipcMain.handle(
    IPC_CHANNELS.terminalStart,
    async (event, cols: unknown, rows: unknown) => {
      if (typeof cols !== "number" || typeof rows !== "number") {
        throw new Error("Invalid terminal dimensions")
      }
      const session = controller.requireSession(event.sender)
      const preferences = await controller.getPreferences()
      if (!preferences.builtInPlugins.terminal) {
        throw new Error("Terminal plugin is disabled")
      }
      const shellExecutable = preferences.terminalShell
        ? configuredTerminalShell(
            preferences.terminalShell,
            await detectTerminalShells()
          )
        : undefined
      const manager = await terminalSessions()
      const terminal = manager.start({
        ownerId: event.sender.id,
        cwd: session.canonical.root,
        cols,
        rows,
        shellExecutable,
        onData: (terminalId, data) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC_CHANNELS.terminalData, terminalId, data)
          }
        },
        onExit: (exit) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC_CHANNELS.terminalExit, exit)
          }
        },
      })
      if (!terminalCleanupSenders.has(event.sender.id)) {
        terminalCleanupSenders.add(event.sender.id)
        event.sender.once("destroyed", () => {
          terminalCleanupSenders.delete(event.sender.id)
          manager.closeOwner(event.sender.id)
        })
      }
      return terminal
    }
  )
  ipcMain.on(
    IPC_CHANNELS.terminalWrite,
    (event, sessionId: unknown, data: unknown) => {
      void terminalSessionsPromise?.then((manager) => {
        try {
          manager.write(event.sender.id, sessionId, data)
        } catch (error) {
          console.warn("Could not write terminal input", error)
        }
      })
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.terminalWritePath,
    async (event, sessionId: unknown, relativePath: unknown) => {
      const resolvedPath = controller
        .requireSession(event.sender)
        .resolveUserPath(requiredString(relativePath, "terminal path"))
      const manager = await terminalSessions()
      manager.writePath(event.sender.id, sessionId, resolvedPath)
    }
  )
  ipcMain.on(
    IPC_CHANNELS.terminalResize,
    (event, sessionId: unknown, cols: unknown, rows: unknown) => {
      if (typeof cols !== "number" || typeof rows !== "number") return
      void terminalSessionsPromise?.then((manager) => {
        try {
          manager.resize(event.sender.id, sessionId, cols, rows)
        } catch (error) {
          console.warn("Could not resize terminal", error)
        }
      })
    }
  )
  ipcMain.handle(IPC_CHANNELS.terminalClose, async (event, sessionId) => {
    if (!terminalSessionsPromise) return
    const manager = await terminalSessionsPromise
    manager.closeSession(event.sender.id, sessionId)
  })
  ipcMain.handle(
    IPC_CHANNELS.openExternalUrl,
    async (_event, value: unknown) => {
      // Opening a validated external URL is app-scoped, not Space-scoped, so the
      // Settings window (which has no Space session) can open account/pricing pages.
      await shell.openExternal(requiredEidosLiteExternalUrl(value))
    }
  )
  ipcMain.handle(IPC_CHANNELS.preferencesChooseSpaceLocation, (event) =>
    controller.chooseDefaultSpaceLocation(event.sender)
  )
  ipcMain.handle(IPC_CHANNELS.settingsOpen, (event, page?: unknown) => {
    controller.showSettingsWindow(
      page === "models" || page === "experimental"
        ? `/settings/${page}`
        : undefined,
      event.sender
    )
  })
  ipcMain.handle(IPC_CHANNELS.whatsNewOpen, () => controller.showWhatsNew())
  ipcMain.handle(IPC_CHANNELS.whatsNewRelease, () =>
    shell.openExternal(
      `https://github.com/mayneyao/eidos/releases/tag/lite-v${app.getVersion()}`
    )
  )
  ipcMain.handle(
    IPC_CHANNELS.settingsOpenDestination,
    (event, value: unknown) => {
      if (
        value !== "documentation" &&
        value !== "website" &&
        value !== "github" &&
        value !== "logs" &&
        value !== "devices" &&
        value !== "files" &&
        value !== "account-sync"
      ) {
        throw new Error("Invalid Settings destination")
      }
      return controller.openSettingsDestination(
        value as EidosLiteSettingsDestination,
        event.sender
      )
    }
  )
  ipcMain.handle(IPC_CHANNELS.diagnostics, (event) =>
    controller.diagnostics(event.sender)
  )
  ipcMain.handle(IPC_CHANNELS.copyDiagnostics, (event) =>
    controller.copyDiagnostics(event.sender)
  )
  ipcMain.handle(IPC_CHANNELS.openSpace, (event) =>
    controller.chooseAndBindSpace(event.sender)
  )
  controller.onSpaceReleased = (ownerId) => {
    agentService.release(ownerId)
    releaseSyncOwner(ownerId)
    void terminalSessionsPromise?.then((manager) => manager.closeOwner(ownerId))
  }
  ipcMain.handle(IPC_CHANNELS.newSpace, (event) =>
    controller.newAndBindSpace(event.sender)
  )
  ipcMain.handle(IPC_CHANNELS.recentSpaces, () => controller.listRecentSpaces())
  ipcMain.handle(IPC_CHANNELS.openRecentSpace, (event, id: unknown) =>
    controller.openRecentSpace(event.sender, requiredString(id, "recent Space"))
  )
  ipcMain.handle(IPC_CHANNELS.removeRecentSpace, (_event, id: unknown) =>
    controller.removeRecentSpace(requiredString(id, "recent Space"))
  )
  ipcMain.handle(IPC_CHANNELS.getSpace, (event, initial: unknown) =>
    controller.spaceSnapshot(event.sender, initial === true)
  )
  ipcMain.handle(
    IPC_CHANNELS.refreshSpace,
    (event) => controller.sessionFor(event.sender)?.refresh() ?? null
  )
  ipcMain.handle(
    IPC_CHANNELS.refreshExplorer,
    (event) => controller.sessionFor(event.sender)?.refreshExplorer() ?? null
  )
  ipcMain.handle(
    IPC_CHANNELS.loadSpaceDirectory,
    (event, relativePath: unknown) =>
      controller
        .requireSession(event.sender)
        .loadDirectory(requiredString(relativePath, "Space directory"))
  )
  ipcMain.handle(
    IPC_CHANNELS.searchPaths,
    (event, query: unknown, limit: unknown, includeDirectories: unknown) => {
      if (typeof query !== "string") throw new Error("Invalid search query")
      if (
        includeDirectories !== undefined &&
        typeof includeDirectories !== "boolean"
      )
        throw new Error("Invalid path search options")
      const normalizedLimit =
        typeof limit === "number" && Number.isFinite(limit) ? limit : undefined
      return controller
        .requireSession(event.sender)
        .searchPaths(query, normalizedLimit, includeDirectories === true)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.filterFiles,
    (
      event,
      filter: unknown,
      directory: unknown,
      respectGitignore: unknown,
      calendarExecution: unknown,
      scope: unknown
    ) => {
      const normalized = normalizeExplorerFileFilter(filter)
      if (directory !== null && typeof directory !== "string")
        throw new Error("Invalid file filter")
      if (
        respectGitignore !== undefined &&
        typeof respectGitignore !== "boolean"
      )
        throw new Error("Invalid ignore filter")
      return controller
        .requireSession(event.sender)
        .filterFiles(
          normalized,
          directory,
          respectGitignore === true,
          normalizeExplorerCalendarExecution(calendarExecution),
          scope === "loaded" ? scope : undefined
        )
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.explorerFilterFields,
    (
      event,
      consumer?: {
        calendarQueryVersion?: unknown
        calendarWindowVersion?: unknown
      }
    ) => {
      const session = controller.requireSession(event.sender)
      if (consumer === undefined) return session.getExplorerFilterFields()
      if (
        !consumer ||
        typeof consumer !== "object" ||
        Array.isArray(consumer) ||
        Object.keys(consumer).some(
          (key) =>
            !["calendarQueryVersion", "calendarWindowVersion"].includes(key)
        ) ||
        (consumer.calendarWindowVersion !== undefined &&
          (consumer.calendarWindowVersion !== 1 ||
            consumer.calendarQueryVersion !== 2)) ||
        consumer.calendarQueryVersion !== 2
      )
        throw new Error("Invalid Explorer calendar consumer")
      return session.getExplorerFilterFields({
        calendarQueryVersion: 2,
        ...(consumer.calendarWindowVersion === 1
          ? { calendarWindowVersion: 1 as const }
          : {}),
      })
    }
  )
  ipcMain.handle(IPC_CHANNELS.listExplorerFiles, (event, query: unknown) =>
    controller
      .requireSession(event.sender)
      .listExplorerFiles(normalizeExplorerFilesQuery(query))
  )
  ipcMain.handle(IPC_CHANNELS.explorerFileThumbnail, (event, value: unknown) =>
    controller
      .requireSession(event.sender)
      .getExplorerFileThumbnail(
        normalizeExplorerThumbnailRequest(value),
        systemFileThumbnail
      )
  )
  ipcMain.handle(IPC_CHANNELS.explorerFileSummary, (event, value: unknown) =>
    controller
      .requireSession(event.sender)
      .getExplorerEidosSummary(normalizeExplorerSummaryRequest(value))
  )
  ipcMain.handle(
    IPC_CHANNELS.searchText,
    (event, requestId: unknown, query: unknown, options: unknown) => {
      if (
        typeof requestId !== "string" ||
        requestId.length > 100 ||
        typeof query !== "string" ||
        !query ||
        query.length > 512
      )
        throw new Error("Invalid text search")
      return controller.requireSession(event.sender).searchText(
        requestId,
        query,
        (progress) => {
          if (!event.sender.isDestroyed())
            event.sender.send(IPC_CHANNELS.searchTextProgress, progress)
        },
        normalizeTextSearchOptions(options)
      )
    }
  )
  ipcMain.handle(IPC_CHANNELS.cancelTextSearch, (event, requestId: unknown) => {
    if (typeof requestId !== "string") throw new Error("Invalid text search ID")
    controller.sessionFor(event.sender)?.cancelTextSearch(requestId)
  })
  ipcMain.handle(IPC_CHANNELS.takeLaunchFile, (event) =>
    controller.takeLaunchEidosFile(event.sender)
  )
  ipcMain.handle(
    IPC_CHANNELS.searchMarkdownNotes,
    (event, query: unknown, limit: unknown) => {
      if (typeof query !== "string" || query.length > 512)
        throw new Error("Invalid Markdown search query")
      return controller
        .requireSession(event.sender)
        .searchMarkdownNotes(
          query,
          typeof limit === "number" && Number.isFinite(limit)
            ? limit
            : undefined
        )
    }
  )
  ipcMain.handle(IPC_CHANNELS.openFile, (event, relativePath: unknown) => {
    if (typeof relativePath !== "string") throw new Error("Invalid file path")
    return controller.requireSession(event.sender).openEidosFile(relativePath)
  })
  ipcMain.handle(
    IPC_CHANNELS.previewTextFile,
    (event, relativePath: unknown) => {
      if (typeof relativePath !== "string") throw new Error("Invalid file path")
      return controller
        .requireSession(event.sender)
        .previewTextFile(relativePath)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.browserCommand,
    (event, command: BrowserCommand) => {
      if (event.senderFrame !== event.sender.mainFrame)
        throw Error("Invalid browser owner")
      const current = controller.sessionFor(event.sender)
      if (!current) {
        browser.close(event.sender)
        if (command.action === "hide" || command.action === "retain") return
      }
      if (!current || current.canonical.id !== command.space)
        throw Error("Invalid browser session")
      return browser.command(event.sender, command)
    }
  )
  ipcMain.handle(IPC_CHANNELS.browserListExternalProfiles, (event) => {
    if (event.senderFrame !== event.sender.mainFrame)
      throw Error("Invalid browser owner")
    if (!controller.sessionFor(event.sender))
      throw Error("Invalid browser session")
    return browser.listExternalProfiles()
  })
  ipcMain.handle(
    IPC_CHANNELS.browserRequestProfileAccess,
    (event, source: BrowserExternalSourceKind) => {
      if (event.senderFrame !== event.sender.mainFrame)
        throw Error("Invalid browser owner")
      if (!controller.sessionFor(event.sender))
        throw Error("Invalid browser session")
      return browser.requestExternalProfileAccess(source)
    }
  )
  ipcMain.handle(IPC_CHANNELS.browserOpenBrowserPrivacySettings, (event) => {
    if (event.senderFrame !== event.sender.mainFrame)
      throw Error("Invalid browser owner")
    if (!controller.sessionFor(event.sender))
      throw Error("Invalid browser session")
    return browser.openBrowserPrivacySettings()
  })
  ipcMain.handle(
    IPC_CHANNELS.browserImportCookies,
    (event, request: BrowserImportCookiesRequest) => {
      if (event.senderFrame !== event.sender.mainFrame)
        throw Error("Invalid browser owner")
      const current = controller.sessionFor(event.sender)
      if (!current || !request || current.canonical.id !== request.space)
        throw Error("Invalid browser session")
      return browser.importCookies(event.sender, request)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.browserImportCookieText,
    (event, request: BrowserImportCookieTextRequest) => {
      if (event.senderFrame !== event.sender.mainFrame)
        throw Error("Invalid browser owner")
      const current = controller.sessionFor(event.sender)
      if (!current || !request || current.canonical.id !== request.space)
        throw Error("Invalid browser session")
      return browser.importCookieText(event.sender, request)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.browserClearSiteData,
    (event, request: BrowserClearSiteDataRequest) => {
      if (event.senderFrame !== event.sender.mainFrame)
        throw Error("Invalid browser owner")
      const current = controller.sessionFor(event.sender)
      if (!current || !request || current.canonical.id !== request.space)
        throw Error("Invalid browser session")
      return browser.clearSiteData(event.sender, request)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.translationModels,
    async (event, value: unknown): Promise<TranslationStatus> => {
      const request = normalizeTranslationModelsRequest(value)
      if (
        !request ||
        event.senderFrame !== event.sender.mainFrame ||
        !controller.isSettingsSender(event.sender)
      )
        return { ok: false, error: "invalid" }
      if (!(await controller.getPreferences()).experimentalTranslation)
        return { ok: false, error: "disabled" }
      return prepareTranslationModels(request, (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send(IPC_CHANNELS.translationProgress, progress)
        }
      })
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.browserTranslation,
    async (event, value: unknown): Promise<TranslationStatus> => {
      const request = normalizeBrowserTranslationRequest(value)
      if (
        !request ||
        event.senderFrame !== event.sender.mainFrame ||
        controller.sessionFor(event.sender)?.canonical.id !== request.space
      )
        return { ok: false, error: "invalid" }
      const preferences = await controller.getPreferences()
      if (request.action !== "stop" && !preferences.experimentalTranslation)
        return { ok: false, error: "disabled" }
      return browser.translatePage(
        event.sender,
        request,
        preferences.translationSource ?? "en",
        preferences.translationTarget ?? "zh"
      )
    }
  )
  ipcMain.handle(IPC_CHANNELS.htmlPreviewOpen, (event, value: unknown) => {
    const space = controller.requireSession(event.sender)
    return htmlPreviewViews.open(
      event.sender,
      space.canonical.root,
      htmlPreviewOpenRequest(value)
    )
  })
  ipcMain.handle(IPC_CHANNELS.htmlPreviewReload, (event, value: unknown) => {
    controller.requireSession(event.sender)
    return htmlPreviewViews.reload(event.sender, htmlPreviewIdentity(value))
  })
  ipcMain.handle(IPC_CHANNELS.htmlPreviewClose, (event, value: unknown) => {
    htmlPreviewViews.close(event.sender, htmlPreviewIdentity(value))
  })
  ipcMain.handle(IPC_CHANNELS.saveTextFile, (event, request: unknown) =>
    controller
      .requireSession(event.sender)
      .saveTextFile(textFileSaveRequest(request))
  )
  ipcMain.handle(IPC_CHANNELS.importMarkdownImage, (event, value: unknown) =>
    controller
      .requireSession(event.sender)
      .importMarkdownImage(markdownImageImportRequest(value))
  )
  ipcMain.handle(IPC_CHANNELS.importMarkdownFile, (event, value: unknown) =>
    controller
      .requireSession(event.sender)
      .importMarkdownFile(markdownImageImportRequest(value))
  )
  ipcMain.handle(
    IPC_CHANNELS.resolveMarkdownImage,
    (event, relativePath: unknown, markdownUrl: unknown) => {
      const documentPath = requiredString(
        relativePath,
        "Markdown document path"
      )
      const imageUrl = requiredString(markdownUrl, "Markdown image URL")
      if (
        documentPath.length === 0 ||
        documentPath.length > 8_192 ||
        imageUrl.length > 8_192
      ) {
        throw new Error("Invalid Markdown image resolution")
      }
      return controller
        .requireSession(event.sender)
        .resolveMarkdownImage(documentPath, imageUrl)
    }
  )
  for (const channel of [
    IPC_CHANNELS.resolveMarkdownLink,
    IPC_CHANNELS.openMarkdownLink,
  ]) {
    ipcMain.handle(channel, async (event, owner: unknown, href: unknown) => {
      const documentPath = requiredString(owner, "Markdown owner")
      const target = requiredString(href, "Markdown link")
      if (!documentPath || documentPath.length > 8192 || target.length > 8192)
        throw new Error("Invalid Markdown link")
      const session = controller.requireSession(event.sender)
      if (channel === IPC_CHANNELS.resolveMarkdownLink)
        return session.resolveMarkdownLink(documentPath, target)
      return session.openMarkdownLink(
        documentPath,
        target,
        async (relativePath) => {
          const error = await shell.openPath(
            session.resolveUserPath(relativePath)
          )
          if (error) throw new Error(error)
        }
      )
    })
  }
  ipcMain.handle(
    IPC_CHANNELS.inspectFileIssue,
    (event, relativePath: unknown) => {
      if (typeof relativePath !== "string") throw new Error("Invalid file path")
      return controller
        .requireSession(event.sender)
        .inspectEidosFileIssue(relativePath)
    }
  )
  ipcMain.handle(IPC_CHANNELS.closeFile, (event, sessionId: unknown) => {
    if (typeof sessionId !== "string")
      throw new Error("Invalid runtime session")
    releaseAssetLeases(event.sender.id, sessionId)
    if (controller.filePropertiesRuntimePinned(event.sender, sessionId)) return
    return controller.requireSession(event.sender).closeEidosFile(sessionId)
  })
  ipcMain.handle(
    IPC_CHANNELS.createEidosFile,
    (
      event,
      parentRelativePath: unknown,
      name: unknown,
      template: unknown,
      contentFieldName: unknown
    ) =>
      controller
        .requireSession(event.sender)
        .createEidosFile(
          optionalRelativePath(parentRelativePath),
          requiredString(name, "file name"),
          template === "files-index" ? "files-index" : "blank",
          contentFieldName == null
            ? undefined
            : requiredString(contentFieldName, "content field name")
        )
  )
  ipcMain.handle(
    IPC_CHANNELS.openFileMetadata,
    async (event, directory: unknown) => {
      const opened = await controller
        .requireSession(event.sender)
        .openFileMetadata(optionalRelativePath(directory))
      controller.pinFilePropertiesRuntime(event.sender, opened.sessionId)
      return opened
    }
  )
  ipcMain.handle(IPC_CHANNELS.refreshFileMetadata, (event) =>
    controller.requireSession(event.sender).refreshFileMetadata()
  )
  ipcMain.handle(IPC_CHANNELS.filePropertiesOpen, (event, value: unknown) => {
    if (typeof value !== "string") throw new Error("Invalid file path")
    controller.showFileProperties(event.sender, value)
  })
  ipcMain.handle(
    IPC_CHANNELS.getBasicFileProperties,
    async (event, value: unknown) => {
      if (typeof value !== "string") throw new Error("Invalid file path")
      const session = controller.requireSession(event.sender)
      const properties = await session.statFile(value)
      return properties
        ? {
            ...properties,
            locationPath: filePropertiesLocationPath(
              session.canonical.displayPath,
              properties.path
            ),
          }
        : null
    }
  )
  ipcMain.handle(IPC_CHANNELS.filePropertiesSelect, (event, value: unknown) => {
    if (value !== null && typeof value !== "string")
      throw new Error("Invalid file path")
    controller.selectFileProperties(event.sender, value)
  })
  ipcMain.handle(IPC_CHANNELS.filePropertiesTarget, (event) =>
    controller.filePropertiesTarget(event.sender)
  )
  ipcMain.handle(
    IPC_CHANNELS.filePropertiesResize,
    (event, height: unknown) => {
      if (
        typeof height !== "number" ||
        !Number.isFinite(height) ||
        height < 0 ||
        height > 100000
      )
        throw new Error("Invalid inspector height")
      controller.resizeFileProperties(event.sender, height)
    }
  )
  ipcMain.handle(IPC_CHANNELS.filePropertiesIcon, (event) =>
    controller.filePropertiesIcon(event.sender)
  )
  ipcMain.on(
    IPC_CHANNELS.filePropertiesCloseReply,
    (event, token: unknown, allowed: unknown) =>
      controller.replyFilePropertiesClose(event.sender, token, allowed)
  )
  ipcMain.handle(
    IPC_CHANNELS.createTextFile,
    (event, parentRelativePath: unknown, name: unknown) =>
      controller
        .requireSession(event.sender)
        .createTextFile(
          optionalRelativePath(parentRelativePath),
          requiredString(name, "file name")
        )
  )
  ipcMain.handle(
    IPC_CHANNELS.createFolder,
    (event, parentRelativePath: unknown, name: unknown) =>
      controller
        .requireSession(event.sender)
        .createFolder(
          optionalRelativePath(parentRelativePath),
          requiredString(name, "folder name")
        )
  )
  ipcMain.handle(
    IPC_CHANNELS.renamePath,
    async (event, relativePath: unknown, name: unknown) => {
      const session = controller.requireSession(event.sender)
      const source = requiredString(relativePath, "Space path")
      const result = await session.renamePath(
        source,
        requiredString(name, "new name")
      )
      if (result.relativePath) {
        try {
          publishEngine.remapBindings(session, source, result.relativePath)
        } catch (error) {
          console.warn(
            "Could not remap Publication bindings after rename",
            error
          )
        }
      }
      return result
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.movePath,
    async (event, relativePath: unknown, targetDirectory: unknown) => {
      const session = controller.requireSession(event.sender)
      const source = requiredString(relativePath, "Space path")
      const result = await session.movePath(
        source,
        optionalRelativePath(targetDirectory)
      )
      if (result.relativePath) {
        try {
          publishEngine.remapBindings(session, source, result.relativePath)
        } catch (error) {
          console.warn("Could not remap Publication bindings after move", error)
        }
      }
      return result
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.movePaths,
    async (
      event,
      relativePaths: unknown,
      targetDirectory: unknown,
      clipboard: unknown
    ) => {
      const session = controller.requireSession(event.sender)
      if (!Array.isArray(relativePaths) || relativePaths.length === 0)
        throw new Error("Expected Space paths")
      const result = await session.movePaths(
        relativePaths.map((value: unknown) =>
          requiredString(value, "Space path")
        ),
        optionalRelativePath(targetDirectory),
        pathClipboardSources(clipboard)
      )
      for (const move of result.moves) {
        try {
          publishEngine.remapBindings(session, move.source, move.relativePath)
        } catch (error) {
          console.warn("Could not remap Publication bindings after move", error)
        }
      }
      return result
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.copyPath,
    (
      event,
      relativePath: unknown,
      targetDirectory: unknown,
      clipboard: unknown
    ) =>
      controller
        .requireSession(event.sender)
        .copyPath(
          requiredString(relativePath, "Space path"),
          optionalRelativePath(targetDirectory),
          pathClipboardSources(clipboard)
        )
  )
  const clipboardCommandStates = new WeakMap<
    Electron.WebContents,
    EidosLiteClipboardCommandState
  >()
  const applyClipboardCommandState = (
    state: EidosLiteClipboardCommandState
  ) => {
    for (const command of ["cut", "copy", "paste"] as const) {
      const item = Menu.getApplicationMenu()?.getMenuItemById(
        `clipboard-${command}`
      )
      if (item) item.enabled = state?.[command] ?? true
    }
  }
  const clipboardWindowFocus = (
    _event: Electron.Event,
    window: Electron.BrowserWindow
  ) =>
    applyClipboardCommandState(
      clipboardCommandStates.get(window.webContents) ?? null
    )
  app.on("browser-window-focus", clipboardWindowFocus)
  const clipboardStateListener = (
    event: Electron.IpcMainEvent,
    value: unknown
  ) => {
    if (
      value !== null &&
      (!value ||
        typeof value !== "object" ||
        !["cut", "copy", "paste"].every(
          (key) =>
            key in value &&
            typeof (value as Record<string, unknown>)[key] === "boolean"
        ))
    )
      return
    const state = value as EidosLiteClipboardCommandState
    clipboardCommandStates.set(event.sender, state)
    if (BrowserWindow.getFocusedWindow()?.webContents === event.sender)
      applyClipboardCommandState(state)
  }
  ipcMain.on(IPC_CHANNELS.clipboardCommandState, clipboardStateListener)
  ipcMain.handle(
    IPC_CHANNELS.textClipboardCommand,
    (event, command: unknown) => {
      if (command !== "cut" && command !== "copy" && command !== "paste")
        throw new Error("Invalid clipboard command")
      event.sender[command]()
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.preparePathClipboard,
    (event, relativePaths: unknown, mode?: unknown) => {
      if (!Array.isArray(relativePaths)) throw new Error("Expected Space paths")
      if (mode !== undefined && mode !== "cut" && mode !== "copy")
        throw new Error("Invalid clipboard mode")
      return controller.preparePathClipboard(
        event.sender,
        relativePaths.map((value: unknown) =>
          requiredString(value, "Space path")
        ),
        mode
      )
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.isPathClipboardCurrent,
    (event, token: unknown) => {
      controller.requireSession(event.sender)
      return controller.isPathClipboardCurrent(
        requiredString(token, "Clipboard token")
      )
    }
  )
  const cancelPathClipboard = () => controller.cancelPathClipboard()
  ipcMain.handle(IPC_CHANNELS.fileClipboardStatus, (event) =>
    controller.fileClipboardStatus(event.sender)
  )
  ipcMain.on(IPC_CHANNELS.cancelPathClipboard, cancelPathClipboard)
  ipcMain.handle(IPC_CHANNELS.deletePath, (event, relativePath: unknown) =>
    controller.deletePath(
      event.sender,
      requiredString(relativePath, "Space path")
    )
  )
  ipcMain.handle(IPC_CHANNELS.importFiles, (event, targetDirectory: unknown) =>
    controller.chooseFilesToImport(
      event.sender,
      optionalRelativePath(targetDirectory)
    )
  )
  ipcMain.handle(
    IPC_CHANNELS.importDroppedFiles,
    (event, sourcePaths: unknown, targetDirectory: unknown) =>
      controller
        .requireSession(event.sender)
        .importFiles(
          requiredAbsolutePaths(sourcePaths),
          optionalRelativePath(targetDirectory)
        )
  )
  ipcMain.handle(
    IPC_CHANNELS.selectEidosFileAssets,
    async (event, value: unknown) => {
      const sessionId = requiredString(value, "Eidos File session")
      const session = controller.requireSession(event.sender)
      const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const options: Electron.OpenDialogOptions = {
        title: "Attach existing assets or import files",
        buttonLabel: "Attach",
        defaultPath: await session.eidosFileAssetsPath(sessionId),
        properties: ["openFile", "multiSelections"],
      }
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options)
      if (result.canceled || result.filePaths.length === 0) return []
      return session.importEidosFileAssets(sessionId, result.filePaths)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.importEidosFileAssets,
    (event, sessionValue: unknown, pathsValue: unknown) =>
      controller
        .requireSession(event.sender)
        .importEidosFileAssets(
          requiredString(sessionValue, "Eidos File session"),
          requiredAbsolutePaths(pathsValue)
        )
  )
  ipcMain.handle(
    IPC_CHANNELS.importEidosFileAssetData,
    (event, sessionValue: unknown, sourcesValue: unknown) =>
      controller
        .requireSession(event.sender)
        .importEidosFileAssetData(
          requiredString(sessionValue, "Eidos File session"),
          requiredAssetDataSources(sourcesValue)
        )
  )
  ipcMain.handle(
    IPC_CHANNELS.acquireRemoteEidosFileAsset,
    (event, sessionValue: unknown, uriValue: unknown, nameValue: unknown) => {
      const sessionId = requiredString(sessionValue, "Eidos File session")
      const uri = requiredString(uriValue, "remote file URL").trim()
      if (!uri || uri.length > 8_192) {
        throw new Error("Remote file URL is invalid or too long")
      }
      const name =
        nameValue === undefined
          ? undefined
          : requiredString(nameValue, "remote file name").trim()
      if (name !== undefined && (!name || name.length > 1_024)) {
        throw new Error("Remote file name is invalid or too long")
      }
      return controller
        .requireSession(event.sender)
        .acquireRemoteEidosFileAsset(sessionId, uri, name)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.resolveEidosFileAsset,
    async (
      event,
      sessionValue: unknown,
      entryValue: unknown,
      purposeValue: unknown,
      thumbnailSizeValue: unknown
    ) => {
      const sessionId = requiredString(sessionValue, "Eidos File session")
      const entryId = requiredString(entryValue, "File entry")
      const purpose = requiredAssetPurpose(purposeValue)
      const thumbnailSize = thumbnailSizeValue ?? 128
      if (
        thumbnailSize !== 128 &&
        thumbnailSize !== 512 &&
        thumbnailSize !== 1024
      )
        throw new Error("Invalid thumbnail size")
      return runtimeReadTrace.span(
        "asset-ipc",
        {
          sessionKey: runtimeReadTrace.enabled
            ? readTraceKey(sessionId)
            : undefined,
          assetKey: runtimeReadTrace.enabled
            ? readTraceKey(entryId)
            : undefined,
          purpose,
          thumbnailSize,
        },
        async () => {
          const activeCount = [
            ...assetLeases.values(),
            ...urlImageLeases.values(),
          ].filter(
            (record) =>
              record.ownerId === event.sender.id &&
              record.sessionId === sessionId &&
              record.expiresAtMs > Date.now()
          ).length
          if (activeCount >= ASSET_LEASES_PER_SESSION_MAX) {
            throw new Error("Concurrent attachment preview limit reached")
          }
          const { entry, resolved } = await controller
            .requireSession(event.sender)
            .resolveEidosFileAsset(
              sessionId,
              entryId,
              purpose,
              systemFileThumbnail
                ? (absolutePath, identity) =>
                    systemFileThumbnail!(absolutePath, identity, thumbnailSize)
                : undefined,
              thumbnailSize
            )
          const leaseId = `eidos-lite-asset-${randomUUID()}`
          const expiresAtMs = Date.now() + ASSET_LEASE_TTL_MS
          const lease: AssetLease = {
            leaseId,
            entryId: entry.id,
            purpose,
            mediaType: entry.mediaType,
            name: entry.name,
            size: entry.size,
            expiresAt: new Date(expiresAtMs).toISOString(),
            resourceToken: `eidos-lite-resource-${randomUUID()}`,
          }
          assetLeases.set(
            leaseId,
            resolved.kind === "local"
              ? {
                  kind: "local",
                  ownerId: event.sender.id,
                  sessionId,
                  absolutePath: resolved.absolutePath,
                  identity: resolved.identity,
                  lease,
                  expiresAtMs,
                }
              : {
                  kind: "network",
                  ownerId: event.sender.id,
                  sessionId,
                  bytes: resolved.bytes,
                  lease,
                  expiresAtMs,
                }
          )
          attachAssetLeaseCleanup(event.sender)
          const mediaUrl =
            purpose === "preview" &&
            resolved.kind === "local" &&
            entry.mediaType.startsWith("video/") &&
            detectMediaFileType(resolved.absolutePath)?.mediaKind === "video"
              ? issueMediaPreviewUrl(
                  path.dirname(resolved.absolutePath),
                  path.basename(resolved.absolutePath),
                  entry.mediaType,
                  {
                    identity: resolved.identity,
                    authorize: () =>
                      assetLeases.get(leaseId)?.lease === lease &&
                      expiresAtMs > Date.now(),
                  }
                )
              : undefined
          return {
            lease,
            ...(mediaUrl ? { mediaUrl } : {}),
            ...(resolved.bytes ? { bytes: resolved.bytes } : {}),
            ...(resolved.bytesMediaType
              ? { bytesMediaType: resolved.bytesMediaType }
              : {}),
          }
        }
      )
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.resolveEidosFileUrlImage,
    async (
      event,
      sessionValue: unknown,
      uriValue: unknown,
      purposeValue: unknown
    ) => {
      const sessionId = requiredString(sessionValue, "Eidos File session")
      const uri = requiredString(uriValue, "network image URL")
      if (uri.length > 8_192) throw new Error("Network image URL is too long")
      const purpose = requiredUrlImagePurpose(purposeValue)
      const activeCount = [
        ...assetLeases.values(),
        ...urlImageLeases.values(),
      ].filter(
        (record) =>
          record.ownerId === event.sender.id &&
          record.sessionId === sessionId &&
          record.expiresAtMs > Date.now()
      ).length
      if (activeCount >= ASSET_LEASES_PER_SESSION_MAX) {
        throw new Error("Concurrent image preview limit reached")
      }
      const resolved = await controller
        .requireSession(event.sender)
        .resolveEidosFileUrlImage(sessionId, uri, purpose)
      const leaseId = `eidos-lite-url-image-${randomUUID()}`
      const expiresAtMs = Date.now() + ASSET_LEASE_TTL_MS
      const lease: UrlImageLease = {
        leaseId,
        purpose,
        mediaType: resolved.mediaType,
        size: String(resolved.size),
        expiresAt: new Date(expiresAtMs).toISOString(),
        resourceToken: `eidos-lite-url-image-resource-${randomUUID()}`,
      }
      urlImageLeases.set(leaseId, {
        ownerId: event.sender.id,
        sessionId,
        lease,
        expiresAtMs,
      })
      attachAssetLeaseCleanup(event.sender)
      return { lease, bytes: resolved.bytes }
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.releaseEidosFileAsset,
    (event, sessionValue: unknown, leaseValue: unknown) => {
      const sessionId = requiredString(sessionValue, "Eidos File session")
      const leaseId = requiredString(leaseValue, "attachment lease")
      const record = assetLeases.get(leaseId)
      if (
        record?.ownerId === event.sender.id &&
        record.sessionId === sessionId
      ) {
        assetLeases.delete(leaseId)
      }
      const urlImageRecord = urlImageLeases.get(leaseId)
      if (
        urlImageRecord?.ownerId === event.sender.id &&
        urlImageRecord.sessionId === sessionId
      ) {
        urlImageLeases.delete(leaseId)
      }
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.activateEidosFileAsset,
    async (
      event,
      sessionValue: unknown,
      leaseValue: unknown,
      actionValue: unknown
    ) => {
      const sessionId = requiredString(sessionValue, "Eidos File session")
      const leaseId = requiredString(leaseValue, "attachment lease")
      if (actionValue !== "open" && actionValue !== "download") {
        throw new Error("Invalid attachment action")
      }
      const record = requireAssetLease(event.sender, sessionId, leaseId)
      if (record.kind === "local") {
        await assertAssetLeaseFileUnchanged(record)
      }
      if (
        (actionValue === "open" && record.lease.purpose !== "preview") ||
        (actionValue === "download" && record.lease.purpose !== "download")
      ) {
        throw new Error("Attachment lease purpose does not allow this action")
      }
      if (actionValue === "open") {
        if (record.kind !== "local") {
          throw new Error("Network attachments cannot be opened as local files")
        }
        const failure = await shell.openPath(record.absolutePath)
        if (failure) throw new Error(failure)
        return
      }
      const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const options: Electron.SaveDialogOptions = {
        defaultPath: path.join(
          app.getPath("downloads"),
          portableEidosFileAssetName(record.lease.name)
        ),
      }
      const selected = parent
        ? await dialog.showSaveDialog(parent, options)
        : await dialog.showSaveDialog(options)
      if (!selected.canceled && selected.filePath) {
        if (record.kind === "local") {
          await fs.copyFile(record.absolutePath, selected.filePath)
        } else {
          await fs.writeFile(selected.filePath, record.bytes)
        }
      }
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.saveCsv,
    (event, suggestedName: unknown, bytes: unknown) =>
      controller.saveCsvFile(
        event.sender,
        requiredString(suggestedName, "CSV file name"),
        requiredBytes(bytes, "CSV content")
      )
  )
  ipcMain.handle(IPC_CHANNELS.selectCsv, async (event) => {
    controller.requireSession(event.sender)
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const options: Electron.OpenDialogOptions = {
      title: "Import CSV as a new table",
      buttonLabel: "Choose CSV",
      defaultPath: app.getPath("downloads"),
      filters: [
        { name: "CSV", extensions: ["csv"] },
        { name: "Text", extensions: ["txt"] },
      ],
      properties: ["openFile"],
    }
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    const sourcePath = result.filePaths[0]
    if (result.canceled || !sourcePath) return null
    const stats = await fs.stat(sourcePath)
    if (!stats.isFile()) throw new Error("The selected CSV is not a file")
    if (stats.size > EIDOS_LITE_CSV_FILE_BYTES_MAX) {
      throw new Error("CSV files larger than 1 GiB are not supported")
    }
    const source: RegisteredCsvSource = {
      token: randomUUID(),
      sourcePath,
      fileName: path.basename(sourcePath),
      size: stats.size,
      modifiedAtMs: stats.mtimeMs,
      expiresAtMs: Date.now() + CSV_SOURCE_TTL_MS,
    }
    const sources = sourcesForSender(event.sender)
    while (sources.size >= CSV_SOURCES_PER_WINDOW_MAX) {
      const oldest = sources.keys().next().value
      if (typeof oldest !== "string") break
      sources.delete(oldest)
    }
    sources.set(source.token, source)
    return {
      token: source.token,
      fileName: source.fileName,
      size: source.size,
      modifiedAtMs: source.modifiedAtMs,
    } satisfies EidosLiteCsvSelection
  })
  ipcMain.handle(IPC_CHANNELS.releaseCsv, (event, token: unknown) => {
    if (typeof token !== "string") throw new Error("Invalid CSV selection")
    sourcesForSender(event.sender).delete(token)
  })
  ipcMain.handle(
    IPC_CHANNELS.runtimeCall,
    async (
      event,
      sessionId: unknown,
      method: unknown,
      args: unknown,
      consumer?: { calendarQueryVersion?: 2; calendarWindowVersion?: 1 }
    ): Promise<unknown> => {
      if (typeof sessionId !== "string")
        throw new Error("Invalid runtime session")
      if (
        typeof method !== "string" ||
        !runtimeMethods.has(method as RuntimeMethod)
      ) {
        throw new Error("Runtime method is not allowed")
      }
      if (!Array.isArray(args))
        throw new Error("Runtime arguments must be an array")
      if (
        consumer !== undefined &&
        (typeof consumer !== "object" ||
          consumer === null ||
          Object.keys(consumer).some(
            (key) =>
              !["calendarQueryVersion", "calendarWindowVersion"].includes(key)
          ) ||
          (consumer.calendarWindowVersion !== undefined &&
            (consumer.calendarWindowVersion !== 1 ||
              consumer.calendarQueryVersion !== 2)) ||
          (consumer.calendarQueryVersion !== undefined &&
            consumer.calendarQueryVersion !== 2))
      )
        throw new Error("Invalid calendar query consumer")
      const runtimeMethod = method as RuntimeMethod
      const runtimeArgs =
        runtimeMethod === "previewCsvFile" || runtimeMethod === "importCsvFile"
          ? [requireCsvSource(event.sender, args[0]), ...args.slice(1)]
          : args
      const session = controller.requireSession(event.sender)
      const result = await runtimeReadTrace.span(
        "ipc-call",
        {
          method: runtimeMethod,
          sessionKey: runtimeReadTrace.enabled
            ? readTraceKey(sessionId)
            : undefined,
          readOnly: session.readOnly,
          ...(runtimeMethod === "getPage"
            ? {
                offset: typeof args[1] === "number" ? args[1] : undefined,
                limit: typeof args[2] === "number" ? args[2] : undefined,
                queryKey: runtimeReadTrace.enabled
                  ? readTraceValueKey(args[3])
                  : undefined,
              }
            : {}),
        },
        () =>
          session.callRuntime(
            sessionId,
            runtimeMethod,
            runtimeArgs as RuntimeCalls[RuntimeMethod]["args"],
            consumer
          )
      )
      if (
        (RUNTIME_MUTATION_METHODS as readonly string[]).includes(runtimeMethod)
      )
        controller.notifyFilePropertiesChanged(event.sender, sessionId)
      return result
    }
  )
  ipcMain.handle(IPC_CHANNELS.enableVersioning, (event) =>
    controller.requireSession(event.sender).enableVersioning()
  )
  ipcMain.handle(IPC_CHANNELS.spaceIgnoreRulesGet, (event) =>
    controller.requireSession(event.sender).readSpaceIgnoreRules()
  )
  ipcMain.handle(IPC_CHANNELS.spaceIgnoreRulesSave, (event, value: unknown) =>
    controller.requireSession(event.sender).saveSpaceIgnoreRules(value)
  )
  ipcMain.handle(
    IPC_CHANNELS.createCheckpoint,
    async (event, message: unknown, paths: unknown) => {
      if (
        paths !== undefined &&
        (!Array.isArray(paths) ||
          paths.length === 0 ||
          paths.length > 10000 ||
          paths.some((path) => typeof path !== "string"))
      )
        throw new Error("Invalid checkpoint files")
      if (message !== undefined && typeof message !== "string") {
        throw new Error("Invalid checkpoint message")
      }
      const session = controller.requireSession(event.sender)
      const checkpointRunId = randomUUID()
      const checkpointStartedAtMs = Date.now()
      const spaceKey = logCorrelationKey(session.canonical.id)
      eidosLiteLogger()?.info("version.checkpoint.started", {
        checkpointRunId,
        spaceKey,
      })
      let snapshot
      try {
        snapshot = await session.createCheckpoint(
          message,
          paths as string[] | undefined
        )
      } catch (error) {
        eidosLiteLogger()?.error(
          "version.checkpoint.failed",
          {
            checkpointRunId,
            spaceKey,
            durationMs: Math.max(0, Date.now() - checkpointStartedAtMs),
          },
          error
        )
        throw error
      }
      const localCompletedAtMs = Date.now()
      eidosLiteLogger()?.info("version.checkpoint.local-completed", {
        checkpointRunId,
        spaceKey,
        durationMs: Math.max(0, localCompletedAtMs - checkpointStartedAtMs),
      })
      // Saving a local version only updates the snapshot (including ahead count).
      // Remote checks and uploads are explicit user actions in the Sync panel.
      return snapshot
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.versionChanges,
    (event, limit: unknown, after: unknown) => {
      if (limit !== undefined && typeof limit !== "number") {
        throw new Error("Invalid change limit")
      }
      if (after !== undefined && typeof after !== "string") {
        throw new Error("Invalid change cursor")
      }
      return controller
        .requireSession(event.sender)
        .getVersionChanges(limit, after)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.fileHistory,
    (event, path: unknown, cursor: unknown) => {
      if (
        typeof path !== "string" ||
        (cursor !== undefined &&
          (typeof cursor !== "string" || cursor.length > 8192))
      )
        throw new Error("Invalid file history request")
      return controller
        .requireSession(event.sender)
        .getFileHistory(path, cursor)
    }
  )
  ipcMain.handle(IPC_CHANNELS.restoreTextVersion, (event, request: unknown) => {
    if (!request || typeof request !== "object")
      throw new Error("Invalid text restore request")
    const value = request as Record<string, unknown>
    if (
      typeof value.path !== "string" ||
      typeof value.revision !== "string" ||
      (value.expectedRevision !== null &&
        typeof value.expectedRevision !== "string") ||
      (value.draft !== undefined &&
        (typeof value.draft !== "string" ||
          value.draft.length > 2 * 1024 * 1024))
    )
      throw new Error("Invalid text restore request")
    return controller.requireSession(event.sender).restoreTextVersion({
      path: value.path,
      revision: value.revision,
      expectedRevision: value.expectedRevision,
      ...(typeof value.draft === "string" ? { draft: value.draft } : {}),
    })
  })
  ipcMain.handle(
    IPC_CHANNELS.versionHistory,
    (event, limit: unknown, after: unknown) => {
      if (limit !== undefined && typeof limit !== "number") {
        throw new Error("Invalid history limit")
      }
      if (after !== undefined && typeof after !== "string") {
        throw new Error("Invalid history cursor")
      }
      return controller
        .requireSession(event.sender)
        .getVersionHistory(limit, after)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.versionDiff,
    (
      event,
      commitId: unknown,
      parentId: unknown,
      limit: unknown,
      after: unknown
    ) => {
      if (typeof commitId !== "string") throw new Error("Invalid checkpoint")
      if (
        parentId !== undefined &&
        parentId !== null &&
        typeof parentId !== "string"
      ) {
        throw new Error("Invalid checkpoint parent")
      }
      if (limit !== undefined && typeof limit !== "number") {
        throw new Error("Invalid diff limit")
      }
      if (after !== undefined && typeof after !== "string") {
        throw new Error("Invalid diff cursor")
      }
      return controller
        .requireSession(event.sender)
        .getVersionDiff(
          commitId,
          parentId as string | null | undefined,
          limit,
          after
        )
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.versionPathDiff,
    (
      event,
      relativePath: unknown,
      commitId: unknown,
      parentId: unknown,
      tableName: unknown,
      rowAfter: unknown
    ) => {
      if (typeof relativePath !== "string") {
        throw new Error("Invalid diff path")
      }
      if (
        commitId !== undefined &&
        commitId !== null &&
        typeof commitId !== "string"
      ) {
        throw new Error("Invalid diff checkpoint")
      }
      if (
        parentId !== undefined &&
        parentId !== null &&
        typeof parentId !== "string"
      ) {
        throw new Error("Invalid diff checkpoint parent")
      }
      if (
        tableName !== undefined &&
        (typeof tableName !== "string" || !tableName.trim())
      ) {
        throw new Error("Invalid diff table")
      }
      if (
        rowAfter !== undefined &&
        (typeof rowAfter !== "string" || !rowAfter.trim())
      ) {
        throw new Error("Invalid row-diff cursor")
      }
      return controller
        .requireSession(event.sender)
        .getVersionPathDiff(
          relativePath,
          commitId as string | null | undefined,
          parentId as string | null | undefined,
          tableName as string | undefined,
          rowAfter as string | undefined
        )
    }
  )
  ipcMain.handle(IPC_CHANNELS.versionCancel, (event) => {
    controller.requireSession(event.sender).cancelVersionReads()
  })
  ipcMain.handle(
    IPC_CHANNELS.trackedIgnoredPaths,
    (event, limit: unknown, after: unknown) => {
      if (limit !== undefined && typeof limit !== "number") {
        throw new Error("Invalid ignored-path limit")
      }
      if (after !== undefined && typeof after !== "string") {
        throw new Error("Invalid ignored-path cursor")
      }
      return controller
        .requireSession(event.sender)
        .getTrackedIgnoredPaths(limit, after)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.untrackIgnoredPaths,
    (event, expectedHead: unknown) => {
      if (typeof expectedHead !== "string") {
        throw new Error("Invalid ignored-path migration request")
      }
      return controller
        .requireSession(event.sender)
        .untrackIgnoredPaths(expectedHead)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.versionTextDiff,
    (
      event,
      commitId: unknown,
      parentId: unknown,
      relativePath: unknown,
      previousPath: unknown
    ) => {
      if (typeof commitId !== "string") throw new Error("Invalid checkpoint")
      if (parentId !== null && typeof parentId !== "string") {
        throw new Error("Invalid checkpoint parent")
      }
      if (typeof relativePath !== "string") {
        throw new Error("Invalid version text path")
      }
      if (previousPath !== undefined && typeof previousPath !== "string") {
        throw new Error("Invalid previous version text path")
      }
      return controller
        .requireSession(event.sender)
        .getVersionTextDiff(commitId, parentId, relativePath, previousPath)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.versionWorkingTextDiff,
    (
      event,
      expectedHead: unknown,
      relativePath: unknown,
      previousPath: unknown
    ) => {
      if (expectedHead !== null && typeof expectedHead !== "string") {
        throw new Error("Invalid expected checkpoint")
      }
      if (typeof relativePath !== "string") {
        throw new Error("Invalid working text path")
      }
      if (previousPath !== undefined && typeof previousPath !== "string") {
        throw new Error("Invalid previous working text path")
      }
      return controller
        .requireSession(event.sender)
        .getWorkingTextDiff(expectedHead, relativePath, previousPath)
    }
  )
  ipcMain.handle(IPC_CHANNELS.discardWorkingChanges, (event, request) =>
    controller
      .requireSession(event.sender)
      .discardWorkingChanges(workingChangesDiscardRequest(request))
  )
  ipcMain.handle(
    IPC_CHANNELS.restoreCheckpoint,
    (event, commitId: unknown, expectedHead: unknown) => {
      if (typeof commitId !== "string" || typeof expectedHead !== "string") {
        throw new Error("Invalid restore request")
      }
      return controller
        .requireSession(event.sender)
        .restoreCheckpoint(commitId, expectedHead)
    }
  )
  const currentRemoteUrl = async (event: Electron.IpcMainInvokeEvent) =>
    (await controller.sessionFor(event.sender)?.officialSyncRemoteUrl()) ?? null
  const repositoryDisplayNameRepairs = new Set<string>()
  const projectEncryptedStatus = async (
    session: SpaceSession | undefined | null,
    remote: string | null,
    status: EidosSyncStatus
  ): Promise<EidosSyncStatus> => {
    const custom = status.provider === "custom"
    const assertAccountCurrent = custom
      ? () => undefined
      : syncAccountAdmission.capture()
    const generation = rememberedUnlocks.captureGeneration(custom)
    const projected = {
      ...status,
      deviceUnlockAvailable: rememberedUnlocks.available(),
      defaultPasswordConfigured:
        (await rememberedUnlocks.deviceDefaultStatus()).configured ||
        (!custom && (await rememberedUnlocks.defaultStatus()).configured),
      ...(session && remote
        ? {
            encryption:
              (custom && status.canClone) ||
              status.account.state === "signed-in"
                ? await rememberedUnlocks.status(session, remote)
                : await session.encryptedSyncStatus(),
          }
        : {}),
    }
    assertAccountCurrent()
    rememberedUnlocks.assertCurrent(session ?? undefined, generation)
    return projected
  }
  ipcMain.handle(IPC_CHANNELS.accountStatus, () => syncControl.accountStatus())
  ipcMain.handle(IPC_CHANNELS.syncPasswordSettings, () =>
    rememberedUnlocks.deviceDefaultStatus()
  )
  ipcMain.handle(
    IPC_CHANNELS.syncPasswordSave,
    async (_event, value: unknown) => {
      const password = readSyncPassword(value)
      if (!password) throw new Error("A sync password is required")
      try {
        await rememberedUnlocks.setDeviceDefaultPassword(password)
      } finally {
        password.fill(0)
      }
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncPasswordForget, () => {
    return rememberedUnlocks.forgetDeviceDefaultPassword()
  })
  ipcMain.handle(IPC_CHANNELS.syncStatus, async (event, selection: unknown) =>
    readSyncStatus(selection, {
      status: (remoteUrl, serverId) =>
        serverId === undefined
          ? syncControl.status(remoteUrl)
          : syncControl.status(remoteUrl, serverId),
      projectPreview: (status) =>
        projectEncryptedStatus(undefined, null, status),
      currentConnection: async (serverId) => {
        const session = controller.sessionFor(event.sender)
        const remoteUrl = (await session?.storedHostedSyncRemoteUrl()) ?? null
        const custom =
          syncControl.isCustomRemote(remoteUrl) ||
          (!remoteUrl && Boolean(serverId))
        const assertAccountCurrent = custom
          ? () => undefined
          : syncAccountAdmission.capture()
        const generation = rememberedUnlocks.captureGeneration(custom)
        const status = await syncControl.status(
          remoteUrl,
          remoteUrl ? undefined : serverId
        )
        if (
          session &&
          remoteUrl &&
          ((status.provider === "custom" && status.canClone) ||
            (status.account.state === "signed-in" &&
              ["read-only", "read-write"].includes(
                status.entitlement.state
              ))) &&
          (await session.encryptedSyncStatus())?.state === "locked"
        ) {
          try {
            const access = await syncControl.repositoryAccess(remoteUrl)
            await rememberedUnlocks.autoUnlock(
              session,
              remoteUrl,
              access.accessToken
            )
            if ((await session.encryptedSyncStatus())?.state === "unlocked") {
              const attached = await attachSyncQueue(event)
              await syncQueue.clearResolvedFailure(
                attached.session.canonical.id,
                "encryption-locked"
              )
              automaticSync.recover(session.canonical.id, ["encryption-locked"])
            }
          } catch {}
        }
        if (session && remoteUrl && status.entitlement.state === "read-write") {
          const spaceKey = logCorrelationKey(session.canonical.id)
          const displayName = cloudDisplayNameForLocalSpace(
            session.canonical.name
          )
          const repairKey = `${remoteUrl}\0${displayName}`
          if (!repositoryDisplayNameRepairs.has(repairKey)) {
            repositoryDisplayNameRepairs.add(repairKey)
            void syncControl
              .repairLegacyRepositoryDisplayName(remoteUrl, displayName)
              .then((repaired) => {
                if (repaired) {
                  eidosLiteLogger()?.info(
                    "sync.repository-display-name.repaired",
                    {
                      spaceKey,
                    }
                  )
                }
              })
              .catch((error) => {
                repositoryDisplayNameRepairs.delete(repairKey)
                eidosLiteLogger()?.warn(
                  "sync.repository-display-name.repair-failed",
                  { spaceKey },
                  error
                )
              })
          }
        }
        const projected = await projectEncryptedStatus(
          session,
          remoteUrl,
          status
        )
        assertAccountCurrent()
        rememberedUnlocks.assertCurrent(session ?? undefined, generation)
        if (
          session &&
          projected.remote.state !== "not-connected" &&
          (projected.provider === "custom"
            ? projected.canClone
            : projected.account.state === "signed-in") &&
          projected.entitlement.state === "read-write"
        ) {
          automaticSync.recover(session.canonical.id, [
            "authentication-required",
            "device-revoked",
            "entitlement-inactive",
            "quota-exceeded",
          ])
        }
        return projected
      },
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncSignIn, async (event) => {
    const accountChange = syncAccountAdmission.beginChange()
    try {
      cancelManualSyncOperations(true)
      rememberedUnlocks.blockOfficialAutomatic()
      await lockAndDrainSync(true, true)
      accountChange.assertCurrent()
      const remoteUrl = await currentRemoteUrl(event)
      accountChange.assertCurrent()
      const status = await syncControl.signIn(remoteUrl)
      accountChange.assertCurrent()
      rememberedUnlocks.reconnectOfficial()
      broadcastAccountStatus(status.account)
      return { ...status, deviceUnlockAvailable: rememberedUnlocks.available() }
    } finally {
      accountChange.finish()
    }
  })
  ipcMain.handle(IPC_CHANNELS.syncSignOut, async (event) => {
    const accountChange = syncAccountAdmission.beginChange()
    try {
      cancelManualSyncOperations(true)
      rememberedUnlocks.blockOfficialAutomatic()
      const session = controller.sessionFor(event.sender)
      const remoteUrl = await currentRemoteUrl(event)
      accountChange.assertCurrent()
      await lockAndDrainSync(true, true)
      accountChange.assertCurrent()
      const status = await syncControl.signOut(remoteUrl)
      accountChange.assertCurrent()
      if (session && remoteUrl && !syncControl.isCustomRemote(remoteUrl)) {
        const attached = await attachSyncQueue(event)
        accountChange.assertCurrent()
        const failure = classifySyncFailure(
          Object.assign(new Error("Sign in to resume Eidos Sync"), {
            code: "authentication-required",
          }),
          "authorization"
        )
        const response: Extract<EidosSyncRunResponse, { ok: false }> = {
          ok: false,
          runId: "signed-out",
          failure,
          telemetry: {
            startedAtMs: Date.now(),
            completedAtMs: Date.now(),
            durationMs: 0,
            phases: [],
          },
        }
        await syncQueue.pause(attached.session.canonical.id, response)
      }
      accountChange.assertCurrent()
      broadcastAccountStatus(status.account)
      return status
    } finally {
      accountChange.finish()
    }
  })
  ipcMain.handle(IPC_CHANNELS.syncPreflight, (event) =>
    controller.requireSession(event.sender).syncPreflight()
  )
  ipcMain.handle(
    IPC_CHANNELS.syncDisconnect,
    async (event, switchTarget: unknown) => {
      if (
        switchTarget !== undefined &&
        (typeof switchTarget !== "string" ||
          !switchTarget.trim() ||
          switchTarget.length > 80 ||
          /\p{Cc}/u.test(switchTarget))
      )
        throw new Error("Invalid sync service name")
      const session = controller.requireSession(event.sender)
      assertCloudConnectionAvailable(session)
      disconnectingSpaces.add(session.canonical.id)
      try {
        const parent = BrowserWindow.fromWebContents(event.sender)
        if (!parent || parent.isDestroyed())
          throw new Error("The Space window is closed")
        const confirmation = await dialog.showMessageBox(parent, {
          type: "question",
          message: switchTarget
            ? mainText("Switch to {service}?", { service: switchTarget })
            : mainText("Disconnect cloud sync?"),
          detail: mainText(
            switchTarget
              ? "The current connection will be disconnected before the new encrypted copy is created. If setup fails, reconnect the previous service to resume sync. Local files, history and the previous cloud copy will be kept."
              : "Local files and Graft history will stay on this computer. The cloud copy will not be deleted. Enabling sync again will create a new encrypted cloud copy."
          ),
          buttons: [
            mainText("Cancel"),
            mainText(switchTarget ? "Switch service" : "Disconnect cloud sync"),
          ],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })
        if (confirmation.response !== 1) return null
        automaticSync.detach(session.canonical.id)
        await rememberedUnlocks.disconnect(session)
        await syncQueue.clear(session.canonical.id)
        return await session.disconnectHostedSync()
      } finally {
        disconnectingSpaces.delete(session.canonical.id)
      }
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncUnlock, async (event, value: unknown) => {
    const session = controller.requireSession(event.sender)
    const remote = await session.officialSyncRemoteUrl()
    if (!remote) throw new Error("This Space is not connected")
    const custom = syncControl.isCustomRemote(remote)
    const generation = rememberedUnlocks.captureGeneration(custom)
    let password: Buffer | undefined
    let encryptionRequest: GraftEncryptedInput | undefined
    const operation = beginManualSyncOperation(custom)
    try {
      password = readSyncPassword(value)
      if (!password) throw new Error("Sync password is required")
      assertCloudConnectionAvailable(session)
      const context = await syncControl.operationContext(remote)
      const assertCurrent = () => {
        operation.assertCurrent()
        context.assertCurrent()
        rememberedUnlocks.assertCurrent(session, generation)
      }
      assertCurrent()
      const access = await syncControl.repositoryAccess(
        remote,
        context,
        await session.syncEncryptionUuid()
      )
      const repository = (
        await syncControl.repositories(context)
      ).repositories.find((entry) => entry.remoteUrl === remote)
      if (!repository?.encryption)
        throw new Error("This Space does not use encrypted Sync")
      assertCurrent()
      encryptionRequest = encryptedInput(
        remote,
        repository.encryption,
        access.accessToken,
        password,
        context.subject
      )
      await session.unlockEncryptedSync(
        encryptionRequest,
        assertCurrent,
        operation.signal
      )
      await rememberedUnlocks.finishManual(
        session,
        remote,
        password,
        (value as { remember?: boolean }).remember === true,
        generation
      )
      assertCurrent()
      const attached = await attachSyncQueue(event)
      await syncQueue.clearResolvedFailure(
        attached.session.canonical.id,
        "encryption-locked"
      )
      automaticSync.recover(session.canonical.id, ["encryption-locked"])
      assertCurrent()
      const status = await projectEncryptedStatus(
        session,
        remote,
        await syncControl.status(remote)
      )
      assertCurrent()
      return status
    } finally {
      operation.finish()
      password?.fill(0)
      encryptionRequest?.password.fill(0)
    }
  })
  ipcMain.handle(IPC_CHANNELS.syncForgetUnlock, async (event) => {
    const session = controller.requireSession(event.sender)
    const remote = await session.officialSyncRemoteUrl()
    if (!remote) throw new Error("This Space is not connected")
    await rememberedUnlocks.forget(session, remote)
    return projectEncryptedStatus(
      session,
      remote,
      await syncControl.status(remote)
    )
  })
  ipcMain.handle(
    IPC_CHANNELS.syncEnable,
    async (
      event,
      value: unknown,
      encryptionValue: unknown,
      selectionValue: unknown
    ) => {
      const serverId = customSelection(selectionValue)
      const generation = rememberedUnlocks.captureGeneration(Boolean(serverId))
      const session = controller.requireSession(event.sender)
      assertCloudConnectionAvailable(session)
      const spaceKey = logCorrelationKey(session.canonical.id)
      const releaseCustomAdmission = serverId
        ? controller.retainCustomSyncAdmission(session)
        : () => undefined
      const tracker = new SyncRunTracker(
        randomUUID(),
        (progress) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC_CHANNELS.syncProgress, progress)
          }
        },
        Date.now,
        "connect"
      )
      let currentPhase: EidosSyncPhase = "authorization"
      const transition = (phase: EidosSyncPhase, detail: string) => {
        currentPhase = phase
        tracker.transition(phase, detail)
      }
      let stage = "existing-remote"
      let password: Buffer | undefined
      let encryptionRequest: GraftEncryptedInput | undefined
      const operation = beginManualSyncOperation(Boolean(serverId))
      eidosLiteLogger()?.info("sync.enable.started", { spaceKey })
      return session.withHostedSyncConnectionChange(async () => {
        try {
          password = readSyncPassword(encryptionValue)
          transition("authorization", "Checking account access")
          const context = await syncControl.operationContext(
            undefined,
            serverId
          )
          const assertCurrent = () => {
            operation.assertCurrent()
            context.assertCurrent()
            rememberedUnlocks.assertCurrent(session, generation)
          }
          assertCurrent()
          const existing = await session.officialSyncRemoteUrl()
          const approval = syncPreflightApproval(value)
          let replacement:
            | { remoteUrl: string; encryptionUuid: string }
            | undefined
          if (existing && approval.existingRemote)
            throw new Error("This Space is already connected")
          const selected = approval.existingRemote
            ? await syncControl.existingRepository(
                approval.existingRemote,
                context
              )
            : undefined
          if (approval.switchFrom) {
            if (existing !== approval.switchFrom)
              throw new Error(
                "The current connection changed. Review the switch again."
              )
            let previousUuid = await session.syncEncryptionUuid()
            if (!previousUuid) {
              const previousContext =
                await syncControl.operationContext(existing)
              const previous = (
                await syncControl.repositories(previousContext)
              ).repositories.find(
                (repository) => repository.remoteUrl === existing
              )
              previousContext.assertCurrent()
              previousUuid = previous?.encryption?.uuid
            }
            if (!previousUuid)
              throw new Error(
                "Safe switching requires an encrypted current connection"
              )
            replacement = { remoteUrl: existing, encryptionUuid: previousUuid }
            assertCurrent()
          }
          if (existing && !replacement) {
            if (
              context.provider === "custom" &&
              customSyncOrigin(existing) !== context.authenticationDomain
            )
              throw new Error(
                "Disconnect the current server before changing this Space's connection"
              )
            if (
              context.provider !== "custom" &&
              syncControl.isCustomRemote(existing)
            )
              throw new Error(
                "Disconnect the current server before changing this Space's connection"
              )
            if (password && !(await session.hasEncryptedSync()))
              throw new Error(
                "Encrypted Sync requires a new Space; existing remote migration is not enabled"
              )
            eidosLiteLogger()?.info("sync.enable.already-connected", {
              spaceKey,
            })
            const status = await syncControl.status(existing)
            assertCurrent()
            const telemetry = tracker.complete("Space is connected")
            return { ok: true as const, status, telemetry }
          }
          if (!supportsEncryptedSync(process.platform))
            throw new Error(
              "New cloud connections require encrypted Sync on macOS, Windows or Linux"
            )
          if (!password) {
            password =
              await rememberedUnlocks.readDeviceDefaultPassword(generation)
            if (!password && context.provider !== "custom")
              password = await rememberedUnlocks.readDefaultPassword(
                generation,
                context.subject
              )
            if (!password)
              throw new Error(
                context.provider === "custom"
                  ? "Enter a sync password for this custom server"
                  : "Set up your sync password in Settings before connecting this Space"
              )
          }
          stage = "preflight"
          transition("analyze", "Preparing this Space")
          await session.prepareHostedSync(approval, Boolean(password))
          assertCurrent()
          if (replacement) {
            const parent = BrowserWindow.fromWebContents(event.sender)
            if (!parent || parent.isDestroyed())
              throw new Error("The Space window is closed")
            const confirmed = await dialog.showMessageBox(parent, {
              type: "question",
              message: mainText("Switch sync server?"),
              detail:
                mainText("From {current} to {target}.", {
                  current: new URL(replacement.remoteUrl).host,
                  target:
                    context.authenticationDomain ?? services.syncRemoteOrigin,
                }) +
                "\n\n" +
                mainText(
                  "A new encrypted copy will be uploaded. If the upload fails, the previous connection is restored. Local files and the previous cloud copy are kept."
                ),
              buttons: [mainText("Cancel"), mainText("Switch server")],
              defaultId: 0,
              cancelId: 0,
              noLink: true,
            })
            if (confirmed.response !== 1)
              return {
                ok: true as const,
                status: await projectEncryptedStatus(
                  session,
                  replacement.remoteUrl,
                  await syncControl.status(replacement.remoteUrl)
                ),
                telemetry: tracker.complete("Switch cancelled"),
              }
            assertCurrent()
          }
          stage = "provision"
          transition(
            "authorization",
            selected
              ? "Checking existing remote Space"
              : "Creating secure cloud access"
          )
          const provisioned =
            selected ??
            (await syncControl.provisionRepository(
              replacement
                ? await session.hostedSyncReplacementName(
                    replacement.remoteUrl,
                    context.authenticationDomain ?? services.syncRemoteOrigin
                  )
                : await session.hostedSyncRepositoryName(),
              cloudDisplayNameForLocalSpace(session.canonical.name),
              Boolean(password),
              context
            ))
          assertCurrent()
          if (!provisioned.encryption)
            throw new Error(
              "The Sync service did not provide an encrypted repository"
            )
          eidosLiteLogger()?.info("sync.enable.remote-ready", { spaceKey })
          stage = selected ? "attach" : "initial-push"
          if (selected) transition("analyze", "Checking existing remote Space")
          else transition("push", "Uploading this Space")
          encryptionRequest =
            password && provisioned.encryption
              ? encryptedInput(
                  provisioned.remoteUrl,
                  provisioned.encryption,
                  provisioned.accessToken,
                  password,
                  context.subject
                )
              : undefined
          if (selected) {
            if (!encryptionRequest)
              throw new Error(
                "Unlock the selected remote Space before connecting"
              )
            const connected = await session.attachHostedSync(
              approval,
              encryptionRequest,
              async (related, history, paths) => {
                assertCurrent()
                const parent = BrowserWindow.fromWebContents(event.sender)
                if (!parent || parent.isDestroyed())
                  throw new Error("The Space window is closed")
                return reviewExistingSpace(
                  parent,
                  selected,
                  related,
                  history,
                  paths,
                  mainText,
                  operation.signal
                )
              },
              assertCurrent,
              operation.signal,
              (progress) => tracker.transfer(progress)
            )
            if (!connected)
              return {
                ok: true as const,
                status: await syncControl.status(null, serverId),
                telemetry: tracker.complete("Connection cancelled"),
              }
          } else
            await session.enableHostedSync(
              provisioned.remoteUrl,
              provisioned.accessToken,
              approval,
              (progress) => tracker.transfer(progress),
              encryptionRequest,
              assertCurrent,
              operation.signal,
              replacement
            )
          if (replacement) await syncQueue.clear(session.canonical.id)
          if (password && encryptionRequest)
            await rememberedUnlocks.finishManual(
              session,
              provisioned.remoteUrl,
              password,
              encryptionValue === undefined ||
                (encryptionValue as { remember?: boolean }).remember === true,
              generation
            )
          stage = "status"
          transition("validate", "Finishing the connection")
          const status = await syncControl.status(provisioned.remoteUrl)
          const projected = await projectEncryptedStatus(
            session,
            provisioned.remoteUrl,
            status
          )
          assertCurrent()
          const telemetry = tracker.complete("Space is connected")
          eidosLiteLogger()?.info("sync.enable.completed", { spaceKey })
          return {
            ok: true as const,
            status: projected,
            telemetry,
          }
        } catch (error) {
          const failure = serverId
            ? classifyCustomSyncFailure(error, currentPhase)
            : classifySyncFailure(error, currentPhase)
          const telemetry = tracker.fail(failure.message)
          eidosLiteLogger()?.error(
            "sync.enable.failed",
            {
              spaceKey,
              stage,
              failureCode: failure.code,
              status: failure.status,
              retryable: failure.retryable,
            },
            error
          )
          return {
            ok: false as const,
            runId: tracker.runId,
            failure,
            telemetry,
          }
        } finally {
          releaseCustomAdmission()
          operation.finish()
          password?.fill(0)
          encryptionRequest?.password.fill(0)
        }
      })
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncRepositories, async () => {
    const assertAccountCurrent = syncAccountAdmission.capture()
    const repositories = await syncControl.repositories()
    assertAccountCurrent()
    return repositories
  })
  ipcMain.handle(
    IPC_CHANNELS.syncManageRepository,
    async (event, value: unknown) => {
      if (
        !value ||
        typeof value !== "object" ||
        !("name" in value) ||
        typeof value.name !== "string" ||
        !("action" in value) ||
        (value.action !== "rename" &&
          value.action !== "delete" &&
          value.action !== "status")
      )
        throw new Error("Invalid repository management request")
      const displayName =
        "displayName" in value
          ? requiredString(value.displayName, "Space name")
          : undefined
      const serverId =
        "serverId" in value && value.serverId !== undefined
          ? requiredString(value.serverId, "Custom server")
          : undefined
      const assertManagementCurrent = serverId
        ? (await customServers.context(serverId)).assertCurrent
        : syncAccountAdmission.capture()
      if (value.action === "delete") {
        const parent = BrowserWindow.fromWebContents(event.sender)
        if (!parent) throw new Error("No window available for confirmation")
        const confirmation = await dialog.showMessageBox(parent, {
          type: "warning",
          title: mainText("Delete remote Space?"),
          message: mainText("Delete remote Space?"),
          detail: `${value.name}\n\n${mainText("The remote copy and its history will be permanently deleted. Local folders and files on all devices are kept. This cannot be undone.")}`,
          buttons: [mainText("Cancel"), mainText("Delete remote Space")],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })
        if (confirmation.response !== 1) return null
      }
      assertManagementCurrent()
      if (serverId)
        return customServers.manageRepository(
          serverId,
          value.name,
          value.action,
          displayName
        )
      const assertCurrent = syncAccountAdmission.capture()
      const result = await syncControl.manageRepository(
        value.name,
        value.action,
        displayName
      )
      assertCurrent()
      return result
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.syncClone,
    async (
      event,
      remoteUrl: unknown,
      displayName: unknown,
      encryptionValue: unknown,
      selectionValue: unknown
    ) => {
      const remote = requiredString(remoteUrl, "Hosted Remote")
      const serverId = customSelection(selectionValue)
      const custom = syncControl.isCustomRemote(remote)
      const encryptedTicket = controller.captureEncryptedCloneTicket(custom)
      const generation = rememberedUnlocks.captureGeneration(custom)
      const suggestedName =
        displayName === undefined
          ? undefined
          : requiredString(displayName, "Space name")
      const remoteKey = logCorrelationKey(remote)
      const startedAtMs = Date.now()
      const tracker = new SyncRunTracker(
        randomUUID(),
        (progress) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC_CHANNELS.syncProgress, progress)
          }
        },
        Date.now,
        "clone"
      )
      let currentPhase: EidosSyncPhase = "authorization"
      let password: Buffer | undefined
      let encryptionRequest: GraftEncryptedInput | undefined
      const operation = beginManualSyncOperation(custom)
      const transition = (phase: EidosSyncPhase, detail: string) => {
        currentPhase = phase
        tracker.transition(phase, detail)
      }
      eidosLiteLogger()?.info("sync.clone.started", { remoteKey })
      try {
        password = readSyncPassword(encryptionValue)
        transition("authorization", "Checking account access")
        const context = await syncControl.operationContext(remote, serverId)
        if (
          context.provider === "custom" &&
          customSyncOrigin(remote) !== context.authenticationDomain
        )
          throw new Error("The selected server does not own this repository")
        const assertCurrent = () => {
          operation.assertCurrent()
          context.assertCurrent()
          rememberedUnlocks.assertCurrent(undefined, generation)
        }
        assertCurrent()
        const access = await syncControl.repositoryAccess(remote, context)
        const repository = (
          await syncControl.repositories(context)
        ).repositories.find((entry) => entry.remoteUrl === remote)
        if (
          repository?.encryption &&
          !password &&
          rememberedUnlocks.available()
        ) {
          password =
            await rememberedUnlocks.readDeviceDefaultPassword(generation)
          if (!password && context.provider !== "custom")
            password = await rememberedUnlocks.readDefaultPassword(
              generation,
              context.subject
            )
        }
        if (Boolean(repository?.encryption) !== Boolean(password))
          throw Object.assign(
            new Error("Encrypted Spaces require their sync password"),
            { code: "GRAFT_SDK_E2EE_LOCKED" }
          )
        encryptionRequest =
          password && repository?.encryption
            ? encryptedInput(
                remote,
                repository.encryption,
                access.accessToken,
                password,
                context.subject
              )
            : undefined
        transition("drain", "Choose where to keep the local Space")
        assertCurrent()
        const result = await controller.cloneAndBindSpace(
          event.sender,
          remote,
          access.accessToken,
          suggestedName,
          (phase) => {
            if (phase === "preparing") {
              transition("drain", "Preparing the local Space")
            } else if (phase === "cloning") {
              transition("fetch", "Downloading the Space")
            } else if (phase === "validating") {
              transition("validate", "Checking downloaded files")
            } else {
              transition("reopen", "Opening the local Space")
            }
          },
          (progress) => tracker.transfer(progress),
          encryptionRequest,
          encryptedTicket
        )
        assertCurrent()
        if (result && password && encryptionRequest)
          await rememberedUnlocks.finishManual(
            controller.requireSession(event.sender),
            remote,
            password,
            encryptionValue === undefined ||
              (encryptionValue as { remember?: boolean }).remember === true,
            generation
          )
        assertCurrent()
        const telemetry = tracker.complete(
          result ? "Space is ready" : "Download cancelled"
        )
        eidosLiteLogger()?.info("sync.clone.completed", {
          remoteKey,
          durationMs: Math.max(0, Date.now() - startedAtMs),
          cancelled: result === null,
        })
        return { ok: true as const, snapshot: result, telemetry }
      } catch (error) {
        const failure = custom
          ? classifyCustomSyncFailure(error, currentPhase)
          : classifySyncFailure(error, currentPhase)
        const telemetry = tracker.fail(failure.message)
        eidosLiteLogger()?.error(
          "sync.clone.failed",
          {
            remoteKey,
            durationMs: Math.max(0, Date.now() - startedAtMs),
            failureCode: failure.code,
            status: failure.status,
            retryable: failure.retryable,
          },
          error
        )
        return {
          ok: false as const,
          runId: tracker.runId,
          failure,
          telemetry,
        }
      } finally {
        operation.finish()
        password?.fill(0)
        encryptionRequest?.password.fill(0)
      }
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.syncRun,
    async (event, action: unknown = "fetch", expectedSpaceId?: unknown) => {
      if (
        action !== "fetch" &&
        action !== "pull" &&
        action !== "push" &&
        action !== "sync"
      ) {
        throw new Error("Invalid Sync action")
      }
      const { session } = await attachSyncQueue(event)
      if (
        expectedSpaceId !== undefined &&
        session.canonical.id !== expectedSpaceId
      )
        throw new Error("Space changed before Sync")
      return automaticSync.manual(session.canonical.id, () =>
        syncQueue.runNow(session.canonical.id, action)
      )
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncQueueStatus, async (event) => {
    const session = controller.sessionFor(event.sender)
    if (!session) return null
    await attachSyncQueue(event)
    try {
      await syncQueue.reconcileAccountAccess(session.canonical.id, async () => {
        const remoteUrl = await session.officialSyncRemoteUrl()
        if (!remoteUrl)
          throw new Error("This Space is not connected to Eidos Sync")
        await syncControl.repositoryAccess(
          remoteUrl,
          undefined,
          await session.syncEncryptionUuid()
        )
      })
    } catch (error) {
      // Preserve the saved failure if access still cannot be verified.
      eidosLiteLogger()?.warn("sync.access.reconcile-failed", {}, error)
    }
    return syncQueueProjection(session.canonical.id)
  })
  ipcMain.on(
    IPC_CHANNELS.syncDraftState,
    (event, spaceId: unknown, pending: unknown) => {
      const session = controller.sessionFor(event.sender)
      if (
        !session ||
        session.canonical.id !== spaceId ||
        typeof pending !== "boolean"
      )
        return
      syncDraftStates.set(event.sender.id, {
        spaceId: session.canonical.id,
        pending,
      })
      if (pending) automaticSync.activity()
    }
  )
  ipcMain.on(
    IPC_CHANNELS.syncMaterializationReply,
    (event, token: unknown, allowed: unknown) => {
      automaticMaterialization.reply(event.sender.id, token, allowed)
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncRecoverLocal, async (event) => {
    const session = controller.requireSession(event.sender)
    const remoteUrl = await session.officialSyncRemoteUrl()
    if (!remoteUrl) throw new Error("This Space is not connected to Eidos Sync")
    const access = await syncControl.repositoryAccess(
      remoteUrl,
      undefined,
      await session.syncEncryptionUuid()
    )
    await session.assertHostedDivergence(access.accessToken)
    return controller.copyLocalRecoverySpace(event.sender)
  })
  ipcMain.handle(
    IPC_CHANNELS.syncRecoverHosted,
    async (event, encryptionValue: unknown) => {
      const session = controller.requireSession(event.sender)
      const remoteUrl = await session.officialSyncRemoteUrl()
      if (!remoteUrl)
        throw new Error("This Space is not connected to Eidos Sync")
      const custom = syncControl.isCustomRemote(remoteUrl)
      const operation = beginManualSyncOperation(custom)
      let password: Buffer | undefined
      let encryptionRequest: GraftEncryptedInput | undefined
      try {
        password = readSyncPassword(encryptionValue)
        const context = await syncControl.operationContext(remoteUrl)
        const assertCurrent = () => {
          operation.assertCurrent()
          context.assertCurrent()
        }
        const expectedUuid = await session.syncEncryptionUuid()
        const access = await syncControl.repositoryAccess(
          remoteUrl,
          context,
          expectedUuid
        )
        assertCurrent()
        if (custom || password) {
          const repository = (
            await syncControl.repositories(context)
          ).repositories.find((entry) => entry.remoteUrl === remoteUrl)
          if (
            !repository?.encryption ||
            (expectedUuid && repository.encryption.uuid !== expectedUuid)
          )
            throw new Error(
              "The recovery repository encryption identity changed"
            )
          if (!password)
            throw new Error(
              "Enter the Space sync password to download an encrypted recovery copy"
            )
          encryptionRequest = encryptedInput(
            remoteUrl,
            repository.encryption,
            access.accessToken,
            password,
            context.subject
          )
        }
        await session.assertHostedDivergence(access.accessToken)
        assertCurrent()
        return await controller.cloneHostedRecoverySpace(
          event.sender,
          remoteUrl,
          access.accessToken,
          encryptionRequest,
          assertCurrent
        )
      } finally {
        operation.finish()
        password?.fill(0)
        encryptionRequest?.password.fill(0)
      }
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeStatus, (event) =>
    mergeResponse(() =>
      controller.requireSession(event.sender).getSyncMergeStatus()
    )
  )
  ipcMain.handle(IPC_CHANNELS.syncMergePlan, (event) =>
    mergeResponse(async () => {
      const session = controller.requireSession(event.sender)
      const tracker = new SyncRunTracker(randomUUID(), (progress) => {
        if (
          !event.sender.isDestroyed() &&
          controller.sessionFor(event.sender) === session
        )
          event.sender.send(IPC_CHANNELS.syncProgress, progress)
      })
      tracker.transition("authorization", "Checking account access")
      try {
        const remoteUrl = await session.officialSyncRemoteUrl()
        if (!remoteUrl) {
          throw new Error("This Space is not connected to Eidos Sync")
        }
        const access = await syncControl.repositoryAccess(
          remoteUrl,
          undefined,
          await session.syncEncryptionUuid()
        )
        tracker.transition("fetch", "Receiving data from server")
        const plan = await session.planHostedMerge(
          access.accessToken,
          (progress) => tracker.transfer(progress)
        )
        tracker.complete("Merge ready")
        return plan
      } catch (error) {
        tracker.fail("Could not prepare merge")
        throw error
      }
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeApply, (event, value: unknown) =>
    mergeResponse(async () => {
      const session = controller.requireSession(event.sender)
      const tracker = new SyncRunTracker(randomUUID(), (progress) => {
        if (
          !event.sender.isDestroyed() &&
          controller.sessionFor(event.sender) === session
        )
          event.sender.send(IPC_CHANNELS.syncProgress, progress)
      })
      tracker.transition("pull", "Applying downloaded data")
      try {
        const result = await session.applyHostedMerge(
          mergeApplyRequest(value),
          (progress) => tracker.transfer(progress)
        )
        tracker.complete("Merge ready")
        return result
      } catch (error) {
        tracker.fail("Could not apply merge")
        throw error
      }
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergePaths, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergePathsRequest(value)
      return controller
        .requireSession(event.sender)
        .listSyncMergePaths(
          request.stateToken,
          request.filter,
          request.limit,
          request.after
        )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeConflicts, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeConflictsRequest(value)
      return controller
        .requireSession(event.sender)
        .listSyncMergeConflicts(
          request.stateToken,
          request.path,
          request.limit,
          request.after
        )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeVersion, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeVersionRequest(value)
      return controller
        .requireSession(event.sender)
        .readSyncMergeVersion(request.stateToken, request.path, request.version)
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeSqliteDiff, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeSqliteDiffRequest(value)
      return controller.requireSession(event.sender).diffSyncMergeSqlite(
        request.stateToken,
        request.path,
        request.from,
        request.to,
        request.mode === "rows"
          ? {
              mode: "rows",
              table: request.table,
              rowLimit: request.rowLimit,
              rowAfter: request.rowAfter,
            }
          : { mode: "summary" }
      )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeResolvePath, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeResolvePathRequest(value)
      return controller
        .requireSession(event.sender)
        .resolveSyncMergePath(request.stateToken, request.path, request.result)
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeSqlitePreview, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeVersionRequest(value)
      if (request.version === "result")
        throw new Error("Preview requires an immutable version")
      const tables = (value as Record<string, unknown>).tables
      if (
        !Array.isArray(tables) ||
        tables.length > 16 ||
        tables.some((table) => typeof table !== "string" || table.length > 256)
      )
        throw new Error("Invalid preview table selection")
      return controller
        .requireSession(event.sender)
        .readSyncMergeSqlitePreview(
          request.stateToken,
          request.path,
          request.version,
          tables as string[]
        )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeSchemaPlan, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeUnresolvePathRequest(value)
      return controller
        .requireSession(event.sender)
        .readSyncMergeSchemaPlan(request.stateToken, request.path)
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeResolveSchema, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeUnresolvePathRequest(value)
      const choices = (value as Record<string, unknown>).choices
      if (
        !Array.isArray(choices) ||
        choices.length > 256 ||
        choices.some(
          (choice) =>
            typeof choice !== "object" ||
            choice === null ||
            typeof choice.fieldId !== "string" ||
            choice.fieldId.length > 256 ||
            !["ours", "theirs"].includes(choice.result)
        )
      )
        throw new Error("Invalid schema choices")
      return controller
        .requireSession(event.sender)
        .resolveSyncMergeSchema(
          request.stateToken,
          request.path,
          choices as EidosSyncMergeSchemaChoice[]
        )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeCombinePath, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeUnresolvePathRequest(value)
      return controller
        .requireSession(event.sender)
        .combineSyncMergePath(request.stateToken, request.path)
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeResolveRow, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeResolveRowRequest(value)
      return controller
        .requireSession(event.sender)
        .resolveSyncMergeRow(
          request.stateToken,
          request.path,
          request.table,
          request.identity,
          request.result
        )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeResolveCell, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeResolveCellRequest(value)
      return controller
        .requireSession(event.sender)
        .resolveSyncMergeCell(
          request.stateToken,
          request.path,
          request.table,
          request.identity,
          request.column,
          request.result
        )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeResolveTable, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeResolveTableRequest(value)
      return controller
        .requireSession(event.sender)
        .resolveSyncMergeTable(
          request.stateToken,
          request.path,
          request.table,
          request.result
        )
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeUnresolvePath, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeUnresolvePathRequest(value)
      return controller
        .requireSession(event.sender)
        .unresolveSyncMergePath(request.stateToken, request.path)
    })
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeWriteText, (event, value: unknown) =>
    mergeResponse(() => {
      const request = mergeWriteTextRequest(value)
      return controller
        .requireSession(event.sender)
        .writeSyncMergeText(request.stateToken, request.path, request.content)
    })
  )
  ipcMain.handle(
    IPC_CHANNELS.syncMergeContinue,
    async (event, value: unknown) => {
      const response = await mergeResponse(async () => {
        const request = mergeContinueRequest(value)
        return controller
          .requireSession(event.sender)
          .continueSyncMerge(request.stateToken, request.message)
      })
      if (response.ok && response.value.state === "none") {
        const session = controller.sessionFor(event.sender)
        if (session)
          automaticSync.recover(session.canonical.id, ["remote-conflict"])
        try {
          // Device merges also complete through this handler. They must not
          // create a failed Hosted Sync job for a local-only Space.
          if ((await currentRemoteUrl(event)) === null) return response
          const { session } = await attachSyncQueue(event)
          await syncQueue.enqueue(session.canonical.id, "local-checkpoint")
        } catch (error) {
          eidosLiteLogger()?.warn("sync.merge.queue.failed", {}, error)
        }
      }
      return response
    }
  )
  ipcMain.handle(IPC_CHANNELS.syncMergeAbort, (event, value: unknown) =>
    mergeResponse(() =>
      controller
        .requireSession(event.sender)
        .abortSyncMerge(mergeStateToken(value))
    )
  )
  ipcMain.handle(IPC_CHANNELS.syncOpenHelp, async (_event, value: unknown) => {
    const destination = requiredString(
      value,
      "Sync help destination"
    ) as EidosSyncHelpDestination
    if (
      destination !== "account" &&
      destination !== "download" &&
      destination !== "sync-access"
    ) {
      throw new Error("Invalid Sync help destination")
    }
    await shell.openExternal(
      eidosSyncHelpUrl(destination, services.accountOrigin)
    )
  })
  ipcMain.handle(IPC_CHANNELS.publishRun, async (event, value: unknown) => {
    const request = requiredPublishRequest(value)
    const session = controller.requireSession(event.sender)
    const pluginBytes = request.pluginView
      ? await plugins.publishPackage(
          request.pluginView.hash,
          request.pluginView.viewId
        )
      : undefined
    return publishEngine.publish(
      session,
      request,
      (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send(IPC_CHANNELS.publishProgress, progress)
        }
      },
      pluginBytes
    )
  })
  ipcMain.handle(IPC_CHANNELS.publishAccountStatus, async () => {
    // Publish access is account-scoped, not Space-scoped, so the Settings
    // window can read the cached plan without an open Space session.
    return publishEngine.getAccountStatus()
  })
  ipcMain.handle(IPC_CHANNELS.publishManagement, async (event, command) => {
    controller.requireSession(event.sender)
    return publishEngine.manage(command)
  })
  ipcMain.handle(
    IPC_CHANNELS.publishCollectRun,
    async (event, value: unknown) => {
      const request = requiredPublishCollectRequest(value)
      const session = controller.requireSession(event.sender)
      return publishEngine.collect(session, request)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.publishBindingsList,
    async (event, value: unknown) => {
      const request = requiredPublicationBindingsRequest(value)
      const session = controller.requireSession(event.sender)
      return publishEngine.listBindings(session, request)
    }
  )
  ipcMain.handle(IPC_CHANNELS.revealPath, (event, relativePath: unknown) => {
    if (typeof relativePath !== "string") throw new Error("Invalid file path")
    return controller.reveal(event.sender, relativePath)
  })
  ipcMain.handle(IPC_CHANNELS.openPath, (event, relativePath: unknown) => {
    if (typeof relativePath !== "string") throw new Error("Invalid file path")
    return controller.openPath(event.sender, relativePath)
  })
  ipcMain.handle(
    IPC_CHANNELS.copyPathText,
    (event, relativePath: unknown, mode: unknown) => {
      if (typeof relativePath !== "string") {
        throw new Error("Invalid file path")
      }
      const clipboardMode = requiredString(
        mode,
        "Path clipboard mode"
      ) as EidosLitePathClipboardMode
      if (clipboardMode !== "absolute" && clipboardMode !== "relative") {
        throw new Error("Invalid path clipboard mode")
      }
      return controller.copyPathText(event.sender, relativePath, clipboardMode)
    }
  )
  return {
    restoreDeviceSync() {
      const task = peerActions
        .catch(() => {})
        .then(() =>
          peerPreferences.restore(
            () => devices.start(false),
            async ({ id, root, invitationOnly }) => {
              if (peers.has(id)) return
              const session = await controller.restoreDeviceSyncSpace(root, id)
              const peer = new PeerService(
                session,
                app.getPath("userData"),
                undefined,
                mainText
              )
              try {
                peer.invitationOnly = invitationOnly === true
                await peer.start(false)
                peers.set(id, peer)
                peerNames.set(id, session.canonical.name)
              } catch (error) {
                await peer.close()
                await controller.releaseDeviceSync(id)
                throw error
              }
            },
            (error) => console.error("Failed to restore shared Space", error)
          )
        )
        .catch((error: unknown) => {
          console.error("Failed to restore LAN sync", error)
        })
      peerActions = task
      return task
    },
    verifyPluginPackageForSmoke: () => plugins.verifyPackagedSmoke(),
    openPluginPackage: (filePath) => plugins.openPackage(filePath),
    async close() {
      ipcMain.removeListener(
        IPC_CHANNELS.cancelPathClipboard,
        cancelPathClipboard
      )
      app.removeListener("browser-window-focus", clipboardWindowFocus)
      ipcMain.removeListener(
        IPC_CHANNELS.clipboardCommandState,
        clipboardStateListener
      )
      clearInterval(automaticTimer)
      unsubscribeAutomaticPreferences()
      app.removeListener("browser-window-created", watchAutomaticActivity)
      app.removeListener("browser-window-focus", automaticActivity)
      app.removeListener("browser-window-blur", automaticActivity)
      for (const owner of automaticInputOwners) {
        owner.removeListener("before-input-event", automaticActivity)
        owner.removeListener("before-mouse-event", automaticActivity)
      }
      await automaticSync.close()
      clearInterval(sparkRefreshTimer)
      syncAccountAdmission.beginChange()
      cancelManualSyncOperations()
      rememberedUnlocks.blockAutomatic()
      unbindSyncLifecycle()
      await syncLifecycle.close()
      await lockAndDrainSync(true)
      plugins.close()
      await agentService.close()
      unsubscribeBuiltInPlugins()
      browser.closeAll()
      htmlPreviewViews.closeAll()
      assetLeases.clear()
      publishEngine.close()
      if (terminalSessionsPromise) {
        ;(await terminalSessionsPromise).close()
      }
      await syncQueue.close()
      await peerActions.catch(() => {})
      await Promise.all([...peers.values()].map((peer) => peer.close()))
      await devices.close()
    },
  }
}
