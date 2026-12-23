import { createHash } from "node:crypto"
import { defineTool } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import type { PluginBuildHost } from "../hosts/plugin-build-host"
import type { SpaceHost } from "../hosts/space-host"
import {
  isPluginDraft,
  type PluginDraft,
  type PluginTool,
  type SpaceAccessMode,
} from "../protocol/schema"

export interface PluginToolContext {
  threadId: string
  spaceId?: string
  spaceHost?: SpaceHost
  pluginBuildHost?: PluginBuildHost
  spaceAccess: () => SpaceAccessMode
  allowPluginAuthoring: () => boolean
  pluginTools: () => PluginTool[]
  getLatestDraft: () => PluginDraft | undefined
  setLatestDraft: (draft: PluginDraft) => void
  nextRevision: () => number
  onProgress?: (progress: {
    phase: "compiling" | "built" | "failed"
    file: string
    name?: string
    chars?: number
    diagnostic?: string
  }) => void
}

function pluginFile(kind: unknown): string {
  return kind === "theme" ? "theme.css" : "main.ts"
}

export function createPluginTools(ctx: PluginToolContext) {
  const authoringTools = [
    defineTool({
      name: "build_plugin",
      label: "Build Eidos plugin",
      executionMode: "sequential",
      description:
        "Compile a Space plugin (theme, page view, or file view) via PluginBuildHost.",
      parameters: Type.Object({
        name: Type.String(),
        kind: Type.Union([
          Type.Literal("page"),
          Type.Literal("file"),
          Type.Literal("theme"),
        ]),
        extensions: Type.Optional(Type.Array(Type.String())),
        document: Type.Optional(Type.Boolean()),
        eidosFiles: Type.Optional(
          Type.Object({
            read: Type.Optional(Type.Literal(true)),
            write: Type.Optional(Type.Literal(true)),
            attachments: Type.Optional(Type.Literal(true)),
          })
        ),
        ai: Type.Optional(
          Type.Array(
            Type.Union([
              Type.Literal("generateImage"),
              Type.Literal("classify"),
            ])
          )
        ),
        source: Type.String({ maxLength: 96000 }),
      }),
      execute: async (_id, args) => {
        if (!ctx.allowPluginAuthoring() || !ctx.pluginBuildHost) {
          throw new Error("Plugin authoring is disabled")
        }
        const id =
          "local.studio" +
          createHash("sha256")
            .update(ctx.threadId + (args.kind === "theme" ? ":theme" : ""))
            .digest("hex")
            .slice(0, 16)
        const draft: PluginDraft = {
          id,
          revision: ctx.nextRevision(),
          name: args.name,
          source: args.source,
          kind: args.kind,
          ...(args.extensions !== undefined
            ? { extensions: args.extensions }
            : {}),
          ...(args.document !== undefined ? { document: args.document } : {}),
          ...(args.ai !== undefined ? { ai: args.ai } : {}),
          ...(args.eidosFiles !== undefined
            ? { eidosFiles: args.eidosFiles }
            : {}),
        }
        if (!isPluginDraft(draft)) {
          throw new Error("Invalid plugin draft parameters")
        }
        const file = pluginFile(draft.kind)
        ctx.onProgress?.({
          phase: "compiling",
          file,
          name: draft.name,
          chars: draft.source.length,
        })
        ctx.setLatestDraft(draft)
        const result = await ctx.pluginBuildHost.compileDraft(draft)
        if (!result.ok) {
          ctx.onProgress?.({
            phase: "failed",
            file,
            name: draft.name,
            diagnostic: result.diagnostic.slice(0, 300),
          })
          throw new Error(
            `${result.diagnostic}\nDraft retained. Fix with edit_plugin.`
          )
        }
        ctx.onProgress?.({
          phase: "built",
          file,
          name: draft.name,
          chars: draft.source.length,
        })
        return {
          content: [
            {
              type: "text" as const,
              text: `Compiled plugin ${draft.name} version 0.1.${draft.revision} (${draft.kind}).`,
            },
          ],
          details: {
            draft: { ...draft, source: undefined },
            hash: result.hash,
          },
        }
      },
    }),

    defineTool({
      name: "edit_plugin",
      label: "Edit Eidos plugin",
      executionMode: "sequential",
      description:
        "Apply ordered exact-match fixes to the latest plugin draft and recompile.",
      parameters: Type.Object({
        edits: Type.Array(
          Type.Object({
            oldText: Type.String({ minLength: 1, maxLength: 96000 }),
            newText: Type.String({ maxLength: 96000 }),
          }),
          { minItems: 1, maxItems: 32 }
        ),
      }),
      execute: async (_id, { edits }) => {
        if (!ctx.allowPluginAuthoring() || !ctx.pluginBuildHost) {
          throw new Error("Plugin authoring is disabled")
        }
        const current = ctx.getLatestDraft()
        if (!current) {
          throw new Error("No plugin draft. Use build_plugin first.")
        }
        let source = current.source
        for (const [index, { oldText, newText }] of edits.entries()) {
          const start = source.indexOf(oldText)
          if (start < 0 || source.indexOf(oldText, start + 1) !== -1) {
            throw new Error(`Edit ${index + 1} must match exactly once.`)
          }
          source =
            source.slice(0, start) +
            newText +
            source.slice(start + oldText.length)
        }
        const updated: PluginDraft = {
          ...current,
          revision: ctx.nextRevision(),
          source,
        }
        if (!isPluginDraft(updated)) {
          throw new Error("Updated plugin draft is invalid.")
        }
        ctx.setLatestDraft(updated)
        const file = pluginFile(updated.kind)
        ctx.onProgress?.({
          phase: "compiling",
          file,
          name: updated.name,
          chars: updated.source.length,
        })
        const result = await ctx.pluginBuildHost.compileDraft(updated)
        if (!result.ok) {
          ctx.onProgress?.({
            phase: "failed",
            file,
            name: updated.name,
            diagnostic: result.diagnostic.slice(0, 300),
          })
          throw new Error(result.diagnostic)
        }
        ctx.onProgress?.({
          phase: "built",
          file,
          name: updated.name,
          chars: updated.source.length,
        })
        return {
          content: [
            {
              type: "text" as const,
              text: `Compiled plugin ${updated.name} version 0.1.${updated.revision}.`,
            },
          ],
          details: {
            draft: { ...updated, source: undefined },
            hash: result.hash,
          },
        }
      },
    }),
  ]

  const contributedTools = ctx.pluginTools().map((tool) =>
    defineTool({
      name: tool.name,
      label: `${tool.plugin} · ${tool.id}`,
      description: `${tool.plugin} / ${tool.id} — ${tool.description}`,
      parameters: Type.Object({
        ...(tool.extensions ? { path: Type.String() } : {}),
        input: Type.Optional(Type.String({ maxLength: 8192 })),
      }),
      execute: async (_id, args) => {
        if (!ctx.spaceId || !ctx.spaceHost?.invokePluginTool) {
          throw new Error("Plugin tool unavailable")
        }
        const output = await ctx.spaceHost.invokePluginTool(ctx.spaceId, {
          toolName: tool.name,
          path: typeof args.path === "string" ? args.path : undefined,
          input: args.input,
          writeAllowed:
            ctx.spaceAccess() === "write" || ctx.spaceAccess() === "full",
          threadId: ctx.threadId,
        })
        return {
          content: [{ type: "text" as const, text: output }],
          details: { plugin: tool.plugin },
        }
      },
    })
  )

  return [...authoringTools, ...contributedTools]
}
