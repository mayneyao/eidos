import {
  AgentInputError,
  describeTable,
  planQuery,
  referencedPage,
} from "./agent-eidos"
import type {
  AgentQuery,
  EidosChangeRequest,
} from "../../../shared/agent/pi-eidos"
import type { SpaceSession } from "../../space/space-session"
import { matchesGlob } from "node:path"
import type { SpaceGrep, SpaceInventory } from "../../../shared/agent/pi"
import { searchSpaceText, TEXT_EXTENSIONS } from "../../space/text-search"
import {
  agentImageLimit,
  isAgentImage,
  type PiFileResult,
  type PiSpaceRequest,
  type PiWriteRequest,
} from "../../../shared/agent/pi"
import { access, constants, open } from "node:fs/promises"
import { join, posix } from "node:path"
import { explorerGitignoreFilter } from "../../space/explorer-gitignore"
import type { PiOrganizeRequest } from "../../../shared/agent/pi"
import {
  EIDOS_LITE_TEXT_PREVIEW_BYTES_MAX,
  type SpaceTreeEntry,
} from "../../../shared/contracts"
import { resolveMediaFile } from "../../space/media-file-preview"
import { detectRasterMediaType } from "../../space/eidos-file-attachments"
import type { recordSelections } from "../../../shared/agent/agent-references"
import { recordChange } from "./agent-change-set"
import { commitAgentMutation, type ConfirmConversion } from "./agent-mutations"
import { tableAttachment } from "../../../shared/agent/agent-context"
import { RuntimePool } from "../../runtime/runtime-pool"
import {
  assertSpaceRootIdentity,
  normalizeSpaceEntryName,
  listSpaceTree,
} from "../../space/space-paths"
export type AgentReads = Map<
  string,
  {
    revision: string
    fileId?: string
    tableId?: string
    rows?: string[]
    truncated?: boolean
    completeSelection?: boolean
  }
>

// Only parent observations can establish or invalidate a write precondition.
export async function readAgentSpace(
  session: SpaceSession,
  spaceId: string,
  data: PiSpaceRequest,
  turn: {
    write?: boolean
    dirty?: ReadonlySet<string>
    reads: AgentReads
    listed: Map<string, string>
    selections?: ReturnType<typeof recordSelections>
  }
) {
  const listed = data.inspectionOnly ? new Map<string, string>() : turn.listed
  if (data.inventory || data.grep)
    return agentInventory(session, spaceId, listed, data.grep)
  let options = data.options,
    table = data.table
  let selectionId: string | undefined
  if (options?.selection) {
    const matches = turn.selections?.filter(
      (r) =>
        r.path === data.path && (!options?.table || options.table === r.table)
    )
    if (!matches?.length || matches.length !== 1 || options.rowIds)
      throw new AgentInputError(
        "Choose one attached selection by path and table, without rowIds"
      )
    const ref = matches[0]
    table = ref.table
    selectionId = ref.tableId
    options = { ...options, rowIds: ref.rowIds, limit: options.limit ?? 100 }
  }
  return agentFiles(
    session,
    spaceId,
    data.query ?? "",
    data.path,
    data.inspectionOnly ? undefined : turn.reads,
    table,
    options,
    data.images === true,
    data.offset,
    listed,
    selectionId,
    turn.write === true &&
      !data.inspectionOnly &&
      !turn.dirty?.has(data.path ?? "")
  )
}

// Resolve each read against the Space's Explorer policy.
// A tool cannot supply absolute paths, follow ignored entries or access hidden files.
export async function visibleAgentFiles(session: SpaceSession) {
  await assertSpaceRootIdentity(session.canonical)
  const { entries } = await session.listExplorerFiles({
    directory: null,
    filter: [],
    sort: { by: "modified", direction: "descending" },
    sinceMs: 0,
    period: "recent",
    offset: 0,
    respectGitignore: true,
  })
  return entries.filter(
    (item) =>
      !item.ignored &&
      (item.kind === "file" || item.kind === "eidos") &&
      !item.relativePath.split("/").some((part) => part.startsWith("."))
  )
}
export async function agentFiles(
  session: SpaceSession,
  spaceId: string,
  query: string,
  path?: string,
  reads?: AgentReads,
  tableName?: string,
  options?: AgentQuery,
  images = false,
  offset = 0,
  listed?: Map<string, string>,
  selectionId?: string,
  canEdit = false
): Promise<PiFileResult> {
  if (path) reads?.delete(path)
  if (
    spaceId !== session.canonical.id ||
    typeof query !== "string" ||
    query.length > 512 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw Error("Invalid Space request")
  const visible = await visibleAgentFiles(session)
  if (path === undefined) {
    const needle = query
      .trim()
      .toLowerCase()
      .replace(/^\*(?=\.)/, "")
    const matches = visible.filter(({ relativePath, name }) =>
      needle.startsWith(".") && !needle.includes("/")
        ? name.toLowerCase().endsWith(needle)
        : relativePath.toLowerCase().includes(needle)
    )
    const page = matches.slice(offset, offset + 60)
    for (const entry of page)
      if (entry.kind === "file")
        listed?.set(entry.relativePath, fingerprint(entry))
    return {
      space: session.canonical.name,
      paths: page.map((entry) => entry.relativePath),
      metadata: page.map(({ size, modifiedAtMs }) => ({ size, modifiedAtMs })),
      total: matches.length,
      nextOffset:
        offset + page.length < matches.length ? offset + page.length : null,
    }
  }
  if (!visible.some((entry) => entry.relativePath === path))
    throw Error("File unavailable")
  if (
    !TEXT_EXTENSIONS.has(posix.extname(path).toLowerCase()) &&
    !/\.eidos$/i.test(path) &&
    !(images && isAgentImage(path))
  )
    throw new AgentInputError(
      "Metadata only. Search by filename without path to list this file."
    )
  if (options && !/\.eidos$/i.test(path))
    throw new AgentInputError("Choose an .eidos file")
  if (images && isAgentImage(path)) {
    const candidate = await resolveMediaFile(session.canonical.root, path)
    if (!candidate) throw Error("File unavailable")
    const file = await open(candidate, "r")
    try {
      const { size } = await file.stat()
      if (size > agentImageLimit)
        throw new AgentInputError("Image exceeds 5 MiB")
      const bytes = Buffer.alloc(size)
      const { bytesRead } = await file.read(bytes)
      const mimeType = detectRasterMediaType(bytes)
      if (
        bytesRead !== size ||
        !mimeType ||
        !/^image\/(png|jpeg|webp|gif)$/.test(mimeType)
      )
        throw new AgentInputError("Invalid or unsupported image")
      return {
        image: { type: "image", mimeType, data: bytes.toString("base64") },
      }
    } finally {
      await file.close()
    }
  }
  if (!path.toLowerCase().endsWith(".eidos")) {
    const file = await session.previewTextFile(path)
    if (file.type !== "text")
      throw new AgentInputError("UNSUPPORTED_FILE: Text preview unavailable.")
    reads?.set(path, { revision: file.revision, truncated: file.truncated })
    return {
      attachment: {
        kind: "text",
        name: path,
        content: file.content,
      },
    }
  }
  // Never close, change the active table of, or borrow an editor-owned session.
  const pool = new RuntimePool(session.canonical.root, undefined, 1, true)
  try {
    const file = await pool.open(path)
    const table = tableName
      ? file.snapshot.tables.find((t) => t.table.name === tableName)
      : file.snapshot.tables[0]
    if (options?.selection && (!selectionId || selectionId !== table?.table.id))
      throw new AgentInputError(
        "Selected table changed. Attach the records again."
      )
    if (!table)
      throw new AgentInputError(
        "Unknown table. Available tables: " +
          file.snapshot.tables.map((t) => t.table.name).join(", ")
      )
    const { query: rowQuery, fields } = planQuery(table, options ?? { path })
    const offset = options?.offset ?? 0
    const tableId = table.table.id
    const page = options?.rowIds
      ? await referencedPage(tableId, options, (id) =>
          pool.call(file.sessionId, "getRow", [tableId, id])
        )
      : await pool.call(file.sessionId, "getPage", [
          tableId,
          offset,
          options?.limit ?? 20,
          rowQuery,
        ])
    const attachment = tableAttachment(path, table, page, fields)
    const rows: string[] = JSON.parse(attachment.content).rowIds
    if (!rows.length && page.rows.length)
      throw new AgentInputError("Choose fewer columns")
    const draft = options?.previewFormula
    const preview = draft
      ? await pool
          .call(file.sessionId, "previewFormula", [
            table.table.id,
            {
              name: "Formula preview",
              columnName: "__agent_preview",
              formula: draft.formula,
              displayType: draft.displayType ?? "text",
              rowIds: rows.slice(0, 5),
            },
          ])
          .catch(() => {
            throw new AgentInputError(
              "Formula preview failed. Check exact double-quoted field names, single-quoted literals, functions and displayType."
            )
          })
      : undefined
    reads?.set(path, {
      revision: String(file.snapshot.metadata.revision),
      fileId: file.snapshot.metadata.fileId,
      tableId: table.table.id,
      ...(options?.selection
        ? { completeSelection: offset === 0 && rows.length === page.total }
        : {}),
      rows,
    })
    // The inspection pool is deliberately read-only. Do not open an editor
    // connection (which may optimize the file) to discover cell capabilities.
    const writable =
      canEdit &&
      !session.readOnly &&
      (await access(join(session.canonical.root, path), constants.W_OK).then(
        () => true,
        () => false
      ))
    return {
      attachment,
      tables: file.snapshot.tables.map((t) => t.table.name),
      schema: describeTable(
        table,
        new Set(
          writable
            ? await pool.call(file.sessionId, "editableFieldIds", [tableId])
            : []
        )
      ),
      preview: preview && {
        dependencies: preview.dependencies.map((d) => d.name),
        samples: preview.samples.map(({ rowId, value }) => ({
          rowId,
          value:
            typeof value === "bigint"
              ? String(value)
              : typeof value === "string" && value.length > 1000
                ? value.slice(0, 999) + "…"
                : value,
        })),
      },
      nextOffset:
        rows.length && offset + rows.length < page.total
          ? offset + rows.length
          : null,
    }
  } finally {
    await pool.destroy()
  }
}

function fingerprint(entry: SpaceTreeEntry) {
  return [entry.size, entry.modifiedAtMs, entry.createdAtMs].join(":")
}

async function agentEntries(session: SpaceSession) {
  const root = session.canonical.root
  const entries = new Map<string, SpaceTreeEntry>()
  const visit = (items: SpaceTreeEntry[]) => {
    for (const item of items) {
      if (item.ignored || item.name.startsWith(".")) continue
      entries.set(item.relativePath, item)
      if (item.children) visit(item.children)
    }
  }
  const ignored = explorerGitignoreFilter(root, null)
  visit(await listSpaceTree(root, { ignoredPaths: ignored }))

  return { entries, ignored }
}

export async function agentInventory(
  session: SpaceSession,
  spaceId: string,
  listed: Map<string, string>,
  grep?: SpaceGrep
) {
  if (session.canonical.id !== spaceId) throw Error("Space changed")
  await assertSpaceRootIdentity(session.canonical)
  const { entries } = await agentEntries(session)
  if (grep) {
    const scope = grep.path === "." ? "" : grep.path || ""
    if (scope && !entries.has(scope)) throw new AgentInputError("Unknown path")
    const result = await searchSpaceText(
      session.canonical.root,
      "agent",
      grep.pattern,
      AbortSignal.timeout(10000),
      () => {},
      undefined,
      { regex: !grep.literal, caseSensitive: !grep.ignoreCase },
      (p) =>
        entries.has(p) &&
        (!scope || p === scope || p.startsWith(scope + "/")) &&
        (!grep.glob ||
          matchesGlob(
            grep.glob.includes("/")
              ? posix.relative(scope, p)
              : posix.basename(p),
            grep.glob
          ))
    )
    const hits = result.hits
      .slice(0, Math.min(100, Math.max(1, grep.limit ?? 100)))
      .map(({ relativePath, line, snippet }) => ({
        relativePath,
        line,
        snippet: snippet.slice(0, 400),
      }))
    return { hits, stopped: result.stopped || hits.length < result.hits.length }
  }
  const inventory: SpaceInventory = {
    space: session.canonical.name,
    files: [],
    directories: [],
  }
  for (const [path, item] of entries) {
    if (item.kind === "directory") inventory.directories.push(path)
    else if (item.kind === "file" || item.kind === "eidos") {
      inventory.files.push(path)
      if (item.kind === "file") listed.set(path, fingerprint(item))
    }
  }
  return inventory
}

export async function organizeAgentFiles(
  session: SpaceSession,
  spaceId: string,
  request: PiOrganizeRequest,
  listed: Map<string, string>,
  allowed: () => boolean,
  trash?: (path: string) => Promise<void>
) {
  const { paths, folder, action = "move" } = request
  const check = () => {
    if (session.readOnly || session.canonical.id !== spaceId || !allowed())
      throw new AgentInputError(
        "PERMISSION_DENIED: Write unavailable in this turn. Do not retry."
      )
  }
  check()
  if (
    !Array.isArray(paths) ||
    !["move", "rename", "copy", "mkdir", "trash"].includes(action) ||
    (action === "mkdir" ? paths.length !== 0 : !paths.length) ||
    (action === "rename" &&
      (paths.length !== 1 ||
        folder.includes("/") ||
        /\.eidos$/i.test(folder))) ||
    paths.length > 60 ||
    new Set(paths).size !== paths.length ||
    [...(action === "trash" ? [] : [folder]), ...paths].some(
      (value) =>
        typeof value !== "string" ||
        !value ||
        value.length > 2048 ||
        value.includes("\\") ||
        value
          .split("/")
          .some(
            (part) =>
              !part ||
              part.startsWith(".") ||
              normalizeSpaceEntryName(part) !== part
          )
    )
  )
    throw new AgentInputError("Invalid paths or destination")
  await assertSpaceRootIdentity(session.canonical)
  const { entries, ignored } = await agentEntries(session)
  const parent = posix.dirname(folder)
  const existing = entries.get(folder)
  if (
    (action !== "rename" &&
      action !== "trash" &&
      existing &&
      existing.kind !== "directory") ||
    (parent !== "." && entries.get(parent)?.kind !== "directory")
  )
    throw new AgentInputError(
      "Destination must be a folder with an existing parent"
    )
  const targets = paths.map((source) => folder + "/" + posix.basename(source))
  for (const source of paths) {
    const entry = entries.get(source)
    if (entry?.kind !== "file" || listed.get(source) !== fingerprint(entry))
      throw new AgentInputError("List the current files with ls or find first")
  }
  if (action === "trash") {
    if (!trash) throw Error("Trash unavailable")
    const trashed: string[] = []
    for (const source of paths) {
      check()
      try {
        await session.deletePath(source, trash)
      } catch {
        // The OS may have moved the item before the Space refresh failed.
        // Keep confirmed results separate from the item that needs checking.
        return {
          moves: [],
          trashed,
          failedAt: source,
          remaining: paths.slice(trashed.length),
        }
      }
      trashed.push(source)
      listed.delete(source)
    }
    return { moves: [], remaining: [], trashed }
  }
  if (action === "rename") {
    const source = paths[0]
    const target = posix.join(posix.dirname(source), folder)
    if (entries.has(target) || (await ignored([target], new Set())).size)
      throw new AgentInputError("Invalid destination")
    check()
    const result = await session.renamePath(source, folder)
    listed.delete(source)
    return {
      moves: [{ source, relativePath: result.relativePath ?? target }],
      remaining: [],
    }
  }
  if (
    new Set(targets).size !== targets.length ||
    targets.some((target) => entries.has(target))
  )
    throw new AgentInputError("Destination conflict. No files moved.")
  if ((await ignored([folder], new Set([folder]))).size)
    throw new AgentInputError("Ignored destination")
  check()
  if (!existing)
    await session.createFolder(
      parent === "." ? null : parent,
      posix.basename(folder)
    )
  if ((await ignored(targets, new Set())).size)
    throw new AgentInputError("Ignored destination files")
  check()
  if (action === "mkdir") return { moves: [], remaining: [], folder }
  if (action === "copy") {
    const copied: string[] = []
    for (const source of paths) {
      check()
      copied.push(
        (await session.copyPath(source, folder)).relativePath ??
          posix.join(folder, posix.basename(source))
      )
    }
    return { moves: [], remaining: [], copied }
  }
  const result = await session.movePaths(paths, folder)
  for (const move of result.moves) listed.delete(move.source)
  return {
    moves: result.moves,
    failedAt: result.failure?.relativePath,
    remaining: paths.slice(result.moves.length),
  }
}

export async function writeAgentFile(
  session: SpaceSession,
  spaceId: string,
  request: PiWriteRequest | EidosChangeRequest,
  reads: AgentReads,
  allowed: () => boolean,
  dirty: () => boolean = () => false,
  confirm?: ConfirmConversion
) {
  const { path } = request
  const check = () => {
    if (dirty())
      throw new AgentInputError(
        "UNSAVED_DRAFT: Let the user save or discard their edits first. Do not retry."
      )
    if (session.readOnly || session.canonical.id !== spaceId || !allowed())
      throw new AgentInputError(
        "PERMISSION_DENIED: Write unavailable in this turn. Do not retry."
      )
  }
  check()
  if (
    typeof path !== "string" ||
    !path ||
    path.length > 2048 ||
    path.includes("\\") ||
    path
      .split("/")
      .some(
        (part) => part.startsWith(".") || normalizeSpaceEntryName(part) !== part
      ) ||
    (request.type === "space-write" && typeof request.content !== "string")
  )
    throw new AgentInputError(
      "INVALID_REQUEST: Use a visible Space-relative path and text content."
    )
  if (
    request.type === "space-write" &&
    request.content.length >
      (request.operation === "save"
        ? EIDOS_LITE_TEXT_PREVIEW_BYTES_MAX
        : 128000)
  )
    throw new AgentInputError(
      "FILE_TOO_LARGE: Content exceeds the write limit. Do not retry unchanged."
    )
  await assertSpaceRootIdentity(session.canonical)
  const ignored = explorerGitignoreFilter(session.canonical.root, null)
  if ((await ignored([path], new Set())).size)
    throw new AgentInputError("PERMISSION_DENIED: Ignored path. Do not retry.")
  if (request.type === "eidos-write")
    return commitAgentMutation(session, request, reads, check, confirm)
  const { operation, content, before } = request
  if (!TEXT_EXTENSIONS.has(posix.extname(path).toLowerCase()))
    throw new AgentInputError(
      path.toLowerCase().endsWith(".eidos")
        ? "UNSUPPORTED_FILE: Use eidos_query and eidos_mutate for .eidos files."
        : "UNSUPPORTED_FILE: This file type cannot be written with text tools."
    )
  if (operation === "create") {
    const parts = path.split("/")
    const name = parts.pop()!
    check()
    try {
      await session.createTextFile(parts.join("/") || null, name, content)
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.startsWith("A file or folder already exists at ") ||
          ("code" in error && error.code === "EEXIST"))
      )
        throw new AgentInputError(
          "ALREADY_EXISTS: Use edit for existing documents. Do not create a copy."
        )
      throw error
    }
    return JSON.stringify({
      saved: true,
      changeId: recordChange(session, {
        path,
        diff: { kind: "text", before: "", after: content },
      }),
    })
  }
  const read = reads.get(path)
  if (read?.truncated)
    throw new AgentInputError(
      "FILE_TOO_LARGE: Files larger than 2 MB are read-only."
    )
  if (!read) throw new AgentInputError("READ_REQUIRED: Read this file first.")
  if (operation === "replace" || operation === "save") {
    const file = await session.previewTextFile(path)
    if (file.type !== "text")
      throw new AgentInputError("UNSUPPORTED_FILE: No editable text available.")
    if (file.truncated)
      throw new AgentInputError(
        "FILE_TOO_LARGE: Files larger than 2 MB are read-only."
      )
    if (file.revision !== read.revision)
      throw new AgentInputError(
        "REVISION_CONFLICT: File changed. Read the current version and preserve newer edits."
      )
    if (
      typeof before !== "string" ||
      (operation === "save"
        ? file.content !== before
        : !before ||
          !file.content.includes(before) ||
          file.content.indexOf(before) !== file.content.lastIndexOf(before))
    )
      throw new AgentInputError(
        "MATCH_FAILED: Use unique exact text from the current file."
      )
    check()
    const result = await session.saveTextFile(
      {
        relativePath: path,
        expectedRevision: read.revision,
        content:
          operation === "save"
            ? content
            : file.content.replace(before, () => content),
      },
      "plugin",
      check
    )
    if (result.status !== "saved")
      throw new AgentInputError(
        "REVISION_CONFLICT: File changed. Read the current version and preserve newer edits."
      )
    reads.delete(path)
    return JSON.stringify({
      saved: true,
      changeId: recordChange(
        session,
        {
          path,
          diff: {
            kind: "text",
            before: file.content,
            after: result.file.content,
          },
        },
        {
          kind: "text",
          baseRevision: file.revision,
          revision: result.file.revision,
          content: file.content,
        }
      ),
    })
  } else throw new AgentInputError("INVALID_REQUEST: Unsupported operation")
}
