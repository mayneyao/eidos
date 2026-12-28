import type { ApprovalHost } from "../hosts/approval-host"
import type { AuthDirectories, AuthHost } from "../hosts/auth-host"
import type { PluginBuildHost } from "../hosts/plugin-build-host"
import type {
  EidosMutateReceipt,
  EidosQueryResult,
  EidosReadPrecondition,
  LossyConversionDetails,
  PluginToolCallContext,
  SelectedRecordRef,
  SpaceHost,
  SpaceInfo,
  SpaceTranscribeInput,
  SpaceTranscribeResult,
  XmetaSchema,
} from "../hosts/space-host"
import type { ApprovalDecision, ApprovalRequest } from "../protocol/approvals"
import type { JsonRpcConnection } from "../protocol/jsonrpc"
import type { FileMetaPatch, FileMetaValues } from "@eidos.space/plugin-sdk"
import type {
  AgentChange,
  AgentQuery,
  ChangeSet,
  DevicePrompt,
  ImageRecordTarget,
  MediaRef,
  PluginDraft,
  PluginTool,
  SkillChange,
  SkillInfo,
  SpaceGrep,
  SpaceGrepHit,
  SpaceInventory,
  SpaceOrganizeInput,
  SpaceOrganizeResult,
} from "../protocol/schema"

const DEFAULT_HOST_TIMEOUT_MS = 60_000
const APPROVAL_TIMEOUT_MS = 300_000

export class RemoteApprovalHost implements ApprovalHost {
  constructor(private readonly rpc: JsonRpcConnection) {}

  requestApproval(
    req: ApprovalRequest & { signal?: AbortSignal }
  ): Promise<ApprovalDecision> {
    const { signal, ...payload } = req
    return this.rpc.request<ApprovalDecision>("approval/request", payload, {
      timeoutMs: APPROVAL_TIMEOUT_MS,
      signal,
    })
  }
}

export class RemoteSpaceHost implements SpaceHost {
  constructor(private readonly rpc: JsonRpcConnection) {}

  getInfo(spaceId: string): Promise<SpaceInfo> {
    return this.rpc.request(
      "host/space.getInfo",
      { spaceId },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  listInventory(spaceId: string): Promise<SpaceInventory> {
    return this.rpc.request(
      "host/space.listInventory",
      { spaceId },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  grepText(
    spaceId: string,
    query: SpaceGrep
  ): Promise<{ hits: SpaceGrepHit[]; stopped: boolean }> {
    return this.rpc.request(
      "host/space.grepText",
      { spaceId, query },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  readText(
    spaceId: string,
    path: string
  ): Promise<{ content: string; revision: string; truncated: boolean }> {
    return this.rpc.request(
      "host/space.readText",
      { spaceId, path },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  readMedia(spaceId: string, path: string): Promise<MediaRef> {
    return this.rpc.request(
      "host/space.readMedia",
      { spaceId, path },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  readFileMeta(spaceId: string, path: string): Promise<FileMetaValues> {
    return this.rpc.request<FileMetaValues>(
      "host/space.readFileMeta",
      { spaceId, path },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  patchFileMeta(
    spaceId: string,
    path: string,
    patch: FileMetaPatch
  ): Promise<FileMetaValues> {
    return this.rpc.request<FileMetaValues>(
      "host/space.patchFileMeta",
      { spaceId, path, patch },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  getFileMetaSchema(spaceId: string): Promise<XmetaSchema> {
    return this.rpc.request<XmetaSchema>(
      "host/space.getFileMetaSchema",
      { spaceId },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  transcribeAudio(
    spaceId: string,
    req: SpaceTranscribeInput
  ): Promise<SpaceTranscribeResult> {
    return this.rpc.request<SpaceTranscribeResult>(
      "host/space.transcribeAudio",
      { spaceId, req },
      {
        timeoutMs: APPROVAL_TIMEOUT_MS,
      }
    )
  }

  createText(
    spaceId: string,
    path: string,
    content: string
  ): Promise<{ saved: true; changeId?: string; revision?: string }> {
    return this.rpc.request(
      "host/space.createText",
      { spaceId, path, content },
      { timeoutMs: DEFAULT_HOST_TIMEOUT_MS }
    )
  }

  saveText(
    spaceId: string,
    path: string,
    content: string,
    expectedRevision: string,
    dirtyPaths?: readonly string[]
  ): Promise<{ saved: true; revision: string; changeId?: string }> {
    return this.rpc.request(
      "host/space.saveText",
      { spaceId, path, content, expectedRevision, dirtyPaths },
      { timeoutMs: DEFAULT_HOST_TIMEOUT_MS }
    )
  }

  organize(
    spaceId: string,
    req: SpaceOrganizeInput
  ): Promise<SpaceOrganizeResult> {
    return this.rpc.request(
      "host/space.organize",
      { spaceId, req },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  queryEidos(
    spaceId: string,
    query: AgentQuery,
    options?: { selectionRefs?: SelectedRecordRef[]; canEdit?: boolean }
  ): Promise<EidosQueryResult> {
    return this.rpc.request(
      "host/space.queryEidos",
      { spaceId, query, options },
      { timeoutMs: DEFAULT_HOST_TIMEOUT_MS }
    )
  }

  async mutateEidos(
    spaceId: string,
    change: AgentChange,
    precondition: EidosReadPrecondition | null,
    options?: {
      idempotencyKey?: string
      onLossyConfirm?: (details: LossyConversionDetails) => Promise<boolean>
    }
  ): Promise<EidosMutateReceipt> {
    return this.rpc.request(
      "host/space.mutateEidos",
      {
        spaceId,
        change,
        precondition,
        idempotencyKey: options?.idempotencyKey,
      },
      { timeoutMs: APPROVAL_TIMEOUT_MS }
    )
  }

  saveGeneratedImage(
    spaceId: string,
    media: MediaRef,
    target?: ImageRecordTarget
  ): Promise<{ path: string }> {
    return this.rpc.request(
      "host/space.saveGeneratedImage",
      { spaceId, media, target },
      { timeoutMs: DEFAULT_HOST_TIMEOUT_MS }
    )
  }

  getChangeSet(spaceId: string, changeId: string): Promise<ChangeSet | null> {
    return this.rpc.request(
      "host/space.getChangeSet",
      { spaceId, changeId },
      { timeoutMs: DEFAULT_HOST_TIMEOUT_MS }
    )
  }

  undoChangeSet(spaceId: string, changeId: string): Promise<ChangeSet | null> {
    return this.rpc.request(
      "host/space.undoChangeSet",
      { spaceId, changeId },
      { timeoutMs: DEFAULT_HOST_TIMEOUT_MS }
    )
  }

  listSkills(spaceId: string): Promise<SkillInfo[]> {
    return this.rpc.request(
      "host/space.listSkills",
      { spaceId },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  saveSkill(spaceId: string, change: SkillChange): Promise<SkillInfo[]> {
    return this.rpc.request(
      "host/space.saveSkill",
      { spaceId, change },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  getPluginCatalog(
    spaceId: string
  ): Promise<{ tools: PluginTool[]; skills: SkillInfo[] }> {
    return this.rpc.request(
      "host/space.getPluginCatalog",
      { spaceId },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  invokePluginTool(
    spaceId: string,
    ctx: PluginToolCallContext
  ): Promise<string> {
    return this.rpc.request(
      "host/space.invokePluginTool",
      { spaceId, ctx },
      {
        timeoutMs: DEFAULT_HOST_TIMEOUT_MS,
      }
    )
  }

  runPluginLifecycle(
    spaceId: string,
    event: "context" | "completed",
    payload: Record<string, unknown>
  ): Promise<string> {
    return this.rpc.request(
      "host/space.runPluginLifecycle",
      { spaceId, event, payload },
      { timeoutMs: DEFAULT_HOST_TIMEOUT_MS }
    )
  }
}

export class RemoteAuthHost implements AuthHost {
  constructor(
    private readonly rpc: JsonRpcConnection,
    private readonly fallbackDirs: () => Promise<AuthDirectories>
  ) {}

  getDirectories(): Promise<AuthDirectories> {
    return this.rpc
      .request<AuthDirectories>("auth/getDirectories", {})
      .catch(() => this.fallbackDirs())
  }

  async openExternalUrl(url: string): Promise<void> {
    await this.rpc.request("auth/openBrowser", { url })
  }

  async presentDevicePrompt(prompt: DevicePrompt): Promise<void> {
    await this.rpc.request("auth/presentDevice", prompt)
  }

  notifyProvidersChanged(): void {
    this.rpc.notify("auth/changed", {})
  }
}

export class RemotePluginBuildHost implements PluginBuildHost {
  constructor(private readonly rpc: JsonRpcConnection) {}

  isPluginAuthoringEnabled(threadId: string): Promise<boolean> {
    return this.rpc.request("host/plugin.isEnabled", { threadId })
  }

  compileDraft(
    draft: PluginDraft
  ): Promise<
    | { ok: true; hash: string; packageBlob?: MediaRef }
    | { ok: false; diagnostic: string }
  > {
    return this.rpc.request("host/plugin.compileDraft", { draft })
  }
}
