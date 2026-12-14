import {
  DEFAULT_EIDOS_LITE_BUILT_IN_PLUGINS,
  isEidosLiteBuiltInPlugins,
  isEidosLiteShortcutEnabled,
  normalizeEidosLiteBuiltInPlugins,
} from "./built-in-plugins"

describe("Eidos Lite built-in plugins", () => {
  it("defaults Agent on and Terminal off, including existing preferences", () => {
    expect(DEFAULT_EIDOS_LITE_BUILT_IN_PLUGINS).toEqual({
      terminal: false,
      agent: true,
    })
    expect(normalizeEidosLiteBuiltInPlugins(undefined)).toEqual(
      DEFAULT_EIDOS_LITE_BUILT_IN_PLUGINS
    )
    expect(normalizeEidosLiteBuiltInPlugins({ terminal: true })).toEqual({
      terminal: true,
      agent: true,
    })
    expect(normalizeEidosLiteBuiltInPlugins({ terminal: "yes" })).toEqual(
      DEFAULT_EIDOS_LITE_BUILT_IN_PLUGINS
    )
  })

  it("accepts only the complete registered plugin shape", () => {
    expect(isEidosLiteBuiltInPlugins({ terminal: false, agent: false })).toBe(
      true
    )
    expect(isEidosLiteBuiltInPlugins({ terminal: false })).toBe(false)
    expect(isEidosLiteBuiltInPlugins({ terminal: false, unknown: true })).toBe(
      false
    )
    expect(isEidosLiteBuiltInPlugins({ terminal: "yes" })).toBe(false)
  })

  it("activates terminal shortcuts only with the terminal plugin", () => {
    expect(
      isEidosLiteShortcutEnabled("toggle-terminal", {
        terminal: false,
        agent: true,
      })
    ).toBe(false)
    expect(
      isEidosLiteShortcutEnabled("toggle-terminal-position", {
        terminal: true,
        agent: false,
      })
    ).toBe(true)
    expect(
      isEidosLiteShortcutEnabled("toggle-sync", {
        terminal: false,
        agent: false,
      })
    ).toBe(true)
  })
})
