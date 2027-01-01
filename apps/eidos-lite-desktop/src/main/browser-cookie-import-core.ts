import crypto from "node:crypto"
import type { CookiesSetDetails } from "electron"

import {
  normalizeHostname,
  type CookieDomainScope,
} from "../shared/browser-site-scope"

export {
  normalizeHostname,
  resolveCookieDomainScope,
} from "../shared/browser-site-scope"
export type { CookieDomainScope } from "../shared/browser-site-scope"

const CHROME_EPOCH_OFFSET_SECONDS = 11_644_473_600n
const MAC_CHROMIUM_IV = Buffer.alloc(16, 0x20)
const FIREFOX_MS_EXPIRY_SCHEMA_VERSION = 16

export type HostOnlyCookieSetDetails = Omit<CookiesSetDetails, "domain"> & {
  readonly domain?: never
}

export type DomainCookieSetDetails = CookiesSetDetails & {
  readonly domain: `.${string}`
}

export type ElectronCookieSetDetails =
  | HostOnlyCookieSetDetails
  | DomainCookieSetDetails

export type RawImportedCookie = {
  host: string
  name: string
  value: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: "unspecified" | "no_restriction" | "lax" | "strict"
  expirationDate?: number
}

export function hostMatchesDomainScope(
  cookieHost: string,
  scope: CookieDomainScope
): boolean {
  const normalizedHost = normalizeHostname(cookieHost)
  if (!normalizedHost) return false
  return scope.matchSubdomains
    ? normalizedHost === scope.domain ||
        normalizedHost.endsWith(`.${scope.domain}`)
    : normalizedHost === scope.domain
}

export function buildElectronCookieUrl(
  rawHost: string,
  cookiePath: string | undefined,
  secure: boolean
): string | null {
  const cleanHost = normalizeHostname(rawHost)
  if (!cleanHost) return null
  const normalizedPath = cookiePath?.startsWith("/") ? cookiePath : "/"
  const urlHost = cleanHost.includes(":") ? `[${cleanHost}]` : cleanHost
  return `${secure ? "https" : "http"}://${urlHost}${normalizedPath}`
}

export type WindowsCookieDecryptResult =
  | { status: "ok"; value: string }
  | { status: "app-bound" }
  | { status: "failed" }

export function extractWindowsDpapiKeyFromLocalState(
  localStateJson: string
): Buffer | null {
  try {
    const parsed = JSON.parse(localStateJson) as {
      os_crypt?: { encrypted_key?: unknown }
    }
    const raw = parsed?.os_crypt?.encrypted_key
    if (typeof raw !== "string" || !raw.trim()) return null
    const decoded = Buffer.from(raw, "base64")
    if (
      decoded.length <= 5 ||
      decoded.subarray(0, 5).toString("ascii") !== "DPAPI"
    ) {
      return null
    }
    return decoded.subarray(5)
  } catch {
    return null
  }
}

export function decryptWindowsChromiumCookieValue(input: {
  plainValue: string
  encryptedValue: Uint8Array | Buffer | null
  hostKey: string
  aesKey: Buffer
  dbMetaVersion?: number
}): WindowsCookieDecryptResult {
  if (input.plainValue) return { status: "ok", value: input.plainValue }
  if (!input.encryptedValue || input.encryptedValue.length === 0)
    return { status: "ok", value: "" }

  const buf = Buffer.isBuffer(input.encryptedValue)
    ? input.encryptedValue
    : Buffer.from(input.encryptedValue)
  if (buf.length < 3) return { status: "failed" }

  const prefix = buf.subarray(0, 3).toString("ascii")
  if (prefix === "v20") return { status: "app-bound" }
  if ((prefix !== "v10" && prefix !== "v11") || buf.length <= 3 + 12 + 16) {
    return { status: "failed" }
  }

  try {
    const nonce = buf.subarray(3, 15)
    const ciphertext = buf.subarray(15, buf.length - 16)
    const authTag = buf.subarray(buf.length - 16)
    const decipher = crypto.createDecipheriv("aes-256-gcm", input.aesKey, nonce)
    decipher.setAuthTag(authTag)
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ])

    if (decrypted.length >= 32) {
      const hostHash = crypto
        .createHash("sha256")
        .update(input.hostKey, "utf8")
        .digest()
      if (decrypted.subarray(0, 32).equals(hostHash)) {
        return { status: "ok", value: decrypted.subarray(32).toString("utf8") }
      }
      if ((input.dbMetaVersion ?? 0) >= 24) return { status: "failed" }
    }
    return { status: "ok", value: decrypted.toString("utf8") }
  } catch {
    return { status: "failed" }
  }
}

export function deriveMacChromiumAesKey(safeStoragePassword: string): Buffer {
  return crypto.pbkdf2Sync(safeStoragePassword, "saltysalt", 1003, 16, "sha1")
}

export function decryptMacChromiumCookieValue(input: {
  plainValue: string
  encryptedValue: Uint8Array | Buffer | null
  hostKey: string
  aesKey: Buffer
  dbMetaVersion?: number
}): string | null {
  if (input.plainValue) return input.plainValue
  if (!input.encryptedValue || input.encryptedValue.length === 0) return ""

  const buf = Buffer.isBuffer(input.encryptedValue)
    ? input.encryptedValue
    : Buffer.from(input.encryptedValue)
  if (buf.length <= 3 || buf.subarray(0, 3).toString("ascii") !== "v10")
    return null

  try {
    const decipher = crypto.createDecipheriv(
      "aes-128-cbc",
      input.aesKey,
      MAC_CHROMIUM_IV
    )
    const decrypted = Buffer.concat([
      decipher.update(buf.subarray(3)),
      decipher.final(),
    ])

    if (decrypted.length >= 32) {
      const hostHash = crypto
        .createHash("sha256")
        .update(input.hostKey, "utf8")
        .digest()
      if (decrypted.subarray(0, 32).equals(hostHash)) {
        return decrypted.subarray(32).toString("utf8")
      }
      if ((input.dbMetaVersion ?? 0) >= 24) return null
    }
    return decrypted.toString("utf8")
  } catch {
    return null
  }
}

export function chromeMicrosToUnixSeconds(
  expiresUtc: number | bigint | null | undefined
): number | undefined {
  if (expiresUtc == null) return undefined
  if (typeof expiresUtc === "bigint") {
    if (expiresUtc <= 0n) return undefined
    const unixSeconds = Number(
      expiresUtc / 1_000_000n - CHROME_EPOCH_OFFSET_SECONDS
    )
    return Number.isSafeInteger(unixSeconds) && unixSeconds > 0
      ? unixSeconds
      : undefined
  }
  if (!Number.isFinite(expiresUtc) || expiresUtc <= 0) return undefined
  const unixSeconds = Math.floor(
    expiresUtc / 1_000_000 - Number(CHROME_EPOCH_OFFSET_SECONDS)
  )
  return unixSeconds > 0 ? unixSeconds : undefined
}

export function firefoxExpiryToUnixSeconds(
  expiry: number | bigint | null | undefined,
  schemaVersion: number
): number | undefined {
  if (expiry == null) return undefined
  if (typeof expiry === "bigint") {
    if (expiry <= 0n) return undefined
    const unixSeconds =
      schemaVersion >= FIREFOX_MS_EXPIRY_SCHEMA_VERSION
        ? Number(expiry / 1000n)
        : Number(expiry)
    return Number.isSafeInteger(unixSeconds) && unixSeconds > 0
      ? unixSeconds
      : undefined
  }
  if (!Number.isFinite(expiry) || expiry <= 0) return undefined
  const unixSeconds =
    schemaVersion >= FIREFOX_MS_EXPIRY_SCHEMA_VERSION
      ? Math.floor(expiry / 1000)
      : Math.floor(expiry)
  return unixSeconds > 0 ? unixSeconds : undefined
}

export function mapCookieSameSiteCode(
  value: number | bigint | null | undefined
): RawImportedCookie["sameSite"] {
  const code = value == null ? NaN : Number(value)
  if (code === 0) return "no_restriction"
  if (code === 1) return "lax"
  if (code === 2) return "strict"
  return "unspecified"
}

export function toElectronCookieSetDetails(
  cookie: RawImportedCookie,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000)
): ElectronCookieSetDetails | null {
  if (!cookie.name || !cookie.host) return null
  if (
    cookie.expirationDate !== undefined &&
    cookie.expirationDate <= nowUnixSeconds
  )
    return null

  const rawHost = cookie.host.trim()
  const cleanHost = normalizeHostname(rawHost)
  const cookiePath = cookie.path?.startsWith("/") ? cookie.path : "/"
  const url = buildElectronCookieUrl(rawHost, cookiePath, cookie.secure)
  if (!cleanHost || !url) return null

  const base = {
    url,
    name: cookie.name,
    value: cookie.value,
    path: cookiePath,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    ...(cookie.expirationDate !== undefined
      ? { expirationDate: cookie.expirationDate }
      : {}),
  }
  return rawHost.startsWith(".")
    ? { ...base, domain: `.${cleanHost}` as `.${string}` }
    : base
}
