// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AsrDownloadProgress } from "../../../shared/agent/contracts"
import {
  downsampleTo16k,
  formatVoiceInputError,
  useVoiceInput,
} from "./use-voice-input"

describe("useVoiceInput", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("downsamples 48kHz audio to 16kHz", () => {
    const input = new Float32Array(4800)
    for (let i = 0; i < input.length; i++) input[i] = i / 4800
    const out = downsampleTo16k(input, 48_000)
    expect(out.length).toBe(1600)
    expect(out[0]).toBeCloseTo(0, 4)
    expect(out[1599]).toBeCloseTo(1, 2)
  })

  it("preserves partial text across empty push responses without flickering", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)

    let progressCb: ((p: AsrDownloadProgress) => void) | undefined
    const piAsrSessionStart = vi.fn(async () => {
      progressCb?.({
        assetId: "zh",
        language: "zh-Hans",
        downloadedBytes: 50,
        totalBytes: 100,
        percent: 50,
        status: "downloading",
      })
      return { sessionId: "sess-1", language: "zh-Hans", chunkMs: 640 }
    })
    const piAsrSessionPush = vi
      .fn()
      .mockResolvedValueOnce({
        committedText: "",
        openText: "你好",
        tailText: "世...",
        hasPartial: true,
        clearPartial: false,
      })
      .mockResolvedValueOnce({
        // Empty chunk between 640ms model updates: must NOT wipe partialText
        committedText: "",
        openText: "",
        tailText: "",
        hasPartial: false,
        clearPartial: false,
      })
      .mockResolvedValueOnce({
        // Empty Partial event during pause: must NOT wipe partialText either
        committedText: "",
        openText: "",
        tailText: "",
        hasPartial: true,
        clearPartial: false,
      })
      .mockResolvedValueOnce({
        committedText: "你好，世界",
        openText: "",
        tailText: "",
        hasPartial: false,
        clearPartial: true,
      })
    const piAsrSessionFinish = vi.fn(async () => ({
      committedText: "",
      openText: "",
      tailText: "",
      hasPartial: false,
      clearPartial: true,
      replacedText: "你好，世界。",
    }))
    const piAsrSessionCancel = vi.fn(async () => {})

    vi.stubGlobal("eidosLite", {
      piAsrSessionStart,
      piAsrSessionPush,
      piAsrSessionFinish,
      piAsrSessionCancel,
      onPiAsrProgress: (cb: (p: AsrDownloadProgress) => void) => {
        progressCb = cb
        return () => {
          progressCb = undefined
        }
      },
    })

    const stopTrack = vi.fn()
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: stopTrack }],
        })),
      },
    })

    const processor = {
      onaudioprocess: null as ((ev: unknown) => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    class FakeAudioContext {
      sampleRate = 16_000
      destination = {}
      createMediaStreamSource() {
        return { connect: vi.fn() }
      }
      createScriptProcessor() {
        return processor
      }
      close = vi.fn(async () => {})
    }
    vi.stubGlobal("AudioContext", FakeAudioContext)

    const liveUpdates: string[] = []
    const committed: string[] = []
    let latest!: ReturnType<typeof useVoiceInput>

    function Harness() {
      latest = useVoiceInput({
        getContextPhrases: () => ["Eidos"],
        onLiveText: (text) => liveUpdates.push(text),
        onCommitText: (text) => committed.push(text),
      })
      return null
    }

    const host = document.body.appendChild(document.createElement("div"))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(<Harness />)
      })
      await act(async () => {
        await latest.start()
      })
      expect(latest.status).toBe("recording")
      expect(piAsrSessionStart).toHaveBeenCalledWith({
        contextPhrases: ["Eidos"],
      })

      const pushChunk = async () => {
        await act(async () => {
          processor.onaudioprocess?.({
            inputBuffer: {
              getChannelData: () => new Float32Array(3200),
            },
          })
          await Promise.resolve()
          await Promise.resolve()
        })
      }

      // 1st push: partial arrives (trailing "..." stripped)
      await pushChunk()
      expect(latest.partialText).toBe("你好世")

      // 2nd push: empty response -> partialText MUST stay intact (zero flicker)
      await pushChunk()
      expect(latest.partialText).toBe("你好世")

      // 3rd push: empty Partial event -> partialText MUST still stay intact
      await pushChunk()
      expect(latest.partialText).toBe("你好世")

      // 4th push: commit clears partial and appends to committedText
      await pushChunk()
      expect(latest.committedText).toBe("你好，世界")
      expect(latest.partialText).toBe("")
      expect(liveUpdates).toEqual(["你好世", "你好，世界"])

      await act(async () => {
        await latest.stop()
      })
      expect(latest.status).toBe("idle")
      expect(stopTrack).toHaveBeenCalledOnce()
      expect(committed).toEqual(["你好，世界。"])
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it("normalizes raw Electron microphone errors to localized guidance", () => {
    const wrapper =
      "Error invoking remote method 'eidos-lite:pi-asr-session-start': Error: MICROPHONE_PERMISSION_DENIED: Microphone access was denied for voice input. On macOS, open System Settings → Privacy & Security → Microphone and enable Eidos Lite, then try again."
    expect(formatVoiceInputError(wrapper)).toBe(
      "Microphone access was denied for voice input. On macOS, open System Settings → Privacy & Security → Microphone and enable Eidos Lite, then try again."
    )
    expect(
      formatVoiceInputError(
        "Error invoking remote method 'eidos-lite:pi-asr-session-start': Error: Microphone permission is required for voice input."
      )
    ).toBe(
      "Microphone access was denied for voice input. On macOS, open System Settings → Privacy & Security → Microphone and enable Eidos Lite, then try again."
    )
    expect(formatVoiceInputError("NotAllowedError", "NotAllowedError")).toBe(
      "Microphone access was denied for voice input. On macOS, open System Settings → Privacy & Security → Microphone and enable Eidos Lite, then try again."
    )
    expect(formatVoiceInputError("boom")).toBe("boom")
  })

  it("sets needsConfig when speech model is not configured in Settings", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal("eidosLite", {
      piAsrSessionStart: vi.fn(async () => {
        throw new Error(
          "ASR_NOT_CONFIGURED: Configure a speech model in Settings → Models."
        )
      }),
      piAsrSessionPush: vi.fn(),
      piAsrSessionFinish: vi.fn(),
      piAsrSessionCancel: vi.fn(),
      onPiAsrProgress: () => () => {},
    })

    let latest!: ReturnType<typeof useVoiceInput>
    function Harness() {
      latest = useVoiceInput({ onCommitText: () => {} })
      return null
    }
    const host = document.body.appendChild(document.createElement("div"))
    const root = createRoot(host)
    try {
      await act(async () => root.render(<Harness />))
      await act(async () => {
        await latest.start()
      })
      expect(latest.status).toBe("idle")
      expect(latest.needsConfig).toBe(true)
      expect(latest.error).toBe(
        "Configure a speech model in Settings → Models."
      )
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it("falls back to ScriptProcessorNode when AudioWorklet addModule fails", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)

    const piAsrSessionStart = vi.fn(async () => ({
      sessionId: "sess-fallback",
      language: "en",
      chunkMs: 320,
    }))
    const piAsrSessionPush = vi.fn(async () => ({
      committedText: "hello",
      openText: "",
      tailText: "",
      hasPartial: false,
      clearPartial: true,
    }))
    const piAsrSessionFinish = vi.fn(async () => ({
      committedText: "",
      openText: "",
      tailText: "",
      replacedText: "Hello.",
    }))
    const piAsrSessionCancel = vi.fn(async () => {})

    vi.stubGlobal("eidosLite", {
      piAsrSessionStart,
      piAsrSessionPush,
      piAsrSessionFinish,
      piAsrSessionCancel,
      onPiAsrProgress: () => () => {},
    })

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn() }],
        })),
      },
    })

    const processor = {
      onaudioprocess: null as ((ev: unknown) => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    const silentGain = {
      gain: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    vi.stubGlobal("AudioWorkletNode", class {})
    class RejectingWorkletAudioContext {
      sampleRate = 16_000
      state = "suspended"
      destination = {}
      audioWorklet = {
        addModule: vi.fn(async () => {
          throw new Error("Unable to load a worklet's module.")
        }),
      }
      resume = vi.fn(async () => {
        this.state = "running"
      })
      createMediaStreamSource() {
        return { connect: vi.fn() }
      }
      createScriptProcessor() {
        return processor
      }
      createGain() {
        return silentGain
      }
      close = vi.fn(async () => {})
    }
    vi.stubGlobal("AudioContext", RejectingWorkletAudioContext)

    const committed: string[] = []
    let latest!: ReturnType<typeof useVoiceInput>

    function Harness() {
      latest = useVoiceInput({
        onCommitText: (text) => committed.push(text),
      })
      return null
    }

    const host = document.body.appendChild(document.createElement("div"))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(<Harness />)
      })
      await act(async () => {
        await latest.start()
      })
      expect(latest.status).toBe("recording")
      expect(latest.error).toBeNull()
      expect(silentGain.gain.value).toBe(0)

      await act(async () => {
        processor.onaudioprocess?.({
          inputBuffer: {
            getChannelData: () => new Float32Array(3200),
          },
        })
      })
      expect(piAsrSessionPush).toHaveBeenCalledOnce()

      await act(async () => {
        await latest.stop()
      })
      expect(committed).toEqual(["Hello."])
      expect(silentGain.disconnect).toHaveBeenCalledOnce()
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it("stale cancelled start cannot clobber a restarted recording", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)

    type StartResult = { sessionId: string; language: string; chunkMs: number }
    let resolveFirstStart!: (value: StartResult) => void
    const piAsrSessionStart = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<StartResult>((resolve) => {
            resolveFirstStart = resolve
          })
      )
      .mockResolvedValueOnce({
        sessionId: "sess-2",
        language: "en",
        chunkMs: 320,
      })
    const piAsrSessionCancel = vi.fn(async () => {})
    vi.stubGlobal("eidosLite", {
      piAsrSessionStart,
      piAsrSessionPush: vi.fn(async () => ({
        committedText: "",
        openText: "",
        tailText: "",
        hasPartial: false,
        clearPartial: false,
      })),
      piAsrSessionFinish: vi.fn(async () => ({
        committedText: "",
        openText: "",
        tailText: "",
        hasPartial: false,
        clearPartial: true,
        replacedText: "Second take.",
      })),
      piAsrSessionCancel,
      onPiAsrProgress: () => () => {},
    })

    const getUserMedia = vi.fn(async () => ({
      getTracks: () => [{ stop: vi.fn() }],
    }))
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    })

    class FakeAudioContext {
      sampleRate = 16_000
      destination = {}
      createMediaStreamSource() {
        return { connect: vi.fn() }
      }
      createScriptProcessor() {
        return { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() }
      }
      close = vi.fn(async () => {})
    }
    vi.stubGlobal("AudioContext", FakeAudioContext)

    const committed: string[] = []
    let latest!: ReturnType<typeof useVoiceInput>
    function Harness() {
      latest = useVoiceInput({
        onCommitText: (text) => committed.push(text),
      })
      return null
    }

    const host = document.body.appendChild(document.createElement("div"))
    const root = createRoot(host)
    try {
      await act(async () => root.render(<Harness />))

      let firstStart!: Promise<void>
      await act(async () => {
        firstStart = latest.start()
      })
      expect(latest.status).toBe("starting")

      await act(async () => {
        latest.cancel()
      })
      expect(latest.status).toBe("idle")

      await act(async () => {
        resolveFirstStart({
          sessionId: "sess-1",
          language: "en",
          chunkMs: 320,
        })
        await firstStart
      })
      expect(piAsrSessionCancel).toHaveBeenCalledWith("sess-1")
      expect(getUserMedia).not.toHaveBeenCalled()
      expect(latest.status).toBe("idle")

      await act(async () => {
        await latest.start()
      })
      expect(latest.status).toBe("recording")
      expect(getUserMedia).toHaveBeenCalledOnce()

      await act(async () => {
        await latest.stop()
      })
      expect(latest.status).toBe("idle")
      expect(committed).toEqual(["Second take."])
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
