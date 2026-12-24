import { MobileOptionButton, MobileDefaultOption } from "./mobile-option-button"
import { useEffect, useMemo, useRef, useState } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileOptionValueChange,
} from "@eidos.space/eidos-file"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  Check,
  ChevronsUpDown,
  GripVertical,
  Plus,
  Trash2,
  X,
} from "lucide-react"
import { SettingsInfo } from "./ui/settings"
import { useEidosFileUI } from "./context"
import { EidosFileCommandCombobox } from "./eidos-file-command-combobox"
import { cn } from "./lib/cn"
import { Button, CommandGroup, CommandItem, Input } from "./ui/primitives"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/adaptive-popover"
import { SelectOptionItem } from "./ui/select-option-item"

import {
  EIDOS_FILE_OPTION_COLORS,
  eidosFileOptionColor,
  eidosFileSelectDefaultOption,
  eidosFileSelectOptions,
  type EidosFileSelectOption,
} from "./eidos-file-field-properties"

function OptionRow({
  option,
  mobileEditor,
  disabled,
  allowRename = true,
  onRename,
  onColor,
  onDelete,
}: {
  option: EidosFileSelectOption
  mobileEditor?: React.ReactNode
  disabled: boolean
  allowRename?: boolean
  onRename: (value: string) => boolean
  onColor: (color: string) => void
  onDelete: () => void
}) {
  const { themeName: theme, translate: t, interactionMode } = useEidosFileUI()
  const mobile = interactionMode === "mobile"
  const [value, setValue] = useState(option.value)
  const skipNameCommitRef = useRef(false)
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useSortable({
      id: option.value,
      disabled,
      animateLayoutChanges: () => false,
    })

  useEffect(() => setValue(option.value), [option.value])

  const commitName = () => {
    if (skipNameCommitRef.current) {
      skipNameCommitRef.current = false
      return
    }
    const next = value.trim()
    if (next && next !== option.value && onRename(next)) return
    setValue(option.value)
  }

  return (
    <div
      ref={setNodeRef}
      data-eidos-file-option-row=""
      className={cn(
        "group/option flex min-h-8 min-w-0 max-w-full items-center gap-1 overflow-hidden rounded-md px-1 transition-colors hover:bg-editor-hover",
        isDragging && "relative z-10 bg-background opacity-70 shadow-sm"
      )}
      style={{ transform: CSS.Transform.toString(transform) }}
    >
      <button
        type="button"
        className="flex h-6 w-5 shrink-0 cursor-grab items-center justify-center rounded-[3px] text-muted-foreground/50 hover:bg-editor-hover hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
        aria-label={t("Reorder {option}", { option: option.value })}
        disabled={disabled}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-3 w-3" />
      </button>
      {mobileEditor ?? (
        <>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={cn(
                  "flex shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  mobile ? "h-11 w-11" : "h-7 w-7"
                )}
                aria-label={t("Change {option} color", {
                  option: option.value,
                })}
                disabled={disabled}
              >
                <span
                  aria-hidden="true"
                  className="size-3.5 rounded-[4px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)]"
                  style={{
                    backgroundColor: eidosFileOptionColor(option.color, theme),
                  }}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              aria-label={t("Change {option} color", { option: option.value })}
              align="start"
              side="right"
              className={cn("p-2", mobile ? "w-[220px]" : "w-44")}
            >
              <p className="mb-2 text-[11px] font-medium text-muted-foreground">
                {t("Color")}
              </p>
              <div
                className={cn(
                  "grid gap-1.5",
                  mobile ? "grid-cols-4" : "grid-cols-6"
                )}
              >
                {EIDOS_FILE_OPTION_COLORS.map((color) => (
                  <button
                    key={color.name}
                    type="button"
                    className={cn(
                      "rounded-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mobile ? "h-11 w-11" : "h-5 w-5",
                      option.color === color.name && "ring-2 ring-foreground"
                    )}
                    style={{ backgroundColor: color[theme] }}
                    aria-label={t(color.name)}
                    onClick={() => onColor(color.name)}
                  />
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <Input
            value={value}
            data-eidos-file-option-color={option.color}
            disabled={disabled || !allowRename}
            className={cn(
              "h-7 w-0 min-w-0 max-w-full flex-1 truncate rounded-md border-transparent bg-transparent px-1.5 text-xs font-normal shadow-none hover:border-transparent hover:bg-transparent focus-visible:border-transparent focus-visible:bg-background focus-visible:ring-1",
              !allowRename &&
                "cursor-default select-none hover:border-transparent focus-visible:ring-0 text-muted-foreground"
            )}
            aria-label={t("{option} option value", { option: option.value })}
            onChange={(event) => setValue(event.target.value)}
            onBlur={commitName}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === "Enter") {
                event.preventDefault()
                event.currentTarget.blur()
              }
              if (event.key === "Escape") {
                skipNameCommitRef.current = true
                setValue(option.value)
                event.currentTarget.blur()
              }
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              "shrink-0 text-muted-foreground",
              mobile
                ? "h-11 w-11"
                : "h-6 w-6 opacity-0 group-hover/option:opacity-100 focus-visible:opacity-100"
            )}
            aria-label={t("Delete {option}", { option: option.value })}
            disabled={disabled}
            onClick={onDelete}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </>
      )}
    </div>
  )
}

function sameOptionValue(left: string, right: string): boolean {
  return left.localeCompare(right, undefined, { sensitivity: "base" }) === 0
}

export function EidosFileOptionsEditor({
  options: sourceOptions,
  mobileDefault,
  mobileDraft,
  disabled,
  allowRename = true,
  onChange,
  className,
}: {
  options: EidosFileSelectOption[]
  mobileDefault?: string | null
  mobileDraft?: "sheet" | "page"
  disabled: boolean
  allowRename?: boolean
  onChange: (
    options: EidosFileSelectOption[],
    valueChanges?: EidosFileOptionValueChange[]
  ) => Promise<void> | void
  className?: string
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const [options, setOptions] = useState(sourceOptions)
  const [newName, setNewName] = useState("")
  const [creating, setCreating] = useState(false)
  const newOptionInputRef = useRef<HTMLInputElement>(null)
  const optionKeys = useRef(new Map<string, number>())
  const nextOptionKey = useRef(0)
  const keyFor = (value: string) => {
    if (!optionKeys.current.has(value)) {
      optionKeys.current.set(value, ++nextOptionKey.current)
    }
    return optionKeys.current.get(value)!
  }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )

  useEffect(() => setOptions(sourceOptions), [sourceOptions])
  useEffect(() => {
    if (creating) newOptionInputRef.current?.focus()
  }, [creating])

  const commit = (
    next: EidosFileSelectOption[],
    valueChanges?: EidosFileOptionValueChange[]
  ) => {
    const previous = options
    const previousKeys = new Map(optionKeys.current)
    for (const change of valueChanges ?? []) {
      optionKeys.current.set(change.to, keyFor(change.from))
      optionKeys.current.delete(change.from)
    }
    setOptions(next)
    void Promise.resolve()
      .then(() => onChange(next, valueChanges))
      .catch(() => {
        optionKeys.current = previousKeys
        setOptions((current) => (current === next ? previous : current))
      })
  }

  const mobilePage = mobileDefault !== undefined || Boolean(mobileDraft)
  const mobileActions = {
    draft: mobileDraft,
    options,
    disabled,
    allowRename,
    duplicate: (name: string, target?: EidosFileSelectOption) =>
      options.some(
        (item) => item !== target && sameOptionValue(item.value, name)
      ),
    onSave: (name: string, color: string, target?: EidosFileSelectOption) => {
      if (!target) return commit([...options, { value: name, name, color }])
      commit(
        options.map((item) =>
          item === target ? { ...item, name, value: name, color } : item
        ),
        name !== target.value ? [{ from: target.value, to: name }] : undefined
      )
    },
    onDelete: (target: EidosFileSelectOption) =>
      commit(options.filter((item) => item !== target)),
  }

  const addOption = () => {
    const name = newName.trim()
    if (
      !name ||
      options.some((option) => sameOptionValue(option.value, name))
    ) {
      return
    }
    commit([
      ...options,
      {
        name,
        value: name,
        color:
          EIDOS_FILE_OPTION_COLORS[
            options.length % EIDOS_FILE_OPTION_COLORS.length
          ].name,
      },
    ])
    setNewName("")
    setCreating(false)
  }
  const newNameUnavailable = options.some((option) =>
    sameOptionValue(option.value, newName.trim())
  )

  const dragEnd = (event: DragEndEvent) => {
    if (!event.over || event.active.id === event.over.id) return
    const from = options.findIndex((option) => option.value === event.active.id)
    const to = options.findIndex((option) => option.value === event.over?.id)
    if (from >= 0 && to >= 0) commit(arrayMove(options, from, to))
  }
  const closeCreate = () => {
    setNewName("")
    setCreating(false)
  }

  return (
    <section
      className={cn(
        "eidos-options-editor grid min-w-0 max-w-full gap-1.5 overflow-x-hidden",
        className
      )}
      data-eidos-file-options-editor=""
      data-option-page={mobilePage || undefined}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <h3 className="text-xs font-medium">{t("Options")}</h3>
        {!mobilePage && (
          <>
            <span className="rounded-full bg-muted px-1.5 text-[10px] leading-4 text-muted-foreground">
              {options.length}
            </span>
            {!creating ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  "ml-auto shrink-0 rounded-md text-muted-foreground",
                  interactionMode === "mobile" ? "h-8 w-8" : "h-6 w-6"
                )}
                aria-label={t("Add option")}
                disabled={disabled}
                onClick={() => setCreating(true)}
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </>
        )}
      </div>
      {creating ? (
        <div
          className="eidos-option-create flex min-h-8 min-w-0 max-w-full items-center gap-1 overflow-hidden rounded-md bg-muted/35 p-0.5 focus-within:bg-background focus-within:ring-1 focus-within:ring-ring"
          data-eidos-file-option-create=""
        >
          <Plus
            aria-hidden="true"
            className="ml-1.5 size-3.5 shrink-0 text-muted-foreground"
          />
          <Input
            ref={newOptionInputRef}
            value={newName}
            disabled={disabled}
            className={cn(
              "h-7 w-0 min-w-0 max-w-full flex-1 truncate border-transparent bg-transparent px-1 text-xs shadow-none focus-visible:border-transparent focus-visible:bg-transparent",
              newNameUnavailable && "text-destructive"
            )}
            placeholder={t("New option")}
            aria-label={t("New option value")}
            aria-invalid={newNameUnavailable || undefined}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === "Enter") {
                event.preventDefault()
                addOption()
              }
              if (event.key === "Escape") {
                event.preventDefault()
                closeCreate()
              }
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              "shrink-0 rounded-md text-muted-foreground",
              interactionMode === "mobile" ? "h-8 w-8" : "h-6 w-6"
            )}
            aria-label={t("Add option")}
            disabled={disabled || !newName.trim() || newNameUnavailable}
            onClick={addOption}
          >
            <Check className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              "shrink-0 rounded-md text-muted-foreground",
              interactionMode === "mobile" ? "h-8 w-8" : "h-6 w-6"
            )}
            aria-label={t("Cancel")}
            disabled={disabled}
            onClick={closeCreate}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : null}
      {newNameUnavailable ? (
        <p className="px-2 text-[11px] text-destructive" role="status">
          {t("Option values must be unique.")}
        </p>
      ) : null}
      <div
        className="max-h-56 min-w-0 max-w-full overflow-x-hidden overflow-y-auto overscroll-contain"
        data-eidos-file-option-list=""
      >
        {options.length > 0 ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={dragEnd}
          >
            <SortableContext
              items={options.map((option) => option.value)}
              strategy={verticalListSortingStrategy}
            >
              {options.map((option) => (
                <OptionRow
                  key={keyFor(option.value)}
                  mobileEditor={
                    mobilePage ? (
                      <MobileOptionButton
                        option={option}
                        isDefault={option.value === mobileDefault}
                        {...mobileActions}
                      />
                    ) : undefined
                  }
                  option={option}
                  disabled={disabled}
                  allowRename={allowRename}
                  onRename={(name) => {
                    if (
                      options.some(
                        (candidate) =>
                          candidate.value !== option.value &&
                          sameOptionValue(candidate.value, name)
                      )
                    ) {
                      return false
                    }
                    commit(
                      options.map((candidate) =>
                        candidate.value === option.value
                          ? { ...candidate, name, value: name }
                          : candidate
                      ),
                      [{ from: option.value, to: name }]
                    )
                    return true
                  }}
                  onColor={(color) =>
                    commit(
                      options.map((candidate) =>
                        candidate.value === option.value
                          ? { ...candidate, color }
                          : candidate
                      )
                    )
                  }
                  onDelete={() =>
                    commit(
                      options.filter(
                        (candidate) => candidate.value !== option.value
                      )
                    )
                  }
                />
              ))}
            </SortableContext>
          </DndContext>
        ) : (
          <p className="px-2 py-3 text-center text-xs text-muted-foreground">
            {t("No options")}
          </p>
        )}
      </div>
      {mobilePage && <MobileOptionButton {...mobileActions} />}
    </section>
  )
}

export function EidosFileSelectOptionsEditor({
  field,
  mobilePage = false,
  disabled,
  allowRename = true,
  onChange,
}: {
  field: EidosFileFieldInfo
  mobilePage?: boolean
  disabled: boolean
  allowRename?: boolean
  onChange: (
    property: Record<string, unknown>,
    optionValueChanges?: EidosFileOptionValueChange[]
  ) => Promise<void> | void
}) {
  const { translate: t } = useEidosFileUI()
  const systemReadOnly =
    field.valueKind === "system" ||
    field.settings?.isSystem === true ||
    field.settings?.readOnly === true
  const [defaultOptionsOpen, setDefaultOptionsOpen] = useState(false)
  const options = useMemo(() => eidosFileSelectOptions(field), [field])
  const defaultOption = useMemo(
    () => eidosFileSelectDefaultOption(field),
    [field]
  )
  const selectedDefaultOption = options.find(
    (option) => option.value === defaultOption
  )
  const noDefaultValue = useMemo(() => {
    let value = "__eidos_no_default_option__"
    const names = new Set(options.map((option) => option.value))
    while (names.has(value)) value += "_"
    return value
  }, [options])
  const save = (
    next: EidosFileSelectOption[],
    optionValueChanges?: EidosFileOptionValueChange[]
  ) => {
    const property: Record<string, unknown> = {
      ...(field.property ?? {}),
      options: next,
    }
    let nextDefault = defaultOption
    for (const change of optionValueChanges ?? []) {
      if (nextDefault === change.from) nextDefault = change.to
    }
    if (
      nextDefault !== null &&
      next.some((option) => option.value === nextDefault)
    ) {
      property.defaultOption = nextDefault
    } else {
      delete property.defaultOption
    }
    return onChange(property, optionValueChanges)
  }
  const selectDefaultOption = (value: string | null) => {
    setDefaultOptionsOpen(false)
    if (value === defaultOption) return
    const property: Record<string, unknown> = {
      ...(field.property ?? {}),
      options,
    }
    if (value === null) {
      delete property.defaultOption
    } else {
      property.defaultOption = value
    }
    void onChange(property)
  }
  return (
    <div>
      <EidosFileOptionsEditor
        options={options}
        mobileDefault={mobilePage ? defaultOption : undefined}
        disabled={disabled || (mobilePage && systemReadOnly)}
        allowRename={allowRename && !systemReadOnly}
        onChange={save}
      />
      {field.type === "select" && !systemReadOnly ? (
        mobilePage ? (
          <MobileDefaultOption
            options={options}
            disabled={disabled}
            value={defaultOption}
            onChange={selectDefaultOption}
          />
        ) : (
          <div className="eidos-field-property-row mt-1 text-xs">
            <span className="eidos-field-property-label inline-flex items-center gap-1">
              <span>{t("Default option")}</span>
              <SettingsInfo
                description={t("Applied when a new record omits this field.")}
              />
            </span>
            <EidosFileCommandCombobox
              open={defaultOptionsOpen}
              onOpenChange={setDefaultOptionsOpen}
              searchPlaceholder={t("Search options…")}
              emptyText={t("No results")}
              contentClassName="w-[var(--radix-popover-trigger-width)] min-w-[220px]"
              trigger={
                <button
                  type="button"
                  role="combobox"
                  aria-expanded={defaultOptionsOpen}
                  aria-label={t("Default option for new records")}
                  disabled={disabled}
                  className={cn(
                    "eidos-field-property-control eidos-field-property-select-trigger flex h-7 w-fit max-w-full min-w-0 flex-none items-center justify-end gap-1 px-1 text-xs shadow-none outline-none",
                    "focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                    !selectedDefaultOption && "text-muted-foreground"
                  )}
                >
                  <span className="min-w-0 truncate">
                    {selectedDefaultOption ? (
                      <SelectOptionItem
                        option={selectedDefaultOption}
                        className="max-w-[240px]"
                      />
                    ) : (
                      t("No default")
                    )}
                  </span>
                  <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
                </button>
              }
            >
              <CommandGroup>
                <CommandItem
                  value={noDefaultValue}
                  onSelect={() => selectDefaultOption(null)}
                  className="text-xs"
                >
                  <span>{t("No default")}</span>
                  {defaultOption === null ? (
                    <Check className="ml-auto h-3.5 w-3.5" />
                  ) : null}
                </CommandItem>
                {options.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={option.value}
                    onSelect={() => selectDefaultOption(option.value)}
                    className="text-xs"
                  >
                    <SelectOptionItem
                      option={option}
                      className="max-w-[220px]"
                    />
                    {option.value === defaultOption ? (
                      <Check className="ml-auto h-3.5 w-3.5" />
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </EidosFileCommandCombobox>
          </div>
        )
      ) : null}
    </div>
  )
}
