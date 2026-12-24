import { useState } from "react"
import { MobileFieldDirectory } from "./mobile-field-directory"
import { MobileFields } from "./mobile-fields"
import { Dialog } from "radix-ui"
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  Link,
  List,
  LockKeyhole,
  Settings,
} from "lucide-react"
import {
  decodeEidosFileRelationIds,
  decodeEidosFileRelationDisplay,
  decodeEidosFileValues,
  type EidosFileFieldInfo,
  type EidosFileRow,
  type UpdateEidosFileFieldInput,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import type { RecordFieldManagement } from "./eidos-file-record-field-context"
import { eidosFileFieldDisplayName } from "./eidos-file-field-visibility"
import {
  eidosFileFieldTypeIcon,
  eidosFileFieldTypeLabel,
} from "./eidos-file-field-type-picker"
import {
  eidosFileDateTimeText,
  eidosFileResolvedTimeZone,
} from "./eidos-file-date-time"
import { EidosFileRecordCover } from "./eidos-file-record-card"
import { EidosFileEntrySurface } from "./eidos-file-entry-surface"
import { MobileNumberPreview } from "./eidos-file-record-field-editor"
import { SummaryValue } from "./mobile-summary-value"
import { MobileFieldProperties } from "./mobile-field-properties"
import { MobileSystemProperties } from "./mobile-system-field"
import { AGGREGATES } from "./eidos-file-derived-field-editor"
import { eidosFileUrlIsActivatable } from "./eidos-file-url-activation"

type Props = {
  field: EidosFileFieldInfo
  row: EidosFileRow
  cover?: EidosFileFieldInfo
  title: string
  management: RecordFieldManagement
  fields: readonly EidosFileFieldInfo[]
  onSelectField: (id: string) => void
  writable: boolean
  onOpen?: () => void
  onAllFields: () => void
  onClose: () => void
  onFieldUpdate?: (
    field: EidosFileFieldInfo,
    changes: UpdateEidosFileFieldInput
  ) => void | Promise<void>
}

export function MobileRecordFocus({
  field,
  row,
  title,
  cover,
  fields,
  onSelectField,
  management,
  writable,
  onOpen,
  onAllFields,
  onClose,
  onFieldUpdate,
}: Props) {
  const {
    translate: t,
    themeName,
    activateUrl,
    openRelationRecord,
    timeZone,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const { table, tables, source } = management
  const [directory, setDirectory] = useState(false)
  const [manage, setManage] = useState(false)
  const [settings, setSettings] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState("")
  const close = () => {
    if (!busy) {
      if (settings) setSettings(false)
      else if (directory) setDirectory(false)
      else onClose()
    }
  }
  const showDirectory = () => setDirectory(true)
  const system = field.valueKind === "system"
  const raw = row[field.tableColumnName]
  const value = String(raw ?? "")
  const label = system ? t(eidosFileFieldDisplayName(field)) : field.name
  const kind = system
    ? label
    : field.type === "file"
      ? t("Attachment")
      : field.type === "lookup"
        ? t("Lookup summary")
        : t(eidosFileFieldTypeLabel(field.type) ?? field.type)
  const Icon = eidosFileFieldTypeIcon(field.type)
  const Action = !writable ? LockKeyhole : onOpen ? ChevronRight : undefined
  const files = field.type === "file" ? decodeEidosFileValues(raw) : []
  const date =
    field.type === "datetime" || (system && field.type !== "row-id")
      ? new Date(value)
      : null
  const local =
    system && date && Number.isFinite(date.getTime())
      ? eidosFileDateTimeText(
          date,
          eidosFileResolvedTimeZone(timeZone),
          calendarTimeZoneData
        )
      : null
  const relation = field.type === "relation"
  const target = field.property?.targetTableId
  const labels = relation
    ? decodeEidosFileRelationDisplay(row[field.tableColumnName + "__display"])
    : []
  const links = relation
    ? decodeEidosFileRelationIds(raw).map((id) => ({
        id,
        name: labels.find((item) => item.id === id)?.title || id,
      }))
    : []
  const preview = () => {
    if (!value && field.type !== "checkbox") return t("Empty")
    if (field.type === "number")
      return <MobileNumberPreview field={field} draft={value} />
    if (
      field.type === "integer" ||
      field.type === "text" ||
      field.type === "url" ||
      field.type === "row-id"
    )
      return value
    if (local)
      return local.replace(
        /^(\d{4})-(\d\d)-(\d\d) (\d\d:\d\d):\d\d$/,
        "$1/$2/$3 $4"
      )
    if (files.length) return t("{count} attachments", { count: files.length })
    if (links.length)
      return links.map((link) => (
        <span className="mobile-focus-chip" key={link.id}>
          {link.name}
        </span>
      ))
    return <SummaryValue field={field} row={row} detailed showAll />
  }
  const Card = onOpen ? "button" : "div"
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="eidos-mobile-cell-backdrop" />
        <Dialog.Content
          className="eidos-file-root eidos-mobile-cell-sheet"
          data-eidos-file-root=""
          data-theme={themeName}
          data-cell-kind={field.type}
          data-choice-page="true"
          data-system-detail=""
          data-record-focus=""
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            if (event.currentTarget instanceof HTMLElement)
              event.currentTarget.focus()
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            close()
          }}
        >
          <header>
            <button disabled={busy} aria-label={t("Back")} onClick={close}>
              <ArrowLeft size={20} />
            </button>
            <Dialog.Title>
              {directory
                ? t("All fields")
                : settings
                  ? t("Field properties")
                  : t("Record details")}
            </Dialog.Title>
            {!settings && (
              <button
                onClick={directory ? onAllFields : showDirectory}
                aria-label={directory ? t("Record details") : t("All fields")}
              >
                <List size={18} />
              </button>
            )}
          </header>
          {directory ? (
            <>
              <MobileFieldDirectory
                mode="record"
                fields={fields}
                row={row}
                onSelect={(target) => {
                  setDirectory(false)
                  onSelectField(target.id)
                }}
                onAction={
                  management.view?.type !== "form" &&
                  !management.disabled &&
                  management.onSnapshot
                    ? () => setManage(true)
                    : undefined
                }
              />
              {manage && management.onSnapshot && (
                <MobileFields
                  source={source}
                  table={table}
                  tables={[...(tables ?? [table])]}
                  view={management.view}
                  initial={{ directory: true }}
                  onSnapshot={management.onSnapshot}
                  onClosed={() => setManage(false)}
                />
              )}
            </>
          ) : settings ? (
            system ? (
              <MobileSystemProperties
                field={field}
                row={row}
                management={management}
                onClose={close}
                mutate={async (action) => {
                  setBusy(true)
                  try {
                    management.onSnapshot?.(await action())
                  } finally {
                    setBusy(false)
                  }
                }}
              />
            ) : (
              <MobileFieldProperties
                field={field}
                table={table}
                tables={tables ?? [table]}
                source={source}
                previewRow={row}
                disabled={busy || management.disabled}
                hideDelete
                onDelete={() => {}}
                onClose={close}
                onUpdate={async (f, changes) => {
                  if (!onFieldUpdate) return
                  setBusy(true)
                  try {
                    await onFieldUpdate(f, changes)
                  } finally {
                    setBusy(false)
                  }
                }}
              />
            )
          ) : (
            <>
              <div className="eidos-mobile-cell-body mobile-focus-body">
                {cover && (
                  <div className="mobile-record-cover">
                    <EidosFileRecordCover
                      field={cover}
                      row={row}
                      compact={false}
                      fitContent={false}
                    />
                  </div>
                )}
                <h2>{title || t("Untitled")}</h2>
                <Card className="mobile-focus-value" onClick={onOpen}>
                  <span>
                    {Icon && <Icon className="size-[17px]" />}
                    <strong>{label}</strong>
                    {Action && <Action size={17} />}
                  </span>
                  <span>{preview()}</span>
                </Card>
                {files.map((entry) => (
                  <div
                    data-attachment-row={
                      entry.mediaType.startsWith("image/") ? "image" : "file"
                    }
                    key={entry.id}
                  >
                    <EidosFileEntrySurface
                      entry={entry}
                      compact
                      showActions={false}
                      className="min-w-0 flex-1"
                    />
                  </div>
                ))}
                {links.map((link) => (
                  <button
                    className="mobile-focus-line"
                    disabled={!openRelationRecord || typeof target !== "string"}
                    key={link.id}
                    onClick={() => {
                      if (typeof target === "string")
                        void openRelationRecord?.({
                          tableId: target,
                          rowId: link.id,
                          title: link.name,
                        })
                    }}
                  >
                    <Link size={18} />
                    <strong>{link.name}</strong>
                    <ChevronRight size={16} />
                  </button>
                ))}
                {system && value && (
                  <button
                    className="mobile-system-copy"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(value)
                        setCopied(true)
                        setError("")
                      } catch {
                        setError(t("Could not copy the value."))
                      }
                    }}
                  >
                    <Copy size={18} />
                    {copied ? t("Copied") : t("Copy value")}
                  </button>
                )}
                {field.type === "datetime" &&
                  date &&
                  Number.isFinite(date.getTime()) && (
                    <div className="mobile-property-info">
                      <span>UTC</span>
                      <strong>
                        {date
                          .toISOString()
                          .slice(0, date.getUTCSeconds() ? 19 : 16)
                          .replace("T", " ")}
                      </strong>
                    </div>
                  )}
                {field.type === "formula" && (
                  <div className="mobile-property-info">
                    <span>{t("Formula expression")}</span>
                    <strong>{String(field.property?.formula ?? "")}</strong>
                  </div>
                )}
                {field.type === "lookup" && (
                  <div className="mobile-property-info">
                    <span>{t("Source")}</span>
                    <strong>
                      {table.fields.find(
                        (f) => f.id === field.property?.relationField
                      )?.name ?? t("Relation unavailable")}{" "}
                      ·{" "}
                      {t(
                        AGGREGATES.find(
                          (a) => a.value === field.property?.aggregate
                        )?.label ?? "Field unavailable"
                      )}
                    </strong>
                  </div>
                )}
                {field.type === "url" &&
                  activateUrl &&
                  eidosFileUrlIsActivatable(value) && (
                    <button
                      className="mobile-system-copy"
                      onClick={async () => {
                        try {
                          await activateUrl(value)
                        } catch {
                          setError(t("Unable to open URL"))
                        }
                      }}
                    >
                      {t("Open URL")}
                    </button>
                  )}
                {error && <p role="alert">{error}</p>}
                <button className="mobile-focus-line" onClick={showDirectory}>
                  <List size={18} />
                  <strong>{t("All fields")}</strong>
                  {fields.length}
                  <ChevronRight size={16} />
                </button>
                {(system || (onFieldUpdate && !management.disabled)) && (
                  <button
                    className="mobile-focus-line"
                    onClick={() => setSettings(true)}
                  >
                    <Settings size={18} />
                    <strong>{t("Field properties")}</strong>
                    {kind}
                    <ChevronRight size={16} />
                  </button>
                )}
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
