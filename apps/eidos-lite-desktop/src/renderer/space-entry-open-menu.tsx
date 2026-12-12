import {
  ChevronRight,
  Code2,
  FileText,
  FolderOpen,
  PencilLine,
  Eye,
} from "lucide-react"
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"

import type {
  EidosLiteMarkdownEditingMode,
  SpaceTreeEntry,
} from "../shared/contracts"
import type { PluginEditorChoice } from "../shared/plugins"
import { useEidosLiteI18n } from "./i18n"
import { navigateMenu, trackMenuPointer } from "./menu-navigation"
import { isMarkdownTextFile } from "./text-editor-options"
import { PluginFileActions } from "./plugin-manager"

export function SpaceEntryOpenMenuItems({
  entry,
  editingModeShortcut,
  onOpen,
  pluginEditors,
  hasPluginEditors,
  disabled = false,
}: {
  entry: SpaceTreeEntry
  editingModeShortcut?: string
  onOpen(mode?: EidosLiteMarkdownEditingMode | "preview"): void
  pluginEditors?: ReactNode
  hasPluginEditors?: boolean
  disabled?: boolean
}) {
  const { t } = useEidosLiteI18n()
  const [openWithVisible, setOpenWithVisible] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const submenu = useRef<HTMLDivElement>(null)
  const focusOnOpen = useRef(false)
  const focusFirst = () => {
    submenu.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus()
  }
  useLayoutEffect(() => {
    const button = trigger.current
    const panel = submenu.current
    if (!openWithVisible || !button || !panel) return
    const parent = button.closest('[role="menu"]')
    const place = () => {
      const anchor = button.getBoundingClientRect()
      const { width, height } = panel.getBoundingClientRect()
      const right = anchor.right - 2
      const left = anchor.left - width + 2
      const x = right + width <= window.innerWidth - 8 ? right : left
      panel.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`
      panel.style.top = `${Math.max(8, Math.min(anchor.top - 5, window.innerHeight - height - 8))}px`
    }
    place()
    if (focusOnOpen.current) {
      focusOnOpen.current = false
      focusFirst()
    }
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place)
    observer?.observe(panel)
    if (parent) observer?.observe(parent)
    parent?.addEventListener("scroll", place)
    window.addEventListener("resize", place)
    return () => {
      observer?.disconnect()
      parent?.removeEventListener("scroll", place)
      window.removeEventListener("resize", place)
    }
  }, [openWithVisible, disabled])
  const html = /\.html?$/iu.test(entry.relativePath)

  if (entry.kind === "directory") return null

  const hasAnyPluginEditors = hasPluginEditors ?? Boolean(pluginEditors)
  const showOpenWith =
    isMarkdownTextFile(entry.relativePath) || html || hasAnyPluginEditors

  return (
    <>
      <button
        type="button"
        role="menuitem"
        disabled={disabled}
        onClick={() => onOpen()}
      >
        <FolderOpen aria-hidden="true" />
        {t("Open")}
      </button>
      {showOpenWith ? (
        <div
          className="space-context-menu-submenu-trigger"
          role="none"
          onPointerEnter={() => {
            if (!disabled) setOpenWithVisible(true)
          }}
          onPointerLeave={() => {
            if (!submenu.current?.contains(document.activeElement))
              setOpenWithVisible(false)
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setOpenWithVisible(false)
          }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={disabled}
            ref={trigger}
            aria-haspopup="menu"
            aria-expanded={openWithVisible}
            onClick={(event) => {
              if (!event.detail && openWithVisible) focusFirst()
              focusOnOpen.current = !event.detail && !openWithVisible
              setOpenWithVisible(true)
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault()
                event.stopPropagation()
                if (openWithVisible) focusFirst()
                else {
                  focusOnOpen.current = true
                  setOpenWithVisible(true)
                }
              }
            }}
          >
            <FileText aria-hidden="true" />
            {t("Open with")}
            {!html && editingModeShortcut && editingModeShortcut !== "—" ? (
              <kbd className="space-context-menu-shortcut" aria-hidden="true">
                {editingModeShortcut}
              </kbd>
            ) : null}
            <ChevronRight
              className="space-context-menu-submenu-chevron"
              aria-hidden="true"
            />
          </button>
          {openWithVisible && !disabled ? (
            <div
              ref={submenu}
              data-lite-menu
              className="space-context-menu-submenu"
              onPointerMove={trackMenuPointer}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft" || event.key === "Escape") {
                  event.preventDefault()
                  event.stopPropagation()
                  setOpenWithVisible(false)
                  trigger.current?.focus({ preventScroll: true })
                  return
                }
                navigateMenu(event)
              }}
              role="menu"
              aria-label={`${t("Open with")} ${entry.name}`}
            >
              {(isMarkdownTextFile(entry.relativePath) || html) && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => onOpen("source")}
                  >
                    <Code2 aria-hidden="true" />
                    {t("Source")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => onOpen(html ? "preview" : "wysiwyg")}
                  >
                    {html ? (
                      <Eye aria-hidden="true" />
                    ) : (
                      <PencilLine aria-hidden="true" />
                    )}
                    {t(html ? "Preview" : "Rich text")}
                  </button>
                </>
              )}
              {pluginEditors}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

export function SpaceEntryOpenActions({
  entry,
  selectedEditor,
  editingModeShortcut,
  onOpen,
  onSelectPluginEditor,
  disabled,
}: {
  entry: SpaceTreeEntry
  selectedEditor: string
  editingModeShortcut?: string
  onOpen(mode?: EidosLiteMarkdownEditingMode | "preview"): void
  onSelectPluginEditor(editor: string): void
  disabled?: boolean
}) {
  const [choices, setChoices] = useState<PluginEditorChoice[]>([])

  useEffect(() => {
    if (entry.kind === "directory" || !window.eidosLite?.pluginEditors) return
    let active = true
    const refresh = () => {
      void window.eidosLite
        .pluginEditors(entry.relativePath)
        .then((value) => {
          if (active) setChoices(value)
        })
        .catch(() => {})
    }
    refresh()
    const unsubscribe = window.eidosLite.onPluginEvent?.(({ event }) => {
      if (event.observation === "host.catalog") refresh()
    })
    window.addEventListener("eidos-plugins-changed", refresh)
    return () => {
      active = false
      unsubscribe?.()
      window.removeEventListener("eidos-plugins-changed", refresh)
    }
  }, [entry.kind, entry.relativePath])

  return (
    <SpaceEntryOpenMenuItems
      entry={entry}
      disabled={disabled}
      hasPluginEditors={choices.length > 0}
      pluginEditors={
        entry.kind !== "directory" && choices.length > 0 ? (
          <PluginFileActions
            relativePath={entry.relativePath}
            selected={selectedEditor}
            initialChoices={choices}
            onSelect={onSelectPluginEditor}
          />
        ) : undefined
      }
      editingModeShortcut={editingModeShortcut}
      onOpen={onOpen}
    />
  )
}
