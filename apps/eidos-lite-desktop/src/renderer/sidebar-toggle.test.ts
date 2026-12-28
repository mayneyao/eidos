import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { expect, it } from "vitest"

const rendererRoot = path.dirname(fileURLToPath(import.meta.url))

it("keeps document navigation inside the active draggable titlebar", async () => {
  const [appSource, styles, textFilePreviewSource] = await Promise.all([
    fs.readFile(path.join(rendererRoot, "app.tsx"), "utf8"),
    fs.readFile(path.join(rendererRoot, "styles.css"), "utf8"),
    fs.readFile(path.join(rendererRoot, "text-file-preview.tsx"), "utf8"),
  ])
  const sidebarHeader = appSource.match(
    /<header className="sidebar-header">([\s\S]*?)<\/header>/
  )?.[1]
  const fileTitlebars = Array.from(
    appSource.matchAll(
      /<header className="file-titlebar">([\s\S]*?)<\/header>/g
    ),
    (match) => match[1]
  )
  const fileTitlebar = fileTitlebars.find((header) =>
    header.includes("file-titlebar-identity")
  )

  expect(sidebarHeader).toContain("<TitlebarNavigation")
  expect(fileTitlebar).toContain("collapsedTitlebarNavigation")
  // Agent and file titles must reserve the same window and navigation inset.
  const sharedInsets = styles
    .replace(/\s+/g, " ")
    .split("}")
    .filter(
      (rule) =>
        rule.includes(".pi-main > header:has(> .titlebar-navigation)") &&
        rule.includes(".file-titlebar")
    )
  expect(
    sharedInsets.some((rule) => rule.includes("padding-left: 7rem;"))
  ).toBe(true)
  expect(
    sharedInsets.some(
      (rule) =>
        rule.includes('[data-platform="darwin"] .pi-main') &&
        rule.includes("padding-left: 11.25rem;")
    )
  ).toBe(true)
  expect(appSource.match(/<TitlebarNavigation/g)).toHaveLength(2)
  expect(appSource).toContain(
    'sidebarCollapsed && workbenchSurfaces.terminal === "side"'
  )
  expect(appSource).toContain('data-navigation-action="back"')
  expect(appSource).toContain('data-navigation-action="forward"')
  expect(styles).toMatch(
    /\.icon-button\s*\{[\s\S]*?-webkit-app-region:\s*no-drag;[\s\S]*?\}/
  )
  expect(styles).toMatch(
    /\.titlebar-navigation \.icon-button:active:not\(:disabled\)\s*\{[\s\S]*?transform:\s*none;/
  )
  expect(appSource).not.toContain("navigationOffsetForPointerButton")
  expect(appSource).not.toContain('window.addEventListener("auxclick"')
  expect(appSource).not.toContain("preventAuxiliaryNavigation")
  expect(appSource).toContain("window.history.go(offset)")
  expect(appSource).toContain("onWorkspaceShortcutCommand(")
  expect(appSource).toContain("keyboardShortcuts")
  expect(appSource).toContain('workspaceShortcut === "toggle-theme"')
  expect(appSource).toContain("toggledAppearance(theme)")
  expect(appSource).toContain('workspaceShortcut === "toggle-version"')
  expect(appSource).toContain('workspaceShortcut === "toggle-sync"')
  expect(appSource).toContain('data-sidebar-action="settings"')
  expect(appSource).not.toContain('data-titlebar-action="settings"')
  expect(appSource.match(/onToggle=\{toggleSidebar\}/g)).toHaveLength(2)
  expect(appSource).toContain('workspaceShortcut === "search-space-text"')
  expect(appSource).toContain(
    'workspaceShortcut === "toggle-terminal-position"'
  )
  expect(appSource).toContain(
    'workspaceShortcutLabel(\n    "toggle-terminal-position"'
  )
  expect(appSource).toContain('"--space-sidebar-track-width": sidebarCollapsed')
  expect(appSource).toContain('"--space-sidebar-min-width": sidebarCollapsed')
  expect(appSource).not.toContain("MAX_SIDEBAR_WIDTH")
  expect(styles).toMatch(
    /\.workbench\s*\{[\s\S]*?--sidebar-motion-enter:\s*120ms;[\s\S]*?grid-template-columns:\s*var\(--effective-space-sidebar-width\)/
  )
  expect(styles).not.toMatch(/transition:\s*grid-template-columns/)
  expect(styles).toMatch(
    /\.space-sidebar\s*\{[\s\S]*?width:\s*100%;[\s\S]*?contain:\s*paint;[\s\S]*?will-change:\s*transform, opacity;/
  )
  expect(styles).not.toMatch(
    /\.space-sidebar\s*\{[^}]*width:\s*var\(--effective-space-sidebar-width\);/u
  )
  expect(styles).toMatch(
    /\.workbench\[data-sidebar-collapsed="true"\]\s+\.space-sidebar\s*\{[\s\S]*?transform:\s*translate3d\(-0\.35rem, 0, 0\);[\s\S]*?visibility 0s linear var\(--sidebar-motion-exit\)/
  )
  expect(styles).not.toContain("sidebar-toggle-navigation-enter")
  expect(styles).toMatch(
    /\.resizing-space-sidebar \.workbench,[\s\S]*?\.resizing-space-sidebar \.sidebar-resizer\s*\{\s*transition:\s*none;/
  )
  expect(styles).toMatch(
    /\.sidebar-resizer\s*\{[\s\S]*?z-index:\s*50;[\s\S]*?left:\s*calc\(\s*var\(--effective-space-sidebar-width\) - var\(--space-sidebar-resize-hit-width\)\s*\);[\s\S]*?width:\s*var\(--space-sidebar-resize-hit-width\);/
  )
  expect(styles).toContain("--space-sidebar-resize-hit-width: 12px;")
  expect(styles).toMatch(
    /\.explorer\s*\{[^}]*margin-inline-end:\s*var\(--space-sidebar-resize-hit-width\)/
  )
  expect(styles).toMatch(
    /\.plugin-explorer-pane > \.plugin-editor\s*\{[^}]*margin-inline-end:\s*var\(--space-sidebar-resize-hit-width\)/
  )
  expect(styles).toMatch(
    /\.sidebar-resizer::after\s*\{[\s\S]*?right:\s*0;[\s\S]*?width:\s*1px;/
  )
  expect(appSource).toContain("resizer.setPointerCapture(pointerId)")
  expect(appSource).toContain("resizer.releasePointerCapture(pointerId)")
  const resize = appSource.slice(
    appSource.indexOf("const startSidebarResize ="),
    appSource.indexOf('resizer.addEventListener("lostpointercapture", cleanup)')
  )
  const cleanup = resize.indexOf("const cleanup =")
  expect(resize.slice(0, cleanup)).toContain("--space-sidebar-track-width")
  expect(resize.slice(0, cleanup)).not.toContain("setSidebarWidth(")
  expect(resize.slice(cleanup)).toContain("setSidebarWidth(dragWidth)")
  expect(appSource).toContain(
    'resizer.addEventListener("lostpointercapture", cleanup)'
  )
  expect(appSource).not.toContain("nativePreviewSuppressed")
  expect(textFilePreviewSource).not.toContain("layoutHtmlPreview")
  expect(styles).toMatch(
    /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?transition-delay:\s*0s !important;[\s\S]*?transition-duration:\s*0\.01ms !important;/
  )
  expect(appSource).not.toContain('keyboardShortcuts["navigate-back"]')
  expect(appSource).not.toContain('keyboardShortcuts["navigate-forward"]')
})
