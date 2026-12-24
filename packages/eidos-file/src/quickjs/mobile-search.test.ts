import { expect, it } from "vitest"
import { EIDOS_RUNTIME_LIMITS } from "../runtime-service"

it("plans Space search by table, keeping searchable files and excluding ordinary dates", async () => {
  await import("../quickjs-entry")
  const limit = EIDOS_RUNTIME_LIMITS.projectionFieldsMax
  const fields = Array.from({ length: limit }, (_, index) => ({
    object: "field",
    tableId: "books",
    id: String(index),
    valueType: "text",
  }))
  const objects = [
    ...fields,
    { object: "field", tableId: "books", id: "visit", valueType: "date" },
    { object: "field", tableId: "books", id: "cover", valueType: "file-entry" },
    {
      object: "field",
      tableId: "books",
      id: "id",
      valueType: "row-id",
      systemRole: "row-id",
    },
    { object: "field", tableId: "events", id: "day", valueType: "date" },
    { object: "table", id: "events", labelFieldId: "day" },
    { object: "table", id: "books", labelFieldId: "0" },
  ]
  const plan = await globalThis.__eidos_runtime.mobileSearchFields(
    JSON.stringify(objects)
  )
  expect(JSON.parse(plan)).toEqual({
    books: [fields.map((field) => field.id), ["cover"]],
    events: [["day"]],
  })
})
