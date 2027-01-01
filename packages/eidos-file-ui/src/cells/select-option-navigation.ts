import { defaultFilter } from "cmdk"
import {
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"

export const SELECT_OPTION_ROW_HEIGHT = 28

type SelectOptionLike = {
  readonly id: string
  readonly name: string
}

const CREATE_KEY = "create"
const OPTION_KEY_PREFIX = "option:"

const getOptionKey = (id: string) => `${OPTION_KEY_PREFIX}${id}`

function searchOptions<T extends SelectOptionLike>(
  options: readonly T[],
  search: string
) {
  if (!search) return { matches: options, exact: false }
  const trimmed = search.trim()
  const hits: { option: T; score: number }[] = []
  let exact = false
  for (const option of options) {
    if (option.name === trimmed) exact = true
    const score = defaultFilter(option.name.trim(), search)
    if (score > 0) hits.push({ option, score })
  }
  // Stable sort preserves catalog order among equal scores.
  hits.sort((left, right) => right.score - left.score)
  return { matches: hits.map(({ option }) => option), exact }
}

export function filterSelectOptions<T extends SelectOptionLike>(
  options: readonly T[],
  search: string
): readonly T[] {
  return searchOptions(options, search).matches
}

export function useSelectOptionNavigation<T extends SelectOptionLike>({
  options,
  search,
  allowCreate,
  createValue = search,
  onSelectOption,
  onCreate,
}: {
  options: readonly T[]
  search: string
  allowCreate: boolean
  createValue?: string
  onSelectOption: (option: T) => void
  onCreate?: () => void
}) {
  const { matches: filteredOptions, exact } = useMemo(
    () => searchOptions(options, search),
    [options, search]
  )
  const trimmedSearch = search.trim()
  const createVisible = useMemo(
    () =>
      allowCreate &&
      Boolean(trimmedSearch) &&
      !exact &&
      defaultFilter(createValue.trim(), search) > 0,
    [allowCreate, createValue, exact, search, trimmedSearch]
  )
  const createCount = createVisible ? 1 : 0
  const entryCount = createCount + filteredOptions.length
  const firstKey =
    entryCount > 0
      ? createVisible
        ? CREATE_KEY
        : getOptionKey(filteredOptions[0].id)
      : null
  const firstOptionIndex = !createVisible && entryCount > 0 ? 0 : -1
  const [selection, setSelection] = useState<{
    readonly search: string
    readonly activeKey: string | null
    readonly activeOptionIndex: number
  }>(() => ({
    search,
    activeKey: firstKey,
    activeOptionIndex: firstOptionIndex,
  }))
  const selectEntry = (activeKey: string | null, activeOptionIndex: number) => {
    if (
      selection.search !== search ||
      selection.activeKey !== activeKey ||
      selection.activeOptionIndex !== activeOptionIndex
    ) {
      setSelection({ search, activeKey, activeOptionIndex })
    }
  }
  if (selection.search !== search) {
    setSelection({
      search,
      activeKey: firstKey,
      activeOptionIndex: firstOptionIndex,
    })
  }

  const selectionMatchesSearch = selection.search === search
  const storedKey = selectionMatchesSearch ? selection.activeKey : firstKey
  const storedOptionIndexHint = selectionMatchesSearch
    ? selection.activeOptionIndex
    : firstOptionIndex
  const storedOptionId = storedKey?.startsWith(OPTION_KEY_PREFIX)
    ? storedKey.slice(OPTION_KEY_PREFIX.length)
    : null
  let storedOptionIndex = -1
  if (storedOptionId !== null) {
    storedOptionIndex =
      filteredOptions[storedOptionIndexHint]?.id === storedOptionId
        ? storedOptionIndexHint
        : filteredOptions.findIndex((option) => option.id === storedOptionId)
  }
  const resolvedIndex =
    storedKey === CREATE_KEY && createVisible
      ? 0
      : storedOptionIndex >= 0
        ? storedOptionIndex + createCount
        : -1
  const activeIndex =
    resolvedIndex >= 0 ? resolvedIndex : entryCount > 0 ? 0 : -1
  const activeOptionIndex =
    activeIndex >= createCount ? activeIndex - createCount : -1
  const activeOption =
    activeOptionIndex >= 0 ? filteredOptions[activeOptionIndex] : undefined
  const createActive = createVisible && activeIndex === 0

  const activateOption = (id: string, index?: number) => {
    const optionIndex =
      index !== undefined && filteredOptions[index]?.id === id
        ? index
        : filteredOptions.findIndex((option) => option.id === id)
    if (optionIndex >= 0) {
      selectEntry(getOptionKey(filteredOptions[optionIndex].id), optionIndex)
    }
  }
  const activateCreate = () => {
    if (createVisible) selectEntry(CREATE_KEY, -1)
  }
  const moveTo = (nextIndex: number) => {
    if (entryCount === 0) return
    const index = Math.max(0, Math.min(entryCount - 1, nextIndex))
    if (index === activeIndex) return
    if (createVisible && index === 0) {
      selectEntry(CREATE_KEY, -1)
      return
    }
    const optionIndex = index - createCount
    const option = filteredOptions[optionIndex]
    if (option) selectEntry(getOptionKey(option.id), optionIndex)
  }
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return
    }
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault()
        moveTo(activeIndex + 1)
        return
      case "ArrowUp":
        event.preventDefault()
        moveTo(activeIndex - 1)
        return
      case "Home":
        event.preventDefault()
        moveTo(0)
        return
      case "End":
        event.preventDefault()
        moveTo(entryCount - 1)
        return
      case "Enter":
        event.preventDefault()
        event.stopPropagation()
        if (createActive) onCreate?.()
        else if (activeOption) onSelectOption(activeOption)
        return
      case "n":
      case "j":
        if (event.ctrlKey) {
          event.preventDefault()
          moveTo(event.metaKey ? entryCount - 1 : activeIndex + 1)
        }
        return
      case "k":
      case "p":
        if (event.ctrlKey) {
          event.preventDefault()
          moveTo(event.metaKey ? 0 : activeIndex - 1)
        }
        return
    }
  }

  return {
    filteredOptions,
    createVisible,
    commandValue: createActive ? createValue.trim() : activeOption?.name.trim(),
    activeOptionId: activeOption?.id ?? null,
    activeOptionIndex,
    createActive,
    activateOption,
    activateCreate,
    handleKeyDown,
  }
}
