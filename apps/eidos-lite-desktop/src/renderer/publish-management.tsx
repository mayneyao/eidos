import {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  useCallback,
  type CSSProperties,
} from "react"
import { formatBytes } from "./format-bytes"
import {
  publishCacheKey,
  readPublishCache,
  storePublishCache,
  PUBLISH_CHANGED,
} from "./publish-management-cache"
import { ExternalLink, Globe, RefreshCw, Search } from "lucide-react"
import type {
  EidosPublicationBinding,
  PublishManagementCommand,
  PublishManagementData,
} from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"
import "./publish-management.css"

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
        style={
          {
            "--usage-angle":
              (limit > 0 ? Math.min(1, value / limit) * 360 : 0) + "deg",
          } as CSSProperties
        }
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
  onUpdate,
}: {
  bindings: EidosPublicationBinding[]
  origin?: string
  accountId: string | null
  onUpdate: (
    binding: EidosPublicationBinding,
    site: boolean,
    rect: DOMRect
  ) => void
}) {
  const { t, locale } = useEidosLiteI18n()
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
  const [confirm, setConfirm] = useState<{
    command: PublishManagementCommand
    label: string
    detail?: string
  } | null>(null)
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
      if (command.action === "claim") setName("")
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
  const query = queries[tab].trim().normalize("NFKC").toLocaleLowerCase(locale)
  const matches = (...fields: (string | undefined)[]) =>
    !query ||
    fields.some((field) =>
      field?.normalize("NFKC").toLocaleLowerCase(locale).includes(query)
    )
  const sources = new Map(
    bindings.map((binding) => [binding.publicationId, binding])
  )
  const visiblePublications = publications.filter((pub) =>
    matches(pub.slug, pub.url, sources.get(pub.publicationId)?.relativePath)
  )
  const visibleAddresses =
    data?.addresses.filter((address) =>
      matches(address.name, address.hostname)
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
  const actionLabel = (action: PublishManagementCommand["action"]) =>
    t(
      action === "purge"
        ? "Delete permanently"
        : action === "release"
          ? "Release address"
          : "Unpublish"
    )
  return (
    <section className="publish-management" aria-label={t("Publish")}>
      <div className="publish-management-inner">
        <header>
          <h1>{t("Publish")}</h1>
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
          <section className="publish-usage" aria-label={t("Plan usage")}>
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
              <UsageMeter
                label={t("Site addresses")}
                value={data.addresses.length}
                limit={data.limit}
                display={data.addresses.length + " / " + data.limit}
              />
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
                <div className="publish-management-heading">
                  <h2>{t("Publications")}</h2>
                  <small>{visiblePublications.length}</small>
                </div>
                {!visiblePublications.length && (
                  <p>
                    {t(
                      query
                        ? "No matches"
                        : "Published files and sites appear here."
                    )}
                  </p>
                )}
                {visiblePublications.map((pub) => {
                  const binding = sources.get(pub.publicationId)
                  return (
                    <article key={pub.publicationId}>
                      <div>
                        <strong>{binding?.relativePath ?? pub.slug}</strong>
                        <small>
                          {t(pub.kind === "site" ? "Site" : "File")} ·{" "}
                          {t(pub.online ? "Online" : "Offline")}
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
                            {pub.url}
                            <ExternalLink size={12} />
                          </button>
                        )}
                      </div>
                      <aside>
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
                        {binding && (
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
                        {pub.online && pub.version && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              setConfirm({
                                label: pub.url,
                                command: {
                                  action: "unpublish",
                                  slug: pub.slug,
                                  version: pub.version!,
                                },
                              })
                            }
                          >
                            {t("Unpublish")}
                          </button>
                        )}
                      </aside>
                    </article>
                  )
                })}
              </>
            ) : tab === "trash" && trash ? (
              <>
                <div className="publish-management-heading">
                  <h2>{t("Trash")}</h2>
                  {!query && trash.items.length > 0 && (
                    <button
                      disabled={
                        busy || trash.items.every((item) => item.deleting)
                      }
                      onClick={() =>
                        setConfirm({
                          command: {
                            action: "purge",
                            events: trash.items.map((item) => item.eventId),
                          },
                          label: t("Empty trash"),
                          detail: t(
                            "{count} items · Estimated space to free {size}",
                            {
                              count: trash.items.length,
                              size: formatBytes(trash.totalBytes, locale),
                            }
                          ),
                        })
                      }
                    >
                      {t("Empty trash")}
                    </button>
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
                      <button
                        disabled={busy || item.deleting}
                        onClick={() =>
                          setConfirm({
                            command: {
                              action: "purge",
                              events: [item.eventId],
                            },
                            label: item.slug,
                            detail: t("Estimated space to free {size}", {
                              size: formatBytes(item.bytes, locale),
                            }),
                          })
                        }
                      >
                        {t("Delete permanently")}
                      </button>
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
                  const online = data.publications.some(
                    (p) => p.online && p.slug === "sites/" + a.name
                  )
                  return (
                    <article key={a.generation}>
                      <Globe size={16} />
                      <div>
                        <strong>{a.hostname}</strong>
                        <small>{t(online ? "Online" : "Reserved")}</small>
                      </div>
                      <aside>
                        <button
                          disabled={online || busy}
                          title={
                            online
                              ? t(
                                  "Take the site offline before releasing its address."
                                )
                              : undefined
                          }
                          onClick={() =>
                            setConfirm({
                              label: a.hostname,
                              command: {
                                action: "release",
                                name: a.name,
                                generation: a.generation,
                              },
                            })
                          }
                        >
                          {t("Release address")}
                        </button>
                      </aside>
                    </article>
                  )
                })}
                {!query && data.limit > data.addresses.length && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void run({ action: "claim", name })
                    }}
                  >
                    <label htmlFor="publish-address-name">
                      {t("Claim a site address")}
                    </label>
                    <div>
                      <input
                        id="publish-address-name"
                        required
                        value={name}
                        placeholder="my-site"
                        pattern="[a-z][a-z0-9\-]{1,27}[a-z0-9]"
                        maxLength={29}
                        onChange={(e) => setName(e.target.value)}
                      />
                      <button disabled={busy}>{t("Claim address")}</button>
                    </div>
                  </form>
                )}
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
          {confirm && (
            <section
              ref={(element) => {
                element?.scrollIntoView({ block: "nearest" })
              }}
              className="publish-management-confirm"
              role="alert"
            >
              <strong>{confirm.label}</strong>
              {confirm.detail && <p>{confirm.detail}</p>}
              <p>
                {t(
                  confirm.command.action === "release"
                    ? "Releasing this address allows another account to claim it."
                    : confirm.command.action === "purge"
                      ? "All hosted versions of the selected items will be permanently deleted. Local files and reserved addresses are kept."
                      : "The public link will stop serving content. Hosted versions move to Trash."
                )}
              </p>
              <button disabled={busy} onClick={() => setConfirm(null)}>
                {t("Cancel")}
              </button>{" "}
              <button disabled={busy} onClick={() => void run(confirm.command)}>
                {actionLabel(confirm.command.action)}
              </button>
            </section>
          )}
        </div>
      </div>
    </section>
  )
}
