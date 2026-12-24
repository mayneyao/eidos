import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $getSelection,
  $isRangeSelection,
  $setSelection,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $insertNodes,
  INDENT_CONTENT_COMMAND,
  OUTDENT_CONTENT_COMMAND,
  FORMAT_TEXT_COMMAND,
  UNDO_COMMAND,
  REDO_COMMAND,
  type LexicalNode,
  type RangeSelection,
} from "lexical"
import { $setBlocksType } from "@lexical/selection"
import { useEfmSourceBlockContext } from "../ui/efm-source-block-context"
import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text"
import { $createCodeNode } from "@lexical/code-core"
import {
  INSERT_UNORDERED_LIST_COMMAND,
  INSERT_CHECK_LIST_COMMAND,
  INSERT_ORDERED_LIST_COMMAND,
} from "@lexical/list"
import type {
  CompiledMarkdownPluginToolbarItem,
  CompiledMarkdownPluginInsertion,
} from "../plugin-system/plugin-api"
import type { MarkdownEditorLabels, MarkdownEditorProps } from "../types"
import { $createLinkNode } from "@lexical/link"
import { $createEfmBlockNode } from "../nodes/efm-semantic-node"
import { pastedImageData } from "./clipboard-image-plugin"
import { isDeniedEfmUri, normalizeEfmUri } from "../markdown/efm-uri"

function ToolIcon({
  name,
}: {
  name:
    | "bold"
    | "italic"
    | "list"
    | "link"
    | "undo"
    | "redo"
    | "indent"
    | "outdent"
    | "keyboard"
    | "image"
    | "file"
}) {
  const paths = {
    bold: "M6 4h7a4.5 4.5 0 0 1 0 9H6zm0 9h8a4.5 4.5 0 0 1 0 9H6z",
    italic: "M19 4h-9M14 20H5M12 4l-3 16",
    list: "M3 6h.5M8 6h13M3 13h.5M8 13h13M3 20h.5M8 20h13",
    link: "M10 14a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 6M14 12a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 20",
    undo: "M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12",
    redo: "m15 5 5 5-5 5M20 10H10a6 6 0 0 0 0 12",
    indent: "M10 5h11M10 12h11M10 19h11M3 8l4 4-4 4",
    outdent: "M10 5h11M10 12h11M10 19h11m-3-11-4 4 4 4",
    keyboard:
      "M4 3h16v12H4zM7 7h.01M11 7h.01M15 7h.01M18 7h.01M8 11h8m-8 8 4 3 4-3",
    image: "M3 4h18v18H3zM3 17l5-5 4 4 3-3 6 6M15 9h.01",
    file: "M14 3H5v20h14V8zM14 3v5h5M8 13h8M8 17h6",
  }
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 26"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}

/**
 * Signed scroll delta that brings a caret rect inside the visible band
 * (viewport minus the dock). Zero when the caret is already visible.
 */
export function mobileCaretScrollDelta(
  caret: { top: number; bottom: number },
  bandTop: number,
  bandBottom: number,
  margin = 12
): number {
  if (!Number.isFinite(caret.top) || !Number.isFinite(caret.bottom)) return 0
  if (caret.bottom > bandBottom - margin)
    return caret.bottom - bandBottom + margin
  if (caret.top < bandTop + margin) return caret.top - bandTop - margin
  return 0
}

/** Structural selection identity used to skip equivalent toolbar updates. */
export function mobileSelectionKey(selection: {
  anchor: { key: string; offset: number }
  focus: { key: string; offset: number }
  format: number
  style?: string
}): string {
  const { anchor, focus } = selection
  return `${anchor.key}:${anchor.offset}:${focus.key}:${focus.offset}:${selection.format}:${selection.style ?? ""}`
}

function sameActiveItemIds(
  current: ReadonlySet<string>,
  next: ReadonlySet<string>
): boolean {
  if (current.size !== next.size) return false
  for (const id of next) if (!current.has(id)) return false
  return true
}

function computeActiveItemIds(
  items: readonly CompiledMarkdownPluginToolbarItem[],
  selection: RangeSelection
): Set<string> {
  const active = new Set<string>()
  for (const item of items) {
    if (
      item.isActive
        ? item.isActive(selection)
        : item.format
          ? selection.hasFormat(item.format)
          : false
    )
      active.add(item.id)
  }
  return active
}

/**
 * Nearest scrollable ancestor above the editor root, or null when the
 * window itself scrolls. Walks ancestors reading layout/style, so the
 * caller may cache a found scroller instead of re-walking per frame.
 */
export function findMobileCaretScroller(root: HTMLElement): HTMLElement | null {
  const doc = root.ownerDocument
  const win = doc.defaultView
  if (!win) return null
  let scroller: HTMLElement | null = root.parentElement
  while (scroller && scroller !== doc.body) {
    if (scroller.scrollHeight > scroller.clientHeight) {
      const overflowY = win.getComputedStyle(scroller).overflowY
      if (overflowY === "auto" || overflowY === "scroll") return scroller
    }
    scroller = scroller.parentElement
  }
  return null
}

function activeBlockKind(selection: RangeSelection): string {
  let top: LexicalNode = selection.anchor.getNode()
  for (let depth = 0; depth < 20; depth += 1) {
    const parent = top.getParent()
    if (!parent || parent.getType() === "root") break
    top = parent
  }
  if (top.getType() === "heading") {
    const tag = (top as unknown as { getTag?: () => string }).getTag?.()
    return tag === "h1" || tag === "h2" || tag === "h3" ? tag : "paragraph"
  }
  if (top.getType() === "quote") return "quote"
  if (top.getType() === "code") return "codeBlock"
  if (top.getType() === "list") {
    const listType = (
      top as unknown as { getListType?: () => string }
    ).getListType?.()
    if (listType === "bullet") return "bulletList"
    if (listType === "number") return "numberedList"
    if (listType === "check") return "checkList"
  }
  return "paragraph"
}

/** Uses the same Lexical commands as the desktop editor, with persistent touch targets. */
export function MobileToolbarPlugin({
  draftShortcuts,
  items,
  labels,
  insertions,
  onDismissKeyboard,
  onImportFiles,
  onError,
  baseUri,
}: {
  draftShortcuts?: boolean
  items: readonly CompiledMarkdownPluginToolbarItem[]
  labels: MarkdownEditorLabels
  insertions: readonly CompiledMarkdownPluginInsertion[]
  onDismissKeyboard?: () => void
  onImportFiles?: MarkdownEditorProps["onImportFiles"]
  onError: (error: Error) => void
  baseUri?: string
}) {
  const [editor] = useLexicalComposerContext()
  const { flushMarkdown } = useEfmSourceBlockContext()
  const panelId = useId()
  const dockRef = useRef<HTMLDivElement | null>(null)
  const caretFrame = useRef(0)
  // A caret check scheduled before the next frame reads the latest DOM
  // selection, dock height, and viewport when it runs, so repeated
  // triggers in the same frame coalesce into that single pending check.
  const caretFramePending = useRef(false)
  const caretScroller = useRef<{
    root: HTMLElement
    scroller: HTMLElement
  } | null>(null)
  const previousPanel = useRef<"insert" | "format" | null>(null)
  const [panel, setPanel] = useState<"insert" | "format" | null>(null)
  const [bottom, setBottom] = useState(0)
  const importing = useRef<AbortController | null>(null)
  const [importBusy, setImportBusy] = useState(false)
  const [activeBlock, setActiveBlock] = useState<string>("paragraph")
  useEffect(() => () => importing.current?.abort(), [])
  /**
   * Keep the caret inside the band above the dock when the software
   * keyboard, a panel, or the selection itself moves it out of view.
   * The dock sits at the visual-viewport bottom, so its measured height
   * (read after the panel state settles) defines the band's lower edge.
   */
  const ensureCaretVisible = useCallback(() => {
    if (caretFramePending.current) return
    caretFramePending.current = true
    caretFrame.current = window.requestAnimationFrame(() => {
      caretFramePending.current = false
      const root = editor.getRootElement()
      if (!root || !editor.isEditable()) return
      // Leave the caret alone while IME composition owns the DOM range;
      // compositionend/selectionchange re-triggers the check afterwards.
      if (editor.isComposing()) return
      if (!root.contains(document.activeElement)) return
      const domSelection = window.getSelection()
      if (
        !domSelection ||
        domSelection.rangeCount === 0 ||
        !root.contains(domSelection.anchorNode)
      )
        return
      let rect: DOMRect
      try {
        rect = domSelection.getRangeAt(0).getBoundingClientRect()
      } catch {
        return
      }
      if (rect.height === 0 && rect.top === 0 && rect.bottom === 0) return
      const viewport = window.visualViewport
      const bandTop = viewport ? viewport.offsetTop : 0
      const bandBottom = Math.min(
        window.innerHeight,
        (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) -
          (dockRef.current?.getBoundingClientRect().height ?? 0)
      )
      const delta = mobileCaretScrollDelta(
        { top: rect.top, bottom: rect.bottom },
        bandTop,
        bandBottom
      )
      if (delta === 0) return
      // Embedded editors scroll an inner stage, not the window. Reuse the
      // nearest scrollable ancestor while it still contains the root and
      // remains a scroll container; a null result is not cached because
      // content growth can make an ancestor scrollable later.
      let scroller: HTMLElement | null = null
      const cached = caretScroller.current
      const cachedOverflow =
        cached &&
        cached.root === root &&
        cached.scroller.contains(root) &&
        cached.scroller.scrollHeight > cached.scroller.clientHeight
          ? window.getComputedStyle(cached.scroller).overflowY
          : null
      if (
        cached &&
        cached.root === root &&
        (cachedOverflow === "auto" || cachedOverflow === "scroll")
      ) {
        scroller = cached.scroller
      } else {
        scroller = findMobileCaretScroller(root)
        caretScroller.current = scroller ? { root, scroller } : null
      }
      if (scroller) scroller.scrollBy({ top: delta, behavior: "auto" })
      else window.scrollBy({ top: delta, behavior: "auto" })
    })
  }, [editor])
  useEffect(
    () => () => {
      window.cancelAnimationFrame(caretFrame.current)
      caretFramePending.current = false
    },
    []
  )
  useEffect(() => {
    // Panel open/close changes the dock height; re-check once the new
    // layout is committed. The initial mount is not a panel change.
    if (previousPanel.current === panel) return
    previousPanel.current = panel
    ensureCaretVisible()
  }, [panel, ensureCaretVisible])
  useEffect(() => {
    const viewport = window.visualViewport
    const update = () => {
      const next = viewport
        ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
        : 0
      setBottom((current) => (current === next ? current : next))
    }
    const onResize = () => {
      update()
      ensureCaretVisible()
    }
    update()
    viewport?.addEventListener("resize", update)
    viewport?.addEventListener("scroll", update)
    window.addEventListener("resize", onResize)
    window.addEventListener("orientationchange", onResize)
    document.addEventListener("selectionchange", ensureCaretVisible)
    return () => {
      viewport?.removeEventListener("resize", update)
      viewport?.removeEventListener("scroll", update)
      window.removeEventListener("resize", onResize)
      window.removeEventListener("orientationchange", onResize)
      document.removeEventListener("selectionchange", ensureCaretVisible)
      window.cancelAnimationFrame(caretFrame.current)
      caretFramePending.current = false
    }
  }, [ensureCaretVisible])
  const supportedInsertions = useMemo(
    () => new Set(insertions.map((item) => item.labelKey)),
    [insertions]
  )
  const supports = (key: keyof MarkdownEditorLabels) =>
    supportedInsertions.has(key)
  const selection = useRef<RangeSelection | null>(null)
  const selectionKey = useRef<string | null>(null)
  const [active, setActive] = useState<ReadonlySet<string>>(new Set())
  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) =>
        editorState.read(() => {
          const current = $getSelection()
          if (!$isRangeSelection(current)) return
          // Typing and selection-only updates fire this listener far more
          // often than the toolbar state changes. Refresh the saved range
          // only when the selection identity actually changed, and keep
          // the previous active set/block when the new values are equal
          // so React skips the re-render entirely.
          const key = mobileSelectionKey(current)
          if (key !== selectionKey.current) {
            selectionKey.current = key
            selection.current = current.clone()
          }
          const kind = activeBlockKind(current)
          setActiveBlock((previous) => (previous === kind ? previous : kind))
          setActive((previous) => {
            const next = computeActiveItemIds(items, current)
            return sameActiveItemIds(previous, next) ? previous : next
          })
        })
      ),
    [editor, items]
  )
  useEffect(() => {
    const closePanel = () => setPanel(null)
    const unregister = editor.registerRootListener((root, previous) => {
      previous?.removeEventListener("focus", closePanel)
      root?.addEventListener("focus", closePanel)
    })
    return () => {
      editor.getRootElement()?.removeEventListener("focus", closePanel)
      unregister()
    }
  }, [editor])
  const run = (action: () => void) => {
    setPanel(null)
    // Toolbar commands act on accepted Markdown; drain deferred typing
    // before the command (and any re-serialization it triggers) runs.
    flushMarkdown()
    editor.focus(() =>
      editor.update(() => {
        if (selection.current) $setSelection(selection.current.clone())
        action()
      })
    )
    ensureCaretVisible()
  }
  const dismissKeyboard = () => {
    editor.blur()
    onDismissKeyboard?.()
  }
  const importFiles = async (kind: "image" | "file") => {
    if (!onImportFiles || importing.current) return
    const controller = new AbortController()
    importing.current = controller
    const saved = selection.current?.clone()
    setImportBusy(true)
    try {
      const files = await onImportFiles({ kind, signal: controller.signal })
      if (
        controller.signal.aborted ||
        !editor.isEditable() ||
        files.length === 0
      )
        return
      for (const file of files) {
        const uri = normalizeEfmUri(file.markdownUrl)
        if (!uri || isDeniedEfmUri(uri) || /[\r\n<>]/u.test(file.markdownUrl))
          throw new Error("Invalid attachment destination")
      }
      setPanel(null)
      editor.focus(() =>
        editor.update(() => {
          if (controller.signal.aborted || !editor.isEditable()) return
          if (
            saved &&
            $getNodeByKey(saved.anchor.key) &&
            $getNodeByKey(saved.focus.key)
          )
            $setSelection(saved.clone())
          else $getRoot().selectEnd()
          $insertNodes(
            files.map((file) =>
              kind === "image"
                ? $createEfmBlockNode(
                    pastedImageData(
                      { markdownUrl: file.markdownUrl, alt: file.name },
                      new File([], file.name, { type: file.mediaType }),
                      baseUri
                    )
                  )
                : $createParagraphNode().append(
                    $createLinkNode(file.markdownUrl).append(
                      $createTextNode(file.name)
                    )
                  )
            )
          )
        })
      )
    } catch (cause) {
      if (!controller.signal.aborted)
        onError(cause instanceof Error ? cause : new Error(String(cause)))
    } finally {
      if (!controller.signal.aborted) setImportBusy(false)
      if (importing.current === controller) importing.current = null
    }
  }
  const toggle = (next: "insert" | "format") => {
    editor.getEditorState().read(() => {
      const current = $getSelection()
      if ($isRangeSelection(current)) {
        // Opening a panel blurs the editor; always refresh the saved
        // range here regardless of the update-listener dedupe above.
        selection.current = current.clone()
        selectionKey.current = mobileSelectionKey(current)
      }
    })
    setPanel(panel === next ? null : next)
    dismissKeyboard()
    ensureCaretVisible()
  }
  const button = (
    label: string,
    glyph: ReactNode,
    action: () => void,
    pressed?: boolean,
    inPanel = false
  ) => (
    <button
      key={`${inPanel ? "panel:" : "strip:"}${label}`}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => run(action)}
    >
      {glyph}
      {inPanel && <span>{label}</span>}
    </button>
  )
  const formatItem = (format: string) =>
    items.find((item) => item.format === format)
  const formatButton = (format: "bold" | "italic") => {
    const item = formatItem(format)
    return (
      item &&
      button(
        item.labelKey ? labels[item.labelKey] : labels[format],
        <ToolIcon name={format} />,
        () => {
          if (item.execute) item.execute(editor)
          else editor.dispatchCommand(FORMAT_TEXT_COMMAND, format)
        },
        active.has(item.id)
      )
    )
  }
  return (
    <div
      ref={dockRef}
      className="eme-mobile-dock"
      style={{ bottom }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setPanel(null)
          editor.focus()
          ensureCaretVisible()
        }
      }}
    >
      {panel && (
        <section
          id={panelId}
          className="eme-mobile-panel"
          aria-label={
            panel === "insert" ? labels.insertBlock : labels.textFormat
          }
        >
          <p>{panel === "insert" ? labels.basicBlocks : labels.textFormat}</p>
          <div className="eme-mobile-panel-grid">
            {panel === "format" ? (
              items.map((item) =>
                button(
                  item.labelKey
                    ? labels[item.labelKey]
                    : (item.label ?? item.id),
                  item.glyph,
                  () => {
                    if (item.execute) item.execute(editor)
                    else if (item.format)
                      editor.dispatchCommand(FORMAT_TEXT_COMMAND, item.format)
                  },
                  active.has(item.id),
                  true
                )
              )
            ) : (
              <>
                {onImportFiles &&
                  (["image", "file"] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      disabled={importBusy}
                      aria-label={
                        kind === "image" ? labels.image : labels.attachFile
                      }
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => void importFiles(kind)}
                    >
                      <ToolIcon name={kind} />
                      <span>
                        {kind === "image" ? labels.image : labels.attachFile}
                      </span>
                    </button>
                  ))}
                {button(
                  labels.paragraph,
                  "T",
                  () => $setBlocksType($getSelection(), $createParagraphNode),
                  activeBlock === "paragraph",
                  true
                )}
                {supports("heading1") &&
                  button(
                    labels.heading1,
                    "H₁",
                    () =>
                      $setBlocksType($getSelection(), () =>
                        $createHeadingNode("h1")
                      ),
                    activeBlock === "h1",
                    true
                  )}
                {supports("heading2") &&
                  button(
                    labels.heading2,
                    "H₂",
                    () =>
                      $setBlocksType($getSelection(), () =>
                        $createHeadingNode("h2")
                      ),
                    activeBlock === "h2",
                    true
                  )}
                {supports("heading3") &&
                  button(
                    labels.heading3,
                    "H₃",
                    () =>
                      $setBlocksType($getSelection(), () =>
                        $createHeadingNode("h3")
                      ),
                    activeBlock === "h3",
                    true
                  )}
                {supports("numberedList") &&
                  button(
                    labels.numberedList,
                    "1.",
                    () =>
                      editor.dispatchCommand(
                        INSERT_ORDERED_LIST_COMMAND,
                        undefined
                      ),
                    activeBlock === "numberedList",
                    true
                  )}
                {supports("bulletList") &&
                  button(
                    labels.bulletList,
                    "• ≡",
                    () =>
                      editor.dispatchCommand(
                        INSERT_UNORDERED_LIST_COMMAND,
                        undefined
                      ),
                    activeBlock === "bulletList",
                    true
                  )}
                {supports("checkList") &&
                  button(
                    labels.checkList,
                    "☑",
                    () =>
                      editor.dispatchCommand(
                        INSERT_CHECK_LIST_COMMAND,
                        undefined
                      ),
                    activeBlock === "checkList",
                    true
                  )}
                {supports("quote") &&
                  button(
                    labels.quote,
                    "❯",
                    () => $setBlocksType($getSelection(), $createQuoteNode),
                    activeBlock === "quote",
                    true
                  )}
                {supports("codeBlock") &&
                  button(
                    labels.codeBlock,
                    "</>",
                    () => $setBlocksType($getSelection(), $createCodeNode),
                    activeBlock === "codeBlock",
                    true
                  )}
              </>
            )}
          </div>
        </section>
      )}
      <div
        className={
          draftShortcuts
            ? "eme-mobile-toolbar eme-mobile-shortcuts"
            : "eme-mobile-toolbar"
        }
        role="toolbar"
        aria-label="Markdown"
        data-draft-shortcuts={draftShortcuts ? "true" : undefined}
        onPointerDown={(event) => event.preventDefault()}
      >
        <div className="eme-mobile-tools">
          <button
            type="button"
            aria-label={labels.insertBlock}
            aria-expanded={panel === "insert"}
            aria-controls={panelId}
            onClick={() => toggle("insert")}
          >
            ＋
          </button>
          <button
            type="button"
            aria-label={labels.textFormat}
            aria-expanded={panel === "format"}
            aria-controls={panelId}
            onClick={() => toggle("format")}
          >
            Aa
          </button>
          {formatButton("bold")}
          {formatButton("italic")}
          {draftShortcuts &&
            supports("bulletList") &&
            button(
              labels.bulletList,
              <ToolIcon name="list" />,
              () =>
                editor.dispatchCommand(
                  INSERT_UNORDERED_LIST_COMMAND,
                  undefined
                ),
              activeBlock === "bulletList"
            )}
          {draftShortcuts &&
            onImportFiles &&
            (["file", "image"] as const).map((kind) => (
              <button
                type="button"
                key={kind}
                disabled={importBusy}
                aria-label={kind === "file" ? labels.linkToFile : labels.image}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => void importFiles(kind)}
              >
                <ToolIcon name={kind === "file" ? "link" : "image"} />
              </button>
            ))}
          {draftShortcuts &&
            button(labels.outdent, <ToolIcon name="outdent" />, () =>
              editor.dispatchCommand(OUTDENT_CONTENT_COMMAND, undefined)
            )}
          {draftShortcuts &&
            button(labels.indent, <ToolIcon name="indent" />, () =>
              editor.dispatchCommand(INDENT_CONTENT_COMMAND, undefined)
            )}
          {button(labels.undo, <ToolIcon name="undo" />, () =>
            editor.dispatchCommand(UNDO_COMMAND, undefined)
          )}
          {button(labels.redo, <ToolIcon name="redo" />, () =>
            editor.dispatchCommand(REDO_COMMAND, undefined)
          )}
          {!draftShortcuts && (
            <>
              <button
                type="button"
                aria-label={labels.outdent}
                onClick={() =>
                  run(() => {
                    editor.dispatchCommand(OUTDENT_CONTENT_COMMAND, undefined)
                  })
                }
              >
                <ToolIcon name="outdent" />
              </button>
              <button
                type="button"
                aria-label={labels.indent}
                onClick={() =>
                  run(() => {
                    editor.dispatchCommand(INDENT_CONTENT_COMMAND, undefined)
                  })
                }
              >
                <ToolIcon name="indent" />
              </button>
            </>
          )}
        </div>
        <button
          type="button"
          className="eme-mobile-dismiss"
          aria-label={panel ? labels.closeFind : labels.hideKeyboard}
          onClick={() => {
            setPanel(null)
            dismissKeyboard()
          }}
        >
          {panel ? "×" : <ToolIcon name="keyboard" />}
        </button>
      </div>
    </div>
  )
}
