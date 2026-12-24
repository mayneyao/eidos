import type { AgentSessionActivity, AgentStep } from "@eidos.space/plugin-sdk"
import {
  webTools,
  type PiActivity,
  type PiEvent,
  type PiUsage,
} from "../../shared/agent/pi"

function category(name: string): AgentStep["kind"] {
  if (name === "subagent") return "subagent"
  if (/^(read|fetch|eidos_read|eidos_query|session_read)/.test(name))
    return "read"
  if (/^(search|grep|find|ls|list|web)/.test(name)) return "search"
  if (/^(edit|write|organize|eidos_mutate|build|plugin_build)/.test(name))
    return "write"
  if (/^(bash|exec|run|shell)/.test(name)) return "run"
  return "tool"
}

class Timeline {
  private seq = 0
  private turn?: AgentStep
  history = false
  private context?: AgentSessionActivity["context"]
  private usage?: AgentSessionActivity["usage"]
  private cost?: AgentSessionActivity["cost"]
  private requests?: AgentSessionActivity["requests"]
  private pending?: AgentSessionActivity["pending"]
  title?: string
  selected = false
  updateUsage(value: PiUsage) {
    if (value.pending !== undefined) this.pending = value.pending ?? undefined
    this.context = {
      tokens: value.tokens,
      contextWindow: value.contextWindow,
      compacting: !!value.compacting,
    }
    if (value.requests) {
      this.requests = value.requests
      this.cost = value.cost
    }
    if (value.totals) {
      const { input, output, cacheRead, cacheWrite, total } = value.totals
      this.usage = { input, output, cacheRead, cacheWrite, total }
    }
  }
  private calls = new Map<string, AgentStep>()
  steps: AgentStep[] = []
  constructor(readonly id: string) {}
  private add(
    kind: AgentStep["kind"],
    status: AgentStep["status"],
    worker = 0,
    call = this.seq + 1,
    web = false,
    previous?: AgentStep,
    name?: string
  ) {
    const step: AgentStep = { seq: ++this.seq, kind, status, worker, call }
    if (web) step.web = true
    if (!this.history) {
      step.timestamp = Date.now()
      if (previous?.timestamp !== undefined)
        step.duration = Math.max(0, step.timestamp - previous.timestamp)
    }
    if (name && /^[A-Za-z0-9_.:-]{1,128}$/.test(name)) step.toolName = name
    if (previous?.toolName) step.toolName = previous.toolName
    if (this.turn?.model) step.model = this.turn.model
    this.steps.push(step)
    if (this.steps.length > 128) this.steps.shift()
    return step
  }
  get running() {
    return !!this.turn
  }
  start(model?: string) {
    this.end("done")
    this.turn = this.add("turn", "running")
    if (
      model &&
      /^[\w.:-]+\/[\w.:@+-]+(?:\/[\w.:@+-]+)*$/.test(model) &&
      model.length <= 192 &&
      !model.split("/").includes("..")
    )
      this.turn.model = model
  }
  end(status: AgentStep["status"]) {
    this.pending = undefined
    for (const item of this.calls.values())
      if (item.status === "running")
        this.add(
          item.kind,
          "interrupted",
          item.worker,
          item.call,
          item.web,
          item
        )
    this.calls.clear()
    if (this.turn) this.add("turn", status, 0, this.turn.call, false, this.turn)
    this.turn = undefined
  }
  tool(tool: PiActivity, worker = 0) {
    const key = worker + ":" + tool.id
    let step = this.calls.get(key)
    if (!step) {
      step = this.add(
        category(tool.name),
        "running",
        worker,
        undefined,
        webTools.has(tool.name) && tool.name !== "web_enable",
        undefined,
        tool.name
      )
      this.calls.set(key, step)
    }
    if (!worker)
      for (const child of tool.steps ?? []) this.tool(child, step.call)
    if (step.status !== tool.status)
      this.calls.set(
        key,
        this.add(step.kind, tool.status, worker, step.call, step.web, step)
      )
  }
  snapshot(
    channel: number,
    metrics: boolean,
    titles: boolean
  ): AgentSessionActivity {
    return {
      ...(metrics && titles && this.title ? { title: this.title } : {}),
      ...(metrics && this.selected ? { selected: true } : {}),
      ...(metrics && this.pending ? { pending: this.pending } : {}),
      channel,
      id: this.id,
      running: !!this.turn,
      steps: metrics
        ? this.steps.slice()
        : this.steps.map(({ seq, call, worker, kind, status, web }) => ({
            seq,
            call,
            worker,
            kind,
            status,
            ...(web ? { web } : {}),
          })),
      ...(metrics && this.context ? { context: this.context } : {}),
      ...(metrics && this.usage ? { usage: this.usage } : {}),
      ...(metrics && this.cost ? { cost: this.cost } : {}),
      ...(metrics && this.requests?.length ? { requests: this.requests } : {}),
    }
  }
}

class ActivityStream {
  private channels = new Map<number, Timeline>()
  private observers = new Set<() => void>()
  private pending = false
  update(channel: number, event: PiEvent | null) {
    let line = this.channels.get(channel)
    if (!event || (event.type === "ready" && !event.id))
      this.channels.delete(channel)
    else if (event.type === "ready" && event.id) {
      if (line?.id !== event.id) {
        line = new Timeline(event.id)
        this.channels.set(channel, line)
        line.history = true
        for (const message of event.messages.slice(-128)) {
          if (message.role === "user") line.start(message.turnModel)
          if (message.activity) line.tool(message.activity)
        }
      }
      line.end(event.truncated ? "failed" : "done")
      line.history = false
      if (event.usage) line.updateUsage(event.usage)
    } else if (!line) return
    else if (event.type === "turn-model") {
      if (!line.running) line.start(event.model)
    } else if (event.type === "usage") line.updateUsage(event.usage)
    else if (event.type === "tool") line.tool(event.activity)
    else if (event.type === "error" || event.type === "stopped")
      line.end(event.type === "error" ? "failed" : "interrupted")
    else return
    this.notify()
  }
  label(channel: number, id: string, title: string, selected: boolean) {
    const line = this.channels.get(channel)
    if (!line || line.id !== id) return
    if (selected)
      for (const other of this.channels.values()) other.selected = false
    line.title = title
    line.selected = selected
    this.notify()
  }
  private notify() {
    if (!this.pending && this.observers.size) {
      this.pending = true
      setTimeout(() => {
        this.pending = false
        for (const observer of this.observers) observer()
      }, 50)
    }
  }
  snapshot(metrics: boolean, titles: boolean) {
    return Array.from(this.channels, ([channel, line]) =>
      line.snapshot(channel, metrics, titles)
    )
  }
  subscribe(listener: () => void) {
    this.observers.add(listener)
    listener()
    return () => this.observers.delete(listener)
  }
  get empty() {
    return !this.channels.size && !this.observers.size
  }
}

const streams = new Map<string, ActivityStream>()
export function labelActivity(
  owner: number,
  space: string,
  channel: number,
  id: string,
  title: string,
  selected: boolean
) {
  streams
    .get(owner + ":" + space)
    ?.label(channel, id, title.slice(0, 120), selected)
}
export function activityStream(owner: number, space: string) {
  const key = owner + ":" + space
  let stream = streams.get(key)
  if (!stream) streams.set(key, (stream = new ActivityStream()))
  const current = stream
  function cleanup() {
    if (current.empty && streams.get(key) === current) streams.delete(key)
  }
  return {
    update(channel: number, event: PiEvent | null) {
      current.update(channel, event)
      cleanup()
    },
    subscribe(
      listener: (sessions: AgentSessionActivity[]) => void,
      metrics = false,
      titles = false
    ) {
      const off = current.subscribe(() =>
        listener(current.snapshot(metrics, titles))
      )
      return () => {
        off()
        cleanup()
      }
    },
  }
}
