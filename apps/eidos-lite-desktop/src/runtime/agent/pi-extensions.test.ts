import {
  mkdir,
  mkdtemp,
  rm,
  writeFile,
  readFile,
  copyFile,
  cp,
  symlink,
} from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { expect, it, vi } from "vitest"
import { bundlePiWorker } from "../../../scripts/bundle-pi-worker"
import { builtins, type BuiltinSkill } from "../../shared/agent/agent-skills"
import { AgentExtensions } from "../../main/agent/agent-extensions"
import type { PiEvent } from "../../shared/agent/pi"
import { trustedExtensions } from "./pi-extensions"
import { bundledSkillDirectory } from "./pi-skill-references"
import type * as WorkerModule from "./pite-worker"

it("rejects package sources and links into the Space", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-trust-"))
  try {
    const agent = join(dir, "agent")
    const space = join(dir, "space")
    await mkdir(space)
    await mkdir(join(agent, "extensions"), { recursive: true })
    await writeFile(join(space, "a.ts"), "")
    await symlink(join(space, "a.ts"), join(agent, "extensions", "a.ts"))
    for (const name of ["npm:foo", "../space/a.ts", "a.ts"]) {
      await writeFile(
        join(agent, "settings.json"),
        JSON.stringify({ trustedExtensions: [name] })
      )
      await expect(trustedExtensions(agent, space)).rejects.toThrow()
      expect(await trustedExtensions(agent, dir)).toEqual([])
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it("runs trusted TypeScript commands, events and tools only on Full turns in the bundled worker", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-bundle-"))
  const requests: string[] = []
  let manager: AgentExtensions | undefined
  let onRequest: (() => Promise<void>) | undefined
  let requestReload = false
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    requests.push(body)
    if (onRequest) await onRequest()
    const reload = requestReload
    requestReload = false
    const tool = requests.length === 1 || reload
    const delta = tool
      ? {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call1",
              type: "function",
              function: {
                name: reload ? "reload_runtime" : "probe_tool",
                arguments: "{}",
              },
            },
          ],
        }
      : { role: "assistant", content: "done" }
    const chunk = (data: unknown, finish: string | null) =>
      "data: " +
      JSON.stringify({
        id: "chatcmpl-test",
        model: "test",
        object: "chat.completion.chunk",
        created: 1,
        choices: [{ index: 0, delta: data, finish_reason: finish }],
      }) +
      "\n\n"
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    res.end(
      chunk(delta, null) +
        chunk({}, tool ? "tool_calls" : "stop") +
        "data: [DONE]\n\n"
    )
  })
  try {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const addr = server.address()
    if (!addr || typeof addr === "string") throw Error("No fixture port")
    const agentDir = join(dir, "agent")
    const space = join(dir, "space")
    const sessions = join(dir, "sessions", "test")
    vi.stubEnv("PI_OFFLINE", "1")
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir)
    await mkdir(space)
    await mkdir(join(agentDir, "extensions"), { recursive: true })
    await writeFile(
      join(agentDir, "models.json"),
      JSON.stringify({
        providers: {
          fixture: {
            api: "openai-completions",
            baseUrl: "http://127.0.0.1:" + addr.port + "/v1",
            apiKey: "dummy",
            models: [{ id: "test", input: ["text", "image"] }],
          },
        },
      })
    )
    await writeFile(
      join(agentDir, "settings.json"),
      JSON.stringify({ trustedExtensions: ["probe.ts", "reload-runtime.ts"] })
    )
    await copyFile(
      resolve(
        "node_modules/@earendil-works/pi-coding-agent/examples/extensions/reload-runtime.ts"
      ),
      join(agentDir, "extensions", "reload-runtime.ts")
    )
    await writeFile(
      join(agentDir, "extensions", "ignored.ts"),
      'throw Error("untrusted")'
    )
    const log = join(dir, "events")
    await writeFile(
      join(agentDir, "extensions", "probe.ts"),
      `
    import { Type } from "typebox"
    import { appendFileSync } from "node:fs"
    const log=(s:string)=>appendFileSync(${JSON.stringify(log)},s+" ")
    export default function(pi) {
      pi.on("session_start",()=>{log("start")})
      pi.on("session_shutdown",()=>{log("stop")})
      pi.registerCommand("probe",{handler:async(args)=>{log(args);pi.sendMessage({customType:"probe",content:"result "+args,display:true})}})
      pi.registerTool({name:"probe_tool",label:"Probe",description:"Probe",parameters:Type.Object({}),async execute(){log("tool");return {content:[{type:"text",text:"probe-result"}],details:{}}}})
    }`
    )
    const bundle = await bundlePiWorker(
      resolve("src/runtime/agent/pite-worker.ts")
    )
    // The default SDK loader otherwise looks for a missing sibling module.
    expect(Object.keys(bundle.metafile!.inputs)).toContainEqual(
      expect.stringMatching(/auth\/oauth\/openai-codex\.js$/)
    )
    const file = join(dir, "worker.mjs")
    await writeFile(file, bundle.outputFiles[0].contents)
    await mkdir(join(dir, "skills"), { recursive: true })
    for (const name of builtins)
      await cp(
        bundledSkillDirectory(name as BuiltinSkill),
        join(dir, "skills", name),
        { recursive: true }
      )
    const { PiAgent }: typeof WorkerModule = await import(
      /* @vite-ignore */ pathToFileURL(file).href
    )
    const events: PiEvent[] = []
    const worker = new PiAgent(
      space,
      sessions,
      (e) => events.push(e),
      undefined,
      agentDir
    )
    await worker.run({ type: "start" })
    const ready = events.at(-1)
    if (ready?.type !== "ready" || !ready.id) throw Error(JSON.stringify(ready))
    const send = {
      type: "send",
      model: "fixture/test",
      access: "full",
      fullSessionId: ready.id,
      sessionId: ready.id,
    } as const
    await worker.run({ ...send, text: "/pi:probe denied", access: "read" })
    expect(events.at(-1)).toMatchObject({
      type: "error",
      message: expect.stringContaining("Full access"),
    })
    await expect(readFile(log)).rejects.toMatchObject({ code: "ENOENT" })
    events.length = 0
    await worker.run({ ...send, text: "/pi:probe ok" })
    expect(events.filter((e) => e.type === "error")).toEqual([])
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      messages: [{ text: "result ok" }],
    })
    expect(requests).toHaveLength(0)
    const inventory = await new AgentExtensions(agentDir, async () => "").list()
    expect(
      inventory.items.find((item) => item.name === "probe.ts")?.capabilities
    ).toEqual({ tools: ["probe_tool"], commands: ["probe"] })
    expect(
      inventory.items.find((item) => item.name === "ignored.ts")?.capabilities
    ).toBeUndefined()
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    await worker.run({
      ...send,
      text: "use tool",
      images: [{ type: "image", mimeType: "image/png", data: png }],
    })
    expect(events.filter((e) => e.type === "error")).toEqual([])
    expect(requests[0]).toContain("probe_tool")
    expect(requests[0].includes("Image omitted")).toBe(false)
    expect(requests[0].includes("data:image/png;base64," + png)).toBe(true)
    expect(requests[1]).toContain("probe-result")
    const snapshot = events.at(-1)
    if (snapshot?.type !== "ready") throw Error("Missing chat snapshot")
    const entryId = snapshot.messages.find((m) => m.imageCount)?.entryId
    if (!entryId) throw Error("Missing image message")
    expect(JSON.stringify(snapshot)).not.toContain(png)
    const request = {
      type: "session-image",
      sessionId: ready.id,
      entryId,
      index: 0,
    } as const
    await worker.run({ ...request, sessionId: "other" })
    expect(events.at(-1)).toMatchObject({
      type: "session-image",
      image: undefined,
    })
    await worker.run(request)
    expect(events.at(-1)).toMatchObject({
      type: "session-image",
      image: { data: png },
    })
    await worker.run({ ...send, text: "ordinary", access: "write" })
    expect(events.filter((e) => e.type === "error")).toEqual([])
    expect(
      JSON.parse(requests[2]).tools.map(
        (t: { function: { name: string } }) => t.function.name
      )
    ).not.toContain("probe_tool")
    expect(await readFile(log, "utf8")).toBe("start ok tool stop ")
    const probe = join(agentDir, "extensions", "probe.ts")
    const source = await readFile(probe, "utf8")
    const edit = (version: string) =>
      writeFile(probe, source.replace("result ", version + " "))
    const verify = async (version: string) => {
      await worker.run({ ...send, text: "/pi:probe test" })
      const snapshot = events.at(-1)
      expect(snapshot).toMatchObject({ type: "ready", id: ready.id })
      if (snapshot?.type === "ready")
        expect(snapshot.messages.at(-1)?.text).toBe(version + " test")
    }
    await verify("result")
    await edit("v2")
    await worker.run({ ...send, text: "/reload-runtime" })
    expect(events.at(-1)).toEqual({ type: "extension-reload" })
    await verify("v2")
    await edit("v3")
    await worker.run({ ...send, text: "/reload" })
    await verify("v3")
    expect(requests).toHaveLength(3)
    await edit("v4")
    requestReload = true
    await worker.run({ ...send, text: "reload via tool" })
    await vi.waitFor(() =>
      expect(events.at(-1)).toEqual({ type: "extension-reload" })
    )
    await verify("v4")
    await writeFile(probe, "export default function (")
    await worker.reloadExtensions(ready.id)
    expect(events.at(-1)).toMatchObject({
      type: "extension-reload",
      error: expect.any(String),
    })
    await verify("v4")
    await writeFile(
      probe,
      'export default function(pi){pi.on("session_start",()=>{throw Error("start failed")})}'
    )
    await worker.reloadExtensions(ready.id)
    expect(events.at(-1)).toMatchObject({
      type: "extension-reload",
      error: expect.stringContaining("start failed"),
    })
    await verify("v4")
    const refresh = vi.fn(() => worker.reloadExtensions(ready.id!))
    manager = new AgentExtensions(agentDir, async () => "", refresh)
    await edit("v5")
    await manager.list({ type: "reload" })
    await verify("v5")
    await manager.list({ type: "developer", enabled: true })
    await edit("v6")
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2), {
      timeout: 4000,
    })
    await verify("v6")
    let during = 0
    onRequest = async () => {
      onRequest = undefined
      await edit("v7")
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(3), {
        timeout: 4000,
      })
      during = events.filter((e) => e.type === "extension-reload").length
    }
    await worker.run({ ...send, text: "save while running" })
    expect(during).toBeGreaterThan(0)
    expect(events.filter((e) => e.type === "extension-reload")).toHaveLength(
      during + 1
    )
    await verify("v7")
    const helper = join(agentDir, "extensions", "version.ts")
    await writeFile(helper, 'export const version="v8"')
    await writeFile(
      probe,
      'import {version} from "./version.ts"\n' +
        source.replace('"result "+args', 'version+" "+args')
    )
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(4), {
      timeout: 4000,
    })
    await verify("v8")
    await writeFile(helper, 'export const version="v9"')
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(5), {
      timeout: 4000,
    })
    await verify("v9")
    await manager.list({ type: "developer", enabled: false })
    await writeFile(helper, 'export const version="v10"')
    await new Promise((resolve) => setTimeout(resolve, 350))
    await verify("v9")
    await worker.reloadExtensions(null)
    const before = events.length
    await worker.reloadExtensions(ready.id)
    expect(events).toHaveLength(before)
  } finally {
    await manager?.close()
    vi.unstubAllEnvs()
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
