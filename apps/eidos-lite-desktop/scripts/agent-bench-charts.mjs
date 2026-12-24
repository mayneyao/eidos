const number = (value) => value.toLocaleString("en-US")
const duration = (value) => (value / 1000).toFixed(1) + "s"
const metrics = [
  ["ms", "耗时", duration],
  ["tools", "调用", number],
  ["tokens", "Tokens", number],
  ["maxSilent", "最长静默", duration],
]

export function charts(
  { results, stats, byTool, issues },
  previous,
  esc,
  median
) {
  if (!results.length) return ""
  const group = (rows) => {
    const groups = new Map()
    for (const row of rows) {
      if (!groups.has(row.id)) groups.set(row.id, [])
      groups.get(row.id).push(row)
    }
    return groups
  }
  const current = group(results)
  const baseline = group(previous)
  const matched = [...current.keys()].filter((id) => baseline.has(id)).length
  const repeated = results.length !== current.size
  const legend = (color, label, count) =>
    `<span><i class="${color}"></i>${label} <strong>${number(count)}</strong></span>`
  const strip = results
    .map((r, i) => {
      const status = !r.pass ? "失败" : r.errors ? "恢复后通过" : "无报错通过"
      const label = esc(
        [r.run, status, duration(r.ms), r.tools + " 次调用"].join(" · ")
      )
      return `<a href="#task-${i}" class="${!r.pass ? "failed" : r.errors ? "retry" : "passed"}" title="${label}" aria-label="${label}"></a>`
    })
    .join("")
  const ranks = metrics
    .map(([key, label, format], index) => {
      const rows = [...current]
        .map(([id, runs]) => {
          const prior = baseline
            .get(id)
            ?.map((r) => r[key])
            .filter(Number.isFinite)
          const middle = median(runs.map((r) => r[key]))
          const representative = runs.reduce((a, b) =>
            Math.abs(a[key] - middle) <= Math.abs(b[key] - middle) ? a : b
          )
          return {
            id,
            value: middle,
            old: prior?.length ? median(prior) : null,
            task: results.indexOf(representative),
          }
        })
        .sort((a, b) => b.value - a.value)
      const visible = rows.slice(0, 8)
      const max = Math.max(1, ...visible.flatMap((r) => [r.value, r.old ?? 0]))
      return `<div class="ranks" aria-label="${label}" ${index ? "hidden" : ""}>${visible
        .map(({ id, value, old, task }) => {
          const hint = esc(
            id +
              " · " +
              label +
              " " +
              format(value) +
              (old === null ? "" : " · 基线 " + format(old))
          )
          return `<a class="bar" href="#task-${task}" title="${hint}" aria-label="${hint}"><span>${esc(id)}</span><div class="track"><i class="passed" style="width:${(100 * value) / max}%"></i>${old === null ? "" : `<em style="left:${(100 * old) / max}%"></em>`}</div><strong>${format(value)}</strong>${matched ? `<small>${old === null ? "—" : format(old)}</small>` : ""}</a>`
        })
        .join("")}</div>`
    })
    .join("")
  const tools = Object.entries(byTool).sort((a, b) => b[1].calls - a[1].calls)
  const max = Math.max(1, ...tools.map(([, t]) => t.calls))
  const toolBars = tools
    .map(([name, t]) => {
      const injected = issues
        .filter((x) => x.injected && x.tool === name)
        .reduce((s, x) => s + x.count, 0)
      const hint = esc(
        `${name} · ${t.calls} 次调用 · ${t.errors - injected} 次非预期错误 · ${injected} 次故障注入`
      )
      const segment = (color, n) =>
        `<i class="${color}" style="width:${(100 * n) / max}%"></i>`
      return `<div class="bar" title="${hint}" aria-label="${hint}"><span>${esc(name)}</span><div class="track">${segment("passed", t.calls - t.errors)}${segment("retry", injected)}${segment("failed", t.errors - injected)}</div><strong>${t.calls}</strong><small class="${t.errors > injected ? "bad" : ""}">${t.errors}</small></div>`
    })
    .join("")
  return `<div class="overview">
  <div class="caption"><h2>运行结果</h2><div class="key">${legend("passed", "无报错通过", stats.clean)}${legend("retry", "恢复后通过", stats.recovered)}${legend("failed", "失败", stats.total - stats.passed)}</div></div>
  <div class="strip" style="--runs:${Math.min(60, results.length)}">${strip}</div>
  <small>每格代表一次运行，点击查看任务明细。</small>
  <div class="plots"><div class="ranking ${matched ? "paired" : ""}">
  <div class="caption"><h2>任务排名</h2><div class="switch">${metrics.map(([, label], i) => `<button type="button" aria-pressed="${i === 0}">${label}</button>`).join("")}</div></div>
  <div class="bar labels"><span>${current.size > 8 ? "前 8 项" : "全部任务"}${repeated ? " · 中位数" : ""}</span><span></span><span>本次</span>${matched ? "<span>基线</span>" : ""}</div>
  ${ranks}
  ${previous.length ? `<small>${matched ? "竖线表示基线中位数，" : ""}匹配 ${matched} / ${current.size} 项任务。</small>` : ""}
  </div><div class="toolplot"><div class="caption"><h2>工具调用</h2></div>
  <div class="bar labels"><span>工具名称</span><span></span><span>调用</span><span>报错</span></div>
  ${toolBars || "<small>本次没有工具调用</small>"}
  <div class="key">${legend("passed", "正常", stats.calls - stats.errors)}${legend("retry", "故障注入", stats.injectedErrors)}${legend("failed", "非预期错误", stats.errors - stats.injectedErrors)}</div>
  </div></div></div>
  <script>
  if(/^#task-[0-9]+$/.test(location.hash)){
    const task=document.getElementById(location.hash.slice(1))
    if(task)task.open=true
  }
  const buttons=document.querySelectorAll('.switch button')
  buttons.forEach((button,index)=>button.addEventListener('click',()=>{
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)))
    document.querySelectorAll('.ranks').forEach((plot,i)=>plot.hidden=i!==index)
  }))
  document.querySelectorAll('.overview a').forEach(link=>link.addEventListener('click',()=>{
    document.getElementById(link.hash.slice(1)).open=true
  }))
  </script>`
}
