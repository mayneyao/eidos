import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { expect, it, vi } from "vitest"
import {
  decodePackage,
  encodePackage,
} from "@eidos.space/plugin-runtime/package"
import { PluginStore } from "../../plugins/plugin-store"
import { compilePlugin } from "@eidos.space/plugin-runtime/compiler"
import { AgentContributions } from "./agent-contributions"
import {
  executionReview,
  grantReviewedExecution,
} from "../../plugins/plugin-execution-consent"
import { SpaceSession } from "../../space/space-session"
import { GraftClient } from "../../graft/graft-client"
import { GraftInProcessTransport } from "../../graft/graft-in-process-transport"
import type { PiPluginRequest, PiEvent } from "../../../shared/agent/pi"

const binary = resolve(
  "resources/plugin-sandbox",
  process.platform === "win32" ? "plugin-sandbox.exe" : "plugin-sandbox"
)
it.runIf(existsSync(binary))(
  "uses a File View skill and sandboxed image tool in a read-only Pi turn",
  async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), "agent-image-"))
    const root = join(dir, "space")
    await fs.mkdir(root)
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64"
    )
    await fs.writeFile(join(root, "photo.png"), png)
    await fs.writeFile(join(root, ".secret.png"), png)
    // Header-only fixtures exercise the three WebP layouts and JPEG marker traversal.
    const headers = {
      "photo.webp":
        "524946464a00000057454250565038203e0000005003009d012a25001700",
      "alpha.webp":
        "524946467200000057454250565038580a00000010000000240000160000",
      "lossless.webp": "524946461c000000574542505650384c0f0000002f24800500",
      "photo.jpg": "ffd8ffe000040000ffc0000b080017002501011100",
      "progressive.jpeg": "ffd8ffe100040000ffc2000b080017002501011100",
      "photo.gif": "47494638396125001700",
      "photo.bmp": "424d0000000000000000000000002800000025000000e9ffffff",
      "photo.ico": "00000100010025170000010020000000000016000000",
    }
    for (const [file, header] of Object.entries(headers))
      await fs.writeFile(join(root, file), Buffer.from(header, "hex"))
    await fs.writeFile(
      join(root, "broken.jpg"),
      Buffer.from("ffd8ffe10000", "hex")
    )
    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, join(dir, "state"), {
      graft,
    })
    const space = session.canonical.id
    const store = new PluginStore(join(dir, "plugins"))
    const contributions = new AgentContributions(store, binary)
    const requests: string[] = []
    let name = ""
    const server = createServer(async (req, res) => {
      let body = ""
      for await (const part of req) body += part
      requests.push(body)
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      const chunk = (delta: unknown, finish_reason: string | null = null) =>
        "data: " +
        JSON.stringify({
          id: "chatcmpl-test",
          model: "test",
          object: "chat.completion.chunk",
          created: 1,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        "\n\n"
      const first = requests.length === 1
      res.end(
        chunk(
          first
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call_1",
                    type: "function",
                    function: {
                      name,
                      arguments: JSON.stringify({ path: "photo.png" }),
                    },
                  },
                ],
              }
            : { role: "assistant", content: "Done" }
        ) +
          chunk({}, first ? "tool_calls" : "stop") +
          "data: [DONE]\n\n"
      )
    })
    try {
      const example = decodePackage(
        (
          await compilePlugin(
            resolve("../../packages/plugin-sandbox/examples/lite-image-info")
          )
        ).bytes
      )
      const viewer = process.env.EIDOS_TEST_IMAGE_VIEWER
        ? decodePackage(await fs.readFile(process.env.EIDOS_TEST_IMAGE_VIEWER))
        : example
      const manifest = {
        ...viewer.manifest,
        requires: example.manifest.requires,
        agent: example.manifest.agent,
      }
      const modules = {
        ...viewer.modules,
        "./dimensions.ts": example.modules["./dimensions.ts"]!,
      }
      const hash = await store.install(encodePackage(manifest, modules), space)
      expect(await store.editors("photo.png", space)).toHaveLength(1)
      expect((await contributions.catalog(space)).tools).toHaveLength(0)
      const review = await executionReview(manifest, hash, root)
      expect(review.detail).toContain("dimensions")
      await grantReviewedExecution(store, manifest, hash, space, review)
      expect((await contributions.catalog("other")).skills).toHaveLength(0)
      const text = "/plugin:" + manifest.id + ":inspect photo.png"
      const skills = await contributions.forTurn(space, text, { enabled: [] })
      expect(skills.body).toContain("Use dimensions")
      const tools = skills.pluginTools!
      name = tools[0].name
      const call = (path: string) =>
        contributions.invoke(
          session,
          tools,
          { type: "plugin-tool", id: 1, name, path },
          () => true
        )
      await expect(call(".secret.png")).rejects.toThrow()
      await expect(call("../photo.png")).rejects.toThrow()
      await expect(call("photo.svg")).rejects.toThrow()
      for (const file of Object.keys(headers))
        expect(JSON.parse(await call(file)), file).toEqual({
          width: 37,
          height: 23,
        })
      expect(JSON.parse(await call("broken.jpg"))).toHaveProperty("error")
      expect(JSON.parse(await call("photo.png"))).toEqual({
        width: 1,
        height: 1,
      })
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
      const addr = server.address()
      if (!addr || typeof addr === "string") throw Error("No port")
      vi.stubEnv("PI_CODING_AGENT_DIR", dir)
      vi.stubEnv("PI_OFFLINE", "1")
      await fs.writeFile(
        join(dir, "models.json"),
        JSON.stringify({
          providers: {
            fixture: {
              api: "openai-completions",
              baseUrl: "http://127.0.0.1:" + addr.port + "/v1",
              apiKey: "dummy",
              models: [{ id: "test" }],
            },
          },
        })
      )
      const { PiAgent } = await import("../../../runtime/agent/pi-worker")
      const events: PiEvent[] = []
      const agent = new PiAgent(root, dir, (event) => events.push(event), {
        postMessage: (req: PiPluginRequest) => {
          void contributions
            .invoke(session, tools, req, () => true)
            .then((result) =>
              agent.receive({ type: "space-result", id: req.id, result })
            )
        },
      })
      await agent.run({ type: "start" })
      await agent.run(
        { type: "send", text, model: "fixture/test", access: "read" },
        skills
      )
      expect(events.filter((e) => e.type === "error")).toEqual([])
      expect(requests[0]).toContain("Use dimensions")
      expect(requests[0]).toContain(name)
      expect(requests[1]).toContain("width")
      const card = {
        plugin: manifest.id,
        title: "Image dimensions",
        fields: [
          { label: "Width (px)", value: "1" },
          { label: "Height (px)", value: "1" },
        ],
      }
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "tool",
          activity: expect.objectContaining({
            pluginStatus: "Reading image dimensions…",
            status: "running",
          }),
        })
      )
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "tool",
          activity: expect.objectContaining({ card, status: "done" }),
        })
      )
      expect(
        events
          .filter((e) => e.type === "ready")
          .at(-1)
          ?.messages.some((m) => m.activity?.card?.title === card.title)
      ).toBe(true)
      expect(await fs.readFile(join(root, "photo.png"))).toEqual(png)
      await store.install(
        encodePackage({ ...manifest, version: "1.2.3" }, modules),
        space
      )
      await expect(call("photo.png")).rejects.toThrow()
      expect((await contributions.catalog(space)).skills).toHaveLength(0)
      await store.enable(manifest.id, false, space)
      expect((await contributions.catalog(space)).tools).toHaveLength(0)
      await agent.run(
        {
          type: "send",
          text: "continue",
          model: "fixture/test",
          access: "read",
        },
        { enabled: [] }
      )
      expect(
        JSON.parse(requests.at(-1)!).tools.map(
          (tool: { function: { name: string } }) => tool.function.name
        )
      ).not.toContain(name)
    } finally {
      server.close()
      vi.unstubAllEnvs()
      await session.close()
      await graft.close()
      await fs.rm(dir, { recursive: true, force: true })
    }
  },
  30000
)
