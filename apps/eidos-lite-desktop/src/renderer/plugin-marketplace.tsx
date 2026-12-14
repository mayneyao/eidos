import { MessagesSquare, RotateCw } from "lucide-react"
import { useAgentSkills } from "./agent/settings/use-agent-skills"
import {
  type PluginListing,
  type PluginMarketplace,
  type PluginInstallTask,
  isPluginUpdateAvailable,
  isPluginInstallActive,
} from "../shared/plugins"
import { PluginIcon, getPluginIconBadgeStyle } from "./plugin-icon"
import { useEidosLiteI18n } from "./i18n"
import { localizeMarketplacePlugin } from "./plugin-localization"

export function PluginMarketplaceInstallButton({
  same,
  installed,
  hasUpdate = false,
  task,
  unavailable,
  onInstall,
}: {
  same: boolean
  installed: boolean
  hasUpdate?: boolean
  task?: PluginInstallTask
  unavailable: boolean
  onInstall(): void
}) {
  const { t } = useEidosLiteI18n()
  const isQueued = task?.status === "queued"
  const isDownloading = task?.status === "downloading"
  const isInstalling = task?.status === "installing"
  const inProgress = isPluginInstallActive(task)

  const isPrimary = hasUpdate || (!installed && !same)

  const className = [
    "settings-button",
    "plugin-install-btn",
    isPrimary ? "settings-button-primary" : "",
    hasUpdate ? "is-update-btn" : "",
    isQueued ? "is-queued" : "",
    isDownloading ? "is-downloading" : "",
    isInstalling ? "is-installing" : "",
  ]
    .filter(Boolean)
    .join(" ")

  const label = hasUpdate
    ? isQueued
      ? t("Queued")
      : isDownloading
        ? `${task?.percent ?? 0}%`
        : isInstalling
          ? t("Updating…")
          : t("Update")
    : same
      ? t("Installed")
      : isQueued
        ? t("Queued")
        : isDownloading
          ? `${task?.percent ?? 0}%`
          : isInstalling
            ? t("Installing…")
            : installed
              ? t("Install listed version…")
              : t("Install…")

  const disabled = unavailable || (!hasUpdate && same) || inProgress

  return (
    <button
      className={className}
      disabled={disabled}
      aria-busy={inProgress || undefined}
      onClick={(e) => {
        e.stopPropagation()
        onInstall()
      }}
    >
      {isDownloading && (
        <span
          className="plugin-btn-progress-fill"
          style={{ width: `${task?.percent ?? 0}%` }}
          aria-hidden="true"
        />
      )}
      <span className="plugin-btn-label">{label}</span>
    </button>
  )
}

function CreateWithAgent({ onNewSkill }: { onNewSkill(name: string): void }) {
  const { t } = useEidosLiteI18n()
  const { skills, loading, failure } = useAgentSkills()
  if (
    loading ||
    failure ||
    !skills.some((s) => s.enabled && s.name === "lite:plugin")
  )
    return null
  return (
    <button
      type="button"
      className="settings-button settings-button-quiet"
      onClick={() => onNewSkill("lite:plugin")}
    >
      <MessagesSquare size={14} aria-hidden="true" />
      {t("Create with Agent")}
    </button>
  )
}

export function PluginMarketplaceView({
  onNewSkill,
  listing,
  busy,
  catalog,
  loading,
  error,
  refreshing,
  onRefresh,
  installTasks = {},
  onInstall,
  layout = "card",
  search,
  onSelectPlugin,
}: {
  listing: PluginListing | null
  busy: boolean
  catalog: PluginMarketplace | null
  loading: boolean
  error: string
  refreshing: boolean
  onRefresh(): void
  installTasks?: Record<string, PluginInstallTask>
  onInstall(id: string): void
  layout?: "card" | "list"
  search?: string
  onSelectPlugin?(id: string, name?: string): void
  onNewSkill?(name: string): void
}) {
  const { t, locale } = useEidosLiteI18n()
  const query = (search ?? "").trim().toLowerCase()
  const plugins =
    catalog?.plugins
      .map((plugin) => localizeMarketplacePlugin(plugin, locale))
      .filter((p) => {
        if (!query) return true
        return (
          p.name.toLowerCase().includes(query) ||
          p.id.toLowerCase().includes(query) ||
          p.description.toLowerCase().includes(query)
        )
      }) ?? []
  const unavailable = !listing || Boolean(catalog?.cached)
  return (
    <div>
      <div className="plugin-manager-tab-header">
        <p className="plugin-manager-caption">
          {catalog?.cached
            ? t("Showing a saved catalog. Connect to install plugins.")
            : t(
                "Plugins available to install on this device. Enablement is managed separately in each Space."
              )}
        </p>
        <div className="plugin-marketplace-create">
          <a
            className="underline underline-offset-2"
            href={`https://docs.eidos.space${locale === "zh" ? "/zh-cn" : ""}/plugins/guide/`}
            onClick={(event) => {
              event.preventDefault()
              void window.eidosLite?.openExternalUrl?.(
                `https://docs.eidos.space${locale === "zh" ? "/zh-cn" : ""}/plugins/guide/`
              )
            }}
          >
            {t("Plugin guide")}
          </a>
          {onNewSkill && <CreateWithAgent onNewSkill={onNewSkill} />}
        </div>
        <button
          className="settings-button settings-button-quiet"
          type="button"
          disabled={refreshing}
          title={t("Refresh")}
          onClick={onRefresh}
        >
          <RotateCw
            size={12}
            className={refreshing ? "animate-spin" : undefined}
            aria-hidden="true"
          />
          <span>{t("Refresh")}</span>
        </button>
      </div>
      {loading && !catalog && <p role="status">{t("Loading plugins…")}</p>}
      {error && (
        <p role="alert" className="plugin-manager-error">
          {error}
        </p>
      )}

      {layout === "card" ? (
        <div className="plugin-manager-grid">
          {plugins.map((p) => {
            const installed = listing?.plugins.find(
              (item) => item.manifest.id === p.id
            )
            const same = installed?.hash === p.sha256
            const hasUpdate = isPluginUpdateAvailable(
              installed?.manifest.version,
              p.version
            )
            return (
              <div
                className="plugin-card plugin-marketplace-card"
                key={p.id}
                onClick={() => onSelectPlugin?.(p.id, p.name)}
                role={onSelectPlugin ? "button" : undefined}
                tabIndex={onSelectPlugin ? 0 : undefined}
                onKeyDown={
                  onSelectPlugin
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          onSelectPlugin(p.id, p.name)
                        }
                      }
                    : undefined
                }
              >
                <div className="plugin-card-header">
                  <div
                    className="plugin-card-icon-box"
                    style={getPluginIconBadgeStyle(p.id, p.name, p.icon)}
                  >
                    <PluginIcon
                      icon={p.icon}
                      id={p.id}
                      name={p.name}
                      className="plugin-card-icon"
                    />
                  </div>
                  <div className="plugin-card-title-group">
                    <strong className="plugin-card-title">{p.name}</strong>
                    <span className="plugin-card-id">{p.id}</span>
                  </div>
                </div>
                <p className="plugin-card-desc">{p.description}</p>
                <div className="plugin-card-footer">
                  <div className="plugin-card-badges">
                    <span className="plugin-pill-version">v{p.version}</span>
                    {hasUpdate ? (
                      <span className="plugin-pill-status is-update">
                        {t("Update available")}
                      </span>
                    ) : p.preview ? (
                      <span className="plugin-pill-status is-dev">
                        {t("Preview")}
                      </span>
                    ) : null}
                  </div>
                  <PluginMarketplaceInstallButton
                    same={same}
                    installed={Boolean(installed)}
                    hasUpdate={hasUpdate}
                    task={installTasks[p.id]}
                    unavailable={unavailable}
                    onInstall={() => onInstall(p.id)}
                  />
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="plugin-manager-list">
          {plugins.map((p) => {
            const installed = listing?.plugins.find(
              (item) => item.manifest.id === p.id
            )
            const same = installed?.hash === p.sha256
            const hasUpdate = isPluginUpdateAvailable(
              installed?.manifest.version,
              p.version
            )
            return (
              <div
                className="plugin-marketplace-row"
                key={p.id}
                onClick={() => onSelectPlugin?.(p.id, p.name)}
                role={onSelectPlugin ? "button" : undefined}
                tabIndex={onSelectPlugin ? 0 : undefined}
                onKeyDown={
                  onSelectPlugin
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          onSelectPlugin(p.id, p.name)
                        }
                      }
                    : undefined
                }
              >
                <div
                  className="plugin-row-icon-box"
                  style={getPluginIconBadgeStyle(p.id, p.name, p.icon)}
                >
                  <PluginIcon
                    icon={p.icon}
                    id={p.id}
                    name={p.name}
                    className="plugin-manager-icon"
                  />
                </div>
                <div className="plugin-marketplace-description">
                  <div className="plugin-row-title-line">
                    <strong>{p.name}</strong>
                    <span className="plugin-row-id">{p.id}</span>
                  </div>
                  <div className="plugin-row-meta-line">
                    <span className="plugin-pill-version">v{p.version}</span>
                    {hasUpdate ? (
                      <span className="plugin-pill-status is-update">
                        {t("Update available")}
                      </span>
                    ) : p.preview ? (
                      <span className="plugin-pill-status is-dev">
                        {t("Preview")}
                      </span>
                    ) : null}
                    <span className="plugin-row-desc">{p.description}</span>
                  </div>
                  <small>
                    {p.repo} · {p.compatibility}
                  </small>
                </div>
                <PluginMarketplaceInstallButton
                  same={same}
                  installed={Boolean(installed)}
                  hasUpdate={hasUpdate}
                  task={installTasks[p.id]}
                  unavailable={unavailable}
                  onInstall={() => onInstall(p.id)}
                />
              </div>
            )
          })}
        </div>
      )}
      {catalog && !loading && !plugins.length && (
        <div className="plugin-manager-empty">
          <p>{t("No plugins found")}</p>
        </div>
      )}
    </div>
  )
}
