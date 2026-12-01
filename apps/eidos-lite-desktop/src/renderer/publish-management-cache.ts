import type { PublishManagementData } from "../shared/contracts"

export interface PublishSnapshot {
  at: number
  data: PublishManagementData
  stale?: boolean
}
export const PUBLISH_CHANGED = "eidos:publish-management-changed"
export function invalidatePublishCache(origin: string, accountId: string) {
  const key = publishCacheKey(origin, accountId)
  const snapshot = readPublishCache(key, accountId)
  if (snapshot) storePublishCache(key, { ...snapshot, stale: true })
  window.dispatchEvent(new CustomEvent(PUBLISH_CHANGED, { detail: key }))
}
export function publishCacheKey(origin: string, accountId: string) {
  return (
    "eidos-lite:publish-management:v1:" + JSON.stringify([origin, accountId])
  )
}
export function readPublishCache(
  key: string | null,
  accountId: string | null
): PublishSnapshot | null {
  if (!key || !accountId) return null
  try {
    const value = JSON.parse(
      localStorage.getItem(key) ?? "null"
    ) as PublishSnapshot | null
    const data = value?.data
    return value &&
      Number.isFinite(value.at) &&
      data?.accountId === accountId &&
      Array.isArray(data.addresses) &&
      Array.isArray(data.publications) &&
      typeof data.limit === "number" &&
      (!data.trash || Array.isArray(data.trash.items))
      ? value
      : null
  } catch {
    return null
  }
}
export function storePublishCache(key: string, snapshot: PublishSnapshot) {
  try {
    localStorage.setItem(key, JSON.stringify(snapshot))
  } catch {
    /* Storage may be unavailable or full. */
  }
}
