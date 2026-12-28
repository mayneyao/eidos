import { randomUUID } from "node:crypto"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { ImageApi, ImageModel } from "@earendil-works/pi-ai"
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ModelRuntime,
} from "@earendil-works/pi-coding-agent"
import type { PiteHosts } from "../hosts/index"
import type { EidosReadPrecondition, SpaceInfo } from "../hosts/space-host"
import type {
  ContextReference,
  Item,
  ItemDelta,
  MediaRef,
  PluginDraft,
  Thread,
  ThreadUsageSummary,
  Turn,
} from "../protocol/schema"
import { contextUsage, RequestUsageLog } from "../providers/request-usage"
import {
  builtinCommand,
  builtins,
  bundledSkillDirectory,
  bundledSkillPath,
  expandBuiltinSkillPrompt,
  isBuiltinSkill,
  pluginSkillActive,
} from "../skills/skill-references"
import type { BlobStore } from "../storage/blob-store"
import { createMediaTools } from "../tools/media-tools"
import { createPluginTools } from "../tools/plugin-tools"
import {
  ASR_READ_TOOLS,
  createSpaceTools,
  resolveXmetaExposure,
  SPACE_READ_TOOLS,
  SPACE_WRITE_TOOLS,
  XMETA_READ_TOOLS,
  XMETA_WRITE_TOOLS,
} from "../tools/space-tools"
import {
  buildTurnReferencePreamble,
  extractSpaceSelections,
} from "./context-builder"
import { createToolItem, finalizeToolItem } from "./item-projector"
import { buildSystemPrompt } from "./system-prompt"

export type EngineEvent =
  | { type: "thread/updated"; thread: Thread }
  | { type: "turn/started"; threadId: string; turn: Turn }
  | {
      type: "turn/completed"
      threadId: string
      turn: Turn
      usage?: ThreadUsageSummary
    }
  | { type: "turn/usage"; threadId: string; usage: ThreadUsageSummary }
  | { type: "item/started"; threadId: string; item: Item }
  | { type: "item/delta"; delta: ItemDelta }
  | { type: "item/completed"; threadId: string; item: Item }
  | { type: "auth/changed" }
  | { type: "skill/changed" }

export interface StartTurnInput {
  text: string
  model?: string
  thinking?: Thread["thinking"]
  references?: ContextReference[]
  media?: MediaRef[]
  dirtyPaths?: string[]
  editTurnId?: string
}

export interface CustomTurnExecutorContext {
  thread: Thread
  turn: Turn
  input: StartTurnInput
  hosts: PiteHosts
  blobStore: BlobStore
  signal: AbortSignal
  emit: (event: EngineEvent) => void
  persistItem: (item: Item) => Promise<void>
}

export type CustomTurnExecutor = (
  ctx: CustomTurnExecutorContext
) => Promise<{ usage?: ThreadUsageSummary }>

export interface ThreadRuntimeDeps {
  thread: Thread
  sessionsDir: string
  hosts: PiteHosts
  blobStore: BlobStore
  getModelRuntime: () => Promise<{
    runtime: ModelRuntime
    isIgnored: (provider: string) => boolean
    imageModel?: ImageModel<ImageApi>
  }>
  emit: (event: EngineEvent) => void
  persistItem: (item: Item) => Promise<void>
  customExecutor?: CustomTurnExecutor
  agentName?: string
}

export class ThreadRuntime {
  private thread: Thread
  private activeTurn?: Turn
  private activeTurnPromise?: Promise<void>
  private abortController?: AbortController
  private piSession?: AgentSession
  private latestDraft?: PluginDraft
  private pluginRevision = 0
  private steeringQueued = false
  private lastCompletedTurn?: Turn
  private disposed = false

  constructor(private readonly deps: ThreadRuntimeDeps) {
    this.thread = deps.thread
  }

  get currentThread(): Thread {
    return this.thread
  }

  get isBusy(): boolean {
    return this.activeTurn?.status === "running"
  }

  get currentTurn(): Turn | undefined {
    return this.activeTurn
  }

  get isActive(): boolean {
    return this.isBusy
  }

  get lastTurn(): Turn | undefined {
    return this.lastCompletedTurn ? { ...this.lastCompletedTurn } : undefined
  }

  updateThread(next: Thread): void {
    this.thread = next
  }

  async interrupt(): Promise<void> {
    this.abortController?.abort()
    await this.piSession?.abort().catch(() => {})
    await this.activeTurnPromise?.catch(() => {})
  }

  async steer(input: {
    text: string
    media?: MediaRef[]
  }): Promise<{ accepted: boolean; deferred?: boolean }> {
    if (!this.isBusy || !this.piSession?.isStreaming || this.steeringQueued) {
      return { accepted: false, deferred: true }
    }
    this.steeringQueued = true
    try {
      const images = await Promise.all(
        (input.media ?? []).map((ref) => this.deps.blobStore.readForModel(ref))
      )
      await this.piSession.steer(input.text, images)
      return { accepted: true }
    } catch {
      return { accepted: false, deferred: true }
    } finally {
      this.steeringQueued = false
    }
  }

  async startTurn(input: StartTurnInput): Promise<Turn> {
    if (this.isBusy) {
      throw new Error("Thread is busy")
    }
    const turnId = randomUUID()
    const turn: Turn = {
      id: turnId,
      threadId: this.thread.id,
      status: "running",
      model: input.model ?? this.thread.model,
      startedAt: Date.now(),
    }
    this.activeTurn = turn
    this.abortController = new AbortController()
    const signal = this.abortController.signal

    this.deps.emit({ type: "turn/started", threadId: this.thread.id, turn })

    const userItem: Item = {
      id: randomUUID(),
      turnId,
      type: "userMessage",
      text: input.text,
      ...(input.references?.length ? { references: input.references } : {}),
      ...(input.media?.length ? { media: input.media } : {}),
    }
    try {
      await this.deps.persistItem(userItem)
    } catch (error) {
      turn.status = "failed"
      turn.error = error instanceof Error ? error.message : String(error)
      turn.completedAt = Date.now()
      turn.durationMs = turn.completedAt - turn.startedAt
      this.lastCompletedTurn = { ...turn }
      this.activeTurn = undefined
      this.abortController = undefined
      this.deps.emit({
        type: "turn/completed",
        threadId: this.thread.id,
        turn: { ...turn },
      })
      throw error
    }
    this.deps.emit({
      type: "item/started",
      threadId: this.thread.id,
      item: userItem,
    })
    this.deps.emit({
      type: "item/completed",
      threadId: this.thread.id,
      item: userItem,
    })

    // Run turn asynchronously so turn/start returns immediately with the Turn handle
    this.activeTurnPromise = this.executeTurn(turn, input, signal)
    return turn
  }

  private async executeTurn(
    turn: Turn,
    input: StartTurnInput,
    signal: AbortSignal
  ): Promise<void> {
    let usage: ThreadUsageSummary | undefined
    try {
      if (signal.aborted || this.disposed) {
        turn.status = "interrupted"
      } else if (this.deps.customExecutor) {
        const res = await this.deps.customExecutor({
          thread: this.thread,
          turn,
          input,
          hosts: this.deps.hosts,
          blobStore: this.deps.blobStore,
          signal,
          emit: this.deps.emit,
          persistItem: this.deps.persistItem,
        })
        usage = res.usage
        turn.status = signal.aborted ? "interrupted" : "completed"
      } else {
        usage = await this.executeWithPiSdk(turn, input, signal)
        turn.status = signal.aborted ? "interrupted" : "completed"
      }
    } catch (error) {
      turn.status = signal.aborted ? "interrupted" : "failed"
      turn.error = error instanceof Error ? error.message : String(error)
    } finally {
      turn.completedAt = Date.now()
      turn.durationMs = turn.completedAt - turn.startedAt
      this.lastCompletedTurn = { ...turn }
      this.activeTurn = undefined
      this.abortController = undefined
      this.activeTurnPromise = undefined
      this.deps.emit({
        type: "turn/completed",
        threadId: this.thread.id,
        turn: { ...turn },
        ...(usage ? { usage } : {}),
      })
    }
  }

  private async executeWithPiSdk(
    turn: Turn,
    input: StartTurnInput,
    signal: AbortSignal
  ): Promise<ThreadUsageSummary | undefined> {
    const { runtime, isIgnored, imageModel } = await this.deps.getModelRuntime()
    const available = runtime
      .getAvailableSnapshot()
      .filter((m) => !isIgnored(m.provider))
    const requestedModel = input.model ?? this.thread.model
    const model = requestedModel
      ? available.find((m) => `${m.provider}/${m.id}` === requestedModel)
      : available[0]
    if (!model) {
      throw new Error(
        requestedModel
          ? `Model unavailable: ${requestedModel}`
          : "No configured model available. Run `pite auth` to configure a provider."
      )
    }
    turn.model = `${model.provider}/${model.id}`

    const sessionDir = join(this.deps.sessionsDir, this.thread.id)
    await mkdir(sessionDir, { recursive: true, mode: 0o700 })
    const sessionManager = SessionManager.continueRecent(sessionDir, sessionDir)

    const textRevisions = new Map<string, string>()
    const eidosPreconditions = new Map<string, EidosReadPrecondition>()
    const dirtyPaths = input.dirtyPaths ?? []
    const selections = extractSpaceSelections(input.references)
    const expandedSkill = await expandBuiltinSkillPrompt(input.text, signal)
    const turnActiveSkill = expandedSkill.activeSkill ?? this.thread.activeSkill
    const allowPlugin =
      !!this.deps.hosts.pluginBuild &&
      (await this.deps.hosts.pluginBuild.isPluginAuthoringEnabled(
        this.thread.id
      )) &&
      pluginSkillActive(input.text, turnActiveSkill)

    let spaceInfo: SpaceInfo | undefined
    if (
      this.thread.space &&
      this.deps.hosts.space &&
      this.thread.permissions.space !== "none"
    ) {
      try {
        spaceInfo = await this.deps.hosts.space.getInfo(
          this.thread.space.spaceId
        )
      } catch {
        spaceInfo = undefined
      }
    }
    const spaceXmeta = spaceInfo?.xmeta === true
    const spaceReadOnly = spaceInfo?.readOnly === true
    const xmetaExposure = resolveXmetaExposure({
      xmeta: spaceXmeta,
      infoReadOnly: spaceReadOnly,
      hasReadFileMeta: Boolean(this.deps.hosts.space?.readFileMeta),
      hasPatchFileMeta: Boolean(this.deps.hosts.space?.patchFileMeta),
      hasFileMetaSchema: Boolean(this.deps.hosts.space?.getFileMetaSchema),
      threadReadOnly: this.thread.space?.readOnly === true,
      access: this.thread.permissions.space,
    })
    const xmetaReadPaths = new Set<string>()

    const spaceTools =
      this.thread.space && this.deps.hosts.space
        ? createSpaceTools({
            threadId: this.thread.id,
            turnId: turn.id,
            spaceId: this.thread.space.spaceId,
            spaceHost: this.deps.hosts.space,
            approvalHost: this.deps.hosts.approval,
            blobStore: this.deps.blobStore,
            access: () => this.thread.permissions.space,
            spaceReadOnly: () => this.thread.space?.readOnly === true,
            xmetaReadPaths,
            activeSkill: () => turnActiveSkill,
            dirtyPaths: () => dirtyPaths,
            selections: () => selections,
            supportsImageInput: () => model.input.includes("image"),
            textRevisions,
            eidosPreconditions,
          })
        : []

    const mediaTools = createMediaTools({
      blobStore: this.deps.blobStore,
      getRuntime: () => runtime,
      getImageModel: () => imageModel,
      getTurnMedia: () => input.media ?? [],
      getSpace: () =>
        this.thread.space && this.deps.hosts.space
          ? {
              spaceId: this.thread.space.spaceId,
              host: this.deps.hosts.space,
              access: this.thread.permissions.space,
            }
          : undefined,
    })

    const pluginCatalog =
      this.thread.space && this.deps.hosts.space?.getPluginCatalog
        ? await this.deps.hosts.space.getPluginCatalog(
            this.thread.space.spaceId
          )
        : { tools: [], skills: [] }

    const pluginTools = createPluginTools({
      threadId: this.thread.id,
      spaceId: this.thread.space?.spaceId,
      spaceHost: this.deps.hosts.space,
      pluginBuildHost: this.deps.hosts.pluginBuild,
      spaceAccess: () => this.thread.permissions.space,
      allowPluginAuthoring: () => allowPlugin,
      pluginTools: () => pluginCatalog.tools,
      getLatestDraft: () => this.latestDraft,
      setLatestDraft: (d) => {
        this.latestDraft = d
      },
      nextRevision: () => ++this.pluginRevision,
    })

    const customTools = [...spaceTools, ...mediaTools, ...pluginTools]

    const activeToolNames: string[] = []
    if (imageModel) activeToolNames.push("generate_image")
    if (this.thread.space && this.deps.hosts.space) {
      if (this.thread.permissions.space !== "none") {
        activeToolNames.push(...SPACE_READ_TOOLS)
        if (xmetaExposure.query) {
          activeToolNames.push(...XMETA_READ_TOOLS)
        }
        if (spaceInfo?.asr === true && this.deps.hosts.space.transcribeAudio) {
          activeToolNames.push(...ASR_READ_TOOLS)
        }
      }
      if (
        this.thread.permissions.space === "write" ||
        this.thread.permissions.space === "full"
      ) {
        activeToolNames.push(...SPACE_WRITE_TOOLS)
        if (xmetaExposure.mutate) {
          activeToolNames.push(...XMETA_WRITE_TOOLS)
        }
      }
      for (const pt of pluginCatalog.tools) activeToolNames.push(pt.name)
    }
    if (allowPlugin) {
      activeToolNames.push("build_plugin", "edit_plugin")
    }

    const promptText = () =>
      buildSystemPrompt({
        agentName: this.deps.agentName,
        space: this.thread.space,
        permissions: this.thread.permissions,
        allowPlugin,
        xmeta: xmetaExposure.query,
      })

    const settingsManager = SettingsManager.inMemory()
    const skillPaths = builtins.map((name) => {
      if (!isBuiltinSkill(name)) throw new Error("Unknown built-in skill")
      return join(bundledSkillDirectory(name), "SKILL.md")
    })
    class HeadlessResourceLoader extends DefaultResourceLoader {
      override getSystemPrompt() {
        return promptText()
      }
    }
    const resourceLoader = new HeadlessResourceLoader({
      cwd: sessionDir,
      agentDir: sessionDir,
      settingsManager,
      noExtensions: true,
      noContextFiles: true,
      noPromptTemplates: true,
      noSkills: true,
      noThemes: true,
      systemPromptOverride: promptText,
      appendSystemPromptOverride: () => [],
      skillsOverride: () => ({
        skills: skillPaths.map((filePath, idx) => {
          const name = builtins[idx]!
          return {
            name: builtinCommand(name),
            description: "",
            filePath: bundledSkillPath(
              name as Parameters<typeof bundledSkillPath>[0]
            ),
            baseDir: `skills/${name}`,
            source: "path",
            sourceInfo: {
              path: filePath,
              source: "path",
              scope: "temporary",
              origin: "top-level",
            },
            disableModelInvocation: true,
          }
        }),
        diagnostics: [],
      }),
    })
    await resourceLoader.reload()

    if (signal.aborted || this.disposed) return undefined

    const { session } = await createAgentSession({
      cwd: sessionDir,
      sessionManager,
      settingsManager,
      resourceLoader,
      modelRuntime: runtime,
      model,
      tools: activeToolNames,
      customTools,
    })

    if (this.disposed) {
      session.dispose()
      return undefined
    }

    this.piSession?.dispose()
    this.piSession = session
    session.setActiveToolsByName(activeToolNames)
    if (input.thinking ?? this.thread.thinking) {
      const level = (input.thinking ?? this.thread.thinking)!
      if (session.getAvailableThinkingLevels().includes(level)) {
        session.setThinkingLevel(level)
      }
    }

    const requests = new RequestUsageLog(new Map(), runtime)
    const activeItems = new Map<string, Item>()
    const pendingPersists: Promise<void>[] = []
    const persistSafely = (item: Item) => {
      pendingPersists.push(this.deps.persistItem(item).catch(() => {}))
    }
    let assistantItemId: string | undefined
    let assistantText = ""

    const unsubscribe = session.subscribe((event) => {
      if (
        event.type === "message_start" &&
        event.message.role === "assistant"
      ) {
        requests.start()
        assistantItemId = randomUUID()
        assistantText = ""
        const item: Item = {
          id: assistantItemId,
          turnId: turn.id,
          type: "assistantMessage",
          text: "",
          status: "running",
        }
        activeItems.set(assistantItemId, item)
        this.deps.emit({
          type: "item/started",
          threadId: this.thread.id,
          item,
        })
      }
      if (
        event.type === "message_update" &&
        event.assistantMessageEvent.type === "text_delta" &&
        assistantItemId
      ) {
        const delta = event.assistantMessageEvent.delta
        requests.delta(delta)
        assistantText += delta
        this.deps.emit({
          type: "item/delta",
          delta: {
            threadId: this.thread.id,
            turnId: turn.id,
            itemId: assistantItemId,
            kind: "text",
            delta,
          },
        })
      }
      if (event.type === "message_end") {
        requests.record(event.message)
        if (event.message.role === "assistant" && assistantItemId) {
          const completed: Item = {
            id: assistantItemId,
            turnId: turn.id,
            type: "assistantMessage",
            text: assistantText,
            status:
              event.message.stopReason === "aborted"
                ? "interrupted"
                : event.message.stopReason === "error"
                  ? "failed"
                  : "done",
          }
          activeItems.delete(assistantItemId)
          persistSafely(completed)
          this.deps.emit({
            type: "item/completed",
            threadId: this.thread.id,
            item: completed,
          })
          assistantItemId = undefined
        }
      }
      if (event.type === "tool_execution_start") {
        const item = createToolItem(
          turn.id,
          event.toolCallId,
          event.toolName,
          event.args
        )
        activeItems.set(event.toolCallId, item)
        this.deps.emit({
          type: "item/started",
          threadId: this.thread.id,
          item,
        })
      }
      if (event.type === "tool_execution_end") {
        const prior = activeItems.get(event.toolCallId)
        if (prior) {
          const errPart = event.result?.content?.[0]
          const errText =
            event.isError && errPart?.type === "text" ? errPart.text : undefined
          const finished = finalizeToolItem(
            prior,
            event.isError,
            event.result?.details,
            errText
          )
          activeItems.delete(event.toolCallId)
          persistSafely(finished)
          this.deps.emit({
            type: "item/completed",
            threadId: this.thread.id,
            item: finished,
          })
        }
      }
    })

    const onAbort = () => {
      void session.abort()
    }
    signal.addEventListener("abort", onAbort, { once: true })

    try {
      if (signal.aborted || this.disposed) return undefined
      const preamble = buildTurnReferencePreamble(input.references)
      const fullPrompt = preamble
        ? `${preamble}\n\n${expandedSkill.prompt}`
        : expandedSkill.prompt
      const loadedImages = await Promise.all(
        (input.media ?? []).map((ref) => this.deps.blobStore.readForModel(ref))
      )
      if (signal.aborted || this.disposed) return undefined
      await session.prompt(fullPrompt, {
        expandPromptTemplates: false,
        images: loadedImages,
      })
      const finalUsage: ThreadUsageSummary = {
        ...contextUsage(session),
        requests: requests.snapshot(),
        cost: requests.cost(),
      }
      this.deps.emit({
        type: "turn/usage",
        threadId: this.thread.id,
        usage: finalUsage,
      })
      return finalUsage
    } finally {
      signal.removeEventListener("abort", onAbort)
      unsubscribe()
      await Promise.allSettled(pendingPersists)
    }
  }

  dispose(): void {
    this.disposed = true
    this.abortController?.abort()
    this.activeTurn = undefined
    this.abortController = undefined
    this.piSession?.dispose()
    this.piSession = undefined
  }
}
