import { fileEditorSettings } from "./settings-file-editors"
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { PluginListing } from "../shared/plugins"
import { DevicesSettings } from "./peer-sync-panel"
import { SyncPasswordSettings } from "./sync-password-settings"
import { CustomSyncSettings } from "./custom-sync-settings"
import { supportsEncryptedSync } from "../shared/sync-encryption"
import {
  Brain,
  Cloud,
  UserRound,
  Laptop,
  Copy,
  ExternalLink,
  FolderOpen,
  FileText,
  FlaskConical,
  Info,
  Keyboard,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Upload,
} from "lucide-react"
import appLogo from "../../assets/logo.svg"

import type {
  EidosLiteAppearance,
  EidosLiteAppInfo,
  EidosLiteLanguage,
  EidosLiteMarkdownEditingMode,
  EidosLitePreferences,
  EidosLiteSettingsDestination,
  EidosLiteUpdateStatus,
  EidosSyncStatus,
} from "../shared/contracts"
import { DEFAULT_RENDERER_PREFERENCES } from "./app-appearance"
import { useEidosLiteI18n } from "./i18n"
import { KeyboardShortcutSettings } from "./keyboard-shortcut-settings"
import { usePublishAccount } from "./publish-account"
import { SparkSettings } from "./spark-settings"
import { rendererPlatform } from "./renderer-platform"
import {
  clearSyncStatusSnapshots,
  readSyncAccountContext,
  writeSyncStatusSnapshot,
} from "./sync-status-cache"
import { TimeZonePicker } from "./time-zone-picker"
import { UsageMeter, formatUsageBytes } from "./usage-meter"
import {
  SETTINGS,
  SETTINGS_SECTIONS,
  settingsCatalog,
  settingTarget,
  type SettingDescriptor,
  type SettingsPageId,
} from "./settings-catalog"
import { SettingsSearch, isSettingsSearchShortcut } from "./settings-search"
import { focusSetting } from "./settings-navigation"
import { SettingsSidebarResizer } from "./settings-sidebar-resizer"
import { SpaceScopedFileEditors } from "./space-file-editor-settings"
import {
  TranslationSettings,
  type TranslationPreferences,
} from "./translation-settings"

const APPEARANCE_OPTIONS: Array<{
  value: EidosLiteAppearance
  label: string
}> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
]

const LANGUAGE_OPTIONS: Array<{
  value: EidosLiteLanguage
  label: string
}> = [
  { value: "system", label: "System" },
  { value: "en", label: "English" },
  { value: "zh", label: "Chinese" },
  { value: "pt-BR", label: "Português (Brasil)" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
]

const MARKDOWN_EDITOR_OPTIONS: Array<{
  label: string
  value: EidosLiteMarkdownEditingMode
}> = [
  { label: "Source", value: "source" },
  { label: "Rich text", value: "wysiwyg" },
]

const ModelSettings = lazy(() => import("./agent/settings/model-settings"))
const SETTINGS_PAGES = SETTINGS_SECTIONS
const PAGE_ICONS = {
  models: Brain,
  preferences: SlidersHorizontal,
  devices: Laptop,
  "account-sync": UserRound,
  files: FileText,
  shortcuts: Keyboard,
  experimental: FlaskConical,
  about: Info,
}

function platformLabel(appInfo: EidosLiteAppInfo): string {
  const platform =
    appInfo.platform === "darwin"
      ? "macOS"
      : appInfo.platform === "win32"
        ? "Windows"
        : "Linux"
  const architecture =
    appInfo.architecture === "arm64"
      ? appInfo.platform === "darwin"
        ? "Apple silicon"
        : "ARM64"
      : appInfo.architecture === "x64"
        ? "64-bit"
        : appInfo.architecture
  return `${platform} · ${architecture}`
}

export function SettingsPage() {
  const { t, locale } = useEidosLiteI18n()
  const readPage = (): SettingsPageId => {
    const section = window.location.hash.split("/")[2]
    if (section === "updates") return "about"
    return (
      SETTINGS_PAGES.find((page) => page.id === section)?.id ?? "preferences"
    )
  }
  const [activePage, setActivePage] = useState<SettingsPageId>(readPage)
  const activePageRef = useRef(activePage)
  const renderedPageRef = useRef(activePage)
  const contentRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const scrollPositions = useRef<Partial<Record<SettingsPageId, number>>>({})
  const [visitedPages, setVisitedPages] = useState(() => new Set([activePage]))
  const [navigationVersion, setNavigationVersion] = useState(0)
  const [navigationTarget, setNavigationTarget] =
    useState<SettingDescriptor | null>(null)
  const navigate = useCallback(
    (
      page: SettingsPageId,
      target: SettingDescriptor | null = null,
      recordHistory = true
    ) => {
      if (contentRef.current)
        scrollPositions.current[renderedPageRef.current] =
          contentRef.current.scrollTop
      activePageRef.current = page
      setActivePage(page)
      setVisitedPages((previous) =>
        previous.has(page) ? previous : new Set([...previous, page])
      )
      setNavigationTarget(target)
      setNavigationVersion((version) => version + 1)
      if (recordHistory && window.location.hash !== "#/settings/" + page)
        window.history.pushState(null, "", "#/settings/" + page)
    },
    []
  )
  useEffect(
    () => window.eidosLite.onSettingsNavigate?.((page) => navigate(page)),
    [navigate]
  )
  useEffect(() => {
    window.history.replaceState(
      window.history.state,
      "",
      `#/settings/${readPage()}`
    )
    const restore = () => {
      const page = readPage()
      if (page !== activePageRef.current) navigate(page, null, false)
    }
    window.addEventListener("popstate", restore)
    window.addEventListener("hashchange", restore)
    return () => {
      window.removeEventListener("popstate", restore)
      window.removeEventListener("hashchange", restore)
    }
  }, [navigate])
  const [appInfo, setAppInfo] = useState<EidosLiteAppInfo | null>(null)
  const [preferences, setPreferences] = useState<EidosLitePreferences>(
    DEFAULT_RENDERER_PREFERENCES
  )
  const [busy, setBusy] = useState(false)
  const [accountBusy, setAccountBusy] = useState<"sign-in" | "sign-out" | null>(
    null
  )
  const [syncAccount, setSyncAccount] = useState(() => readSyncAccountContext())
  const syncAccountRef = useRef(syncAccount)
  syncAccountRef.current = syncAccount
  const [syncStatusBusy, setSyncStatusBusy] = useState(false)
  const [syncStatusFailed, setSyncStatusFailed] = useState(false)
  const syncRequest = useRef<Promise<void> | null>(null)
  const syncRequestGeneration = useRef(0)
  const publishAccountEnabled = syncAccount?.account.state === "signed-in"
  const {
    account: publishAccount,
    failed: publishAccountFailed,
    refreshing: publishAccountRefreshing,
    refresh: refreshPublishAccount,
  } = usePublishAccount({ enabled: publishAccountEnabled })
  const [diagnosticsCopied, setDiagnosticsCopied] = useState(false)
  const [updateStatus, setUpdateStatus] =
    useState<EidosLiteUpdateStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const rememberSyncStatus = useCallback((status: EidosSyncStatus) => {
    syncRequestGeneration.current += 1
    syncRequest.current = null
    setSyncStatusBusy(false)
    setSyncStatusFailed(false)
    writeSyncStatusSnapshot("settings", {
      version: 1,
      status,
      checkedAtMs: Date.now(),
    })
    setSyncAccount({
      version: 1,
      environment: status.environment,
      account: status.account,
      device: status.device,
      entitlement: status.entitlement,
      checkedAtMs: Date.now(),
    })
  }, [])
  useEffect(() => {
    const previousTitle = document.title
    document.title = `${t("Settings")} — Eidos Lite`
    return () => {
      document.title = previousTitle
    }
  }, [t])

  useEffect(() => {
    void window.eidosLite.getAppInfo().then(setAppInfo, (cause) => {
      setError(cause instanceof Error ? cause.message : String(cause))
    })
    void window.eidosLite.getPreferences().then(setPreferences, (cause) => {
      setError(cause instanceof Error ? cause.message : String(cause))
    })
    return window.eidosLite.onPreferencesChanged(setPreferences)
  }, [])

  useEffect(() => {
    void window.eidosLite.getUpdateStatus().then(setUpdateStatus)
    return window.eidosLite.onUpdateStatusChanged(setUpdateStatus)
  }, [])

  const [pluginListing, setPluginListing] = useState<PluginListing | null>(null)
  const [catalogState, setCatalogState] = useState<
    "loading" | "ready" | "error"
  >(typeof window.eidosLite.listPlugins === "function" ? "loading" : "ready")
  const catalogMounted = useRef(true)
  const catalogRequest = useRef<Promise<void> | null>(null)
  const catalogInvalidated = useRef(false)
  const catalogLocale = useRef(locale)
  const refreshPluginCatalog = useCallback(function refresh(
    invalidate = false
  ): Promise<void> {
    if (!window.eidosLite.listPlugins) return Promise.resolve()
    if (catalogRequest.current) {
      if (invalidate) catalogInvalidated.current = true
      return catalogRequest.current
    }
    setCatalogState("loading")
    const request = window.eidosLite
      .listPlugins()
      .then(
        (listing) => {
          if (!catalogMounted.current) return
          setPluginListing(listing)
          setCatalogState("ready")
        },
        () => {
          if (catalogMounted.current) setCatalogState("error")
        }
      )
      .finally(() => {
        catalogRequest.current = null
        if (catalogInvalidated.current && catalogMounted.current) {
          catalogInvalidated.current = false
          void refresh()
        }
      })
    catalogRequest.current = request
    return request
  }, [])
  useEffect(() => {
    catalogMounted.current = true
    return () => {
      catalogMounted.current = false
    }
  }, [])
  useEffect(() => {
    const changed = catalogLocale.current !== locale
    catalogLocale.current = locale
    void refreshPluginCatalog(changed)
  }, [locale, refreshPluginCatalog])
  useEffect(() => {
    const refresh = () => {
      void refreshPluginCatalog(true)
    }
    const unsubscribe = window.eidosLite.onPluginEvent?.(({ event }) => {
      if (event.observation === "host.catalog") refresh()
    })
    window.addEventListener("eidos-plugins-changed", refresh)
    return () => {
      unsubscribe?.()
      window.removeEventListener("eidos-plugins-changed", refresh)
    }
  }, [refreshPluginCatalog])

  const { markdownPluginEditors, htmlPluginEditors, fileEditorGroups } =
    useMemo(() => fileEditorSettings(pluginListing, t), [pluginListing, t])
  const descriptors = useMemo(
    () =>
      settingsCatalog({
        platform: appInfo?.platform ?? "unknown",
        builtInPlugins: preferences.builtInPlugins,
        fileEditorGroups,
        experimentalTranslation: preferences.experimentalTranslation === true,
      }),
    [
      appInfo?.platform,
      preferences.builtInPlugins,
      preferences.experimentalTranslation,
      fileEditorGroups,
    ]
  )

  const currentAssociations =
    pluginListing?.associations ?? pluginListing?.space?.associations ?? {}

  const activeMarkdownPlugin = markdownPluginEditors.find(
    (p) =>
      p.key === currentAssociations[".md"] ||
      p.key === currentAssociations[".markdown"]
  )
  const selectedMarkdownEditor =
    activeMarkdownPlugin?.key ?? preferences.markdownFileEditingMode

  const activeHtmlPlugin = htmlPluginEditors.find(
    (p) =>
      p.key === currentAssociations[".html"] ||
      p.key === currentAssociations[".htm"]
  )
  const selectedHtmlEditor =
    activeHtmlPlugin?.key ?? preferences.htmlFileOpenMode

  const updatePreferences = useCallback(
    async (patch: Partial<EidosLitePreferences>) => {
      const previous = preferences
      setPreferences((current) => ({ ...current, ...patch }))
      setError(null)
      try {
        setPreferences(await window.eidosLite.updatePreferences(patch))
      } catch (cause) {
        setPreferences(previous)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [preferences]
  )

  const updateTranslationPreferences = useCallback(
    async (patch: TranslationPreferences) => {
      await updatePreferences(patch)
    },
    [updatePreferences]
  )

  const chooseSpaceLocation = useCallback(async () => {
    setBusy(true)
    setError(null)
    try {
      const next = await window.eidosLite.chooseDefaultSpaceLocation()
      if (next) setPreferences(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [])

  const openDestination = useCallback(
    async (destination: EidosLiteSettingsDestination) => {
      setError(null)
      try {
        await window.eidosLite.openSettingsDestination(destination)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    []
  )

  const copyDiagnostics = useCallback(async () => {
    setError(null)
    try {
      await window.eidosLite.copyDiagnostics()
      setDiagnosticsCopied(true)
      window.setTimeout(() => setDiagnosticsCopied(false), 2_000)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  const signIn = useCallback(async () => {
    setAccountBusy("sign-in")
    setError(null)
    try {
      const status = await window.eidosLite.beginSyncSignIn()
      rememberSyncStatus(status)
    } catch (cause) {
      console.error(
        "Could not sign in to the Eidos account from Settings",
        cause
      )
      setError(
        t(
          "Could not update your Eidos account. Your local Spaces are unaffected."
        )
      )
    } finally {
      setAccountBusy(null)
    }
  }, [rememberSyncStatus, t])

  const signOut = useCallback(async () => {
    setAccountBusy("sign-out")
    setError(null)
    try {
      const status = await window.eidosLite.signOutSync()
      clearSyncStatusSnapshots()
      rememberSyncStatus(status)
    } catch (cause) {
      console.error(
        "Could not sign out of the Eidos account from Settings",
        cause
      )
      setError(
        t(
          "Could not update your Eidos account. Your local Spaces are unaffected."
        )
      )
    } finally {
      setAccountBusy(null)
    }
  }, [rememberSyncStatus, t])

  const manageSyncAccount = useCallback(async () => {
    setError(null)
    try {
      await window.eidosLite.openSyncHelp("account")
    } catch (cause) {
      console.error("Could not open the Eidos account page", cause)
      setError(t("Could not open your Eidos account page. Try again later."))
    }
  }, [t])

  const manageSyncAccess = useCallback(async () => {
    setError(null)
    try {
      await window.eidosLite.openSyncHelp("sync-access")
    } catch (cause) {
      console.error("Could not open the Sync access page", cause)
      setError(t("Could not open your Eidos account page. Try again later."))
    }
  }, [t])

  const syncSignedIn = syncAccount?.account.state === "signed-in"
  const syncSubject = syncAccount?.account.user?.id
  const syncEnvironment = appInfo?.services.name ?? syncAccount?.environment
  const refreshSyncStatus = useCallback(
    ({ force = false }: { force?: boolean } = {}): Promise<void> => {
      if (!syncSignedIn) return Promise.resolve()
      if (syncRequest.current) return syncRequest.current
      const cached = readSyncAccountContext()
      if (
        !force &&
        cached &&
        cached.environment === syncEnvironment &&
        cached.account.state === "signed-in" &&
        cached.account.user?.id === syncSubject &&
        Date.now() - cached.checkedAtMs < 5 * 60_000
      ) {
        return Promise.resolve()
      }
      const generation = syncRequestGeneration.current
      setSyncStatusBusy(true)
      setSyncStatusFailed(false)
      const request = (async () => {
        try {
          const status = await window.eidosLite.getSyncStatus()
          if (generation !== syncRequestGeneration.current) return
          if (syncEnvironment && status.environment !== syncEnvironment) return
          rememberSyncStatus(status)
        } catch (cause) {
          if (generation !== syncRequestGeneration.current) return
          console.error("Could not refresh the Sync status", cause)
          setSyncStatusFailed(true)
        } finally {
          if (generation === syncRequestGeneration.current) {
            syncRequest.current = null
            setSyncStatusBusy(false)
          }
        }
      })()
      syncRequest.current = request
      return request
    },
    [
      syncSignedIn,
      syncSubject,
      syncEnvironment,
      syncAccount?.environment,
      rememberSyncStatus,
    ]
  )

  useEffect(() => {
    if (activePage !== "account-sync") return
    void refreshSyncStatus()
  }, [activePage, refreshSyncStatus])

  useEffect(() => {
    if (!appInfo) return
    let active = true
    const updateAccount = (account: EidosSyncStatus["account"]) => {
      if (!active) return
      const previous = syncAccountRef.current
      if (
        previous?.environment === appInfo.services.name &&
        previous.account.state === account.state &&
        previous.account.user?.id === account.user?.id
      )
        return
      syncRequestGeneration.current += 1
      syncRequest.current = null
      setSyncStatusBusy(false)
      setSyncStatusFailed(false)
      clearSyncStatusSnapshots()
      setSyncAccount({
        version: 1,
        environment: appInfo.services.name,
        account,
        device: { state: "not-registered" },
        entitlement: { state: "not-checked", detail: "" },
        checkedAtMs: 0,
      })
    }
    const unsubscribe = window.eidosLite.onAccountChanged?.(updateAccount)
    const accountReadGeneration = syncRequestGeneration.current
    void window.eidosLite
      .getAccountStatus?.()
      .then((account) => {
        if (!active || accountReadGeneration !== syncRequestGeneration.current)
          return
        const cached = readSyncAccountContext()
        if (
          cached?.environment !== appInfo.services.name ||
          cached?.account.state !== account.state ||
          cached?.account.user?.id !== account.user?.id
        )
          updateAccount(account)
      })
      .catch(() => {})
    return () => {
      active = false
      unsubscribe?.()
      syncRequestGeneration.current += 1
      syncRequest.current = null
    }
  }, [appInfo])

  const checkForUpdates = useCallback(async () => {
    setError(null)
    try {
      setUpdateStatus(await window.eidosLite.checkForUpdates())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  const downloadUpdate = useCallback(async () => {
    setError(null)
    try {
      setUpdateStatus(await window.eidosLite.downloadUpdate())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  const updateCopy = (() => {
    if (!updateStatus) return "…"
    if (updateStatus.state === "unavailable") {
      return t("Updates are available only in a packaged production build.")
    }
    if (updateStatus.state === "checking") return t("Checking for updates…")
    if (updateStatus.state === "up-to-date") return t("You're up to date.")
    if (updateStatus.state === "available") {
      return t("Update {version} is available.", {
        version: updateStatus.version ?? "",
      })
    }
    if (updateStatus.state === "downloading") {
      return t("Downloading update… {percent}%", {
        percent: Math.round(updateStatus.progressPercent ?? 0),
      })
    }
    if (updateStatus.state === "downloaded") {
      return t("Version {version} is ready to install.", {
        version: updateStatus.version ?? "",
      })
    }
    if (updateStatus.state === "error") {
      return t("Could not check for updates. Try again later.")
    }
    return t("Current version: {version}", {
      version: updateStatus.currentVersion,
    })
  })()
  const syncAccessNotice =
    !syncSignedIn || !syncAccount
      ? null
      : syncAccount.entitlement.state === "read-only"
        ? t(
            "You can download synced Spaces. Renew Sync access to upload changes."
          )
        : syncAccount.entitlement.state === "blocked"
          ? t(
              "Sync is unavailable for this account. Open Manage Sync to restore access."
            )
          : syncAccount.entitlement.state === "none"
            ? t("Set up Sync access in Manage Sync to connect your Spaces.")
            : null
  const syncEntitlement = syncAccount?.entitlement ?? null
  const syncQuotaBytes = syncEntitlement?.quotaBytes
  const syncUsedBytes = syncEntitlement?.usedBytes
  const syncReservedBytes = syncEntitlement?.reservedBytes ?? 0
  const publishUsedBytes =
    publishAccount?.usedStorageBytes !== null &&
    publishAccount?.usedStorageBytes !== undefined
      ? Number(publishAccount.usedStorageBytes)
      : null
  const publishQuotaBytes = publishAccount
    ? Number(publishAccount.maxStorageBytes)
    : null
  const publishStorageExceeded =
    publishUsedBytes !== null &&
    publishQuotaBytes !== null &&
    publishUsedBytes > publishQuotaBytes
  const publishPlanTitle = publishAccount
    ? publishAccount.plan === "free"
      ? t("Publish Free")
      : t("Publish Pro")
    : t("Publish")
  const publishPlanSummary = publishAccount
    ? publishAccount.plan === "free"
      ? t("Up to 10 Markdown pages and sites combined")
      : t("Eidos File · Markdown · Forms")
    : publishAccountFailed
      ? t("Publish plan could not be checked. Check your connection and retry.")
      : t("Checking Publish plan…")
  const publishRestriction =
    publishAccount && publishAccount.state !== "active"
      ? t("Open your account to verify your email or restore Publish access.")
      : publishAccount?.plan === "free" &&
          publishAccount.activeSlugs !== null &&
          publishAccount.activeSlugs.length >= 10
        ? t(
            "All 10 pages are in use. Unpublish a page in your account or upgrade to publish another."
          )
        : null

  const appliedNavigation = useRef(-1)
  useLayoutEffect(() => {
    if (appliedNavigation.current === navigationVersion || !contentRef.current)
      return
    appliedNavigation.current = navigationVersion
    renderedPageRef.current = activePage
    if (navigationTarget) {
      if (!focusSetting(contentRef.current, navigationTarget)) {
        setError(t("This setting is no longer available."))
        searchInputRef.current?.focus()
      }
    } else
      contentRef.current.scrollTop = scrollPositions.current[activePage] ?? 0
  }, [activePage, navigationVersion, navigationTarget, t])

  const platform = appInfo?.platform ?? rendererPlatform()

  return (
    <main
      className="settings-shell"
      aria-label={t("Settings")}
      data-platform={platform}
      data-settings-ready={appInfo ? "true" : "false"}
      onKeyDown={(event) => {
        if (
          isSettingsSearchShortcut(
            event.nativeEvent,
            event.target,
            searchInputRef.current,
            platform === "darwin"
          )
        ) {
          event.preventDefault()
          searchInputRef.current?.focus()
          searchInputRef.current?.select()
        }
      }}
    >
      <header className="settings-titlebar">
        <h1>
          {t(
            SETTINGS_PAGES.find((page) => page.id === activePage)?.label ??
              "Settings"
          )}
        </h1>
      </header>
      <div className="settings-layout">
        <aside className="settings-sidebar" id="settings-sidebar">
          <SettingsSearch
            inputRef={searchInputRef}
            descriptors={descriptors}
            navigationVersion={navigationVersion}
            catalogState={catalogState}
            onRetry={() => {
              void refreshPluginCatalog()
            }}
            onNavigate={(setting) => {
              const current = descriptors.find(
                (descriptor) => descriptor.id === setting.id
              )
              if (current) navigate(current.pageId, current)
              else setError(t("This setting is no longer available."))
            }}
          />
          <nav aria-label={t("Settings sections")}>
            {SETTINGS_PAGES.map((page) => {
              if (page.id === "models" && !preferences.builtInPlugins.agent)
                return null
              const Icon = PAGE_ICONS[page.id]
              return (
                <button
                  type="button"
                  key={page.id}
                  aria-current={activePage === page.id ? "page" : undefined}
                  onClick={() => navigate(page.id)}
                >
                  <Icon aria-hidden="true" />
                  <span>{t(page.label)}</span>
                </button>
              )
            })}
          </nav>
          <SettingsSidebarResizer />
          <div
            className="settings-sidebar-titlebar"
            aria-hidden={platform === "darwin" ? "true" : undefined}
          >
            {platform !== "darwin" ? (
              <span className="settings-sidebar-titlebar-label">
                {t("Settings")}
              </span>
            ) : null}
          </div>
        </aside>
        <div className="settings-content" ref={contentRef}>
          <div className="settings-page" data-settings-page={activePage}>
            {visitedPages.has("models") && (
              <section
                hidden={activePage !== "models"}
                aria-labelledby="settings-models"
                {...settingTarget(SETTINGS.models.id)}
              >
                <h2 id="settings-models">{t("Models")}</h2>
                {preferences.builtInPlugins.agent ? (
                  <Suspense fallback={null}>
                    <ModelSettings />
                  </Suspense>
                ) : (
                  <p>{t("Enable Pite to manage models.")}</p>
                )}
              </section>
            )}
            {visitedPages.has("devices") && (
              <DevicesSettings active={activePage === "devices"} />
            )}
            <section
              aria-labelledby="settings-preferences"
              hidden={activePage !== "preferences"}
            >
              <h2 id="settings-preferences">{t("General")}</h2>
              <div className="settings-group">
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.uiScale.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.uiScale.title)}</strong>
                    <small>{t(SETTINGS.uiScale.summary)}</small>
                  </div>
                  <select
                    className="settings-inline-picker"
                    aria-label={t(SETTINGS.uiScale.title)}
                    value={preferences.uiZoom ?? 1}
                    onChange={(event) =>
                      void updatePreferences({
                        uiZoom: Number(event.target.value),
                      })
                    }
                  >
                    {[0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((value) => (
                      <option key={value} value={value}>
                        {Math.round(value * 100)}%
                      </option>
                    ))}
                  </select>
                </div>
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.appearance.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.appearance.title)}</strong>
                    <small>{t(SETTINGS.appearance.summary)}</small>
                  </div>
                  <select
                    className="settings-inline-picker"
                    aria-label={t(SETTINGS.appearance.title)}
                    value={preferences.appearance}
                    onChange={(event) =>
                      void updatePreferences({
                        appearance: event.currentTarget
                          .value as EidosLiteAppearance,
                      })
                    }
                  >
                    {APPEARANCE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </div>
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.language.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.language.title)}</strong>
                    <small id="settings-language-description">
                      {t(SETTINGS.language.summary)}
                    </small>
                  </div>
                  <select
                    className="settings-inline-picker"
                    aria-label={t(SETTINGS.language.title)}
                    aria-describedby="settings-language-description"
                    value={preferences.language}
                    onChange={(event) =>
                      void updatePreferences({
                        language: event.currentTarget
                          .value as EidosLiteLanguage,
                      })
                    }
                  >
                    {LANGUAGE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </div>
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.timeZone.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.timeZone.title)}</strong>
                    <small>{t(SETTINGS.timeZone.summary)}</small>
                  </div>
                  <TimeZonePicker
                    value={preferences.timeZone}
                    label={t(SETTINGS.timeZone.title)}
                    t={t}
                    onChange={(timeZone) =>
                      void updatePreferences({ timeZone })
                    }
                  />
                </div>
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.recordSystemFields.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.recordSystemFields.title)}</strong>
                    <small>{t(SETTINGS.recordSystemFields.summary)}</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className="settings-switch"
                    aria-label={t(SETTINGS.recordSystemFields.title)}
                    aria-checked={
                      preferences.hideSystemFieldsInRecords === true
                    }
                    onClick={() =>
                      void updatePreferences({
                        hideSystemFieldsInRecords:
                          !preferences.hideSystemFieldsInRecords,
                      })
                    }
                  >
                    <span />
                  </button>
                </div>
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.weekStart.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.weekStart.title)}</strong>
                    <small>{t(SETTINGS.weekStart.summary)}</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className="settings-switch"
                    aria-label={t(SETTINGS.weekStart.title)}
                    aria-checked={preferences.weekStartsOnMonday}
                    onClick={() =>
                      void updatePreferences({
                        weekStartsOnMonday: !preferences.weekStartsOnMonday,
                      })
                    }
                  >
                    <span />
                  </button>
                </div>
                <div
                  className="settings-row settings-row-stacked"
                  {...settingTarget(SETTINGS.spaceLocation.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.spaceLocation.title)}</strong>
                    <small className="settings-path">
                      {preferences.defaultSpaceLocation ??
                        t("Documents folder (system default)")}
                    </small>
                  </div>
                  <div className="settings-row-actions">
                    {preferences.defaultSpaceLocation ? (
                      <button
                        type="button"
                        className="settings-button settings-button-quiet"
                        onClick={() =>
                          void updatePreferences({
                            defaultSpaceLocation: null,
                          })
                        }
                      >
                        <RotateCcw /> {t("Use default")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="settings-button"
                      disabled={busy}
                      data-setting-focus
                      onClick={() => void chooseSpaceLocation()}
                    >
                      <FolderOpen /> {busy ? t("Choosing…") : t("Choose…")}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <section
              aria-labelledby="settings-files"
              hidden={activePage !== "files"}
            >
              <h2 id="settings-files">{t("Files")}</h2>
              <SpaceScopedFileEditors
                active={activePage === "files"}
                preferences={preferences}
                onError={setError}
              >
                <div
                  className="settings-row settings-row-stacked"
                  data-markdown-file-editing-mode
                  {...settingTarget(SETTINGS.markdownEditor.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.markdownEditor.title)}</strong>
                    <small>{t(SETTINGS.markdownEditor.summary)}</small>
                  </div>
                  <select
                    className="settings-shell-select"
                    aria-label={t(SETTINGS.markdownEditor.title)}
                    data-markdown-file-editing-mode-select
                    value={selectedMarkdownEditor}
                    onChange={(event) => {
                      const nextKey = event.currentTarget.value
                      void (async () => {
                        try {
                          if (nextKey === "wysiwyg" || nextKey === "source") {
                            if (window.eidosLite?.setPluginDefault) {
                              await window.eidosLite.setPluginDefault(
                                ".md",
                                null
                              )
                              await window.eidosLite.setPluginDefault(
                                ".markdown",
                                null
                              )
                            }
                            await updatePreferences({
                              markdownFileEditingMode:
                                nextKey as EidosLiteMarkdownEditingMode,
                            })
                          } else if (window.eidosLite?.setPluginDefault) {
                            await window.eidosLite.setPluginDefault(
                              ".md",
                              nextKey
                            )
                            await window.eidosLite.setPluginDefault(
                              ".markdown",
                              nextKey
                            )
                          }
                          window.dispatchEvent(
                            new Event("eidos-plugins-changed")
                          )
                          await refreshPluginCatalog()
                        } catch (cause) {
                          setError(
                            cause instanceof Error
                              ? cause.message
                              : String(cause)
                          )
                        }
                      })()
                    }}
                  >
                    {markdownPluginEditors.length > 0 ? (
                      <>
                        <optgroup label={t("Built-in")}>
                          {MARKDOWN_EDITOR_OPTIONS.map((option) => (
                            <option
                              key={option.value}
                              value={option.value}
                              data-markdown-file-editing-mode={option.value}
                            >
                              {t(option.label)}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label={t("Plugins")}>
                          {markdownPluginEditors.map((p) => (
                            <option key={p.key} value={p.key}>
                              {p.label}
                            </option>
                          ))}
                        </optgroup>
                      </>
                    ) : (
                      MARKDOWN_EDITOR_OPTIONS.map((option) => (
                        <option
                          key={option.value}
                          value={option.value}
                          data-markdown-file-editing-mode={option.value}
                        >
                          {t(option.label)}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div
                  className="settings-row settings-row-stacked"
                  data-html-file-open-mode
                  {...settingTarget(SETTINGS.htmlEditor.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.htmlEditor.title)}</strong>
                    <small>{t(SETTINGS.htmlEditor.summary)}</small>
                  </div>
                  <select
                    className="settings-shell-select"
                    aria-label={t(SETTINGS.htmlEditor.title)}
                    data-html-file-open-mode-select
                    value={selectedHtmlEditor}
                    onChange={(event) => {
                      const nextKey = event.currentTarget.value
                      void (async () => {
                        try {
                          if (nextKey === "preview" || nextKey === "source") {
                            if (window.eidosLite?.setPluginDefault) {
                              await window.eidosLite.setPluginDefault(
                                ".html",
                                null
                              )
                              await window.eidosLite.setPluginDefault(
                                ".htm",
                                null
                              )
                            }
                            await updatePreferences({
                              htmlFileOpenMode: nextKey as "preview" | "source",
                            })
                          } else if (window.eidosLite?.setPluginDefault) {
                            await window.eidosLite.setPluginDefault(
                              ".html",
                              nextKey
                            )
                            await window.eidosLite.setPluginDefault(
                              ".htm",
                              nextKey
                            )
                          }
                          window.dispatchEvent(
                            new Event("eidos-plugins-changed")
                          )
                          await refreshPluginCatalog()
                        } catch (cause) {
                          setError(
                            cause instanceof Error
                              ? cause.message
                              : String(cause)
                          )
                        }
                      })()
                    }}
                  >
                    {htmlPluginEditors.length > 0 ? (
                      <>
                        <optgroup label={t("Built-in")}>
                          <option
                            value="preview"
                            data-html-file-open-mode="preview"
                          >
                            {t("Preview")}
                          </option>
                          <option
                            value="source"
                            data-html-file-open-mode="source"
                          >
                            {t("Source")}
                          </option>
                        </optgroup>
                        <optgroup label={t("Plugins")}>
                          {htmlPluginEditors.map((p) => (
                            <option key={p.key} value={p.key}>
                              {p.label}
                            </option>
                          ))}
                        </optgroup>
                      </>
                    ) : (
                      <>
                        <option
                          value="preview"
                          data-html-file-open-mode="preview"
                        >
                          {t("Preview")}
                        </option>
                        <option
                          value="source"
                          data-html-file-open-mode="source"
                        >
                          {t("Source")}
                        </option>
                      </>
                    )}
                  </select>
                </div>
                {fileEditorGroups.map((group) => (
                  <div
                    className="settings-row settings-row-stacked"
                    key={group.label}
                    data-setting-ids={group.extensions
                      .map((extension) => "files.default-editor:" + extension)
                      .join(" ")}
                  >
                    <div className="settings-row-copy">
                      <strong>{group.label}</strong>
                      <small>
                        {t(
                          "Choose the default editor for {extensions} files.",
                          { extensions: group.label }
                        )}
                      </small>
                    </div>
                    <select
                      className="settings-shell-select"
                      aria-label={group.label}
                      value={group.selected}
                      onChange={(event) => {
                        const nextKey = event.currentTarget.value
                        void (async () => {
                          try {
                            for (const ext of group.extensions) {
                              await window.eidosLite.setPluginDefault(
                                ext,
                                nextKey === "builtin" ? null : nextKey
                              )
                            }
                            window.dispatchEvent(
                              new Event("eidos-plugins-changed")
                            )
                            await refreshPluginCatalog()
                          } catch (cause) {
                            setError(
                              cause instanceof Error
                                ? cause.message
                                : String(cause)
                            )
                          }
                        })()
                      }}
                    >
                      {group.options.map((option) => (
                        <option key={option.key} value={option.key}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </SpaceScopedFileEditors>
            </section>

            <section
              aria-labelledby="settings-account-sync"
              className="settings-services"
              hidden={activePage !== "account-sync"}
            >
              <h2 id="settings-account-sync">{t("Account")}</h2>
              <div className="settings-group">
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.account.id)}
                >
                  <div className="settings-account-summary">
                    <span
                      className="settings-account-avatar"
                      aria-hidden="true"
                    >
                      {syncAccount?.account.user?.avatarDataUrl ||
                      syncAccount?.account.user?.avatarUrl ? (
                        <img
                          src={
                            syncAccount.account.user.avatarDataUrl ??
                            syncAccount.account.user.avatarUrl
                          }
                          alt=""
                        />
                      ) : (
                        <Cloud />
                      )}
                    </span>
                    <span className="settings-row-copy">
                      <strong>
                        {syncAccount?.account.state === "signed-in"
                          ? (syncAccount.account.user?.name ??
                            t("Eidos account"))
                          : t("Eidos account")}
                      </strong>
                      <small>
                        {syncAccount?.account.state === "signed-in"
                          ? (syncAccount.account.user?.email ?? t("Signed in"))
                          : t("Sign in to use Eidos Sync and Publish.")}
                      </small>
                    </span>
                  </div>
                  {syncAccount?.account.state === "signed-in" ? (
                    <div className="settings-row-actions">
                      <button
                        type="button"
                        className="settings-button settings-button-quiet settings-refresh"
                        aria-label={t("Refresh account status")}
                        title={t(
                          syncStatusBusy || publishAccountRefreshing
                            ? "Refreshing…"
                            : "Refresh account status"
                        )}
                        aria-busy={syncStatusBusy || publishAccountRefreshing}
                        onClick={() => {
                          void refreshSyncStatus({ force: true })
                          void refreshPublishAccount({ force: true })
                        }}
                      >
                        <RefreshCw aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="settings-button settings-button-quiet"
                        onClick={() => void manageSyncAccount()}
                      >
                        {t("Manage account")} <ExternalLink />
                      </button>
                      <button
                        type="button"
                        className="settings-button settings-button-quiet"
                        disabled={accountBusy !== null}
                        onClick={() => void signOut()}
                      >
                        <LogOut />
                        {accountBusy === "sign-out"
                          ? t("Signing out…")
                          : t("Sign out")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="settings-button"
                      disabled={accountBusy !== null}
                      onClick={() => void signIn()}
                    >
                      <LogIn />
                      {accountBusy === "sign-in"
                        ? t("Signing in…")
                        : t("Sign in")}
                    </button>
                  )}
                </div>
              </div>
              {visitedPages.has("account-sync") && (
                <SparkSettings
                  active={activePage === "account-sync"}
                  signedIn={Boolean(syncSignedIn)}
                  subject={syncSubject}
                />
              )}
              <div
                className="settings-service"
                data-settings-sync
                {...settingTarget(SETTINGS.sync.id)}
              >
                <div className="settings-service-heading">
                  <h3 className="settings-subheading">
                    <Cloud aria-hidden="true" />
                    {t("Sync")}
                  </h3>
                  {syncSignedIn ? (
                    <div className="settings-row-actions">
                      <button
                        type="button"
                        className="settings-button settings-button-quiet"
                        onClick={() => void manageSyncAccess()}
                      >
                        {t("Manage Sync")} <ExternalLink />
                      </button>
                    </div>
                  ) : null}
                </div>
                <div className="settings-group">
                  <div
                    className="settings-row"
                    {...settingTarget(SETTINGS.automaticSync.id)}
                  >
                    <label
                      className="settings-row-copy"
                      htmlFor="automatic-sync"
                    >
                      <strong>{t(SETTINGS.automaticSync.title)}</strong>
                      <small>{t(SETTINGS.automaticSync.summary)}</small>
                    </label>
                    <select
                      id="automatic-sync"
                      className="settings-select"
                      value={preferences.automaticSync}
                      onChange={(event) =>
                        void updatePreferences({
                          automaticSync: event.target
                            .value as EidosLitePreferences["automaticSync"],
                        })
                      }
                    >
                      <option value="off">{t("Off")}</option>
                      <option value="interval">{t("Every 10 minutes")}</option>
                      <option value="on-change">{t("After changes")}</option>
                    </select>
                  </div>
                  <p className="settings-service-notice">
                    {t(
                      "After changes also checks for remote updates every 10 minutes. Sync waits for unsubmitted edits. Returning to work pauses transfers; a local update already being applied finishes safely first."
                    )}
                  </p>
                  {syncAccount && syncSignedIn ? (
                    <>
                      {syncAccessNotice ? (
                        <p className="settings-service-notice" role="status">
                          {syncAccessNotice}
                        </p>
                      ) : null}
                      {syncQuotaBytes !== undefined &&
                      syncUsedBytes !== undefined ? (
                        <UsageMeter
                          title={t("Storage")}
                          total={syncQuotaBytes}
                          usedLabel={t("{used} of {total} used", {
                            used: formatUsageBytes(syncUsedBytes),
                            total: formatUsageBytes(syncQuotaBytes),
                          })}
                          freeLabel={t("Free")}
                          segments={[
                            {
                              key: "used",
                              label: t("Synced data"),
                              value: syncUsedBytes,
                              tone: "accent",
                            },
                            {
                              key: "reserved",
                              label: t("Reserved"),
                              value: syncReservedBytes,
                              tone: "muted",
                            },
                          ]}
                        />
                      ) : null}
                      {syncStatusFailed ? (
                        <p className="settings-service-notice" role="alert">
                          {t(
                            "Could not refresh Sync. Showing the last known status. Try again."
                          )}
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>{t("Eidos Sync")}</strong>
                        <small>
                          {syncAccount?.account.state === "signed-out"
                            ? t("Sign in to use Eidos Sync")
                            : t("Sync status has not been checked yet.")}
                        </small>
                      </div>
                    </div>
                  )}
                  {supportsEncryptedSync(appInfo?.platform ?? "unknown") ? (
                    <SyncPasswordSettings
                      active={activePage === "account-sync"}
                    />
                  ) : null}
                  {visitedPages.has("account-sync") ? (
                    <CustomSyncSettings />
                  ) : null}
                </div>
              </div>
              <div
                className="settings-service"
                data-settings-publish
                {...settingTarget(SETTINGS.publish.id)}
              >
                <div className="settings-service-heading">
                  <h3 className="settings-subheading">
                    <Upload aria-hidden="true" />
                    {t("Publish")}
                  </h3>
                  {publishAccountEnabled ? (
                    <div className="settings-row-actions">
                      {publishAccount ? (
                        <button
                          type="button"
                          className="settings-button settings-button-quiet"
                          onClick={() =>
                            void window.eidosLite.openExternalUrl(
                              publishAccount.accountUrl
                            )
                          }
                        >
                          {t("Manage Publish")} <ExternalLink />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="settings-group">
                  {publishAccountEnabled ? (
                    <>
                      <div className="settings-row settings-row-publish-plan">
                        <div className="settings-row-copy">
                          <strong>{publishPlanTitle}</strong>
                          <small>{publishPlanSummary}</small>
                        </div>
                        <div className="settings-row-actions">
                          {publishAccount?.plan === "free" ? (
                            <button
                              type="button"
                              className="settings-button settings-button-quiet"
                              onClick={() =>
                                void window.eidosLite.openExternalUrl(
                                  publishAccount.pricingUrl
                                )
                              }
                            >
                              {t("View paid plans")} <ExternalLink />
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {publishAccount &&
                      publishUsedBytes !== null &&
                      publishQuotaBytes ? (
                        <UsageMeter
                          title={t("Storage")}
                          total={publishQuotaBytes}
                          usedLabel={t("{used} of {total} used", {
                            used: formatUsageBytes(publishUsedBytes),
                            total: formatUsageBytes(publishQuotaBytes),
                          })}
                          freeLabel={t("Free")}
                          segments={[
                            {
                              key: "used",
                              label: t("Published files"),
                              value: publishUsedBytes,
                              tone: "accent",
                            },
                          ]}
                        />
                      ) : null}
                      {publishAccount?.plan === "free" &&
                      publishAccount.activeSlugs !== null ? (
                        <UsageMeter
                          title={t("Published pages")}
                          total={10}
                          usedLabel={t("{used} of {total} used", {
                            used: String(publishAccount.activeSlugs.length),
                            total: "10",
                          })}
                          freeLabel={t("Free")}
                          formatValue={(value) => String(Math.round(value))}
                          segments={[
                            {
                              key: "used",
                              label: t("Published pages"),
                              value: publishAccount.activeSlugs.length,
                              tone: "accent",
                            },
                          ]}
                        />
                      ) : null}
                      {publishStorageExceeded ||
                      publishRestriction ||
                      publishAccountFailed ? (
                        <div className="settings-service-notice" role="status">
                          {publishStorageExceeded ? (
                            <p>
                              {t(
                                "Storage limit exceeded. Manage your published files or upgrade your plan."
                              )}
                            </p>
                          ) : null}
                          {publishRestriction &&
                          (!publishStorageExceeded ||
                            publishAccount?.state !== "active") ? (
                            <p>{publishRestriction}</p>
                          ) : null}
                          {publishAccountFailed ? (
                            <p>
                              {t(
                                "Publish plan could not be checked. Check your connection and retry."
                              )}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>{t("Publish")}</strong>
                        <small>{t("Sign in to manage Publish.")}</small>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>

            <section
              aria-labelledby="settings-shortcuts"
              hidden={activePage !== "shortcuts"}
            >
              <h2 id="settings-shortcuts">{t("Shortcuts")}</h2>
              <KeyboardShortcutSettings
                builtInPlugins={preferences.builtInPlugins}
                shortcuts={preferences.keyboardShortcuts}
                macos={navigator.userAgent.includes("Macintosh")}
                onChange={(keyboardShortcuts) =>
                  void updatePreferences({ keyboardShortcuts })
                }
              />
            </section>

            <section
              aria-labelledby="settings-experimental"
              hidden={activePage !== "experimental"}
            >
              <h2 id="settings-experimental">{t("Experimental")}</h2>
              <div className="settings-group settings-translation">
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.experimentalTranslation.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.experimentalTranslation.title)}</strong>
                    <small>{t(SETTINGS.experimentalTranslation.summary)}</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className="settings-switch"
                    aria-label={t(SETTINGS.experimentalTranslation.title)}
                    aria-checked={preferences.experimentalTranslation === true}
                    onClick={() =>
                      void updatePreferences({
                        experimentalTranslation:
                          preferences.experimentalTranslation !== true,
                      })
                    }
                  >
                    <span />
                  </button>
                </div>
                {preferences.experimentalTranslation === true ? (
                  <TranslationSettings
                    translationSource={preferences.translationSource}
                    translationTarget={preferences.translationTarget}
                    onChange={updateTranslationPreferences}
                  />
                ) : null}
              </div>
            </section>

            <section
              aria-labelledby="settings-about"
              hidden={activePage !== "about"}
            >
              <h2 id="settings-about">{t("About")}</h2>
              <div
                className="settings-identity"
                {...settingTarget(SETTINGS.currentVersion.id)}
              >
                <div className="settings-app-mark" aria-hidden="true">
                  <img src={appLogo} alt="" />
                </div>
                <div className="settings-identity-copy">
                  <strong>Eidos Lite</strong>
                  <small>{t("Local-first work for Eidos Files.")}</small>
                  <small className="settings-identity-meta">
                    {appInfo
                      ? `${appInfo.version} · ${platformLabel(appInfo)} · `
                      : "…"}
                    {appInfo ? (
                      <span className="settings-environment">
                        {appInfo.services.name}
                      </span>
                    ) : null}
                  </small>
                </div>
                <button
                  type="button"
                  className="settings-button settings-button-quiet"
                  onClick={() => void window.eidosLite.openWhatsNew()}
                >
                  {t("What's new")} →
                </button>
              </div>
              <div
                className="settings-group"
                role="group"
                aria-label={t("Updates")}
              >
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.softwareUpdate.id)}
                >
                  <span className="settings-row-copy">
                    <strong>{t(SETTINGS.softwareUpdate.title)}</strong>
                    <small>{updateCopy}</small>
                  </span>
                  {updateStatus?.state === "downloaded" ? (
                    <button
                      type="button"
                      className="settings-button"
                      onClick={() =>
                        void window.eidosLite.restartToInstallUpdate()
                      }
                    >
                      {t("Restart to update")}
                    </button>
                  ) : updateStatus?.state === "available" ? (
                    <button
                      type="button"
                      className="settings-button"
                      onClick={() => void downloadUpdate()}
                    >
                      {t("Download update")}
                    </button>
                  ) : updateStatus?.state !== "unavailable" ? (
                    <button
                      type="button"
                      className="settings-button"
                      disabled={
                        updateStatus?.state === "checking" ||
                        updateStatus?.state === "downloading"
                      }
                      onClick={() => void checkForUpdates()}
                    >
                      {t("Check for updates")}
                    </button>
                  ) : null}
                </div>
                <div
                  className="settings-row"
                  {...settingTarget(SETTINGS.startupUpdates.id)}
                >
                  <div className="settings-row-copy">
                    <strong>{t(SETTINGS.startupUpdates.title)}</strong>
                    <small>{t(SETTINGS.startupUpdates.summary)}</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className="settings-switch"
                    aria-label={t(SETTINGS.startupUpdates.title)}
                    aria-checked={preferences.automaticUpdates}
                    onClick={() =>
                      void updatePreferences({
                        automaticUpdates: !preferences.automaticUpdates,
                      })
                    }
                  >
                    <span />
                  </button>
                </div>
              </div>
              <div className="settings-group settings-action-list">
                <button
                  type="button"
                  className="settings-row"
                  {...settingTarget(SETTINGS.documentation.id)}
                  tabIndex={0}
                  onClick={() => void openDestination("documentation")}
                >
                  <span>{t("Documentation")}</span>
                  <ExternalLink />
                </button>
                <button
                  type="button"
                  className="settings-row"
                  {...settingTarget(SETTINGS.website.id)}
                  tabIndex={0}
                  onClick={() => void openDestination("website")}
                >
                  <span>{t("Eidos website")}</span>
                  <ExternalLink />
                </button>
                <button
                  type="button"
                  className="settings-row"
                  {...settingTarget(SETTINGS.source.id)}
                  tabIndex={0}
                  onClick={() => void openDestination("github")}
                >
                  <span>{t("Source code on GitHub")}</span>
                  <ExternalLink />
                </button>
                <button
                  type="button"
                  className="settings-row"
                  {...settingTarget(SETTINGS.diagnostics.id)}
                  tabIndex={0}
                  onClick={() => void copyDiagnostics()}
                >
                  <span>
                    {diagnosticsCopied
                      ? t("Diagnostics copied")
                      : t("Copy diagnostics")}
                  </span>
                  <Copy />
                </button>
                <button
                  type="button"
                  className="settings-row"
                  {...settingTarget(SETTINGS.logs.id)}
                  tabIndex={0}
                  onClick={() => void openDestination("logs")}
                >
                  <span>{t("Show logs folder")}</span>
                  <FolderOpen />
                </button>
              </div>
            </section>
          </div>
          {error ? (
            <p className="settings-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </main>
  )
}
