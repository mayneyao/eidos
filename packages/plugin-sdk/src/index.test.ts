import { expect, it } from "vitest"
import * as sdk from "./index"
import type {
  PluginAI,
  PluginManifest,
  PluginTranslateInput,
  PluginTranslateResult,
  PluginTranslationStatusResult,
} from "./index"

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

it("types local translation while keeping translationStatus out of manifest ai", async () => {
  const manifest: PluginManifest = {
    apiVersion: 1,
    id: "local.translate",
    name: "Translate",
    version: "1.0.0",
    requires: { pluginApi: "3.25.0" },
    ai: ["translate"],
  }
  expect(manifest.ai).toEqual(["translate"])
  const input: PluginTranslateInput = {
    source: "en",
    target: "zh",
    text: "Hello",
  }
  const translate: PluginAI["translate"] = async ({ text }) => ({ text })
  const translationStatus: PluginAI["translationStatus"] = async () => ({
    status: "ready",
  })
  const translated: PluginTranslateResult = await translate(input)
  const status: PluginTranslationStatusResult = await translationStatus({
    source: "en",
    target: "zh",
  })
  expect(translated).toEqual({ text: "Hello" })
  expect(status).toEqual({ status: "ready" })
  // @ts-expect-error translationStatus is granted by translate and cannot be declared
  const invalid: NonNullable<PluginManifest["ai"]> = ["translationStatus"]
  expect(invalid).toEqual(["translationStatus"])
})
