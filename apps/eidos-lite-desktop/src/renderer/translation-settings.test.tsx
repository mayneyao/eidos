// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { EidosLiteI18nProvider } from "./i18n"
import {
  TranslationSettings,
  type TranslationPreferences,
} from "./translation-settings"

type TranslationModelsResult = { ok: true } | { ok: false; error: string }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

describe("TranslationSettings", () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: {
        getPreferences: vi.fn(async () => ({ language: "en" })),
        onPreferencesChanged: vi.fn(() => () => {}),
      },
    })
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })

  const render = async (
    properties: TranslationPreferences = {},
    onChange: (patch: TranslationPreferences) => void | Promise<void> = vi.fn()
  ) =>
    act(async () => {
      root.render(
        <EidosLiteI18nProvider>
          <TranslationSettings
            translationSource={properties.translationSource}
            translationTarget={properties.translationTarget}
            onChange={onChange}
          />
        </EidosLiteI18nProvider>
      )
    })

  const select = (label: string) =>
    host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!

  it("checks the default en to zh pair and downloads then reports readiness", async () => {
    const check = deferred<TranslationModelsResult>()
    const download = deferred<TranslationModelsResult>()
    const translationModels = vi
      .fn()
      .mockReturnValueOnce(check.promise)
      .mockReturnValueOnce(download.promise)
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: {
        getPreferences: vi.fn(async () => ({ language: "en" })),
        onPreferencesChanged: vi.fn(() => () => {}),
        translationModels,
      },
    })

    await render()
    expect(select("Source language").value).toBe("en")
    expect(select("Target language").value).toBe("zh")
    expect(translationModels).toHaveBeenCalledWith({
      source: "en",
      target: "zh",
      download: false,
    })
    expect(host.textContent).toContain("Checking…")

    await act(async () =>
      check.resolve({ ok: false, error: "download-required" })
    )
    expect(host.textContent).not.toContain("Checking…")
    const button = host.querySelector<HTMLButtonElement>(
      "[data-translation-download]"
    )!
    expect(button.textContent).toContain("Download language pack")

    await act(async () => button.click())
    expect(translationModels).toHaveBeenLastCalledWith({
      source: "en",
      target: "zh",
      download: true,
    })
    expect(button.disabled).toBe(true)
    expect(button.textContent).toContain("Downloading…")

    await act(async () => download.resolve({ ok: true }))
    expect(host.textContent).toContain("Ready for offline use")
  })

  it("blocks the other selected language and saves valid changes", async () => {
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: {
        getPreferences: vi.fn(async () => ({ language: "en" })),
        onPreferencesChanged: vi.fn(() => () => {}),
        translationModels: vi.fn(async () => ({ ok: true })),
      },
    })
    const onChange = vi.fn()
    await render({}, onChange)

    const source = select("Source language")
    const target = select("Target language")
    expect(
      source.querySelector<HTMLOptionElement>('option[value="zh"]')?.disabled
    ).toBe(true)
    expect(
      target.querySelector<HTMLOptionElement>('option[value="en"]')?.disabled
    ).toBe(true)

    await act(async () => {
      source.value = "ja"
      source.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith({ translationSource: "ja" })
  })

  it("shows the connection error and retries a failed download", async () => {
    const translationModels = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: "download-required" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: true })
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: {
        getPreferences: vi.fn(async () => ({ language: "en" })),
        onPreferencesChanged: vi.fn(() => () => {}),
        translationModels,
      },
    })
    await render()
    const button = host.querySelector<HTMLButtonElement>(
      "[data-translation-download]"
    )!
    await act(async () => button.click())
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "The language pack could not be downloaded. Check your connection and try again."
    )
    const retry = host.querySelector<HTMLButtonElement>(
      "[data-translation-download]"
    )!
    expect(retry.disabled).toBe(false)
    await act(async () => retry.click())
    expect(host.textContent).toContain("Ready for offline use")
  })

  it("ignores a late language check after the selected pair changes", async () => {
    const first = deferred<TranslationModelsResult>()
    const second = deferred<TranslationModelsResult>()
    const translationModels = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    Object.defineProperty(window, "eidosLite", {
      configurable: true,
      value: {
        getPreferences: vi.fn(async () => ({ language: "en" })),
        onPreferencesChanged: vi.fn(() => () => {}),
        translationModels,
      },
    })
    const onChange = vi.fn()
    await render({}, onChange)
    await render({ translationSource: "ja", translationTarget: "ko" }, onChange)
    expect(translationModels).toHaveBeenLastCalledWith({
      source: "ja",
      target: "ko",
      download: false,
    })

    await act(async () => first.resolve({ ok: true }))
    expect(host.textContent).toContain("Checking…")
    expect(host.textContent).not.toContain("Ready for offline use")

    await act(async () => second.resolve({ ok: true }))
    expect(host.textContent).toContain("Ready for offline use")
  })
})
