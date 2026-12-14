import fs from "node:fs/promises"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { app, clipboard, nativeImage, type BrowserWindow } from "electron"
import { decodeEidosFileValues } from "@eidos.space/eidos-file"
import { createEidosFile } from "@eidos.space/eidos-file/node-sqlite"

import { EIDOS_LITE_PERFORMANCE_BUDGET_MS } from "../shared/performance-contract"
import {
  observePackagedSmokeWindow,
  shouldEnforcePackagedPerformance,
  type PackagedSmokeStartup,
  type PackagedStartupTimings,
} from "./packaged-startup-smoke"
import type { WindowController } from "./window-controller"
import { RuntimePool } from "./runtime/runtime-pool"
import { verifyPackagedProperties } from "./packaged-properties-smoke"
import { verifyPackagedReleaseNotes } from "./packaged-release-notes-smoke"
import {
  ensurePackagedSmokeForeground,
  type PackagedSmokeDocumentState,
  type PackagedSmokeForegroundDiagnostics,
} from "./packaged-smoke-foreground"

const EMPTY_MARKDOWN_SMOKE_CONTENT = "# Empty Markdown is editable"
const RENDERER_SMOKE_TARGET_TIMEOUT_MS = 120_000
const EMPTY_MARKDOWN_FOCUS_TIMEOUT_MS = 15_000

type SmokeEnvironmentName = "staging" | "production"

const smokeEnvironmentName = (() => {
  const value = process.env.EIDOS_LITE_SMOKE_EXPECTED_ENVIRONMENT ?? "staging"
  if (value !== "staging" && value !== "production") {
    throw new Error(`Invalid packaged smoke environment: ${value}`)
  }
  return value satisfies SmokeEnvironmentName
})()

const expectedSmokeServices =
  smokeEnvironmentName === "production"
    ? {
        name: "production",
        accountOrigin: "https://eidos.space",
        billingOrigin: "https://eidos.space",
        syncRemoteOrigin: "https://sync.eidos.space",
      }
    : {
        name: "staging",
        accountOrigin: "https://staging.eidos.space",
        billingOrigin: "https://staging.eidos.space",
        syncRemoteOrigin: "https://sync-staging.eidos.space",
      }

const enforcePackagedPerformance = shouldEnforcePackagedPerformance()

// Keep process metrics separate: summing working sets counts shared pages
// multiple times. Only Windows exposes the per-process private byte count.
function processMemorySample() {
  return app.getAppMetrics().map(({ pid, type, memory }) => ({
    pid,
    type,
    workingSetKiB: memory.workingSetSize,
    peakWorkingSetKiB: memory.peakWorkingSetSize,
    privateKiB: memory.privateBytes,
  }))
}

interface RendererSmokeResult {
  fileMetadataTable?: boolean
  releaseNotes?: boolean
  startupWindowClosed?: boolean
  fileProperties?: Awaited<ReturnType<typeof verifyPackagedProperties>>
  performance: {
    coldStartMs: number
    budgets: {
      coldStartMs: number
      utilityOpenP95Ms: number
      denseGridFirstFrameMs: number
    }
    startup: PackagedStartupTimings
    covers?: {
      count: number
      decodedBytes: number
      elapsedMs: number
      before: ReturnType<typeof processMemorySample>
      loaded: ReturnType<typeof processMemorySample>
      released: ReturnType<typeof processMemorySample>
    }
    memory?: {
      welcome: ReturnType<typeof processMemorySample>
      workspace: ReturnType<typeof processMemorySample>
    }
    utilityOpenMs: number[]
    utilityOpenP95Ms: number
    foreground?: PackagedSmokeForegroundDiagnostics
    utilityOpenStages: {
      relativePath: string
      openStages?: Record<string, number>
      clickDispatchMs: number
      cachedFileWaitMs: number
      activeEditorWaitMs: number
      editorShellWaitMs: number
      canvasWaitMs: number | null
      animationFrameGapsMs: number[]
      documentBefore: PackagedSmokeDocumentState
      documentAfter: PackagedSmokeDocumentState
    }[]
    denseGrid: {
      rows: number
      preparationMs: number
      renderedFirstFrameMs: number
      canvasWidth: number
      canvasHeight: number
      devicePixelRatio: number
    }
  }
  launchRouting: {
    reusedSpaceWindow: boolean
    selectedFile: boolean
    singleEditor: boolean
  }
  diagnostics: {
    workbenchActionAbsent: boolean
    copyApi: boolean
    schemaVersion: number
    environment: string
    openSpace: boolean
    safe: boolean
  }
  onboarding: {
    emptyState: boolean
    createAction: boolean
    dialog: boolean
    extensionNormalized: boolean
    fileCreated: boolean
    editorOpened: boolean
  }
  environment: {
    name: string
    accountOrigin: string
    billingOrigin: string
    syncRemoteOrigin: string
    stagingBadge: boolean
  }
  space: {
    name: string
    eidosFileCount: number
  }
  graft: {
    available: boolean
    backend: "sdk"
    version?: string
  }
  cachedFiles: string[]
  runtimeCache: {
    residentPaths: string[]
    trackedPaths: string[]
  }
  fileLifecycle: {
    created: boolean
    renamed: boolean
    moved: boolean
    copied: boolean
    trashed: boolean
  }
  textEditor: {
    surface: boolean
    pierreRendered: boolean
    emptyFileKeyboardEditable: boolean
    createApi: boolean
    saveApi: boolean
    saved: boolean
    conflictProtected: boolean
  }
  lifecycleRecovery: {
    recentRecorded: boolean
    externalRenameInvalidated: boolean
    externalRenameIssue: boolean
    externalRetryOpened: boolean
    runtimeWorkerReopened: boolean
    graftWorkerReopened: boolean
  }
  canonicalEditor: {
    shell: boolean
    viewTabs: boolean
    queryToolbar: boolean
    fields: boolean
    sheetTabs: boolean
  }
  csvWorkflow: {
    importAction: boolean
    exportAction: boolean
    saveApi: boolean
    previewRows: number
    importedRows: number
    inferredNumber: boolean
  }
  workbenchLayout: {
    pierreTree: boolean
    activePathSelected: boolean
    sidebarResized: boolean
    sidebarCollapsed: boolean
    sidebarReopened: boolean
    sidebarWidthRestored: boolean
    singleTitleRow: boolean
    compactTitleRow: boolean
    fileTitlebarReservesWindowControls: boolean
    sideTerminalKeepsWindowControlsOnFileTitlebar: boolean
    rightSidebarReservesWindowControls: boolean
    sideTerminalHeaderDraggable: boolean
    terminalInteractionsRemainClickable: boolean
    unifiedSidebar: boolean
  }
  styleContract: {
    formControlsReset: boolean
    portalBackground: boolean
    portalBorder: boolean
    portalRadius: boolean
  }
  syncControl: {
    action: boolean
    iconAction: boolean
    panel: boolean
    environment: boolean
    signedOut: boolean
    gated: boolean
    signInAvailable: boolean
    cloneApi: boolean
    syncApi: boolean
    syncProgressApi: boolean
    syncQueueApi: boolean
    syncQueueEventsApi: boolean
    recoveryApi: boolean
  }
  syncReliability: {
    codes: string[]
    allClassified: boolean
    allLocalSafe: boolean
    allActionable: boolean
    failedTelemetry: boolean
    localRuntimeAvailable: boolean
    gateStayedReady: boolean
    ordinaryFilesUnchanged: boolean
    queueStates: string[]
    statuses: Array<number | null>
    failuresScheduledSafely: boolean
    automaticRetryAttempted: boolean
  }
  mutation: {
    beforeCount: number
    afterInsertCount: number
    afterDeleteCount: number
    checkpointCount: number
    restoredCount: number
  }
  versioning: {
    initialized: boolean
    clean: boolean
    iconAction: boolean
    changeBadge: boolean
    changePaths: number
    rowChanges: number
    historyCount: number
    restoreCreatedCheckpoint: boolean
  }
  inlineError?: string
}

type EmptySpaceOnboardingResult = RendererSmokeResult["onboarding"]
type TextHistorySmokeResult = {
  directRead: boolean
  workingDirectRead: boolean
  workingPierreRendered: boolean
  pierreRendered: boolean
  scrollable: boolean
  splitLayout: boolean
  unifiedLayout: boolean
}

type MarkdownImageSmokeResult = {
  documentUrl: string
  preloadApi: boolean
  wysiwygEditor: boolean
  imageRendered: boolean
  markdownSaved: boolean
  markdownUrl: string
}

type MarkdownImageReopenSmokeResult = {
  reopenedImageRendered: boolean
}

type WindowTransitionSmokeResult = {
  welcome: { width: number; height: number }
  space: { width: number; height: number }
  expanded: boolean
  minimumApplied: boolean
}

const emptySpaceOnboardingProbe = `
(async () => {
  const waitFor = async (read, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const value = read()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error("Timed out waiting for " + label)
  }
  if (!window.eidosLite) throw new Error("window.eidosLite preload API is missing")
  window.__eidosLiteSmokeStep = "empty Space onboarding"
  const initialSpace = await window.eidosLite.getSpace()
  if (!initialSpace || initialSpace.eidosFileCount !== 0) {
    throw new Error("Onboarding smoke requires an empty bound Space")
  }
  const emptyState = await waitFor(
    () => document.querySelector("[data-empty-space-onboarding]"),
    "empty Space onboarding"
  )
  const createAction = emptyState.querySelector("[data-create-first-eidos]")
  if (!createAction) throw new Error("Create-first-file action is missing")
  createAction.click()
  const dialog = await waitFor(
    () => document.querySelector('form[aria-label="New File"]'),
    "New File dialog"
  )
  const kinds = [...dialog.querySelectorAll('[role="radio"]')]
  const textKind = kinds.find(button => button.textContent?.trim() === "Text")
  const eidosKind = kinds.find(button => button.textContent?.trim() === "Eidos")
  if (!textKind || !eidosKind) throw new Error("New File type controls are missing")
  if (!dialog.querySelector('.path-dialog-advanced input[type="checkbox"]')) {
    throw new Error("Eidos file type is missing its Markdown content option")
  }
  textKind.click()
  await waitFor(() => textKind.getAttribute("aria-checked") === "true", "Text file type")
  if (dialog.querySelector('.path-dialog-advanced') || dialog.querySelector('input[type="checkbox"]')) {
    throw new Error("Text file type exposes Eidos-only content options")
  }
  const textBounds = dialog.getBoundingClientRect()
  if (!dialog.isConnected || textBounds.height <= 0 || textBounds.top < 0 || textBounds.bottom > window.innerHeight) {
    throw new Error("New File type switching loses the visible dialog")
  }
  if (!dialog.querySelector('input')?.value.endsWith('.md')) throw new Error("Text file type has the wrong extension")
  eidosKind.click()
  await waitFor(() => eidosKind.getAttribute("aria-checked") === "true", "Eidos file type")
  if (!dialog.querySelector('.path-dialog-advanced input[type="checkbox"]')) {
    throw new Error("Returning to Eidos file type loses its Markdown content option")
  }
  const input = dialog.querySelector("input")
  if (!input) throw new Error("New File name input is missing")
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )?.set
  if (!setValue) throw new Error("Cannot set the Eidos File name")
  setValue.call(input, "Getting Started")
  input.dispatchEvent(new Event("input", { bubbles: true }))
  dialog.requestSubmit()
  const createdPath = "Getting Started.eidos"
  await waitFor(
    () => document.querySelector(
      '[data-cached-file-path="' + CSS.escape(createdPath) + '"]'
    ),
    "created Eidos File runtime"
  )
  const editor = await waitFor(
    () => document.querySelector('[data-eidos-file-editor-shell]'),
    "created Eidos File editor"
  )
  const finalSpace = await window.eidosLite.getSpace()
  const createdEntry = finalSpace?.entries.find(
    (entry) => entry.relativePath === createdPath && entry.kind === "eidos"
  )
  return {
    emptyState: Boolean(emptyState),
    createAction: Boolean(createAction),
    dialog: Boolean(dialog),
    extensionNormalized: createdEntry?.name === createdPath,
    fileCreated: finalSpace?.eidosFileCount === 1 && Boolean(createdEntry),
    editorOpened: Boolean(editor),
  }
})()
`

const launchRouteProbe = `
(async () => {
  const relativePath = "projects/content-calendar.eidos"
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    const editor = document.querySelector(
      '.file-editor[aria-label="' + CSS.escape(relativePath) + '"] ' +
      '[data-eidos-file-editor-shell]'
    )
    const treeHost = document.querySelector("[data-space-file-tree]")
    const selected =
      treeHost?.dataset.activePath === relativePath &&
      treeHost?.dataset.activeSelected === "true"
    if (editor && selected) {
      return {
        selectedFile: true,
        singleEditor: document.querySelectorAll(".file-editor").length === 1,
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  const treeHost = document.querySelector("[data-space-file-tree]")
  throw new Error(
    "Timed out waiting for the file-association launch route: " +
    JSON.stringify({
      activePath: treeHost?.dataset.activePath ?? null,
      activeSelected: treeHost?.dataset.activeSelected ?? null,
      editors: [...document.querySelectorAll(".file-editor")].map(
        (editor) => editor.getAttribute("aria-label")
      ),
      cachedFiles: [...document.querySelectorAll("[data-cached-file-path]")].map(
        (file) => file.dataset.cachedFilePath
      ),
      inlineError: document.querySelector(".inline-error span")?.textContent ?? null,
      locationHash: window.location.hash,
    })
  )
})()
`

const textHistoryProbe = `
(async () => {
  const waitFor = async (read, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const value = read()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error("Timed out waiting for " + label)
  }
  window.__eidosLiteSmokeStep = "historical text diff UI"
  const versionAction = document.querySelector(
    'button[data-titlebar-action="version"]'
  )
  if (!versionAction) throw new Error("Version History UI action is missing")
  if (document.querySelector(".version-panel")) {
    document.querySelector('.workspace-tab [aria-label="Close History"]').click()
    await waitFor(
      () => !document.querySelector(".version-panel") && true,
      "closed Version History panel"
    )
  }
  versionAction.click()
  const changesTab = await waitFor(
    () => document.querySelector('.space-activity-menu [data-view="changes"]'),
    "Changes menu item"
  )
  changesTab.click()
  const panel = await waitFor(
    () => document.querySelector(".version-panel"),
    "reopened Version History panel"
  )
  const changeTreeShell = await waitFor(
    () => document.querySelector(".version-change-tree-shell"),
    "working change tree"
  )
  const changeTree = await waitFor(
    () => [...changeTreeShell.querySelectorAll("*")].find(
      (candidate) => candidate.shadowRoot?.querySelector('[data-type="item"]')
    ),
    "Pierre working change tree"
  )
  let workingTextFile
  try {
    workingTextFile = await waitFor(
      () => [...changeTree.shadowRoot.querySelectorAll('[data-type="item"]')]
        .find((candidate) => candidate.dataset.itemPath?.endsWith("/README.md")),
      "README working change"
    )
  } catch (error) {
    throw new Error(
      String(error) + ": " + JSON.stringify({
        summary: panel.querySelector(".version-summary")?.textContent?.trim() ?? null,
        error: panel.querySelector(".version-error")?.textContent?.trim() ?? null,
        items: [...changeTree.shadowRoot.querySelectorAll('[data-type="item"]')]
          .map((candidate) => ({
            path: candidate.dataset.itemPath ?? null,
            text: candidate.textContent?.trim() ?? null,
          })),
      })
    )
  }
  workingTextFile.click()
  const workingDiff = await waitFor(
    () => document.querySelector("[data-version-text-diff]"),
    "working text diff"
  )
  const workingPierreRendered = await waitFor(() => {
    const surface = workingDiff.querySelector(".version-text-diff-virtualizer")
    if (!surface) return false
    return [...surface.querySelectorAll("*")].some(
      (candidate) => candidate.shadowRoot?.querySelector("[data-line]")
    )
  }, "Pierre working text diff lines")
  const closeInspector = document.querySelector(
    '.version-inspector-bar button[aria-label="Close change details"]'
  )
  if (!closeInspector) throw new Error("Working diff close action is missing")
  closeInspector.click()
  await waitFor(
    () => !document.querySelector(".version-inspector") && true,
    "closed working text diff"
  )
  versionAction.click()
  const historyTab = await waitFor(
    () => document.querySelector('.space-activity-menu [data-view="history"]'),
    "History menu item"
  )
  historyTab.click()
  const commitRow = await waitFor(
    () => [...document.querySelectorAll(".commit-row")].find(
      (candidate) => candidate.textContent?.includes("Packaged text checkpoint")
    ),
    "text checkpoint"
  )
  commitRow.click()
  const textFile = await waitFor(
    () => [...document.querySelectorAll(".history-change-list > li > button")]
      .find((candidate) => candidate.getAttribute("title") === "README.md"),
    "README history change"
  )
  textFile.click()
  const diff = await waitFor(
    () => document.querySelector("[data-version-text-diff]"),
    "historical text diff"
  )
  const split = diff.querySelector('button[aria-pressed="true"]')
  const unified = [...diff.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === "Unified"
  )
  if (!split || split.textContent?.trim() !== "Split" || !unified) {
    throw new Error("Text diff layout controls are incomplete")
  }
  const pierreRendered = await waitFor(() => {
    const surface = document.querySelector(".version-text-diff-virtualizer")
    if (!surface) return false
    return [...surface.querySelectorAll("*")].some(
      (candidate) => candidate.shadowRoot?.querySelector("[data-line]")
    )
  }, "Pierre text diff lines")
  const scrollable = await waitFor(() => {
    const surface = document.querySelector(".version-text-diff-virtualizer")
    if (!(surface instanceof HTMLElement)) return false
    const overflowY = getComputedStyle(surface).overflowY
    const maximum = surface.scrollHeight - surface.clientHeight
    if (!(["auto", "scroll"].includes(overflowY)) || maximum <= 0) return false
    surface.scrollTop = Math.min(maximum, 600)
    surface.dispatchEvent(new Event("scroll"))
    return surface.scrollTop > 0
  }, "scrollable Pierre text diff")
  unified.click()
  const unifiedLayout = await waitFor(
    () => unified.getAttribute("aria-pressed") === "true",
    "unified text diff layout"
  )
  return {
    workingPierreRendered: Boolean(workingPierreRendered),
    pierreRendered: Boolean(pierreRendered),
    scrollable: Boolean(scrollable),
    splitLayout: true,
    unifiedLayout: Boolean(unifiedLayout),
  }
})()
`

const markdownImageProbe = `
(async () => {
  const waitFor = async (read, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const value = await read()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error("Timed out waiting for " + label)
  }
  const treeHost = await waitFor(
    () => [...document.querySelectorAll("*")].find(
      (candidate) => candidate.shadowRoot?.querySelector('[data-type="item"]')
    ),
    "Space file tree"
  )
  const readmeItem = await waitFor(
    () => [...treeHost.shadowRoot.querySelectorAll('[data-type="item"]')]
      .find((candidate) => candidate.dataset.itemPath === "README.md"),
    "README.md in Space Explorer"
  )
  readmeItem.click()
  const editor = await waitFor(
    () => document.querySelector(
      '[data-text-file-editor="README.md"] [data-markdown-editing-mode="wysiwyg"]'
    ),
    "README WYSIWYG editor"
  )
  const editable = await waitFor(
    () => editor.querySelector('[contenteditable="true"]'),
    "README editable surface"
  )
  const pasteDiagnostics = { events: [] }
  const recordPaste = (phase, event) => {
    const items = [...(event.clipboardData?.items ?? [])]
    pasteDiagnostics.events.push({
      phase,
      target: event.target?.className ?? event.target?.nodeName ?? null,
      defaultPrevented: event.defaultPrevented,
      items: items.map((item) => ({
        kind: item.kind,
        type: item.type,
        file: (() => {
          const file = item.getAsFile()
          return file
            ? { name: file.name, type: file.type, size: file.size }
            : null
        })(),
      })),
      files: [...(event.clipboardData?.files ?? [])].map((file) => ({
        name: file.name,
        type: file.type,
        size: file.size,
      })),
    })
  }
  document.addEventListener("paste", (event) => recordPaste("capture", event), {
    capture: true,
    once: true,
  })
  document.addEventListener("paste", (event) => recordPaste("bubble", event), {
    once: true,
  })
  editable.focus()
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(editable)
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
  window.__eidosLiteMarkdownImagePasteReady = true
  let image
  try {
    image = await waitFor(
      () => editor.querySelector('[data-efm-image-block="true"] img[alt="image.png"]'),
      "pasted Markdown image"
    )
  } catch (error) {
    throw new Error(
      (error instanceof Error ? error.message : String(error)) +
      ": " +
      JSON.stringify({
        ...pasteDiagnostics,
        activeElement: document.activeElement?.className ?? document.activeElement?.nodeName,
        editableFocused: document.activeElement === editable,
        preloadApi: typeof window.eidosLite.importMarkdownImage,
        editorConnected: editor.isConnected,
        editableConnected: editable.isConnected,
        issue: document.querySelector(".text-editor-save-issue")?.textContent ?? null,
      })
    )
  }
  editor.closest('[data-text-file-editor="README.md"]').dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: "s",
      metaKey: true,
    })
  )
  const saved = await waitFor(async () => {
    const preview = await window.eidosLite.previewTextFile("README.md")
    return preview.type === "text" && preview.content.includes("assets/")
      ? preview
      : null
  }, "saved Markdown image source")
  const match = saved.content.match(/!\\[image\\.png\\]\\(<(assets\\/[^>]+)>\\)/u)
  if (!match) throw new Error("Saved Markdown image source is malformed")
  return {
    documentUrl: window.location.href,
    preloadApi: typeof window.eidosLite.importMarkdownImage === "function",
    wysiwygEditor: editor.dataset.markdownEditingMode === "wysiwyg",
    imageRendered: image instanceof HTMLImageElement,
    markdownSaved: true,
    markdownUrl: match[1],
  }
})()
`

const markdownImageReopenProbe = `
(async () => {
  const waitFor = async (read, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const value = await read()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error("Timed out waiting for " + label)
  }
  const treeHost = await waitFor(
    () => [...document.querySelectorAll("*")].find(
      (candidate) => candidate.shadowRoot?.querySelector('[data-type="item"]')
    ),
    "Space file tree after reload"
  )
  const readmeItem = await waitFor(
    () => [...treeHost.shadowRoot.querySelectorAll('[data-type="item"]')]
      .find((candidate) => candidate.dataset.itemPath === "README.md"),
    "README.md after reload"
  )
  readmeItem.click()
  const editor = await waitFor(
    () => document.querySelector(
      '[data-text-file-editor="README.md"] [data-markdown-editing-mode="wysiwyg"]'
    ),
    "README WYSIWYG editor after reload"
  )
  const image = await waitFor(() => {
    const issue = editor.querySelector(".text-editor-save-issue")?.textContent
    if (issue) throw new Error(issue)
    const candidate = editor.querySelector(
      '[data-efm-image-block="true"] img[alt="image.png"]'
    )
    return candidate instanceof HTMLImageElement &&
      candidate.complete && candidate.naturalWidth > 0
      ? candidate
      : null
  }, "reloaded Markdown image")
  return { reopenedImageRendered: image instanceof HTMLImageElement }
})()
`

const rendererProbe = `
(async () => {
  const expectedServices = ${JSON.stringify(expectedSmokeServices)}
  const enforcePerformance = ${JSON.stringify(enforcePackagedPerformance)}
  const waitFor = async (read, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const value = await read()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error("Timed out waiting for " + label)
  }
  if (!window.eidosLite) throw new Error("window.eidosLite preload API is missing")
  window.__eidosLiteSmokeStep = "startup"
  await waitFor(() =>
    document.documentElement.dataset.startupState === "ready" &&
    !document.getElementById("lite-startup"), "usable workspace after startup shell")
  const appInfo = await window.eidosLite.getAppInfo()
  if (
    appInfo.services.name !== expectedServices.name ||
    appInfo.services.accountOrigin !== expectedServices.accountOrigin ||
    appInfo.services.billingOrigin !== expectedServices.billingOrigin ||
    appInfo.services.syncRemoteOrigin !== expectedServices.syncRemoteOrigin
  ) {
    throw new Error(
      "Packaged application is not bound to the expected service preset: " +
      JSON.stringify(appInfo.services)
    )
  }
  const space = await waitFor(async () => {
    let current = await window.eidosLite.getSpace()
    if (current?.entries.some((entry) => entry.relativePath === "projects")) {
      current = await window.eidosLite.loadSpaceDirectory("projects")
    }
    return current && current.eidosFileCount >= 4 ? current : null
  }, "bound Space with four Eidos Files")
  const eidosPaths = []
  const collect = (entries) => {
    for (const entry of entries) {
      if (entry.kind === "eidos") eidosPaths.push(entry.relativePath)
      if (entry.children) collect(entry.children)
    }
  }
  collect(space.entries)
  const treeHost = await waitFor(
    () => {
      const candidate = document.querySelector("[data-space-file-tree]")
      return candidate?.shadowRoot?.querySelector('[data-type="item"]')
        ? candidate
        : null
    },
    "Pierre Space file tree"
  )
  const treeItem = (relativePath) =>
    [...treeHost.shadowRoot.querySelectorAll('[data-type="item"]')].find(
      (candidate) => candidate.dataset.itemPath === relativePath
    )
  const treeScroll = treeHost.shadowRoot.querySelector(
    '[data-file-tree-virtualized-scroll="true"]'
  )
  if (!(treeScroll instanceof HTMLElement)) {
    throw new Error("Pierre Space file tree scroll surface is missing")
  }
  const scanTreeItem = async (relativePath) => {
    const deadline = Date.now() + 15000
    treeScroll.scrollTop = 0
    while (Date.now() < deadline) {
      const candidate = treeItem(relativePath)
      if (candidate) return candidate
      const maximum = Math.max(0, treeScroll.scrollHeight - treeScroll.clientHeight)
      const step = Math.max(28, Math.floor(treeScroll.clientHeight * 0.75))
      treeScroll.scrollTop =
        treeScroll.scrollTop >= maximum
          ? 0
          : Math.min(maximum, treeScroll.scrollTop + step)
      treeScroll.dispatchEvent(new Event("scroll"))
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const currentSpace = await window.eidosLite.getSpace()
    const parents = relativePath.split("/").slice(0, -1)
    let entries = currentSpace?.entries
    const directories = parents.map((_, index) => {
      const path = parents.slice(0, index + 1).join("/")
      const entry = entries?.find((candidate) => candidate.relativePath === path)
      entries = entry?.children
      return { path, childrenLoaded: entry?.childrenLoaded, children: entry?.children?.length }
    })
    const diagnostics = {
      hostConnected: treeHost.isConnected,
      currentHost: document.querySelector("[data-space-file-tree]") === treeHost,
      disabled: treeHost.getAttribute("aria-disabled"),
      directories,
      visibleRows: [...treeHost.shadowRoot.querySelectorAll('[data-type="item"]')]
        .slice(0, 50)
        .map((item) => ({
          path: item.dataset.itemPath,
          expanded: item.getAttribute("aria-expanded"),
          sticky: item.dataset.fileTreeStickyRow,
        })),
    }
    throw new Error("Timed out waiting for " + relativePath + " in Space Explorer: " + JSON.stringify(diagnostics))
  }
  const revealTreeItem = async (relativePath) => {
    const segments = relativePath.split("/")
    for (let index = 0; index < segments.length - 1; index += 1) {
      const parentPath = segments.slice(0, index + 1).join("/") + "/"
      const parent = await scanTreeItem(parentPath)
      if (parent.getAttribute("aria-expanded") === "false") {
        parent.click()
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
    return scanTreeItem(relativePath)
  }
  const utilityOpenMs = []
  const utilityOpenStages = []
  let denseGrid = null
  for (let index = 0; index < 4; index += 1) {
    const relativePath = eidosPaths[index]
    const button = await revealTreeItem(relativePath)
    const documentBefore = {
      visibilityState: document.visibilityState,
      hasFocus: document.hasFocus(),
    }
    const openStartedAt = performance.now()
    button.click()
    let stageStartedAt = performance.now()
    const clickDispatchMs = stageStartedAt - openStartedAt
    await waitFor(
      () => document.querySelector(
        '[data-cached-file-path="' + CSS.escape(relativePath) + '"]'
      ),
      "cached Eidos File " + (index + 1)
    )
    const cachedFileWaitMs = performance.now() - stageStartedAt
    stageStartedAt = performance.now()
    const editorContainer = await waitFor(
      () => document.querySelector(
        '.file-editor[aria-label="' + CSS.escape(relativePath) + '"]'
      ),
      "active Eidos File " + (index + 1)
    )
    const activeEditorWaitMs = performance.now() - stageStartedAt
    stageStartedAt = performance.now()
    const editorShell = await waitFor(
      () => document.querySelector(
        '.file-editor[aria-label="' + CSS.escape(relativePath) + '"] ' +
        '[data-eidos-file-editor-shell]'
      ),
      "rendered Eidos File " + (index + 1)
    )
    const editorShellWaitMs = performance.now() - stageStartedAt
    let canvasWaitMs = null
    const animationFrameGapsMs = []
    if (relativePath === "dense-100000.eidos") {
      if (editorContainer.dataset.eidosFileRowCount !== "100000") {
        throw new Error(
          "Dense Grid row count is not canonical: " +
            editorContainer.dataset.eidosFileRowCount
        )
      }
      stageStartedAt = performance.now()
      const canvas = await waitFor(
        () => [...editorShell.querySelectorAll("canvas")].find(
          (candidate) => candidate.width > 0 && candidate.height > 0
        ),
        "100,000-row Grid canvas"
      )
      canvasWaitMs = performance.now() - stageStartedAt
      let frameStartedAt = performance.now()
      await new Promise((resolve) => {
        requestAnimationFrame(() => {
          animationFrameGapsMs.push(performance.now() - frameStartedAt)
          frameStartedAt = performance.now()
          requestAnimationFrame(() => {
            animationFrameGapsMs.push(performance.now() - frameStartedAt)
            resolve()
          })
        })
      })
      denseGrid = {
        rows: 100000,
        renderedFirstFrameMs: performance.now() - openStartedAt,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        devicePixelRatio: window.devicePixelRatio,
      }
    }
    utilityOpenMs.push(performance.now() - openStartedAt)
    utilityOpenStages.push({
      relativePath,
      openStages: Object.fromEntries(
        ["eviction", "runtime", "workbench", "plugin"].map(stage => [
          stage,
          performance.getEntriesByName("lite:file-open:" + stage).at(-1)?.duration ?? 0,
        ])
      ),
      clickDispatchMs,
      cachedFileWaitMs,
      activeEditorWaitMs,
      editorShellWaitMs,
      canvasWaitMs,
      animationFrameGapsMs,
      documentBefore,
      documentAfter: {
        visibilityState: document.visibilityState,
        hasFocus: document.hasFocus(),
      },
    })
  }
  if (!denseGrid) {
    throw new Error("Packaged 100,000-row Grid did not render")
  }
  if (
    enforcePerformance &&
    denseGrid.renderedFirstFrameMs >
      ${EIDOS_LITE_PERFORMANCE_BUDGET_MS.gridFirstPageHundredThousandRows}
  ) {
    throw new Error(
      "Packaged 100,000-row Grid missed its rendered first-frame gate: " +
        JSON.stringify(denseGrid)
    )
  }
  const utilityOpenP95Ms = Math.max(...utilityOpenMs)
  if (
    enforcePerformance &&
    utilityOpenP95Ms >
    ${EIDOS_LITE_PERFORMANCE_BUDGET_MS.nativeOpenTenMiB}
  ) {
    throw new Error(
      "Packaged utility open exceeded the PRD P95 budget: " +
        JSON.stringify(utilityOpenMs)
    )
  }
  const cachedFiles = [...document.querySelectorAll("[data-cached-file-path]")]
    .map((element) => element.dataset.cachedFilePath || "")
    .filter(Boolean)
  if (
    cachedFiles.length !== 3 ||
    cachedFiles.includes(eidosPaths[0]) ||
    !cachedFiles.includes(eidosPaths[3])
  ) {
    throw new Error(
      "Single-active-file renderer LRU is not bounded: " +
      JSON.stringify(cachedFiles)
    )
  }
  const activeTreeItem = await waitFor(
    () => {
      const candidate = treeItem(eidosPaths[3])
      return candidate?.getAttribute("aria-selected") === "true"
        ? candidate
        : null
    },
    "active Pierre tree item"
  )
  const workbench = document.querySelector(".workbench")
  const sidebar = document.querySelector(".space-sidebar")
  const sidebarResizer = document.querySelector("[data-sidebar-resizer]")
  const collapseSidebar = document.querySelector('[data-sidebar-toggle="close"]')
  if (!workbench || !sidebar || !sidebarResizer || !collapseSidebar) {
    throw new Error("Resizable workbench shell is incomplete")
  }
  const syncAction = document.querySelector(
    'button[data-titlebar-action="version"]'
  )
  if (!syncAction) throw new Error("Eidos Sync action is missing")
  syncAction.click()
  const syncTab = await waitFor(
    () => document.querySelector('.space-activity-menu [data-view="sync"]'),
    "Sync settings menu item"
  )
  syncTab.click()
  const syncVersionGate = await waitFor(
    () => document.querySelector('.sync-dialog[data-sync-local-versions="required"]'),
    "local versioning prerequisite for Eidos Sync"
  )
  if (!syncVersionGate.querySelector("[data-sync-open-versions]") ||
      syncVersionGate.querySelector("[data-sync-sign-in]")) {
    throw new Error("Eidos Sync did not require local versions before sign-in")
  }
  const closeSyncVersionGate = document.querySelector('.workspace-tab [aria-label="Close Sync settings"]')
  if (!closeSyncVersionGate) throw new Error("Eidos Sync prerequisite close action is missing")
  closeSyncVersionGate.click()
  await waitFor(
    () => !document.querySelector(".sync-dialog") && true,
    "closed Eidos Sync prerequisite"
  )
  const initialSidebarWidth = sidebar.getBoundingClientRect().width
  sidebarResizer.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
  )
  const resizedSidebarWidth = await waitFor(
    () => {
      const width = sidebar.getBoundingClientRect().width
      return width > initialSidebarWidth ? width : 0
    },
    "keyboard-resized Space Explorer"
  )
  collapseSidebar.click()
  const sidebarCollapsed = await waitFor(
    () => workbench.dataset.sidebarCollapsed === "true",
    "collapsed Space Explorer"
  )
  const reopenSidebar = await waitFor(
    () => document.querySelector('[data-sidebar-toggle="open"]'),
    "Space Explorer reopen action"
  )
  reopenSidebar.click()
  const sidebarReopened = await waitFor(
    () => workbench.dataset.sidebarCollapsed === "false",
    "reopened Space Explorer"
  )
  sidebarResizer.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })
  )
  const sidebarWidthRestored = await waitFor(
    () =>
      Math.abs(sidebar.getBoundingClientRect().width - initialSidebarWidth) < 1,
    "restored Space Explorer width"
  )
  const sidebarHeader = document.querySelector(".sidebar-header")
  const spaceHeading = document.querySelector(".space-heading")
  const fileTitlebar = document.querySelector(".file-titlebar")
  if (!fileTitlebar) throw new Error("File titlebar is missing")
  const closedWorkbenchStyleFixture = document.createElement("div")
  closedWorkbenchStyleFixture.className = "workbench"
  closedWorkbenchStyleFixture.dataset.platform = "win32"
  closedWorkbenchStyleFixture.dataset.terminalOpen = "false"
  closedWorkbenchStyleFixture.dataset.terminalLayout = "side"
  closedWorkbenchStyleFixture.style.setProperty(
    "--window-controls-overlay-width",
    "160px"
  )
  closedWorkbenchStyleFixture.style.position = "fixed"
  closedWorkbenchStyleFixture.style.visibility = "hidden"
  const closedEditorRegionFixture = document.createElement("section")
  closedEditorRegionFixture.className = "editor-region"
  const closedFileTitlebarFixture = document.createElement("header")
  closedFileTitlebarFixture.className = "file-titlebar"
  closedEditorRegionFixture.append(closedFileTitlebarFixture)
  closedWorkbenchStyleFixture.append(closedEditorRegionFixture)
  const openWorkbenchStyleFixture = document.createElement("div")
  openWorkbenchStyleFixture.className = "workbench"
  openWorkbenchStyleFixture.dataset.platform = "win32"
  openWorkbenchStyleFixture.dataset.terminalOpen = "true"
  openWorkbenchStyleFixture.dataset.terminalLayout = "side"
  openWorkbenchStyleFixture.style.setProperty(
    "--window-controls-overlay-width",
    "160px"
  )
  openWorkbenchStyleFixture.style.position = "fixed"
  openWorkbenchStyleFixture.style.visibility = "hidden"
  const openEditorRegionFixture = document.createElement("section")
  openEditorRegionFixture.className = "editor-region"
  const openFileTitlebarFixture = document.createElement("header")
  openFileTitlebarFixture.className = "file-titlebar"
  openEditorRegionFixture.append(openFileTitlebarFixture)
  const terminalPanelFixture = document.createElement("section")
  terminalPanelFixture.className = "terminal-panel"
  const terminalHeaderFixture = document.createElement("header")
  terminalHeaderFixture.className = "terminal-panel-header"
  const terminalTabStripFixture = document.createElement("div")
  terminalTabStripFixture.className = "terminal-panel-tab-strip"
  const terminalTabsFixture = document.createElement("div")
  terminalTabsFixture.className = "terminal-panel-tabs"
  const terminalAddFixture = document.createElement("button")
  terminalAddFixture.className = "terminal-panel-tab-add"
  terminalTabStripFixture.append(terminalTabsFixture, terminalAddFixture)
  terminalHeaderFixture.append(terminalTabStripFixture)
  terminalPanelFixture.append(terminalHeaderFixture)
  openWorkbenchStyleFixture.append(
    terminalPanelFixture,
    openEditorRegionFixture
  )
  const rightSidebarWorkbenchStyleFixture = document.createElement("div")
  rightSidebarWorkbenchStyleFixture.className = "workbench"
  rightSidebarWorkbenchStyleFixture.dataset.platform = "win32"
  rightSidebarWorkbenchStyleFixture.dataset.rightSidebarOpen = "true"
  rightSidebarWorkbenchStyleFixture.style.setProperty(
    "--window-controls-overlay-width",
    "160px"
  )
  rightSidebarWorkbenchStyleFixture.style.position = "fixed"
  rightSidebarWorkbenchStyleFixture.style.visibility = "hidden"
  const rightSidebarEditorRegionFixture = document.createElement("section")
  rightSidebarEditorRegionFixture.className = "editor-region"
  const rightSidebarFileTitlebarFixture = document.createElement("header")
  rightSidebarFileTitlebarFixture.className = "file-titlebar"
  rightSidebarEditorRegionFixture.append(rightSidebarFileTitlebarFixture)
  const versionPanelFixture = document.createElement("section")
  versionPanelFixture.className = "version-panel"
  const versionPanelHeaderFixture = document.createElement("header")
  versionPanelFixture.append(versionPanelHeaderFixture)
  rightSidebarWorkbenchStyleFixture.append(
    rightSidebarEditorRegionFixture,
    versionPanelFixture
  )
  let closedFileTitlebarPadding = 0
  let sideTerminalFileTitlebarPadding = 0
  let rightSidebarFileTitlebarPadding = 0
  let rightSidebarHeaderPadding = 0
  let terminalHeaderRegion = ""
  let terminalTabStripRegion = ""
  let terminalTabsRegion = ""
  let terminalAddRegion = ""
  try {
    document.body.append(
      closedWorkbenchStyleFixture,
      openWorkbenchStyleFixture,
      rightSidebarWorkbenchStyleFixture
    )
    closedFileTitlebarPadding = Number.parseFloat(
      getComputedStyle(closedFileTitlebarFixture).paddingRight
    )
    sideTerminalFileTitlebarPadding = Number.parseFloat(
      getComputedStyle(openFileTitlebarFixture).paddingRight
    )
    rightSidebarFileTitlebarPadding = Number.parseFloat(
      getComputedStyle(rightSidebarFileTitlebarFixture).paddingRight
    )
    rightSidebarHeaderPadding = Number.parseFloat(
      getComputedStyle(versionPanelHeaderFixture).paddingRight
    )
    const terminalHeaderStyle = getComputedStyle(terminalHeaderFixture)
    terminalHeaderRegion = terminalHeaderStyle
      .getPropertyValue("-webkit-app-region")
      .trim()
    terminalTabStripRegion = getComputedStyle(terminalTabStripFixture)
      .getPropertyValue("-webkit-app-region")
      .trim()
    terminalTabsRegion = getComputedStyle(terminalTabsFixture)
      .getPropertyValue("-webkit-app-region")
      .trim()
    terminalAddRegion = getComputedStyle(terminalAddFixture)
      .getPropertyValue("-webkit-app-region")
      .trim()
  } finally {
    closedWorkbenchStyleFixture.remove()
    openWorkbenchStyleFixture.remove()
    rightSidebarWorkbenchStyleFixture.remove()
  }
  const workbenchTop = workbench.getBoundingClientRect().top
  const sidebarHeaderRect = sidebarHeader?.getBoundingClientRect()
  const fileTitlebarRect = fileTitlebar?.getBoundingClientRect()
  const spaceHeadingStyle = spaceHeading
    ? getComputedStyle(spaceHeading)
    : undefined
  const workbenchLayout = {
    pierreTree: treeHost.matches("[data-space-file-tree]"),
    activePathSelected: activeTreeItem.getAttribute("aria-selected") === "true",
    sidebarResized: resizedSidebarWidth > initialSidebarWidth,
    sidebarCollapsed,
    sidebarReopened,
    sidebarWidthRestored,
    singleTitleRow:
      sidebarHeaderRect !== undefined &&
      fileTitlebarRect !== undefined &&
      Math.abs(sidebarHeaderRect.top - workbenchTop) < 1 &&
      Math.abs(fileTitlebarRect.top - workbenchTop) < 1 &&
      Math.abs(sidebarHeaderRect.height - fileTitlebarRect.height) < 1,
    compactTitleRow:
      fileTitlebarRect !== undefined && fileTitlebarRect.height <= 40,
    fileTitlebarReservesWindowControls: closedFileTitlebarPadding >= 100,
    sideTerminalKeepsWindowControlsOnFileTitlebar:
      sideTerminalFileTitlebarPadding >= 100 &&
      Math.abs(closedFileTitlebarPadding - sideTerminalFileTitlebarPadding) < 1,
    rightSidebarReservesWindowControls:
      rightSidebarHeaderPadding - rightSidebarFileTitlebarPadding >= 100,
    sideTerminalHeaderDraggable:
      terminalHeaderRegion === "drag" && terminalTabStripRegion !== "no-drag",
    terminalInteractionsRemainClickable:
      terminalTabsRegion === "no-drag" && terminalAddRegion === "no-drag",
    sidebarSettingsAction: Boolean(
      document.querySelector('[data-sidebar-action="settings"]')
    ),
    unifiedSidebar:
      spaceHeadingStyle !== undefined &&
      spaceHeadingStyle.borderTopWidth === "0px" &&
      spaceHeadingStyle.borderBottomWidth === "0px" &&
      ["rgba(0, 0, 0, 0)", "transparent"].includes(
        spaceHeadingStyle.backgroundColor
      ),
  }
  if (Object.values(workbenchLayout).some((value) => !value)) {
    throw new Error(
      "Space workbench layout contract is incomplete: " +
      JSON.stringify({
        ...workbenchLayout,
        measurements: {
          closedFileTitlebarPadding,
          sideTerminalFileTitlebarPadding,
          rightSidebarFileTitlebarPadding,
          rightSidebarHeaderPadding,
          terminalHeaderRegion,
          terminalTabStripRegion,
          terminalTabsRegion,
          terminalAddRegion,
        },
      })
    )
  }
  const canonicalShell = await waitFor(
    () => document.querySelector("[data-eidos-file-editor-shell]"),
    "canonical Eidos File editor shell"
  )
  const canonicalEditor = {
    shell: Boolean(canonicalShell),
    viewTabs: Boolean(document.querySelector("[data-eidos-file-view-id]")),
    queryToolbar: Boolean(document.querySelector("[data-eidos-file-query-toolbar]")),
    fields: Boolean(document.querySelector("[data-eidos-file-view-fields-trigger]")),
    sheetTabs: Boolean(document.querySelector("[data-eidos-file-table-id]")),
  }
  if (Object.values(canonicalEditor).some((value) => !value)) {
    throw new Error("Canonical Eidos File Web controls are incomplete")
  }
  window.__eidosLiteSmokeStep = "CSV editor actions"
  const addTableAction = document.querySelector(
    '[aria-label="Add Eidos File table"]'
  )
  if (!addTableAction) throw new Error("Add Eidos File table action is missing")
  addTableAction.click()
  const csvImportAction = await waitFor(
    () =>
      document.querySelector(
        '[aria-label="Import CSV as a new Eidos File table"]'
      ),
    "canonical CSV import action"
  )
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
  )
  await waitFor(
    () => !csvImportAction.isConnected,
    "table menu to close before opening view actions"
  )
  const activeViewTab = document.querySelector('[data-eidos-file-view-id][aria-selected="true"]')
  if (!activeViewTab) throw new Error("CSV export requires an Eidos File view")
  const viewRect = activeViewTab.getBoundingClientRect()
  activeViewTab.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      button: 2,
      clientX: viewRect.left + 4,
      clientY: viewRect.top + 4,
    })
  )
  const csvExportAction = await waitFor(
    () => [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent?.trim() === "Export as CSV"
    ),
    "canonical CSV export action"
  )
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
  )
  window.__eidosLiteSmokeStep = "file lifecycle"
  const folderCreated = await window.eidosLite.createFolder(null, "Lifecycle")
  const fileCreated = await window.eidosLite.createEidosFile(
    "Lifecycle",
    "Created"
  )
  await new Promise((resolve) => setTimeout(resolve, 300))
  const renamed = await window.eidosLite.renamePath(
    fileCreated.relativePath,
    "Renamed.eidos"
  )
  const moved = await window.eidosLite.movePath(renamed.relativePath, null)
  const copied = await window.eidosLite.copyPath(
    moved.relativePath,
    "Lifecycle"
  )
  const trashed = await window.eidosLite.deletePath(copied.relativePath)
  const lifecycleEntries = []
  const collectLifecycle = (entries) => {
    for (const entry of entries) {
      lifecycleEntries.push(entry.relativePath)
      if (entry.children) collectLifecycle(entry.children)
    }
  }
  collectLifecycle(trashed.snapshot.entries)
  const fileLifecycle = {
    created: folderCreated.snapshot.entries.some(
      (entry) => entry.relativePath === "Lifecycle"
    ),
    renamed: renamed.relativePath === "Lifecycle/Renamed.eidos",
    moved: moved.relativePath === "Renamed.eidos",
    copied: copied.relativePath === "Lifecycle/Renamed.eidos",
    trashed:
      lifecycleEntries.includes("Renamed.eidos") &&
      !lifecycleEntries.includes("Lifecycle/Renamed.eidos"),
  }
  if (Object.values(fileLifecycle).some((value) => !value)) {
    throw new Error(
      "Space file lifecycle is incomplete: " + JSON.stringify(fileLifecycle)
    )
  }
  const fieldsTrigger = await waitFor(
    () => {
      const candidate = document.querySelector(
        "[data-eidos-file-view-fields-trigger]"
      )
      return candidate && !candidate.disabled ? candidate : null
    },
    "enabled Fields control after file operations"
  )
  fieldsTrigger.click()
  const fieldsPopover = await waitFor(
    () => document.querySelector(
      '[data-radix-popper-content-wrapper] > [data-state="open"]'
    ),
    "styled Fields popover"
  )
  const fieldsTriggerStyle = getComputedStyle(fieldsTrigger)
  const fieldsPopoverStyle = getComputedStyle(fieldsPopover)
  const borderTokenProbe = document.createElement("div")
  borderTokenProbe.dataset.eidosFileRoot = ""
  borderTokenProbe.dataset.theme =
    document.documentElement.dataset.theme ?? "light"
  borderTokenProbe.classList.add("eidos-file-root")
  borderTokenProbe.style.borderColor =
    "color-mix(in oklab, var(--border) 70%, transparent)"
  document.body.append(borderTokenProbe)
  const softenedBorderTokenColor =
    getComputedStyle(borderTokenProbe).borderTopColor
  borderTokenProbe.remove()
  const styleContract = {
    formControlsReset: fieldsTriggerStyle.borderTopWidth === "0px",
    portalBackground:
      fieldsPopoverStyle.backgroundColor !== "rgba(0, 0, 0, 0)" &&
      fieldsPopoverStyle.backgroundColor !== "transparent",
    portalBorder:
      fieldsPopoverStyle.borderTopWidth === "1px" &&
      fieldsPopoverStyle.borderTopStyle === "solid" &&
      fieldsPopoverStyle.borderTopColor === softenedBorderTokenColor,
    portalRadius: Number.parseFloat(fieldsPopoverStyle.borderTopLeftRadius) > 0,
  }
  if (Object.values(styleContract).some((value) => !value)) {
    throw new Error(
      "Canonical Eidos File Web style contract is incomplete: " +
      JSON.stringify(styleContract)
    )
  }
  fieldsTrigger.click()
  window.__eidosLiteSmokeStep = "open mutation target"
  const opened = await window.eidosLite.openEidosFile(eidosPaths[0])
  const table = opened.snapshot.tables[0]
  if (!table) throw new Error("Mutation smoke requires one table")
  const writableField = table.fields.find(
    (field) => field.isRecordLabel && !field.isDerived
  ) || table.fields.find(
    (field) => field.type === "text" && !field.isDerived && !field.systemRole
  )
  if (!writableField) throw new Error("Mutation smoke requires a writable text field")
  window.__eidosLiteSmokeStep = "CSV runtime workflow"
  const csvBytes = new TextEncoder().encode(
    "Name,Score,Active\\nAda,42,true\\nLin,7,false\\n"
  ).buffer
  const csvPlan = await window.eidosLite.callRuntime(
    opened.sessionId,
    "previewCsv",
    ["Packaged tasks.csv", csvBytes, {}]
  )
  const csvImported = await window.eidosLite.callRuntime(
    opened.sessionId,
    "importCsv",
    ["Packaged tasks.csv", csvBytes, {}]
  )
  const importedTable = csvImported.snapshot.tables.find(
    (candidate) => candidate.table.id === csvImported.result.table.id
  )
  const csvWorkflow = {
    importAction: Boolean(csvImportAction),
    exportAction: Boolean(csvExportAction),
    saveApi: typeof window.eidosLite.saveCsvFile === "function",
    previewRows: csvPlan.rowCount,
    importedRows: importedTable?.rowCount ?? -1,
    inferredNumber: csvPlan.columns[1]?.type === "number",
  }
  if (
    !csvWorkflow.importAction ||
    !csvWorkflow.exportAction ||
    !csvWorkflow.saveApi ||
    csvWorkflow.previewRows !== 2 ||
    csvWorkflow.importedRows !== 2 ||
    !csvWorkflow.inferredNumber
  ) {
    throw new Error(
      "Packaged CSV workflow is incomplete: " + JSON.stringify(csvWorkflow)
    )
  }
  const beforeCount = table.rowCount
  window.__eidosLiteSmokeStep = "temporary row insert"
  const inserted = await window.eidosLite.callRuntime(
    opened.sessionId,
    "insertRow",
    [table.table.id, { [writableField.id]: "Packaged mutation probe" }]
  )
  const afterInsert = await window.eidosLite.callRuntime(
    opened.sessionId,
    "getSnapshot",
    []
  )
  const afterInsertCount = afterInsert.tables.find(
    (candidate) => candidate.table.id === table.table.id
  )?.rowCount
  if (afterInsertCount !== beforeCount + 1) {
    throw new Error("Packaged mutation insert did not change the real Eidos File")
  }
  window.__eidosLiteSmokeStep = "temporary row delete"
  await window.eidosLite.callRuntime(opened.sessionId, "deleteRows", [
    table.table.id,
    [inserted.row._id],
  ])
  const afterDelete = await window.eidosLite.callRuntime(
    opened.sessionId,
    "getSnapshot",
    []
  )
  const afterDeleteCount = afterDelete.tables.find(
    (candidate) => candidate.table.id === table.table.id
  )?.rowCount
  if (afterDeleteCount !== beforeCount) {
    throw new Error("Packaged mutation delete did not restore the row count")
  }
  window.__eidosLiteSmokeStep = "enable versioning"
  const versionAction = document.querySelector(
    'button[data-titlebar-action="version"]'
  )
  if (!versionAction) throw new Error("Version action is missing")
  versionAction.click()
  const changesItem = await waitFor(
    () => document.querySelector('.space-activity-menu [data-view="changes"]'),
    "Changes menu item before setup"
  )
  changesItem.click()
  const versionSetup = await waitFor(
    () => document.querySelector('.version-panel[data-version-initialized="false"]'),
    "Version setup panel"
  )
  const enableVersioning = versionSetup.querySelector("[data-enable-versioning]")
  if (!enableVersioning) throw new Error("Enable versioning panel action is missing")
  enableVersioning.click()
  await waitFor(
    () => document.querySelector('.version-panel[data-version-initialized="true"]'),
    "initialized Version panel"
  )
  const versioned = await window.eidosLite.refreshSpace()
  if (!versioned.graft.initialized || versioned.graft.clean !== true) {
    throw new Error(
      "Enable Versioning did not create a clean local repository: " +
        JSON.stringify(versioned.graft)
    )
  }
  const closeHistory = await waitFor(
    () => document.querySelector('.workspace-tab[data-selected="true"] [aria-label="Close History"]'),
    "History opened after enabling versions"
  )
  closeHistory.click()
  const closeChanges = await waitFor(
    () => document.querySelector('.workspace-tab [aria-label="Close Changes"]'),
    "Changes tab after closing History"
  )
  closeChanges.click()
  await waitFor(
    () => !document.querySelector(".version-panel") && true,
    "closed Version panel"
  )
  window.__eidosLiteSmokeStep = "signed-out Sync after enabling versions"
  const currentSyncAction = document.querySelector(
    'button[data-titlebar-action="version"]'
  )
  if (!currentSyncAction) throw new Error("Eidos Sync action is missing after enabling versions")
  currentSyncAction.click()
  const enabledSyncTab = await waitFor(
    () => document.querySelector('.space-activity-menu [data-view="sync"]'),
    "Sync settings after enabling versions"
  )
  enabledSyncTab.click()
  const syncPanel = await waitFor(
    () => {
      const candidate = document.querySelector('.sync-dialog[data-sync-mode="enable"]')
      const candidateBadge = candidate?.querySelector(
        '.environment-badge[data-service-environment="staging"]'
      )
      const badgeMatches = expectedServices.name === "staging"
        ? Boolean(candidateBadge)
        : !candidateBadge
      return candidate?.dataset.syncAccountState === "signed-out" &&
        candidate.dataset.syncEnvironment === expectedServices.name &&
        Boolean(candidate.querySelector("[data-sync-sign-in]")) &&
        badgeMatches
        ? candidate
        : null
    },
    "signed-out Eidos Sync control plane"
  ).catch((error) => {
    const currentPanel = document.querySelector(".sync-dialog")
    throw new Error(String(error) + "; Sync panel diagnostics: " + JSON.stringify({
      buttonPressed: currentSyncAction.getAttribute("aria-pressed"),
      panelMode: currentPanel?.dataset.syncMode ?? null,
      accountState: currentPanel?.dataset.syncAccountState ?? null,
      environment: currentPanel?.dataset.syncEnvironment ?? null,
      hasSignIn: Boolean(currentPanel?.querySelector("[data-sync-sign-in]")),
    }))
  })
  const syncSignIn = syncPanel.querySelector("[data-sync-sign-in]")
  const stagingBadge = syncPanel.querySelector(
    '.environment-badge[data-service-environment="staging"]'
  )
  const syncControl = {
    action: Boolean(currentSyncAction),
    iconAction: currentSyncAction.textContent?.trim() === "",
    panel: ["dialog", "complementary"].includes(
      syncPanel.getAttribute("role") ?? ""
    ),
    environment:
      syncPanel.dataset.syncEnvironment === expectedServices.name,
    environmentBadge:
      expectedServices.name === "staging"
        ? Boolean(stagingBadge)
        : !stagingBadge,
    signedOut: syncPanel.dataset.syncAccountState === "signed-out",
    gated: syncPanel.dataset.syncCanEnable === "false",
    signInAvailable: Boolean(syncSignIn),
    cloneApi:
      typeof window.eidosLite.listSyncRepositories === "function" &&
      typeof window.eidosLite.cloneSyncRepository === "function",
    syncApi: typeof window.eidosLite.runSync === "function",
    accountStatusApi:
      typeof window.eidosLite.getAccountStatus === "function" &&
      typeof window.eidosLite.onAccountChanged === "function",
    syncProgressApi: typeof window.eidosLite.onSyncProgress === "function",
    syncQueueApi: typeof window.eidosLite.getSyncQueueStatus === "function",
    syncQueueEventsApi:
      typeof window.eidosLite.onSyncQueueChanged === "function",
    recoveryApi:
      typeof window.eidosLite.copyLocalRecoverySpace === "function" &&
      typeof window.eidosLite.cloneHostedRecoverySpace === "function",
  }
  if (Object.values(syncControl).some((value) => !value)) {
    throw new Error(
      "Eidos Sync signed-out gate is incomplete: " + JSON.stringify(syncControl)
    )
  }
  const closeSync = document.querySelector('.workspace-tab [aria-label="Close Sync settings"]')
  if (!closeSync) throw new Error("Eidos Sync close action is missing")
  closeSync.click()
  await waitFor(
    () => !document.querySelector(".sync-dialog") && true,
    "closed Eidos Sync control plane"
  )
  window.__eidosLiteSmokeStep = "checkpoint row insert"
  const versionSnapshots = []
  const stopVersionSnapshots = window.eidosLite.onSpaceChanged((snapshot) => {
    versionSnapshots.push(snapshot.graft)
    if (versionSnapshots.length > 20) versionSnapshots.shift()
  })
  await window.eidosLite.callRuntime(opened.sessionId, "insertRow", [
    table.table.id,
    { [writableField.id]: "Persisted checkpoint probe" },
  ])
  const dirty = await window.eidosLite.refreshSpace()
  if (!dirty || dirty.graft.clean !== false) {
    throw new Error("A real Eidos File mutation did not dirty the Space repository")
  }
  const changes = await window.eidosLite.getVersionChanges()
  const selectedSummary = await window.eidosLite.getVersionPathDiff(eidosPaths[0])
  const changedTable = selectedSummary.files
    .flatMap((file) => file.tables)
    .find((tableDiff) => {
      const summary = tableDiff.summary
      return summary && summary.inserts + summary.deletes + summary.updates > 0
    })
  if (!changedTable) {
    throw new Error(
      "Row-aware whole-Space Changes did not return a table summary: " +
        JSON.stringify({
          requestedPath: eidosPaths[0],
          changedPaths: changes.paths,
          selectedSummary,
        })
    )
  }
  const selectedRows = await window.eidosLite.getVersionPathDiff(
    eidosPaths[0],
    null,
    null,
    changedTable.name
  )
  const rowChanges = selectedRows.files.reduce(
    (total, file) => total + file.tables.reduce(
      (tableTotal, tableDiff) => tableTotal + tableDiff.changes.length,
      0
    ),
    0
  )
  if (!changes.paths.some((change) => change.path === eidosPaths[0]) || rowChanges < 1) {
    throw new Error("Row-aware whole-Space Changes did not describe the mutation")
  }
  const dirtyVersionButton = await waitFor(
    () => {
      const candidate = document.querySelector(
        'button[data-titlebar-action="version"][data-version-change-count]'
      )
      return Number(candidate?.dataset.versionChangeCount) >= 1
        ? candidate
        : null
    },
    "Version History change badge"
  ).catch(async (error) => {
    const button = document.querySelector('button[data-titlebar-action="version"]')
    throw new Error(String(error) + "; version diagnostics: " + JSON.stringify({
      observed: versionSnapshots,
      current: (await window.eidosLite.getSpace())?.graft,
      button: button?.outerHTML ?? null,
    }))
  }).finally(stopVersionSnapshots)
  const changeBadge = Boolean(
    dirtyVersionButton.querySelector(".version-change-badge")
  )
  window.__eidosLiteSmokeStep = "create checkpoint"
  const checkpoint = await window.eidosLite.createCheckpoint(
    "Packaged mutation checkpoint"
  )
  if (!checkpoint.graft.currentHead || checkpoint.graft.checking !== true) {
    throw new Error(
      "Whole-Space checkpoint did not publish its durable HEAD before status refresh"
    )
  }
  const settledCheckpoint = await window.eidosLite.refreshSpace()
  if (settledCheckpoint.graft.clean !== true) {
    const residualChanges = await window.eidosLite.getVersionChanges()
    const residualState = JSON.stringify({
      graft: settledCheckpoint.graft,
      paths: residualChanges.paths,
    })
    throw new Error(
      "Whole-Space checkpoint did not leave a clean repository: " +
        residualState
    )
  }
  const afterCheckpoint = await window.eidosLite.callRuntime(
    opened.sessionId,
    "getSnapshot",
    []
  )
  const checkpointCount = afterCheckpoint.tables.find(
    (candidate) => candidate.table.id === table.table.id
  )?.rowCount
  if (checkpointCount !== beforeCount + 1) {
    throw new Error("Checkpoint materialization did not reopen the edited runtime")
  }
  const history = await window.eidosLite.getVersionHistory(10)
  if (!history.currentHead || history.commits.length < 2) {
    throw new Error("Checkpoint History did not return both local commits")
  }
  const latest = history.commits[0]
  const base = history.commits[1]
  if (latest.files < 1) {
    throw new Error("Checkpoint History did not report changed file count")
  }
  const latestDiff = await window.eidosLite.getVersionDiff(
    latest.id,
    latest.parent
  )
  if (!latestDiff.paths.some((change) => change.path === eidosPaths[0])) {
    throw new Error("Checkpoint diff did not include the edited Eidos File")
  }
  window.__eidosLiteSmokeStep = "restore checkpoint"
  const restored = await window.eidosLite.restoreCheckpoint(
    base.id,
    history.currentHead
  )
  if (restored.graft.clean !== true) {
    throw new Error("Restore did not leave the Space at a clean checkpoint")
  }
  const afterRestore = await window.eidosLite.callRuntime(
    opened.sessionId,
    "getSnapshot",
    []
  )
  const restoredCount = afterRestore.tables.find(
    (candidate) => candidate.table.id === table.table.id
  )?.rowCount
  if (restoredCount !== beforeCount) {
    throw new Error("Restore did not reopen the runtime at the selected checkpoint")
  }
  const restoredHistory = await window.eidosLite.getVersionHistory(10)
  const restoreCreatedCheckpoint =
    restoredHistory.commits.length === history.commits.length + 1 &&
    restoredHistory.commits[0]?.parent === history.currentHead &&
    restoredHistory.commits[0]?.message.startsWith("Restore checkpoint")
  if (!restoreCreatedCheckpoint) {
    throw new Error("Restore rewrote history instead of creating a new checkpoint")
  }
  window.__eidosLiteSmokeStep = "Sync failure safety"
  const expectedSyncFailures = [
    { code: "offline" },
    { code: "authentication-required" },
    { code: "device-revoked" },
    { code: "entitlement-inactive" },
    { code: "remote-not-found", status: 404 },
    { code: "remote-conflict", status: 409 },
    { code: "quota-exceeded", status: 413 },
    { code: "protocol-version-mismatch", status: 426 },
    { code: "rate-limited", status: 429 },
    { code: "remote-persistence-failed", status: 500 },
    { code: "service-unavailable", status: 502 },
    { code: "service-unavailable", status: 503 },
    { code: "service-unavailable", status: 504 },
    { code: "sync-process-crashed" },
  ]
  const ordinarySignature = (snapshot) => {
    const flatten = (entries) =>
      entries.flatMap((entry) => [
        entry,
        ...(entry.children ? flatten(entry.children) : []),
      ])
    return JSON.stringify(
      flatten(snapshot.entries)
        .filter((entry) => entry.kind === "file" || entry.kind === "symlink")
        .map((entry) => [entry.relativePath, entry.size, entry.modifiedAtMs])
    )
  }
  const ordinaryFilesBeforeFailures = ordinarySignature(
    await window.eidosLite.getSpace()
  )
  const syncFailures = []
  const syncQueueStates = []
  let localRuntimeAvailable = true
  let gateStayedReady = true
  for (const expected of expectedSyncFailures) {
    const response = await window.eidosLite.runSync()
    if (response.ok) {
      throw new Error("Packaged Sync fault unexpectedly succeeded")
    }
    syncFailures.push(response)
    const queueStatus = await window.eidosLite.getSyncQueueStatus()
    syncQueueStates.push(queueStatus?.state ?? "missing")
    if (
      response.failure.code !== expected.code ||
      (expected.status !== undefined &&
        response.failure.status !== expected.status)
    ) {
      throw new Error(
        "Packaged Sync fault mismatch: expected " +
          JSON.stringify(expected) +
          ", received " +
          JSON.stringify(response.failure)
      )
    }
    gateStayedReady =
      gateStayedReady &&
      (await window.eidosLite.getSpace()).operation.phase === "ready"
    const localSnapshot = await window.eidosLite.callRuntime(
      opened.sessionId,
      "getSnapshot",
      []
    )
    localRuntimeAvailable =
      localRuntimeAvailable &&
      localSnapshot.tables.some(
        (candidate) => candidate.table.id === table.table.id
      )
  }
  const ordinaryFilesUnchanged =
    ordinarySignature(await window.eidosLite.getSpace()) ===
    ordinaryFilesBeforeFailures
  const automaticRetryDeadline = Date.now() + 5000
  let automaticRetryStatus = await window.eidosLite.getSyncQueueStatus()
  while (
    Date.now() < automaticRetryDeadline &&
    !(
      automaticRetryStatus?.state === "paused" &&
      automaticRetryStatus.lastFailure?.code === "unknown"
    )
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    automaticRetryStatus = await window.eidosLite.getSyncQueueStatus()
  }
  const syncReliability = {
    codes: syncFailures.map((response) => response.failure.code),
    allClassified: syncFailures.every(
      (response) => response.failure.code !== "unknown"
    ),
    allLocalSafe: syncFailures.every(
      (response) => response.failure.localSafe === true
    ),
    allActionable: syncFailures.every(
      (response) =>
        Boolean(response.failure.action) &&
        Boolean(response.failure.actionLabel)
    ),
    failedTelemetry: syncFailures.every(
      (response) =>
        response.telemetry.durationMs >= 0 &&
        response.telemetry.phases.length >= 1
    ),
    localRuntimeAvailable,
    gateStayedReady,
    ordinaryFilesUnchanged,
    queueStates: syncQueueStates,
    statuses: syncFailures.map((response) => response.failure.status ?? null),
    failuresScheduledSafely: syncQueueStates.every(
      (state) => state === "retry-wait" || state === "paused"
    ),
    automaticRetryAttempted:
      automaticRetryStatus?.state === "paused" &&
      automaticRetryStatus.lastFailure?.code === "unknown" &&
      automaticRetryStatus.attempt === 2,
  }
  if (
    !syncReliability.allClassified ||
    !syncReliability.allLocalSafe ||
    !syncReliability.allActionable ||
    !syncReliability.failedTelemetry ||
    !syncReliability.localRuntimeAvailable ||
    !syncReliability.gateStayedReady ||
    !syncReliability.ordinaryFilesUnchanged ||
    !syncReliability.failuresScheduledSafely ||
    !syncReliability.automaticRetryAttempted
  ) {
    throw new Error(
      "Packaged Sync failure safety is incomplete: " +
        JSON.stringify(syncReliability)
    )
  }
  window.__eidosLiteSmokeStep = "text file editor"
  // Preference IPC completion does not acknowledge a React render. Open each
  // fixture explicitly in Source mode instead of racing its default mode.
  const openSourceFile = async (relativePath) => {
    const item = await revealTreeItem(relativePath)
    const rect = item.getBoundingClientRect()
    item.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      composed: true,
      button: 2,
      clientX: rect.left + 4,
      clientY: rect.top + 4,
    }))
    const openWith = await waitFor(
      () => [...document.querySelectorAll('.space-context-menu [role="menuitem"]')]
        .find((candidate) => candidate.textContent?.trim().startsWith("Open with")),
      relativePath + " Open with menu"
    )
    openWith.click()
    const source = await waitFor(
      () => [...document.querySelectorAll('.space-context-menu-submenu [role="menuitem"]')]
        .find((candidate) => candidate.textContent?.trim() === "Source"),
      relativePath + " Source action"
    )
    source.click()
    return waitFor(
      () => [...document.querySelectorAll("[data-text-file-editor]")]
        .find((candidate) => candidate.getAttribute("data-text-file-editor") === relativePath)
        ?.querySelector('[data-markdown-editing-mode="source"]'),
      relativePath + " selected Source mode"
    )
  }
  const readmePreview = await window.eidosLite.previewTextFile("README.md")
  if (readmePreview.type !== "text" || readmePreview.truncated) {
    throw new Error("README text preview is not editable")
  }
  const textEditorSurface = await openSourceFile("README.md")
  const pierreEditor = await waitFor(() => {
    const surface = document.querySelector(
      '[data-text-file-editor="README.md"] [data-markdown-editing-mode="source"] .text-file-editor-virtualizer'
    )
    if (!surface) return false
    return [...surface.querySelectorAll("*")].some((candidate) =>
      candidate.shadowRoot?.querySelector('[contenteditable="true"]')
    )
  }, "Pierre editable text surface")
  await openSourceFile("Empty.md")
  const emptyTarget = await waitFor(() => {
    const surface = document.querySelector(
      '[data-text-file-editor="Empty.md"] [data-markdown-editing-mode="source"] .text-file-editor-virtualizer'
    )
    if (!surface) return false
    for (const candidate of surface.querySelectorAll("*")) {
      const root = candidate.shadowRoot
      const editable = root?.querySelector(
        '[contenteditable="true"]'
      )
      if (root instanceof ShadowRoot && editable instanceof HTMLElement) {
        return { surface, host: candidate, root, editable }
      }
    }
    return false
  }, "empty Markdown editable surface")
  const emptyEditable = emptyTarget.editable
  const keyboardTimeline = []
  const keyboardEvents = []
  let focusRequested = false
  const readKeyboardState = () => {
    const currentSurface = document.querySelector(
      '[data-text-file-editor="Empty.md"] [data-markdown-editing-mode="source"] .text-file-editor-virtualizer'
    )
    const sameTarget = emptyEditable.isConnected &&
      emptyTarget.host.isConnected && currentSurface === emptyTarget.surface &&
      emptyTarget.host.shadowRoot === emptyTarget.root &&
      emptyEditable.getRootNode() === emptyTarget.root &&
      emptyTarget.root.querySelector('[contenteditable="true"]') === emptyEditable
    let range = null
    let rangeApi = "unavailable"
    let rangeError = null
    try {
      if (typeof Selection.prototype.getComposedRanges === "function") {
        rangeApi = "getComposedRanges"
        const ranges = document.getSelection()?.getComposedRanges({
          shadowRoots: [emptyTarget.root],
        }) ?? []
        if (ranges.length === 1) range = ranges[0]
      } else if (typeof emptyTarget.root.getSelection === "function") {
        rangeApi = "ShadowRoot.getSelection"
        const selection = emptyTarget.root.getSelection()
        if (selection?.rangeCount === 1) range = selection.getRangeAt(0)
      }
    } catch (error) {
      rangeError = error instanceof Error ? error.name : "selection-error"
    }
    const endpoint = (node, offset) => {
      const element = node instanceof Element ? node : node?.parentElement
      const line = element?.closest('[data-line-index]')
      const inActiveLine = Boolean(node && line &&
        node.getRootNode() === emptyTarget.root && emptyEditable.contains(node) &&
        emptyEditable.contains(line) && line.hasAttribute('data-editor-active-line'))
      return {
        node: node?.nodeName ?? null,
        offset: offset ?? null,
        lineIndex: line?.getAttribute('data-line-index') ?? null,
        inActiveLine,
      }
    }
    const start = endpoint(range?.startContainer, range?.startOffset)
    const end = endpoint(range?.endContainer, range?.endOffset)
    const collapsed = Boolean(range && range.startContainer === range.endContainer &&
      range.startOffset === range.endOffset)
    const documentFocused = document.hasFocus()
    const hostFocused = document.activeElement === emptyTarget.host
    const editableFocused = emptyTarget.root.activeElement === emptyEditable
    return {
      at: Date.now(), sameTarget, documentFocused, hostFocused, editableFocused,
      documentActiveElement: document.activeElement?.tagName ?? null,
      shadowActiveElement: emptyTarget.root.activeElement?.tagName ?? null,
      caret: { rangeApi, rangeError, collapsed, start, end },
      ready: Boolean(sameTarget && documentFocused && hostFocused && editableFocused &&
        collapsed && start.inActiveLine && end.inActiveLine),
    }
  }
  const markKeyboard = (phase) => {
    if (keyboardTimeline.length < 8) keyboardTimeline.push({ phase, at: Date.now() })
  }
  const readKeyboardDiagnostics = () => ({
    timeline: keyboardTimeline,
    events: keyboardEvents,
    state: readKeyboardState(),
  })
  const requireSameKeyboardTarget = (state) => {
    if (!state.sameTarget) {
      throw new Error("Empty Markdown input target was replaced or disconnected: " +
        JSON.stringify(readKeyboardDiagnostics()))
    }
  }
  const observeKeyboardEvent = (event) => {
    if (keyboardEvents.length >= 8) return
    const entry = {
      at: Date.now(), type: event.type, inputType: event.inputType ?? null,
      isTrusted: event.isTrusted, defaultPrevented: event.defaultPrevented,
      defaultPreventedAtCapture: event.defaultPrevented,
      state: readKeyboardState(),
    }
    keyboardEvents.push(entry)
    // Observe Pierre's eventual preventDefault without changing event handling.
    queueMicrotask(() => { entry.defaultPrevented = event.defaultPrevented })
  }
  emptyEditable.addEventListener("beforeinput", observeKeyboardEvent, true)
  emptyEditable.addEventListener("input", observeKeyboardEvent, true)
  window.__eidosLiteEmptyMarkdownKeyboardProbe = {
    requestFocus: () => {
      focusRequested = true
      markKeyboard("FocusRequested")
    },
    captureBeforeInsert: () => {
      const state = readKeyboardState()
      requireSameKeyboardTarget(state)
      if (!window.__eidosLiteEmptyMarkdownInputReady || !state.ready) return false
      markKeyboard("BeforeInsertText")
      return readKeyboardDiagnostics()
    },
    readDiagnostics: readKeyboardDiagnostics,
  }
  markKeyboard("TargetReady")
  window.__eidosLiteEmptyMarkdownTargetReady = true
  const focusDeadline = performance.now() + ${EMPTY_MARKDOWN_FOCUS_TIMEOUT_MS}
  let emptyCaretReady = false
  while (performance.now() < focusDeadline) {
    const state = readKeyboardState()
    requireSameKeyboardTarget(state)
    if (focusRequested && state.ready) {
      emptyCaretReady = true
      break
    }
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
  if (!emptyCaretReady) {
    throw new Error("Empty Markdown active-line caret did not become ready: " +
      JSON.stringify(readKeyboardDiagnostics()))
  }
  const emptyContents = ${JSON.stringify(EMPTY_MARKDOWN_SMOKE_CONTENT)}
  markKeyboard("InputReady")
  window.__eidosLiteEmptyMarkdownInputReady = true
  let emptyInputObserved = false
  const emptyInputDeadline = Date.now() + 5000
  while (Date.now() < emptyInputDeadline) {
    requireSameKeyboardTarget(readKeyboardState())
    if ((emptyEditable.textContent ?? "").includes("Empty Markdown is editable")) {
      emptyInputObserved = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  if (!emptyInputObserved) {
    throw new Error(
      "Empty Markdown keyboard input did not reach the editor: " +
        JSON.stringify({
          textContent: emptyEditable.textContent,
          innerHTML: emptyEditable.innerHTML,
          documentActiveElement: document.activeElement?.tagName ?? null,
          shadowActiveElement: emptyEditable.getRootNode() instanceof ShadowRoot
            ? emptyEditable.getRootNode().activeElement?.tagName ?? null
            : null,
          keyboard: readKeyboardDiagnostics(),
        })
    )
  }
  markKeyboard("InputObserved")
  window.__eidosLiteEmptyMarkdownInputObserved = true
  emptyEditable.removeEventListener("beforeinput", observeKeyboardEvent, true)
  emptyEditable.removeEventListener("input", observeKeyboardEvent, true)
  let savedEmpty = false
  const emptySaveDeadline = Date.now() + 15000
  while (Date.now() < emptySaveDeadline) {
    const current = await window.eidosLite.previewTextFile("Empty.md")
    if (current.type === "text" && current.content === emptyContents) {
      savedEmpty = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  if (!savedEmpty) {
    throw new Error("Empty Markdown keyboard input was not saved")
  }
  const editedReadme = readmePreview.content + "Edited in packaged smoke.\\n"
  const savedReadme = await window.eidosLite.saveTextFile({
    relativePath: "README.md",
    content: editedReadme,
    expectedRevision: readmePreview.revision,
  })
  const reloadedReadme = await window.eidosLite.previewTextFile("README.md")
  const staleSave = await window.eidosLite.saveTextFile({
    relativePath: "README.md",
    content: "This stale write must not win.\\n",
    expectedRevision: readmePreview.revision,
  })
  const textEditor = {
    surface: Boolean(textEditorSurface),
    pierreRendered: Boolean(pierreEditor),
    emptyFileKeyboardEditable: Boolean(savedEmpty),
    createApi: typeof window.eidosLite.createTextFile === "function",
    saveApi: typeof window.eidosLite.saveTextFile === "function",
    saved:
      savedReadme.status === "saved" &&
      reloadedReadme.type === "text" &&
      reloadedReadme.content === editedReadme,
    conflictProtected:
      staleSave.status === "conflict" &&
      staleSave.current.type === "text" &&
      staleSave.current.content === editedReadme,
  }
  if (Object.values(textEditor).some((value) => !value)) {
    throw new Error(
      "Packaged text editor is incomplete: " + JSON.stringify(textEditor)
    )
  }
  const historyButton = document.querySelector(
    'button[data-titlebar-action="version"]'
  )
  if (!historyButton) throw new Error("Version History UI action is missing")
  historyButton.click()
  const historyItem = await waitFor(
    () => document.querySelector('.space-activity-menu [data-view="history"]'),
    "History menu item"
  )
  historyItem.click()
  await waitFor(() => document.querySelector(".version-panel"), "Version History panel")
  await new Promise((resolve) => setTimeout(resolve, 500))
  const diagnosticSummary = await window.eidosLite.getDiagnostics()
  const serializedDiagnostics = JSON.stringify(diagnosticSummary)
  return {
    performance: {
      coldStartMs: 0,
      budgets: {
        coldStartMs: ${EIDOS_LITE_PERFORMANCE_BUDGET_MS.packagedColdStart},
        utilityOpenP95Ms: ${EIDOS_LITE_PERFORMANCE_BUDGET_MS.nativeOpenTenMiB},
        denseGridFirstFrameMs: ${EIDOS_LITE_PERFORMANCE_BUDGET_MS.gridFirstPageHundredThousandRows},
      },
      startup: {
        launcherToBootstrapMs: 0,
        bootstrapToMainMs: 0,
        mainToReadyMs: 0,
        readyToIpcMs: 0,
        ipcToProbeMs: 0,
        probeToRendererMs: 0,
        rendererToUsableMs: 0,
        totalMs: 0,
      },
      utilityOpenMs,
      utilityOpenP95Ms,
      utilityOpenStages,
      denseGrid: {
        ...denseGrid,
        preparationMs: 0,
      },
    },
    diagnostics: {
      workbenchActionAbsent: !document.querySelector(
        ".file-titlebar [data-copy-diagnostics]"
      ),
      copyApi: typeof window.eidosLite.copyDiagnostics === "function",
      schemaVersion: diagnosticSummary.schemaVersion,
      environment: diagnosticSummary.environment,
      openSpace: diagnosticSummary.space.open === true,
      safe:
        !serializedDiagnostics.includes("/Users/") &&
        !serializedDiagnostics.includes("https://") &&
        !serializedDiagnostics.includes("remoteUrl") &&
        !serializedDiagnostics.includes("accessToken"),
    },
    environment: {
      ...appInfo.services,
      stagingBadge: Boolean(stagingBadge),
    },
    space: { name: space.name, eidosFileCount: space.eidosFileCount },
    graft: restored.graft,
    cachedFiles,
    runtimeCache: { residentPaths: [], trackedPaths: [] },
    fileLifecycle,
    textEditor,
    canonicalEditor,
    csvWorkflow,
    workbenchLayout,
    styleContract,
    syncControl,
    syncReliability,
    mutation: {
      beforeCount,
      afterInsertCount,
      afterDeleteCount,
      checkpointCount,
      restoredCount,
    },
    versioning: {
      initialized: restored.graft.initialized,
      clean: restored.graft.clean,
      iconAction: Boolean(historyButton.querySelector("svg")),
      changeBadge,
      changePaths: changes.paths.length,
      rowChanges,
      historyCount: restoredHistory.commits.length,
      restoreCreatedCheckpoint,
    },
    inlineError: document.querySelector(".inline-error span")?.textContent || undefined,
  }
})()
`

export async function runPackagedSmoke(
  controller: WindowController,
  spaceRoot: string,
  resultPath: string,
  startup: PackagedSmokeStartup
): Promise<void> {
  if (process.env.EIDOS_LITE_SMOKE_SCOPE === "automatic-sync-cancel") {
    const { runAutomaticSyncElectronSmoke } =
      await import("./sync/automatic-sync-electron-smoke")
    await runAutomaticSyncElectronSmoke(
      controller,
      spaceRoot,
      resultPath,
      startup
    )
    return
  }
  if (process.env.EIDOS_LITE_SMOKE_SCOPE === "markdown-image") {
    await runPackagedMarkdownImageSmoke(
      controller,
      spaceRoot,
      resultPath,
      startup
    )
    return
  }
  if (process.env.EIDOS_LITE_SMOKE_SCOPE === "text-history") {
    await runPackagedTextHistorySmoke(
      controller,
      spaceRoot,
      resultPath,
      startup
    )
    return
  }
  const { coldStartMs, failures } = startup
  const welcomeMemory = processMemorySample()
  let welcomeWindow: BrowserWindow | null = startup.welcomeWindow
  let onboardingWindow: BrowserWindow | null = null
  let window: BrowserWindow | null = null
  const observeWindow = (candidate: BrowserWindow) => {
    observePackagedSmokeWindow(candidate, failures)
  }
  try {
    const onboardingRoot = path.join(
      path.dirname(spaceRoot),
      "Empty Space Onboarding"
    )
    await fs.mkdir(onboardingRoot)
    onboardingWindow = await controller.createSpaceWindow(
      onboardingRoot,
      observeWindow
    )
    welcomeWindow.destroy()
    welcomeWindow = null
    let onboarding: EmptySpaceOnboardingResult
    try {
      onboarding = (await onboardingWindow.webContents.executeJavaScript(
        emptySpaceOnboardingProbe,
        true
      )) as EmptySpaceOnboardingResult
    } catch (error) {
      const step = await onboardingWindow.webContents.executeJavaScript(
        "window.__eidosLiteSmokeStep || 'unknown'",
        true
      )
      throw new Error(`Onboarding smoke failed at ${step}: ${String(error)}`)
    }
    if (Object.values(onboarding).some((value) => !value)) {
      throw new Error(
        `Empty Space onboarding is incomplete: ${JSON.stringify(onboarding)}`
      )
    }
    const densePreparationStartedAt = performance.now()
    const denseRuntime = createEidosFile(
      path.join(spaceRoot, "dense-100000.eidos"),
      { title: "Dense Grid" }
    )
    try {
      denseRuntime.importTable(
        {
          name: "Records",
          fields: [
            { name: "Name", type: "text", isRecordLabel: true },
            { name: "Score", type: "number" },
          ],
        },
        Array.from({ length: 100_000 }, (_, index) => ({
          Name: `Record ${String(index + 1).padStart(6, "0")}`,
          Score: index + 1,
        }))
      )
    } finally {
      denseRuntime.close()
    }
    const densePreparationMs = performance.now() - densePreparationStartedAt
    window = await controller.createSpaceWindow(spaceRoot, observeWindow)
    onboardingWindow.destroy()
    onboardingWindow = null
    // The installed performance comparison runs on macOS. Headless Linux
    // functional smoke does not require a native window-manager focus policy.
    const foreground =
      process.platform === "darwin"
        ? await ensurePackagedSmokeForeground(window, () => {
            app.focus({ steal: true })
          })
        : undefined
    if (foreground)
      console.info(
        "Packaged smoke foreground precondition:",
        JSON.stringify(foreground)
      )
    const reportPromise = window.webContents.executeJavaScript(
      rendererProbe,
      true
    ) as Promise<RendererSmokeResult>
    let rendererProbeFailure: unknown
    void reportPromise.catch((error: unknown) => {
      rendererProbeFailure = error
    })
    // The renderer completes the Space, Grid and Sync checks before it opens
    // the Markdown target. Once ready, give the native focus handshake its own
    // bounded interval, independent of the time spent in those prior checks.
    const probeWebContents = window.webContents
    const waitForEmptyKeyboardStage = async (
      expression: string,
      stage: string,
      timeoutMs: number
    ): Promise<unknown> => {
      const deadline = performance.now() + timeoutMs
      for (;;) {
        if (rendererProbeFailure !== undefined) {
          const step = await probeWebContents.executeJavaScript(
            "window.__eidosLiteSmokeStep || 'unknown'",
            true
          )
          throw new Error(
            `Renderer smoke failed before Markdown input at ${step}: ${String(rendererProbeFailure)}`
          )
        }
        const result: unknown = await probeWebContents.executeJavaScript(
          expression,
          true
        )
        if (result) return result
        if (performance.now() >= deadline) break
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      const step = await probeWebContents.executeJavaScript(
        "window.__eidosLiteSmokeStep || 'unknown'",
        true
      )
      const keyboard: unknown = await probeWebContents.executeJavaScript(
        "window.__eidosLiteEmptyMarkdownKeyboardProbe?.readDiagnostics() ?? null",
        true
      )
      throw new Error(
        `Empty Markdown ${stage} did not become ready at ${step}: ${JSON.stringify(keyboard)}`
      )
    }
    await waitForEmptyKeyboardStage(
      "window.__eidosLiteEmptyMarkdownTargetReady === true",
      "target",
      RENDERER_SMOKE_TARGET_TIMEOUT_MS
    )
    const focusModifier = process.platform === "darwin" ? "meta" : "control"
    window.webContents.focus()
    window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "1",
      modifiers: [focusModifier],
    })
    window.webContents.sendInputEvent({
      type: "keyUp",
      keyCode: "1",
      modifiers: [focusModifier],
    })
    await window.webContents.executeJavaScript(
      "window.__eidosLiteEmptyMarkdownKeyboardProbe.requestFocus()",
      true
    )
    const keyboardBefore = await waitForEmptyKeyboardStage(
      "window.__eidosLiteEmptyMarkdownKeyboardProbe.captureBeforeInsert()",
      "active-line caret",
      EMPTY_MARKDOWN_FOCUS_TIMEOUT_MS
    )
    console.info(
      "Packaged smoke empty Markdown before insert:",
      JSON.stringify({
        at: Date.now(),
        window: {
          isVisible: window.isVisible(),
          isFocused: window.isFocused(),
          isMinimized: window.isMinimized(),
        },
        webContentsFocused: window.webContents.isFocused(),
        keyboard: keyboardBefore,
      })
    )
    await window.webContents.insertText(EMPTY_MARKDOWN_SMOKE_CONTENT)
    const emptyInputObservedDeadline = Date.now() + 5_000
    let emptyInputObserved = false
    while (Date.now() < emptyInputObservedDeadline) {
      emptyInputObserved = Boolean(
        await window.webContents.executeJavaScript(
          "window.__eidosLiteEmptyMarkdownInputObserved === true",
          true
        )
      )
      if (emptyInputObserved) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (!emptyInputObserved) {
      await reportPromise
      throw new Error("Empty Markdown input was not observed by the editor")
    }
    console.info(
      "Packaged smoke empty Markdown input diagnostics:",
      JSON.stringify(
        await window.webContents.executeJavaScript(
          "window.__eidosLiteEmptyMarkdownKeyboardProbe.readDiagnostics()",
          true
        )
      )
    )
    const saveModifier = process.platform === "darwin" ? "meta" : "control"
    window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "s",
      modifiers: [saveModifier],
    })
    window.webContents.sendInputEvent({
      type: "keyUp",
      keyCode: "s",
      modifiers: [saveModifier],
    })
    let report: RendererSmokeResult
    try {
      report = await reportPromise
    } catch (error) {
      const step = await window.webContents.executeJavaScript(
        "window.__eidosLiteSmokeStep || 'unknown'",
        true
      )
      throw new Error(`Renderer smoke failed at ${step}: ${String(error)}`)
    }
    report.onboarding = onboarding
    report.performance.coldStartMs = coldStartMs
    report.performance.startup = startup.timings
    report.performance.memory = {
      welcome: welcomeMemory,
      workspace: processMemorySample(),
    }
    if (foreground) report.performance.foreground = foreground
    report.performance.denseGrid.preparationMs = densePreparationMs
    const routedWindow = await controller.openEidosFilePath(
      path.join(spaceRoot, "projects", "content-calendar.eidos")
    )
    const launchRouting = (await window.webContents.executeJavaScript(
      launchRouteProbe,
      true
    )) as Pick<
      RendererSmokeResult["launchRouting"],
      "selectedFile" | "singleEditor"
    >
    report.launchRouting = {
      reusedSpaceWindow: routedWindow === window,
      ...launchRouting,
    }
    const session = controller.requireSession(window.webContents)
    report.runtimeCache = {
      residentPaths: session.runtimePool.residentRelativePaths(),
      trackedPaths: session.runtimePool.openRelativePaths(),
    }
    if (report.runtimeCache.residentPaths.length > 3) {
      throw new Error(
        `Runtime LRU exceeded its bound: ${JSON.stringify(report.runtimeCache)}`
      )
    }
    const recents = await controller.listRecentSpaces()
    await session.createFolder(null, "VTab Smoke")
    // Optional large raster probe in the disposable smoke Space. The host
    // resolves real catalog entries and the renderer holds one screen of covers.
    const coverFixture = process.env.EIDOS_LITE_SMOKE_COVER_FIXTURE
    const coverPaths = Array.from(
      { length: 96 },
      (_, i) => `VTab Smoke/cover-${i}.png`
    )
    if (coverFixture) {
      for (const relative of coverPaths)
        await fs.copyFile(coverFixture, path.join(spaceRoot, relative))
    }
    await fs.writeFile(
      path.join(spaceRoot, "VTab Smoke/proof.txt"),
      "metadata smoke"
    )
    let metadataCreationBlocked = false
    try {
      await session.createEidosFile("VTab Smoke", "files.eidos", "files-index")
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !error.message.includes("Activate Spark")
      )
        throw error
      metadataCreationBlocked = true
    }
    if (!metadataCreationBlocked)
      throw new Error("Unlicensed Spark metadata creation was allowed")
    // Fixture setup verifies the packaged Runtime independently of the host's
    // commercial guard. Existing files must remain readable without a grant.
    await fs.mkdir(path.join(spaceRoot, ".eidos"), { recursive: true })
    // Host watchers may invalidate their own pool when this catalog appears.
    // Prepare the fixture in a separate pool so that lifecycle cannot close
    // the fixture session before its metadata is written.
    const fixturePool = new RuntimePool(await fs.realpath(spaceRoot))
    const fixture = await fixturePool.create(".eidos/files.eidos", "Files", {
      template: "files-index",
    })
    try {
      const table = fixture.snapshot.tables[0]!
      const field = table.fields.find((field) => field.name === "rating")!
      await fixturePool.call(fixture.sessionId, "updateRow", [
        table.table.id,
        "VTab Smoke/proof.txt",
        { [field.id!]: 4 },
      ])
    } finally {
      await fixturePool.closeSession(fixture.sessionId)
    }
    const metadataRuntime = await session.openFileMetadata("VTab Smoke")
    if (metadataRuntime.relativePath !== ".eidos/files.eidos")
      throw new Error(
        "Packaged file management did not reuse the Space catalog"
      )
    const metadataTable = metadataRuntime.snapshot.tables[0]!
    const rating = metadataTable.fields.find(
      (field) => field.name === "rating"
    )!
    if (metadataTable.table.settings?.tableType !== "virtual" || !rating)
      throw new Error("Packaged fs_meta table unavailable")
    let metadataMutationBlocked = false
    try {
      await session.callRuntime(metadataRuntime.sessionId, "updateRow", [
        metadataTable.table.id,
        "VTab Smoke/proof.txt",
        { [rating.id!]: 5 },
      ])
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !error.message.includes("Activate Spark")
      )
        throw error
      metadataMutationBlocked = true
    }
    if (!metadataMutationBlocked)
      throw new Error("Unlicensed Spark metadata editing was allowed")
    const metadataRow = await session.callRuntime(
      metadataRuntime.sessionId,
      "getRow",
      [metadataTable.table.id, "VTab Smoke/proof.txt"]
    )
    if (metadataRow?.[rating.id!] !== "4")
      throw new Error("Packaged fs_meta update lost metadata")
    report.fileMetadataTable = true
    if (coverFixture) {
      const field = metadataTable.fields.find((f) => f.name === "file")!
      const page = await session.callRuntime(
        metadataRuntime.sessionId,
        "getPage",
        [metadataTable.table.id, 0, 1000, {}]
      )
      const ids = coverPaths.map((relative) => {
        const row = page.rows.find((r) => r._id === relative)
        if (!row) throw new Error("Smoke cover missing from catalog")
        return decodeEidosFileValues(String(row[field.tableColumnName]))[0]!.id
      })
      const before = processMemorySample()
      const started = performance.now()
      try {
        const decodedBytes = (await window.webContents.executeJavaScript(`
          (async () => {
            const images = window.__liteSmokeCovers = [];
            const session = ${JSON.stringify(metadataRuntime.sessionId)};
            const queue = ${JSON.stringify(ids)};
            async function load() {
              while (queue.length) {
                const result = await window.eidosLite.resolveEidosFileAsset(session, queue.shift(), "thumbnail", 512);
                try {
                  const image = await createImageBitmap(new Blob([result.bytes], {type: result.bytesMediaType}));
                  images.push(image);
                  if (images.length > 24) images.shift().close();
                  if (Math.max(image.width, image.height) > 512) throw Error("Unbounded cover");
                } finally {
                  await window.eidosLite.releaseEidosFileAsset(session, result.lease.leaseId);
                }
              }
            }
            await Promise.all(Array.from({length: 4}, load));
            return images.reduce((n, image) => n + image.width * image.height * 4, 0);
          })()
        `)) as number
        report.performance.covers = {
          count: ids.length,
          decodedBytes,
          elapsedMs: performance.now() - started,
          before,
          loaded: processMemorySample(),
          released: [],
        }
      } finally {
        await window.webContents.executeJavaScript(`
          for (const image of window.__liteSmokeCovers ?? []) image.close();
          delete window.__liteSmokeCovers;
        `)
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
      report.performance.covers.released = processMemorySample()
    }
    await session.closeEidosFile(metadataRuntime.sessionId)
    report.fileProperties = await verifyPackagedProperties(
      controller,
      window,
      failures
    )
    const externalProbe = await session.createEidosFile(
      null,
      "External Rename Probe"
    )
    if (!externalProbe.relativePath) {
      throw new Error("External rename probe was not created")
    }
    const externalRuntime = await session.openEidosFile(
      externalProbe.relativePath
    )
    const externalSource = session.resolveUserPath(externalProbe.relativePath)
    const externalMoved = `${externalSource}.moved`
    if (process.platform === "win32") {
      // Windows does not allow an open SQLite file to be renamed. Close the
      // Runtime first, then exercise the same missing-file diagnosis and
      // recovery path without pretending the platform supports POSIX unlink.
      await session.closeEidosFile(externalRuntime.sessionId)
    }
    await fs.rename(externalSource, externalMoved)
    let externalRenameInvalidated = false
    let externalRenameIssue = false
    try {
      if (process.platform !== "win32") {
        await session.callRuntime(externalRuntime.sessionId, "getSnapshot", [])
      }
    } catch {
      // The active Runtime must invalidate after an external POSIX rename.
    } finally {
      try {
        externalRenameInvalidated = !session.runtimePool
          .openRelativePaths()
          .includes(externalProbe.relativePath)
        const issue = await session.inspectEidosFileIssue(
          externalProbe.relativePath
        )
        externalRenameIssue =
          issue?.reason === "missing" && issue.localSafe === true
      } finally {
        await fs.rename(externalMoved, externalSource)
      }
    }
    const externalRetry = await session.openEidosFile(
      externalProbe.relativePath
    )
    const crashTarget = await session.openEidosFile(
      "projects/content-calendar.eidos"
    )
    report.lifecycleRecovery = {
      recentRecorded: recents.some(
        (recent) => recent.id === session.canonical.id && recent.available
      ),
      externalRenameInvalidated,
      externalRenameIssue,
      externalRetryOpened:
        externalRetry.relativePath === externalProbe.relativePath,
      runtimeWorkerReopened: await session.verifyRuntimeCrashRecoveryForTesting(
        crashTarget.sessionId
      ),
      graftWorkerReopened: await session.verifyGraftCrashRecoveryForTesting(),
    }
    if (Object.values(report.lifecycleRecovery).some((value) => !value)) {
      throw new Error(
        `Space lifecycle recovery failed: ${JSON.stringify(report.lifecycleRecovery)}`
      )
    }
    // Exercise the bundled read-only document and its local language switch.
    // Keep this after runtime/performance probes so navigation cannot warm them.
    await fs.mkdir(path.dirname(resultPath), { recursive: true })
    await verifyPackagedReleaseNotes(controller, path.dirname(resultPath))
    report.releaseNotes = true
    // Restore the already-open recent Space into a startup window. The
    // controller must discard this redundant native window without accessing
    // its destroyed webContents from the startup snapshot cleanup callback.
    const redundantStartup = await controller.createStartupWindow()
    try {
      await controller.openDefaultWindow(redundantStartup)
      if (!redundantStartup.isDestroyed())
        throw new Error("Redundant startup window was not closed")
      report.startupWindowClosed = true
    } finally {
      if (!redundantStartup.isDestroyed()) redundantStartup.destroy()
    }
    if (report.inlineError) failures.push(`UI: ${report.inlineError}`)
    if (failures.length) throw new Error(failures.join("\n"))
    await fs.mkdir(path.dirname(resultPath), { recursive: true })
    await fs.writeFile(
      resultPath,
      JSON.stringify({
        ok: true,
        ...report,
        probes: report.cachedFiles.map((relativePath) => ({ relativePath })),
        consoleErrors: failures,
      })
    )
  } finally {
    if (welcomeWindow && !welcomeWindow.isDestroyed()) {
      welcomeWindow.destroy()
    }
    if (onboardingWindow && !onboardingWindow.isDestroyed()) {
      onboardingWindow.destroy()
    }
    if (window && !window.isDestroyed()) window.destroy()
    await controller.closeAll()
  }
}

async function runPackagedMarkdownImageSmoke(
  controller: WindowController,
  spaceRoot: string,
  resultPath: string,
  startup: PackagedSmokeStartup
): Promise<void> {
  const clipboardSnapshot = {
    text: clipboard.readText(),
    html: clipboard.readHTML(),
    rtf: clipboard.readRTF(),
    image: clipboard.readImage(),
  }
  let welcomeWindow: BrowserWindow | null = startup.welcomeWindow
  let window: BrowserWindow | null = null
  try {
    await controller.updatePreferences({ markdownFileEditingMode: "wysiwyg" })
    window = await controller.createSpaceWindow(spaceRoot, (candidate) => {
      observePackagedSmokeWindow(candidate, startup.failures)
    })
    welcomeWindow.destroy()
    welcomeWindow = null

    const probe = window.webContents.executeJavaScript(markdownImageProbe, true)
    void probe.catch(() => undefined)
    const readyDeadline = Date.now() + 15_000
    let ready = false
    while (Date.now() < readyDeadline) {
      ready = Boolean(
        await window.webContents.executeJavaScript(
          "window.__eidosLiteMarkdownImagePasteReady === true",
          true
        )
      )
      if (ready) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (!ready)
      throw new Error("Markdown image paste probe did not become ready")

    const smokeImage = nativeImage.createFromBitmap(
      Buffer.from([0, 0, 0, 255]),
      { width: 1, height: 1 }
    )
    if (smokeImage.isEmpty()) {
      throw new Error("Markdown image smoke fixture is not a valid image")
    }
    clipboard.clear()
    clipboard.write({ image: smokeImage })
    await new Promise((resolve) => setTimeout(resolve, 100))
    if (clipboard.readImage().isEmpty()) {
      throw new Error(
        `Markdown image smoke clipboard did not retain the image: ${JSON.stringify(clipboard.availableFormats())}`
      )
    }
    window.webContents.focus()
    window.webContents.paste()
    const renderer = (await probe) as MarkdownImageSmokeResult
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Markdown image reload timed out")),
        15_000
      )
      window?.webContents.once("did-finish-load", () => {
        clearTimeout(timeout)
        resolve()
      })
      window?.webContents.reload()
    })
    const reopened = (await window.webContents.executeJavaScript(
      markdownImageReopenProbe,
      true
    )) as MarkdownImageReopenSmokeResult
    const assetName = decodeURIComponent(
      renderer.markdownUrl.slice("assets/".length)
    )
    const assetPath = path.join(spaceRoot, "assets", assetName)
    const asset = await fs.readFile(assetPath)
    const persisted =
      renderer.markdownUrl.startsWith("assets/") &&
      asset.byteLength > 8 &&
      asset
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    if (
      Object.values(renderer).some((value) => value === false) ||
      Object.values(reopened).some((value) => value === false) ||
      !persisted ||
      startup.failures.length > 0
    ) {
      throw new Error(
        `Markdown image paste is incomplete: ${JSON.stringify({ renderer, reopened, persisted, failures: startup.failures })}`
      )
    }
    await fs.mkdir(path.dirname(resultPath), { recursive: true })
    await fs.writeFile(
      resultPath,
      JSON.stringify({
        ok: true,
        markdownImage: { ...renderer, ...reopened, persisted },
        consoleErrors: startup.failures,
      })
    )
  } finally {
    clipboard.write({
      ...(clipboardSnapshot.text ? { text: clipboardSnapshot.text } : {}),
      ...(clipboardSnapshot.html ? { html: clipboardSnapshot.html } : {}),
      ...(clipboardSnapshot.rtf ? { rtf: clipboardSnapshot.rtf } : {}),
      ...(!clipboardSnapshot.image.isEmpty()
        ? { image: clipboardSnapshot.image }
        : {}),
    })
    if (welcomeWindow && !welcomeWindow.isDestroyed()) welcomeWindow.destroy()
    if (window && !window.isDestroyed()) window.destroy()
    await controller.closeAll()
  }
}

async function runPackagedTextHistorySmoke(
  controller: WindowController,
  spaceRoot: string,
  resultPath: string,
  startup: PackagedSmokeStartup
): Promise<void> {
  const { failures } = startup
  let welcomeWindow: BrowserWindow | null = startup.welcomeWindow
  let window: BrowserWindow | null = null
  let seedWindow: BrowserWindow | null = null
  try {
    const welcomeBounds = welcomeWindow.getBounds()
    seedWindow = await controller.createSpaceWindow(spaceRoot, (candidate) => {
      observePackagedSmokeWindow(candidate, failures)
    })
    const recent = (await controller.listRecentSpaces()).at(0)
    if (!recent)
      throw new Error("Text History Space was not recorded as recent")
    const seedClosed = new Promise<void>((resolve) => {
      seedWindow?.once("closed", () => resolve())
    })
    seedWindow.destroy()
    await seedClosed
    seedWindow = null
    await new Promise((resolve) => setTimeout(resolve, 250))
    await controller.openRecentSpace(welcomeWindow.webContents, recent.id)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const spaceBounds = welcomeWindow.getBounds()
    const [minimumWidth, minimumHeight] = welcomeWindow.getMinimumSize()
    const windowTransition: WindowTransitionSmokeResult = {
      welcome: { width: welcomeBounds.width, height: welcomeBounds.height },
      space: { width: spaceBounds.width, height: spaceBounds.height },
      expanded:
        spaceBounds.width > welcomeBounds.width &&
        spaceBounds.height > welcomeBounds.height,
      minimumApplied: minimumWidth === 900 && minimumHeight === 600,
    }
    if (!windowTransition.expanded || !windowTransition.minimumApplied) {
      throw new Error(
        `Welcome-to-Space window transition is incomplete: ${JSON.stringify(windowTransition)}`
      )
    }
    window = welcomeWindow
    welcomeWindow = null
    const reloaded = new Promise<void>((resolve) => {
      window?.webContents.once("did-finish-load", () => resolve())
    })
    window.webContents.reload()
    await reloaded
    const session = controller.requireSession(window.webContents)
    await session.enableVersioning()
    const readmePath = path.join(spaceRoot, "README.md")
    const before = await fs.readFile(readmePath, "utf8")
    const after = before.split("Before line").join("After line")
    await fs.writeFile(readmePath, after)
    await session.createCheckpoint("Packaged text checkpoint")
    const history = await session.getVersionHistory(10)
    const commit = history.commits.find(
      (candidate) => candidate.message === "Packaged text checkpoint"
    )
    if (!commit) throw new Error("Text checkpoint is missing from History")
    const content = await session.getVersionTextDiff(
      commit.id,
      commit.parent,
      "README.md"
    )
    const directRead =
      content.before.state === "utf8" &&
      content.before.content === before &&
      content.after.state === "utf8" &&
      content.after.content === after
    if (!directRead) {
      throw new Error(
        `Historical README content does not match: ${JSON.stringify(content)}`
      )
    }
    const working = after.split("After line").join("Working line")
    await fs.writeFile(readmePath, working)
    const workingContent = await session.getWorkingTextDiff(
      history.currentHead,
      "README.md"
    )
    const workingDirectRead =
      workingContent.before.state === "utf8" &&
      workingContent.before.content === after &&
      workingContent.after.state === "utf8" &&
      workingContent.after.content === working
    if (!workingDirectRead) {
      throw new Error(
        `Working README content does not match: ${JSON.stringify(workingContent)}`
      )
    }
    const ui = (await window.webContents.executeJavaScript(
      textHistoryProbe,
      true
    )) as Omit<TextHistorySmokeResult, "directRead" | "workingDirectRead">
    if (failures.length) throw new Error(failures.join("\n"))
    await fs.mkdir(path.dirname(resultPath), { recursive: true })
    await fs.writeFile(
      resultPath,
      JSON.stringify({
        ok: true,
        windowTransition,
        textHistory: { directRead, workingDirectRead, ...ui },
        consoleErrors: failures,
      })
    )
  } finally {
    if (welcomeWindow && !welcomeWindow.isDestroyed()) welcomeWindow.destroy()
    if (seedWindow && !seedWindow.isDestroyed()) seedWindow.destroy()
    if (window && !window.isDestroyed()) window.destroy()
    await controller.closeAll()
  }
}
