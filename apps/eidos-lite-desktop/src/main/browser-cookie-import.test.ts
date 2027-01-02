import crypto from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { CookiesSetDetails } from "electron"
import { describe, expect, it } from "vitest"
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
} from "./browser-cookie-import-core"
import { BrowserCookieImportService } from "./browser-cookie-import-service"

function encryptMacChromiumV10(
  plaintext: string,
  aesKey: Buffer,
  hostKeyForV24: string | null = null
): Buffer {
  const iv = Buffer.alloc(16, 0x20)
  const payload = hostKeyForV24
    ? Buffer.concat([
        crypto.createHash("sha256").update(hostKeyForV24, "utf8").digest(),
        Buffer.from(plaintext, "utf8"),
      ])
    : Buffer.from(plaintext, "utf8")
  const cipher = crypto.createCipheriv("aes-128-cbc", aesKey, iv)
  return Buffer.concat([
    Buffer.from("v10", "ascii"),
    cipher.update(payload),
    cipher.final(),
  ])
}

describe("browser cookie import core", () => {
  it("scopes domains via PSL to isolate private suffixes and falls back to exact host when unregistrable", () => {
    const blogA = resolveCookieDomainScope("a.blogspot.com")
    expect(blogA).toEqual({ domain: "a.blogspot.com", matchSubdomains: true })
    expect(hostMatchesDomainScope("sub.a.blogspot.com", blogA!)).toBe(true)
    expect(hostMatchesDomainScope("b.blogspot.com", blogA!)).toBe(false)
    expect(hostMatchesDomainScope(".blogspot.com", blogA!)).toBe(false)

    expect(resolveCookieDomainScope("shop.example.com.pk")).toEqual({
      domain: "example.com.pk",
      matchSubdomains: true,
    })
    expect(resolveCookieDomainScope("gist.github.com")).toEqual({
      domain: "github.com",
      matchSubdomains: true,
    })

    const bareSuffix = resolveCookieDomainScope("co.uk")
    expect(bareSuffix).toEqual({ domain: "co.uk", matchSubdomains: false })
    expect(hostMatchesDomainScope("bank.co.uk", bareSuffix!)).toBe(false)

    expect(resolveCookieDomainScope("192.168.1.42")).toEqual({
      domain: "192.168.1.42",
      matchSubdomains: false,
    })
    expect(resolveCookieDomainScope("[fe80::1]")).toEqual({
      domain: "fe80::1",
      matchSubdomains: false,
    })
    expect(resolveCookieDomainScope("nas.local")).toEqual({
      domain: "nas.local",
      matchSubdomains: false,
    })
    expect(resolveCookieDomainScope("localhost")).toEqual({
      domain: "localhost",
      matchSubdomains: false,
    })
  })

  it("decrypts macOS Chromium v10 legacy and Chrome 130+ v24 rows and rejects mismatched or non-v10 payloads", () => {
    const aesKey = deriveMacChromiumAesKey("test-safe-storage-secret")
    const legacyCipher = encryptMacChromiumV10("legacy-session-token", aesKey)
    expect(
      decryptMacChromiumCookieValue({
        plainValue: "",
        encryptedValue: legacyCipher,
        hostKey: ".github.com",
        aesKey,
        dbMetaVersion: 23,
      })
    ).toBe("legacy-session-token")

    const v24Cipher = encryptMacChromiumV10(
      "modern-session-token",
      aesKey,
      ".github.com"
    )
    expect(
      decryptMacChromiumCookieValue({
        plainValue: "",
        encryptedValue: v24Cipher,
        hostKey: ".github.com",
        aesKey,
        dbMetaVersion: 24,
      })
    ).toBe("modern-session-token")

    expect(
      decryptMacChromiumCookieValue({
        plainValue: "",
        encryptedValue: v24Cipher,
        hostKey: ".evil.example",
        aesKey,
        dbMetaVersion: 24,
      })
    ).toBeNull()

    expect(
      decryptMacChromiumCookieValue({
        plainValue: "",
        encryptedValue: Buffer.from("v20encrypted-windows-appbound", "ascii"),
        hostKey: ".github.com",
        aesKey,
        dbMetaVersion: 24,
      })
    ).toBeNull()
  })

  it("converts Chromium 64-bit BigInt micros, Firefox v16 ms expiry, SameSite BigInts, and preserves host-only cookies", () => {
    const now = 1_800_000_000
    const chromeMicros = (BigInt(now + 3600) + 11_644_473_600n) * 1_000_000n
    expect(chromeMicros > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true)
    expect(chromeMicrosToUnixSeconds(chromeMicros)).toBe(now + 3600)
    expect(chromeMicrosToUnixSeconds(0n)).toBeUndefined()

    expect(firefoxExpiryToUnixSeconds(BigInt((now + 3600) * 1000), 16)).toBe(
      now + 3600
    )
    expect(firefoxExpiryToUnixSeconds(BigInt(now + 3600), 15)).toBe(now + 3600)

    expect(mapCookieSameSiteCode(0n)).toBe("no_restriction")
    expect(mapCookieSameSiteCode(1n)).toBe("lax")
    expect(mapCookieSameSiteCode(2n)).toBe("strict")
    expect(mapCookieSameSiteCode(-1n)).toBe("unspecified")

    const hostOnly = toElectronCookieSetDetails(
      {
        host: "github.com",
        name: "__Host-user_session_same_site",
        value: "abc",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        expirationDate: now + 3600,
      },
      now
    )
    expect(hostOnly).toBeTruthy()
    expect(hostOnly?.url).toBe("https://github.com/")
    expect("domain" in hostOnly!).toBe(false)

    const domainCookie = toElectronCookieSetDetails(
      {
        host: ".github.com",
        name: "user_session",
        value: "xyz",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        expirationDate: now + 3600,
      },
      now
    )
    expect(domainCookie).toBeTruthy()
    expect(domainCookie?.url).toBe("https://github.com/")
    expect(domainCookie?.domain).toBe(".github.com")

    const expired = toElectronCookieSetDetails(
      {
        host: ".github.com",
        name: "old",
        value: "stale",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        expirationDate: now - 10,
      },
      now
    )
    expect(expired).toBeNull()
  })
})

describe("BrowserCookieImportService", () => {
  it("discovers Chrome and Firefox profiles without Keychain prompts and imports scoped cookies from real node:sqlite snapshots", async () => {
    const fixtureRoot = await mkdtemp(
      path.join(os.tmpdir(), "eidos-cookie-test-")
    )
    let chromeDb: DatabaseSync | null = null
    let ffDb: DatabaseSync | null = null

    try {
      const now = 1_800_000_000
      const safeStoragePassword = "fixture-chrome-password"
      const aesKey = deriveMacChromiumAesKey(safeStoragePassword)
      const futureChromeMicros =
        (BigInt(now + 7200) + 11_644_473_600n) * 1_000_000n

      const chromeUserData = path.join(
        fixtureRoot,
        "Library",
        "Application Support",
        "Google",
        "Chrome"
      )
      const chromeDefault = path.join(chromeUserData, "Default")
      await mkdir(chromeDefault, { recursive: true })
      await writeFile(
        path.join(chromeUserData, "Local State"),
        JSON.stringify({
          profile: {
            info_cache: {
              Default: { name: "Work", user_name: "dev@example.com" },
            },
          },
        })
      )

      chromeDb = new DatabaseSync(path.join(chromeDefault, "Cookies"))
      chromeDb.exec("PRAGMA journal_mode = WAL;")
      chromeDb.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO meta VALUES ('version', '24');
        CREATE TABLE cookies (
          host_key TEXT NOT NULL,
          name TEXT NOT NULL,
          value TEXT NOT NULL,
          encrypted_value BLOB,
          path TEXT NOT NULL,
          expires_utc INTEGER NOT NULL,
          is_secure INTEGER NOT NULL,
          is_httponly INTEGER NOT NULL,
          samesite INTEGER NOT NULL,
          top_frame_site_key TEXT NOT NULL DEFAULT ''
        );
      `)
      const insertChrome = chromeDb.prepare(
        "INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      insertChrome.run(
        "a.blogspot.com",
        "blog_session",
        "",
        encryptMacChromiumV10("blog-a-secret", aesKey, "a.blogspot.com"),
        "/",
        futureChromeMicros,
        1,
        1,
        1,
        ""
      )
      insertChrome.run(
        "a.blogspot.com",
        "chips_partitioned",
        "",
        encryptMacChromiumV10("must-skip-chips", aesKey, "a.blogspot.com"),
        "/",
        futureChromeMicros,
        1,
        1,
        0,
        "https://embedder.example"
      )
      insertChrome.run(
        "b.blogspot.com",
        "blog_session",
        "",
        encryptMacChromiumV10(
          "must-not-cross-tenant",
          aesKey,
          "b.blogspot.com"
        ),
        "/",
        futureChromeMicros,
        1,
        1,
        1,
        ""
      )

      const firefoxBase = path.join(
        fixtureRoot,
        "Library",
        "Application Support",
        "Firefox"
      )
      const firefoxProfileDir = path.join(
        firefoxBase,
        "Profiles",
        "abc123.default-release"
      )
      await mkdir(firefoxProfileDir, { recursive: true })
      await writeFile(
        path.join(firefoxBase, "profiles.ini"),
        [
          "[Profile0]",
          "Name=default-release",
          "IsRelative=1",
          "Path=Profiles/abc123.default-release",
          "Default=1",
        ].join("\n")
      )

      ffDb = new DatabaseSync(path.join(firefoxProfileDir, "cookies.sqlite"))
      ffDb.exec("PRAGMA user_version = 16;")
      ffDb.exec(`
        CREATE TABLE moz_cookies (
          host TEXT,
          name TEXT,
          value TEXT,
          path TEXT,
          expiry INTEGER,
          isSecure INTEGER,
          isHttpOnly INTEGER,
          sameSite INTEGER,
          originAttributes TEXT NOT NULL DEFAULT ''
        );
      `)
      const insertFf = ffDb.prepare(
        "INSERT INTO moz_cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      insertFf.run(
        "linear.app",
        "lin_sess",
        "default-container-token",
        "/",
        (now + 3600) * 1000,
        1,
        1,
        1,
        ""
      )
      insertFf.run(
        "linear.app",
        "lin_sess",
        "work-container-token",
        "/",
        (now + 3600) * 1000,
        1,
        1,
        1,
        "^userContextId=1"
      )
      insertFf.run(
        "linear.app",
        "expired_ms",
        "stale-token",
        "/",
        (now - 60) * 1000,
        1,
        1,
        1,
        ""
      )
      ffDb.close()
      ffDb = null

      let keychainCalls = 0
      const service = new BrowserCookieImportService({
        platform: "darwin",
        homeDir: fixtureRoot,
        nowUnixSeconds: () => now,
        readMacKeychainPassword: async () => {
          keychainCalls += 1
          return safeStoragePassword
        },
      })

      const listed = await service.listProfiles()
      expect(listed.ok).toBe(true)
      expect(keychainCalls).toBe(0)
      if (listed.ok) {
        expect(
          listed.profiles.map((p) => `${p.source}:${p.profileName}`)
        ).toEqual(["chrome:Work (dev@example.com)", "firefox:default-release"])
      }

      const writtenChrome: CookiesSetDetails[] = []
      let flushed = 0
      let reloaded = 0
      const chromeImport = await service.importCookiesForUrl({
        source: "chrome",
        profileId: "Default",
        url: "https://a.blogspot.com/posts",
        targetSession: {
          cookies: {
            set: async (details) => {
              writtenChrome.push(details)
            },
            flushStore: async () => {
              flushed += 1
            },
          },
        },
        onImported: () => {
          reloaded += 1
        },
      })

      expect(chromeImport).toEqual({
        ok: true,
        domain: "a.blogspot.com",
        importedCount: 1,
        skippedCount: 0,
        browserName: "Google Chrome",
        profileName: "Work (dev@example.com)",
      })
      expect(writtenChrome).toHaveLength(1)
      expect(writtenChrome[0]).toMatchObject({
        url: "https://a.blogspot.com/",
        name: "blog_session",
        value: "blog-a-secret",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        expirationDate: now + 7200,
      })
      expect("domain" in writtenChrome[0]).toBe(false)
      expect(flushed).toBe(1)
      expect(reloaded).toBe(1)
      expect(keychainCalls).toBe(1)

      // Repeated import reuses the cached AES key without another Keychain lookup.
      await service.importCookiesForUrl({
        source: "chrome",
        profileId: "Default",
        url: "https://a.blogspot.com/posts",
        targetSession: {
          cookies: {
            set: async () => {},
            flushStore: async () => {},
          },
        },
      })
      expect(keychainCalls).toBe(1)

      const writtenFirefox: CookiesSetDetails[] = []
      const ffImport = await service.importCookiesForUrl({
        source: "firefox",
        profileId: "abc123.default-release",
        url: "https://linear.app/eidos",
        targetSession: {
          cookies: {
            set: async (details) => {
              writtenFirefox.push(details)
            },
            flushStore: async () => {},
          },
        },
      })
      expect(ffImport).toEqual({
        ok: true,
        domain: "linear.app",
        importedCount: 1,
        skippedCount: 1,
        browserName: "Firefox",
        profileName: "default-release",
      })
      expect(writtenFirefox).toHaveLength(1)
      expect(writtenFirefox[0]).toMatchObject({
        url: "https://linear.app/",
        name: "lin_sess",
        value: "default-container-token",
        expirationDate: now + 3600,
      })
      expect("domain" in writtenFirefox[0]).toBe(false)
    } finally {
      try {
        chromeDb?.close()
      } catch {}
      try {
        ffDb?.close()
      } catch {}
      await rm(fixtureRoot, { recursive: true, force: true })
    }
  })

  it("surfaces keychain errors cleanly without throwing", async () => {
    const fixtureRoot = await mkdtemp(
      path.join(os.tmpdir(), "eidos-cookie-keychain-test-")
    )
    try {
      const chromeDefault = path.join(
        fixtureRoot,
        "Library",
        "Application Support",
        "Google",
        "Chrome",
        "Default"
      )
      await mkdir(chromeDefault, { recursive: true })
      await writeFile(path.join(chromeDefault, "Cookies"), "")

      const service = new BrowserCookieImportService({
        platform: "darwin",
        homeDir: fixtureRoot,
        readMacKeychainPassword: async () => {
          throw new Error(
            "macOS Keychain access was denied. Allow access when prompted, or sign in directly in Eidos Lite."
          )
        },
      })

      const result = await service.importCookiesForUrl({
        source: "chrome",
        profileId: "Default",
        url: "https://github.com/settings",
        targetSession: {
          cookies: {
            set: async () => {},
            flushStore: async () => {},
          },
        },
      })
      expect(result).toEqual({
        ok: false,
        error:
          "macOS Keychain access was denied. Allow access when prompted, or sign in directly in Eidos Lite.",
      })
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true })
    }
  })

  it("discovers Windows Chromium profiles (Network/Cookies and legacy fallback) and decrypts AES-256-GCM v10/v11 + v24 rows", async () => {
    const fixtureRoot = await mkdtemp(
      path.join(os.tmpdir(), "eidos-win-cookie-test-")
    )
    try {
      const localAppData = path.join(fixtureRoot, "AppData", "Local")
      const chromeUserData = path.join(
        localAppData,
        "Google",
        "Chrome",
        "User Data"
      )
      const edgeUserData = path.join(
        localAppData,
        "Microsoft",
        "Edge",
        "User Data"
      )
      const chromeNetworkDir = path.join(chromeUserData, "Default", "Network")
      const edgeProfileDir = path.join(edgeUserData, "Profile 1")
      await mkdir(chromeNetworkDir, { recursive: true })
      await mkdir(edgeProfileDir, { recursive: true })

      const aesKey = crypto.randomBytes(32)
      const wrappedDpapi = Buffer.concat([
        Buffer.from("DPAPI", "ascii"),
        Buffer.from("dpapi-wrapped-key", "utf8"),
      ])
      const localState = JSON.stringify({
        os_crypt: { encrypted_key: wrappedDpapi.toString("base64") },
        profile: {
          info_cache: {
            Default: { name: "Personal", user_name: "win@example.com" },
          },
        },
      })
      await writeFile(path.join(chromeUserData, "Local State"), localState)
      await writeFile(
        path.join(edgeUserData, "Local State"),
        JSON.stringify({
          os_crypt: { encrypted_key: wrappedDpapi.toString("base64") },
          profile: { info_cache: { "Profile 1": { name: "Work Edge" } } },
        })
      )

      const encryptWinV10 = (plaintext: string, hostKey: string) => {
        const nonce = crypto.randomBytes(12)
        const payload = Buffer.concat([
          crypto.createHash("sha256").update(hostKey, "utf8").digest(),
          Buffer.from(plaintext, "utf8"),
        ])
        const cipher = crypto.createCipheriv("aes-256-gcm", aesKey, nonce)
        const encrypted = Buffer.concat([
          cipher.update(payload),
          cipher.final(),
        ])
        return Buffer.concat([
          Buffer.from("v10", "ascii"),
          nonce,
          encrypted,
          cipher.getAuthTag(),
        ])
      }

      const chromeDb = new DatabaseSync(path.join(chromeNetworkDir, "Cookies"))
      chromeDb.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO meta (key, value) VALUES ('version', '24');
        CREATE TABLE cookies (
          host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB,
          path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER,
          samesite INTEGER, top_frame_site_key TEXT
        );
      `)
      chromeDb
        .prepare(
          `INSERT INTO cookies VALUES (?, ?, '', ?, '/', ?, 1, 1, 1, '')`
        )
        .run(
          ".github.com",
          "user_session",
          encryptWinV10("win-secret-token", ".github.com"),
          (BigInt(Math.floor(Date.now() / 1000) + 3600) + 11_644_473_600n) *
            1_000_000n
        )
      chromeDb.close()

      const edgeDb = new DatabaseSync(path.join(edgeProfileDir, "Cookies"))
      edgeDb.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO meta (key, value) VALUES ('version', '24');
        CREATE TABLE cookies (
          host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB,
          path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER,
          samesite INTEGER
        );
      `)
      edgeDb
        .prepare(`INSERT INTO cookies VALUES (?, ?, '', ?, '/', ?, 1, 1, 1)`)
        .run(
          ".github.com",
          "app_bound_cookie",
          Buffer.concat([Buffer.from("v20", "ascii"), crypto.randomBytes(40)]),
          (BigInt(Math.floor(Date.now() / 1000) + 3600) + 11_644_473_600n) *
            1_000_000n
        )
      edgeDb.close()

      expect(extractWindowsDpapiKeyFromLocalState(localState)).toEqual(
        Buffer.from("dpapi-wrapped-key", "utf8")
      )
      expect(
        decryptWindowsChromiumCookieValue({
          plainValue: "",
          encryptedValue: Buffer.concat([
            Buffer.from("v20", "ascii"),
            Buffer.alloc(32),
          ]),
          hostKey: ".github.com",
          aesKey,
          dbMetaVersion: 24,
        })
      ).toEqual({ status: "app-bound" })

      const service = new BrowserCookieImportService({
        platform: "win32",
        homeDir: fixtureRoot,
        localAppDataDir: localAppData,
        decryptWindowsDpapi: async () => aesKey,
      })

      const listed = await service.listProfiles()
      expect(listed).toEqual({
        ok: true,
        profiles: [
          {
            source: "chrome",
            browserName: "Google Chrome",
            profileId: "Default",
            profileName: "Personal (win@example.com)",
          },
          {
            source: "edge",
            browserName: "Microsoft Edge",
            profileId: "Profile 1",
            profileName: "Work Edge",
          },
        ],
      })

      const setCookies: CookiesSetDetails[] = []
      const imported = await service.importCookiesForUrl({
        source: "chrome",
        profileId: "Default",
        url: "https://github.com/settings",
        targetSession: {
          cookies: {
            set: async (details) => {
              setCookies.push(details)
            },
            flushStore: async () => {},
          },
        },
      })
      expect(imported).toEqual({
        ok: true,
        domain: "github.com",
        importedCount: 1,
        skippedCount: 0,
        browserName: "Google Chrome",
        profileName: "Personal (win@example.com)",
      })
      expect(setCookies[0]?.value).toBe("win-secret-token")

      const appBoundResult = await service.importCookiesForUrl({
        source: "edge",
        profileId: "Profile 1",
        url: "https://github.com/settings",
        targetSession: {
          cookies: {
            set: async () => {},
            flushStore: async () => {},
          },
        },
      })
      expect(appBoundResult).toEqual({
        ok: false,
        error:
          "This browser uses Windows App-Bound Encryption for cookies, which prevents other apps from reading them. Sign in directly in Eidos Lite instead — your session will stay saved.",
      })
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true })
    }
  })

  it("surfaces a clear Windows locked-database error when a browser locks its cookie DB", async () => {
    const fixtureRoot = await mkdtemp(
      path.join(os.tmpdir(), "eidos-win-lock-test-")
    )
    try {
      const localAppData = path.join(fixtureRoot, "AppData", "Local")
      const chromeUserData = path.join(
        localAppData,
        "Google",
        "Chrome",
        "User Data"
      )
      const chromeNetworkDir = path.join(chromeUserData, "Default", "Network")
      await mkdir(chromeNetworkDir, { recursive: true })
      const wrappedDpapi = Buffer.concat([
        Buffer.from("DPAPI", "ascii"),
        Buffer.from("dpapi-wrapped-key", "utf8"),
      ])
      await writeFile(
        path.join(chromeUserData, "Local State"),
        JSON.stringify({
          os_crypt: { encrypted_key: wrappedDpapi.toString("base64") },
        })
      )
      await writeFile(path.join(chromeNetworkDir, "Cookies"), "placeholder")

      const service = new BrowserCookieImportService({
        platform: "win32",
        homeDir: fixtureRoot,
        localAppDataDir: localAppData,
        decryptWindowsDpapi: async () => crypto.randomBytes(32),
        openSqlite: () => {
          throw Object.assign(new Error("EBUSY: resource busy or locked"), {
            code: "EBUSY",
          })
        },
      })

      const result = await service.importCookiesForUrl({
        source: "chrome",
        profileId: "Default",
        url: "https://github.com/settings",
        targetSession: {
          cookies: {
            set: async () => {},
            flushStore: async () => {},
          },
        },
      })
      expect(result).toEqual({
        ok: false,
        error:
          "Google Chrome is currently locking its cookie database. Close Google Chrome and try again, or sign in directly in Eidos Lite.",
      })
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true })
    }
  })

  it("reports Windows browsers with app_bound_encrypted_key under blockedBrowsers instead of clickable profiles", async () => {
    const fixtureRoot = await mkdtemp(
      path.join(os.tmpdir(), "eidos-win-abe-test-")
    )
    try {
      const localAppData = path.join(fixtureRoot, "AppData", "Local")
      const chromeUserData = path.join(
        localAppData,
        "Google",
        "Chrome",
        "User Data"
      )
      await mkdir(path.join(chromeUserData, "Default", "Network"), {
        recursive: true,
      })
      const localState = JSON.stringify({
        os_crypt: {
          app_bound_encrypted_key: "QVBQQu+/vQ==",
          encrypted_key: "RFBBUEk=",
        },
      })
      expect(hasWindowsAppBoundEncryption(localState)).toBe(true)
      await writeFile(path.join(chromeUserData, "Local State"), localState)
      await writeFile(
        path.join(chromeUserData, "Default", "Network", "Cookies"),
        "placeholder"
      )

      const service = new BrowserCookieImportService({
        platform: "win32",
        homeDir: fixtureRoot,
        localAppDataDir: localAppData,
      })
      expect(await service.listProfiles()).toEqual({
        ok: true,
        profiles: [],
        blockedBrowsers: [
          {
            source: "chrome",
            browserName: "Google Chrome",
            reason: "app-bound-encryption",
          },
        ],
      })
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true })
    }
  })

  it("parses and imports Cookie-Editor JSON and Netscape cookies.txt scoped to the current site", async () => {
    const now = 1_800_000_000
    const jsonCookies = parseImportedCookieText(
      JSON.stringify([
        {
          name: "session_id",
          value: "json-token",
          domain: ".example.com",
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          expirationDate: now + 3600,
        },
        {
          name: "other_site",
          value: "must-skip",
          domain: ".other.org",
          path: "/",
          secure: true,
          expirationDate: now + 3600,
        },
      ]),
      "example.com"
    )
    expect(jsonCookies).toHaveLength(2)

    const netscapeText = [
      "# Netscape HTTP Cookie File",
      `#HttpOnly_.example.com\tTRUE\t/\tTRUE\t${now + 7200}\tsid\tnetscape-secret`,
      `.unrelated.net\tTRUE\t/\tTRUE\t${now + 7200}\tother\tskip-me`,
    ].join("\n")
    const parsedNetscape = parseImportedCookieText(netscapeText, "example.com")
    expect(parsedNetscape).toHaveLength(2)
    expect(parsedNetscape[0]).toMatchObject({
      host: ".example.com",
      name: "sid",
      value: "netscape-secret",
      httpOnly: true,
      secure: true,
    })

    const service = new BrowserCookieImportService({
      platform: "win32",
      nowUnixSeconds: () => now,
    })
    const written: CookiesSetDetails[] = []
    let flushed = 0
    const result = await service.importCookiesFromText({
      url: "https://example.com/dashboard",
      text: netscapeText,
      targetSession: {
        cookies: {
          set: async (details) => {
            written.push(details)
          },
          flushStore: async () => {
            flushed += 1
          },
        },
      },
    })
    expect(result).toEqual({
      ok: true,
      domain: "example.com",
      importedCount: 1,
      skippedCount: 1,
      browserName: "Cookies",
      profileName: "",
    })
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      url: "https://example.com/",
      domain: ".example.com",
      name: "sid",
      value: "netscape-secret",
      httpOnly: true,
      secure: true,
    })
    expect(flushed).toBe(1)

    const invalid = await service.importCookiesFromText({
      url: "https://example.com/",
      text: "not-valid-cookie-data",
      targetSession: {
        cookies: { set: async () => {}, flushStore: async () => {} },
      },
    })
    expect(invalid.ok).toBe(false)
  })

  it("requests macOS profile access directly via readdir and returns refreshed profiles", async () => {
    const fixtureRoot = await mkdtemp(
      path.join(os.tmpdir(), "eidos-mac-request-test-")
    )
    try {
      const chromeDefault = path.join(
        fixtureRoot,
        "Library",
        "Application Support",
        "Google",
        "Chrome",
        "Default"
      )
      await mkdir(chromeDefault, { recursive: true })
      await writeFile(path.join(chromeDefault, "Cookies"), "")

      const service = new BrowserCookieImportService({
        platform: "darwin",
        homeDir: fixtureRoot,
        isMacAppInstalled: async () => true,
      })
      const result = await service.requestProfileAccess("chrome")
      expect(result).toEqual({
        ok: true,
        granted: true,
        profiles: [
          {
            source: "chrome",
            browserName: "Google Chrome",
            profileId: "Default",
            profileName: "Default",
          },
        ],
      })
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true })
    }
  })
})
