import type { AsrLanguagePackStatus } from "../../../shared/agent/contracts"

export interface SpeechLanguageOption {
  /** Canonical language code passed to the ASR service. */
  code: string
  /** Primary display name (autonym when known, otherwise localized/English). */
  label: string
  /** Secondary muted name, e.g. localized namespaced name. */
  detail: string
  /** Lowercase text used for search: code, aliases, autonym, localized names. */
  searchText: string
  /** Preferred pack for this language (an installed pack wins). */
  pack: AsrLanguagePackStatus
  installed: boolean
}

const KNOWN_LANGUAGES: Record<
  string,
  { autonym: string; english: string; aliases?: string[] }
> = {
  zh: { autonym: "中文", english: "Chinese" },
  "zh-Hans": {
    autonym: "简体中文",
    english: "Simplified Chinese",
    aliases: [
      "zh",
      "zh-cn",
      "zh-sg",
      "chinese simplified",
      "中文简体",
      "简体中文",
    ],
  },
  "zh-Hant": {
    autonym: "繁體中文",
    english: "Traditional Chinese",
    aliases: [
      "zh-tw",
      "zh-hk",
      "zh-mo",
      "chinese traditional",
      "中文繁體",
      "繁體中文",
      "繁体中文",
    ],
  },
  yue: {
    autonym: "粵語",
    english: "Cantonese",
    aliases: ["cantonese", "粤语", "廣東話", "广东话"],
  },
  en: { autonym: "English", english: "English" },
  es: { autonym: "Español", english: "Spanish" },
  it: { autonym: "Italiano", english: "Italian" },
  pt: { autonym: "Português", english: "Portuguese" },
  ru: { autonym: "Русский", english: "Russian" },
  uk: { autonym: "Українська", english: "Ukrainian" },
  ja: { autonym: "日本語", english: "Japanese" },
  ko: { autonym: "한국어", english: "Korean" },
  fr: { autonym: "Français", english: "French" },
  de: { autonym: "Deutsch", english: "German" },
  ar: { autonym: "العربية", english: "Arabic" },
  hi: { autonym: "हिन्दी", english: "Hindi" },
  bn: { autonym: "বাংলা", english: "Bengali" },
  id: { autonym: "Bahasa Indonesia", english: "Indonesian" },
  ms: { autonym: "Bahasa Melayu", english: "Malay" },
  th: { autonym: "ไทย", english: "Thai" },
  vi: { autonym: "Tiếng Việt", english: "Vietnamese" },
  tr: { autonym: "Türkçe", english: "Turkish" },
  nl: { autonym: "Nederlands", english: "Dutch" },
  pl: { autonym: "Polski", english: "Polish" },
  sv: { autonym: "Svenska", english: "Swedish" },
  da: { autonym: "Dansk", english: "Danish" },
  nb: { autonym: "Norsk", english: "Norwegian" },
  fi: { autonym: "Suomi", english: "Finnish" },
  cs: { autonym: "Čeština", english: "Czech" },
  sk: { autonym: "Slovenčina", english: "Slovak" },
  hu: { autonym: "Magyar", english: "Hungarian" },
  ro: { autonym: "Română", english: "Romanian" },
  bg: { autonym: "Български", english: "Bulgarian" },
  hr: { autonym: "Hrvatski", english: "Croatian" },
  sr: { autonym: "Српски", english: "Serbian" },
  sl: { autonym: "Slovenščina", english: "Slovenian" },
  et: { autonym: "Eesti", english: "Estonian" },
  lv: { autonym: "Latviešu", english: "Latvian" },
  lt: { autonym: "Lietuvių", english: "Lithuanian" },
  el: { autonym: "Ελληνικά", english: "Greek" },
  he: { autonym: "עברית", english: "Hebrew" },
  fa: { autonym: "فارسی", english: "Persian" },
  ur: { autonym: "اردو", english: "Urdu" },
  ta: { autonym: "தமிழ்", english: "Tamil" },
  te: { autonym: "తెలుగు", english: "Telugu" },
  ml: { autonym: "മലയാളം", english: "Malayalam" },
  kn: { autonym: "ಕನ್ನಡ", english: "Kannada" },
  mr: { autonym: "मराठी", english: "Marathi" },
  gu: { autonym: "ગુજરાતી", english: "Gujarati" },
  pa: { autonym: "ਪੰਜਾਬੀ", english: "Punjabi" },
  sw: { autonym: "Kiswahili", english: "Swahili" },
  fil: { autonym: "Filipino", english: "Filipino" },
  am: { autonym: "አማርኛ", english: "Amharic" },
  ka: { autonym: "ქართული", english: "Georgian" },
  az: { autonym: "Azərbaycan", english: "Azerbaijani" },
  kk: { autonym: "Қазақша", english: "Kazakh" },
  uz: { autonym: "Oʻzbek", english: "Uzbek" },
  ba: { autonym: "Башҡорт", english: "Bashkir" },
  "ar-Levantine": {
    autonym: "العربية الشامية",
    english: "Levantine Arabic",
    aliases: ["levantine", "ar-levantine", "levantine arabic"],
  },
  "no-Bokmål": {
    autonym: "Norsk bokmål",
    english: "Norwegian Bokmål",
    aliases: ["nb", "no", "bokmål", "bokmal", "norwegian bokmål"],
  },
  "no-Nynorsk": {
    autonym: "Norsk nynorsk",
    english: "Norwegian Nynorsk",
    aliases: ["nn", "no", "nynorsk", "norwegian nynorsk"],
  },
  "ku-Sorani": {
    autonym: "کوردی سۆرانی",
    english: "Sorani Kurdish",
    aliases: ["ckb", "ku", "sorani", "kurdish sorani", "central kurdish"],
  },
  "ku-Kurmanji": {
    autonym: "Kurmancî",
    english: "Kurmanji Kurdish",
    aliases: ["kmr", "ku", "kurmanji", "kurdish kurmanji", "northern kurdish"],
  },
  sr_latn: {
    autonym: "Srpski (latinica)",
    english: "Serbian (Latin)",
    aliases: ["sr-latn", "serbian latin"],
  },
  "ar-Gulf": {
    autonym: "العربية الخليجية",
    english: "Gulf Arabic",
    aliases: ["gulf", "gulf arabic"],
  },
  "uz-Latin-Russian": {
    autonym: "Oʻzbek (lotin-rus)",
    english: "Uzbek (Latin-Russian)",
    aliases: ["uz-latin-russian", "latin-russian"],
  },
  "mr-Deva": {
    autonym: "मराठी (देवनागरी)",
    english: "Marathi (Devanagari)",
    aliases: ["mr-deva", "marathi devanagari"],
  },
  "uz-Latn": {
    autonym: "Oʻzbek (lotin)",
    english: "Uzbek (Latin)",
    aliases: ["uz-latn", "uz-latin"],
  },
  "hi-Deva": {
    autonym: "हिन्दी (देवनागरी)",
    english: "Hindi (Devanagari)",
    aliases: ["hi-deva", "hindi devanagari"],
  },
}

/**
 * Maps a stored or user-supplied language value onto the native pack
 * code. Native codes are preserved verbatim (`sr_latn` stays
 * `sr_latn`, `no-Bokmål` stays indexed as-is); only true aliases are
 * rewritten: regional zh onto Hans/Hant, and LID codes `nb`/`nn`/
 * `ckb`/`kmr` onto their native variants.
 */
export function canonicalSpeechCode(code: string): string {
  const cleaned = code.trim()
  const compare = cleaned.replaceAll("_", "-").toLowerCase()
  if (
    ["zh-cn", "zh-sg", "zh-hans"].includes(compare) ||
    compare.startsWith("zh-hans-")
  )
    return "zh-Hans"
  if (
    ["zh-tw", "zh-hk", "zh-mo", "zh-hant"].includes(compare) ||
    compare.startsWith("zh-hant-")
  )
    return "zh-Hant"
  if (compare === "zh") return "zh-Hans"
  if (compare === "yue" || compare.startsWith("yue-")) return "yue"
  if (compare === "nb") return "no-Bokmål"
  if (compare === "nn") return "no-Nynorsk"
  if (compare === "ckb") return "ku-Sorani"
  if (compare === "kmr") return "ku-Kurmanji"
  if (compare === "sr-latn") return "sr_latn"
  const known = Object.keys(KNOWN_LANGUAGES).find(
    (key) => key.replaceAll("_", "-").toLowerCase() === compare
  )
  return known ?? cleaned
}

function displayName(
  locale: string,
  code: string
): { localized: string; english: string; self: string } | null {
  try {
    const localized = new Intl.DisplayNames([locale], {
      type: "language",
    }).of(code)
    const english = new Intl.DisplayNames(["en"], {
      type: "language",
    }).of(code)
    const self = new Intl.DisplayNames([code], {
      type: "language",
    }).of(code)
    const clean = (value: string | undefined) =>
      value && value.toLowerCase() !== code.toLowerCase() ? value : undefined
    const localizedName = clean(localized)
    const englishName = clean(english)
    const selfName = clean(self)
    if (!localizedName && !englishName && !selfName) return null
    return {
      localized: localizedName ?? englishName ?? selfName ?? code,
      english: englishName ?? localizedName ?? selfName ?? code,
      self: selfName ?? englishName ?? localizedName ?? code,
    }
  } catch {
    return null
  }
}

export function buildSpeechLanguageOptions(
  packs: readonly AsrLanguagePackStatus[],
  locale: string
): SpeechLanguageOption[] {
  const byCode = new Map<string, SpeechLanguageOption>()
  for (const pack of packs) {
    for (const rawCode of pack.languages) {
      const code = canonicalSpeechCode(rawCode)
      const key = code.toLowerCase()
      const existing = byCode.get(key)
      if (existing) {
        // One option per language; an installed pack is preferred.
        if (!existing.installed && pack.installed) {
          existing.pack = pack
          existing.installed = true
        }
        continue
      }
      const known = KNOWN_LANGUAGES[code] ?? KNOWN_LANGUAGES[key]
      const names = displayName(locale, code)
      const autonym = known?.autonym ?? names?.self
      const english = known?.english ?? names?.english ?? code
      const localized = names?.localized ?? english
      // Primary line is the autonym (or the localized name when no
      // autonym is known); the secondary line carries at most one
      // localized name, and only when it adds information.
      const label = autonym ?? localized
      const isCodeLike = (value: string) =>
        value.includes("_") || /\b[A-Z]{2,}\b/.test(value)
      // Secondary line: the UI-locale name only, shown solely when it
      // adds information beyond the primary autonym and the code.
      // English is used only when the localized name is unusable
      // (raw code or an Intl code-like artifact such as LATIN_RUSSIAN).
      const detail =
        localized && !isCodeLike(localized)
          ? localized.toLowerCase() !== label.toLowerCase() &&
            localized.toLowerCase() !== code.toLowerCase()
            ? localized
            : ""
          : english &&
              !isCodeLike(english) &&
              english.toLowerCase() !== label.toLowerCase() &&
              english.toLowerCase() !== code.toLowerCase()
            ? english
            : ""
      byCode.set(key, {
        code,
        label,
        detail,
        searchText: [
          code,
          rawCode,
          ...(known?.aliases ?? []),
          autonym ?? "",
          english,
          localized,
        ]
          .join(" ")
          .toLocaleLowerCase(locale),
        pack,
        installed: pack.installed,
      })
    }
  }
  return [...byCode.values()].sort(
    (left, right) =>
      Number(right.installed) - Number(left.installed) ||
      left.label.localeCompare(right.label, locale) ||
      left.code.localeCompare(right.code)
  )
}

/** Finds the option for a stored default language, resolving zh aliases. */
export function findSpeechLanguageOption(
  options: readonly SpeechLanguageOption[],
  value: string | null | undefined
): SpeechLanguageOption | undefined {
  if (!value) return undefined
  const canonical = canonicalSpeechCode(value).toLowerCase()
  const exact = options.find(
    (option) => option.code.toLowerCase() === canonical
  )
  if (exact) return exact
  // A bare "zh" stored default resolves to Simplified when only zh is listed.
  return options.find((option) =>
    option.searchText
      .split(/\s+/)
      .some((token) => token === value.trim().toLowerCase())
  )
}

export function filterSpeechLanguageOptions(
  options: readonly SpeechLanguageOption[],
  query: string
): SpeechLanguageOption[] {
  const search = query.trim().toLocaleLowerCase()
  if (!search) return [...options]
  return options.filter((option) => option.searchText.includes(search))
}
