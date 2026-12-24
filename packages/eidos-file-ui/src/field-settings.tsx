import type { EidosFileFieldInfo } from "@eidos.space/eidos-file"
import { LoaderCircle, Trash2 } from "lucide-react"

import { useEidosFileUI } from "./context"
import type { useEidosFileFieldPropertyControls } from "./eidos-file-field-property-panel"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"
import { Button } from "./ui/primitives"
import { SettingsBack } from "./ui/settings"

type Controls = ReturnType<typeof useEidosFileFieldPropertyControls>

export function FieldChoiceLabel({
  field,
}: {
  field: Pick<EidosFileFieldInfo, "name" | "type">
}) {
  const { interactionMode } = useEidosFileUI()
  const Icon = eidosFileFieldTypeIcon(field.type, interactionMode)
  return (
    <span className="flex min-w-0 items-center gap-2">
      {Icon ? (
        <Icon
          aria-hidden="true"
          data-eidos-file-field-type-icon={field.type}
          className="size-4 shrink-0 text-muted-foreground"
        />
      ) : null}
      <span className="truncate">{field.name}</span>
    </span>
  )
}

export function FieldSettingsBody({ controls }: { controls: Controls }) {
  return (
    <div className="eidos-field-properties-body eidos-field-inline-config">
      {controls.nameControl}
      {controls.typeControl}
      <div className="eidos-field-specific">
        {controls.optionsControl}
        {controls.settingsControl}
      </div>
    </div>
  )
}

export function FieldDeleteAction({
  field,
  controls,
  onDelete,
  fromRecord = false,
}: {
  field: EidosFileFieldInfo
  controls: Controls
  onDelete: () => void
  fromRecord?: boolean
}) {
  const { translate: t } = useEidosFileUI()
  if (
    controls.isRecordLabel ||
    field.valueKind === "system" ||
    field.settings?.isSystem === true
  )
    return null
  return (
    <footer className="eidos-field-settings-footer">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="eidos-editor-menu-item w-full justify-start text-destructive hover:bg-editor-hover hover:text-destructive focus-visible:text-destructive"
        disabled={controls.busy}
        onClick={onDelete}
      >
        <Trash2 aria-hidden="true" />
        {t(fromRecord ? "Delete field from table" : "Delete field")}
      </Button>
    </footer>
  )
}

/** Field lists return to the list. A record label opens the editor directly. */
export function FieldSettingsPage({
  field,
  controls,
  onBack,
  onDelete,
}: {
  field: EidosFileFieldInfo
  controls: Controls
  onBack?: () => void
  onDelete: () => void
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <div
      data-eidos-file-field-settings={field.type}
      aria-busy={controls.pendingUpdate}
    >
      {onBack ? (
        <header className="eidos-field-settings-header">
          <SettingsBack disabled={controls.pendingUpdate} onBack={onBack} />
          {controls.pendingUpdate ? (
            <LoaderCircle
              aria-hidden="true"
              className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
            />
          ) : null}
        </header>
      ) : (
        <p className="px-3 pt-2 text-xs leading-4 text-muted-foreground">
          {t("Field changes affect every record in this table.")}
        </p>
      )}
      {controls.error ? (
        <p
          className="break-words px-3 pt-2 text-xs leading-4 text-destructive"
          role="alert"
        >
          {controls.error}
        </p>
      ) : null}
      <FieldSettingsBody controls={controls} />
      <FieldDeleteAction
        field={field}
        controls={controls}
        onDelete={onDelete}
        fromRecord={!onBack}
      />
    </div>
  )
}
