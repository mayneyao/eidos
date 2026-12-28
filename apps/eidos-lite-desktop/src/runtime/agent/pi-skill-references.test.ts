import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import type { PiEvent } from "../../shared/agent/pi"
import {
  builtinSkillName,
  readBundledSkillFile,
  resolveBundledSkillReference,
} from "./pi-skill-references"
import type * as WorkerModule from "./pi-worker"

function messageText(
  content: string | Array<{ type?: string; text?: string }> | undefined
) {
  return typeof content === "string"
    ? content
    : (content ?? [])
        .map((part) => (part.type === "text" ? (part.text ?? "") : ""))
        .join("")
}

it("exposes only the active built-in skill's bundled references", async () => {
  expect(
    resolveBundledSkillReference(
      "pite:plugin",
      "skills/plugin/references/eidos-files.md"
    )
  ).toEqual({ name: "plugin", file: "references/eidos-files.md" })
  expect(
    resolveBundledSkillReference("lite:plugin", "references/models.md")
  ).toEqual({ name: "plugin", file: "references/models.md" })
  // Pre-rename command from older sessions/preferences still resolves.
  expect(builtinSkillName("pite:xmeta")).toBe("hexis")
  expect(builtinSkillName("lite:xmeta")).toBe("hexis")
  for (const active of [undefined, "pite:eidos", "space:plugin", "plugin"]) {
    expect(
      resolveBundledSkillReference(
        active,
        "skills/plugin/references/eidos-files.md"
      )
    ).toBeUndefined()
  }
  for (const path of [
    "skills/plugin/SKILL.md",
    "skills/plugin/references/unknown.md",
    "skills/eidos/references/eidos-files.md",
    "../references/eidos-files.md",
    "/skills/plugin/references/eidos-files.md",
  ])
    expect(resolveBundledSkillReference("pite:plugin", path)).toBeUndefined()

  const skill = await readBundledSkillFile("plugin", "SKILL.md")
  expect(skill).toContain("skills/plugin/references/eidos-files.md")
  expect(skill).not.toContain("STALE_REVISION")
  expect(
    await readBundledSkillFile("plugin", "references/eidos-files.md")
  ).toContain("STALE_REVISION")
  await expect(
    readBundledSkillFile("plugin", "references/unknown.md")
  ).rejects.toThrow("Unavailable bundled skill file")
})

it("ships /pite:hexis from the shared Pite source", async () => {
  expect(builtinSkillName("pite:hexis")).toBe("hexis")
  expect(builtinSkillName("/hexis")).toBeUndefined()
  const skill = await readBundledSkillFile("hexis", "SKILL.md")
  expect(skill).toContain("name: hexis")
  expect(skill).toContain("hexis_query")
  expect(skill).toContain("hexis_mutate")
  await expect(
    readBundledSkillFile("hexis", "references/unknown.md")
  ).rejects.toThrow("Unavailable bundled skill file")
  // hexis has no Lite-local copy; the bundled read resolves to the shared
  // Pite source in the source tree.
  const shared = await readFile(
    new URL(
      "../../../../../packages/pite/skills/hexis/SKILL.md",
      import.meta.url
    ),
    "utf8"
  )
  expect(skill).toBe(shared)
})

it("reads a bundled reference on demand in Read access and denies it after the skill exits", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-skill-reference-"))
  const requests: string[] = []
  const hostRequests: Array<{ type?: string; path?: string }> = []
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    requests.push(body)
    const parsed = JSON.parse(body) as {
      messages: Array<{
        role: string
        content?: string | Array<{ type?: string; text?: string }>
      }>
    }
    const last = parsed.messages.at(-1)
    const text = messageText(last?.content)
    const wantsRead =
      last?.role === "user" && /Load the Eidos reference|After exit/.test(text)
    const delta = wantsRead
      ? {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call-reference",
              type: "function",
              function: {
                name: "read",
                arguments: JSON.stringify({
                  path: "skills/plugin/references/eidos-files.md",
                }),
              },
            },
          ],
        }
      : {
          role: "assistant",
          content: last?.role === "tool" ? "Reference step complete" : "Ready",
        }
    const chunk = (data: unknown, finish: string | null) =>
      "data: " +
      JSON.stringify({
        id: "chatcmpl-reference",
        model: "test",
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: data, finish_reason: finish }],
      }) +
      "\n\n"
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    res.end(
      chunk(delta, null) +
        chunk({}, wantsRead ? "tool_calls" : "stop") +
        "data: [DONE]\n\n"
    )
  })
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (!address || typeof address === "string") throw Error("No test port")
    vi.stubEnv("PI_CODING_AGENT_DIR", dir)
    vi.stubEnv("PI_OFFLINE", "1")
    await writeFile(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          fixture: {
            api: "openai-completions",
            baseUrl: "http://127.0.0.1:" + address.port + "/v1",
            apiKey: "dummy",
            models: [{ id: "test" }],
          },
        },
      })
    )
    const { PiAgent }: typeof WorkerModule = await import("./pi-worker")
    const events: PiEvent[] = []
    const agent = new PiAgent(
      dir,
      join(dir, "sessions"),
      (event) => events.push(event),
      {
        postMessage: (payload: {
          id: number
          type?: string
          path?: string
        }) => {
          if (payload.type !== "space-read") return
          hostRequests.push(payload)
          agent.receive({
            type: "space-result",
            id: payload.id,
            result: "NOT_FOUND",
          })
        },
      },
      dir
    )
    await agent.run({ type: "open", id: null })
    const opened = events.at(-1)
    if (opened?.type !== "ready" || !opened.models.includes("fixture/test"))
      throw Error("Missing fixture model")
    const send = {
      type: "send",
      model: "fixture/test",
      access: "read",
    } as const

    await agent.run({
      ...send,
      text: "/pite:plugin Create a synthetic timer",
    })
    expect(requests).toHaveLength(1)
    const first = JSON.parse(requests[0]) as {
      messages: Array<{
        role: string
        content?: string | Array<{ type?: string; text?: string }>
      }>
    }
    const firstUser = messageText(first.messages.at(-1)?.content)
    expect(firstUser).toContain(
      '<skill name="pite:plugin" location="skills/plugin/SKILL.md">'
    )
    expect(firstUser).toContain("skills/plugin/references/eidos-files.md")
    expect(requests[0]).not.toContain("STALE_REVISION")
    expect(requests[0]).not.toContain("`readAttachment` returns")
    expect(hostRequests).toEqual([])

    await agent.run({ ...send, text: "Load the Eidos reference" })
    expect(requests).toHaveLength(3)
    expect(requests[2]).toContain("STALE_REVISION")
    expect(hostRequests).toEqual([])
    expect(events.at(-1)).not.toMatchObject({ type: "error" })

    await agent.run({ ...send, text: "/pite:chat" })
    expect(events.at(-1)).toMatchObject({ type: "ready", skill: undefined })
    const beforeExit = requests.length
    await agent.run({ ...send, text: "After exit load the same path" })
    expect(requests).toHaveLength(beforeExit + 2)
    expect(hostRequests).toEqual([
      expect.objectContaining({
        type: "space-read",
        path: "skills/plugin/references/eidos-files.md",
      }),
    ])
    expect(requests.at(-1)).toContain("NOT_FOUND")
  } finally {
    vi.unstubAllEnvs()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
    await rm(dir, { recursive: true, force: true })
  }
})
