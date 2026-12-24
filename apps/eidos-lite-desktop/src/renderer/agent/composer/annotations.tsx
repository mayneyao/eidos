import { useRef, useState } from "react"
import {
  MessageSquareText,
  Pencil,
  Trash2,
  X,
  Check,
  ExternalLink,
} from "lucide-react"
import { useEidosLiteI18n } from "../../i18n"
import {
  splitReferences,
  webHost,
  type ChatQuote,
  type Reference,
  type SpaceReference,
} from "../agent-references"
import { referenceParts, referenceMark } from "./reference-node"

export type Annotation = ChatQuote | (SpaceReference & { quote: string })
export function isAnnotation(item: Reference): item is Annotation {
  return typeof item !== "string" && ("chatQuote" in item || !!item.quote)
}

// Normalize drafts written before excerpts were separated from inline mentions.
export function readDraft(text: string) {
  const { body, refs } = splitReferences(text)
  const notes = refs.filter(isAnnotation)
  if (!notes.length) return { body, refs }
  const { parts, legacy } = referenceParts(body, refs)
  const inline = legacy.filter((r) => !isAnnotation(r))
  const content = parts
    .map((p) => {
      if (typeof p === "string") return p
      if (isAnnotation(p.item)) return ""
      return referenceMark(p.item, inline.push(p.item) - 1)
    })
    .join("")
  return { body: content, refs: [...inline, ...notes] }
}

export function Annotations({
  items,
  update,
  open,
  jump,
}: {
  items: Annotation[]
  update?: (items: Annotation[]) => void
  open?: (item: SpaceReference) => void
  jump?: (id: string, entry?: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const [editing, setEditing] = useState<number>()
  const popup = useRef<HTMLDivElement>(null)
  if (!items.length) return null
  const count =
    items.length === 1 && "skillContext" in items[0] && items[0].skillContext
      ? t("Skill context")
      : items.length === 1
        ? t("1 annotation")
        : t("{count} annotations", { count: items.length })
  return (
    <span className="pi-notes">
      <button type="button" onClick={() => popup.current?.togglePopover()}>
        <MessageSquareText />
        {count}
      </button>
      {update && (
        <button
          type="button"
          aria-label={t("Remove all annotations")}
          onClick={() => {
            setEditing(undefined)
            update([])
          }}
        >
          <X />
        </button>
      )}
      <div
        className="pi-note-popover"
        {...{ popover: "auto" }}
        ref={popup}
        aria-label={count}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {items.map((item, i) => {
          const chat = "chatQuote" in item
          const text = chat ? item.chatQuote : item.quote
          const web = chat ? item.web : undefined
          const source = chat ? item.source : undefined
          const label = chat
            ? web
              ? webHost(web.url)
              : item.skillContext
                ? t("Skill context")
                : t("Selected text")
            : item.path
          const go =
            !chat && open
              ? () => open(item)
              : source && jump
                ? () => jump(source.sessionId, source.entryId)
                : web
                  ? () => void window.eidosLite.openExternalUrl(web.url)
                  : undefined
          return (
            <div className="pi-note" key={i}>
              <span>{i + 1}.</span>
              <div>
                {go ? (
                  <button
                    type="button"
                    className="pi-note-source"
                    onClick={() => {
                      popup.current?.hidePopover()
                      go()
                    }}
                    title={web?.url ?? label}
                  >
                    {label}
                    <ExternalLink />
                  </button>
                ) : (
                  label
                )}
                <div className="pi-note-text">{text}</div>
                {update && editing === i ? (
                  <textarea
                    autoFocus
                    aria-label={t("Add a comment")}
                    placeholder={t("Add a comment")}
                    value={item.comment ?? ""}
                    onChange={(e) =>
                      update(
                        items.map((a, index) =>
                          index === i
                            ? { ...a, comment: e.target.value || undefined }
                            : a
                        )
                      )
                    }
                    onKeyDown={(e) => {
                      if (
                        e.key === "Escape" ||
                        (!e.nativeEvent.isComposing &&
                          e.key === "Enter" &&
                          !e.shiftKey)
                      ) {
                        e.preventDefault()
                        setEditing(undefined)
                      }
                    }}
                  />
                ) : (
                  item.comment && (
                    <div className="pi-note-comment">{item.comment}</div>
                  )
                )}
              </div>
              {update && (
                <span className="pi-note-actions">
                  <button
                    type="button"
                    aria-label={
                      editing === i ? t("Save") : t("Edit annotation")
                    }
                    onClick={() => setEditing(editing === i ? undefined : i)}
                  >
                    {editing === i ? <Check /> : <Pencil />}
                  </button>
                  <button
                    type="button"
                    aria-label={t("Remove")}
                    onClick={() => {
                      setEditing(undefined)
                      update(items.filter((_, index) => index !== i))
                    }}
                  >
                    <Trash2 />
                  </button>
                </span>
              )}
            </div>
          )
        })}
      </div>
    </span>
  )
}
