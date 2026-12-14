export type BrowserCommand = { space: string } & (
  | { action: "retain"; ids: string[] }
  | ({ id: string } & (
      | {
          action: "mount"
          ticket: string
          url: string
        }
      | { action: "activate"; chat: boolean }
      | { action: "navigate"; url: string }
      | { action: "hide" | "back" | "forward" | "reload" | "stop" | "external" }
    ))
)
export type BrowserPage = { url: string; title: string }
export type BrowserEvent = { id: string } & (
  | { type: "favicon"; icon?: string }
  | {
      type: "state"
      page: BrowserPage
      back: boolean
      forward: boolean
      loading: boolean
      error?: string
    }
  | { type: "share"; page: BrowserPage; quote: string; side: boolean }
  | { type: "address" | "new"; url: string }
)
export function browserUrl(value: unknown, infer = false): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    /[\x00-\x1f\\]/.test(value)
  )
    return
  let input = value.trim()
  if (infer && !/^https?:\/\//i.test(input)) {
    const host = input.split(/[/?#]/)[0]
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host))
      input = "http://" + input
    else if (/^[^\s:@.]+(?:\.[^\s:@.]+)+(:\d+)?$/u.test(host))
      input = "https://" + input
    else return
  }
  if (!/^https?:\/\/[^/]/i.test(input)) return
  try {
    const url = new URL(input)
    if (!url.username && !url.password && url.hostname) return url.href
  } catch {
    return
  }
}
// Don't put URL credentials, query parameters or fragments in model input.
export function sourcePage(page: BrowserPage): BrowserPage {
  const url = new URL(page.url)
  const clean = url.origin + url.pathname
  return {
    url: clean,
    title:
      page.title.includes("?") || page.title.includes("#")
        ? url.host
        : page.title.slice(0, 180),
  }
}
