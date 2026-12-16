import { AgentSkillsPage } from "./settings/agent-skills"
import { AgentExtensionsPage } from "./settings/agent-extensions"
import { sessionLink } from "../../shared/agent/pi"
import { createPortal } from "react-dom"
import { AgentSessions, useSessionGroups } from "./sessions/agent-sessions"
import {
  SessionContextMenu,
  type SessionMenuTarget,
} from "./sessions/agent-session-menu"
import {
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useState,
} from "react"
import { History, PanelLeftOpen } from "lucide-react"
import type { PiEvent } from "../../shared/agent/pi"
import { useEidosLiteI18n } from "../i18n"
import type {
  Snapshot,
  ChatDraft,
  PanelProps,
  SessionStatus,
  SessionSlot,
  ArchiveResult,
} from "./panel-types"

import "./agent-panel.css"
import "./sessions/agent-sessions.css"

import { SessionPanel } from "./session-panel"
// Keep the list mounted while background sessions finish their turns.
export function AgentPanel(props: PanelProps) {
  const { t } = useEidosLiteI18n()
  // Consume only after the lazy panel has mounted.
  useEffect(() => {
    if (props.startingSkill) props.onSkillStarted?.()
  }, [props.startingSkill])
  const skillsOpen = props.route?.page === "skills"
  const extensionsOpen = props.route?.page === "extensions"
  const managing = skillsOpen || extensionsOpen
  const [skillDraft, setSkillDraft] = useState<string>()
  useEffect(() => {
    if (!skillsOpen) setSkillDraft(undefined)
  }, [skillsOpen])
  const organization = useSessionGroups(props.spaceId)
  const drafts = useRef(new Map<string, ChatDraft>())
  const positions = useRef(new Map<string, number>())
  const [unread, setUnread] = useState(new Set<string>())
  const previousRuns = useRef(new Set<string>())
  const openers = useRef(new Map<number, (id: string | null) => void>())
  const next = useRef(1)
  const [slots, setSlots] = useState<SessionSlot[]>([
    {
      channel: 0,
      // A file-first side chat can become the most recent session. Do not
      // resume it on a second worker when Sessions is first shown.
      initial:
        props.sideChat?.id && !props.route ? null : props.route?.sessionId,
      initialSkill: props.startingSkill,
    },
  ])
  const deliver = useCallback(
    (event: Extract<PiEvent, { type: "assignment" | "assignment-end" }>) => {
      const channel = next.current++
      setSlots((items) => {
        if (event.type === "assignment-end")
          return items.map((s) =>
            s.assignment?.token === event.token
              ? { ...s, assignment: undefined }
              : s
          )
        const assignment = event.assignment
        if (items.some((s) => s.assignment?.token === assignment.token))
          return items
        const found =
          assignment.target &&
          items.find((s) => s.status?.snapshot?.id === assignment.target)
        if (found)
          return items.map((s) => (s === found ? { ...s, assignment } : s))
        return [
          ...items,
          { channel, initial: assignment.target ?? null, assignment },
        ]
      })
    },
    []
  )
  // A queued notification can outlive its originating side panel.
  useLayoutEffect(
    () =>
      window.eidosLite.onPiEvent((space, event) => {
        if (
          space === props.spaceId &&
          (event.type === "assignment" || event.type === "assignment-end")
        )
          deliver(event)
      }),
    [props.spaceId, deliver]
  )
  const [context, setContext] = useState<SessionMenuTarget>()
  const [reveal, setReveal] = useState(0)
  const previousRoute = useRef(props.route)
  const [active, setActive] = useState(0)
  const [opening, setOpening] = useState<number>()
  const [history, setHistory] = useState<Snapshot["history"]>([])
  const deleted = useRef(new Set<string>())
  const [clearing, setClearing] = useState(false)
  const [archiveError, setArchiveError] = useState(false)
  const [result, setResult] = useState<ArchiveResult>()
  const [request, setRequest] = useState<{ id: string | null }>()
  const current = slots.find((s) => s.channel === active)!
  const pending = slots.find((s) => s.channel === opening)
  const sideId = props.sideChat?.id
  const side = sideId ? slots.find((s) => s.sideId === sideId) : undefined
  useLayoutEffect(() => {
    if (!sideId || side) return
    const parent =
      props.visible && !managing ? props.route?.sessionId : undefined
    const parentLink = parent
      ? sessionLink(
          current.status?.snapshot?.id === parent
            ? current.status.title
            : t("Sessions"),
          parent
        )
      : undefined
    const channel = next.current++
    setSlots((items) =>
      items.some((s) => s.sideId === sideId)
        ? items
        : [
            ...items,
            {
              channel,
              initial: null,
              sideId,
              parentLink,
              parentSessionId: parent ?? undefined,
            },
          ]
    )
  }, [
    sideId,
    side,
    props.visible,
    managing,
    props.route?.sessionId,
    current.status,
    t,
  ])
  const report = useCallback((channel: number, status: SessionStatus) => {
    setSlots((items) =>
      items.map((item) =>
        item.channel === channel ? { ...item, status } : item
      )
    )
  }, [])
  const runningIds = new Set<string>()
  const indicators = new Map<string, "waiting" | "failed" | "unread">()
  for (const id of unread) indicators.set(id, "unread")
  const rows = history.filter((row) => !deleted.current.has(row.id))
  for (const { status } of slots) {
    const id = status?.snapshot?.id
    if (!id) continue
    if (status.activity === "failed" || status.activity === "waiting")
      indicators.set(id, status.activity)
    if (!status.running && status.activity !== "queued") continue
    runningIds.add(id)
    if (!rows.some((row) => row.id === id))
      rows.unshift({ id, title: status.title })
  }
  useLayoutEffect(() => {
    const seen =
      props.visible && !managing ? current.status?.snapshot?.id : null
    const next = new Set(unread)
    for (const { status } of slots) {
      const id = status?.snapshot?.id
      if (!id) continue
      if (
        id === seen ||
        id === side?.status?.snapshot?.id ||
        runningIds.has(id)
      )
        next.delete(id)
      else if (previousRuns.current.has(id) && status.activity === "done")
        next.add(id)
    }
    previousRuns.current = runningIds
    if (next.size !== unread.size || [...next].some((id) => !unread.has(id)))
      setUnread(next)
  }, [slots, active, props.visible, managing, unread, side])
  useLayoutEffect(() => {
    const ref = props.historyRef
    if (!ref || !current.status?.snapshot) return
    ref.current = rows
    return () => {
      ref.current = null
    }
  }, [props.historyRef, slots, history, current.status])
  function activateSlot(target: SessionSlot) {
    if (target.sideId) {
      props.sideChat?.detach(target.sideId)
      // A file-first workspace reserves channel zero but has never mounted it.
      setSlots((items) =>
        items
          .filter(
            (item) =>
              item.channel !== 0 || item.status || props.visible || props.route
          )
          .map((item) =>
            item.channel === target.channel
              ? {
                  ...item,
                  sideId: undefined,
                  parentLink: undefined,
                  parentSessionId: undefined,
                }
              : item
          )
      )
    }
    setOpening(undefined)
    setActive(target.channel)
    setRequest(undefined)
  }
  useLayoutEffect(() => {
    if (!request) {
      if (pending?.status && !pending.status.loading) {
        setActive(pending.channel)
        setOpening(undefined)
      }
      return
    }
    const { id } = request
    const target = slots.find(
      (s) => id !== null && s.status?.snapshot?.id === id && !s.status.loading
    )
    if (target) {
      activateSlot(target)
      if (target.channel === active) openers.current.get(active)?.(id)
      return
    }
    if (slots.some((s) => !s.sideId && (!s.status || s.status.loading))) return
    const idle = [current, ...slots].find(
      (s) =>
        !s.sideId &&
        !s.assignment &&
        !s.status?.running &&
        !s.status?.capturing &&
        !s.status?.keep
    )
    if (idle) {
      // Keep the previous snapshot from replacing the requested URL before
      // the child reports its loading state or the new session.
      const status = idle.status!
      const switching = id !== null || !!status.snapshot?.messages.length
      setOpening(idle.channel === active ? undefined : idle.channel)
      setSlots((items) =>
        items.map((s) =>
          s === idle
            ? {
                ...s,
                initial: id,
                status: switching ? { ...status, loading: true } : status,
              }
            : s
        )
      )
      setRequest(undefined)
      openers.current.get(idle.channel)?.(id)
    } else {
      const channel = next.current++
      setSlots((items) => [...items, { channel, initial: id }])
      setOpening(channel)
      setRequest(undefined)
    }
  }, [request, slots, active, pending])
  useEffect(() => {
    if (
      (!current.status && !props.sideChat) ||
      current.status?.loading ||
      current.status?.running ||
      request ||
      pending
    )
      return
    setSlots((items) => {
      const retained = items.filter(
        (s) =>
          s.channel === active ||
          (s.sideId && props.sideChat?.ids.has(s.sideId)) ||
          s.assignment ||
          !s.status ||
          s.status.running ||
          s.status.loading ||
          s.status.keep ||
          s.status.capturing
      )
      return retained.length === items.length ? items : retained
    })
  }, [active, slots, request, pending, props.sideChat?.ids])
  const archived = organization.groups.archived
  const historyIds = new Set(rows.map((row) => row.id))
  const archiveIds = archived.filter((id) => historyIds.has(id))
  const archiveBlocked =
    !!request ||
    !!pending ||
    slots.some(
      (s) =>
        !s.status ||
        s.status.loading ||
        s.status.capturing ||
        (s.status.running && archiveIds.includes(s.status.snapshot?.id ?? ""))
    )
  function emptyArchive() {
    if (clearing || archiveBlocked || !archiveIds.length) return
    setClearing(true)
    setArchiveError(false)
    void window.eidosLite
      .piCommand(props.spaceId, {
        type: "delete-archived",
        ids: archiveIds,
        channel: active,
      })
      .catch(() => {
        setArchiveError(true)
        setClearing(false)
      })
  }
  useLayoutEffect(() => {
    if (!result) return
    setResult(undefined)
    setClearing(false)
    setArchiveError(result.failed)
    if (!result.deleted.length) return
    const removed = new Set(result.deleted)
    for (const id of removed) {
      deleted.current.add(id)
      drafts.current.delete(id)
      localStorage.removeItem("eidos.pi.bookmarks." + props.spaceId + "." + id)
    }
    organization.forget(removed)
    const retained = slots.filter(
      (s) => !removed.has(s.status?.snapshot?.id ?? "")
    )
    if (!retained.includes(current)) {
      if (!retained.some((s) => !s.sideId))
        retained.push({
          channel: next.current++,
          initial: rows.find((row) => !archived.includes(row.id))?.id ?? null,
        })
      setActive(retained.find((s) => !s.sideId)!.channel)
    }
    setSlots(retained)
  }, [result])
  function sessionForRoute(status?: SessionStatus) {
    const snapshot = status?.snapshot
    return snapshot?.id &&
      (snapshot.messages.length ||
        status?.running ||
        rows.some((row) => row.id === snapshot.id))
      ? snapshot.id
      : null
  }
  const snapshot = current.status?.snapshot
  const sessionId = sessionForRoute(current.status)
  useLayoutEffect(() => {
    const route = props.route
    const changed = previousRoute.current !== route
    previousRoute.current = route
    if (changed || !props.visible) setContext(undefined)
    if (!route || route.page) return
    if (props.startingSkill && changed) {
      const channel = next.current++
      setRequest(undefined)
      setOpening(undefined)
      setSlots((items) => [
        ...items,
        { channel, initial: null, initialSkill: props.startingSkill },
      ])
      setActive(channel)
      return
    }
    // History drives selection. A newly saved chat replaces its temporary URL.
    if (
      changed &&
      route.sessionId !== undefined &&
      (request ||
        pending ||
        current.status?.loading ||
        route.sessionId !== sessionId)
    ) {
      setRequest({
        id:
          route.sessionId && deleted.current.has(route.sessionId)
            ? null
            : route.sessionId,
      })
      return
    }
    if (
      !request &&
      !pending &&
      !current.status?.loading &&
      snapshot &&
      sessionId !== route.sessionId
    )
      props.onNavigate?.(sessionId, true)
  }, [props.route, props.visible, request, pending, current.status, sessionId])
  function open(id: string | null) {
    if (props.route && props.onNavigate && props.route.sessionId !== id)
      props.onNavigate(id)
    else setRequest({ id })
  }
  function revealSession() {
    props.onReveal?.()
    setReveal((n) => n + 1)
  }
  const list = {
    reveal,
    onReveal: revealSession,
    onMenu: setContext,
    archiveBlocked,
    archiveError,
    onEmptyArchive: emptyArchive,
    history: rows,
    organization,
    runningIds,
    indicators,
    selectedId: request
      ? request.id
      : pending
        ? pending.initial
        : current.status?.loading || !current.status
          ? current.initial
          : current.status.snapshot?.id,
    busy: clearing || !!current.status?.capturing,
    onOpen: open,
  }
  return (
    <>
      {side &&
        props.sideToolbar &&
        props.promoteSide &&
        createPortal(
          <button
            className="icon-button"
            title={t("Open in Sessions")}
            aria-label={t("Open in Sessions")}
            disabled={!side.status?.snapshot || side.status.loading}
            onClick={() => {
              if (!side.status?.snapshot) return
              activateSlot(side)
              props.promoteSide?.(sessionForRoute(side.status))
            }}
          >
            <PanelLeftOpen />
          </button>,
          props.sideToolbar
        )}
      {context && (
        <SessionContextMenu
          target={context}
          spaceId={props.spaceId}
          list={list}
          onDock={
            props.workspace
              ? (id, title) =>
                  props.workspace?.open({
                    kind: "session",
                    resource: id,
                    title,
                  })
              : undefined
          }
          onClose={() => setContext(undefined)}
        />
      )}
      {props.sessionHost &&
        createPortal(
          <AgentSessions
            {...list}
            onSkills={props.onSkills}
            skillsOpen={skillsOpen}
            extensionsOpen={extensionsOpen}
            newSessionButton={props.newSessionButton}
            spaceSwitcher={props.spaceSwitcher}
          />,
          props.sessionHost
        )}
      {managing && props.visible && (
        <section className="version-panel pi-main pi-skills-page">
          <header>
            {props.navigation}
            <strong>{extensionsOpen ? t("Pi extensions") : t("Skills")}</strong>
          </header>
          <div key={props.route?.page} className="pi-skills-scroll">
            {extensionsOpen ? (
              <AgentExtensionsPage />
            ) : (
              <AgentSkillsPage
                spaceId={props.spaceId}
                readOnly={props.readOnly}
                initialSource={skillDraft}
                onNewSkill={props.onNewSkill}
              />
            )}
          </div>
        </section>
      )}
      {slots.map((slot) => {
        if (
          props.sideChat &&
          !props.visible &&
          !props.route &&
          slot.channel === 0 &&
          !slot.status
        )
          return null
        const isSide = !!slot.sideId
        const inDock = isSide && slot === side && !!props.sideChat?.host
        return (
          <SessionPanel
            key={slot.channel}
            {...props}
            workspace={isSide ? undefined : props.workspace}
            openReference={
              isSide
                ? (props.openMainReference ?? props.openReference)
                : props.openReference
            }
            sessionHost={isSide ? null : props.sessionHost}
            route={isSide ? undefined : props.route}
            newSessionButton={isSide ? undefined : props.newSessionButton}
            skillDraft={inDock ? props.skillDraft : undefined}
            incoming={
              props.sideChat && !inDock
                ? !isSide && active === slot.channel
                  ? props.mainIncoming
                  : undefined
                : props.incoming
            }
            onClose={
              isSide && props.sideChat ? props.sideChat.hide : props.onClose
            }
            onReviewSkill={
              props.onSkills
                ? (source) => {
                    setSkillDraft(source)
                    props.onSkills?.()
                  }
                : undefined
            }
            selected={inDock || active === slot.channel}
            visible={
              inDock || (props.visible && !managing && active === slot.channel)
            }
            slot={slot}
            revealSide={(id) => {
              if (
                !props.sideChat?.show ||
                !slots.some(
                  (s) =>
                    s.sideId &&
                    props.sideChat?.ids.has(s.sideId) &&
                    s.status?.snapshot?.id === id
                )
              )
                return false
              props.sideChat.show()
              return true
            }}
            list={list}
            drafts={drafts}
            positions={positions}
            openers={openers}
            report={report}
            onHistory={setHistory}
            onArchiveResult={setResult}
            clearing={clearing}
          />
        )
      })}
    </>
  )
}
