#!/usr/bin/env node

import { spawn } from "node:child_process"
import process from "node:process"
import { fileURLToPath } from "node:url"

const GH = process.env.GH_EXECUTABLE || "gh"
const SHA_PATTERN = /^[0-9a-f]{40}$/iu
const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/u
const PAGE_SIZE = 100
const MAX_PAGES = 20
const GH_TIMEOUT_MS = 60_000
const FAIL_CONCLUSIONS = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "startup_failure",
  "action_required",
  "stale",
])

const HELP = `Usage:
  node .codex/skills/eidos-release/scripts/wait-release-ci.mjs --repo OWNER/REPO --pr N --sha <full-head-sha> [options]
  node .codex/skills/eidos-release/scripts/wait-release-ci.mjs --repo OWNER/REPO --run ID --sha <exact-run-head-sha> [options]

Poll GitHub checks read-only through the gh CLI until a terminal verdict,
a failure, a stale head, incomplete evidence, an API error, or --timeout.
Exactly one JSON evidence object is printed to stdout in every non-help
case. Exit code 0 means status "passed" only; see LIMITS in the output.

Options:
  --repo OWNER/REPO   Repository (required)
  --pr N              Poll the PR's checks for --sha (exactly one of --pr/--run)
  --run ID            Poll one workflow run (exactly one of --pr/--run)
  --sha SHA           Required exact 40-character head/run SHA
  --timeout SECONDS   Overall bound, 0..86400 (default 1800)
  --interval SECONDS  Poll interval, >0..300 (default 10)
  -h, --help          Show this help

Read-only: no rerun, write, publish, raw logs, or log download. Failed
check-run annotations and failed job step names are summarized, truncated.
Skipped/neutral checks are reported separately, never counted as passed.
Required-check/branch-protection status is not queried, so this tool never
declares a PR safe to publish.`

const LIMITS = [
  "Required status checks are not queried; this collector does not declare a PR safe to publish.",
  "Skipped and neutral checks are reported separately and are never counted as passed.",
  "Evidence is only what gh returns at poll time; absent, truncated, or inconsistent evidence is not success.",
]

export class CollectorError extends Error {
  constructor(code, message, retryable = false) {
    super(message)
    this.code = code
    this.retryable = retryable
  }
}

function fail(code, message, retryable = false) {
  throw new CollectorError(code, message, retryable)
}

function cleanText(value, max = 300) {
  if (typeof value !== "string") return ""
  return value
    .replace(/\u001b\[[0-9;]*m/gu, " ")
    .replace(/[\u0000-\u001f\u007f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, max)
}

function cleanUrl(value) {
  if (typeof value !== "string") return null
  const url = value.trim()
  return /^https:\/\/[^\s]+$/u.test(url) ? url.slice(0, 500) : null
}

function durationSeconds(startedAt, completedAt) {
  if (!startedAt || !completedAt) return null
  const start = Date.parse(startedAt)
  const end = Date.parse(completedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return Math.max(0, Math.round((end - start) / 1000))
}

function parseBoundedNumber(raw, name, fallback, { min, max, allowZero }) {
  if (raw === undefined) return fallback
  if (!/^\d+(?:\.\d+)?$/u.test(raw))
    fail("invalid_args", `${name} must be a non-negative number of seconds`)
  const value = Number(raw)
  if (
    !Number.isFinite(value) ||
    value > max ||
    (allowZero ? value < min : value <= min)
  )
    fail(
      "invalid_args",
      `${name} must be ${allowZero ? ">= " : "> "}${min} and <= ${max}`
    )
  return value
}

export function parseArgs(argv) {
  if (argv.includes("-h") || argv.includes("--help")) return { help: true }
  const result = { timeout: 1800, interval: 10 }
  const seen = new Set()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith("--")) fail("invalid_args", `unknown argument: ${arg}`)
    const name = arg.slice(2)
    if (!["repo", "pr", "run", "sha", "timeout", "interval"].includes(name))
      fail("invalid_args", `unknown argument: ${arg}`)
    if (seen.has(name)) fail("invalid_args", `duplicate argument: ${arg}`)
    seen.add(name)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith("--"))
      fail("invalid_args", `${arg} requires a value`)
    i += 1
    result[name] = value
  }
  if (!result.repo || !REPO_PATTERN.test(result.repo))
    fail("invalid_args", "--repo must be OWNER/REPO")
  if (!result.sha || !SHA_PATTERN.test(result.sha))
    fail("invalid_args", "--sha must be a full 40-character hex SHA")
  result.sha = result.sha.toLowerCase()
  if (Boolean(result.pr) === Boolean(result.run))
    fail("invalid_args", "exactly one of --pr or --run is required")
  const idName = result.pr ? "pr" : "run"
  if (!/^\d+$/u.test(result[idName]) || Number(result[idName]) < 1)
    fail("invalid_args", `--${idName} must be a positive integer`)
  result[idName] = Number(result[idName])
  result.timeoutSeconds = parseBoundedNumber(
    seen.has("timeout") ? result.timeout : undefined,
    "--timeout",
    1800,
    { min: 0, max: 86400, allowZero: true }
  )
  result.intervalSeconds = parseBoundedNumber(
    seen.has("interval") ? result.interval : undefined,
    "--interval",
    10,
    { min: 0, max: 300, allowZero: false }
  )
  delete result.timeout
  delete result.interval
  return result
}

function runGh(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(GH, args, { stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    const timer = setTimeout(() => child.kill("SIGKILL"), GH_TIMEOUT_MS)
    child.stdout.on("data", (chunk) => (stdout += chunk))
    child.stderr.on("data", (chunk) => (stderr += chunk))
    child.on("error", (error) =>
      reject(
        new CollectorError(
          "gh_api_error",
          `could not execute gh: ${cleanText(error.message)}`,
          true
        )
      )
    )
    child.on("close", (status, signal) => {
      clearTimeout(timer)
      if (signal) {
        reject(
          new CollectorError(
            "gh_api_error",
            `gh ${args.slice(0, 2).join(" ")} timed out`,
            true
          )
        )
        return
      }
      if (status !== 0) {
        const detail =
          cleanText(stderr.split("\n").find((line) => line.trim()) ?? "") ||
          `gh exited ${status}`
        const code = /not found|HTTP 404/iu.test(stderr)
          ? "not_found"
          : "gh_api_error"
        reject(
          new CollectorError(
            code,
            `gh ${args.slice(0, 2).join(" ")} failed: ${detail}`,
            code === "gh_api_error"
          )
        )
        return
      }
      try {
        resolve(JSON.parse(stdout))
      } catch {
        reject(
          new CollectorError(
            "incomplete_evidence",
            `gh ${args.slice(0, 2).join(" ")} returned invalid JSON`,
            true
          )
        )
      }
    })
  })
}

// Paginate a gh api list endpoint. Refuses (retryably, while polling)
// totals it cannot fully collect, so truncation can never become success.
async function apiList(repo, path, arrayKey) {
  const items = []
  let total = null
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await runGh([
      "api",
      `repos/${repo}/${path}?per_page=${PAGE_SIZE}&page=${page}`,
    ])
    if (Array.isArray(data)) {
      if (page === 1) return data
      fail("incomplete_evidence", `${path} returned inconsistent pages`, true)
    }
    if (!data || typeof data !== "object" || !Array.isArray(data[arrayKey]))
      fail(
        "incomplete_evidence",
        `${path} response is missing ${arrayKey}`,
        true
      )
    if (!Number.isInteger(data.total_count) || data.total_count < 0)
      fail(
        "incomplete_evidence",
        `${path} response is missing total_count`,
        true
      )
    total = data.total_count
    if (data[arrayKey].length === 0 && items.length < total)
      fail(
        "incomplete_evidence",
        `${path} is truncated: collected ${items.length} of ${total}`,
        true
      )
    items.push(...data[arrayKey])
    if (items.length > total)
      fail(
        "incomplete_evidence",
        `${path} returned more items than total_count`,
        true
      )
    if (items.length === total) return items
  }
  fail(
    "incomplete_evidence",
    `${path} exceeds ${MAX_PAGES * PAGE_SIZE} items; refusing truncated evidence`,
    true
  )
}

function bucketFor(status, conclusion) {
  if (status.toLowerCase() !== "completed") return "pending"
  if (conclusion === "success") return "success"
  if (FAIL_CONCLUSIONS.has(conclusion)) return "failure"
  if (conclusion === "skipped") return "skipped"
  if (conclusion === "neutral") return "neutral"
  return "other"
}

function normalizeCheckRun(run) {
  if (!run || typeof run.name !== "string" || typeof run.status !== "string")
    fail("incomplete_evidence", "check run is missing name/status", true)
  const conclusion =
    typeof run.conclusion === "string" ? run.conclusion.toLowerCase() : null
  return {
    id: Number.isInteger(run.id) ? run.id : null,
    name: cleanText(run.name, 200),
    status: run.status.toLowerCase(),
    conclusion,
    bucket: bucketFor(run.status, conclusion),
    url: cleanUrl(run.html_url),
    startedAt: run.started_at ?? null,
    completedAt: run.completed_at ?? null,
    durationSeconds: durationSeconds(run.started_at, run.completed_at),
  }
}

function normalizeStatus(status) {
  if (
    !status ||
    typeof status.context !== "string" ||
    typeof status.state !== "string"
  )
    fail("incomplete_evidence", "commit status is missing context/state", true)
  const state = status.state.toUpperCase()
  const mapped =
    state === "SUCCESS"
      ? ["completed", "success"]
      : state === "FAILURE" || state === "ERROR"
        ? ["completed", "failure"]
        : state === "PENDING" || state === "EXPECTED"
          ? ["pending", null]
          : fail(
              "incomplete_evidence",
              `unknown commit status state: ${state}`,
              true
            )
  return {
    id: null,
    name: cleanText(status.context, 200),
    status: mapped[0],
    conclusion: mapped[1],
    bucket: bucketFor(mapped[0], mapped[1]),
    url: cleanUrl(status.target_url),
    startedAt: null,
    completedAt:
      typeof status.updated_at === "string" ? status.updated_at : null,
    durationSeconds: null,
  }
}

function normalizeJob(job, attempt) {
  if (!job || typeof job.name !== "string" || typeof job.status !== "string")
    fail("incomplete_evidence", "run job is missing name/status", true)
  if (
    job.run_attempt !== undefined &&
    job.run_attempt !== null &&
    job.run_attempt !== attempt
  )
    fail(
      "incomplete_evidence",
      "run job attempt does not match run attempt",
      true
    )
  if (
    job.steps !== undefined &&
    job.steps !== null &&
    !Array.isArray(job.steps)
  )
    fail("incomplete_evidence", "run job steps are malformed", true)
  const conclusion =
    typeof job.conclusion === "string" ? job.conclusion.toLowerCase() : null
  const failedSteps = (job.steps ?? [])
    .filter(
      (step) =>
        step &&
        FAIL_CONCLUSIONS.has(
          typeof step.conclusion === "string"
            ? step.conclusion.toLowerCase()
            : ""
        )
    )
    .slice(0, 10)
    .map((step) => ({
      name: cleanText(String(step.name ?? "step"), 200),
      number: Number.isInteger(step.number) ? step.number : null,
      conclusion: step.conclusion.toLowerCase(),
    }))
  return {
    id: Number.isInteger(job.id) ? job.id : null,
    name: cleanText(job.name, 200),
    status: job.status.toLowerCase(),
    conclusion,
    bucket: bucketFor(job.status, conclusion),
    url: cleanUrl(job.html_url),
    startedAt: job.started_at ?? null,
    completedAt: job.completed_at ?? null,
    durationSeconds: durationSeconds(job.started_at, job.completed_at),
    failedSteps,
  }
}

export function evaluateChecks(checks) {
  const counts = {
    total: checks.length,
    success: 0,
    failure: 0,
    skipped: 0,
    neutral: 0,
    other: 0,
    pending: 0,
  }
  for (const check of checks) counts[check.bucket] += 1
  if (checks.length === 0) return { counts, verdict: "startup" }
  if (counts.failure > 0) return { counts, verdict: "failed" }
  if (counts.pending > 0) return { counts, verdict: "pending" }
  if (counts.other > 0) return { counts, verdict: "incomplete" }
  if (counts.skipped > 0 || counts.neutral > 0)
    return { counts, verdict: "passed_with_skipped" }
  if (counts.success === counts.total) return { counts, verdict: "passed" }
  return { counts, verdict: "incomplete" }
}

async function verifyPrHead(args) {
  const pr = await runGh([
    "pr",
    "view",
    String(args.pr),
    "--repo",
    args.repo,
    "--json",
    "headRefOid,state",
  ])
  if (
    !pr ||
    typeof pr.headRefOid !== "string" ||
    !SHA_PATTERN.test(pr.headRefOid)
  )
    fail(
      "incomplete_evidence",
      `PR #${args.pr} response is missing headRefOid`,
      true
    )
  if (pr.headRefOid.toLowerCase() !== args.sha)
    fail(
      "stale_head",
      `PR #${args.pr} head ${pr.headRefOid.toLowerCase()} does not match expected SHA ${args.sha}`
    )
  return pr
}

async function collectPrChecks(args) {
  const runs = await apiList(
    args.repo,
    `commits/${args.sha}/check-runs`,
    "check_runs"
  )
  const statuses = await apiList(
    args.repo,
    `commits/${args.sha}/status`,
    "statuses"
  )
  return [...runs.map(normalizeCheckRun), ...statuses.map(normalizeStatus)]
}

async function fetchRun(args, attemptsSeen) {
  const run = await runGh([
    "run",
    "view",
    String(args.run),
    "--repo",
    args.repo,
    "--json",
    "databaseId,headSha,status,conclusion,attempt,url,workflowName",
  ])
  if (!run || typeof run.headSha !== "string" || !SHA_PATTERN.test(run.headSha))
    fail(
      "incomplete_evidence",
      `run ${args.run} response is missing headSha`,
      true
    )
  if (run.headSha.toLowerCase() !== args.sha)
    fail(
      "stale_head",
      `run ${args.run} head ${run.headSha.toLowerCase()} does not match expected SHA ${args.sha}`
    )
  if (!Number.isInteger(run.attempt) || run.attempt < 1)
    fail(
      "incomplete_evidence",
      `run ${args.run} response is missing attempt`,
      true
    )
  attemptsSeen.add(run.attempt)
  if (
    typeof run.status === "string" &&
    run.status.toLowerCase() === "completed" &&
    !run.conclusion
  )
    fail(
      "incomplete_evidence",
      `run ${args.run} is completed without a conclusion`,
      true
    )
  const jobs = await apiList(
    args.repo,
    `actions/runs/${args.run}/attempts/${run.attempt}/jobs`,
    "jobs"
  )
  return { run, checks: jobs.map((job) => normalizeJob(job, run.attempt)) }
}

async function failedAnnotations(args, checks) {
  const failed = []
  for (const check of checks
    .filter((entry) => entry.bucket === "failure")
    .slice(0, 10)) {
    const entry = {
      name: check.name,
      url: check.url,
      conclusion: check.conclusion,
    }
    if (!Number.isInteger(check.id)) {
      entry.annotations = []
      continue
    }
    try {
      const annotations = await apiList(
        args.repo,
        `check-runs/${check.id}/annotations`,
        "annotations"
      )
      entry.annotations = annotations.slice(0, 5).map((a) => ({
        level: cleanText(String(a?.annotation_level ?? ""), 30),
        title: cleanText(String(a?.title ?? ""), 200),
        message: cleanText(String(a?.message ?? ""), 400),
      }))
    } catch {
      entry.annotations = []
      entry.annotationError = "annotations unavailable"
    }
    failed.push(entry)
  }
  return failed
}

async function runArtifacts(args, limitations) {
  try {
    const artifacts = await apiList(
      args.repo,
      `actions/runs/${args.run}/artifacts`,
      "artifacts"
    )
    return artifacts.slice(0, 100).map((artifact) => ({
      id: Number.isInteger(artifact?.id) ? artifact.id : null,
      name: cleanText(String(artifact?.name ?? ""), 200),
      sizeBytes: Number.isFinite(artifact?.size_in_bytes)
        ? artifact.size_in_bytes
        : null,
      expired: artifact?.expired === true,
    }))
  } catch {
    limitations.push("Artifact metadata could not be collected.")
    return null
  }
}

function publicCheck(check) {
  const result = {
    name: check.name,
    status: check.status,
    conclusion: check.conclusion,
    url: check.url,
    startedAt: check.startedAt,
    completedAt: check.completedAt,
    durationSeconds: check.durationSeconds,
  }
  if (check.failedSteps?.length) result.failedSteps = check.failedSteps
  return result
}

async function collect(args) {
  const started = Date.now()
  const deadline = started + args.timeoutSeconds * 1000
  const attemptsSeen = new Set()
  const limitations = [...LIMITS]
  let polls = 0
  let checks = []
  let counts = evaluateChecks(checks).counts
  let runAttempt = null
  let workflow = null
  let lastError = null
  let verdict = "pending"
  let terminalError = null

  const finishElapsed = () => Math.round((Date.now() - started) / 100) / 10
  const build = (status, error) => {
    const output = {
      ok: status === "passed",
      status,
      repo: args.repo,
      mode: args.pr ? "pr" : "run",
      sha: args.sha,
      ...(args.pr
        ? { pr: args.pr }
        : {
            runId: args.run,
            attempt: runAttempt,
            workflow,
            artifactScope: "run (all attempts)",
          }),
      ...(args.run
        ? { attemptsSeen: [...attemptsSeen].sort((a, b) => a - b) }
        : {}),
      elapsedSeconds: finishElapsed(),
      timeoutSeconds: args.timeoutSeconds,
      intervalSeconds: args.intervalSeconds,
      polls,
      counts,
      checks: checks.map(publicCheck),
      requiredChecks: null,
      limits: limitations,
    }
    if (error) output.error = error
    return output
  }

  while (true) {
    polls += 1
    try {
      if (args.pr) {
        await verifyPrHead(args)
        checks = await collectPrChecks(args)
      } else {
        const fetched = await fetchRun(args, attemptsSeen)
        runAttempt = fetched.run.attempt
        checks = fetched.checks
        workflow = {
          name: fetched.run.workflowName,
          url: fetched.run.url,
          status: fetched.run.status?.toLowerCase(),
          conclusion: fetched.run.conclusion?.toLowerCase() || null,
        }
        if (!workflow.status)
          fail("incomplete_evidence", "Missing workflow status", true)
      }
      const evaluated = evaluateChecks(checks)
      counts = evaluated.counts
      lastError = null
      verdict = evaluated.verdict
      // Jobs can all be green before dependent jobs have been scheduled.
      if (workflow && verdict !== "failed") {
        if (workflow.status !== "completed") verdict = "pending"
        else if (workflow.conclusion !== "success")
          return build("failed", {
            code: "workflow_failed",
            message: "Workflow concluded " + workflow.conclusion,
          })
      }
      if (
        verdict === "incomplete" &&
        checks.length > 0 &&
        counts.pending === 0
      ) {
        terminalError = {
          code: "incomplete_evidence",
          message:
            counts.other > 0
              ? `${counts.other} check(s) ended with an unrecognized conclusion`
              : "check evidence is internally inconsistent",
        }
        verdict = "incomplete_evidence"
      }
      if (["passed", "passed_with_skipped", "failed"].includes(verdict)) {
        if (args.pr) await verifyPrHead(args)
        if (verdict === "failed") {
          const failed = args.pr ? await failedAnnotations(args, checks) : null
          const output = build("failed", {
            code: "ci_failed",
            message: `${counts.failure} check(s) failed`,
          })
          if (failed) output.failed = failed
          if (args.run && runAttempt !== null)
            output.artifacts = await runArtifacts(args, limitations)
          return output
        }
        if (verdict === "passed_with_skipped") {
          const output = build("passed_with_skipped", {
            code: "skipped_checks",
            message: `${counts.skipped + counts.neutral} skipped/neutral check(s) are not counted as passed`,
          })
          if (args.run && runAttempt !== null)
            output.artifacts = await runArtifacts(args, limitations)
          output.limits = limitations
          return output
        }
        const output = build("passed", null)
        if (args.run && runAttempt !== null)
          output.artifacts = await runArtifacts(args, limitations)
        output.limits = limitations
        return output
      }
      if (verdict === "incomplete_evidence") {
        return build("incomplete_evidence", terminalError)
      }
    } catch (error) {
      if (!(error instanceof CollectorError)) throw error
      if (!error.retryable) {
        return build(error.code, { code: error.code, message: error.message })
      }
      lastError = error
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(args.intervalSeconds * 1000, remaining))
    )
  }

  if (
    lastError?.code === "incomplete_evidence" ||
    lastError?.code === "gh_api_error"
  ) {
    return build(lastError.code, {
      code: lastError.code,
      message: lastError.message,
    })
  }
  const noChecks = checks.length === 0
  return build("timeout", {
    code: noChecks ? "no_checks" : "timeout",
    message: noChecks
      ? "no checks appeared before timeout; absent evidence is not success"
      : `${counts.pending} check(s) still pending at timeout`,
  })
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: false,
          status: "invalid_args",
          error: { code: "invalid_args", message: error.message },
          limits: LIMITS,
        },
        null,
        2
      )}\n`
    )
    process.exitCode = 1
    return
  }
  if (args.help) {
    process.stdout.write(`${HELP}\n`)
    return
  }
  const output = await collect(args)
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  process.exitCode = output.ok ? 0 : 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: false,
          status: "gh_api_error",
          error: {
            code: "gh_api_error",
            message: cleanText(error?.message ?? String(error)),
          },
          limits: LIMITS,
        },
        null,
        2
      )}\n`
    )
    process.exitCode = 1
  })
}
