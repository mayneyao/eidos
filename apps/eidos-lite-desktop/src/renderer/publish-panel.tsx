import { validPublicationPath } from "../shared/publication-path"
import { publishableFileViews } from "../shared/publish-file-view"
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react"
import {
  Check,
  Copy,
  ExternalLink,
  Import,
  LoaderCircle,
  LockKeyhole,
  RotateCcw,
  Upload,
  X,
} from "lucide-react"

import type {
  EidosPublicationBinding,
  EidosPublishAccountStatus,
  EidosPublishAccessSelection,
  EidosPublishBrandingSelection,
  EidosPublishFormRespondentAccess,
  EidosPublishCollectResponse,
  SpaceTreeEntry,
  SyncAccountStatus,
} from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"
import { usePublishAccount } from "./publish-account"

export function defaultPublishSlug(
  relativePath: string,
  preview = false
): string {
  if (preview) return relativePath
  return (
    relativePath
      .split("/")
      .at(-1)!
      .replace(/\.(?:eidos|md|markdown)$/i, "")
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64)
      .replace(/-+$/g, "") || "untitled"
  )
}

export function isPublishableEntry(entry: SpaceTreeEntry): boolean {
  return (
    entry.kind === "eidos" ||
    entry.kind === "file" ||
    (entry.kind === "directory" && entry.name === "dist")
  )
}

export type PublishAccountState =
  | SyncAccountStatus["state"]
  | "checking"
  | "unavailable"

export function publishMenuAvailability(
  accountState: PublishAccountState,
  localInteractionBlocked: boolean
): {
  disabled: boolean
  label:
    | "Publish… (Sign in required)"
    | "Publish… (Checking account…)"
    | "Publish… (Account unavailable)"
    | null
} {
  return {
    disabled: localInteractionBlocked || accountState !== "signed-in",
    label:
      accountState === "signed-out"
        ? "Publish… (Sign in required)"
        : accountState === "checking"
          ? "Publish… (Checking account…)"
          : accountState === "unavailable"
            ? "Publish… (Account unavailable)"
            : null,
  }
}

export function clampPublishPanelPosition(
  anchorX: number,
  anchorY: number,
  panelWidth: number,
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8
): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewportWidth - panelWidth - margin)
  const maxTop = Math.max(margin, viewportHeight - panelHeight - margin)
  return {
    left: Math.max(margin, Math.min(anchorX, maxLeft)),
    top: Math.max(margin, Math.min(anchorY, maxTop)),
  }
}

export function publishFormViewLabel(
  formLabel: string,
  view: { name: string; tableName: string }
): string {
  return `${formLabel} · ${view.tableName} · ${view.name}`
}

export function publishedFormRespondentLabel(
  binding: Pick<EidosPublicationBinding, "sourceKind" | "formPolicy">
): "Anyone with the link" | "Signed-in eidos.space users" | null {
  if (binding.sourceKind !== "form") return null
  return binding.formPolicy?.respondentAccess === "signed_in"
    ? "Signed-in eidos.space users"
    : "Anyone with the link"
}

interface PublishPanelProps {
  initialSiteName?: string
  preview?: boolean
  entry: SpaceTreeEntry
  formViews?: Array<{ id: string; name: string; tableName: string }>
  bindings?: EidosPublicationBinding[]
  x: number
  y: number
  onPublish(options: PublishPanelSubmission): void
  onCollect(
    binding: EidosPublicationBinding
  ): Promise<EidosPublishCollectResponse>
  onClose(): void
}

export function publishPlanRestriction(
  account: EidosPublishAccountStatus,
  sourceKind: "eidos-file" | "markdown" | "form" | "file",
  slug: string
): string | null {
  if (account.state !== "active")
    return "Open your account to verify your email or restore Publish access."
  if (account.plan !== "free") return null
  if (sourceKind !== "markdown")
    return "Files, plugin Views and Forms require Publish Pro. You can publish a Markdown document with Free."
  if (
    account.activeSlugs !== null &&
    account.activeSlugs.length >= 10 &&
    !account.activeSlugs.includes(slug)
  )
    return "All 10 pages are in use. Unpublish a page in your account or upgrade to publish another."
  return null
}

export interface PublishPanelSubmission {
  pluginView?: { hash: string; viewId: string }
  slug: string
  accessMode: EidosPublishAccessSelection
  branding: EidosPublishBrandingSelection
  formView?: string
  formRespondentAccess?: EidosPublishFormRespondentAccess
  formAllowMultipleResponses?: boolean
  password?: string
}

export function PublishPanel({
  initialSiteName,
  preview = false,
  entry,
  formViews = [],
  bindings = [],
  x,
  y,
  onPublish,
  onCollect,
  onClose,
}: PublishPanelProps) {
  const { t } = useEidosLiteI18n()
  // The cached plan only guides the form. Publish itself stays optimistic and
  // lets the service enforce entitlements, so the panel never blocks on a check.
  const { account, failed, refreshing, refresh } = usePublishAccount({
    freshOnOpen: entry.kind === "directory",
  })
  const [destination, setDestination] = useState<string | null>(
    initialSiteName ?? null
  )
  const [siteDraft, setSiteDraft] = useState<string | null>(null)
  const [slug, setSlug] = useState(() =>
    defaultPublishSlug(entry.relativePath, preview)
  )
  const [accessMode, setAccessMode] =
    useState<EidosPublishAccessSelection>("unchanged")
  const [branding, setBranding] =
    useState<EidosPublishBrandingSelection>("unchanged")
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [formView, setFormView] = useState("")
  const [pluginView, setPluginView] = useState("")
  const [pluginViews, setPluginViews] = useState<
    Array<{ hash: string; viewId: string; label: string }>
  >([])
  const [pluginListing, setPluginListing] = useState<
    "loading" | "ready" | "failed"
  >("loading")
  useEffect(() => {
    if (entry.kind !== "file") return
    let active = true
    void window.eidosLite
      .listPlugins()
      .then((listing) => {
        if (!active) return
        setPluginViews(
          listing.plugins.flatMap((plugin) => {
            if (!plugin.enabled || plugin.unavailable) return []
            return publishableFileViews(plugin.manifest, entry.name).map(
              (view) => ({
                hash: plugin.hash,
                viewId: view.id,
                label: plugin.manifest.name + " · " + view.title,
              })
            )
          })
        )
        setPluginListing("ready")
      })
      .catch(() => {
        if (active) setPluginListing("failed")
      })
    return () => {
      active = false
    }
  }, [entry.name, entry.kind])
  const free = account?.plan === "free"
  const effectiveAccess = free ? "public" : accessMode
  const effectiveBranding = free ? "show" : branding
  const planRestriction = account
    ? publishPlanRestriction(
        account,
        pluginView
          ? "file"
          : formView
            ? "form"
            : entry.kind === "eidos"
              ? "eidos-file"
              : /\.(md|markdown)$/i.test(entry.name)
                ? "markdown"
                : "file",
        slug
      )
    : null
  const [formRespondentAccess, setFormRespondentAccess] =
    useState<EidosPublishFormRespondentAccess>("anyone")
  const [formAllowMultipleResponses, setFormAllowMultipleResponses] =
    useState(true)
  const [copiedBindingId, setCopiedBindingId] = useState<string | null>(null)
  const [collection, setCollection] = useState<{
    publicationId: string
    status: "running" | "succeeded" | "failed"
    message?: string
  } | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const element = panel.current
    if (!element) return
    const place = () => {
      const bounds = element.getBoundingClientRect()
      const next = clampPublishPanelPosition(
        x,
        y,
        bounds.width,
        bounds.height,
        window.innerWidth,
        window.innerHeight
      )
      setPosition((current) =>
        current.left === next.left && current.top === next.top ? current : next
      )
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    window.addEventListener("resize", place)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", place)
    }
  }, [x, y])

  useLayoutEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    const closeOutside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) onClose()
    }
    window.addEventListener("keydown", closeOnEscape)
    window.addEventListener("pointerdown", closeOutside)
    return () => {
      window.removeEventListener("keydown", closeOnEscape)
      window.removeEventListener("pointerdown", closeOutside)
    }
  }, [onClose])

  const passwordCharacters = Array.from(password).length
  const htmlPage = entry.kind === "file" && /\.html?$/i.test(entry.name)
  const passwordBytes = new TextEncoder().encode(password).byteLength

  const validation =
    pluginView && entry.size > 16 * 1024 * 1024
      ? t(
          "Plugin Views require a file no larger than 16 MiB. Publish it as a download instead."
        )
      : !validPublicationPath(slug)
        ? t("Use a relative path without empty, dot, or parent segments.")
        : effectiveAccess === "password" &&
            (passwordCharacters < 8 ||
              passwordCharacters > 128 ||
              passwordBytes > 256 ||
              /[\u0000-\u001f\u007f]/.test(password))
          ? t("Use 8–128 characters and at most 256 UTF-8 bytes.")
          : effectiveAccess === "password" && password !== confirmation
            ? t("Passwords do not match.")
            : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (validation) return
    onPublish({
      slug,
      accessMode: effectiveAccess,
      branding: effectiveBranding,
      ...(pluginView
        ? {
            pluginView: {
              hash: pluginView.split(":")[0],
              viewId: pluginView.split(":")[1],
            },
          }
        : {}),
      ...(formView ? { formView } : {}),
      ...(formView ? { formRespondentAccess, formAllowMultipleResponses } : {}),
      ...(effectiveAccess === "password" ? { password } : {}),
    })
    setPassword("")
    setConfirmation("")
  }
  const accessDescription =
    accessMode === "unchanged"
      ? t("New resources start public.")
      : accessMode === "public"
        ? t("Anyone with the link can view it.")
        : accessMode === "password"
          ? t("Require a shared password.")
          : t("Only your signed-in account.")

  const collect = (binding: EidosPublicationBinding) => {
    setCollection({ publicationId: binding.publicationId, status: "running" })
    void onCollect(binding).then(
      (response) => {
        setCollection(
          response.ok
            ? {
                publicationId: binding.publicationId,
                status: "succeeded",
                message: t("{count} responses collected", {
                  count: response.result.importedSubmissions,
                }),
              }
            : {
                publicationId: binding.publicationId,
                status: "failed",
                message: response.failure.message,
              }
        )
      },
      (cause: unknown) => {
        setCollection({
          publicationId: binding.publicationId,
          status: "failed",
          message: cause instanceof Error ? cause.message : String(cause),
        })
      }
    )
  }

  if (entry.kind === "directory") {
    const slots =
      account?.siteAddresses ??
      bindings
        .filter((item) => item.slug.startsWith("sites/"))
        .map((item) => ({
          name: item.slug.slice(6),
          hostname: new URL(item.url).hostname,
          releasing: false,
        }))
    const bound = (name: string) =>
      bindings.some((item) => item.slug === "sites/" + name)
    const available = slots.filter(
      (item) =>
        !item.releasing &&
        (bound(item.name) ||
          !account?.activeSlugs?.includes("sites/" + item.name))
    )
    const preferred = available.find((item) => bound(item.name)) ?? available[0]
    const selected = destination ?? preferred?.name ?? ""
    const creating = selected === ""
    const slot = available.find((item) => item.name === selected)
    const defaultName = defaultPublishSlug(
      entry.relativePath.split("/").slice(0, -1).join("/") || "site"
    )
      .slice(0, 29)
      .replace(/-+$/, "")
    const name = creating
      ? (siteDraft ??
        (slots.some((item) => item.name === defaultName) ? "" : defaultName))
      : selected
    const validName = /^[a-z0-9](?:[a-z0-9-]{0,27}[a-z0-9])?$/.test(name)
    const binding = bound(name) && !creating
    const occupied =
      creating &&
      (slots.some((item) => item.name === name) ||
        account?.activeSlugs?.includes("sites/" + name))
    const limit = account?.siteLimit
    const quotaFull = creating && limit !== undefined && slots.length >= limit
    const hostname = creating
      ? validName &&
        !occupied &&
        account?.siteHostTemplate?.replace("{name}", name)
      : slot?.hostname
    const unavailable = failed || (!refreshing && !account?.siteHostTemplate)
    let quotaNote = ""
    if (unavailable) quotaNote = t("Could not load site addresses.")
    else if (limit !== undefined) {
      const used = slots.length
      if (creating && !quotaFull)
        quotaNote = t("Uses one address · {used} → {next} / {limit}", {
          used,
          next: used + 1,
          limit,
        })
      else
        quotaNote = t(
          slot
            ? "Reuses this address · {used} / {limit}"
            : "Addresses used · {used} / {limit}",
          { used, limit }
        )
    } else if (refreshing) quotaNote = t("Loading site addresses…")
    const blocked =
      !hostname ||
      occupied ||
      quotaFull ||
      planRestriction ||
      !validName ||
      unavailable ||
      refreshing
    const action = hostname
      ? t(binding ? "Update {host}" : "Publish to {host}", { host: hostname })
      : t("Publish site")
    return (
      <div
        ref={panel}
        className="publish-panel publish-site-panel"
        role="dialog"
        aria-labelledby="publish-site-title"
        style={position}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header>
          <span className="publish-panel-heading">
            <Upload aria-hidden="true" />
            <span>
              <strong id="publish-site-title">
                {t(binding ? "Update site" : "Publish site")}
              </strong>
              <small title={entry.relativePath}>{entry.relativePath}/</small>
            </span>
          </span>
          <button
            type="button"
            className="publish-icon-button"
            onClick={onClose}
            aria-label={t("Close Publish")}
          >
            <X />
          </button>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (blocked) return
            onPublish({
              slug: "sites/" + name,
              accessMode: "unchanged",
              branding: "unchanged",
            })
          }}
        >
          <div className="publish-site-fields">
            <label htmlFor="site-destination">{t("Publish to")}</label>
            <select
              id="site-destination"
              value={selected}
              onChange={(e) => setDestination(e.target.value)}
              aria-describedby="site-quota"
            >
              {available.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.hostname}
                </option>
              ))}
              {selected && !slot && (
                <option value={selected} disabled>
                  {t("Address unavailable")}
                </option>
              )}
              <option value="">{t("Create a new address")}</option>
            </select>
            <small id="site-quota" role="status">
              {quotaNote}
            </small>
            {unavailable && !planRestriction && (
              <button
                type="button"
                onClick={() => void refresh({ force: true })}
              >
                {t("Retry")}
              </button>
            )}
            {creating && (
              <>
                <label htmlFor="new-site-name">{t("Site name")}</label>
                <input
                  id="new-site-name"
                  required
                  maxLength={29}
                  placeholder={defaultName}
                  value={name}
                  onChange={(e) => setSiteDraft(e.target.value)}
                />
                {hostname && (
                  <output className="publish-site-preview">
                    https://{hostname}/
                  </output>
                )}
                {name && !validName && (
                  <small role="alert">
                    {t(
                      "Use lowercase letters, numbers or hyphens. Start and end with a letter or number."
                    )}
                  </small>
                )}
              </>
            )}
          </div>
          {quotaFull && !planRestriction && (
            <p className="publish-site-error" role="alert">
              {t("Reuse an address or release one in Publish.")}
            </p>
          )}
          {occupied && (
            <p className="publish-site-error" role="alert">
              {t("This site name is already in use.")}
            </p>
          )}
          {planRestriction && (
            <p className="publish-plan-note" role="status">
              {t(planRestriction)}
            </p>
          )}
          <footer>
            <button type="button" onClick={onClose}>
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="primary-action"
              disabled={Boolean(blocked)}
              title={action}
            >
              <Upload aria-hidden="true" />
              <span>{action}</span>
            </button>
          </footer>
        </form>
      </div>
    )
  }
  return (
    <div
      ref={panel}
      className="publish-panel"
      role="dialog"
      aria-labelledby="publish-panel-title"
      style={position}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <header>
        <span className="publish-panel-heading">
          <Upload />
          <span>
            <strong id="publish-panel-title">{t("Publish")}</strong>
            <small title={entry.relativePath}>{entry.name}</small>
          </span>
        </span>
        <button
          type="button"
          className="publish-icon-button"
          aria-label={t("Close Publish")}
          onClick={onClose}
        >
          <X />
        </button>
      </header>

      {planRestriction ? (
        <p className="publish-plan-note" role="status">
          <span>{t(planRestriction)}</span>
          <button
            type="button"
            onClick={() => void window.eidosLite.openSettings()}
          >
            {t("Manage in Settings")}
          </button>
        </p>
      ) : null}

      {bindings.length > 0 ? (
        <section
          className="publish-bindings"
          aria-label={t("Published resources")}
        >
          <span className="publish-bindings-heading">
            {t("Published resources")}
          </span>
          {bindings.map((binding) => {
            const formRespondentLabel = publishedFormRespondentLabel(binding)
            const collecting =
              collection?.publicationId === binding.publicationId &&
              collection.status === "running"
            const feedback =
              collection?.publicationId === binding.publicationId
                ? collection
                : null
            return (
              <article key={binding.bindingId} className="publish-binding">
                <div className="publish-binding-copy">
                  <strong>/{binding.slug}</strong>
                  <small>
                    {binding.sourceKind === "form"
                      ? t("Form")
                      : binding.sourceKind === "file"
                        ? binding.pluginView
                          ? t("Plugin View")
                          : binding.htmlPage
                            ? "HTML"
                            : t("Download file")
                        : binding.sourceKind === "markdown"
                          ? t("Markdown")
                          : t("Interactive Eidos File")}
                    {` · ${t(binding.accessMode)}`}
                    {formRespondentLabel ? ` · ${t(formRespondentLabel)}` : ""}
                  </small>
                  <small
                    className={`publish-binding-status is-${binding.contentStatus}`}
                  >
                    {binding.contentStatus === "current"
                      ? t("Up to date")
                      : binding.contentStatus === "changed"
                        ? t("Changes to publish")
                        : t("Publish status unavailable")}
                  </small>
                </div>
                <div className="publish-binding-actions">
                  <button
                    type="button"
                    aria-label={t("Copy link")}
                    title={t("Copy link")}
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(binding.url)
                        .then(() => {
                          setCopiedBindingId(binding.bindingId)
                          window.setTimeout(
                            () => setCopiedBindingId(null),
                            1_500
                          )
                        })
                    }}
                  >
                    {copiedBindingId === binding.bindingId ? (
                      <Check />
                    ) : (
                      <Copy />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={t("Open")}
                    title={t("Open")}
                    onClick={() =>
                      void window.eidosLite.openExternalUrl(binding.url)
                    }
                  >
                    <ExternalLink />
                  </button>
                  {binding.sourceKind === "form" ? (
                    <button
                      type="button"
                      disabled={collecting || free}
                      aria-label={t("Collect now")}
                      title={t("Collect now")}
                      onClick={() => collect(binding)}
                    >
                      {collecting ? (
                        <LoaderCircle className="spin" />
                      ) : (
                        <Import />
                      )}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label={t("Republish")}
                    title={t("Republish")}
                    onClick={() => {
                      setSlug(binding.slug)
                      setPluginView(
                        binding.pluginView
                          ? binding.pluginView.hash +
                              ":" +
                              binding.pluginView.viewId
                          : ""
                      )
                      setFormView(binding.formViewId ?? "")
                      setFormRespondentAccess(
                        binding.formPolicy?.respondentAccess ?? "anyone"
                      )
                      setFormAllowMultipleResponses(
                        binding.formPolicy?.allowMultipleResponses ?? true
                      )
                    }}
                  >
                    <RotateCcw />
                  </button>
                </div>
                {feedback?.message ? (
                  <small
                    className={
                      feedback.status === "failed"
                        ? "publish-binding-feedback is-error"
                        : "publish-binding-feedback"
                    }
                  >
                    {feedback.message}
                  </small>
                ) : binding.collector?.lastErrorMessage ? (
                  <small className="publish-binding-feedback is-error">
                    {binding.collector.lastErrorMessage}
                  </small>
                ) : null}
              </article>
            )
          })}
        </section>
      ) : null}

      <form onSubmit={submit}>
        {entry.kind === "file" ? (
          <label>
            <span>{t("Publish as")}</span>
            <select
              value={pluginView}
              disabled={free}
              onChange={(event) => setPluginView(event.target.value)}
            >
              <option value="">
                {/\.(md|markdown)$/i.test(entry.name)
                  ? t("Markdown")
                  : htmlPage
                    ? "HTML"
                    : t("Download file")}
              </option>
              {pluginView &&
              !pluginViews.some(
                (view) => view.hash + ":" + view.viewId === pluginView
              ) ? (
                <option value={pluginView}>
                  {t("Previously published View")}
                </option>
              ) : null}
              {pluginViews.map((view) => (
                <option
                  key={view.hash + ":" + view.viewId}
                  value={view.hash + ":" + view.viewId}
                >
                  {view.label}
                </option>
              ))}
            </select>
            <small>
              {pluginView
                ? t(
                    "Share this file as an interactive webpage. The file and plugin are saved with this publication."
                  )
                : htmlPage
                  ? t(
                      "Publish this HTML page with its linked images and files."
                    )
                  : t("Share a fixed URL for this file.")}
            </small>
            {!htmlPage && (
              <small>
                {entry.size > 16 * 1024 * 1024
                  ? t(
                      "Plugin Views require a file no larger than 16 MiB. Publish it as a download instead."
                    )
                  : pluginListing === "loading"
                    ? t("Checking compatible plugin Views…")
                    : pluginListing === "failed"
                      ? t(
                          "Could not load plugin Views. Reopen Publish to try again, or publish the file as a download."
                        )
                      : pluginViews.length === 0
                        ? t(
                            /\.(md|markdown)$/i.test(entry.name)
                              ? "No compatible read-only plugin View. You can publish this file as Markdown."
                              : "No compatible read-only plugin View. Publish as a download, or install and enable a compatible plugin."
                          )
                        : t(
                            "Plugin Views can read only this published file. The file and plugin package must each fit within 16 MiB."
                          )}
              </small>
            )}
          </label>
        ) : null}
        {formViews.length > 0 ? (
          <label>
            <span>{t("Publish as")}</span>
            <select
              value={formView}
              disabled={free}
              onChange={(event) => {
                setFormView(event.target.value)
                if (!event.target.value) {
                  setFormRespondentAccess("anyone")
                  setFormAllowMultipleResponses(true)
                }
              }}
            >
              <option value="">{t("Interactive Eidos File")}</option>
              {formViews.map((view) => (
                <option key={view.id} value={view.id}>
                  {publishFormViewLabel(t("Form"), view)}
                </option>
              ))}
            </select>
            <small>
              {formView
                ? t("Collect responses into this Form View's Table.")
                : t("Share the complete Eidos File in read-only mode.")}
            </small>
          </label>
        ) : null}

        {formView ? (
          <fieldset className="publish-form-policy" disabled={free}>
            <legend>{t("Form responses")}</legend>
            <label>
              <span>{t("Who can respond")}</span>
              <select
                value={formRespondentAccess}
                onChange={(event) => {
                  const next = event.target
                    .value as EidosPublishFormRespondentAccess
                  setFormRespondentAccess(next)
                  if (next === "anyone") setFormAllowMultipleResponses(true)
                }}
              >
                <option value="anyone">{t("Anyone with the link")}</option>
                <option value="signed_in">
                  {t("Signed-in eidos.space users")}
                </option>
              </select>
            </label>
            <label className="publish-form-policy-toggle">
              <input
                type="checkbox"
                checked={formAllowMultipleResponses}
                disabled={formRespondentAccess === "anyone"}
                onChange={(event) =>
                  setFormAllowMultipleResponses(event.target.checked)
                }
              />
              <span>
                <strong>{t("Allow multiple responses")}</strong>
                <small>
                  {formRespondentAccess === "anyone"
                    ? t("Sign-in is required to limit one response per user.")
                    : t("Turn off to accept one response per account.")}
                </small>
              </span>
            </label>
          </fieldset>
        ) : null}

        <label>
          <span>{t("Resource slug")}</span>
          <input
            autoFocus
            value={slug}
            spellCheck={false}
            onChange={(event) => setSlug(event.target.value)}
          />
          <small>
            {t(
              preview
                ? "Defaults to the file's Space path. You can customize it."
                : "This becomes the path after your Publish domain."
            )}
          </small>
        </label>

        <label className="publish-access-field">
          <span>{t("Access")}</span>
          <select
            value={effectiveAccess}
            disabled={free}
            onChange={(event) =>
              setAccessMode(event.target.value as EidosPublishAccessSelection)
            }
          >
            <option value="unchanged">{t("Keep current")}</option>
            <option value="public">{t("Public")}</option>
            <option
              value="password"
              disabled={!account?.privatePublications}
            >{`${t("Password")} · Pro`}</option>
            <option
              value="private"
              disabled={!account?.privatePublications}
            >{`${t("Private")} · Pro`}</option>
          </select>
          <small>
            {free ? t("Anyone with the link can view it.") : accessDescription}
          </small>
        </label>

        {effectiveAccess === "password" ? (
          <div className="publish-password-fields">
            <label>
              <span>{t("Password")}</span>
              <input
                type="password"
                value={password}
                maxLength={256}
                autoComplete="new-password"
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <label>
              <span>{t("Confirm password")}</span>
              <input
                type="password"
                value={confirmation}
                maxLength={256}
                autoComplete="new-password"
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
            <p>
              <LockKeyhole />
              {t(
                "The password is sent securely and is never saved by Eidos Lite."
              )}
            </p>
          </div>
        ) : null}

        <label className="publish-access-field">
          <span>{t("Branding")}</span>
          <select
            value={effectiveBranding}
            disabled={free}
            onChange={(event) =>
              setBranding(event.target.value as EidosPublishBrandingSelection)
            }
          >
            <option value="unchanged">{t("Keep current")}</option>
            <option value="show">{t("Show Built with Eidos")}</option>
            <option
              value="hide"
              disabled={!account?.removeBranding}
            >{`${t("Hide Built with Eidos")} · Pro`}</option>
          </select>
          <small>
            {free
              ? t("Publish Free always shows Built with Eidos.")
              : branding === "hide"
                ? t("Remove the badge from this published resource.")
                : t("New resources show the badge by default.")}
          </small>
        </label>

        <footer>
          <span className="publish-validation">{validation}</span>
          <button type="button" onClick={onClose}>
            {t("Cancel")}
          </button>
          <button
            type="submit"
            className="primary-action"
            disabled={validation !== null}
          >
            <Upload />
            {t("Publish")}
          </button>
        </footer>
      </form>
    </div>
  )
}
