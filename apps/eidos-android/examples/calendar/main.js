/** @type {import("@eidos.space/plugin-sdk").Mount} */
export default async function mount(ctx, root) {
  const { fs, ui } = ctx.capabilities
  const openFile = ui.openFile
  if (!fs) throw new Error("插件需要空间文件读取权限")
  const today = new Date()
  let date = today
  /** @type {Map<string, Array<import("@eidos.space/plugin-sdk").FileStat & {modifiedAtMs:number}>>} */
  const files = new Map()
  /** @param {Date} day */
  function key(day) {
    return [day.getFullYear(), day.getMonth(), day.getDate()].join("-")
  }
  /**
   * @template {keyof HTMLElementTagNameMap} T
   * @param {HTMLElement} parent
   * @param {T} tag
   * @param {string} [text]
   * @param {string} [name]
   */
  function node(parent, tag, text, name) {
    const child = document.createElement(tag)
    if (text) child.textContent = text
    if (name) child.className = name
    parent.append(child)
    return child
  }
  /**
   * @param {HTMLElement} parent
   * @param {string} text
   * @param {string} name
   * @param {() => void} click
   */
  function button(parent, text, name, click) {
    const control = node(parent, "button", text, name)
    control.type = "button"
    control.onclick = click
    return control
  }
  const css = node(root, "style")
  css.textContent = `
    html { scrollbar-width:none }
    ::-webkit-scrollbar { display:none }
    body { margin:0; background:white }
    .dates { --ink:#192237; --hint:#71809d; --blue:#3364ed; --wash:#eaf0ff; --rule:#e8ecf4; padding:0 18px 8px; font:14px/20px system-ui,sans-serif; color:var(--ink) }
    @media (prefers-color-scheme:dark) {
      body { background:#172030 }
      .dates { --ink:#f8faff; --hint:#a6b5cb; --blue:#85aaff; --wash:#23365f; --rule:#2d3c55 }
    }
    @supports (color:light-dark(white,black)) {
      body { background:light-dark(white,#172030) }
      .dates { --ink:light-dark(#192237,#f8faff); --hint:light-dark(#71809d,#a6b5cb); --blue:light-dark(#3364ed,#85aaff); --wash:light-dark(#eaf0ff,#23365f); --rule:light-dark(#e8ecf4,#2d3c55) }
    }
    .dates button { font:inherit; color:inherit; border:0; padding:0; background:transparent; cursor:pointer; min-width:0 }
    .dates button:active { opacity:.65 }
    .dates header { display:flex; justify-content:space-between; align-items:center; font-weight:650; margin-bottom:3px }
    .dates .arrow { width:44px; height:44px; display:grid; place-items:center; color:var(--hint) }
    .dates .arrow:before { content:""; width:7px; height:7px; border:solid currentColor; border-width:1.5px 1.5px 0 0; transform:rotate(45deg) }
    .dates .prev:before { transform:rotate(-135deg) }
    .dates .month { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); text-align:center; align-items:center }
    .dates .weekday { font-size:13px; color:var(--hint); line-height:40px }
    .dates .day { height:41px; margin:1px 0 3px; border-radius:50% }
    .dates [aria-pressed=true] { background:var(--wash); color:var(--blue); font-weight:600 }
    .dates h2 { font:700 16px/24px system-ui,sans-serif; margin:27px 0 13px }
    .dates .entry { display:flex; width:100%; align-items:center; gap:12px; height:60px; text-align:left; border-bottom:1px solid var(--rule) }
    .dates .type { display:grid; place-items:center; width:39px; height:39px; border-radius:12px; background:var(--wash); color:var(--blue) }
    .dates .mint { background:#e5f6f2; color:#0b9d82 }
    .dates .doc { background:#fff1eb; color:#fe682f }
    .dates .type:before { content:""; display:block; border:1.5px solid; border-radius:2px; height:14px; width:14px; background:linear-gradient(currentColor,currentColor) 0 4px/100% 1px no-repeat,linear-gradient(currentColor,currentColor) 4px 0/1px 100% no-repeat }
    .dates .doc:before { width:11px; background:linear-gradient(currentColor,currentColor) center 6px/65% 1px no-repeat,linear-gradient(currentColor,currentColor) center 9px/65% 1px no-repeat; clip-path:polygon(0 0,65% 0,100% 30%,100% 100%,0 100%) }
    .dates .details { min-width:0; flex:1 }
    .dates strong,.dates small { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
    .dates strong { font-size:15px; line-height:24px }
    .dates small,.dates p { font-size:12px; color:var(--hint) }
  `
  const page = node(root, "div", "", "dates")
  /** @param {number} offset */
  function step(offset) {
    const last = new Date(date.getFullYear(), date.getMonth() + offset + 1, 0)
    date = new Date(
      last.getFullYear(),
      last.getMonth(),
      Math.min(date.getDate(), last.getDate())
    )
    render()
  }
  function render() {
    page.replaceChildren()
    const year = date.getFullYear(),
      month = date.getMonth()
    const header = node(page, "header")
    button(header, "", "arrow prev", () => step(-1)).setAttribute(
      "aria-label",
      "上个月"
    )
    button(header, year + " 年 " + (month + 1) + " 月", "", () => {
      date = new Date()
      render()
    }).title = "回到今天"
    button(header, "", "arrow", () => step(1)).setAttribute(
      "aria-label",
      "下个月"
    )
    const grid = node(page, "div", "", "month")
    for (const label of "一二三四五六日") node(grid, "div", label, "weekday")
    const offset = (new Date(year, month, 1).getDay() + 6) % 7
    const count = new Date(year, month + 1, 0).getDate()
    for (let day = 1; day <= count; day++) {
      const value = new Date(year, month, day)
      const cell = button(grid, String(day), "day", () => {
        date = value
        render()
      })
      if (day === 1) cell.style.gridColumnStart = String(offset + 1)
      cell.setAttribute("aria-label", month + 1 + "月" + day + "日")
      cell.setAttribute("aria-pressed", String(day === date.getDate()))
      if (key(value) === key(today)) cell.setAttribute("aria-current", "date")
    }
    node(page, "h2", month + 1 + " 月 " + date.getDate() + " 日")
    const entries = files.get(key(date)) || []
    if (!entries.length) node(page, "p", "当天没有修改过的资料")
    let tableIndex = 0
    for (const file of entries) {
      const row = button(page, "", "entry", async () => {
        if (!openFile) return ui.notify("当前宿主无法打开文件")
        try {
          await openFile(file.path)
        } catch {
          ui.notify("文件无法打开，请刷新后重试")
        }
      })
      const table = /\.eidos$/i.test(file.name)
      node(
        row,
        "span",
        "",
        table ? (tableIndex++ % 2 === 0 ? "type" : "type mint") : "type doc"
      )
      const details = node(row, "span", "", "details")
      node(details, "strong", file.name.replace(/\.(eidos|md|markdown)$/i, ""))
      const time = new Date(file.modifiedAtMs)
      const type = table
        ? "Eidos"
        : /\.md|\.markdown$/i.test(file.name)
          ? "Markdown"
          : file.extension
      node(details, "small", type + "　·　" + time.toTimeString().slice(0, 5))
      row.setAttribute("aria-label", file.path)
      row.title = file.path
    }
  }
  let revision = 0
  async function refresh() {
    const request = ++revision
    try {
      if (!fs) return
      const listing = await fs.list("", {
        recursive: true,
        extensions: [".eidos", ".md", ".markdown", ".txt"],
      })
      if (ctx.signal.aborted || request !== revision) return
      files.clear()
      for (const file of [...listing].sort(
        (a, b) => (b.modifiedAtMs ?? 0) - (a.modifiedAtMs ?? 0)
      )) {
        if (file.modifiedAtMs == null || !Number.isFinite(file.modifiedAtMs))
          continue
        const id = key(new Date(file.modifiedAtMs))
        const entries = files.get(id) ?? []
        entries.push({ ...file, modifiedAtMs: file.modifiedAtMs })
        files.set(id, entries)
      }
      render()
    } catch {
      if (ctx.signal.aborted || request !== revision) return
      page.replaceChildren()
      button(page, "无法读取空间资料，点按重试", "", refresh)
    }
  }
  let visible = window.innerWidth > 0
  window.addEventListener(
    "resize",
    () => {
      const next = window.innerWidth > 0
      if (next && !visible) void refresh()
      visible = next
    },
    { signal: ctx.signal }
  )
  await refresh()
}
