import { webTools, type PiActivity } from "../../shared/agent/pi"

function domains(values: unknown[]) {
  const hosts = new Set<string>()
  for (const value of values.slice(0, 60)) {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value)) continue
    const url = URL.parse(value)
    if (url?.hostname) hosts.add(url.hostname)
    if (hosts.size === 6) break
  }
  return [...hosts]
}

export function webRequest(name: string, args: Record<string, unknown>) {
  const hosts = domains([
    args.url,
    ...(Array.isArray(args.urls) ? args.urls.slice(0, 60) : []),
  ])
  const queries = [
    args.claim,
    args.query,
    ...(Array.isArray(args.queries) ? args.queries.slice(0, 4) : []),
  ]
    .filter((s): s is string => typeof s === "string" && !!s.trim())
    .map((s) => s.slice(0, 180).replace(/\s+/g, " ").trim())
  const target =
    name === "fetch_content"
      ? (hosts[0] ?? "")
      : name === "source_check"
        ? (queries[0] ?? "")
        : queries.join(" · ").slice(0, 300) || hosts[0] || ""
  return { target, domains: hosts }
}

// Search results cite URLs in text. Only pass bounded host names to Activity.
export function webResponse(
  call: PiActivity,
  details: unknown,
  content: unknown
) {
  if (!webTools.has(call.name)) return {}
  const data =
    details && typeof details === "object"
      ? (details as Record<string, unknown>)
      : {}
  const count =
    call.name === "fetch_content" ? data.successful : data.totalResults
  const urls: unknown[] = Array.isArray(data.urls) ? data.urls.slice(0, 60) : []
  if (call.name !== "fetch_content" && Array.isArray(content)) {
    for (const part of content.slice(0, 4)) {
      if (typeof part?.text !== "string") continue
      const text: string = part.text.slice(0, 65536)
      for (const match of text.matchAll(
        /^Source:[^\r\n]*?\((https?:\/\/[^\s)]+)/gm
      )) {
        urls.push(match[1])
        if (urls.length >= 60) break
      }
    }
  }
  const hosts = domains(urls)
  return {
    ...(hosts.length ? { domains: hosts } : {}),
    ...(typeof count === "number" && Number.isSafeInteger(count) && count >= 0
      ? { webCount: count }
      : {}),
    ...(data.error || data.cancelled || data.successful === 0
      ? { status: "failed" as const }
      : {}),
  }
}
