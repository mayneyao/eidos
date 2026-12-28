import { execFileSync } from "node:child_process"
import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const app = fileURLToPath(new URL("../", import.meta.url))
const root = path.resolve(app, "../..")
const target = process.argv[2]
const args = ["build", "--release", "--locked", "-p", "eidos-asr-napi"]
if (target) args.push("--target", target)
execFileSync("cargo", args, { cwd: root, stdio: "inherit" })
const library = {
  win32: "eidos_asr_napi.dll",
  darwin: "libeidos_asr_napi.dylib",
  linux: "libeidos_asr_napi.so",
}[process.platform]
if (!library) {
  throw new Error(
    `Unsupported platform for eidos-asr-napi: ${process.platform}`
  )
}
const output = path.join(app, "resources", "asr")
await mkdir(output, { recursive: true })
await copyFile(
  path.resolve(
    root,
    process.env.CARGO_TARGET_DIR || "target",
    target || "",
    "release",
    library
  ),
  path.join(output, "eidos-asr.node")
)
