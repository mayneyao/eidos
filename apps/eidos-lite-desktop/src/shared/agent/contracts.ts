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
} as const
