import { ProviderIcon } from "../provider-icon"
import { useState } from "react"
import { ChevronLeft, ChevronRight, Search } from "lucide-react"
import type {
  ProviderAction,
  ProviderOption,
  ProviderSummary,
} from "../../../shared/agent/providers"
import { useEidosLiteI18n } from "../../i18n"

type Choice = { provider: string; name: string; method: "login" | "key" }

export function ProviderSetup({
  catalog,
  items,
  busy,
  run,
  reset,
}: {
  catalog: ProviderOption[]
  items: ProviderSummary[]
  busy: boolean
  run: (action: ProviderAction) => Promise<void>
  reset: () => void
}) {
  const { t } = useEidosLiteI18n()
  const [query, setQuery] = useState("")
  const [choice, choose] = useState<Choice>()
  const custom = t("OpenAI-compatible")
  if (choice) {
    const { provider, name, method } = choice
    const local = items.some((item) => item.id === provider && item.local)
    return (
      <div className="settings-group model-setup">
        <div className="settings-row">
          <button
            className="icon-button"
            aria-label={t("Back")}
            disabled={busy}
            onClick={() => {
              reset()
              choose(undefined)
            }}
          >
            <ChevronLeft size={15} />
          </button>
          <ProviderIcon provider={provider} />
          <div className="settings-row-copy">
            <strong>{name}</strong>
            {local && (
              <small>{t("This will replace the saved credential.")}</small>
            )}
          </div>
          {method === "login" && (
            <button
              className="settings-button settings-button-primary"
              disabled={busy}
              onClick={() => void run({ type: "login", provider })}
            >
              {local ? t("Sign in again") : t("Sign in")}
            </button>
          )}
        </div>
        {method === "key" && (
          <form
            className="model-key-form"
            onSubmit={(e) => {
              e.preventDefault()
              const values = new FormData(e.currentTarget)
              const key = String(values.get("key") ?? "")
              void run(
                provider === "custom"
                  ? {
                      type: "custom",
                      key,
                      model:
                        String(values.get("model") ?? "").trim() || undefined,
                      baseUrl: String(values.get("url")),
                    }
                  : { type: "save", provider, key }
              )
            }}
          >
            {provider === "custom" && (
              <>
                <label>
                  {t("Base URL")}
                  <input
                    type="url"
                    name="url"
                    required
                    placeholder="https://example.com/v1"
                    autoComplete="off"
                    disabled={!!busy}
                  />
                </label>
              </>
            )}
            <label>
              {t("API key")}
              <input
                key={provider}
                name="key"
                type="password"
                autoComplete="new-password"
                required
                disabled={!!busy}
                spellCheck={false}
              />
            </label>
            {provider === "custom" && (
              <label>
                {t("Model ID")}
                <input
                  name="model"
                  placeholder={t("Leave blank to discover models")}
                  disabled={busy}
                  autoComplete="off"
                />
              </label>
            )}
            <div className="model-form-footer">
              <small>
                {t(
                  "Keys are stored in auth.json on this computer and shared across Spaces."
                )}
              </small>
              <button
                type="submit"
                disabled={!!busy}
                className="settings-button settings-button-primary"
              >
                {busy && provider === "custom"
                  ? t("Loading…")
                  : local
                    ? t("Replace key")
                    : t("Save")}
              </button>
            </div>
          </form>
        )}
      </div>
    )
  }
  const search = query.trim().toLowerCase()
  const filtered = catalog.filter((p) =>
    (p.name + " " + p.id).toLowerCase().includes(search)
  )
  const groups: { label: string; options: Choice[] }[] = [
    {
      label: t("Sign in with an account"),
      options: filtered
        .filter((p) => p.login)
        .map((p) => ({ provider: p.id, name: p.name, method: "login" })),
    },
    {
      label: t("API key"),
      options: filtered
        .filter((p) => p.apiKey)
        .map((p) => ({ provider: p.id, name: p.name, method: "key" })),
    },
  ]
  const showCustom = (custom + " openai custom").toLowerCase().includes(search)
  return (
    <div className="settings-group model-setup">
      <label className="provider-search">
        <Search size={14} />
        <input
          type="search"
          placeholder={t("Search providers")}
          aria-label={t("Search providers")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="provider-options" key={query}>
        {groups.map(
          ({ label, options }) =>
            options.length > 0 && (
              <div role="group" key={label} aria-label={label}>
                <h4>{label}</h4>
                {options.map((option) => (
                  <button
                    key={option.provider}
                    disabled={busy}
                    className="provider-choice"
                    data-provider={option.provider}
                    data-method={option.method}
                    onClick={() => {
                      reset()
                      choose(option)
                    }}
                  >
                    <ProviderIcon provider={option.provider} />
                    {option.name}
                    <ChevronRight size={14} />
                  </button>
                ))}
              </div>
            )
        )}
        {showCustom && (
          <button
            className="provider-choice"
            disabled={busy}
            onClick={() => {
              reset()
              choose({ provider: "custom", name: custom, method: "key" })
            }}
          >
            <ProviderIcon provider="custom" />
            {custom}
            <ChevronRight size={14} />
          </button>
        )}
        {!showCustom && groups.every((g) => !g.options.length) && (
          <p>{t("No matching providers")}</p>
        )}
      </div>
    </div>
  )
}
