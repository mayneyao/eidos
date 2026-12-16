import { saveGeneratedImage } from "../generated-image"
import { compileDraft } from "../plugins/agent-plugin"
import { AgentContributions } from "../plugins/agent-contributions"
import { PluginService } from "../../plugins/plugin-service"
import { PluginStore } from "../../plugins/plugin-store"
import { decodePackage } from "@eidos.space/plugin-runtime/package"
import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, it, vi } from "vitest"
import type { describeTable } from "./agent-eidos"
import { agentChangeSet } from "./agent-change-set"
import {
  recordSelections,
  withReferences,
} from "../../../shared/agent/agent-references"
import type { AgentChange } from "../../../shared/agent/pi-eidos"
import type { RuntimeWorkerRequest } from "../../../shared/contracts"
import { SpaceSession } from "../../space/space-session"
import { GraftClient } from "../../graft/graft-client"
import { GraftInProcessTransport } from "../../graft/graft-in-process-transport"
import { readAgentSpace, writeAgentFile, type AgentReads } from "./agent-files"

const transport = vi.hoisted(() => ({ bootstrap: "" }))
const thumbnail = vi.hoisted(() => vi.fn())
const rasterThumbnail = vi.hoisted(() => vi.fn())
vi.mock("../../space/file-thumbnails", () => ({
  systemFileThumbnail: thumbnail,
  generateRasterThumbnailFromBytes: rasterThumbnail,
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
          postMessage: (request: RuntimeWorkerRequest) => child.send(request),
        })
      },
    },
  }
})
const worker = path.resolve(process.cwd(), "dist-electron/runtime-worker.js")
async function withTable(run: (session: SpaceSession) => Promise<void>) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "lite-agent-table-"))
  const root = path.join(temp, "space")
  await fs.mkdir(root)
  transport.bootstrap = path.join(temp, "worker.mjs")
  await fs.writeFile(
    transport.bootstrap,
    `Object.defineProperty(process,"parentPort",{value:{on:(_event,listener)=>process.on("message",value=>listener({data:value})),postMessage:value=>process.send(value)}});await import(${JSON.stringify(worker)});`
  )
  const graft = new GraftClient({
    sdkTransport: new GraftInProcessTransport(),
  })
  const session = await SpaceSession.create(root, path.join(temp, "state"), {
    graft,
  })
  try {
    await run(session)
  } finally {
    await session.close()
    await graft.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
}

it.skipIf(!existsSync(worker))(
  "lets an approved plugin read and write Eidos files, read attachments and send reference images",
  () =>
    withTable(async (session) => {
      const space = session.canonical.id
      const file = "source.eidos"
      await session.createEidosFile(null, file)
      const { sessionId, snapshot } = await session.openEidosFile(file)
      const source = snapshot.tables[0]!
      const title = source.fields.find((field) => field.isRecordLabel)!
      const withPhoto = await session.callRuntime(sessionId, "addField", [
        source.table.id,
        { type: "file", name: "Photo" },
      ])
      const photo = withPhoto.tables[0]!.fields.find(
        (field) => field.name === "Photo"
      )!
      const withSelected = await session.callRuntime(sessionId, "addField", [
        source.table.id,
        { type: "checkbox", name: "Selected" },
      ])
      const selected = withSelected.tables[0]!.fields.find(
        (field) => field.name === "Selected"
      )!
      const reference =
        "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
      const assets = await session.importEidosFileAssetData(sessionId, [
        { name: "moon.webp", data: Buffer.from(reference, "base64") },
      ])
      await session.callRuntime(sessionId, "insertRow", [
        source.table.id,
        {
          [title.id]: "Moon",
          [selected.id]: true,
          [photo.id]: assets,
        },
      ])
      const current = await session.callRuntime(sessionId, "getSnapshot", [])
      const fileId = current.metadata.fileId
      const revision = String(current.metadata.revision)
      const store = new PluginStore(
        path.join(session.canonical.root, ".plugins")
      )
      const id = "local.studio0123456789abcdef"
      const bytes = await compileDraft({
        id,
        revision: 1,
        name: "Meme Studio",
        kind: "page",
        ai: ["generateImage"],
        eidosFiles: { read: true, write: true, attachments: true },
        source: `import type {Mount} from "@eidos.space/plugin-sdk"
 const mount:Mount=(ctx,root)=>{
   root.textContent=ctx.capabilities.eidosFiles&&ctx.capabilities.ai?"Meme Studio":"Unavailable"
 }
 export default mount`,
      })
      const hash = await store.install(bytes, space)
      const model = vi.fn(async (_call: unknown, _signal: AbortSignal) => ({
        images: [{ mimeType: "image/png", data: png }],
      }))
      const confirm = vi.fn(
        async (_owner: number, _plugin: string, _detail: string) => true
      )
      const service = new PluginService(
        store,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        model,
        confirm
      )
      const { instance } = await service.openPage(1, session, id + "/main")
      const rpc = async (method: string, params: unknown) =>
        (
          await service.request(1, session, instance!.ticket, {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: String(Math.random()),
            method,
            params,
          })
        ).response
      const ok = async (method: string, params: unknown) => {
        const response = await rpc(method, params)
        if ("error" in response) throw Error(response.error.message)
        return response.result
      }
      const read = (fields = [title.name, "Photo", "Selected"]) =>
        ok("eidosFiles.read", {
          path: file,
          table: source.table.name,
          fields,
          offset: 0,
          limit: 10,
        })
      const denied = { error: { code: "PERMISSION_DENIED" } }
      expect(await rpc("eidosFiles.open", { path: file })).toMatchObject(denied)
      expect(
        await rpc("ai.generateImage", { prompt: "A moon poster" })
      ).toMatchObject(denied)
      expect(confirm).not.toHaveBeenCalled()
      await store.approveExecution(id, space, hash, "agentApproval")
      expect(await rpc("eidosFiles.open", { path: "notes.txt" })).toMatchObject(
        {
          error: { code: "INVALID_REQUEST" },
        }
      )
      expect(await ok("eidosFiles.open", { path: file })).toMatchObject({
        path: file,
        fileId,
        revision,
        tables: [
          {
            name: source.table.name,
            fields: expect.arrayContaining([
              expect.objectContaining({ name: title.name }),
              expect.objectContaining({ name: "Photo", type: "file" }),
            ]),
          },
        ],
      })
      const page = (await read()) as {
        fileId: string
        revision: string
        rows: Array<{
          id: string
          values: Record<string, unknown>
        }>
      }
      expect(page.fileId).toBe(fileId)
      expect(page.revision).toBe(revision)
      expect(page.rows).toHaveLength(1)
      expect(page.rows[0]!.values[title.name]).toBe("Moon")
      expect(page.rows[0]!.values.Selected).toBe(true)
      expect(page.rows[0]!.values.Photo).toEqual([
        {
          id: assets[0]!.id,
          name: "moon.webp",
          mimeType: "image/webp",
          size: Number(assets[0]!.size),
        },
      ])
      expect(JSON.stringify(page)).not.toContain(reference)
      const sourceRowId = page.rows[0]!.id
      const attachmentParams = {
        path: file,
        table: source.table.name,
        field: "Photo",
        rowId: sourceRowId,
      }
      expect(
        await ok("eidosFiles.readAttachment", {
          ...attachmentParams,
          variant: "original",
        })
      ).toEqual({
        name: "moon.webp",
        mimeType: "image/webp",
        size: Number(assets[0]!.size),
        data: reference,
        variant: "original",
      })
      thumbnail.mockResolvedValueOnce(Buffer.from(png, "base64"))
      expect(
        await ok("eidosFiles.readAttachment", {
          ...attachmentParams,
          variant: "thumbnail",
        })
      ).toEqual({
        name: "moon.webp",
        mimeType: "image/png",
        size: Buffer.from(png, "base64").length,
        data: png,
        variant: "thumbnail",
      })
      expect(thumbnail).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.anything(),
        128
      )
      thumbnail.mockResolvedValueOnce(Buffer.from("not an image"))
      expect(
        await rpc("eidosFiles.readAttachment", {
          ...attachmentParams,
          variant: "thumbnail",
        })
      ).toMatchObject({
        error: { code: "IO_ERROR" },
      })
      expect(confirm).not.toHaveBeenCalled()
      expect(await ok("ai.generateImage", { prompt: "A moon poster" })).toEqual(
        {
          images: [{ mimeType: "image/png", data: png }],
        }
      )
      expect(confirm).not.toHaveBeenCalled()
      const references = [{ mimeType: "image/webp", data: reference }]
      confirm.mockResolvedValueOnce(false)
      expect(
        await rpc("ai.generateImage", {
          prompt: "Moon meme",
          references,
        })
      ).toMatchObject(denied)
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(confirm.mock.calls[0]?.[2]).toContain("1 reference image")
      expect(model).toHaveBeenCalledTimes(1)
      confirm.mockResolvedValueOnce(true)
      expect(
        await ok("ai.generateImage", {
          prompt: "Moon meme",
          references,
        })
      ).toEqual({
        images: [{ mimeType: "image/png", data: png }],
      })
      expect(confirm).toHaveBeenCalledTimes(2)
      expect(model).toHaveBeenLastCalledWith(
        {
          operation: "generateImage",
          input: { prompt: "Moon meme" },
          references: [
            { type: "image", mimeType: "image/webp", data: reference },
          ],
        },
        expect.anything()
      )
      expect(
        await ok("ai.generateImage", {
          prompt: "Moon meme",
          references,
        })
      ).toEqual({
        images: [{ mimeType: "image/png", data: png }],
      })
      expect(confirm).toHaveBeenCalledTimes(3)
      const created = (await ok("eidosFiles.createTable", {
        path: file,
        expected: { fileId, revision },
        name: "Meme Outputs",
        fields: [
          { name: "Prompt", type: "text" },
          { name: "Art", type: "file" },
          { name: "Published", type: "checkbox" },
        ],
      })) as {
        fileId: string
        revision: string
        tables: Array<{ name: string }>
      }
      expect(created.tables.map((table) => table.name)).toContain(
        "Meme Outputs"
      )
      const added = await ok("eidosFiles.addField", {
        path: file,
        expected: { fileId, revision: created.revision },
        table: "Meme Outputs",
        field: {
          name: "Subjects",
          type: "relation",
          property: {
            targetTableId: source.table.id,
            direction: "forward",
            cardinality: "many",
            onDelete: "detach",
          },
        },
      })
      const assetDirectory = path.join(session.canonical.root, "assets")
      const assetsBefore = await fs.readdir(assetDirectory)
      expect(
        await rpc("eidosFiles.insert", {
          path: file,
          expected: { fileId, revision },
          table: "Meme Outputs",
          values: {
            Prompt: "Stale",
            Art: [{ name: "stale.png", data: png }],
          },
        })
      ).toMatchObject({
        error: { code: "STALE_REVISION" },
      })
      expect(await fs.readdir(assetDirectory)).toEqual(assetsBefore)
      expect(
        await rpc("eidosFiles.insert", {
          path: file,
          expected: {
            fileId,
            revision: (added as { revision: string }).revision,
          },
          table: "Meme Outputs",
          values: {
            Prompt: "Invalid target",
            Art: [{ name: "rolled-back.png", data: png }],
            Subjects: ["missing-row"],
          },
        })
      ).toMatchObject({
        error: { code: "IO_ERROR" },
      })
      expect(await fs.readdir(assetDirectory)).toEqual(assetsBefore)
      const inserted = (await ok("eidosFiles.insert", {
        path: file,
        expected: {
          fileId,
          revision: (added as { revision: string }).revision,
        },
        table: "Meme Outputs",
        values: {
          Prompt: "Moon meme",
          Art: [{ name: "meme.png", data: png }],
          Subjects: [sourceRowId],
          Published: true,
        },
      })) as { fileId: string; revision: string; rowId: string }
      expect(inserted.fileId).toBe(fileId)
      const output = (await ok("eidosFiles.read", {
        path: file,
        table: "Meme Outputs",
        fields: ["Prompt", "Art", "Subjects", "Published"],
      })) as {
        revision: string
        rows: Array<{
          id: string
          values: Record<string, unknown>
        }>
      }
      expect(output.rows).toHaveLength(1)
      expect(output.rows[0]!.values.Prompt).toBe("Moon meme")
      expect(output.rows[0]!.values.Subjects).toEqual([sourceRowId])
      expect(output.rows[0]!.values.Published).toBe(true)
      expect(output.rows[0]!.values.Art).toEqual([
        expect.objectContaining({
          name: "meme.png",
          mimeType: "image/png",
        }),
      ])
      const savedArt = (output.rows[0]!.values.Art as Array<{ id: string }>)[0]!
      expect(
        await ok("eidosFiles.readAttachment", {
          path: file,
          table: "Meme Outputs",
          field: "Art",
          rowId: output.rows[0]!.id,
          variant: "original",
        })
      ).toMatchObject({
        name: "meme.png",
        mimeType: "image/png",
        data: png,
      })
      expect(savedArt.id).toBeTruthy()
      const updated = (await ok("eidosFiles.update", {
        path: file,
        expected: { fileId, revision: output.revision },
        table: "Meme Outputs",
        rowId: output.rows[0]!.id,
        values: { Prompt: "Updated prompt" },
      })) as { revision: string }
      expect(
        await rpc("eidosFiles.delete", {
          path: file,
          expected: { fileId, revision: output.revision },
          table: "Meme Outputs",
          rowIds: [output.rows[0]!.id],
        })
      ).toMatchObject({
        error: { code: "STALE_REVISION" },
      })
      const afterUpdate = (await ok("eidosFiles.read", {
        path: file,
        table: "Meme Outputs",
        fields: ["Prompt"],
      })) as { revision: string; rows: Array<{ values: { Prompt: string } }> }
      expect(afterUpdate.rows[0]!.values.Prompt).toBe("Updated prompt")
      expect(
        await ok("eidosFiles.delete", {
          path: file,
          expected: { fileId, revision: updated.revision },
          table: "Meme Outputs",
          rowIds: [output.rows[0]!.id],
        })
      ).toMatchObject({ deletedCount: 1 })
      expect(
        (
          (await ok("eidosFiles.read", {
            path: file,
            table: "Meme Outputs",
            fields: ["Prompt"],
          })) as { total: number }
        ).total
      ).toBe(0)
      service.close(1, instance!.ticket)

      const readOnlyId = "local.studiofedcba9876543210"
      const readOnlyBytes = await compileDraft({
        id: readOnlyId,
        revision: 1,
        name: "Read Only",
        kind: "page",
        eidosFiles: { read: true },
        source: `import type {Mount} from "@eidos.space/plugin-sdk"
 const mount:Mount=(ctx,root)=>{root.textContent=ctx.capabilities.eidosFiles?"Read Only":"Unavailable"}
 export default mount`,
      })
      const readOnlyHash = await store.install(readOnlyBytes, space)
      await store.approveExecution(
        readOnlyId,
        space,
        readOnlyHash,
        "agentApproval"
      )
      const readOnlyPage = await service.openPage(
        1,
        session,
        readOnlyId + "/main"
      )
      const readOnlyTicket = readOnlyPage.instance!.ticket
      const readOnlyRpc = async (method: string, params: unknown) =>
        (
          await service.request(1, session, readOnlyTicket, {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: String(Math.random()),
            method,
            params,
          })
        ).response
      expect(
        await readOnlyRpc("eidosFiles.open", { path: file })
      ).not.toHaveProperty("error")
      expect(
        await readOnlyRpc("eidosFiles.insert", {
          path: file,
          expected: { fileId, revision: updated.revision },
          table: "Meme Outputs",
          values: { Prompt: "Denied" },
        })
      ).toMatchObject(denied)
      expect(
        await readOnlyRpc("eidosFiles.readAttachment", {
          ...attachmentParams,
          variant: "original",
        })
      ).toMatchObject(denied)
      service.close(1, readOnlyTicket)

      const reopened = new PluginService(
        store,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        model,
        confirm
      )
      const reopenedPage = await reopened.openPage(1, session, id + "/main")
      expect(
        (
          await reopened.request(1, session, reopenedPage.instance!.ticket, {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "reopened",
            method: "eidosFiles.read",
            params: {
              path: file,
              table: source.table.name,
              fields: [title.name],
            },
          })
        ).response
      ).toHaveProperty(["result", "rows", 0, "values", title.name], "Moon")
      expect(confirm).toHaveBeenCalledTimes(3)
      await session.callRuntime(sessionId, "insertRow", [
        source.table.id,
        {
          [title.id]: "Mislabeled",
          [photo.id]: [
            {
              id: "01900000-0000-7000-8000-000000000002",
              name: "mislabeled.jpg",
              mediaType: "image/jpeg",
              size: assets[0]!.size,
              uri: assets[0]!.uri,
            },
          ],
        },
      ])
      await session.callRuntime(sessionId, "insertRow", [
        source.table.id,
        {
          [title.id]: "Remote",
          [photo.id]: [
            {
              id: "01900000-0000-7000-8000-000000000001",
              name: "remote.png",
              mediaType: "image/png",
              size: "8",
              uri: "https://example.invalid/remote.png",
            },
          ],
        },
      ])
      const inlineBytes = Buffer.from(png, "base64")
      await session.callRuntime(sessionId, "insertRow", [
        source.table.id,
        {
          [title.id]: "Inline",
          [photo.id]: [
            {
              id: "01900000-0000-7000-8000-000000000003",
              name: "inline.png",
              mediaType: "image/png",
              size: String(inlineBytes.length),
              uri: "data:image/png;base64," + png,
            },
          ],
        },
      ])
      const remoteRows = await session.callRuntime(sessionId, "getPage", [
        source.table.id,
        0,
        10,
        {},
      ])
      const mislabeledRowId = String(
        remoteRows.rows.find((row) => row[title.id] === "Mislabeled")?._id
      )
      expect(
        (
          await reopened.request(1, session, reopenedPage.instance!.ticket, {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "local-raster-mime",
            method: "eidosFiles.readAttachment",
            params: {
              path: file,
              table: source.table.name,
              rowId: mislabeledRowId,
              field: "Photo",
              variant: "original",
            },
          })
        ).response
      ).toMatchObject({
        result: {
          name: "mislabeled.jpg",
          mimeType: "image/webp",
          data: reference,
        },
      })
      const inlineRowId = String(
        remoteRows.rows.find((row) => row[title.id] === "Inline")?._id
      )
      expect(
        (
          await reopened.request(1, session, reopenedPage.instance!.ticket, {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "inline-original",
            method: "eidosFiles.readAttachment",
            params: {
              path: file,
              table: source.table.name,
              rowId: inlineRowId,
              field: "Photo",
              variant: "original",
            },
          })
        ).response
      ).toMatchObject({
        result: {
          name: "inline.png",
          mimeType: "image/png",
          size: inlineBytes.length,
          data: png,
          variant: "original",
        },
      })
      rasterThumbnail.mockResolvedValueOnce(inlineBytes)
      expect(
        (
          await reopened.request(1, session, reopenedPage.instance!.ticket, {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "inline-thumbnail",
            method: "eidosFiles.readAttachment",
            params: {
              path: file,
              table: source.table.name,
              rowId: inlineRowId,
              field: "Photo",
              variant: "thumbnail",
            },
          })
        ).response
      ).toMatchObject({
        result: {
          name: "inline.png",
          mimeType: "image/png",
          size: inlineBytes.length,
          data: png,
          variant: "thumbnail",
        },
      })
      expect(rasterThumbnail).toHaveBeenCalledWith(expect.any(Uint8Array), 128)
      const remoteRowId = String(
        remoteRows.rows.find((row) => row[title.id] === "Remote")?._id
      )
      const resolveAsset = vi
        .spyOn(session, "resolveEidosFileAsset")
        .mockRejectedValue(new Error("Remote attachment must not resolve"))
      try {
        expect(
          (
            await reopened.request(1, session, reopenedPage.instance!.ticket, {
              protocol: "eidos-plugin",
              apiVersion: 1,
              id: "remote-original",
              method: "eidosFiles.readAttachment",
              params: {
                path: file,
                table: source.table.name,
                rowId: remoteRowId,
                field: "Photo",
                variant: "original",
              },
            })
          ).response
        ).toMatchObject({
          error: { code: "UNSUPPORTED_API" },
        })
        expect(resolveAsset).not.toHaveBeenCalled()
        expect(confirm).toHaveBeenCalledTimes(3)
      } finally {
        resolveAsset.mockRestore()
      }
      reopened.close(1, reopenedPage.instance!.ticket)
    }),
  30000
)

it.skipIf(!existsSync(worker))(
  "saves generated images and appends to a File field without overwriting attachments",
  () =>
    withTable(async (session) => {
      const id = session.canonical.id
      const image = {
        type: "image",
        mimeType: "image/webp",
        data: "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
      } as const
      await expect(
        saveGeneratedImage(session, "other", image)
      ).rejects.toThrow()
      await expect(
        saveGeneratedImage(session, id, { ...image, mimeType: "image/png" })
      ).rejects.toThrow()
      const path = await saveGeneratedImage(session, id, image)
      expect((await session.readBinaryFile(path)).toString("base64")).toBe(
        image.data
      )
      await session.createEidosFile(null, "people.eidos")
      const { sessionId, snapshot } =
        await session.openEidosFile("people.eidos")
      const tableId = snapshot.tables[0].table.id
      const updated = await session.callRuntime(sessionId, "addField", [
        tableId,
        { type: "file", name: "Photos" },
      ])
      const fieldId = updated.tables[0].fields.find(
        (f) => f.name === "Photos"
      )!.id
      await session.callRuntime(sessionId, "insertRow", [tableId, {}])
      const rowId = String(
        (await session.callRuntime(sessionId, "getPage", [tableId, 0, 1, {}]))
          .rows[0]._id
      )
      const target = async () => {
        const { metadata } = await session.callRuntime(
          sessionId,
          "getSnapshot",
          []
        )
        return {
          sessionId,
          tableId,
          fieldId,
          rowId,
          revision: String(metadata.revision),
          fileId: metadata.fileId,
        }
      }
      const stale = await target()
      await saveGeneratedImage(session, id, image, stale)
      await expect(
        saveGeneratedImage(session, id, image, stale)
      ).rejects.toThrow("Record changed")
      await saveGeneratedImage(session, id, image, await target())
      const row = await session.callRuntime(sessionId, "getRow", [
        tableId,
        rowId,
      ])
      expect(JSON.parse(String(row?.[fieldId]))).toHaveLength(2)
    }),
  30000
)

it.skipIf(!existsSync(worker))(
  "converts and colors a title through isolated queries and checks lossy approval",
  () =>
    withTable(async (session) => {
      const id = session.canonical.id,
        path = "people.eidos"
      await session.createEidosFile(null, path)
      const { snapshot, sessionId } = await session.openEidosFile(path)
      const table = snapshot.tables[0]
      const label = table.fields.find((f) => f.isRecordLabel)!
      await session.callRuntime(sessionId, "addField", [
        table.table.id,
        { name: "File", type: "file" },
      ])
      await session.callRuntime(sessionId, "addField", [
        table.table.id,
        {
          name: "Derived",
          type: "formula",
          property: {
            formula: JSON.stringify(label.name),
            displayType: "text",
          },
        },
      ])
      const names = ["DeepSeek", "Gemini", "Claude", "GPT"]
      await session.callRuntime(sessionId, "pasteRows", [
        table.table.id,
        names.map((name) => ({ fields: { [label.id]: name } })),
      ])
      const turn = {
        write: true,
        reads: new Map() as AgentReads,
        listed: new Map<string, string>(),
      }
      const read = async (write = true) => {
        const result = await readAgentSpace(
          session,
          id,
          { type: "space-read", id: 1, path, options: { path, limit: 1 } },
          { ...turn, write }
        )
        if (!("attachment" in result)) throw Error("Expected table")
        return result.schema as ReturnType<typeof describeTable>
      }
      const write = async (change: AgentChange, confirm = async () => false) =>
        JSON.parse(
          (await writeAgentFile(
            session,
            id,
            { type: "eidos-write", id: 2, path, change },
            turn.reads,
            () => true,
            () => false,
            confirm
          ))!
        )
      const title = async (allowed = true) =>
        (await read(allowed)).fields.find((f) => f.id === label.id)!
      const schema = await read()
      expect(schema.recordLabelFieldId).toBe(label.id)
      expect(schema.fields.find((f) => f.name === "File")?.writable).toBe(true)
      expect(schema.fields.find((f) => f.name === "Derived")?.writable).toBe(
        false
      )
      for (const field of table.fields.filter((f) => f.systemRole)) {
        expect(schema.fields.find((f) => f.id === field.id)?.writable).toBe(
          false
        )
      }
      expect(await title(false)).toMatchObject({ writable: false })
      expect(await title()).toMatchObject({
        writable: true,
        isRecordLabel: true,
        type: "text",
      })
      const convert = {
        action: "convert_field",
        field: label.name,
        targetType: "select",
        path,
      } as const
      expect(await write({ ...convert, preview: true })).toMatchObject({
        saved: false,
        preview: true,
      })
      expect((await title()).type).toBe("text")
      const converted = await write(convert)
      expect(converted).toMatchObject({ saved: true })
      expect(
        (await agentChangeSet(session, converted.changeId))?.diff
      ).toMatchObject({
        kind: "field",
        name: label.name,
        before: { type: "text" },
        after: { type: "select" },
      })
      const selected = await title()
      expect(selected).toMatchObject({ type: "select", isRecordLabel: true })
      expect(selected.options?.map((o) => o.name).sort()).toEqual(
        [...names].sort()
      )
      const patch = {
        action: "set_option_colors",
        field: label.id,
        path,
      } as const
      await expect(
        write({ ...patch, options: [{ name: "missing", color: "blue" }] })
      ).rejects.toThrow("Unknown option")
      const colored = await write({
        ...patch,
        options: [{ name: names[0], color: "blue" }],
      })
      expect(
        (await agentChangeSet(session, colored.changeId))?.diff
      ).toMatchObject({
        kind: "field",
        before: converted.fieldDiff.after,
        after: {
          options: expect.arrayContaining([{ name: names[0], color: "blue" }]),
        },
      })
      expect((await title()).options).toEqual(
        selected.options?.map((o) =>
          o.name === names[0] ? { ...o, color: "blue" } : o
        )
      )
      const rows = await session.callRuntime(sessionId, "getPage", [
        table.table.id,
        0,
        100,
        {},
      ])
      expect(rows.rows.map((r) => r[label.id]).sort()).toEqual(
        [...names].sort()
      )
      expect(await write({ ...convert, targetType: "checkbox" })).toMatchObject(
        { saved: false, impact: { classification: "forbidden" } }
      )
      await write({
        action: "add_field",
        path,
        fields: [{ name: "Flag", type: "text" }],
      })
      await read()
      const lossy = {
        ...convert,
        field: "Flag",
        targetType: "checkbox",
      } as const
      const preview = await write({ ...lossy, preview: true })
      expect(preview.impact.classification).toBe("explicit-lossy")
      await expect(write(lossy)).rejects.toThrow("not approved")
      expect((await read()).fields.find((f) => f.name === "Flag")?.type).toBe(
        "text"
      )
      expect(await write(lossy, async () => true)).toMatchObject({
        saved: true,
      })
      expect((await read()).fields.find((f) => f.name === "Flag")?.type).toBe(
        "checkbox"
      )
    }),
  30000
)

it.runIf(!!process.env.EIDOS_TEST_MEMORY_PACKAGE)(
  "checks the experimental Memory plugin in an isolated Space",
  () =>
    withTable(async (session) => {
      const space = session.canonical.id,
        store = new PluginStore(path.join(session.canonical.root, ".plugins"))
      const bytes = await fs.readFile(process.env.EIDOS_TEST_MEMORY_PACKAGE!)
      const plugin = decodePackage(bytes).manifest.id
      const hash = await store.install(bytes, space)
      await store.approveExecution(plugin, space, hash, "agentApproval")
      const host = new AgentContributions(
        store,
        path.resolve(
          "resources/plugin-sandbox",
          process.platform === "win32" ? "plugin-sandbox.exe" : "plugin-sandbox"
        ),
        async () => true
      )
      const service = new PluginService(
        store,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        host
      )
      const { instance } = await service.openPage(
        1,
        session,
        plugin + "/memory",
        ""
      )
      const page = async (
        action: string,
        params: Record<string, unknown> = {}
      ) => {
        const { response } = await service.request(
          1,
          session,
          instance!.ticket,
          {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "test",
            method: "agent.database",
            params: { action, ...params },
          }
        )
        if ("error" in response) throw Error(JSON.stringify(response.error))
        return response.result
      }
      expect(await page("status")).toBeNull()
      expect((await host.catalog(space)).tools).toHaveLength(0)
      const connect = {
        path: "Memory.eidos",
        create: true,
        context: true,
        completed: true,
      }
      await expect(
        page("connect", { ...connect, path: "../Memory.eidos" })
      ).rejects.toThrow()
      await page("connect", connect)
      const { tools } = await host.catalog(space)
      expect((await host.catalog("other")).tools).toHaveLength(0)
      const tool = (id: string, input: string, write = true) =>
        host.invoke(
          session,
          tools,
          {
            type: "plugin-tool",
            id: 1,
            name: tools.find((t) => t.id === id)!.name,
            input,
          },
          () => true,
          write,
          "one"
        )
      await expect(tool("save", "Read only", false)).rejects.toThrow()
      const fact = JSON.stringify({
        text: "Orbit uses Graft",
        entities: ["Orbit", "Graft"],
        predicate: "uses",
      })
      expect(await tool("save", fact)).toContain("Saved")
      expect(await tool("save", fact)).toContain("Already")
      await tool(
        "save",
        JSON.stringify({ text: "Local revisions", entities: ["graft"] })
      )
      const list = async (tab: string) =>
        (await page("request", {
          input: JSON.stringify({ action: "list", tab }),
        })) as {
          rows: { _id: string; Status: string; detail: string }[]
          total: number
        }
      expect((await list("Entities")).total).toBe(3)
      expect((await list("Relations")).rows[0]?.detail).toBe("Orbit → Graft")
      expect(await tool("search", "Orbit")).toContain("Local revisions")
      const lifecycle = (event: "context" | "completed", input: string) =>
        host.lifecycle(
          session,
          tools,
          event,
          { input, sessionId: "two", entryId: "message" },
          () => true
        )
      expect(await lifecycle("context", "Orbit")).toContain("Local revisions")
      await lifecycle("completed", "我偏好日报使用中文")
      expect(await lifecycle("context", "日报")).toBe("")
      const pending = (await list("Memories")).rows.find(
        (r) => r.Status === "Pending"
      )!
      await page("request", {
        input: JSON.stringify({ action: "approve", id: pending._id }),
      })
      expect(await lifecycle("context", "日报")).toContain("中文")
      await tool("forget", pending._id)
      expect(await lifecycle("context", "日报")).toBe("")
      await page("disconnect")
      expect(await lifecycle("context", "Orbit")).toBe("")
      await expect(tool("search", "Orbit")).rejects.toThrow()
      await page("connect", {
        ...connect,
        create: false,
        context: false,
        completed: false,
      })
      expect(await lifecycle("context", "Orbit")).toBe("")
      expect(await tool("search", "Orbit")).toContain("Local revisions")
      await store.enable(plugin, false, space)
      await expect(tool("search", "Orbit")).rejects.toThrow()
    }),
  30000
)

it.skipIf(!existsSync(worker))(
  "keeps a parent edit on its original table after a child queries another table",
  () =>
    withTable(async (session) => {
      const id = session.canonical.id
      const file = "project.eidos"
      await session.createEidosFile(null, file)
      const opened = await session.openEidosFile(file)
      const parent = opened.snapshot.tables[0].table
      await session.callRuntime(opened.sessionId, "createTable", [
        { name: "Members" },
      ])
      const turn = {
        reads: new Map() as AgentReads,
        listed: new Map<string, string>(),
      }
      const read = { type: "space-read" as const, id: 1, path: file }
      await readAgentSpace(
        session,
        id,
        { ...read, inspectionOnly: true, inventory: true },
        turn
      )
      expect(turn.listed.size).toBe(0)
      await readAgentSpace(session, id, { ...read, table: parent.name }, turn)
      await readAgentSpace(
        session,
        id,
        { ...read, inspectionOnly: true, table: "Members" },
        turn
      )
      expect(turn.reads.get(file)?.tableId).toBe(parent.id)
      const change = {
        path: file,
        action: "insert_row" as const,
        table: "Members",
        content: '{"title":"wrong"}',
      }
      await expect(
        writeAgentFile(
          session,
          id,
          { type: "eidos-write", id: 3, path: file, change },
          turn.reads,
          () => true
        )
      ).rejects.toThrow("Table or revision")
      let checks = 0
      await expect(
        writeAgentFile(
          session,
          id,
          {
            type: "eidos-write",
            id: 4,
            path: file,
            change: { path: file, action: "rename_table", name: "Blocked" },
          },
          turn.reads,
          () => ++checks < 3
        )
      ).rejects.toThrow("unavailable")
      expect(checks).toBe(3)
      await writeAgentFile(
        session,
        id,
        {
          type: "eidos-write",
          id: 2,
          path: file,
          change: { path: file, action: "rename_table", name: "Tasks" },
        },
        turn.reads,
        () => true
      )
      const { snapshot } = await session.openEidosFile(file)
      expect(snapshot.tables.map((t) => t.table.name)).toEqual([
        "Tasks",
        "Members",
      ])
    })
)

it.skipIf(!existsSync(worker))(
  "uses one guarded row transaction per tool call and returns the actual table",
  () =>
    withTable(async (session) => {
      const id = session.canonical.id,
        path = "single.eidos"
      await session.createEidosFile(null, path)
      const { snapshot, sessionId } = await session.openEidosFile(path)
      const table = snapshot.tables[0]
      const label = table.fields.find(
        (f) => !f.systemRole && f.writable !== false
      )!
      const turn = {
        reads: new Map() as AgentReads,
        listed: new Map<string, string>(),
      }
      const read = () =>
        readAgentSpace(
          session,
          id,
          { type: "space-read", id: 1, path, table: table.table.name },
          turn
        )
      const write = (callId: string, change: AgentChange, requestId = 2) =>
        writeAgentFile(
          session,
          id,
          { type: "eidos-write", id: requestId, path, callId, change },
          turn.reads,
          () => true
        )
      await read()
      const insert = {
        action: "insert_row" as const,
        path,
        table: table.table.name,
        content: JSON.stringify({ [label.name]: "one" }),
      }
      const [first, retry] = await Promise.all([
        write("a", insert),
        write("a", insert, 3),
      ])
      expect(retry).toBe(first)
      expect(JSON.parse(first!)).toMatchObject({
        saved: true,
        path,
        action: "insert_row",
        tableId: table.table.id,
        inserted: 1,
      })
      await expect(write("a", { ...insert, content: "{}" })).rejects.toThrow(
        "reused"
      )
      await expect(write("b", insert)).rejects.toThrow("eidos_query")
      await read()
      const ids = turn.reads.get(path)!.rows!
      expect(ids).toHaveLength(1)
      const update = {
        ...insert,
        action: "update_row" as const,
        content: JSON.stringify({ [label.name]: "two" }),
      }
      await expect(write("c", { ...update, rowId: "missing" })).rejects.toThrow(
        "latest query"
      )
      expect(
        JSON.parse((await write("d", { ...update, rowId: ids[0] }))!)
      ).toMatchObject({ updated: 1 })
      expect(
        (
          await session.callRuntime(sessionId, "getRow", [
            table.table.id,
            ids[0],
          ])
        )?.[label.tableColumnName]
      ).toBe("two")
      await read()
      const created = JSON.parse(
        (await write("e", { path, action: "create_table", name: "Tasks" }))!
      )
      expect(created.table).toBe("Tasks")
      expect(created.tableId).not.toBe(table.table.id)
    })
)

it.skipIf(!existsSync(worker))(
  "previews and reverses a captured selection, rejecting stale undo",
  () =>
    withTable(async (session) => {
      const id = session.canonical.id,
        path = "changes.eidos"
      await session.createEidosFile(null, path)
      const { snapshot, sessionId } = await session.openEidosFile(path)
      const table = snapshot.tables[0],
        tableId = table.table.id
      const label = table.fields.find(
        (f) => !f.systemRole && f.writable !== false
      )!
      const values = (s: string) => ({ [label.name]: s })
      const turn = {
        reads: new Map() as AgentReads,
        listed: new Map<string, string>(),
        selections: recordSelections(""),
      }
      const read = (selection = false, limit = 100) =>
        readAgentSpace(
          session,
          id,
          {
            type: "space-read",
            id: 1,
            path,
            options: { path, selection, limit },
          },
          turn
        )
      const write = async (change: AgentChange) =>
        JSON.parse(
          (await writeAgentFile(
            session,
            id,
            { type: "eidos-write", id: 2, path, change },
            turn.reads,
            () => true
          ))!
        )
      const rows = async () =>
        (
          await session.callRuntime(sessionId, "getPage", [tableId, 0, 100, {}])
        ).rows.map((row) => row[label.tableColumnName])
      const insert = {
        path,
        action: "insert_rows" as const,
        content: JSON.stringify(["one", "two", "three"].map(values)),
      }
      await read()
      const initial = await write(insert)
      expect(
        (await agentChangeSet(session, initial.changeId))?.rowIds
      ).toHaveLength(3)
      await read()
      const rename = await write({
        path,
        action: "rename_table",
        name: "Changed",
      })
      await expect(
        agentChangeSet(session, initial.changeId, true)
      ).rejects.toThrow("changed")
      await agentChangeSet(session, rename.changeId, true)
      await agentChangeSet(session, initial.changeId, true)
      expect(await rows()).toEqual([])
      await read()
      const inserted = await write(insert)
      const ids = (await agentChangeSet(session, inserted.changeId))!.rowIds!
      await expect(read(true)).rejects.toThrow("selection")
      turn.selections = recordSelections(
        withReferences("edit", [
          { path, table: table.table.name, tableId, rowIds: ids.slice(0, 2) },
        ])
      )
      await read(true, 1)
      const update = {
        path,
        action: "update_rows" as const,
        selection: true,
        content: JSON.stringify(values("new")),
      }
      await expect(write(update)).rejects.toThrow("full selection")
      await read(true)
      const preview = await write({ ...update, preview: true })
      expect(
        (await agentChangeSet(session, preview.changeId))?.samples?.[0]
      ).toContain("new")
      expect(preview).toMatchObject({
        saved: false,
        preview: true,
        total: 2,
      })
      expect(await rows()).not.toContain("new")
      const changed = await write(update)
      expect(
        (await agentChangeSet(session, changed.changeId))?.diff
      ).toMatchObject({
        kind: "rows",
        rows: ids.slice(0, 2).map((id) => ({
          id,
          inserted: false,
          cells: expect.arrayContaining([
            expect.objectContaining({ after: "new" }),
          ]),
        })),
      })
      expect((await rows()).filter((v) => v === "new")).toHaveLength(2)
      await expect(
        agentChangeSet(session, changed.changeId, true, () => false)
      ).rejects.toThrow("unavailable")
      expect(
        (await agentChangeSet(session, changed.changeId, true))?.status
      ).toBe("undone")
      expect((await rows()).sort()).toEqual(["one", "three", "two"])
      await read(true)
      const again = await write(update)
      await session.callRuntime(sessionId, "updateRows", [
        tableId,
        [{ rowId: ids[0], fields: { [label.id]: "user" } }],
      ])
      await expect(
        agentChangeSet(session, again.changeId, true)
      ).rejects.toThrow("changed")
      expect(await rows()).toContain("user")
    })
)

it.skipIf(!existsSync(worker))(
  "undoes an exact text edit without overwriting later edits",
  () =>
    withTable(async (session) => {
      const id = session.canonical.id,
        path = "readme.md"
      await session.createTextFile(null, path, "original")
      const turn = {
        reads: new Map() as AgentReads,
        listed: new Map<string, string>(),
      }
      const edit = async () => {
        await readAgentSpace(
          session,
          id,
          { type: "space-read", id: 1, path },
          turn
        )
        return JSON.parse(
          (await writeAgentFile(
            session,
            id,
            {
              type: "space-write",
              operation: "save",
              path,
              id: 2,
              before: "original",
              content: "agent",
            },
            turn.reads,
            () => true
          ))!
        ).changeId
      }
      const firstEdit = await edit()
      expect((await agentChangeSet(session, firstEdit))?.diff).toEqual({
        kind: "text",
        before: "original",
        after: "agent",
      })
      await agentChangeSet(session, firstEdit, true)
      expect(await session.previewTextFile(path)).toMatchObject({
        content: "original",
      })
      const key = await edit()
      const file = await session.previewTextFile(path)
      if (file.type !== "text") throw Error("expected text")
      await session.saveTextFile({
        relativePath: path,
        expectedRevision: file.revision,
        content: "user",
      })
      await expect(agentChangeSet(session, key, true)).rejects.toThrow(
        "changed"
      )
      expect(await session.previewTextFile(path)).toMatchObject({
        content: "user",
      })
    })
)

it.skipIf(!existsSync(worker))(
  "commits agent row batches atomically, checks read IDs and preserves shared patches",
  () =>
    withTable(async (session) => {
      const id = session.canonical.id
      const path = "batch.eidos"
      await session.createEidosFile(null, path)
      const { snapshot, sessionId } = await session.openEidosFile(path)
      const table = snapshot.tables[0]
      const label = table.fields.find(
        (field) => !field.systemRole && field.writable !== false
      )!
      const turn = {
        reads: new Map() as AgentReads,
        listed: new Map<string, string>(),
      }
      const read = async () => {
        const result = await readAgentSpace(
          session,
          id,
          { type: "space-read", id: 1, path, options: { path, limit: 100 } },
          turn
        )
        if (!("attachment" in result)) throw Error("Expected table")
        return turn.reads.get(path)!.rows!
      }
      const write = (
        action: "insert_rows" | "update_rows",
        values: unknown,
        rowIds?: string[],
        allowed = () => true
      ) =>
        writeAgentFile(
          session,
          id,
          {
            type: "eidos-write",
            id: 2,
            path,
            change: { action, path, content: JSON.stringify(values), rowIds },
          },
          turn.reads,
          allowed
        )
      const values = (text: string) => ({ [label.name]: text })
      const rows = async () =>
        (
          await session.callRuntime(sessionId, "getPage", [
            table.table.id,
            0,
            100,
            {},
          ])
        ).rows
      await read()
      await expect(
        write("insert_rows", [values("A"), { missing: "B" }])
      ).rejects.toThrow("Record 2")
      expect(await rows()).toHaveLength(0)
      await expect(
        write("insert_rows", [values("A"), { [label.name]: { invalid: true } }])
      ).rejects.toThrow()
      expect(await rows()).toHaveLength(0)
      const inserted = await write("insert_rows", [values("A"), values("B")])
      expect(JSON.parse(inserted!)).toMatchObject({ inserted: 2, saved: true })
      await expect(write("insert_rows", [values("C")])).rejects.toThrow(
        "eidos_query"
      )
      const ids = await read()
      expect(ids).toHaveLength(2)
      const patch = ids.map((rowId, i) => ({
        rowId,
        fields: values("patch" + i),
      }))
      await expect(write("update_rows", [patch[0], patch[0]])).rejects.toThrow(
        "distinct"
      )
      await expect(
        write("update_rows", [patch[0], { ...patch[1], rowId: "other" }])
      ).rejects.toThrow("latest query")
      await expect(
        write("update_rows", patch, undefined, () => false)
      ).rejects.toThrow("unavailable")
      expect(
        (await rows()).map((r) => r[label.tableColumnName]).sort()
      ).toEqual(["A", "B"])
      await expect(
        write("update_rows", [
          patch[0],
          { rowId: ids[1], fields: { [label.name]: { invalid: true } } },
        ])
      ).rejects.toThrow()
      expect(
        (await rows()).map((r) => r[label.tableColumnName]).sort()
      ).toEqual(["A", "B"])
      expect(JSON.parse((await write("update_rows", patch))!)).toMatchObject({
        updated: 2,
      })
      for (const row of await rows())
        expect(row[label.tableColumnName]).toBe(
          "patch" + ids.indexOf(String(row._id))
        )
      await read()
      await write("update_rows", values("same"), ids)
      expect((await rows()).map((r) => r[label.tableColumnName])).toEqual([
        "same",
        "same",
      ])
      await read()
      await session.callRuntime(sessionId, "insertRow", [
        table.table.id,
        { [label.id]: "concurrent" },
      ])
      await expect(write("update_rows", patch)).rejects.toThrow("changed")
      expect(await rows()).toHaveLength(3)
      await read()
      const hundred = Array.from({ length: 100 }, (_, i) =>
        values("record " + i)
      )
      await expect(
        write("insert_rows", [...hundred, values("overflow")])
      ).rejects.toThrow("1-100")
      let checks = 0
      await expect(
        write("insert_rows", hundred, undefined, () => ++checks < 3)
      ).rejects.toThrow("unavailable")
      expect(checks).toBe(3)
      expect(await rows()).toHaveLength(3)
      expect(JSON.parse((await write("insert_rows", hundred))!)).toMatchObject({
        inserted: 100,
      })
      expect(
        (
          await session.callRuntime(sessionId, "getPage", [
            table.table.id,
            0,
            1,
            {},
          ])
        ).total
      ).toBe(103)
      const page = await read()
      expect(page).toHaveLength(100)
      expect(
        JSON.parse(
          (await write(
            "update_rows",
            page.map((rowId, i) => ({ rowId, fields: values("done " + i) }))
          ))!
        )
      ).toMatchObject({ updated: 100 })
      expect(
        new Set((await rows()).map((row) => row[label.tableColumnName]))
      ).toEqual(new Set(page.map((_, i) => "done " + i)))
    })
)
