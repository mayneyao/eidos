import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { readFileSync } from "node:fs"

const SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "release-preflight.mjs"
)
const TEXT = /\.(?:[cm]?js|tsx?|json|html|css|svg|sql|md)$/
function hash(content, p) {
  const c = TEXT.test(p)
    ? Buffer.from(String(content).replace(/\r\n/g, "\n"))
    : Buffer.from(content)
  return createHash("sha256").update(c).digest("hex")
}
function git(cwd, ...args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" })
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`)
  return r.stdout.trim()
}
function write(root, p, content) {
  const abs = path.join(root, p)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, content)
}
// Hash fixture files exactly like generated-assets.mjs.
function hashes(root, files) {
  const o = {}
  for (const p of files)
    if (!p.endsWith("manifest.json"))
      o[p] = hash(readFileSync(path.join(root, p)), p)
  return o
}
function manifest(root, outDir, inputs, outputs) {
  const m = {
    inputs: {
      roots: inputs.map((x) => x.root),
      files: hashes(
        root,
        inputs.flatMap((x) => x.files)
      ),
    },
    outputs: { roots: [outDir], files: hashes(root, outputs) },
  }
  write(root, `${outDir}/manifest.json`, JSON.stringify(m, null, 2) + "\n")
}
function baseRepo(t) {
  const root = mkdtempSync(path.join(tmpdir(), "preflight-fixture-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  git(root, "init", "-q", "-b", "main")
  git(root, "config", "user.email", "t@example.com")
  git(root, "config", "user.name", "T")
  write(
    root,
    "packages/eidos-file/package.json",
    JSON.stringify({ name: "@eidos.space/eidos-file", version: "1.0.0" })
  )
  write(
    root,
    "packages/eidos-file-ui/package.json",
    JSON.stringify({
      name: "@eidos.space/eidos-file-ui",
      version: "1.0.0",
      dependencies: { "@eidos.space/eidos-file": "workspace:^" },
    })
  )
  write(
    root,
    "packages/plugin-sdk/package.json",
    JSON.stringify({ name: "@eidos.space/plugin-sdk", version: "0.1.0" })
  )
  write(
    root,
    "packages/plugin-tools/package.json",
    JSON.stringify({ name: "@eidos.space/plugin-tools", version: "0.1.0" })
  )
  write(
    root,
    "apps/eidos-lite-desktop/package.json",
    JSON.stringify({ name: "lite", version: "0.1.0" })
  )
  write(root, "apps/eidos-lite-desktop/RELEASE_NOTES.md", "# 0.1.0\n")
  write(root, "packages/eidos-file/src/a.ts", "export const a = 1\n")
  write(
    root,
    "packages/eidos-file/generated/quickjs/eidos-runtime.js",
    "runtime1\n"
  )
  manifest(
    root,
    "packages/eidos-file/generated/quickjs",
    [
      {
        root: "packages/eidos-file/src",
        files: ["packages/eidos-file/src/a.ts"],
      },
      {
        root: "packages/eidos-file/package.json",
        files: ["packages/eidos-file/package.json"],
      },
    ],
    ["packages/eidos-file/generated/quickjs/eidos-runtime.js"]
  )
  write(root, "packages/markdown/src/m.ts", "export const m = 1\n")
  write(
    root,
    "packages/eidos-file-serve/generated/ui/index.html",
    "<html>1</html>\n"
  )
  manifest(
    root,
    "packages/eidos-file-serve/generated/ui",
    [{ root: "packages/markdown/src", files: ["packages/markdown/src/m.ts"] }],
    ["packages/eidos-file-serve/generated/ui/index.html"]
  )
  git(root, "add", "-A")
  git(root, "commit", "-qm", "base")
  git(root, "tag", "lite-v0.1.0")
  return root
}
function commitAll(root, msg) {
  git(root, "add", "-A")
  git(root, "commit", "-qm", msg)
}
function run(root, ...args) {
  const r = spawnSync("node", [SCRIPT, "--repo", root, ...args], {
    encoding: "utf8",
  })
  let json = null
  try {
    json = JSON.parse(r.stdout)
  } catch {}
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr }
}
const codes = (j) => (j.findings || []).map((f) => f.code)

test("clean source+artifact change: surfaces, triggers, concrete checks, no blockers", (t) => {
  const root = baseRepo(t)
  write(root, "packages/eidos-file/src/a.ts", "export const a = 2\n")
  write(
    root,
    "packages/eidos-file/generated/quickjs/eidos-runtime.js",
    "runtime2\n"
  )
  manifest(
    root,
    "packages/eidos-file/generated/quickjs",
    [
      {
        root: "packages/eidos-file/src",
        files: ["packages/eidos-file/src/a.ts"],
      },
      {
        root: "packages/eidos-file/package.json",
        files: ["packages/eidos-file/package.json"],
      },
    ],
    ["packages/eidos-file/generated/quickjs/eidos-runtime.js"]
  )
  commitAll(root, "change runtime")
  const r = run(root, "--from", "lite-v0.1.0", "--to", "HEAD")
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.json.baselineIsAncestor, true)
  assert.equal(r.json.commitsSinceBaseline, 1)
  assert.ok(
    r.json.affectedSurfaces.some((s) => s.name === "eidos-file-packages")
  )
  assert.ok(
    r.json.affectedSurfaces.some((s) => s.name === "mobile"),
    "shared File must flag mobile"
  )
  assert.ok(r.json.riskTriggers.includes("quickjs-bridge"))
  assert.ok(
    r.json.suggestedChecksNotRun.some((c) =>
      c.command?.startsWith("cargo test -p eidos-runtime-host")
    )
  )
  assert.equal(r.json.manifests.quickjs.stale, false)
  assert.equal(r.json.manifests.serve.stale, false)
  assert.match(r.json.disclaimer, /never builds/)
})

test("stale quickjs input: added source file is a blocker with refresh command", (t) => {
  const root = baseRepo(t)
  write(root, "packages/eidos-file/src/new.ts", "export const n = 1\n") // not in manifest
  commitAll(root, "add source only")
  const r = run(root, "--from", "lite-v0.1.0", "--to", "HEAD")
  assert.equal(r.status, 1)
  assert.ok(
    codes(r.json).includes("quickjs-inputs-stale"),
    JSON.stringify(r.json.findings)
  )
  const f = r.json.findings.find((x) => x.code === "quickjs-inputs-stale")
  assert.ok(f.paths.includes("packages/eidos-file/src/new.ts"))
  assert.match(f.message, /build:quickjs/)
  assert.equal(r.json.manifests.quickjs.inputs.counts.added, 1)
})

test("stale quickjs output and serve input are both detected", (t) => {
  const root = baseRepo(t)
  write(
    root,
    "packages/eidos-file/generated/quickjs/eidos-runtime.js",
    "tampered\n"
  ) // output drift, manifest untouched
  write(root, "packages/markdown/src/m.ts", "export const m = 2\n") // serve input drift
  commitAll(root, "drift")
  const r = run(root, "--from", "lite-v0.1.0", "--to", "HEAD")
  assert.equal(r.status, 1)
  assert.ok(
    codes(r.json).includes("quickjs-outputs-stale"),
    codes(r.json).join()
  )
  assert.ok(codes(r.json).includes("serve-inputs-stale"), codes(r.json).join())
  assert.deepEqual(r.json.summary.staleManifests.sort(), ["quickjs", "serve"])
})

test("removed output file is stale", (t) => {
  const root = baseRepo(t)
  rmSync(
    path.join(root, "packages/eidos-file/generated/quickjs/eidos-runtime.js")
  )
  // Keep a placeholder so ls-tree still sees dir? Removing sole artifact: manifest lists it, snapshot misses it.
  write(root, "packages/eidos-file/generated/quickjs/other.js", "x\n")
  commitAll(root, "swap output")
  const r = run(root, "--from", "lite-v0.1.0", "--to", "HEAD")
  assert.equal(r.status, 1)
  assert.ok(codes(r.json).includes("quickjs-outputs-stale"))
  assert.equal(r.json.manifests.quickjs.outputs.counts.removed, 1)
})

test("scope: android-only change flags mobile, no plugin gate", (t) => {
  const root = baseRepo(t)
  write(root, "apps/eidos-android/app/src/Main.kt", "fun x() {}\n")
  commitAll(root, "android")
  const r = run(root, "--from", "lite-v0.1.0")
  assert.equal(r.status, 0)
  assert.deepEqual(
    r.json.affectedSurfaces.map((s) => s.name),
    ["android"]
  )
  assert.ok(r.json.riskTriggers.includes("mobile"))
  assert.ok(!r.json.suggestedChecksNotRun.some((c) => c.id === "ios-archive"))
  assert.ok(
    !r.json.suggestedChecksNotRun.some((c) => c.id.startsWith("plugin-"))
  )
})

test("scope: plugin-sdk change requires registry/template gate before PR", (t) => {
  const root = baseRepo(t)
  write(root, "packages/plugin-sdk/src/index.ts", "export const p = 1\n")
  commitAll(root, "sdk")
  const r = run(root, "--from", "lite-v0.1.0")
  assert.equal(r.status, 0)
  assert.ok(r.json.riskTriggers.includes("plugin-api"))
  assert.ok(
    r.json.suggestedChecksNotRun.some((c) => c.id === "plugin-registry-matrix")
  )
  assert.ok(
    r.json.suggestedChecksNotRun.some((c) =>
      c.command?.includes("EIDOS_PLUGIN_CLI")
    )
  )
})

test("package cohort mismatch is a blocker", (t) => {
  const root = baseRepo(t)
  write(
    root,
    "packages/eidos-file-ui/package.json",
    JSON.stringify({
      name: "@eidos.space/eidos-file-ui",
      version: "1.1.0",
      dependencies: { "@eidos.space/eidos-file": "workspace:^" },
    })
  )
  commitAll(root, "bump ui only")
  const r = run(root, "--from", "lite-v0.1.0")
  assert.equal(r.status, 1)
  assert.ok(codes(r.json).includes("package-cohort-mismatch"))
})

test("unchanged lite version is a recommendation, not a blocker (early prep)", (t) => {
  const root = baseRepo(t)
  write(root, "apps/eidos-lite-desktop/src/x.ts", "export const x = 1\n")
  commitAll(root, "lite tweak")
  const r = run(root, "--from", "lite-v0.1.0")
  assert.equal(r.status, 0, JSON.stringify(r.json.findings))
  assert.ok(codes(r.json).includes("lite-version-unchanged"))
  assert.equal(
    r.json.findings.find((f) => f.code === "lite-version-unchanged").severity,
    "recommendation"
  )
})

test("errors: unknown rev, non-ancestor, missing --from, --help", (t) => {
  const root = baseRepo(t)
  let r = run(root, "--from", "lite-v9.9.9")
  assert.equal(r.status, 2)
  assert.ok(codes(r.json).includes("unknown-rev"))
  r = run(root)
  assert.equal(r.status, 2)
  assert.ok(codes(r.json).includes("invalid-args"))
  const orphan = spawnSync(
    "git",
    ["-C", root, "checkout", "--orphan", "other"],
    { encoding: "utf8" }
  )
  assert.equal(orphan.status, 0)
  git(root, "rm", "-rfq", ".")
  write(root, "README.md", "other\n")
  commitAll(root, "orphan")
  const head = git(root, "rev-parse", "HEAD")
  r = run(root, "--from", "lite-v0.1.0", "--to", head)
  assert.equal(r.status, 1)
  assert.ok(
    codes(r.json).includes("baseline-not-ancestor"),
    JSON.stringify(r.json.findings)
  )
  const help = spawnSync("node", [SCRIPT, "--help"], { encoding: "utf8" })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /--from <published-tag>/)
})

test("detect a missing QuickJS assertion independently of manifest status", (t) => {
  const root = baseRepo(t)
  write(
    root,
    "packages/eidos-file/src/quickjs/selftest.ts",
    'checks.push("first")\nchecks.push("new")'
  )
  write(
    root,
    "packages/eidos-file/src/quickjs/bridge.test.ts",
    'expect(report.checks).toEqual(["first"])'
  )
  commitAll(root, "stale expectation")
  const r = run(root, "--from", "lite-v0.1.0")
  assert.ok(codes(r.json).includes("quickjs-check-list-mismatch"))
  assert.equal(r.json.quickJsChecks.index, 1)
})

test("detect Graft pin changes even if no Graft-named file changed", (t) => {
  const root = baseRepo(t)
  write(
    root,
    "apps/eidos-lite-desktop/package.json",
    JSON.stringify({
      version: "0.1.1",
      dependencies: { "@eidos.space/graft": "1.0.0" },
    })
  )
  commitAll(root, "upgrade")
  const r = run(root, "--from", "lite-v0.1.0")
  assert.ok(r.json.riskTriggers.includes("graft"))
})
