import type {
  CustomCell,
  CustomRenderer,
  Item,
} from "@glideapps/glide-data-grid"
import { GridCellKind } from "@glideapps/glide-data-grid"

interface RatingCellProps {
  readonly kind: "rating-cell"
  readonly rating: number
}

export type RatingCell = CustomCell<RatingCellProps>

const starPoints = [
  [50, 5],
  [61.23, 39.55],
  [97.55, 39.55],
  [68.16, 60.9],
  [79.39, 95.45],
  [50, 74.1],
  [20.61, 95.45],
  [31.84, 60.9],
  [2.45, 39.55],
  [38.77, 39.55],
]

function pathStar(ctx: CanvasRenderingContext2D, center: Item, size: number) {
  let moved = false
  for (const p of starPoints) {
    const x = (p[0] - 50) * (size / 100) + center[0]
    const y = (p[1] - 50) * (size / 100) + center[1]

    if (moved) {
      ctx.lineTo(x, y)
    } else {
      ctx.moveTo(x, y)
      moved = true
    }
  }

  ctx.closePath()
}

// Read metadata supplied by the Grid adapter. Older host cells use five stars.
function config(data: RatingCellProps) {
  const maximum =
    "maximum" in data && typeof data.maximum === "number" ? data.maximum : 5
  return { maximum, nullable: !("nullable" in data) || data.nullable !== false }
}

export function changeRating(
  cell: RatingCell,
  next: number
): RatingCell | undefined {
  const { maximum, nullable } = config(cell.data)
  if (cell.readonly || !Number.isInteger(next) || next < 0 || next > maximum)
    return
  const clear = next === cell.data.rating || next === 0
  const rating = clear ? 0 : next
  const data = { ...cell.data, rating, empty: clear && nullable }
  return { ...cell, data, copyData: data.empty ? "" : String(rating) }
}

function starAt(
  x: number,
  y: number,
  width: number,
  height: number,
  padding: number,
  maximum: number
) {
  const step = Math.min(20, (width - 2 * padding) / maximum)
  if (
    step <= 0 ||
    Math.abs(y - height / 2) > 12 ||
    x < padding ||
    x >= padding + step * maximum
  )
    return
  return Math.floor((x - padding) / step) + 1
}

const renderer: CustomRenderer<RatingCell> = {
  kind: GridCellKind.Custom,
  isMatch: (cell: CustomCell): cell is RatingCell =>
    (cell.data as { kind?: string }).kind === "rating-cell",
  needsHover: true,
  needsHoverPosition: true,
  draw: ({ ctx, theme, rect, hoverX, hoverY }, cell) => {
    const { rating } = cell.data
    const { maximum } = config(cell.data)
    const padding = theme.cellHorizontalPadding
    const step = Math.min(20, (rect.width - 2 * padding) / maximum)
    if (step <= 0) return true
    const preview =
      !cell.readonly && hoverX !== undefined && hoverY !== undefined
        ? starAt(hoverX, hoverY, rect.width, rect.height, padding, maximum)
        : undefined
    ctx.save()
    ctx.fillStyle = preview ? theme.accentColor : theme.textDark
    ctx.strokeStyle = theme.textMedium
    ctx.lineWidth = 1.25
    ctx.lineJoin = "round"
    for (let index = 0; index < maximum; index++) {
      ctx.beginPath()
      pathStar(
        ctx,
        [rect.x + padding + (index + 0.5) * step, rect.y + rect.height / 2],
        Math.min(16, step * 0.85)
      )
      if (index < (preview ?? rating)) ctx.fill()
      else if (hoverX !== undefined && !cell.readonly) ctx.stroke()
    }
    ctx.restore()
    return true
  },
  onClick: ({
    cell,
    posX,
    posY,
    bounds,
    theme,
    button,
    shiftKey,
    metaKey,
    ctrlKey,
    isDoubleClick,
    preventDefault,
  }) => {
    if (
      cell.readonly ||
      button !== 0 ||
      shiftKey ||
      metaKey ||
      ctrlKey ||
      isDoubleClick
    )
      return
    const star = starAt(
      posX,
      posY,
      bounds.width,
      bounds.height,
      theme.cellHorizontalPadding,
      config(cell.data).maximum
    )
    if (!star) return
    preventDefault()
    return changeRating(cell, star)
  },
  onPaste: (val, d) => {
    const num = Number(val.trim())
    if (!Number.isInteger(num) || num < 0 || num > config(d).maximum) return d
    return { ...d, rating: num, empty: !val.trim() && config(d).nullable }
  },
  onDelete: (cell) => changeRating(cell, 0),
}
export default renderer
