import { useEffect, useState } from "react"
import { ExternalLink, Globe, RefreshCw } from "lucide-react"
import type {
  EidosPublicationBinding,
  PublishManagementCommand,
  PublishManagementData,
} from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"
import "./publish-management.css"

export function PublishManagement({
  bindings,
  onUpdate,
}: {
  bindings: EidosPublicationBinding[]
  onUpdate: (
    binding: EidosPublicationBinding,
    site: boolean,
    rect: DOMRect
  ) => void
}) {
  const { t, locale } = useEidosLiteI18n()
  const [data, setData] = useState<PublishManagementData | null>(null)
  const [tab, setTab] = useState<"publications" | "addresses">("publications")
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [confirm, setConfirm] = useState<{
    command: PublishManagementCommand
    label: string
  } | null>(null)
  useEffect(() => {
    let active = true
    window.eidosLite
      .managePublish({ action: "list" })
      .then(
        (value) => {
          if (active) setData(value)
        },
        (reason) => {
          if (active) setError(String(reason.message ?? reason))
        }
      )
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [])
  async function run(command: PublishManagementCommand) {
    setBusy(true)
    setError("")
    try {
      setData(await window.eidosLite.managePublish(command))
      setConfirm(null)
      if (command.action === "claim") setName("")
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="publish-management" aria-label={t("Publish")}>
      <div className="publish-management-inner">
        <header>
          <h1>{t("Publish")}</h1>
          <button
            aria-label={t("Refresh")}
            title={t("Refresh")}
            disabled={busy}
            onClick={() => void run({ action: "list" })}
          >
            <RefreshCw size={16} />
          </button>
        </header>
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
        </nav>
        {error && <p role="alert">{error}</p>}
        {!data && busy && <p role="status">{t("Loading…")}</p>}
        {data &&
          (tab === "publications" ? (
            <>
              <div className="publish-management-heading">
                <h2>{t("Publications")}</h2>
                <small>{data.publications.length}</small>
              </div>
              {!data.publications.length && (
                <p>{t("Published files and sites appear here.")}</p>
              )}
              {data.publications.map((pub) => {
                const binding = bindings.find(
                  (b) => b.publicationId === pub.publicationId
                )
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
                          {t("Take offline")}
                        </button>
                      )}
                    </aside>
                  </article>
                )
              })}
            </>
          ) : (
            <>
              <div className="publish-management-heading">
                <h2>{t("Site addresses")}</h2>
                <small>
                  {data.addresses.length} / {data.limit}
                </small>
              </div>
              {data.addresses.map((a) => {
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
              {data.limit > data.addresses.length && (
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
              <div className="publish-management-heading">
                <h2>{t("File publishing address")}</h2>
              </div>
              <p>{data.fileHost}</p>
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
            <p>
              {t(
                confirm.command.action === "release"
                  ? "Releasing this address allows another account to claim it."
                  : "This publication will go offline. Its site address stays reserved."
              )}
            </p>
            <button disabled={busy} onClick={() => setConfirm(null)}>
              {t("Cancel")}
            </button>{" "}
            <button disabled={busy} onClick={() => void run(confirm.command)}>
              {t(
                confirm.command.action === "release"
                  ? "Release address"
                  : "Take offline"
              )}
            </button>
          </section>
        )}
      </div>
    </section>
  )
}
