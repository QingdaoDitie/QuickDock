import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { shellIconFactory } from '../src/main/platform/shellIcon'

test('Windows 外壳返回可见像素，缺失文件可回退', { skip: process.platform !== 'win32' }, () => {
  const load = shellIconFactory()
  assert.ok(load)
  const system = join(process.env.SystemRoot!, 'System32')
  const px = load(join(system, 'notepad.exe'))
  assert.ok(px && px.width >= 32 && px.height >= 32)
  assert.equal(px.data.length, px.width * px.height * 4)
  assert.ok(px.data.some((v, i) => i % 4 === 3 && v > 0))
  assert.equal(load(join(system, 'QuickDock-nonexistent.lnk')), undefined)
  const forwardSlash = load(`${system.replace(/\\/g, '/')}/notepad.exe`)
  assert.ok(forwardSlash && forwardSlash.width >= 32, 'shell fallback handles forward-slash paths')
})

test('EXE 直取内嵌高清图标且不等于通用窗口图标，重复批量提取无失败', { skip: process.platform !== 'win32' }, () => {
  const load = shellIconFactory()!
  const system = join(process.env.SystemRoot!, 'System32')
  const generic = load.genericExe?.()
  assert.ok(generic, 'must expose the stock EXE icon reference')

  const candidates = [
    join(system, 'notepad.exe'),
    join(system, 'cmd.exe'),
    join(process.env.SystemRoot!, 'explorer.exe'),
    join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ].filter((file) => existsSync(file))
  assert.ok(candidates.length >= 3)

  for (let round = 0; round < 10; round++) {
    const results = candidates.map((file) => load(file, 0) ?? load(file))
    for (const px of results) {
      assert.ok(px && px.width >= 32, 'embedded or shell icon must resolve')
      assert.equal(px.data.length, px.width * px.height * 4)
    }
  }
  // At least one embedded icon differs clearly from the stock window icon.
  const differsFromGeneric = (px?: { data: Buffer; width: number; height: number }) =>
    !!px &&
    (px.width !== generic.width ||
      px.height !== generic.height ||
      px.data.some((v, i) => i % 4 !== 3 && Math.abs(v - (generic.data[i] ?? 0)) > 32))
  assert.ok(candidates.some((file) => differsFromGeneric(load(file, 0))))
})
