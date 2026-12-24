import {
  useId,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"
import {
  compileEidosFileFormula,
  compileEidosFileFormulaFields,
  type EidosFileFieldInfo,
  type EidosFileFormulaPreview,
  type EidosFileFormulaPreviewInput,
  type EidosFileFormulaResultType,
  type EidosFileRowValue,
} from "@eidos.space/eidos-file"
import {
  AlertCircle,
  Check,
  FunctionSquare,
  LoaderCircle,
  Search,
  Variable,
  X,
} from "lucide-react"

import { useEidosFileUI } from "./context"
import { useEidosFileCalendarExecution } from "./eidos-file-calendar-context"
import {
  eidosFileFieldTypeIcon,
  eidosFileFieldTypeOptions,
  EidosFileFieldTypeIcon,
} from "./eidos-file-field-type-picker"
import {
  eidosFileFormulaCompletions,
  type EidosFileFormulaCompletion,
} from "./eidos-file-formula-completions"
import {
  EidosFileFormulaInput,
  type EidosFileFormulaInputRef,
} from "./eidos-file-formula-input"
import { cn } from "./lib/cn"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"

export type { EidosFileFormulaInputRef }

const FORMULA_DISPLAY_TYPES = [
  "text",
  "number",
  "integer",
  "checkbox",
  "date",
  "datetime",
  "url",
] as const satisfies readonly EidosFileFormulaResultType[]

const DISPLAY_TYPES = eidosFileFieldTypeOptions(FORMULA_DISPLAY_TYPES)

type FormulaStatus = "idle" | "checking" | "valid" | "error"

function formulaDraftFields(
  field: EidosFileFieldInfo | null,
  fields: EidosFileFieldInfo[],
  input: EidosFileFormulaPreviewInput
): EidosFileFieldInfo[] {
  const existing =
    field ??
    fields.find(
      (candidate) => candidate.tableColumnName === input.columnName
    ) ??
    null
  const draft: EidosFileFieldInfo = existing
    ? {
        ...existing,
        name: input.name,
        property: { formula: input.formula, displayType: input.displayType },
        dependsOn: null,
      }
    : {
        id: `preview:${input.columnName}`,
        tableId: fields[0]?.tableId ?? "preview",
        name: input.name,
        type: "formula",
        tableName: fields[0]?.tableName ?? "Preview",
        tableColumnName: input.columnName,
        physicalName: null,
        isRecordLabel: false,
        position: fields.length,
        settings: {},
        property: { formula: input.formula, displayType: input.displayType },
        storageCodec: "scalar",
        valueKind: "derived",
        isHidden: false,
        isDerived: true,
        sourceTableColumnName: null,
        dependsOn: null,
      }
  const candidates = existing
    ? fields.map((candidate) =>
        candidate.tableColumnName === input.columnName ? draft : candidate
      )
    : [...fields, draft]
  const compiled = compileEidosFileFormula(draft, candidates)
  const resolvedDraft: EidosFileFieldInfo = {
    ...draft,
    property: { ...draft.property, expression: compiled.expression },
    dependsOn: compiled.dependencies,
  }
  const resolved = candidates.map((candidate) =>
    candidate.tableColumnName === input.columnName ? resolvedDraft : candidate
  )
  compileEidosFileFormulaFields(resolved)
  return resolved
}

function localFormulaPreview(
  field: EidosFileFieldInfo | null,
  fields: EidosFileFieldInfo[],
  input: EidosFileFormulaPreviewInput
): EidosFileFormulaPreview {
  const resolved = formulaDraftFields(field, fields, input)
  const draft = resolved.find(
    (candidate) => candidate.tableColumnName === input.columnName
  )
  if (!draft || typeof draft.property?.expression !== "string") {
    throw new Error("Unable to compile formula")
  }
  const dependencies = Array.isArray(draft.dependsOn)
    ? draft.dependsOn.flatMap((columnName) => {
        if (typeof columnName !== "string") return []
        const dependency = resolved.find(
          (candidate) => candidate.tableColumnName === columnName
        )
        return [{ name: dependency?.name ?? columnName, columnName }]
      })
    : []
  return { expression: draft.property.expression, dependencies, samples: [] }
}

function formulaError(error: unknown): string {
  return (error instanceof Error ? error.message : "Unable to validate formula")
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^Error:\s*/i, "")
}

function displayValue(value: EidosFileRowValue): string {
  if (value === null) return "Null"
  if (typeof value === "boolean") return value ? "True" : "False"
  if (value instanceof Uint8Array) return `${value.byteLength} bytes`
  return String(value)
}

export interface EidosFileFormulaComposerProps {
  field: EidosFileFieldInfo | null
  fields: EidosFileFieldInfo[]
  name: string
  columnName: string
  formula: string
  displayType: EidosFileFormulaResultType
  propertyPage?: boolean
  editorRef?: RefObject<EidosFileFormulaInputRef>
  onFormulaChange: (formula: string) => void
  onDisplayTypeChange: (displayType: EidosFileFormulaResultType) => void
  onPreview?: (
    input: EidosFileFormulaPreviewInput
  ) => Promise<EidosFileFormulaPreview>
  onValidityChange?: (valid: boolean) => void
  onEscape?: () => void
  onSaveShortcut?: () => void
  disabled?: boolean
}

export function EidosFileFormulaComposer({
  field,
  fields,
  name,
  columnName,
  formula,
  displayType,
  propertyPage = false,
  editorRef: externalEditorRef,
  onFormulaChange,
  onDisplayTypeChange,
  onPreview,
  onValidityChange,
  onEscape,
  onSaveShortcut,
  disabled = false,
}: EidosFileFormulaComposerProps) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const calendar = useEidosFileCalendarExecution()
  const internalEditorRef = useRef<EidosFileFormulaInputRef>(null)
  const editorRef = externalEditorRef ?? internalEditorRef
  const validationSequence = useRef(0)
  const referenceNodes = useRef(new Map<string, HTMLButtonElement>())
  const [status, setStatus] = useState<FormulaStatus>("idle")
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<EidosFileFormulaPreview | null>(null)
  const [selectedReferenceId, setSelectedReferenceId] = useState<string | null>(
    null
  )
  const completions = useMemo(
    () =>
      eidosFileFormulaCompletions(
        fields,
        columnName,
        calendar !== undefined
      ).map((item) =>
        item.kind === "field" ? item : { ...item, info: t(item.info) }
      ),
    [calendar, columnName, fields, t]
  )
  const [query, setQuery] = useState("")
  const referenceListId = useId()
  const search = query.trim().toLowerCase()
  const matches = useMemo(
    () =>
      search
        ? completions.filter((item) =>
            [
              item.label,
              item.displayLabel,
              item.kind === "field" ? t(item.info) : item.info,
            ].some((value) => value?.toLowerCase().includes(search))
          )
        : completions,
    [completions, search, t]
  )
  const selectedCompletion =
    matches.find((completion) => completion.id === selectedReferenceId) ??
    (search ? matches[0] : null)
  const activeIndex = selectedCompletion
    ? matches.indexOf(selectedCompletion)
    : -1
  const ReferenceIcon =
    selectedCompletion?.kind === "field"
      ? (eidosFileFieldTypeIcon(selectedCompletion.info, interactionMode) ??
        Variable)
      : FunctionSquare

  useEffect(() => {
    if (!mobile) editorRef.current?.focus()
  }, [editorRef, mobile])

  useEffect(() => {
    const sequence = ++validationSequence.current
    const trimmedFormula = formula.trim()
    if (!trimmedFormula || !name.trim() || !columnName) {
      setStatus("idle")
      setError(null)
      setPreview(null)
      onValidityChange?.(false)
      return
    }
    const input: EidosFileFormulaPreviewInput = {
      name: name.trim(),
      columnName,
      formula: trimmedFormula,
      displayType,
      ...(calendar ? { calendar } : {}),
    }
    let localPreview: EidosFileFormulaPreview
    try {
      localPreview = localFormulaPreview(field, fields, input)
      setPreview(localPreview)
      setError(null)
    } catch (validationError) {
      setStatus("error")
      setError(formulaError(validationError))
      setPreview(null)
      onValidityChange?.(false)
      return
    }
    if (!onPreview) {
      setStatus("valid")
      onValidityChange?.(true)
      return
    }
    setStatus("checking")
    onValidityChange?.(false)
    const timer = window.setTimeout(() => {
      void onPreview(input)
        .then((result) => {
          if (validationSequence.current !== sequence) return
          setPreview(result)
          setStatus("valid")
          setError(null)
          onValidityChange?.(true)
        })
        .catch((previewError) => {
          if (validationSequence.current !== sequence) return
          setPreview(localPreview)
          setStatus("error")
          setError(formulaError(previewError))
          onValidityChange?.(false)
        })
    }, 350)
    return () => {
      window.clearTimeout(timer)
      validationSequence.current++
    }
  }, [
    calendar,
    columnName,
    displayType,
    field,
    fields,
    formula,
    name,
    onPreview,
    onValidityChange,
  ])

  const selectToken = (token: string | null) => {
    if (!token) return
    const completion = completions.find(
      (candidate) =>
        candidate.label.toLowerCase() === token.toLowerCase() ||
        (candidate.kind === "field" &&
          candidate.id.toLowerCase().endsWith(`:${token.toLowerCase()}`))
    )
    if (!completion) return
    setSelectedReferenceId(completion.id)
    referenceNodes.current
      .get(completion.id)
      ?.scrollIntoView?.({ block: "nearest" })
  }

  const insertCompletion = (completion: EidosFileFormulaCompletion) => {
    if (disabled) return
    setQuery("")
    editorRef.current?.insertText(
      completion.insert,
      completion.cursorOffset ?? 0
    )
    setSelectedReferenceId(completion.id)
  }

  if (mobile && propertyPage) {
    const numeric = new Set(
      fields
        .filter((f) => ["number", "integer", "rating"].includes(f.type))
        .map((f) => f.name)
    )
    const refs = completions
      .filter((c) => c.kind === "field")
      .sort(
        (a, b) => Number(numeric.has(b.label)) - Number(numeric.has(a.label))
      )
    return (
      <div className="mobile-inline-formula">
        <div className="mobile-property-setting">
          <strong>{t("Formula expression")}</strong>
          <EidosFileFormulaInput
            ref={editorRef}
            value={formula}
            completions={completions}
            disabled={disabled}
            onChange={onFormulaChange}
            placeholder={t("Enter a Formula expression")}
          />
        </div>
        <div className="mobile-formula-keys">
          {refs.slice(0, 2).map((c) => (
            <button
              type="button"
              disabled={disabled}
              key={c.id}
              title={c.insert}
              className="mobile-formula-reference"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => insertCompletion(c)}
            >
              {c.insert}
            </button>
          ))}
          {["+", "*", "()"].map((key) => (
            <button
              key={key}
              type="button"
              disabled={disabled}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() =>
                editorRef.current?.insertText(key, key === "()" ? -1 : 0)
              }
            >
              {key}
            </button>
          ))}
        </div>
        <p className="mobile-property-hint">
          {t("Quote field names. Preview uses the current record.")}
        </p>
        <div
          className="mobile-property-preview"
          role="status"
          data-eidos-file-formula-status={status}
        >
          <strong>{t("Record preview")}</strong>
          <div>
            {status === "checking" ? (
              t("Checking against this Eidos File…")
            ) : status === "error" ? (
              <details>
                <summary>{t("Formula needs correction")}</summary>
                {error}
              </details>
            ) : status === "valid" ? (
              preview?.samples[0] ? (
                displayValue(preview.samples[0].value)
              ) : (
                t("Formula is valid.")
              )
            ) : (
              t("Enter a Formula expression")
            )}
          </div>
        </div>
        <label className="mobile-property-info">
          <span>{t("Display as")}</span>
          <select
            disabled={disabled}
            value={displayType}
            onChange={(e) =>
              onDisplayTypeChange(e.target.value as EidosFileFormulaResultType)
            }
          >
            {DISPLAY_TYPES.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </select>
        </label>
        <select
          aria-label={t("Fields and functions")}
          disabled={disabled}
          value=""
          onChange={(e) => {
            const option = completions.find((c) => c.id === e.target.value)
            if (option) insertCompletion(option)
          }}
        >
          <option value="" disabled>
            {t("Fields and functions")}
          </option>
          {completions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
    )
  }
  return (
    <div
      className="eidos-file-formula-composer min-h-0"
      aria-busy={disabled ? "true" : undefined}
      data-eidos-file-formula-composer
    >
      <section className="min-w-0">
        <div className="p-3">
          <EidosFileFormulaInput
            ref={editorRef}
            value={formula}
            completions={completions}
            disabled={disabled}
            onChange={onFormulaChange}
            onEscape={onEscape}
            onSave={onSaveShortcut}
            onCurrentTokenChange={selectToken}
            placeholder={t("Enter a Formula expression")}
          />
        </div>
        <div className="flex items-start gap-2 border-t px-3 py-1.5">
          {status === "valid" && preview?.samples.length ? (
            <span className="py-1 text-xs leading-5 text-muted-foreground">
              {t("Preview")}
            </span>
          ) : null}
          <div
            className={cn(
              "flex min-w-0 flex-1 items-start gap-2 py-1 text-xs",
              status === "error" && "text-destructive"
            )}
            role="status"
            aria-live="polite"
            data-eidos-file-formula-status={status}
          >
            {status === "checking" ? (
              <LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
            ) : status === "valid" ? (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            ) : status === "error" ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <FunctionSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="eidos-file-formula-preview-value min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words leading-5">
              {status === "checking"
                ? t("Checking against this Eidos File…")
                : status === "error"
                  ? error
                  : status === "valid"
                    ? preview?.samples[0]
                      ? displayValue(preview.samples[0].value)
                      : `${t("Formula is valid.")}${
                          preview?.dependencies.length
                            ? ` ${t("Uses {fields}.", {
                                fields: preview.dependencies
                                  .map((item) => item.name)
                                  .join(", "),
                              })}`
                            : ""
                        }`
                    : t("Start typing to validate and preview this formula.")}
            </span>
          </div>
          <div
            className={cn(
              "eidos-file-formula-display-row flex shrink-0 gap-2",
              mobile ? "flex-col items-end" : "items-center"
            )}
          >
            <span className="eidos-formula-display-label shrink-0 whitespace-nowrap text-xs text-muted-foreground">
              {t("Display as")}
            </span>
            <Select
              value={displayType}
              disabled={disabled}
              onValueChange={(value) =>
                onDisplayTypeChange(value as EidosFileFormulaResultType)
              }
            >
              <SelectTrigger
                aria-label={t("Display as")}
                title={t("Display as")}
                className="eidos-file-formula-display-select eidos-editor-label h-7 w-fit gap-1 whitespace-nowrap border-transparent bg-transparent px-1 hover:bg-editor-hover"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DISPLAY_TYPES.map((type) => (
                  <SelectItem key={type.value} value={type.value}>
                    <span className="flex items-center gap-2">
                      <EidosFileFieldTypeIcon
                        type={type.value}
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      />
                      <span>{t(type.label)}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </section>

      <section
        className="eidos-file-formula-reference-browser grid border-t bg-muted/15"
        data-mobile-formula-references={mobile ? "" : undefined}
      >
        <div className="min-w-0 border-r">
          {mobile ? (
            <p className="border-b px-3 py-2 text-xs font-medium">
              {t("Fields & functions")}
            </p>
          ) : (
            <div className="flex h-9 items-center gap-2 border-b px-3 text-muted-foreground">
              <Search className="size-4 shrink-0" aria-hidden="true" />
              <span className="sr-only">{t("Fields & functions")}</span>
              <input
                data-formula-search=""
                aria-label={t("Search fields and functions")}
                role="combobox"
                aria-expanded="true"
                aria-controls={referenceListId}
                aria-activedescendant={
                  activeIndex < 0
                    ? undefined
                    : referenceListId + "-" + activeIndex
                }
                className="eidos-editor-label h-7 min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
                value={query}
                placeholder={t("Search fields and functions")}
                disabled={disabled}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setSelectedReferenceId(null)
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229)
                    return
                  if (event.key === "Escape" && query) {
                    event.preventDefault()
                    event.stopPropagation()
                    setQuery("")
                    return
                  }
                  if (event.key === "Enter") {
                    event.preventDefault()
                    event.stopPropagation()
                    const match = selectedCompletion ?? matches[0]
                    if (match) insertCompletion(match)
                    return
                  }
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                    return
                  event.preventDefault()
                  event.stopPropagation()
                  const next =
                    matches[
                      Math.max(
                        0,
                        Math.min(
                          matches.length - 1,
                          activeIndex + (event.key === "ArrowDown" ? 1 : -1)
                        )
                      )
                    ]
                  if (next) {
                    setSelectedReferenceId(next.id)
                    referenceNodes.current
                      .get(next.id)
                      ?.scrollIntoView?.({ block: "nearest" })
                  }
                }}
              />
              {query ? (
                <button
                  type="button"
                  className="rounded p-1 hover:bg-editor-hover"
                  aria-label={t("Clear search")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setQuery("")}
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>
          )}
          <div
            id={referenceListId}
            role={mobile ? undefined : "listbox"}
            aria-label={t("Fields & functions")}
            className="eidos-file-formula-reference-list overflow-y-auto overscroll-contain p-1"
          >
            {matches.length ? (
              matches.map((completion, index) => {
                const Icon =
                  completion.kind === "field"
                    ? (eidosFileFieldTypeIcon(
                        completion.info,
                        interactionMode
                      ) ?? Variable)
                    : FunctionSquare
                return (
                  <button
                    key={completion.id}
                    ref={(node) => {
                      if (node) referenceNodes.current.set(completion.id, node)
                      else referenceNodes.current.delete(completion.id)
                    }}
                    type="button"
                    disabled={disabled}
                    data-formula-reference={completion.id}
                    id={referenceListId + "-" + index}
                    role={mobile ? undefined : "option"}
                    aria-selected={
                      mobile ? undefined : selectedCompletion === completion
                    }
                    tabIndex={mobile ? undefined : -1}
                    onMouseDown={(event) => event.preventDefault()}
                    className={cn(
                      "eidos-editor-label flex w-full items-center gap-2 rounded-[var(--editor-item-radius)] px-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                      mobile ? "min-h-11" : "min-h-7",
                      selectedCompletion === completion && "bg-editor-hover"
                    )}
                    onMouseEnter={() => setSelectedReferenceId(completion.id)}
                    onFocus={() => setSelectedReferenceId(completion.id)}
                    onClick={() => insertCompletion(completion)}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 items-center justify-between gap-1.5">
                      <span
                        className={cn(
                          "truncate",
                          completion.kind !== "field" && "font-mono text-xs"
                        )}
                      >
                        {completion.displayLabel ?? completion.label}
                      </span>
                      {completion.kind === "field" ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {t(completion.info)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                )
              })
            ) : (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {t("No matching fields or functions.")}
              </p>
            )}
          </div>
        </div>
        <div
          className="eidos-file-formula-reference-detail min-w-0 p-3 text-xs text-muted-foreground"
          hidden={mobile}
        >
          {selectedCompletion ? (
            <>
              <div className="flex items-center gap-2 text-foreground">
                <ReferenceIcon className="size-4 shrink-0 text-muted-foreground" />
                <code className="truncate font-mono text-xs font-medium">
                  {selectedCompletion.displayLabel ?? selectedCompletion.label}
                </code>
              </div>
              <p
                className={cn(
                  "mt-2 leading-5",
                  selectedCompletion.kind === "field" && "capitalize"
                )}
              >
                {selectedCompletion.kind === "field"
                  ? t(selectedCompletion.info)
                  : selectedCompletion.info}
              </p>
              {selectedCompletion.example ? (
                <pre className="mt-3 overflow-x-auto rounded-md border bg-background px-2.5 py-2 font-mono text-[11px] text-foreground">
                  {selectedCompletion.example}
                </pre>
              ) : null}
            </>
          ) : (
            <>
              <p className="font-medium text-foreground">{t("Reference")}</p>
              <p className="mt-2 leading-5">
                {t(
                  "Select a field or function to inspect it, or type in the editor to use autocomplete."
                )}
              </p>
            </>
          )}
        </div>
      </section>
    </div>
  )
}
