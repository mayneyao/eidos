import { useEffect, useMemo, useRef, useState } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRelationValue,
  EidosFileRow,
} from "@eidos.space/eidos-file"
import {
  decodeEidosFileRelationDisplay,
  decodeEidosFileRelationIds,
  encodeEidosFileRelationIds,
} from "@eidos.space/eidos-file"
import {
  Check,
  ChevronRight,
  Link2,
  LoaderCircle,
  Search,
  Unlink,
  X,
} from "lucide-react"

import { useEidosFileUI } from "./context"
import { Button, Input } from "./ui/primitives"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/primitives"

import { useEidosFileRelationListbox } from "./eidos-file-relation-listbox"
import { EidosFileRelationOptionList } from "./eidos-file-relation-option-list"

export function selectedRelations(
  row: EidosFileRow,
  field: EidosFileFieldInfo,
  unavailableTitle: string
) {
  const ids = decodeEidosFileRelationIds(row[field.tableColumnName])
  const display = decodeEidosFileRelationDisplay(
    row[`${field.tableColumnName}__display`]
  )
  const titleById = new Map(display.map((value) => [value.id, value.title]))
  return ids.map((id) => ({
    id,
    title: titleById.get(id) ?? unavailableTitle,
  }))
}

export function EidosFileRecordRelationEditor({
  row,
  field,
  disabled,
  onChange,
  onSearch,
  onError,
  inline = false,
  instant = false,
  readOnly = false,
}: {
  row: EidosFileRow
  field: EidosFileFieldInfo
  disabled: boolean
  onChange: (value: string | null) => Promise<void>
  onSearch: (
    field: EidosFileFieldInfo,
    query: string
  ) => Promise<EidosFileRelationValue[]>
  onError?: (error: unknown) => void
  inline?: boolean
  instant?: boolean
  readOnly?: boolean
}) {
  const { translate: t, interactionMode, openRelationRecord } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const touch = mobile && inline
  const target = field.property?.targetTableId
  const [selectedTitles, setSelectedTitles] = useState(
    new Map<string, string>()
  )
  const [resolvedQuery, setResolvedQuery] = useState("")
  const [open, setOpen] = useState(inline)
  const [query, setQuery] = useState("")
  const [options, setOptions] = useState<EidosFileRelationValue[]>([])
  const [loading, setLoading] = useState(false)
  const requestRef = useRef(0)
  const values = useMemo(
    () =>
      selectedRelations(row, field, t("Unavailable record")).map((value) => ({
        ...value,
        title: selectedTitles.get(value.id) ?? value.title,
      })),
    [field, row, t, selectedTitles]
  )
  const selectedIds = useMemo(
    () => new Set(values.map((value) => value.id)),
    [values]
  )

  useEffect(() => {
    if (!open || readOnly) {
      requestRef.current += 1
      setLoading(false)
      return
    }
    const request = ++requestRef.current
    if (touch) setLoading(true)
    const timer = setTimeout(
      () => {
        setLoading(true)
        void onSearch(field, query)
          .then((result) => {
            if (request === requestRef.current) {
              setOptions(result)
              setResolvedQuery(query)
            }
          })
          .catch((error) => {
            if (request === requestRef.current) {
              if (touch) setOptions([])
              onError?.(error)
            }
          })
          .finally(() => {
            if (request === requestRef.current) setLoading(false)
          })
      },
      query ? 120 : 0
    )
    return () => {
      clearTimeout(timer)
      if (requestRef.current === request) requestRef.current += 1
    }
  }, [field, onError, onSearch, open, query, readOnly, touch])

  const update = async (next: EidosFileRelationValue[]) => {
    if (disabled || readOnly) return
    if (touch)
      setSelectedTitles(new Map(next.map((item) => [item.id, item.title])))
    await onChange(encodeEidosFileRelationIds(next.map((value) => value.id)))
    if (!inline && field.property?.multiple === false) setOpen(false)
  }

  const available = useMemo(
    () =>
      readOnly ? [] : options.filter((option) => !selectedIds.has(option.id)),
    [options, selectedIds, readOnly]
  )
  const choices = useMemo(() => {
    if (touch && !readOnly) {
      if (query !== resolvedQuery) return query.trim() ? [] : values
      if (query.trim()) return options
    }
    return [...values, ...available]
  }, [available, values, touch, query, resolvedQuery, options, readOnly])
  const {
    activeOption,
    activeOptionId,
    activeDescendantId,
    listboxId,
    moveActiveOption,
    optionId,
    setActiveOptionId,
  } = useEidosFileRelationListbox(choices)

  useEffect(() => {
    setActiveOptionId(
      touch
        ? (choices[0]?.id ?? null)
        : (available[0]?.id ?? values[0]?.id ?? null)
    )
  }, [available, setActiveOptionId, values, touch, choices])

  const toggle = (option: EidosFileRelationValue) => {
    if (selectedIds.has(option.id)) {
      return update(values.filter((value) => value.id !== option.id))
    }
    return update(
      field.property?.multiple === false ? [option] : [...values, option]
    )
  }

  if (touch && !readOnly)
    return (
      <div className="mobile-relation">
        {(!instant || query || choices.length > 7) && (
          <label className="mobile-choice-search">
            <Search size={18} aria-hidden="true" />
            <input
              role="combobox"
              value={query}
              disabled={disabled}
              aria-label={t("Search records for {field}", {
                field: field.name,
              })}
              placeholder={t("Search target records")}
              aria-expanded={true}
              aria-controls={listboxId}
              aria-activedescendant={activeDescendantId}
              aria-autocomplete="list"
              aria-busy={loading}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault()
                  moveActiveOption(event.key === "ArrowDown" ? 1 : -1)
                } else if (event.key === "Enter" && activeOption && !loading) {
                  event.preventDefault()
                  void toggle(activeOption)
                }
              }}
            />
          </label>
        )}
        {!instant && values.length > 0 && (
          <div className="eidos-mobile-selected-options">
            {values.map((value) => (
              <button
                key={value.id}
                type="button"
                disabled={disabled}
                aria-label={t("Remove {path}", { path: value.title })}
                onClick={() => void toggle(value)}
              >
                <span>{value.title}</span>
                <X size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
        <div
          role="listbox"
          id={listboxId}
          aria-label={t("{field} relation records", { field: field.name })}
          aria-multiselectable={field.property?.multiple !== false}
        >
          {choices.map((item, index) => (
            <div className="mobile-link-row" key={item.id}>
              <button
                id={optionId(index)}
                type="button"
                role="option"
                aria-selected={selectedIds.has(item.id)}
                disabled={disabled}
                data-active={item.id === activeOptionId || undefined}
                onClick={() => void toggle(item)}
              >
                <Link2 size={17} aria-hidden="true" />
                <span>{item.title}</span>
                {selectedIds.has(item.id) && (
                  <Check size={17} aria-hidden="true" />
                )}
              </button>
              {openRelationRecord && typeof target === "string" && (
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t("Open linked record {title}", {
                    title: item.title,
                  })}
                  onClick={() =>
                    void openRelationRecord({
                      tableId: target,
                      rowId: item.id,
                      title: item.title,
                    })
                  }
                >
                  <ChevronRight size={17} aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
        </div>
        {loading ? (
          <p role="status">{t("Loading…")}</p>
        ) : (
          !choices.length && <p role="status">{t("No records found")}</p>
        )}
      </div>
    )
  const content = (
    <>
      <div
        className={
          mobile
            ? "flex min-h-12 items-center gap-2 border-b px-2.5"
            : "flex h-9 items-center gap-2 border-b px-2.5"
        }
      >
        <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
        <span
          className={
            mobile ? "text-base font-medium" : "eidos-editor-label font-medium"
          }
        >
          {t("Link records")}
        </span>
        {values.length > 0 && !readOnly ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={
              mobile
                ? "ml-auto min-h-11 gap-2 px-3 text-sm text-muted-foreground"
                : "ml-auto h-7 gap-1 px-2 text-[11px] text-muted-foreground"
            }
            disabled={disabled}
            onClick={() => void update([])}
          >
            <Unlink className="h-3 w-3" />
            {t("Clear")}
          </Button>
        ) : null}
      </div>
      <div className="relative border-b p-2">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          autoFocus={!inline}
          role="combobox"
          aria-label={t("Search records for {field}", { field: field.name })}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={activeDescendantId}
          aria-busy={loading}
          className={
            mobile ? "h-11 pl-8 text-base" : "eidos-editor-label h-8 pl-8"
          }
          placeholder={t("Search records")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              event.stopPropagation()
              moveActiveOption(event.key === "ArrowDown" ? 1 : -1)
              return
            }
            if (event.key === "Home" || event.key === "End") {
              event.preventDefault()
              event.stopPropagation()
              moveActiveOption(event.key === "Home" ? "first" : "last")
              return
            }
            if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              activeOption
            ) {
              event.preventDefault()
              event.stopPropagation()
              void toggle(activeOption)
            }
          }}
        />
      </div>
      <div className={mobile ? "p-1.5" : "max-h-72 overflow-y-auto p-1.5"}>
        <EidosFileRelationOptionList
          accessibleName={t("{field} relation records", {
            field: field.name,
          })}
          activeOptionId={activeOptionId}
          availableValues={available}
          disabled={disabled}
          listboxId={listboxId}
          multiple={field.property?.multiple !== false}
          optionId={optionId}
          query={query}
          selectedValues={
            readOnly
              ? values.filter((value) =>
                  value.title
                    .toLocaleLowerCase()
                    .includes(query.toLocaleLowerCase())
                )
              : values
          }
          readOnly={readOnly}
          targetTableId={
            typeof field.property?.targetTableId === "string"
              ? field.property.targetTableId
              : undefined
          }
          onActiveOptionChange={setActiveOptionId}
          onOpenRecord={() => setOpen(false)}
          onToggle={(option) => void toggle(option)}
        />
        {loading ? (
          <div
            className="flex items-center justify-center gap-1.5 px-2 py-5 text-xs text-muted-foreground"
            role="status"
          >
            <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
            {t("Loading…")}
          </div>
        ) : !loading && available.length === 0 && values.length === 0 ? (
          <p className="px-2 py-5 text-center text-xs text-muted-foreground">
            {t("No records found")}
          </p>
        ) : null}
      </div>
    </>
  )
  if (inline) return <div>{content}</div>
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-auto min-h-8 w-full justify-start whitespace-normal px-2 py-1 text-left text-xs font-normal"
          aria-label={field.name}
          aria-haspopup="listbox"
          disabled={disabled}
        >
          <Link2 className="mr-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          {values.length > 0
            ? values.map((value) => value.title).join(", ")
            : t("No linked records")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-1rem)] p-0"
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}
