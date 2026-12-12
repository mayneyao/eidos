import { useEffect, useRef, useState } from "react"
import {
  CloudDownload,
  Copy,
  Folder,
  LoaderCircle,
  Lock,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react"
import type {
  EidosSyncRepository,
  EidosSyncRepositoryManagement,
} from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"
import { navigateMenu, trackMenuPointer } from "./menu-navigation"

const UUID_SUFFIX =
  /(?:^|-)([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function compactSpaceIdentifier(name: string): string {
  const match = UUID_SUFFIX.exec(name)
  return match ? match[1]! : name
}

export function compactSpaceAge(elapsedMs: number): string {
  const minutes = Math.max(0, Math.floor(elapsedMs / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days === 7 || days >= 14) return `${Math.floor(days / 7)}w`
  return `${days}d`
}

export function SyncedRepositoryRow({
  repository,
  serverId,
  management,
  disabled,
  showIdentifier = false,
  onOpen,
}: {
  repository: EidosSyncRepository
  serverId?: string
  management?: EidosSyncRepositoryManagement
  disabled: boolean
  showIdentifier?: boolean
  onOpen(repository: EidosSyncRepository): void
}) {
  const { t, locale } = useEidosLiteI18n()
  const date = new Date(repository.updatedAtMs ?? repository.createdAtMs)
  const hasDate = Number.isFinite(date.getTime())
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [name, setName] = useState(repository.displayName)
  const [draft, setDraft] = useState(name)
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState(repository.status ?? "active")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    setName(repository.displayName)
    setStatus(repository.status ?? "active")
  }, [repository])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(""), 2500)
    return () => window.clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (status !== "deleting" || !management?.delete) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await window.eidosLite.manageSyncRepository({
          serverId,
          name: repository.name,
          action: "status",
        })
        if (active && next) {
          setStatus(next)
          setError("")
        }
      } catch (cause) {
        if (active) setError(String(cause))
      }
      if (active) timer = setTimeout(() => void poll(), 3000)
    }
    timer = setTimeout(() => void poll(), 1000)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [status, management?.delete, serverId, repository.name])
  const manage = async (action: "rename" | "delete") => {
    setBusy(true)
    setError("")
    setNotice("")
    if (menu.current) menu.current.open = false
    try {
      const next = await window.eidosLite.manageSyncRepository({
        serverId,
        name: repository.name,
        action,
        ...(action === "rename" ? { displayName: draft } : {}),
      })
      if (!next) return
      setStatus(next)
      if (action === "rename") {
        setName(draft.trim().normalize("NFC"))
        setEditing(false)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const menuDisabled = disabled || busy
  const showSlug = Boolean(
    showIdentifier && repository.name && repository.name !== name
  )
  const hasMeta = hasDate || showSlug || Boolean(repository.encryption)
  return (
    <div
      className="synced-repository-item"
      data-row-status={status}
      data-row-busy={busy ? "true" : undefined}
    >
      <div className="synced-repository-line">
        <button
          type="button"
          className="open-synced-row"
          disabled={disabled || busy || status !== "active" || editing}
          onClick={() => onOpen({ ...repository, displayName: name })}
        >
          <Folder aria-hidden="true" />
          <span className="synced-repository-label">
            <span title={name}>{name}</span>
            {hasMeta ? (
              <span className="synced-repository-meta">
                {hasDate ? (
                  <time
                    dateTime={date.toISOString()}
                    title={date.toLocaleString(locale, {
                      dateStyle: "full",
                      timeStyle: "long",
                    })}
                  >
                    {t(
                      repository.updatedAtMs === undefined
                        ? "Created {date}"
                        : "Updated {date}",
                      {
                        date: compactSpaceAge(now - date.getTime()),
                      }
                    )}
                  </time>
                ) : null}
                {showSlug ? (
                  <span
                    className="synced-repository-slug"
                    title={repository.name}
                  >
                    · {compactSpaceIdentifier(repository.name)}
                  </span>
                ) : null}
                {repository.encryption ? (
                  <span
                    className="synced-repository-encrypted"
                    title={t("Encrypted")}
                  >
                    <Lock aria-hidden="true" />
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
          {busy || status === "deleting" ? (
            <LoaderCircle
              className="spin synced-repository-spinner"
              aria-hidden="true"
            />
          ) : status === "active" ? (
            <CloudDownload
              className="synced-repository-open-icon"
              aria-hidden="true"
            />
          ) : null}
        </button>
        {status !== "deleted" ? (
          <details
            ref={menu}
            className="synced-repository-menu"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                event.currentTarget.open = false
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && menu.current?.open) {
                event.preventDefault()
                event.stopPropagation()
                menu.current.open = false
                menu.current.querySelector("summary")?.focus()
              }
            }}
          >
            <summary
              aria-label={t("Space actions")}
              aria-disabled={menuDisabled || undefined}
              tabIndex={menuDisabled ? -1 : undefined}
              onClick={(event) => {
                if (menuDisabled) event.preventDefault()
              }}
            >
              <MoreHorizontal aria-hidden="true" />
            </summary>
            <div
              data-lite-menu
              className="synced-repository-actions"
              onPointerMove={trackMenuPointer}
              onKeyDown={navigateMenu}
            >
              <button
                type="button"
                disabled={menuDisabled}
                onClick={() => {
                  if (menu.current) menu.current.open = false
                  void navigator.clipboard
                    .writeText(repository.remoteUrl)
                    .then(() => setNotice(t("Remote address copied")))
                    .catch((cause) => setError(String(cause)))
                }}
              >
                <Copy aria-hidden="true" />
                {t("Copy remote address")}
              </button>
              {management?.rename && status === "active" ? (
                <button
                  type="button"
                  disabled={menuDisabled}
                  onClick={() => {
                    if (menu.current) menu.current.open = false
                    setDraft(name)
                    setEditing(true)
                  }}
                >
                  <Pencil aria-hidden="true" />
                  {t("Rename remote Space")}
                </button>
              ) : null}
              {management?.delete ? (
                <button
                  type="button"
                  className="synced-repository-action-danger"
                  disabled={menuDisabled}
                  onClick={() => void manage("delete")}
                >
                  <Trash2 aria-hidden="true" />
                  {t("Delete remote Space")}
                </button>
              ) : null}
            </div>
          </details>
        ) : null}
      </div>
      {editing ? (
        <form
          className="synced-repository-rename"
          onSubmit={(event) => {
            event.preventDefault()
            void manage("rename")
          }}
        >
          <label>
            {t("Remote display name")}
            <input
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault()
                  event.stopPropagation()
                  setEditing(false)
                }
              }}
              disabled={busy}
            />
          </label>
          <div className="synced-repository-rename-actions">
            <button
              type="submit"
              className="primary-action"
              disabled={busy || !draft.trim()}
            >
              {t("Save")}
            </button>
            <button
              type="button"
              className="sync-text-action"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              {t("Cancel")}
            </button>
          </div>
          <p>
            {t(
              "Only the remote display name changes. The address and local folder stay the same."
            )}
          </p>
        </form>
      ) : null}
      {busy || status !== "active" || notice ? (
        <p className="synced-repository-feedback" role="status">
          {busy
            ? t("Working…")
            : status === "deleting"
              ? t("Deleting remote copy… Local files are kept.")
              : status === "deleted"
                ? t("Remote Space deleted. Local files are kept.")
                : notice}
        </p>
      ) : null}
      {error ? (
        <p className="synced-repository-feedback" role="alert">
          {error} {t("Use the Space menu to try again.")}
        </p>
      ) : null}
    </div>
  )
}
