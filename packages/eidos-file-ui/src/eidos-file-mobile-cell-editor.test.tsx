// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  decodeEidosFileValues,
  encodeEidosFileAttachmentPaths,
  type EidosFileFieldInfo,
} from "@eidos.space/eidos-file"
import { EidosFileUIProvider } from "./context"
import { EidosFileMobileCellEditor } from "./eidos-file-mobile-cell-editor"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true
const field: EidosFileFieldInfo = {
  id: "option",
  tableId: "table",
  tableName: "tb_items",
  tableColumnName: "status",
  name: "Status",
  type: "select",
  property: { options: [{ name: "Open", color: "blue" }] },
  storageCodec: "scalar",
  valueKind: "source",
  isHidden: false,
  isDerived: false,
  sourceTableColumnName: null,
  dependsOn: null,
}
let root: Root
let container: HTMLDivElement
beforeEach(() => {
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
async function search(value: string) {
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>(
      ".eidos-mobile-option-search"
    )!
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function click(label: string) {
  const button = Array.from(
    document.querySelectorAll<HTMLButtonElement>("button")
  ).find(
    (item) =>
      item.getAttribute("aria-label") === label || item.textContent === label
  )!
  expect(button).toBeDefined()
  await act(async () => button.click())
}
async function renderField(
  type: EidosFileFieldInfo["type"],
  value: string | number | null,
  timeZone?: string
) {
  const save = vi.fn().mockResolvedValue(undefined)
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile" timeZone={timeZone}>
        <EidosFileMobileCellEditor
          field={{ ...field, type }}
          row={{ _id: "row", status: value }}
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  return { save, close }
}
async function inputValue(label: string, value: string) {
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>(
      `input[aria-label="${label}"]`
    )!
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function renderRecordPage(
  type: "text" | "integer" | "number" | "url",
  value: string | number | null
) {
  const save = vi.fn().mockResolvedValue(undefined)
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          field={{
            ...field,
            type,
            property:
              type === "number"
                ? { format: "percent", showAs: "bar", divideBy: 1 }
                : {},
          }}
          recordTitle="North"
          row={{ _id: "id", status: value }}
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  return { save, close }
}

it("keeps invalid integer drafts visible until corrected and never saves a truncated value", async () => {
  const { save, close } = await renderRecordPage("integer", "10")
  for (const value of [
    "12.8",
    "9223372036854775808",
    "-9223372036854775809",
    "8e3",
  ]) {
    await inputValue("Status", value)
    await click("Done")
    expect(document.querySelector("input")?.value).toBe(value)
    expect(document.querySelector(".mobile-validation")?.textContent).toContain(
      "64-bit"
    )
    expect(
      document.querySelector<HTMLButtonElement>(
        ".mobile-number-actions button:last-child"
      )?.disabled
    ).toBe(true)
    expect(save).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  }
  await inputValue("Status", "-9223372036854775808")
  expect(document.querySelector(".mobile-validation")).toBeNull()
  await click("Done")
  expect(save).toHaveBeenCalledWith(-9223372036854775808n)
})

it("steps an integer draft without losing signed 64-bit precision", async () => {
  const { save } = await renderRecordPage("integer", "9007199254740993")
  await click("＋ 1")
  expect(document.querySelector("output")?.textContent).toBe("9007199254740994")
  await click("±")
  await click("Done")
  expect(save).toHaveBeenCalledWith(-9007199254740994n)
})
it("previews a formatted number without putting the percent in the stored draft", async () => {
  const { save } = await renderRecordPage("number", 0.68)
  expect(document.querySelector("output")?.textContent).toBe("68%")
  await click("＋ 1")
  expect(document.querySelector("input")?.value).toBe("1.68")
  await click("− 1")
  expect(document.querySelector("input")?.value).toBe("0.68")
  await inputValue("Status", "0.87")
  expect(
    document.querySelector<HTMLElement>(".mobile-number-track > span")?.style
      .width
  ).toBe("87%")
  await click("Done")
  expect(save).toHaveBeenCalledWith(0.87)
})
it("clears a newly typed draft even if the original value was null", async () => {
  const { save } = await renderRecordPage("url", null)
  await inputValue("Status", "https://example.org/books")
  await click("Clear value")
  expect(document.querySelector("input")?.value).toBe("")
  await click("Done")
  expect(save).not.toHaveBeenCalled()
})

it("opens the calendar directly and saves a selected day without a second picker", async () => {
  const { save, close } = await renderField("date", "2026-10-04")
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  expect(document.querySelector('input[type="date"]')).toBeNull()
  const day = Array.from(
    document.querySelectorAll<HTMLButtonElement>('button[name="day"]')
  ).find((button) => button.textContent === "5")!
  expect(day).toBeDefined()
  await act(async () => day.click())
  expect(save).not.toHaveBeenCalled()
  await click("Done")
  expect(save).toHaveBeenCalledWith("2026-10-05")
  expect(close).toHaveBeenCalledOnce()
})
it("validates dates, supports clearing, and retains failed saves for retry", async () => {
  const { save, close } = await renderField("date", "2026-10-04")
  await inputValue("Date", "2026-02-30")
  await click("Done")
  expect(save).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain("Enter a valid date.")
  await click("Clear")
  save.mockRejectedValueOnce(new Error("Offline write failed"))
  await click("Done")
  expect(close).not.toHaveBeenCalled()
  await click("Done")
  expect(save).toHaveBeenLastCalledWith(null)
  expect(close).toHaveBeenCalledOnce()
})
it("preserves timestamp precision if unchanged and rejects ambiguous local times", async () => {
  const { save, close } = await renderField(
    "datetime",
    "2026-10-04T12:30:45.123Z",
    "America/New_York"
  )
  await click("Done")
  expect(save).not.toHaveBeenCalled()
  close.mockClear()
  await inputValue("Date", "2026-11-01")
  await inputValue("Time", "01:30:00")
  await click("Done")
  expect(save).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  await inputValue("Time", "03:30:00")
  await click("Done")
  expect(save).toHaveBeenCalledWith("2026-11-01T08:30:00.000Z")
})
it("shows checkbox states directly and cancels without writing", async () => {
  const { save, close } = await renderField("checkbox", 0)
  expect(document.querySelector('[role="combobox"]')).toBeNull()
  await click("Checked")
  await click("Cancel")
  expect(save).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})
it("edits ratings through direct star choices", async () => {
  const { save } = await renderField("rating", 2)
  expect(document.querySelector("input")).toBeNull()
  await click("Rate 4")
  expect(document.querySelectorAll('[data-filled="true"]')).toHaveLength(4)
  expect(
    document.querySelector(".mobile-rating-summary")?.textContent
  ).toContain("4 / 5")
  await click("Done")
  expect(save).toHaveBeenCalledWith(4)
})
it.each([
  ["Rate 0", 0],
  ["Clear", null],
] as const)(
  "preserves the distinction between zero and empty when tapping %s",
  async (label, value) => {
    const { save } = await renderField("rating", 4)
    await click(label)
    expect(save).not.toHaveBeenCalled()
    await click("Done")
    expect(save).toHaveBeenCalledWith(value)
  }
)
it("marks the selected option once and lets the user clear it from the footer", async () => {
  const { save } = await renderField("select", "Open")
  expect(document.querySelector(".eidos-mobile-selected-options")).toBeNull()
  expect(
    document.querySelector(".eidos-mobile-option-list [aria-pressed=true]")
      ?.textContent
  ).toBe("Open")
  await click("Clear")
  await click("Done")
  expect(save).toHaveBeenCalledWith(null)
})
it.each(["text", "number", "integer", "url"] as const)(
  "focuses the %s editor on opening",
  async (type) => {
    await renderField(type, null)
    expect(document.activeElement?.tagName).toBe(
      type === "text" ? "TEXTAREA" : "INPUT"
    )
  }
)
it("keeps a failed option creation retryable and does not save a nonexistent option", async () => {
  const create = vi
    .fn()
    .mockRejectedValueOnce(new Error("Schema write failed"))
    .mockResolvedValue(undefined)
  const save = vi.fn().mockResolvedValue(undefined)
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          field={field}
          row={{ _id: "row", status: "Open" }}
          onCreateOptions={create}
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  await search("New")
  await click('Create "New"')
  expect(document.body.textContent).toContain("Schema write failed")
  expect(save).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  await click('Create "New"')
  await click("Done")
  expect(save).toHaveBeenCalledWith("New")
  expect(close).toHaveBeenCalledOnce()
})
it("rejects case-insensitive duplicate options and cancels a value change without saving", async () => {
  const create = vi.fn()
  const save = vi.fn()
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          field={field}
          row={{ _id: "row", status: null }}
          onCreateOptions={create}
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  await search(" open ")
  expect(document.body.textContent).not.toContain('Create "open"')
  await search("")
  await click("Open")
  await click("Cancel")
  expect(save).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})
it("keeps the draft open when saving fails and supports retry", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Row write failed"))
    .mockResolvedValue(undefined)
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          field={field}
          row={{ _id: "row", status: null }}
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  await click("Open")
  await click("Done")
  expect(document.body.textContent).toContain("Row write failed")
  expect(close).not.toHaveBeenCalled()
  await click("Done")
  expect(save).toHaveBeenLastCalledWith("Open")
  expect(close).toHaveBeenCalledOnce()
})

it("keeps the draft on failure and moves only after saving the current field", async () => {
  const row = { _id: "one", status: null }
  const next = { ...field, id: "city", name: "City", tableColumnName: "city" }
  const saved = { ...row, status: "Open" }
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Conflict"))
    .mockResolvedValueOnce(saved)
  const move = vi.fn()
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          field={field}
          fields={[field, next]}
          row={row}
          onMove={move}
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  await click("Open")
  await click("City")
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Conflict"
  )
  expect(move).not.toHaveBeenCalled()
  await click("City")
  expect(save).toHaveBeenLastCalledWith("Open")
  expect(move).toHaveBeenCalledWith(next, saved)
  expect(close).not.toHaveBeenCalled()
})

it("keeps the record context and cancels the page draft on Android Back", async () => {
  const save = vi.fn()
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          field={field}
          row={{ _id: "one", status: "Open" }}
          recordTitle="North"
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  expect(
    document.querySelector("[data-choice-page] .mobile-choice-context")
      ?.textContent
  ).toContain("North")
  await click("Clear value")
  expect(
    document.querySelector(
      ".eidos-mobile-option-list button[aria-pressed=true]"
    )
  ).toBeNull()
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      })
    )
  })
  expect(save).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it("commits a quick list choice once without a second confirmation", async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  const close = vi.fn()
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          quickSelect
          field={field}
          row={{ _id: "row", status: null }}
          onSave={save}
          onClose={close}
        />
      </EidosFileUIProvider>
    )
  )
  expect(document.querySelector(".eidos-mobile-option-search")).toBeNull()
  const choice = document.querySelector<HTMLButtonElement>(
    ".eidos-mobile-option-list button"
  )!
  await act(async () => {
    choice.click()
    choice.click()
  })
  expect(save).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledWith("Open")
  expect(close).toHaveBeenCalledTimes(1)
})

it("stages mixed record attachments until Done", async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  const value = encodeEidosFileAttachmentPaths([
    "assets/cover.png",
    "assets/catalog.pdf",
  ])
  await act(async () =>
    root.render(
      <EidosFileUIProvider interactionMode="mobile">
        <EidosFileMobileCellEditor
          recordTitle="North"
          field={{ ...field, type: "file", property: {} }}
          row={{ _id: "row", status: value }}
          onSave={save}
          onClose={vi.fn()}
        />
      </EidosFileUIProvider>
    )
  )
  expect(
    document.querySelectorAll("[data-attachment-page] [data-attachment-row]")
  ).toHaveLength(2)
  await click("Remove catalog.pdf")
  expect(save).not.toHaveBeenCalled()
  await click("Done")
  expect(save).toHaveBeenCalledOnce()
  expect(decodeEidosFileValues(save.mock.calls[0]![0])).toEqual(
    decodeEidosFileValues(value).slice(0, 1)
  )
})
