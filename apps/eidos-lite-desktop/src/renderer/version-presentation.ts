import { translateEidosLite, type EidosLiteLocale } from "../shared/i18n"
import type { SpaceSyncHistoryStatus } from "../shared/contracts"

// Keep notes as written. Only substitute the default messages from SpaceSession.
export function commitTitle(message: string, t: (key: string) => string) {
  return message === "Automatic Sync checkpoint" ||
    message === "Eidos Lite local checkpoint"
    ? t(message)
    : message
}

const formatters = new Map<EidosLiteLocale, Intl.DateTimeFormat>()

export function versionTime(timestamp: number, locale: EidosLiteLocale) {
  let formatter = formatters.get(locale)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    })
    formatters.set(locale, formatter)
  }
  return formatter.format(timestamp)
}

interface HistorySyncPresentation {
  tone: SpaceSyncHistoryStatus["state"]
  title: string
  detail: string
}

export function historySyncPresentation(
  sync: SpaceSyncHistoryStatus,
  locale: EidosLiteLocale = "en"
): HistorySyncPresentation {
  const t = (key: string, values?: Record<string, string>) =>
    translateEidosLite(locale, key, values)
  const checked = sync.checkedAtMs
    ? t("Last checked {time}.", {
        time: versionTime(sync.checkedAtMs, locale),
      })
    : t("Open Sync to check the cloud.")
  switch (sync.state) {
    case "up_to_date":
      return {
        tone: sync.state,
        title: t("Latest saved version is in the cloud"),
        detail: checked,
      }
    case "ahead":
      return {
        tone: sync.state,
        title:
          sync.ahead === 1
            ? t("1 local saved version waiting to upload")
            : t("{count} local saved versions waiting to upload", {
                count: sync.ahead.toLocaleString(locale),
              }),
        detail: checked,
      }
    case "behind":
      return {
        tone: sync.state,
        title:
          sync.behind === 1
            ? t("Cloud has 1 newer saved version")
            : t("Cloud has {count} newer saved versions", {
                count: sync.behind.toLocaleString(locale),
              }),
        detail: t("Open Sync to download the latest changes.") + " " + checked,
      }
    case "diverged":
      return {
        tone: sync.state,
        title: t("This device and the cloud both have new saved versions"),
        detail:
          t(
            "{local} local-only · {remote} cloud-only. Open Sync to review them safely.",
            {
              local: sync.ahead.toLocaleString(locale),
              remote: sync.behind.toLocaleString(locale),
            }
          ) +
          " " +
          checked,
      }
    case "unknown":
      return {
        tone: sync.state,
        title: t("Cloud history has not been checked yet"),
        detail: checked,
      }
  }
}
