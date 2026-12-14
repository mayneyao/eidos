import type { PiUsage } from "../../shared/agent/pi"
import { useEidosLiteI18n } from "../i18n"

export function AgentUsage({
  usage,
  capacity,
}: {
  usage?: PiUsage
  capacity?: number
}) {
  const { locale, t } = useEidosLiteI18n()
  const limit = capacity || usage?.contextWindow
  const tokens = usage?.tokens
  const percent =
    limit && tokens != null ? Math.min(100, (100 * tokens) / limit) : null
  const context = usage?.compacting
    ? t("Compacting context…")
    : percent === null || tokens == null || !limit
      ? t("Context usage unavailable")
      : t("Context used: {percent}% · {used} / {limit} tokens", {
          percent: percent.toLocaleString(locale, { maximumFractionDigits: 1 }),
          used: tokens.toLocaleString(locale),
          limit: limit.toLocaleString(locale),
        })
  const detail = [
    context,
    usage?.automatic ? t("Automatic compaction enabled") : null,
  ]
    .filter(Boolean)
    .join("\n")
  return (
    <div
      className="pi-usage"
      role="img"
      tabIndex={0}
      aria-label={detail}
      data-high={percent !== null && percent >= 85}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        aria-hidden="true"
        className={usage?.compacting ? "pi-spin" : undefined}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          opacity=".3"
          strokeDasharray={percent === null ? "2 2" : undefined}
        />
        <circle
          cx="8"
          cy="8"
          r="6"
          pathLength="100"
          strokeDasharray={(usage?.compacting ? 65 : (percent ?? 0)) + " 100"}
          transform="rotate(-90 8 8)"
        />
      </svg>
      <div aria-hidden="true" className="pi-usage-tip">
        {detail}
      </div>
    </div>
  )
}
