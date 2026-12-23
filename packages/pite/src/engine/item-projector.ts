import type { Item, ItemStatus, MediaRef } from "../protocol/schema"

export function sanitizeCommandPreview(command: string): string {
  const [line, ...rest] = command.trim().split(/[\r\n]/, 2)
  if (!line) return ""
  if (
    /(?:authorization|bearer|password|passwd|secret|token|api[-_]?key|private[-_]?key|--user\b|(?:^|\s)-[up]\s|:\/\/[^/\s]+@|[?&]\w+=|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)\w{8})/i.test(
      line
    )
  ) {
    return "[redacted command]"
  }
  const preview = line
    .replace(/(\b\w+=)(?:"[^"]*"|'[^']*'|[^\s;]+)/g, "$1…")
    .replace(/(\s-(?:c|e)\s+|<<<\s*).+$/, "$1…")
  return (
    preview.slice(0, 512) + (rest.length || preview.length > 512 ? " …" : "")
  )
}

function strField(obj: Record<string, unknown>, key: string): string {
  return typeof obj[key] === "string" ? obj[key].slice(0, 512) : ""
}

export function createToolItem(
  turnId: string,
  callId: string,
  toolName: string,
  args: unknown
): Item {
  const fields =
    args && typeof args === "object" ? (args as Record<string, unknown>) : {}

  if (toolName === "generate_image") {
    return {
      id: callId,
      turnId,
      type: "imageGeneration",
      promptSummary: strField(fields, "prompt").slice(0, 160),
      images: [],
      status: "running",
    }
  }

  if (toolName === "build_plugin" || toolName === "edit_plugin") {
    return {
      id: callId,
      turnId,
      type: "pluginBuild",
      phase: toolName === "edit_plugin" ? "editing" : "writing",
      file: fields.kind === "theme" ? "theme.css" : "main.ts",
      name: strField(fields, "name") || undefined,
      status: "running",
    }
  }

  if (toolName === "subagent") {
    return {
      id: callId,
      turnId,
      type: "delegation",
      targetThreadId: strField(fields, "threadId") || undefined,
      status: "running",
    }
  }

  return {
    id: callId,
    turnId,
    type: "spaceToolCall",
    tool: toolName,
    action: strField(fields, "action") || strField(fields, "operation") || "",
    target:
      [
        strField(fields, "path") || strField(fields, "folder"),
        strField(fields, "table"),
        strField(fields, "pattern") || strField(fields, "field"),
      ]
        .filter(Boolean)
        .join(" / ") || ".",
    filePath: strField(fields, "path") || undefined,
    status: "running",
  }
}

export function finalizeToolItem(
  item: Item,
  isError: boolean,
  details: unknown,
  errorText?: string
): Item {
  const status: ItemStatus = isError ? "failed" : "done"
  const d =
    details && typeof details === "object"
      ? (details as Record<string, unknown>)
      : {}

  if (item.type === "commandExecution") {
    return {
      ...item,
      status,
      ...(typeof d.exitCode === "number" || d.exitCode === null
        ? { exitCode: d.exitCode as number | null }
        : {}),
      ...(isError && errorText ? { error: errorText.slice(0, 500) } : {}),
    }
  }

  if (item.type === "imageGeneration") {
    const images = Array.isArray(d.images) ? (d.images as MediaRef[]) : []
    const savedPaths = Array.isArray(d.savedPaths)
      ? d.savedPaths.filter((p): p is string => typeof p === "string")
      : undefined
    return {
      ...item,
      status,
      images,
      ...(savedPaths?.length ? { savedPaths } : {}),
      ...(isError && errorText ? { error: errorText.slice(0, 500) } : {}),
    }
  }

  if (item.type === "pluginBuild") {
    return {
      ...item,
      phase: isError ? "failed" : "built",
      status,
      ...(isError && errorText ? { diagnostic: errorText.slice(0, 500) } : {}),
    }
  }

  if (item.type === "delegation") {
    return {
      ...item,
      status,
      ...(typeof d.childThreadId === "string"
        ? { targetThreadId: d.childThreadId }
        : typeof d.targetThreadId === "string"
          ? { targetThreadId: d.targetThreadId }
          : {}),
      ...(typeof d.answer === "string" ? { answer: d.answer } : {}),
      ...(isError && errorText ? { error: errorText.slice(0, 500) } : {}),
    }
  }

  if (item.type === "spaceToolCall") {
    return {
      ...item,
      status,
      ...(typeof d.changeId === "string" ? { changeId: d.changeId } : {}),
      ...(typeof d.tableId === "string" ? { tableId: d.tableId } : {}),
      ...(typeof d.total === "number" ? { total: d.total } : {}),
      ...(d.preview === true ? { preview: true } : {}),
      ...(Array.isArray(d.changedPaths)
        ? {
            changedPaths: d.changedPaths.filter(
              (p): p is string => typeof p === "string"
            ),
          }
        : {}),
      ...(isError && errorText ? { error: errorText.slice(0, 500) } : {}),
    }
  }

  return item
}
