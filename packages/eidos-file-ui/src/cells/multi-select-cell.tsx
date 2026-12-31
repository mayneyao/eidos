import { findSelectOption } from "./select-option-lookup"
import { SelectOptionRows, type SaveOptions } from "./select-option-rows"
import * as React from "react"
import {
  eidosFileOptionColor,
  nextEidosFileOptionColor,
} from "../eidos-file-field-properties"
import type { EidosFileGridSelectOption as SelectOption } from "../eidos-file-grid-adapter"
import {
  GridCellKind,
  getMiddleCenterBias,
  measureTextCached,
  type CustomCell,
  type CustomRenderer,
  type ProvideEditorComponent,
  type Rectangle,
} from "@glideapps/glide-data-grid"
import { XIcon } from "lucide-react"

import { useEidosFileUI } from "../context"
import { cn } from "../lib/cn"
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../ui/primitives"
import { Popover } from "../ui/primitives"
import { SelectOptionItem } from "../ui/select-option-item"

import {
  EIDOS_FILE_GRID_EDITOR_FOOTER_CLASS_NAME,
  EidosFileGridEditorPopoverContent,
  EidosFileGridEditorSurface,
  EidosFileValueEditorTrigger,
  useEidosFileValueEditorReadOnly,
  useEidosFileValueEditorTab,
  eidosFileGridPopupEditor,
} from "./grid-editor-surface"
import { roundedRect } from "./grid-cell-helper"
import { useSelectOptionNavigation } from "./select-option-navigation"

interface MultiSelectCellProps {
  readonly kind: "multi-select-cell"
  //  option id
  readonly values: readonly string[] | null
  readonly readonly?: boolean
  readonly allowedValues: readonly SelectOption[]
  readonly allowCreate?: boolean
  readonly onCreateOption?: SaveOptions
}

export type MultiSelectCell = CustomCell<MultiSelectCellProps>

const tagHeight = 20
const innerPad = 6

export const Editor: ProvideEditorComponent<MultiSelectCell> = (p) => {
  const readOnly = useEidosFileValueEditorReadOnly()
  const { translate: t } = useEidosFileUI()
  const { value: cell, onChange, theme, onFinishedEditing } = p
  const {
    allowedValues,
    allowCreate = true,
    onCreateOption,
    values = [],
  } = cell.data
  const selectedValues = values ?? []

  const themeName = (theme as any).name
  const inputRef = React.useRef<HTMLInputElement>(null)

  const currentOptions = selectedValues
    .map((optionId) => findSelectOption(allowedValues, optionId))
    .filter((option) => option !== undefined)

  const setNewValues = (
    newValues: string[],
    nextAllowedValues: readonly SelectOption[] = allowedValues
  ) => {
    if (readOnly) return
    onChange({
      ...cell,
      data: {
        ...cell.data,
        values: newValues,
        allowedValues: nextAllowedValues,
      },
    })
  }

  const clickRemoveOption = (optionId: string) => {
    if (readOnly) return
    const set = new Set<string>(selectedValues)
    set.delete(optionId)
    setNewValues(Array.from(set))
  }
  const handleSelect = (value?: string) => {
    if (readOnly || !value) return
    setInputValue("")
    const set = new Set<string>(selectedValues)
    if (set.has(value)) set.delete(value)
    else set.add(value)
    setNewValues(Array.from(set))
    inputRef.current?.focus()
  }
  const [inputValue, setInputValue] = React.useState("")
  const [creating, setCreating] = React.useState(false)
  const [createError, setCreateError] = React.useState(false)
  const canCreate = allowCreate && Boolean(onCreateOption)

  const showCreateColor = canCreate && Boolean(inputValue.trim())
  const nextColor = React.useMemo(
    () =>
      showCreateColor ? nextEidosFileOptionColor(allowedValues) : "default",
    [allowedValues, showCreateColor]
  )

  const handleCreate = async (rawName: string) => {
    const name = rawName.trim()
    if (
      readOnly ||
      !name ||
      creating ||
      !onCreateOption ||
      allowedValues.some((option) => option.name === name)
    ) {
      return
    }
    const option = {
      id: name,
      name,
      color: nextColor,
    }
    const nextAllowedValues = [...allowedValues, option]
    setCreating(true)
    setCreateError(false)
    try {
      await onCreateOption(nextAllowedValues)
      const nextValues = Array.from(new Set([...selectedValues, name]))
      setNewValues(nextValues, nextAllowedValues)
      setInputValue("")
      inputRef.current?.focus()
    } catch {
      setCreateError(true)
    } finally {
      setCreating(false)
    }
  }

  const [open, setOpen] = React.useState(true)

  const handleSave = React.useCallback(() => {
    if (readOnly) return
    setOpen(false)
    onFinishedEditing(cell, [0, 1])
  }, [cell, onFinishedEditing, readOnly])

  const finishByTab = useEidosFileValueEditorTab(handleSave)

  const handleBackspace: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === "Backspace" && !inputValue?.length) {
      const _values: string[] = Array.from(selectedValues)
      _values.pop()
      setNewValues(_values)
    }
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      onFinishedEditing(undefined, [0, 0])
      return
    }
  }
  const navigation = useSelectOptionNavigation<SelectOption>({
    options: allowedValues,
    search: inputValue,
    allowCreate: canCreate,
    createValue: inputValue,
    onSelectOption: (option) => handleSelect(option.id),
    onCreate: () => void handleCreate(inputValue),
  })

  return (
    <Popover open={open}>
      <EidosFileValueEditorTrigger />
      <EidosFileGridEditorPopoverContent
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          inputRef.current?.focus()
          requestAnimationFrame(() => {
            if (document.activeElement instanceof HTMLCanvasElement) {
              inputRef.current?.focus()
            }
          })
        }}
        onPointerDownOutside={handleSave}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          setOpen(false)
          onFinishedEditing(undefined, [0, 0])
        }}
      >
        <EidosFileGridEditorSurface
          className="max-h-[390px]"
          onKeyDown={finishByTab}
        >
          <Command
            shouldFilter={false}
            disablePointerSelection
            value={navigation.commandValue}
            onKeyDown={navigation.handleKeyDown}
            className="min-h-0 flex-1 rounded-none bg-transparent"
          >
            <div className="flex min-h-9 w-full shrink-0 border-b border-border/60 bg-transparent px-2 py-1 text-sm outline-hidden placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50">
              <div className="flex w-full flex-wrap items-center gap-1">
                {currentOptions.map((option) => (
                  <div
                    key={option.id}
                    className="flex h-5 max-w-full items-center gap-1 truncate rounded px-1.5 text-xs"
                    style={{
                      background: eidosFileOptionColor(
                        option.color,
                        themeName === "dark" ? "dark" : "light"
                      ),
                    }}
                  >
                    {option.name}
                    <button
                      type="button"
                      disabled={readOnly}
                      aria-label={t("Remove {path}", { path: option.name })}
                      onClick={() => clickRemoveOption(option.id)}
                    >
                      <XIcon className="size-3 opacity-60" />
                    </button>
                  </div>
                ))}
                <div className="min-w-12 flex-1 [&_[cmdk-input-wrapper]_svg]:hidden [&_[cmdk-input-wrapper]]:border-none [&_[cmdk-input-wrapper]]:px-0">
                  <CommandInput
                    aria-label={t("Search...")}
                    ref={inputRef}
                    onKeyDown={handleBackspace}
                    value={inputValue}
                    onValueChange={setInputValue}
                    className="h-7 border-none p-0 text-xs focus:ring-0 focus-visible:ring-0"
                  />
                </div>
              </div>
            </div>
            <CommandList
              className={cn("max-h-[220px]", {
                "overflow-y-scroll": allowedValues.length * 28 > 220,
              })}
            >
              <CommandEmpty>
                {canCreate ? t("Create option") : t("No options")}
              </CommandEmpty>
              <CommandGroup
                heading={
                  canCreate
                    ? t("Select an option or create one")
                    : t("Select option")
                }
                className="p-1 [&_[cmdk-group-heading]]:flex [&_[cmdk-group-heading]]:h-[29px] [&_[cmdk-group-heading]]:items-center [&_[cmdk-group-heading]]:px-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted-foreground"
              >
                {navigation.createVisible && (
                  <CommandItem
                    key={inputValue}
                    value={inputValue}
                    className="flex items-center gap-2"
                    autoFocus
                    disabled={creating}
                    onMouseEnter={navigation.activateCreate}
                    onSelect={() => {
                      navigation.activateCreate()
                      void handleCreate(inputValue)
                    }}
                  >
                    <span>{t("Create")}</span>
                    <SelectOptionItem
                      theme={themeName}
                      option={{
                        id: inputValue,
                        name: inputValue,
                        color: nextColor,
                      }}
                    />
                  </CommandItem>
                )}
                <SelectOptionRows
                  options={allowedValues}
                  filteredOptions={navigation.filteredOptions}
                  selected={selectedValues}
                  theme={themeName === "dark" ? "dark" : "light"}
                  onSelect={handleSelect}
                  activeOptionIndex={navigation.activeOptionIndex}
                  activeOptionId={navigation.activeOptionId}
                  activeCreate={navigation.createActive}
                  onActivateOption={navigation.activateOption}
                  resetScrollKey={inputValue}
                  leadingContent={navigation.createVisible}
                  onSave={
                    !readOnly && canCreate && onCreateOption
                      ? async (options, changes, confirmed) => {
                          await onCreateOption(options, changes, confirmed)
                          setNewValues(
                            selectedValues.map(
                              (value) =>
                                changes?.find((change) => change.from === value)
                                  ?.to ?? value
                            ),
                            options
                          )
                        }
                      : undefined
                  }
                />
              </CommandGroup>
            </CommandList>
            {createError && (
              <p role="alert" className="px-3 py-1 text-xs text-destructive">
                {t("Unable to create option")}
              </p>
            )}
          </Command>
          {!readOnly && (
            <div className={EIDOS_FILE_GRID_EDITOR_FOOTER_CLASS_NAME}>
              <span>Esc · {t("Cancel")}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ml-auto h-7 px-2 text-xs text-foreground"
                disabled={creating}
                onClick={handleSave}
              >
                {t("Done")}
              </Button>
            </div>
          )}
        </EidosFileGridEditorSurface>
      </EidosFileGridEditorPopoverContent>
    </Popover>
  )
}

const renderer: CustomRenderer<MultiSelectCell> = {
  kind: GridCellKind.Custom,
  isMatch: (c): c is MultiSelectCell =>
    (c.data as any).kind === "multi-select-cell",
  draw: (args, cell) => {
    const { ctx, theme, rect } = args
    const { allowedValues, values } = cell.data

    const themeName = (theme as any).name
    const drawArea: Rectangle = {
      x: rect.x + theme.cellHorizontalPadding,
      y: rect.y + theme.cellVerticalPadding,
      width: rect.width - 2 * theme.cellHorizontalPadding,
      height: rect.height - 2 * theme.cellVerticalPadding,
    }
    const maxRows = Math.max(
      1,
      Math.floor(drawArea.height / (tagHeight + innerPad))
    )

    ctx.font = `12px ${theme.fontFamily}`
    let rowsUsed = 1
    {
      let x = drawArea.x
      for (const optionId of values!) {
        const option = findSelectOption(allowedValues, optionId)
        const name = option?.name ?? optionId ?? ""
        const width = measureTextCached(name, ctx).width + innerPad * 2
        if (
          x !== drawArea.x &&
          x + width > drawArea.x + drawArea.width &&
          rowsUsed < maxRows
        ) {
          rowsUsed++
          x = drawArea.x
        }
        x += width + 8
        if (x > drawArea.x + drawArea.width && rowsUsed >= maxRows) break
      }
    }

    let x = drawArea.x
    let y =
      drawArea.y +
      (drawArea.height - rowsUsed * tagHeight - (rowsUsed - 1) * innerPad) / 2
    let row = 1
    for (const optionId of values!) {
      const option = findSelectOption(allowedValues, optionId)
      const colorName = option?.color
      const color = eidosFileOptionColor(
        colorName ?? "default",
        themeName === "dark" ? "dark" : "light"
      )
      const name = option?.name ?? optionId ?? ""

      const metrics = measureTextCached(name, ctx)
      const width = metrics.width + innerPad * 2
      const textY = tagHeight / 2

      if (
        x !== drawArea.x &&
        x + width > drawArea.x + drawArea.width &&
        row < maxRows
      ) {
        row++
        y += tagHeight + innerPad
        x = drawArea.x
      }

      ctx.fillStyle = color
      ctx.beginPath()
      roundedRect(ctx, x, y, width, tagHeight, 4)
      ctx.fill()

      ctx.fillStyle = theme.textDark
      ctx.fillText(
        name,
        x + innerPad,
        y + textY + getMiddleCenterBias(ctx, `12px ${theme.fontFamily}`)
      )

      x += width + 8
      if (x > drawArea.x + drawArea.width && row >= maxRows) break
    }

    return true
  },
  provideEditor: () => eidosFileGridPopupEditor(Editor),
  onPaste: (v, d) => {
    // trim " and '
    v = v.replace(/^["'](.*)["']$/, "$1")
    const ids = Array.from(
      new Set(
        v
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean)
      )
    )
    return {
      ...d,
      values: ids,
    }
  },
  onDelete(cell) {
    return {
      ...cell,
      data: {
        ...cell.data,
        values: [],
      },
    }
  },
}

export default renderer
