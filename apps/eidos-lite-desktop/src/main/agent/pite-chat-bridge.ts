import type {
  Item,
  ItemDelta,
  MediaRef,
  ModelCapability,
  PiThinking,
  SpaceAccessMode,
  SpaceBinding,
  Thread,
  ThreadPermissions,
  Turn,
} from "@eidos.space/pite/client"
import { BrowserWindow } from "electron"
import type { PiEvent } from "../../shared/agent/pi"
import { IPC_CHANNELS } from "../../shared/contracts"
import type { EidosLiteMessageValues } from "../../shared/i18n"
import type { EidosHome } from "../eidos-home"
import type { EidosPublishEngine } from "../publish/publish-engine"
import { configurePiteBlobStore } from "../space/media-file-preview"
import type { SpaceSession } from "../space/space-session"
import type { WindowController } from "../window-controller"
import type { AgentSkills } from "./agent-skills"
import { createLiteApprovalHost } from "./hosts/lite-approval-host"
import { createLitePluginBuildHost } from "./hosts/lite-plugin-build-host"
import { createLiteSpaceHost } from "./hosts/lite-space-host"
import {
  closeSharedPiteDaemon,
  getSharedPiteDaemon,
  type PiteDaemon,
} from "./pite-daemon"
import type { AgentContributions } from "./plugins/agent-contributions"
import type { AsrService } from "./asr/asr-service"

export interface PiteChatBridgeDeps {
  controller: WindowController
  home: EidosHome
  skills: AgentSkills
  contributions: AgentContributions
  publishEngine: Pick<EidosPublishEngine, "remapBindings">
  asrService?: AsrService
  mainText: (message: string, values?: EidosLiteMessageValues) => string
  daemonOverride?: PiteDaemon
}

/**
 * Projects `@eidos.space/pite` streaming protocol events (`item/delta`,
 * `turn/completed`, etc.) onto Eidos Lite's renderer `PiEvent` contract.
 */
export function projectPiteNotificationToPiEvent(
  method: string,
  params: unknown,
  channel = 0
): PiEvent | null {
  if (method === "item/delta") {
    const delta = params as ItemDelta
    if (delta.kind === "text") {
      return { type: "delta", text: delta.delta, channel }
    }
    return null
  }
  if (method === "turn/completed") {
    const payload = params as { threadId: string; turn: Turn }
    if (payload.turn.status === "failed" && payload.turn.error) {
      return { type: "error", message: payload.turn.error, channel }
    }
    if (payload.turn.status === "interrupted") {
      return { type: "stopped", channel }
    }
    return null
  }
  if (method === "item/started" || method === "item/completed") {
    const payload = params as { threadId: string; item: Item }
    if (payload.item.type === "spaceToolCall") {
      return {
        type: "tool",
        activity: {
          id: payload.item.id,
          name: payload.item.tool,
          action: payload.item.action,
          target: payload.item.target,
          status:
            payload.item.status === "done"
              ? "done"
              : payload.item.status === "failed"
                ? "failed"
                : "running",
        },
        channel,
      }
    }
  }
  return null
}

/**
 * Bridges Eidos Lite Main process services onto the single shared `PiteDaemon`,
 * attaching `LiteSpaceHost`, `LiteApprovalHost`, and `LitePluginBuildHost`,
 * configuring `eidos-media://pite-blob/<blobId>`, and exposing typed
 * Space thread operations.
 */
export function createPiteChatBridge(deps: PiteChatBridgeDeps) {
  const daemon = deps.daemonOverride ?? getSharedPiteDaemon(deps.home)
  configurePiteBlobStore(deps.home.home)

  const findSessionBySpaceId = (spaceId: string): SpaceSession | undefined => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue
      const session = deps.controller.sessionFor(win.webContents)
      if (session?.canonical.id === spaceId) return session
    }
    return undefined
  }

  const findWindow = (): BrowserWindow | undefined =>
    BrowserWindow.getFocusedWindow() ??
    BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())

  const isEnabled = async () =>
    (await deps.controller.getPreferences()).builtInPlugins.agent

  daemon.attachHosts({
    space: createLiteSpaceHost({
      resolveSession: findSessionBySpaceId,
      blobStore: daemon.blobStore,
      skills: deps.skills,
      contributions: deps.contributions,
      publishEngine: deps.publishEngine,
      asrService: deps.asrService,
      onSpaceChanged: (spaceId, materializedPaths) => {
        const session = findSessionBySpaceId(spaceId)
        if (!session) return
        void session
          .snapshot()
          .then((snapshot) => {
            for (const win of BrowserWindow.getAllWindows()) {
              if (
                !win.isDestroyed() &&
                deps.controller.sessionFor(win.webContents) === session
              ) {
                win.webContents.send(IPC_CHANNELS.spaceChanged, {
                  ...snapshot,
                  materializedPaths,
                })
              }
            }
          })
          .catch(() => {})
      },
    }),
    approval: createLiteApprovalHost({
      resolveWindow: () => findWindow(),
      isEnabled,
      mainText: deps.mainText,
    }),
    pluginBuild: createLitePluginBuildHost({
      isEnabled,
    }),
  })

  return {
    daemon,
    createThread: (params: {
      title?: string
      space?: SpaceBinding
      permissions?: Partial<ThreadPermissions>
      model?: string
      thinking?: PiThinking
    }) => daemon.request<{ thread: Thread }>("thread/create", params),
    openThread: (threadId: string) =>
      daemon.request<{
        thread: Thread
        items: Item[]
        models: string[]
        capabilities: Record<string, ModelCapability>
      }>("thread/open", { threadId }),
    listThreads: (filter?: {
      spaceId?: string
      archived?: boolean
      query?: string
    }) => daemon.request<{ threads: Thread[] }>("thread/list", filter ?? {}),
    archiveThread: (threadId: string, archived = true) =>
      daemon.request<{ thread: Thread }>("thread/archive", {
        threadId,
        archived,
      }),
    deleteThread: (threadId: string) =>
      daemon.request<{ deleted: boolean }>("thread/delete", { threadId }),
    setPermissions: (params: { threadId: string; space?: SpaceAccessMode }) =>
      daemon.request<{ thread: Thread }>("thread/setPermissions", params),
    startTurn: (params: {
      threadId: string
      text: string
      model?: string
      thinking?: PiThinking
      media?: MediaRef[]
    }) => daemon.request<{ turn: Turn }>("turn/start", params),
    async close() {
      configurePiteBlobStore(null)
      if (!deps.daemonOverride) {
        await closeSharedPiteDaemon(deps.home)
      } else {
        await deps.daemonOverride.close()
      }
    },
  }
}
