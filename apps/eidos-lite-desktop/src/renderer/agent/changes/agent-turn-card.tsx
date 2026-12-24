import { useEffect, useRef, useState, lazy, Suspense } from "react"
import type { SpaceReference } from "../../../shared/agent/agent-references"
import {
  FileDiff,
  Undo2,
  Paperclip,
  ChevronDown,
  ChevronUp,
} from "lucide-react"
import type { PiChangeSet } from "../../../shared/agent/pi"
import type { ResolvedAppearance } from "../../app-appearance"
import type { VersionTextDiffComputationResponse } from "../../version-text-diff-computation"
import { mergeTurnChanges } from "./agent-turn-changes"
import { useEidosLiteI18n } from "../../i18n"
import { FieldDiff } from "./field-diff"

const DiffControls = lazy(async () => ({
  default: (await import("../../version-text-diff")).VersionDiffControls,
}))
const TextDiff = lazy(async () => ({
  default: (await import("../../version-text-diff")).InlineTextDiff,
}))
const updated = new EventTarget()
function useReceipts(spaceId: string, ids: string[]) {
  const key = ids.join(",")
  const [data, setData] = useState<{
    key: string
    receipts: (PiChangeSet | null)[]
    files: ReturnType<typeof mergeTurnChanges>
  }>()
  useEffect(() => {
    let seq = 0
    const read = async () => {
      const current = ++seq
      const receipts = await Promise.all(
        key.split(",").map(async (id) => {
          try {
            return await window.eidosLite.piChangeSet(spaceId, id)
          } catch {
            return null
          }
        })
      )
      if (seq === current)
        setData({ key, receipts, files: mergeTurnChanges(receipts) })
    }
    void read()
    updated.addEventListener(key, read)
    return () => {
      seq++
      updated.removeEventListener(key, read)
    }
  }, [spaceId, key])
  return data?.key === key ? data : undefined
}
type TurnFiles = ReturnType<typeof mergeTurnChanges>
type Counts = { plus: number; minus: number }
const previewLimit = 3

function recordCount(items: PiChangeSet[]) {
  return items.reduce(
    (n, r) => n + (r.diff?.kind === "rows" ? r.diff.rows.length : 0),
    0
  )
}

function useLineCounts(files?: TurnFiles) {
  const [stats, setStats] = useState<{
    files: TurnFiles
    byPath: Map<string, Counts>
    total?: Counts
  }>()
  useEffect(() => {
    if (!files) return
    const queue = Array.from(files.values()).flatMap((items) =>
      items.flatMap(({ path, diff }) =>
        diff?.kind === "text" || diff?.kind === "patch"
          ? [{ ...diff, path }]
          : []
      )
    )
    if (!queue.length || typeof Worker === "undefined") return
    const byPath = new Map<string, Counts>()
    const failed = new Set<string>()
    const total = { plus: 0, minus: 0 }
    const worker = new Worker(
      new URL("../../version-text-diff-worker.ts", import.meta.url),
      { type: "module" }
    )
    let index = 0
    worker.onerror = () => worker.terminate()
    worker.onmessage = ({
      data,
    }: MessageEvent<VersionTextDiffComputationResponse>) => {
      const { path } = queue[index++]
      if (!data.diff) failed.add(path)
      else {
        const counts = byPath.get(path) ?? { plus: 0, minus: 0 }
        for (const h of data.diff.hunks) {
          counts.plus += h.additionLines
          counts.minus += h.deletionLines
          total.plus += h.additionLines
          total.minus += h.deletionLines
        }
        byPath.set(path, counts)
      }
      if (index < queue.length) worker.postMessage(queue[index])
      else {
        worker.terminate()
        for (const path of failed) byPath.delete(path)
        setStats({ files, byPath, total: failed.size ? undefined : total })
      }
    }
    worker.postMessage(queue[index])
    return () => worker.terminate()
  }, [files])
  return stats?.files === files ? stats : undefined
}

function LineCounts({ counts }: { counts?: Counts }) {
  return counts ? (
    <small>
      <span style={{ color: "var(--success)" }}>+{counts.plus}</span>{" "}
      <span style={{ color: "var(--danger)" }}>−{counts.minus}</span>
    </small>
  ) : null
}

export function TurnCard({
  spaceId,
  ids,
  disabled,
  dirtyPaths,
  attach,
  open,
  view,
  latest,
}: {
  spaceId: string
  ids: string[]
  disabled: boolean
  dirtyPaths: string[]
  attach?: (refs: SpaceReference[]) => void
  open?: (ref: SpaceReference) => void
  view?: (ids: string[], path?: string) => void
  latest: boolean
}) {
  const { t } = useEidosLiteI18n()
  const data = useReceipts(spaceId, ids)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [review, setReview] = useState<{ path?: string }>()
  const [showAll, setShowAll] = useState(false)
  const stats = useLineCounts(
    latest || (data?.files.size ?? 0) > 1 ? data?.files : undefined
  )
  if (!data || !data.files.size) return null
  const { files, receipts, key } = data
  const path = [...files.keys()][0]
  const undone = receipts.every((r) => r?.status === "undone")
  const eligible =
    latest &&
    files.size === 1 &&
    receipts.every(
      (r, i) =>
        (r?.status === "available" || r?.status === "undone") &&
        (!i || r.previousChangeId === ids[i - 1])
    )
  const refs = receipts.flatMap((r) =>
    r && r.status !== "undone" && r.rowIds?.length
      ? [{ path: r.path, table: r.table, tableId: r.tableId, rowIds: r.rowIds }]
      : []
  )
  const table = files
    .get(path)
    ?.filter((item) => item.tableId && item.status !== "undone")
    .at(-1)
  const first =
    refs[0] ??
    (table ? { path, table: table.table, tableId: table.tableId } : { path })
  const entries = Array.from(files)
  const rows = entries.reduce((n, [, items]) => n + recordCount(items), 0)
  const remaining = files.size - previewLimit
  const undo = async () => {
    setFailed(false)
    setPending(true)
    try {
      for (let i = ids.length - 1; i >= 0; i--) {
        if (receipts[i]?.status === "undone") continue
        const result = await window.eidosLite.piChangeSet(spaceId, ids[i], true)
        if (result?.status !== "undone") throw Error()
      }
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
      updated.dispatchEvent(new Event(key))
    }
  }
  return (
    <>
      <section className="pi-turn-card">
        <FileDiff size={16} aria-hidden="true" />

        <div title={files.size === 1 ? path : undefined}>
          <strong>
            {files.size === 1
              ? t("Edited {file}", { file: path.split("/").at(-1)! })
              : t("{count} changed files", { count: files.size })}
          </strong>
          <div>
            {!!rows && (
              <small>
                {rows === 1
                  ? t("1 record")
                  : t("{count} records", { count: rows })}
              </small>
            )}{" "}
            {latest && <LineCounts counts={stats?.total} />}
          </div>
        </div>
        {attach && refs.length > 0 && (
          <button
            title={t("Add to chat")}
            aria-label={t("Add to chat")}
            onClick={() => attach(refs)}
          >
            <Paperclip />
          </button>
        )}
        {undone ? (
          <small>{t("Run undone")}</small>
        ) : (
          eligible && (
            <button
              aria-label={t("Undo")}
              title={t("Undo")}
              className="pi-turn-undo"
              disabled={disabled || pending || dirtyPaths.includes(path)}
              onClick={() => void undo()}
            >
              <span>{t(pending ? "Undoing changes…" : "Undo")}</span>
              <Undo2 />
            </button>
          )
        )}
        <span className="pi-turn-actions">
          {open && files.size === 1 && (
            <button
              type="button"
              className="pi-turn-open"
              title={path}
              onClick={() => open(first)}
            >
              {t("Open file")}
            </button>
          )}
          <button
            type="button"
            className="pi-turn-view"
            onClick={() =>
              view ? view(ids) : setReview(review ? undefined : {})
            }
          >
            {t("View changes")}
          </button>
        </span>
        {failed && (
          <small role="alert">
            {t("Could not undo. Check for newer changes or unsaved edits.")}
          </small>
        )}
        {files.size > 1 && (
          <section className="pi-turn-files">
            {entries
              .slice(0, showAll ? undefined : previewLimit)
              .map(([file, items]) => {
                const start = file.lastIndexOf("/") + 1
                const count = recordCount(items)
                return (
                  <button
                    key={file}
                    title={file}
                    className="pi-turn-file"
                    onClick={() => {
                      const change = items
                        .filter(
                          (item) => item.status !== "undone" && item.tableId
                        )
                        .at(-1)
                      if (
                        open &&
                        items.some((item) => item.status !== "undone")
                      ) {
                        open(
                          change
                            ? {
                                path: file,
                                table: change.table,
                                tableId: change.tableId,
                                rowIds: change.rowIds,
                              }
                            : { path: file }
                        )
                      } else if (view) view(ids, file)
                      else setReview({ path: file })
                    }}
                  >
                    {start > 0 && <span>{file.slice(0, start)}</span>}
                    <strong>{file.slice(start)}</strong>
                    {count > 0 && (
                      <small>
                        {count === 1
                          ? t("1 record")
                          : t("{count} records", { count })}
                      </small>
                    )}
                    <LineCounts counts={stats?.byPath.get(file)} />
                  </button>
                )
              })}
            {remaining > 0 && (
              <button
                aria-expanded={showAll}
                onClick={() => setShowAll(!showAll)}
              >
                {showAll
                  ? t("Show fewer files")
                  : remaining === 1
                    ? t("Show 1 more file")
                    : t("Show {count} more files", { count: remaining })}
                {showAll ? <ChevronUp /> : <ChevronDown />}
              </button>
            )}
          </section>
        )}
      </section>
      {review && (
        <TurnReview
          target={review}
          spaceId={spaceId}
          ids={ids}
          theme={
            document.documentElement.dataset.theme === "dark" ? "dark" : "light"
          }
        />
      )}
    </>
  )
}

function utf8(content: string) {
  return {
    state: "utf8" as const,
    content,
    size: new TextEncoder().encode(content).length,
  }
}
export function TurnReview({
  spaceId,
  ids,
  theme,
  onExit,
  target,
  latest,
}: {
  spaceId: string
  ids: string[]
  theme: ResolvedAppearance
  onExit?: (session: boolean) => void
  target?: { path?: string }
  latest?: boolean
}) {
  const { t } = useEidosLiteI18n()
  const data = useReceipts(spaceId, ids)
  const [expanded, setExpanded] = useState(new Set<string>())
  const [layout, setLayout] = useState<"split" | "unified">("split")
  const [wrap, setWrap] = useState(false)
  const hasText =
    data &&
    Array.from(data.files.values()).some((items) =>
      items.some(({ diff }) => diff?.kind === "text" || diff?.kind === "patch")
    )
  const selected = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!target?.path || !data?.files.has(target.path)) return
    setExpanded(new Set([target.path]))
    const frame = requestAnimationFrame(() =>
      selected.current?.scrollIntoView?.({ block: "start" })
    )
    return () => cancelAnimationFrame(frame)
  }, [target, data])
  return (
    <section className="pi-turn-review">
      {onExit && (
        <div className="version-history-scope">
          <select
            className="version-mode-select"
            aria-label={t("Changes")}
            value="turn"
            onChange={(e) => onExit(e.target.value === "session")}
          >
            <option value="turn">
              {t(latest ? "Latest turn" : "This turn")}
            </option>
            {latest !== undefined && (
              <option value="session">{t("This session")}</option>
            )}
            <option value="all">{t("All files")}</option>
          </select>
          {hasText && (
            <Suspense fallback={null}>
              <DiffControls
                resolvedLayout={layout}
                resolvedSoftWrap={wrap}
                setLayout={setLayout}
                setSoftWrap={setWrap}
              />
            </Suspense>
          )}
        </div>
      )}
      <div>
        {!data && <p role="status">{t("Loading…")}</p>}
        {data?.receipts.includes(null) && <p>{t("Unavailable")}</p>}
        {data &&
          Array.from(data.files, ([path, items]) => (
            <details
              key={path}
              open={data.files.size === 1 || expanded.has(path)}
              onToggle={(e) => {
                if (data.files.size === 1) return
                const open = e.currentTarget.open
                setExpanded((prev) => {
                  if (prev.has(path) === open) return prev
                  const next = new Set(prev)
                  if (open) next.add(path)
                  else next.delete(path)
                  return next
                })
              }}
            >
              <summary ref={target?.path === path ? selected : undefined}>
                {path}
              </summary>
              {(data.files.size === 1 || expanded.has(path)) &&
                items.map(({ diff, table, status, fields }, i) => (
                  <section
                    key={i}
                    className={
                      diff?.kind === "text" || diff?.kind === "patch"
                        ? "pi-turn-text"
                        : undefined
                    }
                  >
                    {status === "undone" && <small>{t("Run undone")}</small>}
                    {table && <strong>{table}</strong>}
                    {diff?.kind === "text" || diff?.kind === "patch" ? (
                      <Suspense fallback={null}>
                        <TextDiff
                          fixedLayout={onExit ? layout : undefined}
                          fixedSoftWrap={onExit ? wrap : undefined}
                          defaultSoftWrap={false}
                          toolbarStart={false}
                          theme={theme}
                          content={
                            diff.kind === "patch"
                              ? { path, patch: diff.patch }
                              : {
                                  path,
                                  before: utf8(diff.before),
                                  after: utf8(diff.after),
                                }
                          }
                        />
                      </Suspense>
                    ) : diff?.kind === "field" ? (
                      <FieldDiff diff={diff} theme={theme} />
                    ) : diff?.kind === "rows" ? (
                      diff.rows.map((row) => (
                        <div key={row.id}>
                          <small>
                            {t(
                              row.inserted
                                ? "Inserted 1 record"
                                : "Updated 1 record"
                            )}{" "}
                            · {row.id}
                          </small>
                          {row.cells.map((cell) => (
                            <div key={cell.id}>
                              <b>{cell.name}</b>
                              {cell.before !== undefined && (
                                <pre className="pi-turn-before">
                                  − {cell.before}
                                </pre>
                              )}
                              <pre className="pi-turn-after">
                                + {cell.after}
                              </pre>
                            </div>
                          ))}
                        </div>
                      ))
                    ) : (
                      <small>{fields?.join(", ") || t("Unavailable")}</small>
                    )}
                  </section>
                ))}
            </details>
          ))}
      </div>
    </section>
  )
}
