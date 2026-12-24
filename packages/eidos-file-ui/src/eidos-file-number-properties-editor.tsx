import { MobilePropertyColors } from "./mobile-property-colors"
import { MobilePropertySegments } from "./mobile-property-segments"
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
import { SettingsInfo } from "./ui/settings"
import { Switch } from "./ui/primitives"

import type { EidosFileNumberProperty } from "./eidos-file-field-properties"
import { EidosFileOptionColorSelect } from "./eidos-file-option-color-select"

export function EidosFileNumberPropertiesEditor({
  property: sourceProperty,
  disabled,
  onChange,
  className,
  segmented,
}: {
  property: EidosFileNumberProperty
  disabled: boolean
  onChange: (property: EidosFileNumberProperty) => Promise<void> | void
  className?: string
  segmented?: boolean
}) {
  const { translate: t } = useEidosFileUI()
  const [property, setProperty] = useState(sourceProperty)
  const propertyRef = useRef(sourceProperty)
  const [divideBy, setDivideBy] = useState(String(sourceProperty.divideBy))
  const skipDivideByCommitRef = useRef(false)
  const divideById = useId()
  const showNumberId = useId()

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
    <section className={cn("eidos-number-settings grid gap-0.5", className)}>
      <h3 className="sr-only">{t("Number display")}</h3>
      {segmented ? (
        <MobilePropertySegments
          label={t("Format")}
          choices={
            [
              ["number", t("Number")],
              ["percent", t("Percent")],
              ["currency", t("Currency")],
            ] as const
          }
          value={property.format}
          disabled={disabled}
          onChange={(format) => update({ format })}
        />
      ) : (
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
      )}
      <div className="eidos-field-property-row text-xs">
        <span className="eidos-field-property-label">{t("Show as")}</span>
        <div
          role="group"
          aria-label={t("Show as")}
          className="eidos-settings-segments grid grid-cols-2 rounded-md bg-muted p-0.5"
        >
          {(["number", "bar"] as const).map((showAs) => (
            <button
              key={showAs}
              aria-pressed={property.showAs === showAs}
              type="button"
              className={cn(
                "h-7 truncate rounded px-2 text-xs capitalize focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                property.showAs === showAs
                  ? "bg-popover text-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-editor-hover hover:text-foreground"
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
              className="eidos-field-property-control h-7 text-right text-xs tabular-nums"
              onChange={(event) => setDivideBy(event.target.value)}
              onBlur={commitDivideBy}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229)
                  return
                if (event.key === "Enter") {
                  event.preventDefault()
                  event.currentTarget.blur()
                }
                if (event.key === "Escape") {
                  skipDivideByCommitRef.current = true
                  setDivideBy(String(property.divideBy))
                  event.currentTarget.blur()
                }
              }}
            />
          </label>
          {segmented ? (
            <MobilePropertyColors
              label={t("Bar color")}
              value={property.color}
              disabled={disabled}
              onChange={(color) => update({ color })}
            />
          ) : (
            <label className="eidos-field-property-row text-xs">
              <span className="eidos-field-property-label">
                {t("Bar color")}
              </span>
              <EidosFileOptionColorSelect
                value={property.color}
                disabled={disabled}
                onValueChange={(color) => update({ color })}
              />
            </label>
          )}
          <div className="eidos-field-property-row text-xs">
            <div className="eidos-field-property-label flex items-center gap-1">
              <label htmlFor={showNumberId}>{t("Show number")}</label>
              <SettingsInfo
                description={t("Keep the value visible beside the bar.")}
              />
            </div>
            <Switch
              id={showNumberId}
              checked={property.showNumber}
              disabled={disabled}
              onCheckedChange={(showNumber) => update({ showNumber })}
            />
          </div>
        </>
      ) : null}
    </section>
  )
}
