import { describe, expect, it, vi } from "vitest"
import { asrTools } from "./pi-asr-tools"

describe("pi-asr-tools", () => {
  it("validates Space-relative audio paths and forwards transcribe requests", async () => {
    const request = vi.fn(async () =>
      JSON.stringify({
        path: "recordings/demo.mp3",
        language: "zh-Hans",
        durationSec: 12.5,
        text: "你好，这是测试录音。",
        segments: [{ start: 0, end: 12.5, text: "你好，这是测试录音。" }],
        modelPack: "zh",
      })
    )
    const [tool] = asrTools({ request })
    expect(tool.name).toBe("space_transcribe")

    const output = await tool.execute(
      "call-1",
      {
        path: "./recordings/demo.mp3",
        language: "zh",
        includeTimestamps: true,
        contextPhrases: ["Eidos"],
      },
      undefined,
      undefined,
      undefined as never
    )

    expect(request).toHaveBeenCalledWith(
      {
        type: "space-transcribe",
        path: "recordings/demo.mp3",
        language: "zh",
        includeTimestamps: true,
        contextPhrases: ["Eidos"],
      },
      undefined
    )
    const text =
      output.content[0]?.type === "text" ? output.content[0].text : ""
    expect(JSON.parse(text)).toMatchObject({
      path: "recordings/demo.mp3",
      text: "你好，这是测试录音。",
    })
  })

  it("rejects hidden, traversal, and .eidos paths", async () => {
    const request = vi.fn()
    const [tool] = asrTools({ request })
    for (const bad of ["../outside.wav", ".secret/a.mp3", "notes.eidos"]) {
      await expect(
        tool.execute(
          "call-bad",
          { path: bad },
          undefined,
          undefined,
          undefined as never
        )
      ).rejects.toThrow(/ASR_INVALID_PATH/)
    }
    expect(request).not.toHaveBeenCalled()
  })

  it("rejects transcription in inspection-only runs without calling the host", async () => {
    const request = vi.fn()
    const [tool] = asrTools({ request, writable: () => false })
    await expect(
      tool.execute(
        "call-ro",
        { path: "recordings/demo.mp3" },
        undefined,
        undefined,
        undefined as never
      )
    ).rejects.toThrow(/PERMISSION_DENIED/)
    expect(request).not.toHaveBeenCalled()
  })
})
