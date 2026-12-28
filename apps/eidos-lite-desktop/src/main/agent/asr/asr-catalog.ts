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
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main"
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
    approxBytes: 734_003,
  },
  lid: {
    id: "tinylid",
    localFile: "tinylid.bin",
    remoteFile: "tinylid.bin.gz",
    approxBytes: 3_879_731,
  },
} as const satisfies Record<string, AsrAssetSpec>

export const ASR_LANGUAGE_PACKS: readonly AsrLanguagePackSpec[] = [
  {
    id: "zh",
    localFile: "zh.tzf",
    remoteFile: "zh.tzf.gz",
    approxBytes: 37_224_448,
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
    languages: ["ja"],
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
    approxBytes: 39_741_030,
    languages: ["yue"],
    label: "粵語 (Cantonese)",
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

function normalizeLanguageCode(input: string): string {
  const cleaned = input.trim().replaceAll("_", "-")
  if (!cleaned) return ""
  const lower = cleaned.toLowerCase()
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
  const preferred =
    (installedPackIds && matches.find((p) => installedPackIds.has(p.id))) ??
    matches[0]!
  const exact = preferred.languages.find(
    (code) => code.toLowerCase() === normalized.toLowerCase()
  )
  const baseMatch = preferred.languages.find(
    (code) => code.toLowerCase().split("-")[0] === normalized.toLowerCase()
  )
  const canonicalLang = exact ?? baseMatch ?? preferred.languages[0]!
  return { pack: preferred, canonicalLang }
}
