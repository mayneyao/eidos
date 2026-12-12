import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type SyntheticEvent,
} from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  ChevronRight,
  Database,
  FileText,
  RotateCcw,
  Table2,
} from "lucide-react"
import { useEidosLiteI18n } from "./i18n"
import type { GitStatus, GitStatusEntry } from "@pierre/trees"
import {
  FileTree,
  useFileTree,
  useFileTreeSelection,
} from "@pierre/trees/react"

import type {
  SpaceVersionCommit,
  SpaceVersionDiff,
  SpaceVersionFileDiff,
  SpaceVersionPathChange,
  SpaceVersionTableDiff,
} from "../shared/contracts"

export type VersionInspection =
  | {
      type: "file"
      key: string
      mode: "changes" | "history"
      diff: SpaceVersionDiff
      change: SpaceVersionPathChange
      file: SpaceVersionFileDiff | null
      commit: SpaceVersionCommit | null
      loadingDetails?: boolean
      detailsError?: string
    }
  | {
      type: "table"
      key: string
      mode: "changes" | "history"
      diff: SpaceVersionDiff
      change: SpaceVersionPathChange
      file: SpaceVersionFileDiff
      table: SpaceVersionTableDiff
      commit: SpaceVersionCommit | null
      loadingDetails?: boolean
      detailsError?: string
    }

interface VersionTreeTarget {
  key: string
  change: SpaceVersionPathChange
  file: SpaceVersionFileDiff | null
  table: SpaceVersionTableDiff | null
}

export interface VersionChangeTreeModel {
  paths: string[]
  initialExpandedPaths: string[]
  gitStatus: GitStatusEntry[]
  decorationByPath: Map<string, string>
  targetByTreePath: Map<string, VersionTreeTarget>
}

export const VERSION_CHANGES_ROOT_PATH = "Changes/"

export type VersionChangeDiscardTarget =
  | {
      kind: "all"
      fileCount: number | null
    }
  | {
      kind: "file" | "folder"
      path: string
      fileCount: number | null
    }

export function versionChangeTreeStructureKey(
  paths: readonly string[]
): string {
  return paths.join("\u0000")
}

function isEidosPath(path: string): boolean {
  return path.toLocaleLowerCase().endsWith(".eidos")
}

function treeGitStatus(change: string): GitStatus {
  switch (change.toLocaleLowerCase()) {
    case "added":
    case "created":
    case "new":
      return "added"
    case "deleted":
    case "removed":
      return "deleted"
    case "renamed":
    case "moved":
      return "renamed"
    case "untracked":
      return "untracked"
    default:
      return "modified"
  }
}

function tableChangeSummary(table: SpaceVersionTableDiff): string {
  if (table.summary) {
    return [
      table.summary.inserts ? `+${table.summary.inserts}` : "",
      table.summary.deletes ? `−${table.summary.deletes}` : "",
      table.summary.updates ? `~${table.summary.updates}` : "",
    ]
      .filter(Boolean)
      .join(" ")
  }
  let inserts = 0
  let deletes = 0
  let updates = 0
  for (const change of table.changes) {
    switch (change.op.toLocaleLowerCase()) {
      case "insert":
        inserts += 1
        break
      case "delete":
        deletes += 1
        break
      default:
        updates += 1
        break
    }
  }
  return [
    inserts ? `+${inserts}` : "",
    deletes ? `−${deletes}` : "",
    updates ? `~${updates}` : "",
  ]
    .filter(Boolean)
    .join(" ")
}

function tableTreeSegment(name: string): string {
  return (name.trim() || "Untitled table")
    .replace(/\//g, "／")
    .replace(/\\/g, "＼")
}

function topLevelParent(path: string): string | null {
  const slash = path.indexOf("/")
  return slash < 0 ? null : `${path.slice(0, slash)}/`
}

export function buildVersionChangeTreeModel(
  diff: SpaceVersionDiff,
  rootPath = VERSION_CHANGES_ROOT_PATH
): VersionChangeTreeModel {
  const paths: string[] = []
  const initialExpandedPaths = new Set<string>([rootPath])
  const gitStatus: GitStatusEntry[] = []
  const decorationByPath = new Map<string, string>()
  const targetByTreePath = new Map<string, VersionTreeTarget>()
  const fileByPath = new Map(diff.files.map((file) => [file.path, file]))
  const changeByPath = new Map(
    diff.paths.map((change) => [change.path, change])
  )

  for (const file of diff.files) {
    if (!changeByPath.has(file.path)) changeByPath.set(file.path, file)
  }

  decorationByPath.set(
    rootPath,
    String(
      diff.totalPaths ??
        (diff.hasMore ? `${diff.paths.length}+` : diff.paths.length)
    )
  )

  for (const change of changeByPath.values()) {
    const file = fileByPath.get(change.path) ?? null
    const eidos = isEidosPath(change.path)
    const relativeTreePath = eidos
      ? `${change.path.replace(/\/$/, "")}/`
      : change.path
    const treePath = `${rootPath}${relativeTreePath}`
    paths.push(treePath)
    gitStatus.push({ path: treePath, status: treeGitStatus(change.change) })
    targetByTreePath.set(treePath, {
      key: treePath,
      change,
      file,
      table: null,
    })

    const parent = topLevelParent(change.path)
    if (parent) {
      initialExpandedPaths.add(`${rootPath}${parent}`)
    }

    if (!eidos || !file) continue
    if (file.tables.length) {
      initialExpandedPaths.add(treePath)
      decorationByPath.set(
        treePath,
        `${file.tables.length} ${file.tables.length === 1 ? "table" : "tables"}`
      )
    }
    file.tables.forEach((table, index) => {
      let tablePath = `${treePath}${tableTreeSegment(table.name)}`
      while (targetByTreePath.has(tablePath)) tablePath += ` ${index + 1}`
      paths.push(tablePath)
      const summary = tableChangeSummary(table)
      if (summary) decorationByPath.set(tablePath, summary)
      targetByTreePath.set(tablePath, {
        key: tablePath,
        change,
        file,
        table,
      })
    })
  }

  return {
    paths,
    initialExpandedPaths: [...initialExpandedPaths],
    gitStatus,
    decorationByPath,
    targetByTreePath,
  }
}

export function versionInspectionFromTarget(
  target: VersionTreeTarget,
  diff: SpaceVersionDiff,
  mode: "changes" | "history",
  commit: SpaceVersionCommit | null
): VersionInspection {
  return target.table && target.file
    ? {
        type: "table",
        key: target.key,
        mode,
        diff,
        change: target.change,
        file: target.file,
        table: target.table,
        commit,
      }
    : {
        type: "file",
        key: target.key,
        mode,
        diff,
        change: target.change,
        file: target.file,
        commit,
      }
}

export function versionChangeDiscardTarget(
  diff: SpaceVersionDiff,
  treePath: string,
  rootPath = VERSION_CHANGES_ROOT_PATH
): VersionChangeDiscardTarget | null {
  if (treePath === rootPath) {
    return versionChangeDiscardAllTarget(diff)
  }
  const tree = buildVersionChangeTreeModel(diff, rootPath)
  const target = tree.targetByTreePath.get(treePath)
  if (target) {
    if (target.table) return null
    return { kind: "file", path: target.change.path, fileCount: 1 }
  }
  if (!treePath.startsWith(rootPath) || !treePath.endsWith("/")) {
    return null
  }
  const folderPath = treePath.slice(rootPath.length, -1)
  const matches = diff.paths.filter(
    (change) =>
      change.path.startsWith(`${folderPath}/`) ||
      change.previousPath?.startsWith(`${folderPath}/`)
  )
  if (matches.length === 0) return null
  return {
    kind: "folder",
    path: folderPath,
    fileCount: diff.hasMore ? null : matches.length,
  }
}

export function versionChangeDiscardAllTarget(
  diff: SpaceVersionDiff
): VersionChangeDiscardTarget {
  return {
    kind: "all",
    fileCount: diff.totalPaths ?? (diff.hasMore ? null : diff.paths.length),
  }
}

function eventTreePath(event: SyntheticEvent<HTMLElement>): string | null {
  for (const target of event.nativeEvent.composedPath()) {
    if (!(target instanceof HTMLElement)) continue
    const path = target.dataset.itemPath
    if (path) return path
  }
  return null
}

function parentTreePaths(path: string): string[] {
  const segments = path.replace(/\/$/, "").split("/")
  return segments
    .slice(0, -1)
    .map((_, index) => `${segments.slice(0, index + 1).join("/")}/`)
}

const DISCARD_SPRITE_SHEET = `<svg data-icon-sprite aria-hidden="true" width="0" height="0">
  <symbol id="file-tree-icon-discard" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M9 14 4 9l5-5"/>
    <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>
  </symbol>
</svg>`

const TREE_CSS = `
  :host {
    display: block;
    min-height: 0;
    --trees-context-menu-trigger-inline-offset: 14px;
  }

  [data-file-tree-virtualized-scroll="true"] {
    padding-block: 3px 8px;
  }

  button[data-type="item"] {
    border-radius: var(--editor-item-radius);
  }

  input[data-tree-checkbox] {
    width: 12px;
    height: 12px;
    flex: 0 0 12px;
    margin: 0 3px 0 0;
    accent-color: var(--lite-accent, #007284);
    cursor: pointer;
  }

  button[data-type="item"]:focus-visible {
    outline-offset: -1px;
  }

  button[data-type="context-menu-trigger"] {
    border-radius: var(--editor-item-radius);
  }

  button[data-type="context-menu-trigger"]:hover,
  button[data-type="context-menu-trigger"][aria-expanded="true"] {
    background: var(--trees-bg-muted);
    color: var(--danger);
  }

  [data-file-tree-virtualized-root="true"]:has(
    [data-type="item"][data-item-context-hover="true"][data-item-path*=".eidos/"]:not([data-item-path$="/"])
  ) > [data-type="context-menu-anchor"] {
    display: none !important;
  }

  [data-item-section="content"] { color: var(--ink); }
  [data-item-section="icon"] { color: var(--ink-muted); }
  [data-item-section="decoration"], [data-item-section="git"] {
    font-size: var(--editor-hint-size);
    font-variant-numeric: tabular-nums;
  }
`

export function VersionChangeTree({
  diff,
  selectedKey,
  mode,
  commit = null,
  onSelect,
  onRequestDiscard,
  discardDisabled = false,
  selectionDisabled = false,
  checkedPaths,
  onTogglePaths,
}: {
  diff: SpaceVersionDiff
  selectedKey: string | null
  mode: "changes" | "history"
  commit?: SpaceVersionCommit | null
  onSelect(inspection: VersionInspection): void
  onRequestDiscard?(target: VersionChangeDiscardTarget): void
  discardDisabled?: boolean
  selectionDisabled?: boolean
  checkedPaths?: ReadonlySet<string>
  onTogglePaths?(paths: string[]): void
}) {
  const { t } = useEidosLiteI18n()
  const rootPath = t("Changes") + "/"
  const tree = useMemo(
    () => buildVersionChangeTreeModel(diff, rootPath),
    [diff, rootPath]
  )
  const treeRef = useRef(tree)
  treeRef.current = tree
  const decorationRef = useRef(tree.decorationByPath)
  decorationRef.current = tree.decorationByPath
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const diffRef = useRef(diff)
  diffRef.current = diff
  const onRequestDiscardRef = useRef(onRequestDiscard)
  onRequestDiscardRef.current = onRequestDiscard
  const discardDisabledRef = useRef(discardDisabled)
  discardDisabledRef.current = discardDisabled
  const treeSignature = versionChangeTreeStructureKey(tree.paths)
  const gitStatusSignature = tree.gitStatus
    .map(({ path, status }) => `${path}\u0000${status}`)
    .join("\u0000")
  const { model } = useFileTree({
    paths: [],
    density: 1,
    itemHeight: 28,
    initialExpansion: "closed",
    flattenEmptyDirectories: false,
    icons: {
      set: "standard",
      colored: false,
      spriteSheet: DISCARD_SPRITE_SHEET,
      remap: {
        "file-tree-icon-ellipsis": {
          name: "file-tree-icon-discard",
          width: 13,
          height: 13,
          viewBox: "0 0 24 24",
        },
      },
    },
    stickyFolders: false,
    composition: {
      contextMenu: {
        enabled:
          mode === "changes" &&
          onRequestDiscard !== undefined &&
          !discardDisabled,
        triggerMode: "button",
        buttonVisibility: "when-needed",
        onOpen: (item, context) => {
          context.close({ restoreFocus: false })
          if (discardDisabledRef.current) return
          const target = versionChangeDiscardTarget(
            diffRef.current,
            item.path,
            rootPath
          )
          if (target) onRequestDiscardRef.current?.(target)
        },
      },
    },
    unsafeCSS: TREE_CSS,
    renderRowDecoration: ({ item }) => {
      const text = decorationRef.current.get(item.path)
      return text ? { text, title: text } : null
    },
  })
  const selectedPaths = useFileTreeSelection(model)
  useEffect(() => {
    model.setRowDecoration(({ item }) => {
      const text = tree.decorationByPath.get(item.path) ?? ""
      const target = tree.targetByTreePath.get(item.path)
      if (
        mode !== "changes" ||
        !checkedPaths ||
        !onTogglePaths ||
        target?.table
      )
        return text ? { text, title: text } : null
      const paths = [
        ...new Set(
          [...tree.targetByTreePath.entries()]
            .filter(
              ([path, entry]) =>
                !entry.table &&
                (path === item.path ||
                  (item.path.endsWith("/") && path.startsWith(item.path)))
            )
            .map(([, entry]) => entry.change.path)
        ),
      ]
      if (!paths.length) return text ? { text, title: text } : null
      const count = paths.filter((path) => checkedPaths.has(path)).length
      return {
        text,
        checkbox: {
          label: `Include ${item.path.replace(/\/$/, "").split("/").at(-1)}`,
          checked:
            count === paths.length ? true : count === 0 ? false : "mixed",
          disabled: selectionDisabled,
          onChange: () => onTogglePaths(paths),
        },
      }
    })
  }, [model, tree, checkedPaths, onTogglePaths, mode, selectionDisabled])

  useEffect(() => {
    const currentTree = treeRef.current
    model.resetPaths(currentTree.paths, {
      initialExpandedPaths: currentTree.initialExpandedPaths,
    })
  }, [model, treeSignature])

  useEffect(() => {
    model.setGitStatus(treeRef.current.gitStatus)
  }, [gitStatusSignature, model])

  useEffect(() => {
    if (!selectedKey) return
    for (const parentPath of parentTreePaths(selectedKey)) {
      const parent = model.getItem(parentPath)
      if (parent && "expand" in parent && !parent.isExpanded()) parent.expand()
    }
    const item = model.getItem(selectedKey)
    if (!item) return
    for (const selectedPath of model.getSelectedPaths()) {
      if (selectedPath !== selectedKey) model.getItem(selectedPath)?.deselect()
    }
    if (!item.isSelected()) item.select()
    model.scrollToPath(selectedKey, { offset: "nearest", focus: false })
  }, [model, selectedKey, treeSignature])

  const inspectTreePath = (treePath: string | null) => {
    if (!treePath) return
    const target = treeRef.current.targetByTreePath.get(treePath)
    if (!target) return
    onSelectRef.current(versionInspectionFromTarget(target, diff, mode, commit))
  }

  const styles = {
    height: "100%",
    minHeight: 0,
    width: "100%",
    colorScheme: "inherit",
    "--trees-bg-override": "transparent",
    "--trees-bg-muted-override": "var(--editor-hover)",
    "--trees-border-color-override": "var(--line)",
    "--trees-fg-override": "var(--ink)",
    "--trees-fg-muted-override": "var(--ink-muted)",
    "--trees-font-family-override": "inherit",
    "--trees-font-size-override": "var(--editor-label-size)",
    "--trees-focus-ring-color-override": "var(--focus)",
    "--trees-focus-ring-offset-override": "-1px",
    "--trees-focus-ring-width-override": "1px",
    "--trees-git-modified-color-override": "var(--lite-accent)",
    "--trees-git-added-color-override": "var(--success)",
    "--trees-git-deleted-color-override": "var(--danger)",
    "--trees-git-renamed-color-override": "var(--warning)",
    "--trees-icon-width-override": "14px",
    "--trees-item-margin-x-override": "4px",
    "--trees-item-row-gap-override": "4px",
    "--trees-item-padding-x-override": "5px",
    "--trees-level-gap-override": "10px",
    "--trees-padding-inline-override": "4px",
    "--trees-selected-bg-override": "var(--surface-selected)",
    "--trees-selected-fg-override": "var(--ink)",
  } as CSSProperties

  return (
    <FileTree
      model={model}
      aria-label={mode === "changes" ? "Changed Space files" : "Version files"}
      className="version-change-tree"
      data-version-change-tree="true"
      data-selected-key={selectedKey ?? undefined}
      data-active-selected={
        selectedKey && selectedPaths.includes(selectedKey) ? "true" : "false"
      }
      style={styles}
      onClick={(event) => inspectTreePath(eventTreePath(event))}
      onKeyDown={(event) => {
        const treePath = eventTreePath(event) ?? model.getFocusedPath()
        if (event.key !== "Enter" && event.key !== " ") return
        inspectTreePath(treePath)
      }}
    />
  )
}

/** Flat file projection keeps the same inspection keys and filesystem targets. */
export function VersionChangeList({
  diff,
  selectedKey,
  onSelect,
  checkedPaths,
  onTogglePaths,
  onRequestDiscard,
  discardDisabled = false,
  selectionDisabled = false,
}: {
  diff: SpaceVersionDiff
  selectedKey: string | null
  onSelect(inspection: VersionInspection): void
  checkedPaths: ReadonlySet<string>
  onTogglePaths(paths: string[]): void
  onRequestDiscard(target: VersionChangeDiscardTarget): void
  discardDisabled?: boolean
  selectionDisabled?: boolean
}) {
  const { t } = useEidosLiteI18n()
  const rootPath = t("Changes") + "/"
  const tree = useMemo(
    () => buildVersionChangeTreeModel(diff, rootPath),
    [diff, rootPath]
  )
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  useEffect(() => {
    const target = selectedKey ? tree.targetByTreePath.get(selectedKey) : null
    if (target?.table) {
      setExpanded((current) => new Set(current).add(target.change.path))
    }
  }, [selectedKey, tree])
  const scrollRef = useRef<HTMLDivElement>(null)
  const rows = useMemo(() => {
    const targets = [...tree.targetByTreePath.values()]
    const files = targets
      .filter((target) => !target.table)
      .sort(
        (a, b) =>
          (a.change.path.split("/").at(-1) ?? "").localeCompare(
            b.change.path.split("/").at(-1) ?? ""
          ) || a.change.path.localeCompare(b.change.path)
      )
    const tables = new Map<string, VersionTreeTarget[]>()
    for (const target of targets) {
      if (!target.table) continue
      const entries = tables.get(target.change.path) ?? []
      entries.push(target)
      tables.set(target.change.path, entries)
    }
    return files.flatMap((file) => [
      file,
      ...(expanded.has(file.change.path)
        ? (tables.get(file.change.path) ?? [])
        : []),
    ])
  }, [tree, expanded])
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 28,
    getItemKey: (index) => rows[index].key,
    overscan: 8,
  })
  return (
    <div
      className="version-change-list"
      ref={scrollRef}
      aria-label={t("Changed Space files")}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((item) => {
          const target = rows[item.index]
          const { change, table, file } = target
          const name = table?.name ?? change.path.split("/").at(-1)
          const directory = change.path.includes("/")
            ? change.path.slice(0, change.path.lastIndexOf("/"))
            : ""
          const Icon = table
            ? Table2
            : isEidosPath(change.path)
              ? Database
              : FileText
          return (
            <div
              key={target.key}
              className="version-change-list-row"
              data-selected={selectedKey === target.key}
              data-table={Boolean(table)}
              style={{
                position: "absolute",
                top: item.start,
                height: item.size,
                width: "100%",
              }}
            >
              {!table && isEidosPath(change.path) ? (
                <button
                  className="icon-button"
                  aria-label={`${t("Toggle tables")}: ${name}`}
                  aria-expanded={expanded.has(change.path)}
                  onClick={() => {
                    setExpanded((current) => {
                      const next = new Set(current)
                      if (next.has(change.path)) next.delete(change.path)
                      else next.add(change.path)
                      return next
                    })
                    if (!file)
                      onSelect(
                        versionInspectionFromTarget(
                          target,
                          diff,
                          "changes",
                          null
                        )
                      )
                  }}
                >
                  <ChevronRight
                    style={{
                      transform: expanded.has(change.path)
                        ? "rotate(90deg)"
                        : undefined,
                    }}
                  />
                </button>
              ) : !table ? (
                <span
                  className="version-list-disclosure-spacer"
                  aria-hidden="true"
                />
              ) : null}
              {!table ? (
                <input
                  type="checkbox"
                  aria-label={`${t("Include file")}: ${change.path}`}
                  checked={checkedPaths.has(change.path)}
                  disabled={selectionDisabled}
                  onChange={() => onTogglePaths([change.path])}
                />
              ) : null}
              <button
                className="version-list-open"
                title={change.path}
                onClick={() =>
                  onSelect(
                    versionInspectionFromTarget(target, diff, "changes", null)
                  )
                }
              >
                <Icon />
                <span>{name}</span>
                <small>
                  {table ? tree.decorationByPath.get(target.key) : directory}
                </small>
              </button>
              {!table ? (
                <>
                  <small className="version-list-status" title={change.change}>
                    {treeGitStatus(change.change).slice(0, 1).toUpperCase()}
                  </small>
                  <button
                    className="icon-button version-list-discard"
                    title={t("Discard changes")}
                    aria-label={`${t("Discard changes")}: ${change.path}`}
                    disabled={discardDisabled}
                    onClick={() =>
                      onRequestDiscard({
                        kind: "file",
                        path: change.path,
                        fileCount: 1,
                      })
                    }
                  >
                    <RotateCcw />
                  </button>
                </>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
