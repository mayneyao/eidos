import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"
import { SETTINGS_SECTIONS } from "./settings-catalog"

const styles = readFileSync(new URL("./styles.css", import.meta.url), "utf8")
const settings = readFileSync(
  new URL("./settings-page.tsx", import.meta.url),
  "utf8"
)

function rule(selector: string): string {
  const start = styles.indexOf(`${selector} {`)
  expect(start).toBeGreaterThan(-1)
  return styles.slice(start, styles.indexOf("}", start) + 1)
}

describe("Settings responsive layout", () => {
  it("keeps sidebar navigation at desktop and compact widths", () => {
    const responsiveStart = styles.indexOf("@media (max-width: 56rem)")
    const responsiveEnd = styles.indexOf(
      "@media (prefers-reduced-motion: reduce)",
      responsiveStart
    )
    const responsiveStyles = styles.slice(responsiveStart, responsiveEnd)

    expect(responsiveStart).toBeGreaterThan(-1)
    expect(responsiveEnd).toBeGreaterThan(responsiveStart)
    expect(styles).toMatch(
      /\.settings-layout\s*\{[^}]*grid-template-columns:\s*var\(--settings-sidebar-width\) minmax\(0, 1fr\)/
    )
    expect(responsiveStyles).not.toMatch(
      /\.settings-layout\s*\{[^}]*grid-template-columns:/
    )
    expect(styles).toMatch(
      /\.settings-sidebar nav button > span\s*\{[^}]*white-space:\s*nowrap/
    )
    expect(styles).toMatch(
      /\.settings-shortcut-row\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(10rem, 1fr\) auto/
    )
    expect(responsiveStyles).not.toMatch(
      /\.settings-shortcut-row\s*\{[^}]*flex-direction/
    )
    expect(settings).toContain('className="settings-sidebar"')
    expect(SETTINGS_SECTIONS.map((page) => page.id)).toEqual([
      "preferences",
      "files",
      "shortcuts",
      "models",
      "account-sync",
      "devices",
      "experimental",
      "about",
    ])
    expect(settings).toContain('id="settings-experimental"')
    expect(settings).toContain("SETTINGS.experimentalTranslation.id")
    expect(settings).toContain("experimentalTranslation:")
    expect(settings).not.toContain("runtimeBackend")
    expect(settings).not.toContain('value="js"')
    expect(settings).toContain('t("General")')
    expect(settings).not.toContain('id: "spaces"')
    expect(settings).not.toContain("Automatic versions")
    expect(settings).not.toContain("automaticCheckpoints")
    expect(settings).not.toContain('id: "plugins"')
    expect(settings).not.toContain('label: "Plugins"')
    expect(settings).not.toContain('id="settings-plugins"')
    expect(settings).not.toContain("PluginManager")
    expect(SETTINGS_SECTIONS).toContainEqual({
      id: "account-sync",
      label: "Account",
    })
    expect(settings).toContain('t("Account")')
    expect(settings).toContain('t("Eidos account")')
    expect(settings).toContain("Sign in to use Eidos Sync and Publish.")
    expect(settings).toContain("data-settings-sync")
    expect(settings).toContain('t("Manage Sync")')
    expect(settings).toContain("UsageMeter")
    expect(settings).toContain('t("Storage")')
    expect(settings).toContain("settings-row-publish-plan")
    expect(styles).toMatch(
      /\.settings-row-publish-plan\s*\{[^}]*flex-wrap:\s*wrap/
    )
    expect(styles).toMatch(/\.usage-meter-bar\s*\{[^}]*display:\s*flex/)
    expect(styles).toMatch(/\.usage-meter-legend\s*\{[^}]*list-style:\s*none/)
    expect(settings).toContain("usePublishAccount")
    expect(settings).toContain("data-settings-publish")
    expect(settings).toContain('t("Publish Free")')
    expect(settings).toContain('t("Manage Publish")')
    expect(settings).toContain('t("View paid plans")')
    expect(settings).not.toContain('"Account & Sync"')
    expect(settings).toContain("<KeyboardShortcutSettings")
    expect(settings).toContain("builtInPlugins={preferences.builtInPlugins}")
    expect(settings).not.toContain("data-terminal-layout")
    expect(settings).not.toContain(".listTerminalShells()")
    expect(settings).toContain("<TimeZonePicker")
    expect(settings).toContain("timeZone })")
    expect(settings).toContain(
      "weekStartsOnMonday: !preferences.weekStartsOnMonday"
    )
    expect(settings).toContain("data-settings-page={activePage}")
    expect(styles).toMatch(
      /\.settings-segmented-control\[data-segment-count="2"\]\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(3\.2rem, 1fr\)\)/
    )
  })

  it("keeps a draggable Settings sidebar titlebar and comfortable search padding on Windows", () => {
    const sidebar = rule(".settings-sidebar")
    const sidebarTitlebar = rule(".settings-sidebar-titlebar")
    const winSidebarStart = styles.indexOf(
      '.settings-shell:is(\n    [data-platform="win32"],\n    [data-platform="linux"],\n    [data-platform="other"]\n  )\n  .settings-sidebar {'
    )
    const winTitlebarStart = styles.indexOf(
      '.settings-shell:is(\n    [data-platform="win32"],\n    [data-platform="linux"],\n    [data-platform="other"]\n  )\n  .settings-sidebar-titlebar {'
    )
    expect(winSidebarStart).toBeGreaterThan(-1)
    expect(winTitlebarStart).toBeGreaterThan(-1)
    const winSidebar = styles.slice(
      winSidebarStart,
      styles.indexOf("}", winSidebarStart) + 1
    )
    const winSidebarTitlebar = styles.slice(
      winTitlebarStart,
      styles.indexOf("}", winTitlebarStart) + 1
    )

    expect(rule(".settings-titlebar")).toContain("-webkit-app-region: drag")
    expect(sidebar).toContain(
      "padding: calc(var(--window-titlebar-height) + 1rem)"
    )
    expect(sidebarTitlebar).toContain("-webkit-app-region: drag")
    expect(winSidebar).toContain(
      "padding-top: calc(var(--window-titlebar-height) + 0.75rem)"
    )
    expect(winSidebarTitlebar).toContain("display: flex")
    expect(winSidebarTitlebar).toContain(
      "border-bottom: 1px solid var(--hairline)"
    )
    expect(styles).not.toContain(
      '.settings-shell[data-platform="win32"] .settings-search-field'
    )
    expect(settings).toContain("settings-sidebar-titlebar-label")
    expect(rule(".settings-search")).toContain("-webkit-app-region: no-drag")
  })
})
