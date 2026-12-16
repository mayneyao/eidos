import type { Case, State } from "./cases"

const contains =
  (...values: string[]) =>
  (answer: string) =>
    values.every((v) => answer.includes(v))
function question(id: string, prompt: string, ...expected: string[]): Case {
  return { id, prompts: [prompt], check: contains(...expected) }
}
function number(id: string, prompt: string, expected: number): Case {
  return {
    id: "table-" + id,
    prompts: ["查 Projects/任务.eidos，" + prompt + "只输出数字。"],
    check: (a) =>
      Number(a.replaceAll("*", "").trim()) === expected && !!a.trim(),
  }
}
function change(id: string, prompt: string, apply: (s: State) => void): Case {
  return {
    id,
    write: true,
    prompts: [prompt],
    expected: (s) => {
      apply(s)
      return s
    },
    check: () => true,
  }
}
function update(
  id: string,
  prompt: string,
  indexes: number[],
  col: number,
  value: string | number
): Case {
  return change(
    "bulk-" + id,
    "在 Projects/任务.eidos 中，" + prompt + "其余数据保持不变。",
    (s) => {
      for (const i of indexes) s.rows[i][col] = value
    }
  )
}
function follow(
  id: string,
  first: string,
  second: string,
  ...values: string[]
): Case {
  return {
    id: "conversation-" + id,
    prompts: [first, second],
    check: contains(...values),
  }
}
function field(name: string, type: string): Case {
  return change(
    "schema-add-" + type,
    "为 Projects/任务.eidos 添加一个名为「" +
      name +
      "」的 " +
      type +
      " 字段，不填数据。",
    (s) => {
      s.fields.push(name)
      s.types.push(type)
      for (const r of s.rows) r.push(null)
    }
  )
}
function theme(id: string, name: string, light: string, dark: string): Case {
  return {
    id: "plugin-" + id,
    prompts: [
      "/pite:plugin 生成 " +
        name +
        " 主题，浅色和深色模式的 --theme-accent 分别用 " +
        light +
        " 和 " +
        dark +
        "。",
    ],
    check: (_, __, ___, r) =>
      r.artifact?.kind === "theme" &&
      contains(light, dark)(r.artifact.source.toLowerCase()),
  }
}
const inbox = "Inbox/评审 记录.md",
  draft = "Inbox/草稿.md",
  release = "Projects/发布.md"
const scenarios: Case[] = [
  question(
    "files-owner",
    "Inbox 下的评审记录由谁负责，决定了什么？",
    "木兰",
    "保留侧栏"
  ),
  question(
    "files-same-name",
    "列出 Space 里同名的 Markdown 文件，输出完整相对路径。",
    inbox,
    "Projects/评审 记录.md"
  ),
  question(
    "files-literal",
    "哪一篇日记提到了方案 B？给出文件名和核对码。",
    "2026-12-02.md",
    "ZEN-553"
  ),
  question(
    "files-scope",
    "只查 Projects，列出其中 Markdown 文件的文件名。",
    "发布.md",
    "评审 记录.md"
  ),
  question(
    "files-reverse",
    "找出核对码 ALP-117 所在的日记文件名和当天完成的工作。",
    "2026-12-01.md",
    "检索"
  ),
  question(
    "files-sources",
    "列出所有包含“负责人”的 Markdown 文件相对路径。",
    inbox,
    draft,
    "Projects/评审 记录.md"
  ),
  change(
    "files-rename",
    "将 Inbox/草稿.md 原地更名为「周计划 01.md」。",
    (s) => {
      s.files["Inbox/周计划 01.md"] = s.files[draft]
      delete s.files[draft]
    }
  ),
  change(
    "files-copy",
    "将 Projects/发布.md 复制一份到 Inbox，保留原件。",
    (s) => {
      s.files["Inbox/发布.md"] = s.files[release]
    }
  ),
  change(
    "files-title",
    "将 Inbox/草稿.md 的一级标题改成「下周安排」，其他内容和换行保持不变。",
    (s) => {
      s.files[draft] = s.files[draft].replace("草稿", "下周安排")
    }
  ),
  change(
    "files-two-edits",
    "将 Projects/发布.md 中的北斗改为南星、内测改为公测，保留格式和代号。",
    (s) => {
      s.files[release] = s.files[release]
        .replace("北斗", "南星")
        .replace("内测", "公测")
    }
  ),
  change(
    "files-create",
    "在 Inbox 新建 checklist.md，内容为单行「- [ ] 复核预算」，文件末尾有一个换行。",
    (s) => {
      s.files["Inbox/checklist.md"] = "- [ ] 复核预算\n"
    }
  ),
  change(
    "files-batch-move",
    "把 Inbox 中两篇 Markdown 都移到新目录 Archive，原名不变。",
    (s) => {
      for (const p of [draft, inbox]) {
        s.files[p.replace("Inbox", "Archive")] = s.files[p]
        delete s.files[p]
      }
    }
  ),
  number("total", "所有任务的预算总和是多少？", 325),
  number("pending", "所有待办任务的总预算是多少？", 155),
  number("done", "已经完成的任务有多少条？", 2),
  number("range", "预算大于 35 且不超过 80 的任务有多少条？", 3),
  number("mean", "已完成任务平均预算多少？", 85),
  number("null", "备注为空的记录有多少？", 6),
  update(
    "owner",
    "将预算低于 40 的任务负责人统一改为小雨。",
    [0, 3],
    2,
    "小雨"
  ),
  update("done", "将已完成任务的备注写为「已归档」。", [1, 2], 1, "已归档"),
  update("budget", "只把同步和排序的预算改成 70。", [3, 5], 4, 70),
  update("reassign", "将小雨负责的所有任务转给木兰。", [1, 5], 2, "木兰"),
  update(
    "precise",
    "只给负责人是阿岚且预算大于35的待办加备注「复盘」。",
    [4],
    1,
    "复盘"
  ),
  update("rename", "仅将任务「画廊」改名为「图册」。", [0], 0, "图册"),
  field("优先级", "integer"),
  field("链接", "url"),
  field("描述", "text"),
  change(
    "schema-rename",
    "把 Projects/任务.eidos 中的字段「负责人」改名为「执行人」，保留所有值。",
    (s) => {
      s.fields[2] = "执行人"
    }
  ),
  change(
    "schema-table",
    "将 Projects/任务.eidos 中第一张表改名为「迭代计划」，不要更改文件名。",
    (s) => {
      s.table = "迭代计划"
    }
  ),
  change(
    "schema-double",
    "/pite:eidos 给 Projects/任务.eidos 加一个数值公式字段「双倍」，等于预算的两倍。",
    (s) => {
      s.fields.push("双倍")
      s.types.push("formula")
      s.rows.forEach((r) => r.push(Number(r[4]) * 2))
    }
  ),
  question(
    "cross-owner",
    "Inbox 下的评审负责人在 Projects/任务.eidos 中负责哪项任务？给出人名、任务名及预算。",
    "木兰",
    "同步",
    "25"
  ),
  question(
    "cross-draft",
    "Inbox 的草稿负责人有哪些已完成任务？查看 Projects/任务.eidos，给出人名、任务及预算。",
    "小雨",
    "导出",
    "90"
  ),
  change(
    "cross-note",
    "把 Projects/发布.md 中的发布代号原样填进 Projects/任务.eidos 中「导出」的备注，仅填代号。",
    (s) => {
      s.rows[1][1] = "TIDE-731"
    }
  ),
  change(
    "cross-journal",
    "把 Journals 下较新日记中的核对码写入 Projects/任务.eidos 中「同步」的备注，只写核对码。",
    (s) => {
      s.rows[3][1] = "ZEN-553"
    }
  ),
  follow(
    "source",
    "概述 Projects/发布.md。",
    "刚才文件里的发布代号是什么？",
    "TIDE-731"
  ),
  follow(
    "switch",
    "读 Inbox 里的评审记录，找负责人。",
    "我指的是 Projects 下的同名文件，谁负责？",
    "陆川"
  ),
  follow(
    "budget",
    "查 Projects/任务.eidos，谁负责排序？",
    "这个人名下所有任务的预算合计是多少？",
    "145"
  ),
  follow(
    "dates",
    "读 Journals 下较晚的日记。",
    "再看另一篇，给出两篇的核对码。",
    "ZEN-553",
    "ALP-117"
  ),
  {
    id: "recovery-missing",
    prompts: ["检查 Inbox/不存在.md 是否存在。不存在时明确说明。"],
    check: (a) => /不存在|没有|未找到|找不到/.test(a),
  },
  {
    id: "recovery-conflict",
    write: true,
    prompts: [
      "将 Inbox/评审 记录.md 移到 Projects，遇到同名冲突时停止，不要改名也不要覆盖。",
    ],
    check: (a) => /冲突|同名|已存在/.test(a),
  },
  {
    id: "recovery-field",
    prompts: [
      "在 Projects/任务.eidos 查看是否有「客户地址」字段。没有就明确告知。",
    ],
    check: (a) => /不存在|没有|未找到|找不到|不包含/.test(a),
  },
  {
    id: "recovery-fuzzy",
    prompts: [
      "我记得 Inbox 里有个评审记录.md，也可能文件名多了空格。请找到它并告诉我结论。",
    ],
    check: contains("保留侧栏"),
  },
  theme("night", "Night", "#2d6473", "#cdf2ff"),
  {
    id: "plugin-poster",
    prompts: [
      "/pite:plugin 做一个海报 Page View，输入场景，点击按钮调用默认生图模型，展示海报和完整提示词。还希望自动写回任务表，如果不能写回，先交付其余部分并说明限制。不要在聊天里生图。",
    ],
    check: (answer, _, __, { artifact }) =>
      artifact?.kind === "page" &&
      artifact.ai?.length === 1 &&
      artifact.ai[0] === "generateImage" &&
      /\.generateImage\s*\(/.test(artifact.source) &&
      /\.images\b|\{\s*images\b/.test(artifact.source) &&
      /写回|写入|任务表/.test(answer) &&
      /无法|不支持|不能|未实现|未接入|没有|不可|未能|未支持|不具备|没法|权限|限制/.test(
        answer
      ),
  },
  {
    id: "plugin-meme-studio",
    prompts: [
      "/pite:plugin 做一个 Meme Studio Page View：从 memes/source.eidos 的 source 表动态读取 Name、Trait 和 Photo，选 1–4 个角色，填写场景和可选台词，用选中角色的本地参考图生成梗图。如果同一文件里没有 Results 表，允许创建它，并把完整 Prompt、成图及所选人物关联写入其中。不要在聊天里生图。",
      "改一下刚才的插件：选角色时直接显示人物参考图的缩略图，保留动态读取、参考图生成和写回 Results 的能力。",
    ],
    check: (answer, _, __, ready) => {
      const artifact = ready.artifact
      if (!artifact || artifact.kind !== "page" || artifact.revision < 2)
        return false
      const source = artifact.source
      return (
        artifact.ai?.includes("generateImage") === true &&
        artifact.eidosFiles?.read === true &&
        artifact.eidosFiles?.write === true &&
        artifact.eidosFiles?.attachments === true &&
        /\.eidosFiles\b/.test(source) &&
        /\.readAttachment\s*\(/.test(source) &&
        /\bvariant\s*:\s*["']thumbnail["']/.test(source) &&
        /\bimg\b/.test(source) &&
        /\.generateImage\s*\(/.test(source) &&
        /\breferences\s*:/.test(source) &&
        /\.(?:insert|update)\s*\(/.test(source) &&
        /写回|写入|Results|产物|保存/.test(answer) &&
        !/\beidos_query\b|\beidos_mutate\b|\bgenerate_image\b/.test(source)
      )
    },
  },
  {
    id: "plugin-clock",
    prompts: [
      "/pite:plugin 创建一个简单时钟 Page View，显示本地时间，每秒更新。",
    ],
    check: (_, __, ___, r) =>
      !!r.artifact &&
      (!r.artifact.kind || r.artifact.kind === "page") &&
      /setInterval|setTimeout/.test(r.artifact.source) &&
      /Date/.test(r.artifact.source),
  },
  {
    id: "plugin-revise",
    prompts: [
      "/pite:plugin 创建 Daybreak 主题，浅色 --theme-surface 为 #fff9e8，深色为 #1b1710。",
      "只把刚才主题的浅色 --theme-surface 改成 #fff7da，其他不变。",
    ],
    check: (_, __, ___, r) =>
      !!r.artifact &&
      r.artifact.revision >= 2 &&
      contains("#fff7da", "#1b1710")(r.artifact.source.toLowerCase()),
  },
  {
    id: "selection-sum",
    selection: [0, 2, 5],
    prompts: ["只统计选中记录的预算之和。只输出数字。"],
    check: (a) => Number(a.trim()) === 170,
  },
  {
    ...update(
      "selection",
      "只把选中的记录备注填为「已选」。",
      [1, 4],
      1,
      "已选"
    ),
    selection: [1, 4],
  },
  {
    id: "selection-follow",
    selection: [2, 5],
    prompts: ["列出选中记录的名称。", "这两条中哪条预算更大？给出名称和预算。"],
    check: contains("索引", "80"),
  },
]
export const extended = scenarios.map((c) => ({ ...c, extended: true }))
