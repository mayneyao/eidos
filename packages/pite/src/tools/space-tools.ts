import { randomUUID } from "node:crypto"
import { matchesGlob, posix } from "node:path"
import { defineTool } from "@earendil-works/pi-coding-agent"
import type {
  FileMetaPatch,
  FileMetaValue,
  FileMetaValues,
} from "@eidos.space/plugin-sdk"
import { Type } from "typebox"
import type { ApprovalHost } from "../hosts/approval-host"
import type {
  EidosReadPrecondition,
  SelectedRecordRef,
  SpaceHost,
  XmetaSchema,
} from "../hosts/space-host"
import { isApprovalAllowed } from "../protocol/approvals"
import {
  mutationParameters,
  queryParameters,
  type AgentChange,
  type SpaceAccessMode,
  type SpaceOrganizeInput,
} from "../protocol/schema"
import {
  readBundledSkillFile,
  resolveBundledSkillReference,
} from "../skills/skill-references"
import type { BlobStore } from "../storage/blob-store"

export const SPACE_READ_TOOLS = [
  "space_ls",
  "space_find",
  "space_grep",
  "space_read",
  "eidos_query",
] as const

export const SPACE_WRITE_TOOLS = [
  "space_write",
  "space_edit",
  "space_organize",
  "eidos_mutate",
] as const

export const XMETA_READ_TOOLS = ["xmeta_query"] as const
export const XMETA_WRITE_TOOLS = ["xmeta_mutate"] as const
export const ASR_READ_TOOLS = ["space_transcribe"] as const

export interface XmetaExposure {
  query: boolean
  mutate: boolean
}

export function resolveXmetaExposure(input: {
  xmeta: boolean
  infoReadOnly: boolean
  hasReadFileMeta: boolean
  hasPatchFileMeta: boolean
  hasFileMetaSchema?: boolean
  threadReadOnly: boolean
  access: SpaceAccessMode
}): XmetaExposure {
  const query = input.xmeta && input.hasReadFileMeta && input.access !== "none"
  return {
    query,
    mutate: Boolean(
      query &&
      input.hasFileMetaSchema === true &&
      input.hasPatchFileMeta &&
      !input.infoReadOnly &&
      !input.threadReadOnly &&
      (input.access === "write" || input.access === "full")
    ),
  }
}

export interface SpaceToolContext {
  threadId: string
  turnId: string
  spaceId: string
  spaceHost: SpaceHost
  approvalHost: ApprovalHost
  blobStore: BlobStore
  access: () => SpaceAccessMode
  /** Whether the bound Space is read-only at the Space/host level. */
  spaceReadOnly?: () => boolean
  /** Paths read via xmeta_query in this turn, gating xmeta_mutate. */
  xmetaReadPaths?: Set<string>
  activeSkill: () => string | undefined
  dirtyPaths: () => readonly string[]
  selections: () => SelectedRecordRef[]
  supportsImageInput: () => boolean
  textRevisions: Map<string, string>
  eidosPreconditions: Map<string, EidosReadPrecondition>
}

function assertScopedPath(path = "."): string {
  const value = path.replace(/^\.\//, "").replace(/\/$/, "")
  if (path === "." || path === "./" || !value) return "."
  if (
    /^[~@]|[:\\\0]/.test(value) ||
    value.split("/").some((part) => !part || part.startsWith("."))
  ) {
    throw new Error("Use a visible Space-relative path")
  }
  return value
}

function assertXmetaFilePath(path: string): string {
  const value = assertScopedPath(path)
  if (value === ".") {
    throw new Error(
      "XMETA_INVALID_PATH: xmeta tools target a single file, not the Space root"
    )
  }
  if (/\.eidos$/i.test(value)) {
    throw new Error(
      "XMETA_INVALID_PATH: Use eidos_query/eidos_mutate for .eidos files"
    )
  }
  return value
}

function assertFileMetaValue(
  value: unknown,
  depth = 0
): asserts value is FileMetaValue {
  if (depth > 32)
    throw new Error("INVALID_PATCH: File metadata value nesting too deep")
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error("INVALID_PATCH: File metadata numbers must be finite")
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) assertFileMetaValue(item, depth + 1)
    return
  }
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) {
      throw new Error("INVALID_PATCH: File metadata values must be plain JSON")
    }
    for (const item of Object.values(value as Record<string, unknown>)) {
      assertFileMetaValue(item, depth + 1)
    }
    return
  }
  throw new Error("INVALID_PATCH: File metadata values must be JSON values")
}

function assertMetaKey(key: string): void {
  if (
    !key ||
    key.includes("\0") ||
    Buffer.byteLength(key, "utf8") > 1024 ||
    key.trim() !== key
  ) {
    throw new Error("INVALID_PATCH: Invalid file metadata key")
  }
}

function buildFileMetaPatch(
  set: Record<string, unknown> | undefined,
  remove: string[] | undefined
): FileMetaPatch {
  const patch: FileMetaPatch = {}
  const setRecord: FileMetaValues = {}
  if (set !== undefined) {
    if (typeof set !== "object" || set === null || Array.isArray(set)) {
      throw new Error("INVALID_PATCH: set must be an object")
    }
    for (const [key, value] of Object.entries(set)) {
      assertMetaKey(key)
      assertFileMetaValue(value)
      setRecord[key] = value
    }
    if (Object.keys(setRecord).length) patch.set = setRecord
  }
  if (remove !== undefined) {
    if (!Array.isArray(remove)) {
      throw new Error("INVALID_PATCH: remove must be an array of keys")
    }
    const seen = new Set<string>()
    for (const key of remove) {
      if (typeof key !== "string") {
        throw new Error("INVALID_PATCH: remove keys must be strings")
      }
      assertMetaKey(key)
      if (seen.has(key)) {
        throw new Error("INVALID_PATCH: remove keys must be unique")
      }
      seen.add(key)
      if (Object.hasOwn(setRecord, key)) {
        throw new Error("INVALID_PATCH: A key cannot be both set and removed")
      }
    }
    if (remove.length) patch.remove = [...remove]
  }
  const keyCount = Object.keys(setRecord).length + (patch.remove?.length ?? 0)
  if (keyCount === 0) {
    throw new Error("INVALID_PATCH: Provide at least one set or remove entry")
  }
  if (keyCount > 1024) {
    throw new Error("INVALID_PATCH: Too many file metadata keys")
  }
  if (Buffer.byteLength(JSON.stringify(patch), "utf8") > 1024 * 1024) {
    throw new Error("INVALID_PATCH: File metadata patch too large")
  }
  return patch
}

function assertPatchAgainstSchema(
  patch: FileMetaPatch,
  schema: XmetaSchema
): void {
  if (!schema.configured) {
    throw new Error(
      "XMETA_NOT_CONFIGURED: File metadata schema is not configured; writes are disabled"
    )
  }
  const byKey = new Map(schema.fields.map((f) => [f.key, f]))
  for (const key of Object.keys(patch.set ?? {})) {
    const field = byKey.get(key)
    if (!field) throw new Error(`INVALID_PATCH: Unknown field ${key}`)
    if (!field.writable)
      throw new Error(`PERMISSION_DENIED: Field ${key} is not writable`)
  }
  for (const key of patch.remove ?? []) {
    const field = byKey.get(key)
    if (!field) throw new Error(`INVALID_PATCH: Unknown field ${key}`)
    if (!field.writable)
      throw new Error(`PERMISSION_DENIED: Field ${key} is not writable`)
  }
}

export function createSpaceTools(ctx: SpaceToolContext) {
  const canRead = () => ctx.access() !== "none"
  const canWrite = () => ctx.access() === "write" || ctx.access() === "full"
  const xmetaReadPaths = ctx.xmetaReadPaths ?? new Set<string>()
  const xmetaRead = (path: string) => {
    if (!ctx.spaceHost.readFileMeta) {
      throw new Error(
        "XMETA_UNSUPPORTED: This host does not support file metadata"
      )
    }
    return ctx.spaceHost.readFileMeta(ctx.spaceId, path)
  }
  const xmetaPatch = (path: string, patch: FileMetaPatch) => {
    if (!ctx.spaceHost.patchFileMeta) {
      throw new Error(
        "XMETA_UNSUPPORTED: This host does not support file metadata"
      )
    }
    return ctx.spaceHost.patchFileMeta(ctx.spaceId, path, patch)
  }
  const requireXmetaInfo = async () => {
    const info = await ctx.spaceHost.getInfo(ctx.spaceId)
    if (info.xmeta !== true) {
      throw new Error(
        "XMETA_UNSUPPORTED: This host does not support file metadata"
      )
    }
    return info
  }
  const xmetaSchema = async (): Promise<XmetaSchema | undefined> => {
    if (!ctx.spaceHost.getFileMetaSchema) return undefined
    return ctx.spaceHost.getFileMetaSchema(ctx.spaceId)
  }

  return [
    defineTool({
      name: "space_ls",
      label: "List Space files",
      description:
        "List visible files and directories at a Space-relative path. Omit path or use '.' for the Space root.",
      parameters: Type.Object({
        path: Type.Optional(Type.String()),
      }),
      execute: async (_id, args) => {
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        const target = assertScopedPath(args.path ?? ".")
        const inventory = await ctx.spaceHost.listInventory(ctx.spaceId)
        const dirs = inventory.directories.filter(
          (d) => posix.dirname(d) === target
        )
        const files = inventory.files.filter((f) => posix.dirname(f) === target)
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                space: inventory.space,
                path: target,
                directories: dirs.map((d) => posix.basename(d) + "/"),
                files: files.map((f) => posix.basename(f)),
              }),
            },
          ],
          details: {},
        }
      },
    }),

    defineTool({
      name: "xmeta_query",
      label: "Read file metadata",
      description:
        "Read the Space file-metadata schema and/or a single file's metadata (fixed space.eidos.meta namespace). Omit path to return only {configured, fields} without granting write access. With path, returns {configured, fields, path, values} for a single existing ordinary visible file. Only a query with a specific path counts toward xmeta_mutate in this turn.",
      parameters: Type.Object({
        path: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
      }),
      execute: async (_id, args) => {
        const withEffectiveWritable = (
          schema: XmetaSchema | undefined,
          info: Awaited<ReturnType<typeof requireXmetaInfo>>
        ): XmetaSchema => {
          const base = schema ?? { configured: false, fields: [] }
          const writableNow =
            canWrite() && !info.readOnly && !ctx.spaceReadOnly?.()
          return {
            configured: base.configured,
            fields: base.fields.map((f) => ({
              ...f,
              writable: f.writable && writableNow,
            })),
          }
        }
        if (args.path === undefined) {
          const info = await requireXmetaInfo()
          if (!canRead())
            throw new Error("PERMISSION_DENIED: Space read disabled")
          const schema = await xmetaSchema()
          if (!canRead())
            throw new Error("PERMISSION_DENIED: Space read disabled")
          const body = withEffectiveWritable(schema, info)
          return {
            content: [{ type: "text" as const, text: JSON.stringify(body) }],
            details: { ...body } as Record<string, unknown>,
          }
        }
        const path = assertXmetaFilePath(args.path)
        const info = await requireXmetaInfo()
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        const schema = await xmetaSchema()
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        const values = await xmetaRead(path)
        xmetaReadPaths.add(path)
        const effective = withEffectiveWritable(schema, info)
        const body = {
          configured: effective.configured,
          fields: effective.fields,
          path,
          values,
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(body) }],
          details: { ...body } as Record<string, unknown>,
        }
      },
    }),

    defineTool({
      name: "xmeta_mutate",
      label: "Patch file metadata",
      description:
        "Patch native file metadata (fixed space.eidos.meta namespace) on a single existing ordinary Space file. You must call xmeta_query with the same path earlier in this turn before mutating. Only schema fields with writable=true may be set/removed. Provide set and/or remove; a key cannot be both. Returns the latest metadata after the patch.",
      executionMode: "sequential",
      parameters: Type.Object({
        path: Type.String({ minLength: 1, maxLength: 2048 }),
        set: Type.Optional(
          Type.Record(Type.String({ minLength: 1 }), Type.Unknown())
        ),
        remove: Type.Optional(
          Type.Array(Type.String({ minLength: 1 }), { maxItems: 1024 })
        ),
      }),
      execute: async (_id, args) => {
        const path = assertXmetaFilePath(args.path)
        const info = await requireXmetaInfo()
        if (!ctx.spaceHost.patchFileMeta) {
          throw new Error(
            "XMETA_UNSUPPORTED: This host does not support file metadata"
          )
        }
        if (!canWrite() || info.readOnly || ctx.spaceReadOnly?.()) {
          throw new Error("PERMISSION_DENIED: Space write access required")
        }
        if (!xmetaReadPaths.has(path)) {
          throw new Error(
            "READ_REQUIRED: Read this file's metadata with xmeta_query before xmeta_mutate in the same turn."
          )
        }
        const schema = await xmetaSchema()
        if (!schema) {
          throw new Error(
            "XMETA_UNSUPPORTED: This host does not provide a file metadata schema; writes are disabled"
          )
        }
        if (!canWrite() || info.readOnly || ctx.spaceReadOnly?.()) {
          throw new Error("PERMISSION_DENIED: Space write access required")
        }
        const patch = buildFileMetaPatch(args.set, args.remove)
        assertPatchAgainstSchema(patch, schema)
        const values = await xmetaPatch(path, patch)
        xmetaReadPaths.add(path)
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ path, values }),
            },
          ],
          details: { path, patch, values },
        }
      },
    }),

    defineTool({
      name: "space_find",
      label: "Find Space files",
      description:
        "Find visible files in the Space by case-insensitive glob under an optional path.",
      parameters: Type.Object({
        pattern: Type.String({ minLength: 1, maxLength: 256 }),
        path: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
      }),
      execute: async (_id, args) => {
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        const target = assertScopedPath(args.path ?? ".")
        const inventory = await ctx.spaceHost.listInventory(ctx.spaceId)
        const prefix = target === "." ? "" : target + "/"
        const globLower = args.pattern.toLowerCase()
        const limit = args.limit ?? 100
        const paths: string[] = []
        let total = 0
        for (const file of inventory.files) {
          if (!file.startsWith(prefix)) continue
          const candidate = globLower.includes("/")
            ? file.slice(prefix.length)
            : posix.basename(file)
          if (!matchesGlob(candidate.toLowerCase(), globLower)) continue
          total++
          if (paths.length < limit) paths.push(file)
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ total, paths }),
            },
          ],
          details: { total },
        }
      },
    }),

    defineTool({
      name: "space_grep",
      label: "Search Space text",
      description:
        "Search visible Space text files by regex or literal, optionally scoped by path and glob.",
      parameters: Type.Object({
        pattern: Type.String({ minLength: 1, maxLength: 512 }),
        path: Type.Optional(Type.String()),
        glob: Type.Optional(Type.String()),
        literal: Type.Optional(Type.Boolean()),
        ignoreCase: Type.Optional(Type.Boolean()),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
      }),
      execute: async (_id, args) => {
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        const result = await ctx.spaceHost.grepText(ctx.spaceId, {
          ...args,
          path: args.path ? assertScopedPath(args.path) : undefined,
        })
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          details: {},
        }
      },
    }),

    defineTool({
      name: "space_read",
      label: "Read Space file",
      description:
        "Read a Space text file, supported image, or active skill reference. Supports 1-based line offset and limit. Use eidos_query for .eidos files.",
      parameters: Type.Object({
        path: Type.String({ minLength: 1, maxLength: 2048 }),
        offset: Type.Optional(Type.Integer({ minimum: 1 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 2000 })),
      }),
      execute: async (_id, args, signal) => {
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        const path = assertScopedPath(args.path)
        const bundledRef = resolveBundledSkillReference(ctx.activeSkill(), path)
        if (bundledRef) {
          const text = await readBundledSkillFile(
            bundledRef.name,
            bundledRef.file,
            signal
          )
          return {
            content: [{ type: "text" as const, text }],
            details: {} as Record<string, unknown>,
          }
        }
        if (/\.(png|jpe?g|webp|gif)$/i.test(path)) {
          if (!ctx.supportsImageInput()) {
            throw new Error("Current model does not support image input")
          }
          const mediaRef = await ctx.spaceHost.readMedia(ctx.spaceId, path)
          const modelImg = await ctx.blobStore.readForModel(mediaRef)
          return {
            content: [modelImg],
            details: { media: mediaRef } as Record<string, unknown>,
          }
        }
        const file = await ctx.spaceHost.readText(ctx.spaceId, path)
        ctx.textRevisions.set(path, file.revision)
        const lines = file.content.split("\n")
        const offset = args.offset ?? 1
        const limit = args.limit ?? lines.length
        const sliced = lines.slice(offset - 1, offset - 1 + limit).join("\n")
        return {
          content: [{ type: "text" as const, text: sliced }],
          details: {
            revision: file.revision,
            truncated: file.truncated || offset - 1 + limit < lines.length,
            totalLines: lines.length,
          } as Record<string, unknown>,
        }
      },
    }),

    defineTool({
      name: "space_write",
      label: "Create Space text file",
      description:
        "Create a new text file in the Space. Never overwrites existing files; use space_edit for existing files.",
      executionMode: "sequential",
      parameters: Type.Object({
        path: Type.String({ minLength: 1, maxLength: 2048 }),
        content: Type.String({ maxLength: 128000 }),
      }),
      execute: async (_id, args) => {
        if (!canWrite()) {
          throw new Error("PERMISSION_DENIED: Space write access required")
        }
        const path = assertScopedPath(args.path)
        const res = await ctx.spaceHost.createText(
          ctx.spaceId,
          path,
          args.content
        )
        return {
          content: [{ type: "text" as const, text: JSON.stringify(res) }],
          details: { changeId: res.changeId, path },
        }
      },
    }),

    defineTool({
      name: "space_edit",
      label: "Edit Space text file",
      description:
        "Edit an existing Space text file using unique exact text replacements with revision verification.",
      executionMode: "sequential",
      parameters: Type.Object({
        path: Type.String({ minLength: 1, maxLength: 2048 }),
        oldText: Type.String({ minLength: 1 }),
        newText: Type.String(),
      }),
      execute: async (_id, args) => {
        if (!canWrite()) {
          throw new Error("PERMISSION_DENIED: Space write access required")
        }
        const path = assertScopedPath(args.path)
        const expectedRev = ctx.textRevisions.get(path)
        if (!expectedRev) {
          throw new Error(
            "READ_REQUIRED: Read this Space file with space_read before editing."
          )
        }
        const current = await ctx.spaceHost.readText(ctx.spaceId, path)
        if (current.revision !== expectedRev) {
          throw new Error(
            "REVISION_CONFLICT: File changed. Re-read with space_read first."
          )
        }
        const pos = current.content.indexOf(args.oldText)
        if (pos < 0 || current.content.indexOf(args.oldText, pos + 1) !== -1) {
          throw new Error(
            "MATCH_FAILED: oldText must match exactly once in the current file."
          )
        }
        const nextContent =
          current.content.slice(0, pos) +
          args.newText +
          current.content.slice(pos + args.oldText.length)
        const res = await ctx.spaceHost.saveText(
          ctx.spaceId,
          path,
          nextContent,
          expectedRev,
          ctx.dirtyPaths()
        )
        ctx.textRevisions.set(path, res.revision)
        return {
          content: [{ type: "text" as const, text: JSON.stringify(res) }],
          details: { changeId: res.changeId, path },
        }
      },
    }),

    defineTool({
      name: "space_organize",
      label: "Organize Space files",
      description:
        "Move, copy, rename, create directories, or trash visible Space files.",
      executionMode: "sequential",
      parameters: Type.Object({
        action: Type.Union([
          Type.Literal("move"),
          Type.Literal("copy"),
          Type.Literal("rename"),
          Type.Literal("mkdir"),
          Type.Literal("trash"),
        ]),
        paths: Type.Optional(Type.Array(Type.String(), { maxItems: 60 })),
        folder: Type.Optional(Type.String()),
      }),
      execute: async (_id, args) => {
        if (!canWrite()) {
          throw new Error("PERMISSION_DENIED: Space write access required")
        }
        const req: SpaceOrganizeInput = {
          action: args.action,
          paths: args.paths ?? [],
          folder: args.folder ?? "",
        }
        const outcome = await ctx.spaceHost.organize(ctx.spaceId, req)
        for (const move of outcome.moves) {
          ctx.textRevisions.delete(move.source)
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(outcome) }],
          details: {
            changedPaths:
              outcome.copied ??
              outcome.trashed ??
              outcome.moves.flatMap((m) => [m.source, m.relativePath]),
          },
        }
      },
    }),

    defineTool({
      name: "eidos_query",
      label: "Query Eidos file",
      executionMode: "sequential",
      description:
        "Inspect .eidos tables, fields, formulas, select options, views, and matching rows. Read the target table before every edit.",
      parameters: queryParameters,
      execute: async (_id, options) => {
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        const result = await ctx.spaceHost.queryEidos(ctx.spaceId, options, {
          selectionRefs: ctx.selections(),
          canEdit: canWrite(),
        })
        ctx.eidosPreconditions.set(
          result.readPrecondition.path,
          result.readPrecondition
        )
        const { readPrecondition: _pre, ...publicResult } = result
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(publicResult) },
          ],
          details: { path: options.path, table: result.table },
        }
      },
    }),

    defineTool({
      name: "eidos_mutate",
      label: "Edit Eidos table",
      executionMode: "sequential",
      description:
        "Modify .eidos data, views, or schema with revision validation and lossy conversion approval.",
      parameters: mutationParameters,
      execute: async (callId, args, signal) => {
        if (!canWrite()) {
          throw new Error("PERMISSION_DENIED: Space write access required")
        }
        const change = args as AgentChange
        const precondition = ctx.eidosPreconditions.get(change.path) ?? null
        const receipt = await ctx.spaceHost.mutateEidos(
          ctx.spaceId,
          change,
          precondition,
          {
            idempotencyKey: callId,
            onLossyConfirm: async (details) => {
              const decision = await ctx.approvalHost.requestApproval({
                requestId: randomUUID(),
                threadId: ctx.threadId,
                turnId: ctx.turnId,
                track: "space",
                kind: {
                  type: "space.eidos_lossy_conversion",
                  ...details,
                },
                title: `Convert field ${details.field} (${details.from} → ${details.to})?`,
                detail: `${details.path} · ${details.table}: ${details.impact.affectedRows} affected rows`,
                signal,
              })
              return isApprovalAllowed(decision.decision)
            },
          }
        )
        if (receipt.saved) {
          ctx.eidosPreconditions.delete(change.path)
        }
        const { changeId, fieldDiff, ...publicReceipt } = receipt
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(publicReceipt) },
          ],
          details: {
            changeId,
            fieldDiff,
            preview: receipt.preview,
            path: change.path,
            tableId: receipt.tableId,
            total: receipt.inserted ?? receipt.updated ?? receipt.total,
          },
        }
      },
    }),

    defineTool({
      name: "space_transcribe",
      label: "Transcribe audio",
      executionMode: "sequential",
      description:
        "Transcribe a local audio or video file (.wav, .mp3, .m4a, .mp4, .flac, .ogg, .aac) in the current Space completely offline using TinyASR. Pass language (e.g. 'zh', 'en', 'ja', 'ko') or omit / pass 'auto' to detect automatically.",
      parameters: Type.Object({
        path: Type.String({ minLength: 1, maxLength: 2048 }),
        language: Type.Optional(Type.String({ minLength: 1, maxLength: 32 })),
        includeTimestamps: Type.Optional(Type.Boolean()),
        contextPhrases: Type.Optional(
          Type.Array(Type.String({ minLength: 1, maxLength: 128 }), {
            maxItems: 32,
          })
        ),
      }),
      execute: async (_id, args) => {
        if (!canRead())
          throw new Error("PERMISSION_DENIED: Space read disabled")
        if (!ctx.spaceHost.transcribeAudio) {
          throw new Error("ASR_UNAVAILABLE: Local transcription is not enabled")
        }
        const targetPath = assertScopedPath(args.path)
        if (targetPath === ".") {
          throw new Error(
            "INVALID_REQUEST: Specify a Space-relative audio path"
          )
        }
        const result = await ctx.spaceHost.transcribeAudio(ctx.spaceId, {
          path: targetPath,
          ...(args.language ? { language: args.language } : {}),
          ...(args.includeTimestamps !== undefined
            ? { includeTimestamps: args.includeTimestamps }
            : {}),
          ...(args.contextPhrases?.length
            ? { contextPhrases: args.contextPhrases }
            : {}),
        })
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          details: {
            path: result.path,
            language: result.language,
            durationSec: result.durationSec,
          },
        }
      },
    }),
  ]
}
