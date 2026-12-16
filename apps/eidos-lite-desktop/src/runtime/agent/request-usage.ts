import type { AgentRequestUsage } from "@eidos.space/plugin-sdk"

import { calculateCost } from "@earendil-works/pi-ai"
import type { ModelRuntime } from "@earendil-works/pi-coding-agent"

type Catalog = Pick<ModelRuntime, "getModel">
type Sample = {
  timestamp?: unknown
  role: string
  provider?: unknown
  model?: unknown
  usage?: unknown
  stopReason?: unknown
  durationMs?: unknown
}
function count(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0
}

// Preserve the original price when replaying history. A zero-filled SDK cost
// is also the placeholder for unpriced custom models. Only trust explicit zeros.
function price(row: AgentRequestUsage, usage: object, catalog?: Catalog) {
  const cost = "cost" in usage ? usage.cost : undefined
  if (
    cost &&
    typeof cost === "object" &&
    "total" in cost &&
    typeof cost.total === "number" &&
    Number.isFinite(cost.total) &&
    cost.total >= 0
  ) {
    const reported =
      "totalFromProvider" in cost && cost.totalFromProvider === true
    if (reported || cost.total > 0) {
      row.costUsd = cost.total
      row.costSource = reported ? "provider" : "catalog"
      return
    }
  }
  if (!catalog || !row.model) return
  const slash = row.model.indexOf("/")
  const model = catalog.getModel(
    row.model.slice(0, slash),
    row.model.slice(slash + 1)
  )
  if (!model) return
  const { input, output, cacheRead, cacheWrite } = row
  const long = "cacheWrite1h" in usage ? usage.cacheWrite1h : undefined
  const { total } = calculateCost(model, {
    input,
    output,
    cacheRead,
    cacheWrite,
    cacheWrite1h: count(long) && long <= cacheWrite ? long : undefined,
    totalTokens: input + output + cacheRead + cacheWrite,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  })
  if (Number.isFinite(total) && total > 0) {
    row.costUsd = total
    row.costSource = "catalog"
  }
}

// Project live messages and restored JSONL through exactly the same allowlist.
export class RequestUsageLog {
  truncated = false
  constructor(
    private readonly timings = new Map<number, number>(),
    private readonly catalog?: Catalog
  ) {}
  private summary = { usd: 0, priced: 0, reported: 0 }
  cost() {
    return { ...this.summary, measured: this.index }
  }
  private first?: number
  start() {
    this.first = undefined
  }
  delta(text: string) {
    if (text && this.first === undefined) this.first = Date.now()
  }
  private next: AgentRequestUsage["trigger"] = "first"
  private index = 0
  private seen = false
  private samples: AgentRequestUsage[] = []
  record(message: Sample) {
    if (message.role === "user") {
      this.truncated = false
      this.next = this.seen ? "follow" : "first"
      return
    }
    if (message.role === "toolResult") {
      this.next = "tool"
      return
    }
    if (message.role !== "assistant") return
    this.truncated = message.stopReason === "length"
    const first = this.first
    this.first = undefined
    if (message.stopReason === "error" || message.stopReason === "aborted")
      return
    const trigger = this.next
    this.next = "other"
    this.seen = true
    const u = message.usage
    if (
      !u ||
      typeof u !== "object" ||
      !("input" in u) ||
      !("output" in u) ||
      !("cacheRead" in u) ||
      !("cacheWrite" in u)
    )
      return
    const { input, output, cacheRead, cacheWrite } = u
    if (
      !count(input) ||
      !count(output) ||
      !count(cacheRead) ||
      !count(cacheWrite) ||
      !count(input + cacheRead + cacheWrite) ||
      input + cacheRead + cacheWrite === 0
    )
      return
    const row: AgentRequestUsage = {
      index: ++this.index,
      ...(this.truncated ? { truncated: true } : {}),
      trigger,
      input,
      output,
      cacheRead,
      cacheWrite,
    }
    if (
      typeof message.provider === "string" &&
      typeof message.model === "string"
    ) {
      const model = message.provider + "/" + message.model
      if (
        model.length <= 192 &&
        /^[\w.:-]+\/[\w.:@+-]+(?:\/[\w.:@+-]+)*$/.test(model) &&
        !model.split("/").includes("..")
      )
        row.model = model
    }
    if (
      typeof message.durationMs === "number" &&
      Number.isFinite(message.durationMs) &&
      message.durationMs >= 0
    )
      row.durationMs = Math.round(message.durationMs)
    if (count(message.timestamp)) {
      const start = message.timestamp
      if (start > 0) row.startedAt = start
      if (first !== undefined && first >= start) {
        this.timings.set(start, first - start)
        if (this.timings.size > 128)
          this.timings.delete(this.timings.keys().next().value!)
      }
      const elapsed = this.timings.get(start)
      if (
        elapsed !== undefined &&
        (row.durationMs === undefined || elapsed <= row.durationMs)
      )
        row.ttftMs = elapsed
    }
    price(row, u, this.catalog)
    if (row.costUsd !== undefined) {
      this.summary.usd += row.costUsd
      this.summary.priced++
      if (row.costSource === "provider") this.summary.reported++
    }
    this.samples.push(row)
    if (this.samples.length > 128) this.samples.shift()
  }
  snapshot() {
    return this.samples.slice()
  }
}
