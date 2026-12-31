// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { viewHtml } from "./sandbox"
import { extensionHtml } from "./extension-sandbox"

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"))
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type RpcCall = { method: string; params: Record<string, unknown> }

function mockGuest(
  handler: (method: string, params: Record<string, unknown>) => unknown
) {
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor)
  const calls: RpcCall[] = []
  vi.spyOn(window, "postMessage").mockImplementation((raw) => {
    const message = raw as {
      id: string
      method?: string
      params?: Record<string, unknown>
    }
    if (!message || typeof message.method !== "string") return
    calls.push({ method: message.method, params: message.params ?? {} })
    const respond = (
      result: unknown,
      error?: { code: string; message: string }
    ) => {
      queueMicrotask(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            source: window,
            data: {
              protocol: "eidos-plugin",
              apiVersion: 1,
              id: message.id,
              ...(error ? { error } : { result }),
            },
          })
        )
      )
    }
    try {
      const result = handler(message.method, message.params ?? {})
      if (result && typeof (result as Promise<unknown>).then === "function") {
        void (result as Promise<unknown>).then(
          (resolved) => respond(resolved),
          (err: unknown) =>
            respond(undefined, {
              code: (err as { code?: string })?.code ?? "IO_ERROR",
              message: err instanceof Error ? err.message : String(err),
            })
        )
      } else {
        respond(result)
      }
    } catch (err) {
      respond(undefined, {
        code: (err as { code?: string })?.code ?? "IO_ERROR",
        message: err instanceof Error ? err.message : String(err),
      })
    }
  })
  const evalHtml = (html: string) => {
    document.body.innerHTML = '<div id="app"></div>'
    window.eval(
      html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"))
    )
  }
  const send = (data: unknown) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: { protocol: "eidos-plugin", apiVersion: 1, ...(data as object) },
      })
    )
  return { calls, evalHtml, send }
}

describe("local translation in sandbox", () => {
  it("exposes browser translate and translationStatus with validation and cancellation", async () => {
    const { calls, evalHtml } = mockGuest((method, params) => {
      if (method === "ai.translate") {
        if (params.text === "Fail")
          throw Object.assign(new Error("Translation failed"), {
            code: "UNSUPPORTED_API",
          })
        return {
          text: `translated:${String(params.source)}->${String(params.target)}:${String(params.text)}`,
        }
      }
      if (method === "ai.translationStatus")
        return { status: "download-required" }
      return null
    })
    evalHtml(
      viewHtml(
        `export default async function(ctx, root) {
          const result = {}
          result.translated = await ctx.capabilities.ai.translate({
            source: "en",
            target: "zh",
            text: "Hello",
          })
          result.status = await ctx.capabilities.ai.translationStatus({
            source: "en",
            target: "zh",
          })
          for (const [key, input] of [
            ["same", { source: "en", target: "en", text: "x" }],
            ["emptyTarget", { source: "en", target: "", text: "x" }],
            ["missingSource", { target: "zh", text: "x" }],
            ["missingText", { source: "en", target: "zh" }],
          ]) {
            try {
              await ctx.capabilities.ai.translate(input)
              result[key] = "resolved"
            } catch (err) {
              result[key] = err.code
            }
          }
          try {
            await ctx.capabilities.ai.translationStatus({
              source: "",
              target: "zh",
            })
            result.statusInvalid = "resolved"
          } catch (err) {
            result.statusInvalid = err.code
          }
          const controller = new AbortController()
          const pending = ctx.capabilities.ai.translate({
            source: "en",
            target: "zh",
            text: "Cancel me",
            signal: controller.signal,
          })
          controller.abort()
          try {
            await pending
            result.aborted = "resolved"
          } catch (err) {
            result.aborted = err.code
          }
          const preAborted = new AbortController()
          preAborted.abort()
          try {
            await ctx.capabilities.ai.translate({
              source: "en",
              target: "zh",
              text: "Never sent",
              signal: preAborted.signal,
            })
            result.preAborted = "resolved"
          } catch (err) {
            result.preAborted = err.code
          }
          result.failing = await ctx.capabilities.ai
            .translate({ source: "en", target: "zh", text: "Fail" })
            .then(
              () => "resolved",
              (err) => ({ code: err.code, message: err.message })
            )
          root.dataset.result = JSON.stringify(result)
        }`,
        { kind: "page", route: "", ai: true }
      )
    )
    await vi.waitFor(() =>
      expect(
        document.querySelector<HTMLElement>("#app")?.dataset.result
      ).toBeTruthy()
    )
    expect(
      JSON.parse(document.querySelector<HTMLElement>("#app")!.dataset.result!)
    ).toEqual({
      translated: { text: "translated:en->zh:Hello" },
      status: { status: "download-required" },
      same: "INVALID_REQUEST",
      emptyTarget: "INVALID_REQUEST",
      missingSource: "INVALID_REQUEST",
      missingText: "INVALID_REQUEST",
      statusInvalid: "INVALID_REQUEST",
      aborted: "CANCELLED",
      preAborted: "CANCELLED",
      failing: { code: "UNSUPPORTED_API", message: "Translation failed" },
    })
    const translateCalls = calls.filter((c) => c.method === "ai.translate")
    expect(translateCalls.map((c) => c.params)).toEqual([
      { source: "en", target: "zh", text: "Hello" },
      { source: "en", target: "zh", text: "Cancel me" },
      { source: "en", target: "zh", text: "Fail" },
    ])
    for (const call of translateCalls)
      expect(Object.keys(call.params).sort()).toEqual([
        "source",
        "target",
        "text",
      ])
    expect(
      calls
        .filter((c) => c.method === "ai.translationStatus")
        .map((c) => c.params)
    ).toEqual([{ source: "en", target: "zh" }])
  })

  it("exposes translate and translationStatus to extension actions", async () => {
    const { calls, evalHtml, send } = mockGuest((method, params) => {
      const payload = (params.args ?? params) as Record<string, unknown>
      if (method === "ai.translate")
        return { text: `translated:${String(payload.text)}` }
      if (method === "ai.translationStatus") return { status: "ready" }
      return null
    })
    evalHtml(
      extensionHtml(
        `export default function(ctx) {
          ctx.capabilities.actions.register("run", async ({ capabilities }) => {
            const result = {}
            result.translated = await capabilities.ai.translate({
              source: "en",
              target: "zh",
              text: "Hello",
              signal: new AbortController().signal,
            })
            result.status = await capabilities.ai.translationStatus({
              source: "en",
              target: "zh",
            })
            const controller = new AbortController()
            const pending = capabilities.ai.translate({
              source: "en",
              target: "zh",
              text: "Cancel",
              signal: controller.signal,
            })
            controller.abort()
            try {
              await pending
              result.aborted = "resolved"
            } catch (err) {
              result.aborted = err.code
            }
            const preAborted = new AbortController()
            preAborted.abort()
            try {
              await capabilities.ai.translate({
                source: "en",
                target: "zh",
                text: "Never",
                signal: preAborted.signal,
              })
              result.preAborted = "resolved"
            } catch (err) {
              result.preAborted = err.code
            }
            try {
              await capabilities.ai.translate({
                source: "en",
                target: "en",
                text: "x",
              })
              result.same = "resolved"
            } catch (err) {
              result.same = err.code
            }
            await capabilities.ui.notify(JSON.stringify(result))
          })
        }`,
        ["run"],
        [],
        [],
        false,
        undefined,
        "en",
        true
      )
    )
    await vi.waitFor(() =>
      expect(calls.some((c) => c.method === "extension.ready")).toBe(true)
    )
    send({
      observation: "action.run",
      value: {
        invocation: "run-1",
        action: "run",
        kind: "workspace",
      },
    })
    await vi.waitFor(() =>
      expect(calls.some((c) => c.method === "action.complete")).toBe(true)
    )
    const notify = calls.find((c) => c.method === "ui.notify")!
    expect(
      JSON.parse(
        String((notify.params.args as Record<string, unknown>).message)
      )
    ).toEqual({
      translated: { text: "translated:Hello" },
      status: { status: "ready" },
      aborted: "CANCELLED",
      preAborted: "CANCELLED",
      same: "INVALID_REQUEST",
    })
    expect(calls.find((c) => c.method === "action.complete")?.params).toEqual({
      invocation: "run-1",
    })
    expect(
      calls.filter((c) => c.method === "ai.translate").map((c) => c.params)
    ).toEqual([
      {
        invocation: "run-1",
        args: { source: "en", target: "zh", text: "Hello" },
      },
      {
        invocation: "run-1",
        args: { source: "en", target: "zh", text: "Cancel" },
      },
    ])
    expect(
      calls
        .filter((c) => c.method === "ai.translationStatus")
        .map((c) => c.params)
    ).toEqual([
      {
        invocation: "run-1",
        args: { source: "en", target: "zh" },
      },
    ])
  })

  it("exposes translate and translationStatus to table actions", async () => {
    const { calls, evalHtml, send } = mockGuest((method, params) => {
      const payload = (params.args ?? params) as Record<string, unknown>
      if (method === "ai.translate")
        return { text: `translated:${String(payload.text)}` }
      if (method === "ai.translationStatus") return { status: "ready" }
      return null
    })
    evalHtml(
      extensionHtml(
        `export default function(ctx) {
          ctx.capabilities.actions.registerTableProvider("translator", {
            async getItems() {
              return [{ id: "one", title: "Translate", targets: ["view"] }]
            },
            async run({ capabilities }) {
              const result = {}
              result.translated = await capabilities.ai.translate({
                source: "en",
                target: "zh",
                text: "Hello",
              })
              result.status = await capabilities.ai.translationStatus({
                source: "en",
                target: "zh",
              })
              const controller = new AbortController()
              const pending = capabilities.ai.translate({
                source: "en",
                target: "zh",
                text: "Cancel",
                signal: controller.signal,
              })
              controller.abort()
              try {
                await pending
                result.aborted = "resolved"
              } catch (err) {
                result.aborted = err.code
              }
              try {
                await capabilities.ai.translate({
                  source: "en",
                  target: "en",
                  text: "x",
                })
                result.same = "resolved"
              } catch (err) {
                result.same = err.code
              }
              await capabilities.task.report({
                completed: 1,
                message: JSON.stringify(result),
              })
            },
          })
        }`,
        ["translator"],
        [],
        [],
        false,
        undefined,
        "en",
        true
      )
    )
    await vi.waitFor(() =>
      expect(calls.some((c) => c.method === "table.actions.ready")).toBe(true)
    )
    send({
      observation: "host.tableAction",
      value: {
        id: "list",
        operation: "list",
        provider: "translator",
        tableId: "table",
        viewId: "grid",
        count: 1,
      },
    })
    await vi.waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "table.actions.result" && c.params.runId === "list"
        )
      ).toBe(true)
    )
    send({
      observation: "host.tableAction",
      value: {
        id: "run",
        operation: "run",
        provider: "translator",
        itemId: "one",
        tableId: "table",
        viewId: "grid",
        count: 1,
      },
    })
    await vi.waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "table.actions.result" &&
            c.params.runId === "run" &&
            !("error" in c.params)
        )
      ).toBe(true)
    )
    const report = calls.find(
      (c) => c.method === "table.task.report" && c.params.runId === "run"
    )!
    expect(
      JSON.parse(
        String((report.params.args as Record<string, unknown>).message)
      )
    ).toEqual({
      translated: { text: "translated:Hello" },
      status: { status: "ready" },
      aborted: "CANCELLED",
      same: "INVALID_REQUEST",
    })
    expect(
      calls.filter((c) => c.method === "ai.translate").map((c) => c.params)
    ).toEqual([
      {
        runId: "run",
        args: { source: "en", target: "zh", text: "Hello" },
      },
      {
        runId: "run",
        args: { source: "en", target: "zh", text: "Cancel" },
      },
    ])
    expect(
      calls
        .filter((c) => c.method === "ai.translationStatus")
        .map((c) => c.params)
    ).toEqual([
      {
        runId: "run",
        args: { source: "en", target: "zh" },
      },
    ])
  })
})
