import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises"
import { join } from "node:path"
import type { ModelRuntime } from "@earendil-works/pi-coding-agent"
import type { ProviderResult } from "../../shared/agent/providers"

type Probe = NonNullable<ProviderResult["probe"]>
type ChatModel = ReturnType<ModelRuntime["getAvailableSnapshot"]>[number]

function recentPath(dir: string, provider: string) {
  return join(
    dir,
    "recent-models",
    createHash("sha256").update(provider).digest("hex") + ".json"
  )
}
// Separate files let independent Space workers update different providers.
export async function recordChatSuccess(
  dir: string,
  provider: string,
  model: string
) {
  const at = Date.now()
  let tmp: string | undefined
  try {
    const file = recentPath(dir, provider)
    await mkdir(join(dir, "recent-models"), { recursive: true, mode: 0o700 })
    tmp = file + "." + randomUUID()
    await writeFile(tmp, JSON.stringify({ model, at }), {
      mode: 0o600,
      flag: "wx",
    })
    await rename(tmp, file)
  } catch {
    /* Status is optional and must never interrupt a chat. */
  } finally {
    if (tmp) await rm(tmp, { force: true }).catch(() => {})
  }
}

export async function lastChat(
  dir: string,
  provider: string,
  models: string[]
) {
  try {
    const { model, at } = JSON.parse(
      await readFile(recentPath(dir, provider), "utf8")
    )
    if (
      models.includes(model) &&
      Number.isSafeInteger(at) &&
      at > 0 &&
      at <= Date.now()
    )
      return { model: String(model), at: Number(at) }
  } catch {
    /* No previous successful request. */
  }
}

export async function clearChatSuccess(dir: string, provider: string) {
  await rm(recentPath(dir, provider), { force: true }).catch(() => {})
}

function failure(status: number, listing = false): Probe {
  if (status === 401) return "auth"
  if (status === 403) return "denied"
  if (status === 429) return "limited"
  if (status === 408 || status === 504) return "timeout"
  if (status >= 500 && status !== 501) return "server"
  if (listing) return "unsupported"
  return status === 404 ? "missing" : "rejected"
}

export async function readCatalog(response: Response) {
  if (!response.body) return
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    if (bytes > 8 * 1024 * 1024) return
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString()) as {
    data?: unknown
    models?: unknown
    error?: { details?: unknown }
  } | null
}

// Use only endpoints from the saved configuration and the Pi catalog.
// Public catalogs only establish reachability, not access to a particular model.
export async function checkCatalog(
  runtime: ModelRuntime,
  provider: string,
  models: ChatModel[],
  customUrl?: string
): Promise<Probe> {
  const base = customUrl ?? models[0]?.baseUrl
  if (!base || runtime.isUsingOAuth(provider)) return "unsupported"
  let url = base.replace(/\/+$/, "") + "/models"
  const headers: Record<string, string> = {}
  const go = provider === "opencode-go" || provider === "opencode"
  if (go) {
    const root =
      "https://opencode.ai/inference/" +
      (provider === "opencode-go" ? "go/" : "")
    if (!models.every((m) => m.baseUrl.startsWith(root))) return "unsupported"
    url = root + "v1/models"
  } else {
    if (
      !customUrl &&
      ![
        "google",
        "openai",
        "anthropic",
        "deepseek",
        "mistral",
        "groq",
        "xai",
      ].includes(provider)
    )
      return "unsupported"
    if (!customUrl && models.some((m) => m.baseUrl !== base))
      return "unsupported"
    if (!customUrl && !base.startsWith("https://")) return "unsupported"
    const auth = (await runtime.getAuth(models[0]))?.auth
    if (
      !auth?.apiKey ||
      auth.headers ||
      (auth.baseUrl && auth.baseUrl !== base)
    )
      return "unsupported"
    if (provider === "google") headers["x-goog-api-key"] = auth.apiKey
    else if (provider === "anthropic") {
      headers["x-api-key"] = auth.apiKey
      headers["anthropic-version"] = "2023-06-01"
      url = base.replace(/(\/v1)?\/?$/, "") + "/v1/models"
    } else headers.Authorization = "Bearer " + auth.apiKey
  }
  const signal = AbortSignal.timeout(10000)
  try {
    const response = await fetch(url, { headers, redirect: "manual", signal })
    if (provider === "google" && response.status === 400) {
      const details = (await readCatalog(response))?.error?.details
      return Array.isArray(details) &&
        details.some((d) => d?.reason === "API_KEY_INVALID")
        ? "auth"
        : "unsupported"
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      return failure(response.status, true)
    }
    const data = await readCatalog(response)
    return Array.isArray(provider === "google" ? data?.models : data?.data)
      ? "reachable"
      : "unsupported"
  } catch (error) {
    return signal.aborted
      ? "timeout"
      : error instanceof SyntaxError
        ? "unsupported"
        : "network"
  }
}

export async function testModel(
  runtime: ModelRuntime,
  model: ChatModel
): Promise<Pick<ProviderResult, "probe" | "latencyMs">> {
  const start = performance.now()
  const signal = AbortSignal.timeout(45000)
  let status = 0
  let message = ""
  try {
    const result = await runtime.completeSimple(
      model,
      {
        messages: [
          { role: "user", content: "Reply OK", timestamp: Date.now() },
        ],
      },
      {
        maxTokens: Math.min(model.maxTokens, model.reasoning ? 1024 : 128),
        maxRetries: 0,
        signal,
        onResponse: (r) => {
          status = r.status
        },
      }
    )
    if (["stop", "length", "toolUse"].includes(result.stopReason))
      return { latencyMs: Math.round(performance.now() - start) }
    message = result.errorMessage ?? ""
  } catch (error) {
    if (error instanceof Error) message = error.message
  }
  // Some transports only expose the status in an SDK error. Never forward raw text.
  if (model.provider === "google" && message.includes("API_KEY_INVALID"))
    return { probe: "auth" }
  if (signal.aborted || /timed? ?out/i.test(message))
    return { probe: "timeout" }
  if (status < 400)
    status = Number(
      message.match(/(?:^|status\D{0,6}|HTTP\s+)([45]\d\d)\b/i)?.[1] ?? 0
    )
  if (
    !status &&
    /fetch failed|ECONN|ENOTFOUND|network|connection error/i.test(message)
  )
    return { probe: "network" }
  return { probe: failure(status) }
}
