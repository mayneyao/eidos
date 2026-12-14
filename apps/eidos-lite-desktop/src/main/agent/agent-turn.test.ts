import { expect, it } from "vitest"
import { prepareAgentSend, type TurnOwner } from "./agent-turn"

const send = {
  type: "send",
  sessionId: "a",
  text: "test",
  model: "fixture",
} as const
const enabled = async () => true
const skills = { enabled: [] }

function deferredSkills() {
  let resolve!: (value: typeof skills) => void
  const promise = new Promise<typeof skills>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

it("stops a delayed send without clearing its replacement or losing new dirty paths", async () => {
  const owner: TurnOwner = { sessionId: "a" }
  const first = deferredSkills()
  const second = deferredSkills()
  const pending = prepareAgentSend(
    owner,
    send,
    () => true,
    () => first.promise,
    enabled
  )
  owner.pending = undefined
  const next = prepareAgentSend(
    owner,
    send,
    () => true,
    () => second.promise,
    enabled
  )
  first.resolve(skills)
  expect(await pending).toBeUndefined()
  Object.assign(owner.pending!, { dirtyPaths: ["draft.md"] })
  second.resolve(skills)
  expect((await next)?.command.dirtyPaths).toEqual(["draft.md"])
  expect(owner.pending).toBeUndefined()
})

it("drops disposed workers and refuses disabled or changed sessions", async () => {
  const owner = { sessionId: "a" }
  expect(
    await prepareAgentSend(
      owner,
      send,
      () => false,
      async () => skills,
      enabled
    )
  ).toBeUndefined()
  await expect(
    prepareAgentSend(
      owner,
      send,
      () => true,
      async () => skills,
      async () => false
    )
  ).rejects.toThrow("disabled")
  await expect(
    prepareAgentSend(
      owner,
      send,
      () => true,
      async () => {
        owner.sessionId = "b"
        return skills
      },
      enabled
    )
  ).rejects.toThrow("Session changed")
})
