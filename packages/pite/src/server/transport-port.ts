import type { JsonRpcMessage, JsonRpcTransport } from "../protocol/transport"

export interface MessagePortLike {
  postMessage(message: unknown): void
  on?(event: "message", listener: (payload: unknown) => void): unknown
  off?(event: "message", listener: (payload: unknown) => void): unknown
  addEventListener?(
    event: "message",
    listener: (payload: unknown) => void
  ): void
  removeEventListener?(
    event: "message",
    listener: (payload: unknown) => void
  ): void
  close?(): void
}

/**
 * Transport adapter for Node `worker_threads.MessagePort` or Electron
 * `UtilityProcess.parentPort` without importing `electron`.
 */
export class MessagePortTransport implements JsonRpcTransport {
  private messageHandlers = new Set<(message: JsonRpcMessage) => void>()
  private closeHandlers = new Set<(error?: Error) => void>()
  private closed = false
  private boundListener: (payload: unknown) => void

  constructor(private readonly port: MessagePortLike) {
    this.boundListener = (payload: unknown) => {
      const msg =
        payload && typeof payload === "object" && "data" in payload
          ? (payload as { data: unknown }).data
          : payload
      if (msg && typeof msg === "object" && "jsonrpc" in msg) {
        for (const handler of this.messageHandlers) {
          handler(msg as JsonRpcMessage)
        }
      }
    }
    if (this.port.on) {
      this.port.on("message", this.boundListener)
    } else if (this.port.addEventListener) {
      this.port.addEventListener("message", this.boundListener)
    }
  }

  send(message: JsonRpcMessage): void {
    if (this.closed) return
    this.port.postMessage(message)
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
    if (this.port.off) {
      this.port.off("message", this.boundListener)
    } else if (this.port.removeEventListener) {
      this.port.removeEventListener("message", this.boundListener)
    }
    for (const handler of this.closeHandlers) handler()
  }
}
