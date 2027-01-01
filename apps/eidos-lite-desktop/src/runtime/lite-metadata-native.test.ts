import { expect, it, vi } from "vitest"

const addon = {
  inspectExplorerSummary: vi.fn(
    () => '{"tableNames":[],"tableCount":0,"recordCount":0}'
  ),
  createFsMetaEidosFile: vi.fn(),
  ensureFsMetaDirectoryField: vi.fn(),
}

vi.mock("./rust-runtime-adapter", () => ({
  loadAddon: () => addon,
}))

const {
  createFsMetaEidosFileNative,
  decodeLiteMetadataNativeError,
  ensureFsMetaDirectoryFieldNative,
  inspectExplorerSummaryNative,
} = await import("./lite-metadata-native")

it("delegates to the N-API methods loaded through rust-runtime-adapter", () => {
  expect(
    inspectExplorerSummaryNative("/tmp/a.eidos", "/opt/libfs_meta.dylib")
  ).toContain('"tableCount":0')
  expect(addon.inspectExplorerSummary).toHaveBeenCalledWith(
    "/tmp/a.eidos",
    "/opt/libfs_meta.dylib"
  )
  createFsMetaEidosFileNative("/tmp/files.eidos", "/opt/libfs_meta.dylib", "{}")
  expect(addon.createFsMetaEidosFile).toHaveBeenCalledWith(
    "/tmp/files.eidos",
    "/opt/libfs_meta.dylib",
    "{}"
  )
  ensureFsMetaDirectoryFieldNative("/tmp/files.eidos", null)
  expect(addon.ensureFsMetaDirectoryField).toHaveBeenCalledWith(
    "/tmp/files.eidos",
    null
  )
})

it("decodes Rust error payloads preserving code and message", () => {
  addon.inspectExplorerSummary.mockImplementationOnce(() => {
    throw new Error(
      '__EIDOS_RT_ERR__:{"code":"invalid-request","message":"Invalid Eidos File summary path"}'
    )
  })
  let caught: unknown
  try {
    inspectExplorerSummaryNative("relative.eidos", null)
  } catch (error) {
    caught = error
  }
  expect(caught).toMatchObject({
    code: "invalid-request",
    message: "Invalid Eidos File summary path",
  })
  expect(decodeLiteMetadataNativeError(new Error("plain")).message).toBe(
    "plain"
  )
})
