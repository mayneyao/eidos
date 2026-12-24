import { EventEmitter } from "node:events"
import { app, type WebContents } from "electron"
import type { recordSelections } from "../../shared/agent/agent-references"
import type { PluginTool } from "../../shared/agent/agent-skills"
import type { PiChangeSet } from "../../shared/agent/pi"
import { IPC_CHANNELS } from "../../shared/contracts"
import { agentPaths, providerDirectories, type EidosHome } from "../eidos-home"
import { piteBlobPreviewUrl } from "../space/media-file-preview"
import { activityStream } from "./activity-stream"
import type { TurnOwner } from "./agent-turn"
import { getSharedPiteDaemon, type PiteDaemon } from "./pite-daemon"
import { SessionRouter } from "./session-router"
import type { AgentReads } from "./tools/agent-files"

export interface AgentChannelPort extends EventEmitter {
  postMessage(data: unknown): void
  kill(): void
}

export function modelDirectories(home: EidosHome) {
  return providerDirectories(
    home,
    app.getPath("home"),
    process.env,
    app.isPackaged
  )
}

/**
 * Virtual channel port multiplexed over the single shared `PiteDaemon`
 * (`pite-worker.js`). Replaces per-tab `UtilityProcess` forks while keeping
 * strict FIFO message ordering, per-channel disposal, and unexpected-exit
 * propagation.
 */
class MultiplexedChannelPort extends EventEmitter implements AgentChannelPort {
  private closed = false
  private started = false
  private queue: Promise<void> = Promise.resolve()
  private unsubEvent: () => void
  private unsubMessage: () => void
  private unsubExit: () => void

  constructor(
    private readonly daemon: PiteDaemon,
    private readonly channelKey: string
  ) {
    super()
    const forward = (raw: unknown) => {
      if (this.closed || !raw || typeof raw !== "object") return
      const msg = raw as { channelKey?: string; payload?: unknown }
      if (msg.channelKey !== this.channelKey) return
      const payload = msg.payload
      const image = payload as
        | { type?: unknown; blobId?: unknown }
        | null
        | undefined
      if (
        image &&
        typeof image === "object" &&
        image.type === "session-image" &&
        typeof image.blobId === "string"
      ) {
        const blobId = image.blobId
        this.emit("message", {
          ...(image as Record<string, unknown>),
          blobUrl: piteBlobPreviewUrl(blobId),
        })
        return
      }
      this.emit("message", payload)
    }
    this.unsubEvent = daemon.onNotification("lite/channel.event", forward)
    this.unsubMessage = daemon.onNotification("lite/channel.message", forward)
    this.unsubExit = daemon.onExit(() => {
      if (this.closed) return
      this.cleanupListeners()
      this.emit("exit", 1)
    })
  }

  private cleanupListeners(): void {
    this.closed = true
    this.unsubEvent()
    this.unsubMessage()
    this.unsubExit()
  }

  postMessage(data: unknown): void {
    if (this.closed) return
    const isStart =
      !this.started &&
      !!data &&
      typeof data === "object" &&
      "cwd" in data &&
      "storage" in data
    if (isStart) {
      this.started = true
      const init = data as {
        cwd: string
        storage: string
        home?: string
        agentDir?: string
        providerDirs?: string[]
      }
      this.queue = this.queue
        .then(async () => {
          if (this.closed) return
          await this.daemon.request("lite/channel.start", {
            channelKey: this.channelKey,
            cwd: init.cwd,
            storage: init.storage,
            home: init.home,
            agentDir: init.agentDir,
            providerDirs: init.providerDirs,
          })
        })
        .catch(() => {
          if (!this.closed) {
            this.cleanupListeners()
            this.emit("exit", 1)
          }
        })
      return
    }
    this.queue = this.queue
      .then(async () => {
        if (this.closed) return
        await this.daemon.request("lite/channel.post", {
          channelKey: this.channelKey,
          payload: data,
        })
      })
      .catch(() => {
        if (!this.closed) {
          this.cleanupListeners()
          this.emit("exit", 1)
        }
      })
  }

  kill(): void {
    if (this.closed) return
    const wasStarted = this.started
    this.cleanupListeners()
    if (!wasStarted || !(this.daemon.isReady?.() ?? true)) return
    void this.daemon
      .request("lite/channel.dispose", { channelKey: this.channelKey })
      .catch(() => {})
  }
}

export function createWorkerManager(
  home: EidosHome,
  daemonOverride?: PiteDaemon
) {
  const daemon = daemonOverride ?? getSharedPiteDaemon(home)
  const paths = agentPaths(home.home)
  const router = new SessionRouter()
  let channelSeq = 0
  const agents = new Map<
    string,
    TurnOwner & {
      spaceId: string
      worker: AgentChannelPort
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
    listen: (worker: AgentChannelPort, dispose: () => void) => void
  ) {
    const id = sender.id + ":" + channel
    const channelKey = `${id}:${++channelSeq}`
    const worker: AgentChannelPort = new MultiplexedChannelPort(
      daemon,
      channelKey
    )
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
      clearTimeout(owner.historyCleanup)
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
