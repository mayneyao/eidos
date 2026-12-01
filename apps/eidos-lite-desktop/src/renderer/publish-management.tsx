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
  Globe,
  Ellipsis,
  RefreshCw,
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
  bindings,
  origin,
  accountId,
  onCollect,
  onOpenResponses,
  onUpdate,
}: {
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
  const [tab, setTab] = useState<"publications" | "addresses" | "trash">(
    "publications"
  )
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
    addresses: "",
    trash: "",
  })
  const list = useRef<HTMLDivElement>(null)
  const offsets = useRef({ publications: 0, addresses: 0, trash: 0 })
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = offsets.current[tab]
  }, [tab])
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
        setError("")
      }
    } catch (reason) {
      if (sequence.current === request)
        setError(reason instanceof Error ? reason.message : String(reason))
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
      setConfirm(null)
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
  const visibleAddresses =
    data?.addresses.filter((address) =>
      matches(address.name, address.hostname, address.slug ?? undefined)
    ) ?? []
  const visibleTrash =
    trash?.items.filter((item) =>
      matches(item.slug, sources.get(item.publicationId)?.relativePath)
    ) ?? []
  const fileHostVisible = matches(data?.fileHost)
  const searchLabel = t(
    tab === "publications"
      ? "Search publications"
      : tab === "addresses"
        ? "Search addresses"
        : "Search trash"
  )
  function actionButton(
    action: PendingAction,
    label: string,
    disabled = false,
    title?: string
  ) {
    const pending = confirm?.id === action.id ? confirm : null
    return (
      <span
        className="publish-row-action"
        onKeyDown={(event) => {
          if (pending && !busy && event.key === "Escape") {
            event.stopPropagation()
            event.currentTarget
              .querySelector<HTMLButtonElement>("[data-action-trigger]")
              ?.focus({ preventScroll: true })
            setConfirm(null)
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
          title={pending ? undefined : title}
          onClick={() => setConfirm(pending ? null : action)}
        >
          {pending ? t("Cancel") : label}
        </button>
      </span>
    )
  }
  return (
    <section className="publish-management" aria-label={t("Publish")}>
      <div className="publish-management-inner">
        <header>
          <h1>{t("Publish")}</h1>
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
          <button
            aria-label={t("Refresh")}
            title={t("Refresh")}
            disabled={busy || refreshing || !cacheKey}
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} />
          </button>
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
        <div className="publish-toolbar">
          <nav aria-label={t("Publish")}>
            <button
              aria-pressed={tab === "publications"}
              onClick={() => {
                setTab("publications")
                setConfirm(null)
              }}
            >
              {t("Publications")}
            </button>
            <button
              aria-pressed={tab === "addresses"}
              onClick={() => {
                setTab("addresses")
                setConfirm(null)
              }}
            >
              {t("Site addresses")}
            </button>
            {trash && (
              <button
                aria-pressed={tab === "trash"}
                onClick={() => {
                  setTab("trash")
                  setConfirm(null)
                }}
              >
                {t("Trash")} · {trash.items.length}
              </button>
            )}
          </nav>
          <label className="publish-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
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
        {data && tab === "publications" && (
          <div className="publish-list-controls">
            <div className="publish-management-heading">
              <h2>
                {t(
                  publicationKind === "all"
                    ? "Publications"
                    : publicationKind === "site"
                      ? "Site"
                      : publicationKind === "file"
                        ? "File"
                        : "Form"
                )}
              </h2>
              <small>{visiblePublications.length}</small>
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
                        ? "All types"
                        : kind === "site"
                          ? "Site"
                          : kind === "form"
                            ? "Form"
                            : "File"
                    )}
                  </button>
                ))}
              </div>
            </div>
            {publicationKind === "file" && (
              <label className="publish-format-filter">
                {t("Published as")}
                <select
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
        <div
          className="publish-results"
          ref={list}
          onScroll={(event) => {
            offsets.current[tab] = event.currentTarget.scrollTop
          }}
        >
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {!data && refreshing && <p role="status">{t("Loading…")}</p>}
          {!accountId && <p>{t("Sign in to manage publications.")}</p>}
          {data &&
            (tab === "publications" ? (
              <>
                {!visiblePublications.length && (
                  <p>
                    {t(
                      query || publicationKind !== "all"
                        ? "No matches"
                        : "Published files and sites appear here."
                    )}
                  </p>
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
                  const domainOpen = isSite && claimFor === pub.slug
                  const menuId = usageId + "-actions-" + pub.publicationId
                  const automaticHost =
                    domainOpen &&
                    data.addresses.find(
                      (a) => a.slug === pub.slug && a.generated
                    )?.hostname
                  const suffix = automaticHost
                    ? (/^u-site-.+-[0123456789abcdefghjkmnpqrstvwxyz]{16}([.-].+)$/.exec(
                        automaticHost
                      )?.[1] ?? "")
                    : ""
                  const claimAllowed =
                    data.plan === "pro" &&
                    (claimedCount < data.limit ||
                      data.addresses.some(
                        (a) => a.generated === false && !a.slug && !a.releasing
                      ))
                  return (
                    <article key={pub.publicationId}>
                      <div>
                        <strong>
                          {isSite && binding?.relativePath.endsWith("/dist")
                            ? binding.relativePath
                                .slice(0, -5)
                                .split("/")
                                .at(-1)
                            : (binding?.relativePath ?? pub.slug)}
                        </strong>
                        <small>
                          {t(
                            pub.kind === "site"
                              ? "Site"
                              : formatLabels[publicationFormat(pub, binding)]
                          )}{" "}
                          · {t(pub.online ? "Online" : "Offline")}
                          {pub.publishedAt &&
                            " · " +
                              new Date(pub.publishedAt).toLocaleDateString(
                                locale
                              )}
                        </small>
                        {pub.online && (
                          <button
                            className="publish-management-url"
                            onClick={() =>
                              void window.eidosLite
                                .openExternalUrl(pub.url)
                                .catch((e) => setError(String(e)))
                            }
                          >
                            {isSite
                              ? pub.url
                                  .replace(/^https:\/\//, "")
                                  .replace(/\/$/, "")
                              : pub.url}
                            <ExternalLink size={12} />
                          </button>
                        )}
                        {isSite && pub.online && (
                          <button
                            className="publish-domain-toggle"
                            aria-expanded={domainOpen}
                            onClick={() => {
                              setClaimFor(domainOpen ? null : pub.slug)
                              setName("")
                              setConfirm(null)
                            }}
                          >
                            {t("Manage domains")}
                            <ChevronDown size={12} />
                          </button>
                        )}
                        {isForm && (
                          <small>
                            {collectionBinding
                              ? collector?.lastSucceededAt
                                ? t(
                                    "Last collected {time} · {count} imported here",
                                    {
                                      time: new Date(
                                        collector.lastSucceededAt
                                      ).toLocaleString(locale),
                                      count: collector.importedSubmissions,
                                    }
                                  )
                                : t("No collection recorded in this Space")
                              : t(
                                  "Open the Space linked to this form to collect responses."
                                )}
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
                        {collectionBinding &&
                          confirm?.id !== pub.publicationId && (
                            <button
                              disabled={
                                busy ||
                                collecting !== null ||
                                data.plan === "free"
                              }
                              onClick={() => void collect(collectionBinding)}
                            >
                              {collecting === pub.publicationId
                                ? t("Collecting…")
                                : t("Collect now")}
                            </button>
                          )}
                        {!isSite &&
                          binding &&
                          confirm?.id !== pub.publicationId && (
                            <button
                              onClick={() => {
                                if (collectionBinding?.formViewId)
                                  return onOpenResponses(collectionBinding)
                                void window.eidosLite
                                  .revealPath(binding.relativePath)
                                  .catch((e) => setError(String(e)))
                              }}
                            >
                              {collectionBinding?.formViewId
                                ? t("Open response table")
                                : t("Show source")}
                            </button>
                          )}
                        {binding && confirm?.id !== pub.publicationId && (
                          <button
                            disabled={busy}
                            onClick={(e) =>
                              onUpdate(
                                binding,
                                pub.kind === "site",
                                e.currentTarget.getBoundingClientRect()
                              )
                            }
                          >
                            {t("Update")}
                          </button>
                        )}
                        {isSite &&
                          confirm?.id !== pub.publicationId &&
                          (binding || pub.online) && (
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
                                {binding && (
                                  <button
                                    onClick={() =>
                                      void window.eidosLite
                                        .revealPath(binding.relativePath)
                                        .catch((e) => setError(String(e)))
                                    }
                                  >
                                    {t("Show source")}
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
                        {(!isSite || confirm?.id === pub.publicationId) &&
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
                      {domainOpen && pub.online && (
                        <section className="publish-inline-domains">
                          {claimAllowed && (
                            <form
                              className="publish-claim-form"
                              onSubmit={(e) => {
                                e.preventDefault()
                                void run({
                                  action: "claim",
                                  name,
                                  slug: pub.slug,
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
                              </div>
                              <small>
                                {t("Your current address will keep working.")}
                              </small>
                            </form>
                          )}
                          {!claimAllowed && (
                            <small>
                              {data.plan === "pro"
                                ? t("All named subdomains are in use.")
                                : t("Pro can claim a named subdomain.")}
                            </small>
                          )}
                          <button
                            className="publish-domain-toggle"
                            onClick={() => {
                              setQueries({ ...queries, addresses: pub.slug })
                              offsets.current.addresses = 0
                              setClaimFor(null)
                              setTab("addresses")
                            }}
                          >
                            {t("Site addresses")} ›
                          </button>
                        </section>
                      )}
                    </article>
                  )
                })}
              </>
            ) : tab === "trash" && trash ? (
              <>
                <div className="publish-management-heading">
                  <h2>{t("Trash")}</h2>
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
                {!visibleTrash.length && (
                  <p>{t(query ? "No matches" : "Trash is empty.")}</p>
                )}
                {visibleTrash.map((item) => (
                  <article key={item.eventId}>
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
            ) : (
              <>
                <div className="publish-management-heading">
                  <h2>{t("Site addresses")}</h2>
                  <small>{visibleAddresses.length}</small>
                </div>
                {query && !visibleAddresses.length && !fileHostVisible && (
                  <p>{t("No matches")}</p>
                )}
                {visibleAddresses.map((a) => {
                  const site = data.publications.find(
                    (pub) => pub.slug === a.slug && pub.kind === "site"
                  )
                  return (
                    <article key={a.hostname}>
                      <Globe size={16} />
                      <div>
                        <strong>{a.hostname}</strong>
                        <small>
                          {[
                            a.generated
                              ? t("Automatic address")
                              : t("Claimed subdomain"),
                            a.primary ? t("Primary") : null,
                            site?.slug,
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
                {fileHostVisible && (
                  <>
                    <div className="publish-management-heading">
                      <h2>{t("File publishing address")}</h2>
                    </div>
                    <p>{data.fileHost}</p>
                  </>
                )}
              </>
            ))}
        </div>
      </div>
    </section>
  )
}
