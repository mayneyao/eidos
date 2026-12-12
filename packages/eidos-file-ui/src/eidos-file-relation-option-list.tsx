import type { EidosFileRelationValue } from "@eidos.space/eidos-file"
import { Check, ExternalLink } from "lucide-react"

import { useEidosFileUI } from "./context"
import { cn } from "./lib/cn"

export function EidosFileRelationOptionList({
  accessibleName,
  activeOptionId,
  availableValues,
  disabled = false,
  readOnly = false,
  listboxId,
  multiple,
  optionId,
  query,
  selectedValues,
  targetTableId,
  onActiveOptionChange,
  onOpenRecord,
  onToggle,
}: {
  accessibleName: string
  activeOptionId: string | null
  availableValues: EidosFileRelationValue[]
  disabled?: boolean
  readOnly?: boolean
  listboxId: string
  multiple: boolean
  optionId: (index: number) => string
  query: string
  selectedValues: EidosFileRelationValue[]
  targetTableId?: string
  onActiveOptionChange: (optionId: string) => void
  onOpenRecord?: () => void
  onToggle: (option: EidosFileRelationValue) => void
}) {
  const { openRelationRecord, translate: t, interactionMode } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  return (
    <div
      id={listboxId}
      role="listbox"
      aria-label={accessibleName}
      aria-multiselectable={multiple}
    >
      {selectedValues.length > 0 ? (
        <div
          className="mb-1.5"
          role="group"
          aria-label={t("Selected records, {count}", {
            count: selectedValues.length,
          })}
        >
          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
            {t("Selected · {count}", { count: selectedValues.length })}
          </p>
          {selectedValues.map((option, index) => (
            <div
              key={option.id}
              className={cn(
                "group flex w-full items-center rounded",
                mobile ? "min-h-12 text-base" : "eidos-editor-label min-h-7",
                activeOptionId === option.id &&
                  (mobile ? "bg-accent" : "bg-editor-hover")
              )}
              onMouseEnter={() => onActiveOptionChange(option.id)}
            >
              <button
                id={optionId(index)}
                type="button"
                role="option"
                aria-selected={true}
                tabIndex={-1}
                className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-sm px-2 text-left disabled:opacity-50"
                disabled={disabled || readOnly}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onToggle(option)}
              >
                <span
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center bg-primary text-primary-foreground",
                    multiple ? "rounded" : "rounded-full"
                  )}
                >
                  <Check className="h-3 w-3" />
                </span>
                <span className="min-w-0 flex-1 truncate">{option.title}</span>
              </button>
              {openRelationRecord && targetTableId ? (
                <button
                  type="button"
                  className={cn(
                    "mr-1 flex shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-editor-hover hover:ring-1 hover:ring-inset hover:ring-border hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                    mobile ? "h-12 w-12" : "h-7 w-7"
                  )}
                  aria-label={t("Open linked record {title}", {
                    title: option.title,
                  })}
                  disabled={disabled}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    void openRelationRecord({
                      tableId: targetTableId,
                      rowId: option.id,
                      title: option.title,
                    })
                    onOpenRecord?.()
                  }}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <div role="group" aria-label={query ? t("Results") : t("Records")}>
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
          {query ? t("Results") : t("Records")}
        </p>
        {availableValues.map((option, index) => (
          <button
            key={option.id}
            id={optionId(selectedValues.length + index)}
            type="button"
            role="option"
            aria-selected={false}
            tabIndex={-1}
            className={cn(
              "flex w-full items-center gap-2 rounded-sm px-2 text-left disabled:opacity-50",
              mobile ? "min-h-12 text-base" : "eidos-editor-label min-h-7",
              activeOptionId === option.id &&
                (mobile ? "bg-accent" : "bg-editor-hover")
            )}
            disabled={disabled || readOnly}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => onActiveOptionChange(option.id)}
            onClick={() => onToggle(option)}
          >
            <span
              className={cn(
                "size-4 shrink-0 border border-input",
                multiple ? "rounded" : "rounded-full"
              )}
            />
            <span className="min-w-0 flex-1 truncate">{option.title}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
