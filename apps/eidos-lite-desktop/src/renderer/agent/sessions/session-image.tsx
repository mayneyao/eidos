import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { GeneratedImage } from "./generated-actions"
import { ImageIcon, X } from "lucide-react"
import type { PiMessage, PiImage } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"

export type ImageHost = {
  spaceId: string
  sessionId?: string | null
  channel: number
  preview: (src: string) => void
}

export const imageUrl = (image: PiImage) =>
  `data:${image.mimeType};base64,${image.data}`

// Fetch only visible attachments. Session snapshots contain counts, never image bytes.
export function SessionImage({
  host,
  message,
  index,
  source = false,
  generated,
}: {
  host: ImageHost
  message: PiMessage
  index: number
  source?: boolean
  generated?: boolean
}) {
  const { t } = useEidosLiteI18n()
  const button = useRef<HTMLButtonElement>(null)
  const { spaceId, sessionId, channel } = host
  const { entryId } = message
  const immediate = message.previewImages?.[index]
  const immediateSrc = immediate ? imageUrl(immediate) : undefined
  const [loadedSrc, setLoadedSrc] = useState<string | null | undefined>()
  useEffect(() => {
    const node = button.current
    if (immediateSrc) return
    setLoadedSrc(undefined)
    if (!node || !entryId || !sessionId) return
    let active = true
    let off: (() => void) | undefined
    function load() {
      if (!entryId || !sessionId || off || !active) return
      off = window.eidosLite.onPiEvent((space, event) => {
        if (
          space !== spaceId ||
          (event.channel ?? 0) !== channel ||
          event.type !== "session-image" ||
          event.sessionId !== sessionId ||
          event.entryId !== entryId ||
          event.index !== index
        )
          return
        setLoadedSrc(
          event.blobUrl ?? (event.image ? imageUrl(event.image) : null)
        )
        off?.()
      })
      void window.eidosLite
        .piCommand(spaceId, {
          type: "session-image",
          channel,
          sessionId,
          entryId,
          index,
        })
        .catch(() => {
          if (active) {
            setLoadedSrc(null)
            off?.()
          }
        })
    }
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              observer?.disconnect()
              load()
            }
          })
    if (observer) observer.observe(node)
    else load()
    return () => {
      active = false
      observer?.disconnect()
      off?.()
    }
  }, [channel, spaceId, sessionId, entryId, index, immediateSrc])
  const src = immediateSrc ?? loadedSrc
  const label = t("Image") + " " + (entryId ? entryId + "-" : "") + (index + 1)
  const preview = (
    <button
      type="button"
      className={source ? "pi-source-image" : "pi-sent-image"}
      role={source ? "menuitem" : undefined}
      ref={button}
      aria-label={label}
      title={src === null ? t("Unavailable") : label}
      disabled={!src}
      onClick={() => src && host.preview(src)}
    >
      {src ? <img alt="" src={src} /> : <ImageIcon />}
      {source && <span>{label}</span>}
    </button>
  )
  return generated ? (
    <GeneratedImage src={src}>{preview}</GeneratedImage>
  ) : (
    preview
  )
}

export function ImagePreview({
  src,
  close,
}: {
  src: string
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { t } = useEidosLiteI18n()
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog
      ref={dialog}
      className="pi-preview-dialog"
      aria-label={t("Image")}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <img src={src} alt={t("Image")} />
      <button aria-label={t("Close")} onClick={close}>
        <X />
      </button>
    </dialog>,
    document.body
  )
}
