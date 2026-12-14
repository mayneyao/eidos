import {
  forwardRef,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react"
import { Bold, Italic, Code, Strikethrough } from "lucide-react"
import {
  createEditor,
  $isElementNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  FORMAT_TEXT_COMMAND,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  PASTE_COMMAND,
  type LexicalEditor,
} from "lexical"
import { registerRichText } from "@lexical/rich-text"
import { registerHistory, createEmptyHistoryState } from "@lexical/history"
import {
  $convertToMarkdownString,
  $convertFromMarkdownString,
  $convertSelectionToMarkdownString,
  registerMarkdownShortcuts,
  BOLD_STAR,
  BOLD_ITALIC_STAR,
  ITALIC_STAR,
  INLINE_CODE,
  STRIKETHROUGH,
} from "@lexical/markdown"
import { useEidosLiteI18n } from "../../i18n"

const formats = [
  INLINE_CODE,
  BOLD_ITALIC_STAR,
  BOLD_STAR,
  ITALIC_STAR,
  STRIKETHROUGH,
]
const actions = [
  ["bold", "Bold", Bold],
  ["italic", "Italic", Italic],
  ["strikethrough", "Strikethrough", Strikethrough],
  ["code", "Inline code", Code],
] as const
// Chat prompts include literal file paths, wildcards and slash commands.
function promptText(source: string) {
  return source.replace(/\\([*_`~])/g, "$1")
}

export interface ComposerHandle {
  focus(options?: FocusOptions): void
  closest(selector: string): Element | null
  moveCaret(offset?: number): void
}
type Props = Pick<
  React.HTMLAttributes<HTMLElement>,
  "aria-label" | "aria-keyshortcuts" | "title"
> & {
  value: string
  placeholder: string
  onChange: (value: string, caret: number) => void
  onKeyDown: React.KeyboardEventHandler<HTMLElement>
  onImages: (files: File[]) => void
}

export const AgentComposer = forwardRef<ComposerHandle, Props>(
  function AgentComposer(
    { value, placeholder, onChange, onKeyDown, onImages, ...attrs },
    ref
  ) {
    const { t } = useEidosLiteI18n()
    const root = useRef<HTMLDivElement>(null)
    const plain = useRef<HTMLTextAreaElement>(null)
    const instance = useRef<LexicalEditor | null>(null)
    const output = useRef<string | undefined>(undefined)
    const [selected, setSelected] = useState<string[]>([])
    const change = useRef(onChange)
    useLayoutEffect(() => {
      change.current = onChange
    })
    useImperativeHandle(
      ref,
      () => ({
        focus: (options) => (root.current ?? plain.current)?.focus(options),
        closest: (selector) =>
          (root.current ?? plain.current)?.closest(selector) ?? null,
        moveCaret(offset) {
          if (plain.current) {
            const at = offset ?? plain.current.value.length
            plain.current.setSelectionRange(at, at)
            return
          }
          instance.current?.update(() => {
            const node = $getRoot()
            if (offset !== undefined) {
              let remaining = offset
              for (const child of node.getChildren()) {
                if (!$isElementNode(child)) continue
                for (const leaf of child.getAllTextNodes()) {
                  const size = leaf.getTextContentSize()
                  if (remaining <= size) {
                    leaf.select(remaining, remaining)
                    return
                  }
                  remaining -= size
                }
                remaining--
              }
            }
            node.selectEnd()
          })
        },
      }),
      []
    )
    useLayoutEffect(() => {
      if (!root.current) return
      const editor = createEditor({
        namespace: "chat",
        theme: { text: { strikethrough: "pi-strike", code: "pi-inline-code" } },
        onError(error) {
          throw error
        },
      })
      instance.current = editor
      editor.setRootElement(root.current)
      const dispose = [
        registerRichText(editor),
        registerHistory(editor, createEmptyHistoryState(), 300),
        registerMarkdownShortcuts(editor, formats),
        editor.registerCommand(
          PASTE_COMMAND,
          (event) => {
            if ("clipboardData" in event && event.clipboardData) {
              event.preventDefault()
              const selection = $getSelection()
              if ($isRangeSelection(selection))
                selection.insertRawText(
                  event.clipboardData.getData("text/plain")
                )
              return true
            }
            return false
          },
          COMMAND_PRIORITY_HIGH
        ),
        editor.registerUpdateListener(
          ({ editorState, tags, dirtyElements, dirtyLeaves }) =>
            editorState.read(() => {
              const selection = $getSelection()
              if ($isRangeSelection(selection) && !selection.isCollapsed()) {
                setSelected([
                  "range",
                  ...actions
                    .filter(([name]) => selection.hasFormat(name))
                    .map(([name]) => name),
                ])
              } else setSelected((prev) => (prev.length ? [] : prev))
              if (
                tags.has("draft") ||
                (!dirtyElements.size && !dirtyLeaves.size)
              )
                return
              const text = promptText(
                $convertToMarkdownString(formats, undefined, true)
              )
              if (text === output.current) return
              output.current = text
              let caret = text.length
              if (text.includes("@") && $isRangeSelection(selection)) {
                const prefix = selection.clone()
                prefix.anchor.set($getRoot().getKey(), 0, "element")
                caret = promptText(
                  $convertSelectionToMarkdownString(formats, prefix, true)
                ).length
              }
              change.current(text, caret)
            })
        ),
      ]
      return () => {
        dispose.forEach((fn) => fn())
        editor.setRootElement(null)
        instance.current = null
        output.current = undefined
      }
    }, [])
    useLayoutEffect(() => {
      const editor = instance.current
      if (!editor || value === output.current) return
      output.current = value
      editor.update(
        () => {
          $convertFromMarkdownString(value, formats, undefined, true)
          if (document.activeElement === root.current) $getRoot().selectEnd()
          else $setSelection(null)
        },
        { tag: "draft", discrete: true }
      )
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined)
    }, [value])
    const paste: React.ClipboardEventHandler<HTMLElement> = (event) => {
      const files = Array.from(event.clipboardData.files)
      if (!files.length) return
      event.preventDefault()
      event.stopPropagation()
      onImages(files)
    }
    if (!("isContentEditable" in HTMLElement.prototype))
      return (
        <textarea
          ref={plain}
          {...attrs}
          rows={2}
          maxLength={16000}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
          onPaste={paste}
          onKeyDown={onKeyDown}
        />
      )
    return (
      <>
        {selected.length > 0 && (
          <div className="pi-format">
            {actions.map(([format, label, Icon]) => (
              <button
                key={format}
                className="icon-button"
                title={t(label)}
                aria-label={t(label)}
                aria-pressed={selected.includes(format)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  instance.current?.dispatchCommand(FORMAT_TEXT_COMMAND, format)
                }
              >
                <Icon />
              </button>
            ))}
          </div>
        )}
        <div
          {...attrs}
          ref={root}
          className="pi-rich-input"
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-placeholder={placeholder}
          data-placeholder={value ? undefined : placeholder}
          onPasteCapture={paste}
          onKeyDownCapture={(e) => {
            onKeyDown(e)
            if (e.defaultPrevented) e.stopPropagation()
          }}
        />
      </>
    )
  }
)
