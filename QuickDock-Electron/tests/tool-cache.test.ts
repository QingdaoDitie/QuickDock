import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolIcons } from '../src/main/config/toolIcons'

const image = (name: string) => 'data:image/png;base64,' + Buffer.from(name).toString('base64')
const path = 'D:/Tools/Example.exe'
test('工具缓存合并并发读取，跨启动复用，刷新后更新原图和增强图', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qd-cache-'))
  let calls = 0
  const create = () =>
    new ToolIcons(
      dir,
      async () => image('frame' + ++calls),
      (s) => s + ' enhanced',
      (b) => b.toString().startsWith('frame'),
    )
  const a = create()
  const [normal, enhanced] = await Promise.all([a.get(path), a.get(path.toLowerCase(), true)])
  assert.equal(normal, image('frame1'))
  assert.equal(enhanced, normal + ' enhanced')
  const restart = create()
  assert.equal(await restart.get(path), normal)
  assert.equal(calls, 1)
  await restart.refresh([path], true)
  assert.equal(await restart.get(path, true), image('frame2') + ' enhanced')
  assert.equal(await create().get(path), image('frame2'))
  assert.equal(calls, 2)
  const files = await readdir(dir)
  assert.equal(files.length, 1)
  await writeFile(join(dir, files[0]), 'bad')
  assert.equal(await create().get(path), image('frame3'))
})

test('工具图标读取失败可重试，刷新失败保留上次原图', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qd-cache-'))
  let valid = false
  const icons = new ToolIcons(
    dir,
    async () => (valid ? image('ok') : ''),
    (s) => s,
    () => true,
  )
  assert.equal(await icons.get(path), '')
  valid = true
  assert.equal(await icons.get(path), image('ok'))
  valid = false
  await icons.refresh([path], false)
  assert.equal(await icons.get(path), image('ok'))
})
