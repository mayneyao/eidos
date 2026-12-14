import { useEffect, useState } from "react"
import { splitReferences } from "../agent-references"
import { ArrowLeft, ArrowUpRight } from "lucide-react"
import type { PiActivity, PiMessage } from "../../../shared/agent/pi"
import type { WorkspaceTab } from "../../workspace-tabs"
import { useEidosLiteI18n } from "../../i18n"
import { describe, TaskGlyph, taskStatus } from "../conversation/agent-work"
import { renderSafeMarkdown } from "../../markdown-preview"

export type AgentWorkspace = {
  onLatestTurn?: (ids: string[]) => void
  onSessionFiles?: (files: string[]) => void
  open: (tab: WorkspaceTab) => void
  toggle: () => void
  toggleTitle?: string
  toggleShortcut?: string
  host: HTMLElement | null
  active?: WorkspaceTab
}
export const changes = new Set([
  "write",
  "edit",
  "space_write",
  "organize",
  "space_organize",
  "eidos_mutate",
  "eidos_schema",
  "eidos_view",
  "eidos_update_rows",
])
export function AgentInspector({
  workspace,
  messages,
}: {
  workspace: AgentWorkspace
  messages: PiMessage[]
}) {
  const { t } = useEidosLiteI18n()
  const calls = messages
    .flatMap((m) => (m.activity ? [m.activity] : []))
    .reverse()
  const tasks = calls.filter((c) => c.name === "subagent")
  const detail = tasks.find((c) => c.id === workspace.active?.entry)
  function status(c: PiActivity) {
    return taskStatus(c, t)
  }
  if (detail)
    return (
      <>
        <button onClick={() => workspace.open({ kind: "tasks" })}>
          <ArrowLeft />
          {t("Subagents")}
        </button>
        <h4>{status(detail)}</h4>
        <p className="task-user">{detail.target}</p>
        {detail.steps?.map((step) => (
          <p key={step.id}>
            <small>
              {describe(step, t)} · {step.total ?? status(step)}
            </small>
          </p>
        ))}
        {detail.answer && (
          <div className="pi-assistant task-answer">
            <div
              dangerouslySetInnerHTML={{
                __html: renderSafeMarkdown(detail.answer, true, false),
              }}
            />
          </div>
        )}
      </>
    )
  const groups = [
    tasks.filter((c) => c.status === "running"),
    tasks.filter((c) => c.status !== "running"),
  ]
  return (
    <>
      {groups.map((group, i) => (
        <div key={i}>
          <h4>
            {i ? t("Finished tasks") : t("Active tasks")} · {group.length}
          </h4>
          {!i && !group.length && <p>{t("No active subagents")}</p>}
          {group.map((c) => {
            return (
              <button
                key={c.id}
                title={c.target}
                onClick={() => workspace.open({ kind: "tasks", entry: c.id })}
              >
                <div className="task-avatar">
                  <TaskGlyph call={c} />
                </div>
                <span className="task-label">
                  <span>{c.target || t("Subagent")}</span>
                  {!i && c.steps?.length ? (
                    <small>{describe(c.steps[c.steps.length - 1], t)}</small>
                  ) : null}
                </span>
                <small data-status={c.status}>{status(c)}</small>
              </button>
            )
          })}
        </div>
      ))}
    </>
  )
}

// Preview uses a separate worker channel. It never sends a turn or changes the main chat.
let previewChannel = Number.MAX_SAFE_INTEGER - 2
export function SessionPreview({
  spaceId,
  id,
  navigate,
  entry,
}: {
  spaceId: string
  id: string
  entry?: string
  navigate: (id: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const [messages, setMessages] = useState<PiMessage[]>([])
  const [pending, setPending] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const channel = previewChannel--
    const off = window.eidosLite.onPiEvent((space, e) => {
      if (space !== spaceId || e.channel !== channel) return
      if (e.type === "ready") {
        if (e.id === id) setMessages(e.messages)
        else setFailed(true)
      } else if (e.type === "error") setFailed(true)
      else return
      setPending(false)
    })
    void window.eidosLite
      .piCommand(spaceId, { channel, type: "open", id })
      .catch(() => {
        setFailed(true)
        setPending(false)
      })
    return () => {
      off()
      void window.eidosLite
        .piCommand(spaceId, { type: "dispose", channel })
        .catch(() => {})
    }
  }, [spaceId, id])
  return (
    <div className="workspace-list">
      {pending ? (
        t("Working…")
      ) : failed ? (
        t("Session unavailable")
      ) : (
        <>
          <button onClick={() => navigate(id)}>
            <ArrowUpRight />
            {t("Open in Sessions")}
          </button>
          {messages.map(
            (m, i) =>
              !m.activity && (
                <p
                  ref={(node) => {
                    if (entry && m.entryId === entry)
                      node?.scrollIntoView?.({ block: "center" })
                  }}
                  key={m.entryId ?? i}
                  className={m.role === "user" ? "task-user" : ""}
                >
                  {m.role === "user" ? splitReferences(m.text).body : m.text}
                </p>
              )
          )}
        </>
      )}
    </div>
  )
}
