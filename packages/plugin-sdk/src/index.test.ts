import { expect, it } from "vitest"
import * as sdk from "./index"
import type { PluginManifest } from "./index"

it("publishes only types; guest capabilities are supplied by the host", () => {
  const browser: PluginManifest["browser"] = {
    workers: true,
    network: true,
    networkOrigins: ["https://example.com"],
    microphone: true,
  }
  expect(browser.microphone).toBe(true)
  expect(Object.keys(sdk)).toEqual([])
})
