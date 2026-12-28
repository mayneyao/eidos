import type { AgentSessionActivity } from "@eidos.space/plugin-sdk"
import { activityStream } from "../../main/agent/activity-stream"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { validPiCommand, type PiEvent } from "../../shared/agent/pi"
import type { SessionRequest } from "../../shared/agent/pi"
import { SessionRouter } from "../../main/agent/session-router"
import { queryRecords } from "./messages"

it("pairs IDs with the corresponding values on each model query page", () => {
  const page = {
    columns: ["任务"],
    total: 3,
    rowIds: ["z", "a"],
    rows: [["同步"], ["筛选"]],
  }
  expect(queryRecords(JSON.stringify(page))).toEqual({
    columns: page.columns,
    total: 3,
    rows: [
      { rowId: "z", values: ["同步"] },
      { rowId: "a", values: ["筛选"] },
    ],
  })
  expect(() =>
    queryRecords(JSON.stringify({ ...page, rowIds: ["a"] }))
  ).toThrow(/IDs/)
})

const sessionTools = [
  "session_create",
  "session_read",
  "session_search",
  "session_send",
  "subagent",
]
// Sorted tool-name lists place space_transcribe between session_send and
// subagent; normal (non-inspection) runs advertise it, inspection-only and
// delegated runs do not.
const sessionToolsWithTranscribe = [
  ...sessionTools.slice(0, 4),
  "space_transcribe",
  "subagent",
]

it("rejects renderer attempts to override session paths or exceed attachment bounds", () => {
  const image = { type: "image" as const, mimeType: "image/png", data: "YWJj" }
  const steer = { type: "steer" as const, id: "one", text: "", images: [image] }
  expect(validPiCommand(steer)).toBe(true)
  expect(validPiCommand({ ...steer, images: Array(5).fill(image) })).toBe(false)
  expect(
    validPiCommand({ ...steer, images: [{ ...image, data: "not-base64!!" }] })
  ).toBe(false)
  expect(
    validPiCommand({
      ...steer,
      images: [{ ...image, mimeType: "image/svg+xml" }],
    })
  ).toBe(false)
  expect(
    validPiCommand({
      ...steer,
      images: [{ ...image, data: "A".repeat(7 * 1024 * 1024) }],
    })
  ).toBe(false)
  expect(validPiCommand({ type: "steer", id: "one", text: "hello" })).toBe(true)
  expect(
    validPiCommand({ type: "steer", id: "one", text: "/skill:plugin" })
  ).toBe(false)
  expect(
    validPiCommand({ type: "steer", id: "one", text: "x".repeat(16001) })
  ).toBe(false)
  expect(
    validPiCommand(Object.assign({ type: "start" as const }, { cwd: "/" }))
  ).toBe(false)
  expect(
    validPiCommand({
      type: "send",
      text: "hello",
      model: "a",
      attachment: { name: "file", content: "x".repeat(128001) },
    })
  ).toBe(false)
})
it("extracts web query and source summaries without URL credentials or retrieved content", async () => {
  const { describeTool } = await import("./messages")
  const { webResponse } = await import("./pi-web-activity")
  const search = describeTool("a", "web_search", {
    queries: ["SQLite", "docs"],
  })
  expect(search.target).toEqual("SQLite · docs")
  const url = "https://user:private@example.com/path?token=secret"
  expect(
    webResponse(search, { totalResults: 2 }, [
      { text: "Source: A (" + url + ")\nSource: B (" + url + ")" },
    ])
  ).toEqual({ domains: ["example.com"], webCount: 2 })
  const fetch = describeTool("b", "fetch_content", {
    urls: [url, "file:///private", "https://sqlite.org/test"],
  })
  expect(fetch).toMatchObject({
    target: "example.com",
    domains: ["example.com", "sqlite.org"],
  })
  expect(webResponse(fetch, { successful: 0 }, [])).toMatchObject({
    status: "failed",
  })
  expect(describeTool("c", "source_check", { claim: "test" }).target).toEqual(
    "test"
  )
})
it("previews commands and search scopes without leaking tool payloads", async () => {
  const { describeTool } = await import("./messages")
  const shell = (command: string) =>
    describeTool("a", "bash", { command }).target
  expect(shell("git status --short")).toBe("git status --short")
  expect(shell("cat <<EOF\nprivate body\nEOF")).toBe("cat <<EOF …")
  expect(shell("curl -H 'Authorization: Bearer private' host")).toBe("")
  expect(shell("FOO=private pnpm test")).not.toContain("private")
  expect(
    describeTool("b", "grep", { pattern: "filter", path: "src", glob: "*.ts" })
  ).toMatchObject({ target: "filter", scope: "src / *.ts" })
  expect(
    describeTool("c", "organize", {
      action: "move",
      paths: ["App.dmg"],
      folder: "DMG",
    }).target
  ).toBe("App.dmg → DMG")
})
it("replays saved edits and creates as host-only diffs without reviving undo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-replay-"))
  try {
    vi.stubEnv("PI_CODING_AGENT_DIR", dir)
    vi.stubEnv("PI_OFFLINE", "1")
    const { PiAgent } = await import("./pi-worker")
    const id = "01a27064-0000-7000-8000-000000000000"
    const createdId = "01a27064-0000-7000-8000-000000000001"
    const content = "# Original private text\n"
    await writeFile(join(dir, "daily.md"), "later manual changes")
    const timestamp = new Date().toISOString()
    const patch = "--- a.html\n+++ a.html\n@@ -1 +1 @@\n-old\n+private detail\n"
    const messages = [
      { role: "user", content: "edit", timestamp: Date.now() },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "edit1",
            name: "edit",
            arguments: { path: "a.html" },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "edit1",
        toolName: "edit",
        isError: false,
        details: { changeId: id, patch },
        content: [],
      },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "write1",
            name: "write",
            arguments: { path: "daily.md", content },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "write1",
        toolName: "write",
        isError: false,
        details: { changeId: createdId },
        content: [],
      },
      { role: "assistant", content: [{ type: "text", text: "ok" }] },
    ]
    await mkdir(join(dir, "sessions"))
    await writeFile(
      join(dir, "sessions", id + ".jsonl"),
      [
        { type: "session", version: 3, id, timestamp, cwd: dir },
        ...messages.map((message, i) => ({
          type: "message",
          id: String(i + 1),
          parentId: i ? String(i) : null,
          timestamp,
          message,
        })),
      ]
        .map((entry) => JSON.stringify(entry))
        .join("\n") + "\n"
    )
    const emit = vi.fn()
    await new PiAgent(dir, join(dir, "sessions"), emit).run({
      type: "open",
      id,
    })
    const [event, changes] = emit.mock.calls.at(-1)!
    expect(event.type).toBe("ready")
    expect(JSON.stringify(event)).not.toContain("private detail")
    expect(JSON.stringify(event)).not.toContain("Original private text")
    expect(changes.entries).toEqual([
      [
        createdId,
        {
          path: "daily.md",
          status: "recorded",
          diff: { kind: "text", before: "", after: content },
        },
      ],
      [
        id,
        { path: "a.html", status: "recorded", diff: { kind: "patch", patch } },
      ],
    ])
  } finally {
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
})

it("streams through Pi, scopes attachments to a single turn and reopens Space history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-pi-"))
  const requests: string[] = []
  const expression = `CONCAT_WS(' / ', "阶段", "类型", "状态")`
  const target = { path: "nsh-migration.eidos", table: "nsh 切片" }
  const field = {
    type: "formula",
    name: "摘要",
    formula: expression,
    displayType: "text",
  }
  const batches = [
    {
      ...target,
      action: "insert_row",
      content: JSON.stringify({ 任务: "single A" }),
    },
    {
      ...target,
      action: "update_row",
      rowId: "a",
      content: JSON.stringify({ 任务: "single B" }),
    },
    {
      ...target,
      action: "insert_rows",
      content: JSON.stringify([{ 任务: "private A" }, { 任务: "private B" }]),
    },
    {
      ...target,
      action: "update_rows",
      content: JSON.stringify([
        { rowId: "a", fields: { 任务: "private C" } },
        { rowId: "b", fields: { 任务: "private D" } },
      ]),
    },
  ]
  const formulaCalls = [
    {
      name: "eidos_query",
      arguments: JSON.stringify({
        ...target,
        previewFormula: { formula: expression },
      }),
    },
    {
      name: "eidos_mutate",
      arguments: JSON.stringify({
        ...target,
        action: "add_field",
        fields: [field],
      }),
    },
    {
      name: "eidos_query",
      arguments: JSON.stringify({ ...target, columns: ["摘要"] }),
    },
    ...batches.map((batch) => ({
      name: "eidos_mutate",
      arguments: JSON.stringify(batch),
    })),
  ]
  const changes: unknown[] = []
  const cleanupCalls: { name: string; arguments: string }[] = []
  const cleanupRequests: unknown[] = []
  const installers = ["Sample.dmg", "Sample (1).DMG"]
  let files = installers
  let finishStep: (() => void) | undefined
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    requests.push(body)
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    const chunk = (delta: unknown, finish_reason: string | null = null) =>
      "data: " +
      JSON.stringify({
        id: "chatcmpl-test",
        model: "test",
        object: "chat.completion.chunk",
        ...(finish_reason
          ? {
              usage: {
                prompt_tokens: 120,
                prompt_tokens_details: { cached_tokens: 96 },
                completion_tokens: 24,
                total_tokens: 144,
              },
            }
          : {}),
        created: 1,
        choices: [{ index: 0, delta, finish_reason }],
      }) +
      "\n\n"
    if (body.includes("Simulate output limit")) {
      res.end(
        chunk({ role: "assistant", reasoning_content: "private reasoning" }) +
          chunk({}, "length") +
          "data: [DONE]\n\n"
      )
      return
    }
    if (body.includes("Wait for cancellation")) {
      res.write(chunk({ role: "assistant", content: "Pending" }))
      return
    }
    if (body.includes("Wait for steering") && !finishStep) {
      res.write(chunk({ role: "assistant", content: "Checking now" }))
      finishStep = () => res.end(chunk({}, "stop") + "data: [DONE]\n\n")
      return
    }
    const build = requests.length === 5 || requests.length === 7
    const inspectImage = requests.length === 11
    const formulaCall = body.includes("拼接阶段类型状态")
      ? formulaCalls.shift()
      : undefined
    const last = JSON.parse(body).messages.at(-1)
    const text =
      typeof last.content === "string"
        ? last.content
        : (last.content?.[0]?.text ?? "")
    if (last.role === "user" && text.startsWith("Count in parallel")) {
      res.end(
        chunk({ role: "assistant" }) +
          chunk({
            tool_calls: ["eidos", "md"].map((ext, index) => ({
              index,
              id: "count_" + ext,
              type: "function",
              function: {
                name: "subagent",
                arguments: JSON.stringify({ message: "Count " + ext }),
              },
            })),
          }) +
          chunk({}, "tool_calls") +
          "data: [DONE]\n\n"
      )
      return
    }
    const count = last.role === "user" && /^Count (md|eidos)$/.test(text)
    const cleanupCall = count
      ? {
          name: "find",
          arguments: JSON.stringify({
            pattern: "**/*." + text.slice(6),
            limit: 1,
          }),
        }
      : cleanupCalls.shift()
    const theme = last.role === "user" && text.includes("Build Neon theme")
    const read =
      theme ||
      requests.length === 1 ||
      build ||
      inspectImage ||
      !!formulaCall ||
      !!cleanupCall
    res.end(
      chunk({ role: "assistant" }) +
        chunk(
          read
            ? {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_" + requests.length,
                    type: "function",
                    function:
                      cleanupCall ??
                      formulaCall ??
                      (theme
                        ? {
                            name: "build_plugin",
                            arguments: JSON.stringify({
                              name: "Neon",
                              kind: "theme",
                              source:
                                ':root[data-theme="light"] { --theme-ink: #010011; } :root[data-theme="dark"] { --theme-ink: #00ffcc; }',
                            }),
                          }
                        : build
                          ? {
                              name: "build_plugin",
                              arguments: JSON.stringify({
                                name: "Timer",
                                ...(requests.length === 5
                                  ? {
                                      kind: "page",
                                      ai: ["generateImage"],
                                      eidosFiles: {
                                        read: true,
                                        write: true,
                                        attachments: true,
                                      },
                                    }
                                  : {
                                      kind: "file",
                                      extensions: [".png", ".jpg"],
                                    }),
                                source: "export default () => {}",
                              }),
                            }
                          : inspectImage
                            ? {
                                name: "read",
                                arguments: JSON.stringify({
                                  path: "assets/gpt.webp",
                                }),
                              }
                            : {
                                name: "read",
                                arguments: JSON.stringify({ path: "notes.md" }),
                              }),
                  },
                ],
              }
            : {
                content:
                  last.role === "tool" && text.startsWith("Total matches:")
                    ? text.split("\n")[0]
                    : "A sample",
              }
        ) +
        chunk({}, read ? "tool_calls" : "stop") +
        "data: [DONE]\n\n"
    )
  })
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const addr = server.address()
    if (!addr || typeof addr === "string") throw new Error("No test port")
    vi.stubEnv("PI_CODING_AGENT_DIR", dir)
    vi.stubEnv("PI_OFFLINE", "1")
    await writeFile(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          fixture: {
            api: "openai-completions",
            baseUrl: "http://127.0.0.1:" + addr.port + "/v1",
            apiKey: "dummy",
            models: [
              { id: "test" },
              { id: "vision", input: ["text", "image"], reasoning: true },
            ],
          },
        },
      })
    )
    const { PiAgent } = await import("./pi-worker")
    const events: PiEvent[] = []
    const image = {
      type: "image",
      mimeType: "image/webp",
      data: "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
    }
    const childReads: boolean[] = []
    const agent = new PiAgent(dir, dir, (e) => events.push(e), {
      postMessage: ({
        id,
        inspectionOnly,
        inventory,
        action,
        paths,
        folder,
        images,
        path,
        options,
        change,
      }: {
        id: number
        inspectionOnly?: boolean
        inventory?: boolean
        action?: string
        paths?: string[]
        folder?: string
        images?: boolean
        path?: string
        options?: unknown
        change?: unknown
      }) => {
        if (inventory || action) {
          if (inventory) childReads.push(!!inspectionOnly)
          cleanupRequests.push(inventory ? "list" : { action, paths, folder })
          agent.receive({
            type: "space-result",
            id,
            result: JSON.stringify(
              inventory
                ? { files, directories: [] }
                : { moves: [], remaining: [], trashed: paths }
            ),
          })
          return
        }
        if (path === target.path) changes.push(change ?? options)
        agent.receive({
          type: "space-result",
          id,
          result:
            path === target.path
              ? JSON.stringify(
                  change
                    ? {
                        saved: true,
                        changeId: "11111111-1111-1111-1111-111111111111",
                        tableId: "tasks",
                        [(change as { action: string }).action.startsWith(
                          "insert"
                        )
                          ? "inserted"
                          : "updated"]: (
                          change as { action: string }
                        ).action.endsWith("_row")
                          ? 1
                          : 2,
                      }
                    : { attachment: { content: "{}" } }
                )
              : images && path === "assets/gpt.webp"
                ? JSON.stringify({ image })
                : "ok",
        })
      },
    })
    await agent.run({ type: "start" })
    await agent.run(
      {
        type: "send",
        model: "fixture/test",
        text: "Summary",
        attachment: { name: "notes.md", content: "private notes" },
      },
      { enabled: [], contextData: "ephemeral reference" }
    )
    expect(requests[0]).toContain("ephemeral reference")
    expect(requests[1]).toContain("ephemeral reference")
    expect(events.filter((e) => e.type === "error")).toEqual([])
    expect(
      JSON.parse(requests[0])
        .tools.map((t: { function: { name: string } }) => t.function.name)
        .sort()
    ).toEqual([
      "eidos_query",
      "find",
      "generate_image",
      "grep",
      "hexis_query",
      "ls",
      "read",
      ...sessionToolsWithTranscribe,
    ])
    expect(requests[0]).not.toContain("private notes")
    const basePrompt = JSON.parse(requests[0]).messages[0].content
    expect(basePrompt).toContain("Current Space")
    expect(basePrompt).toContain("Access: Read-only")
    expect(basePrompt).not.toMatch(
      /eidos_query|eidos_mutate|build_plugin|previewFormula|organize|\.dmg/i
    )
    expect(requests[0]).not.toContain("Inspect the target with eidos_query")
    expect(requests[0]).not.toContain(dir)
    expect(requests[1]).toContain("private notes")
    expect(events).toContainEqual({ type: "turn-model", model: "fixture/test" })
    expect(events).toContainEqual({ type: "delta", text: "A sample" })
    const ready = events.at(-1)
    if (ready?.type !== "ready") throw new Error("No snapshot")
    expect(ready.usage?.requests?.[0]).toMatchObject({
      trigger: "first",
      input: 24,
      cacheRead: 96,
    })
    expect(
      events.some(
        (e) => e.type === "usage" && e.usage.requests?.[0]?.cacheRead === 96
      )
    ).toBe(true)
    expect(ready.usage).toMatchObject({
      automatic: true,
      tokens: 144,
    })
    expect(events.some((e) => e.type === "usage" && e.usage.automatic)).toBe(
      true
    )
    expect(JSON.stringify(ready.messages)).not.toContain("ephemeral reference")
    expect(ready.messages).toMatchObject([
      {
        role: "user",
        text: "Summary",
        turnModel: "fixture/test",
        attachment: "notes.md",
        durationMs: expect.any(Number),
      },
      {
        activity: { name: "read", target: "notes.md", status: "done" },
      },
      { role: "assistant", text: "A sample" },
    ])
    const hits: PiEvent[] = []
    const search = new PiAgent(dir, dir, (e) => hits.push(e))
    for (const [query, index] of [
      ["SAMPLE", 2],
      ["summary", 0],
    ] as const) {
      await search.run({ type: "history", query })
      expect(ready.messages[index].entryId).toBeTruthy()
      expect(hits.at(-1)).toMatchObject({
        type: "history",
        query,
        matches: [
          {
            sessionId: ready.id,
            entryId: ready.messages[index].entryId,
            role: ready.messages[index].role,
            snippet: ready.messages[index].text,
          },
        ],
      })
    }
    for (const query of ["private notes", "notes.md", "read_context"]) {
      await search.run({ type: "history", query })
      expect(hits.at(-1)).toMatchObject({ query, matches: [] })
    }
    expect(
      events.filter((e) => e.type === "tool").map((e) => e.activity.status)
    ).toEqual(["running", "done"])
    await agent.run({ type: "open", id: null })
    expect(events.at(-1)).toMatchObject({ messages: [] })
    await agent.run(
      {
        type: "send",
        model: "fixture/test",
        text: "New question",
        access: "write",
      },
      undefined,
      true
    )
    const workspacePrompt = JSON.parse(requests[2]).messages[0].content
    expect(workspacePrompt).toContain("Access: Workspace")
    expect(workspacePrompt).toContain("Local Graft history: enabled")
    expect(workspacePrompt).toContain("Do not propose or create backup copies")
    expect(requests[2]).not.toContain("private notes")
    const secondChat = events.at(-1)
    if (secondChat?.type !== "ready" || !secondChat.id || !ready.id)
      throw Error("Missing sessions")
    const restarted = new PiAgent(dir, dir, (e) => events.push(e))
    await restarted.run({ type: "start", archived: [secondChat.id] })
    expect(events.at(-1)).toMatchObject({
      id: ready.id,
      messages: ready.messages,
    })
    const empty = new PiAgent(dir, dir, (e) => events.push(e))
    await empty.run({ type: "start", archived: [secondChat.id, ready.id] })
    expect(events.at(-1)).toMatchObject({
      messages: [],
      history: expect.arrayContaining([
        expect.objectContaining({ id: secondChat.id }),
      ]),
    })
    expect(
      JSON.parse(requests[2])
        .tools.map((tool: { function: { name: string } }) => tool.function.name)
        .sort()
    ).toEqual([
      "edit",
      "eidos_mutate",
      "eidos_query",
      "find",
      "generate_image",
      "grep",
      "hexis_mutate",
      "hexis_query",
      "ls",
      "organize",
      "read",
      ...sessionToolsWithTranscribe,
      "write",
    ])
    const orphan = new PiAgent(dir, dir, (e) => events.push(e))
    for (const worker of [orphan, agent]) {
      await worker.run({
        type: "send",
        sessionId: ready.id!,
        model: "fixture/test",
        text: "Do not deliver to the latest chat",
      })
      expect(events.at(-1)).toMatchObject({
        type: "error",
        message: expect.stringContaining("Session changed"),
      })
    }
    await agent.run({ type: "open", id: ready.id })
    expect(events.at(-1)).toMatchObject({ messages: ready.messages })
    const response = agent.run({
      type: "send",
      model: "fixture/test",
      text: "Wait for cancellation",
    })
    await vi.waitFor(
      () => expect(events).toContainEqual({ type: "delta", text: "Pending" }),
      { timeout: 5000 }
    )
    await agent.run({ type: "stop" })
    await response
    const cancelled = events.at(-1)
    if (cancelled?.type !== "ready") throw Error("Missing cancelled turn")
    expect(
      JSON.parse(requests[3])
        .tools.map((t: { function: { name: string } }) => t.function.name)
        .sort()
    ).toEqual([
      "eidos_query",
      "find",
      "generate_image",
      "grep",
      "hexis_query",
      "ls",
      "read",
      ...sessionToolsWithTranscribe,
    ])
    expect(events).toContainEqual({ type: "stopped" })
    expect(events.at(-1)).toMatchObject({ type: "ready" })
    await agent.run({ type: "open", id: null })
    const build = {
      type: "send",
      model: "fixture/test",
      text: "/pite:plugin Build a page for generating posters from prompts",
    } as const
    await agent.run(build)
    expect(
      JSON.parse(requests[4])
        .tools.map((t: { function: { name: string } }) => t.function.name)
        .sort()
    ).toEqual([
      "build_plugin",
      "edit_plugin",
      "eidos_query",
      "find",
      "generate_image",
      "grep",
      "hexis_query",
      "ls",
      "read",
      ...sessionToolsWithTranscribe,
    ])
    const first = events.at(-1)
    if (first?.type !== "ready") throw Error("Expected built plugin")
    expect(first.artifact).toMatchObject({
      revision: 1,
      kind: "page",
      ai: ["generateImage"],
    })
    expect(requests[5]).toContain("Requested model operations: generateImage")
    expect(
      events
        .filter((e) => e.type === "tool-progress")
        .map((e) => e.progress?.phase)
    ).toEqual(expect.arrayContaining(["writing", "compiling", "built"]))
    expect(requests[4]).toContain("await doc.observe")
    expect(requests[4]).toContain("fs.getUrl()")
    expect(requests[4]).toContain("Theme-aware UI for Page and File Views")
    expect(requests[4]).toContain("var(--eidos-background, Canvas)")
    expect(requests[4]).toContain("var(--eidos-surface-selected)")
    expect(requests[4]).toContain("var(--eidos-accent)")
    expect(requests[5]).toContain("Page View, navigation")
    expect(first.skill).toBe("pite:plugin")
    expect(first.messages[0].text).toBe(build.text)
    expect(requests[4]).toContain("Use build_plugin to deliver")
    expect(requests[4]).not.toContain(process.cwd())
    expect(requests[4]).toContain("skills/plugin/references/eidos-files.md")
    expect(requests[4]).not.toContain("readAttachment")
    await agent.run({ type: "open", id: ready.id })
    await agent.run({ type: "open", id: first.id })
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      artifact: {
        ai: ["generateImage"],
        eidosFiles: { read: true, write: true, attachments: true },
      },
      messages: expect.arrayContaining([
        expect.objectContaining({
          activity: expect.objectContaining({
            name: "build_plugin",
            pluginRevision: 1,
            status: "done",
          }),
        }),
      ]),
    })
    await agent.run({ ...build, text: "改成图片打开方式的 File View" })
    expect(JSON.parse(requests[6]).messages[0].content).toContain(
      "skills/plugin/references/eidos-files.md"
    )
    expect(requests[6]).not.toContain("readAttachment")
    expect(requests[6]).not.toContain('variant:"thumbnail"')
    expect(requests[7]).toContain("File View, file/open, read-only: .png, .jpg")
    const second = events.at(-1)
    if (second?.type !== "ready") throw Error("Expected updated plugin")
    expect(second.artifact?.ai).toBeUndefined()
    expect(second.artifact?.eidosFiles).toBeUndefined()
    expect(second.artifact).toMatchObject({
      revision: 2,
      id: first.artifact?.id,
      kind: "file",
      extensions: [".png", ".jpg"],
    })
    await agent.run({ ...build, text: "/chat" })
    expect(events.at(-1)).toMatchObject({ skill: undefined })
    expect(requests).toHaveLength(8)
    await agent.run({ ...build, text: "Hello" })
    expect(
      JSON.parse(requests[8])
        .tools.map((t: { function: { name: string } }) => t.function.name)
        .sort()
    ).toEqual([
      "eidos_query",
      "find",
      "generate_image",
      "grep",
      "hexis_query",
      "ls",
      "read",
      ...sessionToolsWithTranscribe,
    ])
    expect(events.at(-1)).toMatchObject({
      capabilities: {
        "fixture/vision": {
          image: true,
          reasoning: true,
          levels: expect.arrayContaining(["high"]),
        },
        "fixture/test": { image: false, reasoning: false, levels: [] },
      },
    })
    const pasted =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    const attachment = {
      kind: "image" as const,
      name: "assets/gpt.webp",
      content: "{}",
    }
    await agent.run({
      type: "send",
      model: "fixture/test",
      text: "图片是啥",
      attachment,
    })
    expect(requests).toHaveLength(9)
    await agent.run({
      type: "send",
      model: "fixture/vision",
      access: "read",
      thinking: "high",
      text: "图片是啥",
      images: [{ type: "image", mimeType: "image/png", data: pasted }],
      attachment,
    })
    expect(JSON.parse(requests[9]).reasoning_effort).toBe("high")
    expect(JSON.parse(requests[9]).messages.at(-1).content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "image_url",
          image_url: expect.objectContaining({
            url: "data:image/png;base64," + pasted,
          }),
        }),
        expect.objectContaining({
          type: "image_url",
          image_url: expect.objectContaining({
            url: "data:image/webp;base64," + image.data,
          }),
        }),
      ])
    )
    await agent.run({ type: "open", id: null })
    await agent.run({
      type: "send",
      model: "fixture/vision",
      access: "read",
      text: "Describe assets/gpt.webp",
    })
    expect(requests[10]).not.toContain(image.data)
    expect(requests[11]).toContain("data:image/webp;base64," + image.data)
    expect(JSON.stringify(events)).not.toContain(image.data)
    await agent.run({ type: "open", id: null })
    await agent.run({
      type: "send",
      model: "fixture/test",
      access: "write",
      text: "拼接阶段类型状态",
    })
    expect(changes).toMatchObject([
      { ...target, previewFormula: { formula: expression } },
      { ...target, action: "add_field", fields: [field] },
      { ...target, columns: ["摘要"] },
      ...batches,
    ])
    for (const { action } of batches) {
      const activity = expect.objectContaining({
        action,
        status: "done",
        changeId: "11111111-1111-1111-1111-111111111111",
        total: action.endsWith("_row") ? 1 : 2,
        tableId: "tasks",
      })
      expect(events).toContainEqual(
        expect.objectContaining({ type: "tool", activity })
      )
      expect(events.at(-1)).toMatchObject({
        messages: expect.arrayContaining([
          expect.objectContaining({ activity }),
        ]),
      })
    }
    expect(JSON.stringify(events)).not.toContain("private C")
    expect(events.at(-1)).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({
          activity: expect.objectContaining({
            action: "add_formula",
            target: "nsh-migration.eidos / nsh 切片 / 摘要",
            status: "done",
          }),
        }),
      ]),
    })
    await agent.run({ type: "open", id: null })
    const active = agent.run({
      type: "send",
      model: "fixture/vision",
      text: "Wait for steering",
      access: "read",
    })
    await vi.waitFor(() => expect(finishStep).toBeDefined(), { timeout: 3000 })
    const otherEvents: PiEvent[] = []
    const other = new PiAgent(dir, dir, (event) => otherEvents.push(event))
    await other.run({ type: "open", id: ready.id })
    expect(otherEvents.at(-1)).toMatchObject({
      type: "ready",
      id: ready.id,
      messages: cancelled.messages,
    })
    await other.run({ type: "open", id: null })
    expect(otherEvents.at(-1)).toMatchObject({ type: "ready", messages: [] })
    await agent.run({
      type: "steer",
      id: "q1",
      text: "Only the summary",
      images: [{ type: "image", mimeType: "image/png", data: pasted }],
      attachment: { name: "check.md", kind: "text", content: "local draft" },
    })
    finishStep!()
    await active
    expect(events).toContainEqual({
      type: "steered",
      id: "q1",
      imageCount: 1,
      text: "Only the summary",
      attachment: "check.md",
    })
    const steered = JSON.parse(requests.at(-1)!).messages.at(-1)
    expect(steered.role).toBe("user")
    expect(JSON.stringify(steered.content)).toContain("Only the summary")
    expect(JSON.stringify(steered.content)).toContain(
      "data:image/png;base64," + pasted
    )
    expect(JSON.stringify(events)).not.toContain(pasted)
    expect(requests.at(-1)).not.toContain("space_write")
    expect(requests.at(-1)).not.toContain("space_organize")
    expect(events.at(-1)).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: "user",
          text: "Only the summary",
          attachment: "check.md",
        }),
      ]),
    })
    await agent.run({ type: "steer", id: "late", text: "Too late" })
    expect(events.at(-1)).toEqual({ type: "steer-deferred", id: "late" })
    const current = [...events].reverse().find((e) => e.type === "ready")
    if (!current || current.type !== "ready" || !current.id)
      throw Error("Missing session")
    const findInstallers = {
      name: "find",
      arguments: JSON.stringify({ pattern: "*.dmg" }),
    }
    cleanupCalls.push(findInstallers)
    await agent.run({ ...build, text: "列出 dmg", access: "read" })
    cleanupCalls.push(findInstallers, {
      name: "organize",
      arguments: JSON.stringify({ action: "trash", paths: installers }),
    })
    await agent.run({
      ...build,
      text: "帮我清理",
      access: "full",
      fullSessionId: current.id,
    })
    expect(cleanupRequests).toEqual([
      "list",
      "list",
      { action: "trash", paths: installers, folder: "" },
    ])
    const cleanup = JSON.parse(requests.at(-1)!)
    expect(cleanup.messages[0].content).toContain("Access: Full")
    expect(cleanup.messages[0].content).not.toContain("Access: Read-only")
    expect(
      cleanup.tools.find(
        (tool: { function: { name: string } }) =>
          tool.function.name === "organize"
      ).function.description
    ).toContain("system Trash")
    expect(JSON.stringify(cleanup.messages.at(-1))).toContain("trashed")
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      messages: expect.arrayContaining([
        expect.objectContaining({
          activity: expect.objectContaining({
            name: "organize",
            changedPaths: installers,
          }),
        }),
      ]),
    })
    expect(
      JSON.parse(requests.at(-1)!).tools.map(
        (t: { function: { name: string } }) => t.function.name
      )
    ).toContain("bash")
    await agent.run(
      { ...build, text: "Hello", access: "read" },
      undefined,
      false
    )
    const reduced = JSON.parse(requests.at(-1)!).messages[0].content
    expect(reduced).toContain("Access: Read-only")
    expect(reduced).toContain("Local Graft history: disabled")
    expect(reduced).not.toContain("Access: Full")
    expect(
      JSON.parse(requests.at(-1)!).tools.map(
        (t: { function: { name: string } }) => t.function.name
      )
    ).not.toContain("bash")
    await agent.run({ ...build, text: "/pite:plugin Build Neon theme" })
    const themeRequest = JSON.parse(requests.at(-2)!)
    const themeContent = themeRequest.messages.at(-1).content
    const themePrompt =
      typeof themeContent === "string"
        ? themeContent
        : themeContent
            .map((part: { type?: string; text?: string }) =>
              part.type === "text" ? (part.text ?? "") : ""
            )
            .join("")
    expect(themePrompt).toContain('kind="theme"')
    expect(requests.at(-1)).toContain("Install and apply")
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      artifact: { kind: "theme", name: "Neon" },
    })
    await agent.run({ ...build, text: "/pite:plugin" })
    await agent.run({
      ...build,
      text: "/lite:eidos Inspect tables",
      access: "read",
    })
    const tableRequest = JSON.parse(requests.at(-1)!)
    expect(JSON.stringify(tableRequest.messages.at(-1).content)).toContain(
      "Inspect the target with eidos_query"
    )
    expect(
      tableRequest.tools
        .map((tool: { function: { name: string } }) => tool.function.name)
        .sort()
    ).toEqual([
      "eidos_query",
      "find",
      "generate_image",
      "grep",
      "hexis_query",
      "ls",
      "read",
      ...sessionToolsWithTranscribe,
    ])
    expect(events.at(-1)).toMatchObject({ type: "ready", skill: "pite:eidos" })
    await agent.run(
      { ...build, text: "/brief notes", access: "read" },
      { enabled: ["brief"], body: "Summarize in three lines." }
    )
    const brief = JSON.parse(requests.at(-1)!)
    expect(JSON.stringify(brief.messages.at(-1))).toContain(
      "Summarize in three lines."
    )
    expect(brief.tools).toEqual(tableRequest.tools)
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      skill: "brief",
      messages: expect.arrayContaining([
        expect.objectContaining({ text: "/brief notes" }),
      ]),
    })
    const count = requests.length
    await agent.run(build, { enabled: ["brief"] })
    expect(events.at(-1)).toMatchObject({ type: "error" })
    expect(requests).toHaveLength(count)
    await agent.run({ ...build, text: "/chat" })
    expect(events.at(-1)).toMatchObject({ skill: undefined })
    const ids = [ready.id, secondChat.id]
    await agent.run({
      ...build,
      text: "/pite:skill-creator",
      access: "read",
    })
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      skill: "pite:skill-creator",
    })
    const creator = JSON.parse(requests.at(-1)!)
    expect(creator.tools).toEqual(tableRequest.tools)
    expect(JSON.stringify(creator.messages.at(-1))).toContain(
      "standalone SKILL.md"
    )
    await agent.run(
      { ...build, text: "/eidos notes", access: "read" },
      {
        enabled: ["eidos"],
        folder: "eidos",
        body: "Check linked notes.",
      }
    )
    expect(requests.at(-1)).toContain("~/.eidos/agent/skills/eidos/SKILL.md")
    expect(events.at(-1)).toMatchObject({ skill: "eidos" })
    await agent.run(
      { ...build, text: "/space:eidos notes", access: "read" },
      { enabled: ["space:eidos"], folder: "eidos", body: "Space instructions." }
    )
    expect(requests.at(-1)).toContain("./.agents/skills/eidos/SKILL.md")
    expect(events.at(-1)).toMatchObject({ skill: "space:eidos" })
    await agent.run(
      { ...build, text: "/plugin install", access: "read" },
      {
        enabled: ["plugin", "pite:plugin"],
        folder: "plugin",
        body: "Global instructions.",
      }
    )
    expect(events.at(-1)).toMatchObject({ skill: "plugin" })
    expect(JSON.parse(requests.at(-1)!).tools).toEqual(tableRequest.tools)
    await agent.run({ ...build, text: "/pite:chat" })
    expect(events.at(-1)).toMatchObject({ skill: undefined })
    const before = requests.length
    cleanupCalls.push({
      name: "subagent",
      arguments: JSON.stringify({ message: "Review only these words" }),
    })
    await agent.run({ ...build, text: "Get a temporary opinion" })
    expect(requests[before + 1]).toContain("Review only these words")
    expect(requests[before + 1]).not.toContain("Global instructions.")
    const inspectionTools = tableRequest.tools.filter(
      (tool: { function: { name: string } }) =>
        !sessionTools.includes(tool.function.name) &&
        tool.function.name !== "generate_image" &&
        // Inspection-only subagents cannot call space_transcribe.
        tool.function.name !== "space_transcribe"
    )
    expect(JSON.parse(requests[before + 1]).tools).toEqual(inspectionTools)
    expect(requests[before + 2]).toContain("A sample")
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      messages: expect.arrayContaining([
        expect.objectContaining({
          activity: expect.objectContaining({
            name: "subagent",
            answer: expect.stringContaining("A sample"),
          }),
        }),
      ]),
    })
    files = [
      "root.eidos",
      "sub/data.EIDOS",
      ...Array.from({ length: 1005 }, (_, i) => "sub/" + i + ".md"),
    ]
    const start = requests.length
    const from = events.length
    await agent.run({
      ...build,
      access: "full",
      fullSessionId: current.id,
      text: "Count in parallel",
    })
    const factory = activityStream(41, "test-space")
    factory.update(0, {
      type: "ready",
      id: current.id,
      history: [],
      messages: [],
      models: [],
    })
    for (const e of events.slice(from)) factory.update(0, e)
    const observed: AgentSessionActivity[] = []
    const unsub = factory.subscribe((sessions) => observed.push(...sessions))
    const [snapshot] = observed
    expect(snapshot.running).toBe(false)
    expect(
      snapshot.steps.filter((s) => s.kind === "subagent").map((s) => s.status)
    ).toEqual(["running", "running", "done", "done"])
    const workers = new Set(
      snapshot.steps.filter((s) => s.kind === "search").map((s) => s.worker)
    )
    expect(workers.size).toBe(2)
    expect(workers.has(0)).toBe(false)
    expect(JSON.stringify(snapshot)).not.toMatch(
      /Count in parallel|1005|root.eidos|Total matches/
    )
    unsub()
    factory.update(0, null)
    const tasks = events
      .slice(from)
      .flatMap((e) => (e.type === "tool" ? [e.activity] : []))
    expect(
      tasks
        .filter((task) => !task.steps || task.status !== "running")
        .map((task) => task.status)
    ).toEqual(["running", "running", "done", "done"])
    expect(
      tasks.some(
        (task) => task.status === "running" && task.steps?.[0]?.total === 1005
      )
    ).toBe(true)
    expect(childReads.slice(-2)).toEqual([true, true])
    const turns = requests.slice(start).map((r) => JSON.parse(r))
    expect(turns).toHaveLength(6)
    for (const child of turns.slice(1, -1)) {
      expect(child.tools).toEqual(inspectionTools)
      expect(child.messages[0].content).toContain("Access: Read-only")
      expect(child.messages[0].content).not.toContain("Access: Full")
      expect(JSON.stringify(child.messages)).not.toContain("Count in parallel")
    }
    const replies = JSON.stringify(turns.at(-1).messages.slice(-2))
    expect(replies).toContain("Total matches: 2")
    expect(replies).toContain("Total matches: 1005")
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      messages: expect.arrayContaining(
        [2, 1005].map((total) =>
          expect.objectContaining({
            activity: expect.objectContaining({
              name: "subagent",
              steps: [
                expect.objectContaining({
                  name: "find",
                  status: "done",
                  total,
                }),
              ],
            }),
          })
        )
      ),
    })
    files = installers
    cleanupCalls.push({
      name: "session_read",
      arguments: JSON.stringify({
        sessionId: ready.id,
        entryId: ready.messages[0].entryId,
      }),
    })
    await agent.run({ ...build, text: "Read linked chat" })
    expect(
      JSON.stringify(JSON.parse(requests.at(-1)!).messages.at(-1))
    ).toContain("Summary")
    await agent.run(
      { ...build, text: "Delegated" },
      { enabled: [], delegated: true }
    )
    expect(
      JSON.parse(requests.at(-1)!)
        .tools.map((tool: { function: { name: string } }) => tool.function.name)
        .sort()
    ).toEqual(["eidos_query", "find", "grep", "hexis_query", "ls", "read"])
    const router = new SessionRouter()
    const logs: PiEvent[] = []
    const parentLog: PiEvent[] = []
    let childId: string | null = null
    let parentId: string | null = null
    const parent = new PiAgent(
      dir,
      dir,
      (event) => {
        parentLog.push(event)
        if (event.type === "ready") parentId = event.id
      },
      {
        postMessage: (request: SessionRequest) => {
          router.request(
            parent,
            "space",
            1,
            parentId!,
            build.model,
            request,
            (event) => {
              if (event.type !== "assignment") return
              const child = new PiAgent(dir, dir, (data) => logs.push(data))
              void child
                .run({ type: "open", id: event.assignment.target ?? null })
                .then(async () => {
                  const loaded = logs.at(-1)
                  if (loaded?.type !== "ready") throw Error("Child not ready")
                  childId = loaded.id
                  const cmd = router.accept(
                    event.assignment.token,
                    child,
                    1,
                    "space",
                    childId,
                    !loaded.messages.length
                  )
                  await child.run(cmd, { delegated: true, enabled: [] })
                  router.end(child, logs.at(-1))
                })
            },
            (result) =>
              parent.receive({ type: "space-result", id: request.id, result })
          )
        },
      }
    )
    await parent.run({ type: "open", id: null })
    cleanupCalls.push({
      name: "session_create",
      arguments: JSON.stringify({ message: "Review figures" }),
    })
    await parent.run({ ...build, text: "Delegate to another chat" })
    expect(childId).toBeTruthy()
    expect(childId).not.toBe(parentId)
    expect(parentLog.at(-1)).toMatchObject({
      type: "ready",
      messages: expect.arrayContaining([
        expect.objectContaining({
          activity: expect.objectContaining({
            sessionId: childId,
            status: "done",
          }),
        }),
      ]),
    })
    expect(
      JSON.stringify(JSON.parse(requests.at(-1)!).messages.at(-1))
    ).toContain("completed")
    const originalChild = childId
    cleanupCalls.push({
      name: "session_send",
      arguments: JSON.stringify({
        sessionId: childId,
        message: "Check totals",
      }),
    })
    await parent.run({ ...build, text: "Follow up" })
    expect(childId).toBe(originalChild)
    expect(logs.at(-1)).toMatchObject({
      type: "ready",
      messages: expect.arrayContaining([
        expect.objectContaining({
          text: expect.stringContaining("Review figures"),
          fromSession: parentId,
        }),
        expect.objectContaining({
          text: expect.stringContaining("Check totals"),
          fromSession: parentId,
        }),
      ]),
    })
    const notifications: SessionRequest[] = []
    const side = new PiAgent(dir, dir, () => {}, {
      postMessage: (request: SessionRequest) => {
        notifications.push(request)
        side.receive({
          type: "space-result",
          id: request.id,
          result: JSON.stringify({
            status: "queued",
            sessionId: request.target,
          }),
        })
      },
    })
    await side.run({ type: "open", id: null })
    cleanupCalls.push({
      name: "session_send",
      arguments: JSON.stringify({
        sessionId: "parent",
        message: "Review URL fields",
      }),
    })
    await side.run({
      ...build,
      parentSessionId: originalChild!,
      text: "通知主会话",
    })
    expect(notifications).toEqual([
      expect.objectContaining({
        notify: true,
        target: originalChild,
        message: "Review URL fields",
      }),
    ])
    await other.run({ type: "delete-archived", ids })
    expect(otherEvents.at(-1)).toEqual({
      type: "archive-result",
      deleted: ids,
      failed: false,
    })
    const reopened = new PiAgent(dir, dir, (e) => otherEvents.push(e))
    await reopened.run({ type: "history" })
    const history = otherEvents.at(-1)
    if (history?.type !== "history") throw Error("Missing quick open history")
    await reopened.run({ type: "start" })
    const after = otherEvents.at(-1)
    if (after?.type !== "ready") throw Error("Missing history")
    expect(history.history).toEqual(after.history)
    expect(after.history.length).toBeGreaterThan(0)
    expect(after.history.some((item) => ids.includes(item.id))).toBe(false)
    await reopened.run({ type: "open", id: ready.id })
    expect(otherEvents.at(-1)).toMatchObject({ type: "ready", messages: [] })
    await reopened.run({ type: "delete-archived", ids: ["../models.json"] })
    expect(otherEvents.at(-1)).toMatchObject({ deleted: [], failed: true })
    await reopened.run({ type: "open", id: null })
    await reopened.run({ ...build, text: "/pite:plugin Simulate output limit" })
    const limited = otherEvents.at(-1)
    if (limited?.type !== "ready" || !limited.id)
      throw Error("Missing limited session")
    expect(limited.truncated).toBe(true)
    expect(limited.usage?.requests?.at(-1)?.truncated).toBe(true)
    expect(JSON.stringify(limited.messages)).not.toContain("private reasoning")
    await reopened.run({ type: "open", id: null })
    await reopened.run({ type: "open", id: limited.id })
    expect(otherEvents.at(-1)).toMatchObject({
      type: "ready",
      truncated: true,
      skill: "pite:plugin",
    })
  } finally {
    server.closeAllConnections()
    server.close()
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
