import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, it } from "vitest"
import { decodePackage } from "@eidos.space/plugin-runtime/package"
import { compileDraft } from "./agent-plugin"
import { draftManifest } from "../../../shared/agent/agent-plugin"

const draft = {
  name: "Focus Timer",
  id: "local.studio0123456789abcdef",
  revision: 1,
  source:
    'import type { Mount } from "@eidos.space/plugin-sdk"\nconst mount: Mount = (ctx, root) => {\n  const heading = document.createElement("h1")\n  heading.textContent = "Focus timer"\n  const clock = document.createElement("p")\n  clock.style.fontSize = "56px"\n  const toggle = document.createElement("button")\n  let left = 1500\n  let running = false\n  function render() {\n    clock.textContent = Math.floor(left/60) + ":" + String(left%60).padStart(2,"0")\n    toggle.textContent = running ? "Pause" : "Start"\n  }\n  toggle.onclick = () => {running = !running; render()}\n  const timer = setInterval(() => {if (running && left) {left--; render()}}, 1000)\n  ctx.signal.addEventListener("abort", () => clearInterval(timer))\n  render()\n  root.append(heading,clock,toggle)\n}\nexport default mount',
}
it("keeps legacy drafts as navigation pages and ignores extra declarations", async () => {
  const pkg = decodePackage(
    await compileDraft({
      ...draft,
      background: { entry: "main.ts" },
      permissions: ["network"],
    })
  )
  expect(pkg.manifest.views).toMatchObject([
    { kind: "page", title: draft.name },
  ])
  expect(pkg.manifest.background).toBeUndefined()
  expect(pkg.manifest.ai).toBeUndefined()
  expect(pkg.manifest.requires?.pluginApi).toBe("3.0.0")
  expect(pkg.manifest.version).toBe("0.1.1")
}, 15000)
it("rejects invalid model declarations from history", async () => {
  for (const ai of [
    [],
    "classify",
    ["chat"],
    ["classify", "classify"],
    [null],
  ]) {
    await expect(compileDraft({ ...draft, kind: "page", ai })).rejects.toThrow(
      "Invalid plugin draft"
    )
  }
  for (const kind of [undefined, "file", "theme"]) {
    await expect(
      compileDraft({
        ...draft,
        kind,
        ...(kind === "file" ? { extensions: [".txt"] } : {}),
        ai: ["generateImage"],
      })
    ).rejects.toThrow("Invalid plugin draft")
  }
})
it("accepts explicit Eidos file declarations and rejects unsafe shapes", async () => {
  const pkg = decodePackage(
    await compileDraft({
      ...draft,
      kind: "page",
      eidosFiles: { read: true, write: true, attachments: true },
    })
  )
  expect(pkg.manifest.requires?.pluginApi).toBe("3.22.0")
  expect(pkg.manifest.eidosFiles).toEqual({
    read: true,
    write: true,
    attachments: true,
  })
  for (const eidosFiles of [
    {},
    true,
    { write: true },
    { attachments: true },
    { read: true, write: false },
    { read: true, extra: true },
    [],
  ]) {
    await expect(compileDraft({ ...draft, eidosFiles })).rejects.toThrow(
      "Invalid plugin draft"
    )
  }
})
it("compiles a standalone Eidos-aware image workflow from public SDK types", async () => {
  const source = `import type { Mount } from "@eidos.space/plugin-sdk"
const mount: Mount = async (ctx, root) => {
  const files = ctx.capabilities.eidosFiles
  const ai = ctx.capabilities.ai
  if (!files || !ai) return
  const schema = await files.open({ path: "source.eidos" })
  const table = schema.tables[0]
  if (!table) return
  const page = await files.read({
    path: schema.path,
    table: table.name,
    fields: ["Name", "Photo"],
    limit: 100,
  })
  const reference = await files.readAttachment({
    path: schema.path,
    table: table.name,
    rowId: page.rows[0]?.id ?? "",
    field: "Photo",
    variant: "thumbnail",
  })
  const generated = await ai.generateImage({
    prompt: "A studio scene",
    references: [{ mimeType: reference.mimeType, data: reference.data }],
  })
  const output = await files.createTable({
    path: schema.path,
    expected: { fileId: schema.fileId, revision: schema.revision },
    name: "Outputs",
    fields: [
      { name: "Prompt", type: "text" },
      { name: "Image", type: "file" },
    ],
  })
  await files.insert({
    path: schema.path,
    expected: { fileId: output.fileId, revision: output.revision },
    table: "Outputs",
    values: {
      Prompt: "A studio scene",
      Image: generated.images.map((image) => ({
        name: "scene.png",
        data: image.data,
      })),
    },
  })
  root.textContent = "Ready"
}
export default mount`
  const pkg = decodePackage(
    await compileDraft({
      ...draft,
      kind: "page",
      ai: ["generateImage"],
      eidosFiles: { read: true, write: true, attachments: true },
      source,
    })
  )
  expect(pkg.manifest.ai).toEqual(["generateImage"])
  expect(pkg.manifest.eidosFiles).toEqual({
    read: true,
    write: true,
    attachments: true,
  })
  expect(pkg.modules["./main.ts"]).toContain("generateImage")
}, 15000)
it("builds a read-only text file view without workspace access", async () => {
  const pkg = decodePackage(
    await compileDraft({
      ...draft,
      kind: "file",
      extensions: [".txt"],
      document: true,
      access: "write",
      workspace: { files: true },
    })
  )
  expect(pkg.manifest.views).toMatchObject([
    { kind: "file", capabilities: ["document"], access: "read" },
  ])
  expect(pkg.manifest.workspace).toBeUndefined()
  expect(pkg.manifest.placements).toEqual([
    { location: "file/open", extensions: [".txt"], view: "main" },
  ])
}, 15000)

it("builds a CSS-only theme without a TypeScript entry", async () => {
  const source =
    ':root[data-theme="light"] { --theme-surface: #fffaf5; }\n' +
    ':root[data-theme="dark"] { --theme-surface: #211d1b; }'
  const pkg = decodePackage(
    await compileDraft({ ...draft, kind: "theme", source })
  )
  expect(pkg.manifest.theme?.stylesheet).toBe(source)
  expect(pkg.modules).toEqual({})
})

it("rejects arbitrary CSS or TypeScript supplied as a theme", async () => {
  for (const source of [
    draft.source,
    "body { color: red }",
    ':root[data-theme="light"] { --theme-ink: #111; } :root[data-theme="dark"] { --unknown: #222; }',
  ]) {
    await expect(
      compileDraft({ ...draft, kind: "theme", source })
    ).rejects.toThrow()
  }
})

it("rejects mismatched or unsupported view declarations", async () => {
  for (const overrides of [
    { kind: "theme", extensions: [".jpg"] },
    { kind: "theme", document: false },
    { kind: "page", extensions: [".jpg"] },
    { kind: "page", document: true },
    { kind: "other" },
    { kind: "file" },
    ...[[], [".eidos"], [".png", ".png"], ["*"], [".PNG"], [".jpg/abc"]].map(
      (extensions) => ({ kind: "file", extensions })
    ),
  ]) {
    await expect(compileDraft({ ...draft, ...overrides })).rejects.toThrow(
      "Invalid plugin draft"
    )
  }
})

it("rejects foreign identifiers and invalid TypeScript", async () => {
  await expect(compileDraft({ ...draft, id: "other.plugin" })).rejects.toThrow()
  await expect(
    compileDraft({ ...draft, source: "export default 123" })
  ).rejects.toThrow()
}, 15000)

it("compiles Eidos-aware drafts with the built package compiler", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lite-plugin-dist-"))
  try {
    await fs.writeFile(
      path.join(dir, "plugin.json"),
      JSON.stringify(
        draftManifest({
          ...draft,
          kind: "page",
          ai: ["generateImage"],
          eidosFiles: { read: true, write: true, attachments: true },
        })
      )
    )
    await fs.writeFile(path.join(dir, "main.ts"), "export default () => {}")
    const builtCompiler = await import(
      /* @vite-ignore */
      new URL(
        "../../../../../../packages/plugin-runtime/dist/compiler.js",
        import.meta.url
      ).href
    )
    const compiled = await (
      builtCompiler as {
        compilePlugin(input: string): Promise<{ bytes: Uint8Array }>
      }
    ).compilePlugin(dir)
    const pkg = decodePackage(compiled.bytes)
    expect(pkg.manifest.ai).toEqual(["generateImage"])
    expect(pkg.manifest.eidosFiles).toEqual({
      read: true,
      write: true,
      attachments: true,
    })
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}, 15000)
