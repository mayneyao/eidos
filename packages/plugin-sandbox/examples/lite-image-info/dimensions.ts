function dimensions(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer)
  const n = bytes.length
  const tag = (at: number, text: string) =>
    String.fromCharCode(...bytes.subarray(at, at + text.length)) === text
  const le16 = (at: number) => view.getUint16(at, true)
  const le24 = (at: number) => le16(at) + bytes[at + 2] * 65536
  if (
    n >= 33 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    tag(12, "IHDR")
  )
    return { width: view.getUint32(16), height: view.getUint32(20) }

  if (n >= 10 && (tag(0, "GIF87a") || tag(0, "GIF89a")))
    return { width: le16(6), height: le16(8) }

  if (n >= 25 && tag(0, "RIFF") && tag(8, "WEBP")) {
    const length = view.getUint32(16, true)
    if (length + 12 > view.getUint32(4, true)) return
    if (tag(12, "VP8L") && length >= 5 && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true)
      return {
        width: 1 + (bits & 0x3fff),
        height: 1 + ((bits >>> 14) & 0x3fff),
      }
    }
    if (n < 30 || length < 10) return
    if (tag(12, "VP8X")) return { width: 1 + le24(24), height: 1 + le24(27) }
    if (tag(12, "VP8 ") && tag(23, "\x9d\x01\x2a"))
      return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff }
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // Skip complete marker segments (including EXIF and ICC), never scan entropy data.
    let offset = 2
    while (offset < n && bytes[offset] === 0xff) {
      while (bytes[offset] === 0xff) offset++
      const marker = bytes[offset++]
      if (marker === 0xda || marker === 0xd9 || offset + 2 > n) return
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue
      const size = view.getUint16(offset)
      if (size < 2 || offset + size > n) return
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker)
      ) {
        if (size < 11) return
        return {
          width: view.getUint16(offset + 5),
          height: view.getUint16(offset + 3),
        }
      }
      offset += size
    }
  }

  if (n >= 26 && tag(0, "BM")) {
    const dib = view.getUint32(14, true)
    if (dib === 12) return { width: le16(18), height: le16(20) }
    if (dib >= 40)
      return {
        width: view.getInt32(18, true),
        height: Math.abs(view.getInt32(22, true)),
      }
  }
  if (n >= 22 && view.getUint32(0) === 0x00000100) {
    const end = 6 + 16 * le16(4)
    if (end > n) return
    let largest = { width: 0, height: 0 }
    for (let i = 6; i < end; i += 16) {
      const width = bytes[i] || 256,
        height = bytes[i + 1] || 256
      if (width * height > largest.width * largest.height)
        largest = { width, height }
    }
    return largest
  }
}

globalThis.onmessage = (
  event: MessageEvent<{ file: { header: number[] } }>
) => {
  const result = dimensions(new Uint8Array(event.data.file.header))
  postMessage(
    result && result.width > 0 && result.height > 0
      ? result
      : {
          error:
            "Invalid or unsupported image, or dimensions not found in the first 64 KiB",
        }
  )
}
export {}
