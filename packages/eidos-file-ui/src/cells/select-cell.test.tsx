// @vitest-environment jsdom

import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  GridCellKind,
  type ProvideEditorComponent,
} from "@glideapps/glide-data-grid"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import selectRenderer, {
  EidosFileSelectCellEditor,
  type SelectCell,
} from "./select-cell"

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

const SelectEditor =
  EidosFileSelectCellEditor as ProvideEditorComponent<SelectCell>

async function renderEditor(
  root: Root,
  cell: SelectCell,
  onFinishedEditing = vi.fn()
) {
  await act(async () => {
    root.render(
      <SelectEditor
        value={cell}
        onChange={vi.fn()}
        onFinishedEditing={onFinishedEditing}
        isHighlighted={false}
        target={{ x: 0, y: 0, width: 240, height: 36 }}
        forceEditMode={false}
        theme={{ name: "light" } as never}
      />
    )
    await Promise.resolve()
    await Promise.resolve()
  })
  return onFinishedEditing
}

describe("SelectCell editor", () => {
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

  it("preserves pasted values that are not yet in the option catalog", () => {
    const data: SelectCell["data"] = {
      kind: "select-cell",
      value: "Todo",
      allowedValues: [{ id: "Todo", name: "Todo", color: "blue" }],
      allowCreate: false,
    }
    expect(selectRenderer.onPaste?.("Blocked", data)).toMatchObject({
      value: "Blocked",
    })
  })

  it("persists a new option before committing its value", async () => {
    const order: string[] = []
    const onCreateOption = vi.fn(async () => {
      order.push("option")
    })
    const onFinishedEditing = vi.fn(() => {
      order.push("value")
    })
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "",
      data: {
        kind: "select-cell",
        value: null,
        allowedValues: [{ id: "Todo", name: "Todo", color: "blue" }],
        allowCreate: true,
        onCreateOption,
      },
    }

    await act(async () => {
      root.render(
        <SelectEditor
          value={cell}
          onChange={vi.fn()}
          onFinishedEditing={onFinishedEditing}
          isHighlighted={false}
          target={{ x: 0, y: 0, width: 240, height: 36 }}
          forceEditMode={false}
          theme={{ name: "light" } as never}
        />
      )
      await Promise.resolve()
    })

    const input = document.body.querySelector<HTMLInputElement>("[cmdk-input]")
    await act(async () => {
      if (!input) throw new Error("Expected Select search input")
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
    ).find((item) => item.textContent?.includes('Create "Blocked"'))
    expect(create).toBeTruthy()

    await act(async () => {
      create?.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(order).toEqual(["option", "value"])
    expect(onCreateOption).toHaveBeenCalledWith([
      { id: "Todo", name: "Todo", color: "blue" },
      { id: "Blocked", name: "Blocked", color: "gray" },
    ])
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          value: "Blocked",
          allowedValues: expect.arrayContaining([
            { id: "Blocked", name: "Blocked", color: "gray" },
          ]),
        }),
      }),
      [0, 1]
    )
  })

  it("does not commit the value when persisting its option fails", async () => {
    const onFinishedEditing = vi.fn()
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "",
      data: {
        kind: "select-cell",
        value: null,
        allowedValues: [],
        allowCreate: true,
        onCreateOption: vi.fn(async () => {
          throw new Error("stale revision")
        }),
      },
    }

    await act(async () => {
      root.render(
        <SelectEditor
          value={cell}
          onChange={vi.fn()}
          onFinishedEditing={onFinishedEditing}
          isHighlighted={false}
          target={{ x: 0, y: 0, width: 240, height: 36 }}
          forceEditMode={false}
          theme={{ name: "light" } as never}
        />
      )
      await Promise.resolve()
    })
    const input = document.body.querySelector<HTMLInputElement>("[cmdk-input]")
    await act(async () => {
      if (!input) throw new Error("Expected Select search input")
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set?.call(input, "Blocked")
      input.dispatchEvent(new Event("input", { bubbles: true }))
      await Promise.resolve()
    })
    const create = Array.from(
      document.body.querySelectorAll<HTMLElement>("[cmdk-item]")
    ).find((item) => item.textContent?.includes('Create "Blocked"'))
    await act(async () => {
      create?.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onFinishedEditing).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain("Unable to create option")
  })

  it("changes an option color without requiring a rename", async () => {
    const onCreateOption = vi.fn(async () => {})
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "",
      data: {
        kind: "select-cell",
        value: null,
        allowedValues: [{ id: "Todo", name: "Todo", color: "blue" }],
        allowCreate: true,
        onCreateOption,
      },
    }

    await act(async () => {
      root.render(
        <SelectEditor
          value={cell}
          onChange={vi.fn()}
          onFinishedEditing={vi.fn()}
          isHighlighted={false}
          target={{ x: 0, y: 0, width: 240, height: 36 }}
          forceEditMode={false}
          theme={{ name: "light" } as never}
        />
      )
      await Promise.resolve()
    })

    const edit = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit option Todo"]'
    )
    await act(async () => {
      edit?.click()
      await Promise.resolve()
    })

    const orange = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>("button")
    ).find((button) => button.textContent?.trim() === "orange")
    expect(orange?.disabled).toBe(false)

    await act(async () => {
      orange?.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onCreateOption).toHaveBeenCalledWith(
      [{ id: "Todo", name: "Todo", color: "orange" }],
      undefined,
      undefined
    )
  })

  it("mounts a bounded window, retains the selection, and reveals later options on scroll", async () => {
    const onFinishedEditing = vi.fn()
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 001",
      data: {
        kind: "select-cell",
        value: "option-001",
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
    const laterOption = scrolledOptions.find(
      (option) => (optionNumber(option) ?? 0) > 25
    )
    expect(laterOption).toBeTruthy()

    const number = optionNumber(laterOption!)!
    await clickOption(optionName(number))
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ value: optionId(number) }),
      }),
      [0, 1]
    )
  })

  it("finds and selects the last option with search", async () => {
    const onFinishedEditing = vi.fn()
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "",
      data: {
        kind: "select-cell",
        value: null,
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
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          value: "option-160",
          allowedValues: expect.arrayContaining([
            { id: "option-160", name: "Option 160", color: "blue" },
          ]),
        }),
      }),
      [0, 1]
    )
  })

  it("opens and jumps to the last option without scanning the catalog", async () => {
    const { options, visited } = trackedOptions()
    await renderEditor(root, {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "",
      data: {
        kind: "select-cell",
        value: null,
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

  it("moves across the option window with End and commits with Enter", async () => {
    const onFinishedEditing = vi.fn()
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "",
      data: {
        kind: "select-cell",
        value: null,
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
    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ value: "option-160" }),
      }),
      [0, 1]
    )
  })

  it("cancels editing with Escape without committing", async () => {
    const onFinishedEditing = vi.fn()
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 001",
      data: {
        kind: "select-cell",
        value: "option-001",
        allowedValues: createLargeOptions(),
        allowCreate: false,
      },
    }

    await renderEditor(root, cell, onFinishedEditing)
    const input = searchInput()
    input.focus()
    await pressKey(input, "Escape")

    expect(onFinishedEditing).toHaveBeenCalledWith(undefined, [0, 0])
    expect(document.body.querySelector('[role="listbox"]')).toBeNull()
  })

  it("removes a selected value outside the initial window and saves the cleared value", async () => {
    const onFinishedEditing = vi.fn()
    const cell: SelectCell = {
      kind: GridCellKind.Custom,
      allowOverlay: true,
      copyData: "Option 120",
      data: {
        kind: "select-cell",
        value: "option-120",
        allowedValues: createLargeOptions(),
        allowCreate: false,
      },
    }

    await renderEditor(root, cell, onFinishedEditing)
    const remove = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Option 120"]'
    )
    expect(remove).toBeTruthy()

    await act(async () => {
      remove?.click()
      await Promise.resolve()
    })
    expect(
      document.body.querySelector('button[aria-label="Remove Option 120"]')
    ).toBeNull()

    await act(async () => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 })
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onFinishedEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ value: null }),
      }),
      [0, 1]
    )
  })
})
