import type { AgentSession } from "@earendil-works/pi-coding-agent"
import type { PiUsage } from "../../shared/agent/pi"

export function contextUsage(session: AgentSession): PiUsage {
  const usage = session.getContextUsage()
  return {
    tokens: usage?.tokens ?? null,
    contextWindow: usage?.contextWindow ?? 0,
    automatic: session.autoCompactionEnabled,
  }
}
