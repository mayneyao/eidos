import { useEidosFileUI } from "./context"
import {
  EIDOS_FILE_OPTION_COLORS,
  eidosFileOptionColor,
} from "./eidos-file-field-properties"
import { cn } from "./lib/cn"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"

function OptionColorValue({
  color,
  theme,
  label,
}: {
  color: string
  theme: "light" | "dark"
  label: string
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden="true"
        data-eidos-file-option-color={color}
        className="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-black/10"
        style={{ backgroundColor: eidosFileOptionColor(color, theme) }}
      />
      <span className="truncate">{label}</span>
    </span>
  )
}

export function EidosFileOptionColorSelect({
  value,
  disabled,
  className,
  onValueChange,
}: {
  value: string
  disabled?: boolean
  className?: string
  onValueChange: (color: string) => void
}) {
  const { themeName, translate: t } = useEidosFileUI()

  return (
    <Select value={value} disabled={disabled} onValueChange={onValueChange}>
      <SelectTrigger
        aria-label={t("Color")}
        className={cn(
          "eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs",
          className
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {EIDOS_FILE_OPTION_COLORS.map((color) => (
          <SelectItem key={color.name} value={color.name}>
            <OptionColorValue
              color={color.name}
              theme={themeName}
              label={t(color.name)}
            />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
