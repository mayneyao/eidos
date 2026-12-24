import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import type {
  EidosFileFieldInfo,
  EidosFileFilterGroup,
} from "@eidos.space/eidos-file"

import { EidosFileUIProvider } from "./context"
import type { EidosFileEditorDataSource } from "./data-source"
import {
  EidosFileFieldFilterEditor,
  MobileColumnCondition,
  EidosFileFilterPopover,
  EidosFileQueryToolbar,
  EidosFileSortPopover,
} from "./eidos-file-query-toolbar"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
)

const fields: EidosFileFieldInfo[] = [
  {
    id: "0198c72d-82b5-7000-8000-000000000001",
    tableId: "0198c72d-82b5-7000-8000-000000000010",
    name: "Title",
    type: "text",
    isRecordLabel: true,
    tableName: "tb_tasks",
    tableColumnName: "title",
    property: null,
    storageCodec: "scalar",
    valueKind: "source",
    isHidden: false,
    isDerived: false,
    sourceTableColumnName: null,
    dependsOn: null,
  },
  {
    id: "0198c72d-82b5-7000-8000-000000000002",
    tableId: "0198c72d-82b5-7000-8000-000000000010",
    name: "Priority",
    type: "number",
    tableName: "tb_tasks",
    tableColumnName: "priority",
    property: null,
    storageCodec: "scalar",
    valueKind: "source",
    isHidden: false,
    isDerived: false,
    sourceTableColumnName: null,
    dependsOn: null,
  },
  {
    id: "0198c72d-82b5-7000-8000-000000000003",
    tableId: "0198c72d-82b5-7000-8000-000000000010",
    name: "Total",
    type: "formula",
    tableName: "tb_tasks",
    tableColumnName: "total",
    property: { formula: '"Priority" * 2', displayType: "number" },
    storageCodec: "scalar",
    valueKind: "derived",
    isHidden: false,
    isDerived: true,
    sourceTableColumnName: null,
    dependsOn: ["0198c72d-82b5-7000-8000-000000000002"],
  },
  {
    id: "0198c72d-82b5-7000-8000-000000000004",
    tableId: "0198c72d-82b5-7000-8000-000000000010",
    name: "Created time",
    type: "created-time",
    tableName: "tb_tasks",
    tableColumnName: "_created_time",
    property: null,
    storageCodec: "scalar",
    valueKind: "system",
    isHidden: true,
    isDerived: false,
    sourceTableColumnName: null,
    dependsOn: null,
  },
]

function button(label: string) {
  return Array.from(document.body.querySelectorAll("button"))
    .filter((candidate) => candidate.textContent?.trim() === label)
    .at(-1)
}

async function keyboardReorderSort(
  sortId: string,
  direction: "ArrowDown" | "ArrowUp"
) {
  const row = document.body.querySelector<HTMLElement>(
    `[data-eidos-file-sortable-sort="${sortId}"]`
  )
  const handle = row?.querySelector<HTMLButtonElement>("button")
  Array.from(
    document.body.querySelectorAll<HTMLElement>(
      "[data-eidos-file-sortable-sort]"
    )
  ).forEach((item, index) => {
    item.getBoundingClientRect = () => new DOMRect(0, index * 32, 320, 28)
  })
  await act(async () => {
    handle?.focus()
    handle?.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        code: "Space",
        key: " ",
      })
    )
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        code: direction,
        key: direction,
      })
    )
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        code: "Space",
        key: " ",
      })
    )
    await new Promise((resolve) => window.setTimeout(resolve, 0))
  })
}

describe("shared EidosFileQueryToolbar", () => {
  let container: HTMLDivElement
  let root: Root
  const onSearchChange = vi.fn()
  const onNavigateSearch = vi.fn()
  const onFilterChange = vi.fn()
  const onSortsChange = vi.fn()

  beforeEach(() => {
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
    onSearchChange.mockReset()
    onNavigateSearch.mockReset()
    onFilterChange.mockReset()
    onSortsChange.mockReset()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => {
      root.render(
        <EidosFileUIProvider calendarPeriodTimeZoneData={["2026f"]}>
          <EidosFileQueryToolbar
            fields={fields}
            filter={null}
            sorts={[]}
            search=""
            onSearchChange={onSearchChange}
            onFilterChange={onFilterChange}
            onSortsChange={onSortsChange}
          />
        </EidosFileUIProvider>
      )
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("expands search inline", () => {
    act(() => button("Search")?.click())
    const input = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="Search rows"]'
    )
    expect(input).not.toBeNull()
    act(() => {
      if (!input) return
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set
      setter?.call(input, "roadmap")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(onSearchChange).toHaveBeenCalledWith("roadmap")
  })

  it("edits a Checkbox condition directly in the common Filter popover", async () => {
    const checkbox: EidosFileFieldInfo = {
      ...fields[0],
      type: "checkbox",
      nullable: true,
    }
    act(() =>
      root.render(
        <EidosFileQueryToolbar
          fields={[checkbox]}
          filter={null}
          sorts={[]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    )
    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    expect(
      document.body.querySelector('[aria-label="Filter operator"]')
    ).toBeNull()
    const condition = document.body.querySelector<HTMLElement>(
      '[aria-label="Checkbox condition"]'
    )
    await act(async () => condition?.click())
    expect(
      Array.from(document.querySelectorAll('[role="option"]')).map((option) =>
        option.textContent?.trim()
      )
    ).toEqual(["Checked", "Unchecked"])
    const unchecked = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Unchecked")!
    await act(async () => unchecked.click())
    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        { type: "rule", field: checkbox.id, operator: "equals", value: false },
      ],
    })
  })

  it("keeps search available while persisted query mutations are disabled", () => {
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={fields}
          filter={null}
          sorts={[]}
          search=""
          mutationsDisabled
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })

    expect(button("Search")?.disabled).toBe(false)
    expect(button("Filter")?.disabled).toBe(true)
    expect(button("Sort")?.disabled).toBe(true)
  })

  it("opens and refocuses search when the host advances its focus token", () => {
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={fields}
          filter={null}
          sorts={[]}
          search=""
          focusSearchToken={1}
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })
    const input = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="Search rows"]'
    )
    expect(document.activeElement).toBe(input)

    const outside = document.createElement("button")
    document.body.appendChild(outside)
    outside.focus()
    expect(document.activeElement).toBe(outside)

    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={fields}
          filter={null}
          sorts={[]}
          search=""
          focusSearchToken={2}
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })
    expect(document.activeElement).toBe(input)
    outside.remove()
  })

  it("navigates filtered row results without leaving the search input", () => {
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={fields}
          filter={null}
          sorts={[]}
          search="roadmap"
          searchResultCount={3}
          searchResultIndex={1}
          onSearchChange={onSearchChange}
          onNavigateSearch={onNavigateSearch}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })

    expect(document.body.textContent).toContain("2 of 3")
    const input = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="Search rows"]'
    )
    const next = document.body.querySelector<HTMLButtonElement>(
      '[aria-label="Next search result"]'
    )
    const previous = document.body.querySelector<HTMLButtonElement>(
      '[aria-label="Previous search result"]'
    )
    act(() => next?.click())
    act(() => previous?.click())
    act(() =>
      input?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    )
    act(() =>
      input?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          shiftKey: true,
          bubbles: true,
        })
      )
    )

    expect(onNavigateSearch.mock.calls.map(([direction]) => direction)).toEqual(
      ["next", "previous", "next", "previous"]
    )
    expect(document.activeElement).toBe(input)
  })

  it("builds filter state in an anchored popover", async () => {
    await act(async () => button("Filter")?.click())
    expect(
      Array.from(document.querySelectorAll("[cmdk-item]")).some(
        (item) => item.textContent?.trim() === "Add group"
      )
    ).toBe(true)
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    expect(button("Apply")).toBeUndefined()
    expect(onFilterChange).not.toHaveBeenCalled()
    const valueInput = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Value"]'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(valueInput, "Task")
      valueInput.dispatchEvent(new Event("input", { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 180))
    })
    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        {
          type: "rule",
          field: fields[0].id,
          operator: "equals",
          value: "Task",
        },
      ],
    })
  })

  it("keeps Add group outside the scrolling search results and reachable from the keyboard", async () => {
    await act(async () => button("Filter")?.click())
    const list = document.querySelector<HTMLElement>("[cmdk-list]")!
    const results = list.querySelector("[data-eidos-filter-fields]")!
    const action = list.querySelector('[data-value="add-filter-group"]')!
    expect(results.contains(action)).toBe(false)
    const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "Priority")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(results.textContent).toContain("Priority")
    expect(results.textContent).not.toContain("Title")
    expect(action.closest("[hidden]")).toBeNull()
    const press = async (key: string) => {
      await act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true })
        )
      })
    }
    await press("End")
    expect(action.getAttribute("aria-selected")).toBe("true")
    await press("Enter")
    expect(document.querySelector('[aria-label="Back"]')).toBeTruthy()
    expect(document.querySelector('[data-value="add-filter-group"]')).toBeNull()
    expect(onFilterChange).not.toHaveBeenCalled()
  })

  it("keeps an incomplete filter group local until it has a value", async () => {
    await act(async () => button("Filter")?.click())
    await act(async () =>
      Array.from(document.querySelectorAll<HTMLElement>("[cmdk-item]"))
        .find((item) => item.textContent?.trim() === "Add group")
        ?.click()
    )
    expect(document.querySelectorAll(".eidos-filter-group")).toHaveLength(1)
    const back = document.querySelector<HTMLButtonElement>(
      '[aria-label="Back"]'
    )
    expect(back).toBeTruthy()
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    expect(onFilterChange).not.toHaveBeenCalled()
  })

  it("does not persist a new Created time filter before choosing a date", async () => {
    await act(async () => button("Filter")?.click())
    await act(async () =>
      Array.from(document.body.querySelectorAll<HTMLElement>("[cmdk-item]"))
        .find((item) => item.textContent?.trim() === "Created at")
        ?.click()
    )
    expect(onFilterChange).not.toHaveBeenCalled()

    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="Filter operator"]')
        ?.click()
    )
    await act(async () =>
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
        .find((option) => option.textContent?.trim() === "is empty")
        ?.click()
    )
    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        {
          type: "rule",
          field: fields[3].id,
          operator: "is-empty",
          value: undefined,
        },
      ],
    })
  })

  it("offers derived formula and lookup-style fields to the filter UI", async () => {
    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const fieldSelect =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[0]
    await act(async () => fieldSelect?.click())
    expect(
      Array.from(document.body.querySelectorAll('[role="option"]')).some(
        (option) => option.textContent?.trim() === "Total"
      )
    ).toBe(true)
  })

  it("uses Runtime field capabilities for Relation filters and sort choices", async () => {
    const relation: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000006",
      name: "Owner",
      type: "relation",
      tableColumnName: "owner",
      property: {
        direction: "forward",
        targetTableId: "0198c72d-82b5-7000-8000-000000000020",
        cardinality: "one",
      },
      storageCodec: "relation",
      valueKind: "relation",
      isRecordLabel: false,
    }
    const signals: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000007",
      name: "Signals",
      type: "multi-select",
      tableColumnName: "signals",
      property: { options: [] },
      storageCodec: "json_array",
      isRecordLabel: false,
    }
    const files: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000008",
      name: "Files",
      type: "file",
      tableColumnName: "files",
      storageCodec: "json_array",
      isRecordLabel: false,
    }
    const owners: EidosFileFieldInfo = {
      ...fields[2],
      id: "0198c72d-82b5-7000-8000-000000000009",
      name: "Owners",
      type: "lookup",
      tableColumnName: "owners",
      property: {
        aggregate: "values",
        displayType: "row-id",
        valueType: { kind: "list", element: "row-id" },
      },
      storageCodec: "json_array",
      isRecordLabel: false,
    }
    const capabilityFields = [...fields, relation, signals, files, owners]
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={capabilityFields}
          filter={null}
          sorts={[]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })

    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const filterField =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[0]
    await act(async () => filterField?.click())
    const filterOptions = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).map((option) => option.textContent?.trim())
    expect(filterOptions).toEqual(
      expect.arrayContaining(["Owner", "Signals", "Files", "Owners"])
    )
    const owner = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Owner")
    await act(async () => owner?.click())
    const operator =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[1]
    await act(async () => operator?.click())
    expect(
      Array.from(document.body.querySelectorAll('[role="option"]')).map(
        (option) => option.textContent?.trim()
      )
    ).toEqual(expect.arrayContaining(["has any of", "has all of"]))

    await act(async () => button("Sort")?.click())
    await act(async () => button("Add sort")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const sortField = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')
    ).at(-2)
    await act(async () => sortField?.click())
    const sortOptions = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).map((option) => option.textContent?.trim())
    expect(sortOptions).toEqual(expect.arrayContaining(["Title", "Total"]))
    expect(sortOptions).not.toEqual(
      expect.arrayContaining(["Owner", "Signals", "Files", "Owners"])
    )
  })

  it("selects Relation filter values by target record instead of Row ID", async () => {
    const targetTableId = "0198c72d-82b5-7000-8000-000000000020"
    const adaId = "0198c72d-82b5-7000-8000-000000000021"
    const graceId = "0198c72d-82b5-7000-8000-000000000022"
    const relation: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000006",
      name: "Owner",
      type: "relation",
      tableColumnName: "owner",
      property: {
        direction: "forward",
        targetTableId,
        cardinality: "one",
      },
      storageCodec: "relation",
      valueKind: "relation",
      isRecordLabel: false,
    }
    const targetLabel: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000023",
      tableId: targetTableId,
      name: "Name",
      tableName: "tb_people",
      tableColumnName: "name",
    }
    const getPage = vi.fn(async () => ({
      rows: [
        { _id: adaId, name: "Ada Lovelace" },
        { _id: graceId, name: "Grace Hopper" },
      ],
    }))
    const source = {
      getSnapshot: vi.fn(async () => ({
        tables: [
          {
            table: { id: targetTableId, name: "People" },
            fields: [targetLabel],
          },
        ],
      })),
      getPage,
      getRow: vi.fn(async (_tableId: string, rowId: string) =>
        rowId === adaId
          ? { _id: adaId, name: "Ada Lovelace" }
          : { _id: graceId, name: "Grace Hopper" }
      ),
    } as unknown as EidosFileEditorDataSource
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={[relation]}
          filter={null}
          sorts={[]}
          search=""
          source={source}
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })

    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const operator =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[1]
    await act(async () => operator?.click())
    const anyOf = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "has any of")
    await act(async () => anyOf?.click())

    const recordPicker = document.body.querySelector<HTMLButtonElement>(
      '[aria-label="Choose records for Owner"]'
    )
    await act(async () => {
      recordPicker?.click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const recordOption = (name: string) =>
      Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')
      ).find((option) => option.textContent?.trim() === name)
    expect(recordOption("Ada Lovelace")).toBeTruthy()
    expect(recordOption("Grace Hopper")).toBeTruthy()
    await act(async () => recordOption("Ada Lovelace")?.click())
    await act(async () => recordOption("Grace Hopper")?.click())

    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        {
          type: "rule",
          field: relation.id,
          operator: "is-any-of",
          value: [adaId, graceId],
        },
      ],
    })
    expect(getPage).toHaveBeenCalledWith(
      targetTableId,
      0,
      50,
      {},
      undefined,
      undefined,
      expect.objectContaining({ preservedColumns: ["_id"] })
    )
  })

  it("disables search when the table has no searchable logical fields", () => {
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={[fields[1]]}
          filter={null}
          sorts={[]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })

    expect(button("Search")?.disabled).toBe(true)
  })

  it("enables search when an otherwise non-searchable scalar is the Record Label", () => {
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={[{ ...fields[1], isRecordLabel: true }]}
          filter={null}
          sorts={[]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })

    expect(button("Search")?.disabled).toBe(false)
  })

  it("enables search for tables whose only searchable field is a list", () => {
    const signals: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000024",
      name: "Signals",
      type: "multi-select",
      tableColumnName: "signals",
      property: { options: [] },
      storageCodec: "json_array",
      isRecordLabel: false,
    }
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={[signals]}
          filter={null}
          sorts={[]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })

    expect(button("Search")?.disabled).toBe(false)
  })

  it("keeps Select option colors visible in filter value controls", async () => {
    const status: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000005",
      name: "Status",
      type: "select",
      tableColumnName: "status",
      property: {
        options: [
          { name: "Todo", color: "blue" },
          { name: "Done", color: "green" },
        ],
      },
    }
    await act(async () => {
      root.render(
        <EidosFileQueryToolbar
          fields={[status]}
          filter={null}
          sorts={[]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })
    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const valueTrigger = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        'button[role="combobox"]'
      )
    ).at(-1)
    await act(async () => valueTrigger?.click())
    const done = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Done")
    expect(
      done?.querySelector('[data-eidos-file-option-color="green"]')
    ).toBeTruthy()
    await act(async () => done?.click())
    expect(
      valueTrigger?.querySelector('[data-eidos-file-option-color="green"]')
    ).toBeTruthy()
  })

  it("offers system timestamps to filter and sort controls", async () => {
    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const filterField =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[0]
    await act(async () => filterField?.click())
    expect(
      Array.from(document.body.querySelectorAll('[role="option"]')).some(
        (option) => option.textContent?.trim() === "Created at"
      )
    ).toBe(true)

    await act(async () => button("Sort")?.click())
    await act(async () => button("Add sort")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const sortFields = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')
    )
    await act(async () => sortFields.at(-2)?.click())
    expect(
      Array.from(document.body.querySelectorAll('[role="option"]')).some(
        (option) => option.textContent?.trim() === "Created at"
      )
    ).toBe(true)
  })

  it("saves relative calendar periods without freezing a date or time zone", async () => {
    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const filterField =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[0]
    await act(async () => filterField?.click())
    const createdAt = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Created at")
    await act(async () => createdAt?.click())

    const operator =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[1]
    await act(async () => operator?.click())
    const relative = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Is relative to today")
    await act(async () => relative?.click())
    expect(
      document.body.querySelector('input[type="datetime-local"]')
    ).toBeNull()
    expect(
      document.querySelector("[data-eidos-file-date-range-help]")
    ).toBeNull()
    expect(document.body.textContent).not.toContain("inclusive rolling windows")
    expect(button("Apply")).toBeUndefined()

    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        {
          type: "rule",
          field: fields[3].id,
          operator: "is-in-calendar-period",
          value: { unit: "day", offset: 0 },
        },
      ],
    })
  })

  it("builds multi-field sort state in an anchored popover", async () => {
    await act(async () => button("Sort")?.click())
    await act(async () => button("Add sort")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    expect(button("Apply")).toBeUndefined()
    expect(onSortsChange).toHaveBeenCalledWith([
      { field: fields[0].id, direction: "asc" },
    ])
  })

  it("reorders sort rules with a keyboard-accessible drag handle", async () => {
    await act(async () => {
      root.render(
        <EidosFileUIProvider calendarPeriodTimeZoneData={["2026f"]}>
          <EidosFileQueryToolbar
            fields={fields}
            filter={null}
            sorts={[
              { field: fields[0].id, direction: "asc" },
              { field: fields[1].id, direction: "desc" },
            ]}
            search=""
            onSearchChange={onSearchChange}
            onFilterChange={onFilterChange}
            onSortsChange={onSortsChange}
          />
        </EidosFileUIProvider>
      )
      await Promise.resolve()
    })
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Sort Eidos File rows"]'
        )
        ?.click()
    )
    const priorityHandle = document.body.querySelector(
      `[data-eidos-file-sortable-sort="${fields[1].id}"] button`
    )
    expect(priorityHandle?.getAttribute("aria-label")).toContain("Priority")

    await keyboardReorderSort(fields[1].id, "ArrowUp")

    expect(onSortsChange).toHaveBeenLastCalledWith([
      { field: fields[1].id, direction: "desc" },
      { field: fields[0].id, direction: "asc" },
    ])
  })

  it("serializes rapid sort edits and persists the latest state", async () => {
    let finishFirstSave!: () => void
    onSortsChange.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirstSave = resolve
        })
    )
    await act(async () => button("Sort")?.click())
    await act(async () => button("Add sort")?.click())
    expect(onSortsChange).not.toHaveBeenCalled()
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    expect(onSortsChange).toHaveBeenCalledOnce()
    expect(onSortsChange).toHaveBeenLastCalledWith([
      { field: fields[0].id, direction: "asc" },
    ])

    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="Sort direction 1"]')
        ?.click()
    )
    await act(async () =>
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
        .find((option) => option.textContent?.trim() === "Descending")
        ?.click()
    )
    expect(onSortsChange).toHaveBeenCalledOnce()

    await act(async () => {
      finishFirstSave()
      await Promise.resolve()
    })
    expect(onSortsChange).toHaveBeenCalledTimes(2)
    expect(onSortsChange).toHaveBeenLastCalledWith([
      { field: fields[0].id, direction: "desc" },
    ])
  })

  it("converts a datetime filter operand to the canonical UTC instant", async () => {
    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const fieldSelect =
      document.body.querySelectorAll<HTMLElement>('[role="combobox"]')[0]
    await act(async () => fieldSelect?.click())
    const createdAt = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Created at")
    await act(async () => createdAt?.click())

    await act(async () =>
      document.body
        .querySelector<HTMLButtonElement>('[aria-label="Choose date & time"]')
        ?.click()
    )

    const valueInput = document.body.querySelector<HTMLInputElement>(
      'input[type="datetime-local"]'
    )
    expect(valueInput).not.toBeNull()
    await act(async () => {
      if (!valueInput) return
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set
      setter?.call(valueInput, "2026-08-07T10:30:15")
      valueInput.dispatchEvent(new Event("input", { bubbles: true }))
    })

    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        {
          type: "rule",
          field: fields[3].id,
          operator: "equals",
          value: new Date("2026-08-07T10:30:15").toISOString(),
        },
      ],
    })
  })

  it("renders a persisted datetime filter in local time", async () => {
    const instant = new Date("2026-08-07T10:30:15").toISOString()
    await act(async () => {
      root.render(
        <EidosFileQueryToolbar
          fields={fields}
          filter={{
            type: "group",
            conjunction: "and",
            children: [
              {
                type: "rule",
                field: fields[3].id,
                operator: "equals",
                value: instant,
              },
            ],
          }}
          sorts={[]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })
    await act(async () =>
      document.body
        .querySelector<HTMLButtonElement>(
          '[aria-label="Filter Eidos File rows"]'
        )
        ?.click()
    )
    await act(async () =>
      document.body
        .querySelector<HTMLButtonElement>('[aria-label="Choose date & time"]')
        ?.click()
    )

    const valueInput = document.body.querySelector<HTMLInputElement>(
      'input[type="datetime-local"]'
    )
    expect(valueInput?.value).toMatch(/^2026-08-07T10:30:15(?:\.000)?$/)
  })

  it("carries the resolved theme into portalled query controls", async () => {
    await act(async () => {
      root.render(
        <EidosFileUIProvider themeName="dark">
          <EidosFileQueryToolbar
            fields={fields}
            filter={null}
            sorts={[]}
            search=""
            onSearchChange={onSearchChange}
            onFilterChange={onFilterChange}
            onSortsChange={onSortsChange}
          />
        </EidosFileUIProvider>
      )
    })
    await act(async () => button("Sort")?.click())

    const popover = document.body.querySelector(
      "[data-eidos-file-sort-popover]"
    )
    expect(popover?.hasAttribute("data-eidos-file-root")).toBe(true)
    expect(popover?.getAttribute("data-theme")).toBe("dark")
    expect(popover?.classList.contains("eidos-file-root")).toBe(true)
  })

  it("keeps a failed filter draft open and retries it in place", async () => {
    onFilterChange.mockRejectedValueOnce(new Error("Eidos File is read-only"))
    await act(async () => button("Filter")?.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")?.click()
    )
    const valueInput = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Value"]'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(valueInput, "Preserved")
      valueInput.dispatchEvent(new Event("input", { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 180))
    })

    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe(
      "Eidos File is read-only"
    )
    expect(
      document.body.querySelector('[aria-label="Remove filter"]')
    ).not.toBeNull()
    expect(button("Apply")).toBeUndefined()

    await act(async () => {
      button("Retry")?.click()
      await Promise.resolve()
    })

    expect(onFilterChange).toHaveBeenCalledTimes(2)
    expect(document.body.querySelector('[role="alert"]')).toBeNull()
    expect(button("Retry")).toBeUndefined()
  })

  it("keeps a new mobile condition local until confirmation and preserves the saved rule on Back", async () => {
    const rule = {
      type: "rule" as const,
      field: fields[0].id,
      operator: "equals" as const,
      value: "Task",
    }
    const trigger = React.createRef<HTMLButtonElement>()
    const previewRowCount = vi.fn().mockResolvedValue(4)
    const source = { previewRowCount } as unknown as EidosFileEditorDataSource
    act(() => {
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileFilterPopover
            triggerRef={trigger}
            source={source}
            mobileContext={{
              label: "Tasks · List",
              resultCount: 3,
              tableId: "tasks",
            }}
            fields={fields}
            value={{ type: "group", conjunction: "and", children: [rule] }}
            onChange={onFilterChange}
          />
        </EidosFileUIProvider>
      )
    })
    await act(async () => trigger.current!.click())
    expect(document.querySelector(".mobile-query-count")?.textContent).toBe(
      "3 matches"
    )
    await act(async () => button("Any match")!.click())
    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "or",
      children: [rule],
    })
    expect(
      document.querySelector(".mobile-condition-text")?.textContent
    ).toContain("Task")
    await act(async () => button("Add condition")!.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")!.click()
    )
    expect(button("Apply condition")?.disabled).toBe(true)
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '[data-mobile-page] [aria-label="Back"]'
        )!
        .click()
    )
    expect(document.querySelectorAll(".mobile-condition")).toHaveLength(1)
    expect(onFilterChange).toHaveBeenCalledTimes(1)
    await act(async () => button("Add group")!.click())
    expect(button("Apply group")?.disabled).toBe(true)
    expect(
      document.querySelector(".mobile-condition-path")?.textContent
    ).toContain("Group 2")
    await act(async () => button("Add condition")!.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")!.click()
    )
    const input = document.querySelector<HTMLInputElement>(
      '.mobile-condition-body input[aria-label="Value"]'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "Book")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      await vi.waitFor(() => expect(previewRowCount).toHaveBeenCalled())
    })
    expect(previewRowCount).toHaveBeenLastCalledWith(
      "tasks",
      expect.objectContaining({
        filter: {
          type: "group",
          conjunction: "or",
          children: [
            rule,
            {
              type: "group",
              conjunction: "and",
              children: [{ ...rule, value: "Book" }],
            },
          ],
        },
      })
    )
    await act(async () => button("Apply condition")!.click())
    expect(onFilterChange).toHaveBeenCalledTimes(1)
    await act(async () => button("Apply group")!.click())
    expect(onFilterChange).toHaveBeenLastCalledWith({
      type: "group",
      conjunction: "or",
      children: [
        rule,
        {
          type: "group",
          conjunction: "and",
          children: [{ ...rule, value: "Book" }],
        },
      ],
    })
  })

  it("offers direct mobile checkbox choices without assuming nullable records", async () => {
    const field = { ...fields[0], type: "checkbox" as const, nullable: false }
    const trigger = React.createRef<HTMLButtonElement>()
    act(() =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileFilterPopover
            fields={[field]}
            triggerRef={trigger}
            mobileContext={{ label: "Tasks · List" }}
            value={null}
            onChange={onFilterChange}
          />
        </EidosFileUIProvider>
      )
    )
    await act(async () => trigger.current!.click())
    await act(async () =>
      document.querySelector<HTMLElement>("[cmdk-item]")!.click()
    )
    expect(
      document.querySelectorAll(".mobile-filter-options button")
    ).toHaveLength(2)
    await act(async () => button("Unchecked")!.click())
    expect(button("Unchecked")?.getAttribute("aria-pressed")).toBe("true")
    expect(onFilterChange).not.toHaveBeenCalled()
    await act(async () => button("Apply condition")!.click())
    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        { type: "rule", field: field.id, operator: "equals", value: false },
      ],
    })
  })

  it("edits a rolling calendar window on mobile without writing an intermediate range", async () => {
    const previewRowCount = vi.fn(async () => 0)
    const source = { previewRowCount } as unknown as EidosFileEditorDataSource
    const rule = {
      type: "rule" as const,
      field: fields[3].id,
      operator: "is-in-calendar-period" as const,
      value: { unit: "week" as const, offset: 0 as const },
    }
    const trigger = React.createRef<HTMLButtonElement>()
    act(() =>
      root.render(
        <EidosFileUIProvider
          interactionMode="mobile"
          timeZone="Asia/Shanghai"
          weekStartsOnMonday={false}
          calendarWindowVersion={1}
          calendarTimeZoneData="2026f"
          calendarPeriodTimeZoneData={["2026f"]}
        >
          <EidosFileFilterPopover
            triggerRef={trigger}
            source={source}
            mobileContext={{
              label: "Tasks · List",
              tableId: "tasks",
              search: "book",
            }}
            fields={fields}
            value={{ type: "group", conjunction: "and", children: [rule] }}
            onChange={onFilterChange}
          />
        </EidosFileUIProvider>
      )
    )
    await act(async () => trigger.current!.click())
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(".mobile-condition button")!
        .click()
    )
    await act(async () => button("next week")!.click())
    await act(async () => {
      await vi.waitFor(() => expect(previewRowCount).toHaveBeenCalled())
    })
    expect(previewRowCount).toHaveBeenCalledWith("tasks", {
      calendar: {
        timeZone: "Asia/Shanghai",
        weekStartsOn: 0,
        timeZoneData: "2026f",
      },
      filter: {
        type: "group",
        conjunction: "and",
        children: [{ ...rule, value: { unit: "week", offset: 1 } }],
      },
      search: "book",
    })
    expect(
      document.querySelector(".mobile-condition-page .mobile-query-count")
        ?.textContent
    ).toBe("0 matches")
    expect(document.querySelector('[aria-label="Increase count"]')).toBeNull()
    expect(onFilterChange).not.toHaveBeenCalled()
    await act(async () => button("Whole calendar period")!.click())
    const relative = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Is relative to today")
    await act(async () => relative!.click())
    await act(async () => button("day")!.click())
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="Increase count"]')!
        .click()
    )
    expect(document.querySelector(".mobile-date-preview")?.textContent).toMatch(
      /\d{4}-\d{2}-\d{2}/
    )
    expect(onFilterChange).not.toHaveBeenCalled()
    await act(async () => button("Apply condition")!.click())
    expect(onFilterChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        {
          ...rule,
          operator: "is-in-calendar-window",
          value: { direction: "next", count: 8, unit: "day" },
        },
      ],
    })
  })

  it("keeps used fields visible and prevents duplicate mobile sorts", async () => {
    const first = { field: fields[1].id, direction: "desc" as const }
    await act(async () => {
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileSortPopover
            mobileContext={{ label: "Bookshops · List" }}
            fields={fields}
            value={[first]}
            onChange={onSortsChange}
          />
        </EidosFileUIProvider>
      )
    })
    await act(async () =>
      document
        .querySelector<HTMLElement>("[data-eidos-file-query-sort-trigger]")!
        .click()
    )
    await act(async () => button("Add sort")!.click())
    const picker = document.querySelector(".mobile-sort-picker")!
    expect(picker.textContent).toContain("Data fields")
    expect(picker.textContent).toContain("Computed and related")
    const used = picker.querySelector<HTMLElement>(
      '[cmdk-item][aria-disabled="true"]'
    )!
    expect(used.textContent).toContain("Priority")
    expect(used.textContent).toContain("Already used")
    const search = picker.querySelector<HTMLInputElement>("[cmdk-input]")!
    expect(search.placeholder).toBe("Search fields")
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(search, "Priority")
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(picker.querySelectorAll("[cmdk-item]")).toHaveLength(1)
    expect(picker.querySelector("[cmdk-item]")).toBe(used)
    await act(async () => used.click())
    await act(async () =>
      picker
        .querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!
        .click()
    )
    expect(search.value).toBe("")
    expect(document.activeElement).toBe(search)
    expect(onSortsChange).not.toHaveBeenCalled()
    await act(async () =>
      picker
        .querySelector<HTMLElement>('[cmdk-item][data-disabled="false"]')!
        .click()
    )
    expect(
      document.querySelectorAll("[data-eidos-file-sortable-sort]")
    ).toHaveLength(2)
    await act(async () => button("Done")!.click())
    expect(onSortsChange).toHaveBeenLastCalledWith([
      first,
      { field: fields[0].id, direction: "asc" },
    ])
  })

  it("closes the mobile sort sheet only after Done saves the draft", async () => {
    act(() => {
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileSortPopover
            mobileContext={{ label: "Bookshops · List", resultCount: 0 }}
            fields={fields}
            value={[{ field: fields[1].id, direction: "desc" }]}
            onChange={onSortsChange}
          />
        </EidosFileUIProvider>
      )
    })
    const click = async (selector: string) => {
      const action = document.querySelector<HTMLButtonElement>(selector)
      expect(action).not.toBeNull()
      await act(async () => action!.click())
    }
    await click("[data-eidos-file-query-sort-trigger]")
    expect(document.querySelector(".mobile-query-header p")?.textContent).toBe(
      "Bookshops · List"
    )
    expect(document.querySelector(".mobile-query-count")?.textContent).toBe(
      "0 matches"
    )
    expect(
      document.querySelector("[data-eidos-file-sortable-sort] > button span")
        ?.textContent
    ).toBe("1")
    onSortsChange
      .mockRejectedValueOnce(new Error("Save failed"))
      .mockRejectedValueOnce(new Error("Retry failed"))
    await act(async () => button("Clear")!.click())
    await click(".mobile-query-done")
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Retry failed"
    )
    await click(".mobile-query-done")
    expect(onSortsChange).toHaveBeenLastCalledWith([])
    expect(document.querySelector(".mobile-query-done")).toBeNull()
  })

  it("keeps the sort workspace open when clearing persisted sorts fails", async () => {
    act(() => {
      root.render(
        <EidosFileQueryToolbar
          fields={fields}
          filter={null}
          sorts={[{ field: fields[1].id, direction: "desc" }]}
          search=""
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSortsChange={onSortsChange}
        />
      )
    })
    onSortsChange.mockRejectedValueOnce(new Error("Unable to write Eidos File"))
    await act(async () =>
      document.body
        .querySelector<HTMLButtonElement>('[aria-label="Sort Eidos File rows"]')
        ?.click()
    )
    await act(async () => {
      button("Clear")?.click()
      await Promise.resolve()
    })

    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe(
      "Unable to write Eidos File"
    )
    expect(button("Retry")).not.toBeUndefined()
    expect(button("Apply")).toBeUndefined()

    await act(async () => button("Retry")?.click())
    expect(onSortsChange).toHaveBeenCalledTimes(2)
    expect(onSortsChange).toHaveBeenLastCalledWith([])
  })
})

describe("EidosFileFieldFilterEditor", () => {
  let container: HTMLDivElement
  let root: Root
  const onChange = vi.fn()
  const onClose = vi.fn()
  const onBack = vi.fn()
  const onPendingChange = vi.fn()
  const extension: EidosFileFieldInfo = {
    ...fields[0],
    name: "extension",
    type: "select",
    writable: false,
    property: {
      options: [
        { name: "mp4", color: "orange" },
        { name: "png", color: "green" },
      ],
    },
  }

  it("previews a column draft with search and preserves an OR group through confirmation and retry", async () => {
    const group: EidosFileFilterGroup = {
      type: "group",
      conjunction: "or",
      children: [
        { type: "rule", field: fields[1].id, operator: "equals", value: 2 },
        { type: "rule", field: fields[1].id, operator: "equals", value: 3 },
      ],
    }
    const previewRowCount = vi.fn().mockResolvedValue(2)
    const source = { previewRowCount } as unknown as EidosFileEditorDataSource
    const change = vi
      .fn()
      .mockRejectedValueOnce(new Error("Save failed"))
      .mockResolvedValue(undefined)
    const close = vi.fn()
    act(() =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileColumnCondition
            field={extension}
            value={group}
            disabled={false}
            context={{
              tableId: extension.tableId,
              label: "Tasks · Grid",
              search: "task",
            }}
            source={source}
            onChange={change}
            onClose={close}
            onPendingChange={onPendingChange}
          />
        </EidosFileUIProvider>
      )
    )
    await act(async () => button("png")!.click())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 240))
    })
    const expected = {
      type: "group",
      conjunction: "and",
      children: [
        group,
        expect.objectContaining({ field: extension.id, value: "png" }),
      ],
    }
    expect(previewRowCount).toHaveBeenCalledWith(
      extension.tableId,
      expect.objectContaining({ search: "task", filter: expected })
    )
    expect(document.querySelector(".mobile-query-count")?.textContent).toBe(
      "2 matches"
    )
    expect(change).not.toHaveBeenCalled()
    await act(async () => button("Apply condition")!.click())
    expect(close).not.toHaveBeenCalled()
    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "Save failed"
    )
    await act(async () => button("Apply condition")!.click())
    expect(change).toHaveBeenLastCalledWith(expected)
    expect(close).toHaveBeenCalledTimes(1)
  })

  const renderEditor = (
    value: EidosFileFilterGroup | null = null,
    disabled = false,
    field: EidosFileFieldInfo = extension,
    source?: EidosFileEditorDataSource
  ) => {
    act(() => {
      root.render(
        <React.StrictMode>
          <EidosFileFieldFilterEditor
            field={field}
            value={value}
            source={source}
            disabled={disabled}
            onChange={onChange}
            onClose={onClose}
            onBack={onBack}
            onPendingChange={onPendingChange}
          />
        </React.StrictMode>
      )
    })
  }

  const selectOption = async (name: string) => {
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-eidos-file-filter-value] button[role="combobox"]'
    )
    await act(async () => trigger?.click())
    const option = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((candidate) => candidate.textContent?.trim() === name)
    expect(option).toBeDefined()
    await act(async () => option?.click())
  }

  beforeEach(() => {
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
    onChange.mockReset()
    onClose.mockReset()
    onBack.mockReset()
    onPendingChange.mockReset()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("saves extension mp4 immediately in a focused field-bound editor", async () => {
    renderEditor()
    const valueTrigger = container.querySelector<HTMLButtonElement>(
      '[data-eidos-file-filter-value] button[role="combobox"]'
    )
    expect(document.activeElement).toBe(valueTrigger)
    expect(container.querySelectorAll('button[role="combobox"]')).toHaveLength(
      2
    )
    await selectOption("mp4")
    expect(onChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        { type: "rule", field: extension.id, operator: "equals", value: "mp4" },
      ],
    })
    expect(
      valueTrigger?.querySelector('[data-eidos-file-option-color="orange"]')
    ).not.toBeNull()
    expect(button("Apply")).toBeUndefined()
    await act(async () => button("Done")?.click())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each([
    ["Checked", "equals", true],
    ["Unchecked", "equals", false],
    ["is empty", "is-empty", undefined],
    ["is not empty", "is-not-empty", undefined],
    ["Unchecked or empty", "not-equals", true],
    ["Checked or empty", "not-equals", false],
  ] as const)(
    "saves %s with its exact Boolean/null meaning through one control",
    async (label, operator, value) => {
      const checkbox: EidosFileFieldInfo = {
        ...fields[0],
        type: "checkbox",
        nullable: true,
      }
      renderEditor(null, false, checkbox, {
        hasNullValues: vi.fn().mockResolvedValue(true),
      } as unknown as EidosFileEditorDataSource)
      const controls = container.querySelectorAll<HTMLButtonElement>(
        'button[role="combobox"]'
      )
      expect(controls).toHaveLength(1)
      expect(controls[0]!.getAttribute("aria-label")).toBe("Checkbox condition")
      expect(document.activeElement).toBe(controls[0])
      if (label === "Checked") {
        await selectOption("Unchecked")
        onChange.mockClear()
      }
      await selectOption(label)
      expect(onChange).toHaveBeenCalledWith({
        type: "group",
        conjunction: "and",
        children: [{ type: "rule", field: checkbox.id, operator, value }],
      })
    }
  )

  it("offers only Boolean choices when the full column has no nulls, and checks again on reopening", async () => {
    const checkbox: EidosFileFieldInfo = {
      ...fields[0],
      type: "checkbox",
      nullable: true,
    }
    const hasNullValues = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    renderEditor(null, false, checkbox, {
      hasNullValues,
    } as unknown as EidosFileEditorDataSource)
    expect(hasNullValues).not.toHaveBeenCalled()
    const open = async () => {
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="Checkbox condition"]'
          )!
          .click()
      )
    }
    const labels = () =>
      Array.from(document.querySelectorAll('[role="option"]')).map((option) =>
        option.textContent?.trim()
      )
    await open()
    expect(labels()).toEqual(["Checked", "Unchecked"])
    expect(hasNullValues).toHaveBeenCalledWith(checkbox.tableId, checkbox.id)
    await act(async () =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
        .find((option) => option.textContent?.trim() === "Unchecked")!
        .click()
    )
    await open()
    expect(labels()).toEqual([
      "Checked",
      "Unchecked",
      "is empty",
      "is not empty",
      "Unchecked or empty",
      "Checked or empty",
    ])
    expect(hasNullValues).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        {
          type: "rule",
          field: checkbox.id,
          operator: "equals",
          value: false,
        },
      ],
    })
  })

  it("uses unfiltered column statistics for sources without a null-presence probe", async () => {
    const checkbox: EidosFileFieldInfo = {
      ...fields[0],
      type: "checkbox",
      nullable: true,
    }
    const calculateColumnStats = vi
      .fn()
      .mockResolvedValue([
        { fieldId: checkbox.id, type: "count-empty", value: 1 },
      ])
    renderEditor(null, false, checkbox, {
      calculateColumnStats,
    } as unknown as EidosFileEditorDataSource)
    await selectOption("is empty")
    expect(calculateColumnStats).toHaveBeenCalledWith(
      checkbox.tableId,
      [{ fieldId: checkbox.id, type: "count-empty" }],
      {}
    )
  })

  it("ignores a stale null-presence result after the source changes", async () => {
    const checkbox: EidosFileFieldInfo = {
      ...fields[0],
      type: "checkbox",
      nullable: true,
    }
    let resolveOld!: (hasNull: boolean) => void
    renderEditor(null, false, checkbox, {
      hasNullValues: () =>
        new Promise<boolean>((resolve) => {
          resolveOld = resolve
        }),
    } as unknown as EidosFileEditorDataSource)
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Checkbox condition"]')!
        .click()
    )
    renderEditor(null, false, checkbox, {
      hasNullValues: vi.fn().mockResolvedValue(false),
    } as unknown as EidosFileEditorDataSource)
    await act(async () => resolveOld(true))
    expect(
      Array.from(document.querySelectorAll('[role="option"]')).map((option) =>
        option.textContent?.trim()
      )
    ).toEqual(["Checked", "Unchecked"])
  })

  it("does not probe non-nullable Checkbox columns", async () => {
    const hasNullValues = vi.fn().mockResolvedValue(true)
    renderEditor(
      null,
      false,
      { ...fields[0], type: "checkbox", nullable: false },
      {
        hasNullValues,
      } as unknown as EidosFileEditorDataSource
    )
    await selectOption("Unchecked")
    expect(hasNullValues).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    "preserves a saved negative Checkbox filter without rewriting it (value=%s)",
    async (value) => {
      const checkbox: EidosFileFieldInfo = {
        ...fields[0],
        type: "checkbox",
        nullable: true,
      }
      const saved: EidosFileFilterGroup = {
        type: "group",
        conjunction: "and",
        children: [
          { type: "rule", field: checkbox.id!, operator: "not-equals", value },
        ],
      }
      renderEditor(saved, false, checkbox)
      expect(
        container.querySelector('[aria-label="Checkbox condition"]')!
          .textContent
      ).toBe(value ? "Unchecked or empty" : "Checked or empty")
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="Checkbox condition"]'
          )!
          .click()
      )
      expect(
        Array.from(document.querySelectorAll('[role="option"]')).map((option) =>
          option.textContent?.trim()
        )
      ).toEqual([
        "Checked",
        "Unchecked",
        value ? "Unchecked or empty" : "Checked or empty",
      ])
      await act(async () =>
        Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
          .find(
            (option) =>
              option.textContent?.trim() ===
              (value ? "Unchecked or empty" : "Checked or empty")
          )!
          .click()
      )
      expect(onChange).not.toHaveBeenCalled()
    }
  )

  it("preserves an existing OR tree under an AND wrapper", async () => {
    const value: EidosFileFilterGroup = {
      type: "group",
      conjunction: "or",
      children: [
        { type: "rule", field: fields[1].id, operator: "equals", value: 5 },
        {
          type: "group",
          conjunction: "and",
          children: [
            {
              type: "rule",
              field: extension.id,
              operator: "equals",
              value: "png",
            },
          ],
        },
      ],
    }
    renderEditor(value)
    await selectOption("mp4")

    expect(onChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        value,
        { type: "rule", field: extension.id, operator: "equals", value: "mp4" },
      ],
    })
    expect(onChange.mock.calls[0][0].children[0]).toBe(value)
  })

  it("prefills and replaces one direct AND rule without changing nested rules", async () => {
    const value: EidosFileFilterGroup = {
      type: "group",
      conjunction: "and",
      children: [
        { type: "rule", field: fields[1].id, operator: "equals", value: 5 },
        { type: "rule", field: extension.id, operator: "equals", value: "mp4" },
        {
          type: "group",
          conjunction: "or",
          children: [
            {
              type: "rule",
              field: extension.id,
              operator: "equals",
              value: "mp4",
            },
          ],
        },
      ],
    }
    renderEditor(value)
    expect(
      container.querySelector("[data-eidos-file-filter-value]")?.textContent
    ).toBe("mp4")
    await selectOption("png")

    const next = onChange.mock.calls[0][0] as EidosFileFilterGroup
    expect(next).toEqual({
      ...value,
      children: [
        value.children[0],
        { type: "rule", field: extension.id, operator: "equals", value: "png" },
        value.children[2],
      ],
    })
    expect(next.children[0]).toBe(value.children[0])
    expect(next.children[2]).toBe(value.children[2])
  })

  it("keeps a rejected draft available for a direct retry", async () => {
    let rejectSave: ((reason: Error) => void) | undefined
    onChange.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject
        })
    )
    renderEditor()
    await selectOption("mp4")
    expect(onPendingChange.mock.calls).toEqual([[true]])
    const back = container.querySelector<HTMLButtonElement>(
      '[aria-label="Back"]'
    )
    expect(back?.matches(":disabled")).toBe(true)
    expect(button("Done")?.matches(":disabled")).toBe(true)
    await act(async () => {
      back?.click()
      button("Done")?.click()
      button("Retry")?.click()
    })
    expect(onChange).toHaveBeenCalledOnce()
    expect(onBack).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => rejectSave?.(new Error("Unable to save this view")))
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Unable to save this view"
    )
    expect(
      container.querySelector("[data-eidos-file-filter-value]")?.textContent
    ).toBe("mp4")
    expect(onPendingChange.mock.calls).toEqual([[true], [false]])
    expect(onClose).not.toHaveBeenCalled()
    expect(back?.matches(":disabled")).toBe(false)

    await act(async () => {
      button("Retry")?.click()
      await Promise.resolve()
    })
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange.mock.calls[1][0]).toEqual(onChange.mock.calls[0][0])
    expect(button("Retry")).toBeUndefined()
    await act(async () => button("Done")?.click())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("locks editing after becoming disabled while keeping navigation usable", async () => {
    renderEditor()
    await selectOption("mp4")
    const valueTrigger = container.querySelector<HTMLButtonElement>(
      '[data-eidos-file-filter-value] button[role="combobox"]'
    )
    await act(async () => valueTrigger?.click())
    expect(document.body.querySelector('[role="option"]')).not.toBeNull()
    onChange.mockClear()

    renderEditor(null, true)
    expect(document.body.querySelector('[role="option"]')).toBeNull()
    const controls = container.querySelectorAll<HTMLButtonElement>(
      'button[role="combobox"]'
    )
    expect([...controls].every((control) => control.matches(":disabled"))).toBe(
      true
    )
    expect(button("Done")?.matches(":disabled")).toBe(true)
    expect(button("Apply")).toBeUndefined()
    const back = container.querySelector<HTMLButtonElement>(
      '[aria-label="Back"]'
    )
    expect(back?.matches(":disabled")).toBe(false)
    expect(button("Done")?.matches(":disabled")).toBe(true)
    await act(async () => {
      controls[0]?.click()
      controls[1]?.click()
      back?.click()
      button("Done")?.click()
    })
    expect(onChange).not.toHaveBeenCalled()
    expect(onPendingChange).not.toHaveBeenCalled()
    expect(onBack).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()

    renderEditor()
    await selectOption("png")
    expect(onChange).toHaveBeenCalledWith({
      type: "group",
      conjunction: "and",
      children: [
        { type: "rule", field: extension.id, operator: "equals", value: "png" },
      ],
    })
  })

  it.each(["resolves", "rejects"])(
    "clears pending on unmount and isolates a stale save that %s",
    async (outcome) => {
      let finishOldSave: (() => void) | undefined
      let finishNewSave: (() => void) | undefined
      onChange
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve, reject) => {
              finishOldSave = () =>
                outcome === "resolves"
                  ? resolve()
                  : reject(new Error("Old save failed"))
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              finishNewSave = resolve
            })
        )
      renderEditor()
      await selectOption("mp4")
      expect(onPendingChange.mock.calls).toEqual([[true]])

      act(() => root.render(<p>Another panel</p>))
      expect(onPendingChange.mock.calls).toEqual([[true], [false]])
      renderEditor()
      await selectOption("png")
      expect(onPendingChange.mock.calls).toEqual([[true], [false], [true]])

      await act(async () => finishOldSave?.())
      expect(onClose).not.toHaveBeenCalled()
      expect(container.querySelector('[role="alert"]')).toBeNull()
      expect(button("Done")?.matches(":disabled")).toBe(true)
      expect(onPendingChange.mock.calls).toEqual([[true], [false], [true]])

      await act(async () => finishNewSave?.())
      expect(onClose).not.toHaveBeenCalled()
      expect(onPendingChange.mock.calls).toEqual([
        [true],
        [false],
        [true],
        [false],
      ])
      await act(async () => button("Done")?.click())
      expect(onClose).toHaveBeenCalledOnce()
    }
  )
})
