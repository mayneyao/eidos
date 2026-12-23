// Run headless against @eidos.space/pite (zero Electron worker processes).
import { mkdtemp, mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir, homedir } from "node:os"
import {
  LocalAuthHost,
  NodeSpaceHost,
  PiteEngine,
  PolicyApprovalHost,
} from "@eidos.space/pite"

const model = process.argv[2]
const profile = process.env.EIDOS_LITE_DEV_USER_DATA
if (!profile || !model) {
  throw Error("Set EIDOS_LITE_DEV_USER_DATA and pass provider/model or --list")
}

const root = await mkdtemp(join(tmpdir(), "pite-cache-bench-"))
const spaceDir = join(root, "fixture")
const agentDir = join(profile, "agent")
await mkdir(spaceDir, { recursive: true })

const engine = new PiteEngine({
  homeDir: root,
  hosts: {
    approval: new PolicyApprovalHost("fail"),
    auth: new LocalAuthHost({
      homeDir: root,
      agentDir,
      providerDirs: [join(homedir(), ".pi", "agent"), agentDir],
    }),
  },
})
engine.hosts.space = new NodeSpaceHost(engine.blobStore, [
  { spaceId: "cache-bench", rootPath: spaceDir, name: "Cache Bench" },
])

let failed = false
let started = 0
let firstText = 0
let lastUsage

const unsub = engine.subscribe((event) => {
  if (
    event.type === "item/delta" &&
    !firstText &&
    event.delta.kind === "text"
  ) {
    if (event.delta.delta.trim()) firstText = Date.now() - started
  }
  if (event.type === "turn/completed") {
    if (event.turn.error) {
      failed = true
      console.error("Agent error", String(event.turn.error).slice(0, 140))
    }
    if (event.usage) lastUsage = event.usage
  }
})

const timer = setTimeout(() => {
  failed = true
  void engine.shutdown()
}, 240000)

try {
  const { models, capabilities } = await engine.listModels()
  if (model === "--list") {
    console.log(
      models.filter((m) =>
        /^(pite-|lite-|openai-codex\/gpt-6.3|opencode-go\/deepseek-v4.1-flash)/.test(
          m
        )
      )
    )
  } else {
    if (!models.includes(model)) throw Error("Model unavailable")
    const levels = capabilities?.[model]?.levels ?? []
    const thinking = levels.includes("low") ? "low" : undefined
    const thread = await engine.createThread({
      title: "cache-benchmark",
      space: { spaceId: "cache-bench", name: "Cache Bench" },
      permissions: {
        space: "read",
        project: "none",
        approvalPolicy: "never",
      },
      model,
      thinking,
    })

    const runPrompt = async (text) => {
      started = Date.now()
      firstText = 0
      const done = new Promise((resolveDone) => {
        const off = engine.subscribe((ev) => {
          if (ev.type === "turn/completed" && ev.threadId === thread.id) {
            off()
            resolveDone()
          }
        })
      })
      await engine.startTurn(thread.id, { text, model, thinking })
      await done
      console.log(
        JSON.stringify({
          model,
          elapsed: Date.now() - started,
          firstText,
          failed,
          usage: lastUsage,
        })
      )
    }

    await runPrompt("Reply only with OK. Do not use tools.")
    if (!failed) {
      await runPrompt("Reply only with OK-2. Do not use tools.")
    }
  }
} finally {
  clearTimeout(timer)
  unsub()
  await engine.shutdown()
  await rm(root, { recursive: true, force: true })
}
