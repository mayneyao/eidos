import { describe, expect, it, vi } from "vitest"
import { xmetaTools, type XmetaRequest } from "./pi-xmeta-tools"

function setup(opts?: { writable?: boolean; inspectionOnly?: boolean }) {
  const readPaths = new Set<string>()
  const requests: Array<Omit<XmetaRequest, "id">> = []
  const request = vi.fn(async (payload: Omit<XmetaRequest, "id">) => {
    requests.push(payload)
    if (payload.type === "xmeta-query" && payload.path === undefined)
      return JSON.stringify({
        configured: true,
        fields: [
          { name: "Status", key: "status", type: "TEXT", writable: true },
        ],
      })
    return JSON.stringify({ path: payload.path, values: { status: "Active" } })
  })
  const tools = xmetaTools({
    request,
    writable: () => opts?.writable ?? true,
    inspectionOnly: opts?.inspectionOnly ?? false,
    readPaths: () => readPaths,
  })
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  return { tools, byName, requests, request, readPaths }
}

describe("xmeta desktop tools", () => {
  it("query sends xmeta-query and records the read path", async () => {
    const { byName, requests, readPaths } = setup()
    const tool = byName.get("xmeta_query")!
    const result = await tool.execute(
      "1",
      { path: "notes/a.md" },
      undefined,
      () => {},
      {} as never
    )
    expect(requests).toEqual([{ type: "xmeta-query", path: "notes/a.md" }])
    expect(result.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({
          configured: false,
          fields: [],
          path: "notes/a.md",
          values: { status: "Active" },
        }),
      },
    ])
    expect(readPaths.has("notes/a.md")).toBe(true)
  })

  it("query without path returns only the schema and does not authorize mutation", async () => {
    const { byName, requests, request, readPaths } = setup()
    const result = await byName
      .get("xmeta_query")!
      .execute("1", {}, undefined, () => {}, {} as never)
    expect(requests).toEqual([{ type: "xmeta-query" }])
    expect(result.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({
          configured: true,
          fields: [
            { name: "Status", key: "status", type: "TEXT", writable: true },
          ],
        }),
      },
    ])
    expect(result.details).toMatchObject({ configured: true })
    expect(readPaths.size).toBe(0)
    await expect(
      byName
        .get("xmeta_mutate")!
        .execute(
          "2",
          { path: "notes/a.md", set: { status: "Active" } },
          undefined,
          () => {},
          {} as never
        )
    ).rejects.toThrow("READ_REQUIRED")
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("query with path merges schema fields when the host provides them", async () => {
    const readPaths = new Set<string>()
    const tools = xmetaTools({
      request: async () =>
        JSON.stringify({
          configured: true,
          fields: [
            { name: "Status", key: "status", type: "TEXT", writable: false },
          ],
          path: "notes/a.md",
          values: { status: "Active" },
        }),
      writable: () => true,
      inspectionOnly: false,
      readPaths: () => readPaths,
    })
    const result = await tools
      .find((tool) => tool.name === "xmeta_query")!
      .execute("1", { path: "notes/a.md" }, undefined, () => {}, {} as never)
    expect(result.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({
          configured: true,
          fields: [
            { name: "Status", key: "status", type: "TEXT", writable: false },
          ],
          path: "notes/a.md",
          values: { status: "Active" },
        }),
      },
    ])
    expect(readPaths.has("notes/a.md")).toBe(true)
  })

  it("schema-only query forwards inspectionOnly without a path", async () => {
    const { byName, requests } = setup({ inspectionOnly: true })
    await byName
      .get("xmeta_query")!
      .execute("1", {}, undefined, () => {}, {} as never)
    expect(requests).toEqual([{ type: "xmeta-query", inspectionOnly: true }])
  })

  it("mutate requires a same-turn query first", async () => {
    const { byName, request } = setup()
    const mutate = byName.get("xmeta_mutate")!
    await expect(
      mutate.execute(
        "2",
        { path: "notes/a.md", set: { status: "Active" } },
        undefined,
        () => {},
        {} as never
      )
    ).rejects.toThrow("READ_REQUIRED")
    expect(request).not.toHaveBeenCalled()
  })

  it("mutate patches after query and returns latest values", async () => {
    const { byName, requests } = setup()
    await byName
      .get("xmeta_query")!
      .execute("1", { path: "notes/a.md" }, undefined, () => {}, {} as never)
    const result = await byName
      .get("xmeta_mutate")!
      .execute(
        "2",
        { path: "notes/a.md", set: { rating: 5 }, remove: ["draft"] },
        undefined,
        () => {},
        {} as never
      )
    expect(requests.at(-1)).toEqual({
      type: "xmeta-mutate",
      path: "notes/a.md",
      set: { rating: 5 },
      remove: ["draft"],
    })
    expect(result.content[0]).toMatchObject({
      text: JSON.stringify({
        path: "notes/a.md",
        values: { status: "Active" },
      }),
    })
  })

  it("read-only writable=false denies mutate at execution", async () => {
    const { byName, request } = setup({ writable: false })
    await byName
      .get("xmeta_query")!
      .execute("1", { path: "notes/a.md" }, undefined, () => {}, {} as never)
    await expect(
      byName
        .get("xmeta_mutate")!
        .execute(
          "2",
          { path: "notes/a.md", set: { rating: 5 } },
          undefined,
          () => {},
          {} as never
        )
    ).rejects.toThrow("PERMISSION_DENIED")
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("inspectionOnly exposes only xmeta_query with inspectionOnly flag", async () => {
    const { tools, byName, requests } = setup({ inspectionOnly: true })
    expect(tools.map((tool) => tool.name)).toEqual(["xmeta_query"])
    await byName
      .get("xmeta_query")!
      .execute("1", { path: "notes/a.md" }, undefined, () => {}, {} as never)
    expect(requests).toEqual([
      { type: "xmeta-query", path: "notes/a.md", inspectionOnly: true },
    ])
  })

  it("rejects hidden, escaping and .eidos paths before any host request", async () => {
    const { byName, request } = setup()
    for (const path of [
      "../secret.md",
      ".graft/history",
      "data.eidos",
      "/abs/path.md",
      ".",
    ]) {
      await expect(
        byName
          .get("xmeta_query")!
          .execute("1", { path }, undefined, () => {}, {} as never)
      ).rejects.toThrow()
    }
    expect(request).not.toHaveBeenCalled()
  })

  it("rejects invalid patches: empty, conflicting and non-JSON values", async () => {
    const { byName, request } = setup()
    await byName
      .get("xmeta_query")!
      .execute("1", { path: "notes/a.md" }, undefined, () => {}, {} as never)
    const mutate = byName.get("xmeta_mutate")!
    await expect(
      mutate.execute(
        "2",
        { path: "notes/a.md" },
        undefined,
        () => {},
        {} as never
      )
    ).rejects.toThrow("INVALID_PATCH")
    await expect(
      mutate.execute(
        "3",
        { path: "notes/a.md", set: { a: 1 }, remove: ["a"] },
        undefined,
        () => {},
        {} as never
      )
    ).rejects.toThrow("INVALID_PATCH")
    await expect(
      mutate.execute(
        "4",
        { path: "notes/a.md", set: { rating: Number.NaN } },
        undefined,
        () => {},
        {} as never
      )
    ).rejects.toThrow("INVALID_PATCH")
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("surfaces plain host errors unchanged", async () => {
    const readPaths = new Set<string>()
    const tools = xmetaTools({
      request: async () => "Activate Spark to edit file metadata",
      writable: () => true,
      inspectionOnly: false,
      readPaths: () => readPaths,
    })
    const query = tools.find((tool) => tool.name === "xmeta_query")!
    await expect(
      query.execute(
        "1",
        { path: "notes/a.md" },
        undefined,
        () => {},
        {} as never
      )
    ).rejects.toThrow("Activate Spark")
  })
})
