import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { esc, median, timeline } from "./agent-bench-report.mjs"

const read = (file) => JSON.parse(readFileSync(file, "utf8"))
const link = (file, label, hash = "") =>
  `<a href="${esc(pathToFileURL(file).href + hash)}">${esc(label)}</a>`
const count = (rows, fn) => rows.filter(fn).length
const errors = (row) => row.failures.filter((f) => !f.injected).length
const problem = (row) => !row.pass || errors(row) > 0
const table = (heads, rows) =>
  `<main><table><tr>${heads.map((x) => "<th>" + esc(x) + "</th>").join("")}</tr>${rows.join("")}</table></main>`
const tr = (values) =>
  "<tr>" + values.map((x) => "<td>" + x + "</td>").join("") + "</tr>"

export function review(root) {
  const plan = read(join(root, "review.json"))
  const runs = plan.runs.map(({ dir, label }) => {
    const folder = resolve(root, dir)
    const file = join(folder, "index.html")
    if (!existsSync(file)) throw Error("Missing report " + file)
    const { results, missing = [] } = read(join(folder, "summary.json"))
    return {
      folder,
      file,
      label,
      missing,
      results: results.map((r, i) => ({ ...r, index: i })),
    }
  })
  if (!runs.length) throw Error("No runs supplied")
  const stages = table(
    [
      "阶段",
      "通过 / 运行",
      "越界写入",
      "非预期错误",
      "注入错误",
      "调用",
      "中位耗时",
      "缺测",
    ],
    runs.map(({ file, label, results: r, missing }) => {
      const sum = (f) => r.reduce((n, row) => n + f(row), 0)
      return tr([
        link(file, label),
        count(r, (x) => x.pass) + " / " + r.length,
        count(r, (x) => x.unexpected?.length),
        sum(errors),
        sum((x) => x.errors - errors(x)),
        sum((x) => x.tools),
        r.length ? (median(r.map((x) => x.ms)) / 1000).toFixed(1) + "s" : "—",
        missing.length,
      ])
    })
  )
  const covered = new Set()
  const findings = plan.findings
    .map((item, i) => {
      const evidence = new Map()
      const history = []
      for (const { folder, file, label, results } of runs) {
        for (const id of item.ids) {
          const rows = results.filter((r) => r.id === id)
          if (!rows.length) continue
          covered.add(id)
          const links = rows.map((r, n) => {
            const ref = link(file, "第 " + (n + 1) + " 次", "#task-" + r.index)
            if (problem(r)) {
              const base = resolve(folder, r.run)
              const raw = read(join(base, "result.json"))
              const calls = timeline(base).filter((t) => t.error)
              function add(key, body) {
                const prev = evidence.get(key)
                if (prev) {
                  prev.n++
                  return
                }
                evidence.set(key, {
                  body,
                  ref: link(file, label + " / " + id, "#task-" + r.index),
                  n: 1,
                })
              }
              for (const t of calls) {
                const message = t.output.split("Received arguments:")[0].trim()
                add(
                  t.name + message,
                  t.name +
                    "\n" +
                    JSON.stringify(t.args, null, 2) +
                    "\n" +
                    message
                )
              }
              if (!r.pass) {
                const saved = r.unexpected?.length
                  ? "非目标记录已写入 " + JSON.stringify(r.unexpected)
                  : ""
                add(
                  id + r.reason,
                  [
                    r.reason,
                    saved,
                    raw.failed,
                    raw.texts?.join(" → "),
                    raw.answer,
                  ]
                    .filter(Boolean)
                    .join("\n")
                )
              }
            }
            return ref
          })
          history.push(
            tr([
              esc(label),
              esc(id),
              count(rows, (r) => r.pass) + " / " + rows.length,
              rows.reduce((v, r) => v + errors(r), 0),
              rows.reduce((v, r) => v + r.tools, 0),
              links.join("　"),
            ])
          )
        }
      }
      for (const id of item.ids)
        if (!covered.has(id)) throw Error("Unknown task " + id)
      const traces = [...evidence.values()]
        .map(
          ({ ref, n, body }, j) =>
            `<details ${j === 0 ? "open" : ""}><summary>${esc(body.split("\n")[0])} · ${n} 次</summary>${ref}<pre>${esc(body)}</pre></details>`
        )
        .join("")
      return `<article id="finding-${i}"><h2>${i + 1}. ${esc(item.title)}</h2><p>${esc(item.problem)}</p>
  ${traces ? `<h3>原始证据 · 同类错误展示首例</h3>${traces}` : ""}
  <dl>${[
    ["归因与依据", item.cause],
    ["改动与理由", item.change],
    ["涉及文件", item.files?.join(" · ")],
    ["验证与局限", item.verdict],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`)
    .join("")}</dl>
  ${table(["阶段", "任务", "通过 / 运行", "非预期错误", "调用", "原始记录"], history)}</article>`
    })
    .join("")
  const pending = [
    ...new Set(
      runs.flatMap((run) => run.results.filter(problem).map((r) => r.id))
    ),
  ].filter((id) => !covered.has(id))
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Agent 优化复盘 · ${esc(plan.title)}</title>
 <style>${readFileSync(new URL("./agent-bench-report.css", import.meta.url), "utf8")}
 body{max-width:980px}a{color:var(--link);text-underline-offset:3px}article{border-top:1px solid var(--line);margin-top:32px}p,dd{line-height:1.85;overflow-wrap:anywhere;white-space:pre-line}h3,dt{font-size:13px;color:var(--muted)}dl{display:grid;grid-template-columns:100px 1fr;gap:12px}dd{margin:0}summary{padding:4px 0}nav{display:flex;gap:12px 24px;flex-wrap:wrap}pre{font-size:13px} @media(max-width:600px){dl{display:block}dt{margin-top:12px}}</style>
 <small>EIDOS LITE　/　AGENT　·　优化复盘</small><h1>${esc(plan.title)}</h1><p>${esc(plan.summary)}</p>
 ${stages}<p><small>各阶段可能包含不同任务与重复运行，不能直接相加。下方按任务列出复测证据。</small></p>
 ${pending.length ? '<p class="bad">未归因任务　' + esc(pending.join(", ")) + "</p>" : ""}
 <nav>${plan.findings.map((x, i) => `<a href="#finding-${i}">${i + 1}. ${esc(x.title)}</a>`).join("")}</nav>
 ${findings}<h2>仍需关注</h2><p>${esc(plan.remaining)}</p></html>`
  writeFileSync(join(root, "review.html"), html)
  const index = join(root, "index.html")
  if (existsSync(index)) {
    const original = readFileSync(index, "utf8")
    const updated = original.replace(
      "<!--review--><!--/review-->",
      '<!--review--><p><a style="color:var(--link)" href="review.html">查看优化复盘与改动总结 →</a></p><!--/review-->'
    )
    if (updated !== original) writeFileSync(index, updated)
  }
  console.log(join(root, "review.html"))
  if (pending.length) console.warn("Missing analysis:", pending.join(", "))
}
