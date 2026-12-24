// @vitest-environment jsdom

import { act, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  encodeEidosFileValues,
  type EidosFileFieldInfo,
  type FileEntry,
} from "@eidos.space/eidos-file"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { EidosFileEditorDataSource } from "./data-source"
import { EidosFileUIProvider } from "./context"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"
import type * as RecordFieldEditorModule from "./eidos-file-record-field-editor"

vi.mock("./eidos-file-markdown-source-editor", () => ({
  EidosFileMarkdownSourceEditor: ({
    content,
    disabled,
    onChange,
    focusRequestToken,
  }: {
    content: string
    disabled: boolean
    onChange: (content: string) => void
    focusRequestToken?: number
  }) => (
    <textarea
      aria-label="Markdown content"
      data-focus-token={focusRequestToken}
      data-eidos-file-markdown-source-editor="host"
      value={content}
      disabled={disabled}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  ),
}))

const { fieldEditorRenderCounts } = vi.hoisted(() => ({
  fieldEditorRenderCounts: new Map<string, number>(),
}))

vi.mock("./eidos-file-record-field-editor", async (importOriginal) => {
  const actual = await importOriginal<typeof RecordFieldEditorModule>()
  return {
    ...actual,
    EidosFileRecordFieldEditor: (
      props: ComponentProps<
        typeof RecordFieldEditorModule.EidosFileRecordFieldEditor
      >
    ) => {
      const column = props.field.tableColumnName
      fieldEditorRenderCounts.set(
        column,
        (fieldEditorRenderCounts.get(column) ?? 0) + 1
      )
      return actual.EidosFileRecordFieldEditor(props)
    },
  }
})

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: vi.fn(),
})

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
    name: "Done",
    type: "checkbox",
    tableName: "tb_tasks",
    tableColumnName: "done",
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
    name: "Formula",
    type: "formula",
    tableName: "tb_tasks",
    tableColumnName: "formula",
    property: { expression: "1 + 1" },
    storageCodec: "scalar",
    valueKind: "derived",
    isHidden: false,
    isDerived: true,
    sourceTableColumnName: null,
    dependsOn: null,
  },
]

describe("EidosFileRecordInspector", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    fieldEditorRenderCounts.clear()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("opens a focused field without a cover, returns after editing and keeps the overview available", async () => {
    const click = async (selector: string) => {
      const button = document.querySelector<HTMLButtonElement>(selector)
      expect(button, selector).not.toBeNull()
      await act(async () => button!.click())
    }
    const onCellEdit = vi.fn().mockResolvedValue({
      tableId: fields[0]!.tableId,
      row: { _id: "test", title: "Field preview", done: 1 },
      rowCount: 1,
    })
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileRecordInspector
            variant="page"
            row={{ _id: "test", title: "Field preview", done: false }}
            fields={fields}
            onCellEdit={onCellEdit}
            recordFieldManagement={{
              disabled: false,
              source: {} as EidosFileEditorDataSource,
              table: {
                table: {
                  id: fields[0]!.tableId,
                  name: "Tasks",
                  rawTableName: "tasks",
                  position: 0,
                  icon: null,
                  description: null,
                  createdAt: "",
                  updatedAt: "",
                },
                fields,
                views: [],
                rowCount: 1,
              },
            }}
          />
        </EidosFileUIProvider>
      )
    )
    await click("[data-focus-field=checkbox]")
    expect(
      document.querySelector(".mobile-focus-body .mobile-record-cover")
    ).toBeNull()
    expect(
      document.querySelector(".mobile-focus-value")?.textContent
    ).toContain("Unchecked")
    expect(
      document.querySelector("[data-record-focus] .mobile-cell-confirm")
    ).toBeNull()
    expect(
      document.querySelector(".mobile-focus-value svg.lucide-pencil")
    ).toBeNull()
    await click(".mobile-focus-value")
    await click("[data-choice-page] button[aria-pressed=false]")
    await click("[data-choice-page] .mobile-cell-confirm")
    await act(
      async () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    )
    expect(onCellEdit).toHaveBeenCalledOnce()
    expect(
      document.querySelector(".mobile-focus-value")?.textContent
    ).toContain("Checked")
    await click(".mobile-focus-line")
    expect(
      document.querySelector(
        "[data-directory=record] [data-directory-row=checkbox]"
      )?.textContent
    ).toContain("checkbox")
    await click('[data-record-focus] button[aria-label="Record details"]')
    expect(document.querySelector("[data-record-focus]")).toBeNull()
    expect(document.querySelector("[data-mobile-record=true]")).not.toBeNull()
  })

  it("always opens mobile records as a full page without presentation controls", async () => {
    await act(async () => {
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileRecordInspector
            row={{ _id: "mobile", title: "Mobile record" }}
            fields={fields}
            variant="panel"
            onPresentationToggle={vi.fn()}
          />
        </EidosFileUIProvider>
      )
    })
    expect(
      container.querySelector('[data-eidos-file-record-layout="page"]')
    ).not.toBeNull()
    expect(
      container.querySelector(
        '[aria-label="Open in side panel"], [aria-label="Open as full page"]'
      )
    ).toBeNull()
  })

  it("keeps mobile text inline without promoting long properties to full-width summaries", async () => {
    const extra = Array.from({ length: 5 }, (_, index) => ({
      ...fields[0],
      id: `extra-${index}`,
      tableColumnName: `extra${index}`,
      name: `Extra ${index}`,
      isRecordLabel: false,
    }))
    const description = {
      ...fields[0],
      id: "description",
      tableColumnName: "description",
      name: "Description",
      isRecordLabel: false,
    }
    const render = (id: string) =>
      act(async () =>
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <EidosFileRecordInspector
              row={{
                _id: id,
                title: "A long record title",
                description: "Long description. ".repeat(20),
              }}
              fields={[fields[0], ...extra, description]}
              onCellEdit={vi.fn()}
            />
          </EidosFileUIProvider>
        )
      )
    await render("one")
    const scroll = container.querySelector(
      "[data-eidos-file-record-page-scroll]"
    )!
    expect(scroll.querySelector("h1")?.textContent).toBe("A long record title")
    expect(
      scroll.querySelectorAll(".eidos-mobile-record-property")
    ).toHaveLength(3)
    expect(scroll.querySelector('[data-full-width="true"]')).toBeNull()
    expect(scroll.querySelector('textarea[aria-label="Title"]')).not.toBeNull()
    const disclosure = () =>
      scroll.querySelector<HTMLButtonElement>("[aria-expanded]")!
    await act(async () => disclosure().click())
    expect(
      scroll.querySelectorAll(".eidos-mobile-record-property")
    ).toHaveLength(6)
    const descriptionEditor = scroll.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Description"]'
    )!
    expect(descriptionEditor.value).toBe("Long description. ".repeat(20))
    expect(descriptionEditor.getAttribute("wrap")).toBe("soft")
    expect(descriptionEditor.style.minHeight).toBe("44px")
    expect(descriptionEditor.style.maxHeight).not.toBe("44px")
    expect(disclosure().getAttribute("aria-expanded")).toBe("true")
    await render("two")
    expect(disclosure().getAttribute("aria-expanded")).toBe("false")
    await act(async () =>
      container
        .querySelector<HTMLTextAreaElement>('textarea[aria-label="Title"]')!
        .focus()
    )
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it("edits the mobile title in place without a header edit button", async () => {
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileRecordInspector
            row={{ _id: "id", title: "Title" }}
            fields={[{ ...fields[0], isRecordLabel: true }]}
            onCellEdit={vi.fn()}
          />
        </EidosFileUIProvider>
      )
    )
    expect(container.querySelector('[aria-label="Edit title"]')).toBeNull()
    expect(
      container.querySelector(".mobile-record-header svg.lucide-pencil")
    ).toBeNull()
    expect(container.querySelector(".mobile-new-record")).toBeNull()
    const heading = container.querySelector<HTMLElement>(
      ".eidos-mobile-record-heading textarea"
    )!
    await act(async () => heading.focus())
    expect(document.activeElement).toBe(heading)
  })

  it("shows the mobile body label without an edit button and keeps the editor unfocused on open", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000004",
      name: "Body",
      tableColumnName: "body",
      isRecordLabel: false,
    }
    await act(async () =>
      root.render(
        <EidosFileUIProvider
          interactionMode="mobile"
          markdownEditingMode="wysiwyg"
        >
          <EidosFileRecordInspector
            variant="page"
            row={{ _id: "body-row", title: "Title", body: "" }}
            fields={[fields[0], contentField]}
            contentField={contentField}
            onCellEdit={vi.fn(async (current, field, value) => ({
              tableId: fields[0]!.tableId,
              row: { ...current, [field.tableColumnName]: value },
              rowCount: 1,
            }))}
          />
        </EidosFileUIProvider>
      )
    )
    const label = container.querySelector(".mobile-content-label")
    expect(label?.tagName).toBe("P")
    expect(label?.textContent).toBe("Body")
    expect(label?.querySelector("button, svg")).toBeNull()
    expect(
      container.querySelector(
        '[data-eidos-file-record-content=""] button[aria-label^="Edit"]'
      )
    ).toBeNull()
    const body = container.querySelector<HTMLTextAreaElement>(
      '[data-eidos-file-record-content=""] textarea[aria-label="Markdown content"]'
    )!
    expect(body).not.toBeNull()
    expect(document.activeElement).not.toBe(body)
    // The mocked host editor is the editable surface; a direct tap/focus at
    // any position (including the empty body) lands there without a button.
    await act(async () => body.focus())
    expect(document.activeElement).toBe(body)
    expect(
      container.querySelector(
        '[aria-label="Edit title"], .mobile-record-header svg.lucide-pencil'
      )
    ).toBeNull()
  })

  it("keeps desktop record pages off the mobile label", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000004",
      name: "Body",
      tableColumnName: "body",
      isRecordLabel: false,
    }
    await act(async () =>
      root.render(
        <EidosFileUIProvider markdownEditingMode="wysiwyg">
          <EidosFileRecordInspector
            variant="page"
            row={{ _id: "desktop-row", title: "Title", body: "Text" }}
            fields={[fields[0], contentField]}
            contentField={contentField}
            onCellEdit={vi.fn()}
          />
        </EidosFileUIProvider>
      )
    )
    expect(container.querySelector(".mobile-content-label")).toBeNull()
    expect(
      container.querySelector(
        '[data-eidos-file-markdown-editor="wysiwyg"] textarea[aria-label="Markdown content"]'
      )
    ).not.toBeNull()
  })

  it("saves mobile text in place on blur without opening a sheet", async () => {
    const onCellEdit = vi.fn().mockResolvedValue({
      row: { _id: "inline", title: "Title", description: "Updated text" },
    })
    const description = {
      ...fields[0],
      id: "description",
      tableColumnName: "description",
      name: "Description",
      isRecordLabel: false,
    }
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileRecordInspector
            row={{
              _id: "inline",
              title: "Title",
              description: "Original\ntext",
            }}
            fields={[fields[0], description]}
            onCellEdit={onCellEdit}
          />
        </EidosFileUIProvider>
      )
    )
    const input = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Description"]'
    )!
    await act(async () => {
      input.focus()
      input.blur()
    })
    expect(onCellEdit).not.toHaveBeenCalled()
    await act(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "Updated text")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => input.blur())
    expect(onCellEdit).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "inline" }),
      description,
      "Updated text"
    )
    expect(container.textContent).not.toContain("Unable to save record")
    expect(document.body.querySelector(".eidos-mobile-cell-sheet")).toBeNull()
  })

  it("does not rerender unchanged mobile fields while typing Markdown", async () => {
    const description = {
      ...fields[0],
      id: "description",
      tableColumnName: "description",
      name: "Description",
      isRecordLabel: false,
    }
    const contentField = {
      ...fields[0],
      id: "body",
      tableColumnName: "body",
      name: "Body",
      isRecordLabel: false,
    }
    const onCellEdit = vi.fn(async (previous, field, value) => ({
      tableId: fields[0]!.tableId,
      row: { ...previous, [field.tableColumnName]: value },
      rowCount: 1,
    }))
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileRecordInspector
            variant="page"
            row={{
              _id: "typing",
              title: "Typing record",
              description: "Stable description",
              body: "# Saved",
            }}
            fields={[fields[0], description, contentField]}
            contentField={contentField}
            onCellEdit={onCellEdit}
          />
        </EidosFileUIProvider>
      )
    )
    await act(async () => {
      container
        .querySelector("[data-eidos-file-markdown-preview]")!
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))
    })
    const markdown = container.querySelector<HTMLTextAreaElement>(
      '[data-eidos-file-markdown-editor="source"] textarea'
    )!
    const descriptionEditor = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Description"]'
    )!
    expect(markdown).not.toBeNull()
    expect(descriptionEditor).not.toBeNull()
    const descriptionRenders = fieldEditorRenderCounts.get("description")
    expect(descriptionRenders).toBeGreaterThan(0)
    const typeMarkdown = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        )!.set!.call(markdown, value)
        markdown.dispatchEvent(new Event("input", { bubbles: true }))
      })
    await typeMarkdown("# Draft one")
    await typeMarkdown("# Draft two")
    expect(markdown.value).toBe("# Draft two")
    expect(fieldEditorRenderCounts.get("description")).toBe(descriptionRenders)
    expect(container.querySelector('textarea[aria-label="Description"]')).toBe(
      descriptionEditor
    )
    await act(async () => {
      descriptionEditor.focus()
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(descriptionEditor, "Updated description")
      descriptionEditor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => descriptionEditor.blur())
    expect(onCellEdit).toHaveBeenCalledWith(
      expect.objectContaining({ description: "Stable description" }),
      description,
      "Updated description"
    )
  })

  it.each([
    ["number", "12.5", 12.5],
    ["integer", "9007199254740993", 9007199254740993n],
    ["url", "https://example.com", "https://example.com"],
  ] as const)(
    "edits mobile %s fields in place using canonical value conversion",
    async (type, draft, value) => {
      const property = {
        ...fields[0],
        id: "property",
        tableColumnName: "property",
        name: "Property",
        isRecordLabel: false,
        type,
      }
      const onCellEdit = vi.fn().mockResolvedValue({
        row: { _id: "inline", title: "Title", property: value },
      })
      await act(async () =>
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <EidosFileRecordInspector
              row={{ _id: "inline", title: "Title", property: null }}
              fields={[fields[0], property]}
              onCellEdit={onCellEdit}
            />
          </EidosFileUIProvider>
        )
      )
      const input = container.querySelector<HTMLInputElement>(
        'input[aria-label="Property"]'
      )!
      expect(input).not.toBeNull()
      await act(async () => {
        input.focus()
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, draft)
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
      await act(async () => input.blur())
      expect(onCellEdit).toHaveBeenCalledWith(
        expect.objectContaining({ _id: "inline" }),
        property,
        value
      )
      expect(document.body.querySelector(".eidos-mobile-cell-sheet")).toBeNull()
    }
  )

  it.each(["checkbox", "rating"] as const)(
    "changes mobile %s values directly without opening a picker",
    async (type) => {
      const property = {
        ...fields[0],
        id: "property",
        tableColumnName: "property",
        name: "Property",
        isRecordLabel: false,
        type,
      }
      const value = type === "checkbox" ? 1 : 4
      let finish!: () => void
      const writing = new Promise<void>((resolve) => {
        finish = resolve
      })
      const onCellEdit = vi.fn(async () => {
        await writing
        return {
          tableId: property.tableId,
          rowCount: 1,
          row: { _id: "inline", title: "Title", property: value },
        }
      })
      await act(async () =>
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <EidosFileRecordInspector
              row={{ _id: "inline", title: "Title", property: 0 }}
              fields={[fields[0], property]}
              onCellEdit={onCellEdit}
            />
          </EidosFileUIProvider>
        )
      )
      const control = container.querySelector<HTMLButtonElement>(
        type === "checkbox" ? '[role="checkbox"]' : '[aria-label="Rate 4"]'
      )!
      await act(async () => control.click())
      expect(control.disabled).toBe(true)
      await act(async () => finish())
      expect(control.disabled).toBe(false)
      expect(onCellEdit).toHaveBeenCalledWith(
        expect.objectContaining({ _id: "inline" }),
        property,
        value
      )
      expect(document.body.querySelector(".eidos-mobile-cell-sheet")).toBeNull()
    }
  )

  it("copies the full readonly value, including multiline text and zero, without editing", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    const onCellEdit = vi.fn()
    const onError = vi.fn()
    const render = async (formula: string | number) => {
      await act(async () =>
        root.render(
          <EidosFileRecordInspector
            row={{ _id: String(formula), title: "Title", done: 0, formula }}
            fields={fields}
            onCellEdit={onCellEdit}
            onError={onError}
          />
        )
      )
    }
    try {
      const text = "First line\n\nSecond line"
      await render(text)
      const copy = () =>
        container.querySelector<HTMLButtonElement>(
          'button[aria-label="Copy Formula"]'
        )!
      await act(async () => copy().click())
      expect(writeText).toHaveBeenLastCalledWith(text)
      expect(copy().title).toBe("Copied")
      await render(0)
      await act(async () => copy().click())
      expect(writeText).toHaveBeenLastCalledWith("0")
      const failure = new Error("Clipboard denied")
      writeText.mockRejectedValueOnce(failure)
      await act(async () => copy().click())
      expect(onError).toHaveBeenCalledWith(failure)
      expect(onCellEdit).not.toHaveBeenCalled()
    } finally {
      if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor)
      else Reflect.deleteProperty(navigator, "clipboard")
    }
  })

  it("summarizes multiple mobile attachments without expanding the property row", async () => {
    const files = ["first.png", "a-very-long-camera-filename.jpg"].map(
      (name, index) => ({
        name,
        uri: "assets/" + name,
        id: "0198c72d-82b5-7000-8000-00000000002" + index,
        size: "128",
        mediaType: "image/png",
      })
    )
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileRecordInspector
            row={{
              _id: "test",
              title: "Test",
              photos: encodeEidosFileValues(files),
            }}
            fields={[
              fields[0],
              {
                ...fields[0],
                id: "photos",
                name: "Photos",
                type: "file",
                tableColumnName: "photos",
                storageCodec: "json_array",
                isRecordLabel: false,
              },
            ]}
            onCellEdit={vi.fn()}
          />
        </EidosFileUIProvider>
      )
    )
    expect(
      container.querySelector(
        '[data-eidos-record-property="photos"] .eidos-mobile-record-value'
      )?.textContent
    ).toBe("first.png+1")
  })

  it("keeps one whole-field copy action in the first attachment row without asset capabilities", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    const attachments: FileEntry[] = [
      {
        id: "0198c72d-82b5-7000-8000-000000000021",
        uri: "assets/first.png",
        name: "First image.png",
        mediaType: "image/png",
        size: "1024",
      },
      {
        id: "0198c72d-82b5-7000-8000-000000000022",
        uri: "assets/second.pdf",
        name: "Second document.pdf",
        mediaType: "application/pdf",
        size: "2048",
      },
    ]
    const attachmentField: EidosFileFieldInfo = {
      ...fields[0],
      id: "attachments",
      name: "Attachments",
      type: "file",
      tableColumnName: "attachments",
      storageCodec: "json_array",
      isRecordLabel: false,
    }
    const onError = vi.fn()
    try {
      await act(async () =>
        root.render(
          <EidosFileRecordInspector
            row={{
              _id: "attachments",
              attachments: encodeEidosFileValues(attachments),
            }}
            fields={[attachmentField]}
            onError={onError}
          />
        )
      )
      const copy = container.querySelector<HTMLButtonElement>(
        '[aria-label="Copy Attachments"]'
      )!
      const entries = container.querySelectorAll(".group\\/file")
      expect(entries).toHaveLength(2)
      expect(entries[0].contains(copy)).toBe(true)
      expect(entries[1].querySelector("button")).toBeNull()
      expect(
        container.querySelectorAll('[aria-label="Copy Attachments"]')
      ).toHaveLength(1)
      await act(async () => copy.click())
      expect(writeText).toHaveBeenLastCalledWith(
        "First image.png, Second document.pdf"
      )
      expect(copy.title).toBe("Copied")
      expect(copy.querySelector('[role="status"]')?.textContent).toBe("Copied")
      const failure = new Error("Clipboard denied")
      writeText.mockRejectedValueOnce(failure)
      await act(async () => copy.click())
      expect(onError).toHaveBeenCalledWith(failure)
    } finally {
      if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor)
      else Reflect.deleteProperty(navigator, "clipboard")
    }
  })

  it("autosaves editable fields and keeps derived values readonly", async () => {
    const row = {
      _id: "row_1",
      title: "Write RFC",
      done: 0,
      formula: 2,
    }
    const onCellEdit = vi.fn(async (current, field, value) => ({
      tableId: "tasks",
      row: { ...current, [field.tableColumnName]: value },
      rowCount: 1,
    }))
    await act(async () => {
      root.render(
        <EidosFileRecordInspector
          row={row}
          fields={fields}
          onClose={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
    })

    expect(
      container.querySelector('[data-eidos-file-detail-panel="record"]')
        ?.classList
    ).toContain("eidos-file-detail-panel")
    expect(
      container.querySelector('[data-eidos-file-detail-panel="record"]')
        ?.classList
    ).toContain("eidos-file-record-panel")
    expect(
      container.querySelector<HTMLElement>("[data-eidos-file-record-title]")
        ?.style.overflowY
    ).toBe("hidden")
    const title = container.querySelector<HTMLTextAreaElement>("textarea")
    expect(title?.rows).toBe(1)
    expect(title?.classList).toContain("resize-none")
    await act(async () => {
      if (!title) return
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set
      setter?.call(title, "Ship Eidos File")
      title.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      title?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
      await Promise.resolve()
    })
    expect(onCellEdit).toHaveBeenCalledWith(row, fields[0], "Ship Eidos File")
    expect(container.textContent).toContain("Ship Eidos File")

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Done"]')?.click()
      await Promise.resolve()
    })
    const checked = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((option) => option.textContent?.trim() === "Checked")
    await act(async () => {
      checked?.click()
      await Promise.resolve()
    })
    expect(onCellEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Ship Eidos File" }),
      fields[1],
      1
    )
    expect(container.textContent).toContain("Formula")
    expect(container.textContent).toContain("2")
    expect(container.querySelectorAll("textarea")).toHaveLength(1)
  })

  it("renders disabled records as readable values and keeps URLs activatable", async () => {
    const uri = "https://example.com/published-record"
    const openNewTab = vi.fn()
    const activateUrl = vi.fn(async () => undefined)
    const urlField: EidosFileFieldInfo = {
      ...fields[0],
      name: "Website",
      type: "url",
      tableColumnName: "website",
    }

    await act(async () => {
      root.render(
        <EidosFileUIProvider
          activateUrl={activateUrl}
          urlActions={{ openNewTab, menu: () => [] }}
        >
          <EidosFileRecordInspector
            row={{ _id: "row_1", website: uri }}
            fields={[urlField]}
            disabled
            onClose={vi.fn()}
            onCellEdit={vi.fn()}
          />
        </EidosFileUIProvider>
      )
    })

    expect(container.querySelector("input, textarea, [role=switch]")).toBeNull()
    const link = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.includes(uri)
    )
    expect(link).toBeTruthy()

    await act(async () => {
      link?.click()
      await Promise.resolve()
    })
    expect(activateUrl).toHaveBeenCalledWith(uri)
    expect(link?.dataset.webUrl).toBe(uri)
    await act(async () => {
      link?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, metaKey: true })
      )
    })
    expect(openNewTab).toHaveBeenCalledWith(uri)
    expect(activateUrl).toHaveBeenCalledOnce()
  })

  it.each(["page", "panel"] as const)(
    "keeps a failed %s draft recoverable while persisted data refreshes",
    async (variant) => {
      const row = {
        _id: "row_1",
        title: "Write RFC",
        done: 0,
        formula: 2,
      }
      const savedRow = { ...row, title: "Ship Eidos File" }
      const onCellEdit = vi
        .fn()
        .mockRejectedValueOnce(new Error("Record is read-only"))
        .mockResolvedValueOnce({
          tableId: "tasks",
          row: savedRow,
          rowCount: 1,
        })
      const onError = vi.fn()
      const render = (nextRow = row) =>
        root.render(
          <EidosFileRecordInspector
            row={nextRow}
            fields={fields}
            variant={variant}
            onClose={vi.fn()}
            onCellEdit={onCellEdit}
            onError={onError}
          />
        )

      await act(async () => render())
      const title = container.querySelector<HTMLTextAreaElement>("textarea")
      await act(async () => {
        if (!title) return
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        )?.set
        setter?.call(title, "Ship Eidos File")
        title.dispatchEvent(new Event("input", { bubbles: true }))
      })
      await act(async () => {
        title?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
        await Promise.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

      expect(onCellEdit).toHaveBeenCalledOnce()
      expect(container.querySelector("header")?.textContent).not.toContain(
        "Saving"
      )
      expect(container.querySelector('header [role="status"]')).toBeNull()
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        "Record is read-only"
      )
      expect(title?.value).toBe("Ship Eidos File")
      expect(onError).not.toHaveBeenCalled()

      await act(async () => render({ ...row }))
      expect(
        container.querySelector<HTMLTextAreaElement>("textarea")?.value
      ).toBe("Ship Eidos File")

      await act(async () => {
        Array.from(container.querySelectorAll("button"))
          .find((button) => button.textContent === "Retry")
          ?.click()
        await Promise.resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

      expect(onCellEdit).toHaveBeenCalledTimes(2)
      expect(onCellEdit).toHaveBeenLastCalledWith(
        row,
        fields[0],
        "Ship Eidos File"
      )
      expect(container.querySelector('[role="alert"]')).toBeNull()
      expect(
        container.querySelector<HTMLTextAreaElement>("textarea")?.value
      ).toBe("Ship Eidos File")
    }
  )

  it("announces full-record loading and offers a recoverable load error", async () => {
    const row = {
      _id: "row_1",
      title: "Write RFC",
    }
    const onRetryLoad = vi.fn()
    const render = (loading: boolean, loadError: string | null = null) =>
      root.render(
        <EidosFileRecordInspector
          row={row}
          fields={fields}
          loading={loading}
          loadError={loadError}
          onRetryLoad={onRetryLoad}
          onClose={vi.fn()}
          onCellEdit={vi.fn()}
        />
      )

    await act(async () => render(true))

    expect(
      container
        .querySelector('[data-eidos-file-detail-panel="record"]')
        ?.getAttribute("aria-busy")
    ).toBe("true")
    expect(container.textContent).toContain("Loading record details…")
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
    expect(container.querySelector("textarea")).toBeNull()

    await act(async () => render(false, "Record no longer exists"))

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Record no longer exists"
    )
    expect(container.querySelector("textarea")).toBeNull()
    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Retry")
        ?.click()
    })
    expect(onRetryLoad).toHaveBeenCalledOnce()
  })

  it("keeps side-panel record actions focused on navigation", async () => {
    const row = { _id: "row_1", title: "Write RFC", done: 0, formula: 2 }
    const onOpenInTab = vi.fn()
    const onPreviousRecord = vi.fn()
    const onNextRecord = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileRecordInspector
          row={row}
          fields={fields}
          onClose={vi.fn()}
          onOpenInTab={onOpenInTab}
          onPreviousRecord={onPreviousRecord}
          onNextRecord={onNextRecord}
        />
      )
    })

    const panelHeader = container.querySelector<HTMLElement>(
      '[data-eidos-file-record-panel-header=""]'
    )
    expect(
      panelHeader?.querySelector('[data-eidos-file-record-id=""]')
    ).toBeNull()
    expect(
      Array.from(panelHeader?.querySelectorAll("button") ?? []).map((button) =>
        button.getAttribute("aria-label")
      )
    ).toEqual([
      "Open record in tab",
      "Previous record",
      "Next record",
      "Close record details",
    ])

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Open record in tab"]')
        ?.click()
      panelHeader
        ?.querySelector<HTMLButtonElement>('[aria-label="Previous record"]')
        ?.click()
      panelHeader
        ?.querySelector<HTMLButtonElement>('[aria-label="Next record"]')
        ?.click()
    })

    expect(onOpenInTab).toHaveBeenCalledWith(row)
    expect(onPreviousRecord).toHaveBeenCalledOnce()
    expect(onNextRecord).toHaveBeenCalledOnce()
  })

  it("uses a wider responsive field layout for a full record page", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000004",
      name: "Body",
      physicalName: "body",
      tableColumnName: "body",
      isRecordLabel: false,
    }
    const onCellEdit = vi.fn(async (current, field, value) => ({
      tableId: "tasks",
      row: { ...current, [field.tableColumnName]: value },
      rowCount: 1,
    }))
    const onPreviousRecord = vi.fn()
    const onNextRecord = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileRecordInspector
          variant="page"
          row={{
            _id: "row_1",
            title: "Write RFC",
            done: 0,
            formula: 2,
            body: "## Design\n\n**Local first.** <script>alert(1)</script>",
          }}
          fields={[...fields, contentField]}
          contentField={contentField}
          onClose={vi.fn()}
          onPreviousRecord={onPreviousRecord}
          onNextRecord={onNextRecord}
          onOpenInTab={vi.fn()}
          onCellEdit={onCellEdit}
        />
      )
    })

    const page = container.querySelector<HTMLElement>(
      '[data-eidos-file-record-layout="page"]'
    )
    expect(page?.className).toContain("absolute")
    expect(
      container.querySelector('[aria-label="Open record in tab"]')
    ).toBeNull()
    expect(
      container.querySelector('[aria-label="Close record details"]')
    ).not.toBeNull()
    const pageHeaderRow = container.querySelector<HTMLElement>(
      '[data-eidos-file-record-page-header-row=""]'
    )
    expect(
      pageHeaderRow?.querySelector('[data-eidos-file-record-title=""]')
    ).not.toBeNull()
    expect(
      pageHeaderRow?.querySelector('[aria-label="Close record details"]')
    ).not.toBeNull()
    expect(
      Array.from(pageHeaderRow?.querySelectorAll("button") ?? []).map(
        (button) =>
          button.textContent?.trim() || button.getAttribute("aria-label")
      )
    ).toEqual(["Previous record", "Next record", "Close record details"])
    expect(
      pageHeaderRow?.querySelector('[data-eidos-file-record-id=""]')
    ).toBeNull()
    expect(pageHeaderRow?.className).toContain("py-2")
    expect(pageHeaderRow?.className).toContain("max-w-[760px]")
    expect(pageHeaderRow?.className).toContain("mx-auto")
    expect(pageHeaderRow?.parentElement?.className).toContain("pt-8")
    expect(pageHeaderRow?.parentElement?.className).not.toContain("border-b")
    const pageScroll = container.querySelector<HTMLElement>(
      '[data-eidos-file-record-page-scroll=""]'
    )
    expect(pageScroll?.className).toContain("overflow-y-auto")
    expect(pageScroll?.className).toContain(
      "[scrollbar-gutter:stable_both-edges]"
    )
    expect(
      container.querySelector<HTMLElement>(
        '[aria-label="Close record details"]'
      )?.className
    ).not.toContain("fixed")
    const properties = container.querySelector<HTMLElement>(
      '[data-eidos-file-record-properties=""]'
    )
    expect(properties?.className).toContain("max-w-[760px]")
    expect(properties?.className).toContain("mx-auto")
    expect(
      properties?.querySelector<HTMLElement>(".eidos-file-record-field")
        ?.className
    ).toContain("sm:grid-cols-")
    expect(
      properties?.querySelector<HTMLElement>(".eidos-file-record-field")
        ?.className
    ).toContain("py-0.5")
    expect(
      properties?.querySelector('[data-eidos-file-field-type-icon="checkbox"]')
    ).not.toBeNull()
    expect(
      properties?.querySelector('[data-eidos-file-field-type-icon="formula"]')
    ).not.toBeNull()
    expect(properties?.textContent).not.toContain("Title")
    expect(properties?.textContent).not.toContain("Body")
    const content = container.querySelector<HTMLElement>(
      '[data-eidos-file-record-content=""]'
    )
    expect(content?.className).not.toContain("border")
    expect(content?.className).toContain("mx-auto")
    expect(
      container.querySelector(
        '[data-eidos-file-record-content=""] [data-eidos-file-field-type-icon="text"]'
      )
    ).toBeNull()
    const pageTitle = container.querySelector<HTMLTextAreaElement>(
      '[data-eidos-file-record-title=""] textarea[aria-label="Title"]'
    )
    expect(pageTitle?.className).toContain("border-0")
    expect(pageTitle?.className).toContain("text-[40px]")
    expect(container.textContent).toContain("Design")
    expect(container.textContent).toContain("Local first.")
    expect(container.querySelector("script")).toBeNull()
    expect(container.textContent).toContain("<script>alert(1)</script>")
    expect(container.textContent).not.toContain("Body")

    await act(async () => {
      pageHeaderRow
        ?.querySelector<HTMLButtonElement>('[aria-label="Previous record"]')
        ?.click()
    })
    expect(onPreviousRecord).toHaveBeenCalledOnce()

    await act(async () => {
      if (!pageTitle) return
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set
      setter?.call(pageTitle, "Updated RFC")
      pageTitle.dispatchEvent(new Event("input", { bubbles: true }))
      pageTitle.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
      await Promise.resolve()
    })
    expect(onCellEdit).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Write RFC" }),
      fields[0],
      "Updated RFC"
    )

    const previewSurface = container.querySelector<HTMLElement>(
      '[data-eidos-file-markdown-editor="preview"]'
    )
    expect(previewSurface?.className).toContain("w-full")
    await act(async () => {
      previewSurface
        ?.querySelector<HTMLElement>('[data-eidos-file-markdown-preview=""]')
        ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))
    })
    const sourceSurface = container.querySelector<HTMLElement>(
      '[data-eidos-file-markdown-editor="source"]'
    )
    const editor = container.querySelector<HTMLTextAreaElement>(
      '[data-eidos-file-markdown-editor="source"] textarea'
    )
    expect(sourceSurface?.className).toContain("w-full")
    expect(sourceSurface?.firstElementChild).toBe(editor)
    expect(sourceSurface?.textContent).not.toContain("Press ")
    expect(editor?.dataset.eidosFileMarkdownSourceEditor).toBe("host")
    expect(
      container.querySelector<HTMLElement>(
        '[data-eidos-file-record-page-scroll=""]'
      )?.className
    ).toContain("overflow-hidden")
    await act(async () => {
      if (!editor) return
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set
      setter?.call(editor, "# Updated")
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      pageHeaderRow
        ?.querySelector<HTMLButtonElement>('[aria-label="Next record"]')
        ?.click()
      await Promise.resolve()
    })
    expect(onCellEdit).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining("Design") }),
      contentField,
      "# Updated"
    )
    expect(onNextRecord).toHaveBeenCalledOnce()
  })

  it("keeps the source editor mounted after saving while the host closes the record", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0]!,
      id: "body",
      tableColumnName: "body",
      name: "Body",
      isRecordLabel: false,
    }
    const onCellEdit = vi.fn(async (previous, field, value) => ({
      tableId: "tasks",
      row: { ...previous, [field.tableColumnName]: value },
      rowCount: 1,
    }))
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        <EidosFileRecordInspector
          variant="page"
          fields={[...fields, contentField]}
          row={{ _id: "row_1", title: "Write RFC", body: "# Saved" }}
          contentField={contentField}
          onCellEdit={onCellEdit}
          onClose={onClose}
        />
      )
    })
    await act(async () => {
      container
        .querySelector("[data-eidos-file-markdown-preview]")!
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))
    })
    const editor = container.querySelector<HTMLTextAreaElement>(
      '[data-eidos-file-markdown-editor="source"] textarea'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(editor, "# Draft")
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Close record details"]'
        )!
        .click()
    })
    expect(onCellEdit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ body: "# Saved" }),
      contentField,
      "# Draft"
    )
    expect(onClose).toHaveBeenCalledOnce()
    expect(
      container.querySelector(
        '[data-eidos-file-markdown-editor="source"] textarea'
      )
    ).toBe(editor)
    expect(editor.value).toBe("# Draft")
  })

  it("keeps the content editor editable and preserves newer drafts across a save", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0]!,
      id: "body",
      tableColumnName: "body",
      name: "Body",
      isRecordLabel: false,
    }
    let finishSave!: () => void
    const onCellEdit = vi.fn(async (previous, field, value) => {
      await new Promise<void>((resolve) => {
        finishSave = resolve
      })
      return {
        tableId: "tasks",
        row: { ...previous, [field.tableColumnName]: value },
        rowCount: 1,
      }
    })
    await act(async () =>
      root.render(
        <EidosFileUIProvider markdownEditingMode="wysiwyg">
          <EidosFileRecordInspector
            variant="page"
            row={{ _id: "row-1", title: "Title", body: "Initial" }}
            fields={[...fields, contentField]}
            contentField={contentField}
            onCellEdit={onCellEdit}
          />
        </EidosFileUIProvider>
      )
    )
    const editor = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Markdown content"]'
    )!
    const scroll = container.querySelector<HTMLElement>(
      "[data-eidos-file-record-page-scroll]"
    )!
    scroll.scrollTop = 360
    const type = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        )!.set!.call(editor, value)
        editor.dispatchEvent(new Event("input", { bubbles: true }))
      })
    await type("Saved draft")
    await act(async () =>
      editor.dispatchEvent(
        new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true })
      )
    )
    expect(onCellEdit).toHaveBeenCalledWith(
      expect.any(Object),
      contentField,
      "Saved draft"
    )
    expect(editor.disabled).toBe(false)
    expect(
      container.querySelector('textarea[aria-label="Markdown content"]')
    ).toBe(editor)
    await type("Continued typing during save")
    await act(async () => finishSave())
    expect(editor.value).toBe("Continued typing during save")
    expect(editor.disabled).toBe(false)
    expect(scroll.scrollTop).toBe(360)
    expect(
      container.querySelector('textarea[aria-label="Markdown content"]')
    ).toBe(editor)
  })

  it("keeps record navigation available on a readonly full page", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000004",
      name: "Body",
      tableColumnName: "body",
      isRecordLabel: false,
    }
    const onPreviousRecord = vi.fn()
    const onNextRecord = vi.fn()

    await act(async () => {
      root.render(
        <EidosFileRecordInspector
          variant="page"
          row={{ _id: "row_2", title: "Read RFC", body: "Content" }}
          fields={[fields[0], contentField]}
          contentField={contentField}
          disabled
          onClose={vi.fn()}
          onPreviousRecord={onPreviousRecord}
          onNextRecord={onNextRecord}
        />
      )
    })

    const previous = container.querySelector<HTMLButtonElement>(
      '[aria-label="Previous record"]'
    )
    const next = container.querySelector<HTMLButtonElement>(
      '[aria-label="Next record"]'
    )
    expect(previous?.disabled).toBe(false)
    expect(next?.disabled).toBe(false)

    await act(async () => {
      previous?.click()
      next?.click()
    })
    expect(onPreviousRecord).toHaveBeenCalledOnce()
    expect(onNextRecord).toHaveBeenCalledOnce()
  })

  it("keeps writable Content directly editable in WYSIWYG mode", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000004",
      name: "Body",
      tableColumnName: "body",
      isRecordLabel: false,
    }
    const onCellEdit = vi.fn(async (current, field, value) => ({
      tableId: "tasks",
      row: { ...current, [field.tableColumnName]: value },
      rowCount: 1,
    }))

    await act(async () => {
      root.render(
        <EidosFileUIProvider markdownEditingMode="wysiwyg">
          <EidosFileRecordInspector
            variant="page"
            row={{ _id: "row_2", title: "Direct edit", body: "# Content" }}
            fields={[fields[0], contentField]}
            contentField={contentField}
            onCellEdit={onCellEdit}
          />
        </EidosFileUIProvider>
      )
    })

    expect(
      container.querySelector('[data-eidos-file-markdown-editor="wysiwyg"]')
    ).not.toBeNull()
    expect(
      container.querySelector('[data-eidos-file-markdown-editor="preview"]')
    ).toBeNull()
    const body = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Markdown content"]'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set?.call(body, "Unsaved body")
      body.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const title = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Title"]'
    )!
    await act(async () => {
      title.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      )
    })
    expect(body.dataset.focusToken).toBe("1")
    expect(body.value).toBe("Unsaved body")
    expect(
      container.querySelector('[data-eidos-file-record-page-scroll=""]')
        ?.className
    ).toContain("overflow-y-auto")
    expect(
      container.querySelector('[data-eidos-file-record-content=""]')?.className
    ).not.toContain("flex-1")
    expect(
      container.querySelector('[data-eidos-file-record-content=""]')?.className
    ).not.toContain("max-w-[760px]")
    expect(
      container.querySelector('[data-eidos-file-record-content=""]')?.className
    ).toContain("max-w-none")
    expect(
      container
        .querySelector('[data-eidos-file-record-content=""]')
        ?.closest("article")?.className
    ).not.toContain("max-w-[960px]")
    expect(
      container.querySelector('[data-eidos-file-record-page-header-row=""]')
        ?.className
    ).toContain("max-w-[760px]")
  })

  it("resolves document-local Content images against the Host base URL", async () => {
    const contentField: EidosFileFieldInfo = {
      ...fields[0],
      id: "0198c72d-82b5-7000-8000-000000000004",
      name: "Body",
      tableColumnName: "body",
      isRecordLabel: false,
    }

    await act(async () => {
      root.render(
        <EidosFileUIProvider contentImageBaseUrl="/api/assets/file/">
          <EidosFileRecordInspector
            variant="page"
            row={{
              _id: "row_image",
              title: "Images",
              body: "![Cover](assets/cover.png)",
            }}
            fields={[fields[0], contentField]}
            contentField={contentField}
          />
        </EidosFileUIProvider>
      )
    })

    expect(
      container.querySelector<HTMLImageElement>("img")?.getAttribute("src")
    ).toBe("/api/assets/file/assets/cover.png")
  })

  it("exposes relation search as a keyboard-navigable combobox", async () => {
    const adaId = "0198c72d-82b5-7968-b163-98be4b7477df"
    const graceId = "0198c72d-82b5-7969-8163-98be4b7477df"
    const ownersField: EidosFileFieldInfo = {
      id: "0198c72d-82b5-7000-8000-000000000004",
      tableId: "0198c72d-82b5-7000-8000-000000000010",
      name: "Owners",
      type: "relation",
      tableName: "tb_tasks",
      tableColumnName: "owners",
      property: {
        targetTableId: "people",
        targetField: "title",
        multiple: true,
      },
      storageCodec: "json_array",
      valueKind: "relation",
      isHidden: false,
      isDerived: false,
      sourceTableColumnName: null,
      dependsOn: null,
    }
    const row = { _id: "row_1", title: "Write RFC", owners: null }
    const onCellEdit = vi.fn(async (current, field, value) => ({
      tableId: "tasks",
      row: { ...current, [field.tableColumnName]: value },
      rowCount: 1,
    }))
    const onSearchRelation = vi.fn().mockResolvedValue([
      { id: adaId, title: "Ada Lovelace" },
      { id: graceId, title: "Grace Hopper" },
    ])

    await act(async () => {
      root.render(
        <EidosFileRecordInspector
          row={row}
          fields={[fields[0], ownersField]}
          onClose={vi.fn()}
          onCellEdit={onCellEdit}
          onSearchRelation={onSearchRelation}
        />
      )
    })
    act(() => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Owners"]')
        ?.click()
    })
    await act(async () => {
      await vi.waitFor(() => expect(onSearchRelation).toHaveBeenCalledOnce())
      await Promise.resolve()
    })

    const combobox = document.body.querySelector<HTMLInputElement>(
      '[role="combobox"][aria-label="Search relation records"]'
    )
    const listbox = document.body.querySelector<HTMLElement>(
      '[role="listbox"][aria-label="Relation records"]'
    )
    expect(combobox?.getAttribute("aria-controls")).toBe(listbox?.id)
    expect(listbox?.querySelectorAll('[role="option"]')).toHaveLength(2)

    act(() => {
      combobox?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "End" })
      )
    })
    expect(combobox?.getAttribute("aria-activedescendant")).toBe(
      listbox?.querySelectorAll<HTMLElement>('[role="option"]')[1]?.id
    )
    await act(async () => {
      combobox?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Enter" })
      )
      await Promise.resolve()
    })

    expect(onCellEdit).not.toHaveBeenCalled()
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent === "Done")
        ?.click()
    })
    expect(onCellEdit).toHaveBeenCalledWith(
      row,
      ownersField,
      JSON.stringify([graceId])
    )
  })

  it("does not expose an editor for a Runtime-readonly inverse Relation", async () => {
    const inverseRelation: EidosFileFieldInfo = {
      id: "0198c72d-82b5-7000-8000-000000000005",
      tableId: "0198c72d-82b5-7000-8000-000000000010",
      name: "Referenced by",
      type: "relation",
      tableName: "tb_tasks",
      tableColumnName: "referenced_by",
      property: {
        direction: "inverse",
        targetTableId: "notes",
        sourceFieldId: "note-task",
        multiple: true,
      },
      storageCodec: "relation",
      valueKind: "relation",
      writable: false,
      isHidden: false,
      isDerived: false,
      sourceTableColumnName: null,
      dependsOn: null,
    }
    const onSearchRelation = vi.fn().mockResolvedValue([])
    await act(async () => {
      root.render(
        <EidosFileRecordInspector
          row={{
            _id: "row_1",
            title: "Write RFC",
            referenced_by: null,
          }}
          fields={[fields[0]!, inverseRelation]}
          onClose={vi.fn()}
          onCellEdit={vi.fn()}
          onSearchRelation={onSearchRelation}
        />
      )
    })

    expect(
      container.querySelector('button[aria-label="Referenced by"]')
    ).toBeNull()
    expect(container.textContent).toContain("Empty")
    expect(onSearchRelation).not.toHaveBeenCalled()
  })
})
