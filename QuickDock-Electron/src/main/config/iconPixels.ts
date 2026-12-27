// Prefer the largest embedded PNG in multi-size ICO files. Legacy DIB icons use the OS decoder.
export function icoPng(data: Buffer) {
  if (data.length < 6 || data.readUInt32LE(0) !== 65536) return
  const count = data.readUInt16LE(4)
  if (count > 256 || data.length < 6 + count * 16) return
  let best: Buffer | undefined,
    size = 0
  for (let i = 6; i < 6 + count * 16; i += 16) {
    const length = data.readUInt32LE(i + 8),
      start = data.readUInt32LE(i + 12)
    if (length < 24 || start + length > data.length || start < 6 + count * 16) continue
    const png = data.subarray(start, start + length)
    if (png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(4) !== 0x0d0a1a0a) continue
    const width = png.readUInt32BE(16)
    if (width > size && width <= 256 && width === png.readUInt32BE(20)) {
      best = png
      size = width
    }
  }
  return best
}

// On Windows NativeImage bitmaps use premultiplied BGRA. Apply a limited
// high-pass correction after resampling, with alpha included in the edge mask.
export function enhanceEdges(input: Buffer, width: number, height: number) {
  const out = Buffer.from(input)
  const stride = width * 4
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * stride + x * 4
      if (!input[i + 3]) continue
      let edge = 0
      for (let j = i; j < i + 4; j++) {
        edge = Math.max(
          edge,
          Math.abs(input[j - 4] - input[j + 4]),
          Math.abs(input[j - stride] - input[j + stride]),
        )
      }
      if (edge < 6) continue
      const strength = Math.min(1.15, (edge - 6) / 80)
      for (let j = i + 3; j >= i; j--) {
        const mean = (input[j - 4] + input[j + 4] + input[j - stride] + input[j + stride]) / 4
        const detail = Math.max(-18, Math.min(18, (input[j] - mean) * strength))
        const limit = j === i + 3 ? 255 : out[i + 3]
        out[j] = Math.min(limit, Math.max(0, Math.round(input[j] + detail)))
      }
    }
  }
  return out
}
