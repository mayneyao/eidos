import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type {
  EidosFileFieldInfo,
  EidosFileTableInfo,
  EidosFileTableSnapshot,
} from "@eidos.space/eidos-file"
import { FileDown, LoaderCircle, Pencil, Settings2, Trash2 } from "lucide-react"

import { EidosFileSheetTabStrip } from "./eidos-file-editor-chrome"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "./ui/context-menu"
import {
  Button,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"
import { SettingsRow } from "./ui/settings"
import { useEidosFileUI } from "./context"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import {
  eidosFileFieldKey,
  isEidosFileRecordLabelEligible,
  isEidosFileRecordLabelField,
  isEidosFileContentFieldEligible,
} from "./eidos-file-field-visibility"

export interface EidosFileSheetTabActions {
  canDelete: boolean
  delete: () => void
  deleteDisabledReason?: string
  disabled: boolean
  exportCsv?: () => void
  exportDisabled: boolean
  exportingCsv: boolean
  rename: () => void
  settings?: () => void
}

export type EidosFileSheetTabRenderer = (
  table: EidosFileTableInfo,
  tab: ReactNode,
  actions: EidosFileSheetTabActions
) => ReactNode

export interface EidosFileSheetTabsProps {
  tables: EidosFileTableInfo[]
  tableSnapshots?: readonly EidosFileTableSnapshot[]
  activeTableId: string | null
  disabled?: boolean
  status?: ReactNode
  createAction?: ReactNode
  onSelect: (tableId: string) => void
  onReorder?: (tableIds: string[]) => Promise<void> | void
  onRename?: (table: EidosFileTableInfo, name: string) => Promise<void> | void
  onDelete?: (table: EidosFileTableInfo) => Promise<void> | void
  onExportCsv?: (table: EidosFileTableInfo) => Promise<void> | void
  onSetRecordLabel?: (
    table: EidosFileTableSnapshot,
    field: EidosFileFieldInfo
  ) => Promise<void> | void
  onUpdateTableSettings?: (
    table: EidosFileTableSnapshot,
    changes: {
      recordLabelFieldId: string
      contentFieldId: string | null
    }
  ) => Promise<void> | void
  onExportError?: (error: unknown) => void
  renderTab?: EidosFileSheetTabRenderer
}

type TableEditor =
  | { mode: "rename"; table: EidosFileTableInfo }
  | { mode: "settings"; snapshot: EidosFileTableSnapshot }

function EidosFileSheetTabContextMenu({
  tab,
  actions,
}: {
  tab: ReactNode
  actions: EidosFileSheetTabActions
}) {
  const { translate: t } = useEidosFileUI()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    window.addEventListener("keydown", closeOnEscape, true)
    return () => window.removeEventListener("keydown", closeOnEscape, true)
  }, [open])

  const afterMenuClose = (action: () => void) => {
    window.setTimeout(action, 0)
  }

  return (
    <ContextMenu onOpenChange={setOpen}>
      <ContextMenuTrigger asChild>{tab}</ContextMenuTrigger>
      <ContextMenuContent
        className="w-max max-w-[calc(100vw-1rem)]"
        data-eidos-file-table-menu=""
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={() => setOpen(false)}
      >
        <ContextMenuItem
          disabled={actions.disabled}
          onSelect={() => afterMenuClose(actions.rename)}
        >
          <Pencil />
          {t("Rename table")}
        </ContextMenuItem>
        {actions.settings ? (
          <ContextMenuItem
            disabled={actions.disabled}
            onSelect={() => afterMenuClose(actions.settings!)}
          >
            <Settings2 />
            {t("Table settings")}
          </ContextMenuItem>
        ) : null}
        {actions.exportCsv ? (
          <ContextMenuItem
            disabled={actions.exportDisabled || actions.exportingCsv}
            onSelect={() => afterMenuClose(actions.exportCsv!)}
          >
            <FileDown />
            {actions.exportingCsv
              ? t("Exporting CSV…")
              : t("Export entire table as CSV")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem
          className="text-destructive focus:text-destructive"
          disabled={!actions.canDelete}
          title={actions.deleteDisabledReason}
          onSelect={() => afterMenuClose(actions.delete)}
        >
          <Trash2 />
          {t("Delete table")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

export function EidosFileSheetTabs({
  tables,
  tableSnapshots,
  activeTableId,
  disabled = false,
  status,
  createAction,
  onSelect,
  onReorder,
  onRename,
  onDelete,
  onExportCsv,
  onSetRecordLabel,
  onUpdateTableSettings,
  onExportError,
  renderTab,
}: EidosFileSheetTabsProps) {
  const { translate: t } = useEidosFileUI()
  const rootRef = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<TableEditor | null>(null)
  const anchor = useRef<HTMLButtonElement | null>(null)
  const restoreTabFocus = useRef(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const settingsTarget = editor?.mode === "settings" ? editor.snapshot : null
  const [deleteTarget, setDeleteTarget] = useState<EidosFileTableInfo | null>(
    null
  )
  const [exportingTableId, setExportingTableId] = useState<string | null>(null)
  const [recordLabelFieldId, setRecordLabelFieldId] = useState("")
  const [contentFieldId, setContentFieldId] = useState("__none__")
  const [name, setName] = useState("")
  const [busy, setBusy] = useState<"rename" | "delete" | "settings" | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  useEidosFilePendingEdit(Boolean(editor || deleteTarget || busy))
  const nameId = useId()
  const recordLabelTrigger = useRef<HTMLButtonElement>(null)
  const recordLabelId = useId()
  const contentId = useId()
  const errorId = useId()

  const recordLabelFields = useMemo(
    () => settingsTarget?.fields.filter(isEidosFileRecordLabelEligible) ?? [],
    [settingsTarget]
  )
  const currentRecordLabelFieldId = useMemo(() => {
    const field = settingsTarget?.fields.find(isEidosFileRecordLabelField)
    return field ? eidosFileFieldKey(field) : ""
  }, [settingsTarget])
  const contentFields = useMemo(
    () => settingsTarget?.fields.filter(isEidosFileContentFieldEligible) ?? [],
    [settingsTarget]
  )
  const currentContentFieldId =
    settingsTarget?.table.contentFieldId ?? "__none__"

  const openEditor = (next: TableEditor) => {
    if (disabled || busy) return
    const table = next.mode === "rename" ? next.table : next.snapshot.table
    const tab = Array.from(
      rootRef.current?.querySelectorAll<HTMLButtonElement>(
        "[data-eidos-file-table-id]"
      ) ?? []
    ).find((candidate) => candidate.dataset.eidosFileTableId === table.id)
    if (!tab) return
    anchor.current = tab
    restoreTabFocus.current = true
    if (next.mode === "rename") {
      setName(table.name)
    } else {
      const label = next.snapshot.fields.find(isEidosFileRecordLabelField)
      setRecordLabelFieldId(label ? eidosFileFieldKey(label) : "")
      setContentFieldId(table.contentFieldId ?? "__none__")
    }
    setError(null)
    setEditor(next)
  }

  const submitRename = async (table: EidosFileTableInfo) => {
    const trimmed = name.trim()
    if (!onRename || busy || !trimmed || trimmed === table.name) {
      return
    }
    setBusy("rename")
    setError(null)
    try {
      await onRename(table, trimmed)
      setEditor(null)
    } catch (renameError) {
      setError(
        renameError instanceof Error
          ? renameError.message
          : t("Unable to rename table")
      )
    } finally {
      setBusy(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget || !onDelete || busy) return
    setBusy("delete")
    setError(null)
    try {
      await onDelete(deleteTarget)
      setDeleteTarget(null)
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : t("Unable to delete table")
      )
    } finally {
      setBusy(null)
    }
  }

  const saveTableSettings = async () => {
    const target = settingsTarget
    const field = recordLabelFields.find(
      (candidate) => eidosFileFieldKey(candidate) === recordLabelFieldId
    )
    if (
      !target ||
      !field ||
      (!onUpdateTableSettings && !onSetRecordLabel) ||
      busy
    )
      return
    setBusy("settings")
    setError(null)
    try {
      if (onUpdateTableSettings) {
        await onUpdateTableSettings(target, {
          recordLabelFieldId,
          contentFieldId: contentFieldId === "__none__" ? null : contentFieldId,
        })
      } else {
        await onSetRecordLabel?.(target, field)
      }
      setEditor(null)
    } catch (settingsError) {
      setError(
        settingsError instanceof Error
          ? settingsError.message
          : t("Unable to update table settings")
      )
    } finally {
      setBusy(null)
    }
  }

  const saving = busy !== null
  const canSubmit =
    editor?.mode === "rename"
      ? Boolean(name.trim()) && name.trim() !== editor.table.name
      : Boolean(recordLabelFieldId) &&
        (recordLabelFieldId !== currentRecordLabelFieldId ||
          contentFieldId !== currentContentFieldId)

  return (
    <>
      <div ref={rootRef} className="contents">
        <EidosFileSheetTabStrip
          tables={tables}
          activeTableId={activeTableId}
          disabled={disabled}
          status={status}
          createAction={createAction}
          onSelect={onSelect}
          onReorder={onReorder}
          renderTab={(table, tab) => {
            const canDelete =
              !disabled && Boolean(onDelete) && tables.length > 1
            const actions: EidosFileSheetTabActions = {
              canDelete,
              delete: () => {
                if (!canDelete) return
                setError(null)
                setDeleteTarget(table)
              },
              deleteDisabledReason: disabled
                ? t("Table changes are unavailable while saving")
                : !onDelete
                  ? t("Table deletion is unavailable")
                  : tables.length <= 1
                    ? t("An Eidos File must keep one table")
                    : undefined,
              disabled: disabled || !onRename,
              exportCsv: onExportCsv
                ? () => {
                    if (disabled || exportingTableId) return
                    setExportingTableId(table.id)
                    void Promise.resolve(onExportCsv(table))
                      .catch((exportError) => onExportError?.(exportError))
                      .finally(() => setExportingTableId(null))
                  }
                : undefined,
              exportDisabled: disabled,
              exportingCsv: exportingTableId === table.id,
              rename: () => {
                if (onRename) openEditor({ mode: "rename", table })
              },
              settings:
                tableSnapshots && (onUpdateTableSettings || onSetRecordLabel)
                  ? () => {
                      const target = tableSnapshots.find(
                        (candidate) => candidate.table.id === table.id
                      )
                      if (!target) return
                      openEditor({ mode: "settings", snapshot: target })
                    }
                  : undefined,
            }
            return renderTab ? (
              renderTab(table, tab, actions)
            ) : (
              <EidosFileSheetTabContextMenu tab={tab} actions={actions} />
            )
          }}
        />
      </div>

      <Popover
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setEditor(null)
        }}
      >
        {editor && <PopoverAnchor virtualRef={anchor} />}
        <PopoverContent
          align="start"
          side="top"
          collisionPadding={8}
          aria-labelledby={titleId}
          aria-busy={saving}
          data-eidos-file-table-editor={editor?.mode}
          className="eidos-settings-popover w-72 max-w-[calc(100vw-1rem)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-2"
          onOpenAutoFocus={(event) => {
            const target = nameInput.current ?? recordLabelTrigger.current
            if (!target || target.disabled) return
            event.preventDefault()
            target.focus({ preventScroll: true })
          }}
          onEscapeKeyDown={(event) => {
            if (saving) event.preventDefault()
          }}
          onInteractOutside={(event) => {
            if (saving) event.preventDefault()
            else restoreTabFocus.current = false
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (restoreTabFocus.current)
              anchor.current?.focus({ preventScroll: true })
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!editor || saving || !canSubmit) return
              if (editor.mode === "rename") void submitRename(editor.table)
              else void saveTableSettings()
            }}
          >
            <div className="mb-1 flex min-h-7 items-center justify-between gap-2 border-b px-1.5 pb-1.5">
              <h2 id={titleId} className="shrink-0 text-sm font-medium">
                {editor?.mode === "rename"
                  ? t("Rename table")
                  : t("Table settings")}
              </h2>
              {settingsTarget && (
                <span
                  className="truncate text-muted-foreground"
                  title={settingsTarget.table.name}
                >
                  {settingsTarget.table.name}
                </span>
              )}
            </div>
            {editor?.mode === "rename" ? (
              <SettingsRow
                label={t("Name")}
                htmlFor={nameId}
                description={t(
                  "This changes the display name inside the Eidos File."
                )}
              >
                <Input
                  ref={nameInput}
                  className="eidos-field-property-control h-7 text-right"
                  id={nameId}
                  value={name}
                  disabled={saving}
                  aria-describedby={error ? errorId : undefined}
                  aria-invalid={error ? "true" : undefined}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => {
                    setName(event.target.value)
                    setError(null)
                  }}
                />
              </SettingsRow>
            ) : (
              <div className="grid gap-1">
                <SettingsRow
                  htmlFor={recordLabelId}
                  label={t("Record label field")}
                  description={t(
                    "Used to identify records in relations and cards."
                  )}
                >
                  <Select
                    value={recordLabelFieldId}
                    disabled={saving}
                    onValueChange={(value) => {
                      setRecordLabelFieldId(value)
                      setError(null)
                    }}
                  >
                    <SelectTrigger
                      ref={recordLabelTrigger}
                      id={recordLabelId}
                      className="eidos-view-settings-select-trigger h-7 w-fit"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {recordLabelFields.map((field) => (
                        <SelectItem
                          key={eidosFileFieldKey(field)}
                          value={eidosFileFieldKey(field)}
                        >
                          {field.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SettingsRow>
                <SettingsRow
                  htmlFor={contentId}
                  label={t("Content field")}
                  description={t(
                    "Opens records as pages and renders this Text field as Markdown."
                  )}
                >
                  <Select
                    value={contentFieldId}
                    disabled={saving || !onUpdateTableSettings}
                    onValueChange={(value) => {
                      setContentFieldId(value)
                      setError(null)
                    }}
                  >
                    <SelectTrigger
                      id={contentId}
                      className="eidos-view-settings-select-trigger h-7 w-fit"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">{t("None")}</SelectItem>
                      {contentFields.map((field) => (
                        <SelectItem
                          key={eidosFileFieldKey(field)}
                          value={eidosFileFieldKey(field)}
                        >
                          {field.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SettingsRow>
              </div>
            )}
            {error && (
              <p
                id={errorId}
                className="mt-2 break-words px-1.5 text-xs text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
            <div className="mt-2 flex items-center justify-end gap-2 border-t pt-2">
              <Button
                type="button"
                size="sm"
                className="h-7 text-xs"
                variant="ghost"
                disabled={saving}
                onClick={() => setEditor(null)}
              >
                {t("Cancel")}
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-7 text-xs"
                disabled={saving || !canSubmit}
              >
                {saving && (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                )}
                {editor?.mode === "rename"
                  ? saving
                    ? t("Renaming…")
                    : t("Rename")
                  : saving
                    ? t("Saving…")
                    : t("Save")}
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDeleteTarget(null)
            setError(null)
          }
        }}
      >
        <AlertDialogContent className="max-w-sm gap-3 p-4">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Delete table “{name}”?", {
                name: deleteTarget?.name ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "All rows, fields, and views in this table will be removed from the Eidos File."
              )}
            </AlertDialogDescription>
            {error ? (
              <p className="break-words text-xs text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "delete"}>
              {t("Cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={busy === "delete"}
              onClick={(event) => {
                event.preventDefault()
                void confirmDelete()
              }}
            >
              {busy === "delete" ? (
                <>
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                  {t("Deleting…")}
                </>
              ) : (
                t("Delete table")
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
