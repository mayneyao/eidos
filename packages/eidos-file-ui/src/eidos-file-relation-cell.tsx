import { useEffect, useMemo, useRef, useState } from "react"
import type { EidosFileRelationValue } from "@eidos.space/eidos-file"
import {
  decodeEidosFileRelationIds,
  encodeEidosFileRelationIds,
} from "@eidos.space/eidos-file"
import {
  GridCellKind,
  type CustomCell,
  type CustomRenderer,
  type ProvideEditorComponent,
} from "@glideapps/glide-data-grid"
import { Link, Search, X } from "lucide-react"

import { drawDrilldownCell } from "./cells/grid-cell-helper"
import { useEidosFileUI } from "./context"
import { Button, Input, Popover } from "./ui/primitives"

import { useEidosFileRelationListbox } from "./eidos-file-relation-listbox"
import { EidosFileRelationOptionList } from "./eidos-file-relation-option-list"
import {
  EIDOS_FILE_GRID_EDITOR_BODY_CLASS_NAME,
  EIDOS_FILE_GRID_EDITOR_FOOTER_CLASS_NAME,
  EidosFileGridEditorHeader,
  EidosFileGridEditorPopoverContent,
  EidosFileGridEditorSurface,
  EidosFileValueEditorTrigger,
  useEidosFileValueEditorReadOnly,
  useEidosFileValueEditorTab,
  eidosFileGridPopupEditor,
} from "./cells/grid-editor-surface"

interface EidosFileRelationCellData {
  readonly kind: "eidos-file-relation-cell"
  readonly values: EidosFileRelationValue[]
  readonly multiple: boolean
  readonly targetTableId?: string
  readonly onSearch?: (query: string) => Promise<EidosFileRelationValue[]>
}

export type EidosFileRelationCell = CustomCell<EidosFileRelationCellData>

export const EidosFileRelationCellEditor: ProvideEditorComponent<
  EidosFileRelationCell
> = ({ value: cell, onChange, onFinishedEditing }) => {
  const hostReadOnly = useEidosFileValueEditorReadOnly()
  const readOnly = hostReadOnly || cell.readonly === true
  const { translate: t } = useEidosFileUI()
  const [query, setQuery] = useState("")
  const [options, setOptions] = useState<EidosFileRelationValue[]>([])
  const [values, setValues] = useState(cell.data.values)
  const [loading, setLoading] = useState(Boolean(cell.data.onSearch))
  const [retry, setRetry] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const search = cell.data.onSearch
  const changeQuery = (next: string) => {
    if (next === query) return
    requestRef.current++
    setOptions([])
    setLoading(Boolean(search))
    setError(null)
    setQuery(next)
  }
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(true)
  const requestRef = useRef(0)

  useEffect(() => {
    if (!search) {
      setLoading(false)
      return
    }
    const request = ++requestRef.current
    const timer = setTimeout(
      () => {
        setLoading(true)
        setError(null)
        void search(query)
          .then((result) => {
            if (request === requestRef.current) setOptions(result)
          })
          .catch((searchError) => {
            if (request !== requestRef.current) return
            setError(
              searchError instanceof Error
                ? searchError.message
                : t("Unable to load records")
            )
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
  }, [search, query, retry])

  const selectedIds = useMemo(
    () => new Set(values.map((value) => value.id)),
    [values]
  )
  const available = useMemo(
    () => options.filter((option) => !selectedIds.has(option.id)),
    [options, selectedIds]
  )
  const visibleSelected = useMemo(
    () =>
      query.trim()
        ? values.filter((item) =>
            item.title.toLowerCase().includes(query.trim().toLowerCase())
          )
        : values,
    [query, values]
  )
  const choices = useMemo(
    () => [...visibleSelected, ...available],
    [available, visibleSelected]
  )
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
    setActiveOptionId(available[0]?.id ?? visibleSelected[0]?.id ?? null)
  }, [available, setActiveOptionId, visibleSelected])

  const update = (values: EidosFileRelationValue[]) => {
    if (readOnly) return
    setValues(values)
    onChange({
      ...cell,
      copyData:
        encodeEidosFileRelationIds(values.map((value) => value.id)) ?? "",
      data: { ...cell.data, values },
    })
  }
  const toggle = (option: EidosFileRelationValue) => {
    if (selectedIds.has(option.id)) {
      update(values.filter((value) => value.id !== option.id))
      return
    }
    update(cell.data.multiple ? [...values, option] : [option])
    if (query) changeQuery("")
  }
  const finish = () => {
    setOpen(false)
    if (readOnly) return onFinishedEditing(undefined)
    onFinishedEditing({
      ...cell,
      copyData:
        encodeEidosFileRelationIds(values.map((value) => value.id)) ?? "",
      data: { ...cell.data, values },
    })
  }
  const finishByTab = useEidosFileValueEditorTab(finish)

  return (
    <Popover open={open}>
      <EidosFileValueEditorTrigger />
      <EidosFileGridEditorPopoverContent
        role="presentation"
        onPointerDownOutside={finish}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          if (event.isComposing || event.keyCode === 229) return
          setOpen(false)
          onFinishedEditing(undefined, [0, 0])
        }}
      >
        <EidosFileGridEditorSurface
          className="max-h-[min(390px,var(--radix-popover-content-available-height))]"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) {
              event.stopPropagation()
              return
            }
            if (finishByTab(event)) return
            if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              !(
                event.target instanceof Element &&
                event.target.closest("button, input")
              )
            ) {
              event.preventDefault()
              finish()
            }
          }}
        >
          <EidosFileGridEditorHeader
            icon={<Link />}
            title={
              <span className="flex items-center gap-2">
                <span className="truncate">{t("Link records")}</span>
                <span className="ml-auto text-xs font-normal text-muted-foreground">
                  {t(
                    cell.data.multiple
                      ? "Links to multiple records"
                      : "Links to one record"
                  )}
                </span>
              </span>
            }
          />
          <div className="flex min-h-9 shrink-0 items-center gap-2 border-b px-3">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Input
              ref={inputRef}
              type="search"
              value={query}
              autoFocus
              role="combobox"
              aria-label={t("Search relation records")}
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={listboxId}
              aria-activedescendant={activeDescendantId}
              aria-busy={loading}
              className="eidos-editor-label h-7 min-w-0 flex-1 rounded-none border-0 p-0 focus-visible:ring-0 [&::-webkit-search-cancel-button]:hidden"
              placeholder={t("Search records")}
              onChange={(event) => changeQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) {
                  event.stopPropagation()
                  return
                }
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
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.stopPropagation()
                  if (event.metaKey || event.ctrlKey) {
                    finish()
                  } else if (!loading && !error && activeOption) {
                    toggle(activeOption)
                  }
                }
              }}
            />
            {query ? (
              <button
                type="button"
                aria-label={t("Clear search")}
                className="rounded p-1 text-muted-foreground hover:bg-editor-hover"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  changeQuery("")
                  inputRef.current?.focus()
                }}
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
          <div className={EIDOS_FILE_GRID_EDITOR_BODY_CLASS_NAME}>
            <EidosFileRelationOptionList
              accessibleName={t("Relation records")}
              activeOptionId={activeOptionId}
              availableValues={available}
              listboxId={listboxId}
              multiple={cell.data.multiple}
              optionId={optionId}
              query={query}
              selectedValues={visibleSelected}
              readOnly={readOnly}
              targetTableId={cell.data.targetTableId}
              onActiveOptionChange={setActiveOptionId}
              onOpenRecord={finish}
              onToggle={toggle}
            />
            {!loading &&
            !error &&
            available.length === 0 &&
            (!query || !visibleSelected.length) ? (
              <p className="px-2 py-5 text-center text-xs text-muted-foreground">
                {values.length > 0 && !query
                  ? t("All loaded records are linked")
                  : t("No records found")}
              </p>
            ) : null}
            {loading ? (
              <p
                className="px-2 py-5 text-center text-xs text-muted-foreground"
                role="status"
              >
                {t("Loading…")}
              </p>
            ) : null}
            {error ? (
              <div
                className="flex items-center gap-2 px-2 py-3 text-xs"
                role="alert"
              >
                <span className="min-w-0 flex-1 break-words text-destructive">
                  {error}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setError(null)
                    setLoading(true)
                    setRetry((n) => n + 1)
                    inputRef.current?.focus()
                  }}
                >
                  {t("Retry")}
                </Button>
              </div>
            ) : null}
          </div>
          <div
            className={`${EIDOS_FILE_GRID_EDITOR_FOOTER_CLASS_NAME} justify-between`}
          >
            {values.length && !readOnly ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="-ml-1 h-7 px-2 text-xs font-normal hover:bg-editor-hover"
                onClick={() => {
                  update([])
                  inputRef.current?.focus()
                }}
              >
                {t("Clear selection")} · {values.length}
              </Button>
            ) : (
              <span className="min-w-0 truncate">
                {t("Arrow keys navigate · Enter selects")}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs font-medium text-foreground hover:bg-editor-hover"
              onClick={finish}
            >
              {t("Done")}
            </Button>
          </div>
        </EidosFileGridEditorSurface>
      </EidosFileGridEditorPopoverContent>
    </Popover>
  )
}

export const EidosFileRelationCellRenderer: CustomRenderer<EidosFileRelationCell> =
  {
    kind: GridCellKind.Custom,
    isMatch: (cell: CustomCell): cell is EidosFileRelationCell =>
      (cell.data as { kind?: unknown }).kind === "eidos-file-relation-cell",
    needsHover: false,
    needsHoverPosition: false,
    measure: (context, cell, theme) =>
      Math.max(
        160,
        cell.data.values.reduce(
          (width, value) => width + context.measureText(value.title).width + 24,
          theme.cellHorizontalPadding * 2
        )
      ),
    draw: (args) => drawDrilldownCell(args, args.cell.data.values),
    provideEditor: () => eidosFileGridPopupEditor(EidosFileRelationCellEditor),
    onPaste: (value, data) => {
      try {
        const ids = decodeEidosFileRelationIds(value)
        if (!data.multiple && ids.length > 1) return undefined
        const titleById = new Map(
          data.values.map((entry) => [entry.id, entry.title])
        )
        return {
          ...data,
          values: ids.map((id) => ({ id, title: titleById.get(id) ?? id })),
        }
      } catch {
        return undefined
      }
    },
    onDelete: (cell) => ({
      ...cell,
      copyData: "",
      data: { ...cell.data, values: [] },
    }),
  }
