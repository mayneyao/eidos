import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react"
import type { DataEditorRef, GridSelection } from "@glideapps/glide-data-grid"

export interface RowDrop {
  anchor: number
  after: boolean
}

// CompactSelection enumerates indices in ascending display order.
function countBefore(indices: number[], boundary: number) {
  let low = 0
  let high = indices.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (indices[middle]! < boundary) low = middle + 1
    else high = middle
  }
  return low
}

export function insertionIndex(indices: number[], drop: RowDrop) {
  const boundary = drop.anchor + Number(drop.after)
  return boundary - countBefore(indices, boundary)
}

export function canDropRows(indices: number[], drop: RowDrop) {
  if (
    !indices.length ||
    indices[countBefore(indices, drop.anchor)] === drop.anchor
  )
    return false
  const start = insertionIndex(indices, drop)
  return (
    indices[0] !== start ||
    indices[indices.length - 1] !== start + indices.length - 1
  )
}

export function useGridRowDrag(options: {
  enabled: boolean
  scope: string
  grid: RefObject<DataEditorRef | null>
  selection: RefObject<GridSelection | null>
  visibleRow: { readonly current: number }
  rowCount: number
  onDrop(indices: number[], drop: RowDrop, selection?: GridSelection): void
  restoreSelection(selection: GridSelection): void
}) {
  const [line, setLine] = useState<number | null>(null)
  const [preview, setPreview] = useState<{
    indices: number[]
    total: number
  } | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const cleanup = useRef<(() => void) | null>(null)
  const handled = useRef(false)
  useEffect(
    () => () => cleanup.current?.(),
    [options.scope, options.enabled, options.rowCount]
  )

  function onMouseDownCapture(event: MouseEvent<HTMLDivElement>) {
    handled.current = false
    if (!options.enabled || event.button !== 0) return
    const surface = event.currentTarget
    const canvas = surface.querySelector("canvas")
    const scroll = surface.querySelector<HTMLElement>(".dvn-scroller")
    if (
      !canvas ||
      !scroll ||
      !(event.target instanceof Node) ||
      !scroll.contains(event.target)
    )
      return
    const marker = options.grid.current?.getBounds(
      -1,
      options.visibleRow.current
    )
    if (
      !marker ||
      event.clientX < marker.x ||
      event.clientX >= marker.x + marker.width
    )
      return
    const header = options.grid.current?.getBounds(-1, -1)
    const startY = event.clientY
    // Glide includes the one-pixel grid border in each reported cell's bounds.
    const index =
      options.visibleRow.current +
      Math.floor((startY - marker.y) / (marker.height - 1))
    if (
      !header ||
      startY < header.y + header.height ||
      index < 0 ||
      index >= options.rowCount
    )
      return
    cleanup.current?.()
    const selection = options.selection.current ?? undefined
    const indices = selection?.rows.hasIndex(index)
      ? selection.rows.toArray()
      : [index]
    let active = false
    let x = event.clientX
    let y = startY
    let animation = 0
    let drop: RowDrop | null = null
    let boundary: number | null = null
    const controller = new AbortController()
    const listeners = { capture: true, signal: controller.signal }
    function finish() {
      controller.abort()
      cancelAnimationFrame(animation)
      setLine(null)
      setPreview(null)
      cleanup.current = null
    }
    function measure(autoScroll: boolean) {
      drop = null
      boundary = null
      const reference = options.grid.current?.getBounds(
        -1,
        options.visibleRow.current
      )
      const head = options.grid.current?.getBounds(-1, -1)
      if (!reference || !head || !canvas || !scroll) return setLine(null)
      const rect = canvas.getBoundingClientRect()
      const top = head.y + head.height
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom)
        return setLine(null)
      const edge = 22
      if (autoScroll && y < top + edge)
        scroll.scrollTop -= Math.min(16, top + edge - y)
      else if (autoScroll && y > rect.bottom - edge)
        scroll.scrollTop += Math.min(16, y - rect.bottom + edge)
      const position =
        options.visibleRow.current +
        (Math.max(top, y) - reference.y) / (reference.height - 1)
      const anchor = Math.max(
        0,
        Math.min(options.rowCount - 1, Math.floor(position))
      )
      const candidate = { anchor, after: position - anchor >= 0.5 }
      const anchorBounds = options.grid.current?.getBounds(-1, anchor)
      if (!anchorBounds || !canDropRows(indices, candidate))
        return setLine(null)
      const boundaryY =
        anchorBounds.y + (candidate.after ? anchorBounds.height : 0)
      if (boundaryY < top - 1 || boundaryY > rect.bottom + 1)
        return setLine(null)
      drop = candidate
      boundary = boundaryY
      setLine(
        Math.min(rect.bottom - 2, Math.max(top, boundaryY - 1)) -
          surface.getBoundingClientRect().top
      )
    }
    function frame() {
      measure(true)
      const ghost = previewRef.current
      if (ghost) {
        const rect = surface.getBoundingClientRect()
        const width = ghost.offsetWidth
        const height = ghost.offsetHeight
        const gap = 14
        const left = x + gap + width <= rect.right ? x + gap : x - gap - width
        let top = y + gap
        if (top + height > rect.bottom) top = y - gap - height
        if (
          boundary !== null &&
          top < boundary + 6 &&
          top + height > boundary - 6
        ) {
          top =
            boundary + 6 + height <= rect.bottom
              ? boundary + 6
              : boundary - 6 - height
        }
        const dx = Math.max(0, Math.min(rect.width - width, left - rect.left))
        const dy = Math.max(0, Math.min(rect.height - height, top - rect.top))
        ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
        ghost.style.visibility = "visible"
      }
      animation = requestAnimationFrame(frame)
    }
    function cancel() {
      handled.current = true
      finish()
      if (active && selection) options.restoreSelection(selection)
    }
    window.addEventListener(
      "mousemove",
      (e) => {
        x = e.clientX
        y = e.clientY
        if (!active && Math.abs(y - startY) < 4) return
        if (!active) {
          active = true
          handled.current = true
          const sample = indices.slice(0, 3)
          if (!sample.includes(index)) sample[sample.length - 1] = index
          setPreview({ indices: sample, total: indices.length })
          if (selection) options.restoreSelection(selection)
          frame()
        }
        e.stopPropagation()
        e.preventDefault()
        measure(false)
      },
      listeners
    )
    window.addEventListener(
      "mouseup",
      (e) => {
        x = e.clientX
        y = e.clientY
        if (active) measure(false)
        const target = drop
        finish()
        if (active && target) options.onDrop(indices, target, selection)
      },
      listeners
    )
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          e.preventDefault()
          e.stopPropagation()
          cancel()
        }
      },
      listeners
    )
    window.addEventListener("blur", cancel, listeners)
    cleanup.current = () => {
      handled.current = true
      finish()
    }
  }
  function nativeMove(fallback: (start: number, end: number) => void) {
    return (start: number, end: number) => {
      if (!handled.current) fallback(start, end)
    }
  }
  return { line, preview, previewRef, onMouseDownCapture, nativeMove }
}
