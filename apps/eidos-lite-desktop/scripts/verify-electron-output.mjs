import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const outputRoot = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(appRoot, "dist-electron")

async function collectSkillFiles(manifestPath, prefix) {
  const builtinSkillFiles = JSON.parse(await fs.readFile(manifestPath, "utf8"))
  const files = []
  for (const [name, references] of Object.entries(builtinSkillFiles)) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || !Array.isArray(references))
      throw Error("Invalid built-in skill file manifest")
    files.push(path.posix.join(prefix, name, "SKILL.md"))
    for (const file of references) {
      if (
        typeof file !== "string" ||
        file.startsWith("/") ||
        file.includes("\\") ||
        file.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw Error("Invalid built-in skill file path")
      files.push(path.posix.join(prefix, name, file))
    }
  }
  return files
}
const skillFiles = [
  ...(await collectSkillFiles(
    path.join(appRoot, "src/shared/agent/builtin-skill-files.json"),
    "skills"
  )),
  ...(await collectSkillFiles(
    path.resolve(
      appRoot,
      "../../packages/pite/src/skills/builtin-skill-files.json"
    ),
    "pite-skills"
  )),
]
const expectedSkillDirs = new Set()
for (const file of skillFiles) {
  let directory = path.posix.dirname(file)
  while (directory !== ".") {
    expectedSkillDirs.add(directory)
    directory = path.posix.dirname(directory)
  }
}

const fixedFiles = new Set([
  "contracts.ts",
  "eidos-lite-build-environment.json",
  "graft-sdk-build-policy.json",
  "spark-key-build-policy.json",
  "graft-worker.js",
  "main.js",
  "plugin-decoder-worker.js",
  "preload.js",
  "site-link-preload.cjs",
  "runtime-worker.js",
  "pite-worker.js",
])
const chunkNames = [
  "application",
  "automatic-sync",
  "automatic-sync-electron-smoke",
  "calendar-query-upgrade",
  "compiler",
  "contracts",
  "dist",
  "encrypted-staging-smoke",
  "file-values",
  "i18n",
  "manifest",
  "node-sqlite",
  "logging",
  "package",
  "packaged-smoke",
  "packaged-startup-smoke",
  "markdown-link-maintenance",
  "query",
  "read-trace",
  "text-file-preview",
  "eidos-file-runtime",
  "file-metadata",
  "filemeta",
  "lib",
  "markdown-link-batch",
  "plugin-file-mutations",
  "rolldown-runtime",
  "rpc",
  "space-paths",
  "vtab-resolver",
  "runtime-pool",
  "space-clone-coordinator",
  "space-session",
  "sync-encryption",
  "sync-failure",
  "terminal-session-manager",
  "text-draft-copy",
  "updater",
]

async function collect(root, prefix = "") {
  const files = []
  const directories = []
  const other = []
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isFile()) files.push(relativePath)
    else if (entry.isDirectory()) {
      directories.push(relativePath)
      const nested = await collect(path.join(root, entry.name), relativePath)
      files.push(...nested.files)
      directories.push(...nested.directories)
      other.push(...nested.other)
    } else other.push(relativePath)
  }
  return { files, directories, other }
}
const { files, directories, other } = await collect(outputRoot)
const unexpectedEntries = [
  ...directories.filter((directory) => !expectedSkillDirs.has(directory)),
  ...other,
]
const errors = []

if (unexpectedEntries.length > 0) {
  errors.push(`unexpected non-file outputs: ${unexpectedEntries.join(", ")}`)
}

for (const fileName of [...fixedFiles, ...skillFiles]) {
  if (!files.includes(fileName)) {
    errors.push(`missing fixed output: ${fileName}`)
  }
}

const matchedChunks = new Set()
for (const chunkName of chunkNames) {
  // Vite's pinned [hash] output uses eight characters. Keeping that boundary
  // also prevents automatic-sync from matching its longer smoke chunk name.
  const pattern = new RegExp(`^${chunkName}-[A-Za-z0-9_-]{8}\\.js$`)
  const matches = files.filter((fileName) => pattern.test(fileName))
  if (matches.length !== 1) {
    errors.push(
      `expected exactly one ${chunkName} chunk, found ${matches.length}: ${matches.join(", ") || "none"}`
    )
  }
  for (const match of matches) {
    matchedChunks.add(match)
  }
}

const expectedFiles = new Set([...fixedFiles, ...skillFiles, ...matchedChunks])
const unexpectedFiles = files.filter((fileName) => !expectedFiles.has(fileName))
if (unexpectedFiles.length > 0) {
  errors.push(`unexpected outputs: ${unexpectedFiles.join(", ")}`)
}

// A statically resolved sandbox URL can cause Vite to re-embed the native
// executable even though Lite always launches it from resources/plugin-sandbox.
const inlinedExecutable =
  /data:application\/octet-stream;base64,(?:z\/rt\/g|z\/q7\/g|yv66vg|TVq|f0VMRg)[A-Za-z0-9+/]{1024}/
for (const fileName of files.filter((file) => file.endsWith(".js"))) {
  const source = await fs.readFile(path.join(outputRoot, fileName), "utf8")
  if (inlinedExecutable.test(source))
    errors.push(`unexpected embedded native executable in ${fileName}`)
}

if (errors.length > 0) {
  throw new Error(
    `Eidos Lite Electron output is not clean:\n- ${errors.join("\n- ")}`
  )
}

console.log(
  `Verified clean Eidos Lite Electron output (${files.length} files).`
)
