import { useMemo, useRef, useState, type ComponentProps } from "react"
import { ChevronRight } from "lucide-react"
import { AlertDialog } from "radix-ui"
import { decodeEidosFileRelationIds } from "@eidos.space/eidos-file"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileSqlPrimitive,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import { useEidosFileCalendarExecution } from "./eidos-file-calendar-context"
import {
  isEidosFileFieldWritable,
  eidosFileFieldDisplayName,
} from "./eidos-file-field-visibility"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"
import { EidosFileMobileCellEditor } from "./eidos-file-mobile-cell-editor"
import { EidosFileRecordFieldEditor } from "./eidos-file-record-field-editor"
import { MobileRecordValue } from "./eidos-file-record-inspector"
import { searchEidosFileRelationRecords } from "./eidos-file-relation-search"
import {
  eidosFileNewRecordDateDefaults,
  useEidosFileCreationContext,
} from "./eidos-file-temporal-defaults"
import { useMobileBack } from "./mobile-back"
import type { EidosRuntimeEditorDataSource } from "./runtime-editor-data-source"

type Props = {
  initialValues?: EidosFileRow
  view?: EidosFileViewInfo
  table: EidosFileTableSnapshot
  source: EidosRuntimeEditorDataSource
  file: string
  onImportFiles?: ComponentProps<
    typeof EidosFileMobileCellEditor
  >["onImportFiles"]
  draftStorage?: {
    keepLabel: string
    persist(row: EidosFileRow): Promise<void>
    discard(): Promise<void>
    submit(row: EidosFileRow, insert: () => Promise<unknown>): Promise<void>
  }
  onCancel(): void
  onSaved(): void
}

/** Keep a new row out of all views until the user explicitly saves it. */
export function MobileNewRecord({
  initialValues = {},
  view,
  table,
  source,
  file,
  onImportFiles,
  draftStorage,
  onCancel,
  onSaved,
}: Props) {
  const { translate: t, renderMarkdownEditor } = useEidosFileUI()
  const creation = useEidosFileCreationContext()
  const calendar = useEidosFileCalendarExecution()
  const fields = table.fields.filter(isEidosFileFieldWritable)
  const content = fields.find(
    (f) => f.id === table.table.contentFieldId && f.type === "text"
  )
  const inline = fields
    .filter((f) => f !== content && f.type === "text")
    .sort((a, b) => Number(!!b.isRecordLabel) - Number(!!a.isRecordLabel))
  const properties = fields.filter((f) => f.type !== "text")
  const [row, setRow] = useState<EidosFileRow>(() => ({
    ...eidosFileNewRecordDateDefaults(
      fields,
      initialValues,
      new Date().toISOString(),
      creation
    ),
    ...initialValues,
  }))
  // WebView can omit focusout while native Back or the IME owns focus.
  const textCommits = useMemo(
    () =>
      new Map(
        table.fields
          .filter((f) => f.type === "text")
          .map((f) => [f.id, { current: null as (() => boolean) | null }])
      ),
    [table.fields]
  )
  const flushText = () => {
    for (const commit of textCommits.values()) commit.current?.()
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur()
  }
  const relationTitles = useRef(new Map<string, string>())
  const current = useRef(row)
  const dirty = useRef(
    Boolean(
      draftStorage && Object.keys(initialValues).some((key) => key !== "_id")
    )
  )
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirm, setConfirm] = useState(false)
  const [editor, setEditor] = useState<EidosFileFieldInfo>()
  const change = async (
    field: EidosFileFieldInfo,
    value: EidosFileSqlPrimitive
  ) => {
    if (Object.is(current.current[field.tableColumnName], value)) return
    dirty.current = true
    current.current = { ...current.current, [field.tableColumnName]: value }
    if (field.type === "relation") {
      const display = decodeEidosFileRelationIds(value).map((id) => ({
        id,
        title: relationTitles.current.get(id) ?? t("Unavailable record"),
      }))
      current.current[`${field.tableColumnName}__display`] =
        JSON.stringify(display)
    }
    const next = current.current
    setRow(next)
    if (draftStorage) {
      try {
        await draftStorage.persist(next)
      } catch (cause) {
        if (current.current === next)
          setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
  }
  const closeDraft = async (keep: boolean) => {
    if (saving.current) return
    if (draftStorage) {
      saving.current = true
      setBusy(true)
      try {
        if (keep) {
          flushText()
          await draftStorage.persist(current.current)
        } else {
          await draftStorage.discard()
        }
      } catch (cause) {
        saving.current = false
        setBusy(false)
        setError(cause instanceof Error ? cause.message : String(cause))
        return
      }
    }
    onCancel()
  }
  const cancel = () => {
    if (saving.current) return
    flushText()
    if (dirty.current) setConfirm(true)
    else void closeDraft(false)
  }
  useMobileBack(cancel)
  const save = async () => {
    if (saving.current || editor || confirm) return
    saving.current = true
    flushText()
    setBusy(true)
    setError("")
    try {
      const values = Object.fromEntries(
        fields
          .filter((field) =>
            Object.hasOwn(current.current, field.tableColumnName)
          )
          .map((field) => [field.id, current.current[field.tableColumnName]])
      )
      const insert = () =>
        source.insertRow(table.table.id, values, creation, {
          filter: view?.filter ?? undefined,
          calendar,
        })
      if (draftStorage) await draftStorage.submit(current.current, insert)
      else await insert()
    } catch (cause) {
      saving.current = false
      setBusy(false)
      setError(cause instanceof Error ? cause.message : String(cause))
      return
    }
    // A refresh failure must not offer a second insert.
    onSaved()
  }
  const textField = (field: EidosFileFieldInfo) => {
    const name = eidosFileFieldDisplayName(field)
    return (
      <label key={field.id} className="mobile-create-text">
        <span>{name}</span>
        <EidosFileRecordFieldEditor
          field={field}
          row={row}
          commitRef={textCommits.get(field.id)}
          isNewRecord
          appearance={field.isRecordLabel ? "record-title" : "field"}
          placeholder={t("Enter {field}", { field: name })}
          disabled={busy}
          onChange={(value) => change(field, value)}
        />
      </label>
    )
  }
  return (
    <section
      className="mobile-create-record"
      aria-label={t("New record")}
      aria-busy={busy}
    >
      <header>
        <button type="button" disabled={busy} onClick={cancel}>
          {t("Cancel")}
        </button>
        {draftStorage && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void closeDraft(true)}
          >
            {draftStorage.keepLabel}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void save()}>
          {t("Save")}
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="mobile-create-body">
        <h1>{t("New record")}</h1>
        <p>
          {file.split("/").at(-1)} / {table.table.name}
        </p>
        {inline.map(textField)}
        {properties.map((field) => {
          const Icon = eidosFileFieldTypeIcon(field.type, "mobile")
          if (field.type === "checkbox")
            return (
              <div className="mobile-create-property" key={field.id}>
                {Icon && <Icon aria-hidden="true" />}
                <strong>{eidosFileFieldDisplayName(field)}</strong>
                <EidosFileRecordFieldEditor
                  field={field}
                  row={row}
                  isNewRecord
                  appearance="record-property"
                  disabled={busy}
                  onChange={(value) => change(field, value)}
                />
              </div>
            )
          return (
            <button
              key={field.id}
              type="button"
              className="mobile-create-property"
              data-field-type={field.type}
              disabled={busy}
              onClick={() => setEditor(field)}
            >
              {Icon && <Icon aria-hidden="true" />}
              <strong>{eidosFileFieldDisplayName(field)}</strong>
              <span>
                <MobileRecordValue field={field} row={row} />
              </span>
              <ChevronRight aria-hidden="true" />
            </button>
          )
        })}
        {content &&
          (renderMarkdownEditor ? (
            <div className="mobile-create-content">
              <span>{eidosFileFieldDisplayName(content)}</span>
              {renderMarkdownEditor({
                mobileDraftShortcuts: true,
                cacheKey: "new:" + table.table.id,
                content: String(row[content.tableColumnName] ?? ""),
                disabled: busy,
                onChange: (value) => void change(content, value),
              })}
            </div>
          ) : (
            textField(content)
          ))}
      </div>
      {editor && (
        <EidosFileMobileCellEditor
          key={editor.id}
          field={editor}
          row={row}
          quickSelect
          onClose={() => setEditor(undefined)}
          onSave={(value) => change(editor, value)}
          onSearchRelation={async (field, query) => {
            const choices = await searchEidosFileRelationRecords(
              source,
              field,
              query
            )
            for (const item of choices)
              relationTitles.current.set(item.id, item.title)
            return choices
          }}
          onImportFiles={onImportFiles}
        />
      )}
      <AlertDialog.Root open={confirm} onOpenChange={setConfirm}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="eidos-mobile-cell-backdrop" />
          <AlertDialog.Content
            className="eidos-file-root mobile-create-discard"
            aria-describedby={undefined}
          >
            <AlertDialog.Title>
              {t("Discard this new record?")}
            </AlertDialog.Title>
            <AlertDialog.Cancel>{t("Cancel")}</AlertDialog.Cancel>
            <AlertDialog.Action onClick={() => void closeDraft(false)}>
              {t("Discard changes")}
            </AlertDialog.Action>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </section>
  )
}
