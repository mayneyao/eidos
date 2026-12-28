import { readFile } from "node:fs/promises"
import path from "node:path"
import type {
  AgentChange,
  AgentQuery,
  BlobStore,
  ChangeSet,
  EidosMutateReceipt,
  EidosQueryResult,
  EidosReadPrecondition,
  ImageRecordTarget,
  LossyConversionDetails,
  MediaRef,
  PluginTool,
  PluginToolCallContext,
  SelectedRecordRef,
  SkillChange,
  SkillInfo,
  SpaceGrep,
  SpaceGrepHit,
  SpaceHost,
  SpaceInfo,
  SpaceInventory,
  SpaceOrganizeInput,
  SpaceOrganizeResult,
  SpaceTranscribeInput,
  SpaceTranscribeResult,
  HexisSchema,
} from "@eidos.space/pite/client"
import type { FileMetaPatch, FileMetaValues } from "@eidos.space/plugin-sdk"
import { shell } from "electron"
import type { EidosPublishEngine } from "../../publish/publish-engine"
import type { SpaceSession } from "../../space/space-session"
import type { AgentSkills } from "../agent-skills"
import { saveGeneratedImage } from "../generated-image"
import type { AgentContributions } from "../plugins/agent-contributions"
import type { AsrService } from "../asr/asr-service"
import { agentChangeSet } from "../tools/agent-change-set"
import {
  organizeAgentFiles,
  readAgentSpace,
  writeAgentFile,
  type AgentReads,
} from "../tools/agent-files"
import {
  HEXIS_NAMESPACE,
  requireExistingMetaFile,
  validateFileMetaPatch,
} from "../tools/agent-hexis"

export { HEXIS_NAMESPACE, requireExistingMetaFile }

export interface LiteSpaceHostDeps {
  resolveSession: (spaceId: string) => SpaceSession | undefined
  blobStore: BlobStore
  skills: AgentSkills
  contributions: AgentContributions
  publishEngine: Pick<EidosPublishEngine, "remapBindings">
  asrService?: AsrService
  onSpaceChanged?: (spaceId: string, materializedPaths: string[]) => void
  onLossyConfirm?: (
    spaceId: string,
    details: LossyConversionDetails
  ) => Promise<boolean>
}

/**
 * Electron Main SpaceHost adapter bridging `@eidos.space/pite` semantic Space
 * operations to Eidos Lite's live `SpaceSession`, `AgentSkills`,
 * `AgentContributions`, and `BlobStore` (zero base64 over JSON-RPC).
 */
export function createLiteSpaceHost(deps: LiteSpaceHostDeps): SpaceHost {
  const readsBySpace = new Map<string, AgentReads>()
  const listedBySpace = new Map<string, Map<string, string>>()

  function requireSession(spaceId: string): SpaceSession {
    const session = deps.resolveSession(spaceId)
    if (!session) throw new Error(`Space unavailable: ${spaceId}`)
    return session
  }

  function readsFor(spaceId: string): AgentReads {
    let map = readsBySpace.get(spaceId)
    if (!map) {
      map = new Map()
      readsBySpace.set(spaceId, map)
    }
    return map
  }

  function listedFor(spaceId: string): Map<string, string> {
    let map = listedBySpace.get(spaceId)
    if (!map) {
      map = new Map()
      listedBySpace.set(spaceId, map)
    }
    return map
  }

  function requireUnchangedSession(
    spaceId: string,
    session: SpaceSession
  ): void {
    if (deps.resolveSession(spaceId) !== session) {
      throw new Error(`Space unavailable: ${spaceId}`)
    }
  }

  return {
    async getInfo(spaceId: string): Promise<SpaceInfo> {
      const session = requireSession(spaceId)
      return {
        spaceId: session.canonical.id,
        name: session.canonical.name,
        readOnly: session.readOnly,
        hasLocalHistory: session.hasLocalHistory,
        hexis: true,
        asr: Boolean(deps.asrService),
      }
    },

    async transcribeAudio(
      spaceId: string,
      req: SpaceTranscribeInput
    ): Promise<SpaceTranscribeResult> {
      if (!deps.asrService) {
        throw new Error("ASR_UNAVAILABLE: Local transcription is not enabled")
      }
      const session = requireSession(spaceId)
      return deps.asrService.transcribeSpaceAudio(session, req)
    },

    async readFileMeta(
      spaceId: string,
      relPath: string
    ): Promise<FileMetaValues> {
      const session = requireSession(spaceId)
      const normalized = await requireExistingMetaFile(session, relPath)
      requireUnchangedSession(spaceId, session)
      return session.readFileMeta(normalized, HEXIS_NAMESPACE)
    },

    async getFileMetaSchema(spaceId: string): Promise<HexisSchema> {
      const session = requireSession(spaceId)
      const schema = await session.getAgentFileMetaSchema()
      requireUnchangedSession(spaceId, session)
      return schema
    },

    async patchFileMeta(
      spaceId: string,
      relPath: string,
      patch: FileMetaPatch
    ): Promise<FileMetaValues> {
      const session = requireSession(spaceId)
      if (session.readOnly) throw new Error("Space is read-only")
      const validated = validateFileMetaPatch(patch)
      const normalized = await requireExistingMetaFile(session, relPath)
      requireUnchangedSession(spaceId, session)
      if (session.readOnly) throw new Error("Space is read-only")
      const result = await session.patchAgentFileMeta(
        normalized,
        validated,
        () => deps.resolveSession(spaceId) === session && !session.readOnly
      )
      deps.onSpaceChanged?.(spaceId, [normalized])
      return result
    },

    async listInventory(spaceId: string): Promise<SpaceInventory> {
      const session = requireSession(spaceId)
      const res = await readAgentSpace(
        session,
        spaceId,
        { type: "space-read", id: 0, inventory: true },
        {
          reads: readsFor(spaceId),
          listed: listedFor(spaceId),
          write: !session.readOnly,
          selections: [],
        }
      )
      if (!("files" in res) || !("directories" in res)) {
        throw new Error("Unexpected space inventory response")
      }
      return {
        space: res.space,
        files: res.files,
        directories: res.directories,
      }
    },

    async grepText(
      spaceId: string,
      query: SpaceGrep
    ): Promise<{ hits: SpaceGrepHit[]; stopped: boolean }> {
      const session = requireSession(spaceId)
      const res = await readAgentSpace(
        session,
        spaceId,
        { type: "space-read", id: 0, grep: query },
        {
          reads: readsFor(spaceId),
          listed: listedFor(spaceId),
          write: !session.readOnly,
          selections: [],
        }
      )
      if (!("hits" in res)) throw new Error("Unexpected space grep response")
      return { hits: res.hits, stopped: Boolean(res.stopped) }
    },

    async readText(
      spaceId: string,
      relPath: string
    ): Promise<{ content: string; revision: string; truncated: boolean }> {
      const session = requireSession(spaceId)
      const reads = readsFor(spaceId)
      const res = await readAgentSpace(
        session,
        spaceId,
        { type: "space-read", id: 0, path: relPath },
        {
          reads,
          listed: listedFor(spaceId),
          write: !session.readOnly,
          selections: [],
        }
      )
      if (!("attachment" in res)) {
        throw new Error(`Not a readable text file: ${relPath}`)
      }
      const entry = reads.get(relPath)
      return {
        content: res.attachment.content,
        revision: entry?.revision ?? "unknown",
        truncated: Boolean(entry?.truncated),
      }
    },

    async readMedia(spaceId: string, relPath: string): Promise<MediaRef> {
      const session = requireSession(spaceId)
      const res = await readAgentSpace(
        session,
        spaceId,
        { type: "space-read", id: 0, path: relPath },
        {
          reads: readsFor(spaceId),
          listed: listedFor(spaceId),
          write: !session.readOnly,
          selections: [],
        }
      )
      if (!("image" in res)) {
        throw new Error(`Not a readable image file: ${relPath}`)
      }
      return deps.blobStore.putBytes(
        Buffer.from(res.image.data, "base64"),
        res.image.mimeType,
        path.posix.basename(relPath)
      )
    },

    async createText(
      spaceId: string,
      relPath: string,
      content: string
    ): Promise<{ saved: true; changeId?: string; revision?: string }> {
      const session = requireSession(spaceId)
      const raw = await writeAgentFile(
        session,
        spaceId,
        {
          type: "space-write",
          id: 0,
          path: relPath,
          operation: "create",
          content,
        },
        readsFor(spaceId),
        () => deps.resolveSession(spaceId) === session && !session.readOnly,
        () => false,
        async () => false
      )
      deps.onSpaceChanged?.(spaceId, [relPath])
      const parsed = raw ? (JSON.parse(raw) as { changeId?: string }) : {}
      return { saved: true, changeId: parsed.changeId }
    },

    async saveText(
      spaceId: string,
      relPath: string,
      content: string,
      expectedRevision: string,
      dirtyPaths?: readonly string[]
    ): Promise<{ saved: true; revision: string; changeId?: string }> {
      const session = requireSession(spaceId)
      const dirty = new Set(dirtyPaths ?? [])
      const reads = readsFor(spaceId)
      if (!reads.has(relPath) && expectedRevision) {
        reads.set(relPath, { revision: expectedRevision })
      }
      const raw = await writeAgentFile(
        session,
        spaceId,
        {
          type: "space-write",
          id: 0,
          path: relPath,
          operation: "save",
          content,
        },
        reads,
        () => deps.resolveSession(spaceId) === session && !session.readOnly,
        () => dirty.has(relPath),
        async () => false
      )
      deps.onSpaceChanged?.(spaceId, [relPath])
      const parsed = raw
        ? (JSON.parse(raw) as { changeId?: string; revision?: string })
        : {}
      return {
        saved: true,
        revision: parsed.revision ?? expectedRevision,
        changeId: parsed.changeId,
      }
    },

    async organize(
      spaceId: string,
      req: SpaceOrganizeInput
    ): Promise<SpaceOrganizeResult> {
      const session = requireSession(spaceId)
      const result = await organizeAgentFiles(
        session,
        spaceId,
        { type: "space-organize", id: 0, ...req },
        listedFor(spaceId),
        () => deps.resolveSession(spaceId) === session && !session.readOnly,
        (absolute) => shell.trashItem(absolute)
      )
      const reads = readsFor(spaceId)
      for (const move of result.moves) {
        reads.delete(move.source)
        try {
          deps.publishEngine.remapBindings(
            session,
            move.source,
            move.relativePath
          )
        } catch {
          // best-effort publication binding remap
        }
      }
      deps.onSpaceChanged?.(
        spaceId,
        result.moves.map((m) => m.relativePath)
      )
      return result as unknown as SpaceOrganizeResult
    },

    async queryEidos(
      spaceId: string,
      query: AgentQuery,
      options?: { selectionRefs?: SelectedRecordRef[]; canEdit?: boolean }
    ): Promise<EidosQueryResult> {
      const session = requireSession(spaceId)
      const reads = readsFor(spaceId)
      const res = await readAgentSpace(
        session,
        spaceId,
        {
          type: "space-read",
          id: 0,
          path: query.path,
          table: query.table,
          options: query as never,
        },
        {
          reads,
          listed: listedFor(spaceId),
          write: options?.canEdit ?? !session.readOnly,
          selections: options?.selectionRefs ?? [],
        }
      )
      if (!("attachment" in res)) {
        throw new Error(`Unexpected eidos query response for ${query.path}`)
      }
      const readState = reads.get(query.path)
      const readPrecondition: EidosReadPrecondition = {
        path: query.path,
        fileId: readState?.fileId ?? "",
        tableId: readState?.tableId ?? "",
        revision: readState?.revision ?? "0",
        rows: readState?.rows,
        completeSelection: readState?.completeSelection,
      }
      const parsed = (() => {
        try {
          return JSON.parse(res.attachment.content) as {
            columns?: string[]
            rows?: unknown[][]
            rowIds?: string[]
            total?: number
          }
        } catch {
          return {}
        }
      })()
      const rowValues = parsed.rows ?? []
      const rowIds = parsed.rowIds ?? readState?.rows ?? []
      return {
        table: res.attachment.tableName ?? query.table ?? "",
        tables: res.tables ?? [],
        schema: res.schema,
        total: parsed.total ?? rowValues.length,
        columns: parsed.columns ?? [],
        rows: rowValues.map((values, idx) => ({
          rowId: rowIds[idx] ?? "",
          values,
        })),
        ...(res.preview ? { preview: res.preview } : {}),
        nextOffset: res.nextOffset ?? null,
        readPrecondition,
      }
    },

    async mutateEidos(
      spaceId: string,
      change: AgentChange,
      precondition: EidosReadPrecondition | null,
      options?: {
        idempotencyKey?: string
        onLossyConfirm?: (details: LossyConversionDetails) => Promise<boolean>
      }
    ): Promise<EidosMutateReceipt> {
      const session = requireSession(spaceId)
      const reads = readsFor(spaceId)
      if (precondition) {
        reads.set(precondition.path, {
          fileId: precondition.fileId,
          tableId: precondition.tableId,
          revision: precondition.revision,
          rows: precondition.rows ?? [],
          completeSelection: Boolean(precondition.completeSelection),
        })
      }
      const confirm =
        options?.onLossyConfirm ??
        (deps.onLossyConfirm
          ? (details: LossyConversionDetails) =>
              deps.onLossyConfirm!(spaceId, details)
          : async () => false)
      const raw = await writeAgentFile(
        session,
        spaceId,
        {
          type: "eidos-write",
          id: 0,
          path: change.path,
          callId: options?.idempotencyKey,
          change: change as never,
        },
        reads,
        () => deps.resolveSession(spaceId) === session && !session.readOnly,
        () => false,
        async (impactDetails) =>
          confirm(impactDetails as unknown as LossyConversionDetails)
      )
      const receipt = raw
        ? (JSON.parse(raw) as EidosMutateReceipt)
        : { saved: true, path: change.path, action: change.action }
      if (!receipt.preview) {
        deps.onSpaceChanged?.(spaceId, [change.path])
      }
      return receipt
    },

    async saveGeneratedImage(
      spaceId: string,
      media: MediaRef,
      target?: ImageRecordTarget
    ): Promise<{ path: string }> {
      const session = requireSession(spaceId)
      let filePath: string
      let mimeType = media.mimeType ?? "image/png"
      if (media.kind === "blob") {
        const record = await deps.blobStore.resolve(media.blobId)
        if (!record) throw new Error(`Unknown blob: ${media.blobId}`)
        filePath = record.path
        mimeType = record.mimeType
      } else {
        filePath = media.path
      }
      const bytes = await readFile(filePath)
      const savedPath = await saveGeneratedImage(
        session,
        spaceId,
        { type: "image", mimeType, data: bytes.toString("base64") },
        target
      )
      deps.onSpaceChanged?.(spaceId, [savedPath])
      return { path: savedPath }
    },

    async getChangeSet(
      spaceId: string,
      changeId: string
    ): Promise<ChangeSet | null> {
      const session = requireSession(spaceId)
      const res = await agentChangeSet(
        session,
        changeId,
        false,
        () => deps.resolveSession(spaceId) === session
      )
      return (res as unknown as ChangeSet) ?? null
    },

    async undoChangeSet(
      spaceId: string,
      changeId: string
    ): Promise<ChangeSet | null> {
      const session = requireSession(spaceId)
      const res = await agentChangeSet(
        session,
        changeId,
        true,
        () => deps.resolveSession(spaceId) === session
      )
      if (res?.status === "undone") {
        deps.onSpaceChanged?.(spaceId, [res.path])
      }
      return (res as unknown as ChangeSet) ?? null
    },

    async listSkills(spaceId: string): Promise<SkillInfo[]> {
      const session = deps.resolveSession(spaceId)
      const items = await deps.skills.list(
        undefined,
        session
          ? { ...session.canonical, readOnly: session.readOnly }
          : undefined
      )
      if (session) {
        items.push(
          ...(await deps.contributions.catalog(session.canonical.id)).skills
        )
      }
      return items as unknown as SkillInfo[]
    },

    async saveSkill(
      spaceId: string,
      change: SkillChange
    ): Promise<SkillInfo[]> {
      const session = deps.resolveSession(spaceId)
      const items = await deps.skills.list(
        change as never,
        session
          ? { ...session.canonical, readOnly: session.readOnly }
          : undefined
      )
      return items as unknown as SkillInfo[]
    },

    async getPluginCatalog(
      spaceId: string
    ): Promise<{ tools: PluginTool[]; skills: SkillInfo[] }> {
      const catalog = await deps.contributions.catalog(spaceId)
      return {
        tools: catalog.tools as unknown as PluginTool[],
        skills: catalog.skills as unknown as SkillInfo[],
      }
    },

    async invokePluginTool(
      spaceId: string,
      ctx: PluginToolCallContext
    ): Promise<string> {
      const session = requireSession(spaceId)
      const catalog = await deps.contributions.catalog(spaceId)
      return deps.contributions.invoke(
        session,
        catalog.tools,
        {
          type: "plugin-tool",
          id: 0,
          name: ctx.toolName,
          path: ctx.path,
          input: ctx.input,
        },
        () => deps.resolveSession(spaceId) === session,
        ctx.writeAllowed,
        ctx.threadId
      )
    },

    async runPluginLifecycle(
      spaceId: string,
      event: "context" | "completed",
      payload: Record<string, unknown>
    ): Promise<string> {
      const session = requireSession(spaceId)
      const catalog = await deps.contributions.catalog(spaceId)
      return deps.contributions.lifecycle(
        session,
        catalog.tools,
        event,
        payload as never,
        () => deps.resolveSession(spaceId) === session
      )
    },
  }
}
