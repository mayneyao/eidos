import "./agent-panel-lazy.css"
import { useEffect, useState, type ComponentProps } from "react"
import { createPortal } from "react-dom"
import { CircleAlert, FolderTree, RefreshCw } from "lucide-react"
import { useEidosLiteI18n } from "../i18n"
import type { AgentPanel as AgentPanelComponent } from "./agent-panel"

type PanelProps = ComponentProps<typeof AgentPanelComponent>
type PanelComponent = typeof AgentPanelComponent

// Cached across remounts: a panel that resolved once renders synchronously
// on later mounts without re-importing (and survives a later stale-dep 504).
let cachedPanel: PanelComponent | null = null

function loadAgentPanel(): Promise<{ default: PanelComponent }> {
  return import("./agent-panel").then((module) => ({
    default: module.AgentPanel,
  }))
}

export function LazyAgentPanel(props: PanelProps) {
  const { t } = useEidosLiteI18n()
  const [Loaded, setLoaded] = useState<PanelComponent | null>(() => cachedPanel)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (cachedPanel) {
      setLoaded(() => cachedPanel)
      return
    }
    let active = true
    setFailed(false)
    void loadAgentPanel().then(
      (module) => {
        cachedPanel = module.default
        if (active) setLoaded(() => module.default)
      },
      () => {
        if (active) setFailed(true)
      }
    )
    return () => {
      active = false
    }
  }, [attempt])

  if (failed) {
    const sideHost =
      !props.sessionHost && props.sideChat?.id ? props.sideChat.host : null
    const fallback = (
      <section
        className={
          "version-panel pi-panel pi-lazy-load-failed" +
          (props.sessionHost ? " pi-main" : "")
        }
        role="alert"
        aria-label={t("Could not load agent panel")}
        hidden={!props.visible && !sideHost}
      >
        <header>
          <strong>{t("Could not load agent panel")}</strong>
        </header>
        <div className="pi-lazy-load-failed-body">
          <p>
            <CircleAlert aria-hidden="true" />
            <span>
              {t(
                "The agent panel could not be loaded. Your files are unaffected — try again, or return to the file tree."
              )}
            </span>
          </p>
          <div className="pi-lazy-load-failed-actions">
            <button
              type="button"
              className="secondary-action"
              onClick={() => setAttempt((current) => current + 1)}
            >
              <RefreshCw aria-hidden="true" />
              {t("Retry")}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={props.onClose}
            >
              <FolderTree aria-hidden="true" />
              {t("Back to files")}
            </button>
          </div>
        </div>
      </section>
    )
    // Mirrors the real panel: the side chat renders through a portal into
    // its dock host instead of occupying the main workbench slot.
    return sideHost ? createPortal(fallback, sideHost) : fallback
  }
  if (!Loaded) return null
  return <Loaded {...props} />
}
