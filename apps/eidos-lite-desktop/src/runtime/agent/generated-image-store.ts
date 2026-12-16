import { randomUUID } from "node:crypto"
import { lstat, mkdir, open, readdir, rmdir, unlink } from "node:fs/promises"
import { join } from "node:path"
import { getImageDimensions } from "@earendil-works/pi-tui"
import {
  chatImageTypes,
  maxChatImages,
  validGeneratedImages,
  type PiImage,
} from "../../shared/agent/pi"

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const folder = "generated_images"
const extension = (mime: string) =>
  mime === "image/jpeg" ? "jpg" : mime.slice(6)

async function directory(home: string, id: string, create = false) {
  if (!uuid.test(id)) throw Error("Invalid image session")
  const root = join(home, folder)
  const dir = join(root, id)
  for (const path of [root, dir]) {
    if (create) await mkdir(path, { recursive: true, mode: 0o700 })
    if (!(await lstat(path)).isDirectory())
      throw Error("Invalid image directory")
  }
  return dir
}

export async function storeGeneratedImages(
  home: string,
  id: string,
  images: PiImage[],
  append: (refs: unknown[]) => string
) {
  if (!validGeneratedImages(images)) throw Error("Invalid generated images")
  const dir = await directory(home, id, true)
  const files: string[] = []
  const refs = []
  try {
    for (const { mimeType, data } of images) {
      const name = randomUUID() + "." + extension(mimeType)
      const bytes = Buffer.from(data, "base64")
      const path = join(dir, name)
      const file = await open(path, "wx", 0o600)
      files.push(path)
      try {
        await file.writeFile(bytes)
      } finally {
        await file.close()
      }
      const dimensions = getImageDimensions(data, mimeType)
      refs.push({
        type: "generated_image",
        path: [folder, id, name].join("/"),
        mimeType,
        size: bytes.length,
        width: dimensions?.widthPx,
        height: dimensions?.heightPx,
      })
    }
    return append(refs)
  } catch (error) {
    await Promise.allSettled(files.map((path) => unlink(path)))
    throw error
  }
}

export async function readGeneratedImage(
  home: string,
  id: string,
  images: unknown,
  index: number
): Promise<PiImage | undefined> {
  if (
    !Array.isArray(images) ||
    images.length > maxChatImages ||
    !Number.isInteger(index) ||
    index < 0
  )
    return
  // Older Pi custom entries stored the full image array inline.
  if (validGeneratedImages(images)) return images[index]
  const ref = images[index]
  if (
    ref?.type !== "generated_image" ||
    !chatImageTypes.includes(ref.mimeType) ||
    typeof ref.path !== "string"
  )
    return
  const name = ref.path.split("/").at(-1)
  if (
    !name ||
    ref.path !== [folder, id, name].join("/") ||
    !uuid.test(name.slice(0, 36)) ||
    name.slice(36) !== "." + extension(ref.mimeType)
  )
    return
  try {
    const path = join(await directory(home, id), name)
    const stat = await lstat(path)
    if (
      !stat.isFile() ||
      stat.size !== ref.size ||
      stat.size > 16 * 1024 * 1024 ||
      !stat.size
    )
      return
    const file = await open(path, "r")
    try {
      const bytes = Buffer.alloc(stat.size)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(
          bytes,
          offset,
          bytes.length - offset
        )
        if (!bytesRead) return
        offset += bytesRead
      }
      return {
        type: "image",
        mimeType: ref.mimeType,
        data: bytes.toString("base64"),
      }
    } finally {
      await file.close()
    }
  } catch {
    // Missing or inaccessible files must not prevent opening the conversation.
    return
  }
}

export async function removeGeneratedImages(home: string, id: string) {
  if (!uuid.test(id)) return
  try {
    const dir = await directory(home, id)
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (
        entry.isFile() &&
        uuid.test(entry.name.slice(0, 36)) &&
        /^\.(png|jpg|webp|gif)$/.test(entry.name.slice(36))
      )
        await unlink(join(dir, entry.name))
    }
    await rmdir(dir)
  } catch (error) {
    if (
      !["ENOENT", "ENOTEMPTY"].includes(
        (error as NodeJS.ErrnoException).code ?? ""
      )
    )
      throw error
  }
}
