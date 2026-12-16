import { mkdtemp, rm, writeFile, readFile, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { it, expect, vi } from "vitest"
import type { ProviderAction } from "../../shared/agent/providers"
import type { PiEvent } from "../../shared/agent/pi"

it("uses the SDK image API for a dual-purpose model and lazy-loads output after reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-image-sdk-"))
  const data = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
  const model = "openrouter/google/gemini-nano-banana-3"
  try {
    vi.stubEnv("PI_CODING_AGENT_DIR", dir)
    vi.stubEnv("PI_OFFLINE", "1")
    await writeFile(
      join(dir, "auth.json"),
      JSON.stringify({ openrouter: { type: "api_key", key: "dummy" } })
    )
    const bodies: unknown[] = []
    const chats: string[] = []
    let args: Record<string, unknown> = {
      prompt: "A bird",
      useAttachments: true,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        if (!init?.body) return Response.json({ data: [] })
        const body = JSON.parse(String(init.body))
        if (body.stream) {
          chats.push(String(init.body))
          const call = body.messages.at(-1).role === "user"
          const chunk = (delta: unknown, finish_reason: string | null = null) =>
            "data: " +
            JSON.stringify({
              id: "chat",
              object: "chat.completion.chunk",
              model: body.model,
              choices: [{ index: 0, delta, finish_reason }],
            }) +
            "\n\n"
          return new Response(
            chunk({ role: "assistant" }) +
              chunk(
                call
                  ? {
                      tool_calls: [
                        {
                          index: 0,
                          id: "img" + chats.length,
                          type: "function",
                          function: {
                            name: "generate_image",
                            arguments: JSON.stringify(args),
                          },
                        },
                      ],
                    }
                  : { content: "Here it is." }
              ) +
              chunk({}, call ? "tool_calls" : "stop") +
              "data: [DONE]\n\n",
            { headers: { "Content-Type": "text/event-stream" } }
          )
        }
        bodies.push(body)
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: "A bird",
                images: [
                  { image_url: { url: "data:image/webp;base64," + data } },
                ],
              },
            },
          ],
        })
      })
    )
    const { configureProvider } = await import("./providers")
    const configure = (action: ProviderAction) =>
      configureProvider(
        {
          type: "provider-settings",
          agentDir: dir,
          providerDirs: [dir],
          action,
        },
        { notify: vi.fn(), prompt: vi.fn() }
      )
    expect((await configure({ type: "list" })).imageModels).toContain(model)
    expect(
      (await configure({ type: "image-model", model: "not-valid" })).error
    ).toBe("invalid")
    expect(
      (await configure({ type: "image-model", model })).defaultImageModel
    ).toBe(model)
    const { runModelJob } = await import("./plugin-ai")
    expect(
      await runModelJob(
        {
          type: "plugin-ai",
          agentDir: dir,
          providerDirs: [dir],
          call: { operation: "generateImage", input: { prompt: "A bird" } },
        },
        new AbortController().signal
      )
    ).toEqual({ result: { images: [{ mimeType: "image/webp", data }] } })
    bodies.length = 0
    const { PiAgent } = await import("./pi-worker")
    const events: PiEvent[] = []
    const saved: unknown[] = []
    const agent = new PiAgent(
      dir,
      dir,
      (event) => events.push(event),
      {
        postMessage: (request: {
          type: string
          id: number
          image?: unknown
        }) => {
          if (request.type === "space-read")
            agent.receive({
              type: "space-result",
              id: request.id,
              result: JSON.stringify({
                image: { type: "image", data, mimeType: "image/webp" },
              }),
            })
          if (request.type === "save-image") {
            saved.push(request.image)
            agent.receive({
              type: "space-result",
              id: request.id,
              result: "assets/bird.webp",
            })
          }
        },
      },
      dir
    )
    await agent.run({ type: "open", id: null })
    const ready = events.at(-1)
    if (ready?.type !== "ready") throw Error(JSON.stringify(ready))
    expect(ready.models).not.toContain(model)
    expect(ready.imageConfigured).toBe(true)
    const chat = ready.models.find(
      (id) =>
        id.startsWith("openrouter/") &&
        ready.capabilities?.[id]?.image &&
        id.includes("gpt-4o")
    )
    if (!chat) throw Error("missing chat model")
    await agent.run({
      type: "send",
      model: chat,
      text: "A bird",
      images: [{ type: "image", data, mimeType: "image/webp" }],
    })
    expect(
      events.at(-1)?.type,
      JSON.stringify(events.slice(-2)).slice(0, 500)
    ).toBe("ready")
    expect(chats[0]).toContain("generate_image")
    expect(bodies).toMatchObject([
      {
        modalities: ["image", "text"],
        messages: [{ content: [{ type: "text" }, { type: "image_url" }] }],
      },
    ])
    const result = events.at(-1)
    if (result?.type !== "ready" || !result.id)
      throw Error(JSON.stringify(result))
    expect(result.messages.at(-1)?.text).toBe("Here it is.")
    const generated = result.messages.find(
      (m) => m.activity?.name === "generate_image"
    )?.activity?.generated
    expect(generated).toMatchObject({ count: 1, paths: [] })
    const file = (await readdir(dir)).find((name) =>
      name.endsWith(result.id + ".jsonl")
    )
    const jsonl = await readFile(join(dir, file!), "utf8")
    const entry = JSON.parse(
      jsonl.split("\n").find((line) => line.includes('"lite.tool-images"'))!
    )
    expect(entry.id).toBe(generated!.entryId)
    expect(entry.data[0]).toMatchObject({
      type: "generated_image",
      mimeType: "image/webp",
      width: 1,
      height: 1,
    })
    expect(JSON.stringify(entry)).not.toContain(data)
    expect(await readFile(join(dir, entry.data[0].path), "base64")).toBe(data)
    expect(JSON.parse(chats[1]).messages.at(-1).content).not.toContain(data)
    expect(JSON.stringify(result)).not.toContain(data)
    await agent.run({ type: "open", id: result.id })
    const reopened = events.at(-1)
    if (reopened?.type !== "ready") throw Error(JSON.stringify(reopened))
    expect(
      reopened.messages.find((m) => m.activity?.generated)?.activity?.generated
    ).toEqual(generated)
    await agent.run({
      type: "session-image",
      sessionId: result.id,
      entryId: generated!.entryId,
      index: 0,
    })
    expect(events.at(-1)).toMatchObject({
      type: "session-image",
      image: { mimeType: "image/webp", data },
    })
    expect(saved).toEqual([])
    args = { prompt: "Watercolor", usePrevious: true, saveToSpace: true }
    await agent.run({
      type: "send",
      model: chat,
      access: "read",
      text: "Save a watercolor version",
    })
    expect(saved).toEqual([])
    expect(bodies).toHaveLength(1)
    await agent.run({
      type: "send",
      model: chat,
      access: "write",
      text: "Save a watercolor version",
    })
    expect(saved).toEqual([{ type: "image", mimeType: "image/webp", data }])
    expect(chats.at(-1)).toContain("assets/bird.webp")
    expect(bodies).toHaveLength(2)
    const references = ["deepseek", "gemini", "claude", "gpt"].map(
      (name) => `memes/assets/${name}.webp`
    )
    args = { prompt: "Group photo", references }
    const start = events.length
    await agent.run({
      type: "send",
      model: chat,
      access: "read",
      text: "Group photo",
    })
    const turn = events.slice(start)
    expect(turn.some((e) => e.type === "reading")).toBe(false)
    const calls = turn.flatMap((e) => (e.type === "tool" ? [e.activity] : []))
    expect(new Set(calls.map((c) => c.id)).size).toBe(1)
    expect(calls.map((c) => c.referencesLoaded)).toEqual([
      undefined,
      1,
      2,
      3,
      4,
      undefined,
    ])
    expect(calls.at(-1)).toMatchObject({
      status: "done",
      referencePaths: references,
    })
    const snapshot = turn.at(-1)
    if (snapshot?.type !== "ready") throw Error("Missing history")
    expect(
      snapshot.messages.find((m) => m.activity?.id === calls[0].id)?.activity
        ?.referencePaths
    ).toEqual(references)
    expect(bodies).toHaveLength(3)
    // Resend from a middle turn, retaining the earlier generation but excluding
    // all subsequent requests, including their tool calls.
    const users = snapshot.messages.filter((m) => m.role === "user")
    const resend = {
      type: "send" as const,
      sessionId: result.id,
      model: chat,
      editEntryId: users[1].entryId!,
      text: "Try an oil painting",
    }
    args = { prompt: "Oil painting", usePrevious: true }
    await agent.run(resend)
    const revised = events.at(-1)
    if (revised?.type !== "ready") throw Error(JSON.stringify(revised))
    expect(revised.id).toBe(result.id)
    expect(
      revised.messages.filter((m) => m.role === "user").map((m) => m.text)
    ).toEqual(["A bird", resend.text])
    expect(chats.at(-1)).not.toContain("Group photo")
    expect(chats.at(-1)).not.toContain("Save a watercolor version")
    expect(bodies).toHaveLength(4)
    await agent.run(resend)
    expect(events.at(-1)).toMatchObject({ type: "error" })
    await agent.run({
      ...resend,
      editEntryId: users[0].entryId!,
      text: "/pi:missing",
    })
    expect(events.at(-1)).toMatchObject({ type: "error" })
    await agent.run({ type: "open", id: result.id })
    const restored = events.at(-1)
    if (restored?.type !== "ready") throw Error("Missing restored conversation")
    expect(
      restored.messages.filter((m) => m.role === "user").map((m) => m.text)
    ).toEqual(["A bird", resend.text])
    args = { prompt: "Another bird", useAttachments: true }
    await agent.run({
      ...resend,
      editEntryId: users[0].entryId!,
      text: "Revised bird",
    })
    expect(bodies).toHaveLength(5)
    expect(chats.at(-1)).not.toContain(resend.text)
    await agent.run({ type: "open", id: result.id })
    const edited = events.at(-1)
    if (edited?.type !== "ready") throw Error("Missing edited conversation")
    expect(edited.messages.filter((m) => m.role === "user")).toMatchObject([
      { text: "Revised bird", imageCount: 1 },
    ])
    expect(edited.history.find((h) => h.id === result.id)?.title).toBe(
      "Revised bird"
    )
    expect(await readFile(join(dir, file!), "utf8")).toContain("Group photo")
    expect(
      (await configure({ type: "image-model", model: null })).defaultImageModel
    ).toBeUndefined()
    await agent.run({ type: "refresh" })
    expect(events.at(-1)).toMatchObject({
      type: "ready",
      imageConfigured: false,
    })
    args = { prompt: "A new bird" }
    await agent.run({ type: "send", model: chat, text: "Draw another bird" })
    expect(chats.at(-1)).toContain("Choose a default image model")
    expect(bodies).toHaveLength(5)
    await agent.run({ type: "open", id: null })
    await agent.run({ type: "delete-archived", ids: [result.id] })
    expect(events.at(-1)).toMatchObject({
      type: "archive-result",
      deleted: [result.id],
      failed: false,
    })
    await expect(
      readdir(join(dir, "generated_images", result.id))
    ).rejects.toMatchObject({ code: "ENOENT" })
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
