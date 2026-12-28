import { defineTool } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import type { PiTranscribeRequest } from "../../shared/agent/pi"

export type TranscribeRequest = PiTranscribeRequest

interface AsrHost {
  request: (
    payload: Omit<TranscribeRequest, "id">,
    signal?: AbortSignal
  ) => Promise<string>
  /** False for inspection-only runs: transcription downloads models. */
  writable?: () => boolean
}

function audioFilePath(input: string): string {
  const value = input.replace(/^\.\//, "").replace(/\/$/, "")
  if (
    !value ||
    value === "." ||
    /^[~@]|[:\\\0]/.test(value) ||
    value.split("/").some((part) => !part || part.startsWith("."))
  ) {
    throw Error("ASR_INVALID_PATH: Use a visible Space-relative audio path")
  }
  if (/\.eidos$/i.test(value)) {
    throw Error("ASR_INVALID_PATH: .eidos files cannot be transcribed")
  }
  return value
}

export function asrTools(host: AsrHost) {
  const transcribe = defineTool({
    name: "space_transcribe",
    label: "Transcribe audio",
    executionMode: "sequential",
    description:
      "Transcribe a local audio or video file (.wav, .mp3, .m4a, .mp4, .flac, .ogg, .aac) in the current Space completely offline using TinyASR. Returns transcript text, detected language, duration, and optional timestamped segments. Pass language (e.g. 'zh', 'en', 'ja', 'ko') or omit / pass 'auto' to detect automatically. Optional contextPhrases bias recognition toward domain terms or names.",
    parameters: Type.Object({
      path: Type.String({ minLength: 1, maxLength: 2048 }),
      language: Type.Optional(Type.String({ minLength: 1, maxLength: 32 })),
      includeTimestamps: Type.Optional(Type.Boolean()),
      contextPhrases: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 128 }), {
          maxItems: 32,
        })
      ),
    }),
    execute: async (_id, args, signal) => {
      if (host.writable && !host.writable()) {
        throw Error(
          "PERMISSION_DENIED: Transcription is unavailable in inspection-only runs"
        )
      }
      const normalized = audioFilePath(args.path)
      const result = await host.request(
        {
          type: "space-transcribe",
          path: normalized,
          ...(args.language ? { language: args.language } : {}),
          ...(args.includeTimestamps !== undefined
            ? { includeTimestamps: args.includeTimestamps }
            : {}),
          ...(args.contextPhrases?.length
            ? { contextPhrases: args.contextPhrases }
            : {}),
        },
        signal
      )
      if (!result.startsWith("{")) throw Error(result)
      const parsed = JSON.parse(result) as Record<string, unknown>
      return {
        content: [{ type: "text", text: JSON.stringify(parsed, null, 2) }],
        details: {},
      }
    },
  })

  return [transcribe]
}
