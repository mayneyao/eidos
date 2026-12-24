import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  agentXmetaErrorMessage,
  mutateAgentFileMeta,
  queryAgentFileMeta,
  type XmetaSession,
} from "./agent-xmeta"

describe("agent xmeta bridge", () => {
  let root: string
  let readFileMeta: ReturnType<typeof vi.fn<XmetaSession["readFileMeta"]>>
  let patchFileMeta: ReturnType<typeof vi.fn<XmetaSession["patchFileMeta"]>>
  let patchAgentFileMeta: ReturnType<
    typeof vi.fn<XmetaSession["patchAgentFileMeta"]>
  >
  let getAgentFileMetaSchema: ReturnType<
    typeof vi.fn<XmetaSession["getAgentFileMetaSchema"]>
  >
  let session: XmetaSession

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), "agent-xmeta-")))
    await writeFile(path.join(root, "note.txt"), "hello")
    await mkdir(path.join(root, "folder"))
    readFileMeta = vi.fn<XmetaSession["readFileMeta"]>(async () => ({
      status: "review",
      rating: 3,
    }))
    patchFileMeta = vi.fn<XmetaSession["patchFileMeta"]>(async () => ({
      status: "done",
      rating: 3,
    }))
    patchAgentFileMeta = vi.fn<XmetaSession["patchAgentFileMeta"]>(
      async () => ({
        status: "done",
        rating: 3,
      })
    )
    getAgentFileMetaSchema = vi.fn<XmetaSession["getAgentFileMetaSchema"]>(
      async () => ({
        configured: true,
        fields: [
          { name: "Status", key: "status", type: "select", writable: true },
          { name: "Rating", key: "rating", type: "rating", writable: true },
        ],
      })
    )
    session = {
      canonical: { root },
      readOnly: false,
      readFileMeta,
      patchFileMeta,
      patchAgentFileMeta,
      getAgentFileMetaSchema,
    }
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it("queries one existing file in the fixed namespace and returns values", async () => {
    await expect(
      queryAgentFileMeta(session, {
        type: "xmeta-query",
        id: 1,
        path: "./note.txt",
      })
    ).resolves.toEqual({
      configured: true,
      fields: [
        { name: "Status", key: "status", type: "select", writable: false },
        { name: "Rating", key: "rating", type: "rating", writable: false },
      ],
      path: "note.txt",
      values: { status: "review", rating: 3 },
    })
    expect(readFileMeta).toHaveBeenCalledWith("note.txt", "space.eidos.meta")
  })

  it("returns schema only without a path and never reads a file", async () => {
    await expect(
      queryAgentFileMeta(
        session,
        { type: "xmeta-query", id: 13 },
        () => true,
        true
      )
    ).resolves.toEqual({
      configured: true,
      fields: [
        { name: "Status", key: "status", type: "select", writable: true },
        { name: "Rating", key: "rating", type: "rating", writable: true },
      ],
    })
    expect(readFileMeta).not.toHaveBeenCalled()
  })

  it("reports an unconfigured schema without a path", async () => {
    getAgentFileMetaSchema.mockResolvedValueOnce({
      configured: false,
      fields: [],
    })
    await expect(
      queryAgentFileMeta(session, { type: "xmeta-query", id: 14 })
    ).resolves.toEqual({ configured: false, fields: [] })
  })

  it("rechecks currency after the schema await for schema-only queries", async () => {
    let current = true
    getAgentFileMetaSchema.mockImplementationOnce(async () => {
      current = false
      return {
        configured: true,
        fields: [
          { name: "Status", key: "status", type: "select", writable: true },
        ],
      }
    })
    const error = await queryAgentFileMeta(
      session,
      { type: "xmeta-query", id: 15 },
      () => current,
      true
    ).catch((e: unknown) => e)
    expect(agentXmetaErrorMessage(error)).toMatch(/PERMISSION_DENIED/)
    expect(readFileMeta).not.toHaveBeenCalled()
  })

  it("downgrades writable when the Space becomes read-only during the schema await", async () => {
    getAgentFileMetaSchema.mockImplementationOnce(async () => {
      session.readOnly = true
      return {
        configured: true,
        fields: [
          { name: "Status", key: "status", type: "select", writable: true },
        ],
      }
    })
    await expect(
      queryAgentFileMeta(
        session,
        { type: "xmeta-query", id: 16 },
        () => true,
        true
      )
    ).resolves.toEqual({
      configured: true,
      fields: [
        { name: "Status", key: "status", type: "select", writable: false },
      ],
    })
    // A concrete file read still succeeds on a read-only Space.
    await expect(
      queryAgentFileMeta(session, {
        type: "xmeta-query",
        id: 17,
        path: "note.txt",
      })
    ).resolves.toMatchObject({ path: "note.txt" })
  })

  it("rejects missing, directory, root and internal paths", async () => {
    for (const relPath of [
      "missing.txt",
      "folder",
      ".",
      "note.eidos",
      ".eidos/config.json",
      ".graft/state",
      ".hidden/note.txt",
      "folder\\note.txt",
      "../escape.txt",
      "/absolute.txt",
    ]) {
      await expect(
        queryAgentFileMeta(session, {
          type: "xmeta-query",
          id: 1,
          path: relPath,
        })
      ).rejects.toThrow()
    }
    expect(readFileMeta).not.toHaveBeenCalled()
  })

  it("mutates only after a same-request query and returns latest values", async () => {
    await expect(
      mutateAgentFileMeta(
        session,
        {
          type: "xmeta-mutate",
          id: 2,
          path: "note.txt",
          set: { status: "done" },
        },
        new Set()
      )
    ).rejects.toThrow(/xmeta_query/)
    expect(patchAgentFileMeta).not.toHaveBeenCalled()

    await expect(
      mutateAgentFileMeta(
        session,
        {
          type: "xmeta-mutate",
          id: 3,
          path: "./note.txt",
          set: { status: "done" },
          remove: ["old"],
        },
        new Set(["note.txt"])
      )
    ).resolves.toEqual({
      path: "note.txt",
      values: { status: "done", rating: 3 },
    })
    expect(patchAgentFileMeta).toHaveBeenCalledWith(
      "note.txt",
      { set: { status: "done" }, remove: ["old"] },
      expect.any(Function)
    )
    expect(patchFileMeta).not.toHaveBeenCalled()
  })

  it("rejects empty and conflicting patches before touching the session", async () => {
    const queried = new Set(["note.txt"])
    await expect(
      mutateAgentFileMeta(
        session,
        { type: "xmeta-mutate", id: 4, path: "note.txt" },
        queried
      )
    ).rejects.toThrow()
    await expect(
      mutateAgentFileMeta(
        session,
        {
          type: "xmeta-mutate",
          id: 5,
          path: "note.txt",
          set: { status: "done" },
          remove: ["status"],
        },
        queried
      )
    ).rejects.toThrow()
    expect(patchAgentFileMeta).not.toHaveBeenCalled()
  })

  it("blocks writes on a read-only Space but keeps reads available", async () => {
    session.readOnly = true
    await expect(
      queryAgentFileMeta(session, {
        type: "xmeta-query",
        id: 6,
        path: "note.txt",
      })
    ).resolves.toMatchObject({ path: "note.txt" })
    const error = await mutateAgentFileMeta(
      session,
      { type: "xmeta-mutate", id: 7, path: "note.txt", set: { a: 1 } },
      new Set(["note.txt"])
    ).catch((e: unknown) => e)
    expect(agentXmetaErrorMessage(error)).toMatch(/PERMISSION_DENIED/)
    expect(patchAgentFileMeta).not.toHaveBeenCalled()
  })

  it("surface Spark activation and invalid-patch messages distinctly", async () => {
    patchAgentFileMeta.mockRejectedValueOnce(
      new Error(
        "Activate Spark in Settings → Account to use this feature. Existing files remain available."
      )
    )
    const sparkError = await mutateAgentFileMeta(
      session,
      { type: "xmeta-mutate", id: 8, path: "note.txt", set: { a: 1 } },
      new Set(["note.txt"])
    ).catch((e: unknown) => e)
    expect(agentXmetaErrorMessage(sparkError)).toContain("Activate Spark")

    const invalid = await mutateAgentFileMeta(
      session,
      {
        type: "xmeta-mutate",
        id: 9,
        path: "note.txt",
        set: { status: "done" } as never,
        remove: ["status"],
      },
      new Set(["note.txt"])
    ).catch((e: unknown) => e)
    expect(agentXmetaErrorMessage(invalid)).toMatch(/INVALID_REQUEST/)
  })

  it("rejects query and write when the turn has expired after path resolution", async () => {
    let current = true
    const isCurrent = () => current
    const query = queryAgentFileMeta(
      session,
      { type: "xmeta-query", id: 10, path: "note.txt" },
      isCurrent
    )
    current = false
    await expect(query).rejects.toThrow(/Access disabled/)
    expect(readFileMeta).not.toHaveBeenCalled()

    current = true
    const mutate = mutateAgentFileMeta(
      session,
      { type: "xmeta-mutate", id: 11, path: "note.txt", set: { a: 1 } },
      new Set(["note.txt"]),
      isCurrent
    )
    current = false
    const error = await mutate.catch((e: unknown) => e)
    expect(agentXmetaErrorMessage(error)).toMatch(/PERMISSION_DENIED/)
    expect(patchAgentFileMeta).not.toHaveBeenCalled()
  })

  it("rechecks read-only after becoming current before writing", async () => {
    const error = await mutateAgentFileMeta(
      session,
      { type: "xmeta-mutate", id: 12, path: "note.txt", set: { a: 1 } },
      new Set(["note.txt"]),
      () => {
        session.readOnly = true
        return true
      }
    ).catch((e: unknown) => e)
    expect(agentXmetaErrorMessage(error)).toMatch(
      /PERMISSION_DENIED.*read-only/
    )
    expect(patchAgentFileMeta).not.toHaveBeenCalled()
  })
})
