import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const script = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "wait-release-ci.mjs"
)
const SHA = "a".repeat(40)
const STALE_SHA = "b".repeat(40)
const REPO = "owner/repo"

const mockGh = String.raw`#!/usr/bin/env node
const fs = require("node:fs")
const args = process.argv.slice(2)
const joined = args.join(" ")
const scenario = process.env.WAIT_CI_SCENARIO || "success-pr"
const statePath = process.env.WAIT_CI_STATE
fs.appendFileSync(process.env.WAIT_CI_LOG, JSON.stringify(args) + "\n")
function load() { try { return JSON.parse(fs.readFileSync(statePath, "utf8")) } catch { return {} } }
function bump(key) { const s = load(); s[key] = (s[key] || 0) + 1; fs.writeFileSync(statePath, JSON.stringify(s)); return s[key] }
function out(value) { process.stdout.write(JSON.stringify(value)); process.exit(0) }
function fail(message, code = 1) { process.stderr.write(message); process.exit(code) }
const SHA = "${SHA}"
const STALE = "${STALE_SHA}"
const run = (over = {}) => ({ id: 11, name: "build", status: "completed", conclusion: "success", html_url: "https://example.test/check/11", started_at: "2026-12-23T00:00:00Z", completed_at: "2026-12-23T00:01:00Z", ...over })
const status = (over = {}) => ({ context: "ci/status", state: "SUCCESS", target_url: "https://example.test/status", updated_at: "2026-12-23T00:01:00Z", ...over })
const job = (over = {}) => ({ id: 21, name: "build (ubuntu)", status: "completed", conclusion: "success", html_url: "https://example.test/job/21", started_at: "2026-12-23T00:00:00Z", completed_at: "2026-12-23T00:02:00Z", run_attempt: undefined, steps: [{ name: "Run tests", number: 2, status: "completed", conclusion: "success" }], ...over })

if (args[0] === "pr" && args[1] === "view") {
  if (scenario === "missing") fail("HTTP 404: Not Found (https://api.github.com/repos/x/y/pulls/42)")
  const head = scenario === "stale-pr" ? STALE : SHA
  out({ headRefOid: head, state: "OPEN" })
}
if (args[0] === "run" && args[1] === "view") {
  const n = bump("runView")
  const base = { databaseId: 123, headSha: SHA, url: "https://example.test/run/123", workflowName: "release" }
  if (scenario === "cancelled-run") out({ ...base, status:"completed", conclusion:"cancelled", attempt:1 })
  else if (scenario === "stale-run") out({ ...base, headSha: STALE, status: "completed", conclusion: "success", attempt: 1 })
  else if (scenario === "failure-run") out({ ...base, status: "completed", conclusion: "failure", attempt: 2 })
  else if (scenario === "rerun-run") {
    if (n === 1) out({ ...base, status: "in_progress", conclusion: null, attempt: 1 })
    else out({ ...base, status: "completed", conclusion: "success", attempt: 2 })
  } else if (scenario === "success-run") out({ ...base, status: "completed", conclusion: "success", attempt: 1 })
  else out({ ...base, status: "in_progress", conclusion: null, attempt: 1 })
}
if (args[0] === "api") {
  const url = args[1]
  const page = Number((url.match(/page=(\d+)/) || [])[1] || 1)
  if (url.includes("/annotations")) {
    out({ total_count: 1, annotations: [{ annotation_level: "failure", title: "tests failed", message: "boom\nsecond line" }] })
  }
  if (url.includes("/artifacts")) {
    if (url.includes("/attempts/")) fail("Invalid artifact endpoint")
    out({ total_count: 1, artifacts: [{ id: 7, name: "dist", size_in_bytes: 123, expired: false }] })
  }
  if (url.includes("/attempts/") && url.includes("/jobs")) {
    const attempt = Number(url.match(/attempts\/(\d+)\/jobs/)[1])
    if (scenario === "stale-run") out({ total_count: 1, jobs: [job({ run_attempt: attempt })] })
    else if (scenario === "failure-run") out({ total_count: 1, jobs: [job({ run_attempt: attempt, conclusion: "failure", steps: [{ name: "Bundle", number: 3, status: "completed", conclusion: "failure" }, { name: "Ok step", number: 1, status: "completed", conclusion: "success" }] })] })
    else if (scenario === "rerun-run") {
      if (attempt === 1) out({ total_count: 1, jobs: [job({ run_attempt: 1, status: "in_progress", conclusion: null, completed_at: null, steps: [{ name: "Build", number: 1, status: "in_progress", conclusion: null }] })] })
      else out({ total_count: 1, jobs: [job({ run_attempt: 2 })] })
    } else out({ total_count: 1, jobs: [job({ run_attempt: attempt })] })
  }
  if (url.includes("/check-runs")) {
    const n = bump("checkRuns")
    if (scenario === "startup-pr" && n === 1) out({ total_count: 0, check_runs: [] })
    else if (scenario === "no-checks") out({ total_count: 0, check_runs: [] })
    else if (scenario === "pending-pr") out({ total_count: 1, check_runs: [run({ status: "in_progress", conclusion: null, completed_at: null })] })
    else if (scenario === "failure-pr") out({ total_count: 1, check_runs: [run({ id: 99, conclusion: "failure" })] })
    else if (scenario === "skipped-pr") out({ total_count: 2, check_runs: [run({ id: 11 }), run({ id: 12, name: "optional", conclusion: "skipped", html_url: "https://example.test/check/12" })] })
    else if (scenario === "truncated-pr") {
      if (page === 1) out({ total_count: 2, check_runs: [run({})] })
      else out({ total_count: 2, check_runs: [] })
    } else if (scenario === "api-error-pr") fail("HTTP 503: Service Unavailable")
    else out({ total_count: 1, check_runs: [run({})] })
  }
  if (url.includes("/status")) {
    if (scenario === "startup-pr") out({ total_count: 0, statuses: [] })
    else if (scenario === "skipped-pr" || scenario === "failure-pr" || scenario === "no-checks" || scenario === "pending-pr" || scenario === "api-error-pr") out({ total_count: 0, statuses: [] })
    else if (scenario === "truncated-pr") out({ total_count: 0, statuses: [] })
    else out({ total_count: 1, statuses: [status({})] })
  }
  fail("unexpected api " + url, 2)
}
fail("unexpected gh args: " + joined, 2)
`

function runCollector(t, scenario, extraArgs = []) {
  const directory = mkdtempSync(path.join(tmpdir(), "wait-release-ci-"))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const bin = path.join(directory, "bin")
  mkdirSync(bin)
  const log = path.join(directory, "calls.jsonl")
  const state = path.join(directory, "state.json")
  writeFileSync(path.join(bin, "gh"), mockGh, { mode: 0o700 })
  writeFileSync(state, "{}")
  const result = spawnSync(process.execPath, [script, ...extraArgs], {
    cwd: directory,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
      WAIT_CI_SCENARIO: scenario,
      WAIT_CI_LOG: log,
      WAIT_CI_STATE: state,
    },
  })
  assert.ifError(result.error)
  const calls = existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
  let json = null
  try {
    json = JSON.parse(result.stdout)
  } catch {}
  return { ...result, calls, json }
}

const prArgs = (extra = []) => [
  "--repo",
  REPO,
  "--pr",
  "42",
  "--sha",
  SHA,
  "--timeout",
  "2",
  "--interval",
  "0.05",
  ...extra,
]
const runArgs = (extra = []) => [
  "--repo",
  REPO,
  "--run",
  "123",
  "--sha",
  SHA,
  "--timeout",
  "2",
  "--interval",
  "0.05",
  ...extra,
]
const subprocess = { skip: process.platform === "win32" }

test("help exits 0 without calling gh", (t) => {
  const result = runCollector(t, "success-pr", ["--help"])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /--pr N/u)
  assert.match(result.stdout, /--run ID/u)
  assert.match(result.stdout, /never[\s\S]*safe to publish/u)
  assert.deepEqual(result.calls, [])
})

test("rejects short SHA and --pr with --run as structured JSON", (t) => {
  for (const args of [
    ["--repo", REPO, "--pr", "42", "--sha", "abc123"],
    ["--repo", REPO, "--pr", "42", "--run", "123", "--sha", SHA],
    ["--repo", REPO, "--pr", "42", "--sha", SHA, "--timeout", "999999"],
  ]) {
    const result = runCollector(t, "success-pr", args)
    assert.equal(result.status, 1)
    assert.equal(result.json.status, "invalid_args")
    assert.equal(result.json.ok, false)
  }
})

test(
  "PR success passes with exact head, counts, and required-check limit",
  subprocess,
  (t) => {
    const result = runCollector(t, "success-pr", prArgs())
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.json.ok, true)
    assert.equal(result.json.status, "passed")
    assert.equal(result.json.sha, SHA)
    assert.equal(result.json.pr, 42)
    assert.equal(result.json.requiredChecks, null)
    assert.match(result.json.limits.join(" "), /not queried/u)
    assert.match(result.json.limits.join(" "), /not declare.*safe to publish/u)
    assert.equal(result.json.counts.success, 2)
    assert.equal(result.json.checks[0].durationSeconds, 60)
    assert.ok(
      result.calls.some((c) => c[0] === "pr" && c.includes(SHA) === false)
    )
  }
)

test("refuses a stale PR head", subprocess, (t) => {
  const result = runCollector(t, "stale-pr", prArgs())
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "stale_head")
  assert.equal(result.json.ok, false)
  assert.match(result.json.error.message, new RegExp(STALE_SHA))
})

test(
  "run mode verifies exact SHA and reports attempt and artifacts",
  subprocess,
  (t) => {
    const result = runCollector(t, "success-run", runArgs())
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.json.status, "passed")
    assert.equal(result.json.attempt, 1)
    assert.deepEqual(result.json.artifacts, [
      { id: 7, name: "dist", sizeBytes: 123, expired: false },
    ])
  }
)

test("refuses a stale run SHA", subprocess, (t) => {
  const result = runCollector(t, "stale-run", [
    "--repo",
    REPO,
    "--run",
    "123",
    "--sha",
    SHA,
    "--timeout",
    "2",
    "--interval",
    "0.05",
  ])
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "stale_head")
})

test(
  "PR failure fails fast with sanitized annotations and no writes",
  subprocess,
  (t) => {
    const result = runCollector(t, "failure-pr", prArgs())
    assert.equal(result.status, 1)
    assert.equal(result.json.status, "failed")
    assert.equal(
      result.json.failed[0].annotations[0].message,
      "boom second line"
    )
    const flat = result.calls.map((c) => c.join(" ")).join("\n")
    assert.doesNotMatch(flat, /rerun|--method|POST/u)
    assert.doesNotMatch(result.stdout, /"--log"/u)
  }
)

test("run failure reports failed steps", subprocess, (t) => {
  const result = runCollector(t, "failure-run", runArgs())
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "failed")
  assert.equal(result.json.attempt, 2)
  assert.deepEqual(result.json.checks[0].failedSteps, [
    { name: "Bundle", number: 3, conclusion: "failure" },
  ])
})

test("pending checks time out instead of passing", subprocess, (t) => {
  const result = runCollector(t, "pending-pr", [
    "--repo",
    REPO,
    "--pr",
    "42",
    "--sha",
    SHA,
    "--timeout",
    "3",
    "--interval",
    "0.05",
  ])
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "timeout")
  assert.ok(result.json.polls >= 1)
  assert.equal(result.json.counts.pending, 1)
})

test("no checks at startup times out with no_checks", subprocess, (t) => {
  const result = runCollector(t, "no-checks", [
    "--repo",
    REPO,
    "--pr",
    "42",
    "--sha",
    SHA,
    "--timeout",
    "0.2",
    "--interval",
    "0.05",
  ])
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "timeout")
  assert.equal(result.json.error.code, "no_checks")
})

test("waits through an initially empty check list", subprocess, (t) => {
  const result = runCollector(t, "startup-pr", [
    "--repo",
    REPO,
    "--pr",
    "42",
    "--sha",
    SHA,
    "--timeout",
    "10",
    "--interval",
    "0.05",
  ])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.json.status, "passed")
  assert.ok(result.json.polls >= 2)
})

test("follows a rerun to the new attempt", subprocess, (t) => {
  const result = runCollector(t, "rerun-run", runArgs())
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.json.status, "passed")
  assert.equal(result.json.attempt, 2)
  assert.deepEqual(result.json.attemptsSeen, [1, 2])
})

test("skipped checks are not counted as passed", subprocess, (t) => {
  const result = runCollector(t, "skipped-pr", prArgs())
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "passed_with_skipped")
  assert.equal(result.json.ok, false)
  assert.equal(result.json.counts.skipped, 1)
})

test("missing PR is not success", subprocess, (t) => {
  const result = runCollector(t, "missing", prArgs())
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "not_found")
})

test(
  "persistent API errors end as gh_api_error, not success",
  subprocess,
  (t) => {
    const result = runCollector(t, "api-error-pr", [
      "--repo",
      REPO,
      "--pr",
      "42",
      "--sha",
      SHA,
      "--timeout",
      "0.2",
      "--interval",
      "0.05",
    ])
    assert.equal(result.status, 1)
    assert.equal(result.json.status, "gh_api_error")
  }
)

test("truncated check evidence is incomplete, not success", subprocess, (t) => {
  const result = runCollector(t, "truncated-pr", [
    "--repo",
    REPO,
    "--pr",
    "42",
    "--sha",
    SHA,
    "--timeout",
    "0.3",
    "--interval",
    "0.05",
  ])
  assert.equal(result.status, 1)
  assert.equal(result.json.status, "incomplete_evidence")
  assert.match(result.json.error.message, /truncated/u)
})

test(
  "green jobs do not override a running or cancelled workflow",
  subprocess,
  (t) => {
    const args = [
      "--repo",
      REPO,
      "--run",
      "123",
      "--sha",
      SHA,
      "--timeout",
      "0",
    ]
    assert.equal(runCollector(t, "running-run", args).json.ok, false)
    assert.equal(runCollector(t, "cancelled-run", args).json.status, "failed")
  }
)
