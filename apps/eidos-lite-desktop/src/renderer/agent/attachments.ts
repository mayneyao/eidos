import { tableAttachment } from "../../shared/agent/agent-context"
import type { EidosFileSnapshot } from "@eidos.space/eidos-file"
import type { PiAttachment } from "../../shared/agent/pi"
import { type PiImage } from "../../shared/agent/pi"

export type Source =
  | { kind: "text"; name: string; content: string }
  | { kind: "metadata"; name: string; size: number }
  | { kind: "image"; name: string; size: number }
  | {
      kind: "table"
      file: {
        sessionId: string
        relativePath: string
        tableId: string
        snapshot: EidosFileSnapshot
      }
    }
export function fileAttachment(
  source: Extract<Source, { kind: "metadata" | "image" }>
): PiAttachment {
  return {
    kind: source.kind,
    name: source.name,
    content: JSON.stringify({
      path: source.name,
      size: source.size,
      contentAvailable: source.kind === "image",
    }),
  }
}
export async function readChatImage(file: File) {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file, {
      resizeWidth: 1,
      resizeHeight: 1,
    })
    bitmap.close()
  }
  return new Promise<PiImage>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () =>
      resolve({
        type: "image",
        mimeType: file.type,
        data: String(reader.result).split(",")[1],
      })
    reader.readAsDataURL(file)
  })
}
export async function captureAttachment(source: Source): Promise<PiAttachment> {
  if (source.kind === "metadata" || source.kind === "image")
    return fileAttachment(source)
  if (source.kind === "text")
    return {
      kind: "text",
      name: source.name,
      content: source.content.slice(0, 24000),
    }
  const { sessionId, tableId, snapshot, relativePath } = source.file
  const table = snapshot.tables.find((t) => t.table.id === tableId)
  if (!table) throw new Error("Table unavailable")
  const page = await window.eidosLite.callRuntime(sessionId, "getPage", [
    tableId,
    0,
    20,
    {},
  ])
  return tableAttachment(relativePath, table, page)
}
