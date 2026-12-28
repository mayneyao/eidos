import {
  AudioLines,
  ImageIcon,
  PanelRightOpen,
  Flower,
  Orbit,
  Layers,
  BookOpen,
  Globe,
  FileSearch,
  SearchCheck,
  SquareTerminal,
  FolderOpen,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  Pencil,
  Puzzle,
  Search,
  Table2,
} from "lucide-react"
import { PluginPage } from "../../plugin-workspace"
import type { PanelProps } from "../panel-types"
import { Fragment, useEffect, useState, type ReactNode } from "react"
import { webTools } from "../../../shared/agent/pi"
import type { PiActivity, PiMessage } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"

export function conversationRows(messages: PiMessage[]) {
  const rows: (PiMessage & { work?: PiMessage[]; previousModel?: string })[] =
    []
  let previousModel: string | undefined
  for (let i = 0; i < messages.length; ) {
    const user = messages[i++]
    if (user.role !== "user") {
      rows.push(user)
      continue
    }
    rows.push(
      user.turnModel && previousModel && user.turnModel !== previousModel
        ? { ...user, previousModel }
        : user
    )
    if (user.turnModel) previousModel = user.turnModel
    const start = i
    while (i < messages.length && messages[i].role !== "user") i++
    const reply = messages.slice(start, i)
    if (!reply.some((m) => m.activity)) {
      rows.push(...reply)
      continue
    }
    const final = reply.at(-1)?.activity ? undefined : reply.pop()
    rows.push({
      role: "assistant",
      text: "",
      work: reply,
      durationMs: user.durationMs,
    })
    if (final) rows.push(final)
  }
  return rows
}
function toolLabel(call: PiActivity) {
  switch (call.name) {
    case "generate_image":
      return call.status === "running"
        ? "Generating image"
        : call.status === "done"
          ? "Generated image"
          : "Generate image"
    case "space_transcribe":
      return call.status === "running"
        ? "Transcribing audio"
        : call.status === "done"
          ? "Transcribed audio"
          : "Transcribe audio"
    case "web_search":
      return call.status === "done" ? "Searched the web" : "Web search"
    case "fetch_content":
      return "Read web pages"
    case "get_search_content":
      return call.status === "done"
        ? "Reviewed search results"
        : "Review search results"
    case "web_enable":
      return call.status === "done" ? "Enabled web tools" : "Enable web tools"
    case "source_check":
      return call.status === "done" ? "Checked sources" : "Check sources"
    case "session_search":
      return "Search sessions"
    case "session_read":
      return "Read session"
    case "session_create":
      return "New session"
    case "session_send":
      return "Send message"
    case "subagent":
      return "Subagent"
    case "bash":
      return call.status === "running"
        ? "Running command"
        : call.status === "done"
          ? "Ran a command"
          : "Command"
    case "ls":
      return "Listed files"
    case "read_context":
      return "Read current file"
    case "read":
      return "Read file"
    case "find":
    case "grep":
      return "Search Space"
    case "space_files":
      return call.target && !call.action ? "Read file" : "Search Space"
    case "eidos_query":
      if (call.action === "preview_formula") return "Preview formula"
      return "Query table"
    case "eidos_mutate":
      if (["create", "update", "duplicate"].includes(call.action ?? ""))
        return "Save view"
      if (call.action === "insert_rows" || call.action === "insert_row")
        return "Insert rows"
      if (call.action?.includes("row")) return "Update rows"
      if (call.action === "add_formula") return "Add formula"
      if (call.action === "update_formula") return "Edit formula"
      return "Edit schema"
    case "eidos_view":
      return "Save view"
    case "eidos_schema":
      if (call.action === "add_formula") return "Add formula"
      if (call.action === "update_formula") return "Edit formula"
      return "Edit schema"
    case "eidos_update_rows":
      return "Update rows"
    case "organize":
      if (call.action === "trash") return "Move to Trash"
      if (call.action === "rename") return "Rename"
      if (call.action === "mkdir") return "New folder"
      if (call.action === "copy") return "Copy"
      return "Move files"
    case "space_organize":
      return "Move files"
    case "edit":
    case "write":
    case "space_write":
      return "Edit file"
    case "edit_plugin":
      return "Edit plugin"
    case "build_plugin":
      return "Build plugin"
    default:
      return call.name
  }
}
function toolIcon(call: PiActivity) {
  if (call.name === "web_search" || call.name === "web_enable") return Globe
  if (call.name === "fetch_content" || call.name === "get_search_content")
    return FileSearch
  if (call.name === "source_check") return SearchCheck
  if (call.name.startsWith("session_") || call.name === "subagent")
    return BookOpen
  if (call.name.startsWith("eidos_")) return Table2
  switch (call.name) {
    case "bash":
      return SquareTerminal
    case "generate_image":
      return ImageIcon
    case "space_transcribe":
      return AudioLines
    case "read":
    case "read_context":
      return BookOpen
    case "ls":
    case "organize":
    case "space_organize":
      return FolderOpen
    case "find":
    case "grep":
    case "space_files":
      return Search
    case "edit_plugin":
    case "build_plugin":
      return Puzzle
    default:
      return Pencil
  }
}
function category(call: PiActivity) {
  switch (call.name) {
    case "bash":
      return "Ran commands"
    case "read":
    case "read_context":
      return "Read files"
    case "edit":
    case "write":
    case "space_write":
      return "Edited files"
    case "find":
    case "grep":
    case "ls":
      return "Searched files"
    default:
      return toolLabel(call)
  }
}
type Translate = ReturnType<typeof useEidosLiteI18n>["t"]
export function describe(call: PiActivity, t: Translate, compact = false) {
  const { target, scope, name, status } = call
  if (name === "generate_image" && call.referencePaths?.length) {
    const count = call.referencePaths.length
    const loaded = call.referencesLoaded ?? 0
    if (status === "running" && loaded < count)
      return t("Reading reference image {index}/{count}", {
        index: loaded + 1,
        count,
      })
    return [t(toolLabel(call)), t("Reference images: {count}", { count })].join(
      " · "
    )
  }
  if (webTools.has(name)) {
    const count = call.webCount
    const amount =
      count === undefined || status !== "done"
        ? ""
        : name === "fetch_content"
          ? t(count === 1 ? "1 page" : "{count} pages", { count })
          : t(count === 1 ? "1 result" : "{count} results", { count })
    return [t(toolLabel(call)), target, amount].filter(Boolean).join(" · ")
  }
  if (call.preview)
    return [
      t("Action preview"),
      target,
      call.total ? t("{count} records", { count: call.total }) : "",
    ]
      .filter(Boolean)
      .join(" · ")
  if (
    name === "eidos_mutate" &&
    status === "done" &&
    call.total &&
    (call.action === "insert_rows" ||
      call.action === "update_rows" ||
      call.action === "insert_row" ||
      call.action === "update_row")
  )
    return [
      t(
        call.action === "insert_rows" || call.action === "insert_row"
          ? "Inserted {count} records"
          : "Updated {count} records",
        { count: call.total }
      ),
      target,
    ]
      .filter(Boolean)
      .join(" · ")
  if (!target) return t(toolLabel(call))
  if (status !== "done" && name !== "bash")
    return [t(name === "write" ? "Create" : toolLabel(call)), target, scope]
      .filter(Boolean)
      .join(" · ")
  const file = compact ? (target.split("/").at(-1) ?? target) : target
  switch (name) {
    case "bash":
      return t(
        status === "running"
          ? "Running {command}"
          : status === "done"
            ? "Ran {command}"
            : "Command · {command}",
        { command: target }
      )
    case "read":
    case "read_context":
      return t("Read {file}", { file })
    case "edit":
      return t("Edited {file}", { file })
    case "write":
      return t("Created {file}", { file })
    case "grep":
    case "find":
      return scope
        ? t("Searched for {pattern} in {scope}", { pattern: target, scope })
        : t("Searched for {pattern}", { pattern: target })
    case "ls":
      return t("Listed files in {folder}", {
        folder: target === "." ? t("Space root") : target,
      })
    default:
      return [t(toolLabel(call)), target].join(" ")
  }
}
type Jump = (id: string, entryId?: string) => void
export function TaskGlyph({ call }: { call: PiActivity }) {
  const index =
    Array.from(call.id).reduce(
      (hash, ch) => (hash * 31 + ch.charCodeAt(0)) >>> 0,
      0
    ) % 3
  const Icon = [Flower, Orbit, Layers][index]
  return (
    <Icon
      aria-hidden="true"
      className={call.status === "running" ? "pi-spin" : undefined}
      style={{
        color: ["var(--accent-strong)", "var(--warning)", "var(--success)"][
          index
        ],
      }}
    />
  )
}

export function taskStatus(call: PiActivity, t: Translate) {
  return t(
    call.status === "running"
      ? "Working…"
      : call.status === "done"
        ? "Completed"
        : call.status === "failed"
          ? "Failed"
          : "Interrupted"
  )
}

function CallRows({
  calls,
  onInspect,
  onJump,
}: {
  calls: PiActivity[]
  onInspect?: (call: PiActivity) => void
  onJump?: Jump
}) {
  const { t } = useEidosLiteI18n()
  return (
    <>
      {calls.map((call) => {
        const Action = toolIcon(call)
        const label = describe(call, t)
        const error = call.status === "failed" || call.status === "interrupted"
        return (
          <Fragment key={call.id}>
            <div className="pi-call" title={label}>
              <Action />
              {onInspect && call.filePath ? (
                <button
                  className="pi-session-reference"
                  onClick={() => onInspect(call)}
                >
                  {label}
                </button>
              ) : (
                <span>{label}</span>
              )}
              {call.sessionId && onJump && (
                <button
                  className="pi-session-reference"
                  onClick={() => onJump(call.sessionId!, call.entryId)}
                >
                  {t("Open in Sessions")}
                </button>
              )}
              {call.status === "running" && (
                <LoaderCircle className="pi-spin" aria-label={t("Working…")} />
              )}
              {error && (
                <small className="pi-failed">
                  {t(call.status === "failed" ? "Failed" : "Interrupted")}
                </small>
              )}
            </div>
            {call.domains?.some((host) => host !== call.target) && (
              <div className="pi-web-domains">
                {call.domains
                  .filter((host) => host !== call.target)
                  .map((host) => (
                    <span key={host}>{host}</span>
                  ))}
              </div>
            )}
          </Fragment>
        )
      })}
    </>
  )
}

function SubagentWork({
  call,
  inspectTasks,
  onInspect,
  render,
}: {
  call: PiActivity
  inspectTasks: boolean
  onInspect?: (call: PiActivity) => void
  render: (text: string) => ReactNode
}) {
  const { t } = useEidosLiteI18n()
  const label = call.target || t("Subagent")
  const detail = call.target ? `${t("Subagent")} · ${call.target}` : label
  const error = call.status === "failed" || call.status === "interrupted"
  return (
    <details className="pi-subagent">
      <summary title={label}>
        <TaskGlyph call={call} />
        <span>{label}</span>
        <small className={error ? "pi-failed" : undefined}>
          {taskStatus(call, t)}
        </small>
        <ChevronRight className="pi-disclosure" />
      </summary>
      <div className="pi-call-list">
        <div className="pi-call">
          <TaskGlyph call={call} />
          {inspectTasks && onInspect ? (
            <button
              className="pi-session-reference"
              onClick={() => onInspect(call)}
              title={label}
            >
              {detail}
            </button>
          ) : (
            <span>{detail}</span>
          )}
        </div>
        <CallRows calls={call.steps ?? []} onInspect={onInspect} />
        {(!inspectTasks || !onInspect) && call.answer && (
          <div className="pi-assistant">{render(call.answer)}</div>
        )}
      </div>
    </details>
  )
}

function Calls({
  calls,
  onJump,
  onInspect,
}: {
  calls: PiActivity[]
  onJump?: Jump
  onInspect?: (call: PiActivity) => void
}) {
  const { t, locale } = useEidosLiteI18n()
  const first = calls[0],
    Icon = toolIcon(first)
  const problem = calls.find(
    (c) => c.status === "failed" || c.status === "interrupted"
  )
  const pending = calls.some((c) => c.status === "running")
  const groups = [...new Set(calls.map(category))]
  const commands = calls.filter((c) => c.name === "bash")
  const title =
    calls.length === 1
      ? describe(first, t, true)
      : groups
          .map((key, i) => {
            const text = t(
              key !== "Ran commands"
                ? key
                : commands.some((c) => c.status === "running")
                  ? "Running command"
                  : commands.some((c) => c.status !== "done")
                    ? "Command"
                    : commands.length === 1
                      ? "Ran a command"
                      : key
            )
            return i && locale === "en"
              ? text.charAt(0).toLowerCase() + text.slice(1)
              : text
          })
          .join(locale === "zh" || locale === "ja" ? "、" : ", ")
  if (calls.length === 1 && first.name === "bash") {
    return (
      <div className="pi-call pi-single-command" title={title}>
        <Icon />
        <span>{title}</span>
        {pending && (
          <LoaderCircle className="pi-spin" aria-label={t("Working…")} />
        )}
        {problem && (
          <small className="pi-failed">
            {t(problem.status === "failed" ? "Failed" : "Interrupted")}
          </small>
        )}
      </div>
    )
  }
  return (
    <details className="pi-calls">
      <summary title={title}>
        <Icon />
        <span>{title}</span>
        {problem && (
          <CircleAlert
            className="pi-failed"
            aria-label={t(
              problem.status === "failed" ? "Failed" : "Interrupted"
            )}
          />
        )}
        {pending && (
          <LoaderCircle className="pi-spin" aria-label={t("Working…")} />
        )}
        <ChevronRight className="pi-disclosure" />
      </summary>
      <div className="pi-call-list">
        <CallRows calls={calls} onInspect={onInspect} onJump={onJump} />
      </div>
    </details>
  )
}
export function Elapsed({
  start,
  duration,
}: {
  start?: number
  duration?: number
}) {
  const { t } = useEidosLiteI18n()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!start) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [start])
  if (!start && duration === undefined) return t("Activity")
  const seconds = Math.max(
    0,
    Math.round((start ? now - start : (duration ?? 0)) / 1000)
  )
  const time =
    seconds < 60
      ? t("{n}s", { n: seconds })
      : t("{m}m {s}s", { m: Math.floor(seconds / 60), s: seconds % 60 })
  return start
    ? t("Working · {time}", { time })
    : t("Worked for {time}", { time })
}
type ResultProps = {
  sessionId?: string
  openResult?: PanelProps["onOpenPluginInSidebar"]
}
function InteractiveResult({
  card,
  sessionId,
  openResult,
}: { card: NonNullable<PiActivity["card"]> } & ResultProps) {
  const { t } = useEidosLiteI18n()
  const [expanded, setExpanded] = useState(false)
  const link = card.result
  if (!link) return null
  const key = card.plugin + "/" + link.view
  const result = {
    sessionId,
    tool: link.tool,
    hash: link.hash,
    json: link.json,
    inline: true,
  }
  return (
    <>
      <div className="pi-result-actions">
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <ChevronRight size={14} />
          {t(expanded ? "Show less" : "Show more")}
        </button>
        {openResult && (
          <button
            onClick={() => {
              openResult(key, card.title, { ...result, inline: false })
              setExpanded(false)
            }}
          >
            <PanelRightOpen size={14} />
            {t("Open in sidebar")}
          </button>
        )}
      </div>
      {expanded && (
        <div className="pi-inline-result">
          <PluginPage
            pageKey={key}
            resultBinding={result}
            onClose={() => setExpanded(false)}
            onNavigate={() => {}}
          />
        </div>
      )}
    </>
  )
}
export function AgentWork({
  renderReference,
  sessionId,
  openResult,
  previewsOnly,
  renderChange,
  onInspect,
  inspectTasks = true,
  onJump,
  work,
  live,
  duration,
  render,
}: {
  renderReference?: (path: string) => ReactNode
  inspectTasks?: boolean
  onInspect?: (call: PiActivity) => void
  work: PiMessage[]
  previewsOnly?: boolean
  renderChange?: (call: PiActivity) => ReactNode
  onJump?: Jump
  live?: boolean
  duration?: number
  render: (text: string) => ReactNode
} & ResultProps) {
  const { t } = useEidosLiteI18n()
  const [expanded, setExpanded] = useState(false)
  const changed = work.flatMap(({ activity }) =>
    activity?.changeId &&
    activity.status === "done" &&
    (!previewsOnly || activity.preview)
      ? [activity]
      : []
  )
  const blocks: ReactNode[] = []
  let calls: PiActivity[] = []
  function flush() {
    if (calls.length)
      blocks.push(
        <Calls
          key={calls[0].id}
          calls={calls}
          onInspect={onInspect}
          onJump={onJump}
        />
      )
    calls = []
  }
  const imageTurn = work.some(
    (item) => item.activity?.name === "generate_image"
  )
  for (const item of work) {
    if (item.activity?.name === "generate_image") {
      flush()
      const call = item.activity
      blocks.push(
        <div key={call.id}>
          <CallRows calls={[call]} />
          {!!call.referencePaths?.length && (
            <div className="pi-image-references">
              {call.referencePaths.map((path, i) => (
                <Fragment key={i}>
                  {renderReference?.(path) ?? (
                    <span title={path}>{path.split("/").at(-1)}</span>
                  )}
                </Fragment>
              ))}
            </div>
          )}
        </div>
      )
    } else if (item.activity?.name === "subagent") {
      flush()
      blocks.push(
        <SubagentWork
          inspectTasks={inspectTasks}
          key={item.activity.id}
          call={item.activity}
          onInspect={onInspect}
          render={render}
        />
      )
    } else if (item.activity && imageTurn) {
      blocks.push(
        <CallRows
          key={item.activity.id}
          calls={[item.activity]}
          onInspect={onInspect}
          onJump={onJump}
        />
      )
    } else if (item.activity) calls.push(item.activity)
    else {
      flush()
      blocks.push(
        <div
          key={blocks.length}
          className="pi-assistant"
          data-chat-entry={item.entryId}
        >
          {render(item.text)}
        </div>
      )
    }
  }
  flush()
  return (
    <>
      {live ? (
        <div className="pi-work pi-steps">{blocks}</div>
      ) : (
        <details
          className="pi-work"
          open={work.some(
            ({ activity }) =>
              activity?.name === "subagent" && activity.status === "running"
          )}
        >
          <summary>
            <Elapsed duration={duration} />
            <ChevronRight className="pi-disclosure" />
          </summary>
          <div className="pi-steps">{blocks}</div>
        </details>
      )}
      {work.map(({ activity }) => {
        const card = activity?.card
        if (!card || activity.status !== "done") return null
        return (
          <div key={activity.id} className="pi-result-card">
            <div>
              <Puzzle size={15} />
              <strong>{card.title}</strong>
              <small>{card.plugin}</small>
            </div>
            <dl>
              {card.fields.map(({ label, value }, i) => (
                <div key={i}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {card.result && (
              <InteractiveResult
                card={card}
                sessionId={sessionId}
                openResult={openResult}
              />
            )}
          </div>
        )
      })}
      {renderChange && changed.length > 0 && (
        <details
          className="pi-work pi-changes"
          onToggle={(e) => setExpanded(e.currentTarget.open)}
        >
          <summary>
            <Pencil />
            {t(
              changed.every((item) => item.preview)
                ? "Action preview"
                : "Changes"
            )}{" "}
            · {changed.length}
            <ChevronRight className="pi-disclosure" />
          </summary>
          {expanded && changed.map(renderChange)}
        </details>
      )}
    </>
  )
}
