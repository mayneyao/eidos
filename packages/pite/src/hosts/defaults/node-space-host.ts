import { createHash, randomUUID } from "node:crypto"
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises"
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  matchesGlob,
  posix,
  relative,
  resolve,
  sep,
} from "node:path"
import {
  createEidosFile,
  openEidosFile,
} from "@eidos.space/eidos-file/node-sqlite"
import {
  eidosFileConversionTargetNullable,
  EidosFileRuntimeDataSource,
  planCanonicalFieldConversion,
  recommendedEidosFileConversionPolicies,
  type EidosFileFieldType,
  type EidosFileLogicalValue,
  type EidosFileRuntime,
  type EidosFileSqlPrimitive,
  type StoredFieldType,
} from "@eidos.space/eidos-file"
import ignore, { type Ignore } from "ignore"
import type { EidosSchemaImpact } from "../../protocol/approvals"
import {
  isRowChange,
  type AgentChange,
  type AgentQuery,
  type ChangeSet,
  type MediaRef,
  type PiFieldDiff,
  type SkillInfo,
  type SpaceGrep,
  type SpaceGrepHit,
  type SpaceInventory,
  type SpaceOrganizeInput,
  type SpaceOrganizeResult,
} from "../../protocol/schema"
import type { BlobStore } from "../../storage/blob-store"
import { detectRasterMimeType } from "../../storage/image-dimensions"
import {
  AgentInputError,
  applyAgentChange,
  describeTable,
  editableField,
  formatTableSample,
  planAgentRows,
  planQuery,
  referencedPage,
} from "../../tools/eidos-planner"
import type {
  EidosMutateReceipt,
  EidosQueryResult,
  EidosReadPrecondition,
  LossyConversionDetails,
  SelectedRecordRef,
  SpaceHost,
  SpaceInfo,
} from "../space-host"

const MAX_TEXT_BYTES = 2 * 1024 * 1024
const TEXT_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".text",
  ".csv",
  ".tsv",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".log",
  ".css",
  ".js",
  ".ts",
  ".jsx",
  ".tsx",
  ".py",
  ".rs",
  ".sql",
  ".sh",
  ".html",
  ".xml",
])

export interface LocalSpaceConfig {
  spaceId: string
  rootPath: string
  name?: string
  readOnly?: boolean
  hasLocalHistory?: boolean
}

type UndoEntry = {
  spaceId: string
  summary: ChangeSet
  inverse?:
    | { kind: "text"; baseRevision: string; revision: string; content: string }
    | {
        kind: "eidos-insert"
        fileId: string
        tableId: string
        revision: string
        ids: string[]
      }
    | {
        kind: "eidos-update"
        fileId: string
        tableId: string
        revision: string
        updates: { rowId: string; fields: Record<string, unknown> }[]
      }
    | {
        kind: "eidos-rename-table"
        fileId: string
        tableId: string
        revision: string
        name: string
      }
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex")
}

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)
}

function assertVisibleSpaceRelPath(relPath: string): string {
  const normalized = relPath.replace(/^\.\//, "")
  if (
    !normalized ||
    normalized.length > 2048 ||
    normalized.includes("\\") ||
    normalized.includes("\0") ||
    normalized.startsWith("/") ||
    normalized
      .split("/")
      .some(
        (part) => !part || part === "." || part === ".." || part.startsWith(".")
      )
  ) {
    throw new AgentInputError(
      "INVALID_REQUEST: Use a visible Space-relative path."
    )
  }
  return normalized
}

async function loadSpaceGitignore(root: string): Promise<Ignore> {
  const ig = ignore()
  ig.add([".git", ".graft", ".eidos", ".DS_Store"])
  try {
    ig.add(await readFile(join(root, ".gitignore"), "utf8"))
  } catch {
    // optional
  }
  return ig
}

/**
 * Pure Node.js SpaceHost backed by `@eidos.space/eidos-file/node-sqlite`.
 * Zero Electron dependencies — suitable for CLI, agent-bench, and headless servers.
 */
export class NodeSpaceHost implements SpaceHost {
  private spaces = new Map<string, LocalSpaceConfig>()
  private undoJournal = new Map<string, UndoEntry>()
  private idempotencyLedger = new Map<
    string,
    { digest: string; promise: Promise<EidosMutateReceipt> }
  >()

  constructor(
    private readonly blobStore: BlobStore,
    initialSpaces: readonly LocalSpaceConfig[] = []
  ) {
    for (const space of initialSpaces) {
      this.registerSpace(space)
    }
  }

  registerSpace(config: LocalSpaceConfig): void {
    this.spaces.set(config.spaceId, {
      ...config,
      rootPath: resolve(config.rootPath),
      name: config.name ?? basename(resolve(config.rootPath)),
    })
  }

  private getSpace(spaceId: string): LocalSpaceConfig {
    const cfg = this.spaces.get(spaceId)
    if (!cfg) throw new Error(`Space not registered: ${spaceId}`)
    return cfg
  }

  private async resolveSpaceFile(
    spaceId: string,
    relPath: string,
    allowMissing = false
  ): Promise<{
    space: LocalSpaceConfig
    root: string
    fullPath: string
    relPath: string
  }> {
    const space = this.getSpace(spaceId)
    const root = await realpath(space.rootPath)
    const normalized = assertVisibleSpaceRelPath(relPath)
    const fullPath = resolve(root, normalized)
    if (!isInsideRoot(root, fullPath)) {
      throw new AgentInputError("Path escapes Space root")
    }
    try {
      const real = await realpath(fullPath)
      if (!isInsideRoot(root, real)) {
        throw new AgentInputError("Symlink escapes Space root")
      }
      return { space, root, fullPath: real, relPath: normalized }
    } catch (error) {
      if (allowMissing && (error as NodeJS.ErrnoException).code === "ENOENT") {
        return { space, root, fullPath, relPath: normalized }
      }
      throw error
    }
  }

  async getInfo(spaceId: string): Promise<SpaceInfo> {
    const cfg = this.getSpace(spaceId)
    return {
      spaceId: cfg.spaceId,
      name: cfg.name ?? basename(cfg.rootPath),
      readOnly: cfg.readOnly === true,
      hasLocalHistory: cfg.hasLocalHistory === true,
    }
  }

  async listInventory(spaceId: string): Promise<SpaceInventory> {
    const cfg = this.getSpace(spaceId)
    const root = await realpath(cfg.rootPath)
    const ig = await loadSpaceGitignore(root)
    const files: string[] = []
    const directories: string[] = []

    const walk = async (absDir: string, relDir: string) => {
      const entries = await readdir(absDir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue
        const rel = relDir ? `${relDir}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (ig.ignores(rel + "/")) continue
          directories.push(rel)
          await walk(join(absDir, entry.name), rel)
        } else if (entry.isFile()) {
          if (ig.ignores(rel)) continue
          files.push(rel)
        }
      }
    }

    await walk(root, "")
    return {
      space: cfg.name ?? basename(root),
      files: files.sort(),
      directories: directories.sort(),
    }
  }

  async grepText(
    spaceId: string,
    query: SpaceGrep
  ): Promise<{ hits: SpaceGrepHit[]; stopped: boolean }> {
    const cfg = this.getSpace(spaceId)
    const root = await realpath(cfg.rootPath)
    const inventory = await this.listInventory(spaceId)
    const scope =
      query.path && query.path !== "."
        ? assertVisibleSpaceRelPath(query.path)
        : ""
    const limit = Math.max(1, Math.min(100, query.limit ?? 100))
    const flags = query.ignoreCase ? "i" : ""
    const regex = query.literal
      ? new RegExp(query.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags)
      : new RegExp(query.pattern, flags)

    const hits: SpaceGrepHit[] = []
    for (const file of inventory.files) {
      if (scope && file !== scope && !file.startsWith(scope + "/")) continue
      if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase())) continue
      if (
        query.glob &&
        !matchesGlob(
          query.glob.includes("/")
            ? posix.relative(scope, file)
            : posix.basename(file),
          query.glob
        )
      ) {
        continue
      }
      const abs = join(root, file)
      const info = await stat(abs).catch(() => null)
      if (!info || info.size > MAX_TEXT_BYTES) continue
      const content = await readFile(abs, "utf8").catch(() => null)
      if (content === null) continue
      const lines = content.split("\n")
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i]!)) {
          hits.push({
            relativePath: file,
            line: i + 1,
            snippet: lines[i]!.slice(0, 400),
          })
          if (hits.length >= limit) {
            return { hits, stopped: true }
          }
        }
      }
    }
    return { hits, stopped: false }
  }

  async readText(
    spaceId: string,
    path: string
  ): Promise<{ content: string; revision: string; truncated: boolean }> {
    const { fullPath, relPath } = await this.resolveSpaceFile(spaceId, path)
    if (!TEXT_EXTENSIONS.has(extname(relPath).toLowerCase())) {
      throw new AgentInputError("UNSUPPORTED_FILE: Text preview unavailable.")
    }
    const info = await stat(fullPath)
    if (!info.isFile()) throw new AgentInputError("File unavailable")
    if (info.size > MAX_TEXT_BYTES) {
      const buf = await readFile(fullPath)
      const slice = buf.subarray(0, MAX_TEXT_BYTES).toString("utf8")
      return { content: slice, revision: sha256(slice), truncated: true }
    }
    const content = await readFile(fullPath, "utf8")
    return { content, revision: sha256(content), truncated: false }
  }

  async readMedia(spaceId: string, path: string): Promise<MediaRef> {
    const { fullPath } = await this.resolveSpaceFile(spaceId, path)
    return this.blobStore.registerPath(fullPath)
  }

  async createText(
    spaceId: string,
    path: string,
    content: string
  ): Promise<{ saved: true; changeId?: string; revision?: string }> {
    const { space, fullPath, relPath } = await this.resolveSpaceFile(
      spaceId,
      path,
      true
    )
    if (space.readOnly) {
      throw new AgentInputError("PERMISSION_DENIED: Space is read-only.")
    }
    if (!TEXT_EXTENSIONS.has(extname(relPath).toLowerCase())) {
      throw new AgentInputError(
        relPath.toLowerCase().endsWith(".eidos")
          ? "UNSUPPORTED_FILE: Use eidos_query and eidos_mutate for .eidos files."
          : "UNSUPPORTED_FILE: This file type cannot be written with text tools."
      )
    }
    const exists = await lstat(fullPath).then(
      () => true,
      () => false
    )
    if (exists) {
      throw new AgentInputError(
        "ALREADY_EXISTS: Use edit for existing documents."
      )
    }
    await mkdir(dirname(fullPath), { recursive: true })
    await writeFile(fullPath, content, { encoding: "utf8", flag: "wx" })
    const revision = sha256(content)
    const changeId = randomUUID()
    this.undoJournal.set(changeId, {
      spaceId,
      summary: {
        id: changeId,
        path: relPath,
        status: "recorded",
        diff: { kind: "text", before: "", after: content },
      },
    })
    return { saved: true, changeId, revision }
  }

  async saveText(
    spaceId: string,
    path: string,
    content: string,
    expectedRevision: string,
    dirtyPaths?: readonly string[]
  ): Promise<{ saved: true; revision: string; changeId?: string }> {
    const { space, fullPath, relPath } = await this.resolveSpaceFile(
      spaceId,
      path
    )
    if (dirtyPaths?.includes(relPath)) {
      throw new AgentInputError(
        "UNSAVED_DRAFT: Let the user save or discard their edits first."
      )
    }
    if (space.readOnly) {
      throw new AgentInputError("PERMISSION_DENIED: Space is read-only.")
    }
    const before = await readFile(fullPath, "utf8")
    const currentRevision = sha256(before)
    if (currentRevision !== expectedRevision) {
      throw new AgentInputError(
        "REVISION_CONFLICT: File changed. Read the current version and preserve newer edits."
      )
    }
    await writeFile(fullPath, content, "utf8")
    const nextRevision = sha256(content)
    const changeId = randomUUID()
    this.undoJournal.set(changeId, {
      spaceId,
      summary: {
        id: changeId,
        path: relPath,
        status: "available",
        diff: { kind: "text", before, after: content },
      },
      inverse: {
        kind: "text",
        baseRevision: currentRevision,
        revision: nextRevision,
        content: before,
      },
    })
    return { saved: true, revision: nextRevision, changeId }
  }

  async organize(
    spaceId: string,
    req: SpaceOrganizeInput
  ): Promise<SpaceOrganizeResult> {
    const space = this.getSpace(spaceId)
    if (space.readOnly) {
      throw new AgentInputError("PERMISSION_DENIED: Space is read-only.")
    }
    const root = await realpath(space.rootPath)
    if (req.action === "mkdir") {
      const folder = assertVisibleSpaceRelPath(req.folder)
      await mkdir(join(root, folder), { recursive: true })
      return { moves: [], remaining: [], folder }
    }
    if (req.action === "trash") {
      const trashed: string[] = []
      for (const p of req.paths) {
        const rel = assertVisibleSpaceRelPath(p)
        await rm(join(root, rel), { force: false })
        trashed.push(rel)
      }
      return { moves: [], remaining: [], trashed }
    }
    if (req.action === "rename") {
      if (req.paths.length !== 1 || req.folder.includes("/")) {
        throw new AgentInputError(
          "Rename expects one source and a new basename"
        )
      }
      const source = assertVisibleSpaceRelPath(req.paths[0]!)
      const dir = posix.dirname(source)
      const target = dir === "." ? req.folder : `${dir}/${req.folder}`
      assertVisibleSpaceRelPath(target)
      await rename(join(root, source), join(root, target))
      return { moves: [{ source, relativePath: target }], remaining: [] }
    }
    const folder = assertVisibleSpaceRelPath(req.folder)
    await mkdir(join(root, folder), { recursive: true })
    if (req.action === "copy") {
      const copied: string[] = []
      for (const p of req.paths) {
        const source = assertVisibleSpaceRelPath(p)
        const target = `${folder}/${posix.basename(source)}`
        await copyFile(join(root, source), join(root, target))
        copied.push(target)
      }
      return { moves: [], remaining: [], copied }
    }
    const moves: { source: string; relativePath: string }[] = []
    for (const p of req.paths) {
      const source = assertVisibleSpaceRelPath(p)
      const target = `${folder}/${posix.basename(source)}`
      await rename(join(root, source), join(root, target))
      moves.push({ source, relativePath: target })
    }
    return { moves, remaining: [] }
  }

  async queryEidos(
    spaceId: string,
    query: AgentQuery,
    options?: {
      selectionRefs?: SelectedRecordRef[]
      canEdit?: boolean
    }
  ): Promise<EidosQueryResult> {
    const { space, fullPath, relPath } = await this.resolveSpaceFile(
      spaceId,
      query.path
    )
    if (!relPath.toLowerCase().endsWith(".eidos")) {
      throw new AgentInputError("Choose an .eidos file")
    }
    let effectiveQuery = query
    let selectionTableId: string | undefined
    if (query.selection) {
      const matches = (options?.selectionRefs ?? []).filter(
        (r) => r.path === relPath && (!query.table || query.table === r.table)
      )
      if (matches.length !== 1 || query.rowIds) {
        throw new AgentInputError(
          "Choose one attached selection by path and table, without rowIds"
        )
      }
      selectionTableId = matches[0]!.tableId
      effectiveQuery = {
        ...query,
        table: matches[0]!.table,
        rowIds: matches[0]!.rowIds,
        limit: query.limit ?? 100,
      }
    }

    const runtime: EidosFileRuntime = openEidosFile(fullPath, {
      readonly: true,
    })
    const ds = new EidosFileRuntimeDataSource(runtime, relPath)
    try {
      const snapshot = await ds.getSnapshot()
      const table = effectiveQuery.table
        ? snapshot.tables.find((t) => t.table.name === effectiveQuery.table)
        : snapshot.tables[0]
      if (
        effectiveQuery.selection &&
        (!selectionTableId || selectionTableId !== table?.table.id)
      ) {
        throw new AgentInputError("Selected table changed.")
      }
      if (!table) {
        throw new AgentInputError(
          "Unknown table. Available tables: " +
            snapshot.tables.map((t) => t.table.name).join(", ")
        )
      }
      const { fields, query: rowQuery } = planQuery(table, effectiveQuery)
      const offset = effectiveQuery.offset ?? 0
      const tableId = table.table.id
      const page = effectiveQuery.rowIds
        ? await referencedPage(tableId, effectiveQuery, (id) =>
            ds.getRow(tableId, id)
          )
        : await ds.getPage(
            tableId,
            offset,
            effectiveQuery.limit ?? 20,
            rowQuery
          )

      const sample = formatTableSample(table, page, fields)
      if (!sample.rowIds.length && page.rows.length) {
        throw new AgentInputError("Choose fewer columns")
      }
      const draftFormula = effectiveQuery.previewFormula
      const preview = draftFormula
        ? runtime.previewFormula(tableId, {
            name: "Formula preview",
            columnName: "__agent_preview",
            formula: draftFormula.formula,
            displayType: draftFormula.displayType ?? "text",
            rowIds: sample.rowIds.slice(0, 5),
          })
        : undefined
      const editableIds =
        options?.canEdit && !space.readOnly
          ? new Set(
              table.fields
                .filter((f) => !f.systemRole && f.writable !== false)
                .map((f) => f.id)
            )
          : new Set<string>()
      const readPrecondition: EidosReadPrecondition = {
        path: relPath,
        fileId: snapshot.metadata.fileId,
        tableId,
        revision: String(snapshot.metadata.revision),
        rows: sample.rowIds,
        ...(effectiveQuery.selection
          ? {
              completeSelection:
                offset === 0 && sample.rowIds.length === page.total,
            }
          : {}),
      }
      return {
        table: table.table.name,
        tables: snapshot.tables.map((t) => t.table.name),
        schema: describeTable(table, editableIds),
        total: sample.total,
        columns: sample.columns,
        rows: sample.rows.map((values, i) => ({
          rowId: sample.rowIds[i]!,
          values,
        })),
        ...(preview
          ? {
              preview: {
                dependencies: preview.dependencies.map((d) => d.name),
                samples: preview.samples.map(({ rowId, value }) => ({
                  rowId,
                  value: typeof value === "bigint" ? String(value) : value,
                })),
              },
            }
          : {}),
        nextOffset:
          sample.rowIds.length && offset + sample.rowIds.length < page.total
            ? offset + sample.rowIds.length
            : null,
        readPrecondition,
      }
    } finally {
      runtime.close()
    }
  }

  async mutateEidos(
    spaceId: string,
    change: AgentChange,
    precondition: EidosReadPrecondition | null,
    options?: {
      idempotencyKey?: string
      onLossyConfirm?: (details: LossyConversionDetails) => Promise<boolean>
    }
  ): Promise<EidosMutateReceipt> {
    if (options?.idempotencyKey) {
      const key = `${spaceId}:${options.idempotencyKey}`
      const digest = createHash("sha256")
        .update(JSON.stringify(change))
        .digest("hex")
      const prior = this.idempotencyLedger.get(key)
      if (prior) {
        if (prior.digest !== digest) {
          throw new AgentInputError("Tool call ID reused with different input")
        }
        return prior.promise
      }
      const promise = this.executeEidosMutation(
        spaceId,
        change,
        precondition,
        options.onLossyConfirm
      )
      this.idempotencyLedger.set(key, { digest, promise })
      try {
        return await promise
      } catch (error) {
        this.idempotencyLedger.delete(key)
        throw error
      }
    }
    return this.executeEidosMutation(
      spaceId,
      change,
      precondition,
      options?.onLossyConfirm
    )
  }

  private async executeEidosMutation(
    spaceId: string,
    change: AgentChange,
    precondition: EidosReadPrecondition | null,
    onLossyConfirm?: (details: LossyConversionDetails) => Promise<boolean>
  ): Promise<EidosMutateReceipt> {
    const space = this.getSpace(spaceId)
    if (space.readOnly) {
      throw new AgentInputError("PERMISSION_DENIED: Space is read-only.")
    }
    const relPath = assertVisibleSpaceRelPath(change.path)
    if (!relPath.toLowerCase().endsWith(".eidos")) {
      throw new AgentInputError("Provide a relative .eidos path")
    }
    if (change.action === "create_file") {
      const { fullPath } = await this.resolveSpaceFile(spaceId, relPath, true)
      await mkdir(dirname(fullPath), { recursive: true })
      const runtime = createEidosFile(fullPath, {
        defaultTable: {
          name: "Table 1",
          fields: [{ name: "Name", type: "text" }],
        },
      })
      const ds = new EidosFileRuntimeDataSource(runtime, relPath)
      try {
        const snap = await ds.getSnapshot()
        return {
          saved: true,
          path: relPath,
          action: "create_file",
          revision: String(snap.metadata.revision),
          tables: snap.tables.map((t) => t.table.name),
        }
      } finally {
        runtime.close()
      }
    }

    if (!precondition?.tableId || precondition.path !== relPath) {
      throw new AgentInputError("Use eidos_query on the target table first")
    }
    const { fullPath } = await this.resolveSpaceFile(spaceId, relPath)
    const runtime = openEidosFile(fullPath, { readonly: false })
    const ds = new EidosFileRuntimeDataSource(runtime, relPath)
    try {
      const initialSnap = await ds.getSnapshot()
      const table = initialSnap.tables.find(
        (t) => t.table.id === precondition.tableId
      )
      if (
        !table ||
        initialSnap.metadata.fileId !== precondition.fileId ||
        String(initialSnap.metadata.revision) !== precondition.revision ||
        (change.table && table.table.name !== change.table)
      ) {
        throw new AgentInputError(
          "REVISION_CONFLICT: Table or revision changed. Run eidos_query again."
        )
      }

      if (isRowChange(change)) {
        const rows = planAgentRows(
          table,
          change.selection ? { ...change, rowIds: precondition.rows } : change,
          precondition.rows
        )
        const tableId = table.table.id
        const rowIds = rows.flatMap((r) => (r.rowId ? [r.rowId] : []))
        if (change.preview) {
          return {
            saved: false,
            preview: true,
            path: relPath,
            action: change.action,
            table: table.table.name,
            tableId,
            total: rows.length,
          }
        }
        if (!rowIds.length) {
          const ids: string[] = []
          for (const row of rows) {
            const inserted = await ds.insertRow(tableId, row.fields)
            ids.push(String(inserted.row._id))
          }
          const revision = String(runtime.info().revision)
          const changeId = randomUUID()
          this.undoJournal.set(changeId, {
            spaceId,
            summary: {
              id: changeId,
              path: relPath,
              table: table.table.name,
              tableId,
              rowIds: ids,
              status: "available",
            },
            inverse: {
              kind: "eidos-insert",
              fileId: precondition.fileId,
              tableId,
              revision,
              ids,
            },
          })
          return {
            saved: true,
            path: relPath,
            action: change.action,
            table: table.table.name,
            tableId,
            revision,
            inserted: rows.length,
            changeId,
          }
        }
        const result = await ds.updateRows(
          tableId,
          rows.map(({ rowId, fields }) => ({ rowId: rowId!, fields }))
        )
        const revision = String(result.revision)
        const undoUpdates = rows.map(({ rowId, fields }, index) => {
          const beforeRow = result.before[index]
          const prevFields: Record<string, EidosFileLogicalValue> = {}
          for (const key of Object.keys(fields)) {
            prevFields[key] = (beforeRow?.[key] ??
              null) as EidosFileLogicalValue
          }
          return { rowId: rowId!, fields: prevFields }
        })
        const changeId = randomUUID()
        this.undoJournal.set(changeId, {
          spaceId,
          summary: {
            id: changeId,
            path: relPath,
            table: table.table.name,
            tableId,
            rowIds,
            status: "available",
          },
          inverse: {
            kind: "eidos-update",
            fileId: precondition.fileId,
            tableId,
            revision,
            updates: undoUpdates,
          },
        })
        return {
          saved: true,
          path: relPath,
          action: change.action,
          table: table.table.name,
          tableId,
          revision,
          updated: rows.length,
          changeId,
        }
      }

      let nextSnap
      if (change.action === "convert_field") {
        const field = editableField(table, change)
        const targetType = change.targetType
        if (!targetType || targetType === field.type || change.options) {
          throw new AgentInputError("Supply a different targetType.")
        }
        const fromType = field.type as StoredFieldType
        const toType = targetType as StoredFieldType
        const toNullable = eidosFileConversionTargetNullable(
          fromType,
          toType,
          field.nullable !== false
        )
        const policies = recommendedEidosFileConversionPolicies(
          fromType,
          toType
        )
        const page = await ds.getPage(table.table.id, 0, 10000, {})
        const plan = planCanonicalFieldConversion({
          from: fromType,
          to: toType,
          toNullable,
          policies,
          rows: page.rows.map((r) => ({
            id: String(r._id),
            value: (r[field.tableColumnName] ?? null) as EidosFileSqlPrimitive,
          })),
        })
        const impact: EidosSchemaImpact = {
          classification: plan.classification,
          affectedRows: Number(plan.affectedRows ?? 0),
          valueChanges: (plan.valueChanges ?? []).map((v) => ({
            code: v.code,
            rows: Number(v.rows ?? 0),
          })),
          warnings: plan.error ? [{ code: "error", message: plan.error }] : [],
        }
        const details: LossyConversionDetails = {
          path: relPath,
          table: table.table.name,
          field: field.name,
          from: field.type,
          to: targetType,
          impact,
        }
        if (change.preview || impact.classification === "forbidden") {
          return {
            saved: false,
            preview: true,
            path: relPath,
            action: change.action,
            table: table.table.name,
            tableId: table.table.id,
            details: details as unknown as Record<string, unknown>,
          }
        }
        const confirmLossy = impact.classification === "explicit-lossy"
        if (confirmLossy && !(await onLossyConfirm?.(details))) {
          throw new AgentInputError(
            "Lossy conversion not approved. Stop and do not retry."
          )
        }
        runtime.convertStoredField(
          field.id,
          targetType as EidosFileFieldType,
          toNullable,
          plan.rows
        )
        nextSnap = await ds.getSnapshot()
      } else {
        nextSnap = await applyAgentChange(ds, table, change)
      }

      const updatedTable =
        change.action === "create_table"
          ? nextSnap.tables.find(
              (t) =>
                !initialSnap.tables.some((prev) => prev.table.id === t.table.id)
            )
          : nextSnap.tables.find((t) => t.table.id === precondition.tableId)
      let fieldDiff: PiFieldDiff | undefined
      if (
        updatedTable &&
        (change.action === "convert_field" ||
          change.action === "set_option_colors")
      ) {
        const fid = editableField(table, change).id
        const before = describeTable(table).fields.find((f) => f.id === fid)
        const after = describeTable(updatedTable).fields.find(
          (f) => f.id === fid
        )
        if (before && after) {
          fieldDiff = {
            kind: "field",
            id: fid,
            name: after.name,
            before: { type: before.type, options: before.options ?? [] },
            after: { type: after.type, options: after.options ?? [] },
            baseRevision: precondition.revision,
            revision: String(nextSnap.metadata.revision),
          }
        }
      }
      const changeId = randomUUID()
      this.undoJournal.set(changeId, {
        spaceId,
        summary: {
          id: changeId,
          path: relPath,
          table: updatedTable?.table.name,
          tableId: updatedTable?.table.id,
          ...(fieldDiff ? { diff: fieldDiff, fields: [fieldDiff.name] } : {}),
          status: change.action === "rename_table" ? "available" : "recorded",
        },
        ...(change.action === "rename_table"
          ? {
              inverse: {
                kind: "eidos-rename-table" as const,
                fileId: precondition.fileId,
                tableId: table.table.id,
                revision: String(nextSnap.metadata.revision),
                name: table.table.name,
              },
            }
          : {}),
      })
      return {
        saved: true,
        path: relPath,
        action: change.action,
        table: updatedTable?.table.name,
        tableId: updatedTable?.table.id,
        revision: String(nextSnap.metadata.revision),
        tables: nextSnap.tables.map((t) => t.table.name),
        views: updatedTable?.views.map((v) => v.name),
        fields: updatedTable?.fields.map((f) => f.name),
        fieldDiff,
        changeId,
      }
    } finally {
      runtime.close()
    }
  }

  async saveGeneratedImage(
    spaceId: string,
    media: MediaRef
  ): Promise<{ path: string }> {
    const space = this.getSpace(spaceId)
    if (space.readOnly) {
      throw new AgentInputError("PERMISSION_DENIED: Space is read-only.")
    }
    let sourcePath: string
    if (media.kind === "blob") {
      const record = await this.blobStore.resolve(media.blobId)
      if (!record) throw new Error(`Unknown blob: ${media.blobId}`)
      sourcePath = record.path
    } else {
      sourcePath = resolve(media.path)
    }
    const bytes = await readFile(sourcePath)
    const mime = detectRasterMimeType(bytes)
    if (!mime) throw new Error("Invalid raster image")
    const ext = mime === "image/jpeg" ? "jpg" : mime.slice(6)
    const relPath = `assets/generated-${randomUUID()}.${ext}`
    const { fullPath } = await this.resolveSpaceFile(spaceId, relPath, true)
    await mkdir(dirname(fullPath), { recursive: true })
    await writeFile(fullPath, bytes)
    return { path: relPath }
  }

  async getChangeSet(
    spaceId: string,
    changeId: string
  ): Promise<ChangeSet | null> {
    const entry = this.undoJournal.get(changeId)
    return entry && entry.spaceId === spaceId ? entry.summary : null
  }

  async undoChangeSet(
    spaceId: string,
    changeId: string
  ): Promise<ChangeSet | null> {
    const entry = this.undoJournal.get(changeId)
    if (!entry || entry.spaceId !== spaceId) return null
    if (!entry.inverse || entry.summary.status !== "available") {
      return entry.summary
    }
    const inv = entry.inverse
    if (inv.kind === "text") {
      const { fullPath } = await this.resolveSpaceFile(
        spaceId,
        entry.summary.path
      )
      const current = await readFile(fullPath, "utf8")
      if (sha256(current) !== inv.revision) {
        throw new AgentInputError("File changed since edit; cannot undo.")
      }
      await writeFile(fullPath, inv.content, "utf8")
    } else {
      const { fullPath } = await this.resolveSpaceFile(
        spaceId,
        entry.summary.path
      )
      const runtime = openEidosFile(fullPath, { readonly: false })
      const ds = new EidosFileRuntimeDataSource(runtime, entry.summary.path)
      try {
        const snap = await ds.getSnapshot()
        if (
          snap.metadata.fileId !== inv.fileId ||
          String(snap.metadata.revision) !== inv.revision
        ) {
          throw new AgentInputError("Table changed since edit; cannot undo.")
        }
        if (inv.kind === "eidos-insert") {
          await ds.deleteRows(inv.tableId, inv.ids)
        } else if (inv.kind === "eidos-update") {
          await ds.updateRows(
            inv.tableId,
            inv.updates as Parameters<
              EidosFileRuntimeDataSource["updateRows"]
            >[1]
          )
        } else if (inv.kind === "eidos-rename-table") {
          await ds.updateTable(inv.tableId, { name: inv.name })
        }
      } finally {
        runtime.close()
      }
    }
    entry.inverse = undefined
    entry.summary = { ...entry.summary, status: "undone" }
    return entry.summary
  }

  async listSkills(spaceId: string): Promise<SkillInfo[]> {
    const space = this.getSpace(spaceId)
    const skillsDir = join(space.rootPath, ".agents", "skills")
    const entries = await readdir(skillsDir, { withFileTypes: true }).catch(
      () => []
    )
    const items: SkillInfo[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const skillFile = join(skillsDir, entry.name, "SKILL.md")
      const source = await readFile(skillFile, "utf8").catch(() => null)
      if (!source) continue
      items.push({
        spaceId,
        name: `space:${entry.name}`,
        folder: entry.name,
        description: "",
        source,
        enabled: true,
      })
    }
    return items
  }
}
