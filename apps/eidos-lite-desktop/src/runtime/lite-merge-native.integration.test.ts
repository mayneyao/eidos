import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  createEidosFile,
  openEidosFile,
} from "@eidos.space/eidos-file/node-sqlite"
import { renameLiteMergeFieldsNative } from "./lite-merge-native"

it("renames a private copy through the Rust core at the shared instant", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "eidos-lite-merge-rename-")
  )
  try {
    const filePath = path.join(directory, "copy.eidos")
    const created = createEidosFile(filePath)
    const table = created.createTable({
      name: "Projects",
      fields: [
        { name: "Project", type: "text", isRecordLabel: true },
        { name: "Owner", type: "text" },
      ],
    })
    created.insertRow(table.id, { Project: "Alpha", Owner: "Alex" })
    const owner = created
      .listFields(table.id)
      .find((field) => field.name === "Owner")!
    const revisionBefore = Number(created.info().revision)
    created.close()

    renameLiteMergeFieldsNative(
      filePath,
      [{ tableId: table.id, fieldId: owner.id, name: "Assignee" }],
      "2026-08-13T00:03:00.000Z"
    )

    const reopened = openEidosFile(filePath)
    try {
      const field = reopened
        .listFields(table.id)
        .find((item) => item.id === owner.id)!
      expect(field.name).toBe("Assignee")
      expect(reopened.queryRows(table.id).rows[0]?.fields[owner.id]).toBe(
        "Alex"
      )
      expect(Number(reopened.info().revision)).toBe(revisionBefore + 1)
      const row = reopened.connection.get<{
        updated_at: string
        physical_name: string
      }>("SELECT updated_at,physical_name FROM eidos__fields WHERE id=?", [
        owner.id,
      ])!
      expect(row.updated_at).toBe("2026-08-13T00:03:00.000Z")
      expect(row.physical_name).toBe("Assignee")
    } finally {
      reopened.close()
    }

    // A failing rename rolls back without touching name or revision.
    expect(() =>
      renameLiteMergeFieldsNative(
        filePath,
        [{ tableId: table.id, fieldId: owner.id, name: "Project" }],
        "2026-08-13T00:04:00.000Z"
      )
    ).toThrow()
    const afterFailure = openEidosFile(filePath)
    try {
      expect(
        afterFailure.listFields(table.id).find((f) => f.id === owner.id)?.name
      ).toBe("Assignee")
      expect(Number(afterFailure.info().revision)).toBe(revisionBefore + 1)
    } finally {
      afterFailure.close()
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})
