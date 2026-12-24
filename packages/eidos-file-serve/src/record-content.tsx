import { useCallback, useEffect, useRef, type ReactNode } from "react"
import {
  EidosFileUIProvider,
  useEidosFileUI,
  type EidosFileMarkdownEditorRequest,
} from "@eidos.space/eidos-file-ui/context"
import { MarkdownEditor, type MarkdownEditorProps } from "@eidos.space/markdown"
import { eidosPreset } from "@eidos.space/markdown/presets"
import { renderMarkdownToHtml } from "@eidos.space/markdown/static"
import "@eidos.space/markdown/styles.css"
import "@eidos.space/markdown/static.css"

import { getMobileMarkdownOptions } from "./mobile-markdown-options"
export {
  getMobileMarkdownOptions,
  mobileMarkdownOptions,
} from "./mobile-markdown-options"

type MobileEditorHost = Pick<
  MarkdownEditorProps,
  "onDismissKeyboard" | "onImportFiles"
>

function RecordContentEditor({
  mobileDraftShortcuts,
  cacheKey,
  content,
  disabled,
  onChange,
  focusRequestToken = 0,
  onDismissKeyboard,
  onImportFiles,
}: EidosFileMarkdownEditorRequest & MobileEditorHost) {
  const containerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!disabled && focusRequestToken > 0) {
      containerRef.current
        ?.querySelector<HTMLElement>('[contenteditable="true"]')
        ?.focus({ preventScroll: true })
    }
  }, [disabled, focusRequestToken])
  const {
    themeName,
    locale,
    interactionMode,
    activateUrl,
    contentImageBaseUrl,
    resolveMarkdownImageUrl,
  } = useEidosFileUI()
  const resolveImageUrl = useCallback(
    async ({ markdownUrl }: { markdownUrl: string }) =>
      (await resolveMarkdownImageUrl?.(markdownUrl)) ?? null,
    [resolveMarkdownImageUrl]
  )
  return (
    <div ref={containerRef}>
      <MarkdownEditor
        mobileDraftShortcuts={mobileDraftShortcuts}
        documentKey={cacheKey}
        markdown={content}
        onMarkdownChange={onChange}
        readOnly={disabled}
        theme={themeName}
        layout="embedded"
        autoFocus={false}
        inputProfile="fragment"
        {...(interactionMode === "mobile"
          ? getMobileMarkdownOptions(locale)
          : {})}
        locale={locale}
        placeholder={
          interactionMode === "mobile" && locale === "zh"
            ? "开始书写…"
            : undefined
        }
        onDismissKeyboard={onDismissKeyboard}
        onImportFiles={onImportFiles}
        preset={eidosPreset}
        baseUri={contentImageBaseUrl}
        resolveImageUrl={resolveImageUrl}
        onOpenExternalUrl={activateUrl}
      />
    </div>
  )
}

const renderMarkdownEditor = (request: EidosFileMarkdownEditorRequest) => (
  <RecordContentEditor {...request} />
)
const renderMarkdownHtml = (
  markdown: string,
  { imageBaseUrl }: { imageBaseUrl?: string }
) => {
  const html = renderMarkdownToHtml(markdown)
  if (!imageBaseUrl) return { html, className: "eme-static" }
  // Resolve before mounting: an effect runs after the browser has already
  // requested relative images against the editor shell's URL.
  const template = document.createElement("template")
  template.innerHTML = html
  const base = new URL(imageBaseUrl, window.location.href)
  for (const image of template.content.querySelectorAll("img[src]")) {
    const source = image.getAttribute("src")!
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(source)) continue
    try {
      const url = new URL(source, base)
      if (["http:", "https:"].includes(url.protocol))
        image.setAttribute("src", url.href)
    } catch {
      image.removeAttribute("src")
    }
  }
  return { html: template.innerHTML, className: "eme-static" }
}

/** Browser hosts share the editor; filesystem capabilities stay in host adapters. */
export function RecordContentProvider({
  children,
  onDismissKeyboard,
  onImportFiles,
}: { children: ReactNode } & MobileEditorHost) {
  const renderMarkdownEditor = useCallback(
    (request: EidosFileMarkdownEditorRequest) => (
      <RecordContentEditor
        {...request}
        onDismissKeyboard={onDismissKeyboard}
        onImportFiles={onImportFiles}
      />
    ),
    [onDismissKeyboard, onImportFiles]
  )
  const { contentImageBaseUrl, resolveMarkdownImageUrl } = useEidosFileUI()
  const resolveImage = useCallback(
    async (markdownUrl: string) => {
      const resolved = await resolveMarkdownImageUrl?.(markdownUrl)
      if (resolved) return resolved
      if (!contentImageBaseUrl) return null
      try {
        const base = new URL(contentImageBaseUrl, window.location.href)
        const url = new URL(markdownUrl, base)
        return ["http:", "https:"].includes(url.protocol) ? url.href : null
      } catch {
        return null
      }
    },
    [contentImageBaseUrl, resolveMarkdownImageUrl]
  )
  return (
    <EidosFileUIProvider
      markdownEditingMode="wysiwyg"
      renderMarkdownEditor={renderMarkdownEditor}
      renderMarkdownHtml={renderMarkdownHtml}
      resolveMarkdownImageUrl={resolveImage}
    >
      {children}
    </EidosFileUIProvider>
  )
}
