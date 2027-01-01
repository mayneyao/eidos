import { describe, expect, it } from "vitest"
import { PLUGIN_PROTOCOL, parseRequest } from "./rpc"

const request = (method: string, params: unknown) => ({
  protocol: PLUGIN_PROTOCOL,
  apiVersion: 1,
  id: "request-1",
  method,
  params,
})

describe("plugin RPC translation methods", () => {
  it.each([
    ["ai.translate", { source: "en", target: "zh", text: "Hello" }],
    ["ai.translationStatus", { source: "en", target: "zh" }],
  ])("accepts direct payload objects for %s", (method, params) => {
    expect(parseRequest(request(method, params))).toMatchObject({
      method,
      params,
    })
  })
})
