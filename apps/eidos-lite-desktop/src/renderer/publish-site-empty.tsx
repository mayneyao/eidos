import { useEffect, useId, useRef, useState } from "react"
import type { SpaceTreeEntry } from "../shared/contracts"
import { hasSiteIndex, isPublishableEntry } from "./publish-panel"
import { findSpaceEntry } from "./space-entry-resolution"
import { useEidosLiteI18n } from "./i18n"

export interface SiteFolderPicker {
  root: SpaceTreeEntry[]
  disabled: boolean
  choose(entry: SpaceTreeEntry, anchor: DOMRect): void
}

export function PublishSourceChooser({
  picker,
  empty = false,
}: {
  picker: SiteFolderPicker
  empty?: boolean
}) {
  const { t, locale } = useEidosLiteI18n()
  const [path, setPath] = useState("")
  const [folder, setFolder] = useState<SpaceTreeEntry | null>(null)
  const menuId = useId()
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  function choose(entry: SpaceTreeEntry) {
    if (!trigger.current || picker.disabled) return
    const rect = trigger.current.getBoundingClientRect()
    menu.current?.hidePopover?.()
    picker.choose(entry, rect)
  }
  const [entries, setEntries] = useState<SpaceTreeEntry[]>([])
  const [error, setError] = useState("")
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current++
    },
    []
  )
  async function browse(directory: string) {
    const request = ++sequence.current
    setError("")
    if (!directory) {
      setPath("")
      setFolder(null)
      setEntries(picker.root)
      return
    }
    try {
      const snapshot = await window.eidosLite.loadSpaceDirectory(directory)
      if (request !== sequence.current) return
      const folder = findSpaceEntry(snapshot.entries, directory)
      if (!folder) throw Error(t("Folder not found"))
      setFolder(folder)
      setEntries(folder.children ?? [])
      setPath(directory)
    } catch (cause) {
      if (request === sequence.current)
        setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <div className={empty ? "publish-empty" : undefined}>
      {empty && <p>{t("Choose a file or a site folder from this Space.")}</p>}
      <button
        type="button"
        ref={trigger}
        disabled={picker.disabled}
        {...{ popovertarget: menuId }}
        onClick={() => void browse("")}
      >
        {t("Publish…")}
      </button>
      <div
        ref={menu}
        id={menuId}
        {...{ popover: "auto" }}
        className="publish-source-menu publish-folder-options"
      >
        <strong>{t("Choose a file or a site folder from this Space.")}</strong>
        {path && (
          <button
            onClick={() => void browse(path.split("/").slice(0, -1).join("/"))}
          >
            ← {path}
          </button>
        )}
        {folder && hasSiteIndex(folder) && (
          <button onClick={() => choose(folder)}>
            {t("Publish this folder")}
          </button>
        )}
        {entries
          .filter((entry) =>
            entry.kind === "directory"
              ? !entry.name.startsWith(".")
              : isPublishableEntry(entry)
          )
          .map((entry) => (
            <button
              key={entry.relativePath}
              onClick={() =>
                entry.kind === "directory"
                  ? void browse(entry.relativePath)
                  : choose(entry)
              }
            >
              {entry.name}
              {entry.kind === "directory" ? "/" : ""}
            </button>
          ))}
        {error && <p role="alert">{error}</p>}
        <button onClick={() => menu.current?.hidePopover?.()}>
          {t("Cancel")}
        </button>
      </div>
      {empty && (
        <button
          onClick={() =>
            void window.eidosLite
              .openExternalUrl(
                `https://docs.eidos.space${locale.startsWith("zh") ? "/zh-cn" : ""}/user-guide/publishing/#publish-site`
              )
              .catch((cause) => setError(String(cause)))
          }
        >
          {t("How to prepare a site folder")}
        </button>
      )}
      {error && empty && <p role="alert">{error}</p>}
    </div>
  )
}
