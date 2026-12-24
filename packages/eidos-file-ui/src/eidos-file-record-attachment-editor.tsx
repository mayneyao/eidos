import { useState } from "react"
import {
  decodeEidosFileValues,
  encodeEidosFileValues,
  type EidosFileRow,
  type FileEntry,
} from "@eidos.space/eidos-file"
import {
  Camera,
  ChevronRight,
  Folder,
  ImageIcon,
  LoaderCircle,
  Plus,
  X,
} from "lucide-react"

import { useEidosFileUI } from "./context"
import { EidosFileEntrySurface } from "./eidos-file-entry-surface"
import {
  EidosFileRemoteAttachmentControl,
  eidosFileRemoteAssetAcquisitionAllowed,
} from "./eidos-file-remote-attachment-control"
import { cn } from "./lib/cn"
import { Button } from "./ui/primitives"

export function EidosFileRecordAttachmentEditor({
  value,
  disabled,
  readOnly = false,
  fullPage = false,
  onImportingChange,
  onChange,
  onImportFiles,
  onImportDroppedFiles,
  onError,
}: {
  value: EidosFileRow[string]
  disabled: boolean
  readOnly?: boolean
  fullPage?: boolean
  onImportingChange?: (pending: boolean) => void
  onChange: (value: string | null) => Promise<void>
  onImportFiles?: (options?: { imagesOnly?: boolean }) => Promise<FileEntry[]>
  onImportDroppedFiles?: (
    files: File[],
    source?: "drop" | "paste"
  ) => Promise<FileEntry[]>
  onError?: (error: unknown) => void
}) {
  const {
    assetSession,
    translate: t,
    interactionMode,
    capturePhoto,
  } = useEidosFileUI()
  const entries = decodeEidosFileValues(value)
  const singleImage =
    interactionMode === "mobile" &&
    !fullPage &&
    entries.length === 1 &&
    entries[0]?.mediaType.toLowerCase().startsWith("image/")
  const [importing, setImportState] = useState(false)
  const setImporting = (pending: boolean) => {
    setImportState(pending)
    onImportingChange?.(pending)
  }
  // A desktop write lock is transient. Keep actions bright while the
  // acquisition and commit handlers still reject writes.
  const actionsDisabled =
    disabled || importing || (interactionMode === "mobile" && readOnly)
  const [dragging, setDragging] = useState(false)

  const commit = async (next: FileEntry[]) => {
    if (disabled || readOnly || importing) return
    await onChange(next.length > 0 ? encodeEidosFileValues(next) : null)
  }
  const append = async (imported: FileEntry[]) => {
    if (imported.length === 0) return
    const existingIds = new Set(entries.map((entry) => entry.id))
    const existingUris = new Set(entries.map((entry) => entry.uri))
    await commit([
      ...entries,
      ...imported.filter(
        (entry) => !existingIds.has(entry.id) && !existingUris.has(entry.uri)
      ),
    ])
  }

  const chooseFiles = async (pick: () => Promise<FileEntry[]>) => {
    if (disabled || readOnly || importing) return
    setImporting(true)
    try {
      await append(await pick())
    } catch (error) {
      onError?.(error)
    } finally {
      setImporting(false)
    }
  }

  return (
    <div
      data-attachment-page={fullPage || undefined}
      className={cn(
        "grid gap-1.5 rounded-md border border-transparent p-1 transition-colors",
        dragging && "border-primary/40 bg-accent/50"
      )}
      onDragEnter={(event) => {
        if (
          !disabled &&
          !readOnly &&
          event.dataTransfer.types.includes("Files")
        ) {
          event.preventDefault()
          setDragging(true)
        }
      }}
      onDragOver={(event) => {
        if (
          !disabled &&
          !readOnly &&
          event.dataTransfer.types.includes("Files")
        ) {
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragging(false)
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        if (disabled || readOnly || importing || !onImportDroppedFiles) return
        const files = Array.from(event.dataTransfer.files)
        if (files.length === 0) return
        setImporting(true)
        void onImportDroppedFiles(files, "drop")
          .then(append)
          .catch((error) => onError?.(error))
          .finally(() => setImporting(false))
      }}
    >
      {entries.length > 0 ? (
        <div className="grid gap-1">
          {entries.map((entry, index) => (
            <div
              key={entry.id}
              data-attachment-row={
                fullPage
                  ? entry.mediaType.startsWith("image/")
                    ? "image"
                    : "file"
                  : undefined
              }
              className={
                singleImage
                  ? "mobile-attachment-preview"
                  : "group/file flex min-w-0 gap-1"
              }
            >
              {singleImage ? (
                <>
                  <EidosFileEntrySurface entry={entry} presentation="cover" />
                  <span className="mobile-attachment-name">{entry.name}</span>
                </>
              ) : (
                <EidosFileEntrySurface
                  entry={entry}
                  compact
                  fitContent={!fullPage}
                  showActions={!fullPage}
                  className="min-w-0 flex-1"
                />
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  "shrink-0",
                  interactionMode === "mobile"
                    ? "h-11 w-11"
                    : "h-7 w-7 opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
                )}
                aria-label={t("Remove {file}", { file: entry.name })}
                disabled={actionsDisabled}
                onClick={() =>
                  void commit(
                    entries.filter(
                      (_candidate, candidateIndex) => candidateIndex !== index
                    )
                  )
                }
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="px-1 text-xs leading-5 text-muted-foreground">
          {t("No files")}
        </p>
      )}
      {onImportFiles || eidosFileRemoteAssetAcquisitionAllowed(assetSession) ? (
        <div
          data-mobile-attachment-actions={
            interactionMode === "mobile" || undefined
          }
          className="flex flex-wrap items-start gap-1"
        >
          {onImportFiles && interactionMode === "mobile" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 justify-start gap-1.5 px-1.5 text-xs font-normal text-muted-foreground"
              disabled={actionsDisabled}
              onClick={() =>
                void chooseFiles(() => onImportFiles({ imagesOnly: true }))
              }
            >
              <ImageIcon aria-hidden="true" />
              {t(fullPage ? "Choose from photos" : "Add from photos")}
              <ChevronRight aria-hidden="true" />
            </Button>
          ) : null}
          {onImportFiles && capturePhoto && interactionMode === "mobile" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={actionsDisabled}
              data-camera-action=""
              aria-label={fullPage ? t("Take photo") : undefined}
              onClick={() => void chooseFiles(capturePhoto)}
            >
              <Camera aria-hidden="true" />
              {!fullPage && (
                <>
                  {t("Take photo")}
                  <ChevronRight aria-hidden="true" />
                </>
              )}
            </Button>
          ) : null}
          {onImportFiles ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 justify-start gap-1.5 px-1.5 text-xs font-normal text-muted-foreground"
              disabled={actionsDisabled}
              onClick={() => void chooseFiles(onImportFiles)}
            >
              {importing ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
              ) : interactionMode === "mobile" ? (
                <Folder aria-hidden="true" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {importing
                ? t("Importing…")
                : t(fullPage ? "Choose files" : "Add files")}
              {interactionMode === "mobile" && (
                <ChevronRight aria-hidden="true" />
              )}
            </Button>
          ) : null}
          <EidosFileRemoteAttachmentControl
            className="min-w-0 flex-1"
            disabled={actionsDisabled}
            readOnly={readOnly}
            onAcquired={(entry) => append([entry])}
            onError={onError}
          />
        </div>
      ) : null}
      {fullPage && !readOnly && (
        <p className="mobile-attachment-hint">
          {t("Removing an attachment only unlinks it from this record.")}
        </p>
      )}
    </div>
  )
}
