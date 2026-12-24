import { Check } from "lucide-react"
import {
  EIDOS_FILE_OPTION_COLORS,
  eidosFileOptionColor,
} from "./eidos-file-field-properties"
import { useEidosFileUI } from "./context"
export function MobilePropertyColors({
  value,
  label,
  disabled,
  onChange,
}: {
  value: string
  label: string
  disabled: boolean
  onChange: (color: string) => void
}) {
  const { translate: t, themeName } = useEidosFileUI()
  return (
    <div className="mobile-property-setting">
      <strong>{label}</strong>
      <div role="group" aria-label={label} className="mobile-property-colors">
        {EIDOS_FILE_OPTION_COLORS.map(({ name }) => (
          <button
            key={name}
            type="button"
            disabled={disabled}
            aria-pressed={name === value}
            aria-label={t(name)}
            onClick={() => onChange(name)}
          >
            <span
              data-eidos-file-option-color={name}
              style={{
                backgroundColor: eidosFileOptionColor(name, themeName),
              }}
            >
              {name === value && <Check size={15} aria-hidden="true" />}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
