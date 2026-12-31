import { Check, Download } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { EidosLitePreferences } from "../shared/contracts"
import {
  TRANSLATION_LANGUAGES,
  type TranslationModelsRequest,
  type TranslationStatus,
} from "../shared/translation"
import { useEidosLiteI18n } from "./i18n"
import { SETTINGS, settingTarget } from "./settings-catalog"

export type TranslationPreferences = Pick<
  EidosLitePreferences,
  "translationSource" | "translationTarget"
>

type TranslationModelStatus =
  | "checking"
  | "missing"
  | "downloading"
  | "ready"
  | "error"

function languageLabel(code: string, locale: string): string {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code
    )
  } catch {
    return code
  }
}

function knownLanguage(value: string | undefined): string | undefined {
  return value && TRANSLATION_LANGUAGES.includes(value) ? value : undefined
}

function resolveTranslationPair(
  sourceValue: string | undefined,
  targetValue: string | undefined
): { source: string; target: string } {
  const sourceCandidate = knownLanguage(sourceValue)
  const targetCandidate = knownLanguage(targetValue)
  let source = sourceCandidate ?? "en"
  let target = targetCandidate ?? (source === "en" ? "zh" : "en")
  if (sourceCandidate === undefined && targetCandidate !== undefined) {
    source = target === "en" ? "zh" : "en"
  } else if (source === target) {
    target = source === "zh" ? "en" : "zh"
  }
  return { source, target }
}

function translationModels(
  request: TranslationModelsRequest
): Promise<TranslationStatus> | null {
  return typeof window.eidosLite.translationModels === "function"
    ? window.eidosLite.translationModels(request)
    : null
}

export function TranslationSettings({
  translationSource,
  translationTarget,
  onChange,
}: {
  translationSource?: string
  translationTarget?: string
  onChange: (patch: TranslationPreferences) => void | Promise<void>
}) {
  const { locale, t } = useEidosLiteI18n()
  const pair = resolveTranslationPair(translationSource, translationTarget)
  const pairKey = `${pair.source}\u0000${pair.target}`
  const [modelState, setModelState] = useState<{
    pairKey: string
    status: TranslationModelStatus
  }>(() => ({ pairKey, status: "checking" }))
  const generation = useRef(0)
  const status: TranslationModelStatus =
    modelState.pairKey === pairKey ? modelState.status : "checking"

  const languageOptions = useMemo(
    () =>
      TRANSLATION_LANGUAGES.map((code) => ({
        code,
        label: languageLabel(code, locale),
      })),
    [locale]
  )

  const updateStatus = useCallback(
    (requestPairKey: string, next: TranslationModelStatus) => {
      setModelState({ pairKey: requestPairKey, status: next })
    },
    []
  )

  useEffect(() => {
    const requestGeneration = ++generation.current
    setModelState({ pairKey, status: "checking" })
    const request = translationModels({
      source: pair.source,
      target: pair.target,
      download: false,
    })
    if (!request) {
      if (requestGeneration === generation.current)
        updateStatus(pairKey, "error")
      return () => {
        generation.current += 1
      }
    }
    void request.then(
      (result) => {
        if (requestGeneration !== generation.current) return
        updateStatus(
          pairKey,
          result.ok
            ? "ready"
            : result.error === "download-required"
              ? "missing"
              : "error"
        )
      },
      () => {
        if (requestGeneration === generation.current)
          updateStatus(pairKey, "error")
      }
    )
    return () => {
      generation.current += 1
    }
  }, [pair.source, pair.target, pairKey, updateStatus])

  const downloadModels = useCallback(async () => {
    const requestGeneration = ++generation.current
    updateStatus(pairKey, "downloading")
    const request = translationModels({
      source: pair.source,
      target: pair.target,
      download: true,
    })
    if (!request) {
      updateStatus(pairKey, "error")
      return
    }
    try {
      const result = await request
      if (requestGeneration !== generation.current) return
      updateStatus(pairKey, result.ok ? "ready" : "error")
    } catch {
      if (requestGeneration === generation.current)
        updateStatus(pairKey, "error")
    }
  }, [pair.source, pair.target, pairKey, updateStatus])

  const selectSource = (nextSource: string) => {
    if (nextSource === pair.target) return
    void onChange({ translationSource: nextSource })
  }

  const selectTarget = (nextTarget: string) => {
    if (nextTarget === pair.source) return
    void onChange({ translationTarget: nextTarget })
  }

  return (
    <>
      <div
        className="settings-row settings-row-stacked"
        data-translation-source-setting="true"
        {...settingTarget(SETTINGS.translationSource.id)}
      >
        <label
          className="settings-row-copy"
          htmlFor="translation-source-language"
        >
          <strong>{t("Source language")}</strong>
        </label>
        <select
          id="translation-source-language"
          className="settings-shell-select"
          aria-label={t("Source language")}
          value={pair.source}
          onChange={(event) => selectSource(event.currentTarget.value)}
        >
          {languageOptions.map((option) => (
            <option
              key={option.code}
              value={option.code}
              disabled={option.code === pair.target}
            >
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div
        className="settings-row settings-row-stacked"
        data-translation-target-setting="true"
        {...settingTarget(SETTINGS.translationTarget.id)}
      >
        <label
          className="settings-row-copy"
          htmlFor="translation-target-language"
        >
          <strong>{t("Target language")}</strong>
        </label>
        <select
          id="translation-target-language"
          className="settings-shell-select"
          aria-label={t("Target language")}
          value={pair.target}
          onChange={(event) => selectTarget(event.currentTarget.value)}
        >
          {languageOptions.map((option) => (
            <option
              key={option.code}
              value={option.code}
              disabled={option.code === pair.source}
            >
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div
        className="settings-row settings-row-stacked"
        data-translation-pack-setting="true"
        {...settingTarget(SETTINGS.translationPack.id)}
      >
        <div className="settings-row-copy">
          <strong>{t("Language pack")}</strong>
          {status === "error" ? (
            <small role="alert">
              {t(
                "The language pack could not be downloaded. Check your connection and try again."
              )}
            </small>
          ) : null}
        </div>
        <div className="settings-row-actions">
          {status === "checking" ? (
            <span role="status">{t("Checking…")}</span>
          ) : null}
          {status === "ready" ? (
            <span role="status">
              <Check aria-hidden="true" />
              {t("Ready for offline use")}
            </span>
          ) : null}
          {status === "missing" ||
          status === "downloading" ||
          status === "error" ? (
            <button
              type="button"
              className="settings-button"
              data-translation-download="true"
              disabled={status === "downloading"}
              onClick={() => void downloadModels()}
            >
              {status === "downloading" ? (
                t("Downloading…")
              ) : (
                <>
                  <Download aria-hidden="true" />
                  {t("Download language pack")}
                </>
              )}
            </button>
          ) : null}
        </div>
      </div>
    </>
  )
}
