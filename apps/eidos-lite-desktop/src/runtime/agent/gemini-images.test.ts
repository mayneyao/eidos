import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { googleProvider } from "@earendil-works/pi-ai/providers/google"
import { imageCatalog, generateTurn } from "./image-generation"

it("shares Google auth across chat, reference image generation and plugins", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lite-gemini-"))
  const id = "google/gemini-nano-banana-3"
  const data = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
  const image = { type: "image" as const, mimeType: "image/webp", data }
  const part = { type: "image", mime_type: image.mimeType, data }
  const request = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({
      status: "completed",
      steps: [
        { type: "user_input", content: [part] },
        { type: "thought", content: [part] },
        { type: "model_output", content: [part] },
      ],
    })
  )
  try {
    vi.stubEnv("PI_CODING_AGENT_DIR", dir)
    vi.stubEnv("PI_OFFLINE", "1")
    vi.stubEnv("GEMINI_API_KEY", "")
    vi.stubGlobal("fetch", request)
    const { providerRuntime, configureProvider } = await import("./providers")
    const catalog = async () => {
      const { runtime, isIgnored } = await providerRuntime(dir, [dir])
      return { runtime, images: await imageCatalog(runtime, isIgnored) }
    }
    expect((await catalog()).images.has(id)).toBe(false)
    await writeFile(
      join(dir, "auth.json"),
      JSON.stringify({ google: { type: "api_key", key: "dummy" } })
    )
    const { runtime, images } = await catalog()
    expect(
      runtime
        .getModels("google")
        .map((m) => m.id)
        .sort()
    ).toEqual(
      googleProvider()
        .getModels()
        .map((m) => m.id)
        .sort()
    )
    expect([...images.keys()]).toEqual(
      expect.arrayContaining([
        id,
        "google/gemini-3.1-flash-lite-image",
        "google/gemini-3-pro-image",
      ])
    )
    const model = images.get(id)
    if (!model) throw Error("missing Gemini image model")
    const signal = new AbortController().signal
    expect(
      (await generateTurn(runtime, model, "edit", [image], signal)).output
    ).toEqual([image])
    expect(request).toHaveBeenLastCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      expect.objectContaining({
        headers: expect.objectContaining({
          "x-goog-api-key": "dummy",
          "Api-Revision": "2026-05-20",
        }),
        redirect: "error",
      })
    )
    expect(
      JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body))
    ).toMatchObject({
      model: model.id,
      store: false,
      input: [{ type: "text", text: "edit" }, part],
    })
    const settings = { agentDir: dir, providerDirs: [dir] }
    expect(
      (
        await configureProvider(
          {
            ...settings,
            type: "provider-settings",
            action: { type: "image-model", model: id },
          },
          { notify: vi.fn(), prompt: vi.fn() }
        )
      ).defaultImageModel
    ).toBe(id)
    const { runModelJob } = await import("./plugin-ai")
    expect(
      await runModelJob(
        {
          ...settings,
          type: "plugin-ai",
          call: { operation: "generateImage", input: { prompt: "draw" } },
        },
        signal
      )
    ).toEqual({ result: { images: [{ data, mimeType: image.mimeType }] } })
    request.mockResolvedValueOnce(
      Response.json({
        status: "completed",
        steps: [{ type: "user_input", content: [part] }],
      })
    )
    await expect(
      generateTurn(runtime, model, "edit", [image], signal)
    ).rejects.toThrow()
    request.mockResolvedValueOnce(
      new Response("private upstream error", { status: 403 })
    )
    await expect(
      generateTurn(runtime, model, "draw", [], signal)
    ).rejects.toThrow(
      "Image generation failed. Check model access and credits."
    )
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
