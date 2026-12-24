import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { compileDraft } from "../../main/agent/plugins/agent-plugin"
import type { PiEvent } from "../../shared/agent/pi"
import type { PluginDraft } from "../../shared/agent/agent-plugin"
import { patchPlugin, writingProgress } from "./plugin-build"

const oldText = "ctx.subscriptions.add(doc.observe(render))"
const newText =
  "const {snapshot,subscription}=await doc.observe(render); ctx.subscriptions.add(subscription); render(snapshot)"
const source = `import type { Mount } from "@eidos.space/plugin-sdk"
const mount:Mount=async(ctx,root)=>{
const doc=ctx.capabilities.document
if(!doc) return
const render=(state:{text:string})=>{root.textContent=state.text}
${oldText}
}
export default mount`

it("applies literal edits atomically and rejects ambiguous, stale or oversized changes", () => {
  const draft = {
    id: "local.studio1234567812345678",
    revision: 1,
    name: "Test",
    source: "aaa b",
  }
  expect(patchPlugin(draft, [{ oldText: "b", newText: "$&" }], 2).source).toBe(
    "aaa $&"
  )
  for (const edits of [
    [{ oldText: "aa", newText: "x" }],
    [
      { oldText: "b", newText: "x" },
      { oldText: "b", newText: "y" },
    ],
    [{ oldText: "b", newText: "x".repeat(96000) }],
  ])
    expect(() => patchPlugin(draft, edits, 2)).toThrow()
  expect(draft.source).toBe("aaa b")
  expect(() => patchPlugin(undefined, [{ oldText, newText }], 1)).toThrow()
})

it("bounds code previews and does not stream unrelated inputs or file contents", () => {
  const call = {
    type: "toolCall" as const,
    id: "x",
    name: "build_plugin",
    arguments: { source: "a".repeat(5000), kind: "theme" },
  }
  expect(writingProgress(call)).toMatchObject({
    file: "theme.css",
    chars: 5000,
    preview: "a".repeat(2000),
  })
  expect(writingProgress({ ...call, name: "bash" })).toBeUndefined()
  const progress = writingProgress({
    ...call,
    name: "write",
    arguments: { path: "note.md", content: "private" },
  })
  expect(progress).toMatchObject({ file: "note.md", chars: 7 })
  expect(progress?.preview).toBeUndefined()
})

it("streams build progress and recompiles a failed document observer using only a patch", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-plugin-edit-"))
  const events: PiEvent[] = []
  const drafts: PluginDraft[] = []
  const calls = [
    {
      name: "build_plugin",
      arguments: JSON.stringify({
        name: "Map",
        kind: "file",
        document: true,
        extensions: [".md"],
        source,
      }),
    },
    {
      name: "edit_plugin",
      arguments: JSON.stringify({ edits: [{ oldText, newText }] }),
    },
  ]
  try {
    vi.stubEnv("PI_CODING_AGENT_DIR", dir)
    vi.stubEnv("PI_OFFLINE", "1")
    await writeFile(
      join(dir, "auth.json"),
      JSON.stringify({ openrouter: { type: "api_key", key: "dummy" } })
    )
    let count = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        if (!init?.body) return Response.json({ data: [] })
        const fn = calls[count++]
        const chunk = (delta: unknown, finish_reason: string | null = null) =>
          "data: " +
          JSON.stringify({
            id: "chat",
            object: "chat.completion.chunk",
            model: "test",
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n"
        const first =
          chunk({ role: "assistant" }) +
          chunk(
            fn
              ? {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_" + count,
                      type: "function",
                      function: {
                        ...fn,
                        arguments: fn.arguments.slice(0, -20),
                      },
                    },
                  ],
                }
              : { content: "Done" }
          )
        const rest =
          (fn
            ? chunk({
                tool_calls: [
                  {
                    index: 0,
                    function: { arguments: fn.arguments.slice(-20) },
                  },
                ],
              })
            : "") +
          chunk({}, fn ? "tool_calls" : "stop") +
          "data: [DONE]\n\n"
        // Deliver separate network chunks. Pi reuses the mutable partial
        // message object for successive deltas in the same network buffer.
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const encoder = new TextEncoder()
            controller.enqueue(encoder.encode(first))
            await new Promise((resolve) => setTimeout(resolve, 30))
            controller.enqueue(encoder.encode(rest))
            controller.close()
          },
        })
        return new Response(stream, {
          headers: { "Content-Type": "text/event-stream" },
        })
      })
    )
    const { PiAgent } = await import("./pi-worker")
    const agent = new PiAgent(
      dir,
      dir,
      (e) => events.push(e),
      {
        postMessage: ({ id, draft }: { id: number; draft: PluginDraft }) => {
          drafts.push(draft)
          void compileDraft(draft)
            .then(
              () => "ok",
              (error) => String(error)
            )
            .then((result) =>
              agent.receive({ id, type: "space-result", result })
            )
        },
      },
      dir
    )
    await agent.run({ type: "open", id: null })
    const ready = events.at(-1)
    if (ready?.type !== "ready") throw Error("missing session")
    const model = ready.models.find(
      (id) => id.startsWith("openrouter/") && id.includes("gpt-4o")
    )
    if (!model) throw Error("missing fixture model")
    await agent.run({
      type: "send",
      model,
      text: "/pite:plugin Create a Markdown viewer",
    })
    const updates = events.flatMap((e) =>
      e.type === "tool-progress" && e.progress ? [e.progress] : []
    )
    expect(
      updates.some(
        (p) =>
          p.phase === "writing" &&
          p.preview?.includes("import type") &&
          p.preview.length < source.length
      ),
      JSON.stringify(
        updates.map((p) => [p.phase, p.chars, p.diagnostic?.slice(0, 30)])
      )
    ).toBe(true)
    expect(updates.find((p) => p.phase === "failed")?.diagnostic).toContain(
      "Disposable"
    )
    expect(updates.map((p) => p.phase)).toEqual(
      expect.arrayContaining([
        "writing",
        "compiling",
        "failed",
        "editing",
        "built",
      ])
    )
    expect(drafts).toHaveLength(2)
    const fixed = { ...drafts[0], source: source.replace(oldText, newText) }
    expect(drafts[1]).toEqual(fixed)
    expect(fixed.revision).toBe(1)
    expect(events.at(-1)).toMatchObject({ type: "ready", artifact: fixed })
    await agent.run({ type: "open", id: ready.id })
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      artifact: fixed,
      messages: expect.arrayContaining([
        expect.objectContaining({
          activity: expect.objectContaining({
            name: "edit_plugin",
            status: "done",
            pluginRevision: 1,
          }),
        }),
      ]),
    })
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 50,
    })
  }
}, 30000)
