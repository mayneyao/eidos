import { describe, expect, it } from "vitest"
import { detectRasterMimeType, getImageDimensions } from "./image-dimensions"

function makePng(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24)
  // PNG signature
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  // IHDR length = 13
  buf.set([0x00, 0x00, 0x00, 0x0d], 8)
  // "IHDR"
  buf.set([0x49, 0x48, 0x44, 0x52], 12)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

function makeGif(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(10)
  buf.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0) // GIF89a
  const view = new DataView(buf.buffer)
  view.setUint16(6, width, true)
  view.setUint16(8, height, true)
  return buf
}

function makeJpeg(width: number, height: number): Uint8Array {
  // SOI + SOF0 marker (0xFF 0xC0), length 11, precision 8, height (BE), width (BE)
  const buf = new Uint8Array(16)
  buf.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08], 0)
  const view = new DataView(buf.buffer)
  view.setUint16(7, height, false)
  view.setUint16(9, width, false)
  return buf
}

function makeWebpVp8x(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(30)
  // "RIFF" + size + "WEBP" + "VP8X" + chunkSize(10) + flags(4)
  buf.set([0x52, 0x49, 0x46, 0x46], 0)
  buf.set([0x57, 0x45, 0x42, 0x50], 8)
  buf.set([0x56, 0x50, 0x38, 0x58], 12)
  const w = width - 1
  const h = height - 1
  buf[24] = w & 0xff
  buf[25] = (w >> 8) & 0xff
  buf[26] = (w >> 16) & 0xff
  buf[27] = h & 0xff
  buf[28] = (h >> 8) & 0xff
  buf[29] = (h >> 16) & 0xff
  return buf
}

describe("image-dimensions", () => {
  it("detects and parses PNG dimensions", () => {
    const png = makePng(640, 480)
    expect(detectRasterMimeType(png)).toBe("image/png")
    expect(getImageDimensions(png)).toEqual({ widthPx: 640, heightPx: 480 })
  })

  it("detects and parses GIF dimensions", () => {
    const gif = makeGif(320, 200)
    expect(detectRasterMimeType(gif)).toBe("image/gif")
    expect(getImageDimensions(gif)).toEqual({ widthPx: 320, heightPx: 200 })
  })

  it("detects and parses JPEG dimensions", () => {
    const jpeg = makeJpeg(1024, 768)
    expect(detectRasterMimeType(jpeg)).toBe("image/jpeg")
    expect(getImageDimensions(jpeg)).toEqual({ widthPx: 1024, heightPx: 768 })
  })

  it("detects and parses WebP VP8X dimensions", () => {
    const webp = makeWebpVp8x(800, 600)
    expect(detectRasterMimeType(webp)).toBe("image/webp")
    expect(getImageDimensions(webp)).toEqual({ widthPx: 800, heightPx: 600 })
  })

  it("returns undefined for unknown or truncated data", () => {
    const junk = new Uint8Array([1, 2, 3, 4])
    expect(detectRasterMimeType(junk)).toBeUndefined()
    expect(getImageDimensions(junk)).toBeUndefined()
  })
})
