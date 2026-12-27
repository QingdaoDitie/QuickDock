import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigStore } from '../src/main/config/store'
import { decode, encode } from '../src/main/config/codec'
import { Machine } from '../src/main/dock/machine'
import { periods } from '../src/main/widgets/limits'
import { defaults, validatePrefs, mergeTools } from '../src/shared/prefs'
import { initial, validateDraft } from '../src/shared/model'
import { readInputFactory } from '../src/main/platform/windows'
const [item] = validateDraft([
  {
    name: '🧑‍💻 编辑',
    type: 'Url',
    id: '1',
    target: 'https://example.org',
    workingDirectory: '',
    arguments: '',
  },
])
const config = encode([item], defaults)
async function isolated(fn: (store: ConfigStore, file: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'qd-unit-'))
  try {
    await fn(new ConfigStore(root), join(root, 'config.json'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
test('空配置、未知版本、重复 ID 和错误协议被拒绝', () => {
  for (const value of ['null', '{}', '{"Version":1,"items":null}', '{"Version":2,"items":[]}'])
    assert.throws(() => decode(value))
  assert.throws(() => validateDraft([item, item]))
  assert.throws(() => validateDraft([{ ...item, target: 'javascript:void(0)' }]))
  assert.equal(initial(item), '🧑‍💻')
})
test('坏文件恢复后再保存，备份仍可读', () =>
  isolated(async (store, file) => {
    await writeFile(file, '{bad')
    await writeFile(file + '.bak', config)
    assert.equal((await store.load()).items.length, 1)
    assert.ok((await store.save({ revision: 0, items: [] })).ok)
    assert.equal(decode(await readFile(file + '.bak', 'utf8')).items[0].name, item.name)
    assert.equal(decode(await readFile(file, 'utf8')).items.length, 0)
  }))
test('仅有备份时可恢复，保留组件偏好', () =>
  isolated(async (store, file) => {
    await writeFile(file + '.bak', config)
    assert.deepEqual((await store.load()).prefs, defaults)
    assert.equal(decode(await readFile(file, 'utf8')).items.length, 1)
  }))
test('备份写入失败不修改主文件与内存，允许重试', () =>
  isolated(async (store, file) => {
    await writeFile(file, config)
    await store.load()
    await mkdir(file + '.bak')
    assert.equal((await store.save({ revision: 0, items: [] })).ok, false)
    assert.equal(store.current().revision, 0)
    assert.equal(await readFile(file, 'utf8'), config)
    await rm(file + '.bak', { recursive: true })
    assert.ok((await store.save({ revision: 0, items: [] })).ok)
  }))
test('并发保存只有一次成功', () =>
  isolated(async (store) => {
    await store.load()
    const replies = await Promise.all([1, 2].map(() => store.save({ revision: 0, items: [item] })))
    assert.equal(replies.filter((r) => r.ok).length, 1)
  }))
test('工具顺序、开关和管理员标记往返，非法路径被拒绝', () => {
  const tool = { id: 'tool', path: 'D:/tools/program.exe', name: '工具', enabled: false }
  const raw = encode([{ ...item, type: 'App', admin: true, target: 'cmd.exe' }], {
    ...defaults,
    tools: [tool],
  })
  const data = decode(raw)
  assert.equal(data.items[0].admin, true)
  assert.deepEqual(data.prefs?.tools, [tool])
  assert.throws(() => validatePrefs({ tools: [{ ...tool, path: 'https://example.org/script.exe' }] }))
})
test('旧配置默认显示搜索和添加，两个开关可以独立保存', () => {
  const legacy = decode(JSON.stringify({ Version: 1, items: [], Settings: { tools: [] } })).prefs!
  assert.equal(legacy.showSearch, true)
  assert.equal(legacy.showAdd, true)
  for (const showSearch of [true, false]) {
    for (const showAdd of [true, false]) {
      const prefs = { ...legacy, showSearch, showAdd }
      assert.deepEqual(decode(encode([], prefs)).prefs, prefs)
    }
  }
  assert.throws(() => validatePrefs({ ...legacy, showSearch: 'false' }))
})
test('重新扫描保留旧行，新工具按路径去重，保存和重载保留图标与选择', () => {
  const a = {
    id: 'a',
    name: '自定义 A',
    path: 'D:\\Tools\\A.exe',
    enabled: true,
    icon: 'D:/icons/a.png',
  }
  const b = { id: 'b', name: 'B', path: 'D:/tools/B.exe', enabled: true }
  const c = { id: 'c', name: 'C', path: 'D:/tools/C.exe', enabled: false }
  const saved = [b, a, c]
  const e = { ...b, id: 'e', name: 'E', path: 'D:/tools/E.exe' }
  const { added } = mergeTools(saved, [{ ...a, id: 'new-a', path: 'd:/TOOLS/a.EXE' }, c, e, e])
  assert.deepEqual(added, [{ ...e, enabled: false }])
  const prefs = { ...defaults, tools: [...saved, ...added] }
  assert.deepEqual(decode(encode([], prefs)).prefs, prefs)
  assert.deepEqual(mergeTools(prefs.tools, [a, b, c, e]).added, [])
  assert.deepEqual(validatePrefs({ ...prefs, brandIcon: 'D:/icons/brand.ico' }), prefs)
})
test('长驻留时间、拖动抑制和第二排返回', () => {
  const m = new Machine(),
    at = (t: number, hot = true, inside = true, block = false) =>
      m.tick(t, { x: 0, y: 0 }, hot, inside, block, 1000)
  at(0, false)
  at(400)
  at(800, true, true, true)
  for (let i = 900; i < 1900; i += 100) assert.equal(at(i), false)
  assert.ok(at(1900))
  assert.ok(at(2000, false, false))
  assert.ok(at(2399, false, true))
  assert.ok(at(2500, false, false))
  assert.equal(at(2900, false, false), false)
})
test('额度展示剩余值，忽略过期窗口', () => {
  const now = Date.now() / 1000
  const rows = periods('Claude', {
    five_hour: { used_percentage: 18, resets_at: now + 120 },
    seven_day: { used_percentage: 22, resets_at: now - 1 },
  })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].left, 82)
})
test('Win32 全屏与鼠标查询可用', { skip: process.platform !== 'win32' }, () => {
  assert.equal(typeof readInputFactory()?.(), 'boolean')
})
