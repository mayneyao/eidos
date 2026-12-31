import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, expect, it } from "vitest"

import {
  createEidosLiteFileRuntime,
  openEidosLiteFileRuntime,
  type EidosLiteFileRuntime,
} from "./eidos-file-runtime"

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true })
})

it("round-trips multi-select through text without wrapping the JSON array as one label", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "eidos-multi-text-roundtrip-"))
  roots.push(root)
  const file = path.join(root, "roundtrip.eidos")
  let opened = await createEidosLiteFileRuntime(file, "Roundtrip")
  try {
    const tableId = opened.initialSnapshot.tables[0]!.table.id
    const withTags = await opened.source.addField(tableId, {
      name: "Tags",
      type: "multi-select",
    })
    const tags = withTags.tables[0]!.fields.find(
      (field) => field.name === "Tags"
    )!
    const tagsId = tags.id!

    const pair = await opened.source.insertRow(tableId, {
      [tagsId]: '["速写","出版物"]',
    })
    const comma = await opened.source.insertRow(tableId, {
      [tagsId]: '["含,逗号"]',
    })
    const empty = await opened.source.insertRow(tableId, {
      [tagsId]: "[]",
    })
    const rowIds = {
      pair: String(pair.row._id),
      comma: String(comma.row._id),
      empty: String(empty.row._id),
    }
    const readTags = async (runtime: EidosLiteFileRuntime) =>
      ({
        pair: (await runtime.source.getRow(tableId, rowIds.pair))![tagsId],
        comma: (await runtime.source.getRow(tableId, rowIds.comma))![tagsId],
        empty: (await runtime.source.getRow(tableId, rowIds.empty))![tagsId],
      }) as { pair: unknown; comma: unknown; empty: unknown }

    expect(await readTags(opened)).toEqual({
      pair: '["速写","出版物"]',
      comma: '["含,逗号"]',
      empty: "[]",
    })

    const asText = await opened.source.updateField(tableId, tagsId, {
      type: "text",
    })
    expect(
      asText.tables[0]!.fields.find((field) => field.id === tagsId)
    ).toMatchObject({ type: "text" })
    // Multi-select to Text keeps the canonical JSON bytes untouched; the
    // array must not be re-encoded as a single choice label.
    expect(await readTags(opened)).toEqual({
      pair: '["速写","出版物"]',
      comma: '["含,逗号"]',
      empty: "[]",
    })

    const backToMulti = await opened.source.updateField(tableId, tagsId, {
      type: "multi-select",
    })
    const restored = backToMulti.tables[0]!.fields.find(
      (field) => field.id === tagsId
    )!
    expect(restored).toMatchObject({ type: "multi-select" })
    expect(
      (
        (restored.property?.options as Array<{ name: string }> | undefined) ??
        []
      )
        .map((option) => option.name)
        .sort()
    ).toEqual(["出版物", "含,逗号", "速写"].sort())
    expect(await readTags(opened)).toEqual({
      pair: '["速写","出版物"]',
      comma: '["含,逗号"]',
      empty: "[]",
    })
  } finally {
    await opened.close()
  }

  opened = await openEidosLiteFileRuntime(file)
  try {
    const tableId = opened.initialSnapshot.tables[0]!.table.id
    const tags = opened.initialSnapshot.tables[0]!.fields.find(
      (field) => field.name === "Tags"
    )!
    expect(tags).toMatchObject({
      type: "multi-select",
    })
    expect(
      ((tags.property?.options as Array<{ name: string }> | undefined) ?? [])
        .map((option) => option.name)
        .sort()
    ).toEqual(["出版物", "含,逗号", "速写"].sort())
    const rows = await opened.source.getPage(tableId, 0, 100, {})
    const byLabel = new Map(
      rows.rows.map((row) => [String(row._id), row[tags.id!]])
    )
    expect([...byLabel.values()].sort()).toEqual(
      ['["含,逗号"]', '["速写","出版物"]', "[]"].sort()
    )
  } finally {
    await opened.close()
  }
})
