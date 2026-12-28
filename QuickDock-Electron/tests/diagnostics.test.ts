import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDiagnostics, redact } from '../src/main/diagnostics'

// Synthetic markers stand in for anything that could identify a person or their machine.
const secrets = ['QDTESTUSER', '机密 工具', 'QDTOKEN123', 'QDSONG', 'qd.test@example.org', '10.20.30.40']
const folder = () => mkdtemp(join(tmpdir(), 'qd-diag-'))

test('脱敏替换盘符路径、UNC、用户目录、网址、邮箱和 IP，保留普通文字', () => {
  const out = redact(
    [
      '启动 C:\\Users\\QDTESTUSER\\Documents\\机密 工具\\app.exe 失败',
      'd:/tools/a.exe 与 \\\\server\\share\\x.lnk 与 \\Users\\QDTESTUSER\\a',
      'https://example.org/q?a=1 和 qd.test@example.org 在 10.20.30.40',
      '第 3 项的目标无效 100%',
    ].join('\n'),
  )
  for (const s of secrets) assert.ok(!out.includes(s), s)
  assert.equal((out.match(/<路径>/g) || []).length, 4)
  assert.equal((out.match(/<网址>/g) || []).length, 1)
  assert.ok(out.includes('<邮箱>') && out.includes('<IP>'))
  assert.ok(out.includes('第 3 项的目标无效 100%'))
})

test('禁用键一律省略，允许键保留，字段值中的路径被脱敏', () => {
  const d = createDiagnostics({ version: 'test' })
  const e = d.record('save', 'save.failed', {
    role: 'editor',
    detail: { code: 'IO', stage: '备份上一版', ms: 12, target: 'D:\\secret.exe', Arguments: '-k QDTOKEN123', missing: undefined },
    ms: 12.4,
    result: 'kept',
  })
  assert.equal(e.detail?.target, '<已省略>')
  assert.equal(e.detail?.Arguments, '<已省略>')
  assert.deepEqual([e.detail?.code, e.detail?.stage, e.detail?.ms], ['IO', '备份上一版', 12])
  assert.equal(e.role, 'editor')
  assert.equal(e.ms, 12)
  assert.equal(e.result, 'kept')
  assert.equal(e.detail?.missing, undefined)
})

test('事件和结果只接受标识符：夹带用户内容的文本被丢弃，不进入日志', () => {
  const d = createDiagnostics({ version: 'test' })
  const e = d.record('widget', '歌词 QDSONG 来自 C:\\Users\\QDTESTUSER\\x.mp3', {
    role: 'dock',
    result: '已保存 QDTOKEN123',
  })
  assert.equal(e.event, 'invalid.event')
  assert.equal(e.result, 'invalid')
  const exported = d.export()
  for (const s of secrets) assert.ok(!exported.includes(s), s)
  assert.equal(d.record('ipc', 'ipc.denied').role, 'main')
})

test('内存环形缓冲有上限，按类别筛选，字段字符串截断到 200 字', () => {
  const d = createDiagnostics({ version: 'test', memory: 5 })
  for (let i = 0; i < 8; i++) d.record('ipc', 'ipc.invalid', { detail: { index: i } })
  d.record('save', 'save.failed', { detail: { stage: 'x'.repeat(500) } })
  assert.equal(d.entries().length, 5)
  // The save entry evicts the oldest ipc entry.
  assert.deepEqual(d.entries('ipc').map((e) => e.detail?.index), [4, 5, 6, 7])
  assert.equal(d.entries('save')[0].detail?.stage.length, 200)
  assert.match(d.preview('save'), / save main 保存失败 stage=x+$/)
})

test('日志按大小轮换，最多保留指定份数，最新记录在主文件', async () => {
  const dir = await folder()
  const file = join(dir, 'main.log')
  const d = createDiagnostics({ version: 'test', file, maxBytes: 2000, keep: 3 })
  for (let i = 0; i < 120; i++)
    d.record('widget', 'widget.retry', { detail: { count: i, pad: 'p'.repeat(40) } })
  await d.dispose()
  const files = (await readdir(dir)).sort()
  assert.ok(files.length <= 3 && files.length >= 2, files.join(','))
  for (const name of files) assert.ok((await stat(join(dir, name))).size <= 2100, name)
  const lines = (await readFile(file, 'utf8')).trim().split('\n')
  assert.match(lines.at(-1)!, /"count":119/)
})

test('文件不可写时仅在内存工作，不抛异常，clear 可执行', async () => {
  const dir = await folder()
  const d = createDiagnostics({ version: 'test', file: dir })
  assert.doesNotThrow(() => d.record('startup', 'startup.ready'))
  assert.doesNotThrow(() => d.record('startup', 'startup.ready'))
  await d.dispose()
  assert.ok(d.fileError)
  assert.equal(d.entries().length, 2)
  await d.clear()
  assert.equal(d.entries().length, 0)
})

test('导出与预览不含任何合成敏感标记，clear 清空文件与缓冲', async () => {
  const dir = await folder()
  const d = createDiagnostics({ version: 'test', file: join(dir, 'main.log') })
  d.record('launch', 'launch.failed', {
    detail: { arguments: '--token QDTOKEN123', city: 'QDSONG', path: 'C:\\Users\\QDTESTUSER\\Documents\\机密 工具\\app.exe', stage: '找不到 C:\\Users\\QDTESTUSER\\x' },
  })
  d.record('widget', 'widget.retry', { role: 'dock', detail: { result: 'https://example.org/QDSONG' } })
  await d.dispose()
  const exported = d.export()
  assert.equal(JSON.parse(exported).entries.length, 2)
  for (const text of [exported, d.preview(), await readFile(join(dir, 'main.log'), 'utf8')])
    for (const s of secrets) assert.ok(!text.includes(s), s + ' 泄露在\n' + text)
  await d.clear()
  assert.equal(d.entries().length, 0)
  assert.deepEqual(await readdir(dir), [])
})

test('预览与导出可按类别筛选，只包含所选类别的记录', () => {
  const d = createDiagnostics({ version: 'test' })
  d.record('ipc', 'ipc.denied', { detail: { channel: 'save' } })
  d.record('save', 'save.failed', { detail: { stage: 'write' } })
  const onlyIpc = JSON.parse(d.export('ipc'))
  assert.equal(onlyIpc.category, 'ipc')
  assert.deepEqual(onlyIpc.entries.map((e: { category: string }) => e.category), ['ipc'])
  assert.doesNotMatch(d.preview('ipc'), /保存失败/)
  assert.equal(JSON.parse(d.export()).category, 'all')
})
