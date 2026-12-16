import type { EidosFileOptionValueChange } from "@eidos.space/eidos-file"
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileSqlPrimitive,
  EidosFileRelationValue,
  FileEntry,
  UpdateEidosFileFieldInput,
} from "@eidos.space/eidos-file"
import {
  decodeEidosFileValues,
  encodeEidosFileValues,
} from "@eidos.space/eidos-file"
import {
  GridCellKind,
  type GridCell,
  type EditableGridCell,
  type ProvideEditorComponent,
} from "@glideapps/glide-data-grid"
import { useEidosFileUI } from "./context"
import { getEidosFileUIFormattingLocale } from "./i18n"
import { eidosFileValueEditor } from "./eidos-file-value-editor"
import {
  eidosFileValueToGridCell,
  gridCellToEidosFileValue,
} from "./eidos-file-grid-adapter"
import { eidosFileSelectOptionsProperty } from "./eidos-file-field-properties"
import { eidosFileRecordFieldText } from "./eidos-file-record-format"
import { EidosFileInlineRecordFieldEditor } from "./eidos-file-record-field-editor"
import { useEidosFileGridThemeForElement } from "./theme-internal"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import { Button, Popover, PopoverAnchor } from "./ui/primitives"
import {
  EidosFileGridEditorSurface,
  EidosFileValueEditorHost,
  EidosFileValueEditorTrigger,
  EidosFileGridEditorPopoverContent,
} from "./cells/grid-editor-surface"
import { SelectOptionItem } from "./ui/select-option-item"
import { eidosFileSelectOptions } from "./eidos-file-field-properties"
import { decodeEidosFileMultiSelectValues } from "@eidos.space/eidos-file"
import type { EidosFileAttachmentCell } from "./eidos-file-attachment-cell"

interface Session {
  token: number
  identity: string
  cell: GridCell
  originalCell: GridCell
  Editor: ProvideEditorComponent<GridCell>
  ownPopover: boolean
}

function RecordTypeEditor({
  session,
  control,
  onChange,
  onFinish,
}: {
  session: Session
  control: RefObject<HTMLButtonElement>
  onChange: (cell: GridCell) => void
  onFinish: (cell?: GridCell) => void
}) {
  const { themeName } = useEidosFileUI()
  const theme = useEidosFileGridThemeForElement(themeName, control)
  return (
    <session.Editor
      value={session.cell}
      isHighlighted={false}
      forceEditMode
      theme={theme}
      target={{ x: 0, y: 0, width: 320, height: 32 }}
      onChange={onChange}
      onFinishedEditing={onFinish}
    />
  )
}

interface RecordPropertyEditorProps {
  overlay?: {
    point: { x: number; y: number }
    label: string
    onClose(): void
    restoreFocus(): void
  }
  field: EidosFileFieldInfo
  row: EidosFileRow
  isNewRecord?: boolean
  disabled: boolean
  readOnly?: boolean
  display?: ReactNode
  onChange: (value: EidosFileSqlPrimitive) => Promise<void>
  onFieldUpdate?: (
    field: EidosFileFieldInfo,
    changes: UpdateEidosFileFieldInput
  ) => void | Promise<void>
  onImportFiles?: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  onImportDroppedFiles?: (
    files: File[],
    source?: "drop" | "paste"
  ) => Promise<FileEntry[]>
  onSearchRelation?: (
    field: EidosFileFieldInfo,
    query: string
  ) => Promise<EidosFileRelationValue[]>
  onError?: (error: unknown) => void
}

export function EidosFileRecordPropertyEditor(
  props: RecordPropertyEditorProps
) {
  const { field, row, disabled, readOnly, onChange, onError } = props
  const { translate: t } = useEidosFileUI()
  switch (field.type) {
    case "text":
    case "number":
    case "integer":
    case "url":
    case "rating":
    case "checkbox":
      if (props.overlay)
        return (
          <InlineFieldOverlay
            field={field}
            row={row}
            disabled={disabled}
            readOnly={readOnly}
            label={props.overlay.label}
            point={props.overlay.point}
            restoreFocus={props.overlay.restoreFocus}
            onFinish={(value) => {
              props.overlay?.onClose()
              if (value !== undefined) void onChange(value).catch(onError)
            }}
          />
        )
      return (
        <EidosFileInlineRecordFieldEditor
          key={`${field.id}:${field.type}`}
          field={field}
          row={row}
          isNewRecord={props.isNewRecord}
          placeholder={t("Empty")}
          disabled={disabled}
          readOnly={readOnly}
          onChange={(value) =>
            onChange(value).catch((error) => onError?.(error))
          }
        />
      )
    case "date":
    case "datetime":
    case "select":
    case "multi-select":
    case "relation":
    case "file":
      return <RecordPropertyPicker {...props} />
    default:
      return (
        <div className="min-h-[34px] px-2 py-[7px] text-sm leading-5">
          {t(eidosFileRecordFieldText(row, field))}
        </div>
      )
  }
}

type Movement = readonly [-1 | 0 | 1, -1 | 0 | 1]

/** Single and bulk cells share the same controls as an expanded record.
 * The overlay owns dismissals so a blur cannot also commit a cancelled draft. */
export function InlineFieldOverlay({
  field,
  row,
  disabled,
  readOnly,
  label,
  point,
  restoreFocus,
  onFinish,
  grid,
}: Pick<
  RecordPropertyEditorProps,
  "field" | "row" | "disabled" | "readOnly"
> & {
  label: string
  point: { x: number; y: number; width?: number }
  restoreFocus?: () => void
  onFinish: (value?: EidosFileSqlPrimitive, movement?: Movement) => void
  grid?: {
    initialDraft?: string
    highlight: boolean
    selection?: number | readonly [number, number]
  }
}) {
  const { translate: t } = useEidosFileUI()
  const commit = useRef<((explicit?: boolean) => boolean) | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const closed = useRef(false)
  const outside = useRef(false)
  const movement = useRef<Movement>([0, 0])
  const finish = (value?: EidosFileSqlPrimitive) => {
    if (closed.current) return
    closed.current = true
    onFinish(value, movement.current)
  }
  const submit = (move: Movement, explicit: boolean) => {
    if (closed.current) return true
    movement.current = move
    if (commit.current?.(explicit) === false) {
      movement.current = [0, 0]
      return false
    }
    finish()
    return true
  }
  const focusEditor = () => {
    if (closed.current) return
    const editor = surface.current?.querySelector<
      HTMLInputElement | HTMLTextAreaElement
    >("input:not(:disabled), textarea:not(:disabled)")
    if (!editor) {
      surface.current
        ?.querySelector<HTMLButtonElement>(
          'button[tabindex="0"],button:not([tabindex]):not(:disabled)'
        )
        ?.focus({ preventScroll: true })
      return
    }
    editor.focus({ preventScroll: true })
    const range = grid?.selection
    if (range !== undefined) {
      editor.setSelectionRange(
        typeof range === "number" ? range : range[0],
        typeof range === "number" ? editor.value.length : range[1]
      )
    } else if (grid?.highlight) editor.select()
    else if (editor.selectionStart !== null)
      editor.setSelectionRange(editor.value.length, editor.value.length)
  }
  useEffect(() => {
    focusEditor()
    queueMicrotask(focusEditor)
  }, [field.id, field.type])
  const compactOverlay = field.type === "rating" || field.type === "checkbox"
  const anchorWidth =
    typeof point.width === "number" &&
    Number.isFinite(point.width) &&
    point.width > 0
      ? point.width
      : 0
  const columnWidth =
    !compactOverlay && anchorWidth > 0 ? Math.ceil(anchorWidth) : undefined
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) finish()
      }}
    >
      <PopoverAnchor
        virtualRef={{
          current: {
            getBoundingClientRect: () =>
              new DOMRect(point.x, point.y, anchorWidth, 0),
          },
        }}
      />
      <EidosFileGridEditorPopoverContent
        ref={surface}
        aria-label={label}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          focusEditor()
          queueMicrotask(focusEditor)
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          if (!event.isComposing && event.keyCode !== 229) finish()
        }}
        onInteractOutside={(event) => {
          outside.current = true
          if (!submit([0, 0], false)) {
            outside.current = false
            event.preventDefault()
            queueMicrotask(focusEditor)
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!outside.current) restoreFocus?.()
        }}
        onKeyDownCapture={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) {
            event.stopPropagation()
            return
          }
          if (
            event.target instanceof HTMLButtonElement &&
            event.key === "Enter"
          ) {
            event.stopPropagation()
            return
          }
          if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            finish()
            return
          }
          const enter = event.key === "Enter" && !event.shiftKey
          if (
            event.key !== "Tab" &&
            !(
              enter &&
              commit.current &&
              (event.target instanceof HTMLInputElement ||
                event.target instanceof HTMLTextAreaElement)
            )
          )
            return
          event.preventDefault()
          event.stopPropagation()
          submit(enter ? [0, 1] : [event.shiftKey ? -1 : 1, 0], !grid)
        }}
      >
        <EidosFileGridEditorSurface
          className={
            compactOverlay
              ? "w-fit"
              : "max-h-[var(--radix-popover-content-available-height)] overflow-y-auto"
          }
          style={
            columnWidth ? { width: `max(20rem, ${columnWidth}px)` } : undefined
          }
        >
          <EidosFileInlineRecordFieldEditor
            field={field}
            row={row}
            disabled={disabled}
            placeholder={t("Empty")}
            readOnly={readOnly}
            overlay
            initialDraft={grid?.initialDraft}
            commitRef={commit}
            onChange={async (value) => finish(value)}
          />
        </EidosFileGridEditorSurface>
      </EidosFileGridEditorPopoverContent>
    </Popover>
  )
}

function RecordPropertyPicker({
  overlay,
  field,
  row,
  disabled,
  readOnly = false,
  display,
  onChange,
  onFieldUpdate,
  onImportFiles,
  onImportDroppedFiles,
  onSearchRelation,
  onError,
}: RecordPropertyEditorProps) {
  const {
    translate: t,
    locale,
    timeZone,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const control = useRef<HTMLButtonElement>(null)
  const [session, setSession] = useState<Session | null>(null)
  const sessionToken = useRef(0)
  const closeFocus = useRef(true)
  const previousSession = useRef(false)
  useLayoutEffect(() => {
    if (previousSession.current && !session && closeFocus.current)
      control.current?.focus()
    previousSession.current = Boolean(session)
  }, [session])
  const sessionRef = useRef(session)
  sessionRef.current = session
  const identity = `${row._id}:${field.id}:${field.type}`
  const identityRef = useRef(identity)
  const identityEpoch = useRef(0)
  if (identityRef.current !== identity) identityEpoch.current += 1
  identityRef.current = identity
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      sessionRef.current = null
    }
  }, [])
  const locked = disabled || readOnly
  const lockedRef = useRef(locked)
  lockedRef.current = locked
  useEidosFilePendingEdit(session !== null)
  useEffect(() => {
    setSession(null)
    sessionRef.current = null
  }, [identity])
  useEffect(() => {
    if (overlay && !locked && !sessionRef.current && !begin()) overlay.onClose()
  }, [identity, locked])

  const value = row[field.tableColumnName]
  const cell = eidosFileValueToGridCell(
    field,
    value,
    disabled,
    row,
    t("Unavailable record"),
    true,
    timeZone,
    undefined,
    calendarTimeZoneData,
    getEidosFileUIFormattingLocale(locale)
  )
  const finish = (next?: GridCell, restoreFocus = closeFocus.current) => {
    const active = sessionRef.current
    if (!active || active.identity !== identityRef.current) return
    if (next && lockedRef.current) return
    setSession(null)
    sessionRef.current = null
    closeFocus.current = restoreFocus
    if (overlay) overlay.onClose()
    else if (restoreFocus) control.current?.focus()
    if (next) {
      const value = gridCellToEidosFileValue(field, next as EditableGridCell)
      const original = gridCellToEidosFileValue(
        field,
        active.originalCell as EditableGridCell
      )
      if ((overlay && restoreFocus) || !Object.is(original, value))
        void onChange(value).catch(onError)
    }
  }
  const finishAndTab = (commit: () => void, reverse: boolean) => {
    if (overlay) {
      commit()
      return
    }
    const controls = [
      ...(control.current
        ?.closest('[data-eidos-file-detail-panel="record"]')
        ?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
        ) ?? []),
    ].filter((element) => !element.closest("[hidden]"))
    const index = control.current ? controls.indexOf(control.current) : -1
    const next = controls[index + (reverse ? -1 : 1)]
    closeFocus.current = false
    commit()
    if (!sessionRef.current) next?.focus()
  }
  const begin = () => {
    if (
      lockedRef.current ||
      sessionRef.current !== null ||
      !cell.allowOverlay ||
      (cell.kind === GridCellKind.Custom &&
        field.type === "relation" &&
        !onSearchRelation)
    )
      return false
    closeFocus.current = true
    const token = ++sessionToken.current
    let initial = cell
    if (initial.kind === GridCellKind.Custom) {
      const kind = (initial.data as { kind?: string }).kind
      initial = {
        ...initial,
        data: {
          ...initial.data,
          ...(kind === "eidos-file-file-cell"
            ? {
                onImport: onImportFiles
                  ? async () => {
                      if (lockedRef.current)
                        throw new Error(t("Unable to save record"))
                      if (
                        sessionRef.current?.token !== token ||
                        identityRef.current !== identity
                      )
                        throw new Error(t("Unable to save record"))
                      return onImportFiles()
                    }
                  : undefined,
              }
            : {}),
          ...(kind === "date-picker-cell" && overlay
            ? { finishOnDaySelect: true }
            : {}),
          ...(kind === "eidos-file-relation-cell"
            ? { onSearch: (query: string) => onSearchRelation!(field, query) }
            : {}),
          ...(["select-cell", "multi-select-cell"].includes(kind ?? "")
            ? {
                allowCreate: Boolean(onFieldUpdate),
                onCreateOption: async (
                  options: readonly { name: string; color: string }[],
                  changes?: EidosFileOptionValueChange[],
                  confirmed?: boolean
                ) => {
                  if (lockedRef.current)
                    throw new Error(t("Unable to save record"))
                  if (
                    sessionRef.current?.token !== token ||
                    identityRef.current !== identity
                  )
                    throw new Error(t("Unable to save record"))
                  await onFieldUpdate?.(field, {
                    ...(changes
                      ? { optionValueChanges: changes }
                      : {
                          property: {
                            options: eidosFileSelectOptionsProperty(
                              field,
                              options
                            ).options,
                          },
                        }),
                    ...(confirmed ? { confirmLossy: true } : {}),
                  })
                },
              }
            : {}),
        },
      }
    }
    const provider = eidosFileValueEditor(initial)
    if (!provider) return false
    const Editor = typeof provider === "object" ? provider.editor : provider
    const kind =
      initial.kind === GridCellKind.Custom
        ? (initial.data as { kind?: string }).kind
        : ""
    setSession({
      token,
      identity,
      cell: initial,
      originalCell: initial,
      Editor,
      ownPopover: [
        "date-picker-cell",
        "select-cell",
        "multi-select-cell",
        "eidos-file-relation-cell",
      ].includes(kind ?? ""),
    })
    return true
  }

  if (!cell.allowOverlay)
    return (
      <div className="min-h-[34px] px-2 py-[7px] text-sm leading-5">
        {display ??
          eidosFileRecordFieldText(row, field, timeZone, calendarTimeZoneData)}
        {field.type === "datetime" &&
        calendarTimeZoneData &&
        "readonly" in cell &&
        cell.readonly ? (
          <p className="text-muted-foreground">
            {t(
              "Dates outside 1970–2499 are read-only here. Your saved value is unchanged."
            )}
          </p>
        ) : null}
      </div>
    )

  const options = eidosFileSelectOptions(field)
  const formatted =
    cell.kind === GridCellKind.Text || cell.kind === GridCellKind.Number
      ? cell.displayData
      : cell.kind === GridCellKind.Custom &&
          (cell.data as { kind?: string }).kind === "date-picker-cell"
        ? String((cell.data as { displayDate?: string }).displayDate ?? "")
        : eidosFileRecordFieldText(row, field, timeZone, calendarTimeZoneData)
  const selected =
    field.type === "select"
      ? typeof value === "string" && value
        ? [value]
        : []
      : field.type === "multi-select"
        ? decodeEidosFileMultiSelectValues(
            typeof value === "string" ? value : null
          )
        : []
  const trigger = overlay ? (
    <button
      type="button"
      tabIndex={-1}
      aria-label={overlay.label}
      ref={control}
      className="pointer-events-none fixed size-px opacity-0"
      style={{ left: overlay.point.x, top: overlay.point.y }}
    />
  ) : (
    <Button
      ref={control}
      type="button"
      variant="ghost"
      aria-label={field.name}
      aria-haspopup="dialog"
      disabled={disabled}
      aria-disabled={readOnly || undefined}
      className="h-auto min-h-[34px] w-full justify-start whitespace-normal px-2 py-1 text-left text-sm font-normal leading-5"
      onClick={begin}
    >
      {selected.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {selected.map((v) => (
            <SelectOptionItem
              key={v}
              className="py-0 text-sm font-normal"
              option={
                options.find((o) => o.value === v) ?? {
                  name: v,
                  color: "default",
                }
              }
            />
          ))}
        </span>
      ) : (
        (display ??
        (formatted === "" || formatted === "Empty" ? (
          <span className="text-muted-foreground/80">{t("Empty")}</span>
        ) : (
          formatted
        )))
      )}
    </Button>
  )
  const editor = session ? (
    <RecordTypeEditor
      session={session}
      control={control}
      onChange={(next) => {
        if (
          !lockedRef.current &&
          sessionRef.current?.token === session.token &&
          identityRef.current === session.identity
        )
          setSession((current) => (current ? { ...current, cell: next } : null))
      }}
      onFinish={(next) => {
        if (sessionRef.current?.token === session.token) finish(next)
      }}
    />
  ) : null
  return (
    <div
      className="min-w-0"
      data-eidos-file-property-editor={field.type}
      data-eidos-file-property-editing={session ? "true" : undefined}
      onDragOver={(event) => {
        if (
          onImportDroppedFiles &&
          field.type === "file" &&
          !lockedRef.current &&
          event.dataTransfer.types.includes("Files")
        )
          event.preventDefault()
      }}
      onDrop={(event) => {
        if (field.type !== "file" || !onImportDroppedFiles || lockedRef.current)
          return
        event.preventDefault()
        const files = Array.from(event.dataTransfer.files)
        if (!files.length) return
        const epoch = identityEpoch.current
        const dropToken = sessionRef.current?.token
        void onImportDroppedFiles(files, "drop")
          .then((imported) => {
            if (
              !mounted.current ||
              epoch !== identityEpoch.current ||
              lockedRef.current
            )
              throw new Error(t("Unable to save record"))
            if (
              dropToken !== undefined &&
              sessionRef.current?.token !== dropToken
            )
              throw new Error(t("Unable to save record"))
            const active = sessionRef.current
            const fileCell =
              active?.cell.kind === GridCellKind.Custom &&
              (active.cell.data as { kind?: string }).kind ===
                "eidos-file-file-cell"
                ? (active.cell as EidosFileAttachmentCell)
                : null
            const entries = fileCell
              ? fileCell.data.entries
              : decodeEidosFileValues(value)
            const ids = new Set(entries.map((e) => e.id))
            const uris = new Set(entries.map((e) => e.uri))
            const nextEntries = [
              ...entries,
              ...imported.filter((e) => !ids.has(e.id) && !uris.has(e.uri)),
            ]
            const encoded = encodeEidosFileValues(nextEntries)
            if (fileCell && active) {
              setSession({
                ...active,
                cell: {
                  ...fileCell,
                  copyData: encoded,
                  data: { ...fileCell.data, entries: nextEntries },
                },
              })
              return
            }
            return onChange(encoded)
          })
          .catch(onError)
      }}
    >
      <EidosFileValueEditorHost
        value={{
          anchor: trigger,
          readOnly: locked,
          onTab: finishAndTab,
          onPointerDownOutside: () => {
            closeFocus.current = false
          },
          onEscapeKeyDown: () => {
            closeFocus.current = true
            if (overlay) finish()
          },
          onCloseAutoFocus: (event) => {
            event.preventDefault()
            if (closeFocus.current) {
              if (overlay) overlay.restoreFocus()
              else control.current?.focus()
            }
          },
        }}
      >
        {session?.ownPopover ? (
          editor
        ) : (
          <Popover
            open={Boolean(session)}
            onOpenChange={(open) => {
              if (!open) finish(sessionRef.current?.cell)
            }}
          >
            <EidosFileValueEditorTrigger />
            <EidosFileGridEditorPopoverContent
              onPointerDownOutside={() => finish(sessionRef.current?.cell)}
              onEscapeKeyDown={(event) => {
                event.preventDefault()
                finish()
              }}
            >
              {editor}
            </EidosFileGridEditorPopoverContent>
          </Popover>
        )}
      </EidosFileValueEditorHost>
    </div>
  )
}
