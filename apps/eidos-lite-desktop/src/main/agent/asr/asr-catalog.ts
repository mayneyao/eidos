export interface AsrAssetSpec {
  id: string
  localFile: string
  remoteFile: string
  approxBytes: number
}

export interface AsrLanguagePackSpec extends AsrAssetSpec {
  languages: readonly string[]
  label: string
}

const TINYASR_GITHUB_REV = "39021c5372df3d311c9968583c60331e03ab097b"
const HUGGINGFACE_BASE =
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models"
const GITHUB_RAW_BASE = `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_GITHUB_REV}/models`

export const ASR_SHARED_ASSETS = {
  vad: {
    id: "silero_vad",
    localFile: "silero_vad.onnx",
    remoteFile: "silero_vad.onnx.gz",
    approxBytes: 1_936_861,
  },
  para: {
    id: "tinypar",
    localFile: "tinypar.tpar",
    remoteFile: "tinypar.tpar.gz",
    approxBytes: 714_848,
  },
  lid: {
    id: "tinylid",
    localFile: "tinylid.bin",
    remoteFile: "tinylid.bin.gz",
    approxBytes: 3_878_012,
  },
} as const satisfies Record<string, AsrAssetSpec>

export const ASR_LANGUAGE_PACKS: readonly AsrLanguagePackSpec[] = [
  {
    id: "zh",
    localFile: "zh.tzf",
    remoteFile: "zh.tzf.gz",
    approxBytes: 37_248_441,
    languages: ["zh", "zh-Hans", "zh-Hant"],
    label: "中文 (Chinese)",
  },
  {
    id: "en-es-it-pt",
    localFile: "en-es-it-pt.tzf",
    remoteFile: "en-es-it-pt.tzf.gz",
    approxBytes: 32_201_841,
    languages: ["en", "es", "it", "pt"],
    label: "English / ES / IT / PT",
  },
  {
    id: "en-ru-uk",
    localFile: "en-ru-uk.tzf",
    remoteFile: "en-ru-uk.tzf.gz",
    approxBytes: 33_400_935,
    languages: ["en", "ru", "uk"],
    label: "English / RU / UK",
  },
  {
    id: "ja",
    localFile: "ja.tzf",
    remoteFile: "ja.tzf.gz",
    approxBytes: 38_764_152,
    languages: ["ja", "ja-Hira", "ja-Kana"],
    label: "日本語 (Japanese)",
  },
  {
    id: "ko",
    localFile: "ko.tzf",
    remoteFile: "ko.tzf.gz",
    approxBytes: 37_771_646,
    languages: ["ko"],
    label: "한국어 (Korean)",
  },
  {
    id: "fr-de",
    localFile: "fr-de.tzf",
    remoteFile: "fr-de.tzf.gz",
    approxBytes: 32_274_593,
    languages: ["fr", "de"],
    label: "Français / Deutsch",
  },
  {
    id: "yue",
    localFile: "yue.tzf",
    remoteFile: "yue.tzf.gz",
    approxBytes: 39_728_127,
    languages: ["yue"],
    label: "粵語 (Cantonese)",
  },
  {
    id: "am",
    localFile: "am.tzf",
    remoteFile: "am.tzf.gz",
    approxBytes: 36_730_123,
    languages: ["am"],
    label: "አማርኛ (Amharic)",
  },
  {
    id: "ar",
    localFile: "ar.tzf",
    remoteFile: "ar.tzf.gz",
    approxBytes: 31_288_207,
    languages: [
      "ar",
      "ar-EG",
      "ar-Levantine",
      "ar-Gulf",
      "ar-IQ",
      "ar-MA",
      "ar-DZ",
      "ar-TN",
      "ar-LY",
      "ar-SD",
      "ar-YE",
      "ar-MR",
    ],
    label: "العربية (Arabic)",
  },
  {
    id: "be",
    localFile: "be.tzf",
    remoteFile: "be.tzf.gz",
    approxBytes: 36_771_925,
    languages: ["be"],
    label: "Беларуская (Belarusian)",
  },
  {
    id: "bg-sr-hr-bs-sl-mk",
    localFile: "bg-sr-hr-bs-sl-mk.tzf",
    remoteFile: "bg-sr-hr-bs-sl-mk.tzf.gz",
    approxBytes: 36_792_926,
    languages: ["bg", "sr", "sr_latn", "hr", "bs", "sl", "mk"],
    label: "BG / SR / HR / BS / SL / MK",
  },
  {
    id: "bn",
    localFile: "bn.tzf",
    remoteFile: "bn.tzf.gz",
    approxBytes: 35_834_382,
    languages: ["bn"],
    label: "বাংলা (Bengali)",
  },
  {
    id: "el",
    localFile: "el.tzf",
    remoteFile: "el.tzf.gz",
    approxBytes: 35_845_004,
    languages: ["el"],
    label: "Ελληνικά (Greek)",
  },
  {
    id: "en-fa",
    localFile: "en-fa.tzf",
    remoteFile: "en-fa.tzf.gz",
    approxBytes: 30_111_631,
    languages: ["en", "fa"],
    label: "English / فارسی",
  },
  {
    id: "en-km",
    localFile: "en-km.tzf",
    remoteFile: "en-km.tzf.gz",
    approxBytes: 30_127_841,
    languages: ["en", "km"],
    label: "English / ខ្មែរ",
  },
  {
    id: "fa",
    localFile: "fa.tzf",
    remoteFile: "fa.tzf.gz",
    approxBytes: 35_815_700,
    languages: ["fa"],
    label: "فارسی (Persian)",
  },
  {
    id: "gu-bn-pa-si-or-as",
    localFile: "gu-bn-pa-si-or-as.tzf",
    remoteFile: "gu-bn-pa-si-or-as.tzf.gz",
    approxBytes: 38_290_793,
    languages: ["gu", "bn", "pa", "si", "or", "as"],
    label: "GU / BN / PA / SI / OR / AS",
  },
  {
    id: "he",
    localFile: "he.tzf",
    remoteFile: "he.tzf.gz",
    approxBytes: 37_799_563,
    languages: ["he"],
    label: "עברית (Hebrew)",
  },
  {
    id: "hi-mr-ur",
    localFile: "hi-mr-ur.tzf",
    remoteFile: "hi-mr-ur.tzf.gz",
    approxBytes: 31_845_599,
    languages: ["hi", "hi-Deva", "mr", "mr-Deva", "ur"],
    label: "HI / MR / UR",
  },
  {
    id: "hu-fi-et",
    localFile: "hu-fi-et.tzf",
    remoteFile: "hu-fi-et.tzf.gz",
    approxBytes: 37_774_766,
    languages: ["hu", "fi", "et"],
    label: "HU / FI / ET",
  },
  {
    id: "id-ms",
    localFile: "id-ms.tzf",
    remoteFile: "id-ms.tzf.gz",
    approxBytes: 31_307_751,
    languages: ["id", "ms"],
    label: "Bahasa Indonesia / Melayu",
  },
  {
    id: "ka-hy",
    localFile: "ka-hy.tzf",
    remoteFile: "ka-hy.tzf.gz",
    approxBytes: 36_813_389,
    languages: ["ka", "hy"],
    label: "ქართული / Հայերեն",
  },
  {
    id: "kk-ky",
    localFile: "kk-ky.tzf",
    remoteFile: "kk-ky.tzf.gz",
    approxBytes: 37_766_871,
    languages: ["kk", "ky"],
    label: "Қазақ / Кыргыз",
  },
  {
    id: "ku",
    localFile: "ku.tzf",
    remoteFile: "ku.tzf.gz",
    approxBytes: 36_787_172,
    languages: ["ku-Kurmanji", "ku-Sorani"],
    label: "Kurdî (Kurdish)",
  },
  {
    id: "lt-lv",
    localFile: "lt-lv.tzf",
    remoteFile: "lt-lv.tzf.gz",
    approxBytes: 36_807_639,
    languages: ["lt", "lv"],
    label: "LT / LV",
  },
  {
    id: "mn",
    localFile: "mn.tzf",
    remoteFile: "mn.tzf.gz",
    approxBytes: 36_715_471,
    languages: ["mn"],
    label: "Монгол (Mongolian)",
  },
  {
    id: "my",
    localFile: "my.tzf",
    remoteFile: "my.tzf.gz",
    approxBytes: 35_838_550,
    languages: ["my"],
    label: "မြန်မာ (Burmese)",
  },
  {
    id: "nl-sv-no-da-is-af",
    localFile: "nl-sv-no-da-is-af.tzf",
    remoteFile: "nl-sv-no-da-is-af.tzf.gz",
    approxBytes: 38_278_216,
    languages: ["nl", "sv", "no-Bokmål", "no-Nynorsk", "da", "is", "af"],
    label: "NL / SV / NO / DA / IS / AF",
  },
  {
    id: "pl-cs-sk",
    localFile: "pl-cs-sk.tzf",
    remoteFile: "pl-cs-sk.tzf.gz",
    approxBytes: 31_813_790,
    languages: ["pl", "cs", "sk"],
    label: "PL / CS / SK",
  },
  {
    id: "ro-sq",
    localFile: "ro-sq.tzf",
    remoteFile: "ro-sq.tzf.gz",
    approxBytes: 36_809_390,
    languages: ["ro", "sq"],
    label: "RO / SQ",
  },
  {
    id: "ta-te-kn-ml",
    localFile: "ta-te-kn-ml.tzf",
    remoteFile: "ta-te-kn-ml.tzf.gz",
    approxBytes: 38_749_394,
    languages: ["ta", "te", "kn", "ml"],
    label: "TA / TE / KN / ML",
  },
  {
    id: "tg",
    localFile: "tg.tzf",
    remoteFile: "tg.tzf.gz",
    approxBytes: 36_742_404,
    languages: ["tg"],
    label: "Тоҷикӣ (Tajik)",
  },
  {
    id: "th-lo",
    localFile: "th-lo.tzf",
    remoteFile: "th-lo.tzf.gz",
    approxBytes: 36_804_890,
    languages: ["th", "lo"],
    label: "ไทย / ລາວ",
  },
  {
    id: "tk",
    localFile: "tk.tzf",
    remoteFile: "tk.tzf.gz",
    approxBytes: 36_778_359,
    languages: ["tk"],
    label: "Türkmen (Turkmen)",
  },
  {
    id: "tr-az",
    localFile: "tr-az.tzf",
    remoteFile: "tr-az.tzf.gz",
    approxBytes: 31_313_514,
    languages: ["tr", "az"],
    label: "TR / AZ",
  },
  {
    id: "tt-ba",
    localFile: "tt-ba.tzf",
    remoteFile: "tt-ba.tzf.gz",
    approxBytes: 37_754_690,
    languages: ["tt", "ba"],
    label: "TT / BA",
  },
  {
    id: "uz",
    localFile: "uz.tzf",
    remoteFile: "uz.tzf.gz",
    approxBytes: 34_192_850,
    languages: ["en", "uz-Latn", "uz-Latin-Russian", "uz-Cyrl"],
    label: "Oʻzbek (Uzbek)",
  },
  {
    id: "vi",
    localFile: "vi.tzf",
    remoteFile: "vi.tzf.gz",
    approxBytes: 36_794_081,
    languages: ["vi"],
    label: "Tiếng Việt (Vietnamese)",
  },
]

export const DEFAULT_AUTO_LID_CANDIDATES = [
  "zh",
  "en",
  "ja",
  "ko",
  "es",
  "fr",
  "de",
  "pt",
  "it",
  "ru",
  "uk",
  "yue",
] as const

export const SUPPORTED_AUTO_LID_CANDIDATES = [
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
  "cs",
  "da",
  "de",
  "el",
  "en",
  "es",
  "et",
  "fa",
  "fi",
  "fr",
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
  "my",
  "nl",
  "nb",
  "nn",
  "or",
  "pa",
  "pl",
  "pt",
  "ro",
  "ru",
  "si",
  "sk",
  "sl",
  "sq",
  "sr",
  "sv",
  "ta",
  "te",
  "tg",
  "th",
  "tk",
  "tr",
  "tt",
  "uk",
  "ur",
  "uz",
  "vi",
  "yue",
  "zh",
] as const

export function assetDownloadUrls(
  remoteFile: string,
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const override = env.EIDOS_ASR_MODEL_BASE_URL?.trim()
  if (override) {
    return [`${override.replace(/\/+$/, "")}/${remoteFile}`]
  }
  return [
    `${HUGGINGFACE_BASE}/${remoteFile}`,
    `${GITHUB_RAW_BASE}/${remoteFile}`,
  ]
}

const LID_ALIASES = new Map<string, string>([
  ["ckb", "ku-Sorani"],
  ["kmr", "ku-Kurmanji"],
  ["nb", "no-Bokmål"],
  ["nn", "no-Nynorsk"],
  ["sr-latn", "sr_latn"],
])

function normalizeLanguageCode(input: string): string {
  const cleaned = input.trim().replaceAll("_", "-")
  if (!cleaned) return ""
  const lower = cleaned.toLowerCase()
  const alias = LID_ALIASES.get(lower)
  if (alias) return alias
  if (
    lower.startsWith("ar-") ||
    lower.startsWith("hi-") ||
    lower.startsWith("mr-") ||
    lower.startsWith("ja-") ||
    lower.startsWith("ku-") ||
    lower.startsWith("no-") ||
    lower.startsWith("uz-") ||
    lower.startsWith("sr-")
  ) {
    const packExact = ASR_LANGUAGE_PACKS.some((pack) =>
      pack.languages.some((code) => code.toLowerCase() === lower)
    )
    if (packExact) return lower
  }
  if (lower === "zh-cn" || lower === "zh-sg" || lower === "zh-hans") {
    return "zh-Hans"
  }
  if (
    lower === "zh-tw" ||
    lower === "zh-hk" ||
    lower === "zh-mo" ||
    lower === "zh-hant"
  ) {
    return "zh-Hant"
  }
  if (lower === "zh" || lower.startsWith("zh-")) {
    return "zh-Hans"
  }
  if (lower === "yue" || lower.startsWith("yue-")) {
    return "yue"
  }
  const base = lower.split("-")[0] ?? lower
  return base
}

function resolvePack(
  matches: AsrLanguagePackSpec[],
  installedPackIds: ReadonlySet<string> | undefined
): AsrLanguagePackSpec {
  return (
    (installedPackIds &&
      matches.find((pack) => installedPackIds.has(pack.id))) ??
    matches[0]!
  )
}

function canonicalForPack(
  pack: AsrLanguagePackSpec,
  normalized: string
): string {
  const exact = pack.languages.find(
    (code) => code.toLowerCase() === normalized.toLowerCase()
  )
  if (exact) return exact
  const baseMatch = pack.languages.find(
    (code) => code.toLowerCase().split("-")[0] === normalized.toLowerCase()
  )
  if (baseMatch) return baseMatch
  return pack.languages[0]!
}

export function resolvePackForLanguage(
  lang: string,
  installedPackIds?: ReadonlySet<string>
): { pack: AsrLanguagePackSpec; canonicalLang: string } {
  const normalized = normalizeLanguageCode(lang)
  if (!normalized) {
    throw new Error("Language code is required")
  }
  const matches = ASR_LANGUAGE_PACKS.filter((pack) =>
    pack.languages.some(
      (code) =>
        code.toLowerCase() === normalized.toLowerCase() ||
        code.toLowerCase().split("-")[0] === normalized.toLowerCase()
    )
  )
  if (!matches.length) {
    throw new Error(
      `Unsupported TinyASR language "${lang}". Supported languages: ${ASR_LANGUAGE_PACKS.flatMap((p) => p.languages).join(", ")}`
    )
  }
  const preferred = resolvePack(matches, installedPackIds)
  const canonicalLang = canonicalForPack(preferred, normalized)
  return { pack: preferred, canonicalLang }
}
