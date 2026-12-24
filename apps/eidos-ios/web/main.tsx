import {
  mobileText,
  getMobileLocale,
  subscribeMobileLocale,
} from "../../../packages/mobile-plugin-host/src/locale"
import {
  handleMobileBack,
  useMobileOverlay,
} from "@eidos.space/eidos-file-ui/mobile-back"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  Suspense,
  lazy,
  memo,
} from "react"
import { createRoot } from "react-dom/client"
import type { EidosFileSnapshot, FileEntry } from "@eidos.space/eidos-file"
import type { EidosRuntimeEditorDataSource } from "@eidos.space/eidos-file-ui"
import type { createMobileAssets } from "@eidos.space/eidos-file-ui/mobile-assets"
import { EidosFileUIProvider } from "@eidos.space/eidos-file-serve/ui-provider"
import { getMobileMarkdownOptions } from "@eidos.space/eidos-file-serve/mobile-markdown-options"
import { MarkdownEditor, type MarkdownEditorProps } from "@eidos.space/markdown"
import { useMobilePlugins } from "@eidos.space/eidos-file-ui/mobile-plugins"
import { eidosPreset } from "@eidos.space/markdown/presets"
import { request } from "./bridge"
import { MarkdownAutosaver } from "@eidos.space/eidos-file-serve/markdown-autosave"
import "./style.css"
import type { RecordDraft, SharedContent } from "./record-draft"

type Document = {
  path: string
  imageRoot?: string
  recordPath?: string
  kind: "markdown" | "eidos"
  text?: string
  digest?: string
  recovered?: boolean
  dark: boolean
  initialTable?: string
  initialQuery?: string
  recordDraft?: RecordDraft | null
  share?: SharedContent
}
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error)
// The editor subtree is memoized: typing only updates refs in the parent, so
// this wrapper re-renders only for genuine external text (host-normalized
// saves) or structural changes (path/theme/locale), never per keystroke.
const MarkdownEditorView = memo(function MarkdownEditorView(
  props: MarkdownEditorProps
) {
  return <MarkdownEditor {...props} />
})

function Markdown({ document }: { document: Document }) {
  const [externalText, setExternalText] = useState<string | null>(null)
  const [documentPath, setDocumentPath] = useState(document.path)
  const folder = documentPath.split("/").slice(0, -1).map(encodeURIComponent)
  const baseUri =
    document.imageRoot && folder.length
      ? `${document.imageRoot}${folder.join("/")}/`
      : document.imageRoot
  const [discarding, setDiscarding] = useState(false)
  const [error, setError] = useState("")
  const locale = getMobileLocale()
  type SaveState = "idle" | "saving" | "saved" | "failed"
  const saveState = useRef<SaveState>("idle")
  const reportSaveState = useCallback(
    (state: "saving" | "saved" | "failed") => {
      if (saveState.current === state) return
      saveState.current = state
      // Mirror the save state into the quiet native top bar; never setState,
      // so reporting cannot re-render the editor while typing.
      void request("editor.markdownSave", { state }).catch(() => {})
    },
    []
  )
  const failSave = useCallback(
    (reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason))
      reportSaveState("failed")
    },
    [reportSaveState]
  )
  useMobilePlugins(request, true)
  const [autosaver] = useState(
    () =>
      new MarkdownAutosaver({
        initialText: document.text ?? "",
        recovered: document.recovered,
        digest: document.digest!,
        save: (text, digest) =>
          request<{
            digest: string
            path?: string
            text?: string
          }>("markdown.save", { text, digest }),
        onState: (state) => {
          if (state === "saved") setError("")
          reportSaveState(state === "error" ? "failed" : state)
        },
        onError: failSave,
        onExternalText: setExternalText,
        onPath: setDocumentPath,
      })
  )
  useEffect(() => () => autosaver.dispose(), [autosaver])
  const change = useCallback(
    (value: string) => autosaver.schedule(value),
    [autosaver]
  )
  const flushMarkdownRef = useRef<(() => void) | null>(null)
  const flush = useCallback(async () => {
    flushMarkdownRef.current?.()
    await autosaver.flush()
  }, [autosaver])
  const finish = useCallback(async () => {
    if (window.document.activeElement instanceof HTMLElement)
      window.document.activeElement.blur()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await flush()
  }, [flush])
  useEffect(() => {
    window.eidosFlush = () =>
      finish().catch((error) => {
        failSave(error)
        throw error
      })
    window.eidosRetryMarkdownSave = () => {
      void flush().catch(failSave)
    }
    window.eidosLeave = (mode) => {
      if (mode === "back" && handleMobileBack()) return
      void finish()
        .then(() => request("leave", { mode }))
        .catch(failSave)
    }
    return () => {
      delete window.eidosFlush
      delete window.eidosRetryMarkdownSave
    }
  })
  useEffect(() => {
    const flushBackground = () => {
      void flush().catch((error) => {
        if (window.document.visibilityState === "hidden") failSave(error)
      })
    }
    const onVisibility = () => {
      if (window.document.visibilityState === "hidden") flushBackground()
    }
    window.document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", flushBackground)
    return () => {
      window.document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", flushBackground)
    }
  }, [flush, failSave])
  const editorProps = useMemo<
    Omit<
      MarkdownEditorProps,
      | "documentKey"
      | "markdown"
      | "onMarkdownChange"
      | "onSaveRequest"
      | "preset"
      | "onImportFiles"
      | "resolveImageUrl"
      | "onDismissKeyboard"
      | "onOpenExternalUrl"
      | "onError"
    >
  >(
    () => ({
      documentPath,
      theme: document.dark ? "dark" : "light",
      layout: "embedded",
      readOnly: false,
      autoFocus: false,
      mobileDraftShortcuts: true,
      ...getMobileMarkdownOptions(locale),
      placeholder: mobileText("写下笔记…"),
      ariaLabel: mobileText("Markdown 编辑器"),
      baseUri,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document.dark, documentPath, baseUri, locale]
  )
  const importFiles = useCallback<
    NonNullable<MarkdownEditorProps["onImportFiles"]>
  >(async ({ kind }) => {
    const files = await request<
      Pick<FileEntry, "uri" | "name" | "mediaType">[]
    >("files.import", { imagesOnly: kind === "image" })
    return files.map((file) => ({
      markdownUrl: file.uri,
      name: file.name,
      mediaType: file.mediaType,
    }))
  }, [])
  const resolveImageUrl = useCallback<
    NonNullable<MarkdownEditorProps["resolveImageUrl"]>
  >(
    async ({ markdownUrl }) => {
      if (!baseUri || !document.imageRoot) return null
      const url = new URL(markdownUrl, baseUri)
      return url.href.startsWith(document.imageRoot) ? url.href : null
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseUri, document.imageRoot]
  )
  const dismissKeyboard = useCallback(() => {
    void request("keyboard.hide").catch(() => {})
  }, [])
  return (
    <main className="markdown-page">
      {error && (
        <div role="alert">
          {error}
          <button onClick={() => void flush().catch(failSave)}>
            {mobileText("重试保存")}
          </button>
          <button
            onClick={() => {
              flushMarkdownRef.current?.()
              autosaver.cancelTimer()
              void request("markdown.keepDraft", {
                text: autosaver.text,
                digest: autosaver.currentDigest,
              })
                .then(() => request("leave"))
                .catch(failSave)
            }}
          >
            {mobileText("保留草稿并返回")}
          </button>
          {discarding ? (
            <>
              <button
                onClick={() => {
                  void request("markdown.discardDraft")
                    .then(() => window.location.reload())
                    .catch(failSave)
                }}
              >
                {mobileText("确认放弃草稿并读取磁盘版本")}
              </button>
              <button onClick={() => setDiscarding(false)}>
                {mobileText("取消")}
              </button>
            </>
          ) : (
            <button onClick={() => setDiscarding(true)}>
              {mobileText("放弃草稿，重新载入")}
            </button>
          )}
        </div>
      )}
      <div className="markdown-content touch-editing">
        <MarkdownEditorView
          flushMarkdownRef={flushMarkdownRef}
          {...editorProps}
          documentKey={document.path}
          markdown={externalText ?? document.text ?? ""}
          onMarkdownChange={change}
          onSaveRequest={(text) => autosaver.flush(text)}
          preset={eidosPreset}
          onDismissKeyboard={dismissKeyboard}
          onImportFiles={importFiles}
          resolveImageUrl={resolveImageUrl}
          onOpenExternalUrl={(url) => request<void>("openLink", { url })}
          onError={(error) => setError(error.message)}
        />
      </div>
    </main>
  )
}

type MobileAssets = Awaited<ReturnType<typeof createMobileAssets>>

type OpenedDocument = {
  document: Document
  database?: {
    source: EidosRuntimeEditorDataSource
    initialSnapshot: EidosFileSnapshot
  }
}

// Database UI (grid/gallery/kanban/calendar/record pages and the runtime
// data source) loads only for .eidos files. The cold-start entry stays lean
// so a standalone .md opens without parsing the database editor.
const loadDatabaseModule = () => import("./database")
const Database = lazy(async () => ({
  default: (await loadDatabaseModule()).Database,
}))

let sharedAssets: Promise<MobileAssets> | null = null
function loadAssets(): Promise<MobileAssets> {
  sharedAssets ??= import("@eidos.space/eidos-file-ui/mobile-assets").then(
    (mod) => mod.createMobileAssets("ios-editor", "eidos://app/document/")
  )
  return sharedAssets
}

function App() {
  useMobileOverlay(request)
  const locale = useSyncExternalStore(subscribeMobileLocale, getMobileLocale)
  const [assets, setAssets] = useState<MobileAssets | null>(null)
  const [opened, setOpened] = useState<OpenedDocument | null>(null)
  const [error, setError] = useState("")
  const importFiles = useCallback(
    async (options?: { imagesOnly?: boolean }) => {
      const entries = await request<FileEntry[]>("files.import", options)
      ;(await loadAssets()).observe(entries)
      return entries
    },
    []
  )
  useEffect(() => {
    let active = true
    let loadedAssets: MobileAssets | null = null
    loadAssets()
      .then((value) => {
        loadedAssets = value
        if (active) setAssets(value)
      })
      .catch(() => {})
    request<Document>("init")
      .then(async (document) => {
        window.document.documentElement.classList.toggle("dark", document.dark)
        window.document.documentElement.dataset.theme = document.dark
          ? "dark"
          : "light"
        let database: OpenedDocument["database"]
        if (document.kind === "eidos") {
          const [{ EidosRuntimeEditorDataSource }, { HttpRuntimeClient }] =
            await Promise.all([
              import("@eidos.space/eidos-file-ui"),
              import("@eidos.space/eidos-file-serve"),
              loadDatabaseModule(),
            ])
          const runtimeAssets = await loadAssets()
          const source = new EidosRuntimeEditorDataSource(
            new HttpRuntimeClient(async (method, params) => {
              const value = await request("runtime", {
                method,
                request: params,
              })
              runtimeAssets.observe(value)
              return value
            }),
            document.path,
            { calendarQueryVersion: 2, calendarWindowVersion: 1 }
          )
          database = { source, initialSnapshot: await source.initialize() }
        }
        if (active) setOpened({ document, database })
      })
      .catch((error) => {
        if (active) setError(errorText(error))
      })
    return () => {
      active = false
      loadedAssets?.close()
      sharedAssets = null
    }
  }, [])
  if (error) return <p role="alert">{error}</p>
  // Mount the editor only with its document and canonical schema ready.
  if (!opened) return <p role="status">{mobileText("正在打开文件…")}</p>
  const { document, database } = opened
  return (
    <EidosFileUIProvider
      interactionMode="mobile"
      assetSession={assets?.session}
      assetPresenter={assets?.presenter}
      themeName={document.dark ? "dark" : "light"}
      locale={locale}
      activateUrl={(url) => request<void>("openLink", { url })}
    >
      {document.kind === "markdown" ? (
        <Markdown document={document} />
      ) : (
        database && (
          <Suspense fallback={null}>
            <Database
              source={database.source}
              initialSnapshot={database.initialSnapshot}
              filePath={document.recordPath ?? document.path}
              initialTable={document.initialTable}
              initialQuery={document.initialQuery}
              initialDraft={document.recordDraft}
              share={document.share}
              importFiles={importFiles}
            />
          </Suspense>
        )
      )}
    </EidosFileUIProvider>
  )
}
createRoot(document.getElementById("root")!).render(<App />)
