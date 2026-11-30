import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Check, LoaderCircle, RefreshCw } from "lucide-react"
import {
  compactSpaceAge,
  compactSpaceIdentifier,
} from "./synced-repository-row"
import type {
  EidosSyncPreflightApproval,
  EidosSyncRepository,
} from "../shared/contracts"
import { useEidosLiteI18n } from "./i18n"

export type ExistingSpaceChoice =
  | EidosSyncPreflightApproval["existingRemote"]
  | null

export function ExistingSyncSpacePicker({
  choice,
  onChange,
  serverId,
  disabled,
}: {
  choice: ExistingSpaceChoice
  onChange(choice: ExistingSpaceChoice): void
  serverId?: string
  disabled: boolean
}) {
  const { t, locale } = useEidosLiteI18n()
  const labelId = useId()
  const listLabelId = useId()
  const [entries, setEntries] = useState<EidosSyncRepository[] | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const [now, setNow] = useState(Date.now)
  const revision = useRef(0)
  const loadedServerRef = useRef<string | undefined | null>(null)
  const choosing = choice !== undefined

  useEffect(() => {
    if (!choosing) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [choosing])

  useEffect(() => {
    if (!choosing) return
    const requestId = ++revision.current
    let active = true
    const current = () => active && revision.current === requestId
    if (loadedServerRef.current !== serverId) {
      setEntries(null)
    }
    setLoading(true)
    setError("")
    const request = serverId
      ? window.eidosLite.listCustomSyncRepositories(serverId)
      : window.eidosLite.listSyncRepositories()
    void request
      .then((list) => {
        if (!current()) return
        const filtered = list.repositories
          .filter(
            (entry) =>
              entry.encryption && (entry.status ?? "active") === "active"
          )
          .sort(
            (a, b) =>
              (b.updatedAtMs ?? b.createdAtMs ?? 0) -
              (a.updatedAtMs ?? a.createdAtMs ?? 0)
          )
        loadedServerRef.current = serverId
        setEntries(filtered)
      })
      .catch((cause) => {
        if (current()) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
      .finally(() => {
        if (current()) setLoading(false)
      })
    return () => {
      active = false
      revision.current += 1
    }
  }, [choosing, serverId, reload])

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of entries ?? []) {
      const key = entry.displayName.trim().toLocaleLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }, [entries])

  const moveFocus = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (!entries?.length) return
    let nextIndex = -1
    if (event.key === "ArrowDown") {
      nextIndex = (index + 1) % entries.length
    } else if (event.key === "ArrowUp") {
      nextIndex = (index - 1 + entries.length) % entries.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = entries.length - 1
    }
    if (nextIndex < 0) return
    event.preventDefault()
    const list = event.currentTarget.closest('[role="listbox"]')
    const options = list?.querySelectorAll<HTMLButtonElement>('[role="option"]')
    options?.[nextIndex]?.focus()
  }

  return (
    <section className="sync-destination" aria-labelledby={labelId}>
      <span id={labelId} className="sync-destination-label">
        {t("Remote Space")}
      </span>
      <div
        className="sync-segmented"
        role="radiogroup"
        aria-labelledby={labelId}
      >
        <button
          type="button"
          role="radio"
          aria-checked={!choosing}
          data-destination="new"
          disabled={disabled}
          onClick={() => onChange(undefined)}
        >
          {t("Create new")}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={choosing}
          data-destination="existing"
          disabled={disabled}
          onClick={() => {
            if (!choosing) onChange(null)
          }}
        >
          {t("Use existing")}
        </button>
      </div>
      {choosing ? (
        <div className="sync-existing-picker">
          <div className="sync-existing-header">
            <span id={listLabelId}>{t("Choose a remote Space")}</span>
            <button
              type="button"
              className="icon-button"
              aria-label={t("Refresh")}
              aria-busy={loading || undefined}
              disabled={disabled || loading}
              onClick={() => setReload((value) => value + 1)}
            >
              <RefreshCw
                className={loading ? "spin" : undefined}
                aria-hidden="true"
              />
            </button>
          </div>
          {error ? (
            <div className="sync-existing-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="sync-text-action"
                disabled={disabled || loading}
                onClick={() => setReload((value) => value + 1)}
              >
                {t("Try again")}
              </button>
            </div>
          ) : loading && entries === null ? (
            <p className="sync-existing-state" role="status">
              <LoaderCircle className="spin" aria-hidden="true" />
              {t("Loading your synced Spaces…")}
            </p>
          ) : !entries?.length ? (
            <p className="sync-existing-state">
              {t("No existing encrypted Spaces available.")}
            </p>
          ) : (
            <div
              className="sync-existing-list"
              role="listbox"
              aria-labelledby={listLabelId}
            >
              {entries.map((entry, index) => {
                const selected = choice?.remoteUrl === entry.remoteUrl
                const timestamp = entry.updatedAtMs ?? entry.createdAtMs
                const date = new Date(timestamp)
                const hasDate = Number.isFinite(date.getTime())
                const showSlug =
                  (duplicateNames.get(
                    entry.displayName.trim().toLocaleLowerCase()
                  ) ?? 0) > 1 &&
                  Boolean(entry.name) &&
                  entry.name !== entry.displayName
                return (
                  <button
                    key={entry.remoteUrl}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-remote-url={entry.remoteUrl}
                    className="sync-existing-option"
                    disabled={disabled}
                    onClick={() => {
                      if (entry.encryption) {
                        onChange({
                          remoteUrl: entry.remoteUrl,
                          uuid: entry.encryption.uuid,
                        })
                      }
                    }}
                    onKeyDown={(event) => moveFocus(event, index)}
                  >
                    <span className="sync-existing-check" aria-hidden="true">
                      {selected ? <Check /> : null}
                    </span>
                    <span className="sync-existing-option-body">
                      <span
                        className="sync-existing-name"
                        title={entry.displayName}
                      >
                        {entry.displayName}
                      </span>
                      {hasDate || showSlug ? (
                        <span className="sync-existing-meta">
                          {hasDate ? (
                            <time
                              dateTime={date.toISOString()}
                              title={date.toLocaleString(locale, {
                                dateStyle: "full",
                                timeStyle: "long",
                              })}
                            >
                              {t(
                                entry.updatedAtMs == null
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
                              className="sync-existing-slug"
                              title={entry.name}
                            >
                              · {compactSpaceIdentifier(entry.name)}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : null}
    </section>
  )
}
