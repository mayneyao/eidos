import { memo, useLayoutEffect, useRef, useSyncExternalStore } from "react"
import { marked } from "marked"
import { renderSafeMarkdown } from "../../markdown-preview"

// The worker can finish a tool step before the next paint. Keep the complete
// suffix available synchronously, including while the session is hidden.
export class ReplyStream {
  private text = ""
  private frame?: number
  private listeners = new Set<() => void>()
  snapshot = () => this.text
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  append(delta: string) {
    this.text += delta
    if (!this.listeners.size || this.frame !== undefined) return
    const publish = () => {
      this.frame = undefined
      this.listeners.forEach((fn) => fn())
    }
    if (typeof requestAnimationFrame === "undefined") publish()
    else this.frame = requestAnimationFrame(publish)
  }
  cancel() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    this.frame = undefined
  }
}

type Prefix = { end: number; blocks: string[] }
// Keep the last token open. Blank lines inside lists, tables or fenced
// code aren't independent block boundaries. The final reply is parsed as
// one document again for reference definitions and other cross-block markup.
export function splitReply(
  text: string,
  prefix: Prefix = { end: 0, blocks: [] }
) {
  const tail = text.slice(prefix.end)
  if (tail.length < 1024 || !tail.includes("\n\n", 766)) return prefix
  const tokens = marked.lexer(tail, { gfm: true })
  let cursor = 0,
    start = 0
  const blocks = []
  for (const token of tokens) {
    if (!tail.startsWith(token.raw, cursor)) break
    if (
      cursor - start >= 768 &&
      token.type !== "space" &&
      tail.slice(cursor - 2, cursor) === "\n\n"
    ) {
      blocks.push(tail.slice(start, cursor))
      start = cursor
    }
    cursor += token.raw.length
  }
  return start
    ? { end: prefix.end + start, blocks: [...prefix.blocks, ...blocks] }
    : prefix
}

export const AgentReply = memo(function AgentReply({
  text,
  links,
}: {
  text: string
  links: boolean
}) {
  return (
    <div
      data-reply-text=""
      dangerouslySetInnerHTML={{
        __html: renderSafeMarkdown(text, true, links, true),
      }}
    />
  )
})

export const StreamingReply = memo(function StreamingReply({
  stream,
  base,
  links,
  onPaint,
}: {
  stream: ReplyStream
  base: string
  links: boolean
  onPaint: () => void
}) {
  const suffix = useSyncExternalStore(stream.subscribe, stream.snapshot)
  const text = base + suffix
  const cache = useRef<{ stream: ReplyStream; base: string; prefix: Prefix }>()
  const previous = cache.current
  const prefix = splitReply(
    text,
    previous?.stream === stream && previous.base === base
      ? previous.prefix
      : undefined
  )
  useLayoutEffect(() => {
    cache.current = { stream, base, prefix }
    onPaint()
  }, [stream, base, prefix, suffix, onPaint])
  return (
    <div className="pi-stream">
      {prefix.blocks.map((block, i) => (
        <AgentReply key={i} text={block} links={links} />
      ))}
      <AgentReply key="tail" text={text.slice(prefix.end)} links={links} />
    </div>
  )
})
