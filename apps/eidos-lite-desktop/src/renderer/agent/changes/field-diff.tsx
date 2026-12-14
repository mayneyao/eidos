import { ArrowRight } from "lucide-react"
import { eidosFileOptionColor } from "@eidos.space/eidos-file-ui"
import type { PiFieldDiff } from "../../../shared/agent/pi"
import type { ResolvedAppearance } from "../../app-appearance"
import { useEidosLiteI18n } from "../../i18n"

export function FieldDiff({
  diff,
  theme,
}: {
  diff: PiFieldDiff
  theme: ResolvedAppearance
}) {
  const { t } = useEidosLiteI18n()
  const { before, after } = diff
  const label = (type: string) =>
    t(type.charAt(0).toUpperCase() + type.slice(1))
  const options = new Map(before.options.map((o) => [o.name, o.color]))
  const next = new Map(after.options.map((o) => [o.name, o.color]))
  const names = [...new Set([...next.keys(), ...options.keys()])].filter(
    (name) => options.get(name) !== next.get(name)
  )
  function chip(name: string, color?: string) {
    if (!color) return <span>—</span>
    return (
      <span
        data-eidos-file-option-color={color}
        title={name + " · " + label(color)}
        style={{ backgroundColor: eidosFileOptionColor(color, theme) }}
      >
        {name}
      </span>
    )
  }
  return (
    <div className="pi-field-diff">
      <div>
        <b>{diff.name}</b>
        {before.type !== after.type ? (
          <>
            <span className="pi-turn-before">{label(before.type)}</span>
            <ArrowRight size={14} />
            <span className="pi-turn-after">{label(after.type)}</span>
          </>
        ) : (
          <span>{label(after.type)}</span>
        )}
      </div>
      {!!names.length && (
        <div className="pi-field-options">
          {names.map((name) => (
            <div key={name}>
              {before.options.length > 0 && (
                <>
                  {chip(name, options.get(name))}
                  <ArrowRight size={14} />
                </>
              )}
              {chip(name, next.get(name))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
