import { useState } from "react"
import type { EidosLitePreferences } from "../../../shared/contracts"
import type { EidosLiteBuiltInPlugins } from "../../../shared/built-in-plugins"
import { useEidosLiteI18n } from "../../i18n"
import { AgentSkillsPage } from "./agent-skills"
import { AgentExtensionsPage } from "./agent-extensions"

export function AgentPluginDetails({
  plugins,
  agentFirst,
  background = "tasks",
  spaceId,
  readOnly,
  onNewSkill,
}: {
  plugins: EidosLiteBuiltInPlugins
  agentFirst: boolean
  background?: EidosLitePreferences["agentBackground"]
  spaceId?: string
  readOnly?: boolean
  onNewSkill?: (name?: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [manage, setManage] = useState<"skills" | "extensions">()
  if (manage === "extensions" && plugins.agent)
    return <AgentExtensionsPage onBack={() => setManage(undefined)} />
  if (manage === "skills" && plugins.agent)
    return (
      <AgentSkillsPage
        spaceId={spaceId}
        readOnly={readOnly}
        onNewSkill={onNewSkill}
        onBack={() => setManage(undefined)}
      />
    )
  async function update(patch: Partial<EidosLitePreferences>) {
    setSaving(true)
    setError("")
    try {
      await window.eidosLite.updatePreferences(patch)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="settings-group">
      <div className="settings-row" data-built-in-plugin="agent">
        <div className="settings-row-copy">
          <strong>{t("Agent")}</strong>
          <small>
            {t(
              "Enabled by default. Turning off Agent stops running tasks and keeps saved conversations."
            )}
          </small>
        </div>
        <button
          type="button"
          role="switch"
          className="settings-switch"
          aria-label={t("Agent")}
          aria-checked={plugins.agent}
          disabled={saving}
          onClick={() =>
            void update({
              builtInPlugins: { ...plugins, agent: !plugins.agent },
            })
          }
        >
          <span />
        </button>
      </div>
      {plugins.agent && (
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>{t("Agent first")}</strong>
            <small>
              {t(
                "Put Sessions first in the sidebar and open it by default in every Space."
              )}
            </small>
          </div>
          <button
            type="button"
            role="switch"
            className="settings-switch"
            aria-label={t("Agent first")}
            aria-checked={agentFirst}
            disabled={saving}
            onClick={() => void update({ agentFirst: !agentFirst })}
          >
            <span />
          </button>
        </div>
      )}
      {plugins.agent && (
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>{t("Run in background")}</strong>
            <small>
              {t(
                "Keep this Space open after closing its window so Agent tasks can continue."
              )}
            </small>
          </div>
          <select
            className="settings-select"
            aria-label={t("Run in background")}
            value={background}
            disabled={saving}
            onChange={(event) =>
              void update({
                agentBackground: event.target
                  .value as EidosLitePreferences["agentBackground"],
              })
            }
          >
            <option value="never">{t("Never")}</option>
            <option value="tasks">{t("While tasks are active")}</option>
            <option value="always">{t("Always")}</option>
          </select>
        </div>
      )}
      {plugins.agent && (
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>{t("Skills")}</strong>
            <small>
              {t(
                "Type / in any chat to use a skill with the current permissions."
              )}
            </small>
          </div>
          <button
            className="settings-button"
            onClick={() => setManage("skills")}
          >
            {t("Manage skills")}
          </button>
        </div>
      )}
      {plugins.agent && (
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>{t("Pi extensions")}</strong>
            <small>
              {t("Add tools and commands to Full access chats across Spaces.")}
            </small>
          </div>
          <button
            className="settings-button"
            onClick={() => setManage("extensions")}
          >
            {t("Manage extensions")}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
