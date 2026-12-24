import { chmod, mkdir, unlink } from "node:fs/promises"
import net from "node:net"
import { dirname } from "node:path"
import type { JsonRpcTransport } from "../protocol/transport"
import { NdjsonStreamTransport } from "./transport-stdio"

export interface SocketServerHandle {
  socketPath: string
  close(): Promise<void>
}

export async function listenUnixSocket(
  socketPath: string,
  onClient: (transport: JsonRpcTransport) => void
): Promise<SocketServerHandle> {
  if (process.platform !== "win32") {
    await mkdir(dirname(socketPath), { recursive: true, mode: 0o700 })
    await unlink(socketPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
    })
  }

  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.once("close", () => sockets.delete(socket))
    const transport = new NdjsonStreamTransport(socket, socket)
    onClient(transport)
  })

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(socketPath, () => {
      server.off("error", reject)
      resolve()
    })
  })

  if (process.platform !== "win32") {
    await chmod(socketPath, 0o600).catch(() => {})
  }

  return {
    socketPath,
    async close() {
      for (const s of sockets) s.destroy()
      sockets.clear()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (process.platform !== "win32") {
        await unlink(socketPath).catch(() => {})
      }
    },
  }
}

export async function connectUnixSocket(
  socketPath: string
): Promise<JsonRpcTransport> {
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const client = net.createConnection(socketPath)
    client.once("connect", () => {
      client.off("error", reject)
      resolve(client)
    })
    client.once("error", reject)
  })
  const transport = new NdjsonStreamTransport(socket, socket)
  const originalClose = transport.close.bind(transport)
  transport.close = () => {
    originalClose()
    socket.end()
    socket.destroy()
  }
  return transport
}
