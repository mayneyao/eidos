import { Bot, MessagesSquare } from "lucide-react"
import type { WorkbenchContribution } from "../workbench/contributions"
import type { useEidosLiteI18n } from "../i18n"
import type { TabContribution } from "../workspace-tabs"
export const agentTabs: TabContribution = {
  kinds: ["side-chat", "session", "tasks"],
  scopePrefix: "chat:",
}
export function agentContributions({
  t,
  enabled,
  sessionMode,
  showTasks,
  newSession,
  showSessions,
  showSideChat,
  shortcut,
}: {
  t: ReturnType<typeof useEidosLiteI18n>["t"]
  enabled: boolean
  sessionMode: boolean
  showTasks: boolean
  newSession: () => void
  showSessions: () => void
  showSideChat: () => void
  shortcut: string
}): WorkbenchContribution {
  if (!enabled) return { tabs: {}, commands: [] }
  return {
    tabs: {
      "side-chat": {
        title: t("Side chat"),
        icon: MessagesSquare,
        activate: showSideChat,
      },
      ...(showTasks
        ? { tasks: { title: t("Subagents"), icon: Bot, menu: false } }
        : {}),
      session: { title: t("Sessions"), icon: MessagesSquare, menu: false },
    },
    commands: [
      ...(sessionMode
        ? [
            {
              key: "host/new-session",
              title: t("New session"),
              shortcut,
              run: newSession,
            },
          ]
        : []),
      { key: "host/sessions", title: t("Sessions"), run: showSessions },
    ],
  }
}
