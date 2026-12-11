import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ComponentType,
  type ReactNode,
} from "react"
import {
  isEidosFileFormInputField,
  type EidosFileFieldInfo,
  type EidosFileViewInfo,
  type UpdateEidosFileViewInput,
} from "@eidos.space/eidos-file"
import {
  ArrowUpDown,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileDown,
  Filter,
  GripVertical,
  Info,
  MoreHorizontal,
  Pencil,
  Settings2,
  Plus,
  Puzzle,
  Trash2,
} from "lucide-react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import { EidosFileViewTypeIcon } from "./eidos-file-editor-chrome"
import {
  eidosFileFieldDisplayName,
  eidosFileFieldKey,
  eidosFileViewVisibleSystemFields,
  isEidosFileRecordLabelField,
  visibleEidosFileFields,
} from "./eidos-file-field-visibility"
import { useEidosFileUI } from "./context"
import type { EidosFileViewPluginContribution as EidosFilePluginViewDefinition } from "./plugin"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import { cn } from "./lib/cn"
import {
  Button,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
} from "./ui/primitives"
import { SortableContainer } from "./ui/sortable"
import {
  isEidosFileRecordCoverField,
  createEidosFileRecordCardLayout,
} from "./eidos-file-record-card-layout"
import {
  eidosFileCalendarDateFields,
  eidosFileCalendarLayout,
} from "./eidos-file-calendar-view"
import { nextEidosFileViewName } from "./eidos-file-view-name"

export interface EidosFilePluginViewContribution {
  icon?: ComponentType<{ className?: string }>
  id: string
  displayName: string
  description?: string | null
  pluginDisplayName?: string | null
  /** @deprecated Use `pluginDisplayName`. */
  extensionDisplayName?: string | null
  packageId?: string
  contentDigest?: string
  permissionHash?: string
  settings?: EidosFilePluginViewDefinition["settings"]
}

/** @deprecated Use `EidosFilePluginViewContribution`. */
export type EidosFileExternalViewContribution = EidosFilePluginViewContribution

type Panel = "actions" | "rename" | "list" | "create" | "manage" | "delete"
type FormStartMode = "existing" | "empty"

export interface EidosFileViewCreateOptions {
  hiddenFields?: string[]
}

export interface EidosFileViewSelectorRequest {
  anchorRect: Pick<DOMRect, "height" | "left" | "top" | "width">
  focusName?: boolean
  panel: Extract<Panel, "actions" | "manage" | "delete">
  requestId: number
  viewId: string
}
export type EidosFileBuiltInViewType =
  | "grid"
  | "gallery"
  | "kanban"
  | "calendar"
  | "form"
  | "feed"
export const EIDOS_FILE_PLUGIN_VIEW_PREFIX = "plugin:"
/** @deprecated Use `EIDOS_FILE_PLUGIN_VIEW_PREFIX`. */
export const EIDOS_FILE_EXTENSION_VIEW_PREFIX = EIDOS_FILE_PLUGIN_VIEW_PREFIX

export function eidosFilePluginViewType(contributionId: string): string {
  return `${EIDOS_FILE_PLUGIN_VIEW_PREFIX}${contributionId}`
}
/** @deprecated Use `eidosFilePluginViewType`. */
export const eidosFileExtensionViewType = eidosFilePluginViewType

export function eidosFilePluginContributionId(type: string): string | null {
  if (type.startsWith(EIDOS_FILE_PLUGIN_VIEW_PREFIX)) {
    return type.slice(EIDOS_FILE_PLUGIN_VIEW_PREFIX.length) || null
  }
  if (type.startsWith("extension:")) {
    return type.slice("extension:".length) || null
  }
  return null
}
/** @deprecated Use `eidosFilePluginContributionId`. */
export const eidosFileExtensionContributionId = eidosFilePluginContributionId

const VIEW_TYPES: Array<{
  type: EidosFileBuiltInViewType
  label: string
  description: string
}> = [
  { type: "grid", label: "Grid", description: "Rows and columns" },
  { type: "gallery", label: "Gallery", description: "Responsive cards" },
  { type: "kanban", label: "Kanban", description: "Grouped by Select" },
  {
    type: "calendar",
    label: "Calendar",
    description: "Records arranged by date",
  },
  { type: "form", label: "Form", description: "Collect new records" },
  {
    type: "feed",
    label: "Feed",
    description: "Reverse-chronological content stream",
  },
]

function defaultViewName(
  type: EidosFileBuiltInViewType,
  views: EidosFileViewInfo[],
  translate: (message: string) => string
): string {
  const label = VIEW_TYPES.find((candidate) => candidate.type === type)?.label
  const prefix = translate(label ?? "View")
  return nextEidosFileViewName(prefix, views)
}

export function isEidosFileBuiltInViewType(
  type: string
): type is EidosFileBuiltInViewType {
  return (
    type === "grid" ||
    type === "gallery" ||
    type === "kanban" ||
    type === "calendar" ||
    type === "form" ||
    type === "feed"
  )
}

function EidosFileViewSettingRow({
  children,
  description,
  htmlFor,
  label,
}: {
  children: ReactNode
  description?: string
  htmlFor?: string
  label: string
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <div className="eidos-view-setting-row flex min-h-7 items-center justify-between gap-2 px-1.5 text-xs">
      <div className="flex min-w-0 shrink items-center gap-1">
        <div className="min-w-0">
          {htmlFor ? (
            <label
              className="font-medium text-muted-foreground"
              htmlFor={htmlFor}
            >
              {label}
            </label>
          ) : (
            <span className="font-medium text-muted-foreground">{label}</span>
          )}
        </div>
        {description ? (
          <Tooltip content={description}>
            <button
              type="button"
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              aria-label={t("More information")}
            >
              <Info className="size-3.5" strokeWidth={1.75} />
            </button>
          </Tooltip>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 justify-end text-right">
        {children}
      </div>
    </div>
  )
}

function EidosFileViewSettingsDivider() {
  return <div role="separator" className="mx-1.5 my-1 h-px bg-border/70" />
}

function EidosFileViewCreateTypePicker({
  value,
  disabled,
  hasSelectField,
  hasDateField,
  hasFormField,
  onChange,
}: {
  value: EidosFileBuiltInViewType | null
  disabled: boolean
  hasSelectField: boolean
  hasDateField: boolean
  hasFormField: boolean
  onChange: (type: EidosFileBuiltInViewType) => void
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <div className="grid gap-1.5">
      <div
        className="grid grid-cols-4 gap-1.5"
        role="group"
        aria-label={t("View layout")}
      >
        {VIEW_TYPES.map((candidate) => {
          const unavailable =
            (candidate.type === "kanban" && !hasSelectField) ||
            (candidate.type === "calendar" && !hasDateField) ||
            (candidate.type === "form" && !hasFormField)
          return (
            <button
              key={candidate.type}
              type="button"
              className={cn(
                "grid min-h-16 place-items-center content-center gap-1 rounded-md border border-border/70 px-1.5 text-center outline-hidden hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
                value === candidate.type && "border-foreground/30 bg-accent"
              )}
              disabled={disabled || unavailable}
              aria-pressed={value === candidate.type}
              title={t(candidate.description)}
              onClick={() => onChange(candidate.type)}
            >
              <EidosFileViewTypeIcon
                type={candidate.type}
                className="h-4 w-4"
              />
              <span className="text-[11px]">{t(candidate.label)}</span>
            </button>
          )
        })}
      </div>
      {!hasSelectField ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Add a Select field to enable Kanban.")}
        </p>
      ) : null}
      {!hasDateField ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Add a Date or Date & time field to enable Calendar.")}
        </p>
      ) : null}
      {!hasFormField ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Add a writable field to enable Form.")}
        </p>
      ) : null}
    </div>
  )
}

function SortableSelectorRow({
  id,
  label,
  disabled,
  selected = false,
  children,
}: {
  id: string
  label: string
  disabled: boolean
  selected?: boolean
  children: ReactNode
}) {
  const sortable = useSortable({ id, disabled })
  return (
    <div
      ref={sortable.setNodeRef}
      className={cn(
        "group flex min-w-0 items-center rounded-md transition-colors hover:bg-accent",
        selected && "bg-accent text-accent-foreground",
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

export function EidosFileViewSelector({
  views,
  pluginViews,
  extensionViews,
  fields,
  activeView,
  disabled,
  onSelect,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  onReorder,
  onUpdate,
  onExportView,
  exportingView = false,
  viewAction,
  triggerMode = "current",
  request,
}: {
  views: EidosFileViewInfo[]
  pluginViews?: EidosFilePluginViewContribution[]
  /** @deprecated Use `pluginViews`. */
  extensionViews?: EidosFilePluginViewContribution[]
  fields: EidosFileFieldInfo[]
  activeView?: EidosFileViewInfo
  disabled?: boolean
  onSelect: (viewId: string) => void
  onCreate: (
    name: string,
    type: string,
    options?: EidosFileViewCreateOptions
  ) => Promise<void>
  onRename: (viewId: string, name: string) => Promise<void>
  onDuplicate: (viewId: string) => Promise<void>
  onDelete: (viewId: string) => Promise<void>
  onReorder: (viewIds: string[]) => Promise<void>
  onUpdate: (viewId: string, changes: UpdateEidosFileViewInput) => Promise<void>
  onExportView?: () => Promise<void> | void
  exportingView?: boolean
  viewAction?: ReactNode
  triggerMode?: "current" | "create" | "manage" | "context"
  request?: EidosFileViewSelectorRequest | null
}) {
  const { translate: t } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<Panel>("list")
  const [managedViewId, setManagedViewId] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [isDefaultName, setIsDefaultName] = useState(false)
  const [createType, setCreateType] = useState<string>("grid")
  const [formStartMode, setFormStartMode] = useState<FormStartMode>("existing")
  const [cardFieldsExpanded, setCardFieldsExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  useEidosFilePendingEdit(
    (open && panel !== "list" && panel !== "actions") || busy
  )
  const fitImageId = useId()
  const hideEmptyFieldsId = useId()
  const showEmptyGroupsId = useId()
  const wrapTextId = useId()
  const showVerticalLinesId = useId()
  const formExistingFieldsId = useId()
  const formEmptyId = useId()
  const cardFieldsId = useId()
  const handledRequestIdRef = useRef<number | null>(null)
  const managedView = useMemo(
    () => views.find((view) => view.id === managedViewId),
    [managedViewId, views]
  )
  const gridViewCount = views.filter((view) => view.type === "grid").length
  const selectFields = fields.filter((field) => field.type === "select")
  const dateFields = eidosFileCalendarDateFields(fields)
  const formFields = fields.filter(isEidosFileFormInputField)
  const availablePluginViews = pluginViews ?? extensionViews ?? []
  const ManagedPluginSettings = managedView
    ? availablePluginViews.find(
        (candidate) =>
          candidate.id === eidosFilePluginContributionId(managedView.type)
      )?.settings
    : undefined
  const visibleFieldIds = new Set(
    visibleEidosFileFields(
      fields,
      managedView?.hiddenFields,
      eidosFileViewVisibleSystemFields(managedView)
    ).map(eidosFileFieldKey)
  )
  const coverFields = fields.filter(
    (field) =>
      visibleFieldIds.has(eidosFileFieldKey(field)) &&
      isEidosFileRecordCoverField(field)
  )
  const cardCandidateFields = fields.filter(
    (field) =>
      visibleFieldIds.has(eidosFileFieldKey(field)) &&
      !isEidosFileRecordLabelField(field) &&
      field.valueKind !== "system"
  )
  const configuredCardFieldIds = Array.isArray(
    managedView?.properties?.cardFields
  )
    ? managedView.properties.cardFields.filter(
        (fieldId): fieldId is string => typeof fieldId === "string"
      )
    : null
  const cardFieldIds = configuredCardFieldIds
    ? configuredCardFieldIds.filter((fieldId): fieldId is string =>
        cardCandidateFields.some(
          (field) => eidosFileFieldKey(field) === fieldId
        )
      )
    : cardCandidateFields.map(eidosFileFieldKey)
  const unavailableCardFieldIds = (configuredCardFieldIds ?? []).filter(
    (fieldId) =>
      !cardCandidateFields.some((field) => eidosFileFieldKey(field) === fieldId)
  )
  const cardSize =
    managedView?.properties?.cardSize === "small" ||
    managedView?.properties?.cardSize === "large"
      ? managedView.properties.cardSize
      : "medium"
  const formTitle =
    typeof managedView?.properties?.title === "string"
      ? managedView.properties.title
      : (managedView?.name ?? t("Form"))
  const formDescription =
    typeof managedView?.properties?.description === "string"
      ? managedView.properties.description
      : ""
  const formSubmitLabel =
    typeof managedView?.properties?.submitLabel === "string"
      ? managedView.properties.submitLabel
      : "Submit"
  const formSuccessMessage =
    typeof managedView?.properties?.successMessage === "string"
      ? managedView.properties.successMessage
      : "Response recorded."
  const selectedCardFields = cardFieldIds.flatMap((fieldId) => {
    const field = cardCandidateFields.find(
      (candidate) => eidosFileFieldKey(candidate) === fieldId
    )
    return field ? [field] : []
  })
  const unselectedCardFields = cardCandidateFields.filter(
    (field) => !cardFieldIds.includes(eidosFileFieldKey(field))
  )
  const reset = useCallback(() => {
    setPanel("list")
    setManagedViewId(null)
    setName("")
    setIsDefaultName(false)
    setCreateType("grid")
    setFormStartMode("existing")
    setCardFieldsExpanded(false)
    setLocalError(null)
  }, [])
  useEffect(() => {
    if (managedView) setName(managedView.name)
  }, [managedView])

  useEffect(() => {
    if (
      triggerMode !== "context" ||
      !request ||
      handledRequestIdRef.current === request.requestId
    ) {
      return
    }
    const requestedView = views.find((view) => view.id === request.viewId)
    if (!requestedView) return
    handledRequestIdRef.current = request.requestId
    setManagedViewId(requestedView.id)
    setName(requestedView.name)
    setLocalError(null)
    setPanel(request.panel)
    setOpen(true)
  }, [request, triggerMode, views])

  useEffect(() => {
    if (!open) return
    let closed = false
    let frame = 0
    let previousActiveElement = document.activeElement
    const close = () => {
      if (closed) return
      closed = true
      setOpen(false)
      reset()
    }
    const closeForIframe = (event: FocusEvent) => {
      if (event.target instanceof HTMLIFrameElement) close()
    }
    const checkActiveElement = () => {
      const activeElement = document.activeElement
      if (
        activeElement instanceof HTMLIFrameElement &&
        activeElement !== previousActiveElement
      ) {
        close()
        return
      }
      previousActiveElement = activeElement
      frame = window.requestAnimationFrame(checkActiveElement)
    }

    window.addEventListener("blur", close)
    document.addEventListener("focusin", closeForIframe)
    frame = window.requestAnimationFrame(checkActiveElement)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener("blur", close)
      document.removeEventListener("focusin", closeForIframe)
    }
  }, [open, reset])

  const contextAnchorStyle = useMemo<CSSProperties | undefined>(() => {
    if (triggerMode !== "context" || !request) return undefined
    return {
      display: "block",
      height: request.anchorRect.height,
      left: request.anchorRect.left,
      pointerEvents: "none",
      position: "fixed",
      top: request.anchorRect.top,
      width: request.anchorRect.width,
    }
  }, [request, triggerMode])

  const prepareCreate = () => {
    setName(defaultViewName("grid", views, t))
    setIsDefaultName(true)
    setCreateType("grid")
    setFormStartMode("existing")
    setLocalError(null)
    setPanel("create")
  }
  const run = async (operation: () => Promise<void>, after?: () => void) => {
    setLocalError(null)
    setBusy(true)
    try {
      await operation()
      setLocalError(null)
      after?.()
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : t("Unable to update view")
      )
    } finally {
      setBusy(false)
    }
  }
  const saveSettings = async (operation: () => Promise<void>) => {
    setLocalError(null)
    try {
      await operation()
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : t("Unable to update view")
      )
    }
  }
  const openManage = (view: EidosFileViewInfo) => {
    setManagedViewId(view.id)
    setName(view.name)
    setCardFieldsExpanded(false)
    setLocalError(null)
    setPanel("manage")
  }
  const create = () => {
    const nextName = name.trim()
    if (!nextName) return
    void run(
      () =>
        createType === "form" && formStartMode === "empty"
          ? onCreate(nextName, createType, {
              hiddenFields: formFields.map((field) => field.id),
            })
          : onCreate(nextName, createType),
      () => {
        setOpen(false)
        reset()
      }
    )
  }
  const selectCreateType = (type: string, label: string) => {
    setCreateType(type)
    if (isDefaultName) {
      setName(
        isEidosFileBuiltInViewType(type)
          ? defaultViewName(type, views, t)
          : nextEidosFileViewName(label, views)
      )
    }
  }
  const saveName = () => {
    const nextName = name.trim()
    if (!managedView) return
    if (!nextName || nextName === managedView.name) {
      setName(managedView.name)
      return
    }
    void saveSettings(() => onRename(managedView.id, nextName))
  }
  const openQueryControl = (kind: "filter" | "sort") => {
    setOpen(false)
    reset()
    window.setTimeout(() => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-eidos-file-query-${kind}-trigger]`
        )
        ?.click()
    }, 0)
  }
  const updateProperties = async (changes: Record<string, unknown>) => {
    if (!managedView) return
    const nextProperties = { ...(managedView.properties ?? {}), ...changes }
    await saveSettings(() =>
      onUpdate(managedView.id, {
        properties: nextProperties,
      })
    )
  }
  const toggleCardField = (fieldId: string, checked: boolean) => {
    const next = checked
      ? [...cardFieldIds, fieldId]
      : cardFieldIds.filter((candidate) => candidate !== fieldId)
    updateProperties({
      cardFields: [...new Set([...next, ...unavailableCardFieldIds])],
    })
  }
  const changeManagedLayout = (type: EidosFileBuiltInViewType) => {
    if (
      !managedView ||
      !isEidosFileBuiltInViewType(managedView.type) ||
      managedView.type === type
    ) {
      return
    }
    if (type !== "kanban" && type !== "calendar") {
      void saveSettings(() =>
        onUpdate(
          managedView.id,
          type === "form"
            ? {
                type,
                properties: {
                  title: managedView.name,
                  description: null,
                  submitLabel: "Submit",
                  successMessage: "Response recorded.",
                  fields: formFields.map((field) => ({
                    fieldId: field.id,
                    required: field.nullable === false,
                  })),
                },
              }
            : { type }
        )
      )
      return
    }
    if (type === "calendar") {
      const currentDateField = managedView.properties?.dateField
      const dateField =
        typeof currentDateField === "string" &&
        dateFields.some(
          (field) => eidosFileFieldKey(field) === currentDateField
        )
          ? currentDateField
          : dateFields[0]
            ? eidosFileFieldKey(dateFields[0])
            : undefined
      if (!dateField) return
      void saveSettings(() =>
        onUpdate(managedView.id, {
          type,
          properties: {
            ...(managedView.properties ?? {}),
            dateField,
            calendarLayout: eidosFileCalendarLayout(
              managedView.properties?.calendarLayout
            ),
          },
        })
      )
      return
    }
    const currentGroup = managedView.properties?.groupField
    const groupField =
      typeof currentGroup === "string" &&
      selectFields.some((field) => eidosFileFieldKey(field) === currentGroup)
        ? currentGroup
        : selectFields[0]
          ? eidosFileFieldKey(selectFields[0])
          : undefined
    if (!groupField) return
    void saveSettings(() =>
      onUpdate(managedView.id, {
        type,
        properties: {
          ...(managedView.properties ?? {}),
          groupField,
        },
      })
    )
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) reset()
        else if (triggerMode === "create") prepareCreate()
      }}
    >
      {triggerMode === "context" ? (
        contextAnchorStyle ? (
          <PopoverAnchor asChild>
            <span
              data-eidos-file-view-context-anchor
              aria-hidden="true"
              style={contextAnchorStyle}
            />
          </PopoverAnchor>
        ) : null
      ) : (
        <PopoverTrigger asChild>
          {triggerMode === "current" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 max-w-44 gap-1.5 px-2 text-xs"
              disabled={disabled}
            >
              <EidosFileViewTypeIcon
                type={activeView?.type ?? "grid"}
                className="h-3.5 w-3.5 shrink-0"
              />
              <span className="truncate">{activeView?.name ?? t("Views")}</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-full w-8 shrink-0 rounded-none text-muted-foreground hover:text-foreground"
              aria-label={
                triggerMode === "create"
                  ? t("Add Eidos File view")
                  : t("Manage Eidos File views")
              }
              title={
                triggerMode === "create" ? t("New view") : t("Manage views")
              }
              disabled={disabled}
            >
              {triggerMode === "create" ? (
                <Plus className="h-3.5 w-3.5" />
              ) : (
                <MoreHorizontal className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
        </PopoverTrigger>
      )}
      <PopoverContent
        align={triggerMode === "current" ? "end" : "start"}
        className={cn(
          "max-h-[min(42rem,calc(100vh-2rem))] max-w-[calc(100vw-1rem)] overflow-y-auto",
          panel === "actions"
            ? "eidos-view-action-menu p-1"
            : "eidos-settings-popover p-0.5",
          panel === "manage"
            ? "w-72"
            : panel === "rename"
              ? "w-72"
              : panel === "actions"
                ? "w-[13.75rem]"
                : "w-72"
        )}
      >
        {panel === "actions" && managedView ? (
          <div
            role="menu"
            aria-label={managedView.name}
            className="grid"
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
                return
              event.preventDefault()
              const items = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "button:enabled"
                )
              )
              const index = items.indexOf(
                document.activeElement as HTMLButtonElement
              )
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? items.length - 1
                    : (index +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        items.length) %
                      items.length
              items[next]?.focus()
            }}
          >
            <button
              type="button"
              role="menuitem"
              disabled={disabled || busy}
              aria-disabled={disabled || busy || undefined}
              data-disabled={disabled || busy ? "" : undefined}
              className="eidos-view-action-menu-item"
              onClick={() => setPanel("rename")}
            >
              <Pencil />
              {t("Rename")}
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={disabled || busy}
              aria-disabled={disabled || busy || undefined}
              data-disabled={disabled || busy ? "" : undefined}
              className="eidos-view-action-menu-item"
              onClick={() => setPanel("manage")}
            >
              <Settings2 />
              {t("Edit")}
              <ChevronRight className="ml-auto" />
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={disabled || busy}
              aria-disabled={disabled || busy || undefined}
              data-disabled={disabled || busy ? "" : undefined}
              className="eidos-view-action-menu-item"
              onClick={() =>
                void run(
                  () => onDuplicate(managedView.id),
                  () => {
                    setOpen(false)
                    reset()
                  }
                )
              }
            >
              <Copy />
              {t("Duplicate")}
            </button>
            {onExportView ? (
              <button
                type="button"
                role="menuitem"
                disabled={disabled || busy || exportingView}
                aria-disabled={disabled || busy || exportingView || undefined}
                data-disabled={
                  disabled || busy || exportingView ? "" : undefined
                }
                className="eidos-view-action-menu-item"
                onClick={() => {
                  setOpen(false)
                  reset()
                  void onExportView()
                }}
              >
                <FileDown />
                {exportingView ? t("Exporting CSV…") : t("Export as CSV")}
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              disabled={
                disabled ||
                busy ||
                views.length <= 1 ||
                (managedView.type === "grid" && gridViewCount <= 1)
              }
              aria-disabled={
                disabled ||
                busy ||
                views.length <= 1 ||
                (managedView.type === "grid" && gridViewCount <= 1)
                  ? true
                  : undefined
              }
              data-disabled={
                disabled ||
                busy ||
                views.length <= 1 ||
                (managedView.type === "grid" && gridViewCount <= 1)
                  ? ""
                  : undefined
              }
              title={
                managedView.type === "grid" && gridViewCount <= 1
                  ? t("A table must keep one Grid view")
                  : views.length <= 1
                    ? t("A table must keep one view")
                    : undefined
              }
              className="eidos-view-action-menu-item"
              data-tone="destructive"
              onClick={() => setPanel("delete")}
            >
              <Trash2 />
              {t("Delete")}
            </button>
          </div>
        ) : null}
        {panel === "list" ? (
          <>
            <div className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {t("Views")}
            </div>
            <SortableContainer
              items={views}
              optimistic={false}
              disabled={Boolean(disabled) || busy}
              onReorder={(next) =>
                void run(() => onReorder(next.map((view) => view.id)))
              }
              className="max-h-64 space-y-0.5 overflow-x-hidden overflow-y-auto"
              renderItem={(view) => {
                const supported =
                  isEidosFileBuiltInViewType(view.type) ||
                  Boolean(eidosFilePluginContributionId(view.type))
                return (
                  <SortableSelectorRow
                    id={view.id}
                    label={t("Reorder {name} view", { name: view.name })}
                    disabled={Boolean(disabled) || busy}
                    selected={view.id === activeView?.id}
                  >
                    <button
                      type="button"
                      className="flex h-8 min-w-0 flex-1 items-center gap-2 px-1.5 text-left text-xs disabled:cursor-not-allowed disabled:opacity-55"
                      disabled={!supported}
                      onClick={() => {
                        onSelect(view.id)
                        setOpen(false)
                      }}
                    >
                      <EidosFileViewTypeIcon
                        type={view.type}
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {view.name}
                      </span>
                      {!supported ? (
                        <span className="text-[10px] capitalize text-muted-foreground">
                          {view.type}
                        </span>
                      ) : view.id === activeView?.id ? (
                        <Check className="h-3.5 w-3.5 shrink-0" />
                      ) : null}
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="mr-0.5 h-7 w-7 shrink-0 text-muted-foreground opacity-0 hover:bg-background group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={t("Manage {name} view", { name: view.name })}
                      onClick={() => openManage(view)}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </Button>
                  </SortableSelectorRow>
                )
              }}
            />
            <div className="mt-1 border-t pt-1">
              <button
                type="button"
                className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs hover:bg-accent"
                onClick={prepareCreate}
              >
                <Plus className="h-3.5 w-3.5" />
                {t("New view")}
              </button>
              {viewAction}
            </div>
          </>
        ) : null}

        {panel === "create" ? (
          <div className="p-1.5">
            <button
              type="button"
              className="mb-3 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() =>
                setPanel(triggerMode === "context" ? "actions" : "list")
              }
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {t("Views")}
            </button>
            <label
              className="text-xs font-medium"
              htmlFor="eidos-file-view-name"
            >
              {t("View name")}
            </label>
            <Input
              id="eidos-file-view-name"
              autoFocus
              className="mt-1.5 h-8 text-xs"
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setIsDefaultName(false)
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") create()
              }}
            />
            <div className="mt-3 grid gap-1.5">
              <p className="text-xs font-medium">{t("Layout")}</p>
              <EidosFileViewCreateTypePicker
                value={
                  isEidosFileBuiltInViewType(createType) ? createType : null
                }
                disabled={busy}
                hasSelectField={selectFields.length > 0}
                hasDateField={dateFields.length > 0}
                hasFormField={formFields.length > 0}
                onChange={(type) => {
                  selectCreateType(
                    type,
                    VIEW_TYPES.find((candidate) => candidate.type === type)
                      ?.label ?? "View"
                  )
                }}
              />
              {createType === "form" ? (
                <fieldset className="mt-2 grid gap-1.5 border-t pt-3">
                  <legend className="text-xs font-medium">
                    {t("Initial questions")}
                  </legend>
                  <div className="divide-y overflow-hidden rounded-md border border-border/70">
                    <label
                      className={cn(
                        "flex min-h-12 cursor-pointer items-center gap-2.5 px-3 py-2 outline-hidden hover:bg-accent focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring",
                        formStartMode === "existing" && "bg-accent"
                      )}
                      htmlFor={formExistingFieldsId}
                    >
                      <input
                        id={formExistingFieldsId}
                        type="radio"
                        name="eidos-file-form-start"
                        value="existing"
                        checked={formStartMode === "existing"}
                        disabled={busy}
                        className="h-3.5 w-3.5 accent-primary"
                        onChange={() => setFormStartMode("existing")}
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium">
                          {t("Include existing fields")}
                        </span>
                        <span className="block text-[10px] leading-4 text-muted-foreground">
                          {t("Supported table fields: {count}", {
                            count: formFields.length,
                          })}
                        </span>
                      </span>
                    </label>
                    <label
                      className={cn(
                        "flex min-h-12 cursor-pointer items-center gap-2.5 px-3 py-2 outline-hidden hover:bg-accent focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring",
                        formStartMode === "empty" && "bg-accent"
                      )}
                      htmlFor={formEmptyId}
                    >
                      <input
                        id={formEmptyId}
                        type="radio"
                        name="eidos-file-form-start"
                        value="empty"
                        checked={formStartMode === "empty"}
                        disabled={busy}
                        className="h-3.5 w-3.5 accent-primary"
                        onChange={() => setFormStartMode("empty")}
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium">
                          {t("Start from scratch")}
                        </span>
                        <span className="block text-[10px] leading-4 text-muted-foreground">
                          {t("Add questions after creating the form.")}
                        </span>
                      </span>
                    </label>
                  </div>
                </fieldset>
              ) : null}
              {availablePluginViews.length > 0 ? (
                <div className="mt-3 border-t pt-2.5">
                  <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {t("Plugins")}
                  </p>
                  <div
                    className="grid grid-cols-4 gap-1.5"
                    role="group"
                    aria-label={t("Plugins")}
                  >
                    {availablePluginViews.map((pluginView) => {
                      const Icon = pluginView.icon ?? Puzzle
                      const type = eidosFilePluginViewType(pluginView.id)
                      const isSelected = createType === type
                      return (
                        <button
                          key={pluginView.id}
                          type="button"
                          className={cn(
                            "grid min-h-16 place-items-center content-center gap-1 rounded-md border border-border/70 px-1.5 text-center outline-hidden hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
                            isSelected && "border-foreground/30 bg-accent"
                          )}
                          aria-pressed={isSelected}
                          disabled={busy}
                          title={
                            pluginView.description ??
                            pluginView.pluginDisplayName ??
                            pluginView.extensionDisplayName ??
                            pluginView.displayName
                          }
                          onClick={() =>
                            selectCreateType(type, pluginView.displayName)
                          }
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="max-w-full truncate text-[11px]">
                            {pluginView.displayName}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="mt-3 flex justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setPanel("list")}
              >
                {t("Cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 text-xs"
                disabled={busy || !name.trim()}
                onClick={create}
              >
                {t("Create")}
              </Button>
            </div>
          </div>
        ) : null}

        {(panel === "manage" || panel === "rename") && managedView ? (
          <div className="eidos-view-settings">
            <div className="sticky top-0 z-10 flex min-h-9 items-center gap-1.5 bg-popover px-1">
              <button
                type="button"
                className="flex h-7 items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                onClick={() =>
                  setPanel(triggerMode === "context" ? "actions" : "list")
                }
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t("Back")}
              </button>
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                <EidosFileViewTypeIcon
                  type={managedView.type}
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{managedView.name}</span>
              </span>
            </div>

            <EidosFileViewSettingRow
              htmlFor="eidos-file-managed-view-name"
              label={t("Name")}
            >
              <Input
                id="eidos-file-managed-view-name"
                autoFocus={panel === "rename" || Boolean(request?.focusName)}
                className="h-7 w-full min-w-0 text-xs"
                value={name}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
                onBlur={saveName}
                onFocus={(event) => {
                  if (panel === "rename" || request?.focusName)
                    event.currentTarget.select()
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur()
                }}
              />
            </EidosFileViewSettingRow>

            {panel === "manage" ? (
              <>
                <EidosFileViewSettingRow label={t("Layout")}>
                  {isEidosFileBuiltInViewType(managedView.type) ? (
                    <Select
                      value={managedView.type}
                      disabled={busy}
                      onValueChange={(type) => {
                        if (isEidosFileBuiltInViewType(type))
                          changeManagedLayout(type)
                      }}
                    >
                      <SelectTrigger
                        className="eidos-view-settings-select-trigger h-7 w-full min-w-0 text-xs"
                        aria-label={t("View layout")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {VIEW_TYPES.map((candidate) => (
                          <SelectItem
                            key={candidate.type}
                            value={candidate.type}
                            disabled={
                              (candidate.type === "kanban" &&
                                selectFields.length === 0) ||
                              (candidate.type === "calendar" &&
                                dateFields.length === 0) ||
                              (candidate.type === "form" &&
                                formFields.length === 0)
                            }
                          >
                            <span className="flex items-center gap-2">
                              <EidosFileViewTypeIcon
                                type={candidate.type}
                                className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                              />
                              {t(candidate.label)}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="truncate capitalize text-muted-foreground">
                      {managedView.type}
                    </span>
                  )}
                </EidosFileViewSettingRow>

                {managedView.type !== "form" ? (
                  <>
                    <EidosFileViewSettingRow label={t("Sort")}>
                      <button
                        type="button"
                        className="flex h-7 w-full items-center justify-end gap-1.5 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label={t("Sort")}
                        disabled={
                          disabled ||
                          busy ||
                          managedView.queryStatus === "unsupported"
                        }
                        onClick={() => openQueryControl("sort")}
                      >
                        <ArrowUpDown className="h-3.5 w-3.5" />
                        <span>
                          {managedView.sorts.length
                            ? managedView.sorts.length
                            : null}
                        </span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </EidosFileViewSettingRow>
                    <EidosFileViewSettingRow label={t("Filter")}>
                      <button
                        type="button"
                        className="flex h-7 w-full items-center justify-end gap-1.5 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label={t("Filter")}
                        disabled={
                          disabled ||
                          busy ||
                          managedView.queryStatus === "unsupported"
                        }
                        onClick={() => openQueryControl("filter")}
                      >
                        <Filter className="h-3.5 w-3.5" />
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </EidosFileViewSettingRow>
                  </>
                ) : null}

                <EidosFileViewSettingsDivider />

                {ManagedPluginSettings ? (
                  <div className="eidos-plugin-view-settings px-1.5 py-1">
                    <ManagedPluginSettings
                      fields={fields}
                      view={managedView}
                      disabled={Boolean(disabled || busy)}
                      inline
                      onUpdate={(plugin) => updateProperties({ plugin })}
                    />
                  </div>
                ) : null}

                {managedView.type === "grid" ? (
                  <>
                    <EidosFileViewSettingRow label={t("Row density")}>
                      <Select
                        value={
                          typeof managedView.properties?.rowDensity === "string"
                            ? managedView.properties.rowDensity
                            : "standard"
                        }
                        disabled={busy}
                        onValueChange={(rowDensity) =>
                          updateProperties({ rowDensity })
                        }
                      >
                        <SelectTrigger
                          className="eidos-view-settings-select-trigger h-7 w-full text-xs"
                          aria-label={t("Grid row density")}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="compact">
                            {t("Compact")}
                          </SelectItem>
                          <SelectItem value="standard">
                            {t("Standard")}
                          </SelectItem>
                          <SelectItem value="comfortable">
                            {t("Comfortable")}
                          </SelectItem>
                          <SelectItem value="huge">{t("Huge")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </EidosFileViewSettingRow>
                    <EidosFileViewSettingRow
                      htmlFor={wrapTextId}
                      label={t("Wrap text")}
                    >
                      <Switch
                        id={wrapTextId}
                        aria-label={t("Wrap text")}
                        checked={managedView.properties?.textWrapping === true}
                        disabled={busy}
                        onCheckedChange={(textWrapping) =>
                          updateProperties({ textWrapping })
                        }
                      />
                    </EidosFileViewSettingRow>
                    <EidosFileViewSettingRow
                      htmlFor={showVerticalLinesId}
                      label={t("Show vertical lines")}
                    >
                      <Switch
                        id={showVerticalLinesId}
                        aria-label={t("Show vertical lines")}
                        checked={
                          managedView.properties?.showVerticalLines !== false
                        }
                        disabled={busy}
                        onCheckedChange={(showVerticalLines) =>
                          updateProperties({ showVerticalLines })
                        }
                      />
                    </EidosFileViewSettingRow>
                  </>
                ) : null}

                {managedView.type === "kanban" ? (
                  <>
                    <EidosFileViewSettingRow
                      description={
                        selectFields.length === 0
                          ? t(
                              "Add a Select field before configuring this Kanban."
                            )
                          : undefined
                      }
                      label={t("Group by")}
                    >
                      <Select
                        value={
                          typeof managedView.properties?.groupField === "string"
                            ? managedView.properties.groupField
                            : undefined
                        }
                        disabled={busy || selectFields.length === 0}
                        onValueChange={(groupField) =>
                          updateProperties({ groupField })
                        }
                      >
                        <SelectTrigger
                          className="eidos-view-settings-select-trigger h-7 w-full text-xs"
                          aria-label={t("Kanban group field")}
                        >
                          <SelectValue
                            placeholder={t("Choose a Select field")}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {selectFields.map((field) => (
                            <SelectItem
                              key={eidosFileFieldKey(field)}
                              value={eidosFileFieldKey(field)}
                            >
                              {field.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </EidosFileViewSettingRow>
                    <EidosFileViewSettingRow
                      htmlFor={showEmptyGroupsId}
                      label={t("Show empty groups")}
                    >
                      <Switch
                        id={showEmptyGroupsId}
                        aria-label={t("Show empty groups")}
                        checked={
                          managedView.properties?.showEmptyGroups !== false
                        }
                        disabled={busy}
                        onCheckedChange={(showEmptyGroups) =>
                          updateProperties({ showEmptyGroups })
                        }
                      />
                    </EidosFileViewSettingRow>

                    <EidosFileViewSettingsDivider />
                  </>
                ) : null}

                {managedView.type === "calendar" ? (
                  <>
                    <EidosFileViewSettingRow label={t("Calendar layout")}>
                      <Select
                        value={eidosFileCalendarLayout(
                          managedView.properties?.calendarLayout
                        )}
                        disabled={busy}
                        onValueChange={(calendarLayout) =>
                          updateProperties({
                            calendarLayout:
                              eidosFileCalendarLayout(calendarLayout),
                          })
                        }
                      >
                        <SelectTrigger
                          className="eidos-view-settings-select-trigger h-7 w-full text-xs"
                          aria-label={t("Calendar layout")}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="month">{t("Month")}</SelectItem>
                          <SelectItem value="week">{t("Week")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </EidosFileViewSettingRow>
                    <EidosFileViewSettingRow
                      description={
                        dateFields.length === 0
                          ? t(
                              "Add a Date or Date & time field before configuring this Calendar."
                            )
                          : undefined
                      }
                      label={t("Date field")}
                    >
                      <Select
                        value={
                          typeof managedView.properties?.dateField === "string"
                            ? managedView.properties.dateField
                            : dateFields[0]
                              ? eidosFileFieldKey(dateFields[0])
                              : undefined
                        }
                        disabled={busy || dateFields.length === 0}
                        onValueChange={(dateField) =>
                          updateProperties({ dateField })
                        }
                      >
                        <SelectTrigger
                          className="eidos-view-settings-select-trigger h-7 w-full text-xs"
                          aria-label={t("Calendar date field")}
                        >
                          <SelectValue placeholder={t("Choose a date field")} />
                        </SelectTrigger>
                        <SelectContent>
                          {dateFields.map((field) => (
                            <SelectItem
                              key={eidosFileFieldKey(field)}
                              value={eidosFileFieldKey(field)}
                            >
                              {eidosFileFieldDisplayName(field)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </EidosFileViewSettingRow>
                  </>
                ) : null}

                {managedView.type === "form" ? (
                  <>
                    <EidosFileViewSettingRow
                      htmlFor="eidos-file-form-title"
                      label={t("Form title")}
                    >
                      <Input
                        key={`${managedView.id}-form-title`}
                        id="eidos-file-form-title"
                        className="h-7 w-full text-xs"
                        defaultValue={formTitle}
                        disabled={busy}
                        onBlur={(event) => {
                          const title = event.currentTarget.value.trim()
                          if (title && title !== formTitle)
                            updateProperties({ title })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur()
                        }}
                      />
                    </EidosFileViewSettingRow>
                    <EidosFileViewSettingRow
                      htmlFor="eidos-file-form-description"
                      label={t("Description")}
                    >
                      <Input
                        key={`${managedView.id}-form-description`}
                        id="eidos-file-form-description"
                        className="h-7 w-full text-xs"
                        defaultValue={formDescription}
                        disabled={busy}
                        onBlur={(event) => {
                          const description = event.currentTarget.value.trim()
                          if (description !== formDescription)
                            updateProperties({
                              description: description || null,
                            })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur()
                        }}
                      />
                    </EidosFileViewSettingRow>

                    <EidosFileViewSettingsDivider />

                    <EidosFileViewSettingRow
                      htmlFor="eidos-file-form-submit-label"
                      label={t("Submit label")}
                    >
                      <Input
                        key={`${managedView.id}-form-submit-label`}
                        id="eidos-file-form-submit-label"
                        className="h-7 w-full text-xs"
                        defaultValue={formSubmitLabel}
                        disabled={busy}
                        onBlur={(event) => {
                          const submitLabel = event.currentTarget.value.trim()
                          if (submitLabel && submitLabel !== formSubmitLabel)
                            updateProperties({ submitLabel })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur()
                        }}
                      />
                    </EidosFileViewSettingRow>
                    <EidosFileViewSettingRow
                      htmlFor="eidos-file-form-success-message"
                      label={t("Success message")}
                    >
                      <Input
                        key={`${managedView.id}-form-success-message`}
                        id="eidos-file-form-success-message"
                        className="h-7 w-full text-xs"
                        defaultValue={formSuccessMessage}
                        disabled={busy}
                        onBlur={(event) => {
                          const successMessage =
                            event.currentTarget.value.trim()
                          if (
                            successMessage &&
                            successMessage !== formSuccessMessage
                          )
                            updateProperties({ successMessage })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur()
                        }}
                      />
                    </EidosFileViewSettingRow>
                  </>
                ) : null}

                {triggerMode !== "context" ? (
                  <>
                    <EidosFileViewSettingsDivider />
                    <EidosFileViewSettingRow label={t("Actions")}>
                      <div className="grid w-full gap-1">
                        <button
                          type="button"
                          className="flex h-7 items-center justify-end gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                          disabled={busy}
                          onClick={() =>
                            void run(
                              () => onDuplicate(managedView.id),
                              () => {
                                setOpen(false)
                                reset()
                              }
                            )
                          }
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {t("Duplicate")}
                        </button>
                        <button
                          type="button"
                          className="flex h-7 items-center justify-end gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={
                            busy ||
                            views.length <= 1 ||
                            (managedView.type === "grid" && gridViewCount <= 1)
                          }
                          title={
                            managedView.type === "grid" && gridViewCount <= 1
                              ? t("A table must keep one Grid view")
                              : undefined
                          }
                          onClick={() => setPanel("delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("Delete")}
                        </button>
                      </div>
                    </EidosFileViewSettingRow>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        {panel === "manage" &&
        managedView &&
        (managedView.type === "gallery" || managedView.type === "kanban") ? (
          <div>
            <EidosFileViewSettingRow label={t("Card fields")}>
              <button
                type="button"
                className="flex h-7 items-center justify-end gap-1.5 rounded px-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                aria-label={t("Card fields")}
                aria-expanded={cardFieldsExpanded}
                aria-controls={cardFieldsId}
                onClick={() => setCardFieldsExpanded((expanded) => !expanded)}
              >
                {selectedCardFields.length}/{cardCandidateFields.length}
                <ChevronRight
                  className={cn(
                    "h-3.5 w-3.5 transition-transform",
                    cardFieldsExpanded && "rotate-90"
                  )}
                />
              </button>
            </EidosFileViewSettingRow>
            <div
              id={cardFieldsId}
              hidden={!cardFieldsExpanded}
              className="mx-1.5 my-1 max-h-48 overflow-x-hidden overflow-y-auto"
            >
              {cardCandidateFields.length > 0 ? (
                <>
                  <SortableContainer
                    items={selectedCardFields.map((field) => ({
                      id: eidosFileFieldKey(field),
                      field,
                    }))}
                    optimistic={false}
                    disabled={busy}
                    onReorder={(next) =>
                      updateProperties({
                        cardFields: [
                          ...next.map(({ id }) => id),
                          ...unavailableCardFieldIds,
                        ],
                      })
                    }
                    className="grid gap-0.5"
                    renderItem={({ id: fieldId, field }) => (
                      <SortableSelectorRow
                        id={fieldId}
                        label={t("Reorder {field}", {
                          field: field.name,
                        })}
                        disabled={busy}
                      >
                        <label className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-1 text-xs">
                          <input
                            type="checkbox"
                            className="accent-primary"
                            checked
                            disabled={busy}
                            aria-label={t("Show {field} on cards", {
                              field: field.name,
                            })}
                            onChange={(event) =>
                              toggleCardField(
                                fieldId,
                                event.currentTarget.checked
                              )
                            }
                          />
                          <span className="truncate">{field.name}</span>
                        </label>
                      </SortableSelectorRow>
                    )}
                  />
                  {unselectedCardFields.map((field) => {
                    const fieldId = eidosFileFieldKey(field)
                    return (
                      <div
                        key={fieldId}
                        className="flex h-7 items-center rounded px-1.5 hover:bg-accent"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            className="accent-primary"
                            checked={false}
                            disabled={busy}
                            aria-label={t("Show {field} on cards", {
                              field: field.name,
                            })}
                            onChange={(event) =>
                              toggleCardField(
                                fieldId,
                                event.currentTarget.checked
                              )
                            }
                          />
                          <span className="truncate">{field.name}</span>
                        </label>
                      </div>
                    )
                  })}
                </>
              ) : (
                <p className="px-1.5 py-3 text-[11px] text-muted-foreground">
                  {t("No fields are available for cards.")}
                </p>
              )}
            </div>

            <EidosFileViewSettingsDivider />

            {managedView.type === "gallery" ? (
              <EidosFileViewSettingRow label={t("Cover only")}>
                <Switch
                  aria-label={t("Cover only")}
                  checked={managedView.properties?.cardDisplay === "cover-only"}
                  disabled={busy}
                  onCheckedChange={(coverOnly) =>
                    updateProperties({
                      cardDisplay: coverOnly ? "cover-only" : "standard",
                      ...(coverOnly &&
                      !managedView.properties?.coverField &&
                      coverFields[0]
                        ? { coverField: eidosFileFieldKey(coverFields[0]) }
                        : {}),
                    })
                  }
                />
              </EidosFileViewSettingRow>
            ) : null}

            <EidosFileViewSettingRow
              description={
                coverFields.length === 0
                  ? t(
                      "Add a File field or set a URL field's Display to Image to use card covers."
                    )
                  : undefined
              }
              label={t("Card cover")}
            >
              <Select
                value={
                  typeof managedView.properties?.coverField === "string"
                    ? managedView.properties.coverField
                    : "__none__"
                }
                disabled={busy}
                onValueChange={(coverField) =>
                  updateProperties({
                    coverField: coverField === "__none__" ? null : coverField,
                  })
                }
              >
                <SelectTrigger
                  className="eidos-view-settings-select-trigger h-7 w-full text-xs"
                  aria-label={t("{view} card cover", {
                    view:
                      managedView.type === "kanban"
                        ? t("Kanban")
                        : t("Gallery"),
                  })}
                >
                  <SelectValue placeholder={t("No cover")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("No cover")}</SelectItem>
                  {coverFields.map((field) => (
                    <SelectItem
                      key={eidosFileFieldKey(field)}
                      value={eidosFileFieldKey(field)}
                    >
                      {field.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </EidosFileViewSettingRow>

            {managedView.properties?.coverField ? (
              <EidosFileViewSettingRow
                htmlFor={fitImageId}
                label={t("Fit image")}
              >
                <Switch
                  id={fitImageId}
                  aria-label={t("Fit image")}
                  checked={
                    createEidosFileRecordCardLayout(fields, managedView)
                      .fitContent
                  }
                  disabled={busy}
                  onCheckedChange={(fitImage) =>
                    updateProperties({
                      coverFit: fitImage ? "contain" : "cover",
                    })
                  }
                />
              </EidosFileViewSettingRow>
            ) : null}

            <EidosFileViewSettingRow label={t("Card size")}>
              <Select
                value={cardSize}
                disabled={busy}
                onValueChange={(cardSize) =>
                  updateProperties({
                    cardSize:
                      cardSize === "small" ||
                      cardSize === "large" ||
                      cardSize === "medium"
                        ? cardSize
                        : "medium",
                  })
                }
              >
                <SelectTrigger
                  className="eidos-view-settings-select-trigger h-7 w-full text-xs"
                  aria-label={t("Card size")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="small">{t("small")}</SelectItem>
                  <SelectItem value="medium">{t("medium")}</SelectItem>
                  <SelectItem value="large">{t("large")}</SelectItem>
                </SelectContent>
              </Select>
            </EidosFileViewSettingRow>

            <EidosFileViewSettingRow
              description={t("Keep cards focused on populated properties.")}
              htmlFor={hideEmptyFieldsId}
              label={t("Hide empty fields")}
            >
              <Switch
                id={hideEmptyFieldsId}
                aria-label={t("Hide empty fields")}
                checked={managedView.properties?.hideEmptyFields !== false}
                disabled={busy}
                onCheckedChange={(hideEmptyFields) =>
                  updateProperties({ hideEmptyFields })
                }
              />
            </EidosFileViewSettingRow>
          </div>
        ) : null}

        {panel === "delete" && managedView ? (
          <div className="p-2">
            <p className="text-sm font-medium">
              {t("Delete “{name}”?", { name: managedView.name })}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {t(
                "This removes the saved layout, filters, and sorts. Table records are not deleted."
              )}
            </p>
            <div className="mt-3 flex justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                disabled={busy}
                onClick={() =>
                  setPanel(triggerMode === "context" ? "actions" : "manage")
                }
              >
                {t("Cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-7 text-xs"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => onDelete(managedView.id),
                    () => {
                      setOpen(false)
                      reset()
                    }
                  )
                }
              >
                {t("Delete")}
              </Button>
            </div>
          </div>
        ) : null}

        {localError ? (
          <p
            className="mx-2 mb-1 mt-2 break-words text-xs text-destructive"
            role="alert"
          >
            {localError}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
