import { browserUrl } from "../sidebar-browser"
import type {
  SpaceReference,
  ResourceQuote as ChatQuote,
} from "../workbench-resources"
export type {
  SpaceReference,
  ResourceQuote as ChatQuote,
} from "../workbench-resources"
export type Reference = SpaceReference | ChatQuote | string

const marker = "\n\n[Space references]\n"
export const session = /^@\[([^\]\n]*)\]\(session:([\w-]+)(?:\/([\w-]+))?\)$/
export function validPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    !/[:\\\x00-\x1f]/.test(path) &&
    path.split("/").every((p) => p && p !== "." && p !== "..")
  )
}
export function validReference(item: unknown): item is Reference {
  if (typeof item === "string") return session.test(item)
  if (!item || typeof item !== "object") return false
  if ("comment" in item && typeof item.comment !== "string") return false
  if ("chatQuote" in item)
    return (
      typeof item.chatQuote === "string" &&
      !!item.chatQuote.trim() &&
      (!("skillContext" in item) || item.skillContext === true) &&
      (!("source" in item) ||
        (!!item.source &&
          typeof item.source === "object" &&
          "sessionId" in item.source &&
          typeof item.source.sessionId === "string" &&
          /^[\w-]+$/.test(item.source.sessionId) &&
          "entryId" in item.source &&
          typeof item.source.entryId === "string" &&
          /^[\w-]+$/.test(item.source.entryId))) &&
      (!("web" in item) ||
        (!!item.web &&
          typeof item.web === "object" &&
          "url" in item.web &&
          !!browserUrl(item.web.url) &&
          "title" in item.web &&
          typeof item.web.title === "string"))
    )
  const r = item as SpaceReference
  return (
    validPath(r.path) &&
    (r.folder === undefined || typeof r.folder === "boolean") &&
    [r.table, r.tableId, r.quote].every(
      (v) => v === undefined || typeof v === "string"
    ) &&
    (r.rowIds === undefined ||
      (Array.isArray(r.rowIds) &&
        r.rowIds.every((id) => typeof id === "string")))
  )
}
export function withReferences(text: string, refs: Reference[]) {
  return refs.length ? text + marker + JSON.stringify(refs) : text
}
export function splitReferences(text: string): {
  body: string
  refs: Reference[]
} {
  const i = text.lastIndexOf(marker)
  if (i >= 0)
    try {
      const refs: unknown = JSON.parse(text.slice(i + marker.length))
      if (Array.isArray(refs) && refs.length && refs.every(validReference))
        return { body: text.slice(0, i), refs }
    } catch {
      // A user may have typed the marker as ordinary text.
    }
  return { body: text, refs: [] }
}
export function recordSelections(text: string) {
  return splitReferences(text).refs.flatMap((ref) =>
    typeof ref === "string" ||
    "chatQuote" in ref ||
    !ref.tableId ||
    !ref.table ||
    !ref.rowIds?.length
      ? []
      : [
          {
            path: ref.path,
            table: ref.table,
            tableId: ref.tableId,
            rowIds: ref.rowIds,
          },
        ]
  )
}
