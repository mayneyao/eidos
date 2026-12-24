import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { mobileZoneOffsetLabel } from "./mobile-date-editor"
import { Dialog } from "radix-ui"
import { ArrowLeft, Copy } from "lucide-react"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileSnapshot,
} from "@eidos.space/eidos-file"
import { useEidosFileUI } from "./context"
import {
  eidosFileDateTimeText,
  eidosFileResolvedTimeZone,
} from "./eidos-file-date-time"
import {
  eidosFileFieldDisplayName,
  eidosFileViewVisibleSystemFields,
  isOptionalEidosFileSystemField,
} from "./eidos-file-field-visibility"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"
import type { RecordFieldManagement } from "./eidos-file-record-field-context"
import { fieldVisibilityChange } from "./eidos-file-view-fields-popover"

type Props = {
  field: EidosFileFieldInfo
  management?: RecordFieldManagement
  row?: EidosFileRow
  onClose: () => void
}

function useSystemValue(field: EidosFileFieldInfo, row?: EidosFileRow) {
  const {
    translate: t,
    locale,
    timeZone,
    calendarTimeZoneData,
  } = useEidosFileUI()
  const name = t(eidosFileFieldDisplayName(field))
  const raw = String(row?.[field.tableColumnName] ?? "")
  const id = field.type === "row-id"
  const date = id ? null : new Date(raw)
  const utc =
    date && Number.isFinite(date.getTime()) ? date.toISOString() : null
  const zone = eidosFileResolvedTimeZone(timeZone)
  const local =
    date && utc ? eidosFileDateTimeText(date, zone, calendarTimeZoneData) : null
  const text = local
    ? local.replace(/^(\d{4})-(\d\d)-(\d\d) (\d\d:\d\d):\d\d$/, "$1/$2/$3 $4")
    : raw || t("Empty")
  // Use this exact instant, including the later occurrence of a repeated hour.
  const minutes =
    local && date
      ? Math.round(
          (Date.parse(local.replace(" ", "T") + "Z") - date.getTime()) / 60000
        )
      : NaN
  const hint = id
    ? t(
        "The system generates a stable ID. You can copy it or hide it in this view, but you cannot edit it."
      )
    : field.type === "created-time"
      ? t(
          "Set when the record is created. You can show or hide it in this view, but you cannot edit it."
        )
      : t(
          "Updated automatically when the record changes. You can show or hide it in this view, but you cannot edit it."
        )
  return {
    name,
    raw,
    utc,
    text,
    hint,
    zone: mobileZoneOffsetLabel(zone, locale, minutes),
  }
}
function SystemFieldContext({
  field,
  subtitle,
}: {
  field: EidosFileFieldInfo
  subtitle: string
}) {
  const { translate: t } = useEidosFileUI()
  const Icon = eidosFileFieldTypeIcon(field.type)
  return (
    <div className="mobile-choice-context">
      {Icon && <Icon aria-hidden="true" />}
      <div>
        <strong>{t(eidosFileFieldDisplayName(field))}</strong>
        <span>{subtitle}</span>
      </div>
      <b className="mobile-system-badge">{t("Read-only value")}</b>
    </div>
  )
}
export function MobileSystemProperties({
  field,
  management,
  row,
  onClose,
  mutate,
  saveLayout,
}: Props & {
  saveLayout?: (
    changes: ReturnType<typeof fieldVisibilityChange>
  ) => Promise<EidosFileSnapshot>
  mutate: (action: () => Promise<EidosFileSnapshot>) => Promise<void>
}) {
  const { translate: t } = useEidosFileUI()
  const view = management?.view
  const initial = isOptionalEidosFileSystemField(field)
    ? eidosFileViewVisibleSystemFields(view).includes(field.id)
    : !view?.hiddenFields.includes(field.id)
  const [change, setChange] = useState<boolean>()
  const visible = change ?? initial
  const [sample, setSample] = useState<EidosFileRow>()
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const { name, text, hint } = useSystemValue(field, row ?? sample)
  const source = management?.source
  const count = management?.table.rowCount
  useEffect(() => {
    if (row || !source || !count) return
    let active = true
    void source
      .getPage(field.tableId, 0, 1, {})
      .then((page) => {
        if (active) setSample(page.rows[0])
      })
      .catch(() => {
        if (active) setSample(undefined)
      })
    return () => {
      active = false
    }
  }, [source, field.tableId, count, row])
  const busy = saving || management?.disabled
  const save = async () => {
    if (busy) return
    if (view && source && visible !== initial) {
      const changes = fieldVisibilityChange(view, field, visible)
      const update = () =>
        saveLayout ? saveLayout(changes) : source.updateView(view.id, changes)
      setSaving(true)
      try {
        await mutate(update)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return
      } finally {
        setSaving(false)
      }
    }
    onClose()
  }
  return (
    <aside
      className="mobile-property-page"
      data-field-dirty={visible !== initial || undefined}
      data-system-properties={field.type}
    >
      {createPortal(
        <span hidden data-mobile-property-route="" />,
        document.body
      )}
      <div className="mobile-property-scroll">
        <SystemFieldContext
          field={field}
          subtitle={[management?.table.table.name, t("Table column")]
            .filter(Boolean)
            .join(" · ")}
        />
        <div className="mobile-property-info">
          <span>{t("Field name")}</span>
          <strong>{name}</strong>
        </div>
        <div className="mobile-property-info">
          <span>{t("Field type")}</span>
          <strong>{name}</strong>
        </div>
        <div className="mobile-property-info">
          <span>{t("Source")}</span>
          <strong>{t("Managed by the system")}</strong>
        </div>
        <div className="mobile-property-info">
          <span>{t("Record access")}</span>
          <strong>{t("Read-only")}</strong>
        </div>
        {view && (
          <button
            type="button"
            role="switch"
            aria-checked={visible}
            className="mobile-property-info mobile-system-switch"
            disabled={busy || !management?.onSnapshot}
            onClick={() => setChange(!visible)}
          >
            {t("Show in this view")}
            <i aria-hidden="true" />
          </button>
        )}
        <p className="mobile-property-hint">{hint}</p>
        {(row || sample) && (
          <div className="mobile-property-preview">
            <strong>{t("Record preview")}</strong>
            <div>{text}</div>
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="mobile-choice-actions">
        <button
          className={
            view && management?.onSnapshot ? undefined : "mobile-cell-confirm"
          }
          disabled={saving}
          onClick={onClose}
        >
          {t("Cancel")}
        </button>
        {view && management?.onSnapshot && (!management.disabled || saving) && (
          <button
            className="mobile-cell-confirm"
            disabled={busy}
            onClick={() => void save()}
          >
            {t("Save properties")}
          </button>
        )}
      </div>
    </aside>
  )
}

export function MobileSystemDetail(
  props: Props & { recordTitle: string; row: EidosFileRow }
) {
  const { themeName, translate: t } = useEidosFileUI()
  const { field, row, recordTitle, onClose } = props
  const { name, raw, text, utc, hint, zone } = useSystemValue(field, row)
  const [properties, setProperties] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const back = () => {
    if (!busy) {
      if (properties) setProperties(false)
      else onClose()
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) back()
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
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            back()
          }}
        >
          <header>
            <button disabled={busy} aria-label={t("Back")} onClick={back}>
              <ArrowLeft size={20} />
            </button>
            <Dialog.Title>
              {properties ? t("Field properties") : t("Field details")}
            </Dialog.Title>
          </header>
          {properties ? (
            <MobileSystemProperties
              {...props}
              onClose={back}
              mutate={async (action) => {
                setBusy(true)
                try {
                  props.management?.onSnapshot?.(await action())
                } finally {
                  setBusy(false)
                }
              }}
            />
          ) : (
            <>
              <SystemFieldContext
                field={field}
                subtitle={recordTitle + " · " + name}
              />
              <div className="eidos-mobile-cell-body">
                <div className="mobile-property-preview">
                  <strong>{t("Read-only field")}</strong>
                  <div>{text}</div>
                </div>
                <p className="mobile-property-hint">{hint}</p>
                {utc && (
                  <>
                    <div className="mobile-property-info">
                      <span>{t("Time zone")}</span>
                      <strong>{zone}</strong>
                    </div>
                    <div className="mobile-property-preview">
                      <strong>UTC</strong>
                      <code>{utc}</code>
                    </div>
                  </>
                )}
                <button
                  className="mobile-system-copy"
                  disabled={!raw}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(raw)
                      setCopied(true)
                      setError("")
                    } catch {
                      setError(t("Could not copy the value."))
                    }
                  }}
                >
                  <Copy size={18} />
                  {copied ? t("Copied") : t("Copy {field}", { field: name })}
                </button>
                {error && <p role="alert">{error}</p>}
              </div>
              <div className="mobile-choice-actions">
                <button
                  className="mobile-cell-confirm"
                  onClick={() => setProperties(true)}
                >
                  {t("View field properties")}
                </button>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
