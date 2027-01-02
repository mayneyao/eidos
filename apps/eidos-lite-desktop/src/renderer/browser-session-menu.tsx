import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  ClipboardPaste,
  ExternalLink,
  KeyRound,
  Loader2,
  Trash2,
} from "lucide-react"
import { resolveCookieDomainScope } from "../shared/browser-site-scope"
import type {
  BrowserBlockedSource,
  BrowserExternalProfile,
  BrowserExternalSourceKind,
} from "../shared/sidebar-browser"
import { BrowserLogoIcon } from "./browser-logo-icon"
import { useEidosLiteI18n } from "./i18n"

export type BrowserSessionNotice = {
  message: string
  detail?: string
}

type Props = {
  space: string
  id: string
  url: string
  disabled?: boolean
  onNotice: (notice: BrowserSessionNotice) => void
}

function displayHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname || rawUrl
  } catch {
    return rawUrl
  }
}

export function BrowserSessionMenu({
  space,
  id,
  url,
  disabled = false,
  onNotice,
}: Props) {
  const { t } = useEidosLiteI18n()
  const [open, setOpen] = useState(false)
  const [loadingProfiles, setLoadingProfiles] = useState(false)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [profiles, setProfiles] = useState<BrowserExternalProfile[]>([])
  const [blockedBrowsers, setBlockedBrowsers] = useState<
    BrowserBlockedSource[]
  >([])
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [importingKey, setImportingKey] = useState<string | null>(null)
  const [requestingSource, setRequestingSource] =
    useState<BrowserExternalSourceKind | null>(null)
  const [needsPrivacySettings, setNeedsPrivacySettings] = useState(false)
  const [showTextImport, setShowTextImport] = useState(false)
  const [cookieText, setCookieText] = useState("")
  const [importingText, setImportingText] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const host = useMemo(() => displayHost(url), [url])
  const origin = useMemo(() => {
    try {
      return new URL(url).origin || host
    } catch {
      return host
    }
  }, [url, host])
  const scope = useMemo(() => resolveCookieDomainScope(host), [host])
  const busy =
    Boolean(importingKey) ||
    Boolean(requestingSource) ||
    importingText ||
    clearing
  const busyRef = useRef(busy)
  busyRef.current = busy
  const urlRef = useRef(url)
  urlRef.current = url
  const clearGeneration = useRef(0)

  useEffect(() => {
    if (disabled || !url) setOpen(false)
    // A page, tab or Space switch invalidates any pending confirmation
    // or in-flight clear, so a stale result never surfaces elsewhere.
    clearGeneration.current++
    setConfirmingClear(false)
  }, [disabled, url, space, id])

  useEffect(() => {
    if (open) return
    clearGeneration.current++
    setConfirmingClear(false)
    setShowTextImport(false)
    setCookieText("")
    setNeedsPrivacySettings(false)
  }, [open])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setBlockedBrowsers([])
    setLoadingProfiles(true)
    setError(null)
    setInfo(null)
    void window.eidosLite.listBrowserExternalProfiles().then(
      (result) => {
        if (cancelled) return
        if (result.ok) {
          setProfiles(result.profiles)
          setBlockedBrowsers(result.blockedBrowsers ?? [])
        } else {
          setError(result.error)
          setProfiles([])
          setBlockedBrowsers([])
        }
        setHasLoaded(true)
        setLoadingProfiles(false)
      },
      (err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
        setProfiles([])
        setBlockedBrowsers([])
        setHasLoaded(true)
        setLoadingProfiles(false)
      }
    )
    return () => {
      cancelled = true
    }
  }, [open])

  useLayoutEffect(() => {
    const anchor = triggerRef.current
    const panel = popoverRef.current
    if (!open || !anchor || !panel) return

    const place = () => {
      const rect = anchor.getBoundingClientRect()
      panel.style.left =
        Math.max(
          8,
          Math.min(window.innerWidth - 8, rect.right) - panel.offsetWidth
        ) + "px"
      panel.style.top =
        Math.max(
          8,
          Math.min(rect.bottom + 6, window.innerHeight - panel.offsetHeight - 8)
        ) + "px"
    }

    const closeIfIdle = () => {
      if (!busyRef.current) setOpen(false)
    }

    const onPointerDown = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.contains(event.target) &&
        !anchor.contains(event.target)
      ) {
        closeIfIdle()
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        anchor.focus({ preventScroll: true })
      }
    }

    place()
    window.addEventListener("resize", place)
    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("keydown", onKeyDown, true)
    const offWebview = window.eidosLite.onHtmlPreviewPointerDown?.(closeIfIdle)

    return () => {
      window.removeEventListener("resize", place)
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("keydown", onKeyDown, true)
      offWebview?.()
    }
  }, [open])

  async function handleImport(profile: BrowserExternalProfile) {
    const key = `${profile.source}:${profile.profileId}`
    setImportingKey(key)
    setError(null)
    setInfo(null)
    try {
      const result = await window.eidosLite.importBrowserCookies({
        space,
        id,
        source: profile.source,
        profileId: profile.profileId,
        url,
      })
      if (!result.ok) {
        setError(result.error)
        return
      }
      const browserLabel = `${result.browserName} (${result.profileName})`
      if (result.importedCount > 0) {
        const message =
          result.importedCount === 1
            ? t("Imported 1 cookie for {domain} from {browser}", {
                domain: result.domain,
                browser: browserLabel,
              })
            : t("Imported {count} cookies for {domain} from {browser}", {
                count: result.importedCount,
                domain: result.domain,
                browser: browserLabel,
              })
        onNotice({
          message,
          detail: t(
            "If the site still asks to sign in, sign in once here — Eidos Lite keeps your session saved."
          ),
        })
        setOpen(false)
      } else {
        setInfo(
          t("No cookies found for {domain} in {browser}", {
            domain: result.domain,
            browser: browserLabel,
          })
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setImportingKey(null)
    }
  }

  async function handleRequestAccess(source: BrowserExternalSourceKind) {
    setRequestingSource(source)
    setError(null)
    setInfo(null)
    try {
      const result =
        await window.eidosLite.requestBrowserProfileAccess?.(source)
      if (!result) return
      if (!result.ok) {
        setError(result.error)
        return
      }
      setProfiles(result.profiles)
      setBlockedBrowsers(result.blockedBrowsers ?? [])
      setNeedsPrivacySettings(!result.granted)
      if (!result.granted) {
        void window.eidosLite.openBrowserPrivacySettings?.()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRequestingSource(null)
    }
  }

  async function handleImportCookieText() {
    if (!cookieText.trim()) return
    setImportingText(true)
    setError(null)
    setInfo(null)
    try {
      const result = await window.eidosLite.importBrowserCookieText({
        space,
        id,
        url,
        text: cookieText,
      })
      if (!result.ok) {
        setError(result.error)
        return
      }
      if (result.importedCount > 0) {
        const message =
          result.importedCount === 1
            ? t("Imported 1 cookie for {domain}", { domain: result.domain })
            : t("Imported {count} cookies for {domain}", {
                count: result.importedCount,
                domain: result.domain,
              })
        onNotice({
          message,
          detail: t(
            "If the site still asks to sign in, sign in once here — Eidos Lite keeps your session saved."
          ),
        })
        setCookieText("")
        setShowTextImport(false)
        setOpen(false)
      } else {
        setInfo(
          t("No cookies found for {domain} in the pasted text.", {
            domain: result.domain,
          })
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setImportingText(false)
    }
  }

  async function handleClearSiteData() {
    const generation = clearGeneration.current
    const targetUrl = url
    const isCurrent = () =>
      generation === clearGeneration.current && urlRef.current === targetUrl
    setClearing(true)
    setError(null)
    setInfo(null)
    try {
      const result = await window.eidosLite.clearBrowserSiteData({
        space,
        id,
        url: targetUrl,
      })
      if (!isCurrent()) return
      if (!result.ok) {
        setError(result.error)
        return
      }
      onNotice({
        message: scope?.matchSubdomains
          ? t(
              "Cleared cookies for {domain} and all its subdomains. Site data was cleared for the current origin only.",
              { domain: result.domain }
            )
          : t(
              "Cleared cookies for {host} only. Site data was cleared for the current origin only.",
              { host: result.domain }
            ),
      })
      setOpen(false)
    } catch (err) {
      if (!isCurrent()) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setClearing(false)
    }
  }

  const triggerLabel = t("Browser login & cookies")
  const clearSiteLabel = t("Clear cookies & data for {host}…", {
    host: scope?.domain ?? host,
  })
  const permissionBlocked = blockedBrowsers.filter(
    (b) => b.reason === "permission-denied"
  )
  const appBoundBlocked = blockedBrowsers.filter(
    (b) => b.reason === "app-bound-encryption"
  )

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="icon-button"
        disabled={disabled || !url}
        title={triggerLabel}
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <KeyRound />
      </button>
      {open &&
        createPortal(
          <div
            ref={popoverRef}
            data-lite-menu=""
            className="browser-session-popover"
            role="dialog"
            aria-label={t("Reuse browser login")}
          >
            <div className="browser-session-header">
              <p className="browser-session-title">
                {t("Reuse browser login")}
              </p>
              <p className="browser-session-description">
                {t(
                  "Import cookies for {host} from a local browser. Logins inside Eidos Lite also stay saved across sessions.",
                  { host }
                )}
              </p>
            </div>

            {error && (
              <div role="alert" className="browser-session-error">
                {error}
              </div>
            )}

            {info && (
              <div role="status" className="browser-session-info">
                {info}
              </div>
            )}

            {loadingProfiles && !hasLoaded ? (
              <div className="browser-session-state">
                <Loader2
                  size={14}
                  aria-hidden="true"
                  className="browser-session-spin"
                />
                <span>{t("Detecting local browser profiles…")}</span>
              </div>
            ) : profiles.length > 0 ? (
              <div className="browser-session-list">
                {profiles.map((profile) => {
                  const key = `${profile.source}:${profile.profileId}`
                  const isImporting = importingKey === key
                  return (
                    <button
                      key={key}
                      type="button"
                      className="browser-session-profile"
                      disabled={busy}
                      title={`${profile.browserName} (${profile.profileName})`}
                      onClick={() => void handleImport(profile)}
                    >
                      {isImporting ? (
                        <Loader2
                          size={14}
                          aria-hidden="true"
                          className="browser-session-spin"
                        />
                      ) : (
                        <BrowserLogoIcon source={profile.source} />
                      )}
                      <span className="browser-session-profile-text">
                        <span className="browser-session-profile-browser">
                          {profile.browserName}
                        </span>
                        <span className="browser-session-profile-name">
                          {profile.profileName}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : blockedBrowsers.length === 0 ? (
              <p className="browser-session-note">
                {t(
                  "No importable browser profiles found. Sign in directly here — Eidos Lite keeps your session saved."
                )}
              </p>
            ) : null}

            {blockedBrowsers.length > 0 && (
              <div
                className="browser-session-blocked"
                data-blocked-browsers={blockedBrowsers
                  .map((b) => b.source)
                  .join(",")}
              >
                {permissionBlocked.length > 0 && (
                  <>
                    <div className="browser-session-list">
                      {permissionBlocked.map((browser) => {
                        const isRequesting = requestingSource === browser.source
                        return (
                          <button
                            key={browser.source}
                            type="button"
                            className="browser-session-profile browser-session-authorize"
                            disabled={busy}
                            onClick={() =>
                              void handleRequestAccess(browser.source)
                            }
                          >
                            {isRequesting ? (
                              <Loader2
                                size={14}
                                aria-hidden="true"
                                className="browser-session-spin"
                              />
                            ) : (
                              <BrowserLogoIcon source={browser.source} />
                            )}
                            <span className="browser-session-profile-text">
                              <span className="browser-session-profile-browser">
                                {browser.browserName}
                              </span>
                              <span className="browser-session-profile-name">
                                {t("Grant access in System Settings")}
                              </span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                    {needsPrivacySettings ? (
                      <div className="browser-session-privacy-action">
                        <p className="browser-session-note">
                          {t(
                            "Allow Eidos Lite in System Settings → Privacy & Security → Full Disk Access, then reopen Eidos Lite."
                          )}
                        </p>
                        <button
                          type="button"
                          className="browser-session-secondary-btn"
                          onClick={() =>
                            void window.eidosLite.openBrowserPrivacySettings?.()
                          }
                        >
                          <ExternalLink size={13} aria-hidden="true" />
                          <span>{t("Open System Settings")}</span>
                        </button>
                      </div>
                    ) : (
                      <p className="browser-session-note">
                        {t(
                          "Access to {browsers} profile data was denied. You can sign in directly in Eidos Lite.",
                          {
                            browsers: permissionBlocked
                              .map((b) => b.browserName)
                              .join(", "),
                          }
                        )}
                      </p>
                    )}
                  </>
                )}

                {appBoundBlocked.length > 0 && (
                  <div
                    className="browser-session-app-bound"
                    data-app-bound-browsers={appBoundBlocked
                      .map((b) => b.source)
                      .join(",")}
                  >
                    <div className="browser-session-blocked-icons">
                      {appBoundBlocked.map((browser) => (
                        <BrowserLogoIcon
                          key={browser.source}
                          source={browser.source}
                        />
                      ))}
                    </div>
                    <p className="browser-session-note">
                      {t(
                        "{browsers} uses Windows App-Bound Encryption. Paste exported cookies below, or sign in directly in Eidos Lite.",
                        {
                          browsers: appBoundBlocked
                            .map((b) => b.browserName)
                            .join(", "),
                        }
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}

            {showTextImport ? (
              <div className="browser-session-text-import">
                <textarea
                  className="browser-session-textarea"
                  rows={4}
                  spellCheck={false}
                  aria-label={t("Import from JSON or cookies.txt")}
                  placeholder={t(
                    "Paste Cookie-Editor JSON or Netscape cookies.txt…"
                  )}
                  value={cookieText}
                  disabled={importingText}
                  onChange={(event) => setCookieText(event.target.value)}
                />
                <div className="browser-session-text-actions">
                  <button
                    type="button"
                    className="browser-session-clear-cancel"
                    disabled={importingText}
                    onClick={() => {
                      setShowTextImport(false)
                      setCookieText("")
                    }}
                  >
                    <span>{t("Cancel")}</span>
                  </button>
                  <button
                    type="button"
                    className="browser-session-import-submit"
                    disabled={busy || !cookieText.trim()}
                    onClick={() => void handleImportCookieText()}
                  >
                    {importingText ? (
                      <Loader2
                        size={14}
                        aria-hidden="true"
                        className="browser-session-spin"
                      />
                    ) : (
                      <ClipboardPaste size={14} aria-hidden="true" />
                    )}
                    <span>{t("Import cookies")}</span>
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="browser-session-secondary-btn"
                disabled={busy}
                onClick={() => {
                  setShowTextImport(true)
                  setError(null)
                  setInfo(null)
                }}
              >
                <ClipboardPaste size={14} aria-hidden="true" />
                <span>{t("Import from JSON or cookies.txt…")}</span>
              </button>
            )}

            <hr className="browser-session-divider" />

            {confirmingClear ? (
              <div className="browser-session-clear-confirm">
                <p className="browser-session-note">
                  {scope?.matchSubdomains
                    ? t(
                        "This clears cookies for {domain} and all its subdomains, plus site data for the current origin ({origin}).",
                        { domain: scope.domain, origin }
                      )
                    : t(
                        "This clears cookies for {host} only, plus site data for the current origin ({origin}).",
                        { host, origin }
                      )}
                </p>
                <button
                  type="button"
                  className="browser-session-clear-cancel"
                  disabled={clearing}
                  onClick={() => setConfirmingClear(false)}
                >
                  <span>{t("Cancel")}</span>
                </button>
                <button
                  type="button"
                  className="browser-session-clear danger-menu-item"
                  disabled={busy}
                  onClick={() => void handleClearSiteData()}
                >
                  {clearing ? (
                    <Loader2
                      size={14}
                      aria-hidden="true"
                      className="browser-session-spin"
                    />
                  ) : (
                    <Trash2 size={14} aria-hidden="true" />
                  )}
                  <span>{t("Clear cookies & data")}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="browser-session-clear danger-menu-item"
                disabled={busy}
                title={clearSiteLabel}
                onClick={() => setConfirmingClear(true)}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{clearSiteLabel}</span>
              </button>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
