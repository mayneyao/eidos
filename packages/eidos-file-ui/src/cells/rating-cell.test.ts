import { GridCellKind } from "@glideapps/glide-data-grid"
import { describe, expect, it, vi } from "vitest"

import ratingRenderer, { type RatingCell } from "./rating-cell"

describe("RatingCell paste", () => {
  const data: RatingCell["data"] = { kind: "rating-cell", rating: 3 }

  it("accepts only whole ratings in the Grid range", () => {
    expect(ratingRenderer.onPaste?.("5", data)).toMatchObject({ rating: 5 })
    expect(ratingRenderer.onPaste?.("3.5", data)).toMatchObject({ rating: 3 })
    expect(ratingRenderer.onPaste?.("9", data)).toMatchObject({ rating: 3 })
    expect(ratingRenderer.onPaste?.("invalid", data)).toMatchObject({
      rating: 3,
    })
  })
})

describe("Grid inline ratings", () => {
  const cell: RatingCell = {
    kind: GridCellKind.Custom,
    data: { kind: "rating-cell", rating: 3 },
    allowOverlay: false,
    copyData: "3",
  }
  type Click = Parameters<NonNullable<typeof ratingRenderer.onClick>>[0]
  function click(posX: number, overrides: Partial<Click> = {}) {
    return ratingRenderer.onClick?.({
      cell,
      posX,
      posY: 18,
      bounds: { width: 180, height: 36 },
      theme: { cellHorizontalPadding: 8 },
      button: 0,
      preventDefault: vi.fn(),
      ...overrides,
    } as Click)
  }

  it("sets the pointed star and clears a repeat click without a popup", () => {
    expect(ratingRenderer.provideEditor).toBeUndefined()
    expect(click(78)).toMatchObject({
      copyData: "4",
      data: { rating: 4, empty: false },
    })
    expect(click(58)).toMatchObject({
      copyData: "",
      data: { rating: 0, empty: true },
    })
    const data = { ...cell.data, nullable: false, maximum: 3 }
    expect(click(58, { cell: { ...cell, data } })).toMatchObject({
      copyData: "0",
      data: { rating: 0, empty: false },
    })
    expect(click(78, { cell: { ...cell, data } })).toBeUndefined()
  })
  it("leaves selection gestures, empty space and read-only cells alone", () => {
    expect(click(120)).toBeUndefined()
    expect(click(19, { shiftKey: true })).toBeUndefined()
    expect(click(19, { button: 2 })).toBeUndefined()
    expect(click(19, { cell: { ...cell, readonly: true } })).toBeUndefined()
  })
})
