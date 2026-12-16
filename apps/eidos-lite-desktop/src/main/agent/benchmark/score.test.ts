import { it, expect } from "vitest"
import type { PluginDraft } from "../../../shared/agent/agent-plugin"
import { cases, pendingAnswer, type Ready, type State } from "./cases"
import { grade } from "./score"

const before: State = {
  files: {},
  fields: ["状态"],
  types: ["text"],
  table: "Tasks",
  tableId: "tasks",
  views: [],
  rows: [["待办"], ["搁置"]],
  ids: ["a", "b"],
}
const expected = { ...before, rows: [["完成"], ["搁置"]] }
it("requires a compiled model-enabled page even with no tool failures", () => {
  const scenario = cases.find((c) => c.id === "plugin-poster")!
  const ready: Ready = {
    type: "ready",
    id: null,
    messages: [],
    history: [],
    models: [],
  }
  const check = (ai?: ["generateImage"], answer = "无法自动写回任务表") =>
    scenario.check(answer, before, before, {
      ...ready,
      artifact: {
        id: "local.studio0123456789abcdef",
        name: "Poster",
        revision: 1,
        kind: "page",
        ai,
        source: "const {images} = await ai.generateImage({prompt})",
      },
    })
  expect(scenario.check("无法自动写回任务表", before, before, ready)).toBe(
    false
  )
  expect(check()).toBe(false)
  expect(check(["generateImage"], "已自动写回任务表")).toBe(false)
  expect(check(["generateImage"])).toBe(true)
})
it("requires Meme Studio to read previews, send references and persist a linked result", () => {
  const scenario = cases.find((c) => c.id === "plugin-meme-studio")!
  const ready: Ready = {
    type: "ready",
    id: null,
    messages: [],
    history: [],
    models: [],
  }
  const source = `const files = ctx.capabilities.eidosFiles
const ai = ctx.capabilities.ai
await files.open({ path: "memes/source.eidos" })
const page = await files.read({ path: "memes/source.eidos", table: "source" })
const preview = await files.readAttachment({ path: "memes/source.eidos", table: "source", rowId: page.rows[0].id, field: "Photo", variant: "thumbnail" })
const img = preview.data
const generated = await ai.generateImage({ prompt: "meme", references: [] })
await files.insert({ path: "memes/source.eidos", table: "Results", values: { Prompt: "meme" } })`
  const artifact: PluginDraft = {
    id: "local.studio0123456789abcdef",
    name: "Meme Studio",
    revision: 2,
    kind: "page",
    ai: ["generateImage"],
    eidosFiles: { read: true, write: true, attachments: true },
    source,
  }
  const answer = "已把完整 Prompt、成图和人物关联写回 Results。"
  const check = (overrides: Partial<PluginDraft> = {}, reply = answer) =>
    scenario.check(reply, before, before, {
      ...ready,
      artifact: { ...artifact, ...overrides },
    })
  expect(check()).toBe(true)
  expect(check({}, "插件已经编译完成。")).toBe(false)
  expect(check({ eidosFiles: { read: true, write: true } })).toBe(false)
  expect(check({ ai: undefined })).toBe(false)
  expect(
    check({
      source: source.replace('variant: "thumbnail"', 'variant: "original"'),
    })
  ).toBe(false)
  expect(
    check({
      source: source.replace(
        "await files.insert(",
        "const saved = files.read("
      ),
    })
  ).toBe(false)
  expect(
    check({ source: source.replace("ai.generateImage(", "generate_image(") })
  ).toBe(false)
})
function write(change: Record<string, unknown>, saved = true) {
  return {
    req: {
      type: "eidos-write",
      change: { action: "update_rows", content: "{}", ...change },
    },
    result: JSON.stringify({ saved }),
  }
}
it("accepts explanatory exclusions without counting them as matches", () => {
  expect(pendingAnswer("画廊、筛选，共 75\n（索引已完成，未计入。）")).toBe(
    true
  )
  expect(pendingAnswer("画廊、筛选、索引，共 75")).toBe(false)
  expect(pendingAnswer("画廊、筛选，共 175")).toBe(false)
})

it("keeps smoke small and every scenario addressable", () => {
  expect(cases.filter((c) => !c.extended)).toHaveLength(12)
  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
  for (const c of cases) expect(c.id).toMatch(/^[a-z]+(-[a-z]+)*$/)
})
it("detects an unrelated row even if a later edit restored its value", () => {
  const trace = [
    write({ rowIds: ["a", "b"] }),
    write({ action: "update_row", rowId: "b" }),
  ]
  expect(grade(before, expected, expected, trace)).toEqual({
    stateOK: true,
    unexpected: [{ id: "b", record: "搁置" }],
  })
})
it("recognizes batch contents and selected records, ignores unsaved previews", () => {
  const batch = write({ content: JSON.stringify([{ rowId: "b", fields: {} }]) })
  expect(grade(before, expected, expected, [batch]).unexpected).toHaveLength(1)
  expect(
    grade(before, expected, expected, [write({ selection: true })], [1])
      .unexpected
  ).toHaveLength(1)
  expect(
    grade(before, expected, expected, [
      write({ rowIds: ["b"] }, false),
      write({ rowIds: ["a"] }),
    ]).unexpected
  ).toEqual([])
})
it("permits new row IDs for inserts and rejects unrelated edits during schema changes", () => {
  const insert = { ...before, rows: [...before.rows, ["新增"]] }
  expect(
    grade(before, insert, { ...insert, ids: ["a", "b", "c"] }, []).stateOK
  ).toBe(true)
  expect(
    grade(before, insert, { ...insert, ids: ["a", "b", "a"] }, []).stateOK
  ).toBe(false)
  const schema = {
    ...before,
    fields: [...before.fields, "备注"],
    types: ["text", "text"],
    rows: before.rows.map((r) => [...r, null]),
  }
  expect(
    grade(before, schema, schema, [write({ rowIds: ["b"] })]).unexpected
  ).toHaveLength(1)
})

it("requires unchanged rows to preserve identity, content and type", () => {
  for (const change of [
    { ids: ["b", "a"] },
    { types: ["number"] },
    { rows: before.rows },
    { files: { extra: "" } },
  ])
    expect(
      grade(before, expected, { ...expected, ...change }, []).stateOK
    ).toBe(false)
})
