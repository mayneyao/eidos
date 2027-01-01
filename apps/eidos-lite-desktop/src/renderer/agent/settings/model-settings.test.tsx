// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, expect, vi, afterEach } from "vitest"
import type { PiEvent } from "../../../shared/agent/pi"
import { AgentPanel } from "../agent-panel"
import ModelSettings from "./model-settings"

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  return { root, host, click }
}
afterEach(() => {
  vi.unstubAllGlobals()
})
it("selects and clears a classifier without moving the image default", async () => {
  const { root, host } = mount()
  const id = "typesafe/jev-latest",
    image = "openrouter/example"
  const piProviders = vi.fn(async (action: { model?: string | null }) => ({
    providers: [],
    classifierModels: [id],
    imageModels: [image],
    defaultImageModel: image,
    defaultClassifierModel: action.model ?? undefined,
  }))
  vi.stubGlobal("eidosLite", { piProviders })
  try {
    await act(async () => root.render(<ModelSettings />))
    const select = host.querySelector<HTMLSelectElement>(
      'select[aria-label="Classification"]'
    )!
    for (const value of [id, ""]) {
      await act(async () => {
        select.value = value
        select.dispatchEvent(new Event("change", { bubbles: true }))
      })
      expect(piProviders).toHaveBeenLastCalledWith({
        type: "classifier-model",
        model: value || null,
      })
      expect(select.value).toBe(value)
      expect(
        host.querySelector<HTMLSelectElement>('select[aria-label="Image"]')!
          .value
      ).toBe(image)
    }
  } finally {
    await act(async () => root.unmount())
  }
})
it("sets and clears the default image model independently of chat", async () => {
  const { root, host } = mount()
  const model = "openrouter/google/image"
  const piProviders = vi.fn(async (action: { model?: string | null }) => ({
    providers: [],
    imageModels: [model],
    defaultImageModel: action.model ?? undefined,
  }))
  vi.stubGlobal("eidosLite", { piProviders })
  try {
    await act(async () => root.render(<ModelSettings />))
    const select = host.querySelector<HTMLSelectElement>(
      'select[aria-label="Image"]'
    )!
    for (const id of [model, ""]) {
      await act(async () => {
        select.value = id
        select.dispatchEvent(new Event("change", { bubbles: true }))
      })
      expect(piProviders).toHaveBeenLastCalledWith({
        type: "image-model",
        model: id || null,
      })
      expect(select.value).toBe(id)
    }
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
it("opens setup without models and refreshes the picker without losing the draft", async () => {
  const { root, host, click } = mount()
  let push!: (id: string, event: PiEvent) => void
  let changed!: () => void
  const piCommand = vi.fn(async () => {})
  const openSettings = vi.fn()
  vi.stubGlobal("eidosLite", {
    piCommand,
    openSettings,
    onPiEvent: (fn: typeof push) => {
      push = fn
      return () => {}
    },
    onPiProvidersChanged: (fn: typeof changed) => {
      changed = fn
      return () => {}
    },
  })
  try {
    await act(async () =>
      root.render(
        <AgentPanel visible spaceId="x" source={null} onClose={() => {}} />
      )
    )
    const ready = {
      type: "ready" as const,
      id: "t",
      history: [],
      messages: [],
      models: [],
      model: "unknown/unknown",
    }
    await act(async () => push("x", ready))
    await click(".pi-provider-intro button")
    expect(openSettings).toHaveBeenCalledWith("models")
    const input = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(input, "Draft")
      input.dispatchEvent(new Event("input", { bubbles: true }))
      changed()
    })
    expect(piCommand).toHaveBeenLastCalledWith("x", { type: "refresh" })
    await act(async () =>
      push("x", { ...ready, models: ["test/pro"], model: "test/pro" })
    )
    expect(host.querySelector(".pi-provider-intro")).toBeNull()
    expect(host.querySelector("textarea")!.value).toBe("Draft")
    await click(".pi-model")
    await click(".pi-manage-models")
    expect(openSettings).toHaveBeenCalledTimes(2)
    const configured = {
      ...ready,
      models: ["test/pro"],
      model: "test/pro",
      imageConfigured: true,
    }
    await act(async () => push("x", configured))
    await click('button[aria-label="Add to chat"]')
    expect(host.querySelector(".pi-add")?.textContent).not.toContain(
      "Generate image"
    )
    await click('button[aria-label="Add to chat"]')
    expect(host.querySelector(".pi-model")?.textContent).toContain("pro")
    await click(".pi-send")
    expect(piCommand).toHaveBeenLastCalledWith(
      "x",
      expect.objectContaining({
        type: "send",
        model: "test/pro",
        text: "Draft",
      })
    )
    await act(async () => push("x", configured))
    expect(host.querySelector(".pi-model")?.textContent).toContain("pro")
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("discovers without an ID and lets users retry manually without retyping credentials", async () => {
  const { root, host, click } = mount()
  const baseUrl = "http://127.0.0.1:11434/v1"
  const piProviders = vi.fn(
    async (action: { type: string; model?: string }) => {
      if (action.type === "list") return { providers: [], catalog }
      if (action.type === "custom" && !action.model)
        return { providers: [], error: "discovery" }
      return {
        providers: [
          {
            id: "lite-local",
            name: "127.0.0.1:11434",
            source: "lite",
            baseUrl,
            model: "Qwen",
            contexts: [{ id: "Qwen", automatic: 32768 }],
            count: 1,
            local: true,
          },
        ],
      }
    }
  )
  vi.stubGlobal("eidosLite", { piProviders })
  try {
    await act(async () => root.render(<ModelSettings />))
    await click(".provider-options > .provider-choice")
    const field = (name: string) =>
      host.querySelector<HTMLInputElement>("input[name=" + name + "]")!
    field("url").value = baseUrl
    field("key").value = "fixture"
    await click("button[type=submit]")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "custom",
      key: "fixture",
      baseUrl,
      model: undefined,
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "model ID"
    )
    field("model").value = "Qwen"
    await click("button[type=submit]")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "custom",
      key: "fixture",
      baseUrl,
      model: "Qwen",
    })
    await click(".model-provider-toggle")
    expect(
      host.querySelector(".model-provider-toggle strong")?.textContent
    ).toBe("Qwen")
    expect(host.textContent?.split("127.0.0.1")).toHaveLength(2)
    const selectPreset = async (value: string) => {
      const select = host.querySelector<HTMLSelectElement>(
        ".model-context-input select"
      )!
      await act(async () => {
        select.value = value
        select.dispatchEvent(new Event("change", { bubbles: true }))
      })
    }
    expect(
      host.querySelector(".model-context-input select")?.textContent
    ).toContain("128K")
    await selectPreset("131072")
    await click(".model-context-form button")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "context",
      provider: "lite-local",
      model: "Qwen",
      tokens: 131072,
      output: null,
      qwenThinking: false,
    })
    await selectPreset("custom")
    field("tokens").value = "128000"
    await click(".model-context-form button")
    expect(piProviders).toHaveBeenLastCalledWith(
      expect.objectContaining({ tokens: 128000 })
    )
    await selectPreset("")
    expect(host.querySelector("input[name=tokens]")).toBeNull()
    await click(".model-context-form button")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "context",
      provider: "lite-local",
      model: "Qwen",
      tokens: null,
      output: null,
      qwenThinking: false,
    })
    await click('.model-provider-details [aria-label="Provider actions"]')
    await act(async () =>
      [
        ...document.querySelectorAll<HTMLButtonElement>(
          'button[role="menuitem"]'
        ),
      ]
        .find((button) => button.textContent?.includes("Refresh models"))!
        .click()
    )
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "discover",
      provider: "lite-local",
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

const catalog = [
  { id: "openai-codex", name: "ChatGPT", login: "browser", apiKey: false },
  {
    id: "github-copilot",
    name: "GitHub Copilot",
    login: "device",
    apiKey: true,
  },
  { id: "opencode-go", name: "OpenCode Go", apiKey: true },
]
it("moves an inherited provider out of the list and restores it without deleting credentials", async () => {
  const { root, host, click } = mount()
  const piProviders = vi.fn(async (action: { type: string }) => ({
    catalog,
    providers: [
      {
        name: "DeepSeek",
        id: "deepseek",
        source: "config",
        environment: "DEEPSEEK_API_KEY",
        local: false,
        count: 2,
        ignored: action.type === "ignore",
      },
    ],
  }))
  vi.stubGlobal("eidosLite", { piProviders })
  try {
    await act(async () => root.render(<ModelSettings />))
    expect(host.textContent).toContain("DEEPSEEK_API_KEY")
    await click(".model-provider-toggle")
    expect(
      host.querySelector(".model-provider-details .settings-button-quiet")
    ).toBeNull()
    await click(`.model-provider-details [aria-label="Provider actions"]`)
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('button[role="menuitem"]')!
        .click()
    )
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "ignore",
      provider: "deepseek",
    })
    expect(host.querySelector(".model-provider-toggle")).toBeNull()
    expect(host.querySelector(".provider-search")).toBeTruthy()
    await click(".model-ignored summary")
    await click(".model-ignored button")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "restore",
      provider: "deepseek",
    })
    expect(host.querySelector(".model-provider-toggle")).toBeTruthy()
    expect(host.querySelector(".model-ignored")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("shows both setup options on first use and preserves the form on refresh", async () => {
  const { root, host, click } = mount()
  vi.stubGlobal("eidosLite", {
    piProviders: vi.fn(async () => ({ providers: [], catalog })),
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    expect(host.textContent).toContain("ChatGPT")
    await click('[data-provider="opencode-go"]')
    const key = host.querySelector<HTMLInputElement>("input[name=key]")!
    key.value = "draft"
    await click(".model-list-heading .icon-button")
    expect(host.querySelector("input[name=key]")).toBe(key)
    expect(key.value).toBe("draft")
    expect(host.querySelector(".model-provider-toggle")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
it("checks reachability without a paid call or picking the first model", async () => {
  const { root, host, click } = mount()
  const piProviders = vi.fn(async (action: { type: string }) =>
    action.type === "list"
      ? {
          providers: [
            {
              name: "Google Gemini",
              id: "google",
              models: ["deep-research", "flash"],
              count: 2,
              source: "lite",
              local: true,
            },
          ],
        }
      : { providers: [], probe: "reachable" }
  )
  vi.stubGlobal("eidosLite", { piProviders })
  try {
    await act(async () => root.render(<ModelSettings />))
    await click(".model-provider-toggle")
    expect(
      host.querySelector<HTMLSelectElement>(".model-provider-test-select")
        ?.value
    ).toBe("")
    // No model chosen: ONLY Test connection is a visible button.
    expect(
      [
        ...host.querySelectorAll<HTMLButtonElement>(
          ".model-provider-test-actions > button.settings-button"
        ),
      ].map((button) => button.textContent)
    ).toEqual(["Test connection"])
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          ".model-provider-test-actions > button.settings-button"
        )!
        .click()
    )
    expect(piProviders.mock.calls.map(([action]) => action)).toEqual([
      { type: "list" },
      { type: "verify", provider: "google" },
    ])
    expect(host.querySelectorAll(".model-provider-test-row")).toHaveLength(1)
    expect(host.querySelector(".model-provider-actions")).toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Model list available"
    )
    expect(host.querySelector(".model-provider-toggle")).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("clears saved keys and asks before testing an inherited provider", async () => {
  const { root, host, click } = mount()
  const piProviders = vi.fn(async () => ({
    catalog,
    providers: [
      {
        name: "ChatGPT",
        id: "openai-codex",
        source: "pi",
        models: ["first", "recent"],
        lastChat: { model: "recent", at: Date.now() },
        count: 2,
        local: false,
      },
    ],
  }))
  vi.stubGlobal("eidosLite", { piProviders })
  try {
    await act(async () => root.render(<ModelSettings />))
    expect(host.textContent).not.toContain("Remove")
    expect(host.querySelector("form")).toBeNull()
    expect(host.textContent).toContain("2 models")
    await click(".model-list-heading .settings-button")
    await click('[data-provider="opencode-go"]')
    const key = host.querySelector<HTMLInputElement>("input[name=key]")!
    key.value = "fake-key"
    await act(async () => host.querySelector("form")!.requestSubmit())
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "save",
      provider: "opencode-go",
      key: "fake-key",
    })
    expect(host.querySelector("form")).toBeNull()
    await click(".model-list-heading .settings-button")
    await click('[data-provider="opencode-go"]')
    expect(host.querySelector<HTMLInputElement>("input[name=key]")!.value).toBe(
      ""
    )
    await click(".model-list-heading .settings-button")
    await click(".model-provider-toggle")
    expect(host.textContent).not.toContain("Sign in again")
    await click(`.model-provider-details [aria-label="Provider actions"]`)
    expect(
      document.querySelector(".model-overflow-menu")?.textContent
    ).toContain("Sign in again")
    await act(async () => {
      document.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    })
    expect(host.textContent).not.toContain("Remove")
    const select = host.querySelector<HTMLSelectElement>(
      ".model-provider-test-select"
    )!
    expect(select.value).toBe("recent")
    await act(async () => {
      select.value = "first"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await click(".model-provider-test-actions .settings-button")
    expect(piProviders).toHaveBeenCalledTimes(2)
    await click(".model-provider-test-actions .settings-button-quiet + button")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "test",
      provider: "openai-codex",
      model: "first",
    })
    // Model selected: ONLY Test model is a visible button; Test
    // connection lives in the overflow menu.
    expect(
      [
        ...host.querySelectorAll<HTMLButtonElement>(
          ".model-provider-test-actions > button.settings-button"
        ),
      ].map((button) => button.textContent)
    ).toEqual(["Test model"])
    await click(`.model-provider-details [aria-label="Provider actions"]`)
    const verifyItem = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ].find((button) => button.textContent?.includes("Test connection"))!
    expect(verifyItem).toBeTruthy()
    await act(async () => verifyItem.click())
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "verify",
      provider: "openai-codex",
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("searches provider methods and clears a device code on cancellation", async () => {
  const { root, host, click } = mount()
  let notify!: (p: { host: string; code: string }) => void
  let cancel!: () => void
  const piProviders = vi.fn(async (action: { type: string }) => {
    if (action.type === "login")
      await new Promise<void>((done) => {
        cancel = done
        notify({ host: "github.com", code: "DEMO-1234" })
      })
    if (action.type === "cancel") cancel()
    return { providers: [], catalog }
  })
  vi.stubGlobal("eidosLite", {
    piProviders,
    onPiDevicePrompt: (fn: typeof notify) => {
      notify = fn
      return () => {}
    },
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    const search = host.querySelector<HTMLInputElement>("input[type=search]")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(search, "copilot")
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelectorAll(".provider-choice")).toHaveLength(2)
    await click('[data-method="login"][data-provider="github-copilot"]')
    await click(".model-setup .settings-button-primary")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "login",
      provider: "github-copilot",
    })
    expect(host.textContent).toContain("DEMO-1234")
    await click(".model-setup .settings-button-primary")
    expect(piProviders).toHaveBeenLastCalledWith({ type: "open-device" })
    await click(".model-setup .settings-button-quiet")
    expect(host.textContent).not.toContain("DEMO-1234")
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("configures and downloads the default local speech model in Settings -> Models", async () => {
  const { root, host } = mount()
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  const typeSearch = async (value: string) => {
    const input = document.querySelector<HTMLInputElement>(
      'input[role="combobox"][aria-label="Search languages"]'
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  const baseStatus = {
    modelsDir: "/tmp/tinyasr",
    totalBytes: 0,
    defaultLanguage: null as string | null,
    vadInstalled: false,
    lidInstalled: false,
    paraInstalled: false,
    installedPacks: [] as string[],
    availablePacks: [
      {
        id: "zh",
        label: "中文 (Chinese)",
        languages: ["zh", "zh-Hans", "zh-Hant"],
        approxBytes: 37_224_448,
        installed: false,
      },
      {
        id: "yue",
        label: "粵語 (Cantonese)",
        languages: ["yue"],
        approxBytes: 39_741_030,
        installed: false,
      },
      {
        id: "fr-de",
        label: "Français / Deutsch",
        languages: ["fr", "de"],
        approxBytes: 32_274_593,
        installed: false,
      },
    ],
  }
  const piProviders = vi.fn(async () => ({ providers: [] }))
  const piAsrStatus = vi.fn(async () => baseStatus)
  const piAsrSetLanguage = vi.fn(async (language: string | null) => ({
    ...baseStatus,
    defaultLanguage: language,
  }))
  const piAsrDownload = vi.fn(async () => ({
    ...baseStatus,
    defaultLanguage: "zh-Hant",
    installedPacks: ["zh"],
    availablePacks: baseStatus.availablePacks.map((pack) => ({
      ...pack,
      installed: pack.id === "zh",
    })),
  }))
  vi.stubGlobal("eidosLite", {
    piProviders,
    piAsrStatus,
    piAsrSetLanguage,
    piAsrDownload,
    onPiAsrProgress: () => () => {},
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Speech"]'
    )!
    expect(trigger).toBeTruthy()
    expect(trigger.textContent).toContain("Not configured")

    // Rows carry at most an "Installed" badge: the clear row and
    // uninstalled languages show no badge, and there is no footer hint.
    expect(document.body.textContent).not.toContain("Not downloaded")
    expect(document.body.textContent).not.toContain(
      "Download only when you use voice input."
    )
    // Search by Traditional Chinese autonym; selecting only sets the
    // default, it must not download.
    await act(async () => trigger.click())
    await typeSearch("繁體")
    const options = document.querySelectorAll<HTMLElement>('[role="option"]')
    expect([...options].map((option) => option.textContent)).toEqual([
      expect.stringContaining("繁體中文"),
    ])
    await act(async () => options[0]!.click())
    expect(piAsrSetLanguage).toHaveBeenCalledWith("zh-Hant")
    expect(piAsrDownload).not.toHaveBeenCalled()

    // Search by Cantonese alias text.
    await act(async () => trigger.click())
    await typeSearch("粵語")
    const cantonese = document.querySelector<HTMLElement>('[role="option"]')!
    expect(cantonese.textContent).toContain("Cantonese")
    await act(async () => cantonese.click())
    expect(piAsrSetLanguage).toHaveBeenCalledWith("yue")

    // Search by autonym for French.
    await act(async () => trigger.click())
    await typeSearch("Français")
    await act(async () =>
      document.querySelector<HTMLElement>('[role="option"]')!.click()
    )
    expect(piAsrSetLanguage).toHaveBeenCalledWith("fr")

    // Escape closes and restores focus to the trigger; no match is empty.
    await act(async () => trigger.click())
    await typeSearch("zzzz")
    expect(document.body.textContent).toContain("No matching languages")
    const search = document.querySelector<HTMLInputElement>(
      'input[role="combobox"]'
    )!
    await act(async () => {
      search.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    expect(document.querySelector('[role="listbox"]')).toBeNull()

    expect(host.querySelector(".model-speech-copy")?.textContent).toContain(
      "TinyASR · 31 MB"
    )
    const downloadBtn = host.querySelector<HTMLButtonElement>(
      ".model-speech-download"
    )!
    expect(downloadBtn.textContent).toContain("Download")
    await act(async () => downloadBtn.click())
    expect(piAsrDownload).toHaveBeenCalledWith("fr")
    expect(host.querySelector(".speech-picker-trigger small")).toBeNull()
    expect(host.querySelector(".model-speech-copy")?.textContent).toContain(
      "TinyASR · Offline"
    )
    expect(host.textContent).toContain("TinyASR · Offline")
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("prefers the installed English pack over the first matching pack", async () => {
  const { root, host } = mount()
  const enEsItPt = {
    id: "en-es-it-pt",
    label: "English / ES / IT / PT",
    languages: ["en", "es", "it", "pt"],
    approxBytes: 32_201_841,
    installed: false,
  }
  const enRuUk = {
    id: "en-ru-uk",
    label: "English / RU / UK",
    languages: ["en", "ru", "uk"],
    approxBytes: 33_400_935,
    installed: true,
  }
  const piAsrRemovePack = vi.fn(async () => ({
    modelsDir: "/tmp/tinyasr",
    totalBytes: 0,
    defaultLanguage: null,
    vadInstalled: false,
    lidInstalled: false,
    paraInstalled: false,
    installedPacks: [] as string[],
    availablePacks: [{ ...enEsItPt }, { ...enRuUk, installed: false }],
  }))
  vi.stubGlobal("eidosLite", {
    piProviders: vi.fn(async () => ({ providers: [] })),
    piAsrStatus: vi.fn(async () => ({
      modelsDir: "/tmp/tinyasr",
      totalBytes: 0,
      defaultLanguage: "en",
      vadInstalled: false,
      lidInstalled: false,
      paraInstalled: false,
      installedPacks: ["en-ru-uk"],
      availablePacks: [enEsItPt, enRuUk],
    })),
    piAsrRemovePack,
    onPiAsrProgress: () => () => {},
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    expect(host.querySelector(".speech-picker-trigger small")).toBeNull()
    expect(host.querySelector(".model-speech-copy")?.textContent).toContain(
      "TinyASR · Offline"
    )
    expect(host.textContent).toContain("TinyASR · Offline")
    // Removal is secondary: behind the overflow menu, not a button stack.
    expect(host.querySelector(".model-speech-download")).toBeNull()
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Speech actions"]')!
        .click()
    )
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('button[role="menuitem"]')!
        .click()
    )
    expect(piAsrRemovePack).toHaveBeenCalledWith("en-ru-uk")
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("keeps concise default labels without wrapping or text walls", async () => {
  const { root, host } = mount()
  vi.stubGlobal("eidosLite", {
    piProviders: vi.fn(async () => ({ providers: [] })),
    piAsrStatus: vi.fn(async () => ({
      modelsDir: "/tmp/tinyasr",
      totalBytes: 0,
      defaultLanguage: null,
      vadInstalled: false,
      lidInstalled: false,
      paraInstalled: false,
      installedPacks: [],
      availablePacks: [],
    })),
    onPiAsrProgress: () => () => {},
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    expect(host.textContent).not.toContain("Default image model")
    expect(host.textContent).not.toContain("Default classification model")
    expect(host.textContent).not.toContain("Runs locally on this device")
    const labels = [...host.querySelectorAll(".model-default-label")].map(
      (node) => node.textContent
    )
    expect(labels).toEqual(["Image", "Classification", "Speech"])
    expect(host.querySelectorAll(".model-default-row")).toHaveLength(3)
    expect(host.querySelector(".model-speech-meta")).toBeNull()
    expect(
      host.querySelector(".model-speech-row .model-default-value")
    ).toBeTruthy()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("keeps the speech download button visible with inline progress bar during download", async () => {
  const { root, host } = mount()
  let emitProgress!: (progress: {
    assetId: string
    language: string
    downloadedBytes: number
    totalBytes: number
    percent: number
    status: "downloading" | "ready" | "error"
  }) => void
  let finishDownload!: (status: unknown) => void
  const frPack = {
    id: "fr-de",
    label: "French / German",
    languages: ["fr", "de"],
    approxBytes: 32_274_593,
    installed: false,
  }
  const baseStatus = {
    modelsDir: "/tmp/tinyasr",
    totalBytes: 0,
    defaultLanguage: "fr",
    vadInstalled: false,
    lidInstalled: false,
    paraInstalled: false,
    installedPacks: [] as string[],
    availablePacks: [frPack],
  }
  vi.stubGlobal("eidosLite", {
    piProviders: vi.fn(async () => ({ providers: [] })),
    piAsrStatus: vi.fn(async () => baseStatus),
    piAsrDownload: vi.fn(
      () =>
        new Promise((resolve) => {
          finishDownload = resolve
        })
    ),
    onPiAsrProgress: (fn: typeof emitProgress) => {
      emitProgress = fn
      return () => {}
    },
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    const downloadBtn = host.querySelector<HTMLButtonElement>(
      ".model-speech-download"
    )!
    expect(downloadBtn).toBeTruthy()
    await act(async () => downloadBtn.click())
    expect(downloadBtn.classList.contains("is-downloading")).toBe(true)
    expect(downloadBtn.disabled).toBe(true)

    await act(async () =>
      emitProgress({
        assetId: "fr-de",
        language: "fr",
        downloadedBytes: 63,
        totalBytes: 100,
        percent: 63,
        status: "downloading",
      })
    )
    expect(downloadBtn.textContent).toContain("Downloading 63%")
    expect(host.querySelector(".model-speech-subtitle")?.textContent).toBe(
      "TinyASR · 31 MB"
    )
    expect(host.textContent?.match(/63%/g)).toHaveLength(1)
    const fill = downloadBtn.querySelector<HTMLElement>(
      ".settings-download-progress-fill"
    )
    expect(fill?.style.width).toBe("63%")

    await act(async () =>
      finishDownload({
        ...baseStatus,
        installedPacks: ["fr-de"],
        availablePacks: [{ ...frPack, installed: true }],
      })
    )
    expect(host.querySelector(".model-speech-download")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("ignores idle, foreign and late speech progress, then retries after failure", async () => {
  const { root, host } = mount()
  let emitProgress!: (progress: {
    assetId: string
    language: string
    downloadedBytes: number
    totalBytes: number
    percent: number
    status: "downloading" | "ready" | "error"
  }) => void
  let rejectDownload!: (error: Error) => void
  const frPack = {
    id: "fr-de",
    label: "French / German",
    languages: ["fr", "de"],
    approxBytes: 32_274_593,
    installed: false,
  }
  const jaPack = {
    id: "ja",
    label: "Japanese",
    languages: ["ja"],
    approxBytes: 38_764_152,
    installed: false,
  }
  const baseStatus = {
    modelsDir: "/tmp/tinyasr",
    totalBytes: 0,
    defaultLanguage: "fr",
    vadInstalled: false,
    lidInstalled: false,
    paraInstalled: false,
    installedPacks: [] as string[],
    availablePacks: [frPack, jaPack],
  }
  const piAsrDownload = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectDownload = reject
        })
    )
    .mockResolvedValueOnce({
      ...baseStatus,
      installedPacks: ["fr-de"],
      availablePacks: [{ ...frPack, installed: true }, jaPack],
    })
  vi.stubGlobal("eidosLite", {
    piProviders: vi.fn(async () => ({ providers: [] })),
    piAsrStatus: vi.fn(async () => baseStatus),
    piAsrDownload,
    onPiAsrProgress: (fn: typeof emitProgress) => {
      emitProgress = fn
      return () => {}
    },
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    const button = () =>
      host.querySelector<HTMLButtonElement>(".model-speech-download")!

    // Progress arriving while idle (another window or background task) is ignored.
    await act(async () =>
      emitProgress({
        assetId: "fr-de",
        language: "fr",
        downloadedBytes: 40,
        totalBytes: 100,
        percent: 40,
        status: "downloading",
      })
    )
    expect(button().disabled).toBe(false)
    expect(button().textContent).toContain("Download")

    await act(async () => button().click())
    expect(button().disabled).toBe(true)
    expect(button().textContent).toContain("Downloading…")

    // Another language's download must not overwrite the active progress.
    await act(async () =>
      emitProgress({
        assetId: "ja",
        language: "ja",
        downloadedBytes: 70,
        totalBytes: 100,
        percent: 70,
        status: "downloading",
      })
    )
    expect(button().textContent).toContain("Downloading…")
    expect(button().textContent).not.toContain("70%")

    // Shared assets report progress under the active language.
    await act(async () =>
      emitProgress({
        assetId: "silero_vad",
        language: "fr",
        downloadedBytes: 30,
        totalBytes: 100,
        percent: 30,
        status: "downloading",
      })
    )
    expect(button().textContent).toContain("Downloading 30%")
    expect(
      button().querySelector<HTMLElement>(".settings-download-progress-fill")
        ?.style.width
    ).toBe("30%")

    await act(async () => rejectDownload(new Error("offline")))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "offline"
    )
    expect(button().disabled).toBe(false)
    expect(button().textContent).toContain("Download")
    expect(host.querySelector(".settings-download-progress-fill")).toBeNull()

    // A stale event from the failed attempt must not lock the retry button.
    await act(async () =>
      emitProgress({
        assetId: "fr-de",
        language: "fr",
        downloadedBytes: 80,
        totalBytes: 100,
        percent: 80,
        status: "downloading",
      })
    )
    expect(button().disabled).toBe(false)
    expect(button().textContent).not.toContain("80%")

    await act(async () => button().click())
    expect(piAsrDownload).toHaveBeenCalledTimes(2)
    expect(host.querySelector(".model-speech-download")).toBeNull()
    expect(host.textContent).toContain("TinyASR · Offline")

    // Late progress after success must not resurrect the download button.
    await act(async () =>
      emitProgress({
        assetId: "fr-de",
        language: "fr",
        downloadedBytes: 99,
        totalBytes: 100,
        percent: 99,
        status: "downloading",
      })
    )
    expect(host.querySelector(".model-speech-download")).toBeNull()
    expect(host.querySelector(".model-speech-copy")?.textContent).toContain(
      "TinyASR · Offline"
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
