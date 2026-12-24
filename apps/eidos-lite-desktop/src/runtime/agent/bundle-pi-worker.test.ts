import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { vi } from "vitest"
import { bundlePiWorker } from "../../../scripts/bundle-pi-worker"

it("pins the bundled Pi VERSION to the resolved SDK package version", async () => {
  // Temp dir under the app root so the entry resolves this package's Pi.
  const dir = await mkdtemp(join(resolve("."), ".bundle-pi-worker-test-"))
  const requests: { url: string; userAgent: string }[] = []
  const remote = {
    id: "muse-ember-1.1",
    api: "openai-responses",
    provider: "opencode-go",
    baseUrl: "https://opencode.ai/inference/go/v1",
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 262144,
    maxTokens: 32768,
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      requests.push({
        url: String(input),
        userAgent: new Headers(init?.headers).get("user-agent") ?? "",
      })
      return Response.json([remote], {
        headers: {
          etag: '"catalog-1"',
          "last-modified": new Date(Date.now() + 60_000).toUTCString(),
        },
      })
    })
  )
  try {
    const versionOf = async (file: string) =>
      (JSON.parse(await readFile(file, "utf8")) as { version: string }).version
    const expectedVersion = await versionOf(
      resolve("node_modules/@earendil-works/pi-coding-agent/package.json")
    )
    const hostVersion = await versionOf(resolve("package.json"))
    expect(expectedVersion).not.toBe(hostVersion)

    const entryFile = join(dir, "entry.mjs")
    await writeFile(
      entryFile,
      `
import { ModelRuntime } from "@earendil-works/pi-coding-agent"
export async function runCatalog(baseUrl, agentDir) {
  const runtime = await ModelRuntime.create({
    authPath: agentDir + "/auth.json",
    modelsPath: agentDir + "/models.json",
    modelsStorePath: agentDir + "/models-store.json",
    catalogBaseUrl: baseUrl,
    allowModelNetwork: true,
    refreshOnCreate: false,
  })
  const result = await runtime.refresh({
    allowNetwork: true,
    force: true,
    providers: ["opencode-go"],
  })
  return {
    errors: [...result.errors.values()].map((e) => String(e?.message ?? e)),
    models: runtime.getModels("opencode-go").map((m) => m.id),
  }
}
`
    )

    const bundle = await bundlePiWorker(entryFile)
    const bundleFile = join(dir, "bundle.mjs")
    await writeFile(bundleFile, bundle.outputFiles[0].contents)
    await writeFile(
      join(dir, "auth.json"),
      JSON.stringify({
        "opencode-go": { type: "api_key", key: "fake-opencode-go" },
      })
    )
    const worker = (await import(
      pathToFileURL(bundleFile).href + `?t=${Date.now()}`
    )) as {
      runCatalog: (
        baseUrl: string,
        agentDir: string
      ) => Promise<{ errors: string[]; models: string[] }>
    }
    const result = await worker.runCatalog("http://pi.dev", dir)
    expect(result.errors).toEqual([])
    expect(result.models).toContain("muse-ember-1.1")
    const catalog = requests.find((r) =>
      r.url.includes("/api/models/providers/opencode-go")
    )
    expect(catalog).toBeDefined()
    expect(catalog!.userAgent).toContain(`pi/${expectedVersion} (`)
    expect(catalog!.userAgent).not.toContain(`pi/${hostVersion} (`)
  } finally {
    vi.unstubAllGlobals()
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)
