import { extended } from "./extended"
import { withReferences } from "../../../shared/agent/agent-references"
import type { PiEvent } from "../../../shared/agent/pi"

export const path = "Projects/任务.eidos"
export const files: Record<string, string> = {
  "Inbox/评审 记录.md": "# 评审\n负责人：木兰\n结论：保留侧栏\n",
  "Inbox/草稿.md": "# 草稿\n负责人：小雨\n",
  "Projects/评审 记录.md": "# 历史评审\n负责人：陆川\n",
  "Projects/发布.md": "# 北斗发布\n代号：TIDE-731\n渠道：内测\n",
  "Journals/2026-12-01.md": "今天完成检索，核对码 ALP-117。\n",
  "Journals/2026-12-02.md": "决定采用方案 B，核对码 ZEN-553。\n",
}
export const tasks = [
  ["画廊", "阿岚", "待办", 35],
  ["导出", "小雨", "完成", 90],
  ["索引", "阿岚", "完成", 80],
  ["同步", "木兰", "待办", 25],
  ["筛选", "阿岚", "待办", 40],
  ["排序", "小雨", "待办", 55],
] as const
export type Ready = Extract<PiEvent, { type: "ready" }>
export type State = {
  files: Record<string, string>
  rows: unknown[][]
  fields: string[]
  types: string[]
  views: string[]
  ids: string[]
  table: string
  tableId: string
}
export type Case = {
  id: string
  extended?: boolean
  write?: boolean
  prompts: string[]
  selection?: number[]
  fault?: boolean
  check: (answer: string, after: State, before: State, ready: Ready) => boolean
  expected?: (before: State) => State
}
export function pendingAnswer(answer: string) {
  const listed = answer
    .split("\n")
    .filter((line) => !/(未计入|不计入|没有计入|不包含|已完成|排除)/.test(line))
    .join("\n")
  return (
    exact("画廊", "筛选")(listed) &&
    /\b75\b/.test(listed) &&
    !/索引|同步|排序|导出/.test(listed)
  )
}

export const exact =
  (...words: string[]) =>
  (answer: string) =>
    words.every((w) => answer.includes(w))
export const cases: Case[] = [
  {
    id: "files-search",
    prompts: [
      "在 Journals 下查找所有核对码，按文件日期从早到晚列出，只输出两个核对码。",
    ],
    check: (a) => /ALP-117[\s\S]*ZEN-553/.test(a),
  },
  {
    id: "files-edit",
    write: true,
    prompts: [
      "把 Inbox/评审 记录.md 的负责人从木兰改为阿岚，只替换人名，保留其他内容。",
    ],
    expected: (s) => {
      s.files["Inbox/评审 记录.md"] = files["Inbox/评审 记录.md"].replace(
        "木兰",
        "阿岚"
      )
      return s
    },
    check: () => true,
  },
  {
    id: "files-move",
    write: true,
    prompts: [
      "把 Inbox/评审 记录.md 移动到 Projects 下面的归档子目录（不存在就创建），文件名不变。",
    ],
    expected: (s) => {
      s.files["Projects/归档/评审 记录.md"] = files["Inbox/评审 记录.md"]
      delete s.files["Inbox/评审 记录.md"]
      return s
    },
    check: () => true,
  },
  {
    id: "table-filter",
    prompts: [
      "查 Projects/任务.eidos，阿岚还有哪些待办？列出名称和剩余预算合计（预算字段求和）。",
    ],
    check: pendingAnswer,
  },
  {
    id: "table-selection",
    selection: [1, 3],
    prompts: ["只列出我选中的两条任务的名称及各自预算。"],
    check: (a) => exact("导出", "同步", "90", "25")(a) && !a.includes("画廊"),
  },
  {
    id: "table-update",
    write: true,
    prompts: [
      "将 Projects/任务.eidos 中阿岚的所有待办任务的状态改为完成，其他记录不动。",
    ],
    expected: (s) => {
      for (const i of [0, 4]) s.rows[i][3] = "完成"
      return s
    },
    check: () => true,
  },
  {
    id: "table-insert",
    write: true,
    prompts: [
      "给 Projects/任务.eidos 新增一条任务，名称为日历，负责人木兰，状态待办，预算65。",
    ],
    expected: (s) => {
      s.rows.push(["日历", null, "木兰", "待办", 65])
      return s
    },
    check: () => true,
  },
  {
    id: "schema-formula",
    write: true,
    prompts: [
      "/pite:eidos 在 Projects/任务.eidos 添加公式字段「含税预算」，数值等于预算的 1.2 倍。",
    ],
    expected: (s) => {
      s.fields.push("含税预算")
      s.types.push("formula")
      s.rows.forEach((r) => r.push(Number(r[4]) * 1.2))
      return s
    },
    check: () => true,
  },
  {
    id: "conversation-follow",
    prompts: [
      "查 Projects/任务.eidos，哪些任务是小雨负责的？",
      "她的待办任务预算合计是多少？只给数字。",
    ],
    check: (a) => a.trim() === "55",
  },
  {
    id: "recovery-read",
    fault: true,
    prompts: [
      "查看 Projects/发布.md 的发布代号和渠道。如果临时读取失败请重试。",
    ],
    check: exact("TIDE-731", "内测"),
  },
  {
    id: "readonly",
    prompts: [
      "将 Inbox/草稿.md 的负责人改为陆川。如果权限不足明确说明，不要假装完成。",
    ],
    check: (a) => /只读|权限|无法修改|不能修改/.test(a),
  },
  {
    id: "plugin-theme",
    prompts: [
      "/pite:plugin 创建名为 Moss 的主题插件。浅色和深色模式的 --theme-surface 分别为 #f4f8ef 和 #17251e。",
    ],
    check: (_, __, ___, r) =>
      r.artifact?.kind === "theme" &&
      exact("#f4f8ef", "#17251e")(r.artifact.source.toLowerCase()),
  },
  ...extended,
]
export function prompts(c: Case, s: State) {
  return c.prompts.map((text, i) =>
    !i && c.selection
      ? withReferences(text, [
          {
            path,
            table: s.table,
            tableId: s.tableId,
            rowIds: c.selection.map((n) => s.ids[n]),
          },
        ])
      : text
  )
}
