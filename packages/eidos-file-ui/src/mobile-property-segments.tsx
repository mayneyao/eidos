export function MobilePropertySegments<V extends string>({
  label,
  choices,
  value,
  disabled,
  onChange,
}: {
  label: string
  choices: readonly (readonly [V, string])[]
  value: V
  disabled: boolean
  onChange: (value: V) => void
}) {
  return (
    <div className="mobile-property-setting">
      <strong>{label}</strong>
      <div role="group" aria-label={label} className="eidos-settings-segments">
        {choices.map(([key, text]) => (
          <button
            type="button"
            key={key}
            aria-pressed={value === key}
            disabled={disabled}
            onClick={() => {
              if (value !== key) onChange(key)
            }}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}
