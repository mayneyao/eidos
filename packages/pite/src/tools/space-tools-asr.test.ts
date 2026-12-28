import { describe, expect, it, vi } from "vitest"
import type { ApprovalHost } from "../hosts/approval-host"
import type { SpaceHost } from "../hosts/space-host"
import type { BlobStore } from "../storage/blob-store"
import { ASR_READ_TOOLS, createSpaceTools } from "./space-tools"

describe("space_transcribe tool", () => {
  it("delegates audio transcription to SpaceHost when space access allows read", async () => {
    const transcribeAudio = vi.fn(async () => ({
      path: "audio/interview.wav",
      language: "en",
      durationSec: 18.4,
      text: "Hello from TinyASR.",
      segments: [{ start: 0, end: 18.4, text: "Hello from TinyASR." }],
      modelPack: "en-es-it-pt",
    }))
    const spaceHost = {
      transcribeAudio,
    } as unknown as SpaceHost

    const tools = createSpaceTools({
      threadId: "t1",
      turnId: "u1",
      spaceId: "s1",
      spaceHost,
      approvalHost: {} as ApprovalHost,
      blobStore: {} as BlobStore,
      access: () => "read",
      activeSkill: () => undefined,
      dirtyPaths: () => [],
      selections: () => [],
      supportsImageInput: () => false,
      textRevisions: new Map(),
      eidosPreconditions: new Map(),
    })

    expect(ASR_READ_TOOLS).toEqual(["space_transcribe"])
    const tool = tools.find((t) => t.name === "space_transcribe")!
    expect(tool).toBeDefined()

    const out = await tool.execute(
      "call-1",
      { path: "./audio/interview.wav", language: "en" },
      undefined,
      undefined,
      undefined as never
    )
    expect(transcribeAudio).toHaveBeenCalledWith("s1", {
      path: "audio/interview.wav",
      language: "en",
    })
    const text = out.content[0]?.type === "text" ? out.content[0].text : ""
    expect(JSON.parse(text)).toMatchObject({
      path: "audio/interview.wav",
      text: "Hello from TinyASR.",
    })
  })
})
