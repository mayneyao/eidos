import { Puzzle, PanelRightOpen } from "lucide-react"
import { useEffect, useState } from "react"
import type { PluginDraft } from "../../../shared/agent/agent-plugin"
import { useEidosLiteI18n } from "../../i18n"

export function PluginCard({
  draft,
  spaceId,
  disabled,
  open,
  openInSidebar,
}: {
  draft: PluginDraft
  spaceId: string
  disabled: boolean
  open?: (key: string) => void
  openInSidebar?: (key: string, title: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const [installed, setInstalled] = useState<{
    version: string
    enabled: boolean
  }>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const version = "0.1." + draft.revision
  const current = installed?.version === version
  const enabled = current && installed.enabled
  const file = draft.kind === "file"
  const theme = draft.kind === "theme"

  useEffect(() => {
    let seq = 0
    const refresh = async () => {
      const token = ++seq
      try {
        const { plugins, activeThemeId } = await window.eidosLite.listPlugins()
        const match = plugins.find(
          (p) => p.manifest.id === draft.id && !p.unavailable
        )
        if (token === seq)
          setInstalled(
            match && {
              version: match.manifest.version,
              enabled: theme ? activeThemeId === draft.id : match.enabled,
            }
          )
      } catch (err) {
        if (token === seq) setError(String(err))
      }
    }
    void refresh()
    const unsubscribe = window.eidosLite.onPluginEvent?.(({ event }) => {
      if (event.observation === "host.catalog") void refresh()
    })
    return () => {
      seq++
      unsubscribe?.()
    }
  }, [draft.id, spaceId, theme])

  async function install() {
    setError("")
    setPending(true)
    try {
      if (await window.eidosLite.piPlugin(spaceId, draft, "install"))
        setInstalled({ version, enabled: true })
    } catch (err) {
      setError(String(err))
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="pi-turn-card" aria-label={draft.name}>
      <Puzzle size={17} aria-hidden />
      <div>
        <strong title={draft.name}>{draft.name}</strong>
        <small>
          {theme ? t("Theme") : file ? t("File view") : t("Page")} · {version}
          {file && " · " + draft.extensions?.join(", ")}
          {enabled && !theme && " · " + t("Enabled")}
        </small>
      </div>
      {pending || !enabled ? (
        <button
          className="pi-turn-view"
          disabled={disabled || pending}
          onClick={() => void install()}
        >
          {pending
            ? t("Installing…")
            : theme
              ? current
                ? t("Apply theme")
                : installed
                  ? t("Update and apply")
                  : t("Install and apply")
              : current
                ? t("Enable")
                : !installed
                  ? t("Install and enable")
                  : installed.enabled
                    ? t("Update")
                    : t("Update and enable")}
        </button>
      ) : theme ? (
        <small>{t("Active theme")}</small>
      ) : file ? (
        <small>
          {t("Open with")} → {draft.name}
        </small>
      ) : (
        <>
          {open && (
            <button
              className="pi-turn-view"
              onClick={() => open(draft.id + "/main")}
            >
              {t("Open")}
            </button>
          )}
          {openInSidebar && (
            <button
              type="button"
              className="pi-turn-view"
              title={t("Open in sidebar")}
              aria-label={t("Open in sidebar")}
              onClick={() => openInSidebar(draft.id + "/main", draft.name)}
            >
              <PanelRightOpen size={15} />
            </button>
          )}
        </>
      )}
      {error && <span role="alert">{error}</span>}
    </section>
  )
}
