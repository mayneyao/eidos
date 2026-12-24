// @vitest-environment jsdom

import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import type { EidosFileFieldInfo } from "@eidos.space/eidos-file"
import {
  decodeEidosFileRelationIds,
  encodeEidosFileRelationIds,
} from "@eidos.space/eidos-file"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { EidosFileUIProvider } from "./context"
import { EidosFileRecordRelationEditor } from "./eidos-file-record-relation-editor"

const ADA_ID = "0198c72d-82b5-7968-b163-98be4b7477df"
const GRACE_ID = "0198c72d-82b5-7969-8163-98be4b7477df"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const field: EidosFileFieldInfo = {
  id: "0198c72d-82b5-7000-8000-000000000001",
  tableId: "0198c72d-82b5-7000-8000-000000000010",
  name: "Owners",
  type: "relation",
  tableName: "tb_projects",
  tableColumnName: "owners",
  property: {
    targetTableId: "people",
    targetField: "title",
    multiple: true,
  },
  storageCodec: "relation",
  valueKind: "relation",
  isHidden: false,
  isDerived: false,
  sourceTableColumnName: null,
  dependsOn: null,
}

describe("EidosFileRecordRelationEditor", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("searches and links records by stable row id", async () => {
    const onChange = vi.fn(async (_value: string | null) => undefined)
    const onSearch = vi.fn(async () => [
      { id: ADA_ID, title: "Ada Lovelace" },
      { id: GRACE_ID, title: "Grace Hopper" },
    ])
    await act(async () => {
      root.render(
        <EidosFileRecordRelationEditor
          row={{
            _id: "project_1",
            owners: encodeEidosFileRelationIds([ADA_ID]),
            owners__display: JSON.stringify([
              { id: ADA_ID, title: "Ada Lovelace" },
            ]),
          }}
          field={field}
          disabled={false}
          onChange={onChange}
          onSearch={onSearch}
        />
      )
    })

    act(() => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Owners"]')
        ?.click()
    })
    await act(async () => {
      await vi.waitFor(() => expect(onSearch).toHaveBeenCalledWith(field, ""), {
        interval: 5,
        timeout: 1_000,
      })
    })
    await act(async () => {
      Array.from(document.body.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("Grace Hopper"))
        ?.click()
      await Promise.resolve()
    })

    expect(decodeEidosFileRelationIds(onChange.mock.calls[0]?.[0])).toEqual([
      ADA_ID,
      GRACE_ID,
    ])
  })

  it("uses a readable state instead of exposing an unresolved row id", async () => {
    await act(async () => {
      root.render(
        <EidosFileRecordRelationEditor
          row={{
            _id: "project_1",
            owners: encodeEidosFileRelationIds([ADA_ID]),
            owners__display: "[]",
          }}
          field={field}
          disabled={false}
          onChange={vi.fn(async () => undefined)}
          onSearch={vi.fn(async () => [])}
        />
      )
    })

    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label="Owners"]'
    )
    expect(trigger?.textContent).toContain("Unavailable record")
    expect(trigger?.textContent).not.toContain(ADA_ID)
  })

  it("keeps the inline single-relation picker searchable after a selection", async () => {
    const onChange = vi.fn(async () => undefined)
    const onSearch = vi.fn(async () => [{ id: ADA_ID, title: "Ada Lovelace" }])
    await act(async () =>
      root.render(
        <EidosFileRecordRelationEditor
          inline
          row={{ _id: "project_1", owners: null }}
          field={{ ...field, property: { ...field.property, multiple: false } }}
          disabled={false}
          onChange={onChange}
          onSearch={onSearch}
        />
      )
    )
    await act(async () => {
      await vi.waitFor(() => expect(onSearch).toHaveBeenCalled(), {
        interval: 5,
      })
    })
    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("Ada Lovelace"))
        ?.click()
    })
    expect(onChange).toHaveBeenCalled()
    expect(
      container
        .querySelector('[role="combobox"]')
        ?.getAttribute("aria-expanded")
    ).toBe("true")
    expect(container.querySelector('[role="listbox"]')).not.toBeNull()
  })

  it.each([true, false])(
    "keeps mobile draft labels across search and previews without selecting (multiple %s)",
    async (multiple) => {
      const openRelationRecord = vi.fn()
      const mobileField = {
        ...field,
        property: { ...field.property, multiple },
      }
      const ada = { id: ADA_ID, title: "Ada Lovelace" }
      const grace = { id: GRACE_ID, title: "Grace Hopper" }
      const search = vi.fn(async (_: EidosFileFieldInfo, query: string) =>
        query === "Ada" ? [ada] : [ada, grace]
      )
      function Harness() {
        const [owners, setOwners] = useState<string | null>(
          encodeEidosFileRelationIds([ADA_ID])
        )
        return (
          <EidosFileUIProvider
            interactionMode="mobile"
            openRelationRecord={openRelationRecord}
          >
            <EidosFileRecordRelationEditor
              inline
              disabled={false}
              row={{
                _id: "one",
                owners,
                owners__display: JSON.stringify([ada]),
              }}
              field={mobileField}
              onSearch={search}
              onChange={async (ids) => setOwners(ids)}
            />
          </EidosFileUIProvider>
        )
      }
      await act(async () => root.render(<Harness />))
      await act(async () => {
        await vi.waitFor(() => expect(search).toHaveBeenCalled(), {
          interval: 5,
        })
      })
      const chips = () =>
        container.querySelector(".eidos-mobile-selected-options")?.textContent
      act(() =>
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="Open linked record Grace Hopper"]'
          )!
          .click()
      )
      expect(openRelationRecord).toHaveBeenCalledWith({
        title: grace.title,
        rowId: GRACE_ID,
        tableId: "people",
      })
      expect(chips()).toBe("Ada Lovelace")
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            "[role=option][aria-selected=false]"
          )!
          .click()
      )
      expect(chips()).toBe(
        multiple ? "Ada LovelaceGrace Hopper" : "Grace Hopper"
      )
      const input = container.querySelector("input")!
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, "Ada")
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
      expect(container.querySelectorAll("[role=option]")).toHaveLength(0)
      await act(async () => {
        await vi.waitFor(
          () => expect(search).toHaveBeenCalledWith(mobileField, "Ada"),
          { interval: 10 }
        )
      })
      expect(container.querySelectorAll("[role=option]")).toHaveLength(1)
      expect(chips()).toContain("Grace Hopper")
    }
  )

  it("opens an already linked record without changing the relation", async () => {
    const openRelationRecord = vi.fn()
    const onChange = vi.fn(async (_value: string | null) => undefined)
    await act(async () => {
      root.render(
        <EidosFileUIProvider openRelationRecord={openRelationRecord}>
          <EidosFileRecordRelationEditor
            row={{
              _id: "project_1",
              owners: encodeEidosFileRelationIds([ADA_ID]),
              owners__display: JSON.stringify([
                { id: ADA_ID, title: "Ada Lovelace" },
              ]),
            }}
            field={field}
            disabled={false}
            onChange={onChange}
            onSearch={vi.fn(async () => [])}
          />
        </EidosFileUIProvider>
      )
    })

    act(() => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Owners"]')
        ?.click()
    })
    act(() => {
      document.body
        .querySelector<HTMLButtonElement>(
          '[aria-label="Open linked record Ada Lovelace"]'
        )
        ?.click()
    })

    expect(openRelationRecord).toHaveBeenCalledWith({
      tableId: "people",
      rowId: ADA_ID,
      title: "Ada Lovelace",
    })
    expect(onChange).not.toHaveBeenCalled()
    expect(document.body.querySelector('[role="listbox"]')).toBeNull()
  })
})
