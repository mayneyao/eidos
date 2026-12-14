import { ProviderIcon } from "../provider-icon"
import { useState, useEffect, useRef } from "react"
import {
  CircleCheck,
  Check,
  Copy,
  ChevronRight,
  Plus,
  RefreshCw,
  X,
} from "lucide-react"
import {
  type DevicePrompt,
  type ProviderOption,
  type ProviderAction,
  type ProviderResult,
  type ProviderSummary,
} from "../../../shared/agent/providers"
import { useEidosLiteI18n } from "../../i18n"
import { ProviderSetup } from "./provider-setup"
import "./model-settings.css"

const contextPresets = [8, 16, 32, 64, 128, 256, 512, 1024].map((k) => ({
  label: k === 1024 ? "1M" : k + "K",
  tokens: k * 1024,
}))

function ContextPicker({
  field = "tokens",
  automatic,
  override,
  busy,
}: {
  automatic: number
  field?: "tokens" | "output"
  override?: number
  busy: boolean
}) {
  const { t, locale } = useEidosLiteI18n()
  const presets =
    field === "tokens"
      ? contextPresets
      : [1, 2, 4, 8, 16, 32, 64, 128].map((k) => ({
          label: k + "K",
          tokens: k * 1024,
        }))
  const [choice, setChoice] = useState(() =>
    override === undefined
      ? ""
      : presets.some((p) => p.tokens === override)
        ? String(override)
        : "custom"
  )
  const custom = choice === "custom"
  return (
    <div className="model-context-input">
      <label>
        {field === "tokens" ? t("Context window") : t("Max output")}
        <select
          name={custom ? undefined : field}
          value={choice}
          disabled={busy}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">
            {t("Auto · {count} tokens", {
              count: automatic.toLocaleString(locale),
            })}
          </option>
          {presets.map(({ label, tokens }) => (
            <option key={tokens} value={tokens}>
              {label} · {tokens.toLocaleString(locale)} tokens
            </option>
          ))}
          <option value="custom">{t("Custom…")}</option>
        </select>
      </label>
      {custom && (
        <label>
          Tokens
          <input
            type="number"
            name={field}
            min={1}
            step={1}
            max={Number.MAX_SAFE_INTEGER}
            required
            disabled={busy}
            defaultValue={override ?? automatic}
          />
        </label>
      )}
    </div>
  )
}

function ContextSetting({
  item,
  busy,
  run,
}: {
  item: ProviderSummary
  busy: boolean
  run: (action: ProviderAction) => Promise<void>
}) {
  const { t } = useEidosLiteI18n()
  const [selected, select] = useState("")
  const models = item.contexts
  const model = models?.find((entry) => entry.id === selected) ?? models?.[0]
  if (!models || !model) return null
  return (
    <form
      className="model-key-form model-context-form"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const value = data.get("tokens")
        const output = data.get("output")
        void run({
          type: "context",
          provider: item.id,
          model: model.id,
          tokens: value ? Number(value) : null,
          output: output ? Number(output) : null,
          qwenThinking: data.get("thinking") === "qwen",
        })
      }}
    >
      {!item.model && (
        <label>
          {t("Model")}
          <select
            value={model.id}
            disabled={busy}
            onChange={(e) => select(e.target.value)}
          >
            {models.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.id}
              </option>
            ))}
          </select>
        </label>
      )}
      <ContextPicker
        key={JSON.stringify([model.id, model.override])}
        automatic={model.automatic}
        override={model.override}
        busy={busy}
      />
      <ContextPicker
        field="output"
        key={"output" + JSON.stringify([model.id, model.output])}
        automatic={model.automaticOutput ?? 16384}
        override={model.output}
        busy={busy}
      />
      <label>
        {t("Thinking control")}
        <select
          name="thinking"
          disabled={busy}
          key={JSON.stringify([model.id, model.qwenThinking])}
          defaultValue={model.qwenThinking ? "qwen" : "server"}
        >
          <option value="server">{t("Server default")}</option>
          <option value="qwen">Qwen · enable_thinking</option>
        </select>
      </label>
      <small>{t("This does not change the server limit.")}</small>
      <button type="submit" className="settings-button" disabled={busy}>
        {t("Save")}
      </button>
    </form>
  )
}

export default function ModelSettings() {
  const { t } = useEidosLiteI18n()
  const [items, setItems] = useState<ProviderSummary[]>([])
  const [catalog, setCatalog] = useState<ProviderOption[]>([])
  const [copied, setCopied] = useState(false)
  const [device, setDevice] = useState<DevicePrompt>()
  const [signing, setSigning] = useState<string>()
  const [busy, setBusy] = useState<ProviderAction["type"] | undefined>("list")
  const [adding, setAdding] = useState(false)
  const [expanded, setExpanded] = useState<string>()
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const [confirm, setConfirm] = useState<ProviderAction>()
  const pending = useRef<ProviderAction["type"]>()
  const errors: Record<NonNullable<ProviderResult["error"]>, string> = {
    discovery:
      adding || !expanded
        ? t("Could not load models. Check the URL and key or enter a model ID.")
        : t("Could not refresh models. The saved list is unchanged."),
    invalid: t("Check the provider, model and API key."),
    login: t("Sign-in failed. Try again in your browser."),
    test: t("Connection failed. Check your credentials and endpoint."),
    storage: t("Could not access model settings."),
    busy: t("Another setup is in progress."),
    cancelled: t("Sign-in cancelled."),
  }
  async function run(action: ProviderAction) {
    if (pending.current) return
    pending.current = action.type
    setBusy(action.type)
    setCopied(false)
    if (action.type === "login") setSigning(action.provider)
    setError("")
    setStatus("")
    setConfirm(undefined)
    try {
      const result = await window.eidosLite.piProviders(action)
      if (result.error) {
        setError(errors[result.error])
        return
      }
      if (result.catalog) setCatalog(result.catalog)
      setItems(result.providers)
      if (
        expanded &&
        !result.providers.some((p) => !p.ignored && p.id === expanded)
      )
        setExpanded(undefined)
      if (action.type === "save" || action.type === "custom") {
        setAdding(false)
        setStatus(t("Saved. Choose a model in chat."))
      } else if (action.type === "test") setStatus(t("Connection successful"))
      else if (action.type === "context") setStatus(t("Saved"))
      else if (action.type === "login") {
        setAdding(false)
        setStatus(t("Saved. Choose a model in chat."))
      } else if (action.type === "remove") setExpanded(undefined)
    } catch {
      setError(errors.storage)
    } finally {
      setDevice(undefined)
      setSigning(undefined)
      pending.current = undefined
      setBusy(undefined)
    }
  }
  useEffect(() => {
    const unsubscribe = window.eidosLite.onPiDevicePrompt?.((prompt) => {
      if (pending.current === "login") setDevice(prompt)
    })
    void run({ type: "list" })
    return () => {
      unsubscribe?.()
      if (pending.current === "login")
        void window.eidosLite.piProviders({ type: "cancel" })
    }
  }, [])
  const visible = items.filter((item) => !item.ignored)
  const ignored = items.filter((item) => item.ignored)

  const setup = adding || (!visible.length && busy !== "list")
  function requestConfirmation(type: "test" | "remove", provider: string) {
    resetFeedback()
    setConfirm({ type, provider })
  }
  function resetFeedback() {
    setError("")
    setStatus("")
    setConfirm(undefined)
  }
  return (
    <div className="model-settings">
      <div className="model-list-heading">
        <h3 className="settings-subheading">{t("Providers")}</h3>
        <div className="settings-row-actions">
          <button
            className="icon-button"
            aria-label={t("Refresh models")}
            title={t("Refresh models")}
            disabled={!!busy}
            onClick={() => void run({ type: "refresh" })}
          >
            <RefreshCw size={14} />
          </button>

          {!!visible.length && !signing && (
            <button
              type="button"
              className="settings-button"
              disabled={!!busy}
              aria-expanded={adding}
              onClick={() => {
                resetFeedback()
                setExpanded(undefined)
                setAdding(!adding)
              }}
            >
              {adding ? <X /> : <Plus />}
              {adding ? t("Cancel") : t("Add provider")}
            </button>
          )}
        </div>
      </div>
      {signing && (
        <div className="settings-group model-setup" role="status">
          <div className="settings-row">
            <ProviderIcon provider={signing} />
            <div className="settings-row-copy">
              <strong>{catalog.find((p) => p.id === signing)?.name}</strong>
              {device ? (
                <>
                  <small>
                    {t("Enter this code at {host}.", { host: device.host })}
                  </small>
                  <div className="settings-row-actions">
                    <code className="model-device-code">{device.code}</code>
                    <button
                      className="icon-button"
                      aria-label={copied ? t("Copied") : t("Copy")}
                      title={copied ? t("Copied") : t("Copy")}
                      onClick={() => {
                        void navigator.clipboard.writeText(device.code).then(
                          () => setCopied(true),
                          () => setCopied(false)
                        )
                      }}
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </>
              ) : (
                <small>
                  {catalog.find((p) => p.id === signing)?.login === "device"
                    ? t("Requesting device code…")
                    : t("Complete sign-in in your browser.")}
                </small>
              )}
            </div>
            <button
              className="settings-button settings-button-quiet"
              onClick={() =>
                void window.eidosLite.piProviders({ type: "cancel" })
              }
            >
              {t("Cancel")}
            </button>
            {device && (
              <button
                className="settings-button settings-button-primary"
                onClick={async () => {
                  const result = await window.eidosLite.piProviders({
                    type: "open-device",
                  })
                  if (result.error) setError(errors.login)
                }}
              >
                {t("Open browser")}
              </button>
            )}
          </div>
        </div>
      )}
      {setup && !signing && (
        <ProviderSetup
          catalog={catalog}
          items={items}
          busy={!!busy}
          run={run}
          reset={resetFeedback}
        />
      )}
      {!expanded && error && <p role="alert">{error}</p>}
      {!expanded && status && <p role="status">{status}</p>}
      {visible.length > 0 && (
        <div className="settings-group">
          {visible.map((item) => {
            const action =
              confirm && "provider" in confirm && confirm.provider === item.id
                ? confirm
                : undefined
            const open = expanded === item.id
            return (
              <div className="model-provider" key={item.id}>
                <button
                  type="button"
                  className="settings-row model-provider-toggle"
                  aria-expanded={open}
                  disabled={!!busy || adding}
                  onClick={() => {
                    resetFeedback()
                    setExpanded(open ? undefined : item.id)
                  }}
                >
                  <ProviderIcon provider={item.id} />
                  <span className="settings-row-copy">
                    <strong>
                      {item.model ||
                        (item.baseUrl ? t("OpenAI-compatible") : item.name)}
                    </strong>
                    <small title={item.baseUrl}>
                      {item.baseUrl ??
                        (item.source === "lite"
                          ? "Eidos Lite"
                          : item.source === "pi"
                            ? "Pi"
                            : (item.environment ??
                              t("Environment or configuration")))}
                    </small>
                  </span>
                  <span className="model-provider-count">
                    {item.count === 1
                      ? t("1 model")
                      : t("{count} models", { count: item.count })}
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
                {open && (
                  <div className="model-provider-details">
                    {item.contexts && (
                      <ContextSetting item={item} busy={!!busy} run={run} />
                    )}
                    {error && <p role="alert">{error}</p>}
                    {status && (
                      <p role="status">
                        <CircleCheck size={14} aria-hidden="true" />
                        {status}
                      </p>
                    )}
                    {action && (
                      <small>
                        {action.type === "test"
                          ? t(
                              "Send a short test request? Usage charges may apply."
                            )
                          : t("Remove this credential from Eidos Lite?")}
                      </small>
                    )}
                    <div className="settings-row-actions">
                      {action ? (
                        <>
                          <button
                            className="settings-button settings-button-quiet"
                            onClick={() => setConfirm(undefined)}
                          >
                            {t("Cancel")}
                          </button>
                          <button
                            className="settings-button"
                            onClick={() => void run(action)}
                          >
                            {action.type === "test"
                              ? t("Test connection")
                              : t("Remove")}
                          </button>
                        </>
                      ) : (
                        <>
                          {item.baseUrl && (
                            <button
                              className="icon-button"
                              title={t("Refresh models")}
                              aria-label={t("Refresh models")}
                              disabled={!!busy}
                              onClick={() =>
                                void run({
                                  type: "discover",
                                  provider: item.id,
                                })
                              }
                            >
                              <RefreshCw
                                size={13}
                                className={
                                  busy === "discover"
                                    ? "animate-spin"
                                    : undefined
                                }
                              />
                            </button>
                          )}
                          {!item.local && (
                            <button
                              className="settings-button settings-button-quiet"
                              disabled={!!busy}
                              onClick={() =>
                                void run({ type: "ignore", provider: item.id })
                              }
                            >
                              {t("Ignore in Eidos Lite")}
                            </button>
                          )}
                          {catalog.some((p) => p.id === item.id && p.login) && (
                            <button
                              className="settings-button"
                              disabled={!!busy}
                              onClick={() =>
                                void run({ type: "login", provider: item.id })
                              }
                            >
                              {t("Sign in again")}
                            </button>
                          )}
                          <button
                            className="settings-button"
                            disabled={!!busy || !item.count}
                            onClick={() => requestConfirmation("test", item.id)}
                          >
                            {busy === "test"
                              ? t("Testing…")
                              : t("Test connection")}
                          </button>
                          {item.local && (
                            <button
                              className="settings-button settings-button-quiet"
                              disabled={!!busy}
                              onClick={() =>
                                requestConfirmation("remove", item.id)
                              }
                            >
                              {t("Remove")}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {ignored.length > 0 && (
        <details className="model-ignored">
          <summary>
            <ChevronRight size={14} aria-hidden="true" />
            {t("Ignored providers")} · {ignored.length}
          </summary>
          {ignored.map((item) => (
            <div className="settings-row" key={item.id}>
              <ProviderIcon provider={item.id} />
              <div className="settings-row-copy">
                <strong>{item.name}</strong>
                <small>
                  {item.source === "pi"
                    ? "Pi"
                    : (item.environment ?? t("Environment or configuration"))}
                </small>
              </div>
              <button
                className="settings-button"
                disabled={!!busy || adding}
                onClick={() => void run({ type: "restore", provider: item.id })}
              >
                {t("Restore")}
              </button>
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
