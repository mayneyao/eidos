import {
  useEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react"
import {
  X,
  Plus,
  Search,
  Database,
  Filter,
  FileSearch,
  FolderSearch,
} from "lucide-react"
import type { EidosLiteKeyboardShortcuts } from "../shared/keyboard-shortcuts"
import type { QuickOpenMode } from "./use-quick-open-search"
import {
  workspaceShortcutAriaKeyShortcuts,
  workspaceShortcutLabel,
} from "./workspace-shortcuts"
import { useEidosLiteI18n } from "./i18n"
import { navigateMenu, trackMenuPointer } from "./menu-navigation"
import type { ExplorerSort } from "./explorer-sort"
import { ExplorerSortMenu } from "./explorer-sort-menu"
import {
  ALL_EXPLORER_FILES,
  countExplorerFilterRules,
  type ExplorerFileFilter,
} from "./explorer-file-filter"

export function WorkspaceSearchActions({
  macos,
  keyboardShortcuts,
  disabled,
  onOpen,
}: {
  macos: boolean
  keyboardShortcuts: EidosLiteKeyboardShortcuts
  disabled: boolean
  onOpen(mode: QuickOpenMode): void
}) {
  const { t } = useEidosLiteI18n()
  const actions = [
    {
      mode: "text",
      command: "search-space-text",
      icon: FileSearch,
      label: t("Search file contents"),
      description: t(
        "Saved Markdown and text files only. Unsaved drafts and Eidos tables are not searched."
      ),
    },
    {
      mode: "name",
      command: "quick-open",
      icon: FolderSearch,
      label: t("Find by name or path"),
      description: t("Quick Open"),
    },
  ] as const
  return (
    <div
      className="workspace-search-actions"
      role="group"
      aria-label={t("Search")}
    >
      {actions.map(({ mode, command, icon: Icon, label, description }) => {
        const shortcut = workspaceShortcutLabel(
          command,
          macos,
          keyboardShortcuts
        )
        return (
          <button
            key={mode}
            type="button"
            disabled={disabled}
            aria-label={label}
            aria-description={description}
            aria-keyshortcuts={workspaceShortcutAriaKeyShortcuts(
              command,
              macos,
              keyboardShortcuts
            )}
            title={description}
            onClick={() => onOpen(mode)}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
            {shortcut !== "—" && <kbd>{shortcut}</kbd>}
          </button>
        )
      })}
    </div>
  )
}

export function WorkspaceHeading({
  name,
  path,
  searching,
  searchRef,
  shortcut,
  ariaShortcut,
  onSearch,
  onBack,
  query,
  onQueryChange,
  focusToken,
  actions,
  directory = null,
  onNavigateDirectory,
  navigationDisabled = false,
  sort,
  onSortChange,
  fileFilter = ALL_EXPLORER_FILES,
  onToggleFileFilter,
  fileFilterOpen = false,
  fileFilterRef,
  spaceSwitcher,
  onManageFiles,
  onRootContextMenu,
}: {
  onRootContextMenu?(x: number, y: number): void
  spaceSwitcher?: ReactNode
  onManageFiles?: () => void
  name: string
  path: string
  directory?: string | null
  onNavigateDirectory?: (path: string | null) => void
  navigationDisabled?: boolean
  sort?: ExplorerSort
  onSortChange?: (sort: ExplorerSort) => void
  fileFilter?: ExplorerFileFilter
  onToggleFileFilter?(): void
  fileFilterOpen?: boolean
  fileFilterRef?: RefObject<HTMLButtonElement>
  searching: boolean
  searchRef: RefObject<HTMLButtonElement>
  shortcut: string
  ariaShortcut?: string
  onSearch(): void
  onBack(): void
  query: string
  onQueryChange(query: string): void
  focusToken: number
  actions: {
    label: string
    icon: ReactNode
    disabled?: boolean
    shortcut?: string
    ariaShortcut?: string
    run(): void
  }[]
}) {
  const { t } = useEidosLiteI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!searching) return
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }, [searching, focusToken])
  useEffect(() => {
    if (!menuOpen) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target))
        setMenuOpen(false)
    }
    document.addEventListener("pointerdown", closeOutside, true)
    return () => document.removeEventListener("pointerdown", closeOutside, true)
  }, [menuOpen])
  useEffect(() => setMenuOpen(false), [searching])
  return (
    <div
      className="space-heading"
      tabIndex={-1}
      onContextMenu={
        onRootContextMenu
          ? (event) => {
              if (
                event.target instanceof HTMLElement &&
                event.target.closest("input, textarea, [contenteditable=true]")
              )
                return
              event.preventDefault()
              event.stopPropagation()
              setMenuOpen(false)
              const target =
                event.target instanceof Element
                  ? (event.target.closest<HTMLElement>("button") ??
                    event.currentTarget)
                  : event.currentTarget
              target.focus({ preventScroll: true })
              const bounds = target.getBoundingClientRect()
              const keyboardContext = event.clientX === 0 && event.clientY === 0
              onRootContextMenu(
                keyboardContext ? bounds.left : event.clientX,
                keyboardContext ? bounds.bottom : event.clientY
              )
            }
          : undefined
      }
      onKeyDown={(event) => {
        if (
          !onRootContextMenu ||
          (event.key !== "ContextMenu" &&
            !(event.key === "F10" && event.shiftKey)) ||
          (event.target instanceof HTMLElement &&
            event.target.closest("input, textarea, [contenteditable=true]"))
        )
          return
        event.preventDefault()
        event.stopPropagation()
        setMenuOpen(false)
        const bounds = (
          event.target instanceof Element ? event.target : event.currentTarget
        ).getBoundingClientRect()
        onRootContextMenu(bounds.left, bounds.bottom)
      }}
    >
      {searching ? (
        <div
          className="workspace-heading-search"
          role="search"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.stopPropagation()
              onBack()
            }
          }}
        >
          <div className="workspace-heading-search-field">
            <input
              ref={input}
              type="text"
              value={query}
              maxLength={512}
              aria-label={t("Filter tree by name")}
              placeholder={t("Filter tree by name")}
              onChange={(event) => onQueryChange(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onBack}
            aria-label={t("Close search")}
            title={`${t("Close search")} (Esc)`}
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <>
          {directory && onNavigateDirectory ? (
            <nav
              className="workspace-folder-path"
              aria-label={t("Folder path")}
            >
              {[name, ...directory.split("/")].map(
                (segment, index, segments) => (
                  <span key={index}>
                    {index > 0 && (
                      <span
                        className="workspace-folder-separator"
                        aria-hidden="true"
                      >
                        /
                      </span>
                    )}
                    <button
                      type="button"
                      title={
                        index === 0
                          ? path
                          : directory.split("/").slice(0, index).join("/")
                      }
                      disabled={navigationDisabled}
                      aria-current={
                        index === segments.length - 1 ? "location" : undefined
                      }
                      onClick={() =>
                        onNavigateDirectory(
                          index === 0
                            ? null
                            : directory.split("/").slice(0, index).join("/")
                        )
                      }
                    >
                      {segment}
                    </button>
                  </span>
                )
              )}
            </nav>
          ) : (
            (spaceSwitcher ?? <strong title={path}>{name}</strong>)
          )}
          <button
            ref={searchRef}
            type="button"
            className="icon-button"
            onClick={onSearch}
            aria-label={t("Filter tree by name")}
            aria-keyshortcuts={ariaShortcut}
            title={
              shortcut
                ? `${t("Filter tree by name")} (${shortcut})`
                : t("Search")
            }
          >
            <Search size={14} />
          </button>
          {sort && onSortChange && (
            <ExplorerSortMenu sort={sort} onChange={onSortChange} />
          )}
          {onToggleFileFilter && (
            <button
              ref={fileFilterRef}
              type="button"
              className="icon-button explorer-filter-button"
              aria-label={t("Filter files")}
              title={t("Filter files")}
              aria-expanded={fileFilterOpen}
              aria-pressed={countExplorerFilterRules(fileFilter) > 0}
              onClick={onToggleFileFilter}
            >
              <Filter size={14} />
              {countExplorerFilterRules(fileFilter) > 0 && (
                <span className="explorer-filter-count" aria-hidden="true">
                  {countExplorerFilterRules(fileFilter)}
                </span>
              )}
            </button>
          )}
          {onManageFiles ? (
            <button
              type="button"
              className="icon-button"
              disabled={navigationDisabled}
              onClick={onManageFiles}
              aria-label={t("Manage files")}
              title={t("Manage files")}
            >
              <Database size={14} />
            </button>
          ) : null}
          <div
            className="workspace-heading-menu"
            ref={menu}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget))
                setMenuOpen(false)
            }}
            onKeyDown={(event) => {
              if (menuOpen)
                navigateMenu(
                  event,
                  event.currentTarget.querySelector<HTMLElement>(
                    ".workspace-heading-menu-content"
                  )
                )
              if (event.key === "Escape" && menuOpen) {
                event.preventDefault()
                event.stopPropagation()
                setMenuOpen(false)
                trigger.current?.focus({ preventScroll: true })
              }
            }}
          >
            <button
              ref={trigger}
              type="button"
              className="icon-button"
              aria-label={t("Create")}
              title={t("Create")}
              aria-expanded={!!menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <Plus size={14} />
            </button>
            {menuOpen ? (
              <div
                data-lite-menu
                className="workspace-heading-menu-content"
                onPointerMove={trackMenuPointer}
                role="group"
                aria-label={t("Create")}
              >
                {actions.map((action) => (
                  <button
                    type="button"
                    key={action.label}
                    disabled={action.disabled}
                    aria-keyshortcuts={action.ariaShortcut}
                    aria-label={action.label}
                    data-shortcut-hint={
                      action.shortcut === "—" ? "" : action.shortcut
                    }
                    title={action.shortcut ? undefined : action.label}
                    onClick={() => {
                      setMenuOpen(false)
                      trigger.current?.focus({ preventScroll: true })
                      action.run()
                    }}
                  >
                    {action.icon}
                    {action.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
