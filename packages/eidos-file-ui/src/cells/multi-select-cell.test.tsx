// @vitest-environment jsdom

import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  GridCellKind,
  type ProvideEditorComponent,
} from "@glideapps/glide-data-grid"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import multiSelectRenderer, {
  Editor,
  type MultiSelectCell,
} from "./multi-select-cell"

import {
  createLargeOptions,
  trackedOptions,
  mountedOptions,
  optionNumber,
  optionName,
  optionId,
  searchInput,
  typeSearch,
  pressKey,
  clickOption,
  scrollOptionListTo,
} from "./select-editor-test-utils"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const initialCell: MultiSelectCell = {
  kind: GridCellKind.Custom,
  allowOverlay: true,
  copyData: "Quality",
  data: {
    kind: "multi-select-cell",
    values: ["Quality"],
    allowedValues: [
      { id: "Quality", name: "Quality", color: "green" },
      { id: "Speed", name: "Speed", color: "blue" },
    ],
    allowCreate: false,
  },
}

const MultiSelectEditor = Editor as ProvideEditorComponent<MultiSelectCell>

async function renderEditor(
  root: Root,
  cell: MultiSelectCell,
  onFinishedEditing = vi.fn()
) {
  const initialValue = cell
  function Harness() {
    const [value, setValue] = useState(initialValue)
    return (
      <MultiSelectEditor
        value={value}
        onChange={setValue}
        onFinishedEditing={onFinishedEditing}
        isHighlighted={false}
        target={{ x: 0, y: 0, width: 240, height: 36 }}
        forceEditMode={false}
        theme={{ name: "light" } as never}
      />
    )
  }

  await act(async () => {
    root.render(<Harness />)
    await Promise.resolve()
    await Promise.resolve()
  })
  return onFinishedEditing
}

async function clickDone() {
  const done = Array.from(
    document.body.querySelectorAll<HTMLButtonElement>("button")
  ).find((button) => button.textContent?.trim() === "Done")
  if (!done) throw new Error("Expected Done button")
  await act(async () => {
    done.click()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe("MultiSelectCell editor", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it("preserves uncatalogued pasted values and removes only empty duplicates", () => {
    expect(
      multiSelectRenderer.onPaste?.(
        "Quality, Blocked, Quality, ",
        initialCell.data
      )
    ).toMatchObject({ values: ["Quality", "Blocked"] })
  })

  it("commits the selected values when the popover closes", async () => {
    const onFinishedEditing = vi.fn()

    function Harness() {
      const [cell, setCell] = useState(initialCell)
      return (
        <MultiSelectEditor
          value={cell}
          onChange={setCell}
          onFinishedEditing={onFinishedEditing}
          isHighlighted={false}
          target={{ x: 0, y: 0, width: 240, height: 36 }}
          forceEditMode={false}
          theme={{ name: "light" } as never}
        />
      )
    }

    await act(async () => {
      root.render(<Harness />)
      await Promise.resolve()
    })

    const speed = Array.from(
      document.body.querySelectorAll<HTMLElement>("[cmdk-item]")
    ).find((item) => item.textContent?.includes("Speed"))
    expect(speed).toBeTruthy()

    await act(async () => {
      speed?.click()
      await Promise.resolve()
    })
    expect(onFinishedEditing).not.toHaveBeenCalled()

    await act(async () => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 })
      )
      await Promise.resolve()
    })

    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ values: ["Quality", "Speed"] }),
      }),
      [0, 1]
    )
  })

  it("persists a new option before adding it to the committed values", async () => {
    const order: string[] = []
    const onCreateOption = vi.fn(async () => {
      order.push("option")
    })
    const onFinishedEditing = vi.fn(() => {
      order.push("value")
    })
    const createCell: MultiSelectCell = {
      ...initialCell,
      data: {
        ...initialCell.data,
        allowCreate: true,
        onCreateOption,
      },
    }

    function Harness() {
      const [cell, setCell] = useState(createCell)
      return (
        <MultiSelectEditor
          value={cell}
          onChange={setCell}
          onFinishedEditing={onFinishedEditing}
          isHighlighted={false}
          target={{ x: 0, y: 0, width: 240, height: 36 }}
          forceEditMode={false}
          theme={{ name: "light" } as never}
        />
      )
    }

    await act(async () => {
      root.render(<Harness />)
      await Promise.resolve()
    })
    const input = document.body.querySelector<HTMLInputElement>("[cmdk-input]")
    await act(async () => {
      if (!input) throw new Error("Expected Multi-select search input")
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set
      setter?.call(input, "Blocked")
      input.dispatchEvent(new Event("input", { bubbles: true }))
      await Promise.resolve()
    })
    const create = Array.from(
      document.body.querySelectorAll<HTMLElement>("[cmdk-item]")
    ).find(
      (item) =>
        item.textContent?.includes("Create") &&
        item.textContent.includes("Blocked")
    )
    expect(create).toBeTruthy()

    await act(async () => {
      create?.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onCreateOption).toHaveBeenCalledWith([
      { id: "Quality", name: "Quality", color: "green" },
      { id: "Speed", name: "Speed", color: "blue" },
      { id: "Blocked", name: "Blocked", color: "gray" },
    ])
    expect(onFinishedEditing).not.toHaveBeenCalled()

    await act(async () => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 })
      )
      await Promise.resolve()
    })

    expect(order).toEqual(["option", "value"])
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          values: ["Quality", "Blocked"],
          allowedValues: expect.arrayContaining([
            { id: "Blocked", name: "Blocked", color: "gray" },
          ]),
        }),
      }),
      [0, 1]
    )
  })

  it("mounts a bounded window, keeps existing selections visible, and scrolls to later options", async () => {
    const onFinishedEditing = vi.fn()
    const cell: MultiSelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 001, Option 150",
      data: {
        kind: "multi-select-cell",
        values: ["option-001", "option-150"],
        allowedValues: createLargeOptions(),
        allowCreate: true,
        onCreateOption: vi.fn(async () => {}),
      },
    }

    await renderEditor(root, cell, onFinishedEditing)

    expect(mountedOptions().length).toBeGreaterThan(0)
    expect(mountedOptions().length).toBeLessThanOrEqual(25)
    expect(
      document.body.querySelector('button[aria-label="Remove Option 001"]')
    ).toBeTruthy()
    expect(
      document.body.querySelector('button[aria-label="Remove Option 150"]')
    ).toBeTruthy()

    const initialText = new Set(
      mountedOptions().map((option) => option.textContent ?? "")
    )
    await scrollOptionListTo(70)
    const scrolledOptions = mountedOptions()
    expect(scrolledOptions.some((option) => optionNumber(option) === 71)).toBe(
      true
    )
    expect(scrolledOptions.length).toBeLessThanOrEqual(25)
    expect(
      scrolledOptions.some(
        (option) => !initialText.has(option.textContent ?? "")
      )
    ).toBe(true)
    const laterOption = scrolledOptions.find((option) => {
      const number = optionNumber(option)
      return number !== undefined && number > 25 && number !== 150
    })
    expect(laterOption).toBeTruthy()

    const number = optionNumber(laterOption!)!
    await clickOption(optionName(number))
    expect(
      document.body.querySelector(
        `button[aria-label="Remove ${optionName(number)}"]`
      )
    ).toBeTruthy()

    await clickDone()
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          values: ["option-001", "option-150", optionId(number)],
        }),
      }),
      [0, 1]
    )
  })

  it("finds and selects the last option with search", async () => {
    const onFinishedEditing = vi.fn()
    const cell: MultiSelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 010",
      data: {
        kind: "multi-select-cell",
        values: ["option-010"],
        allowedValues: createLargeOptions(),
        allowCreate: false,
      },
    }

    await renderEditor(root, cell, onFinishedEditing)
    await typeSearch("Option 160")

    const matches = mountedOptions()
    expect(matches.length).toBeGreaterThan(0)
    expect(
      matches.some((item) => item.textContent?.includes("Option 160"))
    ).toBe(true)
    expect(
      matches.some((item) => item.textContent?.includes("Option 001"))
    ).toBe(false)

    await clickOption("Option 160")
    expect(
      document.body.querySelector('button[aria-label="Remove Option 160"]')
    ).toBeTruthy()
    expect(onFinishedEditing).not.toHaveBeenCalled()

    await clickDone()
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          values: ["option-010", "option-160"],
          allowedValues: expect.arrayContaining([
            { id: "option-160", name: "Option 160", color: "blue" },
          ]),
        }),
      }),
      [0, 1]
    )
  })

  it("shows an existing selection as selected and toggles it off", async () => {
    const onFinishedEditing = vi.fn()
    const cell: MultiSelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 001, Option 030",
      data: {
        kind: "multi-select-cell",
        values: ["option-001", "option-030"],
        allowedValues: createLargeOptions(),
        allowCreate: false,
      },
    }

    await renderEditor(root, cell, onFinishedEditing)
    const first = mountedOptions().find((item) =>
      item.textContent?.includes("Option 001")
    )
    expect(first?.getAttribute("aria-selected")).toBe("true")

    await clickOption("Option 001")
    expect(
      document.body.querySelector('button[aria-label="Remove Option 001"]')
    ).toBeNull()
    expect(
      document.body.querySelector('button[aria-label="Remove Option 030"]')
    ).toBeTruthy()

    await clickDone()
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ values: ["option-030"] }),
      }),
      [0, 1]
    )
  })

  it("keeps an exact search result selectable without offering a duplicate", async () => {
    const onCreateOption = vi.fn(async () => {})
    await renderEditor(root, {
      ...initialCell,
      data: {
        ...initialCell.data,
        values: ["option-001", "option-002"],
        allowedValues: createLargeOptions(),
        allowCreate: true,
        onCreateOption,
      },
    })
    await typeSearch("Option 16")
    expect(
      mountedOptions().some((item) => item.textContent?.includes("Create"))
    ).toBe(true)
    const input = await typeSearch("Option 160")
    expect(
      mountedOptions().some((item) => item.textContent?.includes("Create"))
    ).toBe(false)
    await pressKey(input, "Enter")
    expect(onCreateOption).not.toHaveBeenCalled()
    expect(
      document.querySelector('button[aria-label="Remove Option 160"]')
    ).toBeTruthy()
  })

  it("keeps two selected tags and a single drag source mounted across a long scroll", async () => {
    const { options, visited } = trackedOptions()
    await renderEditor(root, {
      ...initialCell,
      data: {
        ...initialCell.data,
        allowedValues: options,
        values: ["option-003", "option-009"],
        allowCreate: true,
        onCreateOption: vi.fn(async () => {}),
      },
    })
    for (const number of ["003", "009"]) {
      expect(
        document.querySelector(`button[aria-label="Remove Option ${number}"]`)
      ).toBeTruthy()
    }
    expect(visited.size).toBeLessThan(50)
    const handle = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Reorder Option 002"]'
    )!
    await act(async () => {
      handle.focus()
      handle.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: " ",
          code: "Space",
          bubbles: true,
          cancelable: true,
        })
      )
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(handle.getAttribute("aria-pressed")).toBe("true")
    expect(mountedOptions().length).toBeLessThan(30)
    await scrollOptionListTo(90)
    expect(handle.isConnected).toBe(true)
    expect(mountedOptions().some((row) => optionNumber(row) === 91)).toBe(true)
    expect(mountedOptions().length).toBeLessThan(30)
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
        })
      )
    })
    expect(handle.isConnected).toBe(false)
  })

  it("opens and jumps to the last option without scanning the catalog", async () => {
    const { options, visited } = trackedOptions()
    await renderEditor(root, {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "",
      data: {
        kind: "multi-select-cell",
        values: [],
        allowedValues: options,
        allowCreate: true,
        onCreateOption: vi.fn(async () => {}),
      },
    })
    expect(visited.size).toBeLessThan(50)
    visited.clear()
    await pressKey(searchInput(), "End")
    expect(
      mountedOptions().find(
        (item) => item.getAttribute("aria-selected") === "true"
      )?.textContent
    ).toContain("Option 10000")
    expect(visited.size).toBeLessThan(50)
  })

  it("moves across the option window with End and selects with Enter", async () => {
    const onFinishedEditing = vi.fn()
    const cell: MultiSelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 010",
      data: {
        kind: "multi-select-cell",
        values: ["option-010"],
        allowedValues: createLargeOptions(),
        allowCreate: false,
      },
    }

    await renderEditor(root, cell, onFinishedEditing)
    const input = searchInput()
    input.focus()
    await pressKey(input, "End")

    const lastOption = mountedOptions().find((item) =>
      item.textContent?.includes("Option 160")
    )
    expect(lastOption).toBeTruthy()
    expect(lastOption?.getAttribute("aria-selected")).toBe("true")

    await pressKey(input, "Enter")
    expect(
      document.body.querySelector('button[aria-label="Remove Option 160"]')
    ).toBeTruthy()
    expect(onFinishedEditing).not.toHaveBeenCalled()

    await clickDone()
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          values: ["option-010", "option-160"],
        }),
      }),
      [0, 1]
    )
  })

  it("cancels edits and closes with Escape", async () => {
    const onFinishedEditing = vi.fn()
    const cell: MultiSelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 001",
      data: {
        kind: "multi-select-cell",
        values: ["option-001"],
        allowedValues: createLargeOptions(),
        allowCreate: false,
      },
    }

    await renderEditor(root, cell, onFinishedEditing)
    const input = searchInput()
    const unselected = mountedOptions().find(
      (item) => item.getAttribute("aria-selected") !== "true"
    )
    expect(unselected).toBeTruthy()
    const number = optionNumber(unselected!)!
    await clickOption(optionName(number))
    expect(
      document.body.querySelector(
        `button[aria-label="Remove ${optionName(number)}"]`
      )
    ).toBeTruthy()
    expect(onFinishedEditing).not.toHaveBeenCalled()

    await pressKey(input, "Escape")
    expect(onFinishedEditing).toHaveBeenCalledWith(undefined, [0, 0])
    expect(document.body.querySelector('[role="listbox"]')).toBeNull()
  })
})
