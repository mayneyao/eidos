import { useEffect, useState } from "react"
import { useEidosFileUI } from "./context"
import {
  eidosFileDateTimeText,
  eidosFileResolvedTimeZone,
} from "./eidos-file-date-time"

export function EidosFileRelativeTime({
  value,
  title,
}: {
  value: string
  title: string
}) {
  const {
    locale,
    interactionMode,
    timeZone,
    calendarTimeZoneData,
    translate: t,
  } = useEidosFileUI()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const instant = new Date(value)
  const seconds = (instant.getTime() - now) / 1000
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3600],
    ["minute", 60],
    ["second", 1],
  ]
  const [unit, size] =
    units.find(([, size]) => Math.abs(seconds) >= size) ??
    units[units.length - 1]!
  function displayTime() {
    if (!Number.isFinite(seconds)) return title
    if (interactionMode === "mobile" && seconds <= 0) {
      if (seconds > -60) return t("Just now")
      if (seconds > -3 * 86400) {
        const zone = eidosFileResolvedTimeZone(timeZone)
        const local = eidosFileDateTimeText(instant, zone, calendarTimeZoneData)
        const today = eidosFileDateTimeText(
          new Date(now),
          zone,
          calendarTimeZoneData
        )
        // Compare calendar days in the selected zone, even over a DST transition.
        if (local[10] === " " && today[10] === " ") {
          const days =
            (Date.parse(today.slice(0, 10)) - Date.parse(local.slice(0, 10))) /
            86400000
          if (days === 0 || days === 1)
            return `${days === 0 ? t("Today") : t("Yesterday")} ${local.slice(11, 16)}`
        }
      }
    }
    return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
      Math.round(seconds / size),
      unit
    )
  }
  return (
    <time
      dateTime={value}
      title={title}
      className="shrink-0 text-xs tabular-nums text-muted-foreground"
    >
      {displayTime()}
    </time>
  )
}
