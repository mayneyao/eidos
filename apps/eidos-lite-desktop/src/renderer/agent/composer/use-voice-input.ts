import { useCallback, useEffect, useRef, useState } from "react"
import {
  MICROPHONE_PERMISSION_DENIED_PREFIX,
  MICROPHONE_PERMISSION_GUIDANCE_MESSAGE,
  type AsrDownloadProgress,
} from "../../../shared/agent/contracts"
import voiceWorkletUrl from "./voice-capture-worklet.js?url"

export type VoiceInputStatus =
  | "idle"
  | "downloading"
  | "starting"
  | "recording"
  | "finishing"

const TARGET_SAMPLE_RATE = 16_000
const CHUNK_SAMPLES = 3_200 // ~200ms at 16 kHz
const NOT_CONFIGURED_PREFIX = "ASR_NOT_CONFIGURED:"
const LEGACY_MICROPHONE_MESSAGE =
  "Microphone permission is required for voice input."

export function formatVoiceInputError(
  rawMessage: string,
  errorName?: string
): string {
  if (
    rawMessage.includes(MICROPHONE_PERMISSION_DENIED_PREFIX) ||
    rawMessage.includes(LEGACY_MICROPHONE_MESSAGE) ||
    errorName === "NotAllowedError"
  ) {
    return MICROPHONE_PERMISSION_GUIDANCE_MESSAGE
  }
  return rawMessage
}

export function downsampleTo16k(
  input: Float32Array,
  sourceRate: number
): Float32Array {
  if (sourceRate === TARGET_SAMPLE_RATE || input.length === 0) {
    return input
  }
  const ratio = sourceRate / TARGET_SAMPLE_RATE
  const outLength = Math.max(1, Math.floor(input.length / ratio))
  const out = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const s0 = input[idx] ?? 0
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0
    out[i] = s0 + (s1 - s0) * frac
  }
  return out
}

export function joinTranscriptParts(base: string, addition: string): string {
  const next = addition.trim()
  if (!next) return base
  if (!base) return next
  const lastChar = base.at(-1) ?? ""
  const firstChar = next[0] ?? ""
  const needsSpace =
    !/[\s\n]$/.test(base) &&
    /[A-Za-z0-9.,!?;:]$/.test(lastChar) &&
    /^[A-Za-z0-9]/.test(firstChar)
  return needsSpace ? `${base} ${next}` : `${base}${next}`
}

function cleanStreamingPartial(text: string): string {
  // tinyasr appends transient "..." on mid-sentence pauses and removes it
  // on the next syllable; strip it while streaming to prevent visual jitter.
  return text.replace(/(?:\.\.\.|…)+\s*$/, "").trim()
}

export interface UseVoiceInputOptions {
  getContextPhrases?: () => string[]
  onLiveText?: (text: string) => void
  onCommitText: (text: string) => void
  onCancelText?: () => void
}

export function useVoiceInput({
  getContextPhrases,
  onLiveText,
  onCommitText,
  onCancelText,
}: UseVoiceInputOptions) {
  const [status, setStatusState] = useState<VoiceInputStatus>("idle")
  const [transcript, setTranscript] = useState({ committed: "", partial: "" })
  const [error, setError] = useState<string | null>(null)
  const [needsConfig, setNeedsConfig] = useState(false)
  const [downloadProgress, setDownloadProgress] =
    useState<AsrDownloadProgress | null>(null)

  const statusRef = useRef<VoiceInputStatus>("idle")
  const sessionIdRef = useRef<string | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const nodeRef = useRef<AudioNode | null>(null)
  const sinkNodeRef = useRef<AudioNode | null>(null)
  const committedRef = useRef("")
  const partialRef = useRef("")
  const pushChainRef = useRef<Promise<void>>(Promise.resolve())
  const cancelledRef = useRef(false)
  const generationRef = useRef(0)
  const liveCallbackRef = useRef(onLiveText)
  const commitCallbackRef = useRef(onCommitText)
  const cancelCallbackRef = useRef(onCancelText)
  const contextRef = useRef(getContextPhrases)

  const setStatus = useCallback((next: VoiceInputStatus) => {
    statusRef.current = next
    setStatusState(next)
  }, [])

  useEffect(() => {
    liveCallbackRef.current = onLiveText
    commitCallbackRef.current = onCommitText
    cancelCallbackRef.current = onCancelText
    contextRef.current = getContextPhrases
  })

  const teardownAudio = useCallback(() => {
    if (nodeRef.current) {
      try {
        nodeRef.current.disconnect()
      } catch {
        // ignore
      }
      nodeRef.current = null
    }
    if (sinkNodeRef.current) {
      try {
        sinkNodeRef.current.disconnect()
      } catch {
        // ignore
      }
      sinkNodeRef.current = null
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current
      audioCtxRef.current = null
      void ctx.close().catch(() => {})
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!window.eidosLite?.onPiAsrProgress) return
    return window.eidosLite.onPiAsrProgress((progress) => {
      if (progress.status === "downloading") {
        setDownloadProgress(progress)
        if (statusRef.current === "starting") {
          setStatus("downloading")
        }
      } else if (progress.status === "ready") {
        setDownloadProgress(null)
      }
    })
  }, [setStatus])

  const setFormattedError = useCallback(
    (rawMessage: string, errorName?: string) => {
      if (rawMessage.includes(NOT_CONFIGURED_PREFIX)) {
        setNeedsConfig(true)
        const idx = rawMessage.indexOf(NOT_CONFIGURED_PREFIX)
        setError(rawMessage.slice(idx + NOT_CONFIGURED_PREFIX.length).trim())
      } else {
        setNeedsConfig(false)
        setError(formatVoiceInputError(rawMessage, errorName))
      }
    },
    []
  )

  const enqueueChunk = useCallback(
    (chunk: Float32Array) => {
      const activeId = sessionIdRef.current
      if (!activeId || cancelledRef.current) return
      pushChainRef.current = pushChainRef.current.then(async () => {
        if (sessionIdRef.current !== activeId || cancelledRef.current) return
        try {
          const res = await window.eidosLite.piAsrSessionPush(activeId, chunk)
          if (sessionIdRef.current !== activeId || cancelledRef.current) return

          let nextCommitted = committedRef.current
          let nextPartial = partialRef.current

          if (res.committedText) {
            nextCommitted = joinTranscriptParts(
              nextCommitted,
              res.committedText
            )
          }

          if (res.hasPartial) {
            const candidate = cleanStreamingPartial(
              joinTranscriptParts(res.openText, res.tailText)
            )
            if (candidate) {
              nextPartial = candidate
            } else if (res.committedText) {
              nextPartial = ""
            }
          } else if (res.clearPartial) {
            nextPartial = ""
          } else if (
            res.hasPartial === undefined &&
            res.clearPartial === undefined &&
            (res.openText || res.tailText)
          ) {
            const candidate = cleanStreamingPartial(
              joinTranscriptParts(res.openText, res.tailText)
            )
            if (candidate) nextPartial = candidate
          }

          if (
            nextCommitted !== committedRef.current ||
            nextPartial !== partialRef.current
          ) {
            committedRef.current = nextCommitted
            partialRef.current = nextPartial
            setTranscript({ committed: nextCommitted, partial: nextPartial })
            const combined = joinTranscriptParts(nextCommitted, nextPartial)
            if (combined) {
              liveCallbackRef.current?.(combined)
            }
          }
        } catch (err) {
          if (!cancelledRef.current) {
            setFormattedError(
              err instanceof Error ? err.message : String(err),
              err instanceof Error ? err.name : undefined
            )
          }
        }
      })
    },
    [setFormattedError]
  )

  const start = useCallback(async () => {
    if (statusRef.current !== "idle") return
    const generation = ++generationRef.current
    const isCurrent = () => generationRef.current === generation
    setError(null)
    setNeedsConfig(false)
    setTranscript({ committed: "", partial: "" })
    setDownloadProgress(null)
    committedRef.current = ""
    partialRef.current = ""
    cancelledRef.current = false
    pushChainRef.current = Promise.resolve()
    setStatus("starting")

    let startedSessionId: string | null = null
    try {
      const started = await window.eidosLite.piAsrSessionStart({
        contextPhrases: contextRef.current?.() ?? [],
      })
      startedSessionId = started.sessionId
      if (cancelledRef.current || !isCurrent()) {
        void window.eidosLite
          .piAsrSessionCancel(started.sessionId)
          .catch(() => {})
        if (isCurrent()) setStatus("idle")
        return
      }
      sessionIdRef.current = started.sessionId

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (cancelledRef.current || !isCurrent()) {
        for (const track of stream.getTracks()) track.stop()
        void window.eidosLite
          .piAsrSessionCancel(started.sessionId)
          .catch(() => {})
        if (sessionIdRef.current === started.sessionId) {
          sessionIdRef.current = null
        }
        if (isCurrent()) setStatus("idle")
        return
      }
      streamRef.current = stream

      const AudioCtx =
        window.AudioContext ||
        (
          window as unknown as {
            webkitAudioContext?: typeof AudioContext
          }
        ).webkitAudioContext
      if (!AudioCtx) {
        throw new Error("Web Audio API is not available")
      }
      const audioCtx = new AudioCtx()
      audioCtxRef.current = audioCtx
      if (
        audioCtx.state === "suspended" &&
        typeof audioCtx.resume === "function"
      ) {
        await audioCtx.resume()
      }
      const source = audioCtx.createMediaStreamSource(stream)

      const connectSilentSink = (node: AudioNode) => {
        if (typeof audioCtx.createGain === "function") {
          const silentSink = audioCtx.createGain()
          silentSink.gain.value = 0
          node.connect(silentSink)
          silentSink.connect(audioCtx.destination)
          sinkNodeRef.current = silentSink
        } else {
          node.connect(audioCtx.destination)
        }
      }

      let attachedWorklet = false
      if (audioCtx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        try {
          await audioCtx.audioWorklet.addModule(voiceWorkletUrl)
          const worklet = new AudioWorkletNode(
            audioCtx,
            "tinyasr-capture-processor"
          )
          worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
            if (event.data instanceof Float32Array) {
              enqueueChunk(event.data)
            }
          }
          source.connect(worklet)
          connectSilentSink(worklet)
          nodeRef.current = worklet
          attachedWorklet = true
        } catch {
          // Fall back to ScriptProcessorNode when AudioWorklet cannot load
          // (e.g. file:// origin or restricted worklet loader).
        }
      }

      if (!attachedWorklet) {
        const processor = audioCtx.createScriptProcessor(4096, 1, 1)
        const pending: number[] = []
        processor.onaudioprocess = (ev) => {
          const mono = ev.inputBuffer.getChannelData(0)
          const resampled = downsampleTo16k(mono, audioCtx.sampleRate)
          for (let i = 0; i < resampled.length; i++) {
            pending.push(resampled[i]!)
          }
          while (pending.length >= CHUNK_SAMPLES) {
            enqueueChunk(new Float32Array(pending.splice(0, CHUNK_SAMPLES)))
          }
        }
        source.connect(processor)
        connectSilentSink(processor)
        nodeRef.current = processor
      }

      setDownloadProgress(null)
      setStatus("recording")
    } catch (err) {
      if (!isCurrent()) {
        if (startedSessionId && sessionIdRef.current === startedSessionId) {
          sessionIdRef.current = null
          void window.eidosLite
            .piAsrSessionCancel(startedSessionId)
            .catch(() => {})
        }
        return
      }
      teardownAudio()
      if (sessionIdRef.current) {
        const id = sessionIdRef.current
        sessionIdRef.current = null
        void window.eidosLite.piAsrSessionCancel(id).catch(() => {})
      }
      setDownloadProgress(null)
      setStatus("idle")
      if (!cancelledRef.current) {
        setFormattedError(
          err instanceof Error ? err.message : String(err),
          err instanceof Error ? err.name : undefined
        )
      }
    }
  }, [enqueueChunk, setFormattedError, setStatus, teardownAudio])

  const stop = useCallback(async () => {
    const activeId = sessionIdRef.current
    if (!activeId) {
      generationRef.current++
      cancelledRef.current = true
      teardownAudio()
      setStatus("idle")
      setDownloadProgress(null)
      return
    }
    const generation = generationRef.current
    const isCurrent = () => generationRef.current === generation
    setStatus("finishing")
    teardownAudio()
    try {
      await pushChainRef.current
      if (!isCurrent()) return
      if (sessionIdRef.current === activeId) {
        sessionIdRef.current = null
      }
      const finalStep = await window.eidosLite.piAsrSessionFinish(activeId)
      if (!isCurrent()) return
      const finalText = finalStep.replacedText?.trim()
        ? finalStep.replacedText.trim()
        : joinTranscriptParts(
            committedRef.current,
            joinTranscriptParts(
              finalStep.committedText,
              finalStep.hasPartial
                ? cleanStreamingPartial(
                    joinTranscriptParts(finalStep.openText, finalStep.tailText)
                  )
                : finalStep.clearPartial
                  ? ""
                  : partialRef.current
            )
          ).trim()
      if (finalText) {
        commitCallbackRef.current(finalText)
      }
    } catch (err) {
      if (isCurrent() && !cancelledRef.current) {
        setFormattedError(
          err instanceof Error ? err.message : String(err),
          err instanceof Error ? err.name : undefined
        )
      }
    } finally {
      if (isCurrent()) {
        committedRef.current = ""
        partialRef.current = ""
        setTranscript({ committed: "", partial: "" })
        setDownloadProgress(null)
        setStatus("idle")
      }
    }
  }, [setFormattedError, setStatus, teardownAudio])

  const cancel = useCallback(() => {
    generationRef.current++
    cancelledRef.current = true
    teardownAudio()
    const activeId = sessionIdRef.current
    sessionIdRef.current = null
    if (activeId) {
      void window.eidosLite.piAsrSessionCancel(activeId).catch(() => {})
    }
    committedRef.current = ""
    partialRef.current = ""
    setTranscript({ committed: "", partial: "" })
    setDownloadProgress(null)
    setError(null)
    setNeedsConfig(false)
    setStatus("idle")
    cancelCallbackRef.current?.()
  }, [setStatus, teardownAudio])

  const toggle = useCallback(() => {
    if (statusRef.current === "idle") {
      void start()
    } else if (statusRef.current === "recording") {
      void stop()
    } else {
      cancel()
    }
  }, [cancel, start, stop])

  const dismissError = useCallback(() => {
    setError(null)
    setNeedsConfig(false)
  }, [])

  useEffect(() => {
    return () => {
      generationRef.current++
      cancelledRef.current = true
      teardownAudio()
      const activeId = sessionIdRef.current
      sessionIdRef.current = null
      if (activeId) {
        void window.eidosLite?.piAsrSessionCancel?.(activeId).catch(() => {})
      }
    }
  }, [teardownAudio])

  return {
    status,
    committedText: transcript.committed,
    partialText: transcript.partial,
    downloadProgress,
    error,
    needsConfig,
    dismissError,
    start,
    stop,
    cancel,
    toggle,
  }
}
