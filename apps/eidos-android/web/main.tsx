import {
  mobileText,
  getMobileLocale,
  subscribeMobileLocale,
} from "../../../packages/mobile-plugin-host/src/locale"
import {
  handleMobileBack,
  useMobileOverlay,
} from "@eidos.space/eidos-file-ui/mobile-back"
import { EidosFileUIProvider } from "@eidos.space/eidos-file-serve/ui-provider"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
import type { createMobileAssets } from "@eidos.space/eidos-file-ui/mobile-assets"
import type { EidosRuntimeEditorDataSource } from "@eidos.space/eidos-file-ui"
import { getMobileMarkdownOptions } from "@eidos.space/eidos-file-serve/mobile-markdown-options"
import { MarkdownEditor, type MarkdownEditorProps } from "@eidos.space/markdown"
import { useMobilePlugins } from "@eidos.space/eidos-file-ui/mobile-plugins"
import { eidosPreset } from "@eidos.space/markdown/presets"
import { createRequest, resetSession, type BridgeRequest } from "./bridge"
import { MarkdownAutosaver } from "@eidos.space/eidos-file-serve/markdown-autosave"
import "./style.css"

type Document = {
  path: string
  tableId?: string
  query?: string
  rowId?: string
  addRecord?: boolean
  share?: boolean
  recordPath?: string
  kind: "markdown" | "eidos"
  text?: string
  digest?: string
  recovered?: boolean
  dark: boolean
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

function Markdown({
  document,
  request,
  session,
}: {
  document: Document
  request: BridgeRequest
  session: string
}) {
  useMobilePlugins(request, true)
  const [externalText, setExternalText] = useState<string | null>(null)
  const [documentPath, setDocumentPath] = useState(document.path)
  const imageRoot = `https://appassets.androidplatform.net/document/${session}/`
  const folder = documentPath.split("/").slice(0, -1).map(encodeURIComponent)
  const baseUri = folder.length ? `${imageRoot}${folder.join("/")}/` : imageRoot
  const [error, setError] = useState("")
  const locale = getMobileLocale()
  // Subtle save state for the native bar; reporting never blocks saving and
  // never setStates, so it cannot re-render the editor while typing.
  const saveState = useRef<"idle" | "saving" | "saved" | "error">(
    document.recovered ? "error" : "saved"
  )
  const reportSaveState = useCallback(
    (state: "saving" | "saved" | "error") => {
      if (saveState.current === state) return
      saveState.current = state
      void request("markdown.saveState", { state }).catch(() => {})
    },
    [request]
  )
  const failSave = useCallback(
    (reason: unknown) => {
      setError(errorText(reason))
      reportSaveState("error")
    },
    [reportSaveState]
  )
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
          reportSaveState(state)
        },
        onError: failSave,
        onExternalText: setExternalText,
        onPath: setDocumentPath,
      })
  )
  useEffect(() => {
    void request("markdown.saveState", { state: saveState.current }).catch(
      () => {}
    )
    return () => autosaver.dispose()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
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
  useLayoutEffect(() => {
    window.eidosFlush = () =>
      finish().catch((error) => {
        failSave(error)
        throw error
      })
    window.eidosLeave = (mode) => {
      if (mode === "back" && handleMobileBack()) return
      void finish()
        .then(() => request("leave", { mode }))
        .catch(failSave)
    }
    return () => {
      delete window.eidosFlush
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
      | "onOpenInternalLink"
      | "onError"
    >
  >(
    () => ({
      documentPath,
      theme: document.dark ? "dark" : "light",
      layout: "embedded",
      autoFocus: true,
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
  >(
    async ({ kind }) => {
      const files = await request<
        Pick<FileEntry, "uri" | "name" | "mediaType">[]
      >("files.import", { imagesOnly: kind === "image" })
      return files.map((file) => ({
        markdownUrl: file.uri,
        name: file.name,
        mediaType: file.mediaType,
      }))
    },
    [request]
  )
  const resolveImageUrl = useCallback<
    NonNullable<MarkdownEditorProps["resolveImageUrl"]>
  >(
    async ({ markdownUrl }) => {
      const url = new URL(markdownUrl, baseUri)
      return url.href.startsWith(imageRoot) ? url.href : null
    },
    [baseUri, imageRoot]
  )
  const dismissKeyboard = useCallback(() => {
    void request("keyboard.hide").catch(() => {})
  }, [request])
  const openExternalUrl = useCallback<
    NonNullable<MarkdownEditorProps["onOpenExternalUrl"]>
  >(
    async (url) => {
      await finish()
      await request<void>("openLink", { url })
    },
    [finish, request]
  )
  const openInternalLink = useCallback<
    NonNullable<MarkdownEditorProps["onOpenInternalLink"]>
  >(
    async ({ target }) => {
      await finish()
      await request<void>("openLink", { url: target })
    },
    [finish, request]
  )
  return (
    <main className="markdown-page">
      {error && (
        <div role="alert" className="markdown-save-error">
          {error}
          <button onClick={() => void flush().catch(failSave)}>
            {mobileText("重试保存")}
          </button>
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
          onOpenExternalUrl={openExternalUrl}
          onOpenInternalLink={openInternalLink}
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

let sharedAssets: { session: string; promise: Promise<MobileAssets> } | null =
  null
function loadAssets(session: string): Promise<MobileAssets> {
  if (sharedAssets?.session !== session) {
    sharedAssets = {
      session,
      promise: import("@eidos.space/eidos-file-ui/mobile-assets").then((mod) =>
        mod.createMobileAssets(
          session,
          `https://appassets.androidplatform.net/document/${session}/`
        )
      ),
    }
  }
  return sharedAssets.promise
}

function App({
  session,
  request,
}: {
  session: string
  request: BridgeRequest
}) {
  const locale = useSyncExternalStore(subscribeMobileLocale, getMobileLocale)
  useMobileOverlay(request)
  const [opened, setOpened] = useState<OpenedDocument | null>(null)
  const [assets, setAssets] = useState<MobileAssets | null>(null)
  const [error, setError] = useState("")
  const importFiles = useCallback(
    async (options?: { imagesOnly?: boolean }) => {
      const entries = await request<FileEntry[]>("files.import", options)
      ;(await loadAssets(session)).observe(entries)
      return entries
    },
    [request, session]
  )
  useEffect(() => {
    let active = true
    let loadedAssets: MobileAssets | null = null
    loadAssets(session)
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
        window.document.documentElement.classList.toggle(
          "light",
          !document.dark
        )
        window.document.documentElement.style.background = ""
        window.document.documentElement.style.colorScheme = document.dark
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
          const runtimeAssets = await loadAssets(session)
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
      if (sharedAssets?.session === session) sharedAssets = null
    }
  }, [])
  useEffect(() => {
    if (opened || error) {
      window.document.documentElement.dataset.editorSession = session
      void request("editor.ready").catch(() => {})
    }
  }, [opened, error])
  if (error) return <p role="alert">{error}</p>
  // Native owns startup feedback; mount the editor only with its document and schema ready.
  if (!opened) return null
  const { document, database } = opened
  return (
    <EidosFileUIProvider
      assetSession={assets?.session}
      capturePhoto={async () => {
        const entries = await request<FileEntry[]>("files.capturePhoto")
        ;(await loadAssets(session)).observe(entries)
        return entries
      }}
      assetPresenter={assets?.presenter}
      contentImageBaseUrl={`https://appassets.androidplatform.net/document/${session}/`}
      interactionMode="mobile"
      themeName={document.dark ? "dark" : "light"}
      locale={locale}
      activateUrl={(url) => request<void>("openLink", { url })}
    >
      {document.kind === "markdown" ? (
        <Markdown document={document} request={request} session={session} />
      ) : (
        database && (
          <Suspense fallback={null}>
            <Database
              navigation={document}
              source={database.source}
              initialSnapshot={database.initialSnapshot}
              filePath={document.recordPath ?? document.path}
              request={request}
              importFiles={importFiles}
            />
          </Suspense>
        )
      )}
    </EidosFileUIProvider>
  )
}
const root = createRoot(document.getElementById("root")!)
let openedSession: string | null = null
window.eidosOpen = (session) => {
  if (openedSession === session) return
  openedSession = session
  resetSession(session)
  const request = createRequest(session)
  window.eidosFileActionReady = () => {
    void request("editor.fileAction").catch(() => {})
  }
  window.eidosLeave = (mode) => {
    void request("leave", { mode }).catch(() => {})
  }
  root.render(<App key={session} session={session} request={request} />)
}
window.eidosSuspend = () => {
  openedSession = null
  resetSession("")
  window.eidosLeave = () => {}
  root.render(null)
}
