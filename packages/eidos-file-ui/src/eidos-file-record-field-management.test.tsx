// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { Runtime, type EidosFileSnapshot } from "@eidos.space/eidos-file"
import { createTestWasmConnection } from "../../eidos-file/src/sqlite-wasm-test-helper"
import { EidosRuntimeEditorDataSource } from "./runtime-editor-data-source"
import { EidosFileUIProvider } from "./context"
import {
  EidosFileEditorView,
  type EidosFileViewRendererProps,
} from "./eidos-file-editor-view"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"
import { EidosFileViewFieldsPopover } from "./eidos-file-view-fields-popover"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: vi.fn(),
})
Object.defineProperties(Range.prototype, {
  getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  getClientRects: { configurable: true, value: () => [] },
})
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
)
afterEach(() => {
  document.body.innerHTML = ""
})
const click = async (node: Element | null) => {
  expect(node).not.toBeNull()
  await act(async () => (node as HTMLElement).click())
}
const byLabel = (label: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll("button,input")].find(
    (node) => node.getAttribute("aria-label") === label
  ) ?? null
const input = async (node: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(node, value)
    node.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

it("follows the active View and keeps recording disclosures and system hiding out of the file", async () => {
  // Node's experimental global Web Storage can shadow jsdom's Storage in Vitest.
  const storage = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  const port = await createTestWasmConnection()
  const { service } = await Runtime.create(
    port,
    {
      clock: {
        nowInstant: () => "2026-11-17T00:00:00.000Z",
        nowMilliseconds: () => performance.now(),
      },
      entropy: {
        randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
      },
    },
    { title: "Record fixture" },
    {
      cancellation: { cancelled: () => false, onCancel: () => () => undefined },
    }
  )
  const source = new EidosRuntimeEditorDataSource(
    service,
    "/fixture/record-management.eidos"
  )
  await source.initialize()
  let original = await source.createTable({
    name: "Tasks",
    fields: [
      { name: "Title", type: "text" },
      { name: "Status", type: "text" },
      { name: "Record ID", type: "text" },
      { name: "Content", type: "text" },
    ],
  })
  const table = original.tables[0]!
  const title = table.fields.find((field) => field.name === "Title")!
  const status = table.fields.find((field) => field.name === "Status")!
  const ordinaryId = table.fields.find(
    (field) => field.name === "Record ID" && field.systemRole == null
  )!
  const content = table.fields.find((field) => field.name === "Content")!
  const row = (
    await source.insertRow(table.table.id, {
      [title.id]: "Record A",
      [content.id]: "# Saved content",
    })
  ).row
  const systemIds = table.fields
    .filter((field) => field.systemRole != null)
    .map((field) => field.id)
  const primaryViewId = table.views[0]!.id
  await source.updateView(primaryViewId, {
    properties: { visibleSystemFields: systemIds },
    orderMap: { [ordinaryId.id]: 0, [status.id]: 1 },
  })
  await source.createView(table.table.id, {
    name: "Alternate",
    type: "grid",
    hiddenFields: [status.id],
  })
  await source.updateTable(table.table.id, { description: "Table metadata" })
  original = await source.createTable({
    name: "Other table",
    fields: [{ name: "Name", type: "text" }],
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  let setViewIndex!: (index: number) => void
  let setVariant!: (variant: "page" | "panel") => void
  let setTableIndex!: (index: number) => void
  let setDefaultHidden!: (value: boolean) => void
  let setReadOnly!: (value: boolean) => void
  let acceptSnapshot!: (next: EidosFileSnapshot) => void
  const savedScope = `canonical-test-${crypto.randomUUID()}`
  let acceptedSnapshot = original
  const renderers = {
    grid: (props: EidosFileViewRendererProps) => (
      <EidosFileRecordInspector
        row={row}
        fields={props.table.fields.filter(
          (field) => field.systemRole == null && field.id !== status.id
        )}
        variant={props.recordPresentation}
        contentField={props.table.fields.find(
          (field) => field.id === content.id
        )}
        onCellEdit={(record, field, value) =>
          source.updateRow(props.table.table.id, String(record._id), {
            [field.id]: value,
          })
        }
      />
    ),
  }
  function Fixture() {
    const [snapshot, setSnapshot] = useState<EidosFileSnapshot>(original)
    const [viewIndex, changeViewIndex] = useState(0)
    const [variant, changeVariant] = useState<"page" | "panel">("page")
    const [tableIndex, changeTableIndex] = useState(0)
    const [defaultHidden, changeDefaultHidden] = useState(false)
    const [readonly, changeReadOnly] = useState(false)
    setDefaultHidden = changeDefaultHidden
    setReadOnly = changeReadOnly
    acceptSnapshot = (next) => {
      acceptedSnapshot = next
      setSnapshot(next)
    }
    setViewIndex = changeViewIndex
    setVariant = changeVariant
    setTableIndex = changeTableIndex
    const current = snapshot.tables[tableIndex]!
    const view = current.views[viewIndex] ?? current.views[0]!
    return (
      <EidosFileUIProvider
        recordPropertyScope={savedScope}
        defaultHideSystemFieldsInRecords={defaultHidden}
        markdownEditingMode="wysiwyg"
      >
        <EidosFileViewFieldsPopover
          view={view}
          fields={current.fields}
          embedded
          onUpdate={async (changes) => {
            acceptSnapshot(await source.updateView(view.id, changes))
          }}
        />
        <EidosFileEditorView
          source={source}
          table={current}
          view={view}
          tables={snapshot.tables}
          onSnapshot={(next) => {
            acceptedSnapshot = next
            setSnapshot(next)
          }}
          disabled={readonly}
          recordPresentation={variant}
          renderers={renderers}
        />
      </EidosFileUIProvider>
    )
  }
  // Old local flags, including per-system IDs, must not override the new policy.
  storage.set(
    "eidos-record-properties-v1:" +
      JSON.stringify([savedScope, table.table.id]),
    JSON.stringify({
      hideSystemFields: true,
      hiddenFields: [status.id, ...systemIds],
    })
  )
  const systemRows = () =>
    container.querySelectorAll("[data-eidos-record-system-role]")
  const property = (id: string) =>
    container.querySelector('[data-eidos-record-property="' + id + '"]')
  const dialog = () => document.querySelector('[role="dialog"]')!
  const buttonText = (text: string, scope: ParentNode = document) =>
    [...scope.querySelectorAll("button")].find(
      (node) => node.textContent?.trim() === text
    ) ?? null
  const closeMenu = () =>
    act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    )
  const collapse = () =>
    container.querySelector<HTMLButtonElement>(
      "[data-eidos-file-record-properties-toggle]"
    )!
  try {
    await act(async () => root.render(<Fixture />))
    expect(systemRows()).toHaveLength(3)
    expect(
      container
        .querySelector("[data-eidos-record-property]")
        ?.getAttribute("data-eidos-record-property")
    ).toBe(ordinaryId.id)
    expect(byLabel("Manage record properties")).toBeNull()
    expect(collapse().getAttribute("aria-expanded")).toBe("true")
    const label = byLabel("Edit Status properties")!.closest(
      "[data-eidos-file-record-property-label]"
    )!
    expect(
      label.querySelector('[data-eidos-file-field-type-icon="text"]')
    ).not.toBeNull()
    await click(byLabel("Edit Status properties"))
    expect(dialog().textContent).not.toContain("on this device")
    expect(
      dialog().querySelector('[data-eidos-file-detail-panel="field"]')
    ).toBeNull()
    expect(dialog().textContent).toContain("Field changes affect every record")
    const page = dialog().querySelector(
      '[data-eidos-file-field-settings="text"]'
    )
    expect(
      page?.querySelector(
        '[role="combobox"] [data-eidos-file-field-type-icon="text"]'
      )
    ).not.toBeNull()
    expect(
      page?.querySelector(".eidos-field-specific")?.childElementCount
    ).toBe(0)
    expect(dialog().textContent).not.toContain("Edit property")
    const name = dialog().querySelector<HTMLInputElement>("input")!
    await input(name, "Stage")
    await act(async () =>
      name.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    )
    await vi.waitFor(() =>
      expect(
        acceptedSnapshot.tables[0]!.fields.some(
          (field) => field.name === "Stage"
        )
      ).toBe(true)
    )
    await closeMenu()
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(byLabel("Edit Stage properties"))
    )
    const stage = acceptedSnapshot.tables[0]!.fields.find(
      (field) => field.name === "Stage"
    )!
    await click(byLabel("Show Stage"))
    await vi.waitFor(() => expect(property(stage.id)).toBeNull())
    expect(buttonText("Show 1 hidden property", container)).not.toBeNull()
    expect(buttonText("Add a property", container)).not.toBeNull()
    const savedViews = JSON.stringify(acceptedSnapshot.tables[0]!.views)
    const preferencesBeforePeek = storage.get(
      "eidos-record-properties-v1:" +
        JSON.stringify([savedScope, table.table.id])
    )
    await click(buttonText("Show 1 hidden property", container))
    expect(property(stage.id)).not.toBeNull()
    expect(buttonText("Collapse 1 hidden property", container)).not.toBeNull()
    expect(buttonText("Add a property", container)).not.toBeNull()
    expect(
      storage.get(
        "eidos-record-properties-v1:" +
          JSON.stringify([savedScope, table.table.id])
      )
    ).toBe(preferencesBeforePeek)
    expect(JSON.stringify((await source.getSnapshot()).tables[0]!.views)).toBe(
      savedViews
    )
    await click(collapse())
    expect(collapse().getAttribute("aria-expanded")).toBe("false")
    expect(property(stage.id)?.closest("[hidden]")).not.toBeNull()
    expect(
      container
        .querySelector("[data-eidos-file-record-content]")
        ?.closest("[hidden]")
    ).toBeNull()
    await click(collapse())
    expect(property(stage.id)?.closest("[hidden]")).toBeNull()
    await click(buttonText("Collapse 1 hidden property", container))
    expect(property(stage.id)).toBeNull()
    await click(buttonText("Show 1 hidden property", container))
    await act(async () => setViewIndex(1))
    expect(property(stage.id)).toBeNull()
    expect(systemRows()).toHaveLength(0)
    expect(buttonText("Show 4 hidden properties", container)).not.toBeNull()
    await act(async () => setViewIndex(0))
    expect(property(stage.id)).toBeNull()
    await click(byLabel("Show Stage"))
    await vi.waitFor(() => expect(property(stage.id)).not.toBeNull())
    expect(
      container.querySelector(
        "[data-eidos-file-record-hidden-properties-toggle]"
      )
    ).toBeNull()
    const contentEditor = "textarea[aria-label='Markdown content']"
    const draft = "# Unsaved content"
    await vi.waitFor(() =>
      expect(container.querySelector(contentEditor)).not.toBeNull()
    )
    const editor = container.querySelector<HTMLTextAreaElement>(contentEditor)!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(editor, draft)
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const addProperty = buttonText("Add a property", container)
    expect(addProperty?.disabled).toBe(false)
    expect(byLabel("Edit Stage properties")).toBeNull()
    await click(addProperty)
    const createName = dialog().querySelector<HTMLInputElement>("input")!
    await input(createName, "Priority")
    await click(dialog().querySelector('[data-eidos-file-field-type="text"]'))
    await vi.waitFor(() =>
      expect(
        acceptedSnapshot.tables[0]!.fields.some(
          (field) => field.name === "Priority"
        )
      ).toBe(true)
    )
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    )
    expect(container.querySelector(contentEditor)).toBe(editor)
    expect(editor.value).toBe(draft)
    expect(
      (await source.getRow(table.table.id, String(row._id)))?.[content.id]
    ).toBe("# Saved content")
    await act(async () => {
      editor.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "s",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    })
    await vi.waitFor(async () =>
      expect(
        (await source.getRow(table.table.id, String(row._id)))?.[content.id]
      ).toBe(draft)
    )
    await act(async () => setDefaultHidden(true))
    expect(systemRows()).toHaveLength(0)
    expect(container.textContent).toContain("Record ID") // ordinary homonym
    expect(
      container.querySelector("[data-eidos-record-properties-footer]")
        ?.textContent
    ).not.toMatch(/system fields/i)
    await act(async () => setViewIndex(1))
    await click(buttonText("Show 1 hidden property", container))
    expect(property(stage.id)).not.toBeNull()
    expect(systemRows()).toHaveLength(0)
    expect(acceptedSnapshot.tables[0]!.table.settings).not.toHaveProperty(
      "hideSystemFieldsInRecords"
    )
    await act(async () => setVariant("panel"))
    expect(systemRows()).toHaveLength(0)
    expect(
      container.querySelector("[data-eidos-record-properties-footer]")
        ?.textContent
    ).not.toMatch(/system fields/i)
    await act(async () => setTableIndex(1))
    expect(systemRows()).toHaveLength(0) // another unset table follows the current default
    await act(async () => setDefaultHidden(false))
    expect(systemRows()).toHaveLength(0)
    await act(async () => setTableIndex(0))
    await act(async () => setViewIndex(0))
    expect(systemRows()).toHaveLength(3)
    await click(byLabel("Show Stage"))
    await vi.waitFor(() => expect(property(stage.id)).toBeNull())
    await act(async () => setReadOnly(true))
    expect(byLabel("Edit Stage properties")).toBeNull()
    expect(buttonText("Add a property", container)).toBeNull()
    await click(buttonText("Show 1 hidden property", container))
    expect(property(stage.id)).not.toBeNull()
    expect(systemRows()).toHaveLength(3)
    await click(buttonText("Collapse 1 hidden property", container))
    expect(property(stage.id)).toBeNull()
    expect(
      (await source.getSnapshot()).tables[0]!.views[0]!.hiddenFields
    ).toContain(stage.id)
    const current = await source.getRow!(table.table.id, String(row._id))
    expect(current?.[title.id]).toBe("Record A")

    await act(async () => setReadOnly(false))
    const preview = vi.spyOn(source, "previewFormula")
    const add = buttonText("Add a property", container)!
    await click(add)
    await input(
      dialog().querySelector<HTMLInputElement>("input")!,
      "Computed label"
    )
    await click(
      document.querySelector('[data-eidos-file-field-type="formula"]')
    )
    const editorPopover = document.querySelector(
      '[data-eidos-file-record-formula-popover="create"]'
    )!
    expect(editorPopover).toBe(dialog())
    expect(editorPopover.querySelector("input")?.value).toBe("Computed label")
    expect(add.closest('[aria-hidden="true"]')).toBeNull()
    expect(document.body.style.pointerEvents).not.toBe("none")
    expect(
      (await source.getSnapshot()).tables[0]!.fields.some(
        (field) => field.name === "Computed label"
      )
    ).toBe(false)
    await click(
      [...editorPopover.querySelectorAll("[data-formula-reference]")].find(
        (button) => button.querySelector("span > span")?.textContent === "Title"
      ) ?? null
    )
    await vi.waitFor(() => {
      expect(preview).toHaveBeenCalledWith(
        table.table.id,
        expect.objectContaining({ rowIds: [String(row._id)] })
      )
      expect(buttonText("Create field", editorPopover)?.disabled).toBe(false)
    })
    const formulaName = editorPopover.querySelector<HTMLInputElement>("input")!
    await input(formulaName, "title")
    expect(buttonText("Create field", editorPopover)?.disabled).toBe(true)
    expect(formulaName.getAttribute("aria-invalid")).toBe("true")
    expect(
      editorPopover.querySelector('[aria-label="Formula expression"]')
        ?.textContent
    ).toBe('"Title"')
    await input(formulaName, "Computed label")
    await vi.waitFor(() =>
      expect(buttonText("Create field", editorPopover)?.disabled).toBe(false)
    )
    await click(buttonText("Create field", editorPopover))
    await vi.waitFor(() => expect(document.activeElement).toBe(add))
    await click(byLabel("Edit Computed label properties"))
    await click(buttonText("Edit formula", dialog()))
    expect(
      dialog().getAttribute("data-eidos-file-record-formula-popover")
    ).toBe("edit")
    expect(
      dialog().querySelector('[aria-label="Formula expression"]')?.textContent
    ).toBe('"Title"')
    await click(buttonText("Cancel", dialog()))
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        byLabel("Edit Computed label properties")
      )
    )
  } finally {
    act(() => root.unmount())
    container.remove()
    port.close()
  }
})
