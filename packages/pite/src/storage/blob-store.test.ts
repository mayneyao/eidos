import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { BlobStore } from "./blob-store"

function makePng(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

describe("BlobStore", () => {
  let homeDir: string

  beforeEach(async () => {
    homeDir = await mkdtemp(join(tmpdir(), "pite-blob-test-"))
  })

  afterEach(async () => {
    await rm(homeDir, { recursive: true, force: true })
  })

  it("stores bytes as a MediaRef without inline base64 and resolves back", async () => {
    const store = new BlobStore(homeDir)
    const png = makePng(128, 64)
    const ref = await store.putBytes(png, "image/png", "sample.png")

    expect(ref.kind).toBe("blob")
    expect(ref.mimeType).toBe("image/png")
    expect(ref.width).toBe(128)
    expect(ref.height).toBe(64)
    expect(ref.bytes).toBe(png.byteLength)
    expect(JSON.stringify(ref)).not.toContain(
      Buffer.from(png).toString("base64")
    )

    const resolved = await store.resolve(ref.blobId)
    expect(resolved).not.toBeNull()
    expect(resolved?.mimeType).toBe("image/png")
    expect(resolved?.path).toContain(homeDir)

    const forModel = await store.readForModel(ref)
    expect(forModel.type).toBe("image")
    expect(forModel.mimeType).toBe("image/png")
    expect(Buffer.from(forModel.data, "base64").equals(Buffer.from(png))).toBe(
      true
    )
  })

  it("registers local files, removes blobs, and prunes orphan files", async () => {
    const store = new BlobStore(homeDir)
    const png = makePng(32, 32)
    const localPath = join(homeDir, "input.png")
    await writeFile(localPath, png)

    const ref = await store.registerPath(localPath)
    expect(ref.name).toBe("input.png")
    expect(await store.listIds()).toContain(ref.blobId)

    // Drop an untracked file in the blobs directory and verify pruneOrphans removes it
    await writeFile(join(store.directory, "orphan.tmp"), "junk")
    const pruned = await store.pruneOrphans()
    expect(pruned).toBe(1)
    expect(await store.resolve(ref.blobId)).not.toBeNull()

    expect(await store.remove(ref.blobId)).toBe(true)
    expect(await store.resolve(ref.blobId)).toBeNull()
  })

  it("rejects mismatched declared image MIME type", async () => {
    const store = new BlobStore(homeDir)
    const png = makePng(16, 16)
    await expect(store.putBytes(png, "image/jpeg")).rejects.toThrow(
      /do not match/i
    )
  })

  it("stays coherent across independent BlobStore instances (multi-process writer/reader)", async () => {
    const workerStore = new BlobStore(homeDir)
    const mainStore = new BlobStore(homeDir)

    // 1. Worker writes blob #1; Main resolves it and caches index.json
    const ref1 = await workerStore.putBytes(
      makePng(10, 10),
      "image/png",
      "1.png"
    )
    expect((await mainStore.resolve(ref1.blobId))?.width).toBe(10)

    // 2. Worker writes blob #2; Main must reload index.json and NOT return null
    const ref2 = await workerStore.putBytes(
      makePng(20, 20),
      "image/png",
      "2.png"
    )
    expect((await mainStore.resolve(ref2.blobId))?.width).toBe(20)

    // 3. Main writes blob #3; Worker must see #2 and #3 without clobbering
    const ref3 = await mainStore.putBytes(makePng(30, 30), "image/png", "3.png")
    expect((await workerStore.resolve(ref2.blobId))?.width).toBe(20)
    expect((await workerStore.resolve(ref3.blobId))?.width).toBe(30)
  })

  it("rejects invalid blobIds and path traversal entries in index.json", async () => {
    const store = new BlobStore(homeDir)
    for (const badId of ["", "../etc/passwd", "deadbeef", "ZZZZZZZZZZZZZZZZ"]) {
      expect(await store.resolve(badId)).toBeNull()
      expect(await store.remove(badId)).toBe(false)
    }

    // Write a file outside blobs/ and tamper index.json to point at it
    const outsidePath = join(homeDir, "outside.txt")
    await writeFile(outsidePath, "do-not-touch")
    await mkdir(store.directory, { recursive: true })
    const fakeId = "a".repeat(32)
    await writeFile(
      join(store.directory, "index.json"),
      JSON.stringify({
        [fakeId]: {
          blobId: fakeId,
          file: "../outside.txt",
          mimeType: "text/plain",
          bytes: 12,
          sha256: "a".repeat(64),
        },
      })
    )

    expect(await store.resolve(fakeId)).toBeNull()
    expect(await store.remove(fakeId)).toBe(false)
    expect(await readFile(outsidePath, "utf8")).toBe("do-not-touch")
  })

  it("self-heals when an indexed blob file was deleted from disk", async () => {
    const store = new BlobStore(homeDir)
    const png = makePng(12, 12)
    const ref = await store.putBytes(png, "image/png", "heal.png")
    const resolved = await store.resolve(ref.blobId)
    expect(resolved).not.toBeNull()

    await unlink(resolved!.path)
    expect(await store.resolve(ref.blobId)).toBeNull()

    await store.putBytes(png, "image/png", "heal.png")
    expect(await store.resolve(ref.blobId)).not.toBeNull()
  })
})
