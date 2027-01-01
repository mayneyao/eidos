import { execFile } from "node:child_process"
import { constants as fsConstants } from "node:fs"
import {
  access,
  copyFile,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
} from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import type { CookiesSetDetails } from "electron"
import {
  browserUrl,
  type BrowserBlockedSource,
  type BrowserExternalProfile,
  type BrowserExternalSourceKind,
  type BrowserImportCookiesResult,
  type BrowserListProfilesResult,
  type BrowserRequestProfileAccessResult,
} from "../shared/sidebar-browser"
import {
  chromeMicrosToUnixSeconds,
  decryptMacChromiumCookieValue,
  decryptWindowsChromiumCookieValue,
  deriveMacChromiumAesKey,
  extractWindowsDpapiKeyFromLocalState,
  firefoxExpiryToUnixSeconds,
  hasWindowsAppBoundEncryption,
  hostMatchesDomainScope,
  mapCookieSameSiteCode,
  parseImportedCookieText,
  resolveCookieDomainScope,
  toElectronCookieSetDetails,
  type CookieDomainScope,
  type RawImportedCookie,
} from "./browser-cookie-import-core"

type SqliteStatement = {
  all: (...params: SQLInputValue[]) => unknown[]
  get: (...params: SQLInputValue[]) => unknown
}

export type CookieImportSqliteDatabase = {
  prepare: (sql: string) => SqliteStatement
  close: () => void
}

type MacChromiumSourceKind = Exclude<BrowserExternalSourceKind, "firefox">

type MacChromiumBrowserSpec = {
  readonly source: MacChromiumSourceKind
  readonly browserName: string
  readonly appNames: readonly string[]
  readonly relativeUserDataDir: string
  readonly keychainService: string
  readonly keychainAccount: string
}

type WinChromiumBrowserSpec = {
  readonly source: MacChromiumSourceKind
  readonly browserName: string
  readonly relativeUserDataDirs: readonly string[]
}

const WIN_CHROMIUM_BROWSERS: readonly WinChromiumBrowserSpec[] = [
  {
    source: "chrome",
    browserName: "Google Chrome",
    relativeUserDataDirs: [path.join("Google", "Chrome", "User Data")],
  },
  {
    source: "edge",
    browserName: "Microsoft Edge",
    relativeUserDataDirs: [path.join("Microsoft", "Edge", "User Data")],
  },
  {
    source: "brave",
    browserName: "Brave",
    relativeUserDataDirs: [
      path.join("BraveSoftware", "Brave-Browser", "User Data"),
    ],
  },
  {
    source: "arc",
    browserName: "Arc",
    relativeUserDataDirs: [
      path.join(
        "Packages",
        "TheBrowserCompany.Arc_ttt1ap7aakyb4",
        "LocalCache",
        "Local",
        "Arc",
        "User Data"
      ),
      path.join("Arc", "User Data"),
    ],
  },
]

const MAC_FIREFOX_APP_NAMES: readonly string[] = ["Firefox.app"]

const MAC_CHROMIUM_BROWSERS: readonly MacChromiumBrowserSpec[] = [
  {
    source: "chrome",
    browserName: "Google Chrome",
    appNames: ["Google Chrome.app"],
    relativeUserDataDir: path.join(
      "Library",
      "Application Support",
      "Google",
      "Chrome"
    ),
    keychainService: "Chrome Safe Storage",
    keychainAccount: "Chrome",
  },
  {
    source: "arc",
    browserName: "Arc",
    appNames: ["Arc.app"],
    relativeUserDataDir: path.join(
      "Library",
      "Application Support",
      "Arc",
      "User Data"
    ),
    keychainService: "Arc Safe Storage",
    keychainAccount: "Arc",
  },
  {
    source: "edge",
    browserName: "Microsoft Edge",
    appNames: ["Microsoft Edge.app"],
    relativeUserDataDir: path.join(
      "Library",
      "Application Support",
      "Microsoft Edge"
    ),
    keychainService: "Microsoft Edge Safe Storage",
    keychainAccount: "Microsoft Edge",
  },
  {
    source: "brave",
    browserName: "Brave",
    appNames: ["Brave Browser.app"],
    relativeUserDataDir: path.join(
      "Library",
      "Application Support",
      "BraveSoftware",
      "Brave-Browser"
    ),
    keychainService: "Brave Safe Storage",
    keychainAccount: "Brave",
  },
]

type ResolvedMacChromiumProfile = BrowserExternalProfile & {
  readonly kind: "mac-chromium"
  readonly source: MacChromiumSourceKind
  readonly cookieDbPath: string
  readonly keychainService: string
  readonly keychainAccount: string
}

type ResolvedWinChromiumProfile = BrowserExternalProfile & {
  readonly kind: "win-chromium"
  readonly source: MacChromiumSourceKind
  readonly userDataDir: string
  readonly cookieDbPath: string
}

type ResolvedFirefoxProfile = BrowserExternalProfile & {
  readonly kind: "firefox"
  readonly source: "firefox"
  readonly cookieDbPath: string
}

type ResolvedExternalProfile =
  | ResolvedMacChromiumProfile
  | ResolvedWinChromiumProfile
  | ResolvedFirefoxProfile

type ChromiumCookieRow = {
  host_key: string
  name: string
  value: string
  encrypted_value: Buffer | Uint8Array | null
  path: string
  expires_utc: number | bigint
  is_secure: number | bigint
  is_httponly: number | bigint
  samesite: number | bigint
}

type FirefoxCookieRow = {
  host: string
  name: string
  value: string
  path: string
  expiry: number | bigint
  isSecure: number | bigint
  isHttpOnly: number | bigint
  sameSite: number | bigint
}

export type CookieTargetSession = {
  cookies: {
    set: (details: CookiesSetDetails) => Promise<void>
    flushStore: () => Promise<void>
  }
}

export type BrowserCookieImportServiceOptions = {
  readonly platform?: NodeJS.Platform
  readonly homeDir?: string
  readonly appDataDir?: string
  readonly localAppDataDir?: string
  readonly isMacAppInstalled?: (appNames: readonly string[]) => Promise<boolean>
  readonly readMacKeychainPassword?: (
    service: string,
    account: string
  ) => Promise<string>
  readonly decryptWindowsDpapi?: (encrypted: Buffer) => Promise<Buffer>
  readonly openSqlite?: (filePath: string) => CookieImportSqliteDatabase
  readonly nowUnixSeconds?: () => number
  readonly translate?: (key: string) => string
}

const KEYCHAIN_DENIED_MESSAGE =
  "macOS Keychain access was denied. Allow access when prompted, or sign in directly in Eidos Lite."
const WIN_DB_LOCKED_MESSAGE =
  "{browser} is currently locking its cookie database. Close {browser} and try again, or sign in directly in Eidos Lite."
const WIN_APP_BOUND_MESSAGE =
  "This browser uses Windows App-Bound Encryption for cookies, which prevents other apps from reading them. Sign in directly in Eidos Lite instead — your session will stay saved."

function formatUnknownError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function isAccessDenied(error: unknown) {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "EPERM" || code === "EACCES"
}

function isFileLockError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "EBUSY" || code === "EACCES" || code === "EPERM"
}

async function fileExists(
  targetPath: string,
  onDenied?: () => void
): Promise<boolean> {
  try {
    await access(targetPath, fsConstants.R_OK)
    return true
  } catch (error) {
    if (isAccessDenied(error)) onDenied?.()
    return false
  }
}

async function winPathExists(
  targetPath: string,
  kind: "file" | "dir"
): Promise<boolean> {
  try {
    const info = await stat(targetPath)
    return kind === "file" ? info.isFile() : info.isDirectory()
  } catch {
    return false
  }
}

function defaultDecryptWindowsDpapi(encrypted: Buffer): Promise<Buffer> {
  const powershell = process.env.SystemRoot
    ? path.join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe"
      )
    : "powershell.exe"
  return new Promise((resolve, reject) => {
    execFile(
      powershell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($env:EIDOS_DPAPI_B64), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser))",
      ],
      {
        timeout: 30_000,
        maxBuffer: 64 * 1024,
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          EIDOS_DPAPI_B64: encrypted.toString("base64"),
        },
      },
      (error, stdout, stderr) => {
        if (!error) {
          const decoded = Buffer.from(stdout.trim(), "base64")
          if (decoded.length > 0) {
            resolve(decoded)
            return
          }
        }
        reject(
          new Error(
            stderr.trim() ||
              (error instanceof Error
                ? error.message
                : "Windows DPAPI decryption failed")
          )
        )
      }
    )
  })
}

function buildScopeSqlWhere(
  column: "host_key" | "host",
  scope: CookieDomainScope
): { sql: string; params: string[] } {
  return scope.matchSubdomains
    ? {
        sql: `(lower(${column}) = ? OR lower(${column}) = ? OR lower(${column}) LIKE ?)`,
        params: [scope.domain, `.${scope.domain}`, `%.${scope.domain}`],
      }
    : {
        sql: `(lower(${column}) = ? OR lower(${column}) = ?)`,
        params: [scope.domain, `.${scope.domain}`],
      }
}

function hasColumn(
  db: CookieImportSqliteDatabase,
  table: "cookies" | "moz_cookies",
  columnName: string
): boolean {
  try {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name?: unknown
    }>
    return rows.some((row) => row.name === columnName)
  } catch {
    return false
  }
}

function defaultReadMacKeychainPassword(
  service: string,
  account: string,
  translate: (key: string) => string
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "/usr/bin/security",
      ["find-generic-password", "-w", "-s", service, "-a", account],
      {
        timeout: 30_000,
        maxBuffer: 64 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout.replace(/\r?\n$/, ""))
          return
        }
        const exitCode =
          typeof (error as NodeJS.ErrnoException & { code?: unknown }).code ===
          "number"
            ? Number((error as { code: number }).code)
            : undefined
        if (exitCode === 128 || exitCode === 36) {
          reject(new Error(translate(KEYCHAIN_DENIED_MESSAGE)))
          return
        }
        reject(
          new Error(
            stderr.trim() ||
              `Keychain lookup failed${exitCode !== undefined ? ` (exit ${exitCode})` : ""}`
          )
        )
      }
    )
  })
}

function defaultOpenSqlite(filePath: string): CookieImportSqliteDatabase {
  return new DatabaseSync(filePath, {
    readOnly: true,
    readBigInts: true,
  })
}

async function withSqliteSnapshot<T>(
  sourceDbPath: string,
  openSqlite: (filePath: string) => CookieImportSqliteDatabase,
  fn: (db: CookieImportSqliteDatabase) => T
): Promise<T> {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "eidos-cookie-import-"))
  const snapshotPath = path.join(tempDir, path.basename(sourceDbPath))
  let db: CookieImportSqliteDatabase | null = null
  try {
    await copyFile(sourceDbPath, snapshotPath)
    for (const suffix of ["-wal", "-shm"]) {
      if (await fileExists(`${sourceDbPath}${suffix}`)) {
        await copyFile(
          `${sourceDbPath}${suffix}`,
          `${snapshotPath}${suffix}`
        ).catch(() => {})
      }
    }
    db = openSqlite(snapshotPath)
    return fn(db)
  } finally {
    try {
      db?.close()
    } catch {}
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}

async function readChromiumProfileNames(
  userDataDir: string
): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  try {
    const parsed = JSON.parse(
      await readFile(path.join(userDataDir, "Local State"), "utf8")
    ) as {
      profile?: {
        info_cache?: Record<string, { name?: unknown; user_name?: unknown }>
      }
    }
    for (const [id, info] of Object.entries(
      parsed?.profile?.info_cache ?? {}
    )) {
      const primary =
        typeof info?.name === "string" && info.name.trim()
          ? info.name.trim()
          : id
      const email =
        typeof info?.user_name === "string" && info.user_name.trim()
          ? info.user_name.trim()
          : ""
      names.set(
        id,
        email && email !== primary ? `${primary} (${email})` : primary
      )
    }
  } catch {}
  return names
}

function parseFirefoxProfilesIni(iniText: string): {
  name: string
  path: string
  isRelative: boolean
  isDefault: boolean
}[] {
  const profiles: {
    name: string
    path: string
    isRelative: boolean
    isDefault: boolean
  }[] = []
  let current: {
    name?: string
    path?: string
    isRelative: boolean
    isDefault: boolean
  } | null = null
  const flush = () => {
    if (current?.path) {
      profiles.push({
        name: current.name || current.path,
        path: current.path,
        isRelative: current.isRelative,
        isDefault: current.isDefault,
      })
    }
    current = null
  }
  for (const rawLine of iniText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith("[") && line.endsWith("]")) {
      flush()
      if (/^Profile\d+$/i.test(line.slice(1, -1))) {
        current = { isRelative: true, isDefault: false }
      }
      continue
    }
    if (!current) continue
    const eq = line.indexOf("=")
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim()
    if (key === "Name") current.name = val
    else if (key === "Path") current.path = val
    else if (key === "IsRelative") current.isRelative = val !== "0"
    else if (key === "Default") current.isDefault = val === "1"
  }
  flush()
  return profiles
}

export class BrowserCookieImportService {
  private readonly platform: NodeJS.Platform
  private readonly homeDir: string
  private readonly appDataDir: string
  private readonly localAppDataDir: string
  private readonly isMacAppInstalled: (
    appNames: readonly string[]
  ) => Promise<boolean>
  private readonly translate: (key: string) => string
  private readonly readMacKeychainPassword: (
    service: string,
    account: string
  ) => Promise<string>
  private readonly decryptWindowsDpapi: (encrypted: Buffer) => Promise<Buffer>
  private readonly openSqlite: (filePath: string) => CookieImportSqliteDatabase
  private readonly nowUnixSeconds: () => number
  private readonly macAesKeyCache = new Map<string, Buffer>()
  private readonly winAesKeyCache = new Map<string, Buffer>()

  constructor(options: BrowserCookieImportServiceOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.homeDir = options.homeDir ?? os.homedir()
    this.appDataDir =
      options.appDataDir ??
      process.env.APPDATA ??
      path.join(this.homeDir, "AppData", "Roaming")
    this.localAppDataDir =
      options.localAppDataDir ??
      process.env.LOCALAPPDATA ??
      path.join(this.homeDir, "AppData", "Local")
    const checkInstalledMacApps =
      this.platform === "darwin" &&
      process.platform === "darwin" &&
      options.homeDir === undefined
    this.isMacAppInstalled =
      options.isMacAppInstalled ??
      (async (appNames) => {
        if (!checkInstalledMacApps) return true
        for (const appName of appNames) {
          if (
            (await winPathExists(path.join("/Applications", appName), "dir")) ||
            (await winPathExists(
              path.join(this.homeDir, "Applications", appName),
              "dir"
            ))
          ) {
            return true
          }
        }
        return false
      })
    this.translate = options.translate ?? ((key) => key)
    this.readMacKeychainPassword =
      options.readMacKeychainPassword ??
      ((service, account) =>
        defaultReadMacKeychainPassword(service, account, this.translate))
    this.decryptWindowsDpapi =
      options.decryptWindowsDpapi ?? defaultDecryptWindowsDpapi
    this.openSqlite = options.openSqlite ?? defaultOpenSqlite
    this.nowUnixSeconds =
      options.nowUnixSeconds ?? (() => Math.floor(Date.now() / 1000))
  }

  async listProfiles(): Promise<BrowserListProfilesResult> {
    try {
      const blocked = new Map<BrowserExternalSourceKind, BrowserBlockedSource>()
      const resolved = await this.discoverProfiles(
        (source, browserName, reason) => {
          blocked.set(source, { source, browserName, reason })
        }
      )
      const filteredBlocked: BrowserBlockedSource[] = []
      for (const item of blocked.values()) {
        if (this.platform === "darwin" && item.reason === "permission-denied") {
          const appNames =
            item.source === "firefox"
              ? MAC_FIREFOX_APP_NAMES
              : (MAC_CHROMIUM_BROWSERS.find((b) => b.source === item.source)
                  ?.appNames ?? [])
          if (appNames.length > 0 && !(await this.isMacAppInstalled(appNames)))
            continue
        }
        filteredBlocked.push(item)
      }
      return {
        ok: true,
        ...(filteredBlocked.length > 0
          ? { blockedBrowsers: filteredBlocked }
          : {}),
        profiles: resolved.map(
          ({ source, browserName, profileId, profileName }) => ({
            source,
            browserName,
            profileId,
            profileName,
          })
        ),
      }
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) }
    }
  }

  async requestProfileAccess(
    source: BrowserExternalSourceKind
  ): Promise<BrowserRequestProfileAccessResult> {
    try {
      let granted = false
      if (this.platform === "darwin") {
        const targetDir =
          source === "firefox"
            ? path.join(
                this.homeDir,
                "Library",
                "Application Support",
                "Firefox"
              )
            : (() => {
                const spec = MAC_CHROMIUM_BROWSERS.find(
                  (item) => item.source === source
                )
                return spec
                  ? path.join(this.homeDir, spec.relativeUserDataDir)
                  : null
              })()
        if (targetDir) {
          try {
            // Directly invoke readdir (open(2)) instead of access(2) so macOS
            // TCC treats this as an interactive access and can show its native
            // consent prompt for kTCCServiceSystemPolicyAppDataDetailed.
            await readdir(targetDir, { withFileTypes: true })
            granted = true
          } catch (error) {
            if (!isAccessDenied(error)) {
              granted = false
            }
          }
        }
      }
      const listed = await this.listProfiles()
      if (!listed.ok) return listed
      return {
        ok: true,
        granted,
        profiles: listed.profiles,
        ...(listed.blockedBrowsers
          ? { blockedBrowsers: listed.blockedBrowsers }
          : {}),
      }
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) }
    }
  }

  async importCookiesFromText(input: {
    url: string
    text: string
    targetSession: CookieTargetSession
    onImported?: () => void
    isCurrent?: () => boolean
  }): Promise<BrowserImportCookiesResult> {
    const isStale = (): boolean => {
      if (!input.isCurrent) return false
      try {
        return !input.isCurrent()
      } catch {
        return true
      }
    }
    const cancelled = (): BrowserImportCookiesResult => ({
      ok: false,
      error: this.translate("The page changed. Please try again."),
    })
    if (isStale()) return cancelled()

    const validUrl = browserUrl(input.url)
    const targetScope = validUrl
      ? resolveCookieDomainScope(new URL(validUrl).hostname)
      : null
    if (!targetScope) {
      return {
        ok: false,
        error: this.translate(
          "Cookie import is only available for HTTP or HTTPS pages."
        ),
      }
    }

    if (typeof input.text !== "string" || input.text.length > 512 * 1024) {
      return {
        ok: false,
        error: this.translate(
          "No valid cookies found. Paste Cookie-Editor JSON or Netscape cookies.txt."
        ),
      }
    }

    const rawCookies = parseImportedCookieText(input.text, targetScope.domain)
    if (rawCookies.length === 0) {
      return {
        ok: false,
        error: this.translate(
          "No valid cookies found. Paste Cookie-Editor JSON or Netscape cookies.txt."
        ),
      }
    }

    const nowSec = this.nowUnixSeconds()
    let importedCount = 0
    let skippedCount = 0

    for (const cookie of rawCookies) {
      if (isStale()) return cancelled()
      const details = hostMatchesDomainScope(cookie.host, targetScope)
        ? toElectronCookieSetDetails(cookie, nowSec)
        : null
      if (!details) {
        skippedCount += 1
        continue
      }
      try {
        await input.targetSession.cookies.set(details)
        importedCount += 1
      } catch {
        if (isStale()) return cancelled()
        skippedCount += 1
      }
    }

    if (importedCount > 0) {
      if (isStale()) return cancelled()
      await input.targetSession.cookies.flushStore()
      if (isStale()) return cancelled()
      input.onImported?.()
    }

    return {
      ok: true,
      domain: targetScope.domain,
      importedCount,
      skippedCount,
      browserName: "Cookies",
      profileName: "",
    }
  }

  async importCookiesForUrl(input: {
    source: BrowserExternalSourceKind
    profileId: string
    url: string
    targetSession: CookieTargetSession
    onImported?: () => void
    isCurrent?: () => boolean
  }): Promise<BrowserImportCookiesResult> {
    const isStale = (): boolean => {
      if (!input.isCurrent) return false
      try {
        return !input.isCurrent()
      } catch {
        return true
      }
    }
    const cancelled = (): BrowserImportCookiesResult => ({
      ok: false,
      error: this.translate("The page changed. Please try again."),
    })
    if (isStale()) return cancelled()

    const validUrl = browserUrl(input.url)
    const targetScope = validUrl
      ? resolveCookieDomainScope(new URL(validUrl).hostname)
      : null
    if (!targetScope) {
      return {
        ok: false,
        error: this.translate(
          "Cookie import is only available for HTTP or HTTPS pages."
        ),
      }
    }

    const profile = (await this.discoverProfiles()).find(
      (candidate) =>
        candidate.source === input.source &&
        candidate.profileId === input.profileId
    )
    if (isStale()) return cancelled()
    if (!profile) {
      return {
        ok: false,
        error: this.translate(
          "The selected browser profile could not be found."
        ),
      }
    }

    let rawCookies: RawImportedCookie[]
    try {
      rawCookies =
        profile.kind === "firefox"
          ? await this.readFirefoxCookies(profile.cookieDbPath, targetScope)
          : profile.kind === "win-chromium"
            ? await this.readWindowsChromiumCookies(profile, targetScope)
            : await this.readMacChromiumCookies(profile, targetScope)
    } catch (error) {
      if (isStale()) return cancelled()
      return { ok: false, error: formatUnknownError(error) }
    }
    if (isStale()) return cancelled()

    const nowSec = this.nowUnixSeconds()
    let importedCount = 0
    let skippedCount = 0

    for (const cookie of rawCookies) {
      if (isStale()) return cancelled()
      const details = hostMatchesDomainScope(cookie.host, targetScope)
        ? toElectronCookieSetDetails(cookie, nowSec)
        : null
      if (!details) {
        skippedCount += 1
        continue
      }
      try {
        await input.targetSession.cookies.set(details)
        importedCount += 1
      } catch {
        if (isStale()) return cancelled()
        skippedCount += 1
      }
    }

    if (importedCount > 0) {
      if (isStale()) return cancelled()
      await input.targetSession.cookies.flushStore()
      if (isStale()) return cancelled()
      input.onImported?.()
    }

    return {
      ok: true,
      domain: targetScope.domain,
      importedCount,
      skippedCount,
      browserName: profile.browserName,
      profileName: profile.profileName,
    }
  }

  private async discoverProfiles(
    onBlocked?: (
      source: BrowserExternalSourceKind,
      name: string,
      reason: BrowserBlockedSource["reason"]
    ) => void
  ): Promise<ResolvedExternalProfile[]> {
    const results: ResolvedExternalProfile[] = []
    if (this.platform === "darwin") {
      for (const spec of MAC_CHROMIUM_BROWSERS) {
        results.push(
          ...(await this.discoverMacChromiumProfiles(spec, () =>
            onBlocked?.(spec.source, spec.browserName, "permission-denied")
          ))
        )
      }
    } else if (this.platform === "win32") {
      for (const spec of WIN_CHROMIUM_BROWSERS) {
        results.push(
          ...(await this.discoverWinChromiumProfiles(
            spec,
            () =>
              onBlocked?.(spec.source, spec.browserName, "permission-denied"),
            () =>
              onBlocked?.(spec.source, spec.browserName, "app-bound-encryption")
          ))
        )
      }
    }
    results.push(
      ...(await this.discoverFirefoxProfiles(() =>
        onBlocked?.("firefox", "Firefox", "permission-denied")
      ))
    )
    return results
  }

  private async discoverMacChromiumProfiles(
    spec: MacChromiumBrowserSpec,
    onDenied: () => void
  ): Promise<ResolvedMacChromiumProfile[]> {
    const userDataDir = path.join(this.homeDir, spec.relativeUserDataDir)
    if (!(await fileExists(userDataDir, onDenied))) return []

    const names = await readChromiumProfileNames(userDataDir)
    const entries = await readdir(userDataDir, { withFileTypes: true }).catch(
      (error) => {
        if (isAccessDenied(error)) onDenied()
        return []
      }
    )
    const dirNames = new Set(
      entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    )
    const knownProfileIds = new Set<string>()
    for (const dirName of dirNames) {
      if (dirName === "Default" || /^Profile \d+$/.test(dirName)) {
        knownProfileIds.add(dirName)
      }
    }
    for (const cachedId of names.keys()) {
      if (
        cachedId !== "System Profile" &&
        cachedId !== "Guest Profile" &&
        dirNames.has(cachedId)
      ) {
        knownProfileIds.add(cachedId)
      }
    }
    const profileIds = [...knownProfileIds].sort((a, b) =>
      a === "Default"
        ? -1
        : b === "Default"
          ? 1
          : a.localeCompare(b, undefined, { numeric: true })
    )

    const profiles: ResolvedMacChromiumProfile[] = []
    for (const profileId of profileIds) {
      const directCookieDb = path.join(userDataDir, profileId, "Cookies")
      const networkCookieDb = path.join(
        userDataDir,
        profileId,
        "Network",
        "Cookies"
      )
      const cookieDbPath = (await fileExists(directCookieDb, onDenied))
        ? directCookieDb
        : (await fileExists(networkCookieDb, onDenied))
          ? networkCookieDb
          : null
      if (!cookieDbPath) continue
      profiles.push({
        kind: "mac-chromium",
        source: spec.source,
        browserName: spec.browserName,
        profileId,
        profileName: names.get(profileId) ?? profileId,
        cookieDbPath,
        keychainService: spec.keychainService,
        keychainAccount: spec.keychainAccount,
      })
    }
    return profiles
  }

  private async discoverWinChromiumProfiles(
    spec: WinChromiumBrowserSpec,
    onDenied: () => void,
    onAppBound: () => void
  ): Promise<ResolvedWinChromiumProfile[]> {
    let userDataDir: string | null = null
    for (const relativeDir of spec.relativeUserDataDirs) {
      const candidate = path.join(this.localAppDataDir, relativeDir)
      if (await winPathExists(candidate, "dir")) {
        userDataDir = candidate
        break
      }
    }
    if (!userDataDir) return []

    const localStateText = await readFile(
      path.join(userDataDir, "Local State"),
      "utf8"
    ).catch(() => "")
    if (localStateText && hasWindowsAppBoundEncryption(localStateText)) {
      onAppBound()
      return []
    }

    const names = await readChromiumProfileNames(userDataDir)
    const entries = await readdir(userDataDir, { withFileTypes: true }).catch(
      (error) => {
        if (isAccessDenied(error)) onDenied()
        return []
      }
    )
    const dirNames = new Set(
      entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    )
    const knownProfileIds = new Set<string>()
    for (const dirName of dirNames) {
      if (dirName === "Default" || /^Profile \d+$/.test(dirName)) {
        knownProfileIds.add(dirName)
      }
    }
    for (const cachedId of names.keys()) {
      if (
        cachedId !== "System Profile" &&
        cachedId !== "Guest Profile" &&
        dirNames.has(cachedId)
      ) {
        knownProfileIds.add(cachedId)
      }
    }
    const profileIds = [...knownProfileIds].sort((a, b) =>
      a === "Default"
        ? -1
        : b === "Default"
          ? 1
          : a.localeCompare(b, undefined, { numeric: true })
    )

    const profiles: ResolvedWinChromiumProfile[] = []
    for (const profileId of profileIds) {
      const networkCookieDb = path.join(
        userDataDir,
        profileId,
        "Network",
        "Cookies"
      )
      const legacyCookieDb = path.join(userDataDir, profileId, "Cookies")
      const cookieDbPath = (await winPathExists(networkCookieDb, "file"))
        ? networkCookieDb
        : (await winPathExists(legacyCookieDb, "file"))
          ? legacyCookieDb
          : null
      if (!cookieDbPath) continue
      profiles.push({
        kind: "win-chromium",
        source: spec.source,
        browserName: spec.browserName,
        profileId,
        profileName: names.get(profileId) ?? profileId,
        userDataDir,
        cookieDbPath,
      })
    }
    return profiles
  }

  private async discoverFirefoxProfiles(
    onDenied: () => void
  ): Promise<ResolvedFirefoxProfile[]> {
    const baseDir =
      this.platform === "darwin"
        ? path.join(this.homeDir, "Library", "Application Support", "Firefox")
        : this.platform === "win32"
          ? path.join(this.appDataDir, "Mozilla", "Firefox")
          : path.join(this.homeDir, ".mozilla", "firefox")
    if (!(await fileExists(baseDir, onDenied))) return []

    try {
      const parsed = parseFirefoxProfilesIni(
        await readFile(path.join(baseDir, "profiles.ini"), "utf8")
      )
      parsed.sort(
        (left, right) => Number(right.isDefault) - Number(left.isDefault)
      )
      const profiles: ResolvedFirefoxProfile[] = []
      for (const entry of parsed) {
        const profileDir = entry.isRelative
          ? path.resolve(baseDir, entry.path)
          : entry.path
        const cookieDbPath = path.join(profileDir, "cookies.sqlite")
        if (!(await fileExists(cookieDbPath, onDenied))) continue
        profiles.push({
          kind: "firefox",
          source: "firefox",
          browserName: "Firefox",
          profileId: path.basename(profileDir),
          profileName: entry.name,
          cookieDbPath,
        })
      }
      return profiles
    } catch (error) {
      if (isAccessDenied(error)) onDenied()
      return []
    }
  }

  private async getWinChromiumAesKey(userDataDir: string): Promise<Buffer> {
    const cached = this.winAesKeyCache.get(userDataDir)
    if (cached) return cached
    const localStateText = await readFile(
      path.join(userDataDir, "Local State"),
      "utf8"
    )
    const encryptedKey = extractWindowsDpapiKeyFromLocalState(localStateText)
    if (!encryptedKey) {
      throw new Error(
        "Could not read the browser encryption key from Local State."
      )
    }
    const key = await this.decryptWindowsDpapi(encryptedKey)
    this.winAesKeyCache.set(userDataDir, key)
    return key
  }

  private async readWindowsChromiumCookies(
    profile: ResolvedWinChromiumProfile,
    targetScope: CookieDomainScope
  ): Promise<RawImportedCookie[]> {
    const aesKey = await this.getWinChromiumAesKey(profile.userDataDir)
    const where = buildScopeSqlWhere("host_key", targetScope)

    let snapshotResult: {
      cookies: RawImportedCookie[]
      appBoundCount: number
    }
    try {
      snapshotResult = await withSqliteSnapshot(
        profile.cookieDbPath,
        this.openSqlite,
        (db) => {
          const metaRow = db
            .prepare("SELECT value FROM meta WHERE key = 'version' LIMIT 1")
            .get() as { value?: string | number | bigint } | undefined
          const dbMetaVersion = Number(metaRow?.value ?? 0) || 0
          const hasPartitionKey = hasColumn(db, "cookies", "top_frame_site_key")
          const partitionFilter = hasPartitionKey
            ? " AND (top_frame_site_key IS NULL OR top_frame_site_key = '')"
            : ""

          const rows = db
            .prepare(
              `SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite
               FROM cookies
               WHERE ${where.sql}${partitionFilter}`
            )
            .all(...where.params) as ChromiumCookieRow[]

          const cookies: RawImportedCookie[] = []
          let appBoundCount = 0
          for (const row of rows) {
            const result = decryptWindowsChromiumCookieValue({
              plainValue: row.value ?? "",
              encryptedValue: row.encrypted_value,
              hostKey: row.host_key,
              aesKey,
              dbMetaVersion,
            })
            if (result.status === "app-bound") {
              appBoundCount += 1
              continue
            }
            if (result.status !== "ok") continue
            cookies.push({
              host: row.host_key,
              name: row.name,
              value: result.value,
              path: row.path || "/",
              secure: Boolean(row.is_secure),
              httpOnly: Boolean(row.is_httponly),
              sameSite: mapCookieSameSiteCode(row.samesite),
              expirationDate: chromeMicrosToUnixSeconds(row.expires_utc),
            })
          }
          return { cookies, appBoundCount }
        }
      )
    } catch (error) {
      if (isFileLockError(error)) {
        throw new Error(
          this.translate(WIN_DB_LOCKED_MESSAGE).replace(
            /\{browser\}/g,
            profile.browserName
          )
        )
      }
      throw error
    }

    if (
      snapshotResult.cookies.length === 0 &&
      snapshotResult.appBoundCount > 0
    ) {
      throw new Error(this.translate(WIN_APP_BOUND_MESSAGE))
    }
    return snapshotResult.cookies
  }

  private async getMacChromiumAesKey(
    service: string,
    account: string
  ): Promise<Buffer> {
    const cacheKey = `${service}\0${account}`
    const cached = this.macAesKeyCache.get(cacheKey)
    if (cached) return cached
    const key = deriveMacChromiumAesKey(
      await this.readMacKeychainPassword(service, account)
    )
    this.macAesKeyCache.set(cacheKey, key)
    return key
  }

  private async readMacChromiumCookies(
    profile: ResolvedMacChromiumProfile,
    targetScope: CookieDomainScope
  ): Promise<RawImportedCookie[]> {
    const aesKey = await this.getMacChromiumAesKey(
      profile.keychainService,
      profile.keychainAccount
    )
    const where = buildScopeSqlWhere("host_key", targetScope)

    return await withSqliteSnapshot(
      profile.cookieDbPath,
      this.openSqlite,
      (db) => {
        const metaRow = db
          .prepare("SELECT value FROM meta WHERE key = 'version' LIMIT 1")
          .get() as { value?: string | number | bigint } | undefined
        const dbMetaVersion = Number(metaRow?.value ?? 0) || 0
        const hasPartitionKey = hasColumn(db, "cookies", "top_frame_site_key")
        const partitionFilter = hasPartitionKey
          ? " AND (top_frame_site_key IS NULL OR top_frame_site_key = '')"
          : ""

        const rows = db
          .prepare(
            `SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite
             FROM cookies
             WHERE ${where.sql}${partitionFilter}`
          )
          .all(...where.params) as ChromiumCookieRow[]

        const cookies: RawImportedCookie[] = []
        for (const row of rows) {
          const decrypted = decryptMacChromiumCookieValue({
            plainValue: row.value ?? "",
            encryptedValue: row.encrypted_value,
            hostKey: row.host_key,
            aesKey,
            dbMetaVersion,
          })
          if (decrypted === null) continue
          cookies.push({
            host: row.host_key,
            name: row.name,
            value: decrypted,
            path: row.path || "/",
            secure: Boolean(row.is_secure),
            httpOnly: Boolean(row.is_httponly),
            sameSite: mapCookieSameSiteCode(row.samesite),
            expirationDate: chromeMicrosToUnixSeconds(row.expires_utc),
          })
        }
        return cookies
      }
    )
  }

  private async readFirefoxCookies(
    cookieDbPath: string,
    targetScope: CookieDomainScope
  ): Promise<RawImportedCookie[]> {
    const where = buildScopeSqlWhere("host", targetScope)
    return await withSqliteSnapshot(cookieDbPath, this.openSqlite, (db) => {
      const versionRow = db.prepare("PRAGMA user_version").get() as
        | { user_version?: number | bigint }
        | undefined
      const schemaVersion = Number(versionRow?.user_version ?? 0) || 0
      const hasOriginAttributes = hasColumn(
        db,
        "moz_cookies",
        "originAttributes"
      )
      const originFilter = hasOriginAttributes
        ? " AND (originAttributes IS NULL OR originAttributes = '')"
        : ""

      const rows = db
        .prepare(
          `SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite
           FROM moz_cookies
           WHERE ${where.sql}${originFilter}`
        )
        .all(...where.params) as FirefoxCookieRow[]

      return rows.map((row) => ({
        host: row.host,
        name: row.name,
        value: row.value ?? "",
        path: row.path || "/",
        secure: Boolean(row.isSecure),
        httpOnly: Boolean(row.isHttpOnly),
        sameSite: mapCookieSameSiteCode(row.sameSite),
        expirationDate: firefoxExpiryToUnixSeconds(row.expiry, schemaVersion),
      }))
    })
  }
}
