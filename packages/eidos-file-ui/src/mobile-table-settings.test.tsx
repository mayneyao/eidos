import React, { act } from "react"
import { createRoot } from "react-dom/client"
import type {
  EidosFileFieldInfo,
  EidosFileSnapshot,
  EidosFileTableSnapshot,
} from "@eidos.space/eidos-file"
import type { EidosFileEditorDataSource } from "./data-source"
import { MobileTableSettings } from "./mobile-table-settings"
import { EidosFileUIProvider } from "./context"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

function field(partial: Partial<EidosFileFieldInfo>): EidosFileFieldInfo {
  return {
    id: "title",
    tableId: "table",
    name: "Title",
    type: "text",
    tableName: "tasks",
    tableColumnName: "title",
    property: null,
    storageCodec: "scalar",
    valueKind: "source",
    isHidden: false,
    isDerived: false,
    sourceTableColumnName: null,
    dependsOn: null,
    ...partial,
  }
}

const table: EidosFileTableSnapshot = {
  table: {
    id: "table",
    name: "Bookshops",
    rawTableName: "bookshops",
    position: 0,
    icon: null,
    description: "Old description",
    createdAt: "",
    updatedAt: "",
    contentFieldId: "notes",
  } as EidosFileTableSnapshot["table"],
  fields: [
    field({ id: "title", name: "名称", isRecordLabel: true }),
    field({
      id: "notes",
      name: "随手记",
      tableColumnName: "notes",
    }),
    field({
      id: "remark",
      name: "备注",
      tableColumnName: "remark",
    }),
  ],
  views: [],
  rowCount: 0,
}

it("stacks labels, defers picker choice to Confirm, and keeps create semantics", async () => {
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const updates: unknown[] = []
  const source = {
    getSnapshot: async () => ({ tables: [table] }) as EidosFileSnapshot,
    updateTable: async (_id: string, patch: unknown) => {
      updates.push(patch)
      return { tables: [table] } as EidosFileSnapshot
    },
  } as unknown as EidosFileEditorDataSource
  const click = async (element: Element) => {
    await act(async () => {
      ;(element as HTMLElement).click()
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
  }
  try {
    await act(async () => {
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <MobileTableSettings
            source={source}
            table={table}
            onSnapshot={() => {}}
            onSelect={() => {}}
          />
        </EidosFileUIProvider>
      )
    })
    await act(async () => {
      window.eidosManageTables?.("edit")
    })
    const form = document.querySelector(".mobile-table-settings")!
    expect(form).not.toBeNull()
    expect(
      document.querySelector('input[aria-label="Table name"]')
    ).not.toBeNull()
    expect(
      document.querySelector<HTMLButtonElement>(
        'button.mobile-table-selector[aria-label="Content field"]'
      )?.textContent
    ).toContain("随手记")

    await click(document.querySelector('button[aria-label="Content field"]')!)
    const picker = document.querySelector(".mobile-table-picker")!
    expect(picker).not.toBeNull()
    const remark = picker.querySelector('[role="radio"]')
    const radios = Array.from(picker.querySelectorAll('[role="radio"]'))
    const remarkRadio = radios.find((r) => r.textContent?.includes("备注"))!
    expect(remark).not.toBeNull()
    await click(remarkRadio)
    // Draft only: trigger still shows the applied value before Confirm.
    expect(
      document.querySelectorAll("button.mobile-table-selector").item(1)
        .textContent
    ).toContain("随手记")
    await click(picker.querySelector(".mobile-table-picker-confirm")!)
    expect(
      document.querySelector('button[aria-label="Content field"]')?.textContent
    ).toContain("备注")

    await click(form.querySelector(".mobile-table-save")!)
    expect(updates).toEqual([
      expect.objectContaining({ contentFieldId: "remark" }),
    ])
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
