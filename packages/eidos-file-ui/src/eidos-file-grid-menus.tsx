import { editorMenuKeyDown, editorMenuPointerMove } from "./ui/menu-navigation"
import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
} from "react"
import type {
  EidosFileColumnStatType,
  EidosFileFieldInfo,
  EidosFileFilterGroup,
  EidosFileRow,
  EidosFileRowRange,
  EidosFileSortDirection,
  EidosFileTableSnapshot,
  UpdateEidosFileFieldInput,
} from "@eidos.space/eidos-file"
import {
  decodeEidosFileValues,
  eidosFileColumnStatLabel,
  eidosFileColumnStatTypesForField,
  eidosFileFieldQueryCapabilities,
} from "@eidos.space/eidos-file"
import type { Rectangle } from "@glideapps/glide-data-grid"
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Copy,
  ExternalLink,
  EyeOff,
  Filter,
  ListX,
  Pin,
  PinOff,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react"

import { cn } from "./lib/cn"
import { useEidosFileUI } from "./context"
import { useEidosFileTableActions } from "./table-actions"
import type { EidosFileEditorDataSource } from "./data-source"
import { Dialog } from "radix-ui"
import {
  ArrowLeft,
  MoreHorizontal,
  X,
  ListFilter,
  ArrowDownAZ,
  ArrowDownZA,
  Settings,
} from "lucide-react"
import {
  MobileColumnCondition,
  directFieldFilterRuleIndex,
  EidosFileFieldFilterEditor,
} from "./eidos-file-query-toolbar"
import {
  ActionSubmenu,
  EidosFileCellActions,
  type EidosFileCellAction,
} from "./eidos-file-cell-actions"
import { eidosFileRecordActions } from "./eidos-file-record-actions"
import { Zap } from "lucide-react"
import { eidosFileFieldDisplaysUrl } from "./eidos-file-field-properties"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"
import { eidosFileUrlIsActivatable } from "./eidos-file-url-activation"
import { Popover, PopoverAnchor, PopoverContent } from "./ui/adaptive-popover"
import { EidosFileFieldSettingsContent } from "./eidos-file-view-fields-popover"

import {
  eidosFileFieldDisplayName,
  eidosFileFieldKey,
  isOptionalEidosFileSystemField,
} from "./eidos-file-field-visibility"

export interface EidosFileFieldMenuState {
  bounds: Rectangle
  field: EidosFileFieldInfo
  fieldIndex: number
  openedFromTouch?: boolean
}

export interface EidosFileCellMenuState {
  bounds: Rectangle
  field: EidosFileFieldInfo
  fieldIndex: number
  point: { x: number; y: number }
  row: EidosFileRow
  rowIndex: number
  rowRanges: EidosFileRowRange[]
}

const menuItemClassName =
  "eidos-editor-menu-item w-full text-popover-foreground disabled:pointer-events-none disabled:opacity-45"

const MenuItem = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    destructive?: boolean
  }
>(function MenuItem({ destructive = false, className, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      role="menuitem"
      className={cn(
        menuItemClassName,
        destructive && "text-destructive hover:text-destructive",
        className
      )}
      {...props}
    />
  )
})

export function EidosFileFieldMenu({
  onRestoreFocus,
  columnContext,
  state,
  open,
  sortDirection,
  frozen,
  canUpdateView,
  canEditStructure,
  filter = null,
  source,
  tables = [],
  onFilterChange,
  onOpenChange,
  onEditProperty,
  onFieldUpdate,
  onEditFormula,
  onEditLookup,
  statType,
  onCalculate,
  onStatChange,
  onSort,
  onInsert,
  onToggleFreeze,
  onHide,
  onDelete,
}: {
  columnContext?: { label: string; tableId: string; search?: string }
  onRestoreFocus?: () => void
  state: EidosFileFieldMenuState | null
  open: boolean
  sortDirection?: EidosFileSortDirection
  frozen: boolean
  canUpdateView: boolean
  canEditStructure: boolean
  filter?: EidosFileFilterGroup | null
  source?: EidosFileEditorDataSource
  tables?: readonly EidosFileTableSnapshot[]
  onFilterChange?: (filter: EidosFileFilterGroup) => Promise<void> | void
  onOpenChange: (open: boolean) => void
  onEditProperty?: (field: EidosFileFieldInfo) => void
  onFieldUpdate?: (
    field: EidosFileFieldInfo,
    changes: UpdateEidosFileFieldInput
  ) => Promise<void> | void
  onEditFormula?: (field: EidosFileFieldInfo) => void
  onEditLookup?: (field: EidosFileFieldInfo) => void
  statType?: EidosFileColumnStatType
  onStatChange?: (
    field: EidosFileFieldInfo,
    type: EidosFileColumnStatType | null
  ) => void
  onCalculate?: (state: EidosFileFieldMenuState) => void
  onSort: (
    field: EidosFileFieldInfo,
    direction: EidosFileSortDirection | null
  ) => void
  onInsert: (index: number) => void
  onToggleFreeze?: (fieldIndex: number, frozen: boolean) => void
  onHide: (field: EidosFileFieldInfo) => void
  onDelete: (field: EidosFileFieldInfo) => void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const [expanded, setExpanded] = useState(false)
  const [calculating, setCalculating] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const [filtering, setFiltering] = useState(false)
  const [editingProperty, setEditingProperty] = useState(false)
  const filterPendingRef = useRef(false)
  const escaped = useRef(false)
  useEffect(() => {
    if (!editingProperty && !filtering) return
    const root = menuRef.current
    if (root && !root.contains(document.activeElement))
      root
        .querySelector<HTMLElement>(
          ".eidos-settings-back,button:not(:disabled),input:not(:disabled)"
        )
        ?.focus({ preventScroll: true })
  }, [editingProperty, filtering])
  // Reset sub-views only for a different field or a fresh open, not when the
  // same field is re-derived after an in-place update (e.g. type conversion
  // while the property editor is open).
  const menuFieldKey = state ? eidosFileFieldKey(state.field) : null
  useEffect(() => {
    setExpanded(false)
    setCalculating(false)
    setFiltering(false)
    setEditingProperty(false)
  }, [menuFieldKey, open])
  const changeOpen = (nextOpen: boolean) => {
    if (!nextOpen && filterPendingRef.current) return
    onOpenChange(nextOpen)
  }
  const run = (action: () => void) => {
    onOpenChange(false)
    action()
  }
  const returnToMenu = () => {
    setEditingProperty(false)
    requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLElement>("[data-field-edit-property-trigger]")
        ?.focus({ preventScroll: true })
    })
  }

  const propertyAction = state && (
    <>
      {onEditProperty || onFieldUpdate ? (
        <MenuItem
          data-field-edit-property-trigger
          disabled={
            !canEditStructure || isOptionalEidosFileSystemField(state.field)
          }
          onClick={() => {
            if (interactionMode === "mobile" && onEditProperty) {
              run(() => onEditProperty(state.field))
              return
            }
            if (onFieldUpdate) {
              setEditingProperty(true)
              return
            }
            if (!onEditProperty) return
            run(() => onEditProperty(state.field))
          }}
        >
          {mobile ? (
            <Settings />
          ) : (
            <SlidersHorizontal className="h-3.5 w-3.5" />
          )}
          {t(mobile ? "Field properties" : "Edit property")}
          {mobile && <ChevronRight className="ml-auto" />}
        </MenuItem>
      ) : null}
      <div className="my-1 h-px bg-border/70" role="separator" />
    </>
  )
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverAnchor asChild>
        <span
          className="pointer-events-none fixed h-px w-px"
          style={
            state
              ? {
                  left: state.bounds.x,
                  top: state.bounds.y + state.bounds.height,
                }
              : undefined
          }
        />
      </PopoverAnchor>
      <PopoverContent
        ref={menuRef}
        onEscapeKeyDown={() => {
          escaped.current = !filterPendingRef.current
        }}
        onCloseAutoFocus={(event) => {
          if (!escaped.current || !onRestoreFocus) return
          escaped.current = false
          event.preventDefault()
          onRestoreFocus()
        }}
        align="start"
        side="bottom"
        sideOffset={2}
        className={cn(
          "max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-32px)] overflow-y-auto",
          filtering
            ? "w-auto p-0"
            : editingProperty
              ? "eidos-settings-popover w-72 overflow-y-auto p-0"
              : "w-56 p-1"
        )}
        mobileHeader={
          mobile && state && !editingProperty ? (
            filtering && columnContext ? (
              <header className="mobile-query-header">
                <button
                  type="button"
                  aria-label={t("Back")}
                  onClick={() => {
                    if (!filterPendingRef.current) setFiltering(false)
                  }}
                >
                  <ArrowLeft size={20} />
                </button>
                <div className="min-w-0">
                  <Dialog.Title>
                    {t(
                      directFieldFilterRuleIndex(filter, state.field) >= 0
                        ? "Edit condition"
                        : "Add condition"
                    )}
                  </Dialog.Title>
                  <p className="truncate">{columnContext.label}</p>
                </div>
                <Dialog.Close aria-label={t("Close")}>
                  <X size={20} />
                </Dialog.Close>
              </header>
            ) : !filtering ? (
              <header className="mobile-column-header">
                <Dialog.Title className="min-w-0 flex-1 truncate">
                  {eidosFileFieldDisplayName(state.field)}
                </Dialog.Title>
                <button
                  type="button"
                  data-column-more
                  aria-label={t("More actions")}
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  <MoreHorizontal size={20} />
                </button>
                <Dialog.Close aria-label={t("Close")}>
                  <X size={20} />
                </Dialog.Close>
              </header>
            ) : undefined
          ) : undefined
        }
        role={filtering || editingProperty ? "dialog" : "menu"}
        aria-label={
          state
            ? t(
                filtering
                  ? "Filter {field}"
                  : editingProperty
                    ? "Edit {field} properties"
                    : "Actions for {field}",
                {
                  field: eidosFileFieldDisplayName(state.field),
                }
              )
            : t("Field actions")
        }
        onPointerMove={
          filtering || editingProperty ? undefined : editorMenuPointerMove
        }
        onKeyDown={filtering || editingProperty ? undefined : editorMenuKeyDown}
        onFocusOutside={(event) => {
          if (filterPendingRef.current) {
            event.preventDefault()
            return
          }
          if (!state?.openedFromTouch) return
          // Glide restores focus after completing a touch selection. Keep a
          // touch-opened menu stable until the user taps outside or chooses an
          // action instead of treating that programmatic focus move as intent
          // to dismiss the menu.
          event.preventDefault()
          if (!filtering && event.target instanceof HTMLCanvasElement) {
            requestAnimationFrame(() => {
              menuRef.current
                ?.querySelector<HTMLElement>(
                  '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)'
                )
                ?.focus({ preventScroll: true })
            })
          }
        }}
      >
        {state && filtering && onFilterChange ? (
          mobile && columnContext ? (
            <MobileColumnCondition
              field={state.field}
              value={filter}
              source={source}
              context={columnContext}
              disabled={!canUpdateView}
              onChange={onFilterChange}
              onClose={() => onOpenChange(false)}
              onPendingChange={(v) => {
                filterPendingRef.current = v
              }}
            />
          ) : (
            <EidosFileFieldFilterEditor
              field={state.field}
              value={filter}
              source={source}
              disabled={!canUpdateView}
              onChange={onFilterChange}
              onBack={() => {
                setFiltering(false)
                requestAnimationFrame(() => {
                  menuRef.current
                    ?.querySelector<HTMLElement>("[data-field-filter-trigger]")
                    ?.focus({ preventScroll: true })
                })
              }}
              onClose={() => onOpenChange(false)}
              onPendingChange={(pending) => {
                filterPendingRef.current = pending
              }}
            />
          )
        ) : state && editingProperty && onFieldUpdate ? (
          <EidosFileFieldSettingsContent
            field={state.field}
            tables={tables}
            disabled={!canEditStructure}
            onUpdate={onFieldUpdate}
            onDelete={(field) => {
              onOpenChange(false)
              onDelete(field)
            }}
            deleteWithConfirmation={false}
            onBack={returnToMenu}
            onEditFormula={onEditFormula}
            onEditLookup={onEditLookup}
          />
        ) : state ? (
          <>
            {!mobile && (
              <>
                <div className="px-2 py-1.5">
                  <p className="truncate text-sm font-medium">
                    {eidosFileFieldDisplayName(state.field)}
                  </p>
                  <p className="text-xs capitalize text-muted-foreground">
                    {t(state.field.type)}
                  </p>
                </div>
                <div className="my-1 h-px bg-border/70" role="separator" />
                {propertyAction}
              </>
            )}
            {onFilterChange &&
            eidosFileFieldQueryCapabilities(state.field).filterOperators
              .length > 0 ? (
              <MenuItem
                data-field-filter-trigger
                disabled={!canUpdateView}
                onClick={() => setFiltering(true)}
              >
                {mobile ? <ListFilter /> : <Filter className="h-3.5 w-3.5" />}
                {t("Filter by this field")}
                {mobile && <ChevronRight className="ml-auto" />}
              </MenuItem>
            ) : null}
            <MenuItem
              disabled={!canUpdateView}
              onClick={() => run(() => onSort(state.field, "asc"))}
            >
              {mobile ? <ArrowDownAZ /> : <ArrowUp className="h-3.5 w-3.5" />}
              {t(
                mobile
                  ? "Sort by this field first (ascending)"
                  : "Sort ascending"
              )}
              {sortDirection === "asc" ? (
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {t("Active")}
                </span>
              ) : null}
            </MenuItem>
            <MenuItem
              disabled={!canUpdateView}
              onClick={() => run(() => onSort(state.field, "desc"))}
            >
              {mobile ? <ArrowDownZA /> : <ArrowDown className="h-3.5 w-3.5" />}
              {t(
                mobile
                  ? "Sort by this field first (descending)"
                  : "Sort descending"
              )}
              {sortDirection === "desc" ? (
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {t("Active")}
                </span>
              ) : null}
            </MenuItem>
            {sortDirection ? (
              <MenuItem
                disabled={!canUpdateView}
                onClick={() => run(() => onSort(state.field, null))}
              >
                <ListX className="h-3.5 w-3.5" />
                {t("Clear sort")}
              </MenuItem>
            ) : null}
            <div className="my-1 h-px bg-border/70" role="separator" />
            {mobile && propertyAction}
            {(!mobile || expanded) && (
              <>
                <MenuItem
                  disabled={!canEditStructure}
                  onClick={() => run(() => onInsert(state.fieldIndex))}
                >
                  <ArrowLeftToLine className="h-3.5 w-3.5" />
                  {t("Insert field left")}
                </MenuItem>
                <MenuItem
                  disabled={!canEditStructure}
                  onClick={() => run(() => onInsert(state.fieldIndex + 1))}
                >
                  <ArrowRightToLine className="h-3.5 w-3.5" />
                  {t("Insert field right")}
                </MenuItem>
                {onToggleFreeze && (
                  <MenuItem
                    disabled={!canUpdateView}
                    onClick={() =>
                      run(() => onToggleFreeze(state.fieldIndex, frozen))
                    }
                  >
                    {frozen ? (
                      <PinOff className="h-3.5 w-3.5" />
                    ) : (
                      <Pin className="h-3.5 w-3.5" />
                    )}
                    {frozen ? t("Unfreeze columns") : t("Freeze to this field")}
                  </MenuItem>
                )}
                <MenuItem
                  disabled={!canUpdateView}
                  onClick={() => run(() => onHide(state.field))}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  {t("Hide field")}
                </MenuItem>
                {onStatChange && interactionMode === "mobile" ? (
                  <>
                    <MenuItem
                      disabled={!canUpdateView}
                      onClick={() => setCalculating(true)}
                    >
                      <Calculator className="size-3.5" />
                      <span className="min-w-0 flex-1 truncate">
                        {t("Calculate")}
                        {statType
                          ? ` · ${t(eidosFileColumnStatLabel(statType))}`
                          : ""}
                      </span>
                      <ChevronRight className="size-3.5" />
                    </MenuItem>
                    {calculating && (
                      <EidosFileColumnStatMenu
                        state={state}
                        open
                        value={statType}
                        disabled={!canUpdateView}
                        onOpenChange={setCalculating}
                        onBack={() => setCalculating(false)}
                        onChange={(type) =>
                          run(() => onStatChange(state.field, type))
                        }
                      />
                    )}
                  </>
                ) : onStatChange ? (
                  <ActionSubmenu
                    key={state.field.id}
                    title={t("Calculate")}
                    disabled={!canUpdateView}
                    getOptions={() =>
                      [
                        null,
                        ...eidosFileColumnStatTypesForField(state.field),
                      ].map((type) => ({
                        id: type ?? "none",
                        title: type
                          ? t(eidosFileColumnStatLabel(type))
                          : t("None"),
                        icon: (
                          <span
                            aria-hidden="true"
                            className="w-3.5 text-center text-muted-foreground"
                          >
                            {columnStatSymbol(type)}
                          </span>
                        ),
                        checked: type === (statType ?? null),
                        run: () => run(() => onStatChange(state.field, type)),
                      }))
                    }
                  >
                    <MenuItem disabled={!canUpdateView}>
                      <Calculator className="size-3.5" />
                      <span className="min-w-0 flex-1 truncate">
                        {t("Calculate")}
                        {statType
                          ? ` · ${t(eidosFileColumnStatLabel(statType))}`
                          : ""}
                      </span>
                      <ChevronRight className="size-3.5" />
                    </MenuItem>
                  </ActionSubmenu>
                ) : onCalculate ? (
                  <MenuItem
                    disabled={!canUpdateView}
                    onClick={() => run(() => onCalculate(state))}
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("Calculate")}
                      {statType
                        ? ` · ${t(eidosFileColumnStatLabel(statType))}`
                        : ""}
                    </span>
                  </MenuItem>
                ) : null}
                <div className="my-1 h-px bg-border/70" role="separator" />
                <MenuItem
                  destructive
                  disabled={
                    !canEditStructure ||
                    state.field.valueKind === "system" ||
                    state.field.settings?.isSystem === true
                  }
                  onClick={() => run(() => onDelete(state.field))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("Delete field")}
                </MenuItem>
              </>
            )}
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

function columnStatSymbol(type: EidosFileColumnStatType | null) {
  if (!type) return "—"
  if (type === "sum") return "Σ"
  if (type === "average") return "μ"
  return type.startsWith("percent-") ? "%" : "#"
}

export function EidosFileColumnStatMenu({
  state,
  open,
  value,
  disabled,
  onOpenChange,
  onBack,
  onChange,
}: {
  state: EidosFileFieldMenuState | null
  open: boolean
  value?: EidosFileColumnStatType
  disabled: boolean
  onOpenChange: (open: boolean) => void
  onBack: () => void
  onChange: (value: EidosFileColumnStatType | null) => void
}) {
  const { translate: t } = useEidosFileUI()
  const options = state ? eidosFileColumnStatTypesForField(state.field) : []
  const choose = (next: EidosFileColumnStatType | null) => {
    onOpenChange(false)
    onChange(next)
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <span
          className="pointer-events-none fixed h-px w-px"
          style={
            state
              ? {
                  left: state.bounds.x,
                  top: state.bounds.y + state.bounds.height,
                }
              : undefined
          }
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="w-56 p-1"
        role="menu"
        aria-label={
          state
            ? t("Calculate {field}", { field: state.field.name })
            : t("Calculate")
        }
        onPointerMove={editorMenuPointerMove}
        onKeyDown={editorMenuKeyDown}
      >
        {state ? (
          <>
            <button
              type="button"
              className="eidos-editor-menu-item mb-1 w-full"
              onClick={onBack}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span className="min-w-0 flex-1 truncate">
                {state.field.name}
              </span>
            </button>
            <div className="h-px bg-border" role="separator" />
            <div className="max-h-72 overflow-y-auto py-1">
              <MenuItem
                role="menuitemradio"
                aria-checked={value === undefined}
                disabled={disabled}
                onClick={() => choose(null)}
              >
                <span className="w-3.5 text-center text-muted-foreground">
                  —
                </span>
                {t("None")}
                {value === undefined ? (
                  <Check className="ml-auto h-3.5 w-3.5" />
                ) : null}
              </MenuItem>
              {options.map((type) => (
                <MenuItem
                  key={type}
                  role="menuitemradio"
                  aria-checked={value === type}
                  disabled={disabled}
                  onClick={() => choose(type)}
                >
                  <span className="w-3.5 text-center text-[11px] text-muted-foreground">
                    {columnStatSymbol(type)}
                  </span>
                  {t(eidosFileColumnStatLabel(type))}
                  {value === type ? (
                    <Check className="ml-auto h-3.5 w-3.5" />
                  ) : null}
                </MenuItem>
              ))}
            </div>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

export function EidosFileCellMenu({
  state,
  open,
  selectionCount,
  cellText,
  canDelete,
  canInsertRow = false,
  canMoveUp = false,
  canMoveDown = false,
  onOpenChange,
  onOpenRecord,
  onCopyCell,
  onCopyRecordId,
  bulkFields,
  onBulkEdit,
  onOpenUrl,
  onOpenFile,
  onInsertRowAbove,
  onInsertRowBelow,
  onMoveRowUp,
  onMoveRowDown,
  onDeleteRows,
  onCloseAutoFocus,
}: {
  state: EidosFileCellMenuState | null
  open: boolean
  selectionCount: number
  cellText: string
  canDelete: boolean
  canInsertRow?: boolean
  canMoveUp?: boolean
  canMoveDown?: boolean
  onOpenChange: (open: boolean) => void
  onOpenRecord: (state: EidosFileCellMenuState) => void
  onCopyCell: (text: string) => void
  onCopyRecordId: (id: string) => void
  bulkFields?: readonly EidosFileFieldInfo[]
  onBulkEdit?: (
    field: EidosFileFieldInfo,
    point: { x: number; y: number }
  ) => void
  onOpenUrl?: (url: string) => void
  onOpenFile?: () => void
  onInsertRowAbove?: (state: EidosFileCellMenuState) => void
  onInsertRowBelow?: (state: EidosFileCellMenuState) => void
  onMoveRowUp?: (state: EidosFileCellMenuState) => void
  onMoveRowDown?: (state: EidosFileCellMenuState) => void
  onDeleteRows: (ranges: EidosFileRowRange[]) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const { translate: t, urlActions, interactionMode } = useEidosFileUI()
  const dragging = useRef(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const run = (action: () => void) => {
    onOpenChange(false)
    action()
  }
  const rowId = state?.row._id
  const url =
    state &&
    onOpenUrl &&
    eidosFileFieldDisplaysUrl(state.field) &&
    eidosFileUrlIsActivatable(cellText)
      ? cellText
      : ""

  let fileUri: string | undefined
  if (onOpenFile && state?.field.type === "file") {
    try {
      const files = decodeEidosFileValues(
        state.row[state.field.tableColumnName]
      )
      if (files.length === 1) fileUri = files[0]!.uri
    } catch {
      // Invalid file values cannot establish a duplicate activation target.
    }
  }
  const target = {
    ranges: state?.rowRanges ?? null,
    rowId: typeof rowId === "string" ? rowId : undefined,
    ...(fileUri ? { fileUri } : {}),
  }
  const {
    actions,
    items: extensions,
    error,
  } = useEidosFileTableActions(target, open && !!state)
  const [openRecord, copyRecordId, deleteRecord] = eidosFileRecordActions({
    rowId,
    count: selectionCount,
    canDelete,
    onOpen: () => {
      if (state) run(() => onOpenRecord(state))
    },
    onCopyId: (id) => run(() => onCopyRecordId(id)),
    onDelete: () => {
      if (state) run(() => onDeleteRows(state.rowRanges))
    },
    translate: t,
  })
  const items: EidosFileCellAction[] = state
    ? [
        ...(onOpenFile &&
        !extensions.some((item) => item.replaces === "core/open-file")
          ? [
              {
                id: "core/open-file",
                title: t("Open file"),
                icon: <ExternalLink className="h-3.5 w-3.5" />,
                group: "record" as const,
                run: () => run(onOpenFile),
              },
            ]
          : []),
        openRecord,
        {
          id: "core/copy-cell",
          title: t("Copy cell"),
          icon: <Copy className="h-3.5 w-3.5" />,
          group: "record",
          disabled: !cellText,
          run: () => run(() => onCopyCell(cellText)),
        },
        copyRecordId,
        ...(selectionCount > 0 && bulkFields?.length && onBulkEdit
          ? [
              {
                id: "core/bulk-edit",
                title: t("Edit selected records"),
                icon: <Pencil className="size-3.5" />,
                group: "record" as const,
                children: () =>
                  bulkFields.map((field) => {
                    const Icon = eidosFileFieldTypeIcon(
                      field.type,
                      interactionMode
                    )
                    return {
                      id: field.id,
                      title: field.name,
                      icon: Icon ? (
                        <Icon
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      ) : null,
                      group: "record" as const,
                      run: () => {
                        const anchor = menuRef.current?.getBoundingClientRect()
                        run(() =>
                          onBulkEdit(
                            field,
                            anchor
                              ? { x: anchor.left, y: anchor.top }
                              : state.point
                          )
                        )
                      },
                    }
                  }),
                run: () => {},
              },
            ]
          : []),
        ...(url
          ? [
              {
                id: "core/open-url",
                title: t("Open URL"),
                icon: <ExternalLink className="h-3.5 w-3.5" />,
                group: "record" as const,
                run: () => run(() => onOpenUrl?.(url)),
              },
              ...(urlActions?.menu(url) ?? []).map((action) => ({
                ...action,
                icon: action.copy ? (
                  <Copy className="h-3.5 w-3.5" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" />
                ),
                group: "record" as const,
                run: () => run(action.run),
              })),
            ]
          : []),
        ...(canInsertRow && onInsertRowAbove
          ? [
              {
                id: "core/insert-row-above",
                title: t("Insert row above"),
                shortcut: "Alt+Shift+↑",
                icon: <Plus className="h-3.5 w-3.5" />,
                group: "record" as const,
                run: () => run(() => onInsertRowAbove(state)),
              },
            ]
          : []),
        ...(canInsertRow && onInsertRowBelow
          ? [
              {
                id: "core/insert-row-below",
                title: t("Insert row below"),
                shortcut: "Alt+Shift+↓",
                icon: <Plus className="h-3.5 w-3.5" />,
                group: "record" as const,
                run: () => run(() => onInsertRowBelow(state)),
              },
            ]
          : []),
        ...(onMoveRowUp
          ? [
              {
                id: "core/move-row-up",
                title: t("Move up"),
                shortcut: "Alt+↑",
                icon: <ArrowUp className="h-3.5 w-3.5" />,
                group: "record" as const,
                disabled: !canMoveUp,
                run: () => run(() => onMoveRowUp(state)),
              },
            ]
          : []),
        ...(onMoveRowDown
          ? [
              {
                id: "core/move-row-down",
                title: t("Move down"),
                shortcut: "Alt+↓",
                icon: <ArrowDown className="h-3.5 w-3.5" />,
                group: "record" as const,
                disabled: !canMoveDown,
                run: () => run(() => onMoveRowDown(state)),
              },
            ]
          : []),
        ...extensions.map((item) => ({
          ...item,
          icon: item.icon ?? <Zap className="h-3.5 w-3.5" />,
          group: "extension" as const,
          run: () => run(() => actions?.run(item.id, target)),
        })),
        deleteRecord,
      ]
    : []

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <span
          className="pointer-events-none fixed h-px w-px"
          style={
            state
              ? {
                  left: state.point.x,
                  top: state.point.y,
                }
              : undefined
          }
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={2}
        className="max-h-[var(--radix-popover-content-available-height)] w-max min-w-56 max-w-[min(22rem,calc(100vw-1rem))] overflow-y-auto p-1"
        role="menu"
        aria-label={t("Record actions")}
        ref={menuRef}
        onFocusOutside={(event) => {
          // Glide can refocus its canvas on mouseup after the context menu opens.
          // Pointer-down outside still dismisses the menu.
          if (
            !(event.target instanceof Element) ||
            !event.target.closest("canvas")
          )
            return
          event.preventDefault()
          requestAnimationFrame(() =>
            menuRef.current
              ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
              ?.focus({ preventScroll: true })
          )
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerMove={editorMenuPointerMove}
        onKeyDown={editorMenuKeyDown}
        onEscapeKeyDown={(event) => {
          if (dragging.current) event.preventDefault()
        }}
      >
        {state && (
          <EidosFileCellActions
            items={items}
            open={open}
            onBlur={() => onOpenChange(false)}
            onDragStateChange={(value) => {
              dragging.current = value
            }}
          />
        )}
        {error && (
          <p role="alert" className="px-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
