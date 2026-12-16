import {
  forwardRef,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import {
  ReferenceList,
  type Reference,
  type SpaceReference,
} from "../agent-references"
import {
  ReferenceNode,
  referenceExport,
  referenceMark,
  referenceParts,
} from "./reference-node"
import { Bold, Italic, Code, Strikethrough } from "lucide-react"
import {
  createEditor,
  $isTextNode,
  HISTORY_PUSH_TAG,
  type RangeSelection,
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
  insertReferences(items: Reference[], query?: string): boolean
}
type Props = Pick<
  React.HTMLAttributes<HTMLElement>,
  "aria-label" | "aria-keyshortcuts" | "title"
> & {
  value: string
  placeholder: string
  references?: Reference[]
  open?: (item: SpaceReference) => void
  jump?: (id: string, entry?: string) => void
  onChange: (value: string, caret: number, refs?: Reference[]) => void
  onKeyDown: React.KeyboardEventHandler<HTMLElement>
  onImages: (files: File[]) => void
}

export const AgentComposer = forwardRef<ComposerHandle, Props>(
  function AgentComposer(
    {
      value,
      placeholder,
      onChange,
      onKeyDown,
      onImages,
      references,
      open,
      jump,
      ...attrs
    },
    ref
  ) {
    const { t } = useEidosLiteI18n()
    const root = useRef<HTMLDivElement>(null)
    const plain = useRef<HTMLTextAreaElement>(null)
    const instance = useRef<LexicalEditor | null>(null)
    const output = useRef<string | undefined>(undefined)
    const lastRange = useRef<RangeSelection | null>(null)
    const outputRefs = useRef<Reference[] | undefined>(undefined)
    const [decorators, setDecorators] = useState<Record<string, Reference>>({})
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
        insertReferences(items, query) {
          const editor = instance.current
          if (!editor || !items.length) return false
          editor.update(
            () => {
              let range = $getSelection()
              if (!$isRangeSelection(range)) {
                range = lastRange.current?.clone() ?? $getRoot().selectEnd()
                $setSelection(range)
              }
              if (!$isRangeSelection(range)) return
              if (query !== undefined) {
                const { anchor } = range
                const node = anchor.getNode()
                const start = anchor.offset - query.length - 1
                if (
                  !$isTextNode(node) ||
                  start < 0 ||
                  node.getTextContent().slice(start, anchor.offset) !==
                    "@" + query
                )
                  return
                range.anchor.set(node.getKey(), start, "text")
              }
              const nodes = items.map((item) => new ReferenceNode(item))
              range.insertNodes(nodes)
              nodes.at(-1)!.selectNext(0, 0)
            },
            { discrete: true, tag: HISTORY_PUSH_TAG }
          )
          return true
        },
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
        nodes: [ReferenceNode],
        theme: { text: { strikethrough: "pi-strike", code: "pi-inline-code" } },
        onError(error) {
          throw error
        },
      })
      instance.current = editor
      editor.setRootElement(root.current)
      const dispose = [
        registerRichText(editor),
        editor.registerDecoratorListener<Reference>(setDecorators),
        registerHistory(editor, createEmptyHistoryState(), 300),
        registerMarkdownShortcuts(editor, formats),
        editor.registerCommand(
          PASTE_COMMAND,
          (event) => {
            if ("clipboardData" in event && event.clipboardData) {
              // Only use rich paste for references copied from another composer.
              const data = event.clipboardData.getData(
                "application/x-lexical-editor"
              )
              if (data && data.includes('"space-reference"')) {
                try {
                  if (JSON.parse(data).namespace === "chat") return false
                } catch {
                  /* use plain text */
                }
              }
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
              if ($isRangeSelection(selection))
                lastRange.current = selection.clone()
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
              const refs: Reference[] = []
              const serializers = [referenceExport(refs), ...formats]
              const text = promptText(
                $convertToMarkdownString(serializers, undefined, true)
              )
              const previous = outputRefs.current
              const sameRefs =
                refs.length === (previous?.length ?? 0) &&
                refs.every((item, i) => item === previous?.[i])
              if (text === output.current && sameRefs) return
              outputRefs.current = sameRefs ? previous : refs
              output.current = text
              let caret = text.length
              if (text.includes("@") && $isRangeSelection(selection)) {
                const prefix = selection.clone()
                prefix.anchor.set($getRoot().getKey(), 0, "element")
                caret = promptText(
                  $convertSelectionToMarkdownString(serializers, prefix, true)
                ).length
              }
              if (!sameRefs) change.current(text, caret, refs)
              else change.current(text, caret)
            })
        ),
      ]
      return () => {
        dispose.forEach((fn) => fn())
        editor.setRootElement(null)
        instance.current = null
        output.current = undefined
        outputRefs.current = undefined
        lastRange.current = null
      }
    }, [])
    useLayoutEffect(() => {
      const editor = instance.current
      if (
        !editor ||
        (value === output.current &&
          (references === outputRefs.current ||
            (references?.length === outputRefs.current?.length &&
              references?.every((r, i) => r === outputRefs.current?.[i]))))
      )
        return
      output.current = value
      outputRefs.current = references
      lastRange.current = null
      editor.update(
        () => {
          const refs = references ?? []
          const { legacyIndices } = referenceParts(value, refs)
          const prefix = legacyIndices
            .map((i) => referenceMark(refs[i], i))
            .join("")
          $convertFromMarkdownString(
            prefix + value,
            [
              {
                type: "text-match",
                dependencies: [ReferenceNode],
                regExp: /$^/,
                importRegExp: /【(\d+)·[^【】\n]*】/,
                replace(node, match) {
                  const i = Number(match[1]) - 1
                  if (refs[i] && match[0] === referenceMark(refs[i], i))
                    node.replace(new ReferenceNode(refs[i]))
                },
              },
              ...formats,
            ],
            undefined,
            true
          )
          if (document.activeElement === root.current) $getRoot().selectEnd()
          else $setSelection(null)
        },
        { tag: "draft", discrete: true }
      )
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined)
    }, [value, references])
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
        {Object.entries(decorators).map(([key, item]) => {
          const target = instance.current?.getElementByKey(key)
          return target
            ? createPortal(
                <ReferenceList inline items={[item]} open={open} jump={jump} />,
                target,
                key
              )
            : null
        })}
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
          data-placeholder={
            value || references?.length ? undefined : placeholder
          }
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
