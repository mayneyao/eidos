import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react"
import type {
  EidosFileCsvFieldType,
  EidosFileCsvImportOptions,
  EidosFileCsvImportPlan,
} from "@eidos.space/eidos-file"
import {
  AlertTriangle,
  FileSpreadsheet,
  FileUp,
  LoaderCircle,
} from "lucide-react"

import { useEidosFileUI } from "./context"
import { useEidosFilePendingEdit } from "./use-pending-edit"
import {
  eidosFileFieldTypeOptions,
  EidosFileFieldTypeIcon,
} from "./eidos-file-field-type-picker"
import { cn } from "./lib/cn"
import {
  Button,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/primitives"

import {
  EidosFileCsvOperationProgressBar,
  type EidosFileCsvOperationProgress,
} from "./eidos-file-csv-operation-progress"

type CsvSelection =
  | { canceled: true; token: null; fileName: null }
  | { canceled: false; token: string; fileName: string }

export interface EidosFileCsvImportPopoverProps {
  disabled?: boolean
  triggerVariant?: "workbar" | "empty-state" | "sheet-create"
  copy?: {
    actionAriaLabel?: string
    actionLabel?: string
  }
  onSelect: () => Promise<CsvSelection>
  onPreview: (
    token: string,
    options: EidosFileCsvImportOptions,
    operationId: string
  ) => Promise<EidosFileCsvImportPlan>
  onImport: (
    token: string,
    options: EidosFileCsvImportOptions,
    operationId: string
  ) => Promise<void>
  onProgress: (
    operationId: string
  ) => Promise<EidosFileCsvOperationProgress | null>
  onCancel: (operationId: string) => Promise<boolean>
  onImported?: () => void
}

interface CsvColumnDraft {
  sourceIndex: number
  name: string
  type: "record-label" | EidosFileCsvFieldType
}

const CSV_FIELD_TYPES = [
  "text",
  "number",
  "integer",
  "checkbox",
  "date",
  "datetime",
  "url",
] as const satisfies readonly EidosFileCsvFieldType[]

const FIELD_TYPES = eidosFileFieldTypeOptions(CSV_FIELD_TYPES)

function newOperationId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `csv-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )
}

function isCanceledError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.toLowerCase().includes("cancel")
  )
}

function progressPercent(
  progress: EidosFileCsvOperationProgress | null
): number {
  if (!progress || progress.totalBytes <= 0) return 0
  return Math.max(
    0,
    Math.min(
      100,
      Math.round((progress.processedBytes / progress.totalBytes) * 100)
    )
  )
}

function draftsFromPlan(plan: EidosFileCsvImportPlan): CsvColumnDraft[] {
  return plan.columns.map((column) => ({
    sourceIndex: column.sourceIndex,
    name: column.name,
    type: column.type,
  }))
}

export function EidosFileCsvImportPopover({
  disabled = false,
  triggerVariant = "workbar",
  copy,
  onSelect,
  onPreview,
  onImport,
  onProgress,
  onCancel,
  onImported,
}: EidosFileCsvImportPopoverProps) {
  const { translate: t } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [sourceFileName, setSourceFileName] = useState<string | null>(null)
  const [plan, setPlan] = useState<EidosFileCsvImportPlan | null>(null)
  const [tableName, setTableName] = useState("")
  const [columns, setColumns] = useState<CsvColumnDraft[]>([])
  const [validating, setValidating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [operationId, setOperationId] = useState<string | null>(null)
  const [progress, setProgress] =
    useState<EidosFileCsvOperationProgress | null>(null)
  const previewSequence = useRef(0)
  const activeOperation = useRef<string | null>(null)
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel
  const validatedTypes = useRef("")
  const pausedTypes = useRef("")
  const planReady = plan !== null
  const typeSignature = columns.map((column) => column.type).join("\u0000")
  const typesValidated = validatedTypes.current === typeSignature
  const namesValid =
    Boolean(tableName.trim()) && columns.every((column) => column.name.trim())

  const options = useMemo<EidosFileCsvImportOptions>(
    () => ({
      tableName,
      columns: columns.map((column) => ({
        sourceIndex: column.sourceIndex,
        name: column.name,
        ...(column.type === "record-label" ? {} : { type: column.type }),
      })),
    }),
    [columns, tableName]
  )
  const optionsRef = useRef(options)
  optionsRef.current = options
  const namingError = namesValid
    ? null
    : t("Table and field names cannot be empty")
  const displayedError = namingError ?? error
  const busy = selecting || validating || importing
  useEidosFilePendingEdit(open || busy || canceling)

  const startPreview = useCallback(
    async (
      nextToken: string,
      previewOptions: EidosFileCsvImportOptions,
      initialize: boolean
    ) => {
      const previousOperation = activeOperation.current
      if (previousOperation) void onCancel(previousOperation)
      const sequence = ++previewSequence.current
      const nextOperationId = newOperationId()
      activeOperation.current = nextOperationId
      setOperationId(nextOperationId)
      setProgress(null)
      setValidating(true)
      setCanceling(false)
      setError(null)
      setNotice(null)
      pausedTypes.current = ""
      try {
        const nextPlan = await onPreview(
          nextToken,
          previewOptions,
          nextOperationId
        )
        if (previewSequence.current !== sequence) return
        setPlan(nextPlan)
        if (initialize) {
          setTableName(nextPlan.tableName)
          setColumns(draftsFromPlan(nextPlan))
        }
        validatedTypes.current = nextPlan.columns
          .map((column) => column.type)
          .join("\u0000")
      } catch (previewError) {
        if (previewSequence.current !== sequence) return
        if (isCanceledError(previewError)) {
          if (!initialize) {
            pausedTypes.current =
              previewOptions.columns
                ?.map((column) => column.type ?? "record-label")
                .join("\u0000") ?? ""
          }
          setNotice(
            t("CSV analysis canceled. Choose another file or try again.")
          )
        } else {
          setError(
            previewError instanceof Error
              ? previewError.message
              : t("Unable to validate CSV")
          )
        }
      } finally {
        if (previewSequence.current === sequence) {
          activeOperation.current = null
          setOperationId(null)
          setValidating(false)
          setCanceling(false)
        }
      }
    },
    [onCancel, onPreview, t]
  )

  const chooseFile = async () => {
    if (disabled || busy) return
    setSelecting(true)
    setError(null)
    setNotice(null)
    try {
      const selection = await onSelect()
      if (selection.canceled) return
      setToken(selection.token)
      setSourceFileName(selection.fileName)
      setPlan(null)
      setTableName("")
      setColumns([])
      setOpen(true)
      void startPreview(selection.token, {}, true)
    } catch (selectionError) {
      setToken(null)
      setSourceFileName(null)
      setError(
        selectionError instanceof Error
          ? selectionError.message
          : t("Unable to select CSV")
      )
      setOpen(true)
    } finally {
      setSelecting(false)
    }
  }

  useEffect(() => {
    if (!operationId) return
    let disposed = false
    let timer: number | undefined
    const poll = async () => {
      try {
        const nextProgress = await onProgress(operationId)
        if (disposed) return
        if (nextProgress) setProgress(nextProgress)
      } catch {
        // The operation promise owns the user-facing error state.
      }
      if (!disposed) timer = window.setTimeout(() => void poll(), 120)
    }
    void poll()
    return () => {
      disposed = true
      if (timer) window.clearTimeout(timer)
    }
  }, [onProgress, operationId])

  useEffect(
    () => () => {
      if (activeOperation.current) {
        void onCancelRef.current(activeOperation.current)
      }
    },
    []
  )

  useEffect(() => {
    if (!open || !token || !planReady) return
    if (!namesValid) {
      previewSequence.current += 1
      if (activeOperation.current) {
        void onCancel(activeOperation.current)
        activeOperation.current = null
        setOperationId(null)
      }
      setValidating(false)
      setCanceling(false)
      return
    }
    if (validatedTypes.current === typeSignature) {
      setValidating(false)
      setError(null)
      return
    }
    if (pausedTypes.current === typeSignature) {
      setValidating(false)
      return
    }
    const timeout = window.setTimeout(() => {
      void startPreview(token, optionsRef.current, false)
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [
    namesValid,
    onCancel,
    open,
    planReady,
    startPreview,
    token,
    typeSignature,
  ])

  const cancelOperation = async () => {
    const currentOperation = activeOperation.current
    if (!currentOperation || canceling) return
    setCanceling(true)
    setNotice(t("Canceling CSV operation…"))
    const canceled = await onCancel(currentOperation).catch(() => false)
    if (!canceled) {
      setCanceling(false)
      setNotice(null)
      setError(t("Unable to cancel CSV operation"))
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (
      !token ||
      !plan ||
      importing ||
      validating ||
      !typesValidated ||
      displayedError
    ) {
      return
    }
    const nextOperationId = newOperationId()
    activeOperation.current = nextOperationId
    setOperationId(nextOperationId)
    setProgress(null)
    setImporting(true)
    setCanceling(false)
    setError(null)
    setNotice(null)
    try {
      await onImport(token, options, nextOperationId)
      setOpen(false)
      setToken(null)
      setSourceFileName(null)
      setPlan(null)
      onImported?.()
    } catch (importError) {
      if (isCanceledError(importError)) {
        setNotice(t("Import canceled. No rows were added."))
      } else {
        setError(
          importError instanceof Error
            ? importError.message
            : t("Unable to import CSV")
        )
      }
    } finally {
      if (activeOperation.current === nextOperationId) {
        activeOperation.current = null
        setOperationId(null)
      }
      setImporting(false)
      setCanceling(false)
    }
  }

  const percent = progressPercent(progress)
  const operationLabel = canceling
    ? t("Canceling…")
    : progress?.phase === "finalizing"
      ? t("Finalizing table…")
      : progress?.phase === "importing" || (importing && !progress)
        ? progress
          ? t("Importing rows… {percent}%", { percent })
          : t("Importing…")
        : progress
          ? t("Analyzing CSV… {percent}%", { percent })
          : t("Analyzing CSV…")
  const operationDetail = progress
    ? progress.totalRows !== null
      ? t("{processed} of {total} rows", {
          processed: progress.processedRows.toLocaleString(),
          total: progress.totalRows.toLocaleString(),
        })
      : t("{processed} rows read", {
          processed: progress.processedRows.toLocaleString(),
        })
    : sourceFileName

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (validating || importing) return
        setOpen(nextOpen)
        if (!nextOpen) {
          setError(null)
          setNotice(null)
        }
      }}
    >
      <PopoverAnchor asChild>
        <Button
          type="button"
          variant={triggerVariant === "empty-state" ? "outline" : "ghost"}
          size="sm"
          className={cn(
            "gap-1.5 text-xs",
            triggerVariant === "empty-state"
              ? "h-8 px-3"
              : triggerVariant === "sheet-create"
                ? "h-auto w-full items-start justify-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-editor-hover"
                : "eidos-file-workbar-action h-7 px-2"
          )}
          aria-label={
            triggerVariant === "sheet-create"
              ? t(copy?.actionAriaLabel ?? "Import CSV as new Eidos File table")
              : t("Import CSV into Eidos File")
          }
          title={t(copy?.actionLabel ?? "Import CSV")}
          disabled={disabled || selecting}
          onClick={() => void chooseFile()}
        >
          {selecting ? (
            <LoaderCircle
              className={cn(
                "h-3.5 w-3.5 animate-spin motion-reduce:animate-none",
                triggerVariant === "sheet-create" &&
                  "mt-0.5 size-4 text-muted-foreground"
              )}
            />
          ) : (
            <FileUp
              className={cn(
                "h-3.5 w-3.5",
                triggerVariant === "sheet-create" &&
                  "mt-0.5 size-4 text-muted-foreground"
              )}
            />
          )}
          {triggerVariant === "sheet-create" ? (
            <span className="grid min-w-0 gap-0.5">
              <span className="text-sm font-normal text-foreground">
                {t(copy?.actionLabel ?? "Import CSV")}
              </span>
              <span className="text-xs font-normal leading-4 text-muted-foreground">
                {t("Create a table from a CSV file.")}
              </span>
            </span>
          ) : (
            <span
              className={cn(
                triggerVariant === "workbar" &&
                  "eidos-file-workbar-action-label"
              )}
            >
              {t(copy?.actionLabel ?? "Import CSV")}
            </span>
          )}
        </Button>
      </PopoverAnchor>
      <PopoverContent
        align={
          triggerVariant === "empty-state"
            ? "center"
            : triggerVariant === "sheet-create"
              ? "start"
              : "end"
        }
        side={triggerVariant === "sheet-create" ? "top" : "bottom"}
        sideOffset={5}
        className="w-[min(760px,calc(100vw-24px))] p-0"
      >
        {plan && token ? (
          <form onSubmit={(event) => void submit(event)}>
            <div className="flex items-center gap-3 border-b px-4 py-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted/60">
                <FileSpreadsheet
                  className="h-4 w-4 text-muted-foreground"
                  aria-hidden="true"
                />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold">
                  {plan.fileName}
                </h2>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {t("{count} ready", {
                    count: plan.rowCount.toLocaleString(),
                  })}
                  {plan.skippedRowCount > 0
                    ? ` · ${t("{count} skipped", {
                        count: plan.skippedRowCount.toLocaleString(),
                      })}`
                    : ""}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 shrink-0 px-2 text-xs"
                disabled={busy}
                onClick={() => void chooseFile()}
              >
                {t("Choose another")}
              </Button>
            </div>

            <div className="max-h-[min(68vh,620px)] overflow-y-auto px-4 py-3">
              <div className="flex items-center gap-3">
                <label
                  htmlFor="eidos-file-csv-table-name"
                  className="w-24 shrink-0 truncate text-xs text-muted-foreground"
                >
                  {t("Table name")}
                </label>
                <Input
                  id="eidos-file-csv-table-name"
                  value={tableName}
                  className="h-8 flex-1"
                  disabled={importing}
                  onChange={(event) => setTableName(event.target.value)}
                />
              </div>

              <div className="mt-4">
                <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">
                  {t("Fields")} · {columns.length.toLocaleString()}
                </h3>
                <div className="-mx-2 max-h-52 overflow-y-auto px-2">
                  {columns.map((column, index) => (
                    <div
                      key={column.sourceIndex}
                      className="grid grid-cols-[minmax(140px,1fr)_140px] items-center gap-3 rounded px-2 py-1 hover:bg-editor-hover"
                    >
                      <Input
                        value={column.name}
                        aria-label={t("Field {index} name", {
                          index: index + 1,
                        })}
                        className="h-7 border-transparent bg-transparent px-1.5 shadow-none hover:border-input focus-visible:border-input"
                        disabled={importing}
                        onChange={(event) =>
                          setColumns((current) =>
                            current.map((candidate) =>
                              candidate.sourceIndex === column.sourceIndex
                                ? { ...candidate, name: event.target.value }
                                : candidate
                            )
                          )
                        }
                      />
                      {column.type === "record-label" ? (
                        <span className="flex h-7 items-center gap-2 px-2 text-xs text-muted-foreground">
                          <EidosFileFieldTypeIcon
                            type="text"
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          <span>{t("Title")}</span>
                        </span>
                      ) : (
                        <Select
                          value={column.type}
                          disabled={importing}
                          onValueChange={(type) =>
                            setColumns((current) =>
                              current.map((candidate) =>
                                candidate.sourceIndex === column.sourceIndex
                                  ? {
                                      ...candidate,
                                      type: type as EidosFileCsvFieldType,
                                    }
                                  : candidate
                              )
                            )
                          }
                        >
                          <SelectTrigger
                            className="h-7 w-full text-xs"
                            aria-label={t("{field} type", {
                              field:
                                column.name ||
                                t("Field {index}", { index: index + 1 }),
                            })}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FIELD_TYPES.map((type) => (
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
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4">
                <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">
                  {t("Preview")}
                </h3>
                <div className="overflow-x-auto rounded-md border">
                  <table className="min-w-full border-collapse text-xs">
                    <thead className="bg-muted/45 text-left text-muted-foreground">
                      <tr>
                        {columns.map((column) => (
                          <th
                            key={column.sourceIndex}
                            className="max-w-56 border-r px-2.5 py-1.5 font-medium last:border-r-0"
                          >
                            <span className="block truncate">
                              {column.name}
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {plan.sampleRows.map((row, rowIndex) => (
                        <tr key={rowIndex} className="border-t">
                          {columns.map((column) => (
                            <td
                              key={column.sourceIndex}
                              className="max-w-56 border-r px-2.5 py-1.5 last:border-r-0"
                            >
                              <span className="block truncate text-foreground/85">
                                {row[column.sourceIndex] || (
                                  <span className="text-muted-foreground/60">
                                    {t("Empty")}
                                  </span>
                                )}
                              </span>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {columns.some((column) => column.type === "checkbox") ? (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    {t(
                      "Blank Checkbox cells are imported as unchecked (false)."
                    )}
                  </p>
                ) : null}
                {plan.issues.length > 0 ? (
                  <div className="mt-2 space-y-1 text-[11px] text-amber-700 dark:text-amber-400">
                    {plan.issues.map((issue) => (
                      <p key={issue.code}>{issue.message}</p>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex min-h-14 items-center justify-between gap-4 border-t px-4 py-2.5">
              <div className="min-w-0 flex-1">
                {validating || importing ? (
                  progress ? (
                    <EidosFileCsvOperationProgressBar
                      label={operationLabel}
                      detail={operationDetail}
                      percent={percent}
                      size="compact"
                    />
                  ) : (
                    <div
                      className="flex items-center gap-2 text-[11px] text-muted-foreground"
                      role="status"
                    >
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                      <span>{operationLabel}</span>
                    </div>
                  )
                ) : displayedError || notice ? (
                  <p
                    className={cn(
                      "flex items-center gap-1.5 text-[11px] text-muted-foreground",
                      displayedError && "text-destructive"
                    )}
                    role={displayedError ? "alert" : undefined}
                  >
                    {displayedError ? (
                      <AlertTriangle
                        className="h-3 w-3 shrink-0"
                        aria-hidden="true"
                      />
                    ) : null}
                    {displayedError || notice}
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground/70">
                    {t("Ready to import")}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {validating || importing ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={canceling}
                    onClick={() => void cancelOperation()}
                  >
                    {canceling ? t("Canceling…") : t("Cancel operation")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setOpen(false)}
                  >
                    {t("Cancel")}
                  </Button>
                )}
                {!typesValidated && !validating && plan ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void startPreview(token, options, false)}
                  >
                    {t("Retry check")}
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      importing ||
                      validating ||
                      !typesValidated ||
                      Boolean(displayedError) ||
                      !namesValid
                    }
                  >
                    {importing ? (
                      <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                    ) : null}
                    {importing
                      ? operationLabel
                      : t("Import {count} rows", {
                          count: plan.rowCount.toLocaleString(),
                        })}
                  </Button>
                )}
              </div>
            </div>
          </form>
        ) : token ? (
          <div>
            <div className="flex items-center gap-3 border-b px-4 py-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted/60">
                <FileSpreadsheet
                  className="h-4 w-4 text-muted-foreground"
                  aria-hidden="true"
                />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold">
                  {sourceFileName}
                </h2>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {t("Analyzing the file before import")}
                </p>
              </div>
            </div>
            <div className="space-y-3 px-4 py-4">
              {validating ? (
                progress ? (
                  <EidosFileCsvOperationProgressBar
                    label={operationLabel}
                    detail={operationDetail}
                    percent={percent}
                  />
                ) : (
                  <div
                    className="flex items-center gap-2 text-xs text-muted-foreground"
                    role="status"
                  >
                    <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                    <span>{operationLabel}</span>
                  </div>
                )
              ) : (
                <p
                  className={cn(
                    "text-xs text-muted-foreground",
                    error && "text-destructive"
                  )}
                >
                  {error || notice || t("CSV analysis did not finish.")}
                </p>
              )}
              <div className="flex justify-end gap-2">
                {validating ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={canceling}
                    onClick={() => void cancelOperation()}
                  >
                    {canceling ? t("Canceling…") : t("Cancel analysis")}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void chooseFile()}
                    >
                      {t("Choose another")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void startPreview(token, {}, true)}
                    >
                      {t("Try again")}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 text-xs text-destructive">
            {error ?? t("Choose a CSV file to continue")}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
