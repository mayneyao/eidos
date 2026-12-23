import type { Readable, Writable } from "node:stream"
import { JSONRPC_ERRORS } from "../protocol/jsonrpc"
import type { JsonRpcMessage, JsonRpcTransport } from "../protocol/transport"

export class NdjsonStreamTransport implements JsonRpcTransport {
  private messageHandlers = new Set<(message: JsonRpcMessage) => void>()
  private closeHandlers = new Set<(error?: Error) => void>()
  private buffer = ""
  private closed = false

  constructor(
    private readonly input: Readable,
    private readonly output: Writable
  ) {
    this.input.setEncoding("utf8")
    this.input.on("data", this.onData)
    this.input.once("end", this.onEnd)
    this.input.once("error", this.onError)
  }

  private onData = (chunk: string) => {
    this.buffer += chunk
    let idx = this.buffer.indexOf("\n")
    while (idx >= 0) {
      const line = this.buffer.slice(0, idx).trim()
      this.buffer = this.buffer.slice(idx + 1)
      if (line) {
        try {
          const parsed = JSON.parse(line) as JsonRpcMessage
          for (const handler of this.messageHandlers) handler(parsed)
        } catch {
          void this.send({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: JSONRPC_ERRORS.PARSE_ERROR,
              message: "Invalid JSON frame",
            },
          })
        }
      }
      idx = this.buffer.indexOf("\n")
    }
  }

  private onEnd = () => {
    this.finish()
  }

  private onError = (error: Error) => {
    this.finish(error)
  }

  private finish(error?: Error) {
    if (this.closed) return
    this.closed = true
    this.input.off("data", this.onData)
    this.input.off("end", this.onEnd)
    this.input.off("error", this.onError)
    for (const handler of this.closeHandlers) handler(error)
  }

  send(message: JsonRpcMessage): void {
    if (this.closed || this.output.destroyed || this.output.writableEnded) {
      return
    }
    this.output.write(JSON.stringify(message) + "\n")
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
    this.finish()
  }
}

export function createStdioTransport(
  input: Readable = process.stdin,
  output: Writable = process.stdout
): NdjsonStreamTransport {
  return new NdjsonStreamTransport(input, output)
}
