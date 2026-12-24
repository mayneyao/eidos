import { useEffect, useMemo, useRef, useState } from "react"
import {
  Brain,
  Check,
  ImageIcon,
  RefreshCw,
  Star,
  Search,
  Type,
} from "lucide-react"
import type { PiModelCapabilities } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"

import { ProviderIcon } from "../provider-icon"

const favoriteKey = "eidos.pi.favoriteModels"
export const lastModelKey = "eidos.pi.lastModel"

function readFavorites(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(favoriteKey) ?? "[]")
    return Array.isArray(saved)
      ? saved.filter((m): m is string => typeof m === "string")
      : []
  } catch {
    return []
  }
}
export function modelLabel(id: string) {
  return id.slice(id.indexOf("/") + 1)
}

function compact(value: string) {
  return value.replace(/[-_.:]+/gu, "")
}

function searchModels(models: string[], query: string) {
  const input = query.normalize("NFKC").trim().toLowerCase()
  const terms = input
    .split(/[\s/]+/u)
    .filter(Boolean)
    .map(compact)
    .filter(Boolean)
  if (!terms.length) return models

  // Keep the provider boundary intact so "opencode-go" doesn't match
  // "opencode/google". Every term must match, in any order.
  function score(id: string) {
    const full = id.toLowerCase()
    if (full === input) return Number.POSITIVE_INFINITY
    const provider = compact(full.split("/")[0])
    const name = compact(modelLabel(full))
    let total = 0
    for (const term of terms) {
      if (name === term) total += 6
      else if (provider === term) total += 5
      else if (name.startsWith(term)) total += 4
      else if (provider.startsWith(term)) total += 3
      else if (name.includes(term)) total += 2
      else if (provider.includes(term)) total += 1
      else return 0
    }
    return total
  }
  return models
    .map((id) => ({ id, score: score(id) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.id)
}

export function AgentModelPicker({
  models,
  capabilities,
  model,
  onSelect,
  onRefresh,
  busy,
}: {
  models: string[]
  capabilities?: Record<string, PiModelCapabilities>
  model: string
  onSelect: (model: string) => void
  onRefresh: () => void
  busy: boolean
}) {
  const { t } = useEidosLiteI18n()
  const [favorites, setFavorites] = useState(readFavorites)
  const [onlyFavorites, setOnlyFavorites] = useState(() =>
    favorites.some((m) => models.includes(m))
  )
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(-1)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const allMatches = useMemo(() => searchModels(models, query), [models, query])
  const favoriteMatches = query.trim()
    ? allMatches.filter((id) => favorites.includes(id))
    : favorites.filter((id) => models.includes(id))
  const matches = onlyFavorites ? favoriteMatches : allMatches
  useEffect(() => {
    if (active < 0) {
      if (list.current) list.current.scrollTop = 0
      return
    }
    list.current?.children[active]?.scrollIntoView?.({ block: "nearest" })
  }, [active, onlyFavorites, query])
  function changeList(fav: boolean) {
    setOnlyFavorites(fav)
    setActive(-1)
    search.current?.focus()
  }
  function toggle(id: string) {
    const next = favorites.includes(id)
      ? favorites.filter((m) => m !== id)
      : [...favorites, id]
    localStorage.setItem(favoriteKey, JSON.stringify(next))
    setFavorites(next)
    setActive(-1)
  }
  return (
    <section className="pi-popover pi-models" aria-label={t("Choose model")}>
      <div>
        <Search size={14} />
        <input
          autoFocus
          spellCheck={false}
          ref={search}
          placeholder={t("Search models")}
          aria-label={t("Search models")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(-1)
          }}
          onKeyDown={(e) => {
            if (
              e.nativeEvent.isComposing ||
              e.keyCode === 229 ||
              !matches.length
            )
              return
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              const step = e.key === "ArrowDown" ? 1 : -1
              setActive(
                ((active < 0 && step < 0 ? 0 : active) +
                  step +
                  matches.length) %
                  matches.length
              )
            } else if (e.key === "Enter") {
              e.preventDefault()
              onSelect(matches[active] ?? matches[0])
            }
          }}
        />
        <button
          className="icon-button"
          aria-label={t("Refresh models")}
          title={t("Refresh models")}
          disabled={busy}
          onClick={onRefresh}
        >
          <RefreshCw />
        </button>
      </div>
      <div className="pi-model-lists">
        <button aria-pressed={onlyFavorites} onClick={() => changeList(true)}>
          {t("Favorites")}
          <small>{favoriteMatches.length}</small>
        </button>
        <button aria-pressed={!onlyFavorites} onClick={() => changeList(false)}>
          {t("All models")}
          <small>{allMatches.length}</small>
        </button>
      </div>
      <div
        className="pi-options"
        ref={list}
        key={onlyFavorites ? "favorites" : "all"}
      >
        {matches.map((id, i) => {
          const provider = id.split("/", 1)[0]
          const fav = favorites.includes(id)
          const capability = capabilities?.[id]
          const InputIcon = capability?.image ? ImageIcon : Type
          const inputLabel = capability?.image
            ? t("Text and image input")
            : t("Text input only")
          const label = fav ? t("Remove from favorites") : t("Add to favorites")
          return (
            <div className="pi-model-row" data-active={i === active} key={id}>
              <button
                title={id}
                aria-current={id === model}
                onClick={() => onSelect(id)}
              >
                <ProviderIcon provider={provider} />
                <span className="pi-model-name">{modelLabel(id)}</span>
                <small>{provider}</small>
                {capability && (
                  <span className="pi-model-capabilities">
                    {capability.reasoning && (
                      <span
                        role="img"
                        title={t("Supports reasoning")}
                        aria-label={t("Supports reasoning")}
                      >
                        <Brain aria-hidden="true" />
                      </span>
                    )}
                    <span role="img" title={inputLabel} aria-label={inputLabel}>
                      <InputIcon aria-hidden="true" />
                    </span>
                  </span>
                )}
                {model === id && <Check />}
              </button>
              <button
                className="icon-button"
                title={label}
                aria-label={label + " · " + id}
                aria-pressed={fav}
                onClick={() => toggle(id)}
              >
                <Star fill={fav ? "currentColor" : "none"} />
              </button>
            </div>
          )
        })}
        {!matches.length && !!models.length && (
          <p>
            {onlyFavorites && !query.trim()
              ? t("Star a model in All models to add it here.")
              : t("No matching models")}
          </p>
        )}
      </div>
      <button
        className="pi-manage-models"
        onClick={() => void window.eidosLite.openSettings("models")}
      >
        {t("Manage models")}
      </button>
    </section>
  )
}
