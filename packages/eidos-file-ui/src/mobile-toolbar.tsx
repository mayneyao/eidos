import { Dialog } from "radix-ui"
import { useMobileBack } from "./mobile-back"
import { useEidosFileUI } from "./context"
import {
  List,
  Plus,
  X,
  Search,
  Table2,
  Puzzle,
  ChevronDown,
  Check,
  GripVertical,
} from "lucide-react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { SortableContainer } from "./ui/sortable"
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type ElementType,
} from "react"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/adaptive-popover"

export function MobileNewViewButton({
  options,
  disabled,
  onCreate,
}: {
  options: {
    type: string
    name: string
    pluginName?: string
    icon?: ElementType
    disabled?: boolean
  }[]
  disabled?: boolean
  onCreate(type: string): Promise<void>
}) {
  const t = useEidosFileUI().translate
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const pending = useRef(false)
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        if (pending.current) return
        setOpen(value)
        setError("")
      }}
    >
      <PopoverTrigger asChild>
        <button
          aria-label={t("New view")}
          title={t("New view")}
          disabled={disabled || busy}
          className="mobile-create-view"
        >
          <Plus size={20} />
          <span>{t("New view")}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={t("New view")}>
        <div className="eidos-mobile-view-config" aria-busy={busy}>
          {error && <p role="alert">{error}</p>}
          {[false, true].map((plugin) => {
            const entries = options.filter(
              (option) => option.type.startsWith("plugin:") === plugin
            )
            if (!entries.length) return null
            const title = plugin ? t("Plugin views") : t("Built-in views")
            return (
              <section
                key={title}
                aria-label={title}
                className="eidos-mobile-view-group"
              >
                <h3>{title}</h3>
                {entries.map(
                  ({
                    type,
                    name,
                    pluginName,
                    icon: Icon = plugin ? Puzzle : Table2,
                    disabled: unavailable,
                  }) => (
                    <button
                      key={type}
                      type="button"
                      data-create-view={type}
                      disabled={disabled || busy || unavailable}
                      className="flex w-full items-center gap-3 text-left"
                      onClick={async () => {
                        if (pending.current) return
                        pending.current = true
                        setBusy(true)
                        setError("")
                        try {
                          await onCreate(type)
                          setOpen(false)
                        } catch (cause) {
                          setError(
                            cause instanceof Error
                              ? cause.message
                              : String(cause)
                          )
                        } finally {
                          pending.current = false
                          setBusy(false)
                        }
                      }}
                    >
                      <Icon size={20} aria-hidden="true" />
                      <span className="flex min-w-0 flex-col">
                        <span>{name}</span>
                        {plugin && pluginName && (
                          <span className="text-xs text-muted-foreground">
                            {t("From {plugin}", { plugin: pluginName ?? "" })}
                          </span>
                        )}
                      </span>
                    </button>
                  )
                )}
              </section>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

type MobileChoice = {
  id: string
  name: string
  type?: string
  icon?: ElementType
}

function MobileSortableChoice({
  item,
  selected,
  disabled,
  sortable,
  onSelect,
}: {
  item: MobileChoice
  selected: boolean
  disabled: boolean
  sortable: boolean
  onSelect(id: string): void
}) {
  const t = useEidosFileUI().translate
  const choice = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!selected) return
    const row = choice.current
    const list = row?.closest<HTMLElement>(
      '.mobile-view-picker > [role="group"]'
    )
    if (!row || !list || list.scrollHeight <= list.clientHeight) return
    const bounds = list.getBoundingClientRect()
    const target = row.getBoundingClientRect()
    if (target.top < bounds.top || target.bottom > bounds.bottom) {
      list.scrollTop +=
        target.top - bounds.top - (bounds.height - target.height) / 2
    }
  }, [selected])
  const drag = useSortable({ id: item.id, disabled: disabled || !sortable })
  const Icon = item.icon ?? (item.type?.startsWith("plugin:") ? Puzzle : Table2)
  return (
    <div
      ref={drag.setNodeRef}
      className="mobile-sortable-choice"
      data-selected={selected}
      data-dragging={drag.isDragging}
      style={{
        transform: CSS.Transform.toString(
          drag.transform ? { ...drag.transform, x: 0 } : null
        ),
        transition: drag.transition,
        position: "relative",
        zIndex: drag.isDragging ? 1 : undefined,
      }}
    >
      {sortable && (
        <button
          ref={drag.setActivatorNodeRef}
          className="mobile-choice-handle"
          aria-label={t("Reorder: {name}", { name: item.name })}
          disabled={disabled}
          {...drag.attributes}
          {...drag.listeners}
        >
          <GripVertical size={20} aria-hidden="true" />
        </button>
      )}
      <button
        ref={choice}
        className="mobile-choice-select"
        aria-pressed={selected}
        disabled={disabled}
        onClick={() => onSelect(item.id)}
      >
        <Icon size={20} aria-hidden="true" />
        <span>{item.name}</span>
        {selected && <Check size={18} aria-hidden="true" />}
      </button>
    </div>
  )
}

function MobileOrderedChoices({
  items,
  activeId,
  disabled,
  onSelect,
  onReorder,
}: {
  items: MobileChoice[]
  activeId?: string
  disabled?: boolean
  onSelect(id: string): void
  onReorder?(ids: string[]): Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const pending = useRef(false)
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <SortableContainer
        items={items}
        disabled={disabled || busy || !onReorder}
        onReorder={async (next) => {
          if (!onReorder || pending.current) return
          pending.current = true
          setBusy(true)
          setError("")
          try {
            await onReorder(next.map((item) => item.id))
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause))
            throw cause
          } finally {
            pending.current = false
            setBusy(false)
          }
        }}
        renderItem={(item) => (
          <MobileSortableChoice
            item={item}
            selected={item.id === activeId}
            disabled={Boolean(disabled || busy)}
            sortable={Boolean(onReorder && items.length > 1)}
            onSelect={onSelect}
          />
        )}
      />
    </>
  )
}

export function MobileViewSwitcher({
  list,
  presentation,
  views,
  activeId,
  disabled,
  onSelect,
  onReorder,
  children,
}: {
  list?: boolean
  presentation?: ReactNode
  views: MobileChoice[]
  activeId?: string
  disabled?: boolean
  onSelect(id: string): void
  onReorder?(ids: string[]): Promise<void>
  children: ReactNode
}) {
  const t = useEidosFileUI().translate
  const [open, setOpen] = useState(false)
  const pickerHeading = useRef<HTMLHeadingElement>(null)
  const current = views.find((view) => view.id === activeId) ?? views[0]
  const name =
    !current || current.name === t("Grid") || current.name === "Grid"
      ? list
        ? t("List")
        : t("Grid")
      : current.name
  const Icon = list
    ? List
    : (current?.icon ??
      (current?.type?.startsWith("plugin:") ? Puzzle : Table2))
  useLayoutEffect(() => setOpen(false), [activeId, list])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="mobile-view-tabs">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            className="mobile-view-switcher"
            aria-label={t("Switch view: {name}", { name })}
          >
            <Icon size={17} aria-hidden="true" />
            <span>{name}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        aria-label={t("Switch view")}
        onOpenAutoFocus={(event) => {
          if (!pickerHeading.current) return
          event.preventDefault()
          pickerHeading.current.focus({ preventScroll: true })
        }}
        mobileHeader={
          <header className="mobile-view-picker-header">
            <Dialog.Title ref={pickerHeading} tabIndex={-1}>
              {t("Switch view")}
            </Dialog.Title>
            {children}
            <Dialog.Close aria-label={t("Close")}>
              <X size={20} />
            </Dialog.Close>
          </header>
        }
      >
        <div className="mobile-view-picker">
          <div role="group" aria-label={t("Switch view")}>
            {views.length ? (
              <MobileOrderedChoices
                items={views.map((item) =>
                  item.type === "grid" && item.name === "Grid"
                    ? { ...item, name: t("Default grid") }
                    : item
                )}
                activeId={activeId}
                disabled={disabled}
                onReorder={onReorder}
                onSelect={(id) => {
                  onSelect(id)
                  setOpen(false)
                }}
              />
            ) : (
              <p>{t("Default grid")}</p>
            )}
          </div>
          {presentation}
        </div>
      </PopoverContent>
    </Popover>
  )
}

declare global {
  interface Window {
    eidosOpenTables?: () => void
  }
}

export function MobileTableSwitcher({
  nativeHeader = false,
  tables,
  activeId,
  disabled,
  readOnly,
  onReorder,
}: {
  nativeHeader?: boolean
  tables: { id: string; name: string }[]
  activeId?: string
  disabled?: boolean
  readOnly?: boolean
  onReorder?(ids: string[]): Promise<void>
}) {
  const t = useEidosFileUI().translate
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (!nativeHeader) return
    const show = () => {
      if (!disabled) setOpen(true)
    }
    window.eidosOpenTables = show
    return () => {
      if (window.eidosOpenTables === show) delete window.eidosOpenTables
    }
  }, [nativeHeader, disabled])
  const name =
    tables.find((table) => table.id === activeId)?.name ?? t("Tables")
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {(!nativeHeader || !tables.length) && (
        <PopoverTrigger asChild>
          <button
            className="mobile-table-switcher"
            aria-label={t("Switch table: {name}", { name })}
            disabled={disabled}
          >
            <span>{name}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </PopoverTrigger>
      )}
      <PopoverContent aria-label={t("Tables")}>
        <div className="mobile-view-picker">
          <div role="group" aria-label={t("Switch table")}>
            <MobileOrderedChoices
              items={tables}
              activeId={activeId}
              disabled={disabled}
              onReorder={readOnly ? undefined : onReorder}
              onSelect={(id) => {
                window.eidosSelectTable?.(id)
                setOpen(false)
              }}
            />
          </div>
          {!readOnly && (
            <>
              <button
                className="mobile-create-view"
                disabled={disabled}
                onClick={() => {
                  setOpen(false)
                  window.eidosManageTables?.("create")
                }}
              >
                <Plus size={20} />
                <span>{t("New table")}</span>
              </button>
              <button
                disabled={disabled || !activeId}
                onClick={() => {
                  setOpen(false)
                  window.eidosManageTables?.("edit")
                }}
              >
                <Table2 size={20} />
                <span>{t("Table settings")}</span>
              </button>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function MobileNewRecordButton(props: ComponentProps<"button">) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const target = button.current
    const page = target?.closest(".database-page")
    if (!target || !page) return
    let timer: number
    const positions = new WeakMap<Element, number>()
    const scroll = (event: Event) => {
      const el = event.target
      if (!(el instanceof Element) || !el.closest(".data-content")) return
      const top = el.scrollTop
      const previous = positions.get(el) ?? 0
      positions.set(el, top)
      clearTimeout(timer)
      target.toggleAttribute("data-scrolling", top > previous && top > 24)
      timer = window.setTimeout(
        () => target.removeAttribute("data-scrolling"),
        700
      )
    }
    page.addEventListener("scroll", scroll, true)
    return () => {
      clearTimeout(timer)
      page.removeEventListener("scroll", scroll, true)
    }
  }, [])
  const t = useEidosFileUI().translate
  return (
    <button
      {...props}
      ref={button}
      className={`mobile-new-record ${props.className ?? ""}`}
      aria-label={t("New record")}
      title={t("New record")}
    >
      <Plus size={26} />
      <span>{t("New")}</span>
    </button>
  )
}

export function MobileRecordSearch({
  value,
  onChange,
}: {
  value: string
  onChange(value: string): void
}) {
  const t = useEidosFileUI().translate
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  useMobileBack(open ? close : undefined)
  return (
    <>
      <button
        ref={trigger}
        className="mobile-search-action"
        aria-label={t("Search records")}
        data-active={!!value}
        onClick={() => setOpen(true)}
      >
        <Search size={20} />
        <span>{t("Search")}</span>
      </button>
      {open && (
        <form
          className="mobile-live-search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            close()
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") close()
          }}
        >
          <Search size={18} aria-hidden="true" />
          <input
            autoFocus
            aria-label={t("Search records")}
            placeholder={t("Search records")}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            enterKeyHint="search"
          />
          {value && (
            <button
              type="button"
              aria-label={t("Clear search")}
              onClick={() => onChange("")}
            >
              <X size={18} />
            </button>
          )}
          <button type="submit">{t("Done")}</button>
        </form>
      )}
    </>
  )
}
