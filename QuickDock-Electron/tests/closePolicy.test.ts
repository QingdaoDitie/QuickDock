import test from 'node:test'
import assert from 'node:assert/strict'
import { decideQuit, oneShot, writeGate, grantMatches } from '../src/main/windows/closePolicy'
import { widgetOrder, defaults, validatePrefs } from '../src/shared/prefs'
import { normalizeItem, validateDraft } from '../src/shared/model'
import { decode, encode } from '../src/main/config/codec'
import {
  acceleratorProblem,
  formatAccelerator,
  normalizeAccelerator,
  shortcutConflicts,
} from '../src/shared/shortcuts'

test('退出判定表：保存中一律拒绝，脏且无授权时询问，其余放行', () => {
  const table: [boolean, boolean, boolean, string][] = [
    // saving, dirty, authorized
    [true, false, false, 'block-saving'],
    [true, true, false, 'block-saving'],
    [true, true, true, 'block-saving'],
    [false, true, false, 'ask'],
    [false, true, true, 'allow'],
    [false, false, false, 'allow'],
    [false, false, true, 'allow'],
  ]
  for (const [saving, dirty, authorized, expected] of table)
    assert.equal(decideQuit({ saving, dirty, authorized }), expected, JSON.stringify({ saving, dirty, authorized }))
})

test('放弃授权只用一次：确认后未发生退出也会在下一次请求时失效', () => {
  const auth = oneShot()
  assert.equal(auth.take(), false)
  auth.arm()
  assert.equal(auth.peek(), true)
  assert.equal(auth.take(), true)
  assert.equal(auth.take(), false, '授权已随本次请求结束')
  auth.arm()
  auth.clear()
  assert.equal(auth.take(), false, '安装中断后授权被清除')
})

test('C05 放弃授权只匹配同一编辑器实例、同一草稿版本且非保存中', () => {
  const grant = { requestId: 1, instanceId: 'editor-1', version: 4 }
  assert.equal(grantMatches(grant, { instanceId: 'editor-1', version: 4, saving: false }), true)
  assert.equal(grantMatches(grant, { instanceId: 'editor-1', version: 5, saving: false }), false, '脏 A 变脏 B 版本已变')
  assert.equal(grantMatches(grant, { instanceId: 'editor-1', version: 4, saving: true }), false, '保存中不可用旧授权')
  assert.equal(grantMatches(grant, { instanceId: 'editor-2', version: 4, saving: false }), false, '编辑器重开实例已变')
  assert.equal(grantMatches(undefined, { instanceId: 'editor-1', version: 4, saving: false }), false)
  assert.equal(grantMatches({ requestId: 1, instanceId: '', version: 4 }, { instanceId: '', version: 4, saving: false }), false)
})

test('写状态在成功、异常和提前返回后都释放，并发写入期间保持占用', async () => {
  const gate = writeGate()
  assert.equal(gate.busy(), false)
  await gate.run(async () => 1)
  assert.equal(gate.busy(), false)
  await assert.rejects(gate.run(async () => { throw Error('x') }))
  assert.equal(gate.busy(), false)
  let release!: () => void
  const pending = gate.run(() => new Promise<void>((r) => (release = r)))
  assert.equal(gate.busy(), true)
  release()
  await pending
  assert.equal(gate.busy(), false)
})

test('快捷键结构校验：需要 Ctrl/Alt/Win 与一个受支持的按键，输出规范化', () => {
  assert.equal(acceleratorProblem(''), '')
  assert.equal(normalizeAccelerator(''), '')
  assert.equal(normalizeAccelerator('ctrl + shift + k'), 'CommandOrControl+Shift+K')
  assert.equal(normalizeAccelerator('Alt+Space'), 'Alt+Space')
  assert.equal(normalizeAccelerator('Ctrl+Alt+D'), 'CommandOrControl+Alt+D')
  assert.equal(normalizeAccelerator('Win+F5'), 'Super+F5')
  assert.equal(formatAccelerator('CommandOrControl+Alt+D'), 'Ctrl+Alt+D')
  assert.equal(formatAccelerator('Super+F5'), 'Win+F5')
  assert.equal(formatAccelerator(''), '未设置')
  for (const bad of ['A', 'Shift+A', 'K', 'Ctrl', 'Ctrl+', 'Ctrl++', 'Ctrl+Enter', 'Ctrl+Escape', 'Ctrl+Unknown', 'x'.repeat(70), 'Ctrl\0A', 42])
    assert.notEqual(acceleratorProblem(bad), '', String(bad))
  assert.equal(acceleratorProblem('Ctrl+Shift+Alt+Win+K'), '')
})

test('快捷键冲突：保留的绑定优先，同名入口靠后的一方让位', () => {
  const owners = [
    { id: 'a', label: '入口“A”', shortcut: 'CommandOrControl+Alt+K' },
    { id: 'b', label: '入口“B”', shortcut: 'CommandOrControl+Alt+K' },
    { id: 'c', label: '入口“C”', shortcut: 'Alt+Space' },
    { id: 'd', label: '入口“D”', shortcut: '' },
  ]
  const problems = shortcutConflicts(owners, [
    { id: 'preview', label: '唤出 Dock', shortcut: 'Alt+Space' },
  ])
  assert.deepEqual(Object.keys(problems), ['b', 'c'])
  assert.match(problems.b, /入口“A”/)
  assert.match(problems.c, /唤出 Dock/)
  assert.deepEqual(shortcutConflicts(owners), { b: '与“入口“A””的快捷键冲突' })
})

const entry = {
  id: '1',
  type: 'Url' as const,
  name: '示例',
  target: 'https://example.org',
  arguments: '',
  workingDirectory: '',
}
test('入口别名、标签和快捷键在规范化时清洗，无效值被丢弃而不影响其余字段', () => {
  const row = normalizeItem({
    ...entry,
    aliases: '音乐, QQ；qq;  网易 ',
    tags: '工具；媒体,工具',
    shortcut: 'ctrl+shift+m',
  })
  assert.equal(row.aliases, '音乐; QQ; 网易')
  assert.equal(row.tags, '工具; 媒体')
  assert.equal(row.shortcut, 'CommandOrControl+Shift+M')
  const broken = normalizeItem({ ...entry, aliases: 42, tags: 'a\0b', shortcut: 'NOT A KEY' })
  assert.deepEqual([broken.aliases, broken.tags, broken.shortcut], ['', '', ''])
  assert.equal(normalizeItem(entry).aliases, '')
  const long = normalizeItem({ ...entry, aliases: 'x'.repeat(600) })
  assert.ok(long.aliases.length <= 512)
})

test('新增设置有默认值并参与校验，旧配置缺省时回落到默认', () => {
  for (const key of ['followSystem', 'lockLayout', 'searchShortcut', 'playerPath', 'scanExclude', 'widgetOrder', 'compactWidgets', 'alwaysShowLabels', 'largeTargets', 'hoverStrength'] as const)
    assert.ok(key in defaults, key)
  const legacy = decode(JSON.stringify({ Version: 1, items: [], Settings: { tools: [] } })).prefs!
  assert.equal(legacy.lockLayout, false)
  assert.equal(legacy.widgetOrder, 'weather,device,music,quota')
  assert.equal(legacy.hoverStrength, 'light')
  assert.equal(validatePrefs({ ...defaults, shortcut: 'ctrl+shift+k' }).shortcut, 'CommandOrControl+Shift+K')
  assert.equal(validatePrefs({ ...defaults, widgetOrder: 'quota,music,bogus' }).widgetOrder, 'quota,music,weather,device')
  assert.equal(widgetOrder('device'), 'device,weather,music,quota')
  assert.throws(() => validatePrefs({ ...defaults, searchShortcut: 'Q' }), /快捷键/)
  assert.throws(() => validatePrefs({ ...defaults, hoverStrength: 'huge' }), /档位/)
  assert.throws(() => validatePrefs({ ...defaults, playerPath: 'C:\\Tools\\player.txt' }), /播放器/)
  assert.throws(() => validatePrefs({ ...defaults, lockLayout: 'yes' }), /类型/)
  assert.equal(validatePrefs({ ...defaults, playerPath: 'D:\\Players\\foo.exe' }).playerPath, 'D:\\Players\\foo.exe')
})

test('JSON 导入导出保留新字段，旧格式文件仍可读取', () => {
  const item = normalizeItem({ ...entry, aliases: '别名', tags: '标签', shortcut: 'Alt+F1', icon: 'D:\\i.png' })
  const text = encode(validateDraft([item]), { ...defaults, lockLayout: true, searchShortcut: 'Ctrl+Shift+F' })
  const back = decode(text)
  assert.deepEqual(back.items[0], item)
  assert.equal(back.prefs?.lockLayout, true)
  assert.equal(back.prefs?.searchShortcut, 'CommandOrControl+Shift+F')
  const old = JSON.parse(text)
  for (const key of ['Aliases', 'Tags', 'Shortcut']) delete old.items[0][key]
  const legacy = decode(JSON.stringify(old))
  assert.deepEqual([legacy.items[0].aliases, legacy.items[0].tags, legacy.items[0].shortcut], ['', '', ''])
  assert.deepEqual(validateDraft([{ ...entry, id: '2' }]).length, 1)
})
