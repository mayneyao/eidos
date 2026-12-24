import { homedir } from "node:os"
import { isAbsolute, join, resolve, relative, sep } from "node:path"
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { cases } from "../../../../apps/eidos-lite-desktop/src/main/agent/benchmark/cases.ts"

const [suite, candidate, ...extra] = process.argv.slice(2)
if (!["smoke", "full"].includes(suite) || extra.length)
  throw Error(
    "Expected smoke or full, optionally followed by an absolute report directory"
  )
const root = join(homedir(), ".cache", "eidos-lite", "agent-bench")
const pin = join(root, "baseline-" + suite + ".json")
const ids = new Set(
  cases.filter((c) => suite === "full" || !c.extended).map((c) => c.id)
)
const json = (file) => JSON.parse(readFileSync(file, "utf8"))

function inspect(dir) {
  try {
    const file = join(dir, "summary.json")
    const { results, missing } = json(file)
    if (
      !Array.isArray(results) ||
      missing?.length ||
      results.length !== ids.size ||
      new Set(results.map((r) => r.id)).size !== ids.size
    )
      return
    let clean = true
    for (const row of results) {
      if (!ids.has(row?.id) || typeof row.run !== "string") return
      const raw = resolve(dir, row.run, "result.json")
      const local = relative(dir, raw)
      if (local.startsWith(".." + sep) || isAbsolute(local)) return
      const recorded = json(raw)
      if (
        recorded.id !== row.id ||
        recorded.dry ||
        recorded.model !== "opencode-go/deepseek-v4.1-flash"
      )
        return
      if (
        !row.pass ||
        row.unexpected?.length ||
        !Array.isArray(row.failures) ||
        row.errors !== row.failures.length ||
        row.failures.some((f) => !f.injected)
      )
        clean = false
    }
    const plan = join(dir, "plan.json")
    const single =
      existsSync(plan) &&
      json(plan).repeat === 1 &&
      results.every((row) => row.run === row.id)
    return { dir, clean, single, time: statSync(single ? plan : file).mtimeMs }
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error
  }
}

if (candidate !== undefined) {
  const report =
    isAbsolute(candidate) &&
    resolve(candidate, "..") === root &&
    inspect(candidate)
  if (!report?.clean || !report.single)
    throw Error(
      "Expected a clean, complete single run under " + root + " for " + suite
    )
  const temp = pin + "." + process.pid
  writeFileSync(temp, JSON.stringify({ dir: candidate }) + "\n", {
    flag: "wx",
    mode: 0o600,
  })
  renameSync(temp, pin)
  console.log(candidate)
} else {
  const pinned = existsSync(pin) && inspect(json(pin).dir)
  if (pinned?.clean && pinned.single) console.log(pinned.dir)
  else if (existsSync(root)) {
    const reports = readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => inspect(join(root, e.name)))
      .filter(Boolean)
      .sort((a, b) => Number(b.clean) - Number(a.clean) || b.time - a.time)
    if (reports.length) console.log(reports[0].dir)
  }
}
