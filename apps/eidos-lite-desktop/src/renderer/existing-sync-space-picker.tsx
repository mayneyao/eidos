import { useEffect, useId, useState } from "react"
import { compactSpaceAge } from "./synced-repository-row"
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
  const { t } = useEidosLiteI18n()
  const id = useId()
  const [entries, setEntries] = useState<EidosSyncRepository[]>([])
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const choosing = choice !== undefined
  useEffect(() => {
    if (!choosing) return
    let active = true
    setLoading(true)
    setEntries([])
    setError("")
    const request = serverId
      ? window.eidosLite.listCustomSyncRepositories(serverId)
      : window.eidosLite.listSyncRepositories()
    void request
      .then((list) => {
        if (active)
          setEntries(
            list.repositories.filter(
              (entry) =>
                entry.encryption && (entry.status ?? "active") === "active"
            )
          )
      })
      .catch((cause) => {
        if (active) setError(String(cause))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [choosing, serverId])
  if (!choosing)
    return (
      <button
        type="button"
        className="sync-text-action"
        disabled={disabled}
        onClick={() => onChange(null)}
      >
        {t("Connect to existing Space")}
      </button>
    )
  return (
    <div>
      <section className="sync-provider-options">
        <label htmlFor={id}>{t("Remote Space")}</label>
        <select
          id={id}
          disabled={disabled || loading}
          value={choice?.remoteUrl ?? ""}
          onChange={(event) => {
            const entry = entries.find(
              (entry) => entry.remoteUrl === event.target.value
            )
            if (entry?.encryption)
              onChange({
                remoteUrl: entry.remoteUrl,
                uuid: entry.encryption.uuid,
              })
          }}
        >
          <option value="" disabled>
            {t(
              loading ? "Loading your synced Spaces…" : "Choose a remote Space"
            )}
          </option>
          {entries.map((entry) => (
            <option key={entry.remoteUrl} value={entry.remoteUrl}>
              {entry.displayName} ·{" "}
              {t(
                entry.updatedAtMs == null ? "Created {date}" : "Updated {date}",
                {
                  date: compactSpaceAge(
                    Date.now() - (entry.updatedAtMs ?? entry.createdAtMs)
                  ),
                }
              )}{" "}
              · {entry.name}
            </option>
          ))}
        </select>
      </section>
      {error ? (
        <p role="alert">{error}</p>
      ) : !loading && !entries.length ? (
        <p>{t("No existing encrypted Spaces available.")}</p>
      ) : null}
      <button
        type="button"
        className="sync-text-action"
        disabled={disabled}
        onClick={() => onChange(undefined)}
      >
        {t("Create a new remote Space instead")}
      </button>
    </div>
  )
}
