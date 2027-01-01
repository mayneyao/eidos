import { ProviderIcon } from "../provider-icon"
import { useState, useEffect, useMemo, useRef } from "react"
import {
  CircleCheck,
  Check,
  Copy,
  ChevronRight,
  Download,
  EyeOff,
  LoaderCircle,
  LogIn,
  Plus,
  RefreshCw,
  Trash2,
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

import { ProviderSetup } from "./provider-setup"
import { SpeechLanguagePicker } from "./speech-language-picker"
import {
  buildSpeechLanguageOptions,
  findSpeechLanguageOption,
} from "./speech-language-options"
import { ModelOverflowMenu } from "./model-overflow-menu"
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
  const { t, locale } = useEidosLiteI18n()
  const [imageModels, setImageModels] = useState<string[]>([])
  const [classifiers, setClassifiers] = useState<string[]>([])
  const [classifier, setClassifier] = useState("")
  const [defaultImage, setDefaultImage] = useState("")
  const [asrStatus, setAsrStatus] = useState<AsrStatus | null>(null)
  const [asrBusy, setAsrBusy] = useState(false)
  const [asrDownloading, setAsrDownloading] = useState(false)
  const [asrProgress, setAsrProgress] = useState<AsrDownloadProgress | null>(
    null
  )
  const [asrError, setAsrError] = useState("")
  const asrAttempt = useRef(0)
  const asrActiveDownload = useRef<{
    language: string
    packId?: string
    languages: readonly string[]
  } | null>(null)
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
      const download = asrActiveDownload.current
      if (!download) return
      const incoming = progress.language
        .trim()
        .replaceAll("_", "-")
        .toLowerCase()
      const matches = [download.language, ...download.languages].some(
        (language) =>
          language.trim().replaceAll("_", "-").toLowerCase() === incoming
      )
      if (!matches && progress.assetId !== download.packId) return
      if (progress.status === "downloading") {
        setAsrProgress(progress)
      } else {
        setAsrProgress(null)
      }
    })
    return () => {
      active = false
      asrAttempt.current += 1
      asrActiveDownload.current = null
      off?.()
    }
  }, [])
  const speechOptions = useMemo(
    () =>
      asrStatus
        ? buildSpeechLanguageOptions(asrStatus.availablePacks, locale)
        : [],
    [asrStatus, locale]
  )
  const selectedSpeechOption = findSpeechLanguageOption(
    speechOptions,
    asrStatus?.defaultLanguage
  )
  const selectedSpeechLang = selectedSpeechOption?.code ?? ""
  const selectedSpeechPack = selectedSpeechOption?.pack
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
    const attempt = ++asrAttempt.current
    const pack = speechOptions.find((option) => option.code === language)?.pack
    asrActiveDownload.current = {
      language,
      packId: pack?.id,
      languages: pack?.languages ?? [language],
    }
    setAsrBusy(true)
    setAsrDownloading(true)
    setAsrProgress(null)
    setAsrError("")
    try {
      const next = await window.eidosLite.piAsrDownload(language)
      if (attempt !== asrAttempt.current) return
      setAsrStatus(next)
    } catch (err) {
      if (attempt !== asrAttempt.current) return
      setAsrError(err instanceof Error ? err.message : String(err))
    } finally {
      if (attempt === asrAttempt.current) {
        asrAttempt.current += 1
        asrActiveDownload.current = null
        setAsrProgress(null)
        setAsrDownloading(false)
        setAsrBusy(false)
      }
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
      <div className="settings-group model-defaults">
        <div className="settings-row model-default-row">
          <span className="model-default-label">{t("Image")}</span>
          {imageModels.length ? (
            <select
              className="model-default-select"
              aria-label={t("Image")}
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
            <span
              className="model-default-empty"
              title={
                busy === "list"
                  ? undefined
                  : t(
                      "Connect an image provider such as Google Gemini or OpenRouter."
                    )
              }
            >
              {busy === "list" ? t("Loading…") : t("Not configured")}
            </span>
          )}
        </div>
        <div className="settings-row model-default-row">
          <span className="model-default-label">{t("Classification")}</span>
          {classifiers.length ? (
            <select
              className="model-default-select"
              disabled={!!busy}
              aria-label={t("Classification")}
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
            <span
              className="model-default-empty"
              title={
                busy === "list"
                  ? undefined
                  : t(
                      "Connect a classifier provider such as TypeSafe or OpenRouter."
                    )
              }
            >
              {busy === "list" ? t("Loading…") : t("Not configured")}
            </span>
          )}
        </div>
        {asrStatus && (
          <div className="settings-row model-default-row model-speech-row">
            <span className="model-default-label model-speech-copy">
              <span>{t("Speech")}</span>
              {selectedSpeechLang && selectedSpeechPack && (
                <small
                  className="model-speech-subtitle"
                  role={asrProgress ? "status" : undefined}
                  aria-label={
                    asrProgress
                      ? t("Downloading speech model · {percent}%", {
                          percent: asrProgress.percent,
                        })
                      : undefined
                  }
                >
                  {asrProgress
                    ? t("TinyASR · {percent}%", {
                        percent: asrProgress.percent,
                      })
                    : selectedSpeechPack.installed
                      ? t("TinyASR · Offline")
                      : t("TinyASR · {mb} MB", {
                          mb: Math.max(
                            1,
                            Math.round(
                              selectedSpeechPack.approxBytes / (1024 * 1024)
                            )
                          ),
                        })}
                </small>
              )}
            </span>
            <span className="model-default-value">
              <SpeechLanguagePicker
                label={t("Speech")}
                packs={asrStatus.availablePacks}
                value={asrStatus.defaultLanguage}
                disabled={asrBusy}
                onChange={(language) => void updateSpeechLanguage(language)}
              />
              {selectedSpeechLang &&
                selectedSpeechPack &&
                (selectedSpeechPack.installed &&
                !asrDownloading &&
                !asrProgress ? (
                  <ModelOverflowMenu
                    label={t("Speech actions")}
                    disabled={asrBusy}
                    items={[
                      {
                        key: "remove-pack",
                        label: t("Remove speech model"),
                        icon: <Trash2 size={13} aria-hidden="true" />,
                        destructive: true,
                        onSelect: () =>
                          void removeSpeechPack(selectedSpeechPack.id),
                      },
                    ]}
                  />
                ) : (
                  (() => {
                    const isDownloadingSpeech =
                      asrDownloading || Boolean(asrProgress)
                    const speechPercent =
                      asrProgress &&
                      typeof asrProgress.percent === "number" &&
                      Number.isFinite(asrProgress.percent)
                        ? Math.round(
                            Math.max(0, Math.min(100, asrProgress.percent))
                          )
                        : null
                    return (
                      <button
                        type="button"
                        className={
                          isDownloadingSpeech
                            ? "settings-button settings-download-btn model-speech-download is-downloading"
                            : "settings-button settings-download-btn model-speech-download"
                        }
                        aria-label={
                          isDownloadingSpeech && speechPercent !== null
                            ? t("Downloading speech model · {percent}%", {
                                percent: speechPercent,
                              })
                            : t("Download speech model")
                        }
                        aria-busy={isDownloadingSpeech || undefined}
                        title={t("Download speech model")}
                        disabled={asrBusy || isDownloadingSpeech}
                        onClick={() =>
                          void downloadSpeechPack(selectedSpeechLang)
                        }
                      >
                        {isDownloadingSpeech &&
                        speechPercent !== null &&
                        speechPercent > 0 ? (
                          <span
                            className="settings-download-progress-fill"
                            style={{ width: `${speechPercent}%` }}
                            aria-hidden="true"
                          />
                        ) : null}
                        <span className="settings-download-btn-content">
                          {isDownloadingSpeech ? (
                            <>
                              <LoaderCircle
                                size={13}
                                className="spin"
                                aria-hidden="true"
                              />
                              <span>
                                {speechPercent !== null
                                  ? t("Downloading {percent}%", {
                                      percent: speechPercent,
                                    })
                                  : t("Downloading…")}
                              </span>
                            </>
                          ) : (
                            <>
                              <Download size={13} aria-hidden="true" />
                              <span>{t("Download")}</span>
                            </>
                          )}
                        </span>
                      </button>
                    )
                  })()
                ))}
            </span>
          </div>
        )}
        {asrError && (
          <p className="model-row-note" role="alert">
            {asrError}
          </p>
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
                    <div className="model-provider-test-row">
                      {models.length > 0 && (
                        <select
                          className="model-provider-test-select"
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
                      )}
                      <span className="model-provider-test-actions">
                        {action ? (
                          <>
                            <button
                              className="settings-button settings-button-quiet"
                              onClick={() => setConfirm(undefined)}
                            >
                              {t("Cancel")}
                            </button>
                            <button
                              className={
                                action.type === "remove"
                                  ? "settings-button settings-button-danger"
                                  : "settings-button"
                              }
                              onClick={() => void run(action)}
                            >
                              {action.type === "test"
                                ? t("Test model")
                                : t("Remove")}
                            </button>
                          </>
                        ) : (
                          <>
                            {model ? (
                              <button
                                className="settings-button"
                                disabled={!!busy}
                                onClick={() => {
                                  resetFeedback()
                                  setConfirm({
                                    type: "test",
                                    provider: item.id,
                                    model,
                                  })
                                }}
                              >
                                {busy === "test"
                                  ? t("Testing…")
                                  : t("Test model")}
                              </button>
                            ) : (
                              <button
                                className="settings-button"
                                disabled={!!busy || !item.count}
                                onClick={() =>
                                  void run({
                                    type: "verify",
                                    provider: item.id,
                                  })
                                }
                              >
                                {busy === "verify"
                                  ? t("Testing…")
                                  : t("Test connection")}
                              </button>
                            )}
                            <ModelOverflowMenu
                              label={t("Provider actions")}
                              disabled={!!busy}
                              items={[
                                ...(model && item.count
                                  ? [
                                      {
                                        key: "verify",
                                        label: t("Test connection"),
                                        icon: (
                                          <CircleCheck
                                            size={13}
                                            aria-hidden="true"
                                          />
                                        ),
                                        disabled: !!busy,
                                        onSelect: () =>
                                          void run({
                                            type: "verify",
                                            provider: item.id,
                                          }),
                                      },
                                    ]
                                  : []),
                                ...(item.baseUrl
                                  ? [
                                      {
                                        key: "discover",
                                        label: t("Refresh models"),
                                        icon: (
                                          <RefreshCw
                                            size={13}
                                            aria-hidden="true"
                                            className={
                                              busy === "discover"
                                                ? "animate-spin"
                                                : undefined
                                            }
                                          />
                                        ),
                                        disabled: !!busy,
                                        onSelect: () =>
                                          void run({
                                            type: "discover",
                                            provider: item.id,
                                          }),
                                      },
                                    ]
                                  : []),
                                ...(catalog.some(
                                  (p) => p.id === item.id && p.login
                                )
                                  ? [
                                      {
                                        key: "login",
                                        label: t("Sign in again"),
                                        icon: (
                                          <LogIn size={13} aria-hidden="true" />
                                        ),
                                        disabled: !!busy,
                                        onSelect: () =>
                                          void run({
                                            type: "login",
                                            provider: item.id,
                                          }),
                                      },
                                    ]
                                  : []),
                                ...(!item.local
                                  ? [
                                      {
                                        key: "ignore",
                                        label: t("Ignore in Eidos Lite"),
                                        icon: (
                                          <EyeOff
                                            size={13}
                                            aria-hidden="true"
                                          />
                                        ),
                                        disabled: !!busy,
                                        onSelect: () =>
                                          void run({
                                            type: "ignore",
                                            provider: item.id,
                                          }),
                                      },
                                    ]
                                  : []),
                                ...(item.local
                                  ? [
                                      {
                                        key: "remove",
                                        label: t("Remove"),
                                        icon: (
                                          <Trash2
                                            size={13}
                                            aria-hidden="true"
                                          />
                                        ),
                                        destructive: true,
                                        disabled: !!busy,
                                        onSelect: () => {
                                          resetFeedback()
                                          setConfirm({
                                            type: "remove",
                                            provider: item.id,
                                          })
                                        },
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          </>
                        )}
                      </span>
                    </div>
                    {(action || hint || error || status) && (
                      <div className="model-provider-status-line">
                        {action && (
                          <small>
                            {action.type === "test"
                              ? t(
                                  "Send a short test request? Usage charges may apply."
                                )
                              : t("Remove this credential from Eidos Lite?")}
                          </small>
                        )}
                        {hint && <small role="status">{hint}</small>}
                        {error && <p role="alert">{error}</p>}
                        {status && (
                          <p role="status">
                            <CircleCheck size={14} aria-hidden="true" />
                            {status}
                          </p>
                        )}
                      </div>
                    )}
                    {item.contexts && (
                      <ContextSetting
                        selected={model}
                        item={item}
                        busy={!!busy || !!action}
                        run={run}
                      />
                    )}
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
