import { useCallback, useEffect, useRef, useState } from "react"
import {
  ArrowLeft,
  ChevronRight,
  CircleAlert,
  FolderOpen,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
} from "lucide-react"
import type {
  ExtensionInfo,
  ExtensionList,
  ExtensionAction,
} from "../../../shared/agent/pi-extensions"
import { useEidosLiteI18n } from "../../i18n"
import "./agent-skills.css"

const filters = ["All", "Enabled", "Disabled"] as const

export function AgentExtensionsPage({ onBack }: { onBack?: () => void }) {
  const { t } = useEidosLiteI18n()
  const [list, setList] = useState<ExtensionList>()
  const [filter, setFilter] = useState<(typeof filters)[number]>("All")
  const [query, setQuery] = useState("")

  const [installing, setInstalling] = useState(false)

  const [progress, setProgress] = useState("")
  const [expanded, setExpanded] = useState<string>()
  const [error, setError] = useState("")
  const [reloadErrors, setReloadErrors] = useState<Record<string, string>>({})
  const [reloaded, setReloaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const refresh = useCallback(async (action?: ExtensionAction) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError("")
    setProgress(
      action?.type === "install"
        ? "Installing…"
        : action?.type === "update"
          ? "Updating…"
          : ""
    )
    try {
      const next = await window.eidosLite.piExtensions(action)
      setList(next)
      if (action?.type === "install") {
        setInstalling(false)

        setQuery("")
        setFilter("All")
      }

      setExpanded(undefined)
    } catch (reason) {
      setError(String(reason))
    } finally {
      pending.current = false
      setBusy(false)
      setProgress("")
    }
  }, [])
  useEffect(() => {
    return window.eidosLite.onPiEvent?.((space, event) => {
      if (event.type !== "extension-reload") return
      setReloadErrors((previous) => {
        const next = { ...previous }
        const key = space + ":" + (event.channel ?? 0)
        if (event.error) next[key] = event.error
        else delete next[key]
        return next
      })
      setReloaded(!event.error)
    })
  }, [])
  useEffect(() => {
    if (!reloaded) return
    const timer = setTimeout(() => setReloaded(false), 3000)
    return () => clearTimeout(timer)
  }, [reloaded])
  useEffect(() => {
    const reload = () => void refresh()
    reload()
    window.addEventListener("focus", reload)
    return () => window.removeEventListener("focus", reload)
  }, [refresh])
  const matches = (list?.items ?? []).filter((item) =>
    [
      item.npm?.name ?? item.name,
      ...(item.capabilities?.tools ?? []),
      ...(item.capabilities?.commands ?? []).map((c) => "/pi:" + c),
    ].some((s) => s.toLowerCase().includes(query.trim().toLowerCase()))
  )
  const rows = (key: typeof filter) =>
    matches.filter(
      (item) => key === "All" || item.enabled === (key === "Enabled")
    )
  const visible = rows(filter)
  return (
    <section className="agent-skills" aria-label={t("Pi extensions")}>
      {onBack && (
        <div className="agent-skills-bar">
          <button
            className="settings-button settings-button-quiet"
            aria-label={t("Back")}
            onClick={onBack}
          >
            <ArrowLeft />
          </button>
          <strong>{t("Pi extensions")}</strong>
        </div>
      )}
      <div className="skill-toolbar">
        <div className="agent-skills-bar">
          <label className="skill-search">
            <Search size={15} />
            <input
              type="search"
              aria-label={t("Search extensions")}
              placeholder={t("Search extensions")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button
            className="icon-button"
            aria-label={t("Reload extensions")}
            title={t("Reload extensions")}
            disabled={busy}
            onClick={() => void refresh({ type: "reload" })}
          >
            <RefreshCw size={15} />
          </button>
          <button
            className="settings-button settings-button-quiet"
            disabled={busy}
            aria-label={t("Open folder")}
            onClick={() => void refresh({ type: "open-folder" })}
          >
            <FolderOpen />
            {t("Open folder")}
          </button>
          <button
            className="settings-button skill-primary"
            disabled={busy}
            aria-expanded={installing}
            onClick={() => setInstalling(!installing)}
          >
            <Plus />
            {t("Install from npm")}
          </button>
        </div>
        {installing && (
          <NpmInstallForm
            busy={busy}
            install={(spec) => void refresh({ type: "install", spec })}
            cancel={() => setInstalling(false)}
          />
        )}
        <div className="skill-filters">
          {filters.map((key) => (
            <button
              key={key}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {t(key)}
              <span>{rows(key).length}</span>
            </button>
          ))}
        </div>
      </div>
      {progress && <small role="status">{t(progress)}</small>}
      {error && <p role="alert">{error}</p>}
      {Object.keys(reloadErrors).length ? (
        <p role="alert">
          {[...new Set(Object.values(reloadErrors))].join(" · ")}
        </p>
      ) : (
        reloaded && <small role="status">{t("Extensions reloaded")}</small>
      )}
      {busy && !list && <small role="status">{t("Loading…")}</small>}
      {list && (
        <section className="skill-group">
          <h4>
            <code>{list.directory}</code>
          </h4>
          {!list.items.length ? (
            <div className="skills-empty">
              <Puzzle size={20} />
              {t("Add a .ts or .js extension to this folder, then refresh.")}
            </div>
          ) : !visible.length ? (
            <div className="skills-empty">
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
          ) : (
            visible.map((item) => {
              const open = expanded === item.name
              return (
                <ExtensionEntry
                  key={item.name}
                  item={item}
                  open={open}
                  busy={busy}
                  refresh={refresh}
                  toggleDetails={() =>
                    setExpanded(open ? undefined : item.name)
                  }
                />
              )
            })
          )}
        </section>
      )}
      {list && (
        <div className="skill-row">
          <div className="skill-summary">
            <span className="skill-label">
              <strong>{t("Developer mode")}</strong>
              <small>
                {t(
                  "Reload trusted extensions after saving code. Running tasks finish first."
                )}
              </small>
            </span>
          </div>
          <button
            className="settings-switch"
            role="switch"
            aria-label={t("Developer mode")}
            aria-checked={!!list.developerMode}
            disabled={busy}
            onClick={() =>
              void refresh({ type: "developer", enabled: !list.developerMode })
            }
          >
            <span />
          </button>
        </div>
      )}
      <small>
        {t(
          "Enabled extensions run in Full access chats across all Spaces. Restart Lite to stop background work after disabling an extension."
        )}
      </small>
    </section>
  )
}
export function NpmInstallForm({
  busy,
  install,
  cancel,
}: {
  busy: boolean
  install: (spec: string) => void
  cancel: () => void
}) {
  const { t } = useEidosLiteI18n()
  const [spec, setSpec] = useState("")
  return (
    <form
      className="agent-skills-bar"
      onSubmit={(e) => {
        e.preventDefault()
        if (spec.trim()) install(spec.trim())
      }}
    >
      <label className="skill-search">
        <input
          autoFocus
          aria-label={t("npm package")}
          placeholder="npm:pi-web-access"
          value={spec}
          disabled={busy}
          onChange={(e) => setSpec(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") cancel()
          }}
        />
      </label>
      <button
        type="submit"
        disabled={busy || !spec.trim()}
        className="settings-button skill-primary"
      >
        {t("Install package")}
      </button>
      <button
        type="button"
        disabled={busy}
        className="settings-button settings-button-quiet"
        onClick={() => cancel()}
      >
        {t("Cancel")}
      </button>
    </form>
  )
}

function ExtensionEntry({
  item,
  open,
  busy,
  refresh,
  toggleDetails,
}: {
  item: ExtensionInfo
  open: boolean
  busy: boolean
  refresh: (action: ExtensionAction) => void
  toggleDetails: () => void
}) {
  const { t } = useEidosLiteI18n()

  const caps = item.capabilities
  const expandable = !item.unavailable && !!(item.npm || item.enabled || caps)
  const Icon = item.unavailable ? CircleAlert : Puzzle
  return (
    <div>
      <div
        className="skill-row"
        data-invalid={item.unavailable}
        data-enabled={item.enabled}
      >
        <button
          className="skill-summary"
          disabled={!expandable || busy}
          aria-expanded={expandable ? open : undefined}
          onClick={toggleDetails}
        >
          <Icon />
          <span className="skill-label">
            <strong>
              {item.npm?.name ?? item.name} {expandable && <ChevronRight />}
            </strong>
            {!item.unavailable && (
              <small>
                {[
                  t("Full access only"),
                  item.npm && "npm · " + item.npm.version,
                  caps && t("Tools") + " " + caps.tools.length,
                  caps && t("Commands") + " " + caps.commands.length,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            )}
            {item.unavailable && (
              <small>{t("File missing or unsafe to load")}</small>
            )}
          </span>
        </button>
        {item.unavailable && item.enabled ? (
          <button
            className="settings-button settings-button-quiet"
            disabled={busy}
            onClick={() =>
              void refresh({
                type: "toggle",
                name: item.name,
                enabled: false,
              })
            }
          >
            {t("Revoke trust")}
          </button>
        ) : (
          <button
            role="switch"
            className="settings-switch"
            aria-label={item.npm?.name ?? item.name}
            aria-checked={item.enabled}
            disabled={busy || item.unavailable}
            onClick={() =>
              void refresh({
                type: "toggle",
                name: item.name,
                enabled: !item.enabled,
              })
            }
          >
            <span />
          </button>
        )}
      </div>
      {open && (
        <>
          <ExtensionDetails item={item} />
          {item.npm && (
            <div className="agent-skills-bar">
              <ExtensionActions
                item={item}
                busy={busy}
                refresh={refresh}
                packageOnly
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}
export function ExtensionActions({
  item,
  busy,
  refresh,
  packageOnly = false,
}: {
  item: ExtensionInfo
  busy: boolean
  refresh: (action: ExtensionAction) => void
  packageOnly?: boolean
}) {
  const { t } = useEidosLiteI18n()
  const [removing, setRemoving] = useState<string>()
  return (
    <>
      {!packageOnly && (!item.unavailable || item.enabled) && (
        <button
          type="button"
          className={`settings-button ${item.enabled ? "" : "settings-button-primary"}`}
          disabled={busy}
          aria-pressed={item.enabled}
          onClick={() =>
            void refresh({
              type: "toggle",
              name: item.name,
              enabled: !item.enabled,
            })
          }
        >
          {item.unavailable
            ? t("Revoke trust")
            : item.enabled
              ? t("Disable")
              : t("Enable")}
        </button>
      )}
      {item.npm && (
        <>
          {removing === item.name ? (
            <>
              <strong>
                {t("Uninstall {name}?", {
                  name: item.npm.name,
                })}
              </strong>
              <button
                className="settings-button"
                disabled={busy}
                onClick={() => setRemoving(undefined)}
              >
                {t("Cancel")}
              </button>
              <button
                className="settings-button"
                disabled={busy}
                onClick={() =>
                  void refresh({
                    type: "uninstall",
                    name: item.name,
                  })
                }
              >
                {t("Uninstall")}
              </button>
            </>
          ) : (
            <>
              <button
                className="settings-button"
                disabled={busy}
                onClick={() =>
                  void refresh({
                    type: "update",
                    name: item.name,
                  })
                }
              >
                {t("Update")}
              </button>
              <button
                className="settings-button"
                disabled={busy}
                onClick={() => setRemoving(item.name)}
              >
                {t("Uninstall")}
              </button>
            </>
          )}
        </>
      )}
    </>
  )
}
export function ExtensionDetails({ item }: { item: ExtensionInfo }) {
  const { t } = useEidosLiteI18n()
  const caps = item.capabilities
  if (item.unavailable) return <p>{t("File missing or unsafe to load")}</p>
  return (
    <>
      {caps ? (
        <div className="pi-capabilities">
          <small>{t("Registered on the last Full access load")}</small>
          {[
            [t("Tools"), caps.tools],
            [t("Commands"), caps.commands.map((c) => "/pi:" + c)],
          ].map(
            ([label, names]) =>
              Array.isArray(names) &&
              names.length > 0 && (
                <div key={String(label)}>
                  <strong>{label}</strong>
                  <div>
                    {names.map((name) => (
                      <code key={name}>{name}</code>
                    ))}
                  </div>
                </div>
              )
          )}
        </div>
      ) : (
        item.enabled && (
          <p>
            {t("Send a message in Full access to discover tools and commands.")}
          </p>
        )
      )}
    </>
  )
}
