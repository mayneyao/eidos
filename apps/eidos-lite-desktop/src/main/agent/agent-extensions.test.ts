import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { trustedExtensions } from "../../runtime/agent/pi-extensions"
import { AgentExtensions } from "./agent-extensions"
import { parseSpec, stagePackage } from "./pi-npm"

it("manages npm extensions with separate trust, rollback and cleanup", async () => {
  const root = await mkdtemp(join(tmpdir(), "lite-packages-"))
  const download = vi.fn(async (dir: string, spec: string) => {
    const pkg = join(dir, "node_modules", "@scope", "demo")
    await mkdir(join(pkg, "dist"), { recursive: true })
    await writeFile(
      join(pkg, "package.json"),
      JSON.stringify({
        name: "@scope/demo",
        version: spec.endsWith("latest") ? "2.0.0" : "1.0.0",
        pi: { extensions: ["./dist", "./second.ts"] },
      })
    )
    await writeFile(
      join(pkg, "dist", "index.js"),
      "throw Error('must not execute on discovery')"
    )
    await writeFile(join(pkg, "second.ts"), "export default function(){}")
  })
  try {
    const reload = vi.fn()
    const manager = new AgentExtensions(
      root,
      async () => "",
      reload,
      (dir, spec) => stagePackage(dir, spec, download)
    )
    const install = { type: "install", spec: "npm:@scope/demo@1.0.0" } as const
    const { directory, items } = await manager.list(install)
    const name = items[0].name
    expect(items).toMatchObject([
      { enabled: false, npm: { name: "@scope/demo", version: "1.0.0" } },
    ])
    expect(await readFile(join(directory, name), "utf8")).toContain("second.ts")
    expect(items[0]).not.toHaveProperty("source")
    await expect(manager.list(install)).rejects.toThrow("already installed")
    await manager.list(
      { type: "toggle", enabled: true, name },
      async () => true
    )
    const update = { type: "update", name } as const
    download.mockRejectedValueOnce(Error("offline"))
    await expect(manager.list(update)).rejects.toThrow("offline")
    expect(
      (await manager.list(update, async () => false)).items[0]
    ).toMatchObject({ enabled: true, name })
    const next = await manager.list(update, async () => true)
    expect(next.items).toMatchObject([
      { enabled: true, npm: { version: "2.0.0" } },
    ])
    await expect(readFile(join(directory, name))).rejects.toMatchObject({
      code: "ENOENT",
    })
    await expect(
      manager.list({ type: "uninstall", name: "../outside" })
    ).rejects.toThrow("Unknown")
    expect(
      (await manager.list({ type: "uninstall", name: next.items[0].name }))
        .items
    ).toEqual([])
    expect(reload).toHaveBeenCalledTimes(3)
    expect(
      JSON.parse(await readFile(join(root, "settings.json"), "utf8"))
        .trustedExtensions
    ).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("rejects external sources, npm flags and unsafe entry points", async () => {
  for (const spec of [
    "../bad",
    "file:local",
    "https://host/x",
    "--global",
    "x@1 && echo",
    "npm:name@npm:alias",
    "@scope/../x",
  ])
    expect(() => parseSpec(spec)).toThrow()
  const root = await mkdtemp(join(tmpdir(), "lite-package-invalid-"))
  try {
    await expect(
      stagePackage(await realpath(root), "test", async (dir) => {
        const pkg = join(dir, "node_modules", "test")
        await mkdir(pkg, { recursive: true })
        await writeFile(
          join(pkg, "package.json"),
          JSON.stringify({
            name: "test",
            version: "1.0.0",
            pi: { extensions: ["../../escape.js"] },
          })
        )
      })
    ).rejects.toThrow("Invalid Pi extension path")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("discovers local entries without running them, gates trust and preserves other settings", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-ext-"))
  try {
    const agent = join(dir, "agent"),
      space = join(dir, "space"),
      settings = join(agent, "settings.json")
    const open = vi.fn(async () => "")
    const manager = new AgentExtensions(agent, open)
    const { directory } = await manager.list({ type: "open-folder" })
    expect(open).toHaveBeenCalledWith(join(agent, "extensions"))
    await mkdir(space)
    await mkdir(join(directory, "sample"))
    await writeFile(
      join(directory, "sample", "index.ts"),
      'throw Error("never execute")'
    )
    await writeFile(join(directory, "sample", "helper.ts"), "")
    await writeFile(join(directory, "other.js"), "x".repeat(140000))
    await writeFile(
      settings,
      JSON.stringify({ other: 42, trustedExtensions: ["missing.js"] })
    )
    const list = await manager.list()
    expect(list.items.map((item) => item.name)).toEqual([
      "missing.js",
      "other.js",
      "sample/index.ts",
    ])
    expect(list.items[0]).toMatchObject({ enabled: true, unavailable: true })
    expect(list.items[2]).not.toHaveProperty("source")
    const name = "sample/index.ts"
    const toggle = { type: "toggle", name, enabled: true } as const
    const confirm = vi.fn(async () => false)
    expect((await manager.list(toggle, confirm)).items[2].enabled).toBe(false)
    expect(confirm).toHaveBeenCalledWith(name)
    await manager.list({ ...toggle, name: "missing.js", enabled: false })
    expect(await trustedExtensions(agent, space)).toEqual([])
    confirm.mockResolvedValue(true)
    await Promise.all([
      manager.list(toggle, confirm),
      manager.list({ ...toggle, name: "other.js" }, confirm),
    ])
    expect(JSON.parse(await readFile(settings, "utf8"))).toEqual({
      other: 42,
      trustedExtensions: [name, "other.js"],
    })
    expect(await trustedExtensions(agent, space)).toHaveLength(2)
    await manager.list({ ...toggle, enabled: false })
    expect(await trustedExtensions(agent, space)).toHaveLength(1)
    await expect(
      manager.list(toggle, async () => {
        await writeFile(settings, '{"other":99}')
        return true
      })
    ).rejects.toThrow("Settings changed")
    expect(await readFile(settings, "utf8")).toBe('{"other":99}')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it("stops extension reloads while disabled and resumes on next start", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-watch-"))
  const reload = vi.fn()
  const extensions = new AgentExtensions(dir, async () => "", reload)
  try {
    const { directory } = await extensions.list({
      type: "developer",
      enabled: true,
    })
    await extensions.setEnabled(false)
    await extensions.list()
    await writeFile(
      join(directory, "test.ts"),
      "export default function test(){}"
    )
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(reload).not.toHaveBeenCalled()
    await extensions.setEnabled(true)
    await extensions.start()
    await writeFile(
      join(directory, "test.ts"),
      "export default function live(){}"
    )
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1), {
      timeout: 3000,
    })
  } finally {
    await extensions.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it("blocks linked files and paths outside the inventory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-ext-"))
  try {
    const manager = new AgentExtensions(dir, async () => "")
    const { directory } = await manager.list()
    const target = join(dir, "private.js")
    await writeFile(target, "private")
    await symlink(target, join(directory, "link.js"))
    const confirm = vi.fn(async () => true)
    for (const name of ["link.js", "../private.js"]) {
      const { items } = await manager.list()
      expect(items).toEqual([
        { name: "link.js", enabled: false, unavailable: true },
      ])
      await expect(
        manager.list({ type: "toggle", name, enabled: true }, confirm)
      ).rejects.toThrow()
    }
    expect(confirm).not.toHaveBeenCalled()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
