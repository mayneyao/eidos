import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import type { SpaceAccess } from "../../shared/agent/pi"

function valid(value: unknown): value is SpaceAccess {
  return value === "read" || value === "write" || value === "full"
}

// Device-local only. Never accept permission grants from a transcript or Space file.
export class SessionAccess {
  private modes = new Map<string, SpaceAccess>()
  private recent?: SpaceAccess
  private pending = Promise.resolve()

  constructor(private file: string) {
    this.pending = this.load()
  }

  private async load() {
    try {
      const data = JSON.parse(await fs.readFile(this.file, "utf8"))
      if (valid(data?.recent)) this.recent = data.recent
      for (const [id, mode] of Object.entries(data?.sessions ?? {}))
        if (valid(mode)) this.modes.set(id, mode)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        console.warn("Cannot restore session permissions", error)
    }
  }

  ready() {
    return this.pending
  }

  resolve(id: string, empty: boolean, readOnly: boolean) {
    if (readOnly) return "read"
    const mode = this.modes.get(id) ?? (empty ? this.recent : "read")
    return mode
  }

  remember(id: string, mode: SpaceAccess) {
    const save = this.pending.then(async () => {
      if (this.modes.get(id) === mode && this.recent === mode) return
      const temp = this.file + "." + randomUUID()
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      try {
        await fs.writeFile(
          temp,
          JSON.stringify({
            recent: mode,
            sessions: { ...Object.fromEntries(this.modes), [id]: mode },
          }),
          { mode: 0o600, flag: "wx" }
        )
        await fs.rename(temp, this.file)
        this.modes.set(id, mode)
        this.recent = mode
      } finally {
        await fs.rm(temp, { force: true })
      }
    })
    this.pending = save.catch(() => {})
    return save
  }
}
