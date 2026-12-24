#!/usr/bin/env node
// Read-only early release preflight. Builtins only; no network/build/publish.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"

const TEXT_EXT = /\.(?:[cm]?js|tsx?|json|html|css|svg|sql|md)$/u
const MAX_LIST = 50
const CANONICAL = {
  quickjs: {
    manifestPath: "packages/eidos-file/generated/quickjs/manifest.json",
    fallbackOutputs: ["packages/eidos-file/generated/quickjs"],
    refresh: "pnpm --filter @eidos.space/eidos-file build:quickjs",
  },
  serve: {
    manifestPath: "packages/eidos-file-serve/generated/ui/manifest.json",
    fallbackOutputs: ["packages/eidos-file-serve/generated/ui"],
    refresh: "pnpm --filter @eidos.space/eidos-file-serve build",
  },
}
const USAGE = `Usage: node .codex/skills/eidos-release/scripts/release-preflight.mjs --from <published-tag> [--to <rev>] [--repo <path>]

Read-only early preflight. Run from the real repository root. Inspects exact
committed git objects at --to (default HEAD) relative to --from: ancestry,
diff, affected surfaces, stale committed QuickJS/Serve-UI manifests, and
package cohort versions. Prints JSON to stdout; exits non-zero on blockers.
Missing final release notes / version bump are recommendations, not blockers,
in this early stage. Never builds, publishes, touches the network, or claims
a release is ready. Suggested checks are scoped hints, not new gates.

Options:
  --from <rev>   Published baseline tag/ref (required), e.g. lite-v0.44.1
  --to <rev>     Target rev (default HEAD)
  --repo <path>  Repository root (default: git toplevel of cwd)
  --help, -h     Show this help`

function parseArgs(argv) {
  const out = { to: "HEAD", repo: null, from: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--help" || a === "-h") return { help: true }
    if (a === "--from" || a === "--to" || a === "--repo") {
      const v = argv[++i]
      if (!v || v.startsWith("-")) return { error: `missing value for ${a}` }
      out[a.slice(2)] = v
    } else if (
      a.startsWith("--from=") ||
      a.startsWith("--to=") ||
      a.startsWith("--repo=")
    ) {
      const [k, v] = a.split(/=(.*)/s).filter((x, j) => j < 2)
      out[k.slice(2)] = v
    } else return { error: `unknown argument: ${a}` }
  }
  if (!out.from) return { error: "missing required --from <published-tag>" }
  return out
}
const safeRev = (r) =>
  typeof r === "string" &&
  r.length > 0 &&
  !r.startsWith("-") &&
  !/[\s:~^?*[\]\\]/.test(r.replace(/\^\{commit\}$/, "")) &&
  !r.includes("..")
const safePath = (p) =>
  typeof p === "string" &&
  p.length > 0 &&
  !p.startsWith("/") &&
  !p.startsWith("-") &&
  !p.startsWith(":") &&
  !p.split("/").includes("..") &&
  !p.includes("\\")

function git(
  repo,
  args,
  { binary = false, input = null, maxBuffer = 64 * 1024 * 1024 } = {}
) {
  const r = spawnSync("git", ["-C", repo, ...args], {
    input,
    maxBuffer,
    encoding: binary ? null : "utf8",
  })
  return r
}
function gitOk(repo, args, opts) {
  const r = git(repo, args, opts)
  if (r.error) throw new Error(`git ${args[0]} failed: ${r.error.message}`)
  if (r.status !== 0) return null
  return r.stdout
}
function resolveCommit(repo, rev) {
  if (!safeRev(rev)) return null
  const r = git(repo, ["rev-parse", "--verify", `${rev}^{commit}`])
  if (r.status !== 0) return null
  return String(r.stdout).trim()
}
function readTextAt(repo, sha, path) {
  if (!safePath(path)) return null
  const r = git(repo, ["cat-file", "-p", `${sha}:${path}`], {
    maxBuffer: 16 * 1024 * 1024,
  })
  return r.status === 0 ? String(r.stdout) : null
}
function readJsonAt(repo, sha, path) {
  const t = readTextAt(repo, sha, path)
  if (t == null) return { missing: true }
  try {
    return { value: JSON.parse(t) }
  } catch (e) {
    return { error: String(e) }
  }
}
// Snapshot roots at a commit exactly like scripts/generated-assets.mjs +
// crates/eidos-runtime-host/build.rs: walk git tree, skip any manifest.json,
// sha256 contents with CRLF->LF normalization for text extensions.
function snapshot(repo, sha, roots) {
  const entries = new Map() // path -> blob oid
  for (const root of roots) {
    const r = git(repo, ["ls-tree", "-r", "-z", sha, "--", root], {
      binary: true,
      maxBuffer: 32 * 1024 * 1024,
    })
    if (r.status !== 0) throw new Error(`git ls-tree failed for ${root}`)
    for (const rec of r.stdout.toString("utf8").split("\0")) {
      if (!rec) continue
      const tab = rec.indexOf("\t")
      if (tab < 0) continue
      const meta = rec.slice(0, tab).split(" ")
      const oid = meta[2],
        p = rec.slice(tab + 1)
      if (meta[1] === "blob" && p.split("/").pop() !== "manifest.json")
        entries.set(p, oid)
    }
  }
  const files = {}
  const oids = [...new Set(entries.values())]
  const byOid = new Map()
  if (oids.length) {
    const r = git(repo, ["cat-file", "--batch"], {
      binary: true,
      input: oids.join("\n") + "\n",
      maxBuffer: 256 * 1024 * 1024,
    })
    if (r.status !== 0) throw new Error("git cat-file --batch failed")
    let off = 0
    const buf = r.stdout
    for (const oid of oids) {
      const nl = buf.indexOf(10, off)
      const header = buf.toString("utf8", off, nl).split(" ")
      if (header[1] === "missing") {
        byOid.set(oid, null)
        off = nl + 1
        continue
      }
      const size = Number(header[2])
      const start = nl + 1
      byOid.set(oid, buf.subarray(start, start + size))
      off = start + size + 1 // trailing LF
    }
  }
  for (const [p, oid] of entries) {
    const bytes = byOid.get(oid)
    if (!bytes) throw new Error(`missing blob ${oid} for ${p}`)
    const content = TEXT_EXT.test(p)
      ? Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8")
      : bytes
    files[p] = createHash("sha256").update(content).digest("hex")
  }
  return files
}
function compare(actual, expected) {
  const added = [],
    removed = [],
    changed = []
  for (const k of Object.keys(actual)) {
    if (!(k in expected)) added.push(k)
    else if (actual[k] !== expected[k]) changed.push(k)
  }
  for (const k of Object.keys(expected)) if (!(k in actual)) removed.push(k)
  added.sort()
  removed.sort()
  changed.sort()
  return {
    counts: {
      actual: Object.keys(actual).length,
      expected: Object.keys(expected).length,
      added: added.length,
      removed: removed.length,
      changed: changed.length,
    },
    added: added.slice(0, MAX_LIST),
    removed: removed.slice(0, MAX_LIST),
    changed: changed.slice(0, MAX_LIST),
    truncated:
      added.length > MAX_LIST ||
      removed.length > MAX_LIST ||
      changed.length > MAX_LIST,
  }
}
function checkManifest(repo, sha, kind, findings) {
  const def = CANONICAL[kind]
  const res = {
    kind,
    manifestPath: def.manifestPath,
    present: false,
    stale: false,
    refreshCommand: def.refresh,
  }
  const parsed = readJsonAt(repo, sha, def.manifestPath)
  if (parsed.missing || parsed.error) {
    res.stale = true
    findings.push({
      severity: "error",
      code: `${kind}-manifest-${parsed.missing ? "missing" : "invalid"}`,
      message: `${kind} manifest ${def.manifestPath} is ${parsed.missing ? "missing" : "invalid JSON"} at target. Run: ${def.refresh}`,
      paths: [def.manifestPath],
    })
    return res
  }
  res.present = true
  const m = parsed.value
  for (const section of ["inputs", "outputs"]) {
    const roots = m?.[section]?.roots,
      expected = m?.[section]?.files
    if (
      !Array.isArray(roots) ||
      !roots.length ||
      !expected ||
      Array.isArray(expected) ||
      typeof expected !== "object" ||
      !Object.keys(expected).length
    ) {
      findings.push({
        severity: "error",
        code: `${kind}-manifest-malformed`,
        message: `${kind} manifest section "${section}" lacks roots/files. Run: ${def.refresh}`,
        paths: [def.manifestPath],
      })
      res.stale = true
      continue
    }
    const bad = roots.filter((x) => !safePath(x))
    if (bad.length) {
      findings.push({
        severity: "error",
        code: `${kind}-manifest-unsafe-root`,
        message: `${kind} manifest has unsafe roots: ${bad.join(", ")}`,
        paths: [def.manifestPath],
      })
      res.stale = true
      res[section] = { roots }
      continue
    }
    let actual
    try {
      actual = snapshot(repo, sha, roots)
    } catch (e) {
      findings.push({
        severity: "error",
        code: `${kind}-manifest-unreadable`,
        message: `${kind} ${section} snapshot failed: ${e.message}`,
        paths: [],
      })
      res.stale = true
      continue
    }
    const c = compare(actual, expected)
    res[section] = { roots, ...c }
    if (c.counts.added || c.counts.removed || c.counts.changed) {
      res.stale = true
      findings.push({
        severity: "error",
        code: `${kind}-${section}-stale`,
        message: `${kind} ${section} stale vs ${section} hashes (+${c.counts.added}/-${c.counts.removed}/~${c.counts.changed}). Run: ${def.refresh}`,
        paths: [...c.added, ...c.removed, ...c.changed].slice(0, MAX_LIST),
      })
    }
  }
  return res
}
// Conservative surface rules: path prefix -> surfaces, triggers.
const RULES = [
  [
    "packages/eidos-file/",
    ["eidos-file-packages", "lite", "web", "cli-runtime", "mobile", "publish"],
    ["shared-file", "quickjs-bridge", "serve-ui"],
  ],
  [
    "packages/eidos-file-ui/",
    ["eidos-file-packages", "lite", "web", "mobile", "cli-serve", "publish"],
    ["shared-ui", "serve-ui"],
  ],
  [
    "packages/markdown/",
    ["lite", "web", "mobile", "cli-serve", "publish"],
    ["shared-markdown", "serve-ui"],
  ],
  [
    "packages/eidos-file-serve/",
    ["web", "mobile", "cli-serve", "publish"],
    ["serve-ui"],
  ],
  [
    "packages/plugin-sdk/",
    ["plugin-sdk-tools", "lite", "cli", "web", "android", "ios"],
    ["plugin-api"],
  ],
  [
    "packages/plugin-tools/",
    ["plugin-sdk-tools", "lite", "cli", "web", "android", "ios"],
    ["plugin-api", "plugin-templates"],
  ],
  [
    "packages/plugin-runtime/",
    ["lite", "web", "android", "ios", "cli-serve"],
    ["plugin-api", "serve-ui"],
  ],
  ["packages/plugin-sandbox/", ["lite", "android", "ios"], ["plugin-api"]],
  [
    "packages/mobile-plugin-host/",
    ["android", "ios"],
    ["plugin-api", "mobile"],
  ],
  ["crates/eidos-plugin-sandbox/", ["lite", "cli"], ["plugin-api"]],
  [
    "crates/eidos-runtime-host/",
    ["cli-runtime", "lite-publish-engine", "publish", "android", "ios"],
    ["cli-runtime", "quickjs-bridge"],
  ],
  ["crates/eidos-mobile-host/", ["android", "ios"], ["mobile", "cli-runtime"]],
  [
    "crates/eidos-publish/",
    ["cli-runtime", "publish", "lite-publish-engine"],
    ["cli-runtime"],
  ],
  [
    "crates/",
    ["cli-runtime", "lite-publish-engine", "publish", "android", "ios"],
    ["cli-runtime"],
  ],
  ["apps/cli/", ["cli", "lite-publish-engine", "publish"], ["cli-runtime"]],
  ["apps/eidos-lite-desktop/src/main/graft/", ["lite"], ["graft"]],
  ["apps/eidos-lite-desktop/", ["lite"], []],
  ["apps/eidos-android/", ["android"], ["mobile"]],
  ["apps/eidos-ios/", ["ios"], ["mobile"]],
  ["apps/eidos-file-web/", ["web"], []],
  ["apps/eidos-publish/", ["publish"], []],
  ["apps/eidos-file-relay/", ["publish", "relay"], []],
  ["apps/download/", ["download-worker"], []],
  [
    "docs/specs/",
    ["eidos-file-packages", "lite", "web", "cli-runtime", "mobile"],
    ["spec-contract"],
  ],
  [
    "scripts/build-quickjs.mjs",
    ["cli-runtime", "mobile", "lite-publish-engine", "publish"],
    ["quickjs-bridge"],
  ],
  [
    "scripts/generated-assets.mjs",
    ["cli-runtime", "mobile", "lite-publish-engine", "publish"],
    ["quickjs-bridge", "serve-ui"],
  ],
  ["scripts/prepare-mobile-native.mjs", ["android", "ios"], ["mobile"]],
  [
    "Cargo.toml",
    ["cli-runtime", "android", "ios"],
    ["cli-runtime", "graft-conditional"],
  ],
  [
    "Cargo.lock",
    ["cli-runtime", "android", "ios"],
    ["cli-runtime", "graft-conditional"],
  ],
  [
    "pnpm-lock.yaml",
    ["eidos-file-packages", "plugin-sdk-tools", "lite", "cli-serve"],
    ["serve-ui", "quickjs-bridge", "graft-conditional"],
  ],
]
function classify(paths) {
  const surfaces = new Map(),
    triggers = new Set(),
    covered = new Set()
  const add = (s, p) => {
    if (covered.has(s + "\0" + p)) return
    covered.add(s + "\0" + p)
    if (!surfaces.has(s)) surfaces.set(s, { name: s, count: 0, paths: [] })
    const e = surfaces.get(s)
    e.count++
    if (e.paths.length < 20) e.paths.push(p)
  }
  for (const p of paths) {
    let matched = false
    for (const [pre, ss, tt] of RULES) {
      if (p === pre || p.startsWith(pre)) {
        matched = true
        ss.forEach((s) => add(s, p))
        tt.forEach((t) => triggers.add(t))
      }
    }
    if (
      !matched &&
      !p.startsWith("docs/") &&
      !p.startsWith(".codex/") &&
      !p.startsWith("skills/")
    ) {
      // Conservative: unknown code paths can still ship; docs-only excluded above.
      if (/\.(ts|tsx|js|mjs|rs|kt|swift)$/.test(p)) {
        add("unknown-code-review", p)
        triggers.add("unclassified-code")
      }
    }
    if (/(^|\/)graft/i.test(p)) triggers.add("graft")
  }
  return {
    surfaces: [...surfaces.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    ),
    triggers: [...triggers].sort(),
  }
}
function depMatches(range, version) {
  if (!range) return false
  const r = String(range).replace(/^workspace:/, "")
  if (r === "*" || r === "^" || r === "~") return true
  return r.replace(/^[\^~]/, "") === version
}
function suggestedChecks(triggers, surfaces, manifests) {
  const names = new Set(surfaces.map((s) => s.name))
  const checks = [],
    seen = new Set()
  const add = (id, command, reason) => {
    if (!seen.has(command)) {
      seen.add(command)
      checks.push({ id, command, reason, status: "not-run" })
    }
  }
  const has = (...ts) => ts.some((t) => triggers.includes(t))
  if (has("quickjs-bridge")) {
    if (manifests.quickjs.stale)
      add(
        "refresh-quickjs",
        CANONICAL.quickjs.refresh,
        "QuickJS inputs changed; committed bundle+manifest must match sources (this script does not build)."
      )
    add(
      "quickjs-bridge",
      "pnpm --filter @eidos.space/eidos-file test src/quickjs/bridge.test.ts",
      "Confirm the conformance test actually ran. A skip is not proof."
    )
    if (!has("cli-runtime"))
      add(
        "quickjs-bridge-rust",
        "cargo test -p eidos-runtime-host --locked",
        "Rust QuickJS bridge executes the committed bundle (crates/eidos-runtime-host)."
      )
  }
  if (has("serve-ui")) {
    if (manifests.serve.stale)
      add(
        "refresh-serve-ui",
        CANONICAL.serve.refresh,
        "Serve UI inputs changed; committed generated/ui+manifest must match sources."
      )
    if (!names.has("eidos-file-packages"))
      add(
        "serve-ui-tests",
        "pnpm --filter @eidos.space/eidos-file-serve test",
        "Serve package tests."
      )
  }
  if (names.has("eidos-file-packages"))
    add(
      "eidos-file-cohort-tests",
      "pnpm test:eidos-file",
      "Shared File/UI cohort: eidos-file + eidos-file-ui + serve + web tests."
    )
  if (has("plugin-api", "plugin-templates")) {
    add(
      "plugin-sdk-tests",
      "pnpm --filter @eidos.space/plugin-sdk test && pnpm --filter @eidos.space/plugin-sdk typecheck",
      "Plugin SDK contract."
    )
    add(
      "plugin-runtime-tests",
      "pnpm --filter @eidos.space/plugin-runtime test",
      "Plugin runtime host contract."
    )
    add(
      "plugin-tools-candidate-cli",
      'EIDOS_PLUGIN_CLI="${EIDOS_PLUGIN_CLI:?set candidate CLI path}" pnpm --filter @eidos.space/plugin-tools test',
      "Template integration against candidate CLI (see plugin-api-release.md)."
    )
    checks.push({
      id: "plugin-registry-matrix",
      command: null,
      reason:
        "Manual gate before PR/tag: give every eidos-space/registry entry and plugin-tools template a disposition (adapted+verified or unaffected+evidence); SDK tests alone do not close this gate.",
      status: "not-run",
    })
  }
  if (has("graft")) {
    add(
      "graft-lite",
      "pnpm smoke:eidos-lite-graft",
      "Lite Graft integration against published SDK (see eidos-lite-release.md pins)."
    )
    add("graft-cli", "pnpm smoke:cli-graft", "CLI Graft smoke.")
  }
  if (names.has("mobile") || names.has("android")) {
    add(
      "android-build-test",
      "pnpm build:eidos-android && pnpm test:eidos-android",
      "Shared File/UI/Markdown or mobile host changed; verify Android build (still needs real-device proof separately)."
    )
  }
  if (names.has("mobile") || names.has("ios")) {
    checks.push({
      id: "ios-archive",
      command: null,
      reason:
        "Manual gate: build/sign iOS archive via references/ios-release.md and verify TestFlight; no single repo command proves iOS delivery.",
      status: "not-run",
    })
  }
  if (has("cli-runtime"))
    add(
      "rust-workspace",
      "cargo test --workspace --locked --features eidos-mobile-host/ffi",
      "CLI/runtime crates changed; workspace + mobile FFI feature build."
    )
  if (names.has("lite"))
    checks.push({
      id: "lite-pr-ci",
      command: null,
      reason:
        "Reuse matching Desktop Gates evidence for full coverage. Run focused tests locally.",
      status: "not-run",
    })
  if (has("spec-contract") && !names.has("eidos-file-packages"))
    add(
      "spec-conformance",
      "pnpm --filter @eidos.space/eidos-file test",
      "Normative spec changed; conformance suite must cover the contract change."
    )
  return checks
}

// A skipped node:sqlite test can hide a stale bridge assertion. Only compare
// the current literal shape. Dynamic check lists need the actual test.
function compareQuickJsChecks(repo, sha, findings) {
  const paths = ["selftest.ts", "bridge.test.ts"].map(
    (name) => "packages/eidos-file/src/quickjs/" + name
  )
  const [source, test] = paths.map((file) => readTextAt(repo, sha, file))
  if (source == null && test == null) return { status: "absent" }
  const list = test?.match(
    /expect\(report\.checks\)\.toEqual\(\[([^\]]*)\]\)/
  )?.[1]
  const calls = [...(source || "").matchAll(/^\s*checks\.push\(([^)]*)\)/gm)]
  const literal = /^\s*["']([^"']+)["']\s*$/
  const emitted = calls.map((m) => m[1].match(literal)?.[1])
  const expected = list
    ?.split(",")
    .filter((x) => x.trim())
    .map((x) => x.match(literal)?.[1])
  if (
    !expected?.length ||
    !emitted.length ||
    expected.includes(undefined) ||
    emitted.includes(undefined)
  ) {
    findings.push({
      severity: "recommendation",
      code: "quickjs-list-review",
      paths,
      message:
        "Cannot compare literal check lists. Verify the bridge test executes on a supported node:sqlite runtime.",
    })
    return { status: "needs-review" }
  }
  const at = emitted.findIndex((name, i) => expected[i] !== name)
  if (at === -1 && emitted.length === expected.length)
    return { status: "matched", count: emitted.length }
  const i = at === -1 ? emitted.length : at
  findings.push({
    severity: "error",
    code: "quickjs-check-list-mismatch",
    paths,
    message:
      "Check " +
      (i + 1) +
      ": self-test emits " +
      (emitted[i] ?? "<end>") +
      ", bridge expects " +
      (expected[i] ?? "<end>") +
      ". Review the contract, run the bridge test, then regenerate both manifests.",
  })
  return { status: "mismatch", index: i }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    process.stdout.write(USAGE + "\n")
    return 0
  }
  const findings = []
  const emit = (obj, code) => {
    process.stdout.write(JSON.stringify(obj, null, 2) + "\n")
    return code
  }
  if (args.error)
    return emit(
      {
        schema: "eidos-release-preflight/v1",
        readOnly: true,
        error: args.error,
        usage: USAGE,
        findings: [
          { severity: "error", code: "invalid-args", message: args.error },
        ],
      },
      2
    )
  const repoArg = args.repo || process.cwd()
  const top = spawnSync(
    "git",
    ["-C", repoArg, "rev-parse", "--show-toplevel"],
    { encoding: "utf8" }
  )
  if (top.status !== 0)
    return emit(
      {
        schema: "eidos-release-preflight/v1",
        readOnly: true,
        error: "not a git repository",
        findings: [
          {
            severity: "error",
            code: "not-a-git-repo",
            message: `git rev-parse failed under ${repoArg}`,
          },
        ],
      },
      2
    )
  const repo = String(top.stdout).trim()
  const fromSha = resolveCommit(repo, args.from)
  const toSha = resolveCommit(repo, args.to)
  if (!fromSha || !toSha) {
    const bad = !fromSha ? args.from : args.to
    return emit(
      {
        schema: "eidos-release-preflight/v1",
        readOnly: true,
        repoRoot: repo,
        from: { rev: args.from, sha: fromSha },
        to: { rev: args.to, sha: toSha },
        findings: [
          {
            severity: "error",
            code: "unknown-rev",
            message: `cannot resolve ${!fromSha ? "--from" : "--to"} rev: ${bad}`,
          },
        ],
      },
      2
    )
  }
  const ancestorR = git(repo, ["merge-base", "--is-ancestor", fromSha, toSha])
  const isAncestor = ancestorR.status === 0
  if (!isAncestor)
    findings.push({
      severity: "error",
      code: "baseline-not-ancestor",
      message: `--from ${args.from} (${fromSha}) is not an ancestor of --to ${args.to} (${toSha}); diff would not be a clean since-published range.`,
      paths: [],
    })
  const mb = gitOk(repo, ["merge-base", fromSha, toSha])
  const mergeBase = mb ? String(mb).trim() : null
  const countRaw = gitOk(repo, ["rev-list", "--count", `${fromSha}..${toSha}`])
  const commitCount = countRaw ? Number(String(countRaw).trim()) : 0
  if (isAncestor && commitCount === 0)
    findings.push({
      severity: "error",
      code: "empty-range",
      message: `--from and --to resolve to the same commit (${fromSha}); nothing to assess.`,
      paths: [],
    })
  // Diff (name-status, NUL-safe for renames)
  const changedFiles = []
  const dr = git(
    repo,
    ["diff", "--name-status", "-z", "--no-ext-diff", fromSha, toSha],
    { binary: true, maxBuffer: 32 * 1024 * 1024 }
  )
  if (dr.status === 0) {
    const toks = dr.stdout.toString("utf8").split("\0").filter(Boolean)
    for (let i = 0; i < toks.length; i++) {
      const st = toks[i]
      if (
        /^[RCMP]\d*$/.test(st) &&
        i + 2 < toks.length + 1 &&
        toks[i + 1] !== undefined &&
        toks[i + 2] !== undefined &&
        (st[0] === "R" || st[0] === "C")
      ) {
        changedFiles.push({
          status: st,
          path: toks[i + 2],
          oldPath: toks[i + 1],
        })
        i += 2
      } else if (i + 1 < toks.length) {
        changedFiles.push({ status: st, path: toks[i + 1] })
        i++
      }
    }
  } else
    findings.push({
      severity: "error",
      code: "diff-failed",
      message: "git diff between resolved SHAs failed.",
      paths: [],
    })
  const paths = [
    ...new Set(
      changedFiles.flatMap((f) => (f.oldPath ? [f.oldPath, f.path] : [f.path]))
    ),
  ]
  const { surfaces, triggers } = classify(paths)
  const liteManifest = "apps/eidos-lite-desktop/package.json"
  if (paths.includes(liteManifest)) {
    const graftPins = (sha) =>
      Object.entries(
        readJsonAt(repo, sha, liteManifest).value?.dependencies || {}
      )
        .filter(([name]) => name.includes("graft"))
        .sort()
    if (
      JSON.stringify(graftPins(fromSha)) !== JSON.stringify(graftPins(toSha)) &&
      !triggers.includes("graft")
    )
      triggers.push("graft")
  }
  if (
    paths.some(
      (p) => p.startsWith("apps/eidos-lite-desktop/src/") && /plugin/i.test(p)
    ) &&
    !triggers.includes("plugin-api")
  )
    findings.push({
      severity: "recommendation",
      code: "plugin-host-review",
      message:
        "Check whether host plugin behavior or capabilities changed. If so, run the registry and template gate.",
      paths: [],
    })
  const quickJsChecks = compareQuickJsChecks(repo, toSha, findings)
  // Manifests (only meaningful when the repo uses them; absent canonical roots -> blocker only if inputs present in tree)
  const manifests = {}
  for (const kind of ["quickjs", "serve"]) {
    // In an Eidos tree both artifacts are committed by contract, so a missing
    // manifest/output is a blocker here — never silently skipped.
    const isEidosTree =
      readTextAt(repo, toSha, "packages/eidos-file/package.json") != null
    const probe = git(
      repo,
      [
        "ls-tree",
        "--name-only",
        toSha,
        "--",
        CANONICAL[kind].fallbackOutputs[0],
      ],
      { binary: true }
    )
    const hasOutput =
      probe.status === 0 && String(probe.stdout).trim().length > 0
    if (
      isEidosTree ||
      hasOutput ||
      readTextAt(repo, toSha, CANONICAL[kind].manifestPath) != null
    )
      manifests[kind] = checkManifest(repo, toSha, kind, findings)
    else
      manifests[kind] = {
        kind,
        manifestPath: CANONICAL[kind].manifestPath,
        present: false,
        skipped: true,
        reason: "no generated output in tree at --to",
      }
  }
  // Package cohorts at --to
  const pkg = (p) => {
    const r = readJsonAt(repo, toSha, p)
    return r.value
      ? {
          path: p,
          name: r.value.name,
          version: r.value.version,
          dependencies: r.value.dependencies || {},
        }
      : { path: p, missing: r.missing, error: r.error }
  }
  const packages = {
    eidosFile: pkg("packages/eidos-file/package.json"),
    eidosFileUi: pkg("packages/eidos-file-ui/package.json"),
    pluginSdk: pkg("packages/plugin-sdk/package.json"),
    pluginTools: pkg("packages/plugin-tools/package.json"),
    lite: pkg("apps/eidos-lite-desktop/package.json"),
  }
  for (const item of Object.values(packages)) {
    if (item.error || (!item.missing && !item.version))
      findings.push({
        severity: "error",
        code: "invalid-package",
        message: "Invalid package manifest or version",
        paths: [item.path],
      })
    if (item.missing && readTextAt(repo, fromSha, item.path) != null)
      findings.push({
        severity: "error",
        code: "missing-package",
        message:
          "Previously present package manifest was removed; review release scope.",
        paths: [item.path],
      })
  }
  if (packages.eidosFile.version && packages.eidosFileUi.version) {
    if (packages.eidosFile.version !== packages.eidosFileUi.version)
      findings.push({
        severity: "error",
        code: "package-cohort-mismatch",
        message: `@eidos.space/eidos-file ${packages.eidosFile.version} != @eidos.space/eidos-file-ui ${packages.eidosFileUi.version}; they release as one cohort.`,
        paths: [packages.eidosFile.path, packages.eidosFileUi.path],
      })
    const dep = packages.eidosFileUi.dependencies?.["@eidos.space/eidos-file"]
    if (dep && !depMatches(dep, packages.eidosFile.version))
      findings.push({
        severity: "error",
        code: "package-cohort-dep-mismatch",
        message: `eidos-file-ui depends on @eidos.space/eidos-file "${dep}" but cohort version is ${packages.eidosFile.version} (source may use workspace:^; published tarball must resolve to ^${packages.eidosFile.version}).`,
        paths: [packages.eidosFileUi.path],
      })
  }
  if (
    packages.pluginSdk.version &&
    packages.pluginTools.version &&
    packages.pluginSdk.version !== packages.pluginTools.version
  )
    findings.push({
      severity: "error",
      code: "plugin-cohort-mismatch",
      message: `plugin-sdk ${packages.pluginSdk.version} != plugin-tools ${packages.pluginTools.version}; plugin packages share a version.`,
      paths: [packages.pluginSdk.path, packages.pluginTools.path],
    })
  // Early-stage recommendations (not blockers)
  const rec = (code, message, paths2 = []) =>
    findings.push({ severity: "recommendation", code, message, paths: paths2 })
  const liteTag = /^lite-v(.+)$/.exec(args.from)
  if (
    liteTag &&
    packages.lite.version &&
    packages.lite.version === liteTag[1] &&
    commitCount > 0
  )
    rec(
      "lite-version-unchanged",
      `Lite version still ${packages.lite.version} (= --from tag ${args.from}); bump apps/eidos-lite-desktop/package.json before tagging (not required in early prep).`,
      ["apps/eidos-lite-desktop/package.json"]
    )
  if (surfaces.some((s) => s.name === "lite")) {
    for (const p of [
      "apps/eidos-lite-desktop/RELEASE_NOTES.md",
      "apps/eidos-lite-desktop/RELEASE_NOTES.zh-CN.md",
    ])
      if (readTextAt(repo, toSha, p) == null)
        rec(
          "release-notes-missing",
          `${p} missing at --to; both languages are required before tagging (not an early-prep blocker).`,
          [p]
        )
    if (
      !paths.includes("apps/eidos-lite-desktop/RELEASE_NOTES.md") &&
      packages.lite.version &&
      liteTag &&
      packages.lite.version !== liteTag[1]
    )
      rec(
        "release-notes-unchanged",
        "Lite version moved past --from but RELEASE_NOTES.md unchanged since baseline; replace it completely for the new version before tagging.",
        ["apps/eidos-lite-desktop/RELEASE_NOTES.md"]
      )
  }
  if (triggers.includes("graft-conditional") && !triggers.includes("graft"))
    rec(
      "graft-lockfile-review",
      "Lockfile/Cargo inputs changed (conditional Graft trigger); confirm no bundled Graft SDK pin moved, or run the Graft gates listed in suggestedChecksNotRun.",
      ["Cargo.toml", "Cargo.lock", "pnpm-lock.yaml"].filter((p) =>
        paths.includes(p)
      )
    )
  const errors = findings.filter((f) => f.severity === "error")
  const report = {
    schema: "eidos-release-preflight/v1",
    mode: "early-preflight-read-only",
    readOnly: true,
    releasable: false,

    disclaimer:
      "Early read-only preflight only: blockers below must be cleared and applicable runbook gates verified before any release. This script never builds, publishes, or uses the network.",
    repoRoot: repo,
    from: { rev: args.from, sha: fromSha },
    to: { rev: args.to, sha: toSha },
    mergeBase,
    baselineIsAncestor: isAncestor,
    commitsSinceBaseline: commitCount,
    changedFileCount: changedFiles.length,
    changedFiles,
    affectedSurfaces: surfaces,
    riskTriggers: triggers,
    quickJsChecks,
    manifests,
    packages,
    findings,
    suggestedChecksNotRun: suggestedChecks(triggers, surfaces, manifests),
    summary: {
      blockers: errors.length,
      recommendations: findings.length - errors.length,
      staleManifests: Object.values(manifests)
        .filter((m) => m.stale)
        .map((m) => m.kind),
      verdict: errors.length
        ? "blocked"
        : "no-blockers-found-early-preflight-not-releasable-proof",
    },
  }
  return emit(report, errors.length ? 1 : 0)
}
process.exitCode = main()
