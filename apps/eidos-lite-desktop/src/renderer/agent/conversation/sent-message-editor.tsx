import {
  useLayoutEffect,
  useMemo,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react"
import { Paperclip } from "lucide-react"
import { AgentComposer, type ComposerHandle } from "../composer/agent-composer"
import { Annotations, isAnnotation } from "../composer/annotations"
import { withReferences, type Reference } from "../agent-references"
import type { PanelProps } from "../panel-types"
import type { PiMessage } from "../../../shared/agent/pi"
import { useEidosLiteI18n } from "../../i18n"

export type SentEdit = {
  id: string
  body: string
  refs: Reference[]
  warning: boolean
}

export function SentMessageEditor({
  sentEdit,
  setSentEdit,
  onCancel,
  message: m,
  openReference,
  blocked,
  canSend,
  resend,
  setProblem,
}: {
  sentEdit: SentEdit
  setSentEdit: Dispatch<SetStateAction<SentEdit | undefined>>
  onCancel?: () => void
  message: PiMessage
  openReference: PanelProps["openReference"]
  blocked: boolean
  canSend: boolean
  resend: (message: PiMessage) => Promise<void>
  setProblem: (message: string) => void
}) {
  const { t } = useEidosLiteI18n()
  const editInput = useRef<ComposerHandle>(null)
  const editMentions = useMemo(
    () => sentEdit.refs.filter((r) => !isAnnotation(r)),
    [sentEdit.refs]
  )
  useLayoutEffect(() => {
    editInput.current?.focus({ preventScroll: true })
  }, [sentEdit.id])
  const text = withReferences(sentEdit.body.trim(), sentEdit.refs)
  const disabled = blocked || !canSend || !text.trim() || text.length > 16000
  return (
    <div className="pi-composer pi-sent-edit">
      {m.attachment && (
        <small>
          <Paperclip />
          {m.attachment}
        </small>
      )}
      <Annotations
        items={sentEdit.refs.filter(isAnnotation)}
        open={openReference}
        update={(notes) =>
          setSentEdit(
            (prev) =>
              prev && {
                ...prev,
                refs: [...prev.refs.filter((r) => !isAnnotation(r)), ...notes],
              }
          )
        }
      />
      <AgentComposer
        ref={editInput}
        value={sentEdit.body}
        references={editMentions}
        open={openReference}
        placeholder={t("Edit message")}
        aria-label={t("Edit message")}
        onImages={() =>
          setProblem(
            t(
              "Editing keeps the original images. You can’t paste new images here."
            )
          )
        }
        onChange={(body, _, next) =>
          setSentEdit(
            (prev) =>
              prev && {
                ...prev,
                body,
                refs: next
                  ? [...next, ...prev.refs.filter(isAnnotation)]
                  : prev.refs,
              }
          )
        }
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault()
            if (!event.repeat && !disabled) void resend(m)
          }
        }}
      />
      {sentEdit.warning && (
        <small>{t("Resending won’t undo file changes.")}</small>
      )}
      <div className="pi-edit-bar">
        <button
          type="button"
          disabled={blocked}
          onClick={() => (onCancel ? onCancel() : setSentEdit(undefined))}
        >
          {t("Cancel")}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => void resend(m)}
        >
          {t("Resend")}
        </button>
      </div>
    </div>
  )
}
