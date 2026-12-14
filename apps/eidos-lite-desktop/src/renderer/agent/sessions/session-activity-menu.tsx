import {
  Bot,
  File,
  FilePenLine,
  ListTree,
  MessageSquare,
  Globe,
} from "lucide-react"
import type { PiActivity, PiHistory, PiMessage } from "../../../shared/agent/pi"
import { changes, type AgentWorkspace } from "./agent-inspector"
import { useEidosLiteI18n } from "../../i18n"
import { ActivityMenu } from "../../space-activity-menu"
import { SessionImage, type ImageHost } from "./session-image"
import { splitReferences, type SpaceReference } from "../agent-references"
import { useState } from "react"

type Props = {
  openReference?: (reference: SpaceReference) => void
  imageHost: ImageHost
  messages: PiMessage[]
  history: PiHistory
  id?: string | null
  open: AgentWorkspace["open"]
}

export function SessionActivityMenu(props: Props) {
  const { t } = useEidosLiteI18n()
  return (
    <ActivityMenu
      className="icon-button"
      title={t("Session activity")}
      aria-label={t("Session activity")}
      content={() => <SessionItems {...props} />}
    >
      <ListTree />
    </ActivityMenu>
  )
}

function SessionItems({
  messages,
  history,
  id,
  open,
  imageHost,
  openReference,
}: Props) {
  const [all, setAll] = useState(false)
  const pictures: { message: PiMessage; index: number; key: string }[] = []
  const { t } = useEidosLiteI18n()
  const edited = new Set<string>()
  const sources = new Set<string>()
  const websites = new Map<string, string>()
  const references = new Map<string, SpaceReference>()
  const tasks: PiActivity[] = []
  const related = new Map<string, { title: string; entry?: string }>()
  function link(key: string, entry?: string, title?: string) {
    if (key !== id && !related.has(key))
      related.set(key, {
        entry,
        title: history.find((s) => s.id === key)?.title || title || key,
      })
  }
  function collect(call: PiActivity) {
    if (call.name === "subagent") {
      tasks.push(call)
      call.steps?.forEach(collect)
    }
    if (call.sessionId) link(call.sessionId, call.entryId)
    if (call.status !== "done") return
    if (changes.has(call.name)) {
      for (const path of call.changedPaths ??
        (call.filePath ? [call.filePath] : []))
        edited.add(path)
    } else if (call.filePath && call.filePath !== ".")
      sources.add(call.filePath)
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === "user") {
      for (let index = 0; index < (m.imageCount ?? 0); index++)
        pictures.push({
          message: m,
          index,
          key: (m.entryId ?? i) + "-" + index,
        })
      for (const ref of splitReferences(m.text).refs)
        if (typeof ref !== "string" && "chatQuote" in ref && ref.web) {
          if (!websites.has(ref.web.url))
            websites.set(ref.web.url, ref.web.title || ref.web.url)
        } else if (typeof ref !== "string" && "path" in ref) {
          sources.add(ref.path)
          if (!references.has(ref.path)) references.set(ref.path, ref)
        }
    }
    if (m.activity) collect(m.activity)
    if (m.attachment) sources.add(m.attachment.split(" / ")[0])
    if (m.role === "user")
      for (const match of m.text.matchAll(
        /@\[([^\]\n]*)\]\(session:([\w-]+)(?:\/([\w-]+))?\)/g
      ))
        link(match[2], match[3], match[1])
  }
  for (const path of edited) sources.delete(path)
  function files(paths: Set<string>, label: string, Icon: typeof File) {
    const images = paths === sources ? pictures : []
    const pages = paths === sources ? [...websites] : []
    if (!paths.size && !images.length && !pages.length) return null
    const limit = paths === sources && !all ? 3 : Infinity
    return (
      <div role="group" aria-label={label}>
        <p>{label}</p>
        {images.slice(0, limit).map(({ message, index, key }) => (
          <SessionImage
            key={key}
            host={imageHost}
            message={message}
            index={index}
            source
          />
        ))}
        {pages
          .slice(0, Math.max(0, limit - images.length))
          .map(([url, title]) => (
            <button
              key={url}
              role="menuitem"
              title={url}
              data-web-url={url}
              onClick={(event) =>
                open({
                  kind: "browser",
                  url,
                  title,
                  ...(event.metaKey || event.ctrlKey ? {} : { preview: true }),
                })
              }
            >
              <Globe />
              <span>{title}</span>
              <small>{new URL(url).host}</small>
            </button>
          ))}
        {[...paths]
          .slice(0, Math.max(0, limit - images.length - pages.length))
          .map((path) => (
            <button
              key={path}
              title={path}
              role="menuitem"
              onClick={() => {
                const ref = references.get(path)
                if (ref && openReference) return openReference(ref)
                open({
                  kind: "file",
                  resource: path,
                  title: path.split("/").at(-1),
                })
              }}
            >
              <Icon />
              <span>{path}</span>
            </button>
          ))}
        {images.length + paths.size + pages.length > limit && (
          <button onClick={() => setAll(true)}>
            {t("Show more files")} (
            {images.length + paths.size + pages.length - limit})
          </button>
        )}
      </div>
    )
  }
  return (
    <>
      {files(edited, t("Recorded edits"), FilePenLine)}
      <div role="group" aria-label={t("This session")}>
        <p>{t("This session")}</p>
        <button
          role="menuitem"
          aria-label={t("Subagents")}
          onClick={() => open({ kind: "tasks" })}
        >
          <Bot />
          <span>{t("Subagents")}</span>
          <small>{tasks.length}</small>
        </button>
        {tasks.map((task) => (
          <button
            role="menuitem"
            key={task.id}
            title={task.target}
            onClick={() => open({ kind: "tasks", entry: task.id })}
          >
            <Bot />
            <span>{task.target || t("Subagent")}</span>
            <small>
              {t(
                task.status === "running"
                  ? "Working…"
                  : task.status === "done"
                    ? "Completed"
                    : task.status === "failed"
                      ? "Failed"
                      : "Interrupted"
              )}
            </small>
          </button>
        ))}
      </div>
      {!!related.size && (
        <div role="group" aria-label={t("Related sessions")}>
          <p>{t("Related sessions")}</p>
          {[...related].map(([resource, { title, entry }]) => (
            <button
              key={resource}
              role="menuitem"
              title={title}
              onClick={() => open({ kind: "session", resource, title, entry })}
            >
              <MessageSquare />
              <span>{title}</span>
            </button>
          ))}
        </div>
      )}
      {files(sources, t("Sources"), File)}
    </>
  )
}
