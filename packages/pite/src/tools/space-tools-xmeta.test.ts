import { describe, expect, it, vi } from "vitest"
import type { ApprovalHost } from "../hosts/approval-host"
import type { SpaceHost } from "../hosts/space-host"
import type { FileMetaPatch } from "@eidos.space/plugin-sdk"
import type { SpaceAccessMode } from "../protocol/schema"
import { createSpaceTools, resolveXmetaExposure } from "./space-tools"

function makeHost(overrides: Partial<SpaceHost> = {}): SpaceHost & {
  readFileMeta: ReturnType<typeof vi.fn>
  patchFileMeta: ReturnType<typeof vi.fn>
  getInfo: ReturnType<typeof vi.fn>
  listInventory: ReturnType<typeof vi.fn>
  getFileMetaSchema: ReturnType<typeof vi.fn>
} {
  const meta: Record<string, string> = { status: "draft" }
  const readFileMeta = vi.fn(async () => ({ ...meta }))
  const patchFileMeta = vi.fn(
    async (_spaceId: string, _path: string, patch: FileMetaPatch) => {
      if (patch.set) Object.assign(meta, patch.set)
      for (const key of patch.remove ?? []) delete meta[key]
      return { ...meta }
    }
  )
  const getInfo = vi.fn(async () => ({
    spaceId: "sp1",
    name: "Demo",
    readOnly: false,
    hasLocalHistory: false,
    xmeta: true,
  }))
  const listInventory = vi.fn(async () => ({
    space: "Demo",
    files: ["notes/todo.md"],
    directories: ["notes"],
  }))
  const fields = [
    {
      name: "Status",
      key: "status",
      type: "select",
      writable: true,
      options: ["draft", "done"],
    },
    { name: "Rating", key: "rating", type: "rating", writable: true, max: 5 },
    {
      name: "Tags",
      key: "tags",
      type: "tags",
      writable: true,
      options: ["a", "b"],
    },
    { name: "Done", key: "done", type: "checkbox", writable: true },
    { name: "Size", key: "size", type: "number", writable: false },
  ]
  const getFileMetaSchema = vi.fn(async () => ({
    configured: true,
    fields,
  }))
  const host = {
    getInfo,
    listInventory,
    readFileMeta,
    patchFileMeta,
    getFileMetaSchema,
    ...overrides,
  } as unknown as SpaceHost & {
    readFileMeta: ReturnType<typeof vi.fn>
    patchFileMeta: ReturnType<typeof vi.fn>
    getInfo: ReturnType<typeof vi.fn>
    listInventory: ReturnType<typeof vi.fn>
    getFileMetaSchema: ReturnType<typeof vi.fn>
  }
  return host
}

function makeTools(
  host: SpaceHost,
  accessRef: { mode: SpaceAccessMode },
  opts: { spaceReadOnly?: boolean } = {}
) {
  const approvalHost = {
    requestApproval: vi.fn(async () => {
      throw new Error("not used")
    }),
  } as unknown as ApprovalHost
  const tools = createSpaceTools({
    threadId: "t1",
    turnId: "turn1",
    spaceId: "sp1",
    spaceHost: host,
    approvalHost,
    blobStore: {} as never,
    access: () => accessRef.mode,
    spaceReadOnly: () => opts.spaceReadOnly === true,
    activeSkill: () => undefined,
    dirtyPaths: () => [],
    selections: () => [],
    supportsImageInput: () => false,
    textRevisions: new Map(),
    eidosPreconditions: new Map(),
  })
  const byName = new Map(tools.map((t) => [t.name, t]))
  return byName
}

async function run(tool: { execute: Function }, args: unknown) {
  return tool.execute("call1", args, undefined, undefined, undefined)
}

describe("xmeta tools", () => {
  it("reads meta for existing file and writes after same-turn read", async () => {
    const host = makeHost()
    const accessRef = { mode: "full" as SpaceAccessMode }
    const tools = makeTools(host, accessRef)
    const query = tools.get("xmeta_query")!
    const mutate = tools.get("xmeta_mutate")!

    const readRes = (await run(query, { path: "notes/todo.md" })) as {
      content: { text: string }[]
    }
    expect(JSON.parse(readRes.content[0]!.text)).toEqual({
      path: "notes/todo.md",
      values: { status: "draft" },
      configured: true,
      fields: expect.any(Array),
    })
    expect(host.listInventory).not.toHaveBeenCalled()

    const writeRes = (await run(mutate, {
      path: "notes/todo.md",
      set: { rating: 5 },
      remove: ["status"],
    })) as { content: { text: string }[] }
    expect(JSON.parse(writeRes.content[0]!.text)).toEqual({
      path: "notes/todo.md",
      values: { rating: 5 },
    })
    expect(host.patchFileMeta).toHaveBeenCalledWith("sp1", "notes/todo.md", {
      set: { rating: 5 },
      remove: ["status"],
    })
    expect(host.listInventory).not.toHaveBeenCalled()
  })

  it("requires same-turn read before mutate", async () => {
    const host = makeHost()
    const tools = makeTools(host, { mode: "write" })
    await expect(
      run(tools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 1 },
      })
    ).rejects.toThrow(/READ_REQUIRED/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()
  })

  it("denies mutate in read access and for read-only Space", async () => {
    const host = makeHost()
    const readTools = makeTools(host, { mode: "read" })
    await run(readTools.get("xmeta_query")!, { path: "notes/todo.md" })
    await expect(
      run(readTools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 1 },
      })
    ).rejects.toThrow(/PERMISSION_DENIED/)

    const roTools = makeTools(host, { mode: "full" }, { spaceReadOnly: true })
    await run(roTools.get("xmeta_query")!, { path: "notes/todo.md" })
    await expect(
      run(roTools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 1 },
      })
    ).rejects.toThrow(/PERMISSION_DENIED/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()
  })

  it("denies query when access is none and when host lacks capability", async () => {
    const host = makeHost()
    const noneTools = makeTools(host, { mode: "none" })
    await expect(
      run(noneTools.get("xmeta_query")!, { path: "notes/todo.md" })
    ).rejects.toThrow(/PERMISSION_DENIED/)

    const bare = makeHost()
    delete (bare as { readFileMeta?: unknown }).readFileMeta
    delete (bare as { patchFileMeta?: unknown }).patchFileMeta
    const bareTools = makeTools(bare, { mode: "write" })
    await expect(
      run(bareTools.get("xmeta_query")!, { path: "notes/todo.md" })
    ).rejects.toThrow(/XMETA_UNSUPPORTED/)
    await expect(
      run(bareTools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 1 },
      })
    ).rejects.toThrow(/XMETA_UNSUPPORTED/)
  })

  it("rejects illegal paths, internal dirs, missing files and invalid patches", async () => {
    const host = makeHost()
    const tools = makeTools(host, { mode: "write" })
    const query = tools.get("xmeta_query")!
    const mutate = tools.get("xmeta_mutate")!

    await expect(run(query, { path: ".hidden/todo.md" })).rejects.toThrow()
    await expect(run(query, { path: ".env" })).rejects.toThrow()
    await expect(run(query, { path: "notes/.env" })).rejects.toThrow()
    await expect(run(query, { path: "notes\\todo.md" })).rejects.toThrow()
    await expect(run(query, { path: "../todo.md" })).rejects.toThrow()
    await expect(run(query, { path: "data.eidos" })).rejects.toThrow()
    expect(host.readFileMeta).not.toHaveBeenCalled()
    expect(host.listInventory).not.toHaveBeenCalled()

    await run(query, { path: "notes/todo.md" })
    await expect(
      run(mutate, { path: "notes/todo.md", set: { a: 1 }, remove: ["a"] })
    ).rejects.toThrow(/both set and removed/)
    await expect(run(mutate, { path: "notes/todo.md" })).rejects.toThrow(
      /at least one/
    )
    await expect(
      run(mutate, {
        path: "notes/todo.md",
        set: { bad: Number.NaN },
      })
    ).rejects.toThrow(/finite/)
    await expect(
      run(mutate, { path: "notes/todo.md", set: { " x": 1 } })
    ).rejects.toThrow(/Invalid file metadata key/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()
  })

  it("enforces live permission downgrade at execution time", async () => {
    const host = makeHost()
    const accessRef = { mode: "write" as SpaceAccessMode }
    const tools = makeTools(host, accessRef)
    await run(tools.get("xmeta_query")!, { path: "notes/todo.md" })
    accessRef.mode = "read"
    await expect(
      run(tools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 2 },
      })
    ).rejects.toThrow(/PERMISSION_DENIED/)
    accessRef.mode = "none"
    await expect(
      run(tools.get("xmeta_query")!, { path: "notes/todo.md" })
    ).rejects.toThrow(/PERMISSION_DENIED/)
  })

  it("mutate rechecks write permission after schema await (downgrade during schema fetch)", async () => {
    const host = makeHost()
    const accessRef = { mode: "write" as SpaceAccessMode }
    const tools = makeTools(host, accessRef)
    await run(tools.get("xmeta_query")!, { path: "notes/todo.md" })
    host.getFileMetaSchema.mockImplementationOnce(async () => {
      accessRef.mode = "read"
      return {
        configured: true,
        fields: [
          {
            name: "Rating",
            key: "rating",
            type: "rating",
            writable: true,
            max: 5,
          },
        ],
      }
    })
    await expect(
      run(tools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 4 },
      })
    ).rejects.toThrow(/PERMISSION_DENIED/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()
  })

  it("exposure: mutate only with both host methods, writable info/thread and write access", () => {
    const base = {
      xmeta: true,
      infoReadOnly: false,
      hasReadFileMeta: true,
      hasPatchFileMeta: true,
      hasFileMetaSchema: true,
      threadReadOnly: false,
      access: "write" as SpaceAccessMode,
    }
    expect(resolveXmetaExposure(base)).toEqual({ query: true, mutate: true })
    expect(resolveXmetaExposure({ ...base, access: "full" })).toEqual({
      query: true,
      mutate: true,
    })
    expect(resolveXmetaExposure({ ...base, hasFileMetaSchema: false })).toEqual(
      { query: true, mutate: false }
    )
    expect(
      resolveXmetaExposure({
        ...base,
        hasFileMetaSchema: undefined as unknown as boolean,
      })
    ).toEqual({ query: true, mutate: false })
    expect(resolveXmetaExposure({ ...base, access: "read" })).toEqual({
      query: true,
      mutate: false,
    })
    expect(resolveXmetaExposure({ ...base, access: "none" })).toEqual({
      query: false,
      mutate: false,
    })
    expect(resolveXmetaExposure({ ...base, xmeta: false })).toEqual({
      query: false,
      mutate: false,
    })
    expect(resolveXmetaExposure({ ...base, hasReadFileMeta: false })).toEqual({
      query: false,
      mutate: false,
    })
    expect(resolveXmetaExposure({ ...base, hasPatchFileMeta: false })).toEqual({
      query: true,
      mutate: false,
    })
    expect(resolveXmetaExposure({ ...base, infoReadOnly: true })).toEqual({
      query: true,
      mutate: false,
    })
    expect(resolveXmetaExposure({ ...base, threadReadOnly: true })).toEqual({
      query: true,
      mutate: false,
    })
  })

  it("schema-only query does not authorize mutate; field validation blocks illegal writes", async () => {
    const host = makeHost()
    const tools = makeTools(host, { mode: "write" })
    const schemaRes = (await run(tools.get("xmeta_query")!, {})) as {
      content: { text: string }[]
    }
    const body = JSON.parse(schemaRes.content[0]!.text)
    expect(body.configured).toBe(true)
    expect(body.fields).toHaveLength(5)
    expect(body).not.toHaveProperty("path")
    expect(host.readFileMeta).not.toHaveBeenCalled()
    await expect(
      run(tools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 1 },
      })
    ).rejects.toThrow(/READ_REQUIRED/)

    await run(tools.get("xmeta_query")!, { path: "notes/todo.md" })
    const mutate = tools.get("xmeta_mutate")!
    await expect(
      run(mutate, { path: "notes/todo.md", set: { nope: 1 } })
    ).rejects.toThrow(/Unknown field/)
    await expect(
      run(mutate, { path: "notes/todo.md", set: { size: 3 } })
    ).rejects.toThrow(/not writable/)
    await expect(
      run(mutate, { path: "notes/todo.md", remove: ["size"] })
    ).rejects.toThrow(/not writable/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()
  })

  it("unconfigured schema allows reading a file but blocks writes", async () => {
    const host = makeHost()
    host.getFileMetaSchema.mockResolvedValue({
      configured: false,
      fields: [],
    })
    const tools = makeTools(host, { mode: "write" })
    const res = (await run(tools.get("xmeta_query")!, {
      path: "notes/todo.md",
    })) as { content: { text: string }[] }
    expect(JSON.parse(res.content[0]!.text)).toMatchObject({
      configured: false,
      fields: [],
      path: "notes/todo.md",
      values: { status: "draft" },
    })
    await expect(
      run(tools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 1 },
      })
    ).rejects.toThrow(/XMETA_NOT_CONFIGURED/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()
  })

  it("old host without schema method: query still reads, mutate is blocked (no blind writes)", async () => {
    const host = makeHost()
    delete (host as { getFileMetaSchema?: unknown }).getFileMetaSchema
    const tools = makeTools(host, { mode: "write" })
    const res = (await run(tools.get("xmeta_query")!, {
      path: "notes/todo.md",
    })) as { content: { text: string }[] }
    expect(JSON.parse(res.content[0]!.text)).toEqual({
      configured: false,
      fields: [],
      path: "notes/todo.md",
      values: { status: "draft" },
    })
    await expect(run(tools.get("xmeta_query")!, {})).resolves.toBeTruthy()
    await expect(
      run(tools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 1 },
      })
    ).rejects.toThrow(/does not provide a file metadata schema/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()
  })

  it("query overlays writable with live write permission and rechecks after schema await", async () => {
    const host = makeHost()
    const accessRef = { mode: "write" as SpaceAccessMode }
    const tools = makeTools(host, accessRef)
    const schemaBody = async (args: unknown) => {
      const res = (await run(tools.get("xmeta_query")!, args)) as {
        content: { text: string }[]
      }
      return JSON.parse(res.content[0]!.text)
    }
    expect(
      (await schemaBody({})).fields.find(
        (f: { key: string }) => f.key === "status"
      ).writable
    ).toBe(true)

    accessRef.mode = "read"
    expect(
      (await schemaBody({})).fields.every(
        (f: { writable: boolean }) => !f.writable
      )
    ).toBe(true)
    const fileBody = await schemaBody({ path: "notes/todo.md" })
    expect(fileBody.values).toEqual({ status: "draft" })
    expect(
      fileBody.fields.every((f: { writable: boolean }) => !f.writable)
    ).toBe(true)

    // Downgrade while schema is being fetched: writable must reflect post-await access.
    accessRef.mode = "write"
    host.getFileMetaSchema.mockImplementationOnce(async () => {
      accessRef.mode = "read"
      return {
        configured: true,
        fields: [
          {
            name: "Status",
            key: "status",
            type: "select",
            writable: true,
            options: ["draft"],
          },
        ],
      }
    })
    expect(
      (await schemaBody({})).fields.every(
        (f: { writable: boolean }) => !f.writable
      )
    ).toBe(true)
  })

  it("query with info.readOnly overlays writable=false even in write access", async () => {
    const host = makeHost()
    host.getInfo.mockResolvedValue({
      spaceId: "sp1",
      name: "Demo",
      readOnly: true,
      hasLocalHistory: false,
      xmeta: true,
    })
    const tools = makeTools(host, { mode: "write" })
    const res = (await run(tools.get("xmeta_query")!, {
      path: "notes/todo.md",
    })) as { content: { text: string }[] }
    const body = JSON.parse(res.content[0]!.text)
    expect(body.fields.every((f: { writable: boolean }) => !f.writable)).toBe(
      true
    )
    expect(body.values).toEqual({ status: "draft" })
  })

  it("execution: getInfo checked before access, info readOnly blocks mutate after await", async () => {
    const host = makeHost()
    const accessRef = { mode: "write" as SpaceAccessMode }
    const tools = makeTools(host, accessRef)
    await run(tools.get("xmeta_query")!, { path: "notes/todo.md" })
    host.getInfo.mockResolvedValueOnce({
      spaceId: "sp1",
      name: "Demo",
      readOnly: true,
      hasLocalHistory: false,
      xmeta: true,
    })
    await expect(
      run(tools.get("xmeta_mutate")!, {
        path: "notes/todo.md",
        set: { rating: 3 },
      })
    ).rejects.toThrow(/PERMISSION_DENIED/)
    expect(host.patchFileMeta).not.toHaveBeenCalled()

    host.getInfo.mockResolvedValueOnce({
      spaceId: "sp1",
      name: "Demo",
      readOnly: false,
      hasLocalHistory: false,
      xmeta: false,
    })
    await expect(
      run(tools.get("xmeta_query")!, { path: "notes/todo.md" })
    ).rejects.toThrow(/XMETA_UNSUPPORTED/)
    expect(host.listInventory).not.toHaveBeenCalled()
  })
})
