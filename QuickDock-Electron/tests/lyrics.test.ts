import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLrc, findLyrics } from '../src/main/widgets/lyrics'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('歌词同步支持偏移、多时间戳、空白行与乱序', () => {
  const rows = parseLrc('[offset:+500]\n[00:12.50][00:01.500]A\n[00:02.5]B\n[00:03.50]\n[ar:artist]')
  assert.deepEqual(
    rows.map((x) => [x.time, x.text]),
    [
      [1, 'A'],
      [2, 'B'],
      [3, ''],
      [12, 'A'],
    ],
  )
})
test('优先使用本地 LRC，拒绝曲名中的路径', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'QuickDock-LRC-'))
  await writeFile(join(dir, '艺人 - 曲名.lrc'), '[00:01.00]Hello')
  const get = (title: string) => findLyrics(dir, title, '艺人', 123, false, new AbortController().signal)
  assert.equal((await get('曲名'))[0].text, 'Hello')
  assert.deepEqual(await get('./艺人 - 曲名'), [])
})
