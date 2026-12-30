import type { DevicePrompt, ProviderAction, ProviderResult } from "./providers"
import type { PluginDraft } from "./agent-plugin"
import type { SkillChange, SkillInfo } from "./agent-skills"
import type { ExtensionAction, ExtensionList } from "./pi-extensions"
import type {
  PiImage,
  PiCommand,
  PiEvent,
  PiChangeSet,
  SpaceAccess,
} from "./pi"
export type AgentActivity = {
  selected?: boolean
  session: string | null
  title: string
  state:
    | "running"
    | "queued"
    | "waiting"
    | "failed"
    | "done"
    | "stopped"
    | "dispose"
}
export interface ImageRecordTarget {
  sessionId: string
  tableId: string
  fieldId: string
  rowId: string
  revision: string
  fileId: string
}
export interface AsrLanguagePackStatus {
  id: string
  label: string
  languages: string[]
  approxBytes: number
  installed: boolean
}
export interface AsrStatus {
  modelsDir: string
  totalBytes: number
  defaultLanguage: string | null
  vadInstalled: boolean
  lidInstalled: boolean
  paraInstalled: boolean
  installedPacks: string[]
  availablePacks: AsrLanguagePackStatus[]
}
export interface AsrDownloadProgress {
  assetId: string
  language: string
  downloadedBytes: number
  totalBytes: number
  percent: number
  status: "downloading" | "ready" | "error"
}
export interface AsrLiveStartRequest {
  language?: string
  contextPhrases?: string[]
}
export const MICROPHONE_PERMISSION_DENIED_PREFIX =
  "MICROPHONE_PERMISSION_DENIED:"
export const MICROPHONE_PERMISSION_GUIDANCE_MESSAGE =
  "Microphone access was denied for voice input. On macOS, open System Settings → Privacy & Security → Microphone and enable Eidos Lite, then try again."
export interface AsrLiveStartResult {
  sessionId: string
  language: string
  chunkMs: number
}
export interface AsrLiveStepResult {
  committedText: string
  openText: string
  tailText: string
  hasPartial?: boolean
  clearPartial?: boolean
  replacedText?: string
  eou?: { at: number; p: number }
}
export interface AgentBridge {
  saveGeneratedImage(
    spaceId: string,
    image: PiImage,
    target?: ImageRecordTarget
  ): Promise<string>
  onPiDevicePrompt(listener: (prompt: DevicePrompt) => void): () => void
  piProviders(action: ProviderAction): Promise<ProviderResult>
  onPiProvidersChanged(listener: () => void): () => void
  piPlugin(
    spaceId: string,
    draft: PluginDraft,
    action: "review" | "save" | "install" | "matches"
  ): Promise<boolean>
  piChangeSet(
    spaceId: string,
    id: string,
    undo?: boolean
  ): Promise<PiChangeSet | null>
  piCommand(spaceId: string, command: PiCommand): Promise<void>
  piActivity(spaceId: string, channel: number, activity: AgentActivity): void
  onPiOpenSession(
    callback: (spaceId: string, sessionId: string | null) => void
  ): () => void
  piSessionReady(spaceId: string): void
  piSkills(change?: SkillChange, includeSource?: boolean): Promise<SkillInfo[]>
  piExtensions(action?: ExtensionAction): Promise<ExtensionList>
  onPiSkillsChanged(listener: () => void): () => void
  piSetAccess(
    spaceId: string,
    channel: number,
    sessionId: string,
    mode: SpaceAccess
  ): Promise<boolean>
  onPiEvent(listener: (spaceId: string, event: PiEvent) => void): () => void
  piAsrStatus(): Promise<AsrStatus>
  piAsrSetLanguage(language: string | null): Promise<AsrStatus>
  piAsrDownload(language: string): Promise<AsrStatus>
  piAsrRemovePack(packId: string): Promise<AsrStatus>
  piAsrSessionStart(req: AsrLiveStartRequest): Promise<AsrLiveStartResult>
  piAsrSessionPush(
    sessionId: string,
    pcm: Float32Array
  ): Promise<AsrLiveStepResult>
  piAsrSessionFinish(sessionId: string): Promise<AsrLiveStepResult>
  piAsrSessionCancel(sessionId: string): Promise<void>
  onPiAsrProgress(listener: (progress: AsrDownloadProgress) => void): () => void
}

export const AGENT_CHANNELS = {
  piDevicePrompt: "eidos-lite:pi-device-prompt",
  piProviders: "eidos-lite:pi-providers",
  piProvidersChanged: "eidos-lite:pi-providers-changed",
  piPlugin: "eidos-lite:pi-plugin",
  piChangeSet: "eidos-lite:pi-change-set",
  saveGeneratedImage: "eidos-lite:save-generated-image",
  piCommand: "eidos-lite:pi-command",
  piActivity: "eidos-lite:pi-activity",
  piOpenSession: "eidos-lite:pi-open-session",
  piSessionReady: "eidos-lite:pi-session-ready",
  piSkills: "eidos-lite:pi-skills",
  piExtensions: "eidos-lite:pi-extensions",
  piSkillsChanged: "eidos-lite:pi-skills-changed",
  piSetAccess: "eidos-lite:pi-set-access",
  piEvent: "eidos-lite:pi-event",
  piAsrStatus: "eidos-lite:pi-asr-status",
  piAsrSetLanguage: "eidos-lite:pi-asr-set-language",
  piAsrDownload: "eidos-lite:pi-asr-download",
  piAsrRemovePack: "eidos-lite:pi-asr-remove-pack",
  piAsrSessionStart: "eidos-lite:pi-asr-session-start",
  piAsrSessionPush: "eidos-lite:pi-asr-session-push",
  piAsrSessionFinish: "eidos-lite:pi-asr-session-finish",
  piAsrSessionCancel: "eidos-lite:pi-asr-session-cancel",
  piAsrProgress: "eidos-lite:pi-asr-progress",
} as const
