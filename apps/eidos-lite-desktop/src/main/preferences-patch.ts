import { isTranslationLanguage } from "../shared/translation"
import {
  isEidosLiteLanguage,
  type EidosLitePreferences,
} from "../shared/contracts"
import { isEidosLiteBuiltInPlugins } from "../shared/built-in-plugins"
import { isEidosLiteKeyboardShortcuts } from "../shared/keyboard-shortcuts"
import { isEidosLiteMenuOrders } from "../shared/menu-orders"
import {
  normalizeEidosLiteTerminalShell,
  normalizeEidosLiteTimeZone,
} from "./app-preferences"

export function eidosLitePreferencesPatch(
  value: unknown
): Partial<EidosLitePreferences> {
  if (typeof value !== "object" || value === null) {
    throw new Error("Invalid preferences")
  }
  const candidate = value as Record<string, unknown>
  const patch: Partial<EidosLitePreferences> = {}
  if ("menuOrders" in candidate) {
    if (!isEidosLiteMenuOrders(candidate.menuOrders))
      throw new Error("Invalid menu order preferences")
    patch.menuOrders = candidate.menuOrders
  }
  if ("uiZoom" in candidate) {
    if (
      typeof candidate.uiZoom !== "number" ||
      !Number.isFinite(candidate.uiZoom) ||
      candidate.uiZoom < 0.75 ||
      candidate.uiZoom > 2
    )
      throw new Error("Invalid UI zoom preference")
    patch.uiZoom = candidate.uiZoom
  }
  if ("appearance" in candidate) {
    if (
      candidate.appearance !== "system" &&
      candidate.appearance !== "light" &&
      candidate.appearance !== "dark"
    ) {
      throw new Error("Invalid appearance preference")
    }
    patch.appearance = candidate.appearance
  }
  if ("language" in candidate) {
    if (!isEidosLiteLanguage(candidate.language)) {
      throw new Error("Invalid language preference")
    }
    patch.language = candidate.language
  }
  if ("markdownFileEditingMode" in candidate) {
    if (
      candidate.markdownFileEditingMode !== "source" &&
      candidate.markdownFileEditingMode !== "wysiwyg"
    ) {
      throw new Error("Invalid Markdown file editing mode preference")
    }
    patch.markdownFileEditingMode = candidate.markdownFileEditingMode
  }
  if ("htmlFileOpenMode" in candidate) {
    if (
      candidate.htmlFileOpenMode !== "source" &&
      candidate.htmlFileOpenMode !== "preview"
    ) {
      throw new Error("Invalid HTML file open mode")
    }
    patch.htmlFileOpenMode = candidate.htmlFileOpenMode
  }
  if ("markdownCompatibilityProfile" in candidate) {
    if (
      candidate.markdownCompatibilityProfile !== "eidos" &&
      candidate.markdownCompatibilityProfile !== "obsidian"
    ) {
      throw new Error("Invalid Markdown compatibility profile preference")
    }
    patch.markdownCompatibilityProfile = candidate.markdownCompatibilityProfile
  }
  if ("terminalLayout" in candidate) {
    if (
      candidate.terminalLayout !== "bottom" &&
      candidate.terminalLayout !== "side"
    ) {
      throw new Error("Invalid terminal layout preference")
    }
    patch.terminalLayout = candidate.terminalLayout
  }
  if ("timeZone" in candidate) {
    const normalized = normalizeEidosLiteTimeZone(candidate.timeZone)
    if (normalized !== candidate.timeZone) {
      throw new Error("Invalid time zone preference")
    }
    patch.timeZone = normalized
  }
  if ("hideSystemFieldsInRecords" in candidate) {
    if (typeof candidate.hideSystemFieldsInRecords !== "boolean") {
      throw new Error("Invalid record system fields preference")
    }
    patch.hideSystemFieldsInRecords = candidate.hideSystemFieldsInRecords
  }
  if ("weekStartsOnMonday" in candidate) {
    if (typeof candidate.weekStartsOnMonday !== "boolean") {
      throw new Error("Invalid first day of week preference")
    }
    patch.weekStartsOnMonday = candidate.weekStartsOnMonday
  }
  if ("agentFirst" in candidate) {
    if (typeof candidate.agentFirst !== "boolean")
      throw new Error("Invalid Pite navigation preference")
    patch.agentFirst = candidate.agentFirst
  }
  if ("agentBackground" in candidate) {
    const mode = candidate.agentBackground
    if (mode !== "tasks" && mode !== "always" && mode !== "never")
      throw new Error("Invalid Pite background preference")
    patch.agentBackground = mode
  }
  if ("builtInPlugins" in candidate) {
    if (!isEidosLiteBuiltInPlugins(candidate.builtInPlugins)) {
      throw new Error("Invalid built-in plugin preferences")
    }
    patch.builtInPlugins = { ...candidate.builtInPlugins }
  }
  if ("terminalShell" in candidate) {
    if (candidate.terminalShell === null) {
      patch.terminalShell = null
    } else {
      const normalized = normalizeEidosLiteTerminalShell(
        candidate.terminalShell
      )
      if (!normalized) throw new Error("Invalid terminal shell preference")
      patch.terminalShell = normalized
    }
  }
  if ("keyboardShortcuts" in candidate) {
    if (!isEidosLiteKeyboardShortcuts(candidate.keyboardShortcuts)) {
      throw new Error("Invalid keyboard shortcut preferences")
    }
    patch.keyboardShortcuts = candidate.keyboardShortcuts
  }
  if ("automaticUpdates" in candidate) {
    if (typeof candidate.automaticUpdates !== "boolean") {
      throw new Error("Invalid automatic update preference")
    }
    patch.automaticUpdates = candidate.automaticUpdates
  }
  if ("automaticSync" in candidate) {
    if (
      candidate.automaticSync !== "off" &&
      candidate.automaticSync !== "interval" &&
      candidate.automaticSync !== "on-change"
    )
      throw new Error("Invalid automatic Sync preference")
    patch.automaticSync = candidate.automaticSync
  }
  if ("defaultSpaceLocation" in candidate) {
    if (
      candidate.defaultSpaceLocation !== null &&
      (typeof candidate.defaultSpaceLocation !== "string" ||
        !candidate.defaultSpaceLocation.trim())
    ) {
      throw new Error("Invalid default Space location")
    }
    patch.defaultSpaceLocation = candidate.defaultSpaceLocation
  }
  for (const key of ["translationSource", "translationTarget"] as const) {
    if (key in candidate) {
      const value = candidate[key]
      if (!isTranslationLanguage(value))
        throw Error("Invalid translation language")
      patch[key] = value
    }
  }
  if ("experimentalTranslation" in candidate) {
    if (typeof candidate.experimentalTranslation !== "boolean") {
      throw new Error("Invalid experimental translation preference")
    }
    patch.experimentalTranslation = candidate.experimentalTranslation
  }
  return patch
}
