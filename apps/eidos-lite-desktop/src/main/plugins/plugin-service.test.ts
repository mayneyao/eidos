import { activityStream } from "../agent/activity-stream"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as pluginNetwork from "./plugin-network"
import { encodePackage } from "@eidos.space/plugin-runtime/package"
import type {
  FileStat,
  FileExportRequest,
  PluginManifest,
  TextSnapshot,
} from "@eidos.space/plugin-sdk"
import { PluginStore } from "./plugin-store"
import { compileDraft } from "../agent/plugins/agent-plugin"
import {
  executionReview,
  grantReviewedExecution,
} from "./plugin-execution-consent"
import { PluginBackgroundHost } from "./plugin-background"
import { PluginSidecarHost } from "./plugin-sidecar"
import { PluginService, type PluginDocumentSession } from "./plugin-service"
import { readTextFilePreview, saveTextFile } from "../space/text-file-preview"
const manifest: PluginManifest = {
  apiVersion: 1,
  requires: { pluginApi: "3.0.0" },
  id: "example.csv",
  name: "CSV",
  version: "1.0.0",
  views: [
    {
      id: "table",
      title: "Table",
      kind: "file",
      capabilities: ["document"],
      entry: "./main.ts",
      access: "write",
    },
  ],
  placements: [{ location: "file/open", view: "table", extensions: [".csv"] }],
}
const modules = {
  "./main.ts":
    "export default function mount(ctx, root) { root.textContent = 'CSV' }",
}

it("auto-starts only enabled declarations without a View and rechecks owner authorization", async () => {
  const backgrounds = new PluginBackgroundHost("/unused", async () => true)
  const start = vi
    .spyOn(backgrounds, "start")
    .mockRejectedValue(new Error("test startup failure"))
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  let active = true
  service = new PluginService(
    store,
    undefined,
    undefined,
    backgrounds,
    () => active
  )
  for (const [id, autoStart] of [
    ["example.automatic", true],
    ["example.manual", false],
  ] as const) {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          id,
          name: id,
          version: "1.0.0",
          requires: { pluginApi: "3.6.0" },
          background: {
            entry: "./background.ts",
            ...(autoStart ? { autoStart: true } : {}),
          },
        },
        { "./background.ts": "onmessage = () => {}" }
      ),
      "space-a"
    )
    await store.enable(id, true, "space-a")
  }
  try {
    await service.autoStartBackgrounds(1, "space-b")
    expect(start).not.toHaveBeenCalled()
    await service.autoStartBackgrounds(1, "space-a")
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0][0].manifest.id).toBe("example.automatic")
    expect(service.instances.size).toBe(0)
    active = false
    await expect(start.mock.calls[0][0].authorize()).rejects.toThrow("revoked")
    await service.autoStartBackgrounds(1, "space-a")
    expect(start).toHaveBeenCalledTimes(1)
    active = true
    await store.enable("example.automatic", false, "space-a")
    await service.autoStartBackgrounds(1, "space-a")
    expect(start).toHaveBeenCalledTimes(1)
  } finally {
    warn.mockRestore()
    backgrounds.close()
  }
})

it("does not start backgrounds when their owner closes during catalog loading", async () => {
  const backgrounds = new PluginBackgroundHost("/unused", async () => true)
  const start = vi.spyOn(backgrounds, "start")
  service = new PluginService(store, undefined, undefined, backgrounds)
  const listing = await store.list("space-a")
  listing.plugins.push({
    hash: "test",
    enabled: true,
    manifest: {
      ...manifest,
      background: { entry: "./background.ts", autoStart: true },
    },
  })
  let finish!: (value: typeof listing) => void
  vi.spyOn(store, "list").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const opening = service.autoStartBackgrounds(1, "space-a")
  service.closeOwner(1)
  finish(listing)
  await opening
  expect(start).not.toHaveBeenCalled()
  backgrounds.close()
})

it("does not charge background approval wait to the command deadline", async () => {
  const backgrounds = new PluginBackgroundHost("/unused", async () => true)
  let approve!: () => void
  const waiting = vi.spyOn(backgrounds, "request").mockImplementation(
    () =>
      new Promise((resolve) => {
        approve = () => resolve(null)
      })
  )
  service = new PluginService(store, undefined, undefined, backgrounds)
  await store.install(
    encodePackage(
      {
        apiVersion: 1,
        requires: { pluginApi: "3.4.0" },
        id: "example.approval",
        name: "Approval",
        version: "1.0.0",
        extension: "./extension.js",
        background: { entry: "./background.js" },
        actions: [{ id: "run", title: "Run", context: "workspace" }],
      },
      {
        "./extension.js": "export default function activate() {}",
        "./background.js": "onmessage = () => {}",
      }
    ),
    "space-a"
  )
  const { ticket } = (
    await service.openExtension(1, session, "example.approval")
  ).instance!
  await rpc(ticket, "extension.ready", { actions: ["run"] })
  vi.useFakeTimers()
  try {
    let announce!: (value: { invocation: string }) => void
    const announced = new Promise<{ invocation: string }>((resolve) => {
      announce = resolve
    })
    const completion = service.invoke(
      1,
      session,
      ticket,
      "run",
      undefined,
      undefined,
      (event) => {
        if (event.observation === "action.run")
          announce(event.value as { invocation: string })
      }
    )
    let settled = false
    void completion.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )
    const { invocation } = await announced
    const pending = rpc(ticket, "background.start", { invocation, args: null })
    await vi.waitFor(() => expect(waiting).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(40000)
    expect(settled).toBe(false)
    approve()
    expect((await pending).response).toMatchObject({ result: null })
    await rpc(ticket, "action.complete", { invocation })
    await completion
  } finally {
    vi.useRealTimers()
    backgrounds.close()
  }
})
let directory: string,
  root: string,
  store: PluginStore,
  service: PluginService,
  session: PluginDocumentSession,
  markdownWatchers: Map<string, Set<() => void>>,
  sequence = 0
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-plugin-test-"))
  root = path.join(directory, "space")
  await fs.mkdir(root)
  await fs.writeFile(path.join(root, "data.csv"), "name,value\na,1\n")
  store = new PluginStore(path.join(directory, "plugins"))
  service = new PluginService(store)
  markdownWatchers = new Map()
  session = {
    canonical: { id: "space-a" },
    previewTextFile: (file) => readTextFilePreview(root, file),
    saveTextFile: (request) => saveTextFile(root, request),
    readTextFile: async (file: string) => {
      const target = path.join(root, file)
      return await fs.readFile(target, "utf8")
    },
    writeTextFile: async (file: string, content: string) => {
      const target = path.join(root, file)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, content, "utf8")
    },
    readBinaryFile: async (file: string) => {
      const target = path.join(root, file)
      return await fs.readFile(target)
    },
    writeBinaryFile: async (file: string, data: Uint8Array) => {
      const target = path.join(root, file)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, data)
    },
    deleteFile: async (file: string) => {
      const target = path.join(root, file)
      await fs.rm(target, { force: true })
    },
    renameFile: async (oldFile: string, newFile: string) => {
      const from = path.join(root, oldFile)
      const to = path.join(root, newFile)
      await fs.mkdir(path.dirname(to), { recursive: true })
      await fs.rename(from, to)
    },
    statFile: async (file: string) => {
      const target = path.join(root, file)
      try {
        const stat = await fs.stat(target)
        return {
          path: file,
          name: path.basename(file),
          extension: path.extname(file),
          size: stat.size,
          isDirectory: stat.isDirectory(),
        }
      } catch {
        return null
      }
    },
    listFiles: async (folder: string, options?: { extensions?: string[] }) => {
      const target = folder ? path.join(root, folder) : root
      const entries = await fs
        .readdir(target, { withFileTypes: true })
        .catch(() => [])
      const results: FileStat[] = []
      for (const entry of entries) {
        if (entry.isFile()) {
          const ext = path.extname(entry.name)
          if (!options?.extensions || options.extensions.includes(ext)) {
            const stat = await fs.stat(path.join(target, entry.name))
            const rel = folder ? `${folder}/${entry.name}` : entry.name
            results.push({
              path: rel,
              name: entry.name,
              extension: ext,
              size: stat.size,
              isDirectory: false,
            })
          }
        }
      }
      return results
    },
    watchFiles: (folder: string, listener: () => void) => {
      const listeners = markdownWatchers.get(folder) ?? new Set()
      listeners.add(listener)
      markdownWatchers.set(folder, listeners)
      return { dispose: () => listeners.delete(listener) }
    },
    previewMediaFile: async (file, identifier) => {
      let target = file
      if (identifier) {
        const dir = path.dirname(file)
        const base = path.parse(file).name
        const rootBase = base.split(".")[0]!
        let name = identifier.startsWith(".")
          ? `${base}${identifier}`
          : identifier
        let candidate = dir === "." ? name : `${dir}/${name}`
        const exists = await fs
          .stat(path.join(root, candidate))
          .catch(() => null)
        if (!exists && identifier.startsWith(".")) {
          name = `${rootBase}${identifier}`
          candidate = dir === "." ? name : `${dir}/${name}`
        }
        target = candidate
      } else if (!file.endsWith(".mp4") && !file.endsWith(".mov")) {
        const dir = path.dirname(file)
        const base = path.parse(file).name
        const rootBase = base.split(".")[0]!
        target = dir === "." ? `${rootBase}.mp4` : `${dir}/${rootBase}.mp4`
      }
      return {
        path: target,
        name: path.basename(target),
        baseName: path.parse(target).name,
        extension: path.extname(target),
        mimeType: "video/mp4",
        size: (await fs.stat(path.join(root, target))).size,
        previewUrl: `eidos-space-media://preview/test-${target}`,
      }
    },
    readSidecarText: async (file, extOrName) => {
      const dir = path.dirname(file)
      const base = path.parse(file).name
      const rootBase = base.split(".")[0]!
      const candidates = extOrName.startsWith(".")
        ? [`${base}${extOrName}`, `${rootBase}${extOrName}`]
        : [extOrName]
      for (const name of candidates) {
        const rel = dir === "." ? name : `${dir}/${name}`
        try {
          const text = await fs.readFile(path.join(root, rel), "utf8")
          return { text, path: rel }
        } catch {}
      }
      return null
    },
    listSidecars: async (file, extensions) => {
      const dir = path.dirname(file)
      const base = path.parse(file).name
      const rootBase = base.split(".")[0]!
      const fullDir = path.join(root, dir === "." ? "" : dir)
      const files = await fs.readdir(fullDir).catch(() => [])
      const results: Array<{
        name: string
        path: string
        extension: string
        size: number
      }> = []
      for (const f of files) {
        if (
          (f.startsWith(`${base}.`) || f.startsWith(`${rootBase}.`)) &&
          f !== path.basename(file)
        ) {
          const ext = path.extname(f)
          if (!extensions || extensions.includes(ext)) {
            const stat = await fs.stat(path.join(fullDir, f))
            results.push({
              name: f,
              path: dir === "." ? f : `${dir}/${f}`,
              extension: ext,
              size: stat.size,
            })
          }
        }
      }
      return results
    },
  }
  await store.install(encodePackage(manifest, modules), "space-a")
})
afterEach(async () => {
  vi.restoreAllMocks()
  service.closeOwner(1)
  await fs.rm(directory, { recursive: true, force: true })
})
const rpc = (
  ticket: string,
  method: string,
  params: unknown = null,
  owner = 1,
  boundSession = session
) =>
  service.request(owner, boundSession, ticket, {
    protocol: "eidos-plugin",
    apiVersion: 1,
    id: String(++sequence),
    method,
    params,
  })
it("gates a compiled Pite page by operation and reviewed revision", async () => {
  const run = vi.fn(async () => ({
    images: [{ mimeType: "image/png", data: "AA==" }],
  }))
  service = new PluginService(
    store,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    run
  )
  const id = "local.studio0123456789abcdef"
  const draft = {
    id,
    name: "Poster",
    kind: "page",
    revision: 1,
    ai: ["generateImage"],
    workspace: { files: true },
    source: `import type { Mount } from "@eidos.space/plugin-sdk"
    const mount: Mount = (ctx, root) => {
      const button = document.createElement("button")
      button.onclick = async () => {
        const ai = ctx.capabilities.ai
        if (!ai) return
        const {images} = await ai.generateImage({prompt:"Blue moon"})
        for (const image of images) {
          const img = document.createElement("img")
          img.src = "data:" + image.mimeType + ";base64," + image.data
          root.append(img)
        }
      }
      root.append(button)
    }
    export default mount`,
  }
  const hash = await store.install(await compileDraft(draft), "space-a")
  const { manifest: page } = await store.read(hash)
  expect(page.ai).toEqual(["generateImage"])
  expect(page.requires?.pluginApi).toBe("3.22.0")
  expect(page.workspace).toBeUndefined()
  const openPoster = async () =>
    (await service.openPage(1, session, id + "/main")).instance!.ticket
  const ticket = await openPoster()
  const send = (key: string) =>
    rpc(key, "ai.generateImage", { prompt: "Blue moon" })
  const denied = { error: { code: "PERMISSION_DENIED" } }
  expect((await send(ticket)).response).toMatchObject(denied)
  const review = await executionReview(page, hash)
  expect(review.detail).toContain("generateImage")
  expect(review.detail).toContain("incur charges")
  await grantReviewedExecution(store, page, hash, "space-a", review)
  expect((await rpc(ticket, "ai.classify", {})).response).toMatchObject(denied)
  expect(
    (
      await rpc(ticket, "ai.generateImage", {
        prompt: "Blue moon",
        images: ["AA=="],
      })
    ).response
  ).toMatchObject({ error: { code: "INVALID_REQUEST" } })
  expect((await send(ticket)).response).toMatchObject({
    result: { images: [{ data: "AA==" }] },
  })
  await store.install(await compileDraft({ ...draft, revision: 2 }), "space-a")
  expect((await send(await openPoster())).response).toMatchObject(denied)
  expect(run).toHaveBeenCalledTimes(1)
}, 15000)
it("requires declared AI access and approval for the exact installed package", async () => {
  const run = vi.fn(async () => ({
    images: [{ mimeType: "image/png", data: "ok" }],
  }))
  service = new PluginService(
    store,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    run
  )
  const pkg = {
    ...manifest,
    version: "1.1.0",
    requires: { pluginApi: "3.22.0" },
    ai: ["generateImage"],
  } satisfies PluginManifest
  await store.install(encodePackage(pkg, modules), "space-a")
  const ticket = await open()
  const send = () => rpc(ticket, "ai.generateImage", { prompt: "test" })
  expect((await send()).response).toMatchObject({
    error: { code: "PERMISSION_DENIED" },
  })
  const hash = (await store.installed(pkg.id))!.hash
  await store.approveExecution(pkg.id, "space-a", hash, "agentApproval")
  expect((await rpc(ticket, "ai.classify", {})).response).toMatchObject({
    error: { code: "PERMISSION_DENIED" },
  })
  expect(
    (await rpc(ticket, "ai.generateImage", { prompt: "" })).response
  ).toMatchObject({ error: { code: "INVALID_REQUEST" } })
  expect((await send()).response).toMatchObject({
    result: { images: [{ data: "ok" }] },
  })
  expect(run).toHaveBeenCalledTimes(1)
})
it("denies eidosFiles RPCs from non-inline tool result pages even when approved", async () => {
  const pkg: PluginManifest = {
    apiVersion: 1,
    id: "example.result-eidos-files",
    name: "Result Page",
    version: "1.0.0",
    requires: { pluginApi: "3.22.0" },
    eidosFiles: { read: true },
    views: [
      { id: "result", title: "Result", kind: "page", entry: "./main.ts" },
    ],
    placements: [{ location: "navigation", view: "result" }],
    agent: {
      tools: [
        {
          id: "inspect",
          description: "Inspect",
          entry: "./tool.ts",
          ui: {
            title: "Result",
            fields: [{ key: "ok", label: "OK" }],
            view: "result",
          },
        },
      ],
    },
  }
  const hash = await store.install(
    encodePackage(pkg, {
      ...modules,
      "./tool.ts": "export default async function () { return {} }",
    }),
    "space-a"
  )
  await store.enable(pkg.id, true, "space-a")
  await store.approveExecution(pkg.id, "space-a", hash, "agentApproval")
  const opened = await service.openPage(
    1,
    session,
    `${pkg.id}/result`,
    "",
    undefined,
    undefined,
    false,
    {
      tool: "inspect",
      hash,
      json: JSON.stringify({ ok: true }),
      inline: false,
    }
  )
  expect(opened.instance).toBeDefined()
  expect(
    (await rpc(opened.instance!.ticket, "eidosFiles.open", { path: "a.eidos" }))
      .response
  ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
})
it("propagates table action cancellation to an in-flight modelCall", async () => {
  let observedSignal: AbortSignal | undefined
  let markStarted: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const run = vi.fn(
    async (_call: unknown, signal: AbortSignal) =>
      await new Promise<{ answers: Record<string, never> }>(
        (_resolve, reject) => {
          observedSignal = signal
          markStarted?.()
          signal.addEventListener(
            "abort",
            () => reject(new Error("Model request cancelled")),
            { once: true }
          )
        }
      )
  )
  service = new PluginService(
    store,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    run
  )
  const pkg: PluginManifest = {
    apiVersion: 1,
    id: "example.table-ai-cancel",
    name: "Table AI",
    version: "1.0.0",
    requires: { pluginApi: "3.22.0" },
    ai: ["classify"],
    extension: "./ext.ts",
    actions: [
      {
        id: "classify-rows",
        title: "Classify rows",
        context: "table",
        access: "read",
      },
    ],
    placements: [{ location: "table/context", action: "classify-rows" }],
  }
  const hash = await store.install(
    encodePackage(pkg, { "./ext.ts": "export default function () {}" }),
    "space-a"
  )
  await store.enable(pkg.id, true, "space-a")
  await store.approveExecution(pkg.id, "space-a", hash, "agentApproval")
  const opened = await service.openExtension(1, session, pkg.id, {
    tableId: "table-1",
    viewId: "view-1",
  })
  const ticket = opened.instance!.ticket
  const inFlight = rpc(ticket, "ai.classify", {
    runId: "run-1",
    args: {
      state: { text: "hello" },
      questions: {
        ok: {
          type: "bool",
          instructions: "Check",
          criteria: { true: "yes", false: "no" },
        },
      },
    },
  })
  await started
  expect(observedSignal?.aborted).toBe(false)
  expect(
    (
      await rpc(ticket, "table.actions.result", {
        runId: "run-1",
        cancelled: true,
      })
    ).response
  ).toMatchObject({ result: null })
  expect(observedSignal?.aborted).toBe(true)
  await expect(inFlight).resolves.toMatchObject({
    response: { error: { code: "IO_ERROR" } },
  })
})
const open = async () =>
  (await service.open(1, session, "data.csv", "example.csv/table")).instance!
    .ticket

it("brokers declared native sidecars with host-owned cwd and rejects undeclared, embedded and foreign callers", async () => {
  const native = new PluginSidecarHost(async () => true)
  const status = vi
    .spyOn(native, "status")
    .mockResolvedValue({ command: "pi", available: true, running: false })
  const closeOwner = vi.spyOn(native, "closeOwner")
  const revoke = vi.spyOn(native, "revoke")
  service = new PluginService(
    store,
    undefined,
    undefined,
    undefined,
    () => true,
    native
  )
  session.canonical.root = root
  const denied = await rpc(await open(), "sidecar.status")
  expect(denied.response).toMatchObject({
    error: { code: "PERMISSION_DENIED" },
  })
  expect(status).not.toHaveBeenCalled()
  const declaration: PluginManifest = {
    apiVersion: 1,
    id: "example.native",
    name: "Native",
    version: "1.0.0",
    requires: { pluginApi: "3.8.0" },
    sidecar: { command: "pi", args: ["--mode", "rpc"] },
    views: [{ id: "chat", title: "Chat", kind: "page", entry: "./main.ts" }],
    placements: [{ location: "sidebar/explorer", view: "chat" }],
  }
  await store.install(encodePackage(declaration, modules), "space-a")
  await store.enable(declaration.id, true, "space-a")
  const page = (await service.openPage(1, session, "example.native/chat"))
    .instance!
  expect(
    (await rpc(page.ticket, "sidecar.status", { cwd: "/untrusted" })).response
  ).toMatchObject({ result: { available: true } })
  expect(status.mock.calls[0][0].cwd).toBe(root)
  expect(
    (await rpc(page.ticket, "sidecar.status", null, 2)).response
  ).toMatchObject({ error: { code: "INSTANCE_CLOSED" } })
  const embedded = (
    await service.openPage(
      1,
      session,
      "example.native/chat",
      "",
      undefined,
      undefined,
      true
    )
  ).instance!
  expect((await rpc(embedded.ticket, "sidecar.start")).response).toMatchObject({
    error: { code: "PERMISSION_DENIED" },
  })
  await store.enable(declaration.id, false, "space-a")
  await expect(status.mock.calls[0][0].authorize()).rejects.toThrow("revoked")
  service.revoke(declaration.id, "space-a")
  expect(revoke).toHaveBeenCalledWith(declaration.id, "space-a")
  service.closeOwner(1)
  expect(closeOwner).toHaveBeenCalledWith(1)
  native.close()
})

it("keeps embedded file content in the workbench and enforces Space read access", async () => {
  await fs.writeFile(path.join(root, "notes.md"), "# Notes")
  const denied = await rpc(await open(), "resources.mount", {
    id: "note",
    source: { kind: "file", path: "notes.md" },
  })
  expect(denied.response).toMatchObject({
    error: { code: "PERMISSION_DENIED" },
  })
  await store.install(
    encodePackage(
      { ...manifest, workspace: { files: { read: true } } },
      modules
    ),
    "space-a"
  )
  const ticket = await open()
  const mounted = await rpc(ticket, "resources.mount", {
    id: "note",
    source: { kind: "file", path: "notes.md" },
  })
  expect(mounted.response).toMatchObject({ result: null })
  expect(mounted.resource).toEqual({
    kind: "mount",
    id: "note",
    content: { kind: "text", path: "notes.md", text: "# Notes" },
  })
  expect(
    (
      await rpc(ticket, "resources.mount", {
        id: "note",
        source: { kind: "file", path: "notes.md" },
      })
    ).response
  ).toMatchObject({ error: { code: "BUSY" } })
  expect(
    (
      await rpc(ticket, "resources.mount", {
        id: "escape",
        source: { kind: "file", path: "../outside.md" },
      })
    ).response
  ).toHaveProperty("error")
  expect(
    (await rpc(ticket, "resources.dispose", { id: "note" })).resource
  ).toEqual({ kind: "dispose", id: "note" })
  expect(service.instances.get(ticket)?.resources?.size).toBe(0)
})

it("lists and embeds matching file views read-only and disposes their instances", async () => {
  await store.install(
    encodePackage(
      { ...manifest, workspace: { files: { read: true } } },
      modules
    ),
    "space-a"
  )
  await fs.writeFile(path.join(root, "other.csv"), "a,b")
  const ticket = await open()
  expect(
    (await rpc(ticket, "resources.listViews", { path: "other.csv" })).response
  ).toMatchObject({
    result: expect.arrayContaining([
      {
        kind: "file",
        editor: "example.csv/table",
        name: manifest.views![0]!.title,
        type: "plugin",
      },
    ]),
  })
  const mounted = await rpc(ticket, "resources.mount", {
    id: "file",
    source: { kind: "file", path: "other.csv", editor: "example.csv/table" },
  })
  expect(mounted.resource?.kind).toBe("mount")
  const content =
    mounted.resource?.kind === "mount" ? mounted.resource.content : null
  expect(content?.kind).toBe("file-view")
  if (content?.kind !== "file-view") throw Error("Expected file view")
  const child = content.plugin.instance!.ticket
  expect(service.instances.get(child)?.embedded).toBe(true)
  expect(service.instances.get(child)?.html).toContain('"embedded":true')
  expect(service.instances.get(ticket)?.html).toContain('"embedded":false')
  expect(
    (
      await rpc(child, "fs.writeText", {
        path: "other.csv",
        content: "changed",
      })
    ).response
  ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  expect(
    (await rpc(child, "resources.listViews", { path: "data.csv" })).response
  ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  await rpc(ticket, "resources.dispose", { id: "file" })
  expect(service.instances.has(child)).toBe(false)
  expect(await fs.readFile(path.join(root, "other.csv"), "utf8")).toBe("a,b")
})

it("rejects concurrent refreshes of the same resource", async () => {
  await fs.writeFile(path.join(root, "notes.md"), "# Notes")
  await store.install(
    encodePackage(
      { ...manifest, workspace: { files: { read: true } } },
      modules
    ),
    "space-a"
  )
  const ticket = await open()
  await rpc(ticket, "resources.mount", {
    id: "note",
    source: { kind: "file", path: "notes.md" },
  })
  const original = session.previewTextFile
  let finish!: () => void
  let entered!: () => void
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  session.previewTextFile = async (file) => {
    entered()
    await gate
    return original(file)
  }
  const first = rpc(ticket, "resources.refresh", { id: "note" })
  await started
  expect(
    (await rpc(ticket, "resources.refresh", { id: "note" })).response
  ).toMatchObject({ error: { code: "BUSY" } })
  finish()
  expect((await first).response).toMatchObject({ result: null })
})

it("does not publish an embedded resource after its parent closes", async () => {
  await fs.writeFile(path.join(root, "notes.md"), "# Notes")
  await store.install(
    encodePackage(
      { ...manifest, workspace: { files: { read: true } } },
      modules
    ),
    "space-a"
  )
  const ticket = await open()
  const original = session.previewTextFile
  let finish!: () => void
  let entered!: () => void
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  session.previewTextFile = async (file) => {
    entered()
    await gate
    return original(file)
  }
  const operation = rpc(ticket, "resources.mount", {
    id: "slow",
    source: { kind: "file", path: "notes.md" },
  })
  await started
  service.close(1, ticket)
  finish()
  expect((await operation).response).toHaveProperty("error")
  expect(service.instances.size).toBe(0)
})

it("embedded table plugins cannot change view settings or write Space files", async () => {
  await store.install(
    encodePackage(
      {
        ...manifest,
        workspace: { files: true },
        views: [
          {
            id: "table",
            title: "Chart",
            kind: "file",
            entry: "./main.ts",
            access: "write",
            capabilities: ["eidos/table"],
          },
        ],
        placements: [{ location: "table/view", view: "table" }],
      },
      modules
    ),
    "space-a"
  )
  const child = (
    await service.openPage(
      1,
      session,
      "example.csv/table",
      "",
      { tableId: "table", viewId: "view" },
      undefined,
      true
    )
  ).instance!
  for (const method of [
    "table.setViewConfig",
    "fs.writeText",
    "resources.mount",
  ])
    expect((await rpc(child.ticket, method, {})).response).toMatchObject({
      error: { code: "PERMISSION_DENIED" },
    })
})

it("exports generated bytes from read-only views without filesystem write authority", async () => {
  const exportFile = vi.fn(
    async (
      _owner: number,
      input: FileExportRequest,
      authorize: () => Promise<void>
    ) => {
      await authorize()
      expect(input.data).toEqual(new Uint8Array([0, 1, 255]))
      return { status: "saved" as const }
    }
  )
  service = new PluginService(store, undefined, exportFile)
  await store.install(
    encodePackage(
      {
        ...manifest,
        views: manifest.views!.map((view) => ({ ...view, access: "read" })),
      },
      modules
    ),
    "space-a"
  )
  const ticket = await open()
  expect(service.instances.get(ticket)!.html).toContain('"exportFile":true')
  const params = { name: "chart.png", mimeType: "image/png", data: "AAH/" }
  expect((await rpc(ticket, "ui.exportFile", params)).response).toHaveProperty(
    "result",
    { status: "saved" }
  )
  expect(
    (await rpc(ticket, "ui.exportFile", { ...params, name: "../x.png" }))
      .response
  ).toHaveProperty("error.code", "INVALID_REQUEST")
  expect(exportFile).toHaveBeenCalledOnce()
})

it("allows only one export at a time and rechecks the grant after user interaction", async () => {
  let finish!: () => void
  const waiting = new Promise<void>((resolve) => {
    finish = resolve
  })
  const exportFile = vi.fn(
    async (
      _owner: number,
      _input: FileExportRequest,
      authorize: () => Promise<void>
    ) => {
      await waiting
      await authorize()
      return { status: "saved" as const }
    }
  )
  service = new PluginService(store, undefined, exportFile)
  await store.install(encodePackage(manifest, modules), "space-a")
  const ticket = await open()
  const params = { name: "chart.png", mimeType: "image/png", data: "AAH/" }
  const first = rpc(ticket, "ui.exportFile", params)
  await vi.waitFor(() => expect(exportFile).toHaveBeenCalledOnce())
  expect((await rpc(ticket, "ui.exportFile", params)).response).toHaveProperty(
    "error.code",
    "BUSY"
  )
  service.close(1, ticket)
  finish()
  expect((await first).response).toHaveProperty("error.code", "INSTANCE_CLOSED")
})

it("isolates whole-namespace properties by namespace, file scope and contribution access", async () => {
  const read = vi.fn(async () => ({
    custom: { status: "review" },
    unknown: null,
  }))
  const patch = vi.fn(async () => ({ rating: 4 }))
  session.readFileMeta = read
  session.patchFileMeta = patch
  await store.install(
    encodePackage(
      {
        ...manifest,
        workspace: {
          filemeta: { namespaces: ["space.eidos.meta"], write: true },
        },
      },
      modules
    ),
    "space-a"
  )
  const ticket = await open()
  const params = { path: "data.csv", namespace: "space.eidos.meta" }
  expect((await rpc(ticket, "filemeta.read", params)).response).toHaveProperty(
    "result",
    { custom: { status: "review" }, unknown: null }
  )
  for (const invalid of [
    { ...params, namespace: "other" },
    { ...params, path: "other.csv" },
    { ...params, path: "../outside.csv" },
  ])
    expect(
      (await rpc(ticket, "filemeta.read", invalid)).response
    ).toHaveProperty("error")
  expect(read).toHaveBeenCalledTimes(1)
  read.mockRejectedValueOnce(
    Object.assign(new Error("Native metadata API is unavailable"), {
      code: "UNSUPPORTED_API",
    })
  )
  expect((await rpc(ticket, "filemeta.read", params)).response).toHaveProperty(
    "error.code",
    "UNSUPPORTED_API"
  )
  expect(
    (
      await rpc(ticket, "filemeta.patch", {
        ...params,
        patch: { set: { rating: 4, nullable: null }, remove: ["old"] },
      })
    ).response
  ).toHaveProperty("result", { rating: 4 })
  expect(patch).toHaveBeenCalledWith("data.csv", "space.eidos.meta", {
    set: { rating: 4, nullable: null },
    remove: ["old"],
  })
  for (const invalid of [
    { set: { rating: 4 }, remove: ["rating"] },
    { remove: [""] },
    { replace: {} },
    { set: { created: new Date() } },
    { set: { rating: Number.NaN } },
  ])
    expect(
      (await rpc(ticket, "filemeta.patch", { ...params, patch: invalid }))
        .response
    ).toHaveProperty("error")
  expect(patch).toHaveBeenCalledTimes(1)
  await store.install(
    encodePackage(
      {
        ...manifest,
        views: [{ ...manifest.views![0]!, access: "read" }],
        workspace: {
          files: true,
          filemeta: { namespaces: ["space.eidos.meta"], write: true },
        },
      },
      modules
    ),
    "space-a"
  )
  const readonly = await open()
  expect((await rpc(ticket, "filemeta.read", params)).response).toHaveProperty(
    "error.code",
    "PERMISSION_DENIED"
  )
  expect(
    (
      await rpc(ticket, "filemeta.patch", {
        ...params,
        patch: { set: { rating: 1 } },
      })
    ).response
  ).toHaveProperty("error.code", "PERMISSION_DENIED")
  expect(
    (
      await rpc(readonly, "filemeta.patch", {
        ...params,
        patch: { set: { rating: 1 } },
      })
    ).response
  ).toHaveProperty("error.code", "PERMISSION_DENIED")
  expect(patch).toHaveBeenCalledTimes(1)
})

it("mounts only declared explorer pages and persists selection per Space", async () => {
  const plugin: PluginManifest = {
    ...manifest,
    views: [{ id: "tree", title: "Tree", kind: "page", entry: "./main.ts" }],
    placements: [{ location: "sidebar/explorer", view: "tree" }],
    workspace: { files: { read: true } },
  }
  await store.install(encodePackage(plugin, modules), "space-a")
  const key = "example.csv/tree"
  await store.selectExplorer("space-a", key)
  expect((await store.list("space-a")).space?.explorer).toBe(key)
  expect((await store.list("space-b")).space?.explorer).toBeUndefined()
  const state = {
    rootDirectory: "docs",
    activePath: "docs/note.md",
    sort: { by: "name" as const, direction: "ascending" as const },
  }
  const instance = (
    await service.openPage(1, session, key, "", undefined, state)
  ).instance!
  expect(service.html(instance.url)).toContain('"rootDirectory":"docs"')
  expect(
    (await rpc(instance.ticket, "ui.openFile", { relativePath: "data.csv" }))
      .openFile
  ).toBe("data.csv")
  await store.install(
    encodePackage(
      { ...plugin, placements: [{ location: "navigation", view: "tree" }] },
      modules
    ),
    "space-a"
  )
  await expect(
    service.openPage(1, session, key, "", undefined, state)
  ).rejects.toThrow("not declared")
  await store.uninstall(plugin.id)
  expect((await store.list("space-a")).space?.explorer).toBeUndefined()
})

it("only previews declared, approved skills for the current Eidos file plugin", async () => {
  const pkg: PluginManifest = {
    ...manifest,
    id: "example.ask",
    requires: { pluginApi: "3.22.0" },
    views: [
      {
        id: "schema",
        title: "Schema",
        kind: "file",
        entry: "./main.ts",
        capabilities: ["eidos/schema"],
        access: "write",
      },
    ],
    placements: [
      { location: "file/open", view: "schema", extensions: [".eidos"] },
    ],
    agent: {
      skills: [
        { id: "design", description: "Design a rule", body: "Use the fields." },
      ],
    },
  }
  await store.install(encodePackage(pkg, modules), "space-a")
  const ticket = (
    await service.open(1, session, "data.eidos", "example.ask/schema")
  ).instance!.ticket
  const ask = (skillId = "design", context = "Fields") =>
    rpc(ticket, "agent.askSkill", { skillId, context })
  expect((await ask()).response).toMatchObject({
    error: { code: "PERMISSION_DENIED" },
  })
  await store.approveExecution(
    pkg.id,
    "space-a",
    (await store.installed(pkg.id))!.hash,
    "agentApproval"
  )
  expect((await ask("other")).response).toMatchObject({
    error: { code: "PERMISSION_DENIED" },
  })
  expect((await ask("design", "[Space references]")).response).toMatchObject({
    error: { code: "INVALID_REQUEST" },
  })
  expect(await ask()).toMatchObject({
    response: { result: null },
    agentDraft: {
      sideSkill: true,
      spaceId: "space-a",
      text: "/plugin:example.ask:design Fields",
    },
  })
})

it("authorizes composed Eidos capabilities individually, including forged adapter requests", async () => {
  const views: NonNullable<PluginManifest["views"]> = [
    {
      id: "schema",
      title: "Schema",
      kind: "file",
      entry: "./main.ts",
      capabilities: ["eidos/schema"],
      access: "write",
    },
    {
      id: "config",
      title: "Config",
      kind: "file",
      entry: "./main.ts",
      capabilities: ["eidos/config"],
      access: "write",
    },
    {
      id: "table",
      title: "Table",
      kind: "file",
      entry: "./main.ts",
      capabilities: ["eidos/table"],
      access: "write",
    },
    {
      id: "combined",
      title: "Combined",
      kind: "file",
      entry: "./main.ts",
      capabilities: ["eidos/schema", "eidos/table", "eidos/config"],
      access: "write",
    },
  ]
  await store.install(
    encodePackage(
      {
        ...manifest,
        id: "example.scoped",
        views,
        placements: [
          { location: "file/open", view: "schema", extensions: [".eidos"] },
          { location: "file/open", view: "config", extensions: [".eidos"] },
          { location: "table/view", view: "table" },
          { location: "table/view", view: "combined" },
        ],
      },
      modules
    ),
    "space-a"
  )
  const schema = (
    await service.open(1, session, "data.eidos", "example.scoped/schema")
  ).instance!.ticket
  const config = (
    await service.open(1, session, "data.eidos", "example.scoped/config")
  ).instance!.ticket
  const table = (
    await service.openPage(1, session, "example.scoped/table", "", {
      tableId: "t",
      viewId: "v",
    })
  ).instance!.ticket
  const combined = (
    await service.openPage(1, session, "example.scoped/combined", "", {
      tableId: "t",
      viewId: "v",
    })
  ).instance!.ticket
  for (const [ticket, method] of [
    [schema, "eidos.pluginConfig.read"],
    [config, "eidos.tables"],
    [table, "eidos.tables"],
    [table, "table.pluginConfig.read"],
    [combined, "eidos.pluginConfig.write"],
  ])
    expect(
      (await rpc(ticket!, method!, { tableId: "other" })).response
    ).toHaveProperty("error.code", "PERMISSION_DENIED")
  for (const [ticket, method] of [
    [schema, "eidos.tables"],
    [config, "eidos.pluginConfig.read"],
    [combined, "eidos.tables"],
    [combined, "table.readContext"],
    [combined, "table.pluginConfig.read"],
  ])
    expect((await rpc(ticket!, method!)).response).toHaveProperty("result")
})

it("makes connections independent of Eidos data and expires action request authority", async () => {
  const plugin: PluginManifest = {
    ...manifest,
    id: "example.connections",
    views: [{ id: "page", title: "Page", kind: "page", entry: "./main.ts" }],
    placements: [{ location: "navigation", view: "page" }],
    extension: "./extension.ts",
    actions: [{ id: "send", title: "Send", context: "workspace" }],
    connections: { model: { title: "Model", url: "https://example.com/v1" } },
  }
  await store.install(
    encodePackage(plugin, {
      ...modules,
      "./extension.ts": "export default function() {}",
    }),
    "space-a"
  )
  const page = (await service.openPage(1, session, "example.connections/page"))
    .instance!.ticket
  expect(
    (await rpc(page, "eidos.connection.status", { connection: "model" }))
      .response
  ).toHaveProperty("result")
  expect(
    (await rpc(page, "eidos.connection.status", { connection: "unknown" }))
      .response
  ).toHaveProperty("error.code", "PERMISSION_DENIED")
  expect((await rpc(page, "eidos.tables")).response).toHaveProperty(
    "error.code",
    "PERMISSION_DENIED"
  )
  const extension = (
    await service.openExtension(1, session, "example.connections")
  ).instance!.ticket
  await rpc(extension, "extension.ready", { actions: ["send"] })
  let announce!: (value: unknown) => void
  const announced = new Promise<unknown>((resolve) => {
    announce = resolve
  })
  const completion = service.invoke(
    1,
    session,
    extension,
    "send",
    undefined,
    undefined,
    (event) => {
      if (event.observation === "action.run") announce(event.value)
    }
  )
  const { invocation } = (await announced) as { invocation: string }
  const params = { invocation, args: { connection: "model", body: {} } }
  expect(
    (await rpc(extension, "eidos.connection.request", params)).response
  ).toHaveProperty("result")
  const access = await service.connectionAccess(
    1,
    session,
    extension,
    "model",
    false,
    invocation
  )
  expect(access.signal.aborted).toBe(false)
  await expect(
    service.connectionAccess(1, session, extension, "model", false, "expired")
  ).rejects.toHaveProperty("code", "PERMISSION_DENIED")
  await rpc(extension, "action.complete", { invocation })
  await completion
  expect(access.signal.aborted).toBe(true)
  expect(
    (await rpc(extension, "eidos.connection.request", params)).response
  ).toHaveProperty("error.code", "PERMISSION_DENIED")
  await expect(
    service.connectionAccess(1, session, extension, "model", false, invocation)
  ).rejects.toHaveProperty("code", "PERMISSION_DENIED")
})

it("does not let filesystem writes bypass an existing document working copy", async () => {
  const ticket = await open()
  const before = await fs.readFile(path.join(root, "data.csv"), "utf8")
  for (const [method, params] of [
    ["fs.writeText", { path: "data.csv", content: "overwritten" }],
    [
      "fs.writeBinary",
      { path: "data.csv", data: Buffer.from("overwritten").toString("base64") },
    ],
    ["fs.delete", { path: "data.csv" }],
    ["fs.rename", { oldPath: "data.csv", newPath: "renamed.csv" }],
  ] as const) {
    expect((await rpc(ticket, method, params)).response).toMatchObject({
      error: { code: "BUSY" },
    })
  }
  expect(await fs.readFile(path.join(root, "data.csv"), "utf8")).toBe(before)
})

it("does not inherit workspace write authority into a read-only contribution", async () => {
  await store.install(
    encodePackage(
      {
        ...manifest,
        workspace: { files: true },
        views: [{ ...manifest.views![0]!, access: "read" }],
      },
      modules
    ),
    "space-a"
  )
  const ticket = await open()
  expect(
    (await rpc(ticket, "fs.writeText", { path: "other.txt", content: "bad" }))
      .response
  ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  expect(
    await fs.stat(path.join(root, "other.txt")).catch(() => null)
  ).toBeNull()
})

it("opens Eidos views without text access and scopes config writes to writable instances", async () => {
  for (const access of ["read", "write"] as const) {
    const id = `example.${access}`
    const file: PluginManifest = {
      ...manifest,
      id,
      views: [
        {
          ...manifest.views![0]!,
          kind: "file",
          capabilities: ["eidos/schema", "eidos/config"],
          access,
        },
      ],
      connections: {
        generator: {
          title: "Generator",
          url: "https://example.com/v1/chat/completions",
          configurable: true,
        },
        fixed: { title: "Fixed", url: "https://example.com/v1" },
      },
      placements: [
        { location: "file/open", view: "table", extensions: [".eidos"] },
      ],
    }
    await store.install(encodePackage(file, modules), "space-a")
    const result = await service.open(1, session, "test.eidos", `${id}/table`)
    const ticket = result.instance!.ticket
    expect(
      (await service.connectionAccess(1, session, ticket, "generator"))
        .configurable
    ).toBe(true)
    await expect(
      service.connectionAccess(1, session, ticket, "fixed")
    ).resolves.toMatchObject({ configurable: false })
    await expect(
      service.connectionAccess(2, session, ticket, "generator")
    ).rejects.toThrow()
    expect(service.instances.get(ticket)?.document).toBeUndefined()
    expect((await rpc(ticket, "eidos.tables")).response).toHaveProperty(
      "result"
    )
    expect(
      (
        await rpc(ticket, "eidos.pluginConfig.write", {
          tableId: "a",
          value: null,
          expectedVersion: "v",
        })
      ).response
    ).toHaveProperty(access === "write" ? "result" : "error")
    expect((await rpc(ticket, "document.read")).response).toHaveProperty(
      "error"
    )
    expect((await rpc(ticket, "table.readContext")).response).toHaveProperty(
      "error"
    )
    expect(
      (await rpc(ticket, "eidos.tables", null, 2)).response
    ).toHaveProperty("error")
  }
  expect((await store.editors("test.eidos", "space-a")).length).toBe(2)
  const text = await open()
  expect((await rpc(text, "eidos.tables")).response).toHaveProperty("error")
})

it("binds table action instances and credential authority to the live Space and package", async () => {
  const plugin: PluginManifest = {
    apiVersion: 1,
    requires: { pluginApi: "3.0.0" },
    id: "example.smart",
    name: "Smart",
    version: "1.0.0",
    extension: "./extension.ts",
    actions: [
      { id: "smart", title: "Smart", context: "table", access: "write" },
    ],
    placements: [{ location: "table/context", action: "smart" }],
    connections: {
      model: { title: "Model", url: "https://api.example.com/v1" },
    },
  }
  await store.install(
    encodePackage(plugin, {
      "./extension.ts": "export default function activate() {}",
    }),
    "space-a"
  )
  const bound = (
    await service.openExtension(1, session, plugin.id, {
      tableId: "table-a",
      viewId: "view-a",
    })
  ).instance!
  const other = (
    await service.openExtension(1, session, plugin.id, {
      tableId: "table-b",
      viewId: "view-b",
    })
  ).instance!
  expect(other.ticket).not.toBe(bound.ticket)
  expect(service.instances.get(bound.ticket)?.table?.tableId).toBe("table-a")
  const access = await service.connectionAccess(
    1,
    session,
    bound.ticket,
    "model"
  )
  expect(access.scope).toEqual([
    "space-a",
    plugin.id,
    "model",
    "https://api.example.com/v1",
  ])
  await expect(
    service.connectionAccess(2, session, bound.ticket, "model")
  ).rejects.toThrow()
  await expect(
    service.connectionAccess(1, session, bound.ticket, "unknown")
  ).rejects.toThrow()
  const workspace = (await service.openExtension(1, session, plugin.id))
    .instance!
  expect(
    (await rpc(workspace.ticket, "table.actions.ready", { providers: ["run"] }))
      .response
  ).toHaveProperty("result")
  expect(
    (await rpc(workspace.ticket, "table.readContext")).response
  ).toHaveProperty("error")
  await expect(
    service.connectionAccess(1, session, workspace.ticket, "model")
  ).rejects.toThrow()
  expect(
    (
      await service.connectionAccess(
        1,
        session,
        workspace.ticket,
        "model",
        true
      )
    ).scope
  ).toEqual(access.scope)
  await expect(
    service.connectionAccess(2, session, workspace.ticket, "model", true)
  ).rejects.toThrow()
  service.close(1, bound.ticket)
  expect(access.signal.aborted).toBe(true)
  await expect(
    service.connectionAccess(1, session, bound.ticket, "model")
  ).rejects.toThrow()
})
async function read(ticket: string): Promise<TextSnapshot> {
  const response = (await rpc(ticket, "document.read")).response
  if (!("result" in response)) throw Error(response.error.message)
  return response.result as TextSnapshot
}
describe("Lite document-view integration", () => {
  it("gates device storage on the manifest, current revision and owning instance", async () => {
    const ticket = await open()
    expect(
      (await rpc(ticket, "storage.list", { prefix: "" })).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    service.closeOwner(1)
    await store.install(
      encodePackage({ ...manifest, storage: { maxBytes: 100 } }, modules),
      "space-a"
    )
    const granted = await open()
    expect(
      (await rpc(granted, "storage.readVersioned", { key: "sprite@2x" }))
        .response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    expect(
      (await rpc(granted, "storage.write", { key: "sprite@2x", data: "AP8B" }))
        .response
    ).toMatchObject({ result: null })
    expect(
      (await rpc(granted, "storage.read", { key: "sprite@2x" }, 2)).response
    ).toMatchObject({ error: { code: "INSTANCE_CLOSED" } })
    expect(
      (await rpc(granted, "storage.read", { key: "sprite@2x" })).response
    ).toMatchObject({ result: "AP8B" })
    await store.enable("example.csv", false, "space-a")
    expect(
      (await rpc(granted, "storage.read", { key: "sprite@2x" })).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  })
  it("grants atomic storage only to live declared owners and keeps conflicts non-writing", async () => {
    service.closeOwner(1)
    await store.install(
      encodePackage(
        {
          ...manifest,
          requires: { pluginApi: "3.11.0" },
          storage: { maxBytes: 100, atomic: true },
        },
        modules
      ),
      "space-a"
    )
    const ticket = await open()
    expect(
      (await rpc(ticket, "storage.readVersioned", { key: "a" })).response
    ).toMatchObject({ result: { data: null, version: null } })
    expect(
      (
        await rpc(ticket, "storage.compareAndWrite", {
          key: "a",
          expectedVersion: null,
          data: "YQ==",
        })
      ).response
    ).toMatchObject({ result: { applied: true } })
    expect(
      (
        await rpc(ticket, "storage.compareAndWrite", {
          key: "a",
          expectedVersion: null,
          data: "Yg==",
        })
      ).response
    ).toMatchObject({ result: { applied: false } })
    expect(
      (await rpc(ticket, "storage.read", { key: "a" })).response
    ).toMatchObject({ result: "YQ==" })
    expect(
      (await rpc(ticket, "storage.readVersioned", { key: "a" }, 2)).response
    ).toMatchObject({ error: { code: "INSTANCE_CLOSED" } })
    await store.enable("example.csv", false, "space-a")
    expect(
      (
        await rpc(ticket, "storage.compareAndWrite", {
          key: "a",
          expectedVersion: null,
          data: "Yg==",
        })
      ).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  })
  it("authorizes table adapters only for live table instances in their owning Space", async () => {
    const tableManifest: PluginManifest = {
      apiVersion: 1,
      requires: { pluginApi: "3.0.0" },
      id: "example.map",
      name: "Map",
      version: "1.0.0",
      views: [
        {
          id: "map",
          title: "Map",
          kind: "file",
          capabilities: ["eidos/table", "eidos/config"],
          entry: "./main.ts",
        },
        {
          id: "settings",
          title: "Settings",
          kind: "file",
          capabilities: ["eidos/table", "eidos/config", "eidos/schema"],
          entry: "./main.ts",
          access: "write",
        },
      ],
      browser: {
        workers: true,
        networkOrigins: ["https://tiles.openfreemap.org"],
      },
    }
    await store.install(encodePackage(tableManifest, modules), "space-a")
    const opened = (
      await service.openPage(1, session, "example.map/map", "", {
        tableId: "table",
        viewId: "view",
      })
    ).instance!
    expect(service.csp(opened.url)).toContain("worker-src blob:")
    const writable = (
      await service.openPage(1, session, "example.map/settings", "", {
        tableId: "table",
        viewId: "view",
      })
    ).instance!
    expect(
      (
        await rpc(writable.ticket, "table.pluginConfig.write", {
          value: {},
          expectedVersion: "null",
        })
      ).response
    ).toHaveProperty("result")
    expect(
      (await rpc(opened.ticket, "table.readContext")).response
    ).toHaveProperty("result")
    expect(
      (await rpc(opened.ticket, "table.pluginConfig.read")).response
    ).toHaveProperty("result")
    expect(
      (
        await rpc(opened.ticket, "table.pluginConfig.write", {
          value: {},
          expectedVersion: "null",
        })
      ).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    expect(
      (await rpc(await open(), "table.readContext")).response
    ).toHaveProperty("error.code", "PERMISSION_DENIED")
    await store.enable("example.map", false, "space-a")
    expect(
      (await rpc(opened.ticket, "table.readContext")).response
    ).toHaveProperty("error.code", "PERMISSION_DENIED")
    expect(service.html(opened.url)).toBeNull()
  })
  it("applies formatter output once through the host, rejects stale results and exposes no document capability", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.format",
          name: "Format",
          version: "1.0.0",
          extension: "./extension.ts",
          formatters: [{ id: "format", title: "Format", extensions: [".csv"] }],
        },
        { "./extension.ts": "export default function activate() {}" }
      ),
      "space-a"
    )
    const extension = (
      await service.openExtension(1, session, "example.format")
    ).instance!
    await store.setDefaultFormatter(".csv", "example.format/format", "space-a")
    expect(
      (await new PluginStore(store.directory).list("space-a")).space?.formatters
    ).toEqual({ ".csv": "example.format/format" })
    expect((await store.list("space-b")).space?.formatters).toBeUndefined()
    await expect(
      store.setDefaultFormatter(".md", "example.format/format", "space-a")
    ).rejects.toThrow("unavailable")
    await store.setDefaultFormatter(".csv", null, "space-a")
    await rpc(extension.ticket, "extension.ready", {
      actions: [],
      formatters: ["format"],
    })
    const editor = await open()
    const original = await read(editor)
    const start = async (contextVersion?: string) => {
      let announce!: (value: {
        invocation: string
        text: string
        path: string
      }) => void
      const ready = new Promise<{
        invocation: string
        text: string
        path: string
      }>((resolve) => {
        announce = resolve
      })
      const completion = service.invoke(
        1,
        session,
        extension.ticket,
        "format",
        "data.csv",
        undefined,
        (event) => {
          if (event.observation === "formatter.run")
            announce(
              event.value as { invocation: string; text: string; path: string }
            )
        },
        true,
        contextVersion
      )
      void completion.catch(() => {})
      return { value: await ready, completion }
    }
    const first = await start()
    expect(first.value.path).toBe("data.csv")
    expect(first.value.text).toBe(original.text)
    expect(
      await rpc(extension.ticket, "document.save", {
        invocation: first.value.invocation,
        args: null,
      })
    ).toMatchObject({ response: { error: { code: "PERMISSION_DENIED" } } })
    await rpc(extension.ticket, "formatter.complete", {
      invocation: first.value.invocation,
      text: "formatted",
    })
    expect(await first.completion).toMatchObject({
      changed: true,
      draft: { text: "formatted" },
    })
    expect(await fs.readFile(path.join(root, "data.csv"), "utf8")).toBe(
      original.text
    )
    await rpc(editor, "document.undo")
    expect((await read(editor)).text).toBe(original.text)
    await rpc(editor, "document.redo")
    expect((await read(editor)).text).toBe("formatted")
    const second = await start()
    // Native undo/discard can leave a clean workbench while the plugin cache
    // still holds the previous formatted draft.
    expect(second.value.text).toBe(original.text)
    await rpc(editor, "document.edit", {
      text: "new typing",
      expectedVersion: (await read(editor)).version,
    })
    await rpc(extension.ticket, "formatter.complete", {
      invocation: second.value.invocation,
      text: "late formatting",
    })
    await expect(second.completion).rejects.toThrow("Document changed")
    expect((await read(editor)).text).toBe("new typing")
    const noop = await start()
    expect(noop.value.text).toBe(original.text)
    const version = (await read(editor)).version
    await rpc(extension.ticket, "formatter.complete", {
      invocation: noop.value.invocation,
      text: noop.value.text,
    })
    expect(await noop.completion).toMatchObject({ changed: false })
    expect((await read(editor)).version).toBe(version)
    await expect(
      service.invoke(
        1,
        session,
        extension.ticket,
        "format",
        "bad.md",
        undefined,
        () => {},
        true
      )
    ).rejects.toThrow("does not match")
    service.setFormatterContext(1, session, "data.csv", "native-v1")
    const cancelled = await start("native-v1")
    service.setFormatterContext(1, session, "data.csv", "native-v2")
    await expect(cancelled.completion).rejects.toThrow("context changed")
    expect(
      await rpc(extension.ticket, "formatter.complete", {
        invocation: cancelled.value.invocation,
        text: "stale native result",
      })
    ).toMatchObject({ response: { error: { code: "INSTANCE_CLOSED" } } })
    expect((await read(editor)).text).toBe(original.text)
  })
  it("scopes activity to approved page revisions and releases observers on close", async () => {
    const pkg = encodePackage(
      {
        apiVersion: 1,
        requires: { pluginApi: "3.18.0" },
        id: "example.factory",
        name: "Factory",
        version: "1.0.0",
        agent: {
          observe: true,
          metrics: true,
          tools: [
            {
              id: "inspect",
              description: "Inspect",
              entry: "./inspect.ts",
              ui: {
                title: "Inspect",
                draft: true,
                fields: [{ key: "panel", label: "Panel" }],
                view: "home",
              },
            },
          ],
        },
        views: [
          { id: "home", title: "Home", kind: "page", entry: "./page.ts" },
        ],
        placements: [{ location: "navigation", view: "home" }],
      },
      {
        "./page.ts": "export default function mount() {}",
        "./inspect.ts": "globalThis.onmessage=()=>{}",
      }
    )
    await store.install(pkg, "space-a")
    const page = (
      await service.openPage(1, session, "example.factory/home", "")
    ).instance!
    expect(
      await rpc(page.ticket, "agent.observe", { id: "feed" })
    ).toMatchObject({ response: { error: { code: "PERMISSION_DENIED" } } })
    const binding = await store.binding("example.factory", "space-a")
    const input = {
      hash: binding!.hash,
      tool: "inspect",
      sessionId: "test",
      inline: true,
      json: '{"panel":"Tools"}',
    }
    const show = (patch: Partial<typeof input> = {}) =>
      service.openPage(
        1,
        session,
        "example.factory/home",
        "",
        undefined,
        undefined,
        false,
        { ...input, ...patch }
      )
    await expect(show()).rejects.toThrow(/approved/)
    await store.approveExecution(
      "example.factory",
      "space-a",
      binding!.hash,
      "agentApproval"
    )
    await expect(show({ hash: "0".repeat(64) })).rejects.toThrow(/approved/)
    await expect(show({ tool: "other" })).rejects.toThrow(/approved/)
    await expect(show({ json: "x".repeat(65537) })).rejects.toThrow(/Invalid/)
    await expect(show({ json: "{" })).rejects.toThrow(/JSON/)
    const embedded = (await show()).instance!
    expect(embedded.ticket).toBeTruthy()
    const propose = (ticket: string, text: string) =>
      rpc(ticket, "agent.proposeDraft", { text, sessionId: "other" })
    expect(await propose(page.ticket, "Hello")).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    expect(await propose(embedded.ticket, "Hello")).toMatchObject({
      response: { result: null },
      agentDraft: { spaceId: "space-a", sessionId: "test", text: "Hello" },
    })
    for (const invalid of [" ", " /pite:plugin install", "x".repeat(8193)])
      expect(await propose(embedded.ticket, invalid)).toMatchObject({
        response: { error: { code: "INVALID_REQUEST" } },
      })
    const detached = (await show({ sessionId: undefined })).instance!
    expect(await propose(detached.ticket, "Hello")).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    service.close(1, detached.ticket)
    service.close(1, embedded.ticket)
    const events: unknown[] = []
    const stream = activityStream(1, "space-a")
    stream.update(0, {
      type: "ready",
      id: "test",
      history: [],
      messages: [],
      models: [],
    })
    const result = await service.request(
      1,
      session,
      page.ticket,
      {
        protocol: "eidos-plugin",
        apiVersion: 1,
        id: "1",
        method: "agent.observe",
        params: { id: "feed" },
      },
      (v) => events.push(v)
    )
    expect(result.response).toMatchObject({ result: null })
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toMatchObject({
      observation: "feed",
      value: [{ id: "test", running: false }],
    })
    service.close(1, page.ticket)
    stream.update(0, null)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(events).toHaveLength(1)
  })
  it("mounts page routes without ambient document authority", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.page",
          name: "Page",
          version: "1.0.0",
          views: [
            { id: "home", title: "Home", kind: "page", entry: "./page.ts" },
          ],
          placements: [{ location: "navigation", view: "home" }],
        },
        {
          "./page.ts":
            "export default function mount(ctx, root) { root.textContent = ctx.binding.route }",
        }
      ),
      "space-a"
    )
    const page = (
      await service.openPage(1, session, "example.page/home", "week/42")
    ).instance!
    expect(service.instances.get(page.ticket)!.html).toContain("week/42")
    expect(await rpc(page.ticket, "document.read")).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    expect(
      await rpc(page.ticket, "fs.list", { folder: "journals" })
    ).toMatchObject({ response: { error: { code: "PERMISSION_DENIED" } } })
    expect(
      await rpc(page.ticket, "fs.stat", { path: "journals/2026-09-23.md" })
    ).toMatchObject({ response: { error: { code: "PERMISSION_DENIED" } } })
    expect(
      await rpc(page.ticket, "fs.watch", {
        id: "watch",
        path: "journals",
      })
    ).toMatchObject({ response: { error: { code: "PERMISSION_DENIED" } } })
    expect(
      await rpc(page.ticket, "ui.notify", { message: "Hello" })
    ).toMatchObject({ notification: "Hello" })
    expect(
      await rpc(page.ticket, "ui.navigate", {
        viewId: "home",
        route: "week/43",
      })
    ).toMatchObject({
      navigation: { key: "example.page/home", route: "week/43" },
    })
    expect(
      await rpc(page.ticket, "ui.navigate", { viewId: "home" })
    ).toMatchObject({
      navigation: {
        key: "example.page/home",
        route: "week/43",
        reuse: true,
      },
    })
    expect(service.instances.has(page.ticket)).toBe(true)
    const explicitEmpty = await rpc(page.ticket, "ui.navigate", {
      viewId: "home",
      route: "",
    })
    expect(explicitEmpty.navigation).toEqual({
      key: "example.page/home",
      route: "",
    })
    await rpc(page.ticket, "ui.navigate", { viewId: "home", route: "week/43" })
    expect(
      await rpc(page.ticket, "ui.navigate", { viewId: "other.plugin/home" })
    ).toMatchObject({ response: { error: { code: "PERMISSION_DENIED" } } })
    const restarted = new PluginStore(store.directory)
    expect(await restarted.pageRoute("space-a", "example.page/home")).toBe(
      "week/43"
    )
    expect(await restarted.pageRoute("space-b", "example.page/home")).toBe("")
    const reopened = (await service.openPage(1, session, "example.page/home"))
      .instance!
    expect(service.instances.get(reopened.ticket)!.html).toContain("week/43")
    await expect(
      service.openPage(1, session, "example.page/home", "x".repeat(2049))
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" })
  })
  it("lets a page with workspace.files list files, read content, stat files, and open a file", async () => {
    await fs.mkdir(path.join(root, "journals"))
    await fs.writeFile(
      path.join(root, "journals/2026-09-23.md"),
      "first line\n\nsecond line\n"
    )
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.journals",
          name: "Journals",
          version: "1.0.0",
          workspace: { files: true },
          settings: {
            folder: {
              type: "string",
              title: "Journals folder",
              default: "journals",
            },
          },
          views: [
            {
              id: "overview",
              title: "Overview",
              kind: "page",
              entry: "./page.ts",
            },
          ],
        },
        { "./page.ts": "export default function mount() {}" }
      ),
      "space-a"
    )
    const page = (
      await service.openPage(1, session, "example.journals/overview")
    ).instance!
    expect(
      (await rpc(page.ticket, "settings.get", { key: "folder" })).response
    ).toMatchObject({ result: "journals" })
    expect(
      (await rpc(page.ticket, "fs.list", { folder: "journals" })).response
    ).toMatchObject({
      result: expect.arrayContaining([
        expect.objectContaining({ path: "journals/2026-09-23.md" }),
      ]),
    })
    expect(
      (
        await rpc(page.ticket, "fs.readText", {
          path: "journals/2026-09-23.md",
        })
      ).response
    ).toMatchObject({
      result: { text: "first line\n\nsecond line\n" },
    })
    expect(
      (
        await rpc(page.ticket, "fs.stat", {
          path: "journals/2026-09-23.md",
        })
      ).response
    ).toMatchObject({
      result: expect.objectContaining({
        path: "journals/2026-09-23.md",
        name: "2026-09-23.md",
        extension: ".md",
      }),
    })
    expect(
      (
        await rpc(page.ticket, "fs.stat", {
          path: ".graft/private.md",
        })
      ).response
    ).toMatchObject({ result: null })
    const note = "journals/2026-09-23.md"
    for (const params of [
      { relativePath: note },
      { relativePath: note, target: "main" },
    ]) {
      const opened = await rpc(page.ticket, "ui.openFile", params)
      expect(opened.openFile).toBe(note)
      expect(opened.openFileInSidebar).toBeUndefined()
    }
    const sidebarOpen = (ticket: string, relativePath: string) =>
      rpc(ticket, "ui.openFile", { relativePath, target: "sidebar" })
    expect(await sidebarOpen(page.ticket, `./${note}`)).toEqual({
      openFileInSidebar: "journals/2026-09-23.md",
      response: {
        protocol: "eidos-plugin",
        apiVersion: 1,
        id: expect.any(String),
        result: null,
      },
    })
    for (const path of ["../secret.md", "/secret.md", ".graft/private.md"]) {
      expect(await sidebarOpen(page.ticket, path)).toMatchObject({
        response: { error: { code: "INVALID_REQUEST" } },
      })
    }
    for (const path of ["journals", "journals/missing.md"]) {
      expect(await sidebarOpen(page.ticket, path)).toMatchObject({
        response: { error: { code: "DOCUMENT_UNAVAILABLE" } },
      })
    }
    const embedded = (
      await service.openPage(
        1,
        session,
        "example.journals/overview",
        undefined,
        undefined,
        undefined,
        true
      )
    ).instance!
    expect(await sidebarOpen(embedded.ticket, note)).toMatchObject({
      response: { error: { code: "UNSUPPORTED_API" } },
    })
    const bound = await open()
    expect(await sidebarOpen(bound, "data.csv")).toMatchObject({
      openFileInSidebar: "data.csv",
    })
    expect(await sidebarOpen(bound, note)).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    for (const target of ["other", null]) {
      const opened = await rpc(page.ticket, "ui.openFile", {
        relativePath: note,
        target,
      })
      expect(opened).toMatchObject({
        response: { error: { code: "INVALID_REQUEST" } },
      })
      expect(opened.openFile).toBeUndefined()
      expect(opened.openFileInSidebar).toBeUndefined()
    }
    expect(
      (
        await rpc(page.ticket, "ui.openFile", {
          relativePath: "../secret.md",
        })
      ).response
    ).toMatchObject({ error: { code: "INVALID_REQUEST" } })
  })
  it("does not expose write access to a read-only files page", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.read-only-files",
          name: "Read only files",
          version: "1.0.0",
          workspace: { files: { read: true, write: false } },
          views: [
            {
              id: "overview",
              title: "Overview",
              kind: "page",
              entry: "./page.ts",
            },
          ],
        },
        { "./page.ts": "export default function mount() {}" }
      ),
      "space-a"
    )
    const page = (
      await service.openPage(1, session, "example.read-only-files/overview")
    ).instance!
    expect(
      (await rpc(page.ticket, "fs.list", { folder: "journals" })).response
    ).toMatchObject({
      result: expect.any(Array),
    })
    expect(
      await rpc(page.ticket, "fs.writeText", {
        path: "journals/new.md",
        content: "hello",
      })
    ).toMatchObject({ response: { error: { code: "PERMISSION_DENIED" } } })
  })
  it("scopes file change observers to a declared page and disposes them", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.watched-journals",
          name: "Watched Journals",
          version: "1.0.0",
          workspace: { files: true },
          views: [
            {
              id: "overview",
              title: "Overview",
              kind: "page",
              entry: "./page.ts",
            },
          ],
        },
        { "./page.ts": "export default function mount() {}" }
      ),
      "space-a"
    )
    const page = (
      await service.openPage(1, session, "example.watched-journals/overview")
    ).instance!
    const events: unknown[] = []
    const send = (event: unknown) => events.push(event)
    expect(
      await service.request(
        1,
        session,
        page.ticket,
        {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: "observe",
          method: "fs.watch",
          params: { id: "listener", path: "journals" },
        },
        send
      )
    ).toMatchObject({ response: { result: null } })
    expect(markdownWatchers.get("journals")?.size).toBe(1)
    markdownWatchers.get("journals")?.forEach((listener) => listener())
    expect(events).toMatchObject([{ observation: "listener", value: null }])
    expect(
      await rpc(page.ticket, "fs.watch", {
        id: "listener",
        path: "journals",
      })
    ).toMatchObject({ response: { error: { code: "INVALID_REQUEST" } } })
    expect(
      await rpc(page.ticket, "fs.watch", {
        id: "escape",
        path: "../outside",
      })
    ).toMatchObject({ response: { error: { code: "INVALID_REQUEST" } } })
    await rpc(page.ticket, "fs.unwatch", { id: "listener" })
    expect(markdownWatchers.get("journals")?.size).toBe(0)
    await rpc(page.ticket, "fs.watch", {
      id: "again",
      path: "journals",
    })
    service.close(1, page.ticket)
    expect(markdownWatchers.get("journals")?.size).toBe(0)
  })
  it("activates once, binds an action to its captured document and expires its handles", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.actions",
          name: "Actions",
          version: "1.0.0",
          extension: "./extension.ts",
          actions: [
            {
              id: "trim",
              title: "Trim",
              context: "document",
              access: "write",
              extensions: [".csv"],
            },
          ],
        },
        {
          "./extension.ts":
            "export default function activate(ctx) { ctx.capabilities.actions.register('trim', async () => {}) }",
        }
      ),
      "space-a"
    )
    const extension = (
      await service.openExtension(1, session, "example.actions")
    ).instance!
    expect(
      (await service.openExtension(1, session, "example.actions")).instance!
        .ticket
    ).toBe(extension.ticket)
    expect(await rpc(extension.ticket, "document.read")).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    expect(
      await rpc(extension.ticket, "extension.ready", { actions: ["trim"] })
    ).toMatchObject({ response: { result: null } })
    let announce!: (value: unknown) => void
    const announced = new Promise<unknown>((resolve) => {
      announce = resolve
    })
    const completion = service.invoke(
      1,
      session,
      extension.ticket,
      "trim",
      "data.csv",
      undefined,
      (event) => {
        if (event.observation === "action.run") announce(event.value)
      }
    )
    const { invocation } = (await announced) as { invocation: string }
    const actionRpc = (method: string, args: unknown = null) =>
      rpc(extension.ticket, method, { invocation, args })
    const response = (await actionRpc("document.read")).response
    if (!("result" in response)) throw Error("Read failed")
    const state = response.result as TextSnapshot
    await fs.writeFile(path.join(root, "other.csv"), "untouched")
    expect(
      await actionRpc("document.edit", {
        text: "action draft",
        expectedVersion: state.version,
      })
    ).toMatchObject({
      draftPath: "data.csv",
      response: { result: { status: "applied" } },
    })
    await rpc(extension.ticket, "action.complete", { invocation })
    expect(await completion).toMatchObject({ draft: { text: "action draft" } })
    expect(await actionRpc("document.save")).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    expect(await fs.readFile(path.join(root, "other.csv"), "utf8")).toBe(
      "untouched"
    )
    expect((await read(await open())).text).toBe("action draft")
    await rpc(extension.ticket, "extension.unregister", { id: "trim" })
    await expect(
      service.invoke(
        1,
        session,
        extension.ticket,
        "trim",
        "data.csv",
        undefined,
        () => {}
      )
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" })
  })
  it("lets an active writable workspace action use settings and open a journal", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.journals",
          name: "Journals",
          version: "1.0.0",
          workspace: { files: true },
          extension: "./extension.ts",
          actions: [
            {
              id: "today",
              title: "Today",
              context: "workspace",
              access: "write",
            },
          ],
          settings: {
            folder: { type: "string", title: "Folder", default: "Journals" },
          },
        },
        {
          "./extension.ts":
            "export default function activate(ctx) { ctx.capabilities.actions.register('today', async () => {}) }",
        }
      ),
      "space-a"
    )
    const extension = (
      await service.openExtension(1, session, "example.journals")
    ).instance!
    await rpc(extension.ticket, "extension.ready", { actions: ["today"] })
    let announce!: (value: unknown) => void
    const announced = new Promise<unknown>((resolve) => {
      announce = resolve
    })
    const completion = service.invoke(
      1,
      session,
      extension.ticket,
      "today",
      undefined,
      undefined,
      (event) => {
        if (event.observation === "action.run") announce(event.value)
      }
    )
    const { invocation } = (await announced) as { invocation: string }
    const actionRpc = (method: string, args: unknown) =>
      rpc(extension.ticket, method, { invocation, args })
    expect(
      (await actionRpc("settings.get", { key: "folder" })).response
    ).toMatchObject({ result: "Journals" })
    expect(
      (await actionRpc("fs.stat", { path: "Journals/2026-09-23.md" })).response
    ).toMatchObject({ result: null })
    expect(
      await actionRpc("fs.writeText", {
        path: "Journals/2026-09-23.md",
        content: "hello journal",
      })
    ).toMatchObject({
      response: { result: null },
    })
    expect(
      (await actionRpc("fs.stat", { path: "Journals/2026-09-23.md" })).response
    ).toMatchObject({
      result: {
        path: "Journals/2026-09-23.md",
        name: "2026-09-23.md",
        isDirectory: false,
      },
    })
    expect(
      await actionRpc("ui.openFile", {
        relativePath: "Journals/2026-09-23.md",
      })
    ).toMatchObject({
      openFile: "Journals/2026-09-23.md",
    })
    expect(
      await actionRpc("ui.openFile", {
        relativePath: "Journals/2026-09-23.md",
        target: "sidebar",
      })
    ).toMatchObject({ openFileInSidebar: "Journals/2026-09-23.md" })
    await actionRpc("settings.set", { key: "folder", value: "Diary" })
    expect(
      (await actionRpc("settings.get", { key: "folder" })).response
    ).toMatchObject({ result: "Diary" })
    await rpc(extension.ticket, "action.complete", { invocation })
    await completion
    expect(
      (await actionRpc("fs.writeText", { path: "other.md", content: "" }))
        .response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
  })
  it("scopes workspace actions to explicit grants and revokes them on completion", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.capabilities",
          name: "Capabilities",
          version: "1.0.0",
          extension: "./extension.ts",
          actions: [{ id: "run", title: "Run", context: "workspace" }],
          storage: { maxBytes: 1024 },
          browser: { networkOrigins: ["https://example.com"] },
        },
        { "./extension.ts": "export default function activate() {}" }
      ),
      "space-a"
    )
    const { ticket } = (
      await service.openExtension(1, session, "example.capabilities")
    ).instance!
    await rpc(ticket, "extension.ready", { actions: ["run"] })
    const network = vi
      .spyOn(pluginNetwork, "readPluginNetwork")
      .mockResolvedValue({ data: "YQ==", status: 200 })
    let announce!: (value: unknown) => void
    const announced = new Promise<unknown>((resolve) => {
      announce = resolve
    })
    const completion = service.invoke(
      1,
      session,
      ticket,
      "run",
      undefined,
      undefined,
      (event) => {
        if (event.observation === "action.run") announce(event.value)
      }
    )
    const { invocation } = (await announced) as { invocation: string }
    const actionRpc = (method: string, args: unknown) =>
      rpc(ticket, method, { invocation, args })
    for (const [method, args] of [
      ["fs.list", {}],
      ["fs.readText", { path: "data.csv" }],
      ["fs.writeText", { path: "created.txt", content: "no grant" }],
    ] as const) {
      expect((await actionRpc(method, args)).response).toMatchObject({
        error: { code: "PERMISSION_DENIED" },
      })
    }
    expect(
      (await actionRpc("storage.write", { key: "test", data: "YQ==" })).response
    ).toMatchObject({ result: null })
    expect(
      (await actionRpc("storage.read", { key: "test" })).response
    ).toMatchObject({ result: "YQ==" })
    expect(
      (await actionRpc("storage.list", { prefix: "" })).response
    ).toHaveProperty("result")
    expect(
      (await actionRpc("storage.delete", { key: "test" })).response
    ).toMatchObject({ result: null })
    expect(
      (await actionRpc("storage.read", { key: "test" })).response
    ).toMatchObject({ result: null })
    expect(
      (await actionRpc("network.read", { url: "https://example.com/data" }))
        .response
    ).toMatchObject({ result: { data: "YQ==", status: 200 } })
    expect(network).toHaveBeenCalledWith(
      { url: "https://example.com/data" },
      ["https://example.com"],
      expect.any(AbortSignal)
    )
    const signal = network.mock.calls[0]![2]
    expect(signal.aborted).toBe(false)
    for (const [method, args] of [
      ["storage.read", { key: "test" }],
      ["network.read", { url: "https://example.com/data" }],
    ] as const) {
      expect((await rpc(ticket, method, args)).response).toMatchObject({
        error: { code: "PERMISSION_DENIED" },
      })
      expect(
        (await rpc(ticket, method, { invocation: "stale", args })).response
      ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    }
    // A response which finishes after the action must not revive the capability.
    let release!: (value: { data: string; status: number }) => void
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    network.mockImplementationOnce(async () => {
      entered()
      return new Promise((resolve) => {
        release = resolve
      })
    })
    const pending = actionRpc("network.read", {
      url: "https://example.com/slow",
    })
    await started
    await rpc(ticket, "action.complete", { invocation })
    await completion
    expect(signal.aborted).toBe(true)
    release({ data: "YQ==", status: 200 })
    expect((await pending).response).toMatchObject({
      error: { code: "INSTANCE_CLOSED" },
    })
    expect(
      (await actionRpc("storage.write", { key: "late", data: "YQ==" })).response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    expect(
      (await actionRpc("network.read", { url: "https://example.com/data" }))
        .response
    ).toMatchObject({ error: { code: "PERMISSION_DENIED" } })
    expect(network).toHaveBeenCalledTimes(2)
  })

  it("rolls back incomplete activation and revokes running actions on disable", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.action",
          name: "Action",
          version: "1.0.0",
          extension: "./extension.ts",
          actions: [{ id: "run", title: "Run", context: "workspace" }],
        },
        { "./extension.ts": "export default function activate() {}" }
      ),
      "space-a"
    )
    const invalid = (await service.openExtension(1, session, "example.action"))
      .instance!
    expect(
      await rpc(invalid.ticket, "extension.ready", { actions: [] })
    ).toMatchObject({ response: { error: { code: "REGISTRATION_CONFLICT" } } })
    expect(service.instances.has(invalid.ticket)).toBe(false)
    const extension = (
      await service.openExtension(1, session, "example.action")
    ).instance!
    await rpc(extension.ticket, "extension.ready", { actions: ["run"] })
    let announce!: () => void
    const announced = new Promise<void>((resolve) => {
      announce = resolve
    })
    const completion = service.invoke(
      1,
      session,
      extension.ticket,
      "run",
      undefined,
      undefined,
      (event) => {
        if (event.observation === "action.run") announce()
      }
    )
    const rejected = expect(completion).rejects.toMatchObject({
      code: "INSTANCE_CLOSED",
    })
    await announced
    service.revoke("example.action")
    await rejected
  })
  it("shares ephemeral source trials while preserving Space enablement", async () => {
    const installed = (await store.installed(manifest.id))!.hash
    const trialBytes = encodePackage(manifest, {
      "./main.ts":
        "export default function mount(ctx, root) { root.textContent = 'Trial' }",
    })
    const trialHash = await store.install(trialBytes, undefined, false)
    expect(await store.binding(manifest.id, "space-a")).toEqual({
      hash: trialHash,
      enabled: true,
    })
    expect(await store.binding(manifest.id, "space-b")).toEqual({
      hash: trialHash,
      enabled: false,
    })
    const restarted = new PluginStore(store.directory)
    expect((await restarted.installed(manifest.id))!.hash).toBe(installed)
    await store.install(trialBytes)
    expect((await restarted.installed(manifest.id))!.hash).toBe(trialHash)
    await store.enable(manifest.id, false, "space-a")
    expect((await store.binding(manifest.id, "space-a"))!.enabled).toBe(false)
  })
  it("installs immutable modules concurrently and preserves independent scopes", async () => {
    const hashes = await Promise.all([
      store.install(encodePackage(manifest, modules), "a"),
      store.install(encodePackage(manifest, modules), "b"),
    ])
    expect(hashes[0]).toBe(hashes[1])
    expect((await store.read(hashes[0]!)).modules).toEqual(modules)
    expect(
      (await fs.readdir(path.join(store.directory, "packages"))).some((name) =>
        name.endsWith(".tmp")
      )
    ).toBe(false)
  })
  it("resolves file/open placements, Space-local defaults and enablement", async () => {
    expect((await service.open(1, session, "data.csv")).instance).toBeNull()
    await store.associate(".csv", "example.csv/table", "space-a")
    expect((await service.open(1, session, "data.csv")).instance).not.toBeNull()
    await store.associate(".csv", "builtin", "space-a")
    expect((await service.open(1, session, "data.csv")).instance).toBeNull()
    await store.enable(manifest.id, false, "space-a")
    expect(await store.editors("data.csv", "space-a")).toEqual([])
    expect(await store.editors("data.csv", "space-b")).toHaveLength(0)
  })

  it("keeps .graftignore available as an ordinary file", async () => {
    await fs.writeFile(path.join(root, ".graftignore"), "dist\n")
    await expect(service.open(1, session, ".graftignore")).resolves.toEqual({
      instance: null,
    })
  })
  it("injects mount context and preserves drafts across view recreation", async () => {
    const ticket = await open(),
      initial = await read(ticket)
    expect(service.instances.get(ticket)!.html).toContain("view.ready")
    const result = await rpc(ticket, "document.edit", {
      text: "draft",
      expectedVersion: initial.version,
    })
    expect(result).toMatchObject({
      draft: { text: "draft" },
      response: { result: { status: "applied", snapshot: { dirty: true } } },
    })
    const second = await open()
    expect(
      await rpc(second, "document.edit", {
        text: "stale",
        expectedVersion: initial.version,
      })
    ).toMatchObject({ response: { result: { status: "stale" } } })
    service.close(1, ticket)
    expect(await read(second)).toMatchObject({ text: "draft", dirty: true })
    expect(await rpc(second, "document.undo")).toMatchObject({ draft: null })
  })
  it("rejects owner/session forgery, extra edit fields, closed and revoked tickets", async () => {
    const ticket = await open(),
      state = await read(ticket)
    expect(await rpc(ticket, "document.read", null, 2)).toMatchObject({
      response: { error: { code: "INSTANCE_CLOSED" } },
    })
    expect(
      await rpc(ticket, "document.read", null, 1, { ...session })
    ).toMatchObject({ response: { error: { code: "INSTANCE_CLOSED" } } })
    expect(
      await rpc(ticket, "document.edit", {
        text: "x",
        expectedVersion: state.version,
        path: "other",
      })
    ).toMatchObject({ response: { error: { code: "INVALID_REQUEST" } } })
    await store.enable(manifest.id, false, "space-a")
    expect(await rpc(ticket, "document.save")).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    expect(service.instances.has(ticket)).toBe(false)
  })
  it("enforces read-only access, size limits, symlink and traversal rejection", async () => {
    await store.install(
      encodePackage(
        { ...manifest, views: [{ ...manifest.views![0]!, access: "read" }] },
        modules
      )
    )
    const ticket = await open()
    expect(await rpc(ticket, "document.undo")).toMatchObject({
      response: { error: { code: "PERMISSION_DENIED" } },
    })
    await fs.writeFile(
      path.join(root, "data.csv"),
      "x".repeat(2 * 1024 * 1024 + 1)
    )
    await expect(open()).rejects.toMatchObject({ code: "TOO_LARGE" })
    await fs.symlink(path.join(root, "data.csv"), path.join(root, "link.csv"))
    await expect(
      service.open(1, session, "link.csv", "example.csv/table")
    ).rejects.toThrow()
    await expect(
      service.open(1, session, "../data.csv", "example.csv/table")
    ).rejects.toThrow()
  })
  it("preserves UTF-16 BOM and retains text on disk conflict", async () => {
    const file = path.join(root, "data.csv")
    await fs.writeFile(
      file,
      Buffer.concat([Buffer.from([255, 254]), Buffer.from("a,b", "utf16le")])
    )
    const ticket = await open()
    await rpc(ticket, "document.edit", {
      text: "a,c",
      expectedVersion: (await read(ticket)).version,
    })
    expect(await rpc(ticket, "document.save")).toMatchObject({
      draft: null,
      response: {
        result: {
          status: "saved",
          snapshot: { encoding: "utf-16le", bom: true },
        },
      },
    })
    expect((await fs.readFile(file)).subarray(0, 2)).toEqual(
      Buffer.from([255, 254])
    )
    await rpc(ticket, "document.edit", {
      text: "retained",
      expectedVersion: (await read(ticket)).version,
    })
    await fs.writeFile(file, "external")
    expect(await rpc(ticket, "document.save")).toMatchObject({
      draft: { text: "retained" },
      response: { result: { status: "conflict" } },
    })
  })
  it("keeps builtin fallback available when configuration is damaged", async () => {
    await fs.writeFile(path.join(store.directory, "config.json"), "invalid")
    expect(await store.resolve("data.csv", "space-a", "builtin")).toEqual({
      editor: null,
    })
    expect(await store.resolve("data.csv", "space-a")).toMatchObject({
      editor: null,
      warning: expect.any(String),
    })
  })
  it("opens an agent-built image viewer on the selected image without changing defaults", async () => {
    const id = "local.studio0123456789abcdef"
    const source = `import type { Mount } from "@eidos.space/plugin-sdk"
    const mount:Mount=async(ctx,root)=>{
      if(ctx.binding.kind!=="file" || !ctx.capabilities.fs) throw Error("Expected a file")
      const img=document.createElement("img")
      img.src=await ctx.capabilities.fs.getUrl()
      img.style.transform="scale(1)"
      root.append(img)
    }
    export default mount`
    const bytes = await compileDraft({
      id,
      name: "Image Viewer",
      revision: 2,
      kind: "file",
      extensions: [".png", ".jpg"],
      source,
    })
    await store.install(bytes, "space-a")
    const file = "photo.png"
    await fs.writeFile(path.join(root, file), "image")
    session.previewMediaFile = async (target) => ({
      path: target,
      name: target,
      baseName: "photo",
      extension: ".png",
      mimeType: "image/png",
      size: 5,
      previewUrl: "eidos-space-media://preview/" + target,
    })
    expect(await store.editors(file, "space-a")).toHaveLength(1)
    expect(await store.editors("photo.webp", "space-a")).toHaveLength(0)
    expect((await store.resolve(file, "space-a")).editor).toBeNull()
    const ticket = (await service.open(1, session, file, id + "/main"))
      .instance!.ticket
    expect((await rpc(ticket, "fs.url")).response).toMatchObject({
      result: { url: "eidos-space-media://preview/photo.png" },
    })
    expect(
      (await rpc(ticket, "fs.writeText", { path: file, content: "modified" }))
        .response
    ).toHaveProperty("error.code", "PERMISSION_DENIED")
  }, 15000)

  it("opens media views, issues media stream URL, and reads scoped sidecar files", async () => {
    const videoManifest: PluginManifest = {
      apiVersion: 1,
      requires: { pluginApi: "3.0.0" },
      id: "example.player",
      name: "Player",
      version: "1.0.0",
      views: [
        {
          id: "video",
          title: "Video Player",
          kind: "file",
          entry: "./player.ts",
          access: "read",
        },
      ],
      placements: [
        { location: "file/open", view: "video", extensions: [".mp4"] },
      ],
    }
    const videoModules = {
      "./player.ts":
        "export default function mount(ctx, root) { root.textContent = 'Player' }",
    }
    await store.install(encodePackage(videoManifest, videoModules), "space-a")
    await fs.writeFile(path.join(root, "movie.mp4"), "fake-video-bytes")
    await fs.writeFile(
      path.join(root, "movie.srt"),
      "1\n00:00:01,000 --> 00:00:02,000\nHello"
    )
    await fs.writeFile(
      path.join(root, "movie.en.srt"),
      "1\n00:00:01,000 --> 00:00:02,000\nHello English"
    )
    await fs.writeFile(path.join(root, "other.srt"), "other subtitles")

    const openResult = await service.open(
      1,
      session,
      "movie.mp4",
      "example.player/video"
    )
    expect(openResult.instance).not.toBeNull()
    const ticket = openResult.instance!.ticket

    // Test fs.url
    const urlResult = await rpc(ticket, "fs.url")
    expect(urlResult.response).toMatchObject({
      result: { url: "eidos-space-media://preview/test-movie.mp4" },
    })

    // Test fs.readText
    const textResult = await rpc(ticket, "fs.readText", {
      path: "movie.srt",
    })
    expect(textResult.response).toMatchObject({
      result: { text: "1\n00:00:01,000 --> 00:00:02,000\nHello" },
    })

    // Test fs.list
    const listResult = await rpc(ticket, "fs.list", {
      extensions: [".srt"],
    })
    expect(listResult.response).toMatchObject({
      result: expect.arrayContaining([
        expect.objectContaining({ name: "movie.srt", extension: ".srt" }),
        expect.objectContaining({ name: "movie.en.srt", extension: ".srt" }),
      ]),
    })
  })

  it("allows document views to list files, read companion text, and stream companion media", async () => {
    const subtitleManifest: PluginManifest = {
      apiVersion: 1,
      requires: { pluginApi: "3.0.0" },
      id: "example.subtitle",
      name: "Subtitle Editor",
      version: "1.0.0",
      views: [
        {
          id: "subtitles",
          title: "Subtitle Editor",
          kind: "file",
          capabilities: ["document"],
          entry: "./editor.ts",
          access: "read",
        },
      ],
      placements: [
        { location: "file/open", view: "subtitles", extensions: [".srt"] },
      ],
    }
    const subtitleModules = {
      "./editor.ts":
        "export default function mount(ctx, root) { root.textContent = 'Subtitles' }",
    }
    await store.install(
      encodePackage(subtitleManifest, subtitleModules),
      "space-a"
    )
    await fs.writeFile(path.join(root, "movie.mp4"), "fake-video-bytes")
    await fs.writeFile(
      path.join(root, "movie.srt"),
      "1\n00:00:01,000 --> 00:00:02,000\nHello"
    )
    await fs.writeFile(
      path.join(root, "movie.en.srt"),
      "1\n00:00:01,000 --> 00:00:02,000\nHello English"
    )

    // Open document view on movie.srt
    const openResult = await service.open(
      1,
      session,
      "movie.srt",
      "example.subtitle/subtitles"
    )
    expect(openResult.instance).not.toBeNull()
    const ticket = openResult.instance!.ticket

    // 1. List files from document view
    const listResult = await rpc(ticket, "fs.list")
    expect(listResult.response).toMatchObject({
      result: expect.arrayContaining([
        expect.objectContaining({ name: "movie.mp4" }),
        expect.objectContaining({ name: "movie.en.srt" }),
      ]),
    })

    // 2. Read companion text file
    const textResult = await rpc(ticket, "fs.readText", {
      path: "movie.en.srt",
    })
    expect(textResult.response).toMatchObject({
      result: { text: "1\n00:00:01,000 --> 00:00:02,000\nHello English" },
    })

    // 3. Get companion media URL with explicit path
    const mediaResult = await rpc(ticket, "fs.url", {
      path: "movie.mp4",
    })
    expect(mediaResult.response).toMatchObject({
      result: { url: "eidos-space-media://preview/test-movie.mp4" },
    })

    // 4. Get companion media URL auto-detected
    const autoMediaResult = await rpc(ticket, "fs.url")
    expect(autoMediaResult.response).toMatchObject({
      result: { url: "eidos-space-media://preview/test-movie.mp4" },
    })

    // 5. Open document view on movie.en.srt (multi-segment name)
    const openEnResult = await service.open(
      1,
      session,
      "movie.en.srt",
      "example.subtitle/subtitles"
    )
    expect(openEnResult.instance).not.toBeNull()
    const ticketEn = openEnResult.instance!.ticket

    // Verify movie.en.srt finds movie.mp4 with explicit path
    const mediaEnResult = await rpc(ticketEn, "fs.url", {
      path: "movie.mp4",
    })
    expect(mediaEnResult.response).toMatchObject({
      result: { url: "eidos-space-media://preview/test-movie.mp4" },
    })

    // Verify removed legacy sidecars.* method is rejected as invalid
    await expect(rpc(ticket, "sidecars.mediaUrl")).rejects.toThrow(
      "Invalid guest request"
    )
  })

  it("supports orthogonal fs operations: readBinary, writeBinary, delete, and rename", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.file-manager",
          name: "File Manager",
          version: "1.0.0",
          workspace: { files: true },
          views: [
            {
              id: "manager",
              title: "Manager",
              kind: "page",
              access: "write",
              entry: "./page.ts",
            },
          ],
        },
        { "./page.ts": "export default function mount() {}" }
      ),
      "space-a"
    )
    const page = (
      await service.openPage(1, session, "example.file-manager/manager")
    ).instance!

    // 1. fs.writeBinary
    const originalBytes = Buffer.from([0x00, 0xff, 0x42, 0x13, 0x37])
    const base64Data = originalBytes.toString("base64")
    const writeRes = await rpc(page.ticket, "fs.writeBinary", {
      path: "bin/test.dat",
      data: base64Data,
    })
    expect(writeRes.response).toMatchObject({ result: null })

    // Verify stat
    const statRes = await rpc(page.ticket, "fs.stat", { path: "bin/test.dat" })
    expect(statRes.response).toMatchObject({
      result: expect.objectContaining({
        path: "bin/test.dat",
        size: 5,
        isDirectory: false,
      }),
    })

    // 2. fs.readBinary
    const readRes = await rpc(page.ticket, "fs.readBinary", {
      path: "bin/test.dat",
    })
    expect(readRes.response).toMatchObject({
      result: { data: base64Data },
    })

    // 3. fs.rename
    const renameRes = await rpc(page.ticket, "fs.rename", {
      oldPath: "bin/test.dat",
      newPath: "bin/renamed.dat",
    })
    expect(renameRes.response).toMatchObject({ result: null })

    const oldStat = await rpc(page.ticket, "fs.stat", { path: "bin/test.dat" })
    expect(oldStat.response).toMatchObject({ result: null })

    const newStat = await rpc(page.ticket, "fs.stat", {
      path: "bin/renamed.dat",
    })
    expect(newStat.response).toMatchObject({
      result: expect.objectContaining({ path: "bin/renamed.dat", size: 5 }),
    })

    // 4. fs.delete
    const deleteRes = await rpc(page.ticket, "fs.delete", {
      path: "bin/renamed.dat",
    })
    expect(deleteRes.response).toMatchObject({ result: null })

    const deletedStat = await rpc(page.ticket, "fs.stat", {
      path: "bin/renamed.dat",
    })
    expect(deletedStat.response).toMatchObject({ result: null })
  })

  it("supports file views and file-context actions", async () => {
    await store.install(
      encodePackage(
        {
          apiVersion: 1,
          requires: { pluginApi: "3.0.0" },
          id: "example.file-viewer",
          name: "File Viewer",
          version: "1.0.0",
          extension: "./extension.ts",
          views: [
            {
              id: "viewer",
              title: "Viewer",
              kind: "file",
              entry: "./viewer.ts",
              access: "write",
            },
          ],
          actions: [
            {
              id: "process-file",
              title: "Process File",
              context: "file",
              access: "write",
            },
          ],
          placements: [
            {
              location: "file/open",
              view: "viewer",
              extensions: [".bin"],
            },
            {
              location: "file/context",
              action: "process-file",
            },
          ],
        },
        {
          "./viewer.ts": "export default function mount() {}",
          "./extension.ts":
            "export default function activate(ctx) { ctx.capabilities.actions.register('process-file', async () => {}) }",
        }
      ),
      "space-a"
    )

    await fs.writeFile(path.join(root, "sample.bin"), Buffer.from([1, 2, 3]))

    // 1. Open file view
    const openResult = await service.open(
      1,
      session,
      "sample.bin",
      "example.file-viewer/viewer"
    )
    expect(openResult.instance).not.toBeNull()
    const ticket = openResult.instance!.ticket

    // Verify HTML has mount context with kind: "file"
    const instanceRecord = service.instances.get(ticket)!
    expect(instanceRecord.html).toContain('"kind":"file"')

    // View can read binary file
    const readBinaryRes = await rpc(ticket, "fs.readBinary", {
      path: "sample.bin",
    })
    expect(readBinaryRes.response).toMatchObject({
      result: { data: Buffer.from([1, 2, 3]).toString("base64") },
    })

    // 2. Action with context: "file"
    const extension = (
      await service.openExtension(1, session, "example.file-viewer")
    ).instance!
    await rpc(extension.ticket, "extension.ready", {
      actions: ["process-file"],
    })

    let announce!: (value: unknown) => void
    const announced = new Promise<unknown>((resolve) => {
      announce = resolve
    })
    const completion = service.invoke(
      1,
      session,
      extension.ticket,
      "process-file",
      "sample.bin",
      undefined,
      (event) => {
        if (event.observation === "action.run") announce(event.value)
      }
    )

    const announcedAction = (await announced) as {
      invocation: string
      action: string
      kind: string
      path: string
    }
    expect(announcedAction).toMatchObject({
      action: "process-file",
      kind: "file",
      path: "sample.bin",
    })
    await rpc(extension.ticket, "action.complete", {
      invocation: announcedAction.invocation,
    })
    await completion
  })
})
