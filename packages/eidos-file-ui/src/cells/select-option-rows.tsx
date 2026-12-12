import { EidosFileSchemaImpactRequiredError } from "../schema-impact-confirmation"
import { useRef, useState } from "react"
import { Check, Ellipsis, GripVertical } from "lucide-react"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import type { EidosFileOptionValueChange } from "@eidos.space/eidos-file"
import type { EidosFileGridSelectOption as Option } from "../eidos-file-grid-adapter"
import { EIDOS_FILE_OPTION_COLORS } from "../eidos-file-field-properties"
import { useEidosFileUI } from "../context"
import {
  CommandItem,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "../ui/primitives"
import { SelectOptionItem } from "../ui/select-option-item"

export type SaveOptions = (
  options: readonly Option[],
  changes?: EidosFileOptionValueChange[],
  confirmLossy?: boolean
) => Promise<void>

interface Props {
  options: readonly Option[]
  selected: readonly string[]
  theme: "light" | "dark"
  onSelect: (id: string) => void
  onSave?: SaveOptions
}

export function SelectOptionRows({
  options: committedOptions,
  selected,
  theme,
  onSelect,
  onSave,
}: Props) {
  const { translate: t } = useEidosFileUI()
  const [preview, setPreview] = useState<{
    options: readonly Option[]
    changes?: readonly EidosFileOptionValueChange[]
  } | null>(null)
  const options = preview?.options ?? committedOptions
  const selectedIds = selected.map(
    (id) => preview?.changes?.find((change) => change.from === id)?.to ?? id
  )
  const saving = preview !== null
  const keys = useRef(new Map<string, number>())
  const nextKey = useRef(0)
  const keyFor = (id: string) => {
    if (!keys.current.has(id)) keys.current.set(id, ++nextKey.current)
    return keys.current.get(id)!
  }
  const [error, setError] = useState("")
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  const save: SaveOptions = async (next, changes, confirmLossy) => {
    if (!onSave || saving) return
    for (const { from, to } of changes ?? []) {
      keys.current.set(to, keyFor(from))
      keys.current.delete(from)
    }
    setPreview({ options: next, changes })
    setError("")
    try {
      try {
        await onSave(next, changes)
      } catch (error) {
        if (
          !confirmLossy ||
          !(error instanceof EidosFileSchemaImpactRequiredError) ||
          error.impact.classification !== "lossless-rewrite"
        )
          throw error
        await onSave(next, changes, true)
      }
    } catch (e) {
      for (const { from, to } of changes ?? []) {
        keys.current.set(from, keyFor(to))
        keys.current.delete(to)
      }
      setError(e instanceof Error ? e.message : t("Unable to save"))
      throw e
    } finally {
      setPreview(null)
    }
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (!over || over.id === active.id || !onSave || saving) return
        const from = options.findIndex((o) => o.id === active.id),
          to = options.findIndex((o) => o.id === over.id)
        if (from >= 0 && to >= 0)
          void save(arrayMove([...options], from, to)).catch(() => {})
      }}
    >
      <SortableContext
        items={options.map((o) => o.id)}
        strategy={verticalListSortingStrategy}
      >
        {options.map((option) => (
          <OptionRow
            key={keyFor(option.id)}
            option={option}
            options={options}
            selected={selectedIds.includes(option.id)}
            theme={theme}
            onSelect={onSelect}
            save={onSave ? save : undefined}
            busy={saving}
          />
        ))}
        {error && (
          <p role="alert" className="px-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </SortableContext>
    </DndContext>
  )
}

function OptionRow({
  option,
  options,
  selected,
  theme,
  onSelect,
  save,
  busy,
}: {
  option: Option
  options: readonly Option[]
  selected: boolean
  theme: "light" | "dark"
  onSelect: Props["onSelect"]
  save?: SaveOptions
  busy: boolean
}) {
  const { translate: t } = useEidosFileUI()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [name, setName] = useState(option.name)
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform } =
    useSortable({ id: option.id, disabled: !save || busy })
  const next = name.trim()
  const valid =
    next.length > 0 &&
    !options.some(
      (o) =>
        o.id !== option.id &&
        o.name.localeCompare(next, undefined, { sensitivity: "base" }) === 0
    )
  const commit = async (color: string) => {
    if (!save || !valid || busy) return
    setOpen(false)
    if (next !== option.name || color !== option.color) {
      try {
        await save(
          options.map((o) =>
            o.id === option.id ? { ...o, id: next, name: next, color } : o
          ),
          next !== option.name ? [{ from: option.id, to: next }] : undefined,
          next !== option.name
        )
      } catch {
        return
      }
    }
  }
  return (
    <CommandItem
      ref={setNodeRef}
      value={option.name}
      onSelect={() => {
        if (!busy) onSelect(option.id)
      }}
      style={{ transform: CSS.Transform.toString(transform) }}
      className="group/option flex min-h-7 items-center gap-1.5 px-1 py-0.5"
    >
      {save && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t("Reorder {option}", { option: option.name })}
          className="flex h-7 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/70 hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring"
          onClick={(e) => e.stopPropagation()}
        >
          <GripVertical className="size-3.5" />
        </button>
      )}
      <SelectOptionItem theme={theme} option={option} />
      {selected && <Check className="size-3.5 shrink-0 text-primary" />}
      {save && (
        <Popover
          open={open}
          onOpenChange={(v) => {
            if (v) setName(option.name)
            setOpen(v)
          }}
        >
          <PopoverAnchor
            virtualRef={{
              current: {
                getBoundingClientRect() {
                  const button = triggerRef.current
                  if (!button) return new DOMRect()
                  const row =
                    button.closest("[cmdk-item]")?.getBoundingClientRect() ??
                    button.getBoundingClientRect()
                  const panel =
                    button
                      .closest("[data-eidos-file-grid-editor-surface]")
                      ?.getBoundingClientRect() ?? row
                  return new DOMRect(panel.x, row.y, panel.width, row.height)
                },
              },
            }}
          />
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              aria-label={t("Edit option {name}", { name: option.name })}
              onClick={(e) => e.stopPropagation()}
              className="ml-auto flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-editor-hover hover:ring-1 hover:ring-inset hover:ring-border hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring"
            >
              <Ellipsis className="size-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="right"
            align="start"
            className="click-outside-ignore z-[10001] w-44 p-1"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Input
              aria-label={t("{option} option value", { option: option.name })}
              value={name}
              aria-invalid={!valid}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void commit(option.color)
                } else if (e.key === "Escape") {
                  e.preventDefault()
                  setOpen(false)
                }
              }}
              className="eidos-editor-label h-7"
            />
            <div className="px-1.5 py-1 text-xs text-muted-foreground">
              {t("Color")}
            </div>
            {EIDOS_FILE_OPTION_COLORS.map((color) => (
              <button
                key={color.name}
                type="button"
                disabled={busy || !valid}
                aria-pressed={color.name === option.color}
                onClick={() => void commit(color.name)}
                className="eidos-editor-label flex min-h-7 w-full items-center gap-2 rounded px-2 py-1 hover:bg-editor-hover focus-visible:outline-1 focus-visible:outline-ring"
              >
                <span
                  className="size-3.5 rounded ring-1 ring-inset ring-foreground/10"
                  style={{ backgroundColor: color[theme] }}
                />
                {t(color.name)}
                {color.name === option.color && (
                  <Check className="ml-auto size-3" />
                )}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </CommandItem>
  )
}
