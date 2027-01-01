import { useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  X,
  ExternalLink,
  MessageSquarePlus,
  Globe,
} from "lucide-react"
import {
  browserUrl,
  sourcePage,
  type BrowserEvent,
  type BrowserPage,
} from "../shared/sidebar-browser"
import type { ResourceQuote as ChatQuote } from "../shared/workbench-resources"
import {
  BrowserSessionMenu,
  type BrowserSessionNotice,
} from "./browser-session-menu"
import { useEidosLiteI18n } from "./i18n"
import { useTranslation } from "./translation"
import "./sidebar-browser.css"

type Props = {
  request?: string
  active: boolean
  space: string
  id: string
  url?: string
  update: (id: string, page: BrowserPage) => void
  open: (url: string) => void
  share?: (item: ChatQuote, side: boolean) => void
}

export function SidebarBrowser(props: Props) {
  const { space, id, share } = props
  const { t } = useEidosLiteI18n()
  const languagePair = useTranslation()
  const currentTitle = useRef("")
  const request = useRef(props.request)
  const latest = useRef(props)
  latest.current = props
  const surface = useRef<HTMLDivElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string>()
  const [state, setState] = useState<Extract<BrowserEvent, { type: "state" }>>()
  const [error, setError] = useState("")
  const [notice, setNotice] = useState<BrowserSessionNotice | null>(null)
  const translateHover = useRef<() => void>(() => {})
  const [needsModel, setNeedsModel] = useState(false)
  const url = state?.page.url || props.url || ""

  const chat = !!share
  const ready = !!url
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(timer)
  }, [notice])
  const canTranslate =
    !!languagePair && !!url && props.active && !state?.loading && !state?.error
  useLayoutEffect(() => {
    setNeedsModel(false)
    if (!canTranslate) return
    const request = { space, id, url, token: crypto.randomUUID() }
    let stopped = false
    let started = false
    translateHover.current = () => {
      if (!surface.current?.matches(":hover")) return
      started = true
      setNeedsModel(false)
      setError("")
      void window.eidosLite
        .browserTranslation({ ...request, action: "next" })
        .then((result) => {
          if (stopped || result.ok) return
          if (result.error === "download-required") {
            setNeedsModel(true)
            void window.eidosLite
              .browserTranslation({ ...request, action: "stop" })
              .catch(() => {})
          } else if (result.error !== "invalid") {
            setError(t("Translation failed. Try again."))
          }
        })
        .catch(() => {
          if (!stopped) setError(t("Translation failed. Try again."))
        })
    }
    return () => {
      stopped = true
      translateHover.current = () => {}
      if (started)
        void window.eidosLite
          .browserTranslation({ ...request, action: "stop" })
          .catch(() => {})
    }
  }, [canTranslate, languagePair, space, id, url, t])
  function fail() {
    setError(t("Page unavailable"))
  }
  function focus() {
    address.current?.focus()
    address.current?.select()
  }
  function send(action: "reload" | "stop" | "back" | "forward" | "external") {
    setError("")
    void window.eidosLite.browserCommand({ action, id, space }).catch(fail)
  }
  function attach(page: BrowserPage, quote: string, side: boolean) {
    const web = sourcePage(page)
    latest.current.share?.(
      { chatQuote: quote || web.title || web.url, web },
      side
    )
  }
  useLayoutEffect(() => {
    if (!props.active) return
    const off = window.eidosLite.onBrowserEvent((event) => {
      if (event.id !== id) return
      switch (event.type) {
        case "state": {
          const current = latest.current
          if (
            event.page.url !== current.url ||
            event.page.title !== currentTitle.current
          ) {
            currentTitle.current = event.page.title
            current.update(id, event.page)
          }
          setState(event)
          break
        }
        case "translate-hover":
          translateHover.current()
          break
        case "address":
          focus()
          break
        case "new":
          latest.current.open(event.url)
          break
        case "share":
          attach(event.page, event.quote, event.side)
          break
      }
    })
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.code === "KeyL"
      ) {
        e.preventDefault()
        focus()
      }
    }
    window.addEventListener("keydown", shortcut)
    if (!latest.current.url) focus()
    return () => {
      off()
      window.removeEventListener("keydown", shortcut)
    }
  }, [id, props.active])

  useLayoutEffect(() => {
    const node = surface.current
    if (!node || !ready) return
    let disposed = false
    const ticket = crypto.randomUUID()
    const src = latest.current.url!
    const guest = document.createElement("webview")
    guest.setAttribute("partition", "lite-ticket-" + ticket)
    guest.setAttribute("src", src)
    guest.setAttribute("aria-label", t("Browser"))
    void window.eidosLite
      .browserCommand({ action: "mount", space, id, url: src, ticket })
      .then(() => {
        if (!disposed) node.append(guest)
      })
      .catch(() => {
        if (!disposed) fail()
      })
    return () => {
      disposed = true
      guest.remove()
    }
  }, [space, id, ready])
  useLayoutEffect(() => {
    if (!props.active || !ready) return
    void window.eidosLite
      .browserCommand({ action: "activate", space, id, chat })
      .catch(fail)
    return () => {
      void window.eidosLite
        .browserCommand({ action: "hide", space, id })
        .catch(() => {})
    }
  }, [space, id, chat, ready, props.active])
  // Reusing the preview navigates the existing guest, preserving Back/Forward.
  useLayoutEffect(() => {
    if (!props.active || !props.url || request.current === props.request) return
    request.current = props.request
    setDraft(undefined)
    setError("")
    setNotice(null)
    setState(undefined)
    void window.eidosLite
      .browserCommand({ action: "navigate", space, id, url: props.url })
      .catch(fail)
  }, [space, id, props.request, props.url, props.active])
  function navigate() {
    const target = browserUrl(draft ?? url, true)
    if (!target) {
      setError(t("Enter a valid HTTP or HTTPS address"))
      return
    }
    setError("")
    setNotice(null)
    setDraft(undefined)
    address.current?.blur()
    if (!url) {
      props.update(id, { title: "", url: target })
      return
    }
    if (state?.error) {
      setState(undefined)
      props.update(id, { title: "", url: target })
    }
    void window.eidosLite
      .browserCommand({ action: "navigate", id, space, url: target })
      .catch(fail)
  }
  const reload = state?.loading ? t("Stop") : t("Reload")
  return (
    <section
      hidden={!props.active}
      className="sidebar-browser"
      aria-label={t("Browser")}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          navigate()
        }}
      >
        <button
          type="button"
          className="icon-button"
          disabled={!state?.back}
          title={t("Back")}
          aria-label={t("Back")}
          onClick={() => send("back")}
        >
          <ArrowLeft />
        </button>
        <button
          type="button"
          className="icon-button"
          disabled={!state?.forward}
          title={t("Forward")}
          aria-label={t("Forward")}
          onClick={() => send("forward")}
        >
          <ArrowRight />
        </button>
        <button
          type="button"
          className="icon-button"
          disabled={!url}
          title={reload}
          aria-label={reload}
          onClick={() => send(state?.loading ? "stop" : "reload")}
        >
          {state?.loading ? <X /> : <RotateCw />}
        </button>
        <input
          ref={address}
          spellCheck={false}
          aria-label={t("Enter URL")}
          placeholder={t("Enter URL")}
          value={draft ?? url}
          onBlur={() => {
            setDraft(undefined)
            setError("")
          }}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setDraft(e.target.value)
            setError("")
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(undefined)
              setError("")
              e.currentTarget.blur()
            }
          }}
        />
        <BrowserSessionMenu
          space={space}
          id={id}
          url={url}
          disabled={!url}
          onNotice={setNotice}
        />
        {share && (
          <button
            type="button"
            className="icon-button"
            disabled={!state || !!state.error || state.loading}
            title={t("Add to chat")}
            aria-label={t("Add to chat")}
            onClick={() => state && attach(state.page, "", false)}
          >
            <MessageSquarePlus />
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          disabled={!url}
          title={t("Open in default browser")}
          aria-label={t("Open in default browser")}
          onClick={() => send("external")}
        >
          <ExternalLink />
        </button>
      </form>
      {needsModel && (
        <div role="status" className="browser-session-notice">
          <span>
            {t(
              "Download the language pack in Settings to translate this page."
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              setNeedsModel(false)
              void window.eidosLite.openSettings("experimental")
            }}
          >
            {t("Settings")}
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t("Close")}
            onClick={() => setNeedsModel(false)}
          >
            <X />
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && (
        <div className="browser-session-notice" role="status">
          <div className="browser-session-notice-text">
            <span>{notice.message}</span>
            {notice.detail && <small>{notice.detail}</small>}
          </div>
          <button
            type="button"
            className="icon-button"
            title={t("Dismiss")}
            aria-label={t("Dismiss")}
            onClick={() => setNotice(null)}
          >
            <X />
          </button>
        </div>
      )}
      <div
        className="browser-surface"
        data-failed={!!state?.error}
        ref={surface}
      >
        {!url && <Globe />}
        {state?.error && (
          <p role="alert">
            {t("Page unavailable")} · {state.error}
          </p>
        )}
      </div>
    </section>
  )
}
