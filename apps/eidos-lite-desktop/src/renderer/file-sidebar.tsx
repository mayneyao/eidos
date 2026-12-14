import type { WorkspaceTab } from "./workspace-tabs"
import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { RefreshCw, X } from "lucide-react"
import { createPortal } from "react-dom"
import type {
  OpenEidosFileResult,
  TextFilePreviewResult,
  EidosLiteMarkdownEditingMode,
  EidosLiteMarkdownCompatibilityProfile,
} from "../shared/contracts"
import type { PluginOpenResult } from "../shared/plugins"
import type { EidosLiteKeyboardShortcuts } from "../shared/keyboard-shortcuts"
import type { ResolvedAppearance } from "./app-appearance"
import { IpcEidosFileDataSource } from "./ipc-data-source"
import { PluginEditor } from "./plugin-editor"
import { fileViewRequest } from "./plugin-file-request"
import { MediaFileMetadata, MediaFilePreview } from "./media-file-preview"
import {
  TextFilePreview,
  prepareTextFilePreview,
  type TextFileDraft,
} from "./text-file-preview"
import { textDraftLifecycle } from "./text-draft-lifecycle"
import { useEidosLiteI18n } from "./i18n"

const EidosFileWorkbench = lazy(async () => {
  const module = await import("./eidos-file-workbench")
  return { default: module.EidosFileWorkbench }
})
type FileModel = {
  path: string
  plugin: PluginOpenResult
} & (
  | { type: "file"; preview: TextFilePreviewResult }
  | {
      type: "eidos"
      opened: OpenEidosFileResult
      source: IpcEidosFileDataSource
      tableId: string
      rowId: string | null
      rowIds?: readonly string[]
    }
)

export function FileSidebar(props: {
  target?: WorkspaceTab["target"]
  toolbarTarget?: HTMLElement | null
  pluginEditor?: string
  onSelectEditor?(
    editor: EidosLiteMarkdownEditingMode | { plugin: string }
  ): void
  relativePath: string
  disabled: boolean
  theme: ResolvedAppearance
  platform: string
  drafts: Record<string, TextFileDraft | undefined>
  markdownFileEditingMode: EidosLiteMarkdownEditingMode
  markdownCompatibilityProfile: EidosLiteMarkdownCompatibilityProfile
  htmlFileOpenMode: "preview" | "source"
  keyboardShortcuts: EidosLiteKeyboardShortcuts
  menuOrders?: { "grid.cell"?: readonly string[] }
  onMenuOrderChange?: (
    menu: "grid.cell",
    order: readonly string[]
  ) => Promise<void>
  onDraftChange(path: string, draft: TextFileDraft | null): void
  onOpenFile(path: string): void
  onTitleContextMenu?(path: string, x: number, y: number): void
  onNavigatePlugin(key: string): void
  onReleaseEidosFile(sessionId: string): Promise<void>
  onChanged(): void
  onClose(): void
}) {
  const { t } = useEidosLiteI18n()
  const [model, setModel] = useState<FileModel | null>(null)
  const [saveStatusTarget, setSaveStatusTarget] =
    useState<HTMLSpanElement | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [builtinPath, setBuiltinPath] = useState<string | null>(null)
  const latest = useRef(props)
  latest.current = props
  const sessions = useRef<{
    sessionId?: string
    opening: number
    unused: Set<string>
  }>({ opening: 0, unused: new Set() })
  const body = useRef<HTMLDivElement>(null)

  // The host reuses a session for concurrent opens of the same file. Wait for
  // all loaders to finish before releasing any result that lost the race.
  const releaseUnused = () => {
    const held = sessions.current
    if (held.opening) return
    for (const id of held.unused) {
      if (id !== held.sessionId)
        void latest.current.onReleaseEidosFile(id).catch(() => {})
    }
    held.unused.clear()
  }
  useEffect(() => {
    const held = sessions.current
    return () => {
      if (held.sessionId) held.unused.add(held.sessionId)
      held.sessionId = undefined
      releaseUnused()
    }
  }, [])

  useEffect(() => {
    let active = true
    let accepted = false
    let opened: OpenEidosFileResult | undefined
    let plugin: PluginOpenResult | undefined
    let preparedImage: HTMLImageElement | undefined
    setLoading(true)
    setError(null)
    const path = props.relativePath
    const eidos = path.toLowerCase().endsWith(".eidos")
    const held = sessions.current
    const load = async () => {
      if (!active) return
      if (eidos) held.opening++
      try {
        const preview = eidos
          ? undefined
          : await window.eidosLite.previewTextFile(path)
        if (!active) return
        if (eidos) opened = await window.eidosLite.openEidosFile(path)
        if (!active) return
        const draft = textDraftLifecycle.getDraft(path)
        plugin = await window.eidosLite.openPluginEditor(
          path,
          builtinPath === path ? "builtin" : props.pluginEditor,
          draft
            ? { text: draft.content, expectedRevision: draft.revision }
            : undefined
        )
        if (!active) return
        if (!plugin.instance && preview) {
          if (preview.type === "media" && preview.mediaKind === "image") {
            // Prepare pixels before committing the new model, so the image,
            // title and metadata change together without an empty image frame.
            preparedImage = new window.Image()
            preparedImage.src = preview.previewUrl
            await preparedImage.decode()
          }
          await prepareTextFilePreview(
            preview,
            latest.current.markdownFileEditingMode
          )
        }
        if (!active) return
        if (opened) {
          const sessionId = opened.sessionId
          const source = new IpcEidosFileDataSource(
            sessionId,
            opened.snapshot,
            (snapshot) => {
              setModel((current) =>
                current?.type === "eidos" &&
                current.opened.sessionId === sessionId
                  ? { ...current, opened: { ...current.opened, snapshot } }
                  : current
              )
            },
            undefined,
            opened.readOnly
          )
          setModel({
            type: "eidos",
            path,
            plugin,
            opened,
            source,
            tableId: opened.snapshot.tables[0]?.table.id ?? "",
            rowId: null,
          })
        } else if (preview) {
          setModel({ type: "file", path, plugin, preview })
        }
        accepted = true
      } catch (cause) {
        if (active)
          setError(
            `${path}: ${cause instanceof Error ? cause.message : String(cause)}`
          )
      } finally {
        if (!accepted) {
          if (plugin?.instance)
            void window.eidosLite
              .closePluginEditor(plugin.instance.ticket)
              .catch(() => {})
          if (opened) held.unused.add(opened.sessionId)
        } else {
          if (held.sessionId) held.unused.add(held.sessionId)
          held.sessionId = opened?.sessionId
        }
        if (eidos) held.opening--
        releaseUnused()
        if (active) setLoading(false)
      }
    }
    // Skip the discarded first mount in StrictMode before dispatching IPC.
    if (eidos) queueMicrotask(() => void load())
    else void load()
    return () => {
      active = false
      preparedImage?.removeAttribute("src")
    }
  }, [props.relativePath, reload, builtinPath, props.pluginEditor])
  const session = model?.type === "eidos" ? model.opened.sessionId : undefined
  useEffect(() => {
    const target = props.target
    if (!session || !target || !("tableId" in target)) return
    setModel((current) =>
      current?.type === "eidos" &&
      current.opened.snapshot.tables.some((t) => t.table.id === target.tableId)
        ? { ...current, ...target, rowIds: target.rowIds }
        : current
    )
  }, [session, props.target])

  useEffect(() => {
    if (body.current) body.current.inert = loading || props.disabled
  }, [loading, props.disabled, model])
  const unavailable = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause))
  const updatePreview = (path: string, preview: TextFilePreviewResult) => {
    setModel((current) =>
      current?.type === "file" && current.path === path
        ? { ...current, path: preview.relativePath, preview }
        : current
    )
  }
  const titlePath = model?.path ?? props.relativePath
  const refresh = (
    <button
      type="button"
      className="icon-button"
      aria-label={t("Refresh")}
      title={t("Refresh")}
      aria-description={
        loading
          ? t("Opening {name}…", {
              name: props.relativePath.split("/").at(-1)!,
            })
          : undefined
      }
      disabled={loading || props.disabled}
      onClick={() => setReload((value) => value + 1)}
    >
      <RefreshCw className={loading ? "spin" : undefined} />
    </button>
  )
  const instance = model?.plugin.instance
  return (
    <aside
      className="file-sidebar"
      aria-label={t("File preview")}
      aria-busy={loading}
    >
      {props.toolbarTarget !== undefined ? (
        props.toolbarTarget &&
        createPortal(
          <>
            <span className="text-file-save-slot" ref={setSaveStatusTarget} />
            {refresh}
          </>,
          props.toolbarTarget
        )
      ) : (
        <header>
          <div className="file-sidebar-identity">
            <button
              type="button"
              className="file-sidebar-title"
              title={titlePath}
              disabled={loading || props.disabled}
              onContextMenu={(event) => {
                event.preventDefault()
                if (!loading && !props.disabled)
                  props.onTitleContextMenu?.(
                    titlePath,
                    event.clientX,
                    event.clientY
                  )
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "ContextMenu" ||
                  (event.shiftKey && event.key === "F10")
                ) {
                  event.preventDefault()
                  const rect = event.currentTarget.getBoundingClientRect()
                  props.onTitleContextMenu?.(titlePath, rect.left, rect.bottom)
                }
              }}
            >
              <strong>{titlePath.split("/").at(-1)}</strong>
              {model?.type === "file" && model.preview.type === "media" ? (
                <MediaFileMetadata preview={model.preview} />
              ) : null}
            </button>
            <span className="text-file-save-slot" ref={setSaveStatusTarget} />
          </div>
          {refresh}
          <button
            type="button"
            className="icon-button"
            aria-label={t("Close file preview")}
            onClick={props.onClose}
          >
            <X />
          </button>
        </header>
      )}
      {(error || model?.plugin.warning) && (
        <div className="file-sidebar-error" role="alert">
          {error ?? model?.plugin.warning}
          {error && (
            <button
              type="button"
              disabled={loading || props.disabled}
              onClick={() => setReload((value) => value + 1)}
            >
              {t("Retry")}
            </button>
          )}
        </div>
      )}
      <div className="file-sidebar-body" ref={body}>
        {instance && model ? (
          <PluginEditor
            key={instance.ticket}
            instance={instance}
            tableRevision={
              model.type === "eidos" ? model.opened.snapshot : undefined
            }
            onDraft={(change, path) =>
              props.onDraftChange(
                path ?? model.path,
                change
                  ? { content: change.text, revision: change.expectedRevision }
                  : null
              )
            }
            onFallback={() =>
              props.onSelectEditor
                ? props.onSelectEditor({ plugin: "builtin" })
                : setBuiltinPath(model.path)
            }
            onRetry={() => setReload((value) => value + 1)}
            onNavigate={props.onNavigatePlugin}
            onOpenFile={props.onOpenFile}
            onError={unavailable}
            onTableRequest={
              model.type === "eidos"
                ? (request) =>
                    fileViewRequest(
                      model.source,
                      instance.editor.key.split("/")[0]!,
                      request,
                      loading || props.disabled || model.source.readOnly
                    )
                : undefined
            }
          />
        ) : model?.type === "eidos" ? (
          <Suspense fallback={null}>
            <EidosFileWorkbench
              relativePath={model.path}
              source={model.source}
              snapshot={model.opened.snapshot}
              activeTableId={model.tableId}
              theme={props.theme}
              disabled={loading || props.disabled}
              keyboardShortcuts={props.keyboardShortcuts}
              menuOrders={props.menuOrders}
              onMenuOrderChange={props.onMenuOrderChange}
              macos={props.platform === "darwin"}
              onOpenSpaceFile={props.onOpenFile}
              inspectedRowId={model.rowId}
              selectedRowIds={model.rowIds}
              onInspectedRowChange={(rowId) =>
                setModel((current) =>
                  current?.type === "eidos" ? { ...current, rowId } : current
                )
              }
              onRecordNavigate={(tableId, rowId) =>
                setModel((current) =>
                  current?.type === "eidos"
                    ? { ...current, tableId, rowId, rowIds: undefined }
                    : current
                )
              }
              onTableSelect={(tableId) =>
                setModel((current) =>
                  current?.type === "eidos"
                    ? { ...current, tableId, rowId: null, rowIds: undefined }
                    : current
                )
              }
              onSnapshot={(snapshot) =>
                setModel((current) =>
                  current?.type === "eidos" &&
                  current.opened.sessionId === model.opened.sessionId
                    ? { ...current, opened: { ...current.opened, snapshot } }
                    : current
                )
              }
              onError={unavailable}
            />
          </Suspense>
        ) : model?.type === "file" ? (
          model.preview.type === "media" ? (
            <MediaFilePreview preview={model.preview} />
          ) : (
            <TextFilePreview
              navigationTarget={
                props.target && "quote" in props.target
                  ? {
                      requestId: props.target.requestId,
                      textSearch: {
                        requestId: props.target.requestId,
                        query: props.target.quote,
                        start: 0,
                        end: props.target.quote.length,
                      },
                    }
                  : undefined
              }
              allowAutoFocus={false}
              onEditingModeChange={props.onSelectEditor}
              preview={model.preview}
              draft={props.drafts[model.path]}
              saveStatusTarget={saveStatusTarget}
              theme={props.theme}
              platform={props.platform}
              keyboardShortcuts={props.keyboardShortcuts}
              markdownFileEditingMode={props.markdownFileEditingMode}
              markdownCompatibilityProfile={props.markdownCompatibilityProfile}
              htmlFileOpenMode={props.htmlFileOpenMode}
              onDraftChange={props.onDraftChange}
              onReveal={() => void window.eidosLite.revealPath(model.path)}
              onReload={(preview) => updatePreview(model.path, preview)}
              onSaved={(preview) => {
                updatePreview(model.path, preview)
                props.onChanged()
                if (
                  model.path === latest.current.relativePath &&
                  preview.relativePath !== model.path
                )
                  props.onOpenFile(preview.relativePath)
              }}
              onOpenInternalLink={(source, request) => {
                void import("./obsidian-vault")
                  .then(async ({ resolveObsidianSpaceEntry }) => {
                    const entry = await resolveObsidianSpaceEntry(
                      source,
                      request,
                      window.eidosLite.searchSpacePaths
                    )
                    if (entry) props.onOpenFile(entry.relativePath)
                  })
                  .catch(unavailable)
              }}
            />
          )
        ) : null}
      </div>
    </aside>
  )
}
