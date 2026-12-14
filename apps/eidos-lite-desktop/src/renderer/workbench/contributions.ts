import type { TabDefinition } from "../workspace-tabs"
export type WorkbenchContribution = {
  tabs: Record<string, TabDefinition>
  commands: { key: string; title: string; shortcut?: string; run: () => void }[]
}
