import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MessageChannel } from "node:worker_threads"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { PiteEngine } from "../engine/pite-engine"
import { NodeSpaceHost } from "../hosts/defaults/node-space-host"
import type { ApprovalDecision, ApprovalRequest } from "../protocol/approvals"
import {
  JSONRPC_ERRORS,
  JsonRpcConnection,
  JsonRpcError,
} from "../protocol/jsonrpc"
import type { InitializeResult, MediaRef, Thread } from "../protocol/schema"
import { InMemoryTransport } from "../protocol/transport"
import { PiteAppServer } from "./app-server"
import { MessagePortTransport } from "./transport-port"
import { connectUnixSocket, listenUnixSocket } from "./transport-socket"

function makePng(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

describe("PiteAppServer", () => {
  let rootDir: string
  let homeDir: string
  let spaceDir: string

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "pite-server-test-"))
    homeDir = join(rootDir, "home")
    spaceDir = join(rootDir, "space")
    await mkdir(homeDir, { recursive: true })
    await mkdir(spaceDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it("supports bidirectional initialize, S->C approval/request, S->C host/space.*, and zero-base64 blobs", async () => {
    const engine = new PiteEngine({
      homeDir,
      customModels: async () => ({
        models: ["mock/model-1"],
        capabilities: {},
        imageConfigured: false,
      }),
    })
    const server = new PiteAppServer(engine)
    const [clientTransport, serverTransport] = InMemoryTransport.createPair()
    server.attach(serverTransport)
    const client = new JsonRpcConnection(clientTransport)

    const approvalRequests: ApprovalRequest[] = []
    let nextDecision: ApprovalDecision = { decision: "deny", note: "nope" }
    client.onRequest("approval/request", async (params) => {
      approvalRequests.push(params as ApprovalRequest)
      return nextDecision
    })

    const spaceCalls: string[] = []
    client.onRequest("host/space.getInfo", async (params) => {
      const { spaceId } = params as { spaceId: string }
      spaceCalls.push(spaceId)
      return {
        spaceId,
        name: "Remote Space",
        readOnly: false,
        hasLocalHistory: true,
      }
    })

    const init = await client.request<InitializeResult>("initialize", {
      clientInfo: { name: "test-client", version: "1.0.0" },
      hostCapabilities: ["space", "approval"],
    })
    expect(init.serverInfo.name).toBe("pite-app-server")
    expect(init.models).toEqual(["mock/model-1"])

    // Reverse host/space.getInfo call works through RemoteSpaceHost
    const info = await engine.hosts.space?.getInfo("remote-space-1")
    expect(info?.name).toBe("Remote Space")
    expect(spaceCalls).toEqual(["remote-space-1"])

    // Create a thread and test S->C approval/request on full-access escalation
    const created = await client.request<{ thread: Thread }>("thread/create", {
      space: { spaceId: "remote-space-1", name: "Remote Space" },
    })
    const threadId = created.thread.id

    // Denied escalation
    await expect(
      client.request("thread/setPermissions", {
        threadId,
        space: "full",
      })
    ).rejects.toThrow(/denied|nope/i)
    expect(approvalRequests).toHaveLength(1)
    expect(approvalRequests[0]?.kind.type).toBe("space.access_escalation")

    // Approved escalation
    nextDecision = { decision: "allow_once" }
    const updated = await client.request<{ thread: Thread }>(
      "thread/setPermissions",
      {
        threadId,
        space: "full",
      }
    )
    expect(updated.thread.permissions.space).toBe("full")
    expect(approvalRequests).toHaveLength(2)

    // Blob register & resolve pass MediaRef, never base64
    const png = makePng(48, 32)
    const pngPath = join(rootDir, "sample.png")
    await writeFile(pngPath, png)
    const { blob: media } = await client.request<{ blob: MediaRef }>(
      "blob/register",
      { path: pngPath }
    )
    expect(media.kind).toBe("blob")
    expect(JSON.stringify(media)).not.toContain(
      Buffer.from(png).toString("base64")
    )

    if (media.kind === "blob") {
      const resolved = await client.request<{
        path: string
        mimeType: string
        bytes: number
      }>("blob/resolve", { blobId: media.blobId })
      expect(resolved.mimeType).toBe("image/png")
      expect(resolved.bytes).toBe(png.byteLength)
    }

    client.close()
    await server.close()
    await engine.shutdown()
  })

  it("multiplexes concurrent Space and unbound threads over Unix socket", async () => {
    const engine = new PiteEngine({
      homeDir,
      customModels: async () => ({
        models: ["mock/model-1"],
        capabilities: {},
        imageConfigured: false,
      }),
      customTurnExecutor: async (ctx) => {
        const itemId = `msg-${ctx.turn.id}`
        const started = {
          id: itemId,
          turnId: ctx.turn.id,
          type: "assistantMessage" as const,
          status: "running" as const,
          text: "",
        }
        ctx.emit({
          type: "item/started",
          threadId: ctx.thread.id,
          item: started,
        })
        const reply = `reply:${ctx.thread.space?.spaceId ?? "no-space"}:${ctx.input.text}`
        ctx.emit({
          type: "item/delta",
          delta: {
            threadId: ctx.thread.id,
            turnId: ctx.turn.id,
            itemId,
            kind: "text",
            delta: reply,
          },
        })
        const completed = {
          ...started,
          status: "done" as const,
          text: reply,
        }
        await ctx.persistItem(completed)
        ctx.emit({
          type: "item/completed",
          threadId: ctx.thread.id,
          item: completed,
        })
        return {}
      },
    })
    engine.hosts.space = new NodeSpaceHost(engine.blobStore, [
      { spaceId: "sp-1", rootPath: spaceDir, name: "Main Space" },
    ])

    const server = new PiteAppServer(engine)
    const socketPath = join(rootDir, "pite.sock")
    const listener = await listenUnixSocket(socketPath, (transport) => {
      server.attach(transport)
    })

    const c1 = new JsonRpcConnection(await connectUnixSocket(socketPath))
    const c2 = new JsonRpcConnection(await connectUnixSocket(socketPath))

    const eventsByThread = new Map<string, string[]>()
    const recordEvent = (method: string, params: unknown) => {
      const p = params as { threadId?: string }
      if (!p?.threadId) return
      const list = eventsByThread.get(p.threadId) ?? []
      list.push(method)
      eventsByThread.set(p.threadId, list)
    }
    for (const method of [
      "turn/started",
      "item/started",
      "item/delta",
      "item/completed",
      "turn/completed",
    ]) {
      c1.onNotification(method, (params) => recordEvent(method, params))
    }

    await c1.request("initialize", {})
    await c2.request("initialize", {})

    // Create 2 concurrent threads across 2 clients
    const tSpace = (
      await c1.request<{ thread: Thread }>("thread/create", {
        space: { spaceId: "sp-1", name: "Main Space" },
      })
    ).thread
    const tUnbound = (await c2.request<{ thread: Thread }>("thread/create", {}))
      .thread

    // Run turns concurrently
    await Promise.all([
      c1.request("turn/start", { threadId: tSpace.id, text: "alpha" }),
      c2.request("turn/start", { threadId: tUnbound.id, text: "beta" }),
    ])

    // Wait briefly for turn/completed notifications to flush
    await new Promise<void>((resolve) => {
      const check = () => {
        const allDone = [tSpace.id, tUnbound.id].every((id) =>
          (eventsByThread.get(id) ?? []).includes("turn/completed")
        )
        if (allDone) resolve()
        else setTimeout(check, 15)
      }
      check()
    })

    for (const id of [tSpace.id, tUnbound.id]) {
      const seq = eventsByThread.get(id) ?? []
      expect(seq).toContain("turn/started")
      expect(seq).toContain("item/started")
      expect(seq).toContain("item/delta")
      expect(seq).toContain("item/completed")
      expect(seq).toContain("turn/completed")
    }

    const listed = await c2.request<{ threads: Thread[] }>("thread/list", {})
    expect(listed.threads).toHaveLength(2)

    c1.close()
    c2.close()
    await listener.close()
    await server.close()
    await engine.shutdown()
  })

  it("works over MessagePortTransport (Electron UtilityProcess / worker_threads compatible)", async () => {
    const engine = new PiteEngine({
      homeDir,
      customModels: async () => ({
        models: ["mock/port-model"],
        capabilities: {},
        imageConfigured: false,
      }),
    })
    const server = new PiteAppServer(engine)
    const { port1, port2 } = new MessageChannel()
    server.attach(new MessagePortTransport(port1))
    const client = new JsonRpcConnection(new MessagePortTransport(port2))

    const init = await client.request<InitializeResult>("initialize", {})
    expect(init.models).toEqual(["mock/port-model"])

    const jobReply = await client.request<{ error?: string }>("model/runJob", {
      call: {
        operation: "classify",
        input: { prompt: "classify", labels: ["a", "b"] },
      },
    })
    expect(jobReply.error).toBe("missing")

    client.close()
    port1.close()
    port2.close()
    await server.close()
    await engine.shutdown()
  })

  it("maps NOT_FOUND, BUSY, and INVALID_PARAMS consistently across RPC endpoints", async () => {
    const engine = new PiteEngine({
      homeDir,
      customModels: async () => ({
        models: ["mock/m1"],
        capabilities: {},
        imageConfigured: false,
      }),
      customTurnExecutor: async (ctx) => {
        await new Promise<void>((resolve) => {
          ctx.signal.addEventListener("abort", () => resolve(), { once: true })
        })
        return {}
      },
    })
    const server = new PiteAppServer(engine)
    const [clientTransport, serverTransport] = InMemoryTransport.createPair()
    server.attach(serverTransport)
    const client = new JsonRpcConnection(clientTransport)

    await client.request("initialize", {})

    // Unknown thread -> NOT_FOUND
    await expect(
      client.request("thread/open", { threadId: "missing-thread" })
    ).rejects.toMatchObject({ code: JSONRPC_ERRORS.NOT_FOUND })

    // Invalid params -> INVALID_PARAMS
    await expect(
      client.request("change/get", { threadId: "t1" })
    ).rejects.toMatchObject({ code: JSONRPC_ERRORS.INVALID_PARAMS })

    const { thread } = await client.request<{ thread: Thread }>(
      "thread/create",
      {}
    )
    await client.request("turn/start", { threadId: thread.id, text: "busy" })

    // Bind and delete while busy -> BUSY
    await expect(
      client.request("thread/bind", { threadId: thread.id, space: null })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof JsonRpcError && err.code === JSONRPC_ERRORS.BUSY
    )
    await expect(
      client.request("thread/delete", { threadId: thread.id })
    ).rejects.toMatchObject({ code: JSONRPC_ERRORS.BUSY })

    await client.request("turn/interrupt", { threadId: thread.id })
    await client.close()
    await server.close()
    await engine.shutdown()
  })
})
