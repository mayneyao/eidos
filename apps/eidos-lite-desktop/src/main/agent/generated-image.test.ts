import { encodeEidosFileValues } from "@eidos.space/eidos-file"
import { describe, expect, it, vi } from "vitest"
import type { ImageRecordTarget } from "../../shared/agent/contracts"
import type { PiImage } from "../../shared/agent/pi"
import type { SpaceSession } from "../space/space-session"
import { saveGeneratedImage } from "./generated-image"

const webpBase64 = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
const webpImage: PiImage = {
  type: "image",
  mimeType: "image/webp",
  data: webpBase64,
}

const target: ImageRecordTarget = {
  sessionId: "rt-1",
  tableId: "tbl-1",
  fieldId: "fld-file",
  rowId: "row-1",
  fileId: "file-1",
  revision: "7",
}

function mockSession(overrides?: {
  readOnly?: boolean
  spaceId?: string
  snapshotRevision?: number
  snapshotFileId?: string
  fieldType?: string
  fieldWritable?: boolean
  rowValue?: unknown
  mutationRevision?: string
  mutationFileId?: string
}) {
  const writeBinaryFile = vi.fn(async () => {})
  const callRuntime = vi.fn(async (_sessionId: string, method: string) => {
    if (method === "getSnapshot")
      return {
        metadata: {
          revision: overrides?.snapshotRevision ?? 7,
          fileId: overrides?.snapshotFileId ?? "file-1",
        },
        tables: [
          {
            table: { id: "tbl-1" },
            fields: [
              {
                id: "fld-file",
                type: overrides?.fieldType ?? "file",
                writable: overrides?.fieldWritable ?? true,
              },
            ],
          },
        ],
      }
    if (method === "getRow")
      return overrides?.rowValue === null
        ? null
        : { "fld-file": overrides?.rowValue }
    throw Error("Unexpected runtime method: " + method)
  })
  const importAssets = vi.fn(
    async (sources: readonly { name: string; data: Uint8Array }[]) =>
      sources.map((s) => ({
        id: "01900000-0000-7000-8000-000000000002",
        uri: "assets/" + s.name,
        name: s.name,
        mediaType: "image/webp",
        size: String(s.data.byteLength),
      }))
  )
  const mutateEidosFileWithAssets = vi.fn(
    async (
      _sessionId: string,
      _method: string,
      beforeMutation: (revision: string, fileId: string) => void,
      prepare: (
        importFn: typeof importAssets
      ) => Promise<readonly [string, string, Record<string, unknown>]>
    ) => {
      beforeMutation(
        overrides?.mutationRevision ?? "7",
        overrides?.mutationFileId ?? "file-1"
      )
      return prepare(importAssets)
    }
  )
  return {
    session: {
      readOnly: overrides?.readOnly ?? false,
      canonical: { id: overrides?.spaceId ?? "space-1" },
      writeBinaryFile,
      callRuntime,
      mutateEidosFileWithAssets,
    } as unknown as SpaceSession,
    writeBinaryFile,
    callRuntime,
    importAssets,
    mutateEidosFileWithAssets,
  }
}

describe("saveGeneratedImage", () => {
  it("rejects read-only spaces and space ID mismatches", async () => {
    const readOnly = mockSession({ readOnly: true })
    await expect(
      saveGeneratedImage(readOnly.session, "space-1", webpImage)
    ).rejects.toThrow("Invalid image or Space")
    expect(readOnly.writeBinaryFile).not.toHaveBeenCalled()

    const wrongSpace = mockSession({ spaceId: "space-2" })
    await expect(
      saveGeneratedImage(wrongSpace.session, "space-1", webpImage)
    ).rejects.toThrow("Invalid image or Space")
  })

  it("rejects raster MIME mismatches and non-image payloads", async () => {
    const { session, writeBinaryFile } = mockSession()
    await expect(
      saveGeneratedImage(session, "space-1", {
        ...webpImage,
        mimeType: "image/png",
      })
    ).rejects.toThrow("Invalid image format")
    await expect(
      saveGeneratedImage(session, "space-1", {
        type: "image",
        mimeType: "image/png",
        data: Buffer.from("not an image").toString("base64"),
      })
    ).rejects.toThrow("Invalid image format")
    expect(writeBinaryFile).not.toHaveBeenCalled()
  })

  it("writes validated images to assets/ when no record target is provided", async () => {
    const { session, writeBinaryFile } = mockSession()
    const path = await saveGeneratedImage(session, "space-1", webpImage)
    expect(path).toMatch(/^assets\/generated-[0-9a-f-]{36}\.webp$/)
    expect(writeBinaryFile).toHaveBeenCalledWith(
      path,
      Buffer.from(webpBase64, "base64")
    )
  })

  it("atomically imports and appends to a writable File field via mutateEidosFileWithAssets", async () => {
    const existing = {
      id: "01900000-0000-7000-8000-000000000001",
      uri: "assets/existing.png",
      name: "existing.png",
      mediaType: "image/png",
      size: "12",
    }
    const { session, importAssets, mutateEidosFileWithAssets } = mockSession({
      rowValue: encodeEidosFileValues([existing]),
    })
    const name = await saveGeneratedImage(session, "space-1", webpImage, target)
    expect(name).toMatch(/^generated-[0-9a-f-]{36}\.webp$/)
    expect(mutateEidosFileWithAssets).toHaveBeenCalledWith(
      "rt-1",
      "updateRow",
      expect.any(Function),
      expect.any(Function)
    )
    expect(importAssets).toHaveBeenCalledTimes(1)
    const args = await mutateEidosFileWithAssets.mock.results[0].value
    expect(args).toEqual([
      "tbl-1",
      "row-1",
      {
        "fld-file": [
          existing,
          expect.objectContaining({
            name,
            uri: "assets/" + name,
          }),
        ],
      },
    ])
  })

  it("rejects revision conflicts before importing assets", async () => {
    const initialStale = mockSession({ snapshotRevision: 8 })
    await expect(
      saveGeneratedImage(initialStale.session, "space-1", webpImage, target)
    ).rejects.toThrow("Record changed. Select the record again.")
    expect(initialStale.mutateEidosFileWithAssets).not.toHaveBeenCalled()

    const concurrentStale = mockSession({ mutationRevision: "8" })
    await expect(
      saveGeneratedImage(concurrentStale.session, "space-1", webpImage, target)
    ).rejects.toThrow("Record changed. Select the record again.")
    expect(concurrentStale.importAssets).not.toHaveBeenCalled()
  })

  it("rejects non-file or read-only target fields", async () => {
    const textField = mockSession({ fieldType: "text" })
    await expect(
      saveGeneratedImage(textField.session, "space-1", webpImage, target)
    ).rejects.toThrow("Select a writable File field")

    const readOnlyField = mockSession({ fieldWritable: false })
    await expect(
      saveGeneratedImage(readOnlyField.session, "space-1", webpImage, target)
    ).rejects.toThrow("Select a writable File field")
  })
})
