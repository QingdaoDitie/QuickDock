import test from 'node:test'
import assert from 'node:assert/strict'
import {
  searchEntries,
  parseQuery,
  pathTail,
  hasLocalPath,
  splitTags,
  allTags,
  tagKey,
  MAX_ROWS,
  type Hit,
  type Pinyin,
  type SearchEntry,
} from '../src/shared/search'

// Tiny stand-in for pinyin-pro: one reading per character, polyphones list alternates.
const readings: Record<string, string[]> = {
  网: ['wang'],
  易: ['yi'],
  云: ['yun'],
  音: ['yin'],
  乐: ['yue'],
  重: ['chong', 'zhong'],
  庆: ['qing'],
}
function fakePinyin() {
  const calls: string[] = []
  const convert: Pinyin = (text) => {
    calls.push(text)
    let out = [['', '']]
    for (const ch of text.toLowerCase()) {
      const syllables = readings[ch] ?? [ch]
      out = out.flatMap(([full, initials]) => syllables.map((s) => [full + s, initials + s[0]]))
    }
    return { full: out.map((v) => v[0]), initials: out.map((v) => v[1]) }
  }
  return { convert, calls }
}
const entry = (id: string, name: string, path: string, extra: Partial<SearchEntry> = {}): SearchEntry => ({
  id,
  name,
  path,
  tool: false,
  ...extra,
})
const entries: SearchEntry[] = [
  entry('netease', '网易云音乐', 'D:\\Netease\\CloudMusic\\cloudmusic.exe', {
    aliases: '网抑云; cloudmusic',
    tags: '音乐; 国产',
  }),
  entry('qq', 'QQ音乐', 'D:\\Tencent\\QQMusic\\QQMusic.exe', { tags: '音乐' }),
  entry('qq-tool', 'QQ音乐', 'E:\\Music\\QQMusic.exe', { tool: true }),
  entry('cq', '重庆市人民政府', 'https://www.cq.gov.cn/', { tags: '网页; 国产' }),
  entry('wechat', '微信', 'C:\\Tencent\\WeChat\\WeChat.exe', { tags: 'IM' }),
  entry('cmd', '命令提示符', 'cmd.exe', { tool: true }),
  entry('qqbox', 'QQ音乐盒', 'F:\\Tools\\QQMusicBox.exe'),
  entry('fan', '我喜欢QQ音乐', 'G:\\Music\\fan.lnk'),
  entry('im2', '钉钉', 'D:\\DingTalk\\DingTalk.exe', { tags: 'im' }),
]
const ids = (rows: Hit[]) => rows.map((r) => r.row.id)
const scores = (rows: Hit[]) => rows.map((r) => r.score)

test('parseQuery 提取 #标签，其余去空格转小写', () => {
  assert.deepEqual(parseQuery('#音乐 网易  #国产'), { text: '网易', tags: ['音乐', '国产'] })
  assert.deepEqual(parseQuery('  '), { text: '', tags: [] })
  assert.deepEqual(parseQuery('#A #a b'), { text: 'b', tags: ['a'] })
  assert.deepEqual(parseQuery('网易#音乐'), { text: '网易', tags: ['音乐'] })
  assert.deepEqual(parseQuery('#'), { text: '', tags: [] })
  assert.deepEqual(parseQuery('Visual   Studio'), { text: 'visual studio', tags: [] })
  assert.equal(tagKey('Video Editor'), 'videoeditor')
})
test('splitTags 与 allTags 去重并保持首次出现顺序', () => {
  assert.deepEqual(splitTags('音乐; 国产'), ['音乐', '国产'])
  assert.deepEqual(splitTags(), [])
  assert.deepEqual(splitTags(' a；b, c，d\n e '), ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(allTags(entries), ['音乐', '国产', '网页', 'IM'])
  assert.deepEqual(allTags([]), [])
})
test('pathTail 保留末两段，短路径与网址原样返回', () => {
  assert.equal(pathTail('D:\\Tencent\\QQMusic.exe'), '…\\Tencent\\QQMusic.exe')
  assert.equal(pathTail('cmd.exe'), 'cmd.exe')
  assert.equal(pathTail('C:\\Music'), 'C:\\Music')
  assert.equal(pathTail('https://music.163.com/'), 'https://music.163.com/')
  assert.equal(pathTail('D:/Tencent/QQMusic.exe'), '…/Tencent/QQMusic.exe')
  assert.equal(pathTail('\\\\server\\share\\QQMusic.exe'), '…\\share\\QQMusic.exe')
})
test('hasLocalPath 只认盘符和 UNC 路径', () => {
  const local = (path: string) => hasLocalPath(entry('x', 'x', path))
  assert.equal(local('https://www.cq.gov.cn/'), false)
  assert.equal(local('cmd.exe'), false)
  assert.equal(local('D:\\x.exe'), true)
  assert.equal(local('\\\\server\\share'), true)
  assert.equal(local('D:/x.exe'), true)
  assert.equal(local('file:///D:/x.exe'), false)
})
test('中文、全拼、首字母都能找到网易云音乐', () => {
  const { convert, calls } = fakePinyin()
  const chinese = searchEntries(entries, '网易', convert)
  assert.deepEqual(ids(chinese), ['netease'])
  assert.deepEqual([chinese[0].score, chinese[0].why], [1, 'name'])
  assert.equal(calls.length, 0, '中文查询不查拼音')
  const full = searchEntries(entries, 'wangyiyunyinyue', convert)
  assert.deepEqual(ids(full), ['netease'])
  assert.deepEqual([full[0].score, full[0].why], [3, 'pinyin'])
  const initials = searchEntries(entries, 'wyyyy', convert)
  assert.deepEqual(ids(initials), ['netease'])
  assert.deepEqual([initials[0].score, initials[0].why], [4, 'initials'])
  assert.deepEqual(ids(searchEntries(entries, 'WANGYIYUNYINYUE', convert)), ['netease'])
  const part = searchEntries(entries, 'yin', convert)
  assert.deepEqual([ids(part)[0], part[0].score, part[0].why], ['netease', 7, 'pinyin'])
})
test('多音字的另一种读音也能匹配', () => {
  const { convert } = fakePinyin()
  for (const [query, score, why] of [
    ['chongqing', 3, 'pinyin'],
    ['zhongqing', 3, 'pinyin'],
    ['cq', 4, 'initials'],
    ['zq', 4, 'initials'],
  ] as const) {
    const rows = searchEntries(entries, query, convert)
    assert.deepEqual(ids(rows), ['cq'], query)
    assert.deepEqual([rows[0].score, rows[0].why], [score, why], query)
  }
})
test('精确名称优先，其次前缀、包含，大小写不敏感', () => {
  const { convert } = fakePinyin()
  for (const query of ['qq音乐', 'QQ音乐']) {
    const rows = searchEntries(entries, query, convert)
    assert.deepEqual(ids(rows), ['qq', 'qq-tool', 'qqbox', 'fan'], query)
    assert.deepEqual(scores(rows), [0, 0, 1, 6], query)
  }
  assert.deepEqual(
    searchEntries(entries, 'qq音乐').map((r) => r.why),
    ['exact', 'exact', 'name', 'name'],
  )
})
test('别名可匹配但不改变显示名称', () => {
  const { convert } = fakePinyin()
  const exact = searchEntries(entries, 'cloudmusic', convert)
  assert.deepEqual([ids(exact)[0], exact[0].score, exact[0].why, exact[0].row.name], [
    'netease',
    2,
    'alias',
    '网易云音乐',
  ])
  const prefix = searchEntries(entries, '网抑', convert)
  assert.deepEqual([ids(prefix)[0], prefix[0].score, prefix[0].why], ['netease', 2, 'alias'])
  const inside = searchEntries(entries, 'oudmus', convert)
  assert.deepEqual([ids(inside)[0], inside[0].score, inside[0].why], ['netease', 6, 'alias'])
})
test('#标签 过滤，多标签取交集，可与关键字组合', () => {
  const { convert } = fakePinyin()
  const music = searchEntries(entries, '#音乐', convert)
  assert.deepEqual(ids(music), ['netease', 'qq'])
  assert.deepEqual(scores(music), [5, 5])
  assert.deepEqual(ids(searchEntries(entries, '#音乐 #国产', convert)), ['netease'])
  assert.deepEqual(ids(searchEntries(entries, '#国产 #音乐', convert)), ['netease'])
  assert.deepEqual(ids(searchEntries(entries, '#音乐 qq', convert)), ['qq'])
  assert.deepEqual(ids(searchEntries(entries, '#不存在', convert)), [])
  assert.deepEqual(ids(searchEntries(entries, '#im', convert)), ['wechat', 'im2'])
  // 不带 # 的标签只有完全相等才算标签命中
  const plain = searchEntries(entries, 'im', convert)
  assert.deepEqual(ids(plain), ['wechat', 'im2'])
  assert.deepEqual(scores(plain), [5, 5])
})
test('路径包含匹配', () => {
  const { convert } = fakePinyin()
  const tencent = searchEntries(entries, 'tencent', convert)
  assert.deepEqual(ids(tencent), ['qq', 'wechat'])
  assert.deepEqual(scores(tencent), [6, 6])
  assert.deepEqual(ids(searchEntries(entries, 'cq.gov', convert)), ['cq'])
  assert.deepEqual(ids(searchEntries(entries, 'E:\\Music', convert)), ['qq-tool'])
})
test('同名入口都返回，路径尾与来源不同', () => {
  const rows = searchEntries(entries, 'qq音乐').slice(0, 2)
  assert.deepEqual(ids(rows), ['qq', 'qq-tool'])
  assert.notEqual(pathTail(rows[0].row.path), pathTail(rows[1].row.path))
  assert.equal(pathTail(rows[0].row.path), '…\\QQMusic\\QQMusic.exe')
  assert.equal(pathTail(rows[1].row.path), '…\\Music\\QQMusic.exe')
  assert.deepEqual(rows.map((r) => r.row.tool), [false, true])
})
test('空查询返回全部且不排序', () => {
  const { convert, calls } = fakePinyin()
  for (const query of ['', '   ']) {
    const rows = searchEntries(entries, query, convert)
    assert.deepEqual(ids(rows), entries.map((e) => e.id))
    assert.deepEqual(scores(rows), entries.map(() => 0))
    assert.ok(rows.every((r) => r.why === ''))
  }
  assert.equal(calls.length, 0)
})
test('缓存避免对同一入口重复调用拼音', () => {
  const { convert, calls } = fakePinyin()
  const cache = new Map<string, { full: string[]; initials: string[] }>()
  searchEntries(entries, 'wy', convert, cache)
  const once = calls.length
  assert.ok(once > 0)
  searchEntries(entries, 'wyy', convert, cache)
  searchEntries(entries, 'wangyi', convert, cache)
  assert.equal(calls.length, once)
  searchEntries(entries, 'wy', convert)
  assert.equal(calls.length, once * 2, '不传缓存时每次都重新调用')
  // 名称或别名变化后重新计算
  searchEntries([{ ...entries[0], aliases: 'cloud' }], 'wy', convert, cache)
  assert.equal(calls.length, once * 2 + 2)
})
test('非字母查询不查拼音', () => {
  const { convert, calls } = fakePinyin()
  for (const query of ['qq7', '网易云', 'qq音', 'e:\\music', 'a-b']) searchEntries(entries, query, convert)
  assert.equal(calls.length, 0)
})
test('未提供拼音时仍可按名称、路径、标签搜索', () => {
  assert.deepEqual(searchEntries(entries, 'wyyyy'), [])
  assert.deepEqual(ids(searchEntries(entries, '网易')), ['netease'])
  assert.deepEqual(ids(searchEntries(entries, '#音乐')), ['netease', 'qq'])
})
test('最多返回 60 行', () => {
  const many = Array.from({ length: 100 }, (_, i) => entry('a' + i, 'App' + i, 'D:\\Apps\\a' + i + '.exe'))
  assert.equal(MAX_ROWS, 60)
  assert.equal(searchEntries(many, 'app').length, 60)
  assert.equal(searchEntries(many, '').length, 60)
  assert.deepEqual(ids(searchEntries(many, 'app')).slice(0, 2), ['a0', 'a1'])
})
