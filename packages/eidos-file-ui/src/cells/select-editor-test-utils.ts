import { act } from "react"

export function createLargeOptions(count = LARGE_CATALOG_SIZE) {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(3, "0")
    return { id: `option-${number}`, name: `Option ${number}`, color: "blue" }
  })
}

// Count distinct reads so a full scan can't hide behind a small DOM.
export function trackedOptions() {
  const visited = new Set<string>()
  const options = new Proxy(createLargeOptions(10_000), {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) visited.add(key)
      return Reflect.get(target, key, receiver)
    },
  })
  return { options, visited }
}

const LARGE_CATALOG_SIZE = 160
const OPTION_ROW_HEIGHT = 32
const OPTION_LIST_HEIGHT = 224

export function mountedOptions() {
  return Array.from(
    document.body.querySelectorAll<HTMLElement>('[role="option"]')
  )
}

export function optionNumber(option: HTMLElement) {
  const match = /Option (\d{3})/.exec(option.textContent ?? "")
  return match ? Number(match[1]) : undefined
}

export function optionName(number: number) {
  return `Option ${String(number).padStart(3, "0")}`
}

export function optionId(number: number) {
  return `option-${String(number).padStart(3, "0")}`
}

export function searchInput() {
  const input = document.body.querySelector<HTMLInputElement>(
    'input[role="combobox"]'
  )
  if (!input) throw new Error("Expected select search input")
  return input
}

export async function typeSearch(query: string) {
  const input = searchInput()
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(input, query)
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await Promise.resolve()
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return input
}

export async function pressKey(target: HTMLElement, key: string) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      })
    )
    await Promise.resolve()
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
}

export async function clickOption(name: string) {
  const option = mountedOptions().find((item) =>
    item.textContent?.includes(name)
  )
  if (!option) throw new Error(`Expected visible option ${name}`)
  await act(async () => {
    option.click()
    await Promise.resolve()
    await Promise.resolve()
  })
}

export async function scrollOptionListTo(row: number) {
  const list = document.body.querySelector<HTMLElement>('[role="listbox"]')
  if (!list) throw new Error("Expected option listbox")
  Object.defineProperty(list, "clientHeight", {
    configurable: true,
    value: OPTION_LIST_HEIGHT,
  })
  Object.defineProperty(list, "offsetHeight", {
    configurable: true,
    value: OPTION_LIST_HEIGHT,
  })
  Object.defineProperty(list, "scrollHeight", {
    configurable: true,
    value: LARGE_CATALOG_SIZE * OPTION_ROW_HEIGHT,
  })
  Object.defineProperty(list, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(0, 0, 320, OPTION_LIST_HEIGHT),
  })
  list.scrollTop = row * OPTION_ROW_HEIGHT
  await act(async () => {
    list.dispatchEvent(new Event("scroll"))
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
}
