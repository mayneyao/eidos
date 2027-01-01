import { afterEach, expect, it, vi } from "vitest"
import * as fs from "node:fs/promises"
import { BrowserCookieImportService } from "./browser-cookie-import-service"

vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof fs>()),
  access: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn().mockRejectedValue(new Error("No fixture")),
}))

afterEach(() => vi.clearAllMocks())

it.each(["EPERM", "EACCES"])(
  "distinguishes %s from missing profiles without exposing paths",
  async (code) => {
    const denied = Object.assign(new Error("private path"), { code })
    vi.mocked(fs.access)
      .mockRejectedValue(Object.assign(new Error(), { code: "ENOENT" }))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(denied)
    vi.mocked(fs.readdir).mockRejectedValue(denied)
    const service = new BrowserCookieImportService({
      platform: "darwin",
      homeDir: "/fixture",
    })
    const result = await service.listProfiles()
    expect(result.ok && result.blockedBrowsers).toHaveLength(2)
    expect(JSON.stringify(result)).not.toMatch(/private path|fixture/)
    expect(await service.listProfiles()).toEqual({ ok: true, profiles: [] })
  }
)
