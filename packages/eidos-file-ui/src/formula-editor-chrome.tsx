import { useEidosFileUI } from "./context"
import { EidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"

export function FormulaHeading({
  name,
  titleId,
  descriptionId,
  currentRecord,
}: {
  name?: string
  titleId?: string
  descriptionId?: string
  currentRecord?: boolean
}) {
  const { translate: t } = useEidosFileUI()
  return (
    <header className="eidos-field-form-heading flex min-w-0 items-center gap-2">
      <EidosFileFieldTypeIcon
        type="formula"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <h2 id={titleId} className="shrink-0 text-sm font-medium">
        {t(name ? "Edit formula" : "New formula")}
      </h2>
      {name ? (
        <span
          className="min-w-0 truncate border-l pl-2 text-[13px] text-muted-foreground"
          title={name}
        >
          {name}
        </span>
      ) : null}
      {currentRecord ? (
        <span
          id={descriptionId}
          className="ml-auto max-w-[42%] truncate text-xs text-muted-foreground"
          title={t("Preview uses the current record.")}
        >
          {t("Preview uses the current record.")}
        </span>
      ) : null}
    </header>
  )
}

export function FormulaSaveHint() {
  const { translate: t, interactionMode } = useEidosFileUI()
  if (interactionMode === "mobile") return null
  const mac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform)
  return (
    <span className="mr-auto flex items-center gap-1.5 pl-1 text-xs text-muted-foreground">
      <kbd className="font-sans">{mac ? "⌘ S" : "Ctrl + S"}</kbd>
      {t("Save")}
    </span>
  )
}

// Radix receives Escape before the search box or CodeMirror. Let the inner
// control clear its search or dismiss completion before closing the popover.
export function guardFormulaEscape(event: KeyboardEvent) {
  const target = event.target
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    (target instanceof HTMLInputElement &&
      target.hasAttribute("data-formula-search") &&
      target.value) ||
    (target instanceof Element &&
      target.closest(".cm-editor")?.querySelector(".cm-tooltip-autocomplete"))
  )
    event.preventDefault()
}
