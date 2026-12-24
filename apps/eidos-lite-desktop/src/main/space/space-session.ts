import { randomUUID, createHash } from "node:crypto"
import { DatabaseSync } from "node:sqlite"
import { runtimeReadTrace } from "../../runtime/read-trace"
import { copySpacePath } from "./copy-space-path"
import type { FileHookEvent, FileHookPlan } from "@eidos.space/plugin-sdk"
import {
  resolvePluginFile,
  writePluginFile,
  renamePluginFile,
} from "./plugin-file-mutations"
import { restoreTextVersion } from "./restore-text-version"
import {
  agentFileMetaSchema,
  planAgentFileMetaPatch,
} from "./agent-file-meta-schema"
import type { XmetaSchema } from "@eidos.space/pite/client"
import type { RestoreTextVersionRequest } from "../../shared/path-history"
import type { SparkFeature } from "../../shared/spark"
import { customSyncOrigin } from "../../shared/sync-encryption"
import { searchSpaceText } from "./text-search"
import {
  readSpaceFilterTree,
  explorerPropertyMatches,
  filterLoadedExplorerEntries,
} from "./filter-files"
import { compileExplorerFileSystemFilter } from "./explorer-file-system-predicates"
import {
  selectExplorerFilesPage,
  type ExplorerFilesPage,
  type ExplorerFilesQuery,
} from "../../shared/explorer-file-list"
import {
  filterExplorerEntries,
  hasExplorerPropertyFilter,
  type ExplorerFileFilter,
} from "../../shared/explorer-file-filter"
import type {
  TextSearchProgress,
  TextSearchOptions,
} from "../../shared/text-search"
import { constants as fsConstants, type BigIntStats } from "node:fs"
import type { SystemClipboardFiles } from "../system-file-clipboard"
import type {
  ClipboardExportLease,
  ClipboardExportRequest,
} from "../clipboard-export-store"
import { createWriteStream } from "node:fs"
import { Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import fs from "node:fs/promises"
import type {
  ExplorerCalendarExecution,
  ExplorerFilterFieldsResult,
} from "../../shared/explorer-calendar"
import path from "node:path"
import type { GraftEncryptedInput } from "../../shared/graft-sdk-contracts"
import { listMarkdownLinkFiles } from "./markdown-link-maintenance"
import {
  MarkdownLinkWorker,
  LocalMarkdownLinkMaintenance,
  type MarkdownLinkMaintenance,
} from "../runtime/markdown-link-worker"
import type {
  MarkdownLinkMove,
  MarkdownLinkBatchResult,
} from "../../shared/markdown-link-batch"
import type {
  EidosFileFieldInfo,
  EidosFileLogicalValue,
  EidosSystemMergeDomainConflict,
  FileEntry,
} from "@eidos.space/eidos-file"

import type {
  EidosFileIssue,
  EidosLiteMarkdownImageAsset,
  EidosLiteMarkdownImageImportRequest,
  EidosLiteMarkdownImageResolution,
  EidosLiteExternalChangeProbe,
  EidosSyncMergeApplyRequest,
  EidosSyncMergeChoice,
  EidosSyncMergeConflictPage,
  EidosSyncMergeContent,
  EidosSyncMergePathFilter,
  EidosSyncMergePathPage,
  EidosSyncMergePlan,
  EidosSyncMergeSqliteDiff,
  EidosSyncMergeSqlitePreview,
  EidosSyncMergeSchemaPlan,
  EidosSyncMergeSchemaChoice,
  RuntimeSystemMetadataMergeOptions,
  EidosSyncMergeSqliteVersion,
  EidosSyncMergeStatus,
  EidosSyncOutcome,
  EidosSyncAction,
  EidosSyncPhase,
  EidosSyncPreflight,
  EidosSyncPreflightApproval,
  GraftTrackedIgnoredPaths,
  GraftSpaceStatus,
  OpenEidosFileResult,
  RuntimeCalls,
  RuntimeMethod,
  RuntimeMutationMethod,
  SpaceSyncHistoryStatus,
  SpaceSnapshot,
  SpacePathsMutationResult,
  SpacePathClipboardSources,
  SpaceIgnoreRules,
  SpacePathMutationResult,
  SpacePathSearchHit,
  SpaceVersionDiff,
  SpaceVersionHistory,
  SpaceVersionPathChange,
  SpaceVersionTextContentDiff,
  SpaceWorkingChangesDiscardRequest,
  SpaceWorkingChangesDiscardResult,
  SpaceTreeEntry,
  TextFilePreviewResult,
  TextFileSaveRequest,
  TextFileSaveResult,
} from "../../shared/contracts"
import type {
  GraftSqliteSnapshotCaptureResult,
  GraftTransferProgress,
} from "../../shared/graft-sdk-contracts"
import {
  EIDOS_LITE_TEXT_PREVIEW_BYTES_MAX,
  EIDOS_LITE_VERSION_TEXT_DIFF_BYTES_MAX,
  RUNTIME_MUTATION_METHODS,
} from "../../shared/contracts"
import { eidosLiteNewFileKind } from "../../shared/new-file"
import type {
  GraftClient,
  GraftIgnoreInspection,
  GraftRepositoryStatus,
} from "../graft/graft-client"
import { isOfficialRemoteUrl } from "../graft/graft-client"
import type { GraftMergePolicy } from "../../shared/graft-merge-contracts"
import {
  normalizeEidosTableDiff,
  readEidosPhysicalSchema,
} from "../graft/eidos-schema-diff"
import {
  classifyEidosFileIssue,
  EidosFileRuntimeError,
} from "../runtime/eidos-file-issue"
import { RuntimePool } from "../runtime/runtime-pool"
import {
  assertSyncPreflightApproval,
  createSyncPreflight,
} from "../sync/sync-preflight"
import { shouldReconcileHostedPush } from "../sync/sync-failure"
import { SpaceOperationGate } from "./operation-gate"
import { SpaceOperationJournal } from "./operation-journal"
import {
  eidosFileAssetDirectory,
  importEidosFileAttachmentData,
  importEidosFileAttachments,
  resolveEidosFileAttachment,
  type EidosFileAttachmentDataSource,
  type ImportedEidosFileAssets,
  type ResolvedEidosFileAsset,
} from "./eidos-file-attachments"
import {
  acquireEidosFileRemoteAsset,
  resolveEidosFileRemoteAsset,
  resolveEidosFileUrlImage,
  type ResolvedEidosFileUrlImage,
} from "./eidos-file-url-images"
import { SpaceRepositoryCoordinator } from "./repository-coordinator"
import {
  assertSpaceRootIdentity,
  canonicalizeSpaceRoot,
  flattenSpaceTree,
  joinSpaceRelativePath,
  listSpaceDirectory,
  listSpaceTree,
  normalizeMutableRelativePath,
  normalizeVersionRelativePath,
  normalizeSpaceEntryName,
  resolveSpaceDirectory,
  resolveSpacePath,
  type CanonicalSpace,
} from "./space-paths"
import { SpacePathIndex } from "./path-search"
import { SpaceWatcher } from "./space-watcher"
import {
  normalizeFileMetadataDirectory,
  SPACE_FILE_METADATA_PATH,
} from "../../shared/file-metadata"
import {
  type SpaceSyncState,
  SpaceSyncStateStore,
  isKnownOfficialSyncRemote,
} from "./sync-state"
import { SpaceSyncConnectionStore } from "./sync-connection"
import { SyncSwitchJournal } from "./sync-switch"
import { detectMediaFileType, issueMediaPreviewUrl } from "./media-file-preview"
import type { ExplorerSummaryRequest } from "../../shared/explorer-summary"
import { readExplorerEidosSummary } from "./explorer-eidos-summary"
import {
  decodeText,
  readTextFilePreview,
  saveTextFile,
} from "./text-file-preview"
import { PluginError } from "@eidos.space/plugin-runtime/rpc"
import type {
  FileStat,
  FileMetaValues,
  FileMetaPatch,
  FileListOptions,
} from "@eidos.space/plugin-sdk"
import type { MediaFilePreviewResult } from "../plugins/document-host"
import {
  generateRemoteRasterThumbnailFromBytes,
  type FileThumbnailProvider,
} from "./file-thumbnails"
import type { EidosLiteThumbnailSize } from "../../shared/contracts"
import type { ExplorerThumbnailRequest } from "../../shared/explorer-media"
import { readExplorerFileThumbnail } from "./explorer-file-thumbnail"
import {
  importMarkdownDocumentFile,
  importMarkdownDocumentImage,
  resolveMarkdownDocumentImage,
  resolveMarkdownDocumentLink,
} from "./markdown-document-assets"
import { readWorkingTextContent } from "./working-text-reader"
import { renameNoReplace } from "./rename-no-replace"

const mutationMethods = new Set<RuntimeMethod>(RUNTIME_MUTATION_METHODS)
const csvOperationControlMethods = new Set<RuntimeMethod>([
  "getCsvOperationProgress",
  "cancelCsvOperation",
])
const EIDOS_DATABASE_SIDECAR_SUFFIXES = ["-wal", "-shm", "-journal"] as const

function normalizedWatcherPath(value: string): string {
  return value.split("\\").join("/").replace(/\/+$/u, "")
}

function eidosDatabasePath(value: string): string | null {
  const normalized = normalizedWatcherPath(value)
  const sidecar = EIDOS_DATABASE_SIDECAR_SUFFIXES.find((suffix) =>
    normalized.toLowerCase().endsWith(`.eidos${suffix}`)
  )
  const databasePath = sidecar
    ? normalized.slice(0, -sidecar.length)
    : normalized
  return databasePath.toLowerCase().endsWith(".eidos") ? databasePath : null
}

function isEidosDatabaseSidecar(value: string): boolean {
  const normalized = normalizedWatcherPath(value).toLowerCase()
  return EIDOS_DATABASE_SIDECAR_SUFFIXES.some((suffix) =>
    normalized.endsWith(`.eidos${suffix}`)
  )
}

let snapshotSequence = 0

async function renameWithRetry(
  sourcePath: string,
  targetPath: string,
  target: string,
  maxRetries = 20,
  initialDelayMs = 50
): Promise<void> {
  let delay = initialDelayMs
  for (let attempt = 0; ; attempt++) {
    try {
      await renameNoReplace(sourcePath, targetPath)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === "EEXIST" || code === "ENOTEMPTY") {
        throw existingPathError(target)
      }
      if (
        attempt < maxRetries &&
        (code === "EBUSY" || code === "EPERM" || code === "EACCES")
      ) {
        await new Promise((resolve) => setTimeout(resolve, delay))
        delay = Math.min(delay * 1.5, 500)
        continue
      }
      throw error
    }
  }
}

function existingPathError(relativePath: string): Error {
  return new Error(`A file or folder already exists at ${relativePath}`)
}

function runtimeResultRevision(value: unknown): number | bigint | null {
  if (!value || typeof value !== "object") return null
  const result = value as Record<string, unknown>
  if (
    typeof result.revision === "number" ||
    typeof result.revision === "bigint"
  ) {
    return result.revision
  }
  const metadata = result.metadata
  if (
    metadata &&
    typeof metadata === "object" &&
    ["number", "bigint"].includes(
      typeof (metadata as Record<string, unknown>).revision
    )
  ) {
    return (metadata as Record<string, number | bigint>).revision
  }
  const snapshot = result.snapshot
  if (!snapshot || typeof snapshot !== "object") return null
  return runtimeResultRevision(snapshot)
}
const versionReadKeys = [
  "version-changes",
  "version-history",
  "file-history",
  "version-diff",
  "version-path-diff",
  "version-tracked-ignored",
  "version-text-diff",
] as const
type VersionReadKey = (typeof versionReadKeys)[number]
type SyncProgressReporter = (phase: EidosSyncPhase, detail: string) => void
type SyncTransferProgressReporter = (progress: GraftTransferProgress) => void
const BACKGROUND_GRAFT_STATUS_DELAY_MS =
  process.env.VITEST || process.env.EIDOS_LITE_SMOKE_RESULT ? 0 : 3_000
const BACKGROUND_GRAFT_IGNORE_DELAY_MS =
  process.env.VITEST || process.env.EIDOS_LITE_SMOKE_RESULT
    ? 0
    : BACKGROUND_GRAFT_STATUS_DELAY_MS + 250
const PENDING_EIDOS_FILE_ASSETS_PER_SESSION_MAX = 10_000
const EIDOS_FILE_METADATA_TABLES = [
  "eidos__features",
  "eidos__fields",
  "eidos__formula_fields",
  "eidos__lookup_fields",
  "eidos__meta",
  "eidos__relation_fields",
  "eidos__tables",
  "eidos__view_row_orders",
  "eidos__views",
] as const
const EIDOS_SYSTEM_MERGE_PROVIDER = "eidos.system-merge-1.0"
const DEFAULT_HOSTED_MERGE_MESSAGE = "Merge Hosted changes"
const EIDOS_SYSTEM_MERGE_CONFLICT_CODES = new Set([
  "identity-collision",
  "name-collision",
  "delete-update",
  "table-rename-conflict",
  "field-rename-conflict",
  "field-conversion-conflict",
  "option-catalog-conflict",
  "dependency-conflict",
  "feature-conflict",
  "unsupported-schema-change",
  "validation-failed",
])
const EIDOS_SYSTEM_MERGE_OBJECT_KINDS = new Set([
  "file",
  "table",
  "field",
  "view",
  "view-row-order",
  "feature",
  "dependency",
])
const EIDOS_SYSTEM_MERGE_RESOLUTION_SCOPES = new Set([
  "object",
  "group",
  "schema",
  "dependency",
])

function semanticDomainConflict(
  value: unknown
): EidosSystemMergeDomainConflict | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const conflict = value as Record<string, unknown>
  const summary = (candidate: unknown) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
      return false
    const value = candidate as Record<string, unknown>
    return (
      ["absent", "present"].includes(String(value.state)) &&
      (value.name === undefined || typeof value.name === "string") &&
      (value.type === undefined || typeof value.type === "string") &&
      (value.changedGroups === undefined ||
        (Array.isArray(value.changedGroups) &&
          value.changedGroups.every((group) => typeof group === "string")))
    )
  }
  if (
    typeof conflict.code !== "string" ||
    !EIDOS_SYSTEM_MERGE_CONFLICT_CODES.has(conflict.code) ||
    typeof conflict.objectKind !== "string" ||
    !EIDOS_SYSTEM_MERGE_OBJECT_KINDS.has(conflict.objectKind) ||
    typeof conflict.objectId !== "string" ||
    typeof conflict.group !== "string" ||
    typeof conflict.message !== "string" ||
    typeof conflict.resolutionScope !== "string" ||
    !EIDOS_SYSTEM_MERGE_RESOLUTION_SCOPES.has(conflict.resolutionScope) ||
    !summary(conflict.base) ||
    !summary(conflict.ours) ||
    !summary(conflict.theirs)
  ) {
    return null
  }
  return conflict as unknown as EidosSystemMergeDomainConflict
}

function repositorySyncState(relation: {
  ahead: number
  behind: number
  sync?: SpaceSyncHistoryStatus
}): SpaceSyncHistoryStatus["state"] {
  if (relation.sync) return relation.sync.state
  if (relation.ahead > 0 && relation.behind > 0) return "diverged"
  if (relation.ahead > 0) return "ahead"
  if (relation.behind > 0) return "behind"
  return "unknown"
}

function pathMatchesWorkingChangeTarget(
  relativePath: string,
  request: SpaceWorkingChangesDiscardRequest
): boolean {
  if (request.target.kind === "all") return true
  if (request.target.kind === "file") {
    return relativePath === request.target.path
  }
  return relativePath.startsWith(`${request.target.path}/`)
}

function workingChangeMatchesTarget(
  change: SpaceVersionPathChange,
  request: SpaceWorkingChangesDiscardRequest
): boolean {
  return (
    pathMatchesWorkingChangeTarget(change.path, request) ||
    (change.previousPath
      ? pathMatchesWorkingChangeTarget(change.previousPath, request)
      : false)
  )
}

function isAddedWorkingChange(change: SpaceVersionPathChange): boolean {
  return ["added", "created", "new", "untracked"].includes(
    change.change.toLowerCase()
  )
}

interface CompletedCheckpoint {
  currentHead: string
  previousStatus: GraftSpaceStatus
}

interface CompletedWorkingChangesDiscard {
  materializedPaths: string[]
  previousStatus: GraftRepositoryStatus
  remainingChanges: SpaceVersionPathChange[]
}

interface RuntimeExternalChangeState extends EidosLiteExternalChangeProbe {
  revision: number | bigint | null
}

const EIDOS_MONOTONIC_TIMESTAMP_TABLES = [
  "eidos__meta",
  "eidos__tables",
  "eidos__fields",
  "eidos__views",
  "eidos__view_row_orders",
] as const

export function resolveMonotonicMergeInstant(
  candidateUnixMs: number,
  inputPaths: readonly string[]
): string {
  let bestMs = Number.isFinite(candidateUnixMs) ? candidateUnixMs : Date.now()
  for (const filePath of inputPaths) {
    let db: DatabaseSync | undefined
    try {
      db = new DatabaseSync(filePath, { readOnly: true })
      for (const table of EIDOS_MONOTONIC_TIMESTAMP_TABLES) {
        try {
          const row = db
            .prepare(`SELECT MAX(updated_at) AS max_updated_at FROM "${table}"`)
            .get() as { max_updated_at?: unknown } | undefined
          if (typeof row?.max_updated_at === "string") {
            const parsed = Date.parse(row.max_updated_at)
            if (Number.isFinite(parsed) && parsed >= bestMs) {
              bestMs = parsed + 1
            }
          }
        } catch {
          // Table may not exist in older or non-Eidos SQLite snapshots.
        }
      }
    } catch {
      // Ignore missing, unreadable, or non-SQLite paths.
    } finally {
      try {
        db?.close()
      } catch {
        // Ignore close errors on read-only inspection handles.
      }
    }
  }
  return new Date(bestMs).toISOString()
}

export class SpaceSession {
  private readonly clipboardIdentitySalt = randomUUID()
  private readonly sparkRuntimePolicies = new Map<
    string,
    { connectionId: string; dataVersion: string; metadata: boolean }
  >()
  readonly runtimePool: RuntimePool
  private readonly markdownLinkWorkers = new Set<MarkdownLinkMaintenance>()
  private readonly closingMarkdownLinkWorkers = new Set<Promise<void>>()
  private idleMarkdownLinkWorker: MarkdownLinkWorker | null = null
  private markdownLinkIdleTimer: ReturnType<typeof setTimeout> | undefined
  readonly gate: SpaceOperationGate
  private readonly watcher: SpaceWatcher
  private readonly pathIndex: SpacePathIndex
  private readonly filteredTreeReads = new Map<
    string,
    Promise<SpaceTreeEntry[]>
  >()
  private readonly explorerListReads = new Map<
    string,
    Promise<SpaceTreeEntry[]>
  >()
  private readonly repository: SpaceRepositoryCoordinator
  private readonly syncState: SpaceSyncStateStore
  private readonly syncConnection: SpaceSyncConnectionStore
  private cloudSyncConnection = false
  private readonly changeListeners = new Set<
    (snapshot: SpaceSnapshot) => void
  >()
  private readonly markdownWatchers = new Set<{
    folder: string
    listener: () => void
    allFiles?: boolean
  }>()
  private readonly fileIssuesByPath = new Map<string, EidosFileIssue>()
  private readonly ignoreInspectionCache = new Map<
    string,
    GraftIgnoreInspection
  >()
  private readonly ignoreReconciliationTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >()
  private readonly backgroundIgnoreKeys = new Set<string>()
  private readonly directoryEntriesCache = new Map<string, SpaceTreeEntry[]>()
  private directoryEpoch = 0
  private readonly directoryReads = new Map<
    string,
    { epoch: number; promise: Promise<void> }
  >()
  private pathMoveInFlight: Promise<SpacePathMutationResult> | null = null
  private readonly moveWatcherPaths = new Set<string>()
  private readonly pendingEidosFileAssets = new Map<
    string,
    Map<string, FileEntry>
  >()
  private readonly runtimeExternalChangeState = new Map<
    string,
    RuntimeExternalChangeState
  >()
  private readonly runtimeSessionByPath = new Map<string, string>()
  private fileMetadataOpen: Promise<OpenEidosFileResult> | null = null
  private catalogScan: Promise<void> | null = null
  private pendingCatalogPaths: Set<string> | null | undefined

  private async closeAndEvictRuntimeSessions(
    source: string
  ): Promise<string[]> {
    const closed = new Set<string>(
      await this.runtimePool.closeSessionsForPath(source)
    )
    const normalized = source.split("\\").join("/").replace(/\/+$/, "")
    const lowerNormalized = normalized.toLowerCase()
    for (const [key, sessionId] of this.runtimeSessionByPath.entries()) {
      const keyNorm = key.split("\\").join("/").replace(/\/+$/, "")
      const lowerKey = keyNorm.toLowerCase()
      if (
        keyNorm === normalized ||
        keyNorm.startsWith(`${normalized}/`) ||
        lowerKey === lowerNormalized ||
        lowerKey.startsWith(`${lowerNormalized}/`)
      ) {
        if (!closed.has(sessionId)) {
          await this.runtimePool.closeSession(sessionId).catch(() => undefined)
          closed.add(sessionId)
        }
        this.runtimeSessionByPath.delete(key)
      }
    }
    for (const id of closed) {
      this.runtimeExternalChangeState.delete(id)
    }
    return [...closed]
  }

  private evictRuntimeSessionByPath(source: string): void {
    const normalized = source.split("\\").join("/").replace(/\/+$/, "")
    const lowerNormalized = normalized.toLowerCase()
    for (const key of this.runtimeSessionByPath.keys()) {
      const keyNorm = key.split("\\").join("/").replace(/\/+$/, "")
      const lowerKey = keyNorm.toLowerCase()
      if (
        keyNorm === normalized ||
        keyNorm.startsWith(`${normalized}/`) ||
        lowerKey === lowerNormalized ||
        lowerKey.startsWith(`${lowerNormalized}/`)
      ) {
        this.runtimeSessionByPath.delete(key)
      }
    }
  }
  private watcherRefreshTail: Promise<void> = Promise.resolve()
  private graftStatusCache: GraftSpaceStatus | null = null
  private lastKnownGraftStatus: GraftSpaceStatus | null = null
  private syncHistoryState: SpaceSyncState | null = null
  private graftStatusEpoch = 0
  private graftStatusRefresh: {
    epoch: number
    authoritative: boolean
    promise: Promise<GraftSpaceStatus>
  } | null = null
  private graftStatusTimer: NodeJS.Timeout | null = null
  private refreshInFlight: Promise<SpaceSnapshot> | null = null
  private closeInFlight: Promise<void> | null = null
  private versioningEnabled = false
  get hasLocalHistory(): boolean {
    return this.versioningEnabled
  }
  private closed = false
  private systemMergeRecovery: Promise<EidosSyncMergeStatus> | null = null
  private systemMergeRecoveryAttempted = false
  get isClosed(): boolean {
    return this.closed || Boolean(this.closeInFlight)
  }
  private textSearch: {
    requestId: string
    controller: AbortController
  } | null = null

  private constructor(
    readonly canonical: CanonicalSpace,
    private readonly graft: GraftClient,
    private readonly stateDirectory: string,
    private readonly workerPath?: string,
    private readonly requireSparkFeature?: (
      feature: SparkFeature
    ) => Promise<void>,
    readonly readOnly = false,
    runtimePool?: RuntimePool
  ) {
    this.runtimePool =
      runtimePool ??
      new RuntimePool(canonical.root, workerPath, undefined, readOnly)
    this.pathIndex = new SpacePathIndex(canonical.root)
    this.repository = new SpaceRepositoryCoordinator()
    this.syncState = new SpaceSyncStateStore(
      stateDirectory,
      graft.syncRemoteOrigin
    )
    this.syncConnection = new SpaceSyncConnectionStore(stateDirectory)
    this.gate = new SpaceOperationGate(
      new SpaceOperationJournal(stateDirectory),
      {
        assertRootIdentity: () => assertSpaceRootIdentity(this.canonical),
        assertWritable: () => this.assertWritable(),
        // Graft may perform maintenance even for a repository inspection. A
        // protected browsing session never opens a source repository.
        assertRepositoryAccess: () => this.assertWritable(),
        closeRuntimes: () => this.runtimePool.closeHandles(),
        validateWorktree: (relativePaths) =>
          this.validateMaterializedWorktree(relativePaths),
        reopenRuntimes: () => this.runtimePool.reopenHandles(),
      },
      this.repository
    )
    this.watcher = new SpaceWatcher(
      canonical.root,
      (relativePaths) => {
        if (this.pathMoveInFlight) {
          this.collectMoveWatcherPaths(relativePaths)
          return
        }
        if (this.closed || this.gate.hasActiveMutations()) return
        this.watcherRefreshTail = this.watcherRefreshTail
          .then(() => this.handleStableWatcherChange(relativePaths))
          .catch(() => undefined)
      },
      150,
      async (relativePaths) => {
        if (this.pathMoveInFlight) return new Set()
        if (this.gate.hasActiveMutations()) return new Set(relativePaths)
        const ignored = await this.inspectIgnores(relativePaths, "background")
        return new Set(
          [...ignored.entries()]
            .filter(([, inspection]) => this.shouldPruneIgnored(inspection))
            .map(([relativePath]) => relativePath)
        )
      }
    )
    this.gate.subscribe(() => {
      this.emitCachedOperationSnapshot()
    })
  }

  static async create(
    root: string,
    userDataDirectory: string,
    options: {
      graft: GraftClient
      workerPath?: string
      requireSparkFeature?: (feature: SparkFeature) => Promise<void>
      readOnly?: boolean
    }
  ): Promise<SpaceSession> {
    const canonical = await canonicalizeSpaceRoot(root, userDataDirectory)
    return this.createCanonical(canonical, userDataDirectory, options)
  }

  static async createCanonical(
    canonical: CanonicalSpace,
    userDataDirectory: string,
    options: {
      graft: GraftClient
      workerPath?: string
      requireSparkFeature?: (feature: SparkFeature) => Promise<void>
      readOnly?: boolean
    },
    runtimePool?: RuntimePool
  ): Promise<SpaceSession> {
    await assertSpaceRootIdentity(canonical)
    const session = new SpaceSession(
      canonical,
      options.graft,
      path.join(userDataDirectory, "spaces", canonical.id),
      options.workerPath,
      options.requireSparkFeature,
      options.readOnly,
      runtimePool
    )
    try {
      if (session.readOnly) {
        session.watcher.start()
        return session
      }
      await session.gate.recoverInterruptedOperation()
      await session.recoverSyncSwitch().catch((error) => {
        console.warn(
          "Sync switch recovery is pending; local files remain available",
          error
        )
      })
      if ((await session.syncConnection.read())?.disconnecting) {
        await session.finishHostedSyncDisconnect().catch((error) => {
          console.warn(
            "Cloud disconnect is pending; local files remain available",
            error
          )
        })
      }
      session.versioningEnabled = await fs
        .stat(path.join(canonical.root, ".graft"))
        .then((stats) => stats.isDirectory())
        .catch(() => false)
      session.syncHistoryState = await session.syncState
        .read()
        .catch(() => null)
      const connection = await session.syncConnection.read()
      session.cloudSyncConnection = Boolean(
        session.syncHistoryState ||
        connection?.provisioning ||
        connection?.disconnecting
      )
      session.watcher.start()
      return session
    } catch (error) {
      await session.close().catch(() => undefined)
      throw error
    }
  }

  onChanged(listener: (snapshot: SpaceSnapshot) => void): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  snapshot(): Promise<SpaceSnapshot> {
    if (this.closed) return Promise.reject(new Error("Space is closed"))
    if (this.pathMoveInFlight)
      return this.pathMoveInFlight.then((result) => result.snapshot)
    if (this.refreshInFlight) return this.refreshInFlight
    this.refreshInFlight = this.readSnapshot(true).finally(() => {
      this.refreshInFlight = null
    })
    return this.refreshInFlight
  }

  async searchPaths(
    query: string,
    limit?: number,
    includeDirectories = false
  ): Promise<SpacePathSearchHit[]> {
    if (this.closed) throw new Error("Space is closed")
    if (!query.trim()) return []
    // Build the recursive index on first search. Restoring the Explorer only
    // needs its visible directories, and changes before this scan are on disk.
    await this.pathIndex.ensureScanned()
    return this.pathIndex.search(query, limit, includeDirectories)
  }

  async filterFiles(
    filter: ExplorerFileFilter,
    directory: string | null,
    respectGitignore = false,
    calendarExecution?: ExplorerCalendarExecution,
    scope?: "loaded"
  ): Promise<SpaceTreeEntry[]> {
    if (this.closed) throw new Error("Space is closed")
    // Do not populate the full-search cache with a partially loaded tree.
    if (scope === "loaded") {
      const key = directory ? normalizeMutableRelativePath(directory) : ""
      if (key) await resolveSpaceDirectory(this.canonical.root, key)
      const entries = this.buildCachedTree(key)
      const visible = respectGitignore
        ? await filterLoadedExplorerEntries(this.canonical.root, key, entries)
        : entries
      return (await this.filterFileEntries(visible, filter, calendarExecution))
        .entries
    }
    const key = JSON.stringify([directory, respectGitignore])
    let read =
      this.explorerListReads.get(key) ?? this.filteredTreeReads.get(key)
    if (!read) {
      read = readSpaceFilterTree(
        this.canonical.root,
        directory,
        respectGitignore
      ).finally(() => {
        if (this.filteredTreeReads.get(key) === read)
          this.filteredTreeReads.delete(key)
      })
      this.filteredTreeReads.set(key, read)
    }
    return (await this.filterFileEntries(await read, filter, calendarExecution))
      .entries
  }

  async listExplorerFiles(
    query: ExplorerFilesQuery
  ): Promise<ExplorerFilesPage> {
    if (this.closed) throw new Error("Space is closed")
    const respectGitignore = query.respectGitignore !== false
    const key = JSON.stringify([query.directory, respectGitignore])
    let read = this.explorerListReads.get(key)
    if (!read) {
      read = (
        this.filteredTreeReads.get(key) ??
        readSpaceFilterTree(
          this.canonical.root,
          query.directory,
          respectGitignore
        )
      ).catch((error: unknown) => {
        if (this.explorerListReads.get(key) === read)
          this.explorerListReads.delete(key)
        throw error
      })
      if (this.explorerListReads.size >= 4) this.explorerListReads.clear()
      this.explorerListReads.set(key, read)
    }
    const filtered = await this.filterFileEntries(
      await read,
      query.filter,
      query.calendarExecution
    )
    return {
      ...selectExplorerFilesPage(filtered.entries, query),
      ...(filtered.referenceInstant
        ? { referenceInstant: filtered.referenceInstant }
        : {}),
    }
  }

  private async filterFileEntries(
    entries: SpaceTreeEntry[],
    filter: ExplorerFileFilter,
    calendarExecution?: ExplorerCalendarExecution
  ): Promise<{ entries: SpaceTreeEntry[]; referenceInstant?: string }> {
    const local = compileExplorerFileSystemFilter(filter, calendarExecution)
    const predicates = local.predicates.size ? local.predicates : undefined
    if (!hasExplorerPropertyFilter(filter))
      return {
        entries: filterExplorerEntries(entries, filter, undefined, predicates),
        ...(local.referenceInstant
          ? { referenceInstant: local.referenceInstant }
          : {}),
      }
    const opened = await this.openExistingFileMetadata()
    if (!opened) throw new Error("File properties are unavailable")
    const table = opened.snapshot.tables.find(
      ({ table }) => table.settings?.vtabModule === "fs_meta"
    )
    if (!table) throw new Error("File properties are unavailable")
    const matches = await explorerPropertyMatches(
      filter,
      table,
      (...args) =>
        this.runtimePool.call(
          opened.sessionId,
          "getPage",
          args,
          calendarExecution
            ? {
                calendarQueryVersion: calendarExecution.calendarQueryVersion,
                calendarWindowVersion: calendarExecution.calendarWindowVersion,
              }
            : undefined
        ),
      calendarExecution && local.referenceInstant
        ? { ...calendarExecution, referenceInstant: local.referenceInstant }
        : calendarExecution
    )
    const referenceInstant = matches.referenceInstant ?? local.referenceInstant
    return {
      entries: filterExplorerEntries(entries, filter, matches, predicates),
      ...(referenceInstant ? { referenceInstant } : {}),
    }
  }

  private async openExistingFileMetadata(): Promise<OpenEidosFileResult | null> {
    const existing = await fs
      .lstat(path.join(this.canonical.root, SPACE_FILE_METADATA_PATH))
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null
        throw error
      })
    // Opening a filter must never create a catalog or request Spark activation.
    return existing ? this.openFileMetadata(null) : null
  }

  async getExplorerFilterFields(): Promise<EidosFileFieldInfo[]>
  async getExplorerFilterFields(consumer: {
    calendarQueryVersion: 2
    calendarWindowVersion?: 1
  }): Promise<ExplorerFilterFieldsResult>
  async getExplorerFilterFields(consumer?: {
    calendarQueryVersion: 2
    calendarWindowVersion?: 1
  }): Promise<EidosFileFieldInfo[] | ExplorerFilterFieldsResult> {
    if (this.closed) throw new Error("Space is closed")
    const opened = await this.openExistingFileMetadata()
    const snapshot =
      opened && consumer
        ? await this.runtimePool.call(
            opened.sessionId,
            "getSnapshot",
            [],
            consumer
          )
        : opened?.snapshot
    const fields =
      snapshot?.tables
        .find(({ table }) => table.settings?.vtabModule === "fs_meta")
        ?.fields.filter(
          (field) =>
            field.settings?.isSystem !== true &&
            field.valueKind !== "system" &&
            !field.isHidden
        ) ?? []
    return consumer
      ? { fields, queryCapabilities: snapshot?.queryCapabilities }
      : fields
  }

  async searchText(
    requestId: string,
    query: string,
    onProgress: (progress: TextSearchProgress) => void,
    options: TextSearchOptions = {}
  ): Promise<TextSearchProgress> {
    if (this.closed || this.closeInFlight) throw new Error("Space is closed")
    this.textSearch?.controller.abort()
    const search = { requestId, controller: new AbortController() }
    this.textSearch = search
    try {
      return await searchSpaceText(
        this.canonical.root,
        requestId,
        query,
        search.controller.signal,
        onProgress,
        undefined,
        options
      )
    } finally {
      if (this.textSearch === search) this.textSearch = null
    }
  }

  cancelTextSearch(requestId: string): void {
    if (this.textSearch?.requestId === requestId)
      this.textSearch.controller.abort()
  }

  async searchMarkdownNotes(
    query: string,
    limit?: number
  ): Promise<SpacePathSearchHit[]> {
    if (this.closed) throw new Error("Space is closed")
    return this.pathIndex.searchMarkdownNotes(query, limit)
  }

  async refresh(): Promise<SpaceSnapshot> {
    return this.freshSnapshotAndEmit(true)
  }

  async refreshExplorer(): Promise<SpaceSnapshot> {
    await this.pathMoveInFlight
    this.prioritizeLocalWork()
    this.explorerListReads.clear()
    const loadedDirectories = [...this.directoryEntriesCache.keys()]
    this.directoryEpoch += 1
    this.directoryEntriesCache.clear()
    await this.reloadDirectoryEntries(loadedDirectories, false)
    const snapshot = await this.readSnapshot(true)
    for (const listener of this.changeListeners) listener(snapshot)
    return snapshot
  }

  async loadDirectory(relativePath: string): Promise<SpaceSnapshot> {
    await this.pathMoveInFlight
    this.prioritizeLocalWork()
    const normalized = normalizeMutableRelativePath(relativePath)
    // Explorer navigation is a local filesystem operation. Ignore filtering is
    // version metadata and must never put Graft on the navigation critical path.
    await this.loadDirectoryEntries(normalized, false)
    // A move may have started while the directory read was waiting on IO.
    await this.pathMoveInFlight
    const snapshot = this.buildSnapshot(
      this.buildCachedTree(),
      this.graftStatusCache ?? this.pendingGraftStatus()
    )
    for (const listener of this.changeListeners) listener(snapshot)
    this.scheduleGraftStatusRefresh()
    return snapshot
  }

  async openEidosFile(relativePath: string): Promise<OpenEidosFileResult> {
    this.assertRuntimeAvailable()
    this.prioritizeLocalWork()
    try {
      if (relativePath !== SPACE_FILE_METADATA_PATH)
        await this.ensureAncestorDirectoriesLoaded(relativePath)
      const opened = await this.runtimePool.open(relativePath)
      this.runtimeSessionByPath.set(relativePath, opened.sessionId)
      await this.rememberRuntimeExternalChangeState(
        opened.sessionId,
        opened.snapshot.metadata.revision
      ).catch(() => {
        this.runtimeExternalChangeState.delete(opened.sessionId)
      })
      this.fileIssuesByPath.delete(relativePath)
      this.invalidateGraftStatusCache()
      this.scheduleGraftStatusRefresh()
      return opened
    } catch (error) {
      const issue =
        error instanceof EidosFileRuntimeError
          ? error.issue
          : classifyEidosFileIssue(relativePath, error)
      this.fileIssuesByPath.set(relativePath, issue)
      this.scheduleGraftStatusRefresh()
      throw new EidosFileRuntimeError(issue, { cause: error })
    }
  }

  async openFileMetadata(
    directory: string | null
  ): Promise<OpenEidosFileResult> {
    this.assertRuntimeAvailable()
    this.prioritizeLocalWork()
    const scope = normalizeFileMetadataDirectory(directory ?? "")
    await resolveSpaceDirectory(this.canonical.root, scope || null)
    if (!this.fileMetadataOpen) {
      this.fileMetadataOpen = this.openSpaceFileMetadata().finally(() => {
        this.fileMetadataOpen = null
      })
    }
    return this.fileMetadataOpen
  }

  private async openSpaceFileMetadata(): Promise<OpenEidosFileResult> {
    const open = async () => {
      const privateDirectory = path.join(this.canonical.root, ".eidos")
      if (!this.readOnly)
        await fs
          .mkdir(privateDirectory)
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error
          })
      const stats = await fs
        .lstat(privateDirectory)
        .catch((error: NodeJS.ErrnoException) => {
          if (this.readOnly && error.code === "ENOENT")
            throw new Error(
              "File metadata is unavailable: this read-only Space has no existing catalog."
            )
          throw error
        })
      if (
        !stats.isDirectory() ||
        stats.isSymbolicLink() ||
        (await fs.realpath(privateDirectory)) !== privateDirectory
      )
        throw new Error(
          "The file metadata directory must be a local folder without symlinks."
        )
      const filePath = path.join(this.canonical.root, SPACE_FILE_METADATA_PATH)
      const existing = await fs
        .lstat(filePath)
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null
          throw error
        })
      if (existing) {
        if (!existing.isFile() || existing.isSymbolicLink())
          throw new Error(
            "The file metadata configuration must be an ordinary file."
          )
        return this.runtimePool.open(SPACE_FILE_METADATA_PATH)
      }
      if (this.readOnly)
        throw new Error(
          "File metadata is unavailable: this read-only Space has no existing catalog."
        )
      await this.requireSparkFeature?.("file-metadata")
      const created = await this.runtimePool.create(
        SPACE_FILE_METADATA_PATH,
        "Files",
        { template: "files-index" }
      )
      this.invalidateGraftStatusCache()
      return created
    }
    const opened = this.readOnly
      ? await this.gate.withRuntimeRead(open)
      : await this.gate.withMutation(open)
    const tables = opened.snapshot.tables.filter(
      ({ table }) => table.settings?.vtabModule === "fs_meta"
    )
    const config = tables[0]?.table.settings?.vtabConfig as
      | { root?: unknown }
      | undefined
    if (tables.length !== 1 || config?.root !== "..")
      throw new Error(
        "The Space file metadata configuration must contain one file table scanning the Space root."
      )
    this.runtimeSessionByPath.set(SPACE_FILE_METADATA_PATH, opened.sessionId)
    this.fileIssuesByPath.delete(SPACE_FILE_METADATA_PATH)
    await this.rememberRuntimeExternalChangeState(
      opened.sessionId,
      opened.snapshot.metadata.revision
    ).catch(() => {
      this.runtimeExternalChangeState.delete(opened.sessionId)
    })
    this.scheduleGraftStatusRefresh()
    return opened
  }

  async previewTextFile(relativePath: string): Promise<TextFilePreviewResult> {
    this.prioritizeLocalWork()
    try {
      return await readTextFilePreview(this.canonical.root, relativePath)
    } finally {
      this.scheduleGraftStatusRefresh()
    }
  }

  async getExplorerFileThumbnail(
    request: ExplorerThumbnailRequest,
    provider?: FileThumbnailProvider
  ): Promise<string | null> {
    if (request.spaceId !== this.canonical.id)
      throw Error("Thumbnail belongs to a different Space")
    await assertSpaceRootIdentity(this.canonical)
    return readExplorerFileThumbnail(this.canonical.root, request, provider)
  }

  async getExplorerEidosSummary(request: ExplorerSummaryRequest) {
    if (request.spaceId !== this.canonical.id)
      throw Error("Summary belongs to a different Space")
    await assertSpaceRootIdentity(this.canonical)
    return readExplorerEidosSummary(this.canonical.root, request, (filePath) =>
      this.runtimePool.explorerSummary(filePath)
    )
  }

  private companionCandidates(safe: string, identifier: string): string[] {
    if (typeof identifier !== "string" || !identifier.trim()) {
      throw new PluginError("INVALID_REQUEST", "Invalid companion identifier")
    }
    if (/[\\/\u0000-\u001f]|\.\./.test(identifier)) {
      throw new PluginError(
        "INVALID_REQUEST",
        "Companion identifier cannot traverse paths"
      )
    }
    const dir = path.dirname(safe)
    const baseName = path.parse(safe).name
    const rootBase = baseName.split(".")[0]!
    const names: string[] = []
    if (identifier.startsWith(".")) {
      names.push(`${baseName}${identifier}`)
      if (rootBase !== baseName) {
        names.push(`${rootBase}${identifier}`)
      }
    } else if (
      identifier.startsWith(`${baseName}.`) ||
      (rootBase !== baseName && identifier.startsWith(`${rootBase}.`))
    ) {
      names.push(identifier)
    } else {
      names.push(`${baseName}.${identifier}`)
      if (rootBase !== baseName) {
        names.push(`${rootBase}.${identifier}`)
      }
    }
    return names.map((name) => (dir === "." ? name : `${dir}/${name}`))
  }

  async previewMediaFile(
    relativePath: string,
    identifier?: string
  ): Promise<MediaFilePreviewResult> {
    this.prioritizeLocalWork()
    const safe = normalizeMutableRelativePath(relativePath)
    const canonicalRoot = await fs.realpath(this.canonical.root)

    let targetRelative = safe
    if (identifier !== undefined) {
      const candidates = this.companionCandidates(safe, identifier)
      let found: string | null = null
      for (const candidateRel of candidates) {
        const candidatePath = resolveSpacePath(canonicalRoot, candidateRel)
        const pathStats = await fs.lstat(candidatePath).catch(() => null)
        if (!pathStats?.isFile() || pathStats.isSymbolicLink()) continue
        const resolved = await fs.realpath(candidatePath).catch(() => null)
        if (resolved !== path.resolve(candidatePath)) continue
        found = candidateRel
        break
      }
      if (!found) {
        throw new PluginError(
          "DOCUMENT_UNAVAILABLE",
          "Media file is unavailable"
        )
      }
      targetRelative = found
    } else if (!detectMediaFileType(safe)) {
      const sidecars = await this.listSidecars(safe)
      const match = sidecars.find(
        (s) => detectMediaFileType(s.path) !== undefined
      )
      if (!match) {
        throw new PluginError(
          "DOCUMENT_UNAVAILABLE",
          "No companion media file found"
        )
      }
      targetRelative = match.path
    }

    const candidate = resolveSpacePath(canonicalRoot, targetRelative)
    const pathStats = await fs.lstat(candidate).catch(() => null)
    if (!pathStats?.isFile() || pathStats.isSymbolicLink()) {
      throw new PluginError("DOCUMENT_UNAVAILABLE", "Media file is unavailable")
    }
    const resolved = await fs.realpath(candidate).catch(() => null)
    if (resolved !== path.resolve(candidate)) {
      throw new PluginError("DOCUMENT_UNAVAILABLE", "Media file is unavailable")
    }
    const mediaType = detectMediaFileType(targetRelative)
    const mimeType = mediaType?.mimeType ?? "application/octet-stream"
    const previewUrl = issueMediaPreviewUrl(
      canonicalRoot,
      targetRelative,
      mimeType
    )
    return {
      path: targetRelative,
      name: path.basename(targetRelative),
      baseName: path.parse(targetRelative).name,
      extension: path.extname(targetRelative),
      mimeType,
      size: pathStats.size,
      previewUrl,
    }
  }

  async readSidecarText(
    relativePath: string,
    extensionOrName: string
  ): Promise<{ text: string; path: string } | null> {
    this.prioritizeLocalWork()
    const safe = normalizeMutableRelativePath(relativePath)
    const candidates = this.companionCandidates(safe, extensionOrName)
    const canonicalRoot = await fs.realpath(this.canonical.root)

    for (const candidateRel of candidates) {
      const candidatePath = resolveSpacePath(canonicalRoot, candidateRel)
      const pathStats = await fs.lstat(candidatePath).catch(() => null)
      if (!pathStats?.isFile() || pathStats.isSymbolicLink()) {
        continue
      }
      const resolved = await fs.realpath(candidatePath).catch(() => null)
      if (resolved !== path.resolve(candidatePath)) {
        continue
      }
      if (pathStats.size > EIDOS_LITE_TEXT_PREVIEW_BYTES_MAX) {
        throw new PluginError("TOO_LARGE", "Sidecar text exceeds limit")
      }
      const buffer = await fs.readFile(candidatePath)
      const decoded = decodeText(buffer, false)
      if (!decoded) {
        throw new PluginError(
          "DOCUMENT_UNAVAILABLE",
          "Sidecar is not an ordinary text file"
        )
      }
      return {
        text: decoded.content,
        path: candidateRel,
      }
    }
    return null
  }

  async listSidecars(
    relativePath: string,
    filterExtensions?: string[]
  ): Promise<
    Array<{ name: string; path: string; extension: string; size: number }>
  > {
    this.prioritizeLocalWork()
    const safe = normalizeMutableRelativePath(relativePath)
    const dir = path.dirname(safe)
    const baseName = path.parse(safe).name
    const rootBase = baseName.split(".")[0]!
    const selfName = path.basename(safe)
    const canonicalRoot = await fs.realpath(this.canonical.root)
    const dirCandidate =
      dir === "." ? canonicalRoot : resolveSpacePath(canonicalRoot, dir)
    const entries = await fs
      .readdir(dirCandidate, { withFileTypes: true })
      .catch(() => [])
    const prefix = `${baseName}.`
    const rootPrefix = `${rootBase}.`
    const results: Array<{
      name: string
      path: string
      extension: string
      size: number
    }> = []
    const allowed = filterExtensions?.map((e) =>
      e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`
    )
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue
      if (entry.name === selfName) continue
      const matchesPrefix =
        entry.name.startsWith(prefix) ||
        (rootBase !== baseName && entry.name.startsWith(rootPrefix))
      if (!matchesPrefix) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (allowed && !allowed.includes(ext)) continue
      const entryRelPath = dir === "." ? entry.name : `${dir}/${entry.name}`
      const stat = await fs
        .stat(path.join(dirCandidate, entry.name))
        .catch(() => null)
      if (stat) {
        results.push({
          name: entry.name,
          path: entryRelPath,
          extension: ext,
          size: stat.size,
        })
      }
    }
    return results
  }

  async readTextFile(requestedPath: string): Promise<string> {
    this.prioritizeLocalWork()
    const preview = await this.previewTextFile(requestedPath)
    if (preview.type !== "text") {
      throw new PluginError(
        "DOCUMENT_UNAVAILABLE",
        "File is not a readable text file"
      )
    }
    if (preview.truncated) {
      throw new PluginError("TOO_LARGE", "File exceeds the 2 MB text limit")
    }
    return preview.content
  }

  async writeTextFile(requestedPath: string, content: string): Promise<void> {
    this.prioritizeLocalWork()
    const relativePath = normalizeMutableRelativePath(requestedPath)
    if (Buffer.byteLength(content) > 2 * 1024 * 1024) {
      throw new PluginError("TOO_LARGE", "Text exceeds the 2 MB limit")
    }
    const parts = relativePath.split("/")
    normalizeSpaceEntryName(parts.pop()!)
    let parent: string | null = null
    for (const part of parts) {
      normalizeSpaceEntryName(part)
      const directory: string = parent ? `${parent}/${part}` : part
      try {
        await resolveSpaceDirectory(this.canonical.root, directory)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        try {
          await this.createFolder(parent, part)
        } catch (createError) {
          try {
            await resolveSpaceDirectory(this.canonical.root, directory)
          } catch {
            throw createError
          }
        }
        await resolveSpaceDirectory(this.canonical.root, directory)
      }
      parent = directory
    }
    await this.gate.withMutation(() =>
      writePluginFile(this.canonical.root, relativePath, content)
    )
    this.noteLocalChange([relativePath])
    this.notifyMarkdownWatchers([relativePath])
    await this.freshSnapshotAndEmit()
  }

  async readBinaryFile(requestedPath: string): Promise<Buffer> {
    this.prioritizeLocalWork()
    const relativePath = normalizeMutableRelativePath(requestedPath)
    const canonicalRoot = await fs.realpath(this.canonical.root)
    const candidate = resolveSpacePath(canonicalRoot, relativePath)
    const stats = await fs.lstat(candidate).catch(() => null)
    if (!stats || stats.isSymbolicLink() || stats.isDirectory()) {
      throw new PluginError("DOCUMENT_UNAVAILABLE", "Cannot read file")
    }
    const resolved = await fs.realpath(candidate).catch(() => null)
    if (resolved !== path.resolve(candidate)) {
      throw new PluginError("PERMISSION_DENIED", "Symlinks are rejected")
    }
    if (stats.size > 16 * 1024 * 1024) {
      throw new PluginError("TOO_LARGE", "Binary file exceeds the 16 MB limit")
    }
    return await fs.readFile(resolved)
  }

  async writeBinaryFile(requestedPath: string, buffer: Buffer): Promise<void> {
    this.prioritizeLocalWork()
    const relativePath = normalizeMutableRelativePath(requestedPath)
    if (buffer.length > 16 * 1024 * 1024) {
      throw new PluginError("TOO_LARGE", "Binary data exceeds the 16 MB limit")
    }
    const parts = relativePath.split("/")
    normalizeSpaceEntryName(parts.pop()!)
    let parent: string | null = null
    for (const part of parts) {
      normalizeSpaceEntryName(part)
      const directory: string = parent ? `${parent}/${part}` : part
      try {
        await resolveSpaceDirectory(this.canonical.root, directory)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        try {
          await this.createFolder(parent, part)
        } catch (createError) {
          try {
            await resolveSpaceDirectory(this.canonical.root, directory)
          } catch {
            throw createError
          }
        }
        await resolveSpaceDirectory(this.canonical.root, directory)
      }
      parent = directory
    }
    await this.gate.withMutation(() =>
      writePluginFile(this.canonical.root, relativePath, buffer)
    )
    this.noteLocalChange([relativePath])
    this.notifyMarkdownWatchers([relativePath])
    await this.freshSnapshotAndEmit()
  }

  async readFileMeta(
    requestedPath: string,
    namespace: string
  ): Promise<FileMetaValues> {
    const relativePath = normalizeMutableRelativePath(requestedPath)
    return this.gate.withRuntimeRead(() =>
      this.runtimePool.filemeta(relativePath, namespace)
    )
  }

  async patchFileMeta(
    requestedPath: string,
    namespace: string,
    patch: FileMetaPatch
  ): Promise<FileMetaValues> {
    await this.requireSparkFeature?.("file-metadata")
    this.prioritizeLocalWork()
    const relativePath = normalizeMutableRelativePath(requestedPath)
    const result = await this.gate.withMutation(() =>
      this.runtimePool.filemeta(relativePath, namespace, patch)
    )
    this.noteLocalChange([relativePath])
    this.notifyMarkdownWatchers([relativePath])
    await this.freshSnapshotAndEmit()
    return result
  }

  /**
   * Schema of the Space's existing fs_meta catalog for native agent tools.
   * Never creates a catalog and never requires Spark; an absent catalog
   * reports `configured: false` (single-file reads stay available, writes
   * are refused by `patchAgentFileMeta`).
   */
  async getAgentFileMetaSchema(): Promise<XmetaSchema> {
    if (this.closed) throw new Error("Space is closed")
    const opened = await this.openExistingFileMetadata()
    const table = opened?.snapshot.tables.find(
      ({ table }) => table.settings?.vtabModule === "fs_meta"
    )
    if (!opened || !table) return { configured: false, fields: [] }
    return agentFileMetaSchema(table.fields)
  }

  /**
   * Schema-aware file-metadata write for native agent tools. The patch is
   * planned against the existing fs_meta schema (storage keys only) and
   * applied through the canonical Runtime `updateRow`, so values stay
   * interchangeable with the file-properties panel. Spark and read-only
   * checks run through the session; `isCurrent` is re-checked after every
   * await that precedes the write.
   */
  async patchAgentFileMeta(
    requestedPath: string,
    patch: FileMetaPatch,
    isCurrent: () => boolean
  ): Promise<FileMetaValues> {
    const relativePath = normalizeMutableRelativePath(requestedPath)
    this.assertWritable()
    const opened = await this.openExistingFileMetadata()
    if (!isCurrent()) throw new Error("PERMISSION_DENIED: Access disabled")
    this.assertWritable()
    const table = opened?.snapshot.tables.find(
      ({ table }) => table.settings?.vtabModule === "fs_meta"
    )
    if (!opened || !table) {
      throw new Error(
        "INVALID_REQUEST: File metadata is not configured for this Space"
      )
    }
    const plan = planAgentFileMetaPatch(table.fields, patch)
    const tableId = table.table.id
    const row = await this.callRuntime(opened.sessionId, "getRow", [
      tableId,
      relativePath,
    ])
    if (!row) throw new Error(`File does not exist: ${relativePath}`)
    if (!isCurrent()) throw new Error("PERMISSION_DENIED: Access disabled")
    this.assertWritable()
    const changes: Record<string, EidosFileLogicalValue> = {}
    for (const update of plan.updates)
      changes[update.fieldId] = update.value as EidosFileLogicalValue
    for (const fieldId of plan.removes) changes[fieldId] = null
    const expectedRevision = String(opened.snapshot.metadata.revision)
    const expectedFileId = opened.snapshot.metadata.fileId
    await this.callRuntime(
      opened.sessionId,
      "updateRow",
      [tableId, relativePath, changes],
      undefined,
      (revision, fileId) => {
        if (!isCurrent()) throw new Error("PERMISSION_DENIED: Access disabled")
        this.assertWritable()
        if (revision !== expectedRevision || fileId !== expectedFileId)
          throw new Error(
            "INVALID_REQUEST: File metadata changed; read the schema again before writing"
          )
      }
    )
    this.noteLocalChange([relativePath])
    this.notifyMarkdownWatchers([relativePath])
    await this.freshSnapshotAndEmit()
    return this.readFileMeta(relativePath, "space.eidos.meta")
  }

  async deleteFile(requestedPath: string): Promise<void> {
    this.prioritizeLocalWork()
    const relativePath = normalizeMutableRelativePath(requestedPath)
    await this.gate.withMutation(async () => {
      const { stats } = await resolvePluginFile(
        this.canonical.root,
        relativePath
      )
      if (!stats) return
      await this.closeAndEvictRuntimeSessions(relativePath)
      const { fullPath } = await resolvePluginFile(
        this.canonical.root,
        relativePath
      )
      await fs.unlink(fullPath)
    })
    this.noteLocalChange([relativePath])
    this.notifyMarkdownWatchers([relativePath])
    await this.freshSnapshotAndEmit()
  }

  async renameFile(oldPath: string, newPath: string): Promise<void> {
    this.prioritizeLocalWork()
    const source = normalizeMutableRelativePath(oldPath)
    const target = normalizeMutableRelativePath(newPath)
    const { stats } = await resolvePluginFile(this.canonical.root, source)
    if (!stats)
      throw new PluginError(
        "DOCUMENT_UNAVAILABLE",
        "Source file does not exist"
      )
    if (source === target) return
    const targetParts = target.split("/")
    normalizeSpaceEntryName(targetParts.pop()!)
    let parent: string | null = null
    for (const part of targetParts) {
      normalizeSpaceEntryName(part)
      const directory: string = parent ? `${parent}/${part}` : part
      try {
        await resolveSpaceDirectory(this.canonical.root, directory)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        try {
          await this.createFolder(parent, part)
        } catch (createError) {
          try {
            await resolveSpaceDirectory(this.canonical.root, directory)
          } catch {
            throw createError
          }
        }
        await resolveSpaceDirectory(this.canonical.root, directory)
      }
      parent = directory
    }
    await this.gate.withMutation(async () => {
      await this.closeAndEvictRuntimeSessions(source)
      await renamePluginFile(this.canonical.root, source, target)
    })
    this.noteLocalChange([source, target])
    this.notifyMarkdownWatchers([source, target])
    await this.freshSnapshotAndEmit()
  }

  async statFile(
    requestedPath: string
  ): Promise<(FileStat & { createdAtMs: number }) | null> {
    this.prioritizeLocalWork()
    const relativePath = normalizeMutableRelativePath(requestedPath)
    const canonicalRoot = await fs.realpath(this.canonical.root)
    const candidate = resolveSpacePath(canonicalRoot, relativePath)
    const stats = await fs.lstat(candidate).catch(() => null)
    if (!stats || stats.isSymbolicLink()) return null
    const resolved = await fs.realpath(candidate).catch(() => null)
    if (resolved !== path.resolve(candidate)) return null
    return {
      path: relativePath,
      name: path.basename(relativePath),
      extension: path.extname(relativePath).toLowerCase(),
      size: stats.size,
      isDirectory: stats.isDirectory(),
      createdAtMs: stats.birthtimeMs,
      modifiedAtMs: stats.mtimeMs,
    }
  }

  async listFiles(
    requestedFolder: string,
    options?: FileListOptions
  ): Promise<FileStat[]> {
    this.prioritizeLocalWork()
    const folder = requestedFolder
      ? normalizeMutableRelativePath(requestedFolder)
      : ""
    const results: FileStat[] = []
    const pending = [folder]
    const allowed = options?.extensions?.map((e) =>
      e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`
    )
    for (let cursor = 0; cursor < pending.length; cursor++) {
      if (cursor >= 2048) break
      const directory = pending[cursor]!
      let entries: SpaceTreeEntry[]
      try {
        entries = await listSpaceDirectory(
          this.canonical.root,
          directory || null,
          { maxEntries: 100_000 }
        )
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
        break
      }
      for (const entry of entries) {
        if (entry.kind === "directory") {
          if (options?.recursive !== false) pending.push(entry.relativePath)
          if (options?.includeDirectories)
            results.push({
              path: entry.relativePath,
              name: entry.name,
              extension: "",
              size: 0,
              isDirectory: true,
              modifiedAtMs: entry.modifiedAtMs,
            })
        } else {
          const ext = path.extname(entry.name).toLowerCase()
          if (allowed && !allowed.includes(ext)) continue
          results.push({
            path: entry.relativePath,
            name: entry.name,
            extension: ext,
            size: entry.size,
            isDirectory: false,
            modifiedAtMs: entry.modifiedAtMs,
          })
        }
        if (results.length >= 20_000) break
      }
      if (results.length >= 20_000) break
    }
    return results.sort((a, b) => a.path.localeCompare(b.path))
  }

  watchFiles(folder: string, listener: () => void): { dispose(): void } {
    const safe = folder ? normalizeMutableRelativePath(folder) : ""
    const watcher = { folder: safe, listener, allFiles: true }
    if (this.closed) throw new Error("Space is closed")
    this.markdownWatchers.add(watcher)
    return { dispose: () => this.markdownWatchers.delete(watcher) }
  }

  async saveTextFile(
    request: TextFileSaveRequest,
    source: "local" | "plugin" = "local",
    beforeMutation?: () => void
  ): Promise<TextFileSaveResult> {
    this.prioritizeLocalWork()
    let previousText: string | undefined
    const result = await this.gate.withMutation(async () => {
      if (this.fileHookRunner && source === "local") {
        const previous = await readTextFilePreview(
          this.canonical.root,
          request.relativePath
        )
        if (previous.type === "text" && !previous.truncated)
          previousText = previous.content
      }
      beforeMutation?.()
      return saveTextFile(this.canonical.root, request)
    })
    if (result.status === "saved") {
      this.noteLocalChange([request.relativePath])
      this.notifyMarkdownWatchers([request.relativePath])
      await this.freshSnapshotAndEmit()
      const file =
        source === "local"
          ? await this.runFileHook("document.saved", result.file, {
              previousText,
            })
          : null
      if (file) return { status: "saved", file }
    } else {
      this.scheduleGraftStatusRefresh()
    }
    return result
  }

  fileHookRunner?: (event: FileHookEvent) => Promise<FileHookPlan | null>

  private async runFileHook(
    type: FileHookEvent["type"],
    file: Extract<TextFilePreviewResult, { type: "text" }>,
    extra: Pick<FileHookEvent, "previousPath" | "previousText"> = {}
  ) {
    if (!this.fileHookRunner || file.truncated) return null
    try {
      const plan = await this.fileHookRunner({
        type,
        source: "local",
        operationId: randomUUID(),
        path: file.relativePath,
        document: { text: file.content, version: file.revision },
        ...extra,
      })
      if (!plan || this.closed) return null
      const source = file.relativePath
      const parent = path.posix.dirname(source)
      const target = plan.name
        ? joinSpaceRelativePath(
            parent === "." ? null : parent,
            normalizeSpaceEntryName(plan.name)
          )
        : source
      let linkedPaths: string[] = []
      const applied = await this.gate.withMutation(async () => {
        const current = await readTextFilePreview(this.canonical.root, source)
        if (current.type !== "text" || current.revision !== file.revision)
          return null
        if (target !== source)
          await this.requireMissingRenameTarget(source, target)
        const maintenance =
          target === source ? null : await this.prepareMarkdownLinkMaintenance()
        try {
          if (plan.text !== undefined) {
            const saved = await saveTextFile(this.canonical.root, {
              relativePath: source,
              content: plan.text,
              expectedRevision: file.revision,
            })
            if (saved.status !== "saved") return null
          }
          if (target !== source) {
            await renameWithRetry(
              this.resolveUserPath(source),
              this.resolveUserPath(target),
              target
            )
            const links = await this.applyMarkdownLinkMaintenance(maintenance, [
              { source, relativePath: target },
            ])
            linkedPaths = links.updatedPaths
          }
          const next = await readTextFilePreview(this.canonical.root, target)
          return next.type === "text" ? next : null
        } finally {
          await this.disposeMarkdownLinkMaintenance(maintenance)
        }
      })
      if (applied) {
        this.noteLocalChange([source, target, ...linkedPaths])
        if (target !== source) this.recordPathMoveInBackground(source, target)
        this.notifyMarkdownWatchers([source, target, ...linkedPaths])
        await this.freshSnapshotAndEmit()
      }
      return applied
    } catch (error) {
      // A plugin failure must never turn a successful ordinary save into a failed save.
      console.warn("eidos file hook skipped", error)
      return null
    }
  }

  async importMarkdownImage(
    request: EidosLiteMarkdownImageImportRequest
  ): Promise<EidosLiteMarkdownImageAsset> {
    this.prioritizeLocalWork()
    const result = await this.gate.withMutation(() =>
      importMarkdownDocumentImage(this.canonical.root, request)
    )
    this.noteLocalChange([result.relativePath])
    await this.freshSnapshotAndEmit()
    return result
  }

  async importMarkdownFile(
    request: EidosLiteMarkdownImageImportRequest
  ): Promise<EidosLiteMarkdownImageAsset> {
    this.prioritizeLocalWork()
    const result = await this.gate.withMutation(() =>
      importMarkdownDocumentFile(this.canonical.root, request)
    )
    this.noteLocalChange([result.relativePath])
    await this.freshSnapshotAndEmit()
    return result
  }

  async resolveMarkdownImage(
    relativePath: string,
    markdownUrl: string
  ): Promise<EidosLiteMarkdownImageResolution | null> {
    this.prioritizeLocalWork()
    try {
      return await this.gate.withRuntimeRead(() =>
        resolveMarkdownDocumentImage(
          this.canonical.root,
          relativePath,
          markdownUrl
        )
      )
    } finally {
      this.scheduleGraftStatusRefresh()
    }
  }

  async resolveMarkdownLink(
    owner: string,
    href: string
  ): Promise<SpaceTreeEntry | null> {
    return this.gate.withRuntimeRead(() =>
      resolveMarkdownDocumentLink(this.canonical.root, owner, href)
    )
  }

  async openMarkdownLink(
    owner: string,
    href: string,
    activate: (relativePath: string) => Promise<void>
  ): Promise<void> {
    return this.gate.withRuntimeRead(async () => {
      const entry = await resolveMarkdownDocumentLink(
        this.canonical.root,
        owner,
        href
      )
      if (!entry) throw new Error("Markdown link target is unavailable")
      await activate(entry.relativePath)
    })
  }

  async inspectEidosFileIssue(
    relativePath: string
  ): Promise<EidosFileIssue | null> {
    const remembered = this.fileIssuesByPath.get(relativePath)
    if (remembered) return remembered
    return this.runtimePool.inspectPath(relativePath)
  }

  async createEidosFile(
    parentRelativePath: string | null,
    requestedName: string,
    template?: "blank" | "files-index",
    contentFieldName?: string
  ): Promise<SpacePathMutationResult> {
    this.prioritizeLocalWork()
    if (template === "files-index") {
      await this.openFileMetadata(parentRelativePath)
      return {
        snapshot: await this.freshSnapshotAndEmit(),
        relativePath: SPACE_FILE_METADATA_PATH,
        invalidatedSessionIds: [],
      }
    }
    const safeName = normalizeSpaceEntryName(requestedName)
    const requestedFileName = safeName.toLowerCase().endsWith(".eidos")
      ? safeName
      : `${safeName}.eidos`
    const name = requestedFileName
    const relativePath = joinSpaceRelativePath(parentRelativePath, name)
    await resolveSpaceDirectory(this.canonical.root, parentRelativePath)
    await this.requireMissingPath(relativePath)
    const created = await this.gate.withMutation(async () => {
      // Recheck inside the mutation gate so concurrent creates cannot overwrite.
      await this.requireMissingPath(relativePath)
      return await this.runtimePool.create(
        relativePath,
        path.basename(name, ".eidos"),
        {
          template: "blank",
          contentFieldName,
        }
      )
    })
    this.runtimeSessionByPath.set(relativePath, created.sessionId)
    await this.rememberRuntimeExternalChangeState(
      created.sessionId,
      created.snapshot.metadata.revision
    ).catch(() => {
      this.runtimeExternalChangeState.delete(created.sessionId)
    })
    this.fileIssuesByPath.delete(relativePath)
    this.noteLocalChange([relativePath])
    return {
      snapshot: await this.freshSnapshotAndEmit(),
      relativePath,
      invalidatedSessionIds: [],
    }
  }

  async createTextFile(
    parentRelativePath: string | null,
    requestedName: string,
    content = ""
  ): Promise<SpacePathMutationResult> {
    this.prioritizeLocalWork()
    const name = normalizeSpaceEntryName(requestedName)
    if (eidosLiteNewFileKind(name) !== "text") {
      throw new Error("Text files cannot use the .eidos extension")
    }
    const relativePath = joinSpaceRelativePath(parentRelativePath, name)
    await resolveSpaceDirectory(this.canonical.root, parentRelativePath)
    await this.requireMissingPath(relativePath)
    await this.gate.withMutation(() =>
      fs.writeFile(this.resolveUserPath(relativePath), content, {
        encoding: "utf8",
        flag: "wx",
      })
    )
    this.noteLocalChange([relativePath])
    this.notifyMarkdownWatchers([relativePath])
    return {
      snapshot: await this.freshSnapshotAndEmit(),
      relativePath,
      invalidatedSessionIds: [],
    }
  }

  async createFolder(
    parentRelativePath: string | null,
    requestedName: string
  ): Promise<SpacePathMutationResult> {
    this.prioritizeLocalWork()
    const name = normalizeSpaceEntryName(requestedName)
    const relativePath = joinSpaceRelativePath(parentRelativePath, name)
    await resolveSpaceDirectory(this.canonical.root, parentRelativePath)
    await this.requireMissingPath(relativePath)
    await this.gate.withMutation(() =>
      fs.mkdir(this.resolveUserPath(relativePath))
    )
    this.noteLocalChange([relativePath])
    this.notifyMarkdownWatchers([relativePath])
    return {
      snapshot: await this.freshSnapshotAndEmit(),
      relativePath,
      invalidatedSessionIds: [],
    }
  }

  async openOrCreateMarkdownFile(
    requestedPath: string
  ): Promise<{ path: string; created: boolean }> {
    const relativePath = normalizeMutableRelativePath(requestedPath)
    if (!relativePath.toLowerCase().endsWith(".md"))
      throw new Error("Only Markdown files can be opened or created")
    const parts = relativePath.split("/")
    const name = normalizeSpaceEntryName(parts.pop()!)
    let parent: string | null = null
    for (const part of parts) {
      normalizeSpaceEntryName(part)
      const directory: string = parent ? `${parent}/${part}` : part
      try {
        await resolveSpaceDirectory(this.canonical.root, directory)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        try {
          await this.createFolder(parent, part)
        } catch (createError) {
          // Another invocation may have created the folder; revalidate it.
          try {
            await resolveSpaceDirectory(this.canonical.root, directory)
          } catch {
            throw createError
          }
        }
        await resolveSpaceDirectory(this.canonical.root, directory)
      }
      parent = directory
    }
    try {
      await this.previewTextFile(relativePath)
      return { path: relativePath, created: false }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    try {
      await this.createTextFile(parent, name)
      return { path: relativePath, created: true }
    } catch (error) {
      // A concurrent action can win the exclusive create; never overwrite it.
      try {
        await this.previewTextFile(relativePath)
      } catch {
        throw error
      }
      return { path: relativePath, created: false }
    }
  }

  async listMarkdownFiles(
    requestedFolder: string
  ): Promise<{ paths: string[]; truncated: boolean }> {
    const folder = requestedFolder
      ? normalizeMutableRelativePath(requestedFolder)
      : ""
    const paths: string[] = []
    const pending = [folder]
    for (let cursor = 0; cursor < pending.length; cursor++) {
      if (cursor >= 2048) return { paths: paths.sort(), truncated: true }
      const directory = pending[cursor]!
      let entries: SpaceTreeEntry[]
      try {
        entries = await listSpaceDirectory(
          this.canonical.root,
          directory || null,
          { maxEntries: 100_000 }
        )
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
        if (
          error instanceof Error &&
          error.message.startsWith("Space directory contains more than ")
        )
          return { paths: paths.sort(), truncated: true }
        throw error
      }
      for (const entry of entries) {
        if (entry.kind === "directory") {
          pending.push(entry.relativePath)
        } else if (
          entry.kind === "file" &&
          entry.name.toLowerCase().endsWith(".md")
        ) {
          paths.push(entry.relativePath)
          if (paths.length >= 20_000)
            return { paths: paths.sort(), truncated: true }
        }
      }
    }
    return { paths: paths.sort(), truncated: false }
  }

  watchMarkdownFiles(
    folder: string,
    listener: () => void
  ): { dispose(): void } {
    const safe = folder ? normalizeMutableRelativePath(folder) : ""
    const watcher = { folder: safe, listener }
    if (this.closed) throw new Error("Space is closed")
    this.markdownWatchers.add(watcher)
    return { dispose: () => this.markdownWatchers.delete(watcher) }
  }

  private notifyMarkdownWatchers(paths: readonly string[]): void {
    if (this.closed || this.markdownWatchers.size === 0) return
    const changes = paths.map(normalizedWatcherPath)
    for (const { folder, listener, allFiles } of this.markdownWatchers) {
      if (
        changes.length > 0 &&
        !changes.some((changed) => {
          const inFolder =
            !folder || changed === folder || changed.startsWith(`${folder}/`)
          const ancestor = !!folder && folder.startsWith(`${changed}/`)
          return (
            ancestor ||
            (inFolder &&
              (allFiles ||
                changed.toLowerCase().endsWith(".md") ||
                changed === folder ||
                !path.posix.extname(changed)))
          )
        })
      )
        continue
      try {
        listener()
      } catch {
        // A plugin observer must not interrupt Space watcher processing.
      }
    }
  }

  async countMarkdownLines(
    paths: string[]
  ): Promise<Array<{ path: string; lines: number | null }>> {
    const counts: Array<{ path: string; lines: number | null }> = paths.map(
      (path) => ({ path, lines: null })
    )
    let cursor = 0
    await Promise.all(
      Array.from({ length: Math.min(8, paths.length) }, async () => {
        while (cursor < paths.length) {
          const index = cursor++
          const path = paths[index]!
          try {
            const preview = await this.previewTextFile(path)
            if (preview.type === "text" && !preview.truncated)
              counts[index]!.lines = preview.content
                .split(/\r\n|\r|\n/)
                .filter((line) => line.trim().length > 0).length
          } catch {
            // A file may disappear between listing and counting. Its count is unknown.
          }
        }
      })
    )
    return counts
  }

  private async prepareMarkdownLinkMaintenance(): Promise<MarkdownLinkMaintenance | null> {
    const files = await listMarkdownLinkFiles(
      this.canonical.root,
      this.graftSessionOpen()
        ? {
            ignoredPaths: async (paths) => {
              const ignored = await this.inspectIgnores(paths)
              return new Set(
                [...ignored.entries()]
                  .filter(([, entry]) => this.shouldPruneIgnored(entry))
                  .map(([relativePath]) => relativePath)
              )
            },
          }
        : {}
    )
    const owners = files.filter(
      (file) =>
        !file.relativePath
          .split("/")
          .some((part) =>
            [".eidos", ".graft", ".git"].includes(part.toLowerCase())
          ) &&
        (file.kind === "eidos" || /\.(?:md|markdown)$/iu.test(file.name))
    )
    if (!owners.length) return null
    let worker: MarkdownLinkMaintenance
    if (owners.some((file) => file.kind === "eidos")) {
      clearTimeout(this.markdownLinkIdleTimer)
      this.markdownLinkIdleTimer = undefined
      const idle = this.idleMarkdownLinkWorker
      this.idleMarkdownLinkWorker = null
      if (idle?.reusable) worker = idle
      else {
        await idle?.dispose()
        worker = new MarkdownLinkWorker(this.workerPath)
      }
    } else worker = new LocalMarkdownLinkMaintenance()
    this.markdownLinkWorkers.add(worker)
    try {
      await worker.prepare(this.canonical.root, files)
      return worker
    } catch (error) {
      await this.disposeMarkdownLinkMaintenance(worker)
      throw error
    }
  }

  private async disposeMarkdownLinkMaintenance(
    worker: MarkdownLinkMaintenance | null
  ): Promise<void> {
    if (!worker) return
    this.markdownLinkWorkers.delete(worker)
    // Reuse only the process for a short burst of operations. Every batch still
    // takes a fresh snapshot; no document graph or database handle stays open.
    if (
      worker instanceof MarkdownLinkWorker &&
      worker.reusable &&
      !this.closed
    ) {
      this.idleMarkdownLinkWorker = worker
      this.markdownLinkIdleTimer = setTimeout(() => {
        if (this.idleMarkdownLinkWorker !== worker) return
        this.idleMarkdownLinkWorker = null
        this.markdownLinkIdleTimer = undefined
        void this.closeMarkdownLinkWorker(worker)
      }, 5000)
      this.markdownLinkIdleTimer.unref()
      return
    }
    await this.closeMarkdownLinkWorker(worker)
  }

  private closeMarkdownLinkWorker(
    worker: MarkdownLinkMaintenance
  ): Promise<void> {
    const closing = worker
      .dispose()
      .catch((error) =>
        console.warn("Could not close Markdown link maintenance", error)
      )
    this.closingMarkdownLinkWorkers.add(closing)
    void closing.then(() => this.closingMarkdownLinkWorkers.delete(closing))
    return closing
  }

  private async applyMarkdownLinkMaintenance(
    worker: MarkdownLinkMaintenance | null,
    moves: MarkdownLinkMove[]
  ): Promise<MarkdownLinkBatchResult> {
    if (!worker || !moves.some((move) => move.source !== move.relativePath))
      return { updatedPaths: [], skippedPaths: [] }
    let result: MarkdownLinkBatchResult
    try {
      result = await worker.apply(moves)
    } catch (error) {
      console.warn("Could not complete Markdown link maintenance", error)
      result = worker.skipped(moves)
    }
    // A private writer must refresh already-resident UI sources without opening
    // other databases or changing the UI pool's residency set.
    const contentPaths = [
      ...new Set([...result.updatedPaths, ...result.skippedPaths]),
    ].filter((path) => /\.eidos$/iu.test(path))
    if (!contentPaths.length) return result
    const resident = new Set(this.runtimePool.residentRelativePaths())
    for (const path of contentPaths) {
      const sessionId = this.runtimeSessionByPath.get(path)
      if (!sessionId || !resident.has(path)) continue
      try {
        await this.runtimePool.call(sessionId, "getSnapshot", [])
      } catch (error) {
        console.warn("Could not refresh Content after a file move", error)
      }
    }
    return result
  }

  async renamePath(
    relativePath: string,
    requestedName: string
  ): Promise<SpacePathMutationResult> {
    this.prioritizeLocalWork()
    const source = normalizeMutableRelativePath(relativePath)
    const renamedEntry = await fs.lstat(this.resolveUserPath(source))
    const name = normalizeSpaceEntryName(requestedName)
    if (
      path.extname(source).toLowerCase() === ".eidos" &&
      path.extname(name).toLowerCase() !== ".eidos"
    ) {
      throw new Error("An Eidos File must keep its .eidos extension")
    }
    const parent = path.posix.dirname(source)
    const target = joinSpaceRelativePath(parent === "." ? null : parent, name)
    if (target === source) {
      return {
        snapshot: await this.snapshot(),
        relativePath: source,
        invalidatedSessionIds: [],
      }
    }
    await resolveSpaceDirectory(
      this.canonical.root,
      parent === "." ? null : parent
    )
    await this.requireMissingRenameTarget(source, target)
    let invalidatedSessionIds: string[] = []
    let markdownLinks: SpacePathMutationResult["markdownLinks"]
    await this.gate.withMutation(async () => {
      const maintenance = await this.prepareMarkdownLinkMaintenance()
      try {
        // A conflict found during the scan can be reported without closing
        // an open editor. The system rename still checks again atomically.
        await this.requireMissingRenameTarget(source, target)
        invalidatedSessionIds = await this.closeAndEvictRuntimeSessions(source)
        await renameWithRetry(
          this.resolveUserPath(source),
          this.resolveUserPath(target),
          target
        )
        markdownLinks = await this.applyMarkdownLinkMaintenance(maintenance, [
          { source, relativePath: target },
        ])
      } finally {
        await this.disposeMarkdownLinkMaintenance(maintenance)
      }
    })
    this.noteLocalChange(
      renamedEntry.isDirectory()
        ? undefined
        : [source, target, ...(markdownLinks?.updatedPaths ?? [])]
    )
    this.recordPathMoveInBackground(source, target)
    this.notifyMarkdownWatchers([
      source,
      target,
      ...(markdownLinks?.updatedPaths ?? []),
    ])
    let finalPath = target
    if (this.fileHookRunner && !/\.eidos$/i.test(target)) {
      const file = await this.previewTextFile(target)
      if (file.type === "text") {
        const hooked = await this.runFileHook("file.renamed", file, {
          previousPath: source,
        })
        if (hooked) finalPath = hooked.relativePath
      }
    }
    return {
      snapshot: await this.freshSnapshotAndEmit(),
      relativePath: finalPath,
      invalidatedSessionIds,
      markdownLinks,
    }
  }

  async movePath(
    relativePath: string,
    targetDirectory: string | null
  ): Promise<SpacePathMutationResult> {
    const result = await this.movePaths([relativePath], targetDirectory)
    if (result.failure) throw new Error(result.failure.message)
    return { ...result, relativePath: result.moves[0]?.relativePath }
  }

  movePaths(
    relativePaths: string[],
    targetDirectory: string | null,
    clipboard?: SpacePathClipboardSources
  ): Promise<SpacePathsMutationResult> {
    return this.runPathMutation(() =>
      this.performPathMoves(relativePaths, targetDirectory, clipboard)
    )
  }

  private runPathMutation<T extends SpacePathMutationResult>(
    start: () => Promise<T>
  ): Promise<T> {
    if (this.pathMoveInFlight)
      return Promise.reject(
        new Error("A file operation is already in progress")
      )
    const operation = start()
    this.pathMoveInFlight = operation
    void operation
      .finally(() => {
        this.pathMoveInFlight = null
        if (this.moveWatcherPaths.size) {
          const paths = [...this.moveWatcherPaths]
          this.moveWatcherPaths.clear()
          this.watcherRefreshTail = this.watcherRefreshTail
            .then(() => this.handleStableWatcherChange(paths))
            .catch(() => undefined)
        }
      })
      .catch(() => undefined)
    return operation
  }

  private collectMoveWatcherPaths(paths: readonly string[]): void {
    for (const value of paths.length ? paths : [""])
      this.moveWatcherPaths.add(value)
  }

  private async performPathMoves(
    relativePaths: string[],
    targetDirectory: string | null,
    clipboard?: SpacePathClipboardSources
  ): Promise<SpacePathsMutationResult> {
    this.prioritizeLocalWork()
    // Install the batch fence before the first async work. Do not wait for a
    // watcher read that may itself be waiting for this batch's final snapshot.
    await Promise.resolve()
    const initiallyLoaded = [...this.directoryEntriesCache.keys()]
    const moves: SpacePathsMutationResult["moves"] = []
    const invalidatedSessionIds = new Set<string>()
    const updatedPaths = new Set<string>()
    const skippedPaths = new Set<string>()
    let failure: SpacePathsMutationResult["failure"]
    let attempted = 0
    await this.gate.withMutation(async () => {
      let maintenance: MarkdownLinkMaintenance | null = null
      let captured = false
      try {
        for (const relativePath of relativePaths) {
          attempted += 1
          try {
            const source = normalizeMutableRelativePath(relativePath)
            await this.validateClipboardSource(clipboard, source)
            const parent = path.posix.dirname(source)
            await resolveSpaceDirectory(
              this.canonical.root,
              parent === "." ? null : parent
            )
            const movedEntry = await fs.lstat(this.resolveUserPath(source))
            await resolveSpaceDirectory(this.canonical.root, targetDirectory)
            const target = joinSpaceRelativePath(
              targetDirectory,
              path.posix.basename(source)
            )
            if (target === source) {
              moves.push({ source, relativePath: target })
              continue
            }
            if (target.startsWith(`${source}/`))
              throw new Error("A folder cannot be moved inside itself")
            await this.requireMissingPath(target)
            if (!captured) {
              maintenance = await this.prepareMarkdownLinkMaintenance()
              captured = true
            }
            for (const id of await this.closeAndEvictRuntimeSessions(source))
              invalidatedSessionIds.add(id)
            await renameWithRetry(
              this.resolveUserPath(source),
              this.resolveUserPath(target),
              target
            )
            moves.push({ source, relativePath: target })
            this.noteLocalChange(
              movedEntry.isDirectory() ? undefined : [source, target]
            )
            this.recordPathMoveInBackground(source, target)
            this.collectMoveWatcherPaths([source, target])
          } catch (cause) {
            failure = {
              relativePath,
              message: cause instanceof Error ? cause.message : String(cause),
            }
            break
          }
        }
        const links = await this.applyMarkdownLinkMaintenance(
          maintenance,
          moves
        )
        for (const value of links.updatedPaths) updatedPaths.add(value)
        for (const value of links.skippedPaths) skippedPaths.add(value)
        if (links.updatedPaths.length)
          this.collectMoveWatcherPaths(links.updatedPaths)
      } finally {
        await this.disposeMarkdownLinkMaintenance(maintenance)
      }
    })
    // One authoritative reconciliation, including external changes received while
    // the serial filesystem operations ran. No transaction/rollback is implied.
    const loaded = [
      ...new Set([...initiallyLoaded, ...this.directoryEntriesCache.keys()]),
    ]
    const remapped = loaded.map((key) =>
      moves.reduce(
        (value, move) =>
          value === move.source || value.startsWith(`${move.source}/`)
            ? move.relativePath + value.slice(move.source.length)
            : value,
        key
      )
    )
    const remap = (value: string) =>
      moves.reduce(
        (current, move) =>
          current === move.source || current.startsWith(`${move.source}/`)
            ? move.relativePath + current.slice(move.source.length)
            : current,
        value
      )
    // If a final directory read fails, retain a coherent tree reflecting actual
    // successful renames and report the read error separately from IO outcomes.
    const fallback = new Map(
      remapped.map((key) => [key, [] as SpaceTreeEntry[]])
    )
    for (const entries of this.directoryEntriesCache.values()) {
      for (const entry of entries) {
        const relativePath = remap(entry.relativePath)
        const parent = path.posix.dirname(relativePath)
        fallback.get(parent === "." ? "" : parent)?.push({
          ...entry,
          relativePath,
          name: path.posix.basename(relativePath),
        })
      }
    }
    const changed = new Set<string>()
    let snapshot: SpaceSnapshot
    let refreshError: string | undefined
    do {
      const paths = [...this.moveWatcherPaths]
      this.moveWatcherPaths.clear()
      for (const value of paths) changed.add(value)
      const directories = this.invalidateDirectoryCaches(paths)
      try {
        await this.reloadDirectoryEntries([...directories, ...remapped], false)
        snapshot = await this.readSnapshot(true, undefined, true)
      } catch (cause) {
        for (const [key, entries] of fallback) {
          if (!this.directoryEntriesCache.has(key))
            this.directoryEntriesCache.set(key, entries)
        }
        refreshError = cause instanceof Error ? cause.message : String(cause)
        snapshot = this.buildSnapshot(
          this.buildCachedTree(),
          this.graftStatusCache ?? this.pendingGraftStatus()
        )
        break
      }
    } while (this.moveWatcherPaths.size > 0)
    const externalChangePaths = changed.has("") ? [] : [...changed]
    this.notifyMarkdownWatchers(externalChangePaths)
    const finalSnapshot = {
      ...snapshot,
      externalChangePaths,
      invalidatedSessionIds: [
        ...new Set([
          ...snapshot.invalidatedSessionIds,
          ...invalidatedSessionIds,
        ]),
      ],
    }
    for (const listener of this.changeListeners) listener(finalSnapshot)
    void this.pathIndex.applyChanges(externalChangePaths).catch(() => undefined)
    return {
      snapshot: finalSnapshot,
      moves,
      failure,
      refreshError,
      unattemptedPaths: relativePaths.slice(attempted),
      invalidatedSessionIds: [...invalidatedSessionIds],
      markdownLinks: {
        updatedPaths: [...updatedPaths],
        skippedPaths: [...skippedPaths],
      },
    }
  }

  async preparePathClipboard(
    relativePaths: string[]
  ): Promise<SpacePathClipboardSources> {
    if (!relativePaths.length || relativePaths.length > 10000)
      throw new Error("Choose between 1 and 10000 items")
    return this.gate.withRuntimeRead(async () => ({
      spaceId: this.canonical.id,
      sources: await Promise.all(
        [...new Set(relativePaths)].map(async (value) => {
          const relativePath = normalizeMutableRelativePath(value)
          return {
            relativePath,
            token: await this.clipboardSourceToken(relativePath),
          }
        })
      ),
    }))
  }

  async withSystemClipboardFiles<T>(
    sources: SpacePathClipboardSources,
    mode: "cut" | "copy",
    publish: (
      files: SystemClipboardFiles,
      exportFiles: ClipboardExportRequest
    ) => Promise<T>
  ): Promise<T> {
    return this.gate.withRuntimeRead(async () => {
      if (!sources.sources.length || sources.sources.length > 10000)
        throw new Error("Choose between 1 and 10000 items")
      const paths: string[] = []
      let internalOnly = false
      for (const source of sources.sources) {
        const relative = normalizeMutableRelativePath(source.relativePath)
        await this.validateClipboardSource(sources, relative)
        const absolute = this.resolveUserPath(relative)
        // Directory exports need a separate consistent snapshot lifecycle.
        // Do not walk the selected directory or Space on each ordinary Cmd+C.
        if (
          (await fs.lstat(absolute)).isDirectory() ||
          eidosDatabasePath(relative)
        )
          internalOnly = true
        paths.push(absolute)
      }
      let image: string | undefined
      if (
        mode === "copy" &&
        !internalOnly &&
        paths.length === 1 &&
        /\.(png|jpe?g|gif|webp|tiff?|bmp|heic|avif)$/i.test(paths[0]!)
      ) {
        const source = sources.sources[0]!
        const file = await fs.open(
          paths[0]!,
          fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW
        )
        try {
          const stats = await file.stat({ bigint: true })
          if (
            this.clipboardStatToken(source.relativePath, stats) !== source.token
          )
            throw new Error("The clipboard source changed; select it again")
          if (stats.size <= 32n * 1024n * 1024n) {
            const bytes = Buffer.alloc(Number(stats.size))
            let offset = 0
            while (offset < bytes.length) {
              const read = await file.read(
                bytes,
                offset,
                bytes.length - offset,
                offset
              )
              if (!read.bytesRead) break
              offset += read.bytesRead
            }
            if (offset === bytes.length) image = bytes.toString("base64")
          }
        } finally {
          await file.close()
        }
      }
      for (const source of sources.sources)
        await this.validateClipboardSource(sources, source.relativePath)
      return publish(
        {
          paths: mode === "copy" && !internalOnly ? paths : [],
          image,
          internalOnly: mode === "copy" && internalOnly,
        },
        (lease, signal, complete) =>
          this.exportClipboardFiles(sources, lease, signal, complete)
      )
    })
  }

  /** Materialize only explicitly selected folders/databases into a host lease. */
  private async exportClipboardFiles<T>(
    sources: SpacePathClipboardSources,
    lease: ClipboardExportLease,
    signal: AbortSignal,
    publish: (paths: string[], bytes: number) => Promise<T>
  ): Promise<T> {
    // Invoked only by the callback holding withSystemClipboardFiles' read lease.
    const prepare = async () => {
      const paths: string[] = []
      let bytes = 0
      let entries = 0
      const sizes = new Map<string, number>()
      const check = () => {
        signal.throwIfAborted()
        if (bytes > lease.byteLimit)
          throw new Error("This selection exceeds the system copy size limit")
      }
      for (const [index, source] of sources.sources.entries()) {
        check()
        const relative = normalizeMutableRelativePath(source.relativePath)
        await this.validateClipboardSource(sources, relative)
        const absolute = this.resolveUserPath(relative)
        const stats = await fs.lstat(absolute)
        if (stats.isFile() && !eidosDatabasePath(relative)) {
          paths.push(absolute)
          continue
        }
        await fs.mkdir(path.join(lease.root, String(index)), { mode: 0o700 })
        const target = `${index}/${path.posix.basename(relative)}`
        await copySpacePath(
          this.canonical.root,
          relative,
          target,
          async (from, to) => {
            check()
            await this.runtimePool.copyFileSnapshot(from, to, signal)
            bytes += (await fs.stat(to)).size - (sizes.get(from) ?? 0)
            check()
          },
          {
            targetRoot: lease.root,
            check: (from, stats) => {
              if (++entries > 10000)
                throw new Error(
                  "This selection exceeds the system copy item limit"
                )
              if (stats.isFile()) {
                sizes.set(from, stats.size)
                bytes += stats.size
              }
              check()
            },
            copyFile: async (from, to) => {
              let copied = 0
              const expected = sizes.get(from) ?? 0
              const input = await fs.open(
                from,
                fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW
              )
              try {
                await pipeline(
                  input.createReadStream(),
                  new Transform({
                    transform(chunk: Buffer, _encoding, done) {
                      copied += chunk.length
                      if (bytes + copied - expected > lease.byteLimit)
                        done(
                          new Error(
                            "This selection exceeds the system copy size limit"
                          )
                        )
                      else done(null, chunk)
                    },
                  }),
                  createWriteStream(to, { flags: "wx", mode: 0o600 }),
                  { signal }
                )
              } finally {
                await input.close()
              }
              bytes += copied - expected
              check()
            },
          }
        )
        paths.push(path.join(lease.root, target))
      }
      for (const source of sources.sources)
        await this.validateClipboardSource(sources, source.relativePath)
      check()
      await lease.retain(bytes)
      return publish(paths, bytes)
    }
    return prepare()
  }

  private async clipboardSourceToken(relativePath: string): Promise<string> {
    const sourcePath = this.resolveUserPath(relativePath)
    if ((await fs.realpath(sourcePath)) !== sourcePath)
      throw new Error("Space symlinks cannot be placed on the file clipboard")
    const stats = await fs.lstat(sourcePath, { bigint: true })
    if (!stats.isFile() && !stats.isDirectory())
      throw new Error(
        "Only ordinary files and folders can be placed on the file clipboard"
      )
    return this.clipboardStatToken(relativePath, stats)
  }

  private clipboardStatToken(relativePath: string, stats: BigIntStats): string {
    return createHash("sha256")
      .update(
        [
          this.clipboardIdentitySalt,
          relativePath,
          stats.dev,
          stats.ino,
          stats.birthtimeNs,
        ].join("\0")
      )
      .digest("hex")
  }

  private async validateClipboardSource(
    clipboard: SpacePathClipboardSources | undefined,
    relativePath: string
  ): Promise<void> {
    if (!clipboard) return
    if (clipboard.spaceId !== this.canonical.id)
      throw new Error("The Space changed; select the source items again")
    const source = clipboard.sources.find(
      (entry) => entry.relativePath === relativePath
    )
    if (
      !source ||
      source.token !== (await this.clipboardSourceToken(relativePath))
    )
      throw new Error(
        `The clipboard source changed; select it again: ${relativePath}`
      )
  }

  copyPath(
    relativePath: string,
    targetDirectory: string | null,
    clipboard?: SpacePathClipboardSources
  ): Promise<SpacePathMutationResult> {
    return this.runPathMutation(() =>
      this.performPathCopy(relativePath, targetDirectory, clipboard)
    )
  }

  private async performPathCopy(
    relativePath: string,
    targetDirectory: string | null,
    clipboard?: SpacePathClipboardSources
  ): Promise<SpacePathMutationResult> {
    await Promise.resolve()
    this.prioritizeLocalWork()
    const source = normalizeMutableRelativePath(relativePath)
    const parent = path.posix.dirname(source)
    await resolveSpaceDirectory(
      this.canonical.root,
      parent === "." ? null : parent
    )
    await this.assertCopyTreeIsPortable(this.resolveUserPath(source))
    await resolveSpaceDirectory(this.canonical.root, targetDirectory)
    const target = joinSpaceRelativePath(
      targetDirectory,
      path.posix.basename(source)
    )
    if (target === source) throw new Error("Choose another destination folder")
    if (target.startsWith(`${source}/`)) {
      throw new Error("A folder cannot be copied inside itself")
    }
    await this.requireMissingPath(target)
    await this.gate.withMutation(async () => {
      await this.validateClipboardSource(clipboard, source)
      await copySpacePath(this.canonical.root, source, target, (from, to) =>
        this.runtimePool.copyFileSnapshot(from, to)
      )
    })
    this.noteLocalChange()
    this.notifyMarkdownWatchers([target])
    const cachedDirectories = new Map(this.directoryEntriesCache)
    let snapshot: SpaceSnapshot
    let refreshError: string | undefined
    try {
      snapshot = await this.freshSnapshotAndEmit(false, undefined, true)
    } catch (cause) {
      for (const [key, entries] of cachedDirectories) {
        if (!this.directoryEntriesCache.has(key))
          this.directoryEntriesCache.set(key, entries)
      }
      snapshot = this.buildSnapshot(
        this.buildCachedTree(),
        this.graftStatusCache ?? this.pendingGraftStatus()
      )
      refreshError = cause instanceof Error ? cause.message : String(cause)
    }
    return {
      snapshot,
      refreshError,
      relativePath: target,
      invalidatedSessionIds: [],
    }
  }

  async deletePath(
    relativePath: string,
    trash: (absolutePath: string) => Promise<void>
  ): Promise<SpacePathMutationResult> {
    this.prioritizeLocalWork()
    const source = normalizeMutableRelativePath(relativePath)
    const deletedEntry = await fs.lstat(this.resolveUserPath(source))
    let invalidatedSessionIds: string[] = []
    await this.gate.withMutation(async () => {
      invalidatedSessionIds = await this.closeAndEvictRuntimeSessions(source)
      await trash(this.resolveUserPath(source))
    })
    this.noteLocalChange(deletedEntry.isDirectory() ? undefined : [source])
    this.notifyMarkdownWatchers([source])
    return {
      snapshot: await this.freshSnapshotAndEmit(),
      invalidatedSessionIds,
    }
  }

  async importFiles(
    sourcePaths: readonly string[],
    targetDirectory: string | null
  ): Promise<SpacePathMutationResult> {
    this.prioritizeLocalWork()
    if (sourcePaths.length === 0) throw new Error("Choose at least one file")
    await resolveSpaceDirectory(this.canonical.root, targetDirectory)
    const sources = await Promise.all(
      sourcePaths.map(async (sourcePath) => {
        if (!path.isAbsolute(sourcePath))
          throw new Error("Import path is invalid")
        const stats = await fs.lstat(sourcePath)
        if (!stats.isFile() || stats.isSymbolicLink()) {
          throw new Error("Only ordinary files can be imported")
        }
        const name = normalizeSpaceEntryName(path.basename(sourcePath))
        const relativePath = joinSpaceRelativePath(targetDirectory, name)
        await this.requireMissingPath(relativePath)
        const eidos = path.extname(name).toLowerCase() === ".eidos"
        const temporaryName = `.${randomUUID()}${eidos ? ".eidos" : ".tmp"}`
        return {
          sourcePath,
          relativePath,
          temporaryPath: joinSpaceRelativePath(targetDirectory, temporaryName),
          eidos,
        }
      })
    )
    const destinationKeys = new Set<string>()
    for (const source of sources) {
      const key = source.relativePath
        .normalize("NFC")
        .toLocaleLowerCase("en-US")
      if (destinationKeys.has(key))
        throw new Error("Files with the same name cannot be imported together")
      destinationKeys.add(key)
    }
    await this.gate.withMutation(async () => {
      const copied: string[] = []
      const published: string[] = []
      try {
        for (const source of sources) {
          await fs.copyFile(
            source.sourcePath,
            this.resolveUserPath(source.temporaryPath),
            fsConstants.COPYFILE_EXCL
          )
          copied.push(source.temporaryPath)
          if (source.eidos) {
            await this.runtimePool.validatePaths([source.temporaryPath])
          }
        }
        for (const source of sources) {
          // Exclusive publication also protects a destination created after preflight.
          await fs.link(
            this.resolveUserPath(source.temporaryPath),
            this.resolveUserPath(source.relativePath)
          )
          published.push(source.relativePath)
          await fs.unlink(this.resolveUserPath(source.temporaryPath))
        }
      } catch (error) {
        await Promise.all([
          ...copied.map((temporaryPath) =>
            fs.rm(this.resolveUserPath(temporaryPath), { force: true })
          ),
          ...published.map((relativePath) =>
            fs.rm(this.resolveUserPath(relativePath), { force: true })
          ),
        ])
        throw error
      }
    })
    await this.pathIndex.applyChanges(
      sources.map((source) => source.relativePath)
    )
    this.noteLocalChange(sources.map((source) => source.relativePath))
    this.notifyMarkdownWatchers(sources.map((source) => source.relativePath))
    return {
      snapshot: await this.freshSnapshotAndEmit(),
      relativePath: sources[0]?.relativePath,
      invalidatedSessionIds: [],
    }
  }

  private async requireSparkRuntimeAccess(sessionId: string): Promise<void> {
    if (!this.requireSparkFeature) return
    const probe = await this.runtimePool.call(
      sessionId,
      "getExternalChangeProbe",
      []
    )
    let policy = this.sparkRuntimePolicies.get(sessionId)
    if (
      !policy ||
      policy.connectionId !== probe.connectionId ||
      policy.dataVersion !== probe.dataVersion
    ) {
      const snapshot = await this.runtimePool.call(sessionId, "getSnapshot", [])
      policy = {
        ...probe,
        metadata: snapshot.tables.some(
          (table) => table.table.settings?.vtabModule === "fs_meta"
        ),
      }
      this.sparkRuntimePolicies.set(sessionId, policy)
    }
    if (policy.metadata) {
      await this.requireSparkFeature("file-metadata")
    }
  }

  async callRuntime<M extends RuntimeMethod>(
    sessionId: string,
    method: M,
    args: RuntimeCalls[M]["args"],
    consumer?: { calendarQueryVersion?: 2; calendarWindowVersion?: 1 },
    beforeMutation?: (revision: string, fileId: string) => void
  ): Promise<RuntimeCalls[M]["result"]> {
    const isMutation = mutationMethods.has(method)
    if (isMutation) this.assertWritable()
    const isCsvOperationControl = csvOperationControlMethods.has(method)
    if (isMutation) this.prioritizeLocalWork()
    // Authorization may need a network refresh when an offline lease expired.
    // Resolve it before taking the Space mutation gate so other edits are not
    // blocked behind a Spark timeout.
    if (isMutation) await this.requireSparkRuntimeAccess(sessionId)
    if (!isMutation && !isCsvOperationControl)
      runtimeReadTrace.point("space-read-gate-wait", { method })
    let result: RuntimeCalls[M]["result"]
    try {
      result = isMutation
        ? await this.gate.withMutation(async () => {
            if (beforeMutation) {
              const snapshot = await this.runtimePool.call(
                sessionId,
                "getSnapshot",
                []
              )
              beforeMutation(
                String(snapshot.metadata.revision),
                snapshot.metadata.fileId
              )
            }
            const mutationResult = await this.runtimePool.call(
              sessionId,
              method,
              args,
              consumer
            )
            await this.rememberRuntimeExternalChangeState(
              sessionId,
              runtimeResultRevision(mutationResult),
              true
            ).catch(() => {
              this.runtimeExternalChangeState.delete(sessionId)
            })
            return mutationResult
          })
        : isCsvOperationControl
          ? await this.runtimePool.call(sessionId, method, args, consumer)
          : await this.gate.withRuntimeRead(() => {
              runtimeReadTrace.point("space-read-gate-ready", { method })
              return this.runtimePool.call(sessionId, method, args, consumer)
            })
    } catch (error) {
      if (error instanceof EidosFileRuntimeError) {
        this.fileIssuesByPath.set(error.issue.relativePath, error.issue)
      }
      throw error
    }
    if (isMutation) {
      // xmeta writes through on virtual table commits.
      if (this.runtimeSessionByPath.get(SPACE_FILE_METADATA_PATH) === sessionId)
        this.invalidateGraftStatusCache()
      else {
        const file = this.relativePathForRuntime(sessionId)
        this.noteLocalChange(file ? [file] : undefined)
      }
      void this.refreshAndEmit()
    }
    return result
  }

  /**
   * Checks a caller-held revision, imports any attached files and commits the
   * row mutation under one Space mutation gate. Imported files are removed if
   * validation or the runtime mutation fails.
   */
  async mutateEidosFileWithAssets<M extends RuntimeMutationMethod>(
    sessionId: string,
    method: M,
    beforeMutation: (revision: string, fileId: string) => void,
    prepare: (
      importAssets: (
        sources: readonly EidosFileAttachmentDataSource[]
      ) => Promise<FileEntry[]>
    ) => RuntimeCalls[M]["args"] | Promise<RuntimeCalls[M]["args"]>
  ): Promise<RuntimeCalls[M]["result"]> {
    this.assertRuntimeAvailable()
    this.assertWritable()
    this.prioritizeLocalWork()
    await this.requireSparkRuntimeAccess(sessionId)
    let imported: ImportedEidosFileAssets | undefined
    let result: RuntimeCalls[M]["result"]
    try {
      result = await this.gate.withMutation(async () => {
        try {
          const snapshot = await this.runtimePool.call(
            sessionId,
            "getSnapshot",
            []
          )
          beforeMutation(
            String(snapshot.metadata.revision),
            snapshot.metadata.fileId
          )
          const importAssets = async (
            sources: readonly EidosFileAttachmentDataSource[]
          ) => {
            if (imported)
              throw new Error("Attachments may be imported once per mutation")
            if (!sources.length) return []
            const relativePath =
              await this.runtimePool.writableRelativePathForSession(sessionId)
            imported = await importEidosFileAttachmentData(
              this.canonical.root,
              relativePath,
              sources
            )
            return imported.entries
          }
          const args = await prepare(importAssets)
          const mutationResult = await this.runtimePool.call(
            sessionId,
            method,
            args
          )
          await this.rememberRuntimeExternalChangeState(
            sessionId,
            runtimeResultRevision(mutationResult),
            true
          ).catch(() => {
            this.runtimeExternalChangeState.delete(sessionId)
          })
          return mutationResult
        } catch (error) {
          if (imported) {
            await Promise.allSettled(
              imported.relativePaths.map((relativePath) =>
                fs.unlink(resolveSpacePath(this.canonical.root, relativePath))
              )
            )
          }
          throw error
        }
      })
    } catch (error) {
      if (error instanceof EidosFileRuntimeError) {
        this.fileIssuesByPath.set(error.issue.relativePath, error.issue)
      }
      throw error
    }
    if (imported) {
      this.trackPendingEidosFileAssets(sessionId, imported.entries)
      this.noteLocalChange(imported.relativePaths)
    }
    const file = this.relativePathForRuntime(sessionId)
    this.noteLocalChange(file ? [file] : undefined)
    void this.refreshAndEmit()
    return result
  }

  async importEidosFileAssets(
    sessionId: string,
    sourcePaths: readonly string[]
  ): Promise<FileEntry[]> {
    const imported = await this.withEidosFileAssetMutation(
      sessionId,
      (relativePath) =>
        importEidosFileAttachments(
          this.canonical.root,
          relativePath,
          sourcePaths
        )
    )
    return this.trackImportedEidosFileAssets(sessionId, imported)
  }

  async importEidosFileAssetData(
    sessionId: string,
    sources: readonly EidosFileAttachmentDataSource[]
  ): Promise<FileEntry[]> {
    const imported = await this.withEidosFileAssetMutation(
      sessionId,
      (relativePath) =>
        importEidosFileAttachmentData(
          this.canonical.root,
          relativePath,
          sources
        )
    )
    return this.trackImportedEidosFileAssets(sessionId, imported)
  }

  private withEidosFileAssetMutation<T>(
    sessionId: string,
    action: (relativePath: string) => Promise<T>
  ): Promise<T> {
    this.assertRuntimeAvailable()
    this.prioritizeLocalWork()
    return this.gate.withMutation(async () =>
      action(await this.runtimePool.writableRelativePathForSession(sessionId))
    )
  }

  private trackImportedEidosFileAssets(
    sessionId: string,
    imported: ImportedEidosFileAssets
  ): FileEntry[] {
    this.trackPendingEidosFileAssets(sessionId, imported.entries)
    this.noteLocalChange(imported.relativePaths)
    void this.refreshAndEmit()
    return imported.entries
  }

  private trackPendingEidosFileAssets(
    sessionId: string,
    entries: readonly FileEntry[]
  ): void {
    let pending = this.pendingEidosFileAssets.get(sessionId)
    if (!pending) {
      pending = new Map()
      this.pendingEidosFileAssets.set(sessionId, pending)
    }
    for (const entry of entries) {
      while (
        !pending.has(entry.id) &&
        pending.size >= PENDING_EIDOS_FILE_ASSETS_PER_SESSION_MAX
      ) {
        const oldestId = pending.keys().next().value
        if (typeof oldestId !== "string") break
        pending.delete(oldestId)
      }
      pending.set(entry.id, entry)
    }
  }

  async acquireRemoteEidosFileAsset(
    sessionId: string,
    uri: string,
    requestedName?: string
  ): Promise<FileEntry> {
    this.assertRuntimeAvailable()
    await this.runtimePool.writableRelativePathForSession(sessionId)
    const inspected = await acquireEidosFileRemoteAsset(uri, requestedName)
    const entry = await this.callRuntime(sessionId, "allocateFileEntry", [
      {
        name: inspected.name,
        mediaType: inspected.mediaType,
        size: String(inspected.size),
        uri: inspected.uri,
      },
    ])
    this.trackPendingEidosFileAssets(sessionId, [entry])
    return entry
  }

  eidosFileAssetsPath(sessionId: string): Promise<string> {
    return this.withEidosFileAssetMutation(sessionId, (relativePath) =>
      eidosFileAssetDirectory(this.canonical.root, relativePath)
    )
  }

  async resolveEidosFileAsset(
    sessionId: string,
    entryId: string,
    purpose: "thumbnail" | "preview" | "download",
    thumbnailProvider?: FileThumbnailProvider,
    thumbnailSize?: EidosLiteThumbnailSize
  ): Promise<{ entry: FileEntry; resolved: ResolvedEidosFileAsset }> {
    this.assertRuntimeAvailable()
    const eidosRelativePath = this.runtimePool.relativePathForSession(sessionId)
    const persisted = await this.callRuntime(sessionId, "findFileEntry", [
      entryId,
    ])
    const pending = this.pendingEidosFileAssets.get(sessionId)
    const imported = pending?.get(entryId) ?? null
    if (
      persisted &&
      imported &&
      (persisted.uri !== imported.uri ||
        persisted.name !== imported.name ||
        persisted.mediaType !== imported.mediaType ||
        persisted.size !== imported.size)
    ) {
      throw new Error("Persisted File entry conflicts with its imported asset")
    }
    const entry = persisted ?? imported
    if (!entry) throw new Error("File entry is unavailable")
    if (persisted && pending) {
      pending.delete(entryId)
      if (pending.size === 0) this.pendingEidosFileAssets.delete(sessionId)
    }
    if (/^https:/iu.test(entry.uri)) {
      const resolved = await resolveEidosFileRemoteAsset(
        entry.uri,
        entry.name,
        purpose
      )
      if (resolved.mediaType !== entry.mediaType.toLowerCase()) {
        throw new Error(
          "Network attachment bytes do not match the File media type"
        )
      }
      if (entry.size !== "0" && String(resolved.size) !== entry.size) {
        throw new Error(
          "Network attachment size no longer matches its File metadata"
        )
      }
      if (purpose === "thumbnail" && thumbnailSize) {
        const thumbnailBytes = await generateRemoteRasterThumbnailFromBytes(
          resolved.bytes,
          thumbnailSize,
          entry.uri
        )
        if (thumbnailBytes) {
          return {
            entry,
            resolved: {
              kind: "network",
              bytes: thumbnailBytes,
              bytesMediaType: "image/png",
            },
          }
        }
      }
      return {
        entry,
        resolved: { kind: "network", bytes: resolved.bytes },
      }
    }
    return {
      entry,
      resolved: await resolveEidosFileAttachment(
        this.canonical.root,
        eidosRelativePath,
        entry,
        purpose,
        thumbnailProvider
      ),
    }
  }

  async resolveEidosFileUrlImage(
    sessionId: string,
    uri: string,
    purpose: "thumbnail" | "preview"
  ): Promise<ResolvedEidosFileUrlImage> {
    this.assertRuntimeAvailable()
    this.runtimePool.relativePathForSession(sessionId)
    return resolveEidosFileUrlImage(uri, purpose)
  }

  async readSpaceIgnoreRules(): Promise<SpaceIgnoreRules> {
    const read = async (name: ".graftignore" | ".gitignore") => {
      try {
        const content = await fs.readFile(
          path.join(this.canonical.root, name),
          "utf8"
        )
        if (Buffer.byteLength(content, "utf8") > 64 * 1024)
          throw new Error(`${name} is larger than 64 KB`)
        return content
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return ""
        throw error
      }
    }
    return {
      graftignore: await read(".graftignore"),
      gitignore: await read(".gitignore"),
    }
  }

  async saveSpaceIgnoreRules(value: unknown): Promise<SpaceSnapshot> {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Invalid ignore rules")
    const rules = value as Partial<SpaceIgnoreRules>
    for (const content of [rules.graftignore, rules.gitignore]) {
      if (
        typeof content !== "string" ||
        content.includes("\0") ||
        Buffer.byteLength(content, "utf8") > 64 * 1024
      )
        throw new Error("Ignore rules must be text no larger than 64 KB")
    }
    await this.gate.withMutation(async () => {
      for (const name of [".graftignore", ".gitignore"] as const) {
        const content =
          name === ".graftignore" ? rules.graftignore! : rules.gitignore!
        const target = path.join(this.canonical.root, name)
        const exists = await fs
          .lstat(target)
          .then(() => true)
          .catch(() => false)
        if (!content && !exists) continue
        const temporaryPath = path.join(
          this.canonical.root,
          `.${name}.${randomUUID()}.tmp`
        )
        try {
          await fs.writeFile(temporaryPath, content, {
            encoding: "utf8",
            mode: 0o644,
            flag: "wx",
          })
          await fs.rename(temporaryPath, target)
        } finally {
          await fs.rm(temporaryPath, { force: true }).catch(() => undefined)
        }
      }
    })
    this.noteLocalChange()
    this.ignoreInspectionCache.clear()
    this.scheduleGraftStatusRefresh()
    return this.freshSnapshotAndEmit(true)
  }

  async enableVersioning(): Promise<SpaceSnapshot> {
    this.assertWritable()
    const status = await this.repository.runForeground((signal) =>
      this.graft.inspectSpace(
        this.canonical.root,
        this.graftStatusOptions(signal)
      )
    )
    if (!status.available) {
      throw new Error(
        status.error ?? "The bundled Graft runtime is unavailable"
      )
    }
    if (status.initialized) {
      this.versioningEnabled = true
      return this.freshSnapshotAndEmit(true)
    }
    await this.gate.withRepositoryOperation(
      "Enabling local Space versioning",
      async () => {
        await this.graft.initialize(this.canonical.root)
        await this.graft.stageInitialWorktree(this.canonical.root)
        await this.graft.commit(
          this.canonical.root,
          "Enable Eidos Lite Space versioning"
        )
      }
    )
    this.versioningEnabled = true
    return this.freshSnapshotAndEmit(true)
  }

  async createCheckpoint(
    message?: string,
    paths?: string[]
  ): Promise<SpaceSnapshot> {
    const selected = paths?.map(normalizeVersionRelativePath)
    if (selected && selected.length === 0)
      throw new Error("Select at least one file")
    const normalizedMessage = message?.trim() || "Eidos Lite local checkpoint"
    if (normalizedMessage.length > 200) {
      throw new Error("Checkpoint message must be 200 characters or fewer")
    }
    const checkpoint = await this.commitCheckpoint(normalizedMessage, selected)
    this.versioningEnabled = true
    return this.checkpointSnapshotAndEmit(checkpoint)
  }

  async officialSyncRemoteUrl(automatic?: {
    signal: AbortSignal
  }): Promise<string | null> {
    automatic?.signal.throwIfAborted()
    if (this.syncSwitchRecoveryError) throw this.syncSwitchRecoveryError
    const state = await this.syncState.read()
    if (!state) return null
    const readRemote = (signal?: AbortSignal) =>
      this.graft.remoteUrl(this.canonical.root, undefined, { signal })
    const configured = automatic
      ? await this.repository.runBackground(
          "automatic-sync-remote",
          (signal) => readRemote(AbortSignal.any([signal, automatic.signal])),
          { preemptible: true }
        )
      : await this.repository.runForeground(readRemote)
    if (configured !== state.remoteUrl) {
      throw new Error(
        "The configured Graft Remote does not match this Space's verified Sync state."
      )
    }
    return state.remoteUrl
  }

  private configureHostedSyncRemote(
    remote: string,
    token: string,
    options: { signal?: AbortSignal } = {}
  ): Promise<void> {
    return customSyncOrigin(remote)
      ? this.graft.configureCustomRemote(
          this.canonical.root,
          remote,
          token,
          options
        )
      : this.graft.configureOfficialRemote(
          this.canonical.root,
          remote,
          token,
          options
        )
  }

  async hostedSyncRepositoryName(): Promise<string> {
    const name = await this.syncConnection.repository()
    this.cloudSyncConnection = true
    this.emitCachedOperationSnapshot()
    return name
  }
  hostedSyncReplacementName(from: string, target: string): Promise<string> {
    return this.syncConnection.replacementRepository(from, target)
  }

  async storedHostedSyncRemoteUrl(): Promise<string | null> {
    return (await this.syncState.read())?.remoteUrl ?? null
  }

  async storedHostedSyncRemoteUrlForDisconnect(): Promise<string | null> {
    return (await this.syncState.readForDisconnect())?.remoteUrl ?? null
  }

  async syncEncryptionUuid(): Promise<string | undefined> {
    return (await this.syncState.read())?.encryptionUuid
  }
  async syncBindingRevision(): Promise<string | undefined> {
    const state = await this.syncState.read()
    return state?.provider === "custom"
      ? JSON.stringify([
          state.remoteUrl,
          state.encryptionUuid,
          state.bindingRevision,
        ])
      : undefined
  }

  /** Includes a connection whose origin was removed manually. Never contacts the server. */
  async hasHostedSyncConnection(): Promise<boolean> {
    if (this.readOnly) return false
    return Boolean(await this.syncState.read()) || this.cloudSyncConnection
  }

  async disconnectHostedSync(): Promise<SpaceSnapshot> {
    return this.withSyncTask(async () => {
      await this.gate.withRepositoryOperation(
        "Disconnecting cloud sync",
        async () => {
          const current = await this.syncState.readForDisconnect()
          const origin = await this.graft.remoteUrl(this.canonical.root)
          if (!current && !origin && !(await this.syncConnection.read())) return
          if (
            origin &&
            ((!isOfficialRemoteUrl(origin, this.graft.syncRemoteOrigin) &&
              !isKnownOfficialSyncRemote(origin) &&
              !customSyncOrigin(origin)) ||
              (current && current.remoteUrl !== origin))
          )
            throw new Error(
              "The configured origin belongs to another connection and will not be removed"
            )
          await this.syncConnection.beginDisconnect(origin)
          await this.finishHostedSyncDisconnect()
        }
      )
      return this.freshSnapshotAndEmit(true)
    })
  }

  private async finishHostedSyncDisconnect(): Promise<void> {
    const intent = await this.syncConnection.read()
    if (!intent?.disconnecting) return
    const origin = await this.graft.remoteUrl(this.canonical.root)
    if (origin && origin !== intent.previousRemote)
      throw new Error(
        "The cloud connection changed while disconnecting; its origin was preserved"
      )
    await this.graft.removeRemote(this.canonical.root)
    await this.syncState.clear()
    await fs.rm(path.join(this.stateDirectory, "sync-queue.json"), {
      force: true,
    })
    this.syncHistoryState = null
    await this.syncConnection.finishDisconnect()
    this.cloudSyncConnection = false
    this.invalidateGraftStatusCache()
  }

  withHostedSyncConnectionChange<T>(action: () => Promise<T>): Promise<T> {
    return this.withSyncTask(action)
  }

  private syncSwitchRecoveryError: Error | null = null
  private async recoverSyncSwitch(): Promise<void> {
    try {
      await new SyncSwitchJournal(this.stateDirectory).recover(
        async () => (await this.syncState.read())?.remoteUrl ?? null,
        async ({ previous, target, encryptionUuid }) => {
          const origin = await this.graft.remoteUrl(this.canonical.root)
          if (origin && origin !== previous && origin !== target)
            throw new Error(
              "Another remote was configured during Sync recovery"
            )
          await this.graft.removeRemote(this.canonical.root)
          if (previous === null) {
            await this.graft.lockEncryptedSync(this.canonical.root)
            return
          }
          await this.graft.restoreEncryptedSyncBinding(
            this.canonical.root,
            previous,
            encryptionUuid,
            this.stateDirectory
          )
        }
      )
      this.syncSwitchRecoveryError = null
    } catch (cause) {
      this.syncSwitchRecoveryError = new Error(
        "Sync switch recovery could not finish. Reopen this Space to retry. Local files remain available.",
        { cause }
      )
      throw this.syncSwitchRecoveryError
    }
  }

  syncPreflight(): Promise<EidosSyncPreflight> {
    return createSyncPreflight(this.canonical.root, {
      inspectIgnores: (relativePaths) => this.inspectIgnores(relativePaths),
    })
  }

  async assertSyncPreflight(
    approval: EidosSyncPreflightApproval
  ): Promise<EidosSyncPreflight> {
    const preflight = await this.syncPreflight()
    assertSyncPreflightApproval(preflight, approval)
    return preflight
  }

  async attachHostedSync(
    approval: EidosSyncPreflightApproval,
    input: GraftEncryptedInput,
    review: (
      related: boolean,
      history: SpaceSyncHistoryStatus | undefined,
      paths: SpaceVersionPathChange[]
    ) => Promise<boolean>,
    assertCurrent: () => void,
    signal: AbortSignal,
    reportTransfer: SyncTransferProgressReporter
  ): Promise<boolean> {
    const root = this.canonical.root
    const { url, uuid, stateDirectory } = input.connection
    const attached = await this.gate.withRepositoryOperation(
      "Checking existing remote Space",
      async (gateSignal) => {
        const operation = AbortSignal.any([gateSignal, signal])
        const check = () => {
          operation.throwIfAborted()
          assertCurrent()
        }
        check()
        await this.assertSyncPreflight(approval)
        if (await this.syncState.read())
          throw new Error("This Space is already connected")
        const local = await this.graft.status(
          root,
          this.graftStatusOptions(operation)
        )
        if (
          local.dirty ||
          local.currentBranch !== "main" ||
          !local.currentHead ||
          local.hasConflicts
        )
          throw new Error(
            "Review the local main branch before connecting this Space"
          )
        if (local.upstreamRemote && local.upstreamRemote !== "origin")
          throw new Error("This branch already tracks another remote")
        const origin = await this.graft.remoteUrl(root)
        if (
          origin &&
          (origin !== url || !(await this.graft.isEncryptedRemote(root)))
        )
          throw new Error("This Space already has a different origin")
        const journal = new SyncSwitchJournal(this.stateDirectory)
        if (!origin)
          await journal.begin({
            previous: null,
            encryptionUuid: uuid,
            target: url,
          })
        let connected = false
        try {
          check()
          if (!origin)
            await this.graft.restoreEncryptedSyncBinding(
              root,
              url,
              uuid,
              stateDirectory
            )
          check()
          await this.graft.encryptedSync(root, "unlock", input, {
            signal: operation,
          })
          await this.graft.fetch(root, {
            signal: operation,
            onProgress: reportTransfer,
          })
          check()
          const current = await this.graft.status(
            root,
            this.graftStatusOptions(operation)
          )
          if (current.currentHead !== local.currentHead || current.dirty)
            throw new Error("Local files changed during review")
          const history = current.sync
          const same = history?.remoteHead === local.currentHead
          const related =
            same ||
            Boolean(
              history?.localHead === local.currentHead &&
              history.remoteHead &&
              (history.commonAncestor ||
                history.state === "ahead" ||
                history.state === "behind")
            )
          const paths = same
            ? []
            : await this.graft.compareSnapshotPaths(
                root,
                local.currentHead,
                "origin/main",
                operation
              )
          check()
          if (!(await review(related, history, paths)) || !related) return false
          check()
          await this.assertSyncPreflight(approval)
          await this.graft.fetch(root, {
            signal: operation,
            onProgress: reportTransfer,
          })
          const latest = await this.graft.status(
            root,
            this.graftStatusOptions(operation)
          )
          if (
            latest.dirty ||
            latest.currentHead !== local.currentHead ||
            latest.sync?.remoteHead !== history?.remoteHead
          )
            throw new Error(
              "The reviewed Space changed. Review the connection again."
            )
          check()
          this.syncHistoryState = await this.syncState.markAttached(url, uuid)
          connected = true
          return true
        } finally {
          if (!origin) await this.recoverSyncSwitch()
          else if (!connected) await this.graft.lockEncryptedSync(root)
        }
      }
    )
    if (attached) await this.freshSnapshotAndEmit(true)
    return attached
  }

  async enableHostedSync(
    remoteUrl: string,
    accessToken: string,
    approval: EidosSyncPreflightApproval,
    reportTransfer: SyncTransferProgressReporter = () => undefined,
    encryption?: GraftEncryptedInput,
    assertCurrent: () => void = () => undefined,
    signal?: AbortSignal,
    replacement?: { remoteUrl: string; encryptionUuid: string }
  ): Promise<SpaceSnapshot> {
    signal?.throwIfAborted()
    assertCurrent()
    const existing = await this.syncState.read()
    if (
      replacement &&
      (!existing || existing.remoteUrl !== replacement.remoteUrl || !encryption)
    )
      throw new Error(
        "The current connection changed. Review the switch again."
      )
    if (existing && !replacement) {
      if (existing.remoteUrl !== remoteUrl) {
        throw new Error("This Space is already connected to another Remote")
      }
      return this.freshSnapshotAndEmit(true)
    }
    const status = await this.repository.runForeground((signal) =>
      this.graft.inspectSpace(
        this.canonical.root,
        this.graftStatusOptions(signal)
      )
    )
    if (!status.available || !status.initialized) {
      throw new Error("Enable Local versioning before Eidos Sync")
    }
    if (status.clean !== true) {
      throw new Error("Create a checkpoint for local changes before Eidos Sync")
    }
    await this.gate.withRepositoryOperation(
      "Connecting the whole Space to Eidos Sync",
      async (gateSignal) => {
        const operationSignal = signal
          ? AbortSignal.any([gateSignal, signal])
          : gateSignal
        operationSignal.throwIfAborted()
        assertCurrent()
        await this.assertSyncPreflight(approval)
        const current = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions()
        )
        if (current.dirty) {
          throw new Error(
            "Space changed during Sync review; create a checkpoint and review again"
          )
        }
        operationSignal.throwIfAborted()
        assertCurrent()
        if (replacement) {
          await new SyncSwitchJournal(this.stateDirectory).begin({
            previous: replacement.remoteUrl,
            encryptionUuid: replacement.encryptionUuid,
            target: remoteUrl,
          })
        }
        try {
          if (replacement) await this.graft.removeRemote(this.canonical.root)
          if (encryption) {
            await this.graft.encryptedSync(
              this.canonical.root,
              "initialize",
              encryption,
              { signal: operationSignal, onProgress: reportTransfer }
            )
          } else {
            await this.configureHostedSyncRemote(remoteUrl, accessToken)
            operationSignal.throwIfAborted()
            assertCurrent()
            await this.graft.push(this.canonical.root, accessToken, {
              onProgress: reportTransfer,
              signal: operationSignal,
            })
          }
          operationSignal.throwIfAborted()
          assertCurrent()
          this.syncHistoryState = await this.syncState.markFirstPush(
            remoteUrl,
            new Date(),
            encryption?.connection.uuid
          )
        } finally {
          if (replacement) await this.recoverSyncSwitch()
        }
      }
    )
    return this.freshSnapshotAndEmit(true)
  }

  async syncHostedRemote(
    accessToken: string,
    access: "read_only" | "read_write",
    reportProgress: SyncProgressReporter = () => undefined,
    reportTransfer: SyncTransferProgressReporter = () => undefined,
    action: EidosSyncAction = "fetch",
    expectedRemoteUrl?: string,
    automatic?: {
      signal: AbortSignal
      prepareMaterialization?: () => Promise<void>
    }
  ): Promise<EidosSyncOutcome> {
    return this.withSyncTask(() =>
      this.syncHostedRemoteInternal(
        accessToken,
        access,
        reportProgress,
        reportTransfer,
        action,
        expectedRemoteUrl,
        automatic
      )
    )
  }

  private syncTask: Promise<unknown> = Promise.resolve()
  private withSyncTask<T>(action: () => Promise<T>): Promise<T> {
    const run = async () => {
      this.assertWritable()
      await assertSpaceRootIdentity(this.canonical)
      return action()
    }
    const task = this.syncTask.then(run, run)
    this.syncTask = task.catch(() => {})
    return task
  }

  async refreshPeerSources(
    url: string,
    token: string,
    remote: string,
    authorizedDeviceIds: readonly string[]
  ): Promise<void> {
    if (!this.versioningEnabled) return
    const endpoint = new URL(url.replace(/^graft\+/, ""))
    if (
      !/^eidos-peer-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
        remote
      ) ||
      endpoint.protocol !== "http:" ||
      endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/peer/space" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    )
      throw new Error("Invalid local device cache identity")
    const sources = [
      { name: remote, pathname: "/peer/space" },
      ...authorizedDeviceIds.map((id) => ({
        name: `${remote}-${id}`,
        pathname: `/incoming/${encodeURIComponent(id)}`,
      })),
    ]
    await this.withSyncTask(() =>
      this.gate.withRepositoryOperation(
        "Reconnecting device history caches",
        async (signal) => {
          if (this.closed) throw new Error("Space is closed")
          for (const source of sources) {
            const previous = await this.graft.remoteUrl(
              this.canonical.root,
              source.name,
              { signal }
            )
            if (!previous) continue
            let previousUrl: URL
            try {
              previousUrl = new URL(previous.replace(/^graft\+/, ""))
            } catch {
              continue
            }
            // Only refresh this gateway's existing private loopback sources.
            // Origin, unrelated gateways and manually edited remote URLs remain intact.
            if (
              previousUrl.protocol !== "http:" ||
              previousUrl.hostname !== "127.0.0.1" ||
              previousUrl.pathname !== source.pathname ||
              previousUrl.username ||
              previousUrl.password ||
              previousUrl.search ||
              previousUrl.hash
            )
              continue
            const next = new URL(endpoint)
            next.pathname = source.pathname
            await this.graft.configurePeer(
              this.canonical.root,
              `graft+${next.toString()}`,
              token,
              source.name
            )
          }
        }
      )
    )
  }

  /** Return whether commitId is a reviewed ancestor of the exported desktop main HEAD. */
  async isReviewedCommit(
    commitId: string,
    exportedHead?: string | null
  ): Promise<boolean> {
    if (!this.versioningEnabled || !exportedHead) return false
    return this.gate.withRepositoryOperation(
      "Checking device base commit",
      async (signal) => {
        try {
          const state = await this.graft.status(
            this.canonical.root,
            this.graftStatusOptions(signal)
          )
          if (
            state.currentBranch === "main" &&
            state.currentHead === exportedHead
          ) {
            const plan = await this.graft.planMerge(
              this.canonical.root,
              commitId,
              null,
              { signal }
            )
            return plan.kind === "up_to_date"
          }
          return await this.graft.isAncestor(
            this.canonical.root,
            commitId,
            exportedHead,
            { signal }
          )
        } catch {
          return false
        }
      },
      { preemptible: true }
    )
  }

  /** Export only the existing committed main branch head to this gateway's private cache. */
  async exportPeerHead(
    url: string,
    token: string,
    remote: string,
    lastExportedHead?: string | null
  ): Promise<string | null> {
    if (!this.versioningEnabled) return null
    return this.withSyncTask(() =>
      this.repository.runBackground(
        `peer-export:${remote}`,
        async (signal) => {
          if (this.closed) throw new Error("Space is closed")
          const state = await this.graft.status(
            this.canonical.root,
            this.graftStatusOptions(signal)
          )
          if (
            state.currentBranch !== "main" ||
            !state.currentHead ||
            state.hasConflicts
          )
            return null
          if (lastExportedHead && state.currentHead === lastExportedHead) {
            return state.currentHead
          }
          await this.graft.configurePeer(
            this.canonical.root,
            url,
            token,
            remote
          )
          const pushed = await this.graft.transferPeer(
            this.canonical.root,
            "push",
            signal,
            remote
          )
          return extractPushedBranchHead(pushed, "main") ?? state.currentHead
        },
        { preemptible: true }
      )
    )
  }

  async syncPeerRemote(
    url: string,
    token: string,
    seeded: boolean,
    incomingUrl?: string,
    remote = "eidos-peer",
    incomingRemote = remote,
    lastExportedHead?: string | null
  ): Promise<string | null> {
    return this.withSyncTask(async () => {
      await this.enableVersioning()
      if (!incomingUrl) {
        let head: string | null = null
        let committedDirty = false
        await this.gate.withRepositoryOperation(
          "Preparing device sync",
          async (signal) => {
            const state = await this.graft.status(
              this.canonical.root,
              this.graftStatusOptions(signal)
            )
            if (state.hasConflicts)
              throw new Error("Resolve the current merge before device sync")
            const onMain = state.currentBranch === "main"
            if (
              !state.dirty &&
              onMain &&
              state.currentHead &&
              lastExportedHead &&
              state.currentHead === lastExportedHead
            ) {
              head = state.currentHead
              return
            }
            head = onMain ? (state.currentHead ?? null) : null
            if (state.dirty && onMain) {
              await this.graft.stageAll(
                this.canonical.root,
                this.graftStatusOptions(signal)
              )
              const committed = await this.graft.commit(
                this.canonical.root,
                "Device sync checkpoint",
                { signal }
              )
              head = committed.id
              committedDirty = true
            }
            if (
              onMain &&
              head &&
              lastExportedHead &&
              head === lastExportedHead
            ) {
              return
            }
            await this.graft.configurePeer(
              this.canonical.root,
              url,
              token,
              remote
            )
            const pushed = await this.graft.transferPeer(
              this.canonical.root,
              "push",
              signal,
              remote
            )
            head = extractPushedBranchHead(pushed, "main") ?? head
            if (!head && onMain) {
              const refreshed = await this.graft.status(
                this.canonical.root,
                this.graftStatusOptions(signal)
              )
              if (refreshed.currentBranch === "main") {
                head = refreshed.currentHead ?? null
              }
            }
          }
        )
        if (committedDirty) {
          void this.freshSnapshotAndEmit(true).catch(() => {})
        }
        return head
      }
      await this.gate.withRepositoryOperation(
        "Preparing device sync",
        async (signal) => {
          const state = await this.graft.status(
            this.canonical.root,
            this.graftStatusOptions(signal)
          )
          if (state.hasConflicts)
            throw new Error("Resolve the current merge before device sync")
          if (state.currentBranch !== "main")
            throw new Error(
              "Switch this Space back to the main branch before accepting device changes"
            )
          if (state.dirty) {
            await this.graft.stageAll(
              this.canonical.root,
              this.graftStatusOptions(signal)
            )
            await this.graft.commit(
              this.canonical.root,
              "Device sync checkpoint"
            )
          }
          await this.graft.configurePeer(
            this.canonical.root,
            incomingUrl,
            token,
            incomingRemote
          )
          if (seeded)
            await this.graft.transferPeer(
              this.canonical.root,
              "fetch",
              signal,
              incomingRemote
            )
        }
      )
      if (seeded) {
        const plan: EidosSyncMergePlan =
          await this.gate.withRepositoryOperation(
            "Comparing device versions",
            async (signal) => {
              const current = await this.graft.status(
                this.canonical.root,
                this.graftStatusOptions(signal)
              )
              if (current.currentBranch !== "main")
                throw new Error(
                  "Switch this Space back to the main branch before accepting device changes"
                )
              this.assertGraftPathsSafeForMerge(current)
              const initialPlan = await this.graft.planMerge(
                this.canonical.root,
                `${incomingRemote}/main`,
                current.currentHead ?? null,
                { signal }
              )
              if (initialPlan.kind !== "three_way") return initialPlan
              await this.ensureEidosMergePolicy(signal)
              return this.graft.planMerge(
                this.canonical.root,
                `${incomingRemote}/main`,
                current.currentHead ?? null,
                { signal }
              )
            }
          )
        if (plan.kind === "fast_forward" || plan.kind === "three_way") {
          const merge = await this.applySyncMerge(`${incomingRemote}/main`, {
            expectedHead: plan.expectedHead,
            planToken: plan.planToken,
          })
          if (merge.state === "merging")
            throw new Error(
              "Some changes could not be merged automatically. Both versions are retained; review the conflicting files in Sync settings."
            )
        }
      }
      let exportedHead: string | null = null
      await this.gate.withRepositoryOperation(
        "Sending device updates",
        async (signal) => {
          const postMergeState = await this.graft.status(
            this.canonical.root,
            this.graftStatusOptions(signal)
          )
          const onMain = postMergeState.currentBranch === "main"
          if (
            onMain &&
            postMergeState.currentHead &&
            lastExportedHead &&
            postMergeState.currentHead === lastExportedHead
          ) {
            exportedHead = postMergeState.currentHead
            return
          }
          // Incoming phone history has its own durable Remote. Only reviewed
          // desktop history is published to the Remote downloaded by phones.
          await this.graft.configurePeer(
            this.canonical.root,
            url,
            token,
            remote
          )
          const pushed = await this.graft.transferPeer(
            this.canonical.root,
            "push",
            signal,
            remote
          )
          exportedHead =
            extractPushedBranchHead(pushed, "main") ??
            (onMain ? (postMergeState.currentHead ?? null) : null)
        }
      )
      await this.freshSnapshotAndEmit(true)
      return exportedHead
    })
  }

  private async syncHostedRemoteInternal(
    accessToken: string,
    access: "read_only" | "read_write",
    reportProgress: SyncProgressReporter,
    reportTransfer: SyncTransferProgressReporter,
    action: EidosSyncAction,
    expectedRemoteUrl?: string,
    automatic?: {
      signal: AbortSignal
      prepareMaterialization?: () => Promise<void>
    }
  ): Promise<EidosSyncOutcome> {
    automatic?.signal.throwIfAborted()
    const repositoryOptions = automatic
      ? {
          background: "automatic-sync",
          signal: automatic.signal,
          preemptible: true,
        }
      : { preemptible: true }
    const finish = (
      state: EidosSyncOutcome["state"],
      message: string,
      pulled: boolean,
      pushed: boolean,
      relation: GraftRepositoryStatus,
      materializedPaths: string[] | null = null
    ) =>
      this.syncResult(
        state,
        message,
        pulled,
        pushed,
        relation,
        materializedPaths,
        Boolean(automatic)
      )
    const readStatus = () =>
      automatic
        ? this.repository.runBackground(
            "automatic-sync-status",
            (signal) =>
              this.graft.status(
                this.canonical.root,
                this.graftStatusOptions(
                  AbortSignal.any([signal, automatic.signal])
                )
              ),
            { preemptible: true }
          )
        : this.repository.runForeground((signal) =>
            this.graft.status(
              this.canonical.root,
              this.graftStatusOptions(signal)
            )
          )
    const remoteUrl = await this.officialSyncRemoteUrl(automatic)
    if (!remoteUrl) throw new Error("This Space is not connected to Eidos Sync")
    if (expectedRemoteUrl && remoteUrl !== expectedRemoteUrl)
      throw new Error(
        "The cloud connection changed. Check its status before syncing again."
      )
    await this.gate.withRepositoryOperation(
      "Authenticating Eidos Sync",
      async (signal) => {
        await this.configureHostedSyncRemote(remoteUrl, accessToken, { signal })
      },
      repositoryOptions
    )

    const activeMerge = await this.gate.withRepositoryOperation(
      "Checking for an interrupted merge",
      (signal) =>
        typeof this.graft.getMergeStatusIfAvailable === "function"
          ? this.graft.getMergeStatusIfAvailable(this.canonical.root, {
              signal,
            })
          : Promise.resolve({ state: "none" as const }),
      repositoryOptions
    )
    if (activeMerge.state === "merging" && action !== "fetch") {
      const relation = await readStatus()
      return finish(
        "conflict",
        "A reviewed merge is already in progress. Reopen the conflict workspace to continue or abort it.",
        false,
        false,
        relation
      )
    }

    if (action !== "push")
      reportProgress("fetch", "Fetching Hosted Space history")
    let relation = await this.gate.withRepositoryOperation(
      action === "push"
        ? "Checking local versions for upload"
        : "Fetching Eidos Sync",
      async (signal) => {
        let before = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions(signal)
        )
        this.assertGraftPathsSafeForMerge(before)
        if (
          automatic &&
          before.dirty &&
          access === "read_write" &&
          !before.hasConflicts
        ) {
          // The same staging operation as a manual whole-Space checkpoint:
          // ignored files remain ignored and unsaved editor drafts stay drafts.
          await this.graft.stageAll(
            this.canonical.root,
            this.graftStatusOptions(signal)
          )
          signal.throwIfAborted()
          await this.graft.commit(
            this.canonical.root,
            "Automatic Sync checkpoint",
            { signal }
          )
          before = await this.graft.status(
            this.canonical.root,
            this.graftStatusOptions(signal)
          )
        }
        if (
          !automatic &&
          before.dirty &&
          (action === "pull" || action === "sync")
        ) {
          throw new Error("Create a checkpoint for local changes before Sync")
        }
        // Explicit uploads use the known remote head. The server still enforces
        // ancestry/CAS; rejection leaves local files untouched for a manual fetch.
        if (action === "push") return before
        await this.graft.fetch(this.canonical.root, {
          signal,
          onProgress: reportTransfer,
          ...(automatic ? { automaticTransfer: true as const } : {}),
          ...(action === "pull" || action === "sync"
            ? { forCheckout: true }
            : {}),
        })
        await this.recordSyncHistoryCheck()
        return this.graft.status(
          this.canonical.root,
          this.graftStatusOptions(signal)
        )
      },
      repositoryOptions
    )
    automatic?.signal.throwIfAborted()
    reportProgress("analyze", "Comparing Local and Hosted checkpoints")
    if (action === "fetch") {
      return finish(
        "checked",
        "Remote history checked. Local files and saved versions were not changed.",
        false,
        false,
        relation
      )
    }
    if (relation.hasConflicts || repositorySyncState(relation) === "diverged") {
      return finish(
        "conflict",
        "Local and Hosted history have diverged. No files were replaced. Review History before choosing a recovery path.",
        false,
        false,
        relation
      )
    }
    if (automatic && relation.dirty) {
      return finish(
        "checked",
        "Remote history checked. Local changes are waiting for the next idle Sync.",
        false,
        false,
        relation
      )
    }

    let pulled = false
    let materializedPaths: string[] | null = null
    if (repositorySyncState(relation) === "behind" && action !== "push") {
      if (
        !(await this.repository.runForeground(() =>
          this.graft.operationMaterializesWorktree("applyMerge")
        ))
      ) {
        throw new Error(
          "Graft fast-forward materialization contract is unavailable"
        )
      }
      let shouldApplyFastForward = true
      await automatic?.prepareMaterialization?.()
      automatic?.signal.throwIfAborted()
      let fastForwardPlan: EidosSyncMergePlan | null = null
      const stopProgress = this.gate.subscribe((state) => {
        if (state.phase === "quiescing") {
          reportProgress(
            "drain",
            "Draining writes and closing Eidos File handles"
          )
        } else if (state.phase === "materializing") {
          reportProgress("pull", "Materializing Hosted Space files")
        } else if (state.phase === "validating") {
          reportProgress("validate", "Validating the complete Space")
        } else if (state.phase === "reopening") {
          reportProgress("reopen", "Reopening Eidos File handles")
        }
      })
      try {
        reportProgress(
          "drain",
          "Draining writes and closing Eidos File handles"
        )
        pulled = await this.gate.withMaterialization({
          kind: "pull-hosted-sync",
          ...(automatic
            ? {
                background: "automatic-sync-materialization",
                admit: () => automatic.signal.throwIfAborted(),
              }
            : {}),
          detail: "Updating Space from Eidos Sync",
          beforeClose: async (signal) => {
            const preparationSignal = automatic
              ? AbortSignal.any([signal, automatic.signal])
              : signal
            const current = await this.graft.status(
              this.canonical.root,
              this.graftStatusOptions(preparationSignal)
            )
            if (current.dirty) {
              throw new Error(
                "Space changed after fetch. Create a checkpoint and Sync again."
              )
            }
            if (
              current.hasConflicts ||
              repositorySyncState(current) === "diverged"
            ) {
              throw new Error(
                "Local and Hosted history diverged after fetch. No pull was started."
              )
            }
            shouldApplyFastForward = repositorySyncState(current) === "behind"
            if (!shouldApplyFastForward) return
            fastForwardPlan = await this.graft.planMerge(
              this.canonical.root,
              "origin/main",
              current.currentHead ?? null,
              { signal: preparationSignal }
            )
            if (fastForwardPlan.kind !== "fast_forward") {
              throw new Error(
                "Hosted history changed after fetch. Sync again to review it safely."
              )
            }
          },
          validationPaths: () =>
            shouldApplyFastForward ? (materializedPaths ?? undefined) : [],
          materialize: async (signal) => {
            if (!shouldApplyFastForward) return false
            if (!fastForwardPlan) {
              throw new Error("The fetched fast-forward plan is unavailable")
            }
            const applied = await this.graft.applyMerge(
              this.canonical.root,
              "origin/main",
              fastForwardPlan.expectedHead,
              fastForwardPlan.planToken,
              {
                signal,
                onProgress: reportTransfer,
                onWorktreePaths: (paths) => {
                  materializedPaths = paths
                },
              }
            )
            if (applied.state !== "none") {
              throw new Error(
                "Graft started an unexpected merge for a fast-forward plan"
              )
            }
            return true
          },
        })
      } finally {
        stopProgress()
      }
      if (automatic?.signal.aborted) {
        // A local fast-forward that already crossed the safety boundary must
        // still refresh the visible files, even when focus returned mid-apply.
        await this.freshSnapshotAndEmit(false, materializedPaths)
      }
      automatic?.signal.throwIfAborted()
      relation = await readStatus()
    }

    let pushed = false
    if (repositorySyncState(relation) === "ahead" && action !== "pull") {
      if (access === "read_only") {
        return finish(
          "read-only",
          "Hosted updates are applied, but this subscription cannot push local checkpoints.",
          pulled,
          false,
          relation,
          materializedPaths
        )
      }
      reportProgress("push", "Pushing Local checkpoints to Hosted Space")
      const pushLocalCheckpoints = async () =>
        this.gate.withRepositoryOperation(
          "Pushing Space to Eidos Sync",
          async (signal) => {
            const current = await this.graft.status(
              this.canonical.root,
              this.graftStatusOptions(signal)
            )
            if (current.dirty && action !== "push") {
              throw new Error(
                "Space changed before push. Create a checkpoint and Sync again."
              )
            }
            const currentState = repositorySyncState(current)
            if (
              currentState === "behind" ||
              currentState === "diverged" ||
              current.hasConflicts
            ) {
              throw new Error(
                "Hosted history changed before push. Sync again to re-fetch it."
              )
            }
            await this.graft.push(this.canonical.root, accessToken, {
              signal,
              onProgress: reportTransfer,
              ...(automatic ? { automaticTransfer: true as const } : {}),
            })
          },
          repositoryOptions
        )

      try {
        await pushLocalCheckpoints()
        pushed = true
      } catch (error) {
        // A lost compare-and-swap or an unconfirmed publication can leave the
        // known Remote head stale. Re-fetch and reclassify instead of replaying
        // the rejected push against the old expected head.
        if (!shouldReconcileHostedPush(error)) throw error
        reportProgress(
          "fetch",
          "Hosted history changed while uploading; re-checking"
        )
        relation = await this.gate.withRepositoryOperation(
          "Reconciling Eidos Sync",
          async (signal) => {
            await this.graft.fetch(this.canonical.root, {
              signal,
              onProgress: reportTransfer,
              ...(automatic ? { automaticTransfer: true as const } : {}),
            })
            await this.recordSyncHistoryCheck()
            return this.graft.status(
              this.canonical.root,
              this.graftStatusOptions(signal)
            )
          },
          repositoryOptions
        )
        if (
          relation.hasConflicts ||
          repositorySyncState(relation) === "diverged"
        ) {
          return finish(
            "conflict",
            "Local and Hosted history have diverged. No files were replaced. Review History before choosing a recovery path.",
            pulled,
            false,
            relation,
            materializedPaths
          )
        }
        if (repositorySyncState(relation) === "behind") {
          return finish(
            "checked",
            "Hosted history changed while uploading. Receive the newer versions, then upload again.",
            pulled,
            false,
            relation,
            materializedPaths
          )
        }
        if (repositorySyncState(relation) === "up_to_date") {
          return finish(
            "synced",
            "The upload was already published by another attempt.",
            pulled,
            false,
            relation,
            materializedPaths
          )
        }
        // Ahead or unclassified: the Remote head is unchanged, so one bounded
        // retry with the refreshed compare-and-swap boundary is safe.
        reportProgress("push", "Retrying upload")
        await pushLocalCheckpoints()
        pushed = true
      }
      if (pushed) {
        relation = await readStatus()
      }
    }

    return finish(
      relation.ahead > 0 || relation.behind > 0
        ? "checked"
        : access === "read_only"
          ? "read-only"
          : "synced",
      relation.ahead > 0 || relation.behind > 0
        ? "Saved versions still need to be received or uploaded."
        : access === "read_only"
          ? "This Space is up to date in read-only mode."
          : "Local and Hosted Space history are up to date.",
      pulled,
      pushed,
      relation,
      materializedPaths
    )
  }

  async assertHostedDivergence(accessToken: string): Promise<{
    ahead: number
    behind: number
  }> {
    const remoteUrl = await this.officialSyncRemoteUrl()
    if (!remoteUrl) throw new Error("This Space is not connected to Eidos Sync")
    const relation = await this.gate.withRepositoryOperation(
      "Refreshing conflict state",
      async (signal) => {
        await this.configureHostedSyncRemote(remoteUrl, accessToken, { signal })
        const before = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions(signal)
        )
        if (before.dirty) {
          throw new Error(
            "Create a checkpoint for local changes before conflict recovery"
          )
        }
        await this.graft.fetch(this.canonical.root, { signal })
        await this.recordSyncHistoryCheck()
        return this.graft.status(
          this.canonical.root,
          this.graftStatusOptions(signal)
        )
      }
    )
    if (
      !relation.hasConflicts &&
      repositorySyncState(relation) !== "diverged"
    ) {
      throw new Error(
        "Local and Hosted history are no longer in the recoverable ahead+behind state. Run Sync Now again."
      )
    }
    return { ahead: relation.ahead, behind: relation.behind }
  }

  async getSyncMergeStatus(): Promise<EidosSyncMergeStatus> {
    if (this.systemMergeRecovery) return this.systemMergeRecovery
    const initialized = await fs
      .stat(path.join(this.canonical.root, ".graft"))
      .then((stats) => stats.isDirectory())
      .catch(() => false)
    if (!initialized) return { state: "none" }
    const merge = await this.gate.withRepositoryOperation(
      "Reading merge recovery state",
      (signal) => this.graft.getMergeStatus(this.canonical.root, { signal }),
      { preemptible: true }
    )
    if (this.systemMergeRecovery) return this.systemMergeRecovery
    if (
      merge.state === "merging" &&
      merge.unmergedCount > 0 &&
      !this.systemMergeRecoveryAttempted
    ) {
      this.systemMergeRecoveryAttempted = true
      const recovery = this.materializeMergeOperation(
        "acceptSemanticMergeResult",
        "recover-system-merge",
        "Resuming and validating synchronized changes",
        merge.stateToken,
        async (signal, onWorktreePaths) => {
          const paths = new Set<string>()
          const recovered = await this.resolveEidosSystemMetadataMerges(
            merge,
            signal,
            (changed) => {
              for (const relativePath of changed ?? []) paths.add(relativePath)
            }
          )
          onWorktreePaths([...paths])
          return recovered
        }
      ).then((recovered) => this.completeResolvedMerge(recovered))
      this.systemMergeRecovery = recovery
      try {
        return await recovery
      } catch (error) {
        this.systemMergeRecoveryAttempted = false
        throw error
      } finally {
        this.systemMergeRecovery = null
      }
    }
    // A fully reviewed merge remains undoable until the user completes it.
    // Status refreshes must not finalize manual resolutions as a side effect.
    return merge
  }

  async planHostedMerge(
    accessToken: string,
    reportTransfer?: (progress: GraftTransferProgress) => void
  ): Promise<EidosSyncMergePlan> {
    const remoteUrl = await this.officialSyncRemoteUrl()
    if (!remoteUrl) throw new Error("This Space is not connected to Eidos Sync")
    return this.gate.withRepositoryOperation(
      "Analyzing Local and Hosted merge",
      async (signal) => {
        await this.configureHostedSyncRemote(remoteUrl, accessToken, { signal })
        const before = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions(signal)
        )
        if (before.dirty) {
          throw new Error(
            "Create a checkpoint for local changes before analyzing a merge"
          )
        }
        await this.graft.fetch(this.canonical.root, {
          signal,
          forCheckout: true,
          onProgress: reportTransfer,
        })
        await this.recordSyncHistoryCheck()
        const status = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions(signal)
        )
        this.assertGraftPathsSafeForMerge(status)
        if (status.dirty) {
          throw new Error(
            "Space changed while fetching Hosted history. Create a checkpoint and analyze again."
          )
        }
        await this.ensureEidosMergePolicy(signal)
        // The guarded plan is authoritative. The relationship may have
        // changed since the inspector last rendered (for example after an
        // abort or another device push), so return an up-to-date or
        // fast-forward plan instead of trapping the UI in a stale divergence.
        return this.graft.planMerge(
          this.canonical.root,
          "origin/main",
          status.currentHead,
          { signal }
        )
      },
      { preemptible: true }
    )
  }

  async applyHostedMerge(
    request: EidosSyncMergeApplyRequest,
    reportTransfer?: (progress: GraftTransferProgress) => void
  ): Promise<EidosSyncMergeStatus> {
    return this.applySyncMerge("origin/main", request, reportTransfer)
  }

  private async applySyncMerge(
    revision: string,
    request: EidosSyncMergeApplyRequest,
    reportTransfer?: (progress: GraftTransferProgress) => void
  ): Promise<EidosSyncMergeStatus> {
    const merge = await this.materializeMergeOperation(
      "applyMerge",
      "apply-hosted-merge",
      "Applying and validating synchronized changes",
      null,
      async (signal, onWorktreePaths) => {
        // Graft applies the reviewed plan under HEAD, plan-token, and clean-worktree guards.
        // Avoid a second full Space status scan here; large SQLite files make that duplicate
        // probe visible, while the SDK check remains the atomic authority at mutation time.
        const materializedPaths = new Set<string>()
        const capturePaths = (paths: string[] | null) => {
          for (const relativePath of paths ?? [])
            materializedPaths.add(relativePath)
        }
        let merge = await this.graft.applyMerge(
          this.canonical.root,
          revision,
          request.expectedHead,
          request.planToken,
          { signal, onWorktreePaths: capturePaths, onProgress: reportTransfer }
        )
        if (merge.state === "merging") {
          this.systemMergeRecoveryAttempted = true
          merge = await this.resolveEidosSystemMetadataMerges(
            merge,
            signal,
            capturePaths
          )
        }
        onWorktreePaths([...materializedPaths])
        return merge
      }
    )
    return this.completeResolvedMerge(merge)
  }

  listSyncMergePaths(
    stateToken: string,
    filter: EidosSyncMergePathFilter = "all",
    limit = 100,
    after?: string
  ): Promise<EidosSyncMergePathPage> {
    return this.gate.withRepositoryOperation(
      "Reading merge paths",
      (signal) =>
        this.graft.listMergePaths(this.canonical.root, stateToken, {
          filter,
          limit,
          after,
          signal,
        }),
      { preemptible: true }
    )
  }

  listSyncMergeConflicts(
    stateToken: string,
    relativePath: string,
    limit = 100,
    after?: string
  ): Promise<EidosSyncMergeConflictPage> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.gate.withRepositoryOperation(
      "Reading merge conflicts",
      async (signal) => {
        const page = await this.graft.listMergeConflicts(
          this.canonical.root,
          normalized,
          stateToken,
          { limit, after, signal }
        )
        if (!normalized.toLowerCase().endsWith(".eidos")) return page
        try {
          // A known unresolved data-table conflict prevents the system provider
          // from constructing its seed. Keep the ordinary conflict page instead
          // of repeating the complete three-way analysis just to reject it.
          const hasUnmanagedConflict = page.items.some(
            (conflict) =>
              conflict.status === "unresolved" &&
              conflict.table !== undefined &&
              !EIDOS_FILE_METADATA_TABLES.some(
                (table) => table === conflict.table
              )
          )
          const workspace =
            hasUnmanagedConflict ||
            !page.items.some((conflict) => conflict.status === "unresolved")
              ? null
              : await this.graft.prepareSemanticMerge(
                  this.canonical.root,
                  normalized,
                  EIDOS_SYSTEM_MERGE_PROVIDER,
                  EIDOS_FILE_METADATA_TABLES,
                  stateToken,
                  { signal }
                )
          if (workspace?.record.state === "conflict") {
            const domainConflicts = workspace.record.conflicts
              .map(semanticDomainConflict)
              .filter(
                (conflict): conflict is EidosSystemMergeDomainConflict =>
                  conflict !== null
              )
            if (domainConflicts.length !== workspace.record.conflicts.length) {
              return page
            }
            return {
              ...page,
              items: domainConflicts.map((domain, index) => {
                return {
                  id: `semantic:${domain.objectKind}:${domain.objectId}:${domain.group}:${index}`,
                  path: normalized,
                  pathKind: "sqlite_database" as const,
                  storage: "sqlite_snapshot" as const,
                  kind: "domain",
                  reason: domain.code,
                  status: "unresolved" as const,
                  name:
                    domain.ours.name ??
                    domain.theirs.name ??
                    domain.base.name ??
                    domain.objectId,
                  systemConflict: domain,
                  owner: domain.objectKind,
                  change: domain.group,
                  message: domain.message,
                }
              }),
              nextCursor: null,
            }
          }
          const tableColumns = await this.runtimePool.inspectMergeTableColumns(
            normalized,
            signal
          )
          return {
            ...page,
            items: page.items.map((conflict) => {
              if (conflict.kind !== "row" || !conflict.table) return conflict
              const rowColumns = tableColumns[conflict.table]
              const rowLength = Math.max(
                conflict.baseRow?.length ?? 0,
                conflict.oursRow?.length ?? 0,
                conflict.theirsRow?.length ?? 0
              )
              return rowColumns?.length === rowLength
                ? { ...conflict, rowColumns }
                : conflict
            }),
          }
        } catch {
          // A structurally conflicted candidate may not open yet. Preserve
          // Graft's conflict data so whole-table/file recovery remains usable.
          return page
        }
      },
      { preemptible: true }
    )
  }

  readSyncMergeVersion(
    stateToken: string,
    relativePath: string,
    version: EidosSyncMergeContent["version"]
  ): Promise<EidosSyncMergeContent> {
    return this.gate.withRepositoryOperation(
      `Reading ${version} merge version`,
      (signal) =>
        this.graft.readMergeVersion(
          this.canonical.root,
          normalizeMutableRelativePath(relativePath),
          version,
          stateToken,
          { signal }
        ),
      { preemptible: true }
    )
  }

  diffSyncMergeSqlite(
    stateToken: string,
    relativePath: string,
    from: EidosSyncMergeSqliteVersion,
    to: EidosSyncMergeSqliteVersion,
    options:
      | { mode?: "summary" }
      | {
          mode: "rows"
          table: string
          rowLimit?: number
          rowAfter?: string
        } = {}
  ): Promise<EidosSyncMergeSqliteDiff> {
    return this.gate.withRepositoryOperation(
      `Reading ${from} to ${to} SQLite merge differences`,
      (signal) =>
        this.graft.diffMergeSqlite(
          this.canonical.root,
          normalizeMutableRelativePath(relativePath),
          from,
          to,
          stateToken,
          { ...options, signal }
        ),
      { preemptible: true }
    )
  }

  readSyncMergeSqlitePreview(
    stateToken: string,
    relativePath: string,
    version: EidosSyncMergeSqliteVersion,
    tables: string[]
  ): Promise<EidosSyncMergeSqlitePreview> {
    const normalized = normalizeMutableRelativePath(relativePath)
    if (!normalized.toLowerCase().endsWith(".eidos"))
      throw new Error("Table previews require an Eidos File")
    return this.gate.withRepositoryOperation(
      `Reading ${version} table preview`,
      async (signal) => {
        const previewRoot = path.join(this.stateDirectory, "merge-previews")
        await fs.mkdir(previewRoot, { recursive: true })
        const directory = await fs.mkdtemp(path.join(previewRoot, "input-"))
        const output = path.join(directory, "version.eidos")
        try {
          const exported = await this.graft.exportMergeSqliteVersion(
            this.canonical.root,
            normalized,
            version,
            output,
            stateToken,
            { signal }
          )
          const preview = exported.filePath
            ? await this.runtimePool.readMergeTablePreview(
                exported.filePath,
                tables,
                signal
              )
            : []
          return {
            stateToken: exported.stateToken,
            path: normalized,
            version,
            present: exported.filePath !== null,
            tables: preview,
          }
        } finally {
          await fs.chmod(output, 0o600).catch(() => undefined)
          await fs.rm(directory, {
            recursive: true,
            force: true,
            maxRetries: 3,
            retryDelay: 50,
          })
        }
      },
      { preemptible: true }
    )
  }

  private async withMergeSchemaInputs<T>(
    stateToken: string,
    relativePath: string,
    signal: AbortSignal,
    writable: boolean,
    operation: (options: RuntimeSystemMetadataMergeOptions) => Promise<T>
  ): Promise<T> {
    if (!relativePath.toLowerCase().endsWith(".eidos"))
      throw new Error("Schema merging requires an Eidos File")
    const merge = await this.graft.getMergeStatus(this.canonical.root, {
      signal,
    })
    if (merge.state !== "merging" || merge.stateToken !== stateToken)
      throw Object.assign(new Error("The merge changed; reload it first"), {
        code: "GRAFT_SDK_REPOSITORY_STALE",
      })
    const root = path.join(this.stateDirectory, "merge-previews")
    await fs.mkdir(root, { recursive: true })
    const directory = await fs.mkdtemp(path.join(root, "schema-"))
    try {
      const files = {
        base: path.join(directory, "base.eidos"),
        ours: path.join(directory, "ours.eidos"),
        theirs: path.join(directory, "theirs.eidos"),
      }
      for (const version of ["base", "ours", "theirs"] as const) {
        const exported = await this.graft.exportMergeSqliteVersion(
          this.canonical.root,
          relativePath,
          version,
          files[version],
          stateToken,
          { signal }
        )
        if (!exported.filePath)
          throw new Error(
            "Schema merging requires all three Eidos File versions"
          )
        if (writable) await fs.chmod(files[version], 0o600)
      }
      const resultPath = path.join(directory, "result.eidos")
      if (writable) await fs.copyFile(files.ours, resultPath)
      return await operation({
        basePath: files.base,
        oursPath: files.ours,
        theirsPath: files.theirs,
        resultPath,
        oursKey: merge.localHead,
        theirsKey: merge.hostedHead,
        operationInstant: resolveMonotonicMergeInstant(Date.now(), [
          files.base,
          files.ours,
          files.theirs,
        ]),
      })
    } finally {
      await Promise.all(
        (await fs.readdir(directory)).map((name) =>
          fs.chmod(path.join(directory, name), 0o600).catch(() => undefined)
        )
      )
      await fs.rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 50,
      })
    }
  }

  readSyncMergeSchemaPlan(
    stateToken: string,
    relativePath: string
  ): Promise<EidosSyncMergeSchemaPlan> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.gate.withRepositoryOperation(
      "Reading structure decisions",
      (signal) =>
        this.withMergeSchemaInputs(
          stateToken,
          normalized,
          signal,
          false,
          async (options) => {
            const result = await this.runtimePool.mergeSchema(
              options,
              null,
              signal
            )
            if (!("supported" in result))
              throw new Error("Invalid schema merge plan")
            return result
          }
        ),
      { preemptible: true }
    )
  }

  resolveSyncMergeSchema(
    stateToken: string,
    relativePath: string,
    choices: EidosSyncMergeSchemaChoice[]
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.materializeMergeOperation(
      "normalizeMergeSqliteInputs",
      "resolve-merge-schema",
      `Applying structure decisions for ${normalized}`,
      stateToken,
      (signal, onWorktreePaths) =>
        this.withMergeSchemaInputs(
          stateToken,
          normalized,
          signal,
          true,
          async (options) => {
            const result = await this.runtimePool.mergeSchema(
              options,
              choices,
              signal
            )
            if (!("outcome" in result) || result.outcome !== "merged")
              throw new Error(
                "The Runtime could not safely reconcile the selected structure and its metadata. Review a complete file instead."
              )
            return this.graft.normalizeMergeSqliteInputs(
              this.canonical.root,
              normalized,
              {
                base: options.basePath,
                ours: options.oursPath,
                theirs: options.theirsPath,
              },
              stateToken,
              { signal, onWorktreePaths }
            )
          }
        ),
      [normalized]
    )
  }

  combineSyncMergePath(
    stateToken: string,
    relativePath: string
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    if (!normalized.toLowerCase().endsWith(".eidos")) {
      throw new Error("Automatic metadata merging requires an Eidos File")
    }
    return this.materializeMergeOperation(
      "acceptSemanticMergeResult",
      "combine-merge-path",
      `Combining and validating ${normalized}`,
      stateToken,
      async (signal, onWorktreePaths) => {
        const merge = await this.graft.getMergeStatus(this.canonical.root, {
          signal,
        })
        if (merge.state !== "merging") throw new Error("No active merge")
        return this.resolveEidosSystemMetadataMerges(
          merge,
          signal,
          onWorktreePaths,
          normalized
        )
      }
    )
  }

  resolveSyncMergePath(
    stateToken: string,
    relativePath: string,
    result: EidosSyncMergeChoice
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.materializeMergeOperation(
      "setMergePathResult",
      "resolve-merge-path",
      `Resolving ${normalized}`,
      stateToken,
      (signal, onWorktreePaths) =>
        this.graft.setMergePathResult(
          this.canonical.root,
          normalized,
          result,
          stateToken,
          { signal, onWorktreePaths }
        ),
      [normalized]
    )
  }

  resolveSyncMergeRow(
    stateToken: string,
    relativePath: string,
    table: string,
    identity: number | Record<string, unknown>,
    result: EidosSyncMergeChoice
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.materializeMergeOperation(
      "resolveMergeRow",
      "resolve-merge-row",
      `Resolving a row in ${normalized}`,
      stateToken,
      (signal, onWorktreePaths) =>
        this.graft.resolveMergeRow(
          this.canonical.root,
          normalized,
          table,
          identity,
          result,
          stateToken,
          { signal, onWorktreePaths }
        ),
      [normalized]
    )
  }

  resolveSyncMergeCell(
    stateToken: string,
    relativePath: string,
    table: string,
    identity: number | Record<string, unknown>,
    column: string,
    result: EidosSyncMergeChoice
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    if (!column) throw new Error("Merge column is required")
    return this.materializeMergeOperation(
      "resolveMergeCell",
      "resolve-merge-cell",
      `Resolving ${column} in ${table}`,
      stateToken,
      (signal, onWorktreePaths) =>
        this.graft.resolveMergeCell(
          this.canonical.root,
          normalized,
          table,
          identity,
          column,
          result,
          stateToken,
          { signal, onWorktreePaths }
        ),
      [normalized]
    )
  }

  resolveSyncMergeTable(
    stateToken: string,
    relativePath: string,
    table: string,
    result: EidosSyncMergeChoice
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.materializeMergeOperation(
      "resolveMergeTable",
      "resolve-merge-table",
      `Resolving ${table} in ${normalized}`,
      stateToken,
      (signal, onWorktreePaths) =>
        this.graft.resolveMergeTable(
          this.canonical.root,
          normalized,
          table,
          result,
          stateToken,
          { signal, onWorktreePaths }
        ),
      [normalized]
    )
  }

  unresolveSyncMergePath(
    stateToken: string,
    relativePath: string
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.materializeMergeOperation(
      "unresolveMergePath",
      "unresolve-merge-path",
      `Restoring conflicts in ${normalized}`,
      stateToken,
      (signal, onWorktreePaths) =>
        this.graft.unresolveMergePath(
          this.canonical.root,
          normalized,
          stateToken,
          { signal, onWorktreePaths }
        ),
      [normalized]
    )
  }

  stageSyncMergeSqliteResult(
    stateToken: string,
    relativePath: string
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    if (!normalized.toLowerCase().endsWith(".eidos")) {
      throw new Error("Only Eidos Files can be staged as SQLite merge results")
    }
    return this.gate
      .withMaterialization({
        kind: "stage-merge-sqlite-result",
        detail: `Validating and staging ${normalized}`,
        // The candidate is validated immediately before this explicitly
        // non-materializing Graft operation, so no second validation is needed.
        validationPaths: [],
        beforeClose: async (signal) => {
          const materializes = await this.graft.operationMaterializesWorktree(
            "stageMergeSqliteResult",
            { signal }
          )
          if (materializes) {
            throw new Error(
              "Graft unexpectedly declared stageMergeSqliteResult as a worktree materialization"
            )
          }
          const merge = await this.graft.getMergeStatus(this.canonical.root, {
            signal,
          })
          if (merge.state !== "merging" || merge.stateToken !== stateToken) {
            throw Object.assign(
              new Error("The merge changed; reload it first"),
              { code: "GRAFT_SDK_REPOSITORY_STALE" }
            )
          }
        },
        materialize: async (signal) => {
          // Application-owned recompute must already be present in the
          // candidate. Validate Eidos semantics before Graft captures it.
          await this.validateMaterializedWorktree([normalized])
          return this.graft.stageMergeSqliteResult(
            this.canonical.root,
            normalized,
            stateToken,
            { signal }
          )
        },
      })
      .then(async (result) => {
        this.invalidateGraftStatusCache()
        await this.freshSnapshotAndEmit(true)
        return result
      })
  }

  writeSyncMergeText(
    stateToken: string,
    relativePath: string,
    content: string
  ): Promise<EidosSyncMergeStatus> {
    const normalized = normalizeMutableRelativePath(relativePath)
    return this.materializeMergeOperation(
      "writeAndStageTextResult",
      "write-merge-text",
      `Saving merged text for ${normalized}`,
      stateToken,
      (signal, onWorktreePaths) =>
        this.graft.writeAndStageTextResult(
          this.canonical.root,
          normalized,
          content,
          stateToken,
          { signal, onWorktreePaths }
        ),
      [normalized]
    )
  }

  continueSyncMerge(
    stateToken: string,
    message: string
  ): Promise<EidosSyncMergeStatus> {
    const normalizedMessage = message.trim()
    if (!normalizedMessage || normalizedMessage.length > 200) {
      throw new Error("Merge checkpoint message must be 1–200 characters")
    }
    let fallbackMaterializedPaths: string[] | undefined
    return this.materializeMergeOperation(
      "continueMerge",
      "continue-hosted-merge",
      "Validating and completing the merge checkpoint",
      stateToken,
      async (signal, onWorktreePaths) => {
        // The SDK requires the exact state token whose Eidos File worktree was
        // semantically validated. Handles are already closed at this point.
        await this.validateMaterializedWorktree()
        if (!this.graft.hasExactMergeWorktreePaths?.()) {
          fallbackMaterializedPaths = []
          let after: string | undefined
          do {
            const page = await this.graft.listMergePaths(
              this.canonical.root,
              stateToken,
              {
                filter: "all",
                limit: 100,
                ...(after ? { after } : {}),
                signal,
              }
            )
            fallbackMaterializedPaths.push(
              ...page.items.map((item) => item.path)
            )
            after = page.nextCursor ?? undefined
          } while (after)
        }
        return this.graft.continueMerge(
          this.canonical.root,
          normalizedMessage,
          stateToken,
          { signal, onWorktreePaths }
        )
      },
      // continueMerge can materialize only paths in the active merge. The
      // entire candidate is checked before the commit; revalidate those paths
      // afterward instead of reopening every unchanged Eidos File again.
      () => fallbackMaterializedPaths
    )
  }

  private completeResolvedMerge(
    merge: EidosSyncMergeStatus
  ): Promise<EidosSyncMergeStatus> {
    if (merge.state !== "merging" || merge.unmergedCount > 0) {
      return Promise.resolve(merge)
    }
    return this.continueSyncMerge(
      merge.stateToken,
      DEFAULT_HOSTED_MERGE_MESSAGE
    )
  }

  abortSyncMerge(stateToken: string): Promise<EidosSyncMergeStatus> {
    return this.materializeMergeOperation(
      "abortMerge",
      "abort-hosted-merge",
      "Restoring the pre-merge Local Space",
      stateToken,
      (signal, onWorktreePaths) =>
        this.graft.abortMerge(this.canonical.root, stateToken, {
          signal,
          onWorktreePaths,
        })
    )
  }

  async createLocalRecovery(
    copy: (sourceRoot: string) => Promise<string>
  ): Promise<string> {
    const status = await this.repository.runForeground((signal) =>
      this.graft.status(this.canonical.root, this.graftStatusOptions(signal))
    )
    if (status.dirty) {
      throw new Error(
        "Create a checkpoint for local changes before copying a Recovery Space"
      )
    }
    return this.gate.withMaterialization({
      kind: "copy-local-recovery",
      detail: "Copying Local Space into a Recovery Space",
      materialize: () => copy(this.canonical.root),
    })
  }

  async prepareHostedSync(
    approval: EidosSyncPreflightApproval,
    encrypted = false
  ): Promise<void> {
    await this.assertSyncPreflight(approval)
    const before = await this.repository.runForeground((signal) =>
      this.graft.inspectSpace(
        this.canonical.root,
        this.graftStatusOptions(signal)
      )
    )
    if (!before.available)
      throw new Error(
        before.error ?? "The bundled Graft runtime is unavailable"
      )
    // Reject an existing incompatible connection before changing local history.
    if (encrypted && before.initialized)
      await this.assertEncryptedOriginAvailable()
    await this.enableVersioning()
    const status = await this.repository.runForeground((signal) =>
      this.graft.inspectSpace(
        this.canonical.root,
        this.graftStatusOptions(signal)
      )
    )
    if (status.clean !== true) await this.createCheckpoint("Enable Eidos Sync")
    // Repository preparation must not publish files changed since the review.
    await this.assertSyncPreflight(approval)
    await this.assertHostedSyncReady(encrypted)
  }

  private async assertEncryptedOriginAvailable(): Promise<void> {
    await this.repository.runForeground(async () => {
      const origin = await this.graft.remoteUrl(this.canonical.root)
      if (origin && !(await this.graft.isEncryptedRemote(this.canonical.root)))
        throw Object.assign(
          new Error("This Space already has an ordinary origin"),
          {
            code: "GRAFT_SDK_E2EE_ORIGIN_CONFLICT",
          }
        )
    })
  }

  async assertHostedSyncReady(encrypted = false): Promise<void> {
    if (await this.syncState.read()) return
    const status = await this.repository.runForeground((signal) =>
      this.graft.inspectSpace(
        this.canonical.root,
        this.graftStatusOptions(signal)
      )
    )
    if (!status.available || !status.initialized) {
      throw new Error("Enable Local versioning before Eidos Sync")
    }
    if (status.clean !== true) {
      throw new Error("Create a checkpoint for local changes before Eidos Sync")
    }
    if (encrypted) await this.assertEncryptedOriginAvailable()
  }

  async getVersionChanges(
    limit = 100,
    after?: string
  ): Promise<SpaceVersionDiff> {
    await this.requireInitializedVersioning()
    return this.withVersionRead(
      "version-changes",
      "Reading local changes",
      (signal) =>
        this.graft.workingChanges(this.canonical.root, {
          limit: this.safeVersionPageSize(limit),
          after,
          signal,
          verifyPaths: this.runtimePool.openRelativePaths(),
        })
    )
  }

  async getFileHistory(relativePath: string, cursor?: string) {
    await this.requireInitializedVersioning()
    const safePath = normalizeVersionRelativePath(relativePath)
    return this.withVersionRead(
      "file-history",
      "Reading file history",
      (signal) =>
        this.graft.pathHistory(this.canonical.root, safePath, cursor, signal)
    )
  }

  async restoreTextVersion(request: RestoreTextVersionRequest) {
    const historical = await this.getVersionTextDiff(
      request.revision,
      null,
      request.path
    )
    if (historical.after.state !== "utf8")
      throw new Error(
        "This version has no recoverable text. Select an earlier version."
      )
    const content = historical.after.content
    this.prioritizeLocalWork()
    try {
      const result = await this.gate.withMutation(() =>
        restoreTextVersion(this.canonical.root, request, content)
      )
      this.noteLocalChange()
      return result
    } finally {
      // Writes may have succeeded before an error. Never retain a stale snapshot.
      await this.freshSnapshotAndEmit()
    }
  }

  async getVersionHistory(
    limit = 50,
    after?: string
  ): Promise<SpaceVersionHistory> {
    await this.requireInitializedVersioning()
    return this.withVersionRead(
      "version-history",
      "Reading Space history",
      (signal) =>
        this.graft.history(
          this.canonical.root,
          this.safeVersionPageSize(limit),
          {
            after,
            signal,
          }
        )
    )
  }

  async getVersionDiff(
    commitId: string,
    parentId?: string | null,
    limit = 100,
    after?: string
  ): Promise<SpaceVersionDiff> {
    await this.requireInitializedVersioning()
    this.assertRevisionId(commitId)
    if (parentId) this.assertRevisionId(parentId)
    return this.withVersionRead(
      "version-diff",
      "Reading checkpoint changes",
      (signal) =>
        this.graft.revisionChanges(this.canonical.root, commitId, parentId, {
          limit: this.safeVersionPageSize(limit),
          after,
          signal,
        })
    )
  }

  async getVersionPathDiff(
    relativePath: string,
    commitId?: string | null,
    parentId?: string | null,
    tableName?: string,
    rowAfter?: string
  ): Promise<SpaceVersionDiff> {
    await this.requireInitializedVersioning()
    const normalizedPath = normalizeVersionRelativePath(relativePath)
    if (commitId) this.assertRevisionId(commitId)
    if (parentId) this.assertRevisionId(parentId)
    if (tableName !== undefined && !tableName.trim()) {
      throw new Error("Invalid diff table")
    }
    if (rowAfter !== undefined && (!tableName || !rowAfter.trim())) {
      throw new Error("Invalid row-diff cursor")
    }
    return this.withVersionRead(
      "version-path-diff",
      "Reading file changes",
      async (signal) => {
        const options = {
          signal,
          ...(tableName ? { table: tableName } : {}),
          ...(rowAfter ? { rowAfter } : {}),
          rowLimit: 100,
          ...(!commitId ? { stagedFallback: true } : {}),
          ...(commitId && parentId
            ? { from: parentId, to: commitId }
            : commitId
              ? { root: commitId }
              : {}),
        }
        const diff = await this.graft.sqlitePathDiff(
          this.canonical.root,
          normalizedPath,
          options
        )
        if (!tableName || tableName.startsWith("eidos__")) {
          return diff
        }
        try {
          const fieldsDiff = await this.graft.sqlitePathDiff(
            this.canonical.root,
            normalizedPath,
            {
              signal,
              table: "eidos__fields",
              rowLimit: 1_000,
              ...(!commitId ? { stagedFallback: true } : {}),
              ...(commitId && parentId
                ? { from: parentId, to: commitId }
                : commitId
                  ? { root: commitId }
                  : {}),
            }
          )
          return normalizeEidosTableDiff(
            diff,
            fieldsDiff,
            readEidosPhysicalSchema(
              resolveSpacePath(this.canonical.root, normalizedPath)
            ),
            tableName
          )
        } catch (error) {
          if (signal.aborted) throw error
          return diff
        }
      }
    )
  }

  async getTrackedIgnoredPaths(
    limit = 100,
    after?: string
  ): Promise<GraftTrackedIgnoredPaths> {
    await this.requireInitializedVersioning()
    return this.withVersionRead(
      "version-tracked-ignored",
      "Reading ignored tracked files",
      (signal) =>
        this.graft.trackedIgnored(this.canonical.root, {
          limit: Number.isFinite(limit)
            ? Math.max(1, Math.min(Math.trunc(limit), 1_000))
            : 100,
          after,
          signal,
        })
    )
  }

  async untrackIgnoredPaths(expectedHead: string): Promise<SpaceSnapshot> {
    await this.requireInitializedVersioning()
    this.assertRevisionId(expectedHead)
    await this.gate.withRepositoryOperation(
      "Stopping tracking for ignored files",
      async () => {
        const status = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions()
        )
        if (status.dirty || status.currentHead !== expectedHead) {
          throw new Error(
            "Space changed before ignored files were updated; refresh and try again"
          )
        }
        const paths: string[] = []
        let after: string | undefined
        do {
          const page = await this.graft.trackedIgnored(this.canonical.root, {
            limit: 1_000,
            after,
          })
          paths.push(...page.paths)
          after = page.hasMore ? (page.nextCursor ?? undefined) : undefined
        } while (after)
        if (paths.length === 0) {
          throw new Error("No tracked files match the current ignore rules")
        }
        await this.graft.untrackPaths(this.canonical.root, paths, expectedHead)
        await this.graft.commit(
          this.canonical.root,
          `Stop tracking ${paths.length} ignored ${paths.length === 1 ? "path" : "paths"}`
        )
      }
    )
    this.versioningEnabled = true
    return this.freshSnapshotAndEmit(true)
  }

  async getVersionTextDiff(
    commitId: string,
    parentId: string | null,
    relativePath: string,
    previousRelativePath?: string
  ): Promise<SpaceVersionTextContentDiff> {
    await this.requireInitializedVersioning()
    this.assertRevisionId(commitId)
    if (parentId) this.assertRevisionId(parentId)
    const safePath = normalizeMutableRelativePath(relativePath)
    const safePreviousPath = previousRelativePath
      ? normalizeMutableRelativePath(previousRelativePath)
      : undefined
    return this.withVersionRead(
      "version-text-diff",
      "Reading checkpoint text",
      () =>
        this.graft.revisionTextDiff(
          this.canonical.root,
          commitId,
          parentId,
          safePath,
          EIDOS_LITE_VERSION_TEXT_DIFF_BYTES_MAX,
          safePreviousPath
        )
    )
  }

  async getWorkingTextDiff(
    expectedHead: string | null,
    relativePath: string,
    previousRelativePath?: string
  ): Promise<SpaceVersionTextContentDiff> {
    await this.requireInitializedVersioning()
    if (expectedHead) this.assertRevisionId(expectedHead)
    const safePath = normalizeMutableRelativePath(relativePath)
    const safePreviousPath = previousRelativePath
      ? normalizeMutableRelativePath(previousRelativePath)
      : safePath
    return this.withVersionRead(
      "version-text-diff",
      "Reading local text changes",
      async (signal) => {
        const status = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions(signal)
        )
        if (status.currentHead !== expectedHead) {
          throw new Error(
            "Space history changed; refresh Changes and try again"
          )
        }
        const before = expectedHead
          ? (
              await this.graft.revisionTextDiff(
                this.canonical.root,
                expectedHead,
                null,
                safePreviousPath,
                EIDOS_LITE_VERSION_TEXT_DIFF_BYTES_MAX
              )
            ).after
          : ({ state: "absent" } as const)
        const after = await readWorkingTextContent(
          this.canonical.root,
          safePath,
          EIDOS_LITE_VERSION_TEXT_DIFF_BYTES_MAX
        )
        return { path: safePath, before, after }
      }
    )
  }

  async discardWorkingChanges(
    request: SpaceWorkingChangesDiscardRequest
  ): Promise<SpaceWorkingChangesDiscardResult> {
    await this.requireInitializedVersioning()
    this.assertRevisionId(request.expectedHead)
    if (!request.expectedChangeToken.trim()) {
      throw new Error("Refresh Changes before discarding local edits")
    }
    const normalizedRequest: SpaceWorkingChangesDiscardRequest =
      request.target.kind === "all"
        ? request
        : {
            ...request,
            target: {
              ...request.target,
              path:
                request.target.kind === "folder"
                  ? normalizeMutableRelativePath(request.target.path)
                  : normalizeVersionRelativePath(request.target.path),
            },
          }
    const restoreMaterializes = await this.repository.runForeground(() =>
      this.graft.operationMaterializesWorktree("restorePaths")
    )
    if (!restoreMaterializes) {
      throw new Error("Graft discard materialization contract is unavailable")
    }

    this.cancelVersionReads()
    let plan:
      | {
          previousStatus: GraftRepositoryStatus
          selectedChanges: SpaceVersionPathChange[]
          addedPaths: string[]
          trackedChanges: SpaceVersionPathChange[]
          trackedPaths: string[]
        }
      | undefined
    const completed = await this.gate.withMaterialization({
      kind: "discard-working-changes",
      detail:
        normalizedRequest.target.kind === "all"
          ? "Discarding all local changes"
          : normalizedRequest.target.kind === "folder"
            ? `Discarding local changes in ${normalizedRequest.target.path}`
            : `Discarding local changes to ${normalizedRequest.target.path}`,
      validationPaths: (result) => result.materializedPaths,
      beforeClose: async () => {
        const status = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions()
        )
        if (
          status.currentHead !== request.expectedHead ||
          status.changeToken !== request.expectedChangeToken
        ) {
          throw new Error(
            "Local changes changed before discard started; refresh Changes and try again"
          )
        }
        const selectedChanges = status.changes.filter((change) =>
          workingChangeMatchesTarget(change, normalizedRequest)
        )
        if (selectedChanges.length === 0) {
          throw new Error(
            normalizedRequest.target.kind === "all"
              ? "The Space has no local changes"
              : "The selected file or folder has no local changes"
          )
        }
        const addedPaths = selectedChanges
          .filter(isAddedWorkingChange)
          .map((change) => normalizeVersionRelativePath(change.path))
        for (const relativePath of addedPaths) {
          try {
            const stats = await fs.lstat(
              resolveSpacePath(this.canonical.root, relativePath)
            )
            if (stats.isDirectory()) {
              throw new Error(
                `Discard only supports files; ${relativePath} is a directory`
              )
            }
          } catch (error) {
            if (
              !(
                error instanceof Error &&
                "code" in error &&
                error.code === "ENOENT"
              )
            ) {
              throw error
            }
          }
        }
        const trackedChanges = selectedChanges.filter(
          (change) => !isAddedWorkingChange(change)
        )
        const trackedPaths = [
          ...new Set(
            trackedChanges.flatMap((change) =>
              [change.path, change.previousPath].filter(
                (candidate): candidate is string => Boolean(candidate)
              )
            )
          ),
        ]
          .map(normalizeVersionRelativePath)
          .sort()
        plan = {
          previousStatus: status,
          selectedChanges,
          addedPaths,
          trackedChanges,
          trackedPaths,
        }
      },
      materialize: async (): Promise<CompletedWorkingChangesDiscard> => {
        const currentPlan = plan
        if (!currentPlan) {
          throw new Error("Discard plan is unavailable")
        }
        const {
          previousStatus,
          selectedChanges,
          addedPaths,
          trackedChanges,
          trackedPaths,
        } = currentPlan
        if (trackedPaths.length > 0) {
          await this.graft.restorePaths(
            this.canonical.root,
            request.expectedHead,
            request.expectedHead,
            trackedPaths,
            { requireClean: false }
          )
        }
        for (const change of trackedChanges) {
          if (
            !change.previousPath ||
            change.change.toLowerCase() !== "renamed"
          ) {
            continue
          }
          await this.graft.recordPathMove(
            this.canonical.root,
            normalizeVersionRelativePath(change.path),
            normalizeVersionRelativePath(change.previousPath)
          )
        }
        await Promise.all(
          addedPaths.map((relativePath) =>
            fs.rm(resolveSpacePath(this.canonical.root, relativePath), {
              force: true,
            })
          )
        )
        const selected = new Set(selectedChanges)
        return {
          materializedPaths: [
            ...new Set([...trackedPaths, ...addedPaths]),
          ].sort(),
          previousStatus,
          remainingChanges: previousStatus.changes.filter(
            (change) => !selected.has(change)
          ),
        }
      },
    })
    const { snapshot, changes } =
      await this.discardWorkingChangesSnapshotAndEmit(completed)
    return {
      snapshot,
      paths: completed.materializedPaths,
      changes,
    }
  }

  async restoreCheckpoint(
    commitId: string,
    expectedHead: string
  ): Promise<SpaceSnapshot> {
    await this.requireInitializedVersioning()
    this.assertRevisionId(commitId)
    this.assertRevisionId(expectedHead)
    const initialStatus = await this.repository.runForeground((signal) =>
      this.graft.status(this.canonical.root, this.graftStatusOptions(signal))
    )
    if (initialStatus.dirty) {
      throw new Error(
        "Create a checkpoint for local changes before restoring history"
      )
    }
    if (initialStatus.currentHead !== expectedHead) {
      throw new Error("Space history changed; refresh History before restoring")
    }
    const { paths, restoreMaterializes } = await this.repository.runForeground(
      async () => ({
        paths: await this.graft.materializationPathsBetweenRevisions(
          this.canonical.root,
          commitId,
          expectedHead
        ),
        restoreMaterializes:
          await this.graft.operationMaterializesWorktree("restore"),
      })
    )
    if (paths.length === 0) {
      throw new Error("The Space already matches this checkpoint")
    }
    if (!restoreMaterializes) {
      throw new Error("Graft restore materialization contract is unavailable")
    }

    await this.gate.withMaterialization({
      kind: "restore-checkpoint",
      detail: `Restoring Space checkpoint ${commitId.slice(0, 8)}`,
      materialize: async () => {
        const status = await this.graft.status(
          this.canonical.root,
          this.graftStatusOptions()
        )
        if (status.dirty || status.currentHead !== expectedHead) {
          throw new Error(
            "Space changed before restore started; refresh History and try again"
          )
        }
        await this.graft.restorePaths(
          this.canonical.root,
          commitId,
          expectedHead,
          paths
        )
        return paths
      },
      afterValidate: async (restoredPaths) => {
        await this.graft.stageAll(
          this.canonical.root,
          this.graftStatusOptions()
        )
        await this.graft.commit(
          this.canonical.root,
          `Restore checkpoint ${commitId.slice(0, 8)} (${restoredPaths.length} paths)`
        )
      },
    })
    return this.freshSnapshotAndEmit(true)
  }

  closeEidosFile(sessionId: string): Promise<void> {
    this.sparkRuntimePolicies.delete(sessionId)
    this.pendingEidosFileAssets.delete(sessionId)
    return this.runtimePool.closeSession(sessionId)
  }

  /** The Space-relative path currently bound to a Runtime session, if any. */
  relativePathForRuntime(sessionId: string): string | null {
    for (const [relativePath, current] of this.runtimeSessionByPath) {
      if (current === sessionId) return relativePath
    }
    return null
  }

  resolveUserPath(relativePath: string): string {
    return resolveSpacePath(this.canonical.root, relativePath)
  }

  publishStatePath(): string {
    return path.join(this.stateDirectory, "publish-state.sqlite")
  }

  async createPublishSourceSnapshot(
    relativePath: string,
    destinationPath: string,
    baseSnapshotToken?: string,
    deltaDestinationPath?: string
  ): Promise<GraftSqliteSnapshotCaptureResult | null> {
    const extension = path.extname(relativePath).toLowerCase()
    const sourcePath = this.resolveUserPath(relativePath)
    const info = await fs.lstat(sourcePath)
    if (!info.isFile()) throw new Error("Publish requires an ordinary file")
    const canonicalSource = await fs.realpath(sourcePath)
    const sourceWithinSpace = path.relative(
      this.canonical.root,
      canonicalSource
    )
    if (
      sourceWithinSpace === ".." ||
      sourceWithinSpace.startsWith(`..${path.sep}`) ||
      path.isAbsolute(sourceWithinSpace)
    ) {
      throw new Error("The Publish source symlink escapes this Space")
    }
    const copy = async () =>
      fs.copyFile(canonicalSource, destinationPath, fsConstants.COPYFILE_EXCL)
    if (extension !== ".eidos") {
      await copy()
      return null
    }
    if (this.versioningEnabled) {
      try {
        return await this.graft.captureSqliteSnapshot(this.canonical.root, {
          path: sourceWithinSpace.split(path.sep).join("/"),
          output: destinationPath,
          ...(baseSnapshotToken ? { baseSnapshotToken } : {}),
          ...(baseSnapshotToken && deltaDestinationPath
            ? { deltaOutput: deltaDestinationPath }
            : {}),
        })
      } catch (error) {
        console.warn(
          "Could not capture the Publish source through Graft; using a closed-runtime copy",
          error
        )
        await Promise.all([
          fs.rm(destinationPath, { force: true }),
          ...(deltaDestinationPath
            ? [fs.rm(deltaDestinationPath, { force: true })]
            : []),
        ])
      }
    }
    await this.gate.withClosedRuntimes(
      `Preparing ${path.basename(relativePath)} for Publish`,
      async (signal) => {
        if (signal.aborted) throw new Error("Publish snapshot was cancelled")
        await copy()
      }
    )
    return null
  }

  async collectPublishedFormResponses<T>(
    relativePath: string,
    collect: (
      filePath: string,
      attachmentRoot: string,
      signal: AbortSignal
    ) => Promise<T>
  ): Promise<T> {
    const normalized = normalizeMutableRelativePath(relativePath)
    if (!normalized.toLowerCase().endsWith(".eidos")) {
      throw new Error("Form responses can only be collected into an Eidos File")
    }
    const sourcePath = this.resolveUserPath(normalized)
    const canonicalSource = await fs.realpath(sourcePath)
    if (path.relative(sourcePath, canonicalSource) !== "") {
      throw new Error("The Form Collector source cannot be a symbolic link")
    }
    const sourceWithinSpace = path.relative(
      this.canonical.root,
      canonicalSource
    )
    if (
      sourceWithinSpace === ".." ||
      sourceWithinSpace.startsWith(`..${path.sep}`) ||
      path.isAbsolute(sourceWithinSpace)
    ) {
      throw new Error("The Form Collector source symlink escapes this Space")
    }
    const result = await this.gate.withMaterialization({
      kind: "publish-collect",
      detail: `Collecting responses into ${path.basename(normalized)}`,
      validationPaths: [normalized],
      materialize: (signal) =>
        collect(canonicalSource, path.dirname(canonicalSource), signal),
    })
    this.invalidateGraftStatusCache()
    await this.freshSnapshotAndEmit(true, [normalized])
    return result
  }

  clearHostedSyncCredentials(): Promise<void> {
    return this.repository.runForeground(() =>
      this.graft.clearHttpCredentials(this.canonical.root)
    )
  }

  unlockEncryptedSync(
    input: GraftEncryptedInput,
    assertCurrent: () => void = () => undefined,
    signal?: AbortSignal,
    automatic?: { signal: AbortSignal }
  ): Promise<unknown> {
    return this.gate.withRepositoryOperation(
      "Unlocking encrypted Sync",
      async (gateSignal) => {
        const operationSignal = signal
          ? AbortSignal.any([gateSignal, signal])
          : gateSignal
        operationSignal.throwIfAborted()
        assertCurrent()
        if (
          (await this.officialSyncRemoteUrl(
            automatic ? { signal: operationSignal } : undefined
          )) !== input.connection.url
        )
          throw new Error("The cloud connection changed before unlocking")
        try {
          return await this.graft.encryptedSync(
            this.canonical.root,
            "unlock",
            input,
            {
              signal: operationSignal,
            }
          )
        } catch (error) {
          if (automatic && operationSignal.aborted)
            throw new DOMException(
              "Automatic unlock yielded to foreground work",
              "AbortError"
            )
          throw error
        }
      },
      automatic
        ? {
            background: "automatic-sync-unlock",
            signal: automatic.signal,
            preemptible: true,
          }
        : undefined
    )
  }

  hasEncryptedSync(automatic?: { signal: AbortSignal }): Promise<boolean> {
    if (this.readOnly) return Promise.resolve(false)
    return automatic
      ? this.repository.runBackground(
          "automatic-sync-encryption",
          (signal) =>
            this.graft.isEncryptedRemote(this.canonical.root, {
              signal: AbortSignal.any([signal, automatic.signal]),
            }),
          { preemptible: true }
        )
      : this.graft.isEncryptedRemote(this.canonical.root)
  }
  encryptedSyncStatus(automatic?: { signal: AbortSignal }) {
    this.assertWritable()
    return automatic
      ? this.repository.runBackground(
          "automatic-sync-encryption-status",
          (signal) =>
            this.graft.encryptedSyncStatus(this.canonical.root, {
              signal: AbortSignal.any([signal, automatic.signal]),
            }),
          { preemptible: true }
        )
      : this.graft.encryptedSyncStatus(this.canonical.root)
  }
  lockEncryptedSync() {
    this.assertWritable()
    return this.graft.lockEncryptedSync(this.canonical.root)
  }

  verifyGraftCrashRecoveryForTesting(): Promise<boolean> {
    if (!process.env.EIDOS_LITE_SMOKE_RESULT) {
      throw new Error("Graft crash recovery probe is available only to smoke")
    }
    return this.gate.withRepositoryOperation(
      "Testing Graft utility recovery",
      () => this.graft.verifyCrashRecoveryForTesting(this.canonical.root)
    )
  }

  verifyRuntimeCrashRecoveryForTesting(sessionId: string): Promise<boolean> {
    return this.runtimePool.verifyCrashRecoveryForTesting(sessionId)
  }

  close(): Promise<void> {
    this.closeInFlight ??= this.closeInternal()
    return this.closeInFlight
  }

  private async closeInternal(): Promise<void> {
    this.textSearch?.controller.abort()
    this.watcher.close()
    await this.watcherRefreshTail.catch(() => undefined)
    this.cancelVersionReads()
    for (const timer of this.ignoreReconciliationTimers.values()) {
      clearTimeout(timer)
    }
    this.ignoreReconciliationTimers.clear()
    for (const key of this.backgroundIgnoreKeys) this.repository.cancel(key)
    this.backgroundIgnoreKeys.clear()
    const backgroundStatus = this.graftStatusRefresh?.promise
    this.cancelGraftStatusRefresh(true)
    await backgroundStatus?.catch(() => undefined)
    this.closed = true
    clearTimeout(this.markdownLinkIdleTimer)
    const idleMarkdownWorker = this.idleMarkdownLinkWorker
    this.idleMarkdownLinkWorker = null
    if (idleMarkdownWorker)
      await this.closeMarkdownLinkWorker(idleMarkdownWorker)
    await this.refreshInFlight?.catch(() => undefined)
    await this.catalogScan?.catch(() => undefined)
    await this.gate.close()
    for (const worker of this.markdownLinkWorkers) worker.abort()
    await Promise.allSettled(
      [...this.markdownLinkWorkers].map((worker) =>
        this.closeMarkdownLinkWorker(worker)
      )
    )
    await Promise.allSettled([...this.closingMarkdownLinkWorkers])
    await this.runtimePool.destroy()
    await this.graft.close()
    this.changeListeners.clear()
    this.markdownWatchers.clear()
    this.pendingEidosFileAssets.clear()
    this.runtimeExternalChangeState.clear()
    this.runtimeSessionByPath.clear()
    this.fileIssuesByPath.clear()
    this.ignoreInspectionCache.clear()
    this.directoryEntriesCache.clear()
    this.graftStatusCache = null
    this.cancelGraftStatusRefresh(true)
  }

  private async commitCheckpoint(
    message: string,
    paths?: string[]
  ): Promise<CompletedCheckpoint> {
    let completed: CompletedCheckpoint | null = null
    // A checkpoint only reads the worktree and advances Graft's index/history; it never
    // materializes files back into the Space. SQLite staging uses a consistent online backup,
    // so edits that arrive while the checkpoint is being created safely remain as newer local
    // changes instead of freezing the editor for the duration of a large diff.
    await this.gate.withRepositoryOperation(
      "Creating a local Space checkpoint",
      async () => {
        const status = await this.graft.inspectSpace(
          this.canonical.root,
          this.graftStatusOptions()
        )
        if (!status.available)
          throw new Error(
            status.error ?? "The bundled Graft runtime is unavailable"
          )
        if (!status.initialized)
          throw new Error(
            "Enable local Space versioning before creating a checkpoint"
          )
        if (status.clean)
          throw new Error("There are no local changes to checkpoint")
        if (paths)
          await this.graft.stageSelected(
            this.canonical.root,
            paths,
            this.graftStatusOptions()
          )
        else
          await this.graft.stageAll(
            this.canonical.root,
            this.graftStatusOptions()
          )
        const commit = await this.graft.commit(this.canonical.root, message)
        completed = {
          currentHead: commit.id,
          previousStatus: status,
        }
      }
    )
    if (!completed) throw new Error("There are no local changes to checkpoint")
    return completed
  }

  private async checkpointSnapshotAndEmit(
    checkpoint: CompletedCheckpoint
  ): Promise<SpaceSnapshot> {
    this.invalidateGraftStatusCache()
    const previousSync = checkpoint.previousStatus.sync
    const ahead = previousSync ? previousSync.ahead + 1 : 1
    const behind = previousSync?.behind ?? 0
    const sync =
      previousSync || this.syncHistoryState
        ? {
            state:
              ahead > 0 && behind > 0
                ? ("diverged" as const)
                : ahead > 0
                  ? ("ahead" as const)
                  : behind > 0
                    ? ("behind" as const)
                    : ("up_to_date" as const),
            ...(previousSync?.remoteHead
              ? { remoteHead: previousSync.remoteHead }
              : {}),
            ahead,
            behind,
          }
        : undefined
    // Stage + commit already established the new history boundary. Do not make
    // Save version wait for another whole-worktree classification: Graft
    // invalidates its status cache after a commit, and rebuilding it can reread a
    // very large SQLite file even though the version is already durable. Publish
    // the new HEAD immediately and serialize the authoritative dirty check in the
    // background so edits made during the checkpoint remain safe.
    const pendingStatus: GraftSpaceStatus = {
      available: true,
      backend: this.graft.backend,
      version:
        checkpoint.previousStatus.version ?? this.graft.expectedVersion(),
      expectedVersion: this.graft.expectedVersion(),
      initialized: true,
      currentHead: checkpoint.currentHead,
      checking: true,
      ...(checkpoint.previousStatus.generation === undefined
        ? {}
        : { generation: checkpoint.previousStatus.generation + 1 }),
      changeToken: `checkpoint:${checkpoint.currentHead}`,
      ...(sync ? { sync } : {}),
    }
    this.lastKnownGraftStatus = pendingStatus
    const snapshot = await this.readSnapshot(false, pendingStatus)
    for (const listener of this.changeListeners) listener(snapshot)
    this.scheduleGraftStatusRefresh()
    return snapshot
  }

  private async discardWorkingChangesSnapshotAndEmit(
    completed: CompletedWorkingChangesDiscard
  ): Promise<{
    snapshot: SpaceSnapshot
    changes: SpaceVersionDiff
  }> {
    this.invalidateGraftStatusCache()
    const previous = completed.previousStatus
    const currentHead = previous.currentHead
    if (!currentHead) {
      throw new Error("Discarded working changes without a current checkpoint")
    }
    const remainingChanges = [...completed.remainingChanges].sort(
      (left, right) => left.path.localeCompare(right.path)
    )
    // The selected paths have already been restored and validated. Publish
    // that exact local result without waiting for Graft to classify the whole
    // worktree again. The omitted change token prevents another destructive
    // action until the immediate background refresh supplies a fresh token.
    const pendingStatus: GraftSpaceStatus = {
      available: true,
      backend: this.graft.backend,
      version: this.graft.expectedVersion(),
      expectedVersion: this.graft.expectedVersion(),
      initialized: true,
      clean: remainingChanges.length === 0,
      changedPaths: remainingChanges.length,
      currentHead,
      checking: true,
      ...(previous.generation === undefined
        ? {}
        : { generation: previous.generation + 1 }),
      ...(previous.sync ? { sync: previous.sync } : {}),
    }
    this.lastKnownGraftStatus = pendingStatus
    const directoriesToRefresh = this.invalidateDirectoryCaches(
      completed.materializedPaths
    )
    await Promise.all(
      directoriesToRefresh.map((relativePath) =>
        this.loadDirectoryEntries(relativePath, false)
      )
    )
    const current = await this.readSnapshot(false, pendingStatus)
    const snapshot = {
      ...current,
      materializedPaths: [...completed.materializedPaths],
    }
    for (const listener of this.changeListeners) listener(snapshot)
    this.scheduleGraftStatusRefresh(0)

    const page = remainingChanges.slice(0, 100)
    return {
      snapshot,
      changes: {
        currentHead,
        currentBranch: previous.currentBranch,
        from: currentHead,
        to: null,
        paths: page,
        files: [],
        totalPaths: remainingChanges.length,
        hasMore: remainingChanges.length > page.length,
        nextCursor:
          remainingChanges.length > page.length
            ? (page.at(-1)?.path ?? null)
            : null,
      },
    }
  }

  private async readSnapshot(
    scheduleGraftStatus: boolean,
    authoritativeGraftStatus?: GraftSpaceStatus,
    completingMove = false
  ): Promise<SpaceSnapshot> {
    if (!completingMove) await this.pathMoveInFlight
    const reconciledFileIssues = await this.runtimePool.reconcilePaths(() =>
      ["ready", "syncing"].includes(this.gate.current().phase)
    )
    for (const issue of reconciledFileIssues) {
      this.fileIssuesByPath.set(issue.relativePath, issue)
    }
    // A Space snapshot is the local browsing boundary. Version state is filled in
    // progressively and must not delay the first usable tree.
    await this.loadDirectoryEntries("", false)
    if (!completingMove) await this.pathMoveInFlight
    const entries = this.buildCachedTree()
    const graft =
      authoritativeGraftStatus ??
      this.graftStatusCache ??
      this.pendingGraftStatus()
    if (
      !authoritativeGraftStatus &&
      !this.graftStatusCache &&
      scheduleGraftStatus
    ) {
      this.scheduleGraftStatusRefresh()
    }
    return this.buildSnapshot(entries, graft)
  }

  private pendingGraftStatus(): GraftSpaceStatus {
    if (this.lastKnownGraftStatus) {
      return {
        ...this.lastKnownGraftStatus,
        checking: true,
      }
    }
    return {
      available: true,
      backend: this.graft.backend,
      version: this.graft.expectedVersion(),
      expectedVersion: this.graft.expectedVersion(),
      initialized: this.versioningEnabled,
      checking: this.versioningEnabled,
    }
  }

  private graftStatusOptions(signal?: AbortSignal): {
    signal?: AbortSignal
    verifyPaths: string[]
  } {
    return {
      ...(signal ? { signal } : {}),
      verifyPaths: this.runtimePool.openRelativePaths(),
    }
  }

  private async refreshGraftStatus(
    authoritative = false
  ): Promise<GraftSpaceStatus> {
    for (;;) {
      try {
        return await this.readGraftStatus(authoritative)
      } catch (error) {
        // An explicit refresh may join a background scan that foreground work
        // cancels. Retry that read at foreground priority instead of leaking an
        // internal scheduling cancellation to the renderer.
        if (
          !authoritative ||
          this.closed ||
          !(error instanceof Error) ||
          error.name !== "AbortError"
        ) {
          throw error
        }
      }
    }
  }

  private async readGraftStatus(
    authoritative: boolean
  ): Promise<GraftSpaceStatus> {
    if (this.readOnly) return this.pendingGraftStatus()
    const epoch = this.graftStatusEpoch
    const activeRefresh = this.graftStatusRefresh
    if (activeRefresh) {
      if (activeRefresh.epoch === epoch) {
        if (authoritative) activeRefresh.authoritative = true
        return activeRefresh.promise
      }
      // An invalidation does not abort a repository read that is already useful.
      // Let it settle, discard the stale generation, then perform exactly one
      // follow-up read for the latest generation.
      await activeRefresh.promise.catch(() => undefined)
      if (this.closed) throw new Error("Space is closed")
      return this.refreshGraftStatus(authoritative)
    }
    const readStatus = (signal: AbortSignal) =>
      this.graft.inspectSpace(
        this.canonical.root,
        this.graftStatusOptions(signal)
      )
    const promise = authoritative
      ? this.repository.runForeground(readStatus, {
          key: "graft-status",
          preemptible: true,
        })
      : this.repository.runBackground("graft-status", readStatus, {
          preemptible: true,
        })
    this.graftStatusRefresh = { epoch, authoritative, promise }
    let status: GraftSpaceStatus
    try {
      status = await promise
    } finally {
      if (this.graftStatusRefresh?.promise === promise) {
        this.graftStatusRefresh = null
      }
    }
    if (!this.closed && this.graftStatusEpoch !== epoch) {
      return this.refreshGraftStatus(authoritative)
    }
    if (!this.closed) {
      this.graftStatusCache = status
      this.lastKnownGraftStatus = status
    }
    return status
  }

  private scheduleGraftStatusRefresh(
    delayMs = BACKGROUND_GRAFT_STATUS_DELAY_MS
  ): void {
    if (this.readOnly) return
    if (this.graftStatusTimer) {
      if (delayMs > 0) return
      clearTimeout(this.graftStatusTimer)
      this.graftStatusTimer = null
    }
    if (
      this.closed ||
      this.gate.hasActiveMutations() ||
      this.graftStatusCache ||
      this.graftStatusRefresh
    ) {
      return
    }
    this.graftStatusTimer = setTimeout(() => {
      this.graftStatusTimer = null
      void this.refreshGraftStatus()
        .then(() => this.emitCachedOperationSnapshot())
        .catch(() => undefined)
    }, delayMs)
  }

  private prioritizeLocalWork(): void {
    if (this.graftStatusTimer) {
      clearTimeout(this.graftStatusTimer)
      this.graftStatusTimer = null
    }
    for (const timer of this.ignoreReconciliationTimers.values()) {
      clearTimeout(timer)
    }
    this.ignoreReconciliationTimers.clear()
    for (const key of this.backgroundIgnoreKeys) this.repository.cancel(key)
    this.backgroundIgnoreKeys.clear()
    if (this.graftStatusRefresh && !this.graftStatusRefresh.authoritative) {
      // Local data is the latency-critical path and must not wait or compete with
      // an optional repository refresh. Cancellation is best-effort if Graft has
      // already entered a non-interruptible cold open; the delayed reschedule keeps
      // that case away from normal click-to-open and edit paths.
      this.cancelGraftStatusRefresh()
    }
  }

  private async loadDirectoryEntries(
    relativePath: string,
    respectIgnores = this.graftSessionOpen()
  ): Promise<void> {
    const key = relativePath === "." ? "" : relativePath
    if (this.directoryEntriesCache.has(key)) return
    const epoch = this.directoryEpoch
    const pending = this.directoryReads.get(key)
    if (pending?.epoch === epoch) return pending.promise
    const promise = this.readDirectoryEntries(key, respectIgnores, epoch)
    this.directoryReads.set(key, { epoch, promise })
    try {
      await promise
    } finally {
      if (this.directoryReads.get(key)?.promise === promise)
        this.directoryReads.delete(key)
    }
  }

  private async readDirectoryEntries(
    key: string,
    respectIgnores: boolean,
    epoch: number
  ): Promise<void> {
    const entries = (
      await listSpaceDirectory(
        this.canonical.root,
        key || null,
        respectIgnores
          ? {
              includeIgnored: true,
              ignoredPaths: async (relativePaths) => {
                const ignored = await this.inspectIgnores(relativePaths)
                return new Set(
                  [...ignored.entries()]
                    .filter(([, inspection]) =>
                      this.shouldPruneIgnored(inspection)
                    )
                    .map(([ignoredPath]) => ignoredPath)
                )
              },
            }
          : {}
      )
    ).filter((entry) => !isEidosDatabaseSidecar(entry.relativePath))
    if (epoch !== this.directoryEpoch) {
      await this.loadDirectoryEntries(key, respectIgnores)
      return
    }
    this.directoryEntriesCache.set(key, entries)
    if (!respectIgnores)
      this.reconcileDirectoryIgnoresInBackground(key, entries)
  }

  private reconcileDirectoryIgnoresInBackground(
    relativePath: string,
    entries: readonly SpaceTreeEntry[]
  ): void {
    if (!this.versioningEnabled || entries.length === 0 || this.closed) return
    const existingTimer = this.ignoreReconciliationTimers.get(relativePath)
    if (existingTimer) clearTimeout(existingTimer)
    const timer = setTimeout(() => {
      this.ignoreReconciliationTimers.delete(relativePath)
      if (this.closed) return
      const candidatePaths = entries.map((entry) => entry.relativePath)
      void this.inspectIgnores(candidatePaths, "background")
        .then((inspections) => {
          if (this.closed) return
          const current = this.directoryEntriesCache.get(relativePath)
          if (!current) return
          const filtered = current.map((entry) => {
            const inspection = inspections.get(entry.relativePath)
            return {
              ...entry,
              ignored: inspection
                ? this.shouldPruneIgnored(inspection)
                : entry.ignored,
            }
          })
          if (
            filtered.every(
              (entry, index) =>
                Boolean(entry.ignored) === Boolean(current[index].ignored)
            )
          )
            return
          this.directoryEntriesCache.set(relativePath, filtered)
          this.emitCachedOperationSnapshot()
        })
        .catch(() => undefined)
    }, BACKGROUND_GRAFT_IGNORE_DELAY_MS)
    this.ignoreReconciliationTimers.set(relativePath, timer)
  }

  private async reloadDirectoryEntries(
    relativePaths: readonly string[],
    respectIgnores: boolean
  ): Promise<void> {
    const sorted = [...new Set(["", ...relativePaths])].sort(
      (left, right) => left.split("/").length - right.split("/").length
    )
    for (const relativePath of sorted) {
      try {
        await this.loadDirectoryEntries(relativePath, respectIgnores)
      } catch (error) {
        if (
          relativePath &&
          error instanceof Error &&
          "code" in error &&
          ["ENOENT", "ENOTDIR"].includes(String(error.code))
        ) {
          continue
        }
        throw error
      }
    }
  }

  private buildCachedTree(relativePath = ""): SpaceTreeEntry[] {
    return (this.directoryEntriesCache.get(relativePath) ?? []).map((entry) => {
      if (entry.kind !== "directory") return entry
      const children = this.directoryEntriesCache.get(entry.relativePath)
      return {
        ...entry,
        children: children ? this.buildCachedTree(entry.relativePath) : [],
        childrenLoaded: children !== undefined,
      }
    })
  }

  private graftSessionOpen(): boolean {
    return typeof this.graft.hasOpenSession === "function"
      ? this.graft.hasOpenSession()
      : false
  }

  private async ensureAncestorDirectoriesLoaded(
    relativePath: string
  ): Promise<void> {
    const normalized = normalizeMutableRelativePath(relativePath)
    const segments = normalized.split("/").slice(0, -1)
    if (segments.length === 0) return
    let current = ""
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment
      // Navigation to a known local file must not wait for repository ignore
      // inspection. Versioning can reconcile Explorer filtering afterwards.
      await this.loadDirectoryEntries(current, false)
    }
    this.emitCachedOperationSnapshot()
  }

  private buildSnapshot(
    entries: SpaceTreeEntry[],
    graft: GraftSpaceStatus
  ): SpaceSnapshot {
    const fileIssues = [...this.fileIssuesByPath.values()]
    const { sync: repositorySync, ...graftStatus } = graft
    const checkedAtMs = this.syncHistoryState
      ? Date.parse(this.syncHistoryState.lastCheckedAt)
      : Number.NaN
    const sync = this.syncHistoryState
      ? {
          state: repositorySync?.state ?? ("unknown" as const),
          ...(repositorySync?.localHead
            ? { localHead: repositorySync.localHead }
            : {}),
          ...(repositorySync?.remoteHead
            ? { remoteHead: repositorySync.remoteHead }
            : {}),
          ...(repositorySync?.commonAncestor
            ? { commonAncestor: repositorySync.commonAncestor }
            : {}),
          ahead: repositorySync?.ahead ?? 0,
          behind: repositorySync?.behind ?? 0,
          ...(Number.isFinite(checkedAtMs) ? { checkedAtMs } : {}),
        }
      : undefined
    return {
      id: this.canonical.id,
      ...(this.readOnly ? { readOnly: true } : {}),
      sequence: ++snapshotSequence,
      cloudSyncConnection:
        this.cloudSyncConnection || Boolean(this.syncHistoryState),
      name: this.canonical.name,
      displayPath: this.canonical.displayPath,
      entries,
      eidosFileCount: flattenSpaceTree(entries).filter(
        (entry) => entry.kind === "eidos"
      ).length,
      operation: this.gate.current(),
      graft: {
        ...graftStatus,
        initialized: this.versioningEnabled && graft.initialized,
        ...(sync ? { sync } : {}),
      },
      invalidatedSessionIds: fileIssues.flatMap((issue) =>
        issue.sessionId ? [issue.sessionId] : []
      ),
      fileIssues,
    }
  }

  private async recordSyncHistoryCheck(): Promise<void> {
    try {
      this.syncHistoryState = await this.syncState.markChecked()
    } catch (error) {
      console.warn("Could not cache the latest Space Sync check", error)
    }
  }

  private async inspectIgnores(
    relativePaths: readonly string[],
    priority: "foreground" | "background" = "foreground"
  ): Promise<Map<string, GraftIgnoreInspection>> {
    const normalized = [
      ...new Set(
        relativePaths.map((relativePath) => relativePath.split("\\").join("/"))
      ),
    ]
    if (!this.versioningEnabled) {
      return new Map(
        normalized.map((relativePath) => [
          relativePath,
          {
            path: relativePath,
            isIgnored: false,
            isTracked: false,
            isDirectory: false,
            hasTrackedDescendants: false,
          },
        ])
      )
    }
    const missing = normalized.filter(
      (relativePath) => !this.ignoreInspectionCache.has(relativePath)
    )
    if (missing.length > 0) {
      const inspect = (signal: AbortSignal) =>
        this.graft.inspectIgnores(this.canonical.root, missing, { signal })
      let inspections: GraftIgnoreInspection[]
      if (priority === "background") {
        const key = `ignore:${missing.join("\u0000")}`
        this.backgroundIgnoreKeys.add(key)
        try {
          inspections = await this.repository.runBackground(key, inspect, {
            preemptible: true,
          })
        } finally {
          this.backgroundIgnoreKeys.delete(key)
        }
      } else {
        inspections = await this.repository.runForeground(inspect)
      }
      for (const inspection of inspections) {
        this.ignoreInspectionCache.set(inspection.path, inspection)
      }
    }
    return new Map(
      normalized.flatMap((relativePath) => {
        const inspection = this.ignoreInspectionCache.get(relativePath)
        return inspection ? [[relativePath, inspection]] : []
      })
    )
  }

  private shouldPruneIgnored(inspection: GraftIgnoreInspection): boolean {
    return (
      inspection.isIgnored &&
      !inspection.isTracked &&
      !(inspection.isDirectory && inspection.hasTrackedDescendants)
    )
  }

  private async syncResult(
    state: EidosSyncOutcome["state"],
    message: string,
    pulled: boolean,
    pushed: boolean,
    relation: {
      ahead: number
      behind: number
      currentHead?: string | null
      sync?: SpaceSyncHistoryStatus
    },
    materializedPaths: string[] | null = null,
    automatic = false
  ): Promise<EidosSyncOutcome> {
    return {
      state,
      message,
      pulled,
      pushed,
      ...(pulled ? { materializedPaths } : {}),
      ...(relation.sync?.localHead || relation.currentHead
        ? {
            localHead:
              relation.sync?.localHead ?? relation.currentHead ?? undefined,
          }
        : {}),
      ...(relation.sync?.remoteHead
        ? { remoteHead: relation.sync.remoteHead }
        : {}),
      ...(relation.sync?.commonAncestor
        ? { commonAncestor: relation.sync.commonAncestor }
        : {}),
      ahead: relation.ahead,
      behind: relation.behind,
      snapshot: await this.freshSnapshotAndEmit(
        !automatic,
        pulled ? materializedPaths : undefined
      ),
    }
  }

  private async assertCopyTreeIsPortable(sourcePath: string): Promise<void> {
    const pending = [sourcePath]
    while (pending.length > 0) {
      const current = pending.pop()
      if (!current) continue
      normalizeMutableRelativePath(
        path.relative(this.canonical.root, current).split(path.sep).join("/")
      )
      const stats = await fs.lstat(current)
      if (stats.isSymbolicLink()) {
        throw new Error("Space symlinks cannot be copied")
      }
      if (!stats.isDirectory()) {
        if (!stats.isFile()) {
          throw new Error("Only ordinary files and folders can be copied")
        }
        continue
      }
      const children = await fs.readdir(current)
      for (const child of children) {
        if (child.toLowerCase() === ".graft") {
          throw new Error("Nested .graft directories cannot be copied")
        }
        pending.push(path.join(current, child))
      }
    }
  }

  private handleStableWatcherChange(
    relativePaths: readonly string[]
  ): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (this.pathMoveInFlight) {
      this.collectMoveWatcherPaths(relativePaths)
      return Promise.resolve()
    }
    this.notifyMarkdownWatchers(relativePaths)
    return this.gate.withRuntimeRead(() =>
      this.handleStableWatcherChangeWithRuntime(relativePaths)
    )
  }

  private async handleStableWatcherChangeWithRuntime(
    relativePaths: readonly string[]
  ): Promise<void> {
    const normalizedPaths = [
      ...new Set(relativePaths.map(normalizedWatcherPath)),
    ]
    const databasePaths = [
      ...new Set(
        normalizedPaths.flatMap((relativePath) => {
          const databasePath = eidosDatabasePath(relativePath)
          return databasePath ? [databasePath] : []
        })
      ),
    ]
    const explorerPaths =
      await this.explorerPathsForWatcherChange(normalizedPaths)
    if (this.pathMoveInFlight) {
      this.collectMoveWatcherPaths(relativePaths)
      return
    }
    if (normalizedPaths.length === 0 || explorerPaths.length > 0) {
      void this.pathIndex.applyChanges(explorerPaths).catch(() => undefined)
    }
    this.invalidateGraftStatusCache()

    const externalChangePaths =
      await this.detectExternalEidosFileChanges(databasePaths)
    const openPaths = new Set(this.runtimePool.openRelativePaths())
    const isKnownRuntimeOnlyChange =
      normalizedPaths.length > 0 &&
      explorerPaths.length === 0 &&
      databasePaths.length > 0 &&
      databasePaths.every((relativePath) => openPaths.has(relativePath))

    if (isKnownRuntimeOnlyChange && externalChangePaths.length === 0) {
      // Runtime mutations already emit their authoritative snapshot. The file
      // watcher is only reporting SQLite persistence for the same change, so a
      // second shell/tree/grid refresh would erase UI-local history and caches.
      this.scheduleGraftStatusRefresh()
      return
    }
    // An empty watcher batch means "refresh everything", but a nonempty
    // SQLite-only batch can deliberately filter down to no explorer changes.
    // Invalidating [] in that case drops hydrated ancestors while a child is
    // loading, and the next snapshot can temporarily replace the entire tree.
    const directoriesToRefresh =
      normalizedPaths.length === 0 || explorerPaths.length > 0
        ? this.invalidateDirectoryCaches(explorerPaths)
        : []
    // fs_meta rows live on physical files, so database data_version alone
    // cannot detect additions, renames, removals or external attribute edits.
    const changedPaths = [
      ...new Set([...explorerPaths, ...externalChangePaths]),
    ]
    await this.refreshAndEmit(
      true,
      directoriesToRefresh,
      normalizedPaths.length === 0 || changedPaths.length > 0
        ? changedPaths
        : undefined
    )
  }

  private async explorerPathsForWatcherChange(
    relativePaths: readonly string[]
  ): Promise<string[]> {
    if (relativePaths.length === 0) return []
    const explorerPaths: string[] = []
    for (const relativePath of relativePaths) {
      const databasePath = eidosDatabasePath(relativePath)
      if (!databasePath) {
        explorerPaths.push(relativePath)
        continue
      }
      if (isEidosDatabaseSidecar(relativePath)) continue
      if (await this.eidosPathChangedExplorerStructure(databasePath)) {
        explorerPaths.push(databasePath)
      }
    }
    return [...new Set(explorerPaths)]
  }

  private async eidosPathChangedExplorerStructure(
    relativePath: string
  ): Promise<boolean> {
    const parent = path.posix.dirname(relativePath)
    const parentKey = parent === "." ? "" : parent
    const cachedEntries = this.directoryEntriesCache.get(parentKey)
    if (!cachedEntries) return false
    const cached = cachedEntries.find(
      (entry) => entry.relativePath === relativePath
    )
    try {
      const stats = await fs.lstat(
        resolveSpacePath(this.canonical.root, relativePath)
      )
      return !cached || !stats.isFile() || stats.isSymbolicLink()
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        String(error.code) === "ENOENT"
      ) {
        return cached !== undefined
      }
      return true
    }
  }

  private async rememberRuntimeExternalChangeState(
    sessionId: string,
    revision: number | bigint | null,
    preservePendingExternalChange = false
  ): Promise<void> {
    const probe = await this.runtimePool.call(
      sessionId,
      "getExternalChangeProbe",
      []
    )
    const previous = this.runtimeExternalChangeState.get(sessionId)
    if (
      preservePendingExternalChange &&
      previous?.connectionId === probe.connectionId &&
      previous.dataVersion !== probe.dataVersion
    ) {
      return
    }
    this.runtimeExternalChangeState.set(sessionId, {
      ...probe,
      revision: revision ?? previous?.revision ?? null,
    })
  }

  private async detectExternalEidosFileChanges(
    relativePaths: readonly string[]
  ): Promise<string[]> {
    if (relativePaths.length === 0) return []
    const changed: string[] = []
    for (const relativePath of relativePaths) {
      const sessionId = this.runtimeSessionByPath.get(relativePath)
      if (!sessionId) continue
      try {
        const probe = await this.runtimePool.call(
          sessionId,
          "getExternalChangeProbe",
          []
        )
        const previous = this.runtimeExternalChangeState.get(sessionId)
        let revision = previous?.revision ?? null
        if (previous && previous.connectionId !== probe.connectionId) {
          const snapshot = await this.runtimePool.call(
            sessionId,
            "getSnapshot",
            []
          )
          revision = snapshot.metadata.revision
        }
        this.runtimeExternalChangeState.set(sessionId, {
          ...probe,
          revision,
        })
        if (!previous) continue
        if (previous.connectionId === probe.connectionId) {
          if (previous.dataVersion !== probe.dataVersion) {
            changed.push(relativePath)
          }
          continue
        }
        // PRAGMA data_version is comparable only on the same connection. After
        // LRU residency changes, the Eidos revision is the safe fallback.
        if (previous.revision !== null && previous.revision !== revision) {
          changed.push(relativePath)
        }
      } catch (error) {
        this.runtimeExternalChangeState.delete(sessionId)
        this.runtimeSessionByPath.delete(relativePath)
        if (error instanceof EidosFileRuntimeError) {
          this.fileIssuesByPath.set(relativePath, error.issue)
        }
      }
    }
    return changed
  }

  private async refreshAndEmit(
    scheduleGraftStatus = true,
    directoriesToRefresh: readonly string[] = [],
    externalChangePaths?: readonly string[]
  ): Promise<void> {
    if (this.closed) return
    if (this.pathMoveInFlight) {
      this.collectMoveWatcherPaths(externalChangePaths ?? directoriesToRefresh)
      return
    }
    try {
      await Promise.all(
        directoriesToRefresh.map((relativePath) =>
          this.loadDirectoryEntries(relativePath, false)
        )
      )
      const snapshot = await this.readSnapshot(scheduleGraftStatus)
      const emittedSnapshot = externalChangePaths
        ? { ...snapshot, externalChangePaths: [...externalChangePaths] }
        : snapshot
      for (const listener of this.changeListeners) listener(emittedSnapshot)
    } catch {
      // The next explicit renderer refresh surfaces the actionable filesystem error.
    }
  }

  private async freshSnapshotAndEmit(
    authoritativeGraft = false,
    materializedPaths?: readonly string[] | null,
    completingPathMutation = false
  ): Promise<SpaceSnapshot> {
    if (materializedPaths === null || materializedPaths?.length)
      this.queueCatalogChange(materializedPaths ?? undefined)
    const loadedDirectories = [...this.directoryEntriesCache.keys()]
    this.invalidateSnapshotCaches()
    const authoritativeGraftStatus = authoritativeGraft
      ? await this.refreshGraftStatus(true)
      : undefined
    await this.reloadDirectoryEntries(loadedDirectories, authoritativeGraft)
    const snapshot = await this.readSnapshot(
      !authoritativeGraft,
      authoritativeGraftStatus,
      completingPathMutation
    )
    const emittedSnapshot =
      materializedPaths !== undefined
        ? {
            ...snapshot,
            materializedPaths: materializedPaths
              ? [...materializedPaths]
              : null,
          }
        : snapshot
    for (const listener of this.changeListeners) listener(emittedSnapshot)
    return emittedSnapshot
  }

  private emitCachedOperationSnapshot(): void {
    if (
      this.closed ||
      this.pathMoveInFlight ||
      !this.directoryEntriesCache.has("")
    )
      return
    const snapshot = this.buildSnapshot(
      this.buildCachedTree(),
      this.graftStatusCache ?? this.pendingGraftStatus()
    )
    for (const listener of this.changeListeners) listener(snapshot)
  }

  private invalidateSnapshotCaches(): void {
    this.directoryEpoch += 1
    this.explorerListReads.clear()
    this.invalidateGraftStatusCache()
    this.directoryEntriesCache.clear()
    this.ignoreInspectionCache.clear()
  }

  private invalidateDirectoryCaches(
    relativePaths: readonly string[]
  ): string[] {
    this.directoryEpoch += 1
    this.explorerListReads.clear()
    if (relativePaths.length === 0) {
      const loaded = [...this.directoryEntriesCache.keys()]
      this.directoryEntriesCache.clear()
      this.ignoreInspectionCache.clear()
      return loaded
    }
    const directoriesToRefresh = new Set<string>()
    for (const rawPath of relativePaths) {
      if (!rawPath) {
        for (const key of this.directoryEntriesCache.keys()) {
          directoriesToRefresh.add(key)
        }
        this.directoryEntriesCache.clear()
        continue
      }
      const relativePath = rawPath.split("\\").join("/")
      const parent = path.posix.dirname(relativePath)
      const parentKey = parent === "." ? "" : parent
      if (this.directoryEntriesCache.has(parentKey)) {
        directoriesToRefresh.add(parentKey)
      }
      this.directoryEntriesCache.delete(parentKey)
      for (const key of this.directoryEntriesCache.keys()) {
        if (key === relativePath || key.startsWith(`${relativePath}/`)) {
          this.directoryEntriesCache.delete(key)
        }
      }
      this.ignoreInspectionCache.delete(relativePath)
    }
    return [...directoriesToRefresh]
  }

  private invalidateGraftStatusCache(): void {
    this.graftStatusEpoch += 1
    this.graftStatusCache = null
  }

  private cancelGraftStatusRefresh(force = false): void {
    if (this.graftStatusTimer) clearTimeout(this.graftStatusTimer)
    this.graftStatusTimer = null
    if (this.graftStatusRefresh?.authoritative && !force) return
    this.graftStatusEpoch += 1
    this.repository.cancel("graft-status")
    this.graftStatusRefresh = null
  }

  cancelVersionReads(): void {
    for (const key of versionReadKeys) this.repository.cancel(key)
  }

  private async withVersionRead<T>(
    key: VersionReadKey,
    detail: string,
    read: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    try {
      return await this.gate.withRepositoryOperation(detail, read, {
        key,
        replace: true,
        preemptible: true,
      })
    } finally {
      if (!this.graftStatusCache) this.scheduleGraftStatusRefresh()
    }
  }

  private async validateMaterializedWorktree(
    relativePaths?: readonly string[]
  ): Promise<void> {
    const requestedEidosPaths = relativePaths
      ? new Set(
          relativePaths
            .map(normalizeVersionRelativePath)
            .filter((relativePath) =>
              relativePath.toLowerCase().endsWith(".eidos")
            )
        )
      : null
    if (requestedEidosPaths?.size === 0) return
    if (requestedEidosPaths) {
      const existingEidosPaths: string[] = []
      for (const relativePath of requestedEidosPaths) {
        try {
          const stats = await fs.stat(
            resolveSpacePath(this.canonical.root, relativePath)
          )
          if (stats.isFile()) existingEidosPaths.push(relativePath)
        } catch (error) {
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
          ) {
            continue
          }
          throw error
        }
      }
      if (existingEidosPaths.length > 0) {
        await this.runtimePool.validatePaths(existingEidosPaths)
      }
      return
    }
    const entries = flattenSpaceTree(await listSpaceTree(this.canonical.root))
    await this.runtimePool.validatePaths(
      entries
        .filter((entry) => entry.kind === "eidos")
        .map((entry) => entry.relativePath)
    )
  }

  private assertGraftPathsSafeForMerge(status: GraftRepositoryStatus): void {
    const diagnostic = status.pathDiagnostics?.[0]
    if (!diagnostic) return
    const state = diagnostic.status.replaceAll("_", " ")
    const protection = diagnostic.protectedByIndex
      ? "The last indexed version remains protected."
      : "The current worktree bytes are not protected by the index."
    throw new Error(
      `Graft reported ${state} while analyzing ${diagnostic.path}. ${protection} Repair or recover that file before analyzing the merge again.`
    )
  }

  private async ensureEidosMergePolicy(signal: AbortSignal): Promise<void> {
    const current = await this.graft.getMergePolicy(this.canonical.root, {
      signal,
    })
    if (current.active_merge) return

    const entries = flattenSpaceTree(await listSpaceTree(this.canonical.root))
    const tableNames = new Set<string>(EIDOS_FILE_METADATA_TABLES)
    const inspected = await this.runtimePool.inspectMergeTables(
      entries
        .filter((entry) => entry.kind === "eidos")
        .map((entry) => entry.relativePath),
      signal
    )
    for (const name of inspected) tableNames.add(name)

    const columnResolvers: NonNullable<GraftMergePolicy["column_resolvers"]> = {
      ...(current.policy.column_resolvers ?? {}),
    }
    for (const tableName of tableNames) {
      const existing = columnResolvers[tableName] ?? {}
      columnResolvers[tableName] = {
        ...existing,
        [tableName.startsWith("eidos__") ? "updated_at" : "_updated_at"]:
          "max_timestamp",
      }
    }

    const desired: GraftMergePolicy = {
      ...current.policy,
      version: 1,
      same_row_merge: true,
      default_semantic_keys: [
        "_id",
        ...(current.policy.default_semantic_keys ?? []).filter(
          (key) => key !== "_id"
        ),
      ],
      column_resolvers: columnResolvers,
    }
    if (JSON.stringify(desired) === JSON.stringify(current.policy)) return

    const validation = await this.graft.validateMergePolicy(
      this.canonical.root,
      desired,
      { signal }
    )
    if (!validation.valid) {
      const detail = validation.errors
        .map((issue) => `${issue.key}: ${issue.message}`)
        .join("; ")
      throw new Error(
        `Eidos merge policy is invalid${detail ? `: ${detail}` : ""}`
      )
    }
    await this.graft.setMergePolicy(
      this.canonical.root,
      desired,
      current.policy_token,
      { signal }
    )
  }

  private async resolveEidosSystemMetadataMerges(
    initial: EidosSyncMergeStatus & { state: "merging" },
    signal: AbortSignal,
    onWorktreePaths: (paths: string[] | null) => void,
    onlyPath?: string
  ): Promise<EidosSyncMergeStatus> {
    let merge: EidosSyncMergeStatus = initial
    const eidosPaths: string[] = []
    let after: string | undefined
    do {
      const page = await this.graft.listMergePaths(
        this.canonical.root,
        initial.stateToken,
        {
          filter: "unmerged",
          limit: 100,
          ...(after ? { after } : {}),
          signal,
        }
      )
      eidosPaths.push(
        ...page.items
          .filter(
            (item) =>
              item.kind === "sqlite_database" &&
              item.path.toLowerCase().endsWith(".eidos") &&
              (!onlyPath || item.path === onlyPath)
          )
          .map((item) => item.path)
      )
      after = page.nextCursor ?? undefined
    } while (after)

    if (onlyPath && eidosPaths.length === 0) {
      throw new Error(
        "This Eidos File is no longer unresolved; reload the merge"
      )
    }

    for (const relativePath of eidosPaths) {
      if (merge.state !== "merging") break
      try {
        const workspace = await this.graft.prepareSemanticMerge(
          this.canonical.root,
          relativePath,
          EIDOS_SYSTEM_MERGE_PROVIDER,
          EIDOS_FILE_METADATA_TABLES,
          merge.stateToken,
          { signal }
        )
        const inputPath = (version: "base" | "ours" | "theirs") => {
          const filePath = workspace.inputs.find(
            (input) => input.version === version
          )?.file_path
          if (!filePath) {
            throw new Error(
              `Eidos system merge requires a ${version} SQLite snapshot`
            )
          }
          return filePath
        }
        const outcome = await this.runtimePool.mergeSystemMetadata({
          basePath: inputPath("base"),
          oursPath: inputPath("ours"),
          theirsPath: inputPath("theirs"),
          resultPath: workspace.result_path,
          oursKey: workspace.orig_head,
          theirsKey: workspace.merge_head,
          operationInstant: resolveMonotonicMergeInstant(
            workspace.prepared_at_unix_ms,
            [inputPath("base"), inputPath("ours"), inputPath("theirs")]
          ),
        })
        if (outcome.outcome === "conflict") {
          await this.graft.recordSemanticMergeConflicts(
            this.canonical.root,
            workspace.provider_token,
            outcome.conflicts,
            outcome.automaticResolutions,
            merge.stateToken,
            { signal }
          )
          continue
        }
        if (outcome.outcome !== "merged") {
          if (onlyPath) {
            throw new Error(
              "The Eidos Runtime could not validate a combined result. Review the versions before choosing a complete file."
            )
          }
          console.warn(
            `Could not automatically merge Eidos system metadata for ${relativePath}`,
            outcome
          )
          continue
        }
        const materializes = await this.graft.operationMaterializesWorktree(
          "acceptSemanticMergeResult",
          { signal }
        )
        if (!materializes) {
          throw new Error(
            "Graft did not declare acceptSemanticMergeResult as a worktree materialization"
          )
        }
        merge = await this.graft.acceptSemanticMergeResult(
          this.canonical.root,
          workspace.provider_token,
          outcome.validation,
          outcome.automaticResolutions,
          merge.stateToken,
          { signal, onWorktreePaths }
        )
      } catch (error) {
        if (onlyPath) throw error
        console.warn(
          `Eidos system metadata merge is not available for ${relativePath}`,
          error
        )
      }
    }
    return merge
  }

  private async materializeMergeOperation(
    operationName:
      | "applyMerge"
      | "setMergePathResult"
      | "resolveMergeRow"
      | "resolveMergeCell"
      | "resolveMergeTable"
      | "normalizeMergeSqliteInputs"
      | "unresolveMergePath"
      | "writeAndStageTextResult"
      | "continueMerge"
      | "abortMerge"
      | "acceptSemanticMergeResult",
    kind: string,
    detail: string,
    expectedStateToken: string | null,
    operation: (
      signal: AbortSignal,
      onWorktreePaths: (paths: string[] | null) => void
    ) => Promise<EidosSyncMergeStatus>,
    validationPaths?: readonly string[] | (() => readonly string[] | undefined)
  ): Promise<EidosSyncMergeStatus> {
    const worktreeEffect: { paths: string[] | null } = { paths: null }
    const result = await this.gate.withMaterialization({
      kind,
      detail,
      validationPaths: () =>
        worktreeEffect.paths ??
        (typeof validationPaths === "function"
          ? validationPaths()
          : validationPaths),
      beforeClose: async (signal) => {
        const materializes = await this.graft.operationMaterializesWorktree(
          operationName,
          { signal }
        )
        if (!materializes) {
          throw new Error(
            `Graft did not declare ${operationName} as a worktree materialization`
          )
        }
        if (!expectedStateToken) return
        const merge = await this.graft.getMergeStatus(this.canonical.root, {
          signal,
        })
        if (
          merge.state !== "merging" ||
          merge.stateToken !== expectedStateToken
        ) {
          throw Object.assign(new Error("The merge changed; reload it first"), {
            code: "GRAFT_SDK_REPOSITORY_STALE",
          })
        }
      },
      materialize: (signal) =>
        operation(signal, (paths) => {
          worktreeEffect.paths = paths
        }),
    })
    this.invalidateGraftStatusCache()
    if (worktreeEffect.paths?.length === 0) {
      // An index-only conflict choice changed durable merge metadata but did
      // not change any directory entry or application database. Return the
      // authoritative merge status immediately and refresh general version
      // chrome in the background instead of rescanning the Space.
      this.scheduleGraftStatusRefresh()
      return result
    }
    await this.freshSnapshotAndEmit(true, worktreeEffect.paths)
    return result
  }

  private safeVersionPageSize(value: number): number {
    if (!Number.isFinite(value)) return 100
    return Math.max(1, Math.min(Math.trunc(value), 100))
  }

  private noteLocalChange(paths?: readonly string[]): void {
    this.invalidateGraftStatusCache()
    this.queueCatalogChange(paths)
  }

  private queueCatalogChange(paths?: readonly string[]): void {
    void this.scheduleCatalogScan(paths).catch((error) =>
      console.warn("Could not refresh Files index", error)
    )
  }

  refreshFileMetadata(): Promise<void> {
    return this.scheduleCatalogScan()
  }

  private scheduleCatalogScan(paths?: readonly string[]): Promise<void> {
    if (!paths) this.pendingCatalogPaths = null
    else if (this.pendingCatalogPaths !== null) {
      const pending = (this.pendingCatalogPaths ??= new Set())
      for (const file of paths) {
        pending.add(file)
        // Creating or removing a file can change ancestor directory timestamps.
        let parent = path.posix.dirname(file)
        while (parent !== "." && parent !== "/" && parent !== "") {
          pending.add(parent)
          parent = path.posix.dirname(parent)
        }
      }
    }
    if (this.catalogScan) return this.catalogScan
    this.catalogScan = (async () => {
      do {
        const batch = this.pendingCatalogPaths
        this.pendingCatalogPaths = undefined
        const catalog = await fs
          .lstat(path.join(this.canonical.root, SPACE_FILE_METADATA_PATH))
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return null
            throw error
          })
        if (this.closed || !catalog) return
        await this.gate.withRuntimeRead(() =>
          this.runtimePool.scanFilesCatalog(batch ? [...batch] : undefined)
        )
      } while (this.pendingCatalogPaths !== undefined && !this.closed)
      if (
        !this.closed &&
        this.runtimeSessionByPath.has(SPACE_FILE_METADATA_PATH)
      )
        void this.refreshAndEmit(false, [], [SPACE_FILE_METADATA_PATH])
    })().finally(() => {
      this.catalogScan = null
    })
    return this.catalogScan
  }

  private recordPathMoveInBackground(previousPath: string, path: string): void {
    if (!this.versioningEnabled) return
    const key = `graft-path-move:${previousPath}:${path}`
    void this.repository
      .runBackground(
        key,
        (signal) =>
          this.graft.recordPathMove(this.canonical.root, previousPath, path, {
            signal,
          }),
        { preemptible: false }
      )
      .then(() => this.invalidateGraftStatusCache())
      .catch((error) =>
        console.warn(
          `Could not record Space path move ${previousPath} -> ${path}`,
          error
        )
      )
  }

  private assertRuntimeAvailable(): void {
    const phase = this.gate.current().phase
    if (!["ready", "syncing"].includes(phase)) {
      throw new Error(`Space runtime is unavailable while ${phase}`)
    }
  }

  private assertWritable(): void {
    if (this.readOnly) throw new Error("Space is read-only")
  }

  private async requireInitializedVersioning(): Promise<void> {
    if (!this.versioningEnabled) {
      throw new Error("Enable local Space versioning first")
    }
  }

  private assertRevisionId(value: string): void {
    if (!/^[0-9a-f]{64}$/i.test(value)) {
      throw new Error("Invalid Space checkpoint")
    }
  }

  private async requireMissingPath(relativePath: string): Promise<void> {
    try {
      await fs.lstat(this.resolveUserPath(relativePath))
      throw existingPathError(relativePath)
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return
      }
      throw error
    }
  }

  private async requireMissingRenameTarget(
    source: string,
    target: string
  ): Promise<void> {
    // A case-only rename can resolve to the source on a case-insensitive
    // volume. Let the exclusive syscall decide whether the entry can move.
    if (
      source.normalize("NFC").toLowerCase() !==
      target.normalize("NFC").toLowerCase()
    ) {
      await this.requireMissingPath(target)
    }
  }
}

function extractPushedBranchHead(
  result: unknown,
  branch = "main"
): string | null {
  if (!result || typeof result !== "object") return null
  const branches = (result as { branches?: unknown }).branches
  if (!Array.isArray(branches)) return null
  for (const entry of branches) {
    if (!entry || typeof entry !== "object") continue
    const record = entry as {
      remote_branch?: unknown
      local_branch?: unknown
      head?: unknown
    }
    if (
      (record.remote_branch === branch || record.local_branch === branch) &&
      typeof record.head === "string" &&
      /^[a-f0-9]{64}$/.test(record.head)
    ) {
      return record.head
    }
  }
  return null
}
