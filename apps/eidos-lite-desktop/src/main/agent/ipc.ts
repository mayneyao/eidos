import type {
  AsrLiveStartRequest,
  ImageRecordTarget,
} from "../../shared/agent/contracts"
import type { PiImage } from "../../shared/agent/pi"
import { saveGeneratedImage } from "./generated-image"
import { activityStream } from "./activity-stream"
import { SessionAccess } from "./session-access"
import { registerProviderSettings } from "./provider-settings"
import { AgentInputError } from "./tools/agent-eidos"
import type { EidosChangeRequest } from "../../shared/agent/pi-eidos"
import {
  validPiCommand,
  pluginActive,
  type SpaceAccess,
  type PiCommand,
  type PiEvent,
  type PiSpaceRequest,
  type PiChangeHistory,
  type PiSaveImageRequest,
  type PiOrganizeRequest,
  type PiWriteRequest,
  type PiBuildRequest,
  type PiPluginRequest,
  type PiXmetaMutateRequest,
  type PiXmetaQueryRequest,
  type PiTranscribeRequest,
} from "../../shared/agent/pi"
import { compileDraft } from "./plugins/agent-plugin"
import { AgentSkills } from "./agent-skills"
import { AgentExtensions } from "./agent-extensions"
import type { ExtensionAction } from "../../shared/agent/pi-extensions"
import { prepareAgentSend } from "./agent-turn"

import type { SessionRequest } from "../../shared/agent/pi"
import type { SkillChange } from "../../shared/agent/agent-skills"
import {
  readAgentSpace,
  organizeAgentFiles,
  writeAgentFile,
} from "./tools/agent-files"
import {
  agentXmetaErrorMessage,
  mutateAgentFileMeta,
  queryAgentFileMeta,
} from "./tools/agent-xmeta"
import { recordSelections } from "../../shared/agent/agent-references"
import { agentChangeSet } from "./tools/agent-change-set"

import { app, BrowserWindow, dialog, ipcMain, shell } from "electron"
import fs from "node:fs/promises"
import path from "node:path"
import type { WindowController } from "../window-controller"
import { IPC_CHANNELS } from "../../shared/contracts"
import type { EidosLiteMessageValues } from "../../shared/i18n"
import type { EidosPublishEngine } from "../publish/publish-engine"
import { agentPaths, type EidosHome } from "../eidos-home"
import type { AgentContributions } from "./plugins/agent-contributions"
import { createWorkerManager } from "./worker-manager"
import { createPiteChatBridge } from "./pite-chat-bridge"
import { configurePiteBlobStore } from "../space/media-file-preview"
import { stopSharedPiteDaemon } from "./pite-daemon"
import { createAsrService, type AsrService } from "./asr/asr-service"
export function registerAgentIpc(
  controller: WindowController,
  home: EidosHome,
  contributions: AgentContributions,
  publishEngine: Pick<EidosPublishEngine, "remapBindings">,
  mainText: (message: string, values?: EidosLiteMessageValues) => string,
  providedAsrService?: AsrService
) {
  const paths = agentPaths(home.home)
  const permissions = new Map<string, SessionAccess>()
  const xmetaReadsByTurn = new WeakMap<object, Set<string>>()
  function accessFor(spaceId: string) {
    let access = permissions.get(spaceId)
    if (!access) {
      access = new SessionAccess(
        path.join(
          app.getPath("userData"),
          "agent-access",
          encodeURIComponent(spaceId) + ".json"
        )
      )
      permissions.set(spaceId, access)
    }
    return access
  }
  function watchExtensions() {
    void extensions
      .start()
      .catch((error) => console.warn("Pi extension watcher", error))
  }
  const manager = createWorkerManager(home)
  const cancelSettings = registerProviderSettings(controller, home)
  const { agents, router } = manager
  if (controller.background)
    controller.background.hasTurn = (ownerId) => {
      for (const [id, agent] of agents)
        if ((agent.turn || agent.pending) && id.startsWith(ownerId + ":"))
          return true
      return false
    }
  ipcMain.handle(
    IPC_CHANNELS.piSetAccess,
    async (
      { sender },
      spaceId: string,
      channel: number,
      sessionId: string,
      mode: SpaceAccess
    ) => {
      const id = sender.id + ":" + channel
      const agent = agents.get(id)
      const session = controller.requireSession(sender)
      if (
        !agent ||
        !sessionId ||
        agent.spaceId !== spaceId ||
        session.canonical.id !== spaceId ||
        agent.sessionId !== sessionId
      )
        return false
      agent.fullSessionId = undefined
      agent.worker.postMessage({ type: "extensions-revoke" })
      const permissions = accessFor(spaceId)
      if (mode === "read" || mode === "write") {
        if (mode === "write" && session.readOnly) return false
        await permissions.remember(sessionId, mode)
        return true
      }
      if (mode !== "full") return false
      const parent = BrowserWindow.fromWebContents(sender)
      if (
        !parent ||
        session.readOnly ||
        !(await controller.getPreferences()).builtInPlugins.agent
      )
        return false
      const result = await dialog.showMessageBox(parent, {
        type: "warning",
        message: mainText(
          "Allow full access for this and new chats in this Space?"
        ),
        detail: mainText(
          "Extensions and commands can access the network and files outside this Space. This device remembers your choice after restart. Choose Workspace or Read-only to change the default for new chats."
        ),
        buttons: [mainText("Cancel"), mainText("Full access")],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (
        result.response !== 1 ||
        sender.isDestroyed() ||
        agents.get(id) !== agent ||
        agent.sessionId !== sessionId ||
        controller.requireSession(sender) !== session ||
        session.readOnly
      )
        return false
      await permissions.remember(sessionId, "full")
      if (
        agents.get(id) !== agent ||
        agent.sessionId !== sessionId ||
        session.readOnly
      )
        return false
      agent.fullSessionId = sessionId
      watchExtensions()
      return true
    }
  )
  const extensions = new AgentExtensions(
    paths.agent,
    (dir) => shell.openPath(dir),
    () => {
      for (const agent of agents.values()) {
        if (
          agent.fullSessionId &&
          agent.sessionId === agent.fullSessionId &&
          !agent.turn?.delegated
        )
          agent.worker.postMessage({
            type: "extensions-reload",
            sessionId: agent.fullSessionId,
          })
      }
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.piExtensions,
    async ({ sender }, action?: ExtensionAction) => {
      const parent = BrowserWindow.fromWebContents(sender)
      if (!parent || !(await controller.getPreferences()).builtInPlugins.agent)
        throw Error("Pite is disabled")
      return extensions.list(action, async (name) => {
        if (sender.isDestroyed() || parent.isDestroyed()) return false
        const result = await dialog.showMessageBox(parent, {
          type: "warning",
          message: mainText("Trust and enable {name}?", { name }),
          detail: mainText(
            "This extension and its dependencies can read conversations, access files and run commands with your system permissions in any Space. Only trust code you have reviewed."
          ),
          buttons: [mainText("Cancel"), mainText("Trust and enable")],
          cancelId: 0,
          defaultId: 0,
          noLink: true,
        })
        return (
          result.response === 1 &&
          !sender.isDestroyed() &&
          (await controller.getPreferences()).builtInPlugins.agent
        )
      })
    }
  )
  const skills = new AgentSkills(
    paths.preferences,
    paths.skills,
    (file) => shell.trashItem(file),
    home.source === "default"
      ? path.join(app.getPath("home"), ".agents", "skills")
      : undefined
  )
  const asrService =
    providedAsrService ??
    createAsrService({
      home,
      onProgress: (progress) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send(IPC_CHANNELS.piAsrProgress, progress)
          }
        }
      },
    })
  const asrCleanupListeners = new WeakSet<Electron.WebContents>()
  const piteBridge = createPiteChatBridge({
    controller,
    home,
    skills,
    contributions,
    publishEngine,
    asrService,
    mainText,
  })
  ipcMain.handle(IPC_CHANNELS.piAsrStatus, () => asrService.getStatus())
  ipcMain.handle(
    IPC_CHANNELS.piAsrSetLanguage,
    (_event, language: string | null) => asrService.setDefaultLanguage(language)
  )
  ipcMain.handle(IPC_CHANNELS.piAsrDownload, (_event, language: string) =>
    asrService.downloadLanguage(language)
  )
  ipcMain.handle(IPC_CHANNELS.piAsrRemovePack, (_event, packId: string) =>
    asrService.removePack(packId)
  )
  ipcMain.handle(
    IPC_CHANNELS.piAsrSessionStart,
    async (event, req: AsrLiveStartRequest) => {
      const sender = event.sender
      if (!asrCleanupListeners.has(sender)) {
        asrCleanupListeners.add(sender)
        sender.once("destroyed", () => {
          asrService.cleanupForWebContents(sender.id)
        })
      }
      return asrService.startLiveSession(req ?? {}, sender.id)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.piAsrSessionPush,
    (_event, sessionId: string, pcm: Float32Array | Uint8Array | ArrayBuffer) =>
      asrService.pushLiveAudio(sessionId, pcm)
  )
  ipcMain.handle(IPC_CHANNELS.piAsrSessionFinish, (_event, sessionId: string) =>
    asrService.finishLiveSession(sessionId)
  )
  ipcMain.handle(
    IPC_CHANNELS.piAsrSessionCancel,
    (_event, sessionId: string) => {
      asrService.cancelLiveSession(sessionId)
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.piSkills,
    async ({ sender }, change?: SkillChange, includeSource = false) => {
      if (!(await controller.getPreferences()).builtInPlugins.agent)
        throw Error("Pite is disabled")
      const session = controller.sessionFor(sender)
      const items = await skills.list(
        change,
        session
          ? { ...session.canonical, readOnly: session.readOnly }
          : undefined
      )
      if (session)
        items.push(
          ...(await contributions.catalog(session.canonical.id)).skills
        )
      if (controller.sessionFor(sender) !== session)
        throw Error("Space changed")
      if (change)
        for (const win of BrowserWindow.getAllWindows())
          if (
            !change.spaceId ||
            controller.sessionFor(win.webContents) === session
          )
            win.webContents.send(IPC_CHANNELS.piSkillsChanged)
      return change || includeSource
        ? items
        : items.map(({ name, description, enabled }) => ({
            name,
            description,
            enabled,
          }))
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.piChangeSet,
    async ({ sender }, spaceId: string, id: string, undo = false) => {
      const session = controller.requireSession(sender)
      if (
        session.canonical.id !== spaceId ||
        typeof id !== "string" ||
        typeof undo !== "boolean" ||
        !(await controller.getPreferences()).builtInPlugins.agent
      )
        throw Error("Change unavailable")
      const allowed = () =>
        !sender.isDestroyed() && controller.requireSession(sender) === session
      const change = await agentChangeSet(session, id, undo, allowed)
      if (!undo && !change && allowed()) {
        for (const [key, owner] of agents) {
          if (owner.spaceId !== spaceId || !key.startsWith(sender.id + ":"))
            continue
          const recorded = owner.replayChanges?.get(id)
          if (recorded) return recorded
        }
      }
      if (undo && change?.status === "undone" && allowed()) {
        sender.send(IPC_CHANNELS.spaceChanged, {
          ...(await session.snapshot()),
          materializedPaths: [change.path],
        })
      }
      return change
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.saveGeneratedImage,
    async (
      event,
      spaceId: string,
      image: PiImage,
      target?: ImageRecordTarget
    ) => {
      if (!(await controller.getPreferences()).builtInPlugins.agent)
        throw Error("Pite is disabled")
      const session = controller.requireSession(event.sender)
      const name = await saveGeneratedImage(session, spaceId, image, target)
      const savedPath = target
        ? session.relativePathForRuntime(target.sessionId)
        : name
      if (savedPath) {
        // A failed UI refresh must not make the user repeat a completed save.
        void session
          .snapshot()
          .then((snapshot) => {
            if (
              !event.sender.isDestroyed() &&
              controller.sessionFor(event.sender) === session
            )
              event.sender.send(IPC_CHANNELS.spaceChanged, {
                ...snapshot,
                materializedPaths: [savedPath],
              })
          })
          .catch(() => {})
      }
      return name
    }
  )
  ipcMain.handle(
    IPC_CHANNELS.piCommand,
    async (event, spaceId: string, command: PiCommand) => {
      const sender = event.sender
      if (!validPiCommand(command)) throw new Error("Invalid agent command")
      const channel = command.channel ?? 0
      const id = sender.id + ":" + channel
      if (command.type === "dispose") {
        const agent = agents.get(id)
        if (agent?.spaceId === spaceId) agent.dispose()
        return
      }
      const delegated = command.type === "accept"
      const activeSpace = controller.requireSession(sender)
      const { canonical } = activeSpace
      if (spaceId !== canonical.id) throw new Error("Space changed")
      const owner = agents.get(id)
      if (command.type === "session-image") {
        if (owner?.spaceId !== spaceId || owner.sessionId !== command.sessionId)
          throw Error("Session changed")
        owner.worker.postMessage(command)
        return
      }
      if (owner?.spaceId === spaceId && owner.pending) {
        if (command.type === "stop") {
          owner.pending = undefined
          sender.send(IPC_CHANNELS.piEvent, spaceId, {
            type: "stopped",
            beforeStart: true,
            channel,
          })
          return
        }
        if (command.type === "drafts") {
          owner.pending.dirtyPaths = command.paths
          return
        }
        if (command.type !== "history") throw Error("Pite is busy")
      }
      let turnSkills
      if (command.type === "send") {
        if (!owner || owner.spaceId !== spaceId)
          throw Error("Session changed. Reopen the conversation.")
        if (owner.turn) throw Error("Pite is busy")
        const { text } = command
        const activeSkill = command.editEntryId
          ? owner.editSkills?.get(command.editEntryId)
          : owner.skill
        const prepared = await prepareAgentSend(
          owner,
          command,
          () => agents.get(id) === owner && !sender.isDestroyed(),
          async () => {
            const preparedSkills = await contributions.forTurn(
              spaceId,
              text,
              await skills.forTurn(
                text,
                { ...canonical, readOnly: activeSpace.readOnly },
                activeSkill
              )
            )
            const tools = preparedSkills.pluginTools ?? []
            if (tools.some((t) => t.databaseHandler) && !text.startsWith("/")) {
              const pending = owner.pending
              const current = () =>
                !!pending &&
                owner.pending === pending &&
                agents.get(id) === owner &&
                !sender.isDestroyed() &&
                controller.sessionFor(sender) === activeSpace
              preparedSkills.contextData = await Promise.race([
                contributions.lifecycle(
                  activeSpace,
                  tools,
                  "context",
                  { input: text.slice(0, 8192) },
                  current
                ),
                new Promise<string>((resolve) =>
                  setTimeout(() => resolve(""), 1500)
                ),
              ])
            }
            return preparedSkills
          },
          async () => (await controller.getPreferences()).builtInPlugins.agent
        )
        if (!prepared || agents.get(id) !== owner) return
        command = prepared.command
        turnSkills = prepared.skills
      } else {
        if (!(await controller.getPreferences()).builtInPlugins.agent)
          throw Error("Pite is disabled")
        if (delegated) turnSkills = { enabled: [] as string[], delegated: true }
      }
      const accessStore = accessFor(spaceId)
      if (command.type === "open" || command.type === "start" || !owner)
        await accessStore.ready()
      if (controller.sessionFor(sender) !== activeSpace)
        throw new Error("Space changed")
      let agent = agents.get(id)
      if (command.type === "decline")
        return router.decline(command.token, sender.id, spaceId)
      if (command.type === "accept") {
        if (!agent || agent.spaceId !== spaceId || agent.turn || agent.pending)
          throw Error("Session unavailable")
        command = router.accept(
          command.token,
          agent,
          sender.id,
          spaceId,
          agent.sessionId,
          !!agent.empty
        )
      }
      if (command.type === "delete-archived") {
        const parent = BrowserWindow.fromWebContents(sender)
        if (!parent || !agent || agent.spaceId !== spaceId)
          throw Error("No active agent")
        const confirmation = await dialog.showMessageBox(parent, {
          type: "warning",
          message: mainText(
            "Permanently delete all archived sessions ({count})?",
            { count: command.ids.length }
          ),
          detail: mainText(
            "Chat history and bookmarks in {space} will be deleted. Space files are kept. This cannot be undone.",
            { space: canonical.name }
          ),
          buttons: [mainText("Cancel"), mainText("Delete permanently")],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })
        if (
          sender.isDestroyed() ||
          agents.get(id) !== agent ||
          controller.requireSession(sender) !== activeSpace
        )
          throw Error("Space changed")
        if (confirmation.response !== 1) {
          sender.send(IPC_CHANNELS.piEvent, spaceId, {
            type: "archive-result",
            deleted: [],
            failed: false,
            channel,
          })
          return
        }
        const requested = new Set(command.ids)
        for (const other of agents.values()) {
          if (
            other.spaceId === spaceId &&
            other.turn &&
            other.sessionId &&
            requested.has(other.sessionId)
          )
            throw Error("Session busy")
        }
        agent.worker.postMessage(command)
        agent.clearingArchive = true
        return
      }
      if (command.type === "steer") {
        if (agent?.spaceId !== spaceId || !agent.turn)
          throw Error("No active turn")
        agent.worker.postMessage(command)
        return
      }
      if (command.type === "drafts") {
        if (agent?.spaceId === spaceId && agent.turn)
          agent.turn.dirty = new Set(command.paths)
        return
      }
      if (
        command.type === "send" &&
        (command.access === "write" || command.access === "full") &&
        activeSpace.readOnly
      )
        throw Error("Space is read-only")
      if (
        command.type === "send" &&
        command.access === "full" &&
        (!agent ||
          agent.spaceId !== spaceId ||
          !agent.fullSessionId ||
          agent.fullSessionId !== agent.sessionId ||
          agent.fullSessionId !== command.fullSessionId)
      )
        throw Error("Full access not granted")
      if (
        (agent?.turn || agent?.pending) &&
        command.type !== "stop" &&
        command.type !== "history"
      )
        throw Error("Pite is busy")
      if (agent && agent.spaceId !== spaceId) {
        agent.dispose()
        agent = undefined
      }
      const storage = paths.sessions(spaceId)
      if (!agent && command.type === "history") {
        try {
          await fs.access(storage)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
          sender.send(IPC_CHANNELS.piEvent, spaceId, {
            type: "history",
            query: command.query,
            history: [],
            channel,
          })
          return
        }
        if (
          sender.isDestroyed() ||
          controller.requireSession(sender) !== activeSpace ||
          !(await controller.getPreferences()).builtInPlugins.agent
        )
          return
        agent = agents.get(id)
        if (agent && agent.spaceId !== spaceId) return
      }
      if (!agent) {
        agent = manager.start(
          sender,
          channel,
          spaceId,
          canonical.root,
          storage,
          command.type === "history",
          (worker, dispose) => {
            worker.on(
              "message",
              (
                data:
                  | PiEvent
                  | SessionRequest
                  | PiSpaceRequest
                  | PiChangeHistory
                  | PiSaveImageRequest
                  | PiOrganizeRequest
                  | PiBuildRequest
                  | PiPluginRequest
                  | PiWriteRequest
                  | PiXmetaQueryRequest
                  | PiXmetaMutateRequest
                  | PiTranscribeRequest
                  | EidosChangeRequest
              ) => {
                const owner = agents.get(id)
                if (owner?.worker !== worker || sender.isDestroyed()) return
                if (data.type === "change-history") {
                  owner.replayChanges = new Map(data.entries)
                  return
                }
                if (data.type === "session-request") {
                  const reply = (result: string) => {
                    if (agents.get(id) === owner)
                      worker.postMessage({
                        type: "space-result",
                        id: data.id,
                        result,
                      })
                  }
                  if (!owner.sessionId || !owner.turn || owner.turn.delegated)
                    return reply("Session unavailable")
                  try {
                    if (controller.requireSession(sender) !== activeSpace)
                      return reply("Session unavailable")
                  } catch {
                    return reply("Session unavailable")
                  }
                  if (
                    data.target &&
                    [...agents].some(
                      ([key, a]) =>
                        !key.startsWith(sender.id + ":") &&
                        a.spaceId === spaceId &&
                        a.sessionId === data.target &&
                        a.turn
                    )
                  )
                    return reply("Session busy")
                  router.request(
                    owner,
                    spaceId,
                    sender.id,
                    owner.sessionId,
                    owner.turn.model,
                    data,
                    (event) => {
                      if (!sender.isDestroyed())
                        sender.send(IPC_CHANNELS.piEvent, spaceId, {
                          ...event,
                          channel,
                        })
                    },
                    reply
                  )
                  return
                }
                if (data.type === "plugin-tool") {
                  const turn = owner.turn
                  const current = () =>
                    !!turn &&
                    !turn.delegated &&
                    turn === owner.turn &&
                    agents.get(id) === owner &&
                    controller.sessionFor(sender) === activeSpace
                  const reply = (result: string) => {
                    if (agents.get(id) === owner)
                      worker.postMessage({
                        type: "space-result",
                        id: data.id,
                        result: current() ? result : "Access disabled",
                      })
                  }
                  void contributions
                    .invoke(
                      activeSpace,
                      turn?.pluginTools ?? [],
                      data,
                      current,
                      turn?.write,
                      owner.sessionId ?? ""
                    )
                    .then(reply, () =>
                      reply("Plugin tool unavailable or failed")
                    )
                  return
                }
                if (data.type === "build-plugin") {
                  const reply = (result: string) => {
                    if (agents.get(id) === owner)
                      worker.postMessage({
                        type: "space-result",
                        id: data.id,
                        result,
                      })
                  }
                  if (!owner.allowPlugin) return reply("Plugin mode disabled")
                  void compileDraft(data.draft).then(
                    () => reply("ok"),
                    (error) =>
                      reply(
                        String(error)
                          .replaceAll(app.getPath("temp"), "")
                          .replaceAll(app.getAppPath(), "")
                          .slice(0, 1500)
                      )
                  )
                  return
                }
                if (data.type === "space-transcribe") {
                  const turn = owner.turn
                  const reply = (result: string) => {
                    if (agents.get(id) === owner)
                      worker.postMessage({
                        type: "space-result",
                        id: data.id,
                        result:
                          turn && turn === owner.turn
                            ? result
                            : "Access disabled",
                      })
                  }
                  if (!turn)
                    return reply("PERMISSION_DENIED: Space read disabled")
                  const sessionReady = () => {
                    try {
                      return controller.requireSession(sender) === activeSpace
                    } catch {
                      return false
                    }
                  }
                  if (!sessionReady()) return reply("Access disabled")
                  void asrService
                    .transcribeSpaceAudio(activeSpace, {
                      path: data.path,
                      language: data.language,
                      includeTimestamps: data.includeTimestamps,
                      contextPhrases: data.contextPhrases,
                    })
                    .then((result) => reply(JSON.stringify(result)))
                    .catch((error) =>
                      reply(
                        error instanceof Error ? error.message : String(error)
                      )
                    )
                  return
                }
                if (
                  data.type === "xmeta-query" ||
                  data.type === "xmeta-mutate"
                ) {
                  const turn = owner.turn
                  const reply = (result: string) => {
                    if (agents.get(id) === owner)
                      worker.postMessage({
                        type: "space-result",
                        id: data.id,
                        result:
                          turn && turn === owner.turn
                            ? result
                            : "Access disabled",
                      })
                  }
                  if (!turn || (turn.delegated && data.type !== "xmeta-query"))
                    return reply(
                      data.type === "xmeta-query"
                        ? "PERMISSION_DENIED: Space read disabled"
                        : "PERMISSION_DENIED: Space write access required"
                    )
                  const sessionReady = () => {
                    try {
                      return controller.requireSession(sender) === activeSpace
                    } catch {
                      return false
                    }
                  }
                  if (!sessionReady()) return reply("Access disabled")
                  const queried = () => {
                    let set = xmetaReadsByTurn.get(turn)
                    if (!set) {
                      set = new Set<string>()
                      xmetaReadsByTurn.set(turn, set)
                    }
                    return set
                  }
                  if (data.type === "xmeta-query") {
                    const queryWritable =
                      turn.write &&
                      !turn.delegated &&
                      !data.inspectionOnly &&
                      !activeSpace.readOnly
                    void queryAgentFileMeta(
                      activeSpace,
                      data,
                      () =>
                        agents.get(id) === owner &&
                        owner.turn === turn &&
                        sessionReady(),
                      queryWritable
                    )
                      .then((result) => {
                        if (
                          agents.get(id) === owner &&
                          owner.turn === turn &&
                          !data.inspectionOnly &&
                          result.path !== undefined &&
                          sessionReady()
                        )
                          queried().add(result.path)
                        reply(JSON.stringify(result))
                      })
                      .catch((error) => reply(agentXmetaErrorMessage(error)))
                    return
                  }
                  if (!turn.write || turn.delegated || activeSpace.readOnly)
                    return reply(
                      "PERMISSION_DENIED: Space write access required"
                    )
                  void mutateAgentFileMeta(
                    activeSpace,
                    data,
                    queried(),
                    () =>
                      agents.get(id) === owner &&
                      owner.turn === turn &&
                      turn.write &&
                      !turn.delegated &&
                      sessionReady()
                  )
                    .then(
                      async (result) => {
                        reply(JSON.stringify(result))
                        if (
                          agents.get(id) !== owner ||
                          sender.isDestroyed() ||
                          !sessionReady()
                        )
                          return
                        const snapshot = await activeSpace.snapshot()
                        if (
                          agents.get(id) === owner &&
                          owner.turn === turn &&
                          !sender.isDestroyed() &&
                          controller.sessionFor(sender) === activeSpace
                        )
                          sender.send(IPC_CHANNELS.spaceChanged, {
                            ...snapshot,
                            materializedPaths: [result.path],
                          })
                      },
                      (error) => reply(agentXmetaErrorMessage(error))
                    )
                    .catch((error) => reply(agentXmetaErrorMessage(error)))
                  return
                }
                if (
                  data.type === "space-read" ||
                  data.type === "save-image" ||
                  data.type === "space-organize" ||
                  data.type === "space-write" ||
                  data.type === "eidos-write"
                ) {
                  const turn = owner.turn
                  const reply = (result: string) => {
                    if (agents.get(id) === owner)
                      worker.postMessage({
                        type: "space-result",
                        id: data.id,
                        result:
                          turn && turn === owner.turn
                            ? result
                            : "Access disabled",
                      })
                  }
                  if (!turn) return reply("Access disabled")
                  if (data.type === "save-image") {
                    if (
                      !turn.write ||
                      turn.delegated ||
                      controller.sessionFor(sender) !== activeSpace
                    )
                      return reply("Access disabled")
                    void saveGeneratedImage(activeSpace, spaceId, data.image)
                      .then(
                        async (savedPath) => {
                          reply(savedPath)
                          if (
                            agents.get(id) !== owner ||
                            sender.isDestroyed() ||
                            controller.sessionFor(sender) !== activeSpace
                          )
                            return
                          const snapshot = await activeSpace.snapshot()
                          if (
                            agents.get(id) === owner &&
                            !sender.isDestroyed() &&
                            controller.sessionFor(sender) === activeSpace
                          )
                            sender.send(IPC_CHANNELS.spaceChanged, {
                              ...snapshot,
                              materializedPaths: [savedPath],
                            })
                        },
                        () => reply("Could not save image")
                      )
                      .catch(() => {})
                    return
                  }
                  if (data.type === "space-organize") {
                    void organizeAgentFiles(
                      activeSpace,
                      spaceId,
                      data,
                      turn.listed,
                      () =>
                        agents.get(id) === owner &&
                        owner.turn === turn &&
                        turn.write &&
                        controller.requireSession(sender) === activeSpace &&
                        data.paths.every(
                          (source) =>
                            !turn.dirty.has(source) &&
                            !turn.dirty.has(
                              data.action === "rename"
                                ? path.posix.join(
                                    path.posix.dirname(source),
                                    data.folder
                                  )
                                : data.folder +
                                    "/" +
                                    path.posix.basename(source)
                            )
                        ),
                      (absolute) => shell.trashItem(absolute)
                    ).then(
                      (result) => {
                        for (const move of result.moves) {
                          turn.reads.delete(move.source)
                          try {
                            publishEngine.remapBindings(
                              activeSpace,
                              move.source,
                              move.relativePath
                            )
                          } catch (error) {
                            console.warn(
                              "Could not remap Publication bindings after move",
                              error
                            )
                          }
                        }
                        reply(JSON.stringify(result))
                      },
                      (error) =>
                        reply(
                          error instanceof AgentInputError
                            ? error.message
                            : "File operation unavailable. Check permissions, unsaved drafts and paths, then list files again."
                        )
                    )
                    return
                  }
                  if (data.type !== "space-read") {
                    const allowed = () =>
                      agents.get(id) === owner &&
                      owner.turn === turn &&
                      turn.write &&
                      controller.requireSession(sender) === activeSpace
                    void writeAgentFile(
                      activeSpace,
                      spaceId,
                      data,
                      turn.reads,
                      allowed,
                      () => turn.dirty.has(data.path),
                      async ({ path, table, field, from, to, impact }) => {
                        const parent = BrowserWindow.fromWebContents(sender)
                        if (!parent || !allowed()) return false
                        const { response } = await dialog.showMessageBox(
                          parent,
                          {
                            type: "warning",
                            message: mainText(
                              "Convert field? Some values may be lost."
                            ),
                            detail: [
                              path,
                              table +
                                " · " +
                                field +
                                " (" +
                                from +
                                " → " +
                                to +
                                ")",
                              mainText("Affected rows: {count}", {
                                count: impact.affectedRows,
                              }),
                              ...impact.valueChanges.map(
                                (v) => v.code + " · " + v.rows
                              ),
                              ...impact.warnings.map(
                                (w) => w.message || w.code
                              ),
                            ]
                              .join("\n")
                              .slice(0, 1600),
                            buttons: [mainText("Cancel"), mainText("Convert")],
                            defaultId: 0,
                            cancelId: 0,
                            noLink: true,
                          }
                        )
                        return response === 1
                      }
                    )
                      .then(
                        async (receipt) => {
                          reply(receipt ?? "Saved")
                          if (receipt && JSON.parse(receipt).preview) return
                          if (agents.get(id) !== owner || sender.isDestroyed())
                            return
                          const snapshot = await activeSpace.snapshot()
                          if (agents.get(id) === owner && !sender.isDestroyed())
                            sender.send(IPC_CHANNELS.spaceChanged, {
                              ...snapshot,
                              materializedPaths: [data.path],
                            })
                        },
                        (error) =>
                          reply(
                            error instanceof AgentInputError
                              ? error.message
                              : "WRITE_FAILED: Verify the result before proceeding. Do not retry unchanged or create test files."
                          )
                      )
                      .catch(() => {})
                    return
                  }
                  void Promise.resolve()
                    .then(async () =>
                      readAgentSpace(
                        controller.requireSession(sender),
                        spaceId,
                        data,
                        turn
                      )
                    )
                    .then(
                      (result) => reply(JSON.stringify(result)),
                      (error) =>
                        reply(
                          error instanceof AgentInputError
                            ? error.message
                            : "File or query unavailable. Inspect the schema and check the path, field types and operators."
                        )
                    )
                  return
                }
                if (data.type === "archive-result")
                  owner.clearingArchive = false
                if (data.type === "stopped" && owner.turn)
                  owner.turn.stopped = true
                if (data.type === "ready") {
                  const turn = owner.turn
                  if (
                    turn?.write &&
                    !turn.delegated &&
                    !turn.stopped &&
                    !data.truncated &&
                    data.id === owner.sessionId &&
                    turn.pluginTools.some((t) => t.databaseHandler)
                  ) {
                    const last = data.messages.at(-1)
                    const user = data.messages
                      .slice()
                      .reverse()
                      .find((m) => m.role === "user")
                    if (
                      user?.entryId &&
                      last?.role === "assistant" &&
                      last.text &&
                      !user.text.startsWith("/") &&
                      !user.fromSession
                    ) {
                      void contributions.lifecycle(
                        activeSpace,
                        turn.pluginTools,
                        "completed",
                        {
                          input: user.text.slice(0, 8192),
                          output: last.text.slice(0, 8192),
                          sessionId: data.id ?? "",
                          entryId: user.entryId,
                        },
                        () =>
                          agents.get(id) === owner &&
                          !sender.isDestroyed() &&
                          controller.sessionFor(sender) === activeSpace
                      )
                    }
                  }
                  owner.empty = !data.messages.length
                  owner.skill = data.skill
                  owner.editSkills = new Map(
                    data.messages.flatMap((m) =>
                      m.role === "user" && m.entryId && !m.fromSession
                        ? [[m.entryId, m.skillBefore] as const]
                        : []
                    )
                  )
                  if (
                    data.id &&
                    (owner.sessionId !== data.id || owner.restoringAccess)
                  ) {
                    const mode = accessStore.resolve(
                      data.id,
                      owner.empty,
                      activeSpace.readOnly
                    )
                    owner.fullSessionId = mode === "full" ? data.id : undefined
                    if (owner.fullSessionId) watchExtensions()
                    data.access = mode
                  }
                  owner.restoringAccess = false
                  owner.sessionId = data.id
                }
                if (
                  data.type === "ready" ||
                  data.type === "error" ||
                  data.type === "stopped"
                )
                  router.end(owner, data)
                if (data.type === "ready" || data.type === "error") {
                  owner.turn = undefined
                  owner.allowPlugin = false
                }
                if (
                  data.type === "ready" ||
                  data.type === "usage" ||
                  data.type === "turn-model" ||
                  data.type === "tool" ||
                  data.type === "stopped" ||
                  data.type === "error"
                )
                  activityStream(sender.id, spaceId).update(channel, data)
                sender.send(IPC_CHANNELS.piEvent, spaceId, { ...data, channel })
                if (data.type === "history" && owner.historyOnly) {
                  clearTimeout(owner.historyCleanup)
                  if (data.query)
                    owner.historyCleanup = setTimeout(dispose, 10000)
                  else dispose()
                }
              }
            )
          }
        )
      }
      clearTimeout(agent.historyCleanup)
      if (command.type === "history") {
        agent.worker.postMessage(command)
        return
      }
      agent.historyOnly = false
      if (command.type === "stop") router.end(agent)
      if (command.type === "open" || command.type === "start") {
        agent.restoringAccess = true
        agent.fullSessionId = undefined
      }
      if (
        command.type === "send" &&
        !delegated &&
        !activeSpace.readOnly &&
        agent.sessionId &&
        command.access
      )
        void accessStore
          .remember(agent.sessionId, command.access)
          .catch((error) => console.warn("Saving session mode", error))
      agent.turn =
        command.type === "send"
          ? {
              write: command.access === "write" || command.access === "full",
              pluginTools:
                turnSkills && "pluginTools" in turnSkills
                  ? (turnSkills.pluginTools ?? [])
                  : [],
              model: command.model,
              delegated,
              selections: recordSelections(command.text),
              reads: new Map(),
              listed: new Map(),
              dirty: new Set(command.dirtyPaths),
            }
          : undefined
      agent.allowPlugin =
        command.type === "send" &&
        !!turnSkills?.enabled.includes("pite:plugin") &&
        pluginActive(
          command.text,
          command.editEntryId
            ? agent.editSkills?.get(command.editEntryId)
            : agent.skill
        )
      agent.worker.postMessage(
        turnSkills
          ? {
              type: "skill-turn",
              command,
              skills: turnSkills,
              historyEnabled: activeSpace.hasLocalHistory,
            }
          : command
      )
    }
  )

  return {
    release: manager.release,
    setEnabled(enabled: boolean) {
      if (!enabled) {
        cancelSettings()
        manager.stopAll()
        asrService.dispose()
        configurePiteBlobStore(null)
        void stopSharedPiteDaemon(home).catch(() => {})
      } else {
        configurePiteBlobStore(home.home)
      }
      void extensions
        .setEnabled(enabled)
        .catch((error) => console.warn("Pi extension watcher", error))
    },
    async close() {
      cancelSettings()
      manager.stopAll()
      asrService.dispose()
      await piteBridge.close()
      await extensions.close()
    },
  }
}
