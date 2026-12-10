import { describe, expect, it } from "vitest"
import { createEidosFileUuid } from "./identifiers"
import {
  baselineRowIdSeekBound,
  baselineViewRowOrderKey,
  isValidViewRowOrderKey,
  orderKeyBetween,
  orderKeysBetween,
  VIEW_ROW_ORDER_KEY_MAX_BYTES,
} from "./view-row-order"

describe("view-row-order fractional indexing and baseline keys", () => {
  it("derives valid, order-preserving baseline keys from UUIDv7s", () => {
    const ids = Array.from({ length: 50 }, (_, index) =>
      createEidosFileUuid(1_760_000_000_000 + index * 10)
    ).sort()
    const keys = ids.map(baselineViewRowOrderKey)
    for (let i = 0; i < keys.length; i += 1) {
      expect(keys[i]!.length).toBe(34)
      expect(isValidViewRowOrderKey(keys[i])).toBe(true)
      if (i > 0) {
        expect(keys[i - 1]! < keys[i]!).toBe(true)
      }
    }
  })

  it("computes prefix-minimal midpoints and handles edge prefixes and adjacent digits", () => {
    expect(orderKeyBetween(null, null)).toBe("V")
    expect(orderKeyBetween("V", "V")).toBeNull()
    expect(orderKeyBetween("W", "V")).toBeNull()

    const pairs: Array<[string | null, string | null]> = [
      [null, "1"],
      [null, "01"],
      [null, "0001"],
      ["z", null],
      ["zzz", null],
      ["V", "W"],
      ["V", "V01"],
      ["V", "V0001"],
      ["12z", "13"],
      ["12zzz", "13"],
      [
        "V0198c72d82b57968b16398be4b747701M",
        "V0198c72d82b57968b16398be4b747702M",
      ],
      [
        "V0198c72d82b57968b16398be4b747701M",
        "V0198c72e000000000000000000000000M",
      ],
    ]
    for (const [lower, upper] of pairs) {
      const mid = orderKeyBetween(lower, upper)
      expect(mid).not.toBeNull()
      expect(isValidViewRowOrderKey(mid)).toBe(true)
      if (lower !== null) expect(lower < mid!).toBe(true)
      if (upper !== null) expect(mid! < upper).toBe(true)
    }

    // Prefix-minimal truncation: differing at index 8 produces a short key (~10 chars)
    const shortMid = orderKeyBetween(
      "V0198c72d82b57968b16398be4b747701M",
      "V0198c72e000000000000000000000000M"
    )
    expect(shortMid!.length).toBeLessThanOrEqual(12)
  })

  it("generates balanced batches of strictly increasing keys", () => {
    const keys = orderKeysBetween("V", "W", 100)
    expect(keys).not.toBeNull()
    expect(keys!.length).toBe(100)
    for (let i = 0; i < keys!.length; i += 1) {
      expect(isValidViewRowOrderKey(keys![i])).toBe(true)
      expect("V" < keys![i]!).toBe(true)
      expect(keys![i]! < "W").toBe(true)
      expect(keys![i]!.length).toBeLessThanOrEqual(16)
      if (i > 0) expect(keys![i - 1]! < keys![i]!).toBe(true)
    }
  })

  it("handles repeated insertions at the same gap and respects max byte bound", () => {
    let lower = "V"
    const upper = "W"
    let inserted = 0
    for (let i = 0; i < 1000; i += 1) {
      const next = orderKeyBetween(lower, upper)
      if (next === null) break
      expect(isValidViewRowOrderKey(next)).toBe(true)
      expect(lower < next && next < upper).toBe(true)
      expect(next.length).toBeLessThanOrEqual(VIEW_ROW_ORDER_KEY_MAX_BYTES)
      lower = next
      inserted += 1
    }
    expect(inserted).toBeGreaterThan(200)
  })

  it("maps arbitrary cursor keys to exact baseline _id seek bounds", () => {
    const uuids = [
      "00000000-0000-7000-8000-000000000000",
      "0198c72d-82b5-7968-8000-000000000000",
      "0198c72d-82b5-7968-9fff-ffffffffffff",
      "0198c72d-82b5-7968-a000-000000000000",
      "0198c72d-82b5-7968-b163-98be4b747701",
      "0198c72d-82b5-7968-b163-98be4b747702",
      "ffffffff-ffff-7fff-bfff-ffffffffffff",
    ]
    const cursorKeys = [
      "0V",
      "U",
      "V",
      "V00000000000070008000000000000000L",
      "V00000000000070008000000000000000M",
      "V00000000000070008000000000000000N",
      "V0198c72d82b57968",
      "V0198c72d82b57968A",
      "V0198c72d82b57968Z",
      "V0198c72d82b57968g",
      "V0198c72d82b57968b16398be4b747701",
      "V0198c72d82b57968b16398be4b747701L",
      "V0198c72d82b57968b16398be4b747701M",
      "V0198c72d82b57968b16398be4b747701N",
      "Vffffffffffff7fffbfffffffffffffffM",
      "Vffffffffffff7fffbfffffffffffffffN",
      "Vg",
      "W",
      "zV",
    ]

    for (const direction of ["forward", "backward"] as const) {
      for (const cursorKey of cursorKeys) {
        const expected = uuids.filter((id) => {
          const bk = baselineViewRowOrderKey(id)
          return direction === "forward" ? bk > cursorKey : bk < cursorKey
        })
        const bound = baselineRowIdSeekBound(cursorKey, direction)
        const actual = uuids.filter((id) => {
          if (bound.kind === "all") return true
          if (bound.kind === "none") return false
          if (bound.op === ">") return id > bound.rowId
          if (bound.op === ">=") return id >= bound.rowId
          if (bound.op === "<") return id < bound.rowId
          return id <= bound.rowId
        })
        expect(actual, `direction=${direction} cursorKey=${cursorKey}`).toEqual(
          expected
        )
      }
    }
  })
})
