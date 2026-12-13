import fs from "node:fs"
import path from "node:path"
import { tmpdir } from "node:os"
import { execFileSync } from "node:child_process"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  decodeEidosFileValues,
  EidosFileRuntime,
  ConnectionPortEidosFileConnection,
} from "@eidos.space/eidos-file"
import { NodeSqliteConnectionPort } from "@eidos.space/eidos-file/node-sqlite"
import { createFsMetaEidosFile } from "./fs-meta-file"
import { scanFilesCatalog } from "./files-catalog-index"
import { openEidosLiteFileRuntime } from "./eidos-file-runtime"
import { resolveVTabExtensionPath } from "./vtab-resolver"
import { SpaceMetadataConnectionPort } from "./space-metadata-connection"
import { resolveEidosFileAttachment } from "../main/space/eidos-file-attachments"
import { createEidosLiteFileRuntime } from "./eidos-file-runtime"
import {
  fileMetadataScopedView,
  fileMetadataRowPath,
} from "../renderer/file-metadata-actions"
import {
  eidosFileViewRowQuery,
  eidosFileRecordCardPageProjection,
  createEidosFileRecordCardLayout,
} from "@eidos.space/eidos-file-ui"

describe("Eidos Lite fs_meta Virtual Table Integration", () => {
  const roots: string[] = []
  const runtimes: Awaited<ReturnType<typeof openEidosLiteFileRuntime>>[] = []
  it.each(["rust", "js"])(
    "reads standalone directory rows without rebasing local attachments (%s)",
    async (backend) => {
      vi.stubEnv("EIDOS_LITE_RUNTIME_BACKEND", backend)
      try {
        const root = fs.realpathSync(
          fs.mkdtempSync(path.join(tmpdir(), "lite-fs-local-"))
        )
        roots.push(root)
        fs.mkdirSync(path.join(root, "folder"))
        fs.writeFileSync(path.join(root, "proof.txt"), "proof")
        const file = path.join(root, "files.eidos")
        createFsMetaEidosFile(file)
        const runtime = await openEidosLiteFileRuntime(file, { readOnly: true })
        runtimes.push(runtime)
        const { table, fields } = runtime.initialSnapshot.tables[0]!
        const column = fields.find(
          (field) => field.name === "file"
        )!.tableColumnName
        const page = await runtime.source.getPage(table.id, 0, 100, {})
        const files = (id: string) =>
          decodeEidosFileValues(
            page.rows.find((row) => row._id === id)?.[column] as string
          )
        expect(files("folder")).toEqual([])
        expect(files("proof.txt")).toMatchObject([{ uri: "proof.txt" }])
      } finally {
        vi.unstubAllEnvs()
      }
    }
  )
  it("upgrades an existing catalog and reconciles named paths without admitting external changes", async () => {
    const root = fs.mkdtempSync(path.join(tmpdir(), "files-index-upgrade-"))
    roots.push(root)
    fs.mkdirSync(path.join(root, ".eidos"))
    fs.writeFileSync(path.join(root, "first.txt"), "")
    const file = path.join(root, ".eidos/files.eidos")
    createFsMetaEidosFile(file, { root: "..", ignore: [".eidos"] })
    const db = new DatabaseSync(file, { allowExtension: true })
    try {
      db.loadExtension(resolveVTabExtensionPath("fs_meta")!)
      const declaration = String(
        db.prepare("SELECT sql FROM sqlite_schema WHERE name='files'").get()!
          .sql
      )
      const legacy = declaration.replace(", index='cached'", "")
      expect(legacy).not.toBe(declaration)
      db.exec(`DROP TABLE files; ${legacy}`)
      const views = db.prepare("SELECT * FROM eidos__views ORDER BY id").all()
      const runtime = await openEidosLiteFileRuntime(file)
      runtimes.push(runtime)
      expect(
        db.prepare("SELECT * FROM eidos__views ORDER BY id").all()
      ).toEqual(views)
      expect(
        db.prepare("SELECT sql FROM sqlite_schema WHERE name='files'").get()!
          .sql
      ).toContain("index='cached'")
      const list = () =>
        db
          .prepare("SELECT id FROM files ORDER BY id")
          .all()
          .map((row) => row.id)
      expect(list()).toEqual(["first.txt"])
      fs.renameSync(path.join(root, "first.txt"), path.join(root, "second.txt"))
      const outside = fs.mkdtempSync(
        path.join(tmpdir(), "files-index-outside-")
      )
      roots.push(outside)
      fs.writeFileSync(path.join(outside, "finder.txt"), "moved from outside")
      fs.renameSync(
        path.join(outside, "finder.txt"),
        path.join(root, "finder.txt")
      )
      const { table, fields } = runtime.initialSnapshot.tables[0]!
      const pathField = fields.find((field) => field.name === "path")!
      // File properties uses a live row lookup even while the list is stale.
      expect(await runtime.source.getRow(table.id, "finder.txt")).toMatchObject(
        {
          _id: "finder.txt",
          [pathField.tableColumnName]: "finder.txt",
        }
      )
      // Match the private utility boundary: the SDK and the extension ship
      // separate SQLite engines and must coordinate through OS file locks.
      const refresh = (paths?: string[]) =>
        execFileSync(
          process.execPath,
          [
            "--import",
            "tsx",
            "--input-type=module",
            "-e",
            `import {scanFilesCatalog} from './src/runtime/files-catalog-index.ts';
          scanFilesCatalog(process.argv[1], JSON.parse(process.argv[2]) ?? undefined)`,
            root,
            JSON.stringify(paths ?? null),
          ],
          {
            cwd: new URL("../../", import.meta.url),
            env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          }
        )
      refresh(["first.txt", "second.txt"])
      expect(list()).toEqual(["second.txt"])
      db.prepare("UPDATE files SET rating=5, tags=? WHERE id='second.txt'").run(
        '["urgent"]'
      )
      expect(
        db
          .prepare("SELECT id FROM files WHERE rating='5' AND tags LIKE ?")
          .all('%"urgent"%')
      ).toEqual([{ id: "second.txt" }])
      refresh()
      expect(list()).toEqual(["finder.txt", "second.txt"])
    } finally {
      db.close()
    }
  })
  it.each(["new", "existing", "preview placement"])(
    "uses the native directory flag for filtering in the %s Space catalog",
    async (catalog) => {
      const root = fs.mkdtempSync(path.join(tmpdir(), "eidos-is-dir-"))
      roots.push(root)
      fs.mkdirSync(path.join(root, ".eidos"))
      fs.mkdirSync(path.join(root, "Folder"))
      fs.mkdirSync(path.join(root, "Folder.with.dot"))
      fs.writeFileSync(path.join(root, "README"), "no extension")
      fs.writeFileSync(path.join(root, "empty.txt"), "")
      const file = path.join(root, ".eidos/files.eidos")
      createFsMetaEidosFile(file, { root: "..", ignore: [".eidos"] })
      if (catalog !== "new") {
        const database = new DatabaseSync(file)
        try {
          database
            .prepare(
              catalog === "existing"
                ? "DELETE FROM eidos__fields WHERE name = 'is_dir'"
                : "UPDATE eidos__fields SET position = -1 WHERE name = 'is_dir'"
            )
            .run()
        } finally {
          database.close()
        }
      }
      const before = await openEidosLiteFileRuntime(file, { readOnly: true })
      runtimes.push(before)
      const { metadata } = before.initialSnapshot
      const previousTable = before.initialSnapshot.tables[0]!
      if (catalog === "existing") {
        expect(previousTable.fields.map((field) => field.name)).not.toContain(
          "is_dir"
        )
      }
      await before.close()

      const runtime = await openEidosLiteFileRuntime(file)
      runtimes.push(runtime)
      const { table, fields, views } = runtime.initialSnapshot.tables[0]!
      const directory = fields.find((field) => field.name === "is_dir")
      expect(directory).toMatchObject({
        type: "checkbox",
        nullable: false,
        writable: false,
        settings: { isSystem: true },
      })
      if (catalog === "preview placement") {
        expect(directory!.id).toBe(
          previousTable.fields.find((field) => field.name === "is_dir")!.id
        )
      }
      const visibleFields = fields
        .filter((field) => !field.isHidden && field.valueKind !== "system")
        .map((field) => field.name)
      if (catalog === "new") {
        expect(visibleFields.slice(0, 4)).toEqual([
          "name",
          "path",
          "is_dir",
          "extension",
        ])
      } else {
        const previousOrder = previousTable.fields
          .filter(
            (field) =>
              !field.isHidden &&
              field.valueKind !== "system" &&
              field.name !== "is_dir"
          )
          .map((field) => field.name)
        expect(visibleFields).toEqual([...previousOrder, "is_dir"])
      }
      expect(views).toEqual(previousTable.views)
      expect(runtime.initialSnapshot.metadata.revision).toBe(
        BigInt(metadata.revision!) + (catalog === "new" ? 0n : 1n)
      )
      const query = async (isDirectory: boolean) => {
        const page = await runtime.source.getPage(table.id, 0, 10, {
          filter: {
            type: "group",
            conjunction: "and",
            children: [
              {
                type: "rule",
                field: directory!.id!,
                operator: "equals",
                value: isDirectory,
              },
            ],
          },
        })
        return page.rows.map((row) => [row._id, row[directory!.id!]]).sort()
      }
      expect(await query(true)).toEqual([
        ["Folder", true],
        ["Folder.with.dot", true],
      ])
      expect(await query(false)).toEqual([
        ["README", false],
        ["empty.txt", false],
      ])
      await expect(
        runtime.source.updateRow(table.id, "README", {
          [directory!.id!]: true,
        })
      ).rejects.toThrow()
      const revision = runtime.initialSnapshot.metadata.revision
      await runtime.close()

      for (const readOnly of [false, true]) {
        const reopened = await openEidosLiteFileRuntime(file, { readOnly })
        runtimes.push(reopened)
        expect(reopened.initialSnapshot.metadata.revision).toBe(revision)
        expect(
          reopened.initialSnapshot.tables[0]!.fields.find(
            (field) => field.name === "is_dir"
          )?.id
        ).toBe(directory!.id)
        await reopened.close()
      }
    }
  )

  it("keeps native system ordering available on a physically read-only metadata catalog", async () => {
    const root = fs.mkdtempSync(
      path.join(tmpdir(), "eidos-readonly-meta-order-")
    )
    roots.push(root)
    fs.mkdirSync(path.join(root, ".eidos"))
    fs.writeFileSync(path.join(root, "proof.txt"), "unchanged")
    const filePath = path.join(root, ".eidos/files.eidos")
    createFsMetaEidosFile(filePath, { root: ".." })
    const database = new DatabaseSync(filePath, {
      readOnly: true,
      allowExtension: true,
    })
    database.loadExtension(resolveVTabExtensionPath("fs_meta")!)
    database.enableLoadExtension(false)
    const connection = new SpaceMetadataConnectionPort(database, true)
    try {
      const plan = database
        .prepare(
          'EXPLAIN QUERY PLAN SELECT * FROM files ORDER BY "_created_at" DESC NULLS LAST, "_id" ASC LIMIT 100 OFFSET 0'
        )
        .all()
      expect(plan.map((row) => row.detail).join(" ")).not.toContain(
        "TEMP B-TREE"
      )
      expect(
        connection.get(
          'SELECT _id FROM files ORDER BY "_created_at" DESC NULLS LAST, "_id" ASC LIMIT 1'
        ).row
      ).toEqual([{ tag: "text", value: "proof.txt" }])
      expect(() =>
        connection.run("UPDATE files SET rating=1 WHERE _id='proof.txt'")
      ).toThrowError(expect.objectContaining({ code: "read-only" }))
      expect(
        connection.get("SELECT rating FROM files WHERE _id='proof.txt'").row
      ).toEqual([{ tag: "null" }])
    } finally {
      connection.close()
    }
    const runtime = await openEidosLiteFileRuntime(filePath, { readOnly: true })
    runtimes.push(runtime)
    const table = runtime.initialSnapshot.tables[0]!
    expect(
      (await runtime.source.getPage(table.table.id, 0, 100, {})).rows.map(
        (row) => row._id
      )
    ).toEqual(["proof.txt"])
    expect(fs.readFileSync(path.join(root, "proof.txt"), "utf8")).toBe(
      "unchanged"
    )
  })
  it("preserves PDF, video and image File covers when the Gallery hides its fields", async () => {
    const root = fs.mkdtempSync(path.join(tmpdir(), "eidos-gallery-covers-"))
    roots.push(root)
    fs.mkdirSync(path.join(root, ".eidos"))
    for (const name of ["document.pdf", "clip.mp4", "photo.jpg"])
      fs.writeFileSync(path.join(root, name), "fixture")
    const runtime = await createEidosLiteFileRuntime(
      path.join(root, ".eidos/files.eidos"),
      "Files",
      { template: "files-index" }
    )
    runtimes.push(runtime)
    const initial = runtime.initialSnapshot.tables[0]!
    const file = initial.fields.find((field) => field.type === "file")!
    const gallery = initial.views.find((view) => view.type === "gallery")!
    expect(gallery.properties?.coverFit).toBe("contain")
    const updated = await runtime.source.updateView(gallery.id, {
      properties: { ...gallery.properties, cardDisplay: "cover-only" },
      hiddenFields: initial.fields.map((field) => field.id!),
    })
    const table = updated.tables[0]!
    const view = table.views.find((view) => view.id === gallery.id)!
    expect(
      createEidosFileRecordCardLayout(table.fields, view).coverField?.id
    ).toBe(file.id)
    const page = await runtime.source.getPage(
      table.table.id,
      0,
      20,
      {},
      undefined,
      undefined,
      eidosFileRecordCardPageProjection(table.fields, view)
    )
    expect(
      page.rows
        .map(
          (row) => decodeEidosFileValues(row[file.id!] as string)[0]!.mediaType
        )
        .sort()
    ).toEqual(["application/pdf", "image/jpeg", "video/mp4"])
  })

  it.each(["js", "rust"])(
    "shares one live source scan across Calendar pages, with exact totals and reusable cursors (%s)",
    async (backend) => {
      vi.stubEnv("EIDOS_LITE_RUNTIME_BACKEND", backend)
      const root = fs.mkdtempSync(path.join(tmpdir(), "eidos-calendar-batch-"))
      roots.push(root)
      fs.mkdirSync(path.join(root, ".eidos"))
      for (let index = 0; index < 120; index++) {
        const file = path.join(root, `${String(index).padStart(3, "0")}.txt`)
        fs.writeFileSync(file, "proof")
        fs.utimesSync(
          file,
          new Date(),
          new Date(Date.UTC(2026, 9, 1 + (index % 28), 12))
        )
      }
      const runtime = await createEidosLiteFileRuntime(
        path.join(root, ".eidos/files.eidos"),
        "Files",
        { template: "files-index" }
      )
      runtimes.push(runtime)
      const { table, fields } = runtime.initialSnapshot.tables[0]!
      const modified = fields.find((field) => field.name === "_updated_at")!
      const name = fields.find((field) => field.name === "name")!
      const queries = Array.from({ length: 42 }, (_, index) => ({
        filter: {
          type: "group" as const,
          conjunction: "and" as const,
          children: [
            {
              type: "rule" as const,
              field: modified.id!,
              operator: "greater-than-or-equal" as const,
              value: new Date(Date.UTC(2026, 8, 28 + index)).toISOString(),
            },
            {
              type: "rule" as const,
              field: modified.id!,
              operator: "less-than" as const,
              value: new Date(Date.UTC(2026, 8, 29 + index)).toISOString(),
            },
          ],
        },
        sorts: [{ field: name.id!, direction: "desc" as const }],
      }))
      const projection = {
        columns: [name.id!, modified.id!],
        includeRecordLabel: true,
      }
      const querySpy = vi.spyOn(NodeSqliteConnectionPort.prototype, "query")
      try {
        const pages = await runtime.source.getPages(
          table.id,
          queries,
          3,
          projection
        )
        expect(pages).toHaveLength(42)
        expect(pages!.reduce((total, page) => total + page.total, 0)).toBe(120)
        expect(
          querySpy.mock.calls.filter(([sql]) =>
            sql.includes("WITH logical AS MATERIALIZED")
          )
        ).toHaveLength(backend === "js" ? 1 : 0)
        const dayIndex = 3 // October 1, including five files.
        const page = pages![dayIndex]!
        expect(page.total).toBe(5)
        expect(page.rows.map((row) => row[name.id!])).toEqual([
          "112.txt",
          "084.txt",
          "056.txt",
        ])
        expect(page.nextCursor).toBeTruthy()
        const remaining = await runtime.source.getPage(
          table.id,
          0,
          3,
          queries[dayIndex]!,
          page.total,
          page.nextCursor,
          projection
        )
        expect(remaining.rows.map((row) => row[name.id!])).toEqual([
          "028.txt",
          "000.txt",
        ])
        expect(remaining.nextCursor).toBeUndefined()
        // Cached queries retain the last scan until the Files refresh completes.
        const added = path.join(root, "new.txt")
        fs.writeFileSync(added, "new")
        fs.utimesSync(added, new Date(), new Date("2026-10-01T12:00:00Z"))
        expect(
          (await runtime.source.getPages(table.id, queries, 3, projection))![
            dayIndex
          ]!.total
        ).toBe(5)
        scanFilesCatalog(root)
        const refreshed = await runtime.source.getPages(
          table.id,
          queries,
          3,
          projection
        )
        expect(refreshed![dayIndex]!.total).toBe(6)
        expect(refreshed![dayIndex]!.rows[0]![name.id!]).toBe("new.txt")
      } finally {
        querySpy.mockRestore()
        vi.unstubAllEnvs()
      }
    }
  )

  it("creates, updates, queries and reopens Calendar views on the file catalog", async () => {
    const root = fs.mkdtempSync(path.join(tmpdir(), "eidos-files-calendar-"))
    roots.push(root)
    fs.mkdirSync(path.join(root, ".eidos"))
    fs.writeFileSync(path.join(root, "proof.txt"), "proof")
    fs.utimesSync(
      path.join(root, "proof.txt"),
      new Date(),
      new Date("2026-10-15T12:00:00Z")
    )
    fs.writeFileSync(path.join(root, "older.txt"), "older")
    fs.utimesSync(
      path.join(root, "older.txt"),
      new Date(),
      new Date("2026-09-30T12:00:00Z")
    )
    const filePath = path.join(root, ".eidos/files.eidos")
    const runtime = await createEidosLiteFileRuntime(filePath, "Files", {
      template: "files-index",
    })
    runtimes.push(runtime)
    const { table, fields } = runtime.initialSnapshot.tables[0]!
    const created = fields.find((field) => field.name === "_created_at")!
    const modified = fields.find((field) => field.name === "_updated_at")!
    const snapshot = await runtime.source.createView(table.id, {
      name: "Calendar",
      type: "calendar",
      properties: { dateField: created.id },
    })
    const calendar = snapshot.tables[0]!.views.find(
      (view) => view.type === "calendar"
    )!
    await runtime.source.updateView(calendar.id, {
      properties: { dateField: modified.id },
    })
    const query = {
      filter: {
        type: "group" as const,
        conjunction: "and" as const,
        children: [
          {
            type: "rule" as const,
            field: modified.id!,
            operator: "greater-than-or-equal" as const,
            value: "2026-10-01T00:00:00Z",
          },
          {
            type: "rule" as const,
            field: modified.id!,
            operator: "less-than" as const,
            value: "2026-11-01T00:00:00Z",
          },
        ],
      },
    }
    expect(
      (await runtime.source.getPage(table.id, 0, 100, query)).rows.map(
        (row) => row._id
      )
    ).toEqual(["proof.txt"])
    await runtime.close()
    runtimes.splice(runtimes.indexOf(runtime), 1)
    const reopened = await openEidosLiteFileRuntime(filePath)
    runtimes.push(reopened)
    expect(reopened.initialSnapshot.tables[0]!.views).toContainEqual(
      expect.objectContaining({
        id: calendar.id,
        properties: expect.objectContaining({ dateField: modified.id }),
      })
    )
    expect(
      (await reopened.source.getPage(table.id, 0, 100, query)).rows.map(
        (row) => row._id
      )
    ).toEqual(["proof.txt"])
  })

  it("scans the whole Space from the private catalog and applies transient directory scopes", async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "eidos-global-meta-"))
    )
    roots.push(root)
    fs.mkdirSync(path.join(root, ".eidos"))
    fs.mkdirSync(path.join(root, "assets/nested"), { recursive: true })
    fs.mkdirSync(path.join(root, "assets-other"))
    for (const name of [
      "root.txt",
      "assets/proof.txt",
      "assets/nested/deep.txt",
      "assets-other/sibling.txt",
      ".eidos/private.txt",
    ])
      fs.writeFileSync(path.join(root, name), "proof")
    const runtime = await createEidosLiteFileRuntime(
      path.join(root, ".eidos/files.eidos"),
      "Files",
      { template: "files-index" }
    )
    runtimes.push(runtime)
    const table = runtime.initialSnapshot.tables[0]!
    const view = table.views[0]!
    const page = await runtime.source.getPage(table.table.id, 0, 100, {})
    expect(page.rows.some((row) => String(row._id).startsWith(".eidos"))).toBe(
      false
    )
    expect(page.rows.map((row) => row._id)).toContain("root.txt")
    const fileField = table.fields.find((field) => field.name === "file")!
    const directory = page.rows.find((row) => row._id === "assets")!
    expect(decodeEidosFileValues(directory[fileField.id!] as string)).toEqual(
      []
    )
    const scopedView = fileMetadataScopedView(table, view, "assets")!
    const scoped = await runtime.source.getPage(
      table.table.id,
      0,
      100,
      eidosFileViewRowQuery(scopedView)
    )
    expect(scoped.rows.map((row) => row._id).sort()).toEqual([
      "assets/nested",
      "assets/nested/deep.txt",
      "assets/proof.txt",
    ])
    const otherCase = await runtime.source.getPage(
      table.table.id,
      0,
      100,
      eidosFileViewRowQuery(fileMetadataScopedView(table, view, "ASSETS"))
    )
    expect(otherCase.rows).toHaveLength(0)
    expect(
      (await runtime.source.getSnapshot()).tables[0]!.views[0]!.filter
    ).toEqual(view.filter)
    const proof = scoped.rows.find((row) => row._id === "assets/proof.txt")!
    expect(fileMetadataRowPath(table, proof, ".eidos/files.eidos")).toBe(
      "assets/proof.txt"
    )
    const entry = decodeEidosFileValues(proof[fileField.id!] as string)[0]!
    expect(await runtime.findFileEntry(entry.id)).toEqual(entry)
    const resolved = await resolveEidosFileAttachment(
      root,
      ".eidos/files.eidos",
      entry,
      "preview"
    )
    expect(resolved).toMatchObject({
      kind: "local",
      absolutePath: path.join(root, "assets/proof.txt"),
    })
    await expect(
      resolveEidosFileAttachment(
        root,
        ".eidos/files.eidos",
        { ...entry, uri: "../../outside.txt" },
        "preview"
      )
    ).rejects.toThrow()
    await expect(
      resolveEidosFileAttachment(
        root,
        ".eidos/files.eidos",
        { ...entry, uri: "private.txt" },
        "preview"
      )
    ).rejects.toThrow()
    const rating = table.fields.find((field) => field.name === "rating")!
    await runtime.source.updateRow(table.table.id, "assets/proof.txt", {
      [rating.id!]: 4,
    })
    fs.renameSync(
      path.join(root, "assets/proof.txt"),
      path.join(root, "assets/nested/renamed.txt")
    )
    expect(
      await runtime.source.getRow(table.table.id, "assets/proof.txt")
    ).toBeNull()
    expect(
      (
        await runtime.source.getRow(table.table.id, "assets/nested/renamed.txt")
      )?.[rating.id!]
    ).toBe("4")
    const snapshot = await runtime.source.addField(table.table.id, {
      name: "Status",
      type: "text",
    })
    expect(
      snapshot.tables[0]!.fields.some((field) => field.name === "Status")
    ).toBe(true)
    expect(
      (await runtime.source.getPage(table.table.id, 0, 100, {})).rows.some(
        (row) => String(row._id).startsWith(".eidos")
      )
    ).toBe(false)
  })
  afterEach(async () => {
    for (const runtime of runtimes.splice(0)) await runtime.close()
    for (const root of roots.splice(0))
      fs.rmSync(root, { recursive: true, force: true })
  })
  it("keeps file creation time distinct from modification time in scans and lookups", async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "eidos-vtab-time-"))
    )
    roots.push(root)
    const text = path.join(root, "proof.txt")
    fs.writeFileSync(text, "proof")
    // APFS can move birthtime backwards when mtime precedes it. A later mtime
    // exercises the regression without changing the filesystem's creation time.
    const modified = new Date(Date.now() + 86_400_000)
    fs.utimesSync(text, modified, modified)
    const stat = fs.statSync(text)
    const file = path.join(root, "files.eidos")
    createFsMetaEidosFile(file)
    const runtime = await openEidosLiteFileRuntime(file)
    runtimes.push(runtime)
    const { table, fields } = runtime.initialSnapshot.tables[0]!
    const created = fields.find((field) => field.name === "_created_at")!.id!
    const page = await runtime.source.getPage(table.id, 0, 100, {})
    const scanned = page.rows.find((row) => row._id === "proof.txt")
    const lookedUp = await runtime.source.getRow(table.id, "proof.txt")
    expect(lookedUp).not.toBeNull()
    expect(scanned?.[created]).toEqual(lookedUp?.[created])
    if (stat.birthtimeMs > 0) {
      expect(
        Math.abs(Date.parse(String(lookedUp![created])) - stat.birthtimeMs)
      ).toBeLessThan(1000)
      expect(Date.parse(String(lookedUp![created]))).not.toBe(
        modified.getTime()
      )
    } else {
      expect(lookedUp![created]).toBeNull()
    }
  })
  it("imports CSV as an ordinary table alongside files and creates URL metadata", async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "eidos-vtab-csv-"))
    )
    roots.push(root)
    fs.writeFileSync(path.join(root, "proof.txt"), "proof")
    const file = path.join(root, "files.eidos")
    createFsMetaEidosFile(file)
    const runtime = await openEidosLiteFileRuntime(file)
    runtimes.push(runtime)
    const table = runtime.initialSnapshot.tables[0]!.table
    const csvPath = path.join(root, "contacts.csv")
    fs.writeFileSync(csvPath, "name,url\nAlice,https://example.com\n")
    const stats = fs.statSync(csvPath)
    const imported = await runtime.importCsvFile(
      {
        sourcePath: csvPath,
        fileName: "contacts.csv",
        size: stats.size,
        modifiedAtMs: stats.mtimeMs,
      },
      {},
      "vtab-csv-import"
    )
    expect(imported.result.importedRowCount).toBe(1)
    expect(imported.snapshot.tables).toHaveLength(2)
    const ordinaryTable = imported.result.table
    await expect(
      runtime.source.addField(table.id, {
        name: "related",
        type: "relation",
        property: { targetTableId: ordinaryTable.id, multiple: true },
      })
    ).rejects.toThrow("Relations require ordinary tables")
    await expect(
      runtime.source.addField(ordinaryTable.id, {
        name: "files",
        type: "relation",
        property: { targetTableId: table.id, multiple: true },
      })
    ).rejects.toThrow("Relations require ordinary tables")
    const relationSnapshot = await runtime.source.addField(ordinaryTable.id, {
      name: "related",
      type: "relation",
      property: { targetTableId: ordinaryTable.id, multiple: true },
    })
    expect(
      relationSnapshot.tables
        .find((candidate) => candidate.table.id === ordinaryTable.id)!
        .fields.some((field) => field.name === "related")
    ).toBe(true)
    expect(await runtime.source.getRow(table.id, "proof.txt")).not.toBeNull()
    const snapshot = await runtime.source.addField(table.id, {
      name: "link",
      type: "url",
    })
    const link = snapshot.tables
      .find((candidate) => candidate.table.id === table.id)!
      .fields.find((field) => field.name === "link")!
    await runtime.source.updateRow(table.id, "proof.txt", {
      [link.id!]: "https://example.com",
    })
    expect(
      (await runtime.source.getRow(table.id, "proof.txt"))?.[link.id!]
    ).toBe("https://example.com")
  })
  it("uses field names as metadata keys and rejects renaming without losing values", async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "eidos-vtab-fields-"))
    )
    roots.push(root)
    fs.writeFileSync(path.join(root, "proof.txt"), "proof")
    const file = path.join(root, "files.eidos")
    createFsMetaEidosFile(file, { tableName: "Files (review)" })
    const runtime = await openEidosLiteFileRuntime(file)
    runtimes.push(runtime)
    const { table, fields } = runtime.initialSnapshot.tables[0]!
    const rating = fields.find((field) => field.name === "rating")!
    await runtime.source.updateRow(table.id, "proof.txt", { [rating.id!]: 4 })
    await expect(
      runtime.source.updateField(table.id, rating.id!, {
        name: "Owner's rating",
      })
    ).rejects.toThrow("cannot be renamed")
    expect(
      (await runtime.source.getRow(table.id, "proof.txt"))?.[rating.id!]
    ).toBe("4")
    for (const name of [
      "Review status",
      "Owner's notes",
      '备注 "类型", 分类',
    ]) {
      const snapshot = await runtime.source.addField(table.id, {
        name,
        type: "text",
      })
      const field = snapshot.tables[0]!.fields.find(
        (field) => field.name === name
      )!
      expect(field.settings?.vtabStorageKey).toBe(name)
      await runtime.source.updateRow(table.id, "proof.txt", {
        [field.id!]: "reviewed",
      })
      expect(
        (await runtime.source.getRow(table.id, "proof.txt"))?.[field.id!]
      ).toBe("reviewed")
    }
    if (process.platform === "darwin") {
      const attributes = JSON.parse(
        execFileSync(
          "xattr",
          ["-p", "space.eidos.meta", path.join(root, "proof.txt")],
          { encoding: "utf8" }
        )
      )
      expect(attributes["Owner's notes"]).toBe("reviewed")
      expect(
        Object.keys(attributes).some((key) => key.startsWith("field_"))
      ).toBe(false)
    }
    await runtime.close()
    runtimes.splice(runtimes.indexOf(runtime), 1)
    const reopened = await openEidosLiteFileRuntime(file)
    runtimes.push(reopened)
    expect(
      (await reopened.source.getRow(table.id, "proof.txt"))?.[rating.id!]
    ).toBe("4")
  })

  it("preserves generated legacy keys when adding a named field", async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "eidos-vtab-legacy-"))
    )
    roots.push(root)
    fs.writeFileSync(path.join(root, "proof.txt"), "proof")
    const file = path.join(root, "files.eidos")
    createFsMetaEidosFile(file)
    const db = new DatabaseSync(file, { allowExtension: true })
    try {
      db.loadExtension(resolveVTabExtensionPath("fs_meta")!)
      const declaration = String(
        db.prepare("SELECT sql FROM sqlite_master WHERE name='files'").get()!
          .sql
      ).replace('"key":"rating"', '"key":"field_legacy_rating"')
      db.exec(`DROP TABLE files; ${declaration};`)
      db.prepare(
        "UPDATE eidos__fields SET settings_json=json_set(settings_json, '$.vtabStorageKey', ?) WHERE name='rating'"
      ).run("field_legacy_rating")
      db.exec("UPDATE files SET rating=3 WHERE _id='proof.txt'")
    } finally {
      db.close()
    }
    const runtime = await openEidosLiteFileRuntime(file)
    runtimes.push(runtime)
    const { table, fields } = runtime.initialSnapshot.tables[0]!
    const rating = fields.find((field) => field.name === "rating")!
    await runtime.source.addField(table.id, { name: "bgm", type: "text" })
    expect(
      (await runtime.source.getRow(table.id, "proof.txt"))?.[rating.id!]
    ).toBe("3")
    expect(
      (await runtime.source.getSnapshot()).tables[0]!.fields.find(
        (field) => field.id === rating.id
      )!.settings?.vtabStorageKey
    ).toBe("field_legacy_rating")
  })

  it("restores exact external metadata on rollback and nested savepoints", () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "eidos-vtab-rollback-"))
    )
    roots.push(root)
    fs.writeFileSync(path.join(root, "proof.txt"), "proof")
    const file = path.join(root, "files.eidos")
    createFsMetaEidosFile(file)
    const db = new DatabaseSync(file, { allowExtension: true })
    try {
      db.loadExtension(resolveVTabExtensionPath("fs_meta")!)
      db.exec("UPDATE files SET rating=4 WHERE _id='proof.txt'")
      db.exec(
        "BEGIN; UPDATE files SET rating=1 WHERE _id='proof.txt'; ROLLBACK;"
      )
      expect(
        db.prepare("SELECT rating FROM files WHERE _id='proof.txt'").get()
          ?.rating
      ).toBe(4)
      db.exec(
        "BEGIN; UPDATE files SET rating=2 WHERE _id='proof.txt'; SAVEPOINT nested; UPDATE files SET rating=3 WHERE _id='proof.txt'; ROLLBACK TO nested; RELEASE nested; COMMIT;"
      )
      expect(
        db.prepare("SELECT rating FROM files WHERE _id='proof.txt'").get()
          ?.rating
      ).toBe(2)
      db.exec("BEGIN; UPDATE files SET rating=NULL WHERE _id='proof.txt';")
      expect(() => db.exec("DROP TABLE files")).toThrow()
      db.exec("ROLLBACK")
      expect(
        db.prepare("SELECT rating FROM files WHERE _id='proof.txt'").get()
          ?.rating
      ).toBe(2)
      const declaration = String(
        db.prepare("SELECT sql FROM sqlite_master WHERE name='files'").get()
          ?.sql
      )
      db.exec(
        `BEGIN; DROP TABLE files; ${declaration}; UPDATE files SET __fs_meta_remove_key='rating'; ROLLBACK;`
      )
      expect(
        db.prepare("SELECT rating FROM files WHERE _id='proof.txt'").get()
          ?.rating
      ).toBe(2)
      db.exec(
        "BEGIN; SAVEPOINT outermost; UPDATE files SET rating=5 WHERE _id='proof.txt'; RELEASE outermost; ROLLBACK;"
      )
      expect(
        db.prepare("SELECT rating FROM files WHERE _id='proof.txt'").get()
          ?.rating
      ).toBe(2)
      const core = new EidosFileRuntime(
        new ConnectionPortEidosFileConnection(new NodeSqliteConnectionPort(db))
      )
      const table = core.listTables()[0]!
      const rating = core
        .listFields(table.id)
        .find((field) => field.name === "rating")!
      const tags = core
        .listFields(table.id)
        .find((field) => field.name === "tags")!
      expect(() =>
        core.applyCanonicalMutation(() => {
          core.deleteField(table.id, rating.id!)
          core.deleteField(table.id, tags.id!)
          throw new Error("abort schema batch")
        })
      ).toThrow("abort schema batch")
      expect(
        db.prepare("SELECT rating FROM files WHERE _id='proof.txt'").get()
          ?.rating
      ).toBe(2)
      core.applyCanonicalMutation(() => {
        core.deleteField(table.id, rating.id!)
        core.deleteField(table.id, tags.id!)
      })
      expect(
        core
          .listFields(table.id)
          .some((field) => field.id === rating.id || field.id === tags.id)
      ).toBe(false)
    } finally {
      db.close()
    }
  })

  it("resolves gallery attachments relative to the database for nested roots", async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "eidos-vtab-assets-"))
    )
    roots.push(root)
    const folder = "O'Brien photos"
    fs.mkdirSync(path.join(root, folder))
    fs.writeFileSync(path.join(root, folder, "proof.txt"), "proof")
    const file = path.join(root, "files.eidos")
    createFsMetaEidosFile(file, { root: folder })
    const runtime = await openEidosLiteFileRuntime(file)
    runtimes.push(runtime)
    const { table, fields } = runtime.initialSnapshot.tables[0]!
    const field = fields.find((field) => field.name === "file")!
    const row = await runtime.source.getRow(table.id, "proof.txt")
    const entry = decodeEidosFileValues(row![field.id!] as string)[0]!
    expect(decodeURIComponent(entry.uri)).toBe(`${folder}/proof.txt`)
    await expect(
      resolveEidosFileAttachment(root, "files.eidos", entry, "preview")
    ).resolves.toBeDefined()
  })
  it.each([".", 'O\'Brien "资料"'])(
    "keeps metadata readable and writable after moving a folder (root %s)",
    async (relativeRoot) => {
      const base = fs.mkdtempSync(path.join(tmpdir(), "eidos-portable-vtab-"))
      roots.push(base)
      const original = path.join(base, "original's folder")
      const scanRoot = path.join(original, relativeRoot)
      fs.mkdirSync(scanRoot, { recursive: true })
      fs.writeFileSync(path.join(scanRoot, "proof.txt"), "proof")
      const file = path.join(original, "files.eidos")
      createFsMetaEidosFile(file, { root: relativeRoot })
      const db = new DatabaseSync(file)
      const feature = db
        .prepare(
          "SELECT config_json FROM eidos__features WHERE name='vtab:fs_meta'"
        )
        .get()
      expect(JSON.parse(String(feature?.config_json)).root).toBe(relativeRoot)
      db.close()
      const moved = path.join(base, "moved")
      fs.renameSync(original, moved)
      // Leave a different file at the old path to detect an accidental stale binding.
      fs.mkdirSync(scanRoot, { recursive: true })
      fs.writeFileSync(path.join(scanRoot, "stale.txt"), "stale")
      const runtime = await openEidosLiteFileRuntime(
        path.join(moved, "files.eidos")
      )
      runtimes.push(runtime)
      const table = runtime.initialSnapshot.tables[0]!
      const rating = table.fields.find((field) => field.name === "rating")!
      expect(
        await runtime.source.getRow(table.table.id, "proof.txt")
      ).not.toBeNull()
      expect(
        await runtime.source.getRow(table.table.id, "stale.txt")
      ).toBeNull()
      await runtime.source.updateRow(table.table.id, "proof.txt", {
        [rating.id!]: 4,
      })
      expect(
        (await runtime.source.getRow(table.table.id, "proof.txt"))?.[rating.id!]
      ).toBe("4")
    }
  )
  it("creates and opens virtual table files.eidos and performs queries and metadata updates", async () => {
    const testDir = fs.mkdtempSync(path.join(tmpdir(), "eidos-vtab-test-"))
    roots.push(testDir)

    // Create sample files in testDir to verify scanning
    fs.writeFileSync(path.join(testDir, "hello.txt"), "Hello, world!")
    fs.writeFileSync(path.join(testDir, "photo.png"), "Fake image data")
    fs.writeFileSync(path.join(testDir, "notes.md"), "# Some notes")

    const eidosFilePath = path.join(testDir, "files.eidos")

    // 1. Create files.eidos using createFsMetaEidosFile helper with default fields
    createFsMetaEidosFile(eidosFilePath, {
      title: "Files",
      tableName: "files",
      root: testDir,
    })

    // 2. Open via openEidosLiteFileRuntime
    const runtime = await openEidosLiteFileRuntime(eidosFilePath)
    runtimes.push(runtime)
    expect(runtime).toBeDefined()

    const snapshot = await runtime.source.getSnapshot()
    expect(snapshot.tables).toHaveLength(1)
    const tableSnapshot = snapshot.tables[0]
    expect(tableSnapshot.table.name).toBe("files")
    expect(tableSnapshot.table.settings?.tableType).toBe("virtual")

    const tableId = tableSnapshot.table.id
    const fields = tableSnapshot.fields
    const nameField = fields.find((f) => f.name === "name")!
    const pathField = fields.find((f) => f.name === "path")!
    const extField = fields.find((f) => f.name === "extension")!
    const sizeField = fields.find((f) => f.name === "size")!
    const fileField = fields.find((f) => f.name === "file")!
    const mimetypeField = fields.find((f) => f.name === "mimetype")!
    const tagsField = fields.find((f) => f.name === "tags")!
    const ratingField = fields.find((f) => f.name === "rating")!

    expect(nameField).toBeDefined()
    expect(nameField.type).toBe("text")
    expect(nameField.writable).toBe(false)

    expect(pathField).toBeDefined()
    expect(pathField.type).toBe("text")
    expect(pathField.writable).toBe(false)

    expect(extField).toBeDefined()
    expect(extField.type).toBe("select")
    expect(extField.writable).toBe(false)
    const extOptions = (extField.property?.options ?? []) as Array<{
      name: string
      color: string
    }>
    expect(
      extOptions.some((opt) => opt.name === "png" && opt.color === "green")
    ).toBe(true)

    // Update extension options (change png color to blue)
    const updatedSnapshot = await runtime.source.updateField(
      tableId,
      extField.id,
      {
        property: {
          options: extOptions.map((opt) =>
            opt.name === "png" ? { ...opt, color: "blue" } : opt
          ),
        },
      }
    )
    const updatedExtField = updatedSnapshot.tables[0].fields.find(
      (f) => f.id === extField.id
    )!
    expect(updatedExtField.writable).toBe(false)
    const updatedExtOptions = (updatedExtField.property?.options ??
      []) as Array<{
      name: string
      color: string
    }>
    expect(
      updatedExtOptions.some(
        (opt) => opt.name === "png" && opt.color === "blue"
      )
    ).toBe(true)

    expect(sizeField).toBeDefined()
    expect(sizeField.writable).toBe(false)

    expect(mimetypeField).toBeDefined()
    expect(mimetypeField.type).toBe("text")
    expect(mimetypeField.writable).toBe(false)

    expect(fileField).toBeDefined()
    expect(fileField.type).toBe("file")
    expect(fileField.writable).toBe(false)

    expect(tagsField).toBeDefined()
    expect(tagsField.type).toBe("multi-select")
    expect(tagsField.writable).toBe(true)

    expect(ratingField).toBeDefined()
    expect(ratingField.type).toBe("rating")
    expect(ratingField.writable).toBe(true)

    const galleryView = tableSnapshot.views.find((v) => v.type === "gallery")!
    expect(galleryView).toBeDefined()
    expect(galleryView.properties?.coverField).toBe(fileField.id)

    // 3. Query rows
    const page = await runtime.source.getPage(tableId, 0, 10, {})
    expect(page.rows.length).toBeGreaterThanOrEqual(4)

    const photoRow = page.rows.find((r) => r[nameField.id] === "photo.png")!
    expect(photoRow).toBeDefined()
    expect(photoRow[pathField.id]).toBe("photo.png")
    expect(photoRow[extField.id]).toBe("png")
    expect(photoRow[mimetypeField.id]).toBe("image/png")

    const helloRow = page.rows.find((r) => r[nameField.id] === "hello.txt")!
    expect(helloRow).toBeDefined()
    expect(helloRow[mimetypeField.id]).toBe("text/plain")

    // 3b. Verify filtering by mimetype with starts-with
    const imagePage = await runtime.source.getPage(tableId, 0, 10, {
      filter: {
        type: "group",
        conjunction: "and",
        children: [
          {
            type: "rule",
            field: mimetypeField.id,
            operator: "starts-with",
            value: "image/",
          },
        ],
      },
    })
    expect(imagePage.rows).toHaveLength(1)
    expect(imagePage.rows[0][nameField.id]).toBe("photo.png")

    const rawFileJson = photoRow[fileField.id] as string
    expect(typeof rawFileJson).toBe("string")
    const fileEntries = decodeEidosFileValues(rawFileJson)
    expect(Array.isArray(fileEntries)).toBe(true)
    expect(fileEntries).toHaveLength(1)
    const entry = fileEntries[0]!
    expect(entry.name).toBe("photo.png")
    expect(entry.mediaType).toBe("image/png")
    expect(entry.size).toBe(
      String(fs.statSync(path.join(testDir, "photo.png")).size)
    )
    expect(entry.uri).toBe("photo.png")
    expect(entry.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )

    // 3c. Verify runtime.findFileEntry resolves this attachment ID
    const foundEntry = await runtime.findFileEntry(entry.id)
    expect(foundEntry).toEqual(entry)

    // 4. Update custom tags and rating columns on hello.txt
    const updateResult = await runtime.source.updateRow(tableId, "hello.txt", {
      [tagsField.id]: ["work", "notes"],
      [ratingField.id]: 5,
    })
    expect(updateResult.row._id).toBe("hello.txt")
    expect(updateResult.row[tagsField.id]).toBe(
      JSON.stringify(["work", "notes"])
    )
    expect(updateResult.row[ratingField.id]).toBe("5")

    // 5. Retrieve updated row directly
    const rowAfter = await runtime.source.getRow(tableId, "hello.txt")
    expect(rowAfter?.[tagsField.id]).toBe(JSON.stringify(["work", "notes"]))
    expect(rowAfter?.[ratingField.id]).toBe("5")

    // 6. Verify read-only field update rejections
    await expect(
      runtime.source.updateRow(tableId, "hello.txt", {
        [nameField.id]: "renamed.txt",
      })
    ).rejects.toThrow()

    await expect(
      runtime.source.updateRow(tableId, "hello.txt", {
        [pathField.id]: "other/path.txt",
      })
    ).rejects.toThrow()

    await expect(
      runtime.source.updateRow(tableId, "hello.txt", {
        [sizeField.id]: 999,
      })
    ).rejects.toThrow()

    await expect(
      runtime.source.updateRow(tableId, "hello.txt", {
        [mimetypeField.id]: "image/jpeg",
      })
    ).rejects.toThrow()

    // 7. Verify insert rejection
    await expect(
      runtime.source.insertRow(tableId, { [nameField.id]: "invalid.txt" })
    ).rejects.toThrow()

    // 7b. Dynamically add custom field 'type' (Select with options)
    const typeFieldSnapshot = await runtime.source.addField(tableId, {
      name: "type",
      type: "select",
      property: {
        options: [
          { name: "图片", color: "gray" },
          { name: "文档", color: "blue" },
          { name: "eidos 表格", color: "yellow" },
          { name: "其他", color: "pink" },
        ],
      },
    })
    const typeField = typeFieldSnapshot.tables[0].fields.find(
      (f) => f.name === "type"
    )!
    expect(typeField).toBeDefined()
    expect(typeField.type).toBe("select")
    expect(typeField.writable).toBe(true)

    // Update row with newly created 'type' field
    const typeUpdateResult = await runtime.source.updateRow(
      tableId,
      "hello.txt",
      {
        [typeField.id]: "文档",
      }
    )
    expect(typeUpdateResult.row[typeField.id]).toBe("文档")

    // Retrieve row directly
    const rowWithType = await runtime.source.getRow(tableId, "hello.txt")
    expect(rowWithType?.[typeField.id]).toBe("文档")

    // Metadata names identify filesystem keys, so renaming is unsupported.
    await expect(
      runtime.source.updateField(tableId, typeField.id, {
        name: "category",
      })
    ).rejects.toThrow("cannot be renamed")
    const categoryField = typeField

    // Row still has value under the field ID
    const rowWithCategory = await runtime.source.getRow(tableId, "hello.txt")
    expect(rowWithCategory?.[categoryField.id]).toBe("文档")

    // Delete custom field 'category'
    const deleteSnapshot = await runtime.source.deleteField(
      tableId,
      categoryField.id
    )
    expect(
      deleteSnapshot.tables[0].fields.some((f) => f.id === categoryField.id)
    ).toBe(false)

    await runtime.close()
    runtimes.splice(runtimes.indexOf(runtime), 1)

    // 8. Verify OS-level extended attributes were written to disk
    if (process.platform === "darwin") {
      const xattr = execFileSync(
        "xattr",
        ["-p", "space.eidos.meta", path.join(testDir, "hello.txt")],
        { encoding: "utf8" }
      )
      expect(JSON.parse(xattr)).toEqual({
        tags: ["work", "notes"],
        rating: 5,
      })
    }
  })
})
