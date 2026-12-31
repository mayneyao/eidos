import type {
  EidosFileSnapshot,
  EidosFileTableSnapshot,
} from "@eidos.space/eidos-file"

import {
  openEidosLiteFileRuntime,
  type EidosLiteFileRuntime,
} from "./eidos-file-runtime"

const TEST_TABLE_NAME = "__eidos_lite_copy_writes_verification__"
const TEST_VIEW_WIDTH = 2.0944444444444446
const TEST_LABEL_INITIAL = "copy-writes-initial"
const TEST_LABEL_UPDATED = "copy-writes-updated"
const TEST_TAGS_INITIAL = JSON.stringify([
  "copy-writes-alpha",
  "copy-writes-beta",
])
const TEST_TAGS_UPDATED = JSON.stringify([
  "copy-writes-beta",
  "copy-writes-gamma",
])

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requireTableById(
  snapshot: EidosFileSnapshot,
  tableId: string
): EidosFileTableSnapshot {
  const table = snapshot.tables.find((entry) => entry.table.id === tableId)
  invariant(table, "Test table is missing")
  return table
}

function requireView(
  table: EidosFileTableSnapshot,
  viewId: string
): EidosFileTableSnapshot["views"][number] {
  const view = table.views.find((entry) => entry.id === viewId)
  invariant(view, "Test view is missing")
  return view
}

function optionNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((option) => {
    if (!isRecord(option) || typeof option.name !== "string") return []
    return [option.name]
  })
}

export async function verifyCopyWrites(filePath: string): Promise<void> {
  let runtime: EidosLiteFileRuntime | undefined
  let tableId: string | undefined

  try {
    runtime = await openEidosLiteFileRuntime(filePath)
    const before = await runtime.source.getSnapshot()
    invariant(
      !before.tables.some((entry) => entry.table.name === TEST_TABLE_NAME),
      "Copy verification table already exists"
    )

    let snapshot = await runtime.source.createTable({
      name: TEST_TABLE_NAME,
      fields: [
        { name: "Label", type: "text", isRecordLabel: true },
        { name: "Tags", type: "multi-select" },
      ],
    })
    let table = snapshot.tables.find(
      (entry) => entry.table.name === TEST_TABLE_NAME
    )
    invariant(table, "Test table was not created")
    tableId = table.table.id

    const labelField = table.fields.find((field) => field.name === "Label")
    const tagsField = table.fields.find((field) => field.name === "Tags")
    const view = table.views.find((entry) => entry.type === "grid")
    invariant(labelField, "Test label field is missing")
    invariant(tagsField, "Test multi-select field is missing")
    invariant(view, "Test grid view is missing")

    const inserted = await runtime.source.insertRow(tableId, {
      [labelField.id]: TEST_LABEL_INITIAL,
      [tagsField.id]: TEST_TAGS_INITIAL,
    })
    const rowId = String(inserted.row._id)
    invariant(rowId, "Inserted test row ID is missing")

    let row = await runtime.source.getRow(tableId, rowId)
    invariant(row, "Inserted test row could not be read")
    invariant(
      row[labelField.id] === TEST_LABEL_INITIAL,
      "Inserted test label mismatch"
    )
    invariant(
      row[tagsField.id] === TEST_TAGS_INITIAL,
      "Inserted test multi-select mismatch"
    )

    await runtime.source.updateRow(tableId, rowId, {
      [labelField.id]: TEST_LABEL_UPDATED,
      [tagsField.id]: TEST_TAGS_UPDATED,
    })
    const page = await runtime.source.getPage(tableId, 0, 10, {})
    invariant(page.total === 1, "Updated test row count mismatch")
    const queriedRow = page.rows.find(
      (candidate) => String(candidate._id) === rowId
    )
    invariant(queriedRow, "Updated test row could not be queried")
    invariant(
      queriedRow[labelField.id] === TEST_LABEL_UPDATED,
      "Updated test label mismatch"
    )
    invariant(
      queriedRow[tagsField.id] === TEST_TAGS_UPDATED,
      "Updated test multi-select mismatch"
    )

    snapshot = await runtime.source.updateField(tableId, tagsField.id, {
      type: "text",
    })
    table = requireTableById(snapshot, tableId)
    let convertedField = table.fields.find((field) => field.id === tagsField.id)
    invariant(convertedField?.type === "text", "Multi-select to text failed")
    row = await runtime.source.getRow(tableId, rowId)
    invariant(
      row?.[tagsField.id] === TEST_TAGS_UPDATED,
      "Multi-select to text changed the test value"
    )

    snapshot = await runtime.source.updateField(tableId, tagsField.id, {
      type: "multi-select",
    })
    table = requireTableById(snapshot, tableId)
    convertedField = table.fields.find((field) => field.id === tagsField.id)
    invariant(
      convertedField?.type === "multi-select",
      "Text to multi-select failed"
    )
    const names = optionNames(convertedField.property?.options)
    invariant(
      names.includes("copy-writes-beta") && names.includes("copy-writes-gamma"),
      "Multi-select options were not restored"
    )
    row = await runtime.source.getRow(tableId, rowId)
    invariant(
      row?.[tagsField.id] === TEST_TAGS_UPDATED,
      "Text to multi-select changed the test value"
    )

    const currentProperties = view.properties ?? {}
    const currentWidths = currentProperties.fieldWidths
    const fieldWidths = isRecord(currentWidths)
      ? { ...currentWidths, [labelField.id]: TEST_VIEW_WIDTH }
      : { [labelField.id]: TEST_VIEW_WIDTH }
    snapshot = await runtime.source.updateView(view.id, {
      properties: { ...currentProperties, fieldWidths },
    })
    table = requireTableById(snapshot, tableId)
    let savedView = requireView(table, view.id)
    let savedWidths = savedView.properties?.fieldWidths
    invariant(isRecord(savedWidths), "View field widths were not saved")
    invariant(
      savedWidths[labelField.id] === TEST_VIEW_WIDTH,
      "View column width mismatch"
    )

    await runtime.close()
    runtime = undefined
    runtime = await openEidosLiteFileRuntime(filePath)

    table = requireTableById(runtime.initialSnapshot, tableId)
    const reopenedField = table.fields.find(
      (field) => field.id === tagsField.id
    )
    invariant(
      reopenedField?.type === "multi-select",
      "Multi-select field type was not persisted"
    )
    const reopenedNames = optionNames(reopenedField.property?.options)
    invariant(
      reopenedNames.includes("copy-writes-beta") &&
        reopenedNames.includes("copy-writes-gamma"),
      "Multi-select options were not persisted"
    )
    savedView = requireView(table, view.id)
    savedWidths = savedView.properties?.fieldWidths
    invariant(isRecord(savedWidths), "View field widths were lost on reopen")
    invariant(
      savedWidths[labelField.id] === TEST_VIEW_WIDTH,
      "View column width changed on reopen"
    )
    row = await runtime.source.getRow(tableId, rowId)
    invariant(row, "Updated test row was lost on reopen")
    invariant(
      row[labelField.id] === TEST_LABEL_UPDATED,
      "Updated test label changed on reopen"
    )
    invariant(
      row[tagsField.id] === TEST_TAGS_UPDATED,
      "Updated test multi-select changed on reopen"
    )

    const deleted = await runtime.source.deleteRows(tableId, [rowId])
    invariant(deleted.deletedCount === 1, "Test row was not deleted")
    invariant(
      (await runtime.source.getRow(tableId, rowId)) === null,
      "Deleted test row remained readable"
    )
    const remaining = await runtime.source.getPage(tableId, 0, 10, {})
    invariant(
      remaining.total === 0,
      "Test row query did not reflect row deletion"
    )

    await runtime.source.deleteTable(tableId)
    tableId = undefined
    snapshot = await runtime.source.getSnapshot()
    invariant(
      !snapshot.tables.some((entry) => entry.table.name === TEST_TABLE_NAME),
      "Test table was not deleted"
    )
  } finally {
    if (runtime) {
      try {
        if (tableId) {
          await runtime.source.deleteTable(tableId)
          tableId = undefined
        }
      } finally {
        await runtime.close()
      }
    }
  }
}
