/**
 * Ordered, coalescing autosave for the standalone Markdown editor.
 *
 * Typing never writes per keystroke: a save fires `idleMs` after typing stops and never later than `maxDelayMs`
 * after the first unsaved change. Explicit flushes (leave, background,
 * retry) cancel the timer and write immediately.
 *
 * Writes are single-flight and ordered: while one `markdown.save` request is
 * in flight, newer text is held in `latest` and written by the same drain
 * loop with the digest returned by the previous save, so the host never
 * observes overlapping or reordered saves.
 */
export const AUTOSAVE_IDLE_MS = 300
export const AUTOSAVE_MAX_DELAY_MS = 1000

export type AutosaveState = "saving" | "saved" | "error"

export type AutosaveResult = {
  digest: string
  path?: string
  text?: string
}

export type MarkdownAutosaverOptions = {
  /** Text the editor opened with. */
  initialText: string
  /** Recovered drafts are dirty on open: they must be written even unedited. */
  recovered?: boolean
  digest: string
  save: (value: string, digest: string) => Promise<AutosaveResult>
  onState?: (state: AutosaveState) => void
  onError?: (error: unknown) => void
  /** Host-applied text (a save normalized the document) to echo into the editor. */
  onExternalText?: (text: string) => void
  onPath?: (path: string) => void
  idleMs?: number
  maxDelayMs?: number
}

export class MarkdownAutosaver {
  private latest: string
  private saved: string | null
  private digest: string
  private readonly save: MarkdownAutosaverOptions["save"]
  private readonly onState?: MarkdownAutosaverOptions["onState"]
  private readonly onError?: MarkdownAutosaverOptions["onError"]
  private readonly onExternalText?: MarkdownAutosaverOptions["onExternalText"]
  private readonly onPath?: MarkdownAutosaverOptions["onPath"]
  private readonly idleMs: number
  private readonly maxDelayMs: number
  private timer: ReturnType<typeof setTimeout> | null = null
  private inFlight: Promise<void> | null = null
  private firstUnsavedAt: number | null = null

  constructor(options: MarkdownAutosaverOptions) {
    this.latest = options.initialText
    this.saved = options.recovered ? null : options.initialText
    this.digest = options.digest
    this.save = options.save
    this.onState = options.onState
    this.onError = options.onError
    this.onExternalText = options.onExternalText
    this.onPath = options.onPath
    this.idleMs = options.idleMs ?? AUTOSAVE_IDLE_MS
    this.maxDelayMs = options.maxDelayMs ?? AUTOSAVE_MAX_DELAY_MS
  }

  get text(): string {
    return this.latest
  }

  get currentDigest(): string {
    return this.digest
  }

  get dirty(): boolean {
    return this.latest !== this.saved
  }

  /** Record a keystroke's text and arm the coalescing window if needed. */
  schedule(text: string): void {
    if (text === this.latest) return
    this.latest = text
    this.onState?.("saving")
    this.cancelTimer()
    const now = Date.now()
    if (this.firstUnsavedAt === null) this.firstUnsavedAt = now
    // Bounded durability: fire after the idle window, but never more than
    // maxDelayMs past the first unsaved change (a zero delay retries a
    // previously failed save on the next keystroke).
    const delay = Math.max(
      0,
      Math.min(this.idleMs, this.maxDelayMs - (now - this.firstUnsavedAt))
    )
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush().catch(() => {})
    }, delay)
  }

  /**
   * Write now, draining text typed while a save was in flight.
   * `finalText` (from an explicit save shortcut) is recorded first.
   */
  async flush(finalText?: string): Promise<void> {
    if (finalText !== undefined && finalText !== this.latest) {
      this.latest = finalText
      this.onState?.("saving")
    }
    this.cancelTimer()
    if (this.inFlight) await this.inFlight
    if (!this.dirty) {
      this.firstUnsavedAt = null
      this.onState?.("saved")
      return
    }
    this.onState?.("saving")
    const task = this.drain()
    this.inFlight = task
    try {
      await task
    } catch (error) {
      this.onError?.(error)
      this.onState?.("error")
      throw error
    } finally {
      if (this.inFlight === task) this.inFlight = null
    }
  }

  private async drain(): Promise<void> {
    while (this.dirty) {
      const value = this.latest
      const result = await this.save(value, this.digest)
      this.digest = result.digest
      this.saved = result.text ?? value
      if (
        this.latest === value &&
        result.text !== undefined &&
        result.text !== value
      ) {
        // The host normalized the saved text; echo it into the editor once.
        this.latest = result.text
        this.saved = result.text
        this.onExternalText?.(result.text)
      }
      if (result.path) this.onPath?.(result.path)
    }
    this.firstUnsavedAt = null
    if (!this.dirty) this.onState?.("saved")
  }

  cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  dispose(): void {
    this.cancelTimer()
  }
}
