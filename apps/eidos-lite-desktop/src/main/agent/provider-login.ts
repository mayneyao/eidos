// Device endpoints come from the SDK's provider response, never the renderer.
// The user sees the destination host before choosing to open it.
const devices = new Map<string, string[]>([
  ["github-copilot", ["github.com"]],
  ["kimi-coding", ["kimi.com", "kimi.ai"]],
  ["meta", ["meta.com", "meta.ai", "facebook.com"]],
  ["xai", ["x.ai", "grok.com"]],
  ["radius", ["pi.dev", "earendil.com", "earendil.works"]],
])
const browsers = new Map([
  ["openai-codex", "https://auth.openai.com/oauth/authorize"],
  ["openrouter", "https://openrouter.ai/auth"],
])
export function loginUrl(
  provider: string,
  raw: string,
  flow: "browser" | "device"
) {
  const url = URL.parse(raw)
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port
  )
    return
  if (flow === "browser")
    return browsers.get(provider) === url.origin + url.pathname
      ? url
      : undefined
  if (
    devices
      .get(provider)
      ?.some(
        (domain) =>
          url.hostname === domain || url.hostname.endsWith("." + domain)
      )
  )
    return url
}
