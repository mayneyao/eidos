export interface ImageDimensions {
  widthPx: number
  heightPx: number
}

export const SUPPORTED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const

export type SupportedImageMimeType = (typeof SUPPORTED_IMAGE_MIME_TYPES)[number]

export function detectRasterMimeType(
  bytes: Uint8Array
): SupportedImageMimeType | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png"
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg"
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif"
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp"
  }
  return undefined
}

export function getImageDimensions(
  bytes: Uint8Array,
  mimeType?: string
): ImageDimensions | undefined {
  const detected = mimeType ?? detectRasterMimeType(bytes)
  switch (detected) {
    case "image/png":
      return parsePngDimensions(bytes)
    case "image/gif":
      return parseGifDimensions(bytes)
    case "image/jpeg":
      return parseJpegDimensions(bytes)
    case "image/webp":
      return parseWebpDimensions(bytes)
    default:
      return undefined
  }
}

function readUint16BE(buf: Uint8Array, offset: number): number {
  return (buf[offset]! << 8) | buf[offset + 1]!
}

function readUint16LE(buf: Uint8Array, offset: number): number {
  return buf[offset]! | (buf[offset + 1]! << 8)
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) >>> 0) +
    (buf[offset + 1]! << 16) +
    (buf[offset + 2]! << 8) +
    buf[offset + 3]!
  )
}

function parsePngDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  if (bytes.length < 24) return undefined
  if (detectRasterMimeType(bytes) !== "image/png") return undefined
  // IHDR chunk starts at offset 12 ("IHDR"), width at 16, height at 20
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return undefined
  }
  const widthPx = readUint32BE(bytes, 16)
  const heightPx = readUint32BE(bytes, 20)
  return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx } : undefined
}

function parseGifDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  if (bytes.length < 10) return undefined
  if (detectRasterMimeType(bytes) !== "image/gif") return undefined
  const widthPx = readUint16LE(bytes, 6)
  const heightPx = readUint16LE(bytes, 8)
  return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx } : undefined
}

function parseJpegDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  if (bytes.length < 4 || detectRasterMimeType(bytes) !== "image/jpeg") {
    return undefined
  }
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++
      continue
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++
    if (offset >= bytes.length) break
    const marker = bytes[offset++]!
    // Standalone markers without length
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue
    }
    if (offset + 1 >= bytes.length) break
    const segmentLength = readUint16BE(bytes, offset)
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (isSof && segmentLength >= 7) {
      const heightPx = readUint16BE(bytes, offset + 3)
      const widthPx = readUint16BE(bytes, offset + 5)
      return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx } : undefined
    }
    offset += segmentLength
  }
  return undefined
}

function parseWebpDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  if (bytes.length < 30 || detectRasterMimeType(bytes) !== "image/webp") {
    return undefined
  }
  const chunk = String.fromCharCode(
    bytes[12]!,
    bytes[13]!,
    bytes[14]!,
    bytes[15]!
  )
  if (chunk === "VP8 " && bytes.length >= 30) {
    // Key frame start code 0x9d 0x01 0x2a at offset 23
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return undefined
    }
    const widthPx = readUint16LE(bytes, 26) & 0x3fff
    const heightPx = readUint16LE(bytes, 28) & 0x3fff
    return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx } : undefined
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    if (bytes[20] !== 0x2f) return undefined
    const bits =
      bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)
    const widthPx = (bits & 0x3fff) + 1
    const heightPx = ((bits >>> 14) & 0x3fff) + 1
    return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx } : undefined
  }
  if (chunk === "VP8X" && bytes.length >= 30) {
    const widthPx = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16))
    const heightPx = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16))
    return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx } : undefined
  }
  return undefined
}
