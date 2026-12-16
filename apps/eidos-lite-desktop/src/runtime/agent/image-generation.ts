import type { ImageModel, ImageApi } from "@earendil-works/pi-ai"
import type { ModelRuntime } from "@earendil-works/pi-coding-agent"
import { validGeneratedImages, type PiImage } from "../../shared/agent/pi"

export const toolImageEntry = "lite.tool-images"
export const imageEntry = "lite.generated-images"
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
  images: PiImage[],
  signal: AbortSignal
) {
  if (images.length && !model.input.includes("image"))
    throw Error("This image model does not accept reference images.")
  const input = [{ type: "text" as const, text: prompt }, ...images]
  const result = await runtime.generateImages(model, { input }, { signal })
  signal.throwIfAborted()
  if (result.stopReason !== "stop")
    throw Error("Image generation failed. Check model access and credits.")
  const output = result.output.filter((item) => item.type === "image")
  if (!validGeneratedImages(output))
    throw Error("No supported image returned (up to 4 images, 16 MiB total).")
  const caption = result.output
    .filter((item) => item.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim()
  return { output, caption }
}

export function generatedResult(details: unknown) {
  if (!details || typeof details !== "object" || !("generated" in details))
    return
  const value = details.generated
  if (
    !value ||
    typeof value !== "object" ||
    !("entryId" in value) ||
    typeof value.entryId !== "string" ||
    !("count" in value) ||
    typeof value.count !== "number" ||
    !Number.isInteger(value.count) ||
    value.count < 1 ||
    value.count > 4 ||
    !("paths" in value) ||
    !Array.isArray(value.paths) ||
    !value.paths.every((path) => typeof path === "string")
  )
    return
  return {
    entryId: value.entryId,
    count: value.count,
    paths: value.paths as string[],
  }
}
