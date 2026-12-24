import { randomUUID } from "node:crypto"
import { homedir } from "node:os"
import { join } from "node:path"
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai"
import type { ImageApi, ImageModel } from "@earendil-works/pi-ai"
import type { ModelRuntime } from "@earendil-works/pi-coding-agent"
import { LocalAuthHost } from "../hosts/defaults/local-auth-host"
import { PolicyApprovalHost } from "../hosts/defaults/policy-approval-host"
import type { PiteHosts } from "../hosts/index"
import { isApprovalAllowed } from "../protocol/approvals"
import type {
  ApprovalPolicy,
  ChangeSet,
  ExtensionAction,
  ExtensionList,
  Item,
  MediaRef,
  ModelCapability,
  PiThinking,
  ProviderAction,
  ProviderResult,
  SkillChange,
  SkillInfo,
  SpaceAccessMode,
  SpaceBinding,
  Thread,
  ThreadPermissions,
  Turn,
} from "../protocol/schema"
import {
  runModelJob,
  type ModelJobCall,
  type ModelJobReply,
} from "../providers/model-jobs"
import { imageCatalog } from "../providers/image-generation"
import { loginUrl } from "../providers/provider-login"
import {
  configureProvider,
  defaultImageModel,
  providerRuntime,
} from "../providers/provider-runtime"
import { ExtensionRegistry } from "../skills/extension-registry"
import { SkillRegistry } from "../skills/skill-registry"
import { BlobStore } from "../storage/blob-store"
import { PermissionStore } from "../storage/permission-store"
import { ActivityFeed } from "./activity-feed"
import { ThreadManager } from "./thread-manager"
import {
  ThreadRuntime,
  type CustomTurnExecutor,
  type EngineEvent,
  type StartTurnInput,
} from "./thread-runtime"

export interface PiteEngineOptions {
  homeDir?: string
  hosts?: Partial<PiteHosts>
  maxConcurrentThreads?: number
  agentName?: string
  /** Optional custom turn executor for deterministic offline testing. */
  customTurnExecutor?: CustomTurnExecutor
  /** Optional custom model list provider for offline testing. */
  customModels?: () => Promise<{
    models: string[]
    capabilities: Record<string, ModelCapability>
    imageConfigured: boolean
  }>
}

export class PiteEngine {
  readonly homeDir: string
  readonly blobStore: BlobStore
  readonly permissionStore: PermissionStore
  readonly threadManager: ThreadManager
  readonly activityFeed: ActivityFeed
  readonly hosts: PiteHosts
  private readonly maxConcurrentThreads: number
  private readonly agentName: string
  private readonly customTurnExecutor?: CustomTurnExecutor
  private readonly customModels?: PiteEngineOptions["customModels"]

  private runtimes = new Map<string, ThreadRuntime>()
  private listeners = new Set<(event: EngineEvent) => void>()
  private cachedModels?: {
    runtime: ModelRuntime
    isIgnored: (provider: string) => boolean
    imageModel?: ImageModel<ImageApi>
  }
  private cachedModelsPromise?: Promise<{
    runtime: ModelRuntime
    isIgnored: (provider: string) => boolean
    imageModel?: ImageModel<ImageApi>
  }>
  private modelRuntimeEpoch = 0
  private disposed = false
  private shutdownController = new AbortController()
  private skillRegistry?: SkillRegistry
  private extensionRegistry?: ExtensionRegistry

  constructor(options: PiteEngineOptions = {}) {
    this.homeDir =
      options.homeDir ??
      process.env.PITE_HOME ??
      process.env.EIDOS_HOME ??
      join(homedir(), ".eidos")
    this.maxConcurrentThreads = options.maxConcurrentThreads ?? 16
    this.agentName = options.agentName ?? "Pite"
    this.customTurnExecutor = options.customTurnExecutor
    this.customModels = options.customModels

    this.blobStore = new BlobStore(this.homeDir)
    this.permissionStore = new PermissionStore(this.homeDir)
    this.threadManager = new ThreadManager(this.homeDir)
    this.activityFeed = new ActivityFeed()

    const auth =
      options.hosts?.auth ?? new LocalAuthHost({ homeDir: this.homeDir })
    const approval = options.hosts?.approval ?? new PolicyApprovalHost("fail")

    this.hosts = {
      space: options.hosts?.space,
      approval,
      auth,
      pluginBuild: options.hosts?.pluginBuild,
    }
  }

  subscribe(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: EngineEvent): void {
    if (event.type === "turn/started") {
      this.activityFeed.onTurnStarted(event.turn)
    } else if (event.type === "turn/completed") {
      this.activityFeed.onTurnCompleted(event.turn, event.usage)
    } else if (event.type === "turn/usage") {
      this.activityFeed.onUsage(event.threadId, event.usage)
    } else if (
      event.type === "item/started" ||
      event.type === "item/completed"
    ) {
      this.activityFeed.onItem(event.threadId, event.item)
    }
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // Listener errors must never crash engine state transitions
      }
    }
  }

  private invalidateModelCache(): void {
    this.modelRuntimeEpoch++
    this.cachedModels = undefined
    this.cachedModelsPromise = undefined
  }

  private modelSnapshotSignature(
    runtime: ModelRuntime,
    isIgnored: (provider: string) => boolean,
    defaultImgId: string | undefined
  ): string {
    const models = runtime
      .getAvailableSnapshot()
      .filter((m) => !isIgnored(m.provider))
      .map((m) => `${m.provider}/${m.id}`)
      .sort()
    return JSON.stringify({ models, defaultImgId: defaultImgId ?? null })
  }

  private async getModelRuntime() {
    if (this.cachedModels) return this.cachedModels
    if (this.cachedModelsPromise) return this.cachedModelsPromise
    const epoch = this.modelRuntimeEpoch
    const promise = (async () => {
      const dirs = await this.hosts.auth.getDirectories()
      const { runtime, isIgnored, catalogRefresh } = await providerRuntime(
        dirs.agentDir,
        dirs.providerDirs,
        { signal: this.shutdownController.signal }
      )
      const images = await imageCatalog(runtime, isIgnored).catch(
        () => new Map<string, ImageModel<ImageApi>>()
      )
      const defaultImgId = await defaultImageModel(dirs.agentDir, images)
      const imageModel = defaultImgId ? images.get(defaultImgId) : undefined
      const initialSignature = this.modelSnapshotSignature(
        runtime,
        isIgnored,
        defaultImgId
      )
      const entry = { runtime, isIgnored, imageModel }
      if (!this.disposed && this.modelRuntimeEpoch === epoch) {
        this.cachedModels = entry
        void catalogRefresh
          .then(async () => {
            if (
              this.disposed ||
              this.modelRuntimeEpoch !== epoch ||
              this.cachedModels?.runtime !== runtime
            ) {
              return
            }
            const nextImages = await imageCatalog(runtime, isIgnored).catch(
              () => new Map<string, ImageModel<ImageApi>>()
            )
            const nextImgId = await defaultImageModel(dirs.agentDir, nextImages)
            if (
              this.disposed ||
              this.modelRuntimeEpoch !== epoch ||
              this.cachedModels?.runtime !== runtime
            ) {
              return
            }
            this.cachedModels.imageModel = nextImgId
              ? nextImages.get(nextImgId)
              : undefined
            const nextSignature = this.modelSnapshotSignature(
              runtime,
              isIgnored,
              nextImgId
            )
            if (nextSignature !== initialSignature) {
              this.hosts.auth.notifyProvidersChanged?.()
              this.emit({ type: "auth/changed" })
            }
          })
          .catch(() => {
            // Background catalog refresh must never cause unhandled rejections
          })
      }
      return entry
    })()
    this.cachedModelsPromise = promise
    try {
      return await promise
    } finally {
      if (this.cachedModelsPromise === promise) {
        this.cachedModelsPromise = undefined
      }
    }
  }

  async listModels(): Promise<{
    models: string[]
    capabilities: Record<string, ModelCapability>
    imageConfigured: boolean
  }> {
    if (this.customModels) return this.customModels()
    try {
      const { runtime, isIgnored, imageModel } = await this.getModelRuntime()
      const capabilities: Record<string, ModelCapability> = {}
      for (const m of runtime.getAvailableSnapshot()) {
        if (isIgnored(m.provider)) continue
        const key = `${m.provider}/${m.id}`
        capabilities[key] = {
          image: m.input.includes("image"),
          contextWindow: m.contextWindow,
          reasoning: m.reasoning,
          levels:
            (m.provider.startsWith("lite-") ||
              m.provider.startsWith("pite-")) &&
            m.reasoning
              ? (["off", "high"] satisfies PiThinking[])
              : m.reasoning
                ? getSupportedThinkingLevels(m)
                : [],
        }
      }
      return {
        models: Object.keys(capabilities),
        capabilities,
        imageConfigured: !!imageModel,
      }
    } catch {
      return { models: [], capabilities: {}, imageConfigured: false }
    }
  }

  // ---- Thread lifecycle & Space bindings ----

  private async hydrateBindings(thread: Thread): Promise<Thread> {
    let space = thread.space
    if (space && this.hosts.space) {
      try {
        const info = await this.hosts.space.getInfo(space.spaceId)
        space = {
          spaceId: info.spaceId,
          name: info.name,
          readOnly: info.readOnly,
          historyEnabled: info.hasLocalHistory,
        }
      } catch {
        // Keep stored metadata if host info temporarily unavailable
      }
    }
    const permissions: ThreadPermissions =
      space?.readOnly &&
      (thread.permissions.space === "write" ||
        thread.permissions.space === "full")
        ? { ...thread.permissions, space: "read" }
        : thread.permissions
    return {
      ...thread,
      ...(space ? { space } : {}),
      permissions,
    }
  }

  async createThread(
    input: {
      title?: string
      space?: SpaceBinding
      permissions?: Partial<ThreadPermissions>
      model?: string
      thinking?: PiThinking
    } = {}
  ): Promise<Thread> {
    let spaceBinding = input.space
    if (spaceBinding && this.hosts.space) {
      const info = await this.hosts.space.getInfo(spaceBinding.spaceId)
      spaceBinding = {
        spaceId: info.spaceId,
        name: info.name,
        readOnly: info.readOnly,
        historyEnabled: info.hasLocalHistory,
      }
    }

    const threadId = randomUUID()
    const defaults = await this.permissionStore.resolve(threadId, {
      spaceId: spaceBinding?.spaceId,
      spaceReadOnly: spaceBinding?.readOnly,
    })

    const permissions: ThreadPermissions = {
      space: spaceBinding
        ? (input.permissions?.space ?? defaults.space)
        : "none",
      approvalPolicy:
        input.permissions?.approvalPolicy ?? defaults.approvalPolicy,
    }
    if (
      spaceBinding?.readOnly &&
      (permissions.space === "write" || permissions.space === "full")
    ) {
      permissions.space = "read"
    }
    if (permissions.space === "full") {
      if (!spaceBinding || spaceBinding.readOnly) {
        throw new Error("Space full access unavailable")
      }
      const decision = await this.hosts.approval.requestApproval({
        requestId: randomUUID(),
        threadId,
        track: "space",
        kind: {
          type: "space.access_escalation",
          spaceId: spaceBinding.spaceId,
          targetMode: "full",
        },
        title: "Allow Space full access?",
        detail:
          "Space full access allows trusted Pi extensions and elevated operations in this Space.",
      })
      if (!isApprovalAllowed(decision.decision)) {
        throw new Error("APPROVAL_DENIED: Space full access denied")
      }
    }

    await this.permissionStore.setThreadPermissions(threadId, permissions)
    const thread = await this.threadManager.create({
      id: threadId,
      title: input.title,
      space: spaceBinding,
      permissions,
      model: input.model,
      thinking: input.thinking,
    })
    const hydrated = await this.hydrateBindings(thread)
    this.emit({ type: "thread/updated", thread: hydrated })
    return hydrated
  }

  async openThread(threadId: string): Promise<{
    thread: Thread
    items: Item[]
    models: string[]
    capabilities: Record<string, ModelCapability>
  }> {
    const existing = await this.threadManager.get(threadId)
    if (!existing) throw new Error(`Unknown thread: ${threadId}`)
    const thread = await this.hydrateBindings(existing.thread)
    const modelInfo = await this.listModels()
    return {
      thread,
      items: existing.items,
      models: modelInfo.models,
      capabilities: modelInfo.capabilities,
    }
  }

  async listThreads(filter?: {
    spaceId?: string
    archived?: boolean
    query?: string
  }): Promise<Thread[]> {
    const list = await this.threadManager.list(filter)
    return Promise.all(list.map((t) => this.hydrateBindings(t)))
  }

  async bindThread(
    threadId: string,
    bindings: {
      space?: SpaceBinding | null
    }
  ): Promise<Thread> {
    const existing = await this.threadManager.get(threadId)
    if (!existing) throw new Error(`Unknown thread: ${threadId}`)
    if (this.runtimes.get(threadId)?.isBusy) {
      throw new Error("Cannot change bindings while a turn is running")
    }

    let nextSpace: SpaceBinding | undefined = existing.thread.space
    if (bindings.space === null) {
      nextSpace = undefined
    } else if (bindings.space) {
      if (this.hosts.space) {
        try {
          const info = await this.hosts.space.getInfo(bindings.space.spaceId)
          nextSpace = {
            spaceId: info.spaceId,
            name: info.name,
            readOnly: info.readOnly,
            historyEnabled: info.hasLocalHistory,
          }
        } catch {
          nextSpace = bindings.space
        }
      } else {
        nextSpace = bindings.space
      }
    }

    const updated = await this.threadManager.update(threadId, (rec) => {
      rec.space = nextSpace
      if (!nextSpace) {
        rec.permissions.space = "none"
      } else if (rec.permissions.space === "none") {
        rec.permissions.space = "read"
      } else if (
        nextSpace.readOnly &&
        (rec.permissions.space === "write" || rec.permissions.space === "full")
      ) {
        rec.permissions.space = "read"
      }
    })
    await this.permissionStore.setThreadPermissions(
      threadId,
      updated.permissions
    )
    const hydrated = await this.hydrateBindings(updated)
    this.runtimes.get(threadId)?.updateThread(hydrated)
    this.emit({ type: "thread/updated", thread: hydrated })
    return hydrated
  }

  async setThreadPermissions(
    threadId: string,
    patch: {
      space?: SpaceAccessMode
      approvalPolicy?: ApprovalPolicy
    }
  ): Promise<Thread> {
    const existing = await this.threadManager.get(threadId)
    if (!existing) throw new Error(`Unknown thread: ${threadId}`)
    const thread = await this.hydrateBindings(existing.thread)

    const next: ThreadPermissions = {
      space: patch.space ?? thread.permissions.space,
      approvalPolicy: patch.approvalPolicy ?? thread.permissions.approvalPolicy,
    }

    if (!thread.space && next.space !== "none") {
      throw new Error("Thread has no bound Space")
    }

    if (patch.space === "full" && thread.permissions.space !== "full") {
      if (!thread.space || thread.space.readOnly) {
        throw new Error("Space full access unavailable")
      }
      const decision = await this.hosts.approval.requestApproval({
        requestId: randomUUID(),
        threadId,
        track: "space",
        kind: {
          type: "space.access_escalation",
          spaceId: thread.space.spaceId,
          targetMode: "full",
        },
        title: "Allow Space full access?",
        detail:
          "Space full access allows trusted Pi extensions and elevated operations in this Space.",
      })
      if (!isApprovalAllowed(decision.decision)) {
        throw new Error("APPROVAL_DENIED: Space full access denied")
      }
    }

    if (
      thread.space?.readOnly &&
      (next.space === "write" || next.space === "full")
    ) {
      throw new Error("Space is read-only")
    }

    await this.permissionStore.setThreadPermissions(threadId, next, {
      spaceId: thread.space?.spaceId,
    })
    const updated = await this.threadManager.update(threadId, (rec) => {
      rec.permissions = next
    })
    const hydrated = await this.hydrateBindings(updated)
    this.runtimes.get(threadId)?.updateThread(hydrated)
    this.emit({ type: "thread/updated", thread: hydrated })
    return hydrated
  }

  async archiveThread(threadId: string, archived = true): Promise<Thread> {
    const updated = await this.threadManager.archive(threadId, archived)
    const hydrated = await this.hydrateBindings(updated)
    this.emit({ type: "thread/updated", thread: hydrated })
    return hydrated
  }

  async deleteThread(threadId: string): Promise<boolean> {
    const rt = this.runtimes.get(threadId)
    if (rt?.isBusy) throw new Error("Cannot delete a busy thread")
    rt?.dispose()
    this.runtimes.delete(threadId)
    this.activityFeed.removeThread(threadId)
    await this.permissionStore.deleteThread(threadId)
    return this.threadManager.delete(threadId)
  }

  // ---- Turn execution (single-process multiplexed) ----

  private async ensureRuntime(threadId: string): Promise<ThreadRuntime> {
    const existing = this.runtimes.get(threadId)
    if (existing) return existing
    if (this.runtimes.size >= this.maxConcurrentThreads) {
      // Evict an idle runtime if available
      const idleId = [...this.runtimes.entries()].find(
        ([, rt]) => !rt.isActive
      )?.[0]
      if (!idleId) {
        throw new Error(
          `Maximum concurrent threads (${this.maxConcurrentThreads}) reached`
        )
      }
      this.runtimes.get(idleId)?.dispose()
      this.runtimes.delete(idleId)
    }
    const stored = await this.threadManager.get(threadId)
    if (!stored) throw new Error(`Unknown thread: ${threadId}`)
    const thread = await this.hydrateBindings(stored.thread)
    const runtime = new ThreadRuntime({
      thread,
      sessionsDir: this.threadManager.sessionsDir,
      hosts: this.hosts,
      blobStore: this.blobStore,
      getModelRuntime: () => this.getModelRuntime(),
      emit: (event) => this.emit(event),
      persistItem: (item) => this.threadManager.appendItem(threadId, item),
      customExecutor: this.customTurnExecutor,
      agentName: this.agentName,
    })
    this.runtimes.set(threadId, runtime)
    return runtime
  }

  async startTurn(threadId: string, input: StartTurnInput): Promise<Turn> {
    const runtime = await this.ensureRuntime(threadId)
    return runtime.startTurn(input)
  }

  async steerTurn(
    threadId: string,
    input: { text: string; media?: MediaRef[] }
  ): Promise<{ accepted: boolean; deferred?: boolean }> {
    const runtime = this.runtimes.get(threadId)
    if (!runtime) return { accepted: false, deferred: true }
    return runtime.steer(input)
  }

  async interruptTurn(threadId: string): Promise<void> {
    await this.runtimes.get(threadId)?.interrupt()
  }

  // ---- Changes / Undo ----

  async getChangeSet(
    threadId: string,
    changeId: string
  ): Promise<ChangeSet | null> {
    const stored = await this.threadManager.get(threadId)
    if (!stored) throw new Error(`Unknown thread: ${threadId}`)
    if (stored.thread.space && this.hosts.space) {
      const spaceChange = await this.hosts.space.getChangeSet(
        stored.thread.space.spaceId,
        changeId
      )
      if (spaceChange) return spaceChange
    }
    return null
  }

  async undoChangeSet(
    threadId: string,
    changeId: string
  ): Promise<ChangeSet | null> {
    const stored = await this.threadManager.get(threadId)
    if (!stored) throw new Error(`Unknown thread: ${threadId}`)
    if (stored.thread.space && this.hosts.space) {
      const spaceChange = await this.hosts.space.undoChangeSet(
        stored.thread.space.spaceId,
        changeId
      )
      if (spaceChange) return spaceChange
    }
    return null
  }

  // ---- Auth / Skills / Extensions ----

  async runAuthAction(
    action: ProviderAction,
    signal?: AbortSignal
  ): Promise<ProviderResult> {
    const dirs = await this.hosts.auth.getDirectories()
    const result = await configureProvider(
      {
        action,
        agentDir: dirs.agentDir,
        providerDirs: dirs.providerDirs,
        agentName: this.agentName,
      },
      {
        signal,
        notify: (event) => {
          if (event.type === "auth_url" && action.type === "login") {
            const url = loginUrl(action.provider, event.url, "browser")
            if (url) void this.hosts.auth.openExternalUrl(url.href)
          } else if (event.type === "device_code" && action.type === "login") {
            const url = loginUrl(
              action.provider,
              event.verificationUri,
              "device"
            )
            if (url) {
              void this.hosts.auth.presentDevicePrompt({
                provider: action.provider,
                host: url.host,
                verificationUri: url.href,
                code: event.userCode,
              })
            }
          }
        },
        prompt: async (prompt) => {
          if (action.type !== "login") {
            throw new Error("Unexpected auth prompt")
          }
          if (prompt.type === "text" && action.provider === "github-copilot") {
            return ""
          }
          if (prompt.type === "select") {
            const preferred =
              action.provider === "radius" ? "device-code" : "browser"
            if (prompt.options.some((o) => o.id === preferred)) return preferred
          }
          if (
            prompt.type === "manual_code" &&
            this.hosts.auth.promptManualCode
          ) {
            return this.hosts.auth.promptManualCode({
              provider: action.provider,
              message: "Enter authentication code",
              signal: prompt.signal ?? signal,
            })
          }
          throw new Error("Unsupported login method")
        },
      }
    )
    if (
      !result.error &&
      action.type !== "list" &&
      action.type !== "verify" &&
      action.type !== "test"
    ) {
      this.invalidateModelCache()
      this.hosts.auth.notifyProvidersChanged?.()
      this.emit({ type: "auth/changed" })
    }
    return result
  }

  async runModelJob(
    call: ModelJobCall,
    signal?: AbortSignal
  ): Promise<ModelJobReply> {
    const dirs = await this.hosts.auth.getDirectories()
    return runModelJob(
      {
        agentDir: dirs.agentDir,
        providerDirs: dirs.providerDirs,
        call,
        blobStore: this.blobStore,
      },
      signal ?? new AbortController().signal
    )
  }

  private async ensureSkillRegistry(): Promise<SkillRegistry> {
    if (this.skillRegistry) return this.skillRegistry
    const dirs = await this.hosts.auth.getDirectories()
    this.skillRegistry = new SkillRegistry(
      join(dirs.agentDir, "skills.json"),
      join(dirs.agentDir, "skills"),
      undefined,
      dirs.sharedSkillsDir
    )
    return this.skillRegistry
  }

  async manageSkills(
    change?: SkillChange,
    spaceId?: string
  ): Promise<SkillInfo[]> {
    const registry = await this.ensureSkillRegistry()
    const spaceSkills =
      spaceId && this.hosts.space?.listSkills
        ? await this.hosts.space.listSkills(spaceId)
        : undefined
    const items = await registry.list(
      change,
      spaceId
        ? { space: { id: spaceId, readOnly: false, skills: spaceSkills } }
        : undefined
    )
    if (change) this.emit({ type: "skill/changed" })
    return items
  }

  private async ensureExtensionRegistry(): Promise<ExtensionRegistry> {
    if (this.extensionRegistry) return this.extensionRegistry
    const dirs = await this.hosts.auth.getDirectories()
    this.extensionRegistry = new ExtensionRegistry(dirs.agentDir)
    return this.extensionRegistry
  }

  async manageExtensions(
    action?: ExtensionAction,
    threadId = "global"
  ): Promise<ExtensionList> {
    const registry = await this.ensureExtensionRegistry()
    return registry.list(action, async (name) => {
      const decision = await this.hosts.approval.requestApproval({
        requestId: randomUUID(),
        threadId,
        track: "extension",
        kind: { type: "extension.trust", name },
        title: `Trust and enable extension ${name}?`,
        detail:
          "This extension can read conversations, access files, and run commands with your permissions.",
      })
      return isApprovalAllowed(decision.decision)
    })
  }

  status() {
    return {
      homeDir: this.homeDir,
      activeThreads: this.runtimes.size,
      busyThreads: [...this.runtimes.values()].filter((r) => r.isBusy).length,
      activity: this.activityFeed.snapshot(),
    }
  }

  async shutdown(): Promise<void> {
    this.disposed = true
    this.shutdownController.abort()
    this.invalidateModelCache()
    for (const rt of this.runtimes.values()) {
      await rt.interrupt()
      rt.dispose()
    }
    this.runtimes.clear()
    await this.extensionRegistry?.close()
  }
}
