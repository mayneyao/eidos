import type { PluginOpenResult } from "./plugins"

const PLUGIN_INSTANCE_URL_PATTERN =
  /^eidos-plugin:\/\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/index\.html$/

export interface ParsedPluginInstanceUrl {
  url: string
  resource: string
  origin: string
}

export function parsePluginInstanceUrl(
  url: string | undefined | null
): ParsedPluginInstanceUrl | null {
  if (typeof url !== "string") return null
  const match = PLUGIN_INSTANCE_URL_PATTERN.exec(url)
  if (!match) return null
  try {
    const parsed = new URL(url)
    if (
      parsed.protocol !== "eidos-plugin:" ||
      parsed.hostname !== match[1] ||
      parsed.pathname !== "/index.html" ||
      parsed.search ||
      parsed.hash ||
      parsed.port ||
      parsed.username ||
      parsed.password ||
      parsed.href !== url
    ) {
      return null
    }
    const resource = match[1]!
    return {
      url,
      resource,
      origin: `eidos-plugin://${resource}`,
    }
  } catch {
    return null
  }
}

export const PLUGIN_IFRAME_SANDBOX_DEFAULT = "allow-scripts"
export const PLUGIN_IFRAME_SANDBOX_MICROPHONE =
  "allow-scripts allow-same-origin"

export const PLUGIN_IFRAME_ALLOW_DEFAULT =
  "fullscreen; camera 'none'; display-capture 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; usb 'none'; serial 'none'; bluetooth 'none'"
export const PLUGIN_IFRAME_ALLOW_MICROPHONE =
  "fullscreen; camera 'none'; display-capture 'none'; microphone 'src'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; usb 'none'; serial 'none'; bluetooth 'none'"

export interface PluginFramePolicy {
  /** True only when main explicitly sets microphone: true and url is a valid per-instance UUID URL. */
  microphoneEligible: boolean
  /** True when the current iframe mount grants microphone access (eligible and not revoked). */
  microphoneGranted: boolean
  sandbox: string
  allow: string
  /** Exact expected origin for postMessage when allow-same-origin is active; null for opaque sandbox. */
  origin: string | null
  /** Target origin for host-to-guest postMessage ("*" only for opaque sandbox). */
  postMessageTargetOrigin: string
}

export function resolvePluginFramePolicy(
  instance: Pick<
    NonNullable<PluginOpenResult["instance"]>,
    "url" | "microphone"
  >,
  microphoneRevoked = false
): PluginFramePolicy {
  const parsed = parsePluginInstanceUrl(instance.url)
  const microphoneEligible = instance.microphone === true && parsed !== null
  const microphoneGranted = microphoneEligible && !microphoneRevoked
  if (microphoneGranted && parsed) {
    return {
      microphoneEligible: true,
      microphoneGranted: true,
      sandbox: PLUGIN_IFRAME_SANDBOX_MICROPHONE,
      allow: PLUGIN_IFRAME_ALLOW_MICROPHONE,
      origin: parsed.origin,
      postMessageTargetOrigin: parsed.origin,
    }
  }
  return {
    microphoneEligible,
    microphoneGranted: false,
    sandbox: PLUGIN_IFRAME_SANDBOX_DEFAULT,
    allow: PLUGIN_IFRAME_ALLOW_DEFAULT,
    origin: null,
    postMessageTargetOrigin: "*",
  }
}

export function isAllowedPluginMessageOrigin(
  policy: Pick<PluginFramePolicy, "origin">,
  eventOrigin: string
): boolean {
  if (policy.origin !== null) {
    return eventOrigin === policy.origin
  }
  // Opaque sandbox ("allow-scripts") reports "null" in Chromium; jsdom leaves
  // omitted MessageEvent origins as "".
  return eventOrigin === "null" || eventOrigin === ""
}
