import { randomUUID } from "node:crypto"
import { mkdir, open, readFile, rename, rm } from "node:fs/promises"
import { join } from "node:path"
import type {
  Item,
  SpaceBinding,
  Thread,
  ThreadPermissions,
} from "../protocol/schema"

interface PersistedThreadRecord {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  archived?: boolean
  space?: SpaceBinding
  permissions: ThreadPermissions
  model?: string
  thinking?: Thread["thinking"]
  activeSkill?: string
  items: Item[]
}

async function atomicWriteJson(file: string, data: unknown): Promise<void> {
  await mkdir(join(file, ".."), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    const fh = await open(temp, "wx", 0o600)
    try {
      await fh.writeFile(JSON.stringify(data, null, 2) + "\n", "utf8")
    } finally {
      await fh.close()
    }
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

export class ThreadManager {
  private readonly dir: string
  private readonly indexFile: string
  private records = new Map<string, PersistedThreadRecord>()
  private loaded = false
  private queue: Promise<void> = Promise.resolve()

  constructor(homeDir: string) {
    this.dir = join(homeDir, "threads")
    this.indexFile = join(this.dir, "index.json")
  }

  get sessionsDir(): string {
    return join(this.dir, "sessions")
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn)
    this.queue = task.then(
      () => {},
      () => {}
    )
    return task
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    this.loaded = true
    try {
      const parsed = JSON.parse(
        await readFile(this.indexFile, "utf8")
      ) as PersistedThreadRecord[]
      if (Array.isArray(parsed)) {
        for (const rec of parsed) {
          if (rec && typeof rec.id === "string") {
            this.records.set(rec.id, { ...rec, items: rec.items ?? [] })
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  private async persist(): Promise<void> {
    await atomicWriteJson(this.indexFile, [...this.records.values()])
  }

  private toPublicThread(rec: PersistedThreadRecord): Thread {
    return {
      id: rec.id,
      title: rec.title,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      ...(rec.archived ? { archived: true } : {}),
      ...(rec.space ? { space: rec.space } : {}),
      permissions: rec.permissions,
      ...(rec.model ? { model: rec.model } : {}),
      ...(rec.thinking ? { thinking: rec.thinking } : {}),
      ...(rec.activeSkill ? { activeSkill: rec.activeSkill } : {}),
    }
  }

  async create(input: {
    id?: string
    title?: string
    space?: SpaceBinding
    permissions: ThreadPermissions
    model?: string
    thinking?: Thread["thinking"]
  }): Promise<Thread> {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      const now = Date.now()
      const record: PersistedThreadRecord = {
        id: input.id ?? randomUUID(),
        title: input.title?.trim() || "New thread",
        createdAt: now,
        updatedAt: now,
        space: input.space,
        permissions: input.permissions,
        model: input.model,
        thinking: input.thinking,
        items: [],
      }
      this.records.set(record.id, record)
      await this.persist()
      return this.toPublicThread(record)
    })
  }

  async get(
    threadId: string
  ): Promise<{ thread: Thread; items: Item[] } | undefined> {
    await this.ensureLoaded()
    const rec = this.records.get(threadId)
    if (!rec) return undefined
    return {
      thread: this.toPublicThread(rec),
      items: rec.items.slice(),
    }
  }

  async list(filter?: {
    spaceId?: string
    archived?: boolean
    query?: string
  }): Promise<Thread[]> {
    await this.ensureLoaded()
    const q = filter?.query?.trim().toLowerCase()
    return [...this.records.values()]
      .filter((rec) => {
        if (
          filter?.archived !== undefined &&
          !!rec.archived !== filter.archived
        ) {
          return false
        }
        if (filter?.spaceId && rec.space?.spaceId !== filter.spaceId) {
          return false
        }
        if (q) {
          const inTitle = rec.title.toLowerCase().includes(q)
          const inItems = rec.items.some(
            (item) =>
              (item.type === "userMessage" ||
                item.type === "assistantMessage") &&
              item.text.toLowerCase().includes(q)
          )
          if (!inTitle && !inItems) return false
        }
        return true
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((rec) => this.toPublicThread(rec))
  }

  async update(
    threadId: string,
    updater: (rec: PersistedThreadRecord) => void
  ): Promise<Thread> {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      const rec = this.records.get(threadId)
      if (!rec) throw new Error(`Unknown thread: ${threadId}`)
      updater(rec)
      rec.updatedAt = Date.now()
      await this.persist()
      return this.toPublicThread(rec)
    })
  }

  async appendItem(threadId: string, item: Item): Promise<void> {
    await this.update(threadId, (rec) => {
      const idx = rec.items.findIndex((i) => i.id === item.id)
      if (idx >= 0) rec.items[idx] = item
      else rec.items.push(item)
      if (
        item.type === "userMessage" &&
        (rec.title === "New thread" || !rec.title)
      ) {
        rec.title = item.text.split("\n")[0]!.slice(0, 100) || "New thread"
      }
    })
  }

  async archive(threadId: string, archived = true): Promise<Thread> {
    return this.update(threadId, (rec) => {
      rec.archived = archived
    })
  }

  async delete(threadId: string): Promise<boolean> {
    return this.enqueue(async () => {
      await this.ensureLoaded()
      const deleted = this.records.delete(threadId)
      if (deleted) await this.persist()
      return deleted
    })
  }
}
