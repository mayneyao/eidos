import { Smartphone } from "lucide-react"
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type ReactNode,
} from "react"
import { useEidosLiteI18n } from "./i18n"
import { PeerSyncPanel } from "./peer-sync-panel"
import { navigateCurrentWindow } from "./navigation-history"

const SyncTransportContext = createContext<(() => void) | null>(null)

export function SyncLanEntry() {
  const selectLan = useContext(SyncTransportContext)
  const { t } = useEidosLiteI18n()
  return (
    <button
      type="button"
      className="sync-gate-lan"
      onClick={selectLan ?? undefined}
    >
      <span>{t("LAN sync")}</span>
      <span>{t("No account needed")}</span>
      <span aria-hidden="true">›</span>
    </button>
  )
}

/** Keep both transports mounted so switching does not discard pairing or setup. */
export function SyncTransportTabs({
  children,
  enabled = true,
  reviewRequired = false,
  reviewLabel,
}: {
  children: ReactNode
  enabled?: boolean
  reviewRequired?: boolean
  reviewLabel?: string
}) {
  const { t } = useEidosLiteI18n()
  const id = useId()
  const [selected, setSelected] = useState<"device" | "cloud">("cloud")
  const current = selected
  useEffect(() => {
    if (reviewRequired) setSelected("cloud")
  }, [reviewRequired])
  if (!enabled) return <>{children}</>
  return (
    <>
      <div
        className="sync-transport-tabs"
        role="tablist"
        aria-label={t("Sync method")}
      >
        {(["cloud", "device"] as const).map((transport) => (
          <button
            key={transport}
            type="button"
            role="tab"
            id={`${id}-${transport}-tab`}
            aria-controls={`${id}-${transport}-panel`}
            aria-selected={current === transport}
            tabIndex={current === transport ? 0 : -1}
            onClick={() => setSelected(transport)}
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return
              event.preventDefault()
              const next =
                event.key === "Home"
                  ? "cloud"
                  : event.key === "End"
                    ? "device"
                    : transport === "device"
                      ? "cloud"
                      : "device"
              setSelected(next)
              document.getElementById(`${id}-${next}-tab`)?.focus()
            }}
          >
            {transport === "device"
              ? t("LAN sync")
              : (reviewLabel ?? t("Cloud sync"))}
          </button>
        ))}
      </div>
      <section
        className="sync-transport-device"
        role="tabpanel"
        id={`${id}-device-panel`}
        aria-labelledby={`${id}-device-tab`}
        hidden={current !== "device"}
      >
        <PeerSyncPanel standalone />
        <button
          className="sync-inspector-link"
          onClick={() => navigateCurrentWindow({ type: "mobile-guide" })}
        >
          <Smartphone aria-hidden="true" />
          {t("Open on your phone")}
        </button>
      </section>
      <section
        className="sync-transport-cloud"
        role="tabpanel"
        id={`${id}-cloud-panel`}
        aria-labelledby={`${id}-cloud-tab`}
        hidden={current !== "cloud"}
      >
        <SyncTransportContext.Provider
          value={() => {
            setSelected("device")
            document.getElementById(`${id}-device-tab`)?.focus()
          }}
        >
          {children}
        </SyncTransportContext.Provider>
      </section>
    </>
  )
}
