import { AgentDatabaseHost, type Consent } from "./agent-database"
import { createHash } from "node:crypto"
import { mkdtemp, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, extname } from "node:path"
import { startBackground, type JsonValue } from "@eidos.space/plugin-sandbox"
import type { PluginStore } from "../../plugins/plugin-store"
import { visibleAgentFiles } from "../tools/agent-files"
import type { SpaceSession } from "../../space/space-session"
import { skillCommand, type PiPluginRequest } from "../../../shared/agent/pi"
import type {
  PluginTool,
  SkillInfo,
  TurnSkills,
} from "../../../shared/agent/agent-skills"

export class AgentContributions {
  constructor(
    private store: PluginStore,
    private binaryPath: string,
    consent?: Consent
  ) {
    this.db = new AgentDatabaseHost(store, consent)
  }
  private db: AgentDatabaseHost
  private async handler(hash: string) {
    const pkg = await this.store.read(hash)
    const agent = pkg.manifest.agent
    const handler = agent?.tools?.find((t) => t.id === agent.database?.handler)
    if (!handler) throw Error("No database handler")
    return (payload: JsonValue) =>
      runTool(this.binaryPath, pkg.modules[handler.entry]!, payload)
  }
  async databasePage(
    session: SpaceSession,
    plugin: string,
    hash: string,
    params: Record<string, unknown>,
    current: () => boolean
  ) {
    return this.db.page(
      session,
      plugin,
      hash,
      params,
      await this.handler(hash),
      current
    )
  }
  async lifecycle(
    session: SpaceSession,
    tools: PluginTool[],
    event: "context" | "completed",
    payload: Record<string, JsonValue>,
    current: () => boolean
  ) {
    const results = await Promise.all(
      tools
        .filter((t) => t.databaseHandler)
        .slice(0, 4)
        .map(async (tool) => {
          try {
            const result = await this.db.execute(
              session,
              tool.plugin,
              tool.hash,
              event,
              payload,
              await this.handler(tool.hash),
              current,
              event === "completed"
            )
            return typeof result === "string" && result
              ? tool.plugin + " " + result.slice(0, 2000)
              : ""
          } catch {
            return ""
          }
        })
    )
    return results.filter(Boolean).join("\n").slice(0, 4000)
  }

  async catalog(spaceId: string) {
    const tools: PluginTool[] = []
    const skills: SkillInfo[] = []
    const listing = await this.store.list(spaceId)
    for (const { manifest, enabled, hash } of listing.plugins) {
      if (
        !enabled ||
        !manifest.agent ||
        listing.space?.plugins[manifest.id]?.agentApproval !== hash
      )
        continue
      const grant = listing.space?.plugins[manifest.id]?.database
      if (manifest.agent.database && grant?.hash !== hash) continue
      const plugin = manifest.id
      const prefix = createHash("sha256")
        .update(plugin)
        .digest("hex")
        .slice(0, 16)
      for (const { id, description, extensions, ui } of manifest.agent.tools ??
        [])
        tools.push({
          plugin,
          ...(manifest.agent.database?.handler === id
            ? { databaseHandler: true }
            : {}),
          hash,
          id,
          description,
          extensions,
          ui,
          name: "plugin_" + prefix + "_" + id.replaceAll("-", "_"),
        })
      for (const { id, description, body } of manifest.agent.skills ?? [])
        skills.push({
          plugin,
          name: "plugin:" + plugin + ":" + id,
          description,
          source: body,
          enabled: true,
          spaceId,
        })
    }
    return { tools, skills }
  }

  async forTurn(
    spaceId: string,
    text: string,
    base: TurnSkills
  ): Promise<TurnSkills> {
    const { tools, skills } = await this.catalog(spaceId)
    const name = skillCommand.exec(text)?.[1]
    const skill = skills.find((s) => s.name === name)
    return {
      ...base,
      enabled: [...base.enabled, ...skills.map((s) => s.name)],
      pluginTools: tools,
      ...(skill ? { body: skill.source } : {}),
    }
  }

  async invoke(
    session: SpaceSession,
    tools: PluginTool[],
    request: PiPluginRequest,
    current: () => boolean,
    write = false,
    sessionId = ""
  ) {
    const selected = tools.find((t) => t.name === request.name)
    if (!selected || !current()) throw Error("Tool unavailable")
    const { plugin, hash, id } = selected
    const check = async () => {
      const binding = await this.store.binding(plugin, session.canonical.id)
      const grant = (await this.store.config()).spaces[session.canonical.id]
        ?.plugins[plugin]
      if (
        !binding?.enabled ||
        binding.hash !== hash ||
        grant?.agentApproval !== hash ||
        !current()
      )
        throw Error("Plugin changed or disabled")
    }
    await check()
    const pkg = await this.store.read(hash)
    const tool = pkg.manifest.agent?.tools?.find((t) => t.id === id)
    if (!tool || pkg.manifest.id !== plugin) throw Error("Unknown plugin tool")
    const input = request.input ?? ""
    if (typeof input !== "string" || input.length > 8192)
      throw Error("Invalid tool input")
    let file: JsonValue = null
    if (tool.extensions) {
      const path = request.path
      if (
        !path ||
        typeof path !== "string" ||
        !tool.extensions.includes(extname(path).toLowerCase()) ||
        !(await visibleAgentFiles(session)).some(
          (item) => item.kind === "file" && item.relativePath === path
        )
      )
        throw Error("File unavailable")
      const bytes = await session.readBinaryFile(path)
      file = {
        path,
        size: bytes.length,
        header: Array.from(bytes.subarray(0, 65536)),
      }
    } else if (request.path !== undefined) throw Error("No file access")
    await check()
    if (pkg.manifest.agent?.database) {
      const response = await this.db.execute(
        session,
        plugin,
        hash,
        "tool",
        { id, input, file, sessionId },
        (payload) =>
          runTool(this.binaryPath, pkg.modules[tool.entry]!, payload),
        current,
        write
      )
      return JSON.stringify(response)
    }
    const result = await runTool(this.binaryPath, pkg.modules[tool.entry]!, {
      id,
      input,
      file,
    })
    await check()
    return result
  }
}

// One short-lived QuickJS process, no network, storage, native or filesystem grants.
async function runTool(binaryPath: string, code: string, payload: JsonValue) {
  const dir = await mkdtemp(join(tmpdir(), "eidos-tool-"))
  try {
    const entry = join(dir, "tool.mjs")
    await writeFile(entry, code)
    let resolve!: (value: JsonValue | undefined) => void
    const promise = new Promise<JsonValue | undefined>((done) => {
      resolve = done
    })
    const worker = await startBackground({
      binaryPath,
      entry,
      limits: { memoryMb: 32, turnBudgetMs: 500, maxDurationMs: 5000 },
      onMessage: (message) => resolve(message),
      onExit: () => resolve(undefined),
    })
    try {
      await worker.postMessage(payload)
      const value = await promise
      if (value === undefined)
        throw Error("Plugin tool exited without a result")
      const result = JSON.stringify(value)
      if (Buffer.byteLength(result) > 65536)
        throw Error("Plugin result exceeds 64 KiB")
      return result
    } finally {
      await worker.stop()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
