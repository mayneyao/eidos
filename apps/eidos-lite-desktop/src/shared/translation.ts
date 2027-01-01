import { browserUrl } from "./sidebar-browser"

export const TRANSLATION_LANGUAGES: readonly string[] = [
  "af",
  "am",
  "ar",
  "as",
  "az",
  "ba",
  "be",
  "bg",
  "bn",
  "bs",
  "ca",
  "cs",
  "cy",
  "da",
  "de",
  "el",
  "en",
  "es",
  "et",
  "fa",
  "fi",
  "fr",
  "gl",
  "gu",
  "he",
  "hi",
  "hr",
  "hu",
  "hy",
  "id",
  "is",
  "it",
  "ja",
  "jv",
  "ka",
  "kk",
  "km",
  "kn",
  "ko",
  "ku",
  "ky",
  "lo",
  "lt",
  "lv",
  "mk",
  "ml",
  "mn",
  "mr",
  "ms",
  "mt",
  "my",
  "ne",
  "nl",
  "no",
  "or",
  "pa",
  "pl",
  "ps",
  "pt",
  "ro",
  "ru",
  "si",
  "sk",
  "sl",
  "so",
  "sq",
  "sr",
  "sv",
  "ta",
  "te",
  "tg",
  "th",
  "tk",
  "tl",
  "tr",
  "tt",
  "uk",
  "ur",
  "uz",
  "vi",
  "yue",
  "zh",
]

export interface TranslationRequest {
  source: string
  target: string
  text: string
  download: boolean
}

export type TranslationResult =
  | { ok: true; text: string }
  | {
      ok: false
      error:
        | "disabled"
        | "download-required"
        | "download-failed"
        | "invalid"
        | "failed"
        | "busy"
    }

export type TranslationModelsRequest = Pick<
  TranslationRequest,
  "source" | "target" | "download"
>
export type TranslationStatus =
  | { ok: true }
  | Extract<TranslationResult, { ok: false }>

export interface TranslationDownloadProgress {
  source: string
  target: string
  downloadedBytes: number
  totalBytes: number
  percent: number | null
  completedFiles: number
  totalFiles: number
  status: "downloading" | "ready" | "error"
}
export interface BrowserTranslationRequest {
  token: string
  action: "next" | "stop"
  space: string
  id: string
  url: string
}

const translationLanguageSet: ReadonlySet<string> = new Set(
  TRANSLATION_LANGUAGES
)

export function isTranslationLanguage(value: unknown): value is string {
  return typeof value === "string" && translationLanguageSet.has(value)
}

export function normalizeTranslationModelsRequest(
  value: unknown
): TranslationModelsRequest | null {
  if (!value || typeof value !== "object") return null
  const { source, target, download } = value as Record<string, unknown>
  if (
    !isTranslationLanguage(source) ||
    !isTranslationLanguage(target) ||
    source === target ||
    typeof download !== "boolean"
  )
    return null
  return { source, target, download }
}

/**
 * Validates an untrusted browser translation request. The URL is normalized
 * through the shared browser URL rules; returns `null` when invalid.
 */
export function normalizeBrowserTranslationRequest(
  value: unknown
): BrowserTranslationRequest | null {
  if (typeof value !== "object" || value === null) return null
  const candidate = value as Record<string, unknown>
  if (typeof candidate.space !== "string" || candidate.space.length === 0)
    return null
  if (
    typeof candidate.id !== "string" ||
    candidate.id.length === 0 ||
    candidate.id.length > 100
  )
    return null
  const { token, action } = candidate
  if (
    typeof token !== "string" ||
    !/^[a-z0-9-]{1,64}$/i.test(token) ||
    (action !== "next" && action !== "stop")
  )
    return null
  const url = browserUrl(candidate.url)
  if (!url) return null
  return { space: candidate.space, id: candidate.id, url, token, action }
}
