import { randomUUID } from "node:crypto"
import type { PiChangeSet } from "../../../shared/agent/pi"
import type { RuntimeCalls } from "../../../shared/contracts"
import type { SpaceSession } from "../../space/space-session"
import { assertSpaceRootIdentity } from "../../space/space-paths"
import { explorerGitignoreFilter } from "../../space/explorer-gitignore"

type Inverse =
  | { kind: "text"; revision: string; baseRevision: string; content: string }
  | ({
      fileId: string
      revision: string
      tableId: string
      baseRevision: string
    } & (
      | { kind: "update"; updates: RuntimeCalls["updateRows"]["args"][1] }
      | { kind: "insert"; ids: string[] }
      | { kind: "rename"; name: string }
    ))
type Entry = { summary: PiChangeSet; inverse?: Inverse; busy?: boolean }
// Keep undo data in the host. Chat history only needs an opaque receipt ID.
const journals = new WeakMap<SpaceSession, Map<string, Entry>>()

export function recordChange(
  session: SpaceSession,
  summary: Omit<PiChangeSet, "status">,
  inverse?: Inverse,
  preview = false
) {
  let journal = journals.get(session)
  if (!journal) {
    journal = new Map()
    journals.set(session, journal)
  }
  const id = randomUUID()
  // Keep at most 64 receipts, with a bounded inverse even for large cells.
  if (
    inverse &&
    JSON.stringify(inverse, (_, v) => (typeof v === "bigint" ? String(v) : v))
      .length > 256000
  )
    inverse = undefined
  if (summary.diff && JSON.stringify(summary.diff).length > 256000)
    summary = { ...summary, diff: undefined }
  // A turn can span manual edits. Only advertise a chain across matching revisions.
  if (inverse) {
    for (const [previousChangeId, entry] of [...journal].reverse()) {
      if (
        entry.summary.path !== summary.path ||
        entry.summary.status === "preview"
      )
        continue
      const prior = entry.inverse
      if (
        prior &&
        prior.revision === inverse.baseRevision &&
        (inverse.kind === "text"
          ? prior.kind === "text"
          : prior.kind !== "text" && prior.fileId === inverse.fileId)
      )
        summary = { ...summary, previousChangeId }
      break
    }
  }
  journal.set(id, {
    summary: {
      ...summary,
      status: preview ? "preview" : inverse ? "available" : "recorded",
    },
    inverse,
  })
  if (journal.size > 64) journal.delete(journal.keys().next().value!)
  return id
}

export async function agentChangeSet(
  session: SpaceSession,
  id: string,
  undo = false,
  allowed: () => boolean = () => true
): Promise<PiChangeSet | null> {
  const entry = journals.get(session)?.get(id)
  if (!entry) return null
  const { summary, inverse } = entry
  if (!undo || !inverse) return summary
  const { path } = summary
  const check = () => {
    if (
      !allowed() ||
      session.readOnly ||
      journals.get(session)?.get(id) !== entry
    )
      throw Error("Change unavailable")
  }
  if (entry.busy) throw Error("Undo in progress")
  entry.busy = true
  try {
    check()
    await assertSpaceRootIdentity(session.canonical)
    if (
      (
        await explorerGitignoreFilter(session.canonical.root, null)(
          [path],
          new Set()
        )
      ).size
    )
      throw Error("Ignored path")
    check()
    if (inverse.kind === "text") {
      const result = await session.saveTextFile(
        {
          relativePath: path,
          content: inverse.content,
          expectedRevision: inverse.revision,
        },
        "plugin",
        check
      )
      if (result.status !== "saved") throw Error("File changed")
    } else {
      const file = await session.openEidosFile(path)
      const guard = (revision: string, fileId: string) => {
        check()
        if (revision !== inverse.revision || fileId !== inverse.fileId)
          throw Error("Table changed")
      }
      const { tableId } = inverse
      const result =
        inverse.kind === "update"
          ? await session.callRuntime(
              file.sessionId,
              "updateRows",
              [tableId, inverse.updates],
              undefined,
              guard
            )
          : inverse.kind === "insert"
            ? await session.callRuntime(
                file.sessionId,
                "deleteRows",
                [tableId, inverse.ids],
                undefined,
                guard
              )
            : await session.callRuntime(
                file.sessionId,
                "updateTable",
                [tableId, { name: inverse.name }],
                undefined,
                guard
              )
      const revision =
        "metadata" in result ? result.metadata.revision : result.revision
      // Undo is a new revision. Only reconnect the exact preceding write.
      if (revision !== undefined) {
        for (const item of journals.get(session)!.values()) {
          const prior = item.inverse
          if (
            item !== entry &&
            item.summary.path === path &&
            prior &&
            prior.kind !== "text" &&
            prior.fileId === inverse.fileId &&
            prior.revision === inverse.baseRevision
          ) {
            item.inverse = { ...prior, revision: String(revision) }
            break
          }
        }
      }
    }
    entry.inverse = undefined
    entry.summary = { ...summary, status: "undone" }
    return entry.summary
  } finally {
    entry.busy = false
  }
}
