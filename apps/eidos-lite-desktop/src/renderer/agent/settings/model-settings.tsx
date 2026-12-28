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
import type {
  AsrDownloadProgress,
  AsrStatus,
} from "../../../shared/agent/contracts"
import { useEidosLiteI18n } from "../../i18n"

const SPEECH_LANGUAGE_OPTIONS = [
  { code: "zh", label: "TinyASR · 中文 (Chinese)" },
  { code: "en", label: "TinyASR · English" },
  { code: "ja", label: "TinyASR · 日本語 (Japanese)" },
  { code: "ko", label: "TinyASR · 한국어 (Korean)" },
  { code: "yue", label: "TinyASR · 粵語 (Cantonese)" },
  { code: "fr", label: "TinyASR · Français" },
  { code: "de", label: "TinyASR · Deutsch" },
  { code: "es", label: "TinyASR · Español" },
] as const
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
  selected,
  item,
  busy,
  run,
}: {
  selected: string
  item: ProviderSummary
  busy: boolean
  run: (action: ProviderAction) => Promise<void>
}) {
  const { t } = useEidosLiteI18n()
  const model = item.contexts?.find((entry) => entry.id === selected)
  if (!model) return null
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
  const [imageModels, setImageModels] = useState<string[]>([])
  const [classifiers, setClassifiers] = useState<string[]>([])
  const [classifier, setClassifier] = useState("")
  const [defaultImage, setDefaultImage] = useState("")
  const [asrStatus, setAsrStatus] = useState<AsrStatus | null>(null)
  const [asrBusy, setAsrBusy] = useState(false)
  const [asrProgress, setAsrProgress] = useState<AsrDownloadProgress | null>(
    null
  )
  const [asrError, setAsrError] = useState("")
  const [items, setItems] = useState<ProviderSummary[]>([])
  const [catalog, setCatalog] = useState<ProviderOption[]>([])
  const [copied, setCopied] = useState(false)
  const [device, setDevice] = useState<DevicePrompt>()
  const [signing, setSigning] = useState<string>()
  const [busy, setBusy] = useState<ProviderAction["type"] | undefined>("list")
  const [adding, setAdding] = useState(false)
  const [expanded, setExpanded] = useState<string>()
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [hint, setHint] = useState("")
  const probes: Record<NonNullable<ProviderResult["probe"]>, string> = {
    reachable: t("Model list available. Test a model to confirm access."),
    unsupported: t("Cannot verify the model list. Test a model instead."),
    auth: t("Authentication failed. Check your API key or sign in again."),
    denied: t("Access denied. Check permissions for this request."),
    missing: t("Model or endpoint not found."),
    limited: t("Rate limit or quota reached."),
    server: t("Provider temporarily unavailable."),
    timeout: t("Request timed out. Check your connection."),
    network: t("Cannot reach the provider. Check your network and endpoint."),
    rejected: t("Request failed. Check model compatibility and settings."),
  }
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
    test: probes.rejected,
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
    resetFeedback()
    try {
      const result = await window.eidosLite.piProviders(action)
      if (result.error) {
        setError(errors[result.error])
        return
      }
      if (action.type === "verify" || action.type === "test") {
        const { probe, latencyMs } = result
        if (probe === "unsupported") setHint(probes.unsupported)
        else if (probe === "reachable") setStatus(probes.reachable)
        else if (probe) setError(probes[probe])
        else if (action.type === "test" && latencyMs !== undefined)
          setStatus(
            t("{model} responded in {ms} ms", {
              model: action.model,
              ms: latencyMs,
            })
          )
        else setError(probes.rejected)
        return
      }
      if (result.catalog) setCatalog(result.catalog)
      setImageModels(result.imageModels ?? [])
      setDefaultImage(result.defaultImageModel ?? "")
      setClassifiers(result.classifierModels ?? [])
      setClassifier(result.defaultClassifierModel ?? "")
      setItems(result.providers)
      if (
        expanded &&
        !result.providers.some((p) => !p.ignored && p.id === expanded)
      )
        setExpanded(undefined)
      if (action.type === "save" || action.type === "custom") {
        setAdding(false)
        setStatus(
          action.type === "save" &&
            !result.providers.find((p) => p.id === action.provider)?.count
            ? t("Saved")
            : t("Saved. Choose a model in chat.")
        )
      } else if (action.type === "context") setStatus(t("Saved"))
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
  useEffect(() => {
    const api = window.eidosLite
    if (!api?.piAsrStatus) return
    let active = true
    void api
      .piAsrStatus()
      .then((next) => {
        if (active) setAsrStatus(next)
      })
      .catch(() => {})
    const off = api.onPiAsrProgress?.((progress) => {
      if (!active) return
      if (progress.status === "downloading") {
        setAsrProgress(progress)
      } else {
        setAsrProgress(null)
      }
    })
    return () => {
      active = false
      off?.()
    }
  }, [])
  const selectedSpeechLang = asrStatus?.defaultLanguage ?? ""
  const selectedSpeechPack =
    asrStatus?.availablePacks.find(
      (pack) => pack.installed && pack.languages.includes(selectedSpeechLang)
    ) ??
    asrStatus?.availablePacks.find((pack) =>
      pack.languages.some(
        (code) =>
          code.toLowerCase() === selectedSpeechLang.toLowerCase() ||
          code.toLowerCase().split("-")[0] === selectedSpeechLang.toLowerCase()
      )
    )
  async function updateSpeechLanguage(language: string | null) {
    if (!window.eidosLite?.piAsrSetLanguage) return
    setAsrBusy(true)
    setAsrError("")
    try {
      const next = await window.eidosLite.piAsrSetLanguage(language)
      setAsrStatus(next)
    } catch (err) {
      setAsrError(err instanceof Error ? err.message : String(err))
    } finally {
      setAsrBusy(false)
    }
  }
  async function downloadSpeechPack(language: string) {
    if (!window.eidosLite?.piAsrDownload) return
    setAsrBusy(true)
    setAsrError("")
    try {
      const next = await window.eidosLite.piAsrDownload(language)
      setAsrStatus(next)
    } catch (err) {
      setAsrError(err instanceof Error ? err.message : String(err))
    } finally {
      setAsrProgress(null)
      setAsrBusy(false)
    }
  }
  async function removeSpeechPack(packId: string) {
    if (!window.eidosLite?.piAsrRemovePack) return
    setAsrBusy(true)
    setAsrError("")
    try {
      const next = await window.eidosLite.piAsrRemovePack(packId)
      setAsrStatus(next)
    } catch (err) {
      setAsrError(err instanceof Error ? err.message : String(err))
    } finally {
      setAsrBusy(false)
    }
  }
  const visible = items.filter((item) => !item.ignored)
  const ignored = items.filter((item) => item.ignored)

  const setup = adding || (!visible.length && busy !== "list")
  function resetFeedback() {
    setHint("")
    setError("")
    setStatus("")
    setConfirm(undefined)
  }
  return (
    <div className="model-settings">
      <h3 className="settings-subheading">{t("Default models")}</h3>
      <div className="settings-group model-setup model-key-form">
        <label>
          <span>{t("Default image model")}</span>
          {imageModels.length ? (
            <select
              aria-label={t("Default image model")}
              disabled={!!busy}
              value={defaultImage}
              title={defaultImage}
              onChange={(event) =>
                void run({
                  type: "image-model",
                  model: event.target.value || null,
                })
              }
            >
              <option value="">{t("Not configured")}</option>
              {imageModels.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          ) : (
            <span>
              {busy === "list"
                ? t("Loading…")
                : t(
                    "Connect an image provider such as Google Gemini or OpenRouter."
                  )}
            </span>
          )}
        </label>
        {!!imageModels.length && (
          <small>{t("Ask Pite to generate or edit an image in chat.")}</small>
        )}
        <label>
          <span>{t("Default classification model")}</span>
          {classifiers.length ? (
            <select
              disabled={!!busy}
              aria-label={t("Default classification model")}
              value={classifier}
              title={classifier}
              onChange={(e) =>
                void run({
                  type: "classifier-model",
                  model: e.target.value || null,
                })
              }
            >
              <option value="">{t("Not configured")}</option>
              {classifiers.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          ) : (
            <span>
              {busy === "list"
                ? t("Loading…")
                : t(
                    "Connect a classifier provider such as TypeSafe or OpenRouter."
                  )}
            </span>
          )}
        </label>
        <small>
          {t(
            "Approved plugins can use these models. Provider charges may apply."
          )}
        </small>
        {asrStatus && (
          <>
            <label>
              <span>{t("Default speech model")}</span>
              <select
                aria-label={t("Default speech model")}
                disabled={asrBusy}
                value={selectedSpeechLang}
                onChange={(event) =>
                  void updateSpeechLanguage(event.target.value || null)
                }
              >
                <option value="">{t("Not configured")}</option>
                {SPEECH_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            {selectedSpeechLang && selectedSpeechPack && (
              <div className="model-speech-meta">
                {asrProgress ? (
                  <small>
                    {t("Downloading speech model · {percent}%", {
                      percent: asrProgress.percent,
                    })}
                  </small>
                ) : selectedSpeechPack.installed ? (
                  <>
                    <small>{t("Installed · Offline")}</small>
                    <button
                      type="button"
                      className="settings-button"
                      disabled={asrBusy}
                      onClick={() =>
                        void removeSpeechPack(selectedSpeechPack.id)
                      }
                    >
                      {t("Remove")}
                    </button>
                  </>
                ) : (
                  <>
                    <small>
                      {t("Not downloaded (~{mb} MB)", {
                        mb: Math.max(
                          1,
                          Math.round(
                            selectedSpeechPack.approxBytes / (1024 * 1024)
                          )
                        ),
                      })}
                    </small>
                    <button
                      type="button"
                      className="settings-button"
                      disabled={asrBusy}
                      onClick={() =>
                        void downloadSpeechPack(selectedSpeechLang)
                      }
                    >
                      {t("Download")}
                    </button>
                  </>
                )}
              </div>
            )}
            {asrError && <small role="alert">{asrError}</small>}
            <small>
              {t(
                "Runs locally on this device via TinyASR. Used for voice input and audio transcription."
              )}
            </small>
          </>
        )}
      </div>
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
            const models =
              item.models ?? item.contexts?.map((entry) => entry.id) ?? []
            const count = new Set([
              ...models,
              ...[...classifiers, ...imageModels]
                .filter((id) => id.startsWith(item.id + "/"))
                .map((id) => id.slice(item.id.length + 1)),
            ]).size
            const model = models.includes(selected[item.id])
              ? selected[item.id]
              : (item.lastChat?.model ?? (models.length === 1 ? models[0] : ""))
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
                    {count === 1
                      ? t("1 model")
                      : t("{count} models", { count })}
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
                {open && (
                  <div className="model-provider-details">
                    {item.lastChat && (
                      <small className="model-last-chat">
                        {t("Last successful chat · {model} · {time}", {
                          model: item.lastChat.model,
                          time: new Date(item.lastChat.at).toLocaleString(),
                        })}
                      </small>
                    )}
                    {models.length > 0 && (
                      <div className="model-probe">
                        <select
                          aria-label={t("Test model")}
                          disabled={!!busy || !!action}
                          value={model}
                          onChange={(event) => {
                            resetFeedback()
                            setSelected({
                              ...selected,
                              [item.id]: event.target.value,
                            })
                          }}
                        >
                          {!model && (
                            <option value="" disabled>
                              {t("Choose a model")}
                            </option>
                          )}
                          {models.map((id) => (
                            <option key={id} value={id}>
                              {id}
                            </option>
                          ))}
                        </select>
                        {!action && (
                          <button
                            className="settings-button"
                            disabled={!!busy || !model}
                            onClick={() => {
                              resetFeedback()
                              setConfirm({
                                type: "test",
                                provider: item.id,
                                model,
                              })
                            }}
                          >
                            {busy === "test" ? t("Testing…") : t("Test model")}
                          </button>
                        )}
                      </div>
                    )}
                    {hint && <small role="status">{hint}</small>}
                    {error && <p role="alert">{error}</p>}
                    {status && (
                      <p role="status">
                        <CircleCheck size={14} aria-hidden="true" />
                        {status}
                      </p>
                    )}
                    {item.contexts && (
                      <ContextSetting
                        selected={model}
                        item={item}
                        busy={!!busy || !!action}
                        run={run}
                      />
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
                              ? t("Test model")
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
                            onClick={() =>
                              void run({ type: "verify", provider: item.id })
                            }
                          >
                            {busy === "verify"
                              ? t("Testing…")
                              : t("Test connection")}
                          </button>
                          {item.local && (
                            <button
                              className="settings-button settings-button-quiet"
                              disabled={!!busy}
                              onClick={() => {
                                resetFeedback()
                                setConfirm({
                                  type: "remove",
                                  provider: item.id,
                                })
                              }}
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
