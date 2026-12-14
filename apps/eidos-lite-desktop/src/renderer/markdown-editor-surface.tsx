import {
  lazy,
  Suspense,
  useEffect,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react"

import type { EidosLiteMarkdownEditingMode } from "../shared/contracts"
import type { EidosLiteMarkdownCompatibilityProfile } from "../shared/contracts"
import type { EidosLiteKeyboardShortcuts } from "../shared/keyboard-shortcuts"
import type {
  MarkdownEditorInternalLinkHandler,
  MarkdownNoteSearchHandler,
  MarkdownNoteCandidate,
  MarkdownEditorInternalLinkRequest,
  MarkdownEditorPasteImageHandler,
  MarkdownEditorProps,
} from "@eidos.space/markdown"
import type { TextFileNavigationTarget as MarkdownEditorNavigationTarget } from "./text-search-navigation"
import {
  missingMarkdownNotePath,
  resolveObsidianSpaceEntry,
} from "./obsidian-vault"
import type { ResolvedAppearance } from "./app-appearance"
import type PierreTextEditorSurfaceImplementation from "./pierre-text-editor-surface"
import { useMarkdownImageAttachments } from "./markdown-image-attachments"
import { markdownKeyboardShortcuts } from "./markdown-keyboard-shortcuts"
import { MessageSquarePlus } from "lucide-react"
import { AddToChat } from "./workbench/resources"
import { useEidosLiteI18n } from "./i18n"
import { spaceFileDocumentDrop } from "./space-file-document-drop"

let pierreModule:
  | Promise<{ default: typeof PierreTextEditorSurfaceImplementation }>
  | undefined
let loadedPierre: typeof PierreTextEditorSurfaceImplementation | undefined

async function loadPierreEditor() {
  pierreModule ??= import("./pierre-text-editor-surface")
  const module = await pierreModule
  loadedPierre = module.default
  return module
}

const LazyPierreEditor = lazy(loadPierreEditor)
const LazyWysiwygEditor = lazy(async () => {
  const module = await import("@eidos.space/markdown")
  const { eidosPreset } = await import("@eidos.space/markdown/presets")
  function LiteMarkdownEditor(
    props: ComponentProps<typeof module.MarkdownEditor>
  ) {
    return (
      <module.MarkdownEditor
        {...props}
        profile={undefined}
        preset={eidosPreset}
      />
    )
  }
  return { default: LiteMarkdownEditor }
})

function PierreEditor(props: ComponentProps<typeof LazyPierreEditor>) {
  const Loaded = loadedPierre
  return Loaded ? <Loaded {...props} /> : <LazyPierreEditor {...props} />
}

export async function prepareMarkdownEditorSurface(
  editingMode: EidosLiteMarkdownEditingMode
): Promise<void> {
  if (editingMode === "source") {
    await loadPierreEditor()
  } else {
    await import("@eidos.space/markdown")
  }
}

export function MarkdownEditorSurface({
  documentKey,
  relativePath,
  assetDocumentPath,
  content,
  editingMode,
  theme,
  layout = "document",
  inputProfile = "document",
  compatibilityProfile = "eidos",
  navigationTarget,
  onOpenInternalLink,
  disabled = false,
  persistSourceEditorState = false,
  autoFocus = false,
  focusRequestToken = 0,
  focusShortcutLabel,
  keyboardShortcuts,
  onEditingModeChange,
  onChange,
}: {
  documentKey: string
  relativePath: string
  /** Enables document-local image persistence and resolution for a Markdown
   * file or an Eidos File Content field. */
  assetDocumentPath?: string
  content: string
  editingMode: EidosLiteMarkdownEditingMode
  theme: ResolvedAppearance
  layout?: "document" | "embedded"
  inputProfile?: "document" | "fragment"
  compatibilityProfile?: EidosLiteMarkdownCompatibilityProfile
  navigationTarget?: MarkdownEditorNavigationTarget
  onOpenInternalLink?: MarkdownEditorInternalLinkHandler
  disabled?: boolean
  persistSourceEditorState?: boolean
  autoFocus?: boolean
  focusRequestToken?: number
  focusShortcutLabel?: string
  keyboardShortcuts?: EidosLiteKeyboardShortcuts
  onEditingModeChange?(mode: EidosLiteMarkdownEditingMode): void
  onChange(content: string): void
}) {
  const [sessionMode, setSessionMode] =
    useState<EidosLiteMarkdownEditingMode>(editingMode)
  const [focusAfterModeSwitch, setFocusAfterModeSwitch] = useState(false)
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const previousDocumentKeyRef = useRef(documentKey)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const ownerPath = assetDocumentPath ?? relativePath
  const imageAttachments = useMarkdownImageAttachments(assetDocumentPath)
  const importImage = useCallback<MarkdownEditorPasteImageHandler>(
    async (request) => {
      setAttachmentError(null)
      return imageAttachments?.onPasteImage(request) ?? null
    },
    [imageAttachments]
  )
  const { t, locale } = useEidosLiteI18n()
  const addToChat = useContext(AddToChat)
  const selectionAction =
    addToChat &&
    inputProfile === "document" &&
    !disabled &&
    sessionMode === "wysiwyg"
      ? {
          label: t("Add to chat"),
          icon: <MessageSquarePlus size={15} />,
          onSelect: (quote: string) =>
            addToChat([{ path: relativePath, quote }]),
        }
      : undefined
  const documentFileDrop = useMemo(
    () => ({
      ...spaceFileDocumentDrop,
      onError: (error: Error) => setAttachmentError(t(error.message)),
    }),
    [t]
  )
  const importFiles = useCallback<
    NonNullable<MarkdownEditorProps["onImportFiles"]>
  >(
    async (request) => {
      setAttachmentError(null)
      try {
        return (await imageAttachments?.onImportFiles(request)) ?? []
      } catch (cause) {
        if (request.signal.aborted) return []
        const message = cause instanceof Error ? cause.message : String(cause)
        setAttachmentError(
          t(
            /EACCES|EPERM|EROFS|permission denied|read-only/iu.test(message)
              ? "Could not attach file. Check write access to this note's folder and try again."
              : /between 1 byte and 64 MiB/u.test(message)
                ? "Choose an attachment between 1 byte and 64 MiB, then try again."
                : "Could not attach file. Choose the file again to retry."
          )
        )
        return []
      }
    },
    [imageAttachments, t]
  )
  const emptyDocumentPrompt =
    layout === "document" ? t("Start writing…") : undefined
  const focusHint = focusShortcutLabel
    ? t("Press {shortcut} to focus the editor", {
        shortcut: focusShortcutLabel,
      })
    : undefined
  const markdownShortcuts = useMemo(
    () =>
      keyboardShortcuts
        ? markdownKeyboardShortcuts(keyboardShortcuts)
        : undefined,
    [keyboardShortcuts]
  )
  const searchNotes = useCallback<MarkdownNoteSearchHandler>(
    async ({ query, signal }) => {
      const hash = query.indexOf("#")
      if (hash >= 0) {
        const targetPath = query.slice(0, hash)
        const entry = targetPath
          ? await resolveObsidianSpaceEntry(
              ownerPath,
              { path: targetPath, syntax: "wikilink" },
              window.eidosLite.searchSpacePaths
            )
          : { relativePath: ownerPath }
        const currentDocument = entry?.relativePath === ownerPath
        if (
          !entry ||
          signal.aborted ||
          (!currentDocument && !/\.(?:md|markdown)$/iu.test(entry.relativePath))
        )
          return []
        const preview = currentDocument
          ? {
              type: "text",
              content: content,
              truncated: false,
            }
          : await window.eidosLite.previewTextFile(entry.relativePath)
        if (signal.aborted || preview.type !== "text" || preview.truncated)
          return []
        const { markdownReferenceTargets } =
          await import("@eidos.space/markdown")
        const filter = query.slice(hash).toLocaleLowerCase()
        return markdownReferenceTargets(preview.content)
          .filter(
            (item) =>
              item.target.toLocaleLowerCase().includes(filter) ||
              ((filter === "#" || filter === "#^") &&
                item.target.startsWith(filter))
          )
          .map((item) => ({
            path:
              inputProfile === "fragment" && currentDocument
                ? item.target
                : `/${entry.relativePath}${item.target}`,
            title: item.title,
          }))
      }
      const [pathHits, noteHits] = await Promise.all([
        window.eidosLite.searchSpacePaths(query.trim() || ".", 200),
        window.eidosLite.searchMarkdownNotes(query.trim(), 200),
      ])
      const hits = [
        ...new Map(
          [...pathHits, ...noteHits].map((hit) => [hit.relativePath, hit])
        ).values(),
      ].sort((a, b) => b.score - a.score)
      if (signal.aborted) return []
      const candidates: MarkdownNoteCandidate[] = hits
        .filter((hit) => hit.kind === "file" || hit.kind === "eidos")
        .map((hit) => ({
          title: hit.matchedAlias ?? hit.name.replace(/\.md$/iu, ""),
          displayPath: hit.relativePath,
          displayText: hit.matchedAlias,
          path: hit.relativePath.includes("/")
            ? hit.relativePath.split("/").map(encodeURIComponent).join("/")
            : `/${encodeURIComponent(hit.relativePath)}`,
          ...(/\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg)$/iu.test(hit.name)
            ? {
                imageUrl: `/${hit.relativePath.split("/").map(encodeURIComponent).join("/")}`,
              }
            : {}),
        }))
      const missing = missingMarkdownNotePath(ownerPath, {
        path: query,
        syntax: "wikilink",
      })
      const queryName = query
        .trim()
        .replace(/^\//u, "")
        .replace(/\.md$/iu, "")
        .toLocaleLowerCase()
      const exact = hits.some(
        (hit) =>
          hit.matchedAlias?.toLocaleLowerCase() === queryName ||
          (query.includes("/") ? hit.relativePath : hit.name)
            .replace(/\.md$/iu, "")
            .toLocaleLowerCase() === queryName
      )
      if (missing && !exact)
        candidates.push({
          path: `/${missing}`,
          displayText: undefined,
          title: t("Link to new note: {name}", { name: query.trim() }),
        })
      return candidates
    },
    [ownerPath, content, t, inputProfile]
  )

  useEffect(() => {
    setSessionMode(editingMode)
    if (previousDocumentKeyRef.current !== documentKey) {
      previousDocumentKeyRef.current = documentKey
      setFocusAfterModeSwitch(false)
    }
  }, [documentKey, editingMode])
  useEffect(() => {
    if (
      disabled ||
      !assetDocumentPath ||
      !/\.(md|markdown)$/i.test(relativePath)
    )
      return
    const toggle = (event: Event) => {
      if (
        !(event instanceof CustomEvent) ||
        event.detail?.relativePath !== relativePath ||
        Boolean(event.detail.sidebar) !==
          Boolean(surfaceRef.current?.closest(".file-sidebar"))
      )
        return
      const nextMode = sessionMode === "source" ? "wysiwyg" : "source"
      setFocusAfterModeSwitch(true)
      setSessionMode(nextMode)
      onEditingModeChange?.(nextMode)
    }
    window.addEventListener("eidos-lite:toggle-markdown-editing-mode", toggle)
    return () =>
      window.removeEventListener(
        "eidos-lite:toggle-markdown-editing-mode",
        toggle
      )
  }, [
    disabled,
    assetDocumentPath,
    relativePath,
    sessionMode,
    onEditingModeChange,
  ])
  const [searchFallback, setSearchFallback] = useState(false)
  const textSearchRequestId = navigationTarget?.textSearch?.requestId
  useEffect(() => {
    setSearchFallback(false)
    if (textSearchRequestId !== undefined) {
      // Search navigation is session-local. Persisting these automatic mode
      // changes rerenders the host and must not restart the same request.
      setSessionMode("wysiwyg")
    }
  }, [documentKey, textSearchRequestId])
  useEffect(() => setAttachmentError(null), [documentKey])

  return (
    <div
      className="markdown-editor-surface"
      ref={surfaceRef}
      data-markdown-editing-mode={sessionMode}
      data-inline-chat-action={selectionAction ? true : undefined}
    >
      {attachmentError ? (
        <div className="text-editor-save-issue" role="alert">
          <span>{attachmentError}</span>
        </div>
      ) : null}
      {searchFallback && sessionMode === "source" ? (
        <div className="text-editor-save-issue" role="status">
          {t(
            "Opened source to locate this match precisely; it could not be mapped to rendered text."
          )}
        </div>
      ) : null}
      <Suspense
        fallback={
          <div className="markdown-editor-surface-loading" role="status">
            Loading editor…
          </div>
        }
      >
        {sessionMode === "source" ? (
          <PierreEditor
            documentKey={documentKey}
            searchTarget={navigationTarget?.textSearch}
            relativePath={relativePath}
            content={content}
            theme={theme}
            persistEditorState={persistSourceEditorState}
            autoFocus={autoFocus || focusAfterModeSwitch}
            focusRequestToken={focusRequestToken}
            placeholder={emptyDocumentPrompt}
            placeholderHint={focusHint}
            onPasteImage={imageAttachments ? importImage : undefined}
            fileDrop={disabled ? undefined : documentFileDrop}
            onPasteImageError={(error) =>
              setAttachmentError(`Image paste failed: ${error.message}`)
            }
            onChange={onChange}
          />
        ) : (
          <LazyWysiwygEditor
            selectionAction={selectionAction}
            documentKey={documentKey}
            documentPath={
              inputProfile === "document" ? relativePath : undefined
            }
            shortcuts={markdownShortcuts}
            locale={locale}
            labels={{
              findInDocument: t("Find in document"),
              noTextMatches: t("No matches"),
              previousMatch: t("Previous match"),
              nextMatch: t("Next match"),
              closeFind: t("Close find"),
              copyBlockLink: t("Copy block link"),
              linkToFile: t("Link to a file"),
              insertFileLink: t("Insert link"),
              insertFileImage: t("Insert image"),
              attachFile: t("Attach file"),
              searchFiles: t("Search files…"),
              searchingFiles: t("Searching files…"),
              noMatchingFiles: t("No matching files"),
              fileSearchFailed: t("Could not search files. Try typing again."),
            }}
            markdown={content}
            theme={theme}
            layout={layout}
            inputProfile={inputProfile}
            profile={compatibilityProfile}
            navigationTarget={searchFallback ? undefined : navigationTarget}
            onTextSearchUnavailable={() => {
              setSearchFallback(true)
              setSessionMode("source")
            }}
            onOpenInternalLink={onOpenInternalLink}
            placeholder={
              emptyDocumentPrompt ? (
                <span className="markdown-editor-empty-prompt">
                  <span>{emptyDocumentPrompt}</span>
                  {focusHint ? <small>{focusHint}</small> : null}
                </span>
              ) : undefined
            }
            searchNotes={searchNotes}
            readOnly={disabled}
            autoFocus={autoFocus || focusAfterModeSwitch}
            ariaLabel={t("Markdown content for {path}", { path: relativePath })}
            focusRequestToken={focusRequestToken}
            onMarkdownChange={onChange}
            onOpenExternalUrl={(url) => window.eidosLite.openExternalUrl(url)}
            onPasteImage={imageAttachments ? importImage : undefined}
            fileDrop={documentFileDrop}
            onImportFiles={imageAttachments ? importFiles : undefined}
            resolveImageUrl={imageAttachments?.resolveImageUrl}
            onError={(error) =>
              setAttachmentError(`Markdown editor error: ${error.message}`)
            }
          />
        )}
      </Suspense>
    </div>
  )
}
