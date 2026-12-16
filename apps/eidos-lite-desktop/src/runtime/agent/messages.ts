import { inspection } from "./pi-space-tools"
import { webRequest } from "./pi-web-activity"
import { maxChatImages, webTools } from "../../shared/agent/pi"
import { validPath } from "../../shared/agent/agent-references"
import {
  builtins,
  builtinCommand,
  canonicalSkill,
} from "../../shared/agent/agent-skills"
import { basename } from "node:path"
import { join, dirname } from "node:path"
import {
  parseSkillBlock,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent"
import type {
  PiChangeHistory,
  PiChangeSet,
  PiActivity,
  PiMessage,
} from "../../shared/agent/pi"

export function queryRecords(content: string) {
  const { rowIds, rows, ...metadata } = JSON.parse(content) as {
    rowIds?: string[]
    rows?: unknown[][]
    [key: string]: unknown
  }
  if (rowIds === undefined && rows === undefined) return metadata
  if (
    !Array.isArray(rowIds) ||
    !Array.isArray(rows) ||
    rows.length !== rowIds.length
  )
    throw Error("Query rows and IDs do not match")
  return {
    ...metadata,
    rows: rows.map((values, i) => ({ rowId: rowIds[i], values })),
  }
}

export const marker = "\n\n[Eidos attachment] "
export function messageBody(
  m: Extract<SessionEntry, { type: "message" }>["message"]
) {
  if (m.role !== "assistant" && m.role !== "user") return ""
  return typeof m.content === "string"
    ? m.content
    : m.content.map((part) => (part.type === "text" ? part.text : "")).join("")
}
// Pi appends geometry hints after structured references. Only the model
// needs those hints, and they would break reference parsing and steer matching.
export function imagePrompt(text: string) {
  return text.replace(
    /\n(?:\n\[Image: original \d+x\d+, displayed at \d+x\d+\. Multiply coordinates by [\d.]+ to map to original image\.\])+$/,
    ""
  )
}
export function visibleMessage(entry: SessionEntry): PiMessage | undefined {
  if (entry.type === "custom_message" && entry.customType === "lite.skill.exit")
    return { role: "user", text: "/pite:chat", entryId: entry.id }
  if (
    entry.type === "custom_message" &&
    entry.display &&
    typeof entry.content === "string"
  )
    return { role: "assistant", text: entry.content, entryId: entry.id }
  if (entry.type !== "message") return
  const m = entry.message
  if (m.role !== "assistant" && m.role !== "user") return
  const body = messageBody(m)
  const imageCount = Array.isArray(m.content)
    ? m.content.filter((part) => part.type === "image").length
    : 0
  if (!body && !imageCount) return
  if (m.role === "assistant")
    return { role: m.role, text: body, entryId: entry.id }
  const [text, attachment] = displayPrompt(
    imageCount ? imagePrompt(body) : body
  ).split(marker)
  return {
    role: m.role,
    text,
    attachment,
    ...(imageCount && { imageCount }),
    entryId: entry.id,
  }
}

export function sessionSkillName({
  name,
  location,
}: {
  name: string
  location: string
}) {
  // Pre-namespace sessions stored the bare name and a bundled file location.
  if (
    location.startsWith("~/.agents/skills/") ||
    location.startsWith("~/.eidos/agent/skills/")
  )
    return basename(dirname(location)) || name
  return builtins.includes(name) ? builtinCommand(name) : canonicalSkill(name)
}
export function displayPrompt(body: string) {
  const block = parseSkillBlock(body)
  return block
    ? ("/" + sessionSkillName(block) + " " + (block.userMessage ?? "")).trim()
    : body
}
// Only project display metadata. Tool bodies may contain private rows, images or source code.
// Activity crosses into the renderer. Keep command output, script bodies and
// likely credentials out of both live summaries and replayed history.
function commandPreview(command: string) {
  const [line, ...rest] = command.trim().split(/[\r\n]/, 2)
  if (!line) return ""
  if (
    /(?:authorization|bearer|password|passwd|secret|token|api[-_]?key|private[-_]?key|--user\b|(?:^|\s)-[up]\s|:\/\/[^/\s]+@|[?&]\w+=|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)\w{8})/i.test(
      line
    )
  )
    return ""
  const preview = line
    .replace(/(\b\w+=)(?:"[^"]*"|'[^']*'|[^\s;]+)/g, "$1…")
    .replace(/(\s-(?:c|e)\s+|<<<\s*).+$/, "$1…")
  return (
    preview.slice(0, 512) + (rest.length || preview.length > 512 ? " …" : "")
  )
}

export function changeResult(details: unknown) {
  if (!details || typeof details !== "object") return {}
  return {
    ...rowResult(details),
    ...("preview" in details && details.preview === true
      ? { preview: true }
      : {}),
    ...("changeId" in details &&
    typeof details.changeId === "string" &&
    /^[0-9a-f-]{36}$/.test(details.changeId)
      ? { changeId: details.changeId }
      : {}),
  }
}
export function rowResult(details: unknown) {
  if (
    !details ||
    typeof details !== "object" ||
    !("total" in details) ||
    typeof details.total !== "number" ||
    !Number.isInteger(details.total) ||
    details.total < 1 ||
    details.total > 100
  )
    return {}
  return {
    total: details.total,
    tableId:
      "tableId" in details && typeof details.tableId === "string"
        ? details.tableId
        : undefined,
  }
}
export function organizedPaths(details: unknown) {
  if (
    !details ||
    typeof details !== "object" ||
    !("changedPaths" in details) ||
    !Array.isArray(details.changedPaths)
  )
    return {}
  return {
    changedPaths: details.changedPaths
      .slice(0, 120)
      .filter((p): p is string => typeof p === "string"),
  }
}
export function subagentResult(details: unknown) {
  if (!details || typeof details !== "object") return {}
  return {
    answer:
      "answer" in details && typeof details.answer === "string"
        ? details.answer.slice(0, 12000)
        : undefined,
    steps:
      "steps" in details && Array.isArray(details.steps)
        ? details.steps
            .slice(-50)
            .filter(
              (step: PiActivity) =>
                step &&
                inspection.includes(step.name) &&
                typeof step.target === "string" &&
                (step.scope === undefined || typeof step.scope === "string") &&
                (step.total === undefined || Number.isSafeInteger(step.total))
            )
        : undefined,
  }
}
export function sessionResult(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("sessionId" in value) ||
    typeof value.sessionId !== "string" ||
    !/^[-\w]+$/.test(value.sessionId)
  )
    return {}
  return {
    sessionId: value.sessionId,
    entryId:
      "entryId" in value && typeof value.entryId === "string"
        ? value.entryId
        : undefined,
  }
}
export function describeTool(
  id: string,
  name: string,
  args: unknown,
  attachment?: string
): PiActivity {
  const fields =
    args && typeof args === "object" ? (args as Record<string, unknown>) : {}
  const field = (key: string) =>
    typeof fields[key] === "string" ? fields[key].slice(0, 512) : ""
  const base = { id, name, status: "running" as const, action: "" }
  if (name === "generate_image")
    return {
      ...base,
      target: "",
      referencePaths: Array.isArray(fields.references)
        ? fields.references.slice(0, maxChatImages).filter(validPath)
        : [],
    }
  if (webTools.has(name)) return { ...base, ...webRequest(name, fields) }
  if (name.startsWith("session_") || name === "subagent")
    return {
      ...base,
      target:
        field("sessionId") || field("query") || field("message").slice(0, 90),
    }
  if (name === "bash")
    return {
      ...base,
      target: commandPreview(
        typeof fields.command === "string" ? fields.command : ""
      ),
    }
  if (name === "grep" || name === "find")
    return {
      ...base,
      target: field("pattern"),
      scope: [field("path"), field("glob")]
        .filter((v) => v && v !== ".")
        .join(" / "),
    }
  if (name === "ls") return { ...base, target: field("path") || "." }
  if (name === "organize" || name === "space_organize") {
    const paths = Array.isArray(fields.paths)
      ? fields.paths.filter((v): v is string => typeof v === "string")
      : []
    const sources =
      paths.slice(0, 3).join(", ").slice(0, 256) +
      (paths.length > 3 ? " …" : "")
    return {
      ...base,
      action: field("action") || "move",
      target: [sources, field("folder")].filter(Boolean).join(" → "),
    }
  }
  const added =
    (name === "eidos_mutate" || name === "eidos_schema") &&
    fields.action === "add_field" &&
    Array.isArray(fields.fields)
      ? fields.fields[0]
      : undefined
  const action =
    name === "eidos_query" && fields.previewFormula
      ? "preview_formula"
      : added?.type === "formula"
        ? "add_formula"
        : name === "space_files" && !field("path")
          ? "search"
          : field("operation") || field("action")
  return {
    id,
    name,
    status: "running",
    filePath: field("path") || undefined,
    target:
      (name === "read" || name === "read_context") && !field("path")
        ? (attachment ?? "")
        : [
            field("path") || field("folder"),
            field("table"),
            field("name") ||
              field("field") ||
              (typeof added?.name === "string"
                ? added.name.slice(0, 256)
                : field("query")),
          ]
            .filter(Boolean)
            .join(" / "),
    action,
  }
}
// Keep historical diffs in the host, separate from renderer messages and undo.
export function replayChanges(
  messages: PiMessage[],
  patches: Map<string, string>,
  creations: Map<PiActivity, string>,
  fields = new Map<string, PiChangeSet>()
): PiChangeHistory {
  const entries: PiChangeHistory["entries"] = []
  let budget = 4 * 1024 * 1024
  for (let i = messages.length - 1; i >= 0; i--) {
    const a = messages[i].activity
    if (a?.status !== "done" || a.preview || !a.filePath || !a.changeId)
      continue
    const patch = patches.get(a.changeId)
    const created = creations.get(a)
    const summary: PiChangeSet = fields.get(a.changeId) ?? {
      path: a.filePath,
      status: "recorded",
    }
    if (summary.diff) {
      const size = JSON.stringify(summary.diff).length
      if (size > Math.min(budget, 256000)) delete summary.diff
      else budget -= size
    }
    // Space write is create-only. Replay its original content even if the
    // file has since changed or disappeared from the working tree.
    if (created !== undefined && created.length <= Math.min(budget, 256000)) {
      summary.diff = { kind: "text", before: "", after: created }
      budget -= created.length
    } else if (
      patch &&
      patch.length <= Math.min(budget, 256000) &&
      patch.startsWith("--- ") &&
      patch.includes("\n@@ ")
    ) {
      summary.diff = { kind: "patch", patch }
      budget -= patch.length
    }
    entries.push([a.changeId, summary])
  }
  return { type: "change-history", entries }
}
