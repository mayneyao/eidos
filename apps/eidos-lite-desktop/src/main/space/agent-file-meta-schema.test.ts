import type { EidosFileFieldInfo } from "@eidos.space/eidos-file"
import { describe, expect, it } from "vitest"
import {
  agentFileMetaSchema,
  planAgentFileMetaPatch,
} from "./agent-file-meta-schema"

function field(
  overrides: Partial<EidosFileFieldInfo> & { name: string }
): EidosFileFieldInfo {
  return {
    id: `id-${overrides.name}`,
    tableId: "table-1",
    tableName: "files",
    tableColumnName: overrides.name,
    physicalName: overrides.name,
    type: "text",
    nullable: true,
    property: null,
    settings: {},
    storageCodec: "scalar",
    valueKind: "source",
    isHidden: false,
    isDerived: false,
    sourceTableColumnName: null,
    dependsOn: null,
    ...overrides,
  } as EidosFileFieldInfo
}

const fields = [
  field({ name: "title", type: "text" }),
  field({
    name: "评分",
    type: "rating",
    settings: { vtabStorageKey: "rating", max: 5 },
  }),
  field({
    name: "tags",
    type: "multi-select",
    nullable: false,
    property: {
      options: [
        { name: "work", color: "blue" },
        { name: "home", color: "green" },
      ],
    },
  }),
  field({
    name: "status",
    type: "select",
    settings: {
      options: [
        { name: "todo", color: "blue" },
        { name: "done", color: "green" },
      ],
    },
  }),
  field({ name: "pinned", type: "checkbox", nullable: false }),
  field({ name: "count", type: "integer" }),
  field({ name: "score", type: "number" }),
  field({
    name: "locked",
    type: "text",
    settings: { isSystem: true, readOnly: true },
  }),
  field({ name: "secret", type: "text", isHidden: true }),
  field({ name: "formula", type: "formula", valueKind: "derived" }),
  field({ name: "path", type: "text", valueKind: "system" }),
  field({ name: "ro", type: "text", writable: false }),
]

describe("agentFileMetaSchema", () => {
  it("exposes configured writable fields by storage key and filters hidden/system/derived", () => {
    const schema = agentFileMetaSchema(fields)
    expect(schema.configured).toBe(true)
    expect(schema.fields.map((f) => f.key)).toEqual([
      "title",
      "rating",
      "tags",
      "status",
      "pinned",
      "count",
      "score",
      "ro",
    ])
    expect(schema.fields.find((f) => f.key === "rating")).toMatchObject({
      name: "评分",
      type: "rating",
      writable: true,
      max: 5,
    })
    expect(schema.fields.find((f) => f.key === "tags")).toMatchObject({
      type: "multi-select",
      options: ["work", "home"],
    })
    expect(
      schema.fields.find((f) => f.key === "tags")?.nullable
    ).toBeUndefined()
    expect(schema.fields.find((f) => f.key === "status")).toMatchObject({
      type: "select",
      options: ["todo", "done"],
      nullable: true,
    })
    expect(schema.fields.find((f) => f.key === "ro")?.writable).toBe(false)
  })
})

describe("planAgentFileMetaPatch", () => {
  it("converts valid values to canonical row updates", () => {
    const plan = planAgentFileMetaPatch(fields, {
      set: {
        title: "hello",
        rating: 4,
        tags: ["work", "home"],
        status: "done",
        pinned: true,
        count: 3,
        score: 1.5,
      },
      remove: [],
    })
    expect(plan.updates).toEqual([
      { fieldId: "id-title", value: "hello" },
      { fieldId: "id-评分", value: 4 },
      { fieldId: "id-tags", value: '["work","home"]' },
      { fieldId: "id-status", value: "done" },
      { fieldId: "id-pinned", value: 1 },
      { fieldId: "id-count", value: 3 },
      { fieldId: "id-score", value: 1.5 },
    ])
    expect(plan.removes).toEqual([])
  })

  it("plans removes only for nullable fields and accepts null sets there", () => {
    const plan = planAgentFileMetaPatch(fields, {
      set: { title: null },
      remove: ["status"],
    })
    expect(plan.updates).toEqual([{ fieldId: "id-title", value: null }])
    expect(plan.removes).toEqual(["id-status"])
    expect(() =>
      planAgentFileMetaPatch(fields, { remove: ["pinned"] })
    ).toThrow(/not nullable|empty/)
    expect(() =>
      planAgentFileMetaPatch(fields, { set: { pinned: null } })
    ).toThrow(/not nullable/)
  })

  it("rejects unknown, unwritable and ill-typed values without a partial plan", () => {
    const invalid: Array<Parameters<typeof planAgentFileMetaPatch>[1]> = [
      {},
      { set: {} },
      { set: { unknown: 1 } },
      { set: { 评分: 4 } },
      { set: { ro: "x" } },
      { set: { locked: "x" } },
      { set: { secret: "x" } },
      { set: { rating: 6 } },
      { set: { rating: 2.5 } },
      { set: { rating: "4" } },
      { set: { tags: ["nope"] } },
      { set: { tags: "work" } },
      { set: { tags: [1] } },
      { set: { status: "doing" } },
      { set: { status: 1 } },
      { set: { pinned: 1 } },
      { set: { pinned: "yes" } },
      { set: { count: 1.5 } },
      { set: { score: Number.NaN } },
      { set: { title: 42 } },
      { remove: ["missing"] },
    ]
    for (const patch of invalid) {
      expect(() => planAgentFileMetaPatch(fields, patch)).toThrow(
        /INVALID_REQUEST/
      )
    }
  })
})
