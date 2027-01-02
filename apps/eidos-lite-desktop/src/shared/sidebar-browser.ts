export type BrowserExternalSourceKind =
  | "chrome"
  | "arc"
  | "edge"
  | "brave"
  | "firefox"

export type BrowserExternalProfile = {
  source: BrowserExternalSourceKind
  browserName: string
  profileId: string
  profileName: string
}

export type BrowserBlockedSource = {
  source: BrowserExternalSourceKind
  browserName: string
  reason: "permission-denied" | "app-bound-encryption"
}

export type BrowserListProfilesResult =
  | {
      ok: true
      profiles: BrowserExternalProfile[]
      blockedBrowsers?: BrowserBlockedSource[]
    }
  | { ok: false; error: string }

export type BrowserRequestProfileAccessResult =
  | {
      ok: true
      granted: boolean
      profiles: BrowserExternalProfile[]
      blockedBrowsers?: BrowserBlockedSource[]
    }
  | { ok: false; error: string }

export type BrowserImportCookiesRequest = {
  space: string
  id: string
  source: BrowserExternalSourceKind
  profileId: string
  url: string
}

export type BrowserImportCookieTextRequest = {
  space: string
  id: string
  url: string
  text: string
}

export type BrowserImportCookiesResult =
  | {
      ok: true
      domain: string
      importedCount: number
      skippedCount: number
      browserName: string
      profileName: string
    }
  | { ok: false; error: string }

export type BrowserClearSiteDataRequest = {
  space: string
  id: string
  url: string
}

export type BrowserClearSiteDataResult =
  | { ok: true; domain: string; clearedCount: number }
  | { ok: false; error: string }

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
  | { type: "translate-hover" }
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
