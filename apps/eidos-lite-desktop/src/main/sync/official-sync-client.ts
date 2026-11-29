import type { EidosLiteServiceEnvironment } from "../../shared/service-environment"
import type { EidosSyncEncryption } from "../../shared/contracts"
import { isOfficialRemoteUrl } from "../graft/graft-client"
import { normalizeCloudSpaceDisplayName } from "./cloud-space-name"
import {
  managementCapabilities,
  repositoryStatus,
  repositoryUpdate,
} from "./repository-management"
import type {
  EidosSyncRepositoryManagement,
  EidosSyncRepositoryStatus,
} from "../../shared/contracts"

export function syncEncryption(
  value: unknown
): EidosSyncEncryption | undefined {
  if (value === null || value === undefined) return undefined
  const encryption = object(value)
  if (
    encryption.profile !== "encrypted-remote-v1" ||
    encryption.version !== 1 ||
    encryption.suite !== 1 ||
    typeof encryption.uuid !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      encryption.uuid
    )
  )
    throw new OfficialSyncError(
      "Unsupported encrypted Sync identity",
      "invalid-response"
    )
  return {
    profile: "encrypted-remote-v1",
    version: 1,
    suite: 1,
    uuid: encryption.uuid,
  }
}

const REQUEST_TIMEOUT_MS = 30_000
const REPOSITORY_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/

export interface OfficialSyncRepository {
  status?: EidosSyncRepositoryStatus
  encryption?: EidosSyncEncryption
  name: string
  displayName: string
  createdAtMs: number
  updatedAtMs?: number
  remoteUrl: string
}

export interface OfficialSyncRepositoryList {
  management?: EidosSyncRepositoryManagement
  namespace: string
  repositories: OfficialSyncRepository[]
}

export interface OfficialSyncProvisionResult {
  encryption?: EidosSyncEncryption
  created: boolean
  namespace: string
  repository: string
  remoteUrl: string
}

export interface OfficialSyncUsage {
  usedBytes: number
  reservedBytes: number
  quotaBytes: number
  remainingBytes: number
}

export class OfficialSyncError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
    readonly retryAfterMs?: number
  ) {
    super(message)
    this.name = "OfficialSyncError"
  }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new OfficialSyncError(
      "Eidos Sync returned invalid JSON.",
      "invalid-response"
    )
  }
  return value as Record<string, unknown>
}

function safeNonNegativeInteger(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : null
}

function requestError(
  status: number,
  retryAfterMs?: number
): OfficialSyncError {
  switch (status) {
    case 401:
      return new OfficialSyncError(
        "Your Eidos Sync session expired. Sign in again.",
        "authentication-required",
        status
      )
    case 403:
      return new OfficialSyncError(
        "This account or device cannot access Eidos Sync.",
        "access-denied",
        status
      )
    case 404:
      return new OfficialSyncError(
        "The requested Hosted Space was not found.",
        "remote-not-found",
        status
      )
    case 409:
      return new OfficialSyncError(
        "The Eidos Sync repository changed concurrently.",
        "remote-conflict",
        status
      )
    case 426:
      return new OfficialSyncError(
        "Eidos Sync requires a newer Eidos Lite or Graft version.",
        "protocol-version-mismatch",
        status
      )
    case 413:
      return new OfficialSyncError(
        "The Eidos Sync storage quota was exceeded.",
        "quota-exceeded",
        status
      )
    case 429:
      return new OfficialSyncError(
        "Eidos Sync asked this device to retry later.",
        "rate-limited",
        status,
        retryAfterMs
      )
    case 500:
      return new OfficialSyncError(
        "Eidos Sync could not persist the Remote update.",
        "remote-persistence-failed",
        status
      )
    case 502:
    case 503:
    case 504:
      return new OfficialSyncError(
        "Eidos Sync is temporarily unavailable.",
        "service-unavailable",
        status
      )
    default:
      return new OfficialSyncError(
        `Eidos Sync request failed with HTTP ${status}.`,
        "request-failed",
        status
      )
  }
}

const DISCOVERY_CACHE_TTL_MS = 5 * 60_000

export class OfficialSyncClient {
  private management = { rename: false, delete: false }
  private discoveredUntil = 0
  private pendingDiscover: Promise<void> | null = null
  constructor(
    private readonly environment: EidosLiteServiceEnvironment,
    private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch,
    private readonly now: () => number = Date.now
  ) {}

  async discover(forceRefresh = false): Promise<void> {
    if (!forceRefresh && this.now() < this.discoveredUntil) {
      return
    }
    if (!forceRefresh && this.pendingDiscover !== null) {
      return await this.pendingDiscover
    }
    const run = (async () => {
      const value = object(await this.requestJson("/.well-known/graft"))
      const management = managementCapabilities(
        value.management,
        this.environment.syncRemoteOrigin
      )
      if (
        value.service !== "eidos-graft-remote" ||
        value.protocol !== "graft-remote" ||
        value.version !== 1 ||
        value.remote_url_template !==
          `${this.environment.syncRemoteOrigin}/{namespace}/{repository}` ||
        object(value.authentication).scheme !== "bearer" ||
        object(value.authentication).authority !==
          this.environment.accountOrigin
      ) {
        throw new OfficialSyncError(
          "Eidos Sync returned untrusted discovery metadata.",
          "invalid-discovery"
        )
      }
      this.management = management
      this.discoveredUntil = this.now() + DISCOVERY_CACHE_TTL_MS
    })()
    this.pendingDiscover = run
    try {
      await run
    } finally {
      if (this.pendingDiscover === run) {
        this.pendingDiscover = null
      }
    }
  }

  async listRepositories(token: string): Promise<OfficialSyncRepositoryList> {
    const value = object(
      await this.requestJson("/api/graft/repositories", {}, token)
    )
    if (
      typeof value.namespace !== "string" ||
      !Array.isArray(value.repositories)
    ) {
      throw new OfficialSyncError(
        "Eidos Sync returned an invalid repository list.",
        "invalid-response"
      )
    }
    const repositories = value.repositories.map((entry) => {
      const repository = object(entry)
      const displayName =
        repository.display_name === undefined
          ? repository.name
          : normalizeCloudSpaceDisplayName(repository.display_name)
      if (
        typeof repository.name !== "string" ||
        typeof displayName !== "string" ||
        typeof repository.created_at !== "number" ||
        typeof repository.remote_url !== "string" ||
        !isOfficialRemoteUrl(
          repository.remote_url,
          this.environment.syncRemoteOrigin
        )
      ) {
        throw new OfficialSyncError(
          "Eidos Sync returned an invalid repository entry.",
          "invalid-response"
        )
      }
      return {
        status: repositoryStatus(repository.status),
        ...repositoryUpdate(repository.updated_at),
        name: repository.name,
        displayName,
        createdAtMs: repository.created_at,
        remoteUrl: repository.remote_url,
        ...(repository.encryption
          ? { encryption: syncEncryption(repository.encryption) }
          : {}),
      }
    })
    return {
      namespace: value.namespace,
      repositories,
      management: this.management,
    }
  }

  async manageRepository(
    name: string,
    action: "rename" | "delete" | "status",
    token: string,
    displayName?: string
  ): Promise<EidosSyncRepositoryStatus> {
    if (!REPOSITORY_NAME.test(name)) throw new Error("Invalid repository name")
    await this.discover()
    if (!this.management[action === "status" ? "delete" : action])
      throw new OfficialSyncError(
        "This server does not support this action.",
        "unsupported"
      )
    if (action === "rename") {
      await this.renameRepository(name, displayName ?? "", token)
      return "active"
    }
    const value = object(
      await this.requestJson(
        `/api/graft/repositories/${name}${action === "status" ? "/status" : ""}`,
        { method: action === "delete" ? "DELETE" : "GET" },
        token
      )
    )
    if (
      value.repository !== name ||
      typeof value.namespace !== "string" ||
      value.status === undefined
    )
      throw new Error("Invalid remote repository status")
    return repositoryStatus(value.status)
  }

  async provisionRepository(
    repository: string,
    displayName: string,
    token: string,
    encrypted = false
  ): Promise<OfficialSyncProvisionResult> {
    if (!REPOSITORY_NAME.test(repository)) {
      throw new OfficialSyncError(
        "Repository name must use 1–64 letters, digits, '.', '_' or '-'.",
        "invalid-repository-name"
      )
    }
    const normalizedDisplayName = requiredCloudSpaceDisplayName(displayName)
    await this.discover()
    const value = object(
      await this.requestJson(
        `/api/graft/repositories/${encodeURIComponent(repository)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            display_name: normalizedDisplayName,
            ...(encrypted ? { encryption: "encrypted-remote-v1" } : {}),
          }),
        },
        token
      )
    )
    if (
      typeof value.created !== "boolean" ||
      typeof value.namespace !== "string" ||
      value.repository !== repository ||
      typeof value.remote_url !== "string" ||
      !isOfficialRemoteUrl(value.remote_url, this.environment.syncRemoteOrigin)
    ) {
      throw new OfficialSyncError(
        "Eidos Sync returned an invalid provision response.",
        "invalid-response"
      )
    }
    const encryption = syncEncryption(value.encryption)
    if (encrypted !== Boolean(encryption))
      throw new OfficialSyncError(
        "Sync repository encryption profile mismatch",
        "invalid-response"
      )
    return {
      created: value.created,
      ...(encryption ? { encryption } : {}),
      namespace: value.namespace,
      repository,
      remoteUrl: value.remote_url,
    }
  }

  async renameRepository(
    repository: string,
    displayName: string,
    token: string
  ): Promise<void> {
    if (!REPOSITORY_NAME.test(repository)) {
      throw new OfficialSyncError(
        "Repository name must use 1–64 letters, digits, '.', '_' or '-'.",
        "invalid-repository-name"
      )
    }
    const normalizedDisplayName = requiredCloudSpaceDisplayName(displayName)
    const value = object(
      await this.requestJson(
        `/api/graft/repositories/${encodeURIComponent(repository)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ display_name: normalizedDisplayName }),
        },
        token
      )
    )
    if (
      typeof value.namespace !== "string" ||
      value.repository !== repository ||
      value.display_name !== normalizedDisplayName ||
      typeof value.remote_url !== "string" ||
      !isOfficialRemoteUrl(value.remote_url, this.environment.syncRemoteOrigin)
    ) {
      throw new OfficialSyncError(
        "Eidos Sync returned an invalid rename response.",
        "invalid-response"
      )
    }
  }

  async usage(token: string): Promise<OfficialSyncUsage> {
    const value = object(await this.requestJson("/api/graft/usage", {}, token))
    const usedBytes = safeNonNegativeInteger(value.usedBytes)
    const reservedBytes = safeNonNegativeInteger(value.reservedBytes)
    const quotaBytes = safeNonNegativeInteger(value.quotaBytes)
    const remainingBytes = safeNonNegativeInteger(value.remainingBytes)
    if (
      usedBytes === null ||
      reservedBytes === null ||
      quotaBytes === null ||
      remainingBytes === null ||
      usedBytes + reservedBytes + remainingBytes !== quotaBytes
    ) {
      throw new OfficialSyncError(
        "Eidos Sync returned invalid storage usage.",
        "invalid-response"
      )
    }
    return { usedBytes, reservedBytes, quotaBytes, remainingBytes }
  }

  private async requestJson(
    pathname: string,
    init: RequestInit = {},
    token?: string
  ): Promise<unknown> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    const headers = new Headers(init.headers)
    headers.set("Accept", "application/json")
    if (token) headers.set("Authorization", `Bearer ${token}`)
    try {
      const response = await this.fetchImpl(
        new URL(pathname, this.environment.syncRemoteOrigin),
        { ...init, headers, signal: controller.signal }
      )
      if (!response.ok) {
        throw requestError(
          response.status,
          retryAfterMilliseconds(response.headers.get("Retry-After"))
        )
      }
      try {
        return (await response.json()) as unknown
      } catch {
        throw new OfficialSyncError(
          "Eidos Sync returned malformed JSON.",
          "invalid-response"
        )
      }
    } catch (error) {
      if (error instanceof OfficialSyncError) throw error
      if ((error as Error)?.name === "AbortError") {
        throw new OfficialSyncError(
          "Eidos Sync request timed out.",
          "request-timeout"
        )
      }
      throw new OfficialSyncError(
        "Eidos Sync could not be reached.",
        "service-unavailable"
      )
    } finally {
      clearTimeout(timeout)
    }
  }
}

function requiredCloudSpaceDisplayName(value: string): string {
  const normalized = normalizeCloudSpaceDisplayName(value)
  if (normalized === null) {
    throw new OfficialSyncError(
      "Space name must use 1–80 characters without control characters.",
      "invalid-display-name"
    )
  }
  return normalized
}

function retryAfterMilliseconds(value: string | null): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1_000)
  }
  const at = Date.parse(value)
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined
}
