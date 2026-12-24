import { afterEach, describe, expect, it, vi } from "vitest"
import { JsonRpcConnection } from "../protocol/jsonrpc"
import { InMemoryTransport } from "../protocol/transport"
import { RemoteSpaceHost } from "./remote-hosts"
import type { FileMetaPatch, FileMetaValues } from "@eidos.space/plugin-sdk"
import type { XmetaSchema } from "../hosts/space-host"

describe("RemoteSpaceHost file meta", () => {
  const cleanups: Array<() => Promise<void>> = []

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      await cleanup()
    }
  })

  function setup(
    handlers: Record<string, (params: unknown) => unknown | Promise<unknown>>
  ) {
    const [clientTransport, serverTransport] = InMemoryTransport.createPair()
    const client = new JsonRpcConnection(clientTransport)
    const server = new JsonRpcConnection(serverTransport)
    for (const [method, handler] of Object.entries(handlers)) {
      server.onRequest(method, handler)
    }
    cleanups.push(async () => {
      await client.close().catch(() => {})
      await server.close().catch(() => {})
    })
    return { host: new RemoteSpaceHost(client), client, server }
  }

  it("readFileMeta issues host/space.readFileMeta with {spaceId,path} and returns values", async () => {
    const seen: unknown[] = []
    const { host } = setup({
      "host/space.readFileMeta": (params) => {
        seen.push(params)
        return { rating: 5, tags: ["a"] } satisfies FileMetaValues
      },
    })

    await expect(host.readFileMeta("sp-1", "notes/a.md")).resolves.toEqual({
      rating: 5,
      tags: ["a"],
    })
    expect(seen).toEqual([{ spaceId: "sp-1", path: "notes/a.md" }])
  })

  it("patchFileMeta issues host/space.patchFileMeta with {spaceId,path,patch} and returns latest values", async () => {
    const seen: unknown[] = []
    const patch: FileMetaPatch = {
      set: { rating: 4, note: null },
      remove: ["old"],
    }
    const { host } = setup({
      "host/space.patchFileMeta": (params) => {
        seen.push(params)
        return { rating: 4, note: null } satisfies FileMetaValues
      },
    })

    await expect(
      host.patchFileMeta("sp-1", "notes/a.md", patch)
    ).resolves.toEqual({ rating: 4, note: null })
    expect(seen).toEqual([{ spaceId: "sp-1", path: "notes/a.md", patch }])
  })

  it("propagates host timeout option (DEFAULT_HOST_TIMEOUT_MS) without hanging on missing handler", async () => {
    // No handler registered for the reverse methods -> METHOD_NOT_FOUND surfaces.
    const request = vi.fn(async () => ({}))
    const rpc = { request } as unknown as JsonRpcConnection
    const host = new RemoteSpaceHost(rpc)
    await host.readFileMeta("sp-1", "notes/a.md")
    expect(request).toHaveBeenCalledWith(
      "host/space.readFileMeta",
      { spaceId: "sp-1", path: "notes/a.md" },
      { timeoutMs: 60_000 }
    )
    request.mockClear()
    await host.patchFileMeta("sp-1", "notes/a.md", { set: { a: 1 } })
    expect(request).toHaveBeenCalledWith(
      "host/space.patchFileMeta",
      { spaceId: "sp-1", path: "notes/a.md", patch: { set: { a: 1 } } },
      { timeoutMs: 60_000 }
    )
  })

  it("surfaces explicit unsupported errors from the host", async () => {
    const { host } = setup({
      "host/space.readFileMeta": () => {
        throw new Error("readFileMeta unsupported")
      },
      "host/space.patchFileMeta": () => {
        throw new Error("patchFileMeta unsupported")
      },
    })
    await expect(host.readFileMeta("sp-1", "a.md")).rejects.toThrow(
      /readFileMeta unsupported/
    )
    await expect(
      host.patchFileMeta("sp-1", "a.md", { set: { x: 1 } })
    ).rejects.toThrow(/patchFileMeta unsupported/)
  })

  it("getFileMetaSchema issues host/space.getFileMetaSchema with only {spaceId} and returns schema", async () => {
    const seen: unknown[] = []
    const schema: XmetaSchema = {
      configured: true,
      fields: [
        {
          name: "Rating",
          key: "rating",
          type: "rating",
          writable: true,
          max: 5,
        },
        {
          name: "Tags",
          key: "tags",
          type: "multi-select",
          writable: true,
          options: ["a"],
        },
      ],
    }
    const { host } = setup({
      "host/space.getFileMetaSchema": (params) => {
        seen.push(params)
        return schema
      },
    })

    await expect(host.getFileMetaSchema("sp-1")).resolves.toEqual(schema)
    expect(seen).toEqual([{ spaceId: "sp-1" }])
  })

  it("getFileMetaSchema uses default host timeout and surfaces unsupported errors", async () => {
    const request = vi.fn(async () => ({ configured: false, fields: [] }))
    const rpc = { request } as unknown as JsonRpcConnection
    const host = new RemoteSpaceHost(rpc)
    await expect(host.getFileMetaSchema("sp-1")).resolves.toEqual({
      configured: false,
      fields: [],
    })
    expect(request).toHaveBeenCalledWith(
      "host/space.getFileMetaSchema",
      { spaceId: "sp-1" },
      { timeoutMs: 60_000 }
    )

    const failing = setup({
      "host/space.getFileMetaSchema": () => {
        throw new Error("getFileMetaSchema unsupported")
      },
    })
    await expect(failing.host.getFileMetaSchema("sp-1")).rejects.toThrow(
      /getFileMetaSchema unsupported/
    )
  })
})
