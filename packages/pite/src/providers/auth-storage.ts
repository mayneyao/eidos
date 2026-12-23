import { randomUUID } from "node:crypto"
import { mkdir, open, readFile, rename, rm } from "node:fs/promises"
import { dirname } from "node:path"
import type { Credential, CredentialStore } from "@earendil-works/pi-ai"

/**
 * Self-contained atomic file-backed CredentialStore compatible with Pi's
 * auth.json layout, without relying on private SDK internal module paths.
 */
export class FileCredentialStore implements CredentialStore {
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly filePath: string) {}

  static create(filePath: string): FileCredentialStore {
    return new FileCredentialStore(filePath)
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn)
    this.queue = task.then(
      () => {},
      () => {}
    )
    return task
  }

  private async readAll(): Promise<Record<string, Credential>> {
    try {
      const raw = await readFile(this.filePath, "utf8")
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {}
      }
      return parsed as Record<string, Credential>
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {}
      throw error
    }
  }

  private async writeAll(data: Record<string, Credential>): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 })
    const temp = `${this.filePath}.${randomUUID()}.tmp`
    try {
      const fh = await open(temp, "wx", 0o600)
      try {
        await fh.writeFile(JSON.stringify(data, null, 2) + "\n", "utf8")
      } finally {
        await fh.close()
      }
      await rename(temp, this.filePath)
    } finally {
      await rm(temp, { force: true }).catch(() => {})
    }
  }

  async read(providerId: string): Promise<Credential | undefined> {
    const all = await this.readAll()
    return all[providerId]
  }

  async list(): Promise<{ providerId: string; type: Credential["type"] }[]> {
    const all = await this.readAll()
    return Object.entries(all)
      .filter(
        ([, value]) =>
          value &&
          typeof value === "object" &&
          typeof (value as { type?: unknown }).type === "string"
      )
      .map(([providerId, value]) => ({
        providerId,
        type: value.type,
      }))
  }

  async modify(
    providerId: string,
    fn: (
      current: Credential | undefined
    ) => Credential | undefined | Promise<Credential | undefined>
  ): Promise<Credential | undefined> {
    return this.enqueue(async () => {
      const all = await this.readAll()
      const next = await fn(all[providerId])
      if (next === undefined) {
        delete all[providerId]
      } else {
        all[providerId] = next
      }
      await this.writeAll(all)
      return next
    })
  }

  async delete(providerId: string): Promise<void> {
    await this.enqueue(async () => {
      const all = await this.readAll()
      if (Object.hasOwn(all, providerId)) {
        delete all[providerId]
        await this.writeAll(all)
      }
    })
  }
}
