import type { ExtensionInfo } from "../shared/agent/pi-extensions"
import { viewResource } from "@eidos.space/plugin-runtime/view"
import { localizePluginManifest } from "@eidos.space/plugin-runtime/i18n"
import { localizeMarketplacePlugin } from "./plugin-localization"
import {
  useState,
  useId,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  type ReactNode,
  type KeyboardEvent,
} from "react"
import {
  ArrowLeft,
  CheckCircle2,
  Code2,
  Copy,
  Check,
  Download,
  ExternalLink,
  Shield,
  Layers,
  Terminal,
  Settings,
  Info,
  CircleSlash,
  FileCode,
  HardDrive,
  ArrowUpCircle,
  X,
} from "lucide-react"
import {
  type PluginListing,
  type MarketplacePlugin,
  type PluginInstallTask,
  type PluginPackagePreview,
  isPluginUpdateAvailable,
} from "../shared/plugins"
import { renderMarkdownToHtml } from "@eidos.space/markdown/static"
import { PluginIcon, getPluginIconBadgeStyle } from "./plugin-icon"
import { PluginScreenshotCarousel } from "./plugin-screenshot-carousel"
import { PluginPage } from "./plugin-workspace"
import { PluginConnectionSettings } from "./plugin-connection-settings"
import { PluginDeclarativeSettings } from "./plugin-declarative-settings"
import { PluginMarketplaceInstallButton } from "./plugin-marketplace"
import { useEidosLiteI18n } from "./i18n"
import {
  pluginHostInfo,
  checkPluginCompatibility,
} from "@eidos.space/plugin-runtime/compatibility"

export interface PluginDetailViewProps {
  plugin?: PluginListing["plugins"][number]
  packagePreview?: PluginPackagePreview
  builtin?: {
    id: string
    name: string
    description?: string
    enabled: boolean
    pi?: ExtensionInfo
    details: ReactNode
  }
  compatibilityActions?: ReactNode
  marketplacePlugin?: MarketplacePlugin | null
  spaceAvailable?: boolean
  installSpaceName?: string
  fileDefaults?: string[]
  busy?: boolean
  installTask?: PluginInstallTask
  installing?: boolean
  installDisabled?: boolean
  error?: string | null
  onBack(): void
  onOpenFileSettings?(): void
  onInstall?(): Promise<void> | void
  onToggleEnable(): Promise<void> | void
  onSelectTheme?(): Promise<void> | void
  onUninstall(): Promise<void> | void
  onOpenPage?(key: string): void
  variant?: "page" | "settings"
}

type DetailTab = "details" | "features" | "settings" | "runtime" | "properties"

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function PluginDetailView({
  plugin,
  packagePreview,
  builtin,
  compatibilityActions,
  marketplacePlugin,
  spaceAvailable = false,
  installSpaceName,
  fileDefaults,
  busy = false,
  installTask,
  installing = false,
  installDisabled = false,
  error = null,
  onBack,
  onOpenFileSettings,
  onInstall,
  onToggleEnable,
  onSelectTheme,
  onUninstall,
  onOpenPage,
  variant = "page",
}: PluginDetailViewProps) {
  const { t, locale } = useEidosLiteI18n()
  marketplacePlugin = useMemo(
    () =>
      marketplacePlugin
        ? localizeMarketplacePlugin(marketplacePlugin, locale)
        : marketplacePlugin,
    [marketplacePlugin, locale]
  )
  const id = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const [isMobile, setIsMobile] = useState(variant === "settings")
  const [activeTab, setActiveTab] = useState<DetailTab>("details")
  const [copiedId, setCopiedId] = useState(false)
  const [copiedHash, setCopiedHash] = useState(false)
  const [activeScreenshot, setActiveScreenshot] = useState<{
    src: string
    alt: string
  } | null>(null)

  useEffect(() => {
    if (!activeScreenshot) return
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveScreenshot(null)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [activeScreenshot])

  const manifest = useMemo(
    () =>
      packagePreview
        ? packagePreview.localization
          ? localizePluginManifest(
              packagePreview.manifest,
              packagePreview.localization,
              locale === "zh" ? "zh-CN" : locale
            )
          : packagePreview.manifest
        : plugin?.manifest && plugin.localization
          ? localizePluginManifest(
              plugin.sourceManifest ?? plugin.manifest,
              plugin.localization,
              locale === "zh" ? "zh-CN" : locale
            )
          : plugin?.manifest,
    [plugin, packagePreview, locale]
  )
  const isTheme = manifest?.kind === "theme"
  const compatibility =
    manifest && !plugin?.unavailable
      ? checkPluginCompatibility(manifest, "eidos-lite")
      : null
  const previewPending = Boolean(
    packagePreview && packagePreview.hash !== plugin?.hash
  )
  const githubRepository = packagePreview?.githubRepository
  const marketplaceOnly =
    !plugin && !builtin && !packagePreview && Boolean(marketplacePlugin)
  const pi = builtin?.pi
  const pluginId = manifest?.id ?? builtin?.id ?? marketplacePlugin?.id ?? ""
  const pluginVersion = pi
    ? pi.npm?.version
    : (manifest?.version ?? marketplacePlugin?.version ?? "1.0.0")
  const pluginIcon = manifest?.icon ?? marketplacePlugin?.icon
  const hasUpdate = Boolean(
    plugin &&
    manifest &&
    marketplacePlugin &&
    isPluginUpdateAvailable(manifest.version, marketplacePlugin.version)
  )

  useEffect(() => {
    if (variant === "settings") {
      setIsMobile(true)
      return
    }
    const el = containerRef.current
    if (!el || typeof ResizeObserver === "undefined") {
      const mq = window.matchMedia?.("(max-width: 800px)")
      setIsMobile(Boolean(mq?.matches))
      const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches)
      mq?.addEventListener?.("change", handler)
      return () => mq?.removeEventListener?.("change", handler)
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setIsMobile(entry.contentRect.width < 768)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [variant])

  useEffect(() => {
    if (!isMobile && activeTab === "properties") {
      setActiveTab("details")
    }
  }, [isMobile, activeTab])

  useEffect(() => {
    if (
      marketplaceOnly &&
      activeTab !== "details" &&
      activeTab !== "properties"
    ) {
      setActiveTab("details")
    }
  }, [marketplaceOnly, activeTab])

  useEffect(() => {
    if (isTheme && (activeTab === "features" || activeTab === "settings")) {
      setActiveTab("details")
    }
  }, [isTheme, activeTab])

  const [readmeContent, setReadmeContent] = useState<string | null>(null)
  const [readmeFallback, setReadmeFallback] = useState<string | null>(null)
  const [readmeSource, setReadmeSource] = useState<string | null>(null)
  const readmeKey = `${pluginId}:${packagePreview?.hash ?? plugin?.hash ?? marketplacePlugin?.version ?? ""}:${locale}`
  const [readmeIdentity, setReadmeIdentity] = useState("")
  const [readmeLoading, setReadmeLoading] = useState(false)

  const repo = marketplacePlugin?.repo

  useEffect(() => {
    if (pi || !pluginId || !window.eidosLite?.pluginReadme) {
      setReadmeContent(null)
      setReadmeFallback(null)
      setReadmeSource(null)
      setReadmeIdentity(readmeKey)
      return
    }
    let cancelled = false
    setReadmeLoading(true)
    void window.eidosLite
      .pluginReadme(
        pluginId,
        locale === "zh" ? "zh-CN" : locale,
        packagePreview?.token
      )
      .then((content) => {
        if (!cancelled) {
          setReadmeIdentity(readmeKey)
          setReadmeContent(
            typeof content === "string" ? content : (content?.content ?? null)
          )
          setReadmeFallback(
            typeof content === "object" && content?.fallback
              ? content.locale
              : null
          )
          setReadmeSource(
            typeof content === "object" ? (content?.source ?? null) : null
          )
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReadmeIdentity(readmeKey)
          setReadmeContent(null)
          setReadmeFallback(null)
          setReadmeSource(null)
        }
      })
      .finally(() => {
        if (!cancelled) setReadmeLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [pluginId, readmeKey, locale, packagePreview?.token])

  const readmeHtml = useMemo(() => {
    if (!readmeContent || readmeIdentity !== readmeKey) return null
    let processed = readmeContent
    if (repo && readmeSource?.startsWith("https://")) {
      const rawBase = new URL(".", readmeSource).href
      processed = processed.replace(
        /!\[([^\]]*)\]\((?!(?:https?:\/\/|data:))([^)]+)\)/g,
        (_match, alt, src) => {
          const cleanSrc = src.trim().replace(/^\.?\//, "")
          return `![${alt}](${rawBase}${cleanSrc})`
        }
      )
    }
    try {
      return renderMarkdownToHtml(processed)
    } catch {
      return null
    }
  }, [readmeContent, repo, readmeSource, readmeIdentity, readmeKey])

  const settingsView = previewPending
    ? undefined
    : manifest?.placements?.find((p) => p.location === "plugin/settings")
  const hasConnections = !!Object.keys(manifest?.connections ?? {}).length
  const hasDeclarativeSettings = !!Object.keys(manifest?.settings ?? {}).length
  const pageView = manifest?.views?.find((v) => viewResource(v) === "page")
  const canOpenPage =
    !previewPending &&
    pageView &&
    onOpenPage &&
    manifest?.placements?.some(
      (placement) =>
        placement.location === "navigation" && placement.view === pageView.id
    )

  const views = manifest?.views ?? []
  const actions = manifest?.actions ?? []
  const formatters = manifest?.formatters ?? []
  const hooks = manifest?.hooks ?? []
  const tools = manifest?.agent?.tools ?? []
  const skills = manifest?.agent?.skills ?? []
  const placements = manifest?.placements ?? []
  const background = manifest?.background
  const backgroundNetwork =
    background?.networkOrigins !== undefined
      ? background.networkOrigins.join(", ") || t("No network access")
      : background?.network
        ? t("All public HTTPS/WSS services")
        : t("No network access")
  const publicPageNetwork =
    manifest?.browser?.network && manifest.browser.networkOrigins === undefined
  const execution = isTheme
    ? "No executable code"
    : manifest?.sidecar
      ? "Sandboxed View with a trusted native process (OS permissions)"
      : background
        ? "Isolated iframe sandbox and QuickJS background sandbox"
        : "Isolated iframe sandbox (null origin)"
  const runtimeLabel =
    [
      views.length || manifest?.extension || manifest?.sidecar || background
        ? t(execution)
        : "",
      tools.length ? "QuickJS · Pite" : "",
    ]
      .filter(Boolean)
      .join(" + ") || t("No executable code")
  const totalContributions =
    views.length +
    actions.length +
    formatters.length +
    hooks.length +
    tools.length +
    skills.length +
    (background ? 1 : 0)

  const backgroundDetails = background && (
    <section className="plugin-section-card">
      <h2 className="plugin-section-title">
        <Terminal size={16} aria-hidden="true" />
        <span>{t("Background service")}</span>
      </h2>
      <p className="plugin-detail-description">
        {t(
          "Continues after its page closes, until stopped, disabled, updated, or this Space closes."
        )}
      </p>
      <dl className="plugin-spec-grid">
        {[
          [t("Entry"), background.entry],
          [
            t("Startup"),
            t(
              background.autoStart
                ? "Automatically when this Space opens, after approval"
                : "Started by a plugin page or command, after approval"
            ),
          ],
          [
            t("File-open events"),
            t(
              background.fileHistory
                ? "Paths and opening times in this Space; no file contents"
                : "Not requested"
            ),
          ],
          [
            t("Background network access"),
            backgroundNetwork || t("No network access"),
          ],
          [
            t("Bluetooth"),
            background.bluetooth === true
              ? t("User-selected device")
              : background.bluetooth
                ? background.bluetooth.services.join(", ")
                : t("Not requested"),
          ],
        ].map(([label, value]) => (
          <div className="plugin-spec-item" key={label}>
            <dt className="plugin-spec-label">{label}</dt>
            <dd className="plugin-spec-value break-all">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )

  const screenshots = useMemo(() => {
    if (!marketplacePlugin?.repo || !marketplacePlugin.screenshots?.length) {
      return []
    }
    return marketplacePlugin.screenshots.map((s) => ({
      src: `https://raw.githubusercontent.com/${marketplacePlugin.repo}/main/${s.path}`,
      alt: s.alt,
    }))
  }, [marketplacePlugin?.repo, marketplacePlugin?.screenshots])

  const copyText = (text: string, isHash = false) => {
    if (!navigator.clipboard) return
    void navigator.clipboard.writeText(text)
    if (isHash) {
      setCopiedHash(true)
      setTimeout(() => setCopiedHash(false), 2000)
    } else {
      setCopiedId(true)
      setTimeout(() => setCopiedId(false), 2000)
    }
  }

  const tabs: { key: DetailTab; label: string; count?: number }[] =
    marketplaceOnly || pi
      ? [
          { key: "details", label: t("Details") },
          ...(isMobile
            ? [{ key: "properties" as const, label: t("Properties") }]
            : []),
        ]
      : isTheme
        ? [
            { key: "details", label: t("Details") },
            { key: "runtime", label: t("Runtime & Security") },
            ...(isMobile
              ? [{ key: "properties" as const, label: t("Properties") }]
              : []),
          ]
        : [
            { key: "details", label: t("Details") },
            {
              key: "features",
              label: t("Features"),
              count: totalContributions > 0 ? totalContributions : undefined,
            },
            { key: "runtime", label: t("Runtime & Security") },
            ...(isMobile
              ? [{ key: "properties" as const, label: t("Properties") }]
              : []),
            ...(!previewPending &&
            (settingsView || hasConnections || hasDeclarativeSettings)
              ? [{ key: "settings" as const, label: t("Settings") }]
              : []),
          ]

  const switchTab = useCallback((tabKey: DetailTab) => {
    setActiveTab(tabKey)
    containerRef.current
      ?.closest(".plugin-management-panel, .settings-content")
      ?.scrollTo({ top: 0, behavior: "instant" })
  }, [])

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let next = index
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length
    else if (event.key === "ArrowLeft")
      next = (index + tabs.length - 1) % tabs.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = tabs.length - 1
    else return
    event.preventDefault()
    switchTab(tabs[next].key)
    const targetButton = event.currentTarget.parentElement?.children[next] as
      | HTMLElement
      | undefined
    targetButton?.focus()
  }

  const displayName =
    builtin?.name ?? manifest?.name ?? marketplacePlugin?.name ?? "Plugin"
  const publisher = marketplacePlugin?.repo
    ? marketplacePlugin.repo.split("/")[0]
    : manifest?.id?.split(".")[0]
  const pluginDescription =
    manifest?.description?.trim() ||
    marketplacePlugin?.description?.trim() ||
    builtin?.description?.trim()
  const sidebarContent = (
    <div className="plugin-sidebar-content">
      {/* Identity & Properties */}
      <div className="plugin-sidebar-group">
        <h3 className="plugin-sidebar-heading">{t("Properties")}</h3>
        <dl className="plugin-prop-list">
          <div className="plugin-prop-item">
            <dt>{t("Identifier")}</dt>
            <dd>
              <code>{pluginId}</code>
            </dd>
          </div>
          {pluginVersion && (
            <div className="plugin-prop-item">
              <dt>{t("Version")}</dt>
              <dd>
                {hasUpdate && marketplacePlugin ? (
                  <span>
                    v{manifest?.version} → v{marketplacePlugin.version}{" "}
                    <span
                      className="plugin-pill-status is-update"
                      style={{ marginLeft: 6, verticalAlign: "middle" }}
                    >
                      {t("Update available")}
                    </span>
                  </span>
                ) : (
                  pluginVersion
                )}
              </dd>
            </div>
          )}
          {!pi && (
            <>
              <div className="plugin-prop-item">
                <dt>{t("Minimum Plugin API")}</dt>
                <dd>{manifest?.requires?.pluginApi ?? t("Undeclared")}</dd>
              </div>
              <div className="plugin-prop-item">
                <dt>{t("Host Plugin API")}</dt>
                <dd>{pluginHostInfo("eidos-lite").pluginApiVersion}</dd>
              </div>
            </>
          )}
          <div className="plugin-prop-item">
            <dt>{t("Type")}</dt>
            <dd>
              {pi
                ? t("Pi extension")
                : builtin
                  ? t("Built-in")
                  : isTheme
                    ? t("Theme")
                    : githubRepository
                      ? "GitHub"
                      : packagePreview
                        ? t("Local package")
                        : marketplaceOnly
                          ? t("Marketplace")
                          : plugin?.developmentPath
                            ? t("Development")
                            : t("Packaged")}
            </dd>
          </div>
        </dl>
      </div>

      {pi ? (
        <div className="plugin-sidebar-group">
          <h3 className="plugin-sidebar-heading">{t("Capabilities")}</h3>
          <dl className="plugin-prop-list">
            <div className="plugin-prop-item">
              <dt>{t("Execution")}</dt>
              <dd>{t("Full access only")}</dd>
            </div>
            {pi.capabilities && (
              <>
                <div className="plugin-prop-item">
                  <dt>{t("Tools")}</dt>
                  <dd>{pi.capabilities.tools.length}</dd>
                </div>
                <div className="plugin-prop-item">
                  <dt>{t("Commands")}</dt>
                  <dd>{pi.capabilities.commands.length}</dd>
                </div>
              </>
            )}
          </dl>
        </div>
      ) : (
        <>
          {/* Capabilities count */}
          {!isTheme && (
            <div className="plugin-sidebar-group">
              <h3 className="plugin-sidebar-heading">{t("Capabilities")}</h3>
              <dl className="plugin-prop-list">
                <div className="plugin-prop-item">
                  <dt>{t("Views")}</dt>
                  <dd>{views.length}</dd>
                </div>
                <div className="plugin-prop-item">
                  <dt>{t("Actions & Commands")}</dt>
                  <dd>{actions.length}</dd>
                </div>
                <div className="plugin-prop-item">
                  <dt>{t("Formatters")}</dt>
                  <dd>{formatters.length}</dd>
                </div>
                {hooks.length > 0 && (
                  <div className="plugin-prop-item">
                    <dt>{t("File hooks")}</dt>
                    <dd>{hooks.length}</dd>
                  </div>
                )}
                {background && (
                  <div className="plugin-prop-item">
                    <dt>{t("Background service")}</dt>
                    <dd>1</dd>
                  </div>
                )}
                {manifest?.sidecar && (
                  <div className="plugin-prop-item">
                    <dt>{t("Native process")}</dt>
                    <dd>{manifest.sidecar.command}</dd>
                  </div>
                )}
              </dl>
            </div>
          )}

          {/* Security Summary */}
          <div className="plugin-sidebar-group">
            <h3 className="plugin-sidebar-heading">
              {t("Security & Sandbox")}
            </h3>
            <dl className="plugin-prop-list">
              <div className="plugin-prop-item">
                <dt>{t("Execution")}</dt>
                <dd>{runtimeLabel}</dd>
              </div>
              <div className="plugin-prop-item">
                <dt>
                  {t(background ? "Page network access" : "Network Access")}
                </dt>
                <dd>
                  {isTheme ? (
                    <span>{t("No network access")}</span>
                  ) : publicPageNetwork ? (
                    <span>{t("All public HTTPS services")}</span>
                  ) : hasConnections ? (
                    <span>{t("Authenticated connections")}</span>
                  ) : manifest?.browser?.networkOrigins?.length ? (
                    <span>
                      {manifest.browser.networkOrigins.length} domain(s)
                    </span>
                  ) : (
                    <span>
                      {t("No external network access (100% offline)")}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          {background && (
            <div className="plugin-sidebar-group">
              <h3 className="plugin-sidebar-heading">
                {t("Background service")}
              </h3>
              <dl className="plugin-prop-list">
                <div className="plugin-prop-item">
                  <dt>{t("Startup")}</dt>
                  <dd>
                    {t(
                      background.autoStart
                        ? "Automatically when this Space opens, after approval"
                        : "Started by a plugin page or command, after approval"
                    )}
                  </dd>
                </div>
                <div className="plugin-prop-item">
                  <dt>{t("Background network access")}</dt>
                  <dd className="break-all">
                    {backgroundNetwork || t("No network access")}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {/* Resources & Links */}
          <div className="plugin-sidebar-group">
            <h3 className="plugin-sidebar-heading">{t("Resources")}</h3>
            <div className="plugin-resource-links">
              {marketplacePlugin?.repo ? (
                <a
                  href={
                    marketplacePlugin.repo.startsWith("http")
                      ? marketplacePlugin.repo
                      : `https://github.com/${marketplacePlugin.repo}`
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="plugin-resource-link"
                  onClick={(e) => {
                    e.preventDefault()
                    const url = marketplacePlugin.repo.startsWith("http")
                      ? marketplacePlugin.repo
                      : `https://github.com/${marketplacePlugin.repo}`
                    void window.eidosLite?.openExternalUrl(url)
                  }}
                >
                  <ExternalLink size={13} aria-hidden="true" />
                  <span>{t("Repository")}</span>
                </a>
              ) : null}
              {plugin?.developmentPath ? (
                <div className="plugin-resource-dev-path">
                  <span className="text-muted-foreground text-xs">
                    {t("Load development source…")}:
                  </span>
                  <code className="break-all text-[11px] block mt-1">
                    {plugin.developmentPath}
                  </code>
                </div>
              ) : null}
              {!marketplacePlugin?.repo && !plugin?.developmentPath ? (
                <p className="text-muted-foreground text-xs">
                  {t("Eidos Plugins 1.0 Local Runtime")}
                </p>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  )

  return (
    <div
      ref={containerRef}
      className={`plugin-manager plugin-detail-container${
        variant === "settings" ? " plugin-manager-settings" : ""
      }${isMobile ? " is-mobile" : ""}`}
    >
      {/* Back to list navigation (only in settings modal; page mode uses titlebar breadcrumb) */}
      {variant === "settings" && (
        <div className="plugin-detail-topbar">
          <button
            type="button"
            className="settings-button settings-button-quiet plugin-detail-back"
            onClick={onBack}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>{t("Plugins")}</span>
          </button>
        </div>
      )}

      {/* Hero Header Area */}
      <header className="plugin-detail-hero">
        <div
          className="plugin-detail-icon-box"
          style={getPluginIconBadgeStyle(pluginId, displayName, pluginIcon)}
        >
          <PluginIcon
            icon={pluginIcon}
            id={pluginId}
            name={displayName}
            className="plugin-detail-hero-icon"
          />
        </div>

        <div className="plugin-detail-meta">
          <div className="plugin-detail-title-row">
            <h1 tabIndex={-1} className="plugin-detail-title">
              {displayName}
            </h1>
            {plugin?.developmentPath && (
              <span className="plugin-tag-dev">
                <Code2 size={12} aria-hidden="true" />
                {t("Development")}
              </span>
            )}
          </div>

          <div className="plugin-detail-subrow">
            {publisher ? (
              <span className="plugin-detail-publisher">{publisher}</span>
            ) : null}
            <span className="plugin-detail-id">
              <code>{pluginId}</code>
              <button
                type="button"
                className="plugin-copy-btn"
                title={copiedId ? t("Copied to clipboard") : t("Identifier")}
                onClick={() => copyText(pluginId)}
              >
                {copiedId ? <Check size={11} /> : <Copy size={11} />}
              </button>
            </span>
            <span className="plugin-detail-dot">·</span>
            <span className="plugin-detail-version">
              {pi
                ? [t("Pi extension"), pi.npm && `npm · v${pi.npm.version}`]
                    .filter(Boolean)
                    .join(" · ")
                : builtin
                  ? t("Built-in")
                  : plugin?.unavailable
                    ? t("Unknown version")
                    : `v${pluginVersion}`}
            </span>
            {previewPending && plugin && (
              <span className="plugin-detail-version">
                · {t("Installed")}: v{plugin.manifest.version}
              </span>
            )}
            <span className="plugin-detail-dot">·</span>
            {hasUpdate && marketplacePlugin && (
              <>
                <span className="plugin-status-pill is-update">
                  <ArrowUpCircle
                    size={12}
                    className="status-icon"
                    aria-hidden="true"
                  />
                  <span>
                    {t("Update available: v{version}", {
                      version: marketplacePlugin.version,
                    })}
                  </span>
                </span>
                <span className="plugin-detail-dot">·</span>
              </>
            )}
            {previewPending && plugin && (
              <>
                <span className="plugin-status-pill is-update">
                  {t("Update")}
                </span>
                <span className="plugin-detail-dot">·</span>
              </>
            )}
            {plugin || pi ? (
              <span
                className={`plugin-status-pill ${
                  (plugin ?? pi)?.enabled ? "is-enabled" : "is-disabled"
                }`}
              >
                {(plugin ?? pi)?.unavailable ? (
                  <>
                    <CircleSlash
                      size={12}
                      className="status-icon"
                      aria-hidden="true"
                    />
                    <span>{t("Unavailable")}</span>
                  </>
                ) : (plugin ?? pi)?.enabled ? (
                  <>
                    <CheckCircle2
                      size={12}
                      className="status-icon"
                      aria-hidden="true"
                    />
                    <span>
                      {manifest?.theme ? t("Active theme") : t("Enabled")}
                    </span>
                  </>
                ) : (
                  <>
                    <CircleSlash
                      size={12}
                      className="status-icon"
                      aria-hidden="true"
                    />
                    <span>
                      {manifest?.theme
                        ? t("Installed theme")
                        : spaceAvailable
                          ? t("Disabled in this Space")
                          : t("Installed")}
                    </span>
                  </>
                )}
              </span>
            ) : marketplaceOnly || previewPending ? (
              <span className="plugin-status-pill is-disabled">
                <Download
                  size={12}
                  className="status-icon"
                  aria-hidden="true"
                />
                <span>{t("Not installed")}</span>
              </span>
            ) : (
              <span className="plugin-status-pill is-builtin">
                <Shield size={12} className="status-icon" aria-hidden="true" />
                <span>{t("Built-in")}</span>
              </span>
            )}
          </div>

          {pluginDescription && (
            <p className="plugin-detail-desc">{pluginDescription}</p>
          )}

          <div className="plugin-detail-actions">
            {compatibilityActions}
            {packagePreview && previewPending && onInstall && (
              <PluginMarketplaceInstallButton
                same={false}
                installed={Boolean(plugin)}
                hasUpdate={Boolean(plugin)}
                task={installTask}
                unavailable={busy}
                onInstall={() => void onInstall()}
              />
            )}
            {!packagePreview && hasUpdate && onInstall && (
              <PluginMarketplaceInstallButton
                same={false}
                installed={true}
                hasUpdate={true}
                task={
                  installTask ??
                  (installing
                    ? {
                        id: marketplacePlugin?.id ?? "",
                        status: "installing",
                        percent: 100,
                      }
                    : undefined)
                }
                unavailable={installDisabled}
                onInstall={() => void onInstall()}
              />
            )}

            {!packagePreview && marketplaceOnly && onInstall && (
              <PluginMarketplaceInstallButton
                same={false}
                installed={false}
                task={
                  installTask ??
                  (installing
                    ? {
                        id: marketplacePlugin?.id ?? "",
                        status: "installing",
                        percent: 100,
                      }
                    : undefined)
                }
                unavailable={installDisabled}
                onInstall={() => void onInstall()}
              />
            )}

            {plugin && manifest && !previewPending && (
              <>
                {plugin.unavailable ? null : manifest.theme ? (
                  <button
                    className={`settings-button ${plugin.enabled ? "" : "settings-button-primary"}`}
                    type="button"
                    disabled={busy}
                    aria-pressed={plugin.enabled}
                    onClick={() => void onSelectTheme?.()}
                  >
                    {plugin.enabled ? t("Use default theme") : t("Apply theme")}
                  </button>
                ) : spaceAvailable ? (
                  <button
                    className={`settings-button ${
                      plugin.enabled ? "" : "settings-button-primary"
                    }`}
                    type="button"
                    disabled={busy}
                    aria-pressed={plugin.enabled}
                    onClick={() => void onToggleEnable()}
                  >
                    {plugin.enabled ? t("Disable") : t("Enable in this Space")}
                  </button>
                ) : null}
                <button
                  className="settings-button"
                  type="button"
                  disabled={busy}
                  onClick={() => void onUninstall()}
                >
                  {t("Uninstall")}
                </button>
              </>
            )}

            {canOpenPage && (
              <button
                type="button"
                className="settings-button"
                disabled={busy || !plugin?.enabled}
                onClick={() => onOpenPage?.(`${manifest?.id}/${pageView.id}`)}
              >
                <ExternalLink size={12} aria-hidden="true" />
                <span>{t("Open")}</span>
              </button>
            )}

            {!previewPending && (settingsView || hasConnections) && (
              <button
                type="button"
                className={`settings-button ${
                  activeTab === "settings"
                    ? "settings-button-active"
                    : "settings-button-quiet"
                }`}
                onClick={() => switchTab("settings")}
              >
                <Settings size={12} aria-hidden="true" />
                <span>{t("Settings")}</span>
              </button>
            )}
          </div>
          {!previewPending && onOpenFileSettings ? (
            <div className="plugin-detail-file-defaults">
              {fileDefaults?.length ? (
                <span
                  className="plugin-manager-caption"
                  id={`${id}-file-defaults`}
                >
                  {t("Default editor in this Space for {extensions}", {
                    extensions: fileDefaults.join(", "),
                  })}
                </span>
              ) : null}
              <button
                type="button"
                className="settings-button settings-button-quiet"
                aria-describedby={
                  fileDefaults?.length ? `${id}-file-defaults` : undefined
                }
                disabled={busy}
                onClick={onOpenFileSettings}
              >
                {t("Open file settings")}
              </button>
            </div>
          ) : null}
          {packagePreview && (
            <p className="plugin-manager-caption">
              {githubRepository
                ? t("GitHub release: {repository} / {filename}", {
                    repository: githubRepository,
                    filename: packagePreview.filename,
                  })
                : t("Local package: {filename}", {
                    filename: packagePreview.filename,
                  })}
            </p>
          )}
          {((previewPending && !plugin) || marketplaceOnly) && (
            <p className="plugin-manager-caption">
              {installSpaceName
                ? t("Install for Space: {space}", { space: installSpaceName })
                : t("Enable in this Space")}
            </p>
          )}
        </div>
      </header>

      {error && (
        <p role="alert" className="plugin-manager-error">
          {error}
        </p>
      )}
      {plugin?.unavailable && (
        <p role="alert" className="plugin-manager-error">
          {t("Installed plugin cannot be read. Reinstall or uninstall it.")}
        </p>
      )}
      {compatibility && !compatibility.compatible && (
        <p role="alert" className="plugin-manager-error">
          {compatibility.message}
        </p>
      )}

      {/* Tabs navigation */}
      <div className="plugin-detail-tabs" role="tablist">
        {tabs.map((tabItem, index) => (
          <button
            key={tabItem.key}
            type="button"
            role="tab"
            id={`${id}-${tabItem.key}`}
            aria-controls={`${id}-${tabItem.key}-panel`}
            aria-selected={activeTab === tabItem.key}
            tabIndex={activeTab === tabItem.key ? 0 : -1}
            onClick={() => switchTab(tabItem.key)}
            onKeyDown={(e) => handleTabKeyDown(e, index)}
          >
            {tabItem.label}
            {tabItem.count !== undefined && (
              <span className="tab-count">{tabItem.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* Main Two-Column Layout */}
      <div className="plugin-detail-body">
        {/* Left Column: Tab Content */}
        <main
          className="plugin-detail-main"
          id={`${id}-${activeTab}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-${activeTab}`}
        >
          {activeTab === "details" && (
            <div className="plugin-tab-details space-y-6">
              {readmeFallback && readmeIdentity === readmeKey && (
                <p className="plugin-detail-description">
                  {t(
                    "This documentation is not available in your language. Showing {locale}.",
                    { locale: readmeFallback }
                  )}
                </p>
              )}
              {screenshots.length > 0 && (
                <PluginScreenshotCarousel
                  key={marketplacePlugin?.id}
                  screenshots={screenshots}
                  onPreview={setActiveScreenshot}
                />
              )}
              {builtin ? (
                <div className="plugin-builtin-content">{builtin.details}</div>
              ) : (readmeLoading || readmeIdentity !== readmeKey) &&
                !readmeHtml ? (
                <div className="plugin-readme-loading">
                  <p role="status">{t("Loading documentation…")}</p>
                </div>
              ) : readmeHtml ? (
                <section
                  className="plugin-readme-card markdown-document eme-static"
                  dangerouslySetInnerHTML={{ __html: readmeHtml }}
                  onClick={(e) => {
                    const anchor = (e.target as HTMLElement).closest("a")
                    if (anchor && anchor.href) {
                      e.preventDefault()
                      void window.eidosLite?.openExternalUrl(anchor.href)
                    }
                  }}
                />
              ) : marketplaceOnly ? (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Info size={16} aria-hidden="true" />
                    <span>{t("Marketplace")}</span>
                  </h2>
                  <ul className="plugin-usage-steps">
                    <li>
                      <strong>{t("Repository")}:</strong>{" "}
                      <span>{marketplacePlugin?.repo}</span>
                    </li>
                    <li>
                      <strong>{t("Version")}:</strong>{" "}
                      <span>v{marketplacePlugin?.version}</span>
                    </li>
                    <li>
                      <strong>{t("Compatibility")}:</strong>{" "}
                      <span>{marketplacePlugin?.compatibility}</span>
                    </li>
                  </ul>
                  <p className="plugin-detail-description">
                    {t(
                      "Install this plugin to see its views, commands, and settings."
                    )}
                  </p>
                </section>
              ) : isTheme ? (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Info size={16} aria-hidden="true" />
                    <span>{t("How to Use")}</span>
                  </h2>
                  <p className="plugin-detail-description">
                    {t(
                      "Apply this theme to customize Eidos Lite on this device. Your light, dark, or system appearance setting still chooses the palette."
                    )}
                  </p>
                </section>
              ) : (
                <>
                  {/* Highlights of capabilities */}
                  {views.length > 0 && (
                    <section className="plugin-section-card">
                      <h2 className="plugin-section-title">
                        <Layers size={16} aria-hidden="true" />
                        <span>{t("Views")}</span>
                      </h2>
                      <div className="plugin-grid-cards">
                        {views.map((v) => (
                          <div key={v.id} className="plugin-feature-item">
                            <div className="plugin-feature-item-header">
                              <strong>{v.title}</strong>
                              <span className="plugin-chip">
                                {v.kind === "page" ? t("Page") : t("File view")}
                              </span>
                            </div>
                            <p className="plugin-feature-item-sub">
                              {viewResource(v) === "table"
                                ? t(
                                    "Add this view from any table view tabs menu."
                                  )
                                : viewResource(v) === "page"
                                  ? t("Standalone workspace page.")
                                  : t("Custom file presentation.")}
                            </p>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Usage Guide */}
                  <section className="plugin-section-card">
                    <h2 className="plugin-section-title">
                      <Info size={16} aria-hidden="true" />
                      <span>{t("How to Use")}</span>
                    </h2>
                    <ul className="plugin-usage-steps">
                      {views.some((v) => viewResource(v) === "table") && (
                        <li>
                          <strong>{t("Table view")}:</strong>{" "}
                          <span>
                            {t(
                              "Open any table in your .eidos file, click '+' in the view tab bar, and select this plugin view to create an interactive layout."
                            )}
                          </span>
                        </li>
                      )}
                      {views.some((v) => viewResource(v) === "page") && (
                        <li>
                          <strong>{t("Page")}:</strong>{" "}
                          <span>
                            {t(
                              "Navigate to this plugin's page from the sidebar navigation or click 'Open' above."
                            )}
                          </span>
                        </li>
                      )}
                      {formatters.length > 0 && (
                        <li>
                          <strong>{t("Formatter")}:</strong>{" "}
                          <span>
                            {t(
                              "Automatically formats matching files on save or via the 'Format Document' command."
                            )}
                          </span>
                        </li>
                      )}
                      {actions.length > 0 && (
                        <li>
                          <strong>{t("Command")}:</strong>{" "}
                          <span>
                            {t(
                              "Trigger commands from the Command Palette (Cmd/Ctrl + K)."
                            )}
                          </span>
                        </li>
                      )}
                    </ul>
                  </section>
                </>
              )}
            </div>
          )}

          {activeTab === "features" && (
            <div className="plugin-tab-features space-y-6">
              {manifest?.agent && (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">Pite</h2>
                  <div className="plugin-table-list">
                    {tools.map((tool) => (
                      <div key={tool.id} className="plugin-table-row">
                        <div className="plugin-table-row-info">
                          <strong>{tool.id} · QuickJS</strong>
                          <span>{tool.description}</span>
                          {tool.extensions && (
                            <code>{tool.extensions.join(", ")}</code>
                          )}
                        </div>
                      </div>
                    ))}
                    {skills.map((skill) => (
                      <details className="plugin-table-row-info" key={skill.id}>
                        <summary>
                          /plugin:{manifest.id}:{skill.id}
                        </summary>
                        <p>{skill.description}</p>
                        <pre className="pi-extension-source">{skill.body}</pre>
                      </details>
                    ))}
                  </div>
                </section>
              )}
              {backgroundDetails}
              {/* Views */}
              {views.length > 0 && (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Layers size={16} aria-hidden="true" />
                    <span>{t("Views")}</span>
                  </h2>
                  <div className="plugin-table-list">
                    {views.map((view) => (
                      <div className="plugin-table-row" key={`view/${view.id}`}>
                        <div className="plugin-table-row-info">
                          <div className="plugin-table-row-name">
                            <strong>{view.title}</strong>
                            <code>{view.id}</code>
                          </div>
                          <div className="plugin-table-row-meta">
                            <span>
                              {viewResource(view) === "page"
                                ? t("Page")
                                : `${t("File view")} · ${
                                    view.access === "write"
                                      ? t("Read and write")
                                      : t("Read only")
                                  }`}
                            </span>
                            <span>·</span>
                            <span>{view.entry}</span>
                          </div>
                        </div>
                        {viewResource(view) === "page" && canOpenPage && (
                          <button
                            type="button"
                            className="settings-button"
                            disabled={busy || !plugin?.enabled}
                            onClick={() =>
                              onOpenPage?.(`${manifest?.id}/${view.id}`)
                            }
                          >
                            {t("Open")}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Actions & Commands */}
              {actions.length > 0 && (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Terminal size={16} aria-hidden="true" />
                    <span>{t("Actions & Commands")}</span>
                  </h2>
                  <div className="plugin-table-list">
                    {actions.map((action) => (
                      <div
                        className="plugin-table-row"
                        key={`action/${action.id}`}
                      >
                        <div className="plugin-table-row-info">
                          <div className="plugin-table-row-name">
                            <strong>{action.title}</strong>
                            <code>{action.id}</code>
                          </div>
                          <div className="plugin-table-row-meta">
                            <span>{action.context}</span>
                            {action.extensions?.length ? (
                              <>
                                <span>·</span>
                                <span>{action.extensions.join(", ")}</span>
                              </>
                            ) : null}
                            <span>·</span>
                            <span>
                              {action.access === "write"
                                ? t("Read and write")
                                : t("Read only")}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Formatters */}
              {formatters.length > 0 && (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <FileCode size={16} aria-hidden="true" />
                    <span>{t("Formatters")}</span>
                  </h2>
                  <div className="plugin-table-list">
                    {formatters.map((formatter) => (
                      <div
                        className="plugin-table-row"
                        key={`formatter/${formatter.id}`}
                      >
                        <div className="plugin-table-row-info">
                          <div className="plugin-table-row-name">
                            <strong>{formatter.title}</strong>
                            <code>{formatter.id}</code>
                          </div>
                          <div className="plugin-table-row-meta">
                            <span>{formatter.extensions.join(", ")}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Placements */}
              {placements.length > 0 && (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Layers size={16} aria-hidden="true" />
                    <span>{t("Placements")}</span>
                  </h2>
                  <div className="plugin-table-list">
                    {placements.map((p, idx) => (
                      <div
                        className="plugin-table-row"
                        key={`placement/${idx}`}
                      >
                        <div className="plugin-table-row-info">
                          <div className="plugin-table-row-name">
                            <code>{p.location}</code>
                          </div>
                          <div className="plugin-table-row-meta">
                            {"view" in p && p.view ? (
                              <span>View: {p.view}</span>
                            ) : null}
                            {"action" in p && p.action ? (
                              <span>Action: {p.action}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {activeTab === "settings" && !previewPending && (
            <div className="plugin-tab-settings">
              {hasDeclarativeSettings &&
                manifest &&
                plugin?.enabled &&
                spaceAvailable && (
                  <PluginDeclarativeSettings
                    key={`${manifest.id}:${plugin.hash}`}
                    manifest={manifest}
                  />
                )}
              {hasConnections &&
                manifest &&
                plugin?.enabled &&
                spaceAvailable && (
                  <PluginConnectionSettings
                    key={`${manifest.id}:${plugin.hash}`}
                    manifest={manifest}
                  />
                )}
              {settingsView && plugin?.enabled && spaceAvailable ? (
                <div className="plugin-settings-surface">
                  <PluginPage
                    pageKey={`${manifest?.id}/${settingsView.view}`}
                    onClose={() => {}}
                    onNavigate={onOpenPage ?? (() => {})}
                  />
                </div>
              ) : (settingsView || hasConnections || hasDeclarativeSettings) &&
                (!plugin?.enabled || !spaceAvailable) ? (
                <div className="plugin-empty-notice">
                  <p>
                    {t(
                      "Enable this plugin in this Space to configure its settings."
                    )}
                  </p>
                  {spaceAvailable && (
                    <button
                      className="settings-button settings-button-primary mt-3"
                      type="button"
                      disabled={busy}
                      onClick={() => void onToggleEnable()}
                    >
                      {t("Enable")}
                    </button>
                  )}
                </div>
              ) : !hasConnections && !hasDeclarativeSettings ? (
                <p className="plugin-detail-description">
                  {t("This plugin has no configurable settings.")}
                </p>
              ) : null}
            </div>
          )}

          {activeTab === "runtime" && (
            <div className="plugin-tab-runtime space-y-6">
              {backgroundDetails}
              {/* Security & Sandbox Spec */}
              {isTheme ? (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Shield size={16} aria-hidden="true" />
                    <span>{t("Runtime & Security")}</span>
                  </h2>
                  <p className="plugin-detail-description">
                    {t(
                      "Theme packages contain validated colors, fonts, and layout tokens. They have no executable code, network access, or access to Space data."
                    )}
                  </p>
                </section>
              ) : (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Shield size={16} aria-hidden="true" />
                    <span>{t("Security & Sandbox")}</span>
                  </h2>
                  <div className="plugin-spec-grid">
                    <div className="plugin-spec-item">
                      <span className="plugin-spec-label">
                        {t("Execution")}
                      </span>
                      <span className="plugin-spec-value">{runtimeLabel}</span>
                    </div>
                    <div className="plugin-spec-item">
                      <span className="plugin-spec-label">
                        {t("CSP Policy")}
                      </span>
                      <span className="plugin-spec-value">
                        <code>sandbox="allow-scripts"</code>
                      </span>
                    </div>
                    <div className="plugin-spec-item">
                      <span className="plugin-spec-label">
                        {t(
                          background ? "Page network access" : "Network Access"
                        )}
                      </span>
                      <span className="plugin-spec-value">
                        {publicPageNetwork && (
                          <span>{t("All public HTTPS services")}</span>
                        )}
                        {!!manifest?.browser?.networkOrigins?.length && (
                          <div className="space-y-1">
                            {manifest.browser.networkOrigins.map((origin) => (
                              <code key={origin} className="block text-xs">
                                {origin}
                              </code>
                            ))}
                          </div>
                        )}
                        {hasConnections ? (
                          <div className="space-y-1">
                            {Object.values(manifest?.connections ?? {}).map(
                              (connection) => (
                                <code
                                  key={connection.url}
                                  className="block break-all text-xs"
                                >
                                  {connection.url}
                                </code>
                              )
                            )}
                          </div>
                        ) : !publicPageNetwork &&
                          !manifest?.browser?.networkOrigins?.length ? (
                          <span>
                            {t("No external network access (100% offline)")}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <div className="plugin-spec-item">
                      <span className="plugin-spec-label">
                        {t("Storage Quota")}
                      </span>
                      <span className="plugin-spec-value">
                        {manifest?.storage?.maxBytes
                          ? formatBytes(manifest.storage.maxBytes)
                          : t("Default sandbox quota")}
                      </span>
                    </div>
                    {manifest?.workspace?.files && (
                      <div className="plugin-spec-item">
                        <span className="plugin-spec-label">
                          {t("Space files")}
                        </span>
                        <span className="plugin-spec-value">
                          {manifest.workspace.files === true ||
                          (typeof manifest.workspace.files === "object" &&
                            manifest.workspace.files.write)
                            ? t("Can read and write files in this Space.")
                            : t("Can read files in this Space.")}
                        </span>
                      </div>
                    )}
                    {hooks.length > 0 && (
                      <div className="plugin-spec-item">
                        <span className="plugin-spec-label">
                          {t("File hooks")}
                        </span>
                        <span className="plugin-spec-value">
                          {t(
                            "Runs automatically after local saves or renames."
                          )}{" "}
                          {hooks.some((hook) => hook.access === "write")
                            ? t(
                                "Can update the current document and its filename."
                              )
                            : t("Read-only")}
                        </span>
                      </div>
                    )}
                    {manifest?.workspace?.filemeta && (
                      <div className="plugin-spec-item">
                        <span className="plugin-spec-label">
                          {t("File property namespaces")}
                        </span>
                        <span className="plugin-spec-value">
                          {manifest.workspace.filemeta.namespaces.join(", ")} ·{" "}
                          {manifest.workspace.filemeta.write
                            ? t("Read and write")
                            : t("Read only")}
                        </span>
                      </div>
                    )}
                    {manifest?.ai?.length ? (
                      <div className="plugin-spec-item">
                        <span className="plugin-spec-label">{t("Models")}</span>
                        <span className="plugin-spec-value">
                          {manifest.ai.join(", ")}
                        </span>
                      </div>
                    ) : null}
                    {manifest?.eidosFiles && (
                      <div className="plugin-spec-item">
                        <span className="plugin-spec-label">
                          {t("Eidos files")}
                        </span>
                        <span className="plugin-spec-value">
                          {[
                            manifest.eidosFiles.write
                              ? t("Read and write")
                              : t("Read only"),
                            manifest.eidosFiles.attachments
                              ? t("Attachments")
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Package Integrity */}
              {plugin?.hash && (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <HardDrive size={16} aria-hidden="true" />
                    <span>{t("Integrity (SHA-256)")}</span>
                  </h2>
                  <div className="plugin-hash-box">
                    <code className="plugin-hash-text">{plugin.hash}</code>
                    <button
                      type="button"
                      className="plugin-copy-btn"
                      title={
                        copiedHash
                          ? t("Copied to clipboard")
                          : t("Integrity (SHA-256)")
                      }
                      onClick={() => copyText(plugin.hash, true)}
                    >
                      {copiedHash ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                  </div>
                </section>
              )}

              {/* Development Source */}
              {plugin?.developmentPath && (
                <section className="plugin-section-card">
                  <h2 className="plugin-section-title">
                    <Code2 size={16} aria-hidden="true" />
                    <span>{t("Development")}</span>
                  </h2>
                  <p className="plugin-spec-value">
                    <code>{plugin.developmentPath}</code>
                  </p>
                </section>
              )}
            </div>
          )}

          {activeTab === "properties" && (
            <div className="plugin-tab-properties">{sidebarContent}</div>
          )}
        </main>

        {/* Right Column: Metadata Sidebar (desktop only) */}
        {!isMobile && (
          <aside className="plugin-detail-sidebar" aria-label={t("Properties")}>
            {sidebarContent}
          </aside>
        )}
      </div>

      {activeScreenshot && (
        <div
          className="plugin-screenshot-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={activeScreenshot.alt}
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveScreenshot(null)
          }}
        >
          <div className="plugin-screenshot-modal">
            <button
              type="button"
              className="plugin-screenshot-close"
              onClick={() => setActiveScreenshot(null)}
              aria-label={t("Close")}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <img
              src={activeScreenshot.src}
              alt={activeScreenshot.alt}
              className="plugin-screenshot-modal-img"
            />
            {activeScreenshot.alt && (
              <p className="plugin-screenshot-modal-caption">
                {activeScreenshot.alt}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
