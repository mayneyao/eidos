import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import {
  parseRequest,
  PluginError,
  PLUGIN_PROTOCOL,
  type TextChange,
  type PluginRequest,
} from "@eidos.space/plugin-runtime/rpc"
import type { PluginOpenResult, PluginRpcResult } from "../shared/plugins"
import { useEidosLiteI18n } from "./i18n"
import { textDraftLifecycle } from "./text-draft-lifecycle"
import { acceptDraft } from "./agent/draft-target"
import { pluginTheme } from "./plugin-theme"
import { resourceClipPath } from "./plugin-resource-clip"
import type {
  PluginResourceContent,
  PluginResourceRect,
} from "../shared/plugins"

type Instance = NonNullable<PluginOpenResult["instance"]>
const PluginResource = lazy(async () => {
  const module = await import("./plugin-resource")
  return { default: module.PluginResource }
})

export function PluginEditor({
  instance,
  closeOnUnmount = true,
  onDraft,
  onFallback,
  onRetry,
  onNotification,
  onNavigate,
  onOpenFile,
  onTableRequest,
  allowModelRequest,
  onAskAgent,
  tableRevision,
  hostEvent,
  onError,
}: {
  instance: Instance
  closeOnUnmount?: boolean
  onDraft(change: TextChange | null, path?: string): void
  onFallback(): void
  onRetry(): void
  onNotification?(message: string): void
  onNavigate?(key: string, reuse?: boolean): void
  onOpenFile?(path: string): void
  onTableRequest?(request: PluginRequest): Promise<unknown>
  onAskAgent?(spaceId: string, text: string): boolean
  allowModelRequest?(params: unknown): boolean
  tableRevision?: unknown
  hostEvent?: { observation: string; value: unknown }
  onError?(message: string): void
}) {
  const { t, locale } = useEidosLiteI18n()
  const allowAI = useRef(allowModelRequest)
  allowAI.current = allowModelRequest
  const frame = useRef<HTMLIFrameElement>(null)
  const explorerSurface = hostEvent?.observation === "host.explorer"
  // The browsing-context name is available synchronously to the sandbox,
  // before mounting or waiting for the host.theme round trip.
  const initialTheme = useMemo(
    () =>
      `eidos-plugin-theme:${JSON.stringify(pluginTheme(explorerSurface ? "explorer" : "editor"))}`,
    [instance.ticket, explorerSurface]
  )
  useEffect(() => {
    const element = frame.current
    const sendLocale = () =>
      element?.contentWindow?.postMessage(
        {
          protocol: PLUGIN_PROTOCOL,
          apiVersion: 1,
          observation: "host.locale",
          value: locale === "zh" ? "zh-CN" : locale,
        },
        "*"
      )
    sendLocale()
    element?.addEventListener("load", sendLocale)
    return () => element?.removeEventListener("load", sendLocale)
  }, [locale, instance.ticket])
  const loads = useRef(0)
  const lease = useRef<string | null>(null)
  const callbacks = useRef({
    onDraft,
    onRetry,
    onNotification,
    onNavigate,
    onOpenFile,
    onTableRequest,
    t,
  })
  callbacks.current = {
    onDraft,
    onRetry,
    onNotification,
    onNavigate,
    onOpenFile,
    onTableRequest,
    t,
  }
  const [error, setError] = useState<string | null>(null)
  const [closed, setClosed] = useState(false)
  const [proposal, setProposal] = useState<PluginRpcResult["agentDraft"]>()
  const [unavailable, setUnavailable] = useState(false)
  const [notification, setNotification] = useState<string | null>(null)
  const [resources, setResources] = useState<
    Record<
      string,
      { content: PluginResourceContent; rect?: PluginResourceRect }
    >
  >({})
  const errorCallback = useRef(onError)
  errorCallback.current = onError
  const hostEventRef = useRef(hostEvent)
  hostEventRef.current = hostEvent
  useEffect(() => {
    if (error) errorCallback.current?.(error)
  }, [error])
  useEffect(() => {
    if (hostEvent)
      frame.current?.contentWindow?.postMessage(
        { protocol: PLUGIN_PROTOCOL, apiVersion: 1, ...hostEvent },
        "*"
      )
  }, [hostEvent])
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      {
        protocol: PLUGIN_PROTOCOL,
        apiVersion: 1,
        observation: "host.table",
        value: null,
      },
      "*"
    )
  }, [tableRevision])
  useEffect(() => {
    lease.current = instance.ticket
    const ownsSave = () => {
      const surface = frame.current?.closest(".plugin-editor")
      return (
        surface?.contains(document.activeElement) &&
        !surface.parentElement?.closest(".plugin-editor") &&
        !surface.closest("[inert]")
      )
    }
    const save = () => {
      // Embedded resources route Save to the enclosing file view.
      if (!ownsSave()) return
      frame.current?.contentWindow?.postMessage(
        {
          protocol: PLUGIN_PROTOCOL,
          apiVersion: 1,
          observation: "host.save",
          value: null,
        },
        "*"
      )
    }
    const keydown = (event: KeyboardEvent) => {
      if (
        !event.defaultPrevented &&
        ownsSave() &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault()
        save()
      }
    }
    window.addEventListener("keydown", keydown)
    window.addEventListener("eidos-plugin:save", save)
    loads.current = 0
    setError(null)
    setClosed(false)
    setProposal(undefined)
    setUnavailable(false)
    setResources({})
    let connected = false
    const sendTheme = () => {
      if (connected)
        frame.current?.contentWindow?.postMessage(
          {
            protocol: PLUGIN_PROTOCOL,
            apiVersion: 1,
            observation: "host.theme",
            value: pluginTheme(
              frame.current?.closest(".plugin-explorer") ? "explorer" : "editor"
            ),
          },
          "*"
        )
    }
    // A theme package can be applied or cleared without changing light/dark mode.
    const themeObserver = new MutationObserver((changes) => {
      if (
        changes.some(
          (change) =>
            change.type === "attributes" ||
            [...change.addedNodes, ...change.removedNodes].some(
              (node) =>
                node instanceof HTMLStyleElement &&
                node.hasAttribute("data-eidos-plugin-theme")
            )
        )
      )
        sendTheme()
    })
    themeObserver.observe(document.head, { childList: true })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    })
    const appearance = window.matchMedia?.("(prefers-color-scheme: dark)")
    appearance?.addEventListener("change", sendTheme)
    let pending = 0
    const timeout = setTimeout(() => {
      if (!connected)
        setError(
          callbacks.current.t(
            "Plugin did not connect. Retry or use the built-in editor."
          )
        )
    }, 10_000)
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || pending >= 64) return
      if (
        event.data?.protocol === PLUGIN_PROTOCOL &&
        event.data?.apiVersion === 1 &&
        event.data?.shortcut === "save"
      ) {
        window.dispatchEvent(new Event("eidos-plugin:save"))
        return
      }
      let request
      try {
        request = parseRequest(event.data)
      } catch {
        return
      }
      if (textDraftLifecycle.isLocked) return
      if (request.method === "extension.failed") {
        const params = request.params as { message?: unknown } | null
        setError(
          typeof params?.message === "string"
            ? params.message
            : "Plugin activation failed"
        )
      }
      const source = event.source as Window
      pending++
      // A preview or network call can wait for user input. Only table writes
      // participate in the close/save barrier; otherwise closing would deadlock.
      const track = (operation: Promise<void>) =>
        (request.method.startsWith("ai.") ||
          request.method.startsWith("table.") ||
          request.method.startsWith("eidos.") ||
          request.method.startsWith("media.")) &&
        request.method !== "table.target.update" &&
        request.method !== "table.pluginConfig.write" &&
        request.method !== "eidos.pluginConfig.write"
          ? operation
          : textDraftLifecycle.track(operation)
      const dispatch = () => {
        if (
          request.method.startsWith("ai.") &&
          allowAI.current &&
          !allowAI.current(request.params)
        )
          return Promise.reject<PluginRpcResult>(
            new PluginError("PERMISSION_DENIED", "Table action is not running")
          )
        return window.eidosLite.pluginRequest(instance.ticket, request)
      }
      void track(
        ((request.method.startsWith("eidos.connection.") ||
          ((request.method.startsWith("table.") ||
            request.method.startsWith("eidos.")) &&
            callbacks.current.onTableRequest)) &&
        !closed
          ? window.eidosLite
              .pluginRequest(instance.ticket, request)
              .then(async (authorization) => {
                if ("error" in authorization.response)
                  throw new PluginError(
                    authorization.response.error.code,
                    authorization.response.error.message
                  )
                if (lease.current !== instance.ticket)
                  throw new Error("Table view closed")
                if (
                  request.method === "eidos.connection.status" ||
                  request.method === "eidos.connection.request"
                ) {
                  const envelope = request.params as {
                    invocation?: string
                    args?: unknown
                  } | null
                  const invocation =
                    typeof envelope?.invocation === "string"
                      ? envelope.invocation
                      : undefined
                  const params = (
                    invocation ? envelope?.args : request.params
                  ) as {
                    connection?: unknown
                    body?: unknown
                  } | null
                  if (!params || typeof params.connection !== "string")
                    throw new Error("Invalid connection")
                  const result = await window.eidosLite.pluginConnection(
                    instance.ticket,
                    params.connection,
                    request.method === "eidos.connection.status"
                      ? "status"
                      : "request",
                    params.body,
                    invocation
                  )
                  return request.method === "eidos.connection.status"
                    ? typeof result === "boolean"
                      ? result
                      : !!(
                          result &&
                          typeof result === "object" &&
                          "configured" in result &&
                          result.configured
                        )
                    : result
                }
                if (!callbacks.current.onTableRequest)
                  throw new Error("File view closed")
                const result = await callbacks.current.onTableRequest(request)
                if (
                  lease.current === instance.ticket &&
                  request.method.endsWith("pluginConfig.write")
                )
                  frame.current?.contentWindow?.postMessage(
                    {
                      protocol: PLUGIN_PROTOCOL,
                      apiVersion: 1,
                      observation: "host.table",
                      value: null,
                    },
                    "*"
                  )
                return result
              })
              .then(
                (result): PluginRpcResult => ({
                  response: {
                    protocol: PLUGIN_PROTOCOL,
                    apiVersion: 1,
                    id: request.id,
                    result,
                  },
                })
              )
          : dispatch()
        )
          .then((result) => {
            if (lease.current !== instance.ticket) return
            if (result.resource) {
              const change = result.resource
              setResources((previous) => {
                const next = { ...previous }
                if (change.kind === "dispose") delete next[change.id]
                else if (change.kind === "mount")
                  next[change.id] = {
                    ...previous[change.id],
                    content: change.content,
                  }
                else if (next[change.id])
                  next[change.id] = {
                    ...next[change.id]!,
                    rect: change.rect,
                  }
                return next
              })
            }
            if (
              request.method === "view.ready" &&
              "result" in result.response
            ) {
              connected = true
              sendTheme()
              if (hostEventRef.current)
                source.postMessage(
                  {
                    protocol: PLUGIN_PROTOCOL,
                    apiVersion: 1,
                    ...hostEventRef.current,
                  },
                  "*"
                )
              clearTimeout(timeout)
            }
            if (result.draft !== undefined)
              callbacks.current.onDraft(result.draft, result.draftPath)
            if (result.agentDraft) {
              // Never replace text while the user is reviewing it.
              setProposal((prev) => prev ?? result.agentDraft)
            }
            if (result.notification !== undefined) {
              setNotification(result.notification)
              callbacks.current.onNotification?.(result.notification)
            }
            source.postMessage(result.response, "*")
            if (result.navigation)
              callbacks.current.onNavigate?.(
                result.navigation.key,
                result.navigation.reuse
              )
            if (result.openFile) callbacks.current.onOpenFile?.(result.openFile)
          })
          .catch((cause: unknown) => {
            if (lease.current !== instance.ticket) return
            const message =
              cause instanceof Error ? cause.message : "Plugin request failed"
            if (
              !request.method.startsWith("table.") &&
              !request.method.startsWith("eidos.connection.")
            )
              setError(`${request.method}: ${message}`)
            source.postMessage(
              {
                protocol: PLUGIN_PROTOCOL,
                apiVersion: 1,
                id: request.id,
                error: {
                  code: cause instanceof PluginError ? cause.code : "IO_ERROR",
                  message,
                },
              },
              "*"
            )
          })
          .finally(() => {
            pending--
          })
      )
    }
    window.addEventListener("message", receive)
    const unsubscribe = window.eidosLite.onPluginEvent(({ ticket, event }) => {
      if (
        event.observation === "host.rollback" &&
        typeof event.value === "string" &&
        (instance.editor.key === event.value ||
          instance.editor.key.startsWith(`${event.value}/`))
      ) {
        callbacks.current.onRetry()
        return
      }
      if (event.observation === "host.diagnostic") {
        setNotification(String(event.value))
        return
      }
      if (ticket === instance.ticket && event.observation === "host.reload") {
        callbacks.current.onRetry()
        return
      }
      if (ticket === instance.ticket && event.observation === "host.closed") {
        setClosed(true)
        setError(
          (previous) =>
            previous ??
            callbacks.current.t(
              "Plugin instance closed. Retry or use the built-in editor."
            )
        )
        return
      }
      if (ticket === instance.ticket && lease.current === ticket) {
        if (event.draft !== undefined)
          callbacks.current.onDraft(event.draft, event.draftPath)
        frame.current?.contentWindow?.postMessage(event, "*")
      }
    })
    return () => {
      lease.current = null
      themeObserver.disconnect()
      appearance?.removeEventListener("change", sendTheme)
      window.removeEventListener("message", receive)
      window.removeEventListener("keydown", keydown)
      window.removeEventListener("eidos-plugin:save", save)
      unsubscribe()
      clearTimeout(timeout)
      // React StrictMode replays effects without disposing the actual frame.
      queueMicrotask(() => {
        if (closeOnUnmount && lease.current !== instance.ticket)
          void window.eidosLite
            .closePluginEditor(instance.ticket)
            .catch(() => {})
      })
    }
  }, [instance.ticket])
  return (
    <section className="plugin-editor" aria-label={instance.editor.label}>
      {!closed && !error && proposal && (
        <div className="plugin-draft-review">
          <div dir="auto">{proposal.text}</div>
          {unavailable && (
            <span role="alert">
              {proposal.sideSkill
                ? t("Enable Pite to use skills.")
                : t("Open the original chat and finish any queued edit first.")}
            </span>
          )}
          <footer>
            <strong>{instance.editor.pluginName}</strong>
            <button
              type="button"
              onClick={() => {
                setProposal(undefined)
                setUnavailable(false)
              }}
            >
              {t("Cancel")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (
                  !(proposal.sideSkill
                    ? onAskAgent?.(proposal.spaceId, proposal.text)
                    : acceptDraft(proposal))
                ) {
                  setUnavailable(true)
                  return
                }
                setProposal(undefined)
                setUnavailable(false)
              }}
            >
              {t("Add to chat")}
            </button>
          </footer>
        </div>
      )}
      {notification && <div role="status">{notification}</div>}
      {error && (
        <div className="plugin-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={onRetry}>
            {t("Retry")}
          </button>
          <button type="button" onClick={onFallback}>
            {t("Use built-in editor")}
          </button>
        </div>
      )}
      {!closed && (
        <div
          style={{
            position: "relative",
            display: proposal && !error ? "none" : undefined,
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          <iframe
            name={initialTheme}
            style={{ height: "100%", display: "block" }}
            ref={frame}
            title={instance.editor.label}
            src={instance.url}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            onLoad={() => {
              if (++loads.current > 1)
                setError(
                  t(
                    "Plugin navigation was blocked. Retry or use the built-in editor."
                  )
                )
            }}
            allow="fullscreen; camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; usb 'none'; serial 'none'; bluetooth 'none'"
            allowFullScreen
            onError={() => setError(t("Plugin failed to load."))}
          />
          {!error &&
            Object.entries(resources).map(([id, resource]) => {
              const r = resource.rect
              return (
                <div
                  key={id}
                  style={{
                    position: "absolute",
                    left: r?.x ?? 0,
                    top: r?.y ?? 0,
                    width: r?.width ?? 0,
                    height: r?.height ?? 0,
                    overflow: "hidden",
                    pointerEvents:
                      r?.interactive === false ? "none" : undefined,
                    visibility:
                      r && r.width > 0 && r.height > 0 ? "visible" : "hidden",
                    clipPath: r ? resourceClipPath(r) : undefined,
                  }}
                >
                  <Suspense
                    fallback={
                      <div className="editor-empty" role="status">
                        {t("Loading…")}
                      </div>
                    }
                  >
                    <PluginResource content={resource.content} />
                  </Suspense>
                </div>
              )
            })}
        </div>
      )}
    </section>
  )
}
