import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { BlobStore } from "@eidos.space/pite"
import {
  configurePiteBlobStore,
  detectMediaFileType,
  issueMediaPreviewUrl,
  piteBlobPreviewUrl,
  serveMediaPreview,
} from "./media-file-preview"

describe("detectMediaFileType", () => {
  it("recognizes browser-native media by extension, case-insensitively", () => {
    expect(detectMediaFileType("assets/logo.png")).toEqual({
      mediaKind: "image",
      mimeType: "image/png",
    })
    expect(detectMediaFileType("clips/Intro.MP4")).toEqual({
      mediaKind: "video",
      mimeType: "video/mp4",
    })
    expect(detectMediaFileType("audio/notes.m4a")).toEqual({
      mediaKind: "audio",
      mimeType: "audio/mp4",
    })
  })

  it("leaves unknown extensions and editable text formats alone", () => {
    expect(detectMediaFileType("archive.zip")).toBeUndefined()
    expect(detectMediaFileType("icon.svg")).toBeUndefined()
    expect(detectMediaFileType("notes.md")).toBeUndefined()
  })
})

describe("serveMediaPreview", () => {
  it("revokes playback with its lease and refuses changed source files", async () => {
    await withTempRoot(async (root) => {
      const file = path.join(root, "clip.mp4")
      await fs.writeFile(file, "video")
      const stats = await fs.stat(file)
      let active = true
      const url = issueMediaPreviewUrl(root, "clip.mp4", "video/mp4", {
        authorize: () => active,
        identity: {
          device: stats.dev,
          inode: stats.ino,
          size: stats.size,
          modifiedAtMs: stats.mtimeMs,
        },
      })
      const response = await serveMediaPreview(url, new Headers())
      expect(response.status).toBe(200)
      expect(await response.text()).toBe("video")
      active = false
      expect((await serveMediaPreview(url, new Headers())).status).toBe(404)
      active = true
      await fs.appendFile(file, "changed")
      expect((await serveMediaPreview(url, new Headers())).status).toBe(409)
    })
  })
  async function withTempRoot(
    run: (root: string) => Promise<void>
  ): Promise<void> {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-lite-media-"))
    try {
      await run(root)
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  }

  it("streams the whole file with its mime type", async () => {
    await withTempRoot(async (root) => {
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
      await fs.writeFile(path.join(root, "pixel.png"), bytes)
      const url = issueMediaPreviewUrl(root, "pixel.png", "image/png")

      const response = await serveMediaPreview(url, new Headers())
      expect(response.status).toBe(200)
      expect(response.headers.get("Content-Type")).toBe("image/png")
      expect(response.headers.get("Content-Length")).toBe(String(bytes.length))
      expect(response.headers.get("Accept-Ranges")).toBe("bytes")
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*")
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
    })
  })

  it("answers range requests so video playback can seek", async () => {
    await withTempRoot(async (root) => {
      const bytes = Buffer.from("0123456789", "utf8")
      await fs.writeFile(path.join(root, "clip.mp4"), bytes)
      const url = issueMediaPreviewUrl(root, "clip.mp4", "video/mp4")

      const response = await serveMediaPreview(
        url,
        new Headers({ Range: "bytes=2-5" })
      )
      expect(response.status).toBe(206)
      expect(response.headers.get("Content-Range")).toBe("bytes 2-5/10")
      expect(response.headers.get("Content-Length")).toBe("4")
      expect(Buffer.from(await response.arrayBuffer())).toEqual(
        Buffer.from("2345", "utf8")
      )

      const open = await serveMediaPreview(
        url,
        new Headers({ Range: "bytes=8-" })
      )
      expect(open.status).toBe(206)
      expect(open.headers.get("Content-Range")).toBe("bytes 8-9/10")

      const unsatisfiable = await serveMediaPreview(
        url,
        new Headers({ Range: "bytes=42-" })
      )
      expect(unsatisfiable.status).toBe(416)
    })
  })

  it("rejects unknown tokens and tampered URLs", async () => {
    await withTempRoot(async (root) => {
      await fs.writeFile(path.join(root, "pixel.png"), Buffer.from([0x89]))
      expect(
        (
          await serveMediaPreview(
            "eidos-space-media://preview/not-a-real-token",
            new Headers()
          )
        ).status
      ).toBe(404)
      expect(
        (
          await serveMediaPreview(
            "eidos-space-media://other-host/abc",
            new Headers()
          )
        ).status
      ).toBe(404)
      expect(
        (await serveMediaPreview("https://preview/abc", new Headers())).status
      ).toBe(404)
      expect(
        (
          await serveMediaPreview(
            "eidos-space-media://preview/a/b",
            new Headers()
          )
        ).status
      ).toBe(404)
    })
  })

  it("stops serving a preview whose file was replaced by a symlink", async () => {
    await withTempRoot(async (root) => {
      const target = path.join(root, "pixel.png")
      await fs.writeFile(target, Buffer.from([0x89, 0x50]))
      const url = issueMediaPreviewUrl(root, "pixel.png", "image/png")
      expect((await serveMediaPreview(url, new Headers())).status).toBe(200)

      await fs.rm(target)
      await fs.symlink(path.join(os.tmpdir(), "elsewhere.png"), target)
      expect((await serveMediaPreview(url, new Headers())).status).toBe(404)
    })
  })

  it("stops serving a preview whose file was deleted", async () => {
    await withTempRoot(async (root) => {
      const target = path.join(root, "pixel.png")
      await fs.writeFile(target, Buffer.from([0x89]))
      const url = issueMediaPreviewUrl(root, "pixel.png", "image/png")
      await fs.rm(target)
      expect((await serveMediaPreview(url, new Headers())).status).toBe(404)
    })
  })

  it("serves Pite BlobStore images via eidos-media://pite-blob/<blobId> without base64 IPC", async () => {
    await withTempRoot(async (root) => {
      const png = new Uint8Array(24)
      png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
      png.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
      const view = new DataView(png.buffer)
      view.setUint32(16, 4, false)
      view.setUint32(20, 4, false)

      const store = new BlobStore(root)
      const ref = await store.putBytes(png, "image/png", "dot.png")
      const url = piteBlobPreviewUrl(ref.blobId)

      configurePiteBlobStore(null)
      expect((await serveMediaPreview(url, new Headers())).status).toBe(404)

      configurePiteBlobStore(root)
      try {
        const response = await serveMediaPreview(url, new Headers())
        expect(response.status).toBe(200)
        expect(response.headers.get("Content-Type")).toBe("image/png")
        expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff")
        expect(Buffer.from(await response.arrayBuffer())).toEqual(
          Buffer.from(png)
        )
        for (const badUrl of [
          piteBlobPreviewUrl("not-a-valid-blob"),
          piteBlobPreviewUrl("0".repeat(32)),
          piteBlobPreviewUrl("ABCDEF0123456789"),
          `eidos-space-media://pite-blob/../${ref.blobId}`,
          `eidos-space-media://pite-blob/${ref.blobId}/extra`,
          `eidos-space-media://pite-blob:8080/${ref.blobId}`,
          `eidos-space-media://pite-blob/${ref.blobId}?download=1`,
          `eidos-space-media://pite-blob/${ref.blobId}#frag`,
        ]) {
          expect((await serveMediaPreview(badUrl, new Headers())).status).toBe(
            404
          )
        }

        // Symlink replacement is refused
        const record = await store.resolve(ref.blobId)
        expect(record).not.toBeNull()
        await fs.rm(record!.path)
        await fs.symlink(path.join(os.tmpdir(), "outside.png"), record!.path)
        expect((await serveMediaPreview(url, new Headers())).status).toBe(404)
      } finally {
        configurePiteBlobStore(null)
      }
      // Cleanup on disable immediately rejects subsequent requests
      expect((await serveMediaPreview(url, new Headers())).status).toBe(404)
    })
  })
})
