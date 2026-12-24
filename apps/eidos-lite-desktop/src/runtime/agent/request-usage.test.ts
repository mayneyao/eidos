import { builtinModels } from "@earendil-works/pi-ai/providers/all"
import { expect, it, vi } from "vitest"
import { RequestUsageLog } from "./request-usage"
it("retains output limits per request and clears the warning on continuation", () => {
  const log = new RequestUsageLog()
  log.record({ ...sample, stopReason: "length" })
  expect(log.truncated).toBe(true)
  log.record({ role: "user" })
  expect(log.truncated).toBe(false)
  expect(log.snapshot()[0].truncated).toBe(true)
})
const sample = {
  role: "assistant",
  provider: "fixture",
  model: "model",
  content: "secret",
  usage: { input: 4, output: 2, cacheRead: 8, cacheWrite: 1 },
}
it("keeps first nonempty delta latency across snapshots only in the live worker", () => {
  const timings = new Map<number, number>()
  const log = new RequestUsageLog(timings)
  const message = { ...sample, timestamp: 1000, durationMs: 500 }
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValueOnce(1200)
    .mockReturnValue(1400)
  try {
    log.start()
    log.delta("")
    log.delta("first")
    log.delta("second")
    log.record(message)
    expect(log.snapshot()[0].ttftMs).toBe(200)
    const restored = new RequestUsageLog(timings)
    restored.record(message)
    expect(restored.snapshot()[0].ttftMs).toBe(200)
    log.start()
    log.delta("failed")
    log.record({ ...message, stopReason: "error", timestamp: 1300 })
    log.record({ ...message, timestamp: 1350 })
    expect(log.snapshot()[1].ttftMs).toBeUndefined()
    expect(timings.size).toBe(1)
    const cold = new RequestUsageLog()
    cold.record(message)
    expect(cold.snapshot()[0].ttftMs).toBeUndefined()
  } finally {
    clock.mockRestore()
  }
})
it("classifies continuation requests without retaining content", () => {
  const log = new RequestUsageLog()
  for (const role of ["user", "toolResult", "user"]) {
    log.record({ role })
    log.record(sample)
  }
  expect(log.snapshot().map((s) => s.trigger)).toEqual([
    "first",
    "tool",
    "follow",
  ])
  expect(log.snapshot()[0]).toEqual({
    index: 1,
    model: "fixture/model",
    trigger: "first",
    ...sample.usage,
  })
})
it("excludes failures and invalid usage and bounds history", () => {
  const log = new RequestUsageLog()
  log.record({ ...sample, stopReason: "error" })
  log.record({ ...sample, usage: { ...sample.usage, input: -1 } })
  log.record({
    ...sample,
    usage: { ...sample.usage, input: 0, cacheRead: 0, cacheWrite: 0 },
  })
  expect(log.snapshot()).toEqual([])
  for (let i = 0; i < 130; i++) log.record(sample)
  expect(log.snapshot()).toHaveLength(128)
  expect(log.snapshot()[0].index).toBe(3)
})

it("uses Pi tiered pricing on replay and keeps reported totals including zero", () => {
  const base = builtinModels().getModels()[0]
  const catalog = {
    getModel: vi.fn(() => ({
      ...base,
      cost: {
        input: 1,
        output: 2,
        cacheRead: 0.2,
        cacheWrite: 1.25,
        tiers: [
          {
            inputTokensAbove: 12,
            input: 2,
            output: 4,
            cacheRead: 0.5,
            cacheWrite: 2.5,
          },
        ],
      },
    })),
  }
  const log = new RequestUsageLog(undefined, catalog)
  const usage = { ...sample.usage, cacheWrite1h: 1, cost: { total: 0 } }
  log.record({ ...sample, usage })
  expect(log.snapshot()[0].costUsd).toBeCloseTo((8 + 8 + 4 + 4) / 1e6, 10)
  expect(catalog.getModel).toHaveBeenCalledWith("fixture", "model")
  expect(usage.cost).toEqual({ total: 0 })
  for (const cost of [
    { total: 0, totalFromProvider: true },
    { total: 0.15, totalFromProvider: true },
    { total: 0.25 },
  ])
    log.record({ ...sample, usage: { ...usage, cost } })
  expect(catalog.getModel).toHaveBeenCalledTimes(1)
  expect(log.snapshot().map((r) => r.costSource)).toEqual([
    "catalog",
    "provider",
    "provider",
    "catalog",
  ])
  expect(log.cost()).toMatchObject({ measured: 4, priced: 4, reported: 2 })
  expect(log.cost().usd).toBeCloseTo(0.400024, 9)
})

it("counts priced requests outside the window and excludes invalid prices", () => {
  const log = new RequestUsageLog()
  for (let i = 0; i < 129; i++)
    log.record({ ...sample, usage: { ...sample.usage, cost: { total: 0.5 } } })
  for (const total of [-1, NaN, Infinity, 0])
    log.record({ ...sample, usage: { ...sample.usage, cost: { total } } })
  expect(log.snapshot()).toHaveLength(128)
  expect(log.snapshot().at(-1)?.costUsd).toBeUndefined()
  expect(log.cost()).toEqual({
    measured: 133,
    priced: 129,
    reported: 0,
    usd: 64.5,
  })
})
