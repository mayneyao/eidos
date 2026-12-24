import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
  CreateEidosFileFieldInput,
  CreateEidosFileTableInput,
  CreateEidosFileViewInput,
  EidosFileFieldInfo,
  EidosFileFormulaPreviewInput,
  EidosFileRow,
  EidosFileRowQuery,
  EidosFileRowRange,
  EidosFileSnapshot,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  UpdateEidosFileViewInput,
} from "@eidos.space/eidos-file"
import {
  createEidosFilePluginRegistry,
  createEidosFileTableWithContent,
  EidosFileEditorShell,
  EidosFileCreateRecordButton,
  EidosFileEditorView,
  EidosFileFieldCreatePopover,
  type EidosFileFieldInsertAnchor,
  EidosFileFormModeToolbar,
  EidosFileFormulaEditorPopover,
  EidosFileLookupEditorPopover,
  EidosFilePluginSlot,
  EidosFileQueryToolbar,
  EidosFileRelatedRecordPanel,
  EidosFileSheetCreatePopover,
  EidosFileSheetTabStrip,
  EidosFileSheetTabs,
  EidosFileUIProvider,
  EidosFileViewFieldsPopover,
  EidosFileViewTabStrip,
  EidosFileViewTabs,
  exportEidosFileViewCsv,
  eidosFileCalendarExecution,
  eidosFileCalendarViewContext,
  eidosFileFeedCreatedField,
  eidosFilePluginContributionId,
  eidosFileViewRowQuery,
  type EidosFileFormulaEditorAnchor,
  type EidosFileFormEditorMode,
  type EidosFileMarkdownEditorRequest,
  type EidosFilePluginContext,
  type EidosFilePlugin,
  type EidosFileRelationRecordTarget,
} from "@eidos.space/eidos-file-ui"
import {
  createEidosFileCsvImportPlugin,
  type EidosFileCsvImportSource,
} from "@eidos.space/eidos-file-ui/plugins/csv-import"
import { eidosFileGalleryPlugin } from "@eidos.space/eidos-file-ui/plugins/gallery"
import { eidosFileKanbanPlugin } from "@eidos.space/eidos-file-ui/plugins/kanban"
import { eidosFileCalendarPlugin } from "@eidos.space/eidos-file-ui/plugins/calendar"
import { eidosFileFormPlugin } from "@eidos.space/eidos-file-ui/plugins/form"
import { eidosFileFeedPlugin } from "@eidos.space/eidos-file-ui/plugins/feed"
import { renderMarkdownToHtml } from "@eidos.space/markdown/static"
import { parseObsidianMarkdownLinkDestination } from "@eidos.space/markdown/source"
import type { MarkdownEditorInternalLinkRequest } from "@eidos.space/markdown"

import { eidosLiteCsvFileName } from "./csv-workflow"
import {
  DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
  type EidosLiteKeyboardShortcuts,
} from "../shared/keyboard-shortcuts"
import type { EidosLiteRecordOpenMode } from "../shared/contracts"
import {
  retainedEidosLiteAssetSession,
  eidosLiteAssetPresenter,
} from "./eidos-file-assets"
import { eidosFileKeyboardShortcuts } from "./eidos-file-keyboard-shortcuts"
import { shouldFocusEidosFileSearch } from "./eidos-file-workbench-shortcuts"
import { useWebLinks } from "./web-links"
import { useEidosLiteI18n } from "./i18n"
import type { IpcEidosFileDataSource } from "./ipc-data-source"
import { MarkdownEditorSurface } from "./markdown-editor-surface"
import { usePluginTableViews } from "./plugin-table-view"
import { PluginTableActions } from "./plugin-table-actions"
import { fileMetadataScopedView } from "./file-metadata-actions"
import { useFileSidebarRecordOpen } from "./use-file-sidebar-record-open"

const VIEW_PLUGINS: EidosFilePlugin[] = [
  eidosFileGalleryPlugin,
  eidosFileKanbanPlugin,
  eidosFileCalendarPlugin,
  eidosFileFormPlugin,
  eidosFileFeedPlugin,
]
const CONTENT_FIELD_EDITING_MODE = "wysiwyg" as const
type QueryChanges = Pick<UpdateEidosFileViewInput, "filter" | "sorts">
const VIEW_MUTATION_FIELDS = [
  "name",
  "type",
  "position",
  "properties",
  "filter",
  "sorts",
  "orderMap",
  "hiddenFields",
] as const
type ViewMutationField = (typeof VIEW_MUTATION_FIELDS)[number]
type OptimisticViewChanges = Partial<Pick<EidosFileViewInfo, ViewMutationField>>

function sameViewValue(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function pickViewMutationChanges(
  changes: UpdateEidosFileViewInput
): OptimisticViewChanges {
  const selected: OptimisticViewChanges = {}
  if ("name" in changes) selected.name = changes.name
  if ("type" in changes) selected.type = changes.type
  if ("position" in changes) selected.position = changes.position
  if ("properties" in changes) selected.properties = changes.properties
  if ("filter" in changes) selected.filter = changes.filter
  if ("sorts" in changes) selected.sorts = changes.sorts
  if ("orderMap" in changes) selected.orderMap = changes.orderMap
  if ("hiddenFields" in changes) selected.hiddenFields = changes.hiddenFields
  return selected
}

interface FormulaEditorTarget {
  field: EidosFileFieldInfo
  previewRowId?: string
  anchor?: EidosFileFormulaEditorAnchor
}

export interface EidosFileWorkbenchProps {
  onPendingEditChange?(
    editorId: string,
    pending: boolean,
    save?: (() => Promise<boolean>) | null
  ): void
  onOpenSpaceFile?(path: string): void | Promise<void>
  onOpenMarkdownInternalLink?(
    owner: string,
    request: MarkdownEditorInternalLinkRequest
  ): void | Promise<void>
  onOpenFileInSidebar?(path: string): void | Promise<void>
  fileSidebarOpen?: boolean
  relativePath: string
  metadataDirectory?: string
  snapshot: EidosFileSnapshot
  source: IpcEidosFileDataSource
  refreshToken?: number
  focusRequestToken?: number
  activeTableId: string
  activeViewId?: string
  onViewSelect?: (viewId: string) => void
  onRecordNavigate?: (tableId: string, rowId: string) => void
  inspectedRowId?: string | null
  selectedRowIds?: readonly string[]
  onInspectedRowChange?: (rowId: string | null) => void
  /** How the next record opens from a non-grid view or relation. */
  recordOpenMode?: EidosLiteRecordOpenMode
  onRecordOpenModeChange?: (mode: EidosLiteRecordOpenMode) => void
  disabled: boolean
  theme: "light" | "dark"
  weekStartsOnMonday?: boolean
  hideSystemFieldsInRecords?: boolean
  timeZone?: string
  keyboardShortcuts?: EidosLiteKeyboardShortcuts
  menuOrders?: { "grid.cell"?: readonly string[] }
  onMenuOrderChange?: (
    menu: "grid.cell",
    order: readonly string[]
  ) => Promise<void>
  macos?: boolean
  onTableSelect(tableId: string): void
  onSnapshot(snapshot: EidosFileSnapshot): void
  onError(error: unknown): void
}

export function EidosFileWorkbench({
  onOpenMarkdownInternalLink,
  onPendingEditChange,
  onOpenSpaceFile,
  onOpenFileInSidebar,
  fileSidebarOpen = false,
  relativePath,
  metadataDirectory,
  snapshot,
  source,
  refreshToken = 0,
  focusRequestToken = 0,
  activeTableId,
  activeViewId,
  onViewSelect,
  onRecordNavigate,
  inspectedRowId,
  selectedRowIds,
  onInspectedRowChange,
  recordOpenMode = "panel",
  onRecordOpenModeChange,
  disabled,
  theme,
  weekStartsOnMonday = true,
  hideSystemFieldsInRecords = false,
  timeZone,
  keyboardShortcuts = DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
  menuOrders,
  onMenuOrderChange,
  macos = false,
  onTableSelect,
  onSnapshot,
  onError,
}: EidosFileWorkbenchProps) {
  const { locale } = useEidosLiteI18n()
  const webLinks = useWebLinks()
  const readOnly = source.readOnly
  const mutationsDisabled = disabled || readOnly
  const tablePlugins = usePluginTableViews()
  const pluginRegistry = useMemo(
    () => createEidosFilePluginRegistry([...VIEW_PLUGINS, ...tablePlugins]),
    [tablePlugins]
  )
  const [activeViews, setActiveViews] = useState<Record<string, string>>({})
  const [browsingQueries, setBrowsingQueries] = useState<
    Record<string, QueryChanges>
  >({})
  const [optimisticViews, setOptimisticViews] = useState<
    Record<string, OptimisticViewChanges>
  >({})
  const viewMutationVersions = useRef<
    Record<string, Partial<Record<ViewMutationField, number>>>
  >({})
  const settledViewMutationVersions = useRef<
    Record<string, Partial<Record<ViewMutationField, number>>>
  >({})
  const viewMutationQueues = useRef<Record<string, Promise<void>>>({})
  const [viewMutationSettlement, setViewMutationSettlement] = useState(0)
  const [formModes, setFormModes] = useState<
    Record<string, EidosFileFormEditorMode>
  >({})
  const [search, setSearch] = useState("")
  const [recordFocus, setRecordFocus] = useState<{
    scope: string
    row: EidosFileRow
    token: number
    index?: number | null
  } | null>(null)
  const recordFocusToken = useRef(0)
  const [focusSearchToken, setFocusSearchToken] = useState(0)
  const [propertyField, setPropertyField] = useState<EidosFileFieldInfo | null>(
    null
  )
  const [addPropertyOpen, setAddPropertyOpen] = useState(false)
  const [fieldInsertAnchor, setFieldInsertAnchor] =
    useState<EidosFileFieldInsertAnchor>()
  const [fieldInsertIndex, setFieldInsertIndex] = useState<number | null>(null)
  const [fieldAllowedTypes, setFieldAllowedTypes] = useState<
    readonly CreateEidosFileFieldInput["type"][] | undefined
  >()
  const [formulaTarget, setFormulaTarget] =
    useState<FormulaEditorTarget | null>(null)
  const [lookupTarget, setLookupTarget] = useState<EidosFileFieldInfo | null>(
    null
  )
  const [reloadToken, setReloadToken] = useState(0)
  const acceptedRefreshTokenRef = useRef(refreshToken)
  const [relatedRecordTarget, setRelatedRecordTarget] =
    useState<EidosFileRelationRecordTarget | null>(null)
  const toggleRecordPresentation = useCallback(() => {
    onRecordOpenModeChange?.(recordOpenMode === "panel" ? "page" : "panel")
  }, [onRecordOpenModeChange, recordOpenMode])
  const editorRef = useRef<HTMLDivElement>(null)
  const acceptedFocusRequestTokenRef = useRef(focusRequestToken)

  useEffect(() => {
    if (acceptedRefreshTokenRef.current === refreshToken) return
    acceptedRefreshTokenRef.current = refreshToken
    setReloadToken((current) => current + 1)
  }, [refreshToken])
  const assetSession = useMemo(
    () =>
      retainedEidosLiteAssetSession(
        source,
        snapshot.metadata.fileId,
        refreshToken
      ),
    // Revalidate filesystem changes, including same-size edits, while retaining
    // drawable thumbnails through the resident Runtime's asset session.
    [snapshot.metadata.fileId, source, refreshToken]
  )
  const editorKeyboardShortcuts = useMemo(
    () => eidosFileKeyboardShortcuts(keyboardShortcuts, macos),
    [keyboardShortcuts, macos]
  )
  const importFiles = useMemo(
    () => () => window.eidosLite.selectEidosFileAssets(source.sessionId),
    [source.sessionId]
  )
  const importDroppedFiles = useMemo(
    () => (files: File[], importSource?: "drop" | "paste") =>
      window.eidosLite.importDroppedEidosFileAssets(
        source.sessionId,
        files,
        importSource
      ),
    [source.sessionId]
  )
  const openContentLink = useCallback(
    (request: MarkdownEditorInternalLinkRequest) =>
      onOpenMarkdownInternalLink?.(relativePath, request),
    [onOpenMarkdownInternalLink, relativePath]
  )
  const activateContentLink = useCallback(
    async (href: string) => {
      const target = parseObsidianMarkdownLinkDestination(href)
      if (!target) return window.eidosLite.openExternalUrl(href)
      await openContentLink({
        ...target,
        documentKey: relativePath,
        embed: false,
        syntax: "markdown",
      })
    },
    [openContentLink, relativePath]
  )
  const renderMarkdownEditor = useCallback(
    ({
      cacheKey,
      content,
      disabled,
      onChange,
      focusRequestToken,
    }: EidosFileMarkdownEditorRequest) => {
      const contentEditorPath = `eidos-content-${cacheKey}.md`
      return (
        <MarkdownEditorSurface
          documentKey={`${source.sessionId}:${cacheKey}`}
          relativePath={contentEditorPath}
          assetDocumentPath={relativePath}
          onOpenInternalLink={openContentLink}
          content={content}
          editingMode={CONTENT_FIELD_EDITING_MODE}
          theme={theme}
          layout="embedded"
          inputProfile="fragment"
          disabled={disabled}
          persistSourceEditorState={false}
          focusRequestToken={focusRequestToken}
          autoFocus={Boolean(focusRequestToken)}
          keyboardShortcuts={keyboardShortcuts}
          onChange={onChange}
        />
      )
    },
    [keyboardShortcuts, relativePath, source.sessionId, theme, openContentLink]
  )
  const renderMarkdownHtml = useCallback(
    (markdown: string) => ({
      html: renderMarkdownToHtml(markdown),
      className: "eme-static",
    }),
    []
  )
  const resolveMarkdownImageUrl = useCallback(
    async (markdownUrl: string) => {
      const resolution = await window.eidosLite?.resolveMarkdownImage?.(
        relativePath,
        markdownUrl
      )
      return resolution?.previewUrl ?? null
    },
    [relativePath]
  )

  useEffect(() => {
    const handleFind = (event: KeyboardEvent) => {
      if (
        editorRef.current?.querySelector("[data-eidos-file-form-mode-toolbar]")
      ) {
        return
      }
      if (
        !shouldFocusEidosFileSearch(
          event,
          editorRef.current,
          document.activeElement
        )
      ) {
        return
      }
      event.preventDefault()
      setFocusSearchToken((current) => current + 1)
    }
    document.addEventListener("keydown", handleFind)
    return () => document.removeEventListener("keydown", handleFind)
  }, [])

  const editorPlugins = useMemo<EidosFilePlugin[]>(
    () => [
      ...VIEW_PLUGINS,
      ...tablePlugins,
      createEidosFileCsvImportPlugin({
        async pickFile() {
          const selection = await window.eidosLite.selectCsvFile()
          if (!selection) return null
          const selected: EidosFileCsvImportSource = {
            id: selection.token,
            fileName: selection.fileName,
          }
          return selected
        },
        preview(selected, options, operationId) {
          return window.eidosLite.callRuntime(
            source.sessionId,
            "previewCsvFile",
            [selected.id, options, operationId]
          )
        },
        import(selected, options, operationId) {
          return window.eidosLite.callRuntime(
            source.sessionId,
            "importCsvFile",
            [selected.id, options, operationId]
          )
        },
        progress(operationId) {
          return window.eidosLite.callRuntime(
            source.sessionId,
            "getCsvOperationProgress",
            [operationId]
          )
        },
        cancel(operationId) {
          return window.eidosLite.callRuntime(
            source.sessionId,
            "cancelCsvOperation",
            [operationId]
          )
        },
        release(selected) {
          void window.eidosLite.releaseCsvFile(selected.id)
        },
      }),
    ],
    [source, tablePlugins]
  )

  const activeTable = useMemo(
    () =>
      snapshot.tables.find((table) => table.table.id === activeTableId) ??
      snapshot.tables[0] ??
      null,
    [activeTableId, snapshot.tables]
  )
  const relatedRecordTable = useMemo(
    () =>
      relatedRecordTarget
        ? (snapshot.tables.find(
            (table) => table.table.id === relatedRecordTarget.tableId
          ) ?? null)
        : null,
    [relatedRecordTarget, snapshot.tables]
  )
  const openRelationRecord = useCallback(
    (target: EidosFileRelationRecordTarget) => {
      if (!snapshot.tables.some((table) => table.table.id === target.tableId)) {
        onError(new Error("Linked record table is unavailable"))
        return
      }
      if (onRecordNavigate) onRecordNavigate(target.tableId, target.rowId)
      else setRelatedRecordTarget(target)
    },
    [onError, snapshot.tables, onRecordNavigate]
  )

  useEffect(() => {
    if (relatedRecordTarget && !relatedRecordTable) {
      setRelatedRecordTarget(null)
    }
  }, [relatedRecordTable, relatedRecordTarget])
  const currentPropertyField = useMemo(() => {
    if (!propertyField) return null
    return (
      snapshot.tables
        .find((table) => table.table.id === propertyField.tableId)
        ?.fields.find((field) => field.id === propertyField.id) ?? propertyField
    )
  }, [propertyField, snapshot.tables])
  const displayViews = useMemo(
    () =>
      activeTable?.views.map((view) => ({
        ...view,
        ...optimisticViews[view.id],
      })) ?? [],
    [activeTable, optimisticViews]
  )
  const activeView = useMemo(() => {
    if (!activeTable) return undefined
    const requested = onViewSelect
      ? activeViewId
      : activeViews[activeTable.table.id]
    const view =
      displayViews.find((view) => view.id === requested) ?? displayViews[0]
    if (!view) return view
    return {
      ...view,
      ...browsingQueries[view.id],
    }
  }, [activeViews, activeViewId, displayViews, onViewSelect, browsingQueries])
  useEffect(() => {
    if (Object.keys(optimisticViews).length === 0) return
    setOptimisticViews((current) => {
      let changed = false
      const next: Record<string, OptimisticViewChanges> = { ...current }
      for (const [viewId, changes] of Object.entries(current)) {
        const view = snapshot.tables
          .flatMap((table) => table.views)
          .find((candidate) => candidate.id === viewId)
        if (!view) {
          delete next[viewId]
          changed = true
          continue
        }
        const remaining: OptimisticViewChanges = { ...changes }
        const versions = viewMutationVersions.current[viewId] ?? {}
        const settledVersions =
          settledViewMutationVersions.current[viewId] ?? {}
        for (const key of VIEW_MUTATION_FIELDS) {
          if (
            key in remaining &&
            versions[key] !== undefined &&
            settledVersions[key] === versions[key] &&
            sameViewValue(remaining[key], view[key])
          ) {
            delete remaining[key]
            changed = true
          }
        }
        if (Object.keys(remaining).length === 0) delete next[viewId]
        else next[viewId] = remaining
      }
      return changed ? next : current
    })
  }, [snapshot, optimisticViews, viewMutationSettlement])
  const scopedView = useMemo(
    () =>
      activeTable
        ? fileMetadataScopedView(activeTable, activeView, metadataDirectory)
        : activeView,
    [activeTable, activeView, metadataDirectory]
  )
  const recordNavigationQuery = useMemo(() => {
    if (!scopedView) return undefined
    const context = eidosFileCalendarViewContext(
      scopedView,
      snapshot.queryCapabilities?.calendarPeriodTimeZoneData
    )
    const base = {
      ...eidosFileViewRowQuery(scopedView, search, {
        manualOrder: activeTable?.viewRowOrderVersion === 1,
      }),
      ...(context.status === "supported"
        ? {
            calendar: eidosFileCalendarExecution(
              context.timeZoneData,
              timeZone,
              weekStartsOnMonday
            ),
          }
        : {}),
    }
    if (scopedView.type !== "feed" || (base.sorts && base.sorts.length > 0)) {
      return base
    }
    const created = eidosFileFeedCreatedField(activeTable?.fields ?? [])
    return created
      ? {
          ...base,
          sorts: [{ field: created.id, direction: "desc" as const }],
        }
      : base
  }, [
    activeTable,
    scopedView,
    search,
    snapshot.queryCapabilities?.calendarPeriodTimeZoneData,
    timeZone,
    weekStartsOnMonday,
  ])
  useEffect(() => {
    if (acceptedFocusRequestTokenRef.current === focusRequestToken) return
    acceptedFocusRequestTokenRef.current = focusRequestToken
    if ((activeView?.type ?? "grid") === "grid") return
    editorRef.current
      ?.querySelector<HTMLElement>(".eidos-file-content")
      ?.focus({ preventScroll: true })
  }, [activeView?.type, focusRequestToken])
  const activeFormMode: EidosFileFormEditorMode =
    activeView?.type === "form"
      ? (formModes[activeView.id] ?? "build")
      : "build"

  const recordFocusScope = JSON.stringify([
    source.sessionId,
    relativePath,
    activeTable?.table.id,
    activeView?.id,
    metadataDirectory,
    recordNavigationQuery,
  ])
  const activeRecordFocus =
    fileSidebarOpen && recordFocus?.scope === recordFocusScope
      ? recordFocus
      : undefined
  useEffect(() => {
    if (!activeRecordFocus || !activeTable || !source.getRowIndex) return
    let current = true
    const token = activeRecordFocus.token
    void source
      .getRowIndex(
        activeTable.table.id,
        String(activeRecordFocus.row._id),
        recordNavigationQuery ?? {}
      )
      .then((index) => {
        if (current)
          setRecordFocus((focus) =>
            focus?.token === token ? { ...focus, index } : focus
          )
      })
      .catch((error: unknown) => {
        if (current) onError(error)
      })
    return () => {
      current = false
    }
  }, [source, activeRecordFocus?.token, recordFocusScope])
  const sidebarRecords = useFileSidebarRecordOpen({
    enabled: fileSidebarOpen && !disabled && activeView?.type !== "form",
    source,
    table: activeTable,
    relativePath,
    scope: `${activeView?.id ?? ""}:${metadataDirectory ?? ""}`,
    query: recordNavigationQuery,
    onError,
    onOpenFile: onOpenFileInSidebar,
    onInspectRecord: onInspectedRowChange,
    onRecordFocus: (row) =>
      setRecordFocus({
        scope: recordFocusScope,
        row,
        token: ++recordFocusToken.current,
      }),
  })
  const focusRecordView = () =>
    editorRef.current
      ?.querySelector<HTMLElement>(".eidos-file-content")
      ?.focus({ preventScroll: true })

  const pluginContext = useMemo<EidosFilePluginContext | null>(() => {
    if (!activeTable) return null
    return {
      source,
      snapshot,
      activeTable,
      activeView,
      disabled: mutationsDisabled,
      onSnapshot,
      onTableSelect,
      onError,
    }
  }, [
    activeTable,
    activeView,
    mutationsDisabled,
    onError,
    onSnapshot,
    onTableSelect,
    snapshot,
    source,
  ])

  if (!activeTable) return null
  const viewSurfaceKey =
    activeView?.type === "gallery"
      ? "gallery"
      : `view:${activeView?.id ?? "default"}`
  const selectView = (viewId: string) => {
    onViewSelect?.(viewId)
    setActiveViews((current) => ({
      ...current,
      [activeTable.table.id]: viewId,
    }))
  }
  const selectTable = (tableId: string) => {
    onTableSelect(tableId)
    setRelatedRecordTarget(null)
    setSearch("")
    setPropertyField(null)
    setFormulaTarget(null)
    setLookupTarget(null)
  }
  const updateViewOptimistically = async (
    viewId: string,
    changes: UpdateEidosFileViewInput
  ) => {
    if (
      source.readOnly &&
      Object.keys(changes).every((key) => key === "filter" || key === "sorts")
    ) {
      // Query editing is local browsing state in a protected Space. Runtime
      // still validates and executes the query; no saved View is mutated.
      setBrowsingQueries((current) => ({
        ...current,
        [viewId]: { ...current[viewId], ...changes },
      }))
      return
    }
    const optimisticChanges = pickViewMutationChanges(changes)
    const versions: Partial<Record<ViewMutationField, number>> = {}
    const currentVersions = viewMutationVersions.current[viewId] ?? {}
    viewMutationVersions.current[viewId] = currentVersions
    for (const key of VIEW_MUTATION_FIELDS) {
      if (key in optimisticChanges) {
        versions[key] = (currentVersions[key] ?? 0) + 1
        currentVersions[key] = versions[key]
      }
    }
    if (Object.keys(optimisticChanges).length === 0) {
      await source.updateView(viewId, changes)
      return
    }
    setOptimisticViews((current) => ({
      ...current,
      [viewId]: { ...current[viewId], ...optimisticChanges },
    }))

    const save = (viewMutationQueues.current[viewId] ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => source.updateView(viewId, changes))
    viewMutationQueues.current[viewId] = save.then(
      () => undefined,
      () => undefined
    )
    try {
      await save
      const settled =
        settledViewMutationVersions.current[viewId] ??
        (settledViewMutationVersions.current[viewId] = {})
      for (const key of VIEW_MUTATION_FIELDS) {
        if (versions[key] !== undefined) settled[key] = versions[key]
      }
      setViewMutationSettlement((current) => current + 1)
    } catch (error) {
      setOptimisticViews((current) => {
        const remaining: OptimisticViewChanges = { ...current[viewId] }
        for (const key of VIEW_MUTATION_FIELDS) {
          if (
            versions[key] !== undefined &&
            currentVersions[key] === versions[key]
          ) {
            delete remaining[key]
          }
        }
        const next = { ...current }
        if (Object.keys(remaining).length === 0) delete next[viewId]
        else next[viewId] = remaining
        return next
      })
      setViewMutationSettlement((current) => current + 1)
      throw error
    }
  }
  const updateActiveView = async (changes: UpdateEidosFileViewInput) => {
    if (!activeView) return
    await updateViewOptimistically(activeView.id, changes)
  }
  const renameView = async (viewId: string, name: string) => {
    await updateViewOptimistically(viewId, { name })
  }

  const addProperty = async (field: CreateEidosFileFieldInput) => {
    const next = await source.addField(
      activeTable.table.id,
      field,
      activeView && fieldInsertIndex !== null
        ? { viewId: activeView.id, index: fieldInsertIndex }
        : undefined
    )
    onSnapshot(next)
    setAddPropertyOpen(false)
    setFieldInsertIndex(null)
    setFieldAllowedTypes(undefined)
    setReloadToken((current) => current + 1)
  }

  const previewFormula = (input: EidosFileFormulaPreviewInput) => {
    if (!source.previewFormula) {
      return Promise.reject(new Error("Formula preview is unavailable"))
    }
    return source.previewFormula(activeTable.table.id, input)
  }
  const openFormulaEditor = useCallback(
    (
      field: EidosFileFieldInfo,
      previewRowId?: string,
      anchor?: EidosFileFormulaEditorAnchor
    ) => {
      setFormulaTarget({ field, previewRowId, anchor })
    },
    []
  )

  const saveDerivedProperty = async (
    field: EidosFileFieldInfo | null,
    property: Record<string, unknown>
  ) => {
    if (!field) return
    await source.updateField(activeTable.table.id, field.tableColumnName, {
      property,
    })
    setReloadToken((current) => current + 1)
  }

  const createTable = async (
    input: CreateEidosFileTableInput,
    contentFieldName?: string
  ) => {
    const previousIds = new Set(snapshot.tables.map((table) => table.table.id))
    const next = await createEidosFileTableWithContent(
      source,
      input,
      contentFieldName
    )
    const created = next.tables.find(
      (table) => !previousIds.has(table.table.id)
    )
    if (created) onTableSelect(created.table.id)
  }

  const createView = async (
    name: string,
    type: string,
    options?: Pick<CreateEidosFileViewInput, "hiddenFields">
  ) => {
    const previousIds = new Set(activeTable.views.map((view) => view.id))
    const contribution = pluginRegistry.views[type]
    const next = await source.createView(activeTable.table.id, {
      name,
      type,
      properties: contribution?.create?.properties?.(activeTable.fields),
      ...options,
    })
    const created = next.tables
      .find((table) => table.table.id === activeTable.table.id)
      ?.views.find((view) => !previousIds.has(view.id))
    if (created) {
      onViewSelect?.(created.id)
      setActiveViews((current) => ({
        ...current,
        [activeTable.table.id]: created.id,
      }))
    }
  }

  const duplicateView = async (viewId: string) => {
    const previousIds = new Set(activeTable.views.map((view) => view.id))
    const next = await source.duplicateView(viewId)
    const duplicate = next.tables
      .find((table) => table.table.id === activeTable.table.id)
      ?.views.find((view) => !previousIds.has(view.id))
    if (duplicate) {
      onViewSelect?.(duplicate.id)
      setActiveViews((current) => ({
        ...current,
        [activeTable.table.id]: duplicate.id,
      }))
    }
  }

  const deleteView = async (viewId: string) => {
    const next = await source.deleteView(viewId)
    const remaining = next.tables.find(
      (table) => table.table.id === activeTable.table.id
    )?.views
    if (activeView?.id === viewId && remaining?.[0]) {
      onViewSelect?.(remaining[0].id)
      setActiveViews((current) => ({
        ...current,
        [activeTable.table.id]: remaining[0].id,
      }))
    }
  }

  const deleteRows = async (
    ranges: EidosFileRowRange[],
    query: EidosFileRowQuery
  ) => source.deleteRowRanges(activeTable.table.id, ranges, query)

  const deleteRow = async (row: EidosFileRow) => {
    if (row._id == null) return
    await source.deleteRows(activeTable.table.id, [String(row._id)])
    setReloadToken((current) => current + 1)
  }

  const deleteRowIds = async (rowIds: readonly string[]) => {
    const result = await source.deleteRows(activeTable.table.id, [...rowIds])
    setReloadToken((current) => current + 1)
    return result
  }

  const exportTableCsv = async (
    table: EidosFileTableSnapshot,
    view?: EidosFileViewInfo,
    scopedSearch = ""
  ) => {
    const context = eidosFileCalendarViewContext(
      view,
      snapshot.queryCapabilities?.calendarPeriodTimeZoneData
    )
    const result = await exportEidosFileViewCsv({
      source,
      table,
      view: fileMetadataScopedView(table, view, metadataDirectory),
      search: scopedSearch,
      ...(context.status === "supported"
        ? {
            calendar: eidosFileCalendarExecution(
              context.timeZoneData,
              timeZone,
              weekStartsOnMonday
            ),
          }
        : {}),
    })
    const fileBase = relativePath
      .split("/")
      .at(-1)
      ?.replace(/\.eidos$/i, "")
    await window.eidosLite.saveCsvFile(
      eidosLiteCsvFileName(fileBase, table.table.name, view?.name),
      result.bytes
    )
  }

  return (
    <EidosFileUIProvider
      onPendingEditChange={onPendingEditChange}
      locale={locale}
      themeName={theme}
      weekStartsOnMonday={weekStartsOnMonday}
      defaultHideSystemFieldsInRecords={hideSystemFieldsInRecords}
      timeZone={timeZone}
      activateUrl={webLinks.activateUrl}
      urlActions={webLinks.urlActions}
      activateMarkdownLink={activateContentLink}
      openRelationRecord={openRelationRecord}
      assetSession={assetSession}
      recordPropertyScope={JSON.stringify([
        snapshot.path,
        snapshot.metadata.fileId,
      ])}
      assetPresenter={eidosLiteAssetPresenter}
      directoryCoverFieldId={
        activeTable.table.settings?.vtabModule === "fs_meta"
          ? activeTable.fields.find(
              (field) =>
                field.type === "file" && field.settings?.isSystem === true
            )?.id
          : undefined
      }
      keyboardShortcuts={editorKeyboardShortcuts}
      menuOrders={menuOrders}
      onMenuOrderChange={onMenuOrderChange}
      markdownEditingMode={CONTENT_FIELD_EDITING_MODE}
      renderMarkdownEditor={renderMarkdownEditor}
      renderMarkdownHtml={renderMarkdownHtml}
      resolveMarkdownImageUrl={resolveMarkdownImageUrl}
    >
      <EidosFileEditorShell
        view={activeView}
        calendarWindowVersion={
          snapshot.queryCapabilities?.calendarWindowVersion
        }
        calendarPeriodTimeZoneData={
          snapshot.queryCapabilities?.calendarPeriodTimeZoneData
        }
        ref={editorRef}
        data-eidos-file-workbench=""
        className="lite-eidos-file-shell min-h-0 flex-1 !h-auto"
        searchNavigation={{
          search,
          scopeKey: `${relativePath}:${activeTable.table.id}:${activeView?.id ?? "default"}:${metadataDirectory ?? ""}`,
        }}
        viewTabs={
          readOnly ? (
            <EidosFileViewTabStrip
              plugins={tablePlugins}
              views={activeTable.views}
              activeViewId={activeView?.id}
              disabled={disabled}
              onSelect={selectView}
            />
          ) : (
            <EidosFileViewTabs
              source={source}
              plugins={tablePlugins}
              views={displayViews}
              pluginViews={tablePlugins.flatMap((plugin) =>
                (plugin.views ?? []).map((view) => ({
                  id: eidosFilePluginContributionId(view.type) ?? view.type,
                  displayName: view.label,
                  pluginDisplayName: view.description,
                  icon: view.icon,
                }))
              )}
              fields={activeTable.fields}
              activeView={activeView}
              disabled={disabled}
              onSelect={selectView}
              onCreate={createView}
              onRename={renameView}
              onDuplicate={duplicateView}
              onDelete={deleteView}
              onReorder={(viewIds) =>
                source
                  .reorderViews(activeTable.table.id, viewIds)
                  .then(() => undefined)
              }
              onUpdate={updateViewOptimistically}
              onExportCsv={(view) =>
                exportTableCsv(
                  activeTable,
                  view,
                  view.id === activeView?.id ? search : ""
                )
              }
              onExportError={onError}
            />
          )
        }
        recordCreator={
          !readOnly && (
            <EidosFileCreateRecordButton
              source={source}
              table={activeTable}
              view={scopedView}
              search={search}
              disabled={disabled}
              onCreated={(result) => {
                setReloadToken((current) => current + 1)
                const rowId = String(result.row._id)
                sidebarRecords.rememberRecord(rowId, result.row)
                ;(sidebarRecords.openRecord ?? onInspectedRowChange)?.(rowId)
                focusRecordView()
              }}
              onError={onError}
            />
          )
        }
        queryToolbar={
          activeView?.type === "form" ? (
            !readOnly && (
              <EidosFileFormModeToolbar
                mode={disabled ? "preview" : activeFormMode}
                disabled={disabled}
                onModeChange={(mode) =>
                  setFormModes((current) => ({
                    ...current,
                    [activeView.id]: mode,
                  }))
                }
              />
            )
          ) : (
            <EidosFileQueryToolbar
              fields={activeTable.fields}
              filter={activeView?.filter ?? null}
              sorts={activeView?.sorts ?? []}
              search={search}
              source={source}
              focusSearchToken={focusSearchToken}
              disabled={disabled || activeView?.queryStatus === "unsupported"}
              mutationsDisabled={readOnly}
              onSearchChange={setSearch}
              onFilterChange={(filter) => updateActiveView({ filter })}
              onSortsChange={(sorts) => updateActiveView({ sorts })}
            />
          )
        }
        fields={
          activeView && !readOnly ? (
            <>
              <EidosFileViewFieldsPopover
                fields={activeTable.fields}
                view={activeView}
                tables={snapshot.tables}
                source={source}
                onSnapshot={onSnapshot}
                onEditFormula={readOnly ? undefined : openFormulaEditor}
                onEditLookup={readOnly ? undefined : setLookupTarget}
                disabled={disabled}
                onUpdate={updateActiveView}
                onFieldOpen={setPropertyField}
                onFieldAdd={(allowedTypes) => {
                  setFieldInsertIndex(null)
                  setFieldAllowedTypes(allowedTypes)
                  setAddPropertyOpen(true)
                }}
              />
            </>
          ) : undefined
        }
        fieldCreator={
          !readOnly && (
            <EidosFileFieldCreatePopover
              insertAnchor={
                fieldInsertIndex !== null ? fieldInsertAnchor : undefined
              }
              open={addPropertyOpen}
              onOpenChange={(open) => {
                setAddPropertyOpen(open)
                if (!open) {
                  setFieldInsertIndex(null)
                  setFieldAllowedTypes(undefined)
                }
              }}
              table={activeTable}
              tables={snapshot.tables}
              disabled={disabled}
              allowedTypes={fieldAllowedTypes}
              onCreate={addProperty}
              onPreviewFormula={previewFormula}
            />
          )
        }
        contentProps={{
          className: "eidos-file-content",
          id: "eidos-file-grid",
          tabIndex: -1,
          onKeyDownCapture: sidebarRecords.onKeyDown,
        }}
        sheetTabs={
          readOnly ? (
            <EidosFileSheetTabStrip
              tables={snapshot.tables.map((table) => table.table)}
              activeTableId={activeTable.table.id}
              disabled={disabled}
              onSelect={selectTable}
            />
          ) : (
            <EidosFileSheetTabs
              tables={snapshot.tables.map((table) => table.table)}
              tableSnapshots={snapshot.tables}
              activeTableId={activeTable.table.id}
              disabled={disabled}
              createAction={
                <EidosFileSheetCreatePopover
                  disabled={disabled}
                  onCreate={createTable}
                  importAction={
                    pluginContext ? (
                      <EidosFilePluginSlot
                        context={pluginContext}
                        plugins={editorPlugins}
                        slot="sheet-create"
                      />
                    ) : undefined
                  }
                />
              }
              onSelect={selectTable}
              onReorder={(tableIds) =>
                source.reorderTables(tableIds).then(() => undefined)
              }
              onRename={async (table, name) => {
                await source.updateTable(table.id, { name })
              }}
              onUpdateTableSettings={async (table, changes) => {
                const next = await source.updateTable(table.table.id, changes)
                onSnapshot(next)
                setReloadToken((current) => current + 1)
              }}
              onDelete={async (table) => {
                const next = await source.deleteTable(table.id)
                if (table.id === activeTable.table.id) {
                  const nextTableId =
                    next.metadata.defaultTableId ??
                    next.tables[0]?.table.id ??
                    activeTable.table.id
                  onTableSelect(nextTableId)
                }
                setActiveViews((current) => {
                  const nextViews = { ...current }
                  delete nextViews[table.id]
                  return nextViews
                })
              }}
              onExportCsv={(table) => {
                const tableSnapshot = snapshot.tables.find(
                  (candidate) => candidate.table.id === table.id
                )
                if (!tableSnapshot) {
                  return Promise.reject(new Error("Eidos File table not found"))
                }
                return exportTableCsv(tableSnapshot)
              }}
              onExportError={onError}
            />
          )
        }
        overlays={
          <>
            <EidosFileFormulaEditorPopover
              field={formulaTarget?.field ?? null}
              fields={activeTable.fields}
              previewRowId={formulaTarget?.previewRowId}
              anchor={formulaTarget?.anchor}
              open={formulaTarget !== null}
              onOpenChange={(open) => {
                if (!open) setFormulaTarget(null)
              }}
              onPreview={previewFormula}
              onSave={(property) =>
                saveDerivedProperty(formulaTarget?.field ?? null, property)
              }
            />
            <EidosFileLookupEditorPopover
              field={lookupTarget}
              fields={activeTable.fields}
              tables={snapshot.tables}
              open={lookupTarget !== null}
              onOpenChange={(open) => {
                if (!open) setLookupTarget(null)
              }}
              onSave={(property) => saveDerivedProperty(lookupTarget, property)}
            />
          </>
        }
      >
        <PluginTableActions
          key={`${source.sessionId}:${snapshot.metadata.fileId}:${activeTable.table.id}:${viewSurfaceKey}`}
          source={source}
          table={activeTable}
          view={activeView}
          query={recordNavigationQuery ?? {}}
          allowChatWhenReadOnly={!disabled && readOnly}
          disabled={mutationsDisabled}
          onSnapshot={onSnapshot}
          fileRelativePath={relativePath}
          onOpenSpaceFile={onOpenSpaceFile}
          onOpenFileInSidebar={onOpenFileInSidebar}
          onPreviewRecord={(rowId, row) => {
            sidebarRecords.rememberRecord(rowId, row)
            focusRecordView()
          }}
          onError={onError}
        >
          <div className="eidos-file-detail-layout relative h-full min-h-0 w-full">
            <EidosFileEditorView
              insertColumnIndex={
                addPropertyOpen && fieldInsertIndex !== null
                  ? fieldInsertAnchor?.columnIndex
                  : null
              }
              recordFocus={activeRecordFocus}
              selection={
                selectedRowIds ? { rowIds: selectedRowIds } : undefined
              }
              onOpenRecord={
                sidebarRecords.openRecord
                  ? (rowId) => {
                      sidebarRecords.openRecord?.(rowId)
                      focusRecordView()
                    }
                  : undefined
              }
              inspectedRowId={inspectedRowId}
              onInspectedRowChange={onInspectedRowChange}
              recordPresentation={recordOpenMode}
              onRecordPresentationToggle={toggleRecordPresentation}
              key={`${activeTable.table.id}:${viewSurfaceKey}`}
              plugins={editorPlugins}
              source={source}
              table={activeTable}
              tables={snapshot.tables}
              view={scopedView}
              search={search}
              state={{ formMode: readOnly ? "preview" : activeFormMode }}
              disabled={disabled}
              reloadToken={reloadToken}
              focusRequestToken={focusRequestToken}
              propertyField={currentPropertyField}
              capabilities={{
                read: true,
                mutate: !mutationsDisabled,
                resolveAssets: true,
                rawFile: false,
                nativeFileSystem: false,
                reversibleRowDeletion: true,
              }}
              onSnapshot={onSnapshot}
              onDeleteRow={deleteRow}
              onDeleteRowIds={deleteRowIds}
              onDeleteRows={deleteRows}
              onFieldOpen={setPropertyField}
              onFieldClose={() => setPropertyField(null)}
              onEditFormula={readOnly ? undefined : openFormulaEditor}
              onEditLookup={readOnly ? undefined : setLookupTarget}
              onFieldAdd={(position, allowedTypes, anchor) => {
                setFieldInsertAnchor(anchor)
                setFieldInsertIndex(position ?? null)
                setFieldAllowedTypes(allowedTypes)
                setAddPropertyOpen(true)
              }}
              onError={onError}
              onImportFiles={readOnly ? undefined : importFiles}
              onImportDroppedFiles={readOnly ? undefined : importDroppedFiles}
            />
            {inspectedRowId && activeView?.type !== "grid" ? (
              <EidosFileRelatedRecordPanel
                source={source}
                table={activeTable}
                view={activeView}
                target={{
                  tableId: activeTable.table.id,
                  rowId: inspectedRowId,
                  title: "",
                }}
                presentation={recordOpenMode}
                tables={snapshot.tables}
                onPresentationToggle={toggleRecordPresentation}
                query={recordNavigationQuery}
                reloadToken={reloadToken}
                onNavigate={(rowId) => onInspectedRowChange?.(rowId)}
                onMutation={() => setReloadToken((current) => current + 1)}
                onClose={() => onInspectedRowChange?.(null)}
                onError={onError}
                onImportFiles={readOnly ? undefined : importFiles}
                onImportDroppedFiles={readOnly ? undefined : importDroppedFiles}
                disabled={mutationsDisabled}
              />
            ) : relatedRecordTarget && relatedRecordTable ? (
              <EidosFileRelatedRecordPanel
                key={`${relatedRecordTarget.tableId}:${relatedRecordTarget.rowId}`}
                source={source}
                table={relatedRecordTable}
                view={
                  activeView?.tableId === relatedRecordTable.table.id
                    ? activeView
                    : undefined
                }
                tables={snapshot.tables}
                target={relatedRecordTarget}
                presentation={recordOpenMode}
                onPresentationToggle={toggleRecordPresentation}
                disabled={mutationsDisabled}
                onClose={() => setRelatedRecordTarget(null)}
                onMutation={() => setReloadToken((current) => current + 1)}
                onError={onError}
                onImportFiles={readOnly ? undefined : importFiles}
                onImportDroppedFiles={readOnly ? undefined : importDroppedFiles}
              />
            ) : null}
          </div>
        </PluginTableActions>
      </EidosFileEditorShell>
    </EidosFileUIProvider>
  )
}
