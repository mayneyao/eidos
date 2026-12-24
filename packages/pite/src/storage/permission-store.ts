import { randomUUID } from "node:crypto"
import { mkdir, open, readFile, rename, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import type {
  ApprovalPolicy,
  SpaceAccessMode,
  ThreadPermissions,
} from "../protocol/schema"

const SPACE_MODES = new Set<SpaceAccessMode>(["none", "read", "write", "full"])
const APPROVAL_POLICIES = new Set<ApprovalPolicy>([
  "on-request",
  "auto-workspace",
  "never",
])

function isSpaceMode(v: unknown): v is SpaceAccessMode {
  return typeof v === "string" && SPACE_MODES.has(v as SpaceAccessMode)
}

function isApprovalPolicy(v: unknown): v is ApprovalPolicy {
  return typeof v === "string" && APPROVAL_POLICIES.has(v as ApprovalPolicy)
}

interface PersistedPermissions {
  threads: Record<string, ThreadPermissions>
  spaceDefaults: Record<string, SpaceAccessMode>
}

/**
 * Device-local permission store for Space access.
 */
export class PermissionStore {
  private readonly file: string
  private threads = new Map<string, ThreadPermissions>()
  private spaceDefaults = new Map<string, SpaceAccessMode>()
  private loaded = false
  private queue: Promise<void> = Promise.resolve()

  constructor(homeDir: string) {
    this.file = join(homeDir, "local", "permissions.json")
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    try {
      const parsed = JSON.parse(
        await readFile(this.file, "utf8")
      ) as Partial<PersistedPermissions>
      for (const [id, perms] of Object.entries(parsed.threads ?? {})) {
        if (
          perms &&
          isSpaceMode(perms.space) &&
          isApprovalPolicy(perms.approvalPolicy)
        ) {
          this.threads.set(id, {
            space: perms.space,
            approvalPolicy: perms.approvalPolicy,
          })
        }
      }
      for (const [id, mode] of Object.entries(parsed.spaceDefaults ?? {})) {
        if (isSpaceMode(mode)) this.spaceDefaults.set(id, mode)
      }
      this.loaded = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.loaded = true
        return
      }
      throw error
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn)
    this.queue = task.then(
      () => {},
      () => {}
    )
    return task
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true, mode: 0o700 })
    const temp = `${this.file}.${randomUUID()}.tmp`
    const payload: PersistedPermissions = {
      threads: Object.fromEntries(this.threads),
      spaceDefaults: Object.fromEntries(this.spaceDefaults),
    }
    try {
      const fh = await open(temp, "wx", 0o600)
      try {
        await fh.writeFile(JSON.stringify(payload, null, 2) + "\n", "utf8")
      } finally {
        await fh.close()
      }
      await rename(temp, this.file)
    } finally {
      await rm(temp, { force: true }).catch(() => {})
    }
  }

  async resolve(
    threadId: string,
    opts: {
      spaceId?: string
      spaceReadOnly?: boolean
    }
  ): Promise<ThreadPermissions> {
    await this.ensureLoaded()
    const existing = this.threads.get(threadId)
    let space: SpaceAccessMode = opts.spaceId
      ? (existing?.space ?? this.spaceDefaults.get(opts.spaceId) ?? "read")
      : "none"
    if (opts.spaceId && space === "none") space = "read"
    if (opts.spaceReadOnly && (space === "write" || space === "full")) {
      space = "read"
    }

    return {
      space,
      approvalPolicy: existing?.approvalPolicy ?? "on-request",
    }
  }

  async setThreadPermissions(
    threadId: string,
    permissions: ThreadPermissions,
    scopeDefaults?: { spaceId?: string }
  ): Promise<ThreadPermissions> {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      const next: ThreadPermissions = {
        space: permissions.space,
        approvalPolicy: permissions.approvalPolicy,
      }
      this.threads.set(threadId, next)
      if (scopeDefaults?.spaceId && next.space !== "none") {
        this.spaceDefaults.set(scopeDefaults.spaceId, next.space)
      }
      await this.persist()
      return next
    })
  }

  async deleteThread(threadId: string): Promise<void> {
    await this.enqueue(async () => {
      await this.ensureLoaded()
      if (this.threads.delete(threadId)) {
        await this.persist()
      }
    })
  }
}
