import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  EIDOS_FILE_FORM_INPUT_FIELD_TYPES,
  isEidosFileFormInputField,
  type CreateEidosFileFieldInput,
  type EidosFileFieldInfo,
  type EidosFileSnapshot,
  type EidosFileTableSnapshot,
  type EidosFileViewInfo,
  type UpdateEidosFileFieldInput,
  type UpdateEidosFileViewInput,
} from "@eidos.space/eidos-file"
import {
  Check,
  ChevronRight,
  Columns3,
  GripVertical,
  Eye,
  EyeOff,
  Plus,
  Search,
  Settings2,
  X,
} from "lucide-react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import { useEidosFileUI } from "./context"
import type { EidosFileEditorDataSource } from "./data-source"
import { EidosFileFieldDeleteDialog } from "./eidos-file-field-delete-dialog"
import { cardFieldSelection } from "./eidos-file-record-card-layout"
import { FieldSettingsPage } from "./field-settings"
import { useEidosFileFieldPropertyControls } from "./eidos-file-field-property-panel"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import { useViewLayoutUpdates } from "./use-view-layout-updates"
import {
  eidosFileFieldTypeIcon,
  eidosFileFieldTypeLabel,
} from "./eidos-file-field-type-picker"
import {
  eidosFileFieldDisplayName,
  eidosFileFieldKey,
  eidosFileViewVisibleSystemFields,
  isOptionalEidosFileSystemField,
  orderedEidosFileViewFields,
} from "./eidos-file-field-visibility"
import { cn } from "./lib/cn"
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./ui/primitives"
import { SortableContainer } from "./ui/sortable"

function orderedViewFields(
  fields: readonly EidosFileFieldInfo[],
  view: EidosFileViewInfo
): EidosFileFieldInfo[] {
  const ordered = orderedEidosFileViewFields(fields, view)
  return view.type === "form"
    ? ordered.filter(isEidosFileFormInputField)
    : ordered
}

export function fieldVisibilityChange(
  current: EidosFileViewInfo,
  field: EidosFileFieldInfo,
  visible: boolean
) {
  const fieldId = eidosFileFieldKey(field)
  const system = isOptionalEidosFileSystemField(field)
  const next = new Set(
    system ? eidosFileViewVisibleSystemFields(current) : current.hiddenFields
  )
  if (visible === system) next.add(fieldId)
  else next.delete(fieldId)
  return system
    ? { properties: { ...current.properties, visibleSystemFields: [...next] } }
    : { hiddenFields: [...next] }
}

function fieldIsVisible(
  field: EidosFileFieldInfo,
  hiddenFields: ReadonlySet<string>,
  visibleSystemFields: ReadonlySet<string>
): boolean {
  const fieldId = eidosFileFieldKey(field)
  return isOptionalEidosFileSystemField(field)
    ? visibleSystemFields.has(fieldId)
    : !hiddenFields.has(fieldId)
}

function SortableFieldRow({
  id,
  label,
  disabled,
  children,
}: {
  id: string
  label: string
  disabled: boolean
  children: ReactNode
}) {
  const sortable = useSortable({ id, disabled })
  return (
    <div
      ref={sortable.setNodeRef}
      data-eidos-file-sortable-field={id}
      data-dragging={sortable.isDragging || undefined}
      className={cn(
        "group flex min-h-7 min-w-0 items-center gap-1 rounded-md px-1.5 hover:bg-editor-hover",
        sortable.isDragging && "z-10 bg-accent shadow-sm"
      )}
      style={{
        opacity: sortable.isDragging ? 0.72 : 1,
        transform: CSS.Transform.toString(
          sortable.transform ? { ...sortable.transform, x: 0 } : null
        ),
        transition: sortable.transition,
      }}
    >
      <button
        ref={sortable.setActivatorNodeRef}
        type="button"
        className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center text-muted-foreground/50 outline-hidden hover:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
        aria-label={label}
        disabled={disabled}
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      {children}
    </div>
  )
}

export function EidosFileFieldSettingsContent({
  field,
  tables,
  disabled,
  onUpdate,
  onDelete,
  deleteWithConfirmation = true,
  onBack,
  onEditFormula,
  onEditLookup,
}: {
  field: EidosFileFieldInfo
  tables: readonly EidosFileTableSnapshot[]
  disabled: boolean
  onUpdate: (
    field: EidosFileFieldInfo,
    changes: UpdateEidosFileFieldInput
  ) => Promise<void> | void
  onDelete: (field: EidosFileFieldInfo) => Promise<void> | void
  deleteWithConfirmation?: boolean
  onBack: () => void
  onEditFormula?: (field: EidosFileFieldInfo) => void
  onEditLookup?: (field: EidosFileFieldInfo) => void
}) {
  const [deleteTarget, setDeleteTarget] = useState<EidosFileFieldInfo | null>(
    null
  )
  const controls = useEidosFileFieldPropertyControls({
    field,
    tables,
    disabled,
    onUpdate,
    onEditFormula,
    onEditLookup,
  })
  return (
    <>
      <FieldSettingsPage
        field={field}
        controls={controls}
        onBack={onBack}
        onDelete={() => {
          if (deleteWithConfirmation) setDeleteTarget(field)
          else void onDelete(field)
        }}
      />
      {deleteWithConfirmation ? (
        <EidosFileFieldDeleteDialog
          field={deleteTarget}
          disabled={controls.busy}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
          onDelete={async (target) => {
            await onDelete(target)
            setDeleteTarget(null)
            onBack()
          }}
        />
      ) : null}
    </>
  )
}

/**
 * Shared saved-View field visibility and ordering control. Form Views expose
 * only writable input fields; other Views retain every configurable field.
 * It mutates only the active View's canonical layout keys.
 */
export function EidosFileViewFieldsPopover({
  fields,
  view: savedView,
  disabled = false,
  className,
  onUpdate,
  onFieldOpen,
  onFieldAdd,
  tables,
  source,
  onSnapshot,
  onEditFormula,
  onEditLookup,
  embedded = false,
  cardOnly = false,
  title,
}: {
  fields: EidosFileFieldInfo[]
  view: EidosFileViewInfo
  disabled?: boolean
  className?: string
  onUpdate: (changes: UpdateEidosFileViewInput) => Promise<void> | void
  onFieldOpen?: (field: EidosFileFieldInfo) => void
  tables?: readonly EidosFileTableSnapshot[]
  /** Enables in-popover field editing when supplied by a desktop Host. */
  source?: EidosFileEditorDataSource
  onSnapshot?: (snapshot: EidosFileSnapshot) => void
  onEditFormula?: (field: EidosFileFieldInfo) => void
  onEditLookup?: (field: EidosFileFieldInfo) => void
  /** Render the same field list inside a host-owned mobile sheet. */
  embedded?: boolean
  cardOnly?: boolean
  title?: string
  onFieldAdd?: (
    allowedTypes?: readonly CreateEidosFileFieldInput["type"][]
  ) => void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const mobileList = interactionMode === "mobile" && embedded
  const [toolsOpen, setToolsOpen] = useState(false)
  const compact = mobileList && !cardOnly
  const [search, setSearch] = useState("")
  const [selectedFieldKey, setSelectedFieldKey] = useState<string | null>(null)
  const { view, busy, error, enqueue, settle, clearError } =
    useViewLayoutUpdates(
      savedView,
      onUpdate,
      t("Unable to update visible fields")
    )
  useEidosFilePendingEdit(open || embedded || busy)
  const handingOffFocusRef = useRef(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const returnRef = useRef<{ id: string; index: number; top: number } | null>(
    null
  )
  const [undo, setUndo] = useState<EidosFileViewInfo | null>(null)
  const [manageAvailable, setManageAvailable] = useState(false)
  const cardView =
    (view.type === "gallery" || view.type === "kanban") &&
    (!embedded || cardOnly)
  const cardMode = cardView && !manageAvailable
  const allFields = useMemo(
    () => orderedViewFields(fields, view),
    [fields, view]
  )
  const cards = useMemo(
    () => (cardMode ? cardFieldSelection(fields, view) : null),
    [fields, view, cardMode]
  )
  const orderedFields = cards?.ordered ?? allFields
  useLayoutEffect(() => {
    if (selectedFieldKey) {
      panelRef.current
        ?.querySelector<HTMLElement>(".eidos-settings-back")
        ?.focus()
      return
    }
    const list = listRef.current,
      prev = returnRef.current
    if (!list || !prev) return
    returnRef.current = null
    const rows = Array.from(
      list.querySelectorAll<HTMLElement>("[data-eidos-file-field-properties]")
    )
    const target =
      rows.find((row) => row.dataset.eidosFileFieldProperties === prev.id) ??
      rows[Math.min(prev.index, rows.length - 1)]
    list.scrollTop = prev.top
    ;(target ?? searchRef.current)?.focus({ preventScroll: true })
    if (
      target &&
      (target.offsetTop < list.scrollTop ||
        target.offsetTop + target.offsetHeight >
          list.scrollTop + list.clientHeight)
    )
      target.scrollIntoView?.({ block: "nearest" })
  }, [selectedFieldKey])
  const hiddenFields = useMemo(
    () => new Set(view.hiddenFields),
    [view.hiddenFields]
  )
  const visibleSystemFields = useMemo(
    () => new Set(eidosFileViewVisibleSystemFields(view)),
    [view]
  )
  useLayoutEffect(() => {
    if (toolsOpen) searchRef.current?.focus({ preventScroll: true })
  }, [toolsOpen])
  useLayoutEffect(() => {
    if (!compact || !toolsOpen) return
    const list = listRef.current?.closest(".eidos-mobile-fields-list")
    if (list) list.scrollTop = 0
  }, [compact, toolsOpen, search])

  const displayName = (field: EidosFileFieldInfo) => {
    const name = eidosFileFieldDisplayName(field)
    return compact && field.valueKind === "system" ? t(name) : name
  }
  const normalizedSearch = search.trim().toLocaleLowerCase()
  const filteredFields = normalizedSearch
    ? orderedFields.filter((field) =>
        displayName(field).toLocaleLowerCase().includes(normalizedSearch)
      )
    : orderedFields
  const selectedField = selectedFieldKey
    ? fields.find((field) => eidosFileFieldKey(field) === selectedFieldKey)
    : undefined
  const visibleCount =
    cards?.ids.length ??
    orderedFields.filter((field) =>
      fieldIsVisible(field, hiddenFields, visibleSystemFields)
    ).length
  const allHidden = visibleCount === 0
  const allVisible = visibleCount === orderedFields.length

  useEffect(() => {
    if (selectedFieldKey && !selectedField) setSelectedFieldKey(null)
  }, [selectedField, selectedFieldKey])

  const toggleField = (field: EidosFileFieldInfo, visible: boolean) => {
    const fieldId = eidosFileFieldKey(field)
    setUndo(null)
    enqueue((current) => {
      if (cardMode) {
        const { ids, unavailable } = cardFieldSelection(fields, current)
        const next = visible
          ? [...ids, fieldId]
          : ids.filter((id) => id !== fieldId)
        return {
          ...(visible && current.hiddenFields.includes(fieldId)
            ? {
                hiddenFields: current.hiddenFields.filter(
                  (id) => id !== fieldId
                ),
              }
            : {}),
          properties: {
            ...current.properties,
            cardFields: [...new Set([...next, ...unavailable])],
          },
        }
      }
      return fieldVisibilityChange(current, field, visible)
    })
  }

  const showAll = () => {
    searchRef.current?.focus()
    setUndo(view)
    const configurableIds = new Set(
      orderedFields.map((field) => eidosFileFieldKey(field))
    )
    const systemIds = orderedFields
      .filter(isOptionalEidosFileSystemField)
      .map((field) => eidosFileFieldKey(field))
    enqueue((current) => ({
      hiddenFields: current.hiddenFields.filter(
        (fieldId) => !configurableIds.has(fieldId)
      ),
      properties: {
        ...(current.properties ?? {}),
        visibleSystemFields: [
          ...new Set([
            ...eidosFileViewVisibleSystemFields(current),
            ...systemIds,
          ]),
        ],
      },
    }))
  }

  const hideAll = () => {
    searchRef.current?.focus()
    setUndo(view)
    const ordinaryIds = orderedFields
      .filter((field) => !isOptionalEidosFileSystemField(field))
      .map((field) => eidosFileFieldKey(field))
    const systemIds = new Set(
      orderedFields
        .filter(isOptionalEidosFileSystemField)
        .map((field) => eidosFileFieldKey(field))
    )
    enqueue((current) => ({
      hiddenFields: [...new Set([...current.hiddenFields, ...ordinaryIds])],
      properties: {
        ...(current.properties ?? {}),
        visibleSystemFields: eidosFileViewVisibleSystemFields(current).filter(
          (fieldId) => !systemIds.has(fieldId)
        ),
      },
    }))
  }

  const reorderFields = (next: EidosFileFieldInfo[]) => {
    if (cards) {
      enqueue((current) => ({
        properties: {
          ...current.properties,
          cardFields: [
            ...next
              .map(eidosFileFieldKey)
              .filter((id) => cards.ids.includes(id)),
            ...cards.unavailable,
          ],
        },
      }))
      return
    }
    const knownIds = new Set(
      next.map((candidate) => eidosFileFieldKey(candidate))
    )
    enqueue((current) => {
      const orderMap = Object.fromEntries(
        Object.entries(current.orderMap ?? {}).filter(
          ([fieldId]) => !knownIds.has(fieldId)
        )
      )
      next.forEach((candidate, position) => {
        orderMap[eidosFileFieldKey(candidate)] = position
      })
      return { orderMap }
    })
  }

  const searchInput = (
    <div
      hidden={compact && !toolsOpen}
      className={compact ? "min-w-0 flex-1" : "shrink-0 p-2"}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchRef}
          value={search}
          className="eidos-editor-label h-8 border-transparent bg-muted/50 pl-7 shadow-none hover:bg-editor-hover focus-visible:border-ring focus-visible:bg-background"
          placeholder={t("Search fields")}
          aria-label={t("Search fields")}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
    </div>
  )
  const listContent = (
    <>
      {cardView && !cardOnly && (
        <div className="flex shrink-0 gap-1 px-2 pt-2">
          {[false, true].map((available) => (
            <Button
              type="button"
              key={String(available)}
              variant={manageAvailable === available ? "secondary" : "ghost"}
              aria-pressed={manageAvailable === available}
              className="h-7 flex-1 text-[13px]"
              onClick={() => {
                setManageAvailable(available)
                setSearch("")
                searchRef.current?.focus()
              }}
            >
              {available ? t("Available fields") : t("Card fields")}
            </Button>
          ))}
        </div>
      )}
      {compact && (
        <div className="eidos-field-list-tools">
          {!toolsOpen && (
            <span>
              {t("Drag to reorder. Tap a field to edit its properties.")}
            </span>
          )}
          {searchInput}
          <button
            type="button"
            aria-label={toolsOpen ? t("Close search") : t("Search fields")}
            aria-expanded={toolsOpen}
            onClick={() => {
              setSearch("")
              setToolsOpen(!toolsOpen)
            }}
          >
            {toolsOpen ? <X size={18} /> : <Search size={18} />}
          </button>
        </div>
      )}
      {!cardOnly && (!compact || (toolsOpen && !normalizedSearch)) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 px-3 pt-2">
          <div>
            {!cardView && !mobileList && (
              <p className="text-sm font-medium">{title ?? t("Fields")}</p>
            )}
            <p className="text-xs text-muted-foreground">
              {t("{visible} of {total} visible", {
                visible: visibleCount,
                total: orderedFields.length,
              })}
            </p>
          </div>
          {!normalizedSearch && !cards && (
            <div className="flex shrink-0 items-center gap-0.5">
              {undo?.id === view.id && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-7 px-1 text-xs"
                  onClick={() => {
                    enqueue((current) => ({
                      hiddenFields: undo.hiddenFields,
                      properties: {
                        ...current.properties,
                        visibleSystemFields:
                          eidosFileViewVisibleSystemFields(undo),
                      },
                    }))
                    searchRef.current?.focus()
                    setUndo(null)
                  }}
                >
                  {t("Undo")}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-7 px-2 text-xs font-normal hover:bg-editor-hover"
                disabled={allHidden}
                onClick={hideAll}
              >
                {t("Hide all")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-7 px-2 text-xs font-normal hover:bg-editor-hover"
                disabled={allVisible}
                onClick={showAll}
              >
                {t("Show all")}
              </Button>
            </div>
          )}
        </div>
      )}
      {cards?.coverOnly && (
        <p className="px-3 py-1 text-xs text-muted-foreground">
          {t("Cover only")}
        </p>
      )}
      {!compact && searchInput}
      <div
        ref={listRef}
        className={cn(
          "relative min-h-0 overflow-x-hidden overflow-y-auto p-1.5",
          cardOnly ? "max-h-48" : "max-h-80"
        )}
        data-eidos-file-view-fields-list
      >
        {filteredFields.length > 0 ? (
          <SortableContainer
            items={filteredFields.map((field) => ({
              id: eidosFileFieldKey(field),
              field,
            }))}
            disabled={Boolean(normalizedSearch)}
            onReorder={(next) =>
              reorderFields(next.map((candidate) => candidate.field))
            }
            className={cn(
              "grid min-w-0 grid-cols-[minmax(0,1fr)]",
              !compact && "gap-0.5"
            )}
            renderItem={({ id: fieldId, field }) => {
              const unavailable = cards && hiddenFields.has(fieldId)
              const visible = cards
                ? cards.ids.includes(fieldId)
                : fieldIsVisible(field, hiddenFields, visibleSystemFields)
              const TypeIcon =
                eidosFileFieldTypeIcon(field.type, interactionMode) ?? Columns3
              const mobileSystem = compact && field.valueKind === "system"
              const fieldName = displayName(field)
              const typeLabel =
                eidosFileFieldTypeLabel(field.type) ?? field.type
              const fieldSummary = (
                <>
                  <TypeIcon
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  />
                  <span
                    title={fieldName}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {fieldName}
                  </span>
                  <span
                    className={
                      compact &&
                      !toolsOpen &&
                      !unavailable &&
                      field.valueKind !== "system"
                        ? "sr-only"
                        : "max-w-[40%] shrink-0 truncate text-xs text-muted-foreground"
                    }
                    title={
                      unavailable ? t("Enable to show on cards") : undefined
                    }
                  >
                    {unavailable
                      ? t("Hidden")
                      : isOptionalEidosFileSystemField(field)
                        ? t("System")
                        : t(typeLabel)}
                  </span>
                </>
              )
              return (
                <SortableFieldRow
                  id={fieldId}
                  label={t("Reorder {field}", {
                    field: fieldName,
                  })}
                  disabled={
                    Boolean(normalizedSearch) ||
                    Boolean(cards && (!visible || cards.coverOnly)) ||
                    disabled
                  }
                >
                  <label
                    title={
                      unavailable ? t("Enable to show on cards") : undefined
                    }
                    className="flex h-7 w-6 shrink-0 cursor-pointer items-center justify-center rounded has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-ring"
                  >
                    {mobileList ? (
                      visible ? (
                        <Eye size={17} />
                      ) : (
                        <EyeOff size={17} />
                      )
                    ) : (
                      <span
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                          visible
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-input bg-background"
                        )}
                      >
                        {visible ? <Check className="h-3 w-3" /> : null}
                      </span>
                    )}
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={visible}
                      disabled={disabled || cards?.coverOnly}
                      aria-label={t(
                        cards ? "Show {field} on cards" : "Show {field}",
                        {
                          field: fieldName,
                        }
                      )}
                      onChange={(event) =>
                        toggleField(field, event.currentTarget.checked)
                      }
                    />
                  </label>
                  {onFieldOpen &&
                  (field.valueKind !== "system" || mobileSystem) ? (
                    <button
                      type="button"
                      className="eidos-editor-label flex h-7 min-w-0 flex-1 items-center gap-2 rounded px-1 text-xs outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
                      aria-label={t("Edit {field} properties", {
                        field: fieldName,
                      })}
                      data-eidos-file-system-field={
                        mobileSystem ? fieldId : undefined
                      }
                      data-eidos-file-field-properties={fieldId}
                      onClick={async () => {
                        if (!(await settle())) return
                        clearError()
                        if (!embedded && source && onSnapshot) {
                          const list = listRef.current
                          if (list)
                            returnRef.current = {
                              id: fieldId,
                              index: Array.from(
                                list.querySelectorAll<HTMLElement>(
                                  "[data-eidos-file-field-properties]"
                                )
                              ).findIndex(
                                (row) =>
                                  row.dataset.eidosFileFieldProperties ===
                                  fieldId
                              ),
                              top: list.scrollTop,
                            }
                          setSelectedFieldKey(fieldId)
                          return
                        }
                        if (!embedded) {
                          setOpen(false)
                          setSearch("")
                        }
                        onFieldOpen(field)
                      }}
                    >
                      {fieldSummary}
                      {!compact && (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                      )}
                    </button>
                  ) : (
                    <div
                      className="eidos-editor-label flex h-7 min-w-0 flex-1 items-center gap-2 px-1 text-xs"
                      data-eidos-file-system-field={
                        field.valueKind === "system" ? fieldId : undefined
                      }
                    >
                      {fieldSummary}
                      {onFieldOpen ? (
                        <span
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0"
                        />
                      ) : null}
                    </div>
                  )}
                </SortableFieldRow>
              )
            }}
          />
        ) : (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {t("No matching fields")}
          </p>
        )}
      </div>
      {onFieldAdd ? (
        <div
          data-mobile-field-add={mobileList || undefined}
          className="shrink-0 border-t border-border/70 p-1"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="eidos-editor-label h-7 w-full justify-start gap-2 px-2 font-normal hover:bg-editor-hover"
            onClick={async () => {
              if (!(await settle())) return
              if (!embedded) {
                handingOffFocusRef.current = true
                setOpen(false)
                setSearch("")
              }
              clearError()
              onFieldAdd(
                view.type === "form"
                  ? EIDOS_FILE_FORM_INPUT_FIELD_TYPES
                  : undefined
              )
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            {t("New field")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p
          className="border-t px-3 py-2 text-[11px] text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </>
  )
  const content =
    !embedded && selectedField && source && onSnapshot ? (
      <EidosFileFieldSettingsContent
        field={selectedField}
        tables={tables ?? []}
        disabled={disabled}
        onUpdate={async (target, changes) => {
          const next = await source.updateField(
            target.tableId,
            eidosFileFieldKey(target),
            changes
          )
          onSnapshot(next)
        }}
        onDelete={async (target) => {
          const next = await source.deleteField(
            target.tableId,
            eidosFileFieldKey(target)
          )
          onSnapshot(next)
        }}
        onBack={() => setSelectedFieldKey(null)}
        onEditFormula={onEditFormula}
        onEditLookup={onEditLookup}
      />
    ) : (
      listContent
    )
  if (embedded) return content

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) {
          returnRef.current = null
          setManageAvailable(false)
          setSearch("")
          setSelectedFieldKey(null)
          clearError()
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn(
            "eidos-file-workbar-action h-7 gap-1 px-2 text-xs",
            className
          )}
          aria-label={t("Manage fields")}
          title={t("Fields")}
          disabled={disabled}
          data-eidos-file-settings-trigger
          data-eidos-file-view-fields-trigger
        >
          <Settings2 className="h-3.5 w-3.5" />
          <span className="eidos-file-workbar-action-label">{t("Fields")}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        ref={panelRef}
        collisionPadding={8}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchRef.current?.focus()
        }}
        className={cn(
          "eidos-settings-popover max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-1rem)] p-0",
          selectedField ? "overflow-y-auto" : "flex flex-col overflow-hidden"
        )}
        onCloseAutoFocus={(event) => {
          if (!handingOffFocusRef.current) return
          event.preventDefault()
          handingOffFocusRef.current = false
        }}
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}
