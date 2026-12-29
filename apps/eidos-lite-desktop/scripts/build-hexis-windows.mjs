import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const revision = "de37951c917577b406e6505fa280e6d2a1644af6"
const patch = fileURLToPath(new URL("./hexis-windows.patch", import.meta.url))
const hash = async (file) =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex")

// Stock Hexis deliberately requires manual migration. Only Lite opts in.
export async function prepareWindows(destination, marker, version) {
  if (process.platform !== "win32")
    throw new Error("Build fs_meta.dll on Windows")
  const signature = [version, revision, await hash(patch)].join(":")
  if (!process.argv.includes("--force") && process.env.FORCE_DOWNLOAD !== "1") {
    const cached = await fs.readFile(marker, "utf8").catch(() => "")
    if (
      cached.startsWith(signature + ":") &&
      cached ===
        signature + ":" + (await hash(destination).catch(() => "missing"))
    )
      return
  }
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "lite-hexis-"))
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
  try {
    git("init", "-q")
    git("config", "core.autocrlf", "false")
    git(
      "fetch",
      "--depth=1",
      "https://github.com/mayneyao/hexis.git",
      "refs/tags/" + version
    )
    if (git("rev-parse", "FETCH_HEAD^{commit}") !== revision)
      throw new Error("Unexpected Hexis revision")
    git("checkout", "--detach", revision)
    git("apply", patch)
    execFileSync(
      "cargo",
      ["build", "--locked", "--release", "--lib", "--target-dir", "target"],
      { cwd, stdio: "inherit" }
    )
    const dll = path.join(cwd, "target", "release", "fs_meta.dll")
    const digest = await hash(dll)
    await fs.copyFile(dll, destination)
    await fs.writeFile(marker, signature + ":" + digest)
  } finally {
    await fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}
