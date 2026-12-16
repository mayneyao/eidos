import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { it, expect, vi } from "vitest"
import type { ProviderAction } from "../../shared/agent/providers"
import { parseModelCall } from "../../shared/agent/plugin-ai"

it("uses approved classifier defaults without changing chat or exposing provider configuration", async () => {
  const agentDir = await mkdtemp(join(tmpdir(), "lite-classifier-"))
  try {
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir)
    vi.stubEnv("PI_OFFLINE", "1")
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) =>
      init?.body
        ? Response.json({ answers: { urgent: { type: "noul", noul: 0.91 } } })
        : Response.json({ data: [] })
    )
    vi.stubGlobal("fetch", fetchMock)
    const { configureProvider } = await import("./providers")
    const { runModelJob } = await import("./plugin-ai")
    const paths = { agentDir, providerDirs: [agentDir] }
    const configure = (action: ProviderAction) =>
      configureProvider(
        { type: "provider-settings", ...paths, action },
        { notify: vi.fn(), prompt: vi.fn() }
      )
    const model = "typesafe/jev-latest"
    const list = await configure({
      type: "save",
      provider: "typesafe",
      key: "dummy",
    })
    expect(list.classifierModels).toContain(model)
    expect(list.defaultClassifierModel).toBeUndefined()
    expect(
      (await configure({ type: "classifier-model", model: "invalid" })).error
    ).toBe("invalid")
    expect(
      (await configure({ type: "classifier-model", model }))
        .defaultClassifierModel
    ).toBe(model)
    const call = parseModelCall("classify", {
      state: { text: "missing data" },
      questions: {
        urgent: {
          type: "bool",
          instructions: "Is this urgent?",
          criteria: { true: "yes", false: "no" },
        },
      },
    })!
    const run = () =>
      runModelJob(
        { type: "plugin-ai", ...paths, call },
        new AbortController().signal
      )
    expect(await run()).toEqual({
      result: { answers: { urgent: { type: "bool", probability: 0.91 } } },
    })
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes("systemone"))
    ).toBe(true)
    await configure({ type: "classifier-model", model: null })
    expect(await run()).toEqual({ error: "missing" })
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(agentDir, { force: true, recursive: true })
  }
}, 30000)
it("rejects model overrides and malformed questions", () => {
  expect(
    parseModelCall("generateImage", { prompt: "a", model: "other" })
  ).toBeNull()
  expect(parseModelCall("classify", { state: {}, questions: {} })).toBeNull()
  expect(
    parseModelCall("classify", {
      state: {},
      questions: {
        x: { type: "choice", criteria: { only: "one" }, instructions: "pick" },
      },
    })
  ).toBeNull()
})
it("accepts bounded reference images for image generation", () => {
  const data = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"
  expect(
    parseModelCall("generateImage", {
      prompt: "Group photo",
      references: [{ mimeType: "image/webp", data }],
    })
  ).toEqual({
    operation: "generateImage",
    input: { prompt: "Group photo" },
    references: [{ type: "image", mimeType: "image/webp", data }],
  })
  expect(
    parseModelCall("generateImage", { prompt: "Group photo", references: [] })
  ).toEqual({
    operation: "generateImage",
    input: { prompt: "Group photo" },
  })
  for (const references of [
    [{ mimeType: "image/webp", data, type: "image" }],
    [{ mimeType: "application/pdf", data }],
    [{ mimeType: "image/webp", data: "not-base64" }],
    Array.from({ length: 5 }, () => ({ mimeType: "image/webp", data })),
  ])
    expect(
      parseModelCall("generateImage", { prompt: "Group photo", references })
    ).toBeNull()
})
