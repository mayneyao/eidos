import { describe, expect, it } from "vitest"
import {
  buildSpeechLanguageOptions,
  canonicalSpeechCode,
  filterSpeechLanguageOptions,
  findSpeechLanguageOption,
} from "./speech-language-options"

const packs = [
  {
    id: "zh",
    label: "中文 (Chinese)",
    languages: ["zh", "zh-Hans", "zh-Hant"],
    approxBytes: 1,
    installed: false,
  },
  {
    id: "en-es-it-pt",
    label: "English / ES / IT / PT",
    languages: ["en", "es", "it", "pt"],
    approxBytes: 1,
    installed: false,
  },
  {
    id: "en-ru-uk",
    label: "English / RU / UK",
    languages: ["en", "ru", "uk"],
    approxBytes: 1,
    installed: true,
  },
  {
    id: "yue",
    label: "粵語 (Cantonese)",
    languages: ["yue"],
    approxBytes: 1,
    installed: false,
  },
]

describe("speech language options", () => {
  it("derives deduplicated options from packs with installed preference", () => {
    const options = buildSpeechLanguageOptions(packs, "en")
    const codes = options.map((option) => option.code)
    expect(new Set(codes)).toEqual(
      new Set(["en", "ru", "uk", "es", "it", "pt", "zh-Hans", "zh-Hant", "yue"])
    )
    // Installed-pack languages sort first.
    expect(codes.slice(0, 3)).toEqual(["en", "ru", "uk"])
    expect(new Set(codes).size).toBe(codes.length)
    expect(options.find((option) => option.code === "en")?.pack.id).toBe(
      "en-ru-uk"
    )
    expect(options.find((option) => option.code === "en")?.installed).toBe(true)
  })

  it("canonicalizes zh aliases and keeps Cantonese separate", () => {
    expect(canonicalSpeechCode("zh")).toBe("zh-Hans")
    expect(canonicalSpeechCode("zh-CN")).toBe("zh-Hans")
    expect(canonicalSpeechCode("zh_SG")).toBe("zh-Hans")
    expect(canonicalSpeechCode("zh-TW")).toBe("zh-Hant")
    expect(canonicalSpeechCode("zh-HK")).toBe("zh-Hant")
    expect(canonicalSpeechCode("yue-HK")).toBe("yue")
    const options = buildSpeechLanguageOptions(packs, "en")
    expect(findSpeechLanguageOption(options, "zh-CN")?.code).toBe("zh-Hans")
    expect(findSpeechLanguageOption(options, "zh-hk")?.code).toBe("zh-Hant")
    expect(findSpeechLanguageOption(options, "zh")?.code).toBe("zh-Hans")
    expect(findSpeechLanguageOption(options, "yue")?.code).toBe("yue")
    expect(findSpeechLanguageOption(options, "EN")?.code).toBe("en")
    expect(findSpeechLanguageOption(options, null)).toBeUndefined()
  })

  it("searches by code, autonym, English and localized names", () => {
    const options = buildSpeechLanguageOptions(packs, "zh-CN")
    const codes = (query: string) =>
      filterSpeechLanguageOptions(options, query).map((option) => option.code)
    expect(codes("繁體")).toEqual(["zh-Hant"])
    expect(codes("简体")).toEqual(["zh-Hans"])
    expect(codes("粵語")).toEqual(["yue"])
    expect(codes("Cantonese")).toEqual(["yue"])
    expect(codes("zh-Hant")).toEqual(["zh-Hant"])
    expect(codes("english")).toEqual(["en"])
    expect(codes("français")).toEqual([])
    const french = buildSpeechLanguageOptions(
      [
        {
          id: "fr-de",
          label: "Français / Deutsch",
          languages: ["fr", "de"],
          approxBytes: 1,
          installed: false,
        },
      ],
      "en"
    )
    expect(
      filterSpeechLanguageOptions(french, "français").map((o) => o.code)
    ).toEqual(["fr"])
    expect(
      filterSpeechLanguageOptions(french, "DEUTSCH").map((o) => o.code)
    ).toEqual(["de"])
    expect(codes("zzzz")).toEqual([])
  })

  it("handles many packs without a hardcoded list", () => {
    const many = Array.from({ length: 38 }, (_, index) => ({
      id: `pack-${index}`,
      label: `Pack ${index}`,
      languages: [`x${index}`],
      approxBytes: 1,
      installed: index === 3,
    }))
    const options = buildSpeechLanguageOptions(many, "en")
    expect(options).toHaveLength(38)
    expect(options[0]?.installed).toBe(true)
  })

  it("keeps hyphenated variants distinct and resolves LID aliases", () => {
    const variantPacks = [
      {
        id: "ar",
        label: "Arabic",
        languages: ["ar", "ar-EG", "ar-Levantine"],
        approxBytes: 1,
        installed: false,
      },
      {
        id: "ku",
        label: "Kurdish",
        languages: ["ku-Kurmanji", "ku-Sorani"],
        approxBytes: 1,
        installed: false,
      },
      {
        id: "nl-sv-no-da-is-af",
        label: "Dutch / Scandinavian",
        languages: ["nl", "no-Bokmål", "no-Nynorsk"],
        approxBytes: 1,
        installed: false,
      },
      {
        id: "bg-sr-hr-bs-sl-mk",
        label: "Balkan",
        languages: ["bg", "sr_latn"],
        approxBytes: 1,
        installed: false,
      },
    ]
    const options = buildSpeechLanguageOptions(variantPacks, "en")
    const codes = options.map((option) => option.code)
    expect(codes).toContain("ar-EG")
    expect(codes).toContain("ar-Levantine")
    expect(codes).not.toContain("ar-Levantine".toLowerCase())
    expect(findSpeechLanguageOption(options, "nb")?.code).toBe("no-Bokmål")
    expect(findSpeechLanguageOption(options, "nn")?.code).toBe("no-Nynorsk")
    expect(findSpeechLanguageOption(options, "ckb")?.code).toBe("ku-Sorani")
    expect(findSpeechLanguageOption(options, "kmr")?.code).toBe("ku-Kurmanji")
    expect(findSpeechLanguageOption(options, "sr-Latn")?.code).toBe("sr_latn")
    expect(canonicalSpeechCode("sr_latn")).toBe("sr_latn")
    expect(
      filterSpeechLanguageOptions(options, "Bokmål").map((o) => o.code)
    ).toEqual(["no-Bokmål"])
    expect(
      filterSpeechLanguageOptions(options, "levantine").map((o) => o.code)
    ).toContain("ar-Levantine")
    // Native codes preserved verbatim; labels never echo the code or
    // repeat the secondary name.
    const sr = options.find((option) => option.code === "sr_latn")
    expect(sr?.label).toBe("Srpski (latinica)")
    expect(sr?.detail).toBe("Serbian (Latin)")
    const uz = buildSpeechLanguageOptions(
      [
        {
          id: "uz",
          label: "Uzbek",
          languages: ["uz-Latn", "uz-Latin-Russian", "uz-Cyrl"],
          approxBytes: 1,
          installed: false,
        },
      ],
      "en"
    )
    expect(uz.map((option) => option.label)).not.toContain("LATIN_RUSSIAN")
    expect(
      uz.find((option) => option.code === "uz-Latin-Russian")?.label
    ).toContain("Oʻzbek")
    for (const pack of variantPacks) {
      for (const option of buildSpeechLanguageOptions([pack], "en")) {
        expect(option.label.toLowerCase()).not.toBe(option.code.toLowerCase())
        if (option.detail) {
          expect(option.label.toLowerCase()).not.toContain(
            option.detail.toLowerCase()
          )
        }
      }
    }
    const zh = buildSpeechLanguageOptions(
      [
        {
          id: "zh",
          label: "Chinese",
          languages: ["zh-Hans", "zh-Hant"],
          approxBytes: 1,
          installed: false,
        },
      ],
      "en"
    )
    expect(zh.find((option) => option.code === "zh-Hans")).toMatchObject({
      label: "简体中文",
      detail: "Simplified Chinese",
    })
    const zhLocal = buildSpeechLanguageOptions(
      [
        {
          id: "zh",
          label: "Chinese",
          languages: ["zh-Hans", "zh-Hant"],
          approxBytes: 1,
          installed: false,
        },
      ],
      "zh-CN"
    )
    expect(zhLocal.find((option) => option.code === "zh-Hans")?.detail).toBe("")
  })
})
