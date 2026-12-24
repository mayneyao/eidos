import {
  ArrowLeft,
  MessageSquarePlus,
  Plus,
  Search,
  RefreshCw,
  FileText,
  Table2,
  Blocks,
  BookOpen,
  PenLine,
  Tags,
  Link2,
  CircleAlert,
  ChevronRight,
} from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import type { SkillInfo, SkillChange } from "../../../shared/agent/agent-skills"
import { useEidosLiteI18n } from "../../i18n"
import { useAgentSkills } from "./use-agent-skills"
import "./agent-skills.css"

const filters = ["All", "Enabled", "Disabled"] as const
type Filter = (typeof filters)[number]
const groups = [
  "Built-in",
  "Plugins",
  "Space skills",
  "Global skills",
  "Your skills",
] as const
function groupOf(item: SkillInfo) {
  if (item.plugin) return "Plugins"
  if (item.spaceId) return "Space skills"
  return item.folder
    ? "Global skills"
    : item.source
      ? "Your skills"
      : "Built-in"
}
function SkillRow({
  item,
  readOnly,
  saving,
  onEdit,
  onToggle,
  onUse,
}: {
  item: SkillInfo
  readOnly: boolean
  saving: boolean
  onEdit: () => void
  onToggle: () => void
  onUse?: () => void
}) {
  const { t } = useEidosLiteI18n()
  const { name, description, folder, invalid, linked, source, enabled } = item
  const Icon = invalid
    ? CircleAlert
    : linked
      ? Link2
      : name === "pite:eidos"
        ? Table2
        : name === "pite:plugin"
          ? Blocks
          : name === "pite:skill-creator"
            ? PenLine
            : name === "pite:xmeta"
              ? Tags
              : FileText
  const [expanded, setExpanded] = useState(false)
  const expandable = !!folder || !!source
  const content = (
    <>
      <Icon aria-hidden="true" />
      <span className="skill-label">
        <strong>
          /{name}
          {expandable && <ChevronRight aria-hidden="true" />}
        </strong>
        <span className="skill-description">{description}</span>
        {expanded && item.plugin && (
          <pre className="pi-extension-source">{source}</pre>
        )}
        {expanded && folder && (
          <code>
            {item.spaceId
              ? "./.agents"
              : item.shared
                ? "~/.agents"
                : "~/.eidos/agent"}
            /skills/{folder}/SKILL.md
          </code>
        )}
      </span>
    </>
  )
  return (
    <div className="skill-row" data-invalid={!!invalid} data-enabled={enabled}>
      {expandable ? (
        <button
          type="button"
          className="skill-summary"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {content}
        </button>
      ) : (
        <div className="skill-summary">{content}</div>
      )}
      {onUse && enabled && !invalid && (
        <button
          type="button"
          className="settings-button settings-button-quiet skill-edit"
          disabled={saving}
          onClick={onUse}
          title={t("Use skill") + " · /" + name}
          aria-label={t("Use skill") + " · /" + name}
        >
          <MessageSquarePlus />
          <span>{t("Use skill")}</span>
        </button>
      )}
      {source && !linked && !readOnly && (
        <button
          type="button"
          className="settings-button settings-button-quiet skill-edit"
          disabled={saving}
          onClick={onEdit}
        >
          <PenLine />
          {t("Edit")}
        </button>
      )}
      {(linked || readOnly) && <small>{t("Read-only")}</small>}
      {item.plugin ? null : (
        <button
          type="button"
          className="settings-switch"
          role="switch"
          aria-label={"/" + name}
          aria-checked={enabled}
          disabled={saving || invalid}
          onClick={onToggle}
        >
          <span />
        </button>
      )}
    </div>
  )
}

export function AgentSkillsPage({
  spaceId,
  readOnly,
  onNewSkill,
  onBack,
  initialSource,
}: {
  spaceId?: string
  readOnly?: boolean
  onBack?: () => void
  initialSource?: string
  onNewSkill?: (name?: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const { skills, loading, failure, setList, reload } = useAgentSkills(true)
  const creatorEnabled = skills.some(
    (skill) => skill.name === "pite:skill-creator" && skill.enabled
  )
  const [query, setQuery] = useState("")
  const [editor, edit] = useState<
    | {
        original?: string
        source: string
        previous?: string
        folder?: string
        spaceId?: string
      }
    | undefined
  >(
    initialSource
      ? { source: initialSource, spaceId: readOnly ? undefined : spaceId }
      : undefined
  )
  const [remove, setRemove] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [filter, setFilter] = useState<Filter>("All")
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const scroll = page.current?.closest(".pi-skills-scroll")
    if (scroll) scroll.scrollTop = 0
  }, [filter, query])
  function close() {
    edit(undefined)
    setRemove(false)
    setError("")
  }
  async function change(action: SkillChange) {
    setSaving(true)
    try {
      setList(await window.eidosLite.piSkills(action))
      if (action.type === "save") {
        setFilter("All")
        setQuery("")
      }
      close()
    } catch (reason) {
      setError(String(reason))
    } finally {
      setSaving(false)
    }
  }
  const words = query.trim().toLowerCase().split(/\s+/)
  const matches = skills.filter((item) => {
    const text = ("/" + item.name + " " + item.description).toLowerCase()
    return words.every((w) => text.includes(w))
  })
  const enabled = matches.filter((item) => item.enabled).length
  const counts = {
    All: matches.length,
    Enabled: enabled,
    Disabled: matches.length - enabled,
  }
  const visible = matches.filter(
    (item) => filter === "All" || item.enabled === (filter === "Enabled")
  )
  return (
    <section ref={page} className="agent-skills" aria-label={t("Skills")}>
      {editor ? (
        <>
          <div className="agent-skills-bar">
            <BookOpen size={16} />
            <strong>
              {editor.original ? "/" + editor.original : t("New skill")}
            </strong>
          </div>
          <small>
            {editor.original && !editor.folder
              ? t("Saving publishes this local skill to the global folder.")
              : t(
                  "Use a lowercase name, a short description and Markdown instructions."
                )}
          </small>
          {!editor.original && spaceId && (
            <label className="agent-skills-bar">
              {t("Save to")}
              <select
                className="settings-select"
                aria-label={t("Save to")}
                disabled={saving}
                value={editor.spaceId ? "space" : "global"}
                onChange={(event) =>
                  edit({
                    ...editor,
                    spaceId:
                      event.target.value === "space" ? spaceId : undefined,
                  })
                }
              >
                <option disabled={readOnly} value="space">
                  {t("Space skills")}
                </option>
                <option value="global">{t("Global skills")}</option>
              </select>
            </label>
          )}
          <small>
            {editor.spaceId ? "./.agents" : "~/.eidos/agent"}/skills/
            {editor.folder ?? "<name>"}/SKILL.md ·{" "}
            {t(
              "Switches apply only to Pite. File changes affect all apps that use these skills."
            )}
          </small>
          <textarea
            autoFocus
            aria-label="SKILL.md"
            spellCheck={false}
            value={editor.source}
            disabled={saving || remove}
            onChange={(event) =>
              edit({ ...editor, source: event.target.value })
            }
          />
          <div className="agent-skills-bar">
            {remove && editor.original ? (
              <>
                <strong>
                  {editor.spaceId
                    ? t("Move this Space’s SKILL.md to Trash?")
                    : editor.folder
                      ? t("Move the global SKILL.md to Trash?")
                      : t("Remove /{name}?", { name: editor.original })}
                </strong>
                <button
                  className="settings-button"
                  disabled={saving}
                  onClick={() => setRemove(false)}
                >
                  {t("Cancel")}
                </button>
                <button
                  className="settings-button"
                  disabled={saving}
                  onClick={() =>
                    editor.original &&
                    void change({
                      type: "remove",
                      spaceId: editor.spaceId,
                      name: editor.original,
                      previous: editor.previous,
                    })
                  }
                >
                  {t("Remove")}
                </button>
              </>
            ) : (
              <>
                {editor.original && (
                  <button
                    className="settings-button settings-button-quiet"
                    disabled={saving}
                    onClick={() => setRemove(true)}
                  >
                    {t("Remove")}
                  </button>
                )}
                <span />
                <button
                  className="settings-button"
                  disabled={saving}
                  onClick={close}
                >
                  {t("Cancel")}
                </button>
                <button
                  className="settings-button skill-primary"
                  disabled={saving}
                  onClick={() =>
                    void change({
                      type: "save",
                      spaceId: editor.spaceId,
                      source: editor.source,
                      original: editor.original,
                      previous: editor.previous,
                    })
                  }
                >
                  {t("Save")}
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          {onBack && (
            <div className="agent-skills-bar">
              <button
                className="settings-button settings-button-quiet"
                aria-label={t("Back")}
                onClick={onBack}
              >
                <ArrowLeft />
              </button>
              <strong>{t("Skills")}</strong>
            </div>
          )}
          <div className="skill-toolbar">
            <div className="agent-skills-bar">
              <label className="skill-search">
                <Search size={15} />
                <input
                  type="search"
                  aria-label={t("Search")}
                  placeholder={t("Search skills")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <button
                className="icon-button"
                aria-label={t("Refresh")}
                title={t("Refresh")}
                disabled={saving || loading}
                onClick={reload}
              >
                <RefreshCw size={15} />
              </button>
              <button
                className="settings-button skill-primary"
                disabled={saving || loading || !onNewSkill || !creatorEnabled}
                title={
                  !onNewSkill
                    ? t("Open a Space to create a skill.")
                    : !creatorEnabled
                      ? t("Enable /pite:skill-creator first.")
                      : t("Start a chat with /pite:skill-creator")
                }
                onClick={() => onNewSkill?.()}
              >
                <Plus />
                {t("New skill")}
              </button>
            </div>
            <div className="skill-filters">
              {filters.map((key) => (
                <button
                  key={key}
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                >
                  {t(key)}
                  <span>{counts[key]}</span>
                </button>
              ))}
            </div>
          </div>
          {loading && <small role="status">{t("Loading…")}</small>}
          {!loading && !failure && !visible.length && (
            <div className="skills-empty">
              <Search size={20} />
              {t("No matches")}
              <button
                className="settings-button settings-button-quiet"
                onClick={() => {
                  setQuery("")
                  setFilter("All")
                }}
              >
                {t("Clear")}
              </button>
            </div>
          )}
          {groups.map((group) => {
            const rows = visible.filter((item) => groupOf(item) === group)
            if (
              !rows.length &&
              !(
                group === "Space skills" &&
                spaceId &&
                !loading &&
                !failure &&
                !query.trim() &&
                filter === "All"
              )
            )
              return null
            return (
              <section key={group} className="skill-group">
                <h4>
                  {t(group)}
                  {group === "Space skills" && <code>./.agents/skills</code>}
                  {group === "Global skills" && (
                    <code>~/.eidos/agent/skills</code>
                  )}
                </h4>
                {!rows.length && (
                  <small>
                    {t(
                      "Add a <name>/SKILL.md here to use /space:<name> in this Space."
                    )}
                  </small>
                )}
                {rows.map((item) => (
                  <SkillRow
                    key={item.name}
                    item={item}
                    onUse={onNewSkill ? () => onNewSkill(item.name) : undefined}
                    readOnly={!!item.plugin || !!(item.spaceId && readOnly)}
                    saving={saving || loading}
                    onEdit={() => {
                      if (!item.source) return
                      setError("")
                      edit({
                        original: item.name,
                        source: item.source,
                        previous: item.source,
                        folder: item.folder,
                        spaceId: item.spaceId,
                      })
                    }}
                    onToggle={() =>
                      void change({
                        type: "toggle",
                        spaceId: item.spaceId,
                        name: item.name,
                        enabled: !item.enabled,
                      })
                    }
                  />
                ))}
              </section>
            )
          })}
          {visible.length > 0 && (
            <small>
              {t(
                "Switches apply only to Pite. File changes affect all apps that use these skills."
              )}
            </small>
          )}
        </>
      )}
      {(error || failure) && <p role="alert">{error || failure}</p>}
    </section>
  )
}
