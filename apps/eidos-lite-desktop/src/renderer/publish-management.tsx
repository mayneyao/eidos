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
  ChevronDown,
  ExternalLink,
  FileText,
  ListChecks,
  Trash2,
  Upload,
  Globe,
  Ellipsis,
  Search,
} from "lucide-react"
import type {
  EidosPublicationBinding,
  EidosPublishCollectResponse,
  PublishManagementCommand,
  PublishManagementData,
} from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"
import "./publish-management.css"
import {
  PublishSourceChooser,
  type SiteFolderPicker,
} from "./publish-site-empty"

type PendingAction = {
  id: string
  command: PublishManagementCommand
  prompt: string
  detail?: string
}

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

function usageRingStyle(value: number, limit: number): CSSProperties {
  return {
    "--usage-angle": (limit > 0 ? Math.min(1, value / limit) * 360 : 0) + "deg",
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
  return (
    <div className="publish-meter">
      <span
        className="publish-ring"
        role="meter"
        aria-label={label}
        aria-valuetext={display}
        aria-valuemin={0}
        aria-valuemax={Math.max(limit, 1)}
        aria-valuenow={Math.min(value, Math.max(limit, 1))}
        style={usageRingStyle(value, limit)}
      />
      <div>
        <span>{label}</span>
        <span>{display}</span>
      </div>
    </div>
  )
}

export function PublishManagement({
  sitePicker,
  siteId,
  setSiteId,
  bindings,
  origin,
  accountId,
  onCollect,
  onOpenResponses,
  onUpdate,
}: {
  sitePicker?: SiteFolderPicker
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
  const sequence = useRef(0)
  const mutating = useRef(false)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [claimFor, setClaimFor] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<PendingAction | null>(null)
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
  function actionButton(
    action: PendingAction,
    label: string,
    disabled = false,
    title?: string
  ) {
    const pending = confirm?.id === action.id ? confirm : null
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
        className="publish-row-action"
        onKeyDown={(event) => {
          if (pending && !busy && event.key === "Escape") {
            event.stopPropagation()
            dismiss(event.currentTarget)
          }
        }}
      >
        {pending && (
          <>
            <span className="publish-action-prompt" role="status">
              {pending.prompt}
              {pending.detail && <small>{pending.detail}</small>}
            </span>
            <button
              className="publish-action-accept"
              disabled={busy || disabled}
              onClick={() => void run(pending.command)}
            >
              {label}
            </button>
          </>
        )}
        <button
          key="trigger"
          data-action-trigger=""
          disabled={busy || (!pending && disabled)}
          title={pending ? undefined : (title ?? label)}
          onClick={(event) =>
            pending ? dismiss(event.currentTarget) : setConfirm(action)
          }
        >
          {!pending && action.command.action === "unpublish" ? (
            <>
              <Trash2 size={14} aria-hidden="true" />
              <span className="sr-only">{label}</span>
            </>
          ) : pending ? (
            t("Cancel")
          ) : (
            label
          )}
        </button>
      </span>
    )
  }
  return (
    <section className="publish-management" aria-label={t("Publish")}>
      <div className="publish-management-inner">
        <header className="publish-toolbar">
          <div className="publish-identity">
            <Upload size={16} aria-hidden="true" />
            <h1>
              {tab === "trash" && !siteId ? (
                <>
                  <button
                    className="publish-parent"
                    onClick={() => {
                      setTab("publications")
                      setConfirm(null)
                    }}
                  >
                    {t("Publish")}
                  </button>
                  <span aria-hidden="true"> / </span>
                  {t("Trash")}
                </>
              ) : (
                t("Publish")
              )}
            </h1>
            {data && (
              <button
                className="publish-usage-trigger"
                {...{ popoverTarget: usageId }}
                aria-label={t("Plan usage")}
                title={t("Plan usage")}
              >
                {data.storage && (
                  <span
                    aria-hidden="true"
                    className="publish-ring"
                    style={usageRingStyle(
                      Number(data.storage.usedBytes),
                      Number(data.storage.maxBytes)
                    )}
                  />
                )}
                {data.plan
                  ? data.plan === "pro"
                    ? "Pro"
                    : "Free"
                  : t("Plan usage")}
                <ChevronDown size={12} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="publish-tools">
            {sitePicker &&
              data &&
              !siteId &&
              tab === "publications" &&
              !showSourceEmpty && <PublishSourceChooser picker={sitePicker} />}
            {!siteId && tab === "publications" && trash && (
              <button
                className="publish-trash-link"
                onClick={() => {
                  setTab("trash")
                  setConfirm(null)
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                {t("Trash")}
                {trash.items.length > 0 && <span>{trash.items.length}</span>}
              </button>
            )}
            {refreshError && (
              <button
                disabled={refreshing || busy}
                onClick={() => void refresh()}
              >
                {t("Retry")}
              </button>
            )}
            <button
              className="publish-overflow-trigger"
              aria-label={t("More actions")}
              {...{ popoverTarget: usageId + "-tools" }}
            >
              <Ellipsis size={16} />
            </button>
            <div
              id={usageId + "-tools"}
              {...{ popover: "auto" }}
              className="publish-overflow"
            >
              <button
                disabled={busy || refreshing || !cacheKey}
                onClick={(e) => {
                  e.currentTarget.parentElement?.hidePopover?.()
                  void refresh()
                }}
              >
                {t("Refresh")}
              </button>
            </div>
          </div>
        </header>
        {data && (
          <section
            id={usageId}
            {...{ popover: "auto" }}
            className="publish-usage"
            aria-label={t("Plan usage")}
          >
            <div className="publish-usage-title">
              <strong>{t("Plan usage")}</strong>
              <span>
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
            <small>
              {t("Last updated {time}", {
                time: new Date(snapshot!.at).toLocaleString(locale),
              })}
            </small>
          </section>
        )}
        {!siteId && (
          <div className="publish-list-controls">
            {tab === "publications" && (
              <>
                {" "}
                <div
                  className="publish-kind-filter"
                  role="group"
                  aria-label={t("Publication type")}
                >
                  {(["all", "site", "file", "form"] as const).map((kind) => (
                    <button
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
                        <small>{publications.length}</small>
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
              </>
            )}

            {tab === "trash" &&
              trash &&
              !query &&
              trash.items.length > 0 &&
              actionButton(
                {
                  id: "empty-trash",
                  command: {
                    action: "purge",
                    events: trash.items.map((item) => item.eventId),
                  },
                  prompt: t("Permanently delete all items?"),
                  detail: t("{count} items · Estimated space to free {size}", {
                    count: trash.items.length,
                    size: formatBytes(trash.totalBytes, locale),
                  }),
                },
                t("Empty trash"),
                trash.items.every((item) => item.deleting)
              )}

            <label className="publish-search">
              <Search size={14} aria-hidden="true" />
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
          {refreshError && <p role="alert">{refreshError}</p>}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {!data && refreshing && <p role="status">{t("Loading…")}</p>}
          {!accountId && <p>{t("Sign in to manage publications.")}</p>}
          {siteId && data && !site && (
            <div className="publish-site-detail">
              <button className="publish-back" onClick={() => setSiteId(null)}>
                ← {t("Publications")}
              </button>
              <p>{t("This site is no longer online.")}</p>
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
                  className="publish-back"
                  onClick={() => {
                    setSiteId(null)
                    setClaimFor(null)
                    setConfirm(null)
                    setError("")
                    setNotice("")
                  }}
                >
                  ← {t("Publications")}
                </button>
                <div className="publish-detail-heading">
                  <div>
                    <h2>{siteTitle(site, source)}</h2>
                    <small>
                      {[t("Online"), source?.relativePath]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  {source && (
                    <button
                      disabled={busy}
                      onClick={(e) =>
                        onUpdate(
                          source,
                          true,
                          e.currentTarget.getBoundingClientRect()
                        )
                      }
                    >
                      {t("Update site")}
                    </button>
                  )}
                  <button
                    aria-label={t("More actions")}
                    {...{ popoverTarget: usageId + "-site-menu" }}
                    className="publish-overflow-trigger"
                  >
                    <Ellipsis size={17} />
                  </button>
                  <div
                    id={usageId + "-site-menu"}
                    {...{ popover: "auto" }}
                    className="publish-overflow"
                    onClick={(e) => e.currentTarget.hidePopover?.()}
                  >
                    {source && (
                      <button
                        onClick={() =>
                          void window.eidosLite
                            .revealPath(source.relativePath)
                            .catch((e) => setError(String(e)))
                        }
                      >
                        {t("Show source")}
                      </button>
                    )}
                    {site.version && (
                      <button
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
                        {t("Unpublish")}
                      </button>
                    )}
                  </div>
                </div>
                {confirm?.id === site.publicationId &&
                  actionButton(confirm, t("Unpublish"))}
                <div className="publish-detail-heading">
                  <h3>{t("Site addresses")}</h3>
                  {data.plan === "pro" && claimFor !== site.slug && (
                    <button
                      disabled={busy || claimedCount >= data.limit}
                      onClick={() => {
                        setConfirm(null)
                        setName("")
                        setClaimFor(site.slug)
                      }}
                    >
                      {t("Claim subdomain")}
                    </button>
                  )}
                </div>
                {claimFor === site.slug && data.plan === "pro" && (
                  <div className="publish-detail-claim">
                    <small>
                      {t("Claimed subdomains")} · {claimedCount} / {data.limit}
                    </small>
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
                      <label htmlFor="publish-site-alias">
                        {t("Claim subdomain")}
                      </label>
                      <div>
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
                          {suffix && <span>{suffix}</span>}
                        </span>
                        <button disabled={busy}>
                          {t("Claim and set as primary")}
                        </button>
                        <button type="button" onClick={() => setClaimFor(null)}>
                          {t("Cancel")}
                        </button>
                      </div>
                      <small>
                        {t("Your current address will keep working.")}
                      </small>
                    </form>
                  </div>
                )}
                {siteAddresses.map((a) => {
                  return (
                    <article key={a.hostname}>
                      <Globe size={16} />
                      <div>
                        <button
                          className="publish-management-url"
                          onClick={() =>
                            void window.eidosLite
                              .openExternalUrl("https://" + a.hostname + "/")
                              .catch((e) => setError(String(e)))
                          }
                        >
                          {a.hostname}
                          <ExternalLink size={12} />
                        </button>
                        <small>
                          {[
                            a.generated
                              ? t("Automatic address")
                              : t("Claimed subdomain"),
                            a.primary ? t("Primary") : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </div>
                      <aside>
                        {data.plan === "pro" &&
                          site?.online &&
                          !a.primary &&
                          !a.releasing &&
                          a.generated !== undefined && (
                            <button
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
                  )
                })}
                {data.plan === "free" && (
                  <small>{t("Pro can claim a named subdomain.")}</small>
                )}
              </section>
            ) : tab === "publications" ? (
              <>
                {visiblePublications.length > 0 && (
                  <div className="publish-column-guide">
                    <span>{t("Name")}</span>
                    <span>{t("Type")}</span>
                    <span>{t("Status")}</span>
                    <span>{t("Published date")}</span>
                  </div>
                )}
                {!visiblePublications.length &&
                  (sitePicker && showSourceEmpty ? (
                    <PublishSourceChooser picker={sitePicker} empty />
                  ) : (
                    <p>
                      {t(
                        query || publicationKind !== "all"
                          ? "No matches"
                          : "Published files and sites appear here."
                      )}
                    </p>
                  ))}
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
                  return (
                    <article className="publish-record" key={pub.publicationId}>
                      <KindIcon
                        className="publish-record-icon"
                        size={16}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="publish-record-name">
                          <strong>
                            {isSite ? (
                              <button
                                className="publish-site-title"
                                onClick={() => {
                                  setSiteId(pub.publicationId)
                                  setName("")
                                  setConfirm(null)
                                  setClaimFor(null)
                                }}
                              >
                                {siteTitle(pub, binding)}
                              </button>
                            ) : (
                              (binding?.relativePath ?? pub.slug)
                            )}
                          </strong>
                          {!isSite && pub.online && (
                            <span className="publish-open">
                              <button
                                aria-label={t("Open {url}", { url: pub.url })}
                                onClick={() =>
                                  void window.eidosLite
                                    .openExternalUrl(pub.url)
                                    .catch((e) => setError(String(e)))
                                }
                              >
                                <ExternalLink size={13} aria-hidden="true" />
                              </button>
                              <span aria-hidden="true">{pub.url}</span>
                            </span>
                          )}
                        </div>
                        <small className="publish-record-meta">
                          <span>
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
                            className="publish-management-url"
                            title={pub.url}
                            onClick={() =>
                              void window.eidosLite
                                .openExternalUrl(pub.url)
                                .catch((e) => setError(String(e)))
                            }
                          >
                            {pub.url
                              .replace(/^https?:\/\//, "")
                              .replace(/\/$/, "")}
                            <ExternalLink size={12} />
                          </button>
                        )}
                        {isForm &&
                          collector?.lastSucceededAt &&
                          !collector.lastErrorMessage &&
                          feedback?.id !== pub.publicationId && (
                            <small>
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
                            <small role={feedback.failed ? "alert" : "status"}>
                              {feedback.message}
                            </small>
                          ) : (
                            collector?.lastErrorMessage && (
                              <small role="alert">
                                {collector.lastErrorMessage}
                              </small>
                            )
                          ))}
                      </div>
                      <aside>
                        {(binding || pub.online) && (
                          <>
                            <button
                              className="publish-overflow-trigger"
                              {...{ popoverTarget: menuId }}
                              aria-label={t("More actions")}
                              title={t("More actions")}
                            >
                              <Ellipsis size={17} />
                            </button>
                            <div
                              id={menuId}
                              {...{ popover: "auto" }}
                              className="publish-overflow"
                              onClick={(e) => e.currentTarget.hidePopover?.()}
                            >
                              {pub.online && (
                                <button
                                  onClick={() =>
                                    void window.eidosLite
                                      .writeClipboardText(pub.url)
                                      .catch((e) => setError(String(e)))
                                  }
                                >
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
                                    disabled={
                                      busy ||
                                      collecting !== null ||
                                      data.plan === "free"
                                    }
                                    onClick={() =>
                                      void collect(collectionBinding)
                                    }
                                  >
                                    {collecting === pub.publicationId
                                      ? t("Collecting…")
                                      : t("Collect now")}
                                  </button>
                                )}
                              {binding && confirm?.id !== pub.publicationId && (
                                <button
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
                                  {t("Update")}
                                </button>
                              )}
                              {binding && (
                                <button
                                  onClick={() =>
                                    collectionBinding?.formViewId
                                      ? onOpenResponses(collectionBinding)
                                      : void window.eidosLite
                                          .revealPath(binding.relativePath)
                                          .catch((e) => setError(String(e)))
                                  }
                                >
                                  {collectionBinding?.formViewId
                                    ? t("Open response table")
                                    : t("Show source")}
                                </button>
                              )}
                              {pub.online && pub.version && (
                                <button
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
                                  {t("Unpublish")}
                                </button>
                              )}
                            </div>
                          </>
                        )}
                        {confirm?.id === pub.publicationId &&
                          pub.online &&
                          pub.version &&
                          actionButton(
                            {
                              id: pub.publicationId,
                              command: {
                                action: "unpublish",
                                slug: pub.slug,
                                version: pub.version,
                              },
                              prompt: t("Move to Trash?"),
                            },
                            t("Unpublish")
                          )}
                      </aside>
                    </article>
                  )
                })}
              </>
            ) : tab === "trash" && trash ? (
              <>
                {!visibleTrash.length && (
                  <p>{t(query ? "No matches" : "Trash is empty.")}</p>
                )}
                {visibleTrash.map((item) => (
                  <article key={item.eventId}>
                    <Trash2
                      className="publish-record-icon"
                      size={16}
                      aria-hidden="true"
                    />
                    <div>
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
                    <aside>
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
