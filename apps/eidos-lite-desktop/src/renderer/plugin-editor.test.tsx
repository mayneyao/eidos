// @vitest-environment jsdom
import { act, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { registerDraftTarget } from "./agent/draft-target"
import { PluginEditor } from "./plugin-editor"
import { applyPluginHostTheme } from "./plugin-host-theme"
import { textDraftLifecycle } from "./text-draft-lifecycle"
import type { PluginRequest } from "@eidos.space/plugin-runtime/rpc"

afterEach(() => {
  document.body.replaceChildren()
  textDraftLifecycle.release()
})
it("reviews a single proposal before appending only to its original composer", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const proposal = {
    spaceId: "space",
    sessionId: "origin",
    text: "First proposal",
  }
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: vi.fn(async () => {}),
      pluginRequest: vi.fn(async () => ({
        response: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: "draft",
          result: null,
        },
        agentDraft: { ...proposal },
      })),
    },
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const append = vi.fn(),
    other = vi.fn()
  const removeOther = registerDraftTarget("other", "origin", other)
  const removeSession = registerDraftTarget("space", "other", other)
  let release: (() => void) | undefined
  try {
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "t",
            url: "eidos-plugin://t/index.html",
            editor: {
              key: "plugin/sheet",
              label: "Sheet",
              pluginName: "Example",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    const frame = host.querySelector("iframe")!
    const propose = () =>
      act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: frame.contentWindow,
            data: {
              protocol: "eidos-plugin",
              apiVersion: 1,
              id: "draft",
              method: "agent.proposeDraft",
              params: { text: proposal.text },
            },
          })
        )
      })
    const click = (label: string) =>
      act(async () => {
        Array.from(host.querySelectorAll("button"))
          .find((b) => b.textContent === label)!
          .click()
      })
    await propose()
    await click("Cancel")
    expect(host.querySelector(".plugin-draft-review")).toBeNull()
    await propose()
    proposal.text = "Changed"
    await propose()
    expect(host.textContent).toContain("First proposal")
    await click("Add to chat")
    expect(other).not.toHaveBeenCalled()
    expect(host.querySelector("[role=alert]")).toBeTruthy()
    release = registerDraftTarget("space", "origin", append)
    await click("Add to chat")
    expect(append).toHaveBeenCalledExactlyOnceWith("First proposal")
    expect(host.querySelector(".plugin-draft-review")).toBeNull()
  } finally {
    release?.()
    removeOther()
    removeSession()
    await act(async () => root.unmount())
  }
})

it("updates a mounted plugin on theme apply and removal without a mode change", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: vi.fn(async () => {}),
      pluginRequest: async () => ({
        response: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: "ready",
          result: null,
        },
      }),
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  let remove: (() => void) | undefined
  try {
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "theme",
            url: "eidos-plugin://theme/index.html",
            editor: { key: "test/theme", label: "Theme", pluginName: "Test" },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    const frame = container.querySelector("iframe")!
    const post = vi.spyOn(frame.contentWindow!, "postMessage")
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "ready",
            method: "view.ready",
            params: null,
          },
        })
      )
    })
    post.mockClear()
    await act(async () => {
      remove = applyPluginHostTheme(document.documentElement, {
        stylesheet: ":root { --theme-surface: #eef; }",
      })
    })
    expect(post).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ observation: "host.theme" }),
      "*"
    )
    post.mockClear()
    await act(async () => {
      remove?.()
    })
    expect(post).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ observation: "host.theme" }),
      "*"
    )
    expect(container.querySelector("iframe")).toBe(frame)
  } finally {
    remove?.()
    await act(async () => root.unmount())
  }
})
it("forwards same-page reuse without replacing the mounted iframe", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: vi.fn(async () => {}),
      pluginRequest: vi.fn(async (_ticket: string, request: PluginRequest) => ({
        response: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: request.id,
          result: null,
        },
        navigation: { key: "test.plugin/chat", route: "", reuse: true },
      })),
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const onNavigate = vi.fn()
  await act(async () =>
    root.render(
      <PluginEditor
        instance={{
          ticket: "same-page",
          url: "eidos-plugin://same-page/index.html",
          editor: {
            key: "test.plugin/chat",
            label: "Chat",
            pluginName: "Test",
          },
        }}
        onDraft={() => {}}
        onFallback={() => {}}
        onRetry={() => {}}
        onNavigate={onNavigate}
      />
    )
  )
  try {
    const frame = container.querySelector("iframe")!
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "navigate",
            method: "ui.navigate",
            params: { viewId: "chat" },
          },
        })
      )
    })
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("test.plugin/chat", true)
    expect(container.querySelector("iframe")).toBe(frame)
    expect(window.eidosLite.closePluginEditor).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
  }
})
it("routes Save only to the focused File View when two surfaces are mounted", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: vi.fn(async () => {}),
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <>
          {["main", "sidebar"].map((ticket) => (
            <PluginEditor
              key={ticket}
              instance={{
                ticket,
                url: `eidos-plugin://${ticket}/index.html`,
                editor: {
                  key: "review/file",
                  label: "Review",
                  pluginName: "Review",
                },
              }}
              onDraft={() => {}}
              onFallback={() => {}}
              onRetry={() => {}}
            />
          ))}
        </>
      )
    )
    const frames = Array.from(container.querySelectorAll("iframe"))
    const mainMessages = vi.spyOn(frames[0]!.contentWindow!, "postMessage")
    const sidebarMessages = vi.spyOn(frames[1]!.contentWindow!, "postMessage")
    mainMessages.mockClear()
    sidebarMessages.mockClear()
    frames[1]!.focus()
    await act(async () =>
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frames[1]!.contentWindow,
          data: { protocol: "eidos-plugin", apiVersion: 1, shortcut: "save" },
        })
      )
    )
    expect(mainMessages).not.toHaveBeenCalled()
    expect(sidebarMessages).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ observation: "host.save" }),
      "*"
    )
    frames[0]!.focus()
    sidebarMessages.mockClear()
    await act(async () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "s",
          ctrlKey: true,
          cancelable: true,
        })
      )
    )
    expect(mainMessages).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ observation: "host.save" }),
      "*"
    )
    expect(sidebarMessages).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
  }
})
it("routes common connections without a data adapter and preserves invocation identity", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const request = vi.fn(async (_ticket: string, message: PluginRequest) => ({
    response: {
      protocol: "eidos-plugin",
      apiVersion: 1,
      id: message.id,
      result: null,
    },
  }))
  const connection = vi.fn().mockResolvedValue(true)
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      pluginRequest: request,
      pluginConnection: connection,
      closePluginEditor: vi.fn(async () => {}),
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await act(async () =>
    root.render(
      <PluginEditor
        instance={{
          ticket: "ticket",
          url: "eidos-plugin://test/index.html",
          editor: {
            key: "test.plugin/page",
            label: "Page",
            pluginName: "Plugin",
          },
        }}
        onDraft={() => {}}
        onFallback={() => {}}
        onRetry={() => {}}
      />
    )
  )
  const source = container.querySelector("iframe")!.contentWindow!
  const response = vi.spyOn(source, "postMessage")
  const send = async (id: string, method: string, params: unknown) =>
    act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          data: { protocol: "eidos-plugin", apiVersion: 1, id, method, params },
        })
      )
    })
  await send("1", "eidos.connection.status", { connection: "model" })
  expect(connection).toHaveBeenCalledWith(
    "ticket",
    "model",
    "status",
    undefined,
    undefined
  )
  expect(response).toHaveBeenCalledWith(
    expect.objectContaining({ id: "1", result: true }),
    "*"
  )
  connection.mockResolvedValueOnce({ configured: true })
  await send("2", "eidos.connection.status", { connection: "model" })
  expect(response).toHaveBeenCalledWith(
    expect.objectContaining({ id: "2", result: true }),
    "*"
  )
  await send("3", "eidos.connection.request", {
    invocation: "run-1",
    args: { connection: "model", body: { prompt: "Hello" } },
  })
  expect(connection).toHaveBeenLastCalledWith(
    "ticket",
    "model",
    "request",
    { prompt: "Hello" },
    "run-1"
  )
  const calls = connection.mock.calls.length
  request.mockResolvedValueOnce({
    response: {
      protocol: "eidos-plugin",
      apiVersion: 1,
      id: "4",
      error: { code: "PERMISSION_DENIED", message: "Expired" },
    },
  } as never)
  await send("4", "eidos.connection.request", {
    invocation: "run-1",
    args: { connection: "model", body: {} },
  })
  expect(connection.mock.calls).toHaveLength(calls)
  expect(response).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "4",
      error: { code: "PERMISSION_DENIED", message: "Expired" },
    }),
    "*"
  )
  await act(async () => root.unmount())
})

it("notifies configuration observers after writes and file revisions", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      pluginRequest: vi.fn(async (_ticket: string, message: PluginRequest) => ({
        response: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: message.id,
          result: null,
        },
      })),
      closePluginEditor: vi.fn(async () => {}),
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const onTableRequest = vi.fn().mockResolvedValue({ value: {}, version: "v2" })
  const render = (revision: number) => (
    <PluginEditor
      instance={{
        ticket: "ticket",
        url: "eidos-plugin://test/index.html",
        editor: {
          key: "test.plugin/file",
          label: "File",
          pluginName: "Plugin",
        },
      }}
      onTableRequest={onTableRequest}
      tableRevision={revision}
      onDraft={() => {}}
      onFallback={() => {}}
      onRetry={() => {}}
    />
  )
  await act(async () => root.render(render(1)))
  const source = container.querySelector("iframe")!.contentWindow!
  const post = vi.spyOn(source, "postMessage")
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        source,
        data: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: "1",
          method: "eidos.pluginConfig.write",
          params: { tableId: "t", value: {}, expectedVersion: "v1" },
        },
      })
    )
  })
  expect(onTableRequest).toHaveBeenCalledOnce()
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({ observation: "host.table" }),
    "*"
  )
  post.mockClear()
  await act(async () => root.render(render(2)))
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({ observation: "host.table" }),
    "*"
  )
  await act(async () => root.unmount())
})
it("accepts only its own frame, preserves acknowledged drafts, and keeps StrictMode tickets alive", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const close = vi.fn(async () => {})
  const draft = { text: "a,b", expectedRevision: "revision" }
  const request = vi.fn(async (_ticket: string, message: PluginRequest) => ({
    response: {
      protocol: "eidos-plugin",
      apiVersion: 1,
      id: message.id,
      result: null,
    },
    draft,
  }))
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      pluginRequest: request,
      closePluginEditor: close,
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const onDraft = vi.fn()
  await act(async () =>
    root.render(
      <StrictMode>
        <PluginEditor
          instance={{
            ticket: "ticket",
            url: "eidos-plugin://test/index.html",
            editor: { key: "test.csv/table", label: "CSV", pluginName: "CSV" },
          }}
          onDraft={onDraft}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      </StrictMode>
    )
  )
  expect(close).not.toHaveBeenCalled()
  const frame = container.querySelector("iframe")!
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
  const data = {
    protocol: "eidos-plugin",
    apiVersion: 1,
    id: "1",
    method: "document.edit",
    params: draft,
  }
  await act(async () => {
    window.dispatchEvent(new MessageEvent("message", { source: window, data }))
  })
  expect(request).not.toHaveBeenCalled()
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", { source: frame.contentWindow, data })
    )
  })
  expect(request).toHaveBeenCalledWith("ticket", data)
  expect(onDraft).toHaveBeenCalledWith(draft, undefined)
  await act(async () => root.unmount())
  expect(close).toHaveBeenCalledExactlyOnceWith("ticket")
})
it("offers recovery after the frame attempts another navigation", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: vi.fn(async () => {}),
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  const fallback = vi.fn()
  await act(async () =>
    root.render(
      <PluginEditor
        instance={{
          ticket: "ticket",
          url: "eidos-plugin://test/index.html",
          editor: { key: "test.csv/table", label: "CSV", pluginName: "CSV" },
        }}
        onDraft={() => {}}
        onFallback={fallback}
        onRetry={() => {}}
      />
    )
  )
  const frame = container.querySelector("iframe")!
  await act(async () => {
    frame.dispatchEvent(new Event("load"))
    frame.dispatchEvent(new Event("load"))
  })
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "navigation was blocked"
  )
  await act(async () => {
    ;[...container.querySelectorAll("button")]
      .find((button) => button.textContent === "Use built-in editor")!
      .click()
  })
  expect(fallback).toHaveBeenCalledOnce()
  await act(async () => root.unmount())
})

const MIC_UUID = "123e4567-e89b-12d3-a456-426614174000"
const MIC_URL = `eidos-plugin://${MIC_UUID}/index.html`
const MIC_ORIGIN = `eidos-plugin://${MIC_UUID}`

it("enables per-instance same-origin mic policy, enforces strict postMessage origin, and revokes via iframe removal/remount denied", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let resolvePendingRpc: ((value: unknown) => void) | null = null
  const close = vi.fn(async () => {})
  const revokeMicrophone = vi.fn(async () => {})
  const request = vi.fn(async (_ticket: string, message: PluginRequest) => {
    if (message.method === "fs.stat") {
      return new Promise((resolve) => {
        resolvePendingRpc = resolve
      })
    }
    return {
      response: {
        protocol: "eidos-plugin",
        apiVersion: 1,
        id: message.id,
        result: null,
      },
    }
  })
  let emitPluginEvent:
    | ((payload: {
        ticket: string
        event: {
          protocol: string
          apiVersion: 1
          observation: string
          value: unknown
        }
      }) => void)
    | undefined
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: (listener: typeof emitPluginEvent) => {
        emitPluginEvent = listener
        return () => {}
      },
      pluginRequest: request,
      closePluginEditor: close,
      revokePluginMicrophone: revokeMicrophone,
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-ticket",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    const bar = container.querySelector(".plugin-microphone-bar")
    expect(bar?.getAttribute("data-microphone-state")).toBe("enabled")
    expect(bar?.textContent).toContain("Can request microphone access")

    const frame = container.querySelector("iframe")!
    expect(frame.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin"
    )
    expect(frame.getAttribute("allow")).toContain("microphone 'src'")
    expect(frame.getAttribute("allow")).toContain("camera 'none'")
    expect(frame.getAttribute("allow")).toContain("display-capture 'none'")

    const post = vi.spyOn(frame.contentWindow!, "postMessage")
    await act(async () => {
      frame.dispatchEvent(new Event("load"))
    })
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ observation: "host.locale" }),
      MIC_ORIGIN
    )
    post.mockClear()

    // Reject wrong origins even from the same contentWindow.
    for (const badOrigin of [
      "null",
      "",
      "https://evil.example",
      "eidos-plugin://00000000-0000-0000-0000-000000000000",
    ]) {
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: badOrigin,
            source: frame.contentWindow,
            data: {
              protocol: "eidos-plugin",
              apiVersion: 1,
              id: `bad-${badOrigin}`,
              method: "view.ready",
              params: null,
            },
          })
        )
      })
    }
    expect(request).not.toHaveBeenCalled()

    // Reject wrong source even with the matching origin.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: MIC_ORIGIN,
          source: window,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "wrong-source",
            method: "view.ready",
            params: null,
          },
        })
      )
    })
    expect(request).not.toHaveBeenCalled()

    // Accept exact origin + exact source and reply with exact targetOrigin.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: MIC_ORIGIN,
          source: frame.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "ready-1",
            method: "view.ready",
            params: null,
          },
        })
      )
    })
    expect(request).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ observation: "host.theme" }),
      MIC_ORIGIN
    )
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ready-1", result: null }),
      MIC_ORIGIN
    )
    for (const call of post.mock.calls) {
      expect(call[1]).toBe(MIC_ORIGIN)
    }

    post.mockClear()
    await act(async () => {
      emitPluginEvent?.({
        ticket: "mic-ticket",
        event: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          observation: "host.custom",
          value: "ok",
        },
      })
    })
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ observation: "host.custom" }),
      MIC_ORIGIN
    )

    // Start an in-flight RPC before revoking microphone access.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: MIC_ORIGIN,
          source: frame.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "inflight-1",
            method: "fs.stat",
            params: { path: "Journal/a.wav" },
          },
        })
      )
    })
    expect(resolvePendingRpc).not.toBeNull()

    // Click Revoke: old iframe must be removed and replaced with a denied opaque iframe.
    const oldWindow = frame.contentWindow!
    post.mockClear()
    const revokeButton = container.querySelector<HTMLButtonElement>(
      ".plugin-microphone-revoke"
    )!
    await act(async () => {
      revokeButton.click()
    })

    expect(frame.isConnected).toBe(false)
    expect(close).not.toHaveBeenCalled()
    expect(revokeMicrophone).toHaveBeenCalledExactlyOnceWith("mic-ticket")
    const remounted = container.querySelector("iframe")!
    expect(remounted).not.toBe(frame)
    expect(remounted.getAttribute("sandbox")).toBe("allow-scripts")
    expect(remounted.getAttribute("allow")).toContain("microphone 'none'")
    expect(remounted.getAttribute("allow")).toContain("camera 'none'")
    expect(remounted.getAttribute("allow")).toContain("display-capture 'none'")

    const revokedBar = container.querySelector(".plugin-microphone-bar")
    expect(revokedBar?.getAttribute("data-microphone-state")).toBe("revoked")
    expect(revokedBar?.textContent).toContain("Microphone access revoked")
    expect(container.querySelector(".plugin-microphone-revoke")).toBeNull()

    // Completing the old frame's in-flight RPC must not post to either window.
    const remountedPost = vi.spyOn(remounted.contentWindow!, "postMessage")
    await act(async () => {
      resolvePendingRpc!({
        response: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: "inflight-1",
          result: { size: 10 },
        },
      })
    })
    expect(post).not.toHaveBeenCalled()
    expect(remountedPost).not.toHaveBeenCalled()

    // First load on the remounted denied iframe must not trigger navigation blocked.
    await act(async () => {
      remounted.dispatchEvent(new Event("load"))
    })
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(remountedPost).toHaveBeenCalledWith(
      expect.objectContaining({ observation: "host.locale" }),
      "*"
    )

    // Messages claiming the old mic origin are rejected on the opaque remounted frame.
    const countBefore = request.mock.calls.length
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: MIC_ORIGIN,
          source: remounted.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "bad-after-revoke",
            method: "view.ready",
            params: null,
          },
        })
      )
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: oldWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "old-window",
            method: "view.ready",
            params: null,
          },
        })
      )
    })
    expect(request.mock.calls).toHaveLength(countBefore)

    // Remounted opaque frame connects cleanly with opaque origin.
    remountedPost.mockClear()
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: remounted.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "ready-2",
            method: "view.ready",
            params: null,
          },
        })
      )
    })
    expect(request.mock.calls).toHaveLength(countBefore + 1)
    expect(remountedPost).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ready-2", result: null }),
      "*"
    )
  } finally {
    await act(async () => root.unmount())
  }
})

it("fails closed when main sets microphone on an invalid URL and keeps non-mic frames opaque", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const request = vi.fn(async () => ({
    response: {
      protocol: "eidos-plugin",
      apiVersion: 1,
      id: "1",
      result: null,
    },
  }))
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      pluginRequest: request,
      closePluginEditor: vi.fn(async () => {}),
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "invalid-mic-url",
            url: "eidos-plugin://not-a-uuid/index.html",
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    const frame = container.querySelector("iframe")!
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
    expect(frame.getAttribute("allow")).toContain("microphone 'none'")
    expect(frame.getAttribute("allow")).toContain("camera 'none'")
    expect(frame.getAttribute("allow")).toContain("display-capture 'none'")
    expect(container.querySelector(".plugin-microphone-bar")).toBeNull()

    // Reject spoofed non-opaque origins on opaque frames too.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          source: frame.contentWindow,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "1",
            method: "view.ready",
            params: null,
          },
        })
      )
    })
    expect(request).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
  }
})

it("prevents navigation leaks by unmounting the iframe, closing the ticket, and blocking messages on second load", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const close = vi.fn(async () => {})
  const request = vi.fn(async () => ({
    response: {
      protocol: "eidos-plugin",
      apiVersion: 1,
      id: "nav",
      result: null,
    },
  }))
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      pluginRequest: request,
      closePluginEditor: close,
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "nav-mic",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    const frame = container.querySelector("iframe")!
    const win = frame.contentWindow!
    const post = vi.spyOn(win, "postMessage")
    await act(async () => {
      frame.dispatchEvent(new Event("load"))
    })
    post.mockClear()

    await act(async () => {
      frame.dispatchEvent(new Event("load"))
    })
    expect(post).not.toHaveBeenCalled()
    expect(container.querySelector("iframe")).toBeNull()
    expect(container.querySelector(".plugin-microphone-bar")).toBeNull()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "navigation was blocked"
    )
    expect(close).toHaveBeenCalledExactlyOnceWith("nav-mic")

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: MIC_ORIGIN,
          source: win,
          data: {
            protocol: "eidos-plugin",
            apiVersion: 1,
            id: "after-nav",
            method: "view.ready",
            params: null,
          },
        })
      )
    })
    expect(request).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
  }
})

it("tears down mic iframe on tab switch, hidden ancestor, and document hidden, while preserving non-mic frames", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const close = vi.fn(async () => {})
  const onRetry = vi.fn()
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: close,
    },
  })
  const wrapper = document.createElement("div")
  document.body.append(wrapper)
  const root = createRoot(wrapper)
  try {
    // 1. Tab switch via visible={false} tears down mic iframe and closes ticket.
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-tab",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(wrapper.querySelector("iframe")).not.toBeNull()

    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-tab",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible={false}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(wrapper.querySelector("iframe")).toBeNull()
    expect(close).toHaveBeenCalledExactlyOnceWith("mic-tab")

    // Returning to visible triggers onRetry once without resurrecting the closed ticket.
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-tab",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(onRetry).toHaveBeenCalledOnce()
    expect(wrapper.querySelector("iframe")).toBeNull()

    // 2. Document visibilitychange -> hidden tears down a fresh mic instance.
    onRetry.mockClear()
    close.mockClear()
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-vis",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(wrapper.querySelector("iframe")).not.toBeNull()
    const origHidden = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "hidden"
    )
    const origVisibility = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "visibilityState"
    )
    try {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => true,
      })
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      })
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"))
      })
      expect(wrapper.querySelector("iframe")).toBeNull()
      expect(close).toHaveBeenCalledExactlyOnceWith("mic-vis")
    } finally {
      if (origHidden) Object.defineProperty(document, "hidden", origHidden)
      else delete (document as { hidden?: boolean }).hidden
      if (origVisibility)
        Object.defineProperty(document, "visibilityState", origVisibility)
      else delete (document as { visibilityState?: string }).visibilityState
    }

    // 3. Hidden ancestor attribute tears down a fresh mic instance.
    close.mockClear()
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-ancestor",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    expect(wrapper.querySelector("iframe")).not.toBeNull()
    await act(async () => {
      wrapper.hidden = true
      await Promise.resolve()
    })
    expect(wrapper.querySelector("iframe")).toBeNull()
    expect(close).toHaveBeenCalledExactlyOnceWith("mic-ancestor")
    wrapper.hidden = false

    // 4. Non-mic plugin frame is preserved across visible={false} -> visible={true}.
    close.mockClear()
    const nonMicRetry = vi.fn()
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "plain-tab",
            url: "eidos-plugin://plain/index.html",
            editor: {
              key: "plain/page",
              label: "Plain",
              pluginName: "Plain",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={nonMicRetry}
        />
      )
    )
    const plainFrame = wrapper.querySelector("iframe")!
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "plain-tab",
            url: "eidos-plugin://plain/index.html",
            editor: {
              key: "plain/page",
              label: "Plain",
              pluginName: "Plain",
            },
          }}
          visible={false}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={nonMicRetry}
        />
      )
    )
    expect(wrapper.querySelector("iframe")).toBe(plainFrame)
    expect(close).not.toHaveBeenCalled()
    expect(nonMicRetry).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
  }
})

it("ignores self-initiated host.closed on hidden teardown so reshow retries, while still handling real host.closed", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let emitPluginEvent:
    | ((payload: {
        ticket: string
        event: {
          protocol: string
          apiVersion: 1
          observation: string
          value: unknown
        }
      }) => void)
    | undefined
  const close = vi.fn(async (ticket: string) => {
    emitPluginEvent?.({
      ticket,
      event: {
        protocol: "eidos-plugin",
        apiVersion: 1,
        observation: "host.closed",
        value: null,
      },
    })
  })
  const onRetry = vi.fn()
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: (listener: typeof emitPluginEvent) => {
        emitPluginEvent = listener
        return () => {}
      },
      closePluginEditor: close,
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-self-close",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(container.querySelector("iframe")).not.toBeNull()

    // Hiding calls closePluginEditor which synchronously emits host.closed.
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-self-close",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible={false}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(close).toHaveBeenCalledExactlyOnceWith("mic-self-close")
    expect(container.querySelector("iframe")).toBeNull()
    expect(container.querySelector('[role="alert"]')).toBeNull()

    // Reshowing still triggers onRetry rather than staying stuck on host.closed.
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-self-close",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(onRetry).toHaveBeenCalledOnce()
    expect(container.querySelector('[role="alert"]')).toBeNull()

    // A genuine external host.closed on an active visible instance still surfaces an error.
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-real-close",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          visible
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={onRetry}
        />
      )
    )
    expect(container.querySelector("iframe")).not.toBeNull()
    await act(async () => {
      emitPluginEvent?.({
        ticket: "mic-real-close",
        event: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          observation: "host.closed",
          value: null,
        },
      })
    })
    expect(container.querySelector("iframe")).toBeNull()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Plugin instance closed"
    )
  } finally {
    await act(async () => root.unmount())
  }
})

it("handles revokePluginMicrophone failure honestly while keeping the iframe denied and allowing retry", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const close = vi.fn(async () => {})
  const revokeMicrophone = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("Disk full"))
    .mockResolvedValueOnce(undefined)
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: close,
      revokePluginMicrophone: revokeMicrophone,
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-fail-revoke",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    const originalFrame = container.querySelector("iframe")!
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".plugin-microphone-revoke")!
        .click()
    })

    // Iframe is still immediately removed and remounted opaque/denied.
    expect(originalFrame.isConnected).toBe(false)
    const remounted = container.querySelector("iframe")!
    expect(remounted.getAttribute("sandbox")).toBe("allow-scripts")
    expect(remounted.getAttribute("allow")).toContain("microphone 'none'")

    // Host bar honestly reports failure and does not claim saved approval was cleared.
    const bar = container.querySelector(".plugin-microphone-bar")!
    expect(bar.getAttribute("data-microphone-state")).toBe("revoke-failed")
    expect(bar.querySelector('[role="alert"]')?.textContent).toContain(
      "Microphone stopped. Could not clear saved permission."
    )
    expect(bar.textContent).not.toContain("Microphone access revoked")
    expect(revokeMicrophone).toHaveBeenCalledTimes(1)

    // Retrying succeeds and transitions cleanly to revoked without re-enabling mic.
    await act(async () => {
      bar.querySelector<HTMLButtonElement>(".plugin-microphone-revoke")!.click()
    })
    expect(revokeMicrophone).toHaveBeenCalledTimes(2)
    expect(bar.getAttribute("data-microphone-state")).toBe("revoked")
    expect(bar.textContent).toContain("Microphone access revoked")
    expect(bar.querySelector(".plugin-microphone-revoke")).toBeNull()
    expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe(
      "allow-scripts"
    )
  } finally {
    await act(async () => root.unmount())
  }
})

it("waits for an in-flight revokePluginMicrophone before closing the ticket on unmount", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const events: string[] = []
  let finishRevoke!: () => void
  const revokeMicrophone = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        events.push("revoke:start")
        finishRevoke = () => {
          events.push("revoke:done")
          resolve()
        }
      })
  )
  const close = vi.fn(async () => {
    events.push("close")
  })
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: close,
      revokePluginMicrophone: revokeMicrophone,
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await act(async () =>
    root.render(
      <PluginEditor
        instance={{
          ticket: "mic-race",
          url: MIC_URL,
          microphone: true,
          editor: {
            key: "voice.diary/page",
            label: "Voice Diary",
            pluginName: "Voice Diary",
          },
        }}
        onDraft={() => {}}
        onFallback={() => {}}
        onRetry={() => {}}
      />
    )
  )
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>(".plugin-microphone-revoke")!
      .click()
  })
  expect(
    container
      .querySelector(".plugin-microphone-bar")
      ?.getAttribute("data-microphone-state")
  ).toBe("revoking")

  // Unmount immediately while revoke IPC is still in flight.
  await act(async () => root.unmount())
  expect(close).not.toHaveBeenCalled()

  // Closing runs only after revoke settles, preventing a main-process ticket race.
  await act(async () => {
    finishRevoke()
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(close).toHaveBeenCalledExactlyOnceWith("mic-race")
  expect(events).toEqual(["revoke:start", "revoke:done", "close"])
})

it("treats missing revokePluginMicrophone IPC as failed and isolates late revoke errors across tickets", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const close = vi.fn(async () => {})
  Object.assign(window, {
    eidosLite: {
      onPluginEvent: () => () => {},
      closePluginEditor: close,
    },
  })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  try {
    // 1. Missing IPC stops current frame but never claims persistent revoke succeeded.
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-missing-ipc",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    const firstFrame = container.querySelector("iframe")!
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".plugin-microphone-revoke")!
        .click()
    })
    expect(firstFrame.isConnected).toBe(false)
    expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe(
      "allow-scripts"
    )
    expect(container.querySelector("iframe")?.getAttribute("allow")).toContain(
      "microphone 'none'"
    )
    const missingBar = container.querySelector(".plugin-microphone-bar")!
    expect(missingBar.getAttribute("data-microphone-state")).toBe(
      "revoke-failed"
    )
    expect(missingBar.querySelector('[role="alert"]')?.textContent).toContain(
      "Microphone stopped. Could not clear saved permission."
    )
    expect(missingBar.textContent).not.toContain("Microphone access revoked")

    // 2. Late rejection from ticket A must not leak into ticket B.
    let rejectA!: (cause: Error) => void
    const revokeA = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectA = reject
        })
    )
    Object.assign(window, {
      eidosLite: {
        onPluginEvent: () => () => {},
        closePluginEditor: close,
        revokePluginMicrophone: revokeA,
      },
    })
    const ticketBUrl =
      "eidos-plugin://223e4567-e89b-12d3-a456-426614174000/index.html"
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-ticket-a",
            url: MIC_URL,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".plugin-microphone-revoke")!
        .click()
    })
    await act(async () =>
      root.render(
        <PluginEditor
          instance={{
            ticket: "mic-ticket-b",
            url: ticketBUrl,
            microphone: true,
            editor: {
              key: "voice.diary/page",
              label: "Voice Diary",
              pluginName: "Voice Diary",
            },
          }}
          onDraft={() => {}}
          onFallback={() => {}}
          onRetry={() => {}}
        />
      )
    )
    await act(async () => {
      rejectA(new Error("late failure"))
      await Promise.resolve()
      await Promise.resolve()
    })
    const barB = container.querySelector(".plugin-microphone-bar")!
    expect(barB.getAttribute("data-microphone-state")).toBe("enabled")
    expect(barB.textContent).toContain("Can request microphone access")
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin"
    )
  } finally {
    await act(async () => root.unmount())
  }
})
