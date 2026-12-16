import { expect, it, vi } from "vitest"
import type { AgentSessionActivity } from "@eidos.space/plugin-sdk"
import { activityStream, labelActivity } from "./activity-stream"
it("keeps concurrent session labels and streaming estimates scoped to authorized subscribers", () => {
  const feed = activityStream(99, "concurrent")
  for (const channel of [0, 1]) {
    const id = String(channel)
    feed.update(channel, {
      type: "ready",
      id,
      models: [],
      messages: [],
      history: [],
    })
    labelActivity(99, "concurrent", channel, id, "Title " + channel, true)
    feed.update(channel, { type: "turn-model", model: "demo/model" })
    feed.update(channel, {
      type: "usage",
      usage: {
        tokens: null,
        contextWindow: 100,
        automatic: true,
        pending: { startedAt: 100, sampledAt: 200, output: channel + 1 },
      },
    })
  }
  labelActivity(99, "concurrent", 1, "stale", "Wrong", false)
  feed.subscribe(
    (rows) =>
      expect(rows).toMatchObject([
        { title: "Title 0", pending: { output: 1 } },
        { title: "Title 1", selected: true, pending: { output: 2 } },
      ]),
    true,
    true
  )()
  feed.subscribe(
    (rows) => expect(rows.every((r) => !r.title)).toBe(true),
    true
  )()
  feed.subscribe((rows) =>
    expect(rows.every((r) => !r.pending && !r.selected && !r.title)).toBe(true)
  )()
  feed.update(0, { type: "error", message: "private" })
  feed.subscribe((rows) => expect(rows[0].pending).toBeUndefined(), true)()
  feed.update(0, null)
  feed.update(1, null)
})

it("limits metrics to opted-in listeners and never synthesizes historical timing", () => {
  const stream = activityStream(31, "metrics")
  stream.update(0, {
    type: "ready",
    id: "one",
    models: [],
    history: [],
    messages: [{ role: "user", text: "secret", turnModel: "test/old" }],
    usage: {
      cost: { measured: 1, priced: 1, reported: 0, usd: 0.01 },
      requests: [
        {
          index: 1,
          costUsd: 0.01,
          costSource: "catalog",
          trigger: "first",
          input: 10,
          output: 2,
          cacheRead: 0,
          cacheWrite: 0,
        },
      ],
      tokens: 1,
      contextWindow: 20,
      automatic: true,
      totals: { input: 10, output: 2, total: 12, cacheRead: 0, cacheWrite: 0 },
    },
  })
  const now = vi.spyOn(Date, "now").mockReturnValue(1000)
  try {
    stream.update(0, { type: "turn-model", model: "test/model" })
    stream.update(0, {
      type: "tool",
      activity: {
        name: "find",
        target: "secret",
        action: "secret",
        id: "a",
        status: "running",
      },
    })
    stream.update(0, {
      type: "usage",
      usage: { tokens: 3, contextWindow: 20, automatic: true },
    })
    now.mockReturnValue(1200)
    stream.update(0, { type: "stopped" })
    stream.subscribe(([row]) => {
      expect(row.steps[0]).not.toHaveProperty("timestamp")
      expect(row.steps.at(-2)).toMatchObject({
        model: "test/model",
        timestamp: 1200,
        duration: 200,
        toolName: "find",
        status: "interrupted",
      })
      expect(row.steps.at(-1)?.duration).toBe(200)
      expect(row.context?.tokens).toBe(3)
      expect(row.usage?.total).toBe(12)
      expect(row.requests?.[0].input).toBe(10)
      expect(row.requests?.[0].costUsd).toBe(0.01)
      expect(row.cost?.usd).toBe(0.01)
      expect(JSON.stringify(row)).not.toContain("secret")
    }, true)()
    stream.subscribe(([row]) =>
      expect(JSON.stringify(row)).not.toMatch(
        /timestamp|duration|toolName|model|usage|context|requests|cost|secret/
      )
    )()
  } finally {
    now.mockRestore()
    stream.update(0, null)
  }
})
it("distinguishes web tools from local search without exposing targets", async () => {
  const stream = activityStream(19, "test")
  let latest: AgentSessionActivity[] = []
  const off = stream.subscribe((rows) => {
    latest = rows
  })
  stream.update(0, {
    type: "ready",
    id: "test",
    messages: [],
    history: [],
    models: [],
  })
  for (const name of ["find", "web_search", "fetch_content"]) {
    stream.update(0, {
      type: "tool",
      activity: {
        id: name,
        name,
        action: "private",
        target: "private",
        status: name === "fetch_content" ? "running" : "done",
      },
    })
  }
  stream.update(0, { type: "stopped" })
  await vi.waitFor(() =>
    expect(latest[0]?.steps.map((s) => s.web)).toEqual([
      undefined,
      undefined,
      true,
      true,
      true,
      true,
    ])
  )
  expect(JSON.stringify(latest)).not.toContain("private")
  off()
})

it("bounds replay, isolates windows and Spaces, and clears closed channels", async () => {
  const stream = activityStream(12, "one")
  const snapshots: AgentSessionActivity[][] = []
  const off = stream.subscribe((rows) => snapshots.push(rows))
  const ready = {
    type: "ready" as const,
    id: "session",
    messages: [
      { role: "user" as const, text: "private", turnModel: "private/model" },
      {
        role: "assistant" as const,
        text: "private",
        activity: {
          id: "private",
          name: "read",
          action: "private",
          target: "private",
          status: "done" as const,
        },
      },
    ],
    models: [],
    history: [],
  }
  stream.update(1, ready)
  stream.update(2, { ...ready, id: "second" })
  const elsewhere = activityStream(12, "two").subscribe((rows) =>
    expect(rows).toEqual([])
  )
  const otherWindow = activityStream(13, "one").subscribe((rows) =>
    expect(rows).toEqual([])
  )
  await vi.waitFor(() => expect(snapshots.at(-1)).toHaveLength(2))
  expect(JSON.stringify(snapshots)).not.toContain("private")
  expect(snapshots.at(-1)?.[0]?.steps.map((s) => s.kind)).toEqual([
    "turn",
    "read",
    "read",
    "turn",
  ])
  for (let i = 0; i < 100; i++) {
    stream.update(1, { type: "turn-model", model: "test" })
    stream.update(1, { type: "stopped" })
  }
  stream.update(2, null)
  await vi.waitFor(() => expect(snapshots.at(-1)).toHaveLength(1))
  expect(snapshots.at(-1)?.[0]?.steps).toHaveLength(128)
  expect(snapshots.at(-1)?.[0]?.steps.at(-1)?.status).toBe("interrupted")
  stream.update(1, null)
  await vi.waitFor(() => expect(snapshots.at(-1)).toEqual([]))
  off()
  elsewhere()
  otherWindow()
})
