import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

const styles = readFileSync(new URL("./styles.css", import.meta.url), "utf8")
const themeStyles = readFileSync(
  new URL(
    "../../../../packages/eidos-file-ui/src/host-styles.css",
    import.meta.url
  ),
  "utf8"
)

function rule(selector: string, source = styles): string {
  // Match the complete selector, not the suffix of a more specific rule.
  const line = source.indexOf(`\n${selector} {`)
  const start = source.startsWith(`${selector} {`)
    ? 0
    : line < 0
      ? -1
      : line + 1
  if (start < 0) return ""
  return source.slice(start, source.indexOf("}", start) + 1)
}

function ruleContaining(fragment: string, source = styles): string {
  const match = source.indexOf(fragment)
  if (match < 0) return ""
  const precedingGap = source.lastIndexOf("\n\n", match)
  const start = precedingGap < 0 ? 0 : precedingGap + 2
  return source.slice(start, source.indexOf("}", match) + 1)
}

function rulesContaining(fragment: string, source = styles): string[] {
  const matches: string[] = []
  let offset = 0
  while (offset < source.length) {
    const match = source.indexOf(fragment, offset)
    if (match < 0) break
    const precedingGap = source.lastIndexOf("\n\n", match)
    const start = precedingGap < 0 ? 0 : precedingGap + 2
    const end = source.indexOf("}", match) + 1
    matches.push(source.slice(start, end))
    offset = end
  }
  return matches
}

function ruleAfter(selector: string, after: string, source = styles): string {
  const offset = source.indexOf(after)
  if (offset < 0) return ""
  const start = source.indexOf(`${selector} {`, offset)
  if (start < 0) return ""
  return source.slice(start, source.indexOf("}", start) + 1)
}

describe("Eidos Lite surface hierarchy", () => {
  it("distinguishes navigation sidebars from their content surfaces", () => {
    expect(rule(":root", themeStyles)).toContain(
      "--canvas: var(--theme-surface)"
    )
    expect(rule(":root", themeStyles)).toContain("--surface: var(--canvas)")
    expect(rule(".space-sidebar")).toContain("var(--lite-sidebar)")
    expect(rule(".editor-region")).toContain("background: var(--canvas)")
    expect(rule(".settings-sidebar")).toContain(
      "background: color-mix(in oklab, var(--canvas) 96%, var(--ink))"
    )
  })

  it("keeps title bars on the default surface with quiet separators", () => {
    expect(rule(".file-titlebar")).toContain("background: transparent")
    expect(rule(".settings-titlebar")).toContain("background: transparent")
    expect(rule(".welcome-titlebar")).toContain("background: transparent")
    expect(rule(".document-preview-toolbar")).not.toContain("border-bottom")
    expect(rule(":root", themeStyles)).toMatch(
      /--line: light-dark\([\s\S]+\/ 52%\)/
    )
    expect(rule(":root", themeStyles)).toMatch(
      /--hairline: light-dark\([\s\S]+\/ 42%\)/
    )
  })

  it("uses the right sidebar header as a window drag surface without capturing its controls", () => {
    expect(styles).toMatch(
      /\.version-panel > header,\s*\.sync-dialog-inspector > header\s*\{[^}]*-webkit-app-region:\s*drag;[^}]*-webkit-user-select:\s*none;/u
    )
    expect(styles).toMatch(
      /\.version-panel > header button,\s*\.sync-dialog-inspector > header button\s*\{[^}]*-webkit-app-region:\s*no-drag;/u
    )
  })

  it("uses one compact height for title bars, workbars, and panel headers", () => {
    const utilityLayout = ruleContaining("--eidos-shell-workbar-height")

    expect(rule(":root", themeStyles)).toContain(
      "--chrome-header-height: 2.5rem"
    )
    expect(rule(".welcome-shell")).toContain(
      "--window-titlebar-height: var(--chrome-header-height)"
    )
    expect(rule(".welcome-shell")).toContain(
      "padding-top: var(--window-titlebar-height)"
    )
    expect(rule(".welcome-titlebar")).toContain(
      "height: var(--window-titlebar-height)"
    )
    expect(rule(".settings-titlebar")).toContain(
      "height: var(--window-titlebar-height)"
    )
    expect(rule(".workbench")).toContain(
      "--workbench-titlebar-height: var(--window-titlebar-height)"
    )
    expect(rule(".workbench")).toContain(
      "--version-header-height: var(--workbench-titlebar-height)"
    )
    expect(rule(".sync-dialog")).toContain(
      "grid-template-rows: var(--window-titlebar-height)"
    )
    expect(rule(".sync-dialog > header")).toContain(
      "height: var(--window-titlebar-height)"
    )
    expect(utilityLayout).toContain(
      "--eidos-shell-workbar-height: var(--chrome-header-height)"
    )
  })

  it("keeps Windows and Linux actions clear of overlaid system controls", () => {
    const overlayShells = ruleContaining("--window-controls-overlay-width")
    const actionRules = rulesContaining(
      "var(--window-controls-overlay-width)"
    ).filter((entry) => !entry.includes("--window-caption-width:"))

    expect(actionRules).toHaveLength(5)
    for (const overlayRule of [overlayShells, ...actionRules]) {
      expect(overlayRule).toContain('[data-platform="linux"]')
      expect(overlayRule).toContain('[data-platform="other"]')
    }
    expect(overlayShells).toContain("--window-controls-overlay-width")
    const settingsHeader = actionRules.find((entry) =>
      entry.includes(".settings-titlebar")
    )
    expect(settingsHeader).toContain('[data-platform="win32"]')
    expect(settingsHeader).not.toContain('[data-platform="darwin"]')
    expect(
      actionRules.some((actionRule) =>
        actionRule.includes(".welcome-settings-button")
      )
    ).toBe(true)
    expect(
      actionRules.some((actionRule) => actionRule.includes(".file-titlebar"))
    ).toBe(true)
    expect(
      actionRules.some(
        (actionRule) =>
          actionRule.includes('[data-right-sidebar-open="true"]') &&
          actionRule.includes("> .version-panel:not(.pi-main)") &&
          actionRule.includes(".file-sidebar") &&
          actionRule.includes(".sync-inspector-host") &&
          actionRule.includes(".sync-inspector-b")
      )
    ).toBe(true)
    expect(styles).not.toContain('[data-main-surface="terminal"]')
    const contentTitlebarWithRightSidebarRule = ruleContaining(
      "padding-right: 0.75rem"
    )
    expect(contentTitlebarWithRightSidebarRule).toContain(
      '[data-right-sidebar-open="true"]'
    )
    expect(
      actionRules.some(
        (actionRule) =>
          actionRule.includes(".sync-dialog") && actionRule.includes("> header")
      )
    ).toBe(true)
  })

  it("matches titlebar actions to the overlaid system window controls", () => {
    const shell = ruleContaining("--window-controls-overlay-width")
    expect(shell).toContain("--window-caption-height")
    expect(shell).toContain("--window-caption-width")
    expect(shell).toContain("titlebar-area-height")
    const captionButton = ruleContaining("width: var(--window-caption-width)")
    expect(captionButton).toContain(".file-titlebar-actions")
    expect(captionButton).toContain(".file-sidebar > header")
    expect(captionButton).toContain(".version-panel > header")
    expect(captionButton).toContain(".sync-dialog-inspector > header")
    expect(captionButton).toContain(".sync-inspector-b > header")
    expect(captionButton).toContain(".icon-button")
    expect(styles).not.toContain(".sync-account-meter")
    expect(captionButton).toContain(":not(:where(.titlebar-navigation *))")
    expect(captionButton).toContain("width: var(--window-caption-width)")
    expect(captionButton).toContain("height: var(--window-caption-height)")
    expect(captionButton).toContain("flex-shrink: 0")
    expect(shell).not.toContain("2.25rem")
    const captionGlyph = ruleContaining(
      "calc(var(--window-caption-height) * 0.4)"
    )
    expect(captionGlyph).toContain(".file-sidebar > header")
    expect(captionGlyph).toContain(".file-titlebar-actions")
    const nativeChrome = ruleContaining("--window-titlebar-height: env(")
    expect(nativeChrome).toContain('.workbench[data-platform="win32"]')
    const narrowInspector = ruleContaining("var(--window-caption-width) * 5")
    expect(narrowInspector).toContain("--right-sidebar-min-width: max(")
    expect(narrowInspector).toContain('[data-platform="win32"]')
  })

  it("keeps file preview actions beside the title by default for Windows/Linux", () => {
    const title = rule(".file-sidebar > header strong")
    expect(title).toContain("flex: 0 1 auto")
    expect(title).toContain("min-width: 0")
    expect(title).toContain("text-overflow: ellipsis")
    expect(rule(".file-sidebar > header")).not.toContain(
      "justify-content: space-between"
    )
  })

  it("keeps history and Sync actions beside their titles by default for Windows/Linux", () => {
    expect(rule(".version-panel > header")).toContain(
      "justify-content: flex-start"
    )
    expect(
      rulesContaining("justify-content: flex-start").some((entry) =>
        entry.includes(".sync-dialog-inspector > header")
      )
    ).toBe(true)
    expect(
      rule(".sync-dialog-inspector > header > .sync-dialog-header-side")
    ).toContain("flex: 0 1 auto")
    expect(rule(".sync-inspector-heading")).toContain("flex: 0 1 auto")
    const narrowSync = ruleContaining(
      "@container sync-panel (max-width: 24rem)"
    )
    expect(narrowSync).not.toContain("flex: none")
  })

  it("aligns macOS sidebar actions to the right without changing caption-platform defaults", () => {
    const macHeader = ruleContaining(
      "margin-right: auto;\n}",
      styles.slice(styles.indexOf("/* macOS traffic lights"))
    )
    expect(macHeader).toContain('.workbench[data-platform="darwin"]')
    for (const sidebar of [
      ".file-sidebar",
      ".version-panel",
      ".sync-dialog-inspector",
      ".sync-inspector-b",
    ]) {
      expect(macHeader).toContain(sidebar)
    }
    expect(macHeader).toContain("> :first-child")
    expect(macHeader).not.toContain('[data-platform="win32"]')
    expect(macHeader).not.toContain('[data-platform="linux"]')
    expect(
      rule('.workbench[data-platform="darwin"] .version-header-actions')
    ).toContain("flex-shrink: 0")
  })

  it("aligns Linux title rows to the system window controls overlay", () => {
    const linuxChrome = ruleContaining("--window-titlebar-height: env(")

    expect(linuxChrome).toContain('.welcome-shell[data-platform="linux"]')
    expect(linuxChrome).toContain('.settings-shell[data-platform="linux"]')
    expect(linuxChrome).toContain('.workbench[data-platform="linux"]')
    expect(linuxChrome).toContain("titlebar-area-height")
    expect(rule(".welcome-titlebar")).toContain(
      "height: var(--window-titlebar-height)"
    )
    expect(rule(".settings-titlebar")).toContain(
      "height: var(--window-titlebar-height)"
    )
    expect(rule(".workbench")).toContain(
      "--workbench-titlebar-height: var(--window-titlebar-height)"
    )
  })

  it("keeps the centered Welcome list scrollable below its three actions", () => {
    expect(rule(".welcome-shell")).toContain("flex-direction: column")
    expect(rule(".welcome-body")).toContain("width: min(100%, 38rem)")
    expect(rule(".welcome-actions")).toContain(
      "grid-template-columns: repeat(3, minmax(0, 1fr))"
    )
    expect(rule(".welcome-recents")).toContain("min-height: 9rem")
    expect(rule(".recent-spaces")).toContain("overflow-y: auto")
    expect(ruleAfter(".welcome-logo", "@media (max-height: 34rem)")).toContain(
      "height: 3.5rem"
    )
  })

  it("aligns text editor content with the file title without moving the scrollbar", () => {
    expect(rule(".text-file-editor-virtualizer")).not.toContain("padding")
    expect(rule(".text-file-editor-virtualizer-content")).toContain(
      "padding-inline-start: 0.5rem"
    )
  })

  it("keeps record Markdown preview and edit content on the same inline origin", () => {
    expect(
      rule(
        "[data-eidos-file-record-content] .text-file-editor-virtualizer-content"
      )
    ).toContain("padding-inline-start: 0")
  })

  it("lets Markdown preview text be selected and copied", () => {
    expect(rule(".markdown-document")).toContain("cursor: text")
    expect(rule(".markdown-document")).toContain("user-select: text")
    expect(rule(".markdown-document")).toContain("-webkit-user-select: text")
  })

  it("lets version diff text be selected and copied", () => {
    const diffSurface = rule(
      ".version-text-diff-surface,\n.version-text-diff-virtualizer"
    )

    expect(diffSurface).toContain("cursor: text")
    expect(diffSurface).toContain("user-select: text")
    expect(diffSurface).toContain("-webkit-user-select: text")
  })

  it("presents recent files as a compact flat list", () => {
    expect(rule(".recent-files-empty-state")).toContain("width: min(32rem")
    expect(rule(".recent-file-list")).toContain(
      "border-top: 1px solid var(--hairline)"
    )
    expect(rule(".recent-file-list button")).toContain(
      "background: transparent"
    )
  })

  it("keeps Publish footer actions on one aligned control row", () => {
    const buttons = ruleContaining(".publish-panel footer button,")
    const primary = ruleContaining(".publish-panel .primary-action,")

    expect(buttons).toContain("height: 1.9rem")
    expect(buttons).toContain("align-items: center")
    expect(buttons).toContain("justify-content: center")
    expect(buttons).toContain("margin: 0")
    expect(primary).toContain("margin: 0")
  })

  it("positions the update action without squeezing the sidebar Settings entry", () => {
    expect(rule(".sidebar-footer")).toContain("position: relative")
    expect(rule(".sidebar-footer")).not.toContain("border-top")
    expect(rule(".sidebar-settings-button")).toContain(
      "background: transparent"
    )
    expect(rule(".sidebar-settings-button")).toContain("height: 2rem")
    expect(rule(".sidebar-update-action")).toContain("position: absolute")
    // The update pill floats at the bottom, aligned with the footer actions.
    expect(rule(".sidebar-update-action")).toContain("bottom: 0.625rem")
    expect(rule(".sidebar-update-action")).toContain(
      "max-width: calc(100% - 5rem)"
    )
    expect(rule(".sidebar-update-action")).not.toContain("border-top")
    expect(rule(".sidebar-update-action")).toContain(
      "animation: sidebar-update-enter"
    )
    expect(rule(".sidebar-update-pill")).toContain(
      "background: var(--primary-action)"
    )
    expect(rule(".sidebar-update-pill")).toContain("border-radius: 0.4rem")
    expect(
      rule('.sidebar-update-action[data-sidebar-update-state="downloading"]')
    ).toContain("width: 8.5rem")
    expect(
      rule(
        '.sidebar-update-action[data-sidebar-update-state="downloading"]\n  .sidebar-update-pill'
      )
    ).toContain("font-variant-numeric: tabular-nums")
    expect(rule(".sidebar-update-percent")).toContain("flex: none")
    expect(rule(".sidebar-update-percent")).toContain("width: 5ch")
  })

  it("shares plugin installation progress colors and fill behind the update label", () => {
    const surface = ruleContaining(
      ".settings-button.plugin-install-btn.is-downloading:disabled,"
    )
    const fill = ruleContaining(
      ".settings-button.plugin-install-btn .plugin-btn-progress-fill,"
    )
    expect(surface).toContain(".sidebar-update-pill")
    expect(surface).toContain("var(--primary-action) 12%")
    expect(surface).toContain("color: var(--ink)")
    expect(fill).toContain(".sidebar-update-progress-fill")
    expect(fill).toContain("inset: 0 auto 0 0")
    expect(fill).toContain("height: 100%")
    expect(fill).toContain("var(--primary-action) 30%")
    expect(fill).toContain("pointer-events: none")
    expect(fill).toContain("z-index: 0")
    expect(rule(".sidebar-update-pill")).toContain("isolation: isolate")
    expect(rule(".sidebar-update-pill")).toContain("overflow: hidden")
    expect(rule(".sidebar-update-content")).toContain("z-index: 1")
    const reducedMotionRules = [
      ...styles.matchAll(
        /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)^\}/gm
      ),
    ]
      .map((match) => match[1])
      .join("\n")
    expect(reducedMotionRules).toMatch(
      /\.sidebar-update-pill \.sidebar-update-progress-fill\s*\{[^}]*transition:\s*none/
    )
  })

  it("aligns the sidebar Settings entry and toggle with the file tree inset", () => {
    const tree = readFileSync(
      new URL("./explorer-presentation.tsx", import.meta.url),
      "utf8"
    )
    const footer = rule(".sidebar-footer")
    const settings = rule(".sidebar-settings-button")
    const navigation = rule(".titlebar-navigation")

    // Tree item content starts at 1px container + 4px margin + 5px padding.
    expect(tree).toContain('"--trees-padding-inline-override": "5px"')
    expect(tree).toContain('"--trees-item-margin-x-override": "4px"')
    expect(tree).toContain('"--trees-item-padding-x-override": "5px"')
    // Settings icon: 4px footer padding + 6px button padding = the same 10px.
    expect(footer).toContain("padding: 0.375rem 0.25rem 0.5rem")
    expect(settings).toContain("padding: 0 0.375rem")
    expect(settings).toContain("gap: 0.3125rem")
    // Toggle: 5px plus the 7px centered-icon inset lands on the 12px heading.
    expect(navigation).toContain("left: 0.3125rem")
  })

  it("indents expanded tables to the file icon column in the flat changes list", () => {
    const tableRow = rule('.version-change-list-row[data-table="true"]')
    expect(tableRow).toContain(
      "padding-left: calc(4px + 16px + 4px + 12px + 3px + 4px)"
    )
  })

  it("aligns the changes layout toggle with the list right edge", () => {
    const summary = rule(".version-panel-changes .version-summary")
    expect(summary).toContain("padding: 0.6rem 0.25rem 0.6rem 0.65rem")
  })
})
