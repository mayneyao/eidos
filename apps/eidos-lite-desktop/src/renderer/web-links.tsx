import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { browserUrl } from "../shared/sidebar-browser"
import { useEidosLiteI18n } from "./i18n"
import {
  navigateMenu,
  trackMenuPointer,
  useContextMenuPosition,
} from "./menu-navigation"
import type { WorkspaceTab } from "./workspace-tabs"

type WebLinks = {
  activateUrl: (url: string) => void | Promise<void>
  urlActions?: {
    openNewTab: (url: string) => void
    menu: (url: string) => { id: string; title: string; run: () => void }[]
  }
}
const Links = createContext<WebLinks>({
  activateUrl: (url) => window.eidosLite.openExternalUrl(url),
})
export const useWebLinks = () => useContext(Links)

function webTarget(event: MouseEvent) {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLElement>("[data-web-url]")
  if (button) return browserUrl(button.dataset.webUrl)
  const anchor = event.target.closest("a[href]")
  if (
    anchor?.matches(
      '.markdown-document a[data-markdown-external="true"],[data-eidos-file-markdown-preview] a,.eme-content-editable a'
    )
  )
    return browserUrl(anchor.getAttribute("href"))
}

export function WebLinkProvider({
  open,
  children,
}: {
  open: (tab: WorkspaceTab) => void
  children: ReactNode
}) {
  const { t } = useEidosLiteI18n()
  const [target, setTarget] = useState<{ url: string; x: number; y: number }>()
  const menu = useRef<HTMLDivElement>(null)
  useContextMenuPosition(menu, target ?? null)
  const links = useMemo(() => {
    function activateUrl(raw: string) {
      const url = browserUrl(raw)
      if (!url) return window.eidosLite.openExternalUrl(raw)
      open({ kind: "browser", url, preview: true })
    }
    function openNewTab(raw: string) {
      const url = browserUrl(raw)
      if (url) open({ kind: "browser", url, resource: crypto.randomUUID() })
    }
    return {
      activateUrl,
      urlActions: {
        openNewTab,
        menu: (url: string) => [
          {
            id: "web/new",
            title: t("Open in new tab"),
            run: () => openNewTab(url),
          },
          {
            id: "web/external",
            title: t("Open in default browser"),
            run: () => {
              void window.eidosLite.openExternalUrl(url)
            },
          },
          {
            id: "web/copy",
            copy: true,
            title: t("Copy link"),
            run: () => {
              void window.eidosLite.writeClipboardText(url)
            },
          },
        ],
      },
    }
  }, [open, t])
  useLayoutEffect(() => {
    function click(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        !(event.target instanceof Element)
      )
        return
      // Record controls and Sources own their click handling. Generated Markdown
      // and replies have no React handlers on the individual links.
      if (!event.target.closest("a[href],[data-reply-text] [data-web-url]"))
        return
      const url = webTarget(event)
      if (!url) return
      event.preventDefault()
      event.stopPropagation()
      if (event.ctrlKey || event.metaKey) links.urlActions.openNewTab(url)
      else void links.activateUrl(url)
    }
    function context(event: MouseEvent) {
      const url = webTarget(event)
      if (!url) return
      event.preventDefault()
      event.stopPropagation()
      setTarget({ url, x: event.clientX, y: event.clientY })
    }
    document.addEventListener("click", click, true)
    document.addEventListener("contextmenu", context, true)
    return () => {
      document.removeEventListener("click", click, true)
      document.removeEventListener("contextmenu", context, true)
    }
  }, [links])
  useLayoutEffect(() => {
    if (!target) return
    menu.current?.querySelector("button")?.focus({ preventScroll: true })
    const close = () => setTarget(undefined)
    const off = window.eidosLite.onHtmlPreviewPointerDown?.(close)
    function outside(e: Event) {
      if (!menu.current?.contains(e.target as Node)) close()
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside)
    window.addEventListener("blur", close)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside)
      window.removeEventListener("blur", close)
      off?.()
    }
  }, [target])
  return (
    <Links.Provider value={links}>
      {children}
      {target &&
        createPortal(
          <div
            data-lite-menu
            role="menu"
            className="space-context-menu"
            ref={menu}
            style={{ left: target.x, top: target.y }}
            onPointerMove={trackMenuPointer}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation()
                setTarget(undefined)
              } else navigateMenu(e)
            }}
          >
            {links.urlActions.menu(target.url).map((action) => (
              <button
                key={action.id}
                role="menuitem"
                onClick={() => {
                  setTarget(undefined)
                  action.run()
                }}
              >
                {action.title}
              </button>
            ))}
          </div>,
          document.body
        )}
    </Links.Provider>
  )
}
