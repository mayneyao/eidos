import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import type { EidosFileTableSnapshot } from "@eidos.space/eidos-file"
import { EidosFileUIProvider } from "./context"
import { EidosFileFieldCreatePopover } from "./eidos-file-field-create-popover"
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
const tables = [table]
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

async function mount(
  locale: "en" | "zh" = "en",
  create = vi.fn(async () => {})
) {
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
          table={table}
          tables={tables}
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
