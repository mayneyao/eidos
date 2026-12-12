import type { ReactNode } from "react"
import { ArrowLeft, Info } from "lucide-react"

import { useEidosFileUI } from "../context"
import { Tooltip } from "./primitives"

export function SettingsInfo({ description }: { description: string }) {
  const { translate: t } = useEidosFileUI()
  return (
    <Tooltip content={description}>
      <button
        type="button"
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground/75 hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring"
        aria-label={t("More information")}
      >
        <Info className="size-3.5" strokeWidth={1.75} />
      </button>
    </Tooltip>
  )
}

export function SettingsBack({
  onBack,
  disabled,
}: {
  onBack: () => void
  disabled?: boolean
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onBack}
      className="eidos-settings-back flex h-7 items-center gap-1.5 rounded px-1.5 text-muted-foreground hover:bg-editor-hover hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring disabled:opacity-50"
    >
      <ArrowLeft className="size-3.5" />
      {t("Back")}
    </button>
  )
}

export function SettingsRow({
  children,
  description,
  htmlFor,
  label,
}: {
  children: ReactNode
  description?: string
  htmlFor?: string
  label: string
}) {
  return (
    <div className="eidos-view-setting-row flex min-h-7 items-center justify-between gap-2 px-1.5 text-xs">
      <div className="flex min-w-0 shrink items-center gap-1">
        <div className="min-w-0">
          {htmlFor ? (
            <label
              className="font-medium text-muted-foreground"
              htmlFor={htmlFor}
            >
              {label}
            </label>
          ) : (
            <span className="font-medium text-muted-foreground">{label}</span>
          )}
        </div>
        {description ? <SettingsInfo description={description} /> : null}
      </div>
      <div className="flex min-w-0 flex-1 justify-end text-right">
        {children}
      </div>
    </div>
  )
}
