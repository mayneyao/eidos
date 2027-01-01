import { parse as parseTld } from "tldts"

export type CookieDomainScope = {
  readonly domain: string
  readonly matchSubdomains: boolean
}

export function normalizeHostname(rawHost: string): string {
  const trimmed = rawHost
    .trim()
    .toLowerCase()
    .replace(/^\.+/, "")
    .replace(/\.+$/, "")
  return trimmed.startsWith("[") && trimmed.endsWith("]")
    ? trimmed.slice(1, -1)
    : trimmed
}

export function resolveCookieDomainScope(
  rawHostname: string
): CookieDomainScope | null {
  const host = normalizeHostname(rawHostname)
  if (!host) return null
  const parsed = parseTld(host, {
    allowPrivateDomains: true,
    allowIcannDomains: true,
  })
  if (parsed.domain && (parsed.isIcann || parsed.isPrivate)) {
    return { domain: parsed.domain, matchSubdomains: true }
  }
  return { domain: host, matchSubdomains: false }
}
