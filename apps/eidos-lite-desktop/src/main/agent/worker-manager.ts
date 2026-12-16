import { activityStream } from "./activity-stream"
import { app, utilityProcess, type WebContents } from "electron"
import { fileURLToPath } from "node:url"
import { agentPaths, providerDirectories, type EidosHome } from "../eidos-home"
import { IPC_CHANNELS } from "../../shared/contracts"
import type { TurnOwner } from "./agent-turn"
import type { PiChangeSet } from "../../shared/agent/pi"
import type { PluginTool } from "../../shared/agent/agent-skills"
import type { AgentReads } from "./tools/agent-files"
import type { recordSelections } from "../../shared/agent/agent-references"
import { SessionRouter } from "./session-router"

export function forkProviderWorker(home: EidosHome) {
  const paths = agentPaths(home.home)
  return utilityProcess.fork(
    fileURLToPath(new URL("./pi-worker.js", import.meta.url)),
    [],
    {
      serviceName: "Pite",
      env: {
        ...process.env,
        EIDOS_HOME: home.home,
        PI_CODING_AGENT_DIR: paths.agent,
      },
      cwd: app.isPackaged ? process.resourcesPath : app.getAppPath(),
    }
  )
}
export function modelDirectories(home: EidosHome) {
  return providerDirectories(
    home,
    app.getPath("home"),
    process.env,
    app.isPackaged
  )
}
export function createWorkerManager(home: EidosHome) {
  const paths = agentPaths(home.home)
  const router = new SessionRouter()
  const agents = new Map<
    string,
    TurnOwner & {
      spaceId: string
      worker: Electron.UtilityProcess
      dispose: () => void
      restoringAccess?: boolean
      fullSessionId?: string
      clearingArchive?: boolean
      empty?: boolean
      historyOnly?: boolean
      replayChanges?: Map<string, PiChangeSet>
      historyCleanup?: ReturnType<typeof setTimeout>
      turn?: {
        stopped?: boolean
        pluginTools: PluginTool[]
        model: string
        delegated: boolean
        write: boolean
        selections: ReturnType<typeof recordSelections>
        reads: AgentReads
        dirty: Set<string>
        listed: Map<string, string>
      }
      allowPlugin: boolean
      skill?: string
      editSkills?: Map<string, string | undefined>
    }
  >()

  function start(
    sender: WebContents,
    channel: number,
    spaceId: string,
    cwd: string,
    storage: string,
    historyOnly: boolean,
    listen: (worker: Electron.UtilityProcess, dispose: () => void) => void
  ) {
    const id = sender.id + ":" + channel
    const worker = forkProviderWorker(home)
    const dispose = () => {
      if (agents.get(id)?.worker !== worker) return
      clearTimeout(agents.get(id)?.historyCleanup)
      router.end(agents.get(id)!)
      agents.delete(id)
      activityStream(sender.id, spaceId).update(channel, null)
      sender.off("destroyed", dispose)
      sender.off("render-process-gone", dispose)
      worker.kill()
    }
    sender.once("destroyed", dispose)
    sender.once("render-process-gone", dispose)
    const agent = {
      spaceId,
      worker,
      dispose,
      historyOnly,
      allowPlugin: false,
    }
    agents.set(id, agent)

    listen(worker, dispose)
    worker.once("exit", () => {
      const owner = agents.get(id)
      if (owner?.worker !== worker) return
      router.end(owner)
      agents.delete(id)
      activityStream(sender.id, spaceId).update(channel, null)
      sender.off("destroyed", dispose)
      sender.off("render-process-gone", dispose)
      if (owner.clearingArchive && !sender.isDestroyed())
        sender.send(IPC_CHANNELS.piEvent, spaceId, {
          type: "archive-result",
          deleted: [],
          failed: true,
          channel,
        })
      if (!sender.isDestroyed())
        sender.send(IPC_CHANNELS.piEvent, spaceId, {
          type: "error",
          message: "Pite process exited",
          exited: true,
          channel,
        })
    })
    worker.postMessage({
      cwd,
      storage,
      home: home.home,
      agentDir: paths.agent,
      providerDirs: modelDirectories(home),
    })

    return agent
  }
  function release(ownerId: number) {
    for (const [key, agent] of agents)
      if (key.startsWith(ownerId + ":")) agent.dispose()
  }
  function stopAll() {
    for (const agent of agents.values()) agent.dispose()
  }
  return { agents, router, start, release, stopAll }
}
