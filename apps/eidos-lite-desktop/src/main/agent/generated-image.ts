import { randomUUID } from "node:crypto"
import { decodeEidosFileValues } from "@eidos.space/eidos-file"
import type { ImageRecordTarget } from "../../shared/agent/contracts"
import { validGeneratedImages, type PiImage } from "../../shared/agent/pi"
import { detectRasterMediaType } from "../space/eidos-file-attachments"
import type { SpaceSession } from "../space/space-session"

export async function saveGeneratedImage(
  session: SpaceSession,
  spaceId: string,
  image: PiImage,
  target?: ImageRecordTarget
) {
  if (
    session.readOnly ||
    session.canonical.id !== spaceId ||
    !validGeneratedImages([image])
  )
    throw Error("Invalid image or Space")
  const data = Buffer.from(image.data, "base64")
  const mime = detectRasterMediaType(data)
  if (!mime || mime !== image.mimeType) throw Error("Invalid image format")
  const name =
    "generated-" +
    randomUUID() +
    "." +
    (mime === "image/jpeg" ? "jpg" : mime.slice(6))
  if (!target) {
    const path = "assets/" + name
    await session.writeBinaryFile(path, data)
    return path
  }
  const { sessionId, tableId, fieldId, rowId, fileId, revision } = target
  if (
    ![sessionId, tableId, fieldId, rowId, fileId, revision].every(
      (id) => typeof id === "string" && id.length
    )
  )
    throw Error("Invalid record")
  const snapshot = await session.callRuntime(sessionId, "getSnapshot", [])
  const field = snapshot.tables
    .find((t) => t.table.id === tableId)
    ?.fields.find((f) => f.id === fieldId)
  if (!field?.writable || field.type !== "file")
    throw Error("Select a writable File field")
  const check = (current: string, id: string) => {
    if (current !== revision || fileId !== id)
      throw Error("Record changed. Select the record again.")
  }
  check(String(snapshot.metadata.revision), snapshot.metadata.fileId)
  const row = await session.callRuntime(sessionId, "getRow", [tableId, rowId])
  if (!row) throw Error("Record unavailable")
  const files = decodeEidosFileValues(row[fieldId])
  let entryName: string | undefined
  await session.mutateEidosFileWithAssets(
    sessionId,
    "updateRow",
    check,
    async (importAssets) => {
      const [entry] = await importAssets([{ name, data }])
      if (!entry) throw Error("Image import failed")
      entryName = entry.name
      return [tableId, rowId, { [fieldId]: [...files, entry] }]
    }
  )
  return entryName!
}
