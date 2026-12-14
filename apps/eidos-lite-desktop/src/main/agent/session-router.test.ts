import { it, expect, vi } from "vitest"
import { SessionRouter } from "./session-router"

it("acknowledges a main-chat notification once and keeps it pending after side chat disposal", () => {
  const router = new SessionRouter(),
    side = {},
    main = {},
    emit = vi.fn(),
    reply = vi.fn()
  router.request(
    side,
    "space",
    1,
    "side",
    "test",
    {
      type: "session-request",
      id: 1,
      notify: true,
      target: "main",
      message: "Review URLs",
    },
    emit,
    reply
  )
  expect(reply).toHaveBeenCalledExactlyOnceWith(
    JSON.stringify({ status: "queued", sessionId: "main" })
  )
  router.end(side)
  const token = emit.mock.calls[0][0].assignment.token
  expect(router.accept(token, main, 1, "space", "main", false)).toMatchObject({
    access: "read",
    text: "@[Session](session:side)\nReview URLs",
  })
  router.end(main)
  expect(emit).toHaveBeenLastCalledWith({ type: "assignment-end", token })
  expect(reply).toHaveBeenCalledOnce()
})

it("reports unavailable targets once and only from the assigned window and Space", () => {
  const router = new SessionRouter(),
    notify = vi.fn(),
    reply = vi.fn()
  router.request(
    {},
    "s",
    1,
    "a",
    "fixture",
    { type: "session-request", id: 1, target: "b", message: "check" },
    notify,
    reply
  )
  const { token } = notify.mock.calls[0][0].assignment
  router.decline(token, 2, "s")
  router.decline(token, 1, "other")
  expect(reply).not.toHaveBeenCalled()
  router.decline(token, 1, "s")
  router.decline(token, 1, "s")
  expect(reply).toHaveBeenCalledExactlyOnceWith("Session unavailable")
})

it("binds a single delivery to the sender, space and target and returns only the final answer", () => {
  const router = new SessionRouter(),
    parent = {},
    child = {},
    notify = vi.fn(),
    reply = vi.fn()
  const request = {
    type: "session-request" as const,
    id: 1,
    target: "b",
    message: "read notes",
  }
  router.request(parent, "s", 1, "a", "fixture", request, notify, reply)
  const token = notify.mock.calls[0][0].assignment.token
  for (const check of [
    () => router.accept(token, child, 1, "wrong", "b", true),
    () => router.accept(token, child, 1, "s", "wrong", true),
    () => router.accept(token, child, 2, "s", "b", true),
    () => router.accept(token, parent, 1, "s", "b", true),
  ])
    expect(check).toThrow()
  expect(router.accept(token, child, 1, "s", "b", false)).toMatchObject({
    sessionId: "b",
    access: "read",
    model: "fixture",
    text: "@[Session](session:a)\nread notes",
  })
  expect(() => router.accept(token, child, 1, "s", "b", false)).toThrow()
  const blocked = vi.fn()
  router.request(
    child,
    "s",
    1,
    "b",
    "fixture",
    { ...request, target: "a" },
    notify,
    blocked
  )
  expect(blocked).toHaveBeenCalledWith("Delegation unavailable")
  router.end(child, {
    type: "ready",
    id: "b",
    messages: [
      { role: "user", text: "private" },
      { role: "assistant", text: "result" },
    ],
    models: [],
    history: [],
  })
  router.end(parent)
  expect(reply).toHaveBeenCalledTimes(1)
  expect(JSON.parse(reply.mock.calls[0][0])).toEqual({
    sessionId: "b",
    status: "completed",
    text: "result",
  })
  expect(notify).toHaveBeenLastCalledWith({ type: "assignment-end", token })
})
it("rejects a cancelled or expired delivery and reports child failure", () => {
  const router = new SessionRouter(),
    parent = {},
    child = {},
    notify = vi.fn(),
    reply = vi.fn()
  const create = () =>
    router.request(
      parent,
      "s",
      1,
      "a",
      "fixture",
      { type: "session-request", id: 1, message: "work" },
      notify,
      reply
    )
  create()
  router.end(parent)
  expect(() =>
    router.accept(
      notify.mock.calls[0][0].assignment.token,
      child,
      1,
      "s",
      "b",
      true
    )
  ).toThrow()
  create()
  const token = notify.mock.calls[2][0].assignment.token
  expect(() => router.accept(token, child, 1, "s", "b", false)).toThrow()
  router.accept(token, child, 1, "s", "b", true)
  router.end(child, { type: "error", message: "private" })
  expect(reply).toHaveBeenLastCalledWith("Session task failed or stopped")
})
