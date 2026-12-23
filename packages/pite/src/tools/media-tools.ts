import type { ImageApi, ImageModel } from "@earendil-works/pi-ai"
import { defineTool, type ModelRuntime } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import type { SpaceHost } from "../hosts/space-host"
import type { MediaRef, SpaceAccessMode } from "../protocol/schema"
import { generateTurn } from "../providers/image-generation"
import type { BlobStore } from "../storage/blob-store"

export interface MediaToolContext {
  blobStore: BlobStore
  getRuntime: () => ModelRuntime | undefined
  getImageModel: () => ImageModel<ImageApi> | undefined
  getTurnMedia: () => MediaRef[]
  getSpace: () =>
    | { spaceId: string; host: SpaceHost; access: SpaceAccessMode }
    | undefined
}

export function createMediaTools(ctx: MediaToolContext) {
  return [
    defineTool({
      name: "generate_image",
      label: "Generate image",
      executionMode: "sequential",
      description:
        "Generate or edit an image using the configured image model. Generated images are stored in BlobStore and referenced by blobId.",
      parameters: Type.Object({
        prompt: Type.String({ minLength: 1, maxLength: 16000 }),
        useAttachments: Type.Optional(Type.Boolean()),
        references: Type.Optional(
          Type.Array(Type.String({ minLength: 1 }), { maxItems: 4 })
        ),
        saveToSpace: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, args, signal) => {
        const runtime = ctx.getRuntime()
        const model = ctx.getImageModel()
        if (!runtime || !model) {
          throw new Error("No default image model configured.")
        }
        const space = ctx.getSpace()
        if (
          args.saveToSpace &&
          (!space || (space.access !== "write" && space.access !== "full"))
        ) {
          throw new Error("Saving images to Space requires Space write access.")
        }
        const refList: MediaRef[] = args.useAttachments
          ? [...ctx.getTurnMedia()]
          : []
        if (args.references?.length) {
          if (!space) {
            throw new Error("Space reference images require a bound Space.")
          }
          for (const path of args.references) {
            refList.push(await space.host.readMedia(space.spaceId, path))
          }
        }
        const modelInputs = await Promise.all(
          refList.map((ref) => ctx.blobStore.readForModel(ref))
        )
        const { output, caption } = await generateTurn(
          runtime,
          model,
          args.prompt,
          modelInputs,
          signal ?? new AbortController().signal
        )
        const blobs: MediaRef[] = await Promise.all(
          output.map((img) =>
            ctx.blobStore.putBytes(
              Buffer.from(img.data, "base64"),
              img.mimeType
            )
          )
        )
        const savedPaths: string[] = []
        if (args.saveToSpace && space) {
          for (const blob of blobs) {
            const saved = await space.host.saveGeneratedImage(
              space.spaceId,
              blob
            )
            savedPaths.push(saved.path)
          }
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                images: blobs.map((b) =>
                  b.kind === "blob"
                    ? { blobId: b.blobId, mimeType: b.mimeType }
                    : b
                ),
                caption,
                savedPaths,
              }),
            },
          ],
          details: { images: blobs, savedPaths },
        }
      },
    }),
  ]
}
