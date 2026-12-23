import type {
  AssistantImages,
  ImageModel,
  Provider,
} from "@earendil-works/pi-ai"
import { googleProvider } from "@earendil-works/pi-ai/providers/google"

const baseUrl = "https://generativelanguage.googleapis.com/v1beta"
const api = "google-interactions-image"
const models = [
  ["gemini-nano-banana-3", "Nano Banana 3"],
  ["gemini-3.1-flash-lite-image", "Nano Banana 2 Lite"],
  ["gemini-3-pro-image", "Nano Banana Pro"],
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function outputParts(response: unknown): AssistantImages["output"] {
  const output: AssistantImages["output"] = []
  if (
    !isRecord(response) ||
    response.status !== "completed" ||
    !Array.isArray(response.steps)
  ) {
    return output
  }
  for (const step of response.steps) {
    if (
      !isRecord(step) ||
      step.type !== "model_output" ||
      !Array.isArray(step.content)
    ) {
      continue
    }
    for (const part of step.content) {
      if (!isRecord(part)) continue
      if (part.type === "text" && typeof part.text === "string") {
        output.push({ type: "text", text: part.text })
      }
      if (
        part.type === "image" &&
        typeof part.data === "string" &&
        typeof part.mime_type === "string"
      ) {
        output.push({
          type: "image",
          data: part.data,
          mimeType: part.mime_type,
        })
      }
    }
  }
  return output
}

export function googleWithImages(): Provider {
  const google = googleProvider()
  const images = models.map(
    ([id, name]): ImageModel<typeof api> => ({
      type: "image",
      id,
      name,
      api,
      provider: google.id,
      baseUrl,
      input: ["text", "image"],
      output: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })
  )
  return {
    ...google,
    getAllModels() {
      const original = google.getAllModels?.() ?? google.getModels()
      return [
        ...original,
        ...images.filter(
          (image) =>
            !original.some((m) => m.type === "image" && m.id === image.id)
        ),
      ]
    },
    async generateImages(model, context, options) {
      if (model.api !== api && google.generateImages) {
        return google.generateImages(model, context, options)
      }
      if (!options?.apiKey || model.baseUrl !== baseUrl || model.api !== api) {
        throw new Error(
          "Gemini image generation requires a direct Google API key."
        )
      }
      const input = context.input.map((part) =>
        part.type === "text"
          ? { type: part.type, text: part.text }
          : { type: part.type, data: part.data, mime_type: part.mimeType }
      )
      const response = await (options.fetch ?? fetch)(
        baseUrl + "/interactions",
        {
          method: "POST",
          signal: options.signal,
          redirect: "error",
          headers: {
            "Content-Type": "application/json",
            "Api-Revision": "2026-05-20",
            "x-goog-api-key": options.apiKey,
          },
          body: JSON.stringify({
            model: model.id,
            input,
            store: false,
            response_format: { type: "image" },
          }),
        }
      )
      if (!response.ok) {
        throw new Error(
          `Gemini image request failed (HTTP ${response.status}).`
        )
      }
      const output = outputParts(await response.json())
      return {
        api,
        provider: model.provider,
        model: model.id,
        output,
        stopReason: output.some((part) => part.type === "image")
          ? "stop"
          : "error",
        timestamp: Date.now(),
      }
    },
  }
}
