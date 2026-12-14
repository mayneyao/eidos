export type SessionGroups = Record<"pinned" | "archived", string[]>
export function readSessionGroups(spaceId: string): SessionGroups {
  const key = "eidos.pi.sessions." + spaceId
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}")
    const ids = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((id) => typeof id === "string") : []
    const archived = [...new Set(ids(saved.archived))]
    return {
      archived,
      pinned: ids(saved.pinned).filter((id) => !archived.includes(id)),
    }
  } catch {
    return { pinned: [], archived: [] }
  }
}
