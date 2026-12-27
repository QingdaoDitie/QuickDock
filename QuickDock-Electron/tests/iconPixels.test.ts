import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enhanceEdges, icoPng } from '../src/main/config/iconPixels'
import { validatePrefs } from '../src/shared/prefs'
test('图标超分默认关闭，开关可保存', () => {
  assert.equal(validatePrefs({ tools: [] }).iconUpscale, false)
  assert.equal(validatePrefs({ tools: [], iconUpscale: true }).iconUpscale, true)
  assert.throws(() => validatePrefs({ tools: [], iconUpscale: 'yes' }))
})
test('放大增强保留透明区域和纯色，边缘颜色不超过预乘透明度', () => {
  const pixels = Buffer.alloc(5 * 5 * 4)
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 5; x++) {
      const alpha = [0, 30, 190, 255, 255][x]
      pixels.set([alpha, Math.round(alpha / 2), 0, alpha], 4 * (5 * y + x))
    }
  const copy = Buffer.from(pixels)
  const enhanced = enhanceEdges(pixels, 5, 5)
  assert.deepEqual(copy, pixels)
  assert.notDeepEqual(enhanced, pixels)
  for (let i = 0; i < enhanced.length; i += 4) {
    assert.ok(enhanced[i] <= enhanced[i + 3] && enhanced[i + 1] <= enhanced[i + 3])
    if (!pixels[i + 3]) assert.equal(enhanced[i + 3], 0)
  }
  const solid = Buffer.alloc(100, 128)
  assert.deepEqual(enhanceEdges(solid, 5, 5), solid)
})
test('ICO 选择最大 PNG 帧，跳过越界帧', () => {
  const data = Buffer.alloc(38 + 48)
  data.writeUInt16LE(1, 2)
  data.writeUInt16LE(2, 4)
  for (let i = 0; i < 2; i++) {
    const dir = 6 + 16 * i,
      start = 38 + 24 * i
    data.writeUInt32LE(24, dir + 8)
    data.writeUInt32LE(start, dir + 12)
    data.write('89504e470d0a1a0a', start, 'hex')
    for (const field of [16, 20]) data.writeUInt32BE(i === 0 ? 32 : 256, start + field)
  }
  assert.equal(icoPng(data)?.readUInt32BE(16), 256)
  assert.equal(icoPng(data.subarray(0, -1))?.readUInt32BE(16), 32)
  assert.equal(icoPng(data.subarray(0, 10)), undefined)
})
