import { randomUUID } from "node:crypto"
import { matchesGlob, posix } from "node:path"
import { defineTool } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import type { ApprovalHost } from "../hosts/approval-host"
import type {
  EidosReadPrecondition,
  SelectedRecordRef,
  SpaceHost,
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

export interface SpaceToolContext {
  threadId: string
  turnId: string
  spaceId: string
  spaceHost: SpaceHost
  approvalHost: ApprovalHost
  blobStore: BlobStore
  access: () => SpaceAccessMode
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

export function createSpaceTools(ctx: SpaceToolContext) {
  const canRead = () => ctx.access() !== "none"
  const canWrite = () => ctx.access() === "write" || ctx.access() === "full"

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
  ]
}
