// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { PluginManager, PluginFileActions } from "./plugin-manager"
import { PluginDetailView } from "./plugin-detail-view"
import type { PluginListing, PluginInstallTask } from "../shared/plugins"
import { EidosLiteI18nProvider } from "./i18n"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let container: HTMLDivElement
let root: Root
const install = vi.fn(async () => true)
const enable = vi.fn(async () => {})
const uninstall = vi.fn(async () => true)
const associate = vi.fn(async () => {})
beforeEach(() => {
  vi.clearAllMocks()
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  const listing: PluginListing = {
    space: { plugins: {}, associations: {} },
    plugins: [
      {
        hash: "hash",
        enabled: false,
        manifest: {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.csv",
          name: "CSV",
          version: "1.0.0",
        },
      },
    ],
  }
  Object.assign(window, {
    eidosLite: {
      listPlugins: async () => listing,
      onPluginEvent: () => () => {},
      installPlugin: install,
      installDroppedPlugin: install,
      onPluginInstallProgress: () => () => {},
      pluginReadme: async () => null,
      pluginMarketplace: async () => ({
        plugins: [
          {
            id: "eidos.map",
            name: "Map",
            description: "Map view",
            repo: "eidos-space/eidos-map-plugin",
            version: "0.1.0",
            sha256: "abc",
            preview: true,
            compatibility: "Preview build",
          },
        ],
        cached: false,
        fetchedAt: new Date().toISOString(),
      }),
      installMarketplacePlugin: install,
      setPluginEnabled: enable,
      uninstallPlugin: uninstall,
      setPluginDefault: associate,
      pluginEditors: async () => [
        { key: "example.csv/csv", label: "CSV", pluginName: "CSV" },
      ],
    },
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})
async function click(text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (item) =>
      item.textContent === text ||
      item.getAttribute("aria-label") === text ||
      (item.getAttribute("role") === "tab" &&
        item.textContent?.startsWith(text))
  )
  expect(button).toBeDefined()
  await act(async () => button!.click())
}

it("manages native Pi extensions in Plugins only while Agent is enabled", async () => {
  const piExtensions = vi.fn(async () => ({
    directory: "/extensions",
    developerMode: false,
    items: [
      {
        name: "hello.ts",
        enabled: true,
        unavailable: false,
        capabilities: { tools: ["web_search"], commands: ["websearch"] },
        source: "legacy extension source",
      },
    ],
  }))
  Object.assign(window.eidosLite, { piExtensions })
  const render = (enabled: boolean) =>
    act(async () =>
      root.render(
        <PluginManager
          variant="settings"
          spaceAvailable
          builtins={[
            { id: "builtin.agent", name: "Agent", enabled, details: null },
          ]}
        />
      )
    )
  await render(true)
  expect(container.querySelectorAll('[role="tab"]')).toHaveLength(3)
  expect(container.textContent).toContain("hello.ts")
  expect(
    container.querySelector('[aria-label="Search plugins"]')
  ).not.toBeNull()
  expect(
    container.querySelector(".plugin-card[aria-label='hello.ts']")?.textContent
  ).toContain("Pi extension")
  await click("Installed")
  await click("List view")
  await click("hello.ts")
  await act(async () => vi.dynamicImportSettled())
  expect(container.querySelector(".plugin-detail-title")?.textContent).toBe(
    "hello.ts"
  )
  expect(
    container.querySelector('.plugin-detail-actions [aria-pressed="true"]')
      ?.textContent
  ).toBe("Disable")
  expect(container.textContent).not.toContain("Host Plugin API")
  expect(container.textContent).not.toContain("Source code")
  expect(container.textContent).not.toContain("legacy extension source")
  expect(container.textContent).toContain("web_search")
  expect(container.textContent).toContain("/pi:websearch")
  expect(piExtensions.mock.calls.flat().filter(Boolean)).toEqual([])
  expect(container.textContent).not.toContain("Security & Sandbox")
  expect(container.textContent).toContain("Full access")
  await click("Plugins")
  await click("Card view")
  await click("Install plugin…")
  await click("Install from npm")
  expect(container.querySelector('[aria-label="npm package"]')).not.toBeNull()
  await render(false)
  expect(container.textContent).not.toContain("hello.ts")
  expect(
    container.querySelector('[role="tab"][aria-selected="true"]')?.textContent
  ).toContain("Installed")
})
it("opens the active file type in Space settings and stays available after reset", async () => {
  const listing = await window.eidosLite.listPlugins()
  listing.plugins[0].enabled = true
  listing.plugins[0].manifest.views = [
    { id: "csv", title: "CSV", kind: "file", entry: "index.html" },
  ]
  listing.plugins[0].manifest.placements = [
    {
      location: "file/open",
      view: "csv",
      extensions: [".tsv", ".csv", ".eidos"],
    },
  ]
  listing.space!.associations = {
    ".tsv": "example.csv/csv",
    ".svg": "example.other/vector",
  }
  const reset = vi.fn()
  const write = vi.fn()
  const open = vi.fn(async (_extension: string) => {})
  let changed: Parameters<typeof window.eidosLite.onPluginEvent>[0] | undefined
  Object.assign(window.eidosLite, {
    listPlugins: async () => ({
      ...listing,
      space: { ...listing.space },
    }),
    onPluginEvent: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
    resetSpacePluginEditorDefaults: reset,
    setSpaceFileEditorDefault: write,
    openSpaceFileEditorSettings: open,
  })
  await act(async () => {
    root.render(
      <PluginManager
        spaceId="space-a"
        spaceAvailable
        selectedPluginId="example.csv"
      />
    )
  })
  await vi.waitFor(() => {
    expect(container.textContent).toContain(
      "Default editor in this Space for .tsv"
    )
  })
  expect(container.textContent).not.toContain(".svg")
  const action = container.querySelector<HTMLButtonElement>(
    ".plugin-detail-file-defaults button"
  )!
  expect(action.classList.contains("settings-button-quiet")).toBe(true)
  const caption = document.getElementById(
    action.getAttribute("aria-describedby")!
  )
  expect(caption?.textContent).toContain(".tsv")
  action.focus()
  expect(document.activeElement).toBe(action)
  await click("Open file settings")
  expect(open).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledWith(".tsv")
  expect(reset).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  expect(associate).not.toHaveBeenCalled()
  expect(listing.space!.associations[".tsv"]).toBe("example.csv/csv")

  const refresh = () =>
    changed?.({
      ticket: "",
      event: {
        protocol: "eidos-plugin",
        apiVersion: 1,
        observation: "host.catalog",
        value: null,
      },
    })
  delete listing.space!.associations[".tsv"]
  await act(async () => refresh())
  expect(container.textContent).not.toContain("Default editor in this Space")
  await click("Open file settings")
  expect(open).toHaveBeenLastCalledWith(".csv")

  listing.plugins[0].enabled = false
  await act(async () => refresh())
  expect(container.textContent).not.toContain("Open file settings")

  listing.plugins[0].enabled = true
  await act(async () => {
    root.render(<PluginManager selectedPluginId="example.csv" />)
  })
  expect(container.textContent).not.toContain("Open file settings")
})

it("shows public page requests, API connections and legacy background origins independently", async () => {
  await act(async () =>
    root.render(
      <PluginDetailView
        plugin={{
          hash: "network",
          enabled: true,
          manifest: {
            apiVersion: 1,
            id: "test.network",
            name: "Network",
            version: "1.0.0",
            requires: { pluginApi: "3.7.0" },
            browser: { network: true },
            background: {
              entry: "./background.js",
              networkOrigins: ["wss://background.example.com"],
            },
            connections: {
              api: { title: "API", url: "https://api.example.com/v1" },
            },
          },
        }}
        onBack={() => {}}
        onToggleEnable={() => {}}
        onUninstall={() => {}}
      />
    )
  )
  await click("Runtime & Security")
  const content = container.querySelector('[role="tabpanel"]')!.textContent
  expect(content).toContain("All public HTTPS services")
  expect(content).toContain("https://api.example.com/v1")
  expect(content).toContain("wss://background.example.com")
  expect(content).not.toContain("100% offline")
})

it("switches localized metadata and README while ignoring a late previous-language response", async () => {
  let changeLanguage:
    | ((preferences: { language: "en" | "zh" }) => void)
    | undefined
  let finishEnglish:
    | ((value: {
        content: string
        locale: string
        fallback: boolean
        source: string
      }) => void)
    | undefined
  Object.assign(window.eidosLite, {
    getPreferences: async () => ({ language: "en" }),
    onPreferencesChanged: (listener: typeof changeLanguage) => {
      changeLanguage = listener
      return () => {}
    },
    pluginReadme: vi.fn(async (_id: string, locale: string) =>
      locale === "zh-CN"
        ? {
            content: "# 中文说明",
            locale: "zh-CN",
            fallback: false,
            source: "./README.zh.md",
          }
        : new Promise((resolve) => {
            finishEnglish = resolve
          })
    ),
  })
  const plugin: PluginListing["plugins"][number] = {
    hash: "localized",
    enabled: true,
    manifest: {
      apiVersion: 1,
      id: "test.localized",
      name: "%name%",
      version: "1.0.0",
      requires: { pluginApi: "3.7.0" },
      i18n: {
        defaultLocale: "en",
        messages: { en: "./en.json", "zh-CN": "./zh.json" },
      },
    },
    localization: {
      defaultLocale: "en",
      messages: { en: { name: "History" }, "zh-CN": { name: "最近打开" } },
    },
  }
  await act(async () =>
    root.render(
      <EidosLiteI18nProvider>
        <PluginDetailView
          plugin={plugin}
          onBack={() => {}}
          onToggleEnable={() => {}}
          onUninstall={() => {}}
        />
      </EidosLiteI18nProvider>
    )
  )
  expect(container.querySelector("h1")!.textContent).toBe("History")
  await act(async () => changeLanguage!({ language: "zh" }))
  expect(container.querySelector("h1")!.textContent).toBe("最近打开")
  expect(container.textContent).toContain("中文说明")
  await act(async () =>
    finishEnglish!({
      content: "# English documentation",
      locale: "en",
      fallback: false,
      source: "./README.md",
    })
  )
  expect(container.textContent).toContain("中文说明")
  expect(container.textContent).not.toContain("English documentation")
  await act(async () => changeLanguage!({ language: "en" }))
  expect(container.textContent).not.toContain("中文说明")
  await act(async () =>
    finishEnglish!({
      content: "# English documentation",
      locale: "en",
      fallback: false,
      source: "./README.md",
    })
  )
  expect(container.textContent).toContain("English documentation")
})

it.each([true, false])(
  "shows background declarations and counts the service (automatic: %s)",
  async (automatic) => {
    await act(async () =>
      root.render(
        <PluginDetailView
          plugin={{
            hash: "background",
            enabled: true,
            manifest: {
              apiVersion: 1,
              id: "example.background",
              name: "Background test",
              version: "1.0.0",
              requires: { pluginApi: "3.6.0" },
              background: {
                entry: "./background.ts",
                ...(automatic
                  ? { autoStart: true as const, fileHistory: true as const }
                  : {}),
                network: true,
                ...(automatic
                  ? { networkOrigins: ["https://example.com"] }
                  : {}),
                bluetooth: true,
              },
            },
          }}
          onBack={() => {}}
          onToggleEnable={() => {}}
          onUninstall={() => {}}
        />
      )
    )
    const features = [...container.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.textContent?.startsWith("Features")
    )!
    expect(features.textContent).toBe("Features1")
    await click("Features")
    const content = () =>
      container.querySelector('[role="tabpanel"]')!.textContent
    expect(content()).toContain("Background service")
    expect(content()).toContain("./background.ts")
    expect(content()).toContain(
      automatic
        ? "Automatically when this Space opens, after approval"
        : "Started by a plugin page or command, after approval"
    )
    expect(content()).toContain(
      automatic
        ? "Paths and opening times in this Space; no file contents"
        : "Not requested"
    )
    expect(content()).toContain(
      automatic ? "https://example.com" : "All public HTTPS/WSS services"
    )
    expect(content()).toContain("User-selected device")
    await click("Runtime & Security")
    expect(content()).toContain("QuickJS background sandbox")
    expect(content()).toContain("Background network access")
    expect(content()).toContain("File-open events")
  }
)

async function drop(files: File[], type = "drop") {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, "dataTransfer", {
    value: { types: ["Files"], files, dropEffect: "none" },
  })
  await act(async () => {
    container.querySelector(".plugin-drop-zone")!.dispatchEvent(event)
  })
  expect(event.defaultPrevented).toBe(true)
}

it.each([
  {
    local: "Edit local CSV files.",
    market: "Catalog description",
    expected: "Edit local CSV files.",
  },
  {
    local: undefined,
    market: "Catalog description",
    expected: "Catalog description",
  },
  { local: undefined, market: undefined, expected: undefined },
])(
  "uses the plugin's own description in details: %j",
  async ({ local, market, expected }) => {
    const listing = await window.eidosLite.listPlugins()
    const plugin = listing.plugins[0]
    plugin.manifest.description = local
    await act(async () =>
      root.render(
        <PluginDetailView
          plugin={plugin}
          marketplacePlugin={
            market
              ? {
                  id: plugin.manifest.id,
                  name: "CSV",
                  description: market,
                  repo: "eidos-space/csv",
                  version: "1.0.0",
                  sha256: "abc",
                  tag: "v1.0.0",
                  asset: "example.csv-1.0.0.eidos-plugin",
                  preview: false,
                  compatibility: "Plugin API 3.3.0",
                }
              : null
          }
          onBack={() => {}}
          onToggleEnable={() => {}}
          onUninstall={() => {}}
        />
      )
    )
    expect(container.querySelector(".plugin-detail-desc")?.textContent).toBe(
      expected
    )
    expect(container.textContent).not.toContain("This plugin extends Eidos")
  }
)

it("shows local descriptions in plugin lists and renders them as plain text in details", async () => {
  const listing = await window.eidosLite.listPlugins()
  const description = "Edit <b>CSV</b> files locally."
  listing.plugins[0].manifest.description = description
  Object.assign(window.eidosLite, { listPlugins: async () => listing })
  await act(async () => root.render(<PluginManager spaceAvailable />))
  await click("Installed")
  expect(container.textContent).toContain(description)
  await click("CSV")
  expect(container.querySelector(".plugin-detail-desc")?.textContent).toBe(
    description
  )
  expect(container.querySelector(".plugin-detail-desc b")).toBeNull()
})

it("lets users remove an unreadable installed plugin without trying to enable it", async () => {
  Object.assign(window.eidosLite, {
    listPlugins: async () => ({
      space: { plugins: {}, associations: {} },
      activeThemeId: null,
      plugins: [
        {
          hash: "old-hash",
          enabled: false,
          unavailable: true,
          manifest: {
            apiVersion: 1,
            id: "example.old-theme",
            name: "example.old-theme",
            version: "0.0.0",
          },
        },
      ],
    }),
  })
  await act(async () => root.render(<PluginManager spaceAvailable />))
  await click("Installed")
  expect(container.textContent).toContain("Unavailable")
  await click("example.old-theme")
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "Reinstall or uninstall"
  )
  expect(container.textContent).toContain("Unknown version")
  expect(
    [...container.querySelectorAll("button")].some(
      (button) => button.textContent === "Enable"
    )
  ).toBe(false)
  await click("Uninstall")
  expect(uninstall).toHaveBeenCalledWith("example.old-theme")
})

it("keeps Explorer selection in the sidebar view switcher", async () => {
  let selected: string | undefined = "example.browser/files"
  const select = vi.fn(async (key: string | null) => {
    selected = key ?? undefined
  })
  Object.assign(window.eidosLite, {
    setPluginExplorer: select,
    listPlugins: async (): Promise<PluginListing> => ({
      space: { plugins: {}, associations: {}, explorer: selected },
      plugins: [
        {
          hash: "browser",
          enabled: true,
          manifest: {
            apiVersion: 1,
            id: "example.browser",
            name: "File Browser",
            version: "0.1.0",
            views: [
              {
                id: "files",
                title: "File Browser",
                kind: "page",
                entry: "./main.ts",
              },
            ],
            placements: [{ location: "sidebar/explorer", view: "files" }],
          },
        },
      ],
    }),
  })
  const changed = vi.fn()
  window.addEventListener("eidos-plugins-changed", changed)
  try {
    await act(async () => root.render(<PluginManager spaceAvailable />))
    expect(
      container.querySelector('[aria-label="Choose file explorer"]')
    ).toBeNull()
    expect(select).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener("eidos-plugins-changed", changed)
  }
})

it("opens linked plugin details and waits for an explicit install", async () => {
  await act(async () =>
    root.render(
      <PluginManager installRequest={{ id: "eidos.map", sequence: 1 }} />
    )
  )
  expect(install).not.toHaveBeenCalled()
  expect(container.textContent).toContain("Map view")
  await click("Install…")
  expect(install).toHaveBeenCalledWith("eidos.map")
})

it("drops packages in the catalog and detail view, rejects mixed files and refreshes", async () => {
  const list = vi.spyOn(window.eidosLite, "listPlugins")
  await act(async () => root.render(<PluginManager />))
  const file = new File(["archive"], "smart.eidos-plugin")
  await drop([file], "dragenter")
  expect(container.textContent).toContain("Drop to install or update")
  await drop([file])
  expect(install).toHaveBeenCalledWith(file)
  expect(list).toHaveBeenCalledTimes(2)
  expect(container.querySelector(".plugin-drop-overlay")).toBeNull()
  await click("CSV")
  const second = new File(["archive"], "another.eidos-plugin")
  await drop([file, second])
  expect(install).toHaveBeenLastCalledWith(second)
  install.mockClear()
  await drop([file, new File(["text"], "notes.txt")])
  expect(install).not.toHaveBeenCalled()
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    ".eidos-plugin"
  )
})

it("ignores another drop while installation is pending and shows installation errors", async () => {
  let finish!: (value: boolean) => void
  install.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve
      })
  )
  await act(async () => root.render(<PluginManager />))
  const file = new File(["archive"], "smart.eidos-plugin")
  await drop([file])
  await drop([file])
  expect(install).toHaveBeenCalledTimes(1)
  await act(async () => finish(true))
  install.mockRejectedValueOnce(new Error("Invalid package"))
  await drop([file])
  expect(container.textContent).toContain("Invalid package")
})

it("shows one installation list with Space-only enablement and device-wide uninstall", async () => {
  await act(async () => root.render(<PluginManager spaceAvailable />))
  expect(container.querySelector("select")).toBeNull()
  expect(container.textContent).toContain("No plugins enabled in this Space")
  await click("Installed")
  await click("Install plugin…")
  expect(install).toHaveBeenCalledWith()
  await click("CSV")
  await click("Enable in this Space")
  expect(enable).toHaveBeenCalledWith("example.csv", true)
  await click("Uninstall")
  expect(uninstall).toHaveBeenCalledWith("example.csv")
  expect(container.querySelector("h1")?.textContent).toBe("Plugins")
})

it("keeps the detail visible until uninstall succeeds even if the catalog refreshes first", async () => {
  let listing = await window.eidosLite.listPlugins()
  let catalogChanged:
    | Parameters<typeof window.eidosLite.onPluginEvent>[0]
    | undefined
  let finishUninstall!: (value: boolean) => void
  uninstall.mockImplementationOnce(
    () => new Promise((resolve) => (finishUninstall = resolve))
  )
  Object.assign(window.eidosLite, {
    listPlugins: async () => listing,
    onPluginEvent: (listener: typeof catalogChanged) => {
      catalogChanged = listener
      return () => {}
    },
  })

  const onUninstalled = vi.fn(() => showManager(null))
  const showManager = (selectedPluginId: string | null) =>
    root.render(
      <PluginManager
        selectedPluginId={selectedPluginId}
        onUninstalled={onUninstalled}
      />
    )
  await act(async () => showManager("example.csv"))
  await click("Uninstall")
  listing = { ...listing, plugins: [] }
  await act(async () =>
    catalogChanged?.({
      ticket: "",
      event: {
        protocol: "eidos-plugin",
        apiVersion: 1,
        observation: "host.catalog",
        value: null,
      },
    })
  )
  expect(container.querySelector("h1")?.textContent).toBe("CSV")
  await act(async () => finishUninstall(true))
  expect(onUninstalled).toHaveBeenCalledExactlyOnceWith("example.csv")
  expect(container.querySelector("h1")?.textContent).toBe("Plugins")
  expect(container.textContent).not.toContain("Plugin unavailable")
  expect(document.activeElement).toBe(
    container.querySelector('input[type="search"]')
  )
})

it("stays on the plugin detail when uninstall is cancelled or fails", async () => {
  uninstall.mockResolvedValueOnce(false)
  uninstall.mockRejectedValueOnce(new Error("Could not remove the plugin"))
  const onUninstalled = vi.fn()
  await act(async () =>
    root.render(
      <PluginManager
        selectedPluginId="example.csv"
        onUninstalled={onUninstalled}
      />
    )
  )
  await click("Uninstall")
  expect(container.querySelector("h1")?.textContent).toBe("CSV")
  await click("Uninstall")
  expect(container.querySelector("h1")?.textContent).toBe("CSV")
  expect(container.textContent).toContain("Could not remove the plugin")
  expect(onUninstalled).not.toHaveBeenCalled()
})

it("leaves a newer plugin selection open when an earlier uninstall completes", async () => {
  const onUninstalled = vi.fn()
  let finishUninstall!: (value: boolean) => void
  uninstall.mockImplementationOnce(
    () => new Promise((resolve) => (finishUninstall = resolve))
  )
  const render = (id: string) =>
    act(async () =>
      root.render(
        <PluginManager selectedPluginId={id} onUninstalled={onUninstalled} />
      )
    )

  await render("example.csv")
  await click("Uninstall")
  await render("eidos.map")
  await act(async () => finishUninstall(true))
  expect(container.querySelector("h1")?.textContent).toBe("Map")
  expect(onUninstalled).not.toHaveBeenCalled()
})

it("application settings can install but cannot enable a plugin without a Space", async () => {
  await act(async () => root.render(<PluginManager />))
  expect(
    [...container.querySelectorAll("button")].some(
      (button) =>
        button.textContent === "Enable" || button.textContent === "Disable"
    )
  ).toBe(false)
  expect(container.textContent).toContain("Open a Space")
  await click("Load development source…")
  expect(install).toHaveBeenCalledWith(true)
  expect(enable).not.toHaveBeenCalled()
  await click("Marketplace")
  expect(container.querySelector('[role="tabpanel"]')?.textContent).toContain(
    "Map view"
  )
  expect(
    container.querySelector('[role="tabpanel"]')?.textContent
  ).not.toContain("Uninstall")
  await click("Install…")
  expect(install).toHaveBeenCalledWith("eidos.map")
})

it("guides enabled empty state to installed tab, and installed empty state to marketplace tab", async () => {
  Object.assign(window.eidosLite, {
    listPlugins: async () => ({
      space: { plugins: {}, associations: {} },
      plugins: [],
    }),
  })
  await act(async () => root.render(<PluginManager spaceAvailable />))
  expect(container.textContent).toContain("No plugins enabled in this Space")
  await click("Browse installed plugins")
  expect(container.textContent).toContain("No plugins installed")
  await click("Browse Marketplace")
  expect(container.querySelector('[role="tabpanel"]')?.textContent).toContain(
    "Map view"
  )
})

it("renders on-demand editor choices with icons and without default management buttons", async () => {
  const onSelect = vi.fn()
  await act(async () =>
    root.render(
      <PluginFileActions
        relativePath="data.csv"
        selected="example.csv/csv"
        initialChoices={[
          {
            key: "example.csv/csv",
            label: "CSV",
            pluginName: "CSV",
            icon: { paths: ["M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6z"] },
          },
          {
            key: "example.mindmap/map",
            label: "Mindmap",
            pluginName: "Mindmap",
            icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          },
        ]}
        onSelect={onSelect}
      />
    )
  )
  expect(container.querySelectorAll("select")).toHaveLength(0)
  const buttons = container.querySelectorAll("button")
  expect(buttons).toHaveLength(3)

  // Built-in editor has Code2 svg icon
  const builtinBtn = buttons[0]
  expect(builtinBtn.textContent).toContain("Built-in editor")
  expect(builtinBtn.querySelector("svg")).not.toBeNull()

  // CSV has custom path svg icon
  const csvBtn = buttons[1]
  expect(csvBtn.textContent).toContain("CSV")
  expect(csvBtn.querySelector("svg")).not.toBeNull()

  // Mindmap has img icon
  const mindmapBtn = buttons[2]
  expect(mindmapBtn.textContent).toContain("Mindmap")
  expect(mindmapBtn.querySelector("img")).not.toBeNull()

  expect(container.textContent).not.toContain("Set as default in this Space")
  expect(container.textContent).not.toContain("Reset default")

  await click("Built-in editor")
  expect(onSelect).toHaveBeenCalledWith("builtin")
})

it("omits built-in editor option for markdown files in PluginFileActions", async () => {
  await act(async () =>
    root.render(
      <PluginFileActions
        relativePath="README.md"
        selected="builtin"
        onSelect={() => {}}
      />
    )
  )
  expect(container.textContent).not.toContain("Built-in editor")
  expect(container.textContent).toContain("CSV")
})

it("supports switching between card and list layouts and persists preference", async () => {
  localStorage.clear()
  await act(async () => root.render(<PluginManager spaceAvailable />))
  await click("Installed")

  // Default is card layout
  expect(container.querySelector(".plugin-manager-grid")).not.toBeNull()
  expect(container.querySelector(".plugin-card")).not.toBeNull()

  // Switch to list layout
  const listBtn = container.querySelector(
    'button[aria-label="List view"]'
  ) as HTMLButtonElement
  expect(listBtn).not.toBeNull()
  await act(async () => listBtn.click())

  expect(container.querySelector(".plugin-manager-list")).not.toBeNull()
  expect(container.querySelector(".plugin-manager-grid")).toBeNull()
  expect(localStorage.getItem("eidos:plugin-layout")).toBe("list")

  // Switch back to card layout
  const cardBtn = container.querySelector(
    'button[aria-label="Card view"]'
  ) as HTMLButtonElement
  expect(cardBtn).not.toBeNull()
  await act(async () => cardBtn.click())

  expect(container.querySelector(".plugin-manager-grid")).not.toBeNull()
  expect(localStorage.getItem("eidos:plugin-layout")).toBe("card")
})

it("hides in-page back button in page mode and preserves it in settings mode", async () => {
  // Page mode with selected plugin: no in-page back button
  await act(async () =>
    root.render(
      <PluginManager
        spaceAvailable
        variant="page"
        selectedPluginId="example.csv"
      />
    )
  )
  expect(container.querySelector(".plugin-detail-back")).toBeNull()

  // Settings mode with selected plugin: has in-page back button
  await act(async () =>
    root.render(
      <PluginManager variant="settings" selectedPluginId="example.csv" />
    )
  )
  expect(container.querySelector(".plugin-detail-back")).not.toBeNull()
})

it("calls onSelectPlugin with both id and displayName when a plugin is selected", async () => {
  const onSelectPlugin = vi.fn()
  const onPluginNameChange = vi.fn()
  await act(async () =>
    root.render(
      <PluginManager
        spaceAvailable
        onSelectPlugin={onSelectPlugin}
        onPluginNameChange={onPluginNameChange}
      />
    )
  )
  await click("Installed")
  await click("CSV")
  expect(onSelectPlugin).toHaveBeenCalledWith("example.csv", "CSV")
})

it("offers a new plugin chat beside the guide only when the skill is enabled", async () => {
  const onNewSkill = vi.fn()
  const openExternalUrl = vi.fn()
  let enabled = true
  Object.assign(window.eidosLite, {
    openExternalUrl,
    piSkills: async () => [{ name: "lite:plugin", enabled, description: "" }],
  })
  await act(async () =>
    root.render(<PluginManager spaceAvailable onNewSkill={onNewSkill} />)
  )
  await click("Marketplace")
  await click("Create with Agent")
  expect(onNewSkill).toHaveBeenCalledExactlyOnceWith("lite:plugin")
  expect(openExternalUrl).not.toHaveBeenCalled()
  enabled = false
  await act(async () => {
    window.dispatchEvent(new Event("focus"))
  })
  expect(container.textContent).not.toContain("Create with Agent")
  container
    .querySelector<HTMLAnchorElement>(".plugin-marketplace-create a")!
    .click()
  expect(openExternalUrl).toHaveBeenCalledWith(
    "https://docs.eidos.space/plugins/guide/"
  )
})

it("opens details and installs for a marketplace plugin that is not installed", async () => {
  await act(async () => root.render(<PluginManager />))
  await click("Marketplace")
  const card = container.querySelector(
    '[role="button"].plugin-marketplace-card'
  ) as HTMLElement
  expect(card).not.toBeNull()
  await act(async () => card.click())
  expect(container.querySelector(".plugin-detail-hero")).not.toBeNull()
  expect(container.textContent).toContain("Map")
  expect(container.textContent).toContain("Not installed")
  expect(container.querySelector('[role="tabpanel"]')?.textContent).toContain(
    "eidos-space/eidos-map-plugin"
  )
  await click("Install…")
  expect(install).toHaveBeenCalledWith("eidos.map")
})

it("filters plugins across tabs using search input beside layout toggle", async () => {
  await act(async () =>
    root.render(
      <PluginManager
        spaceAvailable
        builtins={[
          {
            id: "builtin.terminal",
            name: "Terminal",
            enabled: true,
            details: <div>Terminal details</div>,
          },
        ]}
      />
    )
  )

  const searchInput = container.querySelector(
    'input[type="search"]'
  ) as HTMLInputElement
  expect(searchInput).not.toBeNull()

  // Switch to Installed tab
  await click("Installed")
  expect(container.textContent).toContain("CSV")
  expect(container.textContent).toContain("Terminal")

  const changeSearch = async (val: string) => {
    await act(async () => {
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )
      descriptor?.set?.call(searchInput, val)
      searchInput.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }

  // Search for "Terminal"
  await changeSearch("terminal")
  expect(container.textContent).toContain("Terminal")
  expect(container.textContent).not.toContain("CSV")

  // Search for nonexistent term shows empty state with Clear search
  await changeSearch("nonexistent-query")
  expect(container.textContent).toContain("No plugins found")
  await click("Clear search")
  expect(searchInput.value).toBe("")
  expect(container.textContent).toContain("CSV")
  expect(container.textContent).toContain("Terminal")

  // Search applies to Marketplace tab as well
  await changeSearch("map")
  await click("Marketplace")
  expect(container.textContent).toContain("Map view")

  await changeSearch("unknown-plugin")
  expect(container.textContent).toContain("No plugins found")
})

it("restores main-process progress and errors after leaving plugin management", async () => {
  let tasks: Record<string, PluginInstallTask> = {}
  let changed: ((value: typeof tasks) => void) | undefined
  Object.assign(window.eidosLite, {
    getPluginInstallTasks: async () => tasks,
    onPluginInstallTasks: (listener: typeof changed) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
  })
  await act(async () =>
    root.render(
      <PluginManager installRequest={{ id: "eidos.map", sequence: 1 }} />
    )
  )
  await click("Install…")
  expect(install).toHaveBeenCalledWith("eidos.map")
  tasks = {
    "eidos.map": { id: "eidos.map", status: "downloading", percent: 45 },
  }
  await act(async () => changed?.(tasks))
  expect(container.textContent).toContain("45%")
  await act(async () => root.unmount())
  root = createRoot(container)
  await act(async () =>
    root.render(
      <PluginManager installRequest={{ id: "eidos.map", sequence: 1 }} />
    )
  )
  expect(container.textContent).toContain("45%")
  expect(install).toHaveBeenCalledTimes(1)
  tasks = {
    "eidos.map": {
      id: "eidos.map",
      status: "failed",
      percent: 0,
      error: "Download failed",
    },
  }
  await act(async () => changed?.(tasks))
  expect(container.textContent).toContain("Download failed")
  await click("Install…")
  expect(install).toHaveBeenCalledTimes(2)
})

it.each(["local", "GitHub"])("reviews a %s package", async (source) => {
  const prepared = vi.fn(async () => true)
  const readme = vi.fn(async () => "# Local documentation")
  const preview = {
    token: "preview-token",
    hash: "local-hash",
    filename: "local.eidos-plugin",
    githubRepository: source === "GitHub" ? "example/plugin" : undefined,
    manifest: {
      apiVersion: 1 as const,
      requires: { pluginApi: "3.0.0" },
      id: "example.local",
      name: "Local plugin",
      version: "1.0.0",
    },
  }
  Object.assign(window.eidosLite, {
    pluginMarketplace: async () => {
      throw new Error("Offline")
    },
    pluginReadme: readme,
    getPluginPackagePreviews: async () => [preview],
    installPreparedPlugin: prepared,
  })
  await act(async () =>
    root.render(
      <PluginManager
        installRequest={{
          id: "example.local",
          sequence: 1,
          package: preview,
        }}
      />
    )
  )
  expect(container.querySelector("h1")?.textContent).toBe("Local plugin")
  expect(container.textContent).toContain("local.eidos-plugin")
  expect(container.textContent).toContain("Local documentation")
  expect(readme).toHaveBeenCalledWith("example.local", "en", "preview-token")
  const installButton = container.querySelector<HTMLButtonElement>(
    ".plugin-detail-actions .plugin-install-btn"
  )!
  expect(installButton.hasAttribute("aria-keyshortcuts")).toBe(false)
  expect(installButton.querySelector("kbd")).toBeNull()
  await act(async () => {
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        cancelable: true,
        ...modifier,
      })
      window.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
  })
  expect(prepared).not.toHaveBeenCalled()
  expect(install).not.toHaveBeenCalled()
  installButton.focus()
  expect(document.activeElement).toBe(installButton)
  await click("Install…")
  expect(prepared).toHaveBeenCalledWith("preview-token")
})

it("keeps multiple local package previews available for individual confirmation", async () => {
  const first = {
    token: "first-token",
    hash: "first-hash",
    filename: "first.eidos-plugin",
    manifest: {
      apiVersion: 1 as const,
      requires: { pluginApi: "3.0.0" },
      id: "example.first",
      name: "First local plugin",
      version: "1.0.0",
    },
  }
  const second = {
    ...first,
    token: "second-token",
    hash: "second-hash",
    filename: "second.eidos-plugin",
    manifest: {
      ...first.manifest,
      id: "example.second",
      name: "Second local plugin",
    },
  }
  const prepared = vi.fn(async () => true)
  Object.assign(window.eidosLite, {
    getPluginPackagePreviews: async () => [first, second],
    installPreparedPlugin: prepared,
  })
  await act(async () =>
    root.render(
      <PluginManager
        variant="settings"
        installRequest={{
          id: second.manifest.id,
          sequence: 2,
          package: second,
        }}
      />
    )
  )
  expect(container.querySelector("select")).toBeNull()
  expect(container.textContent).not.toContain("Local packages awaiting review")
  await click("Plugins")
  await click(
    `${first.manifest.name} v${first.manifest.version} · ${first.filename}`
  )
  expect(container.querySelector("h1")?.textContent).toBe(first.manifest.name)
  expect(prepared).not.toHaveBeenCalled()
  await click("Install…")
  expect(prepared).toHaveBeenCalledWith(first.token)
})

it("leaves a cancelled or failed local update available and removes it after success", async () => {
  const preview = {
    token: "update-token",
    hash: "update-hash",
    filename: "csv-2.eidos-plugin",
    manifest: {
      apiVersion: 1 as const,
      requires: { pluginApi: "3.0.0" },
      id: "example.csv",
      name: "CSV",
      version: "2.0.0",
    },
  }
  let previews = [preview]
  const prepared = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error("Failed to install"))
    .mockImplementationOnce(async () => {
      previews = []
      return true
    })
  Object.assign(window.eidosLite, {
    getPluginPackagePreviews: async () => previews,
    installPreparedPlugin: prepared,
  })
  await act(async () =>
    root.render(
      <PluginManager
        spaceAvailable
        variant="settings"
        installRequest={{
          id: preview.manifest.id,
          sequence: 1,
          package: preview,
        }}
      />
    )
  )
  expect(container.textContent).toContain("Installed: v1.0.0")
  expect(container.textContent).toContain("v2.0.0")
  expect(container.textContent).toContain("Disabled in this Space")
  expect(container.textContent).not.toContain("Not installed")
  await click("Update")
  expect(container.textContent).toContain("csv-2.eidos-plugin")
  await click("Plugins")
  await click(`CSV v2.0.0 · ${preview.filename}`)
  await click("Update")
  expect(container.textContent).toContain("Failed to install")
  await click("Plugins")
  await click(`CSV v2.0.0 · ${preview.filename}`)
  expect(container.textContent).toContain("Failed to install")
  ;[...container.querySelectorAll("button")]
    .find((button) => button.textContent === "Update")
    ?.focus()
  await click("Update")
  expect(container.textContent).not.toContain("csv-2.eidos-plugin")
  expect(container.textContent).not.toContain("Update available: v2.0.0")
  expect(container.textContent).toContain("Enable in this Space")
  expect(document.activeElement).toBe(container.querySelector("h1"))
  await click("Plugins")
  expect(container.textContent).not.toContain(preview.filename)
  expect(document.activeElement?.getAttribute("aria-label")).toBe("CSV")
  await act(async () => root.unmount())
  root = createRoot(container)
  await act(async () =>
    root.render(
      <PluginManager
        spaceAvailable
        installRequest={{
          id: preview.manifest.id,
          sequence: 1,
          package: preview,
        }}
      />
    )
  )
  expect(container.textContent).not.toContain("csv-2.eidos-plugin")
  expect(container.textContent).toContain("Enable in this Space")
})

it("keeps a pending package on the plugin list and out of another plugin's detail", async () => {
  const preview = {
    token: "pending",
    hash: "new",
    filename: "other.eidos-plugin",
    manifest: {
      apiVersion: 1 as const,
      requires: { pluginApi: "3.0.0" },
      id: "example.other",
      name: "Other",
      version: "2.0.0",
    },
  }
  Object.assign(window.eidosLite, {
    getPluginPackagePreviews: async () => [preview],
  })
  await act(async () => root.render(<PluginManager variant="settings" />))
  await click("CSV")
  expect(container.querySelector("select")).toBeNull()
  expect(container.textContent).not.toContain(preview.filename)
  await click("Plugins")
  await click(
    `${preview.manifest.name} v${preview.manifest.version} · ${preview.filename}`
  )
  expect(container.querySelector("h1")?.textContent).toBe("Other")
  await click("Plugins")
  expect(document.activeElement?.getAttribute("aria-label")).toContain(
    preview.filename
  )
})

it("switches between multiple versions of the same local plugin", async () => {
  let tasksChanged:
    | ((tasks: Record<string, PluginInstallTask>) => void)
    | undefined
  const first = {
    token: "one",
    hash: "one",
    filename: "csv-2.eidos-plugin",
    manifest: {
      apiVersion: 1 as const,
      requires: { pluginApi: "3.0.0" },
      id: "example.csv",
      name: "CSV",
      version: "2.0.0",
    },
  }
  const second = {
    ...first,
    token: "two",
    hash: "two",
    filename: "csv-3.eidos-plugin",
    manifest: { ...first.manifest, version: "3.0.0" },
  }
  Object.assign(window.eidosLite, {
    getPluginPackagePreviews: async () => [first, second],
    onPluginInstallTasks: (listener: typeof tasksChanged) => {
      tasksChanged = listener
      return () => {}
    },
    getPluginInstallTasks: async () => ({
      "example.csv": {
        id: "example.csv",
        packageToken: first.token,
        status: "failed",
        percent: 0,
        error: "First package failed",
      },
    }),
  })
  await act(async () =>
    root.render(
      <PluginManager
        variant="settings"
        installRequest={{ id: first.manifest.id, sequence: 1, package: first }}
      />
    )
  )
  expect(container.textContent).toContain("First package failed")
  expect(container.querySelector("select")).toBeNull()
  await click("Plugins")
  await click(
    `${second.manifest.name} v${second.manifest.version} · ${second.filename}`
  )
  expect(container.textContent).toContain("csv-3.eidos-plugin")
  expect(container.textContent).not.toContain("First package failed")
  await act(async () =>
    tasksChanged?.({
      "example.csv": {
        id: "example.csv",
        packageToken: first.token,
        status: "installing",
        percent: 50,
      },
    })
  )
  expect(
    [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Update"
    )?.disabled
  ).toBe(true)
  expect(container.textContent).not.toContain("Installing…")
  expect(container.textContent).toContain("Installed: v1.0.0")
  expect(container.textContent).toContain("v3.0.0")
  await click("Plugins")
  expect(document.activeElement?.getAttribute("aria-label")).toContain(
    second.filename
  )
})

it("preserves restored navigation instead of replaying an earlier external request", async () => {
  const select = vi.fn()
  await act(async () =>
    root.render(
      <PluginManager
        selectedPluginId="example.csv"
        onSelectPlugin={select}
        installRequest={{ id: "eidos.map", sequence: 1 }}
      />
    )
  )
  expect(container.querySelector("h1")?.textContent).toBe("CSV")
  expect(select).not.toHaveBeenCalled()
  expect(install).not.toHaveBeenCalled()
})

it("discloses previewed access without mounting the installed revision's settings", async () => {
  const connection = vi.fn()
  const manifest = {
    apiVersion: 1 as const,
    id: "example.csv",
    name: "CSV",
    version: "1.0.0",
    requires: { pluginApi: "3.7.0" },
  }
  Object.assign(window.eidosLite, { pluginConnection: connection })
  await act(async () =>
    root.render(
      <PluginDetailView
        plugin={{ hash: "installed", enabled: true, manifest }}
        packagePreview={{
          token: "preview",
          hash: "new",
          filename: "csv.eidos-plugin",
          manifest: {
            ...manifest,
            version: "2.0.0",
            connections: {
              api: { title: "API", url: "https://api.example.com" },
            },
          },
        }}
        spaceAvailable
        installSpaceName="My Space"
        onBack={() => {}}
        onInstall={() => {}}
        onToggleEnable={() => {}}
        onUninstall={() => {}}
      />
    )
  )
  expect(container.textContent).not.toContain("Install for Space: My Space")
  expect(
    [...container.querySelectorAll("button")].some(
      (button) => button.textContent === "Settings"
    )
  ).toBe(false)
  await click("Runtime & Security")
  expect(container.textContent).toContain("https://api.example.com")
  expect(connection).not.toHaveBeenCalled()
})

it("renders README markdown in plugin detail view for marketplace plugins", async () => {
  Object.assign(window.eidosLite, {
    pluginReadme: async (id: string) => {
      if (id === "eidos.map")
        return "# Map Plugin\n\nInteractive map view with MapLibre."
      return null
    },
  })

  await act(async () => root.render(<PluginManager />))
  await click("Marketplace")

  // Click Map card to enter Detail view
  const mapCard = container.querySelector(
    ".plugin-marketplace-card"
  ) as HTMLElement
  expect(mapCard).not.toBeNull()
  await act(async () => mapCard.click())

  // Wait for readme to load and render
  await act(async () => {})
  expect(container.querySelector(".plugin-readme-card")).not.toBeNull()
  expect(container.textContent).toContain("Map Plugin")
  expect(container.textContent).toContain("Interactive map view with MapLibre.")
})

it("opens repository link in external browser when clicked", async () => {
  const openExternalUrl = vi.fn(async () => {})
  Object.assign(window.eidosLite, { openExternalUrl })

  await act(async () => root.render(<PluginManager />))
  await click("Marketplace")

  const mapCard = container.querySelector(
    ".plugin-marketplace-card"
  ) as HTMLElement
  expect(mapCard).not.toBeNull()
  await act(async () => mapCard.click())

  const repoLink = Array.from(container.querySelectorAll("a")).find((a) =>
    a.textContent?.includes("Repository")
  ) as HTMLAnchorElement
  expect(repoLink).toBeDefined()
  await act(async () => repoLink.click())
  expect(openExternalUrl).toHaveBeenCalledWith(
    "https://github.com/eidos-space/eidos-map-plugin"
  )
})

it("detects plugin updates and shows update actions in marketplace, detail view, and installed tab", async () => {
  const installMarketplace = vi.fn(async () => true)
  Object.assign(window.eidosLite, {
    listPlugins: async () => ({
      space: { plugins: {}, associations: {} },
      plugins: [
        {
          hash: "hash-csv",
          enabled: false,
          manifest: {
            apiVersion: 1,
            requires: { pluginApi: "3.0.0" },
            id: "example.csv",
            name: "CSV",
            version: "1.0.0",
          },
        },
      ],
    }),
    pluginMarketplace: async () => ({
      plugins: [
        {
          id: "example.csv",
          name: "CSV",
          description: "CSV editor",
          repo: "eidos-space/eidos-csv-plugin",
          version: "1.2.0",
          sha256: "xyz",
        },
      ],
      cached: false,
      fetchedAt: new Date().toISOString(),
    }),
    installMarketplacePlugin: installMarketplace,
  })

  await act(async () => root.render(<PluginManager spaceAvailable />))

  // In Installed tab: update badge should show count "1", and "Update all" button should be present
  await click("Installed")
  const updateBadge = container.querySelector(".plugin-tab-update-badge")
  expect(updateBadge).not.toBeNull()
  expect(updateBadge?.textContent).toBe("1")

  const updateAllBtn = container.querySelector(".plugin-update-all-btn")
  expect(updateAllBtn).not.toBeNull()
  expect(updateAllBtn?.textContent).toContain("Update all")
  expect(updateAllBtn?.textContent).toContain("1")

  // Installed card should show "Update available" badge
  expect(
    container.querySelector(".plugin-pill-status.is-update")
  ).not.toBeNull()
  expect(container.textContent).toContain("Update available")

  // Click Update all
  await act(async () => (updateAllBtn as HTMLButtonElement).click())
  expect(installMarketplace).toHaveBeenCalledWith("example.csv")

  // Switch to Marketplace tab
  await click("Marketplace")
  expect(
    container.querySelector(".plugin-pill-status.is-update")
  ).not.toBeNull()
  const updateBtn = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "Update"
  )
  expect(updateBtn).toBeDefined()
  expect((updateBtn as HTMLButtonElement).disabled).toBe(false)

  // Click Update button on card
  await act(async () => (updateBtn as HTMLButtonElement).click())
  expect(installMarketplace).toHaveBeenCalledWith("example.csv")

  // Click card to open detail view
  const card = container.querySelector(
    ".plugin-marketplace-card"
  ) as HTMLElement
  await act(async () => card.click())
  expect(
    container.querySelector(".plugin-status-pill.is-update")
  ).not.toBeNull()
  expect(container.textContent).toContain("Update available: v1.2.0")
})

it("manually switches screenshots and previews the selected image", async () => {
  Object.assign(window.eidosLite, {
    pluginMarketplace: async () => ({
      plugins: [
        {
          id: "example.chart",
          name: "Chart",
          description: "Chart visualization",
          repo: "eidos-space/eidos-chart-plugin",
          version: "1.0.0",
          sha256: "abc",
          screenshots: [
            { path: "screenshots/overview.png", alt: "Chart overview" },
            { path: "screenshots/details.png", alt: "Chart details" },
          ],
        },
      ],
      cached: false,
      fetchedAt: new Date().toISOString(),
    }),
  })

  await act(async () => root.render(<PluginManager spaceAvailable />))

  // Switch to Marketplace tab
  await click("Marketplace")

  // Open detail view
  const card = container.querySelector(
    ".plugin-marketplace-card"
  ) as HTMLElement
  await act(async () => card.click())

  // Screenshot section should be present
  const screenshotSection = container.querySelector(
    ".plugin-screenshots-section"
  )
  expect(screenshotSection).not.toBeNull()

  const img = screenshotSection?.querySelector("img") as HTMLImageElement
  expect(img).not.toBeNull()
  expect(img.src).toBe(
    "https://raw.githubusercontent.com/eidos-space/eidos-chart-plugin/main/screenshots/overview.png"
  )
  expect(img.alt).toBe("Chart overview")
  expect(screenshotSection?.querySelectorAll("img")).toHaveLength(1)
  const next = screenshotSection?.querySelector<HTMLButtonElement>(
    '[aria-label="Next screenshot"]'
  )
  await act(async () => next?.click())
  expect(img.alt).toBe("Chart details")
  expect(screenshotSection?.textContent).toContain("2 / 2")
  await act(async () => next?.click())
  expect(img.alt).toBe("Chart overview")
  await act(async () => {
    next?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true })
    )
  })
  expect(img.alt).toBe("Chart details")
  expect(
    screenshotSection
      ?.querySelector('[data-screenshot-index="1"]')
      ?.getAttribute("aria-pressed")
  ).toBe("true")

  // Click screenshot button to open lightbox
  const btn = screenshotSection?.querySelector(
    ".plugin-screenshot-btn"
  ) as HTMLButtonElement
  await act(async () => btn.click())

  const backdrop = container.querySelector(".plugin-screenshot-backdrop")
  expect(backdrop).not.toBeNull()
  const modalImg = backdrop?.querySelector(
    ".plugin-screenshot-modal-img"
  ) as HTMLImageElement
  expect(modalImg.src).toBe(img.src)

  // Press Escape to close modal
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
  })
  expect(container.querySelector(".plugin-screenshot-backdrop")).toBeNull()
})
