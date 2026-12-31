import { describe, expect, it } from "vitest"

import {
  TRANSLATION_LANGUAGES,
  isTranslationLanguage,
  normalizeBrowserTranslationRequest,
  normalizeTranslationModelsRequest,
} from "./translation"

describe("translation contract", () => {
  it("lists the 82 model-pack languages without the core pack", () => {
    expect(TRANSLATION_LANGUAGES).toHaveLength(82)
    expect(new Set(TRANSLATION_LANGUAGES).size).toBe(82)
    expect(TRANSLATION_LANGUAGES).not.toContain("core")
    expect(TRANSLATION_LANGUAGES).toContain("en")
    expect(TRANSLATION_LANGUAGES).toContain("zh")
  })

  it("only accepts distinct known languages and an explicit download flag", () => {
    const pair = { source: "en", target: "zh", download: true }
    expect(
      normalizeTranslationModelsRequest({ ...pair, text: "private" })
    ).toEqual(pair)
    for (const patch of [
      { source: "core" },
      { target: "en" },
      { target: "unknown" },
      { download: 1 },
    ])
      expect(
        normalizeTranslationModelsRequest({ ...pair, ...patch })
      ).toBeNull()
    expect(isTranslationLanguage("en-US")).toBe(false)
  })
  it("rejects unknown browser actions and missing session tokens", () => {
    const request = {
      space: "s",
      id: "i",
      url: "https://example.com/",
      action: "next",
      token: "ok",
    }
    expect(
      normalizeBrowserTranslationRequest({ ...request, action: "apply" })
    ).toBeNull()
    expect(
      normalizeBrowserTranslationRequest({ ...request, token: "" })
    ).toBeNull()
  })

  it("normalizes browser translation requests through the shared URL rules", () => {
    expect(
      normalizeBrowserTranslationRequest({
        space: "space-1",
        id: "tab-1",
        url: "https://example.com/page",
        token: "run",
        action: "next",
      })
    ).toEqual({
      space: "space-1",
      id: "tab-1",
      url: "https://example.com/page",
      token: "run",
      action: "next",
    })
    expect(
      normalizeBrowserTranslationRequest({
        space: "space-1",
        id: "tab-1",
        url: "file:///tmp/page",
        token: "run",
        action: "next",
      })
    ).toBeNull()
    expect(
      normalizeBrowserTranslationRequest({
        space: "",
        id: "tab-1",
        url: "https://example.com/page",
        token: "run",
        action: "next",
      })
    ).toBeNull()
    expect(
      normalizeBrowserTranslationRequest({
        space: "space-1",
        id: "x".repeat(101),
        url: "https://example.com/page",
        token: "run",
        action: "next",
      })
    ).toBeNull()
  })
})
