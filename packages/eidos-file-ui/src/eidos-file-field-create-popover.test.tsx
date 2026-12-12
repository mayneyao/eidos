import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import type { EidosFileTableSnapshot } from "@eidos.space/eidos-file"
import { EidosFileUIProvider } from "./context"
import {
  EidosFileFieldCreatePicker,
  EidosFileFieldCreatePopover,
} from "./eidos-file-field-create-popover"
import type { EidosFileFormulaInputProps } from "./eidos-file-formula-input"

vi.mock("./eidos-file-formula-input", () => ({
  EidosFileFormulaInput: ({ value, onChange }: EidosFileFormulaInputProps) => (
    <textarea
      aria-label="Formula expression"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  ),
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const table: EidosFileTableSnapshot = {
  table: {
    id: "records",
    name: "Records",
    rawTableName: "tb_records",
    position: 0,
    icon: null,
    description: null,
    createdAt: "2026-11-16T00:00:00Z",
    updatedAt: "2026-11-16T00:00:00Z",
  },
  fields: [],
  views: [],
  rowCount: 0,
}
let root: Root
let host: HTMLDivElement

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
    value() {},
  })
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it("keeps the compact field name input free of focus chrome", async () => {
  await act(async () =>
    root.render(
      <EidosFileUIProvider locale="en">
        <EidosFileFieldCreatePicker
          name=""
          setName={vi.fn()}
          busy={false}
          error={null}
          onChoose={vi.fn()}
        />
      </EidosFileUIProvider>
    )
  )
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="Name"]'
  )
  expect(input?.classList.contains("eidos-field-create-name-input")).toBe(true)
  await act(async () => input?.focus())
  expect(document.activeElement).toBe(input)
})

async function mount(
  locale: "en" | "zh" = "en",
  create = vi.fn(async () => {}),
  names: string[] = []
) {
  const current: EidosFileTableSnapshot = {
    ...table,
    fields: names.map((name, index) => ({
      id: `field-${index}`,
      name,
      type: "text",
      tableId: table.table.id,
      tableName: table.table.rawTableName,
      tableColumnName: `column_${index}`,
      property: null,
      storageCodec: "scalar",
      valueKind: "source",
      isHidden: true,
      isDerived: false,
      sourceTableColumnName: null,
      dependsOn: null,
    })),
  }
  function Form() {
    const [open, setOpen] = useState(true)
    return (
      <EidosFileUIProvider locale={locale}>
        <button data-reopen onClick={() => setOpen(true)}>
          Reopen
        </button>
        <EidosFileFieldCreatePopover
          open={open}
          onOpenChange={setOpen}
          table={current}
          tables={[current]}
          onCreate={create}
        />
      </EidosFileUIProvider>
    )
  }
  await act(async () => root.render(<Form />))
  return create
}
const nameInput = () =>
  document.body.querySelector<HTMLInputElement>(
    "form input, input[placeholder]"
  )!
async function enterName(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(nameInput(), value)
    nameInput().dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function choose(type: string) {
  await act(async () =>
    document.body
      .querySelector<HTMLElement>(`[data-eidos-file-field-type="${type}"]`)!
      .click()
  )
}
async function submit() {
  await act(async () =>
    document.body
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  )
}

it("keeps the new Formula draft when the host republishes the same tables", async () => {
  const onCreate = vi.fn(async () => {})
  const render = (snapshot: EidosFileTableSnapshot) =>
    act(async () =>
      root.render(
        <EidosFileFieldCreatePopover
          open
          embedded
          table={snapshot}
          tables={[snapshot]}
          onOpenChange={vi.fn()}
          onCreate={onCreate}
        />
      )
    )
  await render(table)
  await choose("formula")
  await enterName("Calculated total")
  const expression = document.querySelector<HTMLTextAreaElement>(
    '[aria-label="Formula expression"]'
  )!
  const formula = "'ready'"
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(expression, formula)
    expression.dispatchEvent(new Event("input", { bubbles: true }))
  })

  await render({ ...table, fields: [...table.fields] })
  expect(nameInput().value).toBe("Calculated total")
  expect(document.querySelector('[aria-label="Formula expression"]')).toBe(
    expression
  )
  expect(expression.value).toBe(formula)
  await submit()
  expect(onCreate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: "Calculated total",
      type: "formula",
      property: { formula, displayType: "text" },
    })
  )
})

it.each([
  ["en", "Checkbox"],
  ["zh", "复选框"],
] as const)(
  "creates with the %s type label when the name is blank",
  async (locale, name) => {
    const create = await mount(locale)
    await enterName("   ")
    await choose("checkbox")
    expect(create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name, type: "checkbox" })
    )
  }
)

it("uses a short Lookup name before configuring the field", async () => {
  await mount()
  await choose("lookup")
  expect(nameInput().value).toBe("Lookup")
  expect(document.body.textContent).toContain(
    "Add a Relation field before creating a Lookup."
  )
})

it("keeps only manual names when returning to the field type picker", async () => {
  const create = await mount()
  const back = () =>
    act(async () =>
      document.body
        .querySelector<HTMLButtonElement>(".eidos-settings-back")!
        .click()
    )
  await choose("relation")
  await back()
  expect(nameInput().value).toBe("")
  await enterName("Project")
  await choose("relation")
  expect(nameInput().value).toBe("Project")
  await enterName("Customer")
  await back()
  expect(nameInput().value).toBe("Customer")
  await choose("lookup")
  expect(nameInput().value).toBe("Customer")
  expect(create).not.toHaveBeenCalled()
})

it("uses compact setting rows for field creation configuration", async () => {
  await mount()
  await choose("relation")

  const rowNames = Array.from(
    document.body.querySelectorAll<HTMLElement>(
      "[data-eidos-file-field-create-row]"
    )
  ).map((row) => row.dataset.eidosFileFieldCreateRow)
  expect(rowNames).toEqual(expect.arrayContaining(["name", "type"]))
  const typeTrigger = document.body.querySelector<HTMLElement>(
    "[data-eidos-file-field-type-trigger]"
  )
  expect(typeTrigger?.classList.contains("w-fit")).toBe(true)
  expect(typeTrigger?.classList.contains("flex-none")).toBe(true)
  expect(typeTrigger?.classList.contains("w-full")).toBe(false)
  expect(
    typeTrigger?.classList.contains("eidos-field-property-select-trigger")
  ).toBe(true)

  await enterName("Related records")
  const tableRow = document.body.querySelector(
    '[data-eidos-file-field-create-row="relation-table"]'
  )
  const multipleRow = document.body.querySelector(
    '[data-eidos-file-field-create-row="relation-multiple"]'
  )
  expect(tableRow).not.toBeNull()
  expect(multipleRow).not.toBeNull()
  expect(
    tableRow?.querySelector(".eidos-field-property-select-trigger")
  ).not.toBeNull()
  expect(multipleRow?.querySelector('button[role="switch"]')).not.toBeNull()
})

it("keeps a manual name after a failed create and closes on retry", async () => {
  const create = vi
    .fn(async () => {})
    .mockRejectedValueOnce(new Error("Name in use"))
  await mount("en", create)
  await enterName("Due")
  await choose("date")
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Name in use"
  )
  expect(nameInput().value).toBe("Due")
  await enterName("Due date")
  await choose("date")
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "Due date", type: "date" })
  )
  expect(nameInput()).toBeNull()
})

it.each([
  ["en", "formula", ["FORMULA", "Formula 2", "Formula 4"], "Formula 3"],
  ["zh", "formula", ["公式"], "公式 2"],
  ["en", "lookup", ["Lookup"], "Lookup 2"],
] as const)(
  "suggests a free %s %s name even when existing fields are hidden",
  async (locale, type, names, expected) => {
    await mount(locale, undefined, [...names])
    await choose(type)
    expect(nameInput().value).toBe(expected)
  }
)

it("blocks a manual duplicate even on form submission and keeps the expression on rename", async () => {
  const create = await mount("en", undefined, ["Formula"])
  await choose("formula")
  const expression = document.querySelector<HTMLTextAreaElement>(
    '[aria-label="Formula expression"]'
  )!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!.call(expression, "'ready'")
    expression.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await enterName(" fOrMuLa ")
  expect(nameInput().getAttribute("aria-invalid")).toBe("true")
  expect(
    document.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled
  ).toBe(true)
  await submit()
  expect(create).not.toHaveBeenCalled()
  await enterName("Total")
  expect(expression.value).toBe("'ready'")
  expect(document.querySelector('[role="alert"]')).toBeNull()
  await submit()
  expect(create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: "Total",
      type: "formula",
      property: { formula: "'ready'", displayType: "text" },
    })
  )
})

it("numbers quick-create defaults and never silently changes a typed duplicate", async () => {
  const create = await mount("en", undefined, ["Text", "TEXT 2"])
  await enterName("text")
  await choose("text")
  expect(create).not.toHaveBeenCalled()
  await enterName("")
  await choose("text")
  expect(create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: "text", name: "Text 3" })
  )
})

it("handles a late SQLite name conflict without exposing the IPC error", async () => {
  const create = vi
    .fn(async () => {})
    .mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'eidos-lite:runtime-call': Error: UNIQUE constraint failed: eidos__fields.table_id, eidos__fields.name"
      )
    )
  await mount("zh", create)
  await enterName("金额")
  await choose("number")
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "同名字段"
  )
  await enterName("实付金额")
  expect(document.querySelector('[role="alert"]')).toBeNull()
  await choose("number")
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "实付金额" })
  )
})
