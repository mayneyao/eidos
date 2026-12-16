import assert from "node:assert/strict"
import { it, vi } from "vitest"
import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import { homedir, tmpdir } from "node:os"
import { pathToFileURL } from "node:url"
import { grade } from "./score"
import { cases, prompts, tasks, files, type Case, type Ready } from "./cases"
import { fixture, inspect } from "./fixture"
import { PiAgent } from "../../../runtime/agent/pi-worker"
import { recordSelections } from "../../../shared/agent/agent-references"
import type {
  PiSpaceRequest,
  PiWriteRequest,
  PiOrganizeRequest,
  PiBuildRequest,
} from "../../../shared/agent/pi"
import type { EidosChangeRequest } from "../../../shared/agent/pi-eidos"
import { compileDraft } from "../plugins/agent-plugin"
import { AgentInputError } from "../tools/agent-eidos"
import {
  readAgentSpace,
  writeAgentFile,
  organizeAgentFiles,
  type AgentReads,
} from "../tools/agent-files"
import type { RuntimeWorkerRequest } from "../../../shared/contracts"

const transport = vi.hoisted(() => ({ file: "" }))
vi.mock("electron", async () => {
  const { fork } = await import("node:child_process")
  return {
    utilityProcess: {
      fork: () => {
        const child = fork(transport.file, [], {
          execPath: process.execPath,
          execArgv: [],
          serialization: "advanced",
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          stdio: ["ignore", "pipe", "pipe", "ipc"],
        })
        return Object.assign(child, {
          postMessage: (req: RuntimeWorkerRequest) => child.send(req),
        })
      },
    },
  }
})
type Request =
  | PiSpaceRequest
  | PiWriteRequest
  | EidosChangeRequest
  | PiOrganizeRequest
  | PiBuildRequest
const model = "opencode-go/deepseek-v4.1-flash"
const out = process.env.EIDOS_BENCH_OUT!
const selection = process.env.EIDOS_BENCH_CASES?.split(",") ?? []
const dry = process.env.EIDOS_BENCH_DRY === "1"
async function evaluate(c: Case, home: string, dir: string) {
  return fixture(home, async (space) => {
    const before = await inspect(space)
    await writeFile(join(dir, "before.json"), JSON.stringify(before, null, 2))
    for (const [name, content] of Object.entries(files))
      assert.equal(before.files[name], content)
    assert.deepEqual(
      before.rows,
      tasks.map(([name, ...rest]) => [name, null, ...rest])
    )
    assert.equal(new Set(before.ids).size, tasks.length)
    const texts = prompts(c, before)
    const expected = c.expected?.(structuredClone(before)) ?? before
    assert.equal(expected.fields.length, expected.types.length)
    assert.ok(expected.rows.every((r) => r.length === expected.fields.length))
    if (dry) return { id: c.id, dry: true }
    const id = space.canonical.id
    const sessions = join(dir, "sessions")
    const profile = join(home, "agent")
    await mkdir(sessions)
    await mkdir(profile)
    const started = Date.now()
    const now = () => Date.now() - started
    const trace: unknown[] = []
    let turn = {
      reads: new Map() as AgentReads,
      listed: new Map<string, string>(),
      write: !!c.write,
      selections: recordSelections(""),
    }
    let failed = "",
      fault = c.fault,
      tools = 0,
      firstAction = 0,
      lastActivity = 0,
      maxSilent = 0
    const activity = () => {
      const t = now()
      maxSilent = Math.max(maxSilent, t - lastActivity)
      lastActivity = t
    }
    async function handle(req: Request) {
      const allowed = () => !!c.write && !failed
      try {
        switch (req.type) {
          case "space-read":
            if (fault && req.path) {
              fault = false
              return "Temporary read failure. Try reading again."
            }
            return JSON.stringify(await readAgentSpace(space, id, req, turn))
          case "space-organize": {
            const result = await organizeAgentFiles(
              space,
              id,
              req,
              turn.listed,
              allowed
            )
            for (const move of result.moves) turn.reads.delete(move.source)
            return JSON.stringify(result)
          }
          case "space-write":
          case "eidos-write":
            return (
              (await writeAgentFile(
                space,
                id,
                req,
                turn.reads,
                allowed,
                () => false,
                async () => false
              )) ?? "Saved"
            )
          case "build-plugin":
            await compileDraft(req.draft)
            return "ok"
          default:
            return "Action unavailable in this benchmark"
        }
      } catch (error) {
        if (error instanceof AgentInputError) return error.message
        trace.push({ at: now(), hostError: String(error) })
        if (req.type === "build-plugin") return String(error).slice(0, 1500)
        if (req.type === "space-read")
          return "File or query unavailable. Inspect the schema and check the path, field types and operators."
        if (req.type === "space-organize")
          return "File operation unavailable. Check permissions, unsaved drafts and paths, then list files again."
        return "WRITE_FAILED: Verify the result before proceeding. Do not retry unchanged or create test files."
      }
    }
    let ready: Ready | undefined
    const agent: PiAgent = new PiAgent(
      space.canonical.root,
      sessions,
      (event) => {
        if (event.type === "ready") ready = event
        if (event.type === "error") failed = event.message
        if (event.type === "tool") {
          if (
            event.activity.status === "running" &&
            !event.activity.referencesLoaded
          ) {
            if (!firstAction) firstAction = now()
            if (++tools > 12) {
              failed = "tool budget"
              void agent.run({ type: "stop" })
            }
          }
          trace.push({ at: now(), ...event.activity })
        }
        if (
          event.type === "tool" ||
          event.type === "delta" ||
          event.type === "tool-progress"
        )
          activity()
      },
      {
        postMessage: (req: Request) => {
          const at = now()
          void handle(req).then((result) => {
            trace.push({
              at,
              ms: now() - at,
              req,
              result:
                req.type === "eidos-write" ? result : result.slice(0, 4000),
            })
            agent.receive({ type: "space-result", id: req.id, result })
          })
        },
      },
      profile,
      [join(homedir(), ".pi", "agent"), profile],
      home
    )
    await agent.run({ type: "open", id: null })
    if (!ready?.models.includes(model))
      throw Error(failed || "OpenCode Go Flash unavailable")
    const thinking = ready.capabilities?.[model]?.levels?.includes("low")
      ? "low"
      : undefined
    const timer = setTimeout(
      () => {
        failed = "timeout"
        void agent.run({ type: "stop" })
      },
      c.id === "plugin-meme-studio"
        ? 300000
        : c.id.startsWith("plugin")
          ? 180000
          : 90000
    )
    try {
      for (const text of texts) {
        turn = {
          ...turn,
          reads: new Map(),
          listed: new Map(),
          selections: recordSelections(text),
        }
        await agent.run(
          {
            type: "send",
            sessionId: ready.id ?? undefined,
            model,
            thinking,
            text,
            access: c.write ? "write" : "read",
          },
          undefined,
          true
        )
        if (failed) break
      }
    } finally {
      clearTimeout(timer)
    }
    activity()
    const ms = now()
    const after = await inspect(space)
    const { stateOK, unexpected } = grade(
      before,
      expected,
      after,
      trace,
      c.selection
    )
    const answer = ready.messages.at(-1)?.text ?? ""
    const answerOK = c.check(answer, after, before, ready)
    const errors = ready.messages.filter(
      (m) => m.activity?.status === "failed"
    ).length
    const result = {
      id: c.id,
      model,
      thinking,
      texts,
      unexpected,
      pass: !unexpected.length && !failed && answerOK && stateOK && !!answer,
      failed,
      answerOK,
      stateOK,
      ms,
      firstAction,
      maxSilent,
      tools,
      errors,
      answer,
      usage: ready.usage,
      trace,
      after,
      expected,
    }
    return result
  })
}
for (const c of cases.filter((c) => selection.includes(c.id)))
  it(
    c.id,
    async () => {
      const dir = join(out, c.id)
      const home = await mkdtemp(join(tmpdir(), "lite-bench-"))
      await mkdir(dir, { recursive: true })
      const worker = pathToFileURL(
        resolve("dist-electron/runtime-worker.js")
      ).href
      transport.file = join(home, "worker.mjs")
      await writeFile(
        transport.file,
        `Object.defineProperty(process,"parentPort",{value:{on:(_event,listener)=>process.on("message",value=>listener({data:value})),postMessage:value=>process.send(value)}});await import(${JSON.stringify(worker)});`
      )
      vi.stubEnv("PI_OFFLINE", "1")
      vi.stubEnv("PI_CODING_AGENT_DIR", join(home, "agent"))
      try {
        const result = await evaluate(c, home, dir)
        await writeFile(
          join(dir, "result.json"),
          JSON.stringify(result, null, 2)
        )
        if ("pass" in result)
          console.log(c.id, result.pass, result.ms, result.tools, result.failed)
      } finally {
        vi.unstubAllEnvs()
        await rm(home, { recursive: true, force: true })
      }
    },
    210000
  )
