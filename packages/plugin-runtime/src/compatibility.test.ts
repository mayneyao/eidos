import { expect, it } from "vitest"
import type { PluginManifest } from "@eidos.space/plugin-sdk"
import {
  checkPluginCompatibility,
  pluginFeatures,
  pluginHostInfo,
  usesWorkerFetch,
} from "./compatibility"
import { decodePackage, encodePackage, parsePackage } from "./package"

const manifest: PluginManifest = {
  apiVersion: 1,
  id: "test.compatibility",
  name: "Compatibility",
  version: "1.0.0",
  views: [
    {
      id: "main",
      title: "Main",
      kind: "file",
      capabilities: ["eidos/table"],
      entry: "./main.js",
    },
  ],
  placements: [{ location: "table/view", view: "main" }],
}
it("keeps native sidecars Lite-only", () => {
  const plugin = {
    ...manifest,
    requires: { pluginApi: "3.8.0" },
    sidecar: { command: "pi" },
  }
  expect(checkPluginCompatibility(plugin, "eidos-lite").compatible).toBe(true)
  expect(
    checkPluginCompatibility(plugin, "eidos-cli").missingFeatures
  ).toContain("sidecar")
})
it("advertises configurable native output bounds only in Lite API 3.12", () => {
  const plugin = {
    ...manifest,
    requires: { pluginApi: "3.12.0" },
    sidecar: { command: "pi", maxOutputFrameBytes: 16777216 },
  }
  expect(checkPluginCompatibility(plugin, "eidos-lite").compatible).toBe(true)
  expect(pluginHostInfo("eidos-lite").features).toContain(
    "sidecar.outputFrameLimit"
  )
  expect(
    checkPluginCompatibility(plugin, "eidos-cli").missingFeatures
  ).toContain("sidecar.outputFrameLimit")
})
it("opts into Worker fetch in API 3.5 without changing older browser consumers", () => {
  expect(usesWorkerFetch(manifest)).toBe(false)
  expect(
    usesWorkerFetch({ ...manifest, requires: { pluginApi: "3.4.0" } })
  ).toBe(false)
  const current = { ...manifest, requires: { pluginApi: "3.5.0" } }
  expect(usesWorkerFetch(current)).toBe(true)
  expect(checkPluginCompatibility(current, "eidos-lite").compatible).toBe(true)
  expect(checkPluginCompatibility(current, "eidos-cli").compatible).toBe(true)
  expect(
    checkPluginCompatibility(
      { ...current, browser: { networkOrigins: ["https://example.com"] } },
      "eidos-cli"
    ).missingFeatures
  ).toContain("network.public")
})
it("limits explorer replacement and native properties to Lite", () => {
  const plugin: PluginManifest = {
    ...manifest,
    requires: { pluginApi: "3.1.0" },
    workspace: { filemeta: { namespaces: ["space.eidos.meta"] } },
    views: [{ id: "tree", title: "Tree", kind: "page", entry: "./main.js" }],
    placements: [{ location: "sidebar/explorer", view: "tree" }],
  }
  expect(checkPluginCompatibility(plugin, "eidos-lite").compatible).toBe(true)
  expect(checkPluginCompatibility(plugin, "eidos-cli").missingFeatures).toEqual(
    expect.arrayContaining(["filemeta", "sidebar.explorer"])
  )
})
it("checks every composed Eidos capability for each host", () => {
  const plugin: PluginManifest = {
    ...manifest,
    requires: { pluginApi: "3.0.0" },
    views: [
      {
        ...manifest.views![0]!,
        capabilities: ["eidos/config", "eidos/table", "eidos/schema"],
      },
    ],
  }
  expect(checkPluginCompatibility(plugin, "eidos-lite").compatible).toBe(true)
  expect(checkPluginCompatibility(plugin, "eidos-cli")).toMatchObject({
    compatible: false,
    missingFeatures: ["data.eidos/config", "data.eidos/schema"],
  })
})
it("checks minimum API independently of SDK and plugin versions", () => {
  expect(pluginHostInfo("eidos-lite").pluginApiVersion).toBe("3.25.0")
  expect(pluginHostInfo("eidos-lite").features).toContain("ui.openFile.sidebar")
  expect(pluginHostInfo("eidos-cli").features).not.toContain(
    "ui.openFile.sidebar"
  )
  for (const [version, compatible] of [
    ["1.0.0", false],
    ["1.1.0", false],
    ["1.2.0", false],
    ["1.3.0", false],
    ["1.4.0", false],
    ["1.5.0", false],
    ["1.6.0", false],
    ["1.6.1", false],
    ["2.0.0", false],
    ["2.0.1", false],
    ["3.0.0", true],
    ["3.1.0", true],
    ["3.2.0", true],
    ["3.3.0", true],
    ["3.12.0", true],
    ["3.13.0", true],
    ["3.14.0", true],
    ["3.15.0", true],
    ["3.16.0", true],
    ["3.17.0", true],
    ["3.18.0", true],
    ["3.19.0", true],
    ["3.20.0", true],
    ["3.21.0", true],
    ["3.22.0", true],
    ["3.23.0", true],
    ["3.24.0", true],
    ["3.25.0", true],
    ["3.26.0", false],
  ] as const) {
    expect(
      checkPluginCompatibility(
        { ...manifest, requires: { pluginApi: version } },
        "eidos-lite"
      ).compatible
    ).toBe(compatible)
  }
})
it("gates ai.translate to Eidos Lite API 3.25", () => {
  const translatePlugin: PluginManifest = {
    ...manifest,
    requires: { pluginApi: "3.25.0" },
    ai: ["translate"],
  }
  expect(pluginFeatures(translatePlugin)).toContain("ai")
  expect(checkPluginCompatibility(translatePlugin, "eidos-lite")).toMatchObject(
    {
      compatible: true,
      reason: "COMPATIBLE",
      missingFeatures: [],
    }
  )
  expect(
    checkPluginCompatibility(
      { ...translatePlugin, requires: { pluginApi: "3.26.0" } },
      "eidos-lite"
    )
  ).toMatchObject({
    compatible: false,
    reason: "API_VERSION",
  })
  expect(checkPluginCompatibility(translatePlugin, "eidos-cli")).toMatchObject({
    compatible: false,
    reason: "API_VERSION",
  })
  expect(
    checkPluginCompatibility(
      { ...translatePlugin, requires: { pluginApi: "3.7.0" } },
      "eidos-cli"
    )
  ).toMatchObject({
    compatible: false,
    reason: "HOST_FEATURES",
    missingFeatures: ["ai"],
  })
})
it("gates browser.microphone to Eidos Lite API 3.24 while failing closed on other hosts", () => {
  const micPlugin: PluginManifest = {
    apiVersion: 1,
    id: "test.microphone",
    name: "Microphone",
    version: "1.0.0",
    requires: { pluginApi: "3.24.0" },
    browser: { microphone: true },
    views: [{ id: "rec", title: "Recorder", kind: "page", entry: "./main.js" }],
    placements: [{ location: "navigation", view: "rec" }],
  }
  expect(pluginFeatures(micPlugin)).toContain("browser.microphone")
  expect(pluginFeatures(manifest)).not.toContain("browser.microphone")
  expect(pluginHostInfo("eidos-lite").features).toEqual(
    expect.arrayContaining([
      "browser.microphone",
      "browser.workers",
      "browser.network",
      "ai",
      "eidosFiles",
      "ui.openFile.sidebar",
    ])
  )
  expect(pluginHostInfo("eidos-cli").features).not.toContain(
    "browser.microphone"
  )
  expect(checkPluginCompatibility(micPlugin, "eidos-lite")).toMatchObject({
    compatible: true,
    reason: "COMPATIBLE",
    missingFeatures: [],
  })
  expect(checkPluginCompatibility(micPlugin, "eidos-cli")).toMatchObject({
    compatible: false,
    missingFeatures: expect.arrayContaining(["browser.microphone"]),
  })
  expect(
    checkPluginCompatibility(
      {
        ...manifest,
        requires: { pluginApi: "3.7.0" },
        browser: { microphone: true },
      },
      "eidos-cli"
    )
  ).toMatchObject({
    compatible: false,
    reason: "HOST_FEATURES",
    missingFeatures: ["browser.microphone"],
  })
})
it("advertises atomic storage only in Lite and retains the declared feature requirement", () => {
  const atomic: PluginManifest = {
    ...manifest,
    requires: { pluginApi: "3.11.0" },
    storage: { maxBytes: 100, atomic: true },
  }
  expect(checkPluginCompatibility(atomic, "eidos-lite").compatible).toBe(true)
  expect(pluginHostInfo("eidos-lite").features).toContain("storage.atomic")
  expect(
    checkPluginCompatibility(atomic, "eidos-cli").missingFeatures
  ).toContain("storage.atomic")
})
it("accepts standalone themes in Lite and rejects them in CLI Serve", () => {
  const theme: PluginManifest = {
    apiVersion: 1,
    kind: "theme",
    id: "example.theme",
    name: "Theme",
    version: "1.0.0",
    requires: { pluginApi: "1.6.0" },
    theme: { stylesheet: "./theme.css" },
  }
  expect(checkPluginCompatibility(theme, "eidos-lite").compatible).toBe(true)
  const modernTheme = decodePackage(
    encodePackage(
      {
        ...theme,
        requires: { pluginApi: "3.0.0" },
        theme: {
          stylesheet:
            ':root[data-theme="light"] { --theme-surface: #fff; } :root[data-theme="dark"] { --theme-surface: #111; }',
        },
      },
      {}
    )
  )
  expect(
    checkPluginCompatibility(modernTheme.manifest, "eidos-lite").compatible
  ).toBe(true)
  expect(checkPluginCompatibility(theme, "eidos-cli")).toMatchObject({
    compatible: false,
    missingFeatures: ["theme.lite"],
  })
})
it("requires workspace files support for Space file access", () => {
  const plugin: PluginManifest = {
    ...manifest,
    requires: { pluginApi: "3.0.0" },
    workspace: { files: true },
  }
  expect(checkPluginCompatibility(plugin, "eidos-lite")).toMatchObject({
    compatible: true,
  })
  expect(checkPluginCompatibility(plugin, "eidos-cli")).toMatchObject({
    compatible: false,
    missingFeatures: expect.arrayContaining(["workspace.files"]),
  })
})
it("does not mistake generic file support for a table-only host", () => {
  const plugin: PluginManifest = {
    ...manifest,
    requires: { pluginApi: "3.0.0" },
    views: [{ id: "main", title: "Main", kind: "file", entry: "./main.js" }],
    placements: [{ location: "file/open", view: "main", extensions: [".mp4"] }],
  }
  expect(checkPluginCompatibility(plugin, "eidos-lite").compatible).toBe(true)
  expect(checkPluginCompatibility(plugin, "eidos-cli")).toMatchObject({
    compatible: false,
    missingFeatures: ["data.file"],
  })
})
it("rejects undeclared executables and removed resources in Lite", () => {
  expect(checkPluginCompatibility(manifest, "eidos-lite")).toMatchObject({
    compatible: false,
    reason: "API_VERSION",
  })
  expect(() =>
    encodePackage({ ...manifest, resources: {} } as PluginManifest, {
      "./main.js": "export default function() {}",
    })
  ).toThrow("Unknown or missing fields")
})
it("infers host features even for undeclared legacy plugins", () => {
  expect(checkPluginCompatibility(manifest, "eidos-cli").reason).toBe(
    "UNDECLARED"
  )
  const plugin = { ...manifest, extension: "./worker.js" }
  expect(checkPluginCompatibility(plugin, "eidos-cli")).toMatchObject({
    compatible: false,
    missingFeatures: ["extension"],
  })
})
it("uses a new envelope so old hosts cannot silently ignore minimum requirements", () => {
  const plugin = { ...manifest, requires: { pluginApi: "1.0.0" } }
  const modules = { "./main.js": "export default function mount() {}" }
  expect(decodePackage(encodePackage(plugin, modules)).format).toBe(2)
  expect(decodePackage(encodePackage(manifest, modules)).format).toBe(1)
  expect(() => parsePackage({ format: 1, manifest: plugin, modules })).toThrow(
    "format 2"
  )
  expect(() => parsePackage({ format: 2, manifest, modules })).toThrow(
    "minimum plugin API"
  )
})
