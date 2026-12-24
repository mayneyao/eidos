import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  PanelRight,
  Puzzle,
  Maximize2,
  Minimize2,
  Plus,
  X,
  File,
  Folder,
  ChevronDown,
  ChevronRight,
  Search,
  Globe,
  Pin,
  PinOff,
  RotateCw,
  Copy,
  ExternalLink,
  MoreHorizontal,
  type LucideIcon,
} from "lucide-react"
import { createPortal } from "react-dom"
import {
  navigateMenu,
  trackMenuPointer,
  useContextMenuPosition,
} from "./menu-navigation"
import { useEidosLiteI18n } from "./i18n"
import { useQuickOpenSearch } from "./use-quick-open-search"
import type {
  EidosLiteMarkdownEditingMode,
  SpaceTreeEntry,
} from "../shared/contracts"
import { setSpacePathDragData } from "./space-path-drag"
import { findSpaceEntry } from "./space-entry-resolution"
import type { PluginResult } from "../shared/plugins"
import "./workspace-tabs.css"
import { ShortcutButton } from "./shortcut-hints"
import { browserUrl, type BrowserPage } from "../shared/sidebar-browser"

export type WorkspaceTab = {
  resultBinding?: PluginResult
  favicon?: string
  preview?: boolean
  pinned?: boolean
  url?: string
  target?:
    | { tableId: string; rowId: string | null; rowIds?: readonly string[] }
    | { quote: string; requestId: string }
  // Editor choice belongs to the tab, not its identity or the main history.
  editor?: EidosLiteMarkdownEditingMode | "preview" | { plugin: string }
  shared?: boolean
  opened?: number
  kind: string
  resource?: string
  title?: string
  entry?: string
}
export type TabDefinition = {
  activate?: () => void
  count?: number
  title: string
  icon: LucideIcon
  menu?: boolean
}
const keyOf = (tab: WorkspaceTab) => JSON.stringify([tab.kind, tab.resource])
type Layout = { tabs: WorkspaceTab[]; active: string; visible: boolean }
const empty: Layout = { tabs: [], active: "", visible: false }
export type DockPage = { key: string; title: string }
const pinKey = (space: string) => "eidos-lite:dock-pins:" + space
function restorePins(space?: string): Layout {
  if (!space) return empty
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(pinKey(space)) ?? "[]"
    )
    if (!Array.isArray(saved)) return empty
    const tabs: WorkspaceTab[] = []
    for (const item of saved) {
      if (!item || typeof item.resource !== "string" || !item.resource) continue
      const { kind, resource } = item
      if (kind !== "plugin" && kind !== "browser") continue
      const url = kind === "browser" ? browserUrl(item.url) : undefined
      if (kind === "browser" && !url) continue
      if (tabs.some((t) => t.kind === kind && t.resource === resource)) continue
      tabs.push({
        kind,
        resource,
        url,
        title: typeof item.title === "string" ? item.title : undefined,
        pinned: true,
        shared: true,
        opened: tabs.length + 1,
      })
    }
    return tabs.length
      ? { tabs, active: keyOf(tabs[0]), visible: false }
      : empty
  } catch {
    return empty
  }
}

function removeTab(l: Layout, tab: WorkspaceTab) {
  const index = l.tabs.findIndex((t) => keyOf(t) === keyOf(tab))
  if (index < 0) return l
  const tabs = l.tabs.filter((t) => keyOf(t) !== keyOf(tab))
  if (!tabs.length) return empty
  return {
    ...l,
    tabs,
    active:
      l.active === keyOf(tab)
        ? keyOf(tabs[Math.min(index, tabs.length - 1)])
        : l.active,
  }
}

export type TabContribution = { kinds: readonly string[]; scopePrefix?: string }
const noDisabledTabs: readonly TabContribution[] = []
export function useWorkspaceTabs(
  space: string | undefined,
  scope: string,
  unavailable: readonly TabContribution[] = noDisabledTabs
) {
  const [layouts, setLayouts] = useState(new Map<string, Layout>())
  const sequence = useRef(0)
  const [max, setMax] = useState(false)
  const [shared, setShared] = useState<Layout>(empty)
  const [hiddenPin, setHiddenPin] = useState<string>()
  const [owner, setOwner] = useState<string>()
  const [pages, setPages] = useState<DockPage[]>()
  const sharedRef = useRef(shared)
  useLayoutEffect(() => {
    sharedRef.current = shared
  }, [shared])
  useLayoutEffect(() => {
    const restored = restorePins(space)
    sequence.current = restored.tabs.length
    setOwner(space)
    setHiddenPin(undefined)
    setPages(undefined)
    setLayouts(new Map())
    setShared(restored)
  }, [space])
  const pins = JSON.stringify(
    shared.tabs
      .filter((t) => t.pinned)
      .sort((a, b) => (a.opened ?? 0) - (b.opened ?? 0))
      .map(({ kind, resource, title, url }) => ({ kind, resource, title, url }))
  )
  useEffect(() => {
    if (!space || owner !== space) return
    try {
      localStorage.setItem(pinKey(space), pins)
    } catch {
      /* storage may be unavailable */
    }
  }, [pins, space, owner])
  useLayoutEffect(() => {
    if (!pages || owner !== space) return
    function reconcile(layout: Layout) {
      let next = layout
      for (const tab of layout.tabs) {
        if (tab.kind !== "plugin") continue
        const page = pages?.find((p) => p.key === tab.resource)
        if (!page) next = removeTab(next, tab)
        else if (tab.title !== page.title)
          next = {
            ...next,
            tabs: next.tabs.map((t) =>
              t === tab ? { ...t, title: page.title } : t
            ),
          }
      }
      return next
    }
    setShared(reconcile)
    setLayouts(
      (all) => new Map([...all].map(([key, l]) => [key, reconcile(l)]))
    )
  }, [pages, space, owner])
  useLayoutEffect(() => setMax(false), [scope, space])
  useLayoutEffect(() => {
    if (!unavailable.length) return
    setLayouts((prev) => {
      const next = new Map<string, Layout>()
      for (const [key, layout] of prev) {
        if (
          unavailable.some(
            (feature) =>
              feature.scopePrefix && key.startsWith(feature.scopePrefix)
          )
        )
          continue
        const tabs = layout.tabs.filter(
          (tab) =>
            !unavailable.some((feature) => feature.kinds.includes(tab.kind))
        )
        if (tabs.length)
          next.set(key, {
            ...layout,
            tabs,
            active: tabs.some((tab) => keyOf(tab) === layout.active)
              ? layout.active
              : keyOf(tabs[0]),
          })
      }
      return next
    })
  }, [unavailable])
  const layout = layouts.get(scope) ?? empty
  const bindScope = useCallback((from: string, to: string) => {
    setLayouts((all) => {
      const draft = all.get(from)
      if (!draft) return all
      const next = new Map(all)
      next.delete(from)
      if (!next.has(to)) next.set(to, draft)
      return next
    })
  }, [])
  const update = useCallback(
    (fn: (l: Layout) => Layout) =>
      setLayouts((all) => new Map(all).set(scope, fn(all.get(scope) ?? empty))),
    [scope]
  )
  const open = useCallback(
    (tab: WorkspaceTab, destination?: string) => {
      setHiddenPin(undefined)
      const pin = sharedRef.current.tabs.find(
        (t) => t.pinned && keyOf(t) === keyOf(tab)
      )
      if (pin)
        tab = tab.resultBinding
          ? { ...pin, resultBinding: tab.resultBinding }
          : pin
      const opened = ++sequence.current
      const previewId =
        tab.kind === "browser" && tab.preview && !tab.resource
          ? crypto.randomUUID()
          : undefined
      function add(l: Layout) {
        if (previewId) {
          const reusable = l.tabs.find(
            (t) => t.kind === "browser" && t.preview && !t.pinned
          )
          const next = {
            ...tab,
            resource: reusable?.resource ?? previewId,
            opened: reusable?.opened ?? opened,
            entry: String(opened),
          }
          return {
            tabs: reusable
              ? l.tabs.map((t) => (t === reusable ? next : t))
              : [...l.tabs, next],
            active: keyOf(next),
            visible: true,
          }
        }
        const active = keyOf(tab)
        const tabs = l.tabs.some((t) => keyOf(t) === active)
          ? l.tabs.map((t) =>
              keyOf(t) === active
                ? tab.kind === "file" && !tab.editor
                  ? tab.target
                    ? { ...t, target: tab.target, editor: undefined }
                    : t
                  : { ...tab, opened: t.opened }
                : t
            )
          : [...l.tabs, { ...tab, opened }]
        return { tabs, active, visible: true }
      }
      if (tab.shared) setShared(add)
      else {
        setShared((prev) => (prev.visible ? { ...prev, visible: false } : prev))
        if (destination)
          setLayouts((all) =>
            new Map(all).set(destination, add(all.get(destination) ?? empty))
          )
        else update(add)
      }
    },
    [update]
  )
  // Shared Space tools and per-session tabs keep separate lifetimes, but
  // closing and navigation always follow the visible strip order.
  const tabs = [...layout.tabs, ...shared.tabs].sort(
    (a, b) => (a.opened ?? 0) - (b.opened ?? 0)
  )
  const foreground =
    shared.visible || !layout.tabs.length || hiddenPin === shared.active
      ? shared
      : layout
  const active = foreground.tabs.find((t) => keyOf(t) === foreground.active)
  function close(
    tab: WorkspaceTab,
    mode: "one" | "others" | "right" | "all" = "one"
  ) {
    const index = tabs.findIndex((t) => keyOf(t) === keyOf(tab))
    if (index < 0) return
    const keep = tabs.filter((_, i) =>
      mode === "one"
        ? i !== index
        : mode === "others"
          ? i === index
          : mode === "right"
            ? i <= index
            : false
    )
    const next =
      active && keep.includes(active)
        ? active
        : keep[Math.min(index, keep.length - 1)]
    function retain(l: Layout, global: boolean) {
      const remaining = l.tabs.filter((t) => keep.includes(t))
      if (!remaining.length) return empty
      const focused = !!next?.shared === global
      return {
        tabs: remaining,
        active:
          focused && next
            ? keyOf(next)
            : remaining.some((t) => keyOf(t) === l.active)
              ? l.active
              : keyOf(remaining[0]),
        visible: focused ? foreground.visible : !global && l.visible,
      }
    }
    setShared((l) => retain(l, true))
    update((l) => retain(l, false))
  }
  const hide = useCallback(() => {
    setMax(false)
    setHiddenPin(
      sharedRef.current.tabs.find(
        (tab) =>
          tab.pinned &&
          sharedRef.current.visible &&
          keyOf(tab) === sharedRef.current.active
      )
        ? sharedRef.current.active
        : undefined
    )
    setShared((l) => ({ ...l, visible: false }))
    update((l) => ({ ...l, visible: false }))
  }, [update])
  const entries = new Map<string, Set<string>>()
  const browsers = new Map<string, WorkspaceTab>()
  const pluginKeys = new Set<string>()
  const resultBindings = new Map<string, PluginResult>()
  for (const current of [...layouts.values(), shared]) {
    for (const tab of current.tabs) {
      if (tab.kind === "plugin" && tab.resource) {
        pluginKeys.add(tab.resource)
        if (tab.resultBinding)
          resultBindings.set(tab.resource, tab.resultBinding)
      }
      if (tab.kind === "browser" && tab.resource)
        browsers.set(tab.resource, tab)
      if (tab.entry) {
        const ids = entries.get(tab.kind) ?? new Set<string>()
        ids.add(tab.entry)
        entries.set(tab.kind, ids)
      }
    }
  }
  // Stable DOM order matters: moving a webview recreates its guest.
  const [recentPages, setRecentPages] = useState<string[]>([])
  const selectedPage = active?.kind === "browser" ? active.resource : undefined
  const recent = recentPages.filter(
    (id) => browsers.has(id) && id !== selectedPage
  )
  if (selectedPage) recent.push(selectedPage)
  const cached = recent.slice(-6)
  const retained = cached.join(",")
  useLayoutEffect(() => {
    if (retained !== recentPages.join(",")) setRecentPages(cached)
  }, [retained])
  const hadBrowser = useRef(false)
  useLayoutEffect(() => {
    if (space && (retained || hadBrowser.current))
      void window.eidosLite
        .browserCommand({
          action: "retain",
          space,
          ids: retained ? retained.split(",") : [],
        })
        .catch(() => {})
    hadBrowser.current = !!retained
  }, [space, retained])
  useEffect(() => {
    if (!retained || !window.eidosLite.onBrowserEvent) return
    return window.eidosLite.onBrowserEvent((event) => {
      if (event.type !== "favicon") return
      setShared((l) =>
        l.tabs.some(
          (t) =>
            t.kind === "browser" &&
            t.resource === event.id &&
            t.favicon !== event.icon
        )
          ? {
              ...l,
              tabs: l.tabs.map((t) =>
                t.kind === "browser" && t.resource === event.id
                  ? { ...t, favicon: event.icon }
                  : t
              ),
            }
          : l
      )
      setLayouts((all) => {
        const next = new Map(all)
        for (const [key, l] of all) {
          const match = l.tabs.find(
            (tab) => tab.kind === "browser" && tab.resource === event.id
          )
          if (match && match.favicon !== event.icon)
            next.set(key, {
              ...l,
              tabs: l.tabs.map((tab) =>
                tab === match ? { ...tab, favicon: event.icon } : tab
              ),
            })
        }
        return next
      })
    })
  }, [retained])
  const updateBrowser = useCallback(
    (id: string, page: BrowserPage) => {
      const change = sharedRef.current.tabs.some(
        (t) => t.kind === "browser" && t.resource === id
      )
        ? setShared
        : update
      change((l) => ({
        ...l,
        tabs: l.tabs.map((tab) =>
          tab.kind === "browser" && tab.resource === id
            ? {
                ...tab,
                url: page.url,
                title: page.title || new URL(page.url).host,
              }
            : tab
        ),
      }))
    },
    [update]
  )
  const detachEntry = useCallback((kind: string, id: string) => {
    setLayouts((all) => {
      const next = new Map(all)
      for (const [key, current] of all) {
        const tab = current.tabs.find((t) => t.kind === kind && t.entry === id)
        if (tab) next.set(key, removeTab(current, tab))
      }
      return next
    })
  }, [])
  const sharedActive = shared.tabs.find((tab) => keyOf(tab) === shared.active)
  useEffect(() => {
    if (!active) setMax(false)
  }, [active])
  return {
    browserPages: cached
      .map((id) => browsers.get(id)!)
      .sort((a, b) => (a.opened ?? 0) - (b.opened ?? 0)),
    space,
    tabs,
    pages,
    setPages,
    pluginResult: (key: string) => {
      const tab = tabs.find((t) => t.kind === "plugin" && t.resource === key)
      return tab ? tab.resultBinding : resultBindings.get(key)
    },
    pluginPages:
      owner === space
        ? (pages ?? [])
            .filter((page) => pluginKeys.has(page.key))
            .sort((a, b) => a.key.localeCompare(b.key))
        : [],
    togglePin(target: WorkspaceTab) {
      const pin = !target.pinned
      const focused = target === active
      const moved = {
        ...target,
        pinned: pin,
        shared: pin,
        preview: target.kind === "browser",
      }
      function attach(l: Layout) {
        const others =
          !pin && moved.preview
            ? l.tabs.map((t) =>
                t.kind === "browser" && t.preview ? { ...t, preview: false } : t
              )
            : l.tabs
        return {
          tabs: [...others, moved],
          active: focused || !l.tabs.length ? keyOf(moved) : l.active,
          visible: focused ? foreground.visible : l.visible,
        }
      }
      setShared((l) =>
        pin
          ? attach(l)
          : { ...removeTab(l, target), ...(focused && { visible: false }) }
      )
      if (pin)
        setLayouts(
          (all) =>
            new Map([...all].map(([key, l]) => [key, removeTab(l, target)]))
        )
      else update(attach)
    },
    updateBrowser,
    keepSideChatInFiles() {
      setMax(false)
      if (scope === "files" || active?.kind !== "side-chat") return
      // Each scope has one side chat. Swap them without disposing either worker.
      setLayouts((all) => {
        const source = all.get(scope)
        if (!source || !source.tabs.includes(active)) return all
        const files = all.get("files") ?? empty
        const previous = files.tabs.find((tab) => tab.kind === "side-chat")
        return new Map(all)
          .set(
            scope,
            previous
              ? {
                  ...source,
                  tabs: source.tabs.map((tab) =>
                    tab === active ? previous : tab
                  ),
                }
              : removeTab(source, active)
          )
          .set("files", {
            tabs: [...removeTab(files, active).tabs, active],
            active: keyOf(active),
            visible: true,
          })
      })
    },
    bindScope,
    entries,
    detachEntry,
    sharedActive: sharedActive?.pinned ? undefined : sharedActive,
    active,
    visible: foreground.visible,
    open,
    close,
    hide,
    max,
    setMax,
  }
}
export type WorkspaceDock = ReturnType<typeof useWorkspaceTabs>

export function TabActions({
  dock,
  tab,
  dismiss,
}: {
  dock: WorkspaceDock
  tab: WorkspaceTab
  dismiss: () => void
}) {
  const { t } = useEidosLiteI18n()
  const index = dock.tabs.findIndex((item) => keyOf(item) === keyOf(tab))
  if (index < 0) return null
  tab = dock.tabs[index]
  const url = tab.kind === "browser" ? browserUrl(tab.url) : undefined
  const options = [
    ["one", t("Close"), false],
    ["others", t("Close other tabs"), dock.tabs.length < 2],
    ["right", t("Close tabs to the right"), index === dock.tabs.length - 1],
    ["all", t("Close all tabs"), false],
  ] as const
  return (
    <>
      {(tab.kind === "browser" || tab.kind === "plugin") && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              dismiss()
              dock.togglePin(tab)
            }}
          >
            {tab.pinned ? <PinOff /> : <Pin />}
            {t(tab.pinned ? "Unpin tab" : "Pin tab")}
          </button>
          {url && (
            <>
              {dock.browserPages.includes(tab) && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    dismiss()
                    if (tab.resource && dock.space)
                      void window.eidosLite
                        .browserCommand({
                          action: "reload",
                          space: dock.space,
                          id: tab.resource,
                        })
                        .catch(() => {})
                  }}
                >
                  <RotateCw />
                  {t("Reload")}
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  dismiss()
                  void window.eidosLite.writeClipboardText(url)
                }}
              >
                <Copy />
                {t("Copy link")}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  dismiss()
                  void window.eidosLite.openExternalUrl(url)
                }}
              >
                <ExternalLink />
                {t("Open in default browser")}
              </button>
            </>
          )}
          <div className="space-context-menu-separator" role="separator" />
        </>
      )}
      {options.map(([mode, label, disabled]) => (
        <button
          key={mode}
          type="button"
          role="menuitem"
          disabled={disabled}
          onClick={() => {
            dismiss()
            dock.close(tab, mode)
          }}
        >
          {mode === "one" ? <X /> : <span style={{ width: 16 }} />}
          {label}
          {mode === "one" && tab === dock.active && (
            <kbd>{/Mac/.test(navigator.platform) ? "⌘W" : "Ctrl+W"}</kbd>
          )}
        </button>
      ))}
    </>
  )
}

function SiteIcon({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  return failed ? (
    <Globe />
  ) : (
    <img
      src={src}
      width={16}
      height={16}
      draggable={false}
      alt=""
      onError={() => setFailed(true)}
    />
  )
}

export function WorkspaceTabs({
  hidden = false,
  dock,
  fileToolbarRef,
  onFileContextMenu,
  navigation,
  definitions,
  select,
  children,
}: {
  hidden?: boolean
  dock: WorkspaceDock
  fileToolbarRef?: (node: HTMLDivElement | null) => void
  onFileContextMenu?: (path: string, x: number, y: number) => void
  navigation?: ReactNode
  definitions: Record<string, TabDefinition>
  select: (tab: WorkspaceTab) => void
  children: ReactNode
}) {
  const { t } = useEidosLiteI18n()
  const strip = useRef<HTMLDivElement>(null)
  const [target, setTarget] = useState<{
    tab: WorkspaceTab
    x: number
    y: number
    trigger: HTMLElement
  }>()
  const menu = useRef<HTMLDivElement>(null)
  useContextMenuPosition(menu, target ?? null)
  useLayoutEffect(() => {
    if (!target) return
    menu.current?.querySelector("button")?.focus({ preventScroll: true })
    const close = () => setTarget(undefined)
    const off = window.eidosLite.onHtmlPreviewPointerDown?.(close)
    const outside = (e: Event) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target)) close()
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside)
    window.addEventListener("blur", close)
    return () => {
      off?.()
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside)
      window.removeEventListener("blur", close)
    }
  }, [target])
  const active = dock.active
  useLayoutEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>("[aria-selected=true]")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
  }, [active])
  function choose(tab: WorkspaceTab) {
    select(tab)
  }
  const expand = dock.max ? t("Restore panel") : t("Maximize panel")
  return (
    <section
      hidden={hidden}
      className="workspace-tabs"
      aria-label={t("Workspace tabs")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && active?.kind === "new") {
          dock.close(active)
          e.stopPropagation()
        } else if (e.key === "Escape" && dock.max) {
          dock.setMax(false)
          e.stopPropagation()
        }
      }}
    >
      <header>
        {navigation}
        <div
          role="tablist"
          ref={strip}
          onKeyDown={(e) => {
            const tabs = dock.tabs.filter((tab) => definitions[tab.kind])
            const i = tabs.indexOf(active!)
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
            e.preventDefault()
            const index =
              (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) %
              tabs.length
            choose(tabs[index])
            strip.current
              ?.querySelectorAll<HTMLElement>("[role=tab]")
              [index]?.focus()
          }}
        >
          {dock.tabs.map((tab) => {
            const def = definitions[tab.kind]
            if (!def) return null
            const label = tab.title || def.title
            const file =
              tab === active && tab.kind === "file" ? tab.resource : undefined
            function showMenu(trigger: HTMLElement, x: number, y: number) {
              if (file && onFileContextMenu) onFileContextMenu(file, x, y)
              else setTarget({ tab, x, y, trigger })
            }
            return (
              <div
                key={keyOf(tab)}
                className="workspace-tab"
                data-selected={tab === active}
              >
                <button
                  role="tab"
                  aria-selected={tab === active}
                  tabIndex={tab === active ? 0 : -1}
                  title={
                    tab.kind === "browser"
                      ? tab.url || label
                      : tab.resource || label
                  }
                  onContextMenu={(e) => {
                    e.preventDefault()
                    showMenu(e.currentTarget, e.clientX, e.clientY)
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) dock.close(tab)
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === "ContextMenu" ||
                      (e.shiftKey && e.key === "F10")
                    ) {
                      e.preventDefault()
                      const rect = e.currentTarget.getBoundingClientRect()
                      showMenu(e.currentTarget, rect.left, rect.bottom)
                    }
                  }}
                  onClick={() => choose(tab)}
                >
                  {tab.kind === "browser" && tab.favicon ? (
                    <SiteIcon key={tab.favicon} src={tab.favicon} />
                  ) : tab.pinned ? (
                    <Pin aria-label={t("Unpin tab")} />
                  ) : (
                    <def.icon />
                  )}
                  <span>{label}</span>
                  {tab.pinned && tab.favicon && (
                    <Pin aria-label={t("Unpin tab")} />
                  )}
                  {!!def.count && (
                    <small>{def.count > 99 ? "99+" : def.count}</small>
                  )}
                </button>
                <button
                  aria-label={t("Close") + " " + label}
                  onClick={() => dock.close(tab)}
                >
                  <X size={14} />
                </button>
              </div>
            )
          })}
        </div>
        {active?.kind !== "new" && (
          <ShortcutButton
            command="new-workspace-tab"
            aria-label={t("Add tab")}
            onClick={() => choose({ kind: "new" })}
          >
            <Plus />
          </ShortcutButton>
        )}
        {(active?.kind === "file" || active?.kind === "side-chat") && (
          <div className="workspace-file-actions" ref={fileToolbarRef} />
        )}
        <div className="file-titlebar-actions">
          <button
            className="icon-button"
            title={expand}
            aria-label={expand}
            onClick={() => dock.setMax(!dock.max)}
          >
            {dock.max ? <Minimize2 /> : <Maximize2 />}
          </button>
          <ShortcutButton
            command="toggle-right-sidebar"
            className="icon-button"
            aria-label={t("Hide panel")}
            onClick={dock.hide}
          >
            <PanelRight />
          </ShortcutButton>
        </div>
      </header>
      <div role="tabpanel">
        {!hidden && active?.kind === "new" && (
          <WorkspaceLauncher
            pages={dock.pages}
            definitions={definitions}
            open={(tab) => {
              dock.close(active)
              select(tab)
            }}
          />
        )}
        {children}
      </div>
      {!hidden &&
        target &&
        createPortal(
          <div
            ref={menu}
            data-lite-menu
            role="menu"
            className="space-context-menu"
            style={{ left: target.x, top: target.y }}
            onPointerMove={trackMenuPointer}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation()
                setTarget(undefined)
                target.trigger.focus()
              } else navigateMenu(e)
            }}
          >
            <TabActions
              dock={dock}
              tab={target.tab}
              dismiss={() => setTarget(undefined)}
            />
          </div>,
          document.body
        )}
    </section>
  )
}
function WorkspaceLauncher({
  pages,
  definitions,
  open,
}: {
  pages?: DockPage[]
  definitions: Record<string, TabDefinition>
  open: (tab: WorkspaceTab) => void
}) {
  const { t } = useEidosLiteI18n()
  const [query, setQuery] = useState("")
  const [more, setMore] = useState(false)
  const [composing, setComposing] = useState(false)
  // A common Space filename must never leave the device on a quick Enter.
  const fileName =
    /^[^/]+\.(?:eidos|md|markdown|html?|json|csv|pdf|png|jpe?g|webp|gif|txt|js|tsx?|css|xlsx?|docx?|zip|sql|sqlite|db|svg|mp[34]|mov)$/i.test(
      query.trim()
    )
  const url = definitions.browser && !fileName && browserUrl(query, true)
  const explicit = !!url && /^https?:\/\//i.test(query.trim())
  const [cursor, setCursor] = useState(0)
  const search = useQuickOpenSearch(
    explicit ? "" : query.trim(),
    "name",
    {},
    composing,
    0,
    false
  )
  const results = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    input.current?.focus()
  }, [])
  useLayoutEffect(() => {
    results.current?.children[cursor]?.scrollIntoView?.({ block: "nearest" })
  }, [cursor, search.paths.length])
  const kinds = Object.keys(definitions).filter(
    (k) => definitions[k].menu !== false
  )
  const terminal = kinds.indexOf("terminal")
  if (terminal > 3) kinds.splice(3, 0, ...kinds.splice(terminal, 1))
  const label = definitions.browser
    ? t("Search files or enter a URL")
    : t("Search files by name")
  const paths = explicit ? [] : search.paths
  const count = paths.length + Number(!!url)
  const webIndex = explicit || !paths.length ? 0 : paths.length
  function preview(index: number) {
    if (url && index === webIndex) return open({ kind: "browser", url })
    const hit = paths[index]
    if (hit) open({ kind: "file", resource: hit.relativePath, title: hit.name })
  }
  return (
    <div className="workspace-launcher">
      <div>
        <label>
          <Search />
          <input
            ref={input}
            aria-label={label}
            placeholder={label}
            value={query}
            spellCheck={false}
            role="combobox"
            aria-expanded={!!query.trim()}
            aria-controls="workspace-results"
            aria-activedescendant={
              cursor < count ? "workspace-hit-" + cursor : undefined
            }
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onChange={(e) => {
              setQuery(e.target.value)
              setCursor(0)
            }}
            onKeyDown={(e) => {
              if (composing || e.nativeEvent.isComposing) {
                e.stopPropagation()
                return
              }
              if (e.key === "Escape" && query) {
                setQuery("")
                setCursor(0)
                e.stopPropagation()
              }
              if (!count) return
              if (e.key === "Enter") {
                e.preventDefault()
                preview(cursor)
              }
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault()
                const n = count
                setCursor((i) => (i + n + (e.key === "ArrowDown" ? 1 : -1)) % n)
              }
            }}
          />
        </label>
        {query.trim() ? (
          <>
            <div
              role="listbox"
              id="workspace-results"
              ref={results}
              aria-label={label}
            >
              {paths.map((hit, i) => (
                <button
                  key={hit.relativePath}
                  role="option"
                  id={"workspace-hit-" + i}
                  aria-selected={cursor === i}
                  title={hit.relativePath}
                  onClick={() => preview(i)}
                >
                  <File />
                  <span>
                    {hit.name}
                    <small>{hit.relativePath}</small>
                  </span>
                </button>
              ))}
              {url && (
                <button
                  role="option"
                  id={"workspace-hit-" + webIndex}
                  aria-selected={cursor === webIndex}
                  onClick={() => preview(webIndex)}
                >
                  <Globe />
                  <span>{url}</span>
                </button>
              )}
            </div>
            {!count && !composing && (
              <p role="status">
                {search.error ||
                  (search.loading
                    ? search.showProgress && t("Loading…")
                    : t("No files"))}
              </p>
            )}
          </>
        ) : (
          <>
            <div className="workspace-launch-heading">
              {t("Open")}
              {kinds.length > 4 && (
                <button
                  aria-label={t("More actions")}
                  title={t("More actions")}
                  aria-expanded={more}
                  onClick={() => setMore(!more)}
                >
                  <MoreHorizontal />
                </button>
              )}
            </div>
            <div className="workspace-launch-actions">
              {kinds.slice(0, more ? undefined : 4).map((kind) => {
                const { icon: Icon, title, count } = definitions[kind]
                return (
                  <button
                    key={kind}
                    data-launch={kind}
                    onClick={() => open({ kind })}
                  >
                    <Icon />
                    <span>{title}</span>
                    {!!count && <small>{count > 99 ? "99+" : count}</small>}
                  </button>
                )
              })}
            </div>
            {!!pages?.length && (
              <>
                <div className="workspace-launch-heading">{t("Plugins")}</div>
                <div className="workspace-launch-actions">
                  {pages.map(({ key, title }) => (
                    <button
                      key={key}
                      title={title}
                      onClick={() =>
                        open({ kind: "plugin", resource: key, title })
                      }
                    >
                      <Puzzle />
                      <span>{title}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
export function WorkspaceFiles({
  folder,
  spaceId,
  entries,
  open,
  load,
}: {
  folder?: string
  spaceId?: string
  entries: SpaceTreeEntry[]
  open: (path: string) => void
  load: (path: string) => Promise<void>
}) {
  const [expanded, setExpanded] = useState(new Set<string>())
  const [error, setError] = useState("")
  const { t } = useEidosLiteI18n()
  const root = folder ? findSpaceEntry(entries, folder) : null
  const reload = useRef(load)
  reload.current = load
  useEffect(() => {
    if (!folder || root?.childrenLoaded) return
    let active = true
    void reload.current(folder).catch((e) => {
      if (active) setError(String(e))
    })
    return () => {
      active = false
    }
  }, [folder, root?.childrenLoaded])
  function tree(rows: SpaceTreeEntry[], depth: number): ReactNode {
    return rows.map((entry) => {
      const path = entry.relativePath,
        folder = entry.kind === "directory",
        show = expanded.has(path)
      return (
        <div key={path}>
          <button
            style={{ paddingLeft: 8 + depth * 14 + (folder ? 0 : 21) }}
            title={path}
            draggable={!!spaceId}
            onDragStart={(e) =>
              setSpacePathDragData(e.dataTransfer, path, [path], spaceId)
            }
            onClick={() => {
              if (!folder) return open(path)
              setExpanded((prev) => {
                const next = new Set(prev)
                if (show) next.delete(path)
                else next.add(path)
                return next
              })
              setError("")
              if (!show && !entry.childrenLoaded)
                void load(path).catch((e) => setError(String(e)))
            }}
          >
            {folder ? (
              <>
                {show ? <ChevronDown /> : <ChevronRight />}
                <Folder />
              </>
            ) : (
              <File />
            )}
            <span>{entry.name}</span>
          </button>
          {show && tree(entry.children ?? [], depth + 1)}
        </div>
      )
    })
  }
  return (
    <div className="workspace-list">
      {error && <p role="alert">{error}</p>}
      {folder ? (
        <>
          <h4>{folder}</h4>
          {root?.children?.length
            ? tree(root.children, 0)
            : root?.childrenLoaded
              ? t("No files")
              : null}
        </>
      ) : entries.length ? (
        tree(entries, 0)
      ) : (
        t("No files")
      )}
    </div>
  )
}
