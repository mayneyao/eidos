import { describe, expect, it } from "vitest"
import { gzipSync } from "node:zlib"
import { parseManifest } from "./manifest"
import { decodePackage, decodePackageMetadata, encodePackage } from "./package"
import { parseJson } from "./json"

const manifest = () => ({
  apiVersion: 1,
  id: "local.csv",
  name: "CSV",
  version: "1.0.0",
  views: [
    {
      id: "csv",
      title: "CSV",
      entry: "./main.ts",
      kind: "file",
      capabilities: ["document"],
      access: "write",
    },
  ],
  placements: [{ location: "file/open", view: "csv", extensions: [".csv"] }],
})
describe("manifest and offline envelope", () => {
  it("requires explicit model operations and API 3.22", () => {
    const pkg = {
      ...manifest(),
      requires: { pluginApi: "3.22.0" },
      ai: ["classify", "generateImage"],
    }
    expect(parseManifest(pkg).ai).toEqual(pkg.ai)
    for (const ai of [[], ["chat"], ["classify", "classify"]])
      expect(() => parseManifest({ ...pkg, ai })).toThrow()
    expect(() =>
      parseManifest({ ...pkg, requires: { pluginApi: "3.21.0" } })
    ).toThrow()
  })
  it("requires API 3.23 for ai.transcribe", () => {
    const pkg = {
      ...manifest(),
      requires: { pluginApi: "3.23.0" },
      ai: ["transcribe"],
    }
    expect(parseManifest(pkg).ai).toEqual(["transcribe"])
    expect(() =>
      parseManifest({ ...pkg, requires: { pluginApi: "3.22.0" } })
    ).toThrow("3.23")
  })
  it("requires API 3.25 for ai.translate and rejects translationStatus in manifests", () => {
    const pkg = {
      ...manifest(),
      requires: { pluginApi: "3.25.0" },
      ai: ["translate"],
    }
    expect(parseManifest(pkg).ai).toEqual(["translate"])
    expect(
      parseManifest({
        ...pkg,
        ai: ["classify", "generateImage", "transcribe", "translate"],
      }).ai
    ).toEqual(["classify", "generateImage", "transcribe", "translate"])
    for (const pluginApi of ["3.22.0", "3.24.0", "3.24.9"])
      expect(() => parseManifest({ ...pkg, requires: { pluginApi } })).toThrow(
        "3.25"
      )
    for (const ai of [
      ["translationStatus"],
      ["translate", "translationStatus"],
      ["translate", "translate"],
      ["chat"],
    ])
      expect(() => parseManifest({ ...pkg, ai })).toThrow()
  })
  it("requires API 3.24 and a page view for browser.microphone", () => {
    const pageView = {
      id: "recorder",
      title: "Recorder",
      entry: "./main.ts",
      kind: "page",
    }
    const pkg = {
      apiVersion: 1,
      id: "local.voice",
      name: "Voice",
      version: "1.0.0",
      requires: { pluginApi: "3.24.0" },
      browser: { microphone: true as const },
      views: [pageView],
      placements: [{ location: "navigation", view: "recorder" }],
    }
    expect(parseManifest(pkg).browser?.microphone).toBe(true)
    expect(
      parseManifest({
        ...pkg,
        requires: { pluginApi: "3.24.1" },
        browser: {
          workers: true,
          network: true,
          networkOrigins: ["https://example.com"],
          microphone: true,
        },
        views: [pageView, ...manifest().views],
        placements: [
          { location: "navigation", view: "recorder" },
          ...manifest().placements,
        ],
      }).browser?.microphone
    ).toBe(true)
    expect(
      decodePackage(
        encodePackage(parseManifest(pkg), {
          "./main.ts": "export default function mount() {}",
        })
      ).manifest.browser?.microphone
    ).toBe(true)
    for (const requires of [
      undefined,
      { pluginApi: "2.24.0" },
      { pluginApi: "3.23.0" },
      { pluginApi: "3.23.9" },
    ])
      expect(() => parseManifest({ ...pkg, requires })).toThrow()
    for (const microphone of [false, "true", 1, null, {}])
      expect(() => parseManifest({ ...pkg, browser: { microphone } })).toThrow(
        "Expected microphone: true"
      )
    expect(() =>
      parseManifest({
        ...manifest(),
        requires: { pluginApi: "3.24.0" },
        browser: { microphone: true },
      })
    ).toThrow("page view")
    expect(() =>
      parseManifest({
        apiVersion: 1,
        id: "local.voice",
        name: "Voice",
        version: "1.0.0",
        requires: { pluginApi: "3.24.0" },
        extension: "./ext.ts",
        actions: [{ id: "run", title: "Run", context: "workspace" }],
        browser: { microphone: true },
      })
    ).toThrow("page view")
  })
  it("requires explicit Eidos file permissions and API 3.22", () => {
    const pkg = {
      ...manifest(),
      requires: { pluginApi: "3.22.0" },
      eidosFiles: { read: true, write: true, attachments: true },
    }
    expect(parseManifest(pkg).eidosFiles).toEqual(pkg.eidosFiles)
    expect(
      parseManifest({ ...pkg, eidosFiles: { read: true } }).eidosFiles
    ).toEqual({ read: true })
    for (const value of [
      {},
      { write: true },
      { attachments: true },
      { read: false },
      { read: true, write: false },
      { read: true, extra: true },
      true,
    ])
      expect(() => parseManifest({ ...pkg, eidosFiles: value })).toThrow()
    expect(() =>
      parseManifest({ ...pkg, requires: { pluginApi: "3.21.0" } })
    ).toThrow("3.22")
  })
  it("requires API 3.15 and a page for activity observation", () => {
    const input = {
      ...manifest(),
      requires: { pluginApi: "3.15.0" },
      agent: { observe: true },
      views: [{ id: "home", kind: "page", entry: "./main.ts", title: "Home" }],
      placements: [{ location: "navigation", view: "home" }],
    }
    expect(parseManifest(input).agent?.observe).toBe(true)
    const metrics = { ...input, agent: { observe: true, metrics: true } }
    expect(() => parseManifest(metrics)).toThrow()
    const current = { ...metrics, requires: { pluginApi: "3.16.0" } }
    expect(parseManifest(current).agent?.metrics).toBe(true)
    const titles = {
      ...current,
      requires: { ...current.requires },
      agent: { ...current.agent, sessionTitles: true },
    }
    expect(() => parseManifest(titles)).toThrow()
    titles.requires.pluginApi = "3.21.0"
    expect(parseManifest(titles).agent?.sessionTitles).toBe(true)
    expect(() =>
      parseManifest({
        ...titles,
        agent: { observe: true, sessionTitles: true },
      })
    ).toThrow()
    expect(() =>
      parseManifest({ ...current, agent: { metrics: true } })
    ).toThrow()
    const card = (keys: string[]) => ({
      ...current,
      agent: {
        tools: [
          {
            id: "size",
            entry: "./tool.ts",
            description: "Size",
            ui: {
              title: "Size",
              fields: keys.map((key) => ({ key, label: "Size" })),
            },
          },
        ],
      },
    })
    expect(parseManifest(card(["width"])).agent?.tools?.[0]?.ui?.title).toBe(
      "Size"
    )
    expect(() => parseManifest(card(["width", "width"]))).toThrow()
    const connected = card(["width"])
    const database = { handler: "size", context: true }
    Object.assign(connected.agent, { database })
    expect(() => parseManifest(connected)).toThrow()
    connected.requires = { pluginApi: "3.20.0" }
    expect(parseManifest(connected).agent?.database).toEqual(database)
    database.handler = "unknown"
    expect(() => parseManifest(connected)).toThrow()
    const result = card(["width"])
    Object.assign(result.agent.tools[0]!.ui, { view: "home" })
    expect(() => parseManifest(result)).toThrow()
    result.requires.pluginApi = "3.17.0"
    expect(parseManifest(result).agent?.tools?.[0]?.ui?.view).toBe("home")
    expect(() => parseManifest({ ...result, placements: [] })).toThrow()
    Object.assign(result.agent.tools[0]!.ui, { draft: true })
    expect(() => parseManifest(result)).toThrow()
    result.requires.pluginApi = "3.18.0"
    expect(parseManifest(result).agent?.tools?.[0]?.ui?.draft).toBe(true)
    Object.assign(result.agent.tools[0]!.ui, { view: undefined })
    expect(() => parseManifest(result)).toThrow()
    Object.assign(result.agent.tools[0]!.ui, { view: "unknown" })
    expect(() => parseManifest(result)).toThrow()
    expect(() =>
      parseManifest({ ...card(["width"]), requires: input.requires })
    ).toThrow()
    expect(() =>
      parseManifest({ ...input, requires: { pluginApi: "3.14.0" } })
    ).toThrow()
    expect(() => parseManifest({ ...input, ...manifest() })).toThrow()
  })
  it("binds agent tools to declared modules, supported file types and API 3.14", () => {
    const tool = {
      id: "inspect",
      description: "Inspect header",
      entry: "./tool.ts",
      extensions: [".csv"],
    }
    const input = {
      ...manifest(),
      requires: { pluginApi: "3.14.0" },
      agent: { tools: [tool] },
    }
    const parsed = parseManifest(input)
    expect(parsed.agent?.tools).toEqual([tool])
    expect(() =>
      encodePackage(parsed, {
        "./main.ts": "export default function mount() {}",
      })
    ).toThrow()
    expect(() =>
      parseManifest({ ...input, requires: { pluginApi: "3.13.0" } })
    ).toThrow()
    for (const agent of [
      { tools: [tool, tool] },
      { tools: [{ ...tool, extensions: [".png"] }] },
      { tools: [{ ...tool, entry: "../escape.ts" }] },
      { skills: [{ id: "run", description: "Run", body: "" }] },
      { extension: "./native.ts" },
    ])
      expect(() => parseManifest({ ...input, agent })).toThrow()
  })
  it("reads only declarations from a package for discovery", () => {
    const bytes = encodePackage(parseManifest(manifest()), {
      "./main.ts": "export default function mount() {}",
    })
    expect(decodePackageMetadata(bytes)).toEqual({
      manifest: decodePackage(bytes).manifest,
    })
    expect(() =>
      decodePackageMetadata(gzipSync('{"format":1,"format":1}'))
    ).toThrow("Duplicate")
  })
  it("checks decoded keys per object, skipping escaped strings and nested values", () => {
    const value = [{ a: '{"a":"a"}', b: { a: '\\"' } }, { a: "}" }]
    expect(parseJson(JSON.stringify(value))).toEqual(value)
    expect(() => parseJson('{"x":[{"a":1,"\\u0061" \n :2}]}')).toThrow(
      "Duplicate"
    )
    expect(() => parseJson('{"a":{},"a":false}')).toThrow("Duplicate")
    expect(() => parseJson('{"a":"unterminated}')).toThrow()
  })
  it("requires API 3.12 and bounds native output frame declarations", () => {
    const value = {
      ...manifest(),
      requires: { pluginApi: "3.12.0" },
      sidecar: { command: "pi", maxOutputFrameBytes: 16 * 1024 * 1024 },
    }
    expect(parseManifest(value).sidecar).toEqual(value.sidecar)
    expect(() =>
      parseManifest({ ...value, requires: { pluginApi: "3.11.0" } })
    ).toThrow("3.12")
    for (const maxOutputFrameBytes of [0, -1, 1.5, 16777217, "2097152", null])
      expect(() =>
        parseManifest({
          ...value,
          sidecar: { command: "pi", maxOutputFrameBytes },
        })
      ).toThrow("integer")
    for (const maxOutputFrameBytes of [1, 1048576, 16777216])
      expect(
        parseManifest({
          ...value,
          sidecar: { command: "pi", maxOutputFrameBytes },
        }).sidecar?.maxOutputFrameBytes
      ).toBe(maxOutputFrameBytes)
    expect(
      decodePackage(
        encodePackage(parseManifest(value), {
          "./main.ts": "export default () => {}",
        })
      ).manifest.sidecar
    ).toEqual(value.sidecar)
  })
  it("requires API 3.9 to opt into configurable native launch", () => {
    const value = {
      ...manifest(),
      requires: { pluginApi: "3.9.0" },
      sidecar: { command: "pi", configurable: true },
    }
    expect(parseManifest(value).sidecar?.configurable).toBe(true)
    expect(() =>
      parseManifest({ ...value, requires: { pluginApi: "3.8.0" } })
    ).toThrow("3.9")
    expect(() =>
      parseManifest({
        ...value,
        sidecar: { command: "pi", configurable: "true" },
      })
    ).toThrow()
  })
  it("requires API 3.8 and a fixed executable name for native sidecars", () => {
    const value = {
      ...manifest(),
      requires: { pluginApi: "3.8.0" },
      sidecar: { command: "pi", args: ["--mode", "rpc"] },
    }
    expect(parseManifest(value).sidecar).toEqual(value.sidecar)
    expect(
      decodePackage(
        encodePackage(parseManifest(value), {
          "./main.ts": "export default () => {}",
        })
      ).manifest.sidecar
    ).toEqual(value.sidecar)
    for (const command of [
      "../pi",
      "/bin/pi",
      "pi --mode rpc",
      "pi;other",
      "",
      "-pi",
    ])
      expect(() => parseManifest({ ...value, sidecar: { command } })).toThrow()
    expect(() =>
      parseManifest({ ...value, requires: { pluginApi: "3.7.0" } })
    ).toThrow()
    expect(() =>
      parseManifest({ ...value, sidecar: { command: "pi", env: {} } })
    ).toThrow()
  })
  it("preserves optional plugin descriptions through package round trips", () => {
    const value = { ...manifest(), description: "编辑本地 CSV files." }
    const parsed = parseManifest(value)
    expect(parsed.description).toBe(value.description)
    expect(
      decodePackage(
        encodePackage(parsed, { "./main.ts": "export default () => {}" })
      ).manifest.description
    ).toBe(value.description)
    expect(parseManifest(manifest()).description).toBeUndefined()
    expect(
      parseManifest({ ...value, description: "x".repeat(1024) }).description
    ).toHaveLength(1024)
  })
  it.each([
    null,
    false,
    42,
    {},
    "",
    " ",
    "two\nlines",
    "control\u007f",
    "x".repeat(1025),
  ])("rejects invalid plugin description %j", (description) => {
    expect(() => parseManifest({ ...manifest(), description })).toThrow()
  })
  it("validates page explorer placements and explicit property namespaces", () => {
    const value = {
      ...manifest(),
      views: [{ id: "tree", title: "Tree", entry: "./main.ts", kind: "page" }],
      placements: [{ location: "sidebar/explorer", view: "tree" }],
      workspace: {
        files: { read: true },
        filemeta: { namespaces: ["space.eidos.meta"], write: true },
      },
    }
    expect(parseManifest(value).workspace).toEqual(value.workspace)
    for (const namespaces of [[], ["a", "a"], ["../escape"], ["*"]])
      expect(() =>
        parseManifest({
          ...value,
          workspace: { filemeta: { namespaces } },
        })
      ).toThrow()
    expect(() =>
      parseManifest({ ...value, views: [{ ...value.views[0], kind: "file" }] })
    ).toThrow()
  })
  it("treats an empty capability list as no bound data requirement", () => {
    const value = manifest()
    expect(
      parseManifest({
        ...value,
        views: [{ ...value.views[0], capabilities: [] }],
      }).views?.[0]?.capabilities
    ).toEqual([])
    expect(
      parseManifest({
        ...value,
        views: [{ ...value.views[0], kind: "page", capabilities: [] }],
        placements: [{ location: "navigation", view: "csv" }],
      }).views?.[0]?.kind
    ).toBe("page")
  })
  it("combines Eidos capabilities independently of order and requires a table placement for table access", () => {
    for (const capabilities of [
      ["eidos/schema", "eidos/config", "eidos/table"],
      ["eidos/table", "eidos/config", "eidos/schema"],
    ]) {
      const value = {
        ...manifest(),
        views: [{ ...manifest().views[0], capabilities }],
        placements: [{ location: "table/view", view: "csv" }],
      }
      expect(parseManifest(value).views?.[0]?.capabilities).toEqual(
        capabilities
      )
      expect(() =>
        parseManifest({
          ...value,
          placements: [
            { location: "file/open", view: "csv", extensions: [".eidos"] },
          ],
        })
      ).toThrow()
    }
  })
  it("rejects old View kinds and unavailable capability combinations", () => {
    const value = manifest()
    for (const view of [
      { id: "csv", title: "CSV", entry: "./main.ts", context: "document" },
      { ...value.views[0], kind: "document" },
      { ...value.views[0], kind: "page" },
      { ...value.views[0], capabilities: ["document", "eidos/schema"] },
      { ...value.views[0], capabilities: ["eidos"] },
      { ...value.views[0], capabilities: ["table"] },
      { ...value.views[0], capabilities: ["eidos/table", "eidos/table"] },
      { ...value.views[0], capabilities: ["unknown"] },
    ])
      expect(() => parseManifest({ ...value, views: [view] })).toThrow()
  })
  it("validates explicit workspace files permission", () => {
    const value = { ...manifest(), workspace: { files: true } }
    expect(parseManifest(value).workspace).toEqual({ files: true })
    expect(() =>
      parseManifest({ ...value, workspace: { files: false } })
    ).toThrow()
    expect(
      parseManifest({
        ...value,
        workspace: { files: { read: true } },
      }).workspace
    ).toEqual({ files: { read: true } })
    expect(
      parseManifest({
        ...value,
        workspace: { files: { read: true, write: true } },
      }).workspace
    ).toEqual({ files: { read: true, write: true } })
    expect(() =>
      parseManifest({
        ...value,
        workspace: { files: { read: false, write: false } },
      })
    ).toThrow()
  })
  it("accepts a writable workspace action for Space file operations", () => {
    const value = {
      apiVersion: 1,
      id: "example.journals",
      name: "Journals",
      version: "0.1.0",
      requires: { pluginApi: "1.2.0" },
      extension: "./extension.ts",
      actions: [
        { id: "today", title: "Today", context: "workspace", access: "write" },
      ],
      placements: [{ location: "command-palette", action: "today" }],
    }
    expect(parseManifest(value).actions?.[0]).toMatchObject({
      context: "workspace",
      access: "write",
    })
  })
  it("validates fixed credential endpoints and table context placement", () => {
    const value = {
      ...manifest(),
      extension: "./extension.ts",
      actions: [
        { id: "smart", title: "Smart", context: "table", access: "write" },
      ],
      placements: [{ location: "table/context", action: "smart" }],
      connections: {
        model: { title: "Model", url: "https://api.example.com/v1" },
      },
    }
    expect(parseManifest(value).connections).toEqual(value.connections)
    expect(
      parseManifest({
        ...value,
        connections: {
          model: { ...value.connections.model, configurable: true },
        },
      }).connections?.model?.configurable
    ).toBe(true)
    expect(() =>
      parseManifest({
        ...value,
        connections: {
          model: { ...value.connections.model, configurable: "yes" },
        },
      })
    ).toThrow()
    for (const url of [
      "http://api.example.com",
      "https://user:secret@api.example.com",
      "https://api.example.com?q=key",
      "https://api.example.com/#token",
    ])
      expect(() =>
        parseManifest({
          ...value,
          connections: { model: { title: "Model", url } },
        })
      ).toThrow()
    expect(() =>
      parseManifest({
        ...value,
        actions: [{ id: "smart", title: "Smart", context: "workspace" }],
      })
    ).toThrow()
  })
  it("allows formatter-only plugins and validates provider declarations", () => {
    const value = {
      apiVersion: 1,
      id: "example.format",
      name: "Format",
      version: "1.0.0",
      extension: "./extension.ts",
      formatters: [{ id: "format", title: "Format", extensions: [".md"] }],
    }
    expect(parseManifest(value).formatters).toEqual(value.formatters)
    expect(() => parseManifest({ ...value, extension: undefined })).toThrow()
    expect(() =>
      parseManifest({
        ...value,
        formatters: [...value.formatters, ...value.formatters],
      })
    ).toThrow()
    expect(() =>
      parseManifest({
        ...value,
        formatters: [{ ...value.formatters[0], extensions: [".eidos"] }],
      })
    ).toThrow()
  })
  it("validates optional Linux shortcut overrides", () => {
    const value = {
      ...manifest(),
      extension: "./extension.ts",
      actions: [{ id: "format", title: "Format", context: "document" }],
      placements: [
        {
          location: "keybinding",
          action: "format",
          key: "Alt+Shift+F",
          linux: "Ctrl+Shift+I",
        },
      ],
    }
    expect(parseManifest(value).placements).toEqual(value.placements)
    expect(() =>
      parseManifest({
        ...value,
        placements: [{ ...value.placements[0], linux: 42 }],
      })
    ).toThrow()
  })
  it("supports Eidos file views without granting text editors binary access", () => {
    const value = manifest()
    const file = {
      ...value,
      views: value.views.map((v) => ({
        ...v,
        kind: "file",
        capabilities: ["eidos/schema", "eidos/config"],
      })),
      placements: [
        { location: "file/open", view: "csv", extensions: [".eidos"] },
      ],
    }
    expect(parseManifest(file).views?.[0]?.capabilities).toEqual([
      "eidos/schema",
      "eidos/config",
    ])
    expect(() =>
      parseManifest({
        ...file,
        placements: [
          { location: "file/open", view: "csv", extensions: [".csv"] },
        ],
      })
    ).toThrow()
  })
  it("supports media views with file/open placements for media extensions", () => {
    const value = manifest()
    const media = {
      ...value,
      views: [
        {
          id: "player",
          title: "Player",
          entry: "./main.ts",
          kind: "file",
          access: "read",
        },
      ],
      placements: [
        {
          location: "file/open",
          view: "player",
          extensions: [".mp4", ".webm"],
        },
      ],
    }
    expect(parseManifest(media).views?.[0]?.kind).toBe("file")
    expect(() =>
      parseManifest({
        ...media,
        views: [{ ...media.views[0], access: "invalid" }],
      })
    ).toThrow()
    expect(() =>
      parseManifest({
        ...media,
        placements: [{ location: "navigation", view: "player" }],
      })
    ).toThrow()
  })
  it("supports file views and file actions with file/open placements", () => {
    const value = manifest()
    const filePlugin = {
      ...value,
      extension: "./ext.ts",
      views: [
        {
          id: "viewer",
          title: "Viewer",
          entry: "./main.ts",
          kind: "file",
          access: "write",
        },
      ],
      actions: [
        {
          id: "inspect",
          title: "Inspect",
          context: "file",
          access: "read",
        },
      ],
      placements: [
        {
          location: "file/open",
          view: "viewer",
          extensions: [".mp4", ".pdf", ".eidos", ".custom"],
        },
        {
          location: "file/context",
          action: "inspect",
        },
      ],
    }
    const parsed = parseManifest(filePlugin)
    expect(parsed.views?.[0]?.kind).toBe("file")
    expect(parsed.actions?.[0]?.context).toBe("file")
    expect(parsed.placements?.[0]?.location).toBe("file/open")
  })
  it("round trips a self-contained entry without accepting prototype HTML", () => {
    const m = parseManifest(manifest())
    const bytes = encodePackage(m, {
      "./main.ts": "export default function mount() {}",
    })
    expect(decodePackage(bytes).manifest).toEqual(m)
    expect(() =>
      decodePackage(
        gzipSync(
          JSON.stringify({ format: 1, manifest: m, html: "<script></script>" })
        )
      )
    ).toThrow("envelope")
  })
  it.each([
    { extra: true },
    { apiVersion: 2 },
    { extension: "../host.ts" },
    { version: "01.0.0" },
    { placements: [{ location: "navigation", view: "csv" }] },
    {
      placements: [
        { location: "file/open", view: "csv", extensions: [".eidos"] },
      ],
    },
    { actions: [{ id: "run", title: "Run", context: "workspace" }] },
    {
      resources: {
        folder: {
          kind: "directory",
          title: "Folder",
          include: ["**/*.md"],
          access: ["write"],
        },
      },
    },
    {
      settings: {
        zoom: { type: "number", title: "Zoom", default: 2, maximum: 1 },
      },
    },
  ])("rejects malformed or mismatched declarations %j", (change) => {
    expect(() => parseManifest({ ...manifest(), ...change })).toThrow()
  })
  it("rejects duplicate keys, malformed UTF-8, and undeclared modules", () => {
    expect(() => decodePackage(gzipSync('{"format":1,"format":1}'))).toThrow(
      "Duplicate"
    )
    expect(() => decodePackage(gzipSync(Buffer.from([0xff])))).toThrow()
    expect(() =>
      encodePackage(parseManifest(manifest()), {
        "./other.ts": "export default 1",
      })
    ).toThrow("entries")
  })
  it.each([
    "import 'https://example.com/code.js'",
    "export { x } from './other.js'",
    "export default () => import('https://example.com')",
    "export default () => eval('1')",
    "export default (x: number) => x",
  ])("rejects non-self-contained or non-JS archive code", (code) => {
    expect(() =>
      encodePackage(parseManifest(manifest()), { "./main.ts": code })
    ).toThrow()
  })
})
