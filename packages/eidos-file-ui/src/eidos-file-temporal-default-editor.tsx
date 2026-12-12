import { SettingsRow } from "./ui/settings"
import { useEidosFileUI } from "./context"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"

export function EidosFileTemporalDefaultEditor({
  type,
  value,
  disabled,
  onChange,
}: {
  type: "date" | "datetime"
  value: "now" | null
  disabled: boolean
  onChange: (value: "now" | null) => void
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <SettingsRow
      label={t("Default value")}
      description={t(
        "Filled when a record is created. You can edit or clear it."
      )}
    >
      <Select
        value={value ?? "none"}
        disabled={disabled}
        onValueChange={(next) => onChange(next === "now" ? "now" : null)}
      >
        <SelectTrigger
          className="eidos-view-settings-select-trigger h-7 w-fit"
          aria-label={t("Default value")}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{t("No default")}</SelectItem>
          <SelectItem value="now">
            {t(type === "date" ? "Current date" : "Current time")}
          </SelectItem>
        </SelectContent>
      </Select>
    </SettingsRow>
  )
}
