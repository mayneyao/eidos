import { describe, expect, it } from "vitest"
import {
  isAllowedPluginMessageOrigin,
  parsePluginInstanceUrl,
  PLUGIN_IFRAME_ALLOW_DEFAULT,
  PLUGIN_IFRAME_ALLOW_MICROPHONE,
  PLUGIN_IFRAME_SANDBOX_DEFAULT,
  PLUGIN_IFRAME_SANDBOX_MICROPHONE,
  resolvePluginFramePolicy,
} from "./plugin-frame-policy"

const VALID_UUID = "123e4567-e89b-12d3-a456-426614174000"
const VALID_URL = `eidos-plugin://${VALID_UUID}/index.html`
const VALID_ORIGIN = `eidos-plugin://${VALID_UUID}`

describe("plugin-frame-policy", () => {
  it("parses only strict per-instance eidos-plugin://<uuid>/index.html URLs", () => {
    expect(parsePluginInstanceUrl(VALID_URL)).toEqual({
      url: VALID_URL,
      resource: VALID_UUID,
      origin: VALID_ORIGIN,
    })

    for (const invalid of [
      "",
      null,
      undefined,
      "eidos-plugin://test/index.html",
      "eidos-plugin://file-hooks/index.html",
      `eidos-plugin://${VALID_UUID.toUpperCase()}/index.html`,
      `eidos-plugin://${VALID_UUID}/other.html`,
      `eidos-plugin://${VALID_UUID}/`,
      `eidos-plugin://${VALID_UUID}/index.html?mic=1`,
      `eidos-plugin://${VALID_UUID}/index.html#section`,
      `eidos-plugin://${VALID_UUID}:443/index.html`,
      `eidos-plugin://user@${VALID_UUID}/index.html`,
      `https://${VALID_UUID}/index.html`,
      `http://localhost:5179/index.html`,
      "about:blank",
    ]) {
      expect(parsePluginInstanceUrl(invalid)).toBeNull()
    }
  })

  it("keeps opaque sandbox and denies media by default", () => {
    const policy = resolvePluginFramePolicy({ url: VALID_URL })
    expect(policy).toEqual({
      microphoneEligible: false,
      microphoneGranted: false,
      sandbox: PLUGIN_IFRAME_SANDBOX_DEFAULT,
      allow: PLUGIN_IFRAME_ALLOW_DEFAULT,
      origin: null,
      postMessageTargetOrigin: "*",
    })
    expect(policy.sandbox).toBe("allow-scripts")
    expect(policy.allow).toContain("microphone 'none'")
    expect(policy.allow).toContain("camera 'none'")
    expect(policy.allow).toContain("display-capture 'none'")
  })

  it("enables allow-same-origin and microphone src policy only when explicitly granted on a valid instance URL", () => {
    const policy = resolvePluginFramePolicy({
      url: VALID_URL,
      microphone: true,
    })
    expect(policy).toEqual({
      microphoneEligible: true,
      microphoneGranted: true,
      sandbox: PLUGIN_IFRAME_SANDBOX_MICROPHONE,
      allow: PLUGIN_IFRAME_ALLOW_MICROPHONE,
      origin: VALID_ORIGIN,
      postMessageTargetOrigin: VALID_ORIGIN,
    })
    expect(policy.sandbox).toBe("allow-scripts allow-same-origin")
    expect(policy.allow).toContain("microphone 'src'")
    expect(policy.allow).toContain("camera 'none'")
    expect(policy.allow).toContain("display-capture 'none'")
    expect(policy.allow).not.toContain("microphone 'none'")
  })

  it("fails closed when microphone is set on an invalid URL", () => {
    for (const badUrl of [
      "eidos-plugin://not-a-uuid/index.html",
      `eidos-plugin://${VALID_UUID}/index.html?x=1`,
      `https://${VALID_UUID}/index.html`,
    ]) {
      const policy = resolvePluginFramePolicy({
        url: badUrl,
        microphone: true,
      })
      expect(policy.microphoneEligible).toBe(false)
      expect(policy.microphoneGranted).toBe(false)
      expect(policy.sandbox).toBe("allow-scripts")
      expect(policy.allow).toContain("microphone 'none'")
      expect(policy.origin).toBeNull()
    }
  })

  it("reverts to opaque denied policy when microphone is revoked", () => {
    const policy = resolvePluginFramePolicy(
      { url: VALID_URL, microphone: true },
      true
    )
    expect(policy).toEqual({
      microphoneEligible: true,
      microphoneGranted: false,
      sandbox: PLUGIN_IFRAME_SANDBOX_DEFAULT,
      allow: PLUGIN_IFRAME_ALLOW_DEFAULT,
      origin: null,
      postMessageTargetOrigin: "*",
    })
  })

  it("validates postMessage origins strictly per frame policy", () => {
    const micPolicy = resolvePluginFramePolicy({
      url: VALID_URL,
      microphone: true,
    })
    expect(isAllowedPluginMessageOrigin(micPolicy, VALID_ORIGIN)).toBe(true)
    expect(isAllowedPluginMessageOrigin(micPolicy, "null")).toBe(false)
    expect(isAllowedPluginMessageOrigin(micPolicy, "")).toBe(false)
    expect(
      isAllowedPluginMessageOrigin(
        micPolicy,
        "eidos-plugin://00000000-0000-0000-0000-000000000000"
      )
    ).toBe(false)
    expect(isAllowedPluginMessageOrigin(micPolicy, "https://evil.test")).toBe(
      false
    )

    const opaquePolicy = resolvePluginFramePolicy({ url: VALID_URL })
    expect(isAllowedPluginMessageOrigin(opaquePolicy, "null")).toBe(true)
    expect(isAllowedPluginMessageOrigin(opaquePolicy, "")).toBe(true)
    expect(isAllowedPluginMessageOrigin(opaquePolicy, VALID_ORIGIN)).toBe(false)
    expect(
      isAllowedPluginMessageOrigin(opaquePolicy, "https://evil.test")
    ).toBe(false)
  })
})
