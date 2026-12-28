import test from 'node:test'
import assert from 'node:assert/strict'
import type { Item, Prefs } from '../src/shared/contracts'
import { defaults, widgetKinds } from '../src/shared/prefs'
import {
  diffDraft,
  previewReplacePrefix,
  findDuplicates,
  sameTarget,
  relocateItem,
  DraftHistory,
  lyricAt,
  exclusionMatcher,
  splitRules,
  PauseState,
  pauseLabel,
  widgetLabel,
} from '../src/shared/draftTools'

const item = (over: Partial<Item> = {}): Item => ({
  id: 'a',
  type: 'App',
  name: 'A',
  target: 'D:\\Tools\\A.exe',
  arguments: '',
  workingDirectory: '',
  ...over,
})
const prefs = (): Prefs => structuredClone(defaults)
const invalid = (e: unknown) => e instanceof Error && e.message === '请输入完整的旧目录和新目录'

test('草稿对比按 ID 匹配：新增和修改按来方顺序，删除按当前顺序', () => {
  const current = {
    items: [item({ id: 'keep' }), item({ id: 'edit', name: '旧名' }), item({ id: 'gone' })],
  }
  const incoming = {
    items: [
      item({ id: 'new', name: 'N' }),
      item({ id: 'edit', name: '新名' }),
      item({ id: 'keep' }),
      item({ id: 'new2', name: 'M' }),
    ],
  }
  const before = structuredClone({ current, incoming })
  const diff = diffDraft(current, incoming)
  assert.deepEqual(
    diff.added.map((x) => x.id),
    ['new', 'new2'],
  )
  assert.deepEqual(
    diff.changed.map((x) => [x.before.id, x.before.name, x.after.name]),
    [['edit', '旧名', '新名']],
  )
  assert.deepEqual(
    diff.removed.map((x) => x.id),
    ['gone'],
  )
  assert.equal(diff.unchanged, 1)
  assert.deepEqual(diff.prefsChanged, [])
  assert.deepEqual({ current, incoming }, before)
})

test('入口按规范化后的字段逐项比较：仅空白、快捷键写法或未定义的可选字段不同不算修改，图标不同算修改', () => {
  const compare = (a: Item, b: Item) => {
    const diff = diffDraft({ items: [a] }, { items: [b] })
    assert.deepEqual([diff.added.length, diff.removed.length], [0, 0])
    return diff
  }
  const sameAs = (a: Item, b: Item) => compare(a, b).unchanged === 1
  const differs = (a: Item, b: Item) => compare(a, b).changed.length === 1
  assert.ok(sameAs(item({ name: ' A ', target: ' D:\\Tools\\A.exe ' }), item()))
  assert.ok(sameAs(item({ shortcut: 'Alt+Ctrl+K' }), item({ shortcut: 'ctrl+alt+k' })))
  assert.ok(sameAs(item({ admin: undefined }), item({ admin: false, append: false })))
  assert.ok(sameAs(item({ type: 'Url', target: 'https://a.com' }), item({ type: 'Url', target: 'https://a.com' })))
  assert.ok(differs(item(), item({ icon: 'C:\\other.ico' })))
  assert.ok(differs(item(), item({ admin: true })))
  assert.ok(differs(item(), item({ aliases: 'x' })))
  assert.ok(differs(item(), item({ tags: 'x' })))
  assert.ok(differs(item(), item({ target: 'D:\\Tools\\B.exe' })))
  assert.ok(differs(item(), item({ arguments: '/s' })))
  assert.ok(differs(item(), item({ workingDirectory: 'D:\\Tools' })))
  assert.ok(differs(item(), item({ type: 'Folder', name: 'F' })))
  assert.ok(differs(item(), item({ name: 'B' })))
  assert.ok(differs(item(), item({ shortcut: 'Ctrl+Alt+K' })))
  // an invalid row never breaks the comparison
  const broken = { id: 'a', type: 'App' } as unknown as Item
  assert.equal(compare(broken, broken).unchanged, 1)
  assert.equal(compare(broken, item()).changed.length, 1)
  const base = item({ icon: 'C:\\i.ico' })
  const fresh = item({ icon: 'C:\\other.ico' })
  const diff = diffDraft({ items: [base, item({ id: 'z' })] }, { items: [fresh] })
  assert.deepEqual(diff.changed, [{ before: base, after: fresh }])
  assert.equal(diff.changed[0].before, base)
  assert.equal(diff.changed[0].after, fresh)
  assert.deepEqual(
    diff.removed.map((x) => x.id),
    ['z'],
  )
})

test('设置对比列出 JSON 不同的顶层键，工具数组作为整体比较，缺少设置时逐键报告', () => {
  const a = prefs(),
    b = prefs()
  assert.deepEqual(diffDraft({ items: [], prefs: a }, { items: [], prefs: b }).prefsChanged, [])
  assert.deepEqual(diffDraft({ items: [] }, { items: [] }).prefsChanged, [])
  b.size = 40
  b.tools = [{ id: 't', name: 'T', path: 'C:\\T.exe', enabled: false }]
  const c = structuredClone(b)
  c.tools[0].enabled = true
  c.theme = 'blue'
  // keys follow the current settings' order
  assert.deepEqual(diffDraft({ items: [], prefs: a }, { items: [], prefs: b }).prefsChanged, ['tools', 'size'])
  assert.deepEqual(diffDraft({ items: [], prefs: b }, { items: [], prefs: c }).prefsChanged, ['tools', 'theme'])
  assert.deepEqual(diffDraft({ items: [], prefs: c }, { items: [], prefs: b }).prefsChanged, ['tools', 'theme'])
  // tool order is part of the comparison
  c.tools[0].enabled = false
  c.theme = b.theme
  c.tools.push({ id: 'u', name: 'U', path: 'C:\\U.exe', enabled: true })
  c.tools.reverse()
  assert.deepEqual(diffDraft({ items: [], prefs: b }, { items: [], prefs: c }).prefsChanged, ['tools'])
  // a missing settings object reports every key of the other side
  const oneSided = diffDraft({ items: [] }, { items: [], prefs: b }).prefsChanged
  assert.equal(oneSided.length, Object.keys(defaults).length)
  assert.ok(oneSided.includes('size') && oneSided.includes('tools'))
  assert.deepEqual(diffDraft({ items: [], prefs: b }, { items: [] }).prefsChanged, oneSided)
  assert.deepEqual(b.tools, [{ id: 't', name: 'T', path: 'C:\\T.exe', enabled: false }])
})

test('替换目录前缀只改 App、Folder、Command 的目标和任意入口的工作目录，保留原分隔符风格', () => {
  const items = [
    item({ id: '1', target: 'D:\\Tools\\A.exe', workingDirectory: 'D:\\Tools' }),
    item({ id: '2', name: 'B', target: 'd:/tools/B/app.exe' }),
    item({ id: '3', type: 'Folder', name: 'T', target: 'D:\\Tools' }),
    item({
      id: '4',
      type: 'Command',
      target: 'D:\\Tools\\run.cmd',
      arguments: '/x D:\\Tools\\log.txt',
      workingDirectory: 'd:\\tools\\',
    }),
    item({ id: '5', type: 'Url', name: 'U', target: 'https://a.com/x', workingDirectory: 'D:\\Tools' }),
    item({ id: '6', name: 'X', target: 'D:\\Tools2\\A.exe', workingDirectory: 'D:\\Tools2' }),
    item({ id: '7', name: 'O', target: 'C:\\Other\\B.exe' }),
    item({ id: '8', name: 'R', target: 'tools\\relative.exe' }),
  ]
  const before = structuredClone(items)
  const r = previewReplacePrefix(items, 'D:\\Tools', 'E:\\New')
  assert.deepEqual(items, before)
  assert.notEqual(r.items, items)
  r.items.forEach((x, i) => assert.notEqual(x, items[i]))
  assert.deepEqual(
    r.items.map((x) => [x.type, x.target, x.workingDirectory]),
    [
      ['App', 'E:\\New\\A.exe', 'E:\\New'],
      ['App', 'E:/New/B/app.exe', ''],
      ['Folder', 'E:\\New', ''],
      ['Command', 'E:\\New\\run.cmd', 'E:\\New'],
      ['Url', 'https://a.com/x', 'E:\\New'],
      ['App', 'D:\\Tools2\\A.exe', 'D:\\Tools2'],
      ['App', 'C:\\Other\\B.exe', ''],
      ['App', 'tools\\relative.exe', ''],
    ],
  )
  assert.equal(r.items[3].arguments, '/x D:\\Tools\\log.txt')
  assert.deepEqual(
    r.changes.map((c) => [c.id, c.name, c.field, c.before, c.after]),
    [
      ['1', 'A', 'target', 'D:\\Tools\\A.exe', 'E:\\New\\A.exe'],
      ['1', 'A', 'workingDirectory', 'D:\\Tools', 'E:\\New'],
      ['2', 'B', 'target', 'd:/tools/B/app.exe', 'E:/New/B/app.exe'],
      ['3', 'T', 'target', 'D:\\Tools', 'E:\\New'],
      ['4', 'A', 'target', 'D:\\Tools\\run.cmd', 'E:\\New\\run.cmd'],
      ['4', 'A', 'workingDirectory', 'd:\\tools\\', 'E:\\New'],
      ['5', 'U', 'workingDirectory', 'D:\\Tools', 'E:\\New'],
    ],
  )
  const none = previewReplacePrefix(items, 'Z:\\Nothing', 'E:\\New')
  assert.deepEqual(none.changes, [])
  assert.deepEqual(none.items, items)
  assert.deepEqual(previewReplacePrefix([], 'D:\\Tools', 'E:\\New'), { items: [], changes: [] })
})

test('前缀匹配忽略大小写与分隔符，盘符根目录、末尾分隔符和 UNC 路径都能处理', () => {
  const trailing = previewReplacePrefix(
    [
      item({ id: '1', target: 'd:/TOOLS/x/y.exe' }),
      item({ id: '2', type: 'Folder', name: 'T', target: 'D:\\Tools\\' }),
      item({ id: '3', target: 'D:\\Tools' }),
      item({ id: '4', target: 'D:\\ToolsX\\a.exe' }),
    ],
    ' d:/tools/ ',
    ' E:/New/ ',
  )
  assert.deepEqual(
    trailing.items.map((x) => x.target),
    ['E:/New/x/y.exe', 'E:\\New', 'E:\\New', 'D:\\ToolsX\\a.exe'],
  )
  assert.equal(trailing.changes.length, 3)
  const root = previewReplacePrefix(
    [
      item({ id: '1', target: 'C:\\a\\b.exe', workingDirectory: 'C:\\a' }),
      item({ id: '2', target: 'c:/x/y.exe', workingDirectory: 'c:' }),
      item({ id: '3', target: 'c:' }),
      item({ id: '4', target: 'D:\\a.exe' }),
    ],
    'C:\\',
    'D:\\Moved',
  )
  assert.deepEqual(
    root.items.map((x) => [x.target, x.workingDirectory]),
    [
      ['D:\\Moved\\a\\b.exe', 'D:\\Moved\\a'],
      ['D:/Moved/x/y.exe', 'c:'],
      ['c:', ''],
      ['D:\\a.exe', ''],
    ],
  )
  const toRoot = previewReplacePrefix(
    [item({ id: '1', type: 'Folder', name: 'o', target: 'C:\\Old' }), item({ id: '2', target: 'C:\\Old\\a.exe' })],
    'C:\\Old',
    'D:\\',
  )
  assert.deepEqual(
    toRoot.items.map((x) => x.target),
    ['D:\\', 'D:\\a.exe'],
  )
  const unc = previewReplacePrefix(
    [item({ id: '1', target: '\\\\srv\\share\\tools\\a.exe' }), item({ id: '2', target: '\\\\srv\\other\\a.exe' })],
    '//srv/share/tools',
    '\\\\nas\\apps',
  )
  assert.deepEqual(
    unc.items.map((x) => x.target),
    ['\\\\nas\\apps\\a.exe', '\\\\srv\\other\\a.exe'],
  )
  // case-only rewrite keeps the item's own style and is only listed when something changed
  const casing = previewReplacePrefix(
    [item({ id: '1', target: 'D:\\Tools\\A.exe' }), item({ id: '2', target: 'd:/tools/b.exe' })],
    'd:\\tools',
    'D:\\Tools',
  )
  assert.deepEqual(
    casing.items.map((x) => x.target),
    ['D:\\Tools\\A.exe', 'D:/Tools/b.exe'],
  )
  assert.deepEqual(
    casing.changes.map((c) => c.id),
    ['2'],
  )
})

test('旧目录或新目录不是完整的绝对路径时拒绝替换', () => {
  const bad = [
    ['', ''],
    ['D:\\Tools', ''],
    ['', 'E:\\New'],
    ['   ', 'E:\\New'],
    ['D:\\Tools', '   '],
    ['Tools', 'E:\\New'],
    ['D:\\Tools', 'New'],
    ['\\Tools', 'E:\\New'],
    ['D:', 'E:\\New'],
    ['D:Tools', 'E:\\New'],
    ['D:\\Tools', 'https://a.com'],
  ]
  for (const [from, to] of bad)
    assert.throws(() => previewReplacePrefix([item()], from, to), invalid, from + ' → ' + to)
  assert.equal(previewReplacePrefix([item()], 'd:/tools', '//nas/apps').items[0].target, '\\\\nas\\apps\\A.exe')
  // regex metacharacters in the old directory are literal
  const meta = previewReplacePrefix(
    [
      item({ id: '1', target: 'C:\\Program Files (x86)\\Tools\\A.exe' }),
      item({ id: '2', target: 'C:\\Program Files x86\\Tools\\A.exe' }),
    ],
    'c:/program files (x86)/tools',
    'D:\\Apps',
  )
  assert.deepEqual(
    meta.items.map((x) => x.target),
    ['D:\\Apps\\A.exe', 'C:\\Program Files x86\\Tools\\A.exe'],
  )
})

test('完全重复的入口按类型、目标、参数、工作目录、管理员和追加分组，忽略大小写与分隔符', () => {
  const a = item({
    id: '1',
    target: 'C:\\Tools\\A.exe',
    arguments: '/s',
    workingDirectory: 'C:\\Tools',
    admin: true,
  })
  const b = item({
    id: '2',
    name: '另一个名字',
    target: 'c:/tools/a.exe',
    arguments: '/s',
    workingDirectory: 'c:/TOOLS',
    admin: true,
    icon: 'C:\\x.ico',
    aliases: '别名',
    shortcut: 'Ctrl+Alt+A',
  })
  const c = item({ id: '3', target: 'C:\\Tools\\A.exe', arguments: '/S', workingDirectory: 'C:\\Tools' })
  const d = item({ id: '4', type: 'Url', name: 'U', target: 'https://a.com/x', append: true })
  const e = item({ id: '5', type: 'Url', name: 'V', target: 'HTTPS://A.COM/X', append: true })
  const f = item({ id: '6', type: 'Url', name: 'W', target: 'https://a.com/x' })
  const input = [a, b, c, d, e, f]
  const before = structuredClone(input)
  const groups = findDuplicates(input)
  assert.deepEqual(input, before)
  assert.deepEqual(
    groups.map((g) => g.items.map((x) => x.id)),
    [
      ['1', '2'],
      ['4', '5'],
    ],
  )
  assert.equal(groups[0].items[0], a)
  assert.equal(groups[0].key, JSON.stringify(['App', 'c:/tools/a.exe', '/s', 'c:/tools', true, false]))
  assert.equal(groups[1].key, JSON.stringify(['Url', 'https://a.com/x', '', '', false, true]))
  assert.deepEqual(findDuplicates([a, c, item()]), [])
  assert.deepEqual(findDuplicates([a]), [])
  assert.deepEqual(findDuplicates([]), [])
  // a differing flag or working directory breaks an exact group
  assert.deepEqual(findDuplicates([item({ id: '1' }), item({ id: '2', admin: true })]), [])
  assert.deepEqual(
    findDuplicates([item({ id: '1', workingDirectory: 'C:\\W' }), item({ id: '2', workingDirectory: 'D:\\W' })]),
    [],
  )
  assert.deepEqual(
    findDuplicates([item({ id: '1', type: 'Url', target: 'https://a.com', append: true }), item({ id: '2', type: 'Url', target: 'https://a.com' })]),
    [],
  )
  // a different type is not an exact duplicate even for the same target
  assert.deepEqual(findDuplicates([item({ id: '1' }), item({ id: '2', type: 'Folder' })]), [])
})

test('同目标只是候选：类型、参数不同也归为一组，不足两项不分组', () => {
  const a = item({ id: '1', target: 'C:\\Tools\\A.exe', arguments: '/a' })
  const b = item({ id: '2', type: 'Command', name: 'C', target: 'c:/TOOLS/A.exe', arguments: '/b', admin: true })
  const c = item({ id: '3', target: 'C:\\Other.exe' })
  const groups = sameTarget([a, b, c])
  assert.deepEqual(groups, [{ key: 'c:/tools/a.exe', items: [a, b] }])
  assert.deepEqual(sameTarget([a, c]), [])
  assert.deepEqual(sameTarget([a]), [])
  assert.deepEqual(sameTarget([]), [])
})

test('重定位入口只更新目标，工作目录跟随旧目标所在目录，其余字段原样保留', () => {
  const full = item({
    id: 'x',
    type: 'Folder',
    name: '名',
    target: 'D:\\Old\\Sub',
    arguments: '/k',
    workingDirectory: 'd:/old/',
    admin: true,
    append: true,
    icon: 'C:\\i.ico',
    aliases: 'a; b',
    tags: 't',
    shortcut: 'Ctrl+Alt+K',
  })
  const before = structuredClone(full)
  const moved = relocateItem(full, 'E:\\New\\Sub2')
  assert.notEqual(moved, full)
  assert.deepEqual(full, before)
  assert.deepEqual(moved, { ...full, target: 'E:\\New\\Sub2', workingDirectory: 'E:\\New' })
  assert.equal(moved.type, 'Folder')
  const kept = relocateItem(item({ workingDirectory: 'C:\\Elsewhere' }), 'E:\\New\\Sub2')
  assert.deepEqual(kept, { ...item(), target: 'E:\\New\\Sub2', workingDirectory: 'C:\\Elsewhere' })
  // an empty working directory stays empty; Folder items stay Folder
  const folder = relocateItem(item({ type: 'Folder', target: 'D:\\Old' }), 'E:\\New')
  assert.deepEqual(
    [folder.type, folder.target, folder.workingDirectory],
    ['Folder', 'E:\\New', ''],
  )
  const folderWd = relocateItem(
    item({ type: 'Folder', target: 'D:\\Old\\Sub', workingDirectory: 'D:\\old' }),
    'E:\\New\\',
  )
  assert.deepEqual(
    [folderWd.type, folderWd.target, folderWd.workingDirectory],
    ['Folder', 'E:\\New\\', 'E:\\New'],
  )
  // a working directory equal to the old target itself is not its parent and is kept
  const itself = relocateItem(item({ type: 'Folder', target: 'D:\\Old', workingDirectory: 'D:\\old' }), 'E:\\New')
  assert.deepEqual(
    [itself.target, itself.workingDirectory],
    ['E:\\New', 'D:\\old'],
  )
  const trailing = relocateItem(
    item({ target: 'D:\\Tools\\A.exe', workingDirectory: 'd:/tools/' }),
    'E:\\New\\A.exe',
  )
  assert.equal(trailing.workingDirectory, 'E:\\New')
  const blank = relocateItem(item({ type: 'Command', target: 'cmd' }), 'D:\\Tools\\cmd.exe')
  assert.deepEqual(
    [blank.type, blank.target, blank.workingDirectory],
    ['Command', 'D:\\Tools\\cmd.exe', ''],
  )
  const bare = { id: 'b', type: 'App' as const, name: 'B', target: 'C:\\B.exe', arguments: '', workingDirectory: '' }
  assert.deepEqual(relocateItem(bare, 'D:\\B.exe'), { ...bare, target: 'D:\\B.exe' })
  assert.deepEqual(Object.keys(relocateItem(bare, 'D:\\B.exe')), Object.keys(bare))
})

test('草稿历史按后进先出撤销，恢复时顺序与启用状态完全一致', () => {
  const h = new DraftHistory()
  assert.equal(h.size, 0)
  assert.equal(h.undo(), undefined)
  assert.deepEqual(h.labels, [])
  const p = prefs()
  p.tools = [
    { id: 't1', name: 'T1', path: 'C:\\1.exe', enabled: true },
    { id: 't2', name: 'T2', path: 'C:\\2.exe', enabled: false },
  ]
  const first = [item({ id: 'a' }), item({ id: 'b', admin: true })]
  h.record('新增', first, p)
  h.record('删除', [item({ id: 'b' })], { ...p, tools: [p.tools[1]] })
  assert.equal(h.size, 2)
  assert.deepEqual(h.labels, ['删除', '新增'])
  // later edits of the live draft never leak into the stored snapshots
  first[0].name = '改'
  p.tools[0].enabled = false
  p.tools.reverse()
  const last = h.undo()!
  assert.equal(last.label, '删除')
  assert.deepEqual(
    last.items.map((x) => x.id),
    ['b'],
  )
  assert.deepEqual(
    last.prefs.tools.map((t) => [t.id, t.enabled]),
    [['t2', false]],
  )
  const firstSnap = h.undo()!
  assert.equal(firstSnap.label, '新增')
  assert.deepEqual(
    firstSnap.items.map((x) => [x.id, x.name, x.admin === true]),
    [
      ['a', 'A', false],
      ['b', 'A', true],
    ],
  )
  assert.deepEqual(
    firstSnap.prefs.tools.map((t) => [t.id, t.enabled]),
    [
      ['t1', true],
      ['t2', false],
    ],
  )
  assert.equal(firstSnap.prefs.size, defaults.size)
  assert.equal(h.size, 0)
  assert.equal(h.undo(), undefined)
})

test('草稿历史最多保留 50 条，超出时丢弃最早的记录，清空后不可撤销', () => {
  const h = new DraftHistory()
  for (let i = 0; i < 51; i++) h.record('第 ' + i + ' 步', [item({ id: String(i) })], prefs())
  assert.equal(h.size, 50)
  assert.deepEqual(h.labels.slice(0, 3), ['第 50 步', '第 49 步', '第 48 步'])
  assert.equal(h.labels[49], '第 1 步')
  assert.equal(h.labels.length, 50)
  const popped = h.undo()!
  assert.equal(popped.label, '第 50 步')
  assert.equal(popped.items[0].id, '50')
  assert.equal(h.undo()?.label, '第 49 步')
  assert.equal(h.size, 48)
  h.record('再来', [], prefs())
  assert.deepEqual(h.labels.slice(0, 2), ['再来', '第 48 步'])
  // the labels copy cannot change the history
  const labels = h.labels as string[]
  labels.push('伪造')
  assert.equal(h.labels.includes('伪造'), false)
  h.clear()
  assert.equal(h.size, 0)
  assert.deepEqual(h.labels, [])
  assert.equal(h.undo(), undefined)
})

test('记录快照时复制数据，无法 structuredClone 的响应式代理也能记录', () => {
  const h = new DraftHistory()
  const items = new Proxy([item({ id: 'p' })], {}) as Item[]
  const p = new Proxy(prefs(), {}) as Prefs
  h.record('代理', items, p)
  const s = h.undo()!
  assert.deepEqual(s, { label: '代理', items: [item({ id: 'p' })], prefs: defaults })
})

test('歌词取不超过进度（含偏移）的最后一行，负偏移让歌词提前', () => {
  const lines = [
    { time: 1, text: 'A' },
    { time: 2, text: 'B' },
    { time: 3, text: '' },
    { time: 12, text: 'C' },
  ]
  assert.equal(lyricAt(lines, 0), '')
  assert.equal(lyricAt(lines, 0.5), '')
  assert.equal(lyricAt(lines, 1), 'A')
  assert.equal(lyricAt(lines, 1.999), 'A')
  assert.equal(lyricAt(lines, 2.9), 'B')
  assert.equal(lyricAt(lines, 3), '')
  assert.equal(lyricAt(lines, 5), '')
  assert.equal(lyricAt(lines, 12), 'C')
  assert.equal(lyricAt(lines, 999), 'C')
  assert.equal(lyricAt(lines, 1, 1), 'B')
  assert.equal(lyricAt(lines, 1, 11), 'C')
  assert.equal(lyricAt(lines, 5, -3), 'B')
  assert.equal(lyricAt(lines, 5, -3.5), 'A')
  assert.equal(lyricAt(lines, 5, -5), '')
  assert.equal(lyricAt(lines, 20, -100), '')
  assert.equal(lyricAt(lines, 0.5, 30), 'C')
  assert.equal(lyricAt(lines, 2.5, -3), '')
  assert.equal(lyricAt(lines, 4, -3), 'A')
  assert.equal(lyricAt([], 10), '')
  assert.equal(lyricAt([], 10, 5), '')
  assert.equal(lyricAt([{ time: 0, text: '零' }], 0), '零')
  assert.equal(lyricAt([{ time: 5, text: '' }], 9), '')
  // unsorted input and ties: the latest time wins, the later row wins a tie
  assert.equal(lyricAt([{ time: 12, text: 'C' }, { time: 1, text: 'A' }], 5), 'A')
  assert.equal(lyricAt([{ time: 1, text: '一' }, { time: 1, text: '二' }], 1), '二')
})

test('排除规则支持通配符、仅目录规则、多种分隔符并忽略大小写', () => {
  const m = exclusionMatcher(' node_modules\\ ; *.tmp，SETUP*；cache?/ \n Unins*,  ')
  assert.equal(m('Node_Modules', true), 'node_modules\\')
  assert.equal(m('node_modules', false), undefined)
  assert.equal(m('a.TMP', false), '*.tmp')
  assert.equal(m('a.tmp.bak', false), undefined)
  assert.equal(m('setup', false), 'SETUP*')
  assert.equal(m('Setup_64.exe', true), 'SETUP*')
  assert.equal(m('mysetup', false), undefined)
  assert.equal(m('cache1', true), 'cache?/')
  assert.equal(m('cache12', true), undefined)
  assert.equal(m('cache1', false), undefined)
  assert.equal(m('unins000.exe', false), 'Unins*')
  assert.equal(m('readme.txt', false), undefined)
  assert.equal(m('readme.txt', true), undefined)
  assert.equal(m('', false), undefined)
  assert.equal(m('', true), undefined)
  // the first rule in rule order wins
  assert.equal(exclusionMatcher('*.exe; app.exe')('APP.EXE', false), '*.exe')
  assert.equal(exclusionMatcher('app.exe ; *.exe')('APP.EXE', false), 'app.exe')
  // regular expression characters are literal
  const literal = exclusionMatcher('a+b (x).txt^2 ; v1.0 ; [c]')
  assert.equal(literal('A+B (X).TXT^2', false), 'a+b (x).txt^2')
  assert.equal(literal('aab (x).txt^2', false), undefined)
  assert.equal(literal('V1X0', false), undefined)
  assert.equal(literal('v1.0', true), 'v1.0')
  assert.equal(literal('[c]', false), '[c]')
  assert.equal(literal('c', false), undefined)
})

test('空的排除规则不匹配任何名称', () => {
  for (const rules of ['', '   ', ' ; ；,，\n ', ' \\ ', ' // ']) {
    const m = exclusionMatcher(rules)
    assert.equal(m('anything.exe', false), undefined, JSON.stringify(rules))
    assert.equal(m('node_modules', true), undefined, JSON.stringify(rules))
  }
})

test('splitRules 按分号、逗号和换行拆分并去掉空白', () => {
  assert.deepEqual(splitRules('a;b；c,d，e\nf\r\ng ; '), ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  assert.deepEqual(splitRules('  My Tool\\  '), ['My Tool\\'])
  assert.deepEqual(splitRules(''), [])
  assert.deepEqual(splitRules(' ; '), [])
})

test('暂停状态到期后自动失效，手动恢复立即失效', () => {
  let now = 1000
  const p = new PauseState(() => now)
  assert.equal(p.active(now), false)
  assert.equal(p.remaining(now), 0)
  p.pause(30_000)
  assert.equal(p.active(now), true)
  assert.equal(p.remaining(now), 30_000)
  now += 10_000
  assert.equal(p.remaining(now), 20_000)
  assert.equal(p.active(30_999), true)
  assert.equal(p.remaining(30_999), 1)
  assert.equal(p.active(31_000), false)
  assert.equal(p.remaining(31_000), 0)
  assert.equal(p.remaining(40_000), 0)
  assert.equal(p.active(now), true)
  // pausing again starts a fresh period from now
  p.pause(5000)
  assert.equal(p.remaining(now), 5000)
  assert.equal(p.active(15_999), true)
  assert.equal(p.active(16_000), false)
  p.resume()
  assert.equal(p.active(now), false)
  assert.equal(p.remaining(now), 0)
  assert.equal(p.remaining(now - 100), 0)
  p.pause(0)
  assert.equal(p.active(now), false)
  assert.equal(p.remaining(now), 0)
  p.pause(-5)
  assert.equal(p.active(now), false)
  const real = new PauseState()
  real.pause(60_000)
  assert.equal(real.active(Date.now()), true)
  assert.ok(real.remaining(Date.now()) > 50_000)
})

test('暂停时长标签向下取整并省略为零的部分', () => {
  assert.equal(pauseLabel(0), '')
  assert.equal(pauseLabel(-5), '')
  assert.equal(pauseLabel(NaN), '')
  assert.equal(pauseLabel(30_000), '30 秒')
  assert.equal(pauseLabel(540_000), '9 分')
  assert.equal(pauseLabel(3_900_000), '1 小时 5 分')
  assert.equal(pauseLabel(3_661_000), '1 小时 1 分 1 秒')
  assert.equal(pauseLabel(3_600_000), '1 小时')
  assert.equal(pauseLabel(7_200_000), '2 小时')
  assert.equal(pauseLabel(59_999), '59 秒')
  assert.equal(pauseLabel(570_000), '9 分 30 秒')
  assert.equal(pauseLabel(3600), '3 秒')
  assert.equal(pauseLabel(500), '0 秒')
})

test('组件名称', () => {
  assert.deepEqual(widgetKinds.map(widgetLabel), ['天气', '设备状态', '系统媒体', 'AI 额度'])
})
