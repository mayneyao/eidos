import type {
  JsonRpcErrorObject,
  JsonRpcId,
  JsonRpcMessage,
  JsonRpcNotificationMessage,
  JsonRpcRequestMessage,
  JsonRpcResponseMessage,
  JsonRpcTransport,
} from "./transport"

export const JSONRPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  PERMISSION_DENIED: -32001,
  APPROVAL_DENIED: -32002,
  BUSY: -32003,
  NOT_FOUND: -32004,
  CONFLICT: -32005,
  TIMEOUT: -32006,
} as const

export class JsonRpcError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly data?: unknown
  ) {
    super(message)
    this.name = "JsonRpcError"
  }

  toObject(): JsonRpcErrorObject {
    return {
      code: this.code,
      message: this.message,
      ...(this.data !== undefined ? { data: this.data } : {}),
    }
  }
}

export type RequestHandler = (
  params: unknown,
  context: { id: JsonRpcId; signal: AbortSignal }
) => unknown | Promise<unknown>

export type NotificationHandler = (params: unknown) => void | Promise<void>

interface PendingOutbound {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer?: ReturnType<typeof setTimeout>
  cleanup?: () => void
}

export class JsonRpcConnection {
  private nextId = 1
  private requestHandlers = new Map<string, RequestHandler>()
  private notificationHandlers = new Map<string, Set<NotificationHandler>>()
  private pending = new Map<JsonRpcId, PendingOutbound>()
  private inboundControllers = new Map<JsonRpcId, AbortController>()
  private closed = false
  private unsubMessage: () => void
  private unsubClose: () => void

  constructor(private readonly transport: JsonRpcTransport) {
    this.unsubMessage = transport.onMessage((msg) => {
      void this.handleMessage(msg)
    })
    this.unsubClose = transport.onClose((err) => {
      this.handleClosed(err)
    })
  }

  onRequest(method: string, handler: RequestHandler): () => void {
    this.requestHandlers.set(method, handler)
    return () => {
      if (this.requestHandlers.get(method) === handler) {
        this.requestHandlers.delete(method)
      }
    }
  }

  onNotification(method: string, handler: NotificationHandler): () => void {
    let set = this.notificationHandlers.get(method)
    if (!set) {
      set = new Set()
      this.notificationHandlers.set(method, set)
    }
    set.add(handler)
    return () => {
      set?.delete(handler)
    }
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return
    const frame: JsonRpcNotificationMessage = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    }
    void this.transport.send(frame)
  }

  request<T = unknown>(
    method: string,
    params?: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal }
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(
        new JsonRpcError(JSONRPC_ERRORS.INTERNAL_ERROR, "Connection closed")
      )
    }
    if (options?.signal?.aborted) {
      return Promise.reject(
        new JsonRpcError(JSONRPC_ERRORS.TIMEOUT, "Request aborted")
      )
    }
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        const entry = this.pending.get(id)
        if (!entry) return
        if (entry.timer) clearTimeout(entry.timer)
        options?.signal?.removeEventListener("abort", onAbort)
        this.pending.delete(id)
      }
      const onAbort = () => {
        cleanup()
        this.notify("$/cancelRequest", { id })
        reject(new JsonRpcError(JSONRPC_ERRORS.TIMEOUT, "Request aborted"))
      }
      const timer = options?.timeoutMs
        ? setTimeout(() => {
            cleanup()
            this.notify("$/cancelRequest", { id })
            reject(
              new JsonRpcError(
                JSONRPC_ERRORS.TIMEOUT,
                `Request ${method} timed out after ${options.timeoutMs}ms`
              )
            )
          }, options.timeoutMs)
        : undefined
      options?.signal?.addEventListener("abort", onAbort, { once: true })
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        cleanup,
      })
      const frame: JsonRpcRequestMessage = {
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      }
      Promise.resolve(this.transport.send(frame)).catch((error) => {
        cleanup()
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }

  private async handleMessage(message: JsonRpcMessage): Promise<void> {
    if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
      return
    }
    if ("method" in message && typeof message.method === "string") {
      if ("id" in message && message.id !== undefined) {
        await this.handleInboundRequest(message)
      } else {
        await this.handleInboundNotification(message)
      }
      return
    }
    if ("id" in message) {
      this.handleInboundResponse(message)
    }
  }

  private async handleInboundRequest(
    message: JsonRpcRequestMessage
  ): Promise<void> {
    const handler = this.requestHandlers.get(message.method)
    if (!handler) {
      this.sendResponse({
        jsonrpc: "2.0",
        id: message.id,
        error: new JsonRpcError(
          JSONRPC_ERRORS.METHOD_NOT_FOUND,
          `Method not found: ${message.method}`
        ).toObject(),
      })
      return
    }
    const controller = new AbortController()
    this.inboundControllers.set(message.id, controller)
    try {
      const result = await handler(message.params, {
        id: message.id,
        signal: controller.signal,
      })
      if (!this.closed) {
        this.sendResponse({
          jsonrpc: "2.0",
          id: message.id,
          result: result === undefined ? null : result,
        })
      }
    } catch (error) {
      if (!this.closed) {
        const rpcError =
          error instanceof JsonRpcError
            ? error.toObject()
            : {
                code: JSONRPC_ERRORS.INTERNAL_ERROR,
                message: error instanceof Error ? error.message : String(error),
              }
        this.sendResponse({
          jsonrpc: "2.0",
          id: message.id,
          error: rpcError,
        })
      }
    } finally {
      this.inboundControllers.delete(message.id)
    }
  }

  private async handleInboundNotification(
    message: JsonRpcNotificationMessage
  ): Promise<void> {
    if (message.method === "$/cancelRequest") {
      const id = (message.params as { id?: JsonRpcId } | undefined)?.id
      if (id !== undefined) {
        this.inboundControllers.get(id)?.abort()
      }
      return
    }
    const handlers = this.notificationHandlers.get(message.method)
    if (!handlers) return
    for (const handler of [...handlers]) {
      try {
        await handler(message.params)
      } catch {
        // Notification listeners must not crash the connection loop.
      }
    }
  }

  private handleInboundResponse(message: JsonRpcResponseMessage): void {
    if (message.id === null || message.id === undefined) return
    const entry = this.pending.get(message.id)
    if (!entry) return
    entry.cleanup?.()
    if (message.error) {
      entry.reject(
        new JsonRpcError(
          message.error.code,
          message.error.message,
          message.error.data
        )
      )
    } else {
      entry.resolve(message.result)
    }
  }

  private sendResponse(response: JsonRpcResponseMessage): void {
    void Promise.resolve(this.transport.send(response)).catch(() => {})
  }

  private handleClosed(error?: Error): void {
    if (this.closed) return
    this.closed = true
    for (const controller of this.inboundControllers.values()) {
      controller.abort()
    }
    this.inboundControllers.clear()
    const reason =
      error ??
      new JsonRpcError(JSONRPC_ERRORS.INTERNAL_ERROR, "Connection closed")
    for (const entry of [...this.pending.values()]) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(reason)
    }
    this.pending.clear()
  }

  async close(): Promise<void> {
    this.handleClosed()
    this.unsubMessage()
    this.unsubClose()
    await this.transport.close()
  }
}
