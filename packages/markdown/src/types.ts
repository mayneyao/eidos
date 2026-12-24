import type { CodeHighlightTokenizer } from "./highlighting/code-highlight-tokenizer"
import type { MutableRefObject, ReactNode } from "react"
import type { MarkdownPlugin } from "./plugin-system/plugin-api"
import type { MarkdownProfile } from "./profile-system/profile-api"
import type { MarkdownShortcutOverrides } from "./shortcuts/shortcut-registry"
import type {
  MarkdownInputMode,
  MarkdownSourcePosition,
  MarkdownDiagnostic,
} from "./core/document-contract"

export type MarkdownEditorTheme = "light" | "dark"
export type MarkdownEditorLayout = "document" | "embedded"
export type EfmInputProfile = MarkdownInputMode
export type BuiltInMarkdownProfileId = "eidos" | "obsidian" | "gfm"

export interface MarkdownNoteCandidate {
  /** Readable host path for the picker only. Preserve literal percent sequences;
   * this text is never decoded or used as an insertion destination. */
  displayPath?: string
  /** Optional canonical image destination. Enables an explicit image action;
   * selecting the ordinary candidate still inserts a wiki link. */
  imageUrl?: string
  /** Optional alias label; the destination remains the canonical file path. */
  displayText?: string
  /** An unambiguous wiki-link target supplied by the host. */
  path: string
  title: string
}

export type MarkdownNoteSearchHandler = (request: {
  documentKey: string
  query: string
  signal: AbortSignal
}) => Promise<readonly MarkdownNoteCandidate[]>

/** The host recognizes and resolves its own file drag payload without copying files. */
export interface MarkdownFileDropHandler {
  onError?(error: Error): void
  accepts(types: readonly string[]): boolean
  resolve(request: {
    documentKey: string
    dataTransfer: DataTransfer
    signal: AbortSignal
  }): Promise<readonly MarkdownNoteCandidate[]>
}

export interface MarkdownEditorInternalLinkRequest {
  documentKey: string
  /** Raw internal-link destination before an optional display alias. */
  target: string
  /** Note or attachment path, resolved by the host. Empty for this document. */
  path: string
  heading?: string
  blockId?: string
  displayText?: string
  embed: boolean
  syntax: "wikilink" | "markdown"
}

export type MarkdownEditorInternalLinkHandler = (
  request: MarkdownEditorInternalLinkRequest
) => void | Promise<void>

export interface MarkdownEditorNavigationTarget {
  /** Changes whenever the host requests navigation to the same target again. */
  requestId: string | number
  heading?: string
  blockId?: string
  textSearch?: { requestId: string; query: string; start: number; end: number }
}

export interface MarkdownEditorPasteImageRequest {
  /** Stable identity of the document receiving the paste. */
  documentKey: string
  /** Clipboard image supplied by the browser. */
  file: File
  /** Zero-based position when one paste contains multiple images. */
  index: number
  /** Total number of images in this paste operation. */
  total: number
  /** Aborted when the editor unmounts before the host finishes persistence. */
  signal: AbortSignal
}

export interface MarkdownEditorPastedImage {
  /** Stable destination serialized into canonical Markdown. */
  markdownUrl: string
  /** Optional presentation URL for the current page, commonly a blob URL. */
  displayUrl?: string
  /** Falls back to the clipboard file name when omitted. */
  alt?: string
  title?: string
}

export type MarkdownEditorPasteImageHandler = (
  request: MarkdownEditorPasteImageRequest
) =>
  | MarkdownEditorPastedImage
  | null
  | Promise<MarkdownEditorPastedImage | null>

export interface MarkdownEditorResolveImageUrlRequest {
  documentKey: string
  /** Canonical destination read from Markdown. */
  markdownUrl: string
  /** Aborted when the image changes or its view unmounts. */
  signal: AbortSignal
}

export type MarkdownEditorImageUrlResolver = (
  request: MarkdownEditorResolveImageUrlRequest
) => string | null | Promise<string | null>

export type EfmSourcePosition = MarkdownSourcePosition
export type EfmDiagnostic = MarkdownDiagnostic

export type MarkdownUnsupportedFeatureKind =
  | "frontmatter"
  | "image"
  | "html"
  | "footnote"
  | "definition"
  | "math"
  | "directive"

export interface MarkdownUnsupportedFeature {
  kind: MarkdownUnsupportedFeatureKind
  label: string
  line: number
}

export interface MarkdownEditorLabels {
  imageSettings: string
  closeImageSettings: string
  imageUrl: string
  imageAlt: string
  imageTitle: string
  deleteImage: string
  invalidImageUrl: string
  saveImage: string
  findInDocument: string
  noTextMatches: string
  previousMatch: string
  nextMatch: string
  closeFind: string
  copyBlockLink: string
  linkToFile: string
  searchFiles: string
  searchingFiles: string
  noMatchingFiles: string
  fileSearchFailed: string
  paragraph: string
  heading1: string
  heading2: string
  heading3: string
  quote: string
  codeBlock: string
  bulletList: string
  numberedList: string
  checkList: string
  bold: string
  italic: string
  strikethrough: string
  highlight: string
  inlineCode: string
  undo: string
  redo: string
  textFormat: string
  hideKeyboard: string
  indent: string
  outdent: string
  saveBlock: string
  cancelBlockEdit: string
  insertBlock: string
  insertInline: string
  addBlockBelow: string
  dragBlock: string
  insert: string
  basicBlocks: string
  extendedBlocks: string
  mathBlock: string
  inlineMath: string
  callout: string
  frontmatter: string
  image: string
  attachFile: string
  footnote: string
  rawHtml: string
  table: string
  divider: string
  frontmatterAlreadyExists: string
  backToInsertMenu: string
  emptyMathBlock: string
  emptyImageBlock: string
  frontmatterYaml: string
  footnoteText: string
  htmlSource: string
  formulaSource: string
  filterBlocks: string
  filterInline: string
  noMatchingBlocks: string
  noMatchingInlineCommands: string
  insertMenuHint: string
  inlineMenuHint: string
  foldSection: string
  unfoldSection: string
  foldAllSections: string
  unfoldAllSections: string
}

export interface MarkdownFileCompletionLabels {
  insertFileLink?: string
  insertFileImage?: string
}

export interface MarkdownEditorInteractions {
  /** Floating text formatting toolbar. Does not disable formatting shortcuts. */
  toolbar?: boolean
  /** Plus control and slash insertion menus, including inline insertions. */
  insertMenu?: boolean
  /** Block drag handle and its keyboard sorting controls. */
  blockDrag?: boolean
  /** Block marquee and block selection shortcuts; native text selection remains. */
  blockSelection?: boolean
  /** Heading folding shortcuts and indicators. */
  collapsibleHeadings?: boolean
}

export interface MarkdownEditorProps {
  /** Stable identity used to reset Lexical when a different document opens. */
  documentKey: string
  /** Canonical Markdown value. Lexical state is never persisted by this package. */
  markdown: string
  onMarkdownChange(markdown: string): void
  /**
   * Opt-in deferred `onMarkdownChange` for plain typing. When provided, the
   * editor registers a synchronous flush here: calling `ref.current?.()`
   * serializes the current document and emits any pending change immediately
   * (e.g. before save, leave, or backgrounding). Only ordinary untagged text
   * changes are deferred (~90ms idle, ~220ms bounded); tagged/command,
   * IME-composition-end, paste/cut, source-range, history, save-shortcut,
   * blur, and external-replacement changes still emit synchronously.
   * Without this ref, every change emits synchronously as before.
   */
  flushMarkdownRef?: MutableRefObject<(() => void) | null>
  onSaveRequest?(markdown: string): void | Promise<void>
  onOpenExternalUrl?(url: string): void | Promise<void>
  /** Opens an Obsidian wikilink after the editor has parsed its target. */
  onOpenInternalLink?: MarkdownEditorInternalLinkHandler
  /** Enables [[ note completion when the wiki-link plugin is installed. */
  searchNotes?: MarkdownNoteSearchHandler
  /** Space-root-relative file path for portable block links; omitted means same-document links. */
  documentPath?: string
  /** Scrolls a newly opened document to an Obsidian heading or block target. */
  navigationTarget?: MarkdownEditorNavigationTarget
  onTextSearchUnavailable?: () => void
  /** Persists a pasted clipboard image and returns its canonical Markdown URL. */
  onPasteImage?: MarkdownEditorPasteImageHandler
  fileDrop?: MarkdownFileDropHandler
  /** Image placeholders and mobile insertion: the host picks and persists files before returning portable destinations. */
  onImportFiles?: (request: {
    kind: "image" | "file"
    signal: AbortSignal
  }) => Promise<
    readonly {
      markdownUrl: string
      name: string
      mediaType: string
    }[]
  >
  /** Resolves a canonical image URL to a safe URL usable by the current DOM. */
  resolveImageUrl?: MarkdownEditorImageUrlResolver
  onError?(error: Error): void
  onEfmDiagnostics?(diagnostics: readonly EfmDiagnostic[]): void
  onUnsupportedMarkdown?(features: readonly MarkdownUnsupportedFeature[]): void
  /** Language tag for the editor's default interface labels. */
  locale?: string
  labels?: Partial<MarkdownEditorLabels> & MarkdownFileCompletionLabels
  placeholder?: ReactNode
  ariaLabel?: string
  className?: string
  theme?: MarkdownEditorTheme
  /** Document keeps reading margins; embedded fills the width owned by its host. */
  layout?: MarkdownEditorLayout
  /** EFM document enables offset-zero frontmatter; fragment treats it as Markdown. */
  inputProfile?: EfmInputProfile
  /** Base used to resolve relative links. Without one they remain inactive. */
  baseUri?: string
  readOnly?: boolean
  autoFocus?: boolean
  /** Increment to restore the editor selection and focus without remounting. */
  focusRequestToken?: number
  /** Legacy default for toolbar, insertion menu and drag controls. */
  showToolbar?: boolean
  /** Touch toolbar docked to the host viewport; desktop remains floating. */
  toolbarMode?: "floating" | "mobile"
  /** Show compact actions before a mobile draft receives focus. */
  mobileDraftShortcuts?: boolean
  /** Optional host action appended to the desktop text selection toolbar. */
  selectionAction?: {
    label: string
    icon: ReactNode
    onSelect(text: string): void
  }
  /** Native hosts dismiss the software keyboard when a touch panel opens. */
  onDismissKeyboard?: () => void
  /** Independent interaction switches. Explicit values override legacy defaults. */
  interactions?: MarkdownEditorInteractions
  /** Custom fenced-code tokenizer, or false to disable syntax highlighting. */
  codeHighlightTokenizer?: CodeHighlightTokenizer | false
  /** Override or disable package-owned keyboard shortcuts by stable shortcut ID. */
  shortcuts?: MarkdownShortcutOverrides
  /** Immutable syntax and behavior plugins. Defaults to the complete EFM profile. */
  plugins?: readonly MarkdownPlugin[]
  /**
   * Mutually exclusive document syntax profile. Defaults to Eidos EFM.
   * Cannot be combined with `plugins`; use a custom profile when the codec
   * itself must change.
   */
  profile?: BuiltInMarkdownProfileId | MarkdownProfile
  /** Composable preset. Alias of profile; do not provide both. */
  preset?: BuiltInMarkdownProfileId | MarkdownProfile
}
