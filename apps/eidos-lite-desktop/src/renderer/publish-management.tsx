import {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  useCallback,
  useId,
  type CSSProperties,
} from "react"
import { formatBytes } from "./format-bytes"
import {
  publishCacheKey,
  readPublishCache,
  storePublishCache,
  PUBLISH_CHANGED,
} from "./publish-management-cache"
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Info,
  ListChecks,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import type {
  EidosPublicationBinding,
  EidosPublishCollectResponse,
  PublishManagementCommand,
  PublishManagementData,
} from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"
import { navigateMenu, trackMenuPointer } from "./menu-navigation"
import "./publish-management.css"
import { PublishEmptyGuide } from "./publish-site-empty"

type PendingAction = {
  id: string
  command: PublishManagementCommand
  prompt: string
  detail?: string
}

const popoverTarget = (id: string) =>
  ({ popovertarget: id }) as Record<string, string>
const popoverAuto = { popover: "auto" } as Record<string, string>

const formatLabels = {
  eidos: "Interactive Eidos File",
  form: "Form",
  markdown: "Markdown",
  html: "HTML",
  "plugin-view": "Plugin View",
  download: "Download file",
  unknown: "Unknown format",
} as const
type FileFormat = keyof typeof formatLabels

function publicationFormat(
  pub: PublishManagementData["publications"][number],
  binding?: EidosPublicationBinding
): FileFormat {
  if (
    pub.format &&
    pub.format !== "site" &&
    Object.hasOwn(formatLabels, pub.format)
  )
    return pub.format
  if (!binding || !pub.version || binding.currentVersionId !== pub.version)
    return "unknown"
  if (binding.driverId === "org.eidos.driver.file")
    return binding.pluginView
      ? "plugin-view"
      : binding.htmlPage
        ? "html"
        : "download"
  if (binding.driverId === "org.eidos.driver.markdown") return "markdown"
  if (binding.driverId === "org.eidos.driver.form") return "form"
  if (binding.driverId === "org.eidos.driver.eidos") return "eidos"
  return "unknown"
}

function usageRatio(value: number, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) return 0
  return Math.min(1, Math.max(0, value / limit))
}

function usageTone(
  value: number,
  limit: number
): "normal" | "warning" | "danger" {
  const ratio = usageRatio(value, limit)
  if (ratio >= 0.95) return "danger"
  if (ratio >= 0.8) return "warning"
  return "normal"
}

function usageRingStyle(value: number, limit: number): CSSProperties {
  return {
    "--usage-angle": `${usageRatio(value, limit) * 360}deg`,
  } as CSSProperties
}

function usageBarStyle(value: number, limit: number): CSSProperties {
  return {
    "--usage-percent": `${usageRatio(value, limit) * 100}%`,
  } as CSSProperties
}

function siteTitle(
  pub: PublishManagementData["publications"][number],
  binding?: EidosPublicationBinding
) {
  const path = binding?.relativePath
  return (
    (path?.endsWith("/dist") ? path.split("/").at(-2) : path) ||
    pub.slug.replace(/^sites\//, "")
  )
}

function UsageMeter({
  label,
  value,
  limit,
  display,
}: {
  label: string
  value: number
  limit: number
  display: string
}) {
  const tone = usageTone(value, limit)
  return (
    <div className="publish-meter" data-tone={tone}>
      <div className="publish-meter-head">
        <span>{label}</span>
        <span>{display}</span>
      </div>
      <div
        className="publish-meter-track"
        role="meter"
        aria-label={label}
        aria-valuetext={display}
        aria-valuemin={0}
        aria-valuemax={Math.max(limit, 1)}
        aria-valuenow={Math.min(value, Math.max(limit, 1))}
        style={usageBarStyle(value, limit)}
      >
        <span className="publish-meter-fill" aria-hidden="true" />
      </div>
    </div>
  )
}

export function PublishManagement({
  siteId,
  setSiteId,
  bindings,
  origin,
  accountId,
  onCollect,
  onOpenResponses,
  onUpdate,
}: {
  siteId: string | null
  setSiteId: (id: string | null) => void
  bindings: EidosPublicationBinding[]
  origin?: string
  accountId: string | null
  onOpenResponses: (binding: EidosPublicationBinding) => void
  onCollect: (
    binding: EidosPublicationBinding
  ) => Promise<EidosPublishCollectResponse>
  onUpdate: (
    binding: EidosPublicationBinding,
    site: boolean,
    rect: DOMRect
  ) => void
}) {
  const { t, locale } = useEidosLiteI18n()
  const usageId = useId()
  const cacheKey =
    origin && accountId ? publishCacheKey(origin, accountId) : null
  const [snapshot, setSnapshot] = useState(() =>
    readPublishCache(cacheKey, accountId)
  )
  const data = snapshot?.data
  const [tab, setTab] = useState<"publications" | "trash">("publications")
  const [busy, setBusy] = useState(false)
  const [fileFormat, setFileFormat] = useState<FileFormat | "all">("all")
  const [publicationKind, setPublicationKind] = useState<
    "all" | "site" | "file" | "form"
  >("all")
  const [collecting, setCollecting] = useState<string | null>(null)
  const collectionLock = useRef(false)
  const [feedback, setFeedback] = useState<{
    id: string
    message: string
    failed: boolean
  } | null>(null)

  async function collect(binding: EidosPublicationBinding) {
    if (collectionLock.current) return
    collectionLock.current = true
    setCollecting(binding.publicationId)
    setFeedback(null)
    try {
      const result = await onCollect(binding)
      setFeedback({
        id: binding.publicationId,
        failed: !result.ok,
        message: result.ok
          ? t("{count} responses collected", {
              count: result.result.importedSubmissions,
            })
          : result.failure.message,
      })
    } catch (error) {
      setFeedback({
        id: binding.publicationId,
        failed: true,
        message: error instanceof Error ? error.message : String(error),
      })
    } finally {
      collectionLock.current = false
      setCollecting(null)
    }
  }

  const [queries, setQueries] = useState({
    publications: "",
    trash: "",
  })
  const site = data?.publications.find(
    (pub) => pub.publicationId === siteId && pub.kind === "site" && pub.online
  )
  const list = useRef<HTMLDivElement>(null)
  const offsets = useRef({ publications: 0, trash: 0 })
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = site ? 0 : offsets.current[tab]
  }, [tab, site?.publicationId])

  const [refreshError, setRefreshError] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState("")
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sequence = useRef(0)
  const mutating = useRef(false)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [claimFor, setClaimFor] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<PendingAction | null>(null)

  const showTransientNotice = useCallback((message: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    setNotice(message)
    noticeTimer.current = setTimeout(() => {
      setNotice((current) => (current === message ? "" : current))
      noticeTimer.current = null
    }, 2400)
  }, [])

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current)
    },
    []
  )

  const accept = useCallback(
    (value: PublishManagementData) => {
      if (value.accountId && value.accountId !== accountId)
        throw Error(t("Account changed. Reopen Publish."))
      const next = { at: Date.now(), data: value }
      setSnapshot(next)
      if (cacheKey && value.accountId === accountId)
        storePublishCache(cacheKey, next)
    },
    [cacheKey, accountId, t]
  )

  const refresh = useCallback(async () => {
    if (!cacheKey || mutating.current) return
    const request = ++sequence.current
    setRefreshing(true)
    try {
      const value = await window.eidosLite.managePublish({ action: "list" })
      if (sequence.current === request) {
        accept(value)
        setRefreshError("")
      }
    } catch (reason) {
      if (sequence.current === request)
        setRefreshError(
          reason instanceof Error ? reason.message : String(reason)
        )
    } finally {
      if (sequence.current === request) setRefreshing(false)
    }
  }, [cacheKey, accept])

  useEffect(() => {
    const revalidate = () => {
      const cached = readPublishCache(cacheKey, accountId)
      if (!cached || cached.stale || Date.now() - cached.at >= 60000)
        void refresh()
    }
    const changed = (e: Event) => {
      if ((e as CustomEvent<string>).detail === cacheKey) void refresh()
    }
    revalidate()
    window.addEventListener(PUBLISH_CHANGED, changed)
    window.addEventListener("online", revalidate)
    return () => {
      sequence.current++
      window.removeEventListener(PUBLISH_CHANGED, changed)
      window.removeEventListener("online", revalidate)
    }
  }, [refresh, cacheKey, accountId])

  const pending = data?.trash?.items.some((item) => item.deleting)
  useEffect(() => {
    if (!pending || busy || refreshing) return
    const timer = setTimeout(() => void refresh(), 4000)
    return () => clearTimeout(timer)
  }, [pending, busy, refreshing, refresh])

  async function run(command: PublishManagementCommand) {
    if (mutating.current) return
    mutating.current = true
    const request = ++sequence.current
    setBusy(true)
    setRefreshing(false)
    setError("")
    setNotice("")
    try {
      const value = await window.eidosLite.managePublish(command)
      if (request !== sequence.current) return
      accept(value)
      setRefreshError("")
      setConfirm(null)
      if (command.action === "unpublish") setSiteId(null)
      if (command.action === "claim") {
        setName("")
        setClaimFor(null)
      }
      if (value.skipped)
        setNotice(t("{count} changed items skipped.", { count: value.skipped }))
    } catch (reason) {
      if (request === sequence.current)
        setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      mutating.current = false
      if (request === sequence.current) setBusy(false)
    }
  }

  const publications =
    data?.publications.filter((p) => !data.trash || p.online) ?? []
  const trash = data?.trash
  const claimedCount =
    data?.addresses.filter((a) => a.generated === false).length ?? 0
  const query = queries[tab].trim().normalize("NFKC").toLocaleLowerCase(locale)
  const matches = (...fields: (string | undefined)[]) =>
    !query ||
    fields.some((field) =>
      field?.normalize("NFKC").toLocaleLowerCase(locale).includes(query)
    )
  const sources = new Map(
    bindings.map((binding) => [binding.publicationId, binding])
  )
  const visiblePublications = publications.filter((pub) => {
    const binding = sources.get(pub.publicationId)
    const format = publicationFormat(pub, binding)
    const kind = pub.kind === "file" && format === "form" ? "form" : pub.kind
    return (
      (publicationKind === "all" || kind === publicationKind) &&
      (publicationKind !== "file" ||
        fileFormat === "all" ||
        format === fileFormat) &&
      matches(pub.slug, pub.url, binding?.relativePath)
    )
  })
  const showSourceEmpty =
    !query &&
    !visiblePublications.length &&
    (publicationKind === "site" ||
      (publicationKind === "all" && !publications.length))
  const siteAddresses = site
    ? data!.addresses.filter((a) => a.slug === site.slug)
    : []
  const suffix =
    /^u-site-.+-[0123456789abcdefghjkmnpqrstvwxyz]{16}([.-].+)$/.exec(
      siteAddresses.find((a) => a.generated)?.hostname ?? ""
    )?.[1] ?? ""
  const source = site ? sources.get(site.publicationId) : undefined
  const visibleTrash =
    trash?.items.filter((item) =>
      matches(item.slug, sources.get(item.publicationId)?.relativePath)
    ) ?? []
  const searchLabel = t(
    tab === "publications" ? "Search publications" : "Search trash"
  )
  const hasActivePublicationFilter =
    Boolean(query) || publicationKind !== "all" || fileFormat !== "all"

  function exitSiteDetail() {
    setSiteId(null)
    setClaimFor(null)
    setConfirm(null)
    setError("")
    setNotice("")
  }

  function actionButton(
    action: PendingAction,
    label: string,
    disabled = false,
    title?: string
  ) {
    const isPending = confirm?.id === action.id ? confirm : null
    const dismiss = (element: HTMLElement) => {
      setConfirm(null)
      const trigger =
        element
          .closest(".publish-record")
          ?.querySelector<HTMLButtonElement>(".publish-overflow-trigger") ??
        element
          .closest(".publish-row-action")
          ?.querySelector<HTMLButtonElement>("[data-action-trigger]")
      trigger?.focus({ preventScroll: true })
    }
    return (
      <span
        className={`publish-row-action${isPending ? " is-confirming" : ""}`}
        onKeyDown={(event) => {
          if (isPending && !busy && event.key === "Escape") {
            event.stopPropagation()
            dismiss(event.currentTarget)
          }
        }}
      >
        {isPending && (
          <>
            <span className="publish-action-prompt" role="status">
              <span>{isPending.prompt}</span>
              {isPending.detail && <small>{isPending.detail}</small>}
            </span>
            <span className="publish-action-buttons">
              <button
                type="button"
                className="publish-action-accept"
                disabled={busy || disabled}
                onClick={() => void run(isPending.command)}
              >
                {label}
              </button>
              <button
                type="button"
                key="trigger"
                data-action-trigger=""
                className="publish-action-cancel"
                disabled={busy}
                onClick={(event) => dismiss(event.currentTarget)}
              >
                {t("Cancel")}
              </button>
            </span>
          </>
        )}
        {!isPending && (
          <button
            type="button"
            key="trigger"
            data-action-trigger=""
            className={
              action.id === "empty-trash"
                ? "publish-secondary-danger"
                : action.command.action === "purge" ||
                    action.command.action === "release"
                  ? "publish-ghost-danger"
                  : undefined
            }
            disabled={busy || disabled}
            title={title ?? label}
            onClick={() => setConfirm(action)}
          >
            {action.command.action === "unpublish" ? (
              <>
                <Trash2 size={14} aria-hidden="true" />
                <span className="sr-only">{label}</span>
              </>
            ) : (
              label
            )}
          </button>
        )}
      </span>
    )
  }

  return (
    <section className="publish-management" aria-label={t("Publish")}>
      <div className="publish-management-inner">
        <header className="publish-toolbar">
          <div className="publish-identity">
            <Upload
              size={15}
              className="publish-identity-icon"
              aria-hidden="true"
            />
            <h1>
              {site ? (
                <>
                  <button
                    type="button"
                    className="publish-parent"
                    onClick={exitSiteDetail}
                  >
                    {t("Publish")}
                  </button>
                  <span className="publish-breadcrumb-sep" aria-hidden="true">
                    /
                  </span>
                  <span className="publish-breadcrumb-current">
                    {siteTitle(site, source)}
                  </span>
                </>
              ) : tab === "trash" && !siteId ? (
                <>
                  <button
                    type="button"
                    className="publish-parent"
                    onClick={() => {
                      setTab("publications")
                      setConfirm(null)
                    }}
                  >
                    {t("Publish")}
                  </button>
                  <span className="publish-breadcrumb-sep" aria-hidden="true">
                    /
                  </span>
                  <span className="publish-breadcrumb-current">
                    {t("Trash")}
                  </span>
                </>
              ) : (
                t("Publish")
              )}
            </h1>
            {data && (
              <button
                type="button"
                className="publish-usage-trigger"
                {...popoverTarget(usageId)}
                aria-label={t("Plan usage")}
                title={t("Plan usage")}
              >
                {data.storage && (
                  <span
                    aria-hidden="true"
                    className="publish-ring"
                    data-tone={usageTone(
                      Number(data.storage.usedBytes),
                      Number(data.storage.maxBytes)
                    )}
                    style={usageRingStyle(
                      Number(data.storage.usedBytes),
                      Number(data.storage.maxBytes)
                    )}
                  />
                )}
                <span>
                  {data.plan
                    ? data.plan === "pro"
                      ? "Pro"
                      : "Free"
                    : t("Plan usage")}
                </span>
                <ChevronDown size={12} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="publish-tools">
            {refreshing && data && (
              <span
                className="publish-sync-indicator"
                role="status"
                aria-label={t("Refreshing…")}
                title={t("Refreshing…")}
              >
                <RefreshCw size={13} className="spin" aria-hidden="true" />
              </span>
            )}
            {!siteId && tab === "publications" && trash && (
              <button
                type="button"
                className="publish-trash-link"
                onClick={() => {
                  setTab("trash")
                  setConfirm(null)
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                {t("Trash")}
                {trash.items.length > 0 && (
                  <span className="publish-count-pill">
                    {trash.items.length}
                  </span>
                )}
              </button>
            )}
            {refreshError && (
              <button
                type="button"
                className="publish-retry-button"
                disabled={refreshing || busy}
                onClick={() => void refresh()}
              >
                {t("Retry")}
              </button>
            )}
            <button
              type="button"
              className="publish-overflow-trigger"
              aria-label={t("More actions")}
              title={t("More actions")}
              {...popoverTarget(usageId + "-tools")}
            >
              <Ellipsis size={16} aria-hidden="true" />
            </button>
            <div
              id={usageId + "-tools"}
              {...popoverAuto}
              data-lite-menu
              className="publish-overflow"
              onPointerMove={trackMenuPointer}
              onKeyDown={navigateMenu}
            >
              <button
                type="button"
                disabled={busy || refreshing || !cacheKey}
                onClick={(e) => {
                  e.currentTarget.parentElement?.hidePopover?.()
                  void refresh()
                }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                {t("Refresh")}
              </button>
            </div>
          </div>
        </header>

        {data && (
          <section
            id={usageId}
            {...popoverAuto}
            className="publish-usage"
            aria-label={t("Plan usage")}
          >
            <div className="publish-usage-title">
              <strong>{t("Plan usage")}</strong>
              <span className="publish-usage-plan">
                {[
                  data.plan && (data.plan === "pro" ? "Pro" : "Free"),
                  data.runtime?.period,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <div className="publish-meters">
              {data.storage && (
                <UsageMeter
                  label={t("Storage")}
                  value={Number(data.storage.usedBytes)}
                  limit={Number(data.storage.maxBytes)}
                  display={
                    formatBytes(Number(data.storage.usedBytes), locale) +
                    " / " +
                    formatBytes(Number(data.storage.maxBytes), locale)
                  }
                />
              )}
              {data.limit > 0 && (
                <UsageMeter
                  label={t("Claimed subdomains")}
                  value={claimedCount}
                  limit={data.limit}
                  display={claimedCount + " / " + data.limit}
                />
              )}
              {data.activePublicationLimit != null && (
                <UsageMeter
                  label={t("Publications")}
                  value={publications.length}
                  limit={data.activePublicationLimit}
                  display={
                    publications.length + " / " + data.activePublicationLimit
                  }
                />
              )}
              {data.runtime && data.runtime.secondsLimit > 0 && (
                <UsageMeter
                  label={t("Runtime minutes")}
                  value={data.runtime.seconds}
                  limit={data.runtime.secondsLimit}
                  display={
                    Math.ceil(data.runtime.seconds / 60).toLocaleString(
                      locale
                    ) +
                    " / " +
                    Math.floor(data.runtime.secondsLimit / 60).toLocaleString(
                      locale
                    )
                  }
                />
              )}
              {data.runtime && data.runtime.startsLimit > 0 && (
                <UsageMeter
                  label={t("Runtime starts")}
                  value={data.runtime.starts}
                  limit={data.runtime.startsLimit}
                  display={
                    data.runtime.starts.toLocaleString(locale) +
                    " / " +
                    data.runtime.startsLimit.toLocaleString(locale)
                  }
                />
              )}
            </div>
            <small className="publish-usage-footer">
              {t("Last updated {time}", {
                time: new Date(snapshot!.at).toLocaleString(locale),
              })}
            </small>
          </section>
        )}

        {!siteId && (
          <div className="publish-list-controls">
            {tab === "publications" && (
              <div className="publish-filter-cluster">
                <div
                  className="publish-kind-filter"
                  role="group"
                  aria-label={t("Publication type")}
                >
                  {(["all", "site", "file", "form"] as const).map((kind) => (
                    <button
                      type="button"
                      key={kind}
                      aria-pressed={publicationKind === kind}
                      onClick={() => {
                        setPublicationKind(kind)
                        setConfirm(null)
                        if (list.current) list.current.scrollTop = 0
                      }}
                    >
                      {t(
                        kind === "all"
                          ? "All"
                          : kind === "site"
                            ? "Sites"
                            : kind === "form"
                              ? "Forms"
                              : "Files"
                      )}
                      {kind === "all" && data && (
                        <small className="publish-count-pill">
                          {publications.length}
                        </small>
                      )}
                    </button>
                  ))}
                </div>
                {publicationKind === "file" && (
                  <label className="publish-format-filter">
                    <select
                      aria-label={t("Published as")}
                      value={fileFormat}
                      onChange={(event) => {
                        setFileFormat(event.target.value as FileFormat | "all")
                        setConfirm(null)
                        if (list.current) list.current.scrollTop = 0
                      }}
                    >
                      <option value="all">{t("All formats")}</option>
                      {(Object.keys(formatLabels) as FileFormat[])
                        .filter((format) => format !== "form")
                        .map((format) => (
                          <option key={format} value={format}>
                            {t(formatLabels[format])}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
              </div>
            )}

            {tab === "trash" && trash && (
              <div className="publish-trash-controls">
                {trash.items.length > 0 && (
                  <small className="publish-trash-summary">
                    {t("{count} items · Estimated space to free {size}", {
                      count: trash.items.length,
                      size: formatBytes(trash.totalBytes, locale),
                    })}
                  </small>
                )}
                {!query &&
                  trash.items.length > 0 &&
                  actionButton(
                    {
                      id: "empty-trash",
                      command: {
                        action: "purge",
                        events: trash.items.map((item) => item.eventId),
                      },
                      prompt: t("Permanently delete all items?"),
                      detail: t(
                        "{count} items · Estimated space to free {size}",
                        {
                          count: trash.items.length,
                          size: formatBytes(trash.totalBytes, locale),
                        }
                      ),
                    },
                    t("Empty trash"),
                    trash.items.every((item) => item.deleting)
                  )}
              </div>
            )}

            <label className="publish-search">
              <Search size={13} aria-hidden="true" />
              <input
                type="search"
                aria-label={searchLabel}
                placeholder={t("Search")}
                value={queries[tab]}
                onChange={(event) => {
                  setQueries({ ...queries, [tab]: event.target.value })
                  setConfirm(null)
                  offsets.current[tab] = 0
                  if (list.current) list.current.scrollTop = 0
                }}
              />
              {queries[tab] && (
                <button
                  type="button"
                  className="publish-search-clear"
                  aria-label={t("Clear search")}
                  title={t("Clear search")}
                  onClick={() => {
                    setQueries({ ...queries, [tab]: "" })
                    setConfirm(null)
                    offsets.current[tab] = 0
                    if (list.current) list.current.scrollTop = 0
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </label>
          </div>
        )}

        <div
          className="publish-results"
          ref={list}
          onScroll={(event) => {
            if (!site) offsets.current[tab] = event.currentTarget.scrollTop
          }}
        >
          {refreshError && (
            <div className="publish-banner is-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{refreshError}</span>
            </div>
          )}
          {error && (
            <div className="publish-banner is-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{error}</span>
              <button
                type="button"
                className="publish-banner-dismiss"
                aria-label={t("Dismiss error")}
                onClick={() => setError("")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          )}
          {notice && (
            <div className="publish-banner is-info" role="status">
              <Info size={14} aria-hidden="true" />
              <span>{notice}</span>
              <button
                type="button"
                className="publish-banner-dismiss"
                aria-label={t("Dismiss")}
                onClick={() => setNotice("")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          )}
          {!data && refreshing && (
            <div className="publish-empty" role="status">
              <RefreshCw size={16} className="spin" aria-hidden="true" />
              <p>{t("Loading…")}</p>
            </div>
          )}
          {!accountId && (
            <div className="publish-empty">
              <Upload size={18} aria-hidden="true" />
              <p>{t("Sign in to manage publications.")}</p>
            </div>
          )}
          {siteId && data && !site && (
            <div className="publish-site-detail">
              <button
                type="button"
                className="publish-back"
                onClick={() => setSiteId(null)}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                {t("Publications")}
              </button>
              <div className="publish-empty">
                <Globe size={18} aria-hidden="true" />
                <p>{t("This site is no longer online.")}</p>
              </div>
            </div>
          )}

          {data &&
            (!siteId || site) &&
            (site ? (
              <section
                className="publish-site-detail"
                aria-label={t("Site details")}
              >
                <button
                  type="button"
                  className="publish-back"
                  onClick={exitSiteDetail}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  {t("Publications")}
                </button>
                <div className="publish-detail-hero">
                  <div className="publish-detail-title">
                    <h2>{siteTitle(site, source)}</h2>
                    <small className="publish-detail-meta">
                      <span
                        className="publish-record-status"
                        data-online="true"
                      >
                        {t("Online")}
                      </span>
                      {source?.relativePath && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="publish-detail-path">
                            {source.relativePath}
                          </span>
                        </>
                      )}
                    </small>
                  </div>
                  <div className="publish-detail-actions">
                    {source && (
                      <button
                        type="button"
                        className="publish-primary-button"
                        disabled={busy}
                        onClick={(e) =>
                          onUpdate(
                            source,
                            true,
                            e.currentTarget.getBoundingClientRect()
                          )
                        }
                      >
                        <Upload size={13} aria-hidden="true" />
                        {t("Update site")}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={t("More actions")}
                      title={t("More actions")}
                      {...popoverTarget(usageId + "-site-menu")}
                      className="publish-overflow-trigger"
                    >
                      <Ellipsis size={16} aria-hidden="true" />
                    </button>
                    <div
                      id={usageId + "-site-menu"}
                      {...popoverAuto}
                      data-lite-menu
                      className="publish-overflow"
                      onPointerMove={trackMenuPointer}
                      onKeyDown={navigateMenu}
                      onClick={(e) => e.currentTarget.hidePopover?.()}
                    >
                      {source && (
                        <button
                          type="button"
                          onClick={() =>
                            void window.eidosLite
                              .revealPath(source.relativePath)
                              .catch((e) => setError(String(e)))
                          }
                        >
                          <FolderOpen size={13} aria-hidden="true" />
                          {t("Show source")}
                        </button>
                      )}
                      {site.version && (
                        <>
                          {source && (
                            <hr
                              className="publish-overflow-sep"
                              aria-hidden="true"
                            />
                          )}
                          <button
                            type="button"
                            className="publish-unpublish-option"
                            onClick={() =>
                              setConfirm({
                                id: site.publicationId,
                                command: {
                                  action: "unpublish",
                                  slug: site.slug,
                                  version: site.version!,
                                },
                                prompt: t("Move to Trash?"),
                              })
                            }
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            {t("Unpublish")}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                {confirm?.id === site.publicationId && (
                  <div className="publish-detail-confirm">
                    {actionButton(confirm, t("Unpublish"))}
                  </div>
                )}

                <div className="publish-detail-section">
                  <div className="publish-detail-section-header">
                    <div className="publish-detail-section-title">
                      <h3>{t("Site addresses")}</h3>
                      {data.plan === "pro" && data.limit > 0 && (
                        <small className="publish-count-pill">
                          {claimedCount} / {data.limit}
                        </small>
                      )}
                    </div>
                    {data.plan === "pro" && claimFor !== site.slug && (
                      <button
                        type="button"
                        className="publish-secondary-button"
                        disabled={busy || claimedCount >= data.limit}
                        onClick={() => {
                          setConfirm(null)
                          setName("")
                          setClaimFor(site.slug)
                        }}
                      >
                        <Plus size={13} aria-hidden="true" />
                        {t("Claim subdomain")}
                      </button>
                    )}
                  </div>

                  {claimFor === site.slug && data.plan === "pro" && (
                    <div className="publish-detail-claim">
                      <form
                        className="publish-claim-form"
                        onSubmit={(e) => {
                          e.preventDefault()
                          void run({
                            action: "claim",
                            name,
                            slug: site.slug,
                          })
                        }}
                      >
                        <div className="publish-claim-header">
                          <label htmlFor="publish-site-alias">
                            {t("Claim subdomain")}
                          </label>
                        </div>
                        <div className="publish-claim-row">
                          <span className="publish-host-field">
                            <input
                              autoFocus
                              id="publish-site-alias"
                              placeholder="my-site"
                              value={name}
                              required
                              pattern="[a-z][a-z0-9\-]{1,27}[a-z0-9]"
                              maxLength={29}
                              onChange={(e) => setName(e.target.value)}
                            />
                            {suffix && (
                              <span className="publish-host-suffix">
                                {suffix}
                              </span>
                            )}
                          </span>
                          <button
                            type="submit"
                            className="publish-primary-button"
                            disabled={busy}
                          >
                            {t("Claim and set as primary")}
                          </button>
                          <button
                            type="button"
                            className="publish-ghost-button"
                            onClick={() => setClaimFor(null)}
                          >
                            {t("Cancel")}
                          </button>
                        </div>
                        <small className="publish-claim-hint">
                          {t("Your current address will keep working.")}
                        </small>
                      </form>
                    </div>
                  )}

                  <div className="publish-address-list">
                    {siteAddresses.map((a) => (
                      <article className="publish-address-row" key={a.hostname}>
                        <Globe
                          size={15}
                          className="publish-record-icon"
                          aria-hidden="true"
                        />
                        <div className="publish-address-info">
                          <div className="publish-address-line">
                            <button
                              type="button"
                              className="publish-management-url is-address"
                              onClick={() =>
                                void window.eidosLite
                                  .openExternalUrl(
                                    "https://" + a.hostname + "/"
                                  )
                                  .catch((e) => setError(String(e)))
                              }
                            >
                              <span>{a.hostname}</span>
                              <ExternalLink size={12} aria-hidden="true" />
                            </button>
                            {a.primary && (
                              <span className="publish-primary-badge">
                                {t("Primary")}
                              </span>
                            )}
                          </div>
                          <small>
                            {a.generated
                              ? t("Automatic address")
                              : t("Claimed subdomain")}
                          </small>
                        </div>
                        <aside className="publish-address-actions">
                          {data.plan === "pro" &&
                            site?.online &&
                            !a.primary &&
                            !a.releasing &&
                            a.generated !== undefined && (
                              <button
                                type="button"
                                className="publish-secondary-button"
                                disabled={busy}
                                onClick={() =>
                                  void run({
                                    action: "primary",
                                    name: a.name,
                                    slug: site.slug,
                                    generation: a.generation,
                                    generated: !!a.generated,
                                  })
                                }
                              >
                                {t("Set as primary")}
                              </button>
                            )}
                          {a.generated === false &&
                            actionButton(
                              {
                                id: a.hostname,
                                command: {
                                  action: "release",
                                  name: a.name,
                                  generation: a.generation,
                                },
                                prompt: t("Let others claim this address?"),
                              },
                              t("Release address"),
                              a.releasing
                            )}
                        </aside>
                      </article>
                    ))}
                  </div>
                  {data.plan === "free" && (
                    <p className="publish-detail-note">
                      <Info size={13} aria-hidden="true" />
                      <span>{t("Pro can claim a named subdomain.")}</span>
                    </p>
                  )}
                </div>
              </section>
            ) : tab === "publications" ? (
              <>
                {visiblePublications.length > 0 && (
                  <div className="publish-column-guide">
                    <span>{t("Name")}</span>
                    <span>{t("Type")}</span>
                    <span>{t("Status")}</span>
                    <span className="publish-column-date">
                      {t("Published date")}
                    </span>
                  </div>
                )}
                {showSourceEmpty ? (
                  <PublishEmptyGuide sites={publicationKind === "site"} />
                ) : (
                  !visiblePublications.length && (
                    <div className="publish-empty">
                      {hasActivePublicationFilter ? (
                        <>
                          <Search size={18} aria-hidden="true" />
                          <p>{t("No matches")}</p>
                          <button
                            type="button"
                            className="publish-secondary-button"
                            onClick={() => {
                              setQueries({ ...queries, publications: "" })
                              setPublicationKind("all")
                              setFileFormat("all")
                              setConfirm(null)
                            }}
                          >
                            {t("Clear filters")}
                          </button>
                        </>
                      ) : (
                        <>
                          <Upload size={18} aria-hidden="true" />
                          <p>{t("Published files and sites appear here.")}</p>
                        </>
                      )}
                    </div>
                  )
                )}
                {visiblePublications.map((pub) => {
                  const binding = sources.get(pub.publicationId)
                  const isForm =
                    pub.kind === "file" &&
                    publicationFormat(pub, binding) === "form"
                  const collectionBinding =
                    isForm &&
                    binding?.sourceKind === "form" &&
                    binding.accountId === accountId &&
                    binding.serviceOrigin === origin
                      ? binding
                      : undefined
                  const collector = collectionBinding?.collector
                  const isSite = pub.kind === "site"
                  const KindIcon = isSite
                    ? Globe
                    : isForm
                      ? ListChecks
                      : FileText
                  const menuId = usageId + "-actions-" + pub.publicationId
                  const confirmingRow =
                    confirm?.id === pub.publicationId &&
                    pub.online &&
                    pub.version
                  return (
                    <article
                      className={`publish-record${confirmingRow ? " is-confirming" : ""}`}
                      key={pub.publicationId}
                    >
                      <KindIcon
                        className="publish-record-icon"
                        size={15}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="publish-record-name">
                          <strong>
                            {isSite ? (
                              <button
                                type="button"
                                className="publish-site-title"
                                onClick={() => {
                                  setSiteId(pub.publicationId)
                                  setName("")
                                  setConfirm(null)
                                  setClaimFor(null)
                                }}
                              >
                                {siteTitle(pub, binding)}
                                <ChevronRight
                                  size={13}
                                  className="publish-site-chevron"
                                  aria-hidden="true"
                                />
                              </button>
                            ) : (
                              (binding?.relativePath ?? pub.slug)
                            )}
                          </strong>
                          {!isSite && pub.online && (
                            <span className="publish-open">
                              <button
                                type="button"
                                aria-label={t("Open {url}", { url: pub.url })}
                                onClick={() =>
                                  void window.eidosLite
                                    .openExternalUrl(pub.url)
                                    .catch((e) => setError(String(e)))
                                }
                              >
                                <ExternalLink size={12} aria-hidden="true" />
                              </button>
                              <span aria-hidden="true">{pub.url}</span>
                            </span>
                          )}
                        </div>
                        <small className="publish-record-meta">
                          <span
                            title={t(
                              isSite
                                ? "Site"
                                : formatLabels[publicationFormat(pub, binding)]
                            )}
                          >
                            {t(
                              isSite
                                ? "Site"
                                : formatLabels[publicationFormat(pub, binding)]
                            )}
                          </span>
                          <span
                            className="publish-record-status"
                            data-online={pub.online}
                          >
                            {t(pub.online ? "Online" : "Offline")}
                          </span>
                          {pub.publishedAt && (
                            <time dateTime={pub.publishedAt}>
                              {new Date(pub.publishedAt).toLocaleDateString(
                                locale
                              )}
                            </time>
                          )}
                        </small>
                        {isSite && pub.online && (
                          <button
                            type="button"
                            className="publish-management-url"
                            title={pub.url}
                            onClick={() =>
                              void window.eidosLite
                                .openExternalUrl(pub.url)
                                .catch((e) => setError(String(e)))
                            }
                          >
                            <span>
                              {pub.url
                                .replace(/^https?:\/\//, "")
                                .replace(/\/$/, "")}
                            </span>
                            <ExternalLink size={11} aria-hidden="true" />
                          </button>
                        )}
                        {isForm &&
                          collector?.lastSucceededAt &&
                          !collector.lastErrorMessage &&
                          feedback?.id !== pub.publicationId && (
                            <small className="publish-record-sub">
                              {t("Last collected {date}", {
                                date: new Date(
                                  collector.lastSucceededAt
                                ).toLocaleDateString(locale, {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                }),
                              })}
                            </small>
                          )}
                        {isForm &&
                          (feedback?.id === pub.publicationId ? (
                            <small
                              className={`publish-record-sub${feedback.failed ? " is-error" : " is-status"}`}
                              role={feedback.failed ? "alert" : "status"}
                            >
                              {feedback.message}
                            </small>
                          ) : (
                            collector?.lastErrorMessage && (
                              <small
                                className="publish-record-sub is-error"
                                role="alert"
                              >
                                {collector.lastErrorMessage}
                              </small>
                            )
                          ))}
                      </div>
                      <aside>
                        {(binding || pub.online) && (
                          <>
                            <button
                              type="button"
                              className="publish-overflow-trigger"
                              {...popoverTarget(menuId)}
                              aria-label={t("More actions")}
                              title={t("More actions")}
                            >
                              <Ellipsis size={16} aria-hidden="true" />
                            </button>
                            <div
                              id={menuId}
                              {...popoverAuto}
                              data-lite-menu
                              className="publish-overflow"
                              onPointerMove={trackMenuPointer}
                              onKeyDown={navigateMenu}
                              onClick={(e) => e.currentTarget.hidePopover?.()}
                            >
                              {pub.online && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void window.eidosLite
                                      .writeClipboardText(pub.url)
                                      .then(() =>
                                        showTransientNotice(
                                          t("Copied to clipboard")
                                        )
                                      )
                                      .catch((e) => setError(String(e)))
                                  }
                                >
                                  <Copy size={13} aria-hidden="true" />
                                  {t("Copy link")}
                                </button>
                              )}
                              {isForm && (
                                <small className="publish-collection-detail">
                                  {collectionBinding
                                    ? collector?.lastSucceededAt
                                      ? t(
                                          "Last collected {time} · {count} imported here",
                                          {
                                            time: new Date(
                                              collector.lastSucceededAt
                                            ).toLocaleString(locale),
                                            count:
                                              collector.importedSubmissions,
                                          }
                                        )
                                      : t(
                                          "No collection recorded in this Space"
                                        )
                                    : t(
                                        "Open the Space linked to this form to collect responses."
                                      )}
                                </small>
                              )}
                              {collectionBinding &&
                                confirm?.id !== pub.publicationId && (
                                  <button
                                    type="button"
                                    disabled={
                                      busy ||
                                      collecting !== null ||
                                      data.plan === "free"
                                    }
                                    onClick={() =>
                                      void collect(collectionBinding)
                                    }
                                  >
                                    <Download size={13} aria-hidden="true" />
                                    {collecting === pub.publicationId
                                      ? t("Collecting…")
                                      : t("Collect now")}
                                  </button>
                                )}
                              {binding && confirm?.id !== pub.publicationId && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={(e) =>
                                    onUpdate(
                                      binding,
                                      pub.kind === "site",
                                      (
                                        e.currentTarget
                                          .closest("article")
                                          ?.querySelector(
                                            ".publish-overflow-trigger"
                                          ) ?? e.currentTarget
                                      ).getBoundingClientRect()
                                    )
                                  }
                                >
                                  <Upload size={13} aria-hidden="true" />
                                  {t("Update")}
                                </button>
                              )}
                              {binding && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    collectionBinding?.formViewId
                                      ? onOpenResponses(collectionBinding)
                                      : void window.eidosLite
                                          .revealPath(binding.relativePath)
                                          .catch((e) => setError(String(e)))
                                  }
                                >
                                  {collectionBinding?.formViewId ? (
                                    <Table2 size={13} aria-hidden="true" />
                                  ) : (
                                    <FolderOpen size={13} aria-hidden="true" />
                                  )}
                                  {collectionBinding?.formViewId
                                    ? t("Open response table")
                                    : t("Show source")}
                                </button>
                              )}
                              {pub.online && pub.version && (
                                <>
                                  <hr
                                    className="publish-overflow-sep"
                                    aria-hidden="true"
                                  />
                                  <button
                                    type="button"
                                    className="publish-unpublish-option"
                                    onClick={(e) => {
                                      const row =
                                        e.currentTarget.closest("article")
                                      setClaimFor(null)
                                      setConfirm({
                                        id: pub.publicationId,
                                        command: {
                                          action: "unpublish",
                                          slug: pub.slug,
                                          version: pub.version!,
                                        },
                                        prompt: t("Move to Trash?"),
                                      })
                                      requestAnimationFrame(() =>
                                        row
                                          ?.querySelector<HTMLButtonElement>(
                                            "[data-action-trigger]"
                                          )
                                          ?.focus({ preventScroll: true })
                                      )
                                    }}
                                  >
                                    <Trash2 size={13} aria-hidden="true" />
                                    {t("Unpublish")}
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </aside>
                      {confirmingRow && (
                        <div className="publish-record-confirm">
                          {actionButton(
                            {
                              id: pub.publicationId,
                              command: {
                                action: "unpublish",
                                slug: pub.slug,
                                version: pub.version!,
                              },
                              prompt: t("Move to Trash?"),
                            },
                            t("Unpublish")
                          )}
                        </div>
                      )}
                    </article>
                  )
                })}
              </>
            ) : tab === "trash" && trash ? (
              <>
                {!visibleTrash.length && (
                  <div className="publish-empty">
                    {query ? (
                      <>
                        <Search size={18} aria-hidden="true" />
                        <p>{t("No matches")}</p>
                        <button
                          type="button"
                          className="publish-secondary-button"
                          onClick={() => {
                            setQueries({ ...queries, trash: "" })
                            setConfirm(null)
                          }}
                        >
                          {t("Clear search")}
                        </button>
                      </>
                    ) : (
                      <>
                        <Trash2 size={18} aria-hidden="true" />
                        <p>{t("Trash is empty.")}</p>
                      </>
                    )}
                  </div>
                )}
                {visibleTrash.map((item) => (
                  <article className="publish-trash-row" key={item.eventId}>
                    <Trash2
                      className="publish-record-icon"
                      size={15}
                      aria-hidden="true"
                    />
                    <div className="publish-trash-info">
                      <strong>{item.slug}</strong>
                      <small>
                        {item.deleting
                          ? t("Deleting…")
                          : t("Scheduled for cleanup after {date}", {
                              date: new Date(
                                item.cleanupAfter
                              ).toLocaleDateString(locale),
                            })}{" "}
                        · {formatBytes(item.bytes, locale)}
                      </small>
                    </div>
                    <aside className="publish-trash-actions">
                      {actionButton(
                        {
                          id: item.eventId,
                          command: { action: "purge", events: [item.eventId] },
                          prompt: t("Delete all hosted versions?"),
                          detail: t("Estimated space to free {size}", {
                            size: formatBytes(item.bytes, locale),
                          }),
                        },
                        t("Delete permanently"),
                        item.deleting
                      )}
                    </aside>
                  </article>
                ))}
              </>
            ) : null)}
        </div>
      </div>
    </section>
  )
}
