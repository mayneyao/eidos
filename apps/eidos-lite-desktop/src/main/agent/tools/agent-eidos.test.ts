import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import {
  createEidosLiteFileRuntime,
  openEidosLiteFileRuntime,
} from "../../../runtime/eidos-file-runtime"
import {
  applyAgentChange,
  describeTable,
  planQuery,
  referencedPage,
  planAgentRows,
} from "./agent-eidos"

function recordFields(
  table: Parameters<typeof planAgentRows>[0],
  content: string
) {
  return planAgentRows(table, {
    action: "insert_row",
    path: "test.eidos",
    content,
  })[0].fields
}

it("previews and saves a live formula over Chinese select labels in a filtered view", async () => {
  const root = await mkdtemp(join(tmpdir(), "lite-agent-formula-"))
  const path = "nsh-migration.eidos"
  const filename = join(root, path)
  let file = await createEidosLiteFileRuntime(filename, "Tasks")
  try {
    const created = await applyAgentChange(
      file.source,
      file.initialSnapshot.tables[0],
      {
        action: "create_table",
        path,
        name: "nsh 切片",
        fields: [
          { name: "任务", type: "text" },
          { name: "完成", type: "checkbox" },
          { name: "标签", type: "multi-select", options: ["A", "B"] },
          {
            name: "阶段",
            type: "select",
            options: ["P2 数据面", "P3 历史与同步"],
          },
          { name: "类型", type: "select", options: ["风险周", "可见切片"] },
          { name: "状态", type: "select", options: ["待验收", "完成"] },
          { name: "风险", type: "select", options: ["高", "低"] },
        ],
      }
    )
    const table = created.tables.find((t) => t.table.name === "nsh 切片")!
    const id = table.table.id
    expect(() => recordFields(table, '{"完成":"false"}')).toThrow("boolean")
    expect(() => recordFields(table, '{"标签":["A",42]}')).toThrow(
      "string array"
    )
    expect(
      Object.values(recordFields(table, '{"完成":false,"标签":["B"]}'))
    ).toEqual([false, ["B"]])
    for (let i = 0; i < 12; i++)
      await file.source.insertRow(
        id,
        recordFields(
          table,
          JSON.stringify({
            任务: "W" + i,
            阶段: "P2 数据面",
            类型: "风险周",
            状态: "待验收",
            风险: i < 6 ? "高" : "低",
          })
        )
      )
    const withView = await applyAgentChange(file.source, table, {
      action: "create",
      path,
      name: "高风险",
      columns: ["任务", "阶段", "类型", "状态"],
      filters: [{ field: "风险", operator: "equals", value: "高" }],
    })
    const before = withView.tables.find((t) => t.table.id === id)!
    const formula = `CONCAT_WS(' / ', "阶段", "类型", "状态")`
    const preview = await file.source.previewFormula(id, {
      name: "Formula preview",
      columnName: "__agent_preview",
      formula,
      displayType: "text",
    })
    expect(preview.samples[0].value).toBe("P2 数据面 / 风险周 / 待验收")
    const result = await applyAgentChange(file.source, before, {
      action: "add_field",
      path,
      fields: [{ type: "formula", name: "摘要", formula }],
    })
    const saved = result.tables.find((t) => t.table.id === id)!
    expect(
      describeTable(saved).fields.find((f) => f.name === "摘要")
    ).toMatchObject({
      type: "formula",
      formula,
      displayType: "text",
      writable: false,
    })
    expect(() => recordFields(saved, '{"摘要":"静态值"}')).toThrow("read-only")
    const plan = planQuery(saved, { path, view: "高风险" })
    const column = plan.fields.find((f) => f.name === "摘要")!.tableColumnName
    const page = await file.source.getPage(id, 0, 20, plan.query)
    expect(page.total).toBe(6)
    const rowId = String(page.rows[0]._id)
    await file.source.updateRow(
      id,
      rowId,
      recordFields(saved, '{"状态":"完成"}')
    )
    await file.close()
    file = await openEidosLiteFileRuntime(filename)
    const current = file.initialSnapshot.tables.find((t) => t.table.id === id)!
    const read = async () => (await file.source.getPage(id, 0, 20, {})).rows
    expect((await read()).find((r) => r._id === rowId)?.[column]).toBe(
      "P2 数据面 / 风险周 / 完成"
    )
    expect(
      (await read()).filter((r) => r[column] === "P2 数据面 / 风险周 / 待验收")
    ).toHaveLength(11)
    await applyAgentChange(file.source, current, {
      action: "update_formula",
      field: "摘要",
      formula: `CONCAT_WS(' · ', "类型", "状态")`,
      path,
    })
    expect((await read()).find((r) => r._id === rowId)?.[column]).toBe(
      "风险周 · 完成"
    )
    await expect(
      applyAgentChange(file.source, current, {
        action: "update_formula",
        field: "摘要",
        formula: '"不存在"',
        path,
      })
    ).rejects.toThrow()
    expect((await read()).find((r) => r._id === rowId)?.[column]).toBe(
      "风险周 · 完成"
    )
  } finally {
    await file.close()
    await rm(root, { recursive: true, force: true })
  }
}, 30000)

it("saves a filtered high-risk view with ordered columns and runs it after reopening", async () => {
  const root = await mkdtemp(join(tmpdir(), "lite-agent-view-"))
  const path = "tasks.eidos"
  const filename = join(root, path)
  let file = await createEidosLiteFileRuntime(filename, "Tasks")
  try {
    const editor = file.source
    const first = file.initialSnapshot.tables[0]
    const created = await applyAgentChange(editor, first, {
      action: "create_table",
      path,
      name: "切片",
      fields: [
        { name: "任务", type: "text" },
        { name: "周次", type: "number" },
        { name: "风险", type: "select", options: ["高", "低"] },
        { name: "备注", type: "text" },
      ],
    })
    const table = created.tables.find((t) => t.table.name === "切片")!
    const fields = Object.fromEntries(table.fields.map((f) => [f.name, f.id]))
    expect(
      describeTable(table).fields.find((f) => f.name === "风险")?.options
    ).toEqual([
      { name: "高", color: expect.any(String) },
      { name: "低", color: expect.any(String) },
    ])
    for (let i = 12; i > 0; i--)
      await editor.insertRow(table.table.id, {
        [fields.任务]: "W" + i,
        [fields.周次]: i,
        [fields.风险]: i % 2 ? "高" : "低",
      })
    expect(() =>
      applyAgentChange(editor, table, {
        action: "create",
        name: "坏视图",
        path,
        sorts: [{ field: "不存在", direction: "desc" }],
      })
    ).toThrow()
    await applyAgentChange(editor, table, {
      action: "create",
      path,
      name: "高风险",
      filters: [{ field: "风险", operator: "equals", value: "高" }],
      sorts: [{ field: "周次", direction: "asc" }],
      columns: ["任务", "风险", "周次"],
    })
    await file.close()
    file = await openEidosLiteFileRuntime(filename)
    const saved = file.initialSnapshot.tables.find(
      (t) => t.table.id === table.table.id
    )!
    const plan = planQuery(saved, { path, view: "高风险" })
    expect(plan.fields.map((f) => f.name)).toEqual(["任务", "风险", "周次"])
    const page = await file.source.getPage(table.table.id, 1, 3, plan.query)
    const rowIds = page.rows.map((row) => String(row._id)).reverse()
    const get = (id: string) => file.source.getRow!(table.table.id, id)
    const selected = await referencedPage(
      table.table.id,
      { path, rowIds, offset: 1, limit: 1 },
      get
    )
    expect(selected.total).toBe(3)
    expect(selected.rows.map((r) => r._id)).toEqual([rowIds[1]])
    await expect(
      referencedPage(table.table.id, { path, rowIds: ["missing"] }, get)
    ).rejects.toThrow()
    await expect(
      referencedPage(table.table.id, { path, rowIds, view: "高风险" }, get)
    ).rejects.toThrow()
    expect(page.total).toBe(6)
    expect(
      page.rows.map((r) =>
        Number(r[saved.fields.find((f) => f.name === "周次")!.tableColumnName])
      )
    ).toEqual([3, 5, 7])
    const updated = await applyAgentChange(file.source, saved, {
      action: "update",
      path,
      view: "高风险",
      name: "按风险",
      filters: [],
    })
    const after = updated.tables.find((t) => t.table.id === table.table.id)!
    const all = planQuery(after, { path, view: "按风险" })
    expect(all.query.sorts).toHaveLength(1)
    expect(
      (await file.source.getPage(table.table.id, 0, 20, all.query)).total
    ).toBe(12)
    const copy = await applyAgentChange(file.source, after, {
      action: "duplicate",
      path,
      view: "按风险",
      name: "副本",
    })
    expect(
      copy.tables
        .find((t) => t.table.id === table.table.id)
        ?.views.some((v) => v.name === "副本")
    ).toBe(true)
    const board = await applyAgentChange(file.source, after, {
      action: "create",
      path,
      name: "按风险分组",
      layout: "kanban",
      groupField: "风险",
      columns: ["任务", "周次"],
    })
    const kanban = board.tables
      .find((t) => t.table.id === table.table.id)
      ?.views.find((v) => v.name === "按风险分组")
    expect(kanban?.properties?.groupField).toBe(fields.风险)
    const renamed = await applyAgentChange(file.source, after, {
      action: "rename_field",
      path,
      field: "备注",
      name: "说明",
    })
    expect(
      renamed.tables
        .find((t) => t.table.id === table.table.id)
        ?.fields.some((f) => f.name === "说明")
    ).toBe(true)
    const renamedTable = await applyAgentChange(file.source, after, {
      action: "rename_table",
      path,
      name: "计划",
    })
    expect(renamedTable.tables.some((t) => t.table.name === "计划")).toBe(true)
  } finally {
    await file.close()
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
