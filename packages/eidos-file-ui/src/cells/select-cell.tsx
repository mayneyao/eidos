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
import {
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
  EidosFileGridEditorPopoverContent,
  EidosFileGridEditorSurface,
  EidosFileValueEditorTrigger,
  useEidosFileValueEditorReadOnly,
  useEidosFileValueEditorTab,
  eidosFileGridPopupEditor,
} from "./grid-editor-surface"
import { roundedRect } from "./grid-cell-helper"
import { useSelectOptionNavigation } from "./select-option-navigation"

interface SelectCellProps {
  readonly kind: "select-cell"
  readonly value: string | null
  readonly allowedValues: readonly SelectOption[]
  readonly allowCreate?: boolean
  readonly onCreateOption?: SaveOptions
  readonly readonly?: boolean
}

export type SelectCell = CustomCell<SelectCellProps>

interface SelectEditorProps {
  value: string | null
  allowedValues: readonly SelectOption[]
  allowCreate: boolean
  onCreateOption?: SaveOptions
  themeName: string
  onFinishedEditing: (
    value: string | null,
    options?: readonly SelectOption[]
  ) => void
  onCancelEditing: () => void
}

function SelectEditor(props: SelectEditorProps) {
  const readOnly = useEidosFileValueEditorReadOnly()
  const { translate: t } = useEidosFileUI()
  const {
    value: valueIn,
    allowedValues: initialOptions,
    allowCreate,
    onCreateOption,
    themeName,
    onFinishedEditing,
    onCancelEditing,
  } = props

  const [allowedValues, setAllowedValues] = React.useState(initialOptions)
  const [open, setOpen] = React.useState(true)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [searchValue, setSearchValue] = React.useState("")
  const [selectedValue, setSelectedValue] = React.useState<string | null>(
    valueIn
  )
  const [creating, setCreating] = React.useState(false)
  const [createError, setCreateError] = React.useState(false)
  const canCreate = allowCreate && Boolean(onCreateOption)

  const selectedOption =
    selectedValue == null
      ? undefined
      : findSelectOption(allowedValues, selectedValue)

  const handleSave = React.useCallback(() => {
    if (readOnly) return
    setOpen(false)
    onFinishedEditing(selectedValue, allowedValues)
  }, [selectedValue, allowedValues, onFinishedEditing, readOnly])

  const handleCancel = React.useCallback(() => {
    setOpen(false)
    onCancelEditing()
  }, [onCancelEditing])

  const finishByTab = useEidosFileValueEditorTab(handleSave)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (finishByTab(e)) return
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    // Escape to cancel editing
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      if (selectedValue !== valueIn) handleSave()
      else handleCancel()
      return
    }

    // Enter to finish editing
    if (e.key === "Enter") {
      return
    }
  }

  const handleSelect = (optionId: string) => {
    if (readOnly) return
    setSelectedValue(optionId)
    // 选择后立即保存（单选的常规交互）
    setOpen(false)
    onFinishedEditing(optionId, allowedValues)
  }

  const showCreateColor = canCreate && Boolean(searchValue.trim())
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
    const options = [...allowedValues, option]
    setCreating(true)
    setCreateError(false)
    try {
      await onCreateOption(options)
      setSelectedValue(name)
      setOpen(false)
      onFinishedEditing(name, options)
    } catch {
      setCreateError(true)
    } finally {
      setCreating(false)
    }
  }
  const navigation = useSelectOptionNavigation<SelectOption>({
    options: allowedValues,
    search: searchValue,
    allowCreate: canCreate,
    createValue: searchValue,
    onSelectOption: (option) => handleSelect(option.id),
    onCreate: () => void handleCreate(searchValue),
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
        onPointerDownOutside={() => {
          handleSave()
        }}
      >
        <EidosFileGridEditorSurface
          className="max-h-[390px]"
          onKeyDown={handleKeyDown}
        >
          <Command
            shouldFilter={false}
            disablePointerSelection
            value={navigation.commandValue}
            onKeyDown={navigation.handleKeyDown}
            className="min-h-0 flex-1 rounded-none bg-transparent"
          >
            <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b border-border/60 px-2 py-1 [&_[cmdk-input-wrapper]]:min-w-16 [&_[cmdk-input-wrapper]]:flex-1 [&_[cmdk-input-wrapper]]:border-0 [&_[cmdk-input-wrapper]_svg]:hidden [&_[cmdk-input]]:h-7">
              {selectedOption && (
                <button
                  type="button"
                  disabled={readOnly}
                  aria-label={t("Remove {path}", { path: selectedOption.name })}
                  className="inline-flex max-w-full items-center gap-1 rounded"
                  onClick={() => {
                    setSelectedValue(null)
                    inputRef.current?.focus()
                  }}
                >
                  <SelectOptionItem
                    option={selectedOption}
                    theme={themeName === "dark" ? "dark" : "light"}
                  />
                  <XIcon className="size-3" />
                </button>
              )}
              <CommandInput
                ref={inputRef}
                onKeyDown={(event) => {
                  if (
                    event.key === "Backspace" &&
                    !searchValue &&
                    !readOnly &&
                    !event.nativeEvent.isComposing
                  ) {
                    setSelectedValue(null)
                  }
                }}
                placeholder={t("Search...")}
                value={searchValue}
                onValueChange={setSearchValue}
                className="border-0 text-xs focus:ring-0"
              />
            </div>
            <CommandList className="max-h-[220px] overflow-y-auto">
              <CommandEmpty className="py-4 text-xs text-muted-foreground text-center">
                {t("No options")}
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
                    key={searchValue}
                    value={searchValue}
                    autoFocus
                    disabled={creating}
                    onMouseEnter={navigation.activateCreate}
                    onSelect={() => {
                      navigation.activateCreate()
                      void handleCreate(searchValue)
                    }}
                    className="mt-0.5 flex cursor-pointer items-center gap-2 rounded px-2 py-1.5"
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: eidosFileOptionColor(
                          nextColor,
                          themeName === "dark" ? "dark" : "light"
                        ),
                      }}
                    />
                    <span className="flex-1 truncate text-sm">
                      {t('Create "{value}"', { value: searchValue })}
                    </span>
                  </CommandItem>
                )}
                <SelectOptionRows
                  options={allowedValues}
                  filteredOptions={navigation.filteredOptions}
                  selected={selectedValue ? [selectedValue] : []}
                  theme={themeName === "dark" ? "dark" : "light"}
                  onSelect={handleSelect}
                  activeOptionIndex={navigation.activeOptionIndex}
                  activeOptionId={navigation.activeOptionId}
                  activeCreate={navigation.createActive}
                  onActivateOption={navigation.activateOption}
                  resetScrollKey={searchValue}
                  leadingContent={navigation.createVisible}
                  onSave={
                    !readOnly && canCreate && onCreateOption
                      ? async (options, changes, confirmed) => {
                          await onCreateOption(options, changes, confirmed)
                          setAllowedValues(options)
                          setSelectedValue(
                            (value) =>
                              changes?.find((change) => change.from === value)
                                ?.to ?? value
                          )
                        }
                      : undefined
                  }
                />
              </CommandGroup>
            </CommandList>
          </Command>

          {createError && (
            <p role="alert" className="px-3 py-1 text-xs text-destructive">
              {t("Unable to create option")}
            </p>
          )}
        </EidosFileGridEditorSurface>
      </EidosFileGridEditorPopoverContent>
    </Popover>
  )
}

export const EidosFileSelectCellEditor: ProvideEditorComponent<SelectCell> = (
  p
) => {
  const { value: cell, onFinishedEditing, theme } = p
  const {
    allowedValues,
    allowCreate = true,
    onCreateOption,
    value: valueIn,
  } = cell.data
  const themeName = (theme as { name?: string }).name ?? "light"

  const handleFinishedEditing = (
    finalValue: string | null,
    finalOptions: readonly SelectOption[] = allowedValues
  ) => {
    const newCell = {
      ...cell,
      data: {
        ...cell.data,
        value: finalValue,
        allowedValues: finalOptions,
      },
    }
    onFinishedEditing(newCell, [0, 1])
  }

  const handleCancelEditing = () => {
    onFinishedEditing(undefined, [0, 0])
  }

  return (
    <SelectEditor
      value={valueIn}
      allowedValues={allowedValues}
      allowCreate={allowCreate}
      onCreateOption={onCreateOption}
      themeName={themeName}
      onFinishedEditing={handleFinishedEditing}
      onCancelEditing={handleCancelEditing}
    />
  )
}

const renderer: CustomRenderer<SelectCell> = {
  kind: GridCellKind.Custom,
  isMatch: (c): c is SelectCell => (c.data as any).kind === "select-cell",
  draw: (args, cell) => {
    const { ctx, theme, rect } = args
    const { value, allowedValues } = cell.data
    if (!value) {
      return true
    }
    const currentTheme = (theme as any).name
    const option = findSelectOption(allowedValues, value)
    const displayValue = option?.name ?? value
    const colorName = option?.color
    const color = eidosFileOptionColor(
      colorName ?? "default",
      currentTheme === "dark" ? "dark" : "light"
    )
    const drawArea: Rectangle = {
      x: rect.x + theme.cellHorizontalPadding,
      y: rect.y + theme.cellVerticalPadding,
      width: rect.width - 2 * theme.cellHorizontalPadding,
      height: rect.height - 2 * theme.cellVerticalPadding,
    }
    const mobile = "mobileTags" in theme && theme.mobileTags === true
    const palette: Record<string, readonly [string, string]> = {
      orange: ["#fff0d8", "#ac5900"],
      green: ["#dcf7ed", "#008765"],
      purple: ["#efe9ff", "#7657a7"],
    }
    const colors =
      mobile && currentTheme !== "dark" ? palette[colorName ?? ""] : undefined
    const tagHeight = mobile ? 31 : 20
    const innerPad = mobile ? 11 : 6
    if (mobile) {
      ctx.save()
      ctx.font = "600 12px " + theme.fontFamily
    }
    const metrics = measureTextCached(displayValue, ctx)
    const width = metrics.width + innerPad * 2
    let x = drawArea.x
    const y = drawArea.y + (drawArea.height - tagHeight) / 2
    if (color) {
      ctx.fillStyle = colors?.[0] ?? color
      ctx.beginPath()
      roundedRect(ctx, x, y, width, tagHeight, mobile ? 15.5 : 4)
      ctx.fill()
    }
    ctx.fillStyle = colors?.[1] ?? theme.textDark
    ctx.fillText(
      displayValue,
      x + innerPad,
      y + tagHeight / 2 + getMiddleCenterBias(ctx, theme)
    )

    if (mobile) ctx.restore()
    return true
  },
  provideEditor: () => eidosFileGridPopupEditor(EidosFileSelectCellEditor),

  onPaste: (v, d) => {
    return {
      ...d,
      value: v.trim() || null,
    }
  },
  onDelete: (d) => ({
    ...d,
    data: {
      ...d.data,
      value: "",
    },
  }),
}

export default renderer
