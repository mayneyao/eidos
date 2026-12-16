import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { cases } from "../src/main/agent/benchmark/cases.ts"
import { report } from "./agent-bench-report.mjs"
import { review } from "./agent-bench-review.mjs"

const str = { type: "string" },
  flag = { type: "boolean" }
const { values: v } = parseArgs({
  options: {
    list: flag,
    dry: flag,
    case: str,
    suite: str,
    category: str,
    failed: str,
    issues: str,
    report: str,
    review: str,
    compare: str,
    repeat: str,
    out: str,
    help: flag,
  },
})
if (v.help) {
  console.log(
    "pnpm bench:agent [--list | --dry | --report DIR | --review DIR] [--case ID,ID | --category NAME | --suite smoke|full | --failed DIR | --issues DIR] [--repeat N] [--out NEW_DIR] [--compare BASELINE_DIR]"
  )
  process.exit(0)
}
const absolute = (p) => resolve(process.env.INIT_CWD || process.cwd(), p)
const baseline = v.compare ? absolute(v.compare) : undefined
if (v.review !== undefined) {
  if (!v.review || Object.keys(v).length !== 1)
    throw Error("Use --review DIR alone")
  review(absolute(v.review))
  process.exit(0)
}
if (v.report) {
  report(absolute(v.report), baseline)
  process.exit(0)
}
if (v.list) {
  for (const c of cases)
    console.log(c.id, c.write ? "write" : "read", c.prompts.join(" → "))
  process.exit(0)
}
if (new Set(cases.map((c) => c.id)).size !== cases.length)
  throw Error("Duplicate case ID")
if (
  [v.case, v.category, v.failed, v.issues, v.suite].filter(
    (x) => x !== undefined
  ).length > 1
)
  throw Error("Choose one selector")
const retry = v.failed ?? v.issues
function retryIds(dir) {
  const { missing = [], results } = JSON.parse(
    readFileSync(join(absolute(dir), "summary.json"), "utf8")
  )
  return [
    ...missing,
    ...results
      .filter(
        (r) => !r.pass || (v.issues && r.failures.some((f) => !f.injected))
      )
      .map((r) => r.id),
  ]
}
const failed = retry !== undefined ? retryIds(retry) : null
const selected = failed ?? v.case?.split(",")
const suite = v.suite ?? "smoke"
if (!["smoke", "full"].includes(suite)) throw Error("Unknown suite")
const ids = cases
  .filter((c) =>
    selected
      ? selected.includes(c.id)
      : v.category !== undefined
        ? c.id.startsWith(v.category + "-")
        : suite === "full" || !c.extended
  )
  .map((c) => c.id)
if (selected?.some((id) => !ids.includes(id))) throw Error("Unknown case")
if (!ids.length) {
  if (failed) {
    console.log("No matching cases to retry")
    process.exit(0)
  }
  throw Error("Empty selection")
}
const repeat = Number(v.repeat ?? 1)
if (!Number.isInteger(repeat) || repeat < 1 || repeat > 5)
  throw Error("Repeat must be 1–5")
if (!existsSync("dist-electron/runtime-worker.js"))
  throw Error("Run pnpm build:eidos-lite:dev first")
const root = join(homedir(), ".cache", "eidos-lite", "agent-bench")
const dir = v.out
  ? absolute(v.out)
  : join(root, new Date().toISOString().replaceAll(":", "-"))
if (baseline && !existsSync(join(baseline, "summary.json")))
  throw Error("Baseline summary missing")
mkdirSync(resolve(dir, ".."), { recursive: true })
mkdirSync(dir, { mode: 0o700 })
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()
const sources = git(
  "ls-files",
  "-co",
  "--exclude-standard",
  "src/runtime/agent",
  "src/main/agent",
  "src/shared/agent",
  "scripts/agent-bench*",
  "benchmark.config.ts",
  "package.json"
)
  .split("\n")
  .filter(existsSync)
  .sort()
const hashes = ["dist-electron/runtime-worker.js", ...sources].map(
  (file) =>
    createHash("sha256").update(readFileSync(file)).digest("hex") + "  " + file
)
writeFileSync(
  join(dir, "sources.txt"),
  [git("rev-parse", "HEAD"), ...hashes].join("\n") + "\n"
)
writeFileSync(
  join(dir, "plan.json"),
  JSON.stringify({ ids, repeat, dry: !!v.dry }, null, 2)
)
console.log(
  dir,
  ids.length + " cases × " + repeat,
  v.dry ? "fixture check" : "LIVE opencode-go/deepseek-v4.1-flash"
)
for (let i = 0; i < repeat; i++) {
  const run = repeat === 1 ? dir : join(dir, "repeat-" + (i + 1))
  const child = spawnSync(
    process.execPath,
    [
      "../../scripts/run-electron-node.mjs",
      "../../node_modules/vitest/vitest.mjs",
      "run",
      "--config",
      "benchmark.config.ts",
      "--reporter=verbose",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        EIDOS_BENCH_OUT: run,
        EIDOS_BENCH_CASES: ids.join(","),
        EIDOS_BENCH_DRY: v.dry ? "1" : "0",
      },
    }
  )
  if (child.status !== 0) {
    process.exitCode = 2
    break
  }
}
if (!v.dry) {
  const summary = report(dir, baseline)
  if (summary.results.length !== ids.length * repeat) process.exitCode = 2
  else if (summary.results.some((r) => !r.pass)) process.exitCode = 1
}
