import { it, expect, vi, afterEach } from "vitest"
import { ReplyStream, splitReply } from "./agent-stream"

afterEach(() => vi.unstubAllGlobals())

it("coalesces visible deltas and keeps unpainted text through tool boundaries", () => {
  const request = vi.fn(() => 1),
    cancel = vi.fn(),
    paint = vi.fn()
  vi.stubGlobal("requestAnimationFrame", request)
  vi.stubGlobal("cancelAnimationFrame", cancel)
  const reply = new ReplyStream()
  reply.append("hidden")
  expect(request).not.toHaveBeenCalled()
  const unsubscribe = reply.subscribe(paint)
  reply.append("A")
  reply.append("B")
  expect(request).toHaveBeenCalledTimes(1)
  expect(reply.snapshot()).toBe("hiddenAB")
  reply.cancel()
  expect(cancel).toHaveBeenCalledWith(1)
  unsubscribe()
})
it("reuses completed Markdown without splitting open fences on blank lines", () => {
  const paragraph = "text ".repeat(180) + "\n\n"
  const fence = "~~~ts\n" + "line\n\n".repeat(190)
  const text = paragraph + fence
  const prefix = splitReply(text)
  expect(prefix.blocks).toEqual([paragraph])
  expect(splitReply(text + "more", prefix)).toBe(prefix)
  const complete = text + "~~~\n\nnext"
  const next = splitReply(complete, prefix)
  expect(next.blocks).toEqual([paragraph, fence + "~~~\n\n"])
  expect(complete.slice(next.end)).toBe("next")
})
