import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SpaceSession } from "./space-session"
import { GraftClient } from "../graft/graft-client"
import { GraftInProcessTransport } from "../graft/graft-in-process-transport"
import {
  createFsMetaEidosFile,
  type FsMetaCustomField,
} from "../../runtime/fs-meta-file"
import { openEidosLiteFileRuntime } from "../../runtime/eidos-file-runtime"
import { SPACE_FILE_METADATA_PATH } from "../../shared/file-metadata"
import type { SparkFeature } from "../../shared/spark"

const alwaysCurrent = () => true

describe("SpaceSession agent file-metadata schema", () => {
  let temporary: string
  let root: string
  let userData: string
  let graft: GraftClient
  let session: SpaceSession | undefined
  let runtime: Awaited<ReturnType<typeof openEidosLiteFileRuntime>> | undefined
  let routedCall: (
    sessionId: string,
    method: string,
    args: unknown[]
  ) => Promise<unknown>
  let sparkAllowed = false
  const requireSparkFeature = vi.fn(
    async (_feature: SparkFeature): Promise<void> => {
      if (!sparkAllowed) throw new Error("Activate Spark")
    }
  )

  async function createSessionWithCatalog(customFields?: FsMetaCustomField[]) {
    if (customFields) {
      await fs.mkdir(path.join(root, ".eidos"), { recursive: true })
      createFsMetaEidosFile(path.join(root, SPACE_FILE_METADATA_PATH), {
        root: "..",
        customFields,
      })
    }
    session = await SpaceSession.create(root, userData, {
      graft,
      requireSparkFeature,
    })
    vi.spyOn(session.runtimePool, "open").mockImplementation(
      async (relativePath) => {
        if (runtime) {
          try {
            await runtime.source.getSnapshot()
          } catch {
            runtime = undefined
          }
        }
        runtime ??= await openEidosLiteFileRuntime(
          path.join(root, relativePath)
        )
        return {
          sessionId: "agent-meta",
          relativePath,
          readOnly: false,
          snapshot: await runtime.source.getSnapshot(),
        }
      }
    )
    routedCall = async (_sessionId, method, args) => {
      const source = runtime!.source as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >
      if (method === "getExternalChangeProbe")
        return { connectionId: "agent-meta", dataVersion: "1" }
      if (typeof source[method] === "function")
        return await source[method]!(...args)
      throw new Error(`Unexpected runtime method ${method}`)
    }
    vi.spyOn(session.runtimePool, "call").mockImplementation(
      async (sessionId, method, args) =>
        (await routedCall(sessionId, method, args as unknown[])) as never
    )
    // Read-only filemeta stand-in: patchAgentFileMeta writes through the
    // canonical Runtime and only reads values back here.
    vi.spyOn(session.runtimePool, "filemeta").mockImplementation(
      async (relativePath, _namespace, patch) => {
        if (patch)
          throw new Error("agent patch must not use the plugin filemeta write")
        const snapshot = await runtime!.source.getSnapshot()
        const table = snapshot.tables.find(
          ({ table }) => table.settings?.vtabModule === "fs_meta"
        )!
        const row = (await runtime!.source.getRow(
          table.table.id,
          relativePath
        )) as Record<string, unknown> | null
        if (!row) throw new Error("File does not exist")
        const values: Record<string, unknown> = {}
        for (const field of table.fields) {
          const key = String(
            field.settings?.vtabStorageKey ??
              field.physicalName ??
              field.tableColumnName
          )
          const value = row[field.id]
          if (value !== null && value !== undefined) values[key] = value
        }
        return values as never
      }
    )
  }

  async function readRowValue(fieldName: string) {
    const snapshot = await runtime!.source.getSnapshot()
    const table = snapshot.tables[0]!
    const field = table.fields.find((f) => f.name === fieldName)!
    const row = (await runtime!.source.getRow(
      table.table.id,
      "note.txt"
    )) as Record<string, unknown>
    return row[field.id]
  }

  beforeEach(async () => {
    temporary = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "agent-meta-"))
    )
    root = path.join(temporary, "space")
    userData = path.join(temporary, "profile")
    await fs.mkdir(root, { recursive: true })
    await fs.writeFile(path.join(root, "note.txt"), "hello")
    graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
    sparkAllowed = false
    requireSparkFeature.mockClear()
  })

  afterEach(async () => {
    await runtime?.close().catch(() => {})
    await session?.close().catch(() => {})
    await graft.close()
    await fs.rm(temporary, { recursive: true, force: true })
  })

  it("reports unconfigured without creating a catalog and refuses writes", async () => {
    await createSessionWithCatalog()
    await expect(session!.getAgentFileMetaSchema()).resolves.toEqual({
      configured: false,
      fields: [],
    })
    await expect(
      fs.stat(path.join(root, SPACE_FILE_METADATA_PATH))
    ).rejects.toMatchObject({ code: "ENOENT" })
    await expect(
      session!.patchAgentFileMeta(
        "note.txt",
        { set: { tags: [] } },
        alwaysCurrent
      )
    ).rejects.toThrow(/not configured/)
  })

  it("exposes configured fields and writes through the canonical Runtime", async () => {
    await createSessionWithCatalog([
      {
        name: "tags",
        type: "multi-select",
        settings: {
          options: [
            { name: "work", color: "blue" },
            { name: "home", color: "green" },
          ],
        },
      },
      { name: "rating", type: "integer" },
      {
        name: "status",
        type: "select",
        settings: { options: [{ name: "done", color: "green" }] },
      },
    ])
    const schema = await session!.getAgentFileMetaSchema()
    expect(schema.configured).toBe(true)
    expect(schema.fields).toContainEqual(
      expect.objectContaining({
        key: "tags",
        type: "multi-select",
        writable: true,
        options: ["work", "home"],
      })
    )
    expect(schema.fields.some((f) => f.key === "path")).toBe(false)

    sparkAllowed = true
    const values = await session!.patchAgentFileMeta(
      "note.txt",
      { set: { tags: ["work", "home"], rating: 4, status: "done" } },
      alwaysCurrent
    )
    expect(values).toMatchObject({
      tags: '["work","home"]',
      rating: "4",
      status: "done",
    })
    expect(await readRowValue("tags")).toBe('["work","home"]')
  })

  it("refuses invalid, stale and unlicensed writes without side effects", async () => {
    await createSessionWithCatalog([
      { name: "rating", type: "integer" },
      {
        name: "tags",
        type: "multi-select",
        settings: { options: [{ name: "work", color: "blue" }] },
      },
    ])
    sparkAllowed = true
    await session!.patchAgentFileMeta(
      "note.txt",
      { set: { rating: 3 } },
      alwaysCurrent
    )
    expect(await readRowValue("rating")).toBe("3")

    for (const [patch, pattern] of [
      [{ set: { tags: ["nope"] } }, /INVALID_REQUEST/],
      [{ set: { unknown: 1 } }, /Unknown file metadata field/],
    ] satisfies [Parameters<SpaceSession["patchAgentFileMeta"]>[1], RegExp][]) {
      await expect(
        session!.patchAgentFileMeta("note.txt", patch, alwaysCurrent)
      ).rejects.toThrow(pattern)
    }
    await expect(
      session!.patchAgentFileMeta(
        "note.txt",
        { set: { rating: 5 } },
        () => false
      )
    ).rejects.toThrow(/PERMISSION_DENIED/)

    // External write after the schema snapshot bumps the revision before
    // updateRow runs; the beforeMutation guard must refuse the stale write.
    const snapshot = await runtime!.source.getSnapshot()
    const ratingField = snapshot.tables[0]!.fields.find(
      (f) => f.name === "rating"
    )!
    const delegate = routedCall
    routedCall = async (sessionId, method, args) => {
      if (method === "getRow") {
        await runtime!.source.updateRow(
          snapshot.tables[0]!.table.id,
          "note.txt",
          {
            [ratingField.id]: 4,
          }
        )
      }
      return delegate(sessionId, method, args)
    }
    await expect(
      session!.patchAgentFileMeta(
        "note.txt",
        { set: { rating: 5 } },
        alwaysCurrent
      )
    ).rejects.toThrow(/read the schema again/)
    routedCall = delegate
    expect(await readRowValue("rating")).toBe("4")

    sparkAllowed = false
    await expect(
      session!.patchAgentFileMeta(
        "note.txt",
        { set: { rating: 5 } },
        alwaysCurrent
      )
    ).rejects.toThrow(/Spark/)
    expect(await readRowValue("rating")).toBe("4")
  })

  it("returns latest values when access expires only after the write lands", async () => {
    await createSessionWithCatalog([{ name: "rating", type: "integer" }])
    sparkAllowed = true
    let expired = false
    const delegate = routedCall
    routedCall = async (sessionId, method, args) => {
      const result = await delegate(sessionId, method, args)
      if (method === "updateRow") expired = true
      return result
    }
    const values = await session!.patchAgentFileMeta(
      "note.txt",
      { set: { rating: 5 } },
      () => !expired
    )
    expect(expired).toBe(true)
    expect(values).toMatchObject({ rating: "5" })
  })
})
