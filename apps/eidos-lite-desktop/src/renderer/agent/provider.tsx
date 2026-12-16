import type { WorkspaceDock } from "../workspace-tabs"
import {
  createContext,
  useContext,
  useRef,
  useCallback,
  useState,
  useLayoutEffect,
  useEffect,
  type ReactNode,
  type MutableRefObject,
} from "react"
import type { PiHistory } from "../../shared/agent/pi"
import type {
  WorkspaceResource,
  ResourceQuote as ChatQuote,
} from "../../shared/workbench-resources"
import {
  replaceNavigationLocation,
  type NavigationLocation,
  type NavigationSnapshot,
} from "../navigation-history"

function useSessionState() {
  const [agentPanel, setAgentPanel] = useState<"closed" | "sessions" | null>(
    null
  )
  const [sessionList, setSessionList] = useState<HTMLDivElement | null>(null)
  const newSessionButton = useRef<HTMLButtonElement>(null)
  // This is a one-shot action. History navigation must never resend it.
  const [incoming, setIncoming] = useState<{
    sideId: string
    space: string
    items: WorkspaceResource[]
    skillDraft?: string
  }>()
  const [mainIncoming, setMainIncoming] = useState<ChatQuote[]>()
  const [startingSkill, setStartingSkill] = useState<string>()
  const chatHistory = useRef<PiHistory | null>(null)
  const documentBeforeAgent = useRef<NavigationLocation>(null)
  const [sideHost, setSideHost] = useState<HTMLDivElement | null>(null)

  return {
    agentPanel,
    setAgentPanel,
    sessionList,
    setSessionList,
    newSessionButton,
    incoming,
    setIncoming,
    mainIncoming,
    setMainIncoming,
    startingSkill,
    setStartingSkill,
    chatHistory,
    documentBeforeAgent,
    sideHost,
    setSideHost,
  }
}
const AgentContext = createContext<ReturnType<typeof useSessionState> | null>(
  null
)
export function AgentProvider({ children }: { children: ReactNode }) {
  const value = useSessionState()
  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
}
function useSessions() {
  const state = useContext(AgentContext)
  if (!state) throw new Error("Missing AgentProvider")
  return state
}
export function useAgentWorkspace(
  spaceId: string | undefined,
  agentPluginEnabled: boolean,
  sessionId?: string | null
) {
  const state = useSessions()
  const {
    setIncoming,
    setStartingSkill,
    setAgentPanel,
    documentBeforeAgent,
    setMainIncoming,
  } = state
  useEffect(() => setIncoming(undefined), [spaceId, agentPluginEnabled])
  useEffect(() => {
    if (!agentPluginEnabled) setStartingSkill(undefined)
  }, [agentPluginEnabled, spaceId])
  useEffect(() => {
    setAgentPanel(null)
    documentBeforeAgent.current = null
  }, [spaceId])
  const leaveSessions = useCallback(() => {
    if (spaceId) localStorage.removeItem("eidos.pi.surface." + spaceId)
    setAgentPanel((current) => (current === "sessions" ? "closed" : current))
  }, [spaceId])
  useEffect(
    () => setMainIncoming(undefined),
    [spaceId, sessionId, agentPluginEnabled]
  )

  return { ...state, leaveSessions }
}
export function useAgentNavigation({
  spaceId,
  agentPluginEnabled,
  agentFirst,
  loadedPlugins,
  navigationSnapshot,
  navigationSnapshotRef,
  setNavigationSnapshot,
  recordNavigationLocation,
  leaveSessions,
  bindScope,
}: {
  spaceId?: string
  agentPluginEnabled: boolean
  agentFirst: boolean
  loadedPlugins: { agent: boolean } | null
  navigationSnapshot: NavigationSnapshot | null
  navigationSnapshotRef: MutableRefObject<NavigationSnapshot | null>
  setNavigationSnapshot: (next: NavigationSnapshot) => void
  recordNavigationLocation: (
    location: NavigationLocation,
    restore?: boolean
  ) => void
  leaveSessions: () => void
  bindScope: (from: string, to: string) => void
}) {
  const { documentBeforeAgent, setAgentPanel } = useSessions()
  const mergeLocation = navigationSnapshot?.location
  const agentRoute =
    typeof mergeLocation === "object" && mergeLocation?.type === "agent"
      ? mergeLocation
      : undefined
  const navigateAgent = useCallback(
    (
      sessionId: string | null | undefined,
      replace = false,
      entryId?: string
    ) => {
      const current = navigationSnapshotRef.current
      if (!current || !spaceId || !agentPluginEnabled) return
      const location = { type: "agent" as const, sessionId, entryId }
      if (!replace) return recordNavigationLocation(location, false)
      if (
        typeof current.location !== "object" ||
        current.location?.type !== "agent"
      )
        return
      if (current.location.sessionId === null && sessionId)
        bindScope("chat:new", "chat:" + sessionId)
      const next = replaceNavigationLocation(current, spaceId, location)
      navigationSnapshotRef.current = next
      setNavigationSnapshot(next)
    },
    [spaceId, agentPluginEnabled, recordNavigationLocation, bindScope]
  )
  useLayoutEffect(() => {
    if (!spaceId || !navigationSnapshot || !loadedPlugins) return
    if (agentRoute) {
      if (!agentPluginEnabled) {
        const next = replaceNavigationLocation(
          navigationSnapshot,
          spaceId,
          documentBeforeAgent.current
        )
        navigationSnapshotRef.current = next
        setNavigationSnapshot(next)
        setAgentPanel(null)
        return
      }
      if (!agentFirst)
        localStorage.setItem("eidos.pi.surface." + spaceId, "sessions")
      setAgentPanel("sessions")
    } else if (
      mergeLocation === null ||
      typeof mergeLocation === "string" ||
      mergeLocation?.type === "file" ||
      mergeLocation?.type === "record"
    ) {
      documentBeforeAgent.current = mergeLocation
    }
  }, [spaceId, navigationSnapshot, loadedPlugins, agentFirst])
  const restoredAgentSpace = useRef<string | null>(null)
  useEffect(() => {
    if (!agentPluginEnabled || !spaceId) {
      restoredAgentSpace.current = null
      return
    }
    const key = "eidos.pi.surface." + spaceId
    // A default landing page is not a manual choice to restore later.
    if (agentFirst) localStorage.removeItem(key)
    if (restoredAgentSpace.current === spaceId) return
    restoredAgentSpace.current = spaceId
    const current = navigationSnapshotRef.current
    if (current?.location !== null) return
    if (!agentFirst) {
      if (localStorage.getItem(key) === "sessions") navigateAgent(undefined)
      return
    }
    const next = replaceNavigationLocation(current, spaceId, { type: "agent" })
    navigationSnapshotRef.current = next
    setNavigationSnapshot(next)
  }, [agentFirst, agentPluginEnabled, spaceId, navigateAgent])
  const returnToDocument = useCallback(() => {
    leaveSessions()
    if (agentRoute) recordNavigationLocation(documentBeforeAgent.current, false)
  }, [agentRoute, leaveSessions, recordNavigationLocation])
  return { navigateAgent, returnToDocument }
}

export function useSessionEvents(
  spaceId: string | undefined,
  enabled: boolean,
  openSessions: (id: string | null) => void,
  loadedPlugins: { agent: boolean } | null
) {
  useEffect(() => {
    if (!enabled || !spaceId) return
    return window.eidosLite.onPiOpenSession?.((id, session) => {
      if (spaceId === id) openSessions(session)
    })
  }, [spaceId, enabled, openSessions])
  useEffect(() => {
    if (spaceId && enabled && loadedPlugins)
      window.eidosLite.piSessionReady?.(spaceId)
  }, [spaceId, enabled, loadedPlugins])
}

export function useAgentResources({
  dock,
  dockVisible,
  spaceId,
  launchSpace,
  enabled,
  blocked,
  mainChat,
}: {
  dock: WorkspaceDock
  dockVisible: boolean
  spaceId?: string
  launchSpace: { readonly current: { id: string } | null | undefined }
  enabled: boolean
  blocked: boolean
  mainChat: boolean
}) {
  const {
    incoming,
    setIncoming,
    mainIncoming,
    setMainIncoming,
    setAgentPanel,
    sideHost,
  } = useSessions()
  const sideTab = dock.tabs.find((tab) => tab.kind === "side-chat")
  const showSideChat = useCallback(() => {
    if (!enabled) return
    setAgentPanel((prev) => prev ?? "closed")
    const entry = sideTab?.entry ?? crypto.randomUUID()
    dock.open({ kind: "side-chat", entry })
    return entry
  }, [enabled, sideTab, dock.open])

  const addToChat =
    enabled && !blocked && spaceId
      ? (items: WorkspaceResource[], skillDraft?: string) => {
          if (
            (!items.length && !skillDraft) ||
            launchSpace.current?.id !== spaceId
          )
            return
          const sideId = showSideChat()
          if (!sideId) return
          setIncoming((prev) => ({
            space: spaceId,
            sideId,
            skillDraft:
              skillDraft ??
              (prev?.space === spaceId && prev.sideId === sideId
                ? prev.skillDraft
                : undefined),
            items: [
              ...(prev?.space === spaceId && prev.sideId === sideId
                ? prev.items
                : []),
              ...items,
            ],
          }))
          dock.setMax(false)
        }
      : undefined
  const share = addToChat
    ? (item: ChatQuote, side?: boolean) => {
        if (side || !mainChat) addToChat([item])
        else {
          dock.setMax(false)
          setMainIncoming((prev) => [...(prev ?? []), item])
        }
      }
    : undefined
  return {
    showSideChat,
    addToChat,
    share,
    delivery: {
      sideChat: {
        show: showSideChat,
        ask: addToChat,
        ids: dock.entries.get("side-chat") ?? new Set<string>(),
        id:
          dockVisible && dock.active?.kind === "side-chat"
            ? dock.active.entry
            : undefined,
        host: sideHost,
        detach: (id: string) => dock.detachEntry("side-chat", id),
        hide: dock.hide,
      },
      skillDraft:
        incoming?.space === spaceId && incoming?.sideId === sideTab?.entry
          ? incoming?.skillDraft
          : undefined,
      incoming:
        incoming &&
        incoming.space === spaceId &&
        incoming.sideId === sideTab?.entry
          ? incoming.items
          : undefined,
      mainIncoming,
      onConsumed: () => {
        setIncoming(undefined)
        setMainIncoming(undefined)
      },
    },
  }
}
