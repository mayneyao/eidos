import {
  normalizeFileMetadataDirectory,
  SPACE_FILE_METADATA_PATH,
} from "../shared/file-metadata"

export type VersionDiffNavigationLocation =
  | {
      type: "version-diff"
      mode: "changes"
      path: string
      tableName?: string
    }
  | {
      type: "version-diff"
      mode: "history"
      path: string
      tableName?: string
      commitId: string
      commitParent: string | null
      comparisonParent: string | null
      commitParents?: string[]
    }

export interface RecordNavigationLocation {
  type: "record"
  path: string
  tableId: string
  rowId: string | null
  viewId?: string
  /** Transient folder scope of the Space-wide metadata catalog. */
  directory?: string
}

export type AgentLocation = {
  type: "agent"
  page?: "skills" | "extensions"
  sessionId?: string | null
  entryId?: string
}
export type NavigationLocation =
  | string
  | AgentLocation
  | VersionDiffNavigationLocation
  | RecordNavigationLocation
  | { type: "plugins"; pluginId?: string }
  | { type: "publish"; siteId?: string }
  | { type: "plugin-page"; key: string }
  | { type: "file"; path: string; openWith: "source" | "wysiwyg" | "preview" }
  | { type: "mobile-guide" }
  | { type: "whats-new"; lang?: "en" | "zh-CN" }
  | { type: "merge"; path: string; tableName?: string }
  | null

/** Keep the managed folder and inspected physical file aligned with local moves. */
export function remapFileMetadataLocation(
  location: NavigationLocation,
  source: string,
  destination: string | null
): NavigationLocation {
  if (
    typeof location !== "object" ||
    location?.type !== "record" ||
    location.path !== SPACE_FILE_METADATA_PATH
  )
    return location
  const affected = (value: string) =>
    value === source || value.startsWith(`${source}/`)
  const remap = (value: string) =>
    destination === null ? null : `${destination}${value.slice(source.length)}`
  const directory = location.directory ?? ""
  const nextDirectory =
    directory && affected(directory)
      ? (remap(directory) ?? source.split("/").slice(0, -1).join("/"))
      : directory
  let rowId =
    location.rowId && affected(location.rowId)
      ? remap(location.rowId)
      : location.rowId
  if (rowId && nextDirectory && !rowId.startsWith(`${nextDirectory}/`))
    rowId = null
  if (nextDirectory === directory && rowId === location.rowId) return location
  return { ...location, directory: nextDirectory, rowId }
}

export interface NavigationSnapshot {
  stackId: string
  index: number
  length: number
  location: NavigationLocation
}

interface NavigationState {
  namespace: "eidos-lite"
  stackId: string
  spaceId: string
  index: number
  previousHash?: string
}

const NAVIGATION_LENGTH_STORAGE_PREFIX = "eidos-lite:navigation-length:"
const navigationLengths = new Map<string, number>()
export const NAVIGATION_EVENT = "eidos-lite:navigation"

export function navigateCurrentWindow(
  location: NavigationLocation,
  replace = false
): void {
  const spaceId =
    navigationState(window.history.state)?.spaceId ??
    parseNavigationHash(window.location.hash)?.spaceId ??
    ""
  const current = readNavigationHistory(spaceId)
  if (replace) replaceNavigationLocation(current, spaceId, location)
  else pushNavigationLocation(current, spaceId, location)
  window.dispatchEvent(new Event(NAVIGATION_EVENT))
}

export function closeCurrentPage(): void {
  const spaceId = navigationState(window.history.state)?.spaceId ?? ""
  const current = readNavigationHistory(spaceId)
  if (canNavigateHistory(current, -1)) window.history.back()
  else navigateCurrentWindow(null, true)
}

export function closeRecordLocation(
  spaceId: string,
  location: RecordNavigationLocation
): void {
  const table = { ...location, rowId: null }
  const state = navigationState(window.history.state)
  if (state?.previousHash === navigationHash(spaceId, table) && state.index > 0)
    window.history.back()
  else navigateCurrentWindow(table, true)
}

function createStackId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function navigationState(value: unknown): NavigationState | null {
  if (!value || typeof value !== "object") return null
  const candidate = value as Partial<NavigationState>
  return candidate.namespace === "eidos-lite" &&
    typeof candidate.stackId === "string" &&
    typeof candidate.spaceId === "string" &&
    Number.isInteger(candidate.index) &&
    Number(candidate.index) >= 0
    ? (candidate as NavigationState)
    : null
}

function storedNavigationLength(stackId: string, minimum: number): number {
  const inMemory = navigationLengths.get(stackId) ?? minimum
  try {
    const value = Number.parseInt(
      window.sessionStorage.getItem(
        `${NAVIGATION_LENGTH_STORAGE_PREFIX}${stackId}`
      ) ?? "",
      10
    )
    return Number.isFinite(value)
      ? Math.max(minimum, inMemory, value)
      : Math.max(minimum, inMemory)
  } catch {
    return Math.max(minimum, inMemory)
  }
}

function storeNavigationLength(stackId: string, length: number): void {
  navigationLengths.set(stackId, length)
  try {
    window.sessionStorage.setItem(
      `${NAVIGATION_LENGTH_STORAGE_PREFIX}${stackId}`,
      String(length)
    )
  } catch {
    // Navigation still works when session storage is unavailable.
  }
}

export function navigationHash(
  spaceId: string,
  location: NavigationLocation
): string {
  const space = encodeURIComponent(spaceId)
  if (typeof location === "object" && location?.type === "agent") {
    const base = `#/spaces/${space}/sessions`
    if (location.page) return base + "/" + location.page
    if (location.sessionId === undefined) return base
    return location.sessionId === null
      ? base + "/new"
      : base +
          "/" +
          encodeURIComponent(location.sessionId) +
          (location.entryId
            ? "/messages/" + encodeURIComponent(location.entryId)
            : "")
  }
  if (typeof location === "object" && location?.type === "publish")
    return (
      `#/spaces/${space}/publish` +
      (location.siteId ? "/sites/" + encodeURIComponent(location.siteId) : "")
    )
  if (typeof location === "object" && location?.type === "plugins") {
    return location.pluginId
      ? `#/spaces/${space}/plugins/${encodeURIComponent(location.pluginId)}`
      : `#/spaces/${space}/plugins`
  }
  if (typeof location === "object" && location?.type === "plugin-page") {
    const [pluginId, viewId] = location.key.split("/")
    return `#/spaces/${space}/pages/${encodeURIComponent(pluginId!)}/${encodeURIComponent(viewId!)}`
  }
  if (location === null) return spaceId ? `#/spaces/${space}` : "#/"
  if (typeof location === "string") {
    return `#/spaces/${space}/files/${encodeURIComponent(location)}`
  }
  if (location.type === "mobile-guide") return `#/spaces/${space}/mobile`
  if (location.type === "whats-new")
    return `#/whats-new${location.lang ? `?lang=${location.lang}` : ""}`
  if (location.type === "file")
    return `#/spaces/${space}/files/${encodeURIComponent(location.path)}?openWith=${location.openWith}`
  if (location.type === "merge")
    return `#/spaces/${space}/merge/files/${encodeURIComponent(location.path)}${location.tableName ? `?table=${encodeURIComponent(location.tableName)}` : ""}`
  if (location.type === "record") {
    const base = `#/spaces/${space}/files/${encodeURIComponent(location.path)}/tables/${encodeURIComponent(location.tableId)}`
    const params = new URLSearchParams()
    if (location.viewId) params.set("view", location.viewId)
    if (location.directory) params.set("folder", location.directory)
    const query = params.toString()
    return `${base}${location.rowId !== null ? `/records/${encodeURIComponent(location.rowId)}` : ""}${query ? `?${query}` : ""}`
  }
  const route =
    location.mode === "changes"
      ? `#/spaces/${space}/changes/${encodeURIComponent(location.path)}`
      : `#/spaces/${space}/history/${encodeURIComponent(location.commitId)}/files/${encodeURIComponent(location.path)}`
  const params = new URLSearchParams()
  if (location.tableName) params.set("table", location.tableName)
  if (location.mode === "history") {
    if (location.commitParent) params.set("parent", location.commitParent)
    if (location.comparisonParent) {
      params.set("base", location.comparisonParent)
    }
    for (const parent of location.commitParents ?? []) {
      params.append("mergeParent", parent)
    }
  }
  const query = params.toString()
  return query ? `${route}?${query}` : route
}

export function parseNavigationHash(
  hash: string
): { spaceId: string; location: NavigationLocation } | null {
  const [pathname, query = ""] = hash.split("?")
  const params = new URLSearchParams(query)
  if (pathname === "#/" || pathname === "#" || pathname === "")
    return { spaceId: "", location: null }
  if (pathname === "#/whats-new") {
    const lang = params.get("lang")
    return {
      spaceId: "",
      location: {
        type: "whats-new",
        ...(lang === "en" || lang === "zh-CN" ? { lang } : {}),
      },
    }
  }
  try {
    const match = pathname.match(/^#\/spaces\/([^/]+)(?:\/(.*))?$/)
    if (match) {
      const spaceId = decodeURIComponent(match[1])
      if (!match[2]) return { spaceId, location: null }
      if (match[2] === "publish")
        return { spaceId, location: { type: "publish" } }
      if (match[2] === "mobile")
        return { spaceId, location: { type: "mobile-guide" } }
      const parts = match[2].split("/").map(decodeURIComponent)
      if (parts[0] === "sessions") {
        if (
          parts.length === 2 &&
          (parts[1] === "skills" || parts[1] === "extensions")
        )
          return { spaceId, location: { type: "agent", page: parts[1] } }
        if (parts.length === 1) return { spaceId, location: { type: "agent" } }
        if (
          parts.length === 4 &&
          parts[1] &&
          parts[1] !== "new" &&
          parts[2] === "messages" &&
          parts[3]
        )
          return {
            spaceId,
            location: { type: "agent", sessionId: parts[1], entryId: parts[3] },
          }
        if (parts.length !== 2 || !parts[1]) return null
        return {
          spaceId,
          location: {
            type: "agent",
            sessionId: parts[1] === "new" ? null : parts[1],
          },
        }
      }
      if (
        parts.length === 3 &&
        parts[0] === "publish" &&
        parts[1] === "sites" &&
        parts[2]
      )
        return { spaceId, location: { type: "publish", siteId: parts[2] } }
      if (parts[0] === "plugins") {
        return {
          spaceId,
          location: parts[1]
            ? { type: "plugins", pluginId: parts[1] }
            : { type: "plugins" },
        }
      }
      if (
        parts[0] === "pages" &&
        parts.length === 3 &&
        /^[a-z][a-z0-9.-]*$/.test(parts[1]!) &&
        /^[a-z][a-z0-9-]*$/.test(parts[2]!)
      ) {
        return {
          spaceId,
          location: { type: "plugin-page", key: `${parts[1]}/${parts[2]}` },
        }
      }
      if (parts[0] === "files" && parts[1]) {
        if (parts.length === 2) {
          const openWith = params.get("openWith")
          return {
            spaceId,
            location:
              openWith === "source" ||
              openWith === "wysiwyg" ||
              openWith === "preview"
                ? { type: "file", path: parts[1], openWith }
                : parts[1],
          }
        }
        if (
          parts[2] === "tables" &&
          parts[3] &&
          (parts.length === 4 ||
            (parts.length === 6 && parts[4] === "records" && parts[5]))
        ) {
          const viewId = params.get("view")
          return {
            spaceId,
            location: {
              type: "record",
              path: parts[1],
              tableId: parts[3],
              rowId: parts[5] ?? null,
              ...(viewId ? { viewId } : {}),
              ...(params.get("folder")
                ? {
                    directory: normalizeFileMetadataDirectory(
                      params.get("folder")!
                    ),
                  }
                : {}),
            },
          }
        }
      }
      if (parts[0] === "changes" && parts.length === 2 && parts[1])
        return {
          spaceId,
          location: {
            type: "version-diff",
            mode: "changes",
            path: parts[1],
            ...(params.get("table") ? { tableName: params.get("table")! } : {}),
          },
        }
      if (
        parts[0] === "history" &&
        parts[1] &&
        parts[2] === "files" &&
        parts[3] &&
        parts.length === 4
      )
        return {
          spaceId,
          location: {
            type: "version-diff",
            mode: "history",
            path: parts[3],
            commitId: parts[1],
            commitParent: params.get("parent"),
            comparisonParent: params.get("base"),
            ...(params.getAll("mergeParent").length
              ? { commitParents: params.getAll("mergeParent") }
              : {}),
            ...(params.get("table") ? { tableName: params.get("table")! } : {}),
          },
        }
      if (parts[0] === "merge" && parts[1] === "files" && parts.length === 3)
        return {
          spaceId,
          location: {
            type: "merge",
            path: parts[2],
            ...(params.get("table") ? { tableName: params.get("table")! } : {}),
          },
        }
      return null
    }
  } catch {
    return null
  }
  const diffMatch = hash.match(
    /^#\/space\/([^/]+)\/diff\/(changes|history)\/([^?]+)(?:\?(.*))?$/
  )
  try {
    const recordMatch = hash.match(/^#\/space\/([^/]+)\/record\/([^?]+)\?(.*)$/)
    if (recordMatch) {
      const params = new URLSearchParams(recordMatch[3])
      const tableId = params.get("table")
      if (!tableId) return null
      return {
        spaceId: decodeURIComponent(recordMatch[1]),
        location: {
          type: "record",
          path: decodeURIComponent(recordMatch[2]),
          tableId,
          rowId: params.get("row"),
        },
      }
    }
    if (diffMatch) {
      const spaceId = decodeURIComponent(diffMatch[1])
      const mode = diffMatch[2] as "changes" | "history"
      const path = decodeURIComponent(diffMatch[3])
      const params = new URLSearchParams(diffMatch[4] ?? "")
      const tableName = params.get("table") || undefined
      if (mode === "changes") {
        return {
          spaceId,
          location: {
            type: "version-diff",
            mode,
            path,
            ...(tableName ? { tableName } : {}),
          },
        }
      }
      const commitId = params.get("commit")
      if (!commitId) return null
      const commitParents = params.getAll("mergeParent")
      return {
        spaceId,
        location: {
          type: "version-diff",
          mode,
          path,
          ...(tableName ? { tableName } : {}),
          commitId,
          commitParent: params.get("parent"),
          comparisonParent: params.get("compare"),
          ...(commitParents.length ? { commitParents } : {}),
        },
      }
    }

    const fileMatch = hash.match(/^#\/space\/([^/]+)(?:\/file\/(.+))?$/)
    if (!fileMatch) return null
    return {
      spaceId: decodeURIComponent(fileMatch[1]),
      location: fileMatch[2] ? decodeURIComponent(fileMatch[2]) : null,
    }
  } catch {
    return null
  }
}

export function isVersionDiffNavigationLocation(
  location: NavigationLocation
): location is VersionDiffNavigationLocation {
  return typeof location === "object" && location?.type === "version-diff"
}

export function initializeNavigationHistory(
  spaceId: string
): NavigationSnapshot {
  const state = navigationState(window.history.state)
  const route = parseNavigationHash(window.location.hash)
  if (
    state?.spaceId === spaceId &&
    (route?.spaceId === spaceId ||
      (route?.location &&
        typeof route.location === "object" &&
        route.location.type === "whats-new"))
  ) {
    const length = storedNavigationLength(state.stackId, state.index + 1)
    window.history.replaceState(
      state,
      "",
      navigationHash(spaceId, route.location)
    )
    return {
      stackId: state.stackId,
      index: state.index,
      length,
      location: route.location,
    }
  }

  const stackId = createStackId()
  const location =
    route?.spaceId === spaceId ||
    (route?.location &&
      typeof route.location === "object" &&
      route.location.type === "whats-new")
      ? route.location
      : null
  const nextState: NavigationState = {
    namespace: "eidos-lite",
    stackId,
    spaceId,
    index: 0,
  }
  window.history.replaceState(nextState, "", navigationHash(spaceId, location))
  storeNavigationLength(stackId, 1)
  return { stackId, index: 0, length: 1, location }
}

export function readNavigationHistory(spaceId: string): NavigationSnapshot {
  const state = navigationState(window.history.state)
  const route = parseNavigationHash(window.location.hash)
  if (
    !state ||
    state.spaceId !== spaceId ||
    !route ||
    (route.spaceId !== spaceId &&
      !(
        typeof route.location === "object" &&
        route.location?.type === "whats-new"
      ))
  ) {
    return initializeNavigationHistory(spaceId)
  }
  const length = storedNavigationLength(state.stackId, state.index + 1)
  window.history.replaceState(
    state,
    "",
    navigationHash(spaceId, route.location)
  )
  return {
    stackId: state.stackId,
    index: state.index,
    length,
    location: route.location,
  }
}

export function pushNavigationLocation(
  snapshot: NavigationSnapshot,
  spaceId: string,
  location: NavigationLocation
): NavigationSnapshot {
  if (
    navigationHash(spaceId, snapshot.location) ===
    navigationHash(spaceId, location)
  ) {
    return snapshot
  }
  const index = snapshot.index + 1
  const length = index + 1
  const state: NavigationState = {
    namespace: "eidos-lite",
    stackId: snapshot.stackId,
    spaceId,
    index,
    previousHash: navigationHash(spaceId, snapshot.location),
  }
  window.history.pushState(state, "", navigationHash(spaceId, location))
  storeNavigationLength(snapshot.stackId, length)
  return { stackId: snapshot.stackId, index, length, location }
}

export function replaceNavigationLocation(
  snapshot: NavigationSnapshot,
  spaceId: string,
  location: NavigationLocation
): NavigationSnapshot {
  const state: NavigationState = {
    namespace: "eidos-lite",
    stackId: snapshot.stackId,
    spaceId,
    index: snapshot.index,
    previousHash: navigationState(window.history.state)?.previousHash,
  }
  window.history.replaceState(state, "", navigationHash(spaceId, location))
  return { ...snapshot, location }
}

export function canNavigateHistory(
  snapshot: NavigationSnapshot | null,
  offset: -1 | 1
): boolean {
  if (!snapshot) return false
  const index = snapshot.index + offset
  return index >= 0 && index < snapshot.length
}

export function pathMatchesPrefix(
  relativePath: NavigationLocation,
  sourcePath: string
): relativePath is string {
  return (
    typeof relativePath === "string" &&
    (relativePath === sourcePath || relativePath.startsWith(`${sourcePath}/`))
  )
}
