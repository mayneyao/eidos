import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type {
  MediaAccessPermissionRequest,
  MessageBoxOptions,
  PermissionCheckHandlerHandlerDetails,
  PermissionRequest,
  Session,
  WebContents,
  WebFrameMain,
} from "electron"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  decodePackage,
  encodePackage,
} from "@eidos.space/plugin-runtime/package"
import type { PluginManifest } from "@eidos.space/plugin-sdk"
import { PLUGIN_CHANNELS } from "../../shared/plugins"
import type { WindowController } from "../window-controller"

type CheckHandler = NonNullable<
  Parameters<Session["setPermissionCheckHandler"]>[0]
>
type RequestHandler = NonNullable<
  Parameters<Session["setPermissionRequestHandler"]>[0]
>

interface MockFrame {
  url: string
  detached: boolean
  parent: MockFrame | null
  frames: MockFrame[]
  visibilityState: string
  frameTreeNodeId: number
  processId: number
  routingId: number
  destroyed: boolean
  isDestroyed(): boolean
}

interface MockWebContents {
  id: number
  url: string
  destroyed: boolean
  mainFrame: MockFrame
  once: ReturnType<typeof vi.fn>
  send: ReturnType<typeof vi.fn>
  isDestroyed(): boolean
  getURL(): string
}

interface MockWindow {
  webContents: MockWebContents
  destroyed: boolean
  visible: boolean
  minimized: boolean
  focused: boolean
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  isFocused(): boolean
}

const electronMock = vi.hoisted(() => ({
  directory: "",
  isPackaged: false,
  windows: [] as MockWindow[],
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  protocolHandlers: new Map<
    string,
    (request: { url: string }) => Response | Promise<Response>
  >(),
  checkHandler: null as CheckHandler | null,
  requestHandler: null as RequestHandler | null,
  dialogMock:
    vi.fn<
      (
        owner: unknown,
        options: MessageBoxOptions
      ) => Promise<{ response: number }>
    >(),
}))

vi.mock("electron", () => ({
  app: {
    get isPackaged() {
      return electronMock.isPackaged
    },
    getPath: (name?: string) =>
      name === "appData"
        ? `${electronMock.directory}-app-data`
        : electronMock.directory,
    getName: () => "Eidos Lite",
    getLocale: () => "en-US",
    getPreferredSystemLanguages: () => ["en-US"],
    getAppPath: () => electronMock.directory,
  },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      electronMock.handlers.set(channel, handler),
    removeHandler: (channel: string) => electronMock.handlers.delete(channel),
  },
  protocol: {
    handle: (
      scheme: string,
      handler: (request: { url: string }) => Response | Promise<Response>
    ) => electronMock.protocolHandlers.set(scheme, handler),
    unhandle: (scheme: string) => electronMock.protocolHandlers.delete(scheme),
  },
  session: {
    defaultSession: {
      setPermissionCheckHandler: (handler: CheckHandler | null) => {
        electronMock.checkHandler = handler
      },
      setPermissionRequestHandler: (handler: RequestHandler | null) => {
        electronMock.requestHandler = handler
      },
    },
  },
  BrowserWindow: {
    getAllWindows: () => electronMock.windows,
    fromWebContents: (wc: { id: number }) =>
      electronMock.windows.find((w) => w.webContents.id === wc.id) ?? null,
  },
  dialog: {
    showMessageBox: (owner: unknown, options: MessageBoxOptions) =>
      electronMock.dialogMock(owner, options),
  },
}))

vi.mock("./plugin-decoder", () => ({
  PluginDecoder: class {
    decode(bytes: Uint8Array) {
      return Promise.resolve(decodePackage(bytes))
    }
    close() {}
  },
}))

import {
  installPluginSessionPermissions,
  parsePluginInstanceUrl,
  shouldAllowPluginFrameNavigation,
} from "./plugin-permissions"
import { PluginService, type PluginDocumentSession } from "./plugin-service"
import { PluginStore } from "./plugin-store"
import { registerPluginIpc } from "./plugin-ipc"

let nextFrameNodeId = 10

function createMockWindow(
  id: number,
  url: string,
  opts: Partial<{
    visible: boolean
    minimized: boolean
    focused: boolean
    destroyed: boolean
  }> = {}
): MockWindow {
  const mainFrame: MockFrame = {
    url,
    detached: false,
    parent: null,
    frames: [],
    visibilityState: "visible",
    frameTreeNodeId: nextFrameNodeId++,
    processId: 100 + id,
    routingId: 1,
    destroyed: false,
    isDestroyed() {
      return this.destroyed
    },
  }
  const webContents: MockWebContents = {
    id,
    url,
    destroyed: opts.destroyed ?? false,
    mainFrame,
    once: vi.fn(),
    send: vi.fn(),
    isDestroyed() {
      return this.destroyed
    },
    getURL() {
      return this.url
    },
  }
  return {
    webContents,
    destroyed: opts.destroyed ?? false,
    visible: opts.visible ?? true,
    minimized: opts.minimized ?? false,
    focused: opts.focused ?? true,
    isDestroyed() {
      return this.destroyed
    },
    isVisible() {
      return this.visible
    },
    isMinimized() {
      return this.minimized
    },
    isFocused() {
      return this.focused
    },
  }
}

function attachDirectChildFrame(
  window: MockWindow,
  url: string,
  opts: Partial<{
    detached: boolean
    visibilityState: string
    destroyed: boolean
    nested: boolean
  }> = {}
): MockFrame {
  const frame: MockFrame = {
    url,
    detached: opts.detached ?? false,
    parent: opts.nested ? ({} as MockFrame) : window.webContents.mainFrame,
    frames: [],
    visibilityState: opts.visibilityState ?? "visible",
    frameTreeNodeId: nextFrameNodeId++,
    processId: window.webContents.mainFrame.processId,
    routingId: nextFrameNodeId,
    destroyed: opts.destroyed ?? false,
    isDestroyed() {
      return this.destroyed
    },
  }
  if (!opts.nested) {
    window.webContents.mainFrame.frames.push(frame)
  } else {
    const intermediate: MockFrame = {
      url: "about:blank",
      detached: false,
      parent: window.webContents.mainFrame,
      frames: [frame],
      visibilityState: "visible",
      frameTreeNodeId: nextFrameNodeId++,
      processId: window.webContents.mainFrame.processId,
      routingId: nextFrameNodeId,
      destroyed: false,
      isDestroyed() {
        return this.destroyed
      },
    }
    frame.parent = intermediate
    window.webContents.mainFrame.frames.push(intermediate)
  }
  return frame
}

function makeSpaceSession(
  id: string,
  name: string,
  root: string
): PluginDocumentSession & {
  canonical: { id: string; name: string; root: string }
} {
  return {
    canonical: { id, name, root },
    previewTextFile: async (relativePath) => ({
      type: "text",
      relativePath,
      content: "hello",
      encoding: "utf-8",
      bom: false,
      revision: "rev-1",
      size: 5,
      modifiedAtMs: 0,
      truncated: false,
    }),
    saveTextFile: async () => ({
      status: "saved",
      file: {
        type: "text",
        relativePath: "note.txt",
        content: "hello",
        encoding: "utf-8",
        bom: false,
        revision: "rev-2",
        size: 5,
        modifiedAtMs: 0,
        truncated: false,
      },
    }),
  }
}

function invokePermissionRequest(
  handler: RequestHandler,
  wc: MockWebContents,
  permission: Parameters<RequestHandler>[1],
  details: Parameters<RequestHandler>[3]
): Promise<boolean> {
  return new Promise((resolve) => {
    handler(wc as unknown as WebContents, permission, resolve, details)
  })
}

function makePluginPackage(
  id: string,
  overrides: Partial<PluginManifest> = {},
  modules: Record<string, string> = {}
): Uint8Array {
  const manifest: PluginManifest = {
    apiVersion: 1,
    id,
    name: "Mic Studio",
    version: "1.0.0",
    requires: { pluginApi: "3.24.0" },
    browser: { microphone: true },
    views: [
      { id: "recorder", title: "Recorder", kind: "page", entry: "./page.js" },
      {
        id: "editor",
        title: "Editor",
        kind: "file",
        capabilities: ["document"],
        entry: "./file.js",
      },
      {
        id: "board",
        title: "Board",
        kind: "file",
        capabilities: ["eidos/table"],
        entry: "./table.js",
      },
    ],
    placements: [
      { location: "navigation", view: "recorder" },
      { location: "sidebar/explorer", view: "recorder" },
      { location: "file/open", view: "editor", extensions: [".txt"] },
    ],
    extension: "./ext.js",
    actions: [{ id: "act", title: "Act", context: "workspace" }],
    agent: {
      tools: [
        {
          id: "summarize",
          description: "Summarize",
          entry: "./tool.js",
          ui: {
            title: "Summary",
            fields: [{ key: "summary", label: "Summary" }],
            view: "recorder",
          },
        },
      ],
    },
    ...overrides,
  }
  return encodePackage(manifest, {
    "./page.js": "export default function mount() {}",
    "./file.js": "export default function mount() {}",
    "./table.js": "export default function mount() {}",
    "./ext.js": "export default function activate() {}",
    "./tool.js": "export default async function run() { return {} }",
    ...modules,
  })
}

let tempDir: string
let distIndexUrl: string

beforeEach(async () => {
  tempDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "eidos-plugin-perms-"))
  )
  electronMock.directory = tempDir
  electronMock.isPackaged = false
  electronMock.windows = []
  electronMock.handlers.clear()
  electronMock.protocolHandlers.clear()
  electronMock.checkHandler = null
  electronMock.requestHandler = null
  electronMock.dialogMock.mockReset()
  electronMock.dialogMock.mockResolvedValue({ response: 1 })
  distIndexUrl = pathToFileURL(path.join(tempDir, "dist", "index.html")).href
  vi.unstubAllEnvs()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(tempDir, { recursive: true, force: true })
})

describe("parsePluginInstanceUrl", () => {
  it("accepts only exact eidos-plugin://UUID/index.html URLs", () => {
    const uuid = "123e4567-e89b-42d3-a456-426614174000"
    expect(parsePluginInstanceUrl(`eidos-plugin://${uuid}/index.html`)).toEqual(
      {
        url: `eidos-plugin://${uuid}/index.html`,
        resource: uuid,
        origin: `eidos-plugin://${uuid}`,
      }
    )
    expect(
      parsePluginInstanceUrl("eidos-plugin://file-hooks/index.html")
    ).toBeNull()
    expect(
      parsePluginInstanceUrl(`eidos-plugin://${uuid}/index.html?foo=1`)
    ).toBeNull()
    expect(
      parsePluginInstanceUrl(`eidos-plugin://${uuid}/index.html#hash`)
    ).toBeNull()
    expect(
      parsePluginInstanceUrl(`eidos-plugin://${uuid}/other.html`)
    ).toBeNull()
    expect(parsePluginInstanceUrl("http://localhost:5179/")).toBeNull()
    expect(parsePluginInstanceUrl("file:///tmp/index.html")).toBeNull()
    expect(parsePluginInstanceUrl("about:blank")).toBeNull()
  })
})

describe("shouldAllowPluginFrameNavigation", () => {
  it("allows only initial direct-child loads of exact owned plugin UUID URLs", () => {
    const win = createMockWindow(1, distIndexUrl)
    const uuid = "123e4567-e89b-42d3-a456-426614174000"
    const url = `eidos-plugin://${uuid}/index.html`
    const otherUrl =
      "eidos-plugin://123e4567-e89b-42d3-a456-426614174001/index.html"
    const canLoad = (owner: number, candidate: string) =>
      owner === 1 && candidate === url

    const initialDirectFrame = {
      url: "about:blank",
      parent: win.webContents.mainFrame,
    } as unknown as WebFrameMain

    // Allowed: initial load of owned exact UUID in direct child frame.
    expect(
      shouldAllowPluginFrameNavigation(
        win.webContents.mainFrame as unknown as WebFrameMain,
        { isMainFrame: false, url, frame: initialDirectFrame },
        1,
        canLoad
      )
    ).toBe(true)

    // Blocked: different owner window.
    expect(
      shouldAllowPluginFrameNavigation(
        win.webContents.mainFrame as unknown as WebFrameMain,
        { isMainFrame: false, url, frame: initialDirectFrame },
        2,
        canLoad
      )
    ).toBe(false)

    // Blocked: unowned / another instance UUID.
    expect(
      shouldAllowPluginFrameNavigation(
        win.webContents.mainFrame as unknown as WebFrameMain,
        { isMainFrame: false, url: otherUrl, frame: initialDirectFrame },
        1,
        canLoad
      )
    ).toBe(false)

    // Blocked: non-initial navigation (already loaded plugin URL trying to navigate/reload).
    const loadedDirectFrame = {
      url,
      parent: win.webContents.mainFrame,
    } as unknown as WebFrameMain
    expect(
      shouldAllowPluginFrameNavigation(
        win.webContents.mainFrame as unknown as WebFrameMain,
        { isMainFrame: false, url, frame: loadedDirectFrame },
        1,
        canLoad
      )
    ).toBe(false)

    // Blocked: nested subframe (parent !== mainFrame).
    const nestedFrame = {
      url: "about:blank",
      parent: loadedDirectFrame,
    } as unknown as WebFrameMain
    expect(
      shouldAllowPluginFrameNavigation(
        win.webContents.mainFrame as unknown as WebFrameMain,
        { isMainFrame: false, url, frame: nestedFrame },
        1,
        canLoad
      )
    ).toBe(false)

    // Blocked: non-UUID or external URLs.
    for (const badUrl of [
      "eidos-plugin://file-hooks/index.html",
      `${url}?x=1`,
      `${url}#frag`,
      "https://example.com/",
      distIndexUrl,
    ]) {
      expect(
        shouldAllowPluginFrameNavigation(
          win.webContents.mainFrame as unknown as WebFrameMain,
          { isMainFrame: false, url: badUrl, frame: initialDirectFrame },
          1
        )
      ).toBe(false)
    }

    // Blocked: throwing/disposed frame getter.
    const disposedFrame = {
      get url() {
        throw new Error("Frame disposed")
      },
    } as unknown as WebFrameMain
    expect(
      shouldAllowPluginFrameNavigation(
        win.webContents.mainFrame as unknown as WebFrameMain,
        { isMainFrame: false, url, frame: disposedFrame },
        1,
        canLoad
      )
    ).toBe(false)
  })
})

describe("PluginService microphone eligibility & sandboxCsp", () => {
  it("grants microphone eligibility and allow-same-origin CSP ONLY to approved top standalone pages declaring browser.microphone: true", async () => {
    const store = new PluginStore(path.join(tempDir, "plugins"))
    const hash = await store.install(
      makePluginPackage("example.mic"),
      "space-a"
    )
    const spaceA = makeSpaceSession(
      "space-a",
      "Space A",
      path.join(tempDir, "a")
    )
    const activeSpaces = new Map<number, string>([[1, "space-a"]])
    const service = new PluginService(
      store,
      () => {},
      undefined,
      undefined,
      (owner, space) => activeSpaces.get(owner) === space
    )

    // Without hash approval (agentApproval), standalone page is NOT eligible.
    const unapproved = await service.openPage(1, spaceA, "example.mic/recorder")
    expect(unapproved.instance!.microphone).toBeUndefined()
    expect(service.csp(unapproved.instance!.url)).not.toContain(
      "allow-same-origin"
    )
    expect(service.allowsMicrophoneUrl(unapproved.instance!.url)).toBe(false)
    expect(
      await service.authorizeMicrophoneAccess(
        1,
        unapproved.instance!.url,
        "space-a"
      )
    ).toBeNull()

    // Approve exact hash for space-a.
    await store.approveExecution(
      "example.mic",
      "space-a",
      hash,
      "agentApproval"
    )

    // Eligible top standalone page!
    const eligible = await service.openPage(1, spaceA, "example.mic/recorder")
    expect(eligible.instance!.microphone).toBe(true)
    expect(service.csp(eligible.instance!.url)).toContain(
      "sandbox allow-scripts allow-same-origin"
    )
    expect(service.allowsMicrophoneUrl(eligible.instance!.url)).toBe(true)
    expect(service.ownsResourceUrl(1, eligible.instance!.url)).toBe(true)
    expect(service.ownsResourceUrl(2, eligible.instance!.url)).toBe(false)
    const auth = await service.authorizeMicrophoneAccess(
      1,
      eligible.instance!.url,
      "space-a"
    )
    expect(auth).toMatchObject({
      ticket: eligible.instance!.ticket,
      pluginId: "example.mic",
      pluginName: "Mic Studio",
      hash,
      spaceId: "space-a",
    })
    // Wrong owner WC or wrong active Space must fail closed.
    expect(
      await service.authorizeMicrophoneAccess(
        2,
        eligible.instance!.url,
        "space-a"
      )
    ).toBeNull()
    expect(
      await service.authorizeMicrophoneAccess(
        1,
        eligible.instance!.url,
        "space-b"
      )
    ).toBeNull()

    // Embedded page -> NOT eligible
    const embedded = await service.openPage(
      1,
      spaceA,
      "example.mic/recorder",
      "",
      undefined,
      undefined,
      true
    )
    expect(embedded.instance!.microphone).toBeUndefined()
    expect(service.csp(embedded.instance!.url)).not.toContain(
      "allow-same-origin"
    )
    expect(
      await service.authorizeMicrophoneAccess(
        1,
        embedded.instance!.url,
        "space-a"
      )
    ).toBeNull()

    // Table view -> NOT eligible
    const table = await service.openPage(1, spaceA, "example.mic/board", "", {
      tableId: "t1",
      viewId: "v1",
    })
    expect(table.instance!.microphone).toBeUndefined()
    expect(service.csp(table.instance!.url)).not.toContain("allow-same-origin")
    expect(
      await service.authorizeMicrophoneAccess(1, table.instance!.url, "space-a")
    ).toBeNull()

    // Explorer view -> NOT eligible
    const explorer = await service.openPage(
      1,
      spaceA,
      "example.mic/recorder",
      "",
      undefined,
      {
        rootDirectory: null,
        activePath: null,
        sort: { by: "name", direction: "ascending" },
      }
    )
    expect(explorer.instance!.microphone).toBeUndefined()
    expect(service.csp(explorer.instance!.url)).not.toContain(
      "allow-same-origin"
    )
    expect(
      await service.authorizeMicrophoneAccess(
        1,
        explorer.instance!.url,
        "space-a"
      )
    ).toBeNull()

    // Result views (both inline and non-inline) -> NOT eligible
    for (const inline of [true, false]) {
      const resultPage = await service.openPage(
        1,
        spaceA,
        "example.mic/recorder",
        "",
        undefined,
        undefined,
        false,
        { hash, tool: "summarize", json: "{}", inline }
      )
      expect(resultPage.instance!.microphone).toBeUndefined()
      expect(service.csp(resultPage.instance!.url)).not.toContain(
        "allow-same-origin"
      )
      expect(
        await service.authorizeMicrophoneAccess(
          1,
          resultPage.instance!.url,
          "space-a"
        )
      ).toBeNull()
    }

    // File view -> NOT eligible
    const fileView = await service.open(
      1,
      spaceA,
      "note.txt",
      "example.mic/editor"
    )
    expect(fileView.instance!.microphone).toBeUndefined()
    expect(service.csp(fileView.instance!.url)).not.toContain(
      "allow-same-origin"
    )
    expect(
      await service.authorizeMicrophoneAccess(
        1,
        fileView.instance!.url,
        "space-a"
      )
    ).toBeNull()

    // Extension -> NOT eligible
    const extension = await service.openExtension(1, spaceA, "example.mic")
    expect(extension.instance!.microphone).toBeUndefined()
    expect(service.csp(extension.instance!.url)).not.toContain(
      "allow-same-origin"
    )
    expect(
      await service.authorizeMicrophoneAccess(
        1,
        extension.instance!.url,
        "space-a"
      )
    ).toBeNull()

    // Plugin without browser.microphone: true -> NOT eligible even when approved
    const noMicHash = await store.install(
      makePluginPackage("example.nomic", { browser: undefined }),
      "space-a"
    )
    await store.approveExecution(
      "example.nomic",
      "space-a",
      noMicHash,
      "agentApproval"
    )
    const noMicPage = await service.openPage(
      1,
      spaceA,
      "example.nomic/recorder"
    )
    expect(noMicPage.instance!.microphone).toBeUndefined()
    expect(service.csp(noMicPage.instance!.url)).not.toContain(
      "allow-same-origin"
    )
    expect(
      await service.authorizeMicrophoneAccess(
        1,
        noMicPage.instance!.url,
        "space-a"
      )
    ).toBeNull()

    service.closeOwner(1)
    service.dispose()
  })
})

describe("Electron session permission check & request policies", () => {
  it("preserves trusted main Agent voice, unrelated permissions, and fails closed on non-audio/display/untrusted frames", async () => {
    const win = createMockWindow(1, distIndexUrl)
    const fileHooksWin = createMockWindow(
      2,
      "eidos-plugin://file-hooks/index.html"
    )
    const untrustedFileWin = createMockWindow(3, "file:///etc/passwd")
    electronMock.windows = [win, fileHooksWin, untrustedFileWin]

    let installedCheck: CheckHandler | null = null
    let installedRequest: RequestHandler | null = null
    const mockSession = {
      setPermissionCheckHandler: (h: CheckHandler | null) => {
        installedCheck = h
      },
      setPermissionRequestHandler: (h: RequestHandler | null) => {
        installedRequest = h
      },
    }
    const confirm = vi.fn(async () => true)
    const uninstall = installPluginSessionPermissions({
      session: mockSession,
      controller: {
        sessionFor: (wc) =>
          wc.id === 1
            ? { canonical: { id: "space-a", name: "Space A" } }
            : undefined,
        isWorkbenchWebContents: (wc) => wc.id === 1,
      },
      authorizeMicrophoneAccess: async () => null,
      confirmMicrophone: confirm,
      rendererDistDir: path.join(tempDir, "dist"),
      isPackaged: true,
    })

    // Attach a live direct-child plugin iframe for fullscreen testing.
    const pluginUrl =
      "eidos-plugin://123e4567-e89b-42d3-a456-426614174000/index.html"
    attachDirectChildFrame(win, pluginUrl)

    // Allowed unrelated permissions preserved strictly for their respective contexts.
    expect(
      installedCheck!(
        win.webContents as unknown as WebContents,
        "fullscreen",
        "eidos-plugin://123e4567-e89b-42d3-a456-426614174000",
        { isMainFrame: false, requestingUrl: pluginUrl }
      )
    ).toBe(true)
    expect(
      installedCheck!(
        win.webContents as unknown as WebContents,
        "clipboard-sanitized-write",
        "file:///",
        { isMainFrame: true, requestingUrl: distIndexUrl }
      )
    ).toBe(true)
    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "fullscreen",
        { isMainFrame: false, requestingUrl: pluginUrl }
      )
    ).toBe(true)
    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "clipboard-sanitized-write",
        { isMainFrame: true, requestingUrl: distIndexUrl }
      )
    ).toBe(true)

    // Non-media permissions are NOT granted broadly: deny geolocation/usb/hid/serial/openExternal/fileSystem/clipboard for plugins & untrusted frames.
    for (const perm of [
      "geolocation",
      "openExternal",
      "fileSystem",
      "pointerLock",
      "midi",
      "clipboard-read",
      "clipboard-sanitized-write",
      "notifications",
    ] as const) {
      expect(
        installedCheck!(
          win.webContents as unknown as WebContents,
          perm,
          "eidos-plugin://123e4567-e89b-42d3-a456-426614174000",
          { isMainFrame: false, requestingUrl: pluginUrl }
        )
      ).toBe(false)
      expect(
        await invokePermissionRequest(
          installedRequest!,
          win.webContents,
          perm,
          { isMainFrame: false, requestingUrl: pluginUrl }
        )
      ).toBe(false)
    }
    for (const perm of ["usb", "hid", "serial"] as const) {
      expect(
        installedCheck!(
          win.webContents as unknown as WebContents,
          perm,
          "eidos-plugin://123e4567-e89b-42d3-a456-426614174000",
          { isMainFrame: false, requestingUrl: pluginUrl }
        )
      ).toBe(false)
      expect(
        installedCheck!(
          win.webContents as unknown as WebContents,
          perm,
          "file:///",
          { isMainFrame: true, requestingUrl: distIndexUrl }
        )
      ).toBe(false)
    }
    for (const perm of [
      "geolocation",
      "openExternal",
      "fileSystem",
      "pointerLock",
      "midi",
    ] as const) {
      expect(
        installedCheck!(
          win.webContents as unknown as WebContents,
          perm,
          "file:///",
          { isMainFrame: true, requestingUrl: distIndexUrl }
        )
      ).toBe(false)
      expect(
        await invokePermissionRequest(
          installedRequest!,
          win.webContents,
          perm,
          { isMainFrame: true, requestingUrl: distIndexUrl }
        )
      ).toBe(false)
    }
    // Untrusted windows (e.g. file-hooks) get NO non-media permissions either.
    expect(
      installedCheck!(
        fileHooksWin.webContents as unknown as WebContents,
        "fullscreen",
        "eidos-plugin://file-hooks",
        {
          isMainFrame: true,
          requestingUrl: "eidos-plugin://file-hooks/index.html",
        }
      )
    ).toBe(false)
    expect(
      await invokePermissionRequest(
        installedRequest!,
        fileHooksWin.webContents,
        "clipboard-sanitized-write",
        {
          isMainFrame: true,
          requestingUrl: "eidos-plugin://file-hooks/index.html",
        }
      )
    ).toBe(false)

    // Display capture ALWAYS denied.
    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "display-capture",
        { isMainFrame: true, requestingUrl: distIndexUrl }
      )
    ).toBe(false)

    // Trusted main Agent voice (audio only) allowed with Electron's real file:/// triple-slash origin without plugin consent prompt.
    expect(
      installedCheck!(
        win.webContents as unknown as WebContents,
        "media",
        "file:///",
        {
          isMainFrame: true,
          mediaType: "audio",
          securityOrigin: "file:///",
          requestingUrl: distIndexUrl,
        }
      )
    ).toBe(true)
    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "media",
        {
          isMainFrame: true,
          requestingUrl: distIndexUrl,
          securityOrigin: "file:///",
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(true)
    expect(confirm).not.toHaveBeenCalled()

    // Fail closed on missing/unknown/video/mixed media types even on trusted main frame.
    const badChecks: PermissionCheckHandlerHandlerDetails[] = [
      { isMainFrame: true, requestingUrl: distIndexUrl },
      { isMainFrame: true, mediaType: "unknown", requestingUrl: distIndexUrl },
      { isMainFrame: true, mediaType: "video", requestingUrl: distIndexUrl },
    ]
    for (const details of badChecks) {
      expect(
        installedCheck!(
          win.webContents as unknown as WebContents,
          "media",
          "file://",
          details
        )
      ).toBe(false)
    }
    const badRequests: Array<PermissionRequest | MediaAccessPermissionRequest> =
      [
        { isMainFrame: true, requestingUrl: distIndexUrl },
        { isMainFrame: true, requestingUrl: distIndexUrl, mediaTypes: [] },
        {
          isMainFrame: true,
          requestingUrl: distIndexUrl,
          mediaTypes: ["video"],
        },
        {
          isMainFrame: true,
          requestingUrl: distIndexUrl,
          mediaTypes: ["audio", "video"],
        },
      ]
    for (const details of badRequests) {
      expect(
        await invokePermissionRequest(
          installedRequest!,
          win.webContents,
          "media",
          details
        )
      ).toBe(false)
    }

    // Hidden file-hooks window and untrusted file URL denied even with isMainFrame: true.
    expect(
      installedCheck!(
        fileHooksWin.webContents as unknown as WebContents,
        "media",
        "eidos-plugin://file-hooks",
        {
          isMainFrame: true,
          mediaType: "audio",
          requestingUrl: "eidos-plugin://file-hooks/index.html",
        }
      )
    ).toBe(false)
    expect(
      await invokePermissionRequest(
        installedRequest!,
        fileHooksWin.webContents,
        "media",
        {
          isMainFrame: true,
          requestingUrl: "eidos-plugin://file-hooks/index.html",
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(false)
    expect(
      await invokePermissionRequest(
        installedRequest!,
        untrustedFileWin.webContents,
        "media",
        {
          isMainFrame: true,
          requestingUrl: "file:///etc/passwd",
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(false)

    // Never trust embedding URL only for a subframe!
    expect(
      installedCheck!(
        win.webContents as unknown as WebContents,
        "media",
        "file://",
        {
          isMainFrame: false,
          mediaType: "audio",
          embeddingOrigin: "file://",
          requestingUrl: distIndexUrl,
        }
      )
    ).toBe(false)
    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "media",
        {
          isMainFrame: false,
          requestingUrl: distIndexUrl,
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(false)

    uninstall()
    expect(installedCheck).toBeNull()
    expect(installedRequest).toBeNull()
  })

  it("supports dev loopback workbench URL normalization for Agent voice while still denying packaged dev URLs", async () => {
    const devWin = createMockWindow(1, "http://localhost:5179/#/space/a")
    electronMock.windows = [devWin]
    let installedRequest: RequestHandler | null = null
    installPluginSessionPermissions({
      session: {
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: (h) => {
          installedRequest = h
        },
      },
      controller: {
        sessionFor: () => ({ canonical: { id: "space-a", name: "Space A" } }),
        isWorkbenchWebContents: () => true,
      },
      authorizeMicrophoneAccess: async () => null,
      devServerUrl: "http://127.0.0.1:5179/",
      rendererDistDir: path.join(tempDir, "dist"),
      isPackaged: false,
    })

    expect(
      await invokePermissionRequest(
        installedRequest!,
        devWin.webContents,
        "media",
        {
          isMainFrame: true,
          requestingUrl: "http://localhost:5179/#/space/a",
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(true)

    // In packaged mode, dev URL must NOT be trusted.
    installPluginSessionPermissions({
      session: {
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: (h) => {
          installedRequest = h
        },
      },
      controller: {
        sessionFor: () => ({ canonical: { id: "space-a", name: "Space A" } }),
        isWorkbenchWebContents: () => true,
      },
      authorizeMicrophoneAccess: async () => null,
      devServerUrl: "http://127.0.0.1:5179/",
      rendererDistDir: path.join(tempDir, "dist"),
      isPackaged: true,
    })
    expect(
      await invokePermissionRequest(
        installedRequest!,
        devWin.webContents,
        "media",
        {
          isMainFrame: true,
          requestingUrl: "http://localhost:5179/#/space/a",
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(false)
  })

  it("enforces per-request native consent, denies background/stale/nested frames, and revalidates after async dialog", async () => {
    const win = createMockWindow(1, distIndexUrl)
    const otherWin = createMockWindow(2, distIndexUrl)
    electronMock.windows = [win, otherWin]

    const spaceA = makeSpaceSession(
      "space-a",
      "Space A",
      path.join(tempDir, "a")
    )
    const spaceB = makeSpaceSession(
      "space-b",
      "Space B",
      path.join(tempDir, "b")
    )
    const activeSessions = new Map<number, PluginDocumentSession>([
      [1, spaceA],
      [2, spaceB],
    ])
    const controller = {
      sessionFor: (wc: WebContents) => activeSessions.get(wc.id),
      requireSession: (wc: WebContents) => {
        const s = activeSessions.get(wc.id)
        if (!s) throw new Error("No Space")
        return s
      },
      isWorkbenchWebContents: (wc: WebContents) => wc.id === 1 || wc.id === 2,
      getPreferences: async () => ({
        language: "en",
        builtInPlugins: { agent: false },
      }),
      onPreferencesChanged: () => () => {},
    } as unknown as WindowController

    const registered = registerPluginIpc(controller, {
      home: tempDir,
      plugins: path.join(tempDir, "plugins"),
      legacyPlugins: null,
      source: "profile",
    })

    try {
      const store = new PluginStore(path.join(tempDir, "plugins"))
      const hash = await store.install(
        makePluginPackage("example.voice"),
        "space-a"
      )
      await store.approveExecution(
        "example.voice",
        "space-a",
        hash,
        "agentApproval"
      )

      const pageHandler = electronMock.handlers.get(PLUGIN_CHANNELS.page)!
      const opened = (await pageHandler(
        { sender: win.webContents, senderFrame: win.webContents.mainFrame },
        "example.voice/recorder"
      )) as { instance: { ticket: string; url: string; microphone?: boolean } }
      expect(opened.instance.microphone).toBe(true)

      // Protocol handler enforces Permissions-Policy and CSP for eligible page vs file-hooks.
      const protocolHandler = electronMock.protocolHandlers.get("eidos-plugin")!
      const pageResponse = await protocolHandler({ url: opened.instance.url })
      expect(pageResponse.status).toBe(200)
      expect(pageResponse.headers.get("content-security-policy")).toContain(
        "sandbox allow-scripts allow-same-origin"
      )
      expect(pageResponse.headers.get("permissions-policy")).toContain(
        "microphone=(self)"
      )
      expect(pageResponse.headers.get("permissions-policy")).toContain(
        "camera=()"
      )
      const hooksResponse = await protocolHandler({
        url: "eidos-plugin://file-hooks/index.html",
      })
      expect(hooksResponse.headers.get("permissions-policy")).toContain(
        "microphone=()"
      )

      // canLoadPluginFrame isolates ownership to owner window only.
      expect(controller.canLoadPluginFrame?.(1, opened.instance.url)).toBe(true)
      expect(controller.canLoadPluginFrame?.(2, opened.instance.url)).toBe(
        false
      )

      // Attach live direct-child iframe.
      const frame = attachDirectChildFrame(win, opened.instance.url)

      // Permission check handler denies plugin subframes (never bypasses per-request consent).
      expect(
        electronMock.checkHandler!(
          win.webContents as unknown as WebContents,
          "media",
          parsePluginInstanceUrl(opened.instance.url)!.origin,
          {
            isMainFrame: false,
            mediaType: "audio",
            requestingUrl: opened.instance.url,
          }
        )
      ).toBe(false)

      // Mismatched or opaque "null" securityOrigin -> denied without dialog.
      for (const badOrigin of [
        "null",
        "http://localhost:5179",
        "eidos-plugin://123e4567-e89b-42d3-a456-426614174001/",
      ]) {
        expect(
          await invokePermissionRequest(
            electronMock.requestHandler!,
            win.webContents,
            "media",
            {
              isMainFrame: false,
              requestingUrl: opened.instance.url,
              securityOrigin: badOrigin,
              mediaTypes: ["audio"],
            } as MediaAccessPermissionRequest
          )
        ).toBe(false)
      }
      expect(electronMock.dialogMock).not.toHaveBeenCalled()

      // Video / mixed / missing mediaTypes -> denied without dialog.
      for (const mediaTypes of [undefined, [], ["video"], ["audio", "video"]]) {
        expect(
          await invokePermissionRequest(
            electronMock.requestHandler!,
            win.webContents,
            "media",
            {
              isMainFrame: false,
              requestingUrl: opened.instance.url,
              ...(mediaTypes !== undefined ? { mediaTypes } : {}),
            } as MediaAccessPermissionRequest
          )
        ).toBe(false)
      }
      expect(electronMock.dialogMock).not.toHaveBeenCalled()

      // Background / hidden / minimized / unfocused window -> denied without dialog.
      win.focused = false
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      win.focused = true
      win.visible = false
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      win.visible = true
      win.minimized = true
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      win.minimized = false
      expect(electronMock.dialogMock).not.toHaveBeenCalled()

      // Hidden frame visibilityState -> denied without dialog.
      frame.visibilityState = "hidden"
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      frame.visibilityState = "visible"
      expect(electronMock.dialogMock).not.toHaveBeenCalled()

      // Wrong owner WC (Window 2 trying to use Window 1's plugin URL) -> denied.
      attachDirectChildFrame(otherWin, opened.instance.url)
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          otherWin.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(electronMock.dialogMock).not.toHaveBeenCalled()

      // User cancels consent dialog naming plugin -> denied.
      electronMock.dialogMock.mockResolvedValueOnce({ response: 0 })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(electronMock.dialogMock).toHaveBeenCalledTimes(1)
      const promptOptions = electronMock.dialogMock.mock.calls[0]![1]
      expect(promptOptions.message).toContain("Mic Studio")
      expect(promptOptions.detail).toContain("example.voice")
      expect(promptOptions.detail).toContain("Space A")

      // User accepts consent dialog -> granted!
      electronMock.dialogMock.mockResolvedValueOnce({ response: 1 })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(true)
      expect(electronMock.dialogMock).toHaveBeenCalledTimes(2)

      // Per-request consent is NOT cached: a second request prompts again!
      electronMock.dialogMock.mockResolvedValueOnce({ response: 0 })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(electronMock.dialogMock).toHaveBeenCalledTimes(3)

      // Post-async revalidation: stale frame (detached during dialog) -> denied!
      electronMock.dialogMock.mockImplementationOnce(async () => {
        frame.detached = true
        return { response: 1 }
      })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      frame.detached = false

      // Post-async revalidation: concurrent duplicate request rejected while dialog is pending.
      let resolveDialog!: (v: { response: number }) => void
      electronMock.dialogMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveDialog = resolve
          })
      )
      const firstPromise = invokePermissionRequest(
        electronMock.requestHandler!,
        win.webContents,
        "media",
        {
          isMainFrame: false,
          requestingUrl: opened.instance.url,
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
      await vi.waitFor(() =>
        expect(electronMock.dialogMock).toHaveBeenCalledTimes(5)
      )
      const concurrentResult = await invokePermissionRequest(
        electronMock.requestHandler!,
        win.webContents,
        "media",
        {
          isMainFrame: false,
          requestingUrl: opened.instance.url,
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
      expect(concurrentResult).toBe(false)
      // Space switches while dialog is open -> post-async revalidation denies!
      activeSessions.set(1, spaceB)
      resolveDialog({ response: 1 })
      expect(await firstPromise).toBe(false)
      activeSessions.set(1, spaceA)

      // Host revoke coordination: disabling plugin aborts in-flight dialog, emits host.closed to destroy iframe, and blocks subsequent loads/requests!
      let capturedSignal: AbortSignal | undefined
      electronMock.dialogMock.mockImplementationOnce(async (_owner, opts) => {
        capturedSignal = opts.signal
        // Disable plugin in Space A while dialog is open
        const enableHandler = electronMock.handlers.get(PLUGIN_CHANNELS.enable)!
        await enableHandler(
          { sender: win.webContents, senderFrame: win.webContents.mainFrame },
          "example.voice",
          false
        )
        return { response: 1 }
      })
      const revokedResult = await invokePermissionRequest(
        electronMock.requestHandler!,
        win.webContents,
        "media",
        {
          isMainFrame: false,
          requestingUrl: opened.instance.url,
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
      expect(revokedResult).toBe(false)
      expect(capturedSignal?.aborted).toBe(true)
      expect(win.webContents.send).toHaveBeenCalledWith(PLUGIN_CHANNELS.event, {
        ticket: opened.instance.ticket,
        event: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          observation: "host.closed",
          value: null,
        },
      })
      expect(controller.canLoadPluginFrame?.(1, opened.instance.url)).toBe(
        false
      )
      const closedResponse = await protocolHandler({ url: opened.instance.url })
      expect(closedResponse.status).toBe(404)
      expect(closedResponse.headers.get("permissions-policy")).toContain(
        "microphone=()"
      )
    } finally {
      registered.close()
    }
  })

  it("denies nested subframes that are not direct children of mainFrame", async () => {
    const win = createMockWindow(1, distIndexUrl)
    electronMock.windows = [win]
    const uuid = "123e4567-e89b-42d3-a456-426614174000"
    const url = `eidos-plugin://${uuid}/index.html`
    attachDirectChildFrame(win, url, { nested: true })

    let installedRequest: RequestHandler | null = null
    const confirm = vi.fn(async () => true)
    installPluginSessionPermissions({
      session: {
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: (h) => {
          installedRequest = h
        },
      },
      controller: {
        sessionFor: () => ({ canonical: { id: "space-a", name: "Space A" } }),
        isWorkbenchWebContents: () => true,
      },
      authorizeMicrophoneAccess: async () => ({
        ticket: "t1",
        pluginId: "example.voice",
        pluginName: "Voice",
        hash: "a".repeat(64),
        spaceId: "space-a",
        signal: new AbortController().signal,
      }),
      confirmMicrophone: confirm,
      rendererDistDir: path.join(tempDir, "dist"),
      isPackaged: true,
    })

    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "media",
        {
          isMainFrame: false,
          requestingUrl: url,
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  it("supports explicit Allow and remember in this Space, keeps all checks each time, remembers only after final validation, and wires revokeMicrophone IPC", async () => {
    const win = createMockWindow(1, distIndexUrl)
    const otherWin = createMockWindow(2, distIndexUrl)
    electronMock.windows = [win, otherWin]

    const spaceA = makeSpaceSession(
      "space-a",
      "Space A",
      path.join(tempDir, "a")
    )
    const spaceB = makeSpaceSession(
      "space-b",
      "Space B",
      path.join(tempDir, "b")
    )
    const activeSessions = new Map<number, PluginDocumentSession>([
      [1, spaceA],
      [2, spaceB],
    ])
    const controller = {
      sessionFor: (wc: WebContents) => activeSessions.get(wc.id),
      requireSession: (wc: WebContents) => {
        const s = activeSessions.get(wc.id)
        if (!s) throw new Error("No Space")
        return s
      },
      isWorkbenchWebContents: (wc: WebContents) => wc.id === 1 || wc.id === 2,
      getPreferences: async () => ({
        language: "en",
        builtInPlugins: { agent: false },
      }),
      onPreferencesChanged: () => () => {},
    } as unknown as WindowController

    const registered = registerPluginIpc(controller, {
      home: tempDir,
      plugins: path.join(tempDir, "plugins"),
      legacyPlugins: null,
      source: "profile",
    })

    try {
      const store = new PluginStore(path.join(tempDir, "plugins"))
      const hash = await store.install(
        makePluginPackage("example.remember"),
        "space-a"
      )
      await store.approveExecution(
        "example.remember",
        "space-a",
        hash,
        "agentApproval"
      )
      await store.enable("example.remember", true, "space-b", hash)
      await store.approveExecution(
        "example.remember",
        "space-b",
        hash,
        "agentApproval"
      )

      // No automatic upgrade: agentApproval alone does not remember microphoneApproval.
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(false)

      const pageHandler = electronMock.handlers.get(PLUGIN_CHANNELS.page)!
      const revokeMicHandler = electronMock.handlers.get(
        PLUGIN_CHANNELS.revokeMicrophone
      )!
      const protocolHandler = electronMock.protocolHandlers.get("eidos-plugin")!

      const opened = (await pageHandler(
        { sender: win.webContents, senderFrame: win.webContents.mainFrame },
        "example.remember/recorder"
      )) as { instance: { ticket: string; url: string; microphone?: boolean } }
      expect(opened.instance.microphone).toBe(true)
      const frame = attachDirectChildFrame(win, opened.instance.url)

      // If final validation fails after dialog returns "remember" (button 2), do NOT persist.
      electronMock.dialogMock.mockImplementationOnce(async (_owner, opts) => {
        expect(opts.buttons).toEqual([
          "Cancel",
          "Allow once",
          "Allow and remember in this Space",
        ])
        expect(opts.defaultId).toBe(0)
        expect(opts.cancelId).toBe(0)
        expect(opts.detail).toBe(
          "Audio only in Space A. Remembering applies to this plugin version until you revoke access or disable the plugin.\n\nexample.remember"
        )
        frame.detached = true
        return { response: 2 }
      })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(false)
      frame.detached = false

      // User chooses "Allow once" (button 1) -> granted, NOT remembered.
      electronMock.dialogMock.mockResolvedValueOnce({ response: 1 })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(true)
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(false)

      // User chooses "Allow and remember in this Space" (button 2) -> granted AND persisted for Space A only!
      electronMock.dialogMock.mockResolvedValueOnce({ response: 2 })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(true)
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(true)
      expect(
        await store.microphoneApproved("example.remember", "space-b", hash)
      ).toBe(false)

      const callsAfterRemember = electronMock.dialogMock.mock.calls.length

      // Subsequent valid audio-only request in Space A skips prompt!
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(true)
      expect(electronMock.dialogMock).toHaveBeenCalledTimes(callsAfterRemember)

      // Even when remembered, EVERY check still runs each time:
      // 1. Permission check handler still returns false for subframes.
      expect(
        electronMock.checkHandler!(
          win.webContents as unknown as WebContents,
          "media",
          parsePluginInstanceUrl(opened.instance.url)!.origin,
          {
            isMainFrame: false,
            mediaType: "audio",
            requestingUrl: opened.instance.url,
          }
        )
      ).toBe(false)
      // 2. Background/unfocused window is still denied.
      win.focused = false
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      win.focused = true
      // 3. Video / mixed / display-capture are still denied.
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio", "video"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "display-capture",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
          }
        )
      ).toBe(false)
      // 4. Hidden/stale frame is still denied.
      frame.visibilityState = "hidden"
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      frame.visibilityState = "visible"

      // 5. Space B is NOT remembered and still prompts.
      const openedB = (await pageHandler(
        {
          sender: otherWin.webContents,
          senderFrame: otherWin.webContents.mainFrame,
        },
        "example.remember/recorder"
      )) as { instance: { ticket: string; url: string; microphone?: boolean } }
      attachDirectChildFrame(otherWin, openedB.instance.url)
      electronMock.dialogMock.mockResolvedValueOnce({ response: 0 })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          otherWin.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: openedB.instance.url,
            securityOrigin: parsePluginInstanceUrl(openedB.instance.url)!
              .origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(electronMock.dialogMock).toHaveBeenCalledTimes(
        callsAfterRemember + 1
      )

      // Untrusted sender (subframe) cannot call revokeMicrophone.
      await expect(
        revokeMicHandler(
          { sender: win.webContents, senderFrame: frame },
          opened.instance.ticket
        )
      ).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(true)

      // Wrong owner/Space, unknown ticket, and non-mic ticket all throw a generic PluginError.
      await expect(
        revokeMicHandler(
          {
            sender: otherWin.webContents,
            senderFrame: otherWin.webContents.mainFrame,
          },
          opened.instance.ticket
        )
      ).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
      await expect(
        revokeMicHandler(
          { sender: win.webContents, senderFrame: win.webContents.mainFrame },
          "missing-ticket"
        )
      ).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
      const explorerHandler = electronMock.handlers.get(
        PLUGIN_CHANNELS.explorer
      )!
      const nonMicExplorer = (await explorerHandler(
        { sender: win.webContents, senderFrame: win.webContents.mainFrame },
        "example.remember/recorder",
        {
          rootDirectory: null,
          activePath: null,
          sort: { by: "name", direction: "ascending" },
        }
      )) as { instance: { ticket: string; url: string; microphone?: boolean } }
      expect(nonMicExplorer.instance.microphone).toBeUndefined()
      await expect(
        revokeMicHandler(
          { sender: win.webContents, senderFrame: win.webContents.mainFrame },
          nonMicExplorer.instance.ticket
        )
      ).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(true)

      // Transient store write failure rejects revokeMicrophone, while keeping the valid original mic ticket retryable!
      const revokeSpy = vi
        .spyOn(PluginStore.prototype, "revokeMicrophone")
        .mockRejectedValueOnce(new Error("Simulated disk write failure"))
      await expect(
        revokeMicHandler(
          { sender: win.webContents, senderFrame: win.webContents.mainFrame },
          opened.instance.ticket
        )
      ).rejects.toThrow("Simulated disk write failure")
      revokeSpy.mockRestore()
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(true)

      // Retry on the same valid original mic ticket succeeds, clears persisted approval, downgrades old instance to opaque (preventing old frame reuse), keeps HTTP 200 for opaque remount, and does not emit host.closed.
      win.webContents.send.mockClear()
      await revokeMicHandler(
        { sender: win.webContents, senderFrame: win.webContents.mainFrame },
        opened.instance.ticket
      )
      // Closed/stale ticket also throws PluginError on revokeMicrophone.
      const closeHandler = electronMock.handlers.get(PLUGIN_CHANNELS.close)!
      await closeHandler(
        { sender: win.webContents, senderFrame: win.webContents.mainFrame },
        nonMicExplorer.instance.ticket
      )
      await expect(
        revokeMicHandler(
          { sender: win.webContents, senderFrame: win.webContents.mainFrame },
          nonMicExplorer.instance.ticket
        )
      ).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(false)
      expect(win.webContents.send).not.toHaveBeenCalledWith(
        PLUGIN_CHANNELS.event,
        expect.objectContaining({
          ticket: opened.instance.ticket,
          event: expect.objectContaining({ observation: "host.closed" }),
        })
      )
      const revokedResponse = await protocolHandler({
        url: opened.instance.url,
      })
      expect(revokedResponse.status).toBe(200)
      expect(
        revokedResponse.headers.get("content-security-policy")
      ).not.toContain("allow-same-origin")
      expect(revokedResponse.headers.get("permissions-policy")).toContain(
        "microphone=()"
      )
      // Old frame / old ticket can NEVER be reused for microphone (no dialog even shown!).
      const callsBeforeOldFrameRetry = electronMock.dialogMock.mock.calls.length
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: opened.instance.url,
            securityOrigin: parsePluginInstanceUrl(opened.instance.url)!.origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(electronMock.dialogMock).toHaveBeenCalledTimes(
        callsBeforeOldFrameRetry
      )

      // Reopening the page creates a fresh instance that CAN ask again (and prompts because remembered approval was cleared).
      const reopened = (await pageHandler(
        { sender: win.webContents, senderFrame: win.webContents.mainFrame },
        "example.remember/recorder"
      )) as { instance: { ticket: string; url: string; microphone?: boolean } }
      expect(reopened.instance.ticket).not.toBe(opened.instance.ticket)
      expect(reopened.instance.url).not.toBe(opened.instance.url)
      expect(reopened.instance.microphone).toBe(true)
      attachDirectChildFrame(win, reopened.instance.url)

      // Revoke during in-flight "remember" prompt aborts signal, denies request, and does NOT persist!
      let inFlightSignal: AbortSignal | undefined
      electronMock.dialogMock.mockImplementationOnce(async (_owner, opts) => {
        inFlightSignal = opts.signal
        await revokeMicHandler(
          { sender: win.webContents, senderFrame: win.webContents.mainFrame },
          reopened.instance.ticket
        )
        return { response: 2 }
      })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: reopened.instance.url,
            securityOrigin: parsePluginInstanceUrl(reopened.instance.url)!
              .origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(false)
      expect(inFlightSignal?.aborted).toBe(true)
      expect(
        await store.microphoneApproved("example.remember", "space-a", hash)
      ).toBe(false)

      // Fresh reopen after revoke succeeds when user approves!
      const reopenedAgain = (await pageHandler(
        { sender: win.webContents, senderFrame: win.webContents.mainFrame },
        "example.remember/recorder"
      )) as { instance: { ticket: string; url: string; microphone?: boolean } }
      attachDirectChildFrame(win, reopenedAgain.instance.url)
      electronMock.dialogMock.mockResolvedValueOnce({ response: 1 })
      expect(
        await invokePermissionRequest(
          electronMock.requestHandler!,
          win.webContents,
          "media",
          {
            isMainFrame: false,
            requestingUrl: reopenedAgain.instance.url,
            securityOrigin: parsePluginInstanceUrl(reopenedAgain.instance.url)!
              .origin,
            mediaTypes: ["audio"],
          } as MediaAccessPermissionRequest
        )
      ).toBe(true)
    } finally {
      registered.close()
    }
  })

  it("supports smoke-harness isMicrophoneRemembered and rememberMicrophone callbacks with boolean | 'remember' confirmMicrophone", async () => {
    const win = createMockWindow(1, distIndexUrl)
    electronMock.windows = [win]
    const uuid = "123e4567-e89b-42d3-a456-426614174000"
    const url = `eidos-plugin://${uuid}/index.html`
    attachDirectChildFrame(win, url)

    let remembered = false
    let installedRequest: RequestHandler | null = null
    const confirm = vi.fn(async () => "remember" as const)
    const isMicrophoneRemembered = vi.fn(async () => remembered)
    const rememberMicrophone = vi.fn(async () => {
      remembered = true
    })

    installPluginSessionPermissions({
      session: {
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: (h) => {
          installedRequest = h
        },
      },
      controller: {
        sessionFor: () => ({ canonical: { id: "space-a", name: "Space A" } }),
        isWorkbenchWebContents: () => true,
      },
      authorizeMicrophoneAccess: async () => ({
        ticket: "t1",
        pluginId: "example.voice",
        pluginName: "Voice",
        hash: "a".repeat(64),
        spaceId: "space-a",
        signal: new AbortController().signal,
      }),
      confirmMicrophone: confirm,
      isMicrophoneRemembered,
      rememberMicrophone,
      rendererDistDir: path.join(tempDir, "dist"),
      isPackaged: true,
    })

    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "media",
        {
          isMainFrame: false,
          requestingUrl: url,
          securityOrigin: `eidos-plugin://${uuid}/`,
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(rememberMicrophone).toHaveBeenCalledTimes(1)

    expect(
      await invokePermissionRequest(
        installedRequest!,
        win.webContents,
        "media",
        {
          isMainFrame: false,
          requestingUrl: url,
          securityOrigin: `eidos-plugin://${uuid}/`,
          mediaTypes: ["audio"],
        } as MediaAccessPermissionRequest
      )
    ).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})
