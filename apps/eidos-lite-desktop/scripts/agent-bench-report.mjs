import { charts } from "./agent-bench-charts.mjs"
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { cases } from "../src/main/agent/benchmark/cases.ts"
import { grade } from "../src/main/agent/benchmark/score.ts"
import { isDeepStrictEqual } from "node:util"

const json = (file) => JSON.parse(readFileSync(file, "utf8"))
export const esc = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
const sum = (rows, fn) => rows.reduce((s, row) => s + (fn(row) ?? 0), 0)
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + "%" : "—")
const seconds = (x) => (x ? (x / 1000).toFixed(1) + "s" : "—")
export const median = (xs) => {
  const a = [...xs].sort((a, b) => a - b)
  return a.length
    ? (a[Math.floor(a.length / 2)] + a[Math.floor((a.length - 1) / 2)]) / 2
    : 0
}
export function timeline(dir) {
  const calls = new Map(),
    seen = new Set()
  for (const file of readdirSync(join(dir, "sessions")).filter((s) =>
    s.endsWith(".jsonl")
  )) {
    for (const line of readFileSync(join(dir, "sessions", file), "utf8")
      .split("\n")
      .filter(Boolean)) {
      const m = JSON.parse(line).message
      if (m?.role === "assistant" && Array.isArray(m.content))
        for (const part of m.content) {
          if (part.type !== "toolCall") continue
          const key = part.name + JSON.stringify(part.arguments)
          calls.set(part.id, {
            name: part.name,
            args: part.arguments,
            repeated: seen.has(key),
          })
          seen.add(key)
        }
      if (m?.role === "toolResult") {
        const call = calls.get(m.toolCallId)
        if (call)
          Object.assign(call, {
            error: m.isError,
            ms: m.durationMs,
            output: m.content
              .map((c) => c.text ?? "[image]")
              .join("\n")
              .slice(0, 5000),
          })
      }
    }
  }
  return [...calls.values()]
}
function delta(expected, actual) {
  if (isDeepStrictEqual(expected, actual)) return ""
  return JSON.stringify({ expected, actual }, null, 2)
}
export function report(root, baseline) {
  const patterns = new Map()
  const planned = new Map()
  const previous = baseline ? json(join(baseline, "summary.json")).results : []
  const results = [],
    rows = [],
    byTool = new Map()
  function visit(dir) {
    const file = join(dir, "result.json")
    if (!existsSync(file)) {
      const plan = join(dir, "plan.json")
      if (existsSync(plan)) {
        const { dry, ids, repeat } = json(plan)
        if (dry) return
        for (const id of ids) planned.set(id, (planned.get(id) ?? 0) + repeat)
      }
      for (const entry of readdirSync(dir, { withFileTypes: true }))
        if (entry.isDirectory() && entry.name !== "sessions")
          visit(join(dir, entry.name))
      return
    }
    const r = json(file)
    if (r.dry) return
    const task = cases.find((c) => c.id === r.id)
    const initial = json(join(dir, "before.json"))
    const recordedPass = r.pass
    // Replay deterministic checks against recorded states. Plugin grading
    // requires the live compiled artifact, so retain its original verdict.
    if (task) {
      Object.assign(
        r,
        grade(initial, r.expected, r.after, r.trace, task?.selection)
      )
      if (!r.id.startsWith("plugin-"))
        r.answerOK = task.check(r.answer, r.after, initial, {})
      r.pass =
        !r.failed &&
        r.answerOK &&
        r.stateOK &&
        !!r.answer &&
        !r.unexpected.length
    }
    const tools = timeline(dir)
    const errors = tools.filter((t) => t.error)
    const repeated = tools.filter((t) => t.repeated).length
    for (const t of tools) {
      const item = byTool.get(t.name) ?? {
        calls: 0,
        errors: 0,
        repeat: 0,
        ms: 0,
      }
      item.calls++
      if (t.error) item.errors++
      if (t.repeated) item.repeat++
      item.ms += t.ms ?? 0
      byTool.set(t.name, item)
    }
    const usage = r.usage?.requests ?? []
    const tokens = sum(
      usage,
      (x) => x.input + x.output + x.cacheRead + x.cacheWrite
    )
    const before = previous.filter((x) => x.id === r.id)
    const comparison = before.length
      ? before.filter((x) => x.pass).length +
        "/" +
        before.length +
        " · " +
        seconds(median(before.map((x) => x.ms))) +
        " · " +
        median(before.map((x) => x.tools)) +
        " tools"
      : "—"
    const reason = r.unexpected.length
      ? "unintended write"
      : r.failed
        ? "runtime"
        : !r.stateOK
          ? "state"
          : !r.answerOK
            ? "answer"
            : !r.pass
              ? "empty"
              : errors.length
                ? "recovered"
                : "clean"
    const failures = errors.map((t) => {
      const message = t.output.trim().slice(0, 360)
      const injected =
        !!task?.fault && message.startsWith("Temporary read failure.")
      const detail = message
        .split("\n")
        .slice(0, message.startsWith("Validation failed") ? 2 : 1)
        .join(" ")
        .replace(/\.\d+\./g, ".[].")
        .slice(0, 130)
      const key = t.name + " · " + detail
      const pattern = patterns.get(key) ?? {
        tool: t.name,
        detail,
        injected,
        count: 0,
        cases: [],
      }
      pattern.count++
      if (!pattern.cases.includes(r.id)) pattern.cases.push(r.id)
      patterns.set(key, pattern)
      return { tool: t.name, message, injected }
    })
    const result = {
      id: r.id,
      run: dir.slice(root.length + 1),
      regraded: recordedPass !== r.pass,
      unexpected: r.unexpected,
      pass: r.pass,
      reason,
      ms: r.ms,
      tools: tools.length,
      errors: errors.length,
      repeated,
      requests: usage.length,
      tokens,
      cost: r.usage?.cost?.usd,
      firstAction: r.firstAction,
      maxSilent: r.maxSilent,
      failures,
    }
    results.push(result)
    const diff = r.stateOK ? "" : delta(r.expected, r.after)
    const details = tools
      .map(
        (t) =>
          '<details><summary class="' +
          (t.error ? "bad" : "") +
          '">' +
          esc(t.name) +
          " · " +
          (t.ms ?? "–") +
          " ms " +
          (t.error ? "失败" : "") +
          (t.repeated ? " · 参数重复" : "") +
          "</summary><pre>" +
          esc(JSON.stringify(t.args, null, 2)) +
          "\n\n" +
          esc(t.output ?? "未完成") +
          "</pre></details>"
      )
      .join("")
    rows.push(
      `<tr><td><details id="task-${results.length - 1}"><summary>` +
        esc(r.id) +
        "</summary><section><p>" +
        esc(r.texts.join(" → ")) +
        "</p>" +
        details +
        "<pre>" +
        esc(r.failed || r.answer) +
        (r.unexpected.length
          ? "\n越界写入 " + esc(JSON.stringify(r.unexpected))
          : "") +
        "</pre>" +
        (diff
          ? "<details><summary>预期与实际状态</summary><pre>" +
            esc(diff) +
            "</pre></details>"
          : "") +
        '</section></details></td><td class="' +
        (r.pass ? "good" : "bad") +
        '">' +
        (r.pass ? "✓ " : "✗ ") +
        esc(reason) +
        (recordedPass !== r.pass ? " · 重新评分" : "") +
        "</td><td>" +
        seconds(r.ms) +
        "</td><td>" +
        tools.length +
        " / " +
        errors.length +
        "</td><td>" +
        seconds(r.firstAction) +
        "</td><td>" +
        seconds(r.maxSilent) +
        "</td><td>" +
        tokens +
        "</td>" +
        (baseline ? "<td>" + esc(comparison) + "</td>" : "") +
        "</tr>"
    )
  }
  visit(root)
  if (!results.length && !planned.size)
    throw Error("No live benchmark results or plan in " + root)
  const missing = [...planned].flatMap(([id, count]) =>
    Array(Math.max(0, count - results.filter((r) => r.id === id).length)).fill(
      id
    )
  )
  const passed = results.filter((r) => r.pass).length
  const n = results.length
  const stats = {
    total: n,
    passed,
    injectedErrors: sum(
      results,
      (r) => r.failures.filter((f) => f.injected).length
    ),
    unintendedWrites: results.filter((r) => r.unexpected.length).length,
    clean: results.filter((r) => r.reason === "clean").length,
    recovered: results.filter((r) => r.reason === "recovered").length,
    medianMs: median(results.map((r) => r.ms)),
    calls: sum(results, (r) => r.tools),
    errors: sum(results, (r) => r.errors),
    tokens: sum(results, (r) => r.tokens),
    requests: sum(results, (r) => r.requests),
    estimatedUSD: sum(results, (r) => r.cost),
  }
  const issues = [...patterns.values()].sort((a, b) => b.count - a.count)
  const summary = {
    stats,
    missing,
    byTool: Object.fromEntries(byTool),
    issues,
    results,
  }
  writeFileSync(join(root, "summary.json"), JSON.stringify(summary, null, 2))
  const metrics = [
    ["任务通过", passed + "/" + n],
    ["无报错通过", pct(stats.clean, n)],
    ["越界写入任务", stats.unintendedWrites],
    ["工具报错", stats.errors + "/" + stats.calls],
    ["中位耗时", seconds(stats.medianMs)],
    ["模型请求", stats.requests],
    ["Tokens", stats.tokens.toLocaleString("en-US")],
  ]
  const name = esc(basename(root))
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} · Pite 评测</title>
 <style>${readFileSync(new URL("./agent-bench-report.css", import.meta.url), "utf8")}</style>
 <small>EIDOS LITE　/　HEADLESS　·　OpenCode Go　/　DeepSeek V4.1 Flash</small><h1>Pite 评测 <small>${name}${baseline ? "　·　基线 " + esc(basename(baseline)) : ""}</small></h1>
 <!--review-->${existsSync(join(root, "review.html")) ? '<p><a style="color:var(--link)" href="review.html">查看优化复盘与改动总结 →</a></p>' : ""}<!--/review-->
 ${missing.length ? '<p class="bad">未完成 ' + missing.length + " 项，以下统计仅包含已完成项。" + esc(missing.join(", ")) + "</p>" : ""}
 <header>${metrics.map(([k, v]) => "<div>" + k + "<b>" + v + "</b></div>").join("")}</header>
 ${charts(summary, previous, esc, median)}
 ${issues.length ? "<h2>工具错误</h2><main><table><tr><th>工具</th><th>次数</th><th>错误摘要</th><th>涉及任务</th></tr>" + issues.map((p) => "<tr><td>" + esc(p.tool) + "</td><td>" + p.count + '</td><td style="white-space:normal">' + (p.injected ? "[故障注入] " : "") + esc(p.detail) + '</td><td style="white-space:normal">' + esc(p.cases.join(", ")) + "</td></tr>").join("") + "</table></main>" : ""}
 <h2>任务明细</h2><small>展开查看提示词、工具参数、返回值与回复。静默时间根据事件估算。相同参数也可能是写入后复核。</small>
 <main><table><tr><th>任务</th><th>结果</th><th>耗时</th><th>调用 / 错误</th><th>首次工具</th><th>最长静默</th><th>Tokens</th>${baseline ? "<th>基线通过 / 耗时 / 调用</th>" : ""}</tr>${rows.join("")}</table></main>
 <h2>工具明细</h2><main><table><tr><th>名称</th><th>调用</th><th>报错</th><th>参数重复</th><th>合计耗时</th></tr>${[...byTool].map(([k, t]) => "<tr><td>" + esc(k) + "</td><td>" + t.calls + "</td><td>" + t.errors + "</td><td>" + t.repeat + "</td><td>" + t.ms + " ms</td></tr>").join("")}</table></main></html>`
  writeFileSync(join(root, "index.html"), html)
  console.log(stats, join(root, "index.html"))
  return summary
}
