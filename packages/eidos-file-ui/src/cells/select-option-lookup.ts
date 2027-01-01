import type { EidosFileGridSelectOption as Option } from "../eidos-file-grid-adapter"

// The grid shares an immutable catalog across cells in the same field.
// Build the index only when a cell actually contains a value.
const indexes = new WeakMap<
  readonly Option[],
  { byId: Map<string, Option>; next: number }
>()

export function findSelectOption(options: readonly Option[], id: string) {
  if (options.length <= 24) return options.find((option) => option.id === id)
  let index = indexes.get(options)
  if (!index) {
    index = { byId: new Map(), next: 0 }
    indexes.set(options, index)
  }
  const cached = index.byId.get(id)
  if (cached) return cached
  // Stop at the requested value. Later cells resume from this offset,
  // so even a missing id costs at most one pass per catalog.
  while (index.next < options.length) {
    const option = options[index.next++]!
    if (!index.byId.has(option.id)) index.byId.set(option.id, option)
    if (option.id === id) return option
  }
  return undefined
}
