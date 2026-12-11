import { useEffect, useId, useRef, useState } from "react"

import { useEidosFileUI } from "./context"
import { cn } from "./lib/cn"
import { Input } from "./ui/primitives"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"
import { Switch } from "./ui/primitives"

import {
  EIDOS_FILE_OPTION_COLORS,
  type EidosFileNumberProperty,
} from "./eidos-file-field-properties"

export function EidosFileNumberPropertiesEditor({
  property: sourceProperty,
  disabled,
  onChange,
  className,
}: {
  property: EidosFileNumberProperty
  disabled: boolean
  onChange: (property: EidosFileNumberProperty) => Promise<void> | void
  className?: string
}) {
  const { translate: t } = useEidosFileUI()
  const [property, setProperty] = useState(sourceProperty)
  const propertyRef = useRef(sourceProperty)
  const [divideBy, setDivideBy] = useState(String(sourceProperty.divideBy))
  const skipDivideByCommitRef = useRef(false)
  const divideById = useId()

  useEffect(() => {
    propertyRef.current = sourceProperty
    setProperty(sourceProperty)
    setDivideBy(String(sourceProperty.divideBy))
  }, [sourceProperty])

  const update = (changes: Partial<EidosFileNumberProperty>) => {
    const previous = propertyRef.current
    const next = { ...previous, ...changes }
    propertyRef.current = next
    setProperty(next)
    void Promise.resolve()
      .then(() => onChange(next))
      .catch(() => {
        if (propertyRef.current !== next) return
        propertyRef.current = previous
        setProperty(previous)
        setDivideBy((current) =>
          current === String(next.divideBy)
            ? String(previous.divideBy)
            : current
        )
      })
  }

  const commitDivideBy = () => {
    if (skipDivideByCommitRef.current) {
      skipDivideByCommitRef.current = false
      return
    }
    const value = Number(divideBy)
    if (Number.isFinite(value) && value > 0 && value !== property.divideBy) {
      update({ divideBy: value })
    } else {
      setDivideBy(String(property.divideBy))
    }
  }

  return (
    <section className={cn("grid gap-2", className)}>
      <h3 className="text-xs font-medium">{t("Number display")}</h3>
      <label className="eidos-field-property-row text-xs">
        <span className="eidos-field-property-label">{t("Format")}</span>
        <Select
          value={property.format}
          disabled={disabled}
          onValueChange={(format) =>
            update({ format: format as EidosFileNumberProperty["format"] })
          }
        >
          <SelectTrigger className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="number">{t("Number")}</SelectItem>
            <SelectItem value="percent">{t("Percent")}</SelectItem>
            <SelectItem value="currency">{t("Currency")}</SelectItem>
          </SelectContent>
        </Select>
      </label>
      <div className="eidos-field-property-row text-xs">
        <span className="eidos-field-property-label">{t("Show as")}</span>
        <div className="grid grid-cols-2 rounded bg-muted/30 p-0.5">
          {(["number", "bar"] as const).map((showAs) => (
            <button
              key={showAs}
              type="button"
              className={cn(
                "h-7 rounded-[3px] text-xs capitalize focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                property.showAs === showAs
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
              disabled={disabled}
              onClick={() => update({ showAs })}
            >
              {t(showAs)}
            </button>
          ))}
        </div>
      </div>
      {property.showAs === "bar" ? (
        <>
          <label
            className="eidos-field-property-row text-xs"
            htmlFor={divideById}
          >
            <span className="eidos-field-property-label">
              {t("Bar maximum")}
            </span>
            <Input
              id={divideById}
              value={divideBy}
              disabled={disabled}
              inputMode="decimal"
              className="eidos-field-property-control h-7 text-xs"
              onChange={(event) => setDivideBy(event.target.value)}
              onBlur={commitDivideBy}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur()
                if (event.key === "Escape") {
                  skipDivideByCommitRef.current = true
                  setDivideBy(String(property.divideBy))
                  event.currentTarget.blur()
                }
              }}
            />
          </label>
          <label className="eidos-field-property-row text-xs">
            <span className="eidos-field-property-label">{t("Bar color")}</span>
            <Select
              value={property.color}
              disabled={disabled}
              onValueChange={(color) => update({ color })}
            >
              <SelectTrigger className="eidos-field-property-control eidos-field-property-select-trigger h-7 w-fit max-w-full flex-none justify-end text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EIDOS_FILE_OPTION_COLORS.map((color) => (
                  <SelectItem key={color.name} value={color.name}>
                    <span className="capitalize">{t(color.name)}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <div className="eidos-field-property-row text-xs">
            <div className="eidos-field-property-label grid gap-0.5 whitespace-normal">
              <span>{t("Show number")}</span>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-3">
              <span className="text-[11px] leading-4 text-muted-foreground">
                {t("Keep the value visible beside the bar.")}
              </span>
              <Switch
                checked={property.showNumber}
                disabled={disabled}
                onCheckedChange={(showNumber) => update({ showNumber })}
              />
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}
