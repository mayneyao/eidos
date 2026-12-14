// Run after the dev build. All chat history and the dummy Space are temporary.
import { mkdtemp, mkdir, rm, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir, homedir } from "node:os"
import { randomUUID } from "node:crypto"
import { PiAgent } from "../dist-electron/pi-worker.js"

const model = process.argv[2]
const profile = process.env.EIDOS_LITE_DEV_USER_DATA
if (!profile || !model)
  throw Error("Set EIDOS_LITE_DEV_USER_DATA and pass provider/model or --list")
const mode = process.argv[3]
if (mode !== undefined && mode !== "--first")
  throw Error("Unknown benchmark mode")
if (
  mode === "--first" &&
  !["opencode-go/deepseek-v4.1-flash", "openai-codex/gpt-6.3-astra"].includes(
    model
  )
)
  throw Error(
    "First-request probe only supports the tested OpenCode Go and Codex models"
  )
const root = await mkdtemp(join(tmpdir(), "eidos-cache-"))
const sessions = join(root, "sessions"),
  space = join(root, "fixture"),
  agentDir = join(profile, "agent")
await mkdir(sessions)
await mkdir(space)
const name = "plugin_0000000000000000_next"
const skills = {
  enabled: [],
  pluginTools: [
    {
      name,
      plugin: "example.cache",
      hash: "0".repeat(64),
      id: "next",
      description:
        "Returns the next numbered record. Always call serially, once for each record, until done.",
    },
  ],
}
let levels = [],
  models = [],
  calls = 0,
  failed = false,
  started = 0,
  firstText = 0
const agent = new PiAgent(
  space,
  sessions,
  (event) => {
    if (event.type === "ready") {
      models = event.models
      levels = event.capabilities?.[model]?.levels ?? []
    }
    if (event.type === "error") {
      failed = true
      console.error("Agent error", String(event.message).slice(0, 140))
    }
    if (event.type === "delta" && !firstText && event.text.trim())
      firstText = Date.now() - started
  },
  {
    postMessage(req) {
      const valid = req.type === "plugin-tool" && req.name === name
      if (!valid || ++calls > 20) {
        failed = true
        void agent.run({ type: "stop" })
      }
      agent.receive({
        type: "space-result",
        id: req.id,
        result: JSON.stringify({ record: calls, done: calls >= 20 }),
      })
    },
  },
  agentDir,
  [join(homedir(), ".pi", "agent"), agentDir]
)
const totals = (rows) => {
  const hit = rows.reduce((s, r) => s + r.cacheRead, 0)
  const fresh = rows.reduce((s, r) => s + r.input + r.cacheWrite, 0)
  return {
    requests: rows.length,
    hit,
    fresh,
    rate: hit + fresh ? +((100 * hit) / (hit + fresh)).toFixed(2) : null,
  }
}
const timer = setTimeout(() => {
  failed = true
  void agent.run({ type: "stop" })
}, 240000)
try {
  await agent.run({ type: "open", id: null })
  if (model === "--list")
    console.log(
      models.filter((m) =>
        /^(lite-|openai-codex\/gpt-6.3|opencode-go\/deepseek-v4.1-flash)/.test(
          m
        )
      )
    )
  else if (mode === "--first") {
    if (!models.includes(model)) throw Error("Model unavailable")
    // Only the synthetic benchmark changes this body field. Never share Pi
    // session IDs, provider routing headers or WebSocket state across chats.
    const stableKey = randomUUID()
    const groups = { default: [], stable: [] }
    let previous
    const ids = new Set()
    for (let i = 0; i < 12; i++) {
      const variant = i % 4 === 1 || i % 4 === 2 ? "stable" : "default"
      if (i) await agent.run({ type: "open", id: null })
      const session = agent.session
      ids.add(session.sessionId)
      let captured = false
      const original = session.agent.onPayload
      session.agent.onPayload = async (payload, m) => {
        const body = (await original?.(payload, m)) ?? payload
        const messages = body.messages ?? body.input
        if (
          !Array.isArray(messages) ||
          (!(Array.isArray(body.tools) && body.tools.length) &&
            !messages.some((m) => m.type === "additional_tools")) ||
          messages.at(-1)?.role !== "user"
        )
          throw Error("Unexpected provider payload")
        captured = true
        const prefix = JSON.stringify([
          body.tools,
          body.instructions,
          body.messages?.slice(0, -1),
          body.input?.slice(0, -1),
        ])
        if (previous && prefix !== previous)
          throw Error("Prefix changed during benchmark")
        previous = prefix
        if (variant === "stable")
          return { ...body, prompt_cache_key: stableKey }
        return body
      }
      started = Date.now()
      await agent.run(
        {
          type: "send",
          model,
          thinking: levels.includes("low") ? "low" : undefined,
          access: "read",
          text: "Reply only with number " + (i + 21) + ". Do not use tools.",
        },
        { enabled: [] }
      )
      const rows = session.messages.filter((m) => m.role === "assistant")
      if (
        failed ||
        calls ||
        ids.size !== i + 1 ||
        rows.length !== 1 ||
        !rows[0].usage ||
        rows[0].stopReason !== "stop"
      )
        throw Error("Invalid first request")
      const usage = rows[0].usage
      if (
        !captured ||
        ![usage.input, usage.cacheRead, usage.cacheWrite].every(
          (n) => Number.isSafeInteger(n) && n >= 0
        ) ||
        !(usage.input + usage.cacheRead + usage.cacheWrite > 0)
      )
        throw Error("Missing usage or payload")
      groups[variant].push(usage)
      console.log(
        JSON.stringify({
          model,
          variant,
          elapsed: Date.now() - started,
          ...totals([usage]),
        })
      )
    }
    console.log(
      JSON.stringify({
        model,
        default: totals(groups.default),
        stable: totals(groups.stable),
      })
    )
  } else {
    if (!models.includes(model)) throw Error("Model unavailable")
    const benchmark = async (text) => {
      started = Date.now()
      firstText = 0
      await agent.run(
        {
          type: "send",
          model,
          thinking: levels.includes("low") ? "low" : undefined,
          access: "read",
          text,
        },
        skills
      )
      console.log(
        JSON.stringify({
          model,
          calls,
          elapsedMs: Date.now() - started,
          firstTextMs: firstText || null,
          failed,
        })
      )
    }
    await benchmark(
      "Use the example.cache next tool exactly 20 times. Make one call per step, wait for the result before the next call, and stop when done is true. Never call other tools. At the end reply only with the final record number."
    )
    if (!failed && calls === 20)
      await benchmark(
        "Without using any tools, repeat the final record number only."
      )
    const files = (await readdir(sessions)).filter((f) => f.endsWith(".jsonl"))
    if (files.length !== 1)
      throw Error("No complete benchmark transcript was saved")
    const groups = { first: [], tool: [], follow: [] }
    let trigger = "first"
    for (const line of (await readFile(join(sessions, files[0]), "utf8"))
      .trim()
      .split("\n")) {
      const msg = JSON.parse(line).message
      if (msg?.role === "user" && groups.first.length) trigger = "follow"
      if (msg?.role === "toolResult") trigger = "tool"
      if (
        msg?.role !== "assistant" ||
        !msg.usage ||
        ["error", "aborted"].includes(msg.stopReason)
      )
        continue
      const { input, cacheRead, cacheWrite } = msg.usage
      if (
        [input, cacheRead, cacheWrite].every(
          (n) => Number.isSafeInteger(n) && n >= 0
        ) &&
        input + cacheRead + cacheWrite > 0
      )
        groups[trigger].push({ input, cacheRead, cacheWrite })
    }
    const valid =
      !failed &&
      calls === 20 &&
      groups.first.length === 1 &&
      groups.tool.length === 20 &&
      groups.follow.length === 1
    console.log(
      JSON.stringify({
        model,
        valid,
        first: totals(groups.first),
        tool: totals(groups.tool),
        follow: totals(groups.follow),
        loop: totals([...groups.first, ...groups.tool]),
        overall: totals(Object.values(groups).flat()),
        samples: groups,
      })
    )
    if (!valid) process.exitCode = 1
  }
} finally {
  clearTimeout(timer)
  await rm(root, { recursive: true, force: true })
}
process.exit(process.exitCode ?? 0)
