import { EidosFileSchemaImpactRequiredError } from "./schema-impact-confirmation"
import type { EidosFileOptionValueChange } from "@eidos.space/eidos-file"
import type { EidosFileFieldInsertAnchor } from "./eidos-file-field-create-popover"
/// <reference path="./glide-data-grid-css.d.ts" />

import type { EidosFileRecordFocus } from "./eidos-file-record-focus"
import { ViewRowSelection } from "./view-row-selection"
import {
  memo,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import { createPortal } from "react-dom"
import type {
  EidosFileColumnStatConfig,
  EidosFileColumnStatResult,
  EidosFileColumnStatType,
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileRowMutationResult,
  EidosFileRowsMutationResult,
  EidosFileRowPage,
  EidosFileRowRange,
  EidosFileRelationValue,
  EidosFileSqlPrimitive,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  EidosFileViewRowPlacement,
  FileEntry,
  UpdateEidosFileFieldInput,
  UpdateEidosFileViewInput,
} from "@eidos.space/eidos-file"
import {
  decodeEidosFileValues,
  eidosFileColumnStatLabel,
  eidosFileColumnStatTypesForField,
} from "@eidos.space/eidos-file"
import DataEditor, {
  CompactSelection,
  GridCellKind,
  type DataEditorProps,
  type DataEditorRef,
  type EditableGridCell,
  type GridCell,
  type GridColumn,
  type GridSelection,
  type HeaderClickedEventArgs,
  type Item,
  type Rectangle,
  type Theme,
} from "@glideapps/glide-data-grid"
import { GripVertical, Plus, Trash2, X } from "lucide-react"
import {
  scalarField,
  scalarValue,
  useGridScalarEditor,
} from "./cells/grid-scalar-editor"
import { GridSurfaceVisibility } from "./cells/grid-editor-surface"
import { changeRating, type RatingCell } from "./cells/rating-cell"
import { GridBulkFieldButtons } from "./grid-bulk-field-buttons"
import {
  eidosFileValueEditor,
  eidosFileValueRenderers,
} from "./eidos-file-value-editor"
import { eidosFileSelectOptionsProperty as selectOptionsProperty } from "./eidos-file-field-properties"
import { defaultConfig } from "./grid-default-config"
import { EIDOS_FILE_EMPTY_STAT_ICON, mobileHeaderIcons } from "./header-icons"
import {
  type UndoRedoCommand,
  type UndoRedoEdit,
  useUndoRedo,
} from "./use-undo-redo"
import { useEidosFileUI } from "./context"
import { getEidosFileUIFormattingLocale } from "./i18n"
import { pendingEditEditor, useEidosFilePendingEdit } from "./use-pending-edit"
import { useEidosFileUndo } from "./eidos-file-undo-scope"
import { useEidosFileSearchFocus } from "./eidos-file-search-focus"
import { EidosFileMobileCellEditor } from "./eidos-file-mobile-cell-editor"
import { useEidosFileGridTouch } from "./use-eidos-file-grid-touch"
import {
  activateEidosFileAsset,
  eidosFileAssetResolutionAllowed,
} from "./eidos-file-asset-lease"
import { useEidosFileGridThemeForElement } from "./theme-internal"
import { wrapEidosFileTextLines } from "./eidos-file-text-height"
import { Button } from "./ui/primitives"
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "./ui/dialog"
import { EidosFileRecordPropertyEditor } from "./eidos-file-record-property-editor"
import {
  GridRangeWrites,
  captureGridRows,
  clipboardField,
  GRID_FIELD_CLIPBOARD,
  planPasteFields,
  readClipboardFields,
  type GridPaste,
} from "./grid-range-writes"
import { PasteColumnComparison } from "./paste-column-comparison"
import { useGlideDataGridPortal } from "./use-glide-data-grid-portal"
import { eidosFileKeyboardEventMatchesBinding } from "./use-eidos-file-tab-strip"
import type { EidosFileFormulaEditorAnchor } from "./eidos-file-derived-field-editor"

import {
  eidosFileGridColumn,
  eidosFileValueToGridCell,
  gridCellToEidosFileValue,
  type EidosFileGridSelectOption,
} from "./eidos-file-grid-adapter"
import type { EidosFileAttachmentCell } from "./eidos-file-attachment-cell"
import { EidosFileAttachmentThumbnailManager } from "./eidos-file-attachment-thumbnails"
import { sharedEidosFileAttachmentSourceCache } from "./eidos-file-attachment-source-cache"
import type { EidosFileUrlImageCell } from "./eidos-file-url-image-cell"
import { EidosFileUrlImageThumbnailManager } from "./eidos-file-url-image-thumbnails"
import { sharedEidosFileUrlImageSourceCache } from "./eidos-file-url-image-source-cache"
import type { EidosFileRelationCell } from "./eidos-file-relation-cell"
import { EidosFileFieldPropertyPanel } from "./eidos-file-field-property-panel"
import type { EidosFileEditorDataSource } from "./data-source"
import { encodeEidosFileValues } from "@eidos.space/eidos-file"

import {
  EidosFileCellMenu,
  EidosFileFieldMenu,
  type EidosFileCellMenuState,
  type EidosFileFieldMenuState,
} from "./eidos-file-grid-menus"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"
import {
  eidosFileContentField,
  eidosFileFieldKey,
  isEidosFileFieldWritable,
} from "./eidos-file-field-visibility"
import { eidosFileRecordFieldText } from "./eidos-file-record-format"
import { eidosFileUrlIsActivatable } from "./eidos-file-url-activation"
import { eidosFileGridScrollbarConfig } from "./eidos-file-grid-scrollbar"
import { GridRowDragPreview } from "./grid-row-drag-preview"
import {
  canDropRows,
  insertionIndex,
  useGridRowDrag,
  type RowDrop,
} from "./use-grid-row-drag"
import {
  eidosFileViewFreezeColumns,
  contextRowRanges,
  nextEidosFileFieldSorts,
  orderedEidosFileFields,
  rowRangeCount,
  rowSelectionRanges,
} from "./eidos-file-view-layout"

import "@glideapps/glide-data-grid/dist/index.css"

const PAGE_SIZE = 100
const PAGE_OVERSCAN = 1
// Speculative reads must not occupy a slow source while the user changes rows.
const PAGE_PREFETCH_SETTLE_MS = 150
const PAGE_PREFETCH_READ_BUDGET_MS = 100
const PAGE_PREFETCH_RECOVERY_READS = 3
const MAX_CACHED_PAGES = 8
const MAX_UNDO_HISTORY_BATCHES = 50

const EIDOS_FILE_GRID_CUSTOM_RENDERERS = eidosFileValueRenderers

const providePendingEditor: NonNullable<DataEditorProps["provideEditor"]> = (
  cell
) => {
  const editor = eidosFileValueEditor(cell)
  return editor ? pendingEditEditor(editor) : undefined
}

function eidosFileRowIdentity(row: EidosFileRow): string | undefined {
  const rowId = row._id
  if (typeof rowId !== "string" && typeof rowId !== "number") return undefined
  return String(rowId)
}

function canonicalEidosFileRowId(
  value: unknown,
  aliases: ReadonlyMap<string, string>
): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") {
    return undefined
  }
  let id = String(value)
  const visited = new Set<string>()
  while (!visited.has(id)) {
    visited.add(id)
    const next = aliases.get(id)
    if (!next) break
    id = next
  }
  return id
}

/**
 * Whether a Grid selection still covers a row. Draft rows stay pinned to
 * their creation index while covered; leaving the row ends the draft session.
 */
function selectionCoversRowIndex(
  selection: GridSelection | null,
  rowIndex: number
): boolean {
  if (!selection) return false
  if (selection.rows.hasIndex(rowIndex)) return true
  const current = selection.current
  if (!current) return false
  if (current.cell[1] === rowIndex) return true
  const ranges = [current.range, ...current.rangeStack]
  return ranges.some(
    (range) => rowIndex >= range.y && rowIndex < range.y + range.height
  )
}

function draftRowPinLimit(pins: ReadonlyMap<number, unknown>): number {
  let limit = 0
  for (const index of pins.keys()) {
    limit = Math.max(limit, index + 1)
  }
  return limit
}

function tagGridCellRowIdentity<T extends GridCell>(
  cell: T,
  row: EidosFileRow,
  rowIndex: number
): T {
  const rowId = eidosFileRowIdentity(row)
  if (rowId === undefined) return cell
  return { ...cell, eidosFileRowId: rowId, eidosFileRowIndex: rowIndex }
}

function themeColorWithAlpha(color: string, alpha: number): string {
  const normalized = color.trim()
  if (!normalized) return "transparent"
  if (
    (normalized.startsWith("hsl(") || normalized.startsWith("rgb(")) &&
    normalized.endsWith(")")
  ) {
    const openParen = normalized.indexOf("(")
    const body = normalized.slice(openParen + 1, -1)
    if (!body.includes("/")) {
      if (body.includes(",")) {
        const functionName = normalized.startsWith("rgb(") ? "rgba" : "hsla"
        return `${functionName}(${body}, ${alpha})`
      }
      return `${normalized.slice(0, openParen + 1)}${body} / ${alpha})`
    }
  }
  return `color-mix(in srgb, ${normalized} ${Math.round(alpha * 100)}%, transparent)`
}

export interface EidosFileGridProps {
  table: EidosFileTableSnapshot
  tables?: readonly EidosFileTableSnapshot[]
  view?: EidosFileViewInfo
  gridTheme?: Partial<Theme>
  disabled?: boolean
  /** Hide Glide's always-frozen row marker gutter when space is constrained. */
  showRowMarkers?: boolean
  allowFrozenColumns?: boolean
  reloadToken?: number
  /** Monotonic Host request used to return keyboard focus to the Grid. */
  focusRequestToken?: number
  /** Stable identity for the active row query; changing it invalidates positional history. */
  historyScopeKey?: string
  loadPage: (offset: number, limit: number) => Promise<EidosFileRowPage>
  locateRow?: (rowId: string) => Promise<number | null>
  loadInspectorRow?: (rowId: string) => Promise<EidosFileRow | null>
  /** Opaque record owner. Pass the stable source when reusing a Grid across sources;
   * without it, record ownership is limited to this Grid instance and table. */
  recordScope?: object
  inspectedRowId?: string | null
  onInspectedRowChange?: (rowId: string | null) => void
  /** Host-owned navigation replaces the embedded record inspector. */
  onOpenRecord?: (rowId: string) => void
  recordPresentation?: "panel" | "page"
  onRecordPresentationToggle?: () => void
  loadColumnStats?: (
    configs: EidosFileColumnStatConfig[]
  ) => Promise<EidosFileColumnStatResult[]>
  onAddRow?: () =>
    | EidosFileGridAppendResult
    | Promise<EidosFileGridAppendResult>
  onInsertRowAt?: (
    placement: EidosFileViewRowPlacement
  ) => Promise<EidosFileRowMutationResult | void> | void
  onRequestReorderRows?: (
    rowIds: string[],
    placement: EidosFileViewRowPlacement
  ) => Promise<{
    changed: boolean
    undo?: EidosFileGridUndoCommand
  } | void> | void
  onCellEdit: (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => Promise<EidosFileRowMutationResult>
  onInspectorCellEdit?: (
    row: EidosFileRow,
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => Promise<EidosFileRowMutationResult>
  onRowsEdit?: (
    edits: EidosFileGridRowEdit[]
  ) => Promise<EidosFileRowsMutationResult>
  onSelectedRowsChange?: (ranges: EidosFileRowRange[]) => void
  onRowCountChange?: (rowCount: number | null) => void
  searchResultIndex?: number | null
  recordFocus?: EidosFileRecordFocus
  onImportFiles?: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  onImportDroppedFiles?: (
    files: File[],
    source?: "drop" | "paste"
  ) => Promise<FileEntry[]>
  onOpenRecordInTab?: (row: EidosFileRow) => void
  onSearchRelation?: (
    field: EidosFileFieldInfo,
    query: string
  ) => Promise<EidosFileRelationValue[]>
  propertyField?: EidosFileFieldInfo | null
  onPropertyFieldOpen?: (field: EidosFileFieldInfo) => void
  onPropertyFieldClose?: () => void
  onFieldUpdate?: (
    field: EidosFileFieldInfo,
    changes: UpdateEidosFileFieldInput
  ) => Promise<void> | void
  insertColumnIndex?: number | null
  onAddField?: (position?: number, anchor?: EidosFileFieldInsertAnchor) => void
  onEditFormula?: (
    field: EidosFileFieldInfo,
    previewRowId?: string,
    anchor?: EidosFileFormulaEditorAnchor
  ) => void
  onEditLookup?: (field: EidosFileFieldInfo) => void
  onDeleteField?: (field: EidosFileFieldInfo) => void
  onRequestDeleteRows?: (
    ranges: EidosFileRowRange[]
  ) => Promise<EidosFileGridDeleteResult | void> | void
  onViewUpdate?: (changes: UpdateEidosFileViewInput) => Promise<void> | void
  filterSearch?: string
  filterSource?: EidosFileEditorDataSource
  onError?: (error: unknown) => void
}

export interface EidosFileGridUndoCommand {
  /** Change to the current row count after applying this command. */
  rowCountDelta: number
  /** Apply this inverse and return the next inverse (redo/undo). */
  apply(): Promise<EidosFileGridUndoCommand>
}

export interface EidosFileGridDeleteResult {
  /** Authoritative row count after the deletion. */
  rowCount: number
  /** Present only when the deletion can be undone in this session. */
  undo?: EidosFileGridUndoCommand
}

export interface EidosFileGridAppendResult extends EidosFileRowMutationResult {
  /**
   * When present, `row` is an optimistic placeholder that can render and be
   * edited immediately. The settled mutation supplies the authoritative Row
   * ID and revision without blocking Glide's appended-row editor.
   */
  settled?: Promise<EidosFileRowMutationResult>
}

export interface EidosFileGridRowEdit {
  row: EidosFileRow
  changes: EidosFileRow
}

interface EidosFileGridPendingRowEdit {
  rowIndex: number
  previous: EidosFileRow
  changes: EidosFileRow
  fields: Map<string, EidosFileFieldInfo>
  revision: number
}

interface EidosFileGridMutation {
  rowEdits: EidosFileGridPendingRowEdit[]
  editedCellCount: number
}

interface EidosFileGridFailedMutation extends EidosFileGridMutation {
  message: string
}

interface EidosFileGridPageRequest {
  visiblePages: number[]
  prefetchPages: number[]
}

function gridMutationErrorMessage(error: unknown): string {
  const message =
    error instanceof Error && error.message
      ? error.message
      : "Unable to save the Grid change"
  return /[.!?]$/.test(message) ? message : `${message}.`
}

function sameFields(
  left: EidosFileFieldInfo[],
  right: EidosFileFieldInfo[]
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (field, index) =>
        field.tableColumnName === right[index]?.tableColumnName &&
        field.name === right[index]?.name &&
        field.type === right[index]?.type &&
        field.valueKind === right[index]?.valueKind &&
        field.isHidden === right[index]?.isHidden &&
        JSON.stringify(field.property) ===
          JSON.stringify(right[index]?.property)
    )
  )
}

function viewWidths(
  view: EidosFileViewInfo | undefined
): Record<string, number> {
  const value = view?.properties?.fieldWidths
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isFinite(entry[1])
    )
  )
}

function columnBaseWidth(column: GridColumn): number {
  return "width" in column && typeof column.width === "number"
    ? column.width
    : 180
}

function columnPixelWidth(stored: number | undefined, base: number): number {
  if (stored === undefined) return base
  // Values above the 1.0 relative-width range are accepted as legacy pixel
  // widths and normalized the next time the user resizes that column.
  return stored > 8 ? stored : base * Math.min(8, Math.max(0.25, stored))
}

function viewRowHeight(view: EidosFileViewInfo | undefined): number {
  if (view?.properties?.rowDensity === "compact") return 28
  // Glide wraps text on a 17px line pitch (13px font, lineHeight 1.4) with 3px
  // vertical padding, so 52px fits exactly three lines and 69px fits four.
  // The previous 44px clipped a third line in half.
  if (view?.properties?.rowDensity === "comfortable") return 52
  if (view?.properties?.rowDensity === "huge") return 69
  return 36
}

function viewWrappedLineLimit(view: EidosFileViewInfo | undefined): number {
  if (view?.properties?.rowDensity === "compact") return 1
  if (view?.properties?.rowDensity === "comfortable") return 3
  if (view?.properties?.rowDensity === "huge") return 4
  return 2
}

function viewColumnStats(
  view: EidosFileViewInfo | undefined,
  fields: EidosFileFieldInfo[]
): EidosFileColumnStatConfig[] {
  const value = view?.properties?.columnStats
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return []
  }
  const record = value as Record<string, unknown>
  return fields.flatMap((field) => {
    const fieldId = eidosFileFieldKey(field)
    const config = record[fieldId]
    if (
      typeof config !== "object" ||
      config === null ||
      typeof (config as { type?: unknown }).type !== "string"
    ) {
      return []
    }
    const type = (config as { type: EidosFileColumnStatType }).type
    return eidosFileColumnStatTypesForField(field).includes(type)
      ? [{ fieldId, type }]
      : []
  })
}

function columnStatHint(
  result: EidosFileColumnStatResult,
  field: EidosFileFieldInfo,
  locale?: string,
  mobileLabel?: string
): string {
  // Keep the result visible even when Glide clips a narrow touch column.
  const format = (value: string) =>
    mobileLabel
      ? `${value} · ${mobileLabel}`
      : `${eidosFileColumnStatLabel(result.type)}: ${value}`
  if (result.value === null) return format("—")
  if (typeof result.value === "string") return format(result.value)
  const percentage =
    result.type === "percent-checked" || result.type === "percent-unchecked"
  const maximumFractionDigits = result.type === "average" || percentage ? 2 : 12
  const value = new Intl.NumberFormat(locale, {
    maximumFractionDigits,
  }).format(result.value)
  if (
    (result.type === "min" || result.type === "max") &&
    (field.type === "date" || field.type === "datetime")
  ) {
    return format(value)
  }
  return format(`${value}${percentage ? "%" : ""}`)
}

export const EidosFileGrid = memo(function EidosFileGrid({
  table,
  tables,
  view,
  gridTheme,
  disabled = false,
  showRowMarkers = true,
  allowFrozenColumns = true,
  reloadToken = 0,
  historyScopeKey,
  loadPage,
  locateRow,
  loadInspectorRow,
  recordScope,
  inspectedRowId,
  onInspectedRowChange,
  onOpenRecord,
  recordPresentation,
  onRecordPresentationToggle,
  loadColumnStats,
  onAddRow,
  onInsertRowAt,
  onRequestReorderRows,
  onCellEdit,
  onInspectorCellEdit,
  onRowsEdit,
  onSelectedRowsChange,
  onRowCountChange,
  focusRequestToken = 0,
  searchResultIndex = null,
  recordFocus,
  onImportFiles,
  onImportDroppedFiles,
  onOpenRecordInTab,
  onSearchRelation,
  propertyField,
  onPropertyFieldOpen,
  onPropertyFieldClose,
  onFieldUpdate,
  insertColumnIndex = null,
  onAddField,
  onEditFormula,
  onEditLookup,
  onDeleteField,
  onRequestDeleteRows,
  onViewUpdate,
  filterSearch,
  filterSource,
  onError,
}: EidosFileGridProps) {
  const {
    activateUrl,
    urlActions,
    assetPresenter,
    assetSession,
    keyboardShortcuts,
    interactionMode,
    locale,
    onPendingEditChange,
    themeName,
    timeZone,
    translate: t,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const displayLocale = getEidosFileUIFormattingLocale(locale)
  useGlideDataGridPortal(themeName)
  const scalarEditor = useGridScalarEditor()
  const [surfaceVisible, setSurfaceVisible] = useState(false)
  const provideEditor = useCallback<
    NonNullable<DataEditorProps["provideEditor"]>
  >(
    (cell) =>
      scalarEditor.provide(cell) ??
      (onPendingEditChange ? providePendingEditor(cell) : undefined),
    [scalarEditor, onPendingEditChange]
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const {
    suppressTouch,
    consumeTouch,
    capture: touchCapture,
  } = useEidosFileGridTouch()
  const [mobileCell, setMobileCell] = useState<{
    field: EidosFileFieldInfo
    row: EidosFileRow
    rowIndex: number
  } | null>(null)
  const defaultTheme = useEidosFileGridThemeForElement(themeName, containerRef)
  const theme = useMemo(
    () => ({
      ...defaultTheme,
      ...(interactionMode === "mobile"
        ? {
            mobileTags: true,
            baseFontStyle: "14px",
            headerFontStyle: "600 13px",
            cellHorizontalPadding: 12,
            ...(themeName === "dark"
              ? {}
              : {
                  bgHeader: "#f3f5fa",
                  textHeader: "#758198",
                  borderColor: "#e8ecf4",
                }),
          }
        : {}),
      ...gridTheme,
    }),
    [defaultTheme, gridTheme, interactionMode, themeName]
  )
  const codeFontFamily = useMemo(() => {
    if (typeof document === "undefined") return undefined
    const source =
      containerRef.current?.closest<HTMLElement>("[data-eidos-file-root]") ??
      document.documentElement
    return (
      getComputedStyle(source).getPropertyValue("--font-code").trim() ||
      undefined
    )
  }, [defaultTheme])
  const searchHighlightColor = themeColorWithAlpha(theme.accentColor, 0.14)
  const fileDropHighlightColor = themeColorWithAlpha(theme.accentColor, 0.18)
  const gridRef = useRef<DataEditorRef>(null)
  const restoreGridFocus = useCallback(() => gridRef.current?.focus(), [])
  const sharedUndo = useEidosFileUndo()
  const acceptedFocusRequestTokenRef = useRef(focusRequestToken)
  const searchFocus = useEidosFileSearchFocus()
  const [searchFocusRequest, setSearchFocusRequest] = useState<{
    scope: typeof searchFocus
  } | null>(null)
  const acceptedSearchFocusRequestRef = useRef(searchFocusRequest)
  const pendingSearchCellRestoreRef = useRef<typeof searchFocus>(null)
  useLayoutEffect(
    () =>
      searchFocus?.registerTarget(() => {
        setSearchFocusRequest({ scope: searchFocus })
      }),
    [searchFocus]
  )
  const attachmentSourceCache = sharedEidosFileAttachmentSourceCache(
    assetSession,
    assetPresenter,
    128
  )
  const attachmentThumbnails = useMemo(
    () =>
      new EidosFileAttachmentThumbnailManager(
        assetSession,
        assetPresenter,
        (cells) => gridRef.current?.updateCells(cells),
        undefined,
        attachmentSourceCache
      ),
    [assetPresenter, assetSession, attachmentSourceCache]
  )
  const urlImageThumbnails = useMemo(() => {
    const sourceCache = sharedEidosFileUrlImageSourceCache(
      assetSession,
      assetPresenter
    )
    return new EidosFileUrlImageThumbnailManager(
      assetSession,
      assetPresenter,
      (cells) => gridRef.current?.updateCells(cells),
      undefined,
      sourceCache
    )
  }, [assetPresenter, assetSession])
  const widthSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rowsRef = useRef(new Map<number, EidosFileRow>())
  const rowMutationRevisionRef = useRef(new Map<number, number>())
  const pendingRowCreatesRef = useRef(
    new Map<string, Promise<EidosFileRowMutationResult>>()
  )
  // Keep outstanding creates protected even if their overlay closes or a
  // scope change clears the optimistic-row lookup before the write settles.
  const [pendingRowCreateCount, setPendingRowCreateCount] = useState(0)
  const rowIdAliasesRef = useRef(new Map<string, string>())
  // Newly appended rows are pinned to their creation index for the duration
  // of their edit session so a sort/filter revalidation never yanks the row
  // out from under its open editor (Notion/Airtable draft-row behavior).
  const draftRowPinsRef = useRef(new Map<number, { rowId: string }>())
  const deferredRefreshRef = useRef(false)
  const [draftRowsMayReposition, setDraftRowsMayReposition] = useState(false)
  const [pendingDraftFollow, setPendingDraftFollow] = useState<{
    rowId: string
    columnIndex: number
    previousIndex: number
  } | null>(null)
  const explicitDraftLeaveRef = useRef(false)
  const followInteractionRevisionRef = useRef(0)
  const gridSelectionRef = useRef<GridSelection | null>(null)
  const lastActiveGridCellRef = useRef<Item | null>(null)
  const loadedPagesRef = useRef(new Set<number>())
  const loadingPagesRef = useRef(new Map<number, number>())
  const pageAccessRef = useRef(new Map<number, number>())
  const pageAccessClockRef = useRef(0)
  const visiblePagesRef = useRef(new Set<number>())
  const latestPageRequestRef = useRef<EidosFileGridPageRequest | null>(null)
  const pageLoadRunnerActiveRef = useRef(false)
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pageRequestTimeRef = useRef(0)
  const prefetchReadStateRef = useRef({
    measured: false,
    paused: false,
    fastReads: 0,
  })
  const loadPageIndexRef = useRef<(pageIndex: number) => Promise<boolean>>(
    async () => false
  )
  const historyRowsRef = useRef<ReadonlySet<number>>(new Set())
  const generationRef = useRef(0)
  const dataScopeRef = useRef<string | null>(null)
  const thumbnailScopeRef = useRef<string | null>(null)
  const thumbnailReloadTokenRef = useRef(reloadToken)
  const tableRowCountRef = useRef(table.rowCount)
  const onErrorRef = useRef(onError)
  const onRowCountChangeRef = useRef(onRowCountChange)
  const onSelectedRowsChangeRef = useRef(onSelectedRowsChange)
  tableRowCountRef.current = table.rowCount
  onErrorRef.current = onError

  const openUrl = useCallback(
    (uri: string) => {
      if (!activateUrl || !eidosFileUrlIsActivatable(uri)) return
      try {
        void Promise.resolve(activateUrl(uri)).catch((error) =>
          onErrorRef.current?.(error)
        )
      } catch (error) {
        onErrorRef.current?.(error)
      }
    },
    [activateUrl]
  )
  onRowCountChangeRef.current = onRowCountChange
  onSelectedRowsChangeRef.current = onSelectedRowsChange
  const [cacheRevision, setCacheRevision] = useState(0)
  const [refreshToken, setRefreshToken] = useState(0)
  const [rowCount, setRowCount] = useState(table.rowCount)
  const rowCountRef = useRef(rowCount)
  rowCountRef.current = rowCount
  const [fieldMenu, setFieldMenu] = useState<EidosFileFieldMenuState | null>(
    null
  )
  const [cellMenu, setCellMenu] = useState<EidosFileCellMenuState | null>(null)
  const cellMenuRestoreFocusRef = useRef(false)
  const [inspectedRowIndex, setInspectedRowIndex] = useState<number | null>(
    null
  )
  const inspectedRowIndexRef = useRef<number | null>(null)
  const [detachedInspectorRow, setDetachedInspectorRow] =
    useState<EidosFileRow | null>(null)
  const [localInspectorId, setLocalInspectorId] = useState<string | null>(null)
  const inspectorSnapshotRef = useRef<EidosFileRow | null>(null)
  const inspectorSelectionGenerationRef = useRef(0)
  const recordOwnerRef = useRef({
    source: recordScope,
    tableId: table.table.id,
    epoch: 0,
  })
  const snapshotOwnerEpochRef = useRef(0)
  const recordCacheEligibleRef = useRef(true)
  const [inspectorReadPending, setInspectorReadPending] = useState(false)
  const [inspectorReadError, setInspectorReadError] = useState<string | null>(
    null
  )
  const [inspectorRetry, setInspectorRetry] = useState(0)
  const inspectionRequestRef = useRef<{
    epoch: number
    id: string
    generation: number
    query: string | typeof locateRow
    load: typeof loadInspectorRow
    reload: number
    retry: number
  } | null>(null)
  useEffect(
    () => () => {
      inspectionRequestRef.current = null
    },
    []
  )
  const failedInspectionRequestRef =
    useRef<typeof inspectionRequestRef.current>(null)
  const unavailableInspectionRef = useRef<{
    epoch: number
    id: string
    reload: number
  } | null>(null)
  if (
    recordOwnerRef.current.source !== recordScope ||
    recordOwnerRef.current.tableId !== table.table.id
  ) {
    recordOwnerRef.current = {
      source: recordScope,
      tableId: table.table.id,
      epoch: recordOwnerRef.current.epoch + 1,
    }
    inspectorSelectionGenerationRef.current += 1
    inspectorSnapshotRef.current = null
    recordCacheEligibleRef.current = false
    unavailableInspectionRef.current = null
  }
  const scopedInspectorSnapshot =
    snapshotOwnerEpochRef.current === recordOwnerRef.current.epoch
      ? detachedInspectorRow
      : null
  const retainInspectorRow = useCallback((row: EidosFileRow | null) => {
    if (inspectorSnapshotRef.current?._id !== row?._id)
      inspectorSelectionGenerationRef.current += 1
    inspectorSnapshotRef.current = row
    snapshotOwnerEpochRef.current = recordOwnerRef.current.epoch
    setDetachedInspectorRow(row)
  }, [])
  const selectInspectedRowIndex = useCallback(
    (index: number | null) => {
      inspectionRequestRef.current = null
      failedInspectionRequestRef.current = null
      const row = index === null ? null : (rowsRef.current.get(index) ?? null)
      setLocalInspectorId(row ? String(row._id) : null)
      if (row && !recordCacheEligibleRef.current) {
        setInspectedRowIndex(null)
        retainInspectorRow(null)
        setInspectorReadPending(true)
      } else {
        setInspectedRowIndex(index)
        retainInspectorRow(row)
        setInspectorReadPending(false)
      }
      setInspectorReadError(null)
      unavailableInspectionRef.current = null
    },
    [retainInspectorRow]
  )
  const inspectionErrorRef = useRef(onError)
  inspectionErrorRef.current = onError
  const availableFields = useMemo(
    () => orderedEidosFileFields(table.fields, view),
    [table.fields, view?.hiddenFields, view?.orderMap]
  )
  const rowHistorySchemaKey = useMemo(
    () =>
      JSON.stringify({
        table: {
          id: table.table.id,
          name: table.table.name,
          physicalName: table.table.physicalName,
          rawTableName: table.table.rawTableName,
        },
        fields: table.fields,
      }),
    [table.fields, table.table]
  )
  const [fields, setFields] = useState(availableFields)
  const newRecordTargetColumn = Math.max(
    0,
    fields.findIndex((field) => field.isRecordLabel === true)
  )
  const [widths, setWidths] = useState<Record<string, number>>(() =>
    viewWidths(view)
  )
  const [hasHorizontalScroll, setHasHorizontalScroll] = useState(false)
  const [horizontalScrollbarHeight, setHorizontalScrollbarHeight] = useState(0)
  const [columnStatResults, setColumnStatResults] = useState<
    Record<string, EidosFileColumnStatResult>
  >({})
  const [columnStatRevision, setColumnStatRevision] = useState(0)
  const columnStatGenerationRef = useRef(0)
  const mutationInFlightRef = useRef(false)
  const queuedMutationsRef = useRef<EidosFileGridMutation[]>([])
  const runGridMutationRef = useRef<
    (mutation: EidosFileGridMutation) => Promise<void>
  >(async () => undefined)
  const [mutationInFlight, setMutationInFlight] = useState(false)
  const failedMutationRef = useRef<EidosFileGridFailedMutation | null>(null)
  const [failedMutation, setFailedMutation] =
    useState<EidosFileGridFailedMutation | null>(null)
  const rowCommandInFlightRef = useRef(false)
  const [rowCommandInFlight, setRowCommandInFlight] = useState(false)
  useEidosFilePendingEdit(
    mutationInFlight ||
      failedMutation !== null ||
      rowCommandInFlight ||
      pendingRowCreateCount > 0
  )
  const beginRowCommand = useCallback(() => {
    if (rowCommandInFlightRef.current) return false
    rowCommandInFlightRef.current = true
    setRowCommandInFlight(true)
    return true
  }, [])
  const endRowCommand = useCallback(() => {
    rowCommandInFlightRef.current = false
    setRowCommandInFlight(false)
  }, [])
  const updateFailedMutation = useCallback(
    (next: EidosFileGridFailedMutation | null) => {
      failedMutationRef.current = next
      setFailedMutation(next)
    },
    []
  )
  const gridReadOnly = disabled || failedMutation !== null
  const gridWriteLocked = gridReadOnly || rowCommandInFlight
  const canInsertRow =
    interactionMode !== "mobile" &&
    (table.table.settings?.capabilities as Record<string, unknown> | undefined)
      ?.insert !== false &&
    Boolean(onAddRow)
  const canDeleteRow =
    (table.table.settings?.capabilities as Record<string, unknown> | undefined)
      ?.delete !== false
  const canAlterSchema =
    (table.table.settings?.capabilities as Record<string, unknown> | undefined)
      ?.alterSchema !== false
  const rangeWrites = useContext(GridRangeWrites)
  const [rangeDialog, setRangeDialog] = useState<
    | {
        kind: "paste"
        fields: GridPaste["newFields"]
        samples: string[][]
        rowTotal: number
        apply: () => Promise<void>
      }
    | {
        kind: "edit"
        field: EidosFileFieldInfo
        rows: EidosFileRow[]
        point: EidosFileCellMenuState["point"]
      }
    | null
  >(null)
  const rangeCancel = useRef<HTMLButtonElement>(null)
  const [rangeError, setRangeError] = useState("")
  const [pastePreview, setPastePreview] = useState<{
    start: number
    firstNew: number
    column: number
    values: GridPaste["values"]
  } | null>(null)
  const previewSettledAt = useRef<number | null>(null)
  const pastedFields = useRef<GridPaste["newFields"]>([])
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const doc = container.ownerDocument
    const inGrid = () =>
      doc.activeElement instanceof Element &&
      container.contains(doc.activeElement) &&
      !!doc.activeElement.closest("canvas,.dvn-scroller")
    const copy = (event: ClipboardEvent) => {
      if (!inGrid() || !event.clipboardData) return
      const selection = gridSelectionRef.current
      if (!selection) return
      const range = selection.current?.range
      const columns = range
        ? fields.slice(range.x, range.x + range.width)
        : selection.rows.length
          ? fields
          : Array.from(selection.columns)
              .map((index) => fields[index]!)
              .filter(Boolean)
      if (columns.length)
        event.clipboardData.setData(
          GRID_FIELD_CLIPBOARD,
          JSON.stringify(columns.map(clipboardField))
        )
    }
    const paste = (event: ClipboardEvent) => {
      pastedFields.current = inGrid()
        ? readClipboardFields(
            event.clipboardData?.getData(GRID_FIELD_CLIPBOARD) ?? ""
          )
        : []
    }
    for (const name of ["copy", "cut"])
      doc.addEventListener(name, copy as EventListener, true)
    doc.addEventListener("paste", paste, true)
    return () => {
      for (const name of ["copy", "cut"])
        doc.removeEventListener(name, copy as EventListener, true)
      doc.removeEventListener("paste", paste, true)
    }
  }, [fields])
  const rangeScope = useMemo(
    () => ({}),
    [table.table.id, recordScope, view?.id, historyScopeKey]
  )
  const activeRangeScope = useRef(rangeScope)
  useLayoutEffect(() => {
    activeRangeScope.current = rangeScope
    setRangeDialog(null)
    setRangeError("")
    setPastePreview(null)
    previewSettledAt.current = null
    return () => {
      activeRangeScope.current = {}
    }
  }, [rangeScope])
  const runRangeCommand = async (
    operation: () => Promise<void>,
    refresh = true
  ) => {
    if (gridWriteLocked || !beginRowCommand()) return
    setRangeError("")
    try {
      await operation()
    } catch (error) {
      if (activeRangeScope.current === rangeScope) {
        setPastePreview(null)
        setRangeError(error instanceof Error ? error.message : String(error))
        onErrorRef.current?.(error)
      }
    } finally {
      endRowCommand()
      if (refresh && activeRangeScope.current === rangeScope) {
        setRefreshToken((token) => token + 1)
        refreshColumnStats()
      }
    }
  }
  const captureRows = (ranges: EidosFileRowRange[]) =>
    captureGridRows(ranges, new Map(rowsRef.current), loadPage)
  const onGridPaste: NonNullable<
    Exclude<DataEditorProps["onPaste"], boolean>
  > = ([column, start], values) => {
    const copied = pastedFields.current
    pastedFields.current = []
    if (gridWriteLocked) return false
    const targetFields = fields.slice(column)
    const extraFields = values.reduce(
      (count, row) => Math.max(count, row.length - targetFields.length),
      0
    )
    const extraRows = start + values.length > rowCount
    if (!rangeWrites || (!extraRows && !extraFields)) return true
    if ((extraRows && !canInsertRow) || (extraFields && !canAlterSchema)) {
      setRangeError(
        t(
          "This table does not allow the rows or fields required for this paste."
        )
      )
      return false
    }
    if (
      mutationInFlight ||
      pendingRowCreateCount ||
      rowCommandInFlightRef.current
    )
      return false
    void runRangeCommand(async () => {
      const preview = () => {
        previewSettledAt.current = null
        setPastePreview({ start, firstNew: rowCount, column, values })
      }
      if (extraRows && !extraFields) preview()
      const existing = await captureRows([
        {
          startIndex: start,
          endIndex: Math.min(rowCount, start + values.length),
        },
      ])
      if (activeRangeScope.current !== rangeScope) return
      const newFields = planPasteFields(
        values,
        targetFields.length,
        extraFields,
        copied,
        table.fields.map((field) => field.name),
        (index) => t("Field {index}", { index })
      )
      const apply = async () => {
        if (extraRows && extraFields) preview()
        try {
          await rangeWrites.paste({
            fields: targetFields,
            newFields,
            appendFieldIndex: fields.length,
            values,
            existing,
          })
          if (extraRows && activeRangeScope.current === rangeScope)
            previewSettledAt.current = generationRef.current
        } catch (error) {
          if (activeRangeScope.current === rangeScope) setPastePreview(null)
          throw error
        }
      }
      if (extraFields)
        setRangeDialog({
          kind: "paste",
          fields: newFields,
          samples: values.slice(0, 3).map((row) => {
            const boundary = targetFields.at(-1)
            const context = fields.length
              ? [
                  boundary && isEidosFileFieldWritable(boundary)
                    ? (row[targetFields.length - 1] ?? "")
                    : "…",
                ]
              : []
            return [...context, ...row.slice(targetFields.length)]
          }),
          rowTotal: values.length,
          apply,
        })
      else await apply()
    }, extraFields === 0)
    return false
  }
  const freezeColumns = allowFrozenColumns
    ? eidosFileViewFreezeColumns(view, fields.length)
    : 0
  const showVerticalLines = view?.properties?.showVerticalLines !== false
  const indexedInspectorRow =
    inspectedRowIndex === null
      ? undefined
      : rowsRef.current.get(inspectedRowIndex)
  const visibleInspectorIndex =
    recordCacheEligibleRef.current &&
    indexedInspectorRow &&
    indexedInspectorRow._id === scopedInspectorSnapshot?._id
      ? inspectedRowIndex
      : null
  // A row position can change under filter/sort revalidation. Keep the selected
  // record and its identity together until that ID is ready at its next position.
  const inspectedRow =
    visibleInspectorIndex === null
      ? (scopedInspectorSnapshot ?? undefined)
      : indexedInspectorRow
  inspectedRowIndexRef.current = visibleInspectorIndex
  const navigateInspectedRow = useCallback(
    async (offset: -1 | 1) => {
      const currentIndex = inspectedRowIndexRef.current
      if (currentIndex === null) return
      const ownerEpoch = recordOwnerRef.current.epoch
      const selectionGeneration = inspectorSelectionGenerationRef.current
      const targetIndex = currentIndex + offset
      if (targetIndex < 0 || targetIndex >= rowCountRef.current) return
      if (!rowsRef.current.has(targetIndex)) {
        const loaded = await loadPageIndexRef.current(
          Math.floor(targetIndex / PAGE_SIZE)
        )
        if (
          !loaded ||
          recordOwnerRef.current.epoch !== ownerEpoch ||
          inspectorSelectionGenerationRef.current !== selectionGeneration ||
          inspectedRowIndexRef.current !== currentIndex ||
          !rowsRef.current.has(targetIndex)
        ) {
          return
        }
      }
      selectInspectedRowIndex(targetIndex)
      const row = rowsRef.current.get(targetIndex)
      if (row?._id != null) onInspectedRowChange?.(String(row._id))
    },
    [onInspectedRowChange, selectInspectedRowIndex]
  )

  const detachedReadRef = useRef<{
    epoch: number
    id: string
    reload: number
    query: string | typeof locateRow
    load: typeof loadInspectorRow
  } | null>(null)
  const inspectionChangeRef = useRef(onInspectedRowChange)
  inspectionChangeRef.current = onInspectedRowChange
  const inspectionQueryKey = historyScopeKey ?? locateRow
  useEffect(() => {
    if (dataScopeRef.current !== `${table.table.id}:${view?.id ?? "default"}`)
      return
    const selectedId =
      inspectedRowId === undefined ? localInspectorId : inspectedRowId
    if (selectedId === null) {
      if (inspectedRowIndex !== null || detachedInspectorRow)
        selectInspectedRowIndex(null)
      return
    }
    const epoch = recordOwnerRef.current.epoch
    const unavailable = unavailableInspectionRef.current
    if (
      unavailable?.epoch === epoch &&
      unavailable.id === selectedId &&
      unavailable.reload === reloadToken
    )
      return
    if (
      !recordCacheEligibleRef.current &&
      scopedInspectorSnapshot &&
      String(scopedInspectorSnapshot._id) === selectedId
    ) {
      for (const [index, row] of rowsRef.current) {
        if (
          row._id === scopedInspectorSnapshot._id &&
          Object.keys(scopedInspectorSnapshot).every(
            (key) =>
              Object.hasOwn(row, key) &&
              Object.is(row[key], scopedInspectorSnapshot[key])
          )
        ) {
          recordCacheEligibleRef.current = true
          selectInspectedRowIndex(index)
          return
        }
      }
    }
    if (recordCacheEligibleRef.current) {
      for (const [index, row] of rowsRef.current) {
        if (String(row._id) === selectedId) {
          selectInspectedRowIndex(index)
          return
        }
      }
    }
    const detachedRead = detachedReadRef.current
    if (!locateRow && !loadInspectorRow && !scopedInspectorSnapshot) return
    if (
      scopedInspectorSnapshot &&
      inspectedRowIndex === null &&
      String(scopedInspectorSnapshot._id) === selectedId &&
      detachedRead?.epoch === epoch &&
      detachedRead.id === selectedId &&
      detachedRead.reload === reloadToken &&
      detachedRead.query === inspectionQueryKey &&
      detachedRead.load === loadInspectorRow
    )
      return
    const selectionGeneration = inspectorSelectionGenerationRef.current
    if (
      [inspectionRequestRef.current, failedInspectionRequestRef.current].some(
        (previousRequest) =>
          previousRequest?.epoch === epoch &&
          previousRequest.id === selectedId &&
          previousRequest.generation === selectionGeneration &&
          previousRequest.query === inspectionQueryKey &&
          previousRequest.load === loadInspectorRow &&
          previousRequest.reload === reloadToken &&
          previousRequest.retry === inspectorRetry
      )
    )
      return
    const request = {
      epoch,
      id: selectedId,
      generation: selectionGeneration,
      query: inspectionQueryKey,
      load: loadInspectorRow,
      reload: reloadToken,
      retry: inspectorRetry,
    }
    inspectionRequestRef.current = request
    const isCurrent = () =>
      inspectionRequestRef.current === request &&
      recordOwnerRef.current.epoch === epoch &&
      inspectorSelectionGenerationRef.current === selectionGeneration
    let unavailableRecord = false
    setInspectorReadPending(true)
    setInspectorReadError(null)
    const loadDetached = async () => {
      if (!loadInspectorRow) {
        unavailableRecord = true
        throw new Error(
          "This record is no longer available in the current view."
        )
      }
      const row = await loadInspectorRow(selectedId)
      if (!isCurrent()) return
      if (!row) {
        unavailableRecord = true
        throw new Error("This record is no longer available.")
      }
      if (String(row._id) !== selectedId)
        throw new Error("Unable to load the requested record.")
      setInspectedRowIndex(null)
      setLocalInspectorId(selectedId)
      setInspectorReadPending(false)
      inspectionRequestRef.current = null
      detachedReadRef.current = {
        epoch,
        id: selectedId,
        reload: reloadToken,
        query: inspectionQueryKey,
        load: loadInspectorRow,
      }
      retainInspectorRow(row)
    }
    void (async () => {
      // Cache positions from an earlier source cannot establish this record's identity.
      if (!recordCacheEligibleRef.current || !locateRow) return loadDetached()
      const index = await locateRow(selectedId)
      if (!isCurrent()) return
      if (index === null) return loadDetached()
      const loaded = await loadPageIndexRef.current(
        Math.floor(index / PAGE_SIZE)
      )
      if (!isCurrent()) return
      if (loaded && !loadedPagesRef.current.has(Math.floor(index / PAGE_SIZE)))
        return
      if (loaded && String(rowsRef.current.get(index)?._id) === selectedId)
        selectInspectedRowIndex(index)
      else await loadDetached()
    })()
      .catch((error) => {
        if (!isCurrent()) return
        if (unavailableRecord) {
          selectInspectedRowIndex(null)
          unavailableInspectionRef.current = {
            epoch,
            id: selectedId,
            reload: reloadToken,
          }
          inspectionChangeRef.current?.(null)
        } else {
          failedInspectionRequestRef.current = request
          setInspectorReadError(
            error instanceof Error
              ? error.message
              : "Unable to load record details"
          )
        }
        inspectionErrorRef.current?.(error)
      })
      .finally(() => {
        if (isCurrent()) {
          inspectionRequestRef.current = null
          setInspectorReadPending(false)
        }
      })
  }, [
    inspectedRowId,
    locateRow,
    loadInspectorRow,
    cacheRevision,
    detachedInspectorRow,
    scopedInspectorSnapshot,
    inspectedRowIndex,
    retainInspectorRow,
    selectInspectedRowIndex,
    recordScope,
    table.table.id,
    reloadToken,
    inspectorRetry,
    localInspectorId,
    view?.id,
    inspectionQueryKey,
  ])

  const touchPage = useCallback((pageIndex: number) => {
    pageAccessClockRef.current += 1
    pageAccessRef.current.set(pageIndex, pageAccessClockRef.current)
  }, [])

  const prunePageCache = useCallback((): boolean => {
    if (
      mutationInFlightRef.current ||
      failedMutationRef.current ||
      queuedMutationsRef.current.length > 0
    ) {
      return false
    }

    const protectedPages = new Set(visiblePagesRef.current)
    const inspectedIndex = inspectedRowIndexRef.current
    if (inspectedIndex !== null) {
      protectedPages.add(Math.floor(inspectedIndex / PAGE_SIZE))
    }
    for (const rowIndex of historyRowsRef.current) {
      protectedPages.add(Math.floor(rowIndex / PAGE_SIZE))
    }
    for (const pinnedIndex of draftRowPinsRef.current.keys()) {
      protectedPages.add(Math.floor(pinnedIndex / PAGE_SIZE))
    }

    const candidates = [...loadedPagesRef.current]
      .filter((pageIndex) => !protectedPages.has(pageIndex))
      .sort(
        (left, right) =>
          (pageAccessRef.current.get(left) ?? 0) -
          (pageAccessRef.current.get(right) ?? 0)
      )
    let changed = false
    while (
      loadedPagesRef.current.size > MAX_CACHED_PAGES &&
      candidates.length > 0
    ) {
      const pageIndex = candidates.shift()
      if (pageIndex === undefined) break
      loadedPagesRef.current.delete(pageIndex)
      pageAccessRef.current.delete(pageIndex)
      const start = pageIndex * PAGE_SIZE
      for (let rowIndex = start; rowIndex < start + PAGE_SIZE; rowIndex += 1) {
        rowsRef.current.delete(rowIndex)
        rowMutationRevisionRef.current.delete(rowIndex)
      }
      changed = true
    }
    return changed
  }, [])

  /**
   * Releases draft-row pins whose edit session has ended: the insert and all
   * cell saves have settled and the selection no longer covers the row. Once
   * the last pin is released, any revalidation deferred for the draft is
   * applied so the row lands at its truthful sort/filter position.
   */
  const releaseDraftRowPins = useCallback(
    (selection: GridSelection | null) => {
      const pins = draftRowPinsRef.current
      if (pins.size === 0) return
      let releasedRowId: string | undefined
      let releasedIndex: number | undefined
      for (const [index, pin] of [...pins]) {
        if (pendingRowCreatesRef.current.has(pin.rowId)) continue
        if (rowMutationRevisionRef.current.has(index)) continue
        if (selectionCoversRowIndex(selection, index)) continue
        releasedRowId = canonicalEidosFileRowId(
          pin.rowId,
          rowIdAliasesRef.current
        )
        releasedIndex = index
        pins.delete(index)
      }
      if (pins.size !== 0) return
      const follow =
        releasedRowId &&
        releasedIndex !== undefined &&
        locateRow &&
        !explicitDraftLeaveRef.current
          ? {
              rowId: releasedRowId,
              columnIndex: newRecordTargetColumn,
              previousIndex: releasedIndex,
            }
          : null
      setPendingDraftFollow(follow)
      const hadDeferredRefresh = deferredRefreshRef.current
      if (hadDeferredRefresh) {
        deferredRefreshRef.current = false
        setDraftRowsMayReposition(false)
      }
      // Always revalidate a released draft before locating it. This also
      // covers a fast Enter/Tab that ends editing before the host's mutation
      // refresh has rendered; if the row did not move, the follow is a no-op.
      if (hadDeferredRefresh || follow) {
        setRefreshToken((token) => token + 1)
      }
    },
    [locateRow, newRecordTargetColumn]
  )

  const loadPageIndex = useCallback(
    async (pageIndex: number) => {
      if (pageIndex < 0) return false
      if (loadingPagesRef.current.has(pageIndex)) return true
      if (loadedPagesRef.current.has(pageIndex)) {
        touchPage(pageIndex)
        return true
      }
      const generation = generationRef.current
      loadingPagesRef.current.set(pageIndex, generation)
      const started = performance.now()
      try {
        const page = await loadPage(pageIndex * PAGE_SIZE, PAGE_SIZE)
        if (generation !== generationRef.current) return false
        const prefetch = prefetchReadStateRef.current
        prefetch.measured = true
        if (performance.now() - started > PAGE_PREFETCH_READ_BUDGET_MS) {
          prefetch.paused = true
          prefetch.fastReads = 0
        } else if (prefetch.paused) {
          // A single warm page must not reopen speculation on an expensive
          // source. Only consecutive successful reads restore the budget.
          prefetch.fastReads += 1
          if (prefetch.fastReads >= PAGE_PREFETCH_RECOVERY_READS)
            prefetch.paused = false
        }
        const pinnedRows = new Map<string, number>()
        for (const [pinnedIndex, pin] of draftRowPinsRef.current) {
          const rowId = canonicalEidosFileRowId(
            pin.rowId,
            rowIdAliasesRef.current
          )
          if (rowId !== undefined) pinnedRows.set(rowId, pinnedIndex)
        }
        const relocatesPinnedDraft = page.rows.some((row, index) => {
          const rowId = canonicalEidosFileRowId(
            eidosFileRowIdentity(row),
            rowIdAliasesRef.current
          )
          if (rowId === undefined) return false
          const pinnedIndex = pinnedRows.get(rowId)
          return (
            pinnedIndex !== undefined && pinnedIndex !== page.offset + index
          )
        })
        if (relocatesPinnedDraft) {
          // Applying only this page would either duplicate the draft at its
          // truthful sorted position or leave a hole after filtering it out.
          // Keep the current coherent snapshot and refresh once editing ends.
          deferredRefreshRef.current = true
          setDraftRowsMayReposition(true)
          return false
        }
        page.rows.forEach((row, index) => {
          const rowIndex = page.offset + index
          // A refetched page may have been read before a pending optimistic
          // edit landed. Never clobber such rows: an open editor would reset
          // to the stale value mid-typing, and the mutation result reapplies
          // the authoritative row once the save completes.
          if (!rowMutationRevisionRef.current.has(rowIndex)) {
            // Draft rows stay pinned at their creation index until their edit
            // session ends, even when the refetch sorts them elsewhere.
            if (!draftRowPinsRef.current.has(rowIndex)) {
              rowsRef.current.set(rowIndex, row)
            }
          }
        })
        for (const rowIndex of [...rowsRef.current.keys()]) {
          // Drop cached rows beyond the authoritative total (deleted or
          // filtered out) so a stale entry can never be edited by accident.
          // Pinned draft rows survive: a filter must not hide a row whose
          // editor is still open.
          if (
            rowIndex >= page.total &&
            !rowMutationRevisionRef.current.has(rowIndex) &&
            !draftRowPinsRef.current.has(rowIndex)
          ) {
            rowsRef.current.delete(rowIndex)
          }
        }
        loadedPagesRef.current.add(pageIndex)
        touchPage(pageIndex)
        prunePageCache()
        const nextRowCount = Math.max(
          page.total,
          draftRowPinLimit(draftRowPinsRef.current)
        )
        setRowCount(nextRowCount)
        if (
          previewSettledAt.current !== null &&
          generation > previewSettledAt.current
        ) {
          previewSettledAt.current = null
          setPastePreview(null)
        }
        onRowCountChangeRef.current?.(nextRowCount)
        setCacheRevision((current) => current + 1)
        return true
      } catch (error) {
        if (generation === generationRef.current) {
          prefetchReadStateRef.current.paused = true
          prefetchReadStateRef.current.fastReads = 0
          if (
            previewSettledAt.current !== null &&
            generation > previewSettledAt.current
          ) {
            previewSettledAt.current = null
            setPastePreview(null)
          }
          onErrorRef.current?.(error)
        }
        return false
      } finally {
        if (loadingPagesRef.current.get(pageIndex) === generation) {
          loadingPagesRef.current.delete(pageIndex)
        }
      }
    },
    [loadPage, prunePageCache, touchPage]
  )
  loadPageIndexRef.current = loadPageIndex

  const scheduleLatestPageRequest = useCallback(
    (request: EidosFileGridPageRequest) => {
      latestPageRequestRef.current = request
      pageRequestTimeRef.current = performance.now()
      if (prefetchTimerRef.current !== null) {
        clearTimeout(prefetchTimerRef.current)
        prefetchTimerRef.current = null
      }
      const run = () => {
        if (pageLoadRunnerActiveRef.current) return

        pageLoadRunnerActiveRef.current = true
        void (async () => {
          try {
            while (latestPageRequestRef.current) {
              const latest = latestPageRequestRef.current
              const missing = (candidate: number) =>
                !loadedPagesRef.current.has(candidate) &&
                !loadingPagesRef.current.has(candidate)
              let pageIndex = latest.visiblePages.find(missing)
              if (pageIndex === undefined) {
                const prefetch = prefetchReadStateRef.current
                const neighbor = latest.prefetchPages.find(missing)
                if (
                  !prefetch.measured ||
                  prefetch.paused ||
                  neighbor === undefined
                ) {
                  latestPageRequestRef.current = null
                  continue
                }
                // Only neighbors wait. Required visible pages always start as
                // soon as the existing in-flight read settles. That synchronous
                // host read cannot be safely preempted from the Grid.
                const remaining =
                  PAGE_PREFETCH_SETTLE_MS -
                  (performance.now() - pageRequestTimeRef.current)
                if (remaining > 0) {
                  prefetchTimerRef.current = setTimeout(() => {
                    prefetchTimerRef.current = null
                    run()
                  }, remaining)
                  break
                }
                pageIndex = neighbor
              }

              const loaded = await loadPageIndexRef.current(pageIndex)
              if (!loaded && latestPageRequestRef.current === latest) {
                latestPageRequestRef.current = null
              }
            }
          } finally {
            pageLoadRunnerActiveRef.current = false
          }
        })()
      }
      run()
    },
    []
  )

  useEffect(
    () => () => {
      latestPageRequestRef.current = null
      if (prefetchTimerRef.current !== null)
        clearTimeout(prefetchTimerRef.current)
    },
    []
  )

  useEffect(() => {
    const scope = `${table.table.id}:${view?.id ?? "default"}`
    const thumbnailScope = `${scope}:${reloadToken}`
    const preserveData = dataScopeRef.current === scope
    if (preserveData && draftRowPinsRef.current.size > 0) {
      // A draft row is pinned at the bottom with its edit session open.
      // Defer the revalidation so the sorted/filtered snapshot cannot move or
      // hide the row mid-edit; the refresh is applied once the session ends.
      deferredRefreshRef.current = true
      setDraftRowsMayReposition(true)
      return
    }
    deferredRefreshRef.current = false
    setDraftRowsMayReposition(false)
    const pagesToRefresh = preserveData
      ? new Set([0, ...visiblePagesRef.current])
      : new Set([0])
    dataScopeRef.current = scope
    if (thumbnailScopeRef.current !== thumbnailScope) {
      thumbnailScopeRef.current = thumbnailScope
      if (thumbnailReloadTokenRef.current !== reloadToken) {
        thumbnailReloadTokenRef.current = reloadToken
        if (assetSession?.thumbnailRevision === undefined)
          attachmentSourceCache?.clear()
      }
      attachmentThumbnails.clear()
      urlImageThumbnails.clear()
    }
    generationRef.current += 1
    prefetchReadStateRef.current = {
      measured: false,
      paused: false,
      fastReads: 0,
    }
    loadedPagesRef.current.clear()
    loadingPagesRef.current.clear()
    pageAccessRef.current.clear()
    pageAccessClockRef.current = 0
    latestPageRequestRef.current = null
    if (!preserveData) {
      rowsRef.current.clear()
      rowMutationRevisionRef.current.clear()
      pendingRowCreatesRef.current.clear()
      rowIdAliasesRef.current.clear()
      draftRowPinsRef.current.clear()
      visiblePagesRef.current.clear()
      historyRowsRef.current = new Set()
      mutationInFlightRef.current = false
      queuedMutationsRef.current = []
      setMutationInFlight(false)
      updateFailedMutation(null)
      setRowCount(tableRowCountRef.current)
      onSelectedRowsChangeRef.current?.([])
      setFieldMenu(null)
      setCellMenu(null)
      selectInspectedRowIndex(null)
    }
    onRowCountChangeRef.current?.(null)
    setCacheRevision((current) => current + 1)
    scheduleLatestPageRequest({
      visiblePages: [...pagesToRefresh],
      prefetchPages: [],
    })
  }, [
    attachmentSourceCache,
    attachmentThumbnails,
    loadPageIndex,
    refreshToken,
    reloadToken,
    scheduleLatestPageRequest,
    selectInspectedRowIndex,
    table.table.id,
    updateFailedMutation,
    urlImageThumbnails,
    view?.id,
  ])

  useEffect(() => {
    setFields((current) =>
      sameFields(current, availableFields) ? current : availableFields
    )
  }, [availableFields])

  useEffect(() => {
    setWidths(viewWidths(view))
  }, [view?.id, view?.properties])

  // Keyboard activation chain: opening a file or switching a view hands
  // focus to the Grid so arrow keys and Grid shortcuts work immediately
  // (e.g. after Quick Open or view tab cycling). Glide mounts its canvas a
  // commit after the editor shell, so focus is retried on animation frames
  // until it lands; a user pointer interaction cancels the retry by moving
  // the focus elsewhere.
  const gridFocusKey = `${table.table.id}:${view?.id ?? "default"}`
  useEffect(() => {
    let cancelled = false
    let attempts = 0
    const initiallyActiveElement = document.activeElement
    const tryFocus = () => {
      if (cancelled) return
      const container = containerRef.current
      if (!container) return
      if (container.contains(document.activeElement)) return
      const active = document.activeElement
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        (attempts > 0 || active !== initiallyActiveElement)
      ) {
        return
      }
      attempts += 1
      gridRef.current?.focus?.()
      if (attempts < 30 && !container.contains(document.activeElement)) {
        requestAnimationFrame(tryFocus)
      }
    }
    requestAnimationFrame(tryFocus)
    return () => {
      cancelled = true
    }
  }, [gridFocusKey])

  useEffect(
    () => () => {
      generationRef.current += 1
      columnStatGenerationRef.current += 1
      latestPageRequestRef.current = null
      attachmentThumbnails.clear()
      urlImageThumbnails.clear()
      if (widthSaveTimerRef.current) clearTimeout(widthSaveTimerRef.current)
    },
    [attachmentThumbnails, urlImageThumbnails]
  )

  const columnStatConfigs = useMemo(
    () => viewColumnStats(view, fields),
    [fields, view?.properties]
  )
  const columnStatConfigKey = JSON.stringify(columnStatConfigs)

  useEffect(() => {
    const generation = ++columnStatGenerationRef.current
    if (!loadColumnStats || columnStatConfigs.length === 0) {
      setColumnStatResults({})
      return
    }
    void Promise.resolve()
      .then(() => loadColumnStats(columnStatConfigs))
      .then((results) => {
        if (generation !== columnStatGenerationRef.current) return
        setColumnStatResults(
          Object.fromEntries(results.map((result) => [result.fieldId, result]))
        )
      })
      .catch((error) => {
        if (generation === columnStatGenerationRef.current) onError?.(error)
      })
    return () => {
      if (generation === columnStatGenerationRef.current) {
        columnStatGenerationRef.current += 1
      }
    }
  }, [
    columnStatConfigKey,
    columnStatRevision,
    loadColumnStats,
    onError,
    reloadToken,
    table.table.id,
  ])

  const refreshColumnStats = useCallback(
    () => setColumnStatRevision((current) => current + 1),
    []
  )

  const columns = useMemo(
    () =>
      fields.map((field) => {
        const column = eidosFileGridColumn(field)
        const fieldId = eidosFileFieldKey(field)
        const baseWidth = columnBaseWidth(column)
        const stat = columnStatResults[fieldId]
        const configured = columnStatConfigs.find(
          (config) => config.fieldId === fieldId
        )
        return {
          ...column,
          // Glide reserves the trailing header area for a separate menu click.
          // On touch the entire header opens the same field sheet.
          ...(interactionMode === "mobile" ? { hasMenu: false } : {}),
          width:
            interactionMode === "mobile" && widths[fieldId] == null
              ? field.isRecordLabel
                ? 108
                : field.type === "select"
                  ? 84
                  : field.type === "text"
                    ? 108
                    : Math.min(144, baseWidth)
              : columnPixelWidth(widths[fieldId], baseWidth),
          ...(stat && configured?.type === stat.type
            ? {
                trailingRowOptions: {
                  hint: columnStatHint(
                    stat,
                    field,
                    displayLocale,
                    interactionMode === "mobile"
                      ? t(eidosFileColumnStatLabel(stat.type))
                      : undefined
                  ),
                  addIcon: EIDOS_FILE_EMPTY_STAT_ICON,
                },
              }
            : {}),
        }
      }),
    [
      columnStatConfigs,
      columnStatResults,
      t,
      displayLocale,
      fields,
      widths,
      interactionMode,
    ]
  )
  const mobileSortHeader = useMemo<DataEditorProps["drawHeader"]>(() => {
    if (interactionMode !== "mobile" || !view?.sorts.length) return
    const priorities = new Map(
      view.sorts.map((sort, index) => [sort.field, index + 1])
    )
    const byColumn = new Map(
      fields.map((field) => [
        field.tableColumnName,
        priorities.get(eidosFileFieldKey(field)),
      ])
    )
    return ({ ctx, column, rect, theme, isSelected }, drawContent) => {
      const rank = column.id && byColumn.get(column.id)
      if (!rank || rect.width < 48) return drawContent()
      const label = String(rank)
      const end = rect.x + rect.width
      const iconWidth = column.icon ? Math.ceil(theme.headerIconSize * 1.3) : 0
      ctx.save()
      ctx.font = theme.headerFontStyle + " " + theme.fontFamily
      const afterTitle =
        rect.x +
        theme.cellHorizontalPadding +
        iconWidth +
        ctx.measureText(column.title).width +
        5
      const x = Math.min(afterTitle, end - 8 - label.length * 7)
      ctx.beginPath()
      ctx.rect(rect.x, rect.y, x - rect.x - 3, rect.height)
      ctx.clip()
      drawContent()
      ctx.restore()
      ctx.save()
      ctx.fillStyle = isSelected ? theme.accentFg : theme.accentColor
      ctx.font = "600 11px " + theme.fontFamily
      ctx.textBaseline = "middle"
      ctx.textAlign = "left"
      ctx.fillText(label, x, rect.y + rect.height / 2)
      ctx.restore()
    }
  }, [interactionMode, view?.sorts, fields])
  const previewColumns = useMemo(() => {
    if (insertColumnIndex === null) return columns
    const visible = [...columns]
    visible.splice(insertColumnIndex, 0, {
      title: "",
      width: 320,
      id: "pending-field",
    })
    return visible
  }, [columns, insertColumnIndex])
  useLayoutEffect(() => {
    if (insertColumnIndex === null) return
    gridRef.current?.scrollTo(insertColumnIndex, 0, "horizontal")
  }, [insertColumnIndex])
  const startInsert = (index: number, fallback: { x: number; y: number }) => {
    const nextField = fields[index]
    const orderedIndex =
      nextField &&
      (view?.orderMap?.[eidosFileFieldKey(nextField)] ??
        table.fields.indexOf(nextField))
    onAddField?.(orderedIndex ?? table.fields.length, {
      columnIndex: index,
      getBoundingClientRect: () => {
        const bounds = gridRef.current?.getBounds?.(index, -1) ?? fallback
        return new DOMRect(bounds.x, bounds.y, 320, 0)
      },
    })
  }
  const gridConfig = useMemo(
    () => ({
      ...defaultConfig,
      ...(interactionMode === "mobile"
        ? { headerIcons: mobileHeaderIcons }
        : {}),
      trailingRowOptions:
        interactionMode === "mobile"
          ? {
              ...defaultConfig.trailingRowOptions,
              hint: "",
              addIcon: EIDOS_FILE_EMPTY_STAT_ICON,
            }
          : canInsertRow
            ? {
                ...defaultConfig.trailingRowOptions,
                hint: t("New"),
              }
            : undefined,
      rowMarkers: showRowMarkers ? defaultConfig.rowMarkers : "none",
      verticalBorder: showVerticalLines,
      ...eidosFileGridScrollbarConfig(
        hasHorizontalScroll,
        horizontalScrollbarHeight
      ),
    }),
    [
      canInsertRow,
      interactionMode,
      hasHorizontalScroll,
      horizontalScrollbarHeight,
      showRowMarkers,
      showVerticalLines,
      t,
    ]
  )

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const measure = () => {
      const scrollInner = container.querySelector<HTMLElement>(".dvn-scroller")
      const next = Boolean(
        scrollInner && scrollInner.scrollWidth > scrollInner.clientWidth
      )
      setHasHorizontalScroll((current) => (current === next ? current : next))
      // Measure the styled scroller, not a body-level probe: mobile hosts use
      // thinner scrollbars, and the surplus height separates the sticky footer.
      setHorizontalScrollbarHeight(
        next && scrollInner
          ? Math.max(0, scrollInner.offsetHeight - scrollInner.clientHeight)
          : 0
      )
    }
    measure()

    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    resizeObserver?.observe(container)
    const scrollInner = container.querySelector<HTMLElement>(".dvn-scroller")
    if (scrollInner) resizeObserver?.observe(scrollInner)

    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(measure)
    mutationObserver?.observe(container, { childList: true, subtree: true })

    return () => {
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
    }
  }, [columns])

  const getCellContent = useCallback<
    NonNullable<DataEditorProps["getCellContent"]>
  >(
    ([columnIndex, rowIndex]) => {
      const field = fields[columnIndex]
      const row = rowsRef.current.get(rowIndex)
      if (
        !row &&
        pastePreview &&
        rowIndex >= pastePreview.firstNew &&
        rowIndex < pastePreview.start + pastePreview.values.length
      ) {
        const data =
          pastePreview.values[rowIndex - pastePreview.start]?.[
            columnIndex - pastePreview.column
          ] ?? ""
        return {
          kind: GridCellKind.Text,
          data,
          displayData: data,
          readonly: true,
          allowOverlay: false,
        }
      }
      if (!field || !row) {
        return {
          kind: GridCellKind.Loading,
          allowOverlay: false,
          skeletonWidth: 96,
          skeletonWidthVariability: 32,
          skeletonHeight: 10,
        }
      }
      if (field.valueStatus === "unsupported-formula") {
        const message = t("Requires a newer Eidos version")
        return {
          kind: GridCellKind.Text,
          data: message,
          displayData: message,
          readonly: true,
          allowOverlay: false,
        }
      }
      let cell = eidosFileValueToGridCell(
        field,
        row[field.tableColumnName],
        gridWriteLocked || !isEidosFileFieldWritable(field),
        row,
        t("Unavailable record"),
        view?.properties?.textWrapping === true,
        timeZone,
        codeFontFamily,
        calendarTimeZoneData,
        displayLocale,
        interactionMode === "mobile" ? locale : undefined
      )
      if (
        interactionMode !== "mobile" &&
        cell.allowOverlay &&
        "readonly" in cell &&
        !cell.readonly &&
        (field.type === "text" ||
          field.type === "integer" ||
          field.type === "number" ||
          field.type === "url")
      ) {
        Object.assign(cell, {
          [scalarField]: field,
          [scalarValue]: row[field.tableColumnName],
        })
      }
      if (
        view?.properties?.textWrapping === true &&
        cell.kind === GridCellKind.Text &&
        cell.allowWrapping === true &&
        cell.displayData.length > 0
      ) {
        const column = columns[columnIndex]
        const textWidth = column
          ? columnBaseWidth(column) - theme.cellHorizontalPadding * 2
          : 0
        if (textWidth > 0) {
          cell = {
            ...cell,
            displayData: wrapEidosFileTextLines({
              text: cell.displayData,
              maxWidth: textWidth,
              font: `${theme.baseFontStyle} ${theme.fontFamily}`,
              fontSize: Number.parseFloat(theme.baseFontStyle) || 13,
              maxLines: viewWrappedLineLimit(view),
            }).join("\n"),
          }
        }
      }
      if (
        cell.kind === GridCellKind.Custom &&
        (cell.data as { kind?: unknown }).kind === "eidos-file-file-cell"
      ) {
        const fileCell = cell as EidosFileAttachmentCell
        return tagGridCellRowIdentity(
          {
            ...fileCell,
            data: {
              ...fileCell.data,
              thumbnails: attachmentThumbnails.prepare(
                fileCell.data.entries,
                columnIndex,
                rowIndex
              ),
              onImport: onImportFiles,
            },
          } as EidosFileAttachmentCell,
          row,
          rowIndex
        )
      }
      if (
        cell.kind === GridCellKind.Custom &&
        (cell.data as { kind?: unknown }).kind === "eidos-file-url-image-cell"
      ) {
        const imageCell = cell as EidosFileUrlImageCell
        return tagGridCellRowIdentity(
          {
            ...imageCell,
            data: {
              ...imageCell.data,
              thumbnail: urlImageThumbnails.prepare(
                imageCell.data.uri,
                columnIndex,
                rowIndex
              ),
            },
          } as EidosFileUrlImageCell,
          row,
          rowIndex
        )
      }
      if (
        cell.kind === GridCellKind.Custom &&
        (cell.data as { kind?: unknown }).kind === "eidos-file-relation-cell"
      ) {
        return tagGridCellRowIdentity(
          {
            ...cell,
            data: {
              ...cell.data,
              onSearch: onSearchRelation
                ? (query: string) => onSearchRelation(field, query)
                : undefined,
            },
          } as EidosFileRelationCell,
          row,
          rowIndex
        )
      }
      if (
        cell.kind === GridCellKind.Custom &&
        ((cell.data as { kind?: unknown }).kind === "select-cell" ||
          (cell.data as { kind?: unknown }).kind === "multi-select-cell")
      ) {
        const allowCreate =
          !gridWriteLocked && canAlterSchema && Boolean(onFieldUpdate)
        return tagGridCellRowIdentity(
          {
            ...cell,
            data: {
              ...cell.data,
              allowCreate,
              onCreateOption: allowCreate
                ? async (
                    options: readonly EidosFileGridSelectOption[],
                    changes?: EidosFileOptionValueChange[],
                    confirmed?: boolean
                  ) => {
                    try {
                      await onFieldUpdate?.(field, {
                        ...(changes
                          ? { optionValueChanges: changes }
                          : {
                              property: {
                                options: selectOptionsProperty(field, options)
                                  .options,
                              },
                            }),
                        ...(confirmed ? { confirmLossy: true } : {}),
                      })
                    } catch (error) {
                      if (
                        !(error instanceof EidosFileSchemaImpactRequiredError)
                      )
                        onError?.(error)
                      throw error
                    }
                  }
                : undefined,
            },
          },
          row,
          rowIndex
        )
      }
      if (
        cell.kind === GridCellKind.Uri &&
        activateUrl &&
        eidosFileUrlIsActivatable(cell.data)
      ) {
        const uri = cell.data
        return tagGridCellRowIdentity(
          {
            ...cell,
            hoverEffect: true,
            onClickUri: (event) => {
              event.preventDefault()
              if (urlActions && (event.metaKey || event.ctrlKey))
                urlActions.openNewTab(uri)
              else openUrl(uri)
            },
          },
          row,
          rowIndex
        )
      }
      return tagGridCellRowIdentity(cell, row, rowIndex)
    },
    [
      attachmentThumbnails,
      activateUrl,
      urlActions,
      canAlterSchema,
      cacheRevision,
      interactionMode,
      columns,
      codeFontFamily,
      pastePreview,
      displayLocale,
      locale,
      fields,
      gridWriteLocked,
      onImportFiles,
      openUrl,
      onFieldUpdate,
      onError,
      onSearchRelation,
      t,
      theme.baseFontStyle,
      theme.cellHorizontalPadding,
      theme.fontFamily,
      timeZone,
      view,
      calendarTimeZoneData,
    ]
  )
  const requestVisiblePages = useCallback(
    (range: Rectangle) => {
      if (rowCount === 0) {
        latestPageRequestRef.current = null
        return
      }
      const maximumPage = Math.ceil(rowCount / PAGE_SIZE) - 1
      const visibleFirstPage = Math.max(
        0,
        Math.min(maximumPage, Math.floor(range.y / PAGE_SIZE))
      )
      const visibleLastPage = Math.max(
        visibleFirstPage,
        Math.min(
          maximumPage,
          Math.floor((range.y + Math.max(0, range.height - 1)) / PAGE_SIZE)
        )
      )
      const firstPage = Math.max(0, visibleFirstPage - PAGE_OVERSCAN)
      const lastPage = Math.min(
        maximumPage,
        Math.floor((range.y + Math.max(0, range.height - 1)) / PAGE_SIZE) +
          PAGE_OVERSCAN
      )
      const centerPage = Math.floor((visibleFirstPage + visibleLastPage) / 2)
      const closestToCenter = (left: number, right: number) =>
        Math.abs(left - centerPage) - Math.abs(right - centerPage) ||
        left - right
      const visiblePages = Array.from(
        { length: visibleLastPage - visibleFirstPage + 1 },
        (_, index) => visibleFirstPage + index
      ).sort(closestToCenter)
      const prefetchPages = Array.from(
        { length: lastPage - firstPage + 1 },
        (_, index) => firstPage + index
      )
        .filter((page) => page < visibleFirstPage || page > visibleLastPage)
        .sort(closestToCenter)
      visiblePagesRef.current = new Set([...visiblePages, ...prefetchPages])
      for (const page of visiblePagesRef.current) {
        touchPage(page)
      }
      scheduleLatestPageRequest({ visiblePages, prefetchPages })
      if (prunePageCache()) {
        setCacheRevision((current) => current + 1)
      }
    },
    [prunePageCache, rowCount, scheduleLatestPageRequest, touchPage]
  )

  const firstVisibleRow = useRef(0)
  const onVisibleRegionChanged = useCallback<
    NonNullable<DataEditorProps["onVisibleRegionChanged"]>
  >(
    (range) => {
      firstVisibleRow.current = range.y
      attachmentThumbnails.retainVisibleRows(range.y, range.height)
      urlImageThumbnails.retainVisibleRows(range.y, range.height)
      requestVisiblePages(range)
    },
    [attachmentThumbnails, requestVisiblePages, urlImageThumbnails]
  )

  const recordFocusIndex = recordFocus?.index
  useEffect(() => {
    if (
      recordFocusIndex == null ||
      recordFocusIndex < 0 ||
      recordFocusIndex >= rowCount
    )
      return
    requestVisiblePages({
      x: 0,
      y: recordFocusIndex,
      width: Math.max(1, columns.length),
      height: 1,
    })
    gridRef.current?.scrollTo(0, recordFocusIndex, "vertical", 0, 24)
  }, [
    columns.length,
    recordFocusIndex,
    recordFocus?.token,
    requestVisiblePages,
    rowCount,
  ])

  useEffect(() => {
    if (
      recordFocus ||
      searchResultIndex === null ||
      searchResultIndex < 0 ||
      searchResultIndex >= rowCount
    ) {
      return
    }
    requestVisiblePages({
      x: 0,
      y: searchResultIndex,
      width: Math.max(1, columns.length),
      height: 1,
    })
    gridRef.current?.scrollTo(0, searchResultIndex, "vertical", 0, 24, {
      vAlign: "center",
    })
  }, [
    columns.length,
    requestVisiblePages,
    rowCount,
    searchResultIndex,
    Boolean(recordFocus),
  ])

  const canonicalRowId = useCallback((value: unknown): string | undefined => {
    return canonicalEidosFileRowId(value, rowIdAliasesRef.current)
  }, [])

  const sameRowIdentity = useCallback(
    (left: unknown, right: unknown) => {
      const leftId = canonicalRowId(left)
      return leftId !== undefined && leftId === canonicalRowId(right)
    },
    [canonicalRowId]
  )

  const resolvePendingRow = useCallback(
    (row: EidosFileRow): EidosFileRow | Promise<EidosFileRow> => {
      const id = eidosFileRowIdentity(row)
      if (!id) return row
      const pending = pendingRowCreatesRef.current.get(id)
      if (pending) {
        return pending.then((created) => {
          const authoritativeId = eidosFileRowIdentity(created.row)
          if (authoritativeId) rowIdAliasesRef.current.set(id, authoritativeId)
          return created.row
        })
      }
      const canonical = canonicalRowId(id)
      if (!canonical || canonical === id) return row
      for (const current of rowsRef.current.values()) {
        if (eidosFileRowIdentity(current) === canonical) return current
      }
      return { ...row, _id: canonical }
    },
    [canonicalRowId]
  )

  const persistRowEdits = useCallback(
    async (
      rowEdits: EidosFileGridPendingRowEdit[],
      editedCellCount: number
    ): Promise<EidosFileRowsMutationResult> => {
      const hasPendingCreate = rowEdits.some((edit) => {
        const id = eidosFileRowIdentity(edit.previous)
        return id ? pendingRowCreatesRef.current.has(id) : false
      })
      if (onRowsEdit && editedCellCount > 1 && !hasPendingCreate) {
        return onRowsEdit(
          rowEdits.map(({ previous, changes }) => ({
            row: previous,
            changes,
          }))
        )
      }

      let nextRowCount = rowCount
      const rows: EidosFileRow[] = []
      for (const edit of rowEdits) {
        const resolved = resolvePendingRow(edit.previous)
        let latest = resolved instanceof Promise ? await resolved : resolved
        for (const [column, value] of Object.entries(edit.changes)) {
          const field = edit.fields.get(column)
          if (!field) continue
          const result = await onCellEdit(
            latest,
            field,
            value as EidosFileSqlPrimitive
          )
          latest = result.row
          nextRowCount = result.rowCount
        }
        rows.push(latest)
      }
      return { tableId: table.table.id, rows, rowCount: nextRowCount }
    },
    [onCellEdit, onRowsEdit, resolvePendingRow, rowCount, table.table.id]
  )

  const mergeGridMutations = useCallback(
    (mutations: EidosFileGridMutation[]): EidosFileGridMutation => {
      const merged = new Map<number, EidosFileGridPendingRowEdit>()
      for (const mutation of mutations) {
        for (const edit of mutation.rowEdits) {
          const current = merged.get(edit.rowIndex)
          if (!current) {
            merged.set(edit.rowIndex, {
              ...edit,
              fields: new Map(edit.fields),
            })
            continue
          }
          for (const [column, field] of edit.fields) {
            current.fields.set(column, field)
          }
        }
      }

      const rowEdits = [...merged.values()].flatMap((edit) => {
        const current = rowsRef.current.get(edit.rowIndex)
        if (!current) return []
        const changes = Object.fromEntries(
          [...edit.fields.keys()].flatMap((column) =>
            Object.is(edit.previous[column], current[column])
              ? []
              : [[column, current[column]]]
          )
        )
        if (Object.keys(changes).length === 0) return []
        return [
          {
            ...edit,
            changes,
            revision:
              rowMutationRevisionRef.current.get(edit.rowIndex) ??
              edit.revision,
          },
        ]
      })
      return {
        rowEdits,
        editedCellCount: rowEdits.reduce(
          (count, edit) => count + Object.keys(edit.changes).length,
          0
        ),
      }
    },
    []
  )

  const runGridMutation = useCallback(
    async (mutation: EidosFileGridMutation): Promise<void> => {
      if (mutationInFlightRef.current) {
        queuedMutationsRef.current.push(mutation)
        return
      }
      const generation = generationRef.current
      mutationInFlightRef.current = true
      setMutationInFlight(true)
      try {
        const result = await persistRowEdits(
          mutation.rowEdits,
          mutation.editedCellCount
        )
        // Applying the persisted rows stays safe across a refresh: the
        // per-edit guards only touch rows still holding the same record and
        // mutation revision. Discarding the result here used to strand the
        // save silently and stall the whole mutation queue.
        const generationChanged = generation !== generationRef.current
        const rowsById = new Map(
          result.rows.map((row) => [String(row._id), row])
        )
        let changed = false
        for (const edit of mutation.rowEdits) {
          const current = rowsRef.current.get(edit.rowIndex)
          const persistedId = canonicalRowId(edit.previous._id)
          const persisted = persistedId ? rowsById.get(persistedId) : undefined
          if (
            persisted &&
            current &&
            sameRowIdentity(current._id, edit.previous._id) &&
            rowMutationRevisionRef.current.get(edit.rowIndex) === edit.revision
          ) {
            rowsRef.current.set(edit.rowIndex, persisted)
            // Settled rows match the backend again, so later refetches may
            // update them freely; only still-pending rows stay protected.
            rowMutationRevisionRef.current.delete(edit.rowIndex)
            changed = true
          }
        }
        if (!generationChanged) {
          setRowCount(result.rowCount)
          updateFailedMutation(null)
          if (changed) setCacheRevision((revision) => revision + 1)
          refreshColumnStats()
        }
        // A settled save may be the last thing keeping a draft row pinned
        // after the user already moved on.
        releaseDraftRowPins(gridSelectionRef.current)
      } catch (error) {
        if (generation !== generationRef.current) {
          // The world moved on and the failure can no longer be surfaced.
          // Release the optimistic rows so the next refetch restores the
          // backend truth instead of pinning values that were never saved.
          for (const edit of mutation.rowEdits) {
            rowMutationRevisionRef.current.delete(edit.rowIndex)
          }
          return
        }
        const queued = queuedMutationsRef.current.splice(0)
        const failed = mergeGridMutations([mutation, ...queued])
        if (failed.rowEdits.length > 0) {
          updateFailedMutation({
            ...failed,
            message: gridMutationErrorMessage(error),
          })
        }
      } finally {
        // Resetting the in-flight flag and draining the queue must happen
        // even after a refresh advanced the generation, or every subsequent
        // edit would queue behind a flag that never clears and silently
        // never persist.
        mutationInFlightRef.current = false
        setMutationInFlight(false)
        if (!failedMutationRef.current) {
          const next = queuedMutationsRef.current.shift()
          if (next) void runGridMutationRef.current(next)
        }
        if (generation === generationRef.current && prunePageCache()) {
          setCacheRevision((revision) => revision + 1)
        }
      }
    },
    [
      mergeGridMutations,
      canonicalRowId,
      persistRowEdits,
      prunePageCache,
      refreshColumnStats,
      releaseDraftRowPins,
      sameRowIdentity,
      updateFailedMutation,
    ]
  )
  runGridMutationRef.current = runGridMutation

  const enqueueGridMutation = useCallback((mutation: EidosFileGridMutation) => {
    if (mutationInFlightRef.current) {
      queuedMutationsRef.current.push(mutation)
      return
    }
    void runGridMutationRef.current(mutation)
  }, [])

  // Grid coordinates are only a viewport address. Overlay editors can remain
  // open while a refresh re-sorts the underlying records, so their commit
  // location may no longer identify the row that opened the editor. Cells
  // carry that row identity and their source index. The source index lets us
  // distinguish an editor commit from a fill operation, where Glide copies a
  // source cell into a deliberately different target row.
  const retargetEditedCellLocation = useCallback(
    (location: Item, cell: GridCell): Item | null => {
      const identity = cell as {
        eidosFileRowId?: unknown
        eidosFileRowIndex?: unknown
      }
      const rowId = identity.eidosFileRowId
      if (typeof rowId !== "string") return location
      if (identity.eidosFileRowIndex !== location[1]) return location
      const currentRow = rowsRef.current.get(location[1])
      if (currentRow && sameRowIdentity(currentRow._id, rowId)) {
        return location
      }
      for (const [rowIndex, row] of rowsRef.current) {
        if (sameRowIdentity(row._id, rowId)) {
          return [location[0], rowIndex]
        }
      }
      return null
    },
    [sameRowIdentity]
  )

  const commitCells = useCallback(
    (edits: readonly UndoRedoEdit[]) => {
      if (disabled || failedMutationRef.current) {
        return
      }
      const grouped = new Map<number, EidosFileGridPendingRowEdit>()
      for (const { cell, newValue } of edits) {
        const target = retargetEditedCellLocation(cell, newValue)
        if (!target) continue
        const [columnIndex, rowIndex] = target
        const field = fields[columnIndex]
        const row = rowsRef.current.get(rowIndex)
        if (!field || !row || !isEidosFileFieldWritable(field)) continue
        const nextValue = gridCellToEidosFileValue(field, newValue)
        const group = grouped.get(rowIndex) ?? {
          rowIndex,
          previous: row,
          changes: {},
          fields: new Map<string, EidosFileFieldInfo>(),
          revision: 0,
        }
        group.changes[field.tableColumnName] = nextValue
        group.fields.set(field.tableColumnName, field)
        grouped.set(rowIndex, group)
      }

      const rowEdits = [...grouped.values()].flatMap((group) => {
        const changes = Object.fromEntries(
          Object.entries(group.changes).filter(
            ([column, value]) => !Object.is(group.previous[column], value)
          )
        )
        if (Object.keys(changes).length === 0) return []
        const revision =
          (rowMutationRevisionRef.current.get(group.rowIndex) ?? 0) + 1
        rowMutationRevisionRef.current.set(group.rowIndex, revision)
        rowsRef.current.set(group.rowIndex, {
          ...group.previous,
          ...changes,
        })
        return [{ ...group, changes, revision }]
      })
      if (rowEdits.length === 0) return

      setCacheRevision((current) => current + 1)
      const editedCellCount = rowEdits.reduce(
        (count, edit) => count + Object.keys(edit.changes).length,
        0
      )
      enqueueGridMutation({ rowEdits, editedCellCount })
    },
    [disabled, enqueueGridMutation, fields, retargetEditedCellLocation]
  )

  const commitCell = useCallback(
    (location: Item, nextCell: EditableGridCell) => {
      commitCells([{ cell: location, newValue: nextCell }])
    },
    [commitCells]
  )

  const editInspectedRecord = useCallback(
    async (
      row: EidosFileRow,
      field: EidosFileFieldInfo,
      value: EidosFileSqlPrimitive
    ) => {
      const id = String(row._id)
      if (String(inspectorSnapshotRef.current?._id) !== id)
        throw new Error("No inspected Eidos File row")
      const ownerEpoch = recordOwnerRef.current.epoch
      const selectionGeneration = inspectorSelectionGenerationRef.current
      const isCurrent = () =>
        recordOwnerRef.current.epoch === ownerEpoch &&
        inspectorSelectionGenerationRef.current === selectionGeneration &&
        String(inspectorSnapshotRef.current?._id) === id
      const findCurrentIndex = () => {
        if (!recordCacheEligibleRef.current) return null
        for (const [index, candidate] of rowsRef.current)
          if (String(candidate._id) === id) return index
        return null
      }
      const index = findCurrentIndex()
      const previous = index === null ? row : rowsRef.current.get(index)!
      const optimistic = { ...previous, [field.tableColumnName]: value }
      if (index !== null && String(rowsRef.current.get(index)?._id) === id)
        rowsRef.current.set(index, optimistic)
      retainInspectorRow(optimistic)
      setCacheRevision((current) => current + 1)
      try {
        const result = await (onInspectorCellEdit ?? onCellEdit)(
          previous,
          field,
          value
        )
        if (!isCurrent()) return result
        const currentIndex = findCurrentIndex()
        if (
          currentIndex !== null &&
          String(rowsRef.current.get(currentIndex)?._id) === id
        )
          rowsRef.current.set(currentIndex, result.row)
        retainInspectorRow(result.row)
        setRowCount(result.rowCount)
        setCacheRevision((current) => current + 1)
        refreshColumnStats()
        return result
      } catch (error) {
        if (isCurrent()) {
          const currentIndex = findCurrentIndex()
          if (
            currentIndex !== null &&
            rowsRef.current.get(currentIndex) === optimistic
          )
            rowsRef.current.set(currentIndex, previous)
          retainInspectorRow(
            currentIndex === null
              ? previous
              : (rowsRef.current.get(currentIndex) ?? previous)
          )
          setCacheRevision((current) => current + 1)
        }
        throw error
      }
    },
    [onCellEdit, onInspectorCellEdit, refreshColumnStats, retainInspectorRow]
  )

  const appendRow = useCallback(async () => {
    if (!onAddRow || !canInsertRow || rowCommandInFlightRef.current)
      return undefined
    const generation = generationRef.current
    let waitingForSettlement = false
    setPendingRowCreateCount((count) => count + 1)
    const finishCreate = () => setPendingRowCreateCount((count) => count - 1)
    try {
      const result = await onAddRow()
      if (result.settled) {
        waitingForSettlement = true
        void result.settled.then(finishCreate, finishCreate)
      }
      const optimistic = result.settled !== undefined
      const index = optimistic
        ? rowCountRef.current
        : Math.max(0, result.rowCount - 1)
      rowsRef.current.set(index, result.row)
      rowCountRef.current = optimistic
        ? rowCountRef.current + 1
        : result.rowCount
      setRowCount(rowCountRef.current)
      setCacheRevision((current) => current + 1)
      const draftRowId = eidosFileRowIdentity(result.row)
      if (draftRowId) {
        // Pin the draft at its creation index so a sorted/filtered
        // revalidation cannot move or hide it while its editor is open.
        explicitDraftLeaveRef.current = false
        draftRowPinsRef.current.set(index, { rowId: draftRowId })
      }
      if (!result.settled) {
        refreshColumnStats()
        return "bottom" as const
      }

      const optimisticId = eidosFileRowIdentity(result.row)
      if (!optimisticId) {
        throw new Error("An optimistic Eidos File row requires a temporary ID")
      }
      pendingRowCreatesRef.current.set(optimisticId, result.settled)
      void result.settled
        .then((settled) => {
          pendingRowCreatesRef.current.delete(optimisticId)
          if (generation !== generationRef.current) return
          const authoritativeId = eidosFileRowIdentity(settled.row)
          if (!authoritativeId) {
            throw new Error("The created Eidos File row has no Row ID")
          }
          rowIdAliasesRef.current.set(optimisticId, authoritativeId)
          for (const [rowIndex, current] of rowsRef.current) {
            if (eidosFileRowIdentity(current) !== optimisticId) continue
            rowsRef.current.set(rowIndex, {
              ...settled.row,
              ...current,
              _id: settled.row._id,
            })
            break
          }
          // The mutation result reports the full table count, while this Grid
          // may be rendering a filtered or searched query. The optimistic row
          // was already included above, so keep the query-local count until a
          // page revalidation returns its authoritative `total`.
          setCacheRevision((current) => current + 1)
          refreshColumnStats()
          releaseDraftRowPins(gridSelectionRef.current)
        })
        .catch((error) => {
          pendingRowCreatesRef.current.delete(optimisticId)
          if (generation !== generationRef.current) return
          const failedIndex = [...rowsRef.current].find(
            ([, row]) => eidosFileRowIdentity(row) === optimisticId
          )?.[0]
          if (failedIndex !== undefined) {
            rowsRef.current.delete(failedIndex)
            rowMutationRevisionRef.current.delete(failedIndex)
            draftRowPinsRef.current.delete(failedIndex)
            for (
              let rowIndex = failedIndex + 1;
              rowIndex < rowCountRef.current;
              rowIndex += 1
            ) {
              const shifted = rowsRef.current.get(rowIndex)
              if (shifted) rowsRef.current.set(rowIndex - 1, shifted)
              rowsRef.current.delete(rowIndex)
              const revision = rowMutationRevisionRef.current.get(rowIndex)
              if (revision !== undefined) {
                rowMutationRevisionRef.current.set(rowIndex - 1, revision)
              }
              rowMutationRevisionRef.current.delete(rowIndex)
              const shiftedPin = draftRowPinsRef.current.get(rowIndex)
              if (shiftedPin) {
                draftRowPinsRef.current.set(rowIndex - 1, shiftedPin)
              }
              draftRowPinsRef.current.delete(rowIndex)
            }
            rowCountRef.current = Math.max(0, rowCountRef.current - 1)
            setRowCount(rowCountRef.current)
            setCacheRevision((current) => current + 1)
          }
          onErrorRef.current?.(error)
        })
      return "bottom" as const
    } catch (error) {
      onError?.(error)
      return undefined
    } finally {
      if (!waitingForSettlement) finishCreate()
    }
  }, [canInsertRow, onAddRow, onError, refreshColumnStats, releaseDraftRowPins])

  const handleGridSelectionChange = useCallback(
    (selection: GridSelection) => {
      onSelectedRowsChange?.(rowSelectionRanges(selection))
    },
    [onSelectedRowsChange]
  )

  const isGridActive = useCallback(() => {
    const active = document.activeElement
    return (
      containerRef.current?.contains(active) === true &&
      !(
        active instanceof HTMLElement &&
        active.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"]'
        )
      )
    )
  }, [])

  const history = useUndoRedo(
    gridRef,
    getCellContent,
    commitCell,
    handleGridSelectionChange,
    isGridActive,
    commitCells,
    MAX_UNDO_HISTORY_BATCHES,
    sharedUndo === null
  )
  historyRowsRef.current = history.historyRows
  gridSelectionRef.current = history.gridSelection
  if (history.gridSelection?.current) {
    lastActiveGridCellRef.current = history.gridSelection.current.cell
  }

  const refreshAfterRowCommand = useCallback(
    (nextRowCount: number) => {
      const empty = {
        rows: CompactSelection.empty(),
        columns: CompactSelection.empty(),
      }
      history.onGridSelectionChange(empty)
      releaseDraftRowPins(empty)
      rowCountRef.current = nextRowCount
      setRowCount(nextRowCount)
      onRowCountChangeRef.current?.(nextRowCount)
      selectInspectedRowIndex(null)
      setRefreshToken((token) => token + 1)
    },
    [
      history.onGridSelectionChange,
      releaseDraftRowPins,
      selectInspectedRowIndex,
    ]
  )

  const rowHistoryCommand = useCallback(
    (command: EidosFileGridUndoCommand): UndoRedoCommand => {
      const wrap = (current: EidosFileGridUndoCommand): UndoRedoCommand => ({
        apply: async () => {
          if (!beginRowCommand()) {
            throw new Error("Another record operation is still in progress")
          }
          try {
            const inverse = await current.apply()
            refreshAfterRowCommand(
              Math.max(0, rowCountRef.current + current.rowCountDelta)
            )
            return wrap(inverse)
          } finally {
            endRowCommand()
          }
        },
        onError: (error) => onErrorRef.current?.(error),
      })
      return wrap(command)
    },
    [beginRowCommand, endRowCommand, refreshAfterRowCommand]
  )

  const requestInsertRowAt = useCallback(
    async (
      row: EidosFileRow,
      rowIndex: number,
      column: number,
      after: boolean
    ) => {
      const anchorRowId = eidosFileRowIdentity(row)
      if (
        !anchorRowId ||
        anchorRowId.startsWith("optimistic:") ||
        !onInsertRowAt ||
        !canInsertRow ||
        !beginRowCommand()
      )
        return
      const revision = followInteractionRevisionRef.current
      const selection = gridSelectionRef.current
      try {
        const result = await onInsertRowAt({
          anchorRowId,
          position: after ? "after" : "before",
        })
        if (!result || activeRangeScope.current !== rangeScope) return
        setRefreshToken((token) => token + 1)
        const index = rowIndex + Number(after)
        // A filter can hide the new row. Verify its identity before targeting it.
        const page = await loadPage(index, 1)
        if (
          activeRangeScope.current !== rangeScope ||
          revision !== followInteractionRevisionRef.current ||
          gridSelectionRef.current !== selection ||
          !isGridActive() ||
          !page.rows[0] ||
          page.rows[0]._id !== result.row._id
        )
          return
        rowsRef.current.set(index, page.rows[0])
        const count = Math.max(rowCountRef.current, index + 1)
        rowCountRef.current = count
        setRowCount(count)
        history.onGridSelectionChange({
          rows: CompactSelection.empty(),
          columns: CompactSelection.empty(),
          current: {
            cell: [column, index],
            range: { x: column, y: index, width: 1, height: 1 },
            rangeStack: [],
          },
        })
        gridRef.current?.scrollTo(column, index)
      } catch (error) {
        onErrorRef.current?.(error)
      } finally {
        endRowCommand()
      }
    },
    [
      beginRowCommand,
      canInsertRow,
      endRowCommand,
      onInsertRowAt,
      rangeScope,
      history.onGridSelectionChange,
      isGridActive,
      loadPage,
    ]
  )

  const canManualRowOrder =
    !gridReadOnly &&
    Boolean(onRequestReorderRows) &&
    Boolean(view) &&
    (view?.sorts.length ?? 0) === 0

  const moveRows = useCallback(
    async (
      indices: number[],
      drop: RowDrop,
      selection?: GridSelection,
      dragging = false
    ) => {
      if (
        !canManualRowOrder ||
        !onRequestReorderRows ||
        !canDropRows(indices, drop) ||
        !beginRowCommand()
      )
        return
      const generation = generationRef.current
      const lo = Math.min(indices[0]!, drop.anchor)
      const hi = Math.max(indices[indices.length - 1]!, drop.anchor)
      const prior = new Map<number, EidosFileRow>()
      const touched = new Set<number>()
      let nextSelection: GridSelection | undefined
      try {
        const required = new Map<number, EidosFileRow>()
        const needed = [...indices, drop.anchor]
        const missingPages = new Set<number>()
        for (const index of needed) {
          const row = rowsRef.current.get(index)
          if (row) required.set(index, row)
          else missingPages.add(Math.floor(index / PAGE_SIZE))
        }
        for (const page of missingPages) {
          const offset = page * PAGE_SIZE
          const data = await loadPage(offset, PAGE_SIZE)
          if (generation !== generationRef.current) return
          data.rows.forEach((row, i) => required.set(offset + i, row))
        }
        const ids = needed.map((index) =>
          String(required.get(index)?._id ?? "")
        )
        if (ids.some((id) => !id || id.startsWith("optimistic:"))) return
        const anchorRowId = ids.pop()!
        const start = insertionIndex(indices, drop)
        for (const [index, row] of rowsRef.current) {
          if (index >= lo && index <= hi) prior.set(index, row)
        }
        for (const index of prior.keys()) rowsRef.current.delete(index)
        const moved = new Set(indices)
        let preceding = 0
        for (const index of [...prior.keys()].sort((a, b) => a - b)) {
          if (moved.has(index)) continue
          while (preceding < indices.length && indices[preceding]! < index)
            preceding++
          const compact = index - preceding
          const target = compact < start ? compact : compact + indices.length
          touched.add(target)
          rowsRef.current.set(target, prior.get(index)!)
        }
        indices.forEach((index, i) => {
          touched.add(start + i)
          rowsRef.current.set(start + i, required.get(index)!)
        })
        if (
          dragging ||
          (selection?.rows.length === 1 && selection.rows.hasIndex(indices[0]!))
        ) {
          nextSelection = {
            columns: CompactSelection.empty(),
            rows: CompactSelection.fromSingleSelection([
              start,
              start + indices.length,
            ]),
          }
        } else if (
          selection?.current &&
          selection.current.cell[1] === indices[0]! &&
          selection.current.range.height === 1 &&
          !selection.current.rangeStack.length
        ) {
          nextSelection = {
            ...selection,
            current: {
              cell: [selection.current.cell[0], start],
              range: { ...selection.current.range, y: start },
              rangeStack: [],
            },
          }
        }
        if (nextSelection) {
          gridSelectionRef.current = nextSelection
          history.onGridSelectionChange(nextSelection)
          if (!dragging)
            gridRef.current?.scrollTo?.(
              nextSelection.current?.cell[0] ?? 0,
              start
            )
        }
        setCacheRevision((current) => current + 1)
        const result = await onRequestReorderRows(ids, {
          position: drop.after ? "after" : "before",
          anchorRowId,
        })
        if (generation !== generationRef.current) return
        if (result?.undo) history.recordCommand(rowHistoryCommand(result.undo))
        setRefreshToken((token) => token + 1)
      } catch (error) {
        if (generation === generationRef.current) {
          for (const index of touched) rowsRef.current.delete(index)
          for (const [index, row] of prior) rowsRef.current.set(index, row)
          if (nextSelection && selection) {
            gridSelectionRef.current = selection
            history.onGridSelectionChange(selection)
          }
          setCacheRevision((current) => current + 1)
        }
        onErrorRef.current?.(error)
      } finally {
        endRowCommand()
      }
    },
    [
      beginRowCommand,
      canManualRowOrder,
      endRowCommand,
      history.onGridSelectionChange,
      history.recordCommand,
      loadPage,
      onRequestReorderRows,
      rowHistoryCommand,
    ]
  )

  const requestMoveRow = useCallback(
    (start: number, end: number) => {
      void moveRows(
        [start],
        { anchor: end, after: end > start },
        gridSelectionRef.current ?? undefined
      )
    },
    [moveRows]
  )

  const rowDrag = useGridRowDrag({
    enabled:
      canManualRowOrder &&
      showRowMarkers &&
      interactionMode !== "mobile" &&
      !rowCommandInFlight,
    scope: `${gridFocusKey}:${historyScopeKey ?? ""}`,
    grid: gridRef,
    selection: gridSelectionRef,
    visibleRow: firstVisibleRow,
    rowCount,
    restoreSelection: history.onGridSelectionChange,
    onDrop: (indices, target, selection) =>
      void moveRows(indices, target, selection, true),
  })

  const requestDeleteRows = useCallback(
    (ranges: EidosFileRowRange[]) => {
      if (!onRequestDeleteRows || !beginRowCommand()) return
      void Promise.resolve(onRequestDeleteRows(ranges))
        .then((result) => {
          if (!result) return
          refreshAfterRowCommand(result.rowCount)
          if (result.undo) {
            history.recordCommand(rowHistoryCommand(result.undo))
          }
        })
        .catch((error) => onErrorRef.current?.(error))
        .finally(endRowCommand)
    },
    [
      beginRowCommand,
      endRowCommand,
      history.recordCommand,
      onRequestDeleteRows,
      refreshAfterRowCommand,
      rowHistoryCommand,
    ]
  )

  const followRequestRef = useRef(0)

  useEffect(() => {
    if (!pendingDraftFollow || !locateRow) return
    const request = ++followRequestRef.current
    const interactionRevision = followInteractionRevisionRef.current
    const { rowId, columnIndex, previousIndex } = pendingDraftFollow

    void locateRow(rowId)
      .then(async (rowIndex) => {
        if (
          request !== followRequestRef.current ||
          interactionRevision !== followInteractionRevisionRef.current
        ) {
          return
        }
        if (rowIndex === null) {
          setPendingDraftFollow((current) =>
            current?.rowId === rowId ? null : current
          )
          return
        }
        if (rowIndex === previousIndex) {
          setPendingDraftFollow((current) =>
            current?.rowId === rowId ? null : current
          )
          return
        }

        await loadPageIndexRef.current(Math.floor(rowIndex / PAGE_SIZE))
        if (
          request !== followRequestRef.current ||
          interactionRevision !== followInteractionRevisionRef.current
        ) {
          return
        }

        const targetColumn = Math.min(
          Math.max(0, columnIndex),
          Math.max(0, fields.length - 1)
        )
        const selection: GridSelection = {
          columns: CompactSelection.empty(),
          rows: CompactSelection.empty(),
          current: {
            cell: [targetColumn, rowIndex],
            range: {
              x: targetColumn,
              y: rowIndex,
              width: 1,
              height: 1,
            },
            rangeStack: [],
          },
        }
        history.onGridSelectionChange(selection)
        gridRef.current?.scrollTo(targetColumn, rowIndex, "both", 0, 24, {
          vAlign: "center",
        })
        gridRef.current?.focus()
        setPendingDraftFollow((current) =>
          current?.rowId === rowId ? null : current
        )
      })
      .catch((error) => {
        if (request !== followRequestRef.current) return
        setPendingDraftFollow((current) =>
          current?.rowId === rowId ? null : current
        )
        onErrorRef.current?.(error)
      })

    return () => {
      if (request === followRequestRef.current) {
        followRequestRef.current += 1
      }
    }
  }, [
    fields.length,
    history.onGridSelectionChange,
    locateRow,
    pendingDraftFollow,
  ])

  const handleGridSelectionChangeWithDraftRelease = useCallback(
    (selection: GridSelection) => {
      history.onGridSelectionChange(selection)
      releaseDraftRowPins(selection)
    },
    [history.onGridSelectionChange, releaseDraftRowPins]
  )

  const selectionScopeRef = useRef(historyScopeKey)
  useEffect(() => {
    if (selectionScopeRef.current === historyScopeKey) return
    selectionScopeRef.current = historyScopeKey
    // A new query may put different records at the same positions. Keep the
    // mounted editor and focus, but never carry positional selections over.
    const empty = {
      rows: CompactSelection.empty(),
      columns: CompactSelection.empty(),
    }
    history.onGridSelectionChange(empty)
    releaseDraftRowPins(empty)
  }, [historyScopeKey, history.onGridSelectionChange, releaseDraftRowPins])

  useEffect(() => {
    history.reset()
  }, [
    history.reset,
    historyScopeKey,
    reloadToken,
    rowHistorySchemaKey,
    table.table.id,
    view?.id,
  ])

  const requestedRows = useContext(ViewRowSelection)
  const appliedRows = useRef<typeof requestedRows>(undefined)
  useEffect(() => {
    if (!requestedRows || appliedRows.current === requestedRows) return
    if (requestedRows.some(({ index }) => index >= rowCount)) return
    appliedRows.current = requestedRows
    let rows = CompactSelection.empty()
    for (const { index } of requestedRows) rows = rows.add(index)
    handleGridSelectionChangeWithDraftRelease({
      rows,
      columns: CompactSelection.empty(),
    })
    const first = requestedRows[0]
    if (first) gridRef.current?.scrollTo(0, first.index, "vertical", 0, 24)
  }, [requestedRows, rowCount, handleGridSelectionChangeWithDraftRelease])

  // Search clears the query and unmounts its focused input in the same commit.
  // Restore a valid cell after the query's positional-selection reset. No
  // delayed retry may reclaim focus from a new view, editor, or dialog.
  useEffect(() => {
    const searchClosed =
      acceptedSearchFocusRequestRef.current !== searchFocusRequest
    const hostRequested =
      acceptedFocusRequestTokenRef.current !== focusRequestToken
    acceptedSearchFocusRequestRef.current = searchFocusRequest
    acceptedFocusRequestTokenRef.current = focusRequestToken
    if (searchClosed && searchFocusRequest?.scope !== searchFocus) return
    const pendingCell =
      searchFocus !== null &&
      pendingSearchCellRestoreRef.current === searchFocus
    if (!searchClosed && !hostRequested && !pendingCell) return
    const active = document.activeElement
    const activeInGrid = containerRef.current?.contains(active) === true
    const editing =
      active instanceof HTMLElement &&
      (active.isContentEditable || active.matches("input, textarea, select"))
    if (
      !hostRequested &&
      (editing ||
        (active !== document.body && active !== null && !activeInGrid) ||
        (!searchClosed && !activeInGrid))
    ) {
      pendingSearchCellRestoreRef.current = null
      return
    }
    pendingSearchCellRestoreRef.current =
      rowCount === 0 || fields.length === 0 ? searchFocus : null
    if (
      !gridSelectionRef.current?.current &&
      rowCount > 0 &&
      fields.length > 0
    ) {
      const previousCell = lastActiveGridCellRef.current ?? [0, 0]
      const cell: Item = [
        Math.min(Math.max(0, previousCell[0]), fields.length - 1),
        Math.min(Math.max(0, previousCell[1]), rowCount - 1),
      ]
      history.onGridSelectionChange({
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: {
          cell,
          range: { x: cell[0], y: cell[1], width: 1, height: 1 },
          rangeStack: [],
        },
      })
    }
    if (searchClosed || hostRequested) restoreGridFocus()
  }, [
    fields.length,
    focusRequestToken,
    history.onGridSelectionChange,
    restoreGridFocus,
    rowCount,
    searchFocus,
    searchFocusRequest,
  ])

  useEffect(() => {
    if (prunePageCache()) {
      setCacheRevision((current) => current + 1)
    }
  }, [history.historyRows, inspectedRowIndex, prunePageCache])

  const retryFailedMutation = useCallback(() => {
    const failed = failedMutationRef.current
    if (!failed || mutationInFlightRef.current) return
    void runGridMutation({
      rowEdits: failed.rowEdits,
      editedCellCount: failed.editedCellCount,
    })
  }, [runGridMutation])

  const discardFailedMutation = useCallback(() => {
    const failed = failedMutationRef.current
    if (!failed || mutationInFlightRef.current) return
    let changed = false
    for (const edit of failed.rowEdits) {
      if (rowMutationRevisionRef.current.get(edit.rowIndex) === edit.revision) {
        rowsRef.current.set(edit.rowIndex, edit.previous)
        changed = true
      }
    }
    updateFailedMutation(null)
    history.reset()
    const pruned = prunePageCache()
    if (changed || pruned) setCacheRevision((revision) => revision + 1)
  }, [history.reset, prunePageCache, updateFailedMutation])

  const [fileDropHighlights, setFileDropHighlights] = useState<
    NonNullable<DataEditorProps["highlightRegions"]>
  >([])
  const [draftMoveTooltip, setDraftMoveTooltip] = useState<{
    rowIndex: number
    left: number
    top: number
  } | null>(null)
  const highlightedRowIndex = recordFocus
    ? (recordFocusIndex ?? null)
    : searchResultIndex
  const searchHighlightRegions = useMemo<
    NonNullable<DataEditorProps["highlightRegions"]>
  >(
    () =>
      highlightedRowIndex !== null &&
      highlightedRowIndex >= 0 &&
      highlightedRowIndex < rowCount
        ? [
            {
              color: searchHighlightColor,
              range: {
                x: 0,
                y: highlightedRowIndex,
                width: Math.max(1, columns.length),
                height: 1,
              },
            },
          ]
        : [],
    [columns.length, rowCount, searchHighlightColor, highlightedRowIndex]
  )
  const draftMoveHighlightRegions: NonNullable<
    DataEditorProps["highlightRegions"]
  > = draftRowsMayReposition
    ? [...draftRowPinsRef.current.keys()].map((rowIndex) => ({
        color: themeColorWithAlpha(theme.accentColor, 0.1),
        range: {
          x: 0,
          y: rowIndex,
          width: Math.max(1, columns.length),
          height: 1,
        },
        style: "no-outline" as const,
      }))
    : []

  const handleRef = rowDrag.handleRef
  const onItemHovered = useCallback<
    NonNullable<DataEditorProps["onItemHovered"]>
  >(
    (args) => {
      const handle = handleRef.current
      if (handle) {
        const bounds = handle.parentElement?.getBoundingClientRect()
        const visible =
          bounds &&
          args.kind === "cell" &&
          args.location[0] === -1 &&
          args.location[1] < rowCountRef.current
        handle.hidden = !visible
        if (visible) {
          handle.style.left = `${args.bounds.x - bounds.left}px`
          handle.style.top = `${args.bounds.y - bounds.top + args.bounds.height / 2}px`
        }
      }
      if (
        !draftRowsMayReposition ||
        args.kind !== "cell" ||
        !draftRowPinsRef.current.has(args.location[1])
      ) {
        setDraftMoveTooltip((current) => (current ? null : current))
        return
      }
      const rowIndex = args.location[1]
      const left = Math.max(
        8,
        Math.min(args.bounds.x + 8, window.innerWidth - 296)
      )
      const below = args.bounds.y + args.bounds.height + 6
      const top =
        below + 64 <= window.innerHeight
          ? below
          : Math.max(8, args.bounds.y - 58)
      setDraftMoveTooltip((current) =>
        current?.rowIndex === rowIndex &&
        current.left === left &&
        current.top === top
          ? current
          : { rowIndex, left, top }
      )
    },
    [draftRowsMayReposition, handleRef]
  )

  useEffect(() => {
    if (!draftRowsMayReposition) setDraftMoveTooltip(null)
  }, [draftRowsMayReposition])
  const onDragOverCell = useCallback<
    NonNullable<DataEditorProps["onDragOverCell"]>
  >(
    (location, transfer) => {
      const field = fields[location[0]]
      const hasFiles = transfer
        ? Array.from(transfer.items).some((item) => item.kind === "file")
        : false
      setFileDropHighlights(
        field?.type === "file" && hasFiles
          ? [
              {
                color: fileDropHighlightColor,
                range: {
                  x: location[0],
                  y: location[1],
                  width: 1,
                  height: 1,
                },
              },
            ]
          : []
      )
    },
    [fields, fileDropHighlightColor]
  )
  const onCellEditedWithRetarget = useCallback(
    (location: Item, cell: EditableGridCell) => {
      const target = retargetEditedCellLocation(location, cell)
      if (!target) return
      history.onCellEdited(target, cell)
    },
    [history.onCellEdited, retargetEditedCellLocation]
  )
  const onCellActivated = useCallback<
    NonNullable<DataEditorProps["onCellActivated"]>
  >(
    ([columnIndex, rowIndex]) => {
      const field = fields[columnIndex]
      const row = rowsRef.current.get(rowIndex)
      if (field?.type !== "formula" || !row || !onEditFormula) return
      const rowId = canonicalEidosFileRowId(row._id, rowIdAliasesRef.current)
      const bounds = gridRef.current?.getBounds?.(columnIndex, rowIndex)
      onPropertyFieldClose?.()
      onEditFormula(
        field,
        rowId?.startsWith("optimistic:") ? undefined : rowId,
        bounds
          ? {
              left: bounds.x,
              top: bounds.y,
              width: bounds.width,
              height: bounds.height,
            }
          : undefined
      )
    },
    [fields, onEditFormula, onPropertyFieldClose]
  )

  const importFilesIntoAttachmentCell = useCallback(
    (
      location: Item,
      files: readonly File[],
      source: "drop" | "paste"
    ): boolean => {
      if (!onImportDroppedFiles || gridWriteLocked || files.length === 0) {
        return false
      }
      const current = getCellContent(location)
      if (
        current.kind !== GridCellKind.Custom ||
        (current.data as { kind?: unknown }).kind !== "eidos-file-file-cell" ||
        current.readonly === true
      ) {
        return false
      }
      void onImportDroppedFiles([...files], source)
        .then((imported) => {
          if (imported.length === 0) return
          const fileCell = current as EidosFileAttachmentCell
          const existingUris = new Set(
            fileCell.data.entries.map((entry) => entry.uri)
          )
          const entries = [
            ...fileCell.data.entries,
            ...imported.filter((entry) => !existingUris.has(entry.uri)),
          ]
          if (entries.length === fileCell.data.entries.length) return
          onCellEditedWithRetarget(location, {
            ...fileCell,
            copyData: encodeEidosFileValues(entries),
            data: {
              ...fileCell.data,
              entries,
            },
          })
        })
        .catch((error) => onError?.(error))
      return true
    },
    [
      getCellContent,
      gridWriteLocked,
      onCellEditedWithRetarget,
      onError,
      onImportDroppedFiles,
    ]
  )
  const onDrop = useCallback<NonNullable<DataEditorProps["onDrop"]>>(
    (location, transfer) => {
      setFileDropHighlights([])
      if (!transfer) return
      importFilesIntoAttachmentCell(
        location,
        Array.from(transfer.files),
        "drop"
      )
    },
    [importFilesIntoAttachmentCell]
  )

  useEffect(() => {
    const container = containerRef.current
    if (!container || !onImportDroppedFiles) return
    const ownerDocument = container.ownerDocument
    const onPasteFiles = (event: ClipboardEvent) => {
      const target = event.target
      const NodeConstructor = ownerDocument.defaultView?.Node
      const targetIsInsideGrid =
        NodeConstructor !== undefined &&
        target instanceof NodeConstructor &&
        container.contains(target)
      if (
        target !== ownerDocument.body &&
        target !== ownerDocument.documentElement &&
        !targetIsInsideGrid
      ) {
        return
      }
      const files = event.clipboardData?.files
      if (!files || files.length === 0) return
      const cell = history.gridSelection?.current?.cell
      if (!cell) return
      if (!importFilesIntoAttachmentCell(cell, Array.from(files), "paste"))
        return
      event.preventDefault()
    }
    ownerDocument.addEventListener("paste", onPasteFiles, true)
    return () => ownerDocument.removeEventListener("paste", onPasteFiles, true)
  }, [
    history.gridSelection,
    importFilesIntoAttachmentCell,
    onImportDroppedFiles,
  ])

  useEffect(() => {
    history.reset()
  }, [history.reset, reloadToken, table.table.id])

  const onCellsEdited = useCallback<
    NonNullable<DataEditorProps["onCellsEdited"]>
  >(
    (edits) => {
      const retargeted = edits.flatMap((edit) => {
        const target = retargetEditedCellLocation(edit.location, edit.value)
        return target ? [{ cell: target, newValue: edit.value }] : []
      })
      history.onCellsEdited(retargeted)
      return true
    },
    [history.onCellsEdited, retargetEditedCellLocation]
  )

  const onDeleteSelection = useCallback<
    NonNullable<DataEditorProps["onDelete"]>
  >(
    (selection) => {
      const current = selection.current
      if (!current) return true
      const edits: Array<{ location: Item; value: EditableGridCell }> = []
      for (const range of [current.range, ...current.rangeStack]) {
        for (
          let column = range.x;
          column < range.x + range.width;
          column += 1
        ) {
          const field = fields[column]
          if (
            !field ||
            field.type !== "checkbox" ||
            !isEidosFileFieldWritable(field)
          ) {
            return true
          }
          for (let row = range.y; row < range.y + range.height; row += 1) {
            const cell = getCellContent([column, row])
            if (cell.kind !== GridCellKind.Boolean || cell.readonly === true) {
              return true
            }
            edits.push({
              location: [column, row],
              value: { ...cell, data: field.nullable === false ? false : null },
            })
          }
        }
      }
      if (edits.length === 0) return true
      onCellsEdited(edits)
      return false
    },
    [fields, getCellContent, onCellsEdited]
  )

  const onColumnResize = useCallback(
    (_column: GridColumn, _newSize: number, index: number, newSize: number) => {
      const field = fields[index]
      if (!field) return
      const id = eidosFileFieldKey(field)
      const baseWidth = columnBaseWidth(eidosFileGridColumn(field))
      const relativeWidth = Math.min(8, Math.max(0.25, newSize / baseWidth))
      setWidths((current) => {
        const next = { ...current, [id]: relativeWidth }
        if (view && onViewUpdate) {
          if (widthSaveTimerRef.current) {
            clearTimeout(widthSaveTimerRef.current)
          }
          widthSaveTimerRef.current = setTimeout(() => {
            void onViewUpdate({
              properties: {
                ...(view.properties ?? {}),
                fieldWidths: next,
              },
            })
          }, 400)
        }
        return next
      })
    },
    [fields, onViewUpdate, view]
  )

  const onColumnMoved = useCallback(
    (from: number, to: number) => {
      setFields((current) => {
        const next = [...current]
        const [moved] = next.splice(from, 1)
        if (!moved) return current
        next.splice(to, 0, moved)
        if (view && onViewUpdate) {
          void onViewUpdate({
            orderMap: Object.fromEntries(
              next.map((field, index) => [eidosFileFieldKey(field), index])
            ),
          })
        }
        return next
      })
    },
    [onViewUpdate, view]
  )

  const onHeaderClicked = useCallback(
    (columnIndex: number, event: HeaderClickedEventArgs) => {
      if (interactionMode === "mobile" && suppressTouch(event.isTouch)) {
        event.preventDefault()
        return
      }
      const field = fields[columnIndex]
      if (!field) return
      event.preventDefault()
      setCellMenu(null)
      setFieldMenu({
        field,
        fieldIndex: columnIndex,
        bounds: event.bounds,
        openedFromTouch: event.isTouch,
      })
    },
    [fields, interactionMode, suppressTouch]
  )

  const presentCellMenu = useCallback(
    (
      fieldIndex: number,
      rowIndex: number,
      bounds: Rectangle,
      point?: { x: number; y: number },
      openedFromKeyboard = false
    ) => {
      const field = fields[fieldIndex]
      const row = rowsRef.current.get(rowIndex)
      if (!field || !row) return
      cellMenuRestoreFocusRef.current = openedFromKeyboard
      const ranges = contextRowRanges(
        history.gridSelection ?? undefined,
        rowIndex,
        fieldIndex
      )
        .map((range) => ({
          ...range,
          endIndex: Math.min(range.endIndex, rowCountRef.current),
        }))
        .filter((range) => range.endIndex > range.startIndex)
      if (!ranges.length) return
      if (interactionMode !== "mobile" && rangeWrites?.edit) {
        let rows = CompactSelection.empty()
        for (const { startIndex, endIndex } of ranges)
          rows = rows.add([startIndex, endIndex])
        // Glide selects an out-of-range cell after its context-menu callback.
        // Apply the record selection once that synchronous update has finished.
        queueMicrotask(() =>
          handleGridSelectionChangeWithDraftRelease({
            rows,
            columns: CompactSelection.empty(),
          })
        )
      }
      setMobileCell(null)
      setFieldMenu(null)
      setCellMenu({
        bounds,
        field,
        fieldIndex,
        point: point ?? {
          x: bounds.x + bounds.width / 2,
          y: bounds.y + bounds.height / 2,
        },
        row,
        rowIndex,
        rowRanges: ranges,
      })
    },
    [
      fields,
      history.gridSelection,
      interactionMode,
      rangeWrites?.edit,
      handleGridSelectionChangeWithDraftRelease,
    ]
  )

  const onCellContextMenu = useCallback<
    NonNullable<DataEditorProps["onCellContextMenu"]>
  >(
    ([fieldIndex, rowIndex], event) => {
      if (interactionMode === "mobile" && suppressTouch(event.isTouch)) {
        event.preventDefault()
        return
      }
      const targetColumn = Math.max(0, fieldIndex)
      const field = fields[targetColumn]
      const row = rowsRef.current.get(rowIndex)
      if (!field || !row) return
      event.preventDefault()
      if (interactionMode === "mobile") consumeTouch()
      presentCellMenu(targetColumn, rowIndex, event.bounds, {
        x:
          event.bounds.x +
          Math.min(event.bounds.width, Math.max(0, event.localEventX)),
        y:
          event.bounds.y +
          Math.min(event.bounds.height, Math.max(0, event.localEventY)),
      })
    },
    [fields, interactionMode, presentCellMenu, suppressTouch, consumeTouch]
  )

  const markExplicitDraftLeave = useCallback(() => {
    followInteractionRevisionRef.current += 1
    setPendingDraftFollow(null)
    if (draftRowPinsRef.current.size === 0) return
    explicitDraftLeaveRef.current = true
    window.setTimeout(() => {
      explicitDraftLeaveRef.current = false
    }, 0)
  }, [])

  // Capture the shortcut before Glide handles primary+Enter as a navigation
  // command. Calling its public append API preserves the same optimistic row,
  // scrolling, selection, and editor-opening behavior as the trailing row.
  const onGridContainerKeyDownCapture = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (
        [
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "Home",
          "End",
          "PageUp",
          "PageDown",
        ].includes(event.key)
      ) {
        markExplicitDraftLeave()
      }
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.nativeEvent.isComposing &&
        (event.key === "ArrowUp" || event.key === "ArrowDown") &&
        !disabled &&
        failedMutation === null &&
        Boolean(onRequestReorderRows) &&
        Boolean(view) &&
        (view?.sorts.length ?? 0) === 0
      ) {
        const editingSelector =
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"]'
        const targetEl =
          event.target instanceof HTMLElement ? event.target : null
        const activeEl =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null
        if (
          targetEl?.closest(editingSelector) ||
          activeEl?.closest(editingSelector)
        ) {
          return
        }
        const selection = gridSelectionRef.current
        let sourceRowIndex: number | null = null
        if (
          selection?.current &&
          selection.current.range.height === 1 &&
          selection.current.rangeStack.length === 0 &&
          selection.rows.length === 0
        ) {
          sourceRowIndex = selection.current.cell[1]
        } else if (!selection?.current && selection?.rows.length === 1) {
          sourceRowIndex = selection.rows.first() ?? null
        }
        if (sourceRowIndex !== null && sourceRowIndex < rowCountRef.current) {
          if (event.shiftKey) {
            const row = rowsRef.current.get(sourceRowIndex)
            if (
              !onInsertRowAt ||
              !canInsertRow ||
              !row ||
              !isGridActive() ||
              !targetEl?.closest("canvas")
            )
              return
            event.preventDefault()
            event.stopPropagation()
            if (!event.repeat && !gridWriteLocked)
              void requestInsertRowAt(
                row,
                sourceRowIndex,
                selection?.current?.cell[0] ?? newRecordTargetColumn,
                event.key === "ArrowDown"
              )
            return
          }
          event.preventDefault()
          event.stopPropagation()
          const targetRowIndex =
            sourceRowIndex + (event.key === "ArrowUp" ? -1 : 1)
          if (
            canManualRowOrder &&
            targetRowIndex >= 0 &&
            targetRowIndex < rowCountRef.current
          ) {
            requestMoveRow(sourceRowIndex, targetRowIndex)
          }
          return
        }
      }
      if (gridWriteLocked || !canInsertRow) return
      const bindings = keyboardShortcuts?.newRecord ?? [
        "Meta+Enter",
        "Control+Enter",
      ]
      if (
        !bindings.some((binding) =>
          eidosFileKeyboardEventMatchesBinding(event, binding)
        )
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      void gridRef.current?.appendRow(newRecordTargetColumn, true)
    },
    [
      canInsertRow,
      canManualRowOrder,
      disabled,
      failedMutation,
      gridWriteLocked,
      keyboardShortcuts?.newRecord,
      isGridActive,
      requestInsertRowAt,
      onInsertRowAt,
      markExplicitDraftLeave,
      newRecordTargetColumn,
      onRequestReorderRows,
      requestMoveRow,
      view,
    ]
  )

  // Keyboard equivalent of a right click (Shift+F10 / the Menu key): opens
  // the cell menu for the focused cell or the first selected row, so row
  // actions like Delete stay reachable without a pointer.
  const onGridContainerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const bindings = keyboardShortcuts?.openCellActions ?? ["Shift+F10"]
      const isContextMenuKey =
        event.key === "ContextMenu" ||
        bindings.some((binding) =>
          eidosFileKeyboardEventMatchesBinding(event, binding)
        )
      if (!isContextMenuKey) return
      const selection = gridSelectionRef.current
      let target: Item | null = selection?.current?.cell ?? null
      if (!target && selection && selection.rows.length > 0) {
        const firstRow = selection.rows.first()
        if (firstRow !== undefined) target = [0, firstRow]
      }
      if (!target) return
      const bounds = gridRef.current?.getBounds?.(target[0], target[1])
      if (!bounds) return
      event.preventDefault()
      presentCellMenu(target[0], target[1], bounds, undefined, true)
    },
    [keyboardShortcuts?.openCellActions, presentCellMenu]
  )

  const updateView = useCallback(
    (changes: UpdateEidosFileViewInput) => {
      if (!onViewUpdate) return
      void Promise.resolve(onViewUpdate(changes)).catch((error) =>
        onError?.(error)
      )
    },
    [onError, onViewUpdate]
  )

  const updateColumnStat = useCallback(
    (field: EidosFileFieldInfo, type: EidosFileColumnStatType | null) => {
      const stored = view?.properties?.columnStats
      const current =
        typeof stored === "object" && stored !== null && !Array.isArray(stored)
          ? { ...(stored as Record<string, unknown>) }
          : {}
      const fieldId = eidosFileFieldKey(field)
      if (type) current[fieldId] = { type }
      else delete current[fieldId]
      updateView({
        properties: {
          ...(view?.properties ?? {}),
          columnStats: current,
        },
      })
    },
    [updateView, view?.properties]
  )

  const copyText = useCallback(
    (value: string) => {
      if (!value) return
      if (!navigator.clipboard) {
        onError?.(new Error("Clipboard access is unavailable"))
        return
      }
      void navigator.clipboard
        .writeText(value)
        .catch((error) => onError?.(error))
    },
    [onError]
  )

  // The header menu captures its field when opened; re-derive it from the
  // live column list so in-place type conversion is reflected without
  // reopening the menu.
  const liveFieldMenu = useMemo(() => {
    if (!fieldMenu) return null
    const fieldIndex = fields.findIndex(
      (candidate) =>
        eidosFileFieldKey(candidate) === eidosFileFieldKey(fieldMenu.field)
    )
    if (fieldIndex < 0) return fieldMenu
    const field = fields[fieldIndex]!
    return field === fieldMenu.field && fieldIndex === fieldMenu.fieldIndex
      ? fieldMenu
      : { ...fieldMenu, field, fieldIndex }
  }, [fieldMenu, fields])
  const livePropertyField = propertyField
    ? (table.fields.find(
        (candidate) =>
          eidosFileFieldKey(candidate) === eidosFileFieldKey(propertyField)
      ) ?? propertyField)
    : null

  const fieldSortDirection = fieldMenu
    ? view?.sorts.find(
        (sort) => sort.field === eidosFileFieldKey(fieldMenu.field)
      )?.direction
    : undefined
  const fieldStatType = fieldMenu
    ? columnStatConfigs.find(
        (config) => config.fieldId === eidosFileFieldKey(fieldMenu.field)
      )?.type
    : undefined
  const cellText = cellMenu
    ? eidosFileRecordFieldText(
        cellMenu.row,
        cellMenu.field,
        timeZone,
        calendarTimeZoneData
      )
    : ""
  let singleFileEntry: FileEntry | undefined
  if (cellMenu?.field.type === "file" && assetPresenter) {
    try {
      const entries = decodeEidosFileValues(
        cellMenu.row[cellMenu.field.tableColumnName]
      )
      if (
        entries.length === 1 &&
        eidosFileAssetResolutionAllowed(assetSession, entries[0]!, "preview")
      ) {
        singleFileEntry = entries[0]
      }
    } catch {
      // Malformed values must not expose an activation action.
    }
  }
  const cellIsEmpty =
    !cellMenu ||
    cellMenu.row[cellMenu.field.tableColumnName] === null ||
    cellMenu.row[cellMenu.field.tableColumnName] === undefined ||
    cellMenu.row[cellMenu.field.tableColumnName] === ""
  const selectedCount = history.gridSelection?.rows.length ?? 0
  const bulkFields = useMemo(
    () => (rangeWrites?.edit ? fields.filter(isEidosFileFieldWritable) : []),
    [rangeWrites?.edit, fields]
  )
  const bulkLocked =
    gridWriteLocked || mutationInFlight || Boolean(pendingRowCreateCount)
  const toolbarHost =
    selectedCount &&
    (selectedCount > 1 || !inspectedRow || inspectedRowId === null) &&
    bulkFields.length &&
    interactionMode !== "mobile"
      ? containerRef.current
          ?.closest("[data-eidos-file-editor-shell]")
          ?.querySelector("[data-eidos-file-view-tabs]")
      : null
  const editSelectedField = (
    field: EidosFileFieldInfo,
    ranges: EidosFileRowRange[],
    point: { x: number; y: number }
  ) => {
    setCellMenu(null)
    void runRangeCommand(async () => {
      const rows = await captureRows(ranges)
      if (activeRangeScope.current === rangeScope && rows.length)
        setRangeDialog({ kind: "edit", field, rows, point })
    }, false)
  }
  return (
    <div
      ref={containerRef}
      className="eidos-file-detail-layout relative flex h-full min-h-0 w-full overflow-hidden"
    >
      {toolbarHost && history.gridSelection
        ? createPortal(
            <div
              role="toolbar"
              aria-label={t("Edit selected records")}
              className="absolute inset-y-0 left-0 z-20 my-auto flex h-8 max-w-full items-center gap-1 rounded-md border bg-popover px-1 text-xs text-popover-foreground shadow-sm"
            >
              <span className="shrink-0 whitespace-nowrap px-1.5 font-medium text-primary">
                {t("{count} selected", { count: selectedCount })}
              </span>
              <GridBulkFieldButtons
                fields={bulkFields}
                disabled={bulkLocked}
                onEdit={(field, rect) =>
                  editSelectedField(
                    field,
                    rowSelectionRanges(history.gridSelection!),
                    { x: rect.left, y: rect.top }
                  )
                }
              />
              {canDeleteRow && onRequestDeleteRows && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-6 shrink-0"
                  disabled={bulkLocked}
                  aria-label={t("Delete {count} records", {
                    count: selectedCount,
                  })}
                  onClick={() => {
                    setCellMenu(null)
                    restoreGridFocus()
                    requestDeleteRows(
                      rowSelectionRanges(history.gridSelection!)
                    )
                  }}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6 shrink-0"
                aria-label={t("Clear selection")}
                onClick={() => {
                  setCellMenu(null)
                  handleGridSelectionChangeWithDraftRelease({
                    rows: CompactSelection.empty(),
                    columns: CompactSelection.empty(),
                  })
                  restoreGridFocus()
                }}
              >
                <X className="size-3.5" />
              </Button>
            </div>,
            toolbarHost
          )
        : null}
      <div
        className={`relative min-w-0 flex-1 overflow-hidden ${showRowMarkers || interactionMode === "mobile" ? "" : "pl-2"}`}
        {...(interactionMode === "mobile" ? touchCapture : {})}
        ref={(element) => {
          if (element) element.inert = insertColumnIndex !== null
        }}
        onPointerDownCapture={markExplicitDraftLeave}
        onMouseDownCapture={rowDrag.onMouseDownCapture}
        onKeyDownCapture={onGridContainerKeyDownCapture}
        onKeyDown={onGridContainerKeyDown}
      >
        {columns.length === 0 && view && onViewUpdate && (
          <div className="pointer-events-none absolute inset-x-0 top-16 z-10 flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="pointer-events-auto bg-background"
              onClick={() => {
                const trigger = containerRef.current
                  ?.closest("[data-eidos-file-editor-shell]")
                  ?.querySelector<HTMLButtonElement>(
                    "[data-eidos-file-view-fields-trigger]"
                  )
                if (trigger) {
                  trigger.focus()
                  trigger.click()
                } else void onViewUpdate({ hiddenFields: [] })
              }}
            >
              {t("Manage fields")}
            </Button>
          </div>
        )}
        <GridSurfaceVisibility.Provider value={setSurfaceVisible}>
          <DataEditor
            {...gridConfig}
            onPaste={onGridPaste}
            ref={gridRef}
            theme={theme}
            columns={previewColumns}
            drawHeader={mobileSortHeader}
            rows={
              pastePreview
                ? Math.max(
                    rowCount,
                    pastePreview.start + pastePreview.values.length
                  )
                : rowCount
            }
            headerHeight={interactionMode === "mobile" ? 44 : undefined}
            rowHeight={
              interactionMode === "mobile"
                ? Math.max(53, viewRowHeight(view))
                : viewRowHeight(view)
            }
            freezeColumns={freezeColumns}
            getCellContent={
              insertColumnIndex === null
                ? getCellContent
                : ([col, row]) =>
                    col === insertColumnIndex
                      ? {
                          kind: GridCellKind.Text,
                          data: "",
                          displayData: "",
                          readonly: true,
                          allowOverlay: false,
                        }
                      : getCellContent([
                          col > insertColumnIndex ? col - 1 : col,
                          row,
                        ])
            }
            onVisibleRegionChanged={onVisibleRegionChanged}
            onItemHovered={onItemHovered}
            drawFocusRing={interactionMode !== "mobile" && !surfaceVisible}
            customRenderers={EIDOS_FILE_GRID_CUSTOM_RENDERERS}
            provideEditor={provideEditor}
            isOutsideClick={scalarEditor.isOutsideClick}
            onKeyDown={(event) => {
              if (
                gridWriteLocked ||
                interactionMode === "mobile" ||
                insertColumnIndex !== null ||
                event.rawEvent?.nativeEvent.isComposing ||
                event.keyCode === 229 ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey ||
                !/^[0-9]$/.test(event.key)
              )
                return
              const current = gridSelectionRef.current?.current
              if (
                !current ||
                current.range.width !== 1 ||
                current.range.height !== 1 ||
                fields[current.cell[0]]?.type !== "rating"
              )
                return
              const cell = getCellContent(current.cell)
              if (
                cell.kind !== GridCellKind.Custom ||
                (cell.data as { kind?: string }).kind !== "rating-cell"
              )
                return
              event.cancel()
              event.preventDefault()
              const value = changeRating(cell as RatingCell, Number(event.key))
              if (value) onCellsEdited([{ location: current.cell, value }])
            }}
            onDragOverCell={onDragOverCell}
            onDragLeave={() => setFileDropHighlights([])}
            onDrop={onDrop}
            highlightRegions={[
              ...searchHighlightRegions,
              ...draftMoveHighlightRegions,
              ...fileDropHighlights,
            ]}
            fillHandle={!gridWriteLocked}
            gridSelection={
              insertColumnIndex !== null ||
              (interactionMode === "mobile" &&
                !searchHighlightRegions.length &&
                !mobileCell)
                ? {
                    rows: CompactSelection.empty(),
                    columns: CompactSelection.empty(),
                  }
                : (history.gridSelection ?? undefined)
            }
            onCellEdited={
              gridWriteLocked ? undefined : onCellEditedWithRetarget
            }
            onCellsEdited={gridWriteLocked ? undefined : onCellsEdited}
            onDelete={
              gridWriteLocked || !canDeleteRow ? undefined : onDeleteSelection
            }
            onGridSelectionChange={handleGridSelectionChangeWithDraftRelease}
            onCellActivated={onEditFormula ? onCellActivated : undefined}
            onCellClicked={
              interactionMode === "mobile"
                ? ([columnIndex, rowIndex], event) => {
                    if (rowIndex === rowCountRef.current) {
                      event.preventDefault()
                      return
                    }
                    if (suppressTouch(event.isTouch)) {
                      event.preventDefault()
                      return
                    }
                    const field = fields[columnIndex]
                    const row = rowsRef.current.get(rowIndex)
                    if (
                      !field ||
                      !row ||
                      (field.type !== "relation" &&
                        (gridWriteLocked || !isEidosFileFieldWritable(field)))
                    )
                      return
                    // Keep direct checkbox toggles and URL activation in the grid.
                    const cell = getCellContent([columnIndex, rowIndex])
                    if (
                      cell.kind !== GridCellKind.Custom &&
                      !["text", "integer", "number"].includes(field.type)
                    )
                      return
                    if (field.type === "relation" && !onSearchRelation) return
                    if (
                      "readonly" in cell &&
                      cell.readonly &&
                      field.type !== "relation"
                    )
                      return
                    event.preventDefault()
                    setMobileCell({ field, row, rowIndex })
                  }
                : undefined
            }
            onHeaderClicked={onHeaderClicked}
            onHeaderContextMenu={onHeaderClicked}
            onCellContextMenu={onCellContextMenu}
            onColumnResize={onColumnResize}
            onColumnMoved={onColumnMoved}
            rowMarkerWidth={
              canManualRowOrder && interactionMode !== "mobile"
                ? Math.max(48, String(rowCount).length * 8 + 28)
                : undefined
            }
            onRowAppended={
              // Glide counts the trailing row whenever this callback exists.
              // Keep its footprint during a command; appendRow guards the write.
              interactionMode === "mobile"
                ? columnStatConfigs.length
                  ? appendRow
                  : undefined
                : gridReadOnly || !canInsertRow
                  ? undefined
                  : appendRow
            }
            rightElement={
              !gridReadOnly && canAlterSchema && onAddField ? (
                <Button
                  type="button"
                  disabled={rowCommandInFlight}
                  variant="ghost"
                  className="h-9 w-full justify-start rounded-none px-2 text-muted-foreground"
                  aria-label={t("Add field")}
                  title={t("New field")}
                  onClick={(event) => {
                    if (interactionMode === "mobile") onAddField()
                    else
                      startInsert(
                        columns.length,
                        event.currentTarget.getBoundingClientRect()
                      )
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              ) : undefined
            }
            rightElementProps={{ fill: true }}
          />
        </GridSurfaceVisibility.Provider>
        {interactionMode === "mobile" &&
          !gridWriteLocked &&
          rowCount > 0 &&
          !columnStatConfigs.length &&
          hasHorizontalScroll &&
          fields.some(isEidosFileFieldWritable) && (
            <div
              className="mobile-grid-hint"
              style={{ top: 44 + rowCount * Math.max(53, viewRowHeight(view)) }}
            >
              {t("Tap a cell to edit. Swipe horizontally for more fields.")}
            </div>
          )}
        {canManualRowOrder &&
          showRowMarkers &&
          interactionMode !== "mobile" &&
          !rowCommandInFlight &&
          !rowDrag.preview && (
            <span
              hidden
              ref={handleRef}
              aria-hidden="true"
              className="pointer-events-none absolute z-[1] -translate-y-1/2 text-muted-foreground"
            >
              <GripVertical className="size-3" />
            </span>
          )}
        {rowDrag.preview && (
          <GridRowDragPreview
            elementRef={rowDrag.previewRef}
            indices={rowDrag.preview.indices}
            total={rowDrag.preview.total}
            rows={rowsRef.current}
            fields={fields}
            loadPage={loadPage}
            timeZone={timeZone}
            calendarTimeZoneData={calendarTimeZoneData}
          />
        )}
        {rowDrag.line !== null && (
          <div
            aria-hidden="true"
            data-grid-row-insertion-line=""
            className="pointer-events-none absolute inset-x-0 z-10 h-[3px] bg-primary"
            style={{
              top: rowDrag.line,
              backgroundColor: "var(--primary-action, var(--primary))",
            }}
          />
        )}
        {mobileCell && (
          <EidosFileMobileCellEditor
            key={`${mobileCell.row._id}:${mobileCell.field.id}`}
            field={mobileCell.field}
            readOnly={
              gridWriteLocked || !isEidosFileFieldWritable(mobileCell.field)
            }
            row={mobileCell.row}
            fields={
              gridWriteLocked
                ? []
                : fields.filter(
                    (item) =>
                      isEidosFileFieldWritable(item) &&
                      (item.type !== "relation" || !!onSearchRelation)
                  )
            }
            onMove={(field, row) => {
              const column = fields.indexOf(field)
              const index = mobileCell.rowIndex
              if (column >= 0 && rowsRef.current.get(index)?._id === row._id) {
                history.onGridSelectionChange({
                  rows: CompactSelection.empty(),
                  columns: CompactSelection.empty(),
                  current: {
                    cell: [column, index],
                    range: { x: column, y: index, width: 1, height: 1 },
                    rangeStack: [],
                  },
                })
                gridRef.current?.scrollTo(column, index, "horizontal")
              }
              setMobileCell((current) =>
                current === mobileCell ? { ...current, field, row } : current
              )
            }}
            onCreateOptions={
              !gridWriteLocked && canAlterSchema && onFieldUpdate
                ? async (options) => {
                    await onFieldUpdate(mobileCell.field, {
                      property: selectOptionsProperty(
                        mobileCell.field,
                        options
                      ),
                    })
                  }
                : undefined
            }
            onSearchRelation={onSearchRelation}
            onImportFiles={onImportFiles}
            onImportDroppedFiles={onImportDroppedFiles}
            onClose={() => {
              setMobileCell(null)
              gridRef.current?.focus()
            }}
            onSave={async (value) => {
              const result = await onCellEdit(
                mobileCell.row,
                mobileCell.field,
                value
              )
              if (
                rowsRef.current.get(mobileCell.rowIndex)?._id === result.row._id
              )
                rowsRef.current.set(mobileCell.rowIndex, result.row)
              setRowCount(result.rowCount)
              setCacheRevision((current) => current + 1)
              refreshColumnStats()
              return result.row
            }}
          />
        )}
        {draftRowsMayReposition && draftMoveTooltip
          ? createPortal(
              <div
                role="tooltip"
                data-eidos-file-draft-move-tooltip
                className="pointer-events-none fixed z-[1000] max-w-72 rounded-md border bg-popover px-2.5 py-1.5 text-xs leading-relaxed text-popover-foreground shadow-md"
                style={{
                  left: draftMoveTooltip.left,
                  top: draftMoveTooltip.top,
                }}
              >
                {t(
                  "Pinned while editing. This record may move or leave the view afterward to match the current sort and filters."
                )}
              </div>,
              document.body
            )
          : null}
        {failedMutation ? (
          <div
            className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center"
            role="alert"
            data-eidos-file-grid-write-recovery
          >
            <div className="pointer-events-auto flex max-w-xl items-start gap-3 border bg-background/95 px-3 py-2 text-xs shadow-md backdrop-blur-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-destructive">
                  {failedMutation.editedCellCount === 1
                    ? t("Could not save this Grid change")
                    : t("Could not save {count} Grid changes", {
                        count: failedMutation.editedCellCount,
                      })}
                </p>
                <p className="mt-0.5 break-words leading-4 text-muted-foreground">
                  {failedMutation.message}{" "}
                  {failedMutation.editedCellCount === 1
                    ? t("Your change is preserved in the grid.")
                    : t("{count} changes are preserved in the grid.", {
                        count: failedMutation.editedCellCount,
                      })}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={mutationInFlight}
                  onClick={retryFailedMutation}
                >
                  {mutationInFlight ? t("Retrying…") : t("Retry")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2.5 text-xs text-muted-foreground"
                  disabled={mutationInFlight}
                  onClick={discardFailedMutation}
                >
                  {failedMutation.editedCellCount === 1
                    ? t("Discard change")
                    : t("Discard changes")}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
        <EidosFileFieldMenu
          onRestoreFocus={restoreGridFocus}
          state={liveFieldMenu}
          open={liveFieldMenu !== null}
          sortDirection={fieldSortDirection}
          frozen={
            liveFieldMenu !== null && liveFieldMenu.fieldIndex < freezeColumns
          }
          canUpdateView={!gridWriteLocked && Boolean(view && onViewUpdate)}
          canEditStructure={!gridWriteLocked && canAlterSchema}
          filter={view?.filter ?? null}
          source={filterSource}
          columnContext={{
            tableId: table.table.id,
            label:
              table.table.name +
              " · " +
              (view?.name && view.name !== "Grid" ? view.name : t("Grid")),
            search: filterSearch,
          }}
          tables={tables}
          onFilterChange={(filter) => onViewUpdate?.({ filter })}
          statType={fieldStatType}
          onOpenChange={(open) => {
            if (!open) setFieldMenu(null)
          }}
          onEditProperty={
            onPropertyFieldOpen
              ? (field) => {
                  selectInspectedRowIndex(null)
                  onInspectedRowChange?.(null)
                  onPropertyFieldOpen(field)
                }
              : undefined
          }
          onFieldUpdate={
            canAlterSchema && onFieldUpdate ? onFieldUpdate : undefined
          }
          onEditFormula={onEditFormula}
          onEditLookup={onEditLookup}
          onSort={(field, direction) =>
            updateView({
              sorts: nextEidosFileFieldSorts(
                view?.sorts ?? [],
                eidosFileFieldKey(field),
                direction
              ),
            })
          }
          onInsert={(index) => {
            if (!liveFieldMenu) return
            const { bounds, fieldIndex } = liveFieldMenu
            startInsert(index, {
              x: bounds.x + (index > fieldIndex ? bounds.width : 0),
              y: bounds.y,
            })
          }}
          onToggleFreeze={
            allowFrozenColumns
              ? (fieldIndex, frozen) =>
                  updateView({
                    properties: {
                      ...(view?.properties ?? {}),
                      freezeColumns: frozen ? 0 : fieldIndex + 1,
                    },
                  })
              : undefined
          }
          onHide={(field) =>
            updateView({
              hiddenFields: [
                ...new Set([
                  ...(view?.hiddenFields ?? []),
                  eidosFileFieldKey(field),
                ]),
              ],
            })
          }
          onStatChange={updateColumnStat}
          onDelete={(field) => onDeleteField?.(field)}
        />
        <EidosFileCellMenu
          state={cellMenu}
          bulkFields={
            bulkLocked || interactionMode === "mobile" ? undefined : bulkFields
          }
          onBulkEdit={(field, point) => {
            if (cellMenu) editSelectedField(field, cellMenu.rowRanges, point)
          }}
          open={cellMenu !== null}
          selectionCount={cellMenu ? rowRangeCount(cellMenu.rowRanges) : 0}
          cellText={cellIsEmpty ? "" : cellText}
          canDelete={
            !gridWriteLocked && canDeleteRow && Boolean(onRequestDeleteRows)
          }
          canInsertRow={
            !gridWriteLocked && canInsertRow && Boolean(onInsertRowAt)
          }
          canMoveUp={
            canManualRowOrder &&
            cellMenu !== null &&
            cellMenu.rowIndex > 0 &&
            rowsRef.current.has(cellMenu.rowIndex - 1)
          }
          canMoveDown={
            canManualRowOrder &&
            cellMenu !== null &&
            cellMenu.rowIndex + 1 < rowCountRef.current &&
            rowsRef.current.has(cellMenu.rowIndex + 1)
          }
          onInsertRowAbove={
            canManualRowOrder && onInsertRowAt
              ? (state) => {
                  cellMenuRestoreFocusRef.current = true
                  void requestInsertRowAt(
                    state.row,
                    state.rowIndex,
                    state.fieldIndex,
                    false
                  )
                }
              : undefined
          }
          onInsertRowBelow={
            canManualRowOrder && onInsertRowAt
              ? (state) => {
                  cellMenuRestoreFocusRef.current = true
                  void requestInsertRowAt(
                    state.row,
                    state.rowIndex,
                    state.fieldIndex,
                    true
                  )
                }
              : undefined
          }
          onMoveRowUp={
            canManualRowOrder
              ? (state) => {
                  if (state.rowIndex > 0) {
                    cellMenuRestoreFocusRef.current = true
                    requestMoveRow(state.rowIndex, state.rowIndex - 1)
                  }
                }
              : undefined
          }
          onMoveRowDown={
            canManualRowOrder
              ? (state) => {
                  if (state.rowIndex + 1 < rowCountRef.current) {
                    cellMenuRestoreFocusRef.current = true
                    requestMoveRow(state.rowIndex, state.rowIndex + 1)
                  }
                }
              : undefined
          }
          onOpenChange={(open) => {
            if (open) return
            setCellMenu(null)
          }}
          onCloseAutoFocus={(event) => {
            if (!cellMenuRestoreFocusRef.current) return
            cellMenuRestoreFocusRef.current = false
            event.preventDefault()
            const active = document.activeElement
            // A dialog, input, or another explicit destination owns its focus.
            // This menu has only a virtual anchor, so Radix cannot return to a
            // DOM trigger when its action leaves focus on the document body.
            if (
              active === document.body ||
              active === null ||
              (event.target instanceof Node && event.target.contains(active))
            ) {
              restoreGridFocus()
            }
          }}
          onOpenRecord={(state) => {
            setMobileCell(null)
            onPropertyFieldClose?.()
            const row = rowsRef.current.get(state.rowIndex)
            if (onOpenRecord && row?._id != null) {
              onOpenRecord(String(row._id))
              return
            }
            selectInspectedRowIndex(state.rowIndex)
            if (row?._id != null) onInspectedRowChange?.(String(row._id))
          }}
          onCopyCell={copyText}
          onCopyRecordId={copyText}
          onOpenUrl={activateUrl ? openUrl : undefined}
          onOpenFile={
            singleFileEntry && assetSession && assetPresenter
              ? () => {
                  void activateEidosFileAsset(
                    assetSession,
                    assetPresenter,
                    singleFileEntry!,
                    "open"
                  ).catch((error) => onErrorRef.current?.(error))
                }
              : undefined
          }
          onDeleteRows={(ranges) => {
            cellMenuRestoreFocusRef.current = true
            requestDeleteRows(ranges)
          }}
        />
        {rangeError && (
          <div
            role="alert"
            className="absolute bottom-2 left-2 rounded border bg-background p-2 text-sm"
          >
            {rangeError}{" "}
            <Button size="sm" variant="ghost" onClick={() => setRangeError("")}>
              {t("Close")}
            </Button>
          </div>
        )}
        {rangeDialog?.kind === "edit" && (
          <EidosFileRecordPropertyEditor
            field={rangeDialog.field}
            row={rangeDialog.rows[0]!}
            disabled={gridWriteLocked}
            overlay={{
              point: rangeDialog.point,
              label: t("Edit {field} in {count} records", {
                field: rangeDialog.field.name,
                count: rangeDialog.rows.length,
              }),
              onClose: () => setRangeDialog(null),
              restoreFocus: () => {
                if (activeRangeScope.current === rangeScope) restoreGridFocus()
              },
            }}
            onChange={async (value) => {
              const edit = rangeWrites?.edit
              if (edit && activeRangeScope.current === rangeScope)
                await runRangeCommand(() =>
                  edit(rangeDialog.field, rangeDialog.rows, value)
                )
            }}
            onSearchRelation={onSearchRelation}
            onImportFiles={onImportFiles}
            onImportDroppedFiles={onImportDroppedFiles}
            onError={onError}
          />
        )}
        {rangeDialog?.kind === "paste" && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) setRangeDialog(null)
            }}
          >
            <DialogContent
              className={`w-[calc(100%-2rem)] grid-cols-[minmax(0,1fr)] ${rangeDialog.fields.length === 1 ? "max-w-sm" : "max-w-xl"}`}
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => {
                if (rangeCancel.current) {
                  event.preventDefault()
                  rangeCancel.current.focus()
                }
              }}
            >
              <DialogTitle>
                {t("Paste into {table}", { table: table.table.name })}
              </DialogTitle>
              <PasteColumnComparison
                existing={fields}
                added={rangeDialog.fields}
                samples={rangeDialog.samples}
                total={rangeDialog.rowTotal}
              />
              <DialogFooter>
                <Button
                  ref={rangeCancel}
                  variant="outline"
                  onClick={() => setRangeDialog(null)}
                >
                  {t("Cancel")}
                </Button>
                <Button
                  disabled={gridWriteLocked}
                  onClick={() => {
                    setRangeDialog(null)
                    void runRangeCommand(rangeDialog.apply)
                  }}
                >
                  {t("Create and paste")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>
      {livePropertyField &&
      onPropertyFieldClose &&
      onFieldUpdate &&
      onDeleteField ? (
        <EidosFileFieldPropertyPanel
          field={livePropertyField}
          tables={tables ?? [table]}
          disabled={gridWriteLocked}
          onClose={onPropertyFieldClose}
          onUpdate={onFieldUpdate}
          onDelete={onDeleteField}
          onEditFormula={onEditFormula}
          onEditLookup={onEditLookup}
        />
      ) : inspectedRow && inspectedRowId !== null ? (
        <EidosFileRecordInspector
          row={inspectedRow}
          fields={fields}
          variant={
            recordPresentation ??
            (eidosFileContentField(table) ? "page" : "panel")
          }
          contentField={eidosFileContentField(table)}
          onPresentationToggle={onRecordPresentationToggle}
          onClose={
            inspectedRowId === undefined || onInspectedRowChange
              ? () => {
                  // A controlled route closes after history navigation commits.
                  if (inspectedRowId === undefined)
                    selectInspectedRowIndex(null)
                  onInspectedRowChange?.(null)
                  restoreGridFocus()
                }
              : undefined
          }
          onPreviousRecord={
            visibleInspectorIndex !== null && visibleInspectorIndex > 0
              ? () => navigateInspectedRow(-1)
              : undefined
          }
          onNextRecord={
            visibleInspectorIndex !== null &&
            visibleInspectorIndex < rowCount - 1
              ? () => navigateInspectedRow(1)
              : undefined
          }
          onOpenInTab={onOpenRecordInTab}
          onCellEdit={editInspectedRecord}
          onFieldUpdate={canAlterSchema ? onFieldUpdate : undefined}
          disabled={gridWriteLocked}
          loading={inspectorReadPending}
          preserveContentWhileLoading
          loadError={inspectorReadError}
          onRetryLoad={() => {
            unavailableInspectionRef.current = null
            setInspectorRetry((current) => current + 1)
          }}
          onError={onError}
          onImportFiles={onImportFiles}
          onImportDroppedFiles={onImportDroppedFiles}
          onSearchRelation={onSearchRelation}
        />
      ) : null}
    </div>
  )
})
