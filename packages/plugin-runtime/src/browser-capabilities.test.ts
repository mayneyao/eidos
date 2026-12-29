import { describe, expect, it } from "vitest"
import { parseManifest } from "./manifest"
import { SANDBOX_CSP, sandboxCsp } from "./sandbox"
const manifest = {
  apiVersion: 1,
  id: "test.map",
  name: "Map",
  version: "1.0.0",
  views: [
    {
      id: "map",
      title: "Map",
      kind: "file",
      capabilities: ["eidos/table"],
      entry: "./main.ts",
    },
  ],
}
describe("browser capabilities", () => {
  it("requires an explicit API 3.11 atomic storage declaration", () => {
    expect(
      parseManifest({
        ...manifest,
        requires: { pluginApi: "3.11.0" },
        storage: { maxBytes: 100, atomic: true },
      }).storage?.atomic
    ).toBe(true)
    for (const api of ["3.0.0", "3.9.0", "3.10.0"])
      expect(() =>
        parseManifest({
          ...manifest,
          requires: { pluginApi: api },
          storage: { maxBytes: 100, atomic: true },
        })
      ).toThrow("3.11")
    expect(() =>
      parseManifest({
        ...manifest,
        requires: { pluginApi: "3.11.0" },
        storage: { maxBytes: 100, atomic: false },
      })
    ).toThrow("must be true")
  })
  it("validates device storage quotas and settings page placements", () => {
    expect(
      parseManifest({ ...manifest, storage: { maxBytes: 536870912 } }).storage
        ?.maxBytes
    ).toBe(536870912)
    for (const maxBytes of [0, -1, 1.5, 1024 ** 3 + 1, "512"])
      expect(() =>
        parseManifest({ ...manifest, storage: { maxBytes } })
      ).toThrow()
    expect(() =>
      parseManifest({
        ...manifest,
        placements: [{ location: "plugin/settings", view: "map" }],
      })
    ).toThrow("mismatch")
    expect(
      parseManifest({
        ...manifest,
        views: [
          {
            id: "settings",
            title: "Settings",
            kind: "page",
            entry: "./settings.ts",
          },
        ],
        placements: [{ location: "plugin/settings", view: "settings" }],
      }).placements
    ).toHaveLength(1)
  })
  it("keeps networking and workers closed by default", () => {
    expect(sandboxCsp()).toContain("connect-src eidos-space-media:")
    expect(sandboxCsp()).toContain("worker-src 'none'")
  })
  it("accepts exact HTTPS origins and blob workers without permitting external scripts", () => {
    const parsed = parseManifest({
      ...manifest,
      browser: {
        workers: true,
        networkOrigins: ["https://tiles.openfreemap.org"],
      },
    })
    const csp = sandboxCsp(parsed.browser)
    expect(csp).toContain(
      "connect-src eidos-space-media: https://tiles.openfreemap.org;"
    )
    expect(csp).toContain("worker-src blob:")
    expect(csp).toContain("script-src 'unsafe-inline' 'wasm-unsafe-eval';")
  })
  it("rejects wildcard, HTTP, credentials, paths and CSP injection", () => {
    for (const origin of [
      "https://*.example.com",
      "http://example.com",
      "https://user:pass@example.com",
      "https://example.com/path",
      "https://example.com; script-src *",
    ])
      expect(() =>
        parseManifest({ ...manifest, browser: { networkOrigins: [origin] } })
      ).toThrow()
  })
  it("keeps sandbox opaque unless both microphone flag and browser.microphone are true", () => {
    expect(SANDBOX_CSP).toMatch(/; sandbox allow-scripts$/)
    expect(SANDBOX_CSP).not.toContain("allow-same-origin")
    for (const csp of [
      sandboxCsp(),
      sandboxCsp({ microphone: true }),
      sandboxCsp({ microphone: true }, false, false),
      sandboxCsp({ microphone: true }, true, false),
      sandboxCsp(undefined, false, true),
      sandboxCsp({}, false, true),
      sandboxCsp({ workers: true }, true, true),
    ]) {
      expect(csp).toMatch(/; sandbox allow-scripts$/)
      expect(csp).not.toContain("allow-same-origin")
    }
    const base = sandboxCsp(
      {
        workers: true,
        networkOrigins: ["https://tiles.openfreemap.org"],
        microphone: true,
      },
      false,
      false
    )
    const granted = sandboxCsp(
      {
        workers: true,
        networkOrigins: ["https://tiles.openfreemap.org"],
        microphone: true,
      },
      false,
      true
    )
    expect(granted).toBe(`${base} allow-same-origin`)
    expect(granted).toContain("default-src 'none';")
    expect(granted).toContain("script-src 'unsafe-inline' 'wasm-unsafe-eval';")
    expect(granted).toContain("worker-src blob:;")
    expect(granted).toContain(
      "connect-src eidos-space-media: https://tiles.openfreemap.org;"
    )
    expect(granted).toContain("frame-src 'none';")
    expect(granted).toContain("object-src 'none';")
    expect(granted).toContain("base-uri 'none';")
    expect(granted).toContain("form-action 'none';")
    expect(granted).toMatch(/; sandbox allow-scripts allow-same-origin$/)

    const workerFetchBase = sandboxCsp(
      {
        networkOrigins: ["https://tiles.openfreemap.org"],
        microphone: true,
      },
      true,
      false
    )
    const workerFetchGranted = sandboxCsp(
      {
        networkOrigins: ["https://tiles.openfreemap.org"],
        microphone: true,
      },
      true,
      true
    )
    expect(workerFetchGranted).toBe(`${workerFetchBase} allow-same-origin`)
    expect(workerFetchGranted).toContain("connect-src eidos-space-media:;")
  })
})
