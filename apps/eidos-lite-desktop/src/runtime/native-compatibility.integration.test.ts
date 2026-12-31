import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

// Test-only fixture writer. Lite production sources stay guarded against the
// JavaScript runtime; the application reopens the file through Rust below.
import { createEidosFile } from "@eidos.space/eidos-file/node-sqlite"

import { openEidosLiteFileRuntime } from "./eidos-file-runtime"

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function writeHistoricalFixture() {
  const root = await mkdtemp(path.join(tmpdir(), "eidos-native-history-"))
  roots.push(root)
  const file = path.join(root, "historical.eidos")
  const legacy = createEidosFile(file, {
    title: "Historical compatibility",
    createdAt: "2024-02-28T23:59:59.999Z",
    defaultTable: {
      name: "Books",
      fields: [
        { name: "Title", type: "text", isRecordLabel: true },
        { name: "Exact integer", type: "integer" },
        { name: "Score", type: "number" },
        { name: "Due", type: "date" },
        { name: "Moment", type: "datetime" },
      ],
    },
  })
  try {
    const books = legacy.schema()[0]!
    const bookFields = legacy.listFields(books.table.id)
    const title = bookFields.find((field) => field.name === "Title")!
    const exactInteger = bookFields.find(
      (field) => field.name === "Exact integer"
    )!
    const authors = legacy.createTable({
      name: "Authors",
      fields: [{ name: "Name", type: "text", isRecordLabel: true }],
    })
    const authorName = legacy
      .listFields(authors.id)
      .find((field) => field.name === "Name")!
    const ada = legacy.insertRow(authors.id, { Name: "Ada" })
    const grace = legacy.insertRow(authors.id, { Name: "Grace" })
    const author = legacy.addField(books.table.id, {
      name: "Author",
      type: "relation",
      property: {
        targetTableId: authors.id,
        direction: "forward",
        cardinality: "many",
        onDelete: "detach",
      },
    })
    const authorNameLookup = legacy.addField(books.table.id, {
      name: "Author name",
      type: "lookup",
      property: {
        relationField: author.id!,
        targetField: authorName.id!,
        aggregate: "first",
        displayType: "text",
      },
    })
    legacy.addField(authors.id, {
      name: "Books",
      type: "relation",
      property: {
        targetTableId: books.table.id,
        direction: "inverse",
        sourceFieldId: author.id!,
      },
    })
    const exactCopy = legacy.addField(books.table.id, {
      name: "Exact copy",
      type: "formula",
      property: {
        formula: '"Exact integer"',
        displayType: "integer",
      },
    })
    const doubled = legacy.addField(books.table.id, {
      name: "Doubled",
      type: "formula",
      property: {
        formula: '"Score" * 2',
        displayType: "number",
      },
    })
    const nextDay = legacy.addField(books.table.id, {
      name: "Next day",
      type: "formula",
      property: {
        formula: `DATE("Due", '+1 day')`,
        displayType: "date",
      },
    })
    const nextMoment = legacy.addField(books.table.id, {
      name: "Next moment",
      type: "formula",
      property: {
        formula: `DATETIME("Moment", '+1 hour')`,
        displayType: "datetime",
      },
    })

    const insertBook = (
      titleValue: string,
      integerValue: bigint,
      scoreValue: number,
      dueValue: string,
      momentValue: string,
      authorId: string
    ) => {
      const row = legacy.insertRow(books.table.id, {
        Title: titleValue,
        "Exact integer": integerValue,
        Score: scoreValue,
        Due: dueValue,
        Moment: momentValue,
        Author: JSON.stringify([authorId]),
      })
      return String(row._id)
    }

    const rowIds = {
      low: insertBook(
        "Low",
        -9_223_372_036_854_775_808n,
        Number.MIN_VALUE,
        "0001-01-01",
        "0001-01-01T00:00:00.000Z",
        String(ada._id)
      ),
      two53: insertBook(
        "Two53",
        9_007_199_254_740_992n,
        0.30000000000000004,
        "2024-02-28",
        "2024-02-28T23:59:59.999Z",
        String(grace._id)
      ),
      two53Plus: insertBook(
        "Two53Plus",
        9_007_199_254_740_993n,
        1.0000000000000002,
        "2024-02-29",
        "1970-01-01T00:00:00.000Z",
        String(ada._id)
      ),
      high: insertBook(
        "High",
        9_223_372_036_854_775_807n,
        1.25,
        "9999-12-31",
        "9999-12-31T23:59:59.999Z",
        String(grace._id)
      ),
    }

    const view = legacy.listViews(books.table.id)[0]!
    const fieldWidths = {
      [title.id!]: 0.75,
      [exactInteger.id!]: 420,
    }
    legacy.updateView(view.id, {
      properties: {
        fieldWidths,
        rowDensity: "compact",
        "legacy.extension": { keep: ["width", 1] },
      },
      hiddenFields: [nextMoment.id!],
    })
    expect(legacy.validate({ level: "full" })).toMatchObject({
      valid: true,
      errors: [],
    })
    const revision = BigInt(legacy.info().revision)
    return {
      file,
      revision,
      tableIds: { books: books.table.id, authors: authors.id },
      fieldIds: {
        title: title.id!,
        exactInteger: exactInteger.id!,
        score: bookFields.find((field) => field.name === "Score")!.id!,
        due: bookFields.find((field) => field.name === "Due")!.id!,
        moment: bookFields.find((field) => field.name === "Moment")!.id!,
        author: author.id!,
        authorNameLookup: authorNameLookup.id!,
        exactCopy: exactCopy.id!,
        doubled: doubled.id!,
        nextDay: nextDay.id!,
        nextMoment: nextMoment.id!,
      },
      rowIds,
      legacyMoments: new Map(
        legacy
          .queryRows(books.table.id, { fields: [nextMoment.id!] })
          .rows.map((row) => [row.id, row.fields[nextMoment.id!]])
      ),
      authorIds: { ada: String(ada._id), grace: String(grace._id) },
      fieldWidths,
    }
  } finally {
    legacy.close()
  }
}

describe("Lite native historical file compatibility", () => {
  it("reads legacy precision, dates, relations, formulas, and view widths through Rust", async () => {
    const fixture = await writeHistoricalFixture()
    const opened = await openEidosLiteFileRuntime(fixture.file, {
      readOnly: true,
    })
    try {
      const context = { requestId: "historical-negotiate" }
      const negotiated = await opened.source.runtime.negotiate(
        { protocol: "eidos-runtime", versions: ["1.0"] },
        context
      )
      expect(Reflect.get(negotiated.capabilities, "backend")).toBe("rust")
      expect(BigInt(opened.initialSnapshot.metadata.revision!)).toBe(
        fixture.revision
      )

      const books = opened.initialSnapshot.tables.find(
        (table) => table.table.name === "Books"
      )!
      const authors = opened.initialSnapshot.tables.find(
        (table) => table.table.name === "Authors"
      )!
      expect(books).toBeDefined()
      expect(authors).toBeDefined()
      const bookFields = new Map(
        books.fields
          .filter((field) => field.id)
          .map((field) => [field.name, field])
      )
      expect(bookFields.get("Author")).toMatchObject({
        type: "relation",
        valueKind: "relation",
        property: {
          direction: "forward",
          targetTableId: fixture.tableIds.authors,
          cardinality: "many",
          onDelete: "detach",
        },
      })
      expect(bookFields.get("Author name")).toMatchObject({
        type: "lookup",
        valueKind: "derived",
        property: {
          relationField: fixture.fieldIds.author,
          targetField: authors.fields.find((field) => field.name === "Name")!
            .id,
          aggregate: "first",
        },
      })
      expect(bookFields.get("Exact copy")).toMatchObject({
        type: "formula",
        property: {
          formula: '"Exact integer"',
          displayType: "integer",
        },
      })
      expect(
        authors.fields.find((field) => field.name === "Books")
      ).toMatchObject({
        type: "relation",
        property: {
          direction: "inverse",
          targetTableId: fixture.tableIds.books,
          sourceFieldId: fixture.fieldIds.author,
        },
      })

      const view = books.views.find((candidate) => candidate.name === "Grid")!
      expect(view.properties).toMatchObject({
        fieldWidths: fixture.fieldWidths,
        rowDensity: "compact",
        "legacy.extension": { keep: ["width", 1] },
      })
      expect(view.hiddenFields).toEqual([fixture.fieldIds.nextMoment])

      const fields = [
        fixture.fieldIds.title,
        fixture.fieldIds.exactInteger,
        fixture.fieldIds.score,
        fixture.fieldIds.due,
        fixture.fieldIds.moment,
        fixture.fieldIds.author,
        fixture.fieldIds.authorNameLookup,
        fixture.fieldIds.exactCopy,
        fixture.fieldIds.doubled,
        fixture.fieldIds.nextDay,
        fixture.fieldIds.nextMoment,
      ]
      const page = await opened.source.runtime.queryRows(
        {
          tableId: fixture.tableIds.books,
          query: {
            sort: [
              {
                fieldId: fixture.fieldIds.exactInteger,
                direction: "desc",
              },
            ],
          },
          projection: {
            fields,
            resolveRelations: [fixture.fieldIds.author],
          },
          limit: 10,
        },
        { requestId: "historical-rows" }
      )
      const rows = new Map(
        page.rows.map((row) => {
          const values = Object.fromEntries(
            page.columns.map((column, index) => [
              column.fieldId,
              row.values[index],
            ])
          )
          return [String(values[fixture.fieldIds.title]), { row, values }]
        })
      )
      expect([...rows.keys()]).toEqual(["High", "Two53Plus", "Two53", "Low"])
      expect(rows.get("Low")!.values).toMatchObject({
        [fixture.fieldIds.exactInteger]: "-9223372036854775808",
        [fixture.fieldIds.score]: Number.MIN_VALUE,
        [fixture.fieldIds.due]: "0001-01-01",
        [fixture.fieldIds.moment]: "0001-01-01T00:00:00.000Z",
        [fixture.fieldIds.author]: [fixture.authorIds.ada],
        [fixture.fieldIds.authorNameLookup]: "Ada",
        [fixture.fieldIds.exactCopy]: "-9223372036854775808",
        [fixture.fieldIds.doubled]: Number.MIN_VALUE * 2,
        [fixture.fieldIds.nextDay]: "0001-01-02",
        [fixture.fieldIds.nextMoment]: fixture.legacyMoments.get(
          fixture.rowIds.low
        ),
      })
      expect(rows.get("Two53")!.values).toMatchObject({
        [fixture.fieldIds.exactInteger]: "9007199254740992",
        [fixture.fieldIds.score]: 0.30000000000000004,
        [fixture.fieldIds.due]: "2024-02-28",
        [fixture.fieldIds.moment]: "2024-02-28T23:59:59.999Z",
        [fixture.fieldIds.author]: [fixture.authorIds.grace],
        [fixture.fieldIds.authorNameLookup]: "Grace",
        [fixture.fieldIds.exactCopy]: "9007199254740992",
        [fixture.fieldIds.doubled]: 0.6000000000000001,
        [fixture.fieldIds.nextDay]: "2024-02-29",
        [fixture.fieldIds.nextMoment]: fixture.legacyMoments.get(
          fixture.rowIds.two53
        ),
      })
      expect(rows.get("Two53Plus")!.values).toMatchObject({
        [fixture.fieldIds.exactInteger]: "9007199254740993",
        [fixture.fieldIds.score]: 1.0000000000000002,
        [fixture.fieldIds.due]: "2024-02-29",
        [fixture.fieldIds.moment]: "1970-01-01T00:00:00.000Z",
        [fixture.fieldIds.author]: [fixture.authorIds.ada],
        [fixture.fieldIds.authorNameLookup]: "Ada",
        [fixture.fieldIds.exactCopy]: "9007199254740993",
        [fixture.fieldIds.doubled]: 2.0000000000000004,
        [fixture.fieldIds.nextDay]: "2024-03-01",
        [fixture.fieldIds.nextMoment]: fixture.legacyMoments.get(
          fixture.rowIds.two53Plus
        ),
      })
      expect(rows.get("High")!.values).toMatchObject({
        [fixture.fieldIds.exactInteger]: "9223372036854775807",
        [fixture.fieldIds.score]: 1.25,
        [fixture.fieldIds.due]: "9999-12-31",
        [fixture.fieldIds.moment]: "9999-12-31T23:59:59.999Z",
        [fixture.fieldIds.author]: [fixture.authorIds.grace],
        [fixture.fieldIds.authorNameLookup]: "Grace",
        [fixture.fieldIds.exactCopy]: "9223372036854775807",
        [fixture.fieldIds.doubled]: 2.5,
        [fixture.fieldIds.nextDay]: null,
        [fixture.fieldIds.nextMoment]: null,
      })

      const crossDayMoment = fixture.legacyMoments.get(fixture.rowIds.two53)
      expect(crossDayMoment).toEqual(expect.any(String))
      expect(fixture.legacyMoments.get(fixture.rowIds.high)).toBeNull()
      if (typeof crossDayMoment !== "string") {
        throw new Error("Expected a non-null legacy cross-day moment")
      }
      expect(crossDayMoment.slice(0, 10)).toBe("2024-02-29")

      const nextMomentFields = [
        fixture.fieldIds.title,
        fixture.fieldIds.nextMoment,
      ]
      const readNextMoments = (
        result: Awaited<ReturnType<typeof opened.source.runtime.queryRows>>
      ) =>
        result.rows.map((row) => {
          const values = Object.fromEntries(
            result.columns.map((column, index) => [
              column.fieldId,
              row.values[index],
            ])
          )
          return [
            String(values[fixture.fieldIds.title]),
            values[fixture.fieldIds.nextMoment],
          ] as const
        })

      const filteredMoments = await opened.source.runtime.queryRows(
        {
          tableId: fixture.tableIds.books,
          query: {
            filter: {
              op: "eq",
              fieldId: fixture.fieldIds.nextMoment,
              value: crossDayMoment,
            },
          },
          projection: { fields: nextMomentFields, resolveRelations: [] },
          limit: 10,
        },
        { requestId: "historical-next-moment-eq" }
      )
      expect(readNextMoments(filteredMoments)).toEqual([
        ["Two53", crossDayMoment],
      ])

      const sortedMoments = await opened.source.runtime.queryRows(
        {
          tableId: fixture.tableIds.books,
          query: {
            sort: [
              {
                fieldId: fixture.fieldIds.nextMoment,
                direction: "asc",
              },
            ],
          },
          projection: { fields: nextMomentFields, resolveRelations: [] },
          limit: 10,
        },
        { requestId: "historical-next-moment-sort" }
      )
      expect(readNextMoments(sortedMoments)).toEqual([
        ["Low", fixture.legacyMoments.get(fixture.rowIds.low)],
        ["Two53Plus", fixture.legacyMoments.get(fixture.rowIds.two53Plus)],
        ["Two53", crossDayMoment],
        ["High", fixture.legacyMoments.get(fixture.rowIds.high)],
      ])

      const relationColumn = page.columns.findIndex(
        (column) => column.fieldId === fixture.fieldIds.author
      )
      const resolved = rows
        .get("Two53")!
        .row.resolvedRelations?.find(
          (relation) => relation.column === relationColumn
        )
      expect(resolved?.items).toEqual([
        expect.objectContaining({
          id: fixture.authorIds.grace,
          state: "resolved",
          label: "Grace",
        }),
      ])

      const editorPage = await opened.source.getPage(
        fixture.tableIds.books,
        0,
        10,
        {
          sorts: [
            {
              field: fixture.fieldIds.exactInteger,
              direction: "desc",
            },
          ],
        }
      )
      const editorRows = new Map(
        editorPage.rows.map((row) => [String(row[fixture.fieldIds.title]), row])
      )
      expect([...editorRows.keys()]).toEqual([
        "High",
        "Two53Plus",
        "Two53",
        "Low",
      ])
      expect(editorRows.get("Low")).toMatchObject({
        [fixture.fieldIds.exactInteger]: "-9223372036854775808",
        [fixture.fieldIds.exactCopy]: "-9223372036854775808",
        [fixture.fieldIds.author]: JSON.stringify([fixture.authorIds.ada]),
        [`${fixture.fieldIds.author}__display`]: JSON.stringify([
          { id: fixture.authorIds.ada, title: "Ada" },
        ]),
      })
      expect(editorRows.get("Two53Plus")).toMatchObject({
        [fixture.fieldIds.exactInteger]: "9007199254740993",
        [fixture.fieldIds.exactCopy]: "9007199254740993",
      })
    } finally {
      await opened.close()
    }
  })
})
