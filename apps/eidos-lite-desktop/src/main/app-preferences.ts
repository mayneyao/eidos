import { isTranslationLanguage } from "../shared/translation"
import fs from "node:fs/promises"
import path from "node:path"
import { normalizeEidosLiteMenuOrders } from "../shared/menu-orders"
import { isEidosLiteLanguage } from "../shared/contracts"

import type {
  EidosLiteAppearance,
  EidosLiteMarkdownEditingMode,
  EidosLiteMarkdownCompatibilityProfile,
  EidosLitePreferences,
  EidosLiteTerminalLayout,
  EidosLiteTimeZone,
} from "../shared/contracts"
import {
  DEFAULT_EIDOS_LITE_BUILT_IN_PLUGINS,
  normalizeEidosLiteBuiltInPlugins,
} from "../shared/built-in-plugins"
import {
  DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
  normalizeEidosLiteKeyboardShortcuts,
} from "../shared/keyboard-shortcuts"

export const DEFAULT_EIDOS_LITE_PREFERENCES: EidosLitePreferences = {
  menuOrders: {},
  uiZoom: 1,
  appearance: "system",
  language: "system",
  markdownFileEditingMode: "wysiwyg",
  htmlFileOpenMode: "preview",
  markdownCompatibilityProfile: "eidos",
  terminalLayout: "bottom",
  timeZone: "system",
  weekStartsOnMonday: true,
  hideSystemFieldsInRecords: false,
  builtInPlugins: { ...DEFAULT_EIDOS_LITE_BUILT_IN_PLUGINS },
  agentFirst: false,
  agentBackground: "tasks",
  terminalShell: null,
  keyboardShortcuts: { ...DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS },
  automaticUpdates: true,
  automaticSync: "interval",
  defaultSpaceLocation: null,
  experimentalTranslation: false,
}

function appearance(value: unknown): EidosLiteAppearance {
  return value === "light" || value === "dark" || value === "system"
    ? value
    : DEFAULT_EIDOS_LITE_PREFERENCES.appearance
}

function language(value: unknown): EidosLitePreferences["language"] {
  return isEidosLiteLanguage(value)
    ? value
    : DEFAULT_EIDOS_LITE_PREFERENCES.language
}

function markdownFileEditingMode(value: unknown): EidosLiteMarkdownEditingMode {
  return value === "source" || value === "wysiwyg"
    ? value
    : DEFAULT_EIDOS_LITE_PREFERENCES.markdownFileEditingMode
}

function markdownCompatibilityProfile(
  value: unknown
): EidosLiteMarkdownCompatibilityProfile {
  return value === "obsidian" || value === "eidos"
    ? value
    : DEFAULT_EIDOS_LITE_PREFERENCES.markdownCompatibilityProfile
}

function terminalLayout(
  value: unknown,
  legacyWorkspaceLayout: unknown
): EidosLiteTerminalLayout {
  if (value === "bottom" || value === "side") {
    return value
  }
  if (value === "main" || value === "right") return "side"
  return legacyWorkspaceLayout === "terminal-primary"
    ? "side"
    : DEFAULT_EIDOS_LITE_PREFERENCES.terminalLayout
}

export function normalizeEidosLiteTimeZone(value: unknown): EidosLiteTimeZone {
  if (value === "system") return value
  if (typeof value !== "string" || value.length === 0) {
    return DEFAULT_EIDOS_LITE_PREFERENCES.timeZone
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format(0)
    return value
  } catch {
    return DEFAULT_EIDOS_LITE_PREFERENCES.timeZone
  }
}

export function normalizeEidosLiteTerminalShell(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 4_096 ||
    value.includes("\0") ||
    !path.isAbsolute(value)
  ) {
    return null
  }
  return path.normalize(value)
}

export function normalizeEidosLitePreferences(
  value: unknown
): EidosLitePreferences {
  const candidate =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {}
  const defaultSpaceLocation = candidate.defaultSpaceLocation
  return {
    menuOrders: normalizeEidosLiteMenuOrders(candidate.menuOrders),
    appearance: appearance(candidate.appearance),
    uiZoom:
      typeof candidate.uiZoom === "number" &&
      Number.isFinite(candidate.uiZoom) &&
      candidate.uiZoom >= 0.75 &&
      candidate.uiZoom <= 2
        ? candidate.uiZoom
        : 1,
    language: language(candidate.language),
    htmlFileOpenMode:
      candidate.htmlFileOpenMode === "source" ? "source" : "preview",
    markdownFileEditingMode: markdownFileEditingMode(
      candidate.markdownFileEditingMode
    ),
    markdownCompatibilityProfile: markdownCompatibilityProfile(
      candidate.markdownCompatibilityProfile
    ),
    terminalLayout: terminalLayout(
      candidate.terminalLayout,
      candidate.workspaceLayout
    ),
    timeZone: normalizeEidosLiteTimeZone(candidate.timeZone),
    hideSystemFieldsInRecords: candidate.hideSystemFieldsInRecords === true,
    weekStartsOnMonday:
      typeof candidate.weekStartsOnMonday === "boolean"
        ? candidate.weekStartsOnMonday
        : DEFAULT_EIDOS_LITE_PREFERENCES.weekStartsOnMonday,
    builtInPlugins: normalizeEidosLiteBuiltInPlugins(candidate.builtInPlugins),
    agentFirst: candidate.agentFirst === true,
    agentBackground:
      candidate.agentBackground === "always" ||
      candidate.agentBackground === "never"
        ? candidate.agentBackground
        : "tasks",
    terminalShell: normalizeEidosLiteTerminalShell(candidate.terminalShell),
    keyboardShortcuts: normalizeEidosLiteKeyboardShortcuts(
      candidate.keyboardShortcuts
    ),
    automaticUpdates:
      typeof candidate.automaticUpdates === "boolean"
        ? candidate.automaticUpdates
        : DEFAULT_EIDOS_LITE_PREFERENCES.automaticUpdates,
    automaticSync:
      candidate.automaticSync === "off" ||
      candidate.automaticSync === "on-change" ||
      candidate.automaticSync === "interval"
        ? candidate.automaticSync
        : DEFAULT_EIDOS_LITE_PREFERENCES.automaticSync,
    defaultSpaceLocation:
      typeof defaultSpaceLocation === "string" && defaultSpaceLocation.trim()
        ? defaultSpaceLocation
        : null,
    experimentalTranslation: candidate.experimentalTranslation === true,
    ...(isTranslationLanguage(candidate.translationSource) && {
      translationSource: candidate.translationSource,
    }),
    ...(isTranslationLanguage(candidate.translationTarget) && {
      translationTarget: candidate.translationTarget,
    }),
  }
}

export class EidosLitePreferencesStore {
  private loaded: Promise<EidosLitePreferences> | null = null
  private mutation: Promise<void> = Promise.resolve()

  constructor(private readonly filePath: string) {}

  async get(): Promise<EidosLitePreferences> {
    this.loaded ??= this.load()
    return { ...(await this.loaded) }
  }

  update(patch: Partial<EidosLitePreferences>): Promise<EidosLitePreferences> {
    let result: EidosLitePreferences | null = null
    const operation = this.mutation.then(async () => {
      const current = await this.get()
      result = normalizeEidosLitePreferences({ ...current, ...patch })
      await this.write(result)
      this.loaded = Promise.resolve(result)
    })
    this.mutation = operation.catch(() => undefined)
    return operation.then(() => ({ ...result! }))
  }

  private async load(): Promise<EidosLitePreferences> {
    try {
      return normalizeEidosLitePreferences(
        JSON.parse(await fs.readFile(this.filePath, "utf8"))
      )
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === "ENOENT" ||
        error instanceof SyntaxError
      ) {
        return { ...DEFAULT_EIDOS_LITE_PREFERENCES }
      }
      throw error
    }
  }

  private async write(preferences: EidosLitePreferences): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`
    await fs.writeFile(
      temporaryPath,
      `${JSON.stringify(preferences, null, 2)}\n`
    )
    await fs.rename(temporaryPath, this.filePath)
  }
}
