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
      'select[aria-label="Default classification model"]'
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
        host.querySelector<HTMLSelectElement>(
          'select[aria-label="Default image model"]'
        )!.value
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
      'select[aria-label="Default image model"]'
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
    await click('.model-provider-details [aria-label="Refresh models"]')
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
    await click(".model-provider-details .settings-button-quiet")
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
      host.querySelector<HTMLSelectElement>(".model-probe select")?.value
    ).toBe("")
    expect(
      host.querySelector<HTMLButtonElement>(".model-probe button")?.disabled
    ).toBe(true)
    await click(
      ".model-provider-details .settings-row-actions .settings-button:not(.settings-button-quiet)"
    )
    expect(piProviders.mock.calls.map(([action]) => action)).toEqual([
      { type: "list" },
      { type: "verify", provider: "google" },
    ])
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
    expect(host.textContent).toContain("Sign in again")
    expect(host.textContent).not.toContain("Remove")
    const select = host.querySelector<HTMLSelectElement>(".model-probe select")!
    expect(select.value).toBe("recent")
    await act(async () => {
      select.value = "first"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await click(".model-probe button")
    expect(piProviders).toHaveBeenCalledTimes(2)
    await click(".model-provider-details .settings-button-quiet + button")
    expect(piProviders).toHaveBeenLastCalledWith({
      type: "test",
      provider: "openai-codex",
      model: "first",
    })
    await click(
      ".model-provider-details .settings-row-actions button:last-child"
    )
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
    defaultLanguage: "zh",
    installedPacks: ["zh"],
    availablePacks: [{ ...baseStatus.availablePacks[0]!, installed: true }],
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
    const select = host.querySelector<HTMLSelectElement>(
      'select[aria-label="Default speech model"]'
    )!
    expect(select).toBeTruthy()
    expect(select.value).toBe("")

    await act(async () => {
      select.value = "zh"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(piAsrSetLanguage).toHaveBeenCalledWith("zh")

    const downloadBtn = host.querySelector<HTMLButtonElement>(
      ".model-speech-meta button"
    )!
    expect(downloadBtn.textContent).toBe("Download")
    await act(async () => downloadBtn.click())
    expect(piAsrDownload).toHaveBeenCalledWith("zh")
    expect(host.textContent).toContain("Installed · Offline")
  } finally {
    await act(async () => root.unmount())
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
    onPiAsrProgress: () => () => {},
  })
  try {
    await act(async () => root.render(<ModelSettings />))
    expect(host.textContent).toContain("Installed · Offline")
    expect(host.querySelector(".model-speech-meta button")?.textContent).toBe(
      "Remove"
    )
  } finally {
    await act(async () => root.unmount())
  }
})
