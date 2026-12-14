import type { PluginRpcResult } from "../../shared/plugins"
type Proposal = NonNullable<PluginRpcResult["agentDraft"]>
type Target = (text: string) => void
const targets = new Map<string, Set<Target>>()
const key = (space: string, session: string) => JSON.stringify([space, session])

// Only a visible, editable composer can consume a user-approved proposal.
export function registerDraftTarget(
  space: string,
  session: string,
  append: Target
) {
  const id = key(space, session)
  const set = targets.get(id) ?? new Set<Target>()
  set.add(append)
  targets.set(id, set)
  return () => {
    set.delete(append)
    if (!set.size) targets.delete(id)
  }
}

export function acceptDraft({ spaceId, sessionId, text }: Proposal) {
  const set = targets.get(key(spaceId, sessionId))
  if (set?.size !== 1) return false
  for (const append of set) append(text)
  return true
}
