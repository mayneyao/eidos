import { useCallback, useEffect, useRef, type MutableRefObject } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import type { Transformer } from "@lexical/markdown"
import {
  COMPOSITION_END_TAG,
  COMMAND_PRIORITY_HIGH,
  CUT_TAG,
  KEY_DOWN_COMMAND,
  PASTE_TAG,
  type EditorState,
  type LexicalEditor,
} from "lexical"

import type { DocumentSession } from "../core/document-session"
import type { MarkdownProfileCodec } from "../profile-system/profile-api"
import { useMarkdownShortcuts } from "../shortcuts/shortcut-context"
import type { EfmInputProfile } from "../types"
import { documentStateWithoutPendingTail } from "./document-tail-plugin"
import {
  EXTERNAL_MARKDOWN_CONFLICT_MESSAGE,
  SOURCE_RANGE_COMMIT_TAG,
  useEfmSourceBlockContext,
} from "../ui/efm-source-block-context"

const EXTERNAL_MARKDOWN_TAG = "eidos-markdown-editor:external"

/** Idle window for deferred plain-typing emission (opt-in hosts only). */
export const MARKDOWN_DEFER_IDLE_MS = 90
/** Hard bound from the first deferred change to its emission. */
export const MARKDOWN_DEFER_MAX_MS = 220

type PendingMarkdown = {
  editorState: EditorState
}

type MarkdownStateLatest = {
  editor: LexicalEditor
  session: DocumentSession
  transformers: readonly Transformer[]
  codec: MarkdownProfileCodec
  onMarkdownChange(markdown: string): void
  onError(error: Error): void
}

function readMarkdown(
  editor: LexicalEditor,
  editorState: EditorState,
  transformers: readonly Transformer[],
  codec: MarkdownProfileCodec
): string {
  return documentStateWithoutPendingTail(editor, editorState).read(() =>
    codec.export(transformers)
  )
}

function commitEditorState(
  latest: MarkdownStateLatest,
  editorState: EditorState,
  useSourceRange: boolean
): void {
  const nextCanonical = readMarkdown(
    latest.editor,
    editorState,
    latest.transformers,
    latest.codec
  )
  const result = latest.session.commitCanonical(nextCanonical, useSourceRange)
  if (result.error) latest.onError(result.error)
  if (result.markdown !== null) latest.onMarkdownChange(result.markdown)
}

export function MarkdownStatePlugin({
  markdown,
  readOnly,
  onMarkdownChange,
  onSaveRequest,
  onError,
  inputProfile,
  baseUri,
  syntaxFeatures,
  transformers,
  codec,
  flushMarkdownRef,
}: {
  markdown: string
  readOnly: boolean
  onMarkdownChange(markdown: string): void
  onSaveRequest?(markdown: string): void | Promise<void>
  onError(error: Error): void
  inputProfile: EfmInputProfile
  baseUri?: string
  syntaxFeatures: ReadonlySet<string>
  transformers: readonly Transformer[]
  codec: MarkdownProfileCodec
  flushMarkdownRef?: MutableRefObject<(() => void) | null>
}) {
  const [editor] = useLexicalComposerContext()
  const { matches } = useMarkdownShortcuts()
  const {
    session,
    activeDrafts,
    externalMarkdownConflict,
    setMarkdownFlusher,
  } = useEfmSourceBlockContext()
  const deferEnabled = flushMarkdownRef !== undefined
  const latestRef = useRef<MarkdownStateLatest>({
    editor,
    session,
    transformers,
    codec,
    onMarkdownChange,
    onError,
  })
  latestRef.current = {
    editor,
    session,
    transformers,
    codec,
    onMarkdownChange,
    onError,
  }
  const pendingRef = useRef<PendingMarkdown | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firstPendingAtRef = useRef<number | null>(null)

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = null
    pendingRef.current = null
    firstPendingAtRef.current = null
  }, [])

  const flushPending = useCallback(() => {
    const pending = pendingRef.current
    if (!pending) return
    cancelPending()
    commitEditorState(latestRef.current, pending.editorState, false)
  }, [cancelPending])

  // A pending snapshot is only valid for the document it was taken from:
  // unmount and external replacement drop it instead of emitting stale text.
  useEffect(() => cancelPending, [cancelPending])

  useEffect(() => {
    if (deferEnabled) return
    flushPending()
  }, [deferEnabled, flushPending])

  useEffect(() => {
    if (!flushMarkdownRef) return
    flushMarkdownRef.current = flushPending
    return () => {
      if (flushMarkdownRef.current === flushPending)
        flushMarkdownRef.current = null
    }
  }, [flushMarkdownRef, flushPending])

  useEffect(() => {
    if (!deferEnabled) return
    setMarkdownFlusher(flushPending)
    return () => setMarkdownFlusher(null)
  }, [deferEnabled, flushPending, setMarkdownFlusher])

  useEffect(() => {
    if (!deferEnabled) return
    const onBlur = () => flushPending()
    const unregisterRoot = editor.registerRootListener((root, previousRoot) => {
      previousRoot?.removeEventListener("focusout", onBlur)
      root?.addEventListener("focusout", onBlur)
    })
    const root = editor.getRootElement()
    root?.addEventListener("focusout", onBlur)
    return () => {
      unregisterRoot()
      root?.removeEventListener("focusout", onBlur)
      editor.getRootElement()?.removeEventListener("focusout", onBlur)
    }
  }, [deferEnabled, editor, flushPending])

  useEffect(() => editor.setEditable(!readOnly), [editor, readOnly])

  useEffect(() => {
    session.setCanonical(
      readMarkdown(editor, editor.getEditorState(), transformers, codec)
    )
  }, [codec, editor, session, transformers])

  useEffect(() => {
    const observation = session.observeExternal(markdown)
    if (observation.newConflict)
      onError(new Error(EXTERNAL_MARKDOWN_CONFLICT_MESSAGE))
    if (observation.importMarkdown === undefined) return
    cancelPending()
    const nextMarkdown = observation.importMarkdown
    editor.update(
      () => {
        codec.import(nextMarkdown, transformers, {
          inputProfile,
          baseUri,
          syntaxFeatures,
        })
      },
      { discrete: true, tag: EXTERNAL_MARKDOWN_TAG }
    )
    session.setCanonical(
      readMarkdown(editor, editor.getEditorState(), transformers, codec)
    )
  }, [
    activeDrafts,
    baseUri,
    editor,
    externalMarkdownConflict,
    inputProfile,
    markdown,
    onError,
    session,
    syntaxFeatures,
    transformers,
    codec,
    cancelPending,
  ])

  const handleChange = useCallback(
    (editorState: EditorState, _editor: LexicalEditor, tags: Set<string>) => {
      if (tags.has(EXTERNAL_MARKDOWN_TAG)) return
      const useSourceRange = tags.has(SOURCE_RANGE_COMMIT_TAG)
      // Only plain typing may defer: untagged updates outside IME
      // composition. Every tagged update (paste/cut, composition end,
      // history, source-range, sanitizers, shortcuts) and every change
      // made while composing commits synchronously, exactly as before.
      // A synchronous commit supersedes any pending snapshot because its
      // editor state already contains the deferred text.
      const deferrable =
        flushMarkdownRef !== undefined &&
        !useSourceRange &&
        !editor.isComposing() &&
        !tags.has(COMPOSITION_END_TAG) &&
        !tags.has(PASTE_TAG) &&
        !tags.has(CUT_TAG) &&
        tags.size === 0
      if (!deferrable) {
        cancelPending()
        commitEditorState(latestRef.current, editorState, useSourceRange)
        return
      }
      pendingRef.current = { editorState }
      const now = Date.now()
      if (firstPendingAtRef.current === null) firstPendingAtRef.current = now
      if (timerRef.current !== null) clearTimeout(timerRef.current)
      const delay = Math.max(
        0,
        Math.min(
          MARKDOWN_DEFER_IDLE_MS,
          MARKDOWN_DEFER_MAX_MS - (now - firstPendingAtRef.current)
        )
      )
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        flushPending()
      }, delay)
    },
    [editor, flushMarkdownRef, cancelPending, flushPending]
  )

  useEffect(() => {
    if (!onSaveRequest) return
    return editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        if (readOnly || !matches(event, "document.save")) {
          return false
        }
        event.preventDefault()
        flushPending()
        const nextCanonical = readMarkdown(
          editor,
          editor.getEditorState(),
          transformers,
          codec
        )
        const nextMarkdown = session.previewCanonical(nextCanonical)
        try {
          void Promise.resolve(onSaveRequest(nextMarkdown)).catch((cause) =>
            onError(cause instanceof Error ? cause : new Error(String(cause)))
          )
        } catch (cause) {
          onError(cause instanceof Error ? cause : new Error(String(cause)))
        }
        return true
      },
      COMMAND_PRIORITY_HIGH
    )
  }, [
    codec,
    editor,
    flushPending,
    matches,
    onError,
    onSaveRequest,
    readOnly,
    session,
    transformers,
  ])

  return <OnChangePlugin ignoreSelectionChange onChange={handleChange} />
}
