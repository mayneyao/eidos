import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import {
  DEFAULT_EIDOS_LITE_PREFERENCES,
  EidosLitePreferencesStore,
  normalizeEidosLitePreferences,
} from "./app-preferences"
import { DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS } from "../shared/keyboard-shortcuts"

describe("Eidos Lite preferences", () => {
  it("defaults existing profiles to Rust and restores the selected runtime on restart", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-lite-runtime-")
    )
    const file = path.join(directory, "preferences.json")
    try {
      await fs.writeFile(file, '{"language":"zh"}')
      await expect(
        new EidosLitePreferencesStore(file).get()
      ).resolves.toMatchObject({
        runtimeBackend: "rust",
        language: "zh",
        agentBackground: "tasks",
      })
      for (const runtimeBackend of ["js", "rust"] as const) {
        await new EidosLitePreferencesStore(file).update({ runtimeBackend })
        await expect(
          new EidosLitePreferencesStore(file).get()
        ).resolves.toMatchObject({ runtimeBackend, language: "zh" })
      }
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  })
  it("round-trips all explicit languages and the system preference", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-lite-language-")
    )
    const filePath = path.join(directory, "preferences.json")
    try {
      for (const language of ["pt-BR", "en", "zh", "system"] as const) {
        await new EidosLitePreferencesStore(filePath).update({ language })
        await expect(
          new EidosLitePreferencesStore(filePath).get()
        ).resolves.toMatchObject({ language })
      }
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  })

  it("starts in rich text and retains an explicit source-mode preference", () => {
    expect(normalizeEidosLitePreferences({}).markdownFileEditingMode).toBe(
      "wysiwyg"
    )
    expect(
      normalizeEidosLitePreferences({ markdownFileEditingMode: "source" })
        .markdownFileEditingMode
    ).toBe("source")
  })
  it("normalizes unknown or stale preference values", () => {
    expect(normalizeEidosLitePreferences(null)).toEqual(
      DEFAULT_EIDOS_LITE_PREFERENCES
    )
    expect(
      normalizeEidosLitePreferences({
        appearance: "sepia",
        timeZone: "Mars/Olympus_Mons",
        defaultSpaceLocation: "",
      })
    ).toEqual(DEFAULT_EIDOS_LITE_PREFERENCES)
  })

  it("persists appearance, layout, calendar, language, time zone, built-in plugins, shortcuts, and Space defaults", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-lite-preferences-")
    )
    const filePath = path.join(directory, "preferences.json")
    const store = new EidosLitePreferencesStore(filePath)

    await expect(store.get()).resolves.toEqual(DEFAULT_EIDOS_LITE_PREFERENCES)
    await expect(
      store.update({
        uiZoom: 1.5,
        appearance: "dark",
        language: "zh",
        markdownFileEditingMode: "wysiwyg",
        htmlFileOpenMode: "source",
        markdownCompatibilityProfile: "obsidian",
        terminalLayout: "side",
        timeZone: "America/New_York",
        weekStartsOnMonday: false,
        hideSystemFieldsInRecords: true,
        builtInPlugins: { terminal: true, agent: false },
        agentFirst: true,
        agentBackground: "always",
        terminalShell: "/bin/zsh",
        keyboardShortcuts: {
          ...DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
          "toggle-sidebar": "Mod+Shift+B",
        },
        automaticUpdates: false,
        defaultSpaceLocation: "/Users/example/Spaces",
      })
    ).resolves.toEqual({
      runtimeBackend: "rust",
      menuOrders: {},
      uiZoom: 1.5,
      appearance: "dark",
      language: "zh",
      markdownFileEditingMode: "wysiwyg",
      htmlFileOpenMode: "source",
      markdownCompatibilityProfile: "obsidian",
      terminalLayout: "side",
      timeZone: "America/New_York",
      weekStartsOnMonday: false,
      builtInPlugins: { terminal: true, agent: false },
      agentFirst: true,
      agentBackground: "always",
      hideSystemFieldsInRecords: true,
      terminalShell: "/bin/zsh",
      keyboardShortcuts: {
        ...DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
        "toggle-sidebar": "Mod+Shift+B",
      },
      automaticUpdates: false,
      automaticSync: "interval",
      defaultSpaceLocation: "/Users/example/Spaces",
    })

    await expect(
      new EidosLitePreferencesStore(filePath).get()
    ).resolves.toEqual({
      runtimeBackend: "rust",
      menuOrders: {},
      uiZoom: 1.5,
      appearance: "dark",
      language: "zh",
      markdownFileEditingMode: "wysiwyg",
      htmlFileOpenMode: "source",
      markdownCompatibilityProfile: "obsidian",
      terminalLayout: "side",
      timeZone: "America/New_York",
      weekStartsOnMonday: false,
      builtInPlugins: { terminal: true, agent: false },
      agentFirst: true,
      agentBackground: "always",
      hideSystemFieldsInRecords: true,
      terminalShell: "/bin/zsh",
      keyboardShortcuts: {
        ...DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
        "toggle-sidebar": "Mod+Shift+B",
      },
      automaticUpdates: false,
      automaticSync: "interval",
      defaultSpaceLocation: "/Users/example/Spaces",
    })
  })

  it("migrates the earlier Terminal-primary preference into the unified layout", () => {
    expect(
      normalizeEidosLitePreferences({ workspaceLayout: "terminal-primary" })
        .terminalLayout
    ).toBe("side")
  })

  it("retains unknown action IDs across restart and normalizes stale menu orders", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-menu-orders-")
    )
    const file = path.join(directory, "preferences.json")
    const store = new EidosLitePreferencesStore(file)
    const menuOrders = {
      "grid.cell": [
        "host/open-mapped-file-sidebar",
        "plugin/uninstalled",
        "core/open-record",
      ],
    }
    await store.update({ menuOrders })
    expect(
      (await new EidosLitePreferencesStore(file).get()).menuOrders
    ).toEqual(menuOrders)
    expect(
      normalizeEidosLitePreferences({
        menuOrders: {
          "grid.cell": [null, "", "core/open-record", "core/open-record", 123],
        },
      }).menuOrders
    ).toEqual({ "grid.cell": ["core/open-record"] })
    await store.update({ menuOrders: { "grid.cell": [] } })
    expect(
      (await new EidosLitePreferencesStore(file).get()).menuOrders
    ).toEqual({ "grid.cell": [] })
  })

  it("migrates retired main and right Terminal layouts to the side split", () => {
    expect(
      normalizeEidosLitePreferences({ terminalLayout: "main" }).terminalLayout
    ).toBe("side")
    expect(
      normalizeEidosLitePreferences({ terminalLayout: "right" }).terminalLayout
    ).toBe("side")
  })
})
