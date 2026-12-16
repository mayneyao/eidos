import { Puzzle } from "lucide-react"
import { useEffect, useState } from "react"
import type { PluginDraft } from "../../../shared/agent/agent-plugin"
import { useEidosLiteI18n } from "../../i18n"

export function PluginCard({
  draft,
  spaceId,
  disabled,
  open,
}: {
  draft: PluginDraft
  spaceId: string
  disabled: boolean
  open?: (key: string, title: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const [installed, setInstalled] = useState<{
    draft: PluginDraft
    matches: boolean
    enabled: boolean
  }>()
  const [pending, setPending] = useState<"install" | "disable" | null>(null)
  const [error, setError] = useState("")
  const version = "0.1." + draft.revision
  const current = installed?.draft === draft && installed.matches
  const enabled = current && installed.enabled
  const file = draft.kind === "file"
  const theme = draft.kind === "theme"

  useEffect(() => {
    let seq = 0
    let checked: { hash: string; result: Promise<boolean> } | undefined
    const refresh = async () => {
      const token = ++seq
      try {
        const { plugins, activeThemeId } = await window.eidosLite.listPlugins()
        const match = plugins.find(
          (p) => p.manifest.id === draft.id && !p.unavailable
        )
        if (token !== seq) return
        // Branches can produce different packages with the same session ID and revision.
        let matches = false
        if (match?.manifest.version === version) {
          if (!checked || checked.hash !== match.hash)
            checked = {
              hash: match.hash,
              result: window.eidosLite.piPlugin(spaceId, draft, "matches"),
            }
          matches = await checked.result
        }
        if (token === seq)
          setInstalled(
            match && {
              draft,
              matches,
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
  }, [draft, spaceId, theme, version])

  async function toggle() {
    if (pending || disabled) return
    setError("")
    setPending(enabled ? "disable" : "install")
    try {
      if (enabled) {
        if (theme) await window.eidosLite.selectPluginTheme(null)
        else await window.eidosLite.setPluginEnabled(draft.id, false)
        setInstalled((current) =>
          current?.draft === draft ? { ...current, enabled: false } : current
        )
      } else if (await window.eidosLite.piPlugin(spaceId, draft, "install"))
        setInstalled({ draft, matches: true, enabled: true })
    } catch (err) {
      setError(String(err))
    } finally {
      setPending(null)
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
      {pending === "install" || !enabled ? (
        <button
          className="pi-turn-view"
          disabled={disabled || !!pending}
          onClick={() => void toggle()}
        >
          {pending === "install"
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
        open && (
          <button
            type="button"
            className="pi-turn-view"
            onClick={() => open(draft.id + "/main", draft.name)}
          >
            {t("Open")}
          </button>
        )
      )}
      {enabled && pending !== "install" && (
        <button
          type="button"
          className="pi-turn-view"
          disabled={disabled || !!pending}
          title={theme ? t("Use default theme") : t("Disable in this Space")}
          onClick={() => void toggle()}
        >
          {theme ? t("Use default theme") : t("Disable")}
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </section>
  )
}
