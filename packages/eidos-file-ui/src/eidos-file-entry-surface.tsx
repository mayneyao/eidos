import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import {
  eidosFileUriClass,
  type AssetLease,
  type FileEntry,
} from "@eidos.space/eidos-file"
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File,
  FileAudio,
  FileText,
  FileVideo,
  Image,
  LoaderCircle,
  Play,
  X,
} from "lucide-react"

import { useEidosFileUI, type EidosFileThumbnailSize } from "./context"
import {
  activateEidosFileAsset,
  assertEidosFileAssetLease,
  eidosFileAssetRequestContext,
  eidosFileAssetResolutionAllowed,
  eidosFileHasThumbnail,
  releaseEidosFileAssetLease,
  resolveEidosFileThumbnail,
} from "./eidos-file-asset-lease"
import {
  sharedEidosFileAttachmentSourceCache,
  type EidosFileAttachmentSourceSnapshot,
} from "./eidos-file-attachment-source-cache"
import { eidosFileCanvasImageSourceDimensions } from "./eidos-file-url-image-source-cache"
import { cn } from "./lib/cn"
import { Button } from "./ui/primitives"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog"

function useThumbnailLease(
  entry: FileEntry,
  purpose: "thumbnail" | "preview" = "thumbnail",
  requested = true,
  size: EidosFileThumbnailSize = 128
): {
  lease: AssetLease | null
  pending: boolean
  error: string | null
} {
  const { assetPresenter, assetSession } = useEidosFileUI()
  const enabled =
    requested &&
    eidosFileHasThumbnail(entry) &&
    assetPresenter !== undefined &&
    eidosFileAssetResolutionAllowed(assetSession, entry, purpose)
  const [state, setState] = useState<{
    lease: AssetLease | null
    pending: boolean
    error: string | null
  }>({ lease: null, pending: enabled, error: null })

  useEffect(() => {
    if (!enabled || !assetSession) {
      setState({ lease: null, pending: false, error: null })
      return
    }
    let active = true
    let heldLease: AssetLease | null = null
    let released = false
    let expiryTimer: ReturnType<typeof setTimeout> | undefined
    const release = () => {
      if (released || !heldLease) return
      released = true
      void releaseEidosFileAssetLease(assetSession, heldLease)
    }
    setState({ lease: null, pending: true, error: null })
    const resolution =
      purpose === "thumbnail"
        ? resolveEidosFileThumbnail(
            assetSession,
            entry.id,
            size,
            eidosFileAssetRequestContext("asset-thumbnail")
          )
        : assetSession.services.resolveAsset(
            {
              sessionId: assetSession.state.sessionId,
              entryId: entry.id,
              purpose,
            },
            eidosFileAssetRequestContext("asset-thumbnail")
          )
    void resolution
      .then((lease) => {
        assertEidosFileAssetLease(assetSession, entry, purpose, lease)
        heldLease = lease
        if (!active) {
          release()
          return
        }
        setState({ lease, pending: false, error: null })
        const remaining = Date.parse(lease.expiresAt) - Date.now()
        expiryTimer = setTimeout(
          () => {
            release()
            if (active) {
              setState({
                lease: null,
                pending: false,
                error: "Asset lease expired",
              })
            }
          },
          Math.min(remaining, 2_147_483_647)
        )
      })
      .catch((error: unknown) => {
        release()
        if (active) {
          setState({
            lease: null,
            pending: false,
            error: error instanceof Error ? error.message : "Asset unavailable",
          })
        }
      })
    return () => {
      active = false
      if (expiryTimer) clearTimeout(expiryTimer)
      release()
    }
  }, [
    assetSession,
    enabled,
    entry.id,
    entry.mediaType,
    entry.name,
    entry.size,
    entry.uri,
    purpose,
    size,
  ])

  return state
}

function EidosFileMediaIcon({
  mediaType,
  className,
}: {
  mediaType: string
  className?: string
}) {
  const family = mediaType.split("/", 1)[0]?.toLowerCase()
  const Icon =
    family === "image"
      ? Image
      : family === "audio"
        ? FileAudio
        : family === "video"
          ? FileVideo
          : family === "text" ||
              ["application/json", "application/pdf"].includes(
                mediaType.toLowerCase()
              )
            ? FileText
            : mediaType.toLowerCase().includes("zip")
              ? Archive
              : File
  return <Icon aria-hidden="true" className={cn("h-4 w-4", className)} />
}

function formattedSize(size: string): string {
  try {
    const bytes = BigInt(size)
    if (bytes < 1_024n) return `${bytes} B`
    if (bytes < 1_048_576n) return `${Number(bytes / 1_024n)} KiB`
    return `${Number(bytes / 1_048_576n)} MiB`
  } catch {
    return size
  }
}

/**
 * Inline attachment preview. Raster images render through the Host-issued
 * thumbnail lease; other entries fall back to their trusted metadata so the
 * dialog never has to dereference the canonical URI itself. External
 * activation stays one explicit button press away.
 */
function EidosFileEntryPreviewDialog({
  entry,
  open,
  onOpenChange,
  thumbnail,
  canOpen,
  canDownload,
  activating,
  activationError,
  onActivate,
  onPrevious,
  onNext,
  stableViewport = false,
}: {
  entry: FileEntry
  open: boolean
  onOpenChange: (open: boolean) => void
  thumbnail: {
    lease: AssetLease | null
    pending: boolean
    error: string | null
  }
  canOpen: boolean
  canDownload: boolean
  activating: "open" | "download" | null
  activationError: string | null
  onActivate: (action: "open" | "download") => void
  onPrevious?: () => void
  onNext?: () => void
  stableViewport?: boolean
}) {
  const { assetPresenter, assetSession, translate: t } = useEidosFileUI()
  const isImage = entry.mediaType.toLowerCase().startsWith("image/")
  const isVideo = entry.mediaType.toLowerCase().startsWith("video/")
  const [playingEntryId, setPlayingEntryId] = useState<string | null>(null)
  const playing = playingEntryId === entry.id
  const setPlaying = (value: boolean) =>
    setPlayingEntryId(value ? entry.id : null)
  const [playbackError, setPlaybackError] = useState(false)
  useEffect(() => {
    setPlaying(false)
    setPlaybackError(false)
  }, [open, entry.id, entry.uri])
  const poster = useThumbnailLease(
    entry,
    "thumbnail",
    open && (!isImage || eidosFileUriClass(entry.uri) === "relative"),
    1024
  )
  const playback = useThumbnailLease(
    entry,
    "preview",
    open && isVideo && playing
  )
  useEffect(() => {
    if (playback.error) {
      setPlaybackError(true)
      setPlaying(false)
    }
  }, [playback.error])
  const fullImage = useThumbnailLease(entry, "preview", open && isImage)
  const [copyState, setCopyState] = useState<
    "idle" | "copying" | "copied" | "error"
  >("idle")
  useEffect(() => {
    setCopyState("idle")
  }, [entry.id, open])
  const copyImage = useCallback(() => {
    if (!fullImage.lease || !assetPresenter?.copyImage || !assetSession) return
    setCopyState("copying")
    void assetPresenter
      .copyImage({
        sessionId: assetSession.state.sessionId,
        lease: fullImage.lease,
        altText: entry.name,
      })
      .then(() => setCopyState("copied"))
      .catch(() => setCopyState("error"))
  }, [assetPresenter, assetSession, entry.name, fullImage.lease])
  let image: ReactNode = null
  let originalImagePresented = false
  if (assetPresenter && assetSession) {
    for (const lease of [fullImage.lease, poster.lease, thumbnail.lease]) {
      if (!lease || lease.entryId !== entry.id) continue
      try {
        image = assetPresenter.renderImage({
          sessionId: assetSession.state.sessionId,
          lease,
          altText: entry.name,
        })
        if (image) {
          originalImagePresented = lease === fullImage.lease
          break
        }
      } catch {
        // A Host may provide a system thumbnail without an embeddable original.
      }
    }
  }
  const canCopyImage =
    isImage && originalImagePresented && Boolean(assetPresenter?.copyImage)
  let player: ReactNode = null
  if (
    playing &&
    playback.lease &&
    playback.lease.entryId === entry.id &&
    assetPresenter?.renderVideo &&
    assetSession &&
    !playbackError
  ) {
    try {
      player = assetPresenter.renderVideo({
        sessionId: assetSession.state.sessionId,
        lease: playback.lease,
        altText: entry.name,
        onError: () => {
          setPlaybackError(true)
          setPlaying(false)
        },
      })
    } catch {
      player = null
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "flex max-h-[calc(100dvh-1rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0",
          stableViewport && "h-[min(80dvh,48rem)] w-[calc(100vw-2rem)]"
        )}
        data-eidos-file-attachment-preview=""
      >
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          {stableViewport || onPrevious || onNext ? (
            <div className="flex shrink-0 gap-0.5">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={t("Previous file")}
                disabled={!onPrevious}
                onClick={onPrevious}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={t("Next file")}
                disabled={!onNext}
                onClick={onNext}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          ) : null}
          <EidosFileMediaIcon
            mediaType={entry.mediaType}
            className="h-4 w-4 shrink-0 text-muted-foreground"
          />
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-xs font-medium">
              {entry.name}
            </DialogTitle>
            <DialogDescription className="truncate text-[11px]">
              {entry.mediaType} · {formattedSize(entry.size)}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              aria-label={t("Close")}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </DialogClose>
        </div>
        <div
          className={cn(
            "flex min-h-0 items-center justify-center overflow-auto bg-muted/30 p-3 [&_img]:max-w-full [&_img]:object-contain",
            stableViewport
              ? "flex-1 overflow-hidden [&_img]:max-h-full [&_video]:max-h-full [&_video]:max-w-full [&_video]:object-contain"
              : "[&_img]:max-h-[min(70dvh,calc(100dvh-9rem))]"
          )}
          data-eidos-file-preview-viewport
        >
          {isVideo ? (
            <div
              className={cn(
                "relative flex w-full items-center justify-center",
                stableViewport
                  ? "h-full min-h-0 [&_img]:max-h-full [&_video]:max-h-full"
                  : "min-h-40"
              )}
              data-eidos-file-video-preview=""
            >
              {player ?? image ?? (
                <EidosFileMediaIcon
                  mediaType={entry.mediaType}
                  className="h-10 w-10 text-muted-foreground"
                />
              )}
              {!player && canOpen ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="absolute h-14 w-14 rounded-full border border-border bg-background/90 shadow-md"
                  aria-label={t("Play {file}", { file: entry.name })}
                  disabled={playing && playback.pending}
                  onClick={() => {
                    if (assetPresenter?.renderVideo) {
                      setPlaybackError(false)
                      setPlaying(true)
                    } else onActivate("open")
                  }}
                >
                  {playing && playback.pending ? (
                    <LoaderCircle className="h-6 w-6 animate-spin" />
                  ) : (
                    <Play className="h-6 w-6" />
                  )}
                </Button>
              ) : null}
              {playbackError || playback.error ? (
                <span
                  role="status"
                  className="absolute bottom-2 rounded bg-background/90 px-2 py-1 text-xs"
                >
                  {t("Preview unavailable")}
                </span>
              ) : null}
            </div>
          ) : (
            (image ??
            (thumbnail.pending || poster.pending || fullImage.pending ? (
              <LoaderCircle
                aria-label={t("Loading preview")}
                className="h-5 w-5 animate-spin text-muted-foreground"
              />
            ) : (
              <span
                className="flex flex-col items-center gap-2 py-8 text-muted-foreground"
                role="img"
                aria-label={entry.name}
              >
                <EidosFileMediaIcon
                  mediaType={entry.mediaType}
                  className="h-10 w-10"
                />
                {isImage && thumbnail.error ? (
                  <span className="text-[11px] text-destructive">
                    {t("Preview unavailable")}
                  </span>
                ) : null}
              </span>
            )))
          )}
        </div>
        {canOpen || canDownload || canCopyImage ? (
          <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
            {activationError ? (
              <p
                role="status"
                className="min-w-0 flex-1 break-words text-[11px] text-destructive"
              >
                {activationError}
              </p>
            ) : (
              <span className="min-w-0 flex-1" />
            )}
            <div
              role="group"
              aria-label={t("Attachment actions")}
              className="flex shrink-0 items-center gap-2"
            >
              {canCopyImage ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 min-w-[7rem] justify-center gap-1.5 px-2.5 text-xs"
                  disabled={copyState === "copying"}
                  onClick={copyImage}
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copyState === "copied"
                    ? t("Copied")
                    : copyState === "error"
                      ? t("Copy failed")
                      : t("Copy image")}
                </Button>
              ) : null}
              {canOpen ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 px-2.5 text-xs"
                  aria-label={t("Open {file}", { file: entry.name })}
                  disabled={activating !== null}
                  onClick={() => onActivate("open")}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t("Open")}
                </Button>
              ) : null}
              {canDownload ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 px-2.5 text-xs"
                  aria-label={t("Download {file}", { file: entry.name })}
                  disabled={activating !== null}
                  onClick={() => onActivate("download")}
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("Download")}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

export interface EidosFileEntrySurfaceProps {
  entry: FileEntry
  className?: string
  compact?: boolean
  showActions?: boolean
  /** Extra file-row actions that do not require Host asset capabilities. */
  trailingActions?: ReactNode
  presentation?: "file" | "cover" | "preview"
  fitContent?: boolean
  onPreview?: (entry: FileEntry) => void
  onPreviewClose?: () => void
  onPrevious?: () => void
  onNext?: () => void
}

const UNAVAILABLE_ATTACHMENT_SOURCE: EidosFileAttachmentSourceSnapshot = {
  state: "unavailable",
}

function drawEntryCover(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  fitContent: boolean,
  mobile: boolean
): void {
  const dimensions = eidosFileCanvasImageSourceDimensions(source)
  const bounds = canvas.getBoundingClientRect()
  if (!dimensions || bounds.width <= 0 || bounds.height <= 0) return
  // Match phone pixels for small covers without allocating oversized tablet canvases.
  const maxScale = mobile
    ? Math.max(2, Math.min(4, 1024 / Math.max(bounds.width, bounds.height)))
    : 2
  const scale = Math.max(
    1,
    Math.min(maxScale, globalThis.devicePixelRatio || 1)
  )
  const targetWidth = Math.max(1, Math.round(bounds.width * scale))
  const targetHeight = Math.max(1, Math.round(bounds.height * scale))
  if (canvas.width !== targetWidth) canvas.width = targetWidth
  if (canvas.height !== targetHeight) canvas.height = targetHeight
  const context = canvas.getContext("2d")
  if (!context) return
  if (mobile) context.imageSmoothingQuality = "high"
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.clearRect(0, 0, bounds.width, bounds.height)
  const imageScale = fitContent
    ? Math.min(
        bounds.width / dimensions.width,
        bounds.height / dimensions.height
      )
    : Math.max(
        bounds.width / dimensions.width,
        bounds.height / dimensions.height
      )
  const width = dimensions.width * imageScale
  const height = dimensions.height * imageScale
  context.drawImage(
    source,
    (bounds.width - width) / 2,
    (bounds.height - height) / 2,
    width,
    height
  )
}

function EidosFileEntryCoverFallback({ entry }: { entry: FileEntry }) {
  return (
    <span
      className="flex min-w-0 max-w-full flex-col items-center gap-1.5 px-3 text-center"
      role="img"
      aria-label={entry.name}
      title={entry.name}
    >
      <EidosFileMediaIcon mediaType={entry.mediaType} className="h-5 w-5" />
      <span className="w-full truncate text-[11px]">{entry.name}</span>
    </span>
  )
}

function EidosFileDecodedEntryCoverSurface({
  entry,
  fitContent = false,
  className,
  size = 512,
  iconOnly = false,
}: {
  entry: FileEntry
  fitContent?: boolean
  className?: string
  size?: EidosFileThumbnailSize
  iconOnly?: boolean
}) {
  const { assetPresenter, assetSession, interactionMode } = useEidosFileUI()
  const stableEntry = useMemo(
    () => entry,
    [entry.id, entry.mediaType, entry.name, entry.size, entry.uri]
  )
  const cache = sharedEidosFileAttachmentSourceCache(
    assetSession,
    assetPresenter,
    size
  )
  const subscribe = useCallback(
    (listener: () => void) =>
      cache?.subscribe(stableEntry, listener) ?? (() => undefined),
    [cache, stableEntry]
  )
  const getSnapshot = useCallback(
    () => cache?.snapshot(stableEntry) ?? UNAVAILABLE_ATTACHMENT_SOURCE,
    [cache, stableEntry]
  )
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const source = snapshot.source
    if (!canvas || !source) return
    const draw = () =>
      drawEntryCover(canvas, source, fitContent, interactionMode === "mobile")
    draw()
    if (typeof ResizeObserver === "undefined") {
      globalThis.addEventListener("resize", draw)
      return () => globalThis.removeEventListener("resize", draw)
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [fitContent, snapshot.source, interactionMode])

  return (
    <div
      className={cn(
        "flex h-full w-full items-center justify-center overflow-hidden bg-muted text-muted-foreground",
        className
      )}
    >
      {snapshot.source ? (
        <canvas
          ref={canvasRef}
          className="h-full w-full"
          role="img"
          aria-label={entry.name}
        />
      ) : snapshot.state === "loading" ? (
        <LoaderCircle
          aria-label={entry.name}
          className="h-5 w-5 animate-spin"
        />
      ) : iconOnly ? (
        <EidosFileMediaIcon mediaType={entry.mediaType} />
      ) : (
        <EidosFileEntryCoverFallback entry={entry} />
      )}
    </div>
  )
}

function EidosFileLeasedEntryCoverSurface({
  entry,
  fitContent = false,
  className,
}: {
  entry: FileEntry
  fitContent?: boolean
  className?: string
}) {
  const { assetPresenter, assetSession } = useEidosFileUI()
  const thumbnail = useThumbnailLease(entry, "thumbnail", true, 512)
  let preview: ReactNode = null
  if (thumbnail.lease && assetPresenter && assetSession) {
    try {
      preview = assetPresenter.renderImage({
        sessionId: assetSession.state.sessionId,
        lease: thumbnail.lease,
        altText: entry.name,
      })
    } catch {
      preview = null
    }
  }
  return (
    <div
      className={cn(
        "flex h-full w-full items-center justify-center overflow-hidden bg-muted text-muted-foreground",
        fitContent
          ? "[&>img]:h-full [&>img]:w-full [&>img]:object-contain"
          : "[&>img]:h-full [&>img]:w-full [&>img]:object-cover",
        className
      )}
    >
      {preview ??
        (thumbnail.pending ? (
          <LoaderCircle
            aria-label={entry.name}
            className="h-5 w-5 animate-spin"
          />
        ) : (
          <EidosFileEntryCoverFallback entry={entry} />
        ))}
    </div>
  )
}

export function EidosFileEntryCoverSurface({
  entry,
  fitContent = false,
  className,
}: {
  entry: FileEntry
  fitContent?: boolean
  className?: string
}) {
  const { assetPresenter } = useEidosFileUI()
  return assetPresenter?.loadImage ? (
    <EidosFileDecodedEntryCoverSurface
      entry={entry}
      fitContent={fitContent}
      className={className}
    />
  ) : (
    <EidosFileLeasedEntryCoverSurface
      entry={entry}
      fitContent={fitContent}
      className={className}
    />
  )
}

/**
 * Renders one File entry without interpreting or dereferencing its canonical
 * URI. Preview and activation consume Host-issued leases exclusively.
 */
export function EidosFileEntrySurface({
  entry,
  className,
  compact = false,
  showActions = true,
  trailingActions,
  presentation = "file",
  fitContent = presentation === "file",
  onPreview,
  onPreviewClose,
  onPrevious,
  onNext,
}: EidosFileEntrySurfaceProps) {
  const { assetPresenter, assetSession, translate: t } = useEidosFileUI()
  const thumbnail = useThumbnailLease(
    entry,
    "thumbnail",
    presentation === "file" && !assetPresenter?.loadImage
  )
  const [activationError, setActivationError] = useState<string | null>(null)
  const [activating, setActivating] = useState<"open" | "download" | null>(null)
  const [previewOpen, setPreviewOpen] = useState(presentation === "preview")

  useEffect(() => {
    if (!previewOpen || (presentation !== "preview" && !onPrevious && !onNext))
      return
    const handle = (event: KeyboardEvent) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.target instanceof Element &&
          event.target.closest(
            "input, textarea, select, [contenteditable=true], video, audio"
          ))
      )
        return
      const action =
        event.key === "ArrowLeft"
          ? onPrevious
          : event.key === "ArrowRight"
            ? onNext
            : undefined
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
      event.preventDefault()
      event.stopPropagation()
      action?.()
    }
    document.addEventListener("keydown", handle, true)
    return () => document.removeEventListener("keydown", handle, true)
  }, [previewOpen, presentation, onPrevious, onNext])

  const activate = useCallback(
    async (action: "open" | "download") => {
      const purpose = action === "download" ? "download" : "preview"
      if (
        !assetPresenter ||
        !eidosFileAssetResolutionAllowed(assetSession, entry, purpose)
      ) {
        return
      }
      setActivating(action)
      setActivationError(null)
      try {
        await activateEidosFileAsset(
          assetSession,
          assetPresenter,
          entry,
          action
        )
      } catch (error) {
        setActivationError(
          error instanceof Error ? error.message : t("Asset unavailable")
        )
      } finally {
        setActivating(null)
      }
    },
    [assetPresenter, assetSession, entry, t]
  )

  let preview: ReactNode = null
  if (thumbnail.lease && assetPresenter && assetSession) {
    try {
      preview = assetPresenter.renderImage({
        sessionId: assetSession.state.sessionId,
        lease: thumbnail.lease,
        altText: entry.name,
      })
    } catch {
      preview = null
    }
  }

  const canOpen =
    assetPresenter !== undefined &&
    eidosFileAssetResolutionAllowed(assetSession, entry, "preview")
  const canDownload =
    assetPresenter !== undefined &&
    eidosFileAssetResolutionAllowed(assetSession, entry, "download")
  const thumbnailPreviewAllowed =
    eidosFileHasThumbnail(entry) &&
    assetPresenter !== undefined &&
    eidosFileAssetResolutionAllowed(assetSession, entry, "thumbnail")
  const canPreview = thumbnailPreviewAllowed || canOpen || canDownload
  const assetError =
    activationError ??
    (entry.mediaType.toLowerCase().startsWith("image/")
      ? thumbnail.error
      : null)

  if (presentation === "cover" || presentation === "preview") {
    return (
      <>
        {presentation === "cover" ? (
          <button
            type="button"
            data-eidos-file-entry-cover
            className={cn(
              "block aspect-square w-full cursor-pointer overflow-hidden bg-transparent p-0 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              className
            )}
            aria-label={t("Preview {file}", { file: entry.name })}
            disabled={!canPreview}
            onClick={() =>
              onPreview ? onPreview(entry) : setPreviewOpen(true)
            }
          >
            <EidosFileEntryCoverSurface
              entry={entry}
              fitContent={fitContent}
              className="bg-transparent"
            />
          </button>
        ) : null}
        {previewOpen ? (
          <EidosFileEntryPreviewDialog
            entry={entry}
            open={previewOpen}
            onOpenChange={(open) => {
              setPreviewOpen(open)
              if (!open) onPreviewClose?.()
            }}
            thumbnail={thumbnail}
            canOpen={canOpen}
            canDownload={canDownload}
            activating={activating}
            activationError={activationError}
            onActivate={(action) => void activate(action)}
            onPrevious={onPrevious}
            onNext={onNext}
            stableViewport={presentation === "preview"}
          />
        ) : null}
      </>
    )
  }

  const thumbnailBadge = (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded bg-muted text-muted-foreground",
        compact ? "h-7 w-7" : "h-8 w-8"
      )}
    >
      {assetPresenter?.loadImage ? (
        <EidosFileDecodedEntryCoverSurface
          entry={entry}
          fitContent={fitContent}
          size={128}
          iconOnly
        />
      ) : (
        (preview ??
        (thumbnail.pending ? (
          <LoaderCircle
            aria-label={t("Loading preview")}
            className="h-4 w-4 animate-spin"
          />
        ) : (
          <EidosFileMediaIcon mediaType={entry.mediaType} />
        )))
      )}
    </span>
  )
  const identityText = (
    <div className="min-w-0 flex-1 text-left">
      <div className="truncate text-xs font-medium" title={entry.name}>
        {entry.name}
      </div>
      {compact && assetError ? (
        <p
          role="status"
          className="truncate text-[11px] text-destructive"
          title={assetError}
        >
          {t("Preview unavailable")}
        </p>
      ) : (
        <div
          className="truncate text-[11px] text-muted-foreground"
          title={`${entry.mediaType} · ${formattedSize(entry.size)}`}
        >
          {compact
            ? formattedSize(entry.size)
            : `${entry.mediaType} · ${formattedSize(entry.size)}`}
        </div>
      )}
    </div>
  )
  const trigger = canPreview ? (
    <button
      type="button"
      aria-label={t("Preview {file}", { file: entry.name })}
      className={cn(
        "flex min-w-0 flex-1 cursor-pointer items-center rounded outline-hidden focus-visible:ring-1 focus-visible:ring-ring",
        compact ? "gap-1.5" : "gap-2"
      )}
      onClick={() => setPreviewOpen(true)}
    >
      {thumbnailBadge}
      {identityText}
    </button>
  ) : (
    <>
      {thumbnailBadge}
      {identityText}
    </>
  )
  const actions =
    showActions && (canOpen || canDownload || trailingActions) ? (
      <div
        className={cn(
          "flex shrink-0 items-center",
          compact &&
            "opacity-0 transition-opacity group-hover/file:opacity-100 group-focus-within/file:opacity-100 [@media(hover:none)]:opacity-100"
        )}
      >
        {canOpen ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={activating !== null}
            aria-label={t("Open {file}", { file: entry.name })}
            onClick={() => void activate("open")}
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </Button>
        ) : null}
        {canDownload ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={activating !== null}
            aria-label={t("Download {file}", { file: entry.name })}
            onClick={() => void activate("download")}
          >
            <Download className="h-3.5 w-3.5" />
          </Button>
        ) : null}
        {trailingActions}
      </div>
    ) : null

  return (
    <div
      className={cn(
        "group/file flex min-w-0 rounded-md",
        compact
          ? "items-center gap-1.5 py-0.5"
          : "flex-col border border-border p-2",
        className
      )}
    >
      {compact ? (
        <>
          {trigger}
          {actions}
        </>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          {trigger}
          {actions}
        </div>
      )}
      {!compact ? (
        <>
          <details className="text-[11px] text-muted-foreground">
            <summary className="cursor-pointer select-none">
              {t("File URI")}
            </summary>
            <div className="mt-1 flex min-w-0 items-center gap-1">
              <code className="min-w-0 flex-1 select-all break-all rounded bg-muted px-1 py-0.5">
                {entry.uri}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0"
                aria-label={t("Copy file URI")}
                onClick={() => {
                  if (typeof navigator !== "undefined") {
                    void navigator.clipboard?.writeText(entry.uri)
                  }
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
          </details>
          {assetError ? (
            <p role="status" className="text-[11px] text-destructive">
              {assetError}
            </p>
          ) : null}
        </>
      ) : null}
      {canPreview ? (
        <EidosFileEntryPreviewDialog
          entry={entry}
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          thumbnail={thumbnail}
          canOpen={canOpen}
          canDownload={canDownload}
          activating={activating}
          activationError={activationError}
          onActivate={(action) => void activate(action)}
        />
      ) : null}
    </div>
  )
}
