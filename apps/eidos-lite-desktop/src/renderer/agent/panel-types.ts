import type { PluginResult } from "../../shared/plugins"
import type { AgentActivity, SpaceTreeEntry } from "../../shared/contracts"
import { type ChatQuote, type SpaceReference } from "./agent-references"
import { type Assignment } from "../../shared/agent/pi"
import type { SessionList } from "./sessions/agent-sessions"
import type { AgentLocation } from "../navigation-history"
import { type AgentWorkspace } from "./sessions/agent-inspector"
import type { PiEvent } from "../../shared/agent/pi"
import { type PiImage } from "../../shared/agent/pi"

import type { Source } from "./attachments"
export type Snapshot = Extract<PiEvent, { type: "ready" }>
export type ChatDraft = { text: string; images?: PiImage[] }
export type PanelProps = {
  sideChat?: {
    show?: () => void
    ask?: (items: ChatQuote[]) => void
    id?: string
    ids: ReadonlySet<string>
    host: HTMLElement | null
    detach: (id: string) => void
    hide: () => void
  }
  entries?: SpaceTreeEntry[]
  tables?: SpaceReference[]
  mainIncoming?: (SpaceReference | ChatQuote)[]
  skillDraft?: string
  incoming?: (SpaceReference | ChatQuote)[]
  onConsumed?: () => void
  openReference?: (item: SpaceReference) => void
  openMainReference?: (item: SpaceReference) => void
  sideToolbar?: HTMLElement | null
  promoteSide?: (sessionId: string | null) => void
  newSessionButton?: React.Ref<HTMLButtonElement>
  historyRef?: React.MutableRefObject<Snapshot["history"] | null>
  route?: AgentLocation
  onSkills?: () => void
  onNewSkill?: (name?: string) => void
  startingSkill?: string
  onSkillStarted?: () => void
  onNavigate?: (
    sessionId: string | null,
    replace?: boolean,
    entryId?: string
  ) => void
  onReveal?: () => void
  sessionHost?: HTMLElement | null
  spaceSwitcher?: React.ReactNode
  navigation?: React.ReactNode
  onExpand?: () => void
  onViewTurn?: (ids: string[], path?: string) => void
  onOpenPluginPage?: (key: string) => void
  onOpenPluginInSidebar?: (
    key: string,
    title: string,
    result?: PluginResult
  ) => void
  workspace?: AgentWorkspace
  spaceId: string
  visible: boolean
  readOnly?: boolean
  dirtyPaths?: string[]
  source: Source | null
  onClose: () => void
}
export type SessionStatus = {
  activity: AgentActivity["state"]
  snapshot?: Snapshot
  title: string
  running: boolean
  loading: boolean
  capturing: boolean
  keep: boolean
}
export type SessionSlot = {
  parentSessionId?: string
  sideId?: string
  parentLink?: string
  assignment?: Assignment
  channel: number
  initialSkill?: string
  initial?: string | null
  status?: SessionStatus
}
export type ArchiveResult = Extract<PiEvent, { type: "archive-result" }>
export type SessionProps = PanelProps & {
  revealSide: (id: string) => boolean
  onArchiveResult: (result: ArchiveResult) => void
  clearing: boolean
  slot: SessionSlot
  list: React.ComponentProps<typeof SessionList>
  report: (channel: number, status: SessionStatus) => void
  openers: React.MutableRefObject<Map<number, (id: string | null) => void>>
  drafts: React.MutableRefObject<Map<string, ChatDraft>>
  positions: React.MutableRefObject<Map<string, number>>
  selected: boolean
  onHistory: (rows: Snapshot["history"]) => void
}
