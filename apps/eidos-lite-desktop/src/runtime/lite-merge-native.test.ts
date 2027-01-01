import { expect, it, vi } from "vitest"

const addon = {
  readMergeTablePreview: vi.fn(
    () =>
      '[{"id":"t1","name":"Projects","fields":[{"id":"f1","name":"Project","type":"text"}],"rows":[{"id":"r1","values":{"f1":"Project 0"}}],"hasMoreRows":true,"hasMoreFields":false}]'
  ),
  renameLiteMergeFields: vi.fn(),
}

vi.mock("./rust-runtime-adapter", () => ({
  loadAddon: () => addon,
}))

const { readMergeTablePreviewNative, renameLiteMergeFieldsNative } =
  await import("./lite-merge-native")

it("delegates the bounded preview to the native read-only service", () => {
  const preview = readMergeTablePreviewNative("/tmp/a.eidos", ["Projects"])
  expect(addon.readMergeTablePreview).toHaveBeenCalledWith(
    "/tmp/a.eidos",
    '["Projects"]'
  )
  expect(preview[0]?.rows[0]?.values.f1).toBe("Project 0")
  expect(preview[0]?.hasMoreRows).toBe(true)
})

it("sends trusted renames with the shared schema instant", () => {
  renameLiteMergeFieldsNative(
    "/tmp/a.eidos",
    [{ tableId: "t1", fieldId: "f2", name: "Assignee" }],
    "2026-08-13T00:03:00.000Z"
  )
  expect(addon.renameLiteMergeFields).toHaveBeenCalledWith(
    "/tmp/a.eidos",
    '{"instant":"2026-08-13T00:03:00.000Z","operations":[{"tableId":"t1","fieldId":"f2","name":"Assignee"}]}'
  )
})

it("rejects relative paths and non-canonical instants before loading native code", () => {
  expect(() => readMergeTablePreviewNative("relative.eidos", [])).toThrow(
    "must be absolute"
  )
  expect(() =>
    renameLiteMergeFieldsNative(
      "/tmp/a.eidos",
      [{ tableId: "t1", fieldId: "f2", name: "Assignee" }],
      "2026-08-13"
    )
  ).toThrow("canonical ISO")
  expect(addon.renameLiteMergeFields).toHaveBeenCalledTimes(1)
})

it("decodes Rust error payloads preserving code and message", () => {
  addon.readMergeTablePreview.mockImplementationOnce(() => {
    throw new Error(
      '__EIDOS_RT_ERR__:{"code":"not-found","message":"Field f9"}'
    )
  })
  let caught: unknown
  try {
    readMergeTablePreviewNative("/tmp/a.eidos", [])
  } catch (error) {
    caught = error
  }
  expect(caught).toMatchObject({ code: "not-found", message: "Field f9" })
})
