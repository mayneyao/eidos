import { DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS } from "../shared/keyboard-shortcuts"
import { eidosLitePreferencesPatch } from "./preferences-patch"

describe("Eidos Lite preference IPC patch", () => {
  it("validates background mode", () => {
    for (const agentBackground of ["tasks", "never", "always"])
      expect(eidosLitePreferencesPatch({ agentBackground })).toEqual({
        agentBackground,
      })
    expect(() => eidosLitePreferencesPatch({ agentBackground: true })).toThrow()
  })
  it("only accepts boolean Agent navigation preferences", () => {
    expect(eidosLitePreferencesPatch({ agentFirst: true })).toEqual({
      agentFirst: true,
    })
    expect(() => eidosLitePreferencesPatch({ agentFirst: "false" })).toThrow()
  })
  it("restricts language packs to supported translation languages", () => {
    const pair = { translationSource: "ja", translationTarget: "en" }
    expect(eidosLitePreferencesPatch(pair)).toEqual(pair)
    expect(() =>
      eidosLitePreferencesPatch({ translationTarget: "../zh" })
    ).toThrow()
  })
  it("only accepts boolean experimental translation preferences", () => {
    for (const experimentalTranslation of [true, false]) {
      expect(eidosLitePreferencesPatch({ experimentalTranslation })).toEqual({
        experimentalTranslation,
      })
    }
    for (const experimentalTranslation of [null, "true", 1]) {
      expect(() =>
        eidosLitePreferencesPatch({ experimentalTranslation })
      ).toThrow("Invalid experimental translation preference")
    }
  })
  it("ignores the removed runtime backend preference", () => {
    expect(eidosLitePreferencesPatch({ runtimeBackend: "js" })).toEqual({})
    expect(eidosLitePreferencesPatch({ runtimeBackend: "rust" })).toEqual({})
  })
  it("accepts all supported language choices through IPC", () => {
    for (const language of ["en", "zh", "pt-BR", "ja", "ko", "system"]) {
      expect(eidosLitePreferencesPatch({ language })).toEqual({ language })
    }
    expect(() => eidosLitePreferencesPatch({ language: "pt-PT" })).toThrow(
      "Invalid language preference"
    )
  })

  it("accepts explicit record system field defaults and rejects non-Boolean input", () => {
    for (const hideSystemFieldsInRecords of [true, false]) {
      expect(eidosLitePreferencesPatch({ hideSystemFieldsInRecords })).toEqual({
        hideSystemFieldsInRecords,
      })
    }
    for (const hideSystemFieldsInRecords of [null, "true", 1]) {
      expect(() =>
        eidosLitePreferencesPatch({ hideSystemFieldsInRecords })
      ).toThrow("Invalid record system fields preference")
    }
  })
  it("accepts stable menu action IDs and rejects malformed or duplicate orders", () => {
    const menuOrders = {
      "grid.cell": ["host/open-mapped-file-sidebar", "plugin/action"],
    }
    expect(eidosLitePreferencesPatch({ menuOrders })).toEqual({ menuOrders })
    for (const invalid of [
      null,
      [],
      { other: [] },
      { "grid.cell": "x" },
      { "grid.cell": [""] },
      { "grid.cell": ["x", "x"] },
      {
        "grid.cell": Array.from(
          { length: 513 },
          (_, index) => `plugin/${index}`
        ),
      },
    ]) {
      expect(() => eidosLitePreferencesPatch({ menuOrders: invalid })).toThrow(
        "Invalid menu order preferences"
      )
    }
  })
  it("accepts HTML opening modes and rejects unsupported editors", () => {
    for (const htmlFileOpenMode of ["preview", "source"]) {
      expect(eidosLitePreferencesPatch({ htmlFileOpenMode })).toEqual({
        htmlFileOpenMode,
      })
    }
    expect(() =>
      eidosLitePreferencesPatch({ htmlFileOpenMode: "wysiwyg" })
    ).toThrow("Invalid HTML file open mode")
  })
  it("accepts bounded UI scales and rejects invalid values", () => {
    expect(eidosLitePreferencesPatch({ uiZoom: 1.5 })).toEqual({ uiZoom: 1.5 })
    for (const uiZoom of [0, -1, 3, NaN, Infinity, "1.5", null]) {
      expect(() => eidosLitePreferencesPatch({ uiZoom })).toThrow(
        "Invalid UI zoom"
      )
    }
  })
  it("keeps every supported preference, including a fixed time zone", () => {
    const patch = {
      appearance: "dark" as const,
      language: "zh" as const,
      markdownFileEditingMode: "wysiwyg" as const,
      markdownCompatibilityProfile: "obsidian" as const,
      terminalLayout: "side" as const,
      timeZone: "Europe/London",
      weekStartsOnMonday: false,
      builtInPlugins: { terminal: true, agent: true },
      terminalShell: "/bin/zsh",
      keyboardShortcuts: DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
      automaticUpdates: false,
      defaultSpaceLocation: "/Users/example/Spaces",
      experimentalTranslation: true,
    }

    expect(eidosLitePreferencesPatch(patch)).toEqual(patch)
  })

  it("accepts the system time zone and rejects invalid zones", () => {
    expect(eidosLitePreferencesPatch({ timeZone: "system" })).toEqual({
      timeZone: "system",
    })
    expect(() =>
      eidosLitePreferencesPatch({ timeZone: "Mars/Olympus_Mons" })
    ).toThrow("Invalid time zone preference")
  })

  it("accepts only supported Terminal layouts", () => {
    for (const terminalLayout of ["bottom", "side"] as const) {
      expect(eidosLitePreferencesPatch({ terminalLayout })).toEqual({
        terminalLayout,
      })
    }
    for (const terminalLayout of ["main", "right", "left"]) {
      expect(() => eidosLitePreferencesPatch({ terminalLayout })).toThrow(
        "Invalid terminal layout preference"
      )
    }
  })

  it("accepts only supported Markdown file editing modes", () => {
    for (const markdownFileEditingMode of ["source", "wysiwyg"] as const) {
      expect(eidosLitePreferencesPatch({ markdownFileEditingMode })).toEqual({
        markdownFileEditingMode,
      })
    }
    expect(() =>
      eidosLitePreferencesPatch({ markdownFileEditingMode: "html" })
    ).toThrow("Invalid Markdown file editing mode preference")
  })

  it("accepts only mutually exclusive Markdown compatibility profiles", () => {
    for (const markdownCompatibilityProfile of ["eidos", "obsidian"] as const) {
      expect(
        eidosLitePreferencesPatch({ markdownCompatibilityProfile })
      ).toEqual({ markdownCompatibilityProfile })
    }
    expect(() =>
      eidosLitePreferencesPatch({
        markdownCompatibilityProfile: "auto" as never,
      })
    ).toThrow("Invalid Markdown compatibility profile preference")
  })

  it("accepts only the complete built-in plugin preference shape", () => {
    expect(
      eidosLitePreferencesPatch({
        builtInPlugins: { terminal: false, agent: true },
      })
    ).toEqual({ builtInPlugins: { terminal: false, agent: true } })
    expect(() =>
      eidosLitePreferencesPatch({ builtInPlugins: { terminal: "yes" } })
    ).toThrow("Invalid built-in plugin preferences")
    expect(() =>
      eidosLitePreferencesPatch({
        builtInPlugins: { terminal: true, unknown: true },
      })
    ).toThrow("Invalid built-in plugin preferences")
  })

  it("accepts only absolute terminal shell paths or the system default", () => {
    expect(eidosLitePreferencesPatch({ terminalShell: "/bin/zsh" })).toEqual({
      terminalShell: "/bin/zsh",
    })
    expect(eidosLitePreferencesPatch({ terminalShell: null })).toEqual({
      terminalShell: null,
    })
    expect(() => eidosLitePreferencesPatch({ terminalShell: "zsh" })).toThrow(
      "Invalid terminal shell preference"
    )
  })
})
