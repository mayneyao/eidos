import { ReferenceList, type SpaceReference } from "../agent-references"
import { Annotations, isAnnotation, readDraft } from "../composer/annotations"
import { referenceParts } from "../composer/reference-node"
import { useLayoutEffect, useRef, useState } from "react"
import { ChevronDown, MessageSquareText } from "lucide-react"
import { useEidosLiteI18n } from "../../i18n"

export function ReferencedText({
  text,
  open,
  onJump,
}: {
  text: string
  open?: (item: SpaceReference) => void
  onJump: (id: string, entry?: string) => void
}) {
  const { body, refs } = readDraft(text)
  const { parts, legacy } = referenceParts(
    body,
    refs.filter((r) => !isAnnotation(r))
  )
  return (
    <>
      <Annotations
        items={refs.filter(isAnnotation)}
        open={open}
        jump={onJump}
      />
      <ReferenceList items={legacy} open={open} jump={onJump} />
      {parts.map((part, i) =>
        typeof part === "string" ? (
          <SessionText key={i} text={part} onJump={onJump} />
        ) : (
          <ReferenceList
            key={i}
            inline
            items={[part.item]}
            open={open}
            jump={onJump}
          />
        )
      )}
    </>
  )
}
function SessionText({
  text,
  onJump,
}: {
  text: string
  onJump: (id: string, entry?: string) => void
}) {
  const parts = text.split(/(@\[[^\]\n]*\]\(session:[\w-]+(?:\/[\w-]+)?\))/g)
  return (
    <>
      {parts.map((part, index) => {
        const hit = /^@\[([^\]\n]*)\]\(session:([\w-]+)(?:\/([\w-]+))?\)$/.exec(
          part
        )
        return hit ? (
          <button
            className="pi-session-reference"
            key={index}
            onClick={() => onJump(hit[2], hit[3])}
          >
            @{hit[1]}
          </button>
        ) : (
          part
        )
      })}
    </>
  )
}
export function ForwardedMessage({
  title,
  text,
  jump,
  pending = false,
}: {
  title: string
  text: string
  jump: () => void
  pending?: boolean
}) {
  const { t } = useEidosLiteI18n()
  const body = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  useLayoutEffect(() => {
    const node = body.current
    if (!node || expanded) return
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, expanded])
  return (
    <>
      <div className="pi-delivery-source">
        <MessageSquareText size={14} />
        <span>{pending ? t("Queued from") : t("Sent by Eidos from")}</span>
        <button type="button" title={title} onClick={jump}>
          {title}
        </button>
      </div>
      <div className="pi-user-body">
        <div
          ref={body}
          className={expanded ? undefined : "pi-delivery-preview"}
        >
          {text}
        </div>
        {(overflow || expanded) && (
          <button
            type="button"
            className="pi-delivery-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t("Show less") : t("Show more")}
            <ChevronDown size={14} />
          </button>
        )}
      </div>
    </>
  )
}
export function ReviewSkill({
  text,
  onReview,
}: {
  text: string
  onReview: (source: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const source =
    /^```(?:skill|markdown|md)\s*\r?\n(---\r?\n[\s\S]*?\r?\n---\r?\n[\s\S]*?)\r?\n```[ \t]*$/m.exec(
      text
    )?.[1]
  return source && /^name:/m.test(source) && /^description:/m.test(source) ? (
    <button onClick={() => onReview(source + "\n")}>{t("Review skill")}</button>
  ) : null
}
