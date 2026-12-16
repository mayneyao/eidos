import { randomUUID } from "node:crypto"
import { mkdtemp, rm, readdir, symlink, unlink } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { it, expect } from "vitest"
import {
  storeGeneratedImages,
  readGeneratedImage,
  removeGeneratedImages,
} from "./generated-image-store"

const image = {
  type: "image" as const,
  mimeType: "image/webp",
  data: "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
}

it("reads legacy inline and multiple generated images, refusing missing or redirected files", async () => {
  const home = await mkdtemp(join(tmpdir(), "lite-generated-"))
  const id = randomUUID()
  try {
    expect(await readGeneratedImage(home, id, [image], 0)).toEqual(image)
    let refs: unknown[] = []
    await storeGeneratedImages(home, id, [image, image], (items) => {
      refs = items
      return "entry"
    })
    expect(await readGeneratedImage(home, id, refs, 1)).toEqual(image)
    expect(
      await readGeneratedImage(home, randomUUID(), refs, 0)
    ).toBeUndefined()
    const paths = refs.map((item) =>
      join(home, (item as { path: string }).path)
    )
    await unlink(paths[0])
    expect(await readGeneratedImage(home, id, refs, 0)).toBeUndefined()
    if (process.platform !== "win32") {
      await symlink(paths[1], paths[0])
      expect(await readGeneratedImage(home, id, refs, 0)).toBeUndefined()
      await unlink(paths[0])
    }
    await removeGeneratedImages(home, id)
    await expect(
      storeGeneratedImages(home, id, [image, image], () => {
        throw Error("append failed")
      })
    ).rejects.toThrow("append failed")
    expect(await readdir(join(home, "generated_images", id))).toEqual([])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
