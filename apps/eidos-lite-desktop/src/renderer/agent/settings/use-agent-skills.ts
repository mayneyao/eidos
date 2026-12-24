import { useEffect, useReducer, useState } from "react"
import {
  builtinCommands,
  type SkillInfo,
} from "../../../shared/agent/agent-skills"
import { useEidosLiteI18n } from "../../i18n"

export function useAgentSkills(includeSource = false) {
  const { t } = useEidosLiteI18n()
  const [list, setList] = useState<SkillInfo[]>()
  const [failure, setFailure] = useState("")
  const [generation, reload] = useReducer((value: number) => value + 1, 0)
  useEffect(() => {
    let revision = 0
    function refresh() {
      const id = ++revision
      window.eidosLite.piSkills?.(undefined, includeSource).then(
        (items) => {
          if (id === revision) {
            setList(items)
            setFailure("")
          }
        },
        (error) => {
          if (id === revision) setFailure(String(error))
        }
      )
    }
    const off = window.eidosLite.onPiSkillsChanged?.(refresh)
    window.addEventListener("focus", refresh)
    refresh()
    return () => {
      revision++
      off?.()
      window.removeEventListener("focus", refresh)
    }
  }, [includeSource, generation])
  const items =
    list ??
    builtinCommands.map((name) => ({ name, enabled: true, description: "" }))
  const skills: SkillInfo[] = items.map((item) => ({
    ...item,
    description:
      item.name === "pite:skill-creator"
        ? t("Create a reusable skill")
        : item.name === "pite:plugin"
          ? t("Create an Eidos plugin")
          : item.name === "pite:eidos"
            ? t("Work with Eidos tables, views and formulas")
            : item.name === "pite:xmeta"
              ? t("Work with file metadata using xmeta")
              : item.description,
  }))
  return { skills, loading: !list && !failure, failure, setList, reload }
}
