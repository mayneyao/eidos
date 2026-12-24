import fs from "node:fs"
import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  agentPaths,
  devInheritsProdProviders,
  inheritedModelDirectory,
  prodAgentDirectory,
  providerDirectories,
  migrateLegacyPluginsDirectory,
  resolveEidosHome,
  type EidosHomeInputs,
} from "./eidos-home"

const inputs = (overrides: Partial<EidosHomeInputs> = {}): EidosHomeInputs => ({
  env: {},
  homeDirectory: "/Users/tester",
  userDataPath: "/Users/tester/Library/Application Support/Eidos Lite",
  defaultUserDataPath: "/Users/tester/Library/Application Support/Eidos Lite",
  ...overrides,
})

it("uses the shared Eidos home by default and remembers the legacy store", () => {
  const home = resolveEidosHome(inputs())
  expect(home).toEqual({
    home: "/Users/tester/.eidos",
    plugins: "/Users/tester/.eidos/plugins",
    source: "default",
    legacyPlugins:
      "/Users/tester/Library/Application Support/Eidos Lite/plugins",
  })
})

it("keeps redirected dev and smoke profiles isolated from the Eidos home", () => {
  const home = resolveEidosHome(
    inputs({
      userDataPath: "/tmp/eidos-dev-profile",
      defaultUserDataPath:
        "/Users/tester/Library/Application Support/Eidos Lite",
    })
  )
  expect(home).toEqual({
    home: "/tmp/eidos-dev-profile",
    plugins: "/tmp/eidos-dev-profile/plugins",
    source: "profile",
    legacyPlugins: null,
  })
})

it("prioritizes Pi providers only for opted-in Vite profiles", () => {
  const profile = resolveEidosHome(inputs({ userDataPath: "/tmp/lite" }))
  const dev = {
    VITE_DEV_SERVER_URL: "http://localhost:5179",
    EIDOS_LITE_DEV_USE_PI_PROVIDERS: "1",
  }
  const local = agentPaths(profile.home).agent
  const pi = path.join("/user", ".pi", "agent")
  expect(providerDirectories(profile, "/user", dev, false)).toEqual([pi, local])
  expect(
    providerDirectories(
      profile,
      "/user",
      { ...dev, PI_CODING_AGENT_DIR: "/custom" },
      false
    )
  ).toEqual(["/custom", local])
  expect(providerDirectories(profile, "/user", dev, true)).toEqual([local])
  expect(
    providerDirectories(
      profile,
      "/user",
      { EIDOS_LITE_DEV_USE_PI_PROVIDERS: "1" },
      false
    )
  ).toEqual([local])
  expect(
    providerDirectories(
      profile,
      "/user",
      { VITE_DEV_SERVER_URL: dev.VITE_DEV_SERVER_URL },
      false
    )
  ).toEqual([local])
  const normal = resolveEidosHome(inputs())
  expect(providerDirectories(normal, "/user", dev, false)).toEqual([
    agentPaths(normal.home).agent,
    pi,
  ])
})

it("reads production providers after local for opted-in isolated Vite profiles", () => {
  const profile = resolveEidosHome(inputs({ userDataPath: "/tmp/lite" }))
  const local = agentPaths(profile.home).agent
  const prod = prodAgentDirectory("/user")
  const pi = path.join("/user", ".pi", "agent")
  const optingIn = {
    VITE_DEV_SERVER_URL: "http://localhost:5179",
    EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS: "1",
  }
  expect(prod).toBe(path.join("/user", ".eidos", "agent"))
  expect(providerDirectories(profile, "/user", optingIn, false)).toEqual([
    local,
    prod,
    pi,
  ])
  expect(devInheritsProdProviders(profile, optingIn, false)).toBe(true)
  expect(inheritedModelDirectory(profile, "/user", optingIn, false)).toBe(prod)
  // Custom Pi dir is honoured in the last slot.
  expect(
    providerDirectories(
      profile,
      "/user",
      { ...optingIn, PI_CODING_AGENT_DIR: "/custom" },
      false
    )
  ).toEqual([local, prod, "/custom"])
  // Packaged builds never inherit.
  expect(providerDirectories(profile, "/user", optingIn, true)).toEqual([local])
  expect(inheritedModelDirectory(profile, "/user", optingIn, true)).toBe("")
  // Without the Vite dev server the switch alone does nothing.
  expect(
    providerDirectories(
      profile,
      "/user",
      { EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS: "1" },
      false
    )
  ).toEqual([local])
  expect(
    inheritedModelDirectory(
      profile,
      "/user",
      { EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS: "1" },
      false
    )
  ).toBe("")
  // Without the switch the profile stays local-only.
  expect(
    providerDirectories(
      profile,
      "/user",
      { VITE_DEV_SERVER_URL: optingIn.VITE_DEV_SERVER_URL },
      false
    )
  ).toEqual([local])
  // EIDOS_HOME (env source) and the default home never inherit prod.
  const envHome = { ...profile, source: "env" as const }
  expect(providerDirectories(envHome, "/user", optingIn, false)).toEqual([
    local,
  ])
  expect(inheritedModelDirectory(envHome, "/user", optingIn, false)).toBe("")
  const normal = resolveEidosHome(inputs())
  expect(inheritedModelDirectory(normal, "/user", optingIn, false)).toBe("")
  // The legacy Pi switch keeps its behaviour when the Eidos switch is absent.
  const piOnly = {
    VITE_DEV_SERVER_URL: "http://localhost:5179",
    EIDOS_LITE_DEV_USE_PI_PROVIDERS: "1",
  }
  expect(providerDirectories(profile, "/user", piOnly, false)).toEqual([
    pi,
    local,
  ])
  expect(inheritedModelDirectory(profile, "/user", piOnly, false)).toBe("")
})

it("honors an absolute EIDOS_HOME override", () => {
  const home = resolveEidosHome(
    inputs({ env: { EIDOS_HOME: "/shared/eidos" } })
  )
  expect(home).toEqual({
    home: "/shared/eidos",
    plugins: "/shared/eidos/plugins",
    source: "env",
    legacyPlugins: null,
  })
})

it("keeps sessions per Space under the selected home", () => {
  const paths = agentPaths("/shared/eidos")
  expect(paths.sessions("abc")).toBe("/shared/eidos/sessions/abc")
  expect(paths.skills).toBe("/shared/eidos/agent/skills")
  expect(() => paths.sessions("../other")).toThrow()
})

it("rejects a relative EIDOS_HOME", () => {
  expect(() =>
    resolveEidosHome(inputs({ env: { EIDOS_HOME: "relative/eidos" } }))
  ).toThrow(/absolute/)
})

it("reports when there is nothing to migrate or the target already exists", () => {
  const fsMock = {
    existsSync: vi.fn((target: string) => target === "/legacy"),
    mkdirSync: vi.fn(),
    cpSync: vi.fn(),
    renameSync: vi.fn(),
  }
  expect(migrateLegacyPluginsDirectory(fsMock, "/missing", "/target")).toBe(
    "no-legacy"
  )
  expect(fsMock.cpSync).not.toHaveBeenCalled()

  const bothExist = {
    ...fsMock,
    existsSync: vi.fn(() => true),
  }
  expect(migrateLegacyPluginsDirectory(bothExist, "/legacy", "/target")).toBe(
    "target-present"
  )
  expect(bothExist.cpSync).not.toHaveBeenCalled()
})

it("copies the legacy store into the home and retires the old directory", () => {
  const fsMock = {
    existsSync: vi.fn((target: string) => target === "/legacy"),
    mkdirSync: vi.fn(),
    cpSync: vi.fn(),
    renameSync: vi.fn(),
  }
  expect(
    migrateLegacyPluginsDirectory(fsMock, "/legacy", "/home/plugins")
  ).toBe("migrated")
  expect(fsMock.mkdirSync).toHaveBeenCalledWith("/home", {
    recursive: true,
    mode: 0o700,
  })
  expect(fsMock.cpSync).toHaveBeenCalledWith("/legacy", "/home/plugins", {
    recursive: true,
    force: false,
    errorOnExist: false,
  })
  expect(fsMock.renameSync).toHaveBeenCalledWith("/legacy", "/legacy.migrated")
})

it("removes a partial copy when migration fails so the next launch retries", () => {
  const fsMock = {
    existsSync: vi.fn((target: string) => target === "/legacy"),
    mkdirSync: vi.fn(),
    cpSync: vi.fn(() => {
      throw new Error("disk full")
    }),
    renameSync: vi.fn(),
    rmSync: vi.fn(),
  }
  expect(() =>
    migrateLegacyPluginsDirectory(fsMock, "/legacy", "/home/plugins")
  ).toThrow("disk full")
  expect(fsMock.rmSync).toHaveBeenCalledWith("/home/plugins", {
    recursive: true,
    force: true,
  })
  expect(fsMock.renameSync).not.toHaveBeenCalled()
})

let root: string
beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), "eidos-home-"))
})
afterEach(async () => {
  await fsp.rm(root, { recursive: true, force: true })
})

it("migrates a real legacy directory without touching its contents", async () => {
  const legacy = path.join(root, "user-data", "plugins")
  await fsp.mkdir(path.join(legacy, "packages"), { recursive: true })
  await fsp.writeFile(path.join(legacy, "config.json"), "{}")
  await fsp.writeFile(path.join(legacy, "packages", "a.eidos-plugin"), "hash")

  const home = path.join(root, ".eidos")
  const target = path.join(home, "plugins")
  expect(migrateLegacyPluginsDirectory(fs, legacy, target)).toBe("migrated")
  expect(fs.existsSync(legacy)).toBe(false)
  expect(fs.existsSync(path.join(legacy + ".migrated"))).toBe(true)
  await expect(
    fsp.readFile(path.join(target, "config.json"), "utf8")
  ).resolves.toBe("{}")
  await expect(
    fsp.readFile(path.join(target, "packages", "a.eidos-plugin"), "utf8")
  ).resolves.toBe("hash")
  // A second run is a no-op because the target now exists.
  expect(migrateLegacyPluginsDirectory(fs, legacy, target)).toBe("no-legacy")
})
