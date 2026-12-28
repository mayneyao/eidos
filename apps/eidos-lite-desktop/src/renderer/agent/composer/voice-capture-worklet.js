const TARGET_SAMPLE_RATE = 16000
const CHUNK_SAMPLES = 3200 // ~200ms at 16 kHz

class TinyAsrCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / TARGET_SAMPLE_RATE
    this.buffer = []
    this.pos = 0
  }

  process(inputs) {
    const input = inputs[0]?.[0]
    if (!input || input.length === 0) return true
    if (this.ratio === 1) {
      for (let i = 0; i < input.length; i++) {
        this.buffer.push(input[i])
      }
    } else {
      let pos = this.pos
      while (pos < input.length) {
        const idx = Math.floor(pos)
        const frac = pos - idx
        const s0 = input[idx] ?? 0
        const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0
        this.buffer.push(s0 + (s1 - s0) * frac)
        pos += this.ratio
      }
      this.pos = pos - input.length
    }
    while (this.buffer.length >= CHUNK_SAMPLES) {
      const chunk = new Float32Array(this.buffer.splice(0, CHUNK_SAMPLES))
      this.port.postMessage(chunk, [chunk.buffer])
    }
    return true
  }
}

registerProcessor("tinyasr-capture-processor", TinyAsrCaptureProcessor)
