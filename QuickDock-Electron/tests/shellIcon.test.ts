import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { shellIconFactory } from '../src/main/platform/shellIcon'

test('Windows 外壳返回可见像素，缺失文件可回退', { skip: process.platform !== 'win32' }, async () => {
  const load = shellIconFactory()
  assert.ok(load)
  const system = join(process.env.SystemRoot!, 'System32')
  const px = await load(join(system, 'notepad.exe'))
  assert.ok(px && px.width >= 32 && px.height >= 32)
  assert.equal(px.data.length, px.width * px.height * 4)
  assert.ok(px.data.some((v, i) => i % 4 === 3 && v > 0))
  assert.equal(await load(join(system, 'QuickDock-nonexistent.lnk')), undefined)
})
