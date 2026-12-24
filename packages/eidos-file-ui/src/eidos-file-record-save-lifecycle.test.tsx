// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  EidosFileFieldInfo,
  EidosFileRow,
  EidosFileSqlPrimitive,
} from "@eidos.space/eidos-file"
import { EidosFileUIProvider } from "./context"
import { EidosFileRecordInspector } from "./eidos-file-record-inspector"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value() {},
})

const titleField: EidosFileFieldInfo = {
  id: "title",
  tableId: "tasks",
  tableName: "tasks",
  name: "Title",
  type: "text",
  tableColumnName: "title",
  property: null,
  storageCodec: "scalar",
  valueKind: "source",
  isHidden: false,
  isDerived: false,
  isRecordLabel: true,
  sourceTableColumnName: null,
  dependsOn: null,
}
const bodyField: EidosFileFieldInfo = {
  ...titleField,
  id: "body",
  name: "Body",
  tableColumnName: "body",
  isRecordLabel: false,
}
const fields = [titleField, bodyField]

type PendingSave = () => Promise<boolean>

function typeInto(textarea: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value"
  )!.set!.call(textarea, value)
  textarea.dispatchEvent(new Event("input", { bubbles: true }))
}

describe("record content pending-edit save callback (#457)", () => {
  let container: HTMLDivElement
  let root: Root
  let saves: Map<string, PendingSave>
  let onPending: (id: string, pending: boolean, save?: PendingSave) => void

  const bodyTextarea = () =>
    container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Markdown content"]'
    )!

  const registeredSave = () => {
    expect(saves.size).toBe(1)
    return [...saves.values()][0]!
  }

  beforeEach(async () => {
    await import("./eidos-file-markdown-source-editor")
    saves = new Map()
    onPending = (id, pending, save) => {
      // Mirror Lite's PendingEditSaveRegistry.update: pending without a
      // save callback drops any previously retained callback.
      if (pending && save) saves.set(id, save)
      else saves.delete(id)
    }
    container = document.createElement("div")
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  async function renderInspector(
    onCellEdit: (
      row: EidosFileRow,
      field: EidosFileFieldInfo,
      value: EidosFileSqlPrimitive
    ) => Promise<{ tableId: string; row: EidosFileRow; rowCount: number }>,
    disabled = false
  ) {
    await act(async () => {
      root.render(
        <EidosFileUIProvider
          markdownEditingMode="wysiwyg"
          onPendingEditChange={onPending}
        >
          <EidosFileRecordInspector
            variant="page"
            row={{ _id: "row-1", title: "Entry", body: "Initial text" }}
            fields={fields}
            contentField={bodyField}
            onCellEdit={onCellEdit}
            disabled={disabled}
          />
        </EidosFileUIProvider>
      )
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }

  it("registers a stable save callback that persists the latest draft", async () => {
    const onCellEdit = vi.fn(
      async (row: EidosFileRow, field: EidosFileFieldInfo, value: unknown) => ({
        tableId: "tasks",
        row: { ...row, [field.tableColumnName]: value as string },
        rowCount: 1,
      })
    )
    await renderInspector(onCellEdit)
    expect(saves.size).toBe(0)

    await act(async () => typeInto(bodyTextarea(), "First draft"))
    const firstSave = registeredSave()
    await act(async () => typeInto(bodyTextarea(), "Latest draft"))
    expect(registeredSave()).toBe(firstSave)
    expect(onCellEdit).not.toHaveBeenCalled()

    let result = false
    await act(async () => {
      result = await firstSave()
    })
    expect(result).toBe(true)
    expect(onCellEdit).toHaveBeenCalledTimes(1)
    expect(onCellEdit).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "row-1" }),
      bodyField,
      "Latest draft"
    )
  })

  it("returns false when the save fails without writing again concurrently", async () => {
    const onCellEdit = vi.fn(async () => {
      throw new Error("Disk full")
    })
    await renderInspector(onCellEdit)
    await act(async () => typeInto(bodyTextarea(), "Unsaved draft"))

    const save = registeredSave()
    let result = true
    await act(async () => {
      result = await save()
    })
    expect(result).toBe(false)
    expect(onCellEdit).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Disk full"
    )
  })

  it("serializes a second save requested while the first is in flight, then saves the newest draft", async () => {
    let releaseFirst!: () => void
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const savedValues: string[] = []
    const onCellEdit = vi.fn(
      async (row: EidosFileRow, _field: EidosFileFieldInfo, value: unknown) => {
        const text = String(value)
        savedValues.push(text)
        if (savedValues.length === 1) await firstBlocked
        return {
          tableId: "tasks",
          row: { ...row, body: text },
          rowCount: 1,
        }
      }
    )
    await renderInspector(onCellEdit)
    await act(async () => typeInto(bodyTextarea(), "Version one"))
    const save = registeredSave()

    let firstResult: Promise<boolean> | undefined
    act(() => {
      firstResult = save()
    })
    expect(savedValues).toEqual(["Version one"])

    await act(async () => typeInto(bodyTextarea(), "Version two"))
    let secondResult: Promise<boolean> | undefined
    act(() => {
      secondResult = save()
    })
    expect(savedValues).toEqual(["Version one"])

    await act(async () => releaseFirst())
    await expect(firstResult).resolves.toBe(true)
    await expect(secondResult).resolves.toBe(true)
    expect(savedValues).toEqual(["Version one", "Version two"])
    expect(onCellEdit).toHaveBeenCalledTimes(2)
  })

  it("does not save on unmount; the host owns invoking the registered callback", async () => {
    const onCellEdit = vi.fn(
      async (row: EidosFileRow, field: EidosFileFieldInfo, value: unknown) => ({
        tableId: "tasks",
        row: { ...row, [field.tableColumnName]: value as string },
        rowCount: 1,
      })
    )
    await renderInspector(onCellEdit)
    await act(async () => typeInto(bodyTextarea(), "Draft before unmount"))
    expect(saves.size).toBe(1)

    await act(async () => root.render(null))
    expect(onCellEdit).not.toHaveBeenCalled()
    expect(saves.size).toBe(0)
  })

  it("registers no save callback when the inspector is disabled (read-only)", async () => {
    const onCellEdit = vi.fn(
      async (row: EidosFileRow, field: EidosFileFieldInfo, value: unknown) => ({
        tableId: "tasks",
        row: { ...row, [field.tableColumnName]: value as string },
        rowCount: 1,
      })
    )
    await renderInspector(onCellEdit, true)
    expect(
      container.querySelector('textarea[aria-label="Markdown content"]')
    ).toBeNull()
    expect(saves.size).toBe(0)
    expect(onCellEdit).not.toHaveBeenCalled()
  })

  it("keeps returning false on repeated failures, then retries the same draft to success", async () => {
    let attempts = 0
    const onCellEdit = vi.fn(
      async (row: EidosFileRow, field: EidosFileFieldInfo, value: unknown) => {
        attempts += 1
        if (attempts <= 2) throw new Error("Disk full")
        return {
          tableId: "tasks",
          row: { ...row, [field.tableColumnName]: value as string },
          rowCount: 1,
        }
      }
    )
    await renderInspector(onCellEdit)
    await act(async () => typeInto(bodyTextarea(), "Retry me"))
    const save = registeredSave()

    let first = true
    await act(async () => {
      first = await save()
    })
    expect(first).toBe(false)

    let second = true
    await act(async () => {
      second = await save()
    })
    expect(second).toBe(false)
    expect(onCellEdit).toHaveBeenCalledTimes(2)

    let third = false
    await act(async () => {
      third = await save()
    })
    expect(third).toBe(true)
    expect(onCellEdit).toHaveBeenCalledTimes(3)
    expect(onCellEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ _id: "row-1" }),
      bodyField,
      "Retry me"
    )
  })

  it("retains the save callback after a failed body save so re-navigation flushes it", async () => {
    let locked = true
    const onCellEdit = vi.fn(
      async (row: EidosFileRow, field: EidosFileFieldInfo, value: unknown) => {
        if (locked) throw new Error("database is locked")
        return {
          tableId: "tasks",
          row: { ...row, [field.tableColumnName]: value as string },
          rowCount: 1,
        }
      }
    )
    await renderInspector(onCellEdit)
    await act(async () =>
      typeInto(bodyTextarea(), "Typed before switching file")
    )

    // First navigation attempt hits the write lock and must be refused.
    let blocked = true
    await act(async () => {
      blocked = await registeredSave()()
    })
    expect(blocked).toBe(false)
    expect(container.textContent).toContain("database is locked")
    // The optimistic row makes the draft look clean; the callback must
    // nevertheless stay registered while the failure is unresolved.
    expect(bodyTextarea().value).toBe("Typed before switching file")
    expect(saves.size).toBe(1)

    locked = false
    let flushed = false
    await act(async () => {
      flushed = await registeredSave()()
    })
    expect(flushed).toBe(true)
    expect(onCellEdit).toHaveBeenCalledTimes(2)
    expect(onCellEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ _id: "row-1" }),
      bodyField,
      "Typed before switching file"
    )
    expect(container.textContent).not.toContain("database is locked")
  })

  it("retains the save callback while a body save is in flight so a second navigation waits for it", async () => {
    let releaseSave!: () => void
    const saveBlocked = new Promise<void>((resolve) => {
      releaseSave = resolve
    })
    const onCellEdit = vi.fn(
      async (row: EidosFileRow, field: EidosFileFieldInfo, value: unknown) => {
        await saveBlocked
        return {
          tableId: "tasks",
          row: { ...row, [field.tableColumnName]: value as string },
          rowCount: 1,
        }
      }
    )
    await renderInspector(onCellEdit)
    await act(async () => typeInto(bodyTextarea(), "Saving draft"))

    let firstNavigation: Promise<boolean> | undefined
    act(() => {
      firstNavigation = registeredSave()()
    })
    expect(onCellEdit).toHaveBeenCalledTimes(1)
    // Re-read from the registry like the real host: the callback must
    // still be there while saving, otherwise a second click slips through.
    expect(saves.size).toBe(1)
    let secondNavigation: Promise<boolean> | undefined
    act(() => {
      secondNavigation = registeredSave()()
    })
    expect(secondNavigation).toBe(firstNavigation)

    await act(async () => releaseSave())
    await expect(firstNavigation).resolves.toBe(true)
    await expect(secondNavigation).resolves.toBe(true)
    expect(onCellEdit).toHaveBeenCalledTimes(1)
  })
})
