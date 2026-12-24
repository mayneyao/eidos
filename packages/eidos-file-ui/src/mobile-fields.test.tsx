import { EidosFileSchemaImpactRequiredError } from "./schema-impact-confirmation"
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import type {
  CreateEidosFileFieldInput,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
} from "@eidos.space/eidos-file"
import type { EidosFileEditorDataSource } from "./data-source"
import { MobileFields } from "./mobile-fields"
import { EidosFileUIProvider } from "./context"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const table: EidosFileTableSnapshot = {
  table: {
    id: "table",
    name: "Tasks",
    rawTableName: "tasks",
    position: 0,
    icon: null,
    description: null,
    createdAt: "",
    updatedAt: "",
  },
  fields: [
    {
      id: "status",
      tableId: "table",
      name: "Status",
      type: "select",
      tableName: "tasks",
      tableColumnName: "status",
      property: { options: [{ name: "Open", color: "blue" }] },
      storageCodec: "scalar",
      valueKind: "source",
      isHidden: false,
      isDerived: false,
      sourceTableColumnName: null,
      dependsOn: null,
    },
  ],
  views: [],
  rowCount: 0,
}
const view: EidosFileViewInfo = {
  id: "grid",
  tableId: "table",
  name: "Grid",
  type: "grid",
  hiddenFields: [],
  orderMap: {},
  properties: {},
  query: "{}",
  filter: null,
  sorts: [],
  position: 0,
  createdAt: "",
  updatedAt: "",
}

it("keeps the field list mounted while navigating to properties and back", async () => {
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const source = {} as EidosFileEditorDataSource
  const click = async (label: string) => {
    const button = document.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`
    )
    expect(button).not.toBeNull()
    await act(async () => {
      button!.click()
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
  }
  try {
    await act(async () => {
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            source={source}
            table={table}
            tables={[table]}
            view={view}
            onSnapshot={() => {}}
          />
        </EidosFileUIProvider>
      )
    })
    await click("Manage fields")
    const search = document.querySelector<HTMLInputElement>(
      'input[aria-label="Search fields"]'
    )!
    expect(search.closest("[hidden]")).not.toBeNull()
    const list = document.querySelector(".eidos-mobile-fields-list")!
    list.scrollTop = 160
    await click("Search fields")
    expect(list.scrollTop).toBe(0)
    list.scrollTop = 80
    expect(search.closest("[hidden]")).toBeNull()
    expect(document.activeElement).toBe(search)
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(search, "Stat")
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(list.scrollTop).toBe(0)
    await click("Edit Status properties")
    expect(
      document.querySelector('[data-eidos-file-detail-panel="field"]')
    ).not.toBeNull()
    expect(list.hasAttribute("hidden")).toBe(true)
    await click("Back")
    expect(
      document.querySelector('[data-eidos-file-detail-panel="field"]')
    ).toBeNull()
    expect(list.hasAttribute("hidden")).toBe(false)
    expect(document.querySelector('input[aria-label="Search fields"]')).toBe(
      search
    )
    expect(search.value).toBe("Stat")
    await click("Close search")
    expect(search.value).toBe("")
    expect(search.closest("[hidden]")).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

it("confirms a mobile field name before creating a column", async () => {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const addField = vi.fn().mockResolvedValue({})
  const source = { addField } as unknown as EidosFileEditorDataSource
  try {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            source={source}
            table={table}
            tables={[table]}
            view={view}
            initial={{ create: true }}
            onSnapshot={() => {}}
          />
        </EidosFileUIProvider>
      )
    )
    const types = document.querySelectorAll<HTMLButtonElement>(
      "[data-type-only] [data-eidos-file-field-type]"
    )
    expect(
      Array.from(types, (item) => item.dataset.eidosFileFieldType).slice(0, 7)
    ).toEqual([
      "text",
      "number",
      "select",
      "multi-select",
      "date",
      "relation",
      "file",
    ])
    await act(async () => types[0]!.click())
    expect(addField).not.toHaveBeenCalled()
    const form = document.querySelector(".eidos-mobile-field-create-form")!
    const name = form.querySelector("input")!
    const create = form.querySelector<HTMLButtonElement>(
      'button[type="submit"]'
    )!
    expect(name.value).toBe("Text")
    const rename = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(name, value)
        name.dispatchEvent(new Event("input", { bubbles: true }))
      })
    await rename("Status")
    expect(create.disabled).toBe(true)
    expect(form.querySelector('[role="alert"]')).not.toBeNull()
    await rename("Opening hours")
    expect(create.disabled).toBe(false)
    await act(async () => create.click())
    expect(addField).toHaveBeenCalledOnce()
    expect(addField).toHaveBeenCalledWith(
      "table",
      expect.objectContaining({ name: "Opening hours", type: "text" })
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it.each(["select", "multi-select"])(
  "stages option edits locally when creating a %s field",
  async (type) => {
    const host = document.body.appendChild(document.createElement("div"))
    const root = createRoot(host)
    const addField = vi.fn().mockResolvedValue({})
    const source = { addField } as unknown as EidosFileEditorDataSource
    const click = (selector: string) =>
      act(async () =>
        document.querySelector<HTMLButtonElement>(selector)!.click()
      )
    const nameOption = (name: string) =>
      act(async () => {
        const input = document.querySelector<HTMLInputElement>(
          ".mobile-option-page input"
        )!
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, name)
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
    try {
      await act(async () =>
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <MobileFields
              source={source}
              table={table}
              tables={[table]}
              view={view}
              initial={{ create: true }}
              onSnapshot={() => {}}
            />
          </EidosFileUIProvider>
        )
      )
      await click(`[data-eidos-file-field-type="${type}"]`)
      await click(".mobile-option-add")
      expect(
        document.querySelectorAll("body > [data-mobile-property-route]")
      ).toHaveLength(1)
      await nameOption("Planned")
      await click(
        ".mobile-option-page .mobile-property-colors button:nth-child(6)"
      )
      await click(".mobile-option-page .mobile-cell-confirm")
      expect(
        document.querySelector("body > [data-mobile-property-route]")
      ).toBeNull()
      await click(".mobile-option-edit")
      await nameOption("Scheduled")
      await click(".mobile-option-page .mobile-cell-confirm")
      await click(".mobile-option-add")
      await nameOption("Scheduled")
      expect(
        document.querySelector<HTMLButtonElement>(
          ".mobile-option-page .mobile-cell-confirm"
        )!.disabled
      ).toBe(true)
      const optionName = document.querySelector(".mobile-option-page input")!
      const warning = document.querySelector(".mobile-option-page .mobile-validation")!
      expect(optionName.getAttribute("aria-describedby")).toBe(warning.id)
      expect(warning.textContent).toBe("Option values must be unique.")
      await nameOption("Remove me")
      expect(optionName.hasAttribute("aria-describedby")).toBe(false)
      expect(warning.isConnected).toBe(false)
      await click(".mobile-option-page .mobile-cell-confirm")
      await click('[aria-label="Edit option Remove me"]')
      await click(".mobile-option-delete")
      expect(document.querySelector(".mobile-option-page p")?.textContent).toBe(
        "Delete “Remove me”?"
      )
      await click(".mobile-option-page [data-delete]")
      expect(addField).not.toHaveBeenCalled()
      await click('.eidos-mobile-field-create-form button[type="submit"]')
      expect(addField).toHaveBeenCalledOnce()
      expect(addField.mock.calls[0]?.[1]).toMatchObject({
        type,
        property: {
          options: [{ name: "Scheduled", value: "Scheduled", color: "orange" }],
        },
        ...(type === "multi-select" ? { storageCodec: "json_array" } : {}),
      })
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  }
)

it("only creates an unsaved grid on the first layout edit and reuses it before the host updates", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const snapshot = { tables: [{ ...table, views: [view] }] }
  const createView = vi.fn().mockResolvedValue(snapshot)
  const updateView = vi.fn().mockResolvedValue(snapshot)
  const source = {
    createView,
    updateView,
  } as unknown as EidosFileEditorDataSource
  const click = (label: string) =>
    act(async () => {
      document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click()
      await new Promise((resolve) => setTimeout(resolve, 32))
    })
  try {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            table={table}
            tables={[table]}
            source={source}
            onSnapshot={() => {}}
          />
        </EidosFileUIProvider>
      )
    )
    await click("Manage fields")
    await click("Edit Status properties")
    await click("Back")
    expect(createView).not.toHaveBeenCalled()
    await click("Show Status")
    expect(createView).toHaveBeenCalledWith(
      "table",
      expect.objectContaining({ type: "grid", hiddenFields: ["status"] })
    )
    await click("Show Status")
    expect(createView).toHaveBeenCalledTimes(1)
    expect(updateView).toHaveBeenCalledWith(
      "grid",
      expect.objectContaining({ hiddenFields: [] })
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("keeps invalid formula drafts local and inserts quoted field names at the caret", async () => {
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  const updateField = vi.fn().mockResolvedValue({})
  const source = { updateField } as unknown as EidosFileEditorDataSource
  const sample: EidosFileTableSnapshot = {
    ...table,
    fields: [
      {
        ...table.fields[0]!,
        id: "score",
        name: 'Score "A"',
        tableColumnName: "score",
        type: "number",
        property: {},
      },
      {
        ...table.fields[0]!,
        id: "weighted",
        name: "Weighted",
        type: "formula",
        tableColumnName: "weighted",
        valueKind: "derived",
        isDerived: true,
        property: { formula: "1 + 1", displayType: "number" },
      },
    ],
  }
  try {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            source={source}
            table={sample}
            tables={[sample]}
            view={view}
            initial={{ fieldId: "weighted" }}
            onSnapshot={() => {}}
          />
        </EidosFileUIProvider>
      )
    )
    const input = document.querySelector<HTMLTextAreaElement>(
      ".mobile-inline-formula textarea"
    )!
    const save = document.querySelector<HTMLButtonElement>(
      ".mobile-property-page .mobile-cell-confirm"
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "1 + ")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(save.disabled).toBe(true)
    expect(updateField).not.toHaveBeenCalled()
    input.setSelectionRange(4, 4)
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(".mobile-formula-keys button")!
        .click()
    )
    expect(input.value).toBe('1 + "Score ""A"""')
    expect(save.disabled).toBe(false)
    await act(async () => {
      save.click()
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    expect(updateField).toHaveBeenCalledWith("table", "weighted", {
      property: { formula: '1 + "Score ""A"""', displayType: "number" },
    })
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

it("stages system visibility without changing field definitions or other view settings", async () => {
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  const updateView = vi.fn().mockResolvedValue({})
  const updateField = vi.fn()
  const source = {
    updateView,
    updateField,
  } as unknown as EidosFileEditorDataSource
  const onSnapshot = vi.fn()
  const systemTable: EidosFileTableSnapshot = {
    ...table,
    fields: [
      {
        ...table.fields[0]!,
        id: "created",
        name: "_created_at",
        type: "created-time",
        tableColumnName: "_created_at",
        valueKind: "system",
        systemRole: "created-time",
        isHidden: true,
      },
    ],
  }
  const click = async (selector: string) =>
    act(async () => {
      document.querySelector<HTMLButtonElement>(selector)!.click()
      await new Promise((resolve) => setTimeout(resolve, 35))
    })
  try {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            source={source}
            table={systemTable}
            tables={[systemTable]}
            view={{
              ...view,
              properties: { visibleSystemFields: ["id"], rowHeight: 36 },
            }}
            onSnapshot={onSnapshot}
          />
        </EidosFileUIProvider>
      )
    )
    await click('button[aria-label="Manage fields"]')
    await click('button[data-eidos-file-system-field="created"]')
    expect(document.querySelector("[data-system-properties] input")).toBeNull()
    await click(".mobile-system-switch[aria-checked=false]")
    expect(updateView).not.toHaveBeenCalled()
    await click(".mobile-property-page .mobile-cell-confirm")
    expect(updateView).toHaveBeenCalledWith("grid", {
      properties: { rowHeight: 36, visibleSystemFields: ["id", "created"] },
    })
    expect(updateField).not.toHaveBeenCalled()
    expect(onSnapshot).toHaveBeenCalledOnce()
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

it("keeps option renames local and sends the original value only on save", async () => {
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const review = (rows: string) =>
    new EidosFileSchemaImpactRequiredError({
      classification: "explicit-lossy",
      affectedRows: rows,
      dependencyCount: "0",
      warnings: [],
      warningsTruncated: false,
      valueChanges: [],
      valueChangesTruncated: false,
    })
  const updateField = vi
    .fn()
    .mockRejectedValueOnce(review("2"))
    .mockRejectedValueOnce(review("3"))
    .mockResolvedValue({})
  const source = { updateField } as unknown as EidosFileEditorDataSource
  const rename = async (name: string) => {
    await act(async () =>
      document.querySelector<HTMLButtonElement>(".mobile-option-edit")!.click()
    )
    const input = document.querySelector<HTMLInputElement>(
      ".mobile-option-page input"
    )!
    await act(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, name)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          ".mobile-option-page .mobile-cell-confirm"
        )!
        .click()
    )
  }
  try {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            source={source}
            table={table}
            tables={[table]}
            view={view}
            initial={{ fieldId: "status" }}
            onSnapshot={() => {}}
          />
        </EidosFileUIProvider>
      )
    )
    await rename("Started")
    await rename("Active")
    expect(updateField).not.toHaveBeenCalled()
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          ".mobile-property-page .mobile-cell-confirm"
        )!
        .click()
      await new Promise((resolve) => setTimeout(resolve, 45))
    })
    expect(updateField.mock.calls[0]![2]).not.toHaveProperty("confirmLossy")
    const approve = async () => {
      await act(async () => {
        document
          .querySelector<HTMLButtonElement>(
            ".mobile-option-impact .mobile-cell-confirm"
          )!
          .click()
        await new Promise((resolve) => setTimeout(resolve, 45))
      })
    }
    const impact = () =>
      document.querySelector(".mobile-option-impact")?.textContent
    expect(impact()).toContain("2")
    await approve()
    expect(impact()).toContain("3")
    await approve()
    expect(impact()).toBeUndefined()
    expect(updateField).toHaveBeenLastCalledWith(
      "table",
      "status",
      expect.objectContaining({
        confirmLossy: true,
        optionValueChanges: [{ from: "Open", to: "Active" }],
      })
    )
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

it("returns from Formula editing to the same new field", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  const scrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView"
  )
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const addField = vi.fn(
    async (_tableId: string, _field: CreateEidosFileFieldInput) => ({})
  )
  const source = { addField } as unknown as EidosFileEditorDataSource
  const click = async (button: Element | null | undefined) => {
    expect(button).toBeTruthy()
    await act(async () => (button as HTMLElement).click())
  }
  const activeForm = () =>
    [...document.querySelectorAll("form")].find(
      (form) => !form.closest("[hidden]")
    )
  const button = (text: string, scope: ParentNode = document) =>
    [...scope.querySelectorAll("button")].find(
      (item) => item.textContent?.trim() === text && !item.closest("[hidden]")
    )
  const setText = async (
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string
  ) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(input),
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  try {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            source={source}
            table={table}
            tables={[table]}
            view={view}
            initial={{ create: true }}
            onSnapshot={() => {}}
          />
        </EidosFileUIProvider>
      )
    )
    expect(document.querySelector(".eidos-field-create-name-input")).toBeNull()
    await click(
      document.querySelector('[data-eidos-file-field-type="formula"]')
    )
    const expression = () =>
      document.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Formula expression"]'
      )!
    await setText(expression(), "1 +")
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      )
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    const original = activeForm()!
    expect(original.querySelector("input")?.value).toBe("Formula")
    await setText(
      original.querySelector<HTMLInputElement>("input")!,
      "Computed"
    )
    expect(button("Create field", original)?.disabled).toBe(true)
    expect(addField).not.toHaveBeenCalled()
    await click(button("Edit formula", original))
    expect(expression().value).toBe("1 +")
    await setText(expression(), '"Status"')
    const status = document.querySelector<HTMLElement>(
      "[data-eidos-file-formula-status]"
    )
    expect(
      status?.dataset.eidosFileFormulaStatus,
      status?.textContent ?? ""
    ).toBe("valid")
    await click(button("Done"))
    expect(activeForm()).toBe(original)
    expect(button("Create field", original)?.disabled).toBe(false)
    await click(button("Create field", original))
    expect(addField).toHaveBeenCalledOnce()
    expect(addField.mock.calls[0]?.[1]).toMatchObject({
      name: "Computed",
      type: "formula",
      property: { formula: '"Status"' },
    })
  } finally {
    await act(async () => root.unmount())
    container.remove()
    if (scrollIntoView)
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollIntoView",
        scrollIntoView
      )
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
    vi.unstubAllGlobals()
  }
})

it.each([
  { nullable: false, value: 0, label: "Unchecked", icon: "square" },
  { nullable: true, value: 1, label: "Checked", icon: "square-check" },
  { nullable: true, value: null, label: "Empty", icon: "minus" },
])(
  "previews checkbox $label and its allowed choices",
  async ({ nullable, value, label, icon }) => {
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    const source = {
      getPage: vi.fn().mockResolvedValue({ rows: [{ status: value }] }),
    } as unknown as EidosFileEditorDataSource
    const sample: EidosFileTableSnapshot = {
      ...table,
      rowCount: 1,
      fields: [{ ...table.fields[0]!, type: "checkbox", nullable }],
    }
    try {
      await act(async () =>
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <MobileFields
              source={source}
              table={sample}
              tables={[sample]}
              view={view}
              initial={{ fieldId: "status" }}
              onSnapshot={() => {}}
            />
          </EidosFileUIProvider>
        )
      )
      const preview = document.querySelector(".mobile-checkbox-preview")
      expect(preview?.textContent).toBe(label)
      expect(preview?.querySelector(`.lucide-${icon}`)).toBeTruthy()
      const info = document.querySelector(".mobile-property-info")
      expect(info?.textContent?.includes("Empty")).toBe(nullable)
      expect(document.querySelector(".mobile-property-hint") !== null).toBe(
        nullable
      )
    } finally {
      act(() => root.unmount())
      container.remove()
    }
  }
)

it("previews the number format and saves the name and property together after retry", async () => {
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const updateField = vi
    .fn()
    .mockRejectedValueOnce(new Error("Conflict"))
    .mockResolvedValueOnce({})
  const getPage = vi.fn().mockResolvedValue({ rows: [{ status: 0.68 }] })
  const source = {
    updateField,
    getPage,
  } as unknown as EidosFileEditorDataSource
  const numeric: EidosFileTableSnapshot = {
    ...table,
    rowCount: 1,
    fields: [
      {
        ...table.fields[0]!,
        type: "number",
        property: { format: "number", showAs: "bar", divideBy: 1 },
      },
    ],
  }
  const click = async (selector: string) => {
    await act(async () => {
      document.querySelector<HTMLButtonElement>(selector)!.click()
    })
  }
  try {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileFields
            source={source}
            table={numeric}
            tables={[numeric]}
            view={view}
            initial={{ fieldId: "status" }}
            onSnapshot={() => {}}
          />
        </EidosFileUIProvider>
      )
    )
    await click(".mobile-property-setting button:nth-child(2)")
    const input = document.querySelector<HTMLInputElement>(
      ".mobile-property-page input"
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "Progress")
      input.dispatchEvent(new Event("input", { bubbles: true }))
      input.blur()
    })
    expect(
      document.querySelector(".mobile-property-preview output")?.textContent
    ).toBe("68%")
    expect(updateField).not.toHaveBeenCalled()
    await click(".mobile-property-page .mobile-cell-confirm")
    await vi.waitFor(async () => {
      await act(
        async () =>
          new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      )
      expect(
        document.querySelector(".mobile-property-page [role=alert]")
          ?.textContent
      ).toBe("Conflict")
    })
    expect(input.value).toBe("Progress")
    await click(".mobile-property-page .mobile-cell-confirm")
    await vi.waitFor(async () => {
      await act(
        async () =>
          new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      )
      expect(document.querySelector(".mobile-property-page")).toBeNull()
    })
    expect(updateField).toHaveBeenCalledTimes(2)
    expect(updateField).toHaveBeenLastCalledWith("table", "status", {
      name: "Progress",
      property: expect.objectContaining({ format: "percent", showAs: "bar" }),
    })
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
