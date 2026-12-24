import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { Dialog } from "radix-ui"
import type { EidosFileTableSnapshot } from "@eidos.space/eidos-file"
import type { EidosFileEditorDataSource } from "./data-source"
import { EidosFileRelatedRecordPanel } from "./eidos-file-related-record-panel"
import {
  EidosFileUIProvider,
  useEidosFileUI,
  type EidosFileRelationRecordTarget,
} from "./context"

export interface MobileRecordRoute {
  file: string
  tableId: string
  rowId: string
}

export function mobileRecordUrl(route: MobileRecordRoute): string {
  return (
    "#/records/" +
    [route.file, route.tableId, route.rowId].map(encodeURIComponent).join("/")
  )
}

export function parseMobileRecordUrl(
  hash: string,
  file: string
): MobileRecordRoute | null {
  const match = /^#\/records\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(hash)
  if (!match) return null
  try {
    const [path, tableId, rowId] = match.slice(1).map(decodeURIComponent)
    return path === file && tableId && rowId
      ? { file: path, tableId, rowId }
      : null
  } catch {
    return null
  }
}

/** A file-scoped page route. The table remains mounted behind the route outlet. */
export function useMobileRecordRoute(
  file: string,
  notify: (active: boolean) => Promise<unknown>,
  onError: (error: unknown) => void,
  creating = false
) {
  const [route, setRoute] = useState(() =>
    parseMobileRecordUrl(location.hash, file)
  )
  const notifyRef = useRef(notify)
  const errorRef = useRef(onError)
  notifyRef.current = notify
  errorRef.current = onError
  useEffect(() => {
    const read = () => setRoute(parseMobileRecordUrl(location.hash, file))
    read()
    window.addEventListener("popstate", read)
    window.addEventListener("hashchange", read)
    return () => {
      window.removeEventListener("popstate", read)
      window.removeEventListener("hashchange", read)
    }
  }, [file])
  const active = Boolean(route) || creating
  useLayoutEffect(() => {
    void notifyRef.current(active).catch((error) => errorRef.current(error))
  }, [active])
  return {
    route,
    open: (tableId: string, rowId: string) => {
      const next = { file, tableId, rowId }
      if (route) history.replaceState(history.state, "", mobileRecordUrl(next))
      else
        history.pushState({ eidosRecordPage: true }, "", mobileRecordUrl(next))
      setRoute(next)
    },
    close: () => {
      if (!route) return
      if (history.state?.eidosRecordPage) history.back()
      else {
        history.replaceState(null, "", location.pathname + location.search)
        setRoute(null)
      }
    },
  }
}

export function MobileRecordPage({
  children,
  source,
  tables,
}: {
  children: ReactNode
  source?: EidosFileEditorDataSource
  tables?: readonly EidosFileTableSnapshot[]
}) {
  const { themeName, translate: t } = useEidosFileUI()
  const [preview, setPreview] = useState<EidosFileRelationRecordTarget | null>(
    null
  )
  const targetTable =
    preview && tables?.find((table) => table.table.id === preview.tableId)
  const close = () => setPreview(null)
  return createPortal(
    <div
      data-eidos-file-root=""
      data-theme={themeName}
      data-mobile-record-page=""
      className="fixed inset-0 z-[100] bg-background text-foreground"
    >
      <EidosFileUIProvider
        openRelationRecord={source?.getRow && tables ? setPreview : undefined}
      >
        {children}
      </EidosFileUIProvider>
      {source && preview && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) close()
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[10012]" />
            <Dialog.Content
              className="eidos-file-root mobile-relation-preview"
              data-eidos-file-root=""
              data-theme={themeName}
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => {
                event.preventDefault()
                if (event.currentTarget instanceof HTMLElement)
                  event.currentTarget.focus()
              }}
            >
              <Dialog.Title className="sr-only">{preview.title}</Dialog.Title>
              {targetTable ? (
                <EidosFileRelatedRecordPanel
                  key={preview.rowId}
                  source={source}
                  table={targetTable}
                  tables={tables}
                  target={preview}
                  disabled
                  presentation="page"
                  onClose={close}
                />
              ) : (
                <div className="p-4">
                  <Dialog.Close>{t("Back")}</Dialog.Close>
                  <p>{t("Unavailable record")}</p>
                </div>
              )}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>,
    document.body
  )
}
