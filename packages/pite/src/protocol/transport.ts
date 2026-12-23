export type JsonRpcId = string | number

export interface JsonRpcRequestMessage {
  jsonrpc: "2.0"
  id: JsonRpcId
  method: string
  params?: unknown
}

export interface JsonRpcNotificationMessage {
  jsonrpc: "2.0"
  method: string
  params?: unknown
}

export interface JsonRpcErrorObject {
  code: number
  message: string
  data?: unknown
}

export interface JsonRpcResponseMessage {
  jsonrpc: "2.0"
  id: JsonRpcId | null
  result?: unknown
  error?: JsonRpcErrorObject
}

export type JsonRpcMessage =
  | JsonRpcRequestMessage
  | JsonRpcNotificationMessage
  | JsonRpcResponseMessage

export interface JsonRpcTransport {
  send(message: JsonRpcMessage): void | Promise<void>
  onMessage(handler: (message: JsonRpcMessage) => void): () => void
  onClose(handler: (error?: Error) => void): () => void
  close(): void | Promise<void>
}

export class InMemoryTransport implements JsonRpcTransport {
  private peer?: InMemoryTransport
  private messageHandlers = new Set<(message: JsonRpcMessage) => void>()
  private closeHandlers = new Set<(error?: Error) => void>()
  private closed = false

  static createPair(): [InMemoryTransport, InMemoryTransport] {
    const a = new InMemoryTransport()
    const b = new InMemoryTransport()
    a.peer = b
    b.peer = a
    return [a, b]
  }

  send(message: JsonRpcMessage): void {
    if (this.closed || !this.peer || this.peer.closed) {
      throw new Error("Transport closed")
    }
    // Round-trip through JSON to enforce wire-compatibility in tests
    const cloned = JSON.parse(JSON.stringify(message)) as JsonRpcMessage
    const target = this.peer
    queueMicrotask(() => {
      if (target.closed) return
      for (const handler of target.messageHandlers) {
        handler(cloned)
      }
    })
  }

  onMessage(handler: (message: JsonRpcMessage) => void): () => void {
    this.messageHandlers.add(handler)
    return () => this.messageHandlers.delete(handler)
  }

  onClose(handler: (error?: Error) => void): () => void {
    this.closeHandlers.add(handler)
    return () => this.closeHandlers.delete(handler)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const handler of this.closeHandlers) handler()
    const peer = this.peer
    this.peer = undefined
    if (peer && !peer.closed) {
      peer.closed = true
      for (const handler of peer.closeHandlers) handler()
    }
  }
}
