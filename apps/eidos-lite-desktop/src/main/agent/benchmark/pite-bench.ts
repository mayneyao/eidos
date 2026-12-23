import assert from "node:assert/strict"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, relative, sep } from "node:path"
import { EidosFileRuntimeDataSource } from "@eidos.space/eidos-file"
import {
  createEidosFile,
  openEidosFile,
} from "@eidos.space/eidos-file/node-sqlite"
import {
  LocalAuthHost,
  NodeSpaceHost,
  PiteEngine,
  PolicyApprovalHost,
  type CustomTurnExecutor,
  type SpaceHost,
} from "@eidos.space/pite"
import {
  files,
  path as eidosTasksPath,
  prompts,
  tasks,
  type Case,
  type Ready,
  type State,
} from "./cases"
import { grade } from "./score"

export const DEFAULT_BENCH_MODEL = "opencode-go/deepseek-v4.1-flash"

/**
 * Pure Node benchmark fixture builder using `@eidos.space/eidos-file/node-sqlite`.
 * Requires zero Electron, zero Graft, and zero compiled `runtime-worker.js`.
 */
export async function createPiteBenchFixture(homeDir: string): Promise<{
  spaceDir: string
  spaceId: string
}> {
  const spaceDir = join(homeDir, "space")
  await mkdir(spaceDir, { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    const target = join(spaceDir, name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, text, "utf8")
  }

  // Build Projects/任务.eidos matching cases.ts schema:
  // [Name (label), 备注 (text, null), 负责人 (text), 状态 (text), 预算 (number)]
  const tasksFullPath = join(spaceDir, eidosTasksPath)
  await mkdir(dirname(tasksFullPath), { recursive: true })
  const tasksRuntime = createEidosFile(tasksFullPath, {
    defaultTable: {
      name: "Table 1",
      fields: [
        { name: "Name", type: "text" },
        { name: "备注", type: "text" },
        { name: "负责人", type: "text" },
        { name: "状态", type: "text" },
        { name: "预算", type: "number" },
      ],
    },
  })
  try {
    const ds = new EidosFileRuntimeDataSource(tasksRuntime, eidosTasksPath)
    const snap = await ds.getSnapshot()
    const table = snap.tables[0]!
    const labelField = table.fields.find((f) => f.isRecordLabel)!
    const fieldId = (name: string) =>
      table.fields.find((f) => f.name === name)!.id
    for (const [name, owner, status, budget] of tasks) {
      await ds.insertRow(table.table.id, {
        [labelField.id]: name,
        [fieldId("负责人")]: owner,
        [fieldId("状态")]: status,
        [fieldId("预算")]: budget,
      })
    }
  } finally {
    tasksRuntime.close()
  }

  // Build memes/source.eidos
  const sourceFullPath = join(spaceDir, "memes/source.eidos")
  await mkdir(dirname(sourceFullPath), { recursive: true })
  const sourceRuntime = createEidosFile(sourceFullPath, {
    defaultTable: {
      name: "source",
      fields: [
        { name: "Name", type: "text" },
        { name: "Trait", type: "text" },
        { name: "Photo", type: "file" },
      ],
    },
  })
  try {
    const ds = new EidosFileRuntimeDataSource(
      sourceRuntime,
      "memes/source.eidos"
    )
    const snap = await ds.getSnapshot()
    const table = snap.tables[0]!
    const labelField = table.fields.find((f) => f.isRecordLabel)!
    const traitField = table.fields.find((f) => f.name === "Trait")!
    for (const [name, trait] of [
      ["Aster", "冷静"],
      ["Birch", "热情"],
    ]) {
      await ds.insertRow(table.table.id, {
        [labelField.id]: name,
        [traitField.id]: trait,
      })
    }
  } finally {
    sourceRuntime.close()
  }

  return { spaceDir, spaceId: "bench-space" }
}

export async function inspectPiteBenchSpace(spaceDir: string): Promise<State> {
  const result: Record<string, string> = {}
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue
      const absolute = join(dir, entry.name)
      const key = relative(spaceDir, absolute).split(sep).join("/")
      if (entry.isDirectory()) await walk(absolute)
      else if (
        key !== eidosTasksPath &&
        !key.startsWith(eidosTasksPath + "-")
      ) {
        result[key] = entry.isFile()
          ? await readFile(absolute, "utf8")
          : "symlink"
      }
    }
  }
  await walk(spaceDir)

  const runtime = openEidosFile(join(spaceDir, eidosTasksPath), {
    readonly: true,
  })
  try {
    const ds = new EidosFileRuntimeDataSource(runtime, eidosTasksPath)
    const snapshot = await ds.getSnapshot()
    const table = snapshot.tables[0]!
    const fields = table.fields.filter((f) => !f.systemRole)
    const page = await ds.getPage(table.table.id, 0, 100, {})
    return {
      files: result,
      fields: fields.map((f) => f.name),
      types: fields.map((f) => f.type),
      views: table.views.map((v) => v.name),
      rows: page.rows.map((r) => fields.map((f) => r[f.tableColumnName])),
      ids: page.rows.map((r) => String(r._id)),
      tableId: table.table.id,
      table: table.table.name,
    }
  } finally {
    runtime.close()
  }
}

function wrapSpaceHostForTrace(
  inner: SpaceHost,
  opts: {
    now: () => number
    trace: unknown[]
    fault?: boolean
  }
): SpaceHost {
  let faultPending = !!opts.fault
  return {
    getInfo: (spaceId) => inner.getInfo(spaceId),
    listInventory: (spaceId) => inner.listInventory(spaceId),
    grepText: (spaceId, query) => inner.grepText(spaceId, query),
    readText: async (spaceId, filePath) => {
      if (faultPending) {
        faultPending = false
        throw new Error("Temporary read failure. Try reading again.")
      }
      return inner.readText(spaceId, filePath)
    },
    readMedia: (spaceId, filePath) => inner.readMedia(spaceId, filePath),
    createText: (spaceId, filePath, content) =>
      inner.createText(spaceId, filePath, content),
    saveText: (spaceId, filePath, content, expectedRevision, dirtyPaths) =>
      inner.saveText(spaceId, filePath, content, expectedRevision, dirtyPaths),
    organize: (spaceId, req) => inner.organize(spaceId, req),
    queryEidos: (spaceId, query, options) =>
      inner.queryEidos(spaceId, query, options),
    mutateEidos: async (spaceId, change, precondition, options) => {
      const at = opts.now()
      const receipt = await inner.mutateEidos(
        spaceId,
        change,
        precondition,
        options
      )
      opts.trace.push({
        at,
        ms: opts.now() - at,
        req: { type: "eidos-write", path: change.path, change },
        result: JSON.stringify(receipt),
      })
      return receipt
    },
    saveGeneratedImage: (spaceId, media, target) =>
      inner.saveGeneratedImage(spaceId, media, target),
    getChangeSet: (spaceId, changeId) => inner.getChangeSet(spaceId, changeId),
    undoChangeSet: (spaceId, changeId) =>
      inner.undoChangeSet(spaceId, changeId),
    listSkills: (spaceId) => inner.listSkills?.(spaceId) ?? Promise.resolve([]),
  }
}

export async function evaluateSpaceBenchCase(
  c: Case,
  opts: {
    home: string
    dir: string
    dry?: boolean
    model?: string
    customTurnExecutor?: CustomTurnExecutor
  }
) {
  const { spaceDir, spaceId } = await createPiteBenchFixture(opts.home)
  const before = await inspectPiteBenchSpace(spaceDir)
  await writeFile(
    join(opts.dir, "before.json"),
    JSON.stringify(before, null, 2)
  )
  for (const [name, content] of Object.entries(files)) {
    assert.equal(before.files[name], content)
  }
  assert.deepEqual(
    before.rows,
    tasks.map(([name, ...rest]) => [name, null, ...rest])
  )
  assert.equal(new Set(before.ids).size, tasks.length)
  const texts = prompts(c, before)
  const expected = c.expected?.(structuredClone(before)) ?? before
  assert.equal(expected.fields.length, expected.types.length)
  assert.ok(expected.rows.every((r) => r.length === expected.fields.length))
  if (opts.dry) return { id: c.id, dry: true }

  const model = opts.model ?? DEFAULT_BENCH_MODEL
  const profile = join(opts.home, "agent")
  await mkdir(profile, { recursive: true })
  const started = Date.now()
  const now = () => Date.now() - started
  const trace: unknown[] = []
  let failed = ""
  let tools = 0
  let firstAction = 0
  let lastActivity = 0
  let maxSilent = 0
  const activity = () => {
    const t = now()
    maxSilent = Math.max(maxSilent, t - lastActivity)
    lastActivity = t
  }

  const engine = new PiteEngine({
    homeDir: opts.home,
    customTurnExecutor: opts.customTurnExecutor,
    ...(opts.customTurnExecutor
      ? {
          customModels: async () => ({
            models: [model],
            capabilities: {
              [model]: {
                image: false,
                contextWindow: 128000,
                reasoning: true,
                levels: ["low"],
              },
            },
            imageConfigured: false,
          }),
        }
      : {}),
    hosts: {
      approval: new PolicyApprovalHost("fail"),
      auth: new LocalAuthHost({
        homeDir: opts.home,
        providerDirs: [join(homedir(), ".pi", "agent"), profile],
      }),
    },
  })
  const baseSpaceHost = new NodeSpaceHost(engine.blobStore, [
    { spaceId, rootPath: spaceDir, name: "Bench Space" },
  ])
  engine.hosts.space = wrapSpaceHostForTrace(baseSpaceHost, {
    now,
    trace,
    fault: c.fault,
  })

  let lastAnswer = ""
  let errorCount = 0
  let lastUsage: Ready["usage"]
  let activeThreadId = ""

  const unsub = engine.subscribe((event) => {
    if (event.type === "item/started") {
      if (event.item.type === "spaceToolCall") {
        if (!firstAction) firstAction = now()
        if (++tools > 12) {
          failed = "tool budget"
          if (activeThreadId) void engine.interruptTurn(activeThreadId)
        }
        trace.push({ at: now(), item: event.item })
        activity()
      }
    } else if (event.type === "item/delta") {
      activity()
    } else if (event.type === "item/completed") {
      if (event.item.type === "assistantMessage") {
        lastAnswer = event.item.text
      }
      if ("status" in event.item && event.item.status === "failed") errorCount++
      trace.push({ at: now(), item: event.item })
      activity()
    } else if (event.type === "turn/completed") {
      if (event.turn.error) failed = failed || event.turn.error
      if (event.usage) lastUsage = event.usage
    }
  })

  try {
    const { models, capabilities } = await engine.listModels()
    if (!models.includes(model)) {
      throw new Error(failed || `Model unavailable: ${model}`)
    }
    const thinking = capabilities?.[model]?.levels?.includes("low")
      ? ("low" as const)
      : undefined
    const thread = await engine.createThread({
      title: c.id,
      space: { spaceId, name: "Bench Space" },
      permissions: {
        space: c.write ? "write" : "read",
        approvalPolicy: "never",
      },
      model,
      thinking,
    })
    activeThreadId = thread.id

    const timeoutMs =
      c.id === "plugin-meme-studio"
        ? 300000
        : c.id.startsWith("plugin")
          ? 180000
          : 90000
    const timer = setTimeout(() => {
      failed = "timeout"
      void engine.interruptTurn(thread.id)
    }, timeoutMs)

    try {
      for (const text of texts) {
        const turnDone = new Promise<void>((resolveTurn) => {
          const off = engine.subscribe((ev) => {
            if (ev.type === "turn/completed" && ev.threadId === thread.id) {
              off()
              resolveTurn()
            }
          })
        })
        await engine.startTurn(thread.id, { text, model, thinking })
        await turnDone
        if (failed) break
      }
    } finally {
      clearTimeout(timer)
    }

    activity()
    const ms = now()
    const after = await inspectPiteBenchSpace(spaceDir)
    const { stateOK, unexpected } = grade(
      before,
      expected,
      after,
      trace,
      c.selection
    )
    const syntheticReady: Ready = {
      type: "ready",
      id: thread.id,
      models,
      capabilities: capabilities as Ready["capabilities"],
      model,
      history: [],
      messages: [
        {
          role: "assistant",
          text: lastAnswer,
        },
      ],
      usage: lastUsage,
    }
    const answerOK = c.check(lastAnswer, after, before, syntheticReady)
    return {
      id: c.id,
      model,
      thinking,
      texts,
      unexpected,
      pass:
        !unexpected.length && !failed && answerOK && stateOK && !!lastAnswer,
      failed,
      answerOK,
      stateOK,
      ms,
      firstAction,
      maxSilent,
      tools,
      errors: errorCount,
      answer: lastAnswer,
      usage: lastUsage,
      trace,
      after,
      expected,
    }
  } finally {
    unsub()
    await engine.shutdown()
  }
}
