import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  Database,
  FileText,
  Folder,
  Search,
  Table2,
  X,
  MessagesSquare,
} from "lucide-react"
import {
  useChatMatches,
  useChatHistory,
  readSessionGroups,
  type Chats,
  type ChatMatch,
} from "./agent/search"

import type { SpacePathSearchHit, SpaceTreeEntry } from "../shared/contracts"
import type { TextSearchHit, TextSearchOptions } from "../shared/text-search"
import type { RecentFileEntry } from "./recent-files"
import { useEidosLiteI18n } from "./i18n"
import { SearchHighlight } from "./search-highlight"
import { useQuickOpenSearch, type QuickOpenMode } from "./use-quick-open-search"
export type { QuickOpenMode } from "./use-quick-open-search"

export type QuickOpenSelection = Pick<
  SpaceTreeEntry,
  "kind" | "name" | "relativePath"
>
export interface QuickOpenTableSource {
  relativePath: string
  tables: { tableId: string; name: string }[]
}
interface QuickOpenItem {
  chatId?: string
  match?: ChatMatch
  badge?: "Archived" | "Pinned"
  relativePath: string
  name: string
  kind: SpacePathSearchHit["kind"]
  tableId?: string
  hit?: TextSearchHit
}
export function quickOpenItemToSelection(
  item: QuickOpenItem
): QuickOpenSelection {
  return { kind: item.kind, name: item.name, relativePath: item.relativePath }
}
export function filterQuickOpenTables(
  tables: QuickOpenTableSource["tables"],
  query: string
): QuickOpenTableSource["tables"] {
  const needle = query.trim().toLowerCase()
  if (!needle) return tables
  return tables.filter((table) => matchesName(table.name, needle))
}
function matchesName(title: string, needle: string) {
  const name = title.toLowerCase()
  let cursor = 0
  for (const character of needle) {
    const index = name.indexOf(character, cursor)
    if (index === -1) return false
    cursor = index + 1
  }
  return true
}

function chatKey(item: QuickOpenItem) {
  return item.chatId
    ? JSON.stringify([item.chatId, item.match?.entryId])
    : undefined
}
export function QuickOpen({
  chats,
  recentFiles,
  activeTableSource,
  mode: requestedMode,
  initialQuery = "",
  onModeChange,
  onOpen,
  onOpenTable,
  onOpenText,
  onClose,
}: {
  chats?: Chats
  recentFiles: RecentFileEntry[]
  activeTableSource?: QuickOpenTableSource | null
  mode?: QuickOpenMode
  initialQuery?: string
  onModeChange?(mode: QuickOpenMode): void
  onOpen(selection: QuickOpenSelection): void
  onOpenTable?(tableId: string): void
  onOpenText?(hit: TextSearchHit, signal?: AbortSignal): Promise<void>
  onClose(): void
}) {
  const { t } = useEidosLiteI18n()
  const [localMode, setLocalMode] = useState<QuickOpenMode>("name")
  const requested = requestedMode ?? localMode
  const mode = requested === "chats" && !chats ? "name" : requested
  const [query, setQuery] = useState(initialQuery)
  const [options, setOptions] = useState<TextSearchOptions>({})
  const [composing, setComposing] = useState(false)
  const composingRef = useRef(false)
  const [generation, setGeneration] = useState(0)
  const chat = useChatHistory(mode === "text" ? undefined : chats, generation)
  const [selection, setSelection] = useState<number | string>(0)
  const [opening, setOpening] = useState(false)
  const openingRef = useRef(false)
  const openingControllerRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(false)
  const [openError, setOpenError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const revealSelectionRef = useRef(true)
  const trimmedQuery = mode === "text" ? query : query.trim()
  const chatQuery =
    mode !== "text" && chats && !composing
      ? trimmedQuery.replace(/\s+/gu, " ")
      : ""
  const result = useChatMatches(chats?.spaceId, chatQuery, generation)
  const chatLoading = !!chatQuery && !result
  let invalidRegex = false
  if (mode === "text" && options.regex && trimmedQuery) {
    try {
      new RegExp(trimmedQuery, options.caseSensitive ? "gu" : "giu")
    } catch {
      invalidRegex = true
    }
  }
  const search = useQuickOpenSearch(
    invalidRegex ? "" : trimmedQuery,
    mode,
    options,
    composing,
    generation
  )
  const error =
    openError ??
    (invalidRegex
      ? t("Invalid regular expression.")
      : mode === "chats" && (chat.failed || result?.failed)
        ? t("Could not load chats")
        : search.error)
  const tableItems = useMemo<QuickOpenItem[]>(
    () =>
      mode === "name"
        ? filterQuickOpenTables(activeTableSource?.tables ?? [], query).map(
            (table) => ({
              relativePath: activeTableSource?.relativePath ?? "",
              name: table.name,
              kind: "eidos",
              tableId: table.tableId,
            })
          )
        : [],
    [activeTableSource, query, mode]
  )
  const chatItems = useMemo<QuickOpenItem[]>(() => {
    if (!chats || mode === "text" || composing || !(chat.history || result))
      return []
    const { pinned, archived } = readSessionGroups(chats.spaceId)
    const needle = trimmedQuery.toLowerCase()
    const results: QuickOpenItem[] = []
    const history = chat.history ?? result?.history ?? []
    const badgeFor = (id: string): QuickOpenItem["badge"] =>
      archived.includes(id)
        ? "Archived"
        : pinned.includes(id)
          ? "Pinned"
          : undefined
    for (const row of history) {
      if (!matchesName(row.title, needle)) continue
      const badge = badgeFor(row.id)
      if (!needle && mode === "name" && badge === "Archived") continue
      results.push({
        chatId: row.id,
        name: row.title,
        relativePath: "",
        kind: "file",
        badge,
      })
    }
    const titles = new Map(history.map((row) => [row.id, row.title]))
    const messages: QuickOpenItem[] = []
    for (const match of result?.matches ?? []) {
      const name = titles.get(match.sessionId)
      if (name === undefined) continue
      messages.push({
        chatId: match.sessionId,
        match,
        name,
        relativePath: "",
        kind: "file",
        badge: badgeFor(match.sessionId),
      })
    }
    return [
      ...results.slice(0, mode === "chats" ? 50 : needle ? 10 : 5),
      ...messages.slice(0, mode === "chats" ? 50 : 10),
    ]
  }, [chats?.spaceId, chat.history, mode, composing, trimmedQuery, result])
  const files = trimmedQuery ? search.paths : recentFiles
  const items: QuickOpenItem[] =
    mode === "text"
      ? (search.progress?.hits ?? []).map((hit) => ({
          relativePath: hit.relativePath,
          name: hit.relativePath.split("/").at(-1)!,
          kind: "file",
          hit,
        }))
      : mode === "chats"
        ? chatItems
        : [...tableItems, ...files, ...chatItems]
  // A late path search inserts files before the chat the user chose.
  const selectedIndex =
    typeof selection === "string"
      ? items.findIndex((item) => chatKey(item) === selection)
      : selection
  const selectedItem = items[selectedIndex]
  const selectItem = (index: number) =>
    setSelection(items[index] ? (chatKey(items[index]) ?? index) : index)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const previousFocus = document.activeElement
    mountedRef.current = true
    // The modal top layer prevents background editors from reclaiming focus.
    dialog.showModal()
    inputRef.current?.focus({ preventScroll: true })
    return () => {
      mountedRef.current = false
      openingControllerRef.current?.abort()
      dialog.close()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true })
    }
  }, [])
  useLayoutEffect(() => {
    if (!revealSelectionRef.current) return
    dialogRef.current
      ?.querySelector<HTMLElement>('[data-selected="true"]')
      ?.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      })
  }, [
    selectedIndex,
    selectedItem?.relativePath,
    selectedItem?.tableId,
    selectedItem?.chatId,
    selectedItem?.match?.entryId,
    selectedItem?.hit?.start,
  ])
  useLayoutEffect(() => {
    setSelection(0)
    setOpenError(null)
    revealSelectionRef.current = true
    inputRef.current?.focus({ preventScroll: true })
  }, [mode, trimmedQuery, options, generation])
  useEffect(() => {
    if (selectedIndex < 0 || selectedIndex >= items.length) setSelection(0)
  }, [items.length, selectedIndex])
  const pick = (item: QuickOpenItem | undefined) => {
    if (!item || openingRef.current || composingRef.current) return
    if (item.chatId)
      return item.match
        ? chats?.open(item.chatId, item.match.entryId)
        : chats?.open(item.chatId)
    if (item.hit && onOpenText) {
      openingRef.current = true
      setOpening(true)
      setOpenError(null)
      const controller = new AbortController()
      openingControllerRef.current = controller
      void onOpenText(item.hit, controller.signal)
        .then(() => {
          if (mountedRef.current) onClose()
        })
        .catch((cause: unknown) => {
          if (mountedRef.current)
            setOpenError(cause instanceof Error ? cause.message : String(cause))
        })
        .finally(() => {
          openingRef.current = false
          if (mountedRef.current) setOpening(false)
        })
    } else if (item.tableId) onOpenTable?.(item.tableId)
    else onOpen(quickOpenItemToSelection(item))
  }
  const changeMode = (next: QuickOpenMode) => {
    setLocalMode(next)
    onModeChange?.(next)
    inputRef.current?.focus({ preventScroll: true })
  }
  const placeholder =
    mode === "chats"
      ? t("Search sessions")
      : mode === "name"
        ? chats
          ? t("Search files and chats")
          : t("Search files by name")
        : t("Search saved text")
  return (
    <dialog
      ref={dialogRef}
      className="quick-open-backdrop"
      aria-label={t("Quick Open")}
      onCancel={(event) => {
        event.preventDefault()
        if (!composingRef.current) onClose()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="quick-open-panel quick-open-search-panel">
        <div
          className="quick-open-input-row"
          data-loading={
            (search.loading && search.showProgress) || opening || undefined
          }
          aria-busy={search.loading || opening || chatLoading}
        >
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            maxLength={512}
            disabled={opening}
            placeholder={placeholder}
            aria-label={placeholder}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-busy={search.loading || opening || chatLoading}
            aria-controls="quick-open-results"
            aria-activedescendant={
              selectedItem ? `quick-open-item-${selectedIndex}` : undefined
            }
            onChange={(event) => {
              revealSelectionRef.current = true
              setSelection(0)
              setQuery(event.target.value)
            }}
            onCompositionStart={() => {
              composingRef.current = true
              setComposing(true)
            }}
            onCompositionEnd={() => {
              composingRef.current = false
              setComposing(false)
            }}
            onKeyDown={(event) => {
              if (
                event.nativeEvent.isComposing ||
                composingRef.current ||
                event.keyCode === 229
              )
                return
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                revealSelectionRef.current = true
                const delta = event.key === "ArrowDown" ? 1 : -1
                selectItem(
                  items.length
                    ? (selectedIndex + delta + items.length) % items.length
                    : 0
                )
              } else if (event.key === "Enter") {
                event.preventDefault()
                pick(selectedItem)
              } else if (event.key === "Escape") {
                event.preventDefault()
                event.stopPropagation()
                onClose()
              }
            }}
          />
          {mode === "text" ? (
            <div className="workspace-search-modes">
              {(
                [
                  ["caseSensitive", "Aa", "Match case"],
                  ["wholeWord", "ab", "Match whole word"],
                  ["regex", ".*", "Use regular expression"],
                ] as const
              ).map(([key, label, title]) => (
                <button
                  key={key}
                  type="button"
                  aria-label={t(title)}
                  title={t(title)}
                  aria-pressed={!!options[key]}
                  disabled={opening}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    setOptions((current) => ({
                      ...current,
                      [key]: !current[key],
                    }))
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          <button
            className="icon-button"
            type="button"
            aria-label={t("Close search")}
            onClick={onClose}
          >
            <X />
          </button>
        </div>
        <div
          className="quick-open-body"
          aria-busy={search.loading || opening || chatLoading}
        >
          {error ? (
            <div className="quick-open-error" role="alert">
              {error}
              <button
                type="button"
                className="quiet-button"
                onClick={() => {
                  setOpenError(null)
                  setGeneration((value) => value + 1)
                }}
              >
                {t("Search again")}
              </button>
            </div>
          ) : null}
          <ul
            className="quick-open-results"
            id="quick-open-results"
            role="listbox"
            aria-label={
              mode === "text"
                ? t("Search Space text")
                : chats
                  ? placeholder
                  : trimmedQuery
                    ? t("Matching files")
                    : t("Recent files")
            }
          >
            {items.length === 0 ? (
              <li className="quick-open-empty" role="presentation">
                {!error
                  ? (mode === "chats" && !chat.history && !result) ||
                    chatLoading
                    ? t("Loading…")
                    : search.loading
                      ? null
                      : trimmedQuery
                        ? mode === "text"
                          ? t("No text matches in the scanned files.")
                          : mode === "chats"
                            ? t("No matching sessions")
                            : chats
                              ? t("No matches")
                              : t("No matching files")
                        : placeholder
                  : null}
              </li>
            ) : (
              items.map((item, index) => {
                const directory = item.chatId
                  ? item.badge
                    ? t(item.badge)
                    : ""
                  : item.tableId
                    ? item.relativePath
                    : item.relativePath.slice(
                        0,
                        item.relativePath.length - item.name.length
                      )
                const groupLabel = item.chatId
                  ? index === 0 || !items[index - 1]?.chatId
                    ? t("Chats")
                    : null
                  : mode === "name" && index === 0
                    ? tableItems.length
                      ? t("Tables")
                      : trimmedQuery
                        ? t("Files")
                        : t("Recent files")
                    : tableItems.length && index === tableItems.length
                      ? trimmedQuery
                        ? t("Files")
                        : t("Recent files")
                      : null
                return (
                  <li
                    key={
                      item.chatId
                        ? chatKey(item)
                        : (item.tableId ??
                          `${item.relativePath}:${item.hit?.start ?? ""}`)
                    }
                    role="presentation"
                    className={
                      groupLabel ? "quick-open-group-start" : undefined
                    }
                  >
                    {groupLabel ? (
                      <div
                        className="quick-open-group-label"
                        aria-hidden="true"
                      >
                        {groupLabel}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      tabIndex={-1}
                      id={`quick-open-item-${index}`}
                      role="option"
                      aria-selected={index === selectedIndex}
                      aria-disabled={opening || undefined}
                      className={`quick-open-item${item.hit ? " quick-open-text-item" : ""}`}
                      title={
                        item.chatId
                          ? (item.match?.snippet ?? item.name)
                          : item.hit
                            ? `${item.relativePath}:${item.hit.line}:${item.hit.column}\n${item.hit.snippet}`
                            : item.relativePath
                      }
                      data-selected={
                        index === selectedIndex ? "true" : undefined
                      }
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseMove={(event) => {
                        if (!event.movementX && !event.movementY) return
                        revealSelectionRef.current = false
                        selectItem(index)
                      }}
                      onClick={() => pick(item)}
                    >
                      {item.chatId ? (
                        <MessagesSquare aria-hidden="true" />
                      ) : item.tableId ? (
                        <Table2 aria-hidden="true" />
                      ) : item.kind === "directory" ? (
                        <Folder aria-hidden="true" />
                      ) : item.kind === "eidos" ? (
                        <Database aria-hidden="true" />
                      ) : (
                        <FileText aria-hidden="true" />
                      )}
                      {item.match ? (
                        <span className="quick-open-chat-match">
                          <span>
                            <SearchHighlight
                              text={item.match.snippet}
                              query={chatQuery}
                            />
                          </span>
                          <small>
                            {[
                              item.match.role === "assistant"
                                ? t("Agent")
                                : t("You"),
                              directory,
                              item.name,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </span>
                      ) : item.hit ? (
                        <>
                          <span className="quick-open-snippet">
                            <SearchHighlight
                              text={item.hit.snippet}
                              query={item.hit.query}
                              ranges={item.hit.highlightRanges}
                            />
                          </span>
                          <span className="quick-open-text-path">
                            {item.relativePath}:{item.hit.line}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="quick-open-item-name">
                            <SearchHighlight
                              text={item.name}
                              query={trimmedQuery}
                            />
                          </span>
                          {directory ? (
                            <span className="quick-open-item-dir">
                              {directory}
                            </span>
                          ) : null}
                        </>
                      )}
                    </button>
                  </li>
                )
              })
            )}
          </ul>
          <div className="quick-open-status" role="status" aria-live="polite">
            {chatQuery &&
              !error &&
              items.length > 0 &&
              (!result
                ? t("Loading…")
                : result.failed
                  ? t("Could not load chats")
                  : null)}
            {mode === "text" && search.progress && !search.loading
              ? search.progress.stopped === "limit"
                ? t(
                    "Partial results: a search limit was reached. Use a more specific phrase."
                  )
                : t("{matches} matches in {files} files", {
                    matches: search.progress.hits.length,
                    files: new Set(
                      search.progress.hits.map((hit) => hit.relativePath)
                    ).size,
                  })
              : null}
          </div>
        </div>
        <footer className="quick-open-footer">
          <div
            className="quick-open-modes"
            role="group"
            aria-label={t("Search mode")}
          >
            <button
              type="button"
              aria-pressed={mode === "name"}
              disabled={opening}
              onClick={() => changeMode("name")}
            >
              <Folder />
              {chats ? t("All") : t("Files")}
            </button>
            {chats && (
              <button
                type="button"
                aria-pressed={mode === "chats"}
                disabled={opening}
                onClick={() => changeMode("chats")}
              >
                <MessagesSquare />
                {t("Chats")}
              </button>
            )}
            <button
              type="button"
              aria-pressed={mode === "text"}
              disabled={opening}
              onClick={() => changeMode("text")}
            >
              <FileText />
              {t("Text")}
            </button>
          </div>
          {mode === "text" ? (
            <details className="quick-open-scope">
              <summary>{t("Search scope and limits")}</summary>
              <div>
                <p>
                  {t(
                    "Saved Markdown and text files only. Unsaved drafts and Eidos tables are not searched."
                  )}
                </p>
                <p>
                  {t(
                    "Whole word treats consecutive Unicode letters, numbers, marks and underscores as one word, including Chinese text. Regular expressions use JavaScript syntax; empty matches are ignored."
                  )}
                </p>
                <p>
                  {t(
                    "Skips symlinks, binaries, unsupported types, implementation and build folders. Up to 2 MB per file, 64 MB, 2,000 files, 10,000 entries, 10 seconds and 500 matches per search."
                  )}
                </p>
                {search.progress ? (
                  <p>
                    {t(
                      "{scanned} scanned · {skipped} skipped · {errors} errors",
                      {
                        scanned: search.progress.scanned,
                        skipped: search.progress.skipped,
                        errors: search.progress.errors,
                      }
                    )}
                  </p>
                ) : null}
              </div>
            </details>
          ) : null}
        </footer>
      </div>
    </dialog>
  )
}
