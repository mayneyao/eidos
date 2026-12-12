import type { EidosLiteLocale } from "../shared/i18n"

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
