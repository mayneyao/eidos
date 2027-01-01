import { DatabaseSync } from "node:sqlite"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { expect, it } from "vitest"
import {
  assertPortableFsMeta,
  nativeSiblingExtensionPath,
  resolveNativeVTabExtensionPath,
} from "./vtab-resolver"

it("requires the portable root capability instead of trusting a binary filename", () => {
  const database = new DatabaseSync(":memory:")
  try {
    expect(() => assertPortableFsMeta(database)).toThrow("too old")
    database.function("fs_meta_root_mode", () => "cwd")
    expect(() => assertPortableFsMeta(database)).toThrow("too old")
    database.function("fs_meta_root_mode", () => "database")
    expect(() => assertPortableFsMeta(database)).toThrow("too old")
    database.function("fs_meta_capabilities", () =>
      JSON.stringify([
        "storage-keys",
        "metadata-rollback",
        "database-relative-uris",
        "attr-index",
      ])
    )
    expect(() => assertPortableFsMeta(database)).not.toThrow()
  } finally {
    database.close()
  }
})

it("resolves the independent native sibling image, never the Node.js image", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "vtab-native-sibling-"))
  try {
    const binaryName =
      process.platform === "darwin"
        ? "libfs_meta.dylib"
        : process.platform === "win32"
          ? "fs_meta.dll"
          : "libfs_meta.so"
    const nodeImage = path.join(root, "vtab", binaryName)
    const nativeImage = path.join(root, "vtab", "native", binaryName)
    await mkdir(path.dirname(nativeImage), { recursive: true })
    await writeFile(nodeImage, "node image")
    // Without the sibling copy the helper must refuse rather than fall
    // back to the Node.js image (which would corrupt both engines).
    expect(resolveNativeVTabExtensionPath("fs_meta", [nodeImage])).toBeNull()
    expect(
      resolveNativeVTabExtensionPath("fs_meta", ["relative/path"])
    ).toBeNull()
    expect(resolveNativeVTabExtensionPath("unknown", [nodeImage])).toBeNull()
    await writeFile(nativeImage, "native image")
    expect(nativeSiblingExtensionPath(nodeImage)).toBe(nativeImage)
    expect(resolveNativeVTabExtensionPath("fs_meta", [nodeImage])).toBe(
      nativeImage
    )
    expect(resolveNativeVTabExtensionPath("vtab:fs_meta", [nodeImage])).toBe(
      nativeImage
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
