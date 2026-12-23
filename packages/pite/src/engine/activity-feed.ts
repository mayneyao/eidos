import type { Item, ThreadUsageSummary, Turn } from "../protocol/schema"

export interface ThreadActivitySnapshot {
  threadId: string
  running: boolean
  activeTurnId?: string
  lastModel?: string
  usage?: ThreadUsageSummary
  recentItems: {
    id: string
    type: Item["type"]
    status?: string
    timestamp: number
  }[]
}

export class ActivityFeed {
  private threads = new Map<string, ThreadActivitySnapshot>()
  private observers = new Set<(snapshot: ThreadActivitySnapshot[]) => void>()

  private ensure(threadId: string): ThreadActivitySnapshot {
    let snap = this.threads.get(threadId)
    if (!snap) {
      snap = { threadId, running: false, recentItems: [] }
      this.threads.set(threadId, snap)
    }
    return snap
  }

  onTurnStarted(turn: Turn): void {
    const snap = this.ensure(turn.threadId)
    snap.running = true
    snap.activeTurnId = turn.id
    if (turn.model) snap.lastModel = turn.model
    this.notify()
  }

  onTurnCompleted(turn: Turn, usage?: ThreadUsageSummary): void {
    const snap = this.ensure(turn.threadId)
    snap.running = false
    snap.activeTurnId = undefined
    if (usage) snap.usage = usage
    this.notify()
  }

  onUsage(threadId: string, usage: ThreadUsageSummary): void {
    const snap = this.ensure(threadId)
    snap.usage = usage
    this.notify()
  }

  onItem(threadId: string, item: Item): void {
    const snap = this.ensure(threadId)
    const status = "status" in item ? item.status : "done"
    const existingIdx = snap.recentItems.findIndex((i) => i.id === item.id)
    const entry = {
      id: item.id,
      type: item.type,
      status,
      timestamp: Date.now(),
    }
    if (existingIdx >= 0) snap.recentItems[existingIdx] = entry
    else snap.recentItems.push(entry)
    if (snap.recentItems.length > 64) snap.recentItems.shift()
    this.notify()
  }

  removeThread(threadId: string): void {
    if (this.threads.delete(threadId)) {
      this.notify()
    }
  }

  snapshot(): ThreadActivitySnapshot[] {
    return [...this.threads.values()].map((s) => ({
      ...s,
      recentItems: s.recentItems.slice(),
    }))
  }

  subscribe(
    listener: (snapshot: ThreadActivitySnapshot[]) => void
  ): () => void {
    this.observers.add(listener)
    listener(this.snapshot())
    return () => this.observers.delete(listener)
  }

  private notify(): void {
    if (!this.observers.size) return
    const snap = this.snapshot()
    for (const observer of this.observers) observer(snap)
  }
}
