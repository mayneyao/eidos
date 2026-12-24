import {
  encodeEidosFileAttachmentPaths,
  type EidosFileFieldInfo,
  type EidosFileRow,
} from "@eidos.space/eidos-file"
import { describe, expect, it } from "vitest"

import {
  eidosFileRecordFieldText,
  mobileFieldDateText,
  recordDisplayText,
} from "./eidos-file-record-format"

describe("mobile field dates", () => {
  it("keeps date-only values independent of the host zone", () => {
    expect(
      mobileFieldDateText("2026-01-01", "date", "America/Los_Angeles")
    ).toBe("2026/01/01")
  })

  it("shows the local day and preserves nonzero seconds", () => {
    expect(
      mobileFieldDateText("2026-12-31T16:05:00Z", "datetime", "Asia/Shanghai")
    ).toBe("2027/01/01 00:05")
    expect(
      mobileFieldDateText("2026-12-31T16:05:09Z", "datetime", "Asia/Shanghai")
    ).toBe("2027/01/01 00:05:09")
  })

  it("keeps invalid timestamps readable and distinguishes missing values", () => {
    expect(mobileFieldDateText("unavailable", "datetime")).toBe("unavailable")
    expect(mobileFieldDateText(null, "date")).toBeNull()
  })
})

function field(
  type: EidosFileFieldInfo["type"],
  tableColumnName: string,
  property: Record<string, unknown> | null = null
): EidosFileFieldInfo {
  return {
    id: `0198c72d-82b5-7000-8000-${tableColumnName.length.toString().padStart(12, "0")}`,
    tableId: "0198c72d-82b5-7000-8000-000000000010",
    name: tableColumnName,
    type,
    tableName: "tb_tasks",
    tableColumnName,
    property,
    storageCodec: "scalar",
    valueKind: "source",
    isHidden: false,
    isDerived: false,
    sourceTableColumnName: null,
    dependsOn: null,
  }
}

describe("eidosFileRecordFieldText", () => {
  const ownerId = "0198c72d-82b5-7968-b163-98be4b7477df"
  const row: EidosFileRow = {
    _id: "row_1",
    title: "Ship Eidos File",
    status: "In progress",
    owners: JSON.stringify([ownerId]),
    owners__display: JSON.stringify([{ id: ownerId, title: "Ada" }]),
    files: encodeEidosFileAttachmentPaths(["assets/spec.pdf"]),
  }

  it("formats derived values for display without changing copied values", () => {
    const number = field("formula", "amount", { displayType: "number" })
    const flag = field("formula", "ready", { displayType: "checkbox" })
    const record = { ...row, amount: 51160.600000000006, ready: false }
    const t = (key: string) => (key === "Unchecked" ? "未勾选" : key)
    expect(recordDisplayText(record, number, t, "zh")).toBe("51,160.6")
    expect(recordDisplayText(record, flag, t, "zh")).toBe("未勾选")
    expect(
      recordDisplayText(
        record,
        { ...number, property: { displayType: "number", precision: 12 } },
        t,
        "en"
      )
    ).toBe("51,160.600000000006")
    expect(eidosFileRecordFieldText(record, number)).toBe("51160.600000000006")
    expect(eidosFileRecordFieldText(record, flag)).toBe("false")
  })

  it("renders the direct select value", () => {
    expect(
      eidosFileRecordFieldText(
        row,
        field("select", "status", {
          options: [{ value: "In progress", color: "blue" }],
        })
      )
    ).toBe("In progress")
  })

  it("renders relation titles and file paths", () => {
    expect(eidosFileRecordFieldText(row, field("relation", "owners"))).toBe(
      "Ada"
    )
    expect(eidosFileRecordFieldText(row, field("file", "files"))).toBe(
      "spec.pdf"
    )
  })

  it("formats system timestamps as local date-time values", () => {
    const created = {
      ...field("created-time", "_created_time"),
      valueKind: "system" as const,
      isHidden: true,
    }
    const value = "2026-07-14T08:30:00.000Z"
    expect(
      eidosFileRecordFieldText({ ...row, _created_time: value }, created)
    ).toBe(new Date(value).toLocaleString())
  })

  it("formats date-time values in the Host-selected time zone", () => {
    const created = {
      ...field("created-time", "_created_time"),
      valueKind: "system" as const,
      isHidden: true,
    }
    const value = "2026-01-01T00:30:00.000Z"
    expect(
      eidosFileRecordFieldText(
        { ...row, _created_time: value },
        created,
        "America/Los_Angeles"
      )
    ).toBe(
      new Date(value).toLocaleString(undefined, {
        timeZone: "America/Los_Angeles",
      })
    )
  })
})
