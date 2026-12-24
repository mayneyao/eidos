import type { ToolCall } from "@earendil-works/pi-ai"
import {
  isPluginDraft,
  type PluginDraft,
} from "../../shared/agent/agent-plugin"
import type { ToolProgress } from "../../shared/agent/pi"

export const failedPluginEntry = "lite.plugin.failed-draft"

export function patchPlugin(
  draft: PluginDraft | undefined,
  edits: { oldText: string; newText: string }[],
  revision: number
): PluginDraft {
  if (!draft) throw Error("No plugin draft. Use build_plugin first.")
  let source = draft.source
  for (const [index, { oldText, newText }] of edits.entries()) {
    const start = source.indexOf(oldText)
    if (!oldText || start < 0 || source.indexOf(oldText, start + 1) !== -1)
      throw Error(
        "Edit " +
          (index + 1) +
          " must match exactly once. No changes applied. Include unique surrounding text."
      )
    if (source.length - oldText.length + newText.length > 96000)
      throw Error("Plugin source exceeds 96000 characters. No changes applied.")
    source =
      source.slice(0, start) + newText + source.slice(start + oldText.length)
  }
  const updated = { ...draft, revision, source }
  if (!isPluginDraft(updated) || source === draft.source)
    throw Error("Expected a non-empty change to the current plugin source.")
  return updated
}

export function pluginFile(kind: unknown) {
  return kind === "theme" ? "theme.css" : "main.ts"
}

// Pi provides parsed partial arguments. Only forward visible source snippets,
// never a raw argument stream, thinking blocks or unrelated tool inputs.
export function writingProgress(
  call: ToolCall,
  draft?: PluginDraft
): ToolProgress | undefined {
  const args = call.arguments
  const edit = call.name === "edit_plugin"
  const plugin = edit || call.name === "build_plugin"
  if (!plugin && call.name !== "write" && call.name !== "edit") return
  const name = edit ? draft?.name : args.name
  const file = plugin ? pluginFile(edit ? draft?.kind : args.kind) : args.path
  if (typeof file !== "string" || !file) return
  const source = plugin ? args.source : args.content
  const parts = Array.isArray(args.edits)
    ? args.edits
        .slice(0, 32)
        .map((v: unknown) =>
          v &&
          typeof v === "object" &&
          "newText" in v &&
          typeof v.newText === "string"
            ? v.newText
            : ""
        )
    : [
        typeof source === "string"
          ? source
          : typeof args.newText === "string"
            ? args.newText
            : "",
      ]
  return {
    phase: edit || call.name === "edit" ? "editing" : "writing",
    file: file.slice(0, 256),
    name: plugin && typeof name === "string" ? name.slice(0, 64) : undefined,
    chars: parts.reduce((n, part) => n + part.length, 0),
    preview: plugin
      ? parts
          .map((p) => p.slice(-2000))
          .join("\n")
          .slice(-2000)
      : undefined,
  }
}
