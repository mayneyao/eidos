import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import type { RuntimeWorkerRequest } from "../../shared/contracts"

const transport = vi.hoisted(() => ({
  bootstrap: "",
  requests: [] as RuntimeWorkerRequest[],
}))
vi.mock("electron", async () => {
  const { fork } = await import("node:child_process")
  return {
    utilityProcess: {
      fork: () => {
        const child = fork(transport.bootstrap, [], {
          execPath: process.execPath,
          execArgv: [],
          serialization: "advanced",
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          stdio: ["ignore", "pipe", "pipe", "ipc"],
        })
        return Object.assign(child, {
          postMessage: (request: RuntimeWorkerRequest) => {
            transport.requests.push(structuredClone(request))
            child.send(request)
          },
        })
      },
    },
  }
})
import { SpaceSession } from "./space-session"
import { GraftClient } from "../graft/graft-client"
import { GraftInProcessTransport } from "../graft/graft-in-process-transport"
import { SPACE_FILE_METADATA_PATH } from "../../shared/file-metadata"
import { resolveVTabExtensionPath } from "../../runtime/vtab-resolver"
import { parseEidosFileSelectOptions } from "@eidos.space/eidos-file"

const worker = path.resolve(process.cwd(), "dist-electron/runtime-worker.js")
const vtabExtension = resolveVTabExtensionPath("fs_meta")
const XMETA_NAMESPACE = "space.eidos.meta"

describe.skipIf(!existsSync(worker) || !vtabExtension)(
  "agent file metadata schema (real SpaceSession + fs_meta)",
  () => {
    it("stays unconfigured without creating a catalog, then round-trips through the UI row and native xattr", async () => {
      const root = await fs.mkdtemp(
        path.join(os.tmpdir(), "eidos-agent-xmeta-space-")
      )
      const userData = await fs.mkdtemp(
        path.join(os.tmpdir(), "eidos-agent-xmeta-state-")
      )
      const graft = new GraftClient({
        sdkTransport: new GraftInProcessTransport(),
      })
      const requireSparkFeature = vi.fn(async () => {})
      let session: SpaceSession | undefined
      const previousFsMetaPath = process.env.SQLITE_FS_META_PATH
      try {
        transport.requests.length = 0
        transport.bootstrap = path.join(userData, "worker.mjs")
        await fs.writeFile(
          transport.bootstrap,
          `Object.defineProperty(process,"parentPort",{value:{on:(_event,listener)=>process.on("message",value=>listener({data:value})),postMessage:value=>process.send(value)}});await import(${JSON.stringify(worker)});`
        )
        process.env.SQLITE_FS_META_PATH = vtabExtension!
        await fs.writeFile(path.join(root, "note.txt"), "agent xmeta fixture")
        session = await SpaceSession.create(root, userData, {
          graft,
          requireSparkFeature,
          workerPath: worker,
        })

        // Unconfigured: schema reports not configured, nothing is created,
        // writes are rejected, but a single-file native read still works.
        await expect(session.getAgentFileMetaSchema()).resolves.toEqual({
          configured: false,
          fields: [],
        })
        await expect(
          fs.stat(path.join(root, SPACE_FILE_METADATA_PATH))
        ).rejects.toMatchObject({ code: "ENOENT" })
        await expect(
          session.patchAgentFileMeta(
            "note.txt",
            { set: { rating: 5 } },
            () => true
          )
        ).rejects.toThrow()
        await expect(
          fs.stat(path.join(root, SPACE_FILE_METADATA_PATH))
        ).rejects.toMatchObject({ code: "ENOENT" })
        await expect(
          session.readFileMeta("note.txt", XMETA_NAMESPACE)
        ).resolves.toEqual({})

        // Initialize the catalog the way the UI does, then the schema must
        // expose the template's real tags/rating fields by storage key.
        const opened = await session.openFileMetadata(null)
        const schema = await session.getAgentFileMetaSchema()
        expect(schema.configured).toBe(true)
        const tagsField = schema.fields.find((field) => field.name === "tags")
        const ratingField = schema.fields.find(
          (field) => field.name === "rating"
        )
        expect(tagsField).toMatchObject({ writable: true })
        expect(ratingField).toMatchObject({ writable: true, max: 5 })
        expect(tagsField!.key).toBeTruthy()
        expect(ratingField!.key).toBeTruthy()
        expect(
          schema.fields.every(
            (field) =>
              field.key.length > 0 &&
              !field.name.startsWith("_") &&
              field.type !== "system"
          )
        ).toBe(true)
        const tagsKey = tagsField!.key
        const ratingKey = ratingField!.key
        expect(tagsField!.options ?? []).toEqual([])

        // The template's tags field has no options yet, so writing the
        // not-yet-defined "urgent" option must be rejected first.
        await expect(
          session.patchAgentFileMeta(
            "note.txt",
            { set: { [tagsKey]: ["urgent"] } },
            () => true
          )
        ).rejects.toThrow()
        await expect(
          session.readFileMeta("note.txt", XMETA_NAMESPACE)
        ).resolves.toEqual({})

        // Add the option the way the file-properties panel does, then the
        // same write succeeds and round-trips.
        const tableForField = opened.snapshot.tables.find(
          ({ table }) => table.settings?.vtabModule === "fs_meta"
        )!
        const tagsMetaField = tableForField.fields.find(
          (field) => field.name === "tags"
        )!
        const existingOptions = parseEidosFileSelectOptions(
          tagsMetaField.property
        )
        await session.callRuntime(opened.sessionId, "updateField", [
          tableForField.table.id,
          tagsMetaField.id,
          {
            property: {
              ...tagsMetaField.property,
              options: [...existingOptions, { name: "urgent", color: "blue" }],
            },
          },
        ])
        await expect(session.getAgentFileMetaSchema()).resolves.toMatchObject({
          fields: expect.arrayContaining([
            expect.objectContaining({
              name: "tags",
              options: ["urgent"],
            }),
          ]),
        })

        // Write through the agent patch path and read the latest values back.
        const written = await session.patchAgentFileMeta(
          "note.txt",
          { set: { [tagsKey]: ["urgent"], [ratingKey]: 5 } },
          () => true
        )
        expect(written).toMatchObject({
          [ratingKey]: 5,
          [tagsKey]: ["urgent"],
        })

        // UI side: the fs_meta row for the file carries the same values.
        const freshSnapshot = await session.callRuntime(
          opened.sessionId,
          "getSnapshot",
          []
        )
        const table = freshSnapshot.tables.find(
          ({ table }) => table.settings?.vtabModule === "fs_meta"
        )!
        const row = await session.callRuntime(opened.sessionId, "getRow", [
          table.table.id,
          "note.txt",
        ])
        if (!row) throw new Error("Expected a file metadata row for note.txt")
        const rowValue = (schemaFieldName: string) => {
          const metaField = table.fields.find(
            (field) => field.name === schemaFieldName
          )!
          return (
            row[metaField.id as keyof typeof row] ??
            row[metaField.tableColumnName as keyof typeof row]
          )
        }
        expect(Number(rowValue("rating"))).toBe(5)
        const rowTags = rowValue("tags")
        const parsedTags =
          typeof rowTags === "string" ? JSON.parse(rowTags) : rowTags
        expect(parsedTags).toEqual(["urgent"])

        // A real custom single-select field added through the Runtime is
        // schema-visible by storage key and writable only with its options.
        await session.callRuntime(opened.sessionId, "addField", [
          table.table.id,
          {
            name: "审核状态",
            type: "select",
            property: {
              options: [
                { name: "待审核", color: "blue" },
                { name: "已通过", color: "green" },
              ],
            },
          },
        ])
        const schemaWithReview = await session.getAgentFileMetaSchema()
        const reviewField = schemaWithReview.fields.find(
          (field) => field.name === "审核状态"
        )!
        expect(reviewField).toMatchObject({
          type: "select",
          writable: true,
          options: ["待审核", "已通过"],
        })
        await expect(
          session.patchAgentFileMeta(
            "note.txt",
            { set: { [reviewField.key]: "已驳回" } },
            () => true
          )
        ).rejects.toThrow()
        const reviewed = await session.patchAgentFileMeta(
          "note.txt",
          { set: { [reviewField.key]: "待审核" } },
          () => true
        )
        expect(reviewed[reviewField.key]).toBe("待审核")
        await expect(
          session.readFileMeta("note.txt", XMETA_NAMESPACE)
        ).resolves.toMatchObject({ [reviewField.key]: "待审核" })

        // Native side: reading the raw xattr namespace sees the same values,
        // so agent-written and UI-written metadata are interchangeable.
        const native = await session.readFileMeta("note.txt", XMETA_NAMESPACE)
        expect(Number(native[ratingKey])).toBe(5)
        expect(native[tagsKey]).toEqual(["urgent"])
        expect(native[reviewField.key]).toBe("待审核")

        // Illegal writes are rejected and leave the stored values untouched.
        const illegal: Array<Parameters<typeof session.patchAgentFileMeta>> = [
          ["note.txt", { set: { "undefined-key": 1 } }, () => true],
          ["note.txt", { set: { [ratingKey]: 99 } }, () => true],
          ["note.txt", { set: { [ratingKey]: "five" } }, () => true],
          ["note.txt", { set: { [tagsKey]: "urgent" } }, () => true],
          ["note.txt", { set: { [ratingKey]: 1 } }, () => false],
          ["note.txt", { set: { [reviewField.key]: "已驳回" } }, () => true],
        ]
        const readOnlyField = schema.fields.find((field) => !field.writable)
        if (readOnlyField) {
          illegal.push([
            "note.txt",
            { set: { [readOnlyField.key]: 1 } },
            () => true,
          ])
        }
        for (const args of illegal) {
          await expect(session.patchAgentFileMeta(...args)).rejects.toThrow()
        }
        const after = await session.readFileMeta("note.txt", XMETA_NAMESPACE)
        expect(Number(after[ratingKey])).toBe(5)
        expect(after[tagsKey]).toEqual(["urgent"])
        expect(after[reviewField.key]).toBe("待审核")
      } finally {
        if (previousFsMetaPath === undefined)
          delete process.env.SQLITE_FS_META_PATH
        else process.env.SQLITE_FS_META_PATH = previousFsMetaPath
        await session?.close().catch(() => {})
        await fs.rm(root, { recursive: true, force: true })
        await fs.rm(userData, { recursive: true, force: true })
      }
    }, 120000)
  }
)
