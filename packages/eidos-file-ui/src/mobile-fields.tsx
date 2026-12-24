import { useCallback, useContext, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { MobileFieldDirectory } from "./mobile-field-directory"
import { Dialog } from "radix-ui"
import {
  MobilePopoverLayer,
  Popover,
  PopoverTrigger,
  PopoverContent,
  useMobileSettingsClose,
} from "./ui/adaptive-popover"
import { ArrowLeft, Columns3, List, X, ChevronRight } from "lucide-react"
import type {
  CreateEidosFileFieldInput,
  EidosFileFormulaPreviewInput,
  EidosFileSnapshot,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  UpdateEidosFileViewInput,
} from "@eidos.space/eidos-file"
import type { EidosFileEditorDataSource } from "./data-source"
import { useEidosFileUI } from "./context"
import { EidosFileViewFieldsPopover } from "./eidos-file-view-fields-popover"
import { MobileSystemProperties } from "./mobile-system-field"
import { MobileFieldProperties } from "./mobile-field-properties"
import { EidosFileFieldDeleteDialog } from "./eidos-file-field-delete-dialog"
import { EidosFileFieldCreatePopover } from "./eidos-file-field-create-popover"
import {
  eidosFileFieldKey,
  orderedEidosFileViewFields,
} from "./eidos-file-field-visibility"

/** Mobile navigation over the shared field editors and canonical Runtime mutations. */
export function MobileFields({
  source,
  table,
  tables,
  view,
  onSnapshot,
  initial,
  onClosed,
}: {
  source: EidosFileEditorDataSource
  table: EidosFileTableSnapshot
  tables: EidosFileTableSnapshot[]
  view?: EidosFileViewInfo
  onSnapshot(snapshot: EidosFileSnapshot): void
  initial?: {
    directory?: boolean
    fieldId?: string
    create?: boolean
    position?: number
  }
  onClosed?: () => void
}) {
  const { themeName, translate: t } = useEidosFileUI()
  const closeSettings = useMobileSettingsClose()
  const layer = useContext(MobilePopoverLayer) + 10
  const [open, setOpen] = useState(Boolean(initial))
  const [selected, setSelected] = useState<string | null>(
    initial?.fieldId ?? null
  )
  const [directory, setDirectory] = useState<"manage" | "choose" | null>(
    initial?.directory ? "manage" : null
  )
  const [configureType, setConfigureType] =
    useState<CreateEidosFileFieldInput["type"]>()
  const [creating, setCreating] = useState(initial?.create ?? false)
  const [allowedTypes, setAllowedTypes] =
    useState<readonly CreateEidosFileFieldInput["type"][]>()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const pending = useRef<Promise<void> | null>(null)

  const sheet = useRef<HTMLDivElement | null>(null)
  const field = table.fields.find(
    (item) => eidosFileFieldKey(item) === selected
  )
  const [switchFrom, setSwitchFrom] = useState<string | null>(null)
  const switching = !!field && switchFrom === selected && !creating
  const [blocked, setBlocked] = useState(false)
  const position = useRef({ query: "", top: 0 })
  const previewFormula = useCallback(
    (input: EidosFileFormulaPreviewInput) =>
      source.previewFormula!(table.table.id, input),
    [source, table.table.id]
  )
  const mutate = async (action: () => Promise<EidosFileSnapshot>) => {
    if (locked.current)
      throw new Error(t("A field update is already in progress"))
    locked.current = true
    setBusy(true)
    const operation = Promise.resolve().then(action).then(onSnapshot)
    pending.current = operation
    try {
      await operation
    } finally {
      if (pending.current === operation) pending.current = null
      locked.current = false
      setBusy(false)
    }
  }
  // Browsing an unsaved grid must not create a view or advance the file revision.
  const layout = useMemo<EidosFileViewInfo>(
    () =>
      view ?? {
        id: "",
        tableId: table.table.id,
        name: t("Grid"),
        type: "grid",
        hiddenFields: [],
        orderMap: null,
        properties: null,
        query: "{}",
        filter: null,
        sorts: [],
        position: null,
        createdAt: "",
        updatedAt: "",
      },
    [view, table.table.id, t]
  )
  const createdId = useMemo(
    () => ({ current: undefined as string | undefined }),
    [source, table.table.id, view?.id]
  )
  const createGrid = async (changes: UpdateEidosFileViewInput) => {
    const snapshot = await source.createView(table.table.id, {
      name: layout.name,
      type: "grid",
      ...changes,
    })
    // A second queued layout change can arrive before React receives the snapshot.
    createdId.current = snapshot.tables
      .find((item) => item.table.id === table.table.id)
      ?.views.find(
        (candidate) => !table.views.some((old) => old.id === candidate.id)
      )?.id
    return snapshot
  }
  const saveLayout = (changes: UpdateEidosFileViewInput) => {
    const id = view?.id ?? createdId.current
    return id ? source.updateView(id, changes) : createGrid(changes)
  }
  const back = async (close = false) => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur()
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    try {
      await pending.current
    } catch {
      return false
    }
    if (
      locked.current ||
      (!directory &&
        !field &&
        !creating &&
        sheet.current?.querySelector('[aria-invalid="true"]'))
    )
      return false
    if (creating && configureType && !directory && !close) {
      setConfigureType(undefined)
      setError("")
      return true
    }
    if (switching) {
      setSwitchFrom(null)
      return false
    }
    if (close || (!field && directory === "manage"))
      position.current = { query: "", top: 0 }
    if (close) setDirectory(null)
    else if (!field && !creating && directory) {
      if (directory === "choose") setDirectory("manage")
      else if (initial?.directory) {
        setOpen(false)
        onClosed?.()
      } else setDirectory(null)
      return true
    }
    setSelected(null)
    setConfigureType(undefined)
    setCreating(false)
    setError("")
    if (close) {
      setOpen(false)
      onClosed?.()
    }
    return true
  }
  const listing = switching
    ? "manage"
    : directory && !creating && !field
      ? directory
      : null
  const title = switching
    ? t("Field directory")
    : listing === "manage"
      ? t("Field management")
      : listing === "choose"
        ? t("Choose a field type")
        : creating
          ? t("New field")
          : field
            ? t("Field properties")
            : t("Fields")
  return (
    <MobilePopoverLayer.Provider value={layer}>
      <Popover
        open={open}
        onOpenChange={(value) => {
          if (!value) {
            void back(true)
            return
          }
          setOpen(true)
        }}
      >
        {!initial && (
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t("Manage fields")}
              className="mobile-fields-trigger"
            >
              <Columns3 size={17} />
              <span>{t("Fields")}</span>
              <ChevronRight size={16} className="ml-auto" />
            </button>
          </PopoverTrigger>
        )}
        <PopoverContent
          ref={sheet}
          style={{ zIndex: layer + 1 }}
          data-eidos-file-root=""
          data-theme={themeName}
          className="eidos-file-root eidos-mobile-cell-sheet eidos-mobile-fields-sheet"
          aria-label={title}
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            void back(!(field || creating || directory))
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            sheet.current?.focus()
          }}
          mobileHeader={
            <header>
              {field || creating || directory ? (
                <button
                  type="button"
                  aria-label={t("Back")}
                  disabled={busy}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => void back(!(field || creating || directory))}
                >
                  <ArrowLeft size={20} />
                </button>
              ) : null}
              <Dialog.Title tabIndex={-1}>{title}</Dialog.Title>
              {!switching &&
                !creating &&
                (field || !directory) &&
                layout.type !== "form" && (
                  <button
                    aria-label={t("Field directory")}
                    disabled={busy}
                    onClick={() => {
                      if (field) {
                        if (document.activeElement instanceof HTMLElement)
                          document.activeElement.blur()
                        setBlocked(false)
                        setSwitchFrom(selected)
                      } else setDirectory("manage")
                    }}
                  >
                    <List size={18} />
                  </button>
                )}
              {(!field || layout.type === "form") && (
                <button
                  type="button"
                  aria-label={t("Close")}
                  disabled={busy}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() =>
                    void back(true).then((closed) => {
                      if (closed && !initial?.directory) closeSettings?.()
                    })
                  }
                >
                  <X size={20} />
                </button>
              )}
            </header>
          }
        >
          <div
            className="eidos-mobile-fields-sheet eidos-mobile-fields-content"
            data-field-directory={
              switching ? "manage" : (directory ?? undefined)
            }
            data-switching-field={switching || undefined}
            data-mobile-field-create={creating ? "" : undefined}
          >
            <div
              className="eidos-mobile-fields-list"
              hidden={Boolean(field) || creating || Boolean(directory)}
            >
              <EidosFileViewFieldsPopover
                embedded
                fields={table.fields}
                view={layout}
                disabled={busy}
                onUpdate={(changes) => mutate(() => saveLayout(changes))}
                onFieldOpen={(target) => setSelected(eidosFileFieldKey(target))}
                onFieldAdd={(types) => {
                  setAllowedTypes(types)
                  setCreating(true)
                }}
              />
            </div>
            {directory &&
              createPortal(
                <span hidden data-mobile-property-route="" />,
                document.body
              )}
            {switching && blocked && (
              <p role="alert" className="mobile-switch-warning">
                {t("Save your changes first.")}
              </p>
            )}
            {listing === "manage" && (
              <MobileFieldDirectory
                key="manage"
                mode="manage"
                fields={
                  view
                    ? orderedEidosFileViewFields(table.fields, view)
                    : table.fields.filter(
                        (f) => !f.isHidden || f.valueKind === "system"
                      )
                }
                position={position.current}
                activeId={field?.id}
                onSelect={(target) => {
                  const key = eidosFileFieldKey(target)
                  if (
                    switching &&
                    key !== selected &&
                    sheet.current?.querySelector("[data-field-dirty]")
                  ) {
                    setBlocked(true)
                    return
                  }
                  setSwitchFrom(null)
                  setSelected(key)
                }}
                onAction={switching ? undefined : () => setDirectory("choose")}
              />
            )}
            {listing === "choose" && (
              <MobileFieldDirectory
                key="choose"
                mode="choose"
                fields={table.fields}
                supportsRelations={
                  table.table.settings?.tableType !== "virtual" &&
                  !table.table.settings?.vtabModule
                }
                onAction={() => setDirectory("manage")}
                onChoose={(type) => {
                  setConfigureType(type)
                  setCreating(true)
                }}
              />
            )}
            {field && !creating && field.valueKind === "system" ? (
              <MobileSystemProperties
                key={selected}
                field={field}
                management={{
                  source,
                  table,
                  view: layout,
                  onSnapshot,
                  disabled: busy,
                }}
                saveLayout={saveLayout}
                onClose={() => void back()}
                mutate={mutate}
              />
            ) : field && !creating ? (
              <MobileFieldProperties
                source={source}
                table={table}
                key={selected}
                field={field}
                tables={tables}
                disabled={busy}
                onClose={() => void back()}
                onUpdate={(target, changes) =>
                  mutate(() =>
                    source.updateField(
                      table.table.id,
                      eidosFileFieldKey(target),
                      changes
                    )
                  )
                }
                onDelete={() => setDeleting(true)}
              />
            ) : null}
            {creating ? (
              <div className="eidos-mobile-fields-create">
                <EidosFileFieldCreatePopover
                  embedded
                  open
                  table={table}
                  tables={tables}
                  configureType={configureType}
                  onChooseType={directory ? undefined : setConfigureType}
                  allowedTypes={directory ? undefined : allowedTypes}
                  disabled={busy}
                  onOpenChange={(value) => {
                    if (!value) {
                      setCreating(false)
                      setConfigureType(undefined)
                    }
                  }}
                  onCreate={async (input) => {
                    await mutate(async () => {
                      if (initial?.position === undefined)
                        return source.addField(table.table.id, input)
                      if (!view && !createdId.current)
                        onSnapshot(await createGrid({}))
                      const viewId = view?.id ?? createdId.current
                      if (!viewId)
                        throw new Error(t("Unable to update visible fields"))
                      return source.addField(table.table.id, input, {
                        viewId,
                        index: initial.position,
                      })
                    })
                    if (directory) setDirectory("manage")
                  }}
                  onPreviewFormula={
                    source.previewFormula ? previewFormula : undefined
                  }
                />
              </div>
            ) : null}
            {error ? <p role="alert">{error}</p> : null}

            <EidosFileFieldDeleteDialog
              field={deleting ? (field ?? null) : null}
              disabled={busy}
              onOpenChange={setDeleting}
              onError={(cause) =>
                setError(cause instanceof Error ? cause.message : String(cause))
              }
              onDelete={async (target) => {
                await mutate(() =>
                  source.deleteField(table.table.id, eidosFileFieldKey(target))
                )
                setDeleting(false)
                setSelected(null)
              }}
            />
          </div>
        </PopoverContent>
      </Popover>
    </MobilePopoverLayer.Provider>
  )
}
