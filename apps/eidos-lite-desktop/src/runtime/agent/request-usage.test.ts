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
