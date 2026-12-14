import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { randomUUID } from "node:crypto"
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises"
import { join, resolve, sep } from "node:path"

const pkg = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const version = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/
export function parseSpec(input: string) {
  if (typeof input !== "string") throw Error("Invalid npm package")
  const spec = input.trim().replace(/^npm:/, "")
  const at = spec.lastIndexOf("@")
  const name = at > 0 ? spec.slice(0, at) : spec
  const tag = at > 0 ? spec.slice(at + 1) : "latest"
  if (
    name.length > 214 ||
    !pkg.test(name) ||
    !(tag === "latest" || version.test(tag))
  )
    throw Error("Expected npm:package or npm:package@1.2.3")
  return { name, tag }
}

async function install(dir: string, spec: string) {
  const windows = process.platform === "win32"
  const args = [
    "install",
    "--ignore-scripts",
    "--legacy-peer-deps",
    "--no-audit",
    "--no-fund",
    "--save-exact",
    "--registry=https://registry.npmjs.org/",
    "--",
    spec,
  ]
  try {
    // Only a validated package identifier can reach cmd.exe.
    await promisify(execFile)(
      windows ? "cmd.exe" : "npm",
      windows ? ["/d", "/s", "/c", "npm.cmd", ...args] : args,
      { cwd: dir, timeout: 120000, windowsHide: true }
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw Error("Install Node.js and npm and restart Eidos Lite.")
    throw error
  }
}

async function entries(dir: string, name: string) {
  const root = join(dir, "node_modules", name)
  if ((await realpath(root)) !== root) throw Error("Invalid package directory")
  const manifest = JSON.parse(
    await readFile(join(root, "package.json"), "utf8")
  )
  const paths: unknown = manifest.pi?.extensions
  if (
    manifest.name !== name ||
    typeof manifest.version !== "string" ||
    !version.test(manifest.version) ||
    !Array.isArray(paths) ||
    !paths.length
  )
    throw Error("Expected a Pi package with pi.extensions")
  const files = new Set<string>()
  for (const path of paths) {
    if (
      typeof path !== "string" ||
      !/^([\w.-]+\/)*[\w.-]+\/?$/.test(path) ||
      path.split("/").includes("..")
    )
      throw Error("Invalid Pi extension path")
    let file = resolve(root, path)
    if ((await lstat(file)).isDirectory()) {
      file = join(file, "index.ts")
      if (!(await lstat(file).catch(() => undefined)))
        file = join(file, "..", "index.js")
    }
    if (
      !file.startsWith(root + sep) ||
      !/[.](?:m?[jt]s)$/.test(file) ||
      (await realpath(file)) !== file ||
      !(await lstat(file)).isFile()
    )
      throw Error("Invalid Pi extension entry")
    files.add(
      "./node_modules/" +
        name +
        "/" +
        file
          .slice(root.length + 1)
          .split(sep)
          .join("/")
    )
  }
  return { name, version: manifest.version as string, files: [...files] }
}

export async function managedPackage(directory: string, entry: string) {
  if (!/^npm-[a-f0-9-]{36}\/index\.ts$/.test(entry)) return
  const dir = join(directory, entry.split("/")[0])
  if ((await realpath(dir)) !== dir) return
  const meta = JSON.parse(await readFile(join(dir, "package.json"), "utf8"))
  if (typeof meta.eidosPiPackage !== "string" || !pkg.test(meta.eidosPiPackage))
    return
  return entries(dir, meta.eidosPiPackage)
}

export async function stagePackage(
  root: string,
  spec: string,
  download = install
) {
  const { name, tag } = parseSpec(spec)
  const id = "npm-" + randomUUID()
  const dir = join(root, id)
  await mkdir(dir, { mode: 0o700 })
  try {
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ private: true, eidosPiPackage: name })
    )
    await download(dir, name + "@" + tag)
    const info = await entries(dir, name)
    if (tag !== "latest" && info.version !== tag)
      throw Error("Unexpected npm version")
    const source =
      info.files
        .map((file, i) => "import ext" + i + " from " + JSON.stringify(file))
        .join("\n") +
      "\nexport default async function(pi) {\n" +
      info.files.map((_, i) => "  await ext" + i + "(pi)").join("\n") +
      "\n}\n"
    await writeFile(join(dir, "index.ts"), source, { flag: "wx" })
    return {
      ...info,
      entry: id + "/index.ts",
      publish: () => rename(dir, join(root, "extensions", id)),
      discard: () => rm(dir, { recursive: true, force: true }),
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}
