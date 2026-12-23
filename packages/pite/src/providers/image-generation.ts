import type { ImageApi, ImageModel } from "@earendil-works/pi-ai"
import type { ModelRuntime } from "@earendil-works/pi-coding-agent"
import type { ModelImagePayload } from "../storage/blob-store"

export async function imageCatalog(
  runtime: ModelRuntime,
  ignored: (provider: string) => boolean
) {
  const models = await runtime.getAvailableOfType("image")
  return new Map(
    models
      .filter((m) => !ignored(m.provider) && m.output.includes("image"))
      .map((m) => [m.provider + "/" + m.id, m])
  )
}

export async function generateTurn(
  runtime: ModelRuntime,
  model: ImageModel<ImageApi>,
  prompt: string,
  images: ModelImagePayload[],
  signal: AbortSignal
): Promise<{ output: ModelImagePayload[]; caption: string }> {
  if (images.length && !model.input.includes("image")) {
    throw new Error("This image model does not accept reference images.")
  }
  const input = [{ type: "text" as const, text: prompt }, ...images]
  const result = await runtime.generateImages(model, { input }, { signal })
  signal.throwIfAborted()
  if (result.stopReason !== "stop") {
    throw new Error("Image generation failed. Check model access and credits.")
  }
  const output = result.output.filter(
    (item): item is ModelImagePayload =>
      item.type === "image" &&
      typeof item.mimeType === "string" &&
      typeof item.data === "string" &&
      item.data.length > 0
  )
  if (!output.length || output.length > 4) {
    throw new Error("No supported image returned (up to 4 images).")
  }
  const caption = result.output
    .filter((item) => item.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim()
  return { output, caption }
}
