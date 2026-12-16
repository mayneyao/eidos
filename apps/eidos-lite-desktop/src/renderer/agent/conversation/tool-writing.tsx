import { useLayoutEffect, useRef } from "react"
import { Check, CircleAlert, CodeXml, LoaderCircle } from "lucide-react"
import type { ToolProgress } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"
import { Elapsed } from "./agent-work"

const labels = {
  writing: "Writing code",
  editing: "Editing code",
  compiling: "Checking plugin",
  failed: "Build failed",
  built: "Plugin ready",
} as const

export function ToolWriting({
  progress,
  started,
  follow,
}: {
  progress: ToolProgress
  started?: number
  follow: () => void
}) {
  const { t } = useEidosLiteI18n()
  const { phase, file, name, chars, preview, diagnostic } = progress
  const code = useRef<HTMLPreElement>(null)
  useLayoutEffect(() => {
    const node = code.current
    if (node) node.scrollTop = node.scrollHeight
  }, [preview])
  const Icon =
    phase === "built"
      ? Check
      : phase === "failed"
        ? CircleAlert
        : phase === "compiling"
          ? LoaderCircle
          : CodeXml
  return (
    <div className="pi-tool-writing" data-phase={phase}>
      <div className="pi-progress">
        <Icon
          size={14}
          className={phase === "compiling" ? "pi-spin" : undefined}
        />
        <span role="status">{t(labels[phase])}</span>
        <strong title={file}>
          {name ? name + " · " : ""}
          {file}
        </strong>
        {!!chars && (
          <span>
            {t("{count} characters", { count: chars.toLocaleString() })}
          </span>
        )}
        {started && <Elapsed start={started} />}
      </div>
      {!!preview && (
        <details
          onToggle={(event) => {
            if (event.currentTarget.open && code.current)
              code.current.scrollTop = code.current.scrollHeight
            follow()
          }}
        >
          <summary>{t("Live source preview")}</summary>
          <pre ref={code}>{preview}</pre>
        </details>
      )}
      {diagnostic && <div className="pi-compile-error">{diagnostic}</div>}
    </div>
  )
}
