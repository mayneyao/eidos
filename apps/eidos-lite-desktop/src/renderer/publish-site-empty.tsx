import { useEffect, useRef, useState } from "react"
import type { SpaceTreeEntry } from "../shared/contracts"
import { findSpaceEntry } from "./space-entry-resolution"
import { useEidosLiteI18n } from "./i18n"

export interface SiteFolderPicker {
  root: SpaceTreeEntry[]
  disabled: boolean
  choose(entry: SpaceTreeEntry, anchor: DOMRect): void
}

export function PublishSiteEmpty({ picker }: { picker: SiteFolderPicker }) {
  const { t, locale } = useEidosLiteI18n()
  const [path, setPath] = useState<string | null>(null)
  const [entries, setEntries] = useState<SpaceTreeEntry[]>([])
  const [error, setError] = useState("")
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current++
    },
    []
  )
  async function browse(directory: string, anchor: DOMRect) {
    const request = ++sequence.current
    setError("")
    if (!directory) {
      setPath("")
      setEntries(picker.root)
      return
    }
    try {
      const snapshot = await window.eidosLite.loadSpaceDirectory(directory)
      if (request !== sequence.current) return
      const folder = findSpaceEntry(snapshot.entries, directory)
      if (!folder) throw Error(t("Folder not found"))
      if (folder.name === "dist") {
        if (
          !folder.children?.some(
            (child) => child.name === "index.html" && child.kind === "file"
          )
        )
          throw Error(t("This dist folder needs an index.html file."))
        picker.choose(folder, anchor)
        setPath(null)
      } else {
        setEntries(folder.children ?? [])
        setPath(directory)
      }
    } catch (cause) {
      if (request === sequence.current)
        setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const folders = entries.filter((entry) => entry.kind === "directory")
  return (
    <div className="publish-empty">
      <p>
        {t("Choose a dist folder in this Space to publish your first site.")}
      </p>
      {path === null ? (
        <button
          disabled={picker.disabled}
          onClick={(e) =>
            void browse("", e.currentTarget.getBoundingClientRect())
          }
        >
          {t("Publish site…")}
        </button>
      ) : (
        <div
          className="publish-folder-options"
          role="group"
          aria-label={t("Choose a site folder")}
        >
          {path && (
            <button
              onClick={(e) =>
                void browse(
                  path.split("/").slice(0, -1).join("/"),
                  e.currentTarget.getBoundingClientRect()
                )
              }
            >
              ← {path}
            </button>
          )}
          {folders.map((folder) => (
            <button
              key={folder.relativePath}
              disabled={picker.disabled}
              onClick={(e) =>
                void browse(
                  folder.relativePath,
                  e.currentTarget.getBoundingClientRect()
                )
              }
            >
              {folder.name}/
            </button>
          ))}
          {!folders.length && <p>{t("No folders here.")}</p>}
          <button
            onClick={() => {
              sequence.current++
              setPath(null)
              setError("")
            }}
          >
            {t("Cancel")}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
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
    </div>
  )
}
